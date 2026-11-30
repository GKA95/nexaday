import type {HabitRecord, IdeaRecord, TaskRecord} from '../../shared/types';

export const SYNC_DB_NAME = 'NexaDaySyncDB';
export const SYNC_DB_VERSION = 1;
export const SYNC_OUTBOX_STORE = 'outbox';
export const SYNC_META_STORE = 'meta';
export const SYNC_TAG = 'nexaday-productivity-sync';
export const SYNC_CHANNEL_NAME = 'nexaday-background-sync';

export type SyncEntityType =
  | 'task'
  | 'habit'
  | 'idea'
  | 'project'
  | 'goal'
  | 'note'
  | 'journal'
  | 'calendar';

export type SyncAction = 'create' | 'update' | 'delete';
export type OutboxStatus = 'pending' | 'syncing' | 'failed';

export interface OutboxEntry {
  id: string;
  userId: string;
  entityType: SyncEntityType;
  action: SyncAction;
  entityId: string;
  endpoint: string;
  method: 'POST' | 'PATCH' | 'DELETE';
  payload: Record<string, unknown> | null;
  snapshot?: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  retryCount: number;
  lastError: string | null;
  status: OutboxStatus;
}

export interface EnqueueOutboxInput {
  userId: string;
  entityType: SyncEntityType;
  action: SyncAction;
  entityId: string;
  endpoint: string;
  method: 'POST' | 'PATCH' | 'DELETE';
  payload: Record<string, unknown> | null;
  snapshot?: Record<string, unknown> | null;
}

export interface BackgroundSyncMeta {
  lastSyncedAt: string;
  syncedCount: number;
  source: 'service-worker' | 'window';
}

let customIndexedDbFactory: IDBFactory | null = null;

export function setCustomIndexedDBForTests(factory: IDBFactory | null) {
  customIndexedDbFactory = factory;
}

function resolveIndexedDB(): IDBFactory {
  if (customIndexedDbFactory) return customIndexedDbFactory;
  if (typeof globalThis !== 'undefined' && globalThis.indexedDB) {
    return globalThis.indexedDB;
  }
  throw new Error('IndexedDB is not available in this environment.');
}

export function isIndexedDBAvailable(): boolean {
  if (customIndexedDbFactory) return true;
  return typeof globalThis !== 'undefined' && Boolean(globalThis.indexedDB);
}

function generateOutboxId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `mut_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `mut_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function generateOfflineEntityId(prefix: 'tsk' | 'hab' | 'idea'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_loc_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `${prefix}_loc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function idbRequestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

export async function openSyncDb(): Promise<IDBDatabase> {
  const idb = resolveIndexedDB();
  return new Promise((resolve, reject) => {
    const request = idb.open(SYNC_DB_NAME, SYNC_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SYNC_OUTBOX_STORE)) {
        const store = db.createObjectStore(SYNC_OUTBOX_STORE, {keyPath: 'id'});
        store.createIndex('by_user', 'userId', {unique: false});
        store.createIndex('by_entity', 'entityType', {unique: false});
        store.createIndex('by_created', 'createdAt', {unique: false});
        store.createIndex('by_status', 'status', {unique: false});
      }
      if (!db.objectStoreNames.contains(SYNC_META_STORE)) {
        db.createObjectStore(SYNC_META_STORE, {keyPath: 'key'});
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open NexaDaySyncDB'));
  });
}

export async function setSyncMeta(key: string, value: unknown): Promise<void> {
  if (!isIndexedDBAvailable()) return;
  const db = await openSyncDb();
  try {
    const tx = db.transaction(SYNC_META_STORE, 'readwrite');
    tx.objectStore(SYNC_META_STORE).put({key, value});
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function getSyncMeta<T = unknown>(key: string): Promise<T | null> {
  if (!isIndexedDBAvailable()) return null;
  const db = await openSyncDb();
  try {
    const tx = db.transaction(SYNC_META_STORE, 'readonly');
    const row = await idbRequestToPromise<{key: string; value: T} | undefined>(
      tx.objectStore(SYNC_META_STORE).get(key)
    );
    await txDone(tx);
    return row ? row.value : null;
  } finally {
    db.close();
  }
}

export async function setActiveSyncUser(userId: string | null): Promise<void> {
  await setSyncMeta('activeUserId', userId);
}

export async function getActiveSyncUser(): Promise<string | null> {
  return getSyncMeta<string | null>('activeUserId');
}

export async function setLastBackgroundSyncMeta(info: BackgroundSyncMeta): Promise<void> {
  await setSyncMeta('lastBackgroundSync', info);
}

export async function getLastBackgroundSyncMeta(): Promise<BackgroundSyncMeta | null> {
  return getSyncMeta<BackgroundSyncMeta>('lastBackgroundSync');
}

export async function listOutboxEntries(userId?: string): Promise<OutboxEntry[]> {
  if (!isIndexedDBAvailable()) return [];
  const db = await openSyncDb();
  try {
    const tx = db.transaction(SYNC_OUTBOX_STORE, 'readonly');
    const store = tx.objectStore(SYNC_OUTBOX_STORE);
    const items = userId
      ? await idbRequestToPromise<OutboxEntry[]>(store.index('by_user').getAll(userId))
      : await idbRequestToPromise<OutboxEntry[]>(store.getAll());
    await txDone(tx);
    return (items || []).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } finally {
    db.close();
  }
}

export async function getPendingOutboxCount(userId?: string): Promise<number> {
  const entries = await listOutboxEntries(userId);
  return entries.filter((e) => e.status === 'pending' || e.status === 'syncing').length;
}

export async function enqueueOutboxMutation(
  input: EnqueueOutboxInput
): Promise<{coalesced: 'created' | 'merged_into_create' | 'merged_into_update' | 'cancelled_create'; entry: OutboxEntry | null}> {
  const db = await openSyncDb();
  const now = new Date().toISOString();
  try {
    const tx = db.transaction(SYNC_OUTBOX_STORE, 'readwrite');
    const store = tx.objectStore(SYNC_OUTBOX_STORE);
    const userEntries = await idbRequestToPromise<OutboxEntry[]>(
      store.index('by_user').getAll(input.userId)
    );

    const matching = (userEntries || [])
      .filter(
        (e) =>
          e.entityType === input.entityType &&
          e.entityId === input.entityId &&
          e.status !== 'failed'
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    const pendingCreate = matching.find((e) => e.action === 'create');
    const pendingUpdate = matching.find((e) => e.action === 'update');

    if (input.action === 'update' && pendingCreate) {
      const merged: OutboxEntry = {
        ...pendingCreate,
        payload: {
          ...(pendingCreate.payload || {}),
          ...(input.payload || {}),
          id: input.entityId,
        },
        snapshot: input.snapshot ?? pendingCreate.snapshot ?? null,
        updatedAt: now,
        status: 'pending',
        lastError: null,
      };
      store.put(merged);
      await txDone(tx);
      return {coalesced: 'merged_into_create', entry: merged};
    }

    if (input.action === 'delete' && pendingCreate) {
      for (const item of matching) {
        store.delete(item.id);
      }
      await txDone(tx);
      return {coalesced: 'cancelled_create', entry: null};
    }

    if (input.action === 'update' && pendingUpdate) {
      const merged: OutboxEntry = {
        ...pendingUpdate,
        payload: {
          ...(pendingUpdate.payload || {}),
          ...(input.payload || {}),
        },
        snapshot: input.snapshot ?? pendingUpdate.snapshot ?? null,
        updatedAt: now,
        status: 'pending',
        lastError: null,
      };
      store.put(merged);
      await txDone(tx);
      return {coalesced: 'merged_into_update', entry: merged};
    }

    if (input.action === 'delete') {
      for (const item of matching) {
        store.delete(item.id);
      }
    }

    const entry: OutboxEntry = {
      id: generateOutboxId(),
      userId: input.userId,
      entityType: input.entityType,
      action: input.action,
      entityId: input.entityId,
      endpoint: input.endpoint,
      method: input.method,
      payload: input.payload,
      snapshot: input.snapshot ?? null,
      createdAt: now,
      updatedAt: now,
      retryCount: 0,
      lastError: null,
      status: 'pending',
    };
    store.put(entry);
    await txDone(tx);
    return {coalesced: 'created', entry};
  } finally {
    db.close();
  }
}

export async function updateOutboxEntry(
  id: string,
  patch: Partial<Pick<OutboxEntry, 'status' | 'retryCount' | 'lastError' | 'updatedAt' | 'payload'>>
): Promise<void> {
  if (!isIndexedDBAvailable()) return;
  const db = await openSyncDb();
  try {
    const tx = db.transaction(SYNC_OUTBOX_STORE, 'readwrite');
    const store = tx.objectStore(SYNC_OUTBOX_STORE);
    const existing = await idbRequestToPromise<OutboxEntry | undefined>(store.get(id));
    if (existing) {
      store.put({
        ...existing,
        ...patch,
        updatedAt: patch.updatedAt || new Date().toISOString(),
      });
    }
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function removeOutboxEntry(id: string): Promise<void> {
  if (!isIndexedDBAvailable()) return;
  const db = await openSyncDb();
  try {
    const tx = db.transaction(SYNC_OUTBOX_STORE, 'readwrite');
    tx.objectStore(SYNC_OUTBOX_STORE).delete(id);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function clearOutboxForUser(userId: string): Promise<void> {
  if (!isIndexedDBAvailable()) return;
  const entries = await listOutboxEntries(userId);
  if (entries.length === 0) return;
  const db = await openSyncDb();
  try {
    const tx = db.transaction(SYNC_OUTBOX_STORE, 'readwrite');
    const store = tx.objectStore(SYNC_OUTBOX_STORE);
    for (const item of entries) {
      store.delete(item.id);
    }
    await txDone(tx);
  } finally {
    db.close();
  }
}

/**
 * Reconciles pulled server arrays with any un-synced offline mutations in IndexedDB
 * so a background pull never overwrites local tasks, habits, or ideas before upload.
 */
export function mergeOutboxEntriesIntoState<
  T extends {
    tasks: TaskRecord[];
    habits: HabitRecord[];
    ideas: IdeaRecord[];
  },
>(data: T, entries: OutboxEntry[]): T {
  if (!entries.length) return data;

  const tasksMap = new Map<string, TaskRecord>(data.tasks.map((t) => [t.id, t]));
  const habitsMap = new Map<string, HabitRecord>(data.habits.map((h) => [h.id, h]));
  const ideasMap = new Map<string, IdeaRecord>(data.ideas.map((i) => [i.id, i]));

  for (const entry of entries) {
    if (entry.entityType === 'task') {
      if (entry.action === 'delete') {
        tasksMap.delete(entry.entityId);
      } else if (entry.action === 'create' && entry.snapshot) {
        tasksMap.set(entry.entityId, entry.snapshot as unknown as TaskRecord);
      } else if (entry.action === 'update') {
        const cur = tasksMap.get(entry.entityId);
        if (cur && entry.payload) {
          tasksMap.set(entry.entityId, {
            ...cur,
            ...(entry.payload as Partial<TaskRecord>),
            updatedAt: entry.updatedAt,
          });
        } else if (entry.snapshot) {
          tasksMap.set(entry.entityId, entry.snapshot as unknown as TaskRecord);
        }
      }
    } else if (entry.entityType === 'habit') {
      if (entry.action === 'delete') {
        habitsMap.delete(entry.entityId);
      } else if (entry.action === 'create' && entry.snapshot) {
        habitsMap.set(entry.entityId, entry.snapshot as unknown as HabitRecord);
      } else if (entry.action === 'update') {
        const cur = habitsMap.get(entry.entityId);
        if (cur && entry.payload) {
          habitsMap.set(entry.entityId, {
            ...cur,
            ...(entry.payload as Partial<HabitRecord>),
            updatedAt: entry.updatedAt,
          });
        } else if (entry.snapshot) {
          habitsMap.set(entry.entityId, entry.snapshot as unknown as HabitRecord);
        }
      }
    } else if (entry.entityType === 'idea') {
      if (entry.action === 'delete') {
        ideasMap.delete(entry.entityId);
      } else if (entry.action === 'create' && entry.snapshot) {
        ideasMap.set(entry.entityId, entry.snapshot as unknown as IdeaRecord);
      } else if (entry.action === 'update') {
        const cur = ideasMap.get(entry.entityId);
        if (cur && entry.payload) {
          ideasMap.set(entry.entityId, {
            ...cur,
            ...(entry.payload as Partial<IdeaRecord>),
            updatedAt: entry.updatedAt,
          });
        } else if (entry.snapshot) {
          ideasMap.set(entry.entityId, entry.snapshot as unknown as IdeaRecord);
        }
      }
    }
  }

  return {
    ...data,
    tasks: Array.from(tasksMap.values()),
    habits: Array.from(habitsMap.values()),
    ideas: Array.from(ideasMap.values()),
  };
}

export async function applyPendingOutboxToArrays<
  T extends {
    tasks: TaskRecord[];
    habits: HabitRecord[];
    ideas: IdeaRecord[];
  },
>(userId: string, data: T): Promise<T> {
  if (!isIndexedDBAvailable()) return data;
  const entries = await listOutboxEntries(userId);
  return mergeOutboxEntriesIntoState(data, entries);
}
