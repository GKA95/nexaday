import {CacheableResponsePlugin} from 'workbox-cacheable-response';
import {clientsClaim} from 'workbox-core';
import {ExpirationPlugin} from 'workbox-expiration';
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
  type PrecacheEntry,
} from 'workbox-precaching';
import {NavigationRoute, registerRoute} from 'workbox-routing';
import {CacheFirst, StaleWhileRevalidate} from 'workbox-strategies';
import {setActiveSyncUser, SYNC_TAG} from './lib/syncDb';
import {replaySyncOutbox, type ReplayOutboxResult} from './lib/syncReplay';

interface SwExtendableEvent extends Event {
  waitUntil(promise: Promise<unknown>): void;
}

interface SwSyncEvent extends SwExtendableEvent {
  readonly tag: string;
  readonly lastChance: boolean;
}

interface SwExtendableMessageEvent extends SwExtendableEvent {
  readonly data: unknown;
}

interface SwClient {
  postMessage(message: unknown): void;
}

interface SwGlobalScope {
  __WB_MANIFEST?: Array<PrecacheEntry | string>;
  skipWaiting(): Promise<void>;
  clients: {
    matchAll(opts?: {type?: 'window' | 'worker' | 'sharedworker' | 'all'; includeUncontrolled?: boolean}): Promise<SwClient[]>;
  };
  addEventListener(type: 'sync', listener: (event: SwSyncEvent) => void): void;
  addEventListener(type: 'message', listener: (event: SwExtendableMessageEvent) => void): void;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
}

declare global {
  interface Window {
    __WB_MANIFEST?: Array<PrecacheEntry | string>;
  }
}

const sw = self as unknown as SwGlobalScope;

void sw.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();

// Precache all build assets injected by vite-plugin-pwa
const manifest = self.__WB_MANIFEST || [];
precacheAndRoute(manifest);

const navigateFallbackDenylist = [
  /^\/api\//,
  /^\/\.well-known\//,
  /^\/mcp(\/|$)/,
  /^\/robots\.txt$/,
  /^\/sitemap\.xml$/,
  /^\/llms(-full)?\.txt$/,
  /\.md$/,
  /^\/openapi\.json$/,
];

const hasIndexPrecache = manifest.some((entry) =>
  typeof entry === 'string' ? entry === '/index.html' || entry === 'index.html' : entry.url === '/index.html' || entry.url === 'index.html'
);

if (hasIndexPrecache) {
  const navigationHandler = createHandlerBoundToURL('/index.html');
  registerRoute(new NavigationRoute(navigationHandler, {denylist: navigateFallbackDenylist}));
}

registerRoute(
  ({url}) => /^\/api\/public\/.*/i.test(url.pathname),
  new StaleWhileRevalidate({
    cacheName: 'nexaday-public-api',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 20,
        maxAgeSeconds: 60 * 60 * 12,
      }),
      new CacheableResponsePlugin({statuses: [0, 200]}),
    ],
  })
);

registerRoute(
  ({url}) => url.origin === 'https://fonts.googleapis.com',
  new CacheFirst({
    cacheName: 'google-fonts-cache',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 10,
        maxAgeSeconds: 60 * 60 * 24 * 365,
      }),
      new CacheableResponsePlugin({statuses: [0, 200]}),
    ],
  })
);

registerRoute(
  ({url}) => url.origin === 'https://fonts.gstatic.com',
  new CacheFirst({
    cacheName: 'gstatic-fonts-cache',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 10,
        maxAgeSeconds: 60 * 60 * 24 * 365,
      }),
      new CacheableResponsePlugin({statuses: [0, 200]}),
    ],
  })
);

async function notifyWindowClients(payload: {
  type: 'NEXADAY_BG_SYNC_RESULT' | 'BACKGROUND_SYNC_AUTH_REQUIRED';
  result?: ReplayOutboxResult;
}) {
  try {
    const clients = await sw.clients.matchAll({
      type: 'window',
      includeUncontrolled: true,
    });
    for (const client of clients) {
      client.postMessage(payload);
    }
  } catch {
    // ignore client messaging errors
  }
}

async function handleBackgroundSyncFlush(): Promise<void> {
  const result = await replaySyncOutbox({source: 'service-worker'});

  if (result.authRequired) {
    await notifyWindowClients({
      type: 'BACKGROUND_SYNC_AUTH_REQUIRED',
      result,
    });
  } else if (result.syncedCount > 0 || result.failedCount > 0) {
    await notifyWindowClients({
      type: 'NEXADAY_BG_SYNC_RESULT',
      result,
    });
  }

  // Rejecting event.waitUntil tells the browser Background SyncManager to retry with exponential backoff
  if (result.needsRetry) {
    throw new Error('Background sync encountered a transient error and will retry.');
  }
}

sw.addEventListener('sync', (event: SwSyncEvent) => {
  if (event.tag === SYNC_TAG) {
    event.waitUntil(handleBackgroundSyncFlush());
  }
});

sw.addEventListener('message', (event: SwExtendableMessageEvent) => {
  const data = event.data as {type?: string; userId?: string | null} | null;
  if (!data || typeof data.type !== 'string') return;

  if (data.type === 'SKIP_WAITING') {
    event.waitUntil(sw.skipWaiting());
    return;
  }

  if (data.type === 'SET_ACTIVE_SYNC_USER') {
    event.waitUntil(setActiveSyncUser(data.userId ?? null));
    return;
  }

  if (data.type === 'TRIGGER_BACKGROUND_SYNC') {
    event.waitUntil(
      handleBackgroundSyncFlush().catch(() => {
        // Explicit trigger failures are already kept queued in IndexedDB for next retry
      })
    );
  }
});
