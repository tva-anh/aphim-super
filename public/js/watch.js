/**
 * APhim Super — Production Clean Console (Triệt tiêu 100% log rác)
 */
(function() {
    if (typeof window !== 'undefined' && !window.__APHIM_DEBUG__) {
        const _empty = function() {};
        window._consoleLog = console.log;
        window._consoleWarn = console.warn;
        console.log = _empty;
        console.info = _empty;
        console.debug = _empty;
        console.warn = _empty;
    }
})();

// 🛡️ Chặn 100% Popunder / Nhảy link quảng cáo rác từ các nguồn embed bên ngoài
(function() {
    if (typeof window === 'undefined') return;
    const origOpen = window.open;
    window.open = function(url, target, features) {
        if (!url || typeof url !== 'string') return null;
        // Chặn toàn bộ các domain chuyển hướng quảng cáo (qpon, entrezsu, adkeeper, bet, pop,...)
        const lower = url.toLowerCase();
        if (lower.includes('qpon') || lower.includes('entrezsu') || lower.includes('bet') || lower.includes('traffic') || lower.includes('click') || lower.includes('pop') || lower.includes('track') || lower.includes('adserver') || lower.includes('revenue') || lower.includes('doubleclick') || lower.includes('adsterra')) {
            return null;
        }
        return origOpen.apply(this, arguments);
    };
})();

// Watch Page Script
let currentMovie = null;
let currentEpisode = null;
let player = null;
let currentServerIndex = 0; // Track the current server index for failover
let requestedVariant = null; // SEO variant: 'thuyet-minh', 'long-tieng', 'vietsub', 'song-ngu'
let _isInitializingPlayer = false; // Guard: chỉ cho phép 1 lần initializePlayer chạy cùng lúc

// ── Trạng thái ý định người dùng (dùng lại sau khi gộp nguồn phụ) ──
let requestedServerParam = null;   // ?server=X trên URL (null nếu không có)
let _userPickedServer = false;     // người dùng TỰ bấm đổi máy chủ ⇒ không được tự ý nhảy luồng
let _playbackStarted = false;      // đã thực sự nạp player (phát hoặc auto-resume) hay mới chỉ là placeholder
const _aphimConvertV9RequiredHosts = new Set(); // Ghi nhớ host cần /convertv*/ (tối đa 50 host) để không lặp 404 mỗi segment
window._aphimFirstFrameRendered = false;
window._aphimSeamlessResumeSec = 0;
window._aphimCleanupHlsMonitors = null;

// Host-aware thumb helper (#55) & Watch bilingual/player helpers
function _aphimWatchRawOrigin(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    let u = rawUrl.trim();
    if (!u) return '';
    try {
        if (u.includes('i0.wp.com/')) {
            const m = u.match(/^https?:\/\/i0\.wp\.com\/([^?]+)(?:\?(.*))?$/i);
            if (m) return 'https://' + m[1];
        }
        if (u.includes('wsrv.nl/')) {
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
    if (u.startsWith('/')) return u;
    const clean = u.replace(/^\/+/, '');
    if (clean.startsWith('img/')) return 'https://oncdn.vip/' + clean;
    if (clean.startsWith('upload/') || clean.startsWith('uploads/')) return 'https://phimimg.com/' + clean;
    return 'https://phimimg.com/uploads/movies/' + clean;
}

function _aphimWatchThumbUrl(rawUrl, width = 360, quality = 82) {
    const direct = _aphimWatchRawOrigin(rawUrl);
    if (!direct || direct.startsWith('/') || direct.startsWith('data:')) return direct;
    if (direct.includes('image.tmdb.org/t/p/')) {
        const size = width >= 480 ? 'w500' : (width >= 260 ? 'w342' : 'w185');
        return direct.replace(/\/t\/p\/(original|w\d+)\//, `/t/p/${size}/`);
    }
    try {
        const parsed = new URL(direct);
        const host = parsed.hostname.toLowerCase();
        if (host.includes('phimimg.com') || host.includes('oncdn.vip') || host.startsWith('img.ophim')) {
            const sep = parsed.search ? '&' : '?';
            return `https://i0.wp.com/${parsed.host}${parsed.pathname}${parsed.search}${sep}w=${width}&quality=${quality}&ssl=1`;
        }
        if (host.includes('ibyteimg.com') || host.includes('img.nguonc.com')) {
            return `https://wsrv.nl/?url=${encodeURIComponent(direct)}&w=${width}&q=${quality}&output=webp&we`;
        }
    } catch (_) {}
    return direct;
}

function _normalizeWatchStreamUrl(u) {
    if (!u || typeof u !== 'string') return '';
    return u.trim().replace(/^http:\/\//i, 'https://');
}

// 🛡️ Safe UserService wrappers (bootWatchPage chạy ngay khi defer readyState === 'interactive', TRƯỚC khi footer auth.js định nghĩa STORAGE_KEYS)
function safeGetWatchProgress(slug, episodeSlug) {
    if (!slug) return { currentTime: 0, duration: 0, percentage: 0 };
    if (typeof STORAGE_KEYS !== 'undefined' && typeof userService !== 'undefined' && typeof userService.getWatchProgress === 'function') {
        try {
            return userService.getWatchProgress(slug, episodeSlug);
        } catch (_) {}
    }
    // Fallback đọc trực tiếp localStorage (cùng key 'cinestream_watch_progress' của auth.js) -> 0ms instant resume trước cả khi auth.js nạp!
    try {
        const raw = localStorage.getItem('cinestream_watch_progress');
        const allProgress = raw ? JSON.parse(raw) : {};
        let prog = null;
        if (episodeSlug) {
            const key = `${slug}_${episodeSlug}`;
            if (allProgress[key]) {
                prog = allProgress[key];
            } else {
                const cleanEp = String(episodeSlug).replace(/^tap-/, '').replace(/^0+/, '');
                for (const k in allProgress) {
                    if (k.startsWith(`${slug}_`)) {
                        const savedEp = k.slice(slug.length + 1);
                        const cleanSaved = String(savedEp).replace(/^tap-/, '').replace(/^0+/, '');
                        if (cleanSaved === cleanEp) {
                            prog = allProgress[k];
                            break;
                        }
                    }
                }
            }
            if (!prog) return { currentTime: 0, duration: 0, percentage: 0 };
        } else {
            prog = allProgress[slug];
        }
        if (!prog) return { currentTime: 0, duration: 0, percentage: 0 };
        const isNearEnd = prog.duration > 0 && ((prog.duration - prog.currentTime <= 15) || (prog.currentTime / prog.duration >= 0.95));
        if (isNearEnd || prog.completed) {
            return Object.assign({}, prog, { currentTime: 0, percentage: 100, completed: true });
        }
        return prog;
    } catch (_) {
        return { currentTime: 0, duration: 0, percentage: 0 };
    }
}

function safeAddToHistory(movie, episodeName, extra) {
    if (!movie || !movie.slug) return;
    const invoke = () => {
        if (typeof STORAGE_KEYS !== 'undefined' && typeof userService !== 'undefined' && typeof userService.addToHistory === 'function') {
            try {
                userService.addToHistory(movie, episodeName, extra);
            } catch (_) {}
            return true;
        }
        return false;
    };
    if (!invoke()) {
        if (document.readyState === 'complete') {
            setTimeout(invoke, 300);
        } else {
            document.addEventListener('DOMContentLoaded', () => { invoke(); }, { once: true });
        }
    }
}

function safeSaveWatchProgress(slug, currentTime, duration, episodeSlug, movie) {
    if (!slug) return;
    if (typeof STORAGE_KEYS !== 'undefined' && typeof userService !== 'undefined' && typeof userService.saveWatchProgress === 'function') {
        try {
            userService.saveWatchProgress(slug, currentTime, duration, episodeSlug, movie);
        } catch (_) {}
    }
}

function _hasBilingualCatalogSlug(slug) {
    if (!slug) return false;
    const s = window.__BILINGUAL_SLUGS__;
    if (!s) return false;
    if (typeof s.has === 'function') return s.has(slug);
    if (Array.isArray(s)) return s.includes(slug);
    return false;
}

async function ensureBilingualSlugsLoaded() {
    const existing = window.__BILINGUAL_SLUGS__;
    if (existing && ((typeof existing.size === 'number' && existing.size > 0) || (Array.isArray(existing) && existing.length > 0))) {
        return existing;
    }
    if (window.__bilingualSlugsFetchPromise) return window.__bilingualSlugsFetchPromise;
    window.__bilingualSlugsFetchPromise = fetch('/api/bilingual-slugs')
        .then(r => (r.ok ? r.json() : null))
        .then(data => {
            const list = Array.isArray(data) ? data : (Array.isArray(data?.slugs) ? data.slugs : []);
            window.__BILINGUAL_SLUGS__ = new Set(list);
            return window.__BILINGUAL_SLUGS__;
        })
        .catch(() => {
            window.__bilingualSlugsFetchPromise = null;
            return window.__BILINGUAL_SLUGS__ || null;
        });
    return window.__bilingualSlugsFetchPromise;
}

async function isKnownBilingualMovie(slug, movie) {
    if (window.__SSR_IS_BILINGUAL__ === true) return true;
    if (requestedVariant === 'song-ngu') return true;
    if (_hasBilingualCatalogSlug(slug)) return true;

    const m = movie || currentMovie || window.initialMovie;
    if (m) {
        if (Array.isArray(m.episodes) && m.episodes.some(s => isBilingualServer(s))) return true;
        const lang = String(m.lang || '').toLowerCase();
        const title = String(m.name || '').toLowerCase();
        const cats = Array.isArray(m.category) ? m.category : [];
        if (lang.includes('song ngữ') || lang.includes('song ngu') || title.includes('song ngữ')) return true;
        if (cats.some(c => String(typeof c === 'string' ? c : (c?.name || c?.slug || '')).toLowerCase().includes('song'))) return true;
    }

    try {
        const pref = typeof readServerPreference === 'function' ? readServerPreference(slug) : null;
        if (pref && (pref.type === 'song-ngu' || (pref.name && String(pref.name).toLowerCase().includes('song ngữ')))) {
            return true;
        }
    } catch (_) {}

    // Only fetch /api/bilingual-slugs if head.ejs did not already inject a populated Set
    const s = window.__BILINGUAL_SLUGS__;
    const hasPopulatedCatalog = s && ((typeof s.size === 'number' && s.size > 0) || (Array.isArray(s) && s.length > 0));
    if (!hasPopulatedCatalog) {
        await ensureBilingualSlugsLoaded();
        if (_hasBilingualCatalogSlug(slug)) return true;
    }
    return false;
}

function notifyWatchPlayerReady() {
    if (window._aphimPlayerReadyDispatched) return;
    window._aphimPlayerReadyDispatched = true;
    try {
        window.dispatchEvent(new Event('aphim:playerReady'));
    } catch (_) {}
}

async function bootWatchPage() {
    if (window._aphimWatchBooted) return;
    window._aphimWatchBooted = true;
    const urlParams = new URLSearchParams(window.location.search);
    let slug = urlParams.get('slug');
    let episodeSlug = urlParams.get('episode');
    let serverIndex = urlParams.get('server');
    requestedServerParam = serverIndex;
    requestedVariant = urlParams.get('version') || urlParams.get('variant') || null;

    const pathname = window.location.pathname.toLowerCase();
    if (!slug && (pathname.startsWith('/xem-phim/') || pathname.startsWith('/watch/'))) {
        const parts = window.location.pathname.split('/').filter(Boolean); // ["xem-phim"|"watch", "slug", "episode", "variant"]
        if (parts.length >= 2) {
            slug = parts[1];
            let rawEp = parts[2] || null;
            let rawVar = parts[3] || null;

            if (rawVar) {
                requestedVariant = rawVar.toLowerCase();
            }

            if (rawEp) {
                const knownVariants = ['thuyet-minh', 'long-tieng', 'vietsub', 'song-ngu', 'ban-cam', 'raw'];
                if (knownVariants.includes(rawEp.toLowerCase())) {
                    requestedVariant = rawEp.toLowerCase();
                    rawEp = null;
                } else {
                    const variantSuffixes = [
                        { suffix: '-thuyet-minh', key: 'thuyet-minh' },
                        { suffix: '-long-tieng', key: 'long-tieng' },
                        { suffix: '-vietsub', key: 'vietsub' },
                        // updateWatchUrlState SINH RA hậu tố '-song-ngu' nhưng trước đây parser không đọc
                        // lại được ⇒ ý định "xem Song Ngữ" mất ngay từ URL, episodeSlug còn dính hậu tố
                        // ("1-song-ngu") nên không khớp tập nào, rơi về Nguồn 1 (embed bị chặn → khung xám).
                        { suffix: '-song-ngu', key: 'song-ngu' },
                        { suffix: '-ban-cam', key: 'ban-cam' }
                    ];
                    for (const v of variantSuffixes) {
                        if (rawEp.toLowerCase().endsWith(v.suffix)) {
                            requestedVariant = v.key;
                            rawEp = rawEp.slice(0, -v.suffix.length);
                            break;
                        }
                    }
                }
            }

            episodeSlug = rawEp;
            if (episodeSlug && episodeSlug.startsWith('tap-')) {
                episodeSlug = episodeSlug.replace('tap-', '');
            }
        }
    }

    if (!slug && window.initialMovie && window.initialMovie.slug) {
        slug = window.initialMovie.slug;
    }
    if (!requestedVariant && window.activeVariant) {
        requestedVariant = window.activeVariant;
    }
    if (!slug) {
        console.warn('[Watch] No movie slug provided, staying on current page.');
        return;
    }

    try {
        sessionStorage.setItem('aphim_last_watched_slug', slug);
        if (episodeSlug) sessionStorage.setItem('aphim_last_watched_ep', episodeSlug);
    } catch (e) { }

    await loadMovieAndPlay(slug, episodeSlug);
    setupVideoPlayer();

    // ⚡ Trì hoãn nạp phim đề xuất khi CPU rảnh và CHỈ khi container thực sự tồn tại trên DOM
    if (document.getElementById('recommendations-list') || document.querySelector('.watch-rec-container')) {
        if ('requestIdleCallback' in window) {
            requestIdleCallback(() => loadRecommendations(), { timeout: 3000 });
        } else {
            setTimeout(() => loadRecommendations(), 2000);
        }
    }
}
// Note: bootWatchPage() is invoked at the bottom of watch.js after all top-level const/let declarations are initialized.

// ─── SEO MULTI-VARIANT HELPERS (Vietsub, Thuyết Minh, Lồng Tiếng, Song Ngữ) ───
function getServerTypeTag(serverOrName, movie) {
    let raw = '';
    if (typeof serverOrName === 'string') {
        raw = serverOrName.toLowerCase();
    } else if (serverOrName) {
        raw = ((serverOrName.server_name || '') + ' ' + (serverOrName.original_server_name || '')).toLowerCase();
    }
    if (raw.includes('song ngữ') || raw.includes('song ngu') || raw.includes('bilingual')) return 'song-ngu';
    if (raw.includes('thuyết minh') || raw.includes('thuyet minh')) return 'thuyet-minh';
    if (raw.includes('lồng tiếng') || raw.includes('long tieng')) return 'long-tieng';
    if (raw.includes('vietsub')) return 'vietsub';
    // 🌟 QUAN TRỌNG: Không dùng movie.lang để ép server thường thành song-ngu!
    // Các server không có chữ 'song ngữ' thì luôn là vietsub để ưu tiên phát tức thì
    if (movie && movie.lang) {
        const mLang = movie.lang.toLowerCase();
        if (mLang.includes('thuyết minh') || mLang.includes('thuyet minh')) return 'thuyet-minh';
        if (mLang.includes('lồng tiếng') || mLang.includes('long tieng')) return 'long-tieng';
    }
    return 'vietsub';
}

function saveServerPreference(movieSlug, serverIndex, serverObj) {
    if (!movieSlug) return;
    try {
        const rawName = serverObj ? (serverObj.original_server_name || serverObj.server_name || '') : '';
        const prefType = getServerTypeTag(serverObj);
        const pref = {
            index: serverIndex,
            name: rawName,
            type: prefType,
            updatedAt: Date.now()
        };
        localStorage.setItem('aphim_server_pref_' + movieSlug, JSON.stringify(pref));
        localStorage.setItem('aphim_server_' + movieSlug, String(serverIndex));
        sessionStorage.setItem('aphim_server_' + movieSlug, String(serverIndex));
        if (prefType === 'song-ngu') {
            localStorage.setItem('aphim_preferred_variant', 'song-ngu');
        } else if (prefType === 'thuyet-minh' || prefType === 'long-tieng') {
            localStorage.setItem('aphim_preferred_variant', prefType);
        }
    } catch (e) { }
}

function readServerPreference(movieSlug) {
    if (!movieSlug) return null;
    try {
        const prefStr = localStorage.getItem('aphim_server_pref_' + movieSlug);
        if (prefStr) {
            const parsed = JSON.parse(prefStr);
            if (parsed && typeof parsed === 'object') return parsed;
        }
        const oldNum = localStorage.getItem('aphim_server_' + movieSlug);
        if (oldNum !== null && !isNaN(oldNum)) {
            return { index: parseInt(oldNum, 10), type: null, name: null };
        }
        // Ghi nhớ sở thích toàn cục: Không ép song-ngu cho phim mới, để mặc định Vietsub đầu tiên
    } catch (e) { }
    return null;
}

// ──────────────────────────────────────────────────────────────────────────────
// CHẤM ĐIỂM CHẤT LƯỢNG NGUỒN PHÁT (dùng cho mọi phim khi chưa chỉ định server)
//   4 = mọi tập có link_m3u8 (HLS tự quản lý buffer, không bị chặn Cloudflare)
//   3 = một phần tập có link_m3u8
//   2 = chỉ có embed, nhưng embed KHÔNG nằm trong danh sách bị chặn
//   1 = chỉ có embed bị chặn (embed*.streamc.xyz → trả 403, trình duyệt hiện khung xám)
//   0 = không có link nào
// ──────────────────────────────────────────────────────────────────────────────
const BLOCKED_EMBED_HOSTS = ['streamc.xyz'];

function getEmbedHost(link) {
    if (!link || typeof link !== 'string') return '';
    try {
        return new URL(link, window.location.origin).hostname.toLowerCase();
    } catch (e) {
        return '';
    }
}

function isBlockedEmbedLink(link) {
    const host = getEmbedHost(link);
    if (!host) return false;
    return BLOCKED_EMBED_HOSTS.some(b => host === b || host.endsWith('.' + b));
}

// 🌟 VSMov Direct Native HLS Derivation + CDN Family / Speed Tier Engine
function deriveVsmovMasterM3u8(embedUrl) {
    if (!embedUrl || typeof embedUrl !== 'string') return '';
    const m = embedUrl.trim().match(/^https?:\/\/(v\d+\.streamvsmov\.com)\/video\/([a-zA-Z0-9_-]+)/i);
    if (!m) return '';
    return `https://${m[1]}/stream/${m[2]}/master.m3u8`;
}

function enrichEpisodeLinks(ep) {
    if (!ep || typeof ep !== 'object') return ep;
    if (ep.prefer_embed === true) return ep;
    const m3u8 = typeof ep.link_m3u8 === 'string' ? ep.link_m3u8.trim() : '';
    const embed = typeof ep.link_embed === 'string' ? ep.link_embed.trim() : '';
    if (!m3u8 && embed) {
        const derived = deriveVsmovMasterM3u8(embed);
        if (derived) {
            ep.link_m3u8 = derived;
        }
    }
    return ep;
}

// Giải mã URL gốc bên trong link proxy (/seg?url=..., /m3u8?url=..., /api/proxy/m3u8?url=...)
function unwrapAphimProxyUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    const s = rawUrl.trim();
    if (!s) return '';
    try {
        const base = (typeof location !== 'undefined' && location && location.origin && location.origin !== 'null')
            ? location.origin
            : 'https://aphim.store';
        const parsed = new URL(s, base);
        const isProxyPath =
            /^\/(?:seg|m3u8)\b/i.test(parsed.pathname) ||
            /\/api\/proxy\/(?:m3u8|media)\b|\/api\/bilingual\/(?:stream|media)\b/i.test(parsed.pathname);
        if (isProxyPath) {
            const inner = parsed.searchParams.get('url');
            if (inner && inner.trim()) return inner.trim();
        }
    } catch (_) {
        const m = s.match(/(?:^|[?&])url=([^&#]+)/i);
        if (m && m[1]) {
            try { return decodeURIComponent(m[1]).trim(); } catch (_e) { return m[1].trim(); }
        }
    }
    return s;
}

// Nhận diện URL proxy có chữ ký (vd: https://hls.aphim.store/seg?url=...&e=...&s=...) — KHÔNG sửa url= làm vỡ chữ ký!
function isSignedAphimProxyUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    const s = rawUrl.trim();
    if (!s) return false;
    try {
        const base = (typeof location !== 'undefined' && location && location.origin && location.origin !== 'null')
            ? location.origin
            : 'https://aphim.store';
        const parsed = new URL(s, base);
        if (!/^\/(?:seg|m3u8)\b/i.test(parsed.pathname)) return false;
        if (!parsed.searchParams.has('url')) return false;
        const asiaOrigin = typeof getActiveAsiaHlsProxyOrigin === 'function' ? getActiveAsiaHlsProxyOrigin() : '';
        return Boolean(
            parsed.searchParams.has('s') ||
            parsed.searchParams.has('sig') ||
            (asiaOrigin && parsed.origin === asiaOrigin)
        );
    } catch (_) {
        return /\/(?:seg|m3u8)\?[^#]*\burl=/i.test(s) && /[?&](?:s|sig)=/i.test(s);
    }
}

// Nhận diện họ CDN của luồng phát: 'r2' | 'vsmov' | 'vicdn' | 'oncdn' | 'kkphim' | 'other'
function getStreamCdnFamily(rawUrl) {
    const s = String(rawUrl || '').trim();
    if (!s) return '';
    let target = unwrapAphimProxyUrl(s) || s;
    try {
        const parsed = new URL(s, window.location.origin);
        if (/\/api\/stream\//i.test(parsed.pathname)) return 'r2';
        const host = new URL(target, window.location.origin).hostname.toLowerCase();
        if (!host) return 'other';
        if (host.endsWith('.r2.dev') || host === 'r2.dev') return 'r2';
        if (host === 'streamvsmov.com' || host.endsWith('.streamvsmov.com')) return 'vsmov';
        if (host === 'vicdn.cc' || host.endsWith('.vicdn.cc') || host.endsWith('vicdn-cc.pages.dev')) return 'vicdn';
        if (host === 'oncdn.vip' || host.endsWith('.oncdn.vip') || host === 'tophim.vip' || host.endsWith('.tophim.vip')) return 'oncdn';
        if (/(?:^|\.)kkphimplayer\d*\./i.test(host) || /(?:^|\.)kkphim/i.test(host) || /(?:^|\.)kvp\d+\./i.test(host) || /(?:^|\.)phim1280\./i.test(host)) {
            return 'kkphim';
        }
        return 'other';
    } catch (_) {
        const lower = target.toLowerCase();
        if (lower.includes('/api/stream/') || lower.includes('.r2.dev')) return 'r2';
        if (lower.includes('streamvsmov.com')) return 'vsmov';
        if (lower.includes('vicdn.cc') || lower.includes('vicdn-cc.pages.dev')) return 'vicdn';
        if (lower.includes('oncdn.vip') || lower.includes('tophim.vip')) return 'oncdn';
        if (lower.includes('kkphim') || /kvp\d+\./i.test(lower) || lower.includes('phim1280.')) return 'kkphim';
        return 'other';
    }
}
window.getStreamCdnFamily = getStreamCdnFamily;

// Xếp hạng tốc độ máy chủ (0 = nhanh nhất -> 7 = rỗng/chết):
//   0: R2 / Custom VIP (/api/stream/, .r2.dev)
//   1: VSMov HLS (streamvsmov.com/stream/, 16.4 MB/s CF HIT) & ViCDN CF Edge (vicdn.cc)
//   2: Direct HLS khác (không phải KKPhim/OnCDN)
//   3: Direct KKPhim / KVP (kkphimplayer*, kvp*)
//   4: Slow OnCDN (oncdn.vip)
//   5: Embed sạch (không bị chặn)
//   6: Embed bị chặn (streamc.xyz)
//   7: Không có link khả dụng
function getServerSpeedTier(server, requestedEpSlug) {
    if (!server || !Array.isArray(server.server_data) || server.server_data.length === 0) return 7;
    let sampleEp = null;
    if (requestedEpSlug && typeof findEpisodeInServer === 'function') {
        sampleEp = findEpisodeInServer(server, requestedEpSlug);
    }
    if (!sampleEp) {
        sampleEp = server.server_data.find(e => e && (e.link_m3u8 || e.link_embed)) || server.server_data[0];
    }
    if (!sampleEp) return 7;
    enrichEpisodeLinks(sampleEp);
    const m3u8 = typeof sampleEp.link_m3u8 === 'string' ? sampleEp.link_m3u8.trim() : '';
    const embed = typeof sampleEp.link_embed === 'string' ? sampleEp.link_embed.trim() : '';
    const hasUsableHls = Boolean(
        m3u8 &&
        !m3u8.includes('chophim') &&
        !m3u8.includes('stringdeptrai') &&
        !m3u8.includes('/api/playback/manifest')
    );
    if (hasUsableHls) {
        const fam = getStreamCdnFamily(m3u8);
        if (fam === 'r2') return 0;
        if (fam === 'vsmov' || fam === 'vicdn') return 1;
        if (fam === 'other') return 2;
        if (fam === 'kkphim') return 3;
        if (fam === 'oncdn') return 4;
        return 2;
    }
    if (embed) {
        if (isBlockedEmbedLink(embed) || embed.toLowerCase().includes('opstream')) return 6;
        return 5;
    }
    return 7;
}
window.getServerSpeedTier = getServerSpeedTier;

function showSubtleSwitchToast(message) {
    if (!message || typeof document === 'undefined') return;
    try {
        const host = document.getElementById('aphim-player-wrapper');
        if (!host) {
            if (typeof window.showToast === 'function') {
                window.showToast(message, 'info', 2400);
            }
            return;
        }
        const old = document.getElementById('aphim-subtle-cdn-toast');
        if (old) old.remove();
        const el = document.createElement('div');
        el.id = 'aphim-subtle-cdn-toast';
        el.style.cssText = 'position:absolute;top:14px;left:50%;transform:translateX(-50%) translateY(-4px);z-index:35;pointer-events:none;background:linear-gradient(155deg,rgba(255,255,255,0.14) 0%,rgba(255,255,255,0.04) 100%),rgba(15,19,28,0.78);backdrop-filter:blur(22px) saturate(180%);-webkit-backdrop-filter:blur(22px) saturate(180%);border:1px solid rgba(255,255,255,0.16);color:#f8fafc;font-size:12px;font-weight:600;padding:6px 14px;border-radius:9999px;box-shadow:inset 0 1px 0 rgba(255,255,255,0.22),0 10px 28px rgba(0,0,0,0.42);opacity:0;transition:opacity 0.22s cubic-bezier(0.22,1,0.36,1),transform 0.22s cubic-bezier(0.22,1,0.36,1);white-space:nowrap;max-width:90%;overflow:hidden;text-overflow:ellipsis;';
        el.textContent = message;
        host.appendChild(el);
        requestAnimationFrame(() => {
            el.style.opacity = '1';
            el.style.transform = 'translateX(-50%) translateY(0)';
        });
        clearTimeout(window._aphimSubtleToastTimer);
        window._aphimSubtleToastTimer = setTimeout(() => {
            el.style.opacity = '0';
            setTimeout(() => { try { el.remove(); } catch (_) {} }, 240);
        }, 2400);
    } catch (_) {}
}

// ── 🛡️ APHIM FRAG LOADER HELPERS (PNG-TS 188B + 637B VSMov Unmasking + convertv10+ Map + Clean Retry) ──
const APHIM_AD_SEGMENT_RE = /(\/v\d+\/[a-f0-9]{16,}\/segment_\d+\.ts|\/adjump\/|\/ad_segment\/|\/ads\/segment_)/i;
const APHIM_CONVERT_V_RE = /(^|\/)(convertv\d+)\/([^\/?#]+\.ts(?:\?[^#]*)?)$/i;
const APHIM_MAX_CONVERT_FALLBACKS = 2000;

function getAphimSegmentHost(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    try {
        return new URL(rawUrl, window.location.origin).host.toLowerCase();
    } catch (_) {
        return '';
    }
}

function rememberConvertVHost(host) {
    if (!host || _aphimConvertV9RequiredHosts.has(host)) return;
    if (_aphimConvertV9RequiredHosts.size >= 50) {
        const oldest = _aphimConvertV9RequiredHosts.values().next().value;
        if (oldest !== undefined) _aphimConvertV9RequiredHosts.delete(oldest);
    }
    _aphimConvertV9RequiredHosts.add(host);
}

// Quét tìm offset MPEG-TS thật (3 sync byte 0x47 liên tiếp tại i, i+188, i+376) sau header PNG giả mạo (188B oncdn.vip / 637B p25.streamvsmov.com)
function findPngDisguisedTsOffset(u8) {
    if (!u8 || u8.byteLength < 189) return 0;
    if (u8[0] !== 0x89 || u8[1] !== 0x50 || u8[2] !== 0x4E || u8[3] !== 0x47) {
        return 0;
    }
    const len = u8.byteLength;
    const maxScan = Math.min(4096, len - 377);
    for (let i = 0; i <= maxScan; i++) {
        if (u8[i] === 0x47 && u8[i + 188] === 0x47 && u8[i + 376] === 0x47) {
            return i;
        }
    }
    // Fallback cho phân đoạn cuối rất ngắn (< 3 gói TS) có header 188B chuẩn
    if (len >= 189 && u8[188] === 0x47 && (len < 377 || u8[376] === 0x47)) {
        return 188;
    }
    return 0;
}

// Quét bóc mặt nạ PNG (0x89 0x50 0x4E 0x47) cho cả 188B oncdn.vip lẫn 637B p25.streamvsmov.com (ArrayBuffer + ArrayBuffer.isView)
function unmaskPngDisguisedTs(data) {
    if (!data) return data;
    let u8 = null;
    let isView = false;
    if (data instanceof ArrayBuffer) {
        u8 = new Uint8Array(data);
    } else if (ArrayBuffer.isView(data)) {
        isView = true;
        u8 = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    } else {
        return data;
    }
    const len = u8.byteLength;
    const syncOffset = findPngDisguisedTsOffset(u8);
    if (syncOffset > 0) {
        if (isView) {
            return data.buffer.slice(data.byteOffset + syncOffset, data.byteOffset + len);
        }
        return data.slice(syncOffset);
    }
    return data;
}

function sanitizeAphimHlsPlaylist(m3u8Text, convertFallbackMap) {
    if (typeof m3u8Text !== 'string' || !m3u8Text.includes('#EXTINF:')) return m3u8Text;
    if (!/(?:DISCONTINUITY|convertv|segment_\d+\.ts|adjump|ad_segment)/i.test(m3u8Text)) {
        return m3u8Text;
    }
    const rawLines = m3u8Text.split(/\r?\n/);
    const out = [];
    let pendingDiscontinuity = false;
    let suppressNextDiscontinuity = false;
    let hasEmittedMediaSegment = false;

    for (let i = 0; i < rawLines.length; i++) {
        const line = rawLines[i].trim();
        if (!line) continue;

        if (line === '#EXT-X-DISCONTINUITY') {
            if (!suppressNextDiscontinuity && hasEmittedMediaSegment) {
                pendingDiscontinuity = true;
            }
            continue;
        }

        if (line.startsWith('#EXTINF:')) {
            const metaLines = [line];
            let j = i + 1;
            while (j < rawLines.length) {
                const nextTrimmed = rawLines[j].trim();
                if (!nextTrimmed) { j++; continue; }
                if (nextTrimmed.startsWith('#') && !nextTrimmed.startsWith('#EXTINF:') && nextTrimmed !== '#EXT-X-DISCONTINUITY' && !nextTrimmed.startsWith('#EXT-X-ENDLIST')) {
                    metaLines.push(nextTrimmed);
                    j++;
                    continue;
                }
                break;
            }

            if (j < rawLines.length && !rawLines[j].trim().startsWith('#')) {
                let segUri = rawLines[j].trim();
                const decodedSegUri = unwrapAphimProxyUrl(segUri);
                i = j;

                if (APHIM_AD_SEGMENT_RE.test(decodedSegUri)) {
                    pendingDiscontinuity = false;
                    suppressNextDiscontinuity = true;
                    if (out.length > 0 && out[out.length - 1] === '#EXT-X-KEY:METHOD=NONE') {
                        out.pop();
                    }
                    continue;
                }

                const cvMatch = decodedSegUri.match(APHIM_CONVERT_V_RE);
                const isSignedProxy = isSignedAphimProxyUrl(segUri);
                if (cvMatch && !isSignedProxy) {
                    const matchedFolder = cvMatch[2];
                    const cleanFileName = cvMatch[3].split('?')[0];
                    if (convertFallbackMap && cleanFileName) {
                        if (convertFallbackMap.size >= APHIM_MAX_CONVERT_FALLBACKS) {
                            const oldestKey = convertFallbackMap.keys().next().value;
                            if (oldestKey !== undefined) convertFallbackMap.delete(oldestKey);
                        }
                        convertFallbackMap.set(cleanFileName, matchedFolder);
                    }
                    if (decodedSegUri === segUri) {
                        segUri = segUri.replace(APHIM_CONVERT_V_RE, '$1$3');
                    } else {
                        // Unsigned proxy URL (vd /api/proxy/media?url=...): giải mã, bỏ convertv* và mã hóa lại
                        try {
                            const base = (typeof location !== 'undefined' && location && location.origin && location.origin !== 'null') ? location.origin : 'https://aphim.store';
                            const u = new URL(segUri, base);
                            const cleanedInner = decodedSegUri.replace(APHIM_CONVERT_V_RE, '$1$3');
                            u.searchParams.set('url', cleanedInner);
                            segUri = segUri.startsWith('/') ? (u.pathname + u.search + u.hash) : u.href;
                        } catch (_) {}
                    }
                    pendingDiscontinuity = false;
                    suppressNextDiscontinuity = true;
                } else {
                    if (pendingDiscontinuity && !suppressNextDiscontinuity && hasEmittedMediaSegment) {
                        out.push('#EXT-X-DISCONTINUITY');
                    }
                    pendingDiscontinuity = false;
                    suppressNextDiscontinuity = false;
                }

                for (const mLine of metaLines) out.push(mLine);
                out.push(segUri);
                hasEmittedMediaSegment = true;
                continue;
            }
        }

        if (line === '#EXT-X-KEY:METHOD=NONE') {
            let lookahead = i + 1;
            let nextUri = '';
            while (lookahead < rawLines.length && lookahead <= i + 5) {
                const l = rawLines[lookahead].trim();
                if (l && !l.startsWith('#')) { nextUri = l; break; }
                lookahead++;
            }
            if (nextUri && APHIM_AD_SEGMENT_RE.test(unwrapAphimProxyUrl(nextUri))) {
                continue;
            }
        }

        out.push(line);
    }
    return out.join('\n') + '\n';
}

const APHIM_PREFETCH_ALLOWED_HOST_RE = /(?:^|\.)(?:streamvsmov\.com|vsmov\.com|oncdn\.vip|vicdn\.cc|kvp\d+\.com|kkphimplayer\d*\.com|phim1280\.tv)$/i;
const APHIM_PREFETCH_FORBIDDEN_PATH_RE = /\/api\/(?:proxy|stream|bilingual)\//i;
const APHIM_KKPHIM_HOST_RE = /(?:^|\.)(?:kvp\d+\.com|kkphimplayer\d*\.com|phim1280\.tv)$/i;

function markAsiaProxyTemporarilyDegraded(reason) {
    try {
        window._aphimAsiaProxyCooldownUntil = Date.now() + 90000;
        console.warn('⚠️ [Asia Edge Proxy] Tạm nghỉ 90s do phản hồi chậm/lỗi:', reason || 'timeout');
    } catch (_) {}
}

function getActiveAsiaHlsProxyOrigin() {
    try {
        if (typeof location !== 'undefined' && location.search) {
            const q = new URLSearchParams(location.search).get('cfproxy');
            if (q) {
                const u = new URL(q.trim());
                if (u.protocol === 'https:' || (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'))) {
                    return u.origin;
                }
            }
        }
        if (typeof window !== 'undefined' && window._aphimAsiaProxyCooldownUntil && Date.now() < window._aphimAsiaProxyCooldownUntil) {
            return '';
        }
        // Tắt mặc định hls.aphim.store để tránh vượt hạn mức TX trên OrangeVPS (chỉ bật thủ công qua ?cfproxy=... hoặc ENABLE_ASIA_HLS_PROXY=1)
        const cfg = (typeof window !== 'undefined' && window.__APHIM_ENABLE_ASIA_HLS_PROXY__ === true)
            ? String(window.__APHIM_ASIA_HLS_PROXY__ || '').trim()
            : '';
        if (cfg) {
            const u = new URL(cfg);
            if (u.protocol === 'https:') return u.origin;
        }
    } catch (_) {}
    return '';
}

function buildAsiaHlsProxyUrl(rawM3u8, proxyOrigin) {
    const base = `${proxyOrigin}/m3u8?url=${encodeURIComponent(rawM3u8)}`;
    const tk = (typeof window !== 'undefined' && typeof window.__APHIM_ASIA_HLS_TOKEN__ === 'string')
        ? window.__APHIM_ASIA_HLS_TOKEN__.trim()
        : '';
    return tk ? `${base}&${tk}` : base;
}

function isEligibleAphimPrefetchUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    try {
        const base = (typeof location !== 'undefined' && location && location.href)
            ? location.href
            : 'https://aphim.store/';
        const parsed = new URL(rawUrl, base);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;

        // Cho phép Worker Asia/CF Edge Proxy (/seg?url=...) khi được kích hoạt
        const asiaOrigin = getActiveAsiaHlsProxyOrigin();
        if (asiaOrigin && parsed.origin === asiaOrigin && parsed.pathname === '/seg') {
            return true;
        }

        // Chỉ mở prefetch qua /api/proxy/media trên môi trường test local (localhost/127.0.0.1) cho VSMov;
        // Trên production https://aphim.store luôn đi 100% DIRECT và cấm tuyệt đối /api/proxy/*!
        const isLocalDev = typeof location !== 'undefined' && (location.hostname === 'localhost' || location.hostname === '127.0.0.1');
        if (isLocalDev && parsed.pathname.startsWith('/api/proxy/media')) {
            const inner = parsed.searchParams.get('url') || '';
            if (inner && /(?:streamvsmov\.com|vsmov\.com|oncdn\.vip|vicdn\.cc)/i.test(inner)) {
                return true;
            }
            return false;
        }

        if (APHIM_PREFETCH_FORBIDDEN_PATH_RE.test(parsed.pathname)) return false;
        return APHIM_PREFETCH_ALLOWED_HOST_RE.test(parsed.hostname);
    } catch (_) {
        return false;
    }
}

function parseAphimMediaPlaylistSegments(m3u8Text, baseUrl) {
    if (typeof m3u8Text !== 'string' || !m3u8Text.includes('#EXTINF:')) return [];
    // Bỏ qua playlist dùng #EXT-X-BYTERANGE (nhiều mảnh dùng chung 1 URL với Range khác nhau)
    if (m3u8Text.includes('#EXT-X-BYTERANGE')) return [];
    const lines = m3u8Text.split(/\r?\n/);
    const urls = [];
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line || !line.startsWith('#EXTINF:')) continue;
        let j = i + 1;
        while (j < lines.length) {
            const next = lines[j].trim();
            if (!next) { j++; continue; }
            if (next.startsWith('#')) {
                if (next.startsWith('#EXTINF:') || next.startsWith('#EXT-X-ENDLIST')) break;
                j++;
                continue;
            }
            try {
                urls.push(baseUrl ? new URL(next, baseUrl).href : next);
            } catch (_) {
                urls.push(next);
            }
            i = j;
            break;
        }
    }
    return urls;
}

function isAphimMobileHlsEnv() {
    if (typeof window === 'undefined') return false;
    const w = Number(window.innerWidth || 0);
    if (w > 0 && w <= 850) return true;
    const ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
    if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
    if (w > 0 && w <= 1024 && typeof window.matchMedia === 'function') {
        try {
            if (window.matchMedia('(pointer: coarse)').matches) return true;
        } catch (_) {}
    }
    return false;
}

class AphimParallelSegmentPrefetcher {
    constructor(options = {}) {
        const isMobile = typeof options.isMobile === 'boolean'
            ? options.isMobile
            : isAphimMobileHlsEnv();
        this._isMobile = isMobile;
        this._windowSize = Math.max(1, Number(options.windowSize) || (isMobile ? 2 : 3));
        this._maxPoolSize = Math.max(2, Number(options.maxPoolSize) || 4);
        this._initialDelayMs = Number.isFinite(options.initialDelayMs) ? Math.max(0, options.initialDelayMs) : 120;
        this._farSeekThreshold = Math.max(2, Number(options.farSeekThreshold) || 4);
        this._fetch = typeof options.fetch === 'function'
            ? options.fetch
            : (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
        this._unmaskFn = typeof options.unmaskFn === 'function' ? options.unmaskFn : unmaskPngDisguisedTs;
        this._isEligibleUrl = typeof options.isEligibleUrl === 'function' ? options.isEligibleUrl : isEligibleAphimPrefetchUrl;
        this._navigator = options.navigator || (typeof navigator !== 'undefined' ? navigator : null);
        this._now = typeof options.now === 'function'
            ? options.now
            : () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());
        this._convertFallbackMap = options.convertFallbackMap || null;

        this._destroyed = false;
        this._segmentUrls = [];
        this._urlToIndex = new Map();
        this._prefetchedMap = new Map();
        this._lastActiveIdx = -1;
        this._windowTimer = null;
        this._stats = {
            hitsReady: 0,
            hitsInFlight: 0,
            misses: 0,
            fallbacks: 0,
            started: 0,
            completed: 0,
            failed: 0,
            evicted: 0,
            poolResets: 0,
            skippedNet: 0
        };
    }

    _isNetworkConstrained() {
        const nav = this._navigator;
        const conn = nav && (nav.connection || nav.mozConnection || nav.webkitConnection);
        if (!conn) return false;
        if (conn.saveData === true) return true;
        const eff = String(conn.effectiveType || '').toLowerCase();
        return eff === '2g' || eff === 'slow-2g';
    }

    _clearWindowTimer() {
        if (this._windowTimer !== null) {
            clearTimeout(this._windowTimer);
            this._windowTimer = null;
        }
    }

    _countInFlight() {
        let count = 0;
        for (const entry of this._prefetchedMap.values()) {
            if (entry && entry.status === 'pending') count++;
        }
        return count;
    }

    _resolvePrefetchUrl(rawUrl) {
        if (!rawUrl || !this._convertFallbackMap || this._convertFallbackMap.size === 0) return rawUrl;
        if (isSignedAphimProxyUrl(rawUrl)) return rawUrl;
        const innerUrl = unwrapAphimProxyUrl(rawUrl) || rawUrl;
        const preHost = getAphimSegmentHost(innerUrl);
        if (preHost && _aphimConvertV9RequiredHosts.has(preHost)) {
            const urlNoQuery = innerUrl.split('?')[0];
            const fileName = urlNoQuery.substring(urlNoQuery.lastIndexOf('/') + 1);
            const matchedFolder = this._convertFallbackMap.get(fileName);
            if (matchedFolder && !innerUrl.includes(`/${matchedFolder}/`)) {
                const rewrittenInner = innerUrl.replace(/\/([^\/?#]+\.ts)(\?.*)?$/i, `/${matchedFolder}/$1$2`);
                if (innerUrl === rawUrl) return rewrittenInner;
                try {
                    const base = (typeof location !== 'undefined' && location && location.origin && location.origin !== 'null') ? location.origin : 'https://aphim.store';
                    const u = new URL(rawUrl, base);
                    u.searchParams.set('url', rewrittenInner);
                    return rawUrl.startsWith('/') ? (u.pathname + u.search + u.hash) : u.href;
                } catch (_) {}
            }
        }
        return rawUrl;
    }

    setPlaylist(m3u8Text, baseUrl) {
        if (this._destroyed) return 0;
        const rawUrls = parseAphimMediaPlaylistSegments(m3u8Text, baseUrl);
        if (rawUrls.length === 0) {
            this._segmentUrls = [];
            this._urlToIndex.clear();
            this._lastActiveIdx = -1;
            this.resetPool('empty-playlist');
            return 0;
        }
        const resolvedUrls = rawUrls.map((u) => this._resolvePrefetchUrl(u));
        const samePlaylist =
            resolvedUrls.length === this._segmentUrls.length &&
            resolvedUrls[0] === this._segmentUrls[0] &&
            resolvedUrls[resolvedUrls.length - 1] === this._segmentUrls[this._segmentUrls.length - 1];
        if (samePlaylist) return resolvedUrls.length;

        const nextMap = new Map();
        for (let i = 0; i < resolvedUrls.length; i++) {
            if (!nextMap.has(resolvedUrls[i])) {
                nextMap.set(resolvedUrls[i], i);
            }
        }

        // Hủy các mảnh prefetch cũ không còn thuộc media playlist mới (ví dụ vừa đổi mức ABR)
        for (const [url, entry] of this._prefetchedMap.entries()) {
            if (!nextMap.has(url)) {
                entry.abortedByPool = true;
                if (entry.controller) {
                    try { entry.controller.abort(); } catch (_) {}
                    entry.controller = null;
                }
                entry.data = null;
                this._prefetchedMap.delete(url);
                this._stats.evicted++;
            } else {
                entry.idx = nextMap.get(url);
            }
        }

        this._segmentUrls = resolvedUrls;
        this._urlToIndex = nextMap;
        this._lastActiveIdx = -1;
        this._clearWindowTimer();
        return resolvedUrls.length;
    }

    getIndex(url) {
        if (!url || this._urlToIndex.size === 0) return -1;
        const idx = this._urlToIndex.get(url);
        return typeof idx === 'number' ? idx : -1;
    }

    resetPool(_reason = 'reset') {
        this._clearWindowTimer();
        if (this._prefetchedMap.size > 0) {
            this._stats.poolResets++;
            for (const entry of this._prefetchedMap.values()) {
                entry.abortedByPool = true;
                if (entry.controller) {
                    try { entry.controller.abort(); } catch (_) {}
                    entry.controller = null;
                }
                entry.data = null;
            }
            this._prefetchedMap.clear();
        }
    }

    _evictBehind(currentIdx) {
        if (currentIdx <= 0 || this._prefetchedMap.size === 0) return;
        for (const [url, entry] of this._prefetchedMap.entries()) {
            if (entry.consumed) continue;
            if (entry.idx >= 0 && entry.idx < currentIdx) {
                entry.abortedByPool = true;
                if (entry.controller) {
                    try { entry.controller.abort(); } catch (_) {}
                    entry.controller = null;
                }
                entry.data = null;
                this._prefetchedMap.delete(url);
                this._stats.evicted++;
            }
        }
    }

    _enforceMaxPool(anchorIdx) {
        while (this._prefetchedMap.size >= this._maxPoolSize) {
            let victimUrl = null;
            // Ưu tiên 1: mảnh nằm ngoài cửa sổ [anchorIdx .. anchorIdx + windowSize] (không đang được consumer chờ)
            for (const [url, entry] of this._prefetchedMap.entries()) {
                if (entry.consumed) continue;
                const inWindow = anchorIdx >= 0 && entry.idx >= anchorIdx && entry.idx <= anchorIdx + this._windowSize;
                if (!inWindow) {
                    victimUrl = url;
                    break;
                }
            }
            // Ưu tiên 2: mảnh ready cũ nhất theo thứ tự LRU của Map
            if (!victimUrl) {
                for (const [url, entry] of this._prefetchedMap.entries()) {
                    if (!entry.consumed && entry.status === 'ready') {
                        victimUrl = url;
                        break;
                    }
                }
            }
            if (!victimUrl) return false;
            const victim = this._prefetchedMap.get(victimUrl);
            if (victim) {
                victim.abortedByPool = true;
                if (victim.controller) {
                    try { victim.controller.abort(); } catch (_) {}
                    victim.controller = null;
                }
                victim.data = null;
            }
            this._prefetchedMap.delete(victimUrl);
            this._stats.evicted++;
        }
        return true;
    }

    _startPrefetch(url, idx) {
        if (this._destroyed || !this._fetch || !url) return false;
        if (this._prefetchedMap.has(url)) return false;
        if (!this._isEligibleUrl(url)) return false;
        if (this._isNetworkConstrained()) {
            this._stats.skippedNet++;
            return false;
        }
        if (this._countInFlight() >= this._windowSize) return false;
        const anchor = this._lastActiveIdx >= 0 ? this._lastActiveIdx : idx;
        if (!this._enforceMaxPool(anchor)) return false;

        const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        const startAt = this._now();
        const entry = {
            url,
            idx,
            status: 'pending',
            controller: ctrl,
            data: null,
            byteLength: 0,
            startAt,
            firstAt: 0,
            endAt: 0,
            abortedByPool: false,
            consumed: false,
            promise: null
        };
        this._prefetchedMap.set(url, entry);
        this._stats.started++;

        const fetchOpts = {
            method: 'GET',
            mode: 'cors',
            credentials: 'omit',
            priority: 'low'
        };
        if (ctrl) fetchOpts.signal = ctrl.signal;

        entry.promise = Promise.resolve()
            .then(() => this._fetch(url, fetchOpts))
            .then((res) => {
                if (!res || !res.ok) {
                    throw new Error(`Prefetch HTTP ${res ? res.status : 0}`);
                }
                entry.firstAt = this._now();
                return res.arrayBuffer();
            })
            .then((rawBuf) => {
                if (this._destroyed || entry.abortedByPool) {
                    throw new Error('Prefetch aborted');
                }
                if (!rawBuf || rawBuf.byteLength <= 0) {
                    throw new Error('Prefetch empty payload');
                }
                const cleanData = this._unmaskFn ? this._unmaskFn(rawBuf) : rawBuf;
                const byteLen = (cleanData && typeof cleanData.byteLength === 'number')
                    ? cleanData.byteLength
                    : rawBuf.byteLength;
                entry.data = cleanData;
                entry.byteLength = byteLen;
                entry.endAt = this._now();
                if (!entry.firstAt) entry.firstAt = entry.endAt;
                entry.status = 'ready';
                entry.controller = null;
                this._stats.completed++;
                if (!entry.consumed && this._lastActiveIdx >= 0 && entry.idx < this._lastActiveIdx) {
                    entry.data = null;
                    if (this._prefetchedMap.get(url) === entry) {
                        this._prefetchedMap.delete(url);
                    }
                    this._stats.evicted++;
                }
                return entry;
            })
            .catch((err) => {
                entry.status = 'error';
                entry.controller = null;
                entry.data = null;
                if (this._prefetchedMap.get(url) === entry) {
                    this._prefetchedMap.delete(url);
                }
                if (!entry.abortedByPool && !this._destroyed) {
                    this._stats.failed++;
                }
                throw err;
            });
        // Ngăn UnhandledPromiseRejection nếu prefetch nền gặp lỗi trước khi hls.js hỏi tới
        entry.promise.catch(() => {});
        return true;
    }

    ensureWindow(anchorIdx, { delayMs = 0 } = {}) {
        if (this._destroyed || anchorIdx < 0 || this._segmentUrls.length === 0) return;
        if (this._isNetworkConstrained()) {
            this._stats.skippedNet++;
            return;
        }
        const runNow = () => {
            this._windowTimer = null;
            if (this._destroyed) return;
            const curIdx = this._lastActiveIdx >= 0 ? this._lastActiveIdx : anchorIdx;
            this._evictBehind(curIdx);
            for (let offset = 1; offset <= this._windowSize; offset++) {
                const targetIdx = curIdx + offset;
                if (targetIdx >= this._segmentUrls.length) break;
                const targetUrl = this._segmentUrls[targetIdx];
                this._startPrefetch(targetUrl, targetIdx);
            }
        };
        this._clearWindowTimer();
        if (delayMs > 0) {
            this._windowTimer = setTimeout(runNow, delayMs);
        } else {
            runNow();
        }
    }

    onFragmentRequested(url) {
        if (this._destroyed || !url || this._segmentUrls.length === 0) {
            return { idx: -1, entry: null };
        }
        const idx = this.getIndex(url);
        const prevIdx = this._lastActiveIdx;
        if (idx >= 0 && prevIdx >= 0 && Math.abs(idx - prevIdx) > this._farSeekThreshold) {
            this.resetPool('far-seek');
        }
        if (idx >= 0) {
            this._lastActiveIdx = idx;
            this._evictBehind(idx);
        }

        let entry = this._prefetchedMap.get(url) || null;
        if (entry) {
            if (entry.status === 'ready' && entry.data) {
                entry.consumed = true;
                this._prefetchedMap.delete(url);
                this._stats.hitsReady++;
            } else if (entry.status === 'pending' && entry.promise) {
                entry.consumed = true;
                this._stats.hitsInFlight++;
            } else {
                this._prefetchedMap.delete(url);
                entry = null;
            }
        } else if (idx >= 0) {
            this._stats.misses++;
        }

        if (idx >= 0) {
            const isInitial = prevIdx === -1;
            const isReadyHit = Boolean(entry && entry.status === 'ready');
            // Chỉ trì hoãn 120ms trên mảnh đầu tiên (ưu tiên TTFF); khi tua nhảy chạy song song 0ms ngay lập tức để mồi nóng CF Edge!
            const delayMs = (!isReadyHit && isInitial) ? this._initialDelayMs : 0;
            this.ensureWindow(idx, { delayMs });
        }

        return { idx, entry };
    }

    releaseConsumed(url, entry) {
        if (entry && this._prefetchedMap.get(url) === entry) {
            this._prefetchedMap.delete(url);
        }
        if (entry) {
            entry.data = null;
        }
    }

    recordFallback() {
        this._stats.fallbacks++;
    }

    getStats() {
        return {
            ...this._stats,
            poolSize: this._prefetchedMap.size,
            inFlight: this._countInFlight(),
            playlistLength: this._segmentUrls.length,
            windowSize: this._windowSize,
            maxPoolSize: this._maxPoolSize,
            lastActiveIdx: this._lastActiveIdx,
            destroyed: this._destroyed
        };
    }

    destroy() {
        if (this._destroyed) return;
        this._destroyed = true;
        this.resetPool('destroy');
        this._segmentUrls = [];
        this._urlToIndex.clear();
        this._lastActiveIdx = -1;
    }
}

function createAphimLoaders(HlsCtor, convertFallbackMap, onFragProgressHook, options = {}) {
    const DefaultBaseLoader = HlsCtor && HlsCtor.DefaultConfig && HlsCtor.DefaultConfig.loader;
    if (typeof DefaultBaseLoader !== 'function') return {};

    const prefetcher = options && options.disablePrefetch
        ? null
        : new AphimParallelSegmentPrefetcher(Object.assign({}, options, { convertFallbackMap }));

    function populateHandoffStats(targetStats, byteLen, handoffStart, entry, wasReadyHit) {
        const now = prefetcher ? prefetcher._now() : performance.now();
        const stats = targetStats || {
            aborted: false,
            loaded: 0,
            retry: 0,
            total: 0,
            chunkCount: 0,
            bwEstimate: 0,
            loading: { start: 0, first: 0, end: 0 },
            parsing: { start: 0, end: 0 },
            buffering: { start: 0, first: 0, end: 0 }
        };
        const startTs = handoffStart;
        const firstTs = wasReadyHit
            ? startTs + 1
            : Math.max(startTs, (entry && entry.firstAt) ? entry.firstAt : startTs);
        const endTs = Math.max(firstTs + 1, now);
        const realNetMs = (entry && entry.endAt > entry.startAt)
            ? Math.max(1, entry.endAt - entry.startAt)
            : Math.max(1, endTs - startTs);
        const rawBitsPerSec = Math.round((byteLen * 8000) / realNetMs);
        const bwEstimate = wasReadyHit ? Math.max(2500000, rawBitsPerSec) : Math.max(250000, rawBitsPerSec);

        stats.aborted = false;
        stats.loaded = byteLen;
        stats.total = byteLen;
        stats.chunkCount = 1;
        stats.retry = 0;
        stats.bwEstimate = bwEstimate;
        stats.trequest = startTs;
        stats.tfirst = firstTs;
        stats.tload = endTs;
        if (!stats.loading) stats.loading = { start: 0, first: 0, end: 0 };
        stats.loading.start = startTs;
        stats.loading.first = firstTs;
        stats.loading.end = endTs;
        if (!stats.parsing) stats.parsing = { start: 0, end: 0 };
        if (!stats.buffering) stats.buffering = { start: 0, first: 0, end: 0 };
        return stats;
    }

    function mergeU8Chunks(chunks, totalLen) {
        if (chunks.length === 1) return chunks[0];
        const out = new Uint8Array(totalLen);
        let offset = 0;
        for (let i = 0; i < chunks.length; i++) {
            out.set(chunks[i], offset);
            offset += chunks[i].byteLength;
        }
        return out;
    }

    function createProgressiveUnmasker() {
        let resolved = false;
        let chunks = [];
        let totalLen = 0;
        return {
            push(data) {
                if (!data) return null;
                const u8 = data instanceof Uint8Array
                    ? data
                    : (data instanceof ArrayBuffer
                        ? new Uint8Array(data)
                        : (ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : null));
                if (!u8 || u8.byteLength === 0) return null;
                if (resolved) return u8;
                if (totalLen === 0 && u8.byteLength >= 4) {
                    const isPng = u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4E && u8[3] === 0x47;
                    if (!isPng) {
                        resolved = true;
                        return u8;
                    }
                    if (u8.byteLength >= 4096) {
                        const off = findPngDisguisedTsOffset(u8);
                        resolved = true;
                        return off > 0 ? u8.subarray(off) : u8;
                    }
                }
                chunks.push(u8);
                totalLen += u8.byteLength;
                if (totalLen >= 4) {
                    const head = mergeU8Chunks(chunks, totalLen);
                    const isPng = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4E && head[3] === 0x47;
                    if (!isPng) {
                        resolved = true;
                        chunks = [];
                        totalLen = 0;
                        return head;
                    }
                    if (totalLen >= 4096) {
                        const off = findPngDisguisedTsOffset(head);
                        resolved = true;
                        chunks = [];
                        totalLen = 0;
                        return off > 0 ? head.subarray(off) : head;
                    }
                }
                return null;
            },
            flush() {
                if (resolved || totalLen === 0) return null;
                const merged = mergeU8Chunks(chunks, totalLen);
                resolved = true;
                chunks = [];
                totalLen = 0;
                const off = findPngDisguisedTsOffset(merged);
                return off > 0 ? merged.subarray(off) : merged;
            }
        };
    }

    class AphimPlaylistLoader {
        constructor(config) {
            const InnerCtor = (config && typeof config.loader === 'function') ? config.loader : DefaultBaseLoader;
            this._inner = new InnerCtor(config);
        }
        get stats() { return this._inner ? this._inner.stats : null; }
        get context() { return this._inner ? this._inner.context : null; }
        getCacheAge() { return this._inner && typeof this._inner.getCacheAge === 'function' ? this._inner.getCacheAge() : null; }
        getResponseHeader(name) { return this._inner && typeof this._inner.getResponseHeader === 'function' ? this._inner.getResponseHeader(name) : null; }
        abort() { if (this._inner && typeof this._inner.abort === 'function') this._inner.abort(); }
        destroy() { if (this._inner && typeof this._inner.destroy === 'function') this._inner.destroy(); this._inner = null; }
        load(context, loadConfig, callbacks) {
            const origSuccess = callbacks && callbacks.onSuccess;
            const wrapped = Object.assign({}, callbacks, {
                onSuccess: (response, stats, ctx, networkDetails) => {
                    if (response && typeof response.data === 'string' && response.data.includes('#EXTINF:')) {
                        response.data = sanitizeAphimHlsPlaylist(response.data, convertFallbackMap);
                        if (prefetcher) {
                            const playlistBaseUrl = (response && response.url) || (ctx && ctx.url) || (context && context.url) || '';
                            try { prefetcher.setPlaylist(response.data, playlistBaseUrl); } catch (_) {}
                        }
                    }
                    if (typeof origSuccess === 'function') origSuccess(response, stats, ctx, networkDetails);
                }
            });
            this._inner.load(context, loadConfig, wrapped);
        }
    }

    class AphimFragLoader {
        constructor(config) {
            this._aphimConfig = config;
            const InnerCtor = (config && typeof config.loader === 'function') ? config.loader : DefaultBaseLoader;
            this._InnerCtor = InnerCtor;
            this._inner = new InnerCtor(config);
            this._aphimRetryLoader = null;
            this._aphimHandoffActive = false;
            this._aphimHandoffAborted = false;
            this._aphimDestroyed = false;
            this._aphimHandoffContext = null;
            this._aphimHandoffCallbacks = null;
        }
        get stats() { return this._aphimRetryLoader ? this._aphimRetryLoader.stats : (this._inner ? this._inner.stats : null); }
        get context() {
            if (this._aphimHandoffContext) return this._aphimHandoffContext;
            return this._aphimRetryLoader ? this._aphimRetryLoader.context : (this._inner ? this._inner.context : null);
        }
        getCacheAge() {
            const active = this._aphimRetryLoader || this._inner;
            return active && typeof active.getCacheAge === 'function' ? active.getCacheAge() : null;
        }
        getResponseHeader(name) {
            const active = this._aphimRetryLoader || this._inner;
            return active && typeof active.getResponseHeader === 'function' ? active.getResponseHeader(name) : null;
        }
        abort() {
            if (this._aphimHandoffActive) {
                this._aphimHandoffAborted = true;
                this._aphimHandoffActive = false;
                const st = this.stats;
                if (st) st.aborted = true;
                const cb = this._aphimHandoffCallbacks;
                const ctx = this._aphimHandoffContext;
                this._aphimHandoffCallbacks = null;
                this._aphimHandoffContext = null;
                if (cb && typeof cb.onAbort === 'function') {
                    try { cb.onAbort(st, ctx, null); } catch (_) {}
                }
                return;
            }
            if (this._aphimRetryLoader) {
                try { this._aphimRetryLoader.abort(); } catch (_) {}
            }
            if (this._inner && typeof this._inner.abort === 'function') this._inner.abort();
        }
        destroy() {
            this._aphimDestroyed = true;
            this._aphimHandoffAborted = true;
            this._aphimHandoffActive = false;
            this._aphimHandoffCallbacks = null;
            this._aphimHandoffContext = null;
            if (this._aphimRetryLoader) {
                try { this._aphimRetryLoader.destroy(); } catch (_) {}
                this._aphimRetryLoader = null;
            }
            if (this._inner && typeof this._inner.destroy === 'function') this._inner.destroy();
            this._inner = null;
        }
        load(context, loadConfig, callbacks) {
            const origSuccess = callbacks && callbacks.onSuccess;
            const origError = callbacks && callbacks.onError;
            const origProgress = callbacks && callbacks.onProgress;
            // Chỉ bật chế độ bóc từng chunk (progressive) khi hls.js thực sự bật progressive === true;
            // hls.js@1.5.20 luôn truyền highWaterMark=65536 kể cả khi progressive:false (XhrLoader), nên KHÔNG chỉ kiểm tra highWaterMark!
            const isProgressive = Boolean(
                this._aphimConfig &&
                this._aphimConfig.progressive === true &&
                typeof origProgress === 'function' &&
                loadConfig &&
                Number.isFinite(loadConfig.highWaterMark) &&
                loadConfig.highWaterMark > 0
            );
            const streamUnmasker = isProgressive ? createProgressiveUnmasker() : null;

            // Pre-rewrite khi host này đã biết bắt buộc dùng đúng thư mục /convertvX/ đã khớp (KHÔNG sửa URL proxy có chữ ký)
            if (context && context.url && !context._aphimConvertRetried && !isSignedAphimProxyUrl(context.url) && convertFallbackMap && convertFallbackMap.size > 0) {
                const innerPreUrl = unwrapAphimProxyUrl(context.url) || context.url;
                const preHost = getAphimSegmentHost(innerPreUrl);
                if (preHost && _aphimConvertV9RequiredHosts.has(preHost)) {
                    const urlNoQuery = innerPreUrl.split('?')[0];
                    const fileName = urlNoQuery.substring(urlNoQuery.lastIndexOf('/') + 1);
                    const matchedFolder = convertFallbackMap.get(fileName);
                    if (matchedFolder && !innerPreUrl.includes(`/${matchedFolder}/`)) {
                        context._aphimConvertRetried = true;
                        const rewrittenInner = innerPreUrl.replace(/\/([^\/?#]+\.ts)(\?.*)?$/i, `/${matchedFolder}/$1$2`);
                        if (innerPreUrl === context.url) {
                            context.url = rewrittenInner;
                        } else {
                            try {
                                const base = (typeof location !== 'undefined' && location && location.origin && location.origin !== 'null') ? location.origin : 'https://aphim.store';
                                const u = new URL(context.url, base);
                                u.searchParams.set('url', rewrittenInner);
                                context.url = context.url.startsWith('/') ? (u.pathname + u.search + u.hash) : u.href;
                            } catch (_) {}
                        }
                    }
                }
            }

            // hls.js@1.5.20 luôn khởi tạo rangeStart: 0, rangeEnd: 0 cho mọi mảnh thường; chỉ có byte-range khi > 0
            const isByteRangeFrag = Boolean(
                context && (
                    (Number.isFinite(context.rangeEnd) && context.rangeEnd > 0) ||
                    (Number.isFinite(context.rangeStart) && context.rangeStart > 0)
                )
            );
            const canUsePrefetch = Boolean(
                prefetcher &&
                !isProgressive &&
                context &&
                context.url &&
                !isByteRangeFrag &&
                (!context.responseType || context.responseType === 'arraybuffer') &&
                (!context.frag || context.frag.sn !== 'initSegment')
            );

            let requestedIdx = -1;
            let prefetchedEntry = null;
            if (canUsePrefetch) {
                const lookup = prefetcher.onFragmentRequested(context.url);
                requestedIdx = lookup.idx;
                prefetchedEntry = lookup.entry;
            }

            const wrappedCallbacks = Object.assign({}, callbacks, {
                onProgress: (stats, ctx, data, networkDetails) => {
                    if (typeof onFragProgressHook === 'function') {
                        try { onFragProgressHook(stats, ctx); } catch (_) {}
                    }
                    if (typeof origProgress === 'function') {
                        if (isProgressive && streamUnmasker && data) {
                            const cleanChunk = streamUnmasker.push(data);
                            if (cleanChunk && cleanChunk.byteLength > 0) {
                                origProgress(stats, ctx, cleanChunk, networkDetails);
                            }
                        } else if (data) {
                            origProgress(stats, ctx, unmaskPngDisguisedTs(data), networkDetails);
                        } else {
                            origProgress(stats, ctx, data, networkDetails);
                        }
                    }
                },
                onSuccess: (response, stats, ctx, networkDetails) => {
                    if (isProgressive && streamUnmasker) {
                        const tail = streamUnmasker.flush();
                        if (tail && tail.byteLength > 0 && typeof origProgress === 'function') {
                            origProgress(stats, ctx, tail, networkDetails);
                        }
                    }
                    if (response && response.data && response.data.byteLength > 0) {
                        response.data = unmaskPngDisguisedTs(response.data);
                    }
                    if (prefetcher && requestedIdx >= 0) {
                        try { prefetcher.ensureWindow(requestedIdx, { delayMs: 0 }); } catch (_) {}
                    }
                    if (typeof origSuccess === 'function') {
                        origSuccess(response, stats, ctx, networkDetails);
                    }
                },
                onError: (error, ctx, networkDetails, stats) => {
                    if (ctx && ctx.url && !ctx._aphimConvertRetried && !isSignedAphimProxyUrl(ctx.url) && convertFallbackMap && convertFallbackMap.size > 0) {
                        const innerErrUrl = unwrapAphimProxyUrl(ctx.url) || ctx.url;
                        const urlNoQuery = innerErrUrl.split('?')[0];
                        const fileName = urlNoQuery.substring(urlNoQuery.lastIndexOf('/') + 1);
                        const fallbackFolder = convertFallbackMap.get(fileName);
                        if (fallbackFolder && !innerErrUrl.includes(`/${fallbackFolder}/`)) {
                            const errHost = getAphimSegmentHost(innerErrUrl);
                            if (error && error.code === 404) {
                                rememberConvertVHost(errHost);
                            }
                            ctx._aphimConvertRetried = true;
                            const rewrittenInner = innerErrUrl.replace(/\/([^\/?#]+\.ts)(\?.*)?$/i, `/${fallbackFolder}/$1$2`);
                            if (innerErrUrl === ctx.url) {
                                ctx.url = rewrittenInner;
                            } else {
                                try {
                                    const base = (typeof location !== 'undefined' && location && location.origin && location.origin !== 'null') ? location.origin : 'https://aphim.store';
                                    const u = new URL(ctx.url, base);
                                    u.searchParams.set('url', rewrittenInner);
                                    ctx.url = ctx.url.startsWith('/') ? (u.pathname + u.search + u.hash) : u.href;
                                } catch (_) {}
                            }
                            const retryLoader = new this._InnerCtor(this._aphimConfig);
                            this._aphimRetryLoader = retryLoader;
                            const retryUnmasker = isProgressive ? createProgressiveUnmasker() : null;
                            const retryCallbacks = Object.assign({}, callbacks, {
                                onProgress: (rStats, rCtx, rData, rNet) => {
                                    if (typeof onFragProgressHook === 'function') {
                                        try { onFragProgressHook(rStats, rCtx); } catch (_) {}
                                    }
                                    if (typeof origProgress === 'function') {
                                        if (isProgressive && retryUnmasker && rData) {
                                            const cleanChunk = retryUnmasker.push(rData);
                                            if (cleanChunk && cleanChunk.byteLength > 0) {
                                                origProgress(rStats, rCtx, cleanChunk, rNet);
                                            }
                                        } else if (rData) {
                                            origProgress(rStats, rCtx, unmaskPngDisguisedTs(rData), rNet);
                                        } else {
                                            origProgress(rStats, rCtx, rData, rNet);
                                        }
                                    }
                                },
                                onSuccess: (response, retryStats, retryCtx, retryNet) => {
                                    rememberConvertVHost(errHost);
                                    if (isProgressive && retryUnmasker) {
                                        const tail = retryUnmasker.flush();
                                        if (tail && tail.byteLength > 0 && typeof origProgress === 'function') {
                                            origProgress(retryStats, retryCtx, tail, retryNet);
                                        }
                                    }
                                    if (response && response.data && response.data.byteLength > 0) {
                                        response.data = unmaskPngDisguisedTs(response.data);
                                    }
                                    if (typeof origSuccess === 'function') {
                                        origSuccess(response, retryStats, retryCtx, retryNet);
                                    }
                                },
                                onError: origError
                            });
                            retryLoader.load(ctx, loadConfig, retryCallbacks);
                            return;
                        }
                    }
                    if (typeof origError === 'function') {
                        origError(error, ctx, networkDetails, stats);
                    }
                }
            });

            // ⚡ Handoff 0ms Zero-Duplicate từ AphimParallelSegmentPrefetcher (ready hoặc in-flight Promise)
            if (prefetchedEntry) {
                const handoffStart = prefetcher._now();
                const targetUrl = context.url;
                this._aphimHandoffActive = true;
                this._aphimHandoffAborted = false;
                this._aphimHandoffContext = context;
                this._aphimHandoffCallbacks = callbacks;

                const deliverSuccess = (payloadData, byteLength, entryMeta, wasReadyHit) => {
                    if (this._aphimHandoffAborted || this._aphimDestroyed) {
                        prefetcher.releaseConsumed(targetUrl, entryMeta);
                        return;
                    }
                    this._aphimHandoffActive = false;
                    this._aphimHandoffCallbacks = null;
                    const stats = populateHandoffStats(this.stats, byteLength, handoffStart, entryMeta, wasReadyHit);
                    prefetcher.releaseConsumed(targetUrl, entryMeta);
                    if (typeof onFragProgressHook === 'function') {
                        try { onFragProgressHook(stats, context); } catch (_) {}
                    }
                    if (requestedIdx >= 0) {
                        try { prefetcher.ensureWindow(requestedIdx, { delayMs: 0 }); } catch (_) {}
                    }
                    if (typeof origSuccess === 'function') {
                        origSuccess({ url: targetUrl, data: payloadData }, stats, context, null);
                    }
                };

                if (prefetchedEntry.status === 'ready' && prefetchedEntry.data) {
                    const readyData = prefetchedEntry.data;
                    const readyBytes = prefetchedEntry.byteLength || readyData.byteLength || 0;
                    prefetchedEntry.data = null; // Giải phóng tham chiếu khỏi entry ngay lập tức
                    Promise.resolve().then(() => {
                        deliverSuccess(readyData, readyBytes, prefetchedEntry, true);
                    });
                    return;
                }

                if (prefetchedEntry.status === 'pending' && prefetchedEntry.promise) {
                    prefetchedEntry.promise.then(
                        (resolvedEntry) => {
                            const data = resolvedEntry && resolvedEntry.data;
                            const byteLen = (resolvedEntry && resolvedEntry.byteLength) || (data && data.byteLength) || 0;
                            if (!data || byteLen <= 0) {
                                throw new Error('Empty prefetched buffer');
                            }
                            deliverSuccess(data, byteLen, resolvedEntry, false);
                        },
                        () => {
                            prefetcher.releaseConsumed(targetUrl, prefetchedEntry);
                            if (this._aphimHandoffAborted || this._aphimDestroyed || !this._inner) {
                                return;
                            }
                            // Fallback êm ái sang XhrLoader tiêu chuẩn của hls.js nếu prefetch lỗi/bị hủy
                            this._aphimHandoffActive = false;
                            this._aphimHandoffCallbacks = null;
                            this._aphimHandoffContext = null;
                            prefetcher.recordFallback();
                            this._inner.load(context, loadConfig, wrappedCallbacks);
                        }
                    );
                    return;
                }
            }

            this._inner.load(context, loadConfig, wrappedCallbacks);
        }
    }

    return { pLoader: AphimPlaylistLoader, fLoader: AphimFragLoader, prefetcher };
}

function createAphimFragLoader(HlsCtor, convertFallbackMap, onFragProgressHook) {
    return createAphimLoaders(HlsCtor, convertFallbackMap, onFragProgressHook).fLoader;
}

// Tìm máy chủ dự phòng tốt nhất (luôn ưu tiên CÙNG nhóm ngôn ngữ -> khác họ CDN -> HLS trước Embed -> tốc độ Tier 0..5)
function findNextAltCdnCandidate(preferDifferentFamily = true, requireDifferentFamily = false) {
    if (!currentMovie || !Array.isArray(currentMovie.episodes) || currentMovie.episodes.length <= 1) return null;
    const failedServers = window._failedServersForEpisode || new Set();
    const failedUrls = window._failedStreamUrlsForEpisode || new Set();
    const curEpKey = (currentEpisode && (currentEpisode.slug || currentEpisode.name)) || null;
    const curSrvObj = currentMovie.episodes[currentServerIndex] || null;
    const curLangType = curSrvObj ? getServerTypeTag(curSrvObj, currentMovie) : '';
    const curUrl = _normalizeWatchStreamUrl(
        window._activeHlsStreamUrl ||
        (currentEpisode && (currentEpisode.link_m3u8 || currentEpisode.link_embed)) ||
        ''
    );
    const curFamily = getStreamCdnFamily(curUrl);
    const curHost = getAphimSegmentHost(curUrl);
    const canUseHlsJs = (typeof Hls !== 'undefined' && typeof Hls.isSupported === 'function' && Hls.isSupported());

    const candidates = [];
    for (let i = 0; i < currentMovie.episodes.length; i++) {
        if (i === currentServerIndex || failedServers.has(i)) continue;
        const srv = currentMovie.episodes[i];
        if (!srv || !Array.isArray(srv.server_data) || srv.server_data.length === 0) continue;
        const ep = pickEpisodeForServer(srv, currentEpisode, curEpKey);
        if (!ep) continue;
        enrichEpisodeLinks(ep);

        let m3u8 = (typeof isUsableHlsLink === 'function' ? isUsableHlsLink(ep.link_m3u8) : Boolean(ep.link_m3u8))
            ? _normalizeWatchStreamUrl(ep.link_m3u8)
            : '';
        const embed = (typeof isUsableEmbedLink === 'function' ? isUsableEmbedLink(ep.link_embed) : Boolean(ep.link_embed && !isBlockedEmbedLink(ep.link_embed)))
            ? ep.link_embed.trim()
            : '';
        // Trên Safari không MSE, bỏ qua VSMov PNG-TS m3u8 (dùng link_embed thay thế)
        if (!canUseHlsJs && /streamvsmov\.com\/stream\//i.test(m3u8)) {
            m3u8 = '';
        }
        const playable = m3u8 || embed;
        if (!playable) continue;
        if (m3u8 && (m3u8 === curUrl || failedUrls.has(m3u8))) continue;
        if (!m3u8 && (embed === curUrl || failedUrls.has(embed))) continue;

        const fam = getStreamCdnFamily(playable);
        const host = getAphimSegmentHost(playable);
        const tier = getServerSpeedTier(srv, curEpKey);
        const candLangType = getServerTypeTag(srv, currentMovie);
        const isSameLang = Boolean(curLangType && candLangType === curLangType);
        const isDiffFamily = Boolean(
            (curFamily && fam && fam !== curFamily) ||
            (fam === 'other' && curFamily === 'other' && curHost && host && host !== curHost)
        );
        candidates.push({
            index: i,
            server: srv,
            episode: ep,
            url: playable,
            isHls: Boolean(m3u8),
            family: fam,
            tier,
            isSameLang,
            isDiffFamily
        });
    }

    if (candidates.length === 0) return null;

    candidates.sort((a, b) => {
        if (a.isSameLang !== b.isSameLang) return a.isSameLang ? -1 : 1;
        if (preferDifferentFamily && a.isDiffFamily !== b.isDiffFamily) return a.isDiffFamily ? -1 : 1;
        if (a.isHls !== b.isHls) return a.isHls ? -1 : 1;
        return a.tier - b.tier;
    });

    if (requireDifferentFamily) {
        const sameLangDiff = candidates.find(c => c.isSameLang && c.isDiffFamily);
        if (sameLangDiff) return sameLangDiff;
        // Nếu người dùng chủ động bấm Thuyết Minh / Lồng Tiếng / Song Ngữ, tuyệt đối không đá sang ngôn ngữ khác chỉ vì watchdog tốc độ
        if (typeof _userPickedServer !== 'undefined' && _userPickedServer && curLangType && curLangType !== 'vietsub') {
            return null;
        }
        return candidates.find(c => c.isDiffFamily) || null;
    }
    return candidates[0];
}

// Chấm điểm chất lượng từng tập phim: 3 = M3U8, 2 = Embed sạch, 1 = Embed bị chặn (streamc.xyz), 0 = Không có link
function getEpisodeQuality(ep) {
    if (!ep) return 0;
    enrichEpisodeLinks(ep);
    const linkM3u8 = typeof ep.link_m3u8 === 'string' ? ep.link_m3u8.trim() : '';
    const linkEmbed = typeof ep.link_embed === 'string' ? ep.link_embed.trim() : '';
    if (linkM3u8) return 3;
    if (linkEmbed) {
        return isBlockedEmbedLink(linkEmbed) ? 1 : 2;
    }
    return 0;
}

function serverLinkQuality(server) {
    const eps = (server && Array.isArray(server.server_data)) ? server.server_data.filter(Boolean) : [];
    if (eps.length === 0) return 0;

    let m3u8 = 0, embedOk = 0, embedBlocked = 0;
    eps.forEach(ep => {
        enrichEpisodeLinks(ep);
        const linkM3u8 = typeof ep.link_m3u8 === 'string' ? ep.link_m3u8.trim() : '';
        const linkEmbed = typeof ep.link_embed === 'string' ? ep.link_embed.trim() : '';
        if (linkM3u8) m3u8++;
        else if (linkEmbed) {
            if (isBlockedEmbedLink(linkEmbed)) embedBlocked++;
            else embedOk++;
        }
    });

    if (m3u8 === eps.length) return 4;
    if (m3u8 > 0) return 3;
    if (embedOk > 0) return 2;
    if (embedBlocked > 0) return 1;
    return 0;
}

// "tap-1" / "1" / "Tap 1" / "full-song-ngu" → "1" / "full"
function cleanEpKey(value) {
    return String(value || '')
        .trim()
        .toLowerCase()
        .replace(/^tap-/, '')
        .replace(/-(song-ngu|thuyet-minh|long-tieng|vietsub|ban-cam|raw)$/, '')
        .replace(/\s+/g, '');
}

// "Tập 01" / "tap-1" / "phim-nay-tap-07" → 1 / 1 / 7  (so sánh SỐ để không lệch vì 0 đứng trước)
function epNumber(value) {
    const digits = String(value || '').replace(/[^0-9]/g, '');
    if (!digits) return null;
    const n = parseInt(digits, 10);
    return isNaN(n) ? null : n;
}

function findEpisodeInServer(server, epSlugOrName) {
    const list = (server && Array.isArray(server.server_data)) ? server.server_data.filter(Boolean) : [];
    if (!epSlugOrName || list.length === 0) return null;

    if (typeof epSlugOrName === 'object') {
        const bySlug = (typeof epSlugOrName.slug === 'string' && epSlugOrName.slug)
            ? findEpisodeInServer(server, epSlugOrName.slug)
            : null;
        if (bySlug) return bySlug;
        return (typeof epSlugOrName.name === 'string' && epSlugOrName.name)
            ? findEpisodeInServer(server, epSlugOrName.name)
            : null;
    }

    const key = cleanEpKey(epSlugOrName);
    // Chỉ dùng quy tắc "so sánh số" khi key chỉ gồm số (vd "1", "tập1") —
    // tránh nhầm "Full HD 1080" hay tiêu đề có chữ thành một con số.
    const keyNum = !/[a-z]/i.test(key.replace(/[0-9]/g, '')) ? epNumber(key) : null;

    const matched = list.find(ep => {
        const epK = cleanEpKey(ep.slug);
        const epNameK = cleanEpKey(ep.name);
        if (epK === key || epNameK === key) return true;
        // Cho phép 'full' khớp với '1' hoặc '01' trong phim lẻ (1 tập)
        if ((key === 'full' && (epK === '1' || epK === '01' || epNameK === '1')) ||
            (key === '1' && (epK === 'full' || epNameK === 'full'))) {
            return true;
        }
        if (keyNum !== null && (epNumber(ep.slug) === keyNum || epNumber(ep.name) === keyNum)) return true;
        return false;
    });
    if (matched) return matched;
    // Nếu server chỉ có đúng 1 tập (phim lẻ / OVA) thì luôn khớp
    if (list.length === 1 && (key === 'full' || key === '1')) return list[0];
    return null;
}

function serverHasEpisode(server, epSlugOrName) {
    if (!epSlugOrName) return true;
    return Boolean(findEpisodeInServer(server, epSlugOrName));
}

// Chọn tập tương ứng trong server đích khi phải đổi máy chủ (giữ NGUYÊN tập đang xem)
function pickEpisodeForServer(server, prevEpisode, epSlug) {
    const list = (server && Array.isArray(server.server_data)) ? server.server_data.filter(Boolean) : [];
    if (list.length === 0) return null;

    if (prevEpisode) {
        const byPrev = findEpisodeInServer(server, prevEpisode.name) || findEpisodeInServer(server, prevEpisode.slug);
        if (byPrev) return byPrev;
    }
    if (epSlug) {
        const byReq = findEpisodeInServer(server, epSlug);
        if (byReq) return byReq;
    }
    return list[0];
}

// Server mang tên Song Ngữ (không dấu / có dấu / bilingual)
function checkIsSingleMovie(movie) {
    if (!movie) return false;
    const rawType = String(movie.type || '').toLowerCase();
    const epTotal = String(movie.episode_total || '').trim();
    const epCurrent = String(movie.episode_current || '').toLowerCase();
    const catList = Array.isArray(movie.category)
        ? movie.category.map(c => (typeof c === 'string' ? c : (c.name || c.slug || '')).toLowerCase())
        : [];
    const parsedTotal = parseInt(epTotal.replace(/[^0-9]/g, ''), 10);
    const isMultiTotal = !isNaN(parsedTotal) && parsedTotal > 1;
    const hasSeriesCategory = catList.some(c => c.includes('phim bộ') || c.includes('phim-bo') || c.includes('tv series') || c.includes('tv-series'));
    const isExplicitSeriesType = rawType === 'series' || rawType === 'tvshows';
    const isOngoingSeriesEpisode = /tập\s*\d+/i.test(epCurrent) && !epCurrent.includes('full') && !epCurrent.includes('trọn bộ') && !epCurrent.includes('hoàn tất');

    const isDefinitelySeries = isExplicitSeriesType || isMultiTotal || isOngoingSeriesEpisode || hasSeriesCategory;
    return !isDefinitelySeries && Boolean(
        rawType === 'single' ||
        rawType === 'movie' ||
        movie.chieu_rap === true ||
        movie.is_cinema === true ||
        epTotal === '1' ||
        epTotal === '01' ||
        epCurrent.includes('full') ||
        epCurrent.includes('chiếu rạp') ||
        catList.some(c => c.includes('chiếu rạp') || c.includes('phim lẻ'))
    );
}

function isBilingualServer(server) {
    const raw = String((server && ((server.server_name || '') + ' ' + (server.original_server_name || ''))) || '').toLowerCase();
    return raw.includes('song ngữ') || raw.includes('song ngu') || raw.includes('bilingual');
}

// 🛡️ Tự động ghép link stream video khả dụng sang server Song Ngữ (Ưu tiên bản video sạch: Thuyết minh / Lồng tiếng / Raw)
function attachWorkingStreamsToBilingual(bilingualServer, referenceEpisodes) {
    if (!bilingualServer || !Array.isArray(bilingualServer.server_data) || bilingualServer.server_data.length === 0) return;

    // 🌟 ƯU TIÊN TRỰC TIẾP: Dùng server Vietsub chuẩn của phim để kèm Song Ngữ
    let refServer = (referenceEpisodes || []).find(s => {
        if (!s || !Array.isArray(s.server_data) || s.server_data.length === 0 || isBilingualServer(s)) return false;
        if (serverLinkQuality(s) < 2) return false;
        const name = (s.original_server_name || s.server_name || '').toLowerCase();
        return name.includes('vietsub') || name.includes('phụ đề') || name.includes('sub');
    });

    if (!refServer) {
        refServer = (referenceEpisodes || []).find(s => s && Array.isArray(s.server_data) && s.server_data.length > 0 && !isBilingualServer(s) && serverLinkQuality(s) >= 2);
    }
    if (!refServer || !refServer.server_data || refServer.server_data.length === 0) return;

    function getEpNum(val) {
        if (!val) return null;
        const str = String(val).toLowerCase().trim();
        if (str === 'full' || str.includes('full')) return 'full';
        const match = str.match(/(\d+)/);
        return match ? parseInt(match[1], 10) : str;
    }

    const refMap = new Map();
    refServer.server_data.forEach(ep => {
        const n1 = getEpNum(ep.slug);
        const n2 = getEpNum(ep.name);
        if (n1 !== null && !refMap.has(n1)) refMap.set(n1, ep);
        if (n2 !== null && !refMap.has(n2)) refMap.set(n2, ep);
    });

    bilingualServer.server_data.forEach((bEp, idx) => {
        const isBrokenChoPhim = bEp.link_m3u8 && (
            bEp.link_m3u8.includes('chophim') ||
            bEp.link_m3u8.includes('stringdeptrai') ||
            bEp.link_m3u8.includes('/api/playback/manifest')
        );
        // 🛡️ Nếu link m3u8 là luồng OnCDN / Tophim / ViCDN / VSMov / Proxy sạch thì giữ nguyên 100%, không ghi đè
        if (!isBrokenChoPhim && bEp.link_m3u8 && (bEp.link_m3u8.includes('oncdn.vip') || bEp.link_m3u8.includes('tophim.vip') || bEp.link_m3u8.includes('vicdn.cc') || bEp.link_m3u8.includes('streamvsmov.com') || bEp.link_m3u8.startsWith('/api/proxy/'))) {
            return;
        }

        const n1 = getEpNum(bEp.slug);
        const n2 = getEpNum(bEp.name);
        const refEp = (n1 !== null && refMap.get(n1)) || (n2 !== null && refMap.get(n2)) || refServer.server_data[idx] || refServer.server_data[0];
        if (refEp) {
            const isBroken = !bEp.link_m3u8 || isBrokenChoPhim;
            if (isBroken && refEp.link_m3u8) {
                bEp.link_m3u8 = refEp.link_m3u8;
            }
            if (!bEp.link_embed && refEp.link_embed) {
                bEp.link_embed = refEp.link_embed;
            }
        }
    });
}

// Đánh lại nhãn "Nguồn 1, 2, 3..." LIÊN TỤC sau khi đã gộp & lọc (giữ nguyên tên riêng cho Song Ngữ, bỏ tên trang thứ 3)
function stripThirdPartySiteTag(label) {
    return String(label || '')
        .replace(/\s*[•·|/-]\s*(?:sofaflix|vsmov)\b/gi, '')
        .replace(/\s*\(\s*(?:sofaflix|vsmov)\s*\)/gi, '')
        .replace(/\b(?:sofaflix|vsmov)\b/gi, '')
        .replace(/\(\s+/g, '(')
        .replace(/\s+\)/g, ')')
        .replace(/\(\s*\)/g, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
}

function normalizeServerNames(episodes) {
    if (!Array.isArray(episodes)) return;
    let n = 0;
    episodes.forEach((s) => {
        if (!s) return;
        if (s.server_name) s.server_name = stripThirdPartySiteTag(s.server_name);
        if (s.original_server_name) s.original_server_name = stripThirdPartySiteTag(s.original_server_name);
        const hasExplicitLabel = /\((?:ViCDN|VP|VIP Fast|NguonC)\)|\b4K\b/i.test(`${s.server_name || ''} ${s.original_server_name || ''}`);
        const isSofa = Boolean(s.is_sofaflix || s.prefer_embed === true || s.source_tag || hasExplicitLabel);
        if (hasExplicitLabel && /\((?:ViCDN|VP|VIP Fast|NguonC)\)|\b4K\b/i.test(s.server_name || '') && !/\((?:ViCDN|VP|VIP Fast|NguonC)\)|\b4K\b/i.test(s.original_server_name || '')) {
            s.original_server_name = s.server_name;
        }
        if (!s.original_server_name) s.original_server_name = s.server_name || '';
        if (!isBilingualServer(s)) {
            n++;
            s.server_name = isSofa ? s.original_server_name : `Nguồn ${n}`;
        } else if (s.prefer_embed !== true) {
            attachWorkingStreamsToBilingual(s, episodes);
        }
    });
}

const VSMOV_VIDEO_EMBED_RE = /^https:\/\/(v\d+\.streamvsmov\.com)\/video\/([a-zA-Z0-9_-]+)\/?$/i;

function isVietnameseSubTrack(sub) {
    if (!sub || typeof sub !== 'object') return false;
    const lang = String(sub.language || sub.lang || sub.srclang || '').trim().toLowerCase();
    const label = String(sub.label || sub.name || '').trim().toLowerCase();
    if (
        lang === 'vi' || lang === 'vie' || lang === 'vn' ||
        lang === 'vi-vn' || lang.startsWith('vi-') ||
        lang.includes('viet') || lang.includes('tieng-viet')
    ) {
        return true;
    }
    return label.includes('việt') || label.includes('viet') || label.includes('vietsub');
}

function isVerifiedVietsubServer(server, movie, requestedEpSlug) {
    if (!server) return false;
    if (getServerTypeTag(server, movie) !== 'vietsub') return false;
    if (server.subtitle_status === 'unverified' || server.has_vietsub === false) return false;
    if (requestedEpSlug && Array.isArray(server.server_data)) {
        const ep = findEpisodeInServer(server, requestedEpSlug);
        if (ep && (ep.subtitle_status === 'unverified' || ep.has_vietsub === false)) return false;
    }
    return true;
}

function isHardsubVietsubServer(server, movie, requestedEpSlug) {
    if (!isVerifiedVietsubServer(server, movie, requestedEpSlug)) return false;
    if (server.subtitle_status === 'hardsub' || server.has_hardsub === true) return true;
    if (server.subtitle_status === 'vtt' || server.has_hardsub === false) return false;

    if (requestedEpSlug && Array.isArray(server.server_data)) {
        const ep = findEpisodeInServer(server, requestedEpSlug);
        if (ep) {
            if (ep.subtitle_status === 'hardsub' || ep.has_hardsub === true) return true;
            if (ep.subtitle_status === 'vtt' || ep.has_hardsub === false) return false;
            if (Array.isArray(ep.subtitles) && ep.subtitles.length > 0) return false;
            const epUrl = String(ep.link_m3u8 || ep.link_embed || '').trim();
            if (epUrl && getStreamCdnFamily(epUrl) === 'vsmov') return false;
            return true;
        }
    }

    const eps = Array.isArray(server.server_data) ? server.server_data.slice(0, 5) : [];
    for (const ep of eps) {
        if (!ep) continue;
        if (ep.subtitle_status === 'vtt' || ep.has_hardsub === false) return false;
        if (Array.isArray(ep.subtitles) && ep.subtitles.length > 0) return false;
        const epUrl = String(ep.link_m3u8 || ep.link_embed || '').trim();
        if (epUrl && getStreamCdnFamily(epUrl) === 'vsmov' && ep.has_hardsub !== true) return false;
    }
    return true;
}

// Server tốt nhất (Cách A): Ưu tiên tuyệt đối API Hardsub Vietsub sẵn (R2 > ViCDN/Hardsub > Other > KKPhim > OnCDN)
// > Soft-sub VTT Vietsub dự phòng (VSMov VTT) > Unverified Vietsub > Song Ngữ > Thuyết Minh / Lồng Tiếng
function pickBestServerIndex(episodes, reqVariant, movie, requestedEpSlug) {
    if (!Array.isArray(episodes) || episodes.length === 0) return 0;

    const all = episodes.map((s, i) => ({ s, i }));
    const pool = requestedEpSlug ? all.filter(x => serverHasEpisode(x.s, requestedEpSlug)) : all;
    const candidates = pool.length ? pool : all;

    // 🛡️ Tôn trọng lựa chọn nguồn phát mặc định #1 của Admin (không bị chấm điểm tự động đè mất!)
    if (!reqVariant || reqVariant === 'vietsub') {
        const adminDefault = candidates.find(({ s }) => s && s.is_admin_default === true && serverLinkQuality(s) > 1 && getServerSpeedTier(s, requestedEpSlug) < 6);
        if (adminDefault) return adminDefault.i;
    }

    let bestIndex = candidates[0].i;
    let bestScore = -Infinity;

    candidates.forEach(({ s, i }) => {
        const linkQ = serverLinkQuality(s);
        const type = getServerTypeTag(s, movie);
        const tier = getServerSpeedTier(s, requestedEpSlug); // 0 (r2) .. 7 (empty)
        const verifiedVietsub = isVerifiedVietsubServer(s, movie, requestedEpSlug);
        const hardsubVietsub = isHardsubVietsubServer(s, movie, requestedEpSlug);

        // Nguồn rỗng hoặc chỉ có embed bị chặn (streamc.xyz) -> luôn thua bất kỳ nguồn chạy được nào
        if (linkQ <= 1 || tier >= 6) {
            const deadScore = linkQ;
            if (deadScore > bestScore) {
                bestScore = deadScore;
                bestIndex = i;
            }
            return;
        }

        // Điểm tốc độ CDN: r2=+84, vsmov/vicdn=+72, other=+60, kkphim=+48, oncdn=+36, clean embed=+24
        let score = (7 - tier) * 12 + linkQ;

        if (reqVariant && reqVariant !== 'vietsub') {
            // URL chủ đích rõ biến thể (-thuyet-minh / -long-tieng / -song-ngu)
            if (type === reqVariant) score += 450;
            else if (hardsubVietsub) score += 220;
            else if (verifiedVietsub) score += 150;
            else if (type === 'vietsub') score += 80;
            else if (type === 'song-ngu') score += 50;
            else score += 20;
        } else {
            // Mặc định vào phim: ưu tiên tuyệt đối Hardsub Vietsub sẵn từ API (+420) > Soft-sub VTT dự phòng (+280) > Unverified (+120) > Song Ngữ (+80) > TM/LT (+40)
            if (hardsubVietsub) score += 420;
            else if (verifiedVietsub) score += 280;
            else if (type === 'vietsub') score += 120;
            else if (type === 'song-ngu') score += 80;
            else score += 40;
        }

        if (score > bestScore) {
            bestScore = score;
            bestIndex = i;
        }
    });

    return bestIndex;
}

function resolveServerIndex(episodes, requestedServer, reqVariant, movie, requestedEpSlug) {
    if (!episodes || episodes.length === 0) return 0;

    let targetIndex = -1;

    // ──────────────────────────────────────────────────────────────────────────
    // 1. ƯU TIÊN 1 (CAO NHẤT): YÊU CẦU TRỰC TIẾP TỪ URL (Variant / ?server=)
    // ──────────────────────────────────────────────────────────────────────────
    if (reqVariant && reqVariant !== 'vietsub') {
        const hasRequestedVariant = episodes.some(s => getServerTypeTag(s, movie) === reqVariant && serverLinkQuality(s) > 1);
        if (hasRequestedVariant) {
            targetIndex = pickBestServerIndex(episodes, reqVariant, movie, requestedEpSlug);
        }
    }

    if (targetIndex === -1 && requestedServer !== null && requestedServer !== undefined && requestedServer !== '' && !isNaN(requestedServer)) {
        const idx = parseInt(requestedServer, 10);
        if (idx >= 0 && idx < episodes.length) {
            targetIndex = idx;
        }
    }

    // ──────────────────────────────────────────────────────────────────────────
    // 1.5. ƯU TIÊN NGUỒN MẶC ĐỊNH TỪ ADMIN (is_admin_default): ghi đè localStorage cũ khi không có ?server= hay user tự bấm đổi trong phiên này
    // ──────────────────────────────────────────────────────────────────────────
    if (targetIndex === -1 && (!reqVariant || reqVariant === 'vietsub') && !(typeof _userPickedServer !== 'undefined' && _userPickedServer)) {
        const admIdx = episodes.findIndex(s => s && s.is_admin_default === true && serverLinkQuality(s) > 1 && getServerSpeedTier(s, requestedEpSlug) < 6 && (!requestedEpSlug || serverHasEpisode(s, requestedEpSlug)));
        if (admIdx >= 0) {
            targetIndex = admIdx;
        }
    }

    // ──────────────────────────────────────────────────────────────────────────
    // 2. ƯU TIÊN 2: LỰA CHỌN TỪ LOCALSTORAGE — CHỈ dùng nếu trùng Verified Vietsub
    // hoặc user chủ động chọn trong phiên này (KHÔNG kéo về nguồn không có Vietsub / Song Ngữ)
    // ──────────────────────────────────────────────────────────────────────────
    if (targetIndex === -1) {
        const movieSlug = (movie && movie.slug) || (window.initialMovie && window.initialMovie.slug);
        const pref = readServerPreference(movieSlug);
        const allowNonVietsubPref = Boolean(typeof _userPickedServer !== 'undefined' && _userPickedServer);

        if (pref && pref.type !== 'song-ngu') {
            let candidateIdx = -1;
            if (pref.name && !pref.name.toLowerCase().includes('song ngữ') && !pref.name.toLowerCase().includes('song ngu') && !pref.name.toLowerCase().includes('bilingual')) {
                candidateIdx = episodes.findIndex(s => {
                    const sName = s.original_server_name || s.server_name || '';
                    return sName.trim().toLowerCase() === pref.name.trim().toLowerCase();
                });
            }
            if (candidateIdx === -1 && pref.type && pref.type !== 'song-ngu') {
                if (episodes.some(s => getServerTypeTag(s, movie) === pref.type)) {
                    candidateIdx = pickBestServerIndex(episodes, pref.type, movie, requestedEpSlug);
                }
            }
            if (candidateIdx === -1 && typeof pref.index === 'number' && pref.index >= 0 && pref.index < episodes.length) {
                const sCandidate = episodes[pref.index];
                const sType = getServerTypeTag(sCandidate, movie);
                if (sType !== 'song-ngu') {
                    const bestByTier = pickBestServerIndex(episodes, sType, movie, requestedEpSlug);
                    const candTier = getServerSpeedTier(sCandidate, requestedEpSlug);
                    const bestTier = getServerSpeedTier(episodes[bestByTier], requestedEpSlug);
                    const bestIsHardsub = isHardsubVietsubServer(episodes[bestByTier], movie, requestedEpSlug);
                    candidateIdx = (candTier >= 3 && bestTier <= 1 && bestIsHardsub) ? bestByTier : pref.index;
                }
            }

            if (candidateIdx >= 0 && candidateIdx < episodes.length) {
                const candSrv = episodes[candidateIdx];
                const hasHardsubAvailable = episodes.some(s => isHardsubVietsubServer(s, movie, requestedEpSlug) && serverLinkQuality(s) > 1);
                const candIsHardsub = isHardsubVietsubServer(candSrv, movie, requestedEpSlug);
                if (allowNonVietsubPref || (isVerifiedVietsubServer(candSrv, movie, requestedEpSlug) && (!hasHardsubAvailable || candIsHardsub))) {
                    targetIndex = candidateIdx;
                }
            }
        }
    }

    // ──────────────────────────────────────────────────────────────────────────
    // 3. ƯU TIÊN 3: MẶC ĐỊNH HỆ THỐNG — Verified Vietsub tốc độ cao nhất
    // ──────────────────────────────────────────────────────────────────────────
    if (targetIndex === -1) {
        targetIndex = pickBestServerIndex(episodes, reqVariant, movie, requestedEpSlug);
    }

    // ──────────────────────────────────────────────────────────────────────────
    // 4. KIỂM TRA BIÊN AN TOÀN & KIỂM TRA TẬP PHIM TỒN TẠI
    // ──────────────────────────────────────────────────────────────────────────
    if (targetIndex < 0 || targetIndex >= episodes.length) {
        targetIndex = pickBestServerIndex(episodes, reqVariant, movie, requestedEpSlug);
    } else if (serverLinkQuality(episodes[targetIndex]) === 0) {
        targetIndex = pickBestServerIndex(episodes, reqVariant, movie, requestedEpSlug);
    } else if (requestedEpSlug && !serverHasEpisode(episodes[targetIndex], requestedEpSlug)) {
        const better = pickBestServerIndex(episodes, reqVariant, movie, requestedEpSlug);
        targetIndex = serverHasEpisode(episodes[better], requestedEpSlug) ? better : 0;
    }

    return targetIndex;
}

function buildConciseWatchTitle(name, epLabel, isSingle) {
    const cleanName = String(name || '').replace(/\s+/g, ' ').trim();
    if (!cleanName) return 'Xem Phim Online Full HD - APhim';
    const suffix = ' - APhim';
    const epPart = (!isSingle && epLabel) ? ` ${String(epLabel).replace(/\s+/g, ' ').trim()}` : '';
    const candidates = isSingle
        ? [
            `Xem Phim ${cleanName} Full HD${suffix}`,
            `Xem Phim ${cleanName}${suffix}`
        ]
        : [
            `Xem Phim ${cleanName}${epPart}${suffix}`,
            `Xem Phim ${cleanName}${epPart} Full HD${suffix}`
        ];
    const exact = candidates.find(c => c.length <= 65);
    if (exact) return exact;
    const prefix = 'Xem Phim ';
    const tail = isSingle ? suffix : `${epPart}${suffix}`;
    const maxNameLen = Math.max(8, 65 - prefix.length - tail.length);
    const cut = cleanName.slice(0, maxNameLen);
    const lastSpace = cut.lastIndexOf(' ');
    const shortName = (lastSpace > Math.floor(maxNameLen * 0.5) ? cut.slice(0, lastSpace) : cut).trim();
    const result = `${prefix}${shortName}${tail}`;
    return result.length <= 65 ? result : result.slice(0, 65).trim();
}

function updateWatchUrlState(movie, episode, serverIndex, isReplace = false) {
    if (!movie || !movie.slug) return;
    const episodes = movie.episodes || [];
    const server = episodes[serverIndex];
    let catSlug = '';
    if (server) {
        const cat = getLangTag(server, movie);
        if (cat === 'Song Ngữ') catSlug = '-song-ngu';
        else if (cat === 'Thuyết Minh') catSlug = '-thuyet-minh';
        else if (cat === 'Lồng Tiếng') catSlug = '-long-tieng';
    }

    const rawType = String(movie.type || '').trim().toLowerCase();
    const epTotal = String(movie.episode_total || '').trim().toLowerCase();
    const epCurrent = String(movie.episode_current || '').trim().toLowerCase();
    const catList = Array.isArray(movie.category)
        ? movie.category.map(c => (typeof c === 'string' ? c : (c.name || c.slug || '')).toLowerCase())
        : [];

    const parsedTotal = parseInt(epTotal.replace(/[^0-9]/g, ''), 10);
    const isMultiTotal = !isNaN(parsedTotal) && parsedTotal > 1;
    const hasSeriesCategory = catList.some(c => c.includes('phim bộ') || c.includes('phim-bo') || c.includes('tv series') || c.includes('tv-series'));
    const isExplicitSeriesType = rawType === 'series' || rawType === 'tvshows';
    const isOngoingSeriesEpisode = /tập\s*\d+/i.test(epCurrent) && !epCurrent.includes('full') && !epCurrent.includes('trọn bộ') && !epCurrent.includes('hoàn tất');

    // Chặn triệt để bẫy nhận diện sai Phim Bộ mới ra Tập 1 thành Phim Lẻ
    const isDefinitelySeries = isExplicitSeriesType || isMultiTotal || isOngoingSeriesEpisode || hasSeriesCategory;

    const isSingle = !isDefinitelySeries && Boolean(
        rawType === 'single' ||
        rawType === 'movie' ||
        movie.chieu_rap === true ||
        movie.is_cinema === true ||
        epTotal === '1' ||
        epTotal === '01' ||
        epCurrent.includes('full') ||
        epCurrent.includes('chiếu rạp') ||
        catList.some(c => c.includes('chiếu rạp') || c.includes('phim lẻ'))
    );

    const cleanEp = (episode && episode.slug) ? episode.slug.replace(/^tap-/, '') : (isSingle ? 'full' : '1');
    const isPrimaryVariant = Boolean(catSlug && serverIndex >= 0);
    const serverParam = (!isPrimaryVariant && serverIndex > 0) ? `?server=${serverIndex}` : '';

    let newUrl = '';
    let epLabelForTitle = '';

    if (isSingle) {
        newUrl = `/xem-phim/${movie.slug}/full${catSlug}${serverParam}`;
    } else {
        const seriesEp = cleanEp === 'full' ? '1' : cleanEp;
        newUrl = `/xem-phim/${movie.slug}/tap-${seriesEp}${catSlug}${serverParam}`;
        const rawEpName = episode?.name ? String(episode.name).trim() : '';
        epLabelForTitle = (rawEpName && !/^full\b/i.test(rawEpName))
            ? (rawEpName.toLowerCase().includes('tập') ? rawEpName : `Tập ${rawEpName}`)
            : `Tập ${seriesEp}`;
    }

    const currentTitleTrimmed = (document.title || '').trim();
    const hasCleanCurrentTitle = Boolean(
        currentTitleTrimmed &&
        currentTitleTrimmed.length <= 65 &&
        currentTitleTrimmed.endsWith('- APhim') &&
        currentTitleTrimmed.includes(movie.name) &&
        (isSingle || !epLabelForTitle || currentTitleTrimmed.includes(epLabelForTitle))
    );
    if (!(isReplace && hasCleanCurrentTitle)) {
        document.title = buildConciseWatchTitle(movie.name, epLabelForTitle, isSingle);
    }

    const historyState = {
        aphimWatch: true,
        slug: movie.slug,
        episodeSlug: isSingle ? 'full' : (cleanEp === 'full' ? '1' : cleanEp),
        serverIndex: typeof serverIndex === 'number' ? serverIndex : 0,
        variant: typeof requestedVariant !== 'undefined' ? (requestedVariant || '') : ''
    };

    // 🛡️ Dùng replaceState khi tự động đổi server lỗi hoặc đang khôi phục từ popstate để bảo toàn lịch sử Back/Forward
    const currentFullPath = window.location.pathname + window.location.search;
    if (isReplace || currentFullPath === newUrl) {
        window.history.replaceState(historyState, '', newUrl);
    } else {
        window.history.pushState(historyState, '', newUrl);
    }

    // Cập nhật breadcrumbs đồng bộ tức thì (dùng route chuẩn không dính 301)
    const catBreadcrumb = document.getElementById('breadcrumb-category');
    if (catBreadcrumb) {
        if (isSingle) {
            catBreadcrumb.textContent = 'Phim Lẻ';
            catBreadcrumb.href = '/phim-le';
        } else {
            catBreadcrumb.textContent = 'Phim Bộ';
            catBreadcrumb.href = '/phim-bo';
        }
    }
    const epNameEl = document.getElementById('watchBreadcrumbEpName');
    if (epNameEl) {
        epNameEl.textContent = isSingle ? ' - Bản Full' : ` - Tập ${cleanEp === 'full' ? '1' : cleanEp}`;
        epNameEl.style.display = 'inline';
    }
}

// 🔙 Khôi phục đồng bộ nút Back / Forward trình duyệt sau history.pushState khi đổi tập
if (typeof window !== 'undefined' && !window._aphimWatchPopstateBound) {
    window._aphimWatchPopstateBound = true;
    window.addEventListener('popstate', (ev) => {
        try {
            if (!currentMovie || !Array.isArray(currentMovie.episodes) || !currentMovie.episodes.length) return;
            const st = ev && ev.state;
            let targetEp = st && st.episodeSlug ? String(st.episodeSlug) : '';
            if (!targetEp) {
                const parts = (window.location.pathname || '').split('/').filter(Boolean);
                if (parts.length >= 3 && (parts[0].toLowerCase() === 'xem-phim' || parts[0].toLowerCase() === 'watch')) {
                    const seg = parts[2].replace(/-(thuyet-minh|long-tieng|song-ngu|vietsub)$/i, '');
                    targetEp = seg || '1';
                } else {
                    const qp = new URLSearchParams(window.location.search);
                    targetEp = qp.get('episode') || qp.get('tap') || '';
                }
            }
            if (!targetEp) return;

            if (st && typeof st.serverIndex === 'number' && st.serverIndex >= 0 && st.serverIndex < currentMovie.episodes.length && st.serverIndex !== currentServerIndex) {
                currentServerIndex = st.serverIndex;
                window.currentServerIndex = st.serverIndex;
                window.requestedServerIndex = st.serverIndex;
                if (st.variant) requestedVariant = st.variant;
            }
            const normNext = targetEp.replace(/^tap-/i, '').trim().toLowerCase();
            const normCur = currentEpisode && currentEpisode.slug ? String(currentEpisode.slug).replace(/^tap-/i, '').trim().toLowerCase() : '';
            if (normNext && normNext !== normCur && typeof window.changeEpisode === 'function') {
                window.changeEpisode(targetEp, { skipPushState: true });
            }
        } catch (err) {
            console.warn('[Watch] popstate sync error:', err);
        }
    });
}

// Load movie and play
async function loadMovieAndPlay(slug, episodeSlug) {
    let ophimOk = false;

    // Helper kiểm tra danh sách server có ít nhất 1 tập có stream link hợp lệ hay không
    const checkHasStreamLinks = (epList) => {
        if (!epList || !Array.isArray(epList)) return false;
        return epList.some(s => (s.server_data || []).some(ep => Boolean(ep.link_m3u8 || ep.link_embed)));
    };

    // ⚡ 1. KIỂM TRA DỮ LIỆU TẢI TRƯỚC TỪ SESSIONSTORAGE (Chuyển từ /phim sang xem ngay trong 0ms)
    let preloaded = null;
    try {
        const raw = sessionStorage.getItem('aphim_preloaded_movie_' + slug);
        if (raw) preloaded = JSON.parse(raw);
    } catch (e) { }

    // Luôn ưu tiên đồng bộ link stream mới nhất từ SSR vào Preloaded Data để cập nhật tức thì khi Admin đổi link
    if (preloaded && preloaded.slug === slug) {
        if (checkHasStreamLinks(window.initialEpisodes)) {
            console.log('🔄 [Watch] Đồng bộ streaming links mới nhất từ SSR vào Preloaded Data');
            preloaded.episodes = window.initialEpisodes;
        } else if (window.initialEpisodes && Array.isArray(window.initialEpisodes)) {
            // Nếu SSR có server Song Ngữ mà preloaded chưa có -> bổ sung ngay server Song Ngữ vào preloaded!
            const ssrSongNgu = window.initialEpisodes.find(s => isBilingualServer(s));
            if (ssrSongNgu && preloaded.episodes && !preloaded.episodes.some(s => isBilingualServer(s))) {
                preloaded.episodes.unshift(ssrSongNgu);
            }
        }
    }

    const canUsePreloaded = preloaded && preloaded.slug === slug && preloaded.episodes && preloaded.episodes.length > 0 && checkHasStreamLinks(preloaded.episodes);

    if (canUsePreloaded) {
        console.log('⚡ [Watch] Khởi chạy tức thì từ Preloaded Data (0ms, 0 Network Request)!', preloaded.name);
        currentMovie = preloaded;

        // Chuẩn hóa tên Nguồn 1, Nguồn 2... (đánh số LIÊN TỤC, bỏ qua server giữ tên riêng như Song Ngữ)
        normalizeServerNames(currentMovie.episodes);

        const urlParams = new URLSearchParams(window.location.search);
        const requestedServer = urlParams.get('server');
        currentServerIndex = resolveServerIndex(currentMovie.episodes, requestedServer, requestedVariant, currentMovie, episodeSlug);

        const serverData = currentMovie.episodes[currentServerIndex]?.server_data || currentMovie.episodes[0].server_data;
        currentEpisode = (episodeSlug && findEpisodeInServer(currentMovie.episodes[currentServerIndex], episodeSlug))
            || serverData.find(ep => ep.slug && ep.slug.replace(/^tap-/, '') === String(episodeSlug || '').replace(/^tap-/, ''))
            || serverData[0];

        if (!currentEpisode) currentEpisode = serverData[0];

        renderMovieInfo(currentMovie, currentEpisode);
        renderServerList(currentMovie.episodes);
        renderEpisodeList(currentMovie.episodes);
        handleInitialPlayerMount(currentEpisode);
        setupActionButtons();
        injectVideoSchema(currentMovie, currentEpisode);

        safeAddToHistory(currentMovie, currentEpisode?.name);
        if (window._apInitComment) window._apInitComment();
        ophimOk = true;

        // ⚡ Nguồn phụ: Nếu có chủ đích xem Song Ngữ -> nạp ngay lập tức (0ms delay), nếu không chờ 150ms để backup sẵn sàng sớm
        const isSongNguIntent1 = requestedVariant === 'song-ngu' || window.__SSR_IS_BILINGUAL__ === true || _hasBilingualCatalogSlug(slug) || (function() {
            try {
                const pref = readServerPreference(slug);
                return pref && (pref.type === 'song-ngu' || (pref.name && pref.name.toLowerCase().includes('song ngữ')));
            } catch(e) { return false; }
        })();
        const secDelay1 = isSongNguIntent1 ? 0 : 150;
        setTimeout(() => {
            fetchAndMergeSecondaryServers(slug, false, episodeSlug).catch(err => console.warn('Background secondary fetch:', err));
        }, secDelay1);

        return;
    }

    // Check if initialMovie from SSR is available
    if (window.initialMovie && (window.initialMovie.slug === slug || !slug)) {
        currentMovie = window.initialMovie;
        if (window.initialEpisodes && window.initialEpisodes.length > 0) {
            currentMovie.episodes = window.initialEpisodes;
        }

        const ssrHasLinks = checkHasStreamLinks(currentMovie.episodes);
        if (ssrHasLinks) {
            normalizeServerNames(currentMovie.episodes);

            const urlParams = new URLSearchParams(window.location.search);
            const requestedServer = urlParams.get('server');
            currentServerIndex = resolveServerIndex(currentMovie.episodes, requestedServer, requestedVariant, currentMovie, episodeSlug);

            const serverData = currentMovie.episodes[currentServerIndex]?.server_data || currentMovie.episodes[0].server_data;
            currentEpisode = (episodeSlug && findEpisodeInServer(currentMovie.episodes[currentServerIndex], episodeSlug))
                || serverData.find(ep => ep.slug && ep.slug.replace(/^tap-/, '') === String(episodeSlug || '').replace(/^tap-/, ''))
                || serverData[0];

            if (!currentEpisode) currentEpisode = serverData[0];

            renderMovieInfo(currentMovie, currentEpisode);
            renderServerList(currentMovie.episodes);
            renderEpisodeList(currentMovie.episodes);
            handleInitialPlayerMount(currentEpisode);
            setupActionButtons();
            injectVideoSchema(currentMovie, currentEpisode);
            safeAddToHistory(currentMovie, currentEpisode?.name);
            ophimOk = true;
        } else {
            console.warn('⚠️ [Watch] SSR thiếu stream links, chuyển sang nạp API trực tiếp...');
        }
    }

    if (!ophimOk) {
        try {
            console.log('🎥 Loading movie:', slug);
            const response = await movieAPI.getMovieDetail(slug);
            console.log('📦 API Response:', response);

            if (response && (response.status === 'success' || response.status === true || response.status) && response.data) {
                currentMovie = response.data.item;
                console.log('✅ Movie loaded:', currentMovie.name);
                console.log('📺 Episodes:', currentMovie.episodes);

                // Tự động chuẩn hóa tên tất cả các nguồn thành Nguồn 1, Nguồn 2...
                normalizeServerNames(currentMovie.episodes);

                // Find episode
                if (currentMovie.episodes && currentMovie.episodes.length > 0) {
                    const urlParams = new URLSearchParams(window.location.search);
                    const requestedServer = urlParams.get('server');
                    currentServerIndex = resolveServerIndex(currentMovie.episodes, requestedServer, requestedVariant, currentMovie, episodeSlug);

                    const serverData = currentMovie.episodes[currentServerIndex]?.server_data || currentMovie.episodes[0].server_data;

                    currentEpisode = (episodeSlug && findEpisodeInServer(currentMovie.episodes[currentServerIndex], episodeSlug))
                        || serverData[0];

                    if (!currentEpisode) currentEpisode = serverData[0];
                }

                renderMovieInfo(currentMovie, currentEpisode);
                renderServerList(currentMovie.episodes);
                renderEpisodeList(currentMovie.episodes);
                handleInitialPlayerMount(currentEpisode);
                setupActionButtons();
                injectVideoSchema(currentMovie, currentEpisode);

                safeAddToHistory(currentMovie, currentEpisode?.name);
                if (window._apInitComment) window._apInitComment();
                ophimOk = true;
            } else {
                console.warn('⚠️ [Watch] OPhim không có phim này, thử nguồn phụ (VSMOV)...');
            }
        } catch (error) {
            console.warn('⚠️ [Watch] OPhim lỗi:', error.message, '→ thử VSMOV...');
        }
    }

    // ⚡ Tối ưu luồng: Nếu nguồn chính (OPhim) đã OK, không await nguồn phụ làm chậm player!
    // Chạy ngầm fetchAndMergeSecondaryServers: Nếu là Song Ngữ gọi ngay 0ms, phim thường chờ 150ms để backup sẵn sàng sớm
    if (ophimOk) {
        const isSongNguIntent2 = requestedVariant === 'song-ngu' || window.__SSR_IS_BILINGUAL__ === true || _hasBilingualCatalogSlug(slug) || (function() {
            try {
                const pref = readServerPreference(slug);
                return pref && (pref.type === 'song-ngu' || (pref.name && pref.name.toLowerCase().includes('song ngữ')));
            } catch(e) { return false; }
        })();
        const secDelay2 = isSongNguIntent2 ? 0 : 150;
        setTimeout(() => {
            fetchAndMergeSecondaryServers(slug, false, episodeSlug).catch(err => console.warn('Background secondary fetch error:', err));
        }, secDelay2);
    } else {
        // Chỉ bắt buộc await nếu nguồn chính lỗi hoàn toàn
        await fetchAndMergeSecondaryServers(slug, true, episodeSlug);
    }

    // Cập nhật nút Ping/Song Ngữ sau khi phim đã load xong
    updatePingOrSongNguBtn();
}

// 🔄 Fetch VSMOV qua proxy server-side (tránh CORS)
// isPrimary=true  → OPhim thất bại, dùng VSMOV làm nguồn chính + tự phát
// 🔄 Helper fetch nguồn phụ thông minh: Thử proxy server-side trước, nếu fail thì gọi thẳng phimapi.com (có CORS)
// 🔄 Fetch tất cả nguồn phụ đồng thời (VSMOV proxy, PhimAPI, NguonC)
async function getSecondaryEpisodes(slug) {
    try {
        // Ưu tiên nạp từ API Movie Merged tổng hợp trên server (hỗ trợ PhimAPI + NguonC + VSMov + TopXX 18+)
        const mergedRes = await fetch(`/api/movie-merged/${encodeURIComponent(slug)}`);
        if (mergedRes.ok) {
            const data = await mergedRes.json();
            if (data && data.status && data.episodes && data.episodes.length > 0) {
                return {
                    status: true,
                    source: data.source || 'multi-source',
                    episodes: data.episodes,
                    movie: data.movie
                };
            }
        }
    } catch (err) {
        console.warn('⚠️ Merged API fetch failed, trying direct fallbacks:', err.message);
    }

    const proxyUrl = `/api/vsmov/${encodeURIComponent(slug)}`;
    const directUrl = `https://phimapi.com/phim/${encodeURIComponent(slug)}`;
    const nguonCUrl = `https://phim.nguonc.com/api/film/${encodeURIComponent(slug)}`;

    try {
        // Gọi các nguồn fallback cùng lúc
        const [vsRes, phimApiRes, ncRes] = await Promise.allSettled([
            fetch(proxyUrl).then(async r => {
                if (!r.ok) throw new Error('VSMOV HTTP error ' + r.status);
                return r.json();
            }),
            fetch(directUrl).then(async r => {
                if (!r.ok) throw new Error('PhimAPI HTTP error ' + r.status);
                return r.json();
            }),
            fetch(nguonCUrl).then(async r => {
                if (!r.ok) throw new Error('NguonC HTTP error ' + r.status);
                return r.json();
            })
        ]);

        let mergedEpisodes = [];
        let movieMeta = null;

        // Xử lý PhimAPI (có CORS, ổn định nhất)
        if (phimApiRes.status === 'fulfilled' && phimApiRes.value && phimApiRes.value.episodes && phimApiRes.value.episodes.length > 0) {
            mergedEpisodes.push(...phimApiRes.value.episodes);
            if (!movieMeta && phimApiRes.value.movie) movieMeta = phimApiRes.value.movie;
        }

        // Xử lý VSMOV (qua Proxy Vercel)
        if (vsRes.status === 'fulfilled' && vsRes.value && vsRes.value.episodes && vsRes.value.episodes.length > 0) {
            mergedEpisodes.push(...vsRes.value.episodes);
            if (!movieMeta && vsRes.value.movie) movieMeta = vsRes.value.movie;
        }

        // Xử lý NguonC
        if (ncRes.status === 'fulfilled' && ncRes.value && ncRes.value.status === 'success' && ncRes.value.movie && ncRes.value.movie.episodes) {
            const mappedEps = ncRes.value.movie.episodes.map(s => ({
                server_name: s.server_name || 'Vietsub',
                server_data: (s.items || []).map(it => ({
                    name: it.name && !it.name.toLowerCase().includes('tập') ? `Tập ${it.name}` : (it.name || 'Tập 1'),
                    slug: it.slug || `tap-${it.name}`,
                    link_embed: it.embed || '',
                    link_m3u8: it.m3u8 || ''
                }))
            }));
            mergedEpisodes.push(...mappedEps);

            if (!movieMeta) {
                movieMeta = {
                    name: ncRes.value.movie.name,
                    origin_name: ncRes.value.movie.original_name,
                    thumb_url: ncRes.value.movie.thumb_url,
                    poster_url: ncRes.value.movie.poster_url,
                    content: ncRes.value.movie.description,
                    quality: ncRes.value.movie.quality,
                    lang: ncRes.value.movie.language
                };
            }
        }

        if (mergedEpisodes.length > 0) {
            return {
                status: true,
                source: 'multi-source',
                episodes: mergedEpisodes,
                movie: movieMeta
            };
        }
    } catch (e) {
        console.warn('⚠️ All secondary sources failed:', e.message);
    }

    return null;
}

// 🔄 Fetch và merge các server phụ (deduped in-flight + gate /api/movies/bilingual/:slug)
window.__aphimSecondaryMergeInflight = window.__aphimSecondaryMergeInflight || new Map();

async function fetchAndMergeSecondaryServers(slug, isPrimary = false, episodeSlug = null) {
    // 🎬 Nếu phim là luồng tùy biến VIP / Phim Rạp của APhim thì 100% dùng nguồn nội bộ, không gọi API ngoài tránh 404
    if (window.initialMovie?.is_custom || currentMovie?.is_custom || window.initialMovie?.is_cinema || currentMovie?.is_cinema) {
        return;
    }

    const inflightKey = `${slug}|${isPrimary ? 1 : 0}|${episodeSlug || ''}`;
    if (window.__aphimSecondaryMergeInflight.has(inflightKey)) {
        return window.__aphimSecondaryMergeInflight.get(inflightKey);
    }

    const work = (async () => {
    try {
        const qP = new URLSearchParams();
        if (typeof currentMovie !== 'undefined' && currentMovie) {
            if (currentMovie.name) qP.set('name', currentMovie.name);
            if (currentMovie.origin_name) qP.set('origin_name', currentMovie.origin_name);
            if (currentMovie.year) qP.set('year', currentMovie.year);
            const isSingle = checkIsSingleMovie(currentMovie);
            qP.set('type', isSingle ? 'single' : (currentMovie.type || 'series'));
            const primaryEpCount = (currentMovie.episodes?.[0]?.server_data?.length) || 0;
            if (primaryEpCount) qP.set('episodes_count', primaryEpCount);
        }
        const qStr = qP.toString() ? `?${qP.toString()}` : '';

        // Only call /api/movies/bilingual/:slug when the movie is actually known to have Song Ngữ
        const shouldFetchBilingual = await isKnownBilingualMovie(slug, currentMovie || window.initialMovie);
        const alreadyHasWorkingBilingual = Boolean(
            currentMovie &&
            Array.isArray(currentMovie.episodes) &&
            currentMovie.episodes.some(s => isBilingualServer(s) && serverLinkQuality(s) >= 3)
        );

        // ⚡ Gate duplicate /api/movie-merged/:slug when SSR already merged Tier 0/1 fast servers for this slug
        const isSsrSameSlug = Boolean(window.initialMovie && window.initialMovie.slug === slug);
        const ssrMergedComplete = !isPrimary && window.__SSR_MERGED_COMPLETE__ === true && isSsrSameSlug &&
            Boolean(currentMovie && Array.isArray(currentMovie.episodes) && currentMovie.episodes.length > 0);
        const needSecondaryMerged = !ssrMergedComplete;
        const needBilingualFetch = shouldFetchBilingual && (!ssrMergedComplete || !alreadyHasWorkingBilingual);

        if (!needSecondaryMerged && !needBilingualFetch) {
            return;
        }

        const [data, bilingualData] = await Promise.all([
            needSecondaryMerged
                ? getSecondaryEpisodes(slug).catch(function() { return null; })
                : Promise.resolve(null),
            needBilingualFetch
                ? fetch(`/api/movies/bilingual/${encodeURIComponent(slug)}${qStr}`)
                    .then(function(r) { return r.ok ? r.json() : null; })
                    .catch(function() { return null; })
                : Promise.resolve(null)
        ]);

        if ((!data || !data.status || !data.episodes || data.episodes.length === 0) && (!bilingualData || !bilingualData.server)) {
            console.warn('⚠️ Không có dữ liệu máy chủ phụ');
            if (isPrimary) showError('Phim này chưa có nguồn phát — vui lòng thử lại sau');
            return;
        }

        // ── CASE 1: OPhim thất bại → dùng nguồn phụ làm nguồn chính ────
        if (isPrimary && data && data.episodes) {
            const meta = data.movie || {};
            const initialMergedEps = data.episodes.map((s, idx) => ({
                ...s,
                original_server_name: s.original_server_name || s.server_name,
                server_name: `Nguồn ${idx + 1}`
            }));

            if (bilingualData && bilingualData.server) {
                attachWorkingStreamsToBilingual(bilingualData.server, initialMergedEps);
                initialMergedEps.unshift(bilingualData.server);
            }

            currentMovie = {
                name: meta.name || slug,
                origin_name: meta.origin_name || '',
                year: meta.year || '',
                thumb_url: meta.thumb_url || meta.poster_url || '',
                poster_url: meta.poster_url || meta.thumb_url || '',
                content: meta.content || '',
                type: meta.type || 'series',
                status: meta.status || 'ongoing',
                time: meta.time || '',
                quality: meta.quality || 'HD',
                lang: meta.lang || 'Vietsub',
                episode_current: meta.episode_current || '',
                episode_total: meta.episode_total || '',
                category: meta.category || [],
                country: meta.country || [],
                director: meta.director || [],
                actor: meta.actor || [],
                slug: meta.slug || slug,
                tmdb: meta.tmdb || {},
                imdb: meta.imdb || {},
                episodes: initialMergedEps
            };

            console.log('✅ [Watch] Dùng nguồn phụ làm nguồn chính:', currentMovie.name);

            // Đánh số Nguồn 1, 2, 3... LIÊN TỤC sau khi đã unshift nguồn Song Ngữ,
            // rồi chọn server theo đúng thứ tự ưu tiên (chủ đích URL > m3u8 > embed sạch > embed bị chặn)
            normalizeServerNames(currentMovie.episodes);
            currentServerIndex = resolveServerIndex(currentMovie.episodes, requestedServerParam, requestedVariant, currentMovie, episodeSlug);
            window.currentServerIndex = currentServerIndex;

            const activeServer = currentMovie.episodes[currentServerIndex] || currentMovie.episodes[0] || {};
            const serverData = activeServer.server_data || [];
            currentEpisode = (episodeSlug && findEpisodeInServer(activeServer, episodeSlug))
                || serverData.find(ep => ep.slug && ep.slug.replace(/^tap-/, '') === String(episodeSlug || '').replace(/^tap-/, ''))
                || serverData[0];

            renderMovieInfo(currentMovie, currentEpisode);
            renderServerList(currentMovie.episodes);
            renderEpisodeList(currentMovie.episodes);
            renderPlayerPlaceholder(currentEpisode);
            setupActionButtons();
            injectVideoSchema(currentMovie, currentEpisode);
            safeAddToHistory(currentMovie, currentEpisode?.name);
            return;
        }

        // ── CASE 2: OPhim OK → merge thêm server phụ ────────────────────
        if (!currentMovie) return;
        if (!currentMovie.episodes) currentMovie.episodes = [];

        // Giữ lại ĐỐI TƯỢNG server đang thực sự phát TRƯỚC khi merge:
        // unshift() nguồn Song Ngữ làm lệch toàn bộ index ⇒ không còn dùng index cũ được nữa.
        const prevServerObj = currentMovie.episodes[currentServerIndex] || null;
        const prevEpisode = currentEpisode || null;
        const prevQuality = serverLinkQuality(prevServerObj);

        let added = 0;

        // 🌟 Đồng bộ nguồn Song Ngữ OnCDN chất lượng cao từ Tophim (sạch bóng hardsub)
        if (bilingualData && bilingualData.server && currentMovie && currentMovie.episodes) {
            const bSrv = bilingualData.server;
            const bEpCount = (bSrv.server_data || []).length;
            const currentEpCount = (currentMovie.episodes[0]?.server_data || []).length;
            const isSingle = checkIsSingleMovie(currentMovie) || currentEpCount === 1;

            if (isSingle && bEpCount > 1) {
                console.warn(`[Watch] ⚠️ Từ chối ghép nguồn song ngữ: Phim lẻ (${currentEpCount} tập) nhưng nguồn trả về ${bEpCount} tập!`);
            } else if (currentEpCount >= 4 && bEpCount === 1) {
                console.warn(`[Watch] ⚠️ Từ chối ghép nguồn song ngữ: Phim bộ (${currentEpCount} tập) nhưng nguồn trả về ${bEpCount} tập!`);
            } else {
                const existingIdx = currentMovie.episodes.findIndex(s => isBilingualServer(s));
                if (existingIdx !== -1) {
                    const existingBilingual = currentMovie.episodes[existingIdx];
                    // Nếu đã có nguồn Song Ngữ VP nguyên bản (prefer_embed) -> KHÔNG đè và KHÔNG tạo nút Song Ngữ trùng lặp!
                    if (existingBilingual && existingBilingual.prefer_embed === true) {
                        // Giữ nguyên 1 nút Song Ngữ (VP) gọn gàng, 0% tải VPS
                    } else {
                        const isNewOnCdn = (bilingualData.server.server_data || []).some(ep => ep.link_m3u8 && (ep.link_m3u8.includes('oncdn.vip') || ep.link_m3u8.includes('tophim.vip') || ep.link_m3u8.includes('vicdn.cc') || ep.link_m3u8.startsWith('/api/proxy/')));
                        const oldEpCount = (existingBilingual.server_data || []).length;
                        const newEpCount = (bilingualData.server.server_data || []).length;
                        const isOldBroken = (existingBilingual.server_data || []).some(ep => ep.link_m3u8 && (ep.link_m3u8.includes('chophim') || ep.link_m3u8.includes('stringdeptrai')));
                        const hasRichSubs = (bilingualData.server.server_data || []).some(ep => (ep.subtitles || []).length >= 2 || (ep.link_embed || '').includes('playembed.vip'));

                        if (isNewOnCdn || newEpCount > oldEpCount || isOldBroken || hasRichSubs) {
                            attachWorkingStreamsToBilingual(bilingualData.server, currentMovie.episodes);
                            currentMovie.episodes[existingIdx] = bilingualData.server;
                            added++;
                        } else {
                            attachWorkingStreamsToBilingual(existingBilingual, currentMovie.episodes);
                        }
                    }
                } else {
                    // Kiểm tra xem data.episodes từ /api/movie-merged đã mang sẵn Song Ngữ (VP) chưa -> tránh đẩy thành 2 nút Song Ngữ
                    const mergedAlreadyHasVpSongNgu = Boolean(
                        data && Array.isArray(data.episodes) && data.episodes.some(s => isBilingualServer(s) && s.prefer_embed === true)
                    );
                    if (!mergedAlreadyHasVpSongNgu) {
                        attachWorkingStreamsToBilingual(bilingualData.server, currentMovie.episodes);
                        currentMovie.episodes.unshift(bilingualData.server);
                        added++;
                    }
                }
            }
        }

        let hydratedExistingSubs = false;
        if (data && data.episodes) {
            data.episodes.forEach((server) => {
                if (server.server_data && server.server_data.length > 0) {
                    // Kiểm tra xem server này đã tồn tại chưa (tránh trùng lặp cùng loại ngôn ngữ + cùng URL / cùng VSMov hd|4k / cùng biến thể Song Ngữ)
                    const firstLink = server.server_data[0]?.link_m3u8 || server.server_data[0]?.link_embed || '';
                    const incomingType = getServerTypeTag(server, currentMovie);
                    const incomingIsVsmov = /streamvsmov\.com\//i.test(firstLink);
                    const incomingIs4k = Boolean(server.is_4k || /\b4k\b|2160p/i.test(`${server.server_name || ''} ${server.original_server_name || ''}`));
                    const incomingSnDub = incomingType === 'song-ngu' && /thuyết minh|thuyet minh|lồng tiếng|long tieng/i.test(`${server.server_name || ''} ${server.original_server_name || ''}`);
                    const matchedExisting = currentMovie.episodes.find(existing => {
                        if (!existing || !existing.server_data || existing.server_data.length === 0) return false;
                        if (getServerTypeTag(existing, currentMovie) !== incomingType) return false;
                        const existFirstLink = existing.server_data[0]?.link_m3u8 || existing.server_data[0]?.link_embed || '';
                        if (firstLink && existFirstLink && firstLink === existFirstLink) return true;
                        if (incomingIsVsmov && /streamvsmov\.com\//i.test(existFirstLink)) {
                            const exIs4k = Boolean(existing.is_4k || /\b4k\b|2160p/i.test(`${existing.server_name || ''} ${existing.original_server_name || ''}`));
                            if (exIs4k === incomingIs4k) return true;
                        }
                        if (incomingType === 'song-ngu') {
                            const exSnDub = /thuyết minh|thuyet minh|lồng tiếng|long tieng/i.test(`${existing.server_name || ''} ${existing.original_server_name || ''}`);
                            if (exSnDub === incomingSnDub) return true;
                        }
                        return false;
                    });
                    if (matchedExisting) {
                        // Đồng bộ phụ đề VTT, cờ nguồn & prefer_embed mới nhất từ /api/movie-merged vào server SSR hiện có
                        if (server.prefer_embed === true) {
                            matchedExisting.prefer_embed = true;
                            const incBySlug = new Map();
                            server.server_data.forEach(ep => {
                                if (ep && ep.slug) incBySlug.set(String(ep.slug).replace(/^tap-/, ''), ep);
                            });
                            matchedExisting.server_data.forEach((ep, idx) => {
                                const inc = (ep && ep.slug && incBySlug.get(String(ep.slug).replace(/^tap-/, ''))) || server.server_data[idx];
                                if (ep) {
                                    if (inc && inc.link_embed) ep.link_embed = inc.link_embed;
                                    if (ep.link_embed) {
                                        ep.prefer_embed = true;
                                        ep.link_m3u8 = '';
                                    }
                                }
                            });
                        }
                        if (server.is_sofaflix) {
                            matchedExisting.is_sofaflix = true;
                            matchedExisting.source_tag = server.source_tag || matchedExisting.source_tag || 'SofaFlix';
                        }
                        const sfLabel = stripThirdPartySiteTag(server.original_server_name || server.server_name || '');
                        if (/\((?:ViCDN|VP|VIP Fast|NguonC)\)|\b4K\b/i.test(sfLabel)) {
                            matchedExisting.original_server_name = sfLabel;
                            matchedExisting.server_name = sfLabel;
                        }
                        if (server.subtitle_status) matchedExisting.subtitle_status = server.subtitle_status;
                        if (typeof server.has_vietsub === 'boolean') matchedExisting.has_vietsub = server.has_vietsub;
                        if (typeof server.has_hardsub === 'boolean') matchedExisting.has_hardsub = server.has_hardsub;
                        const srcBySlug = new Map();
                        server.server_data.forEach(ep => {
                            if (ep && ep.slug) srcBySlug.set(String(ep.slug).replace(/^tap-/, ''), ep);
                        });
                        matchedExisting.server_data.forEach((ep, idx) => {
                            const incoming = (ep && ep.slug && srcBySlug.get(String(ep.slug).replace(/^tap-/, ''))) || server.server_data[idx];
                            if (!ep || !incoming) return;
                            if (incoming.episode_id && !ep.episode_id) {
                                ep.episode_id = incoming.episode_id;
                            }
                            if (Array.isArray(incoming.subtitles) && incoming.subtitles.length > 0 && (!Array.isArray(ep.subtitles) || ep.subtitles.length === 0)) {
                                ep.subtitles = incoming.subtitles;
                                if (currentEpisode === ep || (currentEpisode && currentEpisode.slug === ep.slug)) {
                                    hydratedExistingSubs = true;
                                }
                            }
                            if (typeof incoming.has_hardsub === 'boolean') ep.has_hardsub = incoming.has_hardsub;
                            if (typeof incoming.has_vietsub === 'boolean') ep.has_vietsub = incoming.has_vietsub;
                            if (incoming.subtitle_status) ep.subtitle_status = incoming.subtitle_status;
                            if (incoming.link_m3u8 && incoming.link_m3u8 !== ep.link_m3u8 && incoming.link_m3u8.includes('token=')) {
                                ep.link_m3u8 = incoming.link_m3u8;
                            }
                        });
                        return;
                    }

                    const svrNum = currentMovie.episodes.length + 1;
                    const origName = stripThirdPartySiteTag(server.original_server_name || server.server_name || '');
                    const isSfNew = Boolean(server.is_sofaflix || server.source_tag === 'SofaFlix' || /sofaflix/i.test(`${server.original_server_name || ''} ${server.server_name || ''}`));
                    currentMovie.episodes.push({
                        ...server,
                        original_server_name: origName,
                        server_name: (isBilingualServer(server) || isSfNew) ? origName : `Nguồn ${svrNum}`
                    });
                    added++;
                }
            });
        }
        if (hydratedExistingSubs && _playbackStarted && currentEpisode && typeof window._aphimRefreshSubtitles === 'function') {
            window._aphimRefreshSubtitles(currentEpisode);
        }

        if (added > 0) {
            console.log(`✅ Đã thêm ${added} máy chủ mới (Tổng: ${currentMovie.episodes.length} nguồn)`);

            // (3) Sau khi GỘP + LỌC xong mới đánh lại số → Nguồn 1, 2, 3... liên tục, không nhảy bậc
            normalizeServerNames(currentMovie.episodes);

            const epKey = (prevEpisode && (prevEpisode.slug || prevEpisode.name)) || episodeSlug;

            // ── (1)+(2) Xếp hạng lại server NÊN PHÁT sau khi đã có đủ nguồn ──
            let wantedIndex;
            const prevStillInListIdx = prevServerObj ? currentMovie.episodes.indexOf(prevServerObj) : -1;
            const variantIntent = Boolean(requestedVariant && requestedVariant !== 'vietsub');
            const prevActiveUrl = _normalizeWatchStreamUrl(
                window._activeHlsStreamUrl || prevEpisode?.link_m3u8 || prevEpisode?.link_embed
            );
            const prevCdnFamily = getStreamCdnFamily(prevActiveUrl);
            const isPlayerCurrentlyBuffering = Boolean(
                player && typeof player.readyState === 'number' && !player.paused && player.readyState < 3
            );

            // 🚀 Silent Hot-Upgrade: chỉ nâng cấp âm thầm từ KKPhim sang Tier 0/1 (R2 VIP / ViCDN) khi nguồn đích cũng là Hardsub sẵn (KHÔNG đẩy sang VSMov soft-sub VTT)
            let hotUpgradeIdx = -1;
            if (!_userPickedServer && !variantIntent && prevCdnFamily === 'kkphim' && (!window._aphimFirstFrameRendered || isPlayerCurrentlyBuffering || !_playbackStarted)) {
                const rankedIdx = pickBestServerIndex(currentMovie.episodes, requestedVariant, currentMovie, epKey);
                if (rankedIdx >= 0 && rankedIdx < currentMovie.episodes.length && rankedIdx !== prevStillInListIdx) {
                    const rankedTier = getServerSpeedTier(currentMovie.episodes[rankedIdx], epKey);
                    if (rankedTier <= 1 && isHardsubVietsubServer(currentMovie.episodes[rankedIdx], currentMovie, epKey)) {
                        hotUpgradeIdx = rankedIdx;
                    }
                }
            }

            if (_userPickedServer && prevStillInListIdx !== -1) {
                // Người dùng ĐÃ tự bấm đổi máy chủ → giữ đúng server đó, chỉ sửa index bị lệch sau unshift
                wantedIndex = prevStillInListIdx;
            } else if (hotUpgradeIdx !== -1) {
                wantedIndex = hotUpgradeIdx;
            } else if (_playbackStarted && prevStillInListIdx !== -1 && prevQuality > 1 && !variantIntent) {
                // Đang phát ổn định trên máy chủ hợp lệ (từ ?server=X, localStorage hoặc mặc định) → giữ đúng server đang phát
                wantedIndex = prevStillInListIdx;
            } else {
                // 🌟 Chưa phát (hoặc nguồn cũ lỗi / URL yêu cầu biến thể đặc biệt như song-ngu):
                const songNguIdx = currentMovie.episodes.findIndex(s => getServerTypeTag(s, currentMovie) === 'song-ngu');
                if (songNguIdx !== -1 && requestedVariant === 'song-ngu') {
                    wantedIndex = songNguIdx;
                } else {
                    wantedIndex = resolveServerIndex(currentMovie.episodes, requestedServerParam, requestedVariant, currentMovie, epKey);
                }
            }
            if (wantedIndex < 0 || wantedIndex >= currentMovie.episodes.length) wantedIndex = 0;

            const wantedServer = currentMovie.episodes[wantedIndex];
            const wantedEpisode = pickEpisodeForServer(wantedServer, prevEpisode, epKey);

            const prevStreamUrl = _normalizeWatchStreamUrl(prevEpisode?.link_m3u8 || prevEpisode?.link_embed);
            const wantedStreamUrl = _normalizeWatchStreamUrl(wantedEpisode?.link_m3u8 || wantedEpisode?.link_embed);
            const isIdenticalStreamUrl = Boolean(prevStreamUrl && wantedStreamUrl && prevStreamUrl === wantedStreamUrl);

            const intentNotServed = variantIntent && !_userPickedServer && wantedServer !== prevServerObj && !isIdenticalStreamUrl;
            const streamChanged = Boolean(wantedEpisode) && !isIdenticalStreamUrl && (wantedServer !== prevServerObj || wantedEpisode !== prevEpisode);
            const isHotUpgradeSwitch = hotUpgradeIdx !== -1 && streamChanged;
            // Khi người dùng chưa bấm chọn server (!_userPickedServer), nếu luồng phát thực sự khác mới rebind (tránh fetch m3u8 2 lần cùng 1 URL)
            const mustRebind = streamChanged && (!_playbackStarted || prevQuality <= 1 || intentNotServed || isHotUpgradeSwitch);

            let nextIndex = wantedIndex;
            if (!mustRebind && !isIdenticalStreamUrl && prevStillInListIdx !== -1) {
                // Không rebind luồng → GIỮ NGUYÊN index thật của máy chủ đang phát (tránh ghi đè lệch UI & lệch failover)
                nextIndex = prevStillInListIdx;
            }
            if (nextIndex < 0 || nextIndex >= currentMovie.episodes.length) nextIndex = 0;

            const nextServer = currentMovie.episodes[nextIndex];

            currentServerIndex = nextIndex;
            window.currentServerIndex = nextIndex;
            window.requestedServerIndex = nextIndex;

            if (mustRebind && wantedEpisode) {
                currentEpisode = wantedEpisode;
                console.log(`🔄 [Watch] Merge xong → nạp lại player sang "${nextServer.server_name}" (chất lượng nguồn cũ ${prevQuality}/4, hotUpgrade=${isHotUpgradeSwitch}, chủ đích: ${requestedVariant || 'không'})`);
                if (_playbackStarted) {
                    if (isHotUpgradeSwitch && player && typeof player.currentTime === 'number' && player.currentTime > 1) {
                        window._aphimSeamlessResumeSec = player.currentTime;
                    }
                    _isInitializingPlayer = false;
                    initializePlayer(currentEpisode);
                    if (isHotUpgradeSwitch) {
                        showSubtleSwitchToast('Đã chuyển sang máy chủ tốc độ cao');
                    }
                } else {
                    renderPlayerPlaceholder(currentEpisode);
                }
            } else if (wantedEpisode && isIdenticalStreamUrl) {
                // Stream URL unchanged (e.g. Song Ngữ server object merged richer subtitles) -> refresh subtitles in-place without destroying HLS
                currentEpisode = wantedEpisode;
                if (_playbackStarted && typeof window._aphimRefreshSubtitles === 'function') {
                    window._aphimRefreshSubtitles(currentEpisode);
                }
            }

            // Cập nhật highlight + số thứ tự Nguồn + danh sách tập của server mới
            renderServerList(currentMovie.episodes);
            renderEpisodeList(currentMovie.episodes);
            if (typeof window._aphimUpdateAudioMenu === 'function') {
                window._aphimUpdateAudioMenu();
            }
            try { window.dispatchEvent(new Event('aphim:serversUpdated')); } catch (_) {}
        }
    } catch (err) {
        console.warn('⚠️ Nguồn phụ thất bại:', err.message);
        if (isPrimary) showError('Đã xảy ra lỗi khi tải phim');
    } finally {
        window.__aphimSecondaryMergeInflight.delete(inflightKey);
    }
    })();

    window.__aphimSecondaryMergeInflight.set(inflightKey, work);
    return work;
}


// ─── SEO: VideoObject JSON-LD Schema ────────────────────────────────────────
// Giúp Google index video trên trang watch — fix lỗi "videos from being indexed"
function injectVideoSchema(movie, episode) {
    try {
        // Không chèn trùng VideoObject nếu SSR hoặc schema JSON-LD hiện có đã chứa VideoObject
        const ssrSchema = document.getElementById('aphim-ssr-schema');
        if (ssrSchema && (ssrSchema.textContent || '').includes('"VideoObject"')) {
            const old = document.getElementById('video-schema-ld');
            if (old) old.remove();
            return;
        }
        const existingSchemas = document.querySelectorAll('script[type="application/ld+json"]');
        for (const el of existingSchemas) {
            if (el.id !== 'video-schema-ld' && (el.textContent || '').includes('"VideoObject"')) {
                const old = document.getElementById('video-schema-ld');
                if (old) old.remove();
                return;
            }
        }

        // Xóa schema cũ nếu có (khi đổi tập)
        const old = document.getElementById('video-schema-ld');
        if (old) old.remove();

        const slug = movie.slug;
        const rawType = String(movie.type || '').trim().toLowerCase();
        const epTotal = String(movie.episode_total || '').trim().toLowerCase();
        const epCurrent = String(movie.episode_current || '').trim().toLowerCase();
        const catList = Array.isArray(movie.category)
            ? movie.category.map(c => (typeof c === 'string' ? c : (c.name || c.slug || '')).toLowerCase())
            : [];
        const parsedTotal = parseInt(epTotal.replace(/[^0-9]/g, ''), 10);
        const isMultiTotal = !isNaN(parsedTotal) && parsedTotal > 1;
        const hasSeriesCategory = catList.some(c => c.includes('phim bộ') || c.includes('phim-bo') || c.includes('tv series') || c.includes('tv-series'));
        const isExplicitSeriesType = rawType === 'series' || rawType === 'tvshows';
        const isOngoingSeriesEpisode = /tập\s*\d+/i.test(epCurrent) && !epCurrent.includes('full') && !epCurrent.includes('trọn bộ') && !epCurrent.includes('hoàn tất');

        const isDefinitelySeries = isExplicitSeriesType || isMultiTotal || isOngoingSeriesEpisode || hasSeriesCategory;
        const isSingle = !isDefinitelySeries && Boolean(
            rawType === 'single' ||
            rawType === 'movie' ||
            movie.chieu_rap === true ||
            movie.is_cinema === true ||
            epTotal === '1' ||
            epTotal === '01' ||
            epCurrent.includes('full') ||
            epCurrent.includes('chiếu rạp') ||
            catList.some(c => c.includes('chiếu rạp') || c.includes('phim lẻ'))
        );

        const pageUrl = isSingle
            ? 'https://aphim.store/xem-phim/' + encodeURIComponent(slug) + '/full'
            : 'https://aphim.store/xem-phim/' + encodeURIComponent(slug) + '/tap-' + encodeURIComponent(episode && episode.slug ? episode.slug.replace(/^tap-/, '') : '1');
        const canonicalUrl = pageUrl;

        let rawThumb = movie.thumb_url || movie.poster_url || '';
        let absoluteThumb = 'https://aphim.store/android-chrome-512x512.png';
        if (rawThumb) {
            if (rawThumb.startsWith('http')) {
                absoluteThumb = rawThumb;
            } else {
                absoluteThumb = 'https://phimimg.com/' + rawThumb.replace(/^\//, '');
            }
        }

        let rawPoster = movie.poster_url || movie.thumb_url || '';
        let absolutePoster = '';
        if (rawPoster) {
            absolutePoster = rawPoster.startsWith('http') ? rawPoster : ('https://phimimg.com/' + rawPoster.replace(/^\//, ''));
        }

        const thumbsList = [absoluteThumb, absolutePoster].filter(Boolean);

        const videoUrl = (episode && (episode.link_m3u8 || episode.link_embed)) || pageUrl;
        const epName = episode ? episode.name : '';
        const fullName = epName ? (movie.name + ' - ' + epName) : movie.name;
        const description = (movie.content || movie.description || movie.name)
            .replace(/<[^>]+>/g, '') // strip HTML tags
            .substring(0, 300);

        // uploadDate: dùng năm phát hành, format ISO (có timezone)
        const uploadDate = (movie.year ? movie.year + '-01-01T00:00:00+07:00' : new Date().getFullYear() + '-01-01T00:00:00+07:00');

        const schema = {
            '@context': 'https://schema.org',
            '@type': 'VideoObject',
            'name': fullName,
            'description': description,
            'thumbnailUrl': thumbsList,
            'uploadDate': uploadDate,
            'contentUrl': pageUrl,
            'embedUrl': pageUrl,
            'url': pageUrl,
            'inLanguage': 'vi',
            'publisher': {
                '@type': 'Organization',
                'name': 'APhim',
                'url': 'https://aphim.store',
                'logo': {
                    '@type': 'ImageObject',
                    'url': 'https://aphim.store/android-chrome-512x512.png'
                }
            }
        };

        // Thêm duration nếu có (format PT1H30M)
        if (movie.time) {
            const timeStr = movie.time.replace(/phút/gi, '').trim();
            const mins = parseInt(timeStr);
            if (!isNaN(mins) && mins > 0) schema.duration = 'PT' + mins + 'M';
        }

        const script = document.createElement('script');
        script.id = 'video-schema-ld';
        script.type = 'application/ld+json';
        script.textContent = JSON.stringify(schema);
        document.head.appendChild(script);
    } catch (e) {
        console.warn('[SEO] VideoObject schema inject failed:', e);
    }
}

// Render movie info
function renderMovieInfo(movie, episode) {
    // 🚀 INJECT DYNAMIC SEO - Overrides meta & title immediately
    if (typeof SEO !== 'undefined') {
        SEO.updateMovieSEO(movie, episode);
    } else {
        const currentTitleTrimmed = (document.title || '').trim();
        const hasCleanSsrTitle = Boolean(
            document.getElementById('aphim-ssr-schema') &&
            currentTitleTrimmed &&
            currentTitleTrimmed.length <= 65 &&
            currentTitleTrimmed.endsWith('- APhim') &&
            (!movie.name || currentTitleTrimmed.includes(movie.name))
        );
        if (!hasCleanSsrTitle) {
            const rawEpName = String(episode?.name || '').trim();
            const isFullEp = /^full\b/i.test(rawEpName) || /^full$/i.test(String(episode?.slug || '').trim());
            const epName = (!isFullEp && rawEpName) ? (rawEpName.toLowerCase().includes('tập') ? rawEpName : `Tập ${rawEpName}`) : '';
            const rawType = String(movie.type || '').trim().toLowerCase();
            const isSingleFallback = isFullEp || rawType === 'single' || rawType === 'movie';
            document.title = buildConciseWatchTitle(movie.name, epName, isSingleFallback);
        }
    }

    const titleElement = document.querySelector('h1');
    if (titleElement) {
        const isSrOnlyHeading = titleElement.classList.contains('sr-only') || titleElement.id === 'watchPageHeading';
        if (!isSrOnlyHeading) {
            titleElement.style.background = 'linear-gradient(135deg, #FFF6CC 0%, #FCD576 40%, #E6A817 75%, #C48600 100%)';
            titleElement.style.webkitBackgroundClip = 'text';
            titleElement.style.webkitTextFillColor = 'transparent';
            titleElement.style.backgroundClip = 'text';
            titleElement.style.filter = 'drop-shadow(0 2px 8px rgba(230,168,23,0.35))';
        }
        const existingH1 = (titleElement.textContent || '').replace(/\s+/g, ' ').trim();
        const hasDescriptiveH1 = existingH1 && movie.name && existingH1.toLowerCase().includes(String(movie.name).trim().toLowerCase());
        if (!hasDescriptiveH1) {
            const rawEp = String(episode?.name || '').trim();
            const epText = rawEp ? (/^(full|tập)/i.test(rawEp) ? rawEp : `Tập ${rawEp}`) : '';
            titleElement.textContent = epText ? `${movie.name} - ${epText}` : movie.name;
        }
    }

    // ✅ Update breadcrumb in watch.html
    const breadcrumb = document.getElementById('breadcrumb-movie-name');
    if (breadcrumb) {
        breadcrumb.textContent = movie.name;
        if (movie.slug && breadcrumb.tagName === 'A') {
            breadcrumb.href = '/phim/' + movie.slug;
        }

        const epNameEl = document.getElementById('watchBreadcrumbEpName');
        if (epNameEl && episode && episode.name) {
            let epStr = episode.name.trim();
            if (!isNaN(epStr)) epStr = `Tập ${epStr}`;
            if (!epStr.toLowerCase().startsWith('tập') && !epStr.toLowerCase().includes('full')) epStr = `Tập ${epStr}`;
            epNameEl.textContent = ` - ${epStr}`;
            epNameEl.style.display = 'inline';
        } else if (epNameEl) {
            epNameEl.textContent = '';
            epNameEl.style.display = 'none';
        }

        let categoryName = '';
        let categoryLink = '';

        // Xử lý breadcrumb thông minh: nhớ trang trước đó (referrer) hoặc lấy từ sessionStorage do movie-detail.html truyền sang
        const savedName = sessionStorage.getItem('breadcrumbName');
        const savedLink = sessionStorage.getItem('breadcrumbLink');

        const referrer = document.referrer;
        let refMatched = false;

        if (savedName && savedLink) {
            categoryName = savedName;
            categoryLink = savedLink;
            refMatched = true;
        } else {
            try {
                if (referrer && referrer.includes(window.location.host)) {
                    const refUrl = new URL(referrer);

                    if (referrer.includes('phim-theo-quoc-gia.html')) {
                        categoryName = (movie.country && movie.country.length > 0) ? movie.country[0].name : 'Quốc Gia';
                        categoryLink = referrer;
                        refMatched = true;
                    } else if (referrer.includes('phim-theo-the-loai.html')) {
                        categoryName = (movie.category && movie.category.length > 0) ? movie.category[0].name : 'Thể Loại';
                        categoryLink = referrer;
                        refMatched = true;
                    } else if (referrer.includes('search.html')) {
                        categoryName = 'Tìm Kiếm';
                        categoryLink = referrer;
                        refMatched = true;
                    } else if (referrer.includes('danh-sach.html')) {
                        const listParam = refUrl.searchParams.get('list');
                        const listMap = {
                            'phim-moi': 'Phim Mới',
                            'phim-bo': 'Phim Bộ',
                            'phim-le': 'Phim Lẻ',
                            'tv-shows': 'TV Shows',
                            'hoat-hinh': 'Hoạt Hình',
                            'phim-vietsub': 'Phim Vietsub',
                            'phim-thuyet-minh': 'Thuyết Minh',
                            'phim-long-tien': 'Lồng Tiếng',
                            'phim-bo-dang-chieu': 'Đang Chiếu',
                            'phim-bo-hoan-thanh': 'Đã Hoàn Thành',
                            'phim-sap-chieu': 'Sắp Chiếu'
                        };
                        if (listParam && listMap[listParam]) {
                            categoryName = listMap[listParam];
                            categoryLink = referrer;
                            refMatched = true;
                        }
                    }
                }
            } catch (e) {
                console.warn('Could not parse referrer URL for breadcrumb', e);
            }
        }

        // Fallback nếu không có referrer (vào thẳng link)
        if (!refMatched) {
            if (movie.type === 'series') {
                categoryName = 'Phim Bộ';
                categoryLink = '/danh-sach?list=phim-bo';
            } else if (movie.type === 'single') {
                categoryName = 'Phim Lẻ';
                categoryLink = '/danh-sach?list=phim-le';
            } else if (movie.type === 'hoathinh') {
                categoryName = 'Hoạt Hình';
                categoryLink = '/danh-sach?list=hoat-hinh';
            } else if (movie.type === 'tvshows') {
                categoryName = 'TV Shows';
                categoryLink = '/danh-sach?list=tv-shows';
            }
        }

        const catElement = document.getElementById('breadcrumb-category');
        if (catElement && categoryName) {
            catElement.textContent = categoryName;
            if (categoryLink) catElement.href = categoryLink;
        } else if (categoryName) {
            const separator = document.createElement('span');
            separator.innerHTML = `<svg style="width: 12px !important; height: 12px !important; min-width: 12px !important; min-height: 12px !important; display: inline-block !important;" class="text-gray-300 mx-0.5 flex-shrink-0" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"/></svg>`;

            const categoryElement = document.createElement('a');
            categoryElement.id = 'breadcrumb-category';
            categoryElement.className = 'hover:text-[#fcd576] transition-colors flex-shrink-0 text-white font-bold whitespace-nowrap';
            categoryElement.href = categoryLink;
            categoryElement.textContent = categoryName;

            breadcrumb.parentNode.insertBefore(categoryElement, breadcrumb);
            breadcrumb.parentNode.insertBefore(separator, breadcrumb);
        }
    }

    // Populate new Netflix-style inline meta badges under player
    const metaYearBadge = document.getElementById('meta-year-badge');
    if (metaYearBadge) metaYearBadge.textContent = movie.year;

    const metaRatingVal = document.getElementById('meta-rating-val');
    if (metaRatingVal) {
        if (typeof ratingService !== 'undefined' && typeof ratingService.getAverageRating === 'function') {
            metaRatingVal.textContent = ratingService.getAverageRating(movie.slug);
        } else {
            document.addEventListener('DOMContentLoaded', () => {
                if (typeof ratingService !== 'undefined' && typeof ratingService.getAverageRating === 'function') {
                    metaRatingVal.textContent = ratingService.getAverageRating(movie.slug);
                }
            }, { once: true });
        }
    }

    const metaGenre = document.getElementById('meta-genre');
    if (metaGenre && movie.category) {
        metaGenre.textContent = movie.category.map(c => c.name).join(', ');
    }

    const metaDuration = document.getElementById('meta-duration');
    if (metaDuration) metaDuration.textContent = movie.time || '-- phút';

    // 🌟 Render Sidebar Premium Movie Card Details (host-aware w=360 + SSR reuse guard)
    const sidebarPoster = document.getElementById('sidebar-poster');
    if (sidebarPoster) {
        const rawPoster = movie.poster_url || movie.thumb_url || '';
        const directPosterUrl = _aphimWatchRawOrigin(rawPoster);
        const posterUrl = _aphimWatchThumbUrl(rawPoster, 360, 82) || directPosterUrl;
        const thumbFallbackUrl = movie.thumb_url ? (_aphimWatchThumbUrl(movie.thumb_url, 360, 82) || _aphimWatchRawOrigin(movie.thumb_url)) : '';
        sidebarPoster.dataset.src = posterUrl;
        sidebarPoster.dataset.fallback = directPosterUrl;
        sidebarPoster.dataset.tmdbSlug = movie.slug;
        sidebarPoster.dataset.tmdbId = movie.tmdb?.id || '';
        sidebarPoster.dataset.tmdbName = (movie.name || '').replace(/"/g, '&quot;');
        sidebarPoster.dataset.tmdbYear = movie.year || '';
        sidebarPoster.dataset.tmdbType = 'poster';
        sidebarPoster.onerror = function () {
            if (directPosterUrl && this.src !== directPosterUrl && !this.dataset.tried) {
                this.dataset.tried = '1';
                this.src = directPosterUrl;
                return;
            }
            if (thumbFallbackUrl && thumbFallbackUrl !== this.src && !this.dataset.thumbFallbackTried) {
                this.dataset.thumbFallbackTried = '1';
                this.src = thumbFallbackUrl;
                return;
            }
            this.onerror = null;
            if (window.autoHealMovieImage) {
                window.autoHealMovieImage(this, movie.slug, movie.name || movie.title);
            }
        };
        const currentSrc = sidebarPoster.getAttribute('src') || '';
        const currentDirect = _aphimWatchRawOrigin(currentSrc);
        const alreadyLoadedSamePoster = (currentSrc === posterUrl || (directPosterUrl && currentDirect === directPosterUrl)) && sidebarPoster.complete && sidebarPoster.naturalWidth > 0;
        if (!alreadyLoadedSamePoster) {
            sidebarPoster.src = posterUrl || "data:image/svg+xml;charset=UTF-8,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22400%22 height=%22600%22%3E%3Crect fill=%22%23111%22 width=%22400%22 height=%22600%22/%3E%3Ctext fill=%22%23555%22 x=%2250%25%22 y=%2250%25%22 text-anchor=%22middle%22 alignment-baseline=%22middle%22 font-family=%22sans-serif%22 font-size=%2220%22%3ENo Image%3C/text%3E%3C/svg%3E";
        }
    }

    const sidebarName = document.getElementById('sidebar-movie-name');
    if (sidebarName) {
        sidebarName.textContent = movie.name;
        if (document.documentElement.classList.contains('light-mode')) {
            sidebarName.style.background = 'linear-gradient(135deg, #78350f 0%, #b45309 35%, #d97706 70%, #92400e 100%)';
        } else {
            sidebarName.style.background = 'linear-gradient(135deg, #FFF6CC 0%, #FCD576 40%, #E6A817 75%, #C48600 100%)';
        }
        sidebarName.style.webkitBackgroundClip = 'text';
        sidebarName.style.webkitTextFillColor = 'transparent';
        sidebarName.style.backgroundClip = 'text';
    }

    const sidebarOrigin = document.getElementById('sidebar-movie-origin');
    if (sidebarOrigin) {
        if (movie.origin_name && movie.origin_name.trim() !== '' && movie.origin_name.trim().toLowerCase() !== (movie.name || '').trim().toLowerCase()) {
            sidebarOrigin.textContent = movie.origin_name;
            sidebarOrigin.style.display = 'block';
        } else {
            sidebarOrigin.textContent = '';
            sidebarOrigin.style.display = 'none';
        }
    }

    // 🌟 Populate New Sidebar Summary Card Elements Dynamically (thu gọn 1 nửa còn 4 dòng Mobile / 5 dòng Desktop + "...")
    const sidebarDescription = document.getElementById('sidebar-description-text');
    if (sidebarDescription) {
        let rawContent = movie.content || movie.description || 'Nội dung phim đang được cập nhật...';
        // Clean HTML tags & chuẩn hóa dấu gạch dài (—/–) thành dấu gạch ngắn (-)
        let cleanContent = rawContent
            .replace(/<[^>]*>/g, '')
            .replace(/&mdash;|&ndash;|&#8212;|&#8211;/gi, '-')
            .replace(/[\u2013\u2014\u2015]/g, '-')
            .replace(/\s{2,}/g, ' ')
            .trim();
        sidebarDescription.textContent = cleanContent || 'Nội dung phim đang được cập nhật...';

        const clampLines = (window.innerWidth >= 1024) ? 5 : 4;
        sidebarDescription.style.display = '-webkit-box';
        sidebarDescription.style.webkitBoxOrient = 'vertical';
        sidebarDescription.style.overflow = 'hidden';
        sidebarDescription.style.textOverflow = 'ellipsis';
        sidebarDescription.style.webkitLineClamp = String(clampLines);
    }

    const sidebarGenresRow = document.getElementById('sidebar-genres-row');
    if (sidebarGenresRow) {
        if (movie.category && (Array.isArray(movie.category) ? movie.category.length > 0 : Object.keys(movie.category).length > 0)) {
            let rawCats = [];
            if (Array.isArray(movie.category)) {
                rawCats = movie.category;
            } else if (movie.category && typeof movie.category === 'object') {
                rawCats = Object.values(movie.category).flatMap(g => g.list || g);
            }

            const validCats = rawCats.map((cat) => {
                const name = typeof cat === 'string' ? cat : (cat?.name || '');
                const slug = typeof cat === 'string'
                    ? cat.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
                    : (cat?.slug || '');
                return { name, slug };
            }).filter(c => c.name && c.name !== 'undefined');

            if (validCats.length > 0) {
                sidebarGenresRow.innerHTML = validCats.map((cat) => {
                    return `<a href="/categories?category=${cat.slug}" class="ap-watch-genre-tag">
                        ${cat.name}
                    </a>`;
                }).join('');
            } else {
                sidebarGenresRow.innerHTML = `<span class="ap-watch-genre-tag">Tổng hợp</span>`;
            }
        } else {
            sidebarGenresRow.innerHTML = `<span class="ap-watch-genre-tag">Tổng hợp</span>`;
        }
    }

    // 🚫 Removed FHD quality badge as per design request
    const sidebarQualityBadge = document.getElementById('sidebar-quality-badge');
    if (sidebarQualityBadge) sidebarQualityBadge.style.display = 'none';

    const sidebarYearBadge = document.getElementById('sidebar-year-badge');
    if (sidebarYearBadge) sidebarYearBadge.textContent = movie.year || '2026';

    const sidebarLangBadge = document.getElementById('sidebar-lang-badge');
    const sidebarLangText = document.getElementById('sidebar-lang-text');
    if (sidebarLangText) {
        let rawLang = (movie.lang || '').toLowerCase();
        let displayLang = 'Vietsub';
        let bg = 'linear-gradient(135deg, #fbbf24 0%, #f59e0b 100%)';
        let color = '#18181b';

        if (rawLang.includes('song ngữ') || rawLang.includes('bilingual')) {
            displayLang = 'Song Ngữ';
            bg = 'linear-gradient(135deg, #a855f7 0%, #7c3aed 100%)';
            color = '#ffffff';
        } else if (rawLang.includes('thuyết minh') && rawLang.includes('vietsub')) {
            displayLang = 'Vietsub + TM';
            bg = 'linear-gradient(135deg, #fbbf24 0%, #f59e0b 100%)';
            color = '#18181b';
        } else if (rawLang.includes('thuyết minh')) {
            displayLang = 'Thuyết Minh';
            bg = 'linear-gradient(135deg, #10b981 0%, #059669 100%)';
            color = '#ffffff';
        } else if (rawLang.includes('lồng tiếng')) {
            displayLang = 'Lồng Tiếng';
            bg = 'linear-gradient(135deg, #0ea5e9 0%, #0284c7 100%)';
            color = '#ffffff';
        } else {
            displayLang = 'Vietsub';
            bg = 'linear-gradient(135deg, #fbbf24 0%, #f59e0b 100%)';
            color = '#18181b';
        }
        sidebarLangText.textContent = displayLang;
        if (sidebarLangBadge) {
            sidebarLangBadge.style.background = bg;
            sidebarLangBadge.style.color = color;
        }
    }

    // 🌟 Poster Badges: Song Ngữ top-right (purple) & Bottom glued pills
    const sidebarPosterBadge = document.getElementById('sidebar-poster-badge');
    if (sidebarPosterBadge) {
        const catList = Array.isArray(movie.category) ? movie.category : [];
        const isBilingual = catList.some(c => (typeof c === 'string' ? c : (c.name || c.slug || '')).toLowerCase().includes('song ngữ')) ||
            (movie.lang || '').toLowerCase().includes('song ngữ') ||
            (movie.name || '').toLowerCase().includes('song ngữ') ||
            (Array.isArray(movie.episodes) && movie.episodes.some(e => (e.server_name || '').toLowerCase().includes('song ngữ')));
        
        if (isBilingual) {
            sidebarPosterBadge.style.display = 'inline-flex';
            sidebarPosterBadge.style.background = 'linear-gradient(135deg, #a855f7 0%, #7c3aed 100%)';
            sidebarPosterBadge.style.color = '#ffffff';
            sidebarPosterBadge.style.whiteSpace = 'nowrap';
            sidebarPosterBadge.style.lineHeight = '1.1';
            sidebarPosterBadge.style.fontSize = '9px';
            sidebarPosterBadge.style.padding = '2px 5.5px';
            sidebarPosterBadge.style.borderRadius = '4px';
            sidebarPosterBadge.textContent = 'Song Ngữ';
        } else {
            sidebarPosterBadge.style.display = 'none';
        }
    }

    const sidebarPosterBottomPills = document.getElementById('sidebar-poster-bottom-pills');
    if (sidebarPosterBottomPills) {
        const epCur = String(movie.episode_current || '').trim();
        const epNumMatch = epCur.match(/(\d+)/);
        const epNum = epNumMatch ? epNumMatch[1] : '';
        const rawLang = (movie.lang || '').toLowerCase();
        
        let bottomHtml = '';
        if (rawLang.includes('song ngữ') || (rawLang.includes('thuyết minh') && rawLang.includes('vietsub'))) {
            const subText = epNum ? `PĐ. ${epNum}` : 'PĐ';
            const tmText = epNum ? `TM. ${epNum}` : 'TM';
            bottomHtml = `<span class="badge-seg-sub">${subText}</span><span class="badge-seg-tm">${tmText}</span>`;
        } else if (rawLang.includes('thuyết minh')) {
            const tmText = epNum ? `TM. ${epNum}` : 'TM';
            bottomHtml = `<span class="badge-seg-tm">${tmText}</span>`;
        } else if (rawLang.includes('lồng tiếng')) {
            const ltText = epNum ? `LT. ${epNum}` : 'LT';
            bottomHtml = `<span class="badge-seg-lt">${ltText}</span>`;
        } else {
            const subText = epNum ? `PĐ. ${epNum}` : 'PĐ';
            bottomHtml = `<span class="badge-seg-sub">${subText}</span>`;
        }
        sidebarPosterBottomPills.innerHTML = bottomHtml;
    }

    const sidebarEpBadge = document.getElementById('sidebar-ep-badge');
    if (sidebarEpBadge) {
        const catList = Array.isArray(movie.category) ? movie.category : [];
        const isSingleOrCinema = movie.type === 'single' ||
            movie.chieu_rap === true ||
            movie.is_cinema === true ||
            catList.some(c => {
                const n = (typeof c === 'string' ? c : (c.name || c.slug || '')).toLowerCase();
                return n.includes('chiếu rạp') || n.includes('chieu-rap') || n.includes('phim lẻ') || n.includes('phim-le');
            }) ||
            String(movie.episode_total || '').trim() === '1' ||
            String(movie.episode_current || '').toLowerCase().includes('full') ||
            String(movie.episode_current || '').toLowerCase().includes('chiếu rạp');

        let epStr = 'Full';
        if (isSingleOrCinema) {
            epStr = 'Full';
        } else if (movie.episode_total && !isNaN(movie.episode_total) && Number(movie.episode_total) > 1) {
            epStr = `${movie.episode_total} Tập`;
        } else if (movie.episode_current) {
            epStr = movie.episode_current;
            if (!isNaN(epStr)) epStr = `${epStr} Tập`;
        }
        sidebarEpBadge.textContent = epStr;
    }

    const sidebarAiredStatusText = document.getElementById('sidebar-aired-status-text');
    if (sidebarAiredStatusText) {
        sidebarAiredStatusText.textContent = movie.status === 'completed'
            ? 'Đã chiếu: Full tập'
            : (movie.episode_current ? `Đang chiếu: ${movie.episode_current}` : 'Đang chiếu');
    }

    const sidebarImdbScore = document.getElementById('sidebar-imdb-score');
    if (sidebarImdbScore) {
        sidebarImdbScore.textContent = (movie.imdb && movie.imdb.vote_average) ? movie.imdb.vote_average : '9.2';
    }

    const sidebarInfoLink = document.getElementById('sidebar-info-link');
    if (sidebarInfoLink && movie && movie.slug) {
        sidebarInfoLink.href = `/phim/${movie.slug}`;
    }

    const sidebarReelsReviewLink = document.getElementById('sidebar-reels-review-link');
    if (sidebarReelsReviewLink && movie && movie.slug) {
        const currentWatchUrl = window.location.pathname + window.location.search;
        const targetReelsUrl = `/reels/review/${movie.slug}?return=${encodeURIComponent(currentWatchUrl)}`;
        sidebarReelsReviewLink.href = targetReelsUrl;

        // 🚀 Instant Prefetch on Hover / Touch
        const prefetchReelsPage = () => {
            if (!sidebarReelsReviewLink.dataset.prefetched) {
                sidebarReelsReviewLink.dataset.prefetched = 'true';
                const prefetchTag = document.createElement('link');
                prefetchTag.rel = 'prefetch';
                prefetchTag.href = targetReelsUrl;
                document.head.appendChild(prefetchTag);
            }
        };
        sidebarReelsReviewLink.addEventListener('mouseenter', prefetchReelsPage, { once: true });
        sidebarReelsReviewLink.addEventListener('touchstart', prefetchReelsPage, { once: true, passive: true });

        // ⚡ Ultra-Smooth Seamless Transition on Click
        sidebarReelsReviewLink.onclick = () => {
            try {
                sessionStorage.setItem('aphim_reels_referrer', currentWatchUrl);
                if (window.artInstance && typeof window.artInstance.currentTime === 'number') {
                    sessionStorage.setItem('aphim_watch_time_' + movie.slug, String(window.artInstance.currentTime));
                }
            } catch (err) {}

            // Pause watch player immediately to stop audio overlap
            try {
                if (window.artInstance && typeof window.artInstance.pause === 'function') window.artInstance.pause();
                document.querySelectorAll('video, audio').forEach(v => { try { v.pause(); } catch(_) {} });
            } catch (_) {}

            // Show top loading progress bar
            let bar = document.getElementById('reels-transit-bar');
            if (!bar) {
                bar = document.createElement('div');
                bar.id = 'reels-transit-bar';
                bar.className = 'reels-transit-bar';
                document.body.appendChild(bar);
            }
            bar.style.width = '35%';
            sidebarReelsReviewLink.classList.add('is-transitioning');
            requestAnimationFrame(() => {
                if (bar) bar.style.width = '90%';
            });
        };
    }

    if (!window._aphimWatchReelsPageshowBound) {
        window._aphimWatchReelsPageshowBound = true;
        window.addEventListener('pageshow', () => {
            const bar = document.getElementById('reels-transit-bar');
            if (bar) bar.remove();
            const link = document.getElementById('sidebar-reels-review-link');
            if (link) link.classList.remove('is-transitioning');
        });
    }

    // 🎬 Tải thời lượng Review thông minh (Tách luồng, nạp nền khi cuộn tới hoặc lúc rảnh, không cản trở Video Player)
    const durationChip = document.getElementById('sidebar-reels-duration-chip');
    if (durationChip && movie) {
        const movieKey = movie.slug || movie.name || '';
        const durCacheKey = 'aphim_reels_dur_' + movieKey;

        // 1. Nếu đã lưu trong bộ nhớ tạm (0ms - Không tốn request mạng)
        try {
            const cachedDur = sessionStorage.getItem(durCacheKey);
            if (cachedDur) {
                durationChip.textContent = cachedDur;
            }
        } catch (_) {}

        // 2. Defer /api/reels/search until player mount + settle (priority 100% to player/HLS)
        let _durFetched = false;
        const fetchReelsDurationLazy = () => {
            if (_durFetched || durationChip.dataset.loaded) return;
            _durFetched = true;
            durationChip.dataset.loaded = 'true';

            const queryTarget = movie.name || movie.slug;
            if (!queryTarget) return;

            const executeQuery = () => {
                fetch(`/api/reels/search?q=${encodeURIComponent(queryTarget)}&tab=review`, { priority: 'low' })
                    .then(res => res.json())
                    .then(data => {
                        if (data && data.success && data.items && data.items.length > 0) {
                            const firstMatch = data.items[0];
                            let formattedBadge = '';
                            if (firstMatch.durationBadge) {
                                formattedBadge = firstMatch.durationBadge;
                            } else if (firstMatch.duration) {
                                const parts = String(firstMatch.duration).trim().split(':').map(p => parseInt(p, 10) || 0);
                                if (parts.length === 3) {
                                    const [h, m] = parts;
                                    formattedBadge = h > 0 ? `${h} GIỜ ${m > 0 ? m + 'P' : ''}`.trim() : `${m} PHÚT`;
                                } else if (parts.length === 2) {
                                    const [m] = parts;
                                    formattedBadge = m >= 60 ? `${Math.floor(m / 60)} GIỜ ${m % 60 > 0 ? (m % 60) + 'P' : ''}`.trim() : `${m} PHÚT`;
                                }
                            }
                            if (formattedBadge) {
                                durationChip.textContent = formattedBadge;
                                try { sessionStorage.setItem(durCacheKey, formattedBadge); } catch (_) {}
                            }
                        }
                    })
                    .catch(() => {});
            };

            if ('requestIdleCallback' in window) {
                requestIdleCallback(executeQuery, { timeout: 3500 });
            } else {
                setTimeout(executeQuery, 1800);
            }
        };

        // 3. Arm intersection / hover observer ONLY after player init settles so Desktop load stays snappy
        const armReelsObserver = () => {
            if ('IntersectionObserver' in window && sidebarReelsReviewLink) {
                const reelsBannerObserver = new IntersectionObserver((entries, observer) => {
                    entries.forEach(entry => {
                        if (entry.isIntersecting) {
                            fetchReelsDurationLazy();
                            observer.disconnect();
                        }
                    });
                }, { rootMargin: '120px' });
                reelsBannerObserver.observe(sidebarReelsReviewLink);
            } else {
                setTimeout(fetchReelsDurationLazy, 2500);
            }
        };

        if (window._aphimPlayerReadyDispatched) {
            setTimeout(armReelsObserver, 1800);
        } else {
            window.addEventListener('aphim:playerReady', () => setTimeout(armReelsObserver, 1800), { once: true });
            setTimeout(armReelsObserver, 3500);
        }

        if (sidebarReelsReviewLink) {
            sidebarReelsReviewLink.addEventListener('mouseenter', fetchReelsDurationLazy, { once: true, passive: true });
            sidebarReelsReviewLink.addEventListener('touchstart', fetchReelsDurationLazy, { once: true, passive: true });
        }
    }

    const sidebarQuality = document.getElementById('sidebar-quality');
    if (sidebarQuality) sidebarQuality.textContent = movie.quality || 'HD';

    const sidebarLang = document.getElementById('sidebar-lang');
    if (sidebarLang) sidebarLang.textContent = movie.lang || 'Vietsub';

    const sidebarMetadataCards = document.getElementById('sidebar-metadata-cards');
    if (sidebarMetadataCards) {
        const metadataHTML = `
            <!-- Thể Loại -->
            ${movie.category && movie.category.length > 0 ? `
            <div style="background-color: rgba(255, 255, 255, 0.1); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); border: 1px solid rgba(255, 255, 255, 0.1);" class="rounded-xl p-3 shadow-lg hover:bg-white/20 transition-all duration-300">
                <div class="flex items-center justify-between mb-3">
                    <div class="flex items-center">
                        <span style="width:10px;height:10px;border-radius:50%;background:#4A9EFF;display:inline-block;margin-right:8px;box-shadow:0 0 8px rgba(74,158,255,0.6)"></span>
                        <h4 style="color: #60a5fa; text-shadow: 0 1px 2px rgba(0,0,0,0.5);" class="text-[13px] font-bold tracking-wide">Thể loại</h4>
                    </div>
                    <span style="background-color: rgba(59,130,246,0.25); color: #eff6ff;" class="text-[10px] font-bold px-2 py-0.5 rounded-full shadow-sm">${movie.category.length}</span>
                </div>
                <div class="flex flex-wrap gap-1.5">
                    ${movie.category.map(cat => `
                        <a href="/search?category=${cat.slug}" style="border-color: rgba(59,130,246,0.3); color: #93c5fd; text-shadow: 0 1px 2px rgba(0,0,0,0.5);" class="px-2.5 py-0.5 border rounded-lg text-[11px] font-medium hover:bg-blue-500/30 transition-colors">
                            ${cat.name}
                        </a>
                    `).join('')}
                </div>
            </div>
            ` : ''}
            
            <!-- Quốc Gia -->
            ${movie.country && movie.country.length > 0 ? `
            <div style="background-color: rgba(255, 255, 255, 0.1); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); border: 1px solid rgba(255, 255, 255, 0.1);" class="rounded-xl p-3 shadow-lg hover:bg-white/20 transition-all duration-300">
                <div class="flex items-center justify-between mb-3">
                    <div class="flex items-center">
                        <span style="width:10px;height:10px;border-radius:50%;background:#A855F7;display:inline-block;margin-right:8px;box-shadow:0 0 8px rgba(168,85,247,0.6)"></span>
                        <h4 style="color: #c084fc; text-shadow: 0 1px 2px rgba(0,0,0,0.5);" class="text-[13px] font-bold tracking-wide">Quốc gia</h4>
                    </div>
                    <span style="background-color: rgba(168,85,247,0.25); color: #faf5ff;" class="text-[10px] font-bold px-2 py-0.5 rounded-full shadow-sm">${movie.country.length}</span>
                </div>
                <div class="flex flex-wrap gap-1.5">
                    ${movie.country.map(c => `
                        <a href="/search?country=${c.slug}" style="border-color: rgba(168,85,247,0.3); color: #d8b4fe; text-shadow: 0 1px 2px rgba(0,0,0,0.5);" class="px-2.5 py-0.5 border rounded-lg text-[11px] font-medium hover:bg-purple-500/30 transition-colors">
                            ${c.name}
                        </a>
                    `).join('')}
                </div>
            </div>
            ` : ''}

            <!-- Thông Tin -->
            <div style="background-color: rgba(255, 255, 255, 0.1); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); border: 1px solid rgba(255, 255, 255, 0.1); grid-column: span 2;" class="rounded-xl p-3 shadow-lg hover:bg-white/20 transition-all duration-300">
                <div class="flex items-center justify-between mb-3">
                    <div class="flex items-center">
                        <span style="width:10px;height:10px;border-radius:50%;background:#22C55E;display:inline-block;margin-right:8px;box-shadow:0 0 8px rgba(34,197,94,0.6)"></span>
                        <h4 style="color: #4ade80; text-shadow: 0 1px 2px rgba(0,0,0,0.5);" class="text-[13px] font-bold tracking-wide">Thông tin</h4>
                    </div>
                    <span style="background-color: rgba(34,197,94,0.25); color: #f0fdf4;" class="text-[10px] font-bold px-2 py-0.5 rounded-full shadow-sm uppercase">${movie.status === 'completed' ? 'Full' : movie.status === 'ongoing' ? 'ongoing' : 'Trailer'}</span>
                </div>
                <div class="space-y-2 text-[11px]">
                    <div class="flex justify-between items-center text-gray-200" style="text-shadow: 0 1px 2px rgba(0,0,0,0.5);">
                        <span>Thời lượng:</span>
                        <span class="text-white font-semibold">${movie.time || 'Đang cập nhật'}</span>
                    </div>
                    <div class="flex justify-between items-center text-gray-200" style="text-shadow: 0 1px 2px rgba(0,0,0,0.5);">
                        <span>Tập hiện tại:</span>
                        <span style="color: #4ade80;" class="font-bold text-[12px]">${movie.episode_current || 'N/A'}</span>
                    </div>
                </div>
            </div>

            <!-- TMDB & IMDB Group -->
            ${(movie.tmdb && movie.tmdb.id) || (movie.imdb && movie.imdb.id) ? `
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; grid-column: span 2;">
                <!-- TMDB -->
                ${movie.tmdb && movie.tmdb.id ? `
                <div style="background-color: rgba(255, 255, 255, 0.1); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); border: 1px solid rgba(255, 255, 255, 0.1);" class="rounded-xl p-3 shadow-lg hover:bg-white/20 transition-all duration-300">
                    <div class="flex items-center justify-between mb-3">
                        <div class="flex items-center">
                            <span style="background:#01B4E4;color:white;font-size:10px;font-weight:900;padding:2px 5px;border-radius:3px;margin-right:6px;letter-spacing:0.5px">TMDB</span>
                        </div>
                        <span style="background-color: rgba(14,165,233,0.25); color: #f0f9ff;" class="text-[10px] font-bold px-2 py-0.5 rounded-full shadow-sm uppercase">${movie.tmdb.type || 'tv'}</span>
                    </div>
                    <div class="space-y-2 text-[11px]">
                        <div class="flex justify-between items-center text-gray-200" style="text-shadow: 0 1px 2px rgba(0,0,0,0.5);">
                            <span>ID:</span>
                            <span class="text-white font-semibold">${movie.tmdb.id}</span>
                        </div>
                        <div class="flex justify-between items-center text-gray-200" style="text-shadow: 0 1px 2px rgba(0,0,0,0.5);">
                            <span>Điểm số:</span>
                            <span class="text-white font-semibold"><span style="color: #38bdf8;" class="font-bold text-[12px]">${movie.tmdb.vote_average || 'N/A'}</span> /10</span>
                        </div>
                    </div>
                </div>
                ` : '<div></div>'}

                <!-- IMDB -->
                ${movie.imdb && movie.imdb.id ? `
                <div style="background-color: rgba(255, 255, 255, 0.1); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); border: 1px solid rgba(255, 255, 255, 0.1);" class="rounded-xl p-3 shadow-lg hover:bg-white/20 transition-all duration-300">
                    <div class="flex items-center justify-between mb-3">
                        <div class="flex items-center">
                            <span style="background:#F5C518;color:#000000;font-size:10px;font-weight:900;padding:2px 5px;border-radius:3px;margin-right:6px;letter-spacing:0.5px">IMDb</span>
                        </div>
                        <span style="background-color: rgba(234,179,8,0.25); color: #fefce8;" class="text-[10px] font-bold px-2 py-0.5 rounded-full shadow-sm uppercase">Rating</span>
                    </div>
                    <div class="space-y-2 text-[11px]">
                        <div class="flex justify-between items-center text-gray-200" style="text-shadow: 0 1px 2px rgba(0,0,0,0.5);">
                            <span>ID:</span>
                            <span class="text-white font-semibold">${movie.imdb.id}</span>
                        </div>
                        <div class="flex justify-between items-center text-gray-200" style="text-shadow: 0 1px 2px rgba(0,0,0,0.5);">
                            <span>Điểm số:</span>
                            <span class="text-white font-semibold"><span style="color: #fde047;" class="font-bold text-[12px]">N/A</span> /10</span>
                        </div>
                    </div>
                </div>
                ` : '<div></div>'}
            </div>
            ` : ''}
        `;
        sidebarMetadataCards.innerHTML = metadataHTML;
    }

    // 🎭 Render Cast (Diễn viên) circular avatars in sidebar (limit to max 6 in single line)
    const sidebarCastSection = document.getElementById('sidebar-cast-section');
    const sidebarCast = document.getElementById('sidebar-cast');
    if (sidebarCast && movie.actor && movie.actor.length > 0) {
        if (sidebarCastSection) sidebarCastSection.classList.remove('hidden');

        sidebarCast.innerHTML = movie.actor.slice(0, 20).map((actor) => {
            const safeActor = String(actor || '').trim();
            const initial = safeActor ? safeActor.charAt(0).toUpperCase() : '?';

            return `
                <div class="ap-watch-cast-card flex-shrink-0 text-center group cursor-pointer" data-actor-name="${safeActor.replace(/"/g, '&quot;')}">
                    <div class="actor-avatar-container ap-watch-cast-photo ap-cast-placeholder flex items-center justify-center text-sm font-bold overflow-hidden">
                        <span class="ap-cast-initial">${initial}</span>
                    </div>
                    <p class="ap-watch-cast-name" title="${safeActor.replace(/"/g, '&quot;')}">${safeActor}</p>
                </div>
            `;
        }).join('');

        // Nạp ảnh diễn viên TMDB nhanh khi khung diễn viên vào tầm nhìn (Desktop hiện ngay ~200ms, Mobile chỉ tải khi cuộn tới)
        {
            let castTriggered = false;
            const runCastLookup = () => {
                if (castTriggered) return;
                if (typeof loadActorImagesFromTMDB !== 'function') {
                    setTimeout(runCastLookup, 250);
                    return;
                }
                castTriggered = true;
                const actorElements = document.querySelectorAll('[data-actor-name]');
                if (actorElements.length > 0) {
                    loadActorImagesFromTMDB(movie).catch(err => {
                        console.warn('⚠️ Failed to load actor images:', err);
                    });
                }
            };
            const armCastLoad = () => {
                if ('IntersectionObserver' in window && sidebarCastSection) {
                    const io = new IntersectionObserver((entries) => {
                        if (entries.some(e => e.isIntersecting)) {
                            io.disconnect();
                            runCastLookup();
                        }
                    }, { rootMargin: '240px 0px' });
                    io.observe(sidebarCastSection);
                } else {
                    runCastLookup();
                }
            };
            setTimeout(armCastLoad, 200);
        }
    } else if (sidebarCastSection) {
        sidebarCastSection.classList.add('hidden');
    }

    // Tích hợp Các bản chiếu (Đã tắt theo yêu cầu để tối ưu tốc độ trang)
    // renderVersions(movie);

    // Defer movie gallery fetch until aphim:playerReady so TMDB images never compete with HLS startup
    {
        let galleryScheduled = false;
        const scheduleGallery = () => {
            if (galleryScheduled) return;
            galleryScheduled = true;
            if ('requestIdleCallback' in window) {
                requestIdleCallback(() => loadMovieGallery(movie), { timeout: 2500 });
            } else {
                setTimeout(() => loadMovieGallery(movie), 600);
            }
        };
        if (window._aphimPlayerReadyDispatched) {
            scheduleGallery();
        } else {
            window.addEventListener('aphim:playerReady', scheduleGallery, { once: true });
            setTimeout(scheduleGallery, 3500);
        }
    }

    // Sync card height with left player box
    if (typeof window.syncSidebarCardHeight === 'function') {
        setTimeout(window.syncSidebarCardHeight, 50);
        setTimeout(window.syncSidebarCardHeight, 500);
    }
}

// Render "Các bản chiếu" trên trang Xem Phim (Đã vô hiệu hóa để tăng tốc tải trang)
function renderVersions(movie) {
    const oldVersions = document.getElementById('watch-versions-container');
    if (oldVersions) oldVersions.remove();
}

// Logic chuyển hướng linh hoạt giữa Node và HTML
window.changeVersion = function (domain) {
    const currentDomain = window.location.hostname;

    // Nếu domain mục tiêu trùng với domain hiện tại
    if (currentDomain.includes(domain) || (domain === 'aphim.store' && (currentDomain === 'localhost' || currentDomain === '127.0.0.1'))) {
        if (typeof showToast === 'function') {
            showToast('Bạn đang xem bản chiếu này rồi!', 'info');
        } else {
            alert('Bạn đang xem bản chiếu này rồi!');
        }
        return; // Ngừng thực hiện load lại trang
    }

    const currentPath = window.location.pathname;
    const currentSearch = window.location.search;
    const params = new URLSearchParams(currentSearch);

    let slug = '';
    let episode = '';
    let isWatchPage = false;

    // Ưu tiên đọc từ biến toàn cục nếu đang ở trang xem phim (bảo đảm luôn lấy đúng tập hiện tại)
    if (typeof currentMovie !== 'undefined' && currentMovie && currentMovie.slug) {
        slug = currentMovie.slug;
        if (typeof currentEpisode !== 'undefined' && currentEpisode && currentEpisode.slug) {
            episode = currentEpisode.slug;
            isWatchPage = true;
        } else if (currentPath.includes('/xem-phim/') || currentPath.includes('watch.html')) {
            isWatchPage = true;
        }
    }

    // Fallback: Đọc từ URL nếu không có biến toàn cục
    if (!slug) {
        if (currentPath.includes('/phim/')) {
            slug = currentPath.split('/phim/')[1].replace('/', '');
        } else if (currentPath.includes('/xem-phim/')) {
            isWatchPage = true;
            const parts = currentPath.split('/xem-phim/')[1].split('/');
            slug = parts[0];
            if (parts.length > 1) {
                episode = parts[1];
            }
        } else if (currentPath.includes('movie-detail.html')) {
            slug = params.get('slug');
        } else if (currentPath.includes('watch.html')) {
            isWatchPage = true;
            slug = params.get('slug');
            episode = params.get('episode');
        }
    }

    // Chuẩn hóa biến tập phim (bỏ "tap-" đi để ghép lại cho chuẩn, tránh lỗi tap-tap-5)
    if (episode) {
        episode = episode.replace(/^tap-/, '');
    }

    if (!slug) {
        window.location.href = "https://" + domain + currentPath + currentSearch;
        return;
    }

    // Xây dựng URL đích
    const isNodeDomain = domain === 'aphim.store' || domain === 'localhost' || domain === '127.0.0.1';
    let newUrl = 'https://' + domain;

    if (isNodeDomain) {
        if (isWatchPage) {
            newUrl += '/xem-phim/' + slug;
            if (episode) {
                if (episode.toLowerCase() === 'full') {
                    newUrl += '/full';
                } else {
                    newUrl += '/tap-' + episode;
                }
            }
        } else {
            newUrl += '/phim/' + slug;
        }
    } else {
        if (isWatchPage) {
            newUrl += '/watch.html?slug=' + slug;
            if (episode) {
                if (episode.toLowerCase() === 'full') {
                    newUrl += '&episode=full';
                } else {
                    newUrl += '&episode=tap-' + episode;
                }
            }
        } else {
            newUrl += '/movie-detail.html?slug=' + slug;
        }
    }

    window.location.href = newUrl;
};

// Load movie gallery via backend /api/tmdb proxy ONLY (avoid phimapi.com/.../images 404s)
async function loadMovieGallery(movie) {
    const galleryContainer = document.getElementById('movie-gallery-container');
    const scrollContainer = document.getElementById('movie-gallery-scroll');
    const galleryCount = document.getElementById('movie-gallery-count');
    if (!galleryContainer || !scrollContainer) return;

    const tmdbId = movie?.tmdb?.id || movie?.tmdb_id;
    if (!movie || movie.is_custom || movie.is_cinema || !tmdbId) {
        return;
    }

    try {
        const tmdbType = (movie.tmdb?.type === 'tv' || movie.type === 'series') ? 'tv' : 'movie';
        const res = await fetch(`/api/tmdb/${tmdbType}/${encodeURIComponent(tmdbId)}/images`);
        if (!res.ok) return;

        const json = await res.json();
        const backdrops = Array.isArray(json?.backdrops) ? json.backdrops : [];

        if (backdrops.length > 0) {
            window.movieGalleryImageUrls = backdrops.map(img => `https://image.tmdb.org/t/p/w1280${img.file_path}`);
            galleryContainer.classList.remove('hidden');
            if (galleryCount) galleryCount.textContent = `(${backdrops.length} ảnh)`;

            scrollContainer.innerHTML = backdrops.map((img, index) => `
                <div style="flex-shrink: 0; width: 280px; aspect-ratio: 16/9; max-width: 80vw;" class="rounded-xl overflow-hidden shadow-lg border border-white/10 group-hover:border-white/30 transition-colors relative cursor-pointer" onclick="openLightbox(window.movieGalleryImageUrls, ${index})">
                    <img src="https://image.tmdb.org/t/p/w500${img.file_path}" alt="Cảnh phim ${movie.name}" loading="lazy" decoding="async" class="w-full h-full object-cover transform transition-transform duration-500 hover:scale-110">
                </div>
            `).join('');

            setupGalleryScroll();
        }
    } catch (err) {
        console.warn('Lỗi tải hình ảnh phim:', err);
    }
}

function setupGalleryScroll() {
    const scrollContainer = document.getElementById('movie-gallery-scroll');
    const btnLeft = document.getElementById('btn-scroll-left');
    const btnRight = document.getElementById('btn-scroll-right');

    if (!scrollContainer || !btnLeft || !btnRight) return;

    btnLeft.addEventListener('click', () => {
        scrollContainer.scrollBy({ left: -400, behavior: 'smooth' });
    });

    btnRight.addEventListener('click', () => {
        scrollContainer.scrollBy({ left: 400, behavior: 'smooth' });
    });

    const checkScroll = () => {
        btnLeft.style.opacity = scrollContainer.scrollLeft > 10 ? '1' : '0';
        btnRight.style.opacity = scrollContainer.scrollLeft < (scrollContainer.scrollWidth - scrollContainer.clientWidth - 10) ? '1' : '0';

        btnLeft.style.pointerEvents = scrollContainer.scrollLeft > 10 ? 'auto' : 'none';
        btnRight.style.pointerEvents = scrollContainer.scrollLeft < (scrollContainer.scrollWidth - scrollContainer.clientWidth - 10) ? 'auto' : 'none';
    };

    scrollContainer.addEventListener('scroll', checkScroll);
    window.addEventListener('resize', checkScroll);
    setTimeout(checkScroll, 500);
}

if (typeof window.openLightbox === 'undefined') {
    window.openLightbox = function (images, index) {
        let current = index;
        const isMobile = window.innerWidth <= 768;
        const overlay = document.createElement('div');
        overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.97);z-index:99999;display:flex;align-items:center;justify-content:center';

        const img = document.createElement('img');
        img.style.cssText = isMobile ? 'max-width:92vw;max-height:70vh;object-fit:contain;border-radius:8px' : 'max-width:70vw;max-height:75vh;object-fit:contain;border-radius:8px';
        img.src = images[current];

        const counter = document.createElement('div');
        counter.style.cssText = 'position:absolute;bottom:20px;left:50%;transform:translateX(-50%);color:white;font-size:14px';
        counter.textContent = (current + 1) + ' / ' + images.length;

        const btnClose = document.createElement('button');
        btnClose.innerHTML = '✕';
        btnClose.style.cssText = 'position:absolute;top:16px;right:20px;background:none;border:none;color:white;font-size:28px;cursor:pointer;z-index:1';

        const btnPrev = document.createElement('button');
        btnPrev.innerHTML = '‹';
        btnPrev.style.cssText = isMobile ? 'position:absolute;left:10px;background:rgba(255,255,255,0.2);border:none;color:white;font-size:28px;cursor:pointer;padding:6px 12px;border-radius:8px;z-index:1' : 'position:absolute;left:16px;background:rgba(255,255,255,0.2);border:none;color:white;font-size:40px;cursor:pointer;padding:8px 16px;border-radius:8px;z-index:1';

        const btnNext = document.createElement('button');
        btnNext.innerHTML = '›';
        btnNext.style.cssText = isMobile ? 'position:absolute;right:10px;background:rgba(255,255,255,0.2);border:none;color:white;font-size:28px;cursor:pointer;padding:6px 12px;border-radius:8px;z-index:1' : 'position:absolute;right:16px;background:rgba(255,255,255,0.2);border:none;color:white;font-size:40px;cursor:pointer;padding:8px 16px;border-radius:8px;z-index:1';

        function update() { img.src = images[current]; counter.textContent = (current + 1) + ' / ' + images.length; }
        btnPrev.onclick = () => { current = (current - 1 + images.length) % images.length; update(); };
        btnNext.onclick = () => { current = (current + 1) % images.length; update(); };
        btnClose.onclick = () => document.body.removeChild(overlay);
        overlay.onclick = (e) => { if (e.target === overlay) document.body.removeChild(overlay); };
        document.addEventListener('keydown', function escHandler(e) {
            if (e.key === 'Escape') { if (document.body.contains(overlay)) { document.body.removeChild(overlay); document.removeEventListener('keydown', escHandler); } }
            if (e.key === 'ArrowLeft') { current = (current - 1 + images.length) % images.length; update(); }
            if (e.key === 'ArrowRight') { current = (current + 1) % images.length; update(); }
        });

        overlay.appendChild(img);
        overlay.appendChild(counter);
        overlay.appendChild(btnClose);
        overlay.appendChild(btnPrev);
        overlay.appendChild(btnNext);
        document.body.appendChild(overlay);
    }
}

// 🛡️ PHASE 1: RENDER INTERACTIVE PLAYER PLACEHOLDER (Anti-DMCA Gate)
function renderPlayerPlaceholder(episode) {
    if (typeof unmountPlayerShell === 'function') unmountPlayerShell();
    const playerContainer = document.querySelector('.aspect-video');
    if (!playerContainer) return;

    // Placeholder = chưa nạp player thật → merge nguồn phụ được phép đổi nguồn im lặng
    _playbackStarted = false;

    if (!currentMovie) {
        playerContainer.innerHTML = `
            <div id="playerPlaceholder" class="absolute inset-0 w-full h-full flex flex-col items-center justify-center cursor-pointer overflow-hidden group/overlay" style="border-radius: 12px; background: #0a0c10;">
                <div style="position: absolute; inset: 0; background: radial-gradient(circle at 50% 42%, rgba(252, 211, 77, 0.08) 0%, rgba(18, 20, 29, 0.95) 70%, #0a0c10 100%);"></div>
                
                <!-- Spinner -->
                <div class="aphim-ph-play-stage absolute inset-0 z-20 flex items-center justify-center pointer-events-none">
                    <div style="position: relative; width: 60px; height: 60px; display: flex; align-items: center; justify-content: center;">
                        <div class="animate-spin" style="position: absolute; inset: 0; border-radius: 50%; border: 2px solid transparent; border-top-color: #fcd576; border-right-color: #f59e0b; box-shadow: 0 0 18px rgba(252, 211, 77, 0.4);"></div>
                        <div style="position: absolute; inset: 7px; border-radius: 50%; border: 2px solid transparent; border-bottom-color: #a855f7; border-left-color: #818cf8; animation: spin 1.5s linear infinite reverse;"></div>
                        <div style="width: 36px; height: 36px; border-radius: 50%; background: linear-gradient(135deg, #f59e0b, #fcd576); color: #0a0c10; display: flex; align-items: center; justify-content: center; box-shadow: 0 0 20px rgba(245, 158, 11, 0.5);">
                            <span class="material-icons-round" style="font-size: 22px; margin-left: 2px;">play_arrow</span>
                        </div>
                    </div>
                </div>

                <!-- Cinema Minimalist Meta — Loading State -->
                <div class="player-overlay-meta aphim-ph-meta absolute bottom-0 left-0 right-0 z-20 pointer-events-none">
                    <div class="aphim-ph-meta-inner">
                        <div class="aphim-ph-title-row">
                            <h3 id="playerMovieTitle" class="player-movie-title aphim-ph-title">Đang tải dữ liệu phim...</h3>
                        </div>
                        <div class="aphim-ph-spec-row">
                            <span class="aphim-ph-spec-live">
                                <span class="aphim-ph-live-dot"></span>
                                Đang kết nối máy chủ tốc độ cao
                            </span>
                        </div>
                    </div>
                </div>
            </div>
        `;
        return;
    }

    // Use thumb_url (horizontal banner) instead of poster_url (vertical) for 16:9 video player
    const posterUrl = movieAPI.getImageURL(currentMovie.thumb_url || currentMovie.poster_url, 1200, 90, true);
    const movieName = currentMovie.name;

    // Thông minh hóa tên tập: Nếu là số thì thêm chữ "Tập", nếu là Full thì chuẩn hóa "Bản Full"
    let epName = 'Bản Full';
    if (episode && episode.name) {
        const rawEp = String(episode.name).trim();
        if (/^full$/i.test(rawEp)) {
            epName = 'Bản Full';
        } else if (rawEp.toLowerCase().includes('tập')) {
            epName = rawEp;
        } else if (!isNaN(rawEp)) {
            epName = `Tập ${rawEp}`;
        } else {
            epName = rawEp;
        }
    }

    // Chuẩn hóa nhãn chất lượng gọn kiểu cinema (VD: "Bản Đẹp Rạp (Full HD)" -> "FHD")
    const rawQuality = String(currentMovie.quality || 'FHD').trim();
    let quality = rawQuality;
    if (/4k|2160/i.test(rawQuality)) quality = '4K';
    else if (/full\s*hd|fhd|1080/i.test(rawQuality)) quality = 'FHD';
    else if (/\bhd\b|720/i.test(rawQuality)) quality = 'HD';
    else if (/cam/i.test(rawQuality)) quality = 'CAM';
    else if (rawQuality.length > 10) quality = 'FHD';

    // Loại bỏ chữ "Full" thừa trong ngôn ngữ khi tên tập đã là "Bản Full" (VD: "Vietsub Full" -> "Vietsub")
    let lang = String(currentMovie.lang || 'Vietsub').trim();
    if (/full/i.test(epName)) {
        lang = lang.replace(/\s*\bfull\b\s*/gi, ' ').replace(/\s+/g, ' ').trim() || 'Vietsub';
    }

    // Tránh lặp tên phim 2 lần với phim Việt (origin_name === name)
    const rawOrigin = String(currentMovie.origin_name || '').trim();
    const showOrigin = Boolean(rawOrigin && rawOrigin.toLowerCase() !== String(movieName || '').trim().toLowerCase());

    playerContainer.innerHTML = `
        <div id="playerPlaceholder" class="absolute inset-0 w-full h-full cursor-pointer overflow-hidden rounded-xl group/overlay" 
             style="transform: translate3d(0,0,0); -webkit-transform: translate3d(0,0,0); border-radius: 12px; color: #ffffff;"
             onclick="window.startActualPlayback()">
            <!-- Background Layer 1: Subtle Ambient Backdrop -->
            <div class="absolute inset-0 bg-cover bg-center bg-no-repeat transform-gpu scale-105" 
                 style="background-image: url('${posterUrl}'); filter: brightness(0.28) blur(14px); border-radius: 12px; overflow: hidden;"></div>
            
            <!-- Background Layer 2: Crisp Sharp Movie Still (100% original clarity preserved) -->
            <div class="absolute inset-0 bg-cover bg-center bg-no-repeat transition-transform duration-[1.2s] ease-out group-hover/overlay:scale-[1.03]" 
                 style="background-image: url('${posterUrl}'); filter: brightness(0.72) contrast(1.04); border-radius: 12px; overflow: hidden;"></div>
            
            <!-- Subtle Cinema Top Vignette -->
            <div class="absolute inset-0 bg-gradient-to-b from-black/55 via-transparent to-transparent" style="border-radius: 12px;"></div>
            
            <!-- Optical Upper-Center Play Orb (Pure CSS Circle + Centroid-Exact Play Triangle) -->
            <div class="aphim-ph-play-stage absolute inset-0 flex items-center justify-center z-20 pointer-events-none">
                <div id="play-btn" class="aphim-hero-play-orb relative flex items-center justify-center pointer-events-auto" style="cursor: pointer;" role="button" aria-label="Phát phim">
                    <svg class="aphim-play-tri-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                        <defs>
                            <linearGradient id="aphimPlayGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                                <stop offset="0%" stop-color="#ffffff"/>
                                <stop offset="52%" stop-color="#fef3c7"/>
                                <stop offset="100%" stop-color="#fcd576"/>
                            </linearGradient>
                        </defs>
                        <path d="M7.5 6.0 Q7.5 4.2 9.06 5.1 L19.44 11.1 Q21.0 12.0 19.44 12.9 L9.06 18.9 Q7.5 19.8 7.5 18.0 Z" fill="url(#aphimPlayGrad)"/>
                    </svg>
                </div>
            </div>
            
            <!-- ═══ EDITORIAL CINEMA META OVERLAY (Apple TV+ x Netflix Studio) ═══ -->
            <div class="player-overlay-meta aphim-ph-meta absolute bottom-0 left-0 right-0 z-20 pointer-events-none">
                <div class="aphim-ph-meta-inner">
                    <div class="aphim-ph-title-row">
                        <h3 id="playerMovieTitle" class="player-movie-title aphim-ph-title">${movieName}</h3>
                        ${showOrigin ? `<p id="playerEpSubtitle" class="aphim-ph-sub">${rawOrigin}</p>` : ''}
                    </div>
                    <div class="aphim-ph-spec-row" style="display:flex;align-items:center;gap:6px;color:#ffffff;">
                        ${epName ? `<span class="badge-ep-name aphim-ph-spec-ep" style="color:#fcd576;font-weight:700;">${epName}</span><span class="aphim-ph-dot" aria-hidden="true"></span>` : ''}
                        <span id="playerQualityBadge" class="aphim-ph-spec-quality" style="color:#ffffff;">${quality}</span>
                        <span class="aphim-ph-dot" aria-hidden="true"></span>
                        <span id="playerSubBadge" class="aphim-ph-spec-lang" style="color:rgba(255,255,255,0.82);">${lang}</span>
                    </div>
                </div>
            </div><!-- /player-overlay-meta -->

        </div>
    `;

    if (currentMovie) {
        const bgUrl = (typeof movieAPI !== 'undefined' && movieAPI.getImageURL)
            ? movieAPI.getImageURL(currentMovie.thumb_url || currentMovie.poster_url, 1200, 90, true)
            : (currentMovie.thumb_url || currentMovie.poster_url);
        if (bgUrl) {
            const bgs = document.querySelectorAll('#playerPlaceholder .bg-cover');
            bgs.forEach(bg => {
                bg.style.backgroundImage = `url('${bgUrl}')`;
            });
        }
    }

    // Chỉ preload metadata TVC khi placeholder đang chờ người dùng bấm phát (không preload khi auto-resume)
    if (typeof initTvcPreload === 'function') {
        initTvcPreload();
    }

    // ⚡ Mồi nóng master.m3u8 + 2 phân đoạn đầu ngay khi mở trang (giống SofaFlix/VSMov embed) → bấm Play là lên hình tức thì!
    if (typeof prewarmInitialStreamOnLoad === 'function') {
        prewarmInitialStreamOnLoad(episode);
    }
}

function prewarmInitialStreamOnLoad(episode) {
    try {
        if (!episode || _playbackStarted || typeof fetch !== 'function') return;
        const conn = navigator && (navigator.connection || navigator.mozConnection || navigator.webkitConnection);
        if (conn && (conn.saveData === true || conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g')) return;

        let rawM3u8 = String(episode.link_m3u8 || '').trim();
        if (!rawM3u8 && episode.link_embed) {
            const m = String(episode.link_embed).trim().match(/^https:\/\/(v\d+\.streamvsmov\.com)\/video\/([a-zA-Z0-9_-]+)/i);
            if (m) rawM3u8 = `https://${m[1].toLowerCase()}/stream/${m[2]}/master.m3u8`;
        }
        if (!rawM3u8 || !/\.m3u8(\?|$)/i.test(rawM3u8)) return;

        const isVsmov = /streamvsmov\.com\/stream\//i.test(rawM3u8);
        const asiaProxy = getActiveAsiaHlsProxyOrigin();
        let targetM3u8 = rawM3u8;

        if (isVsmov && window.location.protocol !== 'https:') {
            targetM3u8 = `/api/proxy/m3u8?url=${encodeURIComponent(rawM3u8)}&force_proxy=1`;
        } else if (asiaProxy) {
            try {
                const h = new URL(rawM3u8).hostname;
                if (APHIM_KKPHIM_HOST_RE.test(h)) {
                    targetM3u8 = buildAsiaHlsProxyUrl(rawM3u8, asiaProxy);
                }
            } catch (_) {}
        } else if (!isVsmov) {
            return;
        }

        if (window._aphimInitialPrewarmedUrl === targetM3u8) return;
        window._aphimInitialPrewarmedUrl = targetM3u8;

        const isSameOrigin = targetM3u8.startsWith('/');
        const fetchOpts = isSameOrigin
            ? { method: 'GET', credentials: 'same-origin', priority: 'low' }
            : { method: 'GET', mode: 'cors', credentials: 'omit', priority: 'low' };

        fetch(targetM3u8, fetchOpts)
            .then(r => (r.ok ? r.text() : ''))
            .then(txt => {
                if (!txt || !txt.includes('#EXTM3U')) return;
                const absBase = isSameOrigin ? new URL(targetM3u8, window.location.origin).href : targetM3u8;
                const segs = parseAphimMediaPlaylistSegments(txt, absBase);
                if (segs.length > 0) {
                    segs.slice(0, 2).forEach(segUrl => {
                        if (isEligibleAphimPrefetchUrl(segUrl)) {
                            const segOpts = segUrl.startsWith(window.location.origin + '/')
                                ? { method: 'GET', credentials: 'same-origin', priority: 'low' }
                                : { method: 'GET', mode: 'cors', credentials: 'omit', priority: 'low' };
                            fetch(segUrl, segOpts).catch(() => {});
                        }
                    });
                }
            })
            .catch(() => {});
    } catch (_) {}
}

// ⚡ Tự động nhận diện phiên xem / tải lại trang (Auto-Resume Bypass Ads & Instant Resume)
function shouldAutoResumePlayback(movie, episode) {
    if (!movie || !movie.slug) return false;
    const epSlug = (episode && episode.slug) ? episode.slug : '';

    // 1. Người dùng đang trong phiên xem trước đó và vừa bấm tải lại trang (F5 / Reload)
    const isActivelyWatching = sessionStorage.getItem('aphim_active_playing_' + movie.slug) === 'true';

    // 2. Người dùng có tiến độ xem phim đã lưu (> 5s và chưa hết phim)
    let hasProgress = false;
    try {
        const progress = safeGetWatchProgress(movie.slug, epSlug);
        hasProgress = Boolean(progress && progress.currentTime > 5 && !progress.completed &&
            (!progress.duration || (progress.duration - progress.currentTime > 15 && (progress.currentTime / progress.duration) < 0.95)));
    } catch (e) {}

    // 3. Người dùng đã xem qua quảng cáo TVC trong phiên này (trong vòng 30 phút)
    let hasRecentTvcSeen = false;
    try {
        const tvcSeenTime = sessionStorage.getItem('aphim_tvc_seen_' + movie.slug);
        hasRecentTvcSeen = Boolean(tvcSeenTime && (Date.now() - parseInt(tvcSeenTime, 10) < 30 * 60 * 1000));
    } catch (e) {}

    return Boolean(isActivelyWatching || hasProgress || hasRecentTvcSeen);
}

function handleInitialPlayerMount(episode) {
    // ⚡ AUTO-RESUME BYPASS: Nếu đã xem TVC trong phiên cho phim này -> Phát tiếp ngay
    if (shouldAutoResumePlayback(currentMovie, episode)) {
        console.log('⚡ [Auto-Resume] Đã xem/đóng TVC trong phiên -> Bỏ qua TVC và phát tiếp ngay lập tức!');
        window._isTvcActive = false;
        initializePlayer(episode);
        return;
    }

    // ⚡ CHƯA XEM TVC TRONG PHIÊN:
    const urlParams = new URLSearchParams(window.location.search);
    const hasAutoplayParam = urlParams.get('autoplay') === '1' || urlParams.get('play') === '1';
    let isDirectEpisodeClick = false;
    try {
        isDirectEpisodeClick = sessionStorage.getItem('aphim_direct_play') === '1';
        sessionStorage.removeItem('aphim_direct_play');
    } catch(e) {}

    if (hasAutoplayParam || isDirectEpisodeClick) {
        window.startActualPlayback();
    } else {
        renderPlayerPlaceholder(episode);
    }
    notifyWatchPlayerReady();
}

// ── 🎬 PRE-ROLL TVC VIDEO CONTROLLER (PARTNER SC88 SPONSOR - INSTANT 0MS PRELOAD) ─
const TVC_VIDEO_URL = 'https://pub-8f3b918d77aa4174a8b7af09fda29a8a.r2.dev/tvc/tvc-sc88-5s.mp4';
const TVC_TARGET_URL = 'https://bit.ly/SC88phim105a';
let _tvcPreloadedVideo = null;
window._isTvcActive = false;
window._aphimTvcCountdownInterval = null;
window._aphimCleanupTvc = null;
window._aphimUserMuted = false;
window._aphimUserVolume = 0.9;

// 🛡️ Chuẩn hóa play(): tuyệt đối KHÔNG mute khi AbortError (đổi nguồn / attachMedia ngắt play cũ), chỉ mute fallback khi NotAllowedError
function safePlayVideoElement(videoEl, opts = {}) {
    if (!videoEl || typeof videoEl.play !== 'function') return Promise.resolve();
    const label = opts.label || 'playback';
    let playPromise;
    try {
        playPromise = videoEl.play();
    } catch (syncErr) {
        if (syncErr && syncErr.name !== 'AbortError') {
            console.warn(`⚠️ [SafePlay:${label}] Sync play error:`, syncErr);
        }
        return Promise.resolve();
    }
    if (!playPromise || typeof playPromise.catch !== 'function') return Promise.resolve();
    return playPromise.catch((err) => {
        const errName = err && err.name ? String(err.name) : '';
        if (errName === 'AbortError') {
            console.log(`ℹ️ [SafePlay:${label}] Bỏ qua AbortError do đổi nguồn/tải mới (giữ nguyên âm lượng).`);
            return;
        }
        if (errName === 'NotAllowedError') {
            console.warn(`⚠️ [SafePlay:${label}] Trình duyệt chặn autoplay có tiếng (NotAllowedError) -> Muted Autoplay + hiện nút bật tiếng:`, err);
            videoEl.muted = true;
            if (typeof opts.onAutoplayMuted === 'function') {
                try { opts.onAutoplayMuted(); } catch (_) {}
            } else if (typeof window._aphimSyncVolumeAndBanner === 'function') {
                try { window._aphimSyncVolumeAndBanner(); } catch (_) {}
            }
            const mutedP = videoEl.play();
            if (mutedP && typeof mutedP.catch === 'function') {
                mutedP.catch((e2) => {
                    if (e2 && e2.name !== 'AbortError') {
                        console.warn(`⚠️ [SafePlay:${label}] Muted autoplay error:`, e2);
                    }
                });
            }
            return;
        }
        console.warn(`⚠️ [SafePlay:${label}] Play error (${errName || 'unknown'}):`, err);
    });
}

// 🧹 Dọn sạch lớp TVC Pre-roll khi người dùng chủ động đổi Server / đổi Tập / fallback iframe, đồng thời khôi phục âm thanh cho phim chính
function _aphimForceCleanupTvc(opts = {}) {
    window._aphimPendingEmbedUrl = null;
    const restoreAudio = Boolean(opts && opts.restoreAudio);
    const wasTvcActive = Boolean(window._isTvcActive || document.getElementById('aphimTvcOverlay'));
    if (typeof window._aphimCleanupTvc === 'function') {
        try { window._aphimCleanupTvc(); } catch (_) {}
    }
    if (window._aphimTvcCountdownInterval) {
        clearInterval(window._aphimTvcCountdownInterval);
        window._aphimTvcCountdownInterval = null;
    }
    window._isTvcActive = false;
    const leftoverTvc = document.getElementById('aphimTvcOverlay');
    if (leftoverTvc) {
        try {
            const tv = leftoverTvc.querySelector('video');
            if (tv) {
                tv.pause();
                tv.removeAttribute('src');
                tv.load();
            }
        } catch (_) {}
        try { leftoverTvc.remove(); } catch (_) {}
    }
    if (restoreAudio) {
        const mainVideo = document.getElementById('videoPlayer') || window.player;
        if (mainVideo && typeof mainVideo.muted === 'boolean' && !window._aphimUserMuted) {
            const targetVol = (typeof window._aphimUserVolume === 'number' && window._aphimUserVolume > 0 && window._aphimUserVolume <= 1)
                ? window._aphimUserVolume
                : 0.9;
            if (wasTvcActive || mainVideo.muted || mainVideo.volume === 0) {
                mainVideo.muted = false;
                if (!mainVideo.volume || mainVideo.volume === 0) {
                    mainVideo.volume = targetVol;
                }
            }
        }
        if (typeof window._aphimSyncVolumeAndBanner === 'function') {
            try { window._aphimSyncVolumeAndBanner(); } catch (_) {}
        }
    }
}
window._aphimForceCleanupTvc = _aphimForceCleanupTvc;

// ⚡ Background pre-buffer TVC video metadata ONLY when TVC will actually be shown (tránh ERR_ABORTED thừa khi auto-resume)
function initTvcPreload() {
    // TVC Pre-roll đã tắt theo yêu cầu -> không preload video quảng cáo
    return;
}

function playTvcPreroll(onFinished) {
    // TVC Pre-roll đã tắt theo yêu cầu -> vào thẳng phim
    window._isTvcActive = false;
    if (typeof onFinished === 'function') onFinished();
    return;
}

function _disabledPlayTvcPreroll(onFinished) {
    const placeholder = document.getElementById('playerPlaceholder');
    const playerContainer = (placeholder && placeholder.parentElement) ? placeholder.parentElement : document.querySelector('.aspect-video');

    if (!playerContainer) {
        if (typeof onFinished === 'function') onFinished();
        return;
    }

    if (placeholder) placeholder.style.display = 'none';

    // Remove any existing TVC overlay if present
    const existingOverlay = document.getElementById('aphimTvcOverlay');
    if (existingOverlay) existingOverlay.remove();

    const overlay = document.createElement('div');
    overlay.id = 'aphimTvcOverlay';
    overlay.style.cssText = 'position: absolute; inset: 0; z-index: 9999; background: #000; display: flex; align-items: center; justify-content: center; overflow: hidden;';

    // Reuse pre-buffered video instance for instant launch without network lag
    let videoEl = _tvcPreloadedVideo;
    if (!videoEl) {
        videoEl = document.createElement('video');
        videoEl.src = TVC_VIDEO_URL;
        videoEl.preload = 'auto';
    }
    videoEl.id = 'aphimTvcVideo';
    videoEl.playsInline = true;
    videoEl.muted = false;
    videoEl.volume = 1.0;
    videoEl.removeAttribute('muted');
    videoEl.style.cssText = 'width: 100%; height: 100%; object-fit: contain; cursor: pointer; background: #000; display: block;';
    videoEl.title = 'Bấm vào để mở trang nhà tài trợ (hoặc bật âm thanh)';

    overlay.innerHTML = `
        <style>
            @media (max-width: 767px) {
                #aphimTvcCtaBtn, #aphimTvcSponsorBadge {
                    display: none !important;
                }
                #aphimTvcSkipBtn {
                    bottom: 10px !important;
                    right: 10px !important;
                    font-size: 11.5px !important;
                    padding: 5.5px 12px !important;
                }
                #aphimTvcSoundBtn {
                    top: 10px !important;
                    right: 10px !important;
                    width: 34px !important;
                    height: 34px !important;
                    padding: 0 !important;
                }
            }
        </style>

        <!-- Top Left Sponsor Badge (SC88 - Trong Suốt theo yêu cầu) -->
        <div 
            id="aphimTvcSponsorBadge"
            style="
                position: absolute; top: 14px; left: 14px; 
                background: rgba(0, 0, 0, 0.2); 
                backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
                color: #ffffff; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
                font-weight: 600; font-size: 12px;
                padding: 6px 14px; border-radius: 9999px; 
                border: 1px solid rgba(255, 255, 255, 0.3); 
                box-shadow: 0 4px 16px rgba(0,0,0,0.35); 
                display: flex; align-items: center; gap: 7px; z-index: 25; user-select: none;
                text-shadow: 0 1px 4px rgba(0, 0, 0, 0.9);
            "
        >
            <span style="width: 8px; height: 8px; border-radius: 50%; background: #f59e0b; box-shadow: 0 0 10px #f59e0b; flex-shrink: 0;"></span>
            <span>Tài trợ bởi <strong style="color: #fbbf24; font-weight: 800; font-size: 13px; text-shadow: 0 1px 4px rgba(0, 0, 0, 0.9);">SC88</strong></span>
        </div>

        <!-- Top Right Sound Toggle Button (Frosted Glass - Icon Only) -->
        <button 
            type="button" 
            id="aphimTvcSoundBtn" 
            title="Bật/Tắt âm thanh"
            aria-label="Bật/Tắt âm thanh"
            style="
                position: absolute; top: 14px; right: 14px; 
                width: 38px; height: 38px;
                background: rgba(15, 23, 42, 0.88); 
                backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px);
                color: #ffffff; border-radius: 50%; 
                border: 1.5px solid rgba(255, 255, 255, 0.25); 
                box-shadow: 0 8px 25px rgba(0,0,0,0.6); 
                display: flex; align-items: center; justify-content: center; z-index: 25; 
                cursor: pointer; user-select: none; padding: 0;
                transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
            "
        >
            <span id="aphimTvcSoundIcon" style="display: flex; align-items: center; justify-content: center;">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fbbf24" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
                    <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"></path>
                </svg>
            </span>
        </button>

        <!-- Bottom Left Click CTA Button (SC88 Energy Gradient Palette) -->
        <a 
            href="${TVC_TARGET_URL}" 
            target="_blank" 
            rel="noopener noreferrer nofollow" 
            id="aphimTvcCtaBtn"
            style="
                position: absolute; bottom: 14px; left: 14px; 
                background: linear-gradient(135deg, #ea580c 0%, #f97316 50%, #f59e0b 100%); 
                color: #ffffff; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
                font-weight: 800; font-size: 13px; letter-spacing: 0.3px;
                padding: 6px 14px 6px 8px; border-radius: 9999px; 
                border: 1.5px solid rgba(255, 255, 255, 0.45); 
                box-shadow: 0 8px 25px rgba(234, 88, 12, 0.55), 0 0 15px rgba(245, 158, 11, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.4); 
                text-decoration: none; display: flex; align-items: center; gap: 8px; z-index: 20; 
                transition: transform 0.22s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.22s ease, filter 0.2s ease;
                cursor: pointer; user-select: none;
            "
            onmouseover="this.style.transform='translateY(-2px) scale(1.05)'; this.style.filter='brightness(1.1)'; this.style.boxShadow='0 12px 32px rgba(234, 88, 12, 0.75), 0 0 25px rgba(245, 158, 11, 0.6)';"
            onmouseout="this.style.transform='translateY(0) scale(1.0)'; this.style.filter='brightness(1.0)'; this.style.boxShadow='0 8px 25px rgba(234, 88, 12, 0.55), 0 0 15px rgba(245, 158, 11, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.4)';"
        >
            <span style="display: flex; align-items: center; justify-content: center; width: 22px; height: 22px; border-radius: 50%; background: #ffffff; color: #ea580c; box-shadow: 0 2px 6px rgba(0,0,0,0.3); flex-shrink: 0;">
                <svg width="10" height="10" viewBox="0 0 24 24" fill="#ea580c" stroke="#ea580c" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-left: 1.5px;"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>
            </span>
            <span style="color: #ffffff; text-shadow: 0 1px 3px rgba(0,0,0,0.35);">Khám Phá Ngay</span>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M12 5l7 7-7 7"/></svg>
        </a>

        <!-- Bottom Right Skip Countdown Button (Trong Suốt theo yêu cầu) -->
        <div 
            id="aphimTvcSkipBtn" 
            style="
                position: absolute; bottom: 14px; right: 14px; 
                background: rgba(0, 0, 0, 0.22); 
                backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
                color: #ffffff; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
                font-weight: 600; font-size: 12.5px; letter-spacing: 0.2px;
                padding: 6.5px 16px; border-radius: 9999px; 
                border: 1px solid rgba(255, 255, 255, 0.3); 
                box-shadow: 0 4px 20px rgba(0,0,0,0.35); 
                display: flex; align-items: center; justify-content: center; z-index: 20; 
                cursor: not-allowed; user-select: none;
                text-shadow: 0 1px 4px rgba(0,0,0,0.9);
                transition: all 0.25s cubic-bezier(0.16, 1, 0.3, 1);
            "
        >
            <span id="aphimTvcSkipText">Có thể bỏ qua sau <strong style="display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: 50%; background: rgba(245, 158, 11, 0.25); border: 1px solid #f59e0b; color: #fbbf24; font-weight: 800; font-size: 12.5px; margin: 0 3px;">5</strong>s</span>
        </div>
    `;

    overlay.insertBefore(videoEl, overlay.firstChild);
    playerContainer.appendChild(overlay);

    const skipBtn = overlay.querySelector('#aphimTvcSkipBtn');
    const skipText = overlay.querySelector('#aphimTvcSkipText');
    const soundBtn = overlay.querySelector('#aphimTvcSoundBtn');
    const soundIcon = overlay.querySelector('#aphimTvcSoundIcon');

    function updateSoundUi(isMuted) {
        if (!soundBtn || !soundIcon) return;
        if (isMuted) {
            soundBtn.style.background = 'rgba(239, 68, 68, 0.92)';
            soundBtn.style.borderColor = 'rgba(255, 255, 255, 0.8)';
            soundBtn.style.boxShadow = '0 0 20px rgba(239, 68, 68, 0.7)';
            soundIcon.innerHTML = `
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
                    <line x1="23" y1="9" x2="17" y2="15"></line>
                    <line x1="17" y1="9" x2="23" y2="15"></line>
                </svg>
            `;
        } else {
            soundBtn.style.background = 'rgba(15, 23, 42, 0.88)';
            soundBtn.style.borderColor = 'rgba(255, 255, 255, 0.25)';
            soundBtn.style.boxShadow = '0 8px 25px rgba(0,0,0,0.6)';
            soundIcon.innerHTML = `
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fbbf24" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
                    <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"></path>
                </svg>
            `;
        }
    }

    if (soundBtn) {
        soundBtn.onclick = (e) => {
            e.stopPropagation();
            videoEl.muted = !videoEl.muted;
            if (!videoEl.muted) videoEl.volume = 1.0;
            updateSoundUi(videoEl.muted);
        };
    }

    let countdown = 5;
    let countdownInterval = null;
    let finished = false;

    function abortTvcOverlayOnly() {
        finished = true;
        window._isTvcActive = false;
        if (countdownInterval) {
            clearInterval(countdownInterval);
            countdownInterval = null;
        }
        if (window._aphimTvcCountdownInterval) {
            clearInterval(window._aphimTvcCountdownInterval);
            window._aphimTvcCountdownInterval = null;
        }
        try {
            if (videoEl) {
                videoEl.pause();
                videoEl.removeAttribute('src');
                videoEl.load();
            }
        } catch (e) {}
        _tvcPreloadedVideo = null;
        if (overlay && overlay.parentElement) {
            overlay.remove();
        }
        if (window._aphimCleanupTvc === abortTvcOverlayOnly) {
            window._aphimCleanupTvc = null;
        }
    }
    window._aphimCleanupTvc = abortTvcOverlayOnly;

    function cleanupAndFinish() {
        if (finished) return;
        finished = true;
        window._isTvcActive = false;
        if (currentMovie && currentMovie.slug) {
            try {
                sessionStorage.setItem("aphim_tvc_seen_" + currentMovie.slug, Date.now().toString());
                sessionStorage.setItem("aphim_active_playing_" + currentMovie.slug, "true");
            } catch (e) {}
        }
        if (countdownInterval) {
            clearInterval(countdownInterval);
            countdownInterval = null;
        }
        if (window._aphimTvcCountdownInterval) {
            clearInterval(window._aphimTvcCountdownInterval);
            window._aphimTvcCountdownInterval = null;
        }
        try {
            if (videoEl) {
                videoEl.pause();
                videoEl.removeAttribute('src');
                videoEl.load();
            }
        } catch (e) {}
        _tvcPreloadedVideo = null;
        if (overlay && overlay.parentElement) {
            overlay.remove();
        }
        if (window._aphimCleanupTvc === abortTvcOverlayOnly) {
            window._aphimCleanupTvc = null;
        }

        // ⚡ Nếu đang chờ mở Iframe Embed nguyên bản (vd SofaFlix Kiểu 1) -> mở iframe ngay khi TVC kết thúc (0 trùng âm thanh!)
        if (window._aphimPendingEmbedUrl) {
            const pendingUrl = window._aphimPendingEmbedUrl;
            window._aphimPendingEmbedUrl = null;
            if (typeof window._aphimMountNativeEmbedIframe === 'function') {
                window._aphimMountNativeEmbedIframe(pendingUrl);
            } else {
                initializePlayer(currentEpisode);
            }
            if (typeof onFinished === 'function') onFinished();
            return;
        }

        // ⚡ INSTANT UNMUTE & 0MS SEAMLESS TRANSITION TO MAIN MOVIE STREAM
        const mainVideo = document.getElementById('videoPlayer') || window.player;
        if (mainVideo && typeof mainVideo.play === 'function') {
            const targetVol = (typeof window._aphimUserVolume === 'number' && window._aphimUserVolume > 0 && window._aphimUserVolume <= 1)
                ? window._aphimUserVolume
                : 0.9;
            if (!window._aphimUserMuted) {
                mainVideo.muted = false;
                mainVideo.volume = targetVol;
            }

            // Kiểm tra tiến độ xem trước đó
            try {
                const progress = safeGetWatchProgress(currentMovie?.slug, currentEpisode?.slug);
                const shouldResume = progress && progress.currentTime > 5 && !progress.completed &&
                                     (!progress.duration || (progress.duration - progress.currentTime > 15 && (progress.currentTime / progress.duration) < 0.95));

                if (shouldResume && Math.abs((mainVideo.currentTime || 0) - progress.currentTime) > 3) {
                    mainVideo.currentTime = progress.currentTime;
                } else if (!shouldResume && mainVideo.currentTime > 1.2) {
                    // Chỉ tua về 0 nếu video đã trôi qua > 1.2s; tránh ép gán currentTime = 0 khi đang ở 0s làm flush MSE buffer & abort segment
                    mainVideo.currentTime = 0;
                }
            } catch (e) {
                if (mainVideo.currentTime > 1.2) mainVideo.currentTime = 0;
            }

            safePlayVideoElement(mainVideo, { label: 'tvc-finish' });

            if (typeof window._aphimSetBufferingSpinner === 'function') {
                window._aphimSetBufferingSpinner(mainVideo.readyState < 3);
            }

            // Cập nhật UI âm lượng và icon đồng bộ
            if (typeof window._aphimSyncVolumeAndBanner === 'function') {
                try { window._aphimSyncVolumeAndBanner(); } catch (_) {}
            } else {
                const volIcon = document.getElementById('aphim-icon-volume');
                const volSlider = document.getElementById('aphim-volume-slider');
                if (volIcon) volIcon.setAttribute('data-vol-state', mainVideo.muted ? 'muted' : (mainVideo.volume < 0.5 ? 'low' : 'high'));
                if (volSlider) volSlider.value = mainVideo.muted ? 0 : mainVideo.volume;
            }
        } else {
            // Fallback nếu player chưa khởi tạo
            initializePlayer(currentEpisode);
        }

        if (typeof onFinished === 'function') {
            onFinished();
        }
    }

    videoEl.onclick = () => {
        if (videoEl.muted) {
            videoEl.muted = false;
            videoEl.volume = 1.0;
            updateSoundUi(false);
        } else {
            window.open(TVC_TARGET_URL, '_blank', 'noopener,noreferrer');
        }
    };

    videoEl.muted = false;
    videoEl.volume = 1.0;
    const playPromise = videoEl.play();
    if (playPromise !== undefined) {
        playPromise.then(() => {
            updateSoundUi(false);
        }).catch((err) => {
            console.warn('Autoplay unmuted blocked by browser policy, fallback to muted:', err);
            videoEl.muted = true;
            updateSoundUi(true);
            videoEl.play().catch(() => {});
        });
    }

    if (window._aphimTvcCountdownInterval) {
        clearInterval(window._aphimTvcCountdownInterval);
        window._aphimTvcCountdownInterval = null;
    }
    countdownInterval = setInterval(() => {
        countdown--;
        if (countdown > 0) {
            if (skipText) skipText.innerHTML = `Có thể bỏ qua sau <strong style="display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: 50%; background: rgba(245, 158, 11, 0.25); border: 1px solid #f59e0b; color: #fbbf24; font-weight: 800; font-size: 12.5px; margin: 0 3px;">${countdown}</strong>s`;
        } else {
            clearInterval(countdownInterval);
            countdownInterval = null;
            window._aphimTvcCountdownInterval = null;
            if (skipBtn) {
                skipBtn.style.cursor = 'pointer';
                skipBtn.style.background = 'rgba(0, 0, 0, 0.28)';
                skipBtn.style.backdropFilter = 'blur(8px)';
                skipBtn.style.webkitBackdropFilter = 'blur(8px)';
                skipBtn.style.border = '1.5px solid rgba(239, 68, 68, 0.85)';
                skipBtn.style.boxShadow = '0 0 20px rgba(239, 68, 68, 0.45), inset 0 0 12px rgba(239, 68, 68, 0.2)';
                skipBtn.style.padding = '6px 14px 6px 16px';
                skipBtn.style.transform = 'scale(1.02)';
                skipBtn.innerHTML = `
                    <span style="font-weight: 800; font-size: 13px; color: #ffffff; letter-spacing: 0.2px; text-shadow: 0 1px 4px rgba(0,0,0,0.9);">Bỏ qua quảng cáo</span>
                    <span id="aphimTvcSkipBadge" style="
                        display: flex; align-items: center; justify-content: center;
                        width: 22px; height: 22px; border-radius: 50%;
                        background: #ffffff; color: #dc2626;
                        box-shadow: 0 2px 8px rgba(0,0,0,0.3);
                        flex-shrink: 0; margin-left: 8px;
                        transition: transform 0.22s cubic-bezier(0.16, 1, 0.3, 1);
                    ">
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#dc2626" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round">
                            <line x1="18" y1="6" x2="6" y2="18"></line>
                            <line x1="6" y1="6" x2="18" y2="18"></line>
                        </svg>
                    </span>
                `;
                skipBtn.onmouseover = () => {
                    skipBtn.style.transform = 'translateY(-2px) scale(1.06)';
                    skipBtn.style.background = 'rgba(239, 68, 68, 0.35)';
                    skipBtn.style.borderColor = '#ffffff';
                    skipBtn.style.boxShadow = '0 0 28px rgba(239, 68, 68, 0.8), inset 0 0 15px rgba(239, 68, 68, 0.3)';
                    const badge = skipBtn.querySelector('#aphimTvcSkipBadge');
                    if (badge) badge.style.transform = 'rotate(90deg) scale(1.1)';
                };
                skipBtn.onmouseout = () => {
                    skipBtn.style.transform = 'translateY(0) scale(1.02)';
                    skipBtn.style.background = 'rgba(0, 0, 0, 0.28)';
                    skipBtn.style.borderColor = 'rgba(239, 68, 68, 0.85)';
                    skipBtn.style.boxShadow = '0 0 20px rgba(239, 68, 68, 0.45), inset 0 0 12px rgba(239, 68, 68, 0.2)';
                    const badge = skipBtn.querySelector('#aphimTvcSkipBadge');
                    if (badge) badge.style.transform = 'rotate(0deg) scale(1.0)';
                };
                skipBtn.onclick = (e) => {
                    e.stopPropagation();
                    cleanupAndFinish();
                };
            }
        }
    }, 580); // ⚡ Đếm ngược 5s trôi nhanh trong 2.9s giúp user bỏ qua quảng cáo siêu tốc mà đối tác vẫn thấy đủ 5s
    window._aphimTvcCountdownInterval = countdownInterval;

    videoEl.addEventListener('ended', cleanupAndFinish);
    videoEl.addEventListener('error', (err) => {
        console.warn('⚠️ TVC Video error, proceeding to main stream...', err);
        cleanupAndFinish();
    });
}

// ⚡ Global callback: Song song phát TVC & nạp ngầm luồng video phim (0ms delay khi bỏ qua)
window.startActualPlayback = function () {
    if (_isInitializingPlayer || window._aphimStartingPlayback) return;
    window._aphimStartingPlayback = true;
    setTimeout(() => { window._aphimStartingPlayback = false; }, 900);

    if (shouldAutoResumePlayback(currentMovie, currentEpisode)) {
        window._isTvcActive = false;
        initializePlayer(currentEpisode);
        return;
    }
    window._isTvcActive = false;
    try {
        initializePlayer(currentEpisode);
    } catch (e) {
        console.warn('Lỗi khởi tạo player:', e);
    }
};

function getLangTag(server, movie) {
    const raw = (server.original_server_name || server.server_name || '').toLowerCase();
    if (raw.includes('song ngữ') || raw.includes('song ngu') || raw.includes('bilingual')) return 'Song Ngữ';
    if (raw.includes('thuyết minh') || raw.includes('thuyet minh')) return 'Thuyết Minh';
    if (raw.includes('lồng tiếng') || raw.includes('long tieng')) return 'Lồng Tiếng';
    if (raw.includes('vietsub')) return 'Vietsub';
    if (movie && movie.lang) {
        const mLang = movie.lang.toLowerCase();
        if (mLang.includes('thuyết minh') || mLang.includes('thuyet minh')) return 'Thuyết Minh';
        if (mLang.includes('lồng tiếng') || mLang.includes('long tieng')) return 'Lồng Tiếng';
    }
    return 'Vietsub';
}

// Render server list grouped by language (Exact Screenshot 1 design & color fill)
// ⚡ Markup được sinh bởi /js/watch-early-render.js (ApWatchEarlyRender.renderServers):
//    file đó được nạp bằng `defer` TRƯỚC watch.js nên luôn sẵn sàng ở đây, đồng thời
//    cho phép trang render danh sách máy chủ NGAY khi HTML parse xong (không phải chờ
//    hls.js / lottie / watch.js). Giữ 1 nguồn markup duy nhất ⇒ không lo lệch UI.
function renderServerList(episodes) {
    if (!episodes || episodes.length === 0) return;

    if (window.ApWatchEarlyRender && typeof window.ApWatchEarlyRender.renderServers === 'function') {
        window.ApWatchEarlyRender.renderServers(episodes, currentServerIndex, currentMovie);
        return;
    }

    __legacyRenderServerList_UNUSED(episodes);
}

// eslint-disable-next-line no-unused-vars
function __legacyRenderServerList_UNUSED(episodes) {
    if (!episodes || episodes.length === 0) return;

    const container = document.getElementById('server-list');
    if (!container) return;

    episodes.forEach((s, idx) => {
        if (!s.original_server_name) s.original_server_name = s.server_name;
    });

    // Group servers by language category
    const groups = {};
    episodes.forEach((server, index) => {
        const langTag = getLangTag(server, currentMovie);
        let category = 'Vietsub';
        if (langTag === 'Song Ngữ') {
            category = 'Song Ngữ';
        } else if (langTag.toLowerCase().includes('thuyết minh') || langTag.toLowerCase().includes('thuyet minh')) {
            category = 'Thuyết Minh';
        } else if (langTag.toLowerCase().includes('lồng tiếng') || langTag.toLowerCase().includes('long tieng')) {
            category = 'Lồng Tiếng';
        }

        if (!groups[category]) groups[category] = [];
        groups[category].push({ server, index, langTag });
    });

    // Render HTML for each group row
    const groupOrder = ['Song Ngữ', 'Vietsub', 'Thuyết Minh', 'Lồng Tiếng', 'Khác'];
        let html = '';

        groupOrder.forEach(category => {
            let items = groups[category];
            if (!items || items.length === 0) return;

            let catSlug = category === 'Song Ngữ'
                ? 'song-ngu'
                : (category === 'Vietsub'
                    ? 'vietsub'
                    : (category === 'Thuyết Minh'
                        ? 'thuyet-minh'
                        : (category === 'Lồng Tiếng' ? 'long-tieng' : 'khac')));

            let categoryTag = category === 'Song Ngữ'
                ? '<span class="server-cat-tag server-cat-tag-song-ngu">文A</span>'
                : category === 'Vietsub'
                    ? '<span class="server-cat-tag server-cat-tag-vietsub">CC</span>'
                    : category === 'Thuyết Minh'
                        ? '<span class="server-cat-tag server-cat-tag-thuyet-minh">TM</span>'
                        : '<span class="server-cat-tag server-cat-tag-long-tieng">LT</span>';

            let buttonsInGroup = items.map(item => {
                let server = item.server;
                let index = item.index;
                let isActive = index === currentServerIndex;
                let totalEps = server.server_data ? server.server_data.length : 0;
                // 📱 Mobile: badge chỉ hiện số tập (gọn để vừa 3 nhãn/hàng); desktop giữ nguyên "N tập"
                let epText = totalEps === 1 ? 'Full' : `${totalEps} tập`;

                let isSongNgu = category === 'Song Ngữ';
                let isFirstInGroup = items[0].index === index;
                let groupSubIndex = items.findIndex(it => it.index === index);
                let rawTitle = stripThirdPartySiteTag(server.original_server_name || server.server_name || '');
                let hasExplicitCdnLabel = /\((?:ViCDN|VP|VIP Fast|NguonC)\)|\b4K\b/i.test(rawTitle);
                let isExternalEmbedSrv = Boolean(server.prefer_embed === true || server.is_sofaflix || hasExplicitCdnLabel);
                let displayTitle = isSongNgu
                    ? (rawTitle.toLowerCase().includes('song ngữ') ? rawTitle : (items.length > 1 ? (isFirstInGroup ? 'Song Ngữ' : `Song Ngữ #${groupSubIndex + 1}`) : 'Song Ngữ'))
                    : ((isExternalEmbedSrv && hasExplicitCdnLabel)
                        ? rawTitle
                        : (items.length > 1 ? (isFirstInGroup ? `${category} (Chính)` : `${category} #${groupSubIndex + 1}`) : category));

                const sourceAttr = server.prefer_embed === true ? ' data-source="embed"' : (server.is_sofaflix ? ' data-source="sofaflix"' : '');

                if (isSongNgu) {
                    return `
                        <button onclick="changeServer(${index})"
                            data-category="${category}"${sourceAttr}
                            class="select-none server-tab-btn server-cat-song-ngu${isActive ? ' active' : ''}">
                            <span class="server-tab-prefix">文A</span>
                            <span class="server-tab-title">${displayTitle}</span>
                            <span class="server-tab-badge">
                                <span class="server-tab-count">${totalEps === 1 ? '1' : totalEps}</span>
                            </span>
                        </button>
                    `;
                }

                return `
                    <button onclick="changeServer(${index})"
                        data-category="${category}"${sourceAttr}
                        class="select-none server-tab-btn server-cat-${catSlug}${isActive ? ' active' : ''}">
                        <span class="server-tab-title">${displayTitle}</span>
                        <span class="server-tab-badge">
                            <span class="server-tab-dot"></span>
                            <span class="server-tab-count">${epText}</span>
                        </span>
                    </button>
                `;
            }).join('');

            html += `
                <div class="server-group-row server-group-${catSlug}">
                    <div class="server-group-label server-group-label-${catSlug}">
                        ${categoryTag}
                        <span class="server-group-name">${category}</span>
                    </div>
                    <div class="server-buttons-wrap">
                        ${buttonsInGroup}
                    </div>
                </div>
            `;
        });

        container.innerHTML = html;
    container.className = "w-full space-y-2";
    if (typeof updateMobileSongNguVisibility === 'function') updateMobileSongNguVisibility();
}

// Toggle Rút gọn episodes grid view
window.toggleRutGonEpisodes = function (isRutGon) {
    const container = document.getElementById('episode-list');
    if (!container) return;
    if (isRutGon) {
        container.style.maxHeight = '110px';
        container.style.overflowY = 'auto';
    } else {
        container.style.maxHeight = 'none';
        container.style.overflowY = 'visible';
    }
};

window.changeServer = function (index) {
    if (!currentMovie || !currentMovie.episodes || index < 0 || index >= currentMovie.episodes.length) return;
    if (index === currentServerIndex) return;

    // 🧹 Nếu người dùng chủ động đổi máy chủ khi TVC đang chạy -> dọn sạch overlay TVC & khôi phục âm thanh cho phim chính
    _aphimForceCleanupTvc({ restoreAudio: true });

    // Từ đây người dùng ĐÃ tự chọn máy chủ → merge nguồn phụ không được tự ý nhảy luồng nữa
    _userPickedServer = true;

    currentServerIndex = index;
    window.currentServerIndex = index;
    window.requestedServerIndex = index;

    // Cập nhật biến thể theo đúng máy chủ được chọn (Song Ngữ là trình phát riêng, Vietsub là trình phát riêng)
    const pickedSrv = currentMovie.episodes[index];
    const pickedName = (pickedSrv?.server_name || pickedSrv?.original_server_name || '').toLowerCase();
    if (pickedName.includes('song ngữ') || pickedName.includes('song ngu') || pickedName.includes('bilingual')) {
        requestedVariant = 'song-ngu';
    } else if (pickedName.includes('thuyết minh')) {
        requestedVariant = 'thuyet-minh';
    } else if (pickedName.includes('lồng tiếng')) {
        requestedVariant = 'long-tieng';
    } else {
        requestedVariant = 'vietsub';
    }

    // Khi người dùng chủ động chọn server, xóa vết các server lỗi trước đó để thử lại
    if (window._failedServersForEpisode) {
        window._failedServersForEpisode.clear();
    }
    if (window._failedStreamUrlsForEpisode) {
        window._failedStreamUrlsForEpisode.clear();
    }
    if (window._proxyTriedUrlsForEpisode) {
        window._proxyTriedUrlsForEpisode.clear();
    }
    if (window._directTriedUrlsForEpisode) {
        window._directTriedUrlsForEpisode.clear();
    }
    if (window._failedSongNguUrls) {
        window._failedSongNguUrls.clear();
    }
    if (player && typeof player.currentTime === 'number' && player.currentTime > 1) {
        window._aphimSeamlessResumeSec = player.currentTime;
    }

    // Lưu máy chủ người dùng chọn (cả type, name và index) vào localStorage để khi tải lại không bị nhảy
    try {
        if (currentMovie && currentMovie.slug) {
            saveServerPreference(currentMovie.slug, index, currentMovie.episodes[index]);
        }
    } catch (e) { }

    // Tìm tập tương ứng bên server mới bằng pickEpisodeForServer (tránh lệch "15" vs "Tập 15" nhảy về Tập 1)
    const nextSrv = currentMovie.episodes[currentServerIndex];
    currentEpisode = pickEpisodeForServer(nextSrv, currentEpisode) || (nextSrv.server_data && nextSrv.server_data[0]) || currentEpisode;

    // Cập nhật URL chuẩn SEO với biến thể ngôn ngữ
    updateWatchUrlState(currentMovie, currentEpisode, currentServerIndex);

    renderServerList(currentMovie.episodes);
    renderEpisodeList(currentMovie.episodes);

    // Nếu đang xem thì tự động đổi luồng video ngay lập tức trong user-gesture để Safari mobile không chặn autoplay
    if (player && !player.paused) {
        showSeekOverlay(`Đang tải máy chủ: ${currentMovie.episodes[index].server_name}...`);
    }
    _isInitializingPlayer = false;
    initializePlayer(currentEpisode);
    if (typeof updateMobileSongNguVisibility === 'function') updateMobileSongNguVisibility();
};

// Biến toàn cục cho search/sort
window.episodeSearchTerm = window.episodeSearchTerm || '';
window.episodeSortOrder = window.episodeSortOrder || 'asc';

// 🌟 THỦ THUẬT SÁNG KIẾN: Quét toàn bộ máy chủ để gộp tất cả các tập phim khả dụng
// Khử trùng triệt để số tập (ví dụ "1" và "01" là cùng 1 tập), tự động bù tập mới nhất (Tập 12).
function getUnifiedEpisodesForDisplay(episodes, currentIdx) {
    if (!episodes || !episodes.length) return [];

    // Nạp trước M3U8 cho toàn bộ VSMOV nếu có
    episodes.forEach(s => {
        if (s && Array.isArray(s.server_data)) {
            s.server_data.forEach(enrichEpisodeLinks);
        }
    });

    const activeServer = episodes[currentIdx] || episodes[0] || {};
    const serverData = Array.isArray(activeServer.server_data) ? activeServer.server_data : [];
    
    const epMap = new Map();
    const customMap = new Map();

    function registerEpisode(ep, borrowedIdx, isFromActiveServer) {
        if (!ep) return;
        enrichEpisodeLinks(ep);
        const quality = getEpisodeQuality(ep);
        const rawName = String(ep.name || '').trim();
        const rawSlug = String(ep.slug || '').replace(/^tap-/, '').trim();

        // Trích xuất số tập (ví dụ "01" -> 1, "1" -> 1, "Tập 01" -> 1)
        const matchNum = (rawName + ' ' + rawSlug).match(/\b0*(\d+)\b/);
        const epNum = matchNum ? parseInt(matchNum[1], 10) : null;

        if (epNum !== null && !isNaN(epNum)) {
            const existing = epMap.get(epNum);
            if (!existing) {
                epMap.set(epNum, {
                    ep: { ...ep, _epNumber: epNum, _borrowedServerIndex: borrowedIdx },
                    quality: quality,
                    isFromActive: isFromActiveServer
                });
            } else {
                // Nếu tập hiện tại bị chặn (streamc.xyz trả 403) hoặc tập mới có chất lượng cao hơn (m3u8), nâng cấp ngay!
                if (quality > existing.quality && (!existing.isFromActive || existing.quality <= 1)) {
                    epMap.set(epNum, {
                        ep: { ...ep, _epNumber: epNum, _borrowedServerIndex: borrowedIdx },
                        quality: quality,
                        isFromActive: false
                    });
                }
            }
        } else {
            const customKey = (rawName || rawSlug).toLowerCase();
            const existing = customMap.get(customKey);
            if (!existing) {
                customMap.set(customKey, {
                    ep: { ...ep, _epNumber: 999999, _borrowedServerIndex: borrowedIdx },
                    quality: quality,
                    isFromActive: isFromActiveServer
                });
            } else {
                if (quality > existing.quality && (!existing.isFromActive || existing.quality <= 1)) {
                    customMap.set(customKey, {
                        ep: { ...ep, _epNumber: 999999, _borrowedServerIndex: borrowedIdx },
                        quality: quality,
                        isFromActive: false
                    });
                }
            }
        }
    }

    // 1. Nạp các tập của máy chủ hiện tại trước
    serverData.forEach(ep => registerEpisode(ep, undefined, true));

    // 2. Nạp thêm các tập mượn từ các máy chủ khác (ưu tiên máy chủ chất lượng cao m3u8 trước)
    const otherServerIndices = [];
    for (let sIdx = 0; sIdx < episodes.length; sIdx++) {
        if (sIdx !== currentIdx) otherServerIndices.push(sIdx);
    }
    otherServerIndices.sort((a, b) => serverLinkQuality(episodes[b]) - serverLinkQuality(episodes[a]));

    otherServerIndices.forEach(sIdx => {
        const s = episodes[sIdx];
        const sList = (s && Array.isArray(s.server_data)) ? s.server_data : [];
        for (let j = 0; j < sList.length; j++) {
            registerEpisode(sList[j], sIdx, false);
        }
    });

    const unified = [
        ...Array.from(epMap.values()).map(x => x.ep),
        ...Array.from(customMap.values()).map(x => x.ep)
    ];

    // 3. Sắp xếp chuẩn xác theo số tập tăng dần: 1, 2, 3 ... 12
    unified.sort((a, b) => {
        if (a._epNumber !== b._epNumber) return a._epNumber - b._epNumber;
        return 0;
    });

    return unified;
}
window.getUnifiedEpisodesForDisplay = getUnifiedEpisodesForDisplay;

// Render episode list (fast in-place .active swap when server/filter unchanged — zero 100-button innerHTML thrash)
function _applyEpisodeBtnStyle(btn, isActive) {
    if (!btn) return;
    if (isActive) {
        btn.classList.add('active', 'hover:brightness-105');
        btn.classList.remove('hover:bg-[#2a2e42]', 'hover:text-white');
        btn.style.cssText = 'background-color: #fcd576; color: #000000; font-weight: 800; border: none; border-radius: 8px; padding: 8px 14px; font-size: 13.5px; min-height: 38px; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; box-shadow: 0 4px 12px rgba(252, 211, 118, 0.3); text-decoration: none; touch-action: manipulation; -webkit-tap-highlight-color: transparent; user-select: none;';
    } else {
        btn.classList.remove('active', 'hover:brightness-105');
        btn.classList.add('hover:bg-[#2a2e42]', 'hover:text-white');
        btn.style.cssText = 'background-color: #202332; color: #e2e8f0; font-weight: 600; border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 8px; padding: 8px 14px; font-size: 13.5px; min-height: 38px; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; text-decoration: none; touch-action: manipulation; -webkit-tap-highlight-color: transparent; user-select: none;';
    }
}

function renderEpisodeList(episodes) {
    if (!episodes || episodes.length === 0) return;

    const container = document.getElementById('episode-list') || document.querySelector('.grid.grid-cols-2');
    if (!container) return;

    const unifiedEpisodes = getUnifiedEpisodesForDisplay(episodes, currentServerIndex);

    // Update dynamic episode count indicator
    const episodeCountEl = document.getElementById('episode-count');
    const nextCountText = `(${unifiedEpisodes.length} TẬP)`;
    if (episodeCountEl && episodeCountEl.textContent !== nextCountText) {
        episodeCountEl.textContent = nextCountText;
    }

    // --- SEARCH & SORT LOGIC ---
    const searchContainer = document.getElementById('episode-search-container');
    if (searchContainer) {
        searchContainer.style.display = unifiedEpisodes.length > 0 ? 'flex' : 'none';
    }

    let displayEpisodes = [...unifiedEpisodes];
    if (window.episodeSearchTerm) {
        const term = window.episodeSearchTerm.toLowerCase();
        displayEpisodes = displayEpisodes.filter(ep => ep.name.toLowerCase().includes(term));
    }
    if (window.episodeSortOrder === 'desc') {
        displayEpisodes.reverse();
    }

    const firstSlug = displayEpisodes.length ? (displayEpisodes[0].slug || '') : '';
    const lastSlug = displayEpisodes.length ? (displayEpisodes[displayEpisodes.length - 1].slug || '') : '';
    const renderKey = `${currentServerIndex}|${displayEpisodes.length}|${window.episodeSearchTerm || ''}|${window.episodeSortOrder || 'asc'}|${firstSlug}|${lastSlug}`;
    const curEpNum = currentEpisode ? parseInt(String(currentEpisode.name || currentEpisode.slug || '').replace(/[^0-9]/g, ''), 10) : null;
    const curCleanSlug = currentEpisode && currentEpisode.slug ? currentEpisode.slug.replace(/^tap-/, '') : '';

    // ⚡ Fast path: cùng danh sách tập (chỉ đổi tập đang phát) -> đổi class .active tại chỗ O(1) không rebuild innerHTML!
    if (container._aphimEpRenderKey === renderKey && container.children.length === displayEpisodes.length && displayEpisodes.length > 0) {
        const prevActive = container.querySelector('button.active');
        let nextActive = null;
        for (let i = 0; i < container.children.length; i++) {
            const btn = container.children[i];
            const bNum = btn.dataset.epNum ? parseInt(btn.dataset.epNum, 10) : NaN;
            const bSlug = btn.dataset.epCleanSlug || '';
            if ((!isNaN(curEpNum) && !isNaN(bNum) && bNum === curEpNum) || (curCleanSlug && bSlug === curCleanSlug)) {
                nextActive = btn;
                break;
            }
        }
        if (prevActive && prevActive !== nextActive) _applyEpisodeBtnStyle(prevActive, false);
        if (nextActive && nextActive !== prevActive) _applyEpisodeBtnStyle(nextActive, true);
        if (typeof updateEpisodeNavButtons === 'function') updateEpisodeNavButtons();
        if (nextActive) {
            requestAnimationFrame(() => {
                container.scrollTop = nextActive.offsetTop - container.offsetTop - (container.clientHeight / 2) + (nextActive.clientHeight / 2);
            });
        }
        return;
    }

    container._aphimEpRenderKey = renderKey;
    container.innerHTML = displayEpisodes.map(ep => {
        const epCleanSlug = (ep.slug || '').replace(/^tap-/, '');
        const isActive = currentEpisode && (
            (ep._epNumber && !isNaN(curEpNum) && ep._epNumber === curEpNum) ||
            (curCleanSlug && epCleanSlug === curCleanSlug)
        );

        let epLabel = '';
        if (ep._epNumber && ep._epNumber < 99999) {
            epLabel = `Tập ${ep._epNumber}`;
        } else {
            let n = (ep.name || '').trim();
            if (n.toLowerCase() === 'full' || n.toLowerCase() === 'tập full') epLabel = 'Tập FULL';
            else epLabel = n.toLowerCase().startsWith('tập') ? n : `Tập ${n}`;
        }

        const safeSlug = String(ep.slug || '').replace(/'/g, "\\'");
        const epNumAttr = (ep._epNumber && ep._epNumber < 99999) ? ` data-ep-num="${ep._epNumber}"` : '';

        if (isActive) {
            return `
                <button type="button" onclick="changeEpisode('${safeSlug}')" data-ep-clean-slug="${epCleanSlug}"${epNumAttr}
                    style="background-color: #fcd576; color: #000000; font-weight: 800; border: none; border-radius: 8px; padding: 8px 14px; font-size: 13.5px; min-height: 38px; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; box-shadow: 0 4px 12px rgba(252, 211, 118, 0.3); text-decoration: none; touch-action: manipulation; -webkit-tap-highlight-color: transparent; user-select: none;"
                    class="ep-grid-btn active hover:brightness-105 transition-colors w-full">
                    <span>${epLabel}</span>
                </button>
            `;
        } else {
            return `
                <button type="button" onclick="changeEpisode('${safeSlug}')" data-ep-clean-slug="${epCleanSlug}"${epNumAttr}
                    style="background-color: #202332; color: #e2e8f0; font-weight: 600; border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 8px; padding: 8px 14px; font-size: 13.5px; min-height: 38px; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; text-decoration: none; touch-action: manipulation; -webkit-tap-highlight-color: transparent; user-select: none;"
                    class="ep-grid-btn hover:bg-[#2a2e42] hover:text-white transition-colors w-full">
                    <span>${epLabel}</span>
                </button>
            `;
        }
    }).join('');

    container.className = "grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-3 w-full";

    // Dynamically update under-player control bar navigation buttons
    if (typeof updateEpisodeNavButtons === 'function') {
        updateEpisodeNavButtons();
    }

    // ⚡ Touch Drag vs Click Safety Protection on Mobile:
    // Ngăn chặn 100% tình trạng vuốt/lướt danh sách tập bị kích hoạt nhầm sự kiện click vào tập phim & giữ cuộn mượt 60-120fps
    if (container && !container.hasAttribute('data-touch-guard-bound')) {
        container.setAttribute('data-touch-guard-bound', 'true');
        let touchStartY = 0;
        let touchStartX = 0;
        let isTouchDragging = false;

        container.addEventListener('touchstart', (e) => {
            if (e.touches.length === 1) {
                touchStartY = e.touches[0].clientY;
                touchStartX = e.touches[0].clientX;
                isTouchDragging = false;
            }
        }, { passive: true });

        container.addEventListener('touchmove', (e) => {
            if (e.touches.length === 1) {
                const dy = Math.abs(e.touches[0].clientY - touchStartY);
                const dx = Math.abs(e.touches[0].clientX - touchStartX);
                if (dy > 14 || dx > 14) {
                    isTouchDragging = true;
                }
            }
        }, { passive: true });

        container.addEventListener('click', (e) => {
            if (isTouchDragging) {
                e.preventDefault();
                e.stopImmediatePropagation();
                isTouchDragging = false;
                return;
            }
        }, true);
    }

    // Automatically scroll the active episode into view inside its parent container on next frame (zero layout jump)
    requestAnimationFrame(() => {
        const activeBtn = container.querySelector('button.active');
        if (activeBtn && container) {
            container.scrollTop = activeBtn.offsetTop - container.offsetTop - (container.clientHeight / 2) + (activeBtn.clientHeight / 2);
        }
    });
}

// ⚡ PRE-WARM NEXT EPISODE (N+1) AT >= 85% PLAYBACK OR COUNTDOWN — <200ms AUTO-NEXT TTFF
window._aphimPrewarmedEpKeys = window._aphimPrewarmedEpKeys || new Set();
async function prewarmNextEpisode(activeEp) {
    try {
        const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
        if (conn && (conn.saveData || conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g')) return;
        if (!currentMovie || !Array.isArray(currentMovie.episodes) || !currentMovie.episodes.length || !activeEp) return;

        const srv = currentMovie.episodes[currentServerIndex] || currentMovie.episodes[0];
        const serverData = (srv && Array.isArray(srv.server_data)) ? srv.server_data : [];
        if (serverData.length < 2) return;

        const curClean = String(activeEp.slug || '').replace(/^tap-/, '');
        const idx = serverData.findIndex(e => e && String(e.slug || '').replace(/^tap-/, '') === curClean);
        if (idx < 0 || idx >= serverData.length - 1) return;

        const nextEp = serverData[idx + 1];
        if (!nextEp) return;
        const prewarmKey = `${currentMovie.slug || ''}|${currentServerIndex}|${nextEp.slug || idx + 1}`;
        if (window._aphimPrewarmedEpKeys.has(prewarmKey)) return;
        window._aphimPrewarmedEpKeys.add(prewarmKey);

        enrichEpisodeLinks(nextEp);
        let m3u8Url = nextEp.link_m3u8;
        if (!m3u8Url || typeof m3u8Url !== 'string') return;
        if (m3u8Url.startsWith('http://')) m3u8Url = m3u8Url.replace('http://', 'https://');
        const isVsmov = /streamvsmov\.com\/stream\//i.test(m3u8Url);
        if (isVsmov && window.location.protocol !== 'https:' && !m3u8Url.includes('/api/proxy/m3u8')) {
            m3u8Url = `/api/proxy/m3u8?url=${encodeURIComponent(m3u8Url)}&force_proxy=1`;
        }

        const fetchOpts = { method: 'GET', credentials: 'omit', priority: 'low' };
        const res = await fetch(m3u8Url, fetchOpts).catch(() => null);
        if (!res || !res.ok) return;
        let playlistUrl = res.url || m3u8Url;
        let text = await res.text().catch(() => '');
        if (!text) return;

        // If master playlist -> fetch first media variant playlist
        if (text.includes('#EXT-X-STREAM-INF')) {
            const lines = text.split(/\r?\n/);
            let variantRel = '';
            for (let i = 0; i < lines.length; i++) {
                if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
                    for (let j = i + 1; j < lines.length; j++) {
                        const cand = lines[j].trim();
                        if (cand && !cand.startsWith('#')) { variantRel = cand; break; }
                    }
                    if (variantRel) break;
                }
            }
            if (variantRel) {
                const variantAbs = new URL(variantRel, playlistUrl).href;
                const vRes = await fetch(variantAbs, fetchOpts).catch(() => null);
                if (vRes && vRes.ok) {
                    playlistUrl = vRes.url || variantAbs;
                    text = await vRes.text().catch(() => '');
                }
            }
        }

        // Warm first media segment (1 segment only -> instant first frame on auto-next without wasting bandwidth)
        if (text && text.includes('#EXTINF')) {
            const lines = text.split(/\r?\n/);
            let segRel = '';
            for (let i = 0; i < lines.length; i++) {
                if (lines[i].startsWith('#EXTINF')) {
                    for (let j = i + 1; j < lines.length; j++) {
                        const cand = lines[j].trim();
                        if (cand && !cand.startsWith('#')) { segRel = cand; break; }
                    }
                    if (segRel) break;
                }
            }
            if (segRel) {
                const segAbs = new URL(segRel, playlistUrl).href;
                fetch(segAbs, fetchOpts).catch(() => {});
            }
        }

        // Warm external VTT subtitles (prioritize Vietnamese VTT track for Vietsub soft-sub, or lazy-warm VSMov embed endpoint)
        if (Array.isArray(nextEp.subtitles) && nextEp.subtitles.length > 0) {
            const viTrack = nextEp.subtitles.find(isVietnameseSubTrack);
            const warmList = viTrack
                ? [viTrack, ...nextEp.subtitles.filter(s => s !== viTrack).slice(0, 1)]
                : nextEp.subtitles.slice(0, 2);
            warmList.forEach((sub) => {
                const primaryUrl = sub && (sub.url || sub.src || sub.file);
                const proxyUrl = sub && (sub.proxy_url || (primaryUrl && primaryUrl.startsWith('http') ? `/api/proxy/vtt?url=${encodeURIComponent(primaryUrl)}` : ''));
                if (primaryUrl && typeof primaryUrl === 'string') {
                    fetch(primaryUrl, fetchOpts)
                        .then(r => { if (!r.ok && proxyUrl) return fetch(proxyUrl, fetchOpts); })
                        .catch(() => { if (proxyUrl) fetch(proxyUrl, fetchOpts).catch(() => {}); });
                }
            });
        } else if (nextEp.episode_id && /^[a-f0-9]{16,64}$/i.test(String(nextEp.episode_id).trim())) {
            const epIdTrim = String(nextEp.episode_id).trim();
            fetch(`/api/sofaflix/extras?episode_id=${encodeURIComponent(epIdTrim)}`, fetchOpts)
                .then(r => (r.ok ? r.json() : null))
                .then(data => {
                    if (data && data.ok && Array.isArray(data.subtitles) && data.subtitles.length > 0) {
                        nextEp.subtitles = data.subtitles;
                        const viT = data.subtitles.find(isVietnameseSubTrack) || data.subtitles[0];
                        if (viT && viT.url) fetch(viT.url, fetchOpts).catch(() => {});
                    }
                })
                .catch(() => {});
        } else if (nextEp.has_hardsub !== true && nextEp.link_embed && VSMOV_VIDEO_EMBED_RE.test(String(nextEp.link_embed).trim())) {
            const embedTrim = String(nextEp.link_embed).trim();
            fetch(`/api/vsmov-subtitles?embed=${encodeURIComponent(embedTrim)}`, fetchOpts)
                .then(r => (r.ok ? r.json() : null))
                .then(data => {
                    if (!data || !data.ok) return;
                    if (typeof data.has_hardsub === 'boolean') nextEp.has_hardsub = data.has_hardsub;
                    if (typeof data.has_vietsub === 'boolean') nextEp.has_vietsub = data.has_vietsub;
                    if (data.subtitle_status) nextEp.subtitle_status = data.subtitle_status;
                    if (Array.isArray(data.subtitles) && data.subtitles.length > 0) {
                        nextEp.subtitles = data.subtitles;
                        const viT = data.subtitles.find(isVietnameseSubTrack) || data.subtitles[0];
                        if (viT && viT.url) {
                            fetch(viT.url, fetchOpts).catch(() => {
                                if (viT.proxy_url) fetch(viT.proxy_url, fetchOpts).catch(() => {});
                            });
                        }
                    }
                })
                .catch(() => {});
        }
    } catch (_) {}
}
window.prewarmNextEpisode = prewarmNextEpisode;

// ♻️ Cleanly unmount persistent player shell (only when switching to Embed iframe or placeholder)
function unmountPlayerShell() {
    const shell = window._aphimPlayerShell;
    if (!shell) return;
    try {
        if (shell.swapAbortController) shell.swapAbortController.abort();
    } catch (_) {}
    try {
        if (shell.abortController) shell.abortController.abort();
    } catch (_) {}
    try {
        if (shell.timelineRO) shell.timelineRO.disconnect();
    } catch (_) {}
    try {
        if (shell.wrapper && shell.wrapper._subRO) {
            shell.wrapper._subRO.disconnect();
            shell.wrapper._subRO = null;
        }
    } catch (_) {}
    try {
        if (shell.video && typeof shell.video._stopSubLoop === 'function') shell.video._stopSubLoop();
        if (shell.video && typeof shell.video._cleanupDualSubListeners === 'function') shell.video._cleanupDualSubListeners();
        if (shell.video && shell.video._subResizeHandler) {
            window.removeEventListener('resize', shell.video._subResizeHandler);
            document.removeEventListener('fullscreenchange', shell.video._subResizeHandler);
            document.removeEventListener('webkitfullscreenchange', shell.video._subResizeHandler);
            shell.video._subResizeHandler = null;
        }
    } catch (_) {}
    if (shell.mediaState) {
        if (shell.mediaState.waitingStallTimer) clearTimeout(shell.mediaState.waitingStallTimer);
        if (shell.mediaState.seekWatchdogTimer) clearTimeout(shell.mediaState.seekWatchdogTimer);
        if (shell.mediaState.startupWatchdogTimer) clearTimeout(shell.mediaState.startupWatchdogTimer);
        if (shell.mediaState.frag0ProgressTimer) clearTimeout(shell.mediaState.frag0ProgressTimer);
    }
    shell.mounted = false;
    window._aphimPlayerShell = null;
    window._aphimSyncVolumeAndBanner = null;
}
window.unmountPlayerShell = unmountPlayerShell;

// Initialize video player (Persistent Shell + 0ms In-Place Swap)
function initializePlayer(episode) {
    // Guard ngắn (800ms) chống gọi đúp trong cùng 1 tick khởi tạo
    if (_isInitializingPlayer) {
        console.warn('⚠️ initializePlayer đang chạy, bỏ qua lần gọi trùng lặp.');
        return;
    }
    _isInitializingPlayer = true;
    setTimeout(() => { _isInitializingPlayer = false; }, 800);

    console.log('🎥 Initializing ArtPlayer:', episode?.name || 'Tập phim');

    if (!episode) {
        _isInitializingPlayer = false;
        console.error('❌ No episode provided');
        showError('Không tìm thấy tập phim');
        return;
    }

    // Check if admin has set a custom link in localStorage
    const movieLinks = JSON.parse(localStorage.getItem('movieLinks') || '{}');
    const customLink = movieLinks[currentMovie.slug];

    enrichEpisodeLinks(episode);
    let videoUrl = customLink || episode.link_m3u8 || episode.link_embed;

    const isDeadStream = videoUrl && (videoUrl.includes('chophim') || videoUrl.includes('stringdeptrai') || videoUrl.includes('/api/playback/manifest'));
    const isBlocked = isBlockedEmbedLink(videoUrl) || (!episode.link_m3u8 && isBlockedEmbedLink(episode.link_embed)) || isDeadStream;

    if (!videoUrl || isBlocked) {
        console.warn('⚠️ Tập hiện tại thiếu link phát, embed bị chặn hoặc nguồn ChoPhim 404, đang tự động quét các server khác...', episode);
        if (currentMovie && currentMovie.episodes && currentMovie.episodes.length > 0) {
            let altFound = null;
            let altSIdx = -1;
            let altQuality = -1;

            const targetNum = epNumber(episode.slug) || epNumber(episode.name);
            const normTarget = String(episode.slug || episode.name || '').replace(/^tap-/, '').trim().toLowerCase();

            for (let sIdx = 0; sIdx < currentMovie.episodes.length; sIdx++) {
                if (sIdx === currentServerIndex) continue;
                const s = currentMovie.episodes[sIdx];
                const altEp = (s.server_data || []).find(e => {
                    const eNum = epNumber(e.slug) || epNumber(e.name);
                    if (targetNum !== null && eNum === targetNum) return true;
                    const matchName = e.name && episode.name && e.name.toLowerCase() === episode.name.toLowerCase();
                    const matchSlug = e.slug && episode.slug && e.slug.replace(/^tap-/, '').trim().toLowerCase() === normTarget;
                    return matchName || matchSlug;
                });

                if (altEp) {
                    enrichEpisodeLinks(altEp);
                    const q = getEpisodeQuality(altEp);
                    const altIsDead = altEp.link_m3u8 && (altEp.link_m3u8.includes('chophim') || altEp.link_m3u8.includes('stringdeptrai') || altEp.link_m3u8.includes('/api/playback/manifest'));
                    if (!altIsDead && q > altQuality && q > 1) {
                        altQuality = q;
                        altFound = altEp;
                        altSIdx = sIdx;
                    }
                }
            }

            if (altFound && altQuality > 1) {
                const isSn = typeof isCurrentServerSongNgu === 'function' ? isCurrentServerSongNgu() : false;
                if (isSn && episode.subtitles && episode.subtitles.length > 0 && altFound.link_m3u8) {
                    console.log(`✅ [Song Ngữ Auto-Heal] Ghép luồng mượt mà từ ${currentMovie.episodes[altSIdx].server_name} vào máy chủ Song Ngữ!`);
                    episode.link_m3u8 = altFound.link_m3u8;
                    if (altFound.link_embed) episode.link_embed = altFound.link_embed;
                    videoUrl = episode.link_m3u8;
                } else {
                    console.log(`✅ Đã tìm thấy luồng phát hợp lệ từ ${currentMovie.episodes[altSIdx].server_name}!`);
                    _isInitializingPlayer = false;
                    currentServerIndex = altSIdx;
                    window.currentServerIndex = altSIdx;
                    window.requestedServerIndex = altSIdx;
                    currentEpisode = altFound;
                    updateWatchUrlState(currentMovie, currentEpisode, currentServerIndex);
                    renderServerList(currentMovie.episodes);
                    renderEpisodeList(currentMovie.episodes);
                    initializePlayer(altFound);
                    return;
                }
            }
        }

        if (!videoUrl) {
            console.error('❌ No video link found in episode:', episode);
            showError('Không tìm thấy link phim. Vui lòng liên hệ admin để cập nhật link.');
            return;
        }
    }

    // Auto upgrade http to https to prevent Mixed Content security blocking on mobile browsers
    if (videoUrl.startsWith('http://')) {
        videoUrl = videoUrl.replace('http://', 'https://');
        console.log('🔒 Upgraded video URL to HTTPS');
    }

    // Log an toàn (không để lộ URL lưu trữ đám mây gốc)
    if (videoUrl.includes('/api/stream/')) {
        console.log('🔗 [Secure Gateway Stream]:', videoUrl);
    } else {
        console.log('🔗 [Stream Mode Active]');
    }
    if (customLink) {
        console.log('✅ Using custom link from admin');
    }

    const playerContainer = document.querySelector('.aspect-video');
    if (!playerContainer) {
        _isInitializingPlayer = false;
        console.error('❌ Player container not found');
        return;
    }

    const curSrvForEmbed = (currentMovie && Array.isArray(currentMovie.episodes))
        ? currentMovie.episodes[currentServerIndex]
        : null;
    const isPreferEmbed = Boolean(
        !customLink &&
        (episode.prefer_embed === true || (curSrvForEmbed && curSrvForEmbed.prefer_embed === true)) &&
        isUsableEmbedLink(episode.link_embed)
    );
    if (isPreferEmbed) {
        videoUrl = episode.link_embed.trim();
        console.log('⚡ [Native Embed Mode] Dùng thẳng trình phát nguyên bản SofaFlix (0% tải VPS)');
    }

    const isAppleIosDevice = typeof navigator !== 'undefined' && (
        /iPhone|iPad|iPod/i.test(navigator.userAgent || '') ||
        (navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints || 0) > 1)
    );
    const hasNativeAppleHls = Boolean(
        typeof document !== 'undefined' &&
        document.createElement('video').canPlayType('application/vnd.apple.mpegurl')
    );
    const isVsmovPngHls = !isPreferEmbed && /streamvsmov\.com\/stream\//i.test(videoUrl);
    // 🍎 iPhone / iPad (kể cả iOS 17.1+ / 18 / 26 có ManagedMediaSource):
    // Ưu tiên tuyệt đối Apple Native Hardware HLS (AVPlayer) cho mọi luồng HLS chuẩn (KKPhim / hls.aphim.store / R2 / proxy)
    // để diệt triệt để lỗi ManagedMediaSource xóa back-buffer & giật trả về chỗ cũ khi tua lùi -10s hoặc kéo thanh tiến trình!
    const preferNativeAppleHls = Boolean(isAppleIosDevice && hasNativeAppleHls && !isVsmovPngHls);
    const canUseHlsJs = !preferNativeAppleHls && (typeof Hls !== 'undefined' && typeof Hls.isSupported === 'function' && Hls.isSupported());
    // 🍎 Safari / iOS Native HLS Guard: VSMov PNG-TS không thể bóc mặt nạ trên native <video> -> dùng iframe nhúng sạch!
    let safariVsmovEmbedFallback = false;
    if (!isPreferEmbed && !canUseHlsJs && isVsmovPngHls) {
        if (isUsableEmbedLink(episode.link_embed)) {
            console.log('🍎 [Safari/iOS Guard] VSMov PNG-TS không tương thích native HLS -> dùng link_embed:', episode.link_embed);
            videoUrl = episode.link_embed.trim();
            safariVsmovEmbedFallback = true;
        } else {
            console.warn('🍎 [Safari/iOS Guard] VSMov PNG-TS không có link_embed dự phòng -> chuyển máy chủ khác');
            _isInitializingPlayer = false;
            handleStreamError({ reason: 'safari-vsmov-no-embed' });
            return;
        }
    }

    const isEmbed = isPreferEmbed || (!episode.link_m3u8 && episode.link_embed) || safariVsmovEmbedFallback;

    // ⚡ Asia Edge Proxy (https://hls.aphim.store) cho KKPhim/KVP trên CẢ Desktop/Android (HLS.js) LẪN iPhone/iOS Safari (Native HLS qua signed token)
    const activeAsiaProxy = getActiveAsiaHlsProxyOrigin();
    const canPlayNativeAppleHls = Boolean(
        !canUseHlsJs &&
        typeof document !== 'undefined' &&
        document.createElement('video').canPlayType('application/vnd.apple.mpegurl')
    );
    const hasAsiaSignedToken = Boolean(typeof window !== 'undefined' && window.__APHIM_ASIA_HLS_TOKEN__);
    if (!isEmbed && (canUseHlsJs || (canPlayNativeAppleHls && hasAsiaSignedToken)) && activeAsiaProxy && videoUrl && !episode._asiaProxyFallbackUsed && !videoUrl.startsWith(activeAsiaProxy) && !videoUrl.includes('/api/proxy/m3u8')) {
        try {
            const parsedHost = new URL(videoUrl).hostname;
            if (APHIM_KKPHIM_HOST_RE.test(parsedHost)) {
                episode._asiaProxyOriginalM3u8 = videoUrl;
                videoUrl = buildAsiaHlsProxyUrl(videoUrl, activeAsiaProxy);
                console.log('🚀 [Asia Edge Proxy] Tăng tốc KKPhim qua:', activeAsiaProxy, canUseHlsJs ? '(HLS.js)' : '(iOS Native HLS)');
            }
        } catch (_) {}
    }

    // 🛡️ VSMov CORS Guard: p25.streamvsmov.com/*.png chỉ trả ACAO cho https:// origins.
    // Giữ 100% DIRECT (0 proxy) trên https:// (aphim.store), và tự động dùng force_proxy=1 trên non-https:// (http://127.0.0.1 / local dev).
    if (!isEmbed && canUseHlsJs && isVsmovPngHls && window.location.protocol !== 'https:' && !videoUrl.includes('/api/proxy/m3u8')) {
        console.log('🔄 [VSMov non-HTTPS CORS Guard] Dùng proxy force_proxy=1 cho origin không phải https://');
        videoUrl = `/api/proxy/m3u8?url=${encodeURIComponent(videoUrl)}&force_proxy=1`;
    }

    // 🛡️ Deduplicate HLS init: if active HLS player is already bound to the exact same stream URL, never call hls.loadSource twice
    const normalizedStreamCheck = _normalizeWatchStreamUrl(videoUrl);
    if (!isEmbed && window.hlsInstance && window._activeHlsStreamUrl && window._activeHlsStreamUrl === normalizedStreamCheck && document.getElementById('videoPlayer')) {
        console.log('⚡ [HLS] Stream URL already active, skipping duplicate hls.loadSource');
        const dupPlaceholder = document.getElementById('playerPlaceholder');
        if (dupPlaceholder) {
            dupPlaceholder.style.display = 'none';
            try { dupPlaceholder.remove(); } catch (e) {}
        }
        _playbackStarted = true;
        _isInitializingPlayer = false;
        if (typeof window._aphimRefreshSubtitles === 'function') window._aphimRefreshSubtitles(episode);
        if (typeof window._aphimUpdateAudioMenu === 'function') window._aphimUpdateAudioMenu();
        notifyWatchPlayerReady();
        return;
    }

    // Dọn sạch timer / monitor của phiên phát trước đó trước khi khởi tạo phiên mới
    if (typeof window._aphimCleanupHlsMonitors === 'function') {
        try { window._aphimCleanupHlsMonitors(); } catch (_) {}
        window._aphimCleanupHlsMonitors = null;
    }
    if (window._aphimDualSubDeferTimer) {
        clearTimeout(window._aphimDualSubDeferTimer);
        window._aphimDualSubDeferTimer = null;
    }
    window._aphimFirstFrameRendered = false;

    // Từ thời điểm này là ĐÃ nạp player thật (không còn placeholder) → merge sau 1.2s không được cắt luồng
    // trừ khi luồng đang phát là nguồn bị chặn hoặc đang hot-upgrade từ KKPhim chậm lên Tier 0/1.
    _playbackStarted = true;
    notifyWatchPlayerReady();

    // Load watch progress & seamless resume timestamp (khi failover hoặc đổi server giữa chừng)
    const progress = safeGetWatchProgress(currentMovie.slug, episode.slug);
    const seamlessResumeSec = Number(window._aphimSeamlessResumeSec || 0);
    window._aphimSeamlessResumeSec = 0;
    const shouldResumeFromProgress = Boolean(
        progress &&
        progress.currentTime > 5 &&
        !progress.completed &&
        (!progress.duration || (progress.duration - progress.currentTime > 15 && (progress.currentTime / progress.duration) < 0.95))
    );
    const resumeStartPosition = seamlessResumeSec > 1
        ? seamlessResumeSec
        : (shouldResumeFromProgress ? progress.currentTime : -1);

    // ── CASE 1: Nguồn phát Iframe (Embed nguyên bản — 0% tải VPS, 0 bộ tua của mình) ──
    if (isEmbed) {
        unmountPlayerShell();
        window._activeHlsStreamUrl = null;
        if (window.hlsInstance) {
            try { window.hlsInstance.destroy(); } catch (e) {}
            window.hlsInstance = null;
            window.hls = null;
        }
        if (window.artInstance) {
            try { window.artInstance.destroy(true); } catch (e) { }
            window.artInstance = null;
        }

        const mountNativeEmbedIframe = (embedSrc) => {
            const pc = document.querySelector('.aspect-video');
            if (!pc) return;
            const embPlaceholder = document.getElementById('playerPlaceholder');
            if (embPlaceholder) {
                embPlaceholder.style.display = 'none';
                try { embPlaceholder.remove(); } catch (e) {}
            }
            const safeSrc = String(embedSrc || '').replace(/"/g, '&quot;');
            pc.innerHTML = `
                <iframe id="videoIframe" 
                    src="${safeSrc}" 
                    class="w-full h-full bg-black border-0" 
                    allowfullscreen
                    allow="autoplay; fullscreen; picture-in-picture; encrypted-media">
                </iframe>
            `;
            window.player = {
                currentTime: 0,
                duration: 0,
                paused: false,
                play: async () => { },
                pause: () => { },
                addEventListener: () => { },
                removeEventListener: () => { },
                canPlayType: () => false,
                requestFullscreen: async () => {
                    const iframe = document.getElementById('videoIframe');
                    if (iframe && iframe.requestFullscreen) iframe.requestFullscreen();
                }
            };
            const mobCtrl = document.getElementById('mob-player-ctrl');
            if (mobCtrl) mobCtrl.style.display = 'none';
        };
        window._aphimMountNativeEmbedIframe = mountNativeEmbedIframe;

        // Nếu TVC 5s đang phát trên màn hình -> hoãn mở iframe sang đúng lúc TVC kết thúc để không bị chồng 2 luồng tiếng
        if (window._isTvcActive) {
            window._aphimPendingEmbedUrl = videoUrl;
            _isInitializingPlayer = false;
            return;
        }

        window._aphimPendingEmbedUrl = null;
        mountNativeEmbedIframe(videoUrl);
        _isInitializingPlayer = false;
        return;
    }

    // ── CASE 2: Nguồn phát Video HLS m3u8 / Direct MP4 (Hybrid Native Core + High-End Custom Controls) ───────
    if (window.artInstance) {
        try { window.artInstance.destroy(true); } catch (e) { }
        window.artInstance = null;
    }

    // Đảm bảo keyframe cho buffering spinner nhẹ tồn tại 1 lần trong <head>
    if (typeof document !== 'undefined' && !document.getElementById('aphim-spinner-keyframes')) {
        const st = document.createElement('style');
        st.id = 'aphim-spinner-keyframes';
        st.textContent = '@keyframes aphimSpin{to{transform:rotate(360deg)}}';
        document.head.appendChild(st);
    }

    const isM3u8Stream = /\.m3u8(\?|&|#|$)/i.test(videoUrl) || videoUrl.includes('/api/proxy/m3u8') || videoUrl.includes('/api/bilingual/stream') || videoUrl.includes('/m3u8?url=');
    const isDirectMp4 = !isM3u8Stream && (videoUrl.endsWith('.mp4') || videoUrl.includes('.mp4?') || videoUrl.includes('.webm') || videoUrl.includes('/api/stream/'));
    const isMobileViewportForHls = isAphimMobileHlsEnv();

    // ⚡ INSTANT STARTUP: Khởi tạo HLS + gọi hls.loadSource(videoUrl) NGAY ĐẦU initializePlayer() TRƯỚC KHI dựng HTML controls / phụ đề!
    let earlyHls = null;
    const earlyHlsProgressState = { loadedBytes: 0, lastProgressAt: 0 };
    if (!isDirectMp4 && canUseHlsJs) {
        console.log('✅ [Hybrid Native Core] Khởi tạo sớm HLS (startPosition=' + (resumeStartPosition > 1 ? Math.round(resumeStartPosition) + 's' : 'auto') + ')');
        window._activeHlsStreamUrl = null;
        if (window.hlsInstance) {
            try { window.hlsInstance.destroy(); } catch (e) {}
            window.hlsInstance = null;
            window.hls = null;
        }
        if (window._aphimConvertV9Fallbacks instanceof Map) {
            window._aphimConvertV9Fallbacks.clear();
        } else {
            window._aphimConvertV9Fallbacks = new Map();
        }

        const isProxyStreamUrl = videoUrl.includes('/api/proxy/m3u8') || videoUrl.includes('/api/bilingual/stream');
        const skipDeterministicErrors = (_retryConfig, _retryCount, _isTimeout, loaderResponse, defaultRetry) => {
            const code = Number(loaderResponse && loaderResponse.code ? loaderResponse.code : 0);
            if (code === 403 || code === 404 || code === 410) return false;
            if (isProxyStreamUrl && (code === 502 || code === 503)) return false;
            return defaultRetry;
        };

        const hasAltCdnAtInit = Boolean(findNextAltCdnCandidate(true, true));
        const aphimLoaders = createAphimLoaders(Hls, window._aphimConvertV9Fallbacks, (stats) => {
            if (stats && typeof stats.loaded === 'number' && stats.loaded > earlyHlsProgressState.loadedBytes) {
                earlyHlsProgressState.loadedBytes = stats.loaded;
                earlyHlsProgressState.lastProgressAt = performance.now();
            }
        }, { isMobile: isMobileViewportForHls });

        // Giữ maxTimeToFirstByteMs chặt (6s) để bắt CDN treo sớm; riêng Asia Proxy (hls.aphim.store) dùng timeout ngắn hơn
        // để nếu tuyến SG bị nghẽn đột xuất thì nhảy thẳng về nguồn gốc trong ~4.2-4.5s thay vì chờ 12-18s.
        const isUsingAsiaProxyAtInit = Boolean(activeAsiaProxy && videoUrl && videoUrl.startsWith(activeAsiaProxy) && episode && episode._asiaProxyOriginalM3u8);
        const fragLoadPolicy = isUsingAsiaProxyAtInit
            ? {
                default: {
                    maxTimeToFirstByteMs: 5000,
                    maxLoadTimeMs: 18000,
                    timeoutRetry: {
                        maxNumRetry: 1,
                        retryDelayMs: 250,
                        maxRetryDelayMs: 600
                    },
                    errorRetry: {
                        maxNumRetry: 1,
                        retryDelayMs: 300,
                        maxRetryDelayMs: 900,
                        shouldRetry: skipDeterministicErrors
                    }
                }
            }
            : (hasAltCdnAtInit && !isVsmovPngHls)
                ? {
                    default: {
                        maxTimeToFirstByteMs: 6000,
                        maxLoadTimeMs: 24000,
                        timeoutRetry: {
                            maxNumRetry: 1,
                            retryDelayMs: 300,
                            maxRetryDelayMs: 800
                        },
                        errorRetry: {
                            maxNumRetry: 2,
                            retryDelayMs: 350,
                            maxRetryDelayMs: 1200,
                            shouldRetry: skipDeterministicErrors
                        }
                    }
                }
                : {
                    default: {
                        maxTimeToFirstByteMs: 15000,
                        maxLoadTimeMs: 38000,
                        timeoutRetry: {
                            maxNumRetry: 2,
                            retryDelayMs: 350,
                            maxRetryDelayMs: 1500
                        },
                        errorRetry: {
                            maxNumRetry: 3,
                            retryDelayMs: 400,
                            maxRetryDelayMs: 2000,
                            shouldRetry: skipDeterministicErrors
                        }
                    }
                };

function ensureStreamPreconnect(rawUrl) {
    try {
        if (!rawUrl || typeof rawUrl !== 'string' || typeof document === 'undefined' || !document.head) return;
        const parsed = new URL(rawUrl, location.href);
        if (parsed.protocol !== 'https:' || parsed.origin === location.origin) return;
        window._aphimPreconnectedOrigins = window._aphimPreconnectedOrigins || new Set();
        if (window._aphimPreconnectedOrigins.has(parsed.origin)) return;
        window._aphimPreconnectedOrigins.add(parsed.origin);
        const link = document.createElement('link');
        link.rel = 'preconnect';
        link.href = parsed.origin;
        link.crossOrigin = 'anonymous';
        document.head.appendChild(link);
    } catch (_) {}
}

        const earlyHlsCfg = {
            debug: false,
            enableWorker: true,
            lowLatencyMode: false,
            startPosition: resumeStartPosition > 1 ? resumeStartPosition : -1,
            backBufferLength: isMobileViewportForHls ? 60 : 90,
            maxBufferLength: isMobileViewportForHls ? 30 : 55,
            maxMaxBufferLength: isMobileViewportForHls ? 60 : 110,
            maxBufferSize: isMobileViewportForHls ? 90 * 1000 * 1000 : 160 * 1000 * 1000,
            maxBufferHole: 0.5,
            highBufferWatchdogPeriod: 1.5,
            nudgeOffset: 0.1,
            nudgeMaxRetry: 6,
            maxFragLookUpTolerance: 0.25,
            startFragPrefetch: true,
            // ⚡ Tắt progressive streaming (chuẩn VSMov origin.js): phân đoạn 15-17MB không bị hls.js backtrack vòng lặp 300->299->298 khi tua!
            progressive: false,
            manifestLoadPolicy: {
                default: isUsingAsiaProxyAtInit
                    ? {
                        maxTimeToFirstByteMs: 4200,
                        maxLoadTimeMs: 5500,
                        timeoutRetry: {
                            maxNumRetry: 0,
                            retryDelayMs: 200,
                            maxRetryDelayMs: 400
                        },
                        errorRetry: {
                            maxNumRetry: 0,
                            retryDelayMs: 200,
                            maxRetryDelayMs: 400,
                            shouldRetry: skipDeterministicErrors
                        }
                    }
                    : {
                        maxTimeToFirstByteMs: 4500,
                        maxLoadTimeMs: 6500,
                        timeoutRetry: {
                            maxNumRetry: 1,
                            retryDelayMs: 200,
                            maxRetryDelayMs: 600
                        },
                        errorRetry: {
                            maxNumRetry: 1,
                            retryDelayMs: 300,
                            maxRetryDelayMs: 900,
                            shouldRetry: skipDeterministicErrors
                        }
                    }
            },
            playlistLoadPolicy: {
                default: isUsingAsiaProxyAtInit
                    ? {
                        maxTimeToFirstByteMs: 4500,
                        maxLoadTimeMs: 6000,
                        timeoutRetry: {
                            maxNumRetry: 0,
                            retryDelayMs: 250,
                            maxRetryDelayMs: 500
                        },
                        errorRetry: {
                            maxNumRetry: 1,
                            retryDelayMs: 250,
                            maxRetryDelayMs: 600,
                            shouldRetry: skipDeterministicErrors
                        }
                    }
                    : {
                        maxTimeToFirstByteMs: 5500,
                        maxLoadTimeMs: 8500,
                        timeoutRetry: {
                            maxNumRetry: 1,
                            retryDelayMs: 250,
                            maxRetryDelayMs: 750
                        },
                        errorRetry: {
                            maxNumRetry: 2,
                            retryDelayMs: 350,
                            maxRetryDelayMs: 1200,
                            shouldRetry: skipDeterministicErrors
                        }
                    }
            },
            fragLoadPolicy,
            startLevel: -1,
            abrEwmaDefaultEstimate: isMobileViewportForHls ? 1200000 : 3500000,
            abrEwmaFastVoD: 2.0,
            abrEwmaSlowVoD: 6.0,
            abrBandWidthFactor: 0.85,
            abrBandWidthUpFactor: 0.78,
            testBandwidth: false,
            initialLiveManifestSize: 1
        };
        ensureStreamPreconnect(videoUrl);
        if (aphimLoaders.pLoader) earlyHlsCfg.pLoader = aphimLoaders.pLoader;
        if (aphimLoaders.fLoader) earlyHlsCfg.fLoader = aphimLoaders.fLoader;
        earlyHls = new Hls(earlyHlsCfg);
        if (aphimLoaders.prefetcher) {
            earlyHls._aphimPrefetcher = aphimLoaders.prefetcher;
            window._aphimSegmentPrefetcher = aphimLoaders.prefetcher;
            const origEarlyDestroy = typeof earlyHls.destroy === 'function' ? earlyHls.destroy.bind(earlyHls) : null;
            earlyHls.destroy = function () {
                try { aphimLoaders.prefetcher.destroy(); } catch (_) {}
                if (window._aphimSegmentPrefetcher === aphimLoaders.prefetcher) {
                    window._aphimSegmentPrefetcher = null;
                }
                return origEarlyDestroy ? origEarlyDestroy() : undefined;
            };
        }
        window.hls = earlyHls;
        window.hlsInstance = earlyHls;
        window._activeHlsStreamUrl = normalizedStreamCheck;
        earlyHls._aphimManifestParsed = false;
        earlyHls._aphimManifestData = null;
        earlyHls.once(Hls.Events.MANIFEST_PARSED, (_ev, data) => {
            earlyHls._aphimManifestParsed = true;
            earlyHls._aphimManifestData = data || null;
        });
        earlyHls.loadSource(videoUrl);
    }

    const bgUrl = (typeof movieAPI !== 'undefined' && movieAPI.getImageURL)
        ? movieAPI.getImageURL(currentMovie.thumb_url || currentMovie.poster_url, 1200, 90, true)
        : (currentMovie.thumb_url || currentMovie.poster_url || '');

    // ♻️ PERSISTENT PLAYER SHELL: Reuse existing <video> + controls DOM across episode/server switches (0ms black flash, 0 leaked listeners)
    const existingShell = window._aphimPlayerShell;
    const canReuseShell = Boolean(
        existingShell &&
        existingShell.mounted &&
        existingShell.video &&
        existingShell.wrapper &&
        document.getElementById('videoPlayer') === existingShell.video &&
        playerContainer.contains(existingShell.wrapper)
    );

    const shell = canReuseShell
        ? existingShell
        : mountPlayerShellOnce(playerContainer, bgUrl);

    shell.swapMedia({
        episode,
        videoUrl,
        bgUrl,
        earlyHls,
        earlyHlsProgressState,
        isDirectMp4,
        isVsmovPngHls,
        resumeStartPosition,
        activeAsiaProxy,
        isSwap: canReuseShell
    });
}

// 🏗️ Mount Persistent Player Shell ONCE per Watch session (all global listeners bound to 1 AbortController)
function mountPlayerShellOnce(playerContainer, initialBgUrl) {
    unmountPlayerShell();

    const shellAC = new AbortController();
    const shellSig = shellAC.signal;

    // Preserve SSR #playerPlaceholder backdrop image seamlessly (hide yellow play button immediately so zero play flash, fade backdrop out on loadeddata/playing)
    let preservedPlaceholder = document.getElementById('playerPlaceholder');
    if (preservedPlaceholder) {
        const hasBackdropImg = Boolean(preservedPlaceholder.querySelector('img.poster, .bg-cover'));
        if (hasBackdropImg) {
            preservedPlaceholder.style.pointerEvents = 'none';
            preservedPlaceholder.style.zIndex = '35';
            preservedPlaceholder.style.transition = 'opacity 220ms cubic-bezier(0.22, 1, 0.36, 1)';
            preservedPlaceholder.onclick = null;
            // Hide center play rings/button immediately so autoplay never flashes the play icon
            preservedPlaceholder.querySelectorAll('.animate-spin, #play-btn, .player-overlay-meta').forEach(el => {
                el.style.display = 'none';
            });
            const playCenter = preservedPlaceholder.querySelector('.z-20');
            if (playCenter) playCenter.style.display = 'none';
            if (preservedPlaceholder.parentNode) preservedPlaceholder.parentNode.removeChild(preservedPlaceholder);
        } else {
            try { preservedPlaceholder.remove(); } catch (_) {}
            preservedPlaceholder = null;
        }
    }

    // Format time helper (00:00 or 00:00:00)
    function formatPlayerTime(seconds, forceHours) {
        if (isNaN(seconds) || seconds < 0) return forceHours ? '00:00:00' : '00:00';
        const h = Math.floor(seconds / 3600);
        const m = Math.floor((seconds % 3600) / 60);
        const s = Math.floor(seconds % 60);
        if (h > 0 || forceHours) {
            return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
        }
        return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    }

    // Render 100% Hardware-Accelerated Native Video with Persistent Controls Shell
    playerContainer.innerHTML = `
        <div id="aphim-player-wrapper" class="relative w-full h-full group/player select-none overflow-hidden bg-black flex items-center justify-center">
            <!-- 100% Direct GPU Hardware Decoded Native Video -->
            <video id="videoPlayer" 
                class="w-full h-full object-contain bg-black block" 
                playsinline 
                webkit-playsinline
                disableRemotePlayback
                preload="auto"
                poster="${initialBgUrl}">
                Trình duyệt của bạn không hỗ trợ video.
            </video>
            <!-- Smooth Backdrop Crossfade Veil for Episode/Server Swaps (Zero Hard Black Flash) -->
            <img id="aphim-poster-veil"
                src="${initialBgUrl}"
                alt=""
                aria-hidden="true"
                class="pointer-events-none absolute inset-0 w-full h-full object-cover select-none"
                style="z-index: 12; opacity: 0; transition: opacity 200ms cubic-bezier(0.22, 1, 0.36, 1); will-change: opacity;"
                onerror="this.style.opacity='0'" />
            <!-- YouTube-Style Static GPU Seek Overlay (3 Animated White Chevrons + Left/Right Side Split + Zero Overlap) -->
            <div id="aphim-seek-overlay" class="pointer-events-none aphim-seek-pill" data-dir="none" style="opacity: 0;" aria-hidden="true">
                <div class="aphim-seek-badge" id="aphim-seek-badge-inner">
                    <svg id="aphim-seek-svg-fwd" class="aphim-seek-icon aphim-yt-chevrons" viewBox="0 0 42 18" fill="currentColor" aria-hidden="true">
                        <path class="aphim-yt-chev aphim-yt-chev-1" d="M3.2 2.4c0-.95 1.05-1.52 1.85-1l8.6 5.6c.72.47.72 1.53 0 2l-8.6 5.6c-.8.52-1.85-.05-1.85-1V2.4z"/>
                        <path class="aphim-yt-chev aphim-yt-chev-2" d="M15.8 2.4c0-.95 1.05-1.52 1.85-1l8.6 5.6c.72.47.72 1.53 0 2l-8.6 5.6c-.8.52-1.85-.05-1.85-1V2.4z"/>
                        <path class="aphim-yt-chev aphim-yt-chev-3" d="M28.4 2.4c0-.95 1.05-1.52 1.85-1l8.6 5.6c.72.47.72 1.53 0 2l-8.6 5.6c-.8.52-1.85-.05-1.85-1V2.4z"/>
                    </svg>
                    <svg id="aphim-seek-svg-back" class="aphim-seek-icon aphim-yt-chevrons" viewBox="0 0 42 18" fill="currentColor" aria-hidden="true">
                        <path class="aphim-yt-chev aphim-yt-chev-3" d="M13.6 2.4c0-.95-1.05-1.52-1.85-1l-8.6 5.6c-.72.47-.72 1.53 0 2l8.6 5.6c.8.52 1.85-.05 1.85-1V2.4z"/>
                        <path class="aphim-yt-chev aphim-yt-chev-2" d="M26.2 2.4c0-.95-1.05-1.52-1.85-1l-8.6 5.6c-.72.47-.72 1.53 0 2l8.6 5.6c.8.52 1.85-.05 1.85-1V2.4z"/>
                        <path class="aphim-yt-chev aphim-yt-chev-1" d="M38.8 2.4c0-.95-1.05-1.52-1.85-1l-8.6 5.6c-.72.47-.72 1.53 0 2l8.6 5.6c.8.52 1.85-.05 1.85-1V2.4z"/>
                    </svg>
                    <span class="aphim-seek-text" id="aphim-seek-text-val"></span>
                </div>
            </div>
            <!-- Minimal Frameless Buffering Arc (ZERO dark circle backdrop — sleek Netflix/Apple TV+ style) -->
            <div id="aphim-buffering-spinner" class="pointer-events-none absolute inset-0 flex items-center justify-center" style="z-index: 15; opacity: 0; display: none; transition: opacity 180ms ease;">
                <div style="width: 38px; height: 38px; border-radius: 9999px; border: 3px solid rgba(255, 255, 255, 0.16); border-top-color: #fcd576; border-right-color: rgba(252, 213, 118, 0.55); filter: drop-shadow(0 2px 10px rgba(0, 0, 0, 0.65)); animation: aphimSpin 0.72s linear infinite;"></div>
            </div>
            <!-- Dual Subtitles Overlay (Vietnamese Top White + Korean Bottom Yellow) -->
            <div id="aphim-dual-subtitles-overlay" class="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col justify-end items-center px-4 " style="contain: layout style;">
                <div id="aphim-sub-top" class="text-center font-bold mb-1 leading-snug tracking-wide" style="display: none; color: #ffffff; font-size: clamp(17px, 2.3vw, 26px); -webkit-text-stroke: 2.2px #000000; paint-order: stroke fill; text-shadow: 0 0 2px #000000, 0 2px 4px rgba(0,0,0,0.95); -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility; font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 90%; letter-spacing: 0.2px;"></div>
                <div id="aphim-sub-bottom" class="text-center font-bold leading-snug tracking-wide" style="display: none; color: #ffd215; font-size: clamp(16px, 2.1vw, 24px); -webkit-text-stroke: 2px #000000; paint-order: stroke fill; text-shadow: 0 0 2px #000000, 0 2px 4px rgba(0,0,0,0.95); -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility; font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 90%; letter-spacing: 0.2px;"></div>
            </div>

            <!-- Clickable Center Video Zone (Tap/Click to Play/Pause) -->
            <div id="aphim-clickzone" class="absolute inset-0 z-10"></div>

            <!-- Subtitle Customizer Modal (Desktop & Tablet Popup - Images 1, 2, 3) -->
            <div id="aphim-sub-modal" class="hidden">
                <div class="asm-head">
                    <div class="asm-title">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                            <polyline points="15 18 9 12 15 6"></polyline>
                        </svg>
                        <span>Phụ đề</span>
                    </div>
                    <div class="asm-mode-pills" id="asmModePills">
                        <button type="button" class="asm-mode-pill active" data-mode="dual">Song ngữ</button>
                        <button type="button" class="asm-mode-pill" data-mode="on">Đơn ngữ</button>
                        <button type="button" class="asm-mode-pill" data-mode="off">Tắt</button>
                    </div>
                    <div class="asm-head-actions">
                        <button type="button" class="asm-icon-btn" id="asmBtnReset" title="Đặt lại mặc định">
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
                                <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/>
                                <path d="M3 3v5h5"/>
                            </svg>
                        </button>
                        <button type="button" class="asm-icon-btn" id="asmBtnClose" title="Đóng">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                                <line x1="18" y1="6" x2="6" y2="18"></line>
                                <line x1="6" y1="6" x2="18" y2="18"></line>
                            </svg>
                        </button>
                    </div>
                </div>

                <div class="asm-body">
                    <div class="asm-lang-select-row">
                        <div class="asm-lang-select-col">
                            <div class="asm-field-label">Phụ đề 1 (Chính)</div>
                            <div class="asm-custom-select" id="asmLangDrop1">
                                <button type="button" class="asm-select-trigger" id="asmLangTrigger1">
                                    <span id="asmLangTriggerText1">Tiếng Việt</span>
                                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 12 15 18 9"/></svg>
                                </button>
                                <div class="asm-select-menu hidden" id="asmLangList1"></div>
                            </div>
                        </div>
                        <div class="asm-lang-select-col">
                            <div class="asm-field-label">Phụ đề 2 (Song ngữ)</div>
                            <div class="asm-custom-select" id="asmLangDrop2">
                                <button type="button" class="asm-select-trigger" id="asmLangTrigger2">
                                    <span id="asmLangTriggerText2">Tiếng Hàn</span>
                                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 12 15 18 9"/></svg>
                                </button>
                                <div class="asm-select-menu hidden" id="asmLangList2"></div>
                            </div>
                        </div>
                    </div>

                    

                    <div class="asm-preview-card">
                        <div class="asm-preview-head">
                            <span class="asm-preview-tag">Xem trước</span>
                            <span class="asm-preview-active-hint" id="asmPreviewHint">Đang chỉnh: <b>Song ngữ</b></span>
                        </div>
                        <div class="asm-preview-lines">
                            <div class="asm-preview-sub2" id="asmPreviewSub2">Sample Secondary Subtitle (Song ngữ)</div>
                            <div class="asm-preview-sub1" id="asmPreviewSub1">Mẫu hiển thị phụ đề xem trước</div>
                        </div>
                    </div>

                    <div class="asm-tabs" id="asmTabs">
                        <button type="button" class="asm-tab-btn active" data-tab="sub1">Chính</button>
                        <button type="button" class="asm-tab-btn" data-tab="sub2">Song ngữ</button>
                    </div>

                    <div class="asm-field-group">
                        <div class="asm-field-item">
                            <div class="asm-field-label">Màu chữ</div>
                            <div class="asm-swatches" id="asmColorSwatches">
                                <button type="button" class="asm-swatch active" data-color="#ffffff" style="background:#ffffff;"></button>
                                <button type="button" class="asm-swatch" data-color="#ffd215" style="background:#ffd215;"></button>
                                <button type="button" class="asm-swatch" data-color="#34d399" style="background:#34d399;"></button>
                                <button type="button" class="asm-swatch" data-color="#38bdf8" style="background:#38bdf8;"></button>
                                <button type="button" class="asm-swatch" data-color="#f472b6" style="background:#f472b6;"></button>
                                <button type="button" class="asm-swatch" data-color="#0a0a0a" style="background:#0a0a0a;"></button>
                            </div>
                        </div>

                        <div class="asm-field-item">
                            <div class="asm-field-label">Font chữ</div>
                            <div class="asm-custom-select" id="asmFontDropdown">
                                <button type="button" class="asm-select-trigger" id="asmFontTrigger">
                                    <span id="asmFontTriggerText">Inter (Chuẩn)</span>
                                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                                        <polyline points="6 9 12 15 18 9"></polyline>
                                    </svg>
                                </button>
                                <div class="asm-select-menu hidden" id="asmFontMenu">
                                    <div class="asm-select-opt active" data-val="'Inter', system-ui, sans-serif" data-label="Inter (Chuẩn)">
                                        <span>Inter (Chuẩn)</span>
                                        <svg class="asm-opt-check" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="20 6 9 17 4 12"/></svg>
                                    </div>
                                    <div class="asm-select-opt" data-val="'Montserrat', system-ui, sans-serif" data-label="Montserrat (Hiện đại)">
                                        <span>Montserrat (Hiện đại)</span>
                                        <svg class="asm-opt-check" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="20 6 9 17 4 12"/></svg>
                                    </div>
                                    <div class="asm-select-opt" data-val="'Be Vietnam Pro', system-ui, sans-serif" data-label="Be Vietnam Pro (Việt)">
                                        <span>Be Vietnam Pro (Việt)</span>
                                        <svg class="asm-opt-check" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="20 6 9 17 4 12"/></svg>
                                    </div>
                                    <div class="asm-select-opt" data-val="'Roboto', system-ui, sans-serif" data-label="Roboto">
                                        <span>Roboto</span>
                                        <svg class="asm-opt-check" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="20 6 9 17 4 12"/></svg>
                                    </div>
                                    <div class="asm-select-opt" data-val="Arial, sans-serif" data-label="Arial">
                                        <span>Arial</span>
                                        <svg class="asm-opt-check" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="20 6 9 17 4 12"/></svg>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div class="asm-field-item">
                            <div class="asm-field-label flex justify-between items-center">
                                <span>Vị trí nâng</span>
                                <span class="asm-field-val" id="asmPosVal">+0px</span>
                            </div>
                            <input type="range" class="asm-slider" id="asmPosSlider" min="-20" max="100" step="1" value="0">
                        </div>

                        <div class="asm-field-item">
                            <div class="asm-field-label flex justify-between items-center">
                                <span>Cỡ chữ</span>
                                <span class="asm-field-val" id="asmSizeVal">18px</span>
                            </div>
                            <input type="range" class="asm-slider" id="asmSizeSlider" min="12" max="36" step="1" value="18">
                        </div>

                        

                        <div class="asm-field-item">
                            <div class="asm-field-label">Nền phụ đề</div>
                            <div class="asm-seg" id="asmBgSeg">
                                <button type="button" class="asm-seg-btn active" data-bg="shadow">Bóng viền</button>
                                <button type="button" class="asm-seg-btn" data-bg="none">Không</button>
                                <button type="button" class="asm-seg-btn" data-bg="gray">Hộp xám</button>
                                <button type="button" class="asm-seg-btn" data-bg="black">Hộp đen</button>
                            </div>
                        </div>

                        
                    </div>
                </div>
            </div>

            <!-- Center Animated Play/Pause Indicator (Cinema Frosted Glass SVG) -->
            <div id="aphim-center-indicator" data-state="play">
                <span id="aphim-center-icon" class="aphim-center-icon-wrap" aria-hidden="true">
                    <svg class="aphim-ci-svg aphim-ci-play" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M7.6 5.05c0-1.08 1.18-1.74 2.1-1.18l10.55 6.45c.87.53.87 1.83 0 2.36L9.7 19.13c-.92.56-2.1-.1-2.1-1.18V5.05z"/>
                    </svg>
                    <svg class="aphim-ci-svg aphim-ci-pause" viewBox="0 0 24 24" fill="currentColor">
                        <rect x="6.2" y="4.5" width="4.4" height="15" rx="1.8"/>
                        <rect x="13.4" y="4.5" width="4.4" height="15" rx="1.8"/>
                    </svg>
                </span>
            </div>

            <!-- Bottom Floating Control Bar (Cinema Squircle Glass & Precision Timeline) -->
            <div id="aphim-controls" class="absolute bottom-0 left-0 right-0 z-20 flex flex-col justify-end px-3.5 sm:px-6 pb-4 sm:pb-6 pt-16 transition-opacity duration-300 opacity-100">
                
                <!-- Row 1: Full-Width Interactive Scrubbing Timeline (GPU scaleX / translate3d) -->
                <div id="aphim-timeline-container" class="relative w-full flex items-center cursor-pointer group/timeline select-none">
                    <!-- Background Rail -->
                    <div id="aphim-timeline-rail" class="relative w-full rounded-full overflow-hidden">
                        <!-- Buffer Bar (GPU transform: scaleX) -->
                        <div id="aphim-buffer-bar" class="absolute inset-0 rounded-full" style="width: 100%; transform-origin: left center; transform: scaleX(0);"></div>
                        <!-- Played Progress Bar (Crisp Warm Gold Gradient, GPU transform: scaleX) -->
                        <div id="aphim-progress-bar" class="absolute inset-0 rounded-full" style="width: 100%; transform-origin: left center; transform: scaleX(0);"></div>
                    </div>
                    <!-- Precision Vertical Capsule Scrubber Indicator (GPU translate3d) -->
                    <div id="aphim-scrubber-dot" class="absolute top-1/2 pointer-events-none" style="left: 0px;"></div>
                    <!-- Hover Time Tooltip (Smoked Obsidian Glass, GPU translate3d) -->
                    <div id="aphim-hover-time" class="absolute pointer-events-none opacity-0" style="left: 0px;">00:00</div>
                </div>

                <!-- Row 2: Bottom Control Buttons (Cinema Squircle Glass Layout) -->
                <div id="aphim-row-bottom" class="flex items-center justify-between gap-1 sm:gap-2 w-full">
                    
                    <!-- Left Group: Play/Pause, Rewind 10s, Forward 10s, Volume Speaker + Slider, Time (Current / Total) -->
                    <div id="aphim-left-group" class="flex items-center gap-0.5 sm:gap-1.5 min-w-0">
                        <!-- Play/Pause Button (Dual-Layer GPU Morph SVG) -->
                        <button type="button" id="aphim-btn-play" class="aphim-ctrl-btn" title="Phát / Tạm dừng (Space)">
                            <span id="aphim-icon-play" class="aphim-svg-icon-wrap aphim-play-toggle" data-state="play" aria-hidden="true">
                                <svg class="aphim-btn-icon aphim-play-glyph" viewBox="0 0 24 24" fill="currentColor">
                                    <path d="M7.4 5.15c0-1.02 1.12-1.64 2-1.1l10.25 6.32c.83.51.83 1.75 0 2.26L9.4 18.95c-.88.54-2-.08-2-1.1V5.15z"/>
                                </svg>
                                <svg class="aphim-btn-icon aphim-pause-glyph" viewBox="0 0 24 24" fill="currentColor">
                                    <rect x="6.4" y="4.8" width="4.1" height="14.4" rx="1.55"/>
                                    <rect x="13.5" y="4.8" width="4.1" height="14.4" rx="1.55"/>
                                </svg>
                            </span>
                        </button>

                        <!-- Rewind 10s (Bespoke Vector Arc + Crisp 10) -->
                        <button type="button" id="aphim-btn-rewind" class="aphim-ctrl-btn" title="Lùi 10s (← / J)">
                            <svg viewBox="0 0 24 24" class="aphim-btn-icon aphim-seek-svg aphim-seek-back-svg" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                <g class="aphim-seek-arc">
                                    <path d="M10.8 6.1A7.4 7.4 0 1 1 4.85 11.5" stroke-width="2.05"/>
                                    <path d="M12.3 3.4L9.5 6l2.8 2.6" stroke-width="2.05"/>
                                </g>
                                <g class="aphim-seek-num">
                                    <path d="M9.7 16.25V11.35L8.25 12.25" stroke-width="1.65"/>
                                    <rect x="12.05" y="11.35" width="3.55" height="4.9" rx="1.75" stroke-width="1.65"/>
                                </g>
                            </svg>
                        </button>

                        <!-- Forward 10s (Bespoke Vector Arc + Crisp 10) -->
                        <button type="button" id="aphim-btn-forward" class="aphim-ctrl-btn" title="Tới 10s (→ / L)">
                            <svg viewBox="0 0 24 24" class="aphim-btn-icon aphim-seek-svg aphim-seek-fwd-svg" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                <g class="aphim-seek-arc">
                                    <path d="M13.2 6.1A7.4 7.4 0 1 0 19.15 11.5" stroke-width="2.05"/>
                                    <path d="M11.7 3.4L14.5 6l-2.8 2.6" stroke-width="2.05"/>
                                </g>
                                <g class="aphim-seek-num">
                                    <path d="M9.7 16.25V11.35L8.25 12.25" stroke-width="1.65"/>
                                    <rect x="12.05" y="11.35" width="3.55" height="4.9" rx="1.75" stroke-width="1.65"/>
                                </g>
                            </svg>
                        </button>

                        <!-- Volume Button & Slider (3-State GPU Wave SVG) -->
                        <div id="aphim-volume-wrapper" class="flex items-center group/vol relative ml-0.5 flex-shrink-0">
                            <button type="button" id="aphim-btn-volume" class="aphim-ctrl-btn" title="Âm lượng (M)">
                                <span id="aphim-icon-volume" class="aphim-svg-icon-wrap aphim-vol-wrap" data-vol-state="high" aria-hidden="true">
                                    <svg viewBox="0 0 24 24" class="aphim-btn-icon aphim-vol-svg" fill="none" stroke="currentColor" stroke-width="2.05" stroke-linecap="round" stroke-linejoin="round">
                                        <path class="aphim-vol-body" d="M3.4 9.8c0-.66.54-1.2 1.2-1.2h2.75l4.3-3.42c.78-.62 1.95-.06 1.95.94v11.76c0 1-1.17 1.56-1.95.94l-4.3-3.42H4.6c-.66 0-1.2-.54-1.2-1.2V9.8z" fill="currentColor" stroke="none"/>
                                        <path class="aphim-vol-wave-1" d="M16.1 9.15a4.1 4.1 0 0 1 0 5.7"/>
                                        <path class="aphim-vol-wave-2" d="M18.85 6.6a7.7 7.7 0 0 1 0 10.8"/>
                                        <g class="aphim-vol-mute-x">
                                            <path d="M16.4 9.6l4.6 4.8"/>
                                            <path d="M21 9.6l-4.6 4.8"/>
                                        </g>
                                    </svg>
                                </span>
                            </button>
                            <!-- Custom Pure-DOM Micro-Slider (Precision Capsule) -->
                            <div id="aphim-volume-slider-box" class="relative flex items-center w-11 sm:w-20 h-6 px-0.5 cursor-pointer select-none">
                                <div id="aphim-vol-rail" class="relative w-full rounded-full overflow-hidden pointer-events-none">
                                    <div id="aphim-vol-fill" class="absolute top-0 bottom-0 left-0 rounded-full" style="width: 90%;"></div>
                                </div>
                                <div id="aphim-vol-dot" class="absolute top-1/2 pointer-events-none" style="left: 90%;"></div>
                                <input type="range" id="aphim-volume-slider" min="0" max="1" step="0.01" value="0.9" class="absolute inset-0 w-full h-full opacity-0 cursor-pointer m-0 p-0 z-10" title="Âm lượng">
                            </div>
                        </div>

                        <!-- Current Time / Duration (Clean Modern Sans-Serif) -->
                        <div id="aphim-time-wrapper" class="flex-shrink-0">
                            <span id="aphim-time-current">00:00</span>
                            <span class="aphim-time-divider">/</span>
                            <span id="aphim-time-duration">00:00</span>
                        </div>
                    </div>

                    <!-- Right Group: Next Episode, CC, Audio, Settings, PiP, Fullscreen -->
                    <div id="aphim-right-group" class="flex items-center gap-1 sm:gap-1.5 flex-shrink-0">
                        <!-- Next Episode Button (Bespoke Rounded SVG) -->
                        <button type="button" id="aphim-btn-next" class="aphim-ctrl-btn" title="Tập tiếp theo (N)">
                            <svg viewBox="0 0 24 24" class="aphim-btn-icon aphim-next-svg" fill="currentColor" aria-hidden="true">
                                <path class="aphim-next-tri" d="M5.4 6.1c0-.95 1.04-1.54 1.86-1.05l8.15 4.9c.78.47.78 1.63 0 2.1l-8.15 4.9c-.82.49-1.86-.1-1.86-1.05V6.1z"/>
                                <rect class="aphim-next-bar" x="17.2" y="5.2" width="2.4" height="13.6" rx="1.2"/>
                            </svg>
                        </button>

                        <!-- Subtitle Customizer Button -->
                        <div id="aphim-cc-wrapper" class="relative inline-flex items-center" style="display: none;">
                            <button type="button" id="aphim-btn-cc" class="aphim-ctrl-btn relative" title="Cấu hình phụ đề (CC)">
                                <span class="aphim-cc-badge">CC</span>
                            </button>
                        </div>

                        <!-- Nguồn âm thanh / Song Ngữ Button (Studio Capsule Mic SVG) -->
                        <div id="aphim-audio-wrapper" class="relative inline-flex items-center">
                            <button type="button" id="aphim-btn-audio" class="aphim-ctrl-btn relative" title="Nguồn âm thanh / Phụ đề Song ngữ">
                                <svg viewBox="0 0 24 24" class="aphim-btn-icon aphim-mic-svg" fill="none" stroke="currentColor" stroke-width="2.05" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                    <rect x="8.8" y="3.2" width="6.4" height="10.4" rx="3.2" fill="currentColor" fill-opacity="0.22"/>
                                    <path d="M5.6 10.8a6.4 6.4 0 0 0 12.8 0"/>
                                    <line x1="12" y1="17.2" x2="12" y2="20.6"/>
                                    <line x1="9.2" y1="20.6" x2="14.8" y2="20.6"/>
                                </svg>
                                <span id="aphim-song-badge" style="
                                    position: absolute;
                                    top: 0px;
                                    right: -2px;
                                    background: linear-gradient(135deg, #fcd576 0%, #f59e0b 100%);
                                    color: #07090e;
                                    font-size: 8px;
                                    font-weight: 800;
                                    line-height: 1;
                                    padding: 1.5px 4px;
                                    border-radius: 4px;
                                    letter-spacing: -0.2px;
                                    box-shadow: 0 1px 4px rgba(0,0,0,0.7);
                                    pointer-events: none;
                                    font-family: system-ui, -apple-system, sans-serif;
                                ">Song</span>
                            </button>

                            <!-- Nguồn âm thanh Flyout Menu (Obsidian Cinema Glass) -->
                            <div id="aphim-audio-menu" class="hidden">
                                <div class="aphim-settings-header aphim-audio-header">
                                    <span class="aphim-hdr-title"><span class="aphim-hdr-dot"></span>Nguồn âm thanh</span>
                                    <span class="aphim-audio-badge">AUDIO</span>
                                </div>
                                <div class="aphim-settings-list" id="aphim-audio-options-list">
                                </div>
                            </div>
                        </div>

                        <!-- Settings Button & Multi-Level Flyout Menu (Hexagon Settings) -->
                        <div id="aphim-settings-wrapper" class="relative inline-flex items-center">
                            <button type="button" id="aphim-btn-settings" class="aphim-ctrl-btn" title="Cài đặt">
                                <svg viewBox="0 0 24 24" class="aphim-btn-icon aphim-gear-svg" fill="none" stroke="currentColor" stroke-width="2.05" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                    <path d="M10.75 2.75a2.5 2.5 0 0 1 2.5 0l6.2 3.58a2.5 2.5 0 0 1 1.25 2.16v7.02a2.5 2.5 0 0 1-1.25 2.16l-6.2 3.58a2.5 2.5 0 0 1-2.5 0l-6.2-3.58a2.5 2.5 0 0 1-1.25-2.16V8.49a2.5 2.5 0 0 1 1.25-2.16l6.2-3.58z"/>
                                    <circle cx="12" cy="12" r="3.35" fill="currentColor" fill-opacity="0.18"/>
                                </svg>
                            </button>

                            <!-- Multi-level Settings Flyout Menu (Obsidian Cinema Glass) -->
                            <div id="aphim-settings-menu" class="hidden">
                                <!-- Main Panel -->
                                <div id="aphim-settings-main-panel" class="aphim-settings-panel">
                                    <div class="aphim-settings-header">
                                        <span class="aphim-hdr-title"><span class="aphim-hdr-dot"></span>Cài đặt phát</span>
                                    </div>
                                    <div class="aphim-settings-list">
                                        <!-- Máy chủ -->
                                        <div class="aphim-settings-item" data-target="aphim-panel-server">
                                            <div class="aphim-item-left">
                                                <span class="aphim-item-icon-box" aria-hidden="true">
                                                    <svg class="aphim-item-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round">
                                                        <path d="M4.6 8.3a10.6 10.6 0 0 1 14.8 0"/>
                                                        <path d="M7.7 11.0a6.3 6.3 0 0 1 8.6 0"/>
                                                        <rect x="3.4" y="13.4" width="17.2" height="7.0" rx="2.2" fill="currentColor" fill-opacity="0.18"/>
                                                        <circle cx="7.3" cy="16.9" r="1.0" fill="currentColor" stroke="none"/>
                                                        <circle cx="10.7" cy="16.9" r="1.0" fill="currentColor" stroke="none"/>
                                                        <line x1="14.3" y1="16.9" x2="17.3" y2="16.9"/>
                                                    </svg>
                                                </span>
                                                <span class="aphim-item-label">Máy chủ</span>
                                            </div>
                                            <div class="aphim-item-right">
                                                <span class="aphim-item-value" id="aphim-val-server">Vietsub</span>
                                                <svg class="aphim-item-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                                                    <polyline points="9 18 15 12 9 6"></polyline>
                                                </svg>
                                            </div>
                                        </div>

                                        <!-- Tốc độ phát -->
                                        <div class="aphim-settings-item" data-target="aphim-panel-speed">
                                            <div class="aphim-item-left">
                                                <span class="aphim-item-icon-box" aria-hidden="true">
                                                    <svg class="aphim-item-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round">
                                                        <path d="M4.2 16.5a8.5 8.5 0 1 1 15.6 0" fill="currentColor" fill-opacity="0.14"/>
                                                        <path d="M12 14.2l4.2-4.2"/>
                                                        <circle cx="12" cy="14.5" r="1.75" fill="currentColor" stroke="none"/>
                                                        <line x1="7.5" y1="18.6" x2="16.5" y2="18.6"/>
                                                    </svg>
                                                </span>
                                                <span class="aphim-item-label">Tốc độ phát</span>
                                            </div>
                                            <div class="aphim-item-right">
                                                <span class="aphim-item-value" id="aphim-val-speed">Bình thường</span>
                                                <svg class="aphim-item-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                                                    <polyline points="9 18 15 12 9 6"></polyline>
                                                </svg>
                                            </div>
                                        </div>

                                        <!-- Chất lượng -->
                                        <div class="aphim-settings-item" data-target="aphim-panel-quality">
                                            <div class="aphim-item-left">
                                                <span class="aphim-item-icon-box" aria-hidden="true">
                                                    <svg class="aphim-item-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                                                        <rect x="2.8" y="4.8" width="18.4" height="14.4" rx="3.2" fill="currentColor" fill-opacity="0.16"/>
                                                        <path d="M6.8 9.2v5.6M10.6 9.2v5.6M6.8 12h3.8" stroke-width="1.8"/>
                                                        <path d="M13.6 9.2h1.6a2.3 2.3 0 0 1 0 5.6h-1.6V9.2z" stroke-width="1.8"/>
                                                    </svg>
                                                </span>
                                                <span class="aphim-item-label">Chất lượng</span>
                                            </div>
                                            <div class="aphim-item-right">
                                                <span class="aphim-item-value" id="aphim-val-quality">Auto</span>
                                                <svg class="aphim-item-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                                                    <polyline points="9 18 15 12 9 6"></polyline>
                                                </svg>
                                            </div>
                                        </div>

                                        <!-- Âm thanh -->
                                        <div class="aphim-settings-item" data-target="aphim-panel-audio">
                                            <div class="aphim-item-left">
                                                <span class="aphim-item-icon-box" aria-hidden="true">
                                                    <svg class="aphim-item-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round">
                                                        <path d="M3.8 9.9c0-.6.5-1.1 1.1-1.1h2.5l4-3.1c.72-.56 1.8-.05 1.8.88v10.84c0 .93-1.08 1.44-1.8.88l-4-3.1H4.9c-.6 0-1.1-.5-1.1-1.1V9.9z" fill="currentColor" fill-opacity="0.22"/>
                                                        <path d="M16.2 9.2a4 4 0 0 1 0 5.6"/>
                                                        <path d="M18.9 6.7a7.5 7.5 0 0 1 0 10.6"/>
                                                    </svg>
                                                </span>
                                                <span class="aphim-item-label">Âm thanh</span>
                                            </div>
                                            <div class="aphim-item-right">
                                                <span class="aphim-item-value" id="aphim-val-audio">Mặc định</span>
                                                <svg class="aphim-item-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                                                    <polyline points="9 18 15 12 9 6"></polyline>
                                                </svg>
                                            </div>
                                        </div>

                                        <!-- Tỉ lệ khung hình -->
                                        <div class="aphim-settings-item" data-target="aphim-panel-ratio">
                                            <div class="aphim-item-left">
                                                <span class="aphim-item-icon-box" aria-hidden="true">
                                                    <svg class="aphim-item-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round">
                                                        <rect x="2.8" y="4.8" width="18.4" height="14.4" rx="3.2" fill="currentColor" fill-opacity="0.16"/>
                                                        <path d="M7.2 11.4V8.4h3"/>
                                                        <path d="M16.8 12.6v3h-3"/>
                                                    </svg>
                                                </span>
                                                <span class="aphim-item-label">Tỉ lệ khung hình</span>
                                            </div>
                                            <div class="aphim-item-right">
                                                <span class="aphim-item-value" id="aphim-val-ratio">Mặc định</span>
                                                <svg class="aphim-item-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                                                    <polyline points="9 18 15 12 9 6"></polyline>
                                                </svg>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <!-- Sub-panel: Máy chủ -->
                                <div id="aphim-panel-server" class="aphim-settings-panel aphim-panel-sub hidden">
                                    <div class="aphim-settings-header aphim-sub-header" data-back="main">
                                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                                            <polyline points="15 18 9 12 15 6"></polyline>
                                        </svg>
                                        <span>Máy chủ</span>
                                    </div>
                                    <div class="aphim-settings-list" id="aphim-server-options-list">
                                    </div>
                                </div>

                                <!-- Sub-panel: Tốc độ phát -->
                                <div id="aphim-panel-speed" class="aphim-settings-panel aphim-panel-sub hidden">
                                    <div class="aphim-settings-header aphim-sub-header" data-back="main">
                                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                                            <polyline points="15 18 9 12 15 6"></polyline>
                                        </svg>
                                        <span>Tốc độ phát</span>
                                    </div>
                                    <div class="aphim-settings-list" id="aphim-speed-options-list">
                                        <div class="aphim-sub-opt" data-speed="0.5"><span>0.5x</span><svg class="opt-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
                                        <div class="aphim-sub-opt" data-speed="0.75"><span>0.75x</span><svg class="opt-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
                                        <div class="aphim-sub-opt active" data-speed="1.0"><span>1.0x (Bình thường)</span><svg class="opt-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
                                        <div class="aphim-sub-opt" data-speed="1.25"><span>1.25x</span><svg class="opt-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
                                        <div class="aphim-sub-opt" data-speed="1.5"><span>1.5x</span><svg class="opt-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
                                        <div class="aphim-sub-opt" data-speed="2.0"><span>2.0x</span><svg class="opt-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
                                    </div>
                                </div>

                                <!-- Sub-panel: Chất lượng -->
                                <div id="aphim-panel-quality" class="aphim-settings-panel aphim-panel-sub hidden">
                                    <div class="aphim-settings-header aphim-sub-header" data-back="main">
                                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                                            <polyline points="15 18 9 12 15 6"></polyline>
                                        </svg>
                                        <span>Chất lượng</span>
                                    </div>
                                    <div class="aphim-settings-list" id="aphim-quality-options-list">
                                        <div class="aphim-sub-opt active" data-quality="-1"><span>Tự động (Auto)</span><svg class="opt-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
                                        <div class="aphim-sub-opt" data-quality="1080"><span>1080p Full HD</span><svg class="opt-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
                                        <div class="aphim-sub-opt" data-quality="720"><span>720p HD</span><svg class="opt-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
                                        <div class="aphim-sub-opt" data-quality="480"><span>480p SD</span><svg class="opt-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
                                        <div class="aphim-sub-opt" data-quality="360"><span>360p</span><svg class="opt-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
                                    </div>
                                </div>

                                <!-- Sub-panel: Âm thanh -->
                                <div id="aphim-panel-audio" class="aphim-settings-panel aphim-panel-sub hidden">
                                    <div class="aphim-settings-header aphim-sub-header" data-back="main">
                                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                                            <polyline points="15 18 9 12 15 6"></polyline>
                                        </svg>
                                        <span>Âm thanh</span>
                                    </div>
                                    <div class="aphim-settings-list" id="aphim-panel-audio-options-list">
                                        <div class="aphim-sub-opt active" data-audio="0"><span>Mặc định</span><svg class="opt-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
                                    </div>
                                </div>

                                <!-- Sub-panel: Tỉ lệ khung hình -->
                                <div id="aphim-panel-ratio" class="aphim-settings-panel aphim-panel-sub hidden">
                                    <div class="aphim-settings-header aphim-sub-header" data-back="main">
                                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                                            <polyline points="15 18 9 12 15 6"></polyline>
                                        </svg>
                                        <span>Tỉ lệ khung hình</span>
                                    </div>
                                    <div class="aphim-settings-list" id="aphim-ratio-options-list">
                                        <div class="aphim-sub-opt active" data-ratio="default"><span>Mặc định (Tự động)</span><svg class="opt-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
                                        <div class="aphim-sub-opt" data-ratio="16/9"><span>16:9 (Chuẩn màn ảnh)</span><svg class="opt-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
                                        <div class="aphim-sub-opt" data-ratio="4/3"><span>4:3 (Cổ điển)</span><svg class="opt-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
                                        <div class="aphim-sub-opt" data-ratio="cover"><span>Tràn màn hình (Cắt viền)</span><svg class="opt-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
                                        <div class="aphim-sub-opt" data-ratio="stretch"><span>Kéo giãn (Stretch)</span><svg class="opt-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <!-- Picture-in-Picture Button (Bespoke Rounded SVG) -->
                        <button type="button" id="aphim-btn-pip" class="aphim-ctrl-btn hidden md:flex" title="Hình trong hình (PiP)">
                            <svg viewBox="0 0 24 24" class="aphim-btn-icon aphim-pip-svg" fill="none" stroke="currentColor" stroke-width="2.05" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                <path d="M20.5 10.2V7a3 3 0 0 0-3-3H6.5a3 3 0 0 0-3 3v9.2a3 3 0 0 0 3 3h4.2"/>
                                <rect class="aphim-pip-mini" x="12.2" y="12.4" width="8.6" height="6.8" rx="2" fill="currentColor" stroke="none"/>
                            </svg>
                        </button>

                        <!-- Fullscreen Button (Dual-State Expanding Bracket SVG) -->
                        <button type="button" id="aphim-btn-fs" class="aphim-ctrl-btn" title="Toàn màn hình (F)">
                            <span id="aphim-icon-fs" class="aphim-svg-icon-wrap aphim-fs-icon aphim-fs-wrap" data-fs="0" aria-hidden="true">
                                <svg viewBox="0 0 24 24" class="aphim-btn-icon aphim-fs-enter" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                                    <path class="aphim-fs-tl" d="M4.5 9V6.2a1.7 1.7 0 0 1 1.7-1.7H9"/>
                                    <path class="aphim-fs-tr" d="M15 4.5h2.8a1.7 1.7 0 0 1 1.7 1.7V9"/>
                                    <path class="aphim-fs-br" d="M19.5 15v2.8a1.7 1.7 0 0 1-1.7 1.7H15"/>
                                    <path class="aphim-fs-bl" d="M9 19.5H6.2a1.7 1.7 0 0 1-1.7-1.7V15"/>
                                </svg>
                                <svg viewBox="0 0 24 24" class="aphim-btn-icon aphim-fs-exit" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                                    <path d="M9 4.5v2.8A1.7 1.7 0 0 1 7.3 9H4.5"/>
                                    <path d="M15 4.5v2.8a1.7 1.7 0 0 0 1.7 1.7h2.8"/>
                                    <path d="M19.5 15h-2.8a1.7 1.7 0 0 0-1.7 1.7v2.8"/>
                                    <path d="M4.5 15h2.8A1.7 1.7 0 0 1 9 16.7v2.8"/>
                                </svg>
                            </span>
                        </button>
                    </div>
                </div>
            </div>
        </div>
    `;

    player = document.getElementById('videoPlayer');
    window.player = player;
    if (player && window._isTvcActive) {
        player.muted = true;
        player.volume = 0;
    }
    try { if (player) player.disableRemotePlayback = true; } catch (e) {}

    const wrapper = document.getElementById('aphim-player-wrapper');
    const posterVeil = document.getElementById('aphim-poster-veil');
    if (preservedPlaceholder && wrapper) {
        wrapper.appendChild(preservedPlaceholder);
    }

    // Per-episode mutable media state shared across persistent shell listeners
    const mediaState = {
        swapToken: 0,
        episode: null,
        activeEpSlug: null,
        activeEpName: null,
        isTimeRestored: false,
        resumeStartPosition: -1,
        hlsTelemetryHooks: null,
        waitingStallTimer: null,
        startupWatchdogTimer: null,
        frag0ProgressTimer: null,
        lastSpinnerTimeUpdateCur: -1,
        lastUserSeekAt: 0,
        lastCurStr: '',
        lastDurStr: '',
        nextEpPrewarmTriggered: false
    };

    let placeholderFadeTimer = null;
    function fadeOutBackdropOverlays() {
        if (posterVeil && posterVeil.style.opacity !== '0') {
            posterVeil.style.opacity = '0';
        }
        const ph = document.getElementById('playerPlaceholder');
        if (ph && !ph.dataset.aphimFading) {
            ph.dataset.aphimFading = '1';
            ph.style.opacity = '0';
            ph.style.pointerEvents = 'none';
            if (placeholderFadeTimer) clearTimeout(placeholderFadeTimer);
            placeholderFadeTimer = setTimeout(() => {
                placeholderFadeTimer = null;
                if (ph && ph.parentNode) {
                    try { ph.remove(); } catch (_) {}
                }
            }, 240);
        }
    }

    function showPosterVeil(url) {
        if (!posterVeil || !url) return;
        if (posterVeil.getAttribute('src') !== url) {
            posterVeil.src = url;
        }
        posterVeil.style.opacity = '0.92';
    }

    const bufferingSpinner = document.getElementById('aphim-buffering-spinner');
    let bufferingShowTimer = null;
    let bufferingHideTimer = null;
    let bufferingRevealRaf = 0;
    let bufferingSpinnerWanted = false;
    const setBufferingSpinner = (visible, immediate = false) => {
        if (!bufferingSpinner) return;
        if (visible) {
            // Không bao giờ bật spinner nếu video đã sẵn sàng >= HAVE_FUTURE_DATA và đang chạy trơn tru
            if (player && player.readyState >= 3 && !player.seeking && !player.paused) {
                visible = false;
            }
        }
        if (visible) {
            bufferingSpinnerWanted = true;
            if (bufferingHideTimer) { clearTimeout(bufferingHideTimer); bufferingHideTimer = null; }
            if (bufferingSpinner.style.display === 'flex' && bufferingSpinner.style.opacity === '1') return;
            const revealNow = () => {
                bufferingShowTimer = null;
                if (!bufferingSpinner || !bufferingSpinnerWanted) return;
                if (player && player.readyState >= 3 && !player.seeking && !player.paused) {
                    bufferingSpinnerWanted = false;
                    return;
                }
                bufferingSpinner.style.display = 'flex';
                if (bufferingRevealRaf) { cancelAnimationFrame(bufferingRevealRaf); bufferingRevealRaf = 0; }
                bufferingRevealRaf = requestAnimationFrame(() => {
                    bufferingRevealRaf = 0;
                    if (!bufferingSpinner || !bufferingSpinnerWanted) return;
                    if (player && player.readyState >= 3 && !player.seeking && !player.paused) {
                        bufferingSpinnerWanted = false;
                        bufferingSpinner.style.opacity = '0';
                        bufferingSpinner.style.display = 'none';
                        return;
                    }
                    bufferingSpinner.style.opacity = '1';
                });
            };
            if (immediate) {
                if (bufferingShowTimer) { clearTimeout(bufferingShowTimer); bufferingShowTimer = null; }
                revealNow();
            } else if (!bufferingShowTimer) {
                // Trễ thông minh 450ms: tua nhanh <0.45s KHÔNG nháy vòng quay, tải lâu hơn mới hiện mượt
                bufferingShowTimer = setTimeout(revealNow, 450);
            }
        } else {
            bufferingSpinnerWanted = false;
            if (bufferingShowTimer) { clearTimeout(bufferingShowTimer); bufferingShowTimer = null; }
            if (bufferingRevealRaf) { cancelAnimationFrame(bufferingRevealRaf); bufferingRevealRaf = 0; }
            if (bufferingSpinner.style.display === 'none' && bufferingSpinner.style.opacity === '0') return;
            bufferingSpinner.style.opacity = '0';
            if (bufferingHideTimer) clearTimeout(bufferingHideTimer);
            bufferingHideTimer = setTimeout(() => {
                bufferingHideTimer = null;
                if (bufferingSpinner && !bufferingSpinnerWanted && bufferingSpinner.style.opacity === '0') {
                    bufferingSpinner.style.display = 'none';
                }
            }, 180);
        }
    };
    window._aphimSetBufferingSpinner = setBufferingSpinner;

    const controls = document.getElementById('aphim-controls');
    const btnPlay = document.getElementById('aphim-btn-play');
    const iconPlay = document.getElementById('aphim-icon-play');
    const btnRewind = document.getElementById('aphim-btn-rewind');
    const btnForward = document.getElementById('aphim-btn-forward');
    const btnNext = document.getElementById('aphim-btn-next');
    const btnVolume = document.getElementById('aphim-btn-volume');
    const iconVolume = document.getElementById('aphim-icon-volume');
    const volumeSlider = document.getElementById('aphim-volume-slider');
    const timeCurrent = document.getElementById('aphim-time-current');
    const timeDuration = document.getElementById('aphim-time-duration');
    const timelineContainer = document.getElementById('aphim-timeline-container');
    const bufferBar = document.getElementById('aphim-buffer-bar');
    const progressBar = document.getElementById('aphim-progress-bar');
    const scrubberDot = document.getElementById('aphim-scrubber-dot');
    const hoverTime = document.getElementById('aphim-hover-time');
    const btnSettings = document.getElementById('aphim-btn-settings');
    const settingsMenu = document.getElementById('aphim-settings-menu');
    const btnAudio = document.getElementById('aphim-btn-audio');
    const audioMenu = document.getElementById('aphim-audio-menu');
    const audioOptionsList = document.getElementById('aphim-audio-options-list');
    const valServer = document.getElementById('aphim-val-server');
    const valSpeed = document.getElementById('aphim-val-speed');
    const valQuality = document.getElementById('aphim-val-quality');
    const valRatio = document.getElementById('aphim-val-ratio');
    const serverOptionsList = document.getElementById('aphim-server-options-list');
    const qualityOptionsList = document.getElementById('aphim-quality-options-list');
    const btnPip = document.getElementById('aphim-btn-pip');
    const btnFs = document.getElementById('aphim-btn-fs');
    const iconFs = document.getElementById('aphim-icon-fs');
    const clickzone = document.getElementById('aphim-clickzone');
    const centerIndicator = document.getElementById('aphim-center-indicator');
    const centerIcon = document.getElementById('aphim-center-icon');
    const seekOverlayEl = document.getElementById('aphim-seek-overlay');
    const seekBadgeInnerEl = document.getElementById('aphim-seek-badge-inner');
    const seekSvgFwdEl = document.getElementById('aphim-seek-svg-fwd');
    const seekSvgBackEl = document.getElementById('aphim-seek-svg-back');
    const seekTextValEl = document.getElementById('aphim-seek-text-val');

    // UI helper: YouTube-Style Seek Overlay (Left/Right split, 3-chevron wave, strict mutual exclusion with Play/Pause bezel)
    let seekOverlayTimer = null;
    let lastSeekOverlayAt = 0;
    function showSeekOverlay(text, isForward, isMobileTouchArc = false) {
        if (!seekOverlayEl) return;
        const dir = (isForward === true) ? 'fwd' : ((isForward === false) ? 'back' : 'none');

        // Mutual exclusion: NEVER let Play/Pause bezel overlap Seek overlay!
        if (dir !== 'none') {
            lastSeekOverlayAt = Date.now();
            if (centerIndicatorTimer) { clearTimeout(centerIndicatorTimer); centerIndicatorTimer = null; }
            if (centerIndicator) centerIndicator.classList.remove('active');
        }

        seekOverlayEl.classList.remove(
            'aphim-seek-center',
            'aphim-seek-pill',
            'aphim-seek-side-left',
            'aphim-seek-side-right',
            'aphim-seek-arc-left',
            'aphim-seek-arc-right'
        );

        if (dir !== 'none') {
            if (isMobileTouchArc) {
                seekOverlayEl.classList.add(dir === 'fwd' ? 'aphim-seek-arc-right' : 'aphim-seek-arc-left');
            } else {
                seekOverlayEl.classList.add(dir === 'fwd' ? 'aphim-seek-side-right' : 'aphim-seek-side-left');
            }
        } else {
            seekOverlayEl.classList.add('aphim-seek-pill');
        }

        seekOverlayEl.setAttribute('data-dir', dir);
        if (seekSvgFwdEl) seekSvgFwdEl.style.display = (dir === 'fwd') ? '' : 'none';
        if (seekSvgBackEl) seekSvgBackEl.style.display = (dir === 'back') ? '' : 'none';

        // Format clean YouTube-style label: "+10s" -> "10 giây", "-20s" -> "20 giây" when directional arrow is shown
        let displayLabel = String(text || '').trim();
        if (dir !== 'none') {
            const secMatch = displayLabel.match(/^[+-]?(\d+)\s*s$/i);
            if (secMatch) displayLabel = `${secMatch[1]} giây`;
        }
        if (seekTextValEl) seekTextValEl.textContent = displayLabel;

        if (seekBadgeInnerEl) {
            seekBadgeInnerEl.classList.remove('aphim-seek-animated');
            void seekBadgeInnerEl.offsetWidth;
            seekBadgeInnerEl.classList.add('aphim-seek-animated');
        }
        // Instant 0ms snap-in (zero fade-in lag), crisp fast fade-out
        seekOverlayEl.classList.add('is-visible');
        seekOverlayEl.style.opacity = '1';
        if (seekOverlayTimer) clearTimeout(seekOverlayTimer);
        seekOverlayTimer = setTimeout(() => {
            seekOverlayTimer = null;
            if (seekOverlayEl) {
                seekOverlayEl.classList.remove('is-visible');
                seekOverlayEl.style.opacity = '0';
            }
        }, dir !== 'none' ? 380 : 580);
    }
    window._aphimShowSeekOverlay = showSeekOverlay;

    // UI helper: zero-reflow Play/Pause icon state sync
    function setPlayIconState(isPlaying) {
        if (iconPlay) iconPlay.setAttribute('data-state', isPlaying ? 'pause' : 'play');
    }

    // UI helper: YouTube-Style Center Play/Pause Bezel (snappy 360ms expand-fade, never overlaps Seek overlay)
    let centerIndicatorTimer = null;
    function pulseCenterIndicator(isPlay) {
        if (!centerIndicator) return;
        // Skip center bezel right after a ±10s seek auto-resumes playback so Play icon NEVER overlaps Seek!
        if (Date.now() - lastSeekOverlayAt < 480) return;
        if (seekOverlayEl && seekOverlayEl.style.opacity === '1') {
            seekOverlayEl.classList.remove('is-visible');
            seekOverlayEl.style.opacity = '0';
            if (seekOverlayTimer) { clearTimeout(seekOverlayTimer); seekOverlayTimer = null; }
        }
        centerIndicator.setAttribute('data-state', isPlay ? 'play' : 'pause');
        if (centerIndicatorTimer) clearTimeout(centerIndicatorTimer);
        centerIndicator.classList.remove('active');
        void centerIndicator.offsetWidth;
        centerIndicator.classList.add('active');
        centerIndicatorTimer = setTimeout(() => {
            centerIndicatorTimer = null;
            centerIndicator.classList.remove('active');
        }, 370);
    }

    // Toggle Play/Pause (0ms optimistic icon switch for instant tactile feel)
    function togglePlayPause() {
        if (player.paused) {
            setPlayIconState(true);
            if ((player.muted || player.volume === 0) && !window._aphimUserMuted && !window._isTvcActive) {
                player.muted = false;
                if (!player.volume || player.volume === 0) player.volume = lastVolume > 0 ? lastVolume : 0.9;
                if (typeof updateVolumeIcon === 'function') updateVolumeIcon(player.volume, false);
                if (typeof updateUnmuteBanner === 'function') updateUnmuteBanner();
            }
            player.play().catch(e => { setPlayIconState(false); console.log('Play prevented:', e); });
        } else {
            setPlayIconState(false);
            player.pause();
        }
    }

    // Nhận diện thiết bị cảm ứng di động/tablet (KHÔNG bắt nhầm laptop Windows có màn hình cảm ứng!)
    function isMobileOrFullscreenMode() {
        const ua = navigator.userAgent || navigator.vendor || '';
        if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua)) return true;
        const isCoarse = Boolean(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
        const isHoverNone = Boolean(window.matchMedia && window.matchMedia('(hover: none)').matches);
        if (isCoarse && isHoverNone) return true;
        if (isCoarse && window.innerWidth <= 1024) return true;
        if (window.innerWidth <= 768) return true;
        return false;
    }

    // Bật / Tắt thanh tiến trình và thanh điều khiển controls (Hiện khi đang ẩn, Ẩn khi đang hiện)
    let lastTouchActionTime = 0;
    function toggleControlsVisibility() {
        if (!controls) return;
        const isHidden = controls.classList.contains('aphim-controls-hidden') || 
                         controls.style.opacity === '0' || 
                         controls.style.visibility === 'hidden';
        if (isHidden) {
            showControls(3800);
        } else {
            if (typeof isAnyPopupOpen === 'function' && isAnyPopupOpen()) {
                const sMenu = document.getElementById('aphim-settings-menu');
                const aMenu = document.getElementById('aphim-audio-menu');
                const subM = document.getElementById('aphim-sub-modal');
                if (sMenu) sMenu.classList.add('hidden');
                if (aMenu) aMenu.classList.add('hidden');
                if (subM) subM.classList.add('hidden');
            }
            hideControls(true);
        }
    }

    if (btnPlay) btnPlay.onclick = togglePlayPause;
    if (clickzone) {
        clickzone.onclick = (e) => {
            // Tự động bật âm thanh ngay khi người dùng click vào video nếu trước đó bị Autoplay mute hoặc volume = 0
            if (player && (player.muted || player.volume === 0) && !window._aphimUserMuted && !window._isTvcActive) {
                const wasPlaying = !player.paused;
                player.muted = false;
                if (!player.volume || player.volume === 0) player.volume = lastVolume > 0 ? lastVolume : 0.9;
                if (typeof updateVolumeIcon === 'function') updateVolumeIcon(player.volume, false);
                if (typeof updateUnmuteBanner === 'function') updateUnmuteBanner();
                if (wasPlaying && player.paused) {
                    player.play().catch(() => {});
                }
            }
            // Chống xung đột nếu vừa chạm ngón tay trên màn hình trong vòng 450ms
            if (Date.now() - lastTouchActionTime < 450) return;

            // 📱 Mobile (Dọc & Xoay Ngang) & Mở toàn màn hình Fullscreen (như YouTube, Netflix...):
            // Ấn vào giữa màn hình thì BẬT / TẮT thanh tiến trình controls, TUYỆT ĐỐI KHÔNG DỪNG PHIM!
            // Khi muốn dừng phim thì người dùng ấn trực tiếp nút Play/Pause (btnPlay).
            if (isMobileOrFullscreenMode()) {
                toggleControlsVisibility();
                return;
            }

            // 🖥️ Desktop xem ở cửa sổ nhỏ/vừa: Click để Play/Pause
            togglePlayPause();
        };
    }

    // Seek 10s with snappy spring rotation feedback (tức thì 0ms, không nghẽn)
    if (btnRewind) {
        const handleRewind = (e) => {
            if (e) {
                if (e.cancelable) e.preventDefault();
                e.stopPropagation();
            }
            btnRewind.classList.remove('aphim-kick-back');
            requestAnimationFrame(() => btnRewind.classList.add('aphim-kick-back'));
            clearTimeout(btnRewind._kickT);
            btnRewind._kickT = setTimeout(() => btnRewind.classList.remove('aphim-kick-back'), 280);
            
            const newTime = Math.max(0, (player.currentTime || 0) - 10);
            player.currentTime = newTime;
            if (player.duration) {
                scheduleTimelineRender(newTime / player.duration, null);
                if (timeCurrent) {
                    const curStr = formatPlayerTime(newTime, player.duration >= 3600);
                    mediaState.lastCurStr = curStr;
                    timeCurrent.textContent = curStr;
                }
            }
            if (player._dualSubHandler) player._dualSubHandler();
            showSeekOverlay('-10s', false);
            if (player.paused) {
                player.play().catch(() => {});
            }
        };
        btnRewind.onclick = handleRewind;
        btnRewind.addEventListener('touchend', handleRewind);
    }
    if (btnForward) {
        const handleForward = (e) => {
            if (e) {
                if (e.cancelable) e.preventDefault();
                e.stopPropagation();
            }
            btnForward.classList.remove('aphim-kick-fwd');
            requestAnimationFrame(() => btnForward.classList.add('aphim-kick-fwd'));
            clearTimeout(btnForward._kickT);
            btnForward._kickT = setTimeout(() => btnForward.classList.remove('aphim-kick-fwd'), 280);

            const newTime = Math.min(player.duration || 0, (player.currentTime || 0) + 10);
            player.currentTime = newTime;
            if (player.duration) {
                scheduleTimelineRender(newTime / player.duration, null);
                if (timeCurrent) {
                    const curStr = formatPlayerTime(newTime, player.duration >= 3600);
                    mediaState.lastCurStr = curStr;
                    timeCurrent.textContent = curStr;
                }
            }
            if (player._dualSubHandler) player._dualSubHandler();
            showSeekOverlay('+10s', true);
            if (player.paused) {
                player.play().catch(() => {});
            }
        };
        btnForward.onclick = handleForward;
        btnForward.addEventListener('touchend', handleForward);
    }
    if (btnNext) {
        btnNext.onclick = () => {
            btnNext.classList.remove('aphim-kick-next');
            requestAnimationFrame(() => btnNext.classList.add('aphim-kick-next'));
            clearTimeout(btnNext._kickT);
            btnNext._kickT = setTimeout(() => btnNext.classList.remove('aphim-kick-next'), 240);
            playNextEpisode();
        };
    }

    // Volume Slider & Mute
    let lastVolume = (typeof window._aphimUserVolume === 'number' && window._aphimUserVolume > 0 && window._aphimUserVolume <= 1)
        ? window._aphimUserVolume
        : 0.9;
    function getRestoredVolume() {
        if (typeof window._aphimUserVolume === 'number' && window._aphimUserVolume > 0 && window._aphimUserVolume <= 1) {
            return window._aphimUserVolume;
        }
        return lastVolume > 0 ? lastVolume : 0.9;
    }
    function updateVolumeSliderFill(vol) {
        const pct = Math.max(0, Math.min(100, (vol * 100))).toFixed(1);
        const fill = document.getElementById('aphim-vol-fill');
        const dot = document.getElementById('aphim-vol-dot');
        if (fill) fill.style.width = `${pct}%`;
        if (dot) dot.style.left = `${pct}%`;
        if (volumeSlider) {
            volumeSlider.value = vol;
            volumeSlider.style.setProperty('--vol-pct', `${pct}%`);
        }
    }

    function updateVolumeIcon(vol, muted) {
        if (!iconVolume) return;
        const nextState = (muted || vol === 0) ? 'muted' : (vol < 0.5 ? 'low' : 'high');
        if (iconVolume.getAttribute('data-vol-state') !== nextState) {
            iconVolume.setAttribute('data-vol-state', nextState);
        }
        updateVolumeSliderFill(muted ? 0 : vol);
    }

    if (volumeSlider) {
        volumeSlider.oninput = (e) => {
            const val = parseFloat(e.target.value);
            player.volume = val;
            player.muted = (val === 0);
            window._aphimUserMuted = (val === 0);
            if (val > 0) {
                lastVolume = val;
                window._aphimUserVolume = val;
            }
            updateVolumeIcon(val, player.muted);
            updateUnmuteBanner();
        };
    }

    let lastVolTapTime = 0;
    function toggleVolumeMute(e) {
        if (e) {
            e.stopPropagation();
            if (e.cancelable && e.type === 'touchend') e.preventDefault();
        }
        const now = Date.now();
        if (now - lastVolTapTime < 350) return;
        lastVolTapTime = now;

        if (player.muted || player.volume === 0) {
            window._aphimUserMuted = false;
            player.muted = false;
            player.volume = getRestoredVolume();
            if (volumeSlider) volumeSlider.value = player.volume;
        } else {
            lastVolume = player.volume;
            window._aphimUserVolume = player.volume;
            window._aphimUserMuted = true;
            player.muted = true;
            if (volumeSlider) volumeSlider.value = 0;
        }
        updateVolumeIcon(player.volume, player.muted);
        updateUnmuteBanner();
    }
    if (btnVolume) {
        btnVolume.onclick = toggleVolumeMute;
        btnVolume.addEventListener('touchend', toggleVolumeMute, { passive: false });
    }

    // Đồng bộ trạng thái Volume & Mute liên tục theo native HTML5 video
    player.addEventListener('volumechange', () => {
        const isMuted = player.muted || player.volume === 0;
        updateVolumeIcon(player.volume, player.muted);
        if (volumeSlider) {
            volumeSlider.value = isMuted ? 0 : player.volume;
        }
        updateUnmuteBanner();
    });

    function updateUnmuteBanner() {
        let banner = document.getElementById('aphim-unmute-banner');
        const shouldShow = Boolean(
            !window._isTvcActive &&
            player &&
            !player.paused &&
            (player.muted || player.volume === 0)
        );
        if (shouldShow) {
            if (!banner && wrapper) {
                banner = document.createElement('button');
                banner.id = 'aphim-unmute-banner';
                banner.type = 'button';
                banner.className = 'aphim-unmute-pill';
                banner.innerHTML = '<span class="material-icons-round" style="font-size: 18px;">volume_off</span> <span>Bấm để bật âm thanh</span>';
                const handleBannerUnmute = (e) => {
                    if (e) {
                        e.stopPropagation();
                        if (e.cancelable && e.type === 'touchend') e.preventDefault();
                    }
                    window._aphimUserMuted = false;
                    player.muted = false;
                    player.volume = getRestoredVolume();
                    updateVolumeIcon(player.volume, false);
                    if (banner && banner.parentNode) banner.remove();
                    detachAutoUnmuteListeners();
                    if (player.paused && !window._isTvcActive) {
                        player.play().catch(() => {});
                    }
                };
                banner.onclick = handleBannerUnmute;
                banner.addEventListener('touchend', handleBannerUnmute, { passive: false });
                wrapper.appendChild(banner);
            }
        } else if (banner) {
            banner.remove();
        }
    }
    player.addEventListener('play', updateUnmuteBanner);
    player.addEventListener('playing', updateUnmuteBanner);
    player.addEventListener('pause', updateUnmuteBanner);

    // Đồng bộ icon loa + thanh kéo + pill bật tiếng ngay sau khi gắn listener volumechange
    updateVolumeIcon(player.volume !== undefined ? player.volume : 0.9, Boolean(player.muted));
    updateUnmuteBanner();

    let _autoUnmuteListenersBound = false;
    function detachAutoUnmuteListeners() {
        if (!_autoUnmuteListenersBound) return;
        _autoUnmuteListenersBound = false;
        document.removeEventListener('click', autoUnmuteOnUserInteraction);
        document.removeEventListener('keydown', autoUnmuteOnUserInteraction);
        document.removeEventListener('touchend', autoUnmuteOnUserInteraction);
    }

    function autoUnmuteOnUserInteraction(e) {
        try {
            // Chưa gỡ khi TVC đang chạy để tránh tự hủy sớm trước khi phim chính phát
            if (window._isTvcActive) return;
            if (window._aphimUserMuted) {
                detachAutoUnmuteListeners();
                return;
            }
            const t = e && e.target;
            // Bỏ qua cú click từ chính #playerPlaceholder lúc mở phim
            if (t && t.closest && t.closest('#playerPlaceholder')) return;
            // Bỏ qua khi thao tác chính là nút loa / banner bật tiếng / phím M để handler của chúng tự xử lý
            const onVolumeUi = t && t.closest && t.closest('#aphim-volume-wrapper, #aphim-unmute-banner');
            const isMKey = e && (e.code === 'KeyM' || e.key === 'm' || e.key === 'M');
            if (!onVolumeUi && !isMKey && player && (player.muted || player.volume === 0)) {
                const wasPlaying = !player.paused;
                player.muted = false;
                player.volume = getRestoredVolume();
                updateVolumeIcon(player.volume, false);
                updateUnmuteBanner();
                // Nếu trình duyệt vừa tự pause khi bỏ mute trong gesture -> tiếp tục phát ngay trong cùng gesture!
                if (wasPlaying) {
                    if (player.paused) {
                        player.play().catch(() => {});
                    } else {
                        Promise.resolve().then(() => {
                            if (wasPlaying && !window._isTvcActive && player && player.paused) {
                                player.play().catch(() => {});
                            }
                        });
                    }
                }
            }
            if (!window._isTvcActive && player && !player.muted && player.volume > 0) {
                detachAutoUnmuteListeners();
            }
        } catch (err) {}
    }

    function armAutoUnmuteListeners() {
        if (_autoUnmuteListenersBound || shellSig.aborted) return;
        _autoUnmuteListenersBound = true;
        // 🛡️ Chỉ dùng click / touchend / keydown (TUYỆT ĐỐI KHÔNG dùng touchstart vì Chromium không coi touchstart là user activation -> gây auto-pause video trên Mobile!)
        document.addEventListener('click', autoUnmuteOnUserInteraction, { passive: true, signal: shellSig });
        document.addEventListener('keydown', autoUnmuteOnUserInteraction, { passive: true, signal: shellSig });
        document.addEventListener('touchend', autoUnmuteOnUserInteraction, { passive: true, signal: shellSig });
    }

    // Đăng ký trì hoãn 1 tick (setTimeout 0) để cú click mở phim từ #playerPlaceholder không tự kích hoạt & hủy listener ngay sau 3ms
    setTimeout(() => {
        if (!shellSig.aborted) armAutoUnmuteListeners();
    }, 0);

    window._aphimSyncVolumeAndBanner = () => {
        if (!player) return;
        updateVolumeIcon(player.volume, player.muted);
        updateUnmuteBanner();
        if (!window._isTvcActive && !window._aphimUserMuted && (player.muted || player.volume === 0)) {
            armAutoUnmuteListeners();
        }
    };

    // Timeline Scrubbing & Hover Preview (GPU scaleX + translate3d, cached timelineRect, 1 rAF batch, 0 idle global listeners)
    let isDraggingTimeline = false;
    let wasPlayingBeforeDrag = false;
    let timelineRectCache = null;
    let lastDragPct = 0;
    let lastHoverPct = -1;
    let lastHoverVisible = false;
    let pendingTimelinePct = null;
    let pendingBufPct = null;
    let timelineRafId = 0;
    let lastScrubEndAt = 0;

    function refreshTimelineRect() {
        if (!timelineContainer) return null;
        const r = timelineContainer.getBoundingClientRect();
        if (r && r.width > 0) timelineRectCache = r;
        return timelineRectCache;
    }

    let timelineRO = null;
    if (timelineContainer && typeof ResizeObserver !== 'undefined') {
        timelineRO = new ResizeObserver(() => {
            timelineRectCache = null;
        });
        timelineRO.observe(timelineContainer);
    }

    function applyTimelineGpuFrame() {
        timelineRafId = 0;
        const rect = timelineRectCache || refreshTimelineRect();
        const railW = (rect && rect.width > 0) ? rect.width : 0;

        if (pendingTimelinePct !== null) {
            const p = Math.max(0, Math.min(1, pendingTimelinePct));
            pendingTimelinePct = null;
            if (progressBar) progressBar.style.transform = `scaleX(${p.toFixed(5)})`;
            if (scrubberDot && railW > 0) {
                const xPx = (p * railW).toFixed(2);
                scrubberDot.style.setProperty('--scrub-x', `${xPx}px`);
            }
        }
        if (pendingBufPct !== null) {
            const b = Math.max(0, Math.min(1, pendingBufPct));
            pendingBufPct = null;
            if (bufferBar) bufferBar.style.transform = `scaleX(${b.toFixed(5)})`;
        }
        if (hoverTime && lastHoverVisible && lastHoverPct >= 0 && railW > 0 && player && player.duration) {
            const clampedPct = Math.max(0.035, Math.min(0.965, lastHoverPct));
            const hPx = (clampedPct * railW).toFixed(2);
            hoverTime.style.setProperty('--hover-x', `${hPx}px`);
            const targetTime = lastHoverPct * player.duration;
            const hasHours = (player.duration >= 3600);
            hoverTime.textContent = formatPlayerTime(targetTime, hasHours);
            hoverTime.style.opacity = '1';
        }
    }

    function scheduleTimelineRender(progressPct, bufPct) {
        if (typeof progressPct === 'number') pendingTimelinePct = progressPct;
        if (typeof bufPct === 'number') pendingBufPct = bufPct;
        if (!timelineRafId) {
            timelineRafId = requestAnimationFrame(applyTimelineGpuFrame);
        }
    }

    function resetTimelineUI() {
        lastDragPct = 0;
        lastHoverVisible = false;
        mediaState.lastCurStr = '';
        mediaState.lastDurStr = '';
        if (timeCurrent) timeCurrent.textContent = '00:00';
        if (timeDuration) timeDuration.textContent = '00:00';
        if (hoverTime) hoverTime.style.opacity = '0';
        scheduleTimelineRender(0, 0);
    }

    function getTimelinePercentage(e) {
        if (!timelineContainer) return lastDragPct || 0;
        const rect = timelineRectCache || refreshTimelineRect();
        if (!rect || !rect.width) return lastDragPct || 0;
        let clientX = 0;
        if (e && e.touches && e.touches.length > 0) {
            clientX = e.touches[0].clientX;
        } else if (e && e.changedTouches && e.changedTouches.length > 0) {
            clientX = e.changedTouches[0].clientX;
        } else if (e && e.clientX !== undefined) {
            clientX = e.clientX;
        } else {
            return lastDragPct || 0;
        }
        return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    }

    function renderScrubUI(pct) {
        if (!player || !player.duration) return;
        lastDragPct = pct;
        lastHoverPct = pct;
        lastHoverVisible = true;
        const targetTime = pct * player.duration;
        const hasHours = (player.duration >= 3600);
        const curStr = formatPlayerTime(targetTime, hasHours);
        if (timeCurrent && curStr !== mediaState.lastCurStr) {
            mediaState.lastCurStr = curStr;
            timeCurrent.textContent = curStr;
        }
        scheduleTimelineRender(pct, null);
    }

    let scrubMoveListenerBound = false;
    function detachWindowScrubListeners() {
        if (!scrubMoveListenerBound) return;
        scrubMoveListenerBound = false;
        window.removeEventListener('pointermove', handleScrubMove);
        window.removeEventListener('pointerup', handleScrubEnd);
        window.removeEventListener('pointercancel', handleScrubEnd);
        window.removeEventListener('touchmove', handleScrubMove);
        window.removeEventListener('touchend', handleScrubEnd);
        window.removeEventListener('touchcancel', handleScrubEnd);
    }

    function handleScrubStart(e) {
        if (!player || !player.duration || !timelineContainer) return;
        if (e.type === 'pointerdown' && e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
        if (e.cancelable && (e.type === 'touchstart' || e.pointerType === 'touch')) e.preventDefault();
        e.stopPropagation();
        refreshTimelineRect();
        isDraggingTimeline = true;
        wasPlayingBeforeDrag = !player.paused;
        timelineContainer.classList.add('is-scrubbing');

        if (!scrubMoveListenerBound) {
            scrubMoveListenerBound = true;
            window.addEventListener('pointermove', handleScrubMove, { passive: false, signal: shellSig });
            window.addEventListener('pointerup', handleScrubEnd, { passive: true, signal: shellSig });
            window.addEventListener('pointercancel', handleScrubEnd, { passive: true, signal: shellSig });
            window.addEventListener('touchmove', handleScrubMove, { passive: false, signal: shellSig });
            window.addEventListener('touchend', handleScrubEnd, { passive: true, signal: shellSig });
            window.addEventListener('touchcancel', handleScrubEnd, { passive: true, signal: shellSig });
        }

        const pct = getTimelinePercentage(e);
        renderScrubUI(pct);
        showControls();
    }

    function handleScrubMove(e) {
        if (!isDraggingTimeline || !player || !player.duration) return;
        if (e.cancelable) e.preventDefault();
        e.stopPropagation();
        const pct = getTimelinePercentage(e);
        renderScrubUI(pct);
        showControls();
    }

    function handleScrubEnd(e) {
        if (!isDraggingTimeline) return;
        isDraggingTimeline = false;
        detachWindowScrubListeners();
        lastScrubEndAt = Date.now();
        if (timelineContainer) timelineContainer.classList.remove('is-scrubbing');

        const pct = getTimelinePercentage(e);
        renderScrubUI(pct);
        lastHoverVisible = false;
        if (hoverTime) hoverTime.style.opacity = '0';

        if (player && player.duration) {
            const targetTime = pct * player.duration;
            // hls.js tự lắng nghe sự kiện seeking native — KHÔNG gọi hls.startLoad() thừa gây hủy gói đang tải!
            player.currentTime = targetTime;
        }
        if (wasPlayingBeforeDrag && player && player.paused) {
            player.play().catch(err => console.log('Resume playback error:', err));
        }
        showControls(3800);
        doSaveProgress();
    }

    if (timelineContainer) {
        timelineContainer.addEventListener('pointerdown', handleScrubStart, { passive: false });
        timelineContainer.addEventListener('pointerenter', () => {
            refreshTimelineRect();
        }, { passive: true });

        timelineContainer.addEventListener('click', (e) => {
            // Chặn double-seek: pointerdown -> pointerup (handleScrubEnd) đã seek xong ngay trước click 1ms!
            if (Date.now() - lastScrubEndAt < 300) return;
            if (!player || !player.duration) return;
            refreshTimelineRect();
            const pct = getTimelinePercentage(e);
            renderScrubUI(pct);
            lastHoverVisible = false;
            if (hoverTime) hoverTime.style.opacity = '0';
            const targetTime = pct * player.duration;
            player.currentTime = targetTime;
            if (player.paused) {
                player.play().catch(() => {});
            }
            showControls(3800);
            doSaveProgress();
        });

        timelineContainer.addEventListener('pointermove', (e) => {
            if (isDraggingTimeline || !player || !player.duration || e.pointerType === 'touch') return;
            lastHoverPct = getTimelinePercentage(e);
            lastHoverVisible = true;
            scheduleTimelineRender(null, null);
        }, { passive: true });

        timelineContainer.addEventListener('pointerleave', () => {
            lastHoverVisible = false;
            if (hoverTime && !isDraggingTimeline) hoverTime.style.opacity = '0';
        }, { passive: true });
    }

    // Playback Speed Menu
    // ─── SETTINGS FLYOUT MENU CONTROLLER ───
    function showSettingsPanel(panelId) {
        if (!settingsMenu) return;
        const allPanels = settingsMenu.querySelectorAll('.aphim-settings-panel');
        allPanels.forEach(p => p.classList.add('hidden'));
        const targetPanel = document.getElementById(panelId);
        if (targetPanel) {
            targetPanel.classList.remove('hidden');
            const list = targetPanel.querySelector('.aphim-settings-list');
            if (list) {
                list.scrollTop = 0;
                if (window.innerWidth <= 640) {
                    if (panelId === 'aphim-settings-main-panel') {
                        list.style.maxHeight = 'none';
                        list.style.overflow = 'visible';
                    } else {
                        list.style.maxHeight = '140px';
                        list.style.overflowY = 'auto';
                    }
                }
            }
        }
        if (window.innerWidth <= 640) {
            settingsMenu.style.maxHeight = (panelId === 'aphim-settings-main-panel') ? '185px' : '180px';
            settingsMenu.style.overflow = 'hidden';
            settingsMenu.style.display = 'flex';
            settingsMenu.style.flexDirection = 'column';
        }
    }

    function refreshSettingsServers() {
        if (!serverOptionsList) return;
        if (!currentMovie || !currentMovie.episodes || currentMovie.episodes.length === 0) {
            serverOptionsList.innerHTML = '<div class="px-4 py-2 text-xs text-white/50 text-center">Không có danh sách máy chủ</div>';
            return;
        }

        const categoryCounts = {};
        currentMovie.episodes.forEach(s => {
            const lang = getLangTag(s, currentMovie);
            categoryCounts[lang] = (categoryCounts[lang] || 0) + 1;
        });

        const categoryIndices = {};
        let currentActiveName = 'Vietsub';

        serverOptionsList.innerHTML = currentMovie.episodes.map((s, idx) => {
            const isActive = (idx === currentServerIndex);
            const lang = getLangTag(s, currentMovie);
            categoryIndices[lang] = (categoryIndices[lang] || 0) + 1;
            
            let sName = lang;
            if (categoryCounts[lang] > 1) {
                sName = (categoryIndices[lang] === 1) ? `${lang} (Chính)` : `${lang} #${categoryIndices[lang]}`;
            }
            if (isActive) currentActiveName = sName;

            // Đọc dữ liệu ping từ Ping Engine
            const pingData = (window.getServerPingDataSync && window.getServerPingDataSync(s, idx)) || null;
            const pingText = pingData ? (pingData.ok ? `${pingData.ping} ms` : (pingData.text || 'Lỗi')) : 'Đang đo...';
            const pingColor = pingData ? (pingData.ok ? (pingData.status === 'fast' ? 'text-emerald-400' : (pingData.status === 'good' ? 'text-amber-400' : 'text-rose-400')) : 'text-rose-400') : 'text-gray-400';
            const signalSvg = (window.renderSignalBars && window.renderSignalBars(pingData ? pingData.status : 'loading', true)) || `
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" class="flex-shrink-0">
                    <rect x="2" y="15" width="3.5" height="6" rx="1" fill="#64748b" />
                    <rect x="7.5" y="11" width="3.5" height="10" rx="1" fill="#64748b" />
                    <rect x="13" y="7" width="3.5" height="14" rx="1" fill="#64748b" />
                    <rect x="18.5" y="3" width="3.5" height="18" rx="1" fill="#64748b" />
                </svg>
            `;

            return `
                <div class="aphim-sub-opt ${isActive ? 'active' : ''}" data-server-idx="${idx}" style="display: flex !important; align-items: center !important; justify-content: space-between !important; padding: 7px 10px !important;">
                    <div style="display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1;">
                        <div id="settings-server-signal-${idx}" style="width: 22px; height: 22px; min-width: 22px; border-radius: 6px; background: rgba(255,255,255,0.06); display: flex; align-items: center; justify-content: center; flex-shrink: 0;">
                            ${signalSvg}
                        </div>
                        <span class="truncate" style="font-weight: ${isActive ? '700' : '500'}; font-size: 13px; color: ${isActive ? '#fcd576' : '#f8fafc'};">${sName}</span>
                        ${isActive ? '<span style="color: #fcd576; font-size: 12px; font-weight: 800; margin-left: 2px;">✓</span>' : ''}
                    </div>
                    <div style="display: flex; align-items: center; gap: 6px; flex-shrink: 0;">
                        <span id="settings-server-ping-${idx}" class="${pingColor}" style="font-size: 11px; font-weight: 700;">${pingText}</span>
                        <svg class="opt-check" style="${isActive ? 'opacity: 1 !important;' : 'opacity: 0 !important;'}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                            <polyline points="20 6 9 17 4 12"></polyline>
                        </svg>
                    </div>
                </div>
            `;
        }).join('');

        if (valServer) valServer.textContent = currentActiveName;

        // Kích hoạt đo ping nền nếu chưa có
        if (typeof window.triggerMeasureAllPings === 'function') {
            window.triggerMeasureAllPings();
        }

        const sOpts = serverOptionsList.querySelectorAll('.aphim-sub-opt');
        sOpts.forEach(opt => {
            opt.onclick = (e) => {
                e.stopPropagation();
                const idx = parseInt(opt.dataset.serverIdx);
                if (typeof window.changeServer === 'function') {
                    window.changeServer(idx);
                }
                refreshSettingsServers();
                showSettingsPanel('aphim-settings-main-panel');
            };
        });
    }

    function refreshSettingsQuality() {
        if (!qualityOptionsList) return;
        const curHls = window.hlsInstance || window.hls;
        if (curHls && curHls.levels && curHls.levels.length > 0) {
            const curLvl = curHls.currentLevel;
            let currentQualityLabel = (curLvl === -1) ? 'Tự động' : `${curHls.levels[curLvl]?.height || 'HD'}p`;
            if (valQuality) valQuality.textContent = currentQualityLabel;

            let html = `
                <div class="aphim-sub-opt ${curLvl === -1 ? 'active' : ''}" data-quality="-1">
                    <span>Tự động (Auto)</span>
                    <svg class="opt-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                        <polyline points="20 6 9 17 4 12"></polyline>
                    </svg>
                </div>
            `;
            curHls.levels.forEach((lvl, idx) => {
                const label = `${lvl.height}p ${lvl.height >= 1080 ? 'Full HD' : lvl.height >= 720 ? 'HD' : ''}`.trim();
                html += `
                    <div class="aphim-sub-opt ${curLvl === idx ? 'active' : ''}" data-quality="${idx}">
                        <span>${label}</span>
                        <svg class="opt-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                            <polyline points="20 6 9 17 4 12"></polyline>
                        </svg>
                    </div>
                `;
            });
            qualityOptionsList.innerHTML = html;

            const qOpts = qualityOptionsList.querySelectorAll('.aphim-sub-opt');
            qOpts.forEach(opt => {
                opt.onclick = (e) => {
                    e.stopPropagation();
                    const qIdx = parseInt(opt.dataset.quality);
                    if (curHls) {
                        curHls.currentLevel = qIdx;
                        try {
                            localStorage.setItem('aphim_preferred_quality', qIdx.toString());
                            // Lưu thêm độ phân giải thật (height) vì index level mỗi phim khác nhau
                            const lvlHeight = (curHls.levels && curHls.levels[qIdx]) ? (curHls.levels[qIdx].height || 0) : 0;
                            if (lvlHeight > 0) {
                                localStorage.setItem('aphim_preferred_quality_height', String(lvlHeight));
                            }
                        } catch(err) {}
                    }
                    refreshSettingsQuality();
                    showSettingsPanel('aphim-settings-main-panel');
                };
            });
        } else {
            if (valQuality) valQuality.textContent = 'Auto (FHD)';
        }
    }

    function refreshSettingsAudio() {
        const audioList = document.getElementById('aphim-panel-audio-options-list');
        const valAudio = document.getElementById('aphim-val-audio');
        if (!audioList) return;
        const curHls = window.hlsInstance || window.hls;
        if (curHls && curHls.audioTracks && curHls.audioTracks.length > 0) {
            const curAud = curHls.audioTrack;
            let currentLabel = curHls.audioTracks[curAud]?.name || curHls.audioTracks[curAud]?.lang || 'Mặc định';
            if (valAudio) valAudio.textContent = currentLabel;

            let html = '';
            curHls.audioTracks.forEach((track, idx) => {
                const label = track.name || track.lang || `Audio ${idx + 1}`;
                html += `
                    <div class="aphim-sub-opt ${curAud === idx ? 'active' : ''}" data-audio="${idx}">
                        <span>${label}</span>
                        <svg class="opt-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                            <polyline points="20 6 9 17 4 12"></polyline>
                        </svg>
                    </div>
                `;
            });
            audioList.innerHTML = html;

            const aOpts = audioList.querySelectorAll('.aphim-sub-opt');
            aOpts.forEach(opt => {
                opt.onclick = (e) => {
                    e.stopPropagation();
                    const aIdx = parseInt(opt.dataset.audio, 10);
                    if (curHls) {
                        curHls.audioTrack = aIdx;
                    }
                    refreshSettingsAudio();
                    showSettingsPanel('aphim-settings-main-panel');
                };
            });
        } else {
            if (valAudio) valAudio.textContent = 'Mặc định';
        }
    }

    if (btnSettings && settingsMenu) {
        let lastSettingsTapTime = 0;
        function toggleSettingsMenu(e) {
            if (e) {
                e.stopPropagation();
                if (e.cancelable && e.type === 'touchend') e.preventDefault();
            }
            const now = Date.now();
            if (now - lastSettingsTapTime < 350) return;
            lastSettingsTapTime = now;

            const isHidden = settingsMenu.classList.contains('hidden');
            if (isHidden) {
                if (audioMenu) {
                    audioMenu.classList.add('hidden');
                }
                if (btnAudio) btnAudio.classList.remove('is-active');
                const modal = document.getElementById('aphim-sub-modal');
                if (modal) {
                    modal.classList.add('hidden');
                    if (wrapper) wrapper.classList.remove('aphim-sub-open');
                }
                showSettingsPanel('aphim-settings-main-panel');
                refreshSettingsServers();
                refreshSettingsQuality();
                refreshSettingsAudio();
                settingsMenu.classList.remove('hidden');
                settingsMenu.scrollTop = 0;
                settingsMenu.querySelectorAll('.aphim-settings-list').forEach(l => { l.scrollTop = 0; });
                btnSettings.classList.add('is-active');
                if (wrapper) wrapper.classList.add('aphim-menu-open');
                showControls(6000);
            } else {
                settingsMenu.classList.add('hidden');
                btnSettings.classList.remove('is-active');
                if (wrapper) wrapper.classList.remove('aphim-menu-open');
            }
        }

        btnSettings.onclick = toggleSettingsMenu;
        btnSettings.addEventListener('touchend', toggleSettingsMenu, { passive: false });

        const navItems = settingsMenu.querySelectorAll('.aphim-settings-item');
        navItems.forEach(item => {
            item.onclick = (e) => {
                e.stopPropagation();
                const target = item.dataset.target;
                if (target === 'aphim-panel-server') {
                    refreshSettingsServers();
                    showSettingsPanel('aphim-panel-server');
                } else if (target === 'aphim-panel-speed') {
                    showSettingsPanel('aphim-panel-speed');
                } else if (target === 'aphim-panel-quality') {
                    refreshSettingsQuality();
                    showSettingsPanel('aphim-panel-quality');
                } else if (target === 'aphim-panel-audio') {
                    refreshSettingsAudio();
                    showSettingsPanel('aphim-panel-audio');
                } else if (target === 'aphim-panel-ratio') {
                    showSettingsPanel('aphim-panel-ratio');
                }
            };
        });

        const backHeaders = settingsMenu.querySelectorAll('.aphim-sub-header');
        backHeaders.forEach(hdr => {
            hdr.onclick = (e) => {
                e.stopPropagation();
                showSettingsPanel('aphim-settings-main-panel');
            };
        });

        const speedPanel = document.getElementById('aphim-panel-speed');
        if (speedPanel) {
            const speedOpts = speedPanel.querySelectorAll('.aphim-sub-opt');
            speedOpts.forEach(opt => {
                opt.onclick = (e) => {
                    e.stopPropagation();
                    const rate = parseFloat(opt.dataset.speed);
                    player.playbackRate = rate;
                    speedOpts.forEach(o => o.classList.remove('active'));
                    opt.classList.add('active');
                    if (valSpeed) valSpeed.textContent = (rate === 1.0) ? 'Bình thường' : `${rate}x`;
                    try { localStorage.setItem('aphim_playback_speed', rate); } catch (err) {}
                    showSettingsPanel('aphim-settings-main-panel');
                };
            });
        }

        const ratioPanel = document.getElementById('aphim-panel-ratio');
        if (ratioPanel) {
            const ratioOpts = ratioPanel.querySelectorAll('.aphim-sub-opt');
            ratioOpts.forEach(opt => {
                opt.onclick = (e) => {
                    e.stopPropagation();
                    const ratio = opt.dataset.ratio;
                    ratioOpts.forEach(o => o.classList.remove('active'));
                    opt.classList.add('active');

                    if (ratio === '16/9') {
                        player.style.objectFit = 'contain';
                        player.style.aspectRatio = '16 / 9';
                        if (valRatio) valRatio.textContent = '16:9';
                    } else if (ratio === '4/3') {
                        player.style.objectFit = 'contain';
                        player.style.aspectRatio = '4 / 3';
                        if (valRatio) valRatio.textContent = '4:3';
                    } else if (ratio === 'cover') {
                        player.style.objectFit = 'cover';
                        player.style.aspectRatio = '';
                        if (valRatio) valRatio.textContent = 'Tràn viền';
                    } else if (ratio === 'stretch') {
                        player.style.objectFit = 'fill';
                        player.style.aspectRatio = '';
                        if (valRatio) valRatio.textContent = 'Kéo giãn';
                    } else {
                        player.style.objectFit = 'contain';
                        player.style.aspectRatio = '';
                        if (valRatio) valRatio.textContent = 'Mặc định';
                    }
                    try { localStorage.setItem('aphim_aspect_ratio', ratio); } catch (err) {}
                    showSettingsPanel('aphim-settings-main-panel');
                };
            });
        }

        ['click', 'touchend'].forEach(evt => {
            document.addEventListener(evt, (e) => {
                if (!settingsMenu || settingsMenu.classList.contains('hidden')) return;
                if (e.target.closest('#aphim-settings-menu') || e.target.closest('#aphim-btn-settings') || e.target.closest('#aphim-settings-wrapper')) {
                    return;
                }
                settingsMenu.classList.add('hidden');
                btnSettings.classList.remove('is-active');
                if (wrapper) wrapper.classList.remove('aphim-menu-open');
            }, { passive: true, signal: shellSig });
        });
    }

    // 🎧 NGUỒN ÂM THANH & PHỤ ĐỀ SONG NGỮ (VIỆT - HÀN / DUAL SUBTITLES)
    function parseWebVTT(vttText) {
        if (!vttText || typeof vttText !== 'string') return [];
        const cues = [];
        function parseTime(tStr) {
            if (!tStr) return 0;
            const cleanStr = tStr.trim().replace(',', '.');
            const p = cleanStr.split(':');
            if (p.length === 3) {
                return (parseFloat(p[0]) || 0) * 3600 + (parseFloat(p[1]) || 0) * 60 + (parseFloat(p[2]) || 0);
            } else if (p.length === 2) {
                return (parseFloat(p[0]) || 0) * 60 + (parseFloat(p[1]) || 0);
            }
            return 0;
        }
        function decodeVttCueLine(rawLine) {
            return String(rawLine || '')
                .replace(/<[^>]*>/g, '')
                .replace(/&(?:lrm|rlm);|[\u200E\u200F\u202A-\u202E\u2066-\u2069]/gi, '')
                .replace(/&nbsp;/gi, ' ')
                .replace(/&quot;/gi, '"')
                .replace(/&apos;|&#0*39;/gi, "'")
                .replace(/&lt;/gi, '<')
                .replace(/&gt;/gi, '>')
                .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
                    const cp = parseInt(hex, 16);
                    return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
                })
                .replace(/&#(\d+);/g, (_, dec) => {
                    const cp = parseInt(dec, 10);
                    return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
                })
                .replace(/&amp;/gi, '&')
                .trim();
        }
        const blocks = vttText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split(/\n\s*\n/);
        for (const block of blocks) {
            const lines = block.trim().split('\n');
            for (let i = 0; i < lines.length; i++) {
                if (lines[i].includes('-->')) {
                    const [startStr, endStr] = lines[i].split('-->');
                    const start = parseTime(startStr);
                    const end = parseTime(endStr ? endStr.trim().split(/\s+/)[0] : '');
                    const text = lines.slice(i + 1).map(decodeVttCueLine).filter(Boolean).join('\n');
                    if (end > start && text) {
                        cues.push({ start, end, text });
                    }
                    break;
                }
            }
        }
        cues.sort((a, b) => a.start - b.start);
        return cues;
    }

    // ⚡ Lazy VSMov VTT / Signed-URL cache (0ms on revisit, race-guarded by swapToken)
    window._aphimLazyVsmovSubCache = window._aphimLazyVsmovSubCache || new Map();

    function fetchVsmovSubtitleMetaLazy(embedUrl) {
        const cleanEmbed = String(embedUrl || '').trim();
        if (!cleanEmbed || !VSMOV_VIDEO_EMBED_RE.test(cleanEmbed)) return Promise.resolve(null);
        const cached = window._aphimLazyVsmovSubCache.get(cleanEmbed);
        if (cached) return Promise.resolve(cached);
        return fetch(`/api/vsmov-subtitles?embed=${encodeURIComponent(cleanEmbed)}`)
            .then(r => (r.ok ? r.json() : null))
            .then(data => {
                if (data && data.ok) {
                    window._aphimLazyVsmovSubCache.set(cleanEmbed, data);
                    return data;
                }
                return null;
            })
            .catch(() => null);
    }

    // ⚡ Lazy SofaFlix VodPhim Extras cache (tập 4+ của máy chủ Song Ngữ SofaFlix)
    window._aphimLazySofaExtrasCache = window._aphimLazySofaExtrasCache || new Map();

    function fetchSofaflixExtrasLazy(episodeId) {
        const cleanId = String(episodeId || '').trim();
        if (!cleanId || !/^[a-f0-9]{16,64}$/i.test(cleanId)) return Promise.resolve(null);
        const cached = window._aphimLazySofaExtrasCache.get(cleanId);
        if (cached) return Promise.resolve(cached);
        return fetch(`/api/sofaflix/extras?episode_id=${encodeURIComponent(cleanId)}`)
            .then(r => (r.ok ? r.json() : null))
            .then(data => {
                if (data && data.ok && Array.isArray(data.subtitles) && data.subtitles.length > 0) {
                    window._aphimLazySofaExtrasCache.set(cleanId, data.subtitles);
                    return data.subtitles;
                }
                return null;
            })
            .catch(() => null);
    }

    function setupDualSubtitles(ep, videoEl) {
        const subTopEl = document.getElementById('aphim-sub-top');
        const subBottomEl = document.getElementById('aphim-sub-bottom');
        const overlayEl = document.getElementById('aphim-dual-subtitles-overlay');
        if (!subTopEl || !subBottomEl || !videoEl) return;

        // Race-guard token per subtitle mount so slow async VTT/lazy fetches never overwrite a newer episode
        const subRunId = (videoEl._aphimSubRunId || 0) + 1;
        videoEl._aphimSubRunId = subRunId;
        const reqSwapToken = mediaState.swapToken;
        // Reset RAM subtitle config cache on every episode/server mount so Vietsub <-> Song Ngữ never leaks stale mode/activeTab
        window._aphimSubConfigCache = null;

        function clearAndHideSubOverlay() {
            window._aphimCustomSubOverlayActive = false;
            subTopEl.textContent = '';
            subTopEl.style.display = 'none';
            subBottomEl.textContent = '';
            subBottomEl.style.display = 'none';
            if (overlayEl) {
                overlayEl.style.display = 'none';
                overlayEl.classList.add('aphim-sub-hidden');
            }
            if (videoEl._stopSubLoop) videoEl._stopSubLoop();
            if (videoEl._cleanupDualSubListeners) videoEl._cleanupDualSubListeners();
            // Dọn sạch mọi native <track> đã chèn ở máy chủ VTT trước đó (tránh Persistent Player Shell lưu lại track cũ sang máy chủ hardsub/thuyết minh)
            try {
                if (videoEl.textTracks) {
                    for (let i = 0; i < videoEl.textTracks.length; i++) {
                        try { videoEl.textTracks[i].mode = 'disabled'; } catch (_) {}
                    }
                }
                videoEl.querySelectorAll('track[data-native-dual="true"]').forEach((el) => {
                    try { el.remove(); } catch (_) {}
                });
            } catch (_) {}
        }

        // 🛡️ Phân loại chính xác máy chủ hiện tại (Song Ngữ vs Thuyết Minh/Lồng Tiếng vs Vietsub)
        let srvListForDual = [];
        if (currentMovie && Array.isArray(currentMovie.episodes) && currentMovie.episodes.length > 0) {
            srvListForDual = currentMovie.episodes;
        } else if (window.initialEpisodes && Array.isArray(window.initialEpisodes) && window.initialEpisodes.length > 0) {
            srvListForDual = window.initialEpisodes;
        }

        const curSrv = (currentMovie && currentMovie.episodes && currentMovie.episodes[currentServerIndex]) || null;
        const curSrvName = curSrv ? (curSrv.original_server_name || curSrv.server_name || '').toLowerCase() : '';
        const isSongNguServer = curSrvName.includes('song ngữ') || curSrvName.includes('song ngu') || curSrvName.includes('bilingual');
        const isDubbedServer = !isSongNguServer && (
            curSrvName.includes('thuyết minh') ||
            curSrvName.includes('thuyet minh') ||
            curSrvName.includes('lồng tiếng') ||
            curSrvName.includes('long tieng')
        );

        // Trường hợp C1: Thuyết Minh / Lồng Tiếng -> TUYỆT ĐỐI ẩn overlay, không mượn phụ đề Song Ngữ
        if (isDubbedServer) {
            clearAndHideSubOverlay();
            return;
        }

        // Lấy danh sách phụ đề của tập hiện tại
        let subtitles = (ep && Array.isArray(ep.subtitles) && ep.subtitles.length > 0) ? ep.subtitles : [];

        // 🌟 Lazy load phụ đề đa ngữ cho tập 4+ của Song Ngữ SofaFlix (KHÔNG lấy nhầm phụ đề tập 1 khi tập hiện tại có episode_id riêng!)
        const sofaEpId = (ep && typeof ep.episode_id === 'string') ? ep.episode_id.trim() : '';
        if (subtitles.length === 0 && sofaEpId && /^[a-f0-9]{16,64}$/i.test(sofaEpId) && !ep._sofaExtrasLazyChecked && (ep._sofaExtrasAttempts || 0) < 2) {
            ep._sofaExtrasAttempts = (ep._sofaExtrasAttempts || 0) + 1;
            clearAndHideSubOverlay();
            fetchSofaflixExtrasLazy(sofaEpId).then((fetchedSubs) => {
                if (Array.isArray(fetchedSubs) && fetchedSubs.length > 0) {
                    ep._sofaExtrasLazyChecked = true;
                    ep.subtitles = fetchedSubs;
                    if (videoEl._aphimSubRunId === subRunId && mediaState.swapToken === reqSwapToken && mediaState.episode === ep) {
                        if (typeof window._aphimUpdateAudioMenu === 'function') window._aphimUpdateAudioMenu();
                        setupSubtitleCustomizer(ep, videoEl);
                        setupDualSubtitles(ep, videoEl);
                    }
                } else if (ep._sofaExtrasAttempts < 2) {
                    setTimeout(() => {
                        if (videoEl._aphimSubRunId === subRunId && mediaState.swapToken === reqSwapToken && mediaState.episode === ep && (!ep.subtitles || ep.subtitles.length === 0)) {
                            setupDualSubtitles(ep, videoEl);
                        }
                    }, 1000);
                }
            });
            return;
        }

        // 🌟 CHỈ KHI LÀ MÁY CHỦ SONG NGỮ: Nếu bản thân chưa có subtitles (và không có episode_id riêng) thì chỉ kế thừa đúng TẬP từ các máy chủ Song Ngữ khác (tuyệt đối không lấy Tập 1 đè Tập 5 và không lấy 1 track Vietsub VSMov đè Song Ngữ)
        if (isSongNguServer && subtitles.length === 0 && !sofaEpId) {
            const epNum = (typeof extractEpNum === 'function') ? (extractEpNum(ep?.slug) || extractEpNum(ep?.name)) : null;
            for (const srv of srvListForDual) {
                if (!srv || srv === curSrv || !isBilingualServer(srv) || !Array.isArray(srv.server_data)) continue;
                const match = srv.server_data.find(e => {
                    const n = (typeof extractEpNum === 'function') ? (extractEpNum(e.slug) || extractEpNum(e.name)) : null;
                    return (epNum !== null && n === epNum) && Array.isArray(e.subtitles) && e.subtitles.length > 0;
                });
                if (match && Array.isArray(match.subtitles) && match.subtitles.length > 0) {
                    subtitles = match.subtitles;
                    if (ep) ep.subtitles = match.subtitles;
                    break;
                }
            }
        }

        // Trường hợp C2: Tập đã xác nhận hardsub (hoặc không phải VSMov soft-sub) & không có phụ đề rời -> ẩn sạch overlay
        if (!subtitles || subtitles.length === 0) {
            clearAndHideSubOverlay();

            // Trường hợp B: Tập VSMov Vietsub (chưa kịp warm VTT lúc SSR lạnh hoặc tập 11+) có link_embed hợp lệ và chưa xác nhận hardsub -> gọi lazy /api/vsmov-subtitles (có 1 lần retry nếu lạnh)
            const embedStr = (ep && typeof ep.link_embed === 'string') ? ep.link_embed.trim() : '';
            if (!isSongNguServer && ep && ep.has_hardsub !== true && embedStr && VSMOV_VIDEO_EMBED_RE.test(embedStr) && !ep._vsmovLazyChecked && (ep._vsmovLazyAttempts || 0) < 2) {
                ep._vsmovLazyAttempts = (ep._vsmovLazyAttempts || 0) + 1;
                fetchVsmovSubtitleMetaLazy(embedStr).then((meta) => {
                    if (!meta || !meta.ok) {
                        if (ep._vsmovLazyAttempts < 2) {
                            setTimeout(() => {
                                if (videoEl._aphimSubRunId === subRunId && mediaState.swapToken === reqSwapToken && mediaState.episode === ep && (!ep.subtitles || ep.subtitles.length === 0)) {
                                    setupDualSubtitles(ep, videoEl);
                                }
                            }, 1200);
                        }
                        return;
                    }
                    ep._vsmovLazyChecked = true;
                    if (typeof meta.has_hardsub === 'boolean') ep.has_hardsub = meta.has_hardsub;
                    if (typeof meta.has_vietsub === 'boolean') ep.has_vietsub = meta.has_vietsub;
                    if (meta.subtitle_status) ep.subtitle_status = meta.subtitle_status;
                    if (meta.link_m3u8 && meta.link_m3u8 !== ep.link_m3u8) {
                        ep._signedLinkM3u8 = meta.link_m3u8;
                        if (meta.link_m3u8.includes('token=')) ep.link_m3u8 = meta.link_m3u8;
                    }
                    if (Array.isArray(meta.subtitles) && meta.subtitles.length > 0) {
                        ep.subtitles = meta.subtitles;
                        // Chỉ gắn hiển thị nếu người dùng vẫn đang ở đúng tập & phiên phát này (chống race khi đổi tập nhanh)
                        if (videoEl._aphimSubRunId === subRunId && mediaState.swapToken === reqSwapToken && mediaState.episode === ep) {
                            if (typeof window._aphimUpdateAudioMenu === 'function') window._aphimUpdateAudioMenu();
                            setupSubtitleCustomizer(ep, videoEl);
                            setupDualSubtitles(ep, videoEl);
                        }
                    }
                });
            }
            return;
        }

        window._aphimCustomSubOverlayActive = true;
        if (overlayEl) {
            overlayEl.classList.remove('aphim-sub-hidden');
            overlayEl.style.display = 'flex';
        }

        const savedSubPos = localStorage.getItem('aphim_sub_pos') || 'bottom';
        if (overlayEl) {
            overlayEl.classList.toggle('aphim-sub-pos-top', savedSubPos === 'top');
        }

        subTopEl.textContent = '';
        subTopEl.style.display = 'none';
        subBottomEl.textContent = '';
        subBottomEl.style.display = 'none';

        // 🌟 Nạp ngay cấu hình màu sắc & căn chỉnh khoảng cách người dùng đã lưu từ trước (Bền vững qua mọi phim / tập)
        try {
            const rawSaved = localStorage.getItem('aphim_sub_custom_config');
            if (rawSaved) {
                const parsed = JSON.parse(rawSaved);
                const wrapper = document.getElementById('aphim-player-wrapper');
                if (wrapper) {
                    if (parsed.sub1 && parsed.sub1.color) {
                        wrapper.style.setProperty('--aphim-sub-top-color', parsed.sub1.color);
                    }
                    if (parsed.sub2 && parsed.sub2.color) {
                        wrapper.style.setProperty('--aphim-sub-bottom-color', parsed.sub2.color);
                    }
                    if (parsed.font) {
                        wrapper.style.setProperty('--aphim-sub-font-family', parsed.font);
                    }
                    if (typeof parsed.userOffset === 'number') {
                        wrapper.style.setProperty('--aphim-sub-user-offset', parsed.userOffset + 'px');
                    }
                }
            }
        } catch (e) {}

        function updateSubResponsiveMetrics() {
            const wrapper = document.getElementById('aphim-player-wrapper');
            const overlay = document.getElementById('aphim-dual-subtitles-overlay');
            if (!wrapper || !videoEl) return;
            const wRect = wrapper.getBoundingClientRect();
            if (wRect.width === 0 || wRect.height === 0) return;

            const wW = wRect.width;
            const wH = wRect.height;

            const vW = videoEl.videoWidth || 16;
            const vH = videoEl.videoHeight || 9;
            const videoRatio = vW / vH;
            const containerRatio = wW / wH;

            let actualVideoH, actualVideoW, barBottom;
            if (containerRatio > videoRatio) {
                // Video chạm cạnh trên & cạnh dưới wrapper (letterbox 2 bên)
                actualVideoH = wH;
                actualVideoW = wH * videoRatio;
                barBottom = 0;
            } else {
                // Video chạm cạnh trái & cạnh phải wrapper (letterbox trên & dưới)
                actualVideoW = wW;
                actualVideoH = wW / videoRatio;
                barBottom = Math.max(0, (wH - actualVideoH) / 2);
            }

            const isFullscreen = !!(document.fullscreenElement || document.webkitFullscreenElement || wrapper.classList.contains('aphim-web-fullscreen'));
            const isMobile = (wW <= 768 || window.innerWidth <= 768 || window.innerHeight <= 520 || (screen && screen.width <= 768) || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent));
            const isLandscape = (window.innerWidth > window.innerHeight) || (window.matchMedia && window.matchMedia('(orientation: landscape)').matches);
            const isMobilePortrait = isMobile && !isLandscape && !isFullscreen;
            const isMobileLandscape = (isMobile && isLandscape) || actualVideoH <= 500;

            let subClearance;
            let fontSize;

            if (isMobilePortrait) {
                // 📱 Màn hình mobile dọc: Đặt clearance 50-68px để song ngữ luôn nổi trên thanh controls
                subClearance = Math.max(50, Math.min(68, Math.round(actualVideoH * 0.22)));
                fontSize = Math.max(12, Math.min(13.5, Math.round(actualVideoH * 0.052)));
            } else if (isMobileLandscape) {
                // 📱 Màn hình ngang trên Mobile (Landscape / Fullscreen):
                subClearance = Math.max(22, Math.min(36, Math.round(actualVideoH * 0.07)));
                fontSize = Math.max(13, Math.min(16, Math.round(actualVideoH * 0.04)));
            } else {
                // 🖥️ Desktop (thường & Fullscreen):
                subClearance = Math.max(34, Math.min(52, Math.round(actualVideoH * 0.07)));
                fontSize = Math.max(16, Math.min(22, Math.round(actualVideoH * 0.035)));
            }

            const baselineOffset = Math.round(barBottom + subClearance);

            wrapper.style.setProperty('--aphim-sub-offset', baselineOffset + 'px');
            wrapper.style.setProperty('--aphim-sub-font-size', fontSize + 'px');

            // Đọc userOffset từ config đã lưu
            let uOffset = 0;
            try {
                const s = localStorage.getItem('aphim_sub_custom_config');
                if (s) {
                    const parsed = JSON.parse(s);
                    if (typeof parsed.userOffset === 'number') {
                        uOffset = parsed.userOffset;
                    }
                }
            } catch(e) {}
            wrapper.style.setProperty('--aphim-sub-user-offset', uOffset + 'px');

            if (overlay) {
                overlay.style.setProperty('padding-bottom', (baselineOffset + uOffset) + 'px', 'important');
            }

            // 🛡️ Tự động nhận diện và căn chỉnh Blur Mask (chỉ bật trên Song Ngữ nếu user chọn, mặc định 'off' để VSMov trong trẻo 100%)
            const blurMask = document.getElementById('aphim-hardsub-blur-mask');
            if (blurMask) {
                let blurMode = 'off';
                try {
                    const saved = localStorage.getItem('aphim_sub_custom_config');
                    if (saved) {
                        const parsed = JSON.parse(saved);
                        if (parsed.blurMask) blurMode = parsed.blurMask;
                    }
                } catch(e) {}
                if (window._aphimSubConfig && window._aphimSubConfig.blurMask) {
                    blurMode = window._aphimSubConfig.blurMask;
                }

                if (!isSongNguServer || blurMode === 'off') {
                    blurMask.style.display = 'none';
                } else {
                    blurMask.style.display = 'block';
                    blurMask.className = `pointer-events-none absolute z-15 blur-style-${blurMode}`;

                    // Chiều rộng: Chiếm dải đáy của video (không bao giờ tràn ra viền đen letterbox)
                    let maskW;
                    if (isMobilePortrait) {
                        maskW = Math.round(actualVideoW * 0.94);
                    } else if (isMobileLandscape) {
                        maskW = Math.min(780, Math.round(actualVideoW * 0.88));
                    } else {
                        maskW = Math.min(940, Math.round(actualVideoW * 0.84));
                    }

                    // Chiều cao: Vừa vặn che trọn 2 dòng chữ hardsub cũ của video
                    let maskH;
                    if (isMobilePortrait) {
                        maskH = Math.max(46, Math.min(74, Math.round(actualVideoH * 0.15)));
                    } else if (isMobileLandscape) {
                        maskH = Math.max(40, Math.min(68, Math.round(actualVideoH * 0.13)));
                    } else {
                        maskH = Math.max(56, Math.min(88, Math.round(actualVideoH * 0.115)));
                    }

                    // Vị trí bottom: Khớp dải đáy của phụ đề
                    const maskBottom = Math.round(barBottom + subClearance - (maskH * 0.2) + uOffset);

                    blurMask.style.width = maskW + 'px';
                    blurMask.style.height = maskH + 'px';
                    blurMask.style.bottom = maskBottom + 'px';
                    blurMask.style.left = '50%';
                    blurMask.style.transform = 'translateX(-50%)';
                }
            }

            if (typeof window._aphimApplySubStyles === 'function') {
                window._aphimApplySubStyles();
            }
        }

        updateSubResponsiveMetrics();
        if (videoEl._subResizeHandler) {
            window.removeEventListener('resize', videoEl._subResizeHandler);
            document.removeEventListener('fullscreenchange', videoEl._subResizeHandler);
            document.removeEventListener('webkitfullscreenchange', videoEl._subResizeHandler);
        }
        videoEl._subResizeHandler = updateSubResponsiveMetrics;
        window.addEventListener('resize', updateSubResponsiveMetrics, { passive: true, signal: shellSig });
        document.addEventListener('fullscreenchange', updateSubResponsiveMetrics, { signal: shellSig });
        document.addEventListener('webkitfullscreenchange', updateSubResponsiveMetrics, { signal: shellSig });
        if (!videoEl._subMetaListenersBound) {
            videoEl._subMetaListenersBound = true;
            videoEl.addEventListener('loadedmetadata', () => {
                if (typeof videoEl._subResizeHandler === 'function') videoEl._subResizeHandler();
            });
            videoEl.addEventListener('resize', () => {
                if (typeof videoEl._subResizeHandler === 'function') videoEl._subResizeHandler();
            });
        }

        if (window.ResizeObserver) {
            const wrapper = document.getElementById('aphim-player-wrapper');
            if (wrapper) {
                if (wrapper._subRO) wrapper._subRO.disconnect();
                wrapper._subRO = new ResizeObserver(updateSubResponsiveMetrics);
                wrapper._subRO.observe(wrapper);
            }
        }

        // 🎬 Helper: Kiểm tra thiết bị có đang ở chế độ Portrait hay không
        function getIsPortrait() {
            const wrapper = document.getElementById('aphim-player-wrapper');
            if (!wrapper) return false;
            const isFullscreen = !!(document.fullscreenElement || document.webkitFullscreenElement || wrapper.classList.contains('aphim-web-fullscreen'));
            return !isFullscreen && (wrapper.clientWidth <= 580 || (window.innerWidth <= 640 && window.innerHeight > window.innerWidth));
        }

        // 🎬 Helper: Dọn dẹp text phụ đề, loại bỏ trùng lặp câu liên tiếp (chống lặp 2 dòng như ảnh 6)
        function cleanSubText(rawText) {
            if (!rawText) return '';
            const stripped = rawText.replace(/<[^>]+>/g, '');
            const lines = stripped.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
            const deduped = [];
            for (const line of lines) {
                if (deduped.length === 0 || deduped[deduped.length - 1] !== line) {
                    deduped.push(line);
                }
            }
            return deduped.join('\n');
        }

        // ⚡ BỘ NHỚ ĐỆM RAM CACHE CUES (0ms tức thì khi thoát ra vào lại hoặc chuyển phim/tập)
        if (!window._aphimVttCueCache) {
            window._aphimVttCueCache = new Map();
        }

        let topCues = [];
        let bottomCues = [];
        let currentBottomText = '';
        let currentTopText = '';
        const lastTopIdx = { val: 0 };
        const lastBottomIdx = { val: 0 };

        // ⚡ Thuật toán tìm kiếm active cue chuẩn xác 100%, 0ms giật lag, hỗ trợ tua, lệch thời gian & đối thoại chồng lấn
        function findActiveCue(cues, t, syncOffset = 0) {
            if (!cues || cues.length === 0) return null;
            const targetTime = t + (syncOffset || 0);

            // ⚡ Binary search O(log N) tìm candidate cue gần nhất: 0ms lag, không tốn CPU trên mobile
            let low = 0, high = cues.length - 1;
            let candidate = -1;

            while (low <= high) {
                const mid = (low + high) >> 1;
                if (cues[mid].start <= targetTime) {
                    candidate = mid;
                    low = mid + 1;
                } else {
                    high = mid - 1;
                }
            }

            if (candidate !== -1) {
                const c = cues[candidate];
                if (targetTime >= c.start && targetTime <= c.end) {
                    return c;
                }
                // Kiểm tra tối đa 3 cue liền kề trước đó trong trường hợp lời thoại chồng lấn (overlapping dialogue)
                for (let i = candidate - 1; i >= Math.max(0, candidate - 3); i--) {
                    const prev = cues[i];
                    if (targetTime >= prev.start && targetTime <= prev.end) {
                        return prev;
                    }
                }
            }
            return null;
        }

        // 🎬 Helper: Định dạng chuẩn thời gian WebVTT (hh:mm:ss.mmm) - Chuẩn 100% 3 chữ số millisecond, chống lỗi .1000
        function formatVttTime(totalSeconds) {
            const totalMs = Math.max(0, Math.round(Number(totalSeconds || 0) * 1000));
            const h = Math.floor(totalMs / 3600000);
            const m = Math.floor((totalMs % 3600000) / 60000);
            const s = Math.floor((totalMs % 60000) / 1000);
            const ms = totalMs % 1000;
            return String(h).padStart(2, '0') + ':' +
                   String(m).padStart(2, '0') + ':' +
                   String(s).padStart(2, '0') + '.' +
                   String(ms).padStart(3, '0');
        }

        // 🎬 Helper: Tạo track WebVTT Native cho chế độ Song Ngữ trên thiết bị (iOS AVPlayer / Android Fullscreen)
        // 🌟 Bỏ hoàn toàn nền đen, chữ trắng sắc nét có viền bóng đổ y như Vietsub in cứng của phim.
        // 🌟 Tự động nhận diện khoảng cách: Vietsub 1 hàng -> line:74%; Vietsub 2 hàng -> tự động đẩy lên line:66% hoặc 62% không bao giờ dính chữ!
        // 🎬 Helper: Ghép 2 luồng phụ đề (Tiếng Việt & Ngoại ngữ) thành 1 track Native WebVTT cho Apple AVPlayer & Android
        function mergeDualCuesClean(tCues = [], bCues = []) {
            if (!tCues?.length && !bCues?.length) return 'WEBVTT - Song Ngu\n\n';
            if (!tCues?.length) {
                let v = 'WEBVTT - Song Ngu\n\n';
                (bCues || []).forEach((m, idx) => {
                    v += (idx + 1) + '\n' + formatVttTime(m.start) + ' --> ' + formatVttTime(m.end) + '\n' + (m.text || '').trim() + '\n\n';
                });
                return v;
            }
            if (!bCues?.length) {
                let v = 'WEBVTT - Song Ngu\n\n';
                (tCues || []).forEach((m, idx) => {
                    v += (idx + 1) + '\n' + formatVttTime(m.start) + ' --> ' + formatVttTime(m.end) + '\n' + (m.text || '').trim() + '\n\n';
                });
                return v;
            }

            const merged = [];
            const usedBottom = new Set();

            tCues.forEach(tc => {
                let bestB = null;
                let maxOverlap = 0;

                bCues.forEach((bc, idx) => {
                    if (usedBottom.has(idx)) return;
                    const overlap = Math.min(tc.end, bc.end) - Math.max(tc.start, bc.start);
                    if (overlap > 0.2 && overlap > maxOverlap) {
                        maxOverlap = overlap;
                        bestB = { cue: bc, idx };
                    }
                });

                if (bestB) {
                    usedBottom.add(bestB.idx);
                    const line1 = (tc.text || '').trim();
                    const line2 = (bestB.cue.text || '').trim();
                    merged.push({
                        start: Math.min(tc.start, bestB.cue.start),
                        end: Math.max(tc.end, bestB.cue.end),
                        text: line1 + '\n' + line2
                    });
                } else {
                    merged.push({ start: tc.start, end: tc.end, text: (tc.text || '').trim() });
                }
            });

            bCues.forEach((bc, idx) => {
                if (!usedBottom.has(idx)) {
                    merged.push({ start: bc.start, end: bc.end, text: (bc.text || '').trim() });
                }
            });

            merged.sort((a, b) => a.start - b.start);

            let vtt = 'WEBVTT - Song Ngu\n\nSTYLE\n::cue {\n  background-color: transparent;\n  color: #ffd215;\n  font-size: 85%;\n}\n\n';
            merged.forEach((m, idx) => {
                vtt += (idx + 1) + '\n';
                vtt += formatVttTime(m.start) + ' --> ' + formatVttTime(m.end) + '\n';
                vtt += m.text + '\n\n';
            });
            return vtt;
        }

        let vietSub = null;
        let foreignSub = null;

        if (isSongNguServer) {
            // 🌟 TRÌNH PHÁT RIÊNG: MÁY CHỦ SONG NGỮ (Hiện cả 2 dòng phụ đề)
            let curCfg = { sub1Lang: 'vi', sub2Lang: 'ko' };
            try {
                const s = localStorage.getItem('aphim_sub_custom_config');
                if (s) curCfg = Object.assign({}, curCfg, JSON.parse(s));
            } catch (e) {}

            vietSub = subtitles.find(s => (s.language === (curCfg.sub1Lang || 'vi') || (s.label || '').toLowerCase().includes('việt'))) || subtitles[0];
            foreignSub = subtitles.find(s => (s.language === (curCfg.sub2Lang || 'ko'))) ||
                         subtitles.find(s => s.language === 'en' || (s.label || '').toLowerCase().includes('eng')) ||
                         subtitles.find(s => s.language === 'zh' || s.language === 'cn' || (s.label || '').toLowerCase().includes('trung')) ||
                         subtitles.find(s => s.language === 'ko' || (s.label || '').toLowerCase().includes('hàn')) ||
                         subtitles.find(s => s !== vietSub) ||
                         subtitles[1] ||
                         subtitles[0];
        } else {
            // 🌟 TRÌNH PHÁT RIÊNG: MÁY CHỦ VIETSUB (Ưu tiên tuyệt đối track Tiếng Việt đơn dòng, tuyệt đối không bật dòng ngoại ngữ thứ 2)
            let curSavedVietsubLang = null;
            try {
                curSavedVietsubLang = localStorage.getItem('aphim_vietsub_lang_' + (currentMovie?.slug || ''));
            } catch (e) {}

            vietSub = (curSavedVietsubLang && subtitles.find(s => s.language === curSavedVietsubLang)) ||
                      subtitles.find(isVietnameseSubTrack) ||
                      subtitles[0];
            foreignSub = null;
        }

        // 🌟 Đồng bộ Native Subtitle Track vào thẻ <video> của thiết bị (cho iPhone AVPlayer / Android Fullscreen)
        function syncNativeDeviceSubtitleTracks() {
            if (!videoEl) return;
            try {
                let trackEl = videoEl.querySelector('track[data-native-dual="true"]');
                if (!trackEl) {
                    trackEl = document.createElement('track');
                    trackEl.kind = 'subtitles';
                    trackEl.label = isSongNguServer ? 'Song Ngữ' : (vietSub?.label || 'Vietsub');
                    trackEl.srclang = vietSub?.language || 'vi';
                    trackEl.setAttribute('data-native-dual', 'true');
                    trackEl.default = false;
                    videoEl.appendChild(trackEl);
                } else {
                    trackEl.default = false;
                    trackEl.label = isSongNguServer ? 'Song Ngữ' : (vietSub?.label || 'Vietsub');
                    trackEl.srclang = vietSub?.language || 'vi';
                }

                if (isSongNguServer) {
                    // Máy chủ Song Ngữ: Gắn URL HTTP gộp 2 dòng phụ đề để Apple AVPlayer hiển thị cả 2 dòng khi Fullscreen
                    if (vietSub && foreignSub) {
                        const topU = vietSub.direct_url || vietSub.url;
                        const botU = foreignSub.direct_url || foreignSub.url;
                        if (topU && botU) {
                            const mergedUrl = `/api/bilingual/merged-vtt?top=${encodeURIComponent(topU)}&bottom=${encodeURIComponent(botU)}`;
                            if (trackEl.getAttribute('src') !== mergedUrl) {
                                trackEl.src = mergedUrl;
                            }
                        }
                    }
                } else {
                    // Máy chủ Vietsub: Gắn URL phụ đề Vietsub lấy trực tiếp từ API (ví dụ Vietsub đầu tiên)
                    if (vietSub && (vietSub.direct_url || vietSub.url)) {
                        const directU = vietSub.direct_url || vietSub.url;
                        const subUrl = (directU.startsWith('http') && !directU.includes('r2.dev')) ? `/api/proxy/vtt?url=${encodeURIComponent(directU)}` : directU;
                        if (trackEl.getAttribute('src') !== subUrl) {
                            trackEl.src = subUrl;
                        }
                    }
                }

                // 🛡️ CHỐNG NHÂN ĐÔI / SPAM SUB (Đặc biệt cho Việc Ma, Lương Quái & iOS AVPlayer):
                // Vô hiệu hóa toàn bộ các track phụ khác (Forced, Phụ đề KOR, Phụ đề VIE gốc của server)
                // để tránh sinh thêm box phụ đề thứ 2 bên dưới
                // 🛡️ CHỐNG SUB ĐEN NATIVE TRÊN DESKTOP:
                // Native Track chỉ được bật DUY NHẤT khi xem trên Apple AVPlayer (iOS Fullscreen webkitDisplayingFullscreen)
                // Trên Desktop và Android: Luôn dùng Custom HTML Overlay, TUYỆT ĐỐI ẩn toàn bộ Native Track để không sinh sub đen bên dưới
                const isIosNativeAvPlayer = !!(videoEl.webkitDisplayingFullscreen);
                for (let i = 0; i < videoEl.textTracks.length; i++) {
                    const t = videoEl.textTracks[i];
                    if (isIosNativeAvPlayer && trackEl && t === trackEl.track) {
                        t.mode = 'showing';
                    } else {
                        try { t.mode = 'disabled'; } catch(e) {}
                    }
                }

                if (trackEl && trackEl.track) {
                    trackEl.track.mode = isIosNativeAvPlayer ? 'showing' : 'disabled';
                }
            } catch (err) {
                console.warn('[Sync Native Subtitle Track Error]:', err);
            }
        }

        function loadTrack(subItem, isTop) {
            if (!subItem || (!subItem.url && !subItem.proxy_url && !subItem.direct_url)) {
                if (isTop) { topCues = []; lastTopIdx.val = 0; } else { bottomCues = []; lastBottomIdx.val = 0; }
                return;
            }
            const rawUrl = subItem.url || subItem.direct_url || subItem.proxy_url;
            const proxyFallback = subItem.proxy_url ||
                (subItem.direct_url && subItem.direct_url !== rawUrl ? subItem.direct_url : null) ||
                (rawUrl.startsWith('http') ? `/api/proxy/vtt?url=${encodeURIComponent(rawUrl)}` : null);
            const cacheKey = rawUrl;

            const applyLoadedCues = (cues) => {
                if (videoEl._aphimSubRunId !== subRunId) return;
                window._aphimVttCueCache.set(cacheKey, cues);
                if (isTop) {
                    topCues = cues;
                    lastTopIdx.val = 0;
                } else {
                    bottomCues = cues;
                    lastBottomIdx.val = 0;
                }
                if (videoEl._dualSubHandler) videoEl._dualSubHandler();
                syncNativeDeviceSubtitleTracks();
            };

            // ⚡ KIỂM TRA RAM CACHE TRƯỚC (Nạp ngay trong 0ms nếu đã từng xem hoặc chuyển tập qua lại)
            if (window._aphimVttCueCache.has(cacheKey)) {
                applyLoadedCues(window._aphimVttCueCache.get(cacheKey));
                return;
            }

            // Ưu tiên tải trực tiếp (VSMov / R2 hỗ trợ ACAO -> 0ms proxy hop); tự động fallback proxy_url nếu lỗi CORS/HTTP
            const tryProxyThenWarn = (primaryErr) => {
                if (!proxyFallback || proxyFallback === rawUrl) {
                    console.warn('[DualSub Fetch Error]:', primaryErr);
                    return;
                }
                fetch(proxyFallback)
                    .then(r => {
                        if (!r.ok) throw new Error('Proxy HTTP ' + r.status);
                        return r.text();
                    })
                    .then(t => applyLoadedCues(parseWebVTT(t)))
                    .catch(e => console.warn('[DualSub Proxy Fallback Error]:', e));
            };

            fetch(rawUrl)
                .then(r => {
                    if (!r.ok) throw new Error('HTTP ' + r.status);
                    return r.text();
                })
                .then(t => {
                    const cues = parseWebVTT(t);
                    if (!cues.length && proxyFallback && proxyFallback !== rawUrl) {
                        throw new Error('Empty cues from direct VTT');
                    }
                    applyLoadedCues(cues);
                })
                .catch(tryProxyThenWarn);
        }

        if (vietSub) loadTrack(vietSub, true);
        if (isSongNguServer && foreignSub) {
            loadTrack(foreignSub, false);
        } else {
            bottomCues = [];
            currentBottomText = '';
            subBottomEl.textContent = '';
            subBottomEl.style.display = 'none';
        }

        // Đăng ký API để Subtitle Customizer gọi khi người dùng đổi ngôn ngữ trong danh sách
        window._aphimSwitchSubLanguage = function(lang, isTop) {
            const target = subtitles.find(s => s.language === lang);
            if (target) {
                if (!isSongNguServer) {
                    vietSub = target;
                    try {
                        localStorage.setItem('aphim_vietsub_lang_' + (currentMovie?.slug || ''), lang);
                    } catch(e) {}
                    loadTrack(target, true);
                    syncNativeDeviceSubtitleTracks();
                } else {
                    if (isTop) vietSub = target;
                    else foreignSub = target;
                    loadTrack(target, isTop);
                    syncNativeDeviceSubtitleTracks();
                }
            }
        };

        const onTimeUpdate = () => {
            const t = videoEl.currentTime;

            // ⚡ Tối ưu 0ms: Đọc trực tiếp từ bộ nhớ RAM (0 I/O)
            let subCfg = window._aphimSubConfigCache;
            if (!subCfg) {
                subCfg = { mode: isSongNguServer ? 'dual' : 'on', activeTab: 'sub1', syncOffset: 0 };
                try {
                    const saved = localStorage.getItem('aphim_sub_custom_config');
                    if (saved) subCfg = Object.assign({}, subCfg, JSON.parse(saved));
                } catch (e) {}
                // Nếu vừa chuyển từ máy chủ Vietsub (mode='on') sang Song Ngữ mà user chưa chủ động chọn Đơn ngữ trên Song Ngữ -> tự khôi phục 'dual' 2 dòng
                if (isSongNguServer && subCfg.mode === 'on' && !subCfg.songNguSingleExplicit) {
                    subCfg.mode = 'dual';
                }
                window._aphimSubConfigCache = subCfg;
            }

            if (subCfg.mode === 'off') {
                if (currentTopText !== '') { subTopEl.textContent = ''; subTopEl.style.display = 'none'; currentTopText = ''; }
                if (currentBottomText !== '') { subBottomEl.textContent = ''; subBottomEl.style.display = 'none'; currentBottomText = ''; }
                return;
            }

            const syncOffset = Number(subCfg.syncOffset) || 0;

            // 🌟 MÁY CHỦ VIETSUB: Luôn hiển thị chuẩn ĐƠN NGỮ 1 DÒNG SẮC NÉT (sạch HTML/tag VTT)
            if (!isSongNguServer) {
                if (topCues.length > 0) {
                    const cue = findActiveCue(topCues, t, syncOffset);
                    const newTxt = cleanSubText((cue && cue.text) ? cue.text : '');
                    if (newTxt !== currentTopText) {
                        currentTopText = newTxt;
                        if (newTxt) { subTopEl.textContent = newTxt; subTopEl.style.display = 'block'; }
                        else { subTopEl.textContent = ''; subTopEl.style.display = 'none'; }
                    }
                } else if (currentTopText !== '') {
                    currentTopText = '';
                    subTopEl.textContent = '';
                    subTopEl.style.display = 'none';
                }
                if (currentBottomText !== '' || subBottomEl.style.display !== 'none') {
                    currentBottomText = '';
                    subBottomEl.textContent = '';
                    subBottomEl.style.display = 'none';
                }
                return;
            }

            if (subCfg.mode === 'on') { // Đơn ngữ trên máy chủ Song Ngữ: Chỉ hiện 1 phụ đề (activeTab !== 'sub2' để undefined không ẩn dòng Tiếng Việt)
                if (subCfg.activeTab !== 'sub2') {
                    if (topCues.length > 0) {
                        const cue = findActiveCue(topCues, t, syncOffset);
                        const newTxt = (cue && cue.text) ? cue.text : '';
                        if (newTxt !== currentTopText) {
                            currentTopText = newTxt;
                            if (newTxt) { subTopEl.textContent = newTxt; subTopEl.style.display = 'block'; }
                            else { subTopEl.style.display = 'none'; }
                        }
                    } else if (currentTopText !== '') {
                        currentTopText = '';
                        subTopEl.style.display = 'none';
                    }
                    if (currentBottomText !== '') { currentBottomText = ''; subBottomEl.style.display = 'none'; }
                } else {
                    if (bottomCues.length > 0) {
                        const cue = findActiveCue(bottomCues, t, syncOffset);
                        const newTxt = (cue && cue.text) ? cue.text : '';
                        if (newTxt !== currentBottomText) {
                            currentBottomText = newTxt;
                            if (newTxt) { subBottomEl.textContent = newTxt; subBottomEl.style.display = 'block'; }
                            else { subBottomEl.style.display = 'none'; }
                        }
                    } else if (currentBottomText !== '') {
                        currentBottomText = '';
                        subBottomEl.style.display = 'none';
                    }
                    if (currentTopText !== '') { currentTopText = ''; subTopEl.style.display = 'none'; }
                }
                return;
            }

            // Chế độ 'dual' (Song ngữ: Hiện cả Phụ đề dịch & Phụ đề song ngữ)
            if (topCues.length > 0) {
                const cueTop = findActiveCue(topCues, t, syncOffset);
                const rawTop = (cueTop && cueTop.text) ? cueTop.text : '';
                const newTop = cleanSubText(rawTop);
                if (newTop !== currentTopText) {
                    currentTopText = newTop;
                    if (newTop) {
                        subTopEl.textContent = newTop;
                        subTopEl.style.display = 'block';
                    } else {
                        subTopEl.style.display = 'none';
                    }
                }
            } else if (currentTopText !== '') {
                currentTopText = '';
                subTopEl.textContent = '';
                subTopEl.style.display = 'none';
            }

            // 🌟 Dòng 2: Phụ đề song ngữ ngoại ngữ (Tiếng Hàn / Tiếng Anh)
            if (bottomCues.length > 0) {
                const cue = findActiveCue(bottomCues, t, syncOffset);
                const rawTxt = (cue && cue.text) ? cue.text : '';
                const newTxt = cleanSubText(rawTxt);
                if (newTxt !== currentBottomText) {
                    currentBottomText = newTxt;
                    if (newTxt) {
                        subBottomEl.textContent = newTxt;
                        subBottomEl.style.display = 'block';
                    } else {
                        subBottomEl.style.display = 'none';
                    }
                }
            } else if (currentBottomText !== '') {
                currentBottomText = '';
                subBottomEl.textContent = '';
                subBottomEl.style.display = 'none';
            }
        };

        // 🚀 FRAME-EXACT SUBTITLE SYNC: video.requestVideoFrameCallback (0 CPU when paused/static) + 80ms fallback timer
        let isSyncRunning = false;
        let subVfcId = null;
        let subFallbackTimer = null;
        const hasRVFC = typeof videoEl.requestVideoFrameCallback === 'function';

        function onVideoFrame() {
            subVfcId = null;
            if (!isSyncRunning || !videoEl || videoEl.paused || videoEl.ended) {
                isSyncRunning = false;
                return;
            }
            onTimeUpdate();
            if (isSyncRunning) {
                subVfcId = videoEl.requestVideoFrameCallback(onVideoFrame);
            }
        }

        function onFallbackTick() {
            subFallbackTimer = null;
            if (!isSyncRunning || !videoEl || videoEl.paused || videoEl.ended) {
                isSyncRunning = false;
                return;
            }
            onTimeUpdate();
            if (isSyncRunning) {
                subFallbackTimer = setTimeout(onFallbackTick, 80);
            }
        }

        function startSyncLoop() {
            if (isSyncRunning || !videoEl || videoEl.paused || videoEl.ended) return;
            isSyncRunning = true;
            onTimeUpdate();
            if (hasRVFC) {
                subVfcId = videoEl.requestVideoFrameCallback(onVideoFrame);
            } else {
                subFallbackTimer = setTimeout(onFallbackTick, 80);
            }
        }

        function stopSyncLoop() {
            isSyncRunning = false;
            if (subVfcId !== null && typeof videoEl.cancelVideoFrameCallback === 'function') {
                try { videoEl.cancelVideoFrameCallback(subVfcId); } catch (_) {}
                subVfcId = null;
            }
            if (subFallbackTimer !== null) {
                clearTimeout(subFallbackTimer);
                subFallbackTimer = null;
            }
        }

        function ensureSyncLoop() {
            if (videoEl && !videoEl.paused && !videoEl.ended) {
                if (!isSyncRunning) {
                    startSyncLoop();
                }
            } else if (isSyncRunning && (videoEl && videoEl.paused)) {
                stopSyncLoop();
            }
        }

        // Hủy vòng lặp + listener cũ nếu player mount lại hoặc refresh phụ đề in-place
        if (videoEl._stopSubLoop) {
            videoEl._stopSubLoop();
        }
        if (videoEl._cleanupDualSubListeners) {
            videoEl._cleanupDualSubListeners();
        }
        videoEl._stopSubLoop = stopSyncLoop;

        const onPlaySub = () => { onTimeUpdate(); ensureSyncLoop(); };
        const onPauseEndedSub = () => { stopSyncLoop(); onTimeUpdate(); };
        const onSeekingSub = () => { onTimeUpdate(); };
        const onSeekedSub = () => { onTimeUpdate(); ensureSyncLoop(); };
        videoEl._dualSubHandler = () => { onTimeUpdate(); ensureSyncLoop(); };

        videoEl.addEventListener('play', onPlaySub);
        videoEl.addEventListener('playing', onPlaySub);
        videoEl.addEventListener('canplay', onPlaySub);
        videoEl.addEventListener('canplaythrough', onPlaySub);
        videoEl.addEventListener('pause', onPauseEndedSub);
        videoEl.addEventListener('ended', onPauseEndedSub);
        videoEl.addEventListener('seeking', onSeekingSub, { passive: true });
        videoEl.addEventListener('seeked', onSeekedSub, { passive: true });
        videoEl.addEventListener('timeupdate', videoEl._dualSubHandler, { passive: true });

        videoEl._cleanupDualSubListeners = () => {
            videoEl.removeEventListener('play', onPlaySub);
            videoEl.removeEventListener('playing', onPlaySub);
            videoEl.removeEventListener('canplay', onPlaySub);
            videoEl.removeEventListener('canplaythrough', onPlaySub);
            videoEl.removeEventListener('pause', onPauseEndedSub);
            videoEl.removeEventListener('ended', onPauseEndedSub);
            videoEl.removeEventListener('seeking', onSeekingSub);
            videoEl.removeEventListener('seeked', onSeekedSub);
            if (videoEl._dualSubHandler) {
                videoEl.removeEventListener('timeupdate', videoEl._dualSubHandler);
            }
        };

        // Tự động kích hoạt ngay lập tức
        onTimeUpdate();
        ensureSyncLoop();
    }

    function setupAudioSourceMenu() {
        if (!btnAudio || !audioMenu || !audioOptionsList) return;

        function getMovieServers() {
            if (currentMovie && Array.isArray(currentMovie.episodes) && currentMovie.episodes.length > 0) {
                return currentMovie.episodes;
            }
            if (window.initialEpisodes && Array.isArray(window.initialEpisodes) && window.initialEpisodes.length > 0) {
                return window.initialEpisodes;
            }
            return [];
        }

        const servers = getMovieServers();
        const songBadge = document.getElementById('aphim-song-badge');
        const ccWrapper = document.getElementById('aphim-cc-wrapper');

        // Nút Nguồn âm thanh LUÔN HIỂN THỊ để người dùng biết và chuyển đổi nguồn
        btnAudio.style.setProperty('display', 'flex', 'important');

        function updateAudioBadgeAndControls(servers) {
            const upServers = servers || getMovieServers();
            const curServer = upServers[currentServerIndex] || upServers[0];
            const rawName = (curServer?.original_server_name || curServer?.server_name || '').toLowerCase();
            const isSongNgu = rawName.includes('song ngữ') || rawName.includes('song ngu') || rawName.includes('bilingual');
            const isDubbed = !isSongNgu && (rawName.includes('thuyết minh') || rawName.includes('thuyet minh') || rawName.includes('lồng tiếng') || rawName.includes('long tieng'));

            // Cập nhật hiển thị nút CC (hiện khi là Song Ngữ hoặc máy chủ Vietsub có phụ đề rời; ẩn trên Thuyết Minh/Lồng Tiếng & hardsub)
            if (ccWrapper) {
                if (isSongNgu || (!isDubbed && currentEpisode && Array.isArray(currentEpisode.subtitles) && currentEpisode.subtitles.length > 0)) {
                    ccWrapper.style.setProperty('display', 'inline-flex', 'important');
                } else {
                    ccWrapper.style.setProperty('display', 'none', 'important');
                    const modal = document.getElementById('aphim-sub-modal');
                    if (modal) modal.classList.add('hidden');
                    const wrapper = document.getElementById('aphim-player-wrapper');
                    if (wrapper) wrapper.classList.remove('aphim-sub-open');
                }
            }

            // Cập nhật Badge trên nút Micro chuẩn theo Ảnh 1
            if (songBadge) {
                songBadge.style.display = 'inline-block';
                if (isSongNgu) {
                    songBadge.textContent = 'Song';
                    songBadge.style.background = '#ffffff';
                    songBadge.style.color = '#000000';
                    btnAudio.style.color = '#fcd576';
                } else if (rawName.includes('thuyết minh')) {
                    songBadge.textContent = 'TM';
                    songBadge.style.background = 'rgba(255, 255, 255, 0.95)';
                    songBadge.style.color = '#000000';
                    btnAudio.style.color = '#ffffff';
                } else if (rawName.includes('lồng tiếng')) {
                    songBadge.textContent = 'LT';
                    songBadge.style.background = 'rgba(255, 255, 255, 0.95)';
                    songBadge.style.color = '#000000';
                    btnAudio.style.color = '#ffffff';
                } else if (rawName.includes('bản gốc') || rawName.includes('raw') || rawName.includes('tiếng gốc') || rawName.includes('audio gốc') || rawName.includes('gốc')) {
                    songBadge.textContent = 'Gốc';
                    songBadge.style.background = 'rgba(255, 255, 255, 0.95)';
                    songBadge.style.color = '#000000';
                    btnAudio.style.color = '#ffffff';
                } else {
                    // Vietsub / Phụ đề mặc định (chữ 'Phụ' chuẩn như Ảnh 1)
                    songBadge.textContent = 'Phụ';
                    songBadge.style.background = 'rgba(255, 255, 255, 0.95)';
                    songBadge.style.color = '#000000';
                    btnAudio.style.color = '#ffffff';
                }
            }
        }

        let isTouchScrollingList = false;
        let touchListStartY = 0;
        let touchListStartX = 0;

        if (audioOptionsList && !audioOptionsList._scrollBound) {
            audioOptionsList._scrollBound = true;
            audioOptionsList.addEventListener('touchstart', (e) => {
                isTouchScrollingList = false;
                if (e.touches && e.touches[0]) {
                    touchListStartY = e.touches[0].clientY;
                    touchListStartX = e.touches[0].clientX;
                }
            }, { passive: true });

            audioOptionsList.addEventListener('touchmove', (e) => {
                if (e.touches && e.touches[0]) {
                    const dy = Math.abs(e.touches[0].clientY - touchListStartY);
                    const dx = Math.abs(e.touches[0].clientX - touchListStartX);
                    if (dy > 6 || dx > 6) {
                        isTouchScrollingList = true; // Đang vuốt cuộn màn hình, KHÔNG ĐƯỢC CHỌN!
                    }
                }
            }, { passive: true });
        }

        function renderAudioOptions() {
            audioOptionsList.innerHTML = '';
            const liveServers = getMovieServers();
            if (!liveServers || liveServers.length === 0) {
                audioOptionsList.innerHTML = '<div style="padding: 16px; text-align: center; font-size: 13px; color: rgba(255,255,255,0.7);">Đang nạp nguồn âm thanh...</div>';
                return;
            }

            liveServers.forEach((srv, sIdx) => {
                const rawName = (srv.server_name || srv.original_server_name || '').toLowerCase();
                const isSongNgu = rawName.includes('song ngữ') || rawName.includes('song ngu') || rawName.includes('bilingual');
                const isActive = sIdx === currentServerIndex;

                let labelText = '';
                if (isSongNgu) {
                    labelText = srv.server_name || srv.original_server_name || 'Song Ngữ';
                    labelText = labelText.replace(/([^\s])-([^\s])/g, '$1 - $2');
                } else {
                    const origName = (srv.original_server_name || srv.server_name || '').trim();
                    const lower = origName.toLowerCase();
                    if (lower.includes('vietsub') || lower.includes('phụ đề') || lower.includes('sub')) {
                        labelText = liveServers.length > 1 ? (origName || `Phụ Đề #${sIdx + 1}`) : 'Phụ Đề';
                    } else if (lower.includes('thuyết minh')) {
                        labelText = origName || 'Thuyết minh';
                    } else if (lower.includes('lồng tiếng')) {
                        labelText = origName || 'Lồng tiếng';
                    } else if (lower.includes('bản gốc') || lower.includes('raw') || lower.includes('tiếng gốc') || lower.includes('gốc')) {
                        labelText = origName || 'Bản Gốc';
                    } else {
                        labelText = origName || `Nguồn ${sIdx + 1}`;
                    }
                }

                const opt = document.createElement('div');
                opt.className = `aphim-audio-opt ${isActive ? 'active' : ''}`;
                const radioHtml = `<span class="aphim-audio-radio" aria-hidden="true"><span class="aphim-audio-radio-dot"></span></span>`;
                const checkHtml = isActive
                    ? `<svg class="aphim-audio-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>`
                    : '';
                opt.innerHTML = `${radioHtml}<span class="aphim-audio-label" title="${labelText.replace(/"/g, '&quot;')}">${labelText}</span>${checkHtml}`;

                const selectAudioOpt = (e) => {
                    if (isTouchScrollingList) {
                        // Người dùng đang lướt vuốt danh sách -> KHÔNG kích hoạt chọn server
                        return;
                    }
                    if (e) {
                        e.stopPropagation();
                    }
                    audioMenu.classList.add('hidden');
                    if (btnAudio) btnAudio.classList.remove('is-active');
                    if (wrapper) wrapper.classList.remove('aphim-menu-open');
                    if (sIdx !== currentServerIndex) {
                        if (typeof window.changeServer === 'function') {
                            window.changeServer(sIdx);
                            updateAudioBadgeAndControls(getMovieServers());
                        } else {
                            currentServerIndex = sIdx;
                            window.currentServerIndex = sIdx;
                            const serverData = liveServers[sIdx].server_data || [];
                            const currentEpSlug = currentEpisode ? currentEpisode.slug : 'tap-1';
                            const targetEp = serverData.find(e => e.slug.replace(/^tap-/, '') === currentEpSlug.replace(/^tap-/, '')) || serverData[0];
                            if (targetEp) {
                                currentEpisode = targetEp;
                                _isInitializingPlayer = false;
                                initializePlayer(currentEpisode);
                                renderServerList(liveServers);
                                renderEpisodeList(liveServers);
                                updateAudioBadgeAndControls(liveServers);
                            }
                        }
                    }
                };
                opt.onclick = selectAudioOpt;

                audioOptionsList.appendChild(opt);
            });
        }

        window._aphimUpdateAudioMenu = () => {
            const upServers = getMovieServers();
            updateAudioBadgeAndControls(upServers);
            if (!audioMenu.classList.contains('hidden')) {
                renderAudioOptions();
            }
        };

        // Khởi tạo ban đầu
        updateAudioBadgeAndControls(servers);

        let lastAudioTapTime = 0;
        function toggleAudioMenu(e) {
            if (e) {
                e.stopPropagation();
                if (e.cancelable && e.type === 'touchend') e.preventDefault();
            }
            const now = Date.now();
            if (now - lastAudioTapTime < 350) return;
            lastAudioTapTime = now;

            const isHidden = audioMenu.classList.contains('hidden');
            if (settingsMenu) {
                settingsMenu.classList.add('hidden');
                if (btnSettings) btnSettings.classList.remove('is-active');
            }
            const modal = document.getElementById('aphim-sub-modal');
            if (modal) {
                modal.classList.add('hidden');
                if (wrapper) wrapper.classList.remove('aphim-sub-open');
            }
            if (isHidden) {
                renderAudioOptions();
                audioMenu.classList.remove('hidden');
                btnAudio.classList.add('is-active');
                if (wrapper) wrapper.classList.add('aphim-menu-open');
                showControls(6000);
            } else {
                audioMenu.classList.add('hidden');
                btnAudio.classList.remove('is-active');
                if (wrapper) wrapper.classList.remove('aphim-menu-open');
            }
        }

        btnAudio.onclick = toggleAudioMenu;
        btnAudio.addEventListener('touchend', toggleAudioMenu, { passive: false });

        ['click', 'touchend'].forEach(evt => {
            document.addEventListener(evt, (e) => {
                if (!audioMenu || audioMenu.classList.contains('hidden')) return;
                if (e.target.closest('#aphim-audio-menu') || e.target.closest('#aphim-btn-audio') || e.target.closest('#aphim-audio-wrapper')) {
                    return;
                }
                audioMenu.classList.add('hidden');
                if (btnAudio) btnAudio.classList.remove('is-active');
                if (wrapper) wrapper.classList.remove('aphim-menu-open');
            }, { passive: true, signal: shellSig });
        });
    }


    // ==========================================================================
    // 🎨 SUBTITLE & BILINGUAL CUSTOMIZER LOGIC (IMAGES 1, 2, 3)
    // ==========================================================================
    function setupSubtitleCustomizer(ep, player) {
        const btnCc = document.getElementById('aphim-btn-cc');
        const modal = document.getElementById('aphim-sub-modal');
        const wrapper = document.getElementById('aphim-player-wrapper');
        const overlay = document.getElementById('aphim-dual-subtitles-overlay');
        const subTopEl = document.getElementById('aphim-sub-top');
        const subBottomEl = document.getElementById('aphim-sub-bottom');
        const ccWrapper = document.getElementById('aphim-cc-wrapper');
        if (!btnCc || !modal || !wrapper) return;

        // 🛡️ Kiểm tra xem tập phim và server hiện tại có thực sự hỗ trợ Song Ngữ / phụ đề rời không
        function checkIsSongNgu() {
            let srvList = [];
            if (currentMovie && Array.isArray(currentMovie.episodes) && currentMovie.episodes.length > 0) {
                srvList = currentMovie.episodes;
            } else if (window.initialEpisodes && Array.isArray(window.initialEpisodes) && window.initialEpisodes.length > 0) {
                srvList = window.initialEpisodes;
            }
            const curServer = srvList[currentServerIndex] || srvList[0];
            const sName = (curServer?.original_server_name || curServer?.server_name || '').toLowerCase();
            const hasSnName = sName.includes('song ngữ') || sName.includes('song ngu') || sName.includes('bilingual');
            const isDubbed = !hasSnName && (sName.includes('thuyết minh') || sName.includes('thuyet minh') || sName.includes('lồng tiếng') || sName.includes('long tieng'));
            const hasSub = !isDubbed && (
                (ep && Array.isArray(ep.subtitles) && ep.subtitles.length > 0) ||
                (ep && Array.isArray(ep.subTracks) && ep.subTracks.length > 0)
            );
            return { isSongNguServer: hasSnName, hasSub: hasSub };
        }

        const subInfo = checkIsSongNgu();
        const isSongNguServer = subInfo.isSongNguServer;
        const hasSub = subInfo.hasSub;
        if (typeof updateMobileSongNguVisibility === 'function') updateMobileSongNguVisibility();

        if (ccWrapper) {
            // Nút CC hiển thị khi là máy chủ Song Ngữ HOẶC khi máy chủ Vietsub có phụ đề lấy từ API
            if (isSongNguServer || hasSub) {
                ccWrapper.style.setProperty('display', 'inline-flex', 'important');
            } else {
                ccWrapper.style.setProperty('display', 'none', 'important');
                modal.classList.add('hidden');
                wrapper.classList.remove('aphim-sub-open');
                return;
            }
        }

        // Default Config Store (Phân định rõ: Máy chủ Song Ngữ mặc định 'dual', máy chủ Vietsub mặc định 'on' đơn ngữ)
        const DEFAULT_CONFIG = {
            mode: isSongNguServer ? 'dual' : 'on',
            activeTab: isSongNguServer ? 'sub2' : 'sub1',
            sub1Lang: 'vi',
            sub2Lang: 'ko',
            font: "'Inter', system-ui, sans-serif",
            userOffset: 0,
            syncOffset: 0,
            blurMask: 'off', // Mặc định tắt mờ để giữ trải nghiệm xem phim gốc 100% trong trẻo
            sub1: { color: '#ffd54f', size: 18, bg: 'none' },
            sub2: { color: '#ffffff', size: 17, bg: 'none' }
        };

        let cfg = Object.assign({}, DEFAULT_CONFIG);
        try {
            const saved = localStorage.getItem('aphim_sub_custom_config');
            if (saved) {
                const parsed = JSON.parse(saved);
                cfg = Object.assign({}, DEFAULT_CONFIG, parsed);
                if (parsed.sub1) cfg.sub1 = Object.assign({}, DEFAULT_CONFIG.sub1, parsed.sub1);
                if (parsed.sub2) cfg.sub2 = Object.assign({}, DEFAULT_CONFIG.sub2, parsed.sub2);
            }
        } catch (e) {}

        // Chuyển sang máy chủ Song Ngữ: tự động mở lại chế độ 2 dòng ('dual') nếu mode='on' chỉ do phiên Vietsub trước đó lưu lại
        if (isSongNguServer && cfg.mode === 'on' && !cfg.songNguSingleExplicit) {
            cfg.mode = 'dual';
        }
        window._aphimSubConfigCache = cfg;

        // Áp dụng kiểu dáng đồng bộ tức thì cho cả 2 dòng phụ đề realtime
        function applySubStyles() {
            if (!wrapper) return;
            window._aphimSubConfig = cfg;
            window._aphimSubConfigCache = cfg;
            wrapper.style.setProperty('--aphim-sub-font-family', cfg.font);

            // Cập nhật trạng thái hiển thị của Hardsub Blur Mask (luôn ẩn trên máy chủ Vietsub soft-sub)
            const blurMaskEl = document.getElementById('aphim-hardsub-blur-mask');
            if (blurMaskEl) {
                if (!isSongNguServer || cfg.blurMask === 'off' || cfg.mode === 'off') {
                    blurMaskEl.style.display = 'none';
                } else {
                    blurMaskEl.style.display = 'block';
                    blurMaskEl.className = `pointer-events-none absolute z-15 blur-style-${cfg.blurMask}`;
                }
            }

            const isFullscreen = !!(document.fullscreenElement || document.webkitFullscreenElement || wrapper.classList.contains('aphim-web-fullscreen'));
            const isMobile = (wrapper.clientWidth <= 768 || window.innerWidth <= 768 || window.innerHeight <= 520 || (screen && screen.width <= 768) || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent));
            const isLandscape = (window.innerWidth > window.innerHeight) || (window.matchMedia && window.matchMedia('(orientation: landscape)').matches);
            const isMobilePortrait = isMobile && !isLandscape && !isFullscreen;
            const isMobileLandscape = isMobile && isLandscape;

            let sub1FontSize = cfg.sub1.size;
            let sub2FontSize = cfg.sub2.size;

            if (isMobileLandscape) {
                // 📱 Mobile Ngang: Nhỏ gọn (11px - 12.5px) để vừa vặn, không bè to
                sub1FontSize = Math.min(12.5, Math.max(11, Math.round(cfg.sub1.size * 0.65)));
                sub2FontSize = Math.min(12, Math.max(10.5, Math.round(cfg.sub2.size * 0.62)));
            } else if (isMobilePortrait) {
                // 📱 Mobile Dọc: Vừa mắt (12px - 13.5px)
                sub1FontSize = Math.min(13.5, Math.max(12, Math.round(cfg.sub1.size * 0.72)));
                sub2FontSize = Math.min(12.5, Math.max(11, Math.round(cfg.sub2.size * 0.68)));
            }

            // Sub 1 (Phụ đề 1 / Chính - Dòng trên)
            wrapper.style.setProperty('--aphim-sub-top-color', cfg.sub1.color);
            wrapper.style.setProperty('--aphim-sub-top-size', sub1FontSize + 'px');
            if (subTopEl) {
                subTopEl.style.setProperty('color', cfg.sub1.color, 'important');
                subTopEl.style.setProperty('font-size', sub1FontSize + 'px', 'important');
                subTopEl.style.setProperty('font-family', cfg.font, 'important');

                if (cfg.sub1.bg === 'none') {
                    subTopEl.style.setProperty('background', 'transparent', 'important');
                    subTopEl.style.setProperty('padding', '0px', 'important');
                    subTopEl.style.removeProperty('box-shadow');
                } else if (cfg.sub1.bg === 'gray') {
                    subTopEl.style.setProperty('background', 'rgba(30, 41, 59, 0.85)', 'important');
                    subTopEl.style.setProperty('padding', '2px 8px', 'important');
                    subTopEl.style.setProperty('border-radius', '4px', 'important');
                } else if (cfg.sub1.bg === 'black') {
                    subTopEl.style.setProperty('background', 'rgba(0, 0, 0, 0.9)', 'important');
                    subTopEl.style.setProperty('padding', '2px 8px', 'important');
                    subTopEl.style.setProperty('border-radius', '4px', 'important');
                } else {
                    subTopEl.style.setProperty('background', 'transparent', 'important');
                    subTopEl.style.setProperty('padding', '0px 4px', 'important');
                }
            }

            // Sub 2 (Phụ đề 2 / Song ngữ - Dòng dưới)
            wrapper.style.setProperty('--aphim-sub-bottom-color', cfg.sub2.color);
            wrapper.style.setProperty('--aphim-sub-bottom-size', sub2FontSize + 'px');
            if (subBottomEl) {
                subBottomEl.style.setProperty('color', cfg.sub2.color || '#ffffff', 'important');
                subBottomEl.style.setProperty('font-size', sub2FontSize + 'px', 'important');
                subBottomEl.style.setProperty('font-family', cfg.font, 'important');

                if (cfg.sub2.bg === 'gray') {
                    subBottomEl.style.setProperty('background', 'rgba(30, 41, 59, 0.85)', 'important');
                    subBottomEl.style.setProperty('padding', '2px 8px', 'important');
                    subBottomEl.style.setProperty('border-radius', '4px', 'important');
                } else if (cfg.sub2.bg === 'black') {
                    subBottomEl.style.setProperty('background', 'rgba(0, 0, 0, 0.9)', 'important');
                    subBottomEl.style.setProperty('padding', '2px 8px', 'important');
                    subBottomEl.style.setProperty('border-radius', '4px', 'important');
                } else {
                    subBottomEl.style.setProperty('background', 'transparent', 'important');
                    subBottomEl.style.setProperty('padding', '0px', 'important');
                    subBottomEl.style.setProperty('border-radius', '0px', 'important');
                    subBottomEl.style.removeProperty('box-shadow');
                }
            }

            window._aphimApplySubStyles = applySubStyles;

            // Dynamic User Vertical Position Offset
            const baseOffset = parseInt(wrapper.style.getPropertyValue('--aphim-sub-offset') || '50', 10);
            const uOffset = cfg.userOffset || 0;
            const totalOffset = Math.max(20, baseOffset + uOffset);
            wrapper.style.setProperty('--aphim-sub-user-offset', uOffset + 'px');
            if (overlay) {
                overlay.style.setProperty('padding-bottom', totalOffset + 'px', 'important');
            }

            // Visibility according to mode (Vietsub đơn dòng vs Song ngữ 2 dòng)
            if (cfg.mode === 'off') {
                if (subTopEl) subTopEl.style.display = 'none';
                if (subBottomEl) subBottomEl.style.display = 'none';
                btnCc.style.color = 'rgba(255, 255, 255, 0.5)';
            } else if (!isSongNguServer) {
                // Máy chủ Vietsub: LUÔN hiển thị dòng chính (Vietsub) & ẩn dòng song ngữ phụ, không bao giờ bị activeTab='sub2' từ phiên Song Ngữ cũ che mất!
                if (subTopEl && subTopEl.textContent) subTopEl.style.display = 'block';
                if (subBottomEl) subBottomEl.style.display = 'none';
                btnCc.style.color = '#fcd576';
            } else if (cfg.mode === 'on') { // Đơn ngữ trên máy chủ Song Ngữ: Chỉ hiện 1 dòng
                if (cfg.activeTab === 'sub1') {
                    if (subTopEl && subTopEl.textContent) subTopEl.style.display = 'block';
                    if (subBottomEl) subBottomEl.style.display = 'none';
                } else {
                    if (subTopEl) subTopEl.style.display = 'none';
                    if (subBottomEl && subBottomEl.textContent) subBottomEl.style.display = 'block';
                }
                btnCc.style.color = '#ffffff';
            } else { // 'dual': Song ngữ (Hiện cả phụ đề dịch và phụ đề ngoại ngữ)
                if (subTopEl && subTopEl.textContent) subTopEl.style.display = 'block';
                if (subBottomEl && subBottomEl.textContent) subBottomEl.style.display = 'block';
                btnCc.style.color = '#fcd576';
            }

            // Update Preview Card - Tự động dãn và hiển thị tỷ lệ kích thước tương ứng
            const prev1 = document.getElementById('asmPreviewSub1');
            const prev2 = document.getElementById('asmPreviewSub2');
            const hintEl = document.getElementById('asmPreviewHint');
            if (hintEl) {
                hintEl.innerHTML = 'Đang chỉnh: <b>' + (cfg.activeTab === 'sub2' ? 'Song ngữ' : 'Chính') + '</b>';
            }

            if (prev1) {
                prev1.style.setProperty('color', cfg.sub1.color, 'important');
                prev1.style.setProperty('font-size', Math.min(22, Math.max(12, Math.round(cfg.sub1.size * 0.9))) + 'px', 'important');
                prev1.style.setProperty('font-family', cfg.font, 'important');
                prev1.classList.toggle('asm-preview-line-active', cfg.activeTab === 'sub1');
                if (cfg.sub1.bg === 'gray') {
                    prev1.style.setProperty('background', 'rgba(30,41,59,0.85)', 'important');
                } else if (cfg.sub1.bg === 'black') {
                    prev1.style.setProperty('background', 'rgba(0,0,0,0.9)', 'important');
                } else {
                    prev1.style.setProperty('background', cfg.activeTab === 'sub1' ? 'rgba(255,255,255,0.06)' : 'transparent', 'important');
                }
                prev1.style.setProperty('display', cfg.mode === 'off' ? 'none' : 'block', 'important');
            }
            if (prev2) {
                prev2.style.setProperty('color', cfg.sub2.color, 'important');
                prev2.style.setProperty('font-size', Math.min(22, Math.max(12, Math.round(cfg.sub2.size * 0.9))) + 'px', 'important');
                prev2.style.setProperty('font-family', cfg.font, 'important');
                prev2.classList.toggle('asm-preview-line-active', cfg.activeTab === 'sub2');
                if (cfg.sub2.bg === 'gray') {
                    prev2.style.setProperty('background', 'rgba(30,41,59,0.85)', 'important');
                } else if (cfg.sub2.bg === 'black') {
                    prev2.style.setProperty('background', 'rgba(0,0,0,0.9)', 'important');
                } else {
                    prev2.style.setProperty('background', cfg.activeTab === 'sub2' ? 'rgba(252,213,118,0.08)' : 'transparent', 'important');
                }
                prev2.style.setProperty('display', (cfg.mode === 'dual' || cfg.activeTab === 'sub2') ? 'block' : 'none', 'important');
            }

            try {
                localStorage.setItem('aphim_sub_custom_config', JSON.stringify(cfg));
                window._aphimSubConfigCache = Object.assign({}, cfg);
                if (typeof onTimeUpdate === 'function') onTimeUpdate();
            } catch (e) {}
        }

        // Sync Modal Controls UI with current state
        function syncModalUI() {
            // 🌟 Điều chỉnh giao diện Modal phụ thuộc vào máy chủ hiện tại:
            if (!isSongNguServer) {
                // MÁY CHỦ VIETSUB / THƯỜNG:
                // Ẩn chế độ Song Ngữ trên thanh pills, chỉ để 'Đơn ngữ' và 'Tắt'
                const dualPill = document.querySelector('#asmModePills button[data-mode="dual"]');
                if (dualPill) dualPill.style.display = 'none';
                if (cfg.mode === 'dual') cfg.mode = 'on';

                // Ẩn hẳn cụm chọn Phụ đề 2 (Song ngữ)
                const drop2Col = document.getElementById('asmLangDrop2')?.closest('.asm-lang-select-col');
                if (drop2Col) drop2Col.style.setProperty('display', 'none', 'important');

                // Đổi tiêu đề cụm chọn phụ đề 1 thành "Chọn phụ đề (từ API)"
                const fLabel1 = document.querySelector('.asm-lang-select-col .asm-field-label');
                if (fLabel1) fLabel1.textContent = 'Chọn phụ đề (từ API)';

                // Ẩn dòng preview phụ đề thứ 2
                const prev2 = document.getElementById('asmPreviewSub2');
                if (prev2) prev2.style.setProperty('display', 'none', 'important');

                // Ẩn tab switcher Sub1 / Sub2 nếu có
                const asmTabs = document.getElementById('asmTabs');
                if (asmTabs) asmTabs.style.display = 'none';
            } else {
                // MÁY CHỦ SONG NGỮ: Trình phát Song Ngữ riêng biệt
                const dualPill = document.querySelector('#asmModePills button[data-mode="dual"]');
                if (dualPill) dualPill.style.display = '';

                const drop2Col = document.getElementById('asmLangDrop2')?.closest('.asm-lang-select-col');
                if (drop2Col) drop2Col.style.removeProperty('display');

                const fLabel1 = document.querySelector('.asm-lang-select-col .asm-field-label');
                if (fLabel1) fLabel1.textContent = 'Phụ đề 1 (Chính)';

                const asmTabs = document.getElementById('asmTabs');
                if (asmTabs) asmTabs.style.display = '';
            }

            // Mode pills
            document.querySelectorAll('#asmModePills .asm-mode-pill').forEach(b => {
                b.classList.toggle('active', b.dataset.mode === cfg.mode);
            });

            // Tabs
            document.querySelectorAll('#asmTabs .asm-tab-btn').forEach(b => {
                b.classList.toggle('active', b.dataset.tab === cfg.activeTab);
            });

            const curSubCfg = (cfg.activeTab === 'sub2') ? cfg.sub2 : cfg.sub1;

            // Swatches with checkmark icon inside active
            document.querySelectorAll('#asmColorSwatches .asm-swatch').forEach(b => {
                const isAct = b.dataset.color.toLowerCase() === curSubCfg.color.toLowerCase();
                b.classList.toggle('active', isAct);
                if (isAct) {
                    const checkColor = (curSubCfg.color === '#ffffff' || curSubCfg.color === '#ffd215' || curSubCfg.color === '#34d399' || curSubCfg.color === '#38bdf8') ? '#0b0f19' : '#ffffff';
                    b.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="' + checkColor + '" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
                } else {
                    b.innerHTML = '';
                }
            });

            // Custom Font Dropdown Sync
            const fontOpts = document.querySelectorAll('#asmFontMenu .asm-select-opt');
            let activeLabel = 'Inter (Chuẩn)';
            fontOpts.forEach(opt => {
                const isAct = (opt.dataset.val === cfg.font);
                opt.classList.toggle('active', isAct);
                if (isAct && opt.dataset.label) activeLabel = opt.dataset.label;
            });
            const fontTriggerText = document.getElementById('asmFontTriggerText');
            if (fontTriggerText) fontTriggerText.textContent = activeLabel;

            // Position Slider
            const posSlider = document.getElementById('asmPosSlider');
            const posVal = document.getElementById('asmPosVal');
            if (posSlider) posSlider.value = cfg.userOffset || 0;
            if (posVal) posVal.textContent = (cfg.userOffset > 0 ? '+' : '') + (cfg.userOffset || 0) + 'px';

            // Size Slider
            const sizeSlider = document.getElementById('asmSizeSlider');
            const sizeVal = document.getElementById('asmSizeVal');
            if (sizeSlider) sizeSlider.value = curSubCfg.size;
            if (sizeVal) sizeVal.textContent = curSubCfg.size + 'px';

            // Timing Sync Slider
            const syncSlider = document.getElementById('asmSyncSlider');
            const syncVal = document.getElementById('asmSyncVal');
            const sOff = Number(cfg.syncOffset) || 0;
            if (syncSlider) syncSlider.value = sOff;
            if (syncVal) syncVal.textContent = (sOff > 0 ? '+' : '') + sOff.toFixed(1) + 's';

            // Background Seg
            document.querySelectorAll('#asmBgSeg .asm-seg-btn').forEach(b => {
                b.classList.toggle('active', b.dataset.bg === curSubCfg.bg);
            });

            // Hardsub Blur Mask Seg
            const blurValEl = document.getElementById('asmBlurMaskVal');
            const blurLabels = {
                gaussian: 'Mờ Gauss',
                black: 'Hộp đen',
                mosaic: 'Vỡ hạt',
                off: 'Tắt'
            };
            const currentBlur = cfg.blurMask || 'gaussian';
            if (blurValEl) blurValEl.textContent = blurLabels[currentBlur] || 'Mờ Gauss';
            document.querySelectorAll('#asmBlurMaskSeg .asm-seg-btn').forEach(b => {
                b.classList.toggle('active', b.dataset.blur === currentBlur);
            });

            renderLanguagesLists();
        }

        // Populate Languages lists for Phụ đề 1 and Phụ đề 2 as clean dropdown menus
        function renderLanguagesLists() {
            const list1 = document.getElementById('asmLangList1');
            const list2 = document.getElementById('asmLangList2');
            const trigText1 = document.getElementById('asmLangTriggerText1');
            const trigText2 = document.getElementById('asmLangTriggerText2');
            if (!list1 || !list2) return;

            let subtitles = (ep && Array.isArray(ep.subtitles) && ep.subtitles.length > 0) ? ep.subtitles : [];
            const hasOwnSofaEpId = Boolean(ep && typeof ep.episode_id === 'string' && /^[a-f0-9]{16,64}$/i.test(ep.episode_id.trim()));
            // Chỉ đọc (KHÔNG mutate ep.subtitles!) từ máy chủ Song Ngữ khớp ĐÚNG tập khi tập chưa có episode_id riêng
            if (isSongNguServer && subtitles.length === 0 && !hasOwnSofaEpId) {
                const epNum = (typeof extractEpNum === 'function') ? (extractEpNum(ep?.slug) || extractEpNum(ep?.name)) : null;
                const srvPool = (currentMovie?.episodes || window.initialEpisodes || []);
                for (const srv of srvPool) {
                    if (!srv || !isBilingualServer(srv) || !Array.isArray(srv.server_data)) continue;
                    const match = srv.server_data.find(e => {
                        const n = (typeof extractEpNum === 'function') ? (extractEpNum(e.slug) || extractEpNum(e.name)) : null;
                        return (epNum !== null && n === epNum) && Array.isArray(e.subtitles) && e.subtitles.length > 0;
                    });
                    if (match) {
                        subtitles = match.subtitles;
                        break;
                    }
                }
            }
            const defaultSubs = subtitles.length > 0 ? subtitles : [
                { language: 'vi', label: 'Tiếng Việt' },
                { language: 'ko', label: 'Tiếng Hàn' }
            ];

            const cur1 = defaultSubs.find(s => s.language === cfg.sub1Lang) || defaultSubs[0];
            const cur2 = defaultSubs.find(s => s.language === cfg.sub2Lang) || (defaultSubs.length > 1 ? defaultSubs[1] : defaultSubs[0]);
            if (trigText1 && cur1) trigText1.textContent = cur1.label || cur1.language;
            if (trigText2 && cur2) trigText2.textContent = cur2.label || cur2.language;

            list1.innerHTML = defaultSubs.map((s, idx) => {
                const isActive = (cfg.sub1Lang ? s.language === cfg.sub1Lang : idx === 0);
                return '<div class="asm-select-opt ' + (isActive ? 'active' : '') + '" data-lang="' + s.language + '" data-label="' + (s.label || s.language) + '">' +
                    '<span>' + (s.label || s.language) + '</span>' +
                    (isActive ? '<svg class="asm-opt-check" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="20 6 9 17 4 12"/></svg>' : '') +
                '</div>';
            }).join('');

            list2.innerHTML = defaultSubs.map((s, idx) => {
                const isActive = (cfg.sub2Lang ? s.language === cfg.sub2Lang : (idx === 1 || (defaultSubs.length === 1 && idx === 0)));
                return '<div class="asm-select-opt ' + (isActive ? 'active' : '') + '" data-lang="' + s.language + '" data-label="' + (s.label || s.language) + '">' +
                    '<span>' + (s.label || s.language) + '</span>' +
                    (isActive ? '<svg class="asm-opt-check" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="20 6 9 17 4 12"/></svg>' : '') +
                '</div>';
            }).join('');

            const drop1 = document.getElementById('asmLangDrop1');
            const trig1 = document.getElementById('asmLangTrigger1');
            const drop2 = document.getElementById('asmLangDrop2');
            const trig2 = document.getElementById('asmLangTrigger2');

            if (trig1 && !trig1._hasBind) {
                trig1._hasBind = true;
                trig1.onclick = (e) => {
                    e.stopPropagation();
                    const isOpen = drop1.classList.contains('open');
                    if (drop2) { drop2.classList.remove('open'); list2.classList.add('hidden'); }
                    if (fontDropdown) { fontDropdown.classList.remove('open'); fontMenu.classList.add('hidden'); }
                    if (isOpen) {
                        drop1.classList.remove('open');
                        list1.classList.add('hidden');
                    } else {
                        drop1.classList.add('open');
                        list1.classList.remove('hidden');
                    }
                };
            }

            if (trig2 && !trig2._hasBind) {
                trig2._hasBind = true;
                trig2.onclick = (e) => {
                    e.stopPropagation();
                    const isOpen = drop2.classList.contains('open');
                    if (drop1) { drop1.classList.remove('open'); list1.classList.add('hidden'); }
                    if (fontDropdown) { fontDropdown.classList.remove('open'); fontMenu.classList.add('hidden'); }
                    if (isOpen) {
                        drop2.classList.remove('open');
                        list2.classList.add('hidden');
                    } else {
                        drop2.classList.add('open');
                        list2.classList.remove('hidden');
                    }
                };
            }

            list1.querySelectorAll('.asm-select-opt').forEach(item => {
                item.onclick = (e) => {
                    e.stopPropagation();
                    cfg.sub1Lang = item.dataset.lang;
                    cfg.activeTab = 'sub1';
                    if (drop1) drop1.classList.remove('open');
                    list1.classList.add('hidden');
                    if (window._aphimSwitchSubLanguage) window._aphimSwitchSubLanguage(cfg.sub1Lang, true);
                    syncModalUI();
                    applySubStyles();
                };
            });

            list2.querySelectorAll('.asm-select-opt').forEach(item => {
                item.onclick = (e) => {
                    e.stopPropagation();
                    cfg.sub2Lang = item.dataset.lang;
                    cfg.activeTab = 'sub2';
                    if (drop2) drop2.classList.remove('open');
                    list2.classList.add('hidden');
                    if (window._aphimSwitchSubLanguage) window._aphimSwitchSubLanguage(cfg.sub2Lang, false);
                    syncModalUI();
                    applySubStyles();
                };
            });
        }

        // Custom Font Dropdown Logic
        const fontDropdown = document.getElementById('asmFontDropdown');
        const fontTrigger = document.getElementById('asmFontTrigger');
        const fontMenu = document.getElementById('asmFontMenu');
        if (fontTrigger && fontMenu) {
            fontTrigger.onclick = (e) => {
                e.stopPropagation();
                const isOpen = fontDropdown.classList.contains('open');
                if (isOpen) {
                    fontDropdown.classList.remove('open');
                    fontMenu.classList.add('hidden');
                } else {
                    fontDropdown.classList.add('open');
                    fontMenu.classList.remove('hidden');
                }
            };

            fontMenu.querySelectorAll('.asm-select-opt').forEach(opt => {
                opt.onclick = (e) => {
                    e.stopPropagation();
                    cfg.font = opt.dataset.val;
                    fontDropdown.classList.remove('open');
                    fontMenu.classList.add('hidden');
                    syncModalUI();
                    applySubStyles();
                };
            });
        }



        // Event Listeners for Modal
        btnCc.onclick = (e) => {
            e.stopPropagation();
            const isHidden = modal.classList.contains('hidden');
            const settingsMenu = document.getElementById('aphim-settings-menu');
            const audioMenu = document.getElementById('aphim-audio-menu');
            if (settingsMenu) settingsMenu.classList.add('hidden');
            if (audioMenu) audioMenu.classList.add('hidden');

            if (isHidden) {
                modal.classList.remove('hidden');
                wrapper.classList.add('aphim-sub-open');
                syncModalUI();
                applySubStyles();
            } else {
                modal.classList.add('hidden');
                wrapper.classList.remove('aphim-sub-open');
                if (fontDropdown) fontDropdown.classList.remove('open');
                if (fontMenu) fontMenu.classList.add('hidden');
            }
        };

        // 🌟 Global expose: cho phép nút Song Ngữ trên mobile gọi mở modal này
        window._openAphimSubModal = function(e) {
            if (e) e.stopPropagation();

            // Quản lý backdrop trên mobile
            let backdrop = document.getElementById('aphim-sub-modal-backdrop');
            if (!backdrop) {
                backdrop = document.createElement('div');
                backdrop.id = 'aphim-sub-modal-backdrop';
                backdrop.style.cssText = 'display:none; position:fixed; inset:0; background:rgba(5,7,13,0.72); z-index:99999980;';
                backdrop.onclick = function(ev) {
                    ev.stopPropagation();
                    window._closeAphimSubModal();
                };
                document.body.appendChild(backdrop);
            }

            // Trên mobile: Đưa modal vào document.body để thoát khỏi overflow:hidden của video box!
            if (window.innerWidth <= 1024) {
                if (modal.parentElement !== document.body) {
                    document.body.appendChild(modal);
                }
            } else {
                if (modal.parentElement !== wrapper) {
                    wrapper.appendChild(modal);
                }
            }

            const isHidden = modal.classList.contains('hidden');
            const settingsMenu = document.getElementById('aphim-settings-menu');
            const audioMenu = document.getElementById('aphim-audio-menu');
            if (settingsMenu) settingsMenu.classList.add('hidden');
            if (audioMenu) audioMenu.classList.add('hidden');

            if (isHidden) {
                modal.classList.remove('hidden');
                if (window.innerWidth <= 1024 && backdrop) {
                    backdrop.style.display = 'block';
                }
                wrapper.classList.add('aphim-sub-open');
                syncModalUI();
                applySubStyles();
            } else {
                window._closeAphimSubModal();
            }
        };

        window._closeAphimSubModal = function() {
            modal.classList.add('hidden');
            const backdrop = document.getElementById('aphim-sub-modal-backdrop');
            if (backdrop) backdrop.style.display = 'none';
            wrapper.classList.remove('aphim-sub-open');
            if (fontDropdown) fontDropdown.classList.remove('open');
            if (fontMenu) fontMenu.classList.add('hidden');
        };

        const btnClose = document.getElementById('asmBtnClose');
        if (btnClose) {
            btnClose.onclick = (e) => {
                e.stopPropagation();
                window._closeAphimSubModal();
            };
        }

        // Shortcut C: Toggle subtitles cleanly (Vietsub: on <-> off; Song Ngữ: dual/on <-> off)
        window._aphimToggleSubtitles = function () {
            const prevMode = cfg.mode || (isSongNguServer ? 'dual' : 'on');
            if (prevMode === 'off') {
                cfg.mode = isSongNguServer ? (window._aphimLastActiveSubMode || 'dual') : 'on';
            } else {
                window._aphimLastActiveSubMode = prevMode;
                cfg.mode = 'off';
            }
            if (!isSongNguServer) cfg.songNguSingleExplicit = false;
            try { localStorage.setItem('aphim_sub_custom_config', JSON.stringify(cfg)); } catch (_) {}
            window._aphimSubConfigCache = cfg;
            syncModalUI();
            applySubStyles();
            if (player && typeof player._dualSubHandler === 'function') player._dualSubHandler();
            return cfg.mode;
        };

        const btnReset = document.getElementById('asmBtnReset');
        if (btnReset) {
            btnReset.onclick = (e) => {
                e.stopPropagation();
                cfg = Object.assign({}, DEFAULT_CONFIG);
                try {
                    localStorage.setItem('aphim_sub_custom_config', JSON.stringify(cfg));
                } catch(e) {}
                syncModalUI();
                applySubStyles();
                const vEl = document.getElementById('videoPlayer');
                if (vEl && typeof vEl._subResizeHandler === 'function') {
                    vEl._subResizeHandler();
                }
            };
        }

        // Mode Pills: [ Song ngữ ] [ Đơn ngữ ] [ Tắt ]
        document.querySelectorAll('#asmModePills .asm-mode-pill').forEach(b => {
            b.onclick = (e) => {
                e.stopPropagation();
                cfg.mode = b.dataset.mode;
                cfg.songNguSingleExplicit = Boolean(isSongNguServer && cfg.mode === 'on');
                syncModalUI();
                applySubStyles();
                if (player && typeof player._dualSubHandler === 'function') player._dualSubHandler();
            };
        });

        // Tabs: [ Chính ] [ Song ngữ ]
        document.querySelectorAll('#asmTabs .asm-tab-btn').forEach(b => {
            b.onclick = (e) => {
                e.stopPropagation();
                cfg.activeTab = b.dataset.tab;
                syncModalUI();
                applySubStyles();
            };
        });

        // Bấm vào dòng chữ mẫu trong khung Xem trước để chuyển nhanh tab tương ứng
        const prev1El = document.getElementById('asmPreviewSub1');
        const prev2El = document.getElementById('asmPreviewSub2');
        if (prev1El) {
            prev1El.style.cursor = 'pointer';
            prev1El.onclick = (e) => {
                e.stopPropagation();
                cfg.activeTab = 'sub1';
                syncModalUI();
                applySubStyles();
            };
        }
        if (prev2El) {
            prev2El.style.cursor = 'pointer';
            prev2El.onclick = (e) => {
                e.stopPropagation();
                cfg.activeTab = 'sub2';
                syncModalUI();
                applySubStyles();
            };
        }

        // Swatches
        document.querySelectorAll('#asmColorSwatches .asm-swatch').forEach(b => {
            b.onclick = (e) => {
                e.stopPropagation();
                const curSub = (cfg.activeTab === 'sub2') ? cfg.sub2 : cfg.sub1;
                curSub.color = b.dataset.color;
                syncModalUI();
                applySubStyles();
            };
        });

        // Position Slider
        const posSlider = document.getElementById('asmPosSlider');
        if (posSlider) {
            posSlider.oninput = () => {
                cfg.userOffset = parseInt(posSlider.value, 10);
                const posVal = document.getElementById('asmPosVal');
                if (posVal) posVal.textContent = (cfg.userOffset > 0 ? '+' : '') + cfg.userOffset + 'px';
                applySubStyles();
            };
        }

        // Size Slider
        const sizeSlider = document.getElementById('asmSizeSlider');
        if (sizeSlider) {
            sizeSlider.oninput = () => {
                const curSub = (cfg.activeTab === 'sub2') ? cfg.sub2 : cfg.sub1;
                curSub.size = parseInt(sizeSlider.value, 10);
                const sizeVal = document.getElementById('asmSizeVal');
                if (sizeVal) sizeVal.textContent = curSub.size + 'px';
                applySubStyles();
            };
        }

        // ⏱️ QUẢN LÝ ĐỒNG BỘ THỜI GIAN VIDEO & PHỤ ĐỀ (TIME ALIGNMENT ENGINE)
        const syncSlider = document.getElementById('asmSyncSlider');
        const syncVal = document.getElementById('asmSyncVal');
        const syncNumInput = document.getElementById('asmSyncNumInput');
        const syncResetBtn = document.getElementById('asmSyncResetBtn');
        const syncAutoBtn = document.getElementById('asmSyncAutoCurrentBtn');

        const movieSlugForSync = (currentMovie && currentMovie.slug) || (window.initialMovie && window.initialMovie.slug) || '';
        const epSlugForSync = (currentEpisode && currentEpisode.slug) || '';
        const epSyncKey = 'aphim_sub_sync_' + movieSlugForSync + '_' + epSlugForSync;

        // Tự động tải độ lệch đã lưu riêng cho tập phim này nếu có
        try {
            const savedEpOffset = localStorage.getItem(epSyncKey);
            if (savedEpOffset !== null && !isNaN(parseFloat(savedEpOffset))) {
                cfg.syncOffset = parseFloat(savedEpOffset);
            }
        } catch (e) {}

        // Helper hiển thị Toast Pill nổi trên màn hình video
        function showSyncToast(offset) {
            let toast = document.getElementById('aphim-sync-toast');
            if (!toast) {
                toast = document.createElement('div');
                toast.id = 'aphim-sync-toast';
                wrapper.appendChild(toast);
            }
            const sign = offset > 0 ? '+' : '';
            const dir = offset < 0 ? ' (Phụ đề chậm lại)' : (offset > 0 ? ' (Phụ đề sớm hơn)' : ' (Chuẩn 0s)');
            toast.innerHTML = '<span class="material-icons-round text-amber-400" style="font-size:16px;">timer</span> Canh thời gian: <b style="color:#fcd576;">' + sign + offset.toFixed(1) + 's</b>' + dir;
            toast.classList.add('show');
            clearTimeout(toast._timer);
            toast._timer = setTimeout(() => {
                toast.classList.remove('show');
            }, 1800);
        }

        window._aphimShowSyncToast = showSyncToast;

        function updateSyncOffset(val, showToast = false) {
            cfg.syncOffset = Math.round(parseFloat(val) * 10) / 10;
            if (syncSlider) syncSlider.value = cfg.syncOffset;
            if (syncNumInput) syncNumInput.value = cfg.syncOffset;
            if (syncVal) {
                syncVal.textContent = (cfg.syncOffset > 0 ? '+' : '') + cfg.syncOffset.toFixed(1) + 's';
            }
            try {
                localStorage.setItem(epSyncKey, String(cfg.syncOffset));
            } catch (e) {}

            applySubStyles();
            if (showToast) showSyncToast(cfg.syncOffset);
        }

        window._aphimNudgeSyncOffset = function(delta) {
            updateSyncOffset((cfg.syncOffset || 0) + delta, true);
        };
        window._aphimResetSyncOffset = function() {
            updateSyncOffset(0, true);
        };

        if (syncSlider) {
            syncSlider.oninput = () => updateSyncOffset(syncSlider.value, false);
            syncSlider.onchange = () => updateSyncOffset(syncSlider.value, true);
        }
        if (syncNumInput) {
            syncNumInput.onchange = () => updateSyncOffset(syncNumInput.value, true);
        }
        if (syncResetBtn) {
            syncResetBtn.onclick = (e) => {
                e.stopPropagation();
                updateSyncOffset(0, true);
            };
        }

        // Bắt sự kiện các nút nhảy nhanh [-10s], [-5s], [-1s], [-0.5s]...
        document.querySelectorAll('.asm-sync-preset-btn[data-nudge]').forEach(btn => {
            btn.onclick = (e) => {
                e.stopPropagation();
                const delta = parseFloat(btn.dataset.nudge) || 0;
                updateSyncOffset((cfg.syncOffset || 0) + delta, true);
            };
        });

        // 🎯 Tự động canh theo câu thoại tại giây hiện tại
        if (syncAutoBtn) {
            syncAutoBtn.onclick = (e) => {
                e.stopPropagation();
                if (!player) return;
                const curT = player.currentTime;
                // Lấy mảng cues từ cache
                let activeCues = null;
                if (window._aphimVttCueCache) {
                    for (const cues of window._aphimVttCueCache.values()) {
                        if (Array.isArray(cues) && cues.length > 0) {
                            activeCues = cues;
                            break;
                        }
                    }
                }
                if (!activeCues || activeCues.length === 0) {
                    showSyncToast(cfg.syncOffset);
                    return;
                }
                // Tìm cue có khoảng cách gần nhất với curT
                let nearest = activeCues[0];
                let minDiff = Math.abs(curT - nearest.start);
                for (let i = 1; i < activeCues.length; i++) {
                    const diff = Math.abs(curT - activeCues[i].start);
                    if (diff < minDiff) {
                        minDiff = diff;
                        nearest = activeCues[i];
                    }
                }
                // targetTime = curT + syncOffset => syncOffset = nearest.start - curT
                const reqOffset = Math.round((nearest.start - curT) * 10) / 10;
                updateSyncOffset(reqOffset, true);
            };
        }

        // Background Seg
        document.querySelectorAll('#asmBgSeg .asm-seg-btn').forEach(b => {
            b.onclick = (e) => {
                e.stopPropagation();
                const curSub = (cfg.activeTab === 'sub2') ? cfg.sub2 : cfg.sub1;
                curSub.bg = b.dataset.bg;
                syncModalUI();
                applySubStyles();
            };
        });

        // Hardsub Blur Mask Seg [ Mờ Gauss | Hộp đen | Vỡ hạt | Tắt ]
        document.querySelectorAll('#asmBlurMaskSeg .asm-seg-btn').forEach(b => {
            b.onclick = (e) => {
                e.stopPropagation();
                cfg.blurMask = b.dataset.blur;
                try {
                    localStorage.setItem('aphim_sub_custom_config', JSON.stringify(cfg));
                } catch(e) {}
                syncModalUI();
                applySubStyles();
                const vEl = document.getElementById('videoPlayer');
                if (vEl && typeof vEl._subResizeHandler === 'function') {
                    vEl._subResizeHandler();
                }
            };
        });

        if (!modal.dataset.apSubDocBound) {
            modal.dataset.apSubDocBound = '1';
            // Bảo vệ modal khỏi bị auto-hide hoặc chớp cursor khi rê chuột
            modal.addEventListener('pointermove', (e) => {
                e.stopPropagation();
                if (wrapper) {
                    wrapper.classList.remove('aphim-hide-cursor');
                    wrapper.style.cursor = 'default';
                }
            }, { passive: true });
            modal.addEventListener('pointerenter', () => {
                if (wrapper) {
                    wrapper.classList.remove('aphim-hide-cursor');
                    wrapper.style.cursor = 'default';
                }
            }, { passive: true });

            // Prevent clicking inside modal from closing or pausing player
            modal.onclick = (e) => {
                e.stopPropagation();
                if (fontDropdown && !fontDropdown.contains(e.target)) {
                    fontDropdown.classList.remove('open');
                    if (fontMenu) fontMenu.classList.add('hidden');
                }
            };

            // Close on clicking outside player controls (single AbortController-scoped listener — zero leak!)
            document.addEventListener('click', (e) => {
                const liveModal = document.getElementById('aphim-sub-modal');
                const liveBtnCc = document.getElementById('aphim-btn-cc');
                if (liveModal && !liveModal.classList.contains('hidden') && !liveModal.contains(e.target) && (!liveBtnCc || !liveBtnCc.contains(e.target)) && !(e.target && e.target.closest && e.target.closest('#btnMobileSongNgu'))) {
                    if (typeof window._closeAphimSubModal === 'function') {
                        window._closeAphimSubModal();
                    } else {
                        liveModal.classList.add('hidden');
                    }
                }
            }, { signal: shellSig });
        }

        // Initialize styles
        syncModalUI();
        applySubStyles();
    }

    setupAudioSourceMenu();
    window._aphimRefreshSubtitles = (ep) => {
        const liveVideo = document.getElementById('videoPlayer');
        if (!liveVideo || !ep) return;
        try {
            setupDualSubtitles(ep, liveVideo);
            setupSubtitleCustomizer(ep, liveVideo);
        } catch (_) {}
    };

    // Picture-in-Picture
    if (btnPip) {
        if ('pictureInPictureEnabled' in document) {
            btnPip.onclick = async () => {
                try {
                    if (document.pictureInPictureElement) {
                        await document.exitPictureInPicture();
                    } else {
                        await player.requestPictureInPicture();
                    }
                } catch (e) {
                    console.warn('PiP error:', e);
                }
            };
        } else {
            btnPip.style.display = 'none';
        }
    }

    // Device Helper: Accurately detect Mobile (iPhone, iPad, Android, touch devices)
    function isMobileDevice() {
        if (typeof window === 'undefined') return false;
        const ua = navigator.userAgent || navigator.vendor || window.opera || '';
        const isMobileUA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
        const isIPadOS = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
        const isSmallTouchScreen = (navigator.maxTouchPoints > 0 || 'ontouchstart' in window) && window.innerWidth <= 850;
        return isMobileUA || isIPadOS || isSmallTouchScreen;
    }

    // Fullscreen Toggle Controller (Universal: Desktop Custom Fullscreen vs. Mobile Native Device Player)
    function isCurrentlyFullscreen() {
        return !!(
            document.fullscreenElement ||
            document.webkitFullscreenElement ||
            document.mozFullScreenElement ||
            document.msFullscreenElement ||
            (player && player.webkitDisplayingFullscreen) ||
            (wrapper && wrapper.classList.contains('aphim-web-fullscreen'))
        );
    }

    function updateFullscreenIcons(isFs) {
        if (!iconFs) return;
        iconFs.setAttribute('data-fs', isFs ? '1' : '0');
        if (btnFs) {
            btnFs.title = isFs ? 'Thu nhỏ (F / Esc)' : 'Toàn màn hình (F)';
        }
    }

    function disableAllNativeTextTracks(vEl) {
        if (!vEl || !vEl.textTracks) return;
        for (let i = 0; i < vEl.textTracks.length; i++) {
            try { vEl.textTracks[i].mode = 'disabled'; } catch (_) {}
        }
    }

    function enterWebFullscreenFallback() {
        if (!wrapper) return;
        // 🛡️ Luôn tắt sạch toàn bộ native textTracks khi vào Web Fullscreen để KHÔNG BAO GIỜ chồng sub đôi với #aphim-dual-subtitles-overlay
        disableAllNativeTextTracks(player);
        wrapper.classList.add('aphim-web-fullscreen');
        document.body.classList.add('aphim-body-fullscreen');
        if (typeof window.completeNavProgress === 'function') window.completeNavProgress();
        isHoveringControls = false;
        updateFullscreenIcons(true);
        showControls(2600);
        if (typeof updateSubResponsiveMetrics === 'function') {
            setTimeout(updateSubResponsiveMetrics, 80);
        }
    }

    function enterFullscreen() {
        if (!player || !wrapper) return;
        if (typeof window.completeNavProgress === 'function') window.completeNavProgress();

        // ─── A. MOBILE iOS (iPhone / iPad / Safari): Mở Trình phát Toàn màn hình Native của Apple ───
        // 🛡️ TUYỆT ĐỐI KHÔNG bật track.mode = 'showing' trước khi webkitEnterFullscreen() thật sự thành công!
        // Sự kiện webkitbeginfullscreen bên dưới mới kích hoạt đúng 1 native track nếu có phụ đề rời.
        if (typeof player.webkitEnterFullscreen === 'function') {
            try {
                player.webkitEnterFullscreen();
                updateFullscreenIcons(true);
                return;
            } catch (err) {
                disableAllNativeTextTracks(player);
                console.warn('[APhim] iOS webkitEnterFullscreen error, using web fullscreen fallback:', err);
                enterWebFullscreenFallback();
                return;
            }
        }

        // ─── B. ANDROID / OTHER MOBILE ───
        if (isMobileDevice()) {
            const useWrapperNativeFs = Boolean(window._aphimCustomSubOverlayActive);
            const targetEl = (useWrapperNativeFs && (wrapper.requestFullscreen || wrapper.webkitRequestFullscreen))
                ? wrapper
                : ((player.requestFullscreen || player.webkitRequestFullscreen) ? player : wrapper);

            if (targetEl && (targetEl.requestFullscreen || targetEl.webkitRequestFullscreen)) {
                try {
                    disableAllNativeTextTracks(player);
                    const req = targetEl.requestFullscreen ? targetEl.requestFullscreen() : targetEl.webkitRequestFullscreen();
                    if (req && typeof req.then === 'function') {
                        req.then(() => {
                            if (screen.orientation && screen.orientation.lock) {
                                screen.orientation.lock('landscape').catch(() => {});
                            }
                            updateFullscreenIcons(true);
                            if (typeof updateSubResponsiveMetrics === 'function') {
                                setTimeout(updateSubResponsiveMetrics, 80);
                            }
                        }).catch(() => {
                            enterWebFullscreenFallback();
                        });
                    } else {
                        if (screen.orientation && screen.orientation.lock) {
                            screen.orientation.lock('landscape').catch(() => {});
                        }
                        updateFullscreenIcons(true);
                    }
                    return;
                } catch (e) {
                    disableAllNativeTextTracks(player);
                }
            }
            enterWebFullscreenFallback();
            return;
        }

        // ─── C. DESKTOP / FALLBACK ───
        disableAllNativeTextTracks(player);
        let nativeSuccess = false;
        try {
            if (wrapper.requestFullscreen) {
                const req = wrapper.requestFullscreen();
                nativeSuccess = true;
                if (req && req.catch) req.catch(() => { enterWebFullscreenFallback(); });
            } else if (wrapper.webkitRequestFullscreen) {
                wrapper.webkitRequestFullscreen();
                nativeSuccess = true;
            } else if (player.requestFullscreen) {
                player.requestFullscreen();
                nativeSuccess = true;
            }
        } catch (e) {}

        if (!nativeSuccess && !document.fullscreenElement && !document.webkitFullscreenElement) {
            enterWebFullscreenFallback();
            return;
        }

        isHoveringControls = false;
        updateFullscreenIcons(true);
        showControls(2600);
        if (typeof updateSubResponsiveMetrics === 'function') {
            setTimeout(updateSubResponsiveMetrics, 80);
        }
    }

    function exitFullscreen() {
        if (player) {
            player.controls = false;
            if (typeof player.webkitExitFullscreen === 'function') {
                try { player.webkitExitFullscreen(); } catch (e) {}
            }
        }

        // Thoát Web Fullscreen & khôi phục kích thước wrapper
        if (wrapper) {
            wrapper.classList.remove('aphim-rotate-landscape');
            wrapper.classList.remove('aphim-web-fullscreen');
            wrapper.style.width = '';
            wrapper.style.height = '';
            document.body.classList.remove('aphim-body-fullscreen');
        }

        // Thoát native browser fullscreen (chỉ gọi khi document thật sự đang ở native fullscreen để tránh Promise rejection)
        try {
            if (document.fullscreenElement && document.exitFullscreen) {
                const p = document.exitFullscreen();
                if (p && p.catch) p.catch(() => {});
            } else if (document.webkitFullscreenElement && document.webkitExitFullscreen) {
                document.webkitExitFullscreen();
            } else if (document.mozFullScreenElement && document.mozCancelFullScreen) {
                document.mozCancelFullScreen();
            } else if (document.msFullscreenElement && document.msExitFullscreen) {
                document.msExitFullscreen();
            }
        } catch (e) {}

        // Mở khóa xoay màn hình
        if (screen.orientation && screen.orientation.unlock) {
            try { screen.orientation.unlock(); } catch (e) {}
        }

        isHoveringControls = false;
        updateFullscreenIcons(false);
        showControls(2200);
        if (typeof updateSubResponsiveMetrics === 'function') {
            setTimeout(updateSubResponsiveMetrics, 60);
        }
    }

    function toggleFullscreen() {
        if (isCurrentlyFullscreen()) {
            exitFullscreen();
        } else {
            enterFullscreen();
        }
    }
    window.toggleFullscreen = toggleFullscreen;

    if (btnFs) {
        let lastFsTap = 0;
        const handleFsTrigger = (e) => {
            if (e) {
                e.stopPropagation();
                if (e.type === 'touchend' && e.cancelable) e.preventDefault();
            }
            const now = Date.now();
            if (now - lastFsTap < 300) return; // Debounce 300ms chống double trigger
            lastFsTap = now;
            toggleFullscreen();
        };

        btnFs.onclick = handleFsTrigger;
        btnFs.addEventListener('touchend', handleFsTrigger, { passive: false });
    }

    const handleFsChange = () => {
        const hasNativeFs = !!(
            document.fullscreenElement ||
            document.webkitFullscreenElement ||
            document.mozFullScreenElement ||
            document.msFullscreenElement ||
            (player && player.webkitDisplayingFullscreen)
        );
        // Nếu native fullscreen vừa thoát (người dùng bấm Esc hoặc vuốt thoát của trình duyệt)
        if (!hasNativeFs && wrapper && wrapper.classList.contains('aphim-web-fullscreen')) {
            wrapper.classList.remove('aphim-web-fullscreen');
            document.body.classList.remove('aphim-body-fullscreen');
        }

        const isFs = isCurrentlyFullscreen();
        updateFullscreenIcons(isFs);
        if (isFs && typeof window.completeNavProgress === 'function') {
            window.completeNavProgress();
        }
        // 🛡️ Nếu không ở Apple AVPlayer native fullscreen thì luôn khóa sạch native textTracks (diệt 100% sub chồng đôi)
        if (!(player && player.webkitDisplayingFullscreen)) {
            disableAllNativeTextTracks(player);
        }
        if (!isFs) {
            if (player) {
                player.controls = false;
            }
            if (wrapper) {
                wrapper.classList.remove('aphim-rotate-landscape');
                wrapper.classList.remove('aphim-web-fullscreen');
                wrapper.style.width = '';
                wrapper.style.height = '';
            }
            document.body.classList.remove('aphim-body-fullscreen');
            if (screen.orientation && screen.orientation.unlock) {
                try { screen.orientation.unlock(); } catch (e) {}
            }
        }
        isHoveringControls = false;
        showControls(isFs ? 2600 : 2200);
        if (typeof updateSubResponsiveMetrics === 'function') {
            setTimeout(updateSubResponsiveMetrics, 80);
        }
    };

    // Khi người dùng xoay ngang/dọc điện thoại: cập nhật lại căn lề phụ đề & chỉ tự thoát web-fullscreen khi xoay về dọc.
    // 🛡️ KHÔNG tự gọi enterFullscreen() khi chưa có thao tác chạm (vì iOS/Android từ chối native fullscreen không user-gesture và đẩy sang web-fullscreen lỗi).
    const handleDeviceOrientationChange = () => {
        if (isMobileDevice() && wrapper) {
            const isLandscape = window.innerWidth > window.innerHeight;
            if (!isLandscape && wrapper.classList.contains('aphim-web-fullscreen') && !document.fullscreenElement && !document.webkitFullscreenElement) {
                exitFullscreen();
            }
        }
        if (typeof updateSubResponsiveMetrics === 'function') {
            setTimeout(updateSubResponsiveMetrics, 100);
        }
    };
    // Chỉ giữ 1 listener duy nhất gắn theo shellSig (0 leak khi đổi tập/server)
    window.addEventListener('orientationchange', handleDeviceOrientationChange, { passive: true, signal: shellSig });
    window.addEventListener('resize', handleDeviceOrientationChange, { passive: true, signal: shellSig });

    document.addEventListener('fullscreenchange', handleFsChange, { signal: shellSig });
    document.addEventListener('webkitfullscreenchange', handleFsChange, { signal: shellSig });
    document.addEventListener('mozfullscreenchange', handleFsChange, { signal: shellSig });
    document.addEventListener('MSFullscreenChange', handleFsChange, { signal: shellSig });

    // ESC key listener for Web Fullscreen on Desktop
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && wrapper && wrapper.classList.contains('aphim-web-fullscreen')) {
            exitFullscreen();
        }
    }, { signal: shellSig });

    // iOS native video fullscreen change events (Direct Native Player - Image 1)
    if (player) {
        player.addEventListener('webkitbeginfullscreen', () => {
            updateFullscreenIcons(true);
            // 🌟 Chỉ bật DUY NHẤT 1 Native Subtitle Track trên Apple AVPlayer KHI tập hiện tại thật sự có phụ đề rời
            // (Hardsub API / Thuyết Minh -> tắt sạch toàn bộ textTracks để không bao giờ sinh chữ thừa)
            try {
                const trackEl = player.querySelector('track[data-native-dual="true"]');
                const hasValidNativeTrack = Boolean(
                    window._aphimCustomSubOverlayActive &&
                    trackEl &&
                    trackEl.getAttribute('src')
                );
                if (!hasValidNativeTrack) {
                    disableAllNativeTextTracks(player);
                    return;
                }
                let activatedOne = false;
                for (let i = 0; i < player.textTracks.length; i++) {
                    const t = player.textTracks[i];
                    if (t === trackEl.track && !activatedOne) {
                        t.mode = 'showing';
                        activatedOne = true;
                    } else {
                        try { t.mode = 'disabled'; } catch(e) {}
                    }
                }
                if (!activatedOne && trackEl.track) {
                    trackEl.track.mode = 'showing';
                }
            } catch(e) {}
        });
        player.addEventListener('webkitendfullscreen', () => {
            if (player) {
                player.controls = false;
                // Ẩn toàn bộ Native Track khi quay về màn hình dọc để custom HTML overlay tiếp quản (chống đè dòng phụ đề trên web)
                disableAllNativeTextTracks(player);
            }
            if (wrapper) wrapper.classList.remove('aphim-web-fullscreen');
            document.body.classList.remove('aphim-body-fullscreen');
            updateFullscreenIcons(false);
            showControls();
            scheduleHideControls(2500);
        });
    }

    // Controls Auto-Hide & Mouse Hover Visibility Logic (Cinema Standard - YouTube / Netflix / Apple TV+)
    let hideTimeout = null;
    let cursorHideTimeout = null;
    let isHoveringControls = false;
    let lastMouseX = null;
    let lastMouseY = null;
    let lastTouchInputTime = 0;

    function markTouchInput() {
        lastTouchInputTime = Date.now();
    }

    function isTouchOnlyMode() {
        try {
            if (window.matchMedia && window.matchMedia('(pointer: coarse) and (hover: none)').matches) {
                return true;
            }
        } catch (e) {}
        return (Date.now() - lastTouchInputTime) < 1500;
    }

    function isTouchEventOrigin(e) {
        if (!e) return false;
        if (e.pointerType === 'touch') return true;
        if (e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents) return true;
        if ((Date.now() - lastTouchInputTime) < 650) return true;
        return false;
    }

    function showCursorNow() {
        if (cursorHideTimeout) {
            clearTimeout(cursorHideTimeout);
            cursorHideTimeout = null;
        }
        if (!wrapper) return;
        const wasHidden = wrapper.classList.contains('aphim-hide-cursor');
        if (wasHidden) {
            wrapper.classList.remove('aphim-hide-cursor');
        }
        if (document.documentElement && document.documentElement.classList.contains('aphim-hide-cursor')) {
            document.documentElement.classList.remove('aphim-hide-cursor');
        }
        if (wrapper.style.cursor && wrapper.style.cursor !== 'default') {
            wrapper.style.cursor = '';
        }
        if (wasHidden) {
            // Force immediate hardware cursor repaint on Windows Chromium fullscreen
            wrapper.style.cursor = 'default';
            requestAnimationFrame(() => {
                if (wrapper && !wrapper.classList.contains('aphim-hide-cursor')) {
                    wrapper.style.cursor = '';
                }
            });
        }
    }

    function scheduleHideCursor(delay = 2600) {
        if (cursorHideTimeout) {
            clearTimeout(cursorHideTimeout);
            cursorHideTimeout = null;
        }
        if (isTouchOnlyMode()) return;
        if (!player || player.paused || isDraggingTimeline || isHoveringControls) return;
        if (typeof isAnyPopupOpen === 'function' && isAnyPopupOpen()) return;
        if (settingsMenu && !settingsMenu.classList.contains('hidden')) return;

        cursorHideTimeout = setTimeout(() => {
            cursorHideTimeout = null;
            if (!player || player.paused || isDraggingTimeline || isHoveringControls) return;
            if (typeof isAnyPopupOpen === 'function' && isAnyPopupOpen()) return;
            if (wrapper) {
                wrapper.classList.add('aphim-hide-cursor');
            }
        }, delay);
    }

    function showControls(customDelay) {
        if (!controls) return;

        // Loại bỏ inline styles cũ để CSS transition chạy tức thì, không chớp giật
        controls.style.opacity = '';
        controls.style.visibility = '';
        controls.style.pointerEvents = '';

        if (controls.classList.contains('aphim-controls-hidden')) {
            controls.classList.remove('aphim-controls-hidden');
        }

        showCursorNow();

        const touchOnly = isTouchOnlyMode();
        const isFs = isCurrentlyFullscreen();
        const delay = (typeof customDelay === 'number' && customDelay > 0)
            ? customDelay
            : (touchOnly ? 3800 : (isFs ? 2600 : 2200));

        scheduleHideControls(delay, touchOnly);
        if (!touchOnly) scheduleHideCursor(delay);
    }

    function isAnyPopupOpen() {
        const sMenu = document.getElementById('aphim-settings-menu');
        const aMenu = document.getElementById('aphim-audio-menu');
        const subM = document.getElementById('aphim-sub-modal');
        if (sMenu && !sMenu.classList.contains('hidden')) return true;
        if (aMenu && !aMenu.classList.contains('hidden')) return true;
        if (subM && !subM.classList.contains('hidden')) return true;
        return false;
    }

    function hideControls(force = false, keepCursorVisible = false) {
        if (!controls) return;
        if (!force) {
            if (!player || player.paused || isDraggingTimeline || isHoveringControls) return;
            if (isAnyPopupOpen()) return;
        }

        if (hideTimeout) {
            clearTimeout(hideTimeout);
            hideTimeout = null;
        }
        if (cursorHideTimeout) {
            clearTimeout(cursorHideTimeout);
            cursorHideTimeout = null;
        }

        // Loại bỏ inline styles cũ
        controls.style.opacity = '';
        controls.style.visibility = '';
        controls.style.pointerEvents = '';

        controls.classList.add('aphim-controls-hidden');

        if (!keepCursorVisible && wrapper) {
            wrapper.classList.add('aphim-hide-cursor');
        }
        if (settingsMenu) settingsMenu.classList.add('hidden');
    }

    function scheduleHideControls(delay, keepCursorVisible = false) {
        if (hideTimeout) {
            clearTimeout(hideTimeout);
            hideTimeout = null;
        }
        // Khi video đang tạm dừng (paused), đang kéo timeline, hover controls hoặc popup/modal đang mở: KHÔNG bao giờ tự ẩn!
        if (!player || player.paused || isDraggingTimeline || isHoveringControls) {
            if (cursorHideTimeout) {
                clearTimeout(cursorHideTimeout);
                cursorHideTimeout = null;
            }
            return;
        }
        if (typeof isAnyPopupOpen === 'function' && isAnyPopupOpen()) {
            if (cursorHideTimeout) {
                clearTimeout(cursorHideTimeout);
                cursorHideTimeout = null;
            }
            return;
        }
        if (settingsMenu && !settingsMenu.classList.contains('hidden')) {
            if (cursorHideTimeout) {
                clearTimeout(cursorHideTimeout);
                cursorHideTimeout = null;
            }
            return;
        }

        const touchOnly = isTouchOnlyMode();
        const isFs = isCurrentlyFullscreen();
        const actualDelay = (typeof delay === 'number' && delay > 0)
            ? delay
            : (touchOnly ? 3800 : (isFs ? 2600 : 2200));

        hideTimeout = setTimeout(() => {
            hideTimeout = null;
            hideControls(false, keepCursorVisible);
        }, actualDelay);
    }

    if (controls) {
        // Desktop mouse hover (ignore synthetic touch compatibility events)
        controls.addEventListener('mouseenter', (e) => {
            if (isTouchEventOrigin(e)) return;
            isHoveringControls = true;
            if (hideTimeout) {
                clearTimeout(hideTimeout);
                hideTimeout = null;
            }
            if (cursorHideTimeout) {
                clearTimeout(cursorHideTimeout);
                cursorHideTimeout = null;
            }
            showControls();
        });
        controls.addEventListener('mouseleave', (e) => {
            if (isTouchEventOrigin(e)) return;
            isHoveringControls = false;
            scheduleHideControls(isCurrentlyFullscreen() ? 2600 : 1800);
            if (!isTouchOnlyMode()) {
                scheduleHideCursor(isCurrentlyFullscreen() ? 2600 : 1800);
            }
        });
        // Mobile touch interaction: Chạm vào bất kỳ nút nào hoặc thanh tiến trình -> Giữ sáng và gia hạn timer 3.8s
        ['touchstart', 'touchmove'].forEach(evt => {
            controls.addEventListener(evt, () => {
                markTouchInput();
                isHoveringControls = false;
                showControls(3800);
            }, { passive: true });
        });
        controls.addEventListener('touchend', () => {
            markTouchInput();
            showControls(3800);
        }, { passive: true });
    }

    if (settingsMenu) {
        settingsMenu.addEventListener('mouseenter', (e) => {
            if (isTouchEventOrigin(e)) return;
            isHoveringControls = true;
            if (hideTimeout) {
                clearTimeout(hideTimeout);
                hideTimeout = null;
            }
            if (cursorHideTimeout) {
                clearTimeout(cursorHideTimeout);
                cursorHideTimeout = null;
            }
        });
        settingsMenu.addEventListener('mouseleave', (e) => {
            if (isTouchEventOrigin(e)) return;
            isHoveringControls = false;
            scheduleHideControls(isCurrentlyFullscreen() ? 2600 : 1800);
            if (!isTouchOnlyMode()) {
                scheduleHideCursor(isCurrentlyFullscreen() ? 2600 : 1800);
            }
        });
        ['touchstart', 'touchmove', 'touchend'].forEach(evt => {
            settingsMenu.addEventListener(evt, () => {
                markTouchInput();
                showControls(4500);
            }, { passive: true });
        });
    }

    // ─── INSTANT 0MS CINEMA WAKE CONTROLLER (POINTERMOVE ONLY + >=100ms THROTTLE WHEN VISIBLE) ───
    let lastPointerWakeAt = 0;
    function handleDesktopPointerMove(e) {
        if (!e || !wrapper) return;
        if (isTouchEventOrigin(e)) return;

        // Bỏ qua sự kiện tổng hợp của trình duyệt khi DOM phụ đề thay đổi mà tọa độ chuột thực tế đứng yên
        if (typeof e.clientX === 'number' && typeof e.clientY === 'number') {
            if (lastMouseX !== null && lastMouseY !== null) {
                const dx = Math.abs(e.clientX - lastMouseX);
                const dy = Math.abs(e.clientY - lastMouseY);
                if (dx < 1 && dy < 1) {
                    return;
                }
            }
            lastMouseX = e.clientX;
            lastMouseY = e.clientY;
        }

        const isHiddenNow = Boolean(
            (controls && controls.classList.contains('aphim-controls-hidden')) ||
            wrapper.classList.contains('aphim-hide-cursor')
        );
        const now = performance.now();
        // Nếu thanh điều khiển & con trỏ đang hiện sẵn: throttle >= 100ms để không reset setTimeout 120-1000 lần/giây!
        if (!isHiddenNow && (now - lastPointerWakeAt) < 110) {
            return;
        }
        lastPointerWakeAt = now;

        if (isHoveringControls && controls && e.target && !controls.contains(e.target)) {
            isHoveringControls = false;
        }

        const isFs = isCurrentlyFullscreen();
        showCursorNow();
        showControls(isFs ? 2600 : 2200);
    }

    if (wrapper) {
        wrapper.addEventListener('pointerdown', (e) => {
            if (e && e.pointerType === 'touch') markTouchInput();
        }, { passive: true });
        wrapper.addEventListener('touchstart', () => {
            markTouchInput();
        }, { passive: true });

        // Chỉ gắn pointermove duy nhất (bỏ mousemove trùng)
        wrapper.addEventListener('pointermove', handleDesktopPointerMove, { passive: true });

        wrapper.addEventListener('pointerenter', (e) => {
            if (isTouchEventOrigin(e)) return;
            if (e && typeof e.clientX === 'number' && typeof e.clientY === 'number') {
                lastMouseX = e.clientX;
                lastMouseY = e.clientY;
            }
            lastPointerWakeAt = performance.now();
            const isFs = isCurrentlyFullscreen();
            showCursorNow();
            showControls(isFs ? 2600 : 2200);
        }, { passive: true });

        wrapper.addEventListener('pointerleave', (e) => {
            if (isTouchEventOrigin(e) || isTouchOnlyMode()) return;
            // Trong Fullscreen: không tự ẩn sớm khi chuột chạm mép màn hình
            if (isCurrentlyFullscreen()) return;
            isHoveringControls = false;
            if (hideTimeout) {
                clearTimeout(hideTimeout);
                hideTimeout = null;
            }
            if (cursorHideTimeout) {
                clearTimeout(cursorHideTimeout);
                cursorHideTimeout = null;
            }
            showCursorNow();
            if (player && !player.paused && !isDraggingTimeline && !isAnyPopupOpen()) {
                hideTimeout = setTimeout(() => {
                    hideTimeout = null;
                    hideControls(false, true);
                }, 200);
            }
        }, { passive: true });
    }

    // Global fullscreen pointer listener (single AbortController-managed pointermove, zero duplicate mousemove)
    document.addEventListener('touchstart', () => {
        markTouchInput();
    }, { passive: true, signal: shellSig });
    document.addEventListener('pointerdown', (e) => {
        if (e && e.pointerType === 'touch') markTouchInput();
    }, { passive: true, signal: shellSig });
    document.addEventListener('pointermove', (e) => {
        if (isCurrentlyFullscreen()) {
            handleDesktopPointerMove(e);
        }
    }, { passive: true, signal: shellSig });

    // Helper lưu tiến độ xem (Đọc trực tiếp từ mediaState để luôn khớp tập hiện tại khi swap in-place)
    function doSaveProgress() {
        const activeEpSlug = mediaState.activeEpSlug;
        const activeEpName = mediaState.activeEpName;
        if (player && player.currentTime > 5 && player.duration > 0 && currentMovie && activeEpSlug) {
            safeSaveWatchProgress(
                currentMovie.slug,
                player.currentTime,
                player.duration,
                activeEpSlug,
                currentMovie
            );

            try {
                sessionStorage.setItem('aphim_active_playing_' + currentMovie.slug, 'true');
                sessionStorage.setItem('aphim_tvc_seen_' + currentMovie.slug, Date.now().toString());
            } catch (e) {}

            safeAddToHistory(currentMovie, activeEpSlug, {
                currentTime: player.currentTime,
                duration: player.duration,
                episode: activeEpName,
                episodeSlug: activeEpSlug
            });
        }
    }

    // ♻️ SWAP MEDIA SOURCE IN-PLACE (Preserves exact same <video> element, Fullscreen, Cinema Mode & 0 listener growth)
    let swapAC = null;
    function swapMedia(params) {
        const {
            episode,
            videoUrl,
            bgUrl,
            earlyHls,
            earlyHlsProgressState,
            isDirectMp4,
            isVsmovPngHls: passedIsVsmovPngHls,
            resumeStartPosition,
            activeAsiaProxy: passedAsiaProxy,
            isSwap
        } = params;
        const activeAsiaProxy = passedAsiaProxy || getActiveAsiaHlsProxyOrigin();
        const isVsmovPngHls = Boolean(passedIsVsmovPngHls || (videoUrl && /streamvsmov\.com\/stream\//i.test(videoUrl)));

        window._aphimShellSwapCount = (window._aphimShellSwapCount || 0) + 1;

        if (swapAC) {
            try { swapAC.abort(); } catch (_) {}
        }
        swapAC = new AbortController();
        const swapSig = swapAC.signal;
        if (window._aphimPlayerShell) {
            window._aphimPlayerShell.swapAbortController = swapAC;
        }

        // Clear any pending timers from previous episode/server
        if (mediaState.startupWatchdogTimer) { clearTimeout(mediaState.startupWatchdogTimer); mediaState.startupWatchdogTimer = null; }
        if (mediaState.asiaProxyFastFailTimer) { clearTimeout(mediaState.asiaProxyFastFailTimer); mediaState.asiaProxyFastFailTimer = null; }
        if (mediaState.frag0ProgressTimer) { clearTimeout(mediaState.frag0ProgressTimer); mediaState.frag0ProgressTimer = null; }
        if (mediaState.waitingStallTimer) { clearTimeout(mediaState.waitingStallTimer); mediaState.waitingStallTimer = null; }
        if (mediaState.seekWatchdogTimer) { clearTimeout(mediaState.seekWatchdogTimer); mediaState.seekWatchdogTimer = null; }

        mediaState.swapToken = (mediaState.swapToken || 0) + 1;
        mediaState.episode = episode;
        mediaState.activeEpSlug = (episode && episode.slug) ? episode.slug : null;
        mediaState.activeEpName = (episode && episode.name) ? episode.name : null;
        mediaState.isTimeRestored = false;
        mediaState.resumeStartPosition = resumeStartPosition;
        mediaState.hlsTelemetryHooks = null;
        mediaState.lastSpinnerTimeUpdateCur = -1;
        mediaState.lastUserSeekAt = 0;
        mediaState.nextEpPrewarmTriggered = false;

        if (bgUrl) {
            if (player) player.poster = bgUrl;
            if (isSwap) showPosterVeil(bgUrl);
        }

        if (isSwap) {
            resetTimelineUI();
            try {
                if (player && typeof player._stopSubLoop === 'function') player._stopSubLoop();
                const stEl = document.getElementById('aphim-sub-top');
                const sbEl = document.getElementById('aphim-sub-bottom');
                if (stEl) { stEl.textContent = ''; stEl.style.display = 'none'; }
                if (sbEl) { sbEl.textContent = ''; sbEl.style.display = 'none'; }
            } catch (_) {}
        }

        // Restore user saved playback speed & aspect ratio cleanly
        try {
            const savedSpeed = parseFloat(localStorage.getItem('aphim_playback_speed') || '1');
            if (!isNaN(savedSpeed) && savedSpeed >= 0.5 && savedSpeed <= 2.5 && player) {
                player.playbackRate = savedSpeed;
                if (valSpeed) valSpeed.textContent = (savedSpeed === 1.0) ? 'Bình thường' : `${savedSpeed}x`;
            }
            const savedRatio = localStorage.getItem('aphim_aspect_ratio') || 'default';
            if (player && savedRatio !== 'default') {
                if (savedRatio === '16/9') { player.style.objectFit = 'contain'; player.style.aspectRatio = '16 / 9'; if (valRatio) valRatio.textContent = '16:9'; }
                else if (savedRatio === '4/3') { player.style.objectFit = 'contain'; player.style.aspectRatio = '4 / 3'; if (valRatio) valRatio.textContent = '4:3'; }
                else if (savedRatio === 'cover') { player.style.objectFit = 'cover'; player.style.aspectRatio = ''; if (valRatio) valRatio.textContent = 'Tràn viền'; }
                else if (savedRatio === 'stretch') { player.style.objectFit = 'fill'; player.style.aspectRatio = ''; if (valRatio) valRatio.textContent = 'Kéo giãn'; }
            }
        } catch (_) {}

        if (!window._isTvcActive) {
            setBufferingSpinner(true);
            // ♻️ Persistent Player Shell: khôi phục âm thanh khi swap sang nguồn/tập mới nếu không còn TVC và người dùng không chủ động tắt tiếng
            if (player && !window._aphimUserMuted && (player.muted || player.volume === 0)) {
                player.muted = false;
                player.volume = getRestoredVolume();
            }
            if (player) {
                updateVolumeIcon(player.volume, player.muted);
                updateUnmuteBanner();
            }
        }

        // Bind audio menu & subtitle customizer & dual/vietsub subtitles for this episode
        if (typeof window._aphimUpdateAudioMenu === 'function') {
            window._aphimUpdateAudioMenu();
        }
        setupSubtitleCustomizer(episode, player);
        {
            const _subVideoRef = player;
            const _subEpRef = episode;
            const _hasFastViSub = Boolean(
                _subEpRef && (
                    (Array.isArray(_subEpRef.subtitles) && _subEpRef.subtitles.some(isVietnameseSubTrack)) ||
                    (_subEpRef.has_hardsub !== true && _subEpRef.link_embed && VSMOV_VIDEO_EMBED_RE.test(String(_subEpRef.link_embed).trim()))
                )
            );
            const _subDelayMs = _hasFastViSub ? 50 : 250;
            window._aphimDualSubDeferTimer = setTimeout(() => {
                window._aphimDualSubDeferTimer = null;
                if (document.getElementById('videoPlayer') === _subVideoRef && mediaState.episode === _subEpRef) {
                    try { setupDualSubtitles(_subEpRef, _subVideoRef); } catch (_) {}
                }
            }, _subDelayMs);
        }

        if (isDirectMp4) {
            console.log('✅ [Direct MP4 Core] Khởi tạo phát MP4 tốc độ cao (Cloudflare Edge + iOS Native Ready)');
            window._activeHlsStreamUrl = null;
            if (window.hlsInstance) {
                try { window.hlsInstance.destroy(); } catch (e) { }
                window.hlsInstance = null;
            }
            window.hls = null;
            let nativeVideoUrl = videoUrl;
            if (videoUrl.includes('/api/proxy/m3u8')) {
                if (!videoUrl.includes('native=1')) nativeVideoUrl = `${videoUrl}&native=1`;
            }
            // 🛡️ Dự phòng tự động 1 lần cho iOS Native HLS nếu proxy Singapore gặp lỗi mạng hoặc quá 5s chưa mở luồng -> quay ngay về link KKPhim gốc!
            let iosAsiaFallbackUsed = false;
            if (activeAsiaProxy && nativeVideoUrl.startsWith(activeAsiaProxy) && episode && episode._asiaProxyOriginalM3u8) {
                const triggerIosAsiaFallback = (fbReason) => {
                    if (iosAsiaFallbackUsed || swapSig.aborted) return;
                    iosAsiaFallbackUsed = true;
                    if (mediaState.asiaProxyFastFailTimer) { clearTimeout(mediaState.asiaProxyFastFailTimer); mediaState.asiaProxyFastFailTimer = null; }
                    markAsiaProxyTemporarilyDegraded(fbReason || 'ios-native-error');
                    const preserveSec = (player && typeof player.currentTime === 'number' && player.currentTime > 1) ? player.currentTime : resumeStartPosition;
                    console.warn(`⚠️ [iOS Native HLS] Proxy ${fbReason || 'lỗi'} -> tự fallback về luồng KKPhim gốc tại`, Math.round(preserveSec || 0) + 's');
                    player.src = episode._asiaProxyOriginalM3u8;
                    try { player.load(); } catch (_) {}
                    if (preserveSec > 1) {
                        player.addEventListener('loadedmetadata', () => {
                            try { player.currentTime = preserveSec; } catch (_) {}
                        }, { once: true, signal: swapSig });
                    }
                    player.play().catch(() => {});
                };
                const clearIosAsiaTimer = () => {
                    if (mediaState.asiaProxyFastFailTimer) { clearTimeout(mediaState.asiaProxyFastFailTimer); mediaState.asiaProxyFastFailTimer = null; }
                };
                player.addEventListener('loadedmetadata', clearIosAsiaTimer, { once: true, signal: swapSig });
                player.addEventListener('canplay', clearIosAsiaTimer, { once: true, signal: swapSig });
                player.addEventListener('playing', clearIosAsiaTimer, { once: true, signal: swapSig });
                player.addEventListener('error', () => triggerIosAsiaFallback('error'), { once: true, signal: swapSig });
                mediaState.asiaProxyFastFailTimer = setTimeout(() => {
                    mediaState.asiaProxyFastFailTimer = null;
                    if (!swapSig.aborted && player && player.readyState < 1) {
                        triggerIosAsiaFallback('5s-timeout');
                    }
                }, 5000);
            }
            player.src = nativeVideoUrl;
            _isInitializingPlayer = false;

            // ⚡ Bắt buộc gọi player.load() để Safari iOS / AVPlayer khởi động pipeline tải moov & giải mã ngay
            try { player.load(); } catch (e) { }

            const attemptMp4Playback = () => {
                safePlayVideoElement(player, {
                    label: 'mp4',
                    onAutoplayMuted: () => {
                        if (typeof updateVolumeIcon === 'function') updateVolumeIcon(0, true);
                        if (typeof updateUnmuteBanner === 'function') updateUnmuteBanner();
                        armAutoUnmuteListeners();
                    }
                });
            };

            if (window._isTvcActive) {
                player.muted = true;
                player.volume = 0;
            } else {
                attemptMp4Playback();
            }

            player.addEventListener('loadedmetadata', () => {
                if (!mediaState.isTimeRestored && resumeStartPosition > 1) {
                    mediaState.isTimeRestored = true;
                    try { player.currentTime = resumeStartPosition; } catch (e) {}
                }
                if (!window._isTvcActive && player.paused) {
                    attemptMp4Playback();
                }
            }, { once: true, signal: swapSig });
        } else if (earlyHls) {
            // If coming from a direct MP4 src, clear it cleanly before attaching MSE
            if (isSwap && player && player.getAttribute('src')) {
                try {
                    player.removeAttribute('src');
                } catch (_) {}
            }
            if (player) {
                earlyHls.attachMedia(player);
            }
            const hls = earlyHls;
            if (resumeStartPosition > 1) {
                mediaState.isTimeRestored = true;
            }

            // ── 📊 LIVE TELEMETRY + FAST STARTUP WATCHDOG + REBUFFER-RATIO AUTO-FAILOVER ──
            let hasManifestParsed = false;
            let hasRenderedFirstFrame = false;
            let hasBufferedInitialMedia = false;
            let fragInFlightStartedAt = 0;
            let fragInFlightSn = null;
            let consecutiveSlowFrags = 0;
            let stallWindowTimestamps = [];
            let healthyPlaybackStartAt = 0;
            let lastProgressVideoTime = -1;
            let mediaRecoveryCount = 0;
            let lastRecoveryTime = 0;
            let fragParseSkipTimestamps = [];
            let networkRecoveryCount = 0;
            let hlsFailoverTriggered = false;

            const hasAltCdnBackup = () => Boolean(findNextAltCdnCandidate(true, true));

            const clearAllHlsTimers = () => {
                if (mediaState.startupWatchdogTimer) { clearTimeout(mediaState.startupWatchdogTimer); mediaState.startupWatchdogTimer = null; }
                if (mediaState.asiaProxyFastFailTimer) { clearTimeout(mediaState.asiaProxyFastFailTimer); mediaState.asiaProxyFastFailTimer = null; }
                if (mediaState.frag0ProgressTimer) { clearTimeout(mediaState.frag0ProgressTimer); mediaState.frag0ProgressTimer = null; }
                if (mediaState.waitingStallTimer) { clearTimeout(mediaState.waitingStallTimer); mediaState.waitingStallTimer = null; }
                if (mediaState.seekWatchdogTimer) { clearTimeout(mediaState.seekWatchdogTimer); mediaState.seekWatchdogTimer = null; }
                if (hls && hls._aphimPrefetcher && typeof hls._aphimPrefetcher.destroy === 'function') {
                    try { hls._aphimPrefetcher.destroy(); } catch (_) {}
                }
            };
            window._aphimCleanupHlsMonitors = clearAllHlsTimers;

            // 🛡️ 1-shot fast fallback Desktop/Android HLS.js: nếu proxy hls.aphim.store treo/lỗi -> tự động về link KKPhim gốc ngay!
            const tryAsiaProxyDirectFallback = (errReason = 'proxy-error', httpStatus = 0) => {
                if (
                    !hlsFailoverTriggered &&
                    window.hlsInstance === hls &&
                    activeAsiaProxy &&
                    videoUrl &&
                    videoUrl.startsWith(activeAsiaProxy) &&
                    episode &&
                    episode._asiaProxyOriginalM3u8 &&
                    !episode._asiaProxyFallbackUsed
                ) {
                    episode._asiaProxyFallbackUsed = true;
                    markAsiaProxyTemporarilyDegraded(`${errReason}:${httpStatus || 0}`);
                    console.warn(`⚠️ [HLS.js Asia Proxy Fallback] Proxy gặp lỗi/chậm (${errReason}, HTTP ${httpStatus || 0}) -> chuyển phát trực tiếp link gốc:`, episode._asiaProxyOriginalM3u8);
                    if (player && typeof player.currentTime === 'number' && player.currentTime > 1) {
                        window._aphimSeamlessResumeSec = player.currentTime;
                        doSaveProgress();
                    }
                    hlsFailoverTriggered = true;
                    clearAllHlsTimers();
                    window._activeHlsStreamUrl = null;
                    window.hls = null;
                    window.hlsInstance = null;
                    try { hls.destroy(); } catch (_) {}
                    episode.link_m3u8 = episode._asiaProxyOriginalM3u8;
                    _isInitializingPlayer = false;
                    initializePlayer(episode);
                    return true;
                }
                return false;
            };

            const destroyHlsAndFailover = (errMeta = {}) => {
                if (hlsFailoverTriggered) return;
                hlsFailoverTriggered = true;
                clearAllHlsTimers();
                if (window.hlsInstance && window.hlsInstance !== hls) {
                    try { hls.destroy(); } catch (e) {}
                    return;
                }
                if (player && typeof player.currentTime === 'number' && player.currentTime > 1) {
                    window._aphimSeamlessResumeSec = player.currentTime;
                    doSaveProgress();
                }
                _isInitializingPlayer = false;
                window._activeHlsStreamUrl = null;
                window.hls = null;
                window.hlsInstance = null;
                try { hls.destroy(); } catch (e) {}
                handleStreamError(errMeta);
            };

            const failoverToAlternateCdn = (toastMsg, reason) => {
                if (hlsFailoverTriggered) return;
                if (window.hlsInstance !== hls) return;
                const altCand = findNextAltCdnCandidate(true, true);
                if (!altCand) return;
                destroyHlsAndFailover({
                    reason: reason || 'throttled-cdn',
                    toastMessage: toastMsg || 'Đường truyền chậm, tự động chuyển máy chủ mượt hơn...',
                    preferDistinctCdn: true,
                    skipProxyFallback: true
                });
            };

            // ⚡ Fast-Failover riêng cho Asia Proxy (4.5s): tránh treo TCP 12-18s khi tuyến SG nghẽn, vẫn giữ đủ biên cho cold TLS ~3.9s
            const isActiveAsiaProxyStream = Boolean(activeAsiaProxy && videoUrl && videoUrl.startsWith(activeAsiaProxy) && episode && episode._asiaProxyOriginalM3u8 && !episode._asiaProxyFallbackUsed);
            if (isActiveAsiaProxyStream) {
                mediaState.asiaProxyFastFailTimer = setTimeout(() => {
                    mediaState.asiaProxyFastFailTimer = null;
                    if (hlsFailoverTriggered || window.hlsInstance !== hls) return;
                    const alreadyLoaded = Boolean(
                        hasManifestParsed ||
                        hasBufferedInitialMedia ||
                        hasRenderedFirstFrame ||
                        hls._aphimManifestParsed ||
                        (hls.levels && hls.levels.length > 0) ||
                        (player && (player.readyState >= 1 || (player.buffered && player.buffered.length > 0)))
                    );
                    if (alreadyLoaded) return;
                    tryAsiaProxyDirectFallback('asia-proxy-4.5s-timeout', 0);
                }, 4500);
            }

            // ⏱️ Fast-Fail Startup Watchdog (6s cho auto-load thường; 12s khi người dùng chủ động chọn máy chủ hoặc luồng đi qua proxy/VSMov/ViCDN lạnh)
            const isProxyHlsUrl = Boolean(videoUrl && (videoUrl.includes('/api/proxy/m3u8') || videoUrl.includes('/api/bilingual/stream')));
            const isRelaxedStartupWatchdog = Boolean(
                (typeof _userPickedServer !== 'undefined' && _userPickedServer) ||
                isProxyHlsUrl ||
                isVsmovPngHls
            );
            const startupWatchdogMs = isRelaxedStartupWatchdog ? 12000 : 6000;
            const frag0WatchdogMs = isRelaxedStartupWatchdog ? 8000 : 3500;
            const frag0MinKbPerSec = isRelaxedStartupWatchdog ? 40 : 80;

            mediaState.startupWatchdogTimer = setTimeout(() => {
                mediaState.startupWatchdogTimer = null;
                if (hlsFailoverTriggered || window.hlsInstance !== hls) return;
                if (hasRenderedFirstFrame || hasBufferedInitialMedia || (player && player.readyState >= 3)) return;
                if (tryAsiaProxyDirectFallback('startup-watchdog-timeout', 0)) return;
                if (hasAltCdnBackup()) {
                    console.warn(`⏱️ [Startup Watchdog] Quá ${startupWatchdogMs / 1000}s chưa lên khung hình đầu tiên -> Chuyển ngay sang CDN dự phòng khác!`);
                    failoverToAlternateCdn('Máy chủ phản hồi chậm, đang chuyển nguồn nhanh hơn...', `startup-${startupWatchdogMs}ms-timeout`);
                }
            }, startupWatchdogMs);

            // ⚡ [Fast-Start Mobile]: Ngay khi phân đoạn đầu tiên tải xong, ép gọi play() tức thì
            hls.once(Hls.Events.FRAG_LOADED, () => {
                if (player && player.paused && !window._isTvcActive) {
                    player.play().catch(() => {});
                }
            });

            hls._aphimFragInFlight = false;
            let _lastStallRecover = 0;
            player._aphimRecoverStalledLoad = (explicitTargetSec) => {
                const isExplicitSeek = typeof explicitTargetSec === 'number' && Number.isFinite(explicitTargetSec) && explicitTargetSec >= 0;
                if (!isExplicitSeek && hls._aphimFragInFlight) return;
                const now = Date.now();
                if (!isExplicitSeek && now - _lastStallRecover < 3500) return;
                _lastStallRecover = now;
                const targetPos = isExplicitSeek
                    ? explicitTargetSec
                    : ((player && typeof player.currentTime === 'number' && Number.isFinite(player.currentTime)) ? player.currentTime : -1);
                try {
                    if (isExplicitSeek) {
                        hls.stopLoad();
                    }
                    hls.startLoad(targetPos);
                } catch (e) {}
            };

            hls.on(Hls.Events.FRAG_LOADING, (_ev, data) => {
                hls._aphimFragInFlight = true;
                fragInFlightStartedAt = performance.now();
                fragInFlightSn = (data && data.frag) ? data.frag.sn : null;
                earlyHlsProgressState.loadedBytes = 0;
                earlyHlsProgressState.lastProgressAt = fragInFlightStartedAt;

                if (mediaState.frag0ProgressTimer) { clearTimeout(mediaState.frag0ProgressTimer); mediaState.frag0ProgressTimer = null; }
                if (!hasRenderedFirstFrame && !hasBufferedInitialMedia) {
                    const watchedSn = fragInFlightSn;
                    mediaState.frag0ProgressTimer = setTimeout(() => {
                        mediaState.frag0ProgressTimer = null;
                        if (hlsFailoverTriggered || window.hlsInstance !== hls) return;
                        if (hasRenderedFirstFrame || hasBufferedInitialMedia) return;
                        if (!hls._aphimFragInFlight || fragInFlightSn !== watchedSn) return;
                        const elapsedSec = Math.max(0.1, (performance.now() - fragInFlightStartedAt) / 1000);
                        const kbPerSec = (earlyHlsProgressState.loadedBytes / 1024) / elapsedSec;
                        // Nếu đã kéo được >256KB từ luồng proxy lạnh thì dữ liệu đang chảy đều -> không cắt ngang oan!
                        if (isRelaxedStartupWatchdog && earlyHlsProgressState.loadedBytes >= 256 * 1024) return;
                        if (kbPerSec < frag0MinKbPerSec && hasAltCdnBackup()) {
                            console.warn(`🐢 [Segment 0 Fast-Fail] Đã ${frag0WatchdogMs / 1000}s nhưng tốc độ chỉ ${Math.round(kbPerSec)} KB/s (< ${frag0MinKbPerSec} KB/s) -> Chuyển CDN dự phòng ngay!`);
                            failoverToAlternateCdn('Máy chủ đang chậm, chuyển sang nguồn tốc độ cao...', 'seg0-slow-watchdog');
                        }
                    }, frag0WatchdogMs);
                }
            });

            if (Hls.Events.FRAG_LOAD_PROGRESS) {
                hls.on(Hls.Events.FRAG_LOAD_PROGRESS, (_ev, data) => {
                    const loaded = (data && data.stats && data.stats.loaded) || 0;
                    if (loaded > earlyHlsProgressState.loadedBytes) {
                        earlyHlsProgressState.loadedBytes = loaded;
                        earlyHlsProgressState.lastProgressAt = performance.now();
                    }
                });
            }

            hls.on(Hls.Events.FRAG_LOADED, (_ev, data) => {
                hls._aphimFragInFlight = false;
                if (mediaState.frag0ProgressTimer) { clearTimeout(mediaState.frag0ProgressTimer); mediaState.frag0ProgressTimer = null; }

                const stats = data && data.stats;
                const loadedBytes = (stats && (stats.loaded || stats.total)) || earlyHlsProgressState.loadedBytes || 0;
                const loading = stats && stats.loading;
                const elapsedMs = (loading && loading.end > loading.start)
                    ? (loading.end - loading.start)
                    : (fragInFlightStartedAt ? Math.max(1, performance.now() - fragInFlightStartedAt) : 0);

                if (loadedBytes > 8192 && elapsedMs > 50) {
                    const kbPerSec = (loadedBytes / 1024) / (elapsedMs / 1000);
                    window._aphimLastThroughputKBps = Math.round(kbPerSec);
                    if (kbPerSec < 120) {
                        consecutiveSlowFrags++;
                    } else {
                        consecutiveSlowFrags = 0;
                    }
                    if (consecutiveSlowFrags >= 2 && hasAltCdnBackup()) {
                        console.warn(`🐢 [CDN Throughput] 2 phân đoạn liên tiếp < 120 KB/s (${Math.round(kbPerSec)} KB/s) -> Tự động đổi CDN mượt hơn!`);
                        failoverToAlternateCdn('Đường truyền chậm, tự động chuyển máy chủ mượt hơn...', 'throughput-slow-120kbps');
                        return;
                    }
                } else if (loadedBytes > 8192 && elapsedMs > 0) {
                    consecutiveSlowFrags = 0;
                }
            });

            hls.on(Hls.Events.FRAG_BUFFERED, () => {
                if (!hasBufferedInitialMedia && player && player.buffered && player.buffered.length > 0) {
                    try {
                        const bufStart = player.buffered.start(0);
                        const bufEnd = player.buffered.end(player.buffered.length - 1);
                        if (bufEnd - bufStart >= 1.5) {
                            hasBufferedInitialMedia = true;
                            if (mediaState.startupWatchdogTimer) {
                                clearTimeout(mediaState.startupWatchdogTimer);
                                mediaState.startupWatchdogTimer = null;
                            }
                            if (mediaState.asiaProxyFastFailTimer) {
                                clearTimeout(mediaState.asiaProxyFastFailTimer);
                                mediaState.asiaProxyFastFailTimer = null;
                            }
                        }
                    } catch (_) {}
                }
                if (healthyPlaybackStartAt > 0 && (Date.now() - healthyPlaybackStartAt >= 15000)) {
                    networkRecoveryCount = 0;
                    mediaRecoveryCount = 0;
                }
            });

            mediaState.hlsTelemetryHooks = {
                onFirstFrame: () => {
                    hasRenderedFirstFrame = true;
                    window._aphimFirstFrameRendered = true;
                    if (mediaState.startupWatchdogTimer) { clearTimeout(mediaState.startupWatchdogTimer); mediaState.startupWatchdogTimer = null; }
                    if (mediaState.frag0ProgressTimer) { clearTimeout(mediaState.frag0ProgressTimer); mediaState.frag0ProgressTimer = null; }
                    if (!healthyPlaybackStartAt) healthyPlaybackStartAt = Date.now();
                },
                onHealthyTimeProgress: (curTime) => {
                    if (lastProgressVideoTime >= 0 && curTime > lastProgressVideoTime + 0.1) {
                        if (!healthyPlaybackStartAt) healthyPlaybackStartAt = Date.now();
                        if (networkRecoveryCount > 0 && (Date.now() - healthyPlaybackStartAt >= 15000)) {
                            networkRecoveryCount = 0;
                        }
                    }
                    lastProgressVideoTime = curTime;
                },
                onRebufferStallOver2_2s: () => {
                    healthyPlaybackStartAt = 0;
                    const now = Date.now();
                    stallWindowTimestamps = stallWindowTimestamps.filter(ts => now - ts <= 30000);
                    stallWindowTimestamps.push(now);
                    if (stallWindowTimestamps.length >= 2 && hasAltCdnBackup()) {
                        console.warn(`🔄 [Rebuffer Monitor] ${stallWindowTimestamps.length} lần đứng hình (>2.2s) trong 30s -> Chuyển sang CDN dự phòng khác họ!`);
                        failoverToAlternateCdn('Đang tối ưu đường truyền, chuyển máy chủ mượt hơn...', 'rebuffer-ratio-2-stalls');
                        return true;
                    }
                    return false;
                }
            };

            _isInitializingPlayer = false;

            let initialPlayTriggered = false;
            const triggerInitialHlsPlay = (label) => {
                if (window._isTvcActive || !player || !player.paused || hasRenderedFirstFrame) return;
                if (initialPlayTriggered && label !== 'hls-canplay') return;
                initialPlayTriggered = true;
                if (!window._aphimUserMuted && (player.muted || player.volume === 0)) {
                    player.muted = false;
                    player.volume = getRestoredVolume();
                    updateVolumeIcon(player.volume, false);
                    updateUnmuteBanner();
                }
                safePlayVideoElement(player, {
                    label,
                    onAutoplayMuted: () => {
                        if (typeof updateVolumeIcon === 'function') updateVolumeIcon(0, true);
                        if (typeof updateUnmuteBanner === 'function') updateUnmuteBanner();
                        armAutoUnmuteListeners();
                    }
                });
            };

            // ⚡ Safety net: nếu play() đầu bị hủy bởi AbortError khi attachMedia hoặc manifest về sớm -> canplay ép chạy ngay tức thì
            player.addEventListener('canplay', () => {
                if (!hasRenderedFirstFrame && player.paused && !window._isTvcActive) {
                    triggerInitialHlsPlay('hls-canplay');
                }
            }, { once: true, signal: swapSig });

            const handleManifestParsed = (data) => {
                if (hasManifestParsed) return;
                hasManifestParsed = true;
                if (mediaState.asiaProxyFastFailTimer) {
                    clearTimeout(mediaState.asiaProxyFastFailTimer);
                    mediaState.asiaProxyFastFailTimer = null;
                }
                if (isActiveAsiaProxyStream) {
                    window._aphimAsiaProxyCooldownUntil = 0;
                }
                console.log('🚀 [HLS] Manifest parsed, sẵn sàng phát');

                const allLevels = (data && data.levels && data.levels.length > 0) ? data.levels : (hls.levels || []);
                if (allLevels && allLevels.length > 0) {
                    let savedQualityIdx = -1;
                    let savedQualityHeight = 0;
                    try {
                        const saved = localStorage.getItem('aphim_preferred_quality');
                        if (saved !== null && saved !== undefined && saved !== '-1') {
                            savedQualityIdx = parseInt(saved, 10);
                        }
                        const savedH = parseInt(localStorage.getItem('aphim_preferred_quality_height') || '0', 10);
                        if (savedH > 0) savedQualityHeight = savedH;
                    } catch(e) {}

                    if (savedQualityHeight > 0) {
                        const byHeight = allLevels.findIndex(lvl => (lvl.height || 0) === savedQualityHeight);
                        if (byHeight !== -1) savedQualityIdx = byHeight;
                    }

                    if (savedQualityIdx >= 0 && savedQualityIdx < allLevels.length) {
                        hls.currentLevel = savedQualityIdx;
                    } else {
                        hls.currentLevel = -1;
                        hls.nextLevel = -1;

                        let fastStartIdx = -1;
                        for (let i = 0; i < allLevels.length; i++) {
                            const h = allLevels[i].height || 0;
                            if (h >= 480 && h <= 720) {
                                fastStartIdx = i;
                                break;
                            }
                        }
                        if (fastStartIdx === -1 && allLevels.length > 0) {
                            fastStartIdx = 0;
                        }
                        hls.startLevel = fastStartIdx;

                        hls.once(Hls.Events.FRAG_BUFFERED, () => {
                            if (savedQualityIdx === -1) {
                                hls.nextLevel = -1;
                            }
                        });
                    }
                }
                if (typeof refreshSettingsQuality === 'function') {
                    refreshSettingsQuality();
                }

                setTimeout(() => {
                    try {
                        if (player && player.textTracks && !player.webkitDisplayingFullscreen) {
                            for (let i = 0; i < player.textTracks.length; i++) player.textTracks[i].mode = 'disabled';
                        }
                    } catch(e) {}
                }, 300);
                if (player && player.textTracks && !player._trackAddedListener) {
                    player._trackAddedListener = () => {
                        if (!player.webkitDisplayingFullscreen) {
                            for (let i = 0; i < player.textTracks.length; i++) {
                                try { player.textTracks[i].mode = 'disabled'; } catch (_) {}
                            }
                        }
                    };
                    player.textTracks.addEventListener('addtrack', player._trackAddedListener);
                }

                if (window._isTvcActive) {
                    player.muted = true;
                    player.volume = 0;
                    return;
                }

                triggerInitialHlsPlay('hls');
            };

            hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => handleManifestParsed(data));
            if (hls._aphimManifestParsed || (hls.levels && hls.levels.length > 0)) {
                handleManifestParsed(hls._aphimManifestData || { levels: hls.levels || [] });
            }

            hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, (event, data) => {
                const tracks = data.subtitleTracks || hls.subtitleTracks || [];
                if (tracks && tracks.length > 0) {
                    const vietIdx = tracks.findIndex(t => (
                        t.lang === 'vi' ||
                        t.lang === 'vie' ||
                        (t.name && t.name.toLowerCase().includes('viet'))
                    ));
                    if (vietIdx !== -1) {
                        const overlayEl = document.getElementById('aphim-dual-subtitles-overlay');
                        const hasCustomOverlay = Boolean(
                            window._aphimCustomSubOverlayActive ||
                            (episode && Array.isArray(episode.subtitles) && episode.subtitles.length > 0) ||
                            (overlayEl && overlayEl.style.display !== 'none')
                        );
                        if (!hasCustomOverlay) {
                            hls.subtitleTrack = vietIdx;
                            hls.subtitleDisplay = true;
                        } else {
                            hls.subtitleTrack = -1;
                            hls.subtitleDisplay = false;
                            if (player && player.textTracks && !player.webkitDisplayingFullscreen) {
                                for (let i = 0; i < player.textTracks.length; i++) {
                                    try { player.textTracks[i].mode = 'disabled'; } catch (_) {}
                                }
                            }
                        }
                    }
                }
            });

            hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => {
                if (typeof refreshSettingsAudio === 'function') {
                    refreshSettingsAudio();
                }
            });

            hls.on(Hls.Events.FRAG_PARSED, () => {
                mediaRecoveryCount = 0;
            });

            hls.on(Hls.Events.ERROR, (event, data) => {
                if (data.fatal || data.details === 'fragLoadError' || data.details === 'fragLoadTimeOut' ||
                    data.details === (Hls.ErrorDetails && Hls.ErrorDetails.FRAG_LOAD_ERROR) ||
                    data.details === (Hls.ErrorDetails && Hls.ErrorDetails.FRAG_LOAD_TIMEOUT)) {
                    hls._aphimFragInFlight = false;
                    if (mediaState.frag0ProgressTimer) { clearTimeout(mediaState.frag0ProgressTimer); mediaState.frag0ProgressTimer = null; }
                }
                if (data.fatal) {
                    healthyPlaybackStartAt = 0;
                    const httpCode = Number(data && data.response && data.response.code ? data.response.code : 0);
                    const isFragParseErr = (data.details === 'fragParsingError' || data.details === (Hls.ErrorDetails && Hls.ErrorDetails.FRAG_PARSING_ERROR));
                    if (!isFragParseErr) {
                        console.error('❌ HLS Fatal Error:', data.type, data.details, httpCode ? `(HTTP ${httpCode})` : '');
                    }

                    switch (data.type) {
                        case Hls.ErrorTypes.NETWORK_ERROR: {
                            const errDetails = data.details;
                            const isManifestFatal =
                                errDetails === (Hls.ErrorDetails && Hls.ErrorDetails.MANIFEST_LOAD_ERROR) ||
                                errDetails === (Hls.ErrorDetails && Hls.ErrorDetails.MANIFEST_LOAD_TIMEOUT) ||
                                errDetails === (Hls.ErrorDetails && Hls.ErrorDetails.MANIFEST_PARSING_ERROR) ||
                                errDetails === 'manifestLoadError' ||
                                errDetails === 'manifestLoadTimeOut' ||
                                errDetails === 'manifestParsingError';

                            const isDeterministicHttp = (httpCode === 403 || httpCode === 404 || httpCode === 410);
                            if (isManifestFatal || isDeterministicHttp) {
                                if (tryAsiaProxyDirectFallback(errDetails, httpCode)) {
                                    break;
                                }
                                // 🔄 VSMov Signed-URL Recovery (v1.streamvsmov.com trả 403 khi thiếu token): lấy signedMasterUrl mới 1 lần trước khi failover!
                                const vsmovEmbed = (episode && typeof episode.link_embed === 'string') ? episode.link_embed.trim() : '';
                                if ((httpCode === 403 || isManifestFatal) && vsmovEmbed && VSMOV_VIDEO_EMBED_RE.test(vsmovEmbed) && !episode._vsmovSignedRetried) {
                                    episode._vsmovSignedRetried = true;
                                    const failedSwapToken = mediaState.swapToken;
                                    fetchVsmovSubtitleMetaLazy(vsmovEmbed).then((meta) => {
                                        if (mediaState.swapToken !== failedSwapToken || mediaState.episode !== episode) return;
                                        if (meta && meta.link_m3u8 && meta.link_m3u8 !== videoUrl) {
                                            episode.link_m3u8 = meta.link_m3u8;
                                            if (Array.isArray(meta.subtitles) && meta.subtitles.length > 0 && (!episode.subtitles || episode.subtitles.length === 0) && !episode.episode_id) {
                                                episode.subtitles = meta.subtitles;
                                            }
                                            console.log('🔑 [VSMov Signed-URL Recovery] Đã nạp signed master.m3u8 mới -> reload luồng mượt mà!');
                                            hlsFailoverTriggered = true;
                                            clearAllHlsTimers();
                                            window._activeHlsStreamUrl = null;
                                            window.hls = null;
                                            window.hlsInstance = null;
                                            try { hls.destroy(); } catch (_) {}
                                            _isInitializingPlayer = false;
                                            initializePlayer(episode);
                                        } else {
                                            destroyHlsAndFailover({ httpCode, reason: errDetails });
                                        }
                                    }).catch(() => {
                                        if (mediaState.swapToken === failedSwapToken) {
                                            destroyHlsAndFailover({ httpCode, reason: errDetails });
                                        }
                                    });
                                    break;
                                }
                                console.warn(`❌ [HLS] Fatal network error (${errDetails}, HTTP ${httpCode || 0}) -> Hủy HLS & failover ngay`);
                                destroyHlsAndFailover({ httpCode, reason: errDetails });
                                break;
                            }

                            const maxNetworkRecovery = (hasAltCdnBackup() && !hasRenderedFirstFrame) ? 0 : 1;
                            networkRecoveryCount++;

                            if (networkRecoveryCount <= maxNetworkRecovery) {
                                console.warn(`🔄 [HLS Recovery] NETWORK_ERROR attempt #${networkRecoveryCount}/${maxNetworkRecovery} (${errDetails})...`);
                                if (hls.currentLevel !== -1) {
                                    hls.currentLevel = -1;
                                }
                                try { hls.startLoad(); } catch (e) {}
                            } else if (!tryAsiaProxyDirectFallback(errDetails, httpCode)) {
                                console.error(`❌ [HLS] NETWORK_ERROR (${errDetails}) vượt giới hạn #${networkRecoveryCount}/${maxNetworkRecovery} -> Chuyển CDN dự phòng ngay`);
                                destroyHlsAndFailover({ httpCode, reason: errDetails });
                            }
                            break;
                        }
                        case Hls.ErrorTypes.MEDIA_ERROR: {
                            const now = Date.now();
                            if (now - lastRecoveryTime > 15000) {
                                mediaRecoveryCount = 0;
                            }
                            lastRecoveryTime = now;
                            mediaRecoveryCount++;

                            const wasPlayingBeforeRecover = Boolean(player && !player.paused);
                            const schedulePostRecoverResume = (targetSec) => {
                                const recoverSwapToken = mediaState.swapToken;
                                const resumeNow = () => {
                                    if (mediaState.swapToken !== recoverSwapToken || window.hlsInstance !== hls || !player) return;
                                    if (typeof targetSec === 'number' && Number.isFinite(targetSec) && targetSec > 0) {
                                        if (Math.abs((player.currentTime || 0) - targetSec) > 1.2) {
                                            try { player.currentTime = targetSec; } catch (_) {}
                                        }
                                    }
                                    if (wasPlayingBeforeRecover && !window._isTvcActive && player.paused) {
                                        safePlayVideoElement(player, {
                                            label: 'media-recover',
                                            onAutoplayMuted: () => {
                                                if (typeof updateVolumeIcon === 'function') updateVolumeIcon(0, true);
                                                if (typeof updateUnmuteBanner === 'function') updateUnmuteBanner();
                                                armAutoUnmuteListeners();
                                            }
                                        });
                                    }
                                };
                                hls.once(Hls.Events.MEDIA_ATTACHED, () => {
                                    if (mediaState.swapToken !== recoverSwapToken || window.hlsInstance !== hls) return;
                                    if (typeof targetSec === 'number' && Number.isFinite(targetSec) && targetSec > 0) {
                                        try { hls.startLoad(targetSec); } catch (_) {}
                                    }
                                    resumeNow();
                                });
                                player.addEventListener('canplay', resumeNow, { once: true, signal: swapSig });
                                setTimeout(resumeNow, 650);
                            };

                            if (isFragParseErr) {
                                fragParseSkipTimestamps = fragParseSkipTimestamps.filter(ts => now - ts <= 15000);
                                fragParseSkipTimestamps.push(now);
                                if (fragParseSkipTimestamps.length <= 3) {
                                    const curT = (player && typeof player.currentTime === 'number' && Number.isFinite(player.currentTime)) ? player.currentTime : 0;
                                    const fragEnd = (data.frag && Number.isFinite(data.frag.start))
                                        ? (data.frag.start + (Number.isFinite(data.frag.duration) && data.frag.duration > 0 ? data.frag.duration : 2.5))
                                        : (curT + 2.5);
                                    let skipTo = Math.max(fragEnd + 0.25, curT + 3.0);
                                    if (player && Number.isFinite(player.duration) && player.duration > 2) {
                                        skipTo = Math.min(skipTo, Math.max(0, player.duration - 0.5));
                                    }
                                    console.warn(`⏭️ [HLS fragParsingError #${fragParseSkipTimestamps.length}/3] Nhảy vượt mảnh lỗi -> ${skipTo.toFixed(2)}s & tự tiếp tục phát`);
                                    if (player && typeof player.currentTime === 'number') {
                                        try { player.currentTime = skipTo; } catch (_) {}
                                    }
                                    schedulePostRecoverResume(skipTo);
                                    hls.recoverMediaError();
                                } else {
                                    destroyHlsAndFailover({ reason: 'fragParsingError' });
                                }
                                break;
                            }

                            if (mediaRecoveryCount === 1) {
                                schedulePostRecoverResume(player ? player.currentTime : 0);
                                hls.recoverMediaError();
                            } else if (mediaRecoveryCount === 2) {
                                try { hls.swapAudioCodec(); } catch (e) {}
                                schedulePostRecoverResume(player ? player.currentTime : 0);
                                hls.recoverMediaError();
                            } else if (mediaRecoveryCount === 3) {
                                if (hls.currentLevel > 0) {
                                    hls.currentLevel = hls.currentLevel - 1;
                                    schedulePostRecoverResume(player ? player.currentTime : 0);
                                    hls.recoverMediaError();
                                } else if (player && typeof player.currentTime === 'number') {
                                    const skipTo = player.currentTime + 2.5;
                                    try { player.currentTime = skipTo; } catch (_) {}
                                    schedulePostRecoverResume(skipTo);
                                    hls.recoverMediaError();
                                } else {
                                    destroyHlsAndFailover({ reason: data.details });
                                }
                            } else {
                                destroyHlsAndFailover({ reason: data.details });
                            }
                            break;
                        }
                        default:
                            destroyHlsAndFailover({ httpCode, reason: data.details });
                            break;
                    }
                } else if (
                    data.details === 'fragLoadError' ||
                    data.details === (Hls.ErrorDetails && Hls.ErrorDetails.FRAG_LOAD_ERROR) ||
                    data.details === 'bufferStalledError' ||
                    data.details === (Hls.ErrorDetails && Hls.ErrorDetails.BUFFER_STALLED_ERROR) ||
                    data.details === 'bufferSeekOverHole' ||
                    data.details === (Hls.ErrorDetails && Hls.ErrorDetails.BUFFER_SEEK_OVER_HOLE) ||
                    data.details === 'bufferNudgeOnStall' ||
                    data.details === (Hls.ErrorDetails && Hls.ErrorDetails.BUFFER_NUDGE_ON_STALL)
                ) {
                    if (typeof player._aphimRecoverStalledLoad === 'function') player._aphimRecoverStalledLoad();
                }
            });
        } else if (player.canPlayType('application/vnd.apple.mpegurl')) {
            window._activeHlsStreamUrl = null;
            if (window.hlsInstance) {
                try { window.hlsInstance.destroy(); } catch (e) { }
                window.hlsInstance = null;
                window.hls = null;
            }

            let nativeVideoUrl = videoUrl;
            if (videoUrl.includes('/api/proxy/m3u8')) {
                if (!videoUrl.includes('native=1')) nativeVideoUrl = `${videoUrl}&native=1`;
            }
            // 🛡️ Dự phòng tự động 1 lần cho iOS Native HLS nếu proxy Singapore gặp lỗi mạng hoặc quá 5s chưa mở luồng -> quay ngay về link KKPhim gốc!
            let iosAsiaFallbackUsed = false;
            if (activeAsiaProxy && nativeVideoUrl.startsWith(activeAsiaProxy) && episode && episode._asiaProxyOriginalM3u8) {
                const triggerIosAsiaFallback = (fbReason) => {
                    if (iosAsiaFallbackUsed || swapSig.aborted) return;
                    iosAsiaFallbackUsed = true;
                    if (mediaState.asiaProxyFastFailTimer) { clearTimeout(mediaState.asiaProxyFastFailTimer); mediaState.asiaProxyFastFailTimer = null; }
                    markAsiaProxyTemporarilyDegraded(fbReason || 'ios-native-error');
                    const preserveSec = (player && typeof player.currentTime === 'number' && player.currentTime > 1) ? player.currentTime : resumeStartPosition;
                    console.warn(`⚠️ [iOS Native HLS] Proxy ${fbReason || 'lỗi'} -> tự fallback về luồng KKPhim gốc tại`, Math.round(preserveSec || 0) + 's');
                    player.src = episode._asiaProxyOriginalM3u8;
                    try { player.load(); } catch (_) {}
                    if (preserveSec > 1) {
                        player.addEventListener('loadedmetadata', () => {
                            try { player.currentTime = preserveSec; } catch (_) {}
                        }, { once: true, signal: swapSig });
                    }
                    player.play().catch(() => {});
                };
                const clearIosAsiaTimer = () => {
                    if (mediaState.asiaProxyFastFailTimer) { clearTimeout(mediaState.asiaProxyFastFailTimer); mediaState.asiaProxyFastFailTimer = null; }
                };
                player.addEventListener('loadedmetadata', clearIosAsiaTimer, { once: true, signal: swapSig });
                player.addEventListener('canplay', clearIosAsiaTimer, { once: true, signal: swapSig });
                player.addEventListener('playing', clearIosAsiaTimer, { once: true, signal: swapSig });
                player.addEventListener('error', () => triggerIosAsiaFallback('error'), { once: true, signal: swapSig });
                mediaState.asiaProxyFastFailTimer = setTimeout(() => {
                    mediaState.asiaProxyFastFailTimer = null;
                    if (!swapSig.aborted && player && player.readyState < 1) {
                        triggerIosAsiaFallback('5s-timeout');
                    }
                }, 5000);
            }
            player.src = nativeVideoUrl;
            _isInitializingPlayer = false;

            const disableSafariNativeTracks = () => {
                try {
                    for (let i = 0; i < player.textTracks.length; i++) {
                        player.textTracks[i].mode = 'disabled';
                    }
                } catch(e) {}
            };
            player.addEventListener('loadedmetadata', disableSafariNativeTracks, { signal: swapSig });
            if (player.textTracks && player.textTracks.addEventListener) {
                player.textTracks.addEventListener('addtrack', disableSafariNativeTracks, { signal: swapSig });
            }
            disableSafariNativeTracks();

            try { player.load(); } catch(e) {}

            const attemptSafariPlayback = () => {
                safePlayVideoElement(player, {
                    label: 'safari-hls',
                    onAutoplayMuted: () => {
                        if (typeof updateVolumeIcon === 'function') updateVolumeIcon(0, true);
                        if (typeof updateUnmuteBanner === 'function') updateUnmuteBanner();
                        armAutoUnmuteListeners();
                    }
                });
            };

            if (window._isTvcActive) {
                player.muted = true;
                player.volume = 0;
            } else {
                attemptSafariPlayback();
            }

            player.addEventListener('loadedmetadata', () => {
                if (!mediaState.isTimeRestored && resumeStartPosition > 1) {
                    mediaState.isTimeRestored = true;
                    try { player.currentTime = resumeStartPosition; } catch(e) {}
                }
            }, { once: true, signal: swapSig });
        }

        player.addEventListener('loadstart', () => {
            _isInitializingPlayer = false;
        }, { once: true, signal: swapSig });
    }

    // Persistent Video State Synchronizations (attached ONCE on persistent <video> element)
    player.addEventListener('play', () => {
        setPlayIconState(true);
        pulseCenterIndicator(true);
        showControls();
        if (player.readyState < 3 && !window._isTvcActive) {
            setBufferingSpinner(true);
        }
        try {
            if (currentMovie && currentMovie.slug) {
                sessionStorage.setItem('aphim_active_playing_' + currentMovie.slug, 'true');
                sessionStorage.setItem('aphim_tvc_seen_' + currentMovie.slug, Date.now().toString());
            }
        } catch (e) {}
    });

    player.addEventListener('pause', () => {
        setPlayIconState(false);
        pulseCenterIndicator(false);
        setBufferingSpinner(false);
        showControls();
        doSaveProgress();
    });

    player.addEventListener('loadedmetadata', () => {
        if (player.duration) {
            const hasHours = (player.duration >= 3600);
            const durStr = formatPlayerTime(player.duration, hasHours);
            const curStr = formatPlayerTime(player.currentTime || 0, hasHours);
            if (timeDuration && durStr !== mediaState.lastDurStr) {
                mediaState.lastDurStr = durStr;
                timeDuration.textContent = durStr;
            }
            if (timeCurrent && curStr !== mediaState.lastCurStr) {
                mediaState.lastCurStr = curStr;
                timeCurrent.textContent = curStr;
            }
        }
    });

    player.addEventListener('loadeddata', () => {
        fadeOutBackdropOverlays();
    });

    player.addEventListener('durationchange', () => {
        if (player.duration) {
            const hasHours = (player.duration >= 3600);
            const durStr = formatPlayerTime(player.duration, hasHours);
            if (timeDuration && durStr !== mediaState.lastDurStr) {
                mediaState.lastDurStr = durStr;
                timeDuration.textContent = durStr;
            }
        }
    });

    player.addEventListener('canplay', () => {
        setBufferingSpinner(false);
        fadeOutBackdropOverlays();
    });

    player.addEventListener('canplaythrough', () => {
        setBufferingSpinner(false);
        fadeOutBackdropOverlays();
    });

    player.addEventListener('timeupdate', () => {
        const cur = player.currentTime || 0;
        const isAdvancing = cur > 0 && cur !== mediaState.lastSpinnerTimeUpdateCur;
        mediaState.lastSpinnerTimeUpdateCur = cur;
        if (!player.paused && !window._isTvcActive && (isAdvancing || (player.readyState >= 3 && !player.seeking))) {
            setBufferingSpinner(false);
            fadeOutBackdropOverlays();
        }
        if (!player.paused && !window._isTvcActive && cur > 0) {
            if (!window._aphimFirstFrameRendered) {
                window._aphimFirstFrameRendered = true;
                if (mediaState.hlsTelemetryHooks) mediaState.hlsTelemetryHooks.onFirstFrame();
            }
            if (mediaState.hlsTelemetryHooks) {
                mediaState.hlsTelemetryHooks.onHealthyTimeProgress(cur);
            }
        }

        if (!player.duration || isDraggingTimeline) return;
        const dur = player.duration;
        const ratio = Math.max(0, Math.min(1, cur / dur));
        const hasHours = (dur >= 3600);

        // Only write DOM text when formatted string actually changes (0 wasted mutations)
        const curStr = formatPlayerTime(cur, hasHours);
        if (timeCurrent && curStr !== mediaState.lastCurStr) {
            mediaState.lastCurStr = curStr;
            timeCurrent.textContent = curStr;
        }
        const durStr = formatPlayerTime(dur, hasHours);
        if (timeDuration && durStr !== mediaState.lastDurStr) {
            mediaState.lastDurStr = durStr;
            timeDuration.textContent = durStr;
        }

        // Compute active buffered range containing currentTime (accurate even after seeking backward!)
        let bufRatio = null;
        if (player.buffered && player.buffered.length > 0 && bufferBar) {
            try {
                let matchedEnd = -1;
                for (let i = 0; i < player.buffered.length; i++) {
                    const start = player.buffered.start(i);
                    const end = player.buffered.end(i);
                    if (start <= cur + 0.6 && end >= cur) {
                        matchedEnd = end;
                        break;
                    }
                }
                if (matchedEnd < 0) matchedEnd = player.buffered.end(player.buffered.length - 1);
                bufRatio = Math.max(0, Math.min(1, matchedEnd / dur));
            } catch (e) { }
        }

        // Batch GPU timeline bar + scrubber dot + buffer bar into 1 rAF
        scheduleTimelineRender(ratio, bufRatio);

        // ⚡ Pre-warm tập kế tiếp (N+1) tại >= 85% thời lượng phát (1 lần duy nhất mỗi tập)
        if (!mediaState.nextEpPrewarmTriggered && dur > 30 && ratio >= 0.85 && mediaState.episode) {
            mediaState.nextEpPrewarmTriggered = true;
            prewarmNextEpisode(mediaState.episode);
        }

        // ⚡ Lưu tiến độ định kỳ mỗi 4 giây
        if (!player._lastSaveTime || Date.now() - player._lastSaveTime > 4000) {
            player._lastSaveTime = Date.now();
            doSaveProgress();
        }
    });

    player.addEventListener('seeking', () => {
        mediaState.lastUserSeekAt = Date.now();
        if (mediaState.waitingStallTimer) {
            clearTimeout(mediaState.waitingStallTimer);
            mediaState.waitingStallTimer = null;
        }
        if (mediaState.seekWatchdogTimer) {
            clearTimeout(mediaState.seekWatchdogTimer);
            mediaState.seekWatchdogTimer = null;
        }
        if (!window._isTvcActive && player.readyState < 3) {
            setBufferingSpinner(true);
        }
        // Nếu đang dùng hls.js và người dùng tua ra ngoài vùng đã đệm (đặc biệt tua lùi -10s / kéo thanh tiến trình):
        // hủy prefetch cũ phía trước & đặt watchdog 1.4s để chắc chắn hls.js tải đúng mốc player.currentTime mới (không kẹt / không trả về chỗ cũ)
        const activeHls = window.hlsInstance;
        if (activeHls && player && typeof player.currentTime === 'number' && Number.isFinite(player.currentTime)) {
            const seekTarget = player.currentTime;
            let inBuffered = false;
            try {
                for (let bi = 0; bi < player.buffered.length; bi++) {
                    if (seekTarget >= player.buffered.start(bi) - 0.1 && seekTarget <= player.buffered.end(bi) + 0.1) {
                        inBuffered = true;
                        break;
                    }
                }
            } catch (_) {}
            if (!inBuffered && activeHls._aphimPrefetcher && typeof activeHls._aphimPrefetcher.resetPool === 'function') {
                try { activeHls._aphimPrefetcher.resetPool('user-seek'); } catch (_) {}
            }
            if (!inBuffered) {
                mediaState.seekWatchdogTimer = setTimeout(() => {
                    mediaState.seekWatchdogTimer = null;
                    if (!player || window._isTvcActive || window.hlsInstance !== activeHls) return;
                    if ((player.seeking || player.readyState < 3) && !activeHls._aphimFragInFlight) {
                        if (typeof player._aphimRecoverStalledLoad === 'function') {
                            player._aphimRecoverStalledLoad(player.currentTime);
                        }
                    }
                }, 1400);
            }
        }
    });

    player.addEventListener('seeked', () => {
        if (mediaState.seekWatchdogTimer) {
            clearTimeout(mediaState.seekWatchdogTimer);
            mediaState.seekWatchdogTimer = null;
        }
        if (player.readyState >= 3) setBufferingSpinner(false);
        doSaveProgress();
    });

    player.addEventListener('waiting', () => {
        if (!window._isTvcActive && !player.paused && (player.readyState < 3 || player.seeking)) {
            setBufferingSpinner(true);
        }
        if (mediaState.waitingStallTimer) clearTimeout(mediaState.waitingStallTimer);
        mediaState.waitingStallTimer = setTimeout(() => {
            mediaState.waitingStallTimer = null;
            if (!player || player.paused || window._isTvcActive) return;
            const recentlySeeked = player.seeking || (Date.now() - mediaState.lastUserSeekAt < 10000);
            const fragDownloadingNow = Boolean(window.hlsInstance && window.hlsInstance._aphimFragInFlight);
            if (recentlySeeked) {
                // 🛡️ Khi đang trong thao tác tua của người dùng: TUYỆT ĐỐI không đếm lỗi CDN hay failover nhảy về mốc cũ!
                // Chỉ kích hoạt nạp đúng mốc player.currentTime hiện tại nếu không có phân đoạn nào đang tải.
                if (!fragDownloadingNow && typeof player._aphimRecoverStalledLoad === 'function') {
                    player._aphimRecoverStalledLoad(player.currentTime);
                }
                return;
            }
            if (mediaState.hlsTelemetryHooks && mediaState.hlsTelemetryHooks.onRebufferStallOver2_2s()) {
                return;
            }
            if (typeof player._aphimRecoverStalledLoad === 'function') player._aphimRecoverStalledLoad();
        }, 2200);
    });

    player.addEventListener('playing', () => {
        mediaState.lastUserSeekAt = 0;
        setBufferingSpinner(false);
        fadeOutBackdropOverlays();
        if (mediaState.waitingStallTimer) {
            clearTimeout(mediaState.waitingStallTimer);
            mediaState.waitingStallTimer = null;
        }
        if (mediaState.seekWatchdogTimer) {
            clearTimeout(mediaState.seekWatchdogTimer);
            mediaState.seekWatchdogTimer = null;
        }
        if (mediaState.hlsTelemetryHooks) {
            mediaState.hlsTelemetryHooks.onFirstFrame();
        } else {
            window._aphimFirstFrameRendered = true;
        }
    });

    player.addEventListener('stalled', () => {
        if (!window._isTvcActive && !player.paused && player.readyState < 3) {
            setBufferingSpinner(true);
        }
        if (!player.paused && !window._isTvcActive && typeof player._aphimRecoverStalledLoad === 'function') {
            player._aphimRecoverStalledLoad();
        }
    });

    player.addEventListener('ended', () => {
        setBufferingSpinner(false);
        doSaveProgress();
        if (typeof autoPlayNext === 'function') autoPlayNext();
    });

    // Mobile Gestures & Touch Controller (Chuẩn YouTube Mobile - Double-tap Seek 5s & 2X Speed Pill)
    let lastTapTime = 0;
    let lastTapSide = null; // 'left' | 'right' | 'center'
    let accumulatedSeekSec = 0;
    let seekAccumulateTimer = null;
    let singleTapTimer = null;
    let longPressTimer = null;
    let isLongPressActive = false;
    let touchStartX = 0;
    let touchStartY = 0;
    let touchMoved = false;
    let wasControlsVisibleOnTouchStart = false;
    let preSpeed = 1.0;

    // Helper: Hiển thị Pill 2X tinh tế trên đỉnh giữa player (chuẩn YouTube Mobile)
    function toggleSpeedPill(active) {
        let pill = document.getElementById('aphim-speed-pill');
        if (!pill && wrapper) {
            pill = document.createElement('div');
            pill.id = 'aphim-speed-pill';
            pill.innerHTML = `
                <span class="pill-icon">▶▶</span>
                <span>2X Tốc độ phát</span>
            `;
            wrapper.appendChild(pill);
        }
        if (!pill) return;
        if (active) {
            pill.classList.add('active');
        } else {
            pill.classList.remove('active');
        }
    }

    if (clickzone) {
        // Touchstart: Ghi nhận vị trí và trạng thái ban đầu của bộ công cụ
        clickzone.addEventListener('touchstart', (e) => {
            if (e.touches.length !== 1) return;
            const t = e.touches[0];
            touchStartX = t.clientX;
            touchStartY = t.clientY;
            touchMoved = false;

            // Ghi nhớ xem bộ công cụ ĐANG HIỆN hay ĐANG ẨN tại đúng khoảnh khắc ngón tay vừa chạm vào màn hình
            wasControlsVisibleOnTouchStart = controls && 
                !controls.classList.contains('aphim-controls-hidden') && 
                controls.style.opacity !== '0' && 
                controls.style.visibility !== 'hidden';

            // Kích hoạt tính năng nhấn giữ để tua nhanh 2x (YouTube style với Speed Pill siêu đẹp)
            isLongPressActive = false;
            if (longPressTimer) clearTimeout(longPressTimer);
            longPressTimer = setTimeout(() => {
                if (!touchMoved && player && !player.paused) {
                    isLongPressActive = true;
                    preSpeed = player.playbackRate || 1.0;
                    player.playbackRate = 2.0;
                    toggleSpeedPill(true);
                }
            }, 380);
        }, { passive: true });

        // Touchmove: Nếu người dùng vuốt ngón tay (cuộn trang web) -> huỷ tap và long-press
        clickzone.addEventListener('touchmove', (e) => {
            if (!e.touches.length) return;
            const t = e.touches[0];
            const dist = Math.hypot(t.clientX - touchStartX, t.clientY - touchStartY);
            if (dist > 12) {
                touchMoved = true;
                if (longPressTimer) {
                    clearTimeout(longPressTimer);
                    longPressTimer = null;
                }
            }
        }, { passive: true });

        const cancelLongPress = () => {
            if (longPressTimer) {
                clearTimeout(longPressTimer);
                longPressTimer = null;
            }
            if (isLongPressActive) {
                isLongPressActive = false;
                toggleSpeedPill(false);
                if (player) {
                    player.playbackRate = preSpeed || 1.0;
                }
                return true;
            }
            return false;
        };

        // Touchend: Xử lý Chạm đơn (Bật/Tắt thanh công cụ) và Chạm đúp (Tua 5s Trái / Phải chuẩn YouTube)
        clickzone.addEventListener('touchend', (e) => {
            // Nếu vừa thả ngón tay sau khi nhấn giữ 2x -> chỉ trở về 1x, không kích hoạt tap
            if (cancelLongPress()) {
                lastTapTime = 0;
                accumulatedSeekSec = 0;
                lastTapSide = null;
                return;
            }

            // Nếu người dùng đang vuốt cuộn trang web -> bỏ qua
            if (touchMoved) {
                lastTapTime = 0;
                accumulatedSeekSec = 0;
                lastTapSide = null;
                return;
            }

            const now = Date.now();
            const DOUBLE_TAP_THRESHOLD = 300;
            const timeSinceLastTap = now - lastTapTime;

            const rect = clickzone.getBoundingClientRect();
            const t = e.changedTouches[0] || e.touches[0];
            if (!t || rect.width <= 0) return;

            const tapX = t.clientX - rect.left;
            const isLeft = tapX < rect.width * 0.42;
            const isRight = tapX > rect.width * 0.58;
            const currentSide = isLeft ? 'left' : (isRight ? 'right' : 'center');

            if (timeSinceLastTap < DOUBLE_TAP_THRESHOLD && currentSide !== 'center' && (lastTapSide === currentSide || !lastTapSide)) {
                // ─── CHẠM ĐÚP / NHẤP LIÊN TIẾP (TUA 5S MỖI LẦN NHẤP CHUẨN YOUTUBE) ───
                // Huỷ ngay timer Single Tap để không bị chớp bật/tắt thanh điều khiển
                if (singleTapTimer) {
                    clearTimeout(singleTapTimer);
                    singleTapTimer = null;
                }

                lastTapTime = now;
                lastTapSide = currentSide;

                if (seekAccumulateTimer) clearTimeout(seekAccumulateTimer);
                accumulatedSeekSec += 5; // Bước tua 5s

                const isForward = (currentSide === 'right');
                const seekSign = isForward ? '+' : '-';
                const targetDelta = isForward ? 5 : -5;

                if (player) {
                    const newTime = isForward 
                        ? Math.min(player.duration || 0, player.currentTime + targetDelta)
                        : Math.max(0, player.currentTime + targetDelta);
                    player.currentTime = newTime;
                    if (player.paused) {
                        player.play().catch(() => {});
                    }
                }

                showSeekOverlay(`${seekSign}${accumulatedSeekSec}s`, isForward, true);
                showControls(3800);

                // Tự động reset bộ đếm cộng dồn sau 650ms nếu người dùng ngưng nhấp
                seekAccumulateTimer = setTimeout(() => {
                    accumulatedSeekSec = 0;
                    lastTapSide = null;
                }, 650);

            } else if (timeSinceLastTap < DOUBLE_TAP_THRESHOLD && currentSide === 'center') {
                if (singleTapTimer) {
                    clearTimeout(singleTapTimer);
                    singleTapTimer = null;
                }
                lastTapTime = 0;
                accumulatedSeekSec = 0;
                lastTapSide = null;

                // 📱 Mobile (Dọc, Xoay Ngang) & Mở Full màn hình: Chạm ở giữa luôn là Bật / Tắt controls, KHÔNG DỪNG PHIM!
                if (isMobileOrFullscreenMode()) {
                    lastTouchActionTime = Date.now();
                    toggleControlsVisibility();
                } else {
                    // Desktop chuột thông thường: Play/Pause
                    togglePlayPause();
                    showControls(3800);
                }
            } else {
                // ─── CHẠM VÀO MÀN HÌNH (SINGLE TAP) ───
                lastTapTime = now;
                lastTapSide = currentSide;
                accumulatedSeekSec = 0;

                if (singleTapTimer) clearTimeout(singleTapTimer);

                // 📱 Mobile (Dọc, Xoay Ngang) & Mở Full màn hình (như YouTube, Netflix...):
                // Phản hồi tức thì Realtime 0ms: Bật/Tắt thanh controls ngay khi ngón tay vừa nhấc lên, TUYỆT ĐỐI KHÔNG DỪNG PHIM!
                if (isMobileOrFullscreenMode()) {
                    lastTouchActionTime = Date.now();
                    if (player && (player.muted || player.volume === 0) && !window._aphimUserMuted && !window._isTvcActive) {
                        const wasPlaying = !player.paused;
                        player.muted = false;
                        player.volume = getRestoredVolume();
                        updateVolumeIcon(player.volume, false);
                        updateUnmuteBanner();
                        detachAutoUnmuteListeners();
                        if (wasPlaying && player.paused) player.play().catch(() => {});
                    }
                    toggleControlsVisibility();
                    return;
                }

                // Chế độ Desktop xem ở cửa sổ:
                singleTapTimer = setTimeout(() => {
                    singleTapTimer = null;
                    lastTapSide = null;
                    if (!controls) return;

                    if (!wasControlsVisibleOnTouchStart) {
                        showControls(3800);
                    } else {
                        if (settingsMenu && !settingsMenu.classList.contains('hidden')) {
                            settingsMenu.classList.add('hidden');
                        } else {
                            hideControls(true);
                        }
                    }
                }, 240);
            }
        });

        clickzone.addEventListener('touchcancel', () => {
            cancelLongPress();
            touchMoved = false;
            lastTapTime = 0;
            accumulatedSeekSec = 0;
            lastTapSide = null;
            if (singleTapTimer) {
                clearTimeout(singleTapTimer);
                singleTapTimer = null;
            }
            if (seekAccumulateTimer) {
                clearTimeout(seekAccumulateTimer);
                seekAccumulateTimer = null;
            }
        });
    }

    // Keyboard Shortcuts: Space/K (Play), ArrowLeft/Right/J/L (0ms leading-edge seek + rapid-tap coalesce), ArrowUp/Down (Vol), M (Mute), F (FS), N (Next), C (Subs), 0-9 (0%-90%), </> (Speed)
    let kbdSeekDelta = 0;
    let kbdSeekBaseTime = null;
    let kbdSeekCommitTimer = null;
    let kbdSeekResetTimer = null;
    const SPEED_STEPS = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0];

    function scheduleCoalescedKeyboardSeek(stepSec) {
        if (!player || !player.duration) return;
        const isFirstTap = (kbdSeekBaseTime === null);
        if (isFirstTap) {
            kbdSeekBaseTime = player.currentTime || 0;
            kbdSeekDelta = 0;
        }
        kbdSeekDelta += stepSec;
        const target = Math.max(0, Math.min(player.duration, kbdSeekBaseTime + kbdSeekDelta));
        const actualDelta = Math.round(target - kbdSeekBaseTime);
        const sign = actualDelta >= 0 ? '+' : '';
        showSeekOverlay(`${sign}${actualDelta}s`, stepSec > 0);
        scheduleTimelineRender(target / player.duration, null);
        if (timeCurrent) {
            const previewStr = formatPlayerTime(target, player.duration >= 3600);
            mediaState.lastCurStr = previewStr;
            timeCurrent.textContent = previewStr;
        }
        if (kbdSeekCommitTimer) {
            clearTimeout(kbdSeekCommitTimer);
            kbdSeekCommitTimer = null;
        }
        if (isFirstTap) {
            // ⚡ 0ms instant seek on first press (zero perceived delay!)
            player.currentTime = target;
            if (player._dualSubHandler) player._dualSubHandler();
        } else {
            // Rapid consecutive presses coalesce tightly in 80ms so video doesn't stutter
            kbdSeekCommitTimer = setTimeout(() => {
                kbdSeekCommitTimer = null;
                if (player && player.duration && kbdSeekBaseTime !== null) {
                    const commitTarget = Math.max(0, Math.min(player.duration, kbdSeekBaseTime + kbdSeekDelta));
                    player.currentTime = commitTarget;
                    if (player._dualSubHandler) player._dualSubHandler();
                }
            }, 80);
        }
        if (kbdSeekResetTimer) clearTimeout(kbdSeekResetTimer);
        kbdSeekResetTimer = setTimeout(() => {
            kbdSeekResetTimer = null;
            kbdSeekDelta = 0;
            kbdSeekBaseTime = null;
        }, 420);
    }

    function stepPlaybackSpeed(direction) {
        if (!player) return;
        const curRate = player.playbackRate || 1.0;
        let closestIdx = 2;
        let minDiff = 999;
        for (let i = 0; i < SPEED_STEPS.length; i++) {
            const d = Math.abs(SPEED_STEPS[i] - curRate);
            if (d < minDiff) { minDiff = d; closestIdx = i; }
        }
        const nextIdx = Math.max(0, Math.min(SPEED_STEPS.length - 1, closestIdx + direction));
        const nextRate = SPEED_STEPS[nextIdx];
        player.playbackRate = nextRate;
        if (valSpeed) valSpeed.textContent = (nextRate === 1.0) ? 'Bình thường' : `${nextRate}x`;
        const speedPanel = document.getElementById('aphim-panel-speed');
        if (speedPanel) {
            speedPanel.querySelectorAll('.aphim-sub-opt').forEach(o => {
                o.classList.toggle('active', Math.abs(parseFloat(o.dataset.speed) - nextRate) < 0.01);
            });
        }
        try { localStorage.setItem('aphim_playback_speed', nextRate); } catch (_) {}
        showSeekOverlay(`Tốc độ ${nextRate}x`);
    }

    window._watchKeydownHandler = function (e) {
        if (e.isComposing) return;
        const active = document.activeElement;
        if (active && (
            active.tagName === 'INPUT' ||
            active.tagName === 'TEXTAREA' ||
            active.tagName === 'SELECT' ||
            active.isContentEditable ||
            active.closest('input, textarea, select, [contenteditable], .ap-auth-input, .ap-cmt-textarea')
        )) {
            return;
        }
        if (e.ctrlKey || e.metaKey || e.altKey) return;

        // ⏱️ Phím tắt canh thời gian video phụ đề: [ (lùi 0.5s/5s), ] (tiến 0.5s/5s), \ (reset)
        if (e.key === '[' || e.code === 'BracketLeft') {
            e.preventDefault();
            const step = e.shiftKey ? -5.0 : -0.5;
            if (typeof window._aphimNudgeSyncOffset === 'function') {
                window._aphimNudgeSyncOffset(step);
            }
            return;
        } else if (e.key === ']' || e.code === 'BracketRight') {
            e.preventDefault();
            const step = e.shiftKey ? 5.0 : 0.5;
            if (typeof window._aphimNudgeSyncOffset === 'function') {
                window._aphimNudgeSyncOffset(step);
            }
            return;
        } else if (e.key === '\\' || e.code === 'Backslash') {
            e.preventDefault();
            if (typeof window._aphimResetSyncOffset === 'function') {
                window._aphimResetSyncOffset();
            }
            return;
        }

        if (e.code === 'Space' || e.key === 'k' || e.key === 'K') {
            e.preventDefault();
            togglePlayPause();
        } else if (e.code === 'ArrowRight' || e.key === 'l' || e.key === 'L') {
            e.preventDefault();
            scheduleCoalescedKeyboardSeek(10);
        } else if (e.code === 'ArrowLeft' || e.key === 'j' || e.key === 'J') {
            e.preventDefault();
            scheduleCoalescedKeyboardSeek(-10);
        } else if (e.code === 'ArrowUp') {
            e.preventDefault();
            window._aphimUserMuted = false;
            if (player.muted) player.muted = false;
            player.volume = Math.min(1, +((player.volume || 0) + 0.1).toFixed(2));
            lastVolume = player.volume;
            window._aphimUserVolume = player.volume;
            if (volumeSlider) volumeSlider.value = player.volume;
            updateVolumeIcon(player.volume, player.muted);
            updateUnmuteBanner();
        } else if (e.code === 'ArrowDown') {
            e.preventDefault();
            player.volume = Math.max(0, +((player.volume || 0) - 0.1).toFixed(2));
            if (player.volume === 0) {
                player.muted = true;
                window._aphimUserMuted = true;
            } else {
                lastVolume = player.volume;
                window._aphimUserVolume = player.volume;
            }
            if (volumeSlider) volumeSlider.value = player.muted ? 0 : player.volume;
            updateVolumeIcon(player.volume, player.muted);
            updateUnmuteBanner();
        } else if (e.key === 'm' || e.key === 'M') {
            e.preventDefault();
            if (btnVolume) btnVolume.click();
        } else if (e.key === 'f' || e.key === 'F') {
            e.preventDefault();
            if (btnFs) btnFs.click();
        } else if (e.key === 'n' || e.key === 'N') {
            e.preventDefault();
            if (typeof playNextEpisode === 'function') playNextEpisode();
        } else if (e.key === 'c' || e.key === 'C') {
            e.preventDefault();
            if (typeof window._aphimToggleSubtitles === 'function') {
                const mode = window._aphimToggleSubtitles();
                showSeekOverlay(mode === 'off' ? 'Phụ đề: Tắt' : (mode === 'dual' ? 'Phụ đề: Song ngữ' : 'Phụ đề: Bật'));
            }
        } else if (e.key === '<' || (e.shiftKey && e.code === 'Comma')) {
            e.preventDefault();
            stepPlaybackSpeed(-1);
        } else if (e.key === '>' || (e.shiftKey && e.code === 'Period')) {
            e.preventDefault();
            stepPlaybackSpeed(1);
        } else if (/^[0-9]$/.test(e.key) && player && player.duration > 0) {
            e.preventDefault();
            const digit = parseInt(e.key, 10);
            const pct = digit / 10;
            player.currentTime = pct * player.duration;
            scheduleTimelineRender(pct, null);
            showSeekOverlay(`${digit * 10}%`);
        }
    };
    document.addEventListener('keydown', window._watchKeydownHandler, { capture: true, signal: shellSig });

    player.addEventListener('error', (e) => {
        if (!window.hls && player.src && player.src !== window.location.href) {
            console.error('❌ Video element error:', e);
            _isInitializingPlayer = false;
            handleStreamError();
        }
    });

    window._aphimShellMountCount = (window._aphimShellMountCount || 0) + 1;
    const shell = {
        mounted: true,
        video: player,
        wrapper,
        controls,
        abortController: shellAC,
        swapAbortController: null,
        timelineRO,
        mediaState,
        swapMedia
    };
    window._aphimPlayerShell = shell;
    return shell;
}

// Server error handler
function isUsableEmbedLink(link) {
    if (!link || typeof link !== 'string') return false;
    const trimmed = link.trim();
    if (!/^https?:\/\//i.test(trimmed)) return false;
    if (trimmed.toLowerCase().includes('opstream')) return false;
    if (typeof isBlockedEmbedLink === 'function' && isBlockedEmbedLink(trimmed)) return false;
    return true;
}

function isUsableHlsLink(link) {
    if (!link || typeof link !== 'string') return false;
    const trimmed = link.trim();
    if (!trimmed) return false;
    if (trimmed.includes('chophim') || trimmed.includes('stringdeptrai') || trimmed.includes('/api/playback/manifest')) return false;
    return true;
}

function handleStreamError(errorMeta = {}) {
    if (typeof window._aphimCleanupHlsMonitors === 'function') {
        try { window._aphimCleanupHlsMonitors(); } catch (_) {}
        window._aphimCleanupHlsMonitors = null;
    }
    if (!currentMovie || !currentMovie.episodes || currentMovie.episodes.length === 0) {
        showError('Không thể phát video từ máy chủ này. Vui lòng thử lại sau.');
        return;
    }

    const httpCode = Number(errorMeta && errorMeta.httpCode ? errorMeta.httpCode : 0);
    const failedStreamUrl = _normalizeWatchStreamUrl(currentEpisode && currentEpisode.link_m3u8);
    window._failedStreamUrlsForEpisode = window._failedStreamUrlsForEpisode || new Set();
    window._proxyTriedUrlsForEpisode = window._proxyTriedUrlsForEpisode || new Set();
    window._directTriedUrlsForEpisode = window._directTriedUrlsForEpisode || new Set();

    // Lưu mốc thời gian đang xem để tiếp tục liền mạch sau khi chuyển nguồn
    if (player && typeof player.currentTime === 'number' && player.currentTime > 1 && !(window._aphimSeamlessResumeSec > 1)) {
        window._aphimSeamlessResumeSec = player.currentTime;
    }

    // ── Direct <-> Proxy Fallback an toàn (CHỈ khi không phải lỗi 404/410, TUYỆT ĐỐI KHÔNG proxy kvp*/kkphimplayer*!) ──
    if (!errorMeta.skipProxyFallback && currentEpisode && failedStreamUrl) {
        const isDeterministicDead = (httpCode === 404 || httpCode === 410);
        const curFamily = getStreamCdnFamily(failedStreamUrl);
        const isCurrentlyProxied = failedStreamUrl.includes('/api/proxy/m3u8');

        // A. Proxy -> Direct fallback khi proxy trả 502/503 và nguồn gốc hỗ trợ direct CORS
        if (isCurrentlyProxied && (httpCode === 502 || httpCode === 503 || httpCode === 0)) {
            try {
                const parsedProxy = new URL(failedStreamUrl, window.location.origin);
                const rawInner = _normalizeWatchStreamUrl(parsedProxy.searchParams.get('url') || '');
                const innerFam = getStreamCdnFamily(rawInner);
                const vsmovNeedsHttps = (innerFam === 'vsmov' && window.location.protocol !== 'https:');
                if (rawInner && /^https:\/\//i.test(rawInner) && innerFam !== 'oncdn' && !vsmovNeedsHttps && !window._directTriedUrlsForEpisode.has(rawInner)) {
                    window._directTriedUrlsForEpisode.add(rawInner);
                    console.warn('🔄 [Proxy->Direct Fallback] Proxy lỗi', httpCode, '-> thử phát trực tiếp:', rawInner);
                    currentEpisode.link_m3u8 = rawInner;
                    _isInitializingPlayer = false;
                    initializePlayer(currentEpisode);
                    return;
                }
            } catch (_) {}
        }

        // B. Direct -> Proxy fallback: KHÔNG proxy kkphim/kvp*, KHÔNG proxy r2, KHÔNG proxy 404/410.
        // Đặc biệt trên non-https:// origin (http://127.0.0.1), VSMov fallback qua force_proxy=1 trước khi hạ về KKPhim!
        const isNonHttpsVsmovCorsFallback = (curFamily === 'vsmov' && window.location.protocol !== 'https:');
        const hasFasterAltCdn = Boolean(findNextAltCdnCandidate(true, true));
        if (
            !isCurrentlyProxied &&
            !isDeterministicDead &&
            (isNonHttpsVsmovCorsFallback || !hasFasterAltCdn) &&
            /^https:\/\//i.test(failedStreamUrl) &&
            curFamily !== 'kkphim' &&
            curFamily !== 'r2' &&
            !window._proxyTriedUrlsForEpisode.has(failedStreamUrl)
        ) {
            window._proxyTriedUrlsForEpisode.add(failedStreamUrl);
            const proxiedUrl = isNonHttpsVsmovCorsFallback
                ? `/api/proxy/m3u8?url=${encodeURIComponent(failedStreamUrl)}&force_proxy=1`
                : `/api/proxy/m3u8?url=${encodeURIComponent(failedStreamUrl)}`;
            console.warn('🔄 [Direct->Proxy Fallback] Thử qua proxy cho CDN không phải KKPhim:', curFamily, isNonHttpsVsmovCorsFallback ? '(force_proxy=1)' : '');
            currentEpisode.link_m3u8 = proxiedUrl;
            _isInitializingPlayer = false;
            initializePlayer(currentEpisode);
            return;
        }
    }

    if (failedStreamUrl) {
        window._failedStreamUrlsForEpisode.add(failedStreamUrl);
    }

    // 🌟 ĐẶC QUYỀN BẢO VỆ SONG NGỮ: Tự động chữa lành không để mất trải nghiệm Song Ngữ (ưu tiên CDN nhanh nhất khác họ)
    const isSn = typeof isCurrentServerSongNgu === 'function' ? isCurrentServerSongNgu() : false;
    if (isSn && currentEpisode) {
        console.warn('🛡️ [Song Ngữ Self-Healing] Đang tìm nguồn video tốc độ cao thay thế để bảo vệ phụ đề Song Ngữ...');
        window._failedSongNguUrls = window._failedSongNguUrls || new Set();
        if (failedStreamUrl) window._failedSongNguUrls.add(failedStreamUrl);

        const curFam = getStreamCdnFamily(failedStreamUrl);
        const curSnSrv = currentMovie.episodes[currentServerIndex] || null;
        const curSnLabel = String((curSnSrv && (curSnSrv.original_server_name || curSnSrv.server_name)) || '').toLowerCase();
        const curSnWantsDub = curSnLabel.includes('thuyết minh') || curSnLabel.includes('thuyet minh') || curSnLabel.includes('lồng tiếng') || curSnLabel.includes('long tieng');
        const snCandidates = [];
        for (let sIdx = 0; sIdx < currentMovie.episodes.length; sIdx++) {
            if (sIdx === currentServerIndex) continue;
            const altServer = currentMovie.episodes[sIdx];
            if (!altServer || !Array.isArray(altServer.server_data)) continue;
            const altEp = findEpisodeInServer(altServer, currentEpisode);
            if (!altEp) continue;
            enrichEpisodeLinks(altEp);
            const altM3u8 = isUsableHlsLink(altEp.link_m3u8) ? altEp.link_m3u8.trim() : '';
            const altNorm = _normalizeWatchStreamUrl(altM3u8);
            if (altM3u8 && altNorm && !window._failedSongNguUrls.has(altNorm) && !window._failedStreamUrlsForEpisode.has(altNorm) && altNorm !== failedStreamUrl) {
                const fam = getStreamCdnFamily(altNorm);
                const tier = getServerSpeedTier(altServer, currentEpisode.slug || currentEpisode.name);
                const altType = getServerTypeTag(altServer, currentMovie);
                const altIsDub = altType === 'thuyet-minh' || altType === 'long-tieng';
                const isMatchingAudio = curSnWantsDub ? altIsDub : !altIsDub;
                const isCleanNoHardsub = Boolean(altServer.has_hardsub !== true && (fam === 'vicdn' || fam === 'vsmov' || fam === 'oncdn' || fam === 'r2'));
                snCandidates.push({
                    sIdx,
                    altServer,
                    altM3u8,
                    altNorm,
                    isMatchingAudio,
                    isCleanNoHardsub,
                    isDiffFam: Boolean(curFam && fam && fam !== curFam),
                    tier
                });
            }
        }
        snCandidates.sort((a, b) => {
            if (a.isMatchingAudio !== b.isMatchingAudio) return a.isMatchingAudio ? -1 : 1;
            if (a.isCleanNoHardsub !== b.isCleanNoHardsub) return a.isCleanNoHardsub ? -1 : 1;
            if (a.isDiffFam !== b.isDiffFam) return a.isDiffFam ? -1 : 1;
            return a.tier - b.tier;
        });

        if (snCandidates.length > 0) {
            const bestSn = snCandidates[0];
            window._failedSongNguUrls.add(bestSn.altNorm);
            console.log(`🛡️ [Song Ngữ Self-Healing] ✅ Đã ghép luồng tốc độ cao từ ${bestSn.altServer.server_name || 'Vietsub'} vào Song Ngữ!`);
            currentEpisode.link_m3u8 = bestSn.altM3u8;
            _isInitializingPlayer = false;
            showSubtleSwitchToast(errorMeta.toastMessage || 'Đã chuyển luồng mượt hơn cho bản Song Ngữ');
            initializePlayer(currentEpisode);
            return;
        }

        if (isUsableEmbedLink(currentEpisode.link_embed)) {
            console.log('🛡️ [Song Ngữ Self-Healing] 🔄 Chuyển mượt sang Iframe Embed dự phòng:', currentEpisode.link_embed);
            loadIframeFallback(currentEpisode.link_embed);
            return;
        }
    }

    // 🛡️ CHỐNG VÒNG LẶP VÔ TẬN: Lưu vết các server đã thử trong phiên phát
    window._failedServersForEpisode = window._failedServersForEpisode || new Set();
    window._failedServersForEpisode.add(currentServerIndex);

    const totalServers = currentMovie.episodes.length;
    const currentEpKey = (currentEpisode && (currentEpisode.slug || currentEpisode.name)) || null;

    // 1. Chọn ứng viên tốt nhất theo thứ tự: Khác họ CDN -> HLS trước Embed -> Tốc độ Tier (R2 > VSMov/ViCDN > Other > KKPhim > Embed)
    const bestCand = findNextAltCdnCandidate(true, false);

    if (bestCand && bestCand.isHls) {
        const nextServerIndex = bestCand.index;
        const nextServer = bestCand.server;
        const matchingEpisode = bestCand.episode;

        currentServerIndex = nextServerIndex;
        window.currentServerIndex = nextServerIndex;
        window.requestedServerIndex = nextServerIndex;
        console.warn(`🔄 [Auto-Failover] Chuyển sang máy chủ HLS dự phòng (${bestCand.family}, tier ${bestCand.tier}): ${nextServer.server_name}`);

        if (currentMovie && currentMovie.slug) {
            saveServerPreference(currentMovie.slug, nextServerIndex, nextServer);
        }

        currentEpisode = matchingEpisode;
        updateWatchUrlState(currentMovie, currentEpisode, currentServerIndex, true);
        renderServerList(currentMovie.episodes);
        renderEpisodeList(currentMovie.episodes);
        showSubtleSwitchToast(errorMeta.toastMessage || `Đã tự động chuyển sang ${nextServer.server_name}`);

        setTimeout(() => {
            _isInitializingPlayer = false;
            initializePlayer(currentEpisode);
        }, 50);
        return;
    }

    // 1B. Không còn máy chủ HLS nào -> Chuyển sang server dự phòng có link_embed hợp lệ
    if (bestCand && !bestCand.isHls && isUsableEmbedLink(bestCand.episode.link_embed)) {
        const nextServerIndex = bestCand.index;
        const nextServer = bestCand.server;
        const matchingEpisode = bestCand.episode;

        currentServerIndex = nextServerIndex;
        window.currentServerIndex = nextServerIndex;
        window.requestedServerIndex = nextServerIndex;
        if (currentMovie && currentMovie.slug) {
            saveServerPreference(currentMovie.slug, nextServerIndex, nextServer);
        }

        currentEpisode = matchingEpisode;
        updateWatchUrlState(currentMovie, currentEpisode, currentServerIndex, true);
        renderServerList(currentMovie.episodes);
        renderEpisodeList(currentMovie.episodes);
        showSubtleSwitchToast(errorMeta.toastMessage || `Chuyển sang trình phát dự phòng (${nextServer.server_name})`);
        loadIframeFallback(currentEpisode.link_embed);
        return;
    }

    // 2. Chỉ khi KHÔNG còn server HLS / dự phòng nào khác -> mới hạ về link_embed hợp lệ của server hiện tại
    if (currentEpisode && isUsableEmbedLink(currentEpisode.link_embed)) {
        console.log('🔄 No alternative HLS server left -> Falling back to current episode link_embed:', currentEpisode.link_embed);
        loadIframeFallback(currentEpisode.link_embed);
        return;
    }

    // 3. Phương án bảo hiểm cuối cùng: tìm bất kỳ link_embed hợp lệ nào từ các server khác của phim
    for (let i = 0; i < totalServers; i++) {
        const srv = currentMovie.episodes[i];
        const fallbackEp = pickEpisodeForServer(srv, currentEpisode, currentEpKey);
        if (fallbackEp && isUsableEmbedLink(fallbackEp.link_embed)) {
            console.log(`🔄 All HLS servers failed -> Final fallback embed from ${srv.server_name}:`, fallbackEp.link_embed);
            loadIframeFallback(fallbackEp.link_embed);
            return;
        }
    }

    console.error('❌ Toàn bộ máy chủ đều không phát được (Dead servers):', Array.from(window._failedServersForEpisode));
    showError('Tất cả máy chủ đều đang bảo trì hoặc gặp sự cố đường truyền. Vui lòng bấm Báo Lỗi để Admin xử lý ngay nhé!');
}

// Hàm hỗ trợ load iframe nhanh chóng (dọn sạch HLS, monitors & TVC overlay/timer trước khi thay DOM)
function loadIframeFallback(embedUrl) {
    if (typeof window._aphimCleanupHlsMonitors === 'function') {
        try { window._aphimCleanupHlsMonitors(); } catch (_) {}
        window._aphimCleanupHlsMonitors = null;
    }
    // 1. Dọn sạch TVC overlay & countdown timer nếu TVC đang chạy
    _aphimForceCleanupTvc({ restoreAudio: false });

    // 2. Hủy sạch HLS / ArtPlayer đang sống & reset guard dedup
    window._activeHlsStreamUrl = null;
    if (window.hlsInstance) {
        try { window.hlsInstance.destroy(); } catch (e) {}
        window.hlsInstance = null;
    }
    if (window.hls) {
        try { window.hls.destroy(); } catch (e) {}
        window.hls = null;
    }
    if (window.artInstance) {
        try { window.artInstance.destroy(true); } catch (e) {}
        window.artInstance = null;
    }

    const playerContainer = document.querySelector('.aspect-video') || document.getElementById('player-container');
    if (playerContainer) {
        playerContainer.innerHTML = `
            <iframe id="videoIframe" 
                src="${embedUrl}" 
                class="w-full h-full bg-black border-0" 
                allowfullscreen 
                allow="autoplay; fullscreen; picture-in-picture; encrypted-media">
            </iframe>
        `;

        window.player = {
            currentTime: 0, duration: 0, paused: false,
            play: async () => { }, pause: () => { },
            addEventListener: () => { }, removeEventListener: () => { },
            canPlayType: () => false,
            requestFullscreen: async () => {
                const iframe = document.getElementById('videoIframe');
                if (iframe && iframe.requestFullscreen) iframe.requestFullscreen();
            }
        };

        const mobCtrl = document.getElementById('mob-player-ctrl');
        if (mobCtrl) mobCtrl.style.display = 'none';
        _isInitializingPlayer = false;
    }
}

// Setup video player controls
function setupVideoPlayer() {
    // Add custom controls if needed
    addQualitySelector();
    addSpeedControl();
    addFullscreenButton();
}

// Add quality selector
function addQualitySelector() {
    // Quality selector implementation
    const qualities = APP_CONFIG.VIDEO_QUALITIES;
    // Add UI for quality selection
}

// Add speed control
function addSpeedControl() {
    if (!player) return;

    const speeds = APP_CONFIG.PLAYBACK_SPEEDS;
    // Add UI for playback speed
}

// Add fullscreen button
function addFullscreenButton() {
    if (!player) return;

    // Fullscreen functionality
    player.addEventListener('dblclick', () => {
        if (document.fullscreenElement) {
            document.exitFullscreen();
        } else {
            player.requestFullscreen();
        }
    });
}

// Change episode is defined globally as an instant transition helper below

// Auto play next episode is implemented with Netflix-grade countdown overlay below

// Load recommendations (skip unused fetch when recommendation slot is not in DOM)
async function loadRecommendations() {
    const recContainers = document.querySelectorAll('.watch-rec-container');
    const sidebar = document.getElementById('recommendations-list');
    if (!sidebar && recContainers.length === 0) return;

    try {
        const data = await movieAPI.getMovieList(1);
        let movies = [];

        if (data && data.data && data.data.items) {
            movies = data.data.items.slice(0, 6);
        } else if (data && data.items) {
            movies = data.items.slice(0, 6);
        } else if (Array.isArray(data)) {
            movies = data.slice(0, 6);
        }

        if (movies.length > 0) {
            renderRecommendations(movies, sidebar);
        } else {
            console.warn("No recommendation movies found. API Response:", data);
        }
    } catch (error) {
        console.error('Error loading recommendations:', error);
    }
}

// Render recommendations
function renderRecommendations(movies) {
    const containers = document.querySelectorAll('.watch-rec-container');
    if (containers.length === 0) return;

    // Inject CSS for the new list format
    if (!document.getElementById('watch-recommendations-css')) {
        const style = document.createElement('style');
        style.id = 'watch-recommendations-css';
        style.innerHTML = `
            .watch-rec-list {
                display: flex;
                flex-direction: column;
                gap: 12px;
            }
            .watch-rec-item {
                display: flex !important;
                flex-direction: row !important;
                align-items: center !important;
                justify-content: flex-start !important;
                gap: 16px !important;
                padding: 10px 8px !important;
                border-radius: 12px;
                background: transparent;
                transition: background 0.2s ease;
                text-decoration: none;
                width: 100% !important;
                box-sizing: border-box !important;
            }
            .watch-rec-item:hover {
                background: rgba(255, 255, 255, 0.05);
            }
            .watch-rec-thumb {
                width: 76px !important;
                height: 102px !important;
                min-width: 76px !important;
                max-width: 76px !important;
                object-fit: cover !important;
                border-radius: 8px !important;
                flex-shrink: 0 !important;
                box-shadow: 0 4px 10px rgba(0,0,0,0.3) !important;
                position: static !important;
            }
            .watch-rec-info {
                flex: 1 !important;
                min-width: 0 !important;
                display: flex !important;
                flex-direction: column !important;
                align-items: flex-start !important;
                justify-content: center !important;
                gap: 6px !important;
            }
            .watch-rec-name {
                color: #e5e7eb;
                font-size: 15.5px;
                font-weight: 600;
                margin: 0;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
                width: 100%;
            }
            .watch-rec-meta {
                display: flex;
                align-items: center;
                gap: 6px;
                font-size: 12.5px;
                color: #9ca3af;
            }
            .watch-rec-badge {
                background: rgba(255, 255, 255, 0.1);
                padding: 2px 6px;
                border-radius: 4px;
                font-weight: bold;
                color: #fff;
            }
            .watch-rec-dot {
                font-size: 14px;
            }
            
            /* --- Mobile Horizontal Scroll Layout --- */
            @media (max-width: 1023px) {
                .watch-rec-list {
                    flex-direction: row;
                    overflow-x: auto;
                    overflow-y: hidden;
                    scroll-snap-type: x mandatory;
                    padding-bottom: 8px;
                    scrollbar-width: none;
                }
                .watch-rec-list::-webkit-scrollbar {
                    display: none;
                }
                .watch-rec-item {
                    min-width: 290px !important;
                    width: 290px !important;
                    max-width: 290px !important;
                    scroll-snap-align: start;
                    background: rgba(255, 255, 255, 0.02);
                    border: 1px solid rgba(255, 255, 255, 0.05);
                }
            }
        `;
        document.head.appendChild(style);
    }

    const html = movies.map(movie => {
        let ratingNum = movie.tmdb?.vote_average || movie.imdb?.vote_average || 0;
        const rating = ratingNum > 0 ? Number(ratingNum).toFixed(1) : '7.1';
        const badge = movie.quality || 'HD';
        const episode = movie.episode_current || 'Tập 1';

        return `
            <a href="/phim/${movie.slug}" class="watch-rec-item group">
                <img data-src="${_aphimWatchThumbUrl(movie.thumb_url || movie.poster_url, 360, 82)}" 
                     alt="${movie.name}" class="watch-rec-thumb" loading="lazy" decoding="async" 
                     data-tmdb-slug="${movie.slug}"
                     data-tmdb-id="${movie.tmdb?.id || ''}"
                     data-tmdb-name="${(movie.name || '').replace(/"/g, '&quot;')}"
                     data-tmdb-year="${movie.year || ''}"
                     data-tmdb-type="poster"
                     src="data:image/svg+xml;charset=UTF-8,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22400%22 height=%22600%22%3E%3Crect fill=%22%23111%22 width=%22400%22 height=%22600%22/%3E%3Ctext fill=%22%23555%22 x=%2250%25%22 y=%2250%25%22 text-anchor=%22middle%22 alignment-baseline=%22middle%22 font-family=%22sans-serif%22 font-size=%2220%22%3ENo Image%3C/text%3E%3C/svg%3E" onerror="window.autoHealMovieImage ? window.autoHealMovieImage(this, '${movie.slug}', '${(movie.name || movie.title || '').replace(/'/g, '')}') : null" />
                <div class="watch-rec-info">
                    <h4 class="watch-rec-name group-hover:text-red-500 transition-colors">${movie.name}</h4>
                    <div class="watch-rec-meta">
                        <span class="watch-rec-badge">${badge}</span>
                        <span class="watch-rec-dot">•</span>
                        <span>${episode}</span>
                        <span class="watch-rec-dot">•</span>
                        <span class="flex items-center gap-[2px] text-yellow-400 font-bold"><span class="material-icons-round" style="font-size: 12px;">star</span>${rating}</span>
                    </div>
                </div>
            </a>
        `;
    }).join('');

    containers.forEach(container => {
        container.className = 'watch-rec-container watch-rec-list';
        container.innerHTML = html;
    });
}

// Show error
function showError(message) {
    if (!document.getElementById('dotlottie-script')) {
        const script = document.createElement('script');
        script.id = 'dotlottie-script';
        script.src = "https://unpkg.com/@lottiefiles/dotlottie-wc@0.9.14/dist/dotlottie-wc.js";
        script.type = "module";
        document.body.appendChild(script);
    }

    let altServerHTML = '';
    const totalServers = (typeof currentMovie !== 'undefined' && currentMovie && currentMovie.episodes) ? currentMovie.episodes.length : 0;
    const isAllServersDead = window._failedServersForEpisode && totalServers > 0 && window._failedServersForEpisode.size >= totalServers;

    if (isAllServersDead) {
        // 🛡️ Khi TẤT CẢ máy chủ đều sập: Dừng lại và hiện nút BÁO LỖI PHIM
        altServerHTML = `
            <div style="background: rgba(239, 68, 68, 0.15); border: 1px solid rgba(239, 68, 68, 0.4);" class="mt-4 p-4 rounded-xl max-w-md flex flex-col items-center gap-3 shadow-xl backdrop-blur-md">
                <div class="flex items-center gap-2 text-rose-400 font-bold text-sm">
                    <span class="material-icons-round text-base">warning</span>
                    <span>Tất cả máy chủ đều đang bảo trì</span>
                </div>
                <p class="text-gray-300 text-xs text-center leading-relaxed">Toàn bộ các nguồn phát hiện tại đang gặp sự cố đường truyền hoặc bản quyền. Bạn vui lòng bấm nút Báo Lỗi để Admin kiểm tra và khắc phục sớm nhất nhé!</p>
                <button onclick="reportError()" class="px-5 py-2.5 bg-gradient-to-r from-rose-500 to-red-600 hover:from-rose-400 hover:to-red-500 text-white text-xs sm:text-sm font-bold rounded-lg shadow-md hover:scale-105 transition-all flex items-center gap-2 cursor-pointer">
                    <span class="material-icons-round text-base">report_problem</span>
                    Báo lỗi cho Admin ngay
                </button>
            </div>
        `;
    } else if (typeof currentMovie !== 'undefined' && currentMovie && currentMovie.episodes && currentMovie.episodes.length > 1) {
        let targetIndex = -1;
        for (let i = 1; i < totalServers; i++) {
            const candidate = (currentServerIndex + i) % totalServers;
            if (!window._failedServersForEpisode || !window._failedServersForEpisode.has(candidate)) {
                targetIndex = candidate;
                break;
            }
        }
        if (targetIndex !== -1) {
            const targetServer = currentMovie.episodes[targetIndex];
            const targetName = targetServer.original_server_name || targetServer.server_name || `Nguồn ${targetIndex + 1}`;

            altServerHTML = `
                <div style="background: rgba(16, 185, 129, 0.15); border: 1px solid rgba(16, 185, 129, 0.4);" class="mt-4 p-3.5 rounded-xl max-w-md flex flex-col items-center gap-2 shadow-xl backdrop-blur-md">
                    <div class="flex items-center gap-1.5 text-emerald-400 font-bold text-xs sm:text-sm">
                        <span class="material-icons-round text-sm">info</span>
                        <span>Gợi ý: Thử đổi sang máy chủ dự phòng</span>
                    </div>
                    <p class="text-gray-300 text-xs">Máy chủ hiện tại không phát được. Bạn hãy bấm nút bên dưới để đổi sang <b>${targetName}</b> nhé!</p>
                    <button onclick="changeServer(${targetIndex})" class="px-5 py-2 bg-gradient-to-r from-emerald-500 to-green-600 hover:from-emerald-400 hover:to-green-500 text-white text-xs sm:text-sm font-bold rounded-lg shadow-md hover:scale-105 transition-all flex items-center gap-1.5 cursor-pointer">
                        <span class="material-icons-round text-base">swap_horiz</span>
                        Chuyển sang ${targetName} ngay
                    </button>
                </div>
            `;
        }
    }

    const playerContainer = document.querySelector('.aspect-video');
    if (playerContainer) {
        playerContainer.innerHTML = `
            <div class="w-full h-full bg-black flex flex-col items-center justify-center text-center overflow-y-auto" style="padding: 16px; box-sizing: border-box;">
                ${altServerHTML}
            </div>
        `;
    } else {
        const main = document.querySelector('main');
        if (main) {
            const currentSlug = (typeof slug !== 'undefined' && slug) ? slug : (window.location.pathname.split('/').filter(Boolean).pop() || '');
            const movieTitle = (typeof currentMovie !== 'undefined' && currentMovie && currentMovie.name ? currentMovie.name : '') ||
                document.getElementById('breadcrumb-movie-name')?.textContent?.trim() ||
                document.querySelector('h1')?.textContent?.trim() ||
                (currentSlug ? currentSlug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') : 'Phim');

            // Hiển thị popup modal thông báo trên nền trang xem phim (chuẩn Ảnh số 3)
            const existing = document.getElementById('cinemaNoticeModal');
            if (existing) existing.remove();

            const modal = document.createElement('div');
            modal.id = 'cinemaNoticeModal';
            modal.className = 'cinema-notice-modal-backdrop';
            modal.innerHTML = `
                <div class="cinema-notice-card" onclick="event.stopPropagation();" onpointerdown="event.stopPropagation();">
                    <button onpointerdown="window.closeCinemaWatchNotice(event)" onclick="window.closeCinemaWatchNotice(event)" class="cinema-notice-close-btn" title="Đóng thông báo">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                            <line x1="18" y1="6" x2="6" y2="18"></line>
                            <line x1="6" y1="6" x2="18" y2="18"></line>
                        </svg>
                    </button>
                    <div class="cinema-notice-mascot">
                        <dotlottie-wc src="/icons/panda-popcorn.lottie" autoplay loop></dotlottie-wc>
                    </div>
                    <div class="cinema-notice-content">
                        <div class="cinema-notice-title">
                            Phim đang chiếu Rạp • Sớm có bản đẹp! 🎉
                        </div>
                        <div class="cinema-notice-desc">
                            <strong style="color: #fef08a;">${movieTitle}</strong> hiện đang công chiếu tại rạp. Trang sẽ sớm cập nhật bản đẹp, bạn vui lòng quay lại sau nhé!
                        </div>
                    </div>
                    <a href="/danh-sach?list=phim-chieu-rap" class="cinema-notice-btn" title="Khám phá các phim chiếu rạp khác">
                        Phim khác
                    </a>
                </div>
            `;
            window.closeCinemaWatchNotice = function(e) {
                if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
                const m = document.getElementById('cinemaNoticeModal');
                if (m) {
                    if (m._closing) return;
                    m._closing = true;
                    const c = m.querySelector('.cinema-notice-card');
                    if (c) {
                        c.style.transition = 'transform 0.12s cubic-bezier(0.4, 0, 1, 1), opacity 0.12s ease';
                        c.style.transform = 'scale(0.88)';
                        c.style.opacity = '0';
                    }
                    m.style.transition = 'opacity 0.12s ease';
                    m.style.opacity = '0';
                    setTimeout(() => m.remove(), 120);
                }
            };
            modal.addEventListener('pointerdown', (e) => {
                if (e.target === modal) window.closeCinemaWatchNotice(e);
            });
            modal.addEventListener('click', (e) => {
                if (e.target === modal) window.closeCinemaWatchNotice(e);
            });
            document.body.appendChild(modal);
        }
    }
}

// Setup Share and Save buttons
function setupActionButtons() {
    const saveBtns = [document.getElementById('saveMovieBtn'), document.getElementById('sidebarSaveMovieBtn')].filter(Boolean);
    const favBtns = [document.getElementById('favoriteMovieBtn'), document.getElementById('sidebarFavoriteMovieBtn')].filter(Boolean);

    // Setup save buttons
    saveBtns.forEach(btn => {
        if (currentMovie) {
            updateSaveButton(btn);
            btn.onclick = (e) => {
                e.preventDefault();
                toggleSaveMovie(btn);
            };
        }
    });

    // Setup favorite buttons
    favBtns.forEach(btn => {
        if (currentMovie) {
            updateFavoriteButton(btn);
            btn.onclick = (e) => {
                e.preventDefault();
                toggleFavoriteMovie(btn);
            };
        }
    });
    // Nếu auth.js ở footer chưa kịp nạp lúc bootWatchPage chạy sớm -> đồng bộ lại nút yêu thích khi DOMContentLoaded
    if (typeof authService === 'undefined' && favBtns.length > 0 && !window._aphimFavButtonsDeferredSync) {
        window._aphimFavButtonsDeferredSync = true;
        document.addEventListener('DOMContentLoaded', () => {
            favBtns.forEach(btn => { try { updateFavoriteButton(btn); } catch (_) {} });
        }, { once: true });
    }

    // Programmatically bind click and touch handlers for Safari/iOS compatibility
    const prevBtn = document.getElementById('btn-prev-episode');
    const nextBtn = document.getElementById('btn-next-episode');
    const cinemaBtn = document.getElementById('cinemaModeBtn');
    const fsBtn = document.getElementById('fullscreenBtn');

    if (prevBtn && !prevBtn.hasAttribute('data-safari-bound')) {
        prevBtn.setAttribute('data-safari-bound', 'true');
        const handlePrev = (e) => {
            e.preventDefault();
            if (typeof playPreviousEpisode === 'function') playPreviousEpisode();
        };
        prevBtn.addEventListener('click', handlePrev);
        prevBtn.addEventListener('touchend', handlePrev, { passive: false });
    }

    if (nextBtn && !nextBtn.hasAttribute('data-safari-bound')) {
        nextBtn.setAttribute('data-safari-bound', 'true');
        const handleNext = (e) => {
            e.preventDefault();
            if (typeof playNextEpisode === 'function') playNextEpisode();
        };
        nextBtn.addEventListener('click', handleNext);
        nextBtn.addEventListener('touchend', handleNext, { passive: false });
    }

    // Note: cinemaModeBtn is handled directly via onclick/toggleCinemaMode to avoid double-firing

    if (fsBtn && !fsBtn.hasAttribute('data-safari-bound')) {
        fsBtn.setAttribute('data-safari-bound', 'true');
        const handleFs = (e) => {
            e.preventDefault();
            if (typeof toggleFullscreen === 'function') toggleFullscreen();
        };
        fsBtn.addEventListener('click', handleFs);
        fsBtn.addEventListener('touchend', handleFs, { passive: false });
    }
}

// Share movie function
function shareMovie() {
    if (!currentMovie) return;

    const shareData = {
        title: currentMovie.name,
        text: `Xem phim ${currentMovie.name} (${currentMovie.year}) trên A Phim`,
        url: window.location.href
    };

    // Check if Web Share API is supported
    if (navigator.share) {
        navigator.share(shareData)
            .then(() => console.log('✅ Shared successfully'))
            .catch((error) => console.log('❌ Error sharing:', error));
    } else {
        // Fallback: Copy link to clipboard
        navigator.clipboard.writeText(window.location.href)
            .then(() => {
                alert('✅ Đã sao chép link phim vào clipboard!');
            })
            .catch(() => {
                // Show share modal with social media options
                showShareModal();
            });
    }
}

// Show share modal
function showShareModal() {
    const modal = document.createElement('div');
    modal.className = 'fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm';
    modal.innerHTML = `
        <div class="bg-surface-dark rounded-xl p-6 max-w-md w-full mx-4 border border-white/10">
            <div class="flex items-center justify-between mb-4">
                <h3 class="text-xl font-bold text-white">Chia sẻ phim</h3>
                <button onclick="this.closest('.fixed').remove()" class="text-gray-400 hover:text-white">
                    <span class="material-icons-round">close</span>
                </button>
            </div>
            <div class="mb-4">
                <p class="text-gray-300 mb-2">${currentMovie.name}</p>
                <div class="flex items-center gap-2 bg-black/40 p-3 rounded-lg">
                    <input type="text" value="${window.location.href}" 
                        class="flex-1 bg-transparent text-gray-300 text-sm outline-none" readonly />
                    <button onclick="copyShareLink()" 
                        class="px-3 py-1 bg-primary text-black font-bold rounded hover:bg-primary/90 transition-colors text-sm">
                        Sao chép
                    </button>
                </div>
            </div>
            <div class="grid grid-cols-4 gap-3">
                <button onclick="shareToFacebook()" 
                    class="flex flex-col items-center gap-2 p-3 bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors">
                    <span class="text-2xl">📘</span>
                    <span class="text-xs text-white">Facebook</span>
                </button>
                <button onclick="shareToTwitter()" 
                    class="flex flex-col items-center gap-2 p-3 bg-sky-500 hover:bg-sky-600 rounded-lg transition-colors">
                    <span class="text-2xl">🐦</span>
                    <span class="text-xs text-white">Twitter</span>
                </button>
                <button onclick="shareToTelegram()" 
                    class="flex flex-col items-center gap-2 p-3 bg-blue-500 hover:bg-blue-600 rounded-lg transition-colors">
                    <span class="text-2xl">✈️</span>
                    <span class="text-xs text-white">Telegram</span>
                </button>
                <button onclick="shareToZalo()" 
                    class="flex flex-col items-center gap-2 p-3 bg-blue-400 hover:bg-blue-500 rounded-lg transition-colors">
                    <span class="text-2xl">💬</span>
                    <span class="text-xs text-white">Zalo</span>
                </button>
            </div>
        </div>
    `;
    document.body.appendChild(modal);
}

// Copy share link
window.copyShareLink = function () {
    navigator.clipboard.writeText(window.location.href)
        .then(() => {
            alert('✅ Đã sao chép link!');
        });
};

// Share to social media
window.shareToFacebook = function () {
    const url = encodeURIComponent(window.location.href);
    window.open(`https://www.facebook.com/sharer/sharer.php?u=${url}`, '_blank');
};

window.shareToTwitter = function () {
    const url = encodeURIComponent(window.location.href);
    const text = encodeURIComponent(`Xem phim ${currentMovie.name} trên A Phim`);
    window.open(`https://twitter.com/intent/tweet?url=${url}&text=${text}`, '_blank');
};

window.shareToTelegram = function () {
    const url = encodeURIComponent(window.location.href);
    const text = encodeURIComponent(`Xem phim ${currentMovie.name}`);
    window.open(`https://t.me/share/url?url=${url}&text=${text}`, '_blank');
};

window.shareToZalo = function () {
    const url = encodeURIComponent(window.location.href);
    window.open(`https://zalo.me/share?url=${url}`, '_blank');
};

// Toggle save movie (Launch Playlist Modal)
function toggleSaveMovie(button) {
    if (!currentMovie) return;

    // Check if user is logged in
    if (typeof authService === 'undefined' || !authService || typeof authService.isLoggedIn !== 'function' || !authService.isLoggedIn()) {
        if (typeof window.showAuthModal === 'function') {
            window.showAuthModal('login');
        }
        return;
    }

    // Open standard playlist management modal
    if (typeof openPlaylistModal === 'function') {
        openPlaylistModal({
            slug: currentMovie.slug,
            name: currentMovie.name,
            thumb_url: currentMovie.thumb_url || currentMovie.poster_url,
            year: currentMovie.year
        });
    } else {
        console.error('❌ openPlaylistModal function not defined. Verify playlist-modal.js loading.');
    }
}

// Update save button UI
function updateSaveButton(button) {
    // For playlist modal, the button always triggers the prompt. 
    // Optional: we could dynamically check if it exists in ANY playlist.
    // Keeping it simple and functional as a prompt trigger.
    if (!currentMovie) return;
}

// setupActionButtons is now called directly in loadMovieAndPlay() after currentMovie is set

// Toggle favorite movie
function toggleFavoriteMovie(button) {
    if (!currentMovie) return;

    const loggedIn = (typeof authService !== 'undefined' && authService && typeof authService.isLoggedIn === 'function') ? authService.isLoggedIn() : false;
    if (!loggedIn) {
        if (typeof window.showAuthModal === 'function') {
            window.showAuthModal('login');
        } else if (typeof showAuthModal === 'function') {
            showAuthModal('login');
        } else {
            alert('Vui lòng đăng nhập để thích phim!');
        }
        return;
    }

    const targetSlug = currentMovie.slug || currentMovie.id;
    if (userService.isFavorite(targetSlug)) {
        userService.removeFromFavorites(targetSlug);
    } else {
        userService.addToFavorites(currentMovie);
    }

    // Synchronize both primary and sidebar favorite buttons
    const favBtns = [document.getElementById('favoriteMovieBtn'), document.getElementById('sidebarFavoriteMovieBtn')].filter(Boolean);
    favBtns.forEach(btn => updateFavoriteButton(btn));
}

// Update favorite button UI
function updateFavoriteButton(button) {
    if (!currentMovie || !button) return;

    const loggedIn = (typeof authService !== 'undefined' && authService && typeof authService.isLoggedIn === 'function') ? authService.isLoggedIn() : false;
    const isFav = loggedIn ? userService.isFavorite(currentMovie.slug) : false;
    const icon = button.querySelector('.material-icons-round') || button.querySelector('.material-icons-outlined');
    const svg = button.querySelector('svg');
    const textSpan = button.querySelector('.whitespace-nowrap') || button.querySelector('span:not(.material-icons-round)');

    if (isFav) {
        if (icon) {
            icon.textContent = 'favorite';
            icon.classList.remove('group-hover:text-red-400');
            icon.classList.add('text-red-500');
            icon.style.color = '#ef4444';
        }
        if (svg) {
            svg.style.color = '#ef4444';
            svg.style.stroke = '#ef4444';
            svg.style.fill = '#ef4444';
        }
        if (textSpan) {
            textSpan.textContent = 'Đã thích';
            textSpan.classList.add('text-red-500');
        }
        button.classList.add('text-red-500', 'is-favorite-active');
        button.classList.remove('text-gray-300', 'text-gray-200');
    } else {
        if (icon) {
            icon.textContent = 'favorite_border';
            icon.classList.add('group-hover:text-red-400');
            icon.classList.remove('text-red-500');
            icon.style.color = '';
        }
        if (svg) {
            svg.style.color = '';
            svg.style.stroke = 'currentColor';
            svg.style.fill = 'none';
        }
        if (textSpan) {
            textSpan.textContent = 'Yêu thích';
            textSpan.classList.remove('text-red-500');
        }
        button.classList.remove('text-red-500', 'is-favorite-active');
        button.classList.add('text-gray-200');
    }
}



// Global seek overlay delegator -> routes to static GPU overlay inside Persistent Player Shell
function showSeekOverlay(text, isRight, isMobileTouchArc) {
    if (typeof window._aphimShowSeekOverlay === 'function') {
        window._aphimShowSeekOverlay(text, isRight, Boolean(isMobileTouchArc));
    }
}

// Global changeEpisode helper to update query string parameters and transition instantly
window.changeEpisode = function (episodeSlug, opts = {}) {
    if (!currentMovie || !currentMovie.episodes || currentMovie.episodes.length === 0) return;

    // 0. Clean up any active countdown overlay, timer & leaked keydown listener
    if (window._autoNextInterval) {
        clearInterval(window._autoNextInterval);
        window._autoNextInterval = null;
    }
    if (window._autoNextKeyHandler) {
        window.removeEventListener('keydown', window._autoNextKeyHandler);
        window._autoNextKeyHandler = null;
    }
    const existingNextOverlay = document.getElementById('netflix-next-countdown');
    if (existingNextOverlay) {
        existingNextOverlay.remove();
    }

    const prevServerIndex = currentServerIndex;

    // Pause old player to prevent background sound or ghost progress events
    if (player && typeof player.pause === 'function') {
        try { player.pause(); } catch(e) {}
    }

    const normTarget = String(episodeSlug || '').replace(/^tap-/, '').trim().toLowerCase();
    const targetNum = epNumber(normTarget);
    const serverData = currentMovie.episodes[currentServerIndex]?.server_data || currentMovie.episodes[0].server_data || [];
    let foundEp = serverData.find(ep => {
        const epNum = epNumber(ep.slug) || epNumber(ep.name);
        if (targetNum !== null && epNum === targetNum) return true;
        return (ep.slug && ep.slug.replace(/^tap-/, '').trim().toLowerCase() === normTarget) ||
               (ep.name && ep.name.trim().toLowerCase() === normTarget);
    });

    if (foundEp) enrichEpisodeLinks(foundEp);
    const curQuality = foundEp ? getEpisodeQuality(foundEp) : 0;

    // 🌟 THỦ THUẬT SÁNG KIẾN: Tìm tập phim tốt nhất để phát
    // Nếu máy chủ hiện tại KHÔNG có tập này (ví dụ Tập 12) HOẶC tập ở máy chủ hiện tại bị hỏng/chặn (streamc.xyz trả 403),
    // tự động tìm máy chủ khác có tập này với chất lượng tốt nhất (link_m3u8 > embed) và chuyển sang phát NGAY LẬP TỨC
    // HOÀN TOÀN ÂM THẦM, KHÔNG PHÁT BẤT KỲ THÔNG BÁO NÀO!
    if (!foundEp || curQuality <= 1) {
        let bestCand = null;
        let bestCandServerIdx = -1;
        let bestCandQuality = -1;

        for (let sIdx = 0; sIdx < currentMovie.episodes.length; sIdx++) {
            if (sIdx === currentServerIndex && foundEp && curQuality > 1) continue;
            const s = currentMovie.episodes[sIdx];
            const cand = (s && Array.isArray(s.server_data)) ? s.server_data.find(ep => {
                const epNum = epNumber(ep.slug) || epNumber(ep.name);
                if (targetNum !== null && epNum === targetNum) return true;
                return (ep.slug && ep.slug.replace(/^tap-/, '').trim().toLowerCase() === normTarget) ||
                       (ep.name && ep.name.trim().toLowerCase() === normTarget);
            }) : null;

            if (cand) {
                enrichEpisodeLinks(cand);
                const q = getEpisodeQuality(cand);
                if (q > bestCandQuality) {
                    bestCandQuality = q;
                    bestCand = cand;
                    bestCandServerIdx = sIdx;
                }
            }
        }

        if (bestCand && (bestCandQuality > curQuality || !foundEp)) {
            _userPickedServer = true;
            currentServerIndex = bestCandServerIdx;
            window.currentServerIndex = bestCandServerIdx;
            window.requestedServerIndex = bestCandServerIdx;

            const pickedSrv = currentMovie.episodes[bestCandServerIdx];
            const pickedName = (pickedSrv?.server_name || pickedSrv?.original_server_name || '').toLowerCase();
            if (pickedName.includes('song ngữ') || pickedName.includes('song ngu') || pickedName.includes('bilingual')) {
                requestedVariant = 'song-ngu';
            } else if (pickedName.includes('thuyết minh')) {
                requestedVariant = 'thuyet-minh';
            } else if (pickedName.includes('lồng tiếng')) {
                requestedVariant = 'long-tieng';
            } else {
                requestedVariant = 'vietsub';
            }

            foundEp = bestCand;
        }
    }

    if (!foundEp) return;

    // 1. Update active state variables
    currentEpisode = foundEp;
    if (window._failedServersForEpisode) {
        window._failedServersForEpisode.clear();
    }
    if (window._failedStreamUrlsForEpisode) {
        window._failedStreamUrlsForEpisode.clear();
    }
    if (window._proxyTriedUrlsForEpisode) {
        window._proxyTriedUrlsForEpisode.clear();
    }
    if (window._directTriedUrlsForEpisode) {
        window._directTriedUrlsForEpisode.clear();
    }
    if (window._failedSongNguUrls) {
        window._failedSongNguUrls.clear();
    }
    if (window._aphimConvertV9Fallbacks && typeof window._aphimConvertV9Fallbacks.clear === 'function') {
        window._aphimConvertV9Fallbacks.clear();
    }
    window._aphimSeamlessResumeSec = 0;

    // 2. Update URL cleanly without page reload (replaceState on popstate to preserve Forward stack)
    updateWatchUrlState(currentMovie, currentEpisode, currentServerIndex, Boolean(opts && opts.skipPushState));

    // 4. Phát tập phim ngay lập tức (dọn sạch TVC nếu đang chạy + swap in-place trên Persistent Player Shell — 0ms nháy đen)
    _aphimForceCleanupTvc({ restoreAudio: true });
    _isInitializingPlayer = false;
    initializePlayer(currentEpisode);

    // 5. Update Watch History
    safeAddToHistory(currentMovie, currentEpisode.name);

    // 6. Update highlights in-place (skip rebuilding server list when server did not change!)
    if (currentServerIndex !== prevServerIndex) {
        renderServerList(currentMovie.episodes);
    }
    renderEpisodeList(currentMovie.episodes);

    // 7. Update prev/next episode navigation buttons
    updateEpisodeNavButtons();
};

// Update under-player navigation skip buttons (opacity, clickability)
function updateEpisodeNavButtons() {
    if (!currentMovie || !currentMovie.episodes || currentMovie.episodes.length === 0 || !currentEpisode) return;
    const unifiedList = (typeof getUnifiedEpisodesForDisplay === 'function')
        ? getUnifiedEpisodesForDisplay(currentMovie.episodes, currentServerIndex)
        : (currentMovie.episodes[currentServerIndex]?.server_data || currentMovie.episodes[0].server_data || []);
    const currentIndex = unifiedList.findIndex(ep => ep.slug.replace(/^tap-/, '') === currentEpisode.slug.replace(/^tap-/, ''));

    const prevBtn = document.getElementById('btn-prev-episode');
    const nextBtn = document.getElementById('btn-next-episode');

    if (prevBtn) {
        if (currentIndex <= 0) {
            prevBtn.classList.add('opacity-30', 'cursor-not-allowed', 'pointer-events-none');
            prevBtn.classList.remove('hover:text-primary');
        } else {
            prevBtn.classList.remove('opacity-30', 'cursor-not-allowed', 'pointer-events-none');
            prevBtn.classList.add('hover:text-primary');
        }
    }

    if (nextBtn) {
        if (currentIndex < 0 || currentIndex >= unifiedList.length - 1) {
            nextBtn.classList.add('opacity-30', 'cursor-not-allowed', 'pointer-events-none');
            nextBtn.classList.remove('hover:text-primary');
        } else {
            nextBtn.classList.remove('opacity-30', 'cursor-not-allowed', 'pointer-events-none');
            nextBtn.classList.add('hover:text-primary');
        }
    }
}

// Navigation skip buttons action
function playPreviousEpisode() {
    if (!currentMovie || !currentMovie.episodes || currentMovie.episodes.length === 0 || !currentEpisode) return;
    const unifiedList = (typeof getUnifiedEpisodesForDisplay === 'function')
        ? getUnifiedEpisodesForDisplay(currentMovie.episodes, currentServerIndex)
        : (currentMovie.episodes[currentServerIndex]?.server_data || currentMovie.episodes[0].server_data || []);
    const currentIndex = unifiedList.findIndex(ep => ep.slug.replace(/^tap-/, '') === currentEpisode.slug.replace(/^tap-/, ''));
    if (currentIndex > 0) {
        window.changeEpisode(unifiedList[currentIndex - 1].slug);
    }
}

function playNextEpisode() {
    if (!currentMovie || !currentMovie.episodes || currentMovie.episodes.length === 0 || !currentEpisode) return;
    const unifiedList = (typeof getUnifiedEpisodesForDisplay === 'function')
        ? getUnifiedEpisodesForDisplay(currentMovie.episodes, currentServerIndex)
        : (currentMovie.episodes[currentServerIndex]?.server_data || currentMovie.episodes[0].server_data || []);
    const currentIndex = unifiedList.findIndex(ep => ep.slug.replace(/^tap-/, '') === currentEpisode.slug.replace(/^tap-/, ''));
    if (currentIndex >= 0 && currentIndex < unifiedList.length - 1) {
        window.changeEpisode(unifiedList[currentIndex + 1].slug);
    }
}

// Autoplay next episode with a gorgeous Netflix/Apple TV+ style countdown overlay
function autoPlayNext() {
    if (!currentMovie || !currentMovie.episodes || currentMovie.episodes.length === 0 || !currentEpisode) return;
    const serverData = currentMovie.episodes[currentServerIndex]?.server_data || currentMovie.episodes[0].server_data;
    const currentIndex = serverData.findIndex(ep => ep.slug.replace(/^tap-/, '') === currentEpisode.slug.replace(/^tap-/, ''));

    // If it's the last episode, do nothing
    if (currentIndex < 0 || currentIndex >= serverData.length - 1) return;

    const nextEpisode = serverData[currentIndex + 1];
    const playerContainer = document.querySelector('.aspect-video');
    if (!playerContainer) return;

    // Check if autoNext is enabled in settings
    const isAutoNextOn = localStorage.getItem('autoNext') !== 'false';

    // Clear any existing next-countdown
    if (window._autoNextInterval) {
        clearInterval(window._autoNextInterval);
        window._autoNextInterval = null;
    }
    if (window._autoNextKeyHandler) {
        window.removeEventListener('keydown', window._autoNextKeyHandler);
        window._autoNextKeyHandler = null;
    }
    const oldOverlay = document.getElementById('netflix-next-countdown');
    if (oldOverlay) oldOverlay.remove();

    // ⚡ Mồi ngay tập kế tiếp (N+1) nếu chưa được mồi tại mốc 85%
    prewarmNextEpisode(currentEpisode);

    // Hide control bar so it doesn't clutter behind the countdown card
    const controls = document.getElementById('aphim-controls');
    if (controls) {
        controls.classList.add('aphim-controls-hidden');
        controls.style.opacity = '0';
        controls.style.visibility = 'hidden';
    }

    const overlay = document.createElement('div');
    overlay.id = 'netflix-next-countdown';
    overlay.className = 'aphim-next-overlay';

    let countdownVal = 10;
    const totalDuration = 10;
    const circumference = 2 * Math.PI * 38; // ~238.76

    const movieName = currentMovie.name || currentMovie.title || '';
    const nextEpLabel = nextEpisode.name || `Tập ${currentIndex + 2}`;

    const movieThumb = (typeof movieAPI !== 'undefined' && movieAPI.getImageURL)
        ? movieAPI.getImageURL(currentMovie.thumb_url || currentMovie.poster_url, 600, 85, true)
        : (currentMovie.thumb_url || currentMovie.poster_url || '');

    overlay.innerHTML = `
        <div class="aphim-next-backdrop-img" style="background-image: url('${movieThumb}');"></div>
        <div class="aphim-next-backdrop-vignette"></div>

        <div class="aphim-next-card" id="aphim-next-card">
            <!-- Left: Thumbnail Preview with Glowing Circular Countdown Overlay -->
            <div class="aphim-next-thumb-wrap">
                <img src="${movieThumb}" alt="${nextEpLabel}" class="aphim-next-thumb-img" onerror="this.style.opacity='0'" />
                <div class="aphim-next-thumb-overlay"></div>
                
                <!-- Countdown Ring on Thumbnail -->
                <div class="aphim-next-thumb-timer">
                    <svg class="aphim-next-timer-svg" viewBox="0 0 88 88">
                        <defs>
                            <linearGradient id="aphimCountdownGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                                <stop offset="0%" stop-color="#ffffff" />
                                <stop offset="45%" stop-color="#fcd576" />
                                <stop offset="100%" stop-color="#f59e0b" />
                            </linearGradient>
                        </defs>
                        <circle cx="44" cy="44" r="38" stroke="rgba(255, 255, 255, 0.2)" stroke-width="4.5" fill="rgba(0, 0, 0, 0.45)" />
                        <circle id="countdown-progress-bar" cx="44" cy="44" r="38" 
                                stroke="${isAutoNextOn ? 'url(#aphimCountdownGrad)' : 'rgba(252, 211, 118, 0.4)'}" 
                                stroke-width="4.5" 
                                stroke-linecap="round" 
                                fill="none" 
                                stroke-dasharray="${circumference}" 
                                stroke-dashoffset="0" 
                                style="transition: stroke-dashoffset 1s linear;"
                                transform="rotate(-90 44 44)" />
                    </svg>
                    <div class="aphim-next-timer-center">
                        ${isAutoNextOn ? `
                            <span id="countdown-number" class="aphim-next-timer-num">${countdownVal}</span>
                            <span id="countdown-unit" class="aphim-next-timer-unit">s</span>
                        ` : `
                            <div class="flex items-center justify-center text-[#fcd576]">
                                <svg class="w-5 h-5 fill-current ml-0.5 drop-shadow-[0_0_8px_rgba(252,211,118,0.8)]" viewBox="0 0 24 24"><polygon points="6 4 19 12 6 20 6 4"></polygon></svg>
                            </div>
                        `}
                    </div>
                </div>

                <div class="aphim-next-thumb-pill">
                    <span>HD</span>
                    <span>•</span>
                    <span>Vietsub</span>
                </div>
            </div>

            <!-- Right: Episode Information & Actions -->
            <div class="aphim-next-info-wrap">
                <div class="aphim-next-badge-row">
                    <div class="aphim-next-badge">
                        <svg viewBox="0 0 24 24"><polygon points="5 4 15 12 5 20 5 4"></polygon><line x1="19" y1="5" x2="19" y2="19" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"></line></svg>
                        <span>Tập tiếp theo</span>
                    </div>
                    ${isAutoNextOn ? `
                        <span class="aphim-next-status-hint">Tự động phát sau <b id="countdown-sec-text">${countdownVal}</b>s</span>
                    ` : `
                        <span class="aphim-next-status-hint">Sẵn sàng phát</span>
                    `}
                </div>

                <div class="aphim-next-titles">
                    <h3 class="aphim-next-ep-name" title="${nextEpLabel}">${nextEpLabel}</h3>
                    ${movieName ? `<div class="aphim-next-movie-name" title="${movieName}">${movieName}</div>` : ''}
                </div>

                <div class="aphim-next-actions">
                    <button type="button" id="play-now-countdown-btn" class="aphim-next-btn-play" title="Phát tập tiếp theo ngay (Enter)">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                            <polygon points="5 3 19 12 5 21 5 3"></polygon>
                        </svg>
                        <span>Phát ngay</span>
                    </button>
                    <button type="button" id="cancel-countdown-btn" class="aphim-next-btn-cancel" title="Ở lại tập này (Esc)">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                            <line x1="18" y1="6" x2="6" y2="18"></line>
                            <line x1="6" y1="6" x2="18" y2="18"></line>
                        </svg>
                        <span>Ở lại</span>
                    </button>
                </div>

                <div class="aphim-next-kbd-hint">
                    <span><span class="aphim-next-kbd">Enter</span> Phát ngay</span>
                    <span>•</span>
                    <span><span class="aphim-next-kbd">Esc</span> Ở lại</span>
                </div>
            </div>
        </div>
    `;

    playerContainer.appendChild(overlay);

    // Fade and scale in smoothly
    requestAnimationFrame(() => {
        overlay.classList.add('is-active');
    });

    const progressCircle = document.getElementById('countdown-progress-bar');
    const countdownNumber = document.getElementById('countdown-number');

    // Dismiss helper
    function dismissCountdown() {
        if (window._autoNextInterval) {
            clearInterval(window._autoNextInterval);
            window._autoNextInterval = null;
        }
        window.removeEventListener('keydown', handleKeyDown);
        if (window._autoNextKeyHandler === handleKeyDown) window._autoNextKeyHandler = null;
        overlay.classList.remove('is-active');
        setTimeout(() => {
            if (overlay.parentNode) overlay.remove();
        }, 320);
        if (typeof showControls === 'function') {
            showControls(3000);
        }
    }

    // Play next helper
    function triggerPlayNext() {
        if (window._autoNextInterval) {
            clearInterval(window._autoNextInterval);
            window._autoNextInterval = null;
        }
        window.removeEventListener('keydown', handleKeyDown);
        if (window._autoNextKeyHandler === handleKeyDown) window._autoNextKeyHandler = null;
        overlay.classList.remove('is-active');
        setTimeout(() => {
            if (overlay.parentNode) overlay.remove();
        }, 200);
        window.changeEpisode(nextEpisode.slug);
    }

    // Keyboard navigation listener (tracked globally so manual changeEpisode cleans it up too)
    function handleKeyDown(e) {
        if (e.key === 'Escape') {
            e.preventDefault();
            dismissCountdown();
        } else if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            triggerPlayNext();
        }
    }
    window._autoNextKeyHandler = handleKeyDown;
    window.addEventListener('keydown', handleKeyDown);

    // Button event listeners
    const cancelBtn = document.getElementById('cancel-countdown-btn');
    if (cancelBtn) cancelBtn.onclick = (e) => {
        e.stopPropagation();
        dismissCountdown();
    };

    const playBtn = document.getElementById('play-now-countdown-btn');
    if (playBtn) playBtn.onclick = (e) => {
        e.stopPropagation();
        triggerPlayNext();
    };

    // If autoNext is ON, start the 10-second countdown
    if (isAutoNextOn) {
        window._autoNextInterval = setInterval(() => {
            countdownVal--;
            if (countdownNumber) countdownNumber.textContent = countdownVal;
            const secText = document.getElementById('countdown-sec-text');
            if (secText) secText.textContent = countdownVal;
            if (progressCircle) {
                const offset = circumference * (1 - countdownVal / totalDuration);
                progressCircle.style.strokeDashoffset = offset;
            }

            if (countdownVal <= 0) {
                triggerPlayNext();
            }
        }, 1000);
    }
}

// =========================================================================
// 🎬 CINEMA / THEATER MODE (Rạp phim / Tắt đèn) - World-Class Standard
// =========================================================================
window.isCinemaModeActive = false;

window.toggleCinemaMode = function (forcedState) {
    const body = document.body;
    const mainPlayerBox = document.getElementById('main-player-box') || document.getElementById('player-and-controls');
    const badgeCinema = document.getElementById('badgeCinema');
    const cinemaBtn = document.getElementById('cinemaModeBtn');

    if (typeof forcedState === 'boolean') {
        window.isCinemaModeActive = forcedState;
    } else {
        window.isCinemaModeActive = !window.isCinemaModeActive;
    }

    if (window.isCinemaModeActive) {
        body.classList.add('cinema-active');

        // Update badge to ON (Green active badge)
        if (badgeCinema) {
            badgeCinema.className = 'badge-status-on';
            badgeCinema.textContent = 'ON';
        }
        if (cinemaBtn) {
            cinemaBtn.classList.add('text-amber-400', 'is-active');
        }

        // On Desktop, smooth scroll to top where player is centered in Cinema Mode. On Mobile, stay in place.
        try {
            if (window.innerWidth >= 1024) {
                window.scrollTo({ top: 0, behavior: 'smooth' });
            }
        } catch (e) {}
    } else {
        body.classList.remove('cinema-active');

        // Update badge to OFF
        if (badgeCinema) {
            badgeCinema.className = 'badge-status-off';
            badgeCinema.textContent = 'OFF';
        }
        if (cinemaBtn) {
            cinemaBtn.classList.remove('text-amber-400', 'is-active');
        }
    }
};

window.toggleBadgeCinemaMode = function () {
    window.toggleCinemaMode();
};

// Keyboard Shortcuts: 'T' (Theater/Cinema mode) and 'Escape' (Exit Cinema Mode)
document.addEventListener('keydown', (e) => {
    const activeEl = document.activeElement;
    const isInput = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.isContentEditable);
    if (isInput) return;

    if (e.key === 't' || e.key === 'T') {
        e.preventDefault();
        window.toggleCinemaMode();
    } else if (e.key === 'Escape' && window.isCinemaModeActive) {
        e.preventDefault();
        window.toggleCinemaMode(false);
    }
});

// Toggle browser Fullscreen API on player container
function __legacyToggleFullscreen_UNUSED() {
    const playerContainer = document.querySelector('.aspect-video');
    if (!playerContainer) return;

    const fsBtn = document.getElementById('fullscreenBtn');

    if (!document.fullscreenElement) {
        playerContainer.requestFullscreen().then(() => {
            if (fsBtn) {
                fsBtn.innerHTML = `
                    <span class="material-icons-round text-sm sm:text-base">fullscreen_exit</span>
                    <span>Thu nhỏ</span>
                `;
            }
        }).catch(err => {
            console.error(`Error attempting to enable full-screen mode: ${err.message}`);
        });
    } else {
        document.exitFullscreen().then(() => {
            if (fsBtn) {
                fsBtn.innerHTML = `
                    <span class="material-icons-round text-sm sm:text-base">fullscreen</span>
                    <span>Toàn màn hình</span>
                `;
            }
        });
    }
}

// Sync fullscreen Escape exit
document.addEventListener('fullscreenchange', () => {
    const fsBtn = document.getElementById('fullscreenBtn');
    if (!fsBtn) return;
    if (document.fullscreenElement) {
        fsBtn.innerHTML = `
            <span class="material-icons-round text-sm sm:text-base">fullscreen_exit</span>
            <span>Thu nhỏ</span>
        `;
    } else {
        fsBtn.innerHTML = `
            <span class="material-icons-round text-sm sm:text-base">fullscreen</span>
            <span>Toàn màn hình</span>
        `;
    }
});

// Open Modal for reporting movie error
function reportError() {
    if (typeof window.openReportModal === 'function') {
        window.openReportModal();
    } else {
        const modal = document.getElementById('reportMovieModal');
        if (modal) {
            modal.classList.remove('opacity-0', 'pointer-events-none');
        }
    }
}





// --- EVENT LISTENERS CHO TÌM KIẾM/SẮP XẾP TẬP PHIM (WATCH PAGE) ---
document.addEventListener('DOMContentLoaded', () => {
    const searchInput = document.getElementById('search-episode-input');
    const sortBtn = document.getElementById('sort-episodes-btn');

    if (searchInput) {
        searchInput.addEventListener('input', (e) => {
            window.episodeSearchTerm = e.target.value;
            if (currentMovie && currentMovie.episodes) {
                renderEpisodeList(currentMovie.episodes);
            }
        });
    }

    if (sortBtn) {
        sortBtn.addEventListener('click', () => {
            window.episodeSortOrder = window.episodeSortOrder === 'asc' ? 'desc' : 'asc';
            if (currentMovie && currentMovie.episodes) {
                renderEpisodeList(currentMovie.episodes);
            }
        });
    }
});
const style = document.createElement('style');
style.innerHTML = '#mpbFs, #mab-fs, #fullscreenBtn { display: none !important; }';
document.head.appendChild(style);


// =========================================================================
// 🎦 COLLAPSE SIDEBAR & EXPAND PLAYER FULL-WIDTH (HÌNH SỐ 1)
// =========================================================================
window.isSidebarCollapsed = false;

window.toggleSidebarCollapse = function (forceState) {
    const grid = document.getElementById('watch-main-grid');
    const dockBtn = document.getElementById('aphim-restore-sidebar-dock');
    const topText = document.getElementById('topExpandBtnText');
    const topBtn = document.getElementById('btnTopToggleSidebar');
    if (!grid) return;

    if (typeof forceState === 'boolean') {
        window.isSidebarCollapsed = forceState;
    } else {
        window.isSidebarCollapsed = !grid.classList.contains('aphim-sidebar-collapsed');
    }

    grid.classList.toggle('aphim-sidebar-collapsed', window.isSidebarCollapsed);
    if (document.body) {
        document.body.classList.toggle('aphim-sidebar-is-collapsed', window.isSidebarCollapsed);
    }

    try {
        localStorage.setItem('aphim_sidebar_collapsed', window.isSidebarCollapsed ? 'true' : 'false');
    } catch (e) {}

    if (dockBtn) {
        dockBtn.classList.toggle('hidden', !window.isSidebarCollapsed);
        dockBtn.style.setProperty('display', window.isSidebarCollapsed ? 'inline-flex' : 'none', 'important');
    }
    if (topText) {
        topText.textContent = window.isSidebarCollapsed ? 'Hiện ô thông tin' : 'Mở rộng màn chiếu';
    }
    if (topBtn) {
        topBtn.classList.toggle('is-active', window.isSidebarCollapsed);
        topBtn.title = window.isSidebarCollapsed ? 'Thu nhỏ lại & hiện ô thông tin bên phải' : 'Thu gọn ô bên phải & mở rộng màn chiếu';
    }

    // Trigger video player responsive metrics update
    setTimeout(() => {
        window.dispatchEvent(new Event('resize'));
    }, 150);
};

// Tự động khôi phục trạng thái từ localStorage khi tải trang
if (typeof document !== 'undefined') {
    const initSidebarState = () => {
        try {
            const dockBtn = document.getElementById('aphim-restore-sidebar-dock');
            if (localStorage.getItem('aphim_sidebar_collapsed') === 'true') {
                window.toggleSidebarCollapse(true);
            } else {
                if (dockBtn) {
                    dockBtn.classList.add('hidden');
                    dockBtn.style.setProperty('display', 'none', 'important');
                }
            }
        } catch (e) {}
    };
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initSidebarState);
    } else {
        initSidebarState();
    }
}

// ============================================================================
// NÚT PING HTTP / SONG NGỮ TRÊN MOBILE (Danh sách tập)
// - Nếu máy chủ hiện tại là Song Ngữ: hiển thị icon + chữ "Song Ngữ" (màu vàng)
// - Nếu không: hiển thị "Ping HTTP" (màu trắng)
// - Khi ấn vào: nếu là song ngữ → mở menu chọn phụ đề; nếu không → mở modal Ping HTTP
// ============================================================================

let subtitlePanelOpen = false;
let subtitleLoading = false;
let selectedSubtitleLang = localStorage.getItem('aphim_selected_subtitle_lang') || 'Tiếng Việt';

function isCurrentServerSongNgu() {
    if (requestedVariant === 'song-ngu') return true;
    if (!currentMovie || !currentMovie.episodes) return false;
    const srv = currentMovie.episodes[currentServerIndex];
    if (!srv) return false;
    const raw = String((srv.original_server_name || srv.server_name || '') || '').toLowerCase();
    return raw.includes('song ngữ') || raw.includes('song ngu') || raw.includes('bilingual');
}

// 🛡️ Kiểm tra phim / tập hiện tại có hỗ trợ Song Ngữ không (để ẩn/hiện nút mobile)
function checkMovieHasSongNgu() {
    if (requestedVariant === 'song-ngu') return true;
    if (currentMovie) {
        const catList = currentMovie.categories || [];
        const isBilingualCat = catList.some(c => (typeof c === 'string' ? c : (c.name || c.slug || '')).toLowerCase().includes('song ngữ'));
        if (isBilingualCat) return true;
        if ((currentMovie.lang || '').toLowerCase().includes('song ngữ')) return true;
        if ((currentMovie.name || '').toLowerCase().includes('song ngữ')) return true;
        if (Array.isArray(currentMovie.episodes)) {
            const hasSnServer = currentMovie.episodes.some(e => {
                const n = (e.server_name || e.original_server_name || '').toLowerCase();
                return n.includes('song ngữ') || n.includes('song ngu') || n.includes('bilingual');
            });
            if (hasSnServer) return true;
        }
    }
    if (typeof isCurrentServerSongNgu === 'function' && isCurrentServerSongNgu()) return true;
    if (currentEpisode && Array.isArray(currentEpisode.subtitles) && currentEpisode.subtitles.length > 0) return true;
    if (currentEpisode && Array.isArray(currentEpisode.subTracks) && currentEpisode.subTracks.length > 0) return true;
    return false;
}
window.checkMovieHasSongNgu = checkMovieHasSongNgu;

// ⚡ Ẩn/Hiện nút Song Ngữ trên mobile: Chỉ hiện ở những phim có Song Ngữ
function updateMobileSongNguVisibility() {
    const btn = document.getElementById('btnMobileSongNgu');
    if (!btn) return;
    const isMobile = window.innerWidth <= 1024;
    const hasSongNgu = checkMovieHasSongNgu();
    if (isMobile && hasSongNgu) {
        btn.classList.remove('hidden-song-ngu');
        btn.style.setProperty('display', 'inline-flex', 'important');
    } else {
        btn.classList.add('hidden-song-ngu');
        btn.style.setProperty('display', 'none', 'important');
    }
}
window.updateMobileSongNguVisibility = updateMobileSongNguVisibility;

// ⚡ Xử lý khi ấn nút Song Ngữ trên mobile: Mở menu tinh chỉnh phụ đề như trên Desktop
window.handleMobileSongNguClick = function (e) {
    if (e) {
        e.preventDefault();
        e.stopPropagation();
    }
    if (typeof window._openAphimSubModal === 'function') {
        window._openAphimSubModal(e);
        return;
    }
    const modal = document.getElementById('aphim-sub-modal');
    if (modal) {
        const btnCc = document.getElementById('aphim-btn-cc');
        if (btnCc) {
            btnCc.click();
            return;
        }
    }
    if (typeof window.startActualPlayback === 'function') {
        window.startActualPlayback();
        setTimeout(() => {
            if (typeof window._openAphimSubModal === 'function') {
                window._openAphimSubModal();
            } else {
                const b = document.getElementById('aphim-btn-cc');
                if (b) b.click();
            }
        }, 500);
    }
};

function setBtnLoading(btn, loading) {
    if (!btn) return;
    subtitleLoading = loading;
    const text = document.getElementById('pingOrSongNguText');
    if (loading) {
        if (text) text.textContent = 'Đang tải...';
        btn.style.opacity = '0.85';
        btn.style.pointerEvents = 'none';
    } else {
        if (text) text.textContent = 'Song Ngữ';
        btn.style.opacity = '1';
        btn.style.pointerEvents = 'auto';
    }
}

function updatePingOrSongNguBtn() {
    const btn = document.getElementById('btnPingOrSongNgu');
    if (!btn) return;
    const isSN = isCurrentServerSongNgu();
    const isMobile = window.innerWidth <= 1024;
    const icon = document.getElementById('pingOrSongNguIcon');
    const text = document.getElementById('pingOrSongNguText');

    // Desktop: nút luôn hiện "Ping HTTP", không đổi dù đang xem Song Ngữ
    // Mobile:  nút đổi thành "Song Ngữ" (vàng) khi đang ở server Song Ngữ
    if (isSN && isMobile) {
        btn.dataset.mode = 'songngu';
        btn.title = 'Chọn ngôn ngữ phụ đề Song Ngữ';
        btn.style.background = 'linear-gradient(135deg, #fbbf24 0%, #f59e0b 100%) !important';
        btn.style.color = '#18181b !important';
        if (icon) { icon.style.stroke = '#18181b !important'; icon.style.color = '#18181b !important'; }
        if (text) { text.textContent = subtitleLoading ? 'Đang tải...' : 'Song Ngữ'; text.style.color = '#18181b !important'; text.style.fontWeight = '800 !important'; }
    } else {
        btn.dataset.mode = 'ping';
        btn.title = 'Kiểm tra độ trễ mạng từng máy chủ';
        btn.style.background = 'rgba(255,255,255,0.08) !important';
        btn.style.color = '#e2e8f0 !important';
        if (icon) { icon.style.stroke = '#e2e8f0 !important'; icon.style.color = '#e2e8f0 !important'; }
        if (text) { text.textContent = 'Ping HTTP'; text.style.color = '#e2e8f0 !important'; text.style.fontWeight = '700 !important'; }
    }
}

window.handlePingOrSongNguBtn = function (btn, event) {
    if (event) event.stopPropagation();
    if (btn.dataset.mode === 'songngu') {
        const isMobile = window.innerWidth <= 1024;
        if (isMobile) {
            // ── MOBILE: mở panel inline bên dưới video ──
            setBtnLoading(btn, true);
            updatePingOrSongNguBtn();
            setTimeout(() => {
                setBtnLoading(btn, false);
                openMobileSubtitleInlinePanel();
            }, 400);
        } else {
            // ── DESKTOP: mở popup phụ đề như cũ ──
            setBtnLoading(btn, true);
            updatePingOrSongNguBtn();
            setTimeout(() => {
                setBtnLoading(btn, false);
                openSubtitlePanel(btn);
            }, 900);
        }
    } else {
        openServerPingModal(btn, event);
    }
};

// ─────────────────────────────────────────────────────────────────────────────
// MOBILE SUBTITLE INLINE PANEL
// Mở panel inline bên dưới video (chỉ trên mobile <= 1024px)
// ─────────────────────────────────────────────────────────────────────────────
(function injectMobileSubtitlePanelCSS() {
    if (document.getElementById('_aphim_mobile_sub_panel_css')) return;
    const style = document.createElement('style');
    style.id = '_aphim_mobile_sub_panel_css';
    style.textContent = [
        '#mobile-subtitle-inline-panel {',
        '  background: #12141c;',
        '  border: 1px solid rgba(255,255,255,0.12);',
        '  border-radius: 16px;',
        '  padding: 16px;',
        '  margin: 0 0 12px 0;',
        '  animation: aphimSubPanelIn 0.22s cubic-bezier(0.4,0,0.2,1);',
        '}',
        '@keyframes aphimSubPanelIn {',
        '  from { opacity: 0; transform: translateY(-8px); }',
        '  to   { opacity: 1; transform: translateY(0); }',
        '}',
        '#mobile-subtitle-inline-panel .msip-header {',
        '  display: flex;',
        '  align-items: center;',
        '  justify-content: space-between;',
        '  margin-bottom: 14px;',
        '}',
        '#mobile-subtitle-inline-panel .msip-title {',
        '  display: flex;',
        '  align-items: center;',
        '  gap: 6px;',
        '  color: #fcd576;',
        '  font-weight: 800;',
        '  font-size: 15px;',
        '}',
        '#mobile-subtitle-inline-panel .msip-close-x {',
        '  background: rgba(255,255,255,0.08);',
        '  border: none;',
        '  border-radius: 8px;',
        '  color: #94a3b8;',
        '  width: 30px;',
        '  height: 30px;',
        '  display: flex;',
        '  align-items: center;',
        '  justify-content: center;',
        '  cursor: pointer;',
        '  font-size: 16px;',
        '  transition: background 0.15s;',
        '}',
        '#mobile-subtitle-inline-panel .msip-close-x:active { background: rgba(255,255,255,0.14); }',
        '#mobile-subtitle-inline-panel .msip-mode-row {',
        '  display: flex;',
        '  align-items: center;',
        '  gap: 6px;',
        '  margin-bottom: 14px;',
        '  background: rgba(255,255,255,0.05);',
        '  border-radius: 10px;',
        '  padding: 4px;',
        '}',
        '#mobile-subtitle-inline-panel .msip-pill {',
        '  flex: 1;',
        '  background: transparent;',
        '  border: none;',
        '  border-radius: 7px;',
        '  color: #94a3b8;',
        '  font-size: 13px;',
        '  font-weight: 700;',
        '  padding: 7px 4px;',
        '  cursor: pointer;',
        '  text-align: center;',
        '  transition: all 0.18s;',
        '}',
        '#mobile-subtitle-inline-panel .msip-pill.active {',
        '  background: #fff;',
        '  color: #18181b;',
        '}',
        '#mobile-subtitle-inline-panel .msip-lang-label {',
        '  font-size: 11px;',
        '  font-weight: 700;',
        '  color: #64748b;',
        '  letter-spacing: 0.08em;',
        '  text-transform: uppercase;',
        '  margin-bottom: 8px;',
        '}',
        '#mobile-subtitle-inline-panel .msip-lang-list {',
        '  display: flex;',
        '  flex-direction: column;',
        '  gap: 6px;',
        '  margin-bottom: 14px;',
        '  max-height: 220px;',
        '  overflow-y: auto;',
        '}',
        '#mobile-subtitle-inline-panel .msip-lang-btn {',
        '  display: flex;',
        '  align-items: center;',
        '  justify-content: space-between;',
        '  background: rgba(255,255,255,0.05);',
        '  border: 1px solid rgba(255,255,255,0.1);',
        '  border-radius: 10px;',
        '  padding: 10px 14px;',
        '  color: #fff;',
        '  font-size: 14px;',
        '  font-weight: 600;',
        '  cursor: pointer;',
        '  transition: all 0.15s;',
        '  text-align: left;',
        '  width: 100%;',
        '}',
        '#mobile-subtitle-inline-panel .msip-lang-btn.selected {',
        '  border-color: #fcd576;',
        '  background: rgba(252,213,118,0.1);',
        '}',
        '#mobile-subtitle-inline-panel .msip-lang-btn .msip-lang-check {',
        '  color: #fcd576;',
        '  font-size: 16px;',
        '  font-weight: 900;',
        '}',
        '#mobile-subtitle-inline-panel .msip-close-btn {',
        '  width: 100%;',
        '  background: #fbbf24;',
        '  border: none;',
        '  border-radius: 10px;',
        '  color: #18181b;',
        '  font-size: 14px;',
        '  font-weight: 800;',
        '  padding: 13px;',
        '  cursor: pointer;',
        '  transition: background 0.15s;',
        '  letter-spacing: 0.01em;',
        '  box-shadow: 0 0 14px rgba(251,191,36,0.35);',
        '}',
        '#mobile-subtitle-inline-panel .msip-close-btn:active { background: #f59e0b; }',
    ].join('\n');
    document.head.appendChild(style);
})();

function _getMsipSubtitleMode() {
    return localStorage.getItem('aphim_subtitle_on') || 'on';
}

function _getMsipCurrentLang() {
    return localStorage.getItem('aphim_selected_subtitle_lang') || 'Tiếng Việt';
}

function _getAvailableSubtitles() {
    // Lấy từ currentEpisode.subtitles nếu có
    if (currentEpisode && Array.isArray(currentEpisode.subtitles) && currentEpisode.subtitles.length > 0) {
        return currentEpisode.subtitles;
    }
    // Fallback: lấy từ server hiện tại
    if (currentMovie && Array.isArray(currentMovie.episodes)) {
        const srv = currentMovie.episodes[currentServerIndex];
        if (srv && Array.isArray(srv.server_data)) {
            const ep = srv.server_data[0];
            if (ep && Array.isArray(ep.subtitles) && ep.subtitles.length > 0) return ep.subtitles;
        }
    }
    return [];
}

function _getLangDisplayName(sub) {
    if (!sub) return '';
    if (sub.label) return sub.label;
    const langMap = {
        'vi': 'Tiếng Việt', 'viet': 'Tiếng Việt',
        'en': 'Tiếng Anh', 'eng': 'Tiếng Anh',
        'ko': 'Tiếng Hàn', 'kr': 'Tiếng Hàn',
        'zh': 'Tiếng Trung', 'cn': 'Tiếng Trung', 'zhs': 'Tiếng Trung (Giản)', 'zht': 'Tiếng Trung (Phồn)',
        'ja': 'Tiếng Nhật', 'jp': 'Tiếng Nhật',
        'th': 'Tiếng Thái',
        'id': 'Tiếng Indonesia',
        'fr': 'Tiếng Pháp',
        'de': 'Tiếng Đức',
        'es': 'Tiếng Tây Ban Nha',
        'pt': 'Tiếng Bồ Đào Nha',
        'ru': 'Tiếng Nga',
        'ar': 'Tiếng Ả Rập',
        'ms': 'Tiếng Mã Lai',
        'tl': 'Tiếng Philippines',
        'hi': 'Tiếng Hindi',
    };
    return langMap[(sub.language || '').toLowerCase()] || sub.language || 'Không rõ';
}

function openMobileSubtitleInlinePanel() {
    const panel = document.getElementById('mobile-subtitle-inline-panel');
    if (!panel) return;

    // Toggle: nếu đang mở thì đóng lại
    if (panel.style.display !== 'none') {
        panel.style.display = 'none';
        panel.setAttribute('aria-hidden', 'true');
        return;
    }

    const subtitles = _getAvailableSubtitles();
    const currentMode = _getMsipSubtitleMode();
    const currentLang = _getMsipCurrentLang();

    // Build HTML
    const modeLabels = { 'on': 'Bật', 'songngu': 'Song ngữ', 'off': 'Tắt' };
    const modes = ['on', 'songngu', 'off'];
    const pillsHtml = modes.map(m =>
        '<button type="button" class="msip-pill' + (currentMode === m ? ' active' : '') +
        '" onclick="window._msipSetMode(\'' + m + '\', this)">' + modeLabels[m] + '</button>'
    ).join('');

    let langListHtml = '';
    if (subtitles.length > 0) {
        langListHtml = '<div class="msip-lang-label">Ngôn ngữ</div><div class="msip-lang-list">';
        subtitles.forEach(function(sub) {
            const name = _getLangDisplayName(sub);
            const isSelected = (name === currentLang) || (sub.language && currentLang.toLowerCase().includes(sub.language.toLowerCase()));
            langListHtml += '<button type="button" class="msip-lang-btn' + (isSelected ? ' selected' : '') +
                '" onclick="window._msipSelectLang(\'' + name.replace(/'/g, "\\'") + '\', this, \'' + (sub.language || '').replace(/'/g, "\\'") + '\')">' +
                '<span>' + name + '</span>' +
                (isSelected ? '<span class="msip-lang-check">✓</span>' : '<span style="color:#64748b;font-size:12px;">Phụ đề</span>') +
                '</button>';
        });
        langListHtml += '</div>';
    } else {
        langListHtml = '<div style="color:#64748b;font-size:13px;padding:8px 0 12px;">Không có phụ đề cho tập này.</div>';
    }

    panel.innerHTML =
        '<div class="msip-header">' +
            '<div class="msip-title">' +
                '<span class="material-icons-round" style="font-size:18px;">closed_caption</span>' +
                '<span>Phụ đề</span>' +
            '</div>' +
            '<button type="button" class="msip-close-x" onclick="window.closeMobileSubtitleInlinePanel()" aria-label="Đóng">✕</button>' +
        '</div>' +
        '<div class="msip-mode-row">' + pillsHtml + '</div>' +
        langListHtml +
        '<button type="button" class="msip-close-btn" onclick="window.closeMobileSubtitleInlinePanel()">Đóng bảng phụ đề</button>';

    panel.style.display = 'block';
    panel.removeAttribute('aria-hidden');

    // Scroll nhẹ xuống để panel hiện ra
    setTimeout(() => {
        panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 50);
}

window.closeMobileSubtitleInlinePanel = function () {
    const panel = document.getElementById('mobile-subtitle-inline-panel');
    if (!panel) return;
    panel.style.animation = 'none';
    panel.style.opacity = '0';
    panel.style.transform = 'translateY(-6px)';
    panel.style.transition = 'opacity 0.18s, transform 0.18s';
    setTimeout(() => {
        panel.style.display = 'none';
        panel.style.opacity = '';
        panel.style.transform = '';
        panel.style.transition = '';
        panel.style.animation = '';
    }, 180);
};

window._msipSetMode = function (mode, btnEl) {
    // Cập nhật pills UI
    const panel = document.getElementById('mobile-subtitle-inline-panel');
    if (panel) {
        panel.querySelectorAll('.msip-pill').forEach(function(b) { b.classList.remove('active'); });
        if (btnEl) btnEl.classList.add('active');
    }
    // Map mode pill -> aphim_sub_custom_config mode
    const cfgMode = (mode === 'songngu') ? 'dual' : (mode === 'off' ? 'off' : 'on');
    // Lưu vào localStorage
    localStorage.setItem('aphim_subtitle_on', mode);
    try {
        const rawCfg = localStorage.getItem('aphim_sub_custom_config');
        const cfg = rawCfg ? JSON.parse(rawCfg) : {};
        cfg.mode = cfgMode;
        localStorage.setItem('aphim_sub_custom_config', JSON.stringify(cfg));
        window._aphimSubConfigCache = null; // Buộc re-read lần tiếp theo
    } catch(e) {}
    showSubtitleToast(mode === 'off' ? 'Tắt phụ đề' : (mode === 'songngu' ? 'Bật Song ngữ' : 'Bật phụ đề'));
};

window._msipSelectLang = function (langName, btnEl, langCode) {
    selectedSubtitleLang = langName;
    try { localStorage.setItem('aphim_selected_subtitle_lang', langName); } catch(e) {}
    // Cập nhật UI
    const panel = document.getElementById('mobile-subtitle-inline-panel');
    if (panel) {
        panel.querySelectorAll('.msip-lang-btn').forEach(function(b) {
            b.classList.remove('selected');
            const checkEl = b.querySelector('span:last-child');
            if (checkEl) {
                checkEl.className = '';
                checkEl.style.cssText = 'color:#64748b;font-size:12px;';
                checkEl.textContent = 'Phụ đề';
            }
        });
        if (btnEl) {
            btnEl.classList.add('selected');
            const checkSpan = btnEl.querySelector('span:last-child');
            if (checkSpan) {
                checkSpan.className = 'msip-lang-check';
                checkSpan.style.cssText = '';
                checkSpan.textContent = '✓';
            }
        }
    }
    // Dùng _aphimSwitchSubLanguage để switch ngôn ngữ chính xác với hệ thống song ngữ
    if (langCode && typeof window._aphimSwitchSubLanguage === 'function') {
        window._aphimSwitchSubLanguage(langCode, true); // isTop = true: đổi phụ đề dòng 1 (Việt)
    }
    showSubtitleToast('Đã chọn: ' + langName);
    // Đóng panel sau 0.6s
    setTimeout(function() { window.closeMobileSubtitleInlinePanel(); }, 600);
};

function openSubtitlePanel(btn) {
    const existing = document.getElementById('subtitlePanel');
    if (existing) { existing.remove(); subtitlePanelOpen = false; return; }
    const rect = btn ? btn.getBoundingClientRect() : null;
    const panel = document.createElement('div');
    panel.id = 'subtitlePanel';
    panel.style.cssText = 'display: flex; position: fixed !important; z-index: 999999 !important; background: transparent !important; padding: 0 !important; top: ' + (rect ? rect.bottom + 10 : 130) + 'px; left: ' + (rect ? Math.max(8, rect.left - 4) : 16) + 'px; width: 290px; max-width: calc(100vw - 32px); font-family: inherit;';
    panel.className = 'opacity-0 transition-opacity duration-200';
    panel.onclick = function(e) { if (e.target === panel) closeSubtitlePanel(); };
    const subtitleIsOn = localStorage.getItem('aphim_subtitle_on') !== 'false';
    panel.innerHTML = '<div class="bg-[#161822] border border-white/15 rounded-2xl p-3 shadow-2xl transform scale-95 transition-transform duration-200" onclick="event.stopPropagation()">' +
        '<div class="flex items-center justify-between border-b border-white/10 pb-2 mb-3">' +
        '<div class="flex items-center gap-1.5 text-[#fcd576] font-bold text-sm"><span class="material-icons-round text-lg text-[#f59e0b]">closed_caption</span><span>Phụ đề</span></div>' +
        '<button type="button" onclick="closeSubtitlePanel()" class="text-gray-400 hover:text-white p-1 transition-colors rounded-lg hover:bg-white/10 flex items-center justify-center" aria-label="Đóng"><span class="material-icons-round text-lg">close</span></button>' +
        '</div>' +
        '<div class="space-y-2 mb-3">' +
        '<div class="text-xs text-gray-500 uppercase tracking-wider font-bold mb-1">Trạng thái</div>' +
        '<div class="grid grid-cols-3 gap-1">' +
        '<button type="button" onclick="setSubtitleToggle(\'off\', this)" id="subToggleOff" class="subtitle-toggle-opt bg-[#1e2230] border border-white/15 rounded-lg px-2 py-1.5 text-center text-xs font-medium transition-all cursor-pointer ' + (subtitleIsOn === false ? 'border-[#fcd576] bg-[#fcd576]/10 text-[#fcd576]' : 'text-gray-400') + '">Bật</button>' +
        '<button type="button" onclick="setSubtitleToggle(\'songngu\', this)" id="subToggleSongNgu" class="subtitle-toggle-opt bg-[#1e2230] border border-white/15 rounded-lg px-2 py-1.5 text-center text-xs font-medium transition-all cursor-pointer ' + (subtitleIsOn === 'songngu' ? 'border-[#fcd576] bg-[#fcd576]/10 text-[#fcd576]' : 'text-gray-400') + '">Song ngữ</button>' +
        '<button type="button" onclick="setSubtitleToggle(\'off\', this)" id="subToggleOffAlt" class="subtitle-toggle-opt bg-[#1e2230] border border-white/15 rounded-lg px-2 py-1.5 text-center text-xs font-medium transition-all cursor-pointer ' + (subtitleIsOn === false ? 'border-[#fcd576] bg-[#fcd576]/10 text-[#fcd576]' : 'text-gray-400') + '">Tắt</button>' +
        '</div>' +
        '</div>' +
        '<div class="text-xs text-gray-500 uppercase tracking-wider font-bold mb-1">Ngôn ngữ</div>' +
        '<div class="space-y-1 mb-3">' +
        '<button type="button" onclick="selectSubtitleLang(\'Tiếng Việt\', this)" class="subtitle-lang-opt w-full bg-[#1e2230] border border-white/15 rounded-xl px-3 py-2 text-left flex items-center justify-between outline-none focus:border-[#fcd576] transition-all cursor-pointer text-sm ' + (selectedSubtitleLang === 'Tiếng Việt' ? 'border-[#fcd576] bg-[#fcd576]/10' : '') + '"><span class="text-white font-semibold">Tiếng Việt</span>' + (selectedSubtitleLang === 'Tiếng Việt' ? '<span class="text-[#fcd576] font-bold">✓</span>' : '<span class="text-gray-500">Phụ đề chính</span>') + '</button>' +
        '<button type="button" onclick="selectSubtitleLang(\'Tiếng Anh\', this)" class="subtitle-lang-opt w-full bg-[#1e2230] border border-white/15 rounded-xl px-3 py-2 text-left flex items-center justify-between outline-none focus:border-[#fcd576] transition-all cursor-pointer text-sm ' + (selectedSubtitleLang === 'Tiếng Anh' ? 'border-[#fcd576] bg-[#fcd576]/10' : '') + '"><span class="text-white font-semibold">Tiếng Anh</span>' + (selectedSubtitleLang === 'Tiếng Anh' ? '<span class="text-[#fcd576] font-bold">✓</span>' : '<span class="text-gray-500">Phụ đề tiếng Anh</span>') + '</button>' +
        '<button type="button" onclick="selectSubtitleLang(\'Tiếng Indonesia\', this)" class="subtitle-lang-opt w-full bg-[#1e2230] border border-white/15 rounded-xl px-3 py-2 text-left flex items-center justify-between outline-none focus:border-[#fcd576] transition-all cursor-pointer text-sm ' + (selectedSubtitleLang === 'Tiếng Indonesia' ? 'border-[#fcd576] bg-[#fcd576]/10' : '') + '"><span class="text-white font-semibold">Tiếng Indonesia</span>' + (selectedSubtitleLang === 'Tiếng Indonesia' ? '<span class="text-[#fcd576] font-bold">✓</span>' : '<span class="text-gray-500">Phụ đề Indonesia</span>') + '</button>' +
        '</div>' +
        '<div class="pt-2 border-t border-white/10">' +
        '<button type="button" onclick="closeSubtitlePanel()" class="w-full bg-[#fbbf24] hover:bg-[#f59e0b] text-[#18181b] text-center py-2.5 rounded-lg font-bold transition-all shadow-[0_0_12px_rgba(251,191,36,0.4)]">Đóng bảng phụ đề</button>' +
        '</div>' +
        '</div>';
    document.body.appendChild(panel);
    subtitlePanelOpen = true;
    requestAnimationFrame(() => {
        panel.classList.remove('opacity-0');
        const card = panel.querySelector('.bg-[#161822]');
        if (card) { card.classList.remove('scale-95'); card.classList.add('scale-100'); }
    });
}

window.closeSubtitlePanel = function () {
    const panel = document.getElementById('subtitlePanel');
    if (!panel) return;
    panel.classList.add('opacity-0');
    setTimeout(() => { panel.remove(); subtitlePanelOpen = false; }, 200);
};

window.setSubtitleToggle = function (mode, btnEl) {
    localStorage.setItem('aphim_subtitle_on', mode);
    ['off', 'songngu'].forEach(m => {
        const b = document.getElementById('subToggle' + (m === 'off' ? 'Off' : 'SongNgu'));
        const b2 = document.getElementById('subToggleOffAlt');
        [b, b2].filter(Boolean).forEach(t => {
            if (m === 'off') {
                t.classList.remove('border-[#fcd576]', 'bg-[#fcd576]/10', 'text-[#fcd576]');
                t.classList.add('text-gray-400');
            } else if (t.id === 'subToggleSongNgu' && m === 'songngu') {
                t.classList.remove('text-gray-400');
                t.classList.add('border-[#fcd576]', 'bg-[#fcd576]/10', 'text-[#fcd576]');
            }
        });
    });
    if (mode === 'off') {
        const b = document.getElementById('subToggleOff');
        const b2 = document.getElementById('subToggleOffAlt');
        [b, b2].filter(Boolean).forEach(t => {
            t.classList.remove('text-gray-400');
            t.classList.add('border-[#fcd576]', 'bg-[#fcd576]/10', 'text-[#fcd576]');
        });
    }
    applySubtitleToVideo(mode, selectedSubtitleLang);
    showSubtitleToast(mode === 'off' ? 'Tắt phụ đề' : 'Bật phụ đề ' + selectedSubtitleLang);
};

window.selectSubtitleLang = function (lang, btnEl) {
    selectedSubtitleLang = lang;
    try { localStorage.setItem('aphim_selected_subtitle_lang', lang); } catch(e) {}
    document.querySelectorAll('.subtitle-lang-opt').forEach(b => {
        b.classList.remove('border-[#fcd576]', 'bg-[#fcd576]/10');
        const check = b.querySelector('span:last-child');
        if (check && !check.classList.contains('text-gray-500')) { check.classList.remove('text-[#fcd576]', 'font-bold'); check.classList.add('text-gray-500'); }
    });
    if (btnEl) {
        btnEl.classList.add('border-[#fcd576]', 'bg-[#fcd576]/10');
        const check = btnEl.querySelector('span:last-child');
        if (check) { check.classList.remove('text-gray-500'); check.classList.add('text-[#fcd576]', 'font-bold'); check.textContent = '✓'; }
    }
    const mode = localStorage.getItem('aphim_subtitle_on') || 'songngu';
    applySubtitleToVideo(mode, lang);
    showSubtitleToast('Đã chọn phụ đề: ' + lang);
    closeSubtitlePanel();
};

function applySubtitleToVideo(mode, lang) {
    if (mode === 'off') {
        document.querySelectorAll('video').forEach(v => { v.textTracks && Array.from(v.textTracks).forEach(t => { t.mode = 'disabled'; }); });
        return;
    }
    const vEl = document.getElementById('videoPlayer') || document.querySelector('video');
    if (!vEl) return;
    if (vEl.textTracks) {
        Array.from(vEl.textTracks).forEach(t => {
            const name = String(t.label || t.language || '').toLowerCase();
            if (lang.startsWith('Tiếng Việt') && (name.includes('vi') || name.includes('viet'))) { t.mode = 'showing'; }
            else if (lang.startsWith('Tiếng Anh') && (name.includes('en') || name.includes('anh'))) { t.mode = 'showing'; }
            else if (lang.startsWith('Tiếng Indonesia') && (name.includes('id') || name.includes('indonesia'))) { t.mode = 'showing'; }
            else { t.mode = 'disabled'; }
        });
    }
}

function showSubtitleToast(msg) {
    const old = document.getElementById('subtitleToast');
    if (old) old.remove();
    const toast = document.createElement('div');
    toast.id = 'subtitleToast';
    toast.style.cssText = 'position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%); background: #18181b; border: 1px solid #fcd576; color: #ffffff; padding: 10px 18px; border-radius: 8px; font-size: 13px; font-weight: 600; z-index: 100000; box-shadow: 0 4px 12px rgba(0,0,0,0.5); pointer-events: none; opacity: 0; transition: opacity 0.2s;';
    toast.textContent = msg;
    document.body.appendChild(toast);
    requestAnimationFrame(() => { toast.style.opacity = '1'; });
    setTimeout(() => { toast.style.opacity = '0'; setTimeout(() => toast.remove(), 200); }, 1600);
}

const _origChangeServer = window.changeServer;
window.changeServer = function (index) {
    _origChangeServer.call(this, index);
    updatePingOrSongNguBtn();
    if (typeof updateMobileSongNguVisibility === 'function') updateMobileSongNguVisibility();
};

if (typeof document !== 'undefined') {
    const syncSongNguAndPingButtons = () => {
        updatePingOrSongNguBtn();
        if (typeof updateMobileSongNguVisibility === 'function') updateMobileSongNguVisibility();
    };
    const initPingOrSongNguBtn = () => {
        syncSongNguAndPingButtons();
        if (!window._aphimSongNguEventSyncBound) {
            window._aphimSongNguEventSyncBound = true;
            window.addEventListener('aphim:serversUpdated', syncSongNguAndPingButtons);
            window.addEventListener('aphim:playerReady', syncSongNguAndPingButtons);
        }
    };
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            bootWatchPage();
            initPingOrSongNguBtn();
        }, { once: true });
    } else {
        // ⚡ Chạy tức thì khi DOM đã parse xong (defer scripts có readyState === 'interactive'), sau khi mọi top-level const/let đã khởi tạo, không chờ 19 footer scripts!
        bootWatchPage();
        initPingOrSongNguBtn();
    }
}
