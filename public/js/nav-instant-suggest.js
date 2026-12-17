/**
 * APhim — Nav Instant Search Suggestion Module v8.0 (Unified Mobile Sheet + 2:3 Portrait Posters)
 * ─────────────────────────────────────────────────────────────
 * • Mobile: render kết quả trực tiếp (inline) bên trong #sofa-mobile-search-overlay (1 khối liền mạch, không tách 2 khung)
 * • Ưu tiên ảnh poster dọc (poster_url tỉ lệ 2:3) chuẩn khung 44×66px, tự động phát hiện & hoán đổi nếu nguồn trả ảnh ngang
 * • Phản hồi gõ 120fps, hỗ trợ IME tiếng Việt, AbortController + LRU Cache 0ms
 * • Tự động lưu tên phim / từ khóa vào lịch sử "Tìm kiếm gần đây" khi user chọn kết quả
 */
(function () {
    'use strict';

    const STYLE = `
        /* ── Desktop Floating Suggestion Panel Container ── */
        .ap-suggest-panel {
            position: fixed;
            z-index: 100005;
            background: rgba(18, 21, 32, 0.985);
            border: 1px solid rgba(252, 213, 118, 0.28);
            border-radius: 18px;
            overflow: hidden;
            box-shadow: 0 20px 48px rgba(0, 0, 0, 0.82), 0 0 0 1px rgba(255, 255, 255, 0.04);
            transform: translateY(4px) scale(0.992);
            opacity: 0;
            pointer-events: none;
            transition: opacity 0.14s cubic-bezier(0.22, 1, 0.36, 1), transform 0.14s cubic-bezier(0.22, 1, 0.36, 1);
            display: none;
            flex-direction: column;
            max-height: min(68vh, 490px);
            box-sizing: border-box !important;
            font-family: 'Inter', 'Be Vietnam Pro', system-ui, -apple-system, sans-serif !important;
            contain: layout style;
        }
        .ap-suggest-panel.visible {
            opacity: 1;
            transform: translateY(0) scale(1);
            pointer-events: all;
        }

        .ap-suggest-list {
            flex: 1 1 auto;
            min-height: 0;
            overflow-y: auto;
            overscroll-behavior: contain;
            scrollbar-width: none;
            -ms-overflow-style: none;
            -webkit-overflow-scrolling: touch;
        }
        .ap-suggest-list::-webkit-scrollbar {
            display: none !important;
            width: 0 !important;
            height: 0 !important;
        }

        /* ── Seamless Inline Mode inside Unified Mobile Search Sheet ── */
        #sofa-mobile-search-results {
            font-family: 'Inter', 'Be Vietnam Pro', system-ui, -apple-system, sans-serif !important;
        }
        #sofa-mobile-search-results .ap-suggest-list {
            padding: 2px 0 !important;
        }
        #sofa-mobile-search-results .ap-suggest-row {
            padding: 10px 16px !important;
            gap: 13px !important;
        }
        #sofa-mobile-search-results .ap-suggest-footer {
            padding: 13px 16px !important;
        }

        /* ── Each Suggestion Item Row ── */
        .ap-suggest-row {
            display: flex !important;
            align-items: center !important;
            gap: 12px !important;
            padding: 9px 14px !important;
            text-decoration: none !important;
            cursor: pointer !important;
            border-bottom: 1px solid rgba(255, 255, 255, 0.06) !important;
            transition: background-color 0.12s ease !important;
            background: transparent !important;
            width: 100% !important;
            box-sizing: border-box !important;
            touch-action: manipulation;
            -webkit-tap-highlight-color: transparent;
        }
        .ap-suggest-row:last-child {
            border-bottom: none !important;
        }
        .ap-suggest-row:hover,
        .ap-suggest-row:focus,
        .ap-suggest-row:active,
        .ap-suggest-row.is-active {
            background: rgba(255, 255, 255, 0.08) !important;
            outline: none !important;
        }
        .ap-suggest-row:hover .ap-suggest-title,
        .ap-suggest-row.is-active .ap-suggest-title {
            color: #fcd576 !important;
        }
        .ap-suggest-row:hover .ap-suggest-chevron,
        .ap-suggest-row.is-active .ap-suggest-chevron {
            color: #fcd576 !important;
            transform: translateX(2px);
        }
        .ap-suggest-footer.is-active {
            background: rgba(252, 213, 118, 0.14) !important;
            color: #ffffff !important;
        }
        html.light-mode .ap-suggest-row.is-active {
            background: #f3ede2 !important;
        }
        html.light-mode .ap-suggest-row.is-active .ap-suggest-title,
        html.light-mode .ap-suggest-row.is-active .ap-suggest-chevron {
            color: #b45309 !important;
        }
        html.light-mode .ap-suggest-footer.is-active {
            background: #eae2d2 !important;
            color: #92400e !important;
        }

        /* ── Exact 2:3 Portrait Poster Frame (44×66px, Radius 8px) ── */
        .ap-suggest-thumb-box {
            width: 44px !important;
            min-width: 44px !important;
            max-width: 44px !important;
            height: 66px !important;
            min-height: 66px !important;
            max-height: 66px !important;
            border-radius: 8px !important;
            overflow: hidden !important;
            flex-shrink: 0 !important;
            background: linear-gradient(135deg, #161b29 0%, #232a3e 100%) !important;
            border: 1px solid rgba(255, 255, 255, 0.11) !important;
            box-shadow: 0 2px 8px rgba(0, 0, 0, 0.32) !important;
            position: relative !important;
        }
        .ap-suggest-thumb {
            width: 100% !important;
            height: 100% !important;
            object-fit: cover !important;
            object-position: center top !important;
            display: block !important;
            opacity: 0;
            transition: opacity 0.16s ease !important;
        }
        .ap-suggest-thumb.is-loaded {
            opacity: 1 !important;
        }
        .ap-suggest-thumb.is-landscape {
            object-position: center 20% !important;
        }

        /* ── Text Info Block ── */
        .ap-suggest-info {
            flex: 1 !important;
            min-width: 0 !important;
            display: flex !important;
            flex-direction: column !important;
            gap: 3px !important;
        }
        .ap-suggest-title {
            font-size: 14px !important;
            font-weight: 700 !important;
            color: #f8fafc !important;
            white-space: nowrap !important;
            overflow: hidden !important;
            text-overflow: ellipsis !important;
            transition: color 0.12s ease !important;
            line-height: 1.3 !important;
            letter-spacing: -0.01em !important;
        }
        .ap-suggest-en {
            font-size: 12px !important;
            color: #94a3b8 !important;
            white-space: nowrap !important;
            overflow: hidden !important;
            text-overflow: ellipsis !important;
            font-weight: 400 !important;
            line-height: 1.25 !important;
        }
        .ap-suggest-meta-row {
            display: flex !important;
            align-items: center !important;
            flex-wrap: nowrap !important;
            gap: 5px !important;
            font-size: 11px !important;
            color: #94a3b8 !important;
            margin-top: 2px !important;
            font-weight: 500 !important;
            overflow: hidden !important;
        }
        .ap-suggest-meta-text {
            white-space: nowrap !important;
            overflow: hidden !important;
            text-overflow: ellipsis !important;
        }
        .ap-suggest-meta-dot {
            opacity: 0.45 !important;
            flex-shrink: 0 !important;
        }
        .ap-suggest-badge {
            font-size: 9.5px !important;
            font-weight: 800 !important;
            padding: 1.5px 6px !important;
            border-radius: 5px !important;
            background: rgba(252, 213, 118, 0.14) !important;
            color: #fcd576 !important;
            border: 1px solid rgba(252, 213, 118, 0.3) !important;
            text-transform: uppercase !important;
            line-height: 1.25 !important;
            flex-shrink: 0 !important;
            letter-spacing: 0.02em !important;
        }
        .ap-suggest-chevron {
            width: 15px !important;
            height: 15px !important;
            color: rgba(148, 163, 184, 0.48) !important;
            flex-shrink: 0 !important;
            transition: transform 0.14s ease, color 0.14s ease !important;
        }

        /* ── Lightweight Skeleton & Empty States ── */
        .ap-suggest-skel-row {
            display: flex !important;
            align-items: center !important;
            gap: 13px !important;
            padding: 10px 16px !important;
            border-bottom: 1px solid rgba(255, 255, 255, 0.05) !important;
        }
        .ap-suggest-skel-thumb {
            width: 44px !important;
            height: 66px !important;
            border-radius: 8px !important;
            background: rgba(255, 255, 255, 0.08) !important;
            flex-shrink: 0 !important;
        }
        .ap-suggest-skel-lines {
            flex: 1 !important;
            display: flex !important;
            flex-direction: column !important;
            gap: 7px !important;
        }
        .ap-suggest-skel-bar {
            height: 11px !important;
            border-radius: 6px !important;
            background: rgba(255, 255, 255, 0.08) !important;
        }
        .ap-suggest-empty {
            padding: 22px 16px !important;
            text-align: center !important;
            font-size: 13px !important;
            color: #94a3b8 !important;
            font-weight: 500 !important;
        }

        /* ── Pinned "View All Results" Footer Row ── */
        .ap-suggest-footer {
            flex-shrink: 0 !important;
            display: flex !important;
            align-items: center !important;
            justify-content: center !important;
            gap: 7px !important;
            padding: 12px 16px !important;
            font-size: 13px !important;
            font-weight: 700 !important;
            color: #fcd576 !important;
            background: rgba(255, 255, 255, 0.035) !important;
            border-top: 1px solid rgba(255, 255, 255, 0.07) !important;
            text-decoration: none !important;
            cursor: pointer !important;
            transition: background-color 0.12s ease, color 0.12s ease !important;
            text-align: center !important;
            touch-action: manipulation;
        }
        .ap-suggest-footer:hover,
        .ap-suggest-footer:active {
            background: rgba(252, 213, 118, 0.14) !important;
            color: #ffffff !important;
        }

        /* ── Desktop Backdrop ── */
        .ap-suggest-backdrop {
            position: fixed;
            inset: 0;
            z-index: 100004;
            background: transparent;
            display: none;
        }
        .ap-suggest-backdrop.active {
            display: block;
        }

        /* Ẩn nút X mặc định của trình duyệt trên input[type="search"] */
        .sofa-mobile-search-input-field::-webkit-search-cancel-button,
        .sofa-mobile-search-input-field::-webkit-search-decoration {
            -webkit-appearance: none !important;
            appearance: none !important;
            display: none !important;
        }
    `;

    function injectCSS() {
        if (document.getElementById('ap-nav-suggest-css')) return;
        const s = document.createElement('style');
        s.id = 'ap-nav-suggest-css';
        s.textContent = STYLE;
        document.head.appendChild(s);
    }

    // ── Smart Orientation Guard & Fallback for 2:3 Portrait Thumbnails ─────
    window.__apSuggestImgLoad = function (img) {
        if (!img) return;
        const nw = img.naturalWidth || 0;
        const nh = img.naturalHeight || 0;
        const fallback = img.getAttribute('data-fallback') || '';
        // Nếu ảnh trả về là ảnh ngang (16:9) mà ta còn URL dự phòng chưa thử -> tự đổi sang ảnh dọc
        if (nw > 0 && nh > 0 && nw > nh * 1.15 && fallback && !img.dataset.swapped) {
            img.dataset.swapped = '1';
            img.src = fallback;
            return;
        }
        if (nw > 0 && nh > 0 && nw > nh * 1.15) {
            img.classList.add('is-landscape');
        } else {
            img.classList.remove('is-landscape');
        }
        img.classList.add('is-loaded');
    };

    window.__apSuggestImgErr = function (img) {
        if (!img) return;
        const fallback = img.getAttribute('data-fallback') || '';
        if (fallback && !img.dataset.errFallbackTried && img.src !== fallback) {
            img.dataset.errFallbackTried = '1';
            img.src = fallback;
            return;
        }
        if (!img.dataset.defaultTried) {
            img.dataset.defaultTried = '1';
            img.src = '/android-chrome-512x512.png';
        }
        img.classList.add('is-loaded');
    };

    // ── Ultra Fast In-Memory LRU Cache (TTL + 0ms Prefix Filter) ───────────
    const _searchCache = new Map();
    const MAX_CACHE_SIZE = 250;
    const CACHE_TTL_MS = 5 * 60 * 1000;
    const EMPTY_CACHE_TTL_MS = 60 * 1000;
    const _activeHideFns = [];

    window.__apHideAllSuggestPanels = function () {
        _activeHideFns.forEach(fn => { try { fn(); } catch (e) {} });
    };

    function normalizeVNClient(str) {
        return String(str || '').toLowerCase()
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .replace(/[đĐ]/g, 'd')
            .replace(/[^a-z0-9\s]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function getCached(key) {
        if (!key) return null;
        const k = key.toLowerCase().trim();
        if (_searchCache.has(k)) {
            const entry = _searchCache.get(k);
            const ttl = (entry && Array.isArray(entry.items) && entry.items.length === 0) ? EMPTY_CACHE_TTL_MS : CACHE_TTL_MS;
            if (!entry || (Date.now() - entry.ts) > ttl) {
                _searchCache.delete(k);
                return null;
            }
            _searchCache.delete(k);
            _searchCache.set(k, entry);
            return entry.items;
        }
        return null;
    }

    function setCache(key, items) {
        if (!key || !Array.isArray(items)) return;
        const k = key.toLowerCase().trim();
        if (_searchCache.has(k)) {
            _searchCache.delete(k);
        } else if (_searchCache.size >= MAX_CACHE_SIZE) {
            const oldestKey = _searchCache.keys().next().value;
            _searchCache.delete(oldestKey);
        }
        _searchCache.set(k, { items, ts: Date.now() });
    }

    // Lọc tức thì 0ms từ kết quả của tiền tố ngắn hơn đã nằm trong cache (VD: "người" -> "người nhện")
    function findInstantPrefixMatches(keyword, limit = 6) {
        const clean = String(keyword || '').trim().toLowerCase();
        const normTarget = normalizeVNClient(clean);
        if (clean.length < 3 || !normTarget) return null;

        for (let len = clean.length - 1; len >= 2; len--) {
            const prefixKey = clean.slice(0, len).trim();
            if (prefixKey.length < 2) break;
            const prevItems = getCached(prefixKey);
            if (!prevItems || prevItems.length === 0) continue;

            const tokens = normTarget.split(' ').filter(Boolean);
            const filtered = prevItems.filter(m => {
                if (!m) return false;
                const hay = normalizeVNClient(`${m.name || m.title || ''} ${m.origin_name || ''} ${m.slug || ''}`);
                if (!hay) return false;
                return tokens.every(tok => hay.includes(tok));
            });
            if (filtered.length > 0) {
                return filtered.slice(0, limit);
            }
        }
        return null;
    }

    // ── API Fetch with Per-Input AbortController & Compact Suggest Mode ────
    async function fetchSearchSuggestions(keyword, limit = 6, signal = undefined) {
        if (!keyword || keyword.trim().length < 2) return [];
        const cleanKw = keyword.trim();
        const cacheKey = cleanKw.toLowerCase();

        const cached = getCached(cacheKey);
        if (cached && cached.length > 0) return cached;

        let list = [];
        let backendHealthy = false;
        try {
            const res = await fetch(
                `/api/movies/search?mode=suggest&limit=${encodeURIComponent(limit)}&keyword=${encodeURIComponent(cleanKw)}`,
                { signal, headers: { 'Accept': 'application/json' } }
            );
            if (res.ok) {
                const data = await res.json();
                if (data && data.success !== false) {
                    backendHealthy = !data.upstreamDegraded;
                    if (Array.isArray(data.items) && data.items.length > 0) {
                        list = data.items;
                    }
                }
            }
        } catch (e) {
            if (e && e.name === 'AbortError') return null;
        }

        // Fallback gọi thẳng PhimAPI khi backend báo upstreamDegraded hoặc lỗi mạng/5xx
        if (!backendHealthy && (!list || list.length === 0)) {
            try {
                const url = `https://phimapi.com/v1/api/tim-kiem?keyword=${encodeURIComponent(cleanKw)}&limit=${limit}&page=1`;
                const res = await fetch(url, { signal });
                if (res.ok) {
                    const data = await res.json();
                    list = data?.data?.items || data?.items || [];
                }
            } catch (e) {
                if (e && e.name === 'AbortError') return null;
            }
        }

        const sliced = Array.isArray(list) ? list.slice(0, limit) : [];
        // CHỈ cache kết quả có phim (tuyệt đối không cache [] để tránh kẹt "không tìm thấy" nếu mạng vừa chập chờn)
        if (sliced.length > 0) {
            setCache(cacheKey, sliced);
        }
        return sliced;
    }

    function normalizeImgUrl(url) {
        if (!url) return '';
        let raw = String(url).trim();
        if (!raw) return '';
        if (raw.startsWith('data:image')) return raw;

        raw = raw.replace(/(?:https?:\/\/[^/]+)?\/?(?:uploads\/movies\/)+(upload\/vod\/)/, '$1');
        raw = raw.replace(/^(?:uploads\/movies\/)+(upload\/vod\/)/, '$1');
        raw = raw.replace('img.ophimimg.com', 'phimimg.com').replace('img.phimapi.com', 'phimimg.com');
        raw = raw.replace('phimimg.com/uploads/movies/img/', 'oncdn.vip/img/');

        if (!raw.startsWith('http://') && !raw.startsWith('https://')) {
            const clean = raw.replace(/^\//, '');
            if (clean.startsWith('img/')) {
                raw = 'https://oncdn.vip/' + clean;
            } else if (clean.startsWith('upload/') || clean.startsWith('uploads/')) {
                raw = 'https://phimimg.com/' + clean;
            } else if (/^\d{8}-\d+\//.test(clean)) {
                raw = 'https://phimimg.com/upload/vod/' + clean;
            } else {
                raw = 'https://phimimg.com/uploads/movies/' + clean;
            }
        }

        // Ảnh TMDB trong khung nhỏ 46×68px chỉ cần w185 (siêu nét Retina 3x–4x, tải siêu nhẹ)
        if (raw.includes('image.tmdb.org/t/p/')) {
            raw = raw.replace(/image\.tmdb\.org\/t\/p\/(?:original|w1280|w780|w500)\//, 'image.tmdb.org/t/p/w185/');
        }

        return raw;
    }

    function buildImgPair(movie) {
        // Ưu tiên poster_url (ảnh dọc 2:3 chuẩn khung 46×68px), dự phòng thumb_url
        const poster = normalizeImgUrl(movie.poster_url || movie.posterUrl || '');
        const thumb = normalizeImgUrl(movie.thumb_url || movie.thumbUrl || '');
        const primary = poster || thumb || '/android-chrome-512x512.png';
        const fallback = (poster && thumb && thumb !== poster) ? thumb : '';
        return { primary, fallback };
    }

    function escapeHtml(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function buildRow(movie, keyword) {
        const { primary, fallback } = buildImgPair(movie);
        const rawTitle = movie.name || movie.title || '';
        const title = escapeHtml(rawTitle);
        const enTitle = escapeHtml(movie.origin_name || '');
        const badge = escapeHtml(movie.quality || 'FHD');
        const year = movie.year ? escapeHtml(movie.year) : '';
        const ep = movie.episode_current ? escapeHtml(movie.episode_current) : '';
        const slug = encodeURIComponent(movie.slug || '');
        const detailUrl = `/phim/${slug}`;
        const saveLabel = escapeHtml(rawTitle || keyword || '');

        return `
            <a class="ap-suggest-row" href="${detailUrl}" data-save-kw="${saveLabel}">
                <div class="ap-suggest-thumb-box">
                    <img class="ap-suggest-thumb" src="${escapeHtml(primary)}" ${fallback ? `data-fallback="${escapeHtml(fallback)}"` : ''}
                         alt="${title}" width="44" height="66" loading="eager" fetchpriority="high" decoding="async" referrerpolicy="no-referrer"
                         onload="window.__apSuggestImgLoad && window.__apSuggestImgLoad(this)"
                         onerror="window.__apSuggestImgErr && window.__apSuggestImgErr(this)" />
                </div>
                <div class="ap-suggest-info">
                    <div class="ap-suggest-title" title="${title}">${title}</div>
                    ${enTitle && enTitle !== title ? `<div class="ap-suggest-en">${enTitle}</div>` : ''}
                    <div class="ap-suggest-meta-row">
                        <span class="ap-suggest-badge">${badge}</span>
                        ${year ? `<span class="ap-suggest-meta-dot">·</span><span class="ap-suggest-meta-text">${year}</span>` : ''}
                        ${ep ? `<span class="ap-suggest-meta-dot">·</span><span class="ap-suggest-meta-text">${ep}</span>` : ''}
                    </div>
                </div>
                <svg class="ap-suggest-chevron" fill="none" stroke="currentColor" stroke-width="2.1" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"></path>
                </svg>
            </a>
        `;
    }

    function buildLoadingHTML() {
        const row = `
            <div class="ap-suggest-skel-row">
                <div class="ap-suggest-skel-thumb"></div>
                <div class="ap-suggest-skel-lines">
                    <div class="ap-suggest-skel-bar" style="width:72%;"></div>
                    <div class="ap-suggest-skel-bar" style="width:48%;height:9px;"></div>
                    <div class="ap-suggest-skel-bar" style="width:36%;height:9px;"></div>
                </div>
            </div>
        `;
        return `<div class="ap-suggest-list">${row}${row}${row}</div>`;
    }

    function attachSuggest(input) {
        if (!input || input.dataset.apSuggestAttached) return;
        input.dataset.apSuggestAttached = 'true';

        const mobileOverlay = input.closest('#sofa-mobile-search-overlay');
        const inlineHost = mobileOverlay ? document.getElementById('sofa-mobile-search-results') : null;
        const isPnSearch = !!input.closest('form[data-pn-search="1"]');

        let panel = null;
        let backdrop = null;
        if (!inlineHost) {
            panel = document.createElement('div');
            backdrop = document.createElement('div');
            panel.className = 'ap-suggest-panel';
            backdrop.className = 'ap-suggest-backdrop';
            panel.style.display = 'none';
            backdrop.style.display = 'none';
            document.body.appendChild(backdrop);
            document.body.appendChild(panel);
        }

        function getSearchContainer() {
            return input.closest('.sofa-desktop-search-form') ||
                   input.closest('.sofa-mobile-search-inner-form') ||
                   input.closest('.sofa-search-form') ||
                   input.closest('.nav-search-v2') ||
                   input.closest('.mobile-inline-search') ||
                   input.closest('.mobile-search-overlay') ||
                   input.closest('form') ||
                   input;
        }

        const container = getSearchContainer();

        function isShown() {
            if (inlineHost) {
                return !!(mobileOverlay && mobileOverlay.classList.contains('has-results'));
            }
            return !!(panel && panel.classList.contains('visible'));
        }

        function positionPanel() {
            if (inlineHost || !panel || !container) return;
            const rect = container.getBoundingClientRect();
            const exactWidth = rect.width > 240 ? Math.round(rect.width) : Math.max(Math.round(rect.width), 300);
            let leftPos = rect.left;
            const maxLeft = window.innerWidth - exactWidth - 10;
            if (leftPos > maxLeft && maxLeft > 0) {
                leftPos = Math.max(10, maxLeft);
            }
            panel.style.left = Math.max(8, Math.round(leftPos)) + 'px';
            panel.style.top = Math.round(rect.bottom + 8) + 'px';
            panel.style.width = exactWidth + 'px';
        }

        let debounceTimer = null;
        let loadingTimer = null;
        let scrollRaf = 0;
        let lastKeyword = '';
        let lastRenderedSig = '';
        let activeIdx = -1;
        let isComposing = false;
        let inputAbortController = null;

        function getNavigableItems() {
            const root = inlineHost || panel;
            if (!root) return [];
            return Array.from(root.querySelectorAll('.ap-suggest-row, .ap-suggest-footer'));
        }

        function setActiveIndex(nextIdx, shouldScroll = true) {
            const items = getNavigableItems();
            if (!items.length) {
                activeIdx = -1;
                return;
            }
            if (nextIdx < -1) nextIdx = items.length - 1;
            else if (nextIdx >= items.length) nextIdx = 0;

            activeIdx = nextIdx;
            items.forEach((el, idx) => {
                el.classList.toggle('is-active', idx === activeIdx);
            });
            if (shouldScroll && activeIdx >= 0 && items[activeIdx] && typeof items[activeIdx].scrollIntoView === 'function') {
                try { items[activeIdx].scrollIntoView({ block: 'nearest' }); } catch (e) {}
            }
        }

        const handleOutsideClick = (e) => {
            if (!panel || !panel.classList.contains('visible')) return;
            if (input.contains(e.target) || panel.contains(e.target)) return;
            hide();
        };

        const handleEscape = (e) => {
            if (e.key === 'Escape' && isShown()) {
                hide();
            }
        };

        function hydrateCachedImages(rootEl) {
            if (!rootEl) return;
            rootEl.querySelectorAll('img.ap-suggest-thumb').forEach(img => {
                if (img.complete && img.naturalWidth > 0) {
                    window.__apSuggestImgLoad && window.__apSuggestImgLoad(img);
                }
            });
        }

        function ensureDelegatedHandlers(rootEl) {
            if (!rootEl || rootEl._apDelegatedBound) return;
            rootEl._apDelegatedBound = true;

            rootEl.addEventListener('pointerover', (e) => {
                const row = e.target && e.target.closest ? e.target.closest('.ap-suggest-row, .ap-suggest-footer') : null;
                if (!row || !rootEl.contains(row)) return;
                const items = getNavigableItems();
                const idx = items.indexOf(row);
                if (idx >= 0 && activeIdx !== idx) {
                    setActiveIndex(idx, false);
                }
            }, { passive: true });

            rootEl.addEventListener('click', (e) => {
                const row = e.target && e.target.closest ? e.target.closest('[data-save-kw]') : null;
                if (!row || !rootEl.contains(row)) return;
                const kw = row.getAttribute('data-save-kw') || '';
                if (typeof window.__saveRecentSearch === 'function') {
                    window.__saveRecentSearch(kw);
                }
            }, { passive: true });
        }

        function openPanelShell(html) {
            activeIdx = -1;
            if (inlineHost) {
                ensureDelegatedHandlers(inlineHost);
                inlineHost.innerHTML = html;
                if (mobileOverlay) {
                    mobileOverlay.classList.add('has-results');
                    mobileOverlay.classList.toggle('has-query', input.value.trim().length > 0);
                }
                hydrateCachedImages(inlineHost);
                document.addEventListener('keydown', handleEscape);
                return;
            }

            ensureDelegatedHandlers(panel);
            const alreadyVisible = panel.classList.contains('visible') && panel.style.display === 'flex';

            // READ header search container geometry BEFORE mutating panel DOM (zero forced reflow)
            positionPanel();
            panel.innerHTML = html;
            hydrateCachedImages(panel);

            if (alreadyVisible) {
                return;
            }

            panel.style.display = 'flex';
            backdrop.style.display = 'block';

            requestAnimationFrame(() => {
                panel.classList.add('visible');
                backdrop.classList.add('active');
            });

            document.addEventListener('pointerdown', handleOutsideClick, { passive: true });
            document.addEventListener('keydown', handleEscape);
        }

        function buildResultSig(movies, keyword) {
            const listSig = Array.isArray(movies)
                ? movies.map(m => (m && m.slug) || (m && m.name) || '').join('|')
                : 'empty';
            return `${keyword.toLowerCase()}::${listSig}`;
        }

        function show(movies, keyword) {
            clearTimeout(loadingTimer);
            const sig = buildResultSig(movies, keyword);
            if (sig === lastRenderedSig && isShown()) return;
            lastRenderedSig = sig;

            const safeKw = escapeHtml(keyword);
            const shortKw = escapeHtml(keyword.length > 22 ? keyword.slice(0, 22) + '…' : keyword);
            const searchPageUrl = isPnSearch
                ? `/phim-ngan/tim-kiem?q=${encodeURIComponent(keyword)}`
                : `/search?keyword=${encodeURIComponent(keyword)}`;

            if (!movies || !movies.length) {
                openPanelShell(`
                    <div class="ap-suggest-empty">Không tìm thấy phim phù hợp cho "<strong>${shortKw}</strong>"</div>
                    <a class="ap-suggest-footer" href="${searchPageUrl}" data-save-kw="${safeKw}">
                        <svg style="width:14px;height:14px;flex-shrink:0;" fill="none" stroke="currentColor" stroke-width="2.3" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"></path>
                        </svg>
                        <span>Tìm kiếm mở rộng cho "${shortKw}"</span>
                        <svg style="width:14px;height:14px;flex-shrink:0;" fill="none" stroke="currentColor" stroke-width="2.3" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"></path>
                        </svg>
                    </a>
                `);
                return;
            }

            const rowsHtml = movies.map(m => buildRow(m, keyword)).join('');
            const html = `
                <div class="ap-suggest-list">${rowsHtml}</div>
                <a class="ap-suggest-footer" href="${searchPageUrl}" data-save-kw="${safeKw}">
                    <svg style="width:14px;height:14px;flex-shrink:0;" fill="none" stroke="currentColor" stroke-width="2.3" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"></path>
                    </svg>
                    <span>Xem tất cả cho "${shortKw}"</span>
                    <svg style="width:14px;height:14px;flex-shrink:0;" fill="none" stroke="currentColor" stroke-width="2.3" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"></path>
                    </svg>
                </a>
            `;
            openPanelShell(html);
        }

        function hide() {
            clearTimeout(loadingTimer);
            lastKeyword = '';
            lastRenderedSig = '';
            activeIdx = -1;
            document.removeEventListener('keydown', handleEscape);

            if (inlineHost) {
                if (mobileOverlay) mobileOverlay.classList.remove('has-results');
                inlineHost.innerHTML = '';
                return;
            }

            panel.classList.remove('visible');
            backdrop.classList.remove('active');
            document.removeEventListener('pointerdown', handleOutsideClick);
            setTimeout(() => {
                if (!panel.classList.contains('visible')) {
                    panel.style.display = 'none';
                    backdrop.style.display = 'none';
                }
            }, 140);
        }

        _activeHideFns.push(hide);

        async function onKeyword(kw) {
            const trimmed = kw.trim();
            if (!trimmed || trimmed.length < 2) {
                hide();
                return;
            }
            const hasRealRendered = Boolean(
                isShown() &&
                lastRenderedSig &&
                lastRenderedSig !== '__loading__' &&
                !lastRenderedSig.endsWith('::empty') &&
                !lastRenderedSig.endsWith('::')
            );
            if (trimmed === lastKeyword && hasRealRendered) return;
            lastKeyword = trimmed;

            const cached = getCached(trimmed.toLowerCase());
            if (cached && cached.length > 0) {
                if (input.value.trim() === trimmed) {
                    show(cached, trimmed);
                }
                return;
            }

            // Hiển thị ngay kết quả lọc 0ms từ tiền tố đã cache (không nháy skeleton khi đang gõ tiếp)
            const instantMatches = findInstantPrefixMatches(trimmed, 6);
            if (instantMatches && instantMatches.length > 0 && input.value.trim() === trimmed) {
                show(instantMatches, trimmed);
            } else {
                clearTimeout(loadingTimer);
                loadingTimer = setTimeout(() => {
                    if (input.value.trim() === trimmed && !isShown()) {
                        lastRenderedSig = '__loading__';
                        openPanelShell(buildLoadingHTML());
                    }
                }, 120);
            }

            if (inputAbortController) {
                try { inputAbortController.abort(); } catch (e) {}
            }
            inputAbortController = new AbortController();

            const movies = await fetchSearchSuggestions(trimmed, 6, inputAbortController.signal);
            clearTimeout(loadingTimer);
            if (movies === null) {
                if (lastKeyword === trimmed) lastKeyword = '';
                return;
            }
            if (input.value.trim() === trimmed) {
                show(movies, trimmed);
            }
        }

        function handleInputChange(customDelay) {
            if (isComposing) return;
            const v = input.value.trim();

            if (!v || v.length < 2) {
                clearTimeout(debounceTimer);
                clearTimeout(loadingTimer);
                if (inputAbortController) {
                    try { inputAbortController.abort(); } catch (e) {}
                }
                hide();
                return;
            }

            if (v !== lastKeyword) {
                lastKeyword = '';
            }

            const cached = getCached(v.toLowerCase());
            if (cached && cached.length > 0) {
                clearTimeout(debounceTimer);
                onKeyword(v);
                return;
            }

            // Nếu lọc được ngay từ prefix trước đó -> cập nhật UI tức thì trong 0ms rồi mới gọi server sau debounce
            const instantMatches = findInstantPrefixMatches(v, 6);
            if (instantMatches && instantMatches.length > 0) {
                show(instantMatches, v);
            }

            clearTimeout(debounceTimer);
            const delayMs = typeof customDelay === 'number' ? customDelay : 100;
            debounceTimer = setTimeout(() => {
                onKeyword(v);
            }, delayMs);
        }

        input.addEventListener('compositionstart', () => {
            isComposing = true;
        }, { passive: true });

        input.addEventListener('compositionend', () => {
            isComposing = false;
            handleInputChange(40);
        }, { passive: true });

        input.addEventListener('input', (e) => {
            if (e && e.isComposing) return;
            handleInputChange();
        }, { passive: true });

        // Điều hướng bàn phím ↑ / ↓ / Enter mượt mà trên Desktop
        input.addEventListener('keydown', (e) => {
            if (!isShown()) return;
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex(activeIdx + 1, true);
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex(activeIdx <= 0 ? getNavigableItems().length - 1 : activeIdx - 1, true);
            } else if (e.key === 'Enter' && activeIdx >= 0) {
                const items = getNavigableItems();
                const target = items[activeIdx];
                if (target && target.href) {
                    e.preventDefault();
                    const kw = target.getAttribute('data-save-kw') || input.value.trim();
                    if (kw && typeof window.__saveRecentSearch === 'function') {
                        window.__saveRecentSearch(kw);
                    }
                    window.location.href = target.href;
                }
            }
        });

        input.addEventListener('focus', () => {
            const v = input.value.trim();
            if (v.length >= 2) {
                onKeyword(v);
            }
        }, { passive: true });

        if (!inlineHost) {
            const scheduleReposition = () => {
                if (!panel || !panel.classList.contains('visible') || scrollRaf) return;
                scrollRaf = requestAnimationFrame(() => {
                    scrollRaf = 0;
                    if (panel && panel.classList.contains('visible')) positionPanel();
                });
            };
            window.addEventListener('resize', scheduleReposition, { passive: true });
            if (container) {
                container.addEventListener('transitionend', (e) => {
                    if (e.propertyName === 'width' || e.propertyName === 'max-width') {
                        scheduleReposition();
                    }
                }, { passive: true });
            }
        }
    }

    function init() {
        injectCSS();

        const selectors = [
            '.sofa-desktop-search-input',
            '.sofa-mobile-search-input-field',
            '.sofa-search-input',
            'input[name="keyword"]',
            '#mtiSearchInput',
            'input[name="q"]'
        ];

        selectors.forEach(selector => {
            document.querySelectorAll(selector).forEach(attachSuggest);
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    window.addEventListener('load', () => {
        setTimeout(init, 200);
    });

    window.initNavInstantSuggest = init;
})();
