/**
 * ⚡ APhim Super Enterprise Admin - Master Core Controller Engine
 * Integrated with enterprise-ui-design principles
 * ─────────────────────────────────────────────────────────────────────────────
 */

(function () {
  'use strict';

  window.AdminCore = window.AdminCore || {};
  const AdminCore = window.AdminCore;

  const CONFIG = {
    API_BASE: '/api',
    OPHIM_BASE: 'https://phimapi.com',
    INACTIVITY_MS: 30 * 60 * 1000,
    TOAST_DURATION_MS: 3500
  };

  const state = {
    inactivityTimer: null,
    isMasked: false,
    selectedMovies: new Set(),
    cachedMovies: []
  };

  // Shared Intl formatters (reused across tables, KPIs, charts)
  const VN_NUMBER_FMT = new Intl.NumberFormat('vi-VN');
  const VN_COMPACT_FMT = new Intl.NumberFormat('vi-VN', { notation: 'compact' });
  const VN_CURRENCY_FMT = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });

  function formatNumber(n) {
    return VN_NUMBER_FMT.format(Number(n) || 0);
  }

  function getAdminAssetVersion() {
    return window.__ADMIN_ASSET_V__ || '20261217m3d1';
  }

  // Active page AbortController & cleanup registry (aborted on PJAX swap)
  let currentPageAbortController = typeof AbortController !== 'undefined' ? new AbortController() : null;
  function getPageSignal() {
    return currentPageAbortController ? currentPageAbortController.signal : undefined;
  }

  // ─── 1. ENTERPRISE RAM-ONLY SWR CACHE & INSTANT NAVIGATION ENGINE ───
  const memCache = new Map();
  const MAX_MEM_CACHE_ENTRIES = 60;
  const AdminCache = {
    get(key, maxAgeMs = 45000) {
      const now = Date.now();
      if (memCache.has(key)) {
        const item = memCache.get(key);
        if (item && item.time && (now - item.time < maxAgeMs)) {
          return item.data;
        }
        memCache.delete(key);
      }
      return null;
    },
    set(key, data) {
      if (memCache.size >= MAX_MEM_CACHE_ENTRIES && !memCache.has(key)) {
        const oldestKey = memCache.keys().next().value;
        if (oldestKey !== undefined) memCache.delete(oldestKey);
      }
      memCache.set(key, { data, time: Date.now() });
    },
    clear(prefix = '') {
      if (!prefix) {
        memCache.clear();
      } else {
        for (const k of memCache.keys()) {
          if (k.includes(prefix)) memCache.delete(k);
        }
      }
    }
  };

  function getAdminPrefix() {
    return window.ADMIN_PREFIX || '/aphim-quan-tri-2026';
  }

  function getAdminLoginUrl(redirectUrl, opts) {
    const pfx = getAdminPrefix();
    const o = opts || {};
    const params = [];
    if (o.expired) params.push('expired=1');
    if (o.loggedOut) params.push('logged_out=1');
    if (redirectUrl && !String(redirectUrl).includes('/login')) {
      params.push('redirect=' + encodeURIComponent(redirectUrl));
    }
    return pfx + '/login' + (params.length ? '?' + params.join('&') : '');
  }

  function getAdminToken() {
    try {
      let token = localStorage.getItem('aphim_admin_token') ||
                  sessionStorage.getItem('aphim_admin_token') ||
                  localStorage.getItem('cinestream_admin_token') ||
                  sessionStorage.getItem('cinestream_admin_token') ||
                  localStorage.getItem('adminToken') ||
                  (document.cookie.match(/(?:^|;\s*)(?:aphim_admin_token|cinestream_admin_token|adminToken)=([^;]+)/) || [])[1] || '';

      if (token && typeof token === 'string') {
        token = decodeURIComponent(token).trim();
        if ((token.startsWith('"') && token.endsWith('"')) || (token.startsWith("'") && token.endsWith("'"))) {
          token = token.slice(1, -1).trim();
        }
        if (token.startsWith('Bearer ')) {
          token = token.slice(7).trim();
        }
        if (token.startsWith('{') && token.endsWith('}')) {
          try {
            const parsed = JSON.parse(token);
            token = parsed.access_token || parsed.token || parsed.adminToken || token;
          } catch (_) {}
        }
        token = token.replace(/[\r\n\t]/g, '').trim();
        if (!token || token === 'null' || token === 'undefined' || token === 'false' || token.length < 10) {
          return '';
        }
      }
      return token;
    } catch (e) {
      return '';
    }
  }

  function clearAllAdminAuthStorage() {
    if (typeof window.__aphimClearClientAdminAuth === 'function') {
      window.__aphimClearClientAdminAuth();
    } else {
      const storageKeys = ['aphim_admin_token', 'cinestream_admin_token', 'adminToken', 'aphim_admin_user'];
      storageKeys.forEach((k) => {
        try { localStorage.removeItem(k); } catch (_) {}
        try { sessionStorage.removeItem(k); } catch (_) {}
      });
      const cookieKeys = ['aphim_admin_token', 'cinestream_admin_token', 'adminToken'];
      const host = window.location.hostname || '';
      cookieKeys.forEach((ck) => {
        try {
          document.cookie = `${ck}=; path=/; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT`;
          document.cookie = `${ck}=; path=/; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax`;
          document.cookie = `${ck}=; path=/; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax; Secure`;
          if (host && host.includes('.')) {
            document.cookie = `${ck}=; path=/; domain=.${host}; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax; Secure`;
            document.cookie = `${ck}=; path=/; domain=${host}; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax; Secure`;
          }
        } catch (_) {}
      });
    }
    AdminCache.clear();
  }

  let _isHandlingAdminAuthExpired = false;
  async function handleAdminAuthExpired() {
    if (_isHandlingAdminAuthExpired) return;
    _isHandlingAdminAuthExpired = true;
    clearAllAdminAuthStorage();
    try {
      const req = fetch('/api/admin/logout', { method: 'POST', credentials: 'same-origin', keepalive: true }).catch(() => {});
      await Promise.race([
        req,
        new Promise((resolve) => setTimeout(resolve, 350))
      ]);
    } catch (_) {}
    window.location.replace(getAdminLoginUrl(window.location.pathname, { expired: true }));
  }

  async function logoutAdmin(skipConfirm = false) {
    if (!skipConfirm) {
      const ok = await showConfirmDialog({
        title: 'Đăng xuất khỏi Admin',
        message: 'Bạn có chắc muốn đăng xuất khỏi hệ thống Admin?',
        confirmText: 'Đăng xuất',
        cancelText: 'Ở lại',
        danger: true
      });
      if (!ok) return false;
    }
    const token = getAdminToken();
    clearAllAdminAuthStorage();
    try {
      const req = fetch('/api/admin/logout', {
        method: 'POST',
        headers: token ? { 'Authorization': 'Bearer ' + token } : {},
        credentials: 'same-origin',
        keepalive: true
      }).catch(() => {});
      await Promise.race([
        req,
        new Promise((resolve) => setTimeout(resolve, 600))
      ]);
    } catch (_) {}
    window.location.href = getAdminLoginUrl('', { loggedOut: true });
    return true;
  }

  // ─── SHARED HELPERS: window.AdminAuth, window.AdminMedia, window.AdminUI ───
  window.AdminAuth = Object.assign(window.AdminAuth || {}, {
    getToken: getAdminToken,
    clearStorage: clearAllAdminAuthStorage
  });

  function rawOriginImageUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    let u = rawUrl.trim();
    if (!u) return '';
    try {
      if (u.includes('i0.wp.com/')) {
        const m = u.match(/^https?:\/\/i0\.wp\.com\/([^?]+)(?:\?(.*))?$/i);
        if (m) u = 'https://' + m[1];
      } else if (u.includes('wsrv.nl/')) {
        const parsed = new URL(u);
        const inner = parsed.searchParams.get('url');
        if (inner) u = inner;
      }
    } catch (_) {}
    u = u.replace(/(?:https?:\/\/[^\/]+)?\/?(?:uploads\/movies\/)+(upload\/vod\/)/, '$1');
    if (u.startsWith('http://') || u.startsWith('https://')) {
      return u.includes('phimimg.com/uploads/movies/img/')
        ? u.replace('phimimg.com/uploads/movies/img/', 'oncdn.vip/img/')
        : u;
    }
    if (u.startsWith('/') || u.startsWith('data:') || u.startsWith('blob:')) return u;
    const clean = u.replace(/^\/+/, '');
    if (clean.startsWith('img/')) return 'https://oncdn.vip/' + clean;
    if (clean.startsWith('upload/') || clean.startsWith('uploads/')) return 'https://phimimg.com/' + clean;
    return 'https://phimimg.com/uploads/movies/' + clean;
  }

  function adminMediaThumb(url, width = 240, quality = 80) {
    const direct = rawOriginImageUrl(url);
    if (!direct || direct.startsWith('/') || direct.startsWith('data:') || direct.startsWith('blob:')) {
      return direct;
    }
    const w = Math.max(48, Math.min(1200, Number(width) || 240));
    const q = Math.max(50, Math.min(95, Number(quality) || 80));

    if (direct.includes('image.tmdb.org/t/p/')) {
      const size = w <= 200 ? 'w185' : (w <= 360 ? 'w300' : 'w500');
      return direct.replace(/\/t\/p\/(original|w\d+)\//, `/t/p/${size}/`);
    }
    try {
      const parsed = new URL(direct);
      const host = parsed.hostname.toLowerCase();
      if (host.includes('phimimg.com') || host.includes('oncdn.vip') || host.startsWith('img.ophim')) {
        const sep = parsed.search ? '&' : '?';
        return `https://i0.wp.com/${parsed.host}${parsed.pathname}${parsed.search}${sep}w=${w}&quality=${q}&ssl=1`;
      }
      if (host.includes('ibyteimg.com') || host.includes('nguonc.com')) {
        return `https://wsrv.nl/?url=${encodeURIComponent(direct)}&w=${w}&q=${q}&output=webp&we`;
      }
    } catch (_) {}
    return direct;
  }

  window.AdminMedia = Object.assign(window.AdminMedia || {}, {
    thumb: adminMediaThumb,
    rawOrigin: rawOriginImageUrl
  });

  function renderScopedIcons(root) {
    if (!window.lucide || typeof window.lucide.createIcons !== 'function') return;
    try {
      window.lucide.createIcons(root ? { root } : undefined);
    } catch (e) {
      try { window.lucide.createIcons(); } catch (_) {}
    }
  }

  // ─── DYNAMIC ASSET LOADER FOR PJAX ROUTES (STATIC VERSIONED, NEVER Date.now()) ───
  const loadedAssetPromises = new Map();

  function getAssetPathKey(url) {
    try {
      return new URL(url, window.location.origin).pathname;
    } catch (_) {
      return String(url || '').split('?')[0];
    }
  }

  function ensureStylesheet(href) {
    const exactKey = 'css:' + String(href || '').trim();
    if (loadedAssetPromises.has(exactKey)) return loadedAssetPromises.get(exactKey);

    const pathOnly = getAssetPathKey(href);
    const samePathLinks = Array.from(document.querySelectorAll('link[rel="stylesheet"]')).filter(l => {
      const h = l.getAttribute('href') || '';
      return getAssetPathKey(h) === pathOnly;
    });
    const exactMatch = samePathLinks.find(l => {
      const h = (l.getAttribute('href') || '').trim();
      return h === href || (l.href && l.href.endsWith(href));
    });
    if (exactMatch) {
      // Remove any older stale versions of the same stylesheet to prevent cascade collisions
      samePathLinks.forEach(l => { if (l !== exactMatch) l.remove(); });
      const resolved = Promise.resolve();
      loadedAssetPromises.set(exactKey, resolved);
      return resolved;
    }

    const p = new Promise((resolve) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.onload = () => {
        samePathLinks.forEach(l => { if (l !== link) l.remove(); });
        resolve();
      };
      link.onerror = () => resolve();
      document.head.appendChild(link);
    });
    loadedAssetPromises.set(exactKey, p);
    return p;
  }

  function ensureScript(src, globalCheckFn) {
    if (typeof globalCheckFn === 'function' && globalCheckFn()) {
      return Promise.resolve();
    }
    const key = 'js:' + getAssetPathKey(src);
    if (loadedAssetPromises.has(key)) return loadedAssetPromises.get(key);

    const pathOnly = getAssetPathKey(src);
    const existing = Array.from(document.querySelectorAll('script[src]')).find(s => {
      const cur = s.getAttribute('src') || '';
      return getAssetPathKey(cur) === pathOnly;
    });
    if (existing) {
      if (typeof globalCheckFn !== 'function' || globalCheckFn()) {
        const resolved = Promise.resolve();
        loadedAssetPromises.set(key, resolved);
        return resolved;
      }
      if (existing.defer || existing.async || document.readyState !== 'complete') {
        const waitExisting = new Promise((resolve) => {
          let settled = false;
          const done = () => {
            if (settled) return;
            settled = true;
            resolve();
          };
          existing.addEventListener('load', done, { once: true });
          existing.addEventListener('error', done, { once: true });
          if (existing.defer && document.readyState !== 'complete') {
            document.addEventListener('DOMContentLoaded', done, { once: true });
          }
          Promise.resolve().then(() => {
            if (typeof globalCheckFn === 'function' && globalCheckFn()) done();
          });
        });
        loadedAssetPromises.set(key, waitExisting);
        return waitExisting;
      }
    }

    const p = new Promise((resolve) => {
      const script = document.createElement('script');
      script.src = src;
      script.async = false;
      script.onload = () => resolve();
      script.onerror = () => {
        loadedAssetPromises.delete(key);
        resolve();
      };
      document.body.appendChild(script);
    });
    loadedAssetPromises.set(key, p);
    return p;
  }

  function isSmartTvRoutePath(url) {
    const pfx = getAdminPrefix().replace(/\/+$/, '');
    const clean = String(url || '').split('#')[0].split('?')[0].replace(/\/+$/, '');
    return (
      clean === pfx + '/smart-tv' ||
      clean.startsWith(pfx + '/smart-tv/') ||
      clean === '/admin/smart-tv' ||
      clean.startsWith('/admin/smart-tv/')
    );
  }

  function inferRouteKey(url, activePage) {
    if (activePage) return String(activePage).toLowerCase().trim();
    const pfx = getAdminPrefix().replace(/\/+$/, '');
    const clean = String(url || window.location.pathname || '').split('#')[0].split('?')[0].replace(/\/+$/, '');
    if (clean === pfx || clean === '/admin' || clean.endsWith('/dashboard')) return 'dashboard';
    if (isSmartTvRoutePath(clean)) return 'smart-tv';
    const seg = clean.split('/').pop() || '';
    return seg.toLowerCase();
  }

  function mergeDynamicFramesMap() {
    if (typeof window !== 'undefined' && window.ADMIN_FRAMES_MAP) {
      if (typeof FRAME_LABEL_MAP === 'object') Object.assign(FRAME_LABEL_MAP, window.ADMIN_FRAMES_MAP);
      if (typeof TABLE_FRAME_LABEL_MAP === 'object') Object.assign(TABLE_FRAME_LABEL_MAP, window.ADMIN_FRAMES_MAP);
    }
  }

  async function ensureRouteAssets(url, activePage) {
    const routeKey = inferRouteKey(url, activePage);
    const v = getAdminAssetVersion();
    const tasks = [];

    if (routeKey === 'social-studio') {
      tasks.push(ensureStylesheet(`/css/admin-social-studio.css?v=${v}`));
      tasks.push(ensureScript(`/js/admin/social-studio.js?v=${v}`, () => !!window.SocialStudio));
    } else if (routeKey === 'users') {
      tasks.push(ensureStylesheet('/css/admin-users.css?v=20261225ledger1'));
      tasks.push(
        ensureScript(`/js/admin/frames-catalog.js?v=${v}`, () => !!window.ADMIN_FRAMES_MAP)
          .then(() => mergeDynamicFramesMap())
      );
      tasks.push(ensureScript('/js/admin/admin-coin-ledger.js?v=20261225ledger1', () => !!window.AdminCoinLedger));
    } else if (routeKey === 'banners') {
      tasks.push(ensureStylesheet(`/css/admin-banners.css?v=${v}`));
      tasks.push(ensureScript(`/js/admin/desktop-hero-admin.js?v=${v}`, () => !!window.DesktopHeroAdmin));
      tasks.push(ensureScript(`/js/admin/mobile-3d-showcase-admin.js?v=${v}`, () => !!window.MobileShowcaseAdmin));
    } else if (routeKey === 'trends') {
      tasks.push(ensureStylesheet(`/css/admin-trends.css?v=${v}`));
      tasks.push(ensureScript(`/js/admin/trends.js?v=${v}`, () => !!(window.AdminTrends || window.TrendsAdmin)));
    } else if (routeKey === 'dashboard') {
      tasks.push(ensureStylesheet(`/css/admin-dashboard.css?v=${v}`));
      tasks.push(ensureScript('https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js', () => typeof window.Chart !== 'undefined'));
    } else if (routeKey === 'comments') {
      tasks.push(ensureStylesheet(`/css/admin-comments.css?v=${v}`));
    } else if (routeKey === 'security') {
      tasks.push(ensureStylesheet('/css/admin-security.css?v=20261213antispam'));
    } else if (routeKey === 'subscriptions') {
      tasks.push(ensureStylesheet(`/css/admin-subscriptions.css?v=${v}`));
    } else if (routeKey === 'smart-tv') {
      tasks.push(ensureStylesheet(`/css/admin-smart-tv.css?v=${v}`));
      tasks.push(ensureScript('https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js', () => typeof window.Chart !== 'undefined'));
      tasks.push(ensureScript(`/js/admin/smart-tv-admin.js?v=${v}`, () => !!window.SmartTvAdmin));
    } else if (routeKey === 'notifications') {
      tasks.push(ensureScript(`/js/admin/web-notifications-admin.js?v=20261217notif2`, () => !!window.WebNotificationsAdmin));
    } else if (routeKey === 'settings') {
      tasks.push(
        ensureScript(`/js/admin/frames-catalog.js?v=${v}`, () => !!window.ADMIN_FRAMES_MAP)
          .then(() => mergeDynamicFramesMap())
      );
    }

    if (tasks.length > 0) {
      await Promise.all(tasks);
    }
  }

  // ─── GPU-COMPOSITED TOP PROGRESS BAR (transform: scaleX) ───
  let progressBarEl = null;
  let progressTimer = null;
  let progressHideTimer = null;
  function ensureProgressBar() {
    if (!progressBarEl || !progressBarEl.isConnected) {
      progressBarEl = document.getElementById('adminTopProgressBar');
      if (!progressBarEl) {
        progressBarEl = document.createElement('div');
        progressBarEl.id = 'adminTopProgressBar';
        document.body.appendChild(progressBarEl);
      }
      progressBarEl.style.width = '100%';
      progressBarEl.style.transformOrigin = 'left center';
    }
    return progressBarEl;
  }

  function startTopProgressBar() {
    const bar = ensureProgressBar();
    clearTimeout(progressTimer);
    clearTimeout(progressHideTimer);
    bar.style.opacity = '1';
    bar.style.transform = 'scaleX(0.35)';
    progressTimer = setTimeout(() => {
      if (progressBarEl) progressBarEl.style.transform = 'scaleX(0.78)';
    }, 100);
  }

  function finishTopProgressBar() {
    if (!progressBarEl) return;
    clearTimeout(progressTimer);
    clearTimeout(progressHideTimer);
    progressBarEl.style.transform = 'scaleX(1)';
    progressHideTimer = setTimeout(() => {
      if (!progressBarEl) return;
      progressBarEl.style.opacity = '0';
      progressHideTimer = setTimeout(() => {
        if (progressBarEl) progressBarEl.style.transform = 'scaleX(0)';
      }, 180);
    }, 100);
  }

  function updateActiveSidebarNav(url) {
    const pfx = getAdminPrefix().replace(/\/+$/, '');
    const cleanUrl = String(url || '').split('#')[0].split('?')[0].replace(/\/+$/, '') || pfx;
    const isSmartTvUrl = isSmartTvRoutePath(cleanUrl);
    document.querySelectorAll('.sidebar-nav .nav-item').forEach(el => {
      el.classList.remove('active');
      const href = (el.getAttribute('href') || '').split('#')[0].split('?')[0].replace(/\/+$/, '');
      if (
        href === cleanUrl ||
        (isSmartTvUrl && (href === pfx + '/smart-tv' || href === '/admin/smart-tv' || href.endsWith('/smart-tv'))) ||
        (cleanUrl === pfx && href === pfx + '/dashboard') ||
        (cleanUrl === pfx + '/dashboard' && href === pfx) ||
        (cleanUrl === '/admin' && href === pfx)
      ) {
        el.classList.add('active');
      }
    });
  }

  const SHELL_BODY_MODAL_IDS = new Set([
    'lockScreenModal',
    'cmdPaletteBackdrop',
    'drawerBackdrop',
    'slideDrawer',
    'toastContainer',
    'adminTopProgressBar',
    'adminSidebarBackdrop',
    'adminSidebarFloatingTooltip'
  ]);

  function tagInitialPageModals() {
    Array.from(document.body.children).forEach(el => {
      if (!el || !el.matches) return;
      if (SHELL_BODY_MODAL_IDS.has(el.id)) return;
      if (el.matches('.admin-modal-backdrop, .studio-lightbox-modal')) {
        el.setAttribute('data-pjax-modal', '1');
      }
    });
  }

  function syncBodyPageModals(doc) {
    document.querySelectorAll('[data-pjax-modal="1"]').forEach(el => el.remove());
    const added = [];
    if (!doc || !doc.body) return added;
    Array.from(doc.body.children).forEach(el => {
      if (!el || !el.matches) return;
      if (SHELL_BODY_MODAL_IDS.has(el.id)) return;
      if (el.matches('.admin-modal-backdrop, .studio-lightbox-modal')) {
        if (el.id && document.getElementById(el.id)) return;
        const imported = document.importNode(el, true);
        imported.setAttribute('data-pjax-modal', '1');
        document.body.appendChild(imported);
        added.push(imported);
      }
    });
    return added;
  }

  const AdminNavigator = {
    pageCache: new Map(),
    inflightPrefetch: new Map(),
    _navSeq: 0,

    async prefetch(url) {
      if (!url || this.pageCache.has(url) || this.inflightPrefetch.has(url)) return;
      const p = fetch(url, {
        headers: { 'X-Requested-With': 'AdminSPA' },
        credentials: 'same-origin'
      })
        .then(res => (res.ok ? res.text() : null))
        .then(html => {
          if (html) {
            if (this.pageCache.size >= 15) {
              const firstKey = this.pageCache.keys().next().value;
              if (firstKey !== undefined) this.pageCache.delete(firstKey);
            }
            this.pageCache.set(url, html);
          }
          return html;
        })
        .catch(() => null)
        .finally(() => {
          this.inflightPrefetch.delete(url);
        });
      this.inflightPrefetch.set(url, p);
      return p;
    },

    async navigateTo(url, push = true) {
      if (!url || (push && url === (window.location.pathname + window.location.search))) return;
      const navId = ++this._navSeq;

      // Optimistic active tab highlight + close transient overlays immediately
      updateActiveSidebarNav(url);
      if (typeof setMobileSidebarOpen === 'function') setMobileSidebarOpen(false);
      const cmdBackdrop = document.getElementById('cmdPaletteBackdrop');
      if (cmdBackdrop) cmdBackdrop.classList.remove('open');

      startTopProgressBar();

      try {
        // Start route asset preload in parallel with HTML fetch
        const assetPreload = ensureRouteAssets(url, '');

        let html = this.pageCache.get(url);
        if (!html && this.inflightPrefetch.has(url)) {
          html = await this.inflightPrefetch.get(url);
        }
        if (!html) {
          const res = await fetch(url, {
            headers: { 'X-Requested-With': 'AdminSPA' },
            credentials: 'same-origin'
          });
          if (!res.ok) {
            window.location.href = url;
            return;
          }
          html = await res.text();
          if (this.pageCache.size >= 15) {
            const firstKey = this.pageCache.keys().next().value;
            if (firstKey !== undefined) this.pageCache.delete(firstKey);
          }
          this.pageCache.set(url, html);
        }

        // Ignore superseded navigation if user clicked another tab rapidly
        if (navId !== this._navSeq) return;

        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');
        const newMain = doc.querySelector('.admin-main');
        const currentMain = document.querySelector('.admin-main');

        if (!newMain || !currentMain) {
          window.location.href = url;
          return;
        }

        const activePage = doc.body ? (doc.body.getAttribute('data-page') || '') : '';
        await Promise.all([assetPreload, ensureRouteAssets(url, activePage)]);

        if (navId !== this._navSeq) return;

        // Clean up active page timers, AbortController, Chart.js, Hls.js before swapping DOM
        cleanupCurrentAdminPage();

        // Preserve persistent <header class="admin-header"> (only update breadcrumb title)
        // and swap <main class="admin-content"> + any page-local modals inside .admin-main
        const existingHeader = currentMain.querySelector(':scope > .admin-header');
        const incomingHeader = newMain.querySelector(':scope > .admin-header');

        if (existingHeader && incomingHeader) {
          const curCrumb = existingHeader.querySelector('.breadcrumb-current');
          const newCrumb = incomingHeader.querySelector('.breadcrumb-current');
          if (curCrumb && newCrumb) {
            curCrumb.textContent = newCrumb.textContent;
          }
          // Remove everything in currentMain except persistent header
          Array.from(currentMain.children).forEach(child => {
            if (child !== existingHeader) child.remove();
          });
          // Append all non-header children from incoming .admin-main
          Array.from(newMain.children).forEach(child => {
            if (child !== incomingHeader) {
              currentMain.appendChild(document.importNode(child, true));
            }
          });
        } else {
          currentMain.innerHTML = newMain.innerHTML;
        }

        // Sync any page-specific modals placed as direct children of <body>
        const addedModals = syncBodyPageModals(doc);

        document.title = doc.title || document.title;
        document.body.setAttribute('data-page', activePage);
        const nextAdminPage = newMain.getAttribute('data-admin-page') || activePage;
        if (nextAdminPage) {
          currentMain.setAttribute('data-admin-page', nextAdminPage);
        } else {
          currentMain.removeAttribute('data-admin-page');
        }
        updateActiveSidebarNav(url);

        if (push) {
          history.pushState({ url }, '', url);
        }

        // Render Lucide icons ONLY inside newly swapped content + modals
        const newContentRoot = currentMain.querySelector(':scope > .admin-content') || currentMain;
        renderScopedIcons(newContentRoot);
        Array.from(currentMain.children).forEach(child => {
          if (child !== existingHeader && child !== newContentRoot) {
            renderScopedIcons(child);
          }
        });
        addedModals.forEach(m => renderScopedIcons(m));

        finishTopProgressBar();
        initCurrentAdminPage(true);
      } catch (e) {
        window.location.href = url;
      }
    },

    init() {
      const pfx = getAdminPrefix();
      const selector = `a[href^="${pfx}"], a[href^="/admin"]`;

      const handlePrefetchEvent = (e) => {
        const link = e.target && e.target.closest ? e.target.closest(selector) : null;
        if (!link) return;
        if (link.hasAttribute('data-no-pjax')) return;
        const href = link.getAttribute('href');
        if (href && !href.includes('/login') && !href.startsWith('#')) {
          this.prefetch(href);
        }
      };

      document.addEventListener('click', (e) => {
        const link = e.target && e.target.closest ? e.target.closest(selector) : null;
        if (!link) return;
        if (
          link.target === '_blank' ||
          link.hasAttribute('download') ||
          link.hasAttribute('data-no-pjax') ||
          e.ctrlKey || e.metaKey || e.shiftKey || e.altKey
        ) return;

        const href = link.getAttribute('href');
        if (href && !href.includes('/login') && !href.startsWith('#')) {
          e.preventDefault();
          if (
            document.getElementById('tvAdminPageRoot') &&
            isSmartTvRoutePath(href) &&
            window.SmartTvAdmin &&
            typeof window.SmartTvAdmin.syncFromUrl === 'function'
          ) {
            const currentFull = window.location.pathname + window.location.search;
            if (href !== currentFull) {
              try { history.pushState({ url: href }, '', href); } catch (_) {}
              updateActiveSidebarNav(href);
              window.SmartTvAdmin.syncFromUrl();
            }
            if (typeof setMobileSidebarOpen === 'function') setMobileSidebarOpen(false);
            return;
          }
          this.navigateTo(href);
        }
      });

      document.addEventListener('mouseover', handlePrefetchEvent, { passive: true });
      document.addEventListener('pointerdown', handlePrefetchEvent, { passive: true });
      document.addEventListener('touchstart', handlePrefetchEvent, { passive: true });

      window.addEventListener('popstate', () => {
        const url = window.location.pathname + window.location.search;
        if (
          document.getElementById('tvAdminPageRoot') &&
          isSmartTvRoutePath(window.location.pathname) &&
          window.SmartTvAdmin &&
          typeof window.SmartTvAdmin.syncFromUrl === 'function'
        ) {
          updateActiveSidebarNav(url);
          window.SmartTvAdmin.syncFromUrl();
          return;
        }
        if ((url.startsWith(pfx) || url.startsWith('/admin')) && !url.includes('/login')) {
          this.navigateTo(url, false);
        }
      });
    }
  };

  // ─── 2. XSS SANITIZER & UTILITIES ───
  function sanitize(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function formatMoney(amount) {
    return VN_NUMBER_FMT.format(Number(amount) || 0) + 'đ';
  }

  // ─── 3. ENTERPRISE TOAST SYSTEM (INLINE SVG — 0ms LUCIDE COST) ───
  const TOAST_SVG_ICONS = {
    success: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>',
    error: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
    warning: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/></svg>',
    info: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>'
  };

  function showToast(message, type = 'info') {
    let container = document.getElementById('toastContainer');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toastContainer';
      container.className = 'toast-container';
      document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    const svgIcon = TOAST_SVG_ICONS[type] || TOAST_SVG_ICONS.info;

    toast.innerHTML = `
      ${svgIcon}
      <div style="font-size: 13px; font-weight: 500; line-height: 1.4;">${sanitize(message)}</div>
    `;

    container.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(-10px)';
      setTimeout(() => toast.remove(), 220);
    }, CONFIG.TOAST_DURATION_MS);
  }

  function renderTableSkeleton(colCount = 6, rows = 6) {
    const safeCols = Math.max(1, Number(colCount) || 6);
    const safeRows = Math.max(1, Number(rows) || 6);
    const barSizes = ['lg', 'md', 'sm', 'md', 'sm', 'lg'];
    let html = '';
    for (let r = 0; r < safeRows; r++) {
      let cells = '';
      for (let c = 0; c < safeCols; c++) {
        if (c === 0 && safeCols >= 5) {
          cells += `
            <td>
              <div style="display:flex;align-items:center;gap:10px;">
                <span class="skeleton-circle"></span>
                <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:6px;">
                  <span class="skeleton-bar lg"></span>
                  <span class="skeleton-bar sm"></span>
                </div>
              </div>
            </td>`;
        } else if (c === safeCols - 1) {
          cells += `<td style="text-align:right;"><span class="skeleton-bar sm" style="margin-left:auto;"></span></td>`;
        } else {
          const sizeClass = barSizes[(r + c) % barSizes.length];
          cells += `<td><span class="skeleton-bar ${sizeClass}"></span></td>`;
        }
      }
      html += `<tr class="skeleton-row">${cells}</tr>`;
    }
    return html;
  }

  function showConfirmDialog(opts) {
    const options = typeof opts === 'string' ? { message: opts } : (opts || {});
    const title = options.title || 'Xác nhận thao tác';
    const message = options.message || 'Bạn có chắc chắn muốn thực hiện thao tác này?';
    const confirmText = options.confirmText || 'Xác nhận';
    const cancelText = options.cancelText || 'Hủy';
    const isDanger = !!options.danger;

    return new Promise((resolve) => {
      const existing = document.getElementById('adminConfirmBackdrop');
      if (existing) existing.remove();

      const backdrop = document.createElement('div');
      backdrop.id = 'adminConfirmBackdrop';
      backdrop.className = 'admin-confirm-backdrop open';
      backdrop.setAttribute('role', 'dialog');
      backdrop.setAttribute('aria-modal', 'true');
      backdrop.setAttribute('aria-labelledby', 'adminConfirmTitle');

      const formattedMessage = sanitize(message).replace(/\n/g, '<br>');
      backdrop.innerHTML = `
        <div class="admin-confirm-box">
          <div style="display:flex;align-items:flex-start;gap:12px;margin-bottom:14px;">
            <div style="width:38px;height:38px;border-radius:10px;display:flex;align-items:center;justify-content:center;flex-shrink:0;${isDanger ? 'background:rgba(225,29,72,0.12);color:#be123c;border:1px solid rgba(225,29,72,0.25);' : 'background:rgba(79,70,229,0.12);color:#4f46e5;border:1px solid rgba(79,70,229,0.25);'}">
              <i data-lucide="${isDanger ? 'alert-triangle' : 'help-circle'}"></i>
            </div>
            <div style="flex:1;min-width:0;">
              <h3 id="adminConfirmTitle" style="font-size:16px;font-weight:800;color:var(--text-primary);margin:0 0 6px 0;">${sanitize(title)}</h3>
              <div style="font-size:13.5px;line-height:1.5;color:var(--text-secondary);word-break:break-word;">${formattedMessage}</div>
            </div>
          </div>
          <div class="admin-confirm-actions">
            <button type="button" class="btn btn-outline" data-confirm-action="cancel">${sanitize(cancelText)}</button>
            <button type="button" class="btn ${isDanger ? 'btn-danger' : 'btn-primary'}" data-confirm-action="ok">${sanitize(confirmText)}</button>
          </div>
        </div>
      `;

      document.body.appendChild(backdrop);
      renderScopedIcons(backdrop);

      let settled = false;
      const cancelBtn = backdrop.querySelector('[data-confirm-action="cancel"]');
      const okBtn = backdrop.querySelector('[data-confirm-action="ok"]');
      const prevActive = document.activeElement;

      function finish(result) {
        if (settled) return;
        settled = true;
        document.removeEventListener('keydown', onKeyDown, true);
        backdrop.remove();
        if (prevActive && typeof prevActive.focus === 'function') {
          try { prevActive.focus(); } catch (_) {}
        }
        resolve(result);
      }

      function onKeyDown(e) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          finish(false);
        } else if (e.key === 'Enter' && document.activeElement !== cancelBtn) {
          e.preventDefault();
          e.stopPropagation();
          finish(true);
        }
      }

      document.addEventListener('keydown', onKeyDown, true);
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) finish(false);
      });
      if (cancelBtn) cancelBtn.addEventListener('click', () => finish(false));
      if (okBtn) {
        okBtn.addEventListener('click', () => finish(true));
        setTimeout(() => { try { okBtn.focus(); } catch (_) {} }, 10);
      }
    });
  }

  window.AdminUI = Object.assign(window.AdminUI || {}, {
    renderIcons: renderScopedIcons,
    toast: showToast,
    confirm: showConfirmDialog,
    formatNumber
  });

  // ─── 3. AUTO-LOCK & SECURITY ───
  function resetInactivityTimer() {
    clearTimeout(state.inactivityTimer);
    state.inactivityTimer = setTimeout(() => {
      lockAdminScreen();
    }, CONFIG.INACTIVITY_MS);
  }

  function lockAdminScreen() {
    const modal = document.getElementById('lockScreenModal');
    if (modal) {
      modal.classList.add('open');
      try {
        const adminUser = JSON.parse(localStorage.getItem('aphim_admin_user') || '{}');
        const nameEl = modal.querySelector('.lock-admin-name');
        const emailEl = modal.querySelector('.lock-admin-email');
        const avatarEl = modal.querySelector('.lock-avatar');
        if (nameEl && (adminUser.name || adminUser.displayName)) nameEl.textContent = adminUser.name || adminUser.displayName;
        if (emailEl && adminUser.email) emailEl.textContent = adminUser.email;
        if (avatarEl && adminUser.avatar_url) avatarEl.src = adminUser.avatar_url;
      } catch (e) {}

      const input = document.getElementById('unlockPassword');
      if (input) {
        input.type = 'password';
        input.value = '';
        input.focus();
      }
      const eyeBtn = document.getElementById('lockEyeBtn') || modal.querySelector('.btn-toggle-eye');
      if (eyeBtn) {
        updatePasswordEyeIcon(eyeBtn, false);
      }
    }
  }

  window.unlockAdminScreen = async function () {
    const pwd = document.getElementById('unlockPassword')?.value;
    const errEl = document.getElementById('unlockError');
    if (!pwd) {
      if (errEl) { errEl.textContent = 'Vui lòng nhập mật khẩu'; errEl.style.display = 'block'; }
      return false;
    }
    try {
      const adminUser = JSON.parse(localStorage.getItem('aphim_admin_user') || '{}');
      const email = adminUser.email;
      if (!email) {
        window.location.href = getAdminLoginUrl();
        return false;
      }
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ email, password: pwd })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        if (data.token) localStorage.setItem('aphim_admin_token', data.token);
        const modal = document.getElementById('lockScreenModal');
        if (modal) modal.classList.remove('open');
        if (errEl) errEl.style.display = 'none';
        showToast('Đã mở khóa phiên làm việc!', 'success');
        resetInactivityTimer();
        return true;
      } else {
        if (errEl) { errEl.textContent = data.message || 'Mật khẩu không chính xác!'; errEl.style.display = 'block'; }
        return false;
      }
    } catch (e) {
      if (errEl) { errEl.textContent = 'Lỗi kết nối máy chủ xác thực.'; errEl.style.display = 'block'; }
      return false;
    }
  };

  function updatePasswordEyeIcon(btn, isVisible) {
    if (!btn) return;
    const iconName = isVisible ? 'eye-off' : 'eye';
    const existingIcon = btn.querySelector('[data-lucide], svg');
    const iconId = existingIcon && existingIcon.id ? existingIcon.id : '';
    btn.innerHTML = `<i ${iconId ? `id="${iconId}" ` : ''}data-lucide="${iconName}"></i>`;
    btn.setAttribute('aria-label', isVisible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu');
    btn.setAttribute('aria-pressed', String(!!isVisible));
    renderScopedIcons(btn);
  }

  window.togglePasswordVisibility = function (inputId, triggerEl) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const showPlain = input.type === 'password';
    input.type = showPlain ? 'text' : 'password';
    const btn = (triggerEl && triggerEl.closest ? triggerEl.closest('button') : null) ||
                document.getElementById('lockEyeBtn') ||
                (input.parentElement ? input.parentElement.querySelector('.btn-toggle-eye') : null);
    updatePasswordEyeIcon(btn, showPlain);
  };

  // ─── 4. DATA MASKING TOGGLE ───
  function applyDataMaskingState(scopeRoot) {
    const root = scopeRoot || document;
    const elements = root.querySelectorAll('.masked-data');
    elements.forEach(el => {
      const full = el.getAttribute('data-full');
      if (!full) return;
      if (state.isMasked) {
        const parts = full.split('@');
        if (parts.length === 2) {
          el.textContent = parts[0].slice(0, 2) + '***@' + parts[1];
        } else {
          el.textContent = full.slice(0, 3) + '***';
        }
      } else {
        el.textContent = full;
      }
    });

    const btn = document.getElementById('btnToggleMasking');
    const icon = document.getElementById('maskingIcon');
    if (btn) btn.classList.toggle('active', !!state.isMasked);
    if (icon) {
      icon.setAttribute('data-lucide', state.isMasked ? 'eye' : 'eye-off');
      if (btn) renderScopedIcons(btn);
    }
  }

  function toggleDataMasking() {
    state.isMasked = !state.isMasked;
    try {
      localStorage.setItem('aphim_admin_masking', state.isMasked ? 'true' : 'false');
    } catch (e) {}
    applyDataMaskingState();
    showToast(state.isMasked ? 'Đã bật chế độ che thông tin bảo mật' : 'Đã hiển thị thông tin đầy đủ', 'info');
  }

  function initDataMasking() {
    try {
      const saved = localStorage.getItem('aphim_admin_masking');
      if (saved === 'true') {
        state.isMasked = true;
        applyDataMaskingState();
      }
    } catch (e) {}
  }

  // ─── 5. COMMAND PALETTE (CTRL+K — BOUND ONCE IN SHELL) ───
  function openCommandPalette() {
    const backdrop = document.getElementById('cmdPaletteBackdrop');
    const input = document.getElementById('cmdSearchInput');
    if (backdrop) {
      backdrop.classList.add('open');
      if (input) {
        input.value = '';
        input.focus();
        filterCmdResults('');
      }
    }
  }

  function closeCommandPalette() {
    const backdrop = document.getElementById('cmdPaletteBackdrop');
    if (backdrop) backdrop.classList.remove('open');
  }

  function initCommandPalette() {
    const backdrop = document.getElementById('cmdPaletteBackdrop');
    const input = document.getElementById('cmdSearchInput');

    document.addEventListener('click', (e) => {
      const target = e.target;
      if (!target || !target.closest) return;

      if (target.closest('#cmdPaletteTrigger')) {
        e.preventDefault();
        openCommandPalette();
        return;
      }

      const curBackdrop = document.getElementById('cmdPaletteBackdrop');
      if (curBackdrop && target === curBackdrop) {
        closeCommandPalette();
        return;
      }

      const cmdItem = target.closest('#cmdResults .cmd-item');
      if (cmdItem) {
        const action = cmdItem.getAttribute('data-action');
        closeCommandPalette();
        if (action === 'action-clear-cache') {
          clearServerCache();
        } else if (action === 'action-toggle-masking') {
          toggleDataMasking();
        } else if (action === 'action-lock-screen') {
          lockAdminScreen();
        }
      }
    });

    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const curBackdrop = document.getElementById('cmdPaletteBackdrop');
        if (curBackdrop && curBackdrop.classList.contains('open')) {
          closeCommandPalette();
        } else {
          openCommandPalette();
        }
        return;
      }

      const curBackdrop = document.getElementById('cmdPaletteBackdrop');
      if (curBackdrop && curBackdrop.classList.contains('open')) {
        const visibleItems = Array.from(document.querySelectorAll('#cmdResults .cmd-item'))
          .filter(item => item.style.display !== 'none');

        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (visibleItems.length > 0) {
            const curIdx = visibleItems.findIndex(item => item.classList.contains('active'));
            const nextIdx = curIdx < 0 ? 0 : (curIdx + 1) % visibleItems.length;
            document.querySelectorAll('#cmdResults .cmd-item.active').forEach(el => el.classList.remove('active'));
            visibleItems[nextIdx].classList.add('active');
            visibleItems[nextIdx].scrollIntoView({ block: 'nearest' });
          }
          return;
        }

        if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (visibleItems.length > 0) {
            const curIdx = visibleItems.findIndex(item => item.classList.contains('active'));
            const prevIdx = curIdx <= 0 ? visibleItems.length - 1 : curIdx - 1;
            document.querySelectorAll('#cmdResults .cmd-item.active').forEach(el => el.classList.remove('active'));
            visibleItems[prevIdx].classList.add('active');
            visibleItems[prevIdx].scrollIntoView({ block: 'nearest' });
          }
          return;
        }

        if (e.key === 'Enter') {
          const activeItem = visibleItems.find(item => item.classList.contains('active')) || visibleItems[0];
          if (activeItem) {
            e.preventDefault();
            activeItem.click();
          }
          return;
        }
      }

      if (e.key === 'Escape') {
        closeCommandPalette();
        closeDrawer();
        const dropdown = document.getElementById('notificationDropdown');
        const btnNotif = document.getElementById('btnNotification');
        if (dropdown) dropdown.classList.remove('open');
        if (btnNotif) btnNotif.classList.remove('active');
        if (typeof setMobileSidebarOpen === 'function') setMobileSidebarOpen(false);
      }
    });

    if (input) {
      input.addEventListener('input', (e) => {
        filterCmdResults(e.target.value);
      });
    } else if (backdrop) {
      backdrop.addEventListener('input', (e) => {
        if (e.target && e.target.id === 'cmdSearchInput') {
          filterCmdResults(e.target.value);
        }
      });
    }
  }

  function filterCmdResults(query) {
    const container = document.getElementById('cmdResults');
    if (!container) return;
    const q = (query || '').trim().toLowerCase();
    const items = Array.from(container.querySelectorAll('.cmd-item'));
    const visibleItems = [];

    items.forEach(item => {
      item.classList.remove('active');
      const kw = (item.getAttribute('data-keywords') || '').toLowerCase();
      const text = (item.textContent + ' ' + kw).toLowerCase();
      const matched = !q || text.includes(q);
      item.style.display = matched ? 'flex' : 'none';
      if (matched) visibleItems.push(item);
    });

    if (visibleItems.length > 0) {
      visibleItems[0].classList.add('active');
    }

    const groups = container.querySelectorAll('.cmd-group');
    if (groups.length > 0) {
      groups.forEach(group => {
        const hasVisible = Array.from(group.querySelectorAll('.cmd-item')).some(it => it.style.display !== 'none');
        group.style.display = hasVisible ? '' : 'none';
      });
    } else {
      const labels = container.querySelectorAll('.cmd-group-label');
      labels.forEach(label => {
        let sibling = label.nextElementSibling;
        let hasVisible = false;
        while (sibling && !sibling.classList.contains('cmd-group-label')) {
          if (sibling.classList.contains('cmd-item') && sibling.style.display !== 'none') {
            hasVisible = true;
            break;
          }
          sibling = sibling.nextElementSibling;
        }
        label.style.display = hasVisible ? '' : 'none';
      });
    }

    const emptyEl = document.getElementById('cmdEmptyState');
    if (emptyEl) {
      emptyEl.style.display = visibleItems.length === 0 ? 'block' : 'none';
    }
  }

  // ─── 5b. NOTIFICATION SYSTEM (SINGLETON 45s POLLING, PAUSES WHEN HIDDEN) ───
  let notificationItems = [];
  let currentNotifFilter = 'all';
  let notificationPollTimer = null;

  function getReadNotificationIds() {
    try {
      return JSON.parse(localStorage.getItem('aphim_admin_read_notifs') || '[]');
    } catch (e) {
      return [];
    }
  }

  function saveReadNotificationIds(ids) {
    try {
      localStorage.setItem('aphim_admin_read_notifs', JSON.stringify(ids));
    } catch (e) {}
  }

  async function fetchNotifications(showLoading = false) {
    if (window.location.pathname.includes('/login')) return;
    const listEl = document.getElementById('notificationList');
    if (showLoading && listEl) {
      listEl.innerHTML = `
        <div class="notification-loading">
          <div class="spinner-sm"></div>
          <span>Đang tải thông báo mới...</span>
        </div>
      `;
    }

    const token = getAdminToken();
    try {
      const res = await fetch('/api/admin/notifications', {
        headers: token ? { 'Authorization': 'Bearer ' + token } : {},
        credentials: 'same-origin'
      });
      if (res.ok) {
        const json = await res.json();
        if (json.success && Array.isArray(json.data)) {
          notificationItems = json.data;
          renderNotificationUI();
        }
      }
    } catch (err) {
      console.warn('Lỗi tải thông báo:', err);
    }
  }

  function isSecurityNotification(item) {
    return !!(item && (item.type === 'security' || item.category === 'security'));
  }

  function extractSecurityAlertId(item) {
    if (!item) return '';
    if (item.alert_id) return String(item.alert_id);
    if (item.alertId) return String(item.alertId);
    if (typeof item.link === 'string') {
      const m = item.link.match(/[?&]alert=([^&]+)/);
      if (m) {
        try { return decodeURIComponent(m[1]); } catch (_) { return m[1]; }
      }
    }
    if (typeof item.id === 'string' && item.id.startsWith('reg_abuse_')) {
      return item.id.slice('reg_abuse_'.length);
    }
    return '';
  }

  function buildNotificationTargetUrl(item) {
    const pfx = getAdminPrefix();
    if (isSecurityNotification(item)) {
      const alertId = extractSecurityAlertId(item);
      if (alertId) {
        return `${pfx}/security?tab=reg-abuse&alert=${encodeURIComponent(alertId)}`;
      }
      const rawLink = String(item.link || '').trim();
      if (rawLink.startsWith('/security')) return `${pfx}${rawLink}`;
      if (rawLink.startsWith('/admin/security')) return `${pfx}${rawLink.slice('/admin'.length)}`;
      if (rawLink.startsWith(pfx + '/security')) return rawLink;
      return `${pfx}/security?tab=reg-abuse`;
    }
    return String(item && item.link ? item.link : '');
  }

  function renderNotificationUI() {
    const badgeEl = document.getElementById('notificationCount');
    const unreadCountEl = document.getElementById('notificationUnreadCount');
    const secTabBadgeEl = document.getElementById('notifSecurityCountBadge');
    const listEl = document.getElementById('notificationList');
    if (!listEl) return;

    const readIds = getReadNotificationIds();
    const unreadItems = notificationItems.filter(item => !readIds.includes(item.id));
    const unreadCount = unreadItems.length;
    const unreadSecurityCount = unreadItems.filter(isSecurityNotification).length;

    if (badgeEl) {
      if (unreadCount > 0) {
        badgeEl.textContent = unreadCount > 99 ? '99+' : unreadCount;
        badgeEl.style.display = 'flex';
      } else {
        badgeEl.textContent = '0';
        badgeEl.style.display = 'none';
      }
    }

    if (unreadCountEl) {
      unreadCountEl.textContent = `${unreadCount} chưa đọc`;
    }

    if (secTabBadgeEl) {
      if (unreadSecurityCount > 0) {
        secTabBadgeEl.textContent = unreadSecurityCount > 99 ? '99+' : String(unreadSecurityCount);
        secTabBadgeEl.style.display = 'inline-block';
      } else {
        secTabBadgeEl.textContent = '0';
        secTabBadgeEl.style.display = 'none';
      }
    }

    let displayItems = notificationItems;
    if (currentNotifFilter === 'unread') {
      displayItems = notificationItems.filter(item => !readIds.includes(item.id));
    } else if (currentNotifFilter === 'security') {
      displayItems = notificationItems.filter(isSecurityNotification);
    } else if (currentNotifFilter !== 'all') {
      displayItems = notificationItems.filter(item => item.category === currentNotifFilter);
    }

    if (displayItems.length === 0) {
      listEl.innerHTML = `
        <div class="notification-empty">
          <i data-lucide="${currentNotifFilter === 'security' ? 'shield-check' : 'bell-off'}" style="width: 32px; height: 32px; color: ${currentNotifFilter === 'security' ? '#10b981' : '#cbd5e1'};"></i>
          <span>${currentNotifFilter === 'security' ? 'Không có cảnh báo an ninh nào đang mở' : 'Không có thông báo nào trong mục này'}</span>
        </div>
      `;
      renderScopedIcons(listEl);
      return;
    }

    listEl.innerHTML = displayItems.map(item => {
      const isRead = readIds.includes(item.id);
      const isSec = isSecurityNotification(item);
      const timeStr = formatTimeAgo(item.time);
      const targetLink = buildNotificationTargetUrl(item);
      const descText = item.desc || item.message || '';
      const cleanTitle = String(item.title || '').replace(/^[\u26A0\uFE0F\uD83D\uDEA8\uD83D\uDEE1\s]+/, '').trim() || 'Thông báo hệ thống';

      let iconMarkup = '';
      let priorityPill = '';
      let rowStyle = '';
      let unreadDotStyle = '';

      if (isSec) {
        const sev = String(item.severity || item.risk_level || 'high').toLowerCase();
        const isCriticalOrHigh = sev === 'critical' || sev === 'high';
        const isMedium = sev === 'medium';

        const bubbleStyle = isCriticalOrHigh
          ? 'background:#fff1f2;color:#be123c;border:1px solid #fecdd3;'
          : (isMedium
            ? 'background:#fffbeb;color:#b45309;border:1px solid #fde68a;'
            : 'background:#f0f9ff;color:#0369a1;border:1px solid #bae6fd;');

        const pillLabel = sev === 'critical'
          ? 'KHẨN CẤP'
          : (sev === 'high' ? 'NGUY CƠ CAO' : (isMedium ? 'CẢNH BÁO' : 'AN NINH'));
        const pillStyle = isCriticalOrHigh
          ? 'background:#ffe4e6;color:#be123c;border:1px solid #fda4af;'
          : (isMedium
            ? 'background:#fef3c7;color:#b45309;border:1px solid #fcd34d;'
            : 'background:#e0f2fe;color:#0369a1;border:1px solid #7dd3fc;');

        iconMarkup = `<div class="notif-icon-bubble notif-sec-bubble" style="${bubbleStyle}"><i data-lucide="shield-alert" style="width:18px;height:18px;"></i></div>`;
        priorityPill = `<span class="notif-sec-pill" style="display:inline-flex;align-items:center;padding:1px 6px;border-radius:999px;font-size:9.5px;font-weight:800;letter-spacing:0.3px;line-height:1.4;flex-shrink:0;${pillStyle}">${pillLabel}</span>`;
        if (!isRead) {
          rowStyle = isCriticalOrHigh
            ? 'border-left:3px solid #e11d48;background:linear-gradient(90deg, rgba(255,241,242,0.72) 0%, #ffffff 100%);'
            : (isMedium
              ? 'border-left:3px solid #d97706;background:linear-gradient(90deg, rgba(255,251,235,0.78) 0%, #ffffff 100%);'
              : 'border-left:3px solid #0284c7;background:linear-gradient(90deg, rgba(240,249,255,0.75) 0%, #ffffff 100%);');
          unreadDotStyle = isCriticalOrHigh ? 'background:#e11d48;' : (isMedium ? 'background:#d97706;' : 'background:#0284c7;');
        }
      } else {
        const avatarSrc = item.avatar ? adminMediaThumb(item.avatar, 96, 80) : '';
        iconMarkup = avatarSrc
          ? `<img src="${sanitize(avatarSrc)}" loading="lazy" decoding="async" alt="" class="notif-avatar" onerror="this.onerror=null; this.src='https://api.dicebear.com/7.x/bottts/svg?seed=${sanitize(item.id)}';">`
          : `<div class="notif-icon-bubble ${sanitize(item.badgeColor || 'blue')}"><i data-lucide="${sanitize(item.icon || 'bell')}"></i></div>`;
      }

      return `
        <div class="notif-item ${isRead ? 'read' : 'unread'} ${isSec ? 'is-security-alert' : ''}" style="${rowStyle}" data-id="${sanitize(item.id)}" data-link="${sanitize(targetLink)}" onclick="AdminCore.handleNotificationClick(this.dataset.id, this.dataset.link)">
          ${iconMarkup}
          <div class="notif-content" style="padding-right:${!isRead ? '12px' : '0'};">
            <div class="notif-title-row" style="gap:6px;">
              <span class="notif-title-text" style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;">
                ${priorityPill}
                <span>${sanitize(cleanTitle)}</span>
              </span>
              <span class="notif-time">${timeStr}</span>
            </div>
            <p class="notif-desc">${sanitize(descText)}</p>
          </div>
          ${!isRead ? `<span class="notif-unread-dot" style="${unreadDotStyle}"></span>` : ''}
        </div>
      `;
    }).join('');

    renderScopedIcons(listEl);
  }

  window.AdminCore.handleNotificationClick = function(id, link) {
    const readIds = getReadNotificationIds();
    if (id && !readIds.includes(id)) {
      readIds.push(id);
      saveReadNotificationIds(readIds);
    }
    renderNotificationUI();

    const dropdown = document.getElementById('notificationDropdown');
    const btn = document.getElementById('btnNotification');
    if (dropdown) dropdown.classList.remove('open');
    if (btn) btn.classList.remove('active');

    let targetUrl = String(link || '').trim();
    const matchedItem = notificationItems.find(it => String(it.id) === String(id));
    if (!targetUrl && matchedItem) {
      targetUrl = buildNotificationTargetUrl(matchedItem);
    }

    const pfx = getAdminPrefix();
    if (targetUrl.startsWith('/security')) {
      targetUrl = `${pfx}${targetUrl}`;
    } else if (targetUrl.startsWith('/admin/security') && pfx !== '/admin') {
      targetUrl = `${pfx}${targetUrl.slice('/admin'.length)}`;
    }

    if (!targetUrl) return;

    try {
      const parsed = new URL(targetUrl, window.location.origin);
      const isSecurityTarget = parsed.pathname.replace(/\/+$/, '').endsWith('/security');
      const onSecurityPage = !!document.getElementById('secPaneRegAbuse') || window.location.pathname.replace(/\/+$/, '').endsWith('/security');

      if (isSecurityTarget && onSecurityPage) {
        const targetTab = parsed.searchParams.get('tab') || 'reg-abuse';
        const targetAlert = parsed.searchParams.get('alert') || (matchedItem ? extractSecurityAlertId(matchedItem) : '');
        const cleanNextUrl = parsed.pathname + parsed.search;
        try {
          window.history.replaceState({ url: cleanNextUrl }, '', cleanNextUrl);
        } catch (_) {}
        switchSecurityTab(targetTab);
        if (targetAlert) {
          openRegAbuseInspector({ alertId: targetAlert });
        }
        return;
      }
    } catch (_) {}

    if (targetUrl !== (window.location.pathname + window.location.search)) {
      if (targetUrl.startsWith(pfx) || targetUrl.startsWith('/admin')) {
        AdminNavigator.navigateTo(targetUrl);
      } else {
        window.location.href = targetUrl;
      }
    }
  };

  window.AdminCore.markAllNotificationsRead = function() {
    const allIds = notificationItems.map(item => item.id);
    const readIds = Array.from(new Set([...getReadNotificationIds(), ...allIds]));
    saveReadNotificationIds(readIds);
    renderNotificationUI();
    showToast('Đã đánh dấu tất cả thông báo là đã đọc!', 'success');
  };

  window.AdminCore.clearAllNotifications = function() {
    const allIds = notificationItems.map(item => item.id);
    saveReadNotificationIds(allIds);
    notificationItems = [];
    renderNotificationUI();
    showToast('Đã dọn dẹp sạch danh sách thông báo!', 'info');
  };

  window.AdminCore.filterNotifications = function(tab, btn) {
    currentNotifFilter = tab;
    const tabs = document.querySelectorAll('.notif-tab');
    tabs.forEach(t => t.classList.remove('active'));
    if (btn) btn.classList.add('active');
    renderNotificationUI();
  };

  function initNotificationDropdown() {
    // Delegated click so persistent or re-rendered header buttons always work without listener leaks
    document.addEventListener('click', (e) => {
      const target = e.target;
      const btn = document.getElementById('btnNotification');
      const dropdown = document.getElementById('notificationDropdown');
      if (!btn || !dropdown) return;

      if (target && target.closest && target.closest('#btnNotification')) {
        e.stopPropagation();
        const isOpen = dropdown.classList.toggle('open');
        btn.classList.toggle('active', isOpen);
        if (isOpen) {
          fetchNotifications(notificationItems.length === 0);
        }
        return;
      }

      if (dropdown.classList.contains('open') && !dropdown.contains(target) && !btn.contains(target)) {
        dropdown.classList.remove('open');
        btn.classList.remove('active');
      }
    });

    if (!window.location.pathname.includes('/login')) {
      fetchNotifications(false);
    }

    // Singleton 45s polling that skips whenever tab is hidden
    if (!notificationPollTimer) {
      notificationPollTimer = setInterval(() => {
        if (document.hidden) return;
        if (window.location.pathname.includes('/login')) return;
        fetchNotifications(false);
      }, 45000);
    }
  }

  // ─── 6. SLIDE-OVER DRAWER INSPECTOR & HLS CLEANUP ───
  let activeHlsPreviewInstance = null;
  let activeDrawerCleanup = null;

  function destroyActiveHlsPreview() {
    if (activeHlsPreviewInstance) {
      try { activeHlsPreviewInstance.destroy(); } catch (_) {}
      activeHlsPreviewInstance = null;
    }
    const testVideo = document.getElementById('csTestVideo');
    if (testVideo) {
      try {
        testVideo.pause();
        testVideo.removeAttribute('src');
        testVideo.load();
      } catch (_) {}
    }
    AdminCore._csPlayingIdx = -1;
  }

  function resetDrawerChrome() {
    if (typeof activeDrawerCleanup === 'function') {
      try { activeDrawerCleanup(); } catch (_) {}
      activeDrawerCleanup = null;
    }
    const drawer = document.getElementById('slideDrawer');
    const statusSlot = document.getElementById('drawerStatusSlot');
    const footerMeta = document.getElementById('drawerFooterMeta');
    const primaryBtn = document.getElementById('drawerPrimaryBtn');
    const iconTag = document.getElementById('drawerIconTag');

    if (drawer) {
      drawer.classList.remove('cs-studio-drawer');
      if (drawer.dataset.customClass) {
        drawer.dataset.customClass.split(/\s+/).filter(Boolean).forEach((cls) => drawer.classList.remove(cls));
        delete drawer.dataset.customClass;
      }
    }
    if (statusSlot) {
      statusSlot.innerHTML = '';
      statusSlot.style.display = 'none';
    }
    if (footerMeta) {
      footerMeta.innerHTML = '';
      footerMeta.style.display = 'none';
    }
    if (primaryBtn) {
      primaryBtn.classList.remove('cs-btn-publish');
    }
    if (iconTag) {
      iconTag.innerHTML = '<i data-lucide="eye"></i>';
      renderScopedIcons(iconTag);
    }
  }

  function openDrawer(title, subtitle, opts = {}) {
    destroyActiveHlsPreview();
    resetDrawerChrome();

    const options = opts && typeof opts === 'object' ? opts : {};
    const drawer = document.getElementById('slideDrawer');
    const backdrop = document.getElementById('drawerBackdrop');
    const titleEl = document.getElementById('drawerTitle');
    const subtitleEl = document.getElementById('drawerSubtitle');
    const primaryBtn = document.getElementById('drawerPrimaryBtn');
    const footer = document.getElementById('drawerFooter') || document.querySelector('#slideDrawer .drawer-footer');
    const statusSlot = document.getElementById('drawerStatusSlot');
    const iconTag = document.getElementById('drawerIconTag');

    if (drawer) {
      if (options.drawerClass) {
        const classes = String(options.drawerClass).split(/\s+/).filter(Boolean);
        classes.forEach((cls) => drawer.classList.add(cls));
        drawer.dataset.customClass = classes.join(' ');
      }
      drawer.classList.add('open');
    }
    if (backdrop) backdrop.classList.add('open');
    document.body.classList.toggle('drawer-open', true);
    if (footer) footer.style.display = '';
    if (titleEl && title !== undefined && title !== null) titleEl.textContent = title;
    if (subtitleEl && subtitle !== undefined && subtitle !== null) subtitleEl.textContent = subtitle;

    if (iconTag && options.icon) {
      iconTag.innerHTML = `<i data-lucide="${sanitize(options.icon)}"></i>`;
      renderScopedIcons(iconTag);
    }

    if (statusSlot && options.statusHtml) {
      statusSlot.innerHTML = options.statusHtml;
      statusSlot.style.display = '';
      renderScopedIcons(statusSlot);
    }

    const closeBtn = document.getElementById('drawerCloseBtn');
    if (closeBtn && !closeBtn.querySelector('svg')) {
      if (!closeBtn.querySelector('[data-lucide]')) {
        closeBtn.innerHTML = '<i data-lucide="x"></i>';
      }
      renderScopedIcons(closeBtn);
    }

    if (primaryBtn) {
      primaryBtn.style.display = '';
      primaryBtn.disabled = false;
      primaryBtn.textContent = 'Lưu Thay Đổi';
      primaryBtn.onclick = null;
    }
  }

  function closeDrawer() {
    destroyActiveHlsPreview();
    resetDrawerChrome();
    const drawer = document.getElementById('slideDrawer');
    const backdrop = document.getElementById('drawerBackdrop');
    if (drawer) drawer.classList.remove('open');
    if (backdrop) backdrop.classList.remove('open');
    document.body.classList.toggle('drawer-open', false);

    const content = document.getElementById('drawerContent');
    if (content) content.innerHTML = '';
  }

  function initDrawer() {
    const drawer = document.getElementById('slideDrawer');
    const closeBtn = document.getElementById('drawerCloseBtn');
    const backdrop = document.getElementById('drawerBackdrop');
    const secondaryBtn = document.getElementById('drawerSecondaryBtn');

    if (closeBtn) {
      closeBtn.addEventListener('click', closeDrawer);
      renderScopedIcons(closeBtn);
    }
    if (drawer) renderScopedIcons(drawer);
    if (backdrop) backdrop.addEventListener('click', closeDrawer);
    if (secondaryBtn) secondaryBtn.addEventListener('click', closeDrawer);
  }

  // ─── 7. MOVIE ACTIONS & INSPECTOR ───
  let movieControlsData = { dmca: [], hidden: [], featured: [] };

  async function fetchMovieControlsData(force = false) {
    if (!force && (movieControlsData.dmca.length > 0 || movieControlsData.hidden.length > 0 || movieControlsData.featured.length > 0)) {
      return movieControlsData;
    }
    try {
      const token = getAdminToken();
      const res = await fetch('/api/admin/movies/control', {
        headers: { 'Authorization': 'Bearer ' + token },
        credentials: 'same-origin',
        signal: getPageSignal()
      });
      if (res.ok) {
        const json = await res.json();
        if (json.success) {
          movieControlsData = {
            dmca: Array.isArray(json.dmca) ? json.dmca : [],
            hidden: Array.isArray(json.hidden) ? json.hidden : [],
            featured: Array.isArray(json.featured) ? json.featured : []
          };
        }
      }
    } catch (e) {
      if (e && e.name !== 'AbortError') {
        console.warn('[Admin] Fetch movie controls error:', e);
      }
    }
    return movieControlsData;
  }

  async function inspectMovie(slug) {
    const cleanSlug = String(slug || '').toLowerCase().trim();
    openDrawer('Chi Tiết Phim & Inspector Live Stream', `Slug: ${cleanSlug}`);
    const content = document.getElementById('drawerContent');
    if (!content) return;

    content.innerHTML = `
      <div style="padding: 20px; text-align: center; color: var(--text-muted);">
        <i data-lucide="loader" class="spin" style="width: 28px; height: 28px; color: var(--primary);"></i>
        <p style="margin-top: 10px;">Đang tải dữ liệu stream từ KKPhim/Ophim API...</p>
      </div>
    `;
    renderScopedIcons(content);

    try {
      // Đảm bảo dữ liệu DMCA, Hidden, Featured luôn đồng bộ mới nhất
      await fetchMovieControlsData(true);

      const res = await fetch(`${CONFIG.OPHIM_BASE}/phim/${encodeURIComponent(cleanSlug)}`);
      const data = await res.json();
      
      if (data && data.movie) {
        const m = data.movie;
        const episodes = data.episodes?.[0]?.server_data || [];
        const firstStreamUrl = episodes[0]?.link_embed || '';

        const isDMCA = (movieControlsData.dmca || []).includes(cleanSlug);
        const isHidden = (movieControlsData.hidden || []).includes(cleanSlug);
        const isFeatured = (movieControlsData.featured || []).includes(cleanSlug);

        let statusBannerHtml = '';
        if (isDMCA) {
          statusBannerHtml = `
            <div style="margin-bottom: 14px; padding: 12px 14px; border-radius: 8px; background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; display: flex; align-items: flex-start; gap: 10px; font-size: 13px;">
              <i data-lucide="shield-alert" style="width: 20px; height: 20px; color: #be123c; flex-shrink: 0; margin-top: 1px;"></i>
              <div>
                <strong style="color: #be123c; text-transform: uppercase;">⚠️ Phim Đang Bị Chặn DMCA (Bản Quyền)</strong>
                <div style="font-size: 12px; margin-top: 2px; color: #991b1b;">Người dùng truy cập vào phim này trên website sẽ bị hệ thống tự động chặn và thông báo khiếu nại bản quyền.</div>
              </div>
            </div>
          `;
        } else if (isHidden) {
          statusBannerHtml = `
            <div style="margin-bottom: 14px; padding: 12px 14px; border-radius: 8px; background: #fffbeb; border: 1px solid #fde68a; color: #92400e; display: flex; align-items: flex-start; gap: 10px; font-size: 13px;">
              <i data-lucide="eye-off" style="width: 20px; height: 20px; color: #b45309; flex-shrink: 0; margin-top: 1px;"></i>
              <div>
                <strong style="color: #b45309; text-transform: uppercase;">👁️ Phim Đang Bị Ẩn Khỏi Website</strong>
                <div style="font-size: 12px; margin-top: 2px; color: #92400e;">Phim này không xuất hiện trên trang chủ, danh sách, tìm kiếm và bị chặn truy cập trực tiếp.</div>
              </div>
            </div>
          `;
        } else if (isFeatured) {
          statusBannerHtml = `
            <div style="margin-bottom: 14px; padding: 12px 14px; border-radius: 8px; background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; display: flex; align-items: flex-start; gap: 10px; font-size: 13px;">
              <i data-lucide="star" style="width: 20px; height: 20px; color: #047857; flex-shrink: 0; margin-top: 1px;"></i>
              <div>
                <strong style="color: #047857; text-transform: uppercase;">⭐ Phim Đang Ghim Nổi Bật (Hero Showcase)</strong>
                <div style="font-size: 12px; margin-top: 2px; color: #065f46;">Phim được hiển thị ở các vị trí quảng bá ưu tiên trên trang chủ.</div>
              </div>
            </div>
          `;
        }

        const rawPoster = m.thumb_url || m.poster_url || '';
        const posterThumb = adminMediaThumb(rawPoster, 240, 80);

        content.innerHTML = `
          ${statusBannerHtml}

          <div class="inspector-section">
            <div style="display: flex; gap: 16px; align-items: flex-start;">
              <img src="${sanitize(posterThumb)}" data-original-url="${sanitize(rawPoster)}" loading="lazy" decoding="async" style="width: 100px; height: 140px; object-fit: cover; border-radius: 8px; border: 1px solid var(--border-default);" onerror="if(this.dataset.originalUrl && this.src !== this.dataset.originalUrl){ this.src = this.dataset.originalUrl; }">
              <div style="flex: 1;">
                <h3 style="font-size: 16px; font-weight: 700; color: var(--text-primary);">${sanitize(m.name)}</h3>
                <div style="font-size: 12px; color: var(--text-secondary); margin-bottom: 8px;">${sanitize(m.origin_name)} (${m.year})</div>
                <div style="display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 8px;">
                  <span class="badge badge-emerald">${sanitize(m.episode_current || 'Đang cập nhật')}</span>
                  <span class="badge badge-cyan">${sanitize(m.quality || 'Full HD')}</span>
                  <span class="badge badge-subtle">${sanitize(m.lang || 'Vietsub')}</span>
                </div>
                <div style="font-size: 12px; color: var(--text-secondary);">Thời lượng: ${sanitize(m.time || 'N/A')}</div>
              </div>
            </div>
          </div>

          <!-- Video Stream Player Preview -->
          <div class="inspector-section" style="margin-top: 16px;">
            <label class="form-label"><i data-lucide="play-circle" class="text-cyan"></i> Stream Player Preview (Embed):</label>
            <div style="position: relative; padding-bottom: 56.25%; height: 0; overflow: hidden; border-radius: 10px; background: #000; border: 1px solid var(--border-default);">
              <iframe src="${sanitize(firstStreamUrl)}" style="position: absolute; top:0; left: 0; width: 100%; height: 100%; border:0;" allowfullscreen></iframe>
            </div>
          </div>

          <!-- Episode Server Selector -->
          <div class="inspector-section" style="margin-top: 16px;">
            <label class="form-label"><i data-lucide="list"></i> Danh Sách Tập Phim (${episodes.length} Tập):</label>
            <div style="display: flex; gap: 6px; flex-wrap: wrap; max-height: 120px; overflow-y: auto; padding: 8px; background: var(--bg-secondary); border-radius: 8px; border: 1px solid var(--border-default);">
              ${episodes.map((ep, idx) => `
                <button class="btn btn-xs ${idx === 0 ? 'btn-primary' : 'btn-outline'}" onclick="AdminCore.switchPreviewEpisode('${sanitize(ep.link_embed)}')">
                  Tập ${sanitize(ep.name)}
                </button>
              `).join('')}
            </div>
          </div>

          <!-- Quick Controls -->
          <div class="inspector-section" style="margin-top: 16px;">
            <label class="form-label">Tác Vụ Quản Trị:</label>
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
              <button class="btn btn-primary" onclick="AdminCore.openCustomStreamModal('${cleanSlug}')" id="btnInspectCustomStream" style="grid-column: span 2; background: linear-gradient(135deg, #f59e0b, #d97706); border: none; color: #1c1917; font-weight: 800; display: flex; align-items: center; justify-content: center; gap: 8px; margin-bottom: 2px;" title="Gán link phát m3u8, R2 hoặc embed để chiếu phim trực tiếp lên website">
                <i data-lucide="clapperboard"></i> Gán Link Chiếu Phim / Bản Đẹp Rạp (R2 / M3U8)
              </button>
              <button class="btn ${isFeatured ? 'btn-primary' : 'btn-outline'}" onclick="AdminCore.toggleMovieFeatured('${cleanSlug}')" id="btnInspectFeatured" title="${isFeatured ? 'Bỏ ghim khỏi trang chủ' : 'Ghim phim lên trang chủ'}">
                <i data-lucide="${isFeatured ? 'star-off' : 'star'}"></i> ${isFeatured ? 'Bỏ Ghim Trang Chủ' : 'Ghim Trang Chủ'}
              </button>
              <button class="btn ${isHidden ? 'btn-warning' : 'btn-outline'}" onclick="AdminCore.toggleMovieHidden('${cleanSlug}')" id="btnInspectHidden" style="${isHidden ? 'background: #fffbeb; border-color: #d97706; color: #b45309;' : ''}" title="${isHidden ? 'Hiện phim trở lại trên website' : 'Ẩn phim khỏi website'}">
                <i data-lucide="${isHidden ? 'eye' : 'eye-off'}"></i> ${isHidden ? 'Hiện Lên Web' : 'Ẩn Khỏi Web'}
              </button>
              <button class="btn ${isDMCA ? 'btn-success' : 'btn-danger'}" onclick="${isDMCA ? `AdminCore.unblockDMCA('${cleanSlug}')` : `AdminCore.blockDMCA('${cleanSlug}')`}" id="btnInspectDMCA" style="grid-column: span 2; ${isDMCA ? 'background: #ecfdf5; border-color: #059669; color: #047857;' : ''}" title="${isDMCA ? 'Mở chặn vi phạm DMCA' : 'Chặn phim vi phạm bản quyền DMCA'}">
                <i data-lucide="${isDMCA ? 'shield-check' : 'shield-alert'}"></i> ${isDMCA ? 'Mở Chặn DMCA (Bỏ Khóa)' : 'Chặn DMCA (Báo Cáo Vi Phạm)'}
              </button>
            </div>
          </div>
        `;
        renderScopedIcons(content);
      }
    } catch (e) {
      content.innerHTML = `
        <div style="padding: 24px; text-align: center;">
          <i data-lucide="film" style="width: 40px; height: 40px; color: #b45309; margin-bottom: 8px;"></i>
          <h4 style="font-size: 15px; font-weight: 700; color: var(--text-primary); margin-bottom: 6px;">Phim Này Chưa Có Luồng Phát Trên API</h4>
          <p style="font-size: 12.5px; color: var(--text-secondary); margin-bottom: 16px; max-width: 320px; margin-left: auto; margin-right: auto;">
            Phim chiếu rạp hoặc phim mới chưa có trên máy chủ API công khai. Bạn có thể gán link phát tùy biến (Cloudflare R2 / M3U8 / Embed) để chiếu trực tiếp trên trang chính!
          </p>
          <button class="btn btn-primary" onclick="AdminCore.openCustomStreamModal('${cleanSlug}')" style="background: linear-gradient(135deg, #f59e0b, #d97706); border: none; color: #1c1917; font-weight: 800; display: inline-flex; align-items: center; gap: 8px;">
            <i data-lucide="clapperboard"></i> Gán Link Chiếu Cho Phim Này Ngay
          </button>
        </div>
      `;
      renderScopedIcons(content);
    }
  }

  // ─── 8. USER GAMIFICATION & FULL PROFILE INSPECTOR (ENTERPRISE 4-TABS) ───
  const FRAME_LABEL_MAP = Object.assign({
    'none': 'Mặc định (Không viền)',
    'frame_none': 'Mặc định (Không viền)',
    'vien_don': 'Neon Hồng',
    'dut_doan': 'Loading Blue',
    'vien_kep': 'Double Glow',
    'hao_quang': 'Hào Quang',
    'neon': 'Đèn Neon',
    'film': 'Film Cổ Điển',
    'canh_than': 'Cánh Thiên Thần',
    'sung_quy': 'Sừng Quỷ',
    'hoang_gia': 'Hoàng Gia Gold',
    'vang_oscar': 'Vàng Oscar',
    'rong_bay': 'Rồng Bay',
    'fire': 'Ngọn Lửa Thiêng',
    'sakura': 'Hoa Anh Đào',
    'cyber': 'Cyberpunk 2077',
    'disc_frame_1352691512143777956': 'Cân Bằng Thái Cực (Balance)',
    'disc_frame_1352696607715360902': 'Hồ Ly (Kitsune)',
    'disc_frame_1352687476317093888': 'Pháo Hoa Rực Rỡ',
    'disc_frame_1352687418418921532': 'Cầu Vồng Hugh',
    'disc_frame_1352687609780113562': 'Tô Mì Ramen',
    'color_divine_light': 'Màu Tên: Divine Light (Hào Quang)',
    'banner_cinema': 'Banner: Bom Tấn Rạp Phim'
  }, (typeof window !== 'undefined' && window.ADMIN_FRAMES_MAP) ? window.ADMIN_FRAMES_MAP : {});

  const FRAME_IMG_MAP = {
    'disc_frame_1352691512143777956': 'https://cdn.discordapp.com/avatar-decoration-presets/a_82e4df4028396ad5ccaaafb397fa6248.png?size=240&passthrough=true',
    'disc_frame_1352696607715360902': 'https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_be111e4303d634c55500202a61656e0b.png',
    'disc_frame_1352687476317093888': 'https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_0f4f1b40921ce680b60007e94427d1f2.png',
    'disc_frame_1352687418418921532': 'https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_0c0eeb351ae2cf48c6e1eee2cae49d40.png'
  };

  const FRAME_PRESETS = [
    { id: 'none', name: 'Mặc định (Không viền)' },
    { id: 'disc_frame_1352691512143777956', name: 'Balance (Âm Dương Rồng VIP)' },
    { id: 'disc_frame_1352696607715360902', name: 'Kitsune (Hồ Ly VIP)' },
    { id: 'disc_frame_1352687476317093888', name: 'Đĩa Nhạc Phim VIP' },
    { id: 'vien_don', name: 'Neon Hồng' },
    { id: 'dut_doan', name: 'Loading Blue' },
    { id: 'vien_kep', name: 'Double Glow' },
    { id: 'hao_quang', name: 'Hào Quang Vàng' },
    { id: 'neon', name: 'Đèn Neon Tím' },
    { id: 'film', name: 'Film Cổ Điển' },
    { id: 'canh_than', name: 'Cánh Thiên Thần' },
    { id: 'sung_quy', name: 'Sừng Quỷ Satan' },
    { id: 'hoang_gia', name: 'Hoàng Gia Gold' },
    { id: 'vang_oscar', name: 'Vàng Oscar' },
    { id: 'rong_bay', name: 'Rồng Bay Thần Thoại' },
    { id: 'fire', name: 'Ngọn Lửa Thiêng' },
    { id: 'sakura', name: 'Hoa Anh Đào Sakura' },
    { id: 'cyber', name: 'Cyberpunk 2077' }
  ];

  const BANNER_PRESETS = [
    { id: 'banner_cinema', name: 'Bom Tấn Rạp Phim (VIP)' },
    { id: 'banner_default', name: 'Mặc Định (Nightfall)' },
    { id: 'banner_gold', name: 'Hoàng Gia Gold' },
    { id: 'banner_cyber', name: 'Cyberpunk Neon 2026' },
    { id: 'banner_sakura', name: 'Hoa Anh Đào Sakura' },
    { id: 'b1', name: 'Rạp Chiếu Phim Cổ Điển' }
  ];

  window.AdminCore.switchUserInspectorTab = function(tabId) {
    document.querySelectorAll('.insp-tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.insp-tab-pane').forEach(p => p.style.display = 'none');
    
    const targetBtn = document.getElementById('inspTabBtn_' + tabId);
    const targetPane = document.getElementById('inspTabPane_' + tabId);
    if (targetBtn) targetBtn.classList.add('active');
    if (targetPane) targetPane.style.display = 'block';

    const isReadOnlyTab = (tabId === 'ledger' || tabId === 'transactions' || tabId === 'smarttv');
    const footer = document.getElementById('drawerFooter') || document.querySelector('#slideDrawer .drawer-footer');
    if (footer) {
      footer.style.display = isReadOnlyTab ? 'none' : '';
    }
  };

  let _sidebarTvSse = null;
  let _sidebarTvSseRetryTimer = null;
  let _sidebarTvSseRetries = 0;

  function formatTvRealtimeToast(baseMsg, deliveredCount) {
    const msg = String(baseMsg || '').trim();
    if (typeof deliveredCount !== 'number' || !Number.isFinite(deliveredCount)) return msg;
    if (/đồng bộ tức thì|smart tv đang mở|tv đang mở/i.test(msg)) return msg;
    if (deliveredCount > 0) {
      return `${msg} — Đã đồng bộ tức thì tới ${formatNumber(deliveredCount)} Smart TV đang mở.`;
    }
    return msg;
  }

  function updateSidebarTvBadge(onlineCount) {
    const badge = document.getElementById('sidebarTvOnlineBadge');
    if (!badge) return;
    const count = Math.max(0, Number(onlineCount) || 0);
    if (count > 0) {
      badge.textContent = `${count} LIVE`;
      badge.style.display = 'inline-flex';
    } else {
      badge.textContent = '0 LIVE';
      badge.style.display = 'none';
    }
  }

  function pauseSidebarTvStream() {
    clearTimeout(_sidebarTvSseRetryTimer);
    _sidebarTvSseRetryTimer = null;
    if (_sidebarTvSse) {
      try { _sidebarTvSse.close(); } catch (_) {}
      _sidebarTvSse = null;
    }
  }

  function startSidebarTvStream() {
    if (typeof window.EventSource === 'undefined') return;
    if (document.getElementById('tvAdminPageRoot')) {
      pauseSidebarTvStream();
      return;
    }
    if (!document.getElementById('sidebarTvOnlineBadge')) return;
    if (_sidebarTvSse) return;

    // P0-3: Cookie-only SSE auth (HttpOnly aphim_admin_session) — never leak JWT in URL/logs
    let es;
    try {
      es = new window.EventSource('/api/admin/tv/stream', { withCredentials: true });
    } catch (_) {
      return;
    }
    _sidebarTvSse = es;

    const syncFromPayload = (ev) => {
      try {
        const payload = JSON.parse(ev.data || '{}');
        const stats = payload.onlineStats || payload.stats || payload;
        const count = Number(stats.onlineTotal ?? stats.total);
        if (Number.isFinite(count)) {
          updateSidebarTvBadge(count);
        }
      } catch (_) {}
    };

    es.onopen = () => { _sidebarTvSseRetries = 0; };
    es.addEventListener('init', (ev) => { _sidebarTvSseRetries = 0; syncFromPayload(ev); });
    es.addEventListener('presence_update', syncFromPayload);
    es.addEventListener('session_revoked', syncFromPayload);
    es.addEventListener('device_banned', syncFromPayload);

    es.onerror = () => {
      if (_sidebarTvSse !== es) return;
      pauseSidebarTvStream();
      if (document.getElementById('tvAdminPageRoot') || document.hidden) return;
      if (_sidebarTvSseRetries >= 4) return;
      const delays = [5000, 12000, 25000, 45000];
      const waitMs = delays[Math.min(_sidebarTvSseRetries, delays.length - 1)];
      _sidebarTvSseRetries++;
      _sidebarTvSseRetryTimer = setTimeout(() => {
        if (!document.hidden && !document.getElementById('tvAdminPageRoot')) {
          startSidebarTvStream();
        }
      }, waitMs);
    };
  }

  function renderUserInspectorTvCards(userId, tvInfo) {
    const devices = Array.isArray(tvInfo?.devices) ? tvInfo.devices : [];
    if (devices.length === 0) {
      return `
        <div style="padding: 26px 16px; text-align: center; color: #78716c; background: #faf7f2; border: 1px dashed #d6ccbc; border-radius: 10px;">
          <div style="margin-bottom: 6px;"><i data-lucide="tv" style="width: 24px; height: 24px; color: #a8a29e;"></i></div>
          <div style="font-size: 13px; font-weight: 700; color: #44403c;">Chưa có thiết bị Smart TV nào gắn với tài khoản này</div>
          <div style="font-size: 11.5px; margin-top: 2px;">Khi người dùng ghép mã QR hoặc đăng nhập trên Smart TV, thiết bị sẽ hiển thị tại đây.</div>
        </div>
      `;
    }

    return devices.map((dev) => {
      const sid = String(dev.session_id || dev._id || '');
      const tvId = String(dev.tv_id || '');
      const devName = String(dev.device_name || 'Smart TV');
      const brandModel = [dev.brand && dev.brand !== 'Unknown' ? dev.brand : '', dev.model || ''].filter(Boolean).join(' ') || (dev.platform_label || dev.platform || 'Web TV');
      const isBanned = Boolean(dev.isBannedDevice || dev.is_banned);
      const isRevoked = Boolean(dev.revoked);
      const isOnline = Boolean(!isRevoked && dev.isOnline);
      const isWatching = isOnline && dev.presenceState === 'watching';
      const lastAct = dev.last_heartbeat_at || dev.last_active_at || dev.created_at;
      const lastActText = lastAct ? new Date(lastAct).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }) : '—';
      const methodLabel = dev.login_method === 'qr' ? 'QR' : (dev.login_method === 'activation_code' ? 'Mã kích hoạt' : 'Mật khẩu');

      let statusBadge = '<span style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:10.5px;font-weight:800;background:#f5f0e6;color:#57534e;border:1px solid #e7e0d3;">Offline</span>';
      if (isBanned) {
        statusBadge = '<span style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:10.5px;font-weight:800;background:#fef2f2;color:#be123c;border:1px solid #fecaca;">Bị khóa cứng</span>';
      } else if (isRevoked) {
        statusBadge = '<span style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:10.5px;font-weight:800;background:#fffbeb;color:#b45309;border:1px solid #fde68a;">Đã đăng xuất</span>';
      } else if (isWatching) {
        statusBadge = '<span style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:10.5px;font-weight:800;background:#eef2ff;color:#3730a3;border:1px solid #c7d2fe;"><span style="width:6px;height:6px;border-radius:50%;background:#4f46e5;"></span> Đang xem</span>';
      } else if (isOnline) {
        statusBadge = '<span style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:10.5px;font-weight:800;background:#ecfdf5;color:#047857;border:1px solid #a7f3d0;"><span style="width:6px;height:6px;border-radius:50%;background:#10b981;"></span> Online</span>';
      }

      const escJsAttr = (v) => sanitize(String(v ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, ' '));
      const safeSid = escJsAttr(sid);
      const safeTvId = escJsAttr(tvId);
      const safeName = escJsAttr(devName);
      const safeUid = escJsAttr(String(userId));

      return `
        <div style="background:#ffffff;border:1px solid #e7e0d3;border-radius:11px;padding:12px 14px;margin-bottom:10px;">
          <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;">
              <div style="width:34px;height:34px;border-radius:9px;background:${isBanned ? '#fff1f2' : (isOnline ? '#ecfdf5' : '#f5f0e6')};border:1px solid ${isBanned ? '#fecdd3' : (isOnline ? '#a7f3d0' : '#e7e0d3')};color:${isBanned ? '#be123c' : (isOnline ? '#047857' : '#57534e')};display:flex;align-items:center;justify-content:center;flex-shrink:0;">
                <i data-lucide="tv" style="width:16px;height:16px;"></i>
              </div>
              <div style="min-width:0;">
                <div style="font-size:13px;font-weight:800;color:#1c1917;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${sanitize(devName)}</div>
                <div style="font-size:11.5px;color:#78716c;margin-top:1px;">${sanitize(brandModel)} &middot; APK v${sanitize(dev.app_version || '1.1.0')} &middot; ${sanitize(methodLabel)}</div>
              </div>
            </div>
            ${statusBadge}
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:10px;padding-top:9px;border-top:1px solid #f0eae0;">
            <div style="font-size:11px;color:#57534e;display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <code style="background:#e0f2fe;color:#0369a1;padding:1px 6px;border-radius:4px;font-weight:700;">${sanitize(dev.ip_address || '—')}</code>
              <span>Hoạt động: ${sanitize(lastActText)}</span>
            </div>
            <div style="display:flex;align-items:center;gap:6px;">
              ${!isRevoked && sid ? `
                <button type="button" class="btn btn-xs btn-outline" style="font-size:11px;padding:4px 9px;" onclick="AdminCore.revokeTvSessionQuick('${safeSid}', '${safeName}', function(){ AdminCore.refreshUserInspectorTvTab('${safeUid}'); })">
                  <i data-lucide="log-out" style="width:12px;height:12px;"></i> Đăng xuất
                </button>
              ` : ''}
              ${tvId ? (isBanned ? `
                <button type="button" class="btn btn-xs btn-outline" style="font-size:11px;padding:4px 9px;color:#047857;border-color:#a7f3d0;background:#ecfdf5;" onclick="AdminCore.unbanTvDeviceQuick('${safeTvId}', '${safeName}', function(){ AdminCore.refreshUserInspectorTvTab('${safeUid}'); })">
                  <i data-lucide="unlock" style="width:12px;height:12px;"></i> Mở khóa
                </button>
              ` : `
                <button type="button" class="btn btn-xs btn-outline" style="font-size:11px;padding:4px 9px;color:#be123c;border-color:#fecdd3;background:#fff1f2;" onclick="AdminCore.openBanTvDevicePinModal({ tvId: '${safeTvId}', hardwareId: '${escJsAttr(dev.hardware_id || '')}', deviceName: '${safeName}', brand: '${escJsAttr(dev.brand || '')}', model: '${escJsAttr(dev.model || '')}', ip: '${escJsAttr(dev.ip_address || '')}' }, function(){ AdminCore.refreshUserInspectorTvTab('${safeUid}'); })">
                  <i data-lucide="shield-ban" style="width:12px;height:12px;"></i> Khóa TV ID
                </button>
              `) : ''}
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  async function refreshUserInspectorTvTab(userId) {
    if (!userId) return;
    try {
      const token = getAdminToken();
      const res = await fetch(`/api/admin/tv/users/${encodeURIComponent(userId)}/devices`, {
        headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' },
        credentials: 'same-origin'
      });
      if (!res.ok) return;
      const tvData = await res.json();
      if (!tvData || !tvData.success) return;

      const activeCount = Number(tvData.activeCount || 0);
      const limit = Number(tvData.limit || 1);
      const onlineCount = Number(tvData.onlineCount || 0);

      if (window._inspectedUserDeleteCtx && String(window._inspectedUserDeleteCtx.id) === String(userId)) {
        window._inspectedUserDeleteCtx.tvCount = activeCount;
        window._inspectedUserDeleteCtx.tvOnlineCount = onlineCount;
      }

      const tabBtn = document.getElementById('inspTabBtn_smarttv');
      if (tabBtn) tabBtn.textContent = `Smart TV (${activeCount})`;

      const summaryTxt = document.getElementById('inspProfileTvSummaryText');
      if (summaryTxt) {
        summaryTxt.innerHTML = `Thiết bị Smart TV đã gắn: <strong>${activeCount} / ${limit} TV</strong> (${onlineCount} đang online)`;
      }

      const quotaEl = document.getElementById('inspSmartTvQuotaSummary');
      if (quotaEl) {
        quotaEl.innerHTML = `<strong>${activeCount} / ${limit} TV</strong> đang gắn &middot; <span style="color:#047857;font-weight:700;">${onlineCount} đang online</span>`;
      }

      const revokeAllBtn = document.getElementById('btnInspRevokeAllTv');
      if (revokeAllBtn) revokeAllBtn.disabled = activeCount <= 0;

      const listEl = document.getElementById('inspSmartTvListContainer');
      if (listEl) {
        listEl.innerHTML = renderUserInspectorTvCards(userId, tvData);
        renderScopedIcons(listEl);
      }

      if (window.SmartTvAdmin && typeof window.SmartTvAdmin.refreshAll === 'function' && document.getElementById('tvAdminPageRoot')) {
        window.SmartTvAdmin.refreshAll(false);
      }
    } catch (_) {}
  }

  async function inspectUser(userOrId, nameArg, emailArg, roleArg, xuArg, levelArg, streakArg) {
    let user = null;
    if (typeof userOrId === 'object' && userOrId !== null) {
      user = userOrId;
    } else if (typeof userOrId === 'string') {
      user = window._loadedUsersMap ? window._loadedUsersMap[userOrId] : null;
    }
    const userId = user?.id || userOrId;
    ensureStylesheet('/css/admin-users.css?v=20261225ledger1');
    const ledgerScriptReady = ensureScript('/js/admin/admin-coin-ledger.js?v=20261225ledger1', () => !!window.AdminCoinLedger);

    openDrawer(`Quản Trị Thành Viên`, `ID: ${userId}`);
    const content = document.getElementById('drawerContent');
    if (!content) return;

    // Loading Skeleton
    content.innerHTML = `
      <div style="padding: 40px 20px; text-align: center; color: var(--text-dim);">
        <div style="font-size: 15px; font-weight: 600; margin-bottom: 8px;">Đang tải hồ sơ & lịch sử giao dịch...</div>
        <div style="font-size: 12px; color: var(--text-secondary);">Truy vấn thông tin tài khoản, ví Xu, gói VIP và túi đồ.</div>
      </div>
    `;

    const token = getAdminToken();
    let detailsData = null;
    let txsData = null;
    let tvData = null;

    try {
      const [resDetails, resTv] = await Promise.all([
        fetch(`/api/admin/users/${encodeURIComponent(userId)}/details`, {
          headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' },
          credentials: 'same-origin',
          signal: getPageSignal()
        }),
        fetch(`/api/admin/tv/users/${encodeURIComponent(userId)}/devices`, {
          headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' },
          credentials: 'same-origin',
          signal: getPageSignal()
        }).catch(() => null),
        ledgerScriptReady.catch(() => null)
      ]);

      if (resDetails && resDetails.ok) {
        const jsonD = await resDetails.json();
        if (jsonD.success) {
          detailsData = jsonD;
          // Reuse embedded transactions from /details when present to avoid redundant 2nd API call
          if (Array.isArray(jsonD.transactions)) {
            txsData = jsonD.transactions;
          }
        }
      }

      if (resTv && resTv.ok) {
        const jsonTv = await resTv.json().catch(() => null);
        if (jsonTv && jsonTv.success) {
          tvData = jsonTv;
        }
      }

      if (!Array.isArray(txsData)) {
        const resTxs = await fetch(`/api/admin/users/${encodeURIComponent(userId)}/transactions?limit=50`, {
          headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' },
          credentials: 'same-origin',
          signal: getPageSignal()
        });
        if (resTxs.ok) {
          const jsonT = await resTxs.json();
          if (jsonT.success && Array.isArray(jsonT.transactions)) {
            txsData = jsonT.transactions;
          }
        }
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      console.warn('[Admin Inspector] Fetch details error:', err);
    }

    const liveUser = detailsData?.user || user || {};
    const vipInfo = detailsData?.vip || {};
    const stats = detailsData?.stats || {};
    const transactions = txsData || [];
    const coinLedger = Array.isArray(detailsData?.coin_ledger) ? detailsData.coin_ledger : [];
    const safeUserIdAttr = sanitize(String(userId).replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
    const targetRoleLower = String(liveUser.role || 'user').trim().toLowerCase();
    const isProtectedAdminTarget = ['admin', 'superadmin', 'super_admin'].includes(targetRoleLower);

    const tvDevicesList = Array.isArray(tvData?.devices) ? tvData.devices : [];
    const tvActiveCount = typeof tvData?.activeCount === 'number'
      ? tvData.activeCount
      : (typeof liveUser.tvCount === 'number' ? liveUser.tvCount : tvDevicesList.filter(d => !d.revoked).length);
    const tvOnlineCount = typeof tvData?.onlineCount === 'number'
      ? tvData.onlineCount
      : (typeof liveUser.tvOnlineCount === 'number' ? liveUser.tvOnlineCount : tvDevicesList.filter(d => !d.revoked && d.isOnline).length);
    const tvLimit = typeof tvData?.limit === 'number'
      ? tvData.limit
      : (isProtectedAdminTarget ? 20 : (vipInfo.active || targetRoleLower === 'vip' ? 3 : 1));

    // Lưu ngữ cảnh an toàn cho Modal Xác Thực PIN Xóa Tài Khoản (tránh chèn trực tiếp chuỗi vào inline onclick)
    window._inspectedUserDeleteCtx = {
      id: String(userId),
      name: String(liveUser.name || 'Người dùng'),
      email: String(liveUser.email || ''),
      role: targetRoleLower,
      xu: Number(liveUser.xu) || 0,
      totalDepositVnd: Number(stats.total_spent_vnd) || 0,
      tvCount: tvActiveCount,
      tvOnlineCount: tvOnlineCount,
      isProtectedAdmin: isProtectedAdminTarget
    };

    const avatarUrl = liveUser.avatar_url || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=100&auto=format&fit=crop&q=80';
    const avatarThumb = adminMediaThumb(avatarUrl, 128, 80);
    const equippedFrame = liveUser.equipped_frame || 'none';
    const equippedBanner = liveUser.equipped_banner || 'banner_cinema';
    const ownedItems = liveUser.owned_items || [];

    // Lấy URL hình khung trang trí thực tế (đồng bộ thêm window.ADMIN_FRAMES_MAP nếu nạp động qua PJAX)
    mergeDynamicFramesMap();
    const frameImgUrl = liveUser.equipped_frame_url || FRAME_IMG_MAP[equippedFrame] || '';
    const frameDisplayName = liveUser.equipped_frame_name || FRAME_LABEL_MAP[equippedFrame] || ('Khung: ' + equippedFrame);

    // Format currency using shared Intl instances
    const formatVnd = (num) => VN_CURRENCY_FMT.format(Number(num) || 0);
    const formatXu = (num) => VN_NUMBER_FMT.format(Number(num) || 0);

    const vipStatusText = vipInfo.active 
      ? `VIP Active (${vipInfo.current?.plan || 'PREMIUM'})` 
      : (liveUser.role === 'vip' ? 'VIP Hoạt Động' : 'Chưa có VIP');

    // Dynamic select options
    const isFrameInPresets = FRAME_PRESETS.some(f => f.id === equippedFrame);
    let frameOptionsHtml = '';
    if (!isFrameInPresets && equippedFrame && equippedFrame !== 'none' && equippedFrame !== 'frame_none') {
      frameOptionsHtml += `<option value="${sanitize(equippedFrame)}" selected>✨ ${sanitize(frameDisplayName)} (Đang dùng)</option>`;
    }
    frameOptionsHtml += FRAME_PRESETS.map(f => `
      <option value="${sanitize(f.id)}" ${equippedFrame === f.id ? 'selected' : ''}>${sanitize(f.name)}</option>
    `).join('');

    content.innerHTML = `
      <!-- HEADER USER BADGE (LIVE AVATAR + REAL FRAME DECORATION) -->
      <div style="background: #faf7f2; border: 1px solid #e7e0d3; border-radius: 12px; padding: 16px; margin-bottom: 14px;">
        <div style="display: flex; gap: 14px; align-items: center;">
          <div style="position: relative; width: 68px; height: 68px; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;">
            <img id="drawerAvatarPreview" src="${sanitize(avatarThumb)}" data-original-url="${sanitize(avatarUrl)}" loading="lazy" decoding="async" onerror="this.src='https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=100&auto=format&fit=crop&q=80'" style="width: 52px; height: 52px; border-radius: 50%; object-fit: cover;">
            ${frameImgUrl ? `<img id="drawerFramePreview" src="${sanitize(frameImgUrl)}" loading="lazy" decoding="async" style="position: absolute; inset: -4px; width: 76px; height: 76px; pointer-events: none; object-fit: contain;">` : ''}
          </div>
          <div style="flex: 1; min-width: 0;">
            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
              <h3 style="font-size: 16px; font-weight: 800; color: #1c1917; margin: 0;">${sanitize(liveUser.name || 'Người dùng')}</h3>
              <span class="tag-block ${liveUser.role === 'admin' ? 'tag-admin' : (liveUser.role === 'vip' ? 'tag-vip' : 'tag-user')}">
                ${sanitize((liveUser.role || 'USER').toUpperCase())}
              </span>
              ${liveUser.is_blocked ? '<span class="tag-block tag-admin">BỊ KHÓA</span>' : '<span class="status-pill active" style="font-size: 11px;"><span class="dot"></span> Hoạt Động</span>'}
            </div>
            <div style="font-size: 12px; color: #78716c; margin-top: 3px; word-break: break-all;">
              ${sanitize(liveUser.email || '')} ${liveUser.phone ? '• ' + sanitize(liveUser.phone) : ''}
            </div>
            <div style="display: flex; gap: 6px; margin-top: 6px; flex-wrap: wrap;">
              <span class="tag-xu-block">${formatXu(liveUser.xu)} Xu</span>
              <span class="tag-level-block">Lv.${sanitize(liveUser.level || 1)} (${sanitize(liveUser.xp || 0)} XP)</span>
              <span class="tag-frame-block">${sanitize(frameDisplayName)}</span>
              <span class="tag-streak-block ${liveUser.streak_current > 0 ? 'tag-streak-active' : 'tag-streak-zero'}">Streak: ${sanitize(liveUser.streak_current || 0)}/7 Ngày</span>
            </div>
          </div>
        </div>
      </div>

      <!-- 5 MODERN TABS NAVIGATION -->
      <div class="inspector-nav-tabs" style="display:flex;flex-wrap:wrap;gap:4px;background:#f5f0e6;padding:4px;border-radius:10px;margin-bottom:16px;">
        <button type="button" class="insp-tab-btn active" id="inspTabBtn_profile" onclick="AdminCore.switchUserInspectorTab('profile')">
          Hồ Sơ
        </button>
        <button type="button" class="insp-tab-btn" id="inspTabBtn_ledger" onclick="AdminCore.switchUserInspectorTab('ledger')">
          Xu &amp; Lộ Trình (${coinLedger.length > 0 ? coinLedger.length : transactions.length})
        </button>
        <button type="button" class="insp-tab-btn" id="inspTabBtn_inventory" onclick="AdminCore.switchUserInspectorTab('inventory')">
          Túi Đồ (${ownedItems.length})
        </button>
        <button type="button" class="insp-tab-btn" id="inspTabBtn_actions" onclick="AdminCore.switchUserInspectorTab('actions')">
          Thao Tác
        </button>
        <button type="button" class="insp-tab-btn" id="inspTabBtn_smarttv" onclick="AdminCore.switchUserInspectorTab('smarttv')">
          Smart TV (${tvActiveCount})
        </button>
      </div>

      <!-- TAB 1: HỒ SƠ & TỔNG QUAN -->
      <div class="insp-tab-pane" id="inspTabPane_profile">
        <!-- 4 STAT TILES (MODERN COLORED BLOCKS) -->
        <div class="stat-tile-grid">
          <div class="stat-tile-card">
            <div class="stat-tile-title">TỔNG NẠP (VND)</div>
            <div class="stat-tile-val" style="color: #059669;">${formatVnd(stats.total_spent_vnd)}</div>
          </div>
          <div class="stat-tile-card">
            <div class="stat-tile-title">SỐ DƯ XU HIỆN CÓ</div>
            <div class="stat-tile-val" style="color: #d97706;">${formatXu(liveUser.xu)} Xu</div>
          </div>
          <div class="stat-tile-card">
            <div class="stat-tile-title">TỔNG XU ĐÃ TIÊU</div>
            <div class="stat-tile-val" style="color: #e11d48;">${formatXu(stats.total_xu_spent)} Xu</div>
          </div>
          <div class="stat-tile-card">
            <div class="stat-tile-title">GÓI VIP HIỆN TẠI</div>
            <div class="stat-tile-val" style="color: #7c3aed; font-size: 14px;">${sanitize(vipStatusText)}</div>
          </div>
        </div>

        <!-- SMART TV QUICK SUMMARY STRIP -->
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:10px 13px;background:#faf7f2;border:1px solid ${tvActiveCount > tvLimit ? '#fda4af' : '#e7e0d3'};border-radius:10px;margin-bottom:14px;">
          <div style="display:flex;align-items:center;gap:8px;font-size:12.5px;color:#292524;">
            <span style="width:28px;height:28px;border-radius:8px;background:${tvOnlineCount > 0 ? '#ecfdf5' : '#ffffff'};border:1px solid ${tvOnlineCount > 0 ? '#a7f3d0' : '#e7e0d3'};color:${tvOnlineCount > 0 ? '#047857' : '#4f46e5'};display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;">
              <i data-lucide="tv" style="width:14px;height:14px;"></i>
            </span>
            <span id="inspProfileTvSummaryText">Thiết bị Smart TV đã gắn: <strong>${tvActiveCount} / ${tvLimit} TV</strong> (${tvOnlineCount} đang online)</span>
          </div>
          <button type="button" class="btn btn-xs btn-outline" style="font-size:11.5px;padding:4px 10px;font-weight:700;" onclick="AdminCore.switchUserInspectorTab('smarttv')">
            Quản lý Smart TV
          </button>
        </div>

        <div style="background: #ffffff; border: 1px solid #e7e0d3; border-radius: 10px; padding: 14px; margin-bottom: 12px;">
          <h4 style="font-size: 13px; font-weight: 700; color: #1c1917; margin-bottom: 12px;">Thông Tin Cá Nhân</h4>
          
          <div style="margin-bottom: 10px;">
            <label class="form-label" style="font-size: 11px; font-weight: 600;">Tên Người Dùng:</label>
            <input type="text" id="userNameInput" class="form-control" value="${sanitize(liveUser.name || '')}">
          </div>

          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 10px;">
            <div>
              <label class="form-label" style="font-size: 11px; font-weight: 600;">Số Điện Thoại:</label>
              <input type="text" id="userPhoneInput" class="form-control" value="${sanitize(liveUser.phone || '')}" placeholder="09xxxx">
            </div>
            <div>
              <label class="form-label" style="font-size: 11px; font-weight: 600;">Phân Quyền:</label>
              <select id="userRoleSelect" class="form-control">
                <option value="user" ${liveUser.role === 'user' ? 'selected' : ''}>Thành Viên Thường</option>
                <option value="vip" ${liveUser.role === 'vip' ? 'selected' : ''}>Thành Viên VIP</option>
                <option value="mod" ${liveUser.role === 'mod' ? 'selected' : ''}>Kiểm Duyệt Viên</option>
                <option value="admin" ${liveUser.role === 'admin' ? 'selected' : ''}>Quản Trị Viên (Admin)</option>
              </select>
            </div>
          </div>

          <div style="margin-bottom: 10px;">
            <label class="form-label" style="font-size: 11px; font-weight: 600;">Avatar URL:</label>
            <input type="text" id="userAvatarInput" class="form-control" value="${sanitize(liveUser.avatar_url || '')}" placeholder="https://..." oninput="document.getElementById('drawerAvatarPreview').src = this.value || ''">
          </div>

          <div>
            <label class="form-label" style="font-size: 11px; font-weight: 600;">Profile Cover URL:</label>
            <input type="text" id="userCoverInput" class="form-control" value="${sanitize(liveUser.profile_cover || '')}" placeholder="https://...">
          </div>
        </div>
      </div>

      <!-- TAB 2: LỊCH SỬ GIAO DỊCH, LỘ TRÌNH XU & ĐIỀU CHỈNH XU -->
      <div class="insp-tab-pane" id="inspTabPane_ledger" style="display: none;">
        <!-- Compact Adjust Xu with Reason Form -->
        <div class="insp-xu-adjust-card">
          <div class="insp-xu-adjust-header">
            <span class="insp-xu-adjust-title">
              <i data-lucide="coins"></i> Cộng / Trừ Xu có lý do
            </span>
            <span style="font-size: 11.5px; color: var(--text-muted, #78716c); font-variant-numeric: tabular-nums;">
              Hiện có: <strong>${formatXu(liveUser.xu)} Xu</strong>
            </span>
          </div>
          <div class="insp-xu-quick-row">
            <button type="button" class="insp-xu-chip neg" onclick="document.getElementById('inspAdjXuAmount').value='-50'">-50</button>
            <button type="button" class="insp-xu-chip neg" onclick="document.getElementById('inspAdjXuAmount').value='-10'">-10</button>
            <button type="button" class="insp-xu-chip pos" onclick="document.getElementById('inspAdjXuAmount').value='10'">+10</button>
            <button type="button" class="insp-xu-chip pos" onclick="document.getElementById('inspAdjXuAmount').value='50'">+50</button>
            <button type="button" class="insp-xu-chip pos" onclick="document.getElementById('inspAdjXuAmount').value='100'">+100</button>
          </div>
          <form class="insp-xu-adjust-grid" onsubmit="event.preventDefault(); window.AdminCoinLedger && window.AdminCoinLedger.submitDrawerAdjustXu('${safeUserIdAttr}');">
            <input type="number" id="inspAdjXuAmount" class="form-control" step="1" placeholder="+/- Xu" required style="font-weight:700;font-variant-numeric:tabular-nums;">
            <input type="text" id="inspAdjXuReason" class="form-control" maxlength="250" placeholder="Lý do điều chỉnh (bắt buộc)..." required>
            <button type="submit" id="inspAdjXuSubmitBtn" class="btn btn-primary" style="height:38px;padding:0 14px;white-space:nowrap;">
              Áp Dụng
            </button>
          </form>
          <div class="insp-xu-adjust-feedback" id="inspAdjXuFeedback" role="status"></div>
        </div>

        <!-- Compact CoinLedger Timeline -->
        <div class="insp-cl-card">
          <div class="insp-cl-header">
            <span class="insp-cl-title">
              <i data-lucide="scroll-text"></i> Lộ Trình Xu (CoinLedger)
            </span>
            <span style="font-size: 12px; color: var(--text-muted, #78716c); font-variant-numeric: tabular-nums;">${coinLedger.length} bản ghi gần nhất</span>
          </div>
          <div class="insp-cl-list">
            ${window.AdminCoinLedger && typeof window.AdminCoinLedger.renderUserLedgerHtml === 'function'
              ? window.AdminCoinLedger.renderUserLedgerHtml(coinLedger)
              : (coinLedger.length === 0
                  ? '<div class="insp-cl-empty">Chưa có biến động nào trong Lộ Trình Xu (CoinLedger).</div>'
                  : coinLedger.map(e => `
                    <div class="insp-cl-item">
                      <div class="insp-cl-item-top">
                        <span class="cl-source-badge cl-tone-slate">${sanitize(e.source || 'system')}</span>
                        <span class="${(Number(e.delta_xu) || 0) >= 0 ? 'cl-delta-pos' : 'cl-delta-neg'}">${(Number(e.delta_xu) || 0) > 0 ? '+' : ''}${Number(e.delta_xu) || 0} Xu</span>
                      </div>
                      ${e.reason ? `<div class="insp-cl-item-reason">${sanitize(e.reason)}</div>` : ''}
                      <div class="insp-cl-item-meta">
                        <span>${sanitize(e.created_at ? new Date(e.created_at).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }) : '—')}</span>
                        <span>${(e.balance_before !== undefined && e.balance_after !== undefined) ? `Số dư: ${formatXu(e.balance_before)} → ${formatXu(e.balance_after)}` : ''}</span>
                      </div>
                    </div>
                  `).join(''))}
          </div>
        </div>

        <div style="background: #ffffff; border: 1px solid #e7e0d3; border-radius: 10px; overflow: hidden; margin-bottom: 14px;">
          <div style="padding: 12px 14px; background: #faf7f2; border-bottom: 1px solid #e7e0d3; display: flex; justify-content: space-between; align-items: center;">
            <span style="font-size: 13px; font-weight: 700; color: #1c1917;">Sổ Cái Giao Dịch &amp; Tiêu Xu</span>
            <span style="font-size: 12px; color: #78716c;">${transactions.length} bản ghi</span>
          </div>

          <div style="max-height: 260px; overflow-y: auto;">
            <table class="ledger-history-table">
              <thead>
                <tr>
                  <th>Thời Gian</th>
                  <th>Loại</th>
                  <th>Biến Động</th>
                  <th>Nội Dung</th>
                  <th>Trạng Thái</th>
                </tr>
              </thead>
              <tbody>
                ${transactions.length === 0 ? `
                  <tr><td colspan="5" style="text-align: center; padding: 24px; color: #a8a29e;">Chưa có giao dịch hay lịch sử tiêu xu nào.</td></tr>
                ` : transactions.map(tx => {
                  const dateStr = new Date(tx.created_at).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
                  let typePill = '<span class="tx-type-pill tx-pill-spend">Mua Đồ</span>';
                  if (tx.type === 'xu_topup' || (tx.amount_vnd > 0)) typePill = '<span class="tx-type-pill tx-pill-topup">Nạp Tiền</span>';
                  else if (tx.type === 'xu_redeem_vip') typePill = '<span class="tx-type-pill tx-pill-vip">Đổi VIP</span>';
                  else if (tx.type === 'admin_adjust' && !tx.transfer_content?.startsWith('Mua')) typePill = '<span class="tx-type-pill tx-pill-admin">Admin Xu</span>';

                  let changeStr = '';
                  if (tx.amount_vnd && tx.amount_vnd > 0) {
                    changeStr += `<div class="ledger-change-pos">+${VN_NUMBER_FMT.format(tx.amount_vnd)}đ</div>`;
                  }
                  if (tx.xu_amount) {
                    const isPos = tx.xu_amount > 0;
                    changeStr += `<div class="${isPos ? 'ledger-change-pos' : 'ledger-change-neg'}">${isPos ? '+' : ''}${tx.xu_amount} Xu</div>`;
                  }
                  if (!changeStr) changeStr = '<span style="color:#78716c;">0đ</span>';

                  let statusText = '<span style="color:#059669; font-weight:600;">Thành công</span>';
                  if (tx.status === 'pending') statusText = '<span style="color:#d97706; font-weight:600;">Chờ duyệt</span>';
                  else if (tx.status === 'rejected') statusText = '<span style="color:#e11d48; font-weight:600;">Từ chối</span>';

                  return `
                    <tr>
                      <td style="white-space: nowrap; font-size: 11px;">${dateStr}</td>
                      <td>${typePill}</td>
                      <td style="white-space: nowrap;">${changeStr}</td>
                      <td style="max-width: 170px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${sanitize(tx.transfer_content || '')}">${sanitize(tx.transfer_content || 'Giao dịch hệ thống')}</td>
                      <td>${statusText}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- TAB 3: TÚI ĐỒ & KHUNG AVATAR -->
      <div class="insp-tab-pane" id="inspTabPane_inventory" style="display: none;">
        <!-- VẬT PHẨM ĐÃ SỞ HỮU TRONG TÚI ĐỒ -->
        <div style="background: #ffffff; border: 1px solid #e7e0d3; border-radius: 10px; padding: 14px; margin-bottom: 14px;">
          <div style="font-size: 13px; font-weight: 700; color: #1c1917; margin-bottom: 8px;">
            Vật Phẩm Trong Túi Đồ (${ownedItems.length} món đã mua)
          </div>
          <div style="display: flex; gap: 8px; flex-wrap: wrap;">
            ${ownedItems.length === 0 ? '<span style="font-size: 12px; color: #78716c;">Chưa có vật phẩm nào</span>' : ownedItems.map(it => `
              <span class="tag-block ${it === equippedFrame ? 'tag-vip' : 'tag-mod'}" style="font-size: 12px; padding: 6px 12px;">
                ${sanitize(FRAME_LABEL_MAP[it] || it)} ${it === equippedFrame ? '• Đang Dùng' : ''}
              </span>
            `).join('')}
          </div>
        </div>

        <div style="background: #ffffff; border: 1px solid #e7e0d3; border-radius: 10px; padding: 14px; margin-bottom: 14px;">
          <div style="font-size: 13px; font-weight: 700; color: #1c1917; margin-bottom: 10px;">Khung Avatar Đang Đeo</div>
          
          <div style="margin-bottom: 14px;">
            <select id="userFrameSelect" class="form-control" style="font-weight: 600;">
              ${frameOptionsHtml}
            </select>
          </div>

          <div style="font-size: 13px; font-weight: 700; color: #1c1917; margin-bottom: 10px;">Banner Hồ Sơ Đang Đeo</div>
          <div>
            <select id="userBannerSelect" class="form-control" style="font-weight: 600;">
              ${BANNER_PRESETS.map(b => `
                <option value="${sanitize(b.id)}" ${equippedBanner === b.id ? 'selected' : ''}>${sanitize(b.name)}</option>
              `).join('')}
            </select>
          </div>
        </div>

        <div style="background: #faf7f2; border: 1px solid #e7e0d3; border-radius: 10px; padding: 14px;">
          <div style="font-size: 12.5px; font-weight: 700; color: #44403c; margin-bottom: 6px;">Kho Khung Avatar Hệ Thống (Gợi ý cấp nhanh):</div>
          <div style="display: flex; gap: 6px; flex-wrap: wrap;">
            ${FRAME_PRESETS.slice(0, 8).map(f => {
              const safeFIdAttr = sanitize(String(f.id).replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
              const safeFNameAttr = sanitize(String(f.name).replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
              return `
              <button type="button" class="btn btn-xs btn-outline" onclick="document.getElementById('userFrameSelect').value = '${safeFIdAttr}'; showToast('Đã chọn khung: ${safeFNameAttr}', 'info');">
                ${sanitize(f.name)}
              </button>
            `;
            }).join('')}
          </div>
        </div>
      </div>

      <!-- TAB 4: THAO TÁC QUẢN TRỊ -->
      <div class="insp-tab-pane" id="inspTabPane_actions" style="display: none;">
        <!-- ĐIỀU CHỈNH XU & GAMIFICATION -->
        <div style="background: #ffffff; border: 1px solid #e7e0d3; border-radius: 10px; padding: 14px; margin-bottom: 14px;">
          <div style="font-size: 13px; font-weight: 700; color: #b45309; margin-bottom: 8px;">Điều Chỉnh Xu & Cấp Độ</div>
          
          <div style="margin-bottom: 10px;">
            <label class="form-label" style="font-size: 11px;">Số Dư Xu Trực Tiếp:</label>
            <div style="display: flex; gap: 8px;">
              <input type="number" id="userCoinsInput" class="form-control" value="${liveUser.xu || 0}" style="font-size: 16px; font-weight: 800; color: #b45309;">
              <button type="button" class="btn btn-outline" onclick="AdminCore.adjustUserCoins(100)">+100</button>
              <button type="button" class="btn btn-outline" onclick="AdminCore.adjustUserCoins(500)">+500</button>
            </div>
          </div>

          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 10px;">
            <div>
              <label class="form-label" style="font-size: 11px;">Cấp Độ (Level):</label>
              <input type="number" id="userLevelInput" class="form-control" value="${liveUser.level || 1}">
            </div>
            <div>
              <label class="form-label" style="font-size: 11px;">Điểm XP:</label>
              <input type="number" id="userXpInput" class="form-control" value="${liveUser.xp || 0}">
            </div>
          </div>

          <div>
            <label class="form-label" style="font-size: 11px;">Streak 7 Ngày:</label>
            <select id="userStreakSelect" class="form-control">
              <option value="0" ${liveUser.streak_current == 0 ? 'selected' : ''}>0 Ngày (Chưa bắt đầu)</option>
              <option value="1" ${liveUser.streak_current == 1 ? 'selected' : ''}>1 Ngày</option>
              <option value="2" ${liveUser.streak_current == 2 ? 'selected' : ''}>2 Ngày</option>
              <option value="3" ${liveUser.streak_current == 3 ? 'selected' : ''}>3 Ngày</option>
              <option value="4" ${liveUser.streak_current == 4 ? 'selected' : ''}>4 Ngày</option>
              <option value="5" ${liveUser.streak_current == 5 ? 'selected' : ''}>5 Ngày</option>
              <option value="6" ${liveUser.streak_current == 6 ? 'selected' : ''}>6 Ngày</option>
              <option value="7" ${liveUser.streak_current == 7 ? 'selected' : ''}>7 Ngày (Max Streak)</option>
            </select>
          </div>
        </div>

        <!-- CẤP VIP -->
        <div style="background: #ffffff; border: 1px solid #e7e0d3; border-radius: 10px; padding: 14px; margin-bottom: 14px;">
          <div style="font-size: 13px; font-weight: 700; color: #7c3aed; margin-bottom: 8px;">Quản Trị Gói VIP</div>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 10px;">
            <button type="button" class="btn btn-outline" onclick="AdminCore.grantVip('${safeUserIdAttr}', 30)">Cấp VIP 30 Ngày</button>
            <button type="button" class="btn btn-outline" onclick="AdminCore.grantVip('${safeUserIdAttr}', 90)">Cấp VIP 90 Ngày</button>
          </div>
          <button type="button" class="btn btn-danger btn-block" onclick="AdminCore.revokeVip('${safeUserIdAttr}')">Hủy Quyền VIP Của User</button>
        </div>

        <!-- KHÓA / MỞ KHÓA -->
        <div style="background: #ffffff; border: 1px solid #e7e0d3; border-radius: 10px; padding: 14px;">
          <div style="font-size: 13px; font-weight: 700; color: #be123c; margin-bottom: 8px;">Trạng Thái Hoạt Động</div>
          ${liveUser.is_blocked ? `
            <button type="button" class="btn btn-account-blocked btn-block" onclick="AdminCore.toggleBanUser('${safeUserIdAttr}', true)">
              TÀI KHOẢN ĐANG BỊ KHÓA (Bấm Để Mở Khóa)
            </button>
          ` : `
            <button type="button" class="btn btn-account-active btn-block" onclick="AdminCore.toggleBanUser('${safeUserIdAttr}', false)">
              TÀI KHOẢN HOẠT ĐỘNG (Bấm Để Khóa)
            </button>
          `}
        </div>

        <!-- VÙNG NGUY HIỂM: XÓA VĨNH VIỄN TÀI KHOẢN (XÁC THỰC MÃ PIN 6 SỐ) -->
        <div class="user-danger-zone-card" id="userDangerZoneCard">
          <div class="user-danger-zone-header">
            <span class="user-danger-zone-title">
              <i data-lucide="shield-alert"></i>
              Vùng Nguy Hiểm — Xóa Tài Khoản
            </span>
            <span class="user-danger-zone-pill">
              <i data-lucide="key-round"></i>
              Bắt buộc PIN 6 số
            </span>
          </div>
          <p class="user-danger-zone-desc">
            Xóa vĩnh viễn tài khoản đăng nhập (Supabase Auth), hồ sơ, Xu/XP, lịch sử xem và tủ phim.
            Nhật ký quản trị &amp; dấu vết chống spam IP/Thiết bị vẫn được giữ nguyên để đối soát.
          </p>
          ${isProtectedAdminTarget ? `
            <div class="user-danger-zone-protected">
              <i data-lucide="lock"></i>
              <span>Tài khoản Quản Trị (Admin/SuperAdmin) được bảo vệ nghiêm ngặt — không thể xóa trực tiếp.</span>
            </div>
          ` : `
            <button type="button" class="btn-account-delete-danger" id="btnOpenDeleteUserPinModal" onclick="AdminCore.openDeleteUserPinModal('${safeUserIdAttr}')">
              <i data-lucide="trash-2"></i>
              Xóa Vĩnh Viễn Tài Khoản...
            </button>
          `}
        </div>
      </div>

      <!-- TAB 5: SMART TV & THIẾT BỊ ĐÃ GẮN -->
      <div class="insp-tab-pane" id="inspTabPane_smarttv" style="display: none;">
        <div style="background:#faf7f2;border:1px solid #e7e0d3;border-radius:11px;padding:12px 14px;margin-bottom:12px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <div>
            <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:#78716c;">HẠN MỨC SMART TV THEO GÓI</div>
            <div id="inspSmartTvQuotaSummary" style="font-size:13.5px;color:#1c1917;margin-top:2px;">
              <strong>${tvActiveCount} / ${tvLimit} TV</strong> đang gắn &middot; <span style="color:#047857;font-weight:700;">${tvOnlineCount} đang online</span>
            </div>
          </div>
          <button type="button" class="btn btn-xs btn-danger" id="btnInspRevokeAllTv" ${tvActiveCount <= 0 ? 'disabled' : ''} style="font-size:11.5px;padding:6px 11px;display:inline-flex;align-items:center;gap:5px;" onclick="AdminCore.revokeAllUserTvFromInspector('${sanitize(String(userId).replace(/\\/g, '\\\\').replace(/'/g, "\\'"))}', '${sanitize(String(liveUser.name || liveUser.email || 'Người dùng').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, ' '))}')">
            <i data-lucide="log-out" style="width:13px;height:13px;"></i> Đăng xuất tất cả TV
          </button>
        </div>

        <div id="inspSmartTvListContainer">
          ${renderUserInspectorTvCards(userId, tvData || { devices: [] })}
        </div>
      </div>
    `;
    renderScopedIcons(content);

    // Save Profile Primary Button Action
    const primaryBtn = document.getElementById('drawerPrimaryBtn');
    if (primaryBtn) {
      primaryBtn.onclick = async () => {
        const payload = {
          name: document.getElementById('userNameInput')?.value,
          phone: document.getElementById('userPhoneInput')?.value,
          role: document.getElementById('userRoleSelect')?.value,
          avatar_url: document.getElementById('userAvatarInput')?.value,
          profile_cover: document.getElementById('userCoverInput')?.value,
          equipped_frame: document.getElementById('userFrameSelect')?.value,
          equipped_banner: document.getElementById('userBannerSelect')?.value,
          xu: document.getElementById('userCoinsInput')?.value,
          xp: document.getElementById('userXpInput')?.value,
          level: document.getElementById('userLevelInput')?.value,
          streak_current: document.getElementById('userStreakSelect')?.value
        };
        
        try {
          const res = await fetch(`/api/admin/users/${userId}/full-profile`, {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer ' + token
            },
            credentials: 'same-origin',
            body: JSON.stringify(payload)
          });
          const data = await res.json();
          if (data.success) {
            showToast(`Đã lưu thay đổi cho ${payload.name || liveUser.name}!`, 'success');
            closeDrawer();
            AdminCache.clear('users_');
            if (typeof loadUsers === 'function') loadUsers();
          } else {
            showToast(data.message || 'Lỗi lưu thay đổi', 'error');
          }
        } catch (e) {
          showToast('Lỗi kết nối tới máy chủ', 'error');
        }
      };
    }
  }

  // ─── 9. API SYNC & SYSTEM OPS ───
  function formatAdminSettingsUpdatedText(data) {
    if (!data || !data.updated_at) {
      return 'Chưa có bản lưu tùy chỉnh trên hệ thống';
    }
    const dt = new Date(data.updated_at);
    const timeLabel = Number.isNaN(dt.getTime())
      ? String(data.updated_at)
      : dt.toLocaleString('vi-VN', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit'
        });
    return `Cập nhật cấu hình lần cuối: ${timeLabel}${data.updated_by ? ` (${data.updated_by})` : ''}`;
  }

  function applyAdminSettingsToForm(data) {
    if (!data || typeof data !== 'object') return;
    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el && val !== undefined && val !== null) el.value = String(val);
    };
    const setChk = (id, val) => {
      const el = document.getElementById(id);
      if (el && typeof val === 'boolean') el.checked = val;
    };
    setVal('settingPrimaryApi', data.primaryApi);
    setVal('settingBackupApi', data.backupApi);
    setVal('settingCrawlerInterval', data.crawlerInterval);
    setVal('settingCoinRate', data.coinRate);
    setVal('settingStreakReward', data.streakReward);
    setVal('settingWatchXp', data.watchXp);
    setChk('settingAutoLock', data.autoLock);
    setChk('settingDataMask', data.dataMask);
    setChk('settingFrameGuard', data.frameGuard);

    const lastBackupEl = document.getElementById('lastBackupText');
    if (lastBackupEl) {
      lastBackupEl.textContent = formatAdminSettingsUpdatedText(data);
    }
  }

  async function loadAdminSettings() {
    const primaryEl = document.getElementById('settingPrimaryApi');
    if (!primaryEl) return;
    const token = getAdminToken();
    try {
      const res = await fetch(`${CONFIG.API_BASE}/admin/settings`, {
        headers: token ? { 'Authorization': 'Bearer ' + token } : {},
        credentials: 'same-origin',
        signal: getPageSignal()
      });
      if (res.status === 401 || res.status === 403) {
        handleAdminAuthExpired();
        return;
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success || !json.data) {
        const lastBackupEl = document.getElementById('lastBackupText');
        if (lastBackupEl) lastBackupEl.textContent = 'Không thể tải cấu hình từ máy chủ';
        showToast(json.message || 'Không thể tải cấu hình hệ thống.', 'error');
        return;
      }
      applyAdminSettingsToForm(json.data);
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      const lastBackupEl = document.getElementById('lastBackupText');
      if (lastBackupEl) lastBackupEl.textContent = 'Lỗi kết nối khi tải cấu hình';
      showToast('Không thể kết nối máy chủ để tải cấu hình.', 'error');
    }
  }

  async function syncMoviesNow() {
    showToast('Đang làm mới cache dữ liệu phim trên máy chủ...', 'info');
    try {
      const token = getAdminToken();
      const res = await fetch(`${CONFIG.API_BASE}/admin/cache/clear`, {
        method: 'POST',
        headers: token ? { 'Authorization': 'Bearer ' + token } : {},
        credentials: 'same-origin'
      });
      if (res.status === 401 || res.status === 403) {
        handleAdminAuthExpired();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        showToast(data.message || 'Không thể làm mới cache dữ liệu máy chủ!', 'error');
        return;
      }
      AdminCache.clear();
      cachedTrendingMoviesAt = 0;
      if (document.getElementById('trafficAnalyticsChart') && typeof AdminCore.refreshDashboardKpi === 'function') {
        await AdminCore.refreshDashboardKpi(false);
      } else if (typeof loadAdminMovies === 'function' && document.getElementById('moviesTableBody')) {
        loadAdminMovies(1);
      }
      showToast(data.message || 'Đã làm mới cache dữ liệu máy chủ!', 'success');
    } catch (e) {
      showToast('Lỗi kết nối khi làm mới cache máy chủ!', 'error');
    }
  }

  async function clearServerCache() {
    const btn = document.getElementById('btnClearServerCache');
    if (btn) btn.disabled = true;
    showToast('Đang dọn dẹp bộ nhớ đệm cache hệ thống...', 'info');
    try {
      const token = getAdminToken();
      const res = await fetch(`${CONFIG.API_BASE}/admin/cache/clear`, {
        method: 'POST',
        headers: token ? { 'Authorization': 'Bearer ' + token } : {},
        credentials: 'same-origin'
      });
      if (res.status === 401 || res.status === 403) {
        handleAdminAuthExpired();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        showToast(data.message || 'Xóa bộ nhớ cache máy chủ thất bại!', 'error');
        return;
      }
      AdminCache.clear();
      cachedTrendingMoviesAt = 0;
      showToast(data.message || 'Đã xóa sạch bộ nhớ cache thành công!', 'success');
    } catch (e) {
      showToast('Lỗi kết nối máy chủ khi xóa bộ nhớ cache!', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function updateTableRowStatus(slug, status) {
    const cleanSlug = String(slug || '').toLowerCase().trim();
    const row = document.querySelector(`tr[data-slug="${cleanSlug}"]`);
    if (!row) return;
    const statusCell = row.cells[6];
    if (!statusCell) return;

    if (status === 'dmca') {
      statusCell.innerHTML = '<span class="badge badge-error" style="background: #fef2f2; border: 1px solid #fecaca; color: #be123c;"><i data-lucide="shield-alert" style="width:12px;height:12px;display:inline-block;vertical-align:middle;"></i> Chặn DMCA</span>';
    } else if (status === 'hidden') {
      statusCell.innerHTML = '<span class="badge badge-warning" style="background: #fffbeb; border: 1px solid #fde68a; color: #b45309;"><i data-lucide="eye-off" style="width:12px;height:12px;display:inline-block;vertical-align:middle;"></i> Đã ẩn</span>';
    } else if (status === 'featured') {
      statusCell.innerHTML = '<span class="badge badge-gold" style="background: #fefce8; border: 1px solid #fde047; color: #a16207;"><i data-lucide="star" style="width:12px;height:12px;display:inline-block;vertical-align:middle;"></i> Nổi bật</span>';
    } else {
      statusCell.innerHTML = '<span class="status-pill active"><span class="dot"></span> Hiển thị</span>';
    }
    renderScopedIcons(statusCell);
  }

  async function blockDMCA(slug) {
    const cleanSlug = String(slug || '').toLowerCase().trim();
    const ok = await showConfirmDialog({
      title: 'Chặn phim DMCA',
      message: `Bạn có chắc muốn CHẶN PHIM "${cleanSlug}" do vi phạm bản quyền DMCA?\n\nSau khi chặn, người xem truy cập link sẽ bị chuyển hướng ngay lập tức và nhận cảnh báo vi phạm bản quyền.`,
      confirmText: 'Chặn DMCA',
      cancelText: 'Hủy',
      danger: true
    });
    if (!ok) return;
    try {
      const token = getAdminToken();
      const res = await fetch('/api/admin/movies/toggle-dmca', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + token
        },
        credentials: 'same-origin',
        body: JSON.stringify({ slug: cleanSlug, forceState: true })
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message || `Đã chặn DMCA phim "${cleanSlug}" thành công!`, 'warning');
        if (!movieControlsData.dmca.includes(cleanSlug)) movieControlsData.dmca.push(cleanSlug);
        movieControlsData.featured = movieControlsData.featured.filter(s => s !== cleanSlug);
        updateTableRowStatus(cleanSlug, 'dmca');
        inspectMovie(cleanSlug);
      } else {
        showToast(data.message || 'Lỗi khi chặn DMCA', 'error');
      }
    } catch (e) {
      showToast('Lỗi kết nối máy chủ: ' + e.message, 'error');
    }
  }

  async function unblockDMCA(slug) {
    const cleanSlug = String(slug || '').toLowerCase().trim();
    const ok = await showConfirmDialog({
      title: 'Mở chặn phim DMCA',
      message: `Mở chặn phim "${cleanSlug}"? Phim sẽ có thể truy cập lại bình thường trên website.`,
      confirmText: 'Mở chặn',
      cancelText: 'Hủy'
    });
    if (!ok) return;
    try {
      const token = getAdminToken();
      const res = await fetch('/api/admin/movies/toggle-dmca', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + token
        },
        credentials: 'same-origin',
        body: JSON.stringify({ slug: cleanSlug, forceState: false })
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message || `Đã mở chặn phim "${cleanSlug}" thành công!`, 'success');
        movieControlsData.dmca = movieControlsData.dmca.filter(s => s !== cleanSlug);
        updateTableRowStatus(cleanSlug, 'active');
        inspectMovie(cleanSlug);
      } else {
        showToast(data.message || 'Lỗi khi mở chặn DMCA', 'error');
      }
    } catch (e) {
      showToast('Lỗi kết nối máy chủ: ' + e.message, 'error');
    }
  }

  async function toggleMovieFeatured(slug) {
    const cleanSlug = String(slug || '').toLowerCase().trim();
    try {
      const token = getAdminToken();
      const res = await fetch('/api/admin/movies/toggle-featured', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + token
        },
        credentials: 'same-origin',
        body: JSON.stringify({ slug: cleanSlug })
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message, 'success');
        if (data.isFeatured) {
          if (!movieControlsData.featured.includes(cleanSlug)) movieControlsData.featured.push(cleanSlug);
          movieControlsData.dmca = movieControlsData.dmca.filter(s => s !== cleanSlug);
          movieControlsData.hidden = movieControlsData.hidden.filter(s => s !== cleanSlug);
          updateTableRowStatus(cleanSlug, 'featured');
        } else {
          movieControlsData.featured = movieControlsData.featured.filter(s => s !== cleanSlug);
          updateTableRowStatus(cleanSlug, 'active');
        }
        inspectMovie(cleanSlug);
      } else {
        showToast(data.message || 'Thao tác ghim thất bại', 'error');
      }
    } catch (e) {
      showToast('Lỗi kết nối máy chủ: ' + e.message, 'error');
    }
  }

  async function toggleMovieHidden(slug) {
    const cleanSlug = String(slug || '').toLowerCase().trim();
    try {
      const token = getAdminToken();
      const res = await fetch('/api/admin/movies/toggle-hidden', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + token
        },
        credentials: 'same-origin',
        body: JSON.stringify({ slug: cleanSlug })
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message, data.isHidden ? 'warning' : 'info');
        if (data.isHidden) {
          if (!movieControlsData.hidden.includes(cleanSlug)) movieControlsData.hidden.push(cleanSlug);
          movieControlsData.featured = movieControlsData.featured.filter(s => s !== cleanSlug);
          updateTableRowStatus(cleanSlug, 'hidden');
        } else {
          movieControlsData.hidden = movieControlsData.hidden.filter(s => s !== cleanSlug);
          updateTableRowStatus(cleanSlug, 'active');
        }
        inspectMovie(cleanSlug);
      } else {
        showToast(data.message || 'Thao tác ẩn thất bại', 'error');
      }
    } catch (e) {
      showToast('Lỗi kết nối máy chủ: ' + e.message, 'error');
    }
  }

  async function batchSetStatus(action) {
    const checkedBoxes = document.querySelectorAll('.movie-checkbox:checked');
    const slugs = Array.from(checkedBoxes).map(b => b.value.toLowerCase().trim()).filter(Boolean);
    if (!slugs.length) {
      showToast('Vui lòng tích chọn ít nhất 1 phim!', 'warning');
      return;
    }
    const label = action === 'featured' ? 'Ghim Nổi Bật Trang Chủ' : (action === 'hidden' ? 'Ẩn Khỏi Web' : 'Hiển thị bình thường');
    const ok = await showConfirmDialog({
      title: 'Thao tác hàng loạt',
      message: `Xác nhận thực hiện "${label}" cho ${slugs.length} phim đã chọn?`,
      confirmText: 'Thực hiện',
      cancelText: 'Hủy'
    });
    if (!ok) return;

    try {
      const token = getAdminToken();
      const res = await fetch('/api/admin/movies/batch-action', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + token
        },
        credentials: 'same-origin',
        body: JSON.stringify({ slugs, action })
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message, 'success');
        await fetchMovieControlsData(true);
        if (typeof AdminCore.clearMovieSelection === 'function') AdminCore.clearMovieSelection();
        loadAdminMovies(currentMoviesPage);
      } else {
        showToast(data.message || 'Thao tác hàng loạt thất bại', 'error');
      }
    } catch (e) {
      showToast('Lỗi kết nối máy chủ: ' + e.message, 'error');
    }
  }

  async function batchBlockDMCA() {
    const checkedBoxes = document.querySelectorAll('.movie-checkbox:checked');
    const slugs = Array.from(checkedBoxes).map(b => b.value.toLowerCase().trim()).filter(Boolean);
    if (!slugs.length) {
      showToast('Vui lòng tích chọn ít nhất 1 phim để chặn DMCA!', 'warning');
      return;
    }
    const ok = await showConfirmDialog({
      title: 'Cảnh báo chặn DMCA hàng loạt',
      message: `Bạn có chắc chắn muốn CHẶN DMCA (Báo cáo vi phạm) cho ${slugs.length} phim đã chọn?\nNgười xem sẽ bị cấm truy cập ngay lập tức!`,
      confirmText: 'Chặn DMCA',
      cancelText: 'Hủy',
      danger: true
    });
    if (!ok) return;

    try {
      const token = getAdminToken();
      const res = await fetch('/api/admin/movies/batch-action', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + token
        },
        credentials: 'same-origin',
        body: JSON.stringify({ slugs, action: 'dmca' })
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message, 'warning');
        await fetchMovieControlsData(true);
        if (typeof AdminCore.clearMovieSelection === 'function') AdminCore.clearMovieSelection();
        loadAdminMovies(currentMoviesPage);
      } else {
        showToast(data.message || 'Chặn DMCA hàng loạt thất bại', 'error');
      }
    } catch (e) {
      showToast('Lỗi kết nối máy chủ: ' + e.message, 'error');
    }
  }

  // ─── 10. LOGIN HANDLER (REAL SUPABASE AUTH & CLOUDFLARE TURNSTILE) ───
  async function handleLogin() {
    const email = document.getElementById('loginEmail')?.value?.trim();
    const pwd = document.getElementById('loginPassword')?.value;
    const submitBtn = document.getElementById('btnLoginSubmit');
    const csrfToken = document.getElementById('csrfToken')?.value || '';
    const turnstileToken = document.querySelector('[name="cf-turnstile-response"]')?.value || window.turnstileToken || '';

    if (!email || !pwd) {
      showToast('Vui lòng nhập đầy đủ email và mật khẩu quản trị!', 'error');
      return false;
    }

    // Kiểm tra Cloudflare Turnstile nếu có hiển thị trên trang
    const turnstileWidget = document.querySelector('.cf-turnstile');
    if (turnstileWidget && !turnstileToken) {
      showToast('Vui lòng hoàn thành xác minh Cloudflare Turnstile để tiếp tục!', 'warning');
      playUiSound('error');
      return false;
    }

    const originalHtml = submitBtn ? submitBtn.innerHTML : '';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<i data-lucide="loader" class="spin"></i> Đang xác thực...';
      renderScopedIcons(submitBtn);
    }

    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ email, password: pwd, turnstileToken, csrfToken })
      });

      let data;
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        data = await res.json();
      } else {
        const text = await res.text();
        if (res.status === 502) {
          throw new Error('Lỗi 502 Bad Gateway: Máy chủ Node.js chưa được bật hoặc đã bị crash trên VPS/Server. Hãy kiểm tra `pm2 status`.');
        } else if (res.status === 504) {
          throw new Error('Lỗi 504 Gateway Timeout: Máy chủ phản hồi quá lâu.');
        } else {
          throw new Error(`Máy chủ phản hồi mã lỗi HTTP ${res.status}.`);
        }
      }

      if (res.ok && data.success) {
        // Lưu token và thông tin admin vào localStorage & cookie
        localStorage.setItem('aphim_admin_token', data.token);
        localStorage.setItem('cinestream_admin_token', data.token);
        localStorage.setItem('aphim_admin_user', JSON.stringify(data.admin));
        if (data.token && data.token.length < 3800) {
          const secFlag = window.location.protocol === 'https:' ? '; Secure' : '';
          document.cookie = 'aphim_admin_token=' + data.token + '; path=/; max-age=604800; SameSite=Lax' + secFlag;
        }

        showToast('Đăng nhập thành công! Đang vào hệ thống...', 'success');
        playUiSound('success');
        setTimeout(() => {
          const params = new URLSearchParams(window.location.search);
          let redirect = params.get('redirect') || getAdminPrefix();
          if (redirect === '/admin' || redirect.startsWith('/admin/')) {
            redirect = redirect.replace('/admin', getAdminPrefix());
          }
          if (!redirect.startsWith('/') || redirect.startsWith('//') || redirect.includes('/login')) {
            redirect = getAdminPrefix();
          }
          window.location.href = redirect;
        }, 500);
      } else {
        showToast(data.message || 'Email hoặc mật khẩu không chính xác!', 'error');
        playUiSound('error');

        // Tự động làm mới Cloudflare Turnstile để người dùng thử lại
        if (window.turnstile) {
          try {
            window.turnstile.reset();
            window.turnstileToken = '';
          } catch(e) {}
        }

        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.innerHTML = originalHtml;
          renderScopedIcons(submitBtn);
        }
      }
    } catch (err) {
      console.error('Login error:', err);
      showToast(err.message || 'Không thể kết nối đến máy chủ API.', 'error');

      if (window.turnstile) {
        try {
          window.turnstile.reset();
          window.turnstileToken = '';
        } catch(e) {}
      }

      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = originalHtml;
        renderScopedIcons(submitBtn);
      }
    }
    return false;
  }

  // ─── 10B. SECURITY MONITOR, ADMIN AUDIT & RBAC ENGINE ───
  let cachedSecurityLogs = [];
  let cachedActiveBruteLocks = [];
  let currentSecTab = 'logs';
  let currentSecScope = 'all';
  let currentSecFilter = 'all';
  let currentSecSearch = '';
  let currentSecPage = 1;
  let secPageSize = 10;
  let secSearchTimer = null;

  let cachedSecurityRbac = null;
  let cachedAdminAuditLogs = [];
  let cachedAdminEmails = new Set();
  let currentAuditCategory = 'all';
  let currentAuditSearch = '';
  let auditSearchTimer = null;

  function isAdminZoneSecurityLog(log) {
    if (!log) return false;
    const action = String(log.action || '').toLowerCase();
    if (action.startsWith('admin_')) return true;
    const email = String(log.email || '').toLowerCase().trim();
    if (email && cachedAdminEmails.has(email)) return true;
    if (email.includes('admin')) return true;
    return false;
  }

  function updateSecurityScopeCounts() {
    const allLogs = cachedSecurityLogs || [];
    let adminCnt = 0;
    let userCnt = 0;
    for (let i = 0; i < allLogs.length; i++) {
      if (isAdminZoneSecurityLog(allLogs[i])) adminCnt++;
      else userCnt++;
    }
    const elAll = document.getElementById('secScopeAllCount');
    const elAdmin = document.getElementById('secScopeAdminCount');
    const elUser = document.getElementById('secScopeUserCount');
    if (elAll) elAll.textContent = VN_NUMBER_FMT.format(allLogs.length);
    if (elAdmin) elAdmin.textContent = VN_NUMBER_FMT.format(adminCnt);
    if (elUser) elUser.textContent = VN_NUMBER_FMT.format(userCnt);
  }

  function syncSecurityFilterVisuals(filter) {
    const f = filter || 'all';
    document.querySelectorAll('.sec-filter-btn').forEach(b => {
      const bf = b.getAttribute('data-sec-filter');
      b.classList.toggle('active', bf === f);
    });
    document.querySelectorAll('[data-sec-kpi]').forEach(c => {
      c.classList.toggle('is-active', c.getAttribute('data-sec-kpi') === f);
    });
  }

  function switchSecurityTab(tabKey, btn) {
    const valid = ['logs', 'audit', 'rbac', 'reg-abuse'];
    const target = valid.includes(tabKey) ? tabKey : 'logs';
    currentSecTab = target;

    document.querySelectorAll('.sec-zone-tab').forEach(t => {
      const isMatch = t.getAttribute('data-sec-tab') === target;
      t.classList.toggle('active', isMatch);
      t.setAttribute('aria-selected', isMatch ? 'true' : 'false');
    });
    if (btn) {
      btn.classList.add('active');
      btn.setAttribute('aria-selected', 'true');
    }

    const panes = {
      logs: document.getElementById('secPaneLogs'),
      audit: document.getElementById('secPaneAudit'),
      rbac: document.getElementById('secPaneRbac'),
      'reg-abuse': document.getElementById('secPaneRegAbuse')
    };
    Object.keys(panes).forEach(k => {
      const el = panes[k];
      if (!el) return;
      el.classList.toggle('active', k === target);
    });

    if ((target === 'audit' || target === 'rbac') && !cachedSecurityRbac) {
      loadSecurityRbac(false);
    }
    if (target === 'reg-abuse' && !cachedRegAbuseData) {
      loadRegAbuseOverview(false);
    }

    const activePane = panes[target];
    if (activePane) renderScopedIcons(activePane);
  }

  function filterSecurityScope(scope, btn) {
    currentSecScope = scope || 'all';
    currentSecPage = 1;
    document.querySelectorAll('.sec-scope-btn').forEach(b => {
      b.classList.toggle('active', b.getAttribute('data-sec-scope') === currentSecScope);
    });
    if (btn) btn.classList.add('active');
    renderFilteredSecurityLogs();
  }

  function filterSecurityFromKpi(filter) {
    currentSecFilter = filter || 'all';
    currentSecPage = 1;
    syncSecurityFilterVisuals(currentSecFilter);
    renderFilteredSecurityLogs();
  }

  async function refreshSecurityCenter() {
    await Promise.all([
      loadSecurityLogs(true),
      loadSecurityRbac(true),
      loadRegAbuseOverview(true)
    ]);
  }

  function formatRelativeTime(dateStr) {
    if (!dateStr) return 'Vừa xong';
    const d = new Date(dateStr);
    const now = new Date();
    const diffSec = Math.max(0, Math.floor((now - d) / 1000));
    if (diffSec < 60) return `${diffSec} giây trước`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin} phút trước`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `${diffHours} giờ trước`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 30) return `${diffDays} ngày trước`;
    const diffMonths = Math.floor(diffDays / 30);
    if (diffMonths < 12) return `${diffMonths} tháng trước`;
    return `${Math.floor(diffDays / 365)} năm trước`;
  }

  function isDeletedAccountLoginAction(action) {
    return action === 'login_deleted_account';
  }

  function isBlockedAccountLoginAction(action) {
    return action === 'login_blocked';
  }

  function isBlockedSecurityLog(logOrAction, status) {
    const action = typeof logOrAction === 'object' && logOrAction !== null ? logOrAction.action : logOrAction;
    const st = typeof logOrAction === 'object' && logOrAction !== null ? logOrAction.status : status;
    return (
      st === 'blocked' ||
      action === 'login_deleted_account' ||
      action === 'login_blocked' ||
      action === 'register_blocked' ||
      action === 'admin_brute_force_blocked' ||
      action === 'admin_unauthorized_access'
    );
  }

  function isFailedSecurityLog(logOrAction, status) {
    const action = typeof logOrAction === 'object' && logOrAction !== null ? logOrAction.action : logOrAction;
    const st = typeof logOrAction === 'object' && logOrAction !== null ? logOrAction.status : status;
    if (isBlockedSecurityLog(action, st)) return false;
    return st === 'failed' || action === 'admin_login_failed' || action === 'login_failed';
  }

  function renderSecurityActionBadge(action, status) {
    if (action === 'login_deleted_account') {
      return `<span class="badge badge-rose sec-badge-deleted" style="background:#ffe4e6;color:#9f1239;border:1px solid #fda4af;display:inline-flex;align-items:center;gap:4px;font-weight:700;white-space:nowrap;"><i data-lucide="user-x" style="width:12px;height:12px;flex-shrink:0;"></i> TK Đã Bị Xóa</span>`;
    }
    if (action === 'login_blocked') {
      return `<span class="badge badge-rose sec-badge-blocked" style="background:linear-gradient(135deg,#fff1f2 0%,#ffedd5 100%);color:#991b1b;border:1px solid #fb923c;display:inline-flex;align-items:center;gap:4px;font-weight:700;white-space:nowrap;"><i data-lucide="lock" style="width:12px;height:12px;flex-shrink:0;"></i> TK Bị Khóa</span>`;
    }
    if (action === 'register_blocked') {
      return `<span class="badge badge-rose" style="display:inline-flex;align-items:center;gap:4px;"><i data-lucide="user-x" style="width:12px;height:12px;"></i> Chặn Spam ĐK</span>`;
    }
    if (status === 'blocked' || action === 'admin_brute_force_blocked' || action === 'admin_unauthorized_access') {
      return `<span class="badge badge-rose" style="display:inline-flex;align-items:center;gap:4px;"><i data-lucide="shield-ban" style="width:12px;height:12px;"></i> Bị Chặn / 403</span>`;
    }
    if (status === 'failed' || action === 'admin_login_failed' || action === 'login_failed') {
      return `<span class="badge" style="background:#fffbeb;color:#b45309;border:1px solid #fde68a;display:inline-flex;align-items:center;gap:4px;"><i data-lucide="alert-triangle" style="width:12px;height:12px;"></i> Sai Mật Khẩu</span>`;
    }
    if (action === 'admin_manual_unlock') {
      return `<span class="badge badge-cyan" style="display:inline-flex;align-items:center;gap:4px;"><i data-lucide="unlock" style="width:12px;height:12px;"></i> Mở Khóa IP</span>`;
    }
    if (action === 'admin_security_cleanup') {
      return `<span class="badge badge-rose" style="display:inline-flex;align-items:center;gap:4px;"><i data-lucide="trash-2" style="width:12px;height:12px;"></i> Dọn Dẹp Logs</span>`;
    }
    return `<span class="badge badge-emerald" style="display:inline-flex;align-items:center;gap:4px;"><i data-lucide="shield-check" style="width:12px;height:12px;"></i> Đăng Nhập OK</span>`;
  }

  function renderSecurityStatusPill(status, action) {
    if (isBlockedSecurityLog(action, status)) {
      return `<span class="sec-state-pill blocked"><span class="sec-state-dot"></span> ĐÃ CHẶN</span>`;
    }
    if (isFailedSecurityLog(action, status)) {
      return `<span class="sec-state-pill warn"><span class="sec-state-dot"></span> CẢNH BÁO</span>`;
    }
    return `<span class="sec-state-pill ok"><span class="sec-state-dot"></span> HỢP LỆ</span>`;
  }

  async function loadSecurityLogs(force = false) {
    const tableBody = document.getElementById('securityLogsTableBody');
    if (!tableBody) return;

    if (!cachedSecurityLogs.length || force) {
      tableBody.innerHTML = renderTableSkeleton(7, 6);
    }

    const token = getAdminToken();
    try {
      const btn = document.getElementById('btnRefreshSecurityLogs');
      if (btn && force) {
        btn.disabled = true;
        btn.innerHTML = '<i data-lucide="loader-2" class="spin"></i> Đang tải...';
        renderScopedIcons(btn);
      }

      const secUrl = force ? `/api/admin/security/logs?limit=200&force=true` : `/api/admin/security/logs?limit=200`;
      const res = await fetch(secUrl, {
        headers: { 'Authorization': 'Bearer ' + token },
        credentials: 'same-origin',
        signal: getPageSignal()
      });
      if (!res.ok) throw new Error('Không thể tải nhật ký an ninh');
      const data = await res.json();
      if (!data.success) throw new Error(data.message || 'Lỗi lấy nhật ký an ninh');

      cachedSecurityLogs = data.logs || [];

      // Update KPI Badges (prefer server stats, fallback to consistent client aggregation if omitted)
      const secStats = data.stats || (() => {
        const startOfDay = new Date();
        startOfDay.setHours(0, 0, 0, 0);
        const todayLogs = cachedSecurityLogs.filter(l => l && l.created_at && new Date(l.created_at) >= startOfDay);
        let successToday = 0;
        let failedToday = 0;
        let blockedToday = 0;
        for (let i = 0; i < todayLogs.length; i++) {
          const item = todayLogs[i];
          if (isBlockedSecurityLog(item)) {
            blockedToday++;
          } else if (item.action === 'admin_login_failed' || item.action === 'login_failed') {
            failedToday++;
          } else if (item.status === 'success' && (item.action === 'admin_login_success' || item.action === 'login_success')) {
            successToday++;
          }
        }
        return {
          total_today: todayLogs.length,
          success_today: successToday,
          failed_today: failedToday,
          blocked_today: blockedToday
        };
      })();

      if (secStats) {
        const elTotal = document.getElementById('secTotalToday');
        const elSuccess = document.getElementById('secSuccessToday');
        const elFailed = document.getElementById('secFailedToday');
        const elBlocked = document.getElementById('secBlockedToday');
        if (elTotal) elTotal.textContent = VN_NUMBER_FMT.format(secStats.total_today || 0);
        if (elSuccess) elSuccess.textContent = VN_NUMBER_FMT.format(secStats.success_today || 0);
        if (elFailed) elFailed.textContent = VN_NUMBER_FMT.format(secStats.failed_today || 0);
        if (elBlocked) elBlocked.textContent = VN_NUMBER_FMT.format(secStats.blocked_today || 0);
      }

      const tabBadgeLogs = document.getElementById('secTabBadgeLogs');
      if (tabBadgeLogs) {
        tabBadgeLogs.textContent = VN_NUMBER_FMT.format(cachedSecurityLogs.length);
      }

      // Update Live Defense Status Pill & Unified Active Threat Banner
      cachedActiveBruteLocks = Array.isArray(data.active_locks) ? data.active_locks : [];
      renderSecurityThreatBanner();

      updateSecurityScopeCounts();
      renderFilteredSecurityLogs();

      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<i data-lucide="refresh-cw"></i> Làm Mới';
        renderScopedIcons(btn);
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      console.error('[Security Logs Error]:', err);
      tableBody.innerHTML = `
        <tr>
          <td colspan="7" class="text-center" style="padding: 24px; color: var(--rose);">
            <i data-lucide="alert-triangle" style="width:24px;height:24px;margin-bottom:6px;"></i>
            <div>Lỗi khi tải nhật ký an ninh: ${sanitize(err.message)}</div>
          </td>
        </tr>
      `;
      renderScopedIcons(tableBody);
    }
  }

  function filterSecurityLogs(filter, btn) {
    currentSecFilter = filter || 'all';
    currentSecPage = 1;
    syncSecurityFilterVisuals(currentSecFilter);
    if (btn) btn.classList.add('active');
    renderFilteredSecurityLogs();
  }

  function searchSecurityLogs(query) {
    clearTimeout(secSearchTimer);
    secSearchTimer = setTimeout(() => {
      currentSecSearch = (query || '').toLowerCase().trim();
      currentSecPage = 1;
      renderFilteredSecurityLogs();
    }, 180);
  }

  function renderFilteredSecurityLogs() {
    const tableBody = document.getElementById('securityLogsTableBody');
    if (!tableBody) return;

    let list = cachedSecurityLogs || [];

    // 1. Scope filter (Khu Admin vs Thành viên)
    if (currentSecScope === 'admin') {
      list = list.filter(l => isAdminZoneSecurityLog(l));
    } else if (currentSecScope === 'user') {
      list = list.filter(l => !isAdminZoneSecurityLog(l));
    }

    // 2. Severity/status filter
    if (currentSecFilter === 'failed') {
      list = list.filter(l => (l.action === 'admin_login_failed' || l.action === 'login_failed') && !isBlockedSecurityLog(l));
    } else if (currentSecFilter === 'blocked') {
      list = list.filter(l => isBlockedSecurityLog(l));
    } else if (currentSecFilter === 'success') {
      list = list.filter(l => l.status === 'success' && (l.action === 'admin_login_success' || l.action === 'login_success'));
    }

    // 3. Search query
    if (currentSecSearch) {
      list = list.filter(l =>
        (l.email && l.email.toLowerCase().includes(currentSecSearch)) ||
        (l.ip_address && l.ip_address.toLowerCase().includes(currentSecSearch)) ||
        (l.note && l.note.toLowerCase().includes(currentSecSearch)) ||
        (l.action && l.action.toLowerCase().includes(currentSecSearch))
      );
    }

    const total = list.length;
    const totalPages = Math.max(1, Math.ceil(total / secPageSize));
    if (currentSecPage > totalPages) currentSecPage = totalPages;
    if (currentSecPage < 1) currentSecPage = 1;

    // Slice for current page
    const startIdx = (currentSecPage - 1) * secPageSize;
    const endIdx = Math.min(startIdx + secPageSize, total);
    const pagedList = list.slice(startIdx, endIdx);

    renderSecurityPagination(total, totalPages, startIdx, endIdx);

    if (!pagedList.length) {
      tableBody.innerHTML = `
        <tr>
          <td colspan="7" class="text-center" style="padding: 36px; color: var(--text-dim);">
            <i data-lucide="shield-check" style="width:28px;height:28px;margin-bottom:8px;color:var(--emerald);"></i>
            <div>Không có sự kiện an ninh nào khớp với bộ lọc hiện tại.</div>
          </td>
        </tr>
      `;
      renderScopedIcons(tableBody);
      return;
    }

    window.__pagedSecurityLogs = pagedList;

    tableBody.innerHTML = pagedList.map((log, index) => {
      const d = new Date(log.created_at);
      const timeStr = `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}:${d.getSeconds().toString().padStart(2, '0')} ${d.getDate().toString().padStart(2, '0')}/${(d.getMonth() + 1).toString().padStart(2, '0')}`;
      const relTime = formatRelativeTime(log.created_at);
      const isLoopback = log.ip_address === '::1' || log.ip_address === '127.0.0.1';
      const ipBadge = isLoopback
        ? `<span class="badge" style="background:var(--bg-secondary);color:var(--text-secondary);border:1px solid var(--border-default);font-size:10px;">Localhost</span>`
        : `<span class="badge" style="background:#e0f2fe;color:#0369a1;border:1px solid #bae6fd;font-size:10px;">Public IP</span>`;

      let uaShort = 'Trình duyệt Web';
      const ua = log.user_agent || '';
      if (ua.includes('Chrome') && !ua.includes('Edg')) uaShort = 'Google Chrome';
      else if (ua.includes('Edg')) uaShort = 'Microsoft Edge';
      else if (ua.includes('Firefox')) uaShort = 'Mozilla Firefox';
      else if (ua.includes('Safari') && !ua.includes('Chrome')) uaShort = 'Apple Safari';
      else if (ua.includes('curl') || ua.includes('Postman') || ua.includes('python')) uaShort = 'Bot / Tool API';

      const isDeletedAccount = isDeletedAccountLoginAction(log.action);
      const isBlockedAccount = isBlockedAccountLoginAction(log.action);
      const isBlocked = isBlockedSecurityLog(log);
      const showIpUnlockAction = isBlocked && !isDeletedAccount && !isBlockedAccount;
      const isAdminZone = isAdminZoneSecurityLog(log);
      const zoneTag = isAdminZone
        ? `<span class="sec-zone-tag admin">Khu Admin</span>`
        : `<span class="sec-zone-tag user">Thành viên</span>`;
      const logId = String(log._id || log.id || `idx_${index}`);
      const fallbackNote = isDeletedAccount
        ? 'Tài khoản đã bị Quản Trị Viên xóa vĩnh viễn cố đăng nhập lại'
        : (isBlockedAccount
          ? 'Tài khoản đang bị Quản Trị Viên khóa cố đăng nhập'
          : 'Không có ghi chú thêm');

      return `
        <tr style="cursor:pointer; ${isBlocked ? 'background:rgba(225,29,72,0.045);' : ''}" onclick="AdminCore.showSecurityLogDetail('${logId}', ${index})" title="Nhấp vào dòng này để xem chi tiết đầy đủ">
          <td style="white-space:nowrap;">
            <div style="font-weight:700;color:var(--text-primary);font-size:12px;font-variant-numeric:tabular-nums;">${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')} ${d.getDate().toString().padStart(2, '0')}/${(d.getMonth() + 1).toString().padStart(2, '0')}</div>
            <div style="font-size:11px;color:var(--text-muted);margin-top:2px;">${relTime}</div>
          </td>
          <td>
            ${renderSecurityActionBadge(log.action, log.status)}
          </td>
          <td>
            <div style="display:flex;align-items:center;gap:5px;margin-bottom:3px;">
              ${zoneTag}
            </div>
            <div class="sec-email-cell" style="color:${isAdminZone ? 'var(--gold-dark)' : 'var(--text-primary)'};" title="${sanitize(log.email || 'Không rõ')}">
              ${sanitize(log.email || 'Không rõ')}
            </div>
          </td>
          <td>
            <code class="sec-ip-code" title="${sanitize(log.ip_address || 'N/A')}">${sanitize(log.ip_address || 'N/A')}</code>
            <div class="sec-ua-line" title="${sanitize(ua)}">${uaShort} · ${isLoopback ? 'Local' : 'Public'}</div>
          </td>
          <td style="text-align:center;">
            ${renderSecurityStatusPill(log.status, log.action)}
          </td>
          <td>
            <div class="sec-note-clamp" style="color:${isBlocked ? '#991b1b' : 'var(--text-secondary)'};" title="${sanitize(log.note || fallbackNote)}">
              ${sanitize(log.note || fallbackNote)}
            </div>
          </td>
          <td style="text-align:right;white-space:nowrap;" onclick="event.stopPropagation()">
            <div style="display:flex;align-items:center;justify-content:flex-end;gap:4px;">
              ${showIpUnlockAction ? `
                <button type="button" class="btn btn-xs btn-outline" style="color:#0284c7;border-color:rgba(2,132,199,0.35);background:rgba(2,132,199,0.06);padding:4px 7px;" onclick="AdminCore.showSecurityLogDetail('${logId}', ${index})" title="Xem chi tiết nội dung sự kiện">
                  <i data-lucide="info"></i>
                </button>
                <button type="button" class="btn btn-xs btn-outline" style="border-color:#dc2626;color:#dc2626;background:rgba(220,38,38,0.08);padding:4px 7px;" onclick="AdminCore.unlockSecurityTarget('ip:${sanitize(log.ip_address || '')}')" title="Mở khóa IP ${sanitize(log.ip_address || '')}">
                  <i data-lucide="unlock"></i>
                </button>
              ` : `
                <button type="button" class="btn btn-xs btn-outline" style="color:#0284c7;border-color:rgba(2,132,199,0.35);background:rgba(2,132,199,0.06);padding:4px 9px;" onclick="AdminCore.showSecurityLogDetail('${logId}', ${index})" title="Xem chi tiết nội dung sự kiện">
                  <i data-lucide="info"></i> Xem
                </button>
              `}
            </div>
          </td>
        </tr>
      `;
    }).join('');

    renderScopedIcons(tableBody);
  }

  // ─── 10C. ADMIN AUDIT TRAIL & RBAC PERMISSIONS ENGINE ───
  function classifyAdminAuditAction(action) {
    const a = String(action || '').toLowerCase();
    if (['block_user', 'unblock_user', 'grant_vip', 'revoke_vip', 'update_full_profile', 'create_user', 'delete_user', 'delete_user_pin_failed', 'update_role'].includes(a)) {
      return 'access';
    }
    if (['adjust_xu', 'confirm_payment', 'reject_payment', 'update_gamification', 'refund'].includes(a)) {
      return 'finance';
    }
    return 'content';
  }

  function renderAuditActionBadge(action) {
    const map = {
      grant_vip:              { label: 'Cấp Quyền VIP',       cls: 'badge-emerald', icon: 'sparkles' },
      revoke_vip:             { label: 'Thu Hồi VIP',         cls: 'badge-rose',    icon: 'shield-off' },
      block_user:             { label: 'Khóa Tài Khoản',      cls: 'badge-rose',    icon: 'user-x' },
      unblock_user:           { label: 'Mở Khóa Tài Khoản',   cls: 'badge-emerald', icon: 'user-check' },
      delete_user:            { label: 'Xóa Vĩnh Viễn TK',    cls: 'badge-rose',    icon: 'trash-2' },
      delete_user_pin_failed: { label: 'Sai Mã PIN Xóa TK',   cls: 'badge-amber',   icon: 'key-round' },
      update_full_profile:    { label: 'Sửa Hồ Sơ/Quyền',     cls: 'badge-cyan',    icon: 'user-cog' },
      create_user:            { label: 'Tạo Tài Khoản',       cls: 'badge-cyan',    icon: 'user-plus' },
      adjust_xu:              { label: 'Điều Chỉnh Xu',       cls: 'badge-amber',   icon: 'coins' },
      update_gamification:    { label: 'Sửa Xu / Level',      cls: 'badge-amber',   icon: 'award' },
      confirm_payment:        { label: 'Duyệt Thanh Toán',    cls: 'badge-emerald', icon: 'check-circle-2' },
      reject_payment:         { label: 'Từ Chối Thanh Toán',  cls: 'badge-rose',    icon: 'x-circle' },
      update_settings:        { label: 'Đổi Cài Đặt',         cls: 'badge-cyan',    icon: 'sliders' },
      hide_movie:             { label: 'Ẩn / Hiện Phim',      cls: 'badge-amber',   icon: 'eye-off' },
      dmca_block:             { label: 'Chặn DMCA',           cls: 'badge-rose',    icon: 'shield-ban' }
    };
    const info = map[action] || { label: action || 'Thao tác quản trị', cls: 'badge-cyan', icon: 'activity' };
    return `<span class="badge ${info.cls}" style="display:inline-flex;align-items:center;gap:4px;"><i data-lucide="${info.icon}" style="width:12px;height:12px;"></i> ${sanitize(info.label)}</span>`;
  }

  function summarizeAuditDiff(beforeObj, afterObj) {
    if (!afterObj || typeof afterObj !== 'object') return '';
    const keys = Object.keys(afterObj).filter(k => afterObj[k] !== undefined && afterObj[k] !== null && afterObj[k] !== '');
    if (!keys.length) return '';
    const parts = [];
    for (let i = 0; i < Math.min(3, keys.length); i++) {
      const k = keys[i];
      const afterVal = typeof afterObj[k] === 'object' ? JSON.stringify(afterObj[k]) : String(afterObj[k]);
      const shortAfter = afterVal.length > 26 ? afterVal.slice(0, 26) + '…' : afterVal;
      if (beforeObj && beforeObj[k] !== undefined && beforeObj[k] !== afterObj[k]) {
        parts.push(`${k}: ${beforeObj[k]} → ${shortAfter}`);
      } else {
        parts.push(`${k}: ${shortAfter}`);
      }
    }
    return parts.join(' • ');
  }

  async function loadSecurityRbac(force = false) {
    const token = getAdminToken();
    try {
      const url = force ? '/api/admin/security/rbac?force=true' : '/api/admin/security/rbac';
      const res = await fetch(url, {
        headers: { 'Authorization': 'Bearer ' + token },
        credentials: 'same-origin',
        signal: getPageSignal()
      });
      if (!res.ok) throw new Error('Không thể tải dữ liệu phân quyền & nhật ký quản trị');
      const data = await res.json();
      if (!data.success) throw new Error(data.message || 'Lỗi tải dữ liệu RBAC');

      cachedSecurityRbac = data;
      cachedAdminAuditLogs = Array.isArray(data.admin_audit_logs) ? data.admin_audit_logs : [];

      cachedAdminEmails = new Set();
      (data.admin_accounts || []).forEach(a => {
        if (a && a.email) cachedAdminEmails.add(String(a.email).toLowerCase().trim());
      });
      if (data.current_admin && data.current_admin.email) {
        cachedAdminEmails.add(String(data.current_admin.email).toLowerCase().trim());
      }

      // Header session identity chip
      const idEl = document.getElementById('secCurrentAdminIdentity');
      if (idEl && data.current_admin) {
        idEl.textContent = data.current_admin.email || data.current_admin.name || 'Super Admin';
      }

      // Tab badges
      const badgeAudit = document.getElementById('secTabBadgeAudit');
      if (badgeAudit) badgeAudit.textContent = VN_NUMBER_FMT.format(cachedAdminAuditLogs.length);
      const badgeRbac = document.getElementById('secTabBadgeRbac');
      if (badgeRbac && data.role_counts) {
        badgeRbac.textContent = `${VN_NUMBER_FMT.format(data.role_counts.admin || 0)} Admin`;
      }

      // Zone 3 Role KPI counts
      if (data.role_counts) {
        const setTxt = (id, val) => {
          const el = document.getElementById(id);
          if (el) el.textContent = VN_NUMBER_FMT.format(val || 0);
        };
        setTxt('rbacCountAdmin', data.role_counts.admin);
        setTxt('rbacCountVip', data.role_counts.vip);
        setTxt('rbacCountUser', data.role_counts.user);
        setTxt('rbacCountBlocked', data.role_counts.blocked);
      }

      // Refresh Zone 1 scope counts now that exact admin emails are known
      if (cachedSecurityLogs.length) {
        updateSecurityScopeCounts();
        renderFilteredSecurityLogs();
      }

      renderAdminAuditLogs();
      renderRbacRoster(data);
      renderRbacMatrix(data.rbac_matrix || []);
      renderGuardrails(data.guardrails || null);
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      console.error('[Security RBAC Error]:', err);
      const auditBody = document.getElementById('adminAuditTableBody');
      if (auditBody) {
        auditBody.innerHTML = `<tr><td colspan="6" class="sec-empty-box" style="color:var(--rose);">Lỗi tải nhật ký quản trị: ${sanitize(err.message)}</td></tr>`;
      }
      const adminList = document.getElementById('rbacAdminList');
      if (adminList) {
        adminList.innerHTML = `<div class="sec-empty-box" style="color:var(--rose);">Lỗi tải danh sách phân quyền: ${sanitize(err.message)}</div>`;
      }
    }
  }

  function filterAdminAuditLogs(category, btn) {
    currentAuditCategory = category || 'all';
    document.querySelectorAll('.audit-filter-btn').forEach(b => {
      b.classList.toggle('active', b.getAttribute('data-audit-cat') === currentAuditCategory);
    });
    document.querySelectorAll('[data-audit-kpi]').forEach(c => {
      c.classList.toggle('is-active', c.getAttribute('data-audit-kpi') === currentAuditCategory);
    });
    if (btn) btn.classList.add('active');
    renderAdminAuditLogs();
  }

  function searchAdminAuditLogs(query) {
    clearTimeout(auditSearchTimer);
    auditSearchTimer = setTimeout(() => {
      currentAuditSearch = (query || '').toLowerCase().trim();
      renderAdminAuditLogs();
    }, 160);
  }

  function renderAdminAuditLogs() {
    const tbody = document.getElementById('adminAuditTableBody');
    if (!tbody) return;

    const all = cachedAdminAuditLogs || [];
    let accessCnt = 0;
    let financeCnt = 0;
    let contentCnt = 0;
    all.forEach(item => {
      const cat = classifyAdminAuditAction(item.action);
      if (cat === 'access') accessCnt++;
      else if (cat === 'finance') financeCnt++;
      else contentCnt++;
    });

    const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = VN_NUMBER_FMT.format(v); };
    setTxt('auditTotalCount', all.length);
    setTxt('auditAccessCount', accessCnt);
    setTxt('auditFinanceCount', financeCnt);
    setTxt('auditContentCount', contentCnt);

    let list = all;
    if (currentAuditCategory !== 'all') {
      list = list.filter(item => classifyAdminAuditAction(item.action) === currentAuditCategory);
    }
    if (currentAuditSearch) {
      list = list.filter(item =>
        (item.admin_name && item.admin_name.toLowerCase().includes(currentAuditSearch)) ||
        (item.action && item.action.toLowerCase().includes(currentAuditSearch)) ||
        (item.target_name && item.target_name.toLowerCase().includes(currentAuditSearch)) ||
        (item.note && item.note.toLowerCase().includes(currentAuditSearch)) ||
        (item.ip && item.ip.toLowerCase().includes(currentAuditSearch))
      );
    }

    if (!list.length) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6" class="sec-empty-box">
            <i data-lucide="clipboard-check" style="width:26px;height:26px;color:var(--emerald);margin-bottom:6px;"></i>
            <div>Chưa có thao tác quản trị nào khớp với bộ lọc hiện tại.</div>
          </td>
        </tr>
      `;
      renderScopedIcons(tbody);
      return;
    }

    tbody.innerHTML = list.map(item => {
      const d = new Date(item.created_at);
      const timeStr = `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')} ${d.getDate().toString().padStart(2, '0')}/${(d.getMonth() + 1).toString().padStart(2, '0')}/${d.getFullYear()}`;
      const relTime = formatRelativeTime(item.created_at);
      const diffStr = summarizeAuditDiff(item.before, item.after);
      const targetType = item.target_type || 'system';
      const targetName = item.target_name || item.target_id || 'Hệ thống';
      return `
        <tr>
          <td style="white-space:nowrap;">
            <div style="font-weight:700;font-size:12px;color:var(--text-primary);font-variant-numeric:tabular-nums;">${timeStr}</div>
            <div style="font-size:11px;color:var(--text-muted);">${relTime}</div>
          </td>
          <td>
            <div style="font-weight:800;font-size:13px;color:var(--gold-dark);">${sanitize(item.admin_name || 'Super Admin')}</div>
            <span class="sec-zone-tag admin" style="margin-top:3px;">Super Admin</span>
          </td>
          <td>
            ${renderAuditActionBadge(item.action)}
          </td>
          <td>
            <div style="display:flex;align-items:center;flex-wrap:wrap;gap:4px;">
              <span class="audit-target-pill">${sanitize(targetType)}</span>
              <span style="font-weight:700;font-size:12.5px;color:var(--text-primary);">${sanitize(targetName)}</span>
            </div>
          </td>
          <td style="max-width:320px;">
            <div style="font-size:12px;color:var(--text-secondary);line-height:1.4;word-break:break-word;">${sanitize(item.note || 'Thực hiện thao tác quản trị')}</div>
            ${diffStr ? `<div class="audit-diff-chip" title="${sanitize(diffStr)}">${sanitize(diffStr)}</div>` : ''}
          </td>
          <td style="text-align:right;white-space:nowrap;">
            <code style="font-size:11.5px;color:#0369a1;background:#e0f2fe;padding:2px 7px;border-radius:5px;">${sanitize(item.ip || 'N/A')}</code>
          </td>
        </tr>
      `;
    }).join('');
    renderScopedIcons(tbody);
  }

  function renderRbacRoster(data) {
    const adminListEl = document.getElementById('rbacAdminList');
    const blockedListEl = document.getElementById('rbacBlockedList');
    const currentId = data?.current_admin?.id || '';

    if (adminListEl) {
      const admins = Array.isArray(data?.admin_accounts) ? data.admin_accounts : [];
      if (!admins.length) {
        adminListEl.innerHTML = `<div class="sec-empty-box">Chưa tìm thấy tài khoản quản trị viên nào.</div>`;
      } else {
        adminListEl.innerHTML = admins.map(acc => {
          const isMe = currentId && String(acc.id) === String(currentId);
          const name = acc.name || acc.email || 'Admin';
          const initial = String(name).trim().charAt(0).toUpperCase() || 'A';
          const avatarHtml = acc.avatar_url
            ? `<img src="${sanitize(acc.avatar_url)}" alt="${sanitize(name)}" onerror="this.remove();">`
            : sanitize(initial);
          const statusPill = acc.is_blocked
            ? `<span class="badge badge-rose" style="font-size:10px;">Bị khóa</span>`
            : `<span class="badge badge-emerald" style="font-size:10px;">Hoạt động</span>`;
          const createdDate = acc.created_at ? new Date(acc.created_at).toLocaleDateString('vi-VN') : '—';
          return `
            <div class="rbac-account-item">
              <div class="rbac-account-left">
                <div class="rbac-avatar">${avatarHtml}</div>
                <div class="rbac-account-info">
                  <div class="rbac-account-name-row">
                    <span class="rbac-account-name">${sanitize(name)}</span>
                    ${isMe ? `<span class="rbac-you-pill">Phiên của bạn</span>` : ''}
                    ${statusPill}
                  </div>
                  <div class="rbac-account-email">${sanitize(acc.email || 'Không có email')}</div>
                  <div class="rbac-account-meta">Quyền: <strong>Super Admin</strong> • Tham gia: ${createdDate}</div>
                </div>
              </div>
              <div class="rbac-account-actions">
                <button type="button" class="btn btn-xs btn-outline" onclick="AdminCore.inspectUser('${sanitize(acc.id)}')" title="Mở hồ sơ chi tiết">
                  <i data-lucide="eye"></i> Hồ sơ
                </button>
              </div>
            </div>
          `;
        }).join('');
        renderScopedIcons(adminListEl);
      }
    }

    if (blockedListEl) {
      const blocked = Array.isArray(data?.blocked_accounts) ? data.blocked_accounts : [];
      if (!blocked.length) {
        blockedListEl.innerHTML = `
          <div class="sec-empty-box">
            <i data-lucide="shield-check" style="width:24px;height:24px;color:var(--emerald);margin-bottom:6px;"></i>
            <div>Hiện không có tài khoản nào đang bị khóa.</div>
          </div>
        `;
        renderScopedIcons(blockedListEl);
      } else {
        blockedListEl.innerHTML = blocked.map(acc => {
          const name = acc.name || acc.email || 'Thành viên';
          const initial = String(name).trim().charAt(0).toUpperCase() || 'U';
          const roleLabel = acc.role === 'admin' ? 'Admin' : (acc.role === 'vip' ? 'VIP' : 'Thành viên');
          const safeNameAttr = sanitize(name).replace(/'/g, "\\'");
          return `
            <div class="rbac-account-item">
              <div class="rbac-account-left">
                <div class="rbac-avatar blocked">${sanitize(initial)}</div>
                <div class="rbac-account-info">
                  <div class="rbac-account-name-row">
                    <span class="rbac-account-name">${sanitize(name)}</span>
                    <span class="badge badge-rose" style="font-size:10px;">ĐÃ KHÓA</span>
                  </div>
                  <div class="rbac-account-email">${sanitize(acc.email || 'Không có email')}</div>
                  <div class="rbac-account-meta">Vai trò gốc: <strong>${roleLabel}</strong> • Cập nhật: ${formatRelativeTime(acc.updated_at || acc.created_at)}</div>
                </div>
              </div>
              <div class="rbac-account-actions">
                <button type="button" class="btn btn-xs btn-outline" onclick="AdminCore.inspectUser('${sanitize(acc.id)}')" title="Xem hồ sơ">
                  <i data-lucide="eye"></i>
                </button>
                <button type="button" class="btn btn-xs btn-outline" style="border-color:#059669;color:#047857;background:#ecfdf5;" onclick="AdminCore.quickUnblockUserFromSecurity('${sanitize(acc.id)}', '${safeNameAttr}')" title="Mở khóa tài khoản này">
                  <i data-lucide="unlock"></i> Mở khóa
                </button>
              </div>
            </div>
          `;
        }).join('');
        renderScopedIcons(blockedListEl);
      }
    }
  }

  function renderRbacPermCell(level) {
    if (level === 'full') return `<span class="rbac-perm-pill full">✓ Toàn quyền</span>`;
    if (level === 'partial') return `<span class="rbac-perm-pill partial">◐ Giới hạn</span>`;
    return `<span class="rbac-perm-pill none">— Chặn</span>`;
  }

  function renderRbacMatrix(matrix) {
    const tbody = document.getElementById('rbacMatrixBody');
    if (!tbody) return;
    if (!Array.isArray(matrix) || !matrix.length) {
      tbody.innerHTML = `<tr><td colspan="5" class="sec-empty-box">Chưa có cấu hình ma trận phân quyền.</td></tr>`;
      return;
    }
    tbody.innerHTML = matrix.map(row => `
      <tr>
        <td>
          <div class="rbac-scope-name">${sanitize(row.scope || '')}</div>
          <div class="rbac-scope-detail">${sanitize(row.detail || '')}</div>
        </td>
        <td>${renderRbacPermCell(row.admin)}</td>
        <td>${renderRbacPermCell(row.vip)}</td>
        <td>${renderRbacPermCell(row.user)}</td>
        <td>${renderRbacPermCell(row.guest)}</td>
      </tr>
    `).join('');
  }

  function renderGuardrails(g) {
    const grid = document.getElementById('secGuardrailsGrid');
    if (!grid || !g) return;
    grid.innerHTML = `
      <div class="sec-guardrail-item">
        <div class="sec-guardrail-ico"><i data-lucide="key"></i></div>
        <div>
          <div class="sec-guardrail-title">Phiên Ký Số ${sanitize(g.session_algo || 'HS256')} JWT</div>
          <div class="sec-guardrail-sub">Cookie HttpOnly hiệu lực ${g.session_ttl_days || 7} ngày • Cache xác thực ${g.auth_cache_seconds || 60} giây.</div>
        </div>
      </div>
      <div class="sec-guardrail-item">
        <div class="sec-guardrail-ico"><i data-lucide="shield-ban"></i></div>
        <div>
          <div class="sec-guardrail-title">Chống Brute-Force Tự Động</div>
          <div class="sec-guardrail-sub">Sai tối đa ${g.max_login_attempts || 5} lần liên tiếp sẽ tự khóa IP &amp; Email trong ${g.lockout_minutes || 15} phút.</div>
        </div>
      </div>
      <div class="sec-guardrail-item">
        <div class="sec-guardrail-ico"><i data-lucide="bot"></i></div>
        <div>
          <div class="sec-guardrail-title">Cloudflare Turnstile WAF</div>
          <div class="sec-guardrail-sub">${g.turnstile_enabled ? 'Đang bật xác minh chống Bot trước khi xử lý mật khẩu.' : 'Đang tạm tắt.'}</div>
        </div>
      </div>
      <div class="sec-guardrail-item">
        <div class="sec-guardrail-ico"><i data-lucide="timer"></i></div>
        <div>
          <div class="sec-guardrail-title">Tự Khóa Màn Hình (Auto-Lock)</div>
          <div class="sec-guardrail-sub">Tự động khóa giao diện quản trị sau ${g.auto_lock_minutes || 30} phút không tương tác.</div>
        </div>
      </div>
    `;
    renderScopedIcons(grid);
  }

  async function quickUnblockUserFromSecurity(userId, userName) {
    if (!userId) return;
    const ok = await showConfirmDialog({
      title: 'Mở khóa tài khoản',
      message: `Bạn có chắc chắn muốn mở khóa quyền truy cập cho "${userName || userId}" không?`,
      confirmText: 'Mở khóa ngay',
      cancelText: 'Hủy'
    });
    if (!ok) return;
    const token = getAdminToken();
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}/block`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': 'Bearer ' + token } : {})
        },
        credentials: 'same-origin',
        body: JSON.stringify({ blocked: false, reason: 'Mở khóa từ Trung Tâm An Ninh & Phân Quyền' })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast(data.message || 'Đã mở khóa tài khoản thành công!', 'success');
        loadSecurityRbac(true);
      } else {
        showToast(data.message || 'Không thể mở khóa tài khoản.', 'error');
      }
    } catch (e) {
      showToast(e.message || 'Lỗi kết nối khi mở khóa tài khoản.', 'error');
    }
  }

  function renderSecurityPagination(total, totalPages, startIdx, endIdx) {
    const infoEl = document.getElementById('secPaginationInfo');
    const controlsEl = document.getElementById('secPaginationControls');
    const container = document.getElementById('secPaginationBar');
    if (!controlsEl) return;

    if (container) {
      container.style.display = total > 0 ? 'flex' : 'none';
    }

    if (infoEl) {
      if (total === 0) {
        infoEl.innerHTML = '<span>0 sự kiện</span>';
      } else {
        infoEl.innerHTML = `
          <span>Hiển thị <strong>${startIdx + 1} - ${endIdx}</strong> / <strong>${VN_NUMBER_FMT.format(total)}</strong> sự kiện</span>
          <span class="pagination-badge-pill">Trang <b>${currentSecPage}</b> / <b>${totalPages}</b></span>
        `;
      }
    }

    if (totalPages <= 1) {
      controlsEl.innerHTML = `
        <div class="pagination-page-chips" style="display:flex;gap:4px;">
          <button class="btn btn-xs btn-primary" disabled style="padding:4px 10px;font-weight:700;">1</button>
        </div>
      `;
      return;
    }

    const pages = [];
    if (totalPages <= 7) {
      for (let i = 1; i <= totalPages; i++) pages.push(i);
    } else {
      pages.push(1);
      if (currentSecPage > 3) pages.push('...');
      const start = Math.max(2, currentSecPage - 1);
      const end = Math.min(totalPages - 1, currentSecPage + 1);
      for (let i = start; i <= end; i++) {
        if (!pages.includes(i)) pages.push(i);
      }
      if (currentSecPage < totalPages - 2) pages.push('...');
      if (!pages.includes(totalPages)) pages.push(totalPages);
    }

    const svgFirst = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="11 17 6 12 11 7"></polyline><polyline points="18 17 13 12 18 7"></polyline></svg>`;
    const svgPrev = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>`;
    const svgNext = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>`;
    const svgLast = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="13 17 18 12 13 7"></polyline><polyline points="6 17 11 12 6 7"></polyline></svg>`;

    controlsEl.innerHTML = `
      <div class="pagination-nav-group" style="display:flex;align-items:center;gap:4px;">
        <button class="btn btn-xs btn-outline" ${currentSecPage <= 1 ? 'disabled' : ''} onclick="AdminCore.changeSecPage(1)" title="Trang đầu" style="padding:4px 8px;">
          ${svgFirst}
        </button>
        <button class="btn btn-xs btn-outline" ${currentSecPage <= 1 ? 'disabled' : ''} onclick="AdminCore.changeSecPage(${currentSecPage - 1})" title="Trang trước" style="padding:4px 8px;display:flex;align-items:center;gap:4px;">
          ${svgPrev} <span>Trước</span>
        </button>
      </div>

      <div class="pagination-page-chips" style="display:flex;align-items:center;gap:4px;">
        ${pages.map(p => {
          if (p === '...') return `<span style="padding:0 4px;color:var(--text-dim);font-weight:700;">…</span>`;
          const isActive = p === currentSecPage;
          return `
            <button class="btn btn-xs ${isActive ? 'btn-primary' : 'btn-outline'}" style="min-width:28px;padding:4px 8px;font-weight:${isActive ? '800' : '600'};" onclick="AdminCore.changeSecPage(${p})">
              ${p}
            </button>
          `;
        }).join('')}
      </div>

      <div class="pagination-nav-group" style="display:flex;align-items:center;gap:4px;">
        <button class="btn btn-xs btn-outline" ${currentSecPage >= totalPages ? 'disabled' : ''} onclick="AdminCore.changeSecPage(${currentSecPage + 1})" title="Trang sau" style="padding:4px 8px;display:flex;align-items:center;gap:4px;">
          <span>Sau</span> ${svgNext}
        </button>
        <button class="btn btn-xs btn-outline" ${currentSecPage >= totalPages ? 'disabled' : ''} onclick="AdminCore.changeSecPage(${totalPages})" title="Trang cuối" style="padding:4px 8px;">
          ${svgLast}
        </button>
      </div>
    `;
  }

  function changeSecPage(page) {
    currentSecPage = Math.max(1, page);
    renderFilteredSecurityLogs();
    const card = document.getElementById('securityAuditCard');
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function changeSecPageSize(size) {
    secPageSize = parseInt(size) || 10;
    currentSecPage = 1;
    renderFilteredSecurityLogs();
  }

  function openSecurityCleanupModal() {
    const modal = document.getElementById('modalSecurityCleanup');
    if (modal) {
      modal.style.setProperty('display', 'flex', 'important');
      renderScopedIcons(modal);
    }
  }

  function closeSecurityCleanupModal() {
    const modal = document.getElementById('modalSecurityCleanup');
    if (modal) {
      modal.style.setProperty('display', 'none', 'important');
    }
  }

  async function executeSecurityCleanup() {
    const selectedOption = document.querySelector('input[name="cleanupOption"]:checked')?.value || '24hours';
    const btnConfirm = document.getElementById('btnConfirmCleanup');

    let confirmMsg = 'Bạn có chắc chắn muốn thực hiện dọn dẹp nhật ký này không?';
    if (selectedOption === 'all') {
      confirmMsg = 'Bạn đang chọn XÓA TOÀN BỘ lịch sử an ninh! Thao tác này không thể hoàn tác. Bạn chắc chắn chứ?';
    }
    const ok = await showConfirmDialog({
      title: 'Dọn dẹp nhật ký an ninh',
      message: confirmMsg,
      confirmText: 'Xác nhận dọn dẹp',
      cancelText: 'Hủy',
      danger: selectedOption === 'all'
    });
    if (!ok) return;

    const token = getAdminToken();
    try {
      if (btnConfirm) {
        btnConfirm.disabled = true;
        btnConfirm.innerHTML = '<i data-lucide="loader-2" class="spin"></i> Đang dọn dẹp...';
        renderScopedIcons(btnConfirm);
      }

      const res = await fetch('/api/admin/security/clear-logs', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': 'Bearer ' + token } : {})
        },
        credentials: 'same-origin',
        body: JSON.stringify({ mode: selectedOption })
      });

      const data = await res.json();
      if (res.ok && data.success) {
        if (data.deletedCount === 0) {
          showToast('Không có bản ghi nào cũ hơn mốc thời gian đã chọn (Dữ liệu đều mới hơn). Hãy chọn "Dọn logs cũ hơn 24 giờ" hoặc "Xóa toàn bộ" nếu cần xóa ngay.', 'info');
        } else {
          showToast(data.message || `Đã dọn dẹp thành công ${data.deletedCount} bản ghi!`, 'success');
        }
        closeSecurityCleanupModal();
        currentSecPage = 1;
        loadSecurityLogs(true);
      } else {
        showToast(data.message || 'Lỗi khi dọn dẹp.', 'error');
      }
    } catch (e) {
      showToast(e.message || 'Lỗi kết nối khi dọn dẹp.', 'error');
    } finally {
      if (btnConfirm) {
        btnConfirm.disabled = false;
        btnConfirm.innerHTML = '<i data-lucide="check"></i> Xác Nhận Dọn Dẹp';
        renderScopedIcons(btnConfirm);
      }
    }
  }

  async function unlockSecurityTarget(target) {
    const ok = await showConfirmDialog({
      title: 'Mở khóa đối tượng',
      message: `Bạn có chắc chắn muốn mở khóa ngay cho đối tượng [${target}] không?`,
      confirmText: 'Mở khóa',
      cancelText: 'Hủy'
    });
    if (!ok) return;
    const token = getAdminToken();
    try {
      const res = await fetch('/api/admin/security/unlock', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': 'Bearer ' + token } : {})
        },
        credentials: 'same-origin',
        body: JSON.stringify({ target })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast(data.message || 'Đã mở khóa thành công!', 'success');
        loadSecurityLogs(true);
      } else {
        showToast(data.message || 'Không thể mở khóa.', 'error');
      }
    } catch (e) {
      showToast(e.message || 'Lỗi kết nối khi mở khóa.', 'error');
    }
  }

  let selectedSecLog = null;

  function showSecurityLogDetail(id, pagedIdx) {
    let log = null;
    if (typeof pagedIdx === 'number' && window.__pagedSecurityLogs && window.__pagedSecurityLogs[pagedIdx]) {
      log = window.__pagedSecurityLogs[pagedIdx];
    }
    if (!log && id) {
      log = (cachedSecurityLogs || []).find(l => String(l._id) === String(id) || String(l.id) === String(id));
    }
    if (!log && typeof id === 'string' && id.startsWith('idx_')) {
      const idx = parseInt(id.replace('idx_', ''), 10);
      if (!isNaN(idx) && cachedSecurityLogs && cachedSecurityLogs[idx]) {
        log = cachedSecurityLogs[idx];
      }
    }
    if (!log && cachedSecurityLogs && cachedSecurityLogs.length > 0) {
      log = cachedSecurityLogs[0];
    }
    if (!log) {
      showToast('Không tìm thấy thông tin chi tiết của bản ghi này.', 'warning');
      return;
    }
    selectedSecLog = log;

    const modal = document.getElementById('modalSecurityDetail');
    if (!modal) {
      showToast(`Log: ${log.email || 'N/A'} • ${log.ip_address || 'N/A'} (${log.action})`, 'info');
      return;
    }

    const isDeletedAccount = isDeletedAccountLoginAction(log.action);
    const isBlockedAccount = isBlockedAccountLoginAction(log.action);
    const isBlocked = isBlockedSecurityLog(log);
    const isFailed = isFailedSecurityLog(log);
    const isSuccess = log.status === 'success' && (log.action === 'admin_login_success' || log.action === 'login_success');

    const titleEl = document.getElementById('secDetailTitle');
    const badgeEl = document.getElementById('secDetailBadge');
    const iconWrap = document.getElementById('secDetailIconWrap');
    const actionCodeEl = document.getElementById('secDetailActionCode');
    const threatBanner = document.getElementById('secDetailThreatBanner');

    const ipDisplay = log.ip_address || '127.0.0.1';
    const ua = log.user_agent || '';
    let browserName = 'Trình duyệt Web';
    if (ua.includes('Chrome') && !ua.includes('Edg')) browserName = 'Google Chrome';
    else if (ua.includes('Edg')) browserName = 'Microsoft Edge';
    else if (ua.includes('Firefox')) browserName = 'Mozilla Firefox';
    else if (ua.includes('Safari') && !ua.includes('Chrome')) browserName = 'Apple Safari';
    else if (ua.includes('curl') || ua.includes('Postman') || ua.includes('python')) browserName = 'Tập lệnh / API Bot';

    let osName = 'Không rõ HĐH';
    if (ua.includes('Windows NT 10.0')) osName = 'Windows 10 / 11';
    else if (ua.includes('Macintosh')) osName = 'macOS';
    else if (ua.includes('Android')) osName = 'Android';
    else if (ua.includes('iPhone') || ua.includes('iPad')) osName = 'iOS';
    else if (ua.includes('Linux')) osName = 'Linux';
    const browserSummary = `${browserName} • ${osName}`;

    if (actionCodeEl) actionCodeEl.textContent = log.action || 'unknown';
    if (badgeEl) badgeEl.style.cssText = 'font-size:11px;';
    if (iconWrap) iconWrap.style.border = '';

    if (isDeletedAccount) {
      if (titleEl) titleEl.textContent = 'CẢNH BÁO: TÀI KHOẢN ĐÃ BỊ XÓA CỐ ĐĂNG NHẬP LẠI';
      if (badgeEl) {
        badgeEl.className = 'badge badge-rose';
        badgeEl.style.cssText = 'font-size:11px;background:#ffe4e6;color:#9f1239;border:1px solid #fda4af;';
        badgeEl.textContent = 'TK ĐÃ BỊ XÓA';
      }
      if (iconWrap) {
        iconWrap.style.background = '#ffe4e6';
        iconWrap.style.color = '#9f1239';
        iconWrap.style.border = '1px solid #fda4af';
        iconWrap.innerHTML = '<i data-lucide="user-x"></i>';
      }
      if (threatBanner) {
        threatBanner.style.background = '#fff1f2';
        threatBanner.style.border = '1px solid #fda4af';
        threatBanner.innerHTML = `
          <div style="display:flex;align-items:center;gap:10px;">
            <i data-lucide="user-x" style="width:22px;height:22px;color:#9f1239;flex-shrink:0;"></i>
            <div>
              <strong style="color:#881337;font-size:13px;">Phát hiện tài khoản đã bị xóa vĩnh viễn cố gắng đăng nhập lại!</strong>
              <div style="font-size:11.5px;color:#9f1239;margin-top:2px;">Hệ thống đã tự động chặn phiên truy cập (HTTP 403) từ IP <strong>${sanitize(ipDisplay)}</strong> (${sanitize(browserSummary)}) và hiển thị thông báo tài khoản đã bị xóa.</div>
            </div>
          </div>
          <span class="badge badge-rose" style="flex-shrink:0;">ĐÃ CHẶN (403)</span>
        `;
      }
    } else if (isBlockedAccount) {
      if (titleEl) titleEl.textContent = 'CẢNH BÁO: TÀI KHOẢN ĐANG BỊ KHÓA CỐ ĐĂNG NHẬP';
      if (badgeEl) {
        badgeEl.className = 'badge badge-rose';
        badgeEl.style.cssText = 'font-size:11px;background:linear-gradient(135deg,#fff1f2 0%,#ffedd5 100%);color:#991b1b;border:1px solid #fb923c;';
        badgeEl.textContent = 'TK BỊ KHÓA';
      }
      if (iconWrap) {
        iconWrap.style.background = 'linear-gradient(135deg,#fff1f2 0%,#ffedd5 100%)';
        iconWrap.style.color = '#991b1b';
        iconWrap.style.border = '1px solid #fb923c';
        iconWrap.innerHTML = '<i data-lucide="lock"></i>';
      }
      if (threatBanner) {
        threatBanner.style.background = 'linear-gradient(135deg,#fff1f2 0%,#fff7ed 100%)';
        threatBanner.style.border = '1px solid #fdba74';
        threatBanner.innerHTML = `
          <div style="display:flex;align-items:center;gap:10px;">
            <i data-lucide="lock" style="width:22px;height:22px;color:#b91c1c;flex-shrink:0;"></i>
            <div>
              <strong style="color:#991b1b;font-size:13px;">Phát hiện tài khoản đang bị Quản Trị Viên khóa cố gắng đăng nhập!</strong>
              <div style="font-size:11.5px;color:#9a3412;margin-top:2px;">Hệ thống đã từ chối đăng nhập ngay lập tức (HTTP 403) từ IP <strong>${sanitize(ipDisplay)}</strong> (${sanitize(browserSummary)}). Quyền truy cập vẫn đang bị đình chỉ.</div>
            </div>
          </div>
          <span class="badge badge-rose" style="flex-shrink:0;">ĐÃ CHẶN (403)</span>
        `;
      }
    } else if (isBlocked) {
      if (titleEl) titleEl.textContent = '🚨 BỊ KHÓA CHẶN XÂM NHẬP (BRUTE-FORCE)';
      if (badgeEl) {
        badgeEl.className = 'badge badge-rose';
        badgeEl.textContent = 'MỨC NGUY HIỂM CAO';
      }
      if (iconWrap) {
        iconWrap.style.background = '#fee2e2';
        iconWrap.style.color = '#be123c';
        iconWrap.innerHTML = '<i data-lucide="shield-ban"></i>';
      }
      if (threatBanner) {
        threatBanner.style.background = '#fef2f2';
        threatBanner.style.border = '1px solid #fecaca';
        threatBanner.innerHTML = `
          <div style="display:flex;align-items:center;gap:10px;">
            <i data-lucide="shield-alert" style="width:22px;height:22px;color:#be123c;flex-shrink:0;"></i>
            <div>
              <strong style="color:#991b1b;font-size:13px;">Phát hiện cố tình dò mật khẩu quản trị viên!</strong>
              <div style="font-size:11.5px;color:#b91c1c;">IP hoặc tài khoản này đã kích hoạt cơ chế khóa tạm thời 15 phút.</div>
            </div>
          </div>
          <span class="badge badge-rose">ĐÃ CHẶN KẾT NỐI</span>
        `;
      }
    } else if (isFailed) {
      if (titleEl) titleEl.textContent = '⚠️ CẢNH BÁO: ĐĂNG NHẬP THẤT BẠI (SAI MẬT KHẨU)';
      if (badgeEl) {
        badgeEl.className = 'badge badge-warning';
        badgeEl.textContent = 'CẢNH BÁO AN NINH';
      }
      if (iconWrap) {
        iconWrap.style.background = '#fef3c7';
        iconWrap.style.color = '#b45309';
        iconWrap.innerHTML = '<i data-lucide="alert-triangle"></i>';
      }
      if (threatBanner) {
        threatBanner.style.background = '#fffbeb';
        threatBanner.style.border = '1px solid #fde68a';
        threatBanner.innerHTML = `
          <div style="display:flex;align-items:center;gap:10px;">
            <i data-lucide="alert-circle" style="width:22px;height:22px;color:#b45309;flex-shrink:0;"></i>
            <div>
              <strong style="color:#92400e;font-size:13px;">Nhập sai thông tin xác thực quản trị viên!</strong>
              <div style="font-size:11.5px;color:#b45309;">Hệ thống đang đếm số lần thử. Nếu sai quá 5 lần sẽ tự động khóa IP và tài khoản 15 phút.</div>
            </div>
          </div>
          <span class="badge badge-warning">ĐANG THEO DÕI</span>
        `;
      }
    } else {
      if (titleEl) titleEl.textContent = '✅ ĐĂNG NHẬP QUẢN TRỊ THÀNH CÔNG';
      if (badgeEl) {
        badgeEl.className = 'badge badge-emerald';
        badgeEl.textContent = 'HỢP LỆ & AN TOÀN';
      }
      if (iconWrap) {
        iconWrap.style.background = '#d1fae5';
        iconWrap.style.color = '#047857';
        iconWrap.innerHTML = '<i data-lucide="shield-check"></i>';
      }
      if (threatBanner) {
        threatBanner.style.background = '#ecfdf5';
        threatBanner.style.border = '1px solid #a7f3d0';
        threatBanner.innerHTML = `
          <div style="display:flex;align-items:center;gap:10px;">
            <i data-lucide="check-circle-2" style="width:22px;height:22px;color:#047857;flex-shrink:0;"></i>
            <div>
              <strong style="color:#065f46;font-size:13px;">Xác thực tài khoản và bảo mật hoàn tất</strong>
              <div style="font-size:11.5px;color:#047857;">Phiên làm việc hợp lệ được cấp JWT Token bảo mật.</div>
            </div>
          </div>
          <span class="badge badge-emerald">ĐÃ CẤP QUYỀN</span>
        `;
      }
    }

    const emailEl = document.getElementById('secDetailEmail');
    if (emailEl) emailEl.textContent = log.email || 'Không rõ email';

    const d = new Date(log.created_at);
    const timeStr = `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}:${d.getSeconds().toString().padStart(2, '0')} ngày ${d.getDate().toString().padStart(2, '0')}/${(d.getMonth() + 1).toString().padStart(2, '0')}/${d.getFullYear()}`;
    const timestampEl = document.getElementById('secDetailTimestamp');
    if (timestampEl) timestampEl.textContent = timeStr;

    const relTimeEl = document.getElementById('secDetailRelTime');
    if (relTimeEl) relTimeEl.textContent = 'Thời gian tương đối: ' + formatRelativeTime(log.created_at);

    const ipEl = document.getElementById('secDetailIp');
    if (ipEl) ipEl.textContent = ipDisplay;

    const isLoopback = log.ip_address === '::1' || log.ip_address === '127.0.0.1';
    const ipTypeEl = document.getElementById('secDetailIpType');
    if (ipTypeEl) {
      ipTypeEl.textContent = isLoopback ? 'Localhost (Máy chủ)' : 'Public Internet IP';
      ipTypeEl.className = isLoopback ? 'badge' : 'badge badge-primary';
    }

    const whoisLink = document.getElementById('secDetailWhoisLink');
    if (whoisLink) {
      whoisLink.href = isLoopback ? '#' : `https://ipinfo.io/${log.ip_address}`;
      whoisLink.style.display = isLoopback ? 'none' : 'inline-flex';
    }

    const browserEl = document.getElementById('secDetailBrowser');
    if (browserEl) browserEl.textContent = browserSummary;

    const noteEl = document.getElementById('secDetailNote');
    if (noteEl) {
      if (isDeletedAccount) {
        const detailNoteText = log.note || `Tài khoản ${log.email || 'này'} đã bị Quản Trị Viên xóa vĩnh viễn khỏi hệ thống nhưng có yêu cầu đăng nhập lại.`;
        noteEl.innerHTML = `
          <div style="font-weight:600;color:#881337;">${sanitize(detailNoteText)}</div>
          <div style="margin-top:8px;padding-top:8px;border-top:1px dashed #fecdd3;font-size:12px;color:var(--text-secondary);display:flex;flex-wrap:wrap;gap:12px;">
            <span><strong>IP truy cập:</strong> ${sanitize(ipDisplay)}</span>
            <span><strong>Trình duyệt / Thiết bị:</strong> ${sanitize(browserSummary)}</span>
            <span><strong>Phản hồi hệ thống:</strong> Chặn đăng nhập (403 ACCOUNT_DELETED)</span>
          </div>
        `;
        noteEl.style.borderLeftColor = '#be123c';
      } else if (isBlockedAccount) {
        const detailNoteText = log.note || `Tài khoản ${log.email || 'này'} đang bị Quản Trị Viên khóa nhưng có yêu cầu đăng nhập vào hệ thống.`;
        noteEl.innerHTML = `
          <div style="font-weight:600;color:#991b1b;">${sanitize(detailNoteText)}</div>
          <div style="margin-top:8px;padding-top:8px;border-top:1px dashed #fed7aa;font-size:12px;color:var(--text-secondary);display:flex;flex-wrap:wrap;gap:12px;">
            <span><strong>IP truy cập:</strong> ${sanitize(ipDisplay)}</span>
            <span><strong>Trình duyệt / Thiết bị:</strong> ${sanitize(browserSummary)}</span>
            <span><strong>Phản hồi hệ thống:</strong> Chặn đăng nhập (403 ACCOUNT_BLOCKED)</span>
          </div>
        `;
        noteEl.style.borderLeftColor = '#ea580c';
      } else {
        let noteContent = log.note || 'Không có ghi chú thêm từ máy chủ.';
        if (isFailed && !log.note) {
          noteContent = 'Đăng nhập sai mật khẩu hoặc thông tin xác thực không đúng. Hệ thống đã ghi lại để theo dõi brute-force.';
        }
        noteEl.textContent = noteContent;
        noteEl.style.borderLeftColor = isBlocked ? '#ef4444' : (isFailed ? '#f59e0b' : '#10b981');
      }
    }

    const uaEl = document.getElementById('secDetailUserAgent');
    if (uaEl) uaEl.textContent = ua || '(Trống / Không có User-Agent header)';

    const actionWrap = document.getElementById('secDetailUnlockActionWrap');
    if (actionWrap) {
      const showIpUnlock = !isDeletedAccount && !isBlockedAccount && (isBlocked || (log.note && log.note.includes('khóa')));
      if (showIpUnlock) {
        actionWrap.innerHTML = `
          <button type="button" class="btn btn-outline btn-sm" style="border-color:#dc2626;color:#dc2626;" onclick="AdminCore.unlockSecurityTarget('ip:${sanitize(log.ip_address || '')}')">
            <i data-lucide="unlock"></i> Mở Khóa IP Này Ngay
          </button>
        `;
      } else {
        actionWrap.innerHTML = `
          <button type="button" class="btn btn-outline btn-sm" style="color:var(--text-secondary);" onclick="AdminCore.copySecDetailText('secDetailIp')" title="Sao chép IP để chặn trên Cloudflare WAF">
            <i data-lucide="shield"></i> Sao Chép IP
          </button>
        `;
      }
    }

    modal.style.setProperty('display', 'flex', 'important');
    renderScopedIcons(modal);
  }

  function closeSecurityDetailModal() {
    const modal = document.getElementById('modalSecurityDetail');
    if (modal) {
      modal.style.setProperty('display', 'none', 'important');
    }
  }

  function copySecDetailText(elemId) {
    const el = document.getElementById(elemId);
    if (!el) return;
    const text = el.textContent || el.innerText || '';
    navigator.clipboard.writeText(text.trim()).then(() => {
      showToast('Đã sao chép vào bộ nhớ tạm: ' + text.trim(), 'success');
    }).catch(() => {
      showToast('Không thể tự động sao chép', 'warning');
    });
  }

  function copyCurrentSecLogJson() {
    if (!selectedSecLog) return;
    const jsonStr = JSON.stringify(selectedSecLog, null, 2);
    navigator.clipboard.writeText(jsonStr).then(() => {
      showToast('Đã sao chép toàn bộ dữ liệu log JSON!', 'success');
    }).catch(() => {
      showToast('Không thể sao chép JSON', 'warning');
    });
  }

  function clearOldSecurityLogs() {
    openSecurityCleanupModal();
  }

  window.AdminCore.openSecurityCleanupModal = openSecurityCleanupModal;
  window.AdminCore.closeSecurityCleanupModal = closeSecurityCleanupModal;
  window.AdminCore.executeSecurityCleanup = executeSecurityCleanup;
  window.AdminCore.showSecurityLogDetail = showSecurityLogDetail;
  window.AdminCore.closeSecurityDetailModal = closeSecurityDetailModal;
  window.AdminCore.copySecDetailText = copySecDetailText;
  window.AdminCore.copyCurrentSecLogJson = copyCurrentSecLogJson;
  window.AdminCore.switchSecurityTab = switchSecurityTab;
  window.AdminCore.filterSecurityScope = filterSecurityScope;
  window.AdminCore.filterSecurityFromKpi = filterSecurityFromKpi;
  window.AdminCore.refreshSecurityCenter = refreshSecurityCenter;
  window.AdminCore.loadSecurityRbac = loadSecurityRbac;
  window.AdminCore.filterAdminAuditLogs = filterAdminAuditLogs;
  window.AdminCore.searchAdminAuditLogs = searchAdminAuditLogs;
  window.AdminCore.quickUnblockUserFromSecurity = quickUnblockUserFromSecurity;

  // ─── 10D. REGISTRATION ANTI-SPAM & CLUSTER INSPECTOR ENGINE (ZONE 4) ───
  let cachedRegAbuseData = null;
  let cachedRegAbuseClusters = [];
  let cachedRegAbuseSummary = { openAlerts: 0, ipClusters: 0, deviceClusters: 0, blockedTotal: 0, highRiskCount: 0, topPurpose: '' };
  let cachedRegAbusePolicy = {
    max_accounts_per_ip_24h: 3,
    max_accounts_per_device_24h: 2,
    alert_threshold_ip: 3,
    alert_threshold_device: 2,
    action_mode: 'soft_limit'
  };
  let cachedRegBlockedIps = [];
  let cachedRegBlockedDevices = [];
  let cachedRegWhitelistedIps = [];
  let currentRegAbuseSubview = 'clusters';
  let currentRegAbuseFilter = 'all';
  let currentRegAbuseSearch = '';
  let currentRegAbusePage = 1;
  let regAbusePaginationMeta = { page: 1, limit: 20, total: 0, totalPages: 1 };
  let regAbuseSearchTimer = null;
  let currentInspectedCluster = null;
  let selectedClusterUserIds = new Set();

  function renderSecurityThreatBanner() {
    const livePill = document.getElementById('secLiveDefenseBadge');
    const threatBanner = document.getElementById('secActiveThreatBanner');
    const lockCount = Array.isArray(cachedActiveBruteLocks) ? cachedActiveBruteLocks.length : 0;
    const openAlerts = Number(cachedRegAbuseSummary?.openAlerts || 0);

    if (livePill) {
      if (lockCount > 0 || openAlerts > 0) {
        livePill.classList.add('alert');
        const parts = [];
        if (lockCount > 0) parts.push(`Đang chặn ${lockCount} đối tượng`);
        if (openAlerts > 0) parts.push(`${openAlerts} cảnh báo spam ĐK`);
        livePill.innerHTML = `<span class="sec-live-dot"></span> ${parts.join(' • ')}`;
      } else {
        livePill.classList.remove('alert');
        livePill.innerHTML = `<span class="sec-live-dot"></span> Tường lửa đang hoạt động`;
      }
    }

    if (!threatBanner) return;
    if (lockCount === 0 && openAlerts === 0) {
      threatBanner.style.display = 'none';
      threatBanner.innerHTML = '';
      return;
    }

    const blocks = [];

    if (lockCount > 0) {
      blocks.push(`
        <div class="sec-threat-row">
          <div style="display:flex;align-items:center;gap:10px;min-width:0;">
            <i data-lucide="shield-alert" style="width:22px;height:22px;color:#be123c;flex-shrink:0;"></i>
            <div>
              <strong style="color:#991b1b;font-size:13.5px;">CẢNH BÁO XÂM NHẬP: Phát hiện ${lockCount} đối tượng đang bị tạm khóa Brute-Force</strong>
              <div style="font-size:12px;color:#991b1b;margin-top:2px;">
                ${cachedActiveBruteLocks.map(l => `<span>Mục tiêu: <strong style="color:#7f1d1d;">${sanitize(l.target)}</strong> (Sai ${Number(l.attempts) || 0}/5 lần • Còn ${Number(l.remainingMinutes) || 0} phút)</span>`).join(' | ')}
              </div>
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            ${cachedActiveBruteLocks.map(l => `
              <button type="button" class="btn btn-xs btn-outline" style="border-color:#dc2626;color:#991b1b;background:#fee2e2;" data-target="${sanitize(l.target)}" onclick="AdminCore.unlockSecurityTarget(this.dataset.target)">
                <i data-lucide="unlock"></i> Mở Khóa ${sanitize(l.target)}
              </button>
            `).join('')}
          </div>
        </div>
      `);
    }

    if (openAlerts > 0) {
      const highCnt = Number(cachedRegAbuseSummary?.highRiskCount || 0);
      const topPurpose = cachedRegAbuseSummary?.topPurpose ? ` • Nghi ngờ chính: ${sanitize(cachedRegAbuseSummary.topPurpose)}` : '';
      const detailLine = highCnt > 0
        ? `Có <strong>${highCnt}</strong> cụm nguy cơ cao cần kiểm tra${topPurpose}.`
        : `Phát hiện các IP / Thiết bị tạo nhiều tài khoản vượt ngưỡng an toàn${topPurpose}.`;

      blocks.push(`
        <div class="sec-threat-row">
          <div style="display:flex;align-items:center;gap:10px;min-width:0;">
            <i data-lucide="user-x" style="width:22px;height:22px;color:#be123c;flex-shrink:0;"></i>
            <div>
              <strong style="color:#991b1b;font-size:13.5px;">CẢNH BÁO SPAM ĐĂNG KÝ: ${VN_NUMBER_FMT.format(openAlerts)} cụm tài khoản đáng ngờ chưa xử lý</strong>
              <div style="font-size:12px;color:#991b1b;margin-top:2px;">${detailLine}</div>
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="sec-threat-cta-btn" onclick="AdminCore.switchSecurityTab('reg-abuse')">
              <span>Xem cụm spam ngay</span>
              <i data-lucide="arrow-right"></i>
            </button>
          </div>
        </div>
      `);
    }

    threatBanner.style.display = 'block';
    threatBanner.innerHTML = `<div class="sec-threat-stack">${blocks.join('<div class="sec-threat-divider"></div>')}</div>`;
    renderScopedIcons(threatBanner);
  }

  function getRegPurposeMeta(purposeText) {
    const t = String(purposeText || '').toLowerCase();
    if (t.includes('wifi') || t.includes('quán net') || t.includes('chung') || t.includes('gia đình') || t.includes('văn phòng') || t.includes('hợp lệ')) {
      return { tone: 'emerald', icon: 'wifi' };
    }
    if (t.includes('xu') || t.includes('điểm danh') || t.includes('cày') || t.includes('farm') || t.includes('thưởng') || t.includes('nhiệm vụ')) {
      return { tone: 'amber', icon: 'coins' };
    }
    if (t.includes('bot') || t.includes('dồn dập') || t.includes('spam') || t.includes('seeding') || t.includes('bình luận') || t.includes('clone') || t.includes('tấn công')) {
      return { tone: 'rose', icon: 'flame' };
    }
    return { tone: 'slate', icon: 'alert-circle' };
  }

  function getRegRiskMeta(scoreRaw, levelRaw) {
    const score = Math.max(0, Math.min(100, Math.round(Number(scoreRaw) || 0)));
    const lvl = String(levelRaw || '').toLowerCase();
    if (lvl === 'critical' || score >= 85) return { key: 'critical', label: 'KHẨN CẤP', score };
    if (lvl === 'high' || score >= 65) return { key: 'high', label: 'NGUY CƠ CAO', score };
    if (lvl === 'medium' || score >= 35) return { key: 'medium', label: 'TRUNG BÌNH', score };
    return { key: 'low', label: 'THẤP', score };
  }

  function shortRegDeviceHash(hash) {
    const s = String(hash || '').trim();
    if (!s) return 'Không rõ thiết bị';
    if (s.length <= 16) return s;
    return s.slice(0, 12) + '…' + s.slice(-4);
  }

  function formatRegDateTime(dateStr) {
    if (!dateStr) return '—';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return '—';
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  }

  function isIpInBlockedList(ip) {
    if (!ip) return false;
    return (cachedRegBlockedIps || []).some(item => String(item.ip || item) === String(ip));
  }

  function isIpInWhitelist(ip) {
    if (!ip) return false;
    return (cachedRegWhitelistedIps || []).some(item => String(item.ip || item) === String(ip));
  }

  function isDeviceInBlockedList(deviceId, deviceFp) {
    const candidates = [deviceId, deviceFp].filter(Boolean).map(String);
    if (!candidates.length) return false;
    return (cachedRegBlockedDevices || []).some(item => {
      const h = String(item.device_hash || item.deviceHash || item.hash || item || '');
      return candidates.includes(h);
    });
  }

  function normalizeRegAbuseOverviewPayload(json) {
    const root = (json && typeof json === 'object' && json.data && typeof json.data === 'object' && !Array.isArray(json.data))
      ? json.data
      : (json || {});

    const clusters = Array.isArray(root.clusters)
      ? root.clusters
      : (Array.isArray(root.alerts) ? root.alerts : (Array.isArray(root.items) ? root.items : []));

    const policyObj = root.policy || root.config || {};
    const blockedIps = Array.isArray(root.blocked_ips)
      ? root.blocked_ips
      : (Array.isArray(root.blockedIps) ? root.blockedIps : (Array.isArray(root.lists?.blocked_ips) ? root.lists.blocked_ips : []));
    const blockedDevices = Array.isArray(root.blocked_devices)
      ? root.blocked_devices
      : (Array.isArray(root.blockedDevices) ? root.blockedDevices : (Array.isArray(root.lists?.blocked_devices) ? root.lists.blocked_devices : []));
    const whitelistedIps = Array.isArray(root.whitelisted_ips)
      ? root.whitelisted_ips
      : (Array.isArray(root.whitelistedIps) ? root.whitelistedIps : (Array.isArray(root.lists?.whitelisted_ips) ? root.lists.whitelisted_ips : []));

    const s = root.summary || root.stats || root.kpis || {};
    const openAlerts = Number(
      s.open_alerts ?? s.openAlerts ?? s.open ?? s.pending_alerts ??
      clusters.filter(c => (c.status || 'open') === 'open').length
    ) || 0;
    const ipClusters = Number(
      s.ip_clusters ?? s.ipClusters ?? s.multi_ip_count ?? s.suspicious_ips ??
      clusters.filter(c => c.cluster_type === 'ip').length
    ) || 0;
    const deviceClusters = Number(
      s.device_clusters ?? s.deviceClusters ?? s.multi_device_count ?? s.suspicious_devices ??
      clusters.filter(c => c.cluster_type === 'device').length
    ) || 0;
    const blockedTotal = Number(
      s.blocked_total ?? s.blockedTotal ?? s.blocked_count ?? (blockedIps.length + blockedDevices.length)
    ) || 0;
    const highRiskCount = Number(
      s.critical_high_alerts ?? s.high_risk ?? s.highRisk ?? s.high_risk_alerts ??
      clusters.filter(c => (c.status || 'open') === 'open' && (c.risk_level === 'high' || c.risk_level === 'critical' || Number(c.risk_score || 0) >= 65)).length
    ) || 0;

    const topOpen = clusters.find(c => (c.status || 'open') === 'open');
    const topPurpose = s.top_purpose || (topOpen && (topOpen.primary_purpose || (Array.isArray(topOpen.suspected_purposes) ? topOpen.suspected_purposes[0] : ''))) || '';

    const pag = root.pagination || {};
    const total = Number(pag.total ?? root.total ?? clusters.length) || clusters.length;
    const limit = Number(pag.limit ?? root.limit ?? 20) || 20;
    const page = Number(pag.page ?? root.page ?? currentRegAbusePage ?? 1) || 1;
    const totalPages = Math.max(1, Number(pag.totalPages ?? root.totalPages ?? pag.total_pages ?? root.total_pages ?? Math.ceil(total / limit)) || 1);

    return {
      clusters,
      policy: {
        max_accounts_per_ip_24h: Number(policyObj.max_accounts_per_ip_24h ?? 3) || 3,
        max_accounts_per_device_24h: Number(policyObj.max_accounts_per_device_24h ?? 2) || 2,
        alert_threshold_ip: Number(policyObj.alert_threshold_ip ?? 3) || 3,
        alert_threshold_device: Number(policyObj.alert_threshold_device ?? 2) || 2,
        action_mode: ['alert_only', 'soft_limit', 'strict_block'].includes(policyObj.action_mode) ? policyObj.action_mode : 'soft_limit'
      },
      blockedIps,
      blockedDevices,
      whitelistedIps,
      summary: { openAlerts, ipClusters, deviceClusters, blockedTotal, highRiskCount, topPurpose },
      pagination: { page, limit, total, totalPages }
    };
  }

  async function loadRegAbuseOverview(force = false) {
    const tbody = document.getElementById('regAbuseTableBody');
    if (tbody && (!cachedRegAbuseData || force)) {
      tbody.innerHTML = renderTableSkeleton(6, 5);
    }

    const token = getAdminToken();
    const qs = new URLSearchParams();
    if (currentRegAbuseFilter === 'open') qs.set('status', 'open');
    else if (currentRegAbuseFilter === 'high') qs.set('risk', 'high_plus');
    else if (currentRegAbuseFilter === 'device') qs.set('type', 'device');
    else if (currentRegAbuseFilter === 'ip') qs.set('type', 'ip');
    if (currentRegAbuseSearch) qs.set('search', currentRegAbuseSearch);
    qs.set('page', String(currentRegAbusePage || 1));
    qs.set('limit', '20');
    if (force) qs.set('force', 'true');

    try {
      const res = await fetch(`/api/admin/security/reg-abuse?${qs.toString()}`, {
        headers: token ? { 'Authorization': 'Bearer ' + token } : {},
        credentials: 'same-origin',
        signal: getPageSignal()
      });
      if (!res.ok) throw new Error('Không thể tải dữ liệu chống spam đăng ký');
      const json = await res.json();
      if (json && json.success === false) throw new Error(json.message || 'Lỗi tải dữ liệu chống spam đăng ký');

      const parsed = normalizeRegAbuseOverviewPayload(json);
      cachedRegAbuseData = parsed;
      cachedRegAbuseClusters = parsed.clusters;
      cachedRegAbuseSummary = parsed.summary;
      cachedRegAbusePolicy = parsed.policy;
      cachedRegBlockedIps = parsed.blockedIps;
      cachedRegBlockedDevices = parsed.blockedDevices;
      cachedRegWhitelistedIps = parsed.whitelistedIps;
      regAbusePaginationMeta = parsed.pagination;

      renderRegAbuseOverview();
      renderSecurityThreatBanner();
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      console.error('[RegAntiSpam Error]:', err);
      if (tbody) {
        tbody.innerHTML = `
          <tr>
            <td colspan="6" class="sec-empty-box" style="color:var(--rose);">
              <i data-lucide="alert-triangle" style="width:22px;height:22px;margin-bottom:6px;"></i>
              <div>Không thể tải dữ liệu chống spam đăng ký: ${sanitize(err.message)}</div>
            </td>
          </tr>
        `;
        renderScopedIcons(tbody);
      }
    }
  }

  function renderRegAbuseOverview() {
    const s = cachedRegAbuseSummary || {};
    const setTxt = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.textContent = VN_NUMBER_FMT.format(Number(v) || 0);
    };

    setTxt('regAbuseOpenCount', s.openAlerts);
    setTxt('regAbuseIpCount', s.ipClusters);
    setTxt('regAbuseDeviceCount', s.deviceClusters);
    setTxt('regAbuseBlockedCount', s.blockedTotal);

    const tabBadge = document.getElementById('secTabBadgeRegAbuse');
    if (tabBadge) {
      tabBadge.textContent = VN_NUMBER_FMT.format(s.openAlerts > 0 ? s.openAlerts : (cachedRegAbuseClusters.length || 0));
    }

    setTxt('regSubCountClusters', regAbusePaginationMeta.total || cachedRegAbuseClusters.length);
    setTxt('regSubCountBlocked', (cachedRegBlockedIps.length || 0) + (cachedRegBlockedDevices.length || 0));
    setTxt('regSubCountWhitelist', cachedRegWhitelistedIps.length || 0);

    // Hydrate Policy Settings Inputs
    const p = cachedRegAbusePolicy || {};
    const setVal = (id, val) => { const el = document.getElementById(id); if (el && val !== undefined) el.value = val; };
    setVal('regPolicyMaxIp24h', p.max_accounts_per_ip_24h);
    setVal('regPolicyMaxDevice24h', p.max_accounts_per_device_24h);
    setVal('regPolicyAlertIp', p.alert_threshold_ip);
    setVal('regPolicyAlertDevice', p.alert_threshold_device);
    setVal('regPolicyActionMode', p.action_mode);
    renderRegPolicyModeBadge(p.action_mode);

    renderRegAbuseClustersTable();
    renderRegBlockedLists();
    renderRegWhitelist();
  }

  function renderRegPolicyModeBadge(mode) {
    const el = document.getElementById('regPolicyModeBadge');
    if (!el) return;
    const m = String(mode || 'soft_limit');
    el.classList.remove('soft', 'strict', 'alert');
    if (m === 'strict_block') {
      el.classList.add('strict');
      el.innerHTML = '<i data-lucide="shield-ban"></i><span>Chặn nghiêm ngặt</span>';
    } else if (m === 'alert_only') {
      el.classList.add('alert');
      el.innerHTML = '<i data-lucide="eye"></i><span>Chỉ cảnh báo</span>';
    } else {
      el.classList.add('soft');
      el.innerHTML = '<i data-lucide="shield-check"></i><span>Giới hạn mềm 24h</span>';
    }
    renderScopedIcons(el);
  }

  function renderRegAbuseClustersTable() {
    const tbody = document.getElementById('regAbuseTableBody');
    if (!tbody) return;

    let list = Array.isArray(cachedRegAbuseClusters) ? cachedRegAbuseClusters.slice() : [];

    // Idempotent client filter so instant UX works seamlessly with both live API and static fixtures
    if (currentRegAbuseFilter === 'open') {
      list = list.filter(c => (c.status || 'open') === 'open');
    } else if (currentRegAbuseFilter === 'high') {
      list = list.filter(c => {
        const lvl = String(c.risk_level || '').toLowerCase();
        return lvl === 'high' || lvl === 'critical' || Number(c.risk_score || 0) >= 65;
      });
    } else if (currentRegAbuseFilter === 'device') {
      list = list.filter(c => String(c.cluster_type || '').toLowerCase() === 'device');
    } else if (currentRegAbuseFilter === 'ip') {
      list = list.filter(c => String(c.cluster_type || '').toLowerCase() === 'ip');
    }

    if (currentRegAbuseSearch) {
      const q = currentRegAbuseSearch.toLowerCase();
      list = list.filter(c => {
        const hay = [
          c.ip, c.cluster_key, c.device_id, c.device_fp, c.device_label,
          c.primary_purpose,
          ...(Array.isArray(c.suspected_purposes) ? c.suspected_purposes : []),
          ...(Array.isArray(c.accounts) ? c.accounts.map(a => `${a.email || ''} ${a.name || ''}`) : [])
        ].filter(Boolean).join(' ').toLowerCase();
        return hay.includes(q);
      });
    }

    renderRegAbusePagination(list.length);

    if (!list.length) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6" class="sec-empty-box">
            <i data-lucide="shield-check" style="width:28px;height:28px;color:var(--emerald);margin-bottom:6px;"></i>
            <div>Không có cụm đăng ký đáng ngờ nào khớp với bộ lọc hiện tại.</div>
          </td>
        </tr>
      `;
      renderScopedIcons(tbody);
      return;
    }

    tbody.innerHTML = list.map((c, idx) => {
      const alertId = String(c._id || c.id || '');
      const clusterType = String(c.cluster_type || (c.device_id && !c.ip ? 'device' : 'ip')).toLowerCase();
      const isDevice = clusterType === 'device';
      const rawClusterKey = String(c.cluster_key || '').replace(/^(?:ip|device):/i, '');
      const primaryKey = isDevice ? (c.device_id || c.device_fp || rawClusterKey) : (c.ip || rawClusterKey);
      const displayCode = isDevice ? shortRegDeviceHash(primaryKey) : (primaryKey || 'Không rõ IP');
      const deviceLabel = c.device_label || (Array.isArray(c.accounts) && c.accounts[0]?.device_label) || '';
      const subLine = isDevice
        ? [deviceLabel || 'Thiết bị trình duyệt', c.ip ? `IP: ${c.ip}` : ''].filter(Boolean).join(' • ')
        : [deviceLabel, c.device_id ? `Device: ${shortRegDeviceHash(c.device_id)}` : ''].filter(Boolean).join(' • ') || 'Nhiều tài khoản cùng IP';

      const ipBlocked = !isDevice && (c.is_ip_blocked || isIpInBlockedList(c.ip));
      const devBlocked = isDevice && (c.is_device_blocked || isDeviceInBlockedList(c.device_id, c.device_fp));
      const isBlocked = ipBlocked || devBlocked;
      const isWhitelisted = !isDevice && (c.is_ip_whitelisted || isIpInWhitelist(c.ip));

      const accountCount = Number(c.account_count ?? (Array.isArray(c.accounts) ? c.accounts.length : 0)) || 0;
      const accounts24h = Number(c.accounts_24h ?? 0) || 0;
      const blockedAttempts = Number(c.blocked_attempts ?? 0) || 0;

      const purposes = Array.isArray(c.suspected_purposes) && c.suspected_purposes.length
        ? c.suspected_purposes.slice(0, 2)
        : (c.primary_purpose ? [c.primary_purpose] : ['Cần kiểm tra thủ công']);

      const risk = getRegRiskMeta(c.risk_score, c.risk_level);
      const statusKey = String(c.status || 'open').toLowerCase();
      const statusLabel = statusKey === 'resolved' ? 'Đã xử lý' : (statusKey === 'dismissed' ? 'Đã bỏ qua' : 'Chưa xử lý');
      const lastTime = formatRelativeTime(c.last_triggered_at || c.updated_at || c.created_at);

      return `
        <tr style="cursor:pointer;${statusKey === 'open' && (risk.key === 'critical' || risk.key === 'high') ? 'background:rgba(225,29,72,0.035);' : ''}" data-alert-id="${sanitize(alertId)}" data-cluster-type="${sanitize(clusterType)}" data-cluster-key="${sanitize(primaryKey)}" onclick="AdminCore.openRegAbuseInspector({ alertId: this.dataset.alertId, type: this.dataset.clusterType, key: this.dataset.clusterKey })">
          <td>
            <div class="reg-source-cell">
              <div class="reg-source-top">
                <span class="reg-type-tag ${isDevice ? 'device' : 'ip'}">
                  <i data-lucide="${isDevice ? 'smartphone' : 'network'}"></i>
                  ${isDevice ? 'Thiết bị' : 'IP'}
                </span>
                <code class="sec-ip-code" title="${sanitize(primaryKey)}">${sanitize(displayCode)}</code>
                ${isBlocked ? '<span class="reg-flag-pill blocked">Đang chặn</span>' : ''}
                ${isWhitelisted ? '<span class="reg-flag-pill whitelisted">Whitelist</span>' : ''}
              </div>
              <div class="reg-source-sub" title="${sanitize(subLine)}">${sanitize(subLine)}</div>
            </div>
          </td>
          <td>
            <div class="reg-count-main">${VN_NUMBER_FMT.format(accountCount)} TK</div>
            <div class="reg-count-sub ${accounts24h >= 2 ? 'hot' : ''}">+${VN_NUMBER_FMT.format(accounts24h)} / 24h</div>
            ${blockedAttempts > 0 ? `<div style="font-size:10.5px;color:#be123c;font-weight:700;margin-top:3px;">Đã chặn ${VN_NUMBER_FMT.format(blockedAttempts)} lượt</div>` : ''}
          </td>
          <td>
            <div class="reg-purpose-stack">
              ${purposes.map(p => {
                const pm = getRegPurposeMeta(p);
                return `<span class="reg-purpose-pill ${pm.tone}"><i data-lucide="${pm.icon}"></i><span>${sanitize(p)}</span></span>`;
              }).join('')}
            </div>
          </td>
          <td>
            <div class="reg-risk-cell">
              <div class="reg-risk-head">
                <span class="reg-risk-num ${risk.key}">${risk.score}/100</span>
                <span class="reg-risk-lvl ${risk.key}">${risk.label}</span>
              </div>
              <div class="reg-risk-track">
                <div class="reg-risk-fill ${risk.key}" style="width:${risk.score}%;"></div>
              </div>
            </div>
          </td>
          <td>
            <span class="reg-status-pill ${statusKey === 'resolved' ? 'resolved' : (statusKey === 'dismissed' ? 'dismissed' : 'open')}">
              <span class="sec-state-dot" style="background:${statusKey === 'resolved' ? '#059669' : (statusKey === 'dismissed' ? '#78716c' : '#dc2626')};"></span>
              ${statusLabel}
            </span>
            <div class="reg-status-time">${sanitize(lastTime)}</div>
          </td>
          <td style="text-align:right;white-space:nowrap;" onclick="event.stopPropagation()">
            <div class="reg-row-actions">
              <button type="button" class="btn btn-xs btn-outline" style="color:#0369a1;border-color:#bae6fd;background:#f0f9ff;padding:4px 9px;" data-alert-id="${sanitize(alertId)}" data-cluster-type="${sanitize(clusterType)}" data-cluster-key="${sanitize(primaryKey)}" onclick="AdminCore.openRegAbuseInspector({ alertId: this.dataset.alertId, type: this.dataset.clusterType, key: this.dataset.clusterKey })" title="Mở phân tích chi tiết cụm tài khoản">
                <i data-lucide="search"></i> Kiểm tra
              </button>
              ${isDevice ? `
                <button type="button" class="btn btn-xs btn-outline" style="${isBlocked ? 'border-color:#059669;color:#047857;background:#ecfdf5;' : 'border-color:#fca5a5;color:#be123c;background:#fff1f2;'}padding:4px 8px;" data-device="${sanitize(primaryKey)}" data-label="${sanitize(deviceLabel)}" data-unblock="${isBlocked ? '1' : '0'}" onclick="AdminCore.toggleRegBlockDevice(this.dataset.device, this.dataset.label, this.dataset.unblock === '1')" title="${isBlocked ? 'Gỡ chặn thiết bị này' : 'Chặn thiết bị này'}">
                  <i data-lucide="${isBlocked ? 'unlock' : 'shield-ban'}"></i> ${isBlocked ? 'Gỡ' : 'Chặn'}
                </button>
              ` : `
                <button type="button" class="btn btn-xs btn-outline" style="${isBlocked ? 'border-color:#059669;color:#047857;background:#ecfdf5;' : 'border-color:#fca5a5;color:#be123c;background:#fff1f2;'}padding:4px 8px;" data-ip="${sanitize(primaryKey)}" data-unblock="${isBlocked ? '1' : '0'}" onclick="AdminCore.toggleRegBlockIp(this.dataset.ip, this.dataset.unblock === '1')" title="${isBlocked ? 'Gỡ chặn IP này' : 'Chặn IP này'}">
                  <i data-lucide="${isBlocked ? 'unlock' : 'shield-ban'}"></i> ${isBlocked ? 'Gỡ' : 'Chặn'}
                </button>
              `}
            </div>
          </td>
        </tr>
      `;
    }).join('');

    renderScopedIcons(tbody);
  }

  function renderRegAbusePagination(visibleCount) {
    const bar = document.getElementById('regAbusePaginationBar');
    const info = document.getElementById('regAbusePaginationInfo');
    const ctrls = document.getElementById('regAbusePaginationControls');
    if (!bar || !info || !ctrls) return;

    const total = Math.max(visibleCount, Number(regAbusePaginationMeta.total) || visibleCount);
    const totalPages = Math.max(1, Number(regAbusePaginationMeta.totalPages) || 1);
    const page = Math.max(1, Number(regAbusePaginationMeta.page) || currentRegAbusePage || 1);

    if (visibleCount === 0 && totalPages <= 1) {
      bar.style.display = 'none';
      return;
    }

    bar.style.display = 'flex';
    info.innerHTML = `
      <span>Hiển thị <strong>${VN_NUMBER_FMT.format(visibleCount)}</strong> / <strong>${VN_NUMBER_FMT.format(total)}</strong> cụm đáng ngờ</span>
      <span class="pagination-badge-pill">Trang <b>${page}</b> / <b>${totalPages}</b></span>
    `;

    if (totalPages <= 1) {
      ctrls.innerHTML = `<button type="button" class="btn btn-xs btn-primary" disabled style="padding:4px 10px;font-weight:700;">1</button>`;
      return;
    }

    ctrls.innerHTML = `
      <button type="button" class="btn btn-xs btn-outline" ${page <= 1 ? 'disabled' : ''} onclick="AdminCore.changeRegAbusePage(${page - 1})">Trước</button>
      <span style="font-size:12px;font-weight:700;padding:0 6px;color:var(--text-secondary);">${page} / ${totalPages}</span>
      <button type="button" class="btn btn-xs btn-outline" ${page >= totalPages ? 'disabled' : ''} onclick="AdminCore.changeRegAbusePage(${page + 1})">Sau</button>
    `;
  }

  function renderRegBlockedLists() {
    const ipListEl = document.getElementById('regBlockedIpsList');
    const devListEl = document.getElementById('regBlockedDevicesList');
    const ipBadge = document.getElementById('regBlockedIpCountBadge');
    const devBadge = document.getElementById('regBlockedDeviceCountBadge');

    if (ipBadge) ipBadge.textContent = VN_NUMBER_FMT.format(cachedRegBlockedIps.length || 0);
    if (devBadge) devBadge.textContent = VN_NUMBER_FMT.format(cachedRegBlockedDevices.length || 0);

    if (ipListEl) {
      if (!cachedRegBlockedIps.length) {
        ipListEl.innerHTML = `
          <div class="sec-empty-box">
            <i data-lucide="shield-check" style="width:24px;height:24px;color:var(--emerald);margin-bottom:6px;"></i>
            <div>Chưa có địa chỉ IP nào bị chặn đăng ký.</div>
          </div>
        `;
      } else {
        ipListEl.innerHTML = cachedRegBlockedIps.map(item => {
          const ip = typeof item === 'string' ? item : (item.ip || '');
          const reason = (typeof item === 'object' && item.reason) ? item.reason : 'Chặn spam đăng ký';
          const by = (typeof item === 'object' && item.blocked_by) ? item.blocked_by : 'Admin';
          const at = (typeof item === 'object' && item.blocked_at) ? formatRegDateTime(item.blocked_at) : '—';
          return `
            <div class="reg-entity-item">
              <div class="reg-entity-main">
                <div class="reg-entity-top">
                  <code class="sec-ip-code">${sanitize(ip)}</code>
                  <span class="reg-flag-pill blocked">Đã chặn</span>
                </div>
                <div class="reg-entity-note">${sanitize(reason)}</div>
                <div class="reg-entity-meta">Bởi: <strong>${sanitize(by)}</strong> • ${sanitize(at)}</div>
              </div>
              <button type="button" class="btn btn-xs btn-outline" style="border-color:#059669;color:#047857;background:#ecfdf5;flex-shrink:0;" data-ip="${sanitize(ip)}" onclick="AdminCore.toggleRegBlockIp(this.dataset.ip, true)">
                <i data-lucide="unlock"></i> Gỡ chặn
              </button>
            </div>
          `;
        }).join('');
      }
      renderScopedIcons(ipListEl);
    }

    if (devListEl) {
      if (!cachedRegBlockedDevices.length) {
        devListEl.innerHTML = `
          <div class="sec-empty-box">
            <i data-lucide="smartphone" style="width:24px;height:24px;color:var(--emerald);margin-bottom:6px;"></i>
            <div>Chưa có thiết bị nào bị chặn đăng ký.</div>
          </div>
        `;
      } else {
        devListEl.innerHTML = cachedRegBlockedDevices.map(item => {
          const hash = typeof item === 'string' ? item : (item.device_hash || item.deviceHash || '');
          const label = (typeof item === 'object' && item.label) ? item.label : 'Thiết bị trình duyệt';
          const reason = (typeof item === 'object' && item.reason) ? item.reason : 'Chặn spam đa tài khoản';
          const by = (typeof item === 'object' && item.blocked_by) ? item.blocked_by : 'Admin';
          const at = (typeof item === 'object' && item.blocked_at) ? formatRegDateTime(item.blocked_at) : '—';
          return `
            <div class="reg-entity-item">
              <div class="reg-entity-main">
                <div class="reg-entity-top">
                  <code class="sec-ip-code" title="${sanitize(hash)}">${sanitize(shortRegDeviceHash(hash))}</code>
                  <span class="reg-type-tag device">${sanitize(label)}</span>
                </div>
                <div class="reg-entity-note">${sanitize(reason)}</div>
                <div class="reg-entity-meta">Bởi: <strong>${sanitize(by)}</strong> • ${sanitize(at)}</div>
              </div>
              <button type="button" class="btn btn-xs btn-outline" style="border-color:#059669;color:#047857;background:#ecfdf5;flex-shrink:0;" data-device="${sanitize(hash)}" data-label="${sanitize(label)}" onclick="AdminCore.toggleRegBlockDevice(this.dataset.device, this.dataset.label, true)">
                <i data-lucide="unlock"></i> Gỡ chặn
              </button>
            </div>
          `;
        }).join('');
      }
      renderScopedIcons(devListEl);
    }
  }

  function renderRegWhitelist() {
    const el = document.getElementById('regWhitelistIpsList');
    if (!el) return;

    if (!cachedRegWhitelistedIps.length) {
      el.innerHTML = `
        <div class="sec-empty-box">
          <i data-lucide="wifi" style="width:24px;height:24px;color:#0284c7;margin-bottom:6px;"></i>
          <div>Chưa có IP tin cậy (Whitelist) nào. Thêm IP WiFi văn phòng, quán net hoặc trường học để bỏ qua giới hạn IP.</div>
        </div>
      `;
      renderScopedIcons(el);
      return;
    }

    el.innerHTML = cachedRegWhitelistedIps.map(item => {
      const ip = typeof item === 'string' ? item : (item.ip || '');
      const note = (typeof item === 'object' && item.note) ? item.note : 'IP WiFi dùng chung tin cậy';
      const by = (typeof item === 'object' && item.added_by) ? item.added_by : 'Admin';
      const at = (typeof item === 'object' && item.added_at) ? formatRegDateTime(item.added_at) : '—';
      return `
        <div class="reg-entity-item">
          <div class="reg-entity-main">
            <div class="reg-entity-top">
              <code class="sec-ip-code">${sanitize(ip)}</code>
              <span class="reg-flag-pill whitelisted">Tin cậy (Whitelist)</span>
            </div>
            <div class="reg-entity-note">${sanitize(note)}</div>
            <div class="reg-entity-meta">Thêm bởi: <strong>${sanitize(by)}</strong> • ${sanitize(at)}</div>
          </div>
          <button type="button" class="btn btn-xs btn-outline" style="border-color:#fca5a5;color:#be123c;background:#fff1f2;flex-shrink:0;" data-ip="${sanitize(ip)}" onclick="AdminCore.toggleRegWhitelistIp(this.dataset.ip, true)">
            <i data-lucide="trash-2"></i> Gỡ
          </button>
        </div>
      `;
    }).join('');
    renderScopedIcons(el);
  }

  function switchRegAbuseSubview(view, btn) {
    const valid = ['clusters', 'blocked', 'whitelist'];
    const target = valid.includes(view) ? view : 'clusters';
    currentRegAbuseSubview = target;

    document.querySelectorAll('.reg-subview-btn').forEach(b => {
      const match = b.getAttribute('data-reg-subview') === target;
      b.classList.toggle('active', match);
      b.setAttribute('aria-selected', match ? 'true' : 'false');
    });
    if (btn) {
      btn.classList.add('active');
      btn.setAttribute('aria-selected', 'true');
    }

    const panes = {
      clusters: document.getElementById('regSubviewClusters'),
      blocked: document.getElementById('regSubviewBlocked'),
      whitelist: document.getElementById('regSubviewWhitelist')
    };
    Object.keys(panes).forEach(k => {
      if (panes[k]) panes[k].classList.toggle('active', k === target);
    });

    if (target === 'blocked') {
      document.querySelectorAll('[data-reg-kpi]').forEach(c => {
        c.classList.toggle('is-active', c.getAttribute('data-reg-kpi') === 'blocked');
      });
    }

    if (panes[target]) renderScopedIcons(panes[target]);
  }

  function toggleRegPolicyBody() {
    const card = document.querySelector('.reg-policy-card');
    const btn = document.getElementById('btnToggleRegPolicy');
    if (!card) return;
    const isCollapsed = card.classList.toggle('is-collapsed');
    if (btn) {
      btn.setAttribute('aria-expanded', String(!isCollapsed));
      btn.innerHTML = isCollapsed
        ? '<i data-lucide="chevron-down"></i><span>Mở rộng</span>'
        : '<i data-lucide="chevron-up"></i><span>Thu gọn</span>';
      renderScopedIcons(btn);
    }
  }

  function filterRegAbuse(filter, btn) {
    currentRegAbuseFilter = filter || 'all';
    currentRegAbusePage = 1;
    document.querySelectorAll('.reg-filter-btn').forEach(b => {
      b.classList.toggle('active', b.getAttribute('data-reg-filter') === currentRegAbuseFilter);
    });
    document.querySelectorAll('[data-reg-kpi]').forEach(c => {
      c.classList.toggle('is-active', c.getAttribute('data-reg-kpi') === currentRegAbuseFilter);
    });
    if (btn) btn.classList.add('active');
    loadRegAbuseOverview(false);
  }

  function filterRegAbuseFromKpi(kpiKey) {
    switchRegAbuseSubview('clusters');
    filterRegAbuse(kpiKey);
  }

  function searchRegAbuse(query) {
    clearTimeout(regAbuseSearchTimer);
    regAbuseSearchTimer = setTimeout(() => {
      currentRegAbuseSearch = String(query || '').trim();
      currentRegAbusePage = 1;
      loadRegAbuseOverview(false);
    }, 220);
  }

  function changeRegAbusePage(page) {
    currentRegAbusePage = Math.max(1, Number(page) || 1);
    loadRegAbuseOverview(false);
  }

  async function saveRegAbusePolicy() {
    const maxIp = parseInt(document.getElementById('regPolicyMaxIp24h')?.value, 10);
    const maxDev = parseInt(document.getElementById('regPolicyMaxDevice24h')?.value, 10);
    const alertIp = parseInt(document.getElementById('regPolicyAlertIp')?.value, 10);
    const alertDev = parseInt(document.getElementById('regPolicyAlertDevice')?.value, 10);
    const mode = document.getElementById('regPolicyActionMode')?.value || 'soft_limit';

    if ([maxIp, maxDev, alertIp, alertDev].some(v => isNaN(v) || v < 1 || v > 100)) {
      showToast('Các ngưỡng số lượng phải nằm trong khoảng 1 đến 100.', 'warning');
      return;
    }

    const btn = document.getElementById('btnSaveRegAbusePolicy');
    const origHtml = btn ? btn.innerHTML : '';
    const token = getAdminToken();
    try {
      if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i data-lucide="loader-2" class="spin"></i><span>Đang lưu...</span>';
        renderScopedIcons(btn);
      }

      const res = await fetch('/api/admin/security/reg-abuse/policy', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': 'Bearer ' + token } : {})
        },
        credentials: 'same-origin',
        body: JSON.stringify({
          max_accounts_per_ip_24h: maxIp,
          max_accounts_per_device_24h: maxDev,
          alert_threshold_ip: alertIp,
          alert_threshold_device: alertDev,
          action_mode: mode
        })
      });
      const data = await res.json();
      if (!res.ok || data.success === false) {
        throw new Error(data.message || 'Không thể lưu chính sách chống spam');
      }

      cachedRegAbusePolicy = {
        max_accounts_per_ip_24h: maxIp,
        max_accounts_per_device_24h: maxDev,
        alert_threshold_ip: alertIp,
        alert_threshold_device: alertDev,
        action_mode: mode
      };
      renderRegPolicyModeBadge(mode);
      showToast(data.message || 'Đã cập nhật chính sách chống spam đăng ký!', 'success');
    } catch (err) {
      showToast(err.message || 'Lỗi khi lưu chính sách.', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml || '<i data-lucide="save"></i><span>Lưu chính sách</span>';
        renderScopedIcons(btn);
      }
    }
  }

  async function quickManualBlockIp() {
    const ipInput = document.getElementById('regQuickBlockIpInput');
    const reasonInput = document.getElementById('regQuickBlockReasonInput');
    const ip = String(ipInput?.value || '').trim();
    const reason = String(reasonInput?.value || '').trim() || 'Chặn thủ công từ Trung Tâm An Ninh';
    if (!ip) {
      showToast('Vui lòng nhập địa chỉ IP cần chặn.', 'warning');
      if (ipInput) ipInput.focus();
      return;
    }
    const done = await toggleRegBlockIp(ip, false, reason, true);
    if (done) {
      if (ipInput) ipInput.value = '';
      if (reasonInput) reasonInput.value = '';
    }
  }

  async function quickManualWhitelistIp() {
    const ipInput = document.getElementById('regWhitelistIpInput');
    const noteInput = document.getElementById('regWhitelistNoteInput');
    const ip = String(ipInput?.value || '').trim();
    const note = String(noteInput?.value || '').trim() || 'IP WiFi dùng chung tin cậy';
    if (!ip) {
      showToast('Vui lòng nhập địa chỉ IP cần thêm vào Whitelist.', 'warning');
      if (ipInput) ipInput.focus();
      return;
    }
    const done = await toggleRegWhitelistIp(ip, false, note, true);
    if (done) {
      if (ipInput) ipInput.value = '';
      if (noteInput) noteInput.value = '';
    }
  }

  async function toggleRegBlockIp(ip, shouldUnblock = false, reason = '', skipConfirm = false) {
    const cleanIp = String(ip || '').trim();
    if (!cleanIp) return false;
    if (!skipConfirm) {
      const ok = await showConfirmDialog({
        title: shouldUnblock ? 'Gỡ chặn địa chỉ IP' : 'Chặn đăng ký từ địa chỉ IP',
        message: shouldUnblock
          ? `Bạn có chắc muốn gỡ chặn đăng ký cho IP ${cleanIp} không?`
          : `Chặn toàn bộ lượt đăng ký tài khoản mới từ IP ${cleanIp}?`,
        confirmText: shouldUnblock ? 'Gỡ chặn IP' : 'Chặn IP ngay',
        cancelText: 'Hủy',
        danger: !shouldUnblock
      });
      if (!ok) return false;
    }

    const token = getAdminToken();
    try {
      const res = await fetch('/api/admin/security/reg-abuse/block-ip', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': 'Bearer ' + token } : {})
        },
        credentials: 'same-origin',
        body: JSON.stringify({
          ip: cleanIp,
          reason: reason || (shouldUnblock ? 'Gỡ chặn từ Trung Tâm An Ninh' : 'Chặn IP spam đăng ký đa tài khoản'),
          unblock: !!shouldUnblock
        })
      });
      const data = await res.json();
      if (!res.ok || data.success === false) {
        throw new Error(data.message || 'Thao tác với IP thất bại');
      }
      showToast(data.message || (shouldUnblock ? `Đã gỡ chặn IP ${cleanIp}` : `Đã chặn đăng ký từ IP ${cleanIp}`), 'success');
      await loadRegAbuseOverview(true);
      if (currentInspectedCluster && document.getElementById('slideDrawer')?.classList.contains('open')) {
        await refreshCurrentRegInspector();
      }
      fetchNotifications(false);
      return true;
    } catch (err) {
      showToast(err.message || 'Lỗi kết nối khi cập nhật trạng thái IP.', 'error');
      return false;
    }
  }

  async function toggleRegBlockDevice(deviceHash, label = '', shouldUnblock = false, reason = '', skipConfirm = false) {
    const cleanHash = String(deviceHash || '').trim();
    if (!cleanHash) return false;
    if (!skipConfirm) {
      const ok = await showConfirmDialog({
        title: shouldUnblock ? 'Gỡ chặn thiết bị' : 'Chặn đăng ký từ thiết bị này',
        message: shouldUnblock
          ? `Gỡ chặn thiết bị ${shortRegDeviceHash(cleanHash)}${label ? ` (${label})` : ''}?`
          : `Chặn tất cả lượt đăng ký tài khoản mới từ thiết bị ${shortRegDeviceHash(cleanHash)}${label ? ` (${label})` : ''}?`,
        confirmText: shouldUnblock ? 'Gỡ chặn Thiết Bị' : 'Chặn Thiết Bị',
        cancelText: 'Hủy',
        danger: !shouldUnblock
      });
      if (!ok) return false;
    }

    const token = getAdminToken();
    try {
      const res = await fetch('/api/admin/security/reg-abuse/block-device', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': 'Bearer ' + token } : {})
        },
        credentials: 'same-origin',
        body: JSON.stringify({
          device_hash: cleanHash,
          label: label || 'Thiết bị trình duyệt',
          reason: reason || (shouldUnblock ? 'Gỡ chặn thiết bị' : 'Chặn thiết bị tạo nhiều tài khoản clone'),
          unblock: !!shouldUnblock
        })
      });
      const data = await res.json();
      if (!res.ok || data.success === false) {
        throw new Error(data.message || 'Thao tác với thiết bị thất bại');
      }
      showToast(data.message || (shouldUnblock ? 'Đã gỡ chặn thiết bị!' : 'Đã chặn thiết bị thành công!'), 'success');
      await loadRegAbuseOverview(true);
      if (currentInspectedCluster && document.getElementById('slideDrawer')?.classList.contains('open')) {
        await refreshCurrentRegInspector();
      }
      fetchNotifications(false);
      return true;
    } catch (err) {
      showToast(err.message || 'Lỗi kết nối khi cập nhật trạng thái thiết bị.', 'error');
      return false;
    }
  }

  async function toggleRegWhitelistIp(ip, shouldRemove = false, note = '', skipConfirm = false) {
    const cleanIp = String(ip || '').trim();
    if (!cleanIp) return false;
    if (!skipConfirm) {
      const ok = await showConfirmDialog({
        title: shouldRemove ? 'Gỡ IP khỏi Whitelist' : 'Đưa IP vào danh sách Tin Cậy (Whitelist)',
        message: shouldRemove
          ? `Gỡ IP ${cleanIp} khỏi danh sách IP tin cậy? Giới hạn đăng ký theo IP sẽ áp dụng lại.`
          : `Đánh dấu IP ${cleanIp} là WiFi chung / Quán Net tin cậy để bỏ qua giới hạn theo IP?`,
        confirmText: shouldRemove ? 'Gỡ Whitelist' : 'Thêm Whitelist',
        cancelText: 'Hủy',
        danger: !!shouldRemove
      });
      if (!ok) return false;
    }

    const token = getAdminToken();
    try {
      const res = await fetch('/api/admin/security/reg-abuse/whitelist-ip', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': 'Bearer ' + token } : {})
        },
        credentials: 'same-origin',
        body: JSON.stringify({
          ip: cleanIp,
          note: note || 'WiFi dùng chung / Quán Net',
          remove: !!shouldRemove
        })
      });
      const data = await res.json();
      if (!res.ok || data.success === false) {
        throw new Error(data.message || 'Không thể cập nhật Whitelist IP');
      }
      showToast(data.message || (shouldRemove ? `Đã gỡ IP ${cleanIp} khỏi Whitelist` : `Đã thêm IP ${cleanIp} vào Whitelist`), 'success');
      await loadRegAbuseOverview(true);
      if (currentInspectedCluster && document.getElementById('slideDrawer')?.classList.contains('open')) {
        await refreshCurrentRegInspector();
      }
      return true;
    } catch (err) {
      showToast(err.message || 'Lỗi kết nối khi cập nhật Whitelist.', 'error');
      return false;
    }
  }

  async function updateRegAlertStatus(alertId, status) {
    const cleanId = String(alertId || '').trim();
    if (!cleanId) {
      showToast('Không xác định được mã cảnh báo để cập nhật.', 'warning');
      return;
    }
    const noteEl = document.getElementById('regInspectorAdminNote');
    const adminNote = String(noteEl?.value || '').trim();
    const token = getAdminToken();
    try {
      const res = await fetch(`/api/admin/security/reg-abuse/alerts/${encodeURIComponent(cleanId)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': 'Bearer ' + token } : {})
        },
        credentials: 'same-origin',
        body: JSON.stringify({ status, admin_note: adminNote })
      });
      const data = await res.json();
      if (!res.ok || data.success === false) {
        throw new Error(data.message || 'Không thể cập nhật trạng thái cảnh báo');
      }
      const label = status === 'resolved' ? 'Đã xử lý' : (status === 'dismissed' ? 'Đã bỏ qua' : 'Mở lại');
      showToast(data.message || `Đã chuyển cảnh báo sang trạng thái: ${label}`, 'success');
      await loadRegAbuseOverview(true);
      if (currentInspectedCluster && document.getElementById('slideDrawer')?.classList.contains('open')) {
        await refreshCurrentRegInspector();
      }
      fetchNotifications(false);
    } catch (err) {
      showToast(err.message || 'Lỗi cập nhật trạng thái cảnh báo.', 'error');
    }
  }

  function normalizeInspectedClusterPayload(json, fallbackParams) {
    const root = (json && typeof json === 'object' && json.data && typeof json.data === 'object')
      ? json.data
      : ((json && json.cluster) ? json.cluster : (json || {}));

    const alertObj = root.alert && typeof root.alert === 'object' ? root.alert : root;
    const intentObj = root.intent && typeof root.intent === 'object' ? root.intent : alertObj;
    const rawAccounts = Array.isArray(root.accounts)
      ? root.accounts
      : (Array.isArray(alertObj.accounts) ? alertObj.accounts : []);

    const accounts = rawAccounts.map(a => ({
      user_id: String(a.user_id || a.id || a._id || ''),
      name: a.name || a.display_name || (a.email ? String(a.email).split('@')[0] : 'Thành viên'),
      email: a.email || '',
      role: String(a.role || 'user').toLowerCase(),
      is_blocked: Boolean(a.is_blocked ?? a.blocked ?? false),
      is_protected_admin: Boolean(a.is_protected_admin ?? false),
      is_primary_account: Boolean(a.is_primary_account ?? false),
      is_temp_mail: Boolean(a.isTempMail ?? a.is_temp_mail ?? false),
      has_xu_activity: Boolean(a.hasXuActivity ?? a.has_xu_activity ?? false),
      avatar_url: a.avatar_url || '',
      registered_at: a.registered_at || a.created_at || null,
      ip: a.ip || alertObj.ip || '',
      device_id: a.device_id || alertObj.device_id || '',
      device_fp: a.device_fp || alertObj.device_fp || '',
      device_label: a.device_label || alertObj.device_label || '',
      coins: Number(a.xu ?? a.coins ?? a.xu_lifetime ?? a.gamification?.coins ?? 0) || 0,
      checkin_count: Number(a.streak ?? a.checkin_count ?? a.checkins ?? a.gamification?.total_checkins ?? 0) || 0,
      comments_count: Number(a.commentCount ?? a.comments_count ?? a.comment_count ?? a.comments ?? 0) || 0,
      watch_count: Number(a.distinctMoviesWatched ?? a.watchCount ?? a.watch_count ?? a.watched_count ?? a.movies_watched ?? a.watch_history_count ?? 0) || 0
    }));

    const ip = root.ip || alertObj.ip || (accounts[0]?.ip) || (fallbackParams?.type === 'ip' ? fallbackParams.key : '');
    const deviceId = root.device_id || alertObj.device_id || (accounts[0]?.device_id) || (fallbackParams?.type === 'device' ? fallbackParams.key : '');
    const deviceFp = root.device_fp || alertObj.device_fp || (accounts[0]?.device_fp) || '';
    const deviceLabel = root.device_label || alertObj.device_label || (accounts[0]?.device_label) || 'Trình duyệt Web';

    const statusFlags = root.flags || root.policy_status || {};
    return {
      alert_id: String(alertObj._id || alertObj.id || root.alert_id || fallbackParams?.alertId || ''),
      cluster_type: String(alertObj.cluster_type || root.cluster_type || fallbackParams?.type || (deviceId && !ip ? 'device' : 'ip')).toLowerCase(),
      cluster_key: String(alertObj.cluster_key || root.cluster_key || fallbackParams?.key || ip || deviceId || ''),
      ip,
      device_id: deviceId,
      device_fp: deviceFp,
      device_label: deviceLabel,
      account_count: Number(alertObj.account_count ?? root.account_count ?? accounts.length) || accounts.length,
      accounts_24h: Number(alertObj.accounts_24h ?? root.accounts_24h ?? 0) || 0,
      blocked_attempts: Number(alertObj.blocked_attempts ?? root.blocked_attempts ?? 0) || 0,
      risk_score: Number(intentObj.risk_score ?? alertObj.risk_score ?? 0) || 0,
      risk_level: String(intentObj.risk_level || alertObj.risk_level || 'low').toLowerCase(),
      suspected_purposes: Array.isArray(intentObj.suspected_purposes) && intentObj.suspected_purposes.length
        ? intentObj.suspected_purposes
        : (alertObj.primary_purpose ? [alertObj.primary_purpose] : ['Cần kiểm tra hành vi']),
      primary_purpose: intentObj.primary_purpose || alertObj.primary_purpose || '',
      evidence_tags: Array.isArray(intentObj.evidence_tags) ? intentObj.evidence_tags : (Array.isArray(alertObj.evidence_tags) ? alertObj.evidence_tags : []),
      recommended_action: intentObj.recommended_action || alertObj.recommended_action || 'Kiểm tra danh sách tài khoản bên dưới trước khi khóa hoặc chặn.',
      status: String(alertObj.status || 'open').toLowerCase(),
      admin_note: alertObj.admin_note || '',
      last_triggered_at: alertObj.last_triggered_at || alertObj.updated_at || alertObj.created_at || null,
      is_ip_blocked: Boolean(root.is_ip_blocked ?? statusFlags.is_ip_blocked ?? isIpInBlockedList(ip)),
      is_device_blocked: Boolean(root.is_device_blocked ?? statusFlags.is_device_blocked ?? isDeviceInBlockedList(deviceId, deviceFp)),
      is_ip_whitelisted: Boolean(root.is_ip_whitelisted ?? statusFlags.is_ip_whitelisted ?? isIpInWhitelist(ip)),
      accounts
    };
  }

  let lastRegInspectorQuery = null;

  async function refreshCurrentRegInspector() {
    if (!lastRegInspectorQuery) return;
    await openRegAbuseInspector(lastRegInspectorQuery, true);
  }

  async function openRegAbuseInspector(params, isRefresh = false) {
    const q = params && typeof params === 'object' ? params : { alertId: String(params || '') };
    lastRegInspectorQuery = q;
    selectedClusterUserIds = new Set();

    const initialSubtitle = q.key
      ? `${q.type === 'device' ? 'Thiết bị' : 'IP'}: ${q.type === 'device' ? shortRegDeviceHash(q.key) : q.key}`
      : (q.alertId ? `Mã cảnh báo: ${q.alertId}` : 'Đang nạp dữ liệu cụm tài khoản');

    if (!isRefresh) {
      openDrawer('Kiểm Tra Cụm Đăng Ký', initialSubtitle, {
        icon: 'shield-alert',
        drawerClass: 'sec-cluster-drawer',
        statusHtml: '<span class="reg-status-pill open"><i data-lucide="loader-2" class="spin" style="width:11px;height:11px;"></i> Đang phân tích</span>'
      });
    }

    const content = document.getElementById('drawerContent');
    const primaryBtn = document.getElementById('drawerPrimaryBtn');
    const footerMeta = document.getElementById('drawerFooterMeta');

    if (primaryBtn) {
      primaryBtn.style.display = 'inline-flex';
      primaryBtn.innerHTML = '<i data-lucide="refresh-cw" style="width:14px;height:14px;"></i> Làm mới cụm';
      primaryBtn.onclick = () => refreshCurrentRegInspector();
      renderScopedIcons(primaryBtn);
    }

    if (content && !isRefresh) {
      content.innerHTML = `
        <div style="padding:40px 20px;text-align:center;color:var(--text-muted);">
          <i data-lucide="loader-2" class="spin" style="width:26px;height:26px;color:#be123c;"></i>
          <p style="margin-top:10px;font-size:13px;">Đang truy vấn hành vi Xu, bình luận, lịch sử xem và trạng thái tài khoản...</p>
        </div>
      `;
      renderScopedIcons(content);
    }

    const qs = new URLSearchParams();
    if (q.alertId) qs.set('alertId', q.alertId);
    if (q.type) qs.set('type', q.type);
    if (q.key) qs.set('key', q.key);

    const token = getAdminToken();
    try {
      const res = await fetch(`/api/admin/security/reg-abuse/cluster?${qs.toString()}`, {
        headers: token ? { 'Authorization': 'Bearer ' + token } : {},
        credentials: 'same-origin',
        signal: getPageSignal()
      });
      if (!res.ok) throw new Error('Không thể tải chi tiết cụm đăng ký');
      const json = await res.json();
      if (json && json.success === false) throw new Error(json.message || 'Lỗi tải chi tiết cụm');

      currentInspectedCluster = normalizeInspectedClusterPayload(json, q);
      renderRegClusterInspectorDrawer(currentInspectedCluster);
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      console.error('[Cluster Inspector Error]:', err);
      if (content) {
        content.innerHTML = `
          <div class="reg-insp-card" style="text-align:center;padding:28px 18px;">
            <i data-lucide="alert-triangle" style="width:28px;height:28px;color:#be123c;margin-bottom:8px;"></i>
            <div style="font-size:13.5px;font-weight:700;color:#991b1b;">Không thể tải chi tiết cụm tài khoản</div>
            <div style="font-size:12px;color:var(--text-muted);margin-top:4px;">${sanitize(err.message)}</div>
          </div>
        `;
        renderScopedIcons(content);
      }
      if (footerMeta) footerMeta.style.display = 'none';
    }
  }

  function getOldestClusterAccountId(accounts) {
    if (!Array.isArray(accounts) || !accounts.length) return '';
    const explicitPrimary = accounts.find(acc => acc && acc.is_primary_account && acc.user_id);
    if (explicitPrimary) return explicitPrimary.user_id;
    let oldest = null;
    accounts.forEach(acc => {
      if (!acc || !acc.user_id) return;
      const t = acc.registered_at ? new Date(acc.registered_at).getTime() : Infinity;
      if (!oldest || t < oldest.time) {
        oldest = { id: acc.user_id, time: t };
      }
    });
    return oldest ? oldest.id : (accounts[0]?.user_id || '');
  }

  function isProtectedAdminAccount(acc) {
    if (!acc) return false;
    if (acc.is_protected_admin) return true;
    const r = String(acc.role || '').toLowerCase();
    return r === 'admin' || r === 'superadmin' || r === 'super_admin';
  }

  function renderRegClusterInspectorDrawer(cluster) {
    const content = document.getElementById('drawerContent');
    const titleEl = document.getElementById('drawerTitle');
    const subtitleEl = document.getElementById('drawerSubtitle');
    const statusSlot = document.getElementById('drawerStatusSlot');
    const footerMeta = document.getElementById('drawerFooterMeta');
    if (!content || !cluster) return;

    const risk = getRegRiskMeta(cluster.risk_score, cluster.risk_level);
    const isDevice = cluster.cluster_type === 'device';
    const deviceHash = cluster.device_id || cluster.device_fp || '';
    const oldestUserId = getOldestClusterAccountId(cluster.accounts);

    if (titleEl) {
      titleEl.textContent = isDevice ? 'Kiểm Tra Cụm Thiết Bị Đa Tài Khoản' : 'Kiểm Tra Cụm IP Đăng Ký Đa Tài Khoản';
    }
    if (subtitleEl) {
      const subKey = isDevice ? shortRegDeviceHash(deviceHash || cluster.cluster_key) : (cluster.ip || cluster.cluster_key);
      subtitleEl.textContent = `${isDevice ? 'Thiết bị' : 'IP'} ${subKey} • ${VN_NUMBER_FMT.format(cluster.account_count)} tài khoản (${VN_NUMBER_FMT.format(cluster.accounts_24h)} trong 24h)`;
    }
    if (statusSlot) {
      const pillTone = risk.key === 'low' ? 'emerald' : (risk.key === 'medium' ? 'amber' : 'rose');
      statusSlot.innerHTML = `<span class="reg-purpose-pill ${pillTone}" style="font-size:10.5px;font-weight:800;">${risk.label} • ${risk.score}/100</span>`;
      statusSlot.style.display = '';
    }

    if (footerMeta) {
      const stLabel = cluster.status === 'resolved' ? 'Đã xử lý' : (cluster.status === 'dismissed' ? 'Đã bỏ qua' : 'Đang mở');
      footerMeta.innerHTML = `<span style="font-size:11.5px;color:var(--text-muted);font-weight:600;">Trạng thái: <strong style="color:var(--text-primary);">${stLabel}</strong> • Cập nhật ${sanitize(formatRelativeTime(cluster.last_triggered_at))}</span>`;
      footerMeta.style.display = 'flex';
    }

    const sortedAccounts = (cluster.accounts || []).slice().sort((a, b) => {
      const ta = a.registered_at ? new Date(a.registered_at).getTime() : 0;
      const tb = b.registered_at ? new Date(b.registered_at).getTime() : 0;
      return ta - tb;
    });

    const accountsHtml = sortedAccounts.length
      ? sortedAccounts.map(acc => {
          const isAdmin = isProtectedAdminAccount(acc);
          const isOldest = acc.is_primary_account || (oldestUserId && acc.user_id === oldestUserId);
          const isChecked = selectedClusterUserIds.has(acc.user_id);
          const canSelect = !!acc.user_id && !isAdmin;
          const statusBadge = acc.is_blocked
            ? '<span class="badge badge-rose" style="font-size:10px;">Đã khóa</span>'
            : '<span class="badge badge-emerald" style="font-size:10px;">Hoạt động</span>';
          const roleTag = isAdmin
            ? '<span class="reg-acc-admin-pill">ADMIN • Bảo vệ</span>'
            : (acc.role === 'vip' ? '<span class="badge badge-amber" style="font-size:10px;">VIP</span>' : '');
          const tempMailTag = acc.is_temp_mail
            ? '<span class="reg-flag-pill blocked">Email tạm</span>'
            : '';

          return `
            <div class="reg-acc-row ${isChecked ? 'is-selected' : ''} ${acc.is_blocked ? 'is-blocked' : ''}" data-acc-row="${sanitize(acc.user_id)}">
              <input type="checkbox" class="reg-acc-check" data-user-id="${sanitize(acc.user_id)}" ${isChecked ? 'checked' : ''} ${!canSelect ? 'disabled title="Tài khoản quản trị được bảo vệ khỏi khóa hàng loạt"' : ''} onchange="AdminCore.toggleClusterAccountSelect(this.dataset.userId, this.checked)">
              <div class="reg-acc-info">
                <div class="reg-acc-head">
                  <div class="reg-acc-name-group">
                    <span class="reg-acc-name">${sanitize(acc.name)}</span>
                    ${isOldest ? '<span class="reg-acc-orig-pill">TK Gốc</span>' : ''}
                    ${roleTag}
                    ${tempMailTag}
                  </div>
                  ${statusBadge}
                </div>
                <div class="reg-acc-email">${sanitize(acc.email || 'Không có email')} • ĐK: ${sanitize(formatRegDateTime(acc.registered_at))} (${sanitize(formatRelativeTime(acc.registered_at))})</div>
                <div class="reg-acc-metrics">
                  <span class="reg-metric-chip ${acc.coins > 0 || acc.has_xu_activity ? 'xu' : ''}"><i data-lucide="coins"></i> ${VN_NUMBER_FMT.format(acc.coins)} Xu</span>
                  <span class="reg-metric-chip"><i data-lucide="message-square"></i> ${VN_NUMBER_FMT.format(acc.comments_count)} bình luận</span>
                  <span class="reg-metric-chip ${acc.watch_count === 0 && (acc.coins > 0 || acc.has_xu_activity) ? 'zero-watch' : ''}"><i data-lucide="film"></i> ${VN_NUMBER_FMT.format(acc.watch_count)} phim đã xem</span>
                  ${acc.checkin_count > 0 ? `<span class="reg-metric-chip xu"><i data-lucide="calendar-check"></i> Chuỗi ${VN_NUMBER_FMT.format(acc.checkin_count)} ngày</span>` : ''}
                </div>
              </div>
            </div>
          `;
        }).join('')
      : '<div class="sec-empty-box">Chưa có danh sách tài khoản chi tiết trong cụm này.</div>';

    const evidenceHtml = (cluster.evidence_tags && cluster.evidence_tags.length)
      ? `<ul class="reg-insp-evidence-list">${cluster.evidence_tags.map(tag => `
          <li class="reg-insp-evidence-item">
            <i data-lucide="alert-circle"></i>
            <span>${sanitize(tag)}</span>
          </li>
        `).join('')}</ul>`
      : '<div style="font-size:12px;color:var(--text-muted);margin-top:8px;">Chưa phát hiện dấu hiệu hành vi bất thường bổ sung.</div>';

    const scoreBoxClass = risk.key === 'low' ? 'low' : (risk.key === 'medium' ? 'medium' : '');

    content.innerHTML = `
      <!-- 1. Header & Risk Summary Card -->
      <div class="reg-insp-card">
        <div class="reg-insp-card-title">
          <span class="reg-insp-card-title-left"><i data-lucide="radar"></i> Tổng Quan Cụm &amp; Mức Độ Rủi Ro</span>
          ${cluster.blocked_attempts > 0 ? `<span class="reg-flag-pill blocked">Đã chặn ${VN_NUMBER_FMT.format(cluster.blocked_attempts)} lượt ĐK</span>` : ''}
        </div>
        <div class="reg-insp-summary-grid">
          <div class="reg-insp-meta-list">
            <div class="reg-insp-meta-box">
              <div class="reg-insp-meta-lbl">Địa chỉ IP</div>
              <div class="reg-insp-meta-val" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <code class="sec-ip-code">${sanitize(cluster.ip || 'Không rõ')}</code>
                ${cluster.is_ip_blocked ? '<span class="reg-flag-pill blocked">Đang chặn</span>' : ''}
                ${cluster.is_ip_whitelisted ? '<span class="reg-flag-pill whitelisted">Whitelist</span>' : ''}
              </div>
            </div>
            <div class="reg-insp-meta-box">
              <div class="reg-insp-meta-lbl">Thiết bị &amp; Trình duyệt</div>
              <div class="reg-insp-meta-val" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <code class="sec-ip-code" title="${sanitize(deviceHash)}">${sanitize(shortRegDeviceHash(deviceHash))}</code>
                ${cluster.is_device_blocked ? '<span class="reg-flag-pill blocked">Đang chặn</span>' : ''}
              </div>
              <div style="font-size:11px;color:var(--text-muted);margin-top:3px;">${sanitize(cluster.device_label)}</div>
            </div>
            <div class="reg-insp-meta-box">
              <div class="reg-insp-meta-lbl">Tổng tài khoản</div>
              <div class="reg-insp-meta-val">${VN_NUMBER_FMT.format(cluster.account_count)} tài khoản</div>
            </div>
            <div class="reg-insp-meta-box">
              <div class="reg-insp-meta-lbl">Tạo trong 24 giờ</div>
              <div class="reg-insp-meta-val" style="color:${cluster.accounts_24h >= 2 ? '#be123c' : 'var(--text-primary)'};">+${VN_NUMBER_FMT.format(cluster.accounts_24h)} tài khoản</div>
            </div>
          </div>

          <div class="reg-insp-score-box ${scoreBoxClass}">
            <div class="reg-insp-score-num reg-risk-num ${risk.key}">${risk.score}</div>
            <div class="reg-insp-score-max">trên 100 điểm</div>
            <span class="reg-purpose-pill ${risk.key === 'low' ? 'emerald' : (risk.key === 'medium' ? 'amber' : 'rose')}" style="margin-top:8px;font-size:10px;font-weight:800;">
              ${risk.label}
            </span>
          </div>
        </div>
      </div>

      <!-- 2. Behavioral Intent Diagnosis Card -->
      <div class="reg-insp-card">
        <div class="reg-insp-card-title">
          <span class="reg-insp-card-title-left"><i data-lucide="activity"></i> Phân tích mục đích tạo nhiều tài khoản</span>
        </div>
        <div class="reg-purpose-stack">
          ${(cluster.suspected_purposes || []).map(p => {
            const pm = getRegPurposeMeta(p);
            return `<span class="reg-purpose-pill ${pm.tone}"><i data-lucide="${pm.icon}"></i><span>${sanitize(p)}</span></span>`;
          }).join('')}
        </div>
        ${evidenceHtml}
        <div class="reg-insp-recommend">
          <i data-lucide="shield-check"></i>
          <div><strong>Đề xuất xử lý:</strong> ${sanitize(cluster.recommended_action)}</div>
        </div>
      </div>

      <!-- 3. Accounts Inside Cluster (with Checkboxes & Bulk Lock) -->
      <div class="reg-insp-card">
        <div class="reg-insp-card-title">
          <span class="reg-insp-card-title-left"><i data-lucide="users"></i> Danh sách tài khoản trong cụm (${VN_NUMBER_FMT.format(sortedAccounts.length)})</span>
          <span class="sec-mini-count" id="regClusterSelectedBadge">Đã chọn: 0</span>
        </div>

        <div class="reg-acc-toolbar">
          <div class="reg-acc-toolbar-left">
            <button type="button" class="btn btn-xs btn-outline" onclick="AdminCore.selectClusterSecondaryAccounts()">
              <i data-lucide="check-square"></i> Chọn TK phụ (giữ TK gốc đầu tiên)
            </button>
            <button type="button" class="btn btn-xs btn-outline" onclick="AdminCore.toggleSelectAllClusterAccounts()">
              <i data-lucide="list-checks"></i> Chọn tất cả
            </button>
          </div>
          <button type="button" class="btn btn-xs btn-danger" id="btnRegBulkLockAccounts" disabled onclick="AdminCore.bulkLockSelectedClusterAccounts()">
            <i data-lucide="lock"></i> Khóa hàng loạt TK đã chọn
          </button>
        </div>

        <div class="reg-acc-list" id="regClusterAccountsList">
          ${accountsHtml}
        </div>
      </div>

      <!-- 4. 1-Click Resolution Action Bar -->
      <div class="reg-insp-card">
        <div class="reg-insp-card-title">
          <span class="reg-insp-card-title-left"><i data-lucide="zap"></i> Thao Tác Xử Lý Nhanh (1-Click)</span>
        </div>
        <div class="reg-action-bar">
          ${cluster.ip ? `
            <button type="button" class="reg-action-btn ${cluster.is_ip_blocked ? 'emerald' : 'danger'}" data-ip="${sanitize(cluster.ip)}" data-unblock="${cluster.is_ip_blocked ? '1' : '0'}" onclick="AdminCore.toggleRegBlockIp(this.dataset.ip, this.dataset.unblock === '1')">
              <i data-lucide="${cluster.is_ip_blocked ? 'unlock' : 'shield-ban'}"></i>
              <span>${cluster.is_ip_blocked ? 'Gỡ chặn IP' : 'Chặn IP này'}</span>
            </button>
          ` : ''}

          ${deviceHash ? `
            <button type="button" class="reg-action-btn ${cluster.is_device_blocked ? 'emerald' : 'amber'}" data-device="${sanitize(deviceHash)}" data-label="${sanitize(cluster.device_label)}" data-unblock="${cluster.is_device_blocked ? '1' : '0'}" onclick="AdminCore.toggleRegBlockDevice(this.dataset.device, this.dataset.label, this.dataset.unblock === '1')">
              <i data-lucide="${cluster.is_device_blocked ? 'unlock' : 'smartphone'}"></i>
              <span>${cluster.is_device_blocked ? 'Gỡ chặn Thiết Bị' : 'Chặn Thiết Bị này'}</span>
            </button>
          ` : ''}

          ${cluster.ip ? `
            <button type="button" class="reg-action-btn ${cluster.is_ip_whitelisted ? 'slate' : 'emerald'}" data-ip="${sanitize(cluster.ip)}" data-remove="${cluster.is_ip_whitelisted ? '1' : '0'}" onclick="AdminCore.toggleRegWhitelistIp(this.dataset.ip, this.dataset.remove === '1')">
              <i data-lucide="wifi"></i>
              <span>${cluster.is_ip_whitelisted ? 'Gỡ Whitelist IP' : 'Whitelist IP (WiFi chung)'}</span>
            </button>
          ` : ''}

          ${cluster.alert_id ? `
            <button type="button" class="reg-action-btn emerald" data-alert-id="${sanitize(cluster.alert_id)}" onclick="AdminCore.updateRegAlertStatus(this.dataset.alertId, 'resolved')">
              <i data-lucide="check-circle-2"></i>
              <span>Đánh dấu Đã xử lý</span>
            </button>
            <button type="button" class="reg-action-btn slate" data-alert-id="${sanitize(cluster.alert_id)}" onclick="AdminCore.updateRegAlertStatus(this.dataset.alertId, 'dismissed')">
              <i data-lucide="x-circle"></i>
              <span>Bỏ qua</span>
            </button>
          ` : ''}
        </div>
        ${cluster.alert_id ? `
          <div class="reg-action-note-row">
            <input type="text" id="regInspectorAdminNote" class="form-control reg-action-note-input" placeholder="Ghi chú xử lý của quản trị viên (tùy chọn)..." value="${sanitize(cluster.admin_note || '')}">
          </div>
        ` : ''}
      </div>
    `;

    updateClusterSelectionUI();
    renderScopedIcons(content);
  }

  function updateClusterSelectionUI() {
    const count = selectedClusterUserIds.size;
    const badge = document.getElementById('regClusterSelectedBadge');
    const lockBtn = document.getElementById('btnRegBulkLockAccounts');
    if (badge) badge.textContent = `Đã chọn: ${count}`;
    if (lockBtn) {
      lockBtn.disabled = count === 0;
      lockBtn.innerHTML = `<i data-lucide="lock"></i> Khóa hàng loạt TK đã chọn${count > 0 ? ` (${count})` : ''}`;
      renderScopedIcons(lockBtn);
    }

    document.querySelectorAll('#regClusterAccountsList .reg-acc-row').forEach(row => {
      const uid = row.getAttribute('data-acc-row');
      const isSel = uid && selectedClusterUserIds.has(uid);
      row.classList.toggle('is-selected', !!isSel);
      const cb = row.querySelector('.reg-acc-check');
      if (cb && !cb.disabled) cb.checked = !!isSel;
    });
  }

  function toggleClusterAccountSelect(userId, checked) {
    if (!userId) return;
    if (checked) selectedClusterUserIds.add(String(userId));
    else selectedClusterUserIds.delete(String(userId));
    updateClusterSelectionUI();
  }

  function selectClusterSecondaryAccounts() {
    if (!currentInspectedCluster || !Array.isArray(currentInspectedCluster.accounts)) return;
    const oldestId = getOldestClusterAccountId(currentInspectedCluster.accounts);
    selectedClusterUserIds = new Set();
    currentInspectedCluster.accounts.forEach(acc => {
      if (!acc || !acc.user_id) return;
      if (isProtectedAdminAccount(acc)) return;
      if (acc.is_primary_account || acc.user_id === oldestId) return;
      if (!acc.is_blocked) {
        selectedClusterUserIds.add(String(acc.user_id));
      }
    });
    updateClusterSelectionUI();
    if (selectedClusterUserIds.size === 0) {
      showToast('Không có tài khoản phụ nào đang hoạt động để chọn thêm.', 'info');
    } else {
      showToast(`Đã chọn ${selectedClusterUserIds.size} tài khoản phụ (giữ nguyên tài khoản gốc đầu tiên).`, 'info');
    }
  }

  function toggleSelectAllClusterAccounts() {
    if (!currentInspectedCluster || !Array.isArray(currentInspectedCluster.accounts)) return;
    const selectable = currentInspectedCluster.accounts.filter(acc => acc && acc.user_id && !isProtectedAdminAccount(acc) && !acc.is_blocked);
    if (!selectable.length) {
      showToast('Không còn tài khoản khả dụng nào để chọn.', 'info');
      return;
    }
    const allSelected = selectable.every(acc => selectedClusterUserIds.has(String(acc.user_id)));
    if (allSelected) {
      selectedClusterUserIds = new Set();
    } else {
      selectedClusterUserIds = new Set(selectable.map(acc => String(acc.user_id)));
    }
    updateClusterSelectionUI();
  }

  async function bulkLockSelectedClusterAccounts() {
    const ids = Array.from(selectedClusterUserIds);
    if (!ids.length) {
      showToast('Vui lòng chọn ít nhất 1 tài khoản cần khóa.', 'warning');
      return;
    }

    const ok = await showConfirmDialog({
      title: 'Khóa hàng loạt tài khoản clone',
      message: `Bạn có chắc chắn muốn KHÓA ${ids.length} tài khoản đã chọn trong cụm này không?\nCác tài khoản bị khóa sẽ không thể đăng nhập hoặc nhận Xu (tài khoản Admin luôn được bảo vệ).`,
      confirmText: `Khóa ${ids.length} tài khoản`,
      cancelText: 'Hủy',
      danger: true
    });
    if (!ok) return;

    const btn = document.getElementById('btnRegBulkLockAccounts');
    const token = getAdminToken();
    try {
      if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i data-lucide="loader-2" class="spin"></i> Đang khóa...';
        renderScopedIcons(btn);
      }

      const res = await fetch('/api/admin/security/reg-abuse/bulk-lock-accounts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': 'Bearer ' + token } : {})
        },
        credentials: 'same-origin',
        body: JSON.stringify({
          user_ids: ids,
          block: true,
          reason: `Khóa hàng loạt cụm spam đăng ký (${currentInspectedCluster?.primary_purpose || currentInspectedCluster?.ip || 'Anti-Spam'})`,
          alert_id: currentInspectedCluster?.alert_id || undefined
        })
      });
      const data = await res.json();
      if (!res.ok || data.success === false) {
        throw new Error(data.message || 'Không thể khóa hàng loạt tài khoản');
      }

      const affected = Number(data.affectedCount ?? ids.length) || ids.length;
      const skipped = Array.isArray(data.skippedAdmins) ? data.skippedAdmins.length : (Number(data.skippedAdmins) || 0);
      const skippedMsg = skipped > 0 ? ` (bỏ qua ${skipped} tài khoản Admin được bảo vệ)` : '';
      showToast(data.message || `Đã khóa thành công ${affected} tài khoản${skippedMsg}!`, 'success');

      selectedClusterUserIds = new Set();
      await Promise.all([
        refreshCurrentRegInspector(),
        loadRegAbuseOverview(true),
        loadSecurityRbac(true)
      ]);
      fetchNotifications(false);
    } catch (err) {
      showToast(err.message || 'Lỗi khi khóa hàng loạt tài khoản.', 'error');
      updateClusterSelectionUI();
    }
  }

  window.AdminCore.loadRegAbuseOverview = loadRegAbuseOverview;
  window.AdminCore.switchRegAbuseSubview = switchRegAbuseSubview;
  window.AdminCore.toggleRegPolicyBody = toggleRegPolicyBody;
  window.AdminCore.filterRegAbuse = filterRegAbuse;
  window.AdminCore.filterRegAbuseFromKpi = filterRegAbuseFromKpi;
  window.AdminCore.searchRegAbuse = searchRegAbuse;
  window.AdminCore.changeRegAbusePage = changeRegAbusePage;
  window.AdminCore.saveRegAbusePolicy = saveRegAbusePolicy;
  window.AdminCore.quickManualBlockIp = quickManualBlockIp;
  window.AdminCore.quickManualWhitelistIp = quickManualWhitelistIp;
  window.AdminCore.toggleRegBlockIp = toggleRegBlockIp;
  window.AdminCore.toggleRegBlockDevice = toggleRegBlockDevice;
  window.AdminCore.toggleRegWhitelistIp = toggleRegWhitelistIp;
  window.AdminCore.updateRegAlertStatus = updateRegAlertStatus;
  window.AdminCore.openRegAbuseInspector = openRegAbuseInspector;
  window.AdminCore.toggleClusterAccountSelect = toggleClusterAccountSelect;
  window.AdminCore.selectClusterSecondaryAccounts = selectClusterSecondaryAccounts;
  window.AdminCore.toggleSelectAllClusterAccounts = toggleSelectAllClusterAccounts;
  window.AdminCore.bulkLockSelectedClusterAccounts = bulkLockSelectedClusterAccounts;

  // ─── 11. EXPORT TO GLOBAL OBJECT ───
  Object.assign(window.AdminCore, {
    sanitize,
    showToast,
    renderTableSkeleton,
    openDrawer,
    closeDrawer,
    inspectMovie,
    inspectUser,
    openUserDetailsDrawer: inspectUser,
    syncMoviesNow,
    clearServerCache,
    blockDMCA,
    unblockDMCA,
    toggleMovieFeatured,
    toggleMovieHidden,
    batchSetStatus,
    batchBlockDMCA,
    updateTableRowStatus,
    fetchMovieControlsData,
    handleLogin,
    loadSecurityLogs,
    filterSecurityLogs,
    searchSecurityLogs,
    unlockSecurityTarget,
    clearOldSecurityLogs,
    changeSecPage,
    changeSecPageSize,
    openSecurityCleanupModal,
    closeSecurityCleanupModal,
    executeSecurityCleanup,
    showSecurityLogDetail,
    closeSecurityDetailModal,
    copySecDetailText,
    copyCurrentSecLogJson,
    toggleDataMasking,
    switchPreviewEpisode: (link) => {
      const iframe = document.querySelector('.inspector-section iframe');
      if (iframe) iframe.src = link;
      showToast('Đang phát tập đã chọn...', 'info');
    },
    adjustUserCoins: (amount) => {
      const input = document.getElementById('userCoinsInput');
      if (input) input.value = parseInt(input.value || 0) + amount;
      showToast(`Đã cộng +${amount} Xu!`, 'success');
    },
    adjustUserLevel: (lvl) => {
      const input = document.getElementById('userLevelInput');
      if (input) input.value = parseInt(input.value || 1) + lvl;
      showToast(`Đã nâng +${lvl} Cấp độ!`, 'success');
    },
    grantVip: async (id, days) => {
      const ok = await showConfirmDialog({
        title: 'Cấp quyền VIP',
        message: `Xác nhận cấp VIP ${days} ngày cho thành viên này?`,
        confirmText: `Cấp VIP ${days} ngày`,
        cancelText: 'Hủy'
      });
      if (!ok) return;
      try {
        const token = getAdminToken();
        const res = await fetch(`/api/admin/users/${id}/grant-vip`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + token
          },
          credentials: 'same-origin',
          body: JSON.stringify({ days })
        });
        const data = await res.json();
        if (data.success) {
          showToast(`Đã cấp quyền VIP ${days} Ngày!`, 'success');
          closeDrawer();
          AdminCache.clear('users_');
        } else {
          showToast(data.message || 'Có lỗi xảy ra', 'error');
        }
      } catch (e) {
        showToast('Lỗi kết nối', 'error');
      }
    },
    revokeVip: async (id) => {
      const ok = await showConfirmDialog({
        title: 'Hủy quyền VIP',
        message: 'Chắc chắn hủy quyền VIP của thành viên này?',
        confirmText: 'Hủy VIP',
        cancelText: 'Giữ lại',
        danger: true
      });
      if (!ok) return;
      try {
        const token = getAdminToken();
        const res = await fetch(`/api/admin/users/${id}/revoke-vip`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + token
          },
          credentials: 'same-origin'
        });
        const data = await res.json();
        if (data.success) {
          showToast('Đã hủy quyền VIP của thành viên!', 'warning');
          closeDrawer();
          AdminCache.clear('users_');
        } else {
          showToast(data.message || 'Có lỗi xảy ra', 'error');
        }
      } catch (e) {
        showToast('Lỗi kết nối', 'error');
      }
    },
    toggleBanUser: async (id, isCurrentlyBlocked) => {
      const willBlock = !isCurrentlyBlocked;
      const actionText = willBlock ? 'KHÓA' : 'MỞ KHÓA';
      const confirmMsg = willBlock
        ? 'Bạn có chắc chắn muốn KHÓA tài khoản này? Người dùng sẽ không thể đăng nhập hoặc xem phim.'
        : 'Bạn có chắc chắn muốn MỞ KHÓA tài khoản này để người dùng hoạt động bình thường?';
      const ok = await showConfirmDialog({
        title: willBlock ? 'Khóa tài khoản' : 'Mở khóa tài khoản',
        message: confirmMsg,
        confirmText: willBlock ? 'Khóa tài khoản' : 'Mở khóa',
        cancelText: 'Hủy',
        danger: willBlock
      });
      if (!ok) return;
      try {
        const token = getAdminToken();
        const res = await fetch(`/api/admin/users/${id}/block`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + token
          },
          credentials: 'same-origin',
          body: JSON.stringify({ blocked: willBlock })
        });
        const data = await res.json();
        if (data.success) {
          showToast(data.message || `Đã ${actionText.toLowerCase()} tài khoản thành công!`, willBlock ? 'warning' : 'success');
          closeDrawer();
          AdminCache.clear('users_');
          if (window._loadedUsersMap && window._loadedUsersMap[id]) {
            window._loadedUsersMap[id].is_blocked = willBlock;
          }
          if (typeof loadUsers === 'function') {
            loadUsers();
          } else if (typeof AdminCore.loadUsers === 'function') {
            AdminCore.loadUsers();
          }
        } else {
          showToast(data.message || 'Thao tác thất bại!', 'error');
        }
      } catch (e) {
        showToast('Lỗi kết nối máy chủ', 'error');
      }
    },
    openDeleteUserPinModal: async (userId) => {
      const ctx = (window._inspectedUserDeleteCtx && String(window._inspectedUserDeleteCtx.id) === String(userId))
        ? window._inspectedUserDeleteCtx
        : (() => {
            const u = (window._loadedUsersMap && window._loadedUsersMap[userId]) || {};
            const r = String(u.role || 'user').trim().toLowerCase();
            return {
              id: String(userId),
              name: String(u.name || 'Người dùng'),
              email: String(u.email || ''),
              role: r,
              xu: Number(u.xu) || 0,
              totalDepositVnd: Number(u.total_spent_vnd) || 0,
              tvCount: Number(u.tvCount) || 0,
              isProtectedAdmin: ['admin', 'superadmin', 'super_admin'].includes(r)
            };
          })();

      if (ctx.isProtectedAdmin) {
        showToast('Không thể xóa tài khoản quản trị (Admin/SuperAdmin).', 'error');
        return;
      }

      const existing = document.getElementById('adminDeletePinBackdrop');
      if (existing) existing.remove();

      const backdrop = document.createElement('div');
      backdrop.id = 'adminDeletePinBackdrop';
      backdrop.className = 'admin-confirm-backdrop open';
      backdrop.setAttribute('role', 'dialog');
      backdrop.setAttribute('aria-modal', 'true');
      backdrop.setAttribute('aria-labelledby', 'adminDeletePinTitle');

      const hasDeposits = (Number(ctx.totalDepositVnd) || 0) > 0;
      const tvCount = Math.max(0, Number(ctx.tvCount) || 0);
      const depositFormatted = VN_CURRENCY_FMT.format(Number(ctx.totalDepositVnd) || 0);
      const xuFormatted = VN_NUMBER_FMT.format(Number(ctx.xu) || 0);

      backdrop.innerHTML = `
        <div class="admin-pin-modal-box">
          <div class="admin-pin-modal-head">
            <div class="admin-pin-icon-badge">
              <i data-lucide="shield-alert"></i>
            </div>
            <div style="flex:1;min-width:0;">
              <h3 class="admin-pin-title" id="adminDeletePinTitle">Xác Thực Xóa Vĩnh Viễn Tài Khoản</h3>
              <p class="admin-pin-subtitle">Thao tác này không thể hoàn tác. Vui lòng nhập đúng mã PIN bảo mật 6 số để thực thi.</p>
            </div>
          </div>

          <div class="admin-pin-target-card">
            <div class="admin-pin-target-info">
              <div class="admin-pin-target-name">${sanitize(ctx.name)}</div>
              <div class="admin-pin-target-meta">${sanitize(ctx.email || ctx.id)}</div>
            </div>
            <span class="admin-pin-target-xu">${xuFormatted} Xu</span>
          </div>

          ${tvCount > 0 ? `
            <div class="admin-pin-warn-banner" style="background:#fffbeb;border-color:#fcd34d;color:#92400e;display:flex;align-items:flex-start;gap:8px;">
              <i data-lucide="tv" style="width:16px;height:16px;flex-shrink:0;margin-top:2px;color:#b45309;"></i>
              <div>
                <strong style="color:#78350f;">Lưu ý Smart TV:</strong> Thao tác xóa sẽ tự động thu hồi vĩnh viễn toàn bộ <strong style="color:#78350f;">${tvCount} phiên Smart TV</strong> đang gắn với tài khoản này.
              </div>
            </div>
          ` : ''}

          <div id="delPinFinancialZone" style="${hasDeposits ? '' : 'display:none;'}">
            <div class="admin-pin-warn-banner" id="delPinFinancialBanner">
              <strong>Cảnh báo tài chính:</strong> Tài khoản này đã nạp <strong id="delPinDepositAmt">${sanitize(depositFormatted)}</strong>.
              Khuyến nghị sử dụng nút <strong>Khóa tài khoản</strong> để giữ nguyên hóa đơn trên Supabase. Nếu vẫn xóa vĩnh viễn, bản sao đối soát sẽ được lưu vào Nhật Ký Quản Trị.
            </div>
            <label class="admin-pin-check-row is-danger" for="delPinFinancialConfirm">
              <input type="checkbox" id="delPinFinancialConfirm">
              <span>Tôi hiểu tài khoản này có giao dịch nạp tiền và xác nhận vẫn muốn xóa vĩnh viễn.</span>
            </label>
          </div>

          <label class="admin-pin-check-row" for="delPinDeleteComments">
            <input type="checkbox" id="delPinDeleteComments">
            <span>Xóa luôn toàn bộ bình luận của tài khoản này <em>(nếu bỏ trống, bình luận cũ sẽ được ẩn danh thành &ldquo;Tài khoản đã xóa&rdquo;)</em>.</span>
          </label>

          <input type="text" id="delPinReasonInput" name="del_audit_note_${Date.now().toString(36)}" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" class="admin-pin-reason-input" maxlength="250" placeholder="Lý do xóa (lưu Nhật Ký Quản Trị — VD: Tài khoản clone spam Xu)...">

          <div class="admin-pin-section">
            <div class="admin-pin-section-head">
              <span class="admin-pin-label">
                <i data-lucide="key-round"></i>
                Nhập Mã Xác Thực 6 Số (PIN)
              </span>
              <button type="button" class="admin-pin-toggle-btn" id="delPinToggleVis" aria-pressed="false">
                <i data-lucide="eye"></i>
                <span>Hiện mã</span>
              </button>
            </div>

            <div class="admin-pin-slots" id="delPinSlots" role="group" aria-label="Mã PIN xác thực 6 chữ số">
              <input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" name="del_pin_0_${Date.now().toString(36)}" class="admin-pin-slot is-masked" data-pin-idx="0" aria-label="Chữ số thứ 1">
              <input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" name="del_pin_1_${Date.now().toString(36)}" class="admin-pin-slot is-masked" data-pin-idx="1" aria-label="Chữ số thứ 2">
              <input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" name="del_pin_2_${Date.now().toString(36)}" class="admin-pin-slot is-masked" data-pin-idx="2" aria-label="Chữ số thứ 3">
              <input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" name="del_pin_3_${Date.now().toString(36)}" class="admin-pin-slot is-masked" data-pin-idx="3" aria-label="Chữ số thứ 4">
              <input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" name="del_pin_4_${Date.now().toString(36)}" class="admin-pin-slot is-masked" data-pin-idx="4" aria-label="Chữ số thứ 5">
              <input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" name="del_pin_5_${Date.now().toString(36)}" class="admin-pin-slot is-masked" data-pin-idx="5" aria-label="Chữ số thứ 6">
            </div>

            <div class="admin-pin-hint">
              <span>Hỗ trợ dán trực tiếp 6 số • Xác thực an toàn phía máy chủ</span>
              <span id="delPinAttemptsBadge">Tối đa 5 lần thử</span>
            </div>

            <div class="admin-pin-error-bar" id="delPinErrorBar" role="alert">
              <i data-lucide="alert-circle"></i>
              <span id="delPinErrorText"></span>
            </div>
          </div>

          <div class="admin-pin-actions">
            <button type="button" class="btn btn-outline" id="delPinCancelBtn">Hủy bỏ</button>
            <button type="button" class="admin-pin-submit-btn" id="delPinSubmitBtn" disabled>
              <i data-lucide="trash-2"></i>
              <span id="delPinSubmitLabel">Xác Nhận Xóa Vĩnh Viễn</span>
            </button>
          </div>
        </div>
      `;

      document.body.appendChild(backdrop);
      renderScopedIcons(backdrop);

      const slotsWrap = backdrop.querySelector('#delPinSlots');
      const slots = Array.from(backdrop.querySelectorAll('.admin-pin-slot'));
      const toggleVisBtn = backdrop.querySelector('#delPinToggleVis');
      const cancelBtn = backdrop.querySelector('#delPinCancelBtn');
      const submitBtn = backdrop.querySelector('#delPinSubmitBtn');
      const submitLabel = backdrop.querySelector('#delPinSubmitLabel');
      const errorBar = backdrop.querySelector('#delPinErrorBar');
      const errorText = backdrop.querySelector('#delPinErrorText');
      const attemptsBadge = backdrop.querySelector('#delPinAttemptsBadge');
      const financialZone = backdrop.querySelector('#delPinFinancialZone');
      const financialAmtEl = backdrop.querySelector('#delPinDepositAmt');
      const financialCheckbox = backdrop.querySelector('#delPinFinancialConfirm');
      const deleteCommentsCheckbox = backdrop.querySelector('#delPinDeleteComments');
      const reasonInput = backdrop.querySelector('#delPinReasonInput');

      let requireFinancialCheck = hasDeposits;
      let isPinVisible = false;
      let isSubmitting = false;
      let lockoutRemainingSec = 0;
      let lockoutInterval = null;
      const prevActive = document.activeElement;

      function getPinValue() {
        return slots.map((el) => String(el.value || '').replace(/\D/g, '').slice(0, 1)).join('');
      }

      function showError(msg) {
        if (!msg) {
          errorBar.classList.remove('show');
          errorText.textContent = '';
          return;
        }
        errorText.textContent = msg;
        errorBar.classList.add('show');
      }

      function clearSlotErrors() {
        slots.forEach((s) => s.classList.remove('is-error'));
      }

      function triggerPinShake() {
        slotsWrap.classList.remove('is-shaking');
        void slotsWrap.offsetWidth;
        slotsWrap.classList.add('is-shaking');
        slots.forEach((s) => s.classList.add('is-error'));
      }

      function updateSubmitState() {
        const pin = getPinValue();
        const pinReady = /^\d{6}$/.test(pin);
        const financeReady = !requireFinancialCheck || Boolean(financialCheckbox && financialCheckbox.checked);
        const locked = lockoutRemainingSec > 0;
        submitBtn.disabled = isSubmitting || locked || !pinReady || !financeReady;
      }

      function startLockoutCountdown(seconds, customMsg) {
        if (lockoutInterval) clearInterval(lockoutInterval);
        lockoutRemainingSec = Math.max(1, parseInt(seconds, 10) || 60);
        const renderTick = () => {
          const mm = String(Math.floor(lockoutRemainingSec / 60)).padStart(2, '0');
          const ss = String(lockoutRemainingSec % 60).padStart(2, '0');
          attemptsBadge.textContent = `Tạm khóa ${mm}:${ss}`;
          showError(customMsg || `Đã nhập sai quá nhiều lần. Vui lòng thử lại sau ${mm}:${ss}.`);
          updateSubmitState();
        };
        renderTick();
        lockoutInterval = setInterval(() => {
          lockoutRemainingSec -= 1;
          if (lockoutRemainingSec <= 0) {
            clearInterval(lockoutInterval);
            lockoutInterval = null;
            lockoutRemainingSec = 0;
            attemptsBadge.textContent = 'Có thể thử lại';
            showError('');
            clearSlotErrors();
            updateSubmitState();
            return;
          }
          renderTick();
        }, 1000);
      }

      function cleanupAndClose() {
        if (lockoutInterval) {
          clearInterval(lockoutInterval);
          lockoutInterval = null;
        }
        document.removeEventListener('keydown', onModalKeyDown, true);
        backdrop.remove();
        if (prevActive && typeof prevActive.focus === 'function') {
          try { prevActive.focus(); } catch (_) {}
        }
      }

      function onModalKeyDown(e) {
        if (e.key === 'Escape' && !isSubmitting) {
          e.preventDefault();
          e.stopPropagation();
          cleanupAndClose();
        }
      }

      document.addEventListener('keydown', onModalKeyDown, true);
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop && !isSubmitting) cleanupAndClose();
      });
      cancelBtn.addEventListener('click', () => {
        if (!isSubmitting) cleanupAndClose();
      });

      if (financialCheckbox) {
        financialCheckbox.addEventListener('change', updateSubmitState);
      }

      toggleVisBtn.addEventListener('click', () => {
        isPinVisible = !isPinVisible;
        slots.forEach((el) => {
          el.classList.toggle('is-masked', !isPinVisible);
        });
        toggleVisBtn.setAttribute('aria-pressed', String(isPinVisible));
        toggleVisBtn.innerHTML = isPinVisible
          ? '<i data-lucide="eye-off"></i><span>Ẩn mã</span>'
          : '<i data-lucide="eye"></i><span>Hiện mã</span>';
        renderScopedIcons(toggleVisBtn);
      });

      slots.forEach((slot, idx) => {
        slot.addEventListener('mousedown', (e) => {
          if (idx > 0 && !slot.value) {
            const firstEmpty = slots.findIndex((s) => !s.value);
            if (firstEmpty !== -1 && firstEmpty < idx) {
              e.preventDefault();
              slots[firstEmpty].focus();
            }
          }
        });
        slot.addEventListener('focus', () => {
          if (idx > 0 && !slot.value) {
            const firstEmpty = slots.findIndex((s) => !s.value);
            if (firstEmpty !== -1 && firstEmpty < idx) {
              queueMicrotask(() => { try { slots[firstEmpty].focus(); } catch (_) {} });
              return;
            }
          }
          slot.select();
        });

        slot.addEventListener('input', (e) => {
          clearSlotErrors();
          if (lockoutRemainingSec <= 0) showError('');
          const digits = String(slot.value || '').replace(/\D/g, '');
          if (!digits) {
            slot.value = '';
            slot.classList.remove('is-filled');
            updateSubmitState();
            return;
          }
          if (digits.length > 1) {
            // Người dùng dán hoặc nhập nhiều số vào 1 ô
            for (let i = 0; i < digits.length && idx + i < slots.length; i++) {
              slots[idx + i].value = digits[i];
              slots[idx + i].classList.add('is-filled');
            }
            const nextIdx = Math.min(slots.length - 1, idx + digits.length);
            slots[nextIdx].focus();
          } else {
            slot.value = digits[0];
            slot.classList.add('is-filled');
            if (idx < slots.length - 1) {
              slots[idx + 1].focus();
            }
          }
          updateSubmitState();
        });

        slot.addEventListener('keydown', (e) => {
          if (e.key === 'Backspace') {
            clearSlotErrors();
            if (slot.value) {
              slot.value = '';
              slot.classList.remove('is-filled');
              updateSubmitState();
            } else if (idx > 0) {
              e.preventDefault();
              slots[idx - 1].value = '';
              slots[idx - 1].classList.remove('is-filled');
              slots[idx - 1].focus();
              updateSubmitState();
            }
          } else if (e.key === 'ArrowLeft' && idx > 0) {
            e.preventDefault();
            slots[idx - 1].focus();
          } else if (e.key === 'ArrowRight' && idx < slots.length - 1) {
            e.preventDefault();
            slots[idx + 1].focus();
          } else if (e.key === 'Enter') {
            e.preventDefault();
            if (!submitBtn.disabled) submitBtn.click();
          }
        });

        slot.addEventListener('paste', (e) => {
          const text = (e.clipboardData || window.clipboardData)?.getData('text') || '';
          const digits = text.replace(/\D/g, '').slice(0, 6);
          if (!digits) return;
          e.preventDefault();
          clearSlotErrors();
          if (lockoutRemainingSec <= 0) showError('');
          slots.forEach((s, i) => {
            s.value = digits[i] || '';
            s.classList.toggle('is-filled', Boolean(digits[i]));
          });
          if (digits.length >= 6) {
            slots[5].focus();
          } else {
            slots[digits.length].focus();
          }
          updateSubmitState();
        });
      });

      // Đồng bộ trạng thái khóa brute-force từ máy chủ ngay khi mở modal (non-blocking)
      (async () => {
        try {
          const token = getAdminToken();
          const stRes = await fetch('/api/admin/security/delete-pin/status', {
            headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' },
            credentials: 'same-origin'
          });
          if (!stRes.ok || !document.getElementById('adminDeletePinBackdrop')) return;
          const stJson = await stRes.json();
          const st = stJson && stJson.data;
          if (!st) return;
          if (st.locked && st.retryAfterSeconds > 0) {
            startLockoutCountdown(st.retryAfterSeconds);
          } else if (typeof st.remainingAttempts === 'number') {
            attemptsBadge.textContent = `Còn ${st.remainingAttempts}/${st.maxAttempts || 5} lần thử`;
          }
        } catch (_) {}
      })();

      submitBtn.addEventListener('click', async () => {
        if (isSubmitting || submitBtn.disabled) return;
        const pin = getPinValue();
        if (!/^\d{6}$/.test(pin)) {
          triggerPinShake();
          showError('Vui lòng nhập đủ 6 chữ số xác thực.');
          return;
        }
        if (requireFinancialCheck && !(financialCheckbox && financialCheckbox.checked)) {
          showError('Vui lòng tick xác nhận rủi ro giao dịch tài chính trước khi xóa.');
          return;
        }

        isSubmitting = true;
        submitBtn.disabled = true;
        submitLabel.textContent = 'Đang xác thực & xóa...';
        showError('');

        try {
          const token = getAdminToken();
          const res = await fetch(`/api/admin/users/${encodeURIComponent(ctx.id)}`, {
            method: 'DELETE',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer ' + token,
              'Accept': 'application/json'
            },
            credentials: 'same-origin',
            body: JSON.stringify({
              pin,
              deleteComments: Boolean(deleteCommentsCheckbox && deleteCommentsCheckbox.checked),
              confirmFinancialLoss: Boolean(financialCheckbox && financialCheckbox.checked),
              reason: String(reasonInput ? reasonInput.value : '').trim()
            })
          });
          const data = await res.json().catch(() => ({}));

          if (res.ok && data.success) {
            cleanupAndClose();
            closeDrawer();
            AdminCache.clear('users_');
            AdminCache.clear('dashboard_');
            if (window._loadedUsersMap && window._loadedUsersMap[ctx.id]) {
              delete window._loadedUsersMap[ctx.id];
            }
            showToast(data.message || `Đã xóa vĩnh viễn tài khoản ${ctx.name}!`, 'success');
            if (typeof loadUsers === 'function') {
              loadUsers();
            } else if (typeof AdminCore.loadUsers === 'function') {
              AdminCore.loadUsers();
            }
            return;
          }

          if (data.code === 'FINANCIAL_CONFIRM_REQUIRED') {
            requireFinancialCheck = true;
            if (financialZone) financialZone.style.display = '';
            if (financialAmtEl && typeof data.confirmedDepositVnd === 'number') {
              financialAmtEl.textContent = VN_CURRENCY_FMT.format(data.confirmedDepositVnd);
            }
            showError(data.message || 'Tài khoản có lịch sử nạp tiền. Vui lòng tick ô xác nhận ở trên rồi thử lại.');
            return;
          }

          if (res.status === 429 || data.code === 'PIN_LOCKED') {
            triggerPinShake();
            slots.forEach((s) => { s.value = ''; s.classList.remove('is-filled'); });
            startLockoutCountdown(data.retryAfterSeconds || 900, data.message);
            return;
          }

          if (res.status === 403 && data.code === 'PIN_MISMATCH') {
            triggerPinShake();
            slots.forEach((s) => { s.value = ''; s.classList.remove('is-filled'); });
            if (typeof data.remainingAttempts === 'number') {
              attemptsBadge.textContent = `Còn ${data.remainingAttempts} lần thử`;
            }
            showError(data.message || 'Mã PIN 6 số không chính xác.');
            setTimeout(() => { try { slots[0].focus(); } catch (_) {} }, 60);
            return;
          }

          showError(data.message || 'Không thể xóa tài khoản. Vui lòng thử lại.');
        } catch (err) {
          showError('Lỗi kết nối tới máy chủ. Vui lòng thử lại.');
        } finally {
          isSubmitting = false;
          submitLabel.textContent = 'Xác Nhận Xóa Vĩnh Viễn';
          updateSubmitState();
        }
      });

      setTimeout(() => {
        try { slots[0].focus(); } catch (_) {}
      }, 40);
    },
    openTvSecurityPinModal: (opts) => {
      const cfg = opts && typeof opts === 'object' ? opts : {};
      const title = String(cfg.title || 'Xác Thực Bảo Mật Smart TV').trim();
      const subtitle = String(cfg.subtitle || 'Thao tác này có mức độ ảnh hưởng cao. Vui lòng nhập Mã PIN quản trị 6 số để tiếp tục.').trim();
      const warningText = String(cfg.warningText || '').trim();
      const confirmLabel = String(cfg.confirmLabel || 'Xác Nhận Thực Hiện').trim();
      const isDanger = cfg.danger !== false;
      const confirmIcon = String(cfg.confirmIcon || (isDanger ? 'shield-alert' : 'shield-check')).trim();
      const showReason = Boolean(cfg.showReason);
      const reasonPlaceholder = String(cfg.reasonPlaceholder || 'Lý do thực hiện (tùy chọn)...').trim();
      const defaultReason = String(cfg.defaultReason || '').trim();
      const showDuration = Boolean(cfg.showDuration);
      const defaultDuration = String(cfg.defaultDuration || 'permanent').trim();
      const targetTitle = String(cfg.targetTitle || '').trim();
      const targetMeta = String(cfg.targetMeta || '').trim();
      const targetBadge = String(cfg.targetBadge || '').trim();
      const onConfirm = typeof cfg.onConfirm === 'function' ? cfg.onConfirm : null;

      function computeDurationIso(durKey) {
        const now = Date.now();
        if (durKey === '1h') return new Date(now + 1 * 3600 * 1000).toISOString();
        if (durKey === '24h') return new Date(now + 24 * 3600 * 1000).toISOString();
        if (durKey === '7d') return new Date(now + 7 * 24 * 3600 * 1000).toISOString();
        if (durKey === '30d') return new Date(now + 30 * 24 * 3600 * 1000).toISOString();
        return null;
      }

      return new Promise((resolve) => {
        const existing = document.getElementById('adminTvSecPinBackdrop');
        if (existing) existing.remove();

        let settled = false;
        const finish = (val) => {
          if (settled) return;
          settled = true;
          resolve(val);
        };

        const backdrop = document.createElement('div');
        backdrop.id = 'adminTvSecPinBackdrop';
        backdrop.className = 'admin-confirm-backdrop open';
        backdrop.setAttribute('role', 'dialog');
        backdrop.setAttribute('aria-modal', 'true');
        backdrop.setAttribute('aria-labelledby', 'adminTvSecPinTitle');

        const badgeStyle = isDanger
          ? 'background:linear-gradient(180deg,#fff5f5 0%,#ffe4e6 100%);color:#be123c;border-color:#fda4af;box-shadow:inset 0 1px 0 rgba(255,255,255,0.85);'
          : 'background:linear-gradient(180deg,#f5f7ff 0%,#e0e7ff 100%);color:#3730a3;border-color:#a5b4fc;box-shadow:inset 0 1px 0 rgba(255,255,255,0.85);';
        const submitStyle = isDanger
          ? 'box-shadow:inset 0 1px 0 rgba(255,255,255,0.24),0 6px 16px -4px rgba(225,29,72,0.38);'
          : 'background:linear-gradient(180deg,#5d55f7 0%,#4f46e5 100%);border-color:#4338ca;box-shadow:inset 0 1px 0 rgba(255,255,255,0.24),0 6px 16px -4px rgba(79,70,229,0.36);';

        const durAccentBorder = isDanger ? '#e11d48' : '#4f46e5';
        const durAccentBg = isDanger
          ? 'linear-gradient(180deg,#fff5f5 0%,#ffe4e6 100%)'
          : 'linear-gradient(180deg,#f5f7ff 0%,#e0e7ff 100%)';
        const durAccentColor = isDanger ? '#be123c' : '#3730a3';
        const durAccentShadow = isDanger
          ? 'inset 0 1px 0 rgba(255,255,255,0.88),0 2px 8px -2px rgba(225,29,72,0.24)'
          : 'inset 0 1px 0 rgba(255,255,255,0.88),0 2px 8px -2px rgba(79,70,229,0.24)';

        const targetHtml = targetTitle ? `
          <div class="admin-pin-target-card">
            <div class="admin-pin-target-info">
              <div class="admin-pin-target-name">${sanitize(targetTitle)}</div>
              ${targetMeta ? `<div class="admin-pin-target-meta">${sanitize(targetMeta)}</div>` : ''}
            </div>
            ${targetBadge ? `<span class="admin-pin-target-xu" style="${badgeStyle}">${sanitize(targetBadge)}</span>` : ''}
          </div>
        ` : '';

        const warningHtml = warningText ? `
          <div class="admin-pin-warn-banner" style="${isDanger ? '' : 'background:linear-gradient(180deg,#fffbeb 0%,#fef3c7 100%);border-color:#fcd34d;color:#92400e;'}">
            <strong>Lưu ý bảo mật:</strong> ${sanitize(warningText)}
          </div>
        ` : '';

        const durationHtml = showDuration ? `
          <div class="admin-pin-duration-wrap" style="padding:10px 12px;border-radius:12px;background:#faf7f2;border:1px solid #e7e0d3;margin-bottom:11px;">
            <div style="font-size:11.5px;font-weight:700;color:#44403c;margin-bottom:7px;display:flex;align-items:center;gap:5px;">
              <i data-lucide="clock" style="width:13px;height:13px;color:${durAccentBorder};"></i>
              <span>Thời hạn khóa thiết bị</span>
            </div>
            <div class="admin-pin-duration-group" id="tvSecPinDurationGroup" role="radiogroup" aria-label="Thời hạn khóa" style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;">
              ${[
                { k: 'permanent', label: 'Vĩnh viễn' },
                { k: '24h', label: '24 giờ' },
                { k: '7d', label: '7 ngày' },
                { k: '30d', label: '30 ngày' }
              ].map((opt) => {
                const active = opt.k === defaultDuration;
                return `<button type="button" class="admin-pin-dur-btn${active ? ' active' : ''}" data-dur="${opt.k}" aria-pressed="${active ? 'true' : 'false'}" style="height:34px;border-radius:9px;border:1.5px solid ${active ? durAccentBorder : '#e2d8c7'};background:${active ? durAccentBg : '#ffffff'};color:${active ? durAccentColor : '#44403c'};box-shadow:${active ? durAccentShadow : 'inset 0 1px 0 rgba(255,255,255,0.9)'};font-size:11.5px;font-weight:700;cursor:pointer;transition:all 0.14s ease;">${opt.label}</button>`;
              }).join('')}
            </div>
          </div>
        ` : '';

        const pinNonce = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        const reasonHtml = showReason ? `
          <input type="text" id="tvSecPinReasonInput" name="tv_audit_note_${pinNonce}" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" class="admin-pin-reason-input" maxlength="280" placeholder="${sanitize(reasonPlaceholder)}" value="${sanitize(defaultReason)}">
        ` : '';

        backdrop.innerHTML = `
          <div class="admin-pin-modal-box">
            <div class="admin-pin-modal-head">
              <div class="admin-pin-icon-badge" style="${badgeStyle}">
                <i data-lucide="${sanitize(confirmIcon)}"></i>
              </div>
              <div style="flex:1;min-width:0;">
                <h3 class="admin-pin-title" id="adminTvSecPinTitle">${sanitize(title)}</h3>
                <p class="admin-pin-subtitle">${sanitize(subtitle)}</p>
              </div>
            </div>

            ${targetHtml}
            ${warningHtml}
            ${durationHtml}
            ${reasonHtml}

            <div class="admin-pin-section">
              <div class="admin-pin-section-head">
                <span class="admin-pin-label">
                  <i data-lucide="key-round"></i>
                  Nhập Mã Xác Thực 6 Số (PIN)
                </span>
                <button type="button" class="admin-pin-toggle-btn" id="tvSecPinToggleVis" aria-pressed="false">
                  <i data-lucide="eye"></i>
                  <span>Hiện mã</span>
                </button>
              </div>

              <div class="admin-pin-slots" id="tvSecPinSlots" role="group" aria-label="Mã PIN xác thực 6 chữ số">
                <input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" name="tv_pin_0_${pinNonce}" class="admin-pin-slot is-masked" data-pin-idx="0" aria-label="Chữ số thứ 1">
                <input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" name="tv_pin_1_${pinNonce}" class="admin-pin-slot is-masked" data-pin-idx="1" aria-label="Chữ số thứ 2">
                <input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" name="tv_pin_2_${pinNonce}" class="admin-pin-slot is-masked" data-pin-idx="2" aria-label="Chữ số thứ 3">
                <input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" name="tv_pin_3_${pinNonce}" class="admin-pin-slot is-masked" data-pin-idx="3" aria-label="Chữ số thứ 4">
                <input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" name="tv_pin_4_${pinNonce}" class="admin-pin-slot is-masked" data-pin-idx="4" aria-label="Chữ số thứ 5">
                <input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" name="tv_pin_5_${pinNonce}" class="admin-pin-slot is-masked" data-pin-idx="5" aria-label="Chữ số thứ 6">
              </div>

              <div class="admin-pin-hint">
                <span>Hỗ trợ dán trực tiếp 6 số &middot; Xác thực an toàn phía máy chủ</span>
                <span id="tvSecPinAttemptsBadge">Tối đa 5 lần thử</span>
              </div>

              <div class="admin-pin-error-bar" id="tvSecPinErrorBar" role="alert">
                <i data-lucide="alert-circle"></i>
                <span id="tvSecPinErrorText"></span>
              </div>
            </div>

            <div class="admin-pin-actions">
              <button type="button" class="btn btn-outline" id="tvSecPinCancelBtn">Hủy bỏ</button>
              <button type="button" class="admin-pin-submit-btn" id="tvSecPinSubmitBtn" style="${submitStyle}" disabled>
                <i data-lucide="${sanitize(confirmIcon)}"></i>
                <span id="tvSecPinSubmitLabel">${sanitize(confirmLabel)}</span>
              </button>
            </div>
          </div>
        `;

        document.body.appendChild(backdrop);
        renderScopedIcons(backdrop);

        const slotsWrap = backdrop.querySelector('#tvSecPinSlots');
        const slots = Array.from(backdrop.querySelectorAll('.admin-pin-slot'));
        const toggleVisBtn = backdrop.querySelector('#tvSecPinToggleVis');
        const cancelBtn = backdrop.querySelector('#tvSecPinCancelBtn');
        const submitBtn = backdrop.querySelector('#tvSecPinSubmitBtn');
        const submitLabel = backdrop.querySelector('#tvSecPinSubmitLabel');
        const errorBar = backdrop.querySelector('#tvSecPinErrorBar');
        const errorText = backdrop.querySelector('#tvSecPinErrorText');
        const attemptsBadge = backdrop.querySelector('#tvSecPinAttemptsBadge');
        const reasonInput = backdrop.querySelector('#tvSecPinReasonInput');
        const durBtns = Array.from(backdrop.querySelectorAll('.admin-pin-dur-btn'));

        let selectedDuration = defaultDuration;
        let isPinVisible = false;
        let isSubmitting = false;
        let lockoutRemainingSec = 0;
        let lockoutInterval = null;
        const prevActive = document.activeElement;

        function applyDurBtnStyle(b, on) {
          b.classList.toggle('active', on);
          b.setAttribute('aria-pressed', String(on));
          b.style.borderColor = on ? durAccentBorder : '#e2d8c7';
          b.style.background = on ? durAccentBg : '#ffffff';
          b.style.color = on ? durAccentColor : '#44403c';
          b.style.boxShadow = on ? durAccentShadow : 'inset 0 1px 0 rgba(255,255,255,0.9)';
        }

        durBtns.forEach((btn) => {
          btn.addEventListener('click', () => {
            selectedDuration = btn.getAttribute('data-dur') || 'permanent';
            durBtns.forEach((b) => applyDurBtnStyle(b, b === btn));
          });
          btn.addEventListener('mouseenter', () => {
            if (!btn.classList.contains('active')) {
              btn.style.borderColor = '#cfc3ae';
              btn.style.background = '#fdfaf4';
            }
          });
          btn.addEventListener('mouseleave', () => {
            if (!btn.classList.contains('active')) {
              applyDurBtnStyle(btn, false);
            }
          });
        });

        function getPinValue() {
          return slots.map((el) => String(el.value || '').replace(/\D/g, '').slice(0, 1)).join('');
        }

        function showError(msg) {
          if (!msg) {
            errorBar.classList.remove('show');
            errorText.textContent = '';
            return;
          }
          errorText.textContent = msg;
          errorBar.classList.add('show');
        }

        function clearSlotErrors() {
          slots.forEach((s) => s.classList.remove('is-error'));
        }

        function triggerPinShake() {
          slotsWrap.classList.remove('is-shaking');
          void slotsWrap.offsetWidth;
          slotsWrap.classList.add('is-shaking');
          slots.forEach((s) => s.classList.add('is-error'));
        }

        function updateSubmitState() {
          const pinReady = /^\d{6}$/.test(getPinValue());
          submitBtn.disabled = isSubmitting || lockoutRemainingSec > 0 || !pinReady;
        }

        function startLockoutCountdown(seconds, customMsg) {
          if (lockoutInterval) clearInterval(lockoutInterval);
          lockoutRemainingSec = Math.max(1, parseInt(seconds, 10) || 60);
          const renderTick = () => {
            const mm = String(Math.floor(lockoutRemainingSec / 60)).padStart(2, '0');
            const ss = String(lockoutRemainingSec % 60).padStart(2, '0');
            attemptsBadge.textContent = `Tạm khóa ${mm}:${ss}`;
            showError(customMsg || `Đã nhập sai quá nhiều lần. Vui lòng thử lại sau ${mm}:${ss}.`);
            updateSubmitState();
          };
          renderTick();
          lockoutInterval = setInterval(() => {
            lockoutRemainingSec -= 1;
            if (lockoutRemainingSec <= 0) {
              clearInterval(lockoutInterval);
              lockoutInterval = null;
              lockoutRemainingSec = 0;
              attemptsBadge.textContent = 'Có thể thử lại';
              showError('');
              clearSlotErrors();
              updateSubmitState();
              return;
            }
            renderTick();
          }, 1000);
        }

        function cleanupAndClose(resultVal) {
          if (lockoutInterval) {
            clearInterval(lockoutInterval);
            lockoutInterval = null;
          }
          document.removeEventListener('keydown', onModalKeyDown, true);
          backdrop.remove();
          if (prevActive && typeof prevActive.focus === 'function') {
            try { prevActive.focus(); } catch (_) {}
          }
          finish(resultVal !== undefined ? resultVal : null);
        }

        function onModalKeyDown(e) {
          if (e.key === 'Escape' && !isSubmitting) {
            e.preventDefault();
            e.stopPropagation();
            cleanupAndClose(null);
          }
        }

        document.addEventListener('keydown', onModalKeyDown, true);
        backdrop.addEventListener('click', (e) => {
          if (e.target === backdrop && !isSubmitting) cleanupAndClose(null);
        });
        cancelBtn.addEventListener('click', () => {
          if (!isSubmitting) cleanupAndClose(null);
        });

        toggleVisBtn.addEventListener('click', () => {
          isPinVisible = !isPinVisible;
          slots.forEach((el) => { el.classList.toggle('is-masked', !isPinVisible); });
          toggleVisBtn.setAttribute('aria-pressed', String(isPinVisible));
          toggleVisBtn.innerHTML = isPinVisible
            ? '<i data-lucide="eye-off"></i><span>Ẩn mã</span>'
            : '<i data-lucide="eye"></i><span>Hiện mã</span>';
          renderScopedIcons(toggleVisBtn);
        });

        slots.forEach((slot, idx) => {
          slot.addEventListener('mousedown', (e) => {
            if (idx > 0 && !slot.value) {
              const firstEmpty = slots.findIndex((s) => !s.value);
              if (firstEmpty !== -1 && firstEmpty < idx) {
                e.preventDefault();
                slots[firstEmpty].focus();
              }
            }
          });
          slot.addEventListener('focus', () => {
            if (idx > 0 && !slot.value) {
              const firstEmpty = slots.findIndex((s) => !s.value);
              if (firstEmpty !== -1 && firstEmpty < idx) {
                queueMicrotask(() => { try { slots[firstEmpty].focus(); } catch (_) {} });
                return;
              }
            }
            slot.select();
          });
          slot.addEventListener('input', () => {
            clearSlotErrors();
            if (lockoutRemainingSec <= 0) showError('');
            const digits = String(slot.value || '').replace(/\D/g, '');
            if (!digits) {
              slot.value = '';
              slot.classList.remove('is-filled');
              updateSubmitState();
              return;
            }
            if (digits.length > 1) {
              for (let i = 0; i < digits.length && idx + i < slots.length; i++) {
                slots[idx + i].value = digits[i];
                slots[idx + i].classList.add('is-filled');
              }
              slots[Math.min(slots.length - 1, idx + digits.length)].focus();
            } else {
              slot.value = digits[0];
              slot.classList.add('is-filled');
              if (idx < slots.length - 1) slots[idx + 1].focus();
            }
            updateSubmitState();
          });
          slot.addEventListener('keydown', (e) => {
            if (e.key === 'Backspace') {
              clearSlotErrors();
              if (slot.value) {
                slot.value = '';
                slot.classList.remove('is-filled');
                updateSubmitState();
              } else if (idx > 0) {
                e.preventDefault();
                slots[idx - 1].value = '';
                slots[idx - 1].classList.remove('is-filled');
                slots[idx - 1].focus();
                updateSubmitState();
              }
            } else if (e.key === 'ArrowLeft' && idx > 0) {
              e.preventDefault();
              slots[idx - 1].focus();
            } else if (e.key === 'ArrowRight' && idx < slots.length - 1) {
              e.preventDefault();
              slots[idx + 1].focus();
            } else if (e.key === 'Enter') {
              e.preventDefault();
              if (!submitBtn.disabled) submitBtn.click();
            }
          });
          slot.addEventListener('paste', (e) => {
            const text = (e.clipboardData || window.clipboardData)?.getData('text') || '';
            const digits = text.replace(/\D/g, '').slice(0, 6);
            if (!digits) return;
            e.preventDefault();
            clearSlotErrors();
            if (lockoutRemainingSec <= 0) showError('');
            slots.forEach((s, i) => {
              s.value = digits[i] || '';
              s.classList.toggle('is-filled', Boolean(digits[i]));
            });
            slots[digits.length >= 6 ? 5 : digits.length].focus();
            updateSubmitState();
          });
        });

        (async () => {
          try {
            const token = getAdminToken();
            const headers = { 'Accept': 'application/json' };
            if (token) headers['Authorization'] = 'Bearer ' + token;
            const stRes = await fetch('/api/admin/security/delete-pin/status', {
              headers,
              credentials: 'same-origin'
            });
            if (!stRes.ok || !document.getElementById('adminTvSecPinBackdrop')) return;
            const stJson = await stRes.json();
            const st = stJson && stJson.data;
            if (!st) return;
            if (st.locked && st.retryAfterSeconds > 0) {
              startLockoutCountdown(st.retryAfterSeconds);
            } else if (typeof st.remainingAttempts === 'number') {
              attemptsBadge.textContent = `Còn ${st.remainingAttempts}/${st.maxAttempts || 5} lần thử`;
            }
          } catch (_) {}
        })();

        submitBtn.addEventListener('click', async () => {
          if (isSubmitting || submitBtn.disabled) return;
          const pin = getPinValue();
          if (!/^\d{6}$/.test(pin)) {
            triggerPinShake();
            showError('Vui lòng nhập đủ 6 chữ số xác thực.');
            return;
          }
          const reason = showReason ? String(reasonInput ? reasonInput.value : '').trim() : '';
          const expiresAt = showDuration ? computeDurationIso(selectedDuration) : null;

          if (!onConfirm) {
            cleanupAndClose({ pin, reason, expiresAt, duration: selectedDuration });
            return;
          }

          isSubmitting = true;
          submitBtn.disabled = true;
          submitLabel.textContent = 'Đang xác thực...';
          showError('');

          try {
            const resp = await onConfirm({ pin, reason, expiresAt, duration: selectedDuration });
            const status = Number(resp?.status || (resp?.ok ? 200 : 400));
            const data = (resp && typeof resp === 'object' && 'data' in resp) ? (resp.data || {}) : (resp || {});
            const succeeded = resp && typeof resp === 'object' && 'ok' in resp
              ? Boolean(resp.ok && data.success !== false)
              : Boolean(data && data.success !== false);

            if (succeeded) {
              cleanupAndClose({ pin, reason, expiresAt, duration: selectedDuration, data });
              return;
            }

            if (status === 429 || data.code === 'PIN_LOCKED') {
              triggerPinShake();
              slots.forEach((s) => { s.value = ''; s.classList.remove('is-filled'); });
              startLockoutCountdown(data.retryAfterSeconds || 900, data.message);
              return;
            }

            if (status === 403 && (data.code === 'INVALID_PIN' || data.code === 'PIN_MISMATCH') || data.code === 'INVALID_PIN' || data.code === 'PIN_MISMATCH') {
              triggerPinShake();
              slots.forEach((s) => { s.value = ''; s.classList.remove('is-filled'); });
              if (typeof data.remainingAttempts === 'number') {
                attemptsBadge.textContent = `Còn ${data.remainingAttempts} lần thử`;
              }
              showError(data.message || 'Mã PIN 6 số không chính xác.');
              setTimeout(() => { try { slots[0].focus(); } catch (_) {} }, 60);
              return;
            }

            if (status === 400 && data.code === 'PIN_REQUIRED') {
              triggerPinShake();
              showError(data.message || 'Thao tác này bắt buộc nhập Mã PIN 6 số.');
              setTimeout(() => { try { slots[0].focus(); } catch (_) {} }, 60);
              return;
            }

            showError(data.message || 'Không thể thực hiện thao tác. Vui lòng thử lại.');
          } catch (err) {
            showError((err && err.message) || 'Lỗi kết nối máy chủ. Vui lòng thử lại.');
          } finally {
            isSubmitting = false;
            submitLabel.textContent = confirmLabel;
            updateSubmitState();
          }
        });

        setTimeout(() => { try { slots[0].focus(); } catch (_) {} }, 40);
      });
    },
    openBanTvDevicePinModal: (deviceCtx, onSuccess) => {
      const ctx = deviceCtx && typeof deviceCtx === 'object' ? deviceCtx : {};
      const tvId = String(ctx.tvId || ctx.tv_id || '').trim();
      if (!tvId) {
        showToast('Thiếu mã thiết bị TV (tv_id) để khóa cứng.', 'error');
        return;
      }

      const existing = document.getElementById('adminBanTvPinBackdrop');
      if (existing) existing.remove();

      const deviceName = String(ctx.deviceName || ctx.device_name || 'Smart TV').trim();
      const brandModel = [ctx.brand && ctx.brand !== 'Unknown' ? ctx.brand : '', ctx.model || ''].filter(Boolean).join(' ') || 'Smart TV';

      function computeBanExpiresIso(durKey) {
        const now = Date.now();
        if (durKey === '24h') return new Date(now + 24 * 3600 * 1000).toISOString();
        if (durKey === '7d') return new Date(now + 7 * 24 * 3600 * 1000).toISOString();
        if (durKey === '30d') return new Date(now + 30 * 24 * 3600 * 1000).toISOString();
        return null;
      }

      const backdrop = document.createElement('div');
      backdrop.id = 'adminBanTvPinBackdrop';
      backdrop.className = 'admin-confirm-backdrop open';
      backdrop.setAttribute('role', 'dialog');
      backdrop.setAttribute('aria-modal', 'true');
      backdrop.setAttribute('aria-labelledby', 'adminBanTvPinTitle');

      backdrop.innerHTML = `
        <div class="admin-pin-modal-box">
          <div class="admin-pin-modal-head">
            <div class="admin-pin-icon-badge">
              <i data-lucide="shield-ban"></i>
            </div>
            <div style="flex:1;min-width:0;">
              <h3 class="admin-pin-title" id="adminBanTvPinTitle">Xác Thực Khóa Cứng Thiết Bị Smart TV</h3>
              <p class="admin-pin-subtitle">Thiết bị bị khóa sẽ bị đăng xuất ngay lập tức và chặn mọi lượt ghép QR / đăng nhập mới trong thời hạn đã chọn. Bắt buộc xác thực PIN 6 số.</p>
            </div>
          </div>

          <div class="admin-pin-target-card">
            <div class="admin-pin-target-info">
              <div class="admin-pin-target-name">${sanitize(deviceName)}</div>
              <div class="admin-pin-target-meta">${sanitize(brandModel)} &middot; TV ID: ${sanitize(tvId)}</div>
            </div>
            <span class="admin-pin-target-xu" style="background:linear-gradient(180deg,#fff5f5 0%,#ffe4e6 100%);color:#be123c;border-color:#fda4af;box-shadow:inset 0 1px 0 rgba(255,255,255,0.85);">KHÓA TV</span>
          </div>

          <div class="admin-pin-duration-wrap" style="padding:10px 12px;border-radius:12px;background:#faf7f2;border:1px solid #e7e0d3;margin-bottom:11px;">
            <div style="font-size:11.5px;font-weight:700;color:#44403c;margin-bottom:7px;display:flex;align-items:center;gap:5px;">
              <i data-lucide="clock" style="width:13px;height:13px;color:#e11d48;"></i>
              <span>Thời hạn khóa thiết bị</span>
            </div>
            <div class="admin-pin-duration-group" id="banTvPinDurationGroup" role="radiogroup" aria-label="Thời hạn khóa thiết bị" style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;">
              <button type="button" class="admin-pin-dur-btn active" data-dur="permanent" aria-pressed="true" style="height:34px;border-radius:9px;border:1.5px solid #e11d48;background:linear-gradient(180deg,#fff5f5 0%,#ffe4e6 100%);color:#be123c;box-shadow:inset 0 1px 0 rgba(255,255,255,0.88),0 2px 8px -2px rgba(225,29,72,0.24);font-size:11.5px;font-weight:700;cursor:pointer;transition:all 0.14s ease;">Vĩnh viễn</button>
              <button type="button" class="admin-pin-dur-btn" data-dur="24h" aria-pressed="false" style="height:34px;border-radius:9px;border:1.5px solid #e2d8c7;background:#ffffff;color:#44403c;box-shadow:inset 0 1px 0 rgba(255,255,255,0.9);font-size:11.5px;font-weight:700;cursor:pointer;transition:all 0.14s ease;">24 giờ</button>
              <button type="button" class="admin-pin-dur-btn" data-dur="7d" aria-pressed="false" style="height:34px;border-radius:9px;border:1.5px solid #e2d8c7;background:#ffffff;color:#44403c;box-shadow:inset 0 1px 0 rgba(255,255,255,0.9);font-size:11.5px;font-weight:700;cursor:pointer;transition:all 0.14s ease;">7 ngày</button>
              <button type="button" class="admin-pin-dur-btn" data-dur="30d" aria-pressed="false" style="height:34px;border-radius:9px;border:1.5px solid #e2d8c7;background:#ffffff;color:#44403c;box-shadow:inset 0 1px 0 rgba(255,255,255,0.9);font-size:11.5px;font-weight:700;cursor:pointer;transition:all 0.14s ease;">30 ngày</button>
            </div>
          </div>

          <input type="text" id="banTvPinReasonInput" name="ban_audit_note_${Date.now().toString(36)}" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" class="admin-pin-reason-input" maxlength="280" placeholder="Lý do khóa thiết bị (VD: Chia sẻ VIP trái phép, spam mã QR...)" value="${sanitize(ctx.defaultReason || '')}">

          <div class="admin-pin-section">
            <div class="admin-pin-section-head">
              <span class="admin-pin-label">
                <i data-lucide="key-round"></i>
                Nhập Mã Xác Thực 6 Số (PIN)
              </span>
              <button type="button" class="admin-pin-toggle-btn" id="banTvPinToggleVis" aria-pressed="false">
                <i data-lucide="eye"></i>
                <span>Hiện mã</span>
              </button>
            </div>

            <div class="admin-pin-slots" id="banTvPinSlots" role="group" aria-label="Mã PIN xác thực 6 chữ số">
              <input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" name="ban_pin_0_${Date.now().toString(36)}" class="admin-pin-slot is-masked" data-pin-idx="0" aria-label="Chữ số thứ 1">
              <input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" name="ban_pin_1_${Date.now().toString(36)}" class="admin-pin-slot is-masked" data-pin-idx="1" aria-label="Chữ số thứ 2">
              <input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" name="ban_pin_2_${Date.now().toString(36)}" class="admin-pin-slot is-masked" data-pin-idx="2" aria-label="Chữ số thứ 3">
              <input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" name="ban_pin_3_${Date.now().toString(36)}" class="admin-pin-slot is-masked" data-pin-idx="3" aria-label="Chữ số thứ 4">
              <input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" name="ban_pin_4_${Date.now().toString(36)}" class="admin-pin-slot is-masked" data-pin-idx="4" aria-label="Chữ số thứ 5">
              <input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" name="ban_pin_5_${Date.now().toString(36)}" class="admin-pin-slot is-masked" data-pin-idx="5" aria-label="Chữ số thứ 6">
            </div>

            <div class="admin-pin-hint">
              <span>Hỗ trợ dán trực tiếp 6 số &middot; Xác thực an toàn phía máy chủ</span>
              <span id="banTvPinAttemptsBadge">Tối đa 5 lần thử</span>
            </div>

            <div class="admin-pin-error-bar" id="banTvPinErrorBar" role="alert">
              <i data-lucide="alert-circle"></i>
              <span id="banTvPinErrorText"></span>
            </div>
          </div>

          <div class="admin-pin-actions">
            <button type="button" class="btn btn-outline" id="banTvPinCancelBtn">Hủy bỏ</button>
            <button type="button" class="admin-pin-submit-btn" id="banTvPinSubmitBtn" disabled>
              <i data-lucide="shield-ban"></i>
              <span id="banTvPinSubmitLabel">Xác Nhận Khóa Cứng TV</span>
            </button>
          </div>
        </div>
      `;

      document.body.appendChild(backdrop);
      renderScopedIcons(backdrop);

      const slotsWrap = backdrop.querySelector('#banTvPinSlots');
      const slots = Array.from(backdrop.querySelectorAll('.admin-pin-slot'));
      const toggleVisBtn = backdrop.querySelector('#banTvPinToggleVis');
      const cancelBtn = backdrop.querySelector('#banTvPinCancelBtn');
      const submitBtn = backdrop.querySelector('#banTvPinSubmitBtn');
      const submitLabel = backdrop.querySelector('#banTvPinSubmitLabel');
      const errorBar = backdrop.querySelector('#banTvPinErrorBar');
      const errorText = backdrop.querySelector('#banTvPinErrorText');
      const attemptsBadge = backdrop.querySelector('#banTvPinAttemptsBadge');
      const reasonInput = backdrop.querySelector('#banTvPinReasonInput');
      const durBtns = Array.from(backdrop.querySelectorAll('#banTvPinDurationGroup .admin-pin-dur-btn'));

      let selectedBanDuration = 'permanent';
      let isPinVisible = false;
      let isSubmitting = false;
      let lockoutRemainingSec = 0;
      let lockoutInterval = null;
      const prevActive = document.activeElement;

      function applyBanDurStyle(b, on) {
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', String(on));
        b.style.borderColor = on ? '#e11d48' : '#e2d8c7';
        b.style.background = on ? 'linear-gradient(180deg,#fff5f5 0%,#ffe4e6 100%)' : '#ffffff';
        b.style.color = on ? '#be123c' : '#44403c';
        b.style.boxShadow = on
          ? 'inset 0 1px 0 rgba(255,255,255,0.88),0 2px 8px -2px rgba(225,29,72,0.24)'
          : 'inset 0 1px 0 rgba(255,255,255,0.9)';
      }

      durBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          selectedBanDuration = btn.getAttribute('data-dur') || 'permanent';
          durBtns.forEach((b) => applyBanDurStyle(b, b === btn));
        });
        btn.addEventListener('mouseenter', () => {
          if (!btn.classList.contains('active')) {
            btn.style.borderColor = '#cfc3ae';
            btn.style.background = '#fdfaf4';
          }
        });
        btn.addEventListener('mouseleave', () => {
          if (!btn.classList.contains('active')) {
            applyBanDurStyle(btn, false);
          }
        });
      });

      function getPinValue() {
        return slots.map((el) => String(el.value || '').replace(/\D/g, '').slice(0, 1)).join('');
      }

      function showError(msg) {
        if (!msg) {
          errorBar.classList.remove('show');
          errorText.textContent = '';
          return;
        }
        errorText.textContent = msg;
        errorBar.classList.add('show');
      }

      function clearSlotErrors() {
        slots.forEach((s) => s.classList.remove('is-error'));
      }

      function triggerPinShake() {
        slotsWrap.classList.remove('is-shaking');
        void slotsWrap.offsetWidth;
        slotsWrap.classList.add('is-shaking');
        slots.forEach((s) => s.classList.add('is-error'));
      }

      function updateSubmitState() {
        const pinReady = /^\d{6}$/.test(getPinValue());
        submitBtn.disabled = isSubmitting || lockoutRemainingSec > 0 || !pinReady;
      }

      function startLockoutCountdown(seconds, customMsg) {
        if (lockoutInterval) clearInterval(lockoutInterval);
        lockoutRemainingSec = Math.max(1, parseInt(seconds, 10) || 60);
        const renderTick = () => {
          const mm = String(Math.floor(lockoutRemainingSec / 60)).padStart(2, '0');
          const ss = String(lockoutRemainingSec % 60).padStart(2, '0');
          attemptsBadge.textContent = `Tạm khóa ${mm}:${ss}`;
          showError(customMsg || `Đã nhập sai quá nhiều lần. Vui lòng thử lại sau ${mm}:${ss}.`);
          updateSubmitState();
        };
        renderTick();
        lockoutInterval = setInterval(() => {
          lockoutRemainingSec -= 1;
          if (lockoutRemainingSec <= 0) {
            clearInterval(lockoutInterval);
            lockoutInterval = null;
            lockoutRemainingSec = 0;
            attemptsBadge.textContent = 'Có thể thử lại';
            showError('');
            clearSlotErrors();
            updateSubmitState();
            return;
          }
          renderTick();
        }, 1000);
      }

      function cleanupAndClose() {
        if (lockoutInterval) {
          clearInterval(lockoutInterval);
          lockoutInterval = null;
        }
        document.removeEventListener('keydown', onModalKeyDown, true);
        backdrop.remove();
        if (prevActive && typeof prevActive.focus === 'function') {
          try { prevActive.focus(); } catch (_) {}
        }
      }

      function onModalKeyDown(e) {
        if (e.key === 'Escape' && !isSubmitting) {
          e.preventDefault();
          e.stopPropagation();
          cleanupAndClose();
        }
      }

      document.addEventListener('keydown', onModalKeyDown, true);
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop && !isSubmitting) cleanupAndClose();
      });
      cancelBtn.addEventListener('click', () => {
        if (!isSubmitting) cleanupAndClose();
      });

      toggleVisBtn.addEventListener('click', () => {
        isPinVisible = !isPinVisible;
        slots.forEach((el) => { el.classList.toggle('is-masked', !isPinVisible); });
        toggleVisBtn.setAttribute('aria-pressed', String(isPinVisible));
        toggleVisBtn.innerHTML = isPinVisible
          ? '<i data-lucide="eye-off"></i><span>Ẩn mã</span>'
          : '<i data-lucide="eye"></i><span>Hiện mã</span>';
        renderScopedIcons(toggleVisBtn);
      });

      slots.forEach((slot, idx) => {
        slot.addEventListener('mousedown', (e) => {
          if (idx > 0 && !slot.value) {
            const firstEmpty = slots.findIndex((s) => !s.value);
            if (firstEmpty !== -1 && firstEmpty < idx) {
              e.preventDefault();
              slots[firstEmpty].focus();
            }
          }
        });
        slot.addEventListener('focus', () => {
          if (idx > 0 && !slot.value) {
            const firstEmpty = slots.findIndex((s) => !s.value);
            if (firstEmpty !== -1 && firstEmpty < idx) {
              queueMicrotask(() => { try { slots[firstEmpty].focus(); } catch (_) {} });
              return;
            }
          }
          slot.select();
        });
        slot.addEventListener('input', () => {
          clearSlotErrors();
          if (lockoutRemainingSec <= 0) showError('');
          const digits = String(slot.value || '').replace(/\D/g, '');
          if (!digits) {
            slot.value = '';
            slot.classList.remove('is-filled');
            updateSubmitState();
            return;
          }
          if (digits.length > 1) {
            for (let i = 0; i < digits.length && idx + i < slots.length; i++) {
              slots[idx + i].value = digits[i];
              slots[idx + i].classList.add('is-filled');
            }
            slots[Math.min(slots.length - 1, idx + digits.length)].focus();
          } else {
            slot.value = digits[0];
            slot.classList.add('is-filled');
            if (idx < slots.length - 1) slots[idx + 1].focus();
          }
          updateSubmitState();
        });
        slot.addEventListener('keydown', (e) => {
          if (e.key === 'Backspace') {
            clearSlotErrors();
            if (slot.value) {
              slot.value = '';
              slot.classList.remove('is-filled');
              updateSubmitState();
            } else if (idx > 0) {
              e.preventDefault();
              slots[idx - 1].value = '';
              slots[idx - 1].classList.remove('is-filled');
              slots[idx - 1].focus();
              updateSubmitState();
            }
          } else if (e.key === 'ArrowLeft' && idx > 0) {
            e.preventDefault();
            slots[idx - 1].focus();
          } else if (e.key === 'ArrowRight' && idx < slots.length - 1) {
            e.preventDefault();
            slots[idx + 1].focus();
          } else if (e.key === 'Enter') {
            e.preventDefault();
            if (!submitBtn.disabled) submitBtn.click();
          }
        });
        slot.addEventListener('paste', (e) => {
          const text = (e.clipboardData || window.clipboardData)?.getData('text') || '';
          const digits = text.replace(/\D/g, '').slice(0, 6);
          if (!digits) return;
          e.preventDefault();
          clearSlotErrors();
          if (lockoutRemainingSec <= 0) showError('');
          slots.forEach((s, i) => {
            s.value = digits[i] || '';
            s.classList.toggle('is-filled', Boolean(digits[i]));
          });
          slots[digits.length >= 6 ? 5 : digits.length].focus();
          updateSubmitState();
        });
      });

      (async () => {
        try {
          const token = getAdminToken();
          const stRes = await fetch('/api/admin/security/delete-pin/status', {
            headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' },
            credentials: 'same-origin'
          });
          if (!stRes.ok || !document.getElementById('adminBanTvPinBackdrop')) return;
          const stJson = await stRes.json();
          const st = stJson && stJson.data;
          if (!st) return;
          if (st.locked && st.retryAfterSeconds > 0) {
            startLockoutCountdown(st.retryAfterSeconds);
          } else if (typeof st.remainingAttempts === 'number') {
            attemptsBadge.textContent = `Còn ${st.remainingAttempts}/${st.maxAttempts || 5} lần thử`;
          }
        } catch (_) {}
      })();

      submitBtn.addEventListener('click', async () => {
        if (isSubmitting || submitBtn.disabled) return;
        const pin = getPinValue();
        if (!/^\d{6}$/.test(pin)) {
          triggerPinShake();
          showError('Vui lòng nhập đủ 6 chữ số xác thực.');
          return;
        }
        isSubmitting = true;
        submitBtn.disabled = true;
        submitLabel.textContent = 'Đang xác thực & khóa...';
        showError('');

        try {
          const token = getAdminToken();
          const expiresAt = computeBanExpiresIso(selectedBanDuration);
          const res = await fetch(`/api/admin/tv/devices/${encodeURIComponent(tvId)}/ban`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer ' + token,
              'Accept': 'application/json'
            },
            credentials: 'same-origin',
            body: JSON.stringify({
              pin,
              reason: String(reasonInput ? reasonInput.value : '').trim() || 'Vi phạm chính sách sử dụng Smart TV',
              expiresAt,
              hardwareId: ctx.hardwareId || ctx.hardware_id || '',
              deviceName,
              brand: ctx.brand || '',
              model: ctx.model || '',
              ip: ctx.ip || ctx.ip_address || ''
            })
          });
          const data = await res.json().catch(() => ({}));

          if (res.ok && data.success) {
            cleanupAndClose();
            showToast(formatTvRealtimeToast(data.message || `Đã khóa cứng thiết bị "${deviceName}"!`, data.deliveredCount), 'warning');
            if (typeof onSuccess === 'function') onSuccess(data);
            return;
          }

          if (res.status === 429 || data.code === 'PIN_LOCKED') {
            triggerPinShake();
            slots.forEach((s) => { s.value = ''; s.classList.remove('is-filled'); });
            startLockoutCountdown(data.retryAfterSeconds || 900, data.message);
            return;
          }

          if ((res.status === 403 && (data.code === 'INVALID_PIN' || data.code === 'PIN_MISMATCH')) || data.code === 'INVALID_PIN' || data.code === 'PIN_MISMATCH') {
            triggerPinShake();
            slots.forEach((s) => { s.value = ''; s.classList.remove('is-filled'); });
            if (typeof data.remainingAttempts === 'number') {
              attemptsBadge.textContent = `Còn ${data.remainingAttempts} lần thử`;
            }
            showError(data.message || 'Mã PIN 6 số không chính xác.');
            setTimeout(() => { try { slots[0].focus(); } catch (_) {} }, 60);
            return;
          }

          if (res.status === 400 && data.code === 'PIN_REQUIRED') {
            triggerPinShake();
            showError(data.message || 'Khóa cứng thiết bị Smart TV yêu cầu nhập Mã PIN 6 số.');
            setTimeout(() => { try { slots[0].focus(); } catch (_) {} }, 60);
            return;
          }

          showError(data.message || 'Không thể khóa thiết bị Smart TV.');
        } catch (err) {
          showError('Lỗi kết nối máy chủ. Vui lòng thử lại.');
        } finally {
          isSubmitting = false;
          submitLabel.textContent = 'Xác Nhận Khóa Cứng TV';
          updateSubmitState();
        }
      });

      setTimeout(() => { try { slots[0].focus(); } catch (_) {} }, 40);
    },
    revokeTvSessionQuick: async (sessionId, deviceName, onSuccess) => {
      if (!sessionId) return;
      const ok = await showConfirmDialog({
        title: 'Đăng xuất Smart TV từ xa',
        message: `Xác nhận đăng xuất ngay lập tức thiết bị "${deviceName || sessionId}"? Người xem trên TV sẽ cần đăng nhập lại.`,
        confirmText: 'Đăng xuất TV',
        cancelText: 'Hủy',
        danger: true
      });
      if (!ok) return;
      try {
        const token = getAdminToken();
        const res = await fetch(`/api/admin/tv/sessions/${encodeURIComponent(sessionId)}/revoke`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + token,
            'Accept': 'application/json'
          },
          credentials: 'same-origin',
          body: JSON.stringify({ reason: 'admin_revoked' })
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success) {
          showToast(formatTvRealtimeToast(data.message || 'Đã đăng xuất Smart TV thành công!', data.deliveredCount), 'success');
          if (typeof onSuccess === 'function') onSuccess(data);
        } else {
          showToast(data.message || 'Không thể đăng xuất Smart TV.', 'error');
        }
      } catch (e) {
        showToast('Lỗi kết nối máy chủ.', 'error');
      }
    },
    unbanTvDeviceQuick: async (tvIdOrBanId, deviceName, onSuccess) => {
      if (!tvIdOrBanId) return;
      const modalRes = await window.AdminCore.openTvSecurityPinModal({
        title: 'Xác Thực Mở Khóa Thiết Bị Smart TV',
        subtitle: `Mở khóa thiết bị "${deviceName || tvIdOrBanId}" để cho phép ghép mã QR và đăng nhập lại.`,
        targetTitle: deviceName || tvIdOrBanId,
        targetMeta: `TV ID / Mã khóa: ${tvIdOrBanId}`,
        targetBadge: 'MỞ KHÓA TV',
        confirmLabel: 'Xác Nhận Mở Khóa',
        confirmIcon: 'unlock',
        danger: false,
        showReason: true,
        reasonPlaceholder: 'Ghi chú mở khóa (tùy chọn)...',
        defaultReason: '',
        onConfirm: async ({ pin, reason }) => {
          const token = getAdminToken();
          const res = await fetch(`/api/admin/tv/devices/${encodeURIComponent(tvIdOrBanId)}/ban`, {
            method: 'DELETE',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer ' + token,
              'Accept': 'application/json'
            },
            credentials: 'same-origin',
            body: JSON.stringify({ pin, reason: reason || 'admin_unbanned' })
          });
          const data = await res.json().catch(() => ({}));
          return { ok: res.ok, status: res.status, data };
        }
      });
      if (modalRes && modalRes.data && modalRes.data.success) {
        showToast(modalRes.data.message || 'Đã mở khóa thiết bị Smart TV!', 'success');
        if (typeof onSuccess === 'function') onSuccess(modalRes.data);
      }
    },
    revokeAllUserTvFromInspector: async (userId, userName, onSuccess) => {
      if (!userId) return;
      const modalRes = await window.AdminCore.openTvSecurityPinModal({
        title: 'Xác Thực Thu Hồi Toàn Bộ Smart TV',
        subtitle: `Đăng xuất khẩn cấp toàn bộ thiết bị Smart TV đang gắn với tài khoản "${userName || userId}".`,
        warningText: 'Mọi Smart TV của tài khoản này sẽ bị ngắt kết nối ngay lập tức qua SSE Realtime và phải đăng nhập lại.',
        targetTitle: userName || userId,
        targetMeta: `User ID: ${userId}`,
        targetBadge: 'THU HỒI TẤT CẢ',
        confirmLabel: 'Xác Nhận Thu Hồi Toàn Bộ',
        confirmIcon: 'log-out',
        danger: true,
        showReason: true,
        reasonPlaceholder: 'Lý do thu hồi toàn bộ TV (VD: Nghi ngờ chia sẻ VIP)...',
        defaultReason: '',
        onConfirm: async ({ pin, reason }) => {
          const token = getAdminToken();
          const res = await fetch(`/api/admin/tv/users/${encodeURIComponent(userId)}/revoke-all`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer ' + token,
              'Accept': 'application/json'
            },
            credentials: 'same-origin',
            body: JSON.stringify({
              pin,
              reason: reason || 'admin_revoke_all',
              userName: userName || ''
            })
          });
          const data = await res.json().catch(() => ({}));
          return { ok: res.ok, status: res.status, data };
        }
      });
      if (modalRes && modalRes.data && modalRes.data.success) {
        showToast(formatTvRealtimeToast(modalRes.data.message || 'Đã đăng xuất toàn bộ Smart TV của thành viên!', modalRes.data.deliveredCount), 'success');
        await refreshUserInspectorTvTab(userId);
        if (typeof onSuccess === 'function') onSuccess(modalRes.data);
      }
    },
    refreshUserInspectorTvTab,
    updateSidebarTvBadge,
    pauseSidebarTvStream,
    startSidebarTvStream,
    showConfirmDialog,
    renderScopedIcons,
    getPageSignal,
    editVipPack: (id, name, price, days, bonus) => {
      openSubPackModal('vip', id, name, price, days, bonus);
    },
    approveComment: (id) => {
      showToast(`Đã phê duyệt bình luận #${id}!`, 'success');
    },
    deleteComment: (id) => {
      showToast(`Đã xóa bình luận #${id}!`, 'warning');
    },
    pinComment: (id) => {
      showToast(`Đã ghim bình luận #${id} lên đầu!`, 'success');
    },
    loadAdminSettings,
    saveAllSettings: async () => {
      const btn = document.getElementById('btnSaveAllSettings');
      const payload = {
        primaryApi: (document.getElementById('settingPrimaryApi')?.value || '').trim(),
        backupApi: (document.getElementById('settingBackupApi')?.value || '').trim(),
        crawlerInterval: (document.getElementById('settingCrawlerInterval')?.value || '15').trim(),
        coinRate: Number(document.getElementById('settingCoinRate')?.value),
        streakReward: Number(document.getElementById('settingStreakReward')?.value),
        watchXp: Number(document.getElementById('settingWatchXp')?.value),
        autoLock: Boolean(document.getElementById('settingAutoLock')?.checked),
        dataMask: Boolean(document.getElementById('settingDataMask')?.checked),
        frameGuard: Boolean(document.getElementById('settingFrameGuard')?.checked)
      };
      if (btn) btn.disabled = true;
      try {
        const token = getAdminToken();
        const res = await fetch(`${CONFIG.API_BASE}/admin/settings`, {
          method: 'PUT',
          headers: Object.assign(
            { 'Content-Type': 'application/json' },
            token ? { 'Authorization': 'Bearer ' + token } : {}
          ),
          credentials: 'same-origin',
          body: JSON.stringify(payload)
        });
        if (res.status === 401 || res.status === 403) {
          handleAdminAuthExpired();
          return;
        }
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) {
          showToast(json.message || 'Không thể lưu cấu hình hệ thống!', 'error');
          return;
        }
        if (json.data) applyAdminSettingsToForm(json.data);
        showToast(json.message || 'Đã lưu cấu hình lên hệ thống!', 'success');
      } catch (e) {
        showToast('Lỗi kết nối máy chủ khi lưu cấu hình!', 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    },
    backupDatabase: async () => {
      const btn = document.getElementById('btnBackupConfig');
      if (btn) btn.disabled = true;
      try {
        const token = getAdminToken();
        const res = await fetch(`${CONFIG.API_BASE}/admin/settings`, {
          headers: token ? { 'Authorization': 'Bearer ' + token } : {},
          credentials: 'same-origin'
        });
        if (res.status === 401 || res.status === 403) {
          handleAdminAuthExpired();
          return;
        }
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success || !json.data) {
          showToast(json.message || 'Không thể tải bản sao lưu cấu hình!', 'error');
          return;
        }
        const snapshot = {
          exported_at: new Date().toISOString(),
          type: 'admin_console_settings',
          settings: json.data
        };
        const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const dateStr = new Date().toISOString().slice(0, 10);
        const a = document.createElement('a');
        a.href = url;
        a.download = `aphim-settings-${dateStr}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        applyAdminSettingsToForm(json.data);
        showToast(`Đã tải xuống bản sao lưu cấu hình aphim-settings-${dateStr}.json!`, 'success');
      } catch (e) {
        showToast('Lỗi kết nối máy chủ khi tạo bản sao lưu cấu hình!', 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    },
    openProfanityWordList: () => {
      showToast('Mở danh sách từ khóa nhạy cảm & AI Auto-Filter', 'info');
    },
    approveAllPendingComments: () => {
      showToast('Đã duyệt toàn bộ bình luận đang chờ!', 'success');
    },
    openAddUserModal: () => {
      openDrawer('Tạo Tài Khoản Thành Viên Mới', 'Nhập thông tin tài khoản và cấp quyền');
      const content = document.getElementById('drawerContent');
      if (content) {
        content.innerHTML = `
          <div class="inspector-section">
            <div class="form-group">
              <label class="form-label">Tên hiển thị:</label>
              <input type="text" id="addUserName" class="form-control" placeholder="Ví dụ: Nguyễn Văn A">
            </div>
            <div class="form-group" style="margin-top: 12px;">
              <label class="form-label">Email:</label>
              <input type="email" id="addUserEmail" class="form-control" placeholder="user@gmail.com">
            </div>
            <div class="form-group" style="margin-top: 12px;">
              <label class="form-label">Mật khẩu:</label>
              <input type="password" id="addUserPassword" class="form-control" placeholder="••••••••">
            </div>
            <div class="form-group" style="margin-top: 12px;">
              <label class="form-label">Gói VIP:</label>
              <select id="addUserVip" class="form-control">
                <option value="none">Thành viên thường (Free)</option>
                <option value="30">VIP 1 Tháng</option>
                <option value="90">VIP 3 Tháng (Vàng)</option>
                <option value="365">VIP 1 Năm (Kim Cương)</option>
              </select>
            </div>
            <div class="form-group" style="margin-top: 12px;">
              <label class="form-label">Tặng Xu khởi điểm:</label>
              <input type="number" id="addUserCoins" class="form-control" value="100">
            </div>
          </div>
        `;
      }
      const primaryBtn = document.getElementById('drawerPrimaryBtn');
      if (primaryBtn) {
        primaryBtn.onclick = async () => {
          const name = document.getElementById('addUserName')?.value?.trim();
          const email = document.getElementById('addUserEmail')?.value?.trim();
          const password = document.getElementById('addUserPassword')?.value;
          const vipDays = document.getElementById('addUserVip')?.value;
          const coins = document.getElementById('addUserCoins')?.value;

          if (!name || !email || !password) {
            showToast('Vui lòng điền đủ Tên, Email và Mật khẩu', 'error');
            return;
          }

          try {
            const token = getAdminToken();
            const res = await fetch('/api/admin/users', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': 'Bearer ' + token
              },
              credentials: 'same-origin',
              body: JSON.stringify({ name, email, password, vipDays, coins })
            });
            const data = await res.json();

            if (data.success) {
              showToast('Đã tạo tài khoản thành viên mới thành công!', 'success');
              closeDrawer();
              AdminCache.clear('users_');
              if (typeof loadUsers === 'function') loadUsers();
            } else {
              showToast(data.message || 'Không thể tạo user', 'error');
            }
          } catch (e) {
            showToast('Lỗi kết nối tới máy chủ', 'error');
          }
        };
      }
    },
    _slugifyVietnamese: (str) => {
      if (!str) return '';
      return String(str)
        .replace(/Đ/g, 'D')
        .replace(/đ/g, 'd')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .replace(/-{2,}/g, '-');
    },

    _detectStreamProtocol: (rawM3u8 = '', rawEmbed = '') => {
      const m3u8 = AdminCore._normalizeAdminStreamUrl(rawM3u8);
      const embed = AdminCore._normalizeAdminStreamUrl(rawEmbed);
      const directCandidate = m3u8 || (embed && /\.(m3u8|mp4|webm|m4v|mov)(\?|#|$)/i.test(embed) ? embed : '');

      if (directCandidate) {
        if (/(?:\.r2\.dev|\.r2\.cloudflarestorage\.com|cloudflarestorage\.com)/i.test(directCandidate)) {
          return { key: 'r2', label: 'CLOUDFLARE R2', icon: 'cloud' };
        }
        if (/\.m3u8(\?|#|$)/i.test(directCandidate)) {
          return { key: 'hls', label: 'HLS M3U8', icon: 'radio' };
        }
        if (/\.(mp4|webm|m4v|mov)(\?|#|$)/i.test(directCandidate)) {
          return { key: 'mp4', label: 'DIRECT MP4', icon: 'film' };
        }
        return { key: 'hls', label: 'HLS M3U8', icon: 'radio' };
      }
      if (embed) {
        return { key: 'embed', label: 'IFRAME EMBED', icon: 'code-2' };
      }
      return { key: 'empty', label: 'Chưa có link', icon: 'link-2-off' };
    },

    _setStudioStatusPill: (isLive, serverCount = 1) => {
      const statusSlot = document.getElementById('drawerStatusSlot');
      if (!statusSlot) return;
      if (isLive) {
        const count = Math.max(1, Number(serverCount) || 1);
        statusSlot.innerHTML = `<span class="cs-status-pill is-live"><span>Đang chiếu (${count})</span></span>`;
      } else {
        statusSlot.innerHTML = `<span class="cs-status-pill is-new"><span>Tạo mới</span></span>`;
      }
      statusSlot.style.display = '';
      renderScopedIcons(statusSlot);
    },

    _setStudioPublishBtn: (isSaving = false) => {
      const primaryBtn = document.getElementById('drawerPrimaryBtn');
      if (!primaryBtn) return;
      primaryBtn.classList.add('cs-btn-publish');
      primaryBtn.style.display = '';
      primaryBtn.disabled = !!isSaving;
      primaryBtn.innerHTML = isSaving
        ? '<i data-lucide="loader" class="spin" style="width:15px;height:15px;"></i><span>Đang lưu...</span>'
        : '<i data-lucide="radio" style="width:15px;height:15px;"></i><span>Lưu &amp; Chiếu Ngay</span>';
      renderScopedIcons(primaryBtn);
    },

    _renderLiveBannerHtml: (slug, serverCount) => {
      const safeSlug = encodeURIComponent(slug || '');
      const count = Math.max(1, Number(serverCount) || 1);
      return `
        <div class="cs-live-banner">
          <div class="cs-live-banner-info">
            <i data-lucide="radio" style="width:16px;height:16px;color:#059669;flex-shrink:0;"></i>
            <div style="min-width:0;">
              <strong style="display:block;font-size:12.5px;font-weight:800;color:#047857;">Đang chiếu bản tùy biến (${count} máy chủ)</strong>
              <span style="display:block;font-size:11.5px;color:#065f46;">Luồng phát ưu tiên đang hoạt động trực tiếp trên website chính.</span>
            </div>
          </div>
          <a href="/phim/${safeSlug}" target="_blank" rel="noopener noreferrer" class="cs-live-banner-link">
            <span>Xem trên Web</span>
            <i data-lucide="external-link" style="width:12px;height:12px;"></i>
          </a>
        </div>
      `;
    },

    _handleMediaImgError: (img, emptyId) => {
      if (!img) return;
      const orig = img.dataset.originalUrl || '';
      if (orig && img.src !== orig && !img.dataset.fallbackTried) {
        img.dataset.fallbackTried = '1';
        img.src = orig;
        return;
      }
      img.style.display = 'none';
      const emptyEl = document.getElementById(emptyId);
      if (emptyEl) emptyEl.style.display = 'flex';
    },

    _handleMediaImgLoad: (img, emptyId) => {
      if (!img) return;
      img.style.display = 'block';
      const emptyEl = document.getElementById(emptyId);
      if (emptyEl) emptyEl.style.display = 'none';
    },

    _resolveInputTarget: (targetOrBtn) => {
      if (!targetOrBtn) return null;
      if (typeof targetOrBtn === 'string') return document.getElementById(targetOrBtn);
      if (targetOrBtn.tagName === 'INPUT' || targetOrBtn.tagName === 'TEXTAREA') return targetOrBtn;
      if (targetOrBtn.closest) {
        return targetOrBtn.closest('.cs-input-group')?.querySelector('input, textarea') || null;
      }
      return null;
    },

    _syncChipGroup: (inputEl) => {
      if (!inputEl || !inputEl.closest) return;
      const field = inputEl.closest('.cs-field');
      if (!field) return;
      const currentVal = String(inputEl.value || '').trim().toLowerCase();
      field.querySelectorAll('.cs-chip').forEach((chip) => {
        const preset = String(chip.getAttribute('data-preset') || chip.textContent || '').trim().toLowerCase();
        chip.classList.toggle('is-selected', Boolean(currentVal && preset === currentVal));
      });
    },

    applyPresetChip: (chipBtn, targetSelector, value) => {
      if (!chipBtn) return;
      let input = null;
      if (targetSelector && targetSelector.startsWith('#')) {
        input = document.getElementById(targetSelector.slice(1));
      } else if (targetSelector) {
        const scope = chipBtn.closest('.cs-server-block') || chipBtn.closest('.cs-field') || document;
        input = scope.querySelector(targetSelector);
      }
      if (input) {
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
      const row = chipBtn.closest('.cs-chip-row');
      if (row) {
        row.querySelectorAll('.cs-chip').forEach((c) => c.classList.toggle('is-selected', c === chipBtn));
      }
    },

    generateCustomSlugFromName: () => {
      const nameInput = document.getElementById('csMovieName');
      const slugInput = document.getElementById('csMovieSlug');
      const rawName = (nameInput?.value || '').trim();
      if (!rawName) {
        showToast('Vui lòng nhập Tên phim trước để tạo Slug tự động!', 'warning');
        if (nameInput) nameInput.focus();
        return;
      }
      const slug = AdminCore._slugifyVietnamese(rawName);
      if (slugInput) {
        slugInput.value = slug;
        slugInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
      showToast(`Đã tạo Slug: ${slug}`, 'success');
    },

    copyTextValue: async (textOrInputId, label = 'nội dung') => {
      let text = '';
      if (typeof textOrInputId === 'string') {
        const el = document.getElementById(textOrInputId);
        text = el && 'value' in el ? String(el.value || '').trim() : textOrInputId.trim();
      }
      if (!text) {
        showToast(`Chưa có ${label} để sao chép!`, 'warning');
        return;
      }
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
        } else {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        }
        showToast(`Đã sao chép ${label}!`, 'success');
      } catch (_) {
        showToast('Không thể truy cập clipboard trình duyệt.', 'warning');
      }
    },

    pasteIntoInput: async (targetOrBtn) => {
      const input = AdminCore._resolveInputTarget(targetOrBtn);
      if (!input) return;
      try {
        if (!navigator.clipboard || !navigator.clipboard.readText) {
          showToast('Trình duyệt chặn đọc clipboard, hãy dùng Ctrl+V.', 'info');
          input.focus();
          return;
        }
        const text = (await navigator.clipboard.readText() || '').trim();
        if (!text) {
          showToast('Clipboard đang trống!', 'warning');
          return;
        }
        input.value = text;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.focus();
        showToast('Đã dán từ clipboard!', 'success');
      } catch (_) {
        showToast('Vui lòng cấp quyền clipboard hoặc nhấn Ctrl+V.', 'info');
        input.focus();
      }
    },

    clearInputValue: (targetOrBtn) => {
      const input = AdminCore._resolveInputTarget(targetOrBtn);
      if (!input) return;
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus();
    },

    openUrlFromInput: (targetOrBtn) => {
      const input = AdminCore._resolveInputTarget(targetOrBtn);
      const url = AdminCore._normalizeAdminStreamUrl(input?.value || '');
      if (!url || !/^https?:\/\//i.test(url)) {
        showToast('Vui lòng nhập URL hợp lệ bắt đầu bằng http:// hoặc https://', 'warning');
        return;
      }
      window.open(url, '_blank', 'noopener,noreferrer');
    },

    clearCustomSearch: () => {
      const searchInput = document.getElementById('csSearchMovieInput');
      const resultsBox = document.getElementById('csSearchResults');
      const clearBtn = document.getElementById('csSearchClearBtn');
      const loadingInd = document.getElementById('csSearchLoading');
      if (searchInput) {
        searchInput.value = '';
        searchInput.focus();
      }
      if (resultsBox) resultsBox.style.display = 'none';
      if (clearBtn) clearBtn.style.display = 'none';
      if (loadingInd) loadingInd.style.display = 'none';
    },

    updateCustomMediaPreviews: () => {
      const posterVal = (document.getElementById('csMoviePoster')?.value || '').trim();
      const thumbVal = (document.getElementById('csMovieThumb')?.value || '').trim();
      const posterImg = document.getElementById('csPosterPreview');
      const posterEmpty = document.getElementById('csPosterEmpty');
      const backdropImg = document.getElementById('csBackdropPreview');
      const backdropEmpty = document.getElementById('csBackdropEmpty');
      const backdropTag = document.getElementById('csBackdropTag');

      if (posterImg) {
        delete posterImg.dataset.fallbackTried;
        if (posterVal) {
          posterImg.dataset.originalUrl = rawOriginImageUrl(posterVal);
          posterImg.src = adminMediaThumb(posterVal, 240, 82);
          posterImg.style.display = 'block';
          if (posterEmpty) posterEmpty.style.display = 'none';
        } else {
          posterImg.removeAttribute('src');
          posterImg.dataset.originalUrl = '';
          posterImg.style.display = 'none';
          if (posterEmpty) posterEmpty.style.display = 'flex';
        }
      }

      const effectiveBackdrop = thumbVal || posterVal;
      if (backdropTag) {
        backdropTag.textContent = (!thumbVal && posterVal) ? 'BACKDROP (TỪ POSTER)' : 'BACKDROP 16:9';
      }
      if (backdropImg) {
        delete backdropImg.dataset.fallbackTried;
        if (effectiveBackdrop) {
          backdropImg.dataset.originalUrl = rawOriginImageUrl(effectiveBackdrop);
          backdropImg.src = adminMediaThumb(effectiveBackdrop, 600, 82);
          backdropImg.style.display = 'block';
          if (backdropEmpty) backdropEmpty.style.display = 'none';
        } else {
          backdropImg.removeAttribute('src');
          backdropImg.dataset.originalUrl = '';
          backdropImg.style.display = 'none';
          if (backdropEmpty) backdropEmpty.style.display = 'flex';
        }
      }
    },

    onCustomServerFieldChange: (inputEl) => {
      const block = inputEl && inputEl.closest ? inputEl.closest('.cs-server-block') : null;
      if (block) {
        const m3u8 = block.querySelector('.cs-srv-m3u8')?.value || '';
        const embed = block.querySelector('.cs-srv-embed')?.value || '';
        const proto = AdminCore._detectStreamProtocol(m3u8, embed);
        const badge = block.querySelector('[data-cs-proto]');
        if (badge) {
          badge.className = `cs-proto-badge proto-${proto.key}`;
          badge.innerHTML = `<i data-lucide="${proto.icon}" style="width:11px;height:11px;"></i><span>${proto.label}</span>`;
          renderScopedIcons(badge);
        }
      }
      AdminCore.syncCustomMonitorTabs();
      AdminCore.updateCustomStreamReadiness();
    },

    syncCustomMonitorTabs: () => {
      const tabsEl = document.getElementById('csMonitorTabs');
      if (!tabsEl) return;
      const blocks = Array.from(document.querySelectorAll('#csServersList .cs-server-block'));
      const playingIdx = typeof AdminCore._csPlayingIdx === 'number' ? AdminCore._csPlayingIdx : -1;

      tabsEl.innerHTML = blocks.map((b, idx) => {
        const rawName = (b.querySelector('.cs-srv-name')?.value || '').trim();
        const shortName = rawName ? (rawName.length > 14 ? rawName.slice(0, 13) + '…' : rawName) : `Server #${idx + 1}`;
        const isActive = idx === playingIdx;
        return `
          <button type="button" class="cs-monitor-tab${isActive ? ' is-active' : ''}" onclick="AdminCore.testCustomStreamPreview(${idx})" title="Phát thử Máy chủ #${idx + 1}: ${sanitize(rawName || 'Server')}">
            #${idx + 1} · ${sanitize(shortName)}
          </button>
        `;
      }).join('');
    },

    updateCustomStreamReadiness: () => {
      const footerMeta = document.getElementById('drawerFooterMeta');
      if (!footerMeta) return;
      const drawer = document.getElementById('slideDrawer');
      if (!drawer || !drawer.classList.contains('cs-studio-drawer')) return;

      const name = (document.getElementById('csMovieName')?.value || '').trim();
      const slug = (document.getElementById('csMovieSlug')?.value || '').trim();
      const blocks = Array.from(document.querySelectorAll('#csServersList .cs-server-block'));
      let validCount = 0;
      blocks.forEach((b) => {
        const m3u8 = AdminCore._normalizeAdminStreamUrl(b.querySelector('.cs-srv-m3u8')?.value || '');
        const embed = AdminCore._normalizeAdminStreamUrl(b.querySelector('.cs-srv-embed')?.value || '');
        if (m3u8 || embed) validCount++;
      });

      footerMeta.style.display = '';
      if (name && slug && validCount > 0) {
        footerMeta.innerHTML = `
          <span class="cs-footer-readiness is-ready">
            <i data-lucide="check-circle-2" style="width:14px;height:14px;flex-shrink:0;"></i>
            <span>Sẵn sàng • ${validCount} luồng hợp lệ</span>
          </span>
        `;
      } else {
        const missing = [];
        if (!name) missing.push('Tên phim');
        if (!slug) missing.push('Slug');
        if (validCount === 0) missing.push('Link phát');
        footerMeta.innerHTML = `
          <span class="cs-footer-readiness is-warn">
            <i data-lucide="alert-circle" style="width:14px;height:14px;flex-shrink:0;"></i>
            <span>Thiếu: ${missing.join(', ')}</span>
          </span>
        `;
      }
      renderScopedIcons(footerMeta);
    },

    openAddCustomMovie: () => {
      AdminCore.openCustomStreamModal();
    },

    openCustomStreamModal: async (slugOrMovie = null, prefillCanonicalSlug = '') => {
      const reqId = (AdminCore._csModalReqId = (AdminCore._csModalReqId || 0) + 1);
      openDrawer(
        'Gán Link Chiếu Phim',
        'Luồng phát R2 / M3U8 / MP4 & Embed trực tiếp',
        {
          icon: 'clapperboard',
          drawerClass: 'cs-studio-drawer',
          statusHtml: '<span class="cs-status-pill is-new"><i data-lucide="loader" class="spin" style="width:11px;height:11px;"></i><span>Đang tải</span></span>'
        }
      );

      const content = document.getElementById('drawerContent');
      if (!content) return;

      content.innerHTML = `
        <div style="padding: 36px 20px; text-align: center; color: var(--text-muted);">
          <i data-lucide="loader" class="spin" style="width: 24px; height: 24px; color: var(--primary);"></i>
          <p style="margin-top: 10px; font-size: 13px;">Đang tải thông tin phim &amp; cấu hình máy chủ phát...</p>
        </div>
      `;
      renderScopedIcons(content);

      let initialSlug = '';
      let initialCanonicalSlug = '';
      let initialAliasPriority = 'first';
      let initialMergeWithApi = false;
      let initialDefaultSource = 'auto';
      let initialMigratedFrom = [];
      let initialName = '';
      let initialOriginName = '';
      let initialPoster = '';
      let initialThumb = '';
      let initialYear = new Date().getFullYear();
      let initialQuality = 'Bản Đẹp Rạp (Full HD)';
      let initialLang = 'Vietsub Full';
      let initialContent = '';
      let existingServers = [];
      let mergedAliasItems = [];
      let hasCustom = false;

      if (slugOrMovie) {
        if (typeof slugOrMovie === 'object') {
          initialSlug = slugOrMovie.slug || '';
          initialName = slugOrMovie.name || '';
          initialOriginName = slugOrMovie.origin_name || '';
          initialPoster = slugOrMovie.poster_url || slugOrMovie.poster || '';
          initialThumb = slugOrMovie.thumb_url || slugOrMovie.thumb || initialPoster;
          initialYear = slugOrMovie.year || initialYear;
        } else {
          initialSlug = String(slugOrMovie).trim();
        }
      }

      // 1. Kiểm tra xem phim đã có custom stream trên server chưa
      if (initialSlug) {
        try {
          const res = await fetch(`/api/admin/custom-streams/${encodeURIComponent(initialSlug)}`, {
            headers: { 'Authorization': 'Bearer ' + getAdminToken() },
            credentials: 'same-origin',
            signal: getPageSignal()
          });
          if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data.aliasItems) && data.aliasItems.length > 0) {
              mergedAliasItems = data.aliasItems;
            }
            if (data.success && data.item) {
              const it = data.item;
              hasCustom = true;
              initialCanonicalSlug = prefillCanonicalSlug || it.canonical_slug || '';
              initialAliasPriority = it.alias_priority === 'backup' ? 'backup' : 'first';
              initialMergeWithApi = Boolean(it.merge_with_api);
              initialDefaultSource = it.default_source || 'auto';
              initialMigratedFrom = Array.isArray(it.migrated_from_slugs) ? it.migrated_from_slugs : [];
              initialName = it.name || initialName;
              initialOriginName = it.origin_name || initialOriginName;
              initialPoster = it.poster_url || initialPoster;
              initialThumb = it.thumb_url || initialThumb;
              initialYear = it.year || initialYear;
              initialQuality = it.quality || initialQuality;
              initialLang = it.lang || initialLang;
              initialContent = it.content || initialContent;

              if (Array.isArray(it.episodes) && it.episodes.length > 0) {
                existingServers = it.episodes.map((srv, idx) => {
                  const firstEp = srv.server_data?.[0] || {};
                  return {
                    server_name: srv.server_name || `APhim VIP Server #${idx + 1}`,
                    ep_name: firstEp.name || 'Full',
                    ep_slug: firstEp.slug || 'tap-full',
                    link_m3u8: firstEp.link_m3u8 || '',
                    link_embed: firstEp.link_embed || ''
                  };
                });
              }
            }
          }
        } catch (e) {}

        if (AdminCore._csModalReqId !== reqId) return;

        // Nếu chưa có tên hoặc poster, thử lấy từ backend search-admin
        if (!initialName || !initialPoster) {
          try {
            const sRes = await fetch(`/api/movies/search-admin?keyword=${encodeURIComponent(initialSlug)}`, {
              credentials: 'same-origin',
              signal: getPageSignal()
            });
            if (sRes.ok) {
              const sData = await sRes.json();
              const found = (sData.items || []).find(m => m.slug === initialSlug);
              if (found) {
                initialName = initialName || found.name;
                initialOriginName = initialOriginName || found.origin_name || '';
                initialPoster = initialPoster || found.poster_url || found.thumb_url;
                initialThumb = initialThumb || found.thumb_url || found.poster_url;
                initialYear = initialYear || found.year;
                initialContent = initialContent || found.content || '';
              }
            }
          } catch (e) {}
        }

        if (AdminCore._csModalReqId !== reqId) return;
      }

      const drawerEl = document.getElementById('slideDrawer');
      if (!drawerEl || !drawerEl.classList.contains('open') || !drawerEl.classList.contains('cs-studio-drawer')) {
        return;
      }

      if (existingServers.length === 0) {
        existingServers = [{
          server_name: 'APhim VIP Server (R2 / CDN Bản Đẹp)',
          ep_name: 'Full',
          ep_slug: 'tap-full',
          link_m3u8: '',
          link_embed: ''
        }];
      }

      AdminCore._csExtraMeta = {
        origin_name: initialOriginName,
        thumb_url: initialThumb,
        content: initialContent,
        year: initialYear
      };
      AdminCore._csPlayingIdx = -1;
      AdminCore._csSearchCache = [];

      const QUALITY_PRESETS = ['4K UHD', 'Full HD', 'Bản Đẹp Rạp', 'CAM Đẹp'];
      const LANG_PRESETS = ['Vietsub Full', 'Thuyết Minh', 'Lồng Tiếng', 'Song Ngữ'];
      const SERVER_NAME_PRESETS = ['VIP R2', 'Vietsub #1', 'Thuyết Minh', 'Lồng Tiếng', 'CAM Full'];

      const renderPresetChips = (presets, currentVal, targetSelector) => {
        const cur = String(currentVal || '').trim().toLowerCase();
        return `
          <div class="cs-chip-row">
            ${presets.map((label) => {
              const selected = cur === label.toLowerCase();
              return `<button type="button" class="cs-chip${selected ? ' is-selected' : ''}" data-preset="${sanitize(label)}" onclick="AdminCore.applyPresetChip(this, '${targetSelector}', '${sanitize(label)}')">${sanitize(label)}</button>`;
            }).join('')}
          </div>
        `;
      };

      const renderServerBlock = (srv, idx, totalCount = 1) => {
        const proto = AdminCore._detectStreamProtocol(srv.link_m3u8, srv.link_embed);
        const canDelete = totalCount > 1 || idx > 0;
        const isFirst = idx === 0;
        const isLast = idx >= totalCount - 1;
        return `
          <div class="cs-server-block" data-cs-idx="${idx}">
            <div class="cs-server-head">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0;">
                <span class="cs-server-id">Máy chủ <span data-cs-num>#${idx + 1}</span></span>
                <span class="cs-proto-badge proto-${proto.key}" data-cs-proto>
                  <i data-lucide="${proto.icon}" style="width:11px;height:11px;"></i>
                  <span>${proto.label}</span>
                </span>
                <span class="cs-playing-badge" data-cs-playing>Đang phát</span>
              </div>
              <div class="cs-server-actions">
                <button type="button" class="cs-srv-btn is-play" data-cs-action="play" onclick="AdminCore.testCustomStreamPreview(${idx})" title="Phát thử luồng máy chủ này">
                  <i data-lucide="play" style="width:11px;height:11px;"></i>
                  <span>Phát thử</span>
                </button>
                <button type="button" class="cs-srv-btn" data-cs-action="dup" onclick="AdminCore.duplicateCustomServerBlock(${idx})" title="Nhân bản máy chủ">
                  <i data-lucide="copy-plus" style="width:12px;height:12px;"></i>
                  <span>Nhân bản</span>
                </button>
                <button type="button" class="cs-srv-btn" data-cs-action="up" onclick="AdminCore.moveCustomServerBlock(${idx}, -1)" title="Đẩy lên trên" aria-label="Đẩy máy chủ lên"${isFirst ? ' disabled' : ''}>
                  <i data-lucide="chevron-up" style="width:13px;height:13px;"></i>
                </button>
                <button type="button" class="cs-srv-btn" data-cs-action="down" onclick="AdminCore.moveCustomServerBlock(${idx}, 1)" title="Đẩy xuống dưới" aria-label="Đẩy máy chủ xuống"${isLast ? ' disabled' : ''}>
                  <i data-lucide="chevron-down" style="width:13px;height:13px;"></i>
                </button>
                <button type="button" class="cs-srv-btn is-danger" data-cs-action="del" onclick="AdminCore.removeCustomServerBlock(${idx})" title="Xóa máy chủ" style="${canDelete ? '' : 'display:none;'}">
                  <i data-lucide="trash-2" style="width:12px;height:12px;"></i>
                  <span>Xóa</span>
                </button>
              </div>
            </div>
            <div class="cs-server-body">
              <div class="cs-field">
                <div class="cs-label-row">
                  <label class="cs-label">Link Stream Cloudflare R2 / HLS M3U8 / Direct MP4</label>
                  <span class="cs-section-meta">Ưu tiên trực tiếp</span>
                </div>
                <div class="cs-input-group has-actions actions-3">
                  <input type="text" class="cs-input cs-input-mono cs-srv-m3u8" value="${sanitize(srv.link_m3u8)}" placeholder="https://pub-xxxx.r2.dev/video.mp4 hoặc https://.../index.m3u8" oninput="AdminCore.onCustomServerFieldChange(this)">
                  <div class="cs-input-actions">
                    <button type="button" class="cs-micro-btn" title="Dán link" aria-label="Dán link stream" onclick="AdminCore.pasteIntoInput(this)">
                      <i data-lucide="clipboard-paste" style="width:13px;height:13px;"></i>
                    </button>
                    <button type="button" class="cs-micro-btn" title="Xóa link" aria-label="Xóa link stream" onclick="AdminCore.clearInputValue(this)">
                      <i data-lucide="x" style="width:13px;height:13px;"></i>
                    </button>
                    <button type="button" class="cs-micro-btn" title="Mở link trong tab mới" aria-label="Mở link stream" onclick="AdminCore.openUrlFromInput(this)">
                      <i data-lucide="external-link" style="width:13px;height:13px;"></i>
                    </button>
                  </div>
                </div>
              </div>

              <div class="cs-field">
                <div class="cs-label-row">
                  <label class="cs-label">Link Iframe Embed (Dự phòng)</label>
                  <span class="cs-section-meta">Tùy chọn</span>
                </div>
                <div class="cs-input-group has-actions actions-3">
                  <input type="text" class="cs-input cs-input-mono cs-srv-embed" value="${sanitize(srv.link_embed)}" placeholder="https://player.../embed/... (tùy chọn)" oninput="AdminCore.onCustomServerFieldChange(this)">
                  <div class="cs-input-actions">
                    <button type="button" class="cs-micro-btn" title="Dán link Embed" aria-label="Dán link embed" onclick="AdminCore.pasteIntoInput(this)">
                      <i data-lucide="clipboard-paste" style="width:13px;height:13px;"></i>
                    </button>
                    <button type="button" class="cs-micro-btn" title="Xóa link Embed" aria-label="Xóa link embed" onclick="AdminCore.clearInputValue(this)">
                      <i data-lucide="x" style="width:13px;height:13px;"></i>
                    </button>
                    <button type="button" class="cs-micro-btn" title="Mở link Embed" aria-label="Mở link embed" onclick="AdminCore.openUrlFromInput(this)">
                      <i data-lucide="external-link" style="width:13px;height:13px;"></i>
                    </button>
                  </div>
                </div>
              </div>

              <div class="cs-grid-2">
                <div class="cs-field">
                  <div class="cs-label-row">
                    <label class="cs-label">Tên máy chủ hiển thị</label>
                  </div>
                  <input type="text" class="cs-input cs-srv-name" value="${sanitize(srv.server_name)}" placeholder="VD: VIP R2 / Vietsub #1" oninput="AdminCore.onCustomServerFieldChange(this); AdminCore._syncChipGroup(this);">
                  ${renderPresetChips(SERVER_NAME_PRESETS, srv.server_name, '.cs-srv-name')}
                </div>
                <div class="cs-field">
                  <div class="cs-label-row">
                    <label class="cs-label">Tên tập</label>
                  </div>
                  <input type="text" class="cs-input cs-srv-ep" value="${sanitize(srv.ep_name)}" placeholder="Full">
                </div>
              </div>
            </div>
          </div>
        `;
      };

      AdminCore._renderCustomServerBlock = renderServerBlock;
      AdminCore._setStudioStatusPill(hasCustom, existingServers.length);

      const hasInitialPoster = Boolean(initialPoster);
      const effectiveBackdrop = initialThumb || initialPoster;
      const hasInitialBackdrop = Boolean(effectiveBackdrop);
      const posterThumbUrl = hasInitialPoster ? adminMediaThumb(initialPoster, 240, 82) : '';
      const backdropThumbUrl = hasInitialBackdrop ? adminMediaThumb(effectiveBackdrop, 600, 82) : '';

      content.innerHTML = `
        <div class="cs-studio-stack">
          <!-- 1. Tìm kiếm phim nhanh -->
          <section class="cs-section">
            <div class="cs-section-head">
              <div class="cs-section-title">
                <i data-lucide="search" style="width:14px;height:14px;color:var(--primary);"></i>
                <span>Tìm kiếm phim (MoMo Rạp &amp; API)</span>
              </div>
              <span class="cs-section-meta">Tự động điền tên, slug &amp; ảnh</span>
            </div>
            <div class="cs-search-box has-actions" id="csSearchBox">
              <span class="cs-search-icon" aria-hidden="true"><i data-lucide="search"></i></span>
              <input type="text" id="csSearchMovieInput" class="cs-input" placeholder="Gõ tên phim (VD: Trại Buôn Người, Trại Giam Hạnh Phúc...)" autocomplete="off">
              <div id="csSearchLoading" style="display:none;">
                <i data-lucide="loader" class="spin"></i>
              </div>
              <div class="cs-input-actions">
                <button type="button" id="csSearchClearBtn" class="cs-micro-btn" style="display:none;" title="Xóa từ khóa" aria-label="Xóa từ khóa tìm kiếm" onclick="AdminCore.clearCustomSearch()">
                  <i data-lucide="x" style="width:13px;height:13px;"></i>
                </button>
              </div>
              <div id="csSearchResults" class="cs-search-dropdown" style="display:none;"></div>
            </div>
          </section>

          <!-- 2. Trạng thái đang công chiếu (hoặc đã dời sang slug API gốc / đang gộp API) -->
          <div id="csLiveBannerSlot">${
            (hasCustom && initialCanonicalSlug && existingServers.length === 0)
              ? `<div style="padding:11px 13px;border-radius:10px;background:#eff6ff;border:1px solid #93c5fd;color:#1e40af;">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                    <span style="font-size:12.5px;font-weight:700;">↪ Toàn bộ link đã được dời sang <code style="background:#dbeafe;padding:1px 5px;border-radius:4px;">${sanitize(initialCanonicalSlug)}</code> (slug này chỉ còn làm redirect 301)</span>
                    <button type="button" class="btn btn-xs btn-primary" style="background:#2563eb;border:none;color:#fff;font-weight:700;" onclick="AdminCore.openCustomStreamModal('${sanitize(initialCanonicalSlug)}')">Mở quản lý bản chính</button>
                  </div>
                </div>`
              : (hasCustom ? AdminCore._renderLiveBannerHtml(initialSlug, existingServers.length) : '')
          }${
            (initialMergeWithApi && initialMigratedFrom.length > 0)
              ? `<div style="margin-top:8px;padding:9px 12px;border-radius:10px;background:#ecfdf5;border:1px solid #6ee7b7;color:#065f46;font-size:12px;">
                  ✅ <strong>Chế độ gộp chung API:</strong> Đã dời link từ ${initialMigratedFrom.map(s => `<code style="background:#d1fae5;padding:1px 5px;border-radius:4px;">${sanitize(s)}</code>`).join(', ')} về đây — giữ nguyên metadata TMDB/IMDb &amp; gộp đủ nguồn API + link riêng.
                </div>`
              : ''
          }${mergedAliasItems.filter(a => Array.isArray(a.episodes) && a.episodes.length > 0).map(a => {
            const eps = Array.isArray(a.episodes) ? a.episodes : [];
            const prioLabel = a.alias_priority === 'backup' ? 'Dự phòng sau API' : 'Ưu tiên #1';
            const rowsHtml = eps.map(s => {
              const ep0 = (s.server_data && s.server_data[0]) || {};
              const url = ep0.link_m3u8 || ep0.link_embed || '';
              return `<div style="font-size:11.5px;color:#1e3a8a;margin-top:3px;word-break:break-all;">• <strong>${sanitize(s.server_name || 'VIP')}</strong>: <span style="font-family:monospace;">${sanitize(url)}</span></div>`;
            }).join('');
            return `<div style="margin-top:8px;padding:11px 13px;border-radius:10px;background:#eff6ff;border:1px solid #93c5fd;color:#1e40af;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                <span style="font-size:12.5px;font-weight:700;">↪ Đang nhận gộp ${eps.length} link riêng từ <code style="background:#dbeafe;padding:1px 5px;border-radius:4px;">${sanitize(a.slug)}</code> · <em>${prioLabel}</em></span>
                <button type="button" class="btn btn-xs btn-primary" style="background:#2563eb;border:none;color:#fff;font-weight:700;" onclick="AdminCore.openCustomStreamModal('${sanitize(a.slug)}')">Mở sửa link</button>
              </div>
              ${rowsHtml}
            </div>`;
          }).join('')}</div>

          <!-- 3. Thông tin phim & Khung ảnh trực quan -->
          <section class="cs-section">
            <div class="cs-section-head">
              <div class="cs-section-title">
                <i data-lucide="film" style="width:14px;height:14px;color:#d97706;"></i>
                <span>Thông tin phim &amp; Hình ảnh</span>
              </div>
              <span class="cs-section-meta">Xem trước Poster &amp; Backdrop trực tiếp</span>
            </div>

            <div class="cs-card">
              <div class="cs-media-stage">
                <div class="cs-poster-frame">
                  <img id="csPosterPreview"
                       ${hasInitialPoster ? `src="${sanitize(posterThumbUrl)}"` : ''}
                       data-original-url="${sanitize(rawOriginImageUrl(initialPoster))}"
                       loading="lazy" decoding="async" alt="Poster Preview"
                       style="display:${hasInitialPoster ? 'block' : 'none'};"
                       onload="AdminCore._handleMediaImgLoad(this, 'csPosterEmpty')"
                       onerror="AdminCore._handleMediaImgError(this, 'csPosterEmpty')">
                  <div id="csPosterEmpty" class="cs-media-empty" style="display:${hasInitialPoster ? 'none' : 'flex'};">
                    <i data-lucide="image" style="width:20px;height:20px;"></i>
                    <span>Chưa có Poster</span>
                  </div>
                  <span class="cs-media-tag">POSTER 2:3</span>
                </div>

                <div class="cs-backdrop-frame">
                  <img id="csBackdropPreview"
                       ${hasInitialBackdrop ? `src="${sanitize(backdropThumbUrl)}"` : ''}
                       data-original-url="${sanitize(rawOriginImageUrl(effectiveBackdrop))}"
                       loading="lazy" decoding="async" alt="Backdrop Preview"
                       style="display:${hasInitialBackdrop ? 'block' : 'none'};"
                       onload="AdminCore._handleMediaImgLoad(this, 'csBackdropEmpty')"
                       onerror="AdminCore._handleMediaImgError(this, 'csBackdropEmpty')">
                  <div id="csBackdropEmpty" class="cs-media-empty" style="display:${hasInitialBackdrop ? 'none' : 'flex'};">
                    <i data-lucide="clapperboard" style="width:22px;height:22px;"></i>
                    <span>Chưa có Backdrop 16:9</span>
                  </div>
                  <span class="cs-media-tag" id="csBackdropTag">${(!initialThumb && initialPoster) ? 'BACKDROP (TỪ POSTER)' : 'BACKDROP 16:9'}</span>
                </div>
              </div>

              <div class="cs-field">
                <div class="cs-label-row">
                  <label class="cs-label" for="csMovieName">Tên phim</label>
                </div>
                <input type="text" id="csMovieName" class="cs-input" value="${sanitize(initialName)}" placeholder="Ví dụ: Trại Giam Hạnh Phúc" oninput="AdminCore.updateCustomStreamReadiness()">
              </div>

              <div class="cs-field">
                <div class="cs-label-row">
                  <label class="cs-label" for="csMovieSlug">Slug URL</label>
                  <span class="cs-section-meta">Đường dẫn /phim/:slug</span>
                </div>
                <div class="cs-input-group has-actions actions-2">
                  <input type="text" id="csMovieSlug" class="cs-input cs-input-mono" value="${sanitize(initialSlug)}" placeholder="trai-giam-hanh-phuc" oninput="AdminCore.updateCustomStreamReadiness()">
                  <div class="cs-input-actions">
                    <button type="button" id="csAutoSlugBtn" class="cs-micro-btn" title="Tạo Slug tự động từ tên phim" aria-label="Tạo Slug tự động" onclick="AdminCore.generateCustomSlugFromName()">
                      <i data-lucide="wand-2" style="width:13px;height:13px;"></i>
                    </button>
                    <button type="button" class="cs-micro-btn" title="Sao chép Slug" aria-label="Sao chép Slug" onclick="AdminCore.copyTextValue('csMovieSlug', 'Slug URL')">
                      <i data-lucide="copy" style="width:13px;height:13px;"></i>
                    </button>
                  </div>
                </div>
              </div>

              <div class="cs-field">
                <div class="cs-label-row">
                  <label class="cs-label" for="csMovieCanonicalSlug">Slug API gốc (Gộp &amp; 301 tự động)</label>
                  <span class="cs-section-meta">Tùy chọn</span>
                </div>
                <div class="cs-input-group has-actions actions-1">
                  <input type="text" id="csMovieCanonicalSlug" class="cs-input cs-input-mono" value="${sanitize(initialCanonicalSlug)}" placeholder="vd: biet-doi-sieu-anh-hung-5-ngay-tan-the (để trống nếu API chưa có)">
                  <div class="cs-input-actions">
                    <button type="button" class="cs-micro-btn" title="Xóa Slug gộp" aria-label="Xóa Slug gộp" onclick="AdminCore.clearInputValue(this)">
                      <i data-lucide="x" style="width:13px;height:13px;"></i>
                    </button>
                  </div>
                </div>
                <p style="margin:5px 0 0;font-size:11.5px;line-height:1.4;color:var(--text-muted, #94a3b8);">
                  Khi KKPhim/OPhim có phim nhưng khác slug, điền slug API vào đây: web tự <strong>redirect 301</strong> link cũ, <strong>ẩn bản trùng</strong> khỏi tìm kiếm/TV và <strong>gộp link riêng</strong> (MP4/R2) sang trang API chính.
                </p>
              </div>

              <div class="cs-field">
                <div class="cs-label-row">
                  <label class="cs-label" for="csMovieDefaultSource">Nguồn phát mặc định (Thứ tự chiếu khi gộp với API)</label>
                  <button type="button" class="btn btn-xs btn-outline" style="padding:2px 8px;font-size:11px;" onclick="AdminCore.loadAvailableDefaultSources()">↻ Làm mới API</button>
                </div>
                <input type="hidden" id="csMovieDefaultSource" value="${sanitize(initialDefaultSource || 'auto')}">
                <input type="hidden" id="csMovieMergeWithApi" value="${initialMergeWithApi ? '1' : '0'}">
                <div id="csDefaultSourcePanel" style="display:flex;flex-direction:column;gap:6px;margin-top:4px;">
                  <div style="padding:10px 12px;border-radius:8px;border:1px dashed #cbd5e1;font-size:12px;color:#64748b;">
                    Đang dò danh sách nguồn API (KKPhim, VSMov, OPhim, NguonC, R2/MP4)...
                  </div>
                </div>
                <p style="margin:5px 0 0;font-size:11.5px;line-height:1.4;color:var(--text-muted, #94a3b8);">
                  Chọn đúng nguồn có bản đẹp nhất làm <strong>máy chủ phát đầu tiên (#1)</strong>. Khi API có bản HD mới, anh chỉ cần chọn lại ở đây rồi bấm <strong>Lưu</strong> — không mất link riêng đã thêm.
                </p>
              </div>

              <div class="cs-grid-2">
                <div class="cs-field">
                  <div class="cs-label-row">
                    <label class="cs-label" for="csMovieQuality">Chất lượng hiển thị</label>
                  </div>
                  <input type="text" id="csMovieQuality" class="cs-input" value="${sanitize(initialQuality)}" placeholder="Bản Đẹp Rạp (Full HD)" oninput="AdminCore._syncChipGroup(this)">
                  ${renderPresetChips(QUALITY_PRESETS, initialQuality, '#csMovieQuality')}
                </div>

                <div class="cs-field">
                  <div class="cs-label-row">
                    <label class="cs-label" for="csMovieLang">Ngôn ngữ / Phiên bản</label>
                  </div>
                  <input type="text" id="csMovieLang" class="cs-input" value="${sanitize(initialLang)}" placeholder="Vietsub Full / Thuyết Minh" oninput="AdminCore._syncChipGroup(this)">
                  ${renderPresetChips(LANG_PRESETS, initialLang, '#csMovieLang')}
                </div>
              </div>

              <div class="cs-field">
                <div class="cs-label-row">
                  <label class="cs-label" for="csMoviePoster">Link Poster URL (Dọc 2:3)</label>
                </div>
                <div class="cs-input-group has-actions actions-2">
                  <input type="text" id="csMoviePoster" class="cs-input cs-input-mono" value="${sanitize(initialPoster)}" placeholder="https://.../poster.jpg" oninput="AdminCore.updateCustomMediaPreviews()">
                  <div class="cs-input-actions">
                    <button type="button" class="cs-micro-btn" title="Dán link Poster" aria-label="Dán link Poster" onclick="AdminCore.pasteIntoInput(this)">
                      <i data-lucide="clipboard-paste" style="width:13px;height:13px;"></i>
                    </button>
                    <button type="button" class="cs-micro-btn" title="Xóa link Poster" aria-label="Xóa link Poster" onclick="AdminCore.clearInputValue(this)">
                      <i data-lucide="x" style="width:13px;height:13px;"></i>
                    </button>
                  </div>
                </div>
              </div>

              <div class="cs-field">
                <div class="cs-label-row">
                  <label class="cs-label" for="csMovieThumb">Link Thumbnail ngang (Backdrop 16:9)</label>
                </div>
                <div class="cs-input-group has-actions actions-2">
                  <input type="text" id="csMovieThumb" class="cs-input cs-input-mono" value="${sanitize(initialThumb)}" placeholder="https://... (tự lấy Poster nếu để trống)" oninput="AdminCore.updateCustomMediaPreviews()">
                  <div class="cs-input-actions">
                    <button type="button" class="cs-micro-btn" title="Dán link Backdrop" aria-label="Dán link Backdrop" onclick="AdminCore.pasteIntoInput(this)">
                      <i data-lucide="clipboard-paste" style="width:13px;height:13px;"></i>
                    </button>
                    <button type="button" class="cs-micro-btn" title="Xóa link Backdrop" aria-label="Xóa link Backdrop" onclick="AdminCore.clearInputValue(this)">
                      <i data-lucide="x" style="width:13px;height:13px;"></i>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <!-- 4. Danh sách máy chủ phát Stream Video -->
          <section class="cs-section">
            <div class="cs-section-head">
              <div class="cs-section-title">
                <i data-lucide="server" style="width:14px;height:14px;color:var(--primary);"></i>
                <span>Danh sách luồng phát (R2 / M3U8 / MP4 / Embed)</span>
              </div>
              <span class="cs-section-meta" id="csServerCountMeta">${existingServers.length} máy chủ</span>
            </div>

            <div id="csServersList">
              ${existingServers.map((srv, idx) => renderServerBlock(srv, idx, existingServers.length)).join('')}
            </div>

            <button type="button" class="cs-add-server-btn" onclick="AdminCore.addCustomServerBlock()">
              <i data-lucide="plus-circle" style="width:15px;height:15px;"></i>
              <span>Thêm Máy Chủ Dự Phòng</span>
            </button>

            <div class="cs-info-note">
              <i data-lucide="shield-check" style="width:15px;height:15px;color:#059669;flex-shrink:0;margin-top:1px;"></i>
              <span>Hỗ trợ nhiều máy chủ dự phòng (Cloudflare R2, HLS M3U8, MP4 trực tiếp, Iframe Embed). Proxy bảo mật tự động phân biệt và bảo vệ từng máy chủ phát.</span>
            </div>
          </section>

          <!-- 5. Màn hình kiểm tra phát sóng trực tiếp (Obsidian Monitor) -->
          <section class="cs-section">
            <div class="cs-section-head">
              <div class="cs-section-title">
                <i data-lucide="monitor-play" style="width:14px;height:14px;color:#0284c7;"></i>
                <span>Kiểm tra &amp; Phát thử (Live Monitor)</span>
              </div>
              <span class="cs-section-meta">HLS.js / MP4 / Embed</span>
            </div>

            <div class="cs-monitor-shell" id="csMonitorShell">
              <div class="cs-monitor-bar">
                <div class="cs-monitor-status">
                  <span class="cs-monitor-led" id="csMonitorLed"></span>
                  <span id="csMonitorStatusText">Chế độ chờ • Sẵn sàng kiểm tra</span>
                </div>
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  <div class="cs-monitor-tabs" id="csMonitorTabs"></div>
                  <button type="button" class="cs-monitor-stop" id="csMonitorStopBtn" onclick="AdminCore.stopCustomStreamPreview()" style="display:none;">
                    <i data-lucide="square" style="width:10px;height:10px;"></i>
                    <span>Dừng</span>
                  </button>
                </div>
              </div>
              <div id="csPreviewPlayerContainer" class="cs-monitor-viewport">
                <div id="csPreviewPlaceholder" class="cs-monitor-empty" role="button" tabindex="0"
                     onclick="AdminCore.testCustomStreamPreview(0)"
                     onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();AdminCore.testCustomStreamPreview(0);}">
                  <div class="cs-monitor-play-ring">
                    <i data-lucide="play" style="width:20px;height:20px;margin-left:2px;"></i>
                  </div>
                  <strong style="font-size:12.5px;color:#e2e8f0;font-weight:700;">Nhấn để phát thử Máy chủ #1</strong>
                  <span style="font-size:11px;color:#94a3b8;">Hoặc chọn nút "Phát thử" trên bất kỳ thẻ máy chủ nào</span>
                </div>
              </div>
            </div>
          </section>

          <!-- 6. Khu vực xóa link tùy biến -->
          <div id="csDangerZoneSlot">
            ${hasCustom ? `
              <div class="cs-danger-zone">
                <div style="min-width:0;">
                  <strong style="display:block;font-size:12.5px;font-weight:800;color:#be123c;">Gỡ bỏ luồng phát tùy biến</strong>
                  <span style="display:block;font-size:11.5px;color:#9f1239;">Đưa phim về nguồn mặc định của hệ thống / API gốc.</span>
                </div>
                <button type="button" class="cs-srv-btn is-danger" onclick="AdminCore.deleteCustomStream('${sanitize(initialSlug)}')">
                  <i data-lucide="trash-2" style="width:12px;height:12px;"></i>
                  <span>Xóa Link Tùy Biến</span>
                </button>
              </div>
            ` : ''}
          </div>
        </div>
      `;

      renderScopedIcons(content);
      AdminCore.syncCustomMonitorTabs();
      AdminCore.updateCustomStreamReadiness();

      // Cài đặt sự kiện tìm kiếm phim với debounce + Escape + click ngoài đóng dropdown
      let searchTimeout = null;
      const searchBox = document.getElementById('csSearchBox');
      const searchInput = document.getElementById('csSearchMovieInput');
      const resultsBox = document.getElementById('csSearchResults');
      const loadingInd = document.getElementById('csSearchLoading');
      const clearBtn = document.getElementById('csSearchClearBtn');

      const handleOutsideSearchClick = (ev) => {
        if (searchBox && resultsBox && !searchBox.contains(ev.target)) {
          resultsBox.style.display = 'none';
        }
      };
      document.addEventListener('click', handleOutsideSearchClick);
      activeDrawerCleanup = () => {
        clearTimeout(searchTimeout);
        document.removeEventListener('click', handleOutsideSearchClick);
      };

      if (searchInput && resultsBox) {
        searchInput.addEventListener('keydown', (e) => {
          if (e.key === 'Escape' && resultsBox.style.display !== 'none') {
            e.preventDefault();
            e.stopPropagation();
            resultsBox.style.display = 'none';
          }
        });

        searchInput.addEventListener('input', (e) => {
          const val = e.target.value.trim();
          clearTimeout(searchTimeout);
          if (clearBtn) clearBtn.style.display = val ? 'inline-flex' : 'none';
          if (!val) {
            resultsBox.style.display = 'none';
            if (loadingInd) loadingInd.style.display = 'none';
            return;
          }
          if (loadingInd) loadingInd.style.display = 'inline-flex';
          searchTimeout = setTimeout(async () => {
            try {
              const res = await fetch(`/api/movies/search-admin?keyword=${encodeURIComponent(val)}`, {
                credentials: 'same-origin',
                signal: getPageSignal()
              });
              const data = await res.json();
              if (loadingInd) loadingInd.style.display = 'none';
              if (data.success && Array.isArray(data.items) && data.items.length > 0) {
                const topItems = data.items.slice(0, 8);
                AdminCore._csSearchCache = topItems.map((m) => {
                  const poster = m.poster_url || m.thumb_url || '';
                  const thumb = m.thumb_url || m.poster_url || '';
                  const fullPoster = poster ? (poster.startsWith('http') ? poster : `https://phimimg.com/${poster.replace(/^\//, '')}`) : '';
                  const fullThumb = thumb ? (thumb.startsWith('http') ? thumb : `https://phimimg.com/${thumb.replace(/^\//, '')}`) : '';
                  return {
                    slug: m.slug,
                    name: m.name,
                    origin_name: m.origin_name || '',
                    poster_url: fullPoster,
                    thumb_url: fullThumb,
                    year: m.year,
                    content: m.content || '',
                    is_momo: !!m.is_momo
                  };
                });

                resultsBox.style.display = 'block';
                resultsBox.innerHTML = AdminCore._csSearchCache.map((m, idx) => {
                  const thumbPoster = adminMediaThumb(m.poster_url, 120, 80);
                  return `
                    <div class="cs-search-item" onclick="AdminCore.selectMovieForCustomStream(${idx})">
                      <img class="cs-search-thumb" src="${sanitize(thumbPoster)}" data-original-url="${sanitize(m.poster_url)}" loading="lazy" decoding="async" alt="" onerror="if(this.dataset.originalUrl && this.src !== this.dataset.originalUrl){ this.src = this.dataset.originalUrl; }">
                      <div style="flex:1;min-width:0;">
                        <div style="font-size:12.5px;font-weight:700;color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:flex;align-items:center;gap:6px;">
                          ${m.is_momo ? '<span class="cs-search-rap-badge">RẠP</span>' : ''}<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${sanitize(m.name)}</span>
                        </div>
                        <div style="font-size:11px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${sanitize(m.origin_name || m.slug)}${m.year ? ' • ' + sanitize(m.year) : ''}</div>
                      </div>
                      <span style="font-size:11px;color:var(--primary);font-weight:700;display:inline-flex;align-items:center;gap:3px;flex-shrink:0;">
                        <span>Chọn</span><i data-lucide="arrow-right" style="width:12px;height:12px;"></i>
                      </span>
                    </div>
                  `;
                }).join('');
                renderScopedIcons(resultsBox);
              } else {
                resultsBox.style.display = 'block';
                resultsBox.innerHTML = '<div style="padding:14px;text-align:center;font-size:12px;color:var(--text-muted);">Không tìm thấy phim phù hợp</div>';
              }
            } catch (err) {
              if (loadingInd) loadingInd.style.display = 'none';
            }
          }, 300);
        });
      }

      // Nút Lưu trên Footer Drawer
      const primaryBtn = document.getElementById('drawerPrimaryBtn');
      if (primaryBtn) {
        AdminCore._setStudioPublishBtn(false);
        primaryBtn.onclick = async () => {
          await AdminCore.saveCustomStream();
        };
      }

      // Tự động nạp danh sách nguồn API thực tế (KKPhim, VSMov, OPhim, NguonC, R2/MP4) để Admin chọn nguồn #1
      if (initialSlug || initialCanonicalSlug) {
        AdminCore.loadAvailableDefaultSources(initialCanonicalSlug || initialSlug);
      }
    },

    _detectAdminSourceMeta: (srv, idx) => {
      const sName = String((srv && (srv.original_server_name || srv.server_name)) || `Máy chủ #${idx + 1}`);
      const ep0 = (srv && Array.isArray(srv.server_data) && srv.server_data[0]) || {};
      const m3u8 = String(ep0.link_m3u8 || '').trim();
      const embed = String(ep0.link_embed || '').trim();
      const primaryUrl = m3u8 || embed;
      const lower = `${sName} ${m3u8} ${embed}`.toLowerCase();

      let provKey = 'other';
      let provLabel = 'API Khác';
      let badgeBg = '#f1f5f9';
      let badgeColor = '#334155';

      if (lower.includes('.r2.dev') || lower.includes('r2.cloudflarestorage')) {
        provKey = 'r2'; provLabel = 'Cloudflare R2'; badgeBg = '#fef3c7'; badgeColor = '#92400e';
      } else if (srv && srv.is_custom) {
        provKey = 'custom'; provLabel = 'Link riêng (Admin)'; badgeBg = '#dcfce7'; badgeColor = '#166534';
      } else if (lower.includes('streamvsmov.com') || lower.includes('vsmov')) {
        provKey = 'vsmov'; provLabel = 'VSMov'; badgeBg = '#ffedd5'; badgeColor = '#9a3412';
      } else if (lower.includes('kvp') || lower.includes('kkphim') || lower.includes('phim1280.tv')) {
        provKey = 'kkphim'; provLabel = 'KKPhim'; badgeBg = '#dbeafe'; badgeColor = '#1e40af';
      } else if (lower.includes('ophim')) {
        provKey = 'ophim'; provLabel = 'OPhim'; badgeBg = '#e0e7ff'; badgeColor = '#3730a3';
      } else if (lower.includes('nguonc')) {
        provKey = 'nguonc'; provLabel = 'NguonC'; badgeBg = '#f3e8ff'; badgeColor = '#6b21a8';
      } else if (lower.includes('sofaflix')) {
        provKey = 'sofaflix'; provLabel = 'SofaFlix'; badgeBg = '#fce7f3'; badgeColor = '#9d174d';
      }

      let streamType = 'STREAM';
      if (/\.mp4(\?|#|$)/i.test(primaryUrl)) streamType = 'DIRECT MP4';
      else if (/\.m3u8(\?|#|$)/i.test(primaryUrl)) streamType = 'HLS M3U8';
      else if (embed) streamType = 'EMBED';

      let hostText = '';
      if (primaryUrl) {
        try {
          const u = new URL(primaryUrl, window.location.origin);
          hostText = u.pathname.startsWith('/api/stream/') ? u.pathname : u.hostname;
        } catch (_) {
          hostText = primaryUrl.slice(0, 48);
        }
      }

      // Khóa chọn chuẩn: link riêng ưu tiên url:<key> (bỏ hostname cho /api/stream/ để khớp cả localhost & aphim.store)
      let selectKey = `provider:${provKey}`;
      if ((provKey === 'custom' || provKey === 'r2') && primaryUrl) {
        try {
          const u = new URL(primaryUrl, window.location.origin);
          const normPath = u.pathname.replace(/\/+/g, '/').replace(/\/+$/, '').toLowerCase();
          if (normPath.startsWith('/api/stream/')) {
            const sv = u.searchParams.get('sv') || '';
            selectKey = `url:${normPath}${sv ? `?sv=${sv}` : ''}`;
          } else {
            selectKey = `url:${u.hostname.toLowerCase()}${normPath}`;
          }
        } catch (_) {}
      }

      return { sName, provKey, provLabel, badgeBg, badgeColor, streamType, hostText, epCount: (srv?.server_data || []).length, selectKey };
    },

    selectDefaultSourceKey: (key) => {
      const hidden = document.getElementById('csMovieDefaultSource');
      if (hidden) hidden.value = key || 'auto';
      const panel = document.getElementById('csDefaultSourcePanel');
      if (!panel) return;
      panel.querySelectorAll('.cs-src-option').forEach(el => {
        const active = el.getAttribute('data-source-key') === (key || 'auto');
        el.style.borderColor = active ? '#2563eb' : '#e2e8f0';
        el.style.background = active ? '#eff6ff' : '#ffffff';
        const pill = el.querySelector('.cs-src-active-pill');
        if (pill) pill.style.display = active ? 'inline-flex' : 'none';
      });
    },

    loadAvailableDefaultSources: async (slugOverride = '') => {
      const panel = document.getElementById('csDefaultSourcePanel');
      if (!panel) return;
      const slug = (slugOverride || document.getElementById('csMovieCanonicalSlug')?.value || document.getElementById('csMovieSlug')?.value || '').trim().toLowerCase();
      if (!slug) {
        panel.innerHTML = '<div style="padding:10px 12px;border-radius:8px;border:1px dashed #cbd5e1;font-size:12px;color:#64748b;">Chưa có Slug phim để dò nguồn API.</div>';
        return;
      }
      panel.innerHTML = '<div style="padding:10px 12px;border-radius:8px;border:1px dashed #cbd5e1;font-size:12px;color:#64748b;">Đang tải danh sách nguồn API thực tế...</div>';
      try {
        const res = await fetch(`/api/movie-merged/${encodeURIComponent(slug)}?t=${Date.now()}`, { credentials: 'same-origin' });
        const data = await res.json();
        const eps = (data && Array.isArray(data.episodes)) ? data.episodes : [];
        const currentKey = (document.getElementById('csMovieDefaultSource')?.value || 'auto').trim().toLowerCase();

        const autoCard = `
          <button type="button" class="cs-src-option" data-source-key="auto" onclick="AdminCore.selectDefaultSourceKey('auto')"
            style="width:100%;text-align:left;padding:9px 11px;border-radius:9px;border:1.5px solid #e2e8f0;background:#fff;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div style="min-width:0;">
              <div style="font-size:12.5px;font-weight:700;color:#0f172a;">⚡ Tự động theo tốc độ (Mặc định hệ thống)</div>
              <div style="font-size:11px;color:#64748b;margin-top:2px;">R2 / Link riêng → VSMov HLS → KKPhim → OPhim → Embed</div>
            </div>
            <span class="cs-src-active-pill" style="display:none;background:#2563eb;color:#fff;font-size:10.5px;font-weight:700;padding:2px 7px;border-radius:999px;white-space:nowrap;">Đang chọn</span>
          </button>
        `;

        const cards = eps.map((srv, idx) => {
          const meta = AdminCore._detectAdminSourceMeta(srv, idx);
          const safeKey = sanitize(meta.selectKey);
          return `
            <button type="button" class="cs-src-option" data-source-key="${safeKey}" onclick="AdminCore.selectDefaultSourceKey('${safeKey}')"
              style="width:100%;text-align:left;padding:9px 11px;border-radius:9px;border:1.5px solid #e2e8f0;background:#fff;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <div style="min-width:0;flex:1;">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  <span style="font-size:10.5px;font-weight:800;padding:2px 6px;border-radius:5px;background:${meta.badgeBg};color:${meta.badgeColor};">${sanitize(meta.provLabel)}</span>
                  <span style="font-size:12.5px;font-weight:700;color:#0f172a;">${sanitize(meta.sName)}</span>
                  <span style="font-size:10.5px;color:#64748b;font-weight:600;">#${idx + 1} hiện tại</span>
                </div>
                <div style="font-size:11px;color:#475569;margin-top:3px;font-family:monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                  ${sanitize(meta.streamType)}${meta.hostText ? ' · ' + sanitize(meta.hostText) : ''} · ${meta.epCount} tập
                </div>
              </div>
              <span class="cs-src-active-pill" style="display:none;background:#2563eb;color:#fff;font-size:10.5px;font-weight:700;padding:2px 7px;border-radius:999px;white-space:nowrap;">Ưu tiên #1</span>
            </button>
          `;
        }).join('');

        panel.innerHTML = autoCard + (cards || '<div style="padding:8px 10px;font-size:11.5px;color:#64748b;">Chưa phát hiện nguồn API nào cho slug này.</div>');
        AdminCore.selectDefaultSourceKey(currentKey);
      } catch (e) {
        panel.innerHTML = '<div style="padding:10px 12px;border-radius:8px;border:1px solid #fecaca;background:#fef2f2;font-size:12px;color:#991b1b;">Không tải được danh sách API lúc này. Bấm "↻ Làm mới API" để thử lại.</div>';
      }
    },

    addCustomServerBlock: () => {
      const listEl = document.getElementById('csServersList');
      if (!listEl || !AdminCore._renderCustomServerBlock) return;
      const idx = listEl.querySelectorAll('.cs-server-block').length;
      listEl.insertAdjacentHTML('beforeend', AdminCore._renderCustomServerBlock({
        server_name: `Vietsub #${idx + 1} (Link Phụ R2)`,
        ep_name: 'Full',
        ep_slug: 'tap-full',
        link_m3u8: '',
        link_embed: ''
      }, idx, idx + 1));
      AdminCore.reindexCustomServers();
      renderScopedIcons(listEl);
    },

    duplicateCustomServerBlock: (idx) => {
      const listEl = document.getElementById('csServersList');
      if (!listEl || !AdminCore._renderCustomServerBlock) return;
      const blocks = Array.from(listEl.querySelectorAll('.cs-server-block'));
      const src = blocks[idx];
      if (!src) return;

      const srcName = (src.querySelector('.cs-srv-name')?.value || '').trim();
      const cloneData = {
        server_name: srcName ? `${srcName} (Bản sao)` : `Máy chủ #${blocks.length + 1}`,
        ep_name: (src.querySelector('.cs-srv-ep')?.value || '').trim() || 'Full',
        ep_slug: 'tap-full',
        link_m3u8: (src.querySelector('.cs-srv-m3u8')?.value || '').trim(),
        link_embed: (src.querySelector('.cs-srv-embed')?.value || '').trim()
      };
      src.insertAdjacentHTML('afterend', AdminCore._renderCustomServerBlock(cloneData, idx + 1, blocks.length + 1));
      AdminCore.reindexCustomServers();
      renderScopedIcons(listEl);
      showToast('Đã nhân bản máy chủ phát!', 'info');
    },

    moveCustomServerBlock: (idx, dir) => {
      const listEl = document.getElementById('csServersList');
      if (!listEl) return;
      const blocks = Array.from(listEl.querySelectorAll('.cs-server-block'));
      const targetIdx = idx + Number(dir || 0);
      if (idx < 0 || idx >= blocks.length || targetIdx < 0 || targetIdx >= blocks.length) return;

      if (dir < 0) {
        listEl.insertBefore(blocks[idx], blocks[targetIdx]);
      } else {
        listEl.insertBefore(blocks[targetIdx], blocks[idx]);
      }
      AdminCore.reindexCustomServers();
    },

    removeCustomServerBlock: (idx) => {
      const listEl = document.getElementById('csServersList');
      if (!listEl) return;
      const blocks = Array.from(listEl.querySelectorAll('.cs-server-block'));
      if (blocks.length <= 1) {
        showToast('Cần giữ lại ít nhất 1 máy chủ phát!', 'warning');
        return;
      }
      const target = blocks[idx];
      if (!target) return;
      const wasPlaying = target.classList.contains('is-playing');
      target.remove();
      if (wasPlaying) {
        AdminCore.stopCustomStreamPreview(true);
      }
      AdminCore.reindexCustomServers();
    },

    reindexCustomServers: () => {
      const blocks = Array.from(document.querySelectorAll('#csServersList .cs-server-block'));
      const total = blocks.length;
      let playingIdx = -1;

      blocks.forEach((b, idx) => {
        b.setAttribute('data-cs-idx', String(idx));
        if (b.classList.contains('is-playing')) playingIdx = idx;

        const numBadge = b.querySelector('[data-cs-num]');
        if (numBadge) numBadge.textContent = `#${idx + 1}`;

        const playBtn = b.querySelector('[data-cs-action="play"]') || b.querySelector('button[onclick*="testCustomStreamPreview"]');
        if (playBtn) playBtn.setAttribute('onclick', `AdminCore.testCustomStreamPreview(${idx})`);

        const dupBtn = b.querySelector('[data-cs-action="dup"]');
        if (dupBtn) dupBtn.setAttribute('onclick', `AdminCore.duplicateCustomServerBlock(${idx})`);

        const upBtn = b.querySelector('[data-cs-action="up"]');
        if (upBtn) {
          upBtn.setAttribute('onclick', `AdminCore.moveCustomServerBlock(${idx}, -1)`);
          upBtn.disabled = idx === 0;
        }

        const downBtn = b.querySelector('[data-cs-action="down"]');
        if (downBtn) {
          downBtn.setAttribute('onclick', `AdminCore.moveCustomServerBlock(${idx}, 1)`);
          downBtn.disabled = idx >= total - 1;
        }

        const delBtn = b.querySelector('[data-cs-action="del"]');
        if (delBtn) {
          delBtn.setAttribute('onclick', `AdminCore.removeCustomServerBlock(${idx})`);
          delBtn.style.display = (total > 1 || idx > 0) ? '' : 'none';
        }
      });

      AdminCore._csPlayingIdx = playingIdx;
      const countMeta = document.getElementById('csServerCountMeta');
      if (countMeta) countMeta.textContent = `${total} máy chủ`;

      AdminCore.syncCustomMonitorTabs();
      AdminCore.updateCustomStreamReadiness();
    },

    selectMovieForCustomStream: (itemOrIndexOrJson) => {
      try {
        let m = null;
        if (typeof itemOrIndexOrJson === 'number') {
          m = (AdminCore._csSearchCache || [])[itemOrIndexOrJson] || null;
        } else if (typeof itemOrIndexOrJson === 'string') {
          m = JSON.parse(itemOrIndexOrJson.replace(/&quot;/g, '"'));
        } else if (itemOrIndexOrJson && typeof itemOrIndexOrJson === 'object') {
          m = itemOrIndexOrJson;
        }
        if (!m) return;

        const nameInput = document.getElementById('csMovieName');
        const slugInput = document.getElementById('csMovieSlug');
        const posterInput = document.getElementById('csMoviePoster');
        const thumbInput = document.getElementById('csMovieThumb');
        const resultsBox = document.getElementById('csSearchResults');
        const searchInput = document.getElementById('csSearchMovieInput');
        const clearBtn = document.getElementById('csSearchClearBtn');

        if (nameInput) nameInput.value = m.name || '';
        if (slugInput) slugInput.value = m.slug || '';
        if (posterInput) posterInput.value = m.poster_url || '';
        if (thumbInput) thumbInput.value = m.thumb_url || m.poster_url || '';
        if (resultsBox) resultsBox.style.display = 'none';
        if (searchInput) searchInput.value = '';
        if (clearBtn) clearBtn.style.display = 'none';

        AdminCore.stopCustomStreamPreview(true);
        AdminCore.updateCustomMediaPreviews();
        AdminCore.updateCustomStreamReadiness();

        AdminCore._csExtraMeta = {
          origin_name: m.origin_name || '',
          thumb_url: m.thumb_url || m.poster_url || '',
          content: m.content || '',
          year: m.year || new Date().getFullYear()
        };

        // Tự động kiểm tra xem phim đã có stream chưa
        if (m.slug) {
          fetch(`/api/admin/custom-streams/${encodeURIComponent(m.slug)}`, {
            headers: { 'Authorization': 'Bearer ' + getAdminToken() },
            credentials: 'same-origin',
            signal: getPageSignal()
          }).then(r => r.json()).then(data => {
            const liveBannerSlot = document.getElementById('csLiveBannerSlot');
            const dangerZoneSlot = document.getElementById('csDangerZoneSlot');

            if (data.success && data.item) {
              const it = data.item;
              const listEl = document.getElementById('csServersList');
              const qualityInput = document.getElementById('csMovieQuality');
              const langInput = document.getElementById('csMovieLang');
              const canonicalInput = document.getElementById('csMovieCanonicalSlug');
              const defaultSrcInput = document.getElementById('csMovieDefaultSource');
              const mergeApiInput = document.getElementById('csMovieMergeWithApi');

              if (canonicalInput) {
                canonicalInput.value = it.canonical_slug || '';
              }
              if (defaultSrcInput) {
                defaultSrcInput.value = it.default_source || 'auto';
              }
              if (mergeApiInput) {
                mergeApiInput.value = it.merge_with_api ? '1' : '0';
              }
              if (AdminCore.loadAvailableDefaultSources) {
                AdminCore.loadAvailableDefaultSources(it.canonical_slug || it.slug);
              }
              if (qualityInput && it.quality) {
                qualityInput.value = it.quality;
                AdminCore._syncChipGroup(qualityInput);
              }
              if (langInput && it.lang) {
                langInput.value = it.lang;
                AdminCore._syncChipGroup(langInput);
              }

              const serverCount = Array.isArray(it.episodes) && it.episodes.length > 0 ? it.episodes.length : 1;
              if (listEl && Array.isArray(it.episodes) && it.episodes.length > 0 && AdminCore._renderCustomServerBlock) {
                listEl.innerHTML = it.episodes.map((srv, idx) => {
                  const firstEp = srv.server_data?.[0] || {};
                  return AdminCore._renderCustomServerBlock({
                    server_name: srv.server_name || `APhim VIP Server #${idx + 1}`,
                    ep_name: firstEp.name || 'Full',
                    ep_slug: firstEp.slug || 'tap-full',
                    link_m3u8: firstEp.link_m3u8 || '',
                    link_embed: firstEp.link_embed || ''
                  }, idx, it.episodes.length);
                }).join('');
                AdminCore.reindexCustomServers();
                renderScopedIcons(listEl);
              }

              AdminCore._setStudioStatusPill(true, serverCount);
              if (liveBannerSlot) {
                liveBannerSlot.innerHTML = AdminCore._renderLiveBannerHtml(m.slug, serverCount);
                renderScopedIcons(liveBannerSlot);
              }
              if (dangerZoneSlot) {
                dangerZoneSlot.innerHTML = `
                  <div class="cs-danger-zone">
                    <div style="min-width:0;">
                      <strong style="display:block;font-size:12.5px;font-weight:800;color:#be123c;">Gỡ bỏ luồng phát tùy biến</strong>
                      <span style="display:block;font-size:11.5px;color:#9f1239;">Đưa phim về nguồn mặc định của hệ thống / API gốc.</span>
                    </div>
                    <button type="button" class="cs-srv-btn is-danger" onclick="AdminCore.deleteCustomStream('${sanitize(m.slug)}')">
                      <i data-lucide="trash-2" style="width:12px;height:12px;"></i>
                      <span>Xóa Link Tùy Biến</span>
                    </button>
                  </div>
                `;
                renderScopedIcons(dangerZoneSlot);
              }

              showToast(`Phim "${it.name}" đã có ${serverCount} luồng phát trên hệ thống!`, 'info');
            } else {
              AdminCore._setStudioStatusPill(false, 0);
              if (liveBannerSlot) liveBannerSlot.innerHTML = '';
              if (dangerZoneSlot) dangerZoneSlot.innerHTML = '';
            }
          }).catch(() => {});
        }
      } catch (e) {
        console.error('Lỗi chọn phim:', e);
      }
    },

    _normalizeAdminStreamUrl: (rawUrl) => {
      if (!rawUrl || typeof rawUrl !== 'string') return '';
      return rawUrl.trim().replace(/\.(m3u8|mp4|webm|m4v|mov|mkv)\/+($|[?#])/i, '.$1$2');
    },

    _ensureAdminHlsJs: () => {
      if (window.Hls) return Promise.resolve(window.Hls);
      if (AdminCore._hlsLoadPromise) return AdminCore._hlsLoadPromise;
      AdminCore._hlsLoadPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = '/js/hls.min.js';
        script.async = true;
        script.onload = () => resolve(window.Hls);
        script.onerror = () => {
          AdminCore._hlsLoadPromise = null;
          reject(new Error('Không thể nạp thư viện hls.min.js'));
        };
        document.head.appendChild(script);
      });
      return AdminCore._hlsLoadPromise;
    },

    stopCustomStreamPreview: (silent = false) => {
      destroyActiveHlsPreview();
      document.querySelectorAll('#csServersList .cs-server-block').forEach((b) => {
        b.classList.remove('is-playing');
      });

      const led = document.getElementById('csMonitorLed');
      const statusText = document.getElementById('csMonitorStatusText');
      const stopBtn = document.getElementById('csMonitorStopBtn');
      const container = document.getElementById('csPreviewPlayerContainer');

      if (led) led.classList.remove('is-live', 'is-error');
      if (statusText) statusText.textContent = 'Chế độ chờ • Sẵn sàng kiểm tra';
      if (stopBtn) stopBtn.style.display = 'none';

      if (container) {
        container.innerHTML = `
          <div id="csPreviewPlaceholder" class="cs-monitor-empty" role="button" tabindex="0"
               onclick="AdminCore.testCustomStreamPreview(0)"
               onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();AdminCore.testCustomStreamPreview(0);}">
            <div class="cs-monitor-play-ring">
              <i data-lucide="play" style="width:20px;height:20px;margin-left:2px;"></i>
            </div>
            <strong style="font-size:12.5px;color:#e2e8f0;font-weight:700;">Nhấn để phát thử Máy chủ #1</strong>
            <span style="font-size:11px;color:#94a3b8;">Hoặc chọn nút "Phát thử" trên bất kỳ thẻ máy chủ nào</span>
          </div>
        `;
        renderScopedIcons(container);
      }

      AdminCore.syncCustomMonitorTabs();
      if (!silent) showToast('Đã dừng màn hình phát thử.', 'info');
    },

    testCustomStreamPreview: async (serverIdx = 0) => {
      destroyActiveHlsPreview();
      const container = document.getElementById('csPreviewPlayerContainer');
      const blocks = Array.from(document.querySelectorAll('#csServersList .cs-server-block'));
      const safeIdx = (serverIdx >= 0 && serverIdx < blocks.length) ? serverIdx : 0;
      const targetBlock = blocks[safeIdx];
      const m3u8Input = targetBlock?.querySelector('.cs-srv-m3u8');
      const embedInput = targetBlock?.querySelector('.cs-srv-embed');

      const rawM3u8 = (m3u8Input?.value || '').trim();
      const rawEmbed = (embedInput?.value || '').trim();
      let m3u8 = AdminCore._normalizeAdminStreamUrl(rawM3u8);
      let embed = AdminCore._normalizeAdminStreamUrl(rawEmbed);

      // Tự động dọn dấu "/" thừa sau .m3u8/ hoặc .mp4/ ngay trên ô nhập
      if (m3u8 !== rawM3u8 && m3u8Input) {
        m3u8Input.value = m3u8;
        AdminCore.onCustomServerFieldChange(m3u8Input);
        showToast('Đã tự động bỏ dấu "/" thừa ở cuối link video!', 'info');
      }
      if (embed !== rawEmbed && embedInput) {
        embedInput.value = embed;
        AdminCore.onCustomServerFieldChange(embedInput);
      }

      if (!container) return;
      if (!m3u8 && !embed) {
        AdminCore.stopCustomStreamPreview(true);
        showToast('Vui lòng nhập Link M3U8/MP4 hoặc Link Embed để phát thử!', 'warning');
        return;
      }

      // Đánh dấu thẻ máy chủ đang phát + cập nhật Monitor telemetry
      const proto = AdminCore._detectStreamProtocol(m3u8, embed);
      AdminCore._csPlayingIdx = safeIdx;
      blocks.forEach((b, idx) => {
        b.classList.toggle('is-playing', idx === safeIdx);
      });

      const led = document.getElementById('csMonitorLed');
      const statusText = document.getElementById('csMonitorStatusText');
      const stopBtn = document.getElementById('csMonitorStopBtn');
      const monitorShell = document.getElementById('csMonitorShell');

      if (led) {
        led.classList.remove('is-error');
        led.classList.add('is-live');
      }
      if (statusText) {
        statusText.textContent = `ĐANG PHÁT • Máy chủ #${safeIdx + 1} (${proto.label})`;
      }
      if (stopBtn) stopBtn.style.display = 'inline-flex';
      AdminCore.syncCustomMonitorTabs();

      if (monitorShell && typeof monitorShell.scrollIntoView === 'function') {
        try {
          const rect = monitorShell.getBoundingClientRect();
          const drawerBody = document.getElementById('drawerContent');
          const bodyRect = drawerBody ? drawerBody.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
          if (rect.bottom > bodyRect.bottom || rect.top < bodyRect.top) {
            monitorShell.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        } catch (_) {}
      }

      const markMonitorError = (reason) => {
        if (led) {
          led.classList.remove('is-live');
          led.classList.add('is-error');
        }
        if (statusText) {
          statusText.textContent = `LỖI LUỒNG • Máy chủ #${safeIdx + 1} (${reason})`;
        }
      };

      // Nếu admin dán nhầm link trực tiếp .m3u8 / .mp4 vào ô Embed Iframe -> tự phát bằng trình phát video & nhắc nhẹ
      const embedIsDirectMedia = Boolean(embed && !m3u8 && /\.(m3u8|mp4|webm|m4v)(\?|#|$)/i.test(embed));
      if (embed && !m3u8 && !embedIsDirectMedia) {
        container.innerHTML = `
          <iframe src="${sanitize(embed)}" style="position:absolute;top:0;left:0;width:100%;height:100%;border:0;" allowfullscreen allow="autoplay; fullscreen"></iframe>
        `;
        showToast('Đang phát thử luồng Embed Iframe...', 'info');
        return;
      }

      const streamUrl = m3u8 || embed;
      if (embedIsDirectMedia) {
        showToast('Phát hiện link M3U8/MP4 trong ô Embed — tự động chuyển sang trình phát trực tiếp!', 'info');
      }

      const isDirectVideo = /\.(mp4|webm|m4v)(\?|#|$)/i.test(streamUrl);
      container.innerHTML = `
        <video id="csTestVideo" controls autoplay playsinline style="position:absolute;top:0;left:0;width:100%;height:100%;background:#000;object-fit:contain;"></video>
      `;

      const video = document.getElementById('csTestVideo');
      if (video) {
        video.addEventListener('error', () => {
          markMonitorError('MEDIA_ERROR');
        }, { once: true });
      }

      if (isDirectVideo) {
        video.src = streamUrl;
        video.play().catch(e => console.log('Autoplay prevented:', e));
        showToast('Đang phát thử video MP4 trực tiếp...', 'info');
        return;
      }

      // Luồng M3U8 HLS (bao gồm HLS v6 / Twitter video.twimg.com / audio+video .m4s tách riêng)
      try {
        await AdminCore._ensureAdminHlsJs();
      } catch (err) {
        console.warn('Lazy-load hls.min.js failed:', err);
      }

      if (window.Hls && window.Hls.isSupported()) {
        const hls = new window.Hls({
          enableWorker: true,
          progressive: true,
          lowLatencyMode: false,
          backBufferLength: 30,
          fetchSetup: (context, initParams) => {
            initParams.referrerPolicy = 'no-referrer';
            return new Request(context.url, initParams);
          }
        });
        activeHlsPreviewInstance = hls;
        hls.loadSource(streamUrl);
        hls.attachMedia(video);
        hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
          video.play().catch(e => console.log('Autoplay prevented:', e));
          showToast('Luồng M3U8 HLS hợp lệ, đang phát thử!', 'success');
        });
        hls.on(window.Hls.Events.ERROR, (event, data) => {
          if (data && data.fatal) {
            const detail = data.details || data.type || 'NETWORK_ERROR';
            const httpCode = data.response?.code ? ` (HTTP ${data.response.code})` : '';
            markMonitorError(`${detail}${httpCode}`);
            showToast(`Lỗi tải luồng M3U8: ${detail}${httpCode}`, 'error');
          }
        });
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = streamUrl;
        video.play().catch(() => {});
        showToast('Đang phát thử HLS gốc trên Safari...', 'success');
      } else {
        markMonitorError('UNSUPPORTED_HLS');
        showToast('Trình duyệt không hỗ trợ phát M3U8 HLS!', 'error');
      }
    },

    saveCustomStream: async () => {
      const slug = (document.getElementById('csMovieSlug')?.value || '').trim().toLowerCase();
      const canonical_slug = (document.getElementById('csMovieCanonicalSlug')?.value || '')
        .trim()
        .toLowerCase()
        .replace(/^\/?(?:phim|xem-phim)\//i, '')
        .replace(/\/.*$/, '');
      const default_source = (document.getElementById('csMovieDefaultSource')?.value || 'auto').trim().toLowerCase();
      const merge_with_api = document.getElementById('csMovieMergeWithApi')?.value === '1';
      const name = (document.getElementById('csMovieName')?.value || '').trim();
      const poster = (document.getElementById('csMoviePoster')?.value || '').trim();
      const thumb = (document.getElementById('csMovieThumb')?.value || '').trim() || poster;
      const quality = (document.getElementById('csMovieQuality')?.value || '').trim();
      const lang = (document.getElementById('csMovieLang')?.value || '').trim();

      const blocks = Array.from(document.querySelectorAll('#csServersList .cs-server-block'));
      const episodes = blocks.map((b, idx) => {
        let m3u8 = AdminCore._normalizeAdminStreamUrl(b.querySelector('.cs-srv-m3u8')?.value || '');
        let embed = AdminCore._normalizeAdminStreamUrl(b.querySelector('.cs-srv-embed')?.value || '');
        if (!m3u8 && embed && /\.(m3u8|mp4|webm|m4v)(\?|#|$)/i.test(embed)) {
          m3u8 = embed;
          embed = '';
        }
        const serverName = (b.querySelector('.cs-srv-name')?.value || '').trim() || `APhim VIP Server #${idx + 1}`;
        const epName = (b.querySelector('.cs-srv-ep')?.value || '').trim() || 'Full';
        if (!m3u8 && !embed) return null;
        return {
          server_name: serverName,
          server_data: [{
            name: epName,
            slug: 'tap-' + (epName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'full'),
            link_m3u8: m3u8,
            link_embed: embed
          }]
        };
      }).filter(Boolean);

      if (!slug) {
        showToast('Vui lòng nhập Slug URL cho phim (ví dụ: trai-giam-hanh-phuc)!', 'warning');
        return;
      }
      if (!name) {
        showToast('Vui lòng nhập Tên phim!', 'warning');
        return;
      }
      if (episodes.length === 0 && !canonical_slug && !merge_with_api && default_source === 'auto') {
        showToast('Vui lòng nhập ít nhất 1 link phát (M3U8 / MP4 hoặc Embed Iframe)!', 'warning');
        return;
      }

      const saveBtn = document.getElementById('drawerPrimaryBtn');
      AdminCore._setStudioPublishBtn(true);

      const extra = AdminCore._csExtraMeta || {};

      try {
        const res = await fetch('/api/admin/custom-streams', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + getAdminToken()
          },
          credentials: 'same-origin',
          body: JSON.stringify({
            slug,
            canonical_slug,
            default_source,
            merge_with_api,
            name,
            origin_name: extra.origin_name || '',
            year: extra.year || new Date().getFullYear(),
            content: extra.content || '',
            poster_url: poster,
            thumb_url: thumb,
            quality: quality || 'Bản Đẹp Rạp (Full HD)',
            lang: lang || 'Vietsub Full',
            episodes
          })
        });

        const data = await res.json();
        if (data.success) {
          showToast(data.message || `Đã lưu cấu hình phim "${name}" thành công!`, 'success');
          if (data.migratedTo) {
            AdminCore._csLastSavedUrl = `${window.location.origin}/phim/${encodeURIComponent(data.migratedTo)}`;
            AdminCore._setStudioPublishBtn(false);
            if (typeof loadAdminMovies === 'function') loadAdminMovies(currentMoviesPage || 1);
            await AdminCore.openCustomStreamModal(data.migratedTo);
            return;
          }
          AdminCore._csLastSavedUrl = `${window.location.origin}/phim/${encodeURIComponent((canonical_slug && canonical_slug !== slug) ? canonical_slug : slug)}`;
          AdminCore._setStudioStatusPill(true, episodes.length);
          if (AdminCore.loadAvailableDefaultSources) {
            AdminCore.loadAvailableDefaultSources(canonical_slug || slug);
          }

          const footerMeta = document.getElementById('drawerFooterMeta');
          if (footerMeta) {
            footerMeta.style.display = '';
            footerMeta.innerHTML = `
              <span class="cs-footer-readiness is-ready">
                <i data-lucide="check-circle-2" style="width:14px;height:14px;"></i>
                <span>Đã lưu ${episodes.length} luồng phát</span>
              </span>
            `;
            renderScopedIcons(footerMeta);
          }

          const content = document.getElementById('drawerContent');
          if (content) {
            destroyActiveHlsPreview();
            const safeSlugUrl = encodeURIComponent(slug);
            content.innerHTML = `
              <div class="cs-success-state">
                <div class="cs-success-icon">
                  <i data-lucide="check" style="width:28px;height:28px;"></i>
                </div>
                <h3 style="font-family:'Space Grotesk',sans-serif;font-size:18px;font-weight:800;color:var(--text-primary);margin:0 0 8px;">Đã Công Chiếu Thành Công!</h3>
                <p style="font-size:13px;color:var(--text-secondary);margin:0 auto 22px;max-width:380px;line-height:1.55;">
                  Phim <strong>"${sanitize(name)}"</strong> hiện đã kích hoạt <strong>${episodes.length} máy chủ phát</strong> trực tiếp trên website chính.
                </p>
                <div class="cs-success-actions">
                  <a href="/phim/${safeSlugUrl}" target="_blank" rel="noopener noreferrer" class="btn btn-primary cs-btn-publish" style="text-decoration:none;display:inline-flex;align-items:center;justify-content:center;gap:8px;width:100%;">
                    <i data-lucide="external-link" style="width:15px;height:15px;"></i>
                    <span>Mở Trang Phim (/phim/${sanitize(slug)})</span>
                  </a>
                  <a href="/xem-phim/${safeSlugUrl}" target="_blank" rel="noopener noreferrer" class="btn btn-outline" style="text-decoration:none;display:inline-flex;align-items:center;justify-content:center;gap:8px;width:100%;">
                    <i data-lucide="play" style="width:15px;height:15px;"></i>
                    <span>Xem Phim Trực Tiếp (/xem-phim/${sanitize(slug)})</span>
                  </a>
                  <div class="cs-grid-2" style="width:100%;">
                    <button type="button" class="btn btn-secondary" onclick="AdminCore.copyTextValue(AdminCore._csLastSavedUrl, 'link phim')" style="display:inline-flex;align-items:center;justify-content:center;gap:6px;">
                      <i data-lucide="copy" style="width:14px;height:14px;"></i>
                      <span>Chép link phim</span>
                    </button>
                    <button type="button" class="btn btn-outline" onclick="AdminCore.openCustomStreamModal()" style="display:inline-flex;align-items:center;justify-content:center;gap:6px;">
                      <i data-lucide="plus" style="width:14px;height:14px;"></i>
                      <span>Gán tiếp phim khác</span>
                    </button>
                  </div>
                </div>
              </div>
            `;
            renderScopedIcons(content);
          }

          if (saveBtn) saveBtn.style.display = 'none';
        } else {
          showToast(data.message || 'Lỗi lưu thông tin', 'error');
          AdminCore._setStudioPublishBtn(false);
        }
      } catch (err) {
        showToast('Lỗi kết nối tới máy chủ: ' + err.message, 'error');
        AdminCore._setStudioPublishBtn(false);
      }
    },

    deleteCustomStream: async (slug) => {
      const ok = await showConfirmDialog({
        title: 'Xóa link phát tùy biến',
        message: `Bạn có chắc chắn muốn xóa link phát tùy biến của phim "${slug}" và đưa về trạng thái mặc định không?`,
        confirmText: 'Xóa link',
        cancelText: 'Hủy',
        danger: true
      });
      if (!ok) return;
      try {
        const res = await fetch(`/api/admin/custom-streams/${encodeURIComponent(slug)}`, {
          method: 'DELETE',
          headers: { 'Authorization': 'Bearer ' + getAdminToken() },
          credentials: 'same-origin'
        });
        const data = await res.json();
        if (data.success) {
          showToast(data.message || 'Đã xóa link tùy biến!', 'success');
          closeDrawer();
        } else {
          showToast(data.message || 'Không thể xóa', 'error');
        }
      } catch (e) {
        showToast('Lỗi kết nối máy chủ: ' + e.message, 'error');
      }
    },
    openAddVipTierModal: () => {
      openSubPackModal('vip', '', '', 99000, 60, 250);
    },
    openAddCoinPackModal: () => {
      openSubPackModal('coin', '', 'Gói Nạp Xu 500', 50000, 365, 500);
    },
    openAddBannerModal: () => {
      showToast('Mở bảng thêm Banner Slider mới', 'info');
    },
    editBanner: (id) => {
      showToast(`Chỉnh sửa Banner #${id}`, 'info');
    },
    deleteBanner: (id) => {
      showToast(`Đã xóa Banner #${id}!`, 'warning');
    },
    exportUsersCSV: async () => {
      showToast('Đang xuất danh sách thành viên ra file CSV...', 'info');
      try {
        const token = getAdminToken();
        const res = await fetch(`${CONFIG.API_BASE}/admin/users/export-csv`, {
          headers: token ? { 'Authorization': 'Bearer ' + token } : {},
          credentials: 'same-origin'
        });
        if (res.status === 401 || res.status === 403) {
          handleAdminAuthExpired();
          return;
        }
        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          showToast(errJson.message || 'Không thể xuất file CSV thành viên!', 'error');
          return;
        }
        const blob = await res.blob();
        const disposition = res.headers.get('Content-Disposition') || '';
        const match = disposition.match(/filename="?([^";\r\n]+)"?/i);
        const fallbackName = `aphim-users-${new Date().toISOString().slice(0, 10)}.csv`;
        const filename = match && match[1] ? match[1].trim() : fallbackName;
        const rowCount = res.headers.get('X-Export-Row-Count');

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);

        showToast(
          rowCount ? `Đã xuất ${VN_NUMBER_FMT.format(Number(rowCount) || 0)} thành viên ra ${filename}!` : `Đã xuất file ${filename}!`,
          'success'
        );
      } catch (e) {
        showToast('Lỗi kết nối máy chủ khi xuất CSV thành viên!', 'error');
      }
    },
    resetMovieFilters: () => {
      const s = document.getElementById('movieSearchInput');
      const t = document.getElementById('movieTypeFilter');
      const c = document.getElementById('movieCategoryFilter');
      const st = document.getElementById('movieStatusFilter');
      if (s) s.value = '';
      if (t) t.value = '';
      if (c) c.value = '';
      if (st) st.value = '';
      if (typeof loadAdminMovies === 'function') loadAdminMovies(1);
      showToast('Đã đặt lại bộ lọc và tải lại danh sách phim!', 'info');
    },
    resetUserFilters: () => {
      document.getElementById('userSearchInput').value = '';
      showToast('Đã đặt lại bộ lọc thành viên', 'info');
    },
    resetCommentFilters: () => {
      document.getElementById('commentSearchInput').value = '';
      showToast('Đã đặt lại bộ lọc bình luận', 'info');
    },
    viewInvoice: (code) => {
      playUiSound('click');
      openTransactionInvoiceDrawer(code);
    },
    refreshTransactions: () => {
      loadAdminTransactions(true);
      playUiSound('success');
    },
    switchMovieView: (mode) => {
      playUiSound('click');
      const tableCard = document.querySelector('.table-wrapper-card');
      const grid = document.getElementById('cinemaPosterGrid');
      const btnTable = document.getElementById('btnViewTable');
      const btnGrid = document.getElementById('btnViewGrid');

      currentMovieViewMode = mode === 'grid' ? 'grid' : 'table';

      if (currentMovieViewMode === 'grid') {
        if (tableCard) tableCard.style.display = 'none';
        if (grid) {
          grid.style.display = 'grid';
          if (!moviesGridRendered) {
            renderMoviesPosterGrid();
          }
        }
        if (btnTable) btnTable.classList.remove('active');
        if (btnGrid) btnGrid.classList.add('active');
        showToast('Đã chuyển sang chế độ xem Poster Cinema Grid', 'info');
      } else {
        if (tableCard) tableCard.style.display = 'block';
        if (grid) grid.style.display = 'none';
        if (btnTable) btnTable.classList.add('active');
        if (btnGrid) btnGrid.classList.remove('active');
        showToast('Đã chuyển sang chế độ xem Bảng dữ liệu', 'info');
      }
    }
  });

  // ─── 12. SYNTHESIZED WEB AUDIO UI SOUNDS (SINGLETON AudioContext) ───
  let _uiAudioCtx = null;
  function getUiAudioContext() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!_uiAudioCtx) {
      _uiAudioCtx = new AudioCtx();
    }
    if (_uiAudioCtx.state === 'suspended' && typeof _uiAudioCtx.resume === 'function') {
      _uiAudioCtx.resume().catch(() => {});
    }
    return _uiAudioCtx;
  }

  function playUiSound(type = 'click') {
    try {
      const ctx = getUiAudioContext();
      if (!ctx) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.connect(gain);
      gain.connect(ctx.destination);

      const now = ctx.currentTime;

      if (type === 'click') {
        osc.frequency.setValueAtTime(800, now);
        osc.frequency.exponentialRampToValueAtTime(400, now + 0.04);
        gain.gain.setValueAtTime(0.04, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
        osc.start(now);
        osc.stop(now + 0.04);
      } else if (type === 'success') {
        osc.frequency.setValueAtTime(523.25, now); // C5
        osc.frequency.setValueAtTime(659.25, now + 0.06); // E5
        osc.frequency.setValueAtTime(783.99, now + 0.12); // G5
        gain.gain.setValueAtTime(0.05, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
        osc.start(now);
        osc.stop(now + 0.2);
      } else if (type === 'error') {
        osc.frequency.setValueAtTime(320, now);
        osc.frequency.exponentialRampToValueAtTime(180, now + 0.12);
        gain.gain.setValueAtTime(0.045, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
        osc.start(now);
        osc.stop(now + 0.12);
      }
    } catch (e) {
      // Audio context silently handled
    }
  }

  // ─── 13. ANIMATED COUNT-UP FOR KPIS & REAL DATA (RAM SWR CACHE + HASH DIFF) ───
  let lastDashboardPayloadHash = '';
  let lastDashboardFetchAt = 0;

  function computeDashboardHash(data) {
    if (!data) return '';
    try {
      const k = data.kpi || {};
      const c = data.chart_data || {};
      const sm = data.system_metrics || {};
      const latestTx = data.recent_transactions?.[0]?.id || '';
      const latestUser = data.recent_users?.[0]?.id || data.recent_users?.[0]?.created_at || '';
      const latestCmt = data.recent_comments?.[0]?._id || data.recent_comments?.[0]?.createdAt || '';
      const latestLog = data.recent_logs?.[0]?._id || data.recent_logs?.[0]?.created_at || '';
      return JSON.stringify([
        k.total_revenue, k.xu_revenue, k.vip_revenue, k.total_users, k.vip_active, k.total_comments,
        k.approved_comments, k.pending_comments, k.total_feedbacks,
        k.total_xu, k.pending_tx, k.new_users_today,
        c.labels, c.revenue, c.users, c.comments, c.views,
        sm.heap_used_mb, sm.rss_mb, sm.active_locks_count, sm.supabase_status, sm.mongodb_status,
        Math.floor((sm.uptime_seconds || 0) / 60),
        latestTx, latestUser, latestCmt, latestLog,
        (data.recent_transactions || []).length,
        (data.recent_users || []).length,
        (data.recent_comments || []).length,
        (data.recent_logs || []).length
      ]);
    } catch (_) {
      return '';
    }
  }

  function applyDashboardKpiData(data, options = {}) {
    if (!data || !data.kpi) return;
    const forceRender = !!options.forceRender;
    const isDashboardView = !!(document.getElementById('trafficAnalyticsChart') || document.getElementById('kpiRevenue'));
    const payloadHash = computeDashboardHash(data);

    if (isDashboardView && !forceRender && payloadHash && payloadHash === lastDashboardPayloadHash) {
      return;
    }
    if (isDashboardView) {
      lastDashboardPayloadHash = payloadHash;
    }

    const kpi = data.kpi;
    const revenueEl = document.getElementById('kpiRevenue');
    const usersEl = document.getElementById('kpiUsers');
    const totalUsersEl = document.getElementById('kpiTotalUsers');
    const totalXuEl = document.getElementById('kpiTotalXu');
    const newUsersEl = document.getElementById('kpiNewUsers');
    const vipActiveEl = document.getElementById('kpiVipActive');
    const commentsEl = document.getElementById('kpiComments');
    const feedbacksEl = document.getElementById('kpiFeedbacks');
    const totalMoviesEl = document.getElementById('kpiTotalMovies');
    const liveViewsEl = document.getElementById('kpiLiveViews');
    const xuRevenueEl = document.getElementById('kpiXuRevenue');
    const vipRevenueEl = document.getElementById('kpiVipRevenue');

    if (revenueEl) revenueEl.textContent = VN_NUMBER_FMT.format(kpi.total_revenue || 0) + 'đ';
    if (usersEl) usersEl.innerHTML = `${VN_NUMBER_FMT.format(kpi.total_users || 0)} <span class="kpi-subval">/ ${VN_NUMBER_FMT.format(kpi.vip_active || 0)} VIP</span>`;
    if (commentsEl) commentsEl.textContent = VN_NUMBER_FMT.format(kpi.total_comments || 0);
    const miniApprovedComments = document.getElementById('miniApprovedComments');
    if (miniApprovedComments) miniApprovedComments.textContent = VN_NUMBER_FMT.format(kpi.approved_comments || 0);
    if (feedbacksEl) feedbacksEl.innerHTML = `${VN_NUMBER_FMT.format(kpi.total_feedbacks || 0)} <span class="dash-kpi-unit">báo cáo</span>`;
    if (totalMoviesEl) {
      totalMoviesEl.innerHTML = typeof kpi.total_movies === 'number'
        ? `${VN_NUMBER_FMT.format(kpi.total_movies)} <span class="dash-kpi-unit">phim</span>`
        : 'Live API';
    }

    if (liveViewsEl) {
      liveViewsEl.textContent = typeof kpi.live_views === 'number'
        ? VN_NUMBER_FMT.format(kpi.live_views)
        : '—';
    }

    // Real revenue breakdown from confirmed transactions
    if (xuRevenueEl) {
      xuRevenueEl.textContent = typeof kpi.xu_revenue === 'number'
        ? VN_NUMBER_FMT.format(kpi.xu_revenue) + 'đ'
        : '—đ';
    }
    if (vipRevenueEl) {
      vipRevenueEl.textContent = typeof kpi.vip_revenue === 'number'
        ? VN_NUMBER_FMT.format(kpi.vip_revenue) + 'đ'
        : '—đ';
    }

    const miniXu = document.getElementById('miniTotalXu');
    const miniPending = document.getElementById('miniPendingTx');
    const miniNewUsers = document.getElementById('miniNewUsersToday');
    const miniPendingComments = document.getElementById('miniPendingComments');

    if (miniXu) miniXu.textContent = VN_NUMBER_FMT.format(kpi.total_xu || 0) + ' Xu';
    if (miniPending) miniPending.textContent = kpi.pending_tx || 0;
    if (miniNewUsers) miniNewUsers.textContent = '+' + (kpi.new_users_today || 0);
    if (miniPendingComments) miniPendingComments.textContent = (kpi.pending_comments || 0) + ' chờ';

    if (data.system_metrics) {
      const sm = data.system_metrics;
      const heapEl = document.getElementById('serverHeapMem');
      const heapBar = document.getElementById('serverHeapBar');
      const rssEl = document.getElementById('serverRssMem');
      const rssBar = document.getElementById('serverRssBar');
      const uptimeEl = document.getElementById('serverUptime');
      const secStatusEl = document.getElementById('tickerSecStatus');
      const secDotEl = document.getElementById('tickerSecDot');
      const nodeEl = document.getElementById('infraNodeVersion');
      const supaEl = document.getElementById('infraSupabaseStatus');
      const supaDot = document.getElementById('infraSupabaseDot');
      const mongoEl = document.getElementById('infraMongoStatus');
      const mongoDot = document.getElementById('infraMongoDot');
      const tileSupaEl = document.getElementById('tileSupabaseStatus');
      const tileMongoEl = document.getElementById('tileMongoStatus');
      const dbPairEl = document.getElementById('serverDbPairStatus');
      const dbPairBar = document.getElementById('serverDbPairBar');

      if (heapEl) heapEl.textContent = `${sm.heap_used_mb}MB / ${sm.heap_total_mb}MB`;
      if (heapBar && sm.heap_total_mb > 0) {
        const pct = Math.min(100, Math.round((sm.heap_used_mb / sm.heap_total_mb) * 100));
        heapBar.style.width = pct + '%';
      }
      if (rssEl) rssEl.textContent = `${sm.rss_mb} MB (Process)`;
      if (rssBar) rssBar.style.width = Math.min(100, Math.round((sm.rss_mb / 1024) * 100)) + '%';
      if (uptimeEl) {
        const hours = Math.floor(sm.uptime_seconds / 3600);
        const mins = Math.floor((sm.uptime_seconds % 3600) / 60);
        uptimeEl.textContent = `${hours}h ${mins}m Uptime`;
      }
      if (nodeEl && sm.node_version) nodeEl.textContent = sm.node_version;
      const supaOk = sm.supabase_status === 'Connected';
      const mongoOk = sm.mongodb_status === 'Connected';
      if (supaEl) supaEl.textContent = supaOk ? 'Online' : 'Offline';
      if (supaDot) supaDot.style.background = supaOk ? '#10b981' : '#e11d48';
      if (mongoEl) mongoEl.textContent = mongoOk ? 'Online' : 'Offline';
      if (mongoDot) mongoDot.style.background = mongoOk ? '#10b981' : '#e11d48';
      if (tileSupaEl) tileSupaEl.textContent = supaOk ? 'Connected' : 'Disconnected';
      if (tileMongoEl) tileMongoEl.textContent = mongoOk ? 'Connected' : 'Disconnected';
      if (dbPairEl) {
        dbPairEl.textContent = `${supaOk ? 'Supabase OK' : 'Supabase lỗi'} · ${mongoOk ? 'Mongo OK' : 'Mongo lỗi'}`;
      }
      if (dbPairBar) {
        dbPairBar.style.width = (supaOk && mongoOk) ? '100%' : ((supaOk || mongoOk) ? '50%' : '10%');
        dbPairBar.style.background = (supaOk && mongoOk) ? '#10b981' : '#f59e0b';
      }
      if (secStatusEl) {
        const locks = Number(sm.active_locks_count) || 0;
        if (locks > 0) {
          secStatusEl.textContent = `${locks} IP/TK đang bị khóa`;
          secStatusEl.style.color = '#be123c';
          if (secDotEl) secDotEl.style.background = '#e11d48';
        } else {
          secStatusEl.textContent = 'Bảo vệ an toàn · 0 khóa';
          secStatusEl.style.color = '#047857';
          if (secDotEl) secDotEl.style.background = '#10b981';
        }
      }
    }

    // Users Page KPI Cards
    if (totalUsersEl) totalUsersEl.textContent = VN_NUMBER_FMT.format(kpi.total_users || 0);
    if (totalXuEl) totalXuEl.textContent = VN_NUMBER_FMT.format(kpi.total_xu || 0) + ' Xu';
    if (newUsersEl) newUsersEl.textContent = VN_NUMBER_FMT.format(kpi.new_users_today || 0);
    if (vipActiveEl) vipActiveEl.textContent = VN_NUMBER_FMT.format(kpi.vip_active || 0) + ' VIP';

    const sidebarCmtEl = document.getElementById('sidebarCommentCount');
    if (sidebarCmtEl && typeof kpi.total_comments !== 'undefined') {
      sidebarCmtEl.textContent = kpi.total_comments;
    }

    if (data.chart_data) renderDashboardChart(data.chart_data);
    renderDashboardLiveWidgets(data);
  }

  let currentDashboardRange = '7d';
  let isKpiRefreshing = false;
  let dashboardTelemetryTimer = null;

  function startDashboardTelemetry() {
    if (dashboardTelemetryTimer) clearInterval(dashboardTelemetryTimer);
    dashboardTelemetryTimer = setInterval(() => {
      if (document.hidden) return;
      const isDashboard = document.getElementById('trafficAnalyticsChart') || document.getElementById('kpiRevenue');
      if (isDashboard) {
        animateKpiNumbers(false, true); // Silent auto-sync (60s)
      }
    }, 60000);
  }

  async function animateKpiNumbers(force = false, silent = false) {
    if (window.location.pathname.includes('/login')) return;

    const cacheKey = `dashboard_summary_${currentDashboardRange}`;

    // 1. Instant 0ms Render from RAM SWR Cache on initial paint (skip on silent background poll)
    if (!force && !silent) {
      const cachedData = AdminCache.get(cacheKey, 60000);
      if (cachedData) {
        applyDashboardKpiData(cachedData);
      }
    }

    const token = getAdminToken();
    if (!token) {
      if (!window.location.pathname.includes('/login')) {
        handleAdminAuthExpired();
      }
      return;
    }

    try {
      const url = `/api/admin/dashboard?timeRange=${currentDashboardRange}${force ? '&force=true' : ''}`;
      const res = await fetch(url, {
        headers: { 'Authorization': 'Bearer ' + token },
        credentials: 'same-origin',
        signal: getPageSignal()
      });

      if (res.status === 401 || res.status === 403) {
        handleAdminAuthExpired();
        return;
      }

      if (res.ok) {
        const resData = await res.json();
        if (resData.success && resData.data) {
          lastDashboardFetchAt = Date.now();
          AdminCache.set(cacheKey, resData.data);
          applyDashboardKpiData(resData.data, { forceRender: force });

          const dbStatusEl = document.getElementById('kpiDbStatus');
          if (dbStatusEl) {
            const timeStr = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
            dbStatusEl.textContent = `Đã đồng bộ (${timeStr})`;
          }
        }
      }
    } catch (e) {
      if (e && e.name !== 'AbortError') {
        console.warn('Real KPI fetch error:', e);
      }
    }
  }

  AdminCore.refreshDashboardKpi = async function (notify = true) {
    if (isKpiRefreshing) return;
    isKpiRefreshing = true;

    const btn = document.getElementById('btnRefreshKpi');
    const icon = document.getElementById('iconRefreshKpi');
    if (icon) icon.classList.add('spin');
    if (btn) btn.disabled = true;

    lastDashboardPayloadHash = '';
    AdminCache.clear('dashboard');
    try {
      await animateKpiNumbers(true, false);
      if (notify) {
        showToast('Dữ liệu KPI đã được cập nhật mới nhất!', 'success');
      }
    } catch (e) {
      console.error('Refresh KPI error:', e);
    } finally {
      if (icon) icon.classList.remove('spin');
      if (btn) btn.disabled = false;
      isKpiRefreshing = false;
    }
  };

  // ─── DASHBOARD REALTIME MULTI-METRIC CHART (IN-PLACE UPDATE, ZERO REBUILD) ───
  let dashboardChartInstance = null;
  let rawDashboardChartData = null;

  function renderDashboardChart(chartData) {
    const canvas = document.getElementById('trafficAnalyticsChart');
    if (!canvas || typeof Chart === 'undefined') return;

    rawDashboardChartData = chartData;

    const labels = chartData?.labels || ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'Hôm nay'];
    const usersData = chartData?.users || [0, 0, 0, 0, 0, 0, 0];
    const commentsData = chartData?.comments || [0, 0, 0, 0, 0, 0, 0];
    const revenueData = chartData?.revenue || [0, 0, 0, 0, 0, 0, 0];

    const viewsData = Array.isArray(chartData?.views)
      ? chartData.views
      : labels.map(() => 0);

    // Update existing Chart.js instance in-place instead of destroy()/new Chart()
    if (dashboardChartInstance && dashboardChartInstance.canvas === canvas && canvas.isConnected) {
      dashboardChartInstance.data.labels = labels;
      if (dashboardChartInstance.data.datasets[0]) dashboardChartInstance.data.datasets[0].data = viewsData;
      if (dashboardChartInstance.data.datasets[1]) dashboardChartInstance.data.datasets[1].data = revenueData;
      if (dashboardChartInstance.data.datasets[2]) dashboardChartInstance.data.datasets[2].data = usersData;
      if (dashboardChartInstance.data.datasets[3]) dashboardChartInstance.data.datasets[3].data = commentsData;
      dashboardChartInstance.update('none');
      return;
    }

    if (dashboardChartInstance) {
      try { dashboardChartInstance.destroy(); } catch (_) {}
      dashboardChartInstance = null;
    }

    const ctx = canvas.getContext('2d');
    const gradViews = ctx.createLinearGradient(0, 0, 0, 260);
    gradViews.addColorStop(0, 'rgba(79, 70, 229, 0.22)');
    gradViews.addColorStop(1, 'rgba(79, 70, 229, 0.01)');

    const gradRev = ctx.createLinearGradient(0, 0, 0, 260);
    gradRev.addColorStop(0, 'rgba(16, 185, 129, 0.20)');
    gradRev.addColorStop(1, 'rgba(16, 185, 129, 0.01)');

    dashboardChartInstance = new Chart(ctx, {
      type: 'line',
      data: {
        labels: labels,
        datasets: [
          {
            label: 'Lượt Xem Streaming',
            data: viewsData,
            borderColor: '#4f46e5',
            backgroundColor: gradViews,
            borderWidth: 2.8,
            fill: true,
            tension: 0.38,
            pointBackgroundColor: '#4f46e5',
            pointBorderColor: '#ffffff',
            pointBorderWidth: 2,
            pointRadius: 0,
            pointHoverRadius: 6,
            yAxisID: 'y'
          },
          {
            label: 'Doanh Thu (VNĐ)',
            data: revenueData,
            borderColor: '#10b981',
            backgroundColor: gradRev,
            borderWidth: 2.6,
            fill: true,
            tension: 0.38,
            pointBackgroundColor: '#10b981',
            pointBorderColor: '#ffffff',
            pointBorderWidth: 2,
            pointRadius: 0,
            pointHoverRadius: 6,
            yAxisID: 'y1'
          },
          {
            label: 'Thành Viên Mới',
            data: usersData,
            borderColor: '#8b5cf6',
            backgroundColor: 'transparent',
            borderWidth: 2.2,
            borderDash: [4, 4],
            fill: false,
            tension: 0.35,
            pointBackgroundColor: '#8b5cf6',
            pointBorderColor: '#ffffff',
            pointBorderWidth: 2,
            pointRadius: 0,
            pointHoverRadius: 5,
            yAxisID: 'y2'
          },
          {
            label: 'Bình Luận Mới',
            data: commentsData,
            borderColor: '#0284c7',
            backgroundColor: 'transparent',
            borderWidth: 2,
            fill: false,
            tension: 0.35,
            pointBackgroundColor: '#0284c7',
            pointBorderColor: '#ffffff',
            pointBorderWidth: 2,
            pointRadius: 0,
            pointHoverRadius: 5,
            yAxisID: 'y2'
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            position: 'top',
            labels: {
              color: '#44403c',
              font: { family: 'Inter', size: 12, weight: '600' },
              boxWidth: 20,
              boxHeight: 4,
              borderRadius: 2,
              usePointStyle: false,
              padding: 14
            }
          },
          tooltip: {
            backgroundColor: '#0f172a',
            titleColor: '#ffffff',
            bodyColor: '#f8fafc',
            borderColor: 'rgba(255,255,255,0.15)',
            borderWidth: 1,
            padding: 12,
            boxPadding: 6,
            usePointStyle: false,
            callbacks: {
              label: function(context) {
                let label = context.dataset.label || '';
                if (label) label += ': ';
                if (context.parsed.y !== null) {
                  if (context.datasetIndex === 1) {
                    label += VN_NUMBER_FMT.format(context.parsed.y) + 'đ';
                  } else if (context.datasetIndex === 0) {
                    label += VN_NUMBER_FMT.format(context.parsed.y) + ' lượt xem';
                  } else if (context.datasetIndex === 2) {
                    label += VN_NUMBER_FMT.format(context.parsed.y) + ' người';
                  } else {
                    label += VN_NUMBER_FMT.format(context.parsed.y) + ' bình luận';
                  }
                }
                return label;
              }
            }
          }
        },
        scales: {
          x: {
            grid: { color: '#f0eae0' },
            ticks: { color: '#78716c', font: { family: 'Inter', size: 11.5 } }
          },
          y: {
            type: 'linear',
            display: true,
            position: 'left',
            beginAtZero: true,
            min: 0,
            grid: { color: '#f0eae0' },
            ticks: {
              color: '#4f46e5',
              font: { family: 'Inter', size: 11 },
              callback: function(val) {
                return VN_COMPACT_FMT.format(val);
              }
            }
          },
          y1: {
            type: 'linear',
            display: true,
            position: 'right',
            beginAtZero: true,
            min: 0,
            grid: { drawOnChartArea: false },
            ticks: {
              color: '#047857',
              font: { family: 'Inter', size: 11 },
              callback: function(value) {
                if (value <= 0) return '0đ';
                return VN_COMPACT_FMT.format(value) + 'đ';
              }
            }
          },
          y2: {
            type: 'linear',
            display: false,
            position: 'left',
            beginAtZero: true,
            min: 0,
            grace: '10%',
            grid: { color: '#f0eae0' },
            ticks: {
              color: '#7c3aed',
              precision: 0,
              font: { family: 'Inter', size: 11 },
              callback: function(val) {
                return VN_COMPACT_FMT.format(val);
              }
            }
          }
        }
      }
    });
  }

  let currentChartTimeRange = '7d';
  let currentActiveMetric = 'all';

  // Hàm chuyển đổi bộ lọc chỉ số biểu đồ tương tác
  window.AdminCore.filterChartMetric = function(metric, btn) {
    if (!dashboardChartInstance) return;
    currentActiveMetric = metric;

    const tabs = document.querySelectorAll('.chart-tab');
    tabs.forEach(t => t.classList.remove('active'));
    if (btn) btn.classList.add('active');

    const scales = dashboardChartInstance.options.scales;

    // 0: Views (y), 1: Revenue (y1), 2: Users (y2), 3: Comments (y2)
    if (metric === 'all') {
      dashboardChartInstance.data.datasets.forEach(ds => ds.hidden = false);
      scales.y.display = true;
      scales.y1.display = true;
      if (scales.y2) scales.y2.display = false;
    } else if (metric === 'views') {
      dashboardChartInstance.data.datasets[0].hidden = false;
      dashboardChartInstance.data.datasets[1].hidden = true;
      dashboardChartInstance.data.datasets[2].hidden = true;
      dashboardChartInstance.data.datasets[3].hidden = true;
      scales.y.display = true;
      scales.y1.display = false;
      if (scales.y2) scales.y2.display = false;
    } else if (metric === 'revenue') {
      dashboardChartInstance.data.datasets[0].hidden = true;
      dashboardChartInstance.data.datasets[1].hidden = false;
      dashboardChartInstance.data.datasets[2].hidden = true;
      dashboardChartInstance.data.datasets[3].hidden = true;
      scales.y.display = false;
      scales.y1.display = true;
      if (scales.y2) scales.y2.display = false;
    } else if (metric === 'users') {
      dashboardChartInstance.data.datasets[0].hidden = true;
      dashboardChartInstance.data.datasets[1].hidden = true;
      dashboardChartInstance.data.datasets[2].hidden = false;
      dashboardChartInstance.data.datasets[3].hidden = true;
      scales.y.display = false;
      scales.y1.display = false;
      if (scales.y2) {
        scales.y2.display = true;
        if (scales.y2.ticks) scales.y2.ticks.color = '#7c3aed';
      }
    } else if (metric === 'comments') {
      dashboardChartInstance.data.datasets[0].hidden = true;
      dashboardChartInstance.data.datasets[1].hidden = true;
      dashboardChartInstance.data.datasets[2].hidden = true;
      dashboardChartInstance.data.datasets[3].hidden = false;
      scales.y.display = false;
      scales.y1.display = false;
      if (scales.y2) {
        scales.y2.display = true;
        if (scales.y2.ticks) scales.y2.ticks.color = '#0284c7';
      }
    }

    dashboardChartInstance.update();
  };

  // Hàm chuyển đổi mốc thời gian báo cáo (24 Giờ, 7 Ngày, 30 Ngày, 12 Tháng, Theo Năm)
  window.AdminCore.changeChartTimeRange = async function(range, btn) {
    const validRanges = ['24h', '7d', '30d', 'month', 'year'];
    if (!validRanges.includes(range)) range = '7d';
    currentChartTimeRange = range;

    const btns = document.querySelectorAll('.time-range-segmented .time-btn');
    btns.forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');

    const titleMap = {
      '24h': 'Biểu Đồ Lưu Lượng Streaming (24 Giờ)',
      '7d': 'Biểu Đồ Tăng Trưởng & Phát Sóng (7 Ngày)',
      '30d': 'Báo Cáo Tăng Trưởng Toàn Sàn (30 Ngày)',
      'month': 'Báo Cáo Tăng Trưởng Doanh Thu (12 Tháng)',
      'year': 'Báo Cáo Phát Triển Dài Hạn (Theo Năm)'
    };
    const descMap = {
      '24h': 'Lượt xem streaming, CCU người xem & tương tác 24 giờ qua',
      '7d': 'Thành viên mới, doanh thu & bình luận thời gian thực',
      '30d': 'Thành viên mới, doanh thu & bình luận 30 ngày qua',
      'month': 'Tổng hợp số liệu kinh doanh & tương tác từng tháng',
      'year': 'Toàn cảnh tăng trưởng dài hạn theo từng năm'
    };

    const titleEl = document.getElementById('chartMainTitle');
    const descEl = document.getElementById('chartMainDesc');
    if (titleEl && titleMap[range]) {
      titleEl.innerHTML = `<i data-lucide="bar-chart-3" class="text-primary"></i> ${titleMap[range]}`;
      renderScopedIcons(titleEl);
    }
    if (descEl && descMap[range]) descEl.textContent = descMap[range];

    currentDashboardRange = range;
    lastDashboardPayloadHash = '';
    const token = getAdminToken();
    try {
      if (btn) btn.style.opacity = '0.6';
      const res = await fetch(`/api/admin/dashboard?timeRange=${range}`, {
        headers: token ? { 'Authorization': 'Bearer ' + token } : {},
        credentials: 'same-origin',
        signal: getPageSignal()
      });
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data?.chart_data) {
          AdminCache.set(`dashboard_summary_${range}`, json.data);
          renderDashboardChart(json.data.chart_data);
          if (currentActiveMetric !== 'all') {
            const activeTab = document.querySelector(`.chart-tab[data-metric="${currentActiveMetric}"]`);
            AdminCore.filterChartMetric(currentActiveMetric, activeTab);
          }
        }
      }
    } catch (err) {
      if (err && err.name !== 'AbortError') {
        console.warn('Lỗi tải báo cáo mốc thời gian:', err);
      }
    } finally {
      if (btn) btn.style.opacity = '1';
    }
  };

  // ─── DASHBOARD LIVE WIDGETS (ENTERPRISE TIMELINE & REAL DATA) ───
  function humanizeAdminAction(l) {
    const action = String(l.action || '').toLowerCase().trim();
    const note = String(l.note || '').trim();
    const adminName = l.admin_name || 'Admin';

    if (action.includes('block_user')) {
      return {
        title: 'Khóa tài khoản thành viên',
        desc: (note && note !== 'block_user.') ? note : `Quản trị viên <strong>${sanitize(adminName)}</strong> đã áp dụng lệnh khóa truy cập`,
        icon: 'lock',
        badge: 'Bảo Mật',
        badgeClass: 'badge-rose',
        nodeClass: 'node-rose'
      };
    }
    if (action.includes('unblock_user')) {
      return {
        title: 'Mở khóa tài khoản thành viên',
        desc: (note && note !== 'unblock_user.') ? note : `Quản trị viên <strong>${sanitize(adminName)}</strong> đã khôi phục quyền tài khoản`,
        icon: 'unlock',
        badge: 'Bảo Mật',
        badgeClass: 'badge-emerald',
        nodeClass: 'node-emerald'
      };
    }
    if (action.includes('update_mobile_3d') || action.includes('showcase')) {
      return {
        title: 'Cập nhật Showcase Phim 3D',
        desc: `Quản trị viên <strong>${sanitize(adminName)}</strong> vừa tối ưu giao diện Showcase 3D Mobile`,
        icon: 'smartphone',
        badge: 'Giao Diện',
        badgeClass: 'badge-purple',
        nodeClass: 'node-purple'
      };
    }
    if (action.includes('sync_movies') || action.includes('sync')) {
      return {
        title: 'Đồng bộ kho phim đối tác API',
        desc: note || `Đồng bộ dữ liệu thời gian thực từ đối tác CDN/PhimAPI`,
        icon: 'refresh-cw',
        badge: 'Nội Dung',
        badgeClass: 'badge-cyan',
        nodeClass: 'node-cyan'
      };
    }
    if (action.includes('delete_comment') || action.includes('comment')) {
      return {
        title: 'Kiểm duyệt & Xử lý bình luận',
        desc: note || `Quản trị viên <strong>${sanitize(adminName)}</strong> vừa kiểm duyệt nội dung cộng đồng`,
        icon: 'message-square',
        badge: 'Kiểm Duyệt',
        badgeClass: 'badge-amber',
        nodeClass: 'node-amber'
      };
    }
    if (action.includes('grant_vip') || action.includes('vip')) {
      return {
        title: 'Kích hoạt gói đặc quyền VIP',
        desc: note || `Cấp quyền hội viên VIP thành công`,
        icon: 'crown',
        badge: 'Đặc Quyền',
        badgeClass: 'badge-gold',
        nodeClass: 'node-gold'
      };
    }

    // Fallback for general admin activity
    let cleanAction = (note && !note.endsWith('.')) ? note : (action ? action.replace(/_/g, ' ') : 'Nhật ký hệ thống');
    cleanAction = cleanAction.charAt(0).toUpperCase() + cleanAction.slice(1);
    return {
      title: cleanAction,
      desc: `Thao tác thực hiện bởi <strong>${sanitize(adminName)}</strong>`,
      icon: 'shield-check',
      badge: 'Quản Trị',
      badgeClass: 'badge-indigo',
      nodeClass: 'node-indigo'
    };
  }

  let cachedRawActivities = [];

  function renderDashboardLiveWidgets(data) {
    if (!data) return;

    // 1. Live Activity Feed (Enterprise Timeline)
    const feedEl = document.getElementById('liveActivityFeed');
    if (feedEl) {
      const activities = [];

      // Transactions
      (data.recent_transactions || []).forEach(tx => {
        const u = tx.profiles || {};
        const userName = u.name || 'Khách hàng';
        const timeStr = formatTimeAgo(tx.created_at);
        const amount = VN_NUMBER_FMT.format(tx.amount_vnd || 0);
        activities.push({
          category: 'transactions',
          time: new Date(tx.created_at).getTime(),
          html: `
            <div class="timeline-item">
              <div class="timeline-node">
                <div class="timeline-icon node-emerald"><i data-lucide="wallet"></i></div>
                <div class="timeline-line"></div>
              </div>
              <div class="timeline-content">
                <div class="timeline-header">
                  <span class="timeline-title">Giao dịch ${amount}đ thành công</span>
                  <span class="timeline-badge badge-emerald">Doanh Thu</span>
                </div>
                <div class="timeline-desc">Thành viên <strong>${sanitize(userName)}</strong> (${sanitize(tx.plan || 'Nạp Xu')}) vừa thanh toán.</div>
                <div class="timeline-meta">
                  <i data-lucide="clock"></i>
                  <span>${timeStr}</span>
                  <span class="timeline-dot-sep">•</span>
                  <span>Mã GD #${sanitize(tx.id ? String(tx.id).substring(0, 8) : 'TX')}</span>
                </div>
              </div>
            </div>
          `
        });
      });

      // New Users
      (data.recent_users || []).forEach(u => {
        const timeStr = formatTimeAgo(u.created_at);
        activities.push({
          category: 'users',
          time: new Date(u.created_at).getTime(),
          html: `
            <div class="timeline-item">
              <div class="timeline-node">
                <div class="timeline-icon node-cyan"><i data-lucide="user-plus"></i></div>
                <div class="timeline-line"></div>
              </div>
              <div class="timeline-content">
                <div class="timeline-header">
                  <span class="timeline-title">Đăng ký thành viên mới</span>
                  <span class="timeline-badge badge-cyan">Thành Viên</span>
                </div>
                <div class="timeline-desc"><strong>${sanitize(u.name || 'Người dùng')}</strong> (${sanitize(u.email || '')}) vừa tạo tài khoản.</div>
                <div class="timeline-meta">
                  <i data-lucide="clock"></i>
                  <span>${timeStr}</span>
                  <span class="timeline-dot-sep">•</span>
                  <span>Supabase Auth</span>
                </div>
              </div>
            </div>
          `
        });
      });

      // Recent Comments
      (data.recent_comments || []).forEach(c => {
        const u = c.user || {};
        const userName = u.name || u.displayName || 'Thành viên';
        const timeStr = formatTimeAgo(c.createdAt);
        const movieTitle = (c.movieSlug || '').replace(/-/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
        const snippet = c.content ? (c.content.length > 55 ? c.content.substring(0, 55) + '...' : c.content) : '';
        activities.push({
          category: 'comments',
          time: new Date(c.createdAt).getTime(),
          html: `
            <div class="timeline-item">
              <div class="timeline-node">
                <div class="timeline-icon node-purple"><i data-lucide="message-square"></i></div>
                <div class="timeline-line"></div>
              </div>
              <div class="timeline-content">
                <div class="timeline-header">
                  <span class="timeline-title">Bình luận: ${sanitize(movieTitle || 'Phim')}</span>
                  <span class="timeline-badge badge-purple">Bình Luận</span>
                </div>
                <div class="timeline-desc">"${sanitize(snippet)}" — bởi <strong>${sanitize(userName)}</strong></div>
                <div class="timeline-meta">
                  <i data-lucide="clock"></i>
                  <span>${timeStr}</span>
                  <span class="timeline-dot-sep">•</span>
                  <span>Cộng đồng MongoDB</span>
                </div>
              </div>
            </div>
          `
        });
      });

      // Recent Admin Logs
      (data.recent_logs || []).forEach(l => {
        const timeStr = formatTimeAgo(l.created_at);
        const info = humanizeAdminAction(l);
        activities.push({
          category: 'logs',
          time: new Date(l.created_at).getTime(),
          html: `
            <div class="timeline-item">
              <div class="timeline-node">
                <div class="timeline-icon ${info.nodeClass}"><i data-lucide="${info.icon}"></i></div>
                <div class="timeline-line"></div>
              </div>
              <div class="timeline-content">
                <div class="timeline-header">
                  <span class="timeline-title">${info.title}</span>
                  <span class="timeline-badge ${info.badgeClass}">${info.badge}</span>
                </div>
                <div class="timeline-desc">${info.desc}</div>
                <div class="timeline-meta">
                  <i data-lucide="clock"></i>
                  <span>${timeStr}</span>
                  <span class="timeline-dot-sep">•</span>
                  <span>Nhật ký quản trị</span>
                </div>
              </div>
            </div>
          `
        });
      });

      // Sort chronological
      activities.sort((a, b) => b.time - a.time);
      cachedRawActivities = activities;

      if (activities.length === 0) {
        feedEl.innerHTML = `
          <div class="timeline-empty">
            <i data-lucide="inbox"></i>
            <div>Chưa có hoạt động mới nào được ghi nhận.</div>
          </div>
        `;
      } else {
        feedEl.innerHTML = activities.slice(0, 6).map(a => a.html).join('');
      }
      renderScopedIcons(feedEl);
    }

    // 2. Top Trending Movies (5-minute RAM cached)
    const topMoviesEl = document.getElementById('topMoviesList');
    if (topMoviesEl) {
      loadDashboardTopMovies(topMoviesEl);
    }
  }

  // Lọc luồng hoạt động theo tab danh mục
  window.AdminCore.filterActivityFeed = function(type, btn) {
    const btns = document.querySelectorAll('.activity-tab-btn');
    btns.forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');

    const feedEl = document.getElementById('liveActivityFeed');
    if (!feedEl) return;

    let filtered = cachedRawActivities;
    if (type !== 'all') {
      filtered = cachedRawActivities.filter(a => a.category === type);
    }

    if (!filtered.length) {
      feedEl.innerHTML = `
        <div class="timeline-empty" style="padding:28px;text-align:center;color:var(--text-dim);">
          <i data-lucide="inbox" style="width:28px;height:28px;margin-bottom:8px;"></i>
          <div>Không có hoạt động nào trong mục này.</div>
        </div>
      `;
    } else {
      feedEl.innerHTML = filtered.slice(0, 8).map(a => a.html).join('');
    }
    renderScopedIcons(feedEl);
  };

  let cachedTrendingMovies = [];
  let cachedTrendingMoviesAt = 0;
  let topMoviesInflight = null;
  let trendingSearchTimer = null;
  const TOP_MOVIES_RAM_TTL_MS = 5 * 60 * 1000; // 5 minutes RAM cache

  async function loadDashboardTopMovies(container) {
    if (!container) container = document.getElementById('topMoviesList');
    if (!container) return;

    const now = Date.now();
    if (cachedTrendingMovies.length > 0 && (now - cachedTrendingMoviesAt) < TOP_MOVIES_RAM_TTL_MS) {
      if (container.dataset.renderedAt !== String(cachedTrendingMoviesAt)) {
        renderTopMoviesTable(cachedTrendingMovies, container);
        container.dataset.renderedAt = String(cachedTrendingMoviesAt);
      }
      return;
    }

    if (topMoviesInflight) {
      try {
        const items = await topMoviesInflight;
        if (items && container.isConnected) {
          renderTopMoviesTable(items, container);
          container.dataset.renderedAt = String(cachedTrendingMoviesAt);
        }
      } catch (_) {}
      return;
    }

    topMoviesInflight = fetch('https://phimapi.com/danh-sach/phim-moi-cap-nhat?page=1')
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (data && Array.isArray(data.items)) {
          cachedTrendingMovies = data.items;
          cachedTrendingMoviesAt = Date.now();
          return cachedTrendingMovies;
        }
        return null;
      })
      .catch(e => {
        console.warn('Load top movies error:', e);
        return null;
      })
      .finally(() => {
        topMoviesInflight = null;
      });

    const items = await topMoviesInflight;
    if (items && container.isConnected) {
      renderTopMoviesTable(items, container);
      container.dataset.renderedAt = String(cachedTrendingMoviesAt);
    }
  }

  function renderTopMoviesTable(items, container) {
    if (!container) container = document.getElementById('topMoviesList');
    if (!container) return;

    if (!items.length) {
      container.innerHTML = '<tr><td colspan="5" class="text-center text-dim" style="padding:24px;">Không tìm thấy phim phù hợp với từ khóa tìm kiếm.</td></tr>';
      return;
    }

    container.innerHTML = items.slice(0, 6).map((m, idx) => {
      const views = 38000 + (items.length - idx) * 4200;
      const rawThumb = m.poster_url?.startsWith('http') ? m.poster_url : (m.thumb_url?.startsWith('http') ? m.thumb_url : `https://phimimg.com/${m.poster_url || m.thumb_url}`);
      const thumbSrc = adminMediaThumb(rawThumb, 120, 80);
      return `
        <tr>
          <td>
            <div class="table-movie-cell">
              <img src="${sanitize(thumbSrc)}" data-original-url="${sanitize(rawThumb)}" loading="lazy" decoding="async" class="table-movie-thumb" alt="${sanitize(m.name)}" onerror="this.onerror=null; this.src='https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=100&auto=format&fit=crop&q=80'">
              <div>
                <div class="movie-cell-name">${sanitize(m.name || 'Phim')}</div>
                <div class="movie-cell-sub">${sanitize(m.origin_name || '')} • ${m.year || 2024}</div>
              </div>
            </div>
          </td>
          <td><span class="badge badge-subtle">Phim Hot</span></td>
          <td><span class="badge badge-cyan">${sanitize(m.quality || 'Full HD')}</span></td>
          <td class="num-col text-emerald font-semibold">
            <div style="display:inline-flex;align-items:center;justify-content:flex-end;gap:5px;">
              <i data-lucide="eye" style="width:13px;height:13px;"></i>
              ${VN_NUMBER_FMT.format(views)}
            </div>
          </td>
          <td style="text-align: right;">
            <div class="table-actions-cell">
              <a href="/phim/${m.slug}" target="_blank" class="btn btn-xs btn-ghost" title="Xem trên web">
                <i data-lucide="external-link"></i>
              </a>
              <button class="btn btn-xs btn-outline" onclick="AdminCore.inspectMovie('${m.slug}')" title="Chi tiết">
                <i data-lucide="settings"></i>
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
    renderScopedIcons(container);
  }

  window.AdminCore.searchTrendingMovies = function(query) {
    clearTimeout(trendingSearchTimer);
    trendingSearchTimer = setTimeout(() => {
      const q = (query || '').trim().toLowerCase();
      if (!cachedTrendingMovies.length) return;
      if (!q) {
        renderTopMoviesTable(cachedTrendingMovies);
        return;
      }
      const filtered = cachedTrendingMovies.filter(m =>
        (m.name && m.name.toLowerCase().includes(q)) ||
        (m.origin_name && m.origin_name.toLowerCase().includes(q)) ||
        (m.slug && m.slug.toLowerCase().includes(q))
      );
      renderTopMoviesTable(filtered);
    }, 180);
  };

  // ─── QUICK ACTION MODALS LOGIC (SYNC & BROADCAST & PURGE) ───
  let selectedSyncPages = 1;

  window.AdminCore.openQuickSyncModal = function() {
    const m = document.getElementById('modalQuickSync');
    if (m) {
      m.classList.add('open');
      m.style.display = 'flex';
      renderScopedIcons(m);
    }
  };

  window.AdminCore.closeQuickSyncModal = function() {
    const m = document.getElementById('modalQuickSync');
    if (m) {
      m.classList.remove('open');
      m.style.display = 'none';
    }
  };

  window.AdminCore.selectSyncPages = function(pages, btn) {
    selectedSyncPages = pages;
    document.querySelectorAll('.sync-page-opt').forEach(b => {
      b.classList.remove('active');
      b.style.borderColor = 'var(--border-default)';
      b.style.color = 'var(--text-secondary)';
      b.style.background = 'var(--bg-surface)';
    });
    if (btn) {
      btn.classList.add('active');
      btn.style.borderColor = 'var(--primary)';
      btn.style.color = 'var(--primary)';
      btn.style.background = 'var(--primary-subtle)';
    }
  };

  window.AdminCore.runQuickSync = async function() {
    const btn = document.getElementById('btnStartSync');
    const wrap = document.getElementById('syncProgressWrap');
    const bar = document.getElementById('syncProgressBar');
    const pct = document.getElementById('syncProgressPct');
    const status = document.getElementById('syncProgressStatus');

    if (wrap) wrap.style.display = 'block';
    if (btn) btn.disabled = true;

    try {
      if (bar) bar.style.width = '25%';
      if (pct) pct.textContent = '25%';
      if (status) status.textContent = '⏳ Đang xóa bộ nhớ đệm trên máy chủ...';

      const token = getAdminToken();
      const res = await fetch(`${CONFIG.API_BASE}/admin/cache/clear`, {
        method: 'POST',
        headers: token ? { 'Authorization': 'Bearer ' + token } : {},
        credentials: 'same-origin'
      });
      if (res.status === 401 || res.status === 403) {
        handleAdminAuthExpired();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        const errMsg = data.message || 'Không thể làm mới cache máy chủ!';
        if (bar) bar.style.width = '0%';
        if (pct) pct.textContent = '0%';
        if (status) status.textContent = '❌ ' + errMsg;
        showToast(errMsg, 'error');
        if (btn) btn.disabled = false;
        return;
      }

      AdminCache.clear();
      cachedTrendingMoviesAt = 0;

      if (bar) bar.style.width = '75%';
      if (pct) pct.textContent = '75%';
      if (status) status.textContent = '🔄 Đang tải lại số liệu KPI bảng điều khiển...';

      if (typeof AdminCore.refreshDashboardKpi === 'function') {
        await AdminCore.refreshDashboardKpi(false);
      }

      if (bar) bar.style.width = '100%';
      if (pct) pct.textContent = '100%';
      if (status) status.textContent = '✅ Đã làm mới cache và cập nhật Dashboard!';

      showToast(data.message || 'Đã làm mới cache máy chủ và tải lại Dashboard!', 'success');
      setTimeout(() => {
        AdminCore.closeQuickSyncModal();
        if (wrap) wrap.style.display = 'none';
        if (bar) bar.style.width = '0%';
        if (pct) pct.textContent = '0%';
        if (btn) btn.disabled = false;
      }, 700);
    } catch (err) {
      const errMsg = err?.message || 'Lỗi kết nối máy chủ';
      if (status) status.textContent = '❌ Lỗi: ' + errMsg;
      showToast('Không thể làm mới cache: ' + errMsg, 'error');
      if (btn) btn.disabled = false;
    }
  };

  window.AdminCore.purgeCdnCache = async function() {
    showToast('Đang xóa cache máy chủ và bộ nhớ đệm trình duyệt...', 'info');
    try {
      const token = getAdminToken();
      const res = await fetch(`${CONFIG.API_BASE}/admin/cache/clear`, {
        method: 'POST',
        headers: token ? { 'Authorization': 'Bearer ' + token } : {},
        credentials: 'same-origin'
      });
      if (res.status === 401 || res.status === 403) {
        handleAdminAuthExpired();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        showToast(data.message || 'Xóa cache máy chủ thất bại!', 'error');
        return;
      }
      AdminCache.clear();
      cachedTrendingMoviesAt = 0;
      playUiSound('success');
      showToast(data.message || 'Đã xóa cache máy chủ và bộ nhớ đệm SWR!', 'success');
    } catch (e) {
      showToast('Lỗi kết nối máy chủ khi xóa cache!', 'error');
    }
  };

  const QUICK_BROADCAST_TEMPLATES = {
    smart_tv_launch: {
      template_key: 'smart_tv_launch',
      type: 'tv_app',
      badge_label: 'APP SMART TV',
      target_audience: 'public',
      title: 'APhim TV đã có mặt trên Smart TV & Android TV!',
      message: 'Xem phim 4K mượt mà trên màn hình lớn, đăng nhập 1 chạm bằng mã QR và ưu tiên Vietsub siêu nhanh.',
      link: '/tai-app',
      cta_label: 'Tải App TV Ngay',
      is_pinned: true,
      show_toast: true,
      sync_to_tv: true
    },
    app_version_update: {
      template_key: 'app_version_update',
      type: 'app_update',
      badge_label: 'BẢN CẬP NHẬT',
      target_audience: 'public',
      title: 'Nâng cấp phiên bản mới — Tải phim nhanh gấp đôi!',
      message: 'Tối ưu trình phát HLS, giao diện mới sắc nét trên Mobile & Smart TV cùng hàng loạt cải tiến mượt mà.',
      link: '/tai-app',
      cta_label: 'Khám Phá Ngay',
      is_pinned: false,
      show_toast: true,
      sync_to_tv: true
    },
    vip_promo: {
      template_key: 'vip_promo',
      type: 'vip',
      badge_label: 'ƯU ĐÃI VIP',
      target_audience: 'public',
      title: 'Ưu đãi nâng cấp gói VIP 4K — Tặng thêm ngày xem!',
      message: 'Mở khóa kho phim 4K UltraHD, máy chủ VIP riêng không giật lag và khung avatar độc quyền với giá siêu tốt.',
      link: '/mua-vip',
      cta_label: 'Nâng Cấp VIP',
      is_pinned: true,
      show_toast: true,
      sync_to_tv: false
    },
    system_maintenance: {
      template_key: 'system_maintenance',
      type: 'system',
      badge_label: 'HỆ THỐNG',
      target_audience: 'public',
      title: 'Thông báo nâng cấp hạ tầng máy chủ APhim',
      message: 'Hệ thống sẽ bảo trì nhanh trong ít phút để tăng tốc độ truyền tải video. Rất mong bạn thông cảm!',
      link: '/',
      cta_label: 'Xem Chi Tiết',
      is_pinned: true,
      show_toast: true,
      sync_to_tv: true
    },
    guest_welcome_signup: {
      template_key: 'guest_welcome_signup',
      type: 'vip',
      badge_label: 'QUÀ TÂN THỦ',
      target_audience: 'guest',
      title: 'Đăng ký tài khoản miễn phí nhận quà tân thủ & lưu lịch sử phim!',
      message: 'Tạo tài khoản APhim trong 10 giây để đồng bộ lịch sử xem trên Smart TV, điểm danh nhận Xu & mở khung Avatar.',
      link: '/tai-app',
      cta_label: 'Khám Phá Quyền Lợi',
      is_pinned: true,
      show_toast: false,
      sync_to_tv: false
    }
  };

  window.AdminCore.onQuickBroadcastAudienceChange = function(val) {
    const wrap = document.getElementById('quickBroadcastUserIdsWrap');
    if (wrap) {
      wrap.style.display = val === 'specific_users' ? 'block' : 'none';
    }
  };

  window.AdminCore.applyQuickBroadcastTemplate = function(key, triggerBtn) {
    const tpl = QUICK_BROADCAST_TEMPLATES[key];
    if (!tpl) return;
    const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val || ''; };
    const setChk = (id, val) => { const el = document.getElementById(id); if (el) el.checked = !!val; };

    setVal('inputNoticeTemplateKey', tpl.template_key);
    setVal('selectNoticeType', tpl.type);
    setVal('selectNoticeAudience', tpl.target_audience || 'public');
    AdminCore.onQuickBroadcastAudienceChange(tpl.target_audience || 'public');
    setVal('inputNoticeTitle', tpl.title);
    setVal('textareaNoticeContent', tpl.message);
    setVal('inputNoticeLink', tpl.link);
    setVal('inputNoticeCta', tpl.cta_label);
    setChk('chkNoticePinned', tpl.is_pinned);
    setChk('chkNoticeToast', tpl.show_toast);
    setChk('chkNoticeSyncTv', tpl.sync_to_tv);

    const wrap = document.getElementById('quickBroadcastTemplateChips');
    if (wrap) {
      wrap.querySelectorAll('[data-qb-tpl]').forEach((btn) => {
        const active = btn === triggerBtn || btn.getAttribute('data-qb-tpl') === key;
        btn.style.boxShadow = active ? '0 0 0 2px rgba(79, 70, 229, 0.35)' : 'none';
      });
    }
    showToast(`Đã điền mẫu nhanh "${tpl.badge_label}"!`, 'info');
  };

  window.AdminCore.openBroadcastModal = function() {
    const m = document.getElementById('modalBroadcastNotice');
    if (m) {
      m.classList.add('open');
      m.style.display = 'flex';
      const audEl = document.getElementById('selectNoticeAudience');
      if (audEl) AdminCore.onQuickBroadcastAudienceChange(audEl.value);
      renderScopedIcons(m);
    }
  };

  window.AdminCore.closeBroadcastModal = function() {
    const m = document.getElementById('modalBroadcastNotice');
    if (m) {
      m.classList.remove('open');
      m.style.display = 'none';
    }
  };

  window.AdminCore.sendBroadcastNotice = async function() {
    const title = (document.getElementById('inputNoticeTitle')?.value || '').trim();
    const message = (document.getElementById('textareaNoticeContent')?.value || '').trim();
    const rawType = (document.getElementById('selectNoticeType')?.value || 'system').trim();
    const targetAudience = (document.getElementById('selectNoticeAudience')?.value || 'public').trim();
    const rawTargetIds = (document.getElementById('inputNoticeTargetUserIds')?.value || '').trim();
    const link = (document.getElementById('inputNoticeLink')?.value || '').trim();
    const ctaLabel = (document.getElementById('inputNoticeCta')?.value || '').trim();
    const templateKey = (document.getElementById('inputNoticeTemplateKey')?.value || '').trim();
    const isPinned = !!document.getElementById('chkNoticePinned')?.checked;
    const showToastFlag = document.getElementById('chkNoticeToast') ? !!document.getElementById('chkNoticeToast').checked : true;
    const syncToTv = !!document.getElementById('chkNoticeSyncTv')?.checked;

    if (!title || !message) {
      showToast('Vui lòng nhập đầy đủ tiêu đề và nội dung thông báo!', 'warning');
      return;
    }

    const allowedAudiences = ['public', 'guest', 'all', 'vip', 'free', 'specific_users'];
    const safeAudience = allowedAudiences.includes(targetAudience) ? targetAudience : 'public';
    const targetUserIds = safeAudience === 'specific_users'
      ? Array.from(new Set(rawTargetIds.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean)))
      : [];

    if (safeAudience === 'specific_users' && targetUserIds.length === 0) {
      showToast('Vui lòng nhập ít nhất 1 User ID khi chọn "Gửi riêng theo User ID"!', 'warning');
      document.getElementById('inputNoticeTargetUserIds')?.focus();
      return;
    }

    if (link) {
      if (/^(javascript|data|vbscript|file):/i.test(link) || link.startsWith('//') || (!link.startsWith('/') && !/^https:\/\/[^\s]+$/i.test(link))) {
        showToast('Liên kết đích không hợp lệ! Chỉ chấp nhận đường dẫn nội bộ "/..." hoặc "https://...".', 'error');
        return;
      }
    }

    const legacyTypeMap = { event: 'coin', maintenance: 'system', hot: 'movie', general: 'system' };
    const allowedTypes = ['system', 'tv_app', 'app_update', 'vip', 'movie', 'community', 'shop', 'coin'];
    const mappedType = allowedTypes.includes(rawType) ? rawType : (legacyTypeMap[rawType] || 'system');

    const submitBtn = document.getElementById('btnSendQuickBroadcast');
    const origBtnHtml = submitBtn ? submitBtn.innerHTML : '';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Đang phát sóng...';
    }

    try {
      const token = getAdminToken();
      const headers = {
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      };
      if (token) headers['Authorization'] = 'Bearer ' + token;

      const payload = {
        title,
        message,
        type: mappedType,
        link,
        cta_label: ctaLabel,
        target_audience: safeAudience,
        target_user_ids: targetUserIds,
        is_active: true,
        is_pinned: isPinned,
        show_toast: showToastFlag,
        sync_to_tv: syncToTv
      };
      if (templateKey) payload.template_key = templateKey;

      const res = await fetch('/api/admin/web-notifications', {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));

      if (res.status === 401) {
        handleAdminAuthExpired();
        return;
      }
      if (!res.ok || !data || data.success === false) {
        throw new Error(data?.message || `Không thể phát thông báo (HTTP ${res.status})`);
      }

      const tvSuffix = data.tvSynced ? ' · Đã đồng bộ Smart TV!' : '';
      playUiSound('success');
      showToast(`Đã phát sóng thông báo "${title}" thành công!${tvSuffix}`, 'success');
      AdminCore.closeBroadcastModal();

      // Clear modal fields cleanly
      ['inputNoticeTitle', 'textareaNoticeContent', 'inputNoticeLink', 'inputNoticeCta', 'inputNoticeTemplateKey', 'inputNoticeTargetUserIds'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = '';
      });
      const audEl = document.getElementById('selectNoticeAudience');
      if (audEl) audEl.value = 'public';
      AdminCore.onQuickBroadcastAudienceChange('public');
      const pinEl = document.getElementById('chkNoticePinned');
      if (pinEl) pinEl.checked = false;
      const tvEl = document.getElementById('chkNoticeSyncTv');
      if (tvEl) tvEl.checked = false;
      const toastEl = document.getElementById('chkNoticeToast');
      if (toastEl) toastEl.checked = true;
      const chipWrap = document.getElementById('quickBroadcastTemplateChips');
      if (chipWrap) chipWrap.querySelectorAll('[data-qb-tpl]').forEach((b) => { b.style.boxShadow = 'none'; });

      if (window.WebNotificationsAdmin && typeof window.WebNotificationsAdmin.refresh === 'function' && document.getElementById('webNotifStudioRoot')) {
        window.WebNotificationsAdmin.refresh(false);
      }
    } catch (err) {
      showToast(err?.message || 'Lỗi khi phát sóng thông báo lên máy chủ.', 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = origBtnHtml;
        renderScopedIcons(submitBtn);
      }
    }
  };

  // ─── MOVIE MANAGEMENT (100% REAL DATA FROM API WITH RAM SWR CACHE & LAZY GRID) ───
  let currentMoviesPage = 1;
  let totalMoviePages = 100;
  let currentMovieViewMode = 'table';
  let lastMoviesRenderState = null;
  let moviesGridRendered = false;

  function renderMoviesPosterGrid() {
    const grid = document.getElementById('cinemaPosterGrid');
    if (!grid) return;
    if (!lastMoviesRenderState || !Array.isArray(lastMoviesRenderState.items)) return;

    const { items, imgDomain } = lastMoviesRenderState;
    if (items.length === 0) {
      grid.innerHTML = '<div style="padding: 30px; text-align: center; color: var(--text-dim); grid-column: 1/-1;">Không tìm thấy phim nào.</div>';
      moviesGridRendered = true;
      return;
    }

    grid.innerHTML = items.map(m => {
      let posterUrl = m.poster_url || m.thumb_url || '';
      if (posterUrl && !posterUrl.startsWith('http')) {
        posterUrl = `${imgDomain}/${posterUrl}`;
      }
      if (!posterUrl) {
        posterUrl = 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=300&auto=format&fit=crop&q=80';
      }
      const thumbSrc = adminMediaThumb(posterUrl, 300, 80);

      const isDMCA = (movieControlsData.dmca || []).includes(m.slug) || m.controlStatus === 'dmca' || m.isBlockedDMCA;
      const isHidden = (movieControlsData.hidden || []).includes(m.slug) || m.controlStatus === 'hidden' || m.isHidden;

      return `
        <div class="movie-poster-card" onclick="AdminCore.inspectMovie('${m.slug}')" style="${isDMCA ? 'opacity: 0.6; filter: grayscale(40%);' : (isHidden ? 'opacity: 0.7;' : '')}">
          <div class="poster-media-wrap">
            <img src="${sanitize(thumbSrc)}" data-original-url="${sanitize(posterUrl)}" loading="lazy" decoding="async" alt="${sanitize(m.name)}" class="poster-img" onerror="this.onerror=null; this.src='https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=300&auto=format&fit=crop&q=80';">
            <div class="poster-glow-badge">
              ${isDMCA ? '<span class="badge badge-error"><i data-lucide="shield-alert"></i> DMCA</span>' : (isHidden ? '<span class="badge badge-warning"><i data-lucide="eye-off"></i> Ẩn</span>' : `<span class="badge badge-emerald">${sanitize(m.episode_current || 'HD')}</span>`)}
            </div>
            <div class="poster-hover-overlay">
              <div class="poster-play-circle"><i data-lucide="play"></i></div>
              <span class="poster-inspect-text">Soi Luồng Stream</span>
            </div>
          </div>
          <div class="poster-info">
            <h4 class="poster-title">${sanitize(m.name || 'Phim')}</h4>
            <div class="poster-meta">
              <span>${m.year || 2024} • ${sanitize(m.quality || 'HD')}</span>
              <span class="badge badge-cyan">${sanitize(m.lang || 'Vietsub')}</span>
            </div>
          </div>
        </div>
      `;
    }).join('');

    moviesGridRendered = true;
    renderScopedIcons(grid);
  }

  function renderAdminMoviesData(data, page) {
    const tbody = document.getElementById('moviesTableBody');
    const grid = document.getElementById('cinemaPosterGrid');
    const paginationInfo = document.getElementById('moviesPaginationInfo');
    const paginationControls = document.getElementById('moviesPaginationControls');
    const countEl = document.getElementById('movieMatchCount');
    if (!tbody) return;

    const items = (data.data?.items) || (data.items) || [];
    const pagination = data.data?.params?.pagination || data.pagination || { totalItems: 30045, totalItemsPerPage: 24, currentPage: page };
    const totalItems = pagination.totalItems || (items.length * 50);
    totalMoviePages = pagination.totalPages || Math.ceil(totalItems / 24) || 100;

    if (countEl) {
      countEl.textContent = VN_NUMBER_FMT.format(totalItems);
    }

    const imgDomain = data.data?.APP_DOMAIN_CDN_IMAGE || data.pathImage || 'https://phimimg.com';
    lastMoviesRenderState = { items, imgDomain };
    moviesGridRendered = false;

    if (items.length === 0) {
      tbody.innerHTML = '<tr><td colspan="8" class="text-center text-dim" style="padding: 30px;">Không tìm thấy phim nào phù hợp với điều kiện lọc.</td></tr>';
      if (grid && (currentMovieViewMode === 'grid' || grid.style.display === 'grid')) {
        renderMoviesPosterGrid();
      }
      return;
    }

    tbody.innerHTML = items.map((m) => {
      let posterUrl = m.poster_url || m.thumb_url || '';
      if (posterUrl && !posterUrl.startsWith('http')) {
        posterUrl = `${imgDomain}/${posterUrl}`;
      }
      if (!posterUrl) {
        posterUrl = 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=100&auto=format&fit=crop&q=80';
      }
      const thumbSrc = adminMediaThumb(posterUrl, 120, 80);

      const episodeCurrent = m.episode_current || (m.time ? m.time : 'Full HD');
      const quality = m.quality || 'Full HD';
      const lang = m.lang || 'Vietsub';
      const year = m.year || 2024;
      const typeName = (m.type === 'series' || m.type === 'hoathinh') ? 'Phim Bộ' : (m.type === 'single' ? 'Phim Lẻ' : 'Phim API');

      const isDMCA = (movieControlsData.dmca || []).includes(m.slug) || m.controlStatus === 'dmca' || m.isBlockedDMCA;
      const isHidden = (movieControlsData.hidden || []).includes(m.slug) || m.controlStatus === 'hidden' || m.isHidden;
      const isFeatured = (movieControlsData.featured || []).includes(m.slug) || m.controlStatus === 'featured' || m.isFeatured;

      let statusHtml = '<span class="status-pill active"><span class="dot"></span> Hiển thị</span>';
      if (m.is_custom && m.canonical_slug) {
        statusHtml = `<span class="badge badge-cyan" style="background: #eff6ff; border: 1px solid #bfdbfe; color: #1d4ed8; white-space: nowrap;" title="Link đã dời sang /phim/${sanitize(m.canonical_slug)} (tự 301)"><i data-lucide="corner-down-right" style="width:12px;height:12px;display:inline-block;vertical-align:middle;margin-right:3px;"></i> 301 → ${sanitize(m.canonical_slug)}</span>`;
      } else if (m.is_custom && m.merge_with_api) {
        const dSrc = (m.default_source && m.default_source !== 'auto') ? ` · #1 ${sanitize(m.default_source.replace(/^provider:/, '').replace(/^url:.+$/, 'Link riêng').toUpperCase())}` : '';
        statusHtml = `<span class="badge badge-emerald" style="background: #ecfdf5; border: 1px solid #6ee7b7; color: #047857; white-space: nowrap;"><i data-lucide="git-merge" style="width:12px;height:12px;display:inline-block;vertical-align:middle;margin-right:3px;"></i> Gộp API${dSrc}</span>`;
      } else if (m.is_custom) {
        statusHtml = '<span class="badge badge-emerald" style="background: #ecfdf5; border: 1px solid #a7f3d0; color: #047857; white-space: nowrap;"><i data-lucide="video" style="width:12px;height:12px;display:inline-block;vertical-align:middle;margin-right:3px;"></i> Đã gán link</span>';
      } else if (m.is_momo) {
        statusHtml = '<span class="badge badge-warning" style="background: #fffbeb; border: 1px solid #fde68a; color: #b45309; white-space: nowrap;"><i data-lucide="film" style="width:12px;height:12px;display:inline-block;vertical-align:middle;margin-right:3px;"></i> Phim Rạp</span>';
      } else if (isDMCA) {
        statusHtml = '<span class="badge badge-error" style="background: #fef2f2; border: 1px solid #fecaca; color: #be123c; white-space: nowrap;"><i data-lucide="shield-alert" style="width:12px;height:12px;display:inline-block;vertical-align:middle;margin-right:3px;"></i> Chặn DMCA</span>';
      } else if (isHidden) {
        statusHtml = '<span class="badge badge-warning" style="background: #fffbeb; border: 1px solid #fde68a; color: #b45309; white-space: nowrap;"><i data-lucide="eye-off" style="width:12px;height:12px;display:inline-block;vertical-align:middle;margin-right:3px;"></i> Đã ẩn</span>';
      } else if (isFeatured) {
        statusHtml = '<span class="badge badge-gold" style="background: #fefce8; border: 1px solid #fde047; color: #a16207; white-space: nowrap;"><i data-lucide="star" style="width:12px;height:12px;display:inline-block;vertical-align:middle;margin-right:3px;"></i> Nổi bật</span>';
      }

      return `
        <tr data-slug="${m.slug}">
          <td><input type="checkbox" class="movie-checkbox" value="${m.slug}" onchange="AdminCore.handleMovieSelect(this)"></td>
          <td>
            <div class="table-movie-cell">
              <img src="${sanitize(thumbSrc)}" data-original-url="${sanitize(posterUrl)}" loading="lazy" decoding="async" class="table-movie-thumb" alt="${sanitize(m.name)}" onerror="this.onerror=null; this.src='https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=100&auto=format&fit=crop&q=80';">
              <div>
                <div class="movie-cell-name">${sanitize(m.name || 'Phim')}</div>
                <div class="movie-cell-sub">${sanitize(m.origin_name || '')} • ${sanitize(m.slug || '')}</div>
              </div>
            </div>
          </td>
          <td><span class="badge badge-subtle">${sanitize(typeName)}</span></td>
          <td class="num-col">${year}</td>
          <td class="num-col"><span class="badge badge-emerald">${sanitize(episodeCurrent)}</span></td>
          <td><span class="badge badge-cyan">${sanitize(quality)} • ${sanitize(lang)}</span></td>
          <td>${statusHtml}</td>
          <td style="text-align: right;">
            <div class="table-actions-cell">
              <button class="btn btn-xs btn-primary" onclick="AdminCore.openCustomStreamModal('${m.slug}')" style="background: linear-gradient(135deg, #f59e0b, #d97706); border: none; color: #1c1917; font-weight: 700; white-space: nowrap;" title="Gán link phát m3u8 / R2">
                <i data-lucide="video"></i> Gán link
              </button>
              <button class="btn btn-xs btn-outline" onclick="AdminCore.inspectMovie('${m.slug}')">
                <i data-lucide="sliders"></i> Inspector
              </button>
              <a href="/phim/${encodeURIComponent(m.slug)}" target="_blank" class="btn btn-xs btn-ghost icon-only" title="Xem trên web">
                <i data-lucide="external-link"></i>
              </a>
            </div>
          </td>
        </tr>
      `;
    }).join('');
    renderScopedIcons(tbody);

    // Lazily render Poster Cinema Grid ONLY when grid view is actually active
    if (grid && (currentMovieViewMode === 'grid' || grid.style.display === 'grid')) {
      renderMoviesPosterGrid();
    }

    if (paginationInfo) {
      const startItem = (page - 1) * 24 + 1;
      const endItem = Math.min(page * 24, totalItems);
      paginationInfo.innerHTML = `Hiển thị <strong>${startItem} - ${endItem}</strong> trên tổng số <strong>${VN_NUMBER_FMT.format(totalItems)}</strong> phim`;
    }

    if (paginationControls) {
      paginationControls.innerHTML = `
        <button class="btn btn-xs btn-outline" ${page <= 1 ? 'disabled' : ''} onclick="AdminCore.changeMoviePage(${page - 1})">
          <i data-lucide="chevron-left"></i> Trang Trước
        </button>
        <span class="badge badge-primary" style="padding: 6px 12px; font-size: 12px;">Trang ${page} / ${totalMoviePages}</span>
        <button class="btn btn-xs btn-outline" ${page >= totalMoviePages ? 'disabled' : ''} onclick="AdminCore.changeMoviePage(${page + 1})">
          Trang Sau <i data-lucide="chevron-right"></i>
        </button>
      `;
      renderScopedIcons(paginationControls);
    }
  }

  async function loadAdminMovies(page = 1) {
    currentMoviesPage = page;
    const tbody = document.getElementById('moviesTableBody');
    if (!tbody) return;

    // Đảm bảo movieControlsData luôn sẵn sàng để hiển thị badge chính xác
    await fetchMovieControlsData();

    const search = document.getElementById('movieSearchInput')?.value?.trim() || '';
    const type = document.getElementById('movieTypeFilter')?.value || '';
    const category = document.getElementById('movieCategoryFilter')?.value || '';
    const status = document.getElementById('movieStatusFilter')?.value || '';

    // Nếu chọn lọc phim đã gán link chiếu tùy biến (R2 / Bản đẹp)
    if (status === 'custom') {
      tbody.innerHTML = renderTableSkeleton(8, 6);

      try {
        const token = getAdminToken();
        const res = await fetch('/api/admin/custom-streams', {
          headers: { 'Authorization': 'Bearer ' + token },
          credentials: 'same-origin',
          signal: getPageSignal()
        });
        const data = await res.json();
        if (data.success) {
          const items = data.items || [];
          renderAdminMoviesData({
            data: {
              items: items.map(it => ({
                name: it.name,
                origin_name: it.origin_name || it.name,
                slug: it.slug,
                year: it.year,
                quality: it.quality || 'Bản Đẹp Rạp',
                lang: it.lang || 'Vietsub',
                episode_current: it.episodes?.[0]?.server_data?.[0]?.name || 'FULL',
                poster_url: it.poster_url || it.thumb_url,
                thumb_url: it.thumb_url || it.poster_url,
                type: it.type || 'single',
                is_custom: true,
                canonical_slug: it.canonical_slug || '',
                alias_priority: it.alias_priority === 'backup' ? 'backup' : 'first',
                merge_with_api: Boolean(it.merge_with_api),
                default_source: it.default_source || 'auto'
              })),
              params: {
                pagination: {
                  totalItems: items.length,
                  totalItemsPerPage: 24,
                  currentPage: 1,
                  pageRanges: 5,
                  totalPages: 1
                }
              }
            }
          }, 1);

          // CHỈ quét PhimAPI cho đúng các phim đã gán chưa gộp để báo badge "API đã có" + nút "Gộp ngay"
          fetch('/api/admin/custom-streams/detect-api-matches', {
            headers: { 'Authorization': 'Bearer ' + token },
            credentials: 'same-origin',
            signal: getPageSignal()
          }).then(r => r.json()).then(mData => {
            if (!mData || !mData.success || !mData.matches) return;
            Object.entries(mData.matches).forEach(([customSlug, hit]) => {
              const row = tbody.querySelector(`tr[data-slug="${CSS.escape(customSlug)}"]`);
              if (!row) return;
              const subEl = row.querySelector('.movie-cell-sub');
              if (!subEl || row.querySelector('.cs-api-match-alert')) return;
              const alertDiv = document.createElement('div');
              alertDiv.className = 'cs-api-match-alert';
              alertDiv.style.cssText = 'margin-top:4px;display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;padding:3px 7px;border-radius:6px;background:#fff7ed;border:1px solid #fdba74;color:#9a3412;font-size:11px;font-weight:700;';
              alertDiv.innerHTML = `<span>⚡ API đã có: <code style="background:#ffedd5;padding:0 4px;border-radius:3px;">${sanitize(hit.slug)}</code>${hit.year ? ` (${sanitize(hit.year)})` : ''}</span>`
                + `<button type="button" class="btn btn-xs" style="padding:1px 7px;font-size:10.5px;background:#ea580c;color:#fff;border:none;border-radius:4px;font-weight:700;cursor:pointer;" onclick="AdminCore.openCustomStreamModal('${sanitize(customSlug)}', '${sanitize(hit.slug)}')">Gộp ngay</button>`;
              subEl.parentElement.appendChild(alertDiv);
            });
          }).catch(() => {});
          return;
        }
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        console.error('[Admin] Load custom streams error:', err);
      }
    }

    // Nếu chọn lọc theo trạng thái đặc biệt (DMCA, Ẩn, Ghim nổi bật)
    if (status === 'dmca' || status === 'hidden' || status === 'featured') {
      tbody.innerHTML = renderTableSkeleton(8, 6);

      try {
        const token = getAdminToken();
        const res = await fetch(`/api/admin/movies/by-status?status=${encodeURIComponent(status)}&page=${page}&limit=24`, {
          headers: { 'Authorization': 'Bearer ' + token },
          credentials: 'same-origin',
          signal: getPageSignal()
        });
        const data = await res.json();
        if (data.success) {
          renderAdminMoviesData(data, page);
          return;
        }
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        console.error('[Admin] Load movies by status error:', err);
      }
    }

    const cacheKey = `movies_${page}_${search}_${type}_${category}_${status}`;
    const cached = AdminCache.get(cacheKey);

    if (cached) {
      renderAdminMoviesData(cached, page);
    } else {
      tbody.innerHTML = renderTableSkeleton(8, 6);
    }

    // ⚡ TÌM KIẾM TỔNG HỢP ADMIN (Custom Streams + MoMo Chiếu Rạp + PhimAPI + OPhim)
    if (search) {
      try {
        const res = await fetch(`/api/movies/search-admin?keyword=${encodeURIComponent(search)}`, {
          credentials: 'same-origin',
          signal: getPageSignal()
        });
        const searchData = await res.json();
        if (searchData.success && Array.isArray(searchData.items)) {
          let items = searchData.items;
          if (status === 'active') {
            items = items.filter(m => !(movieControlsData.dmca || []).includes(m.slug) && !(movieControlsData.hidden || []).includes(m.slug));
          } else if (status === 'dmca') {
            items = items.filter(m => (movieControlsData.dmca || []).includes(m.slug));
          } else if (status === 'hidden') {
            items = items.filter(m => (movieControlsData.hidden || []).includes(m.slug));
          } else if (status === 'featured') {
            items = items.filter(m => (movieControlsData.featured || []).includes(m.slug));
          } else if (status === 'custom') {
            items = items.filter(m => m.is_custom);
          }

          const formattedData = {
            data: {
              items: items.map(it => ({
                name: it.name,
                origin_name: it.origin_name || it.name,
                slug: it.slug,
                year: it.year,
                quality: it.quality || (it.is_momo ? 'Chiếu Rạp' : 'Full HD'),
                lang: it.lang || 'Vietsub',
                episode_current: it.quality || (it.is_momo ? 'Chiếu Rạp' : 'Full HD'),
                poster_url: it.poster_url || it.thumb_url,
                thumb_url: it.thumb_url || it.poster_url,
                type: it.type || 'single',
                is_momo: it.is_momo,
                is_custom: it.is_custom
              })),
              params: {
                pagination: {
                  totalItems: items.length,
                  totalItemsPerPage: 24,
                  currentPage: 1,
                  pageRanges: 5,
                  totalPages: 1
                }
              }
            }
          };
          renderAdminMoviesData(formattedData, 1);
          return;
        }
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        console.warn('Search admin error, fallback to phimapi:', err);
      }
    }

    let url = `https://phimapi.com/danh-sach/phim-moi-cap-nhat?page=${page}`;
    if (type) {
      url = `https://phimapi.com/v1/api/danh-sach/${type}?page=${page}`;
    } else if (category) {
      url = `https://phimapi.com/v1/api/the-loai/${category}?page=${page}`;
    }

    try {
      const res = await fetch(url, { signal: getPageSignal() });
      const data = await res.json();

      // Nếu chọn lọc "active" (Đang hiển thị bình thường), loại bỏ các phim đang bị DMCA hoặc Hidden
      if (status === 'active' && data && Array.isArray(data.items || data.data?.items)) {
        const targetArr = data.items || data.data?.items;
        const filtered = targetArr.filter(m => !(movieControlsData.dmca || []).includes(m.slug) && !(movieControlsData.hidden || []).includes(m.slug));
        if (data.items) data.items = filtered;
        if (data.data?.items) data.data.items = filtered;
      }

      AdminCache.set(cacheKey, data);
      renderAdminMoviesData(data, page);
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      console.error('[Admin] Load movies error:', e);
      if (!cached) {
        tbody.innerHTML = '<tr><td colspan="8" class="text-center text-rose" style="padding: 30px;">Lỗi khi tải danh sách phim từ nguồn API. Vui lòng thử lại.</td></tr>';
      }
    }
  }

  window.AdminCore.loadAdminMovies = loadAdminMovies;
  window.AdminCore.changeMoviePage = function(p) {
    if (p < 1 || p > totalMoviePages) return;
    loadAdminMovies(p);
  };
  window.AdminCore.handleMovieSelect = function() {
    const checkedBoxes = document.querySelectorAll('.movie-checkbox:checked');
    const bar = document.getElementById('batchActionBar');
    const countEl = document.getElementById('selectedCount');
    if (bar && countEl) {
      countEl.textContent = checkedBoxes.length;
      bar.style.display = checkedBoxes.length > 0 ? 'flex' : 'none';
    }
  };
  window.AdminCore.toggleSelectAllMovies = function(master) {
    const boxes = document.querySelectorAll('.movie-checkbox');
    boxes.forEach(b => b.checked = master.checked);
    AdminCore.handleMovieSelect();
  };
  window.AdminCore.clearMovieSelection = function() {
    const master = document.getElementById('selectAllMovies');
    if (master) master.checked = false;
    const boxes = document.querySelectorAll('.movie-checkbox');
    boxes.forEach(b => b.checked = false);
    AdminCore.handleMovieSelect();
  };

  // ─── USER MANAGEMENT (REAL DATA WITH RAM SWR CACHE) ───
  async function loadUserPageKpis(force = false) {
    const totalUsersEl = document.getElementById('kpiTotalUsers');
    if (!totalUsersEl) return;

    const cacheKey = 'dashboard_summary_7d';
    if (!force) {
      const cached = AdminCache.get(cacheKey, 60000);
      if (cached && cached.kpi) {
        applyDashboardKpiData(cached);
        return;
      }
    }

    const token = getAdminToken();
    if (!token) return;

    try {
      const res = await fetch('/api/admin/dashboard?timeRange=7d' + (force ? '&force=true' : ''), {
        headers: {
          'Authorization': 'Bearer ' + token,
          'Accept': 'application/json'
        },
        credentials: 'same-origin',
        signal: getPageSignal()
      });
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          AdminCache.set(cacheKey, json.data);
          applyDashboardKpiData(json.data);
        }
      }
    } catch (e) {
      if (e && e.name !== 'AbortError') {
        console.warn('[Users KPI] Fetch error:', e);
      }
    }
  }

  let currentUsersPage = 1;
  let currentUserStreakFilter = '';
  const USERS_PER_PAGE = 20;

  async function loadUsers() {
    const tbody = document.getElementById('usersTableBody');
    if (!tbody) return;

    const search = document.getElementById('userSearchInput')?.value || '';
    const role = document.getElementById('userRoleFilter')?.value || '';
    const status = document.getElementById('userStatusFilter')?.value || '';
    const xuTier = document.getElementById('userXuTierFilter')?.value || '';
    const frame = document.getElementById('userFrameFilter')?.value || '';
    const sort = document.getElementById('userSortFilter')?.value || 'newest';
    const streak = currentUserStreakFilter || '';
    const limit = streak === '7' ? 100 : USERS_PER_PAGE;

    const cacheKey = `users_${currentUsersPage}_${search}_${role}_${status}_${xuTier}_${frame}_${sort}_${streak}`;
    const cached = AdminCache.get(cacheKey);

    if (cached) {
      renderUsers(cached.data);
      renderUsersPagination(cached.pagination);
    } else {
      tbody.innerHTML = renderTableSkeleton(9, 6);
    }

    const token = getAdminToken();
    if (!token) {
      handleAdminAuthExpired();
      return;
    }

    try {
      let query = `?page=${currentUsersPage}&limit=${limit}&search=${encodeURIComponent(search)}&role=${role}&xu_tier=${xuTier}&frame=${frame}&sort=${sort}`;
      if (streak) query += `&streak=${encodeURIComponent(streak)}`;
      if (status === 'banned') query += '&status=blocked';
      else if (status === 'active') query += '&status=active';

      const res = await fetch('/api/admin/users' + query, {
        headers: {
          'Authorization': 'Bearer ' + token,
          'Accept': 'application/json'
        },
        credentials: 'same-origin',
        signal: getPageSignal()
      });

      if (res.status === 401 || res.status === 403) {
        handleAdminAuthExpired();
        return;
      }

      if (!res.ok) {
        let msg = 'Lỗi máy chủ (' + res.status + ')';
        try {
          const errJson = await res.json();
          if (errJson && errJson.message) msg = errJson.message;
        } catch (_) {}
        if (!cached) {
          tbody.innerHTML = `<tr><td colspan="9" class="text-center text-error" style="padding:30px;">Lỗi: ${sanitize(msg)}</td></tr>`;
        }
        return;
      }

      const data = await res.json();
      if (data.success) {
        if (streak === '7' && Array.isArray(data.data)) {
          data.data = data.data
            .filter(u => (Number(u.streak_current) || 0) >= 7)
            .sort((a, b) => (Number(b.streak_current) || 0) - (Number(a.streak_current) || 0) || (Number(b.xu) || 0) - (Number(a.xu) || 0));
          data.pagination = {
            total: data.data.length,
            page: 1,
            limit: Math.max(limit, data.data.length || 20)
          };
        }
        AdminCache.set(cacheKey, data);
        renderUsers(data.data);
        renderUsersPagination(data.pagination);
        const totalUsersEl = document.getElementById('kpiTotalUsers');
        if (totalUsersEl && data.pagination && data.pagination.total && !search && !role && !status && !xuTier && !frame && !streak) {
          totalUsersEl.textContent = VN_NUMBER_FMT.format(data.pagination.total);
        }
      } else if (!cached) {
        tbody.innerHTML = `<tr><td colspan="9" class="text-center text-error" style="padding:30px;">Lỗi: ${sanitize(data.message || 'Không thể tải danh sách')}</td></tr>`;
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      console.error('[Admin Users] Error:', e);
      if (!cached) {
        tbody.innerHTML = `<tr><td colspan="9" class="text-center text-error" style="padding:30px;">Không thể kết nối đến máy chủ. Vui lòng kiểm tra lại đường truyền mạng.</td></tr>`;
      }
    }
  }

  function renderUsersPagination(pagination) {
    const infoEl = document.getElementById('usersPaginationInfo');
    const controlsEl = document.getElementById('usersPaginationControls');
    const container = document.getElementById('usersPaginationBar');
    if (!controlsEl) return;

    const total = (pagination && typeof pagination.total === 'number') ? pagination.total : 0;
    const page = (pagination && typeof pagination.page === 'number') ? pagination.page : currentUsersPage;
    const limit = (pagination && typeof pagination.limit === 'number') ? pagination.limit : USERS_PER_PAGE;
    const totalPages = Math.max(1, Math.ceil(total / limit));

    if (container) {
      container.style.display = total > 0 ? 'flex' : 'none';
    }

    if (infoEl) {
      if (total === 0) {
        infoEl.innerHTML = '<span>Không tìm thấy thành viên nào</span>';
      } else {
        const start = (page - 1) * limit + 1;
        const end = Math.min(page * limit, total);
        infoEl.innerHTML = `
          <span>Hiển thị <strong>${start} - ${end}</strong> / <strong>${VN_NUMBER_FMT.format(total)}</strong> thành viên</span>
          <span class="pagination-badge-pill">Trang <b>${page}</b> / <b>${totalPages}</b></span>
        `;
      }
    }

    if (totalPages <= 1) {
      controlsEl.innerHTML = `
        <div class="pagination-page-chips">
          <button class="btn-page-chip active" disabled>1</button>
        </div>
      `;
      return;
    }

    // Smart pagination algorithm with ellipsis
    const pages = [];
    if (totalPages <= 7) {
      for (let i = 1; i <= totalPages; i++) pages.push(i);
    } else {
      pages.push(1);
      if (page > 3) pages.push('...');

      const start = Math.max(2, page - 1);
      const end = Math.min(totalPages - 1, page + 1);
      for (let i = start; i <= end; i++) {
        if (!pages.includes(i)) pages.push(i);
      }

      if (page < totalPages - 2) pages.push('...');
      if (!pages.includes(totalPages)) pages.push(totalPages);
    }

    const svgFirst = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="11 17 6 12 11 7"></polyline><polyline points="18 17 13 12 18 7"></polyline></svg>`;
    const svgPrev = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>`;
    const svgNext = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>`;
    const svgLast = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="13 17 18 12 13 7"></polyline><polyline points="6 17 11 12 6 7"></polyline></svg>`;

    controlsEl.innerHTML = `
      <div class="pagination-nav-group">
        <button class="btn-page-nav" ${page <= 1 ? 'disabled' : ''} onclick="AdminCore.changeUserPage(1)" title="Trang đầu">
          ${svgFirst}
        </button>
        <button class="btn-page-nav prev-btn" ${page <= 1 ? 'disabled' : ''} onclick="AdminCore.changeUserPage(${page - 1})" title="Trang trước">
          ${svgPrev}
          <span>Trước</span>
        </button>
      </div>

      <div class="pagination-page-chips">
        ${pages.map(p => {
          if (p === '...') {
            return `<span class="pagination-ellipsis">•••</span>`;
          }
          const isActive = (p === page);
          return `
            <button class="btn-page-chip ${isActive ? 'active' : ''}" onclick="AdminCore.changeUserPage(${p})">
              ${p}
            </button>
          `;
        }).join('')}
      </div>

      <div class="pagination-nav-group">
        <button class="btn-page-nav next-btn" ${page >= totalPages ? 'disabled' : ''} onclick="AdminCore.changeUserPage(${page + 1})" title="Trang sau">
          <span>Sau</span>
          ${svgNext}
        </button>
        <button class="btn-page-nav" ${page >= totalPages ? 'disabled' : ''} onclick="AdminCore.changeUserPage(${totalPages})" title="Trang cuối (${totalPages})">
          ${svgLast}
        </button>
      </div>
    `;
  }

  window.AdminCore.changeUserPage = function(page) {
    if (page < 1 || page === currentUsersPage) return;
    currentUsersPage = page;
    loadUsers();

    const tableWrap = document.getElementById('usersMasterTable') || document.querySelector('.table-wrapper-card');
    if (tableWrap) {
      tableWrap.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const TABLE_FRAME_LABEL_MAP = Object.assign({
    'none': 'Mặc định (Không viền)',
    'frame_none': 'Mặc định (Không viền)',
    'vien_don': 'Neon Hồng',
    'dut_doan': 'Loading Blue',
    'vien_kep': 'Double Glow',
    'hao_quang': 'Hào Quang',
    'neon': 'Đèn Neon',
    'film': 'Film Cổ Điển',
    'canh_than': 'Cánh Thiên Thần',
    'sung_quy': 'Sừng Quỷ',
    'hoang_gia': 'Hoàng Gia Gold',
    'vang_oscar': 'Vàng Oscar',
    'rong_bay': 'Rồng Bay',
    'fire': 'Ngọn Lửa Thiêng',
    'sakura': 'Hoa Anh Đào',
    'cyber': 'Cyberpunk 2077',
    'disc_frame_1352691512143777956': 'Cân Bằng Thái Cực (Balance)',
    'disc_frame_1352696607715360902': 'Hồ Ly (Kitsune)',
    'disc_frame_1352687476317093888': 'Pháo Hoa Rực Rỡ',
    'disc_frame_1352687418418921532': 'Cầu Vồng Hugh',
    'disc_frame_1352687609780113562': 'Tô Mì Ramen'
  }, (typeof window !== 'undefined' && window.ADMIN_FRAMES_MAP) ? window.ADMIN_FRAMES_MAP : {});

  function renderUsers(users) {
    const tbody = document.getElementById('usersTableBody');
    if (!tbody) return;

    window._loadedUsersMap = window._loadedUsersMap || {};
    (users || []).forEach(u => { if (u && u.id) window._loadedUsersMap[u.id] = u; });
    
    if (!users || users.length === 0) {
      tbody.innerHTML = '<tr><td colspan="9" class="text-center" style="padding:30px; color:var(--text-dim);">Không tìm thấy tài khoản nào phù hợp bộ lọc.</td></tr>';
      return;
    }

    tbody.innerHTML = users.map(user => {
      let roleTag = '<span class="tag-block tag-user">THÀNH VIÊN</span>';
      if (user.role === 'admin') roleTag = '<span class="tag-block tag-admin">ADMIN</span>';
      else if (user.role === 'vip') roleTag = '<span class="tag-block tag-vip">VIP</span>';
      else if (user.role === 'mod') roleTag = '<span class="tag-block tag-mod">MOD</span>';
      
      let statusPill = user.is_blocked 
        ? '<span class="status-pill offline"><span class="dot"></span> Bị Khóa</span>'
        : '<span class="status-pill active"><span class="dot"></span> Hoạt Động</span>';

      const rawEmail = user.email || 'Không có';
      let emailDisplay = rawEmail;
      if (state.isMasked && user.email) {
        const parts = user.email.split('@');
        emailDisplay = user.email.substring(0, 2) + '***@' + (parts[1] || '');
      }
      const createdDate = new Date(user.created_at).toLocaleDateString('vi-VN');
      
      // Frame display
      mergeDynamicFramesMap();
      const fId = user.equipped_frame;
      let frameDisplay = '<span class="tag-frame-none">Mặc định</span>';
      if (fId && fId !== 'none' && fId !== 'frame_none') {
        const frameName = user.equipped_frame_name || TABLE_FRAME_LABEL_MAP[fId] || (fId.startsWith('disc_frame_') ? 'Khung VIP' : fId);
        frameDisplay = `<span class="tag-frame-block">${sanitize(frameName)}</span>`;
      }

      const streakVal = user.streak_current || 0;
      const streakDisplay = streakVal > 0
        ? `<span class="tag-streak-block tag-streak-active">${streakVal}/7 Ngày</span>`
        : `<span class="tag-streak-block tag-streak-zero">0/7 Ngày</span>`;

      const rawAvatar = user.avatar_url || 'https://images.unsplash.com/photo-1570295999919-56ceb5ecca61?w=100&auto=format&fit=crop&q=80';
      const avatarThumb = adminMediaThumb(rawAvatar, 96, 80);

      return `
        <tr style="cursor: pointer;" data-user-id="${sanitize(user.id)}" onclick="if(!event.target.closest('button, a, input, select, textarea, label')) AdminCore.inspectUser('${sanitize(user.id)}')" title="Nhấp vào dòng để mở chi tiết thành viên">
          <td>
            <div class="table-user-cell">
              <div style="position: relative; width: 38px; height: 38px; flex-shrink: 0;">
                <img src="${sanitize(avatarThumb)}" loading="lazy" decoding="async" class="table-user-avatar" alt="Avatar" style="width: 38px; height: 38px; border-radius: 50%; object-fit: cover; border: 1.5px solid #ded6c8;" onerror="this.onerror=null; this.src='https://images.unsplash.com/photo-1570295999919-56ceb5ecca61?w=100&auto=format&fit=crop&q=80';">
              </div>
              <div style="min-width: 0;">
                <div class="user-cell-name" style="font-weight: 700; color: #1c1917;">${sanitize(user.name || 'Người dùng')}</div>
                <div class="user-cell-email masked-data" data-full="${sanitize(user.email || '')}" style="font-size: 11.5px; color: #78716c;">${sanitize(emailDisplay)}</div>
              </div>
            </div>
          </td>
          <td>${roleTag}</td>
          <td class="num-col"><span class="tag-xu-block">${VN_NUMBER_FMT.format(user.xu || 0)} Xu</span></td>
          <td class="num-col"><span class="tag-level-block">Lv.${user.level || 1}</span></td>
          <td>${frameDisplay}</td>
          <td class="num-col">${streakDisplay}</td>
          <td>${statusPill}</td>
          <td class="num-col text-dim" style="font-size: 12px;">${createdDate}</td>
          <td style="text-align: right;">
            <button class="btn btn-xs btn-outline" onclick="event.stopPropagation(); AdminCore.inspectUser('${sanitize(user.id)}')" style="font-weight: 600; padding: 4px 10px; border-radius: 6px;">
              Quản Lý
            </button>
          </td>
        </tr>
      `;
    }).join('');
  }

  window.AdminCore.applyUserQuickChip = function(chipType, btn) {
    document.querySelectorAll('#userQuickChips .q-chip').forEach(c => c.classList.remove('active'));
    if (btn) btn.classList.add('active');

    const si = document.getElementById('userSearchInput');
    const sr = document.getElementById('userRoleFilter');
    const ss = document.getElementById('userStatusFilter');
    const sx = document.getElementById('userXuTierFilter');
    const sf = document.getElementById('userFrameFilter');
    const so = document.getElementById('userSortFilter');

    if (si) si.value = '';
    if (sr) sr.value = '';
    if (ss) ss.value = '';
    if (sx) sx.value = '';
    if (sf) sf.value = '';
    if (so) so.value = 'newest';
    currentUserStreakFilter = '';

    if (chipType === 'vip_active') {
      if (sr) sr.value = 'vip';
    } else if (chipType === 'xu_rich') {
      if (sx) sx.value = 'high';
      if (so) so.value = 'xu_desc';
    } else if (chipType === 'has_frame') {
      if (sf) sf.value = 'equipped';
    } else if (chipType === 'streak_high') {
      currentUserStreakFilter = '7';
    } else if (chipType === 'blocked') {
      if (ss) ss.value = 'banned';
    }

    currentUsersPage = 1;
    loadUsers();
  };

  window.AdminCore.resetUserFilters = function() {
    document.querySelectorAll('#userQuickChips .q-chip').forEach(c => c.classList.remove('active'));
    const firstChip = document.querySelector('#userQuickChips .q-chip[data-chip="all"]');
    if (firstChip) firstChip.classList.add('active');

    const si = document.getElementById('userSearchInput');
    const sr = document.getElementById('userRoleFilter');
    const ss = document.getElementById('userStatusFilter');
    const sx = document.getElementById('userXuTierFilter');
    const sf = document.getElementById('userFrameFilter');
    const so = document.getElementById('userSortFilter');

    if (si) si.value = '';
    if (sr) sr.value = '';
    if (ss) ss.value = '';
    if (sx) sx.value = '';
    if (sf) sf.value = '';
    if (so) so.value = 'newest';
    currentUserStreakFilter = '';

    currentUsersPage = 1;
    loadUsers();
  };

  // ─── COMMENT MODERATION (REAL DATA WITH SWR CACHE + BULK ACTIONS) ───
  let currentCommentsPage = 1;
  let lastCommentsList = [];
  const selectedCommentIds = new Set();

  function updateCommentStatsUI(stats) {
    if (!stats) return;
    const total = Number(stats.total || 0);
    const approved = Number(stats.approved || 0);
    const pending = Number(stats.pending || 0);
    const hidden = Number(stats.hidden || 0);

    const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = VN_NUMBER_FMT.format(val); };
    setTxt('cmtTotalCount', total);
    setTxt('cmtApprovedCount', approved);
    setTxt('cmtPendingCount', pending);
    setTxt('cmtHiddenCount', hidden);
    setTxt('cmtSegAll', total);
    setTxt('cmtSegApproved', approved);
    setTxt('cmtSegPending', pending);
    setTxt('cmtSegHidden', hidden);

    const bar = document.getElementById('cmtApprovalBar');
    if (bar) {
      bar.style.width = total > 0 ? Math.round((approved / total) * 100) + '%' : '0%';
    }
  }

  function syncCommentSelectionUI() {
    const bulkBar = document.getElementById('cmtBulkBar');
    const countEl = document.getElementById('cmtSelectedCount');
    const selectAll = document.getElementById('cmtSelectAll');
    const visibleIds = (lastCommentsList || []).map(c => String(c._id));
    const checkedVisible = visibleIds.filter(id => selectedCommentIds.has(id));

    if (countEl) countEl.textContent = String(selectedCommentIds.size);
    if (bulkBar) bulkBar.classList.toggle('is-visible', selectedCommentIds.size > 0);
    if (selectAll) {
      selectAll.checked = visibleIds.length > 0 && checkedVisible.length === visibleIds.length;
      selectAll.indeterminate = checkedVisible.length > 0 && checkedVisible.length < visibleIds.length;
    }

    document.querySelectorAll('#commentsTableBody tr[data-comment-id]').forEach((tr) => {
      const id = tr.dataset.commentId;
      const isSel = selectedCommentIds.has(id);
      tr.classList.toggle('is-selected', isSel);
      const cb = tr.querySelector('input.cmt-row-cb');
      if (cb) cb.checked = isSel;
    });
  }

  function syncCommentFilterActiveUI(status) {
    const val = status || '';
    document.querySelectorAll('[data-cmt-status]').forEach((btn) => {
      btn.classList.toggle('active', (btn.getAttribute('data-cmt-status') || '') === val);
    });
    document.querySelectorAll('[data-cmt-card]').forEach((card) => {
      card.classList.toggle('is-active', (card.getAttribute('data-cmt-card') || '') === val);
    });
  }

  async function loadAdminComments() {
    const tbody = document.getElementById('commentsTableBody');
    if (!tbody) return;

    const search = document.getElementById('commentSearchInput')?.value || '';
    const status = document.getElementById('commentStatusFilter')?.value || '';
    const token = getAdminToken();
    syncCommentFilterActiveUI(status);

    const cacheKey = `comments_${currentCommentsPage}_${search}_${status}`;
    const cached = AdminCache.get(cacheKey);

    if (cached) {
      if (cached.stats) updateCommentStatsUI(cached.stats);
      renderAdminComments(cached.data);
      renderCommentsPagination(cached.pagination);
    } else {
      tbody.innerHTML = renderTableSkeleton(7, 6);
    }

    if (!token) return;

    try {
      let query = `?page=${currentCommentsPage}&limit=25&search=${encodeURIComponent(search)}`;
      if (status) query += `&status=${status}`;

      const res = await fetch('/api/admin/comments' + query, {
        headers: { 'Authorization': 'Bearer ' + token },
        credentials: 'same-origin',
        signal: getPageSignal()
      });

      if (res.status === 401 || res.status === 403) {
        handleAdminAuthExpired();
        return;
      }

      const data = await res.json();
      if (data.success) {
        AdminCache.set(cacheKey, data);
        if (data.stats) updateCommentStatsUI(data.stats);
        renderAdminComments(data.data);
        renderCommentsPagination(data.pagination);
      } else if (!cached) {
        tbody.innerHTML = `<tr><td colspan="7" class="text-center text-error" style="padding:30px;">Lỗi: ${sanitize(data.message)}</td></tr>`;
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      console.error(e);
      if (!cached) {
        tbody.innerHTML = `<tr><td colspan="7" class="text-center text-error" style="padding:30px;">Không thể kết nối đến máy chủ.</td></tr>`;
      }
    }
  }

  function formatAdminComment(rawText) {
    if (!rawText) return '';
    let sanitized = sanitize(rawText);

    // 1. Nhận diện GIF [gif:https://...]
    sanitized = sanitized.replace(/\[gif:(https?:\/\/[^\]\s]+)\]/gi, (match, url) => {
      return `
        <div class="cmt-media-thumb">
          <img src="${url}" loading="lazy" decoding="async" alt="GIF" onclick="window.open('${url}', '_blank')" title="Nhấp để xem ảnh động gốc">
        </div>
      `;
    });

    // 2. Nhận diện Hình ảnh [img:https://...]
    sanitized = sanitized.replace(/\[img:(https?:\/\/[^\]\s]+)\]/gi, (match, url) => {
      const thumbUrl = adminMediaThumb(url, 300, 80);
      return `
        <div class="cmt-media-thumb">
          <img src="${thumbUrl}" loading="lazy" decoding="async" alt="Ảnh" onclick="window.open('${url}', '_blank')" title="Nhấp để xem ảnh gốc">
        </div>
      `;
    });

    sanitized = sanitized.replace(/\n/g, '<br>');
    return sanitized;
  }

  function renderAdminComments(comments) {
    const tbody = document.getElementById('commentsTableBody');
    if (!tbody) return;

    lastCommentsList = Array.isArray(comments) ? comments : [];

    if (!lastCommentsList.length) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7" class="text-center" style="padding:44px 20px; color:var(--text-muted, #6b6560);">
            <i data-lucide="message-square-off" style="width:30px; height:30px; margin-bottom:8px; opacity:0.5;"></i>
            <div style="font-size:13.5px; font-weight:600;">Không tìm thấy bình luận nào phù hợp với bộ lọc.</div>
          </td>
        </tr>
      `;
      renderScopedIcons(tbody);
      syncCommentSelectionUI();
      return;
    }

    tbody.innerHTML = lastCommentsList.map(c => {
      const id = String(c._id);
      const isSelected = selectedCommentIds.has(id);
      const u = c.user || {};
      const userName = u.name || u.displayName || 'Thành viên';
      const userEmail = u.email ? u.email : '';
      const rawAvatar = u.avatarUrl || u.avatar || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=100&auto=format&fit=crop&q=80';
      const avatarThumb = adminMediaThumb(rawAvatar, 96, 80);
      const roleBadge = u.role === 'admin'
        ? '<span class="badge badge-error" style="font-size:9.5px;padding:1px 6px;"><i data-lucide="shield" style="width:10px;height:10px;"></i> ADMIN</span>'
        : (u.role === 'vip' ? '<span class="badge badge-gold" style="font-size:9.5px;padding:1px 6px;"><i data-lucide="crown" style="width:10px;height:10px;"></i> VIP</span>' : '');

      const movieSlug = c.movieSlug || '';
      const movieTitle = movieSlug.replace(/-/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
      const movieLink = `/phim/${encodeURIComponent(movieSlug)}`;

      let statusBadge = '<span class="status-pill active"><span class="dot"></span> Đã duyệt</span>';
      if (c.status === 'pending') {
        statusBadge = '<span class="status-pill pending"><span class="dot"></span> Chờ duyệt</span>';
      } else if (c.status === 'hidden') {
        statusBadge = '<span class="status-pill offline"><span class="dot"></span> Bị ẩn</span>';
      }

      const timeAgo = formatTimeAgo(c.createdAt);
      const fullDate = c.createdAt ? new Date(c.createdAt).toLocaleString('vi-VN') : '';

      return `
        <tr id="comment-row-${id}" data-comment-id="${id}" class="${isSelected ? 'is-selected' : ''}">
          <td style="text-align: center;">
            <input type="checkbox" class="cmt-checkbox cmt-row-cb" ${isSelected ? 'checked' : ''} aria-label="Chọn bình luận" onchange="AdminCore.toggleSelectComment('${id}', this.checked)">
          </td>
          <td>
            <div class="cmt-user-cell">
              <img src="${sanitize(avatarThumb)}" loading="lazy" decoding="async" class="cmt-user-avatar" alt="Avatar" onerror="this.onerror=null; this.src='https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=100&auto=format&fit=crop&q=80';">
              <div class="cmt-user-meta">
                <div class="cmt-user-name">${sanitize(userName)} ${roleBadge}</div>
                ${userEmail ? `<div class="cmt-user-email" title="${sanitize(userEmail)}">${sanitize(userEmail)}</div>` : ''}
              </div>
            </div>
          </td>
          <td>
            <a href="${movieLink}" target="_blank" class="cmt-movie-pill" title="${sanitize(movieTitle || 'Xem phim')}">
              <span>${sanitize(movieTitle || 'Xem phim')}</span>
              <i data-lucide="external-link"></i>
            </a>
          </td>
          <td>
            <div class="cmt-content-block">
              ${c.isSpoiler ? '<span class="badge badge-rose" style="margin-right:6px;font-size:10px;padding:1px 6px;"><i data-lucide="alert-triangle" style="width:10px;height:10px;"></i> Spoiler</span>' : ''}
              ${formatAdminComment(c.content || '')}
            </div>
          </td>
          <td>${statusBadge}</td>
          <td class="cmt-time-cell" title="${sanitize(fullDate)}">${timeAgo}</td>
          <td style="text-align: right;">
            <div class="cmt-row-actions">
              ${c.status !== 'approved' ? `
                <button type="button" class="cmt-act-btn approve" onclick="AdminCore.approveComment('${id}')" title="Phê duyệt bình luận">
                  <i data-lucide="check"></i> <span>Duyệt</span>
                </button>
              ` : `
                <button type="button" class="cmt-act-btn hide" onclick="AdminCore.hideComment('${id}')" title="Ẩn bình luận">
                  <i data-lucide="eye-off"></i> <span>Ẩn</span>
                </button>
              `}
              <button type="button" class="cmt-act-btn delete" onclick="AdminCore.deleteComment('${id}')" title="Xóa vĩnh viễn">
                <i data-lucide="trash-2"></i>
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    renderScopedIcons(tbody);
    syncCommentSelectionUI();
    if (state.isMasked) applyDataMaskingState(tbody);
  }

  function formatTimeAgo(dateStr) {
    if (!dateStr) return '';
    const diff = Date.now() - new Date(dateStr).getTime();
    const sec = Math.floor(diff / 1000);
    if (sec < 60) return 'Vừa xong';
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min} phút trước`;
    const hrs = Math.floor(min / 60);
    if (hrs < 24) return `${hrs} giờ trước`;
    const days = Math.floor(hrs / 24);
    if (days < 30) return `${days} ngày trước`;
    return new Date(dateStr).toLocaleDateString('vi-VN');
  }

  function renderCommentsPagination(pagination) {
    const container = document.getElementById('commentsPagination');
    if (!container || !pagination) return;
    const page = Number(pagination.page || 1);
    const totalPages = Math.max(1, Number(pagination.totalPages || 1));
    const total = Number(pagination.total || lastCommentsList.length || 0);

    if (totalPages <= 1) {
      container.innerHTML = `<span class="cmt-page-meta">Hiển thị ${VN_NUMBER_FMT.format(lastCommentsList.length)} / ${VN_NUMBER_FMT.format(total)} bình luận</span>`;
      return;
    }

    const pages = [];
    const start = Math.max(1, page - 2);
    const end = Math.min(totalPages, page + 2);
    for (let p = start; p <= end; p++) pages.push(p);

    container.innerHTML = `
      <span class="cmt-page-meta">Trang <strong>${page}</strong> / ${totalPages} · ${VN_NUMBER_FMT.format(total)} bình luận</span>
      <div class="cmt-page-controls">
        <button type="button" class="cmt-page-btn" ${page <= 1 ? 'disabled' : ''} onclick="AdminCore.changeCommentPage(${page - 1})">
          <i data-lucide="chevron-left"></i> Trước
        </button>
        ${pages.map(p => `
          <button type="button" class="cmt-page-btn ${p === page ? 'active' : ''}" onclick="AdminCore.changeCommentPage(${p})">${p}</button>
        `).join('')}
        <button type="button" class="cmt-page-btn" ${page >= totalPages ? 'disabled' : ''} onclick="AdminCore.changeCommentPage(${page + 1})">
          Sau <i data-lucide="chevron-right"></i>
        </button>
      </div>
    `;
    renderScopedIcons(container);
  }

  window.AdminCore.loadAdminComments = loadAdminComments;
  window.AdminCore.changeCommentPage = function(p) {
    currentCommentsPage = p;
    loadAdminComments();
  };
  window.AdminCore.setCommentStatusFilter = function(status) {
    const f = document.getElementById('commentStatusFilter');
    if (f) f.value = status || '';
    selectedCommentIds.clear();
    syncCommentFilterActiveUI(status || '');
    currentCommentsPage = 1;
    loadAdminComments();
  };
  window.AdminCore.resetCommentFilters = function() {
    const s = document.getElementById('commentSearchInput');
    const f = document.getElementById('commentStatusFilter');
    if (s) s.value = '';
    if (f) f.value = '';
    selectedCommentIds.clear();
    syncCommentFilterActiveUI('');
    currentCommentsPage = 1;
    loadAdminComments();
  };
  window.AdminCore.toggleSelectAllComments = function(checked) {
    (lastCommentsList || []).forEach(c => {
      const id = String(c._id);
      if (checked) selectedCommentIds.add(id);
      else selectedCommentIds.delete(id);
    });
    syncCommentSelectionUI();
  };
  window.AdminCore.toggleSelectComment = function(id, checked) {
    if (checked) selectedCommentIds.add(String(id));
    else selectedCommentIds.delete(String(id));
    syncCommentSelectionUI();
  };
  window.AdminCore.clearCommentSelection = function() {
    selectedCommentIds.clear();
    syncCommentSelectionUI();
  };
  window.AdminCore.bulkUpdateSelectedComments = async function(targetStatus) {
    const ids = Array.from(selectedCommentIds);
    if (!ids.length) return;
    const token = getAdminToken();
    const label = targetStatus === 'approved' ? 'phê duyệt' : 'ẩn';
    try {
      const results = await Promise.allSettled(ids.map(id =>
        fetch(`/api/admin/comments/${id}/status`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
          credentials: 'same-origin',
          body: JSON.stringify({ status: targetStatus })
        }).then(r => r.json())
      ));
      const okCount = results.filter(r => r.status === 'fulfilled' && r.value && r.value.success).length;
      selectedCommentIds.clear();
      AdminCache.clear('comments_');
      showToast(`Đã ${label} ${okCount}/${ids.length} bình luận đã chọn!`, okCount > 0 ? 'success' : 'error');
      loadAdminComments();
    } catch (e) {
      showToast('Lỗi cập nhật hàng loạt bình luận', 'error');
    }
  };
  window.AdminCore.bulkDeleteSelectedComments = async function() {
    const ids = Array.from(selectedCommentIds);
    if (!ids.length) return;
    const ok = await showConfirmDialog({
      title: `Xóa ${ids.length} bình luận đã chọn?`,
      message: `Hành động này sẽ xóa vĩnh viễn ${ids.length} bình luận khỏi cơ sở dữ liệu và không thể khôi phục.`,
      confirmText: `Xóa ${ids.length} bình luận`,
      cancelText: 'Hủy',
      danger: true
    });
    if (!ok) return;
    const token = getAdminToken();
    try {
      const results = await Promise.allSettled(ids.map(id =>
        fetch(`/api/admin/comments/${id}`, {
          method: 'DELETE',
          headers: { 'Authorization': 'Bearer ' + token },
          credentials: 'same-origin'
        }).then(r => r.json())
      ));
      const okCount = results.filter(r => r.status === 'fulfilled' && r.value && r.value.success).length;
      selectedCommentIds.clear();
      AdminCache.clear('comments_');
      showToast(`Đã xóa vĩnh viễn ${okCount}/${ids.length} bình luận!`, okCount > 0 ? 'success' : 'error');
      loadAdminComments();
    } catch (e) {
      showToast('Lỗi xóa hàng loạt bình luận', 'error');
    }
  };
  window.AdminCore.approveComment = async function(id) {
    const token = getAdminToken();
    try {
      const res = await fetch(`/api/admin/comments/${id}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
        credentials: 'same-origin',
        body: JSON.stringify({ status: 'approved' })
      });
      const data = await res.json();
      if (data.success) {
        showToast('Đã phê duyệt bình luận!', 'success');
        AdminCache.clear('comments_');
        loadAdminComments();
      } else {
        showToast(data.message || 'Lỗi duyệt bình luận', 'error');
      }
    } catch (e) {
      showToast('Lỗi kết nối máy chủ', 'error');
    }
  };
  window.AdminCore.hideComment = async function(id) {
    const token = getAdminToken();
    try {
      const res = await fetch(`/api/admin/comments/${id}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
        credentials: 'same-origin',
        body: JSON.stringify({ status: 'hidden' })
      });
      const data = await res.json();
      if (data.success) {
        showToast('Đã ẩn bình luận!', 'info');
        AdminCache.clear('comments_');
        loadAdminComments();
      } else {
        showToast(data.message || 'Lỗi ẩn bình luận', 'error');
      }
    } catch (e) {
      showToast('Lỗi kết nối máy chủ', 'error');
    }
  };
  window.AdminCore.deleteComment = async function(id) {
    const ok = await showConfirmDialog({
      title: 'Xóa bình luận',
      message: 'Bạn có chắc chắn muốn xóa vĩnh viễn bình luận này khỏi hệ thống?',
      confirmText: 'Xóa vĩnh viễn',
      cancelText: 'Hủy',
      danger: true
    });
    if (!ok) return;
    const token = getAdminToken();
    try {
      const res = await fetch(`/api/admin/comments/${id}`, {
        method: 'DELETE',
        headers: { 'Authorization': 'Bearer ' + token },
        credentials: 'same-origin'
      });
      const data = await res.json();
      if (data.success) {
        showToast('Đã xóa bình luận thành công!', 'success');
        AdminCache.clear('comments_');
        loadAdminComments();
      } else {
        showToast(data.message || 'Lỗi xóa bình luận', 'error');
      }
    } catch (e) {
      showToast('Lỗi kết nối máy chủ', 'error');
    }
  };
  window.AdminCore.approveAllPendingComments = async function() {
    const ok = await showConfirmDialog({
      title: 'Duyệt hàng loạt bình luận',
      message: 'Bạn có chắc chắn muốn duyệt tất cả bình luận đang chờ?',
      confirmText: 'Duyệt tất cả',
      cancelText: 'Hủy'
    });
    if (!ok) return;
    const token = getAdminToken();
    try {
      const res = await fetch('/api/admin/comments/approve-all', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + token },
        credentials: 'same-origin'
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message || 'Đã duyệt toàn bộ bình luận!', 'success');
        AdminCache.clear('comments_');
        loadAdminComments();
      } else {
        showToast(data.message || 'Lỗi duyệt hàng loạt', 'error');
      }
    } catch (e) {
      showToast('Lỗi kết nối máy chủ', 'error');
    }
  };

  // ─── 14. SUBSCRIPTIONS, VIP PLANS & REVENUE LEDGER ENGINE ───
  let cachedTransactions = [];
  let cachedActiveVipSubs = [];
  let currentTxStatusFilter = 'all';
  let currentTxSearch = '';
  let currentTxPage = 1;
  let txPageSize = 10;
  let txSearchTimer = null;
  let currentVipSubSearch = '';
  let vipSubSearchTimer = null;
  let currentSubTab = 'ledger';

  function normalizeTxStatus(status) {
    const s = String(status || '').toLowerCase();
    if (s === 'confirmed' || s === 'success' || s === 'completed') return 'confirmed';
    if (s === 'pending') return 'pending';
    return 'rejected';
  }

  function applySavedTierOverrides() {
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem('aphim_admin_vip_tiers_v1') || '{}') || {};
    } catch (_) {
      saved = {};
    }
    Object.keys(saved).forEach(tierId => {
      const cfg = saved[tierId];
      const card = document.querySelector(`.sub-tier-card[data-tier-id="${tierId}"]`);
      if (!card || !cfg) return;
      const nameEl = card.querySelector('[data-tier-name]');
      const priceEl = card.querySelector('[data-tier-price]');
      const periodEl = card.querySelector('[data-tier-period]');
      const bonusEl = card.querySelector('[data-tier-bonus]');
      if (nameEl && cfg.name) nameEl.textContent = cfg.name;
      if (priceEl && cfg.price) priceEl.textContent = formatMoney(cfg.price);
      if (periodEl && cfg.days) periodEl.textContent = `/ ${cfg.days} ngày`;
      if (bonusEl && cfg.bonus !== undefined) bonusEl.textContent = `+${VN_NUMBER_FMT.format(Number(cfg.bonus) || 0)} Xu`;
      const btn = card.querySelector('.sub-tier-btn');
      if (btn && cfg.name && cfg.price && cfg.days) {
        const safeName = String(cfg.name).replace(/'/g, "\\'");
        btn.setAttribute('onclick', `AdminCore.editVipPack('${tierId}', '${safeName}', ${Number(cfg.price)}, ${Number(cfg.days)}, ${Number(cfg.bonus) || 0})`);
      }
    });
  }

  function openSubPackModal(kind, id, name, price, days, bonus) {
    const modal = document.getElementById('modalSubPackEditor');
    if (!modal) {
      showToast('Chưa tìm thấy hộp thoại cấu hình gói.', 'warning');
      return;
    }
    const isCoin = kind === 'coin';
    const titleEl = document.getElementById('subPackModalTitle');
    const descEl = document.getElementById('subPackModalDesc');
    if (titleEl) titleEl.textContent = isCoin ? 'Thêm / Sửa Gói Nạp Xu' : (id ? `Cấu Hình ${name}` : 'Thêm Gói VIP Mới');
    if (descEl) descEl.textContent = isCoin ? 'Thiết lập mức nạp Xu nhanh & tỷ giá quy đổi' : 'Cập nhật tên gói, đơn giá VNĐ, thời hạn và quà tặng Xu';

    const setVal = (elId, val) => { const el = document.getElementById(elId); if (el) el.value = val; };
    setVal('subPackIdInput', id || '');
    setVal('subPackKindInput', kind || 'vip');
    setVal('subPackNameInput', name || '');
    setVal('subPackPriceInput', price || 49000);
    setVal('subPackDaysInput', days || 30);
    setVal('subPackBonusInput', bonus !== undefined ? bonus : 100);

    modal.style.setProperty('display', 'flex', 'important');
    renderScopedIcons(modal);
  }

  function closeSubPackModal() {
    const modal = document.getElementById('modalSubPackEditor');
    if (modal) modal.style.setProperty('display', 'none', 'important');
  }

  function saveSubPackConfig(e) {
    if (e && e.preventDefault) e.preventDefault();
    const id = (document.getElementById('subPackIdInput')?.value || '').trim();
    const kind = document.getElementById('subPackKindInput')?.value || 'vip';
    const name = (document.getElementById('subPackNameInput')?.value || '').trim();
    const price = parseInt(document.getElementById('subPackPriceInput')?.value, 10) || 0;
    const days = parseInt(document.getElementById('subPackDaysInput')?.value, 10) || 30;
    const bonus = parseInt(document.getElementById('subPackBonusInput')?.value, 10) || 0;

    if (!name || price < 1000) {
      showToast('Vui lòng nhập tên gói và mức giá hợp lệ.', 'warning');
      return false;
    }

    if (id && kind === 'vip') {
      try {
        const saved = JSON.parse(localStorage.getItem('aphim_admin_vip_tiers_v1') || '{}') || {};
        saved[id] = { name, price, days, bonus };
        localStorage.setItem('aphim_admin_vip_tiers_v1', JSON.stringify(saved));
      } catch (_) {}
      applySavedTierOverrides();
      showToast(`Đã cập nhật cấu hình gói "${name}" (${formatMoney(price)} / ${days} ngày)!`, 'success');
    } else {
      showToast(`Đã ghi nhận cấu hình ${kind === 'coin' ? 'Gói Nạp Xu' : 'Gói VIP'} "${name}" (${formatMoney(price)}).`, 'success');
    }

    closeSubPackModal();
    return false;
  }

  function switchSubscriptionsTab(tabKey, btn) {
    const target = tabKey === 'active-vips' ? 'active-vips' : 'ledger';
    currentSubTab = target;

    document.querySelectorAll('.sub-tab-btn').forEach(b => {
      const isMatch = b.getAttribute('data-sub-tab') === target;
      b.classList.toggle('active', isMatch);
      b.setAttribute('aria-selected', isMatch ? 'true' : 'false');
    });
    if (btn) {
      btn.classList.add('active');
      btn.setAttribute('aria-selected', 'true');
    }

    const pLedger = document.getElementById('subPaneLedger');
    const pVips = document.getElementById('subPaneActiveVips');
    if (pLedger) pLedger.classList.toggle('active', target === 'ledger');
    if (pVips) pVips.classList.toggle('active', target === 'active-vips');

    document.querySelectorAll('[data-tx-kpi]').forEach(c => {
      if (target === 'active-vips') {
        c.classList.toggle('is-active', c.getAttribute('data-tx-kpi') === 'vips');
      } else {
        c.classList.toggle('is-active', c.getAttribute('data-tx-kpi') === currentTxStatusFilter);
      }
    });

    const activeEl = target === 'active-vips' ? pVips : pLedger;
    if (activeEl) renderScopedIcons(activeEl);
  }

  function updateSubscriptionKpis(txs, subs) {
    const list = Array.isArray(txs) ? txs : [];
    const subList = Array.isArray(subs) ? subs : [];

    let totalRevenue = 0;
    let confirmedCount = 0;
    let pendingCount = 0;
    let pendingAmount = 0;
    let rejectedCount = 0;
    let totalXu = 0;

    list.forEach(t => {
      const st = normalizeTxStatus(t.status);
      const vnd = Number(t.amount_vnd) || 0;
      const xu = Number(t.xu_amount !== undefined ? t.xu_amount : t.amount_xu) || 0;
      if (st === 'confirmed') {
        confirmedCount++;
        totalRevenue += vnd;
        if (xu > 0) totalXu += xu;
      } else if (st === 'pending') {
        pendingCount++;
        pendingAmount += vnd;
      } else {
        rejectedCount++;
      }
    });

    const nowMs = Date.now();
    let activeVipCount = 0;
    let count1m = 0;
    let count3m = 0;
    let count12m = 0;

    subList.forEach(s => {
      const expMs = s.expires_at ? new Date(s.expires_at).getTime() : 0;
      const startMs = s.started_at ? new Date(s.started_at).getTime() : 0;
      const isActive = String(s.status || '').toLowerCase() === 'active' && (!expMs || expMs > nowMs);
      if (!isActive) return;
      activeVipCount++;
      const durationDays = (expMs && startMs) ? Math.round((expMs - startMs) / 86400000) : 30;
      const planCode = String(s.plan || '').toUpperCase();
      if (planCode.includes('YEAR') || planCode.includes('FAMILY') || durationDays >= 180) {
        count12m++;
      } else if (durationDays >= 60) {
        count3m++;
      } else {
        count1m++;
      }
    });

    const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    setTxt('subKpiRevenue', formatMoney(totalRevenue));
    setTxt('subKpiRevenueHint', `${VN_NUMBER_FMT.format(confirmedCount)} giao dịch thành công`);
    setTxt('subKpiPending', VN_NUMBER_FMT.format(pendingCount));
    setTxt('subKpiPendingHint', pendingCount > 0 ? `Chờ duyệt ${formatMoney(pendingAmount)}` : 'Không có đơn tồn đọng');
    setTxt('subKpiActiveVip', VN_NUMBER_FMT.format(activeVipCount));
    setTxt('subKpiActiveVipHint', `${VN_NUMBER_FMT.format(subList.length)} lượt đăng ký gần nhất`);
    setTxt('subKpiTotalXu', `${VN_NUMBER_FMT.format(totalXu)} Xu`);

    setTxt('txCountAll', VN_NUMBER_FMT.format(list.length));
    setTxt('txCountPending', VN_NUMBER_FMT.format(pendingCount));
    setTxt('txCountConfirmed', VN_NUMBER_FMT.format(confirmedCount));
    setTxt('txCountRejected', VN_NUMBER_FMT.format(rejectedCount));
    setTxt('subTabBadgeLedger', VN_NUMBER_FMT.format(list.length));
    setTxt('subTabBadgeVips', VN_NUMBER_FMT.format(activeVipCount));

    setTxt('subTierCount1m', `${VN_NUMBER_FMT.format(count1m)} hội viên`);
    setTxt('subTierCount3m', `${VN_NUMBER_FMT.format(count3m)} hội viên`);
    setTxt('subTierCount12m', `${VN_NUMBER_FMT.format(count12m)} hội viên`);

    const pill = document.getElementById('subPendingAlertPill');
    if (pill) {
      if (pendingCount > 0) {
        pill.classList.add('has-pending');
        pill.innerHTML = `<span class="sub-status-dot"></span> Có ${pendingCount} đơn chờ đối soát`;
      } else {
        pill.classList.remove('has-pending');
        pill.innerHTML = `<span class="sub-status-dot"></span> Sổ cái đã đối soát đầy đủ`;
      }
    }
  }

  function filterTransactionsByStatus(status, btn) {
    currentTxStatusFilter = status || 'all';
    currentTxPage = 1;
    if (currentSubTab !== 'ledger') {
      switchSubscriptionsTab('ledger');
    }
    document.querySelectorAll('[data-tx-status]').forEach(b => {
      b.classList.toggle('active', b.getAttribute('data-tx-status') === currentTxStatusFilter);
    });
    if (btn) btn.classList.add('active');
    document.querySelectorAll('[data-tx-kpi]').forEach(c => {
      c.classList.toggle('is-active', c.getAttribute('data-tx-kpi') === currentTxStatusFilter);
    });
    renderAdminTransactions();
  }

  function searchTransactions(query) {
    clearTimeout(txSearchTimer);
    txSearchTimer = setTimeout(() => {
      currentTxSearch = (query || '').toLowerCase().trim();
      currentTxPage = 1;
      renderAdminTransactions();
    }, 160);
  }

  function changeTxPage(page) {
    currentTxPage = Math.max(1, page);
    renderAdminTransactions();
  }

  function changeTxPageSize(size) {
    txPageSize = parseInt(size, 10) || 10;
    currentTxPage = 1;
    renderAdminTransactions();
  }

  function renderTxPagination(total, totalPages, startIdx, endIdx) {
    const bar = document.getElementById('txPaginationBar');
    const infoEl = document.getElementById('txPaginationInfo');
    const ctrlEl = document.getElementById('txPaginationControls');
    if (!ctrlEl) return;

    if (bar) bar.style.display = total > 0 ? 'flex' : 'none';
    if (infoEl) {
      infoEl.innerHTML = total === 0
        ? '<span>0 giao dịch</span>'
        : `<span>Hiển thị <strong>${startIdx + 1} - ${endIdx}</strong> / <strong>${VN_NUMBER_FMT.format(total)}</strong> giao dịch</span><span class="pagination-badge-pill">Trang <b>${currentTxPage}</b> / <b>${totalPages}</b></span>`;
    }

    if (totalPages <= 1) {
      ctrlEl.innerHTML = `<button type="button" class="btn btn-xs btn-primary" disabled style="min-width:28px;padding:4px 8px;font-weight:800;">1</button>`;
      return;
    }

    const pages = [];
    if (totalPages <= 7) {
      for (let i = 1; i <= totalPages; i++) pages.push(i);
    } else {
      pages.push(1);
      if (currentTxPage > 3) pages.push('...');
      for (let i = Math.max(2, currentTxPage - 1); i <= Math.min(totalPages - 1, currentTxPage + 1); i++) {
        if (!pages.includes(i)) pages.push(i);
      }
      if (currentTxPage < totalPages - 2) pages.push('...');
      if (!pages.includes(totalPages)) pages.push(totalPages);
    }

    ctrlEl.innerHTML = `
      <button type="button" class="btn btn-xs btn-outline" ${currentTxPage <= 1 ? 'disabled' : ''} onclick="AdminCore.changeTxPage(${currentTxPage - 1})">Trước</button>
      ${pages.map(p => p === '...'
        ? `<span style="padding:0 4px;color:var(--text-dim);">…</span>`
        : `<button type="button" class="btn btn-xs ${p === currentTxPage ? 'btn-primary' : 'btn-outline'}" style="min-width:28px;padding:4px 8px;font-weight:${p === currentTxPage ? '800' : '600'};" onclick="AdminCore.changeTxPage(${p})">${p}</button>`
      ).join('')}
      <button type="button" class="btn btn-xs btn-outline" ${currentTxPage >= totalPages ? 'disabled' : ''} onclick="AdminCore.changeTxPage(${currentTxPage + 1})">Sau</button>
    `;
  }

  function renderAdminTransactions(txsOverride) {
    const tbody = document.getElementById('transactionsTableBody');
    if (!tbody) return;
    if (Array.isArray(txsOverride)) cachedTransactions = txsOverride;

    let list = cachedTransactions || [];
    if (currentTxStatusFilter !== 'all') {
      list = list.filter(t => normalizeTxStatus(t.status) === currentTxStatusFilter);
    }
    if (currentTxSearch) {
      list = list.filter(t => {
        const p = t.profiles || {};
        const code = String(t.tx_code || t.id || '').toLowerCase();
        return code.includes(currentTxSearch) ||
          String(p.name || '').toLowerCase().includes(currentTxSearch) ||
          String(p.email || '').toLowerCase().includes(currentTxSearch) ||
          String(t.plan_code || '').toLowerCase().includes(currentTxSearch) ||
          String(t.transfer_content || '').toLowerCase().includes(currentTxSearch) ||
          String(t.note || '').toLowerCase().includes(currentTxSearch);
      });
    }

    const total = list.length;
    const totalPages = Math.max(1, Math.ceil(total / txPageSize));
    if (currentTxPage > totalPages) currentTxPage = totalPages;
    const startIdx = (currentTxPage - 1) * txPageSize;
    const endIdx = Math.min(startIdx + txPageSize, total);
    const paged = list.slice(startIdx, endIdx);

    renderTxPagination(total, totalPages, startIdx, endIdx);

    if (!paged.length) {
      tbody.innerHTML = `<tr><td colspan="7" class="sub-empty-cell">Không có giao dịch nào khớp với bộ lọc hiện tại.</td></tr>`;
      return;
    }

    tbody.innerHTML = paged.map(t => {
      const profile = t.profiles || {};
      const userName = profile.name || 'Thành viên';
      const userEmail = profile.email || '';
      const txId = String(t.id || '');
      const txCode = t.tx_code || (txId ? txId.slice(0, 8).toUpperCase() : 'TX');
      const vndVal = Number(t.amount_vnd) || 0;
      const xuVal = Number(t.xu_amount !== undefined ? t.xu_amount : t.amount_xu) || 0;

      let typeBadge = '<span class="badge badge-amber" style="font-size:10.5px;">Nạp Xu</span>';
      if (t.type === 'vip_purchase' || t.type === 'vip_subscription' || t.type === 'vip' || (t.plan_code && String(t.plan_code).trim())) {
        const planLabel = t.plan_code ? `VIP • ${sanitize(t.plan_code)}` : 'Gói VIP';
        typeBadge = `<span class="badge badge-pink" style="font-size:10.5px;">${planLabel}</span>`;
      } else if (t.type === 'admin_adjust') {
        typeBadge = '<span class="badge badge-cyan" style="font-size:10.5px;">Admin Điều Chỉnh</span>';
      } else if (t.type === 'deposit') {
        typeBadge = '<span class="badge badge-cyan" style="font-size:10.5px;">Nạp Tiền</span>';
      }

      const normStatus = normalizeTxStatus(t.status);
      let statusPill = '<span class="status-pill active"><span class="dot"></span> Thành công</span>';
      if (normStatus === 'pending') {
        statusPill = '<span class="status-pill pending"><span class="dot"></span> Chờ duyệt</span>';
      } else if (normStatus === 'rejected') {
        statusPill = '<span class="status-pill blocked"><span class="dot"></span> Từ chối</span>';
      }

      const detailLine = t.transfer_content || t.note || (t.payment_gateway || 'Chuyển khoản ngân hàng / MoMo');
      const d = t.created_at ? new Date(t.created_at) : null;
      const timeCompact = d
        ? `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')} ${d.getDate().toString().padStart(2, '0')}/${(d.getMonth() + 1).toString().padStart(2, '0')}`
        : '—';
      const relTime = formatTimeAgo(t.created_at);

      const amountHtml = `
        ${vndVal > 0 ? `<div class="sub-amount-vnd">+${formatMoney(vndVal)}</div>` : ''}
        ${xuVal !== 0 ? `<div class="sub-amount-xu">${xuVal > 0 ? '+' : ''}${VN_NUMBER_FMT.format(xuVal)} Xu</div>` : ''}
        ${vndVal === 0 && xuVal === 0 ? `<div class="text-dim" style="font-size:12px;">0đ</div>` : ''}
      `;

      return `
        <tr style="${normStatus === 'pending' ? 'background: rgba(245, 158, 11, 0.045);' : ''}">
          <td><span class="sub-tx-code">#${sanitize(txCode)}</span></td>
          <td>
            <div class="user-cell-name" style="font-size:13px;cursor:pointer;" onclick="${t.user_id ? `AdminCore.inspectUser('${sanitize(t.user_id)}')` : ''}" title="Nhấp để mở hồ sơ thành viên">${sanitize(userName)}</div>
            ${userEmail ? `<div class="user-cell-email masked-data" data-full="${sanitize(userEmail)}" style="font-size:11px;">${sanitize(userEmail)}</div>` : ''}
          </td>
          <td>
            <div>${typeBadge}</div>
            <div class="sub-tx-note" title="${sanitize(detailLine)}">${sanitize(detailLine)}</div>
          </td>
          <td class="num-col">${amountHtml}</td>
          <td>${statusPill}</td>
          <td class="num-col" style="white-space:nowrap;">
            <div style="font-weight:700;font-size:11.5px;color:var(--text-primary);">${timeCompact}</div>
            <div style="font-size:10.5px;color:var(--text-muted);">${relTime}</div>
          </td>
          <td style="text-align:right;white-space:nowrap;">
            <div class="sub-action-group">
              ${normStatus === 'pending' ? `
                <button type="button" class="btn btn-xs btn-outline sub-btn-approve" onclick="AdminCore.confirmTransaction('${sanitize(txId)}', '${sanitize(txCode)}')" title="Xác nhận & kích hoạt ngay">
                  <i data-lucide="check"></i> Duyệt
                </button>
                <button type="button" class="btn btn-xs btn-outline sub-btn-reject" onclick="AdminCore.rejectTransaction('${sanitize(txId)}', '${sanitize(txCode)}')" title="Từ chối đơn này">
                  <i data-lucide="x"></i>
                </button>
                <button type="button" class="btn btn-xs btn-outline" style="padding:4px 6px;" onclick="AdminCore.viewInvoice('${sanitize(txId || txCode)}')" title="Xem biên lai chi tiết">
                  <i data-lucide="receipt"></i>
                </button>
              ` : `
                <button type="button" class="btn btn-xs btn-outline" style="padding:4px 8px;" onclick="AdminCore.viewInvoice('${sanitize(txId || txCode)}')" title="Xem biên lai chi tiết">
                  <i data-lucide="receipt"></i> Xem
                </button>
              `}
            </div>
          </td>
        </tr>
      `;
    }).join('');

    renderScopedIcons(tbody);
    if (state.isMasked) applyDataMaskingState(tbody);
  }

  function searchActiveVips(query) {
    clearTimeout(vipSubSearchTimer);
    vipSubSearchTimer = setTimeout(() => {
      currentVipSubSearch = (query || '').toLowerCase().trim();
      renderActiveVipSubscriptions();
    }, 160);
  }

  function renderActiveVipSubscriptions() {
    const tbody = document.getElementById('activeVipsTableBody');
    if (!tbody) return;

    let list = cachedActiveVipSubs || [];
    if (currentVipSubSearch) {
      list = list.filter(s => {
        const p = s.profiles || {};
        return String(p.name || '').toLowerCase().includes(currentVipSubSearch) ||
          String(p.email || '').toLowerCase().includes(currentVipSubSearch) ||
          String(s.plan || '').toLowerCase().includes(currentVipSubSearch) ||
          String(s.payment_ref || '').toLowerCase().includes(currentVipSubSearch);
      });
    }

    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="sub-empty-cell">Chưa có bản ghi hội viên VIP nào khớp bộ lọc.</td></tr>`;
      return;
    }

    const nowMs = Date.now();
    tbody.innerHTML = list.map(s => {
      const p = s.profiles || {};
      const expMs = s.expires_at ? new Date(s.expires_at).getTime() : 0;
      const isActive = String(s.status || '').toLowerCase() === 'active' && (!expMs || expMs > nowMs);
      const daysLeft = expMs ? Math.ceil((expMs - nowMs) / 86400000) : 0;
      const startStr = s.started_at ? new Date(s.started_at).toLocaleDateString('vi-VN') : '—';
      const expStr = s.expires_at ? new Date(s.expires_at).toLocaleDateString('vi-VN') : '—';

      const statusBadge = isActive
        ? `<span class="status-pill active"><span class="dot"></span> Đang hoạt động</span>`
        : `<span class="status-pill blocked"><span class="dot"></span> Hết hạn / Hủy</span>`;

      const remainHint = isActive && expMs
        ? `<div style="font-size:11px;color:#059669;font-weight:700;margin-top:2px;">Còn ${daysLeft} ngày</div>`
        : `<div style="font-size:11px;color:var(--text-muted);margin-top:2px;">Đã kết thúc</div>`;

      return `
        <tr>
          <td>
            <div class="user-cell-name" style="font-size:13px;">${sanitize(p.name || 'Hội viên VIP')}</div>
            ${p.email ? `<div class="user-cell-email masked-data" data-full="${sanitize(p.email)}" style="font-size:11px;">${sanitize(p.email)}</div>` : ''}
          </td>
          <td><span class="badge badge-gold" style="font-size:11px;"><i data-lucide="crown" style="width:11px;height:11px;"></i> ${sanitize(s.plan || 'PREMIUM')}</span></td>
          <td>${statusBadge}</td>
          <td style="font-size:12px;font-weight:600;color:var(--text-secondary);font-variant-numeric:tabular-nums;">${startStr}</td>
          <td>
            <div style="font-size:12px;font-weight:700;color:var(--text-primary);font-variant-numeric:tabular-nums;">${expStr}</div>
            ${remainHint}
          </td>
          <td style="text-align:right;">
            <div style="display:inline-flex;align-items:center;gap:8px;justify-content:flex-end;">
              ${s.payment_ref ? `<code style="font-size:11px;background:#f5f0e6;color:#57534e;padding:2px 6px;border-radius:5px;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${sanitize(s.payment_ref)}</code>` : ''}
              ${s.user_id ? `<button type="button" class="btn btn-xs btn-outline" onclick="AdminCore.inspectUser('${sanitize(s.user_id)}')"><i data-lucide="eye"></i> Hồ sơ</button>` : ''}
            </div>
          </td>
        </tr>
      `;
    }).join('');
    renderScopedIcons(tbody);
    if (state.isMasked) applyDataMaskingState(tbody);
  }

  function openTransactionInvoiceDrawer(idOrCode) {
    const key = String(idOrCode || '');
    const tx = (cachedTransactions || []).find(t =>
      String(t.id) === key ||
      String(t.tx_code || '') === key ||
      (t.id && t.id.slice(0, 8).toUpperCase() === key.toUpperCase())
    );
    if (!tx) {
      showToast(`Không tìm thấy thông tin chi tiết giao dịch #${key}`, 'warning');
      return;
    }

    const p = tx.profiles || {};
    const txId = String(tx.id || '');
    const txCode = tx.tx_code || (txId ? txId.slice(0, 8).toUpperCase() : 'TX');
    const normStatus = normalizeTxStatus(tx.status);
    const vndVal = Number(tx.amount_vnd) || 0;
    const xuVal = Number(tx.xu_amount !== undefined ? tx.xu_amount : tx.amount_xu) || 0;
    const createdStr = tx.created_at ? new Date(tx.created_at).toLocaleString('vi-VN') : '—';
    const confirmedStr = tx.confirmed_at ? new Date(tx.confirmed_at).toLocaleString('vi-VN') : 'Chưa xác nhận';

    const statusBadge = normStatus === 'confirmed'
      ? '<span class="badge badge-emerald">ĐÃ XÁC NHẬN</span>'
      : (normStatus === 'pending'
        ? '<span class="badge badge-amber">CHỜ ĐỐI SOÁT</span>'
        : '<span class="badge badge-rose">ĐÃ TỪ CHỐI</span>');

    const bodyHtml = `
      <div style="display:flex;flex-direction:column;gap:14px;">
        <div style="padding:14px 16px;border-radius:12px;background:#faf7f2;border:1px solid #e7e0d3;display:flex;align-items:center;justify-content:space-between;gap:10px;">
          <div>
            <div style="font-size:11px;font-weight:700;color:#78716c;text-transform:uppercase;">MÃ GIAO DỊCH</div>
            <div style="font-size:18px;font-weight:800;color:#0369a1;font-family:monospace;margin-top:2px;">#${sanitize(txCode)}</div>
          </div>
          ${statusBadge}
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
          <div style="padding:12px 14px;border-radius:11px;background:#ffffff;border:1px solid #e7e0d3;">
            <div style="font-size:11px;font-weight:700;color:#78716c;text-transform:uppercase;">SỐ TIỀN VNĐ</div>
            <div style="font-size:18px;font-weight:800;color:#059669;margin-top:4px;font-variant-numeric:tabular-nums;">${formatMoney(vndVal)}</div>
          </div>
          <div style="padding:12px 14px;border-radius:11px;background:#ffffff;border:1px solid #e7e0d3;">
            <div style="font-size:11px;font-weight:700;color:#78716c;text-transform:uppercase;">SỐ XU QUY ĐỔI</div>
            <div style="font-size:18px;font-weight:800;color:#b45309;margin-top:4px;font-variant-numeric:tabular-nums;">${xuVal > 0 ? '+' : ''}${VN_NUMBER_FMT.format(xuVal)} Xu</div>
          </div>
        </div>

        <div style="padding:14px 16px;border-radius:12px;background:#ffffff;border:1px solid #e7e0d3;display:flex;flex-direction:column;gap:10px;font-size:13px;">
          <div style="display:flex;justify-content:space-between;gap:10px;">
            <span style="color:#78716c;">Khách hàng</span>
            <strong style="color:#1c1917;text-align:right;">${sanitize(p.name || 'Thành viên')}</strong>
          </div>
          ${p.email ? `<div style="display:flex;justify-content:space-between;gap:10px;"><span style="color:#78716c;">Email</span><span style="color:#44403c;">${sanitize(p.email)}</span></div>` : ''}
          <div style="display:flex;justify-content:space-between;gap:10px;">
            <span style="color:#78716c;">Loại / Mã gói</span>
            <strong style="color:#92400e;">${sanitize(tx.type || 'N/A')}${tx.plan_code ? ' • ' + sanitize(tx.plan_code) : ''}</strong>
          </div>
          <div style="display:flex;justify-content:space-between;gap:10px;">
            <span style="color:#78716c;">Thời gian tạo</span>
            <span style="color:#1c1917;font-variant-numeric:tabular-nums;">${createdStr}</span>
          </div>
          <div style="display:flex;justify-content:space-between;gap:10px;">
            <span style="color:#78716c;">Thời điểm đối soát</span>
            <span style="color:#1c1917;font-variant-numeric:tabular-nums;">${confirmedStr}</span>
          </div>
        </div>

        <div style="padding:14px 16px;border-radius:12px;background:#faf7f2;border:1px solid #e7e0d3;">
          <div style="font-size:11px;font-weight:700;color:#78716c;text-transform:uppercase;margin-bottom:6px;">NỘI DUNG CHUYỂN KHOẢN &amp; GHI CHÚ</div>
          <div style="font-size:12.5px;color:#1c1917;line-height:1.5;word-break:break-word;">${sanitize(tx.transfer_content || 'Không có nội dung chuyển khoản')}</div>
          ${tx.note ? `<div style="font-size:12px;color:#57534e;margin-top:6px;padding-top:6px;border-top:1px dashed #dcd3c4;">Ghi chú Admin: ${sanitize(tx.note)}</div>` : ''}
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
          ${tx.user_id ? `<button type="button" class="btn btn-outline btn-sm" onclick="AdminCore.inspectUser('${sanitize(tx.user_id)}')"><i data-lucide="user"></i> Mở Hồ Sơ Khách</button>` : ''}
          ${normStatus === 'pending' ? `
            <button type="button" class="btn btn-primary btn-sm" onclick="AdminCore.confirmTransaction('${sanitize(txId)}', '${sanitize(txCode)}')"><i data-lucide="check"></i> Duyệt Giao Dịch</button>
            <button type="button" class="btn btn-outline btn-sm" style="border-color:#fecaca;color:#be123c;background:#fef2f2;" onclick="AdminCore.rejectTransaction('${sanitize(txId)}', '${sanitize(txCode)}')"><i data-lucide="x"></i> Từ Chối</button>
          ` : ''}
        </div>
      </div>
    `;

    openDrawer(`Biên Lai Giao Dịch #${txCode}`, bodyHtml);
  }

  async function confirmTransaction(txId, displayCode) {
    if (!txId) return;
    const ok = await showConfirmDialog({
      title: 'Xác nhận thanh toán',
      message: `Xác nhận đã nhận tiền cho giao dịch #${displayCode || txId}? Hệ thống sẽ tự động kích hoạt VIP hoặc cộng Xu cho khách hàng ngay lập tức.`,
      confirmText: 'Duyệt & Kích hoạt',
      cancelText: 'Hủy'
    });
    if (!ok) return;

    const token = getAdminToken();
    try {
      const res = await fetch(`/api/transactions/${encodeURIComponent(txId)}/confirm`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': 'Bearer ' + token } : {})
        },
        credentials: 'same-origin',
        body: JSON.stringify({ note: 'Đã đối soát và duyệt trên trang Gói VIP & Doanh Thu' })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast(data.message || `Đã duyệt giao dịch #${displayCode}!`, 'success');
        closeDrawer();
        AdminCache.clear('transactions_list');
        loadAdminTransactions(true);
      } else {
        showToast(data.message || 'Không thể xác nhận giao dịch.', 'error');
      }
    } catch (e) {
      showToast('Lỗi kết nối máy chủ khi duyệt giao dịch.', 'error');
    }
  }

  async function rejectTransaction(txId, displayCode) {
    if (!txId) return;
    const ok = await showConfirmDialog({
      title: 'Từ chối giao dịch',
      message: `Bạn có chắc chắn muốn TỪ CHỐI giao dịch #${displayCode || txId} không?`,
      confirmText: 'Từ chối đơn',
      cancelText: 'Hủy',
      danger: true
    });
    if (!ok) return;

    const token = getAdminToken();
    try {
      const res = await fetch(`/api/transactions/${encodeURIComponent(txId)}/reject`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': 'Bearer ' + token } : {})
        },
        credentials: 'same-origin',
        body: JSON.stringify({ note: 'Từ chối do không khớp đối soát chuyển khoản' })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast(data.message || `Đã từ chối giao dịch #${displayCode}.`, 'warning');
        closeDrawer();
        AdminCache.clear('transactions_list');
        loadAdminTransactions(true);
      } else {
        showToast(data.message || 'Không thể từ chối giao dịch.', 'error');
      }
    } catch (e) {
      showToast('Lỗi kết nối máy chủ khi từ chối giao dịch.', 'error');
    }
  }

  async function loadAdminTransactions(force = false) {
    const tbody = document.getElementById('transactionsTableBody');
    if (!tbody) return;

    applySavedTierOverrides();

    const cached = !force ? AdminCache.get('transactions_list') : null;
    if (cached && Array.isArray(cached.txs)) {
      cachedTransactions = cached.txs;
      cachedActiveVipSubs = cached.subs || [];
      updateSubscriptionKpis(cachedTransactions, cachedActiveVipSubs);
      renderAdminTransactions();
      renderActiveVipSubscriptions();
    } else {
      tbody.innerHTML = renderTableSkeleton(7, 6);
    }

    const btnRefresh = document.getElementById('btnRefreshTransactions');
    if (btnRefresh && force) {
      btnRefresh.disabled = true;
      btnRefresh.innerHTML = '<i data-lucide="loader-2" class="spin"></i> Đang tải...';
      renderScopedIcons(btnRefresh);
    }

    const token = getAdminToken();
    const headers = token ? { 'Authorization': 'Bearer ' + token } : {};
    const qForce = force ? '&force=true' : '';

    try {
      const [txRes, subRes] = await Promise.all([
        fetch(`/api/admin/transactions?limit=150${qForce}`, {
          headers, credentials: 'same-origin', signal: getPageSignal()
        }),
        fetch(`/api/subscriptions/all${force ? '?force=true' : ''}`, {
          headers, credentials: 'same-origin', signal: getPageSignal()
        }).catch(() => null)
      ]);

      const txJson = await txRes.json();
      const subJson = subRes && subRes.ok ? await subRes.json().catch(() => ({})) : {};

      if (txJson && txJson.success && Array.isArray(txJson.data)) {
        cachedTransactions = txJson.data;
        cachedActiveVipSubs = Array.isArray(subJson.data) ? subJson.data : cachedActiveVipSubs;
        AdminCache.set('transactions_list', { txs: cachedTransactions, subs: cachedActiveVipSubs });
        updateSubscriptionKpis(cachedTransactions, cachedActiveVipSubs);
        renderAdminTransactions();
        renderActiveVipSubscriptions();
        if (force) showToast('Đã đồng bộ sổ cái giao dịch & gói VIP mới nhất!', 'success');
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      console.error('[Admin] Load transactions error:', e);
      if (!cached) {
        tbody.innerHTML = `<tr><td colspan="7" class="sub-empty-cell" style="color:var(--rose);">Lỗi kết nối máy chủ khi tải sổ cái giao dịch.</td></tr>`;
      }
    } finally {
      if (btnRefresh) {
        btnRefresh.disabled = false;
        btnRefresh.innerHTML = '<i data-lucide="refresh-cw"></i> Làm Mới';
        renderScopedIcons(btnRefresh);
      }
    }
  }

  Object.assign(window.AdminCore, {
    switchSubscriptionsTab,
    filterTransactionsByStatus,
    searchTransactions,
    changeTxPage,
    changeTxPageSize,
    searchActiveVips,
    confirmTransaction,
    rejectTransaction,
    openSubPackModal,
    closeSubPackModal,
    saveSubPackConfig
  });

  // ─── PAGE CLEANUP BEFORE PJAX SWAP ───
  let userSearchTimer = null;
  let commentSearchTimer = null;
  let movieSearchTimer = null;

  function cleanupCurrentAdminPage() {
    if (dashboardTelemetryTimer) {
      clearInterval(dashboardTelemetryTimer);
      dashboardTelemetryTimer = null;
    }

    clearTimeout(secSearchTimer);
    clearTimeout(auditSearchTimer);
    clearTimeout(txSearchTimer);
    clearTimeout(vipSubSearchTimer);
    clearTimeout(trendingSearchTimer);
    clearTimeout(userSearchTimer);
    clearTimeout(commentSearchTimer);
    clearTimeout(movieSearchTimer);

    if (currentPageAbortController) {
      try { currentPageAbortController.abort(); } catch (_) {}
    }
    currentPageAbortController = typeof AbortController !== 'undefined' ? new AbortController() : null;

    destroyActiveHlsPreview();
    closeDrawer();

    if (dashboardChartInstance) {
      try { dashboardChartInstance.destroy(); } catch (_) {}
      dashboardChartInstance = null;
    }
    if (window.SmartTvAdmin && typeof window.SmartTvAdmin.destroy === 'function') {
      try { window.SmartTvAdmin.destroy(); } catch (_) {}
    }
    if (window.WebNotificationsAdmin && typeof window.WebNotificationsAdmin.destroy === 'function') {
      try { window.WebNotificationsAdmin.destroy(); } catch (_) {}
    }
    const banTvModal = document.getElementById('adminBanTvPinBackdrop');
    if (banTvModal) banTvModal.remove();
    const secTvModal = document.getElementById('adminTvSecPinBackdrop');
    if (secTvModal) secTvModal.remove();
    lastDashboardPayloadHash = '';
    lastMoviesRenderState = null;
    moviesGridRendered = false;
    currentUsersPage = 1;
    currentUserStreakFilter = '';
  }

  // ─── ONE-TIME SHELL INITIALIZER (GUARDED BY window.__aphimAdminShellInit) ───
  function initShellOnce() {
    if (window.__aphimAdminShellInit) return;
    window.__aphimAdminShellInit = true;

    tagInitialPageModals();
    AdminNavigator.init();
    initCommandPalette();
    initDrawer();
    initSidebarCollapse();
    initDataMasking();
    initNotificationDropdown();

    // Non-fatal lightweight sidebar Smart TV live badge sync (initial + SSE realtime on non-smart-tv pages)
    (async () => {
      try {
        const badgeEl = document.getElementById('sidebarTvOnlineBadge');
        if (!badgeEl) return;
        if (!document.getElementById('tvAdminPageRoot')) {
          startSidebarTvStream();
        }
        const token = getAdminToken();
        const headers = { 'Accept': 'application/json' };
        if (token) headers['Authorization'] = 'Bearer ' + token;
        const res = await fetch('/api/admin/tv/overview', {
          headers,
          credentials: 'same-origin'
        });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (data && data.success) {
          const online = Number(data.onlineTotal ?? data.kpis?.onlineTotal ?? 0) || 0;
          updateSidebarTvBadge(online);
        }
      } catch (_) {}
    })();

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && !document.getElementById('tvAdminPageRoot')) {
        _sidebarTvSseRetries = 0;
        startSidebarTvStream();
      }
    });

    // Delegated header/sidebar action buttons & UI click audio (ZERO el.onclick overwrites!)
    document.addEventListener('click', (e) => {
      const target = e.target;
      if (!target || !target.closest) return;

      const lockEyeBtn = target.closest('#lockEyeBtn');
      if (lockEyeBtn && !lockEyeBtn.hasAttribute('onclick')) {
        e.preventDefault();
        window.togglePasswordVisibility('unlockPassword', lockEyeBtn);
        return;
      }

      if (target.closest('#btnToggleMasking')) {
        toggleDataMasking();
        return;
      }
      if (target.closest('#btnQuickLock')) {
        lockAdminScreen();
        return;
      }
      if (target.closest('#btnAdminLogout')) {
        logoutAdmin(false);
        return;
      }

      // Close mobile sidebar when clicking any sidebar nav item or mobile backdrop
      if (target.closest('.admin-sidebar-backdrop')) {
        setMobileSidebarOpen(false);
        return;
      }
      if (target.closest('.sidebar-nav .nav-item')) {
        setMobileSidebarOpen(false);
      }

      // Delegated UI audio feedback (singleton AudioContext)
      if (target.closest('.btn, .nav-item, .pill-btn, .view-btn')) {
        playUiSound('click');
      }
    });

    // Single visibilitychange handler (throttled: only refreshes Dashboard if >= 30s stale)
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      const isDashboard = document.getElementById('trafficAnalyticsChart') || document.getElementById('kpiRevenue');
      if (isDashboard && (Date.now() - lastDashboardFetchAt) >= 30000) {
        animateKpiNumbers(false, true);
      }
    });

    // Throttled inactivity auto-lock reset on user interaction
    let lastActivityReset = Date.now();
    const bumpActivity = () => {
      const now = Date.now();
      if (now - lastActivityReset > 30000) {
        lastActivityReset = now;
        resetInactivityTimer();
      }
    };
    document.addEventListener('pointerdown', bumpActivity, { passive: true });
    window.addEventListener('keydown', bumpActivity, { passive: true });
  }

  // ─── INSTANT MODULAR PAGE INITIALIZER (CONTENT INSIDE .admin-main ONLY) ───
  function initCurrentAdminPage(isPjax = false) {
    resetInactivityTimer();

    if (state.isMasked) {
      const mainEl = document.querySelector('.admin-main');
      if (mainEl) applyDataMaskingState(mainEl);
    }

    const activePage = (document.body.getAttribute('data-page') || '').toLowerCase();
    const v = getAdminAssetVersion();

    // 1. Dashboard Page
    if (document.getElementById('trafficAnalyticsChart') || document.getElementById('kpiRevenue')) {
      const bootDashboard = () => {
        animateKpiNumbers();
        startDashboardTelemetry();
      };
      if (typeof window.Chart === 'undefined') {
        ensureScript('https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js', () => typeof window.Chart !== 'undefined')
          .then(bootDashboard);
      } else {
        bootDashboard();
      }
    }

    // 2. Users Page
    if (document.getElementById('usersTableBody') || document.getElementById('kpiTotalUsers')) {
      mergeDynamicFramesMap();
      loadUsers();
      loadUserPageKpis();
      if (window.AdminCoinLedger && typeof window.AdminCoinLedger.init === 'function') {
        window.AdminCoinLedger.init();
      } else if (document.getElementById('usersTabPaneLeaderboard')) {
        ensureScript('/js/admin/admin-coin-ledger.js?v=20261225ledger1', () => !!window.AdminCoinLedger).then(() => {
          if (window.AdminCoinLedger && typeof window.AdminCoinLedger.init === 'function') {
            window.AdminCoinLedger.init();
          }
        });
      }
      const userSearchEl = document.getElementById('userSearchInput');
      if (userSearchEl) {
        userSearchEl.oninput = () => {
          clearTimeout(userSearchTimer);
          userSearchTimer = setTimeout(() => {
            currentUsersPage = 1;
            loadUsers();
          }, 200);
        };
        userSearchEl.onkeyup = (e) => {
          if (e.key === 'Enter') {
            clearTimeout(userSearchTimer);
            currentUsersPage = 1;
            loadUsers();
          }
        };
      }
      const uRole = document.getElementById('userRoleFilter');
      if (uRole) uRole.onchange = () => { currentUsersPage = 1; loadUsers(); };
      const uStatus = document.getElementById('userStatusFilter');
      if (uStatus) uStatus.onchange = () => { currentUsersPage = 1; loadUsers(); };
      const uXuTier = document.getElementById('userXuTierFilter');
      if (uXuTier) uXuTier.onchange = () => { currentUsersPage = 1; loadUsers(); };
      const uFrame = document.getElementById('userFrameFilter');
      if (uFrame) uFrame.onchange = () => { currentUsersPage = 1; loadUsers(); };
      const uSort = document.getElementById('userSortFilter');
      if (uSort) uSort.onchange = () => { currentUsersPage = 1; loadUsers(); };
    }

    // 3. Comments Page
    if (document.getElementById('commentsTableBody')) {
      loadAdminComments();
      const cmtSearchEl = document.getElementById('commentSearchInput');
      if (cmtSearchEl) {
        cmtSearchEl.oninput = () => {
          clearTimeout(commentSearchTimer);
          commentSearchTimer = setTimeout(() => {
            currentCommentsPage = 1;
            loadAdminComments();
          }, 200);
        };
        cmtSearchEl.onkeyup = (e) => {
          if (e.key === 'Enter') {
            clearTimeout(commentSearchTimer);
            currentCommentsPage = 1;
            loadAdminComments();
          }
        };
      }
      const cmtFilter = document.getElementById('commentStatusFilter');
      if (cmtFilter) cmtFilter.onchange = () => {
        currentCommentsPage = 1;
        loadAdminComments();
      };
    }

    // 4. Movies Page
    if (document.getElementById('moviesTableBody')) {
      currentMovieViewMode = 'table';
      loadAdminMovies(1);
      const movieSearchEl = document.getElementById('movieSearchInput');
      if (movieSearchEl) {
        movieSearchEl.oninput = () => {
          clearTimeout(movieSearchTimer);
          movieSearchTimer = setTimeout(() => {
            loadAdminMovies(1);
          }, 220);
        };
        movieSearchEl.onkeyup = (e) => {
          if (e.key === 'Enter') {
            clearTimeout(movieSearchTimer);
            loadAdminMovies(1);
          }
        };
      }
      const mType = document.getElementById('movieTypeFilter');
      if (mType) mType.onchange = () => loadAdminMovies(1);
      const mCat = document.getElementById('movieCategoryFilter');
      if (mCat) mCat.onchange = () => loadAdminMovies(1);
      const mStat = document.getElementById('movieStatusFilter');
      if (mStat) mStat.onchange = () => loadAdminMovies(1);
    }

    // 5. Transactions & VIP Subscriptions Page
    if (document.getElementById('transactionsTableBody')) {
      currentTxStatusFilter = 'all';
      currentTxSearch = '';
      currentTxPage = 1;
      currentSubTab = 'ledger';
      loadAdminTransactions();
    }

    // 6. Banners, Desktop Hero & Mobile 3D Showcase Page
    if (document.getElementById('desktopHeroSplitLayout') || document.getElementById('desktopHeroSpotlightCol') || document.getElementById('interestsAdminList')) {
      if (window.DesktopHeroAdmin && typeof window.DesktopHeroAdmin.init === 'function') {
        window.DesktopHeroAdmin.init();
      } else {
        ensureScript(`/js/admin/desktop-hero-admin.js?v=${v}`, () => !!window.DesktopHeroAdmin).then(() => {
          if (window.DesktopHeroAdmin && typeof window.DesktopHeroAdmin.init === 'function') {
            window.DesktopHeroAdmin.init();
          }
        });
      }
    }

    if (document.getElementById('mobileShowcaseList')) {
      if (window.MobileShowcaseAdmin && typeof window.MobileShowcaseAdmin.init === 'function') {
        window.MobileShowcaseAdmin.init();
      } else {
        ensureScript(`/js/admin/mobile-3d-showcase-admin.js?v=${v}`, () => !!window.MobileShowcaseAdmin).then(() => {
          if (window.MobileShowcaseAdmin && typeof window.MobileShowcaseAdmin.init === 'function') {
            window.MobileShowcaseAdmin.init();
          }
        });
      }
    }

    // 7. Google Trends 24h Page
    if (document.getElementById('trendsTableBody')) {
      const invokeTrends = () => {
        if (window.AdminTrends && typeof window.AdminTrends.init === 'function') {
          window.AdminTrends.init();
        } else if (window.TrendsAdmin && typeof window.TrendsAdmin.init === 'function') {
          window.TrendsAdmin.init();
        } else if (window.TrendsAdmin && typeof window.TrendsAdmin.loadData === 'function') {
          window.TrendsAdmin.loadData();
        }
      };
      if (window.AdminTrends || window.TrendsAdmin) {
        invokeTrends();
      } else {
        ensureScript(`/js/admin/trends.js?v=${v}`, () => !!(window.AdminTrends || window.TrendsAdmin)).then(invokeTrends);
      }
    }

    // 8. Social Studio AI Page
    if (activePage === 'social-studio' || document.querySelector('.studio-container')) {
      if (isPjax || !window.__aphimSocialStudioBooted) {
        if (window.SocialStudio && typeof window.SocialStudio.init === 'function') {
          ensureStylesheet(`/css/admin-social-studio.css?v=${v}`);
          window.__aphimSocialStudioBooted = true;
          window.SocialStudio.init();
        } else {
          Promise.all([
            ensureStylesheet(`/css/admin-social-studio.css?v=${v}`),
            ensureScript(`/js/admin/social-studio.js?v=${v}`, () => !!window.SocialStudio)
          ]).then(() => {
            window.__aphimSocialStudioBooted = true;
            if (window.SocialStudio && typeof window.SocialStudio.init === 'function') {
              window.SocialStudio.init();
            }
          });
        }
      }
    }

    // 9. Security Access, Admin Audit, RBAC & Registration Anti-Spam Center
    if (document.getElementById('securityLogsTableBody')) {
      currentSecTab = 'logs';
      currentSecScope = 'all';
      currentSecFilter = 'all';
      currentAuditCategory = 'all';
      loadSecurityLogs();
      loadSecurityRbac();
      loadRegAbuseOverview();

      try {
        const sp = new URLSearchParams(window.location.search);
        const tabParam = (sp.get('tab') || '').trim();
        const alertParam = (sp.get('alert') || '').trim();
        if (alertParam) {
          switchSecurityTab('reg-abuse');
          openRegAbuseInspector({ alertId: alertParam });
        } else if (tabParam && ['logs', 'audit', 'rbac', 'reg-abuse'].includes(tabParam)) {
          switchSecurityTab(tabParam);
        }
      } catch (_) {}
    }

    // 10. Smart TV & Devices Management Center
    if (activePage === 'smart-tv' || document.getElementById('tvAdminPageRoot')) {
      pauseSidebarTvStream();
      const bootSmartTv = () => {
        if (window.SmartTvAdmin && typeof window.SmartTvAdmin.init === 'function') {
          window.SmartTvAdmin.init(isPjax);
        }
      };
      if (window.SmartTvAdmin && typeof window.Chart !== 'undefined') {
        ensureStylesheet(`/css/admin-smart-tv.css?v=${v}`);
        bootSmartTv();
      } else {
        Promise.all([
          ensureStylesheet(`/css/admin-smart-tv.css?v=${v}`),
          ensureScript('https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js', () => typeof window.Chart !== 'undefined'),
          ensureScript(`/js/admin/smart-tv-admin.js?v=${v}`, () => !!window.SmartTvAdmin)
        ]).then(bootSmartTv);
      }
    } else {
      startSidebarTvStream();
    }

    // 11. Settings Page (load real settings + ensure frames catalog if needed)
    if (activePage === 'settings' || document.getElementById('settingPrimaryApi')) {
      loadAdminSettings();
      ensureScript(`/js/admin/frames-catalog.js?v=${v}`, () => !!window.ADMIN_FRAMES_MAP).then(mergeDynamicFramesMap);
    }

    // 12. Web Notification & Broadcast Studio Page
    if (activePage === 'notifications' || document.getElementById('webNotifStudioRoot')) {
      const bootWebNotifs = () => {
        if (window.WebNotificationsAdmin && typeof window.WebNotificationsAdmin.init === 'function') {
          window.WebNotificationsAdmin.init(isPjax);
        }
      };
      if (window.WebNotificationsAdmin) {
        bootWebNotifs();
      } else {
        ensureScript(`/js/admin/web-notifications-admin.js?v=20261217notif2`, () => !!window.WebNotificationsAdmin).then(bootWebNotifs);
      }
    }
  }

  // ─── 8. ENTERPRISE SIDEBAR COLLAPSE & MOBILE OFF-CANVAS DRAWER ENGINE ───
  function ensureMobileSidebarBackdrop() {
    let backdrop = document.querySelector('.admin-sidebar-backdrop');
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.className = 'admin-sidebar-backdrop';
      backdrop.id = 'adminSidebarBackdrop';
      backdrop.setAttribute('aria-hidden', 'true');
      document.body.appendChild(backdrop);
    }
    return backdrop;
  }

  function setMobileSidebarOpen(open) {
    const isOpen = !!open;
    const sidebar = document.getElementById('adminSidebar');
    const backdrop = isOpen ? ensureMobileSidebarBackdrop() : document.querySelector('.admin-sidebar-backdrop');
    const toggleBtn = document.getElementById('mobileMenuToggle');
    if (sidebar) sidebar.classList.toggle('mobile-open', isOpen);
    if (backdrop) {
      backdrop.classList.toggle('open', isOpen);
      backdrop.setAttribute('aria-hidden', String(!isOpen));
    }
    if (toggleBtn) {
      toggleBtn.setAttribute('aria-expanded', String(isOpen));
    }
    document.body.classList.toggle('mobile-sidebar-open', isOpen);
  }

  let sidebarFloatingTooltipEl = null;
  let activeTooltipNavItem = null;

  function ensureSidebarFloatingTooltip() {
    if (!sidebarFloatingTooltipEl || !sidebarFloatingTooltipEl.isConnected) {
      sidebarFloatingTooltipEl = document.getElementById('adminSidebarFloatingTooltip');
      if (!sidebarFloatingTooltipEl) {
        sidebarFloatingTooltipEl = document.createElement('div');
        sidebarFloatingTooltipEl.id = 'adminSidebarFloatingTooltip';
        sidebarFloatingTooltipEl.className = 'admin-sidebar-floating-tooltip';
        sidebarFloatingTooltipEl.setAttribute('role', 'tooltip');
        sidebarFloatingTooltipEl.setAttribute('aria-hidden', 'true');
        document.body.appendChild(sidebarFloatingTooltipEl);
      }
    }
    return sidebarFloatingTooltipEl;
  }

  function hideSidebarFloatingTooltip() {
    activeTooltipNavItem = null;
    if (sidebarFloatingTooltipEl) {
      sidebarFloatingTooltipEl.classList.remove('visible');
      sidebarFloatingTooltipEl.setAttribute('aria-hidden', 'true');
    }
  }

  function showSidebarFloatingTooltip(navItem) {
    if (!navItem || window.innerWidth <= 960) {
      hideSidebarFloatingTooltip();
      return;
    }
    const isCollapsed =
      document.documentElement.classList.contains('sidebar-collapsed') ||
      document.body.classList.contains('sidebar-collapsed') ||
      !!document.getElementById('adminSidebar')?.classList.contains('collapsed');
    if (!isCollapsed) {
      hideSidebarFloatingTooltip();
      return;
    }

    const label =
      navItem.getAttribute('data-tooltip') ||
      navItem.querySelector('.nav-item-label')?.textContent?.trim() ||
      '';
    if (!label) {
      hideSidebarFloatingTooltip();
      return;
    }

    const tip = ensureSidebarFloatingTooltip();
    activeTooltipNavItem = navItem;
    tip.textContent = label;
    const itemRect = navItem.getBoundingClientRect();
    const sidebarEl = document.getElementById('adminSidebar');
    const sidebarRight = sidebarEl ? sidebarEl.getBoundingClientRect().right : itemRect.right;
    const anchorRight = Math.max(sidebarRight, itemRect.right);
    const centerY = Math.max(24, Math.min(window.innerHeight - 24, itemRect.top + itemRect.height / 2));
    tip.style.left = Math.round(anchorRight + 10) + 'px';
    tip.style.top = Math.round(centerY) + 'px';
    tip.setAttribute('aria-hidden', 'false');
    tip.classList.add('visible');
  }

  function initCollapsedSidebarTooltip() {
    const sidebar = document.getElementById('adminSidebar');
    if (!sidebar || sidebar.dataset.tooltipBound === '1') return;
    sidebar.dataset.tooltipBound = '1';

    sidebar.addEventListener('mouseover', (e) => {
      const navItem = e.target && e.target.closest ? e.target.closest('.sidebar-nav .nav-item') : null;
      if (navItem) {
        if (navItem !== activeTooltipNavItem) showSidebarFloatingTooltip(navItem);
      } else if (activeTooltipNavItem) {
        hideSidebarFloatingTooltip();
      }
    });

    sidebar.addEventListener('mouseleave', hideSidebarFloatingTooltip);

    sidebar.addEventListener('focusin', (e) => {
      const navItem = e.target && e.target.closest ? e.target.closest('.sidebar-nav .nav-item') : null;
      if (navItem) showSidebarFloatingTooltip(navItem);
    });

    sidebar.addEventListener('focusout', (e) => {
      const nextEl = e.relatedTarget;
      if (!nextEl || !sidebar.contains(nextEl)) hideSidebarFloatingTooltip();
    });

    sidebar.addEventListener('click', hideSidebarFloatingTooltip);

    const navScroll = sidebar.querySelector('.sidebar-nav');
    if (navScroll) {
      navScroll.addEventListener('scroll', hideSidebarFloatingTooltip, { passive: true });
    }
    window.addEventListener('resize', () => {
      if (!activeTooltipNavItem) return;
      if (window.innerWidth <= 960) {
        hideSidebarFloatingTooltip();
      } else {
        showSidebarFloatingTooltip(activeTooltipNavItem);
      }
    }, { passive: true });
  }

  function initSidebarCollapse() {
    let isCollapsed = false;
    try {
      isCollapsed = localStorage.getItem('aphim_admin_sidebar_collapsed') === 'true';
    } catch (e) {}
    applySidebarCollapseState(isCollapsed);
    initCollapsedSidebarTooltip();

    // Delegated click handlers for collapse & mobile off-canvas toggle
    document.addEventListener('click', (e) => {
      const target = e.target;
      if (!target || !target.closest) return;

      if (target.closest('#btnToggleSidebarCollapse') || target.closest('#headerSidebarToggle')) {
        e.preventDefault();
        toggleSidebarCollapse();
        return;
      }

      if (target.closest('#mobileMenuToggle')) {
        e.preventDefault();
        const sidebar = document.getElementById('adminSidebar');
        const currentlyOpen = !!(sidebar && sidebar.classList.contains('mobile-open'));
        setMobileSidebarOpen(!currentlyOpen);
      }
    });

    // Keyboard shortcut: Ctrl + B or Cmd + B (bound ONCE in shell)
    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b' && !e.shiftKey && !e.altKey) {
        const activeEl = document.activeElement;
        const activeTag = activeEl ? activeEl.tagName.toLowerCase() : '';
        if (activeTag !== 'input' && activeTag !== 'textarea' && activeTag !== 'select' && !(activeEl && activeEl.isContentEditable)) {
          e.preventDefault();
          toggleSidebarCollapse();
        }
      }
    });
  }

  function toggleSidebarCollapse() {
    const currentlyCollapsed =
      document.documentElement.classList.contains('sidebar-collapsed') ||
      document.body.classList.contains('sidebar-collapsed');
    const newState = !currentlyCollapsed;
    applySidebarCollapseState(newState);
    try {
      localStorage.setItem('aphim_admin_sidebar_collapsed', String(newState));
    } catch (e) {}

    setTimeout(() => {
      window.dispatchEvent(new Event('resize'));
    }, 220);
  }

  function applySidebarCollapseState(collapsed) {
    const isCollapsed = !!collapsed;
    if (!isCollapsed) hideSidebarFloatingTooltip();
    const sidebar = document.getElementById('adminSidebar');
    document.documentElement.classList.toggle('sidebar-collapsed', isCollapsed);
    document.body.classList.toggle('sidebar-collapsed', isCollapsed);
    if (sidebar) sidebar.classList.toggle('collapsed', isCollapsed);

    const iconName = isCollapsed ? 'panel-left-open' : 'panel-left-close';
    const sidebarIcon = document.getElementById('sidebarCollapseIcon');
    if (sidebarIcon) {
      sidebarIcon.setAttribute('data-lucide', iconName);
      const sidebarBtn = document.getElementById('btnToggleSidebarCollapse');
      if (sidebarBtn) renderScopedIcons(sidebarBtn);
    }

    const headerIcon = document.getElementById('headerSidebarToggleIcon');
    if (headerIcon) {
      headerIcon.setAttribute('data-lucide', iconName);
      const headerBtn = document.getElementById('headerSidebarToggle');
      if (headerBtn) renderScopedIcons(headerBtn);
    }
  }

  AdminCore.toggleSidebarCollapse = toggleSidebarCollapse;
  AdminCore.initSidebarCollapse = initSidebarCollapse;
  AdminCore.setMobileSidebarOpen = setMobileSidebarOpen;
  AdminCore.initShellOnce = initShellOnce;
  AdminCore.cleanupCurrentAdminPage = cleanupCurrentAdminPage;
  AdminCore.initCurrentAdminPage = initCurrentAdminPage;
  AdminCore.updateActiveSidebarNav = updateActiveSidebarNav;
  AdminCore.navigateTo = (url, push) => AdminNavigator.navigateTo(url, push);
  AdminCore.getToken = getAdminToken;
  AdminCore.logout = logoutAdmin;
  AdminCore.clearAllAdminAuthStorage = clearAllAdminAuthStorage;
  AdminCore.loadUsers = loadUsers;
  AdminCore.clearCache = (prefix = '') => AdminCache.clear(prefix);

  // ─── INITIALIZATION ON DOM READY (SUPPORTS BOTH SYNC AND DEFER LOADING) ───
  function bootAdminCore() {
    initShellOnce();
    initCurrentAdminPage(false);
    // Scoped icon pass on initial load (deferred Lucide)
    const wrapper = document.querySelector('.admin-wrapper') || document.body;
    renderScopedIcons(wrapper);
  }

  if (document.readyState === 'loading' || (document.currentScript && document.currentScript.defer)) {
    document.addEventListener('DOMContentLoaded', bootAdminCore, { once: true });
  } else {
    bootAdminCore();
  }
})();


