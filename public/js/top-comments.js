/* public/js/top-comments.js
 * Homepage Community Hub Engine ("Bình Luận Mới" + Real Analytics Leaderboards)
 * 100% real data from GET /api/community/hub (& ?expanded=1), zero fake/mock data.
 * Renders frosted cinema photo-glass cards with user avatar frames & custom name colors.
 */
(() => {
    'use strict';

    const HUB_ENDPOINT = '/api/community/hub';
    const HUB_EXPANDED_ENDPOINT = '/api/community/hub?expanded=1';
    const HUB_CACHE_KEY = 'aphim_community_hub_v1';
    const HUB_CACHE_TTL_MS = 10 * 60 * 1000;
    const COMMENTS_DIRTY_KEY = 'ap_comments_dirty_at';
    const COMMENTS_DIRTY_WINDOW_MS = 2 * 60 * 1000;
    const BG_SYNC_INTERVAL_MS = 45000;
    const VISIBILITY_REFRESH_MS = 30000;
    const FETCH_TIMEOUT_MS = 12000;
    const IDLE_FALLBACK_MS = 150;

    // Clean static dark cinema poster placeholder (never triggers network requests)
    const POSTER_PLACEHOLDER =
        'data:image/svg+xml;charset=UTF-8,' +
        encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 116" width="80" height="116">' +
                '<rect width="80" height="116" fill="#151928"/>' +
                '<rect x="22" y="42" width="36" height="26" rx="4" fill="none" stroke="#3b4561" stroke-width="2.5"/>' +
                '<polygon points="36,49 36,61 47,55" fill="#4b5778"/>' +
            '</svg>'
        );

    // Matches public/js/user-ui.js CSS frame ID -> class mapping (zero localStorage bleed)
    const FRAME_ID_TO_CLASS = {
        vien_don: 'av-frame-simple',
        dut_doan: 'av-frame-dash',
        vien_kep: 'av-frame-double',
        hao_quang: 'av-frame-glow',
        neon: 'av-frame-neon',
        film: 'av-frame-film',
        vhs: 'av-frame-vhs',
        gradient: 'av-frame-gradient',
        trai_tim: 'av-frame-heart',
        tai_tho: 'av-frame-bunny',
        canh_than: 'av-frame-angel-wings',
        sung_quy: 'av-frame-devil',
        ech_xanh: 'av-frame-frog',
        meo_hong: 'av-frame-cat_pink',
        cao_cam: 'av-frame-fox_orange',
        meo_lam: 'av-frame-cat_blue',
        rotate: 'av-frame-rotate',
        sam_chop: 'av-frame-lightning',
        lap_lanh: 'av-frame-sparkle',
        hologram: 'av-frame-hologram-v2',
        hoang_gia: 'av-frame-royal-v2',
        vang_oscar: 'av-frame-oscar-v2',
        cau_vong: 'av-frame-rainbow-v2',
        rong_bay: 'av-frame-dragon',
        meo_den: 'av-frame-purple_glow',
        meo_canh: 'av-frame-rose',
        phu_thuy: 'av-frame-witch-v2',
        thien_than: 'av-frame-angel-v2',
        fire: 'av-frame-fire-mythic',
        ice: 'av-frame-ice-v2',
        lightning2: 'av-frame-lightning-mythic',
        gold_oscar: 'av-frame-oscar-v2',
        sakura: 'av-frame-sakura',
        matrix: 'av-frame-matrix',
        cyber: 'av-frame-cyber',
        galaxy: 'av-frame-galaxy-v2',
        phoenix: 'av-frame-phoenix',
        diamond: 'av-frame-diamond-v2',
        winter: 'av-frame-snow',
        dragon_v2: 'av-frame-dragon-v2',
        king_crown: 'av-frame-king',
        storm_v2: 'av-frame-storm'
    };

    const ICON_SVG = {
        trendUp:
            '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                '<path d="M2.5 11.25 6.4 7.35l2.45 2.45L13.5 5.15"/>' +
                '<path d="M10.2 5.15h3.3v3.3"/>' +
            '</svg>',
        trendDown:
            '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                '<path d="M2.5 4.75 6.4 8.65l2.45-2.45L13.5 10.85"/>' +
                '<path d="M10.2 10.85h3.3v-3.3"/>' +
            '</svg>',
        trendSame:
            '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">' +
                '<path d="M3.5 8h9"/>' +
            '</svg>',
        film:
            '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                '<rect x="2" y="3" width="12" height="10" rx="2"/>' +
                '<polygon points="6.6,5.8 10.6,8 6.6,10.2" fill="currentColor" stroke="none"/>' +
            '</svg>',
        upvote:
            '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                '<circle cx="8" cy="8" r="6.2"/>' +
                '<path d="M5.4 8.6 8 6l2.6 2.6"/>' +
                '<path d="M8 6.4v4"/>' +
            '</svg>',
        downvote:
            '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                '<circle cx="8" cy="8" r="6.2"/>' +
                '<path d="M5.4 7.4 8 10l2.6-2.6"/>' +
                '<path d="M8 9.6v-4"/>' +
            '</svg>',
        reply:
            '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                '<path d="M3 4.2A1.7 1.7 0 0 1 4.7 2.5h6.6A1.7 1.7 0 0 1 13 4.2v4.6a1.7 1.7 0 0 1-1.7 1.7H7.2L4.2 13v-2.5H4.7A1.7 1.7 0 0 1 3 8.8V4.2Z"/>' +
            '</svg>',
        replyArrow:
            '<svg class="tc-reply-arrow-svg" viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                '<path d="M6 7.5 2.8 10.5 6 13.5"/>' +
                '<path d="M3.2 10.5H10a3 3 0 0 0 0-6H8.2"/>' +
            '</svg>',
        eye:
            '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                '<path d="M1.5 8s2.4-4.2 6.5-4.2S14.5 8 14.5 8s-2.4 4.2-6.5 4.2S1.5 8 1.5 8Z"/>' +
                '<circle cx="8" cy="8" r="2"/>' +
            '</svg>',
        commentMini:
            '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:-1px;flex-shrink:0;" aria-hidden="true">' +
                '<path d="M2.8 4.2A1.7 1.7 0 0 1 4.5 2.5h7a1.7 1.7 0 0 1 1.7 1.7v4.6a1.7 1.7 0 0 1-1.7 1.7H7.2L4 13v-2.5h.5a1.7 1.7 0 0 1-1.7-1.7V4.2Z"/>' +
            '</svg>',
        heartMini:
            '<svg viewBox="0 0 16 16" width="11" height="11" fill="currentColor" style="display:inline-block;vertical-align:-1px;flex-shrink:0;" aria-hidden="true">' +
                '<path d="M8 13.8s-5.3-3.2-5.3-7.1A3.1 3.1 0 0 1 8 4.4a3.1 3.1 0 0 1 5.3 2.3c0 3.9-5.3 7.1-5.3 7.1Z"/>' +
            '</svg>',
        starMini:
            '<svg viewBox="0 0 16 16" width="11" height="11" fill="currentColor" style="display:inline-block;vertical-align:-1px;flex-shrink:0;" aria-hidden="true">' +
                '<path d="m8 1.8 1.9 3.85 4.25.62-3.07 3 .72 4.23L8 11.5l-3.8 2 .72-4.23-3.07-3 4.25-.62L8 1.8Z"/>' +
            '</svg>',
        modalActive:
            '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                '<path d="M12 2c.9 3.2-1.8 5.2-1.8 7.5 0 1.3.9 2.2 2 2.2 1.4 0 2.3-1.2 2.3-2.9 2.2 1.8 3.5 4.3 3.5 6.8A6 6 0 0 1 6 15.6c0-4 2.5-7.4 6-13.6Z"/>' +
            '</svg>',
        modalFavorite:
            '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                '<path d="M12 21s-7.5-4.6-7.5-10.2A4.4 4.4 0 0 1 12 7.5a4.4 4.4 0 0 1 7.5 3.3C19.5 16.4 12 21 12 21Z"/>' +
            '</svg>',
        modalGenres:
            '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                '<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/>' +
            '</svg>'
    };

    const MODAL_META = {
        active: {
            title: 'Sôi Nổi Nhất',
            subtitle: 'Top 15 phim được xem & thảo luận nhiều nhất',
            icon: ICON_SVG.modalActive
        },
        favorite: {
            title: 'Yêu Thích Nhất',
            subtitle: 'Top 15 phim được yêu thích & đánh giá cao nhất',
            icon: ICON_SVG.modalFavorite
        },
        genres: {
            title: 'Thể Loại Hot',
            subtitle: 'Top 15 thể loại được xem nhiều nhất',
            icon: ICON_SVG.modalGenres
        }
    };

    const state = {
        initialized: false,
        hubLoaded: false,
        hubLoading: false,
        hubRefreshing: false,
        hubData: null,
        lastFetchedAt: 0,
        lastCommentsStructSig: '',
        lastCommentsMetricsSig: '',
        pendingCommentsData: null,
        pendingCommentsStructSig: '',
        pendingCommentsMetricsSig: '',
        isCarouselBusyFn: null,
        scheduleCarouselFlushFn: null,
        lastStatsSig: '',
        syncDebounceTimer: null,
        syncChannel: null,
        expandedData: null,
        expandedPromise: null,
        activeModalType: null,
        lastFocusedEl: null,
        carouselUpdateFn: null,
        backdropObserver: null
    };

    // -------------------------------------------------------------------------
    // Security & Sanitization Helpers
    // -------------------------------------------------------------------------
    function escapeHtml(val) {
        if (val === null || val === undefined) return '';
        return String(val)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function escapeAttr(val) {
        if (val === null || val === undefined) return '';
        return String(val)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;')
            .replace(/`/g, '&#96;');
    }

    function sanitizeUrl(raw) {
        if (typeof raw !== 'string') return '';
        const trimmed = raw.trim();
        if (!trimmed) return '';
        if (/[\u0000-\u001F\u007F]/.test(trimmed)) return '';

        // Allow safe root-relative paths (reject protocol-relative "//")
        if (trimmed.startsWith('/')) {
            if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return '';
            return trimmed;
        }

        // Only allow http:// and https:// absolute URLs (blocks javascript:, data:, vbscript:, etc.)
        if (/^https?:\/\//i.test(trimmed)) {
            try {
                const parsed = new URL(trimmed);
                if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
                    return parsed.href;
                }
            } catch (_) {
                return '';
            }
        }
        return '';
    }

    function sanitizeCssUrl(raw) {
        const safe = sanitizeUrl(raw);
        if (!safe) return '';
        return safe
            .replace(/\\/g, '%5C')
            .replace(/'/g, '%27')
            .replace(/"/g, '%22')
            .replace(/\(/g, '%28')
            .replace(/\)/g, '%29');
    }

    const I0WP_POSTER_HOST_RE = /(?:^|\.)(?:phimimg\.com|phimapi\.com|ophimimg\.com|ophim\.live|oncdn\.vip)$/i;
    const WSRV_POSTER_HOST_RE = /(?:^|\.)(?:momocdn\.net|nguonc\.com|ibyteimg\.com)$/i;

    function downsizeTmdbUrl(raw, targetSize) {
        if (typeof raw !== 'string' || !raw) return raw;
        const targetW = targetSize === 'w92' ? 92 : (targetSize === 'w185' ? 185 : (targetSize === 'w300' ? 300 : 500));
        return raw.replace(
            /^(https?:\/\/image\.tmdb\.org\/t\/p\/)(original|w(\d+))\//i,
            (match, prefix, token, widthStr) => {
                if (token.toLowerCase() === 'original') return prefix + targetSize + '/';
                const w = Number(widthStr);
                if (Number.isFinite(w) && w > targetW) return prefix + targetSize + '/';
                return match;
            }
        );
    }

    function resizePosterUrl(raw, options) {
        const clean = sanitizeUrl(raw);
        if (!clean) return { src: '', fallback: '' };
        const tmdbSize = (options && options.tmdbSize) || 'w185';
        const wsrvWidth = (options && options.wsrvWidth) || 160;
        const tmdbSized = downsizeTmdbUrl(clean, tmdbSize);
        if (tmdbSized !== clean) {
            return { src: tmdbSized, fallback: clean };
        }
        try {
            const parsed = new URL(clean);
            const host = parsed.hostname.toLowerCase();
            if (host === 'wsrv.nl' || host.endsWith('.wsrv.nl') || host === 'i0.wp.com') {
                return { src: clean, fallback: '' };
            }
            if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && I0WP_POSTER_HOST_RE.test(host)) {
                const stripped = clean.replace(/^https?:\/\//i, '');
                const proxied = 'https://i0.wp.com/' + stripped + '?w=' + wsrvWidth + '&quality=78&ssl=1';
                return { src: proxied, fallback: clean };
            }
            if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && WSRV_POSTER_HOST_RE.test(host)) {
                const proxied =
                    'https://wsrv.nl/?url=' +
                    encodeURIComponent(clean) +
                    '&w=' + wsrvWidth +
                    '&q=78&output=webp&we';
                return { src: proxied, fallback: clean };
            }
        } catch (_) {}
        return { src: clean, fallback: '' };
    }

    function hydrateBackdropEl(el) {
        if (!el) return;
        const bg = el.getAttribute('data-ap-bg');
        if (!bg) return;
        el.removeAttribute('data-ap-bg');
        if (/^(?:https?:\/\/|\/(?!\/))/i.test(bg)) {
            el.style.backgroundImage = 'url("' + bg + '")';
        }
    }

    function hydrateVisibleBackdrops(track) {
        if (!track) return;
        const lazyEls = track.querySelectorAll('.tc-card-backdrop[data-ap-bg]');
        if (!lazyEls.length) return;
        const trackRect = track.getBoundingClientRect();
        const pad = 180;
        for (let i = 0; i < lazyEls.length; i++) {
            const el = lazyEls[i];
            const rect = el.getBoundingClientRect();
            if (rect.right >= trackRect.left - pad && rect.left <= trackRect.right + pad) {
                hydrateBackdropEl(el);
                if (state.backdropObserver) {
                    try { state.backdropObserver.unobserve(el); } catch (_) {}
                }
            }
        }
    }

    function observeLazyBackdrops(track) {
        if (state.backdropObserver) {
            try { state.backdropObserver.disconnect(); } catch (_) {}
            state.backdropObserver = null;
        }
        if (!track) return;
        const lazyEls = track.querySelectorAll('.tc-card-backdrop[data-ap-bg]');
        if (!lazyEls.length) return;

        if (typeof IntersectionObserver === 'undefined') {
            hydrateVisibleBackdrops(track);
            return;
        }

        const obs = new IntersectionObserver(
            (entries) => {
                for (let i = 0; i < entries.length; i++) {
                    const entry = entries[i];
                    if (entry.isIntersecting) {
                        hydrateBackdropEl(entry.target);
                        obs.unobserve(entry.target);
                    }
                }
            },
            { root: track, rootMargin: '0px 180px 0px 180px', threshold: 0.01 }
        );
        state.backdropObserver = obs;
        for (let i = 0; i < lazyEls.length; i++) {
            obs.observe(lazyEls[i]);
        }
    }

    function sanitizeFrameUrl(raw) {
        if (typeof raw !== 'string') return '';
        const trimmed = raw.trim();
        if (!trimmed) return '';
        if (
            trimmed.includes('cdn.discordapp.com') ||
            trimmed.includes('aphim-super@cdn-frames') ||
            trimmed.includes('/images/frames/')
        ) {
            const match = trimmed.match(/a_[a-f0-9]{32}/i);
            if (match) {
                return (
                    'https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/' +
                    match[0] +
                    '.png'
                );
            }
        }
        return trimmed;
    }

    function sanitizeHexColor(raw, fallback) {
        const defaultHex = fallback || '#6366f1';
        if (typeof raw !== 'string') return defaultHex;
        const trimmed = raw.trim();
        return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(trimmed) ? trimmed : defaultHex;
    }

    function buildMovieUrl(slug) {
        if (typeof slug !== 'string') return '/';
        const clean = slug.trim().replace(/^\/+/, '');
        if (!clean) return '/';
        return '/phim/' + encodeURIComponent(clean);
    }

    function buildGenreUrl(slug) {
        if (typeof slug !== 'string') return '/categories';
        const clean = slug.trim();
        if (!clean) return '/categories';
        return '/categories?category=' + encodeURIComponent(clean);
    }

    // -------------------------------------------------------------------------
    // Avatar Frame & Custom Name Color Resolvers (Isolated per Comment Author)
    // -------------------------------------------------------------------------
    function resolveCommentFrame(c) {
        if (!c || typeof c !== 'object') return { type: 'none', value: '' };

        const rawId = typeof c.equippedFrame === 'string' ? c.equippedFrame.trim() : '';
        if (rawId === 'frame_none' || rawId === 'none') {
            return { type: 'none', value: '' };
        }
        const frameId = rawId;
        let url = typeof c.equippedFrameUrl === 'string' ? c.equippedFrameUrl.trim() : '';
        let cls = typeof c.equippedFrameClass === 'string' ? c.equippedFrameClass.trim() : '';

        if (!url && frameId && (/^https?:\/\//i.test(frameId) || frameId.startsWith('/'))) {
            url = frameId;
        }

        if (!url && !cls && frameId) {
            if (typeof window.resolveFrameUrl === 'function') {
                const resolved = window.resolveFrameUrl(frameId);
                if (typeof resolved === 'string' && resolved.trim()) {
                    url = resolved.trim();
                }
            }
            if (!url && window.DISCORD_FRAMES_MAP && typeof window.DISCORD_FRAMES_MAP[frameId] === 'string') {
                url = window.DISCORD_FRAMES_MAP[frameId];
            }
            if (!url && !cls && window._shopFramesMap && window._shopFramesMap[frameId]) {
                const shopItem = window._shopFramesMap[frameId];
                if (typeof shopItem.frameImg === 'string' && shopItem.frameImg.trim()) {
                    url = shopItem.frameImg.trim();
                }
                if (typeof shopItem.class === 'string' && shopItem.class.trim()) {
                    cls = shopItem.class.trim();
                }
            }
        }

        if (url) {
            const safeFrameUrl = sanitizeUrl(sanitizeFrameUrl(url));
            if (safeFrameUrl) {
                return { type: 'url', value: safeFrameUrl };
            }
        }

        if (cls && /^av-frame-[a-z0-9_-]+$/i.test(cls)) {
            return { type: 'class', value: cls };
        }

        if (frameId) {
            if (Object.prototype.hasOwnProperty.call(FRAME_ID_TO_CLASS, frameId)) {
                return { type: 'class', value: FRAME_ID_TO_CLASS[frameId] };
            }
            if (/^av-frame-[a-z0-9_-]+$/i.test(frameId)) {
                return { type: 'class', value: frameId };
            }
        }

        return { type: 'none', value: '' };
    }

    function resolveNameColorStyle(colorId) {
        if (typeof colorId !== 'string') return '';
        const cleanId = colorId.trim();
        if (!cleanId || cleanId === 'color_default' || cleanId === 'none') return '';
        const map = window.NAME_COLORS_MAP;
        if (!map || typeof map !== 'object') return '';
        if (!Object.prototype.hasOwnProperty.call(map, cleanId)) return '';
        const entry = map[cleanId];
        if (!entry || typeof entry.textStyle !== 'string') return '';
        return entry.textStyle.trim();
    }

    // -------------------------------------------------------------------------
    // Formatting Helpers
    // -------------------------------------------------------------------------
    function formatCompactNumber(value) {
        const num = Number(value);
        if (!Number.isFinite(num) || num <= 0) return '0';
        if (num >= 1000000) {
            const m = num / 1000000;
            return (m >= 10 ? m.toFixed(0) : m.toFixed(1).replace(/\.0$/, '')) + 'M';
        }
        if (num >= 1000) {
            const k = num / 1000;
            return (k >= 100 ? k.toFixed(0) : k.toFixed(1).replace(/\.0$/, '')) + 'K';
        }
        return Math.round(num).toLocaleString('vi-VN');
    }

    function formatRelativeTimeVi(isoStr) {
        if (!isoStr) return '';
        const ts = Date.parse(isoStr);
        if (!Number.isFinite(ts)) return '';
        const diffSec = Math.floor((Date.now() - ts) / 1000);
        if (diffSec < 60) return 'Vừa xong';
        if (diffSec < 3600) return Math.floor(diffSec / 60) + ' phút';
        if (diffSec < 86400) return Math.floor(diffSec / 3600) + ' giờ';
        if (diffSec < 86400 * 7) return Math.floor(diffSec / 86400) + ' ngày';
        const d = new Date(ts);
        const day = String(d.getDate()).padStart(2, '0');
        const month = String(d.getMonth() + 1).padStart(2, '0');
        return day + '/' + month;
    }

    function getUserInitial(name) {
        if (typeof name !== 'string') return '?';
        const clean = name.trim();
        if (!clean) return '?';
        const chars = Array.from(clean);
        return (chars[0] || '?').toUpperCase();
    }

    function getRankClass(rank) {
        if (rank === 1) return ' rank-1';
        if (rank === 2) return ' rank-2';
        if (rank === 3) return ' rank-3';
        return '';
    }

    function renderTrendIcon(trend) {
        if (trend === 'up') {
            return '<span class="tc-trend is-up" aria-hidden="true">' + ICON_SVG.trendUp + '</span>';
        }
        if (trend === 'down') {
            return '<span class="tc-trend is-down" aria-hidden="true">' + ICON_SVG.trendDown + '</span>';
        }
        return '<span class="tc-trend is-same" aria-hidden="true">' + ICON_SVG.trendSame + '</span>';
    }

    // -------------------------------------------------------------------------
    // Network Helper (Timeout-safe, Zero Uncaught Errors)
    // -------------------------------------------------------------------------
    async function fetchJsonSafe(url, opts) {
        const noStore = Boolean(opts && opts.noStore);
        const noCache = Boolean(opts && opts.noCache);
        const cacheMode = noStore ? 'no-store' : (noCache ? 'no-cache' : 'default');
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timerId = controller
            ? window.setTimeout(() => {
                  try {
                      controller.abort();
                  } catch (_) {
                      // ignore abort errors
                  }
              }, FETCH_TIMEOUT_MS)
            : null;

        try {
            const res = await fetch(url, {
                method: 'GET',
                cache: cacheMode,
                headers: (noStore || noCache)
                    ? { Accept: 'application/json', 'Cache-Control': 'no-cache' }
                    : { Accept: 'application/json' },
                credentials: 'same-origin',
                signal: controller ? controller.signal : undefined
            });
            if (!res.ok) return null;
            const json = await res.json();
            if (!json || json.success === false || !json.data) return null;
            return json.data;
        } catch (_) {
            return null;
        } finally {
            if (timerId !== null) window.clearTimeout(timerId);
        }
    }

    function getCommentsDirtyAt() {
        try {
            const raw = localStorage.getItem(COMMENTS_DIRTY_KEY);
            const ts = Number(raw);
            return Number.isFinite(ts) && ts > 0 ? ts : 0;
        } catch (_) {
            return 0;
        }
    }

    function hasRecentDirtyComment() {
        const dirtyAt = getCommentsDirtyAt();
        if (!dirtyAt) return false;
        if (state.lastFetchedAt > 0) return dirtyAt >= state.lastFetchedAt;
        return (Date.now() - dirtyAt) <= COMMENTS_DIRTY_WINDOW_MS;
    }

    function clearCommentsDirtyIfUnchanged(seenTs) {
        try {
            const current = getCommentsDirtyAt();
            if (current && (!seenTs || current <= seenTs)) {
                localStorage.removeItem(COMMENTS_DIRTY_KEY);
            }
        } catch (_) {}
    }

    function readHubLocalCache() {
        try {
            const raw = localStorage.getItem(HUB_CACHE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object' || !parsed.data || typeof parsed.data !== 'object') {
                return null;
            }
            const savedAt = Number(parsed.savedAt) || 0;
            if (!savedAt || (Date.now() - savedAt) >= HUB_CACHE_TTL_MS) {
                return null;
            }
            return { savedAt, data: parsed.data };
        } catch (_) {
            return null;
        }
    }

    function writeHubLocalCache(data) {
        if (!data || typeof data !== 'object') return;
        try {
            localStorage.setItem(HUB_CACHE_KEY, JSON.stringify({ savedAt: Date.now(), data }));
        } catch (_) {}
    }

    function computeCommentsStructuralSignature(list) {
        if (!Array.isArray(list) || list.length === 0) return 'empty';
        return list
            .map((c) => {
                if (!c) return '';
                return [
                    c.id || '',
                    c.createdAt || '',
                    c.isReply ? '1' : '0',
                    c.replyToName || '',
                    c.userName || '',
                    c.userAvatar || '',
                    c.equippedColor || '',
                    c.equippedFrame || '',
                    c.equippedFrameUrl || '',
                    c.equippedFrameClass || '',
                    c.equippedBadge || c.userBadge || '',
                    c.gender || '',
                    c.nameIcon || '',
                    c.content || '',
                    c.movieSlug || '',
                    c.moviePoster || '',
                    c.movieBackdrop || '',
                    c.episodeName || '',
                    c.isSpoiler ? '1' : '0',
                    c.gifUrl || ''
                ].join('\x1f');
            })
            .join('\x1e');
    }

    function computeCommentsMetricsSignature(list) {
        if (!Array.isArray(list) || list.length === 0) return 'empty';
        return list
            .map((c) => {
                if (!c) return '';
                return [
                    c.id || '',
                    Math.max(0, Number(c.likes) || 0),
                    Math.max(0, Number(c.dislikes) || 0),
                    Math.max(0, Number(c.repliesCount) || 0)
                ].join('\x1f');
            })
            .join('\x1e');
    }

    function patchCommentMetricsInPlace(comments) {
        const track = document.getElementById('tcFeaturedCarousel');
        if (!track || !Array.isArray(comments) || comments.length === 0) return false;
        const cards = track.querySelectorAll('.tc-comment-card');
        if (cards.length !== comments.length) return false;

        const cardById = new Map();
        for (let i = 0; i < cards.length; i++) {
            const cid = cards[i].getAttribute('data-tc-comment-id');
            if (cid) cardById.set(cid, cards[i]);
        }

        for (let i = 0; i < comments.length; i++) {
            const c = comments[i];
            if (!c || typeof c !== 'object') continue;
            const cid = c.id ? String(c.id) : '';
            const card = (cid && cardById.get(cid)) || cards[i];
            if (!card) return false;

            const upSpan = card.querySelector('.tc-metric-up span');
            const downSpan = card.querySelector('.tc-metric-down span');
            const replySpan = card.querySelector('.tc-metric-reply span');
            const upText = formatCompactNumber(Math.max(0, Number(c.likes) || 0));
            const downText = formatCompactNumber(Math.max(0, Number(c.dislikes) || 0));
            const replyText = formatCompactNumber(Math.max(0, Number(c.repliesCount) || 0));
            if (upSpan && upSpan.textContent !== upText) upSpan.textContent = upText;
            if (downSpan && downSpan.textContent !== downText) downSpan.textContent = downText;
            if (replySpan && replySpan.textContent !== replyText) replySpan.textContent = replyText;
        }
        return true;
    }

    function flushPendingCommentsRender() {
        if (!state.pendingCommentsData) return;
        if (typeof state.isCarouselBusyFn === 'function' && state.isCarouselBusyFn()) {
            if (typeof state.scheduleCarouselFlushFn === 'function') {
                state.scheduleCarouselFlushFn();
            }
            return;
        }
        const pending = state.pendingCommentsData;
        state.lastCommentsStructSig = state.pendingCommentsStructSig;
        state.lastCommentsMetricsSig = state.pendingCommentsMetricsSig;
        state.pendingCommentsData = null;
        state.pendingCommentsStructSig = '';
        state.pendingCommentsMetricsSig = '';
        renderRecentComments(pending);
    }

    function computeStatsSignature(s) {
        if (!s || typeof s !== 'object') return '';
        return [s.totalViews || 0, s.totalComments || 0, s.totalFavorites || 0].join('|');
    }

    function refreshRelativeTimesInPlace() {
        const track = document.getElementById('tcFeaturedCarousel');
        if (!track) return;
        const nodes = track.querySelectorAll('time.tc-author-time[datetime]');
        for (let i = 0; i < nodes.length; i++) {
            const el = nodes[i];
            const iso = el.getAttribute('datetime');
            if (!iso) continue;
            const next = formatRelativeTimeVi(iso);
            if (next && el.textContent !== next) {
                el.textContent = next;
            }
        }
    }

    // -------------------------------------------------------------------------
    // Delegated Image Error Handling (Zero Broken Icons & Zero Inline JS)
    // -------------------------------------------------------------------------
    function bindImageErrorDelegation(rootEl) {
        if (!rootEl || rootEl.dataset.tcImgErrBound === '1') return;
        rootEl.dataset.tcImgErrBound = '1';

        rootEl.addEventListener(
            'error',
            (e) => {
                const target = e.target;
                if (!target || target.tagName !== 'IMG') return;

                if (target.classList.contains('tc-avatar-frame-overlay')) {
                    const wrap = target.closest('.tc-avatar-wrap');
                    if (wrap) {
                        wrap.classList.remove('has-frame');
                        const av = wrap.querySelector('.tc-avatar');
                        if (av) av.classList.remove('is-framed');
                    }
                    target.remove();
                    return;
                }

                if (target.classList.contains('tc-avatar-img')) {
                    if (target.dataset.tcAvatarFallback !== '1') {
                        target.dataset.tcAvatarFallback = '1';
                        target.src = '/images/avatars/anime-girl-1.webp';
                        return;
                    }
                    const initial = target.getAttribute('data-tc-fallback') || '?';
                    const fallbackSpan = document.createElement('span');
                    fallbackSpan.className = 'tc-avatar-fallback';
                    fallbackSpan.textContent = initial;
                    if (target.parentNode) {
                        target.parentNode.replaceChild(fallbackSpan, target);
                    }
                    return;
                }

                if (target.classList.contains('ap-anim-emoji')) {
                    if (typeof window.__apEmojiFallback === 'function') {
                        window.__apEmojiFallback(target);
                    } else if (target.parentNode) {
                        target.parentNode.replaceChild(document.createTextNode(target.alt || ''), target);
                    }
                    return;
                }

                if (
                    target.classList.contains('tc-card-poster') ||
                    target.classList.contains('tc-rank-poster')
                ) {
                    const directFallback = sanitizeUrl(target.getAttribute('data-fallback') || '');
                    if (directFallback && target.dataset.tcDirectFallbackTried !== '1') {
                        target.dataset.tcDirectFallbackTried = '1';
                        target.removeAttribute('data-fallback');
                        target.src = directFallback;
                        return;
                    }
                    if (target.dataset.tcFallbackApplied !== '1') {
                        target.dataset.tcFallbackApplied = '1';
                        target.src = POSTER_PLACEHOLDER;
                    }
                }
            },
            true
        );
    }

    // -------------------------------------------------------------------------
    // Renderers
    // -------------------------------------------------------------------------
    function renderStatsSummary(summary) {
        const el = document.getElementById('tcStatsSummary');
        if (!el || !summary || typeof summary !== 'object') return;

        const totalViews = Math.max(0, Number(summary.totalViews) || 0);
        const totalComments = Math.max(0, Number(summary.totalComments) || 0);
        const totalFavorites = Math.max(0, Number(summary.totalFavorites) || 0);

        const chips = [];
        if (totalViews > 0) {
            chips.push(
                '<span class="tc-stat-chip" title="Tổng lượt xem thực tế">' +
                    ICON_SVG.eye +
                    ' <strong>' +
                    escapeHtml(formatCompactNumber(totalViews)) +
                    '</strong> lượt xem</span>'
            );
        }
        if (totalComments > 0) {
            chips.push(
                '<span class="tc-stat-chip" title="Tổng bình luận cộng đồng">' +
                    ICON_SVG.reply +
                    ' <strong>' +
                    escapeHtml(formatCompactNumber(totalComments)) +
                    '</strong> bình luận</span>'
            );
        }
        if (chips.length < 2 && totalFavorites > 0) {
            chips.push(
                '<span class="tc-stat-chip" title="Tổng lượt yêu thích">' +
                    ICON_SVG.heartMini +
                    ' <strong>' +
                    escapeHtml(formatCompactNumber(totalFavorites)) +
                    '</strong> yêu thích</span>'
            );
        }

        if (chips.length > 0) {
            el.innerHTML = chips.join('');
            el.classList.add('is-ready');
        }
    }

    function getLocalCurrentUserSync() {
        try {
            const raw = localStorage.getItem('cinestream_user') || localStorage.getItem('user');
            if (!raw) return null;
            const u = JSON.parse(raw);
            return (u && typeof u === 'object') ? u : null;
        } catch (_) {
            return null;
        }
    }

    function resolveCommentAvatarUrl(rawAvatar, seed, gender) {
        const clean = sanitizeUrl(rawAvatar);
        if (clean && !/api\.dicebear\.com/i.test(clean)) return clean;
        if (typeof window.getDefaultAnimeAvatar === 'function') {
            return window.getDefaultAnimeAvatar(seed || 'member', gender || '');
        }
        return '/images/avatars/anime-girl-1.webp';
    }

    function renderRecentComments(comments) {
        const track = document.getElementById('tcFeaturedCarousel');
        if (!track) return;

        const list = Array.isArray(comments) ? comments : [];
        if (list.length === 0) {
            track.innerHTML =
                '<div class="tc-empty-state">Chưa có bình luận mới nào. Hãy là người đầu tiên chia sẻ cảm nhận!</div>';
            if (typeof state.carouselUpdateFn === 'function') {
                window.requestAnimationFrame(state.carouselUpdateFn);
            }
            return;
        }

        const localUser = getLocalCurrentUserSync();
        const localUid = localUser ? String(localUser.id || localUser._id || '').trim() : '';
        const localName = localUser ? String(localUser.name || localUser.displayName || '').trim().toLowerCase() : '';
        const hasActiveAuthSession = Boolean(
            window.authService &&
            typeof window.authService.getToken === 'function' &&
            window.authService.getToken() &&
            !window.authService._tokenExpired
        );

        const html = list
            .map((rawItem, idx) => {
                if (!rawItem || typeof rawItem !== 'object') return '';
                const imgLoading = 'lazy';
                // Instant 0ms local aesthetic sync ONLY when the signed-in user has an active non-expired token
                let c = rawItem;
                const itemUid = typeof rawItem.userId === 'string' ? rawItem.userId.trim() : '';
                const itemNameLow = String(rawItem.userName || '').trim().toLowerCase();
                const isOwnComment = Boolean(
                    hasActiveAuthSession &&
                    localUser && (
                        (localUid && itemUid && localUid === itemUid) ||
                        ((!localUid || !itemUid) && localName && itemNameLow && localName === itemNameLow)
                    )
                );
                if (isOwnComment) {
                    const localColor = typeof window.getEquippedColorId === 'function'
                        ? window.getEquippedColorId(localUser)
                        : (localUser.equippedColor !== undefined ? localUser.equippedColor : (localUser.equipped_color || ''));
                    const localBadge = typeof window.getEquippedBadge === 'function'
                        ? window.getEquippedBadge(localUser)
                        : (localUser.equippedBadge || localUser.equipped_badge || '');
                    const localGender = typeof window.getUserGender === 'function'
                        ? window.getUserGender(localUser)
                        : (localUser.gender || '');
                    const localIcon = typeof window.getUserNameIcon === 'function'
                        ? window.getUserNameIcon(localUser)
                        : (localUser.nameIcon !== undefined ? localUser.nameIcon : (localUser.name_icon || ''));
                    const localAvatar = localUser.avatar || localUser.avatar_url || localStorage.getItem('user_avatar') || '';
                    const hasLocalIconKey = (
                        localUser.nameIcon !== undefined ||
                        localUser.name_icon !== undefined ||
                        localStorage.getItem('ap_user_name_icon') !== null
                    );

                    // Sync frame atomically (clearing opposite frame type on switch or both on frame_none)
                    const localFrameId = localUser.equippedFrame !== undefined
                        ? localUser.equippedFrame
                        : localUser.equipped_frame;
                    const localFrameInfo = typeof window.getEquippedFrameInfo === 'function'
                        ? window.getEquippedFrameInfo(localUser)
                        : null;
                    const framePatch = {};
                    if (localFrameInfo) {
                        if (localFrameInfo.type === 'none') {
                            framePatch.equippedFrame = 'frame_none';
                            framePatch.equippedFrameUrl = '';
                            framePatch.equippedFrameClass = '';
                        } else if (localFrameInfo.type === 'url') {
                            framePatch.equippedFrame = localFrameId || rawItem.equippedFrame || '';
                            framePatch.equippedFrameUrl = localFrameInfo.value;
                            framePatch.equippedFrameClass = '';
                        } else if (localFrameInfo.type === 'class') {
                            framePatch.equippedFrame = localFrameId || rawItem.equippedFrame || '';
                            framePatch.equippedFrameUrl = '';
                            framePatch.equippedFrameClass = localFrameInfo.value;
                        }
                    } else if (localFrameId !== undefined) {
                        if (localFrameId === 'frame_none' || localFrameId === 'none' || localFrameId === '') {
                            framePatch.equippedFrame = 'frame_none';
                            framePatch.equippedFrameUrl = '';
                            framePatch.equippedFrameClass = '';
                        } else {
                            const localUrl = localUser.equippedFrameUrl || localUser.equipped_frame_url || '';
                            const localCls = localUser.equippedFrameClass || localUser.equipped_frame_class || '';
                            framePatch.equippedFrame = localFrameId;
                            framePatch.equippedFrameUrl = localUrl;
                            framePatch.equippedFrameClass = localUrl ? '' : localCls;
                        }
                    }

                    c = Object.assign({}, rawItem, {
                        userAvatar: (localAvatar && !/api\.dicebear\.com/i.test(localAvatar)) ? localAvatar : rawItem.userAvatar,
                        equippedColor: localColor || rawItem.equippedColor,
                        equippedBadge: localBadge || rawItem.equippedBadge,
                        gender: localGender || rawItem.gender,
                        nameIcon: hasLocalIconKey ? localIcon : rawItem.nameIcon
                    }, framePatch);
                }

                const userName = String(c.userName || 'Thành viên').trim() || 'Thành viên';
                const initial = getUserInitial(userName);
                const isAdmin = Boolean(c.isAdmin || c.userRole === 'admin');
                const isVip = !isAdmin && Boolean(c.isVip || c.userRole === 'vip');
                const avatarRoleCls = isAdmin ? 'is-admin' : isVip ? 'is-vip' : 'is-member';

                const safeAvatar = resolveCommentAvatarUrl(c.userAvatar, c.userId || userName, c.gender);
                const avatarInner =
                    '<img class="tc-avatar-img" src="' +
                    escapeAttr(safeAvatar) +
                    '" alt="' +
                    escapeAttr(userName) +
                    '" width="38" height="38" loading="' + imgLoading + '" decoding="async" referrerpolicy="no-referrer" data-tc-fallback="' +
                    escapeAttr(initial) +
                    '">';

                const frameInfo = resolveCommentFrame(c);
                let avatarWrapHtml = '';
                if (frameInfo.type === 'url') {
                    avatarWrapHtml =
                        '<div class="tc-avatar-wrap has-frame">' +
                            '<div class="tc-avatar is-framed ' + avatarRoleCls + '">' +
                                avatarInner +
                            '</div>' +
                            '<img class="tc-avatar-frame-overlay" src="' +
                                escapeAttr(frameInfo.value) +
                                '" alt="" loading="' + imgLoading + '" decoding="async" referrerpolicy="no-referrer">' +
                        '</div>';
                } else if (frameInfo.type === 'class') {
                    avatarWrapHtml =
                        '<div class="tc-avatar-wrap has-css-frame">' +
                            '<div class="tc-avatar shop-frame-wrap size-xs ' +
                                escapeAttr(frameInfo.value) +
                                ' ' +
                                avatarRoleCls +
                                '">' +
                                avatarInner +
                            '</div>' +
                        '</div>';
                } else {
                    avatarWrapHtml =
                        '<div class="tc-avatar-wrap">' +
                            '<div class="tc-avatar ' + avatarRoleCls + '">' +
                                avatarInner +
                            '</div>' +
                        '</div>';
                }

                const cleanColorId = (typeof c.equippedColor === 'string' && c.equippedColor.trim() && c.equippedColor !== 'color_default' && c.equippedColor !== 'none')
                    ? c.equippedColor.trim().replace(/[^a-z0-9_-]/gi, '')
                    : '';
                const hasCustomColor = Boolean(cleanColorId && window.NAME_COLORS_MAP && window.NAME_COLORS_MAP[cleanColorId]);
                const nameClass = hasCustomColor
                    ? ('tc-author-name ap-nc-' + cleanColorId + ' has-custom-name-color ap-nc-dark-surface')
                    : 'tc-author-name';

                const flairHtml = typeof window.renderUserFlairHtml === 'function'
                    ? window.renderUserFlairHtml(c.nameIcon || '', c.gender || '', { size: 'xs' })
                    : '';

                const rawBadgeText = String(c.equippedBadge || c.userBadge || '').trim();
                const isCustomBadge = Boolean(rawBadgeText && !/^lv\.\d+$/i.test(rawBadgeText));
                let roleBadgeHtml = '';
                if (typeof window.renderUserBadgeHtml === 'function' && (isCustomBadge || isAdmin || isVip)) {
                    const displayBadge = isCustomBadge ? rawBadgeText : (isAdmin ? 'ADMIN TOP 1' : 'VIP PRO');
                    roleBadgeHtml = window.renderUserBadgeHtml(displayBadge, 'tc-modern-title-badge', { darkSurface: true });
                } else if (isAdmin) {
                    roleBadgeHtml = '<span class="tc-role-badge is-admin">ADMIN</span>';
                } else if (isVip) {
                    roleBadgeHtml = '<span class="tc-role-badge is-vip">VIP</span>';
                }

                const movieHref = buildMovieUrl(c.movieSlug);
                const commentHref = movieHref !== '/' ? (movieHref + '#comments-section') : '/';
                const movieName = String(c.movieName || 'Xem phim').trim() || 'Xem phim';
                const episodeName = typeof c.episodeName === 'string' ? c.episodeName.trim() : '';

                const rawBackdrop = c.movieBackdrop || c.moviePoster || '';
                const sizedBackdrop = downsizeTmdbUrl(rawBackdrop, c.movieBackdrop ? 'w300' : 'w185');
                const safeBackdropCss = sanitizeCssUrl(sizedBackdrop);
                const backdropAttr = safeBackdropCss
                    ? ' data-ap-bg="' + escapeAttr(safeBackdropCss) + '"'
                    : '';

                const rawPoster = c.moviePoster || c.movieBackdrop || '';
                const posterRes = resizePosterUrl(rawPoster, {
                    tmdbSize: c.moviePoster ? 'w185' : 'w300',
                    wsrvWidth: 160
                });
                const posterSrc = posterRes.src || POSTER_PLACEHOLDER;
                const posterFallbackAttr = (posterRes.fallback && posterRes.fallback !== posterRes.src)
                    ? ' data-fallback="' + escapeAttr(posterRes.fallback) + '"'
                    : '';

                const rawContent = typeof c.content === 'string' ? c.content.trim() : '';
                let displayContent = rawContent;
                if (c.isSpoiler) {
                    displayContent = 'Bình luận có tiết lộ nội dung — nhấn để xem chi tiết';
                } else if (!displayContent && c.gifUrl) {
                    displayContent = '[Đã gửi một ảnh GIF]';
                } else if (!displayContent) {
                    displayContent = 'Đã chia sẻ cảm nhận về bộ phim này';
                }

                const replyToName = (c.isReply && typeof c.replyToName === 'string') ? c.replyToName.trim() : '';
                const replyPrefixHtml = c.isReply
                    ? (
                        '<span class="tc-reply-tag" title="' +
                        escapeAttr(replyToName ? ('Trả lời ' + replyToName) : 'Phản hồi bình luận') +
                        '">' + ICON_SVG.replyArrow + '<span>' +
                        escapeHtml(replyToName ? ('@' + replyToName) : 'Trả lời') +
                        '</span></span> '
                    )
                    : '';

                const relTime = formatRelativeTimeVi(c.createdAt);
                const isoAttr = typeof c.createdAt === 'string' ? c.createdAt : '';
                const likes = Math.max(0, Number(c.likes) || 0);
                const dislikes = Math.max(0, Number(c.dislikes) || 0);
                const replies = Math.max(0, Number(c.repliesCount) || 0);

                return (
                    '<article class="tc-comment-card' + (c.isReply ? ' is-reply-card' : '') + '" data-tc-comment-id="' + escapeAttr(String(c.id || '')) + '">' +
                        '<div class="tc-card-backdrop"' + backdropAttr + '></div>' +
                        '<div class="tc-card-scrim"></div>' +
                        '<div class="tc-card-inner">' +
                            '<div class="tc-card-head">' +
                                '<div class="tc-card-head-left">' +
                                    '<div class="tc-card-author">' +
                                        avatarWrapHtml +
                                        '<div class="tc-author-meta">' +
                                            '<div class="tc-author-name-row">' +
                                                '<span class="' + nameClass + '" title="' + escapeAttr(userName) + '">' +
                                                    escapeHtml(userName) +
                                                '</span>' +
                                                flairHtml +
                                            '</div>' +
                                            '<div class="tc-author-sub-row">' +
                                                roleBadgeHtml +
                                                '<time class="tc-author-time"' +
                                                    (isoAttr ? ' datetime="' + escapeAttr(isoAttr) + '"' : '') +
                                                '>' + escapeHtml(relTime) + '</time>' +
                                            '</div>' +
                                        '</div>' +
                                    '</div>' +
                                    '<a class="tc-card-text-link" href="' + escapeAttr(commentHref) + '">' +
                                        '<p class="tc-card-text">' +
                                            replyPrefixHtml +
                                            (typeof window.renderAnimatedTextEmojis === 'function'
                                                ? window.renderAnimatedTextEmojis(escapeHtml(displayContent), { eager: false })
                                                : escapeHtml(displayContent)) +
                                        '</p>' +
                                    '</a>' +
                                '</div>' +
                                '<a class="tc-card-poster-link" href="' + escapeAttr(movieHref) + '" title="' + escapeAttr(movieName) + '">' +
                                    '<img class="tc-card-poster" src="' + escapeAttr(posterSrc) + '"' + posterFallbackAttr + ' alt="' + escapeAttr(movieName) + '" width="58" height="84" loading="lazy" decoding="async" referrerpolicy="no-referrer">' +
                                '</a>' +
                            '</div>' +
                            '<a class="tc-card-movie-pill" href="' + escapeAttr(movieHref) + '" title="' + escapeAttr(movieName) + '">' +
                                '<span class="tc-movie-pill-icon" aria-hidden="true">' + ICON_SVG.film + '</span>' +
                                '<span class="tc-card-movie-name">' + escapeHtml(movieName) + '</span>' +
                                (episodeName
                                    ? '<span class="tc-card-ep-tag">' + escapeHtml(episodeName) + '</span>'
                                    : '') +
                            '</a>' +
                            '<div class="tc-card-footer">' +
                                '<div class="tc-card-metrics">' +
                                    '<span class="tc-metric-item tc-metric-up" title="Lượt thích">' +
                                        ICON_SVG.upvote + ' <span>' + escapeHtml(formatCompactNumber(likes)) + '</span>' +
                                    '</span>' +
                                    '<span class="tc-metric-item tc-metric-down" title="Không thích">' +
                                        ICON_SVG.downvote + ' <span>' + escapeHtml(formatCompactNumber(dislikes)) + '</span>' +
                                    '</span>' +
                                    '<span class="tc-metric-item tc-metric-reply" title="Phản hồi">' +
                                        ICON_SVG.reply + ' <span>' + escapeHtml(formatCompactNumber(replies)) + '</span>' +
                                    '</span>' +
                                '</div>' +
                                '<span class="tc-card-go-cue" aria-hidden="true">&rarr;</span>' +
                            '</div>' +
                        '</div>' +
                    '</article>'
                );
            })
            .join('');

        track.innerHTML = html;
        observeLazyBackdrops(track);
        if (typeof state.carouselUpdateFn === 'function') {
            window.requestAnimationFrame(state.carouselUpdateFn);
        }
    }

    let sparkGradSeq = 0;

    function renderSparklineSvg(trafficLabel, isDown, seed) {
        // Sharp stock-ticker polyline chart optically centered in 54x22 (visible band y=3.5..18.5, mid=11)
        const m = String(trafficLabel || '').match(/([+-]?\d+)/);
        const pct = m ? parseInt(m[1], 10) : (/đột\s*biến/i.test(String(trafficLabel || '')) ? 250 : 60);
        const variant = Math.abs(Number(seed) || 0) % 3;
        const gradId = 'tcSpkG' + (++sparkGradSeq);
        let strokePath;
        let endY;
        let baseY = 17;
        if (isDown) {
            strokePath = 'M1 4.5 L7 8 L13 5.5 L19 11.5 L25 9 L31 14.5 L37 12 L43 17 L47 15 L50.5 18.5';
            endY = 18.5;
            baseY = 6;
        } else if (pct >= 160) {
            strokePath = 'M1 18.5 L7 15 L12 17.5 L18 11.5 L23 14.5 L29 8.5 L34 11.5 L40 6 L45 8 L50.5 3.5';
            endY = 3.5;
        } else if (pct >= 120) {
            strokePath = 'M1 17.5 L6 18.8 L12 13.8 L17 16.5 L23 10.8 L28 13.5 L34 8 L40 10.2 L45 6.2 L50.5 4.5';
            endY = 4.5;
        } else if (pct >= 80) {
            if (variant === 0) {
                strokePath = 'M1 17 L7 14.2 L13 18 L19 13 L25 16 L31 10 L37 12.8 L43 7.5 L47 9.5 L50.5 6';
                endY = 6;
            } else if (variant === 1) {
                strokePath = 'M1 15.2 L6 18.5 L12 15 L18 17.5 L24 11.5 L30 14.2 L36 8.5 L42 11.2 L46 7.5 L50.5 5.5';
                endY = 5.5;
            } else {
                strokePath = 'M1 18 L7 13 L13 16.8 L19 11.2 L25 14.8 L31 12 L37 8 L43 11.2 L47 7.8 L50.5 6.2';
                endY = 6.2;
            }
        } else {
            strokePath = 'M1 15.5 L8 13 L15 16 L22 11.8 L29 14 L36 10.5 L43 12.2 L50.5 9';
            endY = 9;
        }
        const fillPath = strokePath + ' L50.5 21.5 L1 21.5 Z';
        return (
            '<svg class="tc-spark-svg" viewBox="0 0 54 22" fill="none" aria-hidden="true">' +
                '<defs>' +
                    '<linearGradient id="' + gradId + '" x1="0" y1="0" x2="0" y2="1">' +
                        '<stop offset="0%" stop-color="currentColor" stop-opacity="0.34"></stop>' +
                        '<stop offset="76%" stop-color="currentColor" stop-opacity="0.06"></stop>' +
                        '<stop offset="100%" stop-color="currentColor" stop-opacity="0"></stop>' +
                    '</linearGradient>' +
                '</defs>' +
                '<line class="tc-spark-base" x1="1" y1="' + baseY + '" x2="50.5" y2="' + baseY + '" stroke-dasharray="2 2.5"></line>' +
                '<path d="' + fillPath + '" fill="url(#' + gradId + ')"></path>' +
                '<path class="tc-spark-line" d="' + strokePath + '" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"></path>' +
                '<circle cx="50.5" cy="' + endY + '" r="3.6" fill="currentColor" fill-opacity="0.18"></circle>' +
                '<circle class="tc-spark-dot" cx="50.5" cy="' + endY + '" r="1.95" fill="currentColor"></circle>' +
            '</svg>'
        );
    }

    function renderRatingRingHtml(rating, titleAttr) {
        const clamped = Math.max(0, Math.min(10, Number(rating) || 0));
        const r = 13.5;
        const circ = 2 * Math.PI * r;
        const offset = circ * (1 - clamped / 10);
        const tierCls = clamped >= 8.2 ? 'is-elite' : (clamped >= 7.5 ? 'is-great' : 'is-good');
        return (
            '<span class="tc-score-ring ' + tierCls + '" title="' + escapeAttr(titleAttr) + '">' +
                '<svg class="tc-score-ring-svg" viewBox="0 0 34 34" aria-hidden="true">' +
                    '<circle class="tc-score-ring-track" cx="17" cy="17" r="' + r + '"></circle>' +
                    '<circle class="tc-score-ring-arc" cx="17" cy="17" r="' + r + '" stroke-dasharray="' + circ.toFixed(1) + '" stroke-dashoffset="' + offset.toFixed(1) + '"></circle>' +
                '</svg>' +
                '<span class="tc-score-ring-val">' + escapeHtml(clamped.toFixed(1)) + '</span>' +
            '</span>'
        );
    }

    function buildMovieRankRowsHtml(items, mode, options) {
        const list = Array.isArray(items) ? items : [];
        if (list.length === 0) {
            return '<div class="tc-empty-state">Đang cập nhật dữ liệu bảng xếp hạng.</div>';
        }

        const showMeta = Boolean(options && options.showMeta);
        const posterW = 32;
        const posterH = 46;

        return list
            .map((item, idx) => {
                if (!item || typeof item !== 'object') return '';
                const rank = Number(item.rank) > 0 ? Number(item.rank) : idx + 1;
                const href = buildMovieUrl(item.slug);
                const title = String(item.name || item.originName || 'Đang cập nhật').trim();
                const posterRes = resizePosterUrl(item.poster || item.thumb || '', {
                    tmdbSize: 'w92',
                    wsrvWidth: 96
                });
                const posterSrc = posterRes.src || POSTER_PLACEHOLDER;
                const posterFallbackAttr = (posterRes.fallback && posterRes.fallback !== posterRes.src)
                    ? ' data-fallback="' + escapeAttr(posterRes.fallback) + '"'
                    : '';

                let subHtml = '';
                if (showMeta) {
                    const subParts = [];
                    if (item.year) subParts.push(String(item.year).trim());
                    if (item.quality) subParts.push(String(item.quality).trim());
                    if (subParts.length < 2 && item.episodeCurrent) {
                        subParts.push(String(item.episodeCurrent).trim());
                    }
                    const subText = subParts.filter(Boolean).slice(0, 2).join(' • ');
                    if (subText) {
                        subHtml = '<div class="tc-rank-sub">' + escapeHtml(subText) + '</div>';
                    }
                }

                // Signature Data-Driven Micro-Charts:
                // - Sôi Nổi Nhất: live velocity sparkline curve + Google Trends 24h %
                // - Yêu Thích Nhất: proportional SVG circular score ring gauge
                let statHtml = '';
                if (mode === 'favorite') {
                    const favs = Math.max(0, Number(item.favoritesCount) || 0);
                    const rating = Number(item.ratingAvg) || 0;
                    const ratingCount = Math.max(0, Number(item.ratingCount) || 0);
                    const views = Math.max(0, Number(item.views) || 0);
                    const voteTitle = ratingCount >= 10
                        ? 'Điểm ' + rating.toFixed(1) + '/10 từ ' + ratingCount.toLocaleString('vi-VN') + ' lượt đánh giá'
                        : 'Điểm đánh giá ' + rating.toFixed(1) + '/10';

                    if (showMeta && rating > 0 && ratingCount >= 10) {
                        statHtml =
                            '<span class="tc-stat-inline">' +
                                '<span class="tc-stat-sub-num">' + escapeHtml(formatCompactNumber(ratingCount)) + ' đánh giá</span>' +
                                renderRatingRingHtml(rating, voteTitle) +
                            '</span>';
                    } else if (rating > 0) {
                        statHtml = renderRatingRingHtml(rating, voteTitle);
                    } else if (favs > 0) {
                        statHtml =
                            '<span class="tc-stat-pill is-rose" title="' + escapeAttr(favs + ' lượt yêu thích') + '">' +
                                ICON_SVG.heartMini + ' ' + escapeHtml(formatCompactNumber(favs)) +
                            '</span>';
                    } else if (views > 0) {
                        statHtml =
                            '<span class="tc-stat-pill is-neutral">' +
                                escapeHtml(formatCompactNumber(views)) +
                            '</span>';
                    }
                } else {
                    const views = Math.max(0, Number(item.views) || 0);
                    const trafficLabel = typeof item.trafficLabel === 'string' ? item.trafficLabel.trim() : '';
                    const isDown = trafficLabel.startsWith('-');
                    const trendTitle = trafficLabel
                        ? 'Google Trends 24h: ' + trafficLabel + (views > 0 ? ' • ' + views.toLocaleString('vi-VN') + ' lượt xem' : '')
                        : (views > 0 ? views.toLocaleString('vi-VN') + ' lượt xem' : '');

                    if (trafficLabel) {
                        statHtml =
                            '<span class="tc-spark-badge ' + (isDown ? 'is-down' : 'is-up') + '" title="' + escapeAttr(trendTitle) + '">' +
                                renderSparklineSvg(trafficLabel, isDown, idx) +
                                '<span class="tc-spark-pct">' + escapeHtml(trafficLabel) + '</span>' +
                            '</span>';
                    } else if (views > 0) {
                        statHtml =
                            '<span class="tc-stat-pill is-neutral" title="' + escapeAttr(trendTitle) + '">' +
                                escapeHtml(formatCompactNumber(views)) + ' xem' +
                            '</span>';
                    }
                }

                return (
                    '<a class="tc-rank-item" href="' + escapeAttr(href) + '" title="' + escapeAttr(title) + '">' +
                        '<span class="tc-rank-num' + getRankClass(rank) + '">' + rank + '.</span>' +
                        renderTrendIcon(item.trend) +
                        '<span class="tc-rank-poster-wrap">' +
                            '<img class="tc-rank-poster" src="' + escapeAttr(posterSrc) + '"' + posterFallbackAttr + ' alt="' + escapeAttr(title) + '" width="' + posterW + '" height="' + posterH + '" loading="lazy" decoding="async" referrerpolicy="no-referrer">' +
                        '</span>' +
                        '<div class="tc-rank-info">' +
                            '<div class="tc-rank-title">' + escapeHtml(title) + '</div>' +
                            subHtml +
                        '</div>' +
                        '<div class="tc-rank-stat">' +
                            statHtml +
                        '</div>' +
                    '</a>'
                );
            })
            .join('');
    }

    function buildGenreRowsHtml(items, options) {
        const list = Array.isArray(items) ? items : [];
        if (list.length === 0) {
            return '<div class="tc-empty-state">Đang cập nhật thể loại thịnh hành.</div>';
        }
        const showDetail = Boolean(options && options.showDetail);
        const getDisplayCount = (g) => Math.max(0, Number(g && g.totalMovies) || Number(g && g.movieCount) || 0);
        const maxCount = list.reduce((mx, g) => Math.max(mx, getDisplayCount(g)), 1);

        return list
            .map((genre, idx) => {
                if (!genre || typeof genre !== 'object') return '';
                const rank = Number(genre.rank) > 0 ? Number(genre.rank) : idx + 1;
                const name = String(genre.name || 'Thể loại').trim();
                const href = buildGenreUrl(genre.slug);
                const safeColor = sanitizeHexColor(genre.color, '#6366f1');
                const views = Math.max(0, Number(genre.views) || 0);
                const hotCount = Math.max(0, Number(genre.movieCount) || 0);
                const totalMovies = getDisplayCount(genre);
                const barPct = Math.max(20, Math.min(100, Math.round((totalMovies / maxCount) * 100)));

                const fullTooltip =
                    name +
                    (totalMovies > 0 ? ' • ' + totalMovies.toLocaleString('vi-VN') + ' phim trong kho' : '') +
                    (hotCount > 0 && hotCount !== totalMovies ? ' • ' + hotCount + ' phim đang hot 24h' : '') +
                    (views > 0 ? ' • ' + views.toLocaleString('vi-VN') + ' lượt xem' : '');
                const countLabel = showDetail && hotCount > 0 && hotCount !== totalMovies
                    ? formatCompactNumber(totalMovies) + ' phim · ' + hotCount + ' hot'
                    : (totalMovies > 0 ? formatCompactNumber(totalMovies) + ' phim' : 'Hot');

                return (
                    '<a class="tc-genre-row" href="' + escapeAttr(href) + '" title="' + escapeAttr(fullTooltip) + '">' +
                        '<span class="tc-rank-num' + getRankClass(rank) + '">' + rank + '.</span>' +
                        renderTrendIcon(genre.trend) +
                        '<span class="tc-genre-pill" style="--tc-genre-color:' + escapeAttr(safeColor) + '">' +
                            escapeHtml(name) +
                        '</span>' +
                        '<span class="tc-genre-heat" style="--tc-genre-color:' + escapeAttr(safeColor) + '">' +
                            '<span class="tc-heat-track" aria-hidden="true">' +
                                '<span class="tc-heat-fill" style="width:' + barPct + '%"></span>' +
                            '</span>' +
                            '<span class="tc-genre-count">' + escapeHtml(countLabel) + '</span>' +
                        '</span>' +
                    '</a>'
                );
            })
            .join('');
    }

    function renderHub(data) {
        if (!data || typeof data !== 'object') return;
        renderStatsSummary(data.statsSummary);
        renderRecentComments(data.recentComments);

        const activeEl = document.getElementById('tcListActive');
        if (activeEl) {
            activeEl.innerHTML = buildMovieRankRowsHtml(
                Array.isArray(data.mostActive) ? data.mostActive.slice(0, 5) : [],
                'active',
                { showMeta: false }
            );
        }

        const favEl = document.getElementById('tcListFavorite');
        if (favEl) {
            favEl.innerHTML = buildMovieRankRowsHtml(
                Array.isArray(data.mostFavorited) ? data.mostFavorited.slice(0, 5) : [],
                'favorite',
                { showMeta: false }
            );
        }

        const genresEl = document.getElementById('tcListGenres');
        if (genresEl) {
            genresEl.innerHTML = buildGenreRowsHtml(
                Array.isArray(data.hotGenres) ? data.hotGenres.slice(0, 5) : []
            );
        }
    }

    function renderErrorFallback() {
        const ids = ['tcFeaturedCarousel', 'tcListActive', 'tcListFavorite', 'tcListGenres'];
        ids.forEach((id) => {
            const el = document.getElementById(id);
            if (el) {
                el.innerHTML =
                    '<div class="tc-empty-state">Không thể tải dữ liệu cộng đồng lúc này. Vui lòng thử lại sau.</div>';
            }
        });
    }

    // -------------------------------------------------------------------------
    // Carousel Controls (Exact-Page Arrows, Disabled States, Shift-Wheel & Drag)
    // -------------------------------------------------------------------------
    function setupCarouselControls() {
        const track = document.getElementById('tcFeaturedCarousel');
        const prevBtn = document.getElementById('tcCarouselPrev');
        const nextBtn = document.getElementById('tcCarouselNext');
        if (!track) return;

        const prefersReducedMotion = () =>
            typeof window.matchMedia === 'function' &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches;

        let cachedMaxScroll = 0;
        let cachedStep = 320;
        let isGliding = false;
        let lastAtStart = null;
        let lastAtEnd = null;

        const setBtnDisabled = (btn, disabled) => {
            if (!btn) return;
            btn.disabled = disabled;
            btn.classList.toggle('is-disabled', disabled);
            btn.setAttribute('aria-disabled', disabled ? 'true' : 'false');
        };

        const applyButtonsFromScroll = (scrollLeft) => {
            const atStart = scrollLeft <= 2;
            const atEnd = cachedMaxScroll <= 2 || scrollLeft >= cachedMaxScroll - 2;
            if (atStart !== lastAtStart) {
                lastAtStart = atStart;
                setBtnDisabled(prevBtn, atStart);
            }
            if (atEnd !== lastAtEnd) {
                lastAtEnd = atEnd;
                setBtnDisabled(nextBtn, atEnd);
            }
        };

        // Measure layout metrics ONLY on render & resize — zero forced layout reads during scroll/glide!
        const measureAndUpdate = () => {
            cachedMaxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
            const firstCard = track.querySelector('.tc-comment-card');
            if (firstCard) {
                const gap = 12;
                const cardW = firstCard.offsetWidth;
                const stride = cardW + gap;
                if (stride > 0) {
                    const visibleCount = Math.max(1, Math.round((track.clientWidth + gap) / stride));
                    cachedStep = Math.max(240, Math.round(stride * visibleCount));
                }
            } else {
                cachedStep = Math.max(280, Math.round(track.clientWidth));
            }
            applyButtonsFromScroll(track.scrollLeft);
        };

        state.carouselUpdateFn = measureAndUpdate;

        // Silky 60/120FPS zero-reflow easeOutCubic horizontal glide (zero DOM reads or class toggling mid-frame)
        let animRafId = 0;
        const cancelSmoothGlide = () => {
            if (animRafId) {
                window.cancelAnimationFrame(animRafId);
                animRafId = 0;
            }
            isGliding = false;
        };

        const smoothGlideBy = (deltaX) => {
            cancelSmoothGlide();
            if (cachedMaxScroll <= 0) {
                cachedMaxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
            }
            const from = track.scrollLeft;
            const to = Math.max(0, Math.min(cachedMaxScroll, Math.round(from + deltaX)));
            const dist = to - from;
            if (Math.abs(dist) < 1) {
                applyButtonsFromScroll(from);
                return;
            }

            if (prefersReducedMotion()) {
                track.scrollLeft = to;
                applyButtonsFromScroll(to);
                hydrateVisibleBackdrops(track);
                return;
            }

            const duration = 360;
            const startTime = performance.now();
            isGliding = true;
            // Optimistically update arrow states before first frame so zero DOM mutations happen mid-glide
            applyButtonsFromScroll(to);

            const tick = (now) => {
                const elapsed = now - startTime;
                const t = Math.min(1, elapsed / duration);
                const eased = 1 - Math.pow(1 - t, 3);
                track.scrollLeft = from + dist * eased;
                if (t < 1) {
                    animRafId = window.requestAnimationFrame(tick);
                } else {
                    animRafId = 0;
                    isGliding = false;
                    track.scrollLeft = to;
                    applyButtonsFromScroll(to);
                    hydrateVisibleBackdrops(track);
                }
            };
            animRafId = window.requestAnimationFrame(tick);
        };

        if (prevBtn) {
            prevBtn.addEventListener('click', () => {
                smoothGlideBy(-cachedStep);
            });
        }

        if (nextBtn) {
            nextBtn.addEventListener('click', () => {
                smoothGlideBy(cachedStep);
            });
        }

        // Prevent native browser image/link ghost-drag from fighting smooth mouse swipe
        track.addEventListener('dragstart', (e) => {
            e.preventDefault();
        });

        let isHovering = false;
        let isTouching = false;
        let isScrolling = false;
        let scrollIdleTimer = 0;
        let pendingFlushTimer = 0;

        const isCarouselBusy = () =>
            isHovering ||
            isTouching ||
            isScrolling ||
            isGliding ||
            track.classList.contains('is-smooth-dragging');

        const schedulePendingFlush = (delayMs) => {
            if (!state.pendingCommentsData) return;
            if (pendingFlushTimer) window.clearTimeout(pendingFlushTimer);
            pendingFlushTimer = window.setTimeout(() => {
                pendingFlushTimer = 0;
                flushPendingCommentsRender();
            }, Math.max(120, Number(delayMs) || 350));
        };

        state.isCarouselBusyFn = isCarouselBusy;
        state.scheduleCarouselFlushFn = schedulePendingFlush;

        track.addEventListener('pointerenter', (e) => {
            if (e && e.pointerType === 'mouse') {
                isHovering = true;
            }
        }, { passive: true });
        track.addEventListener('pointerleave', (e) => {
            if (!e || e.pointerType === 'mouse') {
                isHovering = false;
                schedulePendingFlush(350);
            }
        }, { passive: true });
        track.addEventListener('touchstart', () => {
            isTouching = true;
        }, { passive: true });
        const onTouchDone = () => {
            isTouching = false;
            schedulePendingFlush(450);
        };
        track.addEventListener('touchend', onTouchDone, { passive: true });
        track.addEventListener('touchcancel', onTouchDone, { passive: true });

        let scrollRaf = 0;
        let scrollSettleTimer = 0;
        track.addEventListener(
            'scroll',
            () => {
                isScrolling = true;
                if (scrollIdleTimer) window.clearTimeout(scrollIdleTimer);
                scrollIdleTimer = window.setTimeout(() => {
                    scrollIdleTimer = 0;
                    isScrolling = false;
                    schedulePendingFlush(300);
                }, 600);
                if (isGliding) return;
                if (track.classList.contains('is-smooth-dragging')) {
                    if (scrollSettleTimer) window.clearTimeout(scrollSettleTimer);
                    scrollSettleTimer = window.setTimeout(() => {
                        scrollSettleTimer = 0;
                        applyButtonsFromScroll(track.scrollLeft);
                        hydrateVisibleBackdrops(track);
                    }, 90);
                    return;
                }
                if (scrollRaf) return;
                scrollRaf = window.requestAnimationFrame(() => {
                    scrollRaf = 0;
                    applyButtonsFromScroll(track.scrollLeft);
                    hydrateVisibleBackdrops(track);
                });
            },
            { passive: true }
        );

        // Shift + vertical wheel maps smoothly to horizontal glide
        track.addEventListener(
            'wheel',
            (e) => {
                if (e.shiftKey && e.deltaY !== 0 && Math.abs(e.deltaX) === 0) {
                    if (cachedMaxScroll > 2) {
                        e.preventDefault();
                        smoothGlideBy(e.deltaY * 1.4);
                    }
                }
            },
            { passive: false }
        );

        // Delegate mouse-drag + inertia entirely to site-wide 120fps section-swipe.js engine
        // (avoids dual pointer handler conflict and preserves instant 0ms pointer-cursor clicks).
        track.addEventListener('click', (e) => {
            if (e.defaultPrevented) return;
            if (e.target.closest('a, button')) return;
            const card = e.target.closest('.tc-comment-card');
            if (!card) return;
            const primaryLink = card.querySelector('.tc-card-poster-link, .tc-card-movie-pill, .tc-card-text-link');
            if (primaryLink && primaryLink.href) {
                window.location.href = primaryLink.href;
            }
        });

        if (typeof ResizeObserver !== 'undefined') {
            const ro = new ResizeObserver(measureAndUpdate);
            ro.observe(track);
        } else {
            window.addEventListener('resize', measureAndUpdate, { passive: true });
        }

        // Instant live sync if user updates avatar / color / title / flair in session or another tab
        const getOwnProfileSig = () => {
            const u = getLocalCurrentUserSync();
            if (!u) return '';
            return [
                u.id || u._id || '',
                u.name || u.displayName || '',
                u.avatar || u.avatar_url || '',
                u.equippedFrame || u.equipped_frame || '',
                u.equippedFrameUrl || u.equipped_frame_url || '',
                u.equippedFrameClass || u.equipped_frame_class || '',
                u.equippedColor || u.equipped_color || '',
                u.equippedBadge || u.equipped_badge || u.badge || '',
                u.gender || '',
                u.nameIcon !== undefined ? u.nameIcon : (u.name_icon || '')
            ].join('|');
        };
        let lastOwnProfileSig = getOwnProfileSig();
        let ownProfileDebounceTimer = 0;
        const scheduleOwnProfileSync = (allowServerSync) => {
            if (ownProfileDebounceTimer) window.clearTimeout(ownProfileDebounceTimer);
            ownProfileDebounceTimer = window.setTimeout(() => {
                ownProfileDebounceTimer = 0;
                const nextSig = getOwnProfileSig();
                if (nextSig === lastOwnProfileSig) return;
                lastOwnProfileSig = nextSig;
                if (state.hubData && Array.isArray(state.hubData.recentComments)) {
                    renderRecentComments(state.hubData.recentComments);
                }
                if (allowServerSync && state.hubLoaded) {
                    scheduleSilentSync(350, true);
                }
            }, 80);
        };
        window.addEventListener('userProfileUpdated', () => scheduleOwnProfileSync(false));
        window.addEventListener('auth:profileSynced', () => scheduleOwnProfileSync(false));
        window.addEventListener('ap:user-updated', () => scheduleOwnProfileSync(true));

        measureAndUpdate();
    }

    // -------------------------------------------------------------------------
    // Interactive "Xem thêm" Modal (#tcRankModal) — Cached Top 15
    // -------------------------------------------------------------------------
    async function getExpandedHubData() {
        if (state.expandedData) return state.expandedData;
        if (!state.expandedPromise) {
            state.expandedPromise = fetchJsonSafe(HUB_EXPANDED_ENDPOINT).then((data) => {
                if (data) {
                    state.expandedData = data;
                }
                state.expandedPromise = null;
                return data;
            });
        }
        return state.expandedPromise;
    }

    function renderModalContent(type, data) {
        const bodyEl = document.getElementById('tcRankModalBody');
        if (!bodyEl) return;

        if (!data || typeof data !== 'object') {
            bodyEl.innerHTML =
                '<div class="tc-empty-state">Không thể tải danh sách mở rộng. Vui lòng thử lại sau.</div>';
            return;
        }

        let innerHtml = '';
        if (type === 'active') {
            innerHtml = buildMovieRankRowsHtml(
                Array.isArray(data.mostActive) ? data.mostActive.slice(0, 15) : [],
                'active',
                { showMeta: true }
            );
        } else if (type === 'favorite') {
            innerHtml = buildMovieRankRowsHtml(
                Array.isArray(data.mostFavorited) ? data.mostFavorited.slice(0, 15) : [],
                'favorite',
                { showMeta: true }
            );
        } else if (type === 'genres') {
            innerHtml = buildGenreRowsHtml(
                Array.isArray(data.hotGenres) ? data.hotGenres.slice(0, 15) : [],
                { showDetail: true }
            );
        }

        bodyEl.innerHTML = '<div class="tc-modal-list">' + innerHtml + '</div>';
    }

    function closeRankModal() {
        const modal = document.getElementById('tcRankModal');
        if (!modal) return;
        state.activeModalType = null;
        modal.classList.remove('is-open');
        modal.setAttribute('aria-hidden', 'true');
        modal.hidden = true;
        document.body.classList.remove('tc-modal-lock');

        if (state.lastFocusedEl && typeof state.lastFocusedEl.focus === 'function') {
            try {
                state.lastFocusedEl.focus({ preventScroll: true });
            } catch (_) {
                // ignore focus errors if element detached
            }
        }
        state.lastFocusedEl = null;
    }

    async function openRankModal(type) {
        const modal = document.getElementById('tcRankModal');
        const iconEl = document.getElementById('tcRankModalIcon');
        const titleEl = document.getElementById('tcRankModalTitle');
        const subtitleEl = document.getElementById('tcRankModalSubtitle');
        const bodyEl = document.getElementById('tcRankModalBody');
        const closeBtn = document.getElementById('tcRankModalClose');

        const meta = MODAL_META[type];
        if (!modal || !meta) return;

        bindImageErrorDelegation(modal);
        state.activeModalType = type;
        state.lastFocusedEl = document.activeElement;

        if (iconEl) iconEl.innerHTML = meta.icon;
        if (titleEl) titleEl.textContent = meta.title;
        if (subtitleEl) subtitleEl.textContent = meta.subtitle;

        modal.hidden = false;
        modal.setAttribute('aria-hidden', 'false');
        modal.classList.add('is-open');
        document.body.classList.add('tc-modal-lock');

        if (closeBtn && typeof closeBtn.focus === 'function') {
            try {
                closeBtn.focus({ preventScroll: true });
            } catch (_) {
                // ignore focus errors
            }
        }

        if (state.expandedData) {
            renderModalContent(type, state.expandedData);
            return;
        }

        if (bodyEl) {
            bodyEl.innerHTML =
                '<div class="tc-modal-loading">Đang tải bảng xếp hạng Top 15...</div>';
        }

        const expanded = await getExpandedHubData();
        // Guard against user closing or switching tab while fetch was in flight
        if (state.activeModalType !== type) return;

        renderModalContent(type, expanded || state.hubData);
    }

    function setupModalEvents(sectionEl) {
        const modal = document.getElementById('tcRankModal');
        const closeBtn = document.getElementById('tcRankModalClose');

        if (sectionEl) {
            sectionEl.addEventListener('click', (e) => {
                const trigger = e.target && e.target.closest ? e.target.closest('[data-tc-expand]') : null;
                if (!trigger) return;
                const type = trigger.getAttribute('data-tc-expand');
                if (type && MODAL_META[type]) {
                    e.preventDefault();
                    openRankModal(type);
                }
            });
        }

        if (closeBtn) {
            closeBtn.addEventListener('click', closeRankModal);
        }

        if (modal) {
            bindImageErrorDelegation(modal);
            modal.addEventListener('click', (e) => {
                if (e.target === modal) {
                    closeRankModal();
                }
            });
        }

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && state.activeModalType !== null) {
                closeRankModal();
            }
        });
    }

    // -------------------------------------------------------------------------
    // Lazy Viewport + Idle Fallback Bootstrap
    // -------------------------------------------------------------------------
    async function loadHubData(opts) {
        const silent = Boolean(opts && opts.silent);
        const dirtyAtBefore = getCommentsDirtyAt();
        const preferFresh = Boolean(opts && opts.preferFresh) || hasRecentDirtyComment();

        if (!silent) {
            if (state.hubLoaded || state.hubLoading) return;
            state.hubLoading = true;
        } else {
            if (state.hubLoading || state.hubRefreshing) return;
            state.hubRefreshing = true;
        }

        const reqUrl = preferFresh
            ? (HUB_ENDPOINT + '?fresh=1&_t=' + Date.now())
            : HUB_ENDPOINT;
        const data = await fetchJsonSafe(reqUrl, { noStore: preferFresh, noCache: silent && !preferFresh });

        if (!silent) {
            state.hubLoading = false;
        } else {
            state.hubRefreshing = false;
        }

        if (data) {
            state.lastFetchedAt = Date.now();
            if (preferFresh) {
                clearCommentsDirtyIfUnchanged(dirtyAtBefore);
            }
            writeHubLocalCache(data);
            const nextStructSig = computeCommentsStructuralSignature(data.recentComments);
            const nextMetricsSig = computeCommentsMetricsSignature(data.recentComments);
            const nextStatsSig = computeStatsSignature(data.statsSummary);

            if (!state.hubLoaded) {
                state.hubLoaded = true;
                state.hubData = data;
                state.lastCommentsStructSig = nextStructSig;
                state.lastCommentsMetricsSig = nextMetricsSig;
                state.lastStatsSig = nextStatsSig;
                renderHub(data);
            } else {
                const structChanged = nextStructSig !== state.lastCommentsStructSig;
                const metricsChanged = nextMetricsSig !== state.lastCommentsMetricsSig;
                const statsChanged = nextStatsSig !== state.lastStatsSig;
                state.hubData = data;
                if (statsChanged) {
                    state.lastStatsSig = nextStatsSig;
                    renderStatsSummary(data.statsSummary);
                }
                if (structChanged) {
                    state.expandedData = null;
                    if (typeof state.isCarouselBusyFn === 'function' && state.isCarouselBusyFn()) {
                        state.pendingCommentsData = data.recentComments;
                        state.pendingCommentsStructSig = nextStructSig;
                        state.pendingCommentsMetricsSig = nextMetricsSig;
                        if (typeof state.scheduleCarouselFlushFn === 'function') {
                            state.scheduleCarouselFlushFn(600);
                        }
                    } else {
                        state.pendingCommentsData = null;
                        state.pendingCommentsStructSig = '';
                        state.pendingCommentsMetricsSig = '';
                        state.lastCommentsStructSig = nextStructSig;
                        state.lastCommentsMetricsSig = nextMetricsSig;
                        renderRecentComments(data.recentComments);
                    }
                } else if (metricsChanged) {
                    state.pendingCommentsData = null;
                    state.pendingCommentsStructSig = '';
                    state.pendingCommentsMetricsSig = '';
                    if (patchCommentMetricsInPlace(data.recentComments)) {
                        state.lastCommentsMetricsSig = nextMetricsSig;
                        refreshRelativeTimesInPlace();
                    } else if (typeof state.isCarouselBusyFn === 'function' && state.isCarouselBusyFn()) {
                        state.pendingCommentsData = data.recentComments;
                        state.pendingCommentsStructSig = nextStructSig;
                        state.pendingCommentsMetricsSig = nextMetricsSig;
                        if (typeof state.scheduleCarouselFlushFn === 'function') {
                            state.scheduleCarouselFlushFn(600);
                        }
                    } else {
                        state.lastCommentsMetricsSig = nextMetricsSig;
                        renderRecentComments(data.recentComments);
                    }
                } else {
                    refreshRelativeTimesInPlace();
                }
            }
        } else if (!silent && !state.hubLoaded) {
            renderErrorFallback();
        }
    }

    function scheduleSilentSync(delayMs, preferFresh) {
        if (state.syncDebounceTimer !== null) {
            window.clearTimeout(state.syncDebounceTimer);
        }
        state.syncDebounceTimer = window.setTimeout(() => {
            state.syncDebounceTimer = null;
            if (!state.hubLoaded) {
                loadHubData({ silent: false, preferFresh: Boolean(preferFresh) });
            } else {
                loadHubData({ silent: true, preferFresh: Boolean(preferFresh) });
            }
        }, Math.max(0, Number(delayMs) || 0));
    }

    function setupLiveCommentSync() {
        // 1. Instant cross-tab sync when a comment/reply/reaction completes in another tab
        if (typeof BroadcastChannel !== 'undefined') {
            try {
                state.syncChannel = new BroadcastChannel('ap_movie_comments');
                state.syncChannel.onmessage = (e) => {
                    const msg = e && e.data;
                    if (!msg || !msg.type) return;
                    if (msg.type === 'new_comment' || msg.type === 'reaction_updated' || msg.type === 'comment_deleted') {
                        scheduleSilentSync(msg.synced ? 120 : 900, true);
                    }
                };
            } catch (_) {}
        }

        // 2. Fallback cross-tab sync via localStorage timestamp signal
        window.addEventListener('storage', (e) => {
            if (e && e.key === COMMENTS_DIRTY_KEY) {
                scheduleSilentSync(180, true);
            }
        });

        // 3. Mobile / Safari bfcache back-navigation sync (when user comments on /watch or /phim then goes back to /)
        window.addEventListener('pageshow', (e) => {
            if (!state.hubLoaded) return;
            const dirty = hasRecentDirtyComment();
            const stale = (Date.now() - state.lastFetchedAt) >= 15000;
            if (e.persisted || dirty || stale) {
                scheduleSilentSync(dirty ? 80 : 250, dirty);
            }
        });

        // 4. Refresh silently when returning to Home tab after commenting or after 30s idle
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState !== 'visible' || !state.hubLoaded) return;
            const dirty = hasRecentDirtyComment();
            const stale = (Date.now() - state.lastFetchedAt) >= VISIBILITY_REFRESH_MS;
            if (dirty || stale) {
                scheduleSilentSync(dirty ? 80 : 300, dirty);
            } else {
                refreshRelativeTimesInPlace();
            }
        });

        // 5. Gentle background sync every 45s while tab is active (zero DOM touch unless data changed)
        window.setInterval(() => {
            if (document.visibilityState !== 'visible' || !state.hubLoaded) return;
            const dirty = hasRecentDirtyComment();
            if (dirty || (Date.now() - state.lastFetchedAt) >= BG_SYNC_INTERVAL_MS) {
                loadHubData({ silent: true, preferFresh: dirty });
            } else {
                refreshRelativeTimesInPlace();
            }
        }, BG_SYNC_INTERVAL_MS);
    }

    function setupMobileBoardCarousel(rootEl) {
        const grid = document.getElementById('tcBoardsGrid') || (rootEl && rootEl.querySelector('.tc-boards-grid'));
        const tabBar = document.getElementById('tcMobBoardTabs') || (rootEl && rootEl.querySelector('.tc-mob-board-tabs'));
        if (!grid || !tabBar) return;

        const cols = Array.prototype.slice.call(grid.querySelectorAll('.tc-board-col'));
        const tabs = Array.prototype.slice.call(tabBar.querySelectorAll('[data-tc-board-tab]'));
        if (!cols.length || !tabs.length) return;

        let activeIdx = 0;
        let rafId = 0;

        const setActiveTab = (idx) => {
            const safe = Math.max(0, Math.min(cols.length - 1, idx));
            if (safe === activeIdx && tabs[safe].classList.contains('is-active')) return;
            activeIdx = safe;
            tabs.forEach((btn, i) => {
                const on = i === safe;
                btn.classList.toggle('is-active', on);
                btn.setAttribute('aria-selected', on ? 'true' : 'false');
            });
        };

        const scrollToBoard = (idx) => {
            const safe = Math.max(0, Math.min(cols.length - 1, idx));
            const target = cols[safe];
            if (!target) return;
            setActiveTab(safe);
            const padLeft = parseFloat(window.getComputedStyle(grid).paddingLeft) || 14;
            const maxLeft = Math.max(0, grid.scrollWidth - grid.clientWidth);
            const dest = safe === cols.length - 1
                ? maxLeft
                : Math.min(maxLeft, Math.max(0, target.offsetLeft - padLeft));
            grid.scrollTo({ left: dest, behavior: 'smooth' });
        };

        tabBar.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-tc-board-tab]');
            if (!btn) return;
            const idx = parseInt(btn.getAttribute('data-tc-board-tab'), 10);
            if (!isNaN(idx)) scrollToBoard(idx);
        });

        grid.addEventListener('click', (e) => {
            const jump = e.target.closest('[data-tc-board-goto]');
            if (!jump) return;
            e.preventDefault();
            const idx = parseInt(jump.getAttribute('data-tc-board-goto'), 10);
            if (!isNaN(idx)) scrollToBoard(idx);
        });

        // Cache scroll/column geometry via ResizeObserver so raw scroll events do 0 layout reads
        let cachedClientWidth = 0;
        let cachedMaxLeft = 0;
        let cachedScrollable = false;
        let cachedColCenters = [];

        const measureBoardGeometry = () => {
            const cw = grid.clientWidth;
            const sw = grid.scrollWidth;
            cachedClientWidth = cw;
            cachedMaxLeft = Math.max(1, sw - cw);
            cachedScrollable = sw > cw + 4;
            const nextCenters = new Array(cols.length);
            for (let i = 0; i < cols.length; i++) {
                nextCenters[i] = cols[i].offsetLeft + cols[i].offsetWidth * 0.5;
            }
            cachedColCenters = nextCenters;
        };

        if (typeof ResizeObserver !== 'undefined') {
            const ro = new ResizeObserver(() => {
                measureBoardGeometry();
            });
            ro.observe(grid);
        } else {
            window.addEventListener('resize', measureBoardGeometry, { passive: true });
        }
        requestAnimationFrame(measureBoardGeometry);

        grid.addEventListener('scroll', () => {
            if (rafId || !cachedScrollable) return;
            rafId = window.requestAnimationFrame(() => {
                rafId = 0;
                const sl = grid.scrollLeft;
                if (sl >= cachedMaxLeft - 12) {
                    setActiveTab(cols.length - 1);
                    return;
                }
                const center = sl + cachedClientWidth * 0.45;
                let best = 0;
                let bestDist = Infinity;
                for (let i = 0; i < cachedColCenters.length; i++) {
                    const dist = Math.abs(cachedColCenters[i] - center);
                    if (dist < bestDist) {
                        bestDist = dist;
                        best = i;
                    }
                }
                setActiveTab(best);
            });
        }, { passive: true });
    }

    function initCommunityHub() {
        if (state.initialized) return;

        const sectionEl =
            document.querySelector('.top-comments-section') ||
            document.getElementById('homeCommentsSection');
        const carouselEl = document.getElementById('tcFeaturedCarousel');
        if (!sectionEl && !carouselEl) return;

        state.initialized = true;
        const rootEl = sectionEl || carouselEl.parentElement;

        bindImageErrorDelegation(rootEl);
        setupCarouselControls();
        setupMobileBoardCarousel(rootEl);
        setupModalEvents(rootEl);
        setupLiveCommentSync();

        // 0ms SWR instant hydrate from localStorage cache (10-min TTL) before silent revalidation
        const cachedHub = readHubLocalCache();
        if (cachedHub && cachedHub.data) {
            state.hubLoaded = true;
            state.hubData = cachedHub.data;
            state.lastFetchedAt = cachedHub.savedAt || 0;
            state.lastCommentsStructSig = computeCommentsStructuralSignature(cachedHub.data.recentComments);
            state.lastCommentsMetricsSig = computeCommentsMetricsSignature(cachedHub.data.recentComments);
            state.lastStatsSig = computeStatsSignature(cachedHub.data.statsSummary);
            renderHub(cachedHub.data);
        }

        let triggered = false;
        let observer = null;
        let fallbackTimer = null;

        const triggerLoad = () => {
            if (triggered) return;
            triggered = true;
            if (observer) {
                observer.disconnect();
                observer = null;
            }
            if (fallbackTimer !== null) {
                window.clearTimeout(fallbackTimer);
                fallbackTimer = null;
            }
            loadHubData({ silent: Boolean(state.hubLoaded), preferFresh: hasRecentDirtyComment() });
        };

        if (typeof IntersectionObserver !== 'undefined' && rootEl) {
            observer = new IntersectionObserver(
                (entries) => {
                    for (let i = 0; i < entries.length; i++) {
                        if (entries[i].isIntersecting) {
                            triggerLoad();
                            return;
                        }
                    }
                },
                { rootMargin: '1000px 0px', threshold: 0.01 }
            );
            observer.observe(rootEl);

            // 150ms idle fallback so fresh data starts loading promptly
            fallbackTimer = window.setTimeout(() => {
                if (typeof window.requestIdleCallback === 'function') {
                    window.requestIdleCallback(triggerLoad, { timeout: 300 });
                } else {
                    triggerLoad();
                }
            }, IDLE_FALLBACK_MS);
        } else {
            fallbackTimer = window.setTimeout(triggerLoad, 150);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initCommunityHub, { once: true });
    } else {
        initCommunityHub();
    }
})();
