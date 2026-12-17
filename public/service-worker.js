/**
 * APhim Super — Enterprise Service Worker
 * Version: 3.0.0
 * Features: Static Assets Cache + Ultra-Fast Movie Poster & Image Caching (Cache-First 0ms)
 */

const STATIC_CACHE = 'aphim-static-v79';
const IMAGE_CACHE = 'aphim-images-v2';
const MAX_IMAGE_ENTRIES = 120;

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
  'image.tmdb.org',
  'vsmov.com'
];

// Helper: Trim cache to prevent taking excess storage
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

// 2. Activate Event - Clean old caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== STATIC_CACHE && key !== IMAGE_CACHE) {
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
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

  // Bỏ qua các scheme lạ và Range request (video streaming / audio chunks để trình duyệt tự xử lý)
  if (!req.url.startsWith('http://') && !req.url.startsWith('https://')) return;
  if (req.headers && req.headers.has('range')) return;

  const url = new URL(req.url);

  // Bỏ qua các file media streaming
  if (/\.(?:m3u8|ts|mp4|m4s|webm|mp3|aac)(?:\?.*)?$/i.test(url.pathname)) {
    return;
  }

  // 🚀 PIPELINE 1A: USER AVATARS & COVERS (R2 /avatars/, /covers/, or cache-busted ?v= / ?t=)
  // Use Network-First with cache fallback so newly uploaded avatars/banners appear immediately!
  const isImageHost = IMAGE_HOSTS.some(host => url.hostname.includes(host));
  const isImageFile = /\.(?:jpg|jpeg|png|webp|avif|gif)(?:\?.*)?$/i.test(url.pathname);
  const isUserMediaPath = /\/(?:avatars|covers)\//i.test(url.pathname);
  const isCacheBustedImageQuery = url.searchParams.has('v') || url.searchParams.has('t');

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
              .then(() => trimCache(IMAGE_CACHE, MAX_IMAGE_ENTRIES))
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
            // Dọn bớt nếu vượt quá giới hạn (bọc trong event.waitUntil để SW không bị dừng giữa chừng)
            cache.put(req, networkResponse.clone())
              .then(() => trimCache(IMAGE_CACHE, MAX_IMAGE_ENTRIES))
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

  // 🚀 PIPELINE 2B: STATIC PAGES & UNVERSIONED LOCAL ASSETS (Network-First with Cache Fallback)
  event.respondWith(
    fetch(req)
      .then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
          const cc = (networkResponse.headers.get('cache-control') || '').toLowerCase();
          if (cc.includes('no-store')) {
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
