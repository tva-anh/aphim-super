/**
 * ⚡ APhim Super Enterprise Admin - Dedicated Google Trends 24h Controller
 */
(function () {
  'use strict';

  window.TrendsAdmin = window.TrendsAdmin || {};

  let currentItems = [];
  let lastSavedSnapshot = [];
  let activePreviewIndex = 0;
  let tableFilter = 'all';
  let tableSearchQuery = '';
  let isDirty = false;
  let dragSourceIndex = null;
  let isBulkProcessing = false;
  let isSyncingTv = false;
  let tvJustSyncedTimer = null;
  let tvSyncState = {
    top10Count: 0,
    syncedAt: null,
    deliveredTvCount: 0,
    hasServerMeta: false
  };
  const rowMatchMap = new Map();
  const movieCache = new Map();
  const movieInflight = new Map();
  const RESOLVE_CONCURRENCY = 5;
  const FALLBACK_POSTER = 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=300';

  function cloneItems(list) {
    try { return JSON.parse(JSON.stringify(list || [])); } catch { return (list || []).map(x => ({ ...x })); }
  }

  function parseGrowthNumber(traffic) {
    const m = String(traffic || '').match(/(\d+(?:\.\d+)?)/);
    return m ? parseFloat(m[1]) : -1;
  }

  function formatTimeNow() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function formatSyncTime(isoOrDate) {
    if (!isoOrDate) return formatTimeNow();
    try {
      const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
      if (Number.isNaN(d.getTime())) return formatTimeNow();
      const pad = (n) => String(n).padStart(2, '0');
      const now = new Date();
      const timeStr = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
      const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
      if (sameDay) return timeStr;
      return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${timeStr}`;
    } catch (_) {
      return formatTimeNow();
    }
  }

  function computeLocalTop10Count(items = currentItems) {
    if (!Array.isArray(items) || !items.length) return 0;
    const seen = new Set();
    let validRows = 0;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it) continue;
      if ((it.query || it.title || it.movie_slug || '').trim()) validRows++;
      const resolved = rowMatchMap.get(i);
      const slug = String(it.movie_slug || resolved?.slug || '').trim().toLowerCase();
      if (slug && !seen.has(slug)) {
        seen.add(slug);
        if (seen.size >= 10) return 10;
      }
    }
    return seen.size > 0 ? seen.size : Math.min(10, validRows);
  }

  function updateTvSyncUi({ state = 'synced', count, syncedAt, deliveredTvCount, justSynced = false } = {}) {
    if (typeof count === 'number' && !Number.isNaN(count)) {
      tvSyncState.top10Count = Math.max(0, Math.min(10, count));
    }
    if (syncedAt) {
      tvSyncState.syncedAt = syncedAt;
    }
    if (typeof deliveredTvCount === 'number' && !Number.isNaN(deliveredTvCount)) {
      tvSyncState.deliveredTvCount = Math.max(0, deliveredTvCount);
    }

    const bar = document.getElementById('trendsTvSyncBar');
    const pill = document.getElementById('trendsTvSyncPill');
    const label = document.getElementById('trendsTvSyncLabel');
    const meta = document.getElementById('trendsTvSyncMeta');

    if (pill) {
      pill.classList.toggle('is-pending', state === 'pending');
      pill.classList.toggle('is-syncing', state === 'syncing');
    }

    const effectiveCount = typeof count === 'number'
      ? Math.max(0, Math.min(10, count))
      : (state === 'pending'
        ? computeLocalTop10Count(currentItems)
        : (tvSyncState.hasServerMeta ? tvSyncState.top10Count : computeLocalTop10Count(currentItems)));

    if (state === 'syncing') {
      if (label) label.textContent = 'Đang đồng bộ TV...';
      if (meta) meta.textContent = 'Đang đẩy bản chụp Top 10 APhim lên MongoDB & gửi tín hiệu cập nhật tức thì sang Smart TV...';
      return;
    }

    if (state === 'pending') {
      if (label) label.textContent = `Chờ lưu · ${effectiveCount} phim`;
      if (meta) meta.textContent = `Có thay đổi chưa lưu — bấm "Lưu & Đồng Bộ" hoặc "Đồng Bộ Top 10 Lên Smart TV" để TV cập nhật ngay.`;
      return;
    }

    if (state === 'loading') {
      if (label) label.textContent = 'Đang tải...';
      if (meta) meta.textContent = 'Đang kiểm tra trạng thái đồng bộ Top 10 APhim sang Smart TV...';
      return;
    }

    const timeStr = formatSyncTime(tvSyncState.syncedAt);
    if (label) label.textContent = `Đã đồng bộ · ${effectiveCount} phim`;
    if (meta) {
      const tvLiveNote = tvSyncState.deliveredTvCount > 0
        ? ` · ${tvSyncState.deliveredTvCount} Smart TV đã nhận tín hiệu realtime`
        : ' · Tự động cập nhật ngay khi Lưu / Sắp xếp / Nhập nhanh';
      meta.textContent = `Đã đồng bộ Top 10 APhim (${effectiveCount} phim) sang Smart TV lúc ${timeStr}${tvLiveNote}.`;
    }

    if (justSynced && bar) {
      bar.classList.add('is-just-synced');
      clearTimeout(tvJustSyncedTimer);
      tvJustSyncedTimer = setTimeout(() => {
        bar.classList.remove('is-just-synced');
      }, 1500);
    }
  }

  function setDirtyState(dirty, reasonText) {
    isDirty = !!dirty;
    const pill = document.getElementById('trendsSyncPill');
    const label = document.getElementById('trendsSyncLabel');
    const saveBtn = document.getElementById('btnSaveTopTrends');
    const bar = document.getElementById('trendsUnsavedBar');
    const msg = document.getElementById('trendsUnsavedMsg');

    if (pill) pill.classList.toggle('is-dirty', isDirty);
    if (label) label.textContent = isDirty ? 'Chưa đồng bộ Web & TV' : 'Đã đồng bộ Web & TV';
    if (saveBtn) saveBtn.classList.toggle('is-dirty', isDirty);
    if (bar) bar.classList.toggle('is-visible', isDirty);
    if (msg && reasonText) msg.textContent = reasonText;
    else if (msg && isDirty) msg.textContent = 'Có thay đổi chưa đồng bộ lên Web, Mobile & Smart TV';

    if (!isSyncingTv) {
      if (isDirty) {
        updateTvSyncUi({ state: 'pending' });
      } else if (tvSyncState.hasServerMeta || currentItems.length > 0) {
        updateTvSyncUi({ state: 'synced' });
      } else {
        updateTvSyncUi({ state: 'loading' });
      }
    }
  }

  function updateBulkLineCounter() {
    const textarea = document.getElementById('bulkPasteTextarea');
    const counter = document.getElementById('bulkLineCounter');
    if (!counter) return;
    const raw = textarea ? textarea.value.trim() : '';
    const count = raw ? raw.split(/\r?\n/).filter(l => l.trim()).length : 0;
    counter.textContent = `${count} dòng`;
  }

  function showBulkSummary(text) {
    const el = document.getElementById('bulkFilterSummary');
    if (!el) return;
    if (!text) {
      el.classList.remove('is-visible');
      el.textContent = '';
      return;
    }
    el.textContent = text;
    el.classList.add('is-visible');
  }

  function renderSkeletonRows(count = 6) {
    let html = '';
    for (let i = 0; i < count; i++) {
      html += `
        <tr class="skeleton-row">
          <td><div class="skeleton-bar sm" style="width: 48px;"></div></td>
          <td><div class="skeleton-bar lg" style="width: ${70 + (i % 3) * 8}%;"></div></td>
          <td><div class="skeleton-bar sm" style="width: 64px; margin: 0 auto;"></div></td>
          <td>
            <div style="display:flex;align-items:center;gap:10px;">
              <div class="skeleton-bar" style="width:32px;height:44px;border-radius:6px;flex-shrink:0;"></div>
              <div style="flex:1;display:flex;flex-direction:column;gap:6px;">
                <div class="skeleton-bar md" style="width:72%;"></div>
                <div class="skeleton-bar sm" style="width:48%;"></div>
              </div>
            </div>
          </td>
          <td><div class="skeleton-bar sm" style="width: 24px; margin: 0 auto;"></div></td>
        </tr>
      `;
    }
    return html;
  }

  // Scoped Lucide rendering (never scan the whole DOM when a root is known)
  const renderIcons = (root) => window.AdminUI ? window.AdminUI.renderIcons(root) : (window.lucide && window.lucide.createIcons(root ? { root } : undefined));

  function escapeAttr(v) {
    return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // Run `worker(item, index)` over items with at most `limit` in flight; results keep input order.
  async function runPool(items, limit, worker, shouldAbort) {
    const results = new Array(items.length);
    let next = 0;
    async function lane() {
      while (true) {
        if (shouldAbort && shouldAbort()) return;
        const i = next++;
        if (i >= items.length) return;
        results[i] = await worker(items[i], i);
      }
    }
    const lanes = [];
    for (let k = 0; k < Math.min(limit, items.length); k++) lanes.push(lane());
    await Promise.all(lanes);
    return results;
  }

  // ── Thumbnail helpers (same rules as admin-core AdminMedia.thumb) ──
  function localRawOrigin(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    let u = rawUrl.trim();
    if (!u) return '';
    try {
      if (u.includes('i0.wp.com/')) {
        const m = u.match(/^https?:\/\/i0\.wp\.com\/([^?]+)(?:\?(.*))?$/i);
        if (m) u = 'https://' + m[1];
      } else if (u.includes('wsrv.nl/')) {
        const inner = new URL(u).searchParams.get('url');
        if (inner) u = inner;
      }
    } catch (_) {}
    u = u.replace(/(?:https?:\/\/[^\/]+)?\/?(?:uploads\/movies\/)+(upload\/vod\/)/, '$1');
    if (u.startsWith('http://') || u.startsWith('https://')) {
      return u.includes('phimimg.com/uploads/movies/img/') ? u.replace('phimimg.com/uploads/movies/img/', 'oncdn.vip/img/') : u;
    }
    if (u.startsWith('/') || u.startsWith('data:') || u.startsWith('blob:')) return u;
    const clean = u.replace(/^\/+/, '');
    if (clean.startsWith('img/')) return 'https://oncdn.vip/' + clean;
    if (clean.startsWith('upload/') || clean.startsWith('uploads/')) return 'https://phimimg.com/' + clean;
    return 'https://phimimg.com/uploads/movies/' + clean;
  }

  function localThumb(url, width = 240, quality = 80) {
    const direct = localRawOrigin(url);
    if (!direct || direct.startsWith('/') || direct.startsWith('data:') || direct.startsWith('blob:')) return direct;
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

  // Raw (full-size) poster URL – same normalisation as before; kept for data attributes
  function rawPosterUrl(poster) {
    poster = poster || '';
    return poster.startsWith('http') ? poster : (poster ? `https://phimimg.com/${poster}` : FALLBACK_POSTER);
  }

  function thumbUrl(rawUrl, width = 96) {
    return (window.AdminMedia && typeof window.AdminMedia.thumb === 'function')
      ? window.AdminMedia.thumb(rawUrl, width)
      : localThumb(rawUrl, width);
  }

  function getAdminToken() {
    try {
      if (window.AdminAuth && typeof window.AdminAuth.getToken === 'function') {
        const t = window.AdminAuth.getToken();
        if (t) return t;
      }
    } catch (_) {}
    return getLocalAdminToken();
  }

  function authHeaders(extra) {
    const headers = Object.assign({}, extra || {});
    const token = getAdminToken();
    if (token) headers['Authorization'] = 'Bearer ' + token;
    return headers;
  }

  function getLocalAdminToken() {
    try {
      let token = localStorage.getItem('aphim_admin_token') ||
                  sessionStorage.getItem('aphim_admin_token') ||
                  localStorage.getItem('cinestream_admin_token') ||
                  sessionStorage.getItem('cinestream_admin_token') ||
                  localStorage.getItem('adminToken') ||
                  localStorage.getItem('sb-access-token') ||
                  localStorage.getItem('token') ||
                  (document.cookie.match(/(?:^|;\s*)(?:aphim_admin_token|cinestream_admin_token|adminToken|sb-access-token|token)=([^;]+)/) || [])[1] || '';
      if (!token) {
        // Kiểm tra Supabase Auth token lưu theo key sb-...-auth-token trong localStorage
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key && (key.startsWith('sb-') || key.includes('supabase')) && key.endsWith('-auth-token')) {
            try {
              const val = JSON.parse(localStorage.getItem(key));
              if (val && val.access_token) {
                token = val.access_token;
                break;
              }
            } catch {}
          }
        }
      }
      if (token && typeof token === 'string') {
        token = decodeURIComponent(token).trim();
        if ((token.startsWith('"') && token.endsWith('"')) || (token.startsWith("'") && token.endsWith("'"))) {
          token = token.slice(1, -1).trim();
        }
        if (token.startsWith('Bearer ')) token = token.slice(7).trim();
      }
      return token;
    } catch {
      return '';
    }
  }

  function showToast(message, type = 'info') {
    if (typeof window.AdminUI?.toast === 'function') {
      window.AdminUI.toast(message, type);
      return;
    }
    if (typeof window.AdminCore?.showToast === 'function') {
      window.AdminCore.showToast(message, type);
      return;
    }
    let container = document.getElementById('toastContainer');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toastContainer';
      container.className = 'toast-container';
      document.body.appendChild(container);
    }
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = `<div style="font-size:13px;font-weight:500;">${message}</div>`;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3500);
  }

  function toSlug(str) {
    if (!str) return '';
    return String(str)
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function cleanKeyword(raw) {
    return (raw || '')
      .toLowerCase()
      .replace(/^(\d+[\.\s\t]+)?(xem phim|phim|vé xem phim)\s+/i, '')
      .replace(/^\d+[\.\s\t]+/i, '')
      .replace(/\s*\([a-z0-9\-_]+\)\s*/gi, ' ')
      .replace(/\s*=>\s*.*$/i, '')
      .replace(/\s+(xem phim|xem|phim|tập\s+\d+.*)$/i, '')
      .trim();
  }

  // Concurrent callers asking for the same slug/keyword share one network round-trip.
  function resolveMovie(item) {
    if (!item) return Promise.resolve(null);
    const q = typeof item === 'string' ? item : (item.movie_name || item.target_keyword || item.query || item.title || '');
    const sl = typeof item === 'object' ? item.movie_slug : null;
    const key = sl ? 'slug:' + sl : 'kw:' + cleanKeyword(q);
    if (key === 'kw:') return resolveMovieUncached(item);
    if (movieInflight.has(key)) return movieInflight.get(key);
    const p = resolveMovieUncached(item).finally(() => { movieInflight.delete(key); });
    movieInflight.set(key, p);
    return p;
  }

  async function resolveMovieUncached(item) {
    if (!item) return null;
    const query = typeof item === 'string' ? item : (item.movie_name || item.target_keyword || item.query || item.title || '');
    const slug = typeof item === 'object' ? item.movie_slug : null;

    if (slug) {
      if (movieCache.has('slug:' + slug)) return movieCache.get('slug:' + slug);

      // Nếu item đã có sẵn tên phim và poster từ trước -> Trả về ngay lập tức không cần đợi mạng
      if (typeof item === 'object' && item.movie_name && (item.poster_url || item.thumb_url)) {
        const cachedObj = {
          name: item.movie_name,
          origin_name: item.origin_name || item.movie_name,
          slug: slug,
          poster_url: item.poster_url || item.thumb_url,
          thumb_url: item.thumb_url || item.poster_url,
          year: item.year || '',
          quality: item.quality || 'FHD',
          lang: item.lang || 'Vietsub',
          is_custom: !!item.is_custom,
          is_cinema: !!item.is_momo
        };
        movieCache.set('slug:' + slug, cachedObj);
        return cachedObj;
      }

      // 1. Thử lấy từ movie-merged (hỗ trợ cả custom streams R2 và phim mặc định)
      try {
        const resLocal = await fetch(`/api/movie-merged/${encodeURIComponent(slug)}`, { headers: authHeaders(), credentials: 'same-origin' });
        const dataLocal = await resLocal.json();
        if (dataLocal && dataLocal.status && dataLocal.movie) {
          movieCache.set('slug:' + slug, dataLocal.movie);
          return dataLocal.movie;
        }
      } catch {}

      // 2. Thử PhimAPI fallback
      try {
        const res = await fetch(`https://phimapi.com/phim/${encodeURIComponent(slug)}`);
        const data = await res.json();
        const movie = data?.movie;
        if (movie) {
          movieCache.set('slug:' + slug, movie);
          return movie;
        }
      } catch {}
    }

    const clean = cleanKeyword(query);
    if (!clean) return null;
    if (movieCache.has('kw:' + clean)) return movieCache.get('kw:' + clean);

    // ⚡ Tìm kiếm tổng hợp qua /api/movies/search-admin (Custom Streams + MoMo Chiếu Rạp + PhimAPI + OPhim)
    try {
      let items = [];
      try {
        const resAdmin = await fetch(`/api/movies/search-admin?keyword=${encodeURIComponent(clean)}`, { headers: authHeaders(), credentials: 'same-origin' });
        const dataAdmin = await resAdmin.json();
        if (dataAdmin.success && Array.isArray(dataAdmin.items) && dataAdmin.items.length > 0) {
          items = dataAdmin.items;
        }
      } catch (errAdmin) {}

      // Fallback phimapi nếu search-admin không có kết quả
      if (!items.length) {
        const res = await fetch(`https://phimapi.com/v1/api/tim-kiem?keyword=${encodeURIComponent(clean)}&limit=6`);
        const data = await res.json();
        items = data?.data?.items || [];
      }

      if (!items.length) {
        movieCache.set('kw:' + clean, null);
        return null;
      }

      const cleanSlug = toSlug(clean);
      const found = items.find(m => {
        const mSlug = toSlug(m.name || '');
        const oSlug = toSlug(m.origin_name || '');
        const s = m.slug || '';
        return mSlug.includes(cleanSlug) || cleanSlug.includes(mSlug) ||
               oSlug.includes(cleanSlug) || cleanSlug.includes(oSlug) ||
               s.includes(cleanSlug);
      }) || items[0];

      if (found) {
        movieCache.set('kw:' + clean, found);
        return found;
      }
      movieCache.set('kw:' + clean, null);
      return null;
    } catch {
      return null;
    }
  }

  const JUNK_KEYWORDS = [
    /^lịch\s+(xem|chiếu)/i,
    /^(xem\s+phim\s+)?(hoạt\s+hình(\s+3d)?|phim\s+hoạt\s+hình)$/i,
    /^(xem\s+phim\s+)?(chiếu\s+rạp(\s+miễn\s+phí)?|phim\s+chiếu\s+rạp)$/i,
    /^(xem\s+phim\s+)?(phí\s+phòng|phí\s+phông|phòng\s+xem\s+phim)$/i,
    /^(xem\s+phim\s+)?(phim\s+hot|phim\s+hay|phim\s+mới|phim\s+mới\s+nhất|top\s+phim)$/i,
    /^(web|trang\s+web|app|ứng\s+dụng)\s+xem\s+phim/i,
    /^(giá\s+vé|mua\s+vé|đặt\s+vé)\s+xem\s+phim/i,
    /^(xem\s+phim\s+)?(hd|full\s+hd|thuyết\s+minh|vietsub)$/i,
    /^(xem\s+)?phim\s+gì\s+hay/i
  ];

  function isJunkKeyword(str) {
    if (!str) return true;
    const clean = str.trim().toLowerCase();
    if (clean.length < 2) return true;
    return JUNK_KEYWORDS.some(regex => regex.test(clean));
  }

  async function filterAndDeduplicateTrends(rawItems) {
    const cleanList = [];
    const seenSlugs = new Set();
    const removedJunk = [];
    const removedDuplicates = [];

    // 🛡️ Map các phim Admin đã kỳ công gán từ trước để không bao giờ bị mất
    const existingByQuery = new Map();
    const existingByClean = new Map();
    const existingBySlug = new Map();
    if (Array.isArray(currentItems)) {
      for (const cur of currentItems) {
        if (cur.movie_slug) existingBySlug.set(cur.movie_slug.toLowerCase().trim(), cur);
        const qSlug = toSlug(cur.query || '');
        if (qSlug) existingByQuery.set(qSlug, cur);
        const cSlug = toSlug(cleanKeyword(cur.query || cur.title || ''));
        if (cSlug) existingByClean.set(cSlug, cur);
      }
    }

    // Pass 1 (sync, ordered): carry over previous assignments + drop junk keywords
    const candidates = [];
    for (const item of rawItems) {
      const q = item.query || item.title || '';

      // Tự động bảo lưu thông tin phim đã gán nếu từ khóa này từng được gán
      if (!item.movie_slug) {
        const qKey = toSlug(q);
        const cKey = toSlug(cleanKeyword(q));
        const matchedOld = existingByQuery.get(qKey) || existingByClean.get(cKey);
        if (matchedOld && matchedOld.movie_slug) {
          item.movie_slug = matchedOld.movie_slug;
          item.movie_name = matchedOld.movie_name;
          item.poster_url = matchedOld.poster_url;
          item.thumb_url = matchedOld.thumb_url;
          item.year = matchedOld.year;
          item.quality = matchedOld.quality;
          item.lang = matchedOld.lang;
          item.is_custom = !!matchedOld.is_custom;
          item.is_momo = !!matchedOld.is_momo;
        }
      }

      // 1. Kiểm tra từ khóa rác / từ khóa tìm kiếm chung chung
      if (isJunkKeyword(q) && !item.movie_slug) {
        removedJunk.push(q);
        console.log(`[TrendsFilter] 🗑️ Loại bỏ từ khóa chung chung: "${q}"`);
        continue;
      }
      candidates.push({ item, q });
    }

    // Pass 2 (parallel, max 5 in flight): look the movies up
    const movies = await runPool(candidates, RESOLVE_CONCURRENCY, (c) => resolveMovie(c.item));

    // Pass 3 (sync, original order): dedupe exactly like the old serial loop
    for (let ci = 0; ci < candidates.length; ci++) {
      const { item, q } = candidates[ci];
      const movie = movies[ci];
      if (!movie) {
        removedJunk.push(q);
        console.log(`[TrendsFilter] 🗑️ Không tìm thấy phim hợp lệ cho: "${q}" -> Bỏ qua`);
        continue;
      }

      // 3. Kiểm tra trùng phim (Deduplication)
      if (seenSlugs.has(movie.slug)) {
        removedDuplicates.push({ query: q, movie: movie.name });
        console.log(`[TrendsFilter] ⚠️ Phát hiện trùng phim "${movie.name}" (${movie.slug}) từ khóa "${q}" -> Bỏ qua`);
        continue;
      }

      seenSlugs.add(movie.slug);
      cleanList.push({
        ...item,
        movie_slug: movie.slug,
        movie_name: movie.name,
        poster_url: movie.poster_url || movie.thumb_url || '',
        thumb_url: movie.thumb_url || movie.poster_url || '',
        year: movie.year || '',
        quality: movie.quality || '',
        lang: movie.lang || '',
        is_custom: !!movie.is_custom,
        is_momo: !!movie.is_cinema
      });
    }

    return { cleanList, removedJunk, removedDuplicates };
  }

  // ── Modal State & Controller ──────────────────────────────────────────────
  const modalState = {
    isOpen: false,
    itemIndex: null,
    activeFilter: 'all',
    rawResults: [],
    searchTimer: null
  };

  function openAssignModal(index) {
    if (typeof index !== 'number' || !currentItems[index]) return;
    modalState.itemIndex = index;
    modalState.isOpen = true;
    modalState.activeFilter = 'all';

    const item = currentItems[index];
    const modal = document.getElementById('assignMovieTrendsModal');
    const badge = document.getElementById('modalTargetKeywordBadge');
    const input = document.getElementById('modalSearchMovieInput');
    const removeBtn = document.getElementById('btnRemoveAssignedMovie');

    if (badge) {
      badge.textContent = `Từ khóa: "${item.query || item.title || 'Chưa đặt tên'}" (Dòng #${index + 1})`;
    }

    if (removeBtn) {
      removeBtn.style.display = (item.movie_slug || item.movie_name) ? 'inline-flex' : 'none';
    }

    // Reset filter tags
    document.querySelectorAll('.btn-filter-tag').forEach(tag => {
      const isAll = tag.getAttribute('data-filter') === 'all';
      tag.classList.toggle('active', isAll);
      tag.style.background = isAll ? 'rgba(249,115,22,0.12)' : 'var(--bg-secondary, #faf7f2)';
      tag.style.color = isAll ? '#ea580c' : 'var(--text-secondary, #44403c)';
      tag.style.borderColor = isAll ? 'rgba(249,115,22,0.45)' : 'var(--border-default, #e7e0d3)';
    });

    const initialKeyword = item.movie_name || item.title || cleanKeyword(item.query) || '';
    if (input) {
      input.value = initialKeyword;
      const clearBtn = document.getElementById('modalSearchMovieClear');
      if (clearBtn) clearBtn.style.display = initialKeyword ? 'block' : 'none';
    }

    if (modal) {
      modal.style.display = 'flex';
      renderIcons(modal);
    }

    setTimeout(() => {
      if (input) {
        input.focus();
        input.select();
      }
      if (initialKeyword) {
        searchMoviesForModal(initialKeyword);
      } else {
        renderModalResults([]);
      }
    }, 60);
  }

  function closeAssignModal() {
    modalState.isOpen = false;
    modalState.itemIndex = null;
    const modal = document.getElementById('assignMovieTrendsModal');
    if (modal) modal.style.display = 'none';
  }

  function clearModalSearch() {
    const input = document.getElementById('modalSearchMovieInput');
    const clearBtn = document.getElementById('modalSearchMovieClear');
    if (input) {
      input.value = '';
      input.focus();
    }
    if (clearBtn) clearBtn.style.display = 'none';
    searchMoviesForModal('');
  }

  function filterModalResults(filter, btn) {
    modalState.activeFilter = filter;
    document.querySelectorAll('.btn-filter-tag').forEach(tag => {
      const isActive = tag === btn;
      tag.classList.toggle('active', isActive);
      tag.style.background = isActive ? 'rgba(249,115,22,0.12)' : 'var(--bg-secondary, #faf7f2)';
      tag.style.color = isActive ? '#ea580c' : 'var(--text-secondary, #44403c)';
      tag.style.borderColor = isActive ? 'rgba(249,115,22,0.45)' : 'var(--border-default, #e7e0d3)';
    });
    renderModalResults(modalState.rawResults);
  }

  async function searchMoviesForModal(keyword) {
    const container = document.getElementById('modalMovieSearchResults');
    if (!container) return;

    const trimmed = (keyword || '').trim();
    if (!trimmed) {
      container.innerHTML = `
        <div style="text-align: center; padding: 35px 20px; color: var(--text-muted, #78716c); font-size: 13px;">
          <i data-lucide="search" style="width: 24px; height: 24px; margin-bottom: 8px; opacity: 0.6;"></i>
          <div>Nhập tên phim hoặc slug để tìm kiếm ngay lập tức...</div>
        </div>
      `;
      renderIcons(container);
      return;
    }

    container.innerHTML = `
      <div style="text-align: center; padding: 35px 20px; color: var(--text-muted, #78716c); font-size: 13px;">
        <i data-lucide="loader-2" class="spin" style="width: 22px; height: 22px; margin-bottom: 8px; color: #f97316;"></i>
        <div>Đang tìm phim "${escapeAttr(trimmed)}" trong toàn bộ kho phim...</div>
      </div>
    `;
    renderIcons(container);

    try {
      const res = await fetch(`/api/movies/search-admin?keyword=${encodeURIComponent(trimmed)}`, { headers: authHeaders(), credentials: 'same-origin' });
      const data = await res.json();
      let items = (data && data.success && Array.isArray(data.items)) ? data.items : [];

      modalState.rawResults = items;
      renderModalResults(items);
    } catch (err) {
      container.innerHTML = `
        <div style="text-align: center; padding: 30px; color: #dc2626; font-size: 13px;">
          Lỗi tìm kiếm: ${escapeAttr(err.message)}
        </div>
      `;
    }
  }

  function renderModalResults(items) {
    const container = document.getElementById('modalMovieSearchResults');
    if (!container) return;

    let filtered = items;
    if (modalState.activeFilter === 'custom') {
      filtered = items.filter(m => m.is_custom);
    } else if (modalState.activeFilter === 'cinema') {
      filtered = items.filter(m => m.is_cinema);
    } else if (modalState.activeFilter === 'online') {
      filtered = items.filter(m => !m.is_custom && !m.is_cinema);
    }

    if (!filtered.length) {
      container.innerHTML = `
        <div style="text-align: center; padding: 35px 20px; color: var(--text-muted, #78716c); font-size: 13px;">
          <i data-lucide="film" style="width: 24px; height: 24px; margin-bottom: 8px; opacity: 0.5;"></i>
          <div>Không tìm thấy bộ phim nào phù hợp với bộ lọc hiện tại.</div>
        </div>
      `;
      renderIcons(container);
      return;
    }

    const currentItem = modalState.itemIndex !== null ? currentItems[modalState.itemIndex] : null;
    const currentSlug = currentItem ? currentItem.movie_slug : null;

    container.innerHTML = filtered.map((movie, idx) => {
      const isSelected = currentSlug && currentSlug === movie.slug;
      const poster = movie.poster_url || movie.thumb_url || '';
      const rawImgUrl = rawPosterUrl(poster);
      const imgUrl = thumbUrl(rawImgUrl, 96);
      
      let badgeHtml = '';
      if (movie.is_custom) {
        badgeHtml += `<span style="background: linear-gradient(135deg, #f59e0b, #ef4444); color: #fff; font-size: 10px; font-weight: 800; padding: 2px 6px; border-radius: 4px; letter-spacing: 0.3px;">⚡ BẢN R2 VIP</span>`;
      }
      if (movie.is_cinema) {
        badgeHtml += `<span style="background: #e11d48; color: #fff; font-size: 10px; font-weight: 800; padding: 2px 6px; border-radius: 4px;">🎬 PHIM RẠP</span>`;
      }
      if (movie.quality) {
        badgeHtml += `<span style="background: var(--bg-secondary, #faf7f2); border: 1px solid var(--border-default, #e7e0d3); color: var(--text-secondary, #44403c); font-size: 10px; font-weight: 600; padding: 1px 6px; border-radius: 4px;">${movie.quality}</span>`;
      }
      if (movie.year) {
        badgeHtml += `<span style="background: var(--bg-secondary, #faf7f2); border: 1px solid var(--border-default, #e7e0d3); color: var(--text-muted, #78716c); font-size: 10px; padding: 1px 5px; border-radius: 4px;">${movie.year}</span>`;
      }

      return `
        <div class="modal-movie-card trends-modal-movie-card ${isSelected ? 'is-selected' : ''}" onclick="window.TrendsAdmin.selectMovieForTrend(${idx})">
          <div style="display: flex; align-items: center; gap: 12px; min-width: 0; flex: 1;">
            <img src="${escapeAttr(imgUrl)}" data-original-url="${escapeAttr(rawImgUrl)}" alt="${escapeAttr(movie.name)}" loading="lazy" decoding="async" style="width: 38px; height: 54px; object-fit: cover; border-radius: 6px; border: 1px solid var(--border-default, #e7e0d3); flex-shrink: 0; background: #1a1e29;" onerror="this.onerror=null;this.src='${FALLBACK_POSTER}'" />
            <div style="min-width: 0; flex: 1;">
              <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 3px;">
                <span style="font-size: 14px; font-weight: 700; color: var(--text-primary, #1c1917); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
                  ${escapeAttr(movie.name)}
                </span>
                ${badgeHtml}
              </div>
              <div style="font-size: 12px; color: var(--text-muted, #78716c); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
                ${escapeAttr(movie.origin_name || movie.slug)}
              </div>
            </div>
          </div>

          <div style="flex-shrink: 0;">
            <button type="button" class="btn ${isSelected ? 'btn-primary' : 'btn-outline'} btn-xs" style="font-size: 11px; font-weight: 600; padding: 6px 12px; border-radius: 7px; pointer-events: none; background: ${isSelected ? '#f97316' : 'var(--bg-secondary, #faf7f2)'}; border-color: ${isSelected ? '#ea580c' : 'var(--border-default, #e7e0d3)'}; color: ${isSelected ? '#ffffff' : 'var(--text-primary, #1c1917)'};">
              ${isSelected ? '✓ Đang chọn' : '+ Chọn Phim'}
            </button>
          </div>
        </div>
      `;
    }).join('');

    renderIcons(container);
  }

  async function selectMovieForTrend(resultIndex) {
    if (modalState.itemIndex === null || !currentItems[modalState.itemIndex]) return;
    
    let filtered = modalState.rawResults;
    if (modalState.activeFilter === 'custom') {
      filtered = filtered.filter(m => m.is_custom);
    } else if (modalState.activeFilter === 'cinema') {
      filtered = filtered.filter(m => m.is_cinema);
    } else if (modalState.activeFilter === 'online') {
      filtered = filtered.filter(m => !m.is_custom && !m.is_cinema);
    }

    const movie = filtered[resultIndex];
    if (!movie) return;

    const idx = modalState.itemIndex;
    const currentItem = currentItems[idx];

    currentItem.movie_slug = movie.slug;
    currentItem.movie_name = movie.name;
    currentItem.poster_url = movie.poster_url || movie.thumb_url || '';
    currentItem.thumb_url = movie.thumb_url || movie.poster_url || '';
    currentItem.year = movie.year ? String(movie.year) : '';
    currentItem.quality = movie.quality ? String(movie.quality) : '';
    currentItem.lang = movie.lang ? String(movie.lang) : '';
    currentItem.is_custom = !!movie.is_custom;
    currentItem.is_momo = !!movie.is_cinema;

    // Cache locally
    movieCache.set('slug:' + movie.slug, movie);
    rowMatchMap.set(idx, movie);

    // Update cell directly
    const cell = document.getElementById(`movieMatchCell-${idx}`);
    if (cell) {
      renderSingleMatchCell(cell, movie, idx, currentItem);
    }

    if (idx === activePreviewIndex) {
      updatePreviewCard(movie, currentItem.traffic, idx);
    }

    closeAssignModal();
    syncTextareaFromCurrentItems();
    updateKpis();

    showToast(`✅ Đã gán phim "${movie.name}" thành công! Đang đồng bộ...`, 'success');
    await saveAll(true);
    showToast(`🔥 Đã lưu và đồng bộ "${movie.name}" lên Web, Mobile & Smart TV!`, 'success');
  }

  async function removeAssignedMovie() {
    if (modalState.itemIndex === null || !currentItems[modalState.itemIndex]) return;
    const idx = modalState.itemIndex;
    const currentItem = currentItems[idx];

    delete currentItem.movie_slug;
    delete currentItem.movie_name;
    delete currentItem.poster_url;
    delete currentItem.thumb_url;
    delete currentItem.year;
    delete currentItem.quality;
    delete currentItem.lang;
    delete currentItem.is_custom;
    delete currentItem.is_momo;

    const cell = document.getElementById(`movieMatchCell-${idx}`);
    if (cell) {
      const movie = await resolveMovie(currentItem);
      renderSingleMatchCell(cell, movie, idx, currentItem);
    }

    closeAssignModal();
    syncTextareaFromCurrentItems();
    updateKpis();

    showToast('Đã gỡ gán phim và khôi phục tự động tìm kiếm.', 'info');
    await saveAll(true);
  }

  function assignMovie(index) {
    openAssignModal(index);
  }

  let loadPromise = null;
  let loadPromiseTbody = null;
  let loadSeq = 0;

  // In-flight dedupe: concurrent callers (init + inline script + PJAX) on the same container share one request.
  function loadData() {
    const tbody = document.getElementById('trendsTableBody');
    bindTextareaEvents();
    bindModalEvents();
    if (tbody) tbody.dataset.trendsInit = '1';
    if (loadPromise && loadPromiseTbody === tbody) return loadPromise;
    const myLoadId = ++loadSeq;
    loadPromiseTbody = tbody;
    const p = loadDataImpl(tbody, myLoadId).finally(() => {
      if (loadPromise === p) {
        loadPromise = null;
        loadPromiseTbody = null;
      }
    });
    loadPromise = p;
    return p;
  }

  async function loadDataImpl(tbody, myLoadId) {
    if (tbody) {
      tbody.innerHTML = renderSkeletonRows(6);
    }

    try {
      const res = await fetch('/api/admin/trends', {
        headers: authHeaders(),
        credentials: 'same-origin'
      });
      const data = await res.json();
      if (myLoadId !== loadSeq) return;
      if (tbody && tbody.isConnected === false) return;
      if (data && data.success && Array.isArray(data.items)) {
        currentItems = data.items;
        lastSavedSnapshot = cloneItems(currentItems);
        const tvMeta = data.tvTop10Meta || null;
        const top10Count = (tvMeta && typeof tvMeta.top10Count === 'number')
          ? tvMeta.top10Count
          : computeLocalTop10Count(currentItems);
        tvSyncState = {
          top10Count,
          syncedAt: tvMeta?.syncedAt || null,
          deliveredTvCount: 0,
          hasServerMeta: Boolean(tvMeta && typeof tvMeta.top10Count === 'number')
        };
        setDirtyState(false);
        updateTvSyncUi({ state: 'synced', count: top10Count, syncedAt: tvSyncState.syncedAt });
        const timeEl = document.getElementById('kpiLastSyncTime');
        if (timeEl) timeEl.textContent = `Đồng bộ lúc ${formatSyncTime(tvSyncState.syncedAt)} · Top 10 TV (${top10Count})`;
        await renderTable();
        updateKpis();
        syncTextareaFromCurrentItems();
      } else {
        showToast(data.message || 'Không thể tải danh sách Trends', 'error');
      }
    } catch (e) {
      if (myLoadId !== loadSeq) return;
      showToast('Lỗi kết nối máy chủ: ' + e.message, 'error');
    }
  }

  function renderSingleMatchCell(cell, movie, idx, item) {
    if (!cell) return;
    rowMatchMap.set(idx, movie || null);
    const tr = cell.closest('tr');
    if (tr) tr.dataset.matched = movie ? '1' : '0';

    if (movie) {
      const poster = movie.poster_url || movie.thumb_url || item.poster_url || '';
      const rawImgUrl = rawPosterUrl(poster);
      const imgUrl = thumbUrl(rawImgUrl, 96);

      let customBadge = '';
      if (item.is_custom || movie.is_custom) {
        customBadge = `<span class="trends-tag-vip">R2 VIP</span>`;
      } else if (item.is_momo || movie.is_cinema) {
        customBadge = `<span class="trends-tag-cinema">RẠP</span>`;
      }

      cell.innerHTML = `
        <div class="trends-match-box">
          <img class="trends-match-poster" src="${escapeAttr(imgUrl)}" data-original-url="${escapeAttr(rawImgUrl)}" alt="${escapeAttr(movie.name)}" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='${FALLBACK_POSTER}'" />
          <div class="trends-match-info">
            <div class="trends-match-title-row">
              <span class="trends-match-dot" title="Đã khớp kho phim"></span>
              <span class="trends-match-name" title="${escapeAttr(movie.name)}">${escapeAttr(movie.name)}</span>
              ${customBadge}
            </div>
            <div class="trends-match-origin" title="${escapeAttr(movie.origin_name || movie.slug || '')}">
              ${escapeAttr(movie.origin_name || movie.slug || '')}${movie.year ? ` · ${escapeAttr(movie.year)}` : ''}
            </div>
          </div>
          <button type="button" data-no-preview="1" class="trends-match-swap-btn" onclick="event.stopPropagation(); window.TrendsAdmin.assignMovie(${idx})" title="Gán sang phim khác">
            <i data-lucide="edit-3"></i> Đổi
          </button>
        </div>
      `;
      if (idx === activePreviewIndex) updatePreviewCard(movie, item.traffic, idx, true);
    } else {
      cell.innerHTML = `
        <div class="trends-unmatched-row">
          <span class="trends-unmatched-badge">
            <i data-lucide="alert-circle"></i>
            <span>Chưa khớp phim</span>
          </span>
          <button type="button" data-no-preview="1" class="trends-assign-cta" onclick="event.stopPropagation(); window.TrendsAdmin.assignMovie(${idx})">
            <i data-lucide="link"></i> Gán Phim
          </button>
        </div>
      `;
      if (idx === activePreviewIndex) {
        updatePreviewCard({
          name: item.title || item.query || 'Chưa khớp phim',
          origin_name: 'Chưa khớp kho phim (bấm Đổi Phim để gán)',
          poster_url: FALLBACK_POSTER
        }, item.traffic, idx, false);
      }
    }
    renderIcons(cell);
    updateKpis();
    applyTableVisibility();
  }

  let renderToken = 0;

  function applyTableVisibility() {
    const tbody = document.getElementById('trendsTableBody');
    if (!tbody) return;
    const rows = tbody.querySelectorAll('tr.trends-row');
    const q = tableSearchQuery.trim().toLowerCase();
    let visibleCount = 0;

    rows.forEach((tr) => {
      const idx = Number(tr.dataset.index);
      const item = currentItems[idx];
      const matched = tr.dataset.matched === '1' || (rowMatchMap.has(idx) ? !!rowMatchMap.get(idx) : !!(item && item.movie_slug));

      let passFilter = true;
      if (tableFilter === 'matched') passFilter = matched;
      else if (tableFilter === 'unmatched') passFilter = !matched;

      let passSearch = true;
      if (q && item) {
        const movie = rowMatchMap.get(idx);
        const hay = `${item.query || ''} ${item.title || ''} ${item.movie_name || ''} ${item.movie_slug || ''} ${movie?.name || ''} ${movie?.origin_name || ''}`.toLowerCase();
        passSearch = hay.includes(q);
      }

      const show = passFilter && passSearch;
      tr.style.display = show ? '' : 'none';
      if (show) visibleCount++;
    });

    const emptyRow = document.getElementById('trendsFilteredEmptyRow');
    const footerEl = document.getElementById('trendsFooterSummary');
    if (footerEl) {
      footerEl.innerHTML = `Hiển thị <strong>${visibleCount} / ${currentItems.length}</strong> từ khóa · Kéo thả biểu tượng ⋮⋮ để sắp xếp Slider`;
    }
    if (rows.length > 0 && visibleCount === 0) {
      if (!emptyRow) {
        const tr = document.createElement('tr');
        tr.id = 'trendsFilteredEmptyRow';
        tr.innerHTML = `<td colspan="5" style="text-align:center;padding:34px 20px;color:var(--text-muted, #6b6560);font-size:13px;">Không có từ khóa nào khớp với bộ lọc hiện tại.</td>`;
        tbody.appendChild(tr);
      }
    } else if (emptyRow) {
      emptyRow.remove();
    }
  }

  function bindRowDragEvents(tbody) {
    if (!tbody || tbody._dragBound) return;
    tbody._dragBound = true;

    tbody.addEventListener('pointerdown', (e) => {
      const handle = e.target.closest('.trends-drag-handle');
      const tr = e.target.closest('tr.trends-row');
      if (tr) tr.setAttribute('draggable', handle ? 'true' : 'false');
    });

    tbody.addEventListener('dragstart', (e) => {
      const tr = e.target.closest('tr.trends-row');
      if (!tr || tr.getAttribute('draggable') !== 'true') {
        e.preventDefault();
        return;
      }
      dragSourceIndex = Number(tr.dataset.index);
      tr.classList.add('is-dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(dragSourceIndex));
      }
    });

    tbody.addEventListener('dragover', (e) => {
      if (dragSourceIndex === null) return;
      const tr = e.target.closest('tr.trends-row');
      if (!tr) return;
      e.preventDefault();
      const targetIdx = Number(tr.dataset.index);
      tbody.querySelectorAll('tr.drop-before, tr.drop-after').forEach(el => {
        if (el !== tr) el.classList.remove('drop-before', 'drop-after');
      });
      if (targetIdx === dragSourceIndex) {
        tr.classList.remove('drop-before', 'drop-after');
        return;
      }
      const rect = tr.getBoundingClientRect();
      const isBefore = e.clientY < rect.top + rect.height / 2;
      tr.classList.toggle('drop-before', isBefore);
      tr.classList.toggle('drop-after', !isBefore);
    });

    tbody.addEventListener('dragleave', (e) => {
      const tr = e.target.closest('tr.trends-row');
      if (tr && !tr.contains(e.relatedTarget)) {
        tr.classList.remove('drop-before', 'drop-after');
      }
    });

    tbody.addEventListener('drop', (e) => {
      if (dragSourceIndex === null) return;
      const tr = e.target.closest('tr.trends-row');
      if (!tr) return;
      e.preventDefault();
      const targetIdx = Number(tr.dataset.index);
      const isBefore = tr.classList.contains('drop-before');
      tbody.querySelectorAll('tr.drop-before, tr.drop-after, tr.is-dragging').forEach(el => {
        el.classList.remove('drop-before', 'drop-after', 'is-dragging');
        el.setAttribute('draggable', 'false');
      });

      const fromIdx = dragSourceIndex;
      dragSourceIndex = null;
      if (fromIdx === targetIdx) return;

      let insertIdx = isBefore ? targetIdx : targetIdx + 1;
      if (fromIdx < insertIdx) insertIdx--;
      reorderItem(fromIdx, insertIdx);
    });

    tbody.addEventListener('dragend', () => {
      dragSourceIndex = null;
      tbody.querySelectorAll('tr.drop-before, tr.drop-after, tr.is-dragging').forEach(el => {
        el.classList.remove('drop-before', 'drop-after', 'is-dragging');
        el.setAttribute('draggable', 'false');
      });
    });
  }

  function reorderItem(fromIdx, toIdx) {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= currentItems.length || toIdx >= currentItems.length) return;
    const [moved] = currentItems.splice(fromIdx, 1);
    currentItems.splice(toIdx, 0, moved);
    activePreviewIndex = toIdx;
    setDirtyState(true, 'Đã thay đổi thứ tự hiển thị — bấm Lưu để cập nhật slider');
    renderTable();
    syncTextareaFromCurrentItems();
  }

  function moveRow(index, delta) {
    const target = index + delta;
    if (target < 0 || target >= currentItems.length) return;
    reorderItem(index, target);
  }

  function pinActivePreviewToTop() {
    if (activePreviewIndex <= 0 || activePreviewIndex >= currentItems.length) {
      showToast('Phim này đang ở vị trí #1 đầu Top 10 & Slider!', 'info');
      return;
    }
    reorderItem(activePreviewIndex, 0);
    showToast('Đã đưa lên vị trí #1 Top 10 — bấm Lưu để đồng bộ Web & Smart TV.', 'success');
  }

  function assignActivePreviewRow() {
    if (currentItems[activePreviewIndex]) {
      openAssignModal(activePreviewIndex);
    }
  }

  function sortByGrowth() {
    if (currentItems.length < 2) return;
    currentItems.sort((a, b) => parseGrowthNumber(b?.traffic) - parseGrowthNumber(a?.traffic));
    activePreviewIndex = 0;
    setDirtyState(true, 'Đã sắp xếp giảm dần theo % tăng trưởng — bấm Lưu để áp dụng');
    renderTable();
    syncTextareaFromCurrentItems();
    showToast('Đã sắp xếp bảng theo % tăng trưởng cao nhất!', 'info');
  }

  function setTableFilter(filter, btn) {
    tableFilter = filter || 'all';
    document.querySelectorAll('[data-trends-filter]').forEach(el => {
      el.classList.toggle('active', el.getAttribute('data-trends-filter') === tableFilter);
    });
    applyTableVisibility();
  }

  function onTableSearch(val) {
    tableSearchQuery = val || '';
    applyTableVisibility();
  }

  function toggleUnmatchedFilter() {
    const next = tableFilter === 'unmatched' ? 'all' : 'unmatched';
    setTableFilter(next);
  }

  function focusTopGrowthRow() {
    if (!currentItems.length) return;
    let bestIdx = 0;
    let bestVal = -Infinity;
    currentItems.forEach((it, idx) => {
      const v = parseGrowthNumber(it?.traffic);
      if (v > bestVal) { bestVal = v; bestIdx = idx; }
    });
    setTableFilter('all');
    selectPreviewRow(bestIdx);
    const tr = document.querySelector(`#trendsTableBody tr[data-index="${bestIdx}"]`);
    if (tr) tr.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  async function renderTable() {
    const token = ++renderToken; // any older in-flight resolve pass becomes stale
    const tbody = document.getElementById('trendsTableBody');
    if (!tbody) return;
    bindRowDragEvents(tbody);

    rowMatchMap.clear();
    if (currentItems.length === 0) {
      activePreviewIndex = 0;
    } else if (activePreviewIndex < 0 || activePreviewIndex >= currentItems.length) {
      activePreviewIndex = 0;
    }

    if (!currentItems.length) {
      tbody.innerHTML = `
        <tr>
          <td colspan="5" style="text-align:center;padding:44px 20px;color:var(--text-muted, #6b6560);font-size:13px;">
            Chưa có từ khóa nào. Bấm <strong>"+ Thêm Dòng"</strong> ở trên hoặc dán danh sách hàng loạt ở cột bên phải.
          </td>
        </tr>
      `;
      updateKpis();
      return;
    }

    const totalLen = currentItems.length;
    tbody.innerHTML = currentItems.map((item, idx) => {
      const q = item.query || item.title || '';
      const t = item.traffic || '+100%';
      const isPreview = idx === activePreviewIndex;
      const rankClass = idx === 0 ? 'rank-1' : (idx === 1 ? 'rank-2' : (idx === 2 ? 'rank-3' : ''));
      const hasSlug = item.movie_slug ? '1' : '0';

      return `
        <tr class="trends-row ${isPreview ? 'is-preview-active' : ''}" data-index="${idx}" data-matched="${hasSlug}" draggable="false" onclick="window.TrendsAdmin.selectPreviewRow(${idx}, event)">
          <td>
            <div class="trends-rank-cell">
              <span class="trends-drag-handle" data-no-preview="1" title="Kéo thả đổi vị trí">
                <i data-lucide="grip-vertical"></i>
              </span>
              <span class="trends-rank-badge ${rankClass}" ${idx < 10 ? `title="Top #${idx + 1} APhim — tự động đồng bộ sang Smart TV"` : ''}>#${idx + 1}</span>
              <div class="trends-reorder-arrows" data-no-preview="1">
                <button type="button" class="trends-arrow-btn" ${idx === 0 ? 'disabled' : ''} onclick="event.stopPropagation(); window.TrendsAdmin.moveRow(${idx}, -1)" title="Đẩy lên">
                  <i data-lucide="chevron-up"></i>
                </button>
                <button type="button" class="trends-arrow-btn" ${idx === totalLen - 1 ? 'disabled' : ''} onclick="event.stopPropagation(); window.TrendsAdmin.moveRow(${idx}, 1)" title="Đẩy xuống">
                  <i data-lucide="chevron-down"></i>
                </button>
              </div>
            </div>
          </td>
          <td>
            <input type="text" class="trend-query-input" value="${escapeAttr(q)}" placeholder="Nhập cụm từ tìm kiếm (vd: xem phim trại buôn người)" onfocus="window.TrendsAdmin.selectPreviewRow(${idx})" oninput="window.TrendsAdmin.onFieldInput(${idx}, 'query', this.value)" onchange="window.TrendsAdmin.onFieldChange(${idx}, 'query', this.value)" />
          </td>
          <td>
            <input type="text" class="trend-traffic-input" value="${escapeAttr(t)}" placeholder="+100%" onfocus="window.TrendsAdmin.selectPreviewRow(${idx})" oninput="window.TrendsAdmin.onFieldInput(${idx}, 'traffic', this.value)" onchange="window.TrendsAdmin.onFieldChange(${idx}, 'traffic', this.value)" />
          </td>
          <td id="movieMatchCell-${idx}">
            <div style="font-size:12px;color:var(--text-muted, #6b6560);display:flex;align-items:center;gap:6px;">
              <i data-lucide="loader-2" class="spin" style="width:13px;height:13px;color:#f97316;"></i> Đang khớp phim...
            </div>
          </td>
          <td style="text-align:center;">
            <button type="button" data-no-preview="1" class="trends-delete-btn" onclick="event.stopPropagation(); window.TrendsAdmin.deleteRow(${idx})" title="Xóa từ khóa">
              <i data-lucide="trash-2"></i>
            </button>
          </td>
        </tr>
      `;
    }).join('');

    renderIcons(tbody);
    updateKpis();
    applyTableVisibility();

    // Async resolve movie matching: max 5 in flight, aborted when re-rendered
    const snapshot = currentItems.slice();
    const isStale = () => token !== renderToken || tbody.isConnected === false;
    runPool(snapshot, RESOLVE_CONCURRENCY, async (item, idx) => {
      if (isStale()) return;
      const movie = await resolveMovie(item);
      if (isStale()) return;
      const cell = document.getElementById(`movieMatchCell-${idx}`);
      if (!cell || cell.isConnected === false) return;
      renderSingleMatchCell(cell, movie, idx, item); // icons scoped to this cell only
    }, isStale).catch((e) => console.warn('[TrendsAdmin] resolve pass error:', e));
  }

  function selectPreviewRow(idx, ev) {
    if (ev && ev.target && ev.target.closest && ev.target.closest('[data-no-preview="1"]')) return;
    if (typeof idx !== 'number' || idx < 0 || idx >= currentItems.length) return;

    activePreviewIndex = idx;
    document.querySelectorAll('#trendsTableBody tr[data-index]').forEach((tr) => {
      tr.classList.toggle('is-preview-active', Number(tr.dataset.index) === idx);
    });

    const item = currentItems[idx];
    const matchedMovie = rowMatchMap.get(idx);
    if (matchedMovie) {
      updatePreviewCard(matchedMovie, item.traffic, idx, true);
    } else if (item) {
      updatePreviewCard({
        name: item.movie_name || item.title || item.query || 'Chưa đặt tên',
        origin_name: item.origin_name || item.movie_slug || 'Đang kiểm tra / Chưa khớp kho phim',
        poster_url: item.poster_url || item.thumb_url || FALLBACK_POSTER
      }, item.traffic, idx, !!item.movie_slug);
    }
  }

  function updatePreviewCard(movie, traffic, rowIdx = activePreviewIndex, isMatched = true) {
    if (!movie) return;
    const poster = movie.poster_url || movie.thumb_url || '';
    const rawImgUrl = rawPosterUrl(poster);
    const imgUrl = thumbUrl(rawImgUrl, 300);
    const imgEl = document.getElementById('previewCardPoster');
    const titleVi = document.getElementById('previewCardTitleVi');
    const titleEn = document.getElementById('previewCardTitleEn');
    const rowBadge = document.getElementById('previewCardRowBadge');
    const hintTraffic = document.getElementById('previewCardHintTraffic');
    const metaName = document.getElementById('previewMetaName');
    const metaOrigin = document.getElementById('previewMetaOrigin');
    const metaStatus = document.getElementById('previewMetaStatus');
    const epBadge = document.getElementById('previewCardEpBadge');
    const displayTraffic = traffic || '+100%';

    if (imgEl) {
      imgEl.setAttribute('loading', 'lazy');
      imgEl.setAttribute('decoding', 'async');
      imgEl.dataset.originalUrl = rawImgUrl;
      imgEl.src = imgUrl;
    }
    if (titleVi) titleVi.textContent = movie.name || 'Chưa đặt tên';
    if (titleEn) {
      titleEn.innerHTML = `<span style="color:#ff6a00;font-weight:700;">🔥 ${escapeAttr(displayTraffic)}</span> ${escapeAttr(movie.origin_name || '')}`;
    }
    if (rowBadge) rowBadge.textContent = `Dòng #${Number(rowIdx) + 1}`;
    if (hintTraffic) hintTraffic.textContent = `🔥 ${displayTraffic}`;
    if (metaName) metaName.textContent = movie.name || 'Chưa đặt tên';
    if (metaOrigin) metaOrigin.textContent = movie.origin_name || movie.slug || '—';
    if (epBadge) epBadge.textContent = movie.quality || 'Full';
    if (metaStatus) {
      metaStatus.classList.toggle('is-unmatched', !isMatched);
      metaStatus.innerHTML = isMatched
        ? `<i data-lucide="check-circle-2" style="width:13px;height:13px;"></i><span>Đã khớp kho phim</span>`
        : `<i data-lucide="alert-triangle" style="width:13px;height:13px;"></i><span>Chưa khớp — bấm Đổi Phim</span>`;
      renderIcons(metaStatus);
    }
  }

  function updateKpis() {
    const kpiTotal = document.getElementById('kpiTotalKeywords');
    const kpiMax = document.getElementById('kpiMaxGrowth');
    const kpiMovie = document.getElementById('kpiMaxMovie');
    const kpiMatched = document.getElementById('kpiMatchedCount');
    const kpiMatchedBar = document.getElementById('kpiMatchedBar');
    const kpiUnmatchedChip = document.getElementById('kpiUnmatchedChip');
    const segAll = document.getElementById('segCountAll');
    const segMatched = document.getElementById('segCountMatched');
    const segUnmatched = document.getElementById('segCountUnmatched');

    const len = currentItems.length;
    if (kpiTotal) kpiTotal.textContent = String(len);
    if (segAll) segAll.textContent = String(len);

    if (len > 0) {
      let topItem = currentItems[0];
      let topVal = -Infinity;
      let matchedCount = 0;

      for (let i = 0; i < len; i++) {
        const it = currentItems[i];
        const v = parseGrowthNumber(it?.traffic);
        if (v > topVal) {
          topVal = v;
          topItem = it;
        }
        if (rowMatchMap.has(i)) {
          if (rowMatchMap.get(i)) matchedCount++;
        } else if (it && it.movie_slug) {
          matchedCount++;
        }
      }

      const unmatchedCount = Math.max(0, len - matchedCount);
      const pct = Math.round((matchedCount / len) * 100);

      if (kpiMax) kpiMax.textContent = topItem.traffic || '+100%';
      if (kpiMovie) kpiMovie.textContent = topItem.movie_name || topItem.title || topItem.query || '';
      if (kpiMatched) kpiMatched.textContent = `${matchedCount} / ${len}`;
      if (kpiMatchedBar) kpiMatchedBar.style.width = `${pct}%`;
      if (kpiUnmatchedChip) {
        kpiUnmatchedChip.style.display = unmatchedCount > 0 ? 'inline-flex' : 'none';
        kpiUnmatchedChip.textContent = `${unmatchedCount} chưa khớp`;
      }
      if (segMatched) segMatched.textContent = String(matchedCount);
      if (segUnmatched) segUnmatched.textContent = String(unmatchedCount);
    } else {
      if (kpiMax) kpiMax.textContent = '—';
      if (kpiMovie) kpiMovie.textContent = 'Chưa có từ khóa';
      if (kpiMatched) kpiMatched.textContent = '0 / 0';
      if (kpiMatchedBar) kpiMatchedBar.style.width = '0%';
      if (kpiUnmatchedChip) kpiUnmatchedChip.style.display = 'none';
      if (segMatched) segMatched.textContent = '0';
      if (segUnmatched) segUnmatched.textContent = '0';
    }

    if (!isSyncingTv && (isDirty || !tvSyncState.hasServerMeta)) {
      updateTvSyncUi({ state: isDirty ? 'pending' : 'synced' });
    }
  }

  function syncTextareaFromCurrentItems() {
    const textarea = document.getElementById('bulkPasteTextarea');
    if (!textarea || document.activeElement === textarea) {
      updateBulkLineCounter();
      return;
    }
    textarea.value = currentItems.map(it => `${it.query || it.title || ''} | ${it.traffic || '+100%'}`).join('\n');
    updateBulkLineCounter();
  }

  function clearBulkTextarea() {
    const textarea = document.getElementById('bulkPasteTextarea');
    if (textarea) {
      textarea.value = '';
      textarea.focus();
    }
    updateBulkLineCounter();
    showBulkSummary('');
  }

  function discardUnsaved() {
    currentItems = cloneItems(lastSavedSnapshot);
    activePreviewIndex = 0;
    setDirtyState(false);
    showBulkSummary('');
    renderTable();
    syncTextareaFromCurrentItems();
    showToast('Đã hoàn tác về bản đồng bộ gần nhất.', 'info');
  }

  let fieldInputDebounce = null;
  function onFieldInput(index, field, val) {
    if (!currentItems[index]) return;
    currentItems[index][field] = val;
    if (field === 'query') {
      currentItems[index].title = cleanKeyword(val);
    }
    setDirtyState(true);
    syncTextareaFromCurrentItems();
    updateKpis();

    if (field === 'traffic' && index === activePreviewIndex) {
      const matched = rowMatchMap.get(index);
      if (matched) {
        updatePreviewCard(matched, val, index, true);
      } else {
        const it = currentItems[index];
        updatePreviewCard({
          name: it.movie_name || it.title || it.query || 'Chưa đặt tên',
          origin_name: it.origin_name || it.movie_slug || 'Chưa khớp kho phim',
          poster_url: it.poster_url || it.thumb_url || FALLBACK_POSTER
        }, val, index, !!it.movie_slug);
      }
    }

    if (field === 'query') {
      clearTimeout(fieldInputDebounce);
      const token = renderToken;
      fieldInputDebounce = setTimeout(async () => {
        if (token !== renderToken) return;
        const item = currentItems[index];
        if (!item) return;
        const cell = document.getElementById(`movieMatchCell-${index}`);
        if (!cell || cell.isConnected === false) return;
        const movie = await resolveMovie(item);
        if (token !== renderToken || cell.isConnected === false) return;
        renderSingleMatchCell(cell, movie, index, item);
      }, 400);
    }
  }

  function onFieldChange(index, field, val) {
    if (!currentItems[index]) return;
    const trimmed = val.trim();
    currentItems[index][field] = trimmed;
    setDirtyState(true);
    if (field === 'traffic' && index === activePreviewIndex) {
      const matched = rowMatchMap.get(index);
      if (matched) {
        updatePreviewCard(matched, trimmed, index, true);
      } else {
        const it = currentItems[index];
        updatePreviewCard({
          name: it.movie_name || it.title || it.query || 'Chưa đặt tên',
          origin_name: it.origin_name || it.movie_slug || 'Chưa khớp kho phim',
          poster_url: it.poster_url || it.thumb_url || FALLBACK_POSTER
        }, trimmed, index, !!it.movie_slug);
      }
    }
    if (field === 'query') {
      currentItems[index].title = cleanKeyword(trimmed);
      const token = renderToken;
      const targetItem = currentItems[index];
      resolveMovie(targetItem).then(movie => {
        if (token !== renderToken || currentItems[index] !== targetItem) return;
        const cell = document.getElementById(`movieMatchCell-${index}`);
        if (cell && cell.isConnected !== false) {
          renderSingleMatchCell(cell, movie, index, targetItem);
        }
      });
    }
    syncTextareaFromCurrentItems();
    updateKpis();
  }

  function addNewRow() {
    setTableFilter('all');
    const searchInput = document.getElementById('trendsTableSearch');
    if (searchInput && searchInput.value) {
      searchInput.value = '';
      tableSearchQuery = '';
    }
    currentItems.push({
      query: '',
      title: '',
      traffic: '+100%'
    });
    activePreviewIndex = currentItems.length - 1;
    setDirtyState(true, 'Đã thêm từ khóa mới — nhập tên phim rồi bấm Lưu');
    renderTable();
    updateKpis();
    syncTextareaFromCurrentItems();

    setTimeout(() => {
      const inputs = document.querySelectorAll('.trend-query-input');
      if (inputs.length) {
        const last = inputs[inputs.length - 1];
        last.focus();
        last.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 50);
  }

  async function deleteRow(index) {
    if (typeof index !== 'number' || index < 0 || index >= currentItems.length) return;
    const target = currentItems[index];
    const label = target?.movie_name || target?.query || target?.title || '';
    if (label && window.AdminUI && typeof window.AdminUI.confirm === 'function') {
      const ok = await window.AdminUI.confirm({
        title: 'Xóa từ khóa Trends?',
        message: `Bạn có chắc muốn gỡ "${label}" (vị trí #${index + 1}) khỏi slider Google Trends 24h không?`,
        confirmText: 'Xóa & Đồng bộ',
        cancelText: 'Giữ lại',
        danger: true
      });
      if (!ok) return;
    }
    currentItems.splice(index, 1);
    if (activePreviewIndex >= currentItems.length) {
      activePreviewIndex = Math.max(0, currentItems.length - 1);
    }
    renderTable();
    updateKpis();
    syncTextareaFromCurrentItems();
    showToast('Đã xóa 1 từ khóa và tự động đồng bộ Web, Mobile & Smart TV!', 'info');
    await saveAll(true);
  }

  function parseTrendsInput(raw) {
    if (!raw || !raw.trim()) return [];
    
    // Loại bỏ ký tự ẩn / bidi / LRM (\u200E) do Google Trends tự chèn vào số %
    const cleanRaw = raw.replace(/[\u200B-\u200D\uFEFF\u200E\u200F\u202A-\u202E]/g, '');
    const rawLines = cleanRaw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const results = [];

    // Lọc bỏ các dòng thừa: Số thứ tự (1, 2...), từ icon điều hướng (north, south...)
    const lines = [];
    for (const l of rawLines) {
      if (/^\d+$/.test(l)) continue;
      if (/^(north|south|arrow_upward|arrow_downward|more_vert|arrow)$/i.test(l)) continue;
      lines.push(l);
    }

    // 1. Trường hợp copy bảng dạng TSV (tab-separated)
    const hasTabs = lines.some(l => l.includes('\t'));
    if (hasTabs) {
      for (const line of lines) {
        if (line.includes('\t')) {
          const parts = line.split('\t').map(p => p.trim()).filter(Boolean);
          let query = '';
          let traffic = '';
          for (const part of parts) {
            if (/^(\+|-)?\d+[%+]?$/.test(part) || /đột phá|đột biến|breakout/i.test(part)) {
              traffic = part;
            } else if (!/^\d+$/.test(part) && !/^(north|south|arrow.*|more_vert)$/i.test(part)) {
              query = part;
            }
          }
          if (query) {
            results.push({
              query,
              title: cleanKeyword(query),
              traffic: traffic ? (traffic.startsWith('+') || traffic.includes('%') ? traffic : '+' + traffic) : '+100%'
            });
          }
        }
      }
      if (results.length > 0) return results;
    }

    // 2. Parser thông minh xử lý mọi định dạng (dòng xen kẽ, dòng lỗi +250% | +100%, có '=>', hoặc tuần tự)
    for (let i = 0; i < lines.length; i++) {
      let line = lines[i];

      let query = line;
      let traffic = '';

      // Dạng chứa '=>' (ví dụ: '5. Cô Đi Mà Lấy Chồng Tôi (Bản Nhật) (slug) => +80% | +100%')
      if (line.includes('=>')) {
        const parts = line.split('=>');
        query = parts[0].trim();
        const right = parts[1].trim();
        const trafMatch = right.match(/(\+|-)?\d+[%+]?/);
        if (trafMatch) traffic = trafMatch[0];
      } else if (line.includes('|')) {
        const parts = line.split('|').map(s => s.trim());
        // Nếu vế trái là chỉ số tăng trưởng lẻ: '+250% | +100%'
        if (/^(\+|-)?\d+[%+]?$/.test(parts[0]) || /^(đột phá|đột biến|breakout)$/i.test(parts[0])) {
          if (results.length > 0) {
            results[results.length - 1].traffic = parts[0].includes('%') ? parts[0] : (parts[0].startsWith('+') ? parts[0] + '%' : '+' + parts[0] + '%');
          }
          continue;
        }
        query = parts[0];
        traffic = parts[1];
      } else if (/^(\+|-)?\d+[%+]?$/.test(line) || /^(đột phá|đột biến|breakout)$/i.test(line)) {
        if (results.length > 0) {
          results[results.length - 1].traffic = line.includes('%') ? line : (line.startsWith('+') ? line + '%' : '+' + line + '%');
        }
        continue;
      }

      // Làm sạch số thứ tự ở đầu (ví dụ: '5. ' hoặc '10\t') và slug trong ngoặc đơn
      let cleanQ = query.replace(/^\d+[\.\s\t]+/, '').trim();
      cleanQ = cleanQ.replace(/\s*\([a-z0-9\-_]+\)\s*/gi, ' ').trim();

      if (cleanQ) {
        results.push({
          query: cleanQ,
          title: cleanKeyword(cleanQ),
          traffic: traffic ? (traffic.includes('%') ? traffic : '+' + traffic + '%') : '+100%'
        });
      }
    }

    return results;
  }

  async function applyBulkPaste() {
    if (isBulkProcessing) return;
    console.log('[TrendsAdmin] applyBulkPaste initiated');
    const btn = document.getElementById('btnBulkCheck');
    const textarea = document.getElementById('bulkPasteTextarea');
    if (!textarea) return;
    const raw = textarea.value.trim();
    if (!raw) {
      showToast('Vui lòng dán danh sách từ khóa trước!', 'warning');
      return;
    }

    isBulkProcessing = true;
    const originalText = btn ? btn.innerHTML : '';
    try {
      const parsed = parseTrendsInput(raw);
      console.log('[TrendsAdmin] Parsed items count:', parsed.length, parsed);
      if (!parsed.length) {
        showToast('Không tìm thấy từ khóa hợp lệ nào!', 'error');
        return;
      }

      if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i data-lucide="loader-2" class="spin"></i> Đang lọc phim & khử trùng...';
        renderIcons(btn);
      }

      // Tự động bóc tách: Lọc bỏ từ khóa rác & loại bỏ phim bị trùng lặp
      const { cleanList, removedJunk, removedDuplicates } = await filterAndDeduplicateTrends(parsed);

      if (!cleanList.length) {
        showToast('Không tìm thấy bộ phim hợp lệ nào trong danh sách!', 'warning');
        return;
      }

      currentItems = cleanList;
      activePreviewIndex = 0;
      setDirtyState(true, `Đã lọc ${cleanList.length} phim chuẩn — bấm Lưu để đồng bộ trang chủ`);
      await renderTable();
      updateKpis();

      // Cập nhật lại textarea đúng danh sách các phim chuẩn đã được chọn lọc
      textarea.value = cleanList.map(item => `${item.query} | ${item.traffic}`).join('\n');
      updateBulkLineCounter();

      let toastMsg = `✓ Đã lọc ${cleanList.length} phim chuẩn`;
      if (removedJunk.length > 0) {
        toastMsg += ` · Loại ${removedJunk.length} từ chung`;
      }
      if (removedDuplicates.length > 0) {
        toastMsg += ` · Bỏ ${removedDuplicates.length} trùng`;
      }
      showBulkSummary(toastMsg + ' (chưa lưu ra trang chủ)');
      showToast(toastMsg + ' — bấm Lưu để đồng bộ!', 'success');
    } catch (err) {
      console.error('[TrendsAdmin] Lỗi applyBulkPaste:', err);
      showToast('Lỗi phân tích: ' + err.message, 'error');
    } finally {
      isBulkProcessing = false;
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = originalText;
        renderIcons(btn);
      }
    }
  }

  async function applyAndSaveBulk() {
    if (isBulkProcessing) return;
    console.log('[TrendsAdmin] applyAndSaveBulk initiated');
    const btn = document.getElementById('btnBulkSyncNow');
    const textarea = document.getElementById('bulkPasteTextarea');
    if (!textarea) return;
    const raw = textarea.value.trim();
    if (!raw) {
      showToast('Vui lòng dán danh sách từ khóa trước!', 'warning');
      return;
    }

    isBulkProcessing = true;
    const originalText = btn ? btn.innerHTML : '';
    try {
      const parsed = parseTrendsInput(raw);
      console.log('[TrendsAdmin] Parsed items count:', parsed.length, parsed);
      if (!parsed.length) {
        showToast('Không tìm thấy từ khóa hợp lệ nào!', 'error');
        return;
      }

      if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i data-lucide="loader-2" class="spin"></i> Đang lọc phim & kiểm tra...';
        renderIcons(btn);
      }

      // Tự động bóc tách: Lọc bỏ từ khóa rác & loại bỏ phim bị trùng lặp
      const { cleanList, removedJunk, removedDuplicates } = await filterAndDeduplicateTrends(parsed);

      if (!cleanList.length) {
        showToast('Không tìm thấy bộ phim hợp lệ nào trong danh sách!', 'warning');
        return;
      }

      currentItems = cleanList;
      activePreviewIndex = 0;
      await renderTable();
      updateKpis();

      // Cập nhật lại textarea đúng danh sách các phim chuẩn đã được chọn lọc
      textarea.value = cleanList.map(item => `${item.query} | ${item.traffic}`).join('\n');
      updateBulkLineCounter();

      if (btn) {
        btn.innerHTML = '<i data-lucide="loader-2" class="spin"></i> Đang lưu & đồng bộ Web + Smart TV...';
        renderIcons(btn);
      }

      const saveData = await saveAll(true);
      const syncedTop10 = Number(saveData?.top10Count ?? tvSyncState.top10Count) || Math.min(10, cleanList.length);

      let toastMsg = `🔥 Đã lọc & đồng bộ ${cleanList.length} phim chuẩn (Top 10: ${syncedTop10} phim) lên Web, Mobile & Smart TV`;
      if (removedJunk.length > 0 || removedDuplicates.length > 0) {
        toastMsg += ` · Loại ${removedJunk.length} từ chung · Bỏ ${removedDuplicates.length} trùng`;
      }
      showBulkSummary(toastMsg);
      showToast(toastMsg, 'success');
    } catch (e) {
      console.error('[TrendsAdmin] Lỗi applyAndSaveBulk:', e);
      showToast('Lỗi đồng bộ: ' + e.message, 'error');
    } finally {
      isBulkProcessing = false;
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = originalText;
        renderIcons(btn);
      }
    }
  }

  let autoSyncDebounceTimer = null;

  function autoProcessTextarea(force = false) {
    const textarea = document.getElementById('bulkPasteTextarea');
    if (!textarea) return;
    const raw = textarea.value.trim();
    if (!raw) return;

    try {
      const parsed = parseTrendsInput(raw);
      if (parsed.length > 0) {
        // Cập nhật ngay vào bảng danh sách
        currentItems = parsed;
        renderTable();
        updateKpis();

        console.log(`[TrendsAdmin] ⚡ Tự động nhận diện ${parsed.length} từ khóa vào bảng.`);
        
        // Chuẩn hóa nhẹ nhàng nội dung nếu dán dạng bảng hoặc dòng % lẻ
        if (/north|south|\t|\n\d+\s*\n|\n\s*(\+|-)?\d+[%+]?\s*\|/i.test(raw)) {
          textarea.value = parsed.map(item => `${item.query} | ${item.traffic}`).join('\n');
        }
      }
    } catch (err) {
      console.warn('[TrendsAdmin] Auto-process warning:', err);
    }
  }

  function bindTextareaEvents() {
    const textarea = document.getElementById('bulkPasteTextarea');
    if (textarea && !textarea._hasAutoFormat) {
      textarea._hasAutoFormat = true;

      // Khi người dùng DÁN nội dung -> Tự động nhận diện và nạp ngay vào bảng sau 100ms
      textarea.addEventListener('paste', () => {
        setTimeout(() => {
          updateBulkLineCounter();
          autoProcessTextarea(true);
          setDirtyState(true, 'Đã nạp từ khóa từ ô dán — bấm Lưu để đồng bộ trang chủ');
          showToast('Đã nạp từ khóa vào bảng — bấm Lưu & Đồng Bộ để cập nhật trang chủ!', 'info');
        }, 100);
      });

      // Khi người dùng chỉnh sửa / gõ / đổi thứ tự -> Debounce 350ms tự nạp vào bảng
      textarea.addEventListener('input', () => {
        updateBulkLineCounter();
        clearTimeout(autoSyncDebounceTimer);
        autoSyncDebounceTimer = setTimeout(() => {
          autoProcessTextarea(false);
          setDirtyState(true);
        }, 350);
      });
    }

    const btnCheck = document.getElementById('btnBulkCheck');
    if (btnCheck && !btnCheck._bound) {
      btnCheck._bound = true;
      btnCheck.addEventListener('click', (e) => {
        e.preventDefault();
        applyBulkPaste();
      });
    }

    const btnSync = document.getElementById('btnBulkSyncNow');
    if (btnSync && !btnSync._bound) {
      btnSync._bound = true;
      btnSync.addEventListener('click', (e) => {
        e.preventDefault();
        applyAndSaveBulk();
      });
    }
  }

  let modalSearchDebounceTimer = null;
  function bindModalEvents() {
    const input = document.getElementById('modalSearchMovieInput');
    const clearBtn = document.getElementById('modalSearchMovieClear');
    if (input && !input._bound) {
      input._bound = true;
      input.addEventListener('input', () => {
        const val = input.value;
        if (clearBtn) clearBtn.style.display = val ? 'block' : 'none';
        clearTimeout(modalSearchDebounceTimer);
        modalSearchDebounceTimer = setTimeout(() => {
          searchMoviesForModal(val);
        }, 180);
      });

      input.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          closeAssignModal();
        } else if (e.key === 'Enter') {
          clearTimeout(modalSearchDebounceTimer);
          searchMoviesForModal(input.value);
        }
      });
    }

    const modal = document.getElementById('assignMovieTrendsModal');
    if (modal && !modal._bound) {
      modal._bound = true;
      modal.addEventListener('click', (e) => {
        if (e.target === modal) {
          closeAssignModal();
        }
      });
    }

    if (!window._trendsEscBound) {
      window._trendsEscBound = true;
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modalState.isOpen) {
          closeAssignModal();
        }
      });
    }
  }

  let isSavingInProgress = false;

  async function saveAll(silent = false) {
    if (isSavingInProgress) return null;
    const btn = document.getElementById('btnSaveTopTrends');
    const validItems = currentItems.filter(it => (it.query || it.title || it.movie_slug || '').trim().length > 0);
    if (!validItems.length) {
      if (!silent) showToast('Danh sách từ khóa không được để trống!', 'warning');
      return null;
    }

    isSavingInProgress = true;
    const originalHtml = btn ? btn.innerHTML : '';
    if (btn && !silent) {
      btn.disabled = true;
      btn.innerHTML = '<i data-lucide="loader-2" class="spin"></i> Đang đồng bộ...';
      renderIcons(btn);
    }
    updateTvSyncUi({ state: 'syncing' });

    try {
      const res = await fetch('/api/admin/trends', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'same-origin',
        body: JSON.stringify({ items: validItems })
      });
      const data = await res.json();
      if (res.ok && data && data.success) {
        currentItems = data.items || validItems;
        lastSavedSnapshot = cloneItems(currentItems);
        const top10Count = Number(
          data.top10Count ?? data.tvTop10Meta?.top10Count ?? computeLocalTop10Count(currentItems)
        ) || 0;
        const syncedAt = data.syncedAt || data.tvTop10Meta?.syncedAt || new Date().toISOString();
        const deliveredTvCount = Number(data.deliveredTvCount) || 0;
        tvSyncState = {
          top10Count,
          syncedAt,
          deliveredTvCount,
          hasServerMeta: true
        };
        setDirtyState(false);
        updateTvSyncUi({
          state: 'synced',
          count: top10Count,
          syncedAt,
          deliveredTvCount,
          justSynced: true
        });
        if (!silent) {
          showToast(
            data.message || `Đã lưu và đồng bộ Top 10 APhim (${top10Count} phim) lên Web, Mobile & Smart TV!`,
            'success'
          );
        }
        const timeEl = document.getElementById('kpiLastSyncTime');
        if (timeEl) timeEl.textContent = `Đồng bộ lúc ${formatSyncTime(syncedAt)} · Top 10 TV (${top10Count})`;
        await renderTable();
        updateKpis();
        syncTextareaFromCurrentItems();
        return data;
      } else {
        updateTvSyncUi({ state: isDirty ? 'pending' : 'synced' });
        showToast(data?.message || 'Lỗi khi lưu Google Trends (Mã ' + res.status + ')', 'error');
        return null;
      }
    } catch (e) {
      updateTvSyncUi({ state: isDirty ? 'pending' : 'synced' });
      showToast('Lỗi kết nối máy chủ: ' + e.message, 'error');
      return null;
    } finally {
      isSavingInProgress = false;
      if (btn && !silent) {
        btn.disabled = false;
        btn.innerHTML = originalHtml;
        renderIcons(btn);
      }
    }
  }

  async function syncTop10ToTv() {
    if (isSyncingTv || isSavingInProgress) return null;
    const btn = document.getElementById('btnSyncTrendsTv');
    const validItems = currentItems.filter(it => (it.query || it.title || it.movie_slug || '').trim().length > 0);
    const shouldSendDraft = isDirty && validItems.length > 0;

    isSyncingTv = true;
    const originalHtml = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i data-lucide="loader-2" class="spin"></i><span>Đang đồng bộ Smart TV...</span>';
      renderIcons(btn);
    }
    updateTvSyncUi({ state: 'syncing' });

    try {
      const payload = shouldSendDraft ? { items: validItems } : {};
      const res = await fetch('/api/admin/trends/sync-tv', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'same-origin',
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (res.ok && data && data.success) {
        const top10Count = Number(
          data.top10Count ?? data.tvTop10Meta?.top10Count ?? computeLocalTop10Count(currentItems)
        ) || 0;
        const syncedAt = data.syncedAt || data.tvTop10Meta?.syncedAt || new Date().toISOString();
        const deliveredTvCount = Number(data.deliveredTvCount) || 0;
        tvSyncState = {
          top10Count,
          syncedAt,
          deliveredTvCount,
          hasServerMeta: true
        };
        if (shouldSendDraft) {
          lastSavedSnapshot = cloneItems(currentItems);
          setDirtyState(false);
        }
        updateTvSyncUi({
          state: 'synced',
          count: top10Count,
          syncedAt,
          deliveredTvCount,
          justSynced: true
        });
        const timeEl = document.getElementById('kpiLastSyncTime');
        if (timeEl) timeEl.textContent = `Đồng bộ lúc ${formatSyncTime(syncedAt)} · Top 10 TV (${top10Count})`;
        showToast(
          `Đã đồng bộ Top 10 APhim (${top10Count} phim) lên Web, Mobile & Smart TV!`,
          'success'
        );
        return data;
      } else {
        updateTvSyncUi({ state: isDirty ? 'pending' : 'synced' });
        showToast(data?.message || 'Lỗi khi đồng bộ Top 10 lên Smart TV (Mã ' + res.status + ')', 'error');
        return null;
      }
    } catch (e) {
      updateTvSyncUi({ state: isDirty ? 'pending' : 'synced' });
      showToast('Lỗi kết nối máy chủ khi đồng bộ Smart TV: ' + e.message, 'error');
      return null;
    } finally {
      isSyncingTv = false;
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = originalHtml;
        renderIcons(btn);
      }
    }
  }

  function init() {
    const tbody = document.getElementById('trendsTableBody');
    if (!tbody) return Promise.resolve();
    // Events are bound per element (idempotent via _bound flags) so PJAX-swapped DOM is re-bound.
    bindTextareaEvents();
    bindModalEvents();
    const tvBar = document.getElementById('trendsTvSyncBar');
    if (tvBar) renderIcons(tvBar);
    if (tbody.dataset.trendsInit === '1') return loadPromise || Promise.resolve();
    // New container (direct load or PJAX entry): reset page state, then load exactly once.
    activePreviewIndex = 0;
    tableFilter = 'all';
    tableSearchQuery = '';
    isSyncingTv = false;
    tvSyncState = { top10Count: 0, syncedAt: null, deliveredTvCount: 0, hasServerMeta: false };
    setDirtyState(false);
    rowMatchMap.clear();
    modalState.isOpen = false;
    modalState.itemIndex = null;
    return loadData();
  }

  Object.assign(window.TrendsAdmin, {
    init,
    loadData,
    addNewRow,
    deleteRow,
    moveRow,
    pinActivePreviewToTop,
    assignActivePreviewRow,
    sortByGrowth,
    setTableFilter,
    onTableSearch,
    toggleUnmatchedFilter,
    focusTopGrowthRow,
    clearBulkTextarea,
    discardUnsaved,
    onFieldChange,
    onFieldInput,
    selectPreviewRow,
    applyBulkPaste,
    applyAndSaveBulk,
    autoProcessTextarea,
    autoFormatTextarea: autoProcessTextarea,
    assignMovie,
    openAssignModal,
    closeAssignModal,
    clearModalSearch,
    filterModalResults,
    selectMovieForTrend,
    removeAssignedMovie,
    saveAll,
    syncTop10ToTv
  });
  window.AdminTrends = window.TrendsAdmin;

  // Fallback boot only when admin-core (which owns page init incl. PJAX) is absent.
  function fallbackBoot() {
    if (window.__aphimAdminShellInit || (window.AdminCore && typeof window.AdminCore.initCurrentAdminPage === 'function')) return;
    init();
  }
  const scheduleFallbackBoot = () => setTimeout(fallbackBoot, 0);
  if (document.readyState === 'loading' || (document.readyState !== 'complete' && document.currentScript && document.currentScript.defer)) {
    document.addEventListener('DOMContentLoaded', scheduleFallbackBoot, { once: true });
  } else {
    scheduleFallbackBoot();
  }
})();
