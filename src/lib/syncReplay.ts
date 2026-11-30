import {
  getActiveSyncUser,
  isIndexedDBAvailable,
  listOutboxEntries,
  removeOutboxEntry,
  setLastBackgroundSyncMeta,
  SYNC_CHANNEL_NAME,
  type OutboxEntry,
  type SyncEntityType,
  updateOutboxEntry,
} from './syncDb';

export interface ReplayOutboxOptions {
  source: 'service-worker' | 'window';
  userId?: string;
  fetchImpl?: typeof fetch;
  extraHeaders?: Record<string, string>;
}

export interface ReplayOutboxResult {
  syncedCount: number;
  failedCount: number;
  remainingCount: number;
  needsRetry: boolean;
  authRequired: boolean;
  syncedEntities: SyncEntityType[];
}

let inFlightReplay: Promise<ReplayOutboxResult> | null = null;

function broadcastSyncResult(result: ReplayOutboxResult, source: 'service-worker' | 'window') {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    const channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
    channel.postMessage({
      type: 'NEXADAY_BG_SYNC_RESULT',
      source,
      result,
    });
    channel.close();
  } catch {
    // ignore BroadcastChannel restrictions
  }
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

export async function replaySyncOutbox(
  options: ReplayOutboxOptions = {source: 'window'}
): Promise<ReplayOutboxResult> {
  if (inFlightReplay) {
    return inFlightReplay;
  }

  inFlightReplay = (async () => {
    const empty: ReplayOutboxResult = {
      syncedCount: 0,
      failedCount: 0,
      remainingCount: 0,
      needsRetry: false,
      authRequired: false,
      syncedEntities: [],
    };

    if (!isIndexedDBAvailable()) return empty;

    const targetUserId = options.userId ?? (await getActiveSyncUser());
    const allEntries = await listOutboxEntries(targetUserId || undefined);
    const queue = allEntries.filter(
      (entry) => entry.status === 'pending' || entry.status === 'syncing'
    );

    if (queue.length === 0) {
      return empty;
    }

    const doFetch = options.fetchImpl ?? fetch;
    let syncedCount = 0;
    let failedCount = 0;
    let needsRetry = false;
    let authRequired = false;
    const syncedEntitySet = new Set<SyncEntityType>();

    for (const entry of queue) {
      try {
        await updateOutboxEntry(entry.id, {status: 'syncing'});

        const headers = new Headers(options.extraHeaders || {});
        headers.set('X-Requested-With', 'NexaDay-SPA');
        const hasBody = entry.method !== 'DELETE' && entry.payload !== null;
        if (hasBody && !headers.has('Content-Type')) {
          headers.set('Content-Type', 'application/json');
        }

        const response = await doFetch(entry.endpoint, {
          method: entry.method,
          headers,
          credentials: 'include',
          body: hasBody ? JSON.stringify(entry.payload) : undefined,
        });

        if (response.ok) {
          await removeOutboxEntry(entry.id);
          syncedCount += 1;
          syncedEntitySet.add(entry.entityType);
          continue;
        }

        // Already deleted/missing on server during offline PATCH/DELETE -> reconcile by removing from outbox
        if (response.status === 404 && (entry.method === 'PATCH' || entry.method === 'DELETE')) {
          await removeOutboxEntry(entry.id);
          syncedCount += 1;
          syncedEntitySet.add(entry.entityType);
          continue;
        }

        if (response.status === 401) {
          await updateOutboxEntry(entry.id, {
            status: 'pending',
            lastError: 'Authentication required for background sync',
          });
          authRequired = true;
          break;
        }

        let errorMessage = `HTTP ${response.status}`;
        try {
          const ct = response.headers.get('content-type') || '';
          if (ct.includes('application/json')) {
            const body = (await response.json()) as {error?: string; message?: string};
            errorMessage = body.message || body.error || errorMessage;
          }
        } catch {
          // ignore body parse failure
        }

        if (isRetryableStatus(response.status)) {
          await updateOutboxEntry(entry.id, {
            status: 'pending',
            retryCount: entry.retryCount + 1,
            lastError: errorMessage,
          });
          needsRetry = true;
          break;
        }

        // Non-retryable 4xx validation or plan-limit error
        await updateOutboxEntry(entry.id, {
          status: 'failed',
          retryCount: entry.retryCount + 1,
          lastError: errorMessage,
        });
        failedCount += 1;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Network error';
        await updateOutboxEntry(entry.id, {
          status: 'pending',
          retryCount: entry.retryCount + 1,
          lastError: message,
        });
        needsRetry = true;
        break;
      }
    }

    const remainingEntries = await listOutboxEntries(targetUserId || undefined);
    const remainingCount = remainingEntries.filter(
      (e: OutboxEntry) => e.status === 'pending' || e.status === 'syncing'
    ).length;

    const result: ReplayOutboxResult = {
      syncedCount,
      failedCount,
      remainingCount,
      needsRetry,
      authRequired,
      syncedEntities: Array.from(syncedEntitySet),
    };

    if (syncedCount > 0) {
      await setLastBackgroundSyncMeta({
        lastSyncedAt: new Date().toISOString(),
        syncedCount,
        source: options.source,
      });
    }

    if (syncedCount > 0 || failedCount > 0 || authRequired) {
      broadcastSyncResult(result, options.source);
    }

    return result;
  })();

  try {
    return await inFlightReplay;
  } finally {
    inFlightReplay = null;
  }
}
