import {getMemoryAuthToken} from './api';
import {
  enqueueOutboxMutation,
  getActiveSyncUser,
  getLastBackgroundSyncMeta,
  getPendingOutboxCount,
  isIndexedDBAvailable,
  setActiveSyncUser,
  SYNC_CHANNEL_NAME,
  SYNC_TAG,
  type EnqueueOutboxInput,
} from './syncDb';
import {replaySyncOutbox, type ReplayOutboxResult} from './syncReplay';

interface ServiceWorkerSyncManager {
  register(tag: string): Promise<void>;
  getTags?(): Promise<string[]>;
}

interface ServiceWorkerRegistrationWithSync extends ServiceWorkerRegistration {
  sync?: ServiceWorkerSyncManager;
}

export interface BackgroundSyncRegistrationResult {
  registered: boolean;
  mode: 'sync-manager' | 'fallback';
}

export async function getActiveSwRegistration(
  timeoutMs = 1500
): Promise<ServiceWorkerRegistrationWithSync | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    const existing = (await navigator.serviceWorker.getRegistration()) as
      | ServiceWorkerRegistrationWithSync
      | undefined;
    if (existing?.active || existing?.waiting || existing?.installing) {
      return existing;
    }
    const ready = await Promise.race<ServiceWorkerRegistrationWithSync | null>([
      navigator.serviceWorker.ready as Promise<ServiceWorkerRegistrationWithSync>,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);
    return ready;
  } catch {
    return null;
  }
}

export async function notifyServiceWorkerSyncUser(userId: string | null): Promise<void> {
  if (isIndexedDBAvailable()) {
    await setActiveSyncUser(userId).catch(() => {});
  }
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const controller = navigator.serviceWorker.controller;
      if (controller) {
        controller.postMessage({type: 'SET_ACTIVE_SYNC_USER', userId});
      }
    } catch {
      // ignore SW message errors
    }
  }
}

export async function registerProductivityBackgroundSync(): Promise<BackgroundSyncRegistrationResult> {
  const reg = await getActiveSwRegistration();
  if (reg?.sync && typeof reg.sync.register === 'function') {
    try {
      await reg.sync.register(SYNC_TAG);
      return {registered: true, mode: 'sync-manager'};
    } catch {
      // Fall through to fallback mode (e.g., permission or background sync disabled)
    }
  }
  return {registered: false, mode: 'fallback'};
}

export async function requestServiceWorkerSyncFlush(): Promise<boolean> {
  const reg = await getActiveSwRegistration();
  const target = navigator.serviceWorker?.controller || reg?.active;
  if (!target) return false;
  try {
    target.postMessage({type: 'TRIGGER_BACKGROUND_SYNC'});
    return true;
  } catch {
    return false;
  }
}

export async function queueProductivityMutation(input: EnqueueOutboxInput): Promise<{
  pendingCount: number;
  registration: BackgroundSyncRegistrationResult;
}> {
  await setActiveSyncUser(input.userId);
  await enqueueOutboxMutation(input);
  const [pendingCount, registration] = await Promise.all([
    getPendingOutboxCount(input.userId),
    registerProductivityBackgroundSync(),
  ]);
  return {pendingCount, registration};
}

export async function flushProductivityOutbox(userId?: string): Promise<ReplayOutboxResult> {
  const targetUserId = userId ?? (await getActiveSyncUser().catch(() => null)) ?? undefined;
  const token = getMemoryAuthToken();
  return replaySyncOutbox({
    source: 'window',
    userId: targetUserId,
    extraHeaders: token ? {Authorization: `Bearer ${token}`} : undefined,
  });
}

export async function getBackgroundSyncOverview(userId?: string) {
  const [pendingCount, lastSync] = await Promise.all([
    getPendingOutboxCount(userId).catch(() => 0),
    getLastBackgroundSyncMeta().catch(() => null),
  ]);
  const swSyncSupported =
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    typeof (window as unknown as {SyncManager?: unknown}).SyncManager !== 'undefined';

  return {
    pendingCount,
    lastSync,
    swSyncSupported,
  };
}

export interface BackgroundSyncBridgeHandlers {
  onOnlineReconnect?: (result: ReplayOutboxResult) => void | Promise<void>;
  onSyncResult?: (result: ReplayOutboxResult, source: 'service-worker' | 'window') => void | Promise<void>;
  onPendingCountChange?: () => void | Promise<void>;
}

export function initBackgroundSyncBridge(handlers: BackgroundSyncBridgeHandlers): () => void {
  if (typeof window === 'undefined') return () => {};

  let disposed = false;

  const triggerFlushAndNotify = async () => {
    if (disposed || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
    await registerProductivityBackgroundSync();
    const result = await flushProductivityOutbox();
    await handlers.onPendingCountChange?.();
    await handlers.onOnlineReconnect?.(result);
  };

  const onOnline = () => {
    void triggerFlushAndNotify();
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible' && navigator.onLine) {
      void getPendingOutboxCount()
        .then((cnt) => {
          if (cnt > 0) void triggerFlushAndNotify();
        })
        .catch(() => {});
    }
  };

  const handleIncomingSyncEvent = (payload: {
    type?: string;
    source?: 'service-worker' | 'window';
    result?: ReplayOutboxResult;
  }) => {
    if (disposed || !payload?.type) return;
    if (payload.type === 'BACKGROUND_SYNC_AUTH_REQUIRED') {
      if (navigator.onLine && getMemoryAuthToken()) {
        void flushProductivityOutbox().then(async (res) => {
          await handlers.onPendingCountChange?.();
          await handlers.onSyncResult?.(res, 'window');
        });
      }
      return;
    }
    if (payload.type === 'NEXADAY_BG_SYNC_RESULT' && payload.result) {
      void handlers.onPendingCountChange?.();
      if (payload.source === 'service-worker') {
        void handlers.onSyncResult?.(payload.result, 'service-worker');
      }
    }
  };

  const onSwMessage = (event: MessageEvent) => {
    handleIncomingSyncEvent({
      ...(event.data || {}),
      source: 'service-worker',
    });
  };

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
      channel.onmessage = (event) => {
        handleIncomingSyncEvent(event.data || {});
      };
    } catch {
      channel = null;
    }
  }

  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisibilityChange);
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', onSwMessage);
  }

  return () => {
    disposed = true;
    window.removeEventListener('online', onOnline);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.removeEventListener('message', onSwMessage);
    }
    if (channel) {
      channel.close();
    }
  };
}
