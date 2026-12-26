/**
 * APhim Super — Enterprise Service Worker
 * Version: 3.0.0
 * Features: Static Assets Cache + Ultra-Fast Movie Poster & Image Caching (Cache-First 0ms)
 */

const STATIC_CACHE = 'aphim-static-v146';
const IMAGE_CACHE = 'aphim-images-v3';
const MAX_IMAGE_ENTRIES = 350;
const IMAGE_TRIM_EVERY = 20;
let _imageCacheWriteCount = 0;

const STATIC_ASSETS = [
  '/favicon.ico',
  '/android-chrome-192x192.png',
  '/android-chrome-512x512.png',
  '/manifest.json',
  '/logo-aphim1.webp'
];

// Domains of movie image CDNs eligible for high-speed local caching
const IMAGE_HOSTS = [
  'phimimg.com',
  'img.phimapi.com',
  'img.ophimimg.com',
  'img.ophim.live',
  'phim.nguonc.com',
  'image.tmdb.org',
  'vsmov.com',
  'oncdn.vip',
  'tophim.vip',
  'momocdn.net',
  'static-cgv.vncdn.vn',
  'pub-8f3b918d77aa4174a8b7af09fda29a8a.r2.dev',
  'img.nartodrama-api.online',
  'wsrv.nl',
  'i0.wp.com',
  'cdn.jsdelivr.net',
  'i.ytimg.com'
];

// Helper: Trim cache to prevent taking excess storage (batched every N writes to avoid scanning keys on every single poster)
async function trimCache(cacheName, maxItems) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length > maxItems) {
      const itemsToDelete = keys.slice(0, keys.length - maxItems);
      await Promise.all(itemsToDelete.map(k => cache.delete(k)));
    }
  } catch (_) {}
}

function maybeTrimImageCache() {
  _imageCacheWriteCount++;
  if (_imageCacheWriteCount % IMAGE_TRIM_EVERY !== 0) return Promise.resolve();
  return trimCache(IMAGE_CACHE, MAX_IMAGE_ENTRIES);
}

// 1. Install Event
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then(async (cache) => {
      try {
        await cache.addAll(STATIC_ASSETS);
      } catch (err) {
        if (err && err.name === 'QuotaExceededError') {
          try { await caches.delete(IMAGE_CACHE); } catch (_) {}
        }
      }
    }).then(() => self.skipWaiting())
  );
});

// 2. Activate Event - Clean old caches & disable unused Navigation Preload (since fetch skips navigate)
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    if (self.registration && self.registration.navigationPreload && typeof self.registration.navigationPreload.disable === 'function') {
      try {
        await self.registration.navigationPreload.disable();
      } catch (_) {}
    }
    const keys = await caches.keys();
    await Promise.all(
      keys.map((key) => {
        if (key !== STATIC_CACHE && key !== IMAGE_CACHE) {
          return caches.delete(key);
        }
      })
    );
    await self.clients.claim();
  })());
});

// 3. Message handler
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// 4. Fetch Event: Dual-pipeline (Ultra-Fast Image Caching + Network-First Static)
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  // Bỏ qua các scheme lạ, HTML navigation (tránh đánh thức SW khi chuyển trang & không làm phình STATIC_CACHE), và Range request
  if (req.mode === 'navigate') {
    if (event.preloadResponse) {
      event.waitUntil(Promise.resolve(event.preloadResponse).catch(() => {}));
    }
    return;
  }
  if (!req.url.startsWith('http://') && !req.url.startsWith('https://')) return;
  if (req.headers && req.headers.has('range')) return;

  const url = new URL(req.url);

  // Bỏ qua các file media streaming
  if (/\.(?:m3u8|ts|mp4|m4s|webm|mp3|aac)(?:\?.*)?$/i.test(url.pathname)) {
    return;
  }

  // 🚀 PIPELINE 0: GOOGLE FONTS (.woff2 / .woff / .ttf) -> Cache-First 0ms
  if (url.hostname === 'fonts.gstatic.com' && /\.(?:woff2|woff|ttf)(?:\?.*)?$/i.test(url.pathname)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        const netRes = await fetch(req);
        if (netRes && (netRes.status === 200 || netRes.type === 'opaque')) {
          cache.put(req, netRes.clone()).catch(() => {});
        }
        return netRes;
      }).catch(() => caches.match(req))
    );
    return;
  }

  // 🚀 PIPELINE 1A: USER AVATARS & COVERS (R2 /avatars/, /covers/, or same-origin/R2 mutable ?v= / ?t=)
  // Use Network-First with cache fallback so newly uploaded avatars/banners appear immediately!
  const isImageHost = IMAGE_HOSTS.some(host => url.hostname === host || url.hostname.endsWith('.' + host));
  const isImageFile = /\.(?:jpg|jpeg|png|webp|avif|gif)(?:\?.*)?$/i.test(url.pathname);
  const isSameOriginOrR2 = url.origin === self.location.origin || url.hostname === 'pub-8f3b918d77aa4174a8b7af09fda29a8a.r2.dev';
  const isUserMediaPath = /\/(?:avatars|covers)\//i.test(url.pathname);
  const isCacheBustedImageQuery = isSameOriginOrR2 && (url.searchParams.has('v') || url.searchParams.has('t'));

  if (req.destination === 'image' && (isUserMediaPath || isCacheBustedImageQuery)) {
    let trimResolve;
    const backgroundWork = new Promise((resolve) => { trimResolve = resolve; });
    event.waitUntil(backgroundWork);
    event.respondWith(
      caches.open(IMAGE_CACHE).then(async (cache) => {
        try {
          const networkResponse = await fetch(req);
          if (networkResponse && (networkResponse.status === 200 || networkResponse.type === 'opaque')) {
            cache.put(req, networkResponse.clone())
              .then(() => maybeTrimImageCache())
              .catch(() => {})
              .finally(() => trimResolve());
          } else {
            trimResolve();
          }
          return networkResponse;
        } catch (fetchErr) {
          trimResolve();
          const fallback = await cache.match(req);
          return fallback || new Response('', { status: 408, statusText: 'Request Timeout' });
        }
      }).catch((err) => {
        trimResolve();
        throw err;
      })
    );
    return;
  }

  // 🚀 PIPELINE 1B: MOVIE POSTER & THUMBNAIL IMAGES (Cache-First with Background Fallback)
  if (req.destination === 'image' && (isImageHost || isImageFile)) {
    let trimResolve;
    const backgroundWork = new Promise((resolve) => { trimResolve = resolve; });
    event.waitUntil(backgroundWork);
    event.respondWith(
      caches.open(IMAGE_CACHE).then(async (cache) => {
        const cachedResponse = await cache.match(req);
        if (cachedResponse) {
          trimResolve();
          return cachedResponse; // ⚡ Tức thì 0ms từ bộ nhớ đệm
        }

        try {
          const networkResponse = await fetch(req);
          // Opaque response (type === 'opaque') từ cross-origin CDN vẫn lưu cache hợp lệ
          if (networkResponse && (networkResponse.status === 200 || networkResponse.type === 'opaque')) {
            // Dọn theo lô mỗi 20 ảnh để không quét cache.keys() trên mỗi poster
            cache.put(req, networkResponse.clone())
              .then(() => maybeTrimImageCache())
              .catch(() => {})
              .finally(() => trimResolve());
          } else {
            trimResolve();
          }
          return networkResponse;
        } catch (fetchErr) {
          trimResolve();
          // Nếu mất mạng hoặc server CDN lỗi, thử tìm lại cache
          const fallback = await cache.match(req);
          return fallback || new Response('', { status: 408, statusText: 'Request Timeout' });
        }
      }).catch((err) => {
        trimResolve();
        throw err;
      })
    );
    return;
  }

  // 🛡️ Bỏ qua API routes, trang chi tiết phim SSR, video player, admin, kích hoạt TV & đặt lại mật khẩu
  // Giúp trình duyệt trực tiếp nạp từ Server với HTTP Cache siêu tốc, không bao giờ bị lỗi 504 hoặc cache token/mã kích hoạt
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/api') ||
    url.pathname.startsWith('/phim') ||
    url.pathname.startsWith('/xem-phim') ||
    url.pathname.startsWith('/xem-tv') ||
    url.pathname.startsWith('/reels') ||
    url.pathname.startsWith('/phim-song-ngu') ||
    url.pathname.startsWith('/aphim-quan-tri') ||
    url.pathname.startsWith('/admin') ||
    url.pathname.startsWith('/tv-activate') ||
    url.pathname.startsWith('/reset-password')
  ) {
    return;
  }

  // 🚀 PIPELINE 2A: VERSIONED IMMUTABLE CSS/JS/FONTS (?v=...) -> Cache-First 0ms
  const isVersionedAsset = /\.(?:css|js|woff2|woff|ttf)(?:\?.*)?$/i.test(url.pathname) && url.search.includes('v=');
  if (isVersionedAsset) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        const netRes = await fetch(req);
        if (netRes && netRes.status === 200 && netRes.type === 'basic') {
          const cc = (netRes.headers.get('cache-control') || '').toLowerCase();
          if (!cc.includes('no-store')) {
            cache.put(req, netRes.clone()).catch(() => {});
          }
        }
        return netRes;
      }).catch(() => caches.match(req))
    );
    return;
  }

  // 🚀 PIPELINE 2B: UNVERSIONED LOCAL STATIC ASSETS ONLY (KHÔNG ghi HTML động vào STATIC_CACHE)
  const isLocalStaticAsset = /\.(?:css|js|woff2|woff|ttf|svg|ico|webp|png|jpg|jpeg|avif|json)(?:\?.*)?$/i.test(url.pathname);
  if (!isLocalStaticAsset || url.pathname === '/service-worker.js' || url.pathname === '/sw.js') {
    return;
  }

  event.respondWith(
    fetch(req)
      .then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
          const cc = (networkResponse.headers.get('cache-control') || '').toLowerCase();
          const ct = (networkResponse.headers.get('content-type') || '').toLowerCase();
          if (cc.includes('no-store') || ct.includes('text/html')) {
            return networkResponse;
          }
          const responseToCache = networkResponse.clone();
          caches.open(STATIC_CACHE).then((cache) => {
            cache.put(req, responseToCache).catch(() => {});
          });
        }
        return networkResponse;
      })
      .catch(async () => {
        const cachedResponse = await caches.match(req);
        return cachedResponse || Response.error();
      })
  );
});
