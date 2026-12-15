/* Afterglow service worker: app shell offline, API always live. */
const VERSION = 'afterglow-v1';
const SHELL_CACHE = `${VERSION}-shell`;
const ASSET_CACHE = `${VERSION}-assets`;
const SHELL_URLS = [
  '/index.html',
  '/manifest.webmanifest',
  '/icons/favicon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

async function cacheShell() {
  const shell = await caches.open(SHELL_CACHE);
  const indexResponse = await fetch('/index.html', { cache: 'reload' });
  if (indexResponse.ok) {
    await shell.put('/index.html', indexResponse.clone());
    const html = await indexResponse.text();
    const assetUrls = new Set();
    const matches = html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g);
    for (const match of matches) assetUrls.add(match[1]);
    const assets = await caches.open(ASSET_CACHE);
    await Promise.all(
      [...assetUrls].map(async (url) => {
        try {
          const response = await fetch(url, { cache: 'reload' });
          if (response.ok) await assets.put(url, response);
        } catch {
          // A missing asset should not stop the shell from installing.
        }
      }),
    );
  }
  await Promise.all(
    SHELL_URLS.filter((url) => url !== '/index.html').map(async (url) => {
      try {
        const response = await fetch(url, { cache: 'reload' });
        if (response.ok) await shell.put(url, response);
      } catch {
        // Keep installing even if an optional icon is missing.
      }
    }),
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    cacheShell()
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => !key.startsWith(VERSION)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

async function networkFirstPage(request) {
  try {
    const fresh = await fetch(request);
    if (fresh && fresh.ok) {
      const shell = await caches.open(SHELL_CACHE);
      await shell.put('/index.html', fresh.clone());
    }
    return fresh;
  } catch {
    const cached = await caches.match('/index.html');
    if (cached) return cached;
    return new Response(
      '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0;background:#0a231f;color:#f2e7d5;font-family:system-ui;display:grid;place-items:center;height:100vh;text-align:center;padding:24px"><div><h1 style="font-family:Georgia,serif">Afterglow is offline.</h1><p>Open the app once while online so it can save itself to this phone.</p></div></body>',
      { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
    );
  }
}

async function cacheFirstAsset(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  try {
    const fresh = await fetch(request);
    if (fresh && fresh.ok) {
      const assets = await caches.open(ASSET_CACHE);
      await assets.put(request, fresh.clone());
    }
    return fresh;
  } catch {
    return new Response('', { status: 504, statusText: 'Offline' });
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // The music server is never faked offline. The app shows its own friendly message.
  if (url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirstPage(request));
    return;
  }

  if (
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/manifest.webmanifest'
  ) {
    event.respondWith(cacheFirstAsset(request));
  }
});
