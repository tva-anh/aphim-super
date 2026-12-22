/**
 * lib/indexnow.service.js
 * High-Speed Automated IndexNow Engine for APhim Super (https://aphim.store)
 * Supports Bing, Yandex, Seznam, Naver & IndexNow partners without blocking requests.
 */

const axios = require('axios');

const INDEXNOW_KEY = process.env.INDEXNOW_KEY || 'e7b92f4c19a8451187491cf02b9365c1';
const BASE_URL = (process.env.BASE_URL || 'https://aphim.store').replace(/\/+$/, '');
const HOST = (() => {
    try {
        return new URL(BASE_URL).hostname;
    } catch (_) {
        return 'aphim.store';
    }
})();
const KEY_LOCATION = `${BASE_URL}/${INDEXNOW_KEY}.txt`;

const INDEXNOW_ENDPOINTS = [
    'https://api.indexnow.org/indexnow',
    'https://www.bing.com/indexnow',
    'https://yandex.com/indexnow'
];

// Lưu lịch sử URL đã submit kèm timestamp TTL để vừa tránh spam trùng lặp vừa cho phép re-ping sau 6 giờ
const recentlySubmittedUrls = new Map();
const MAX_HISTORY = 8000;
const RESUBMIT_COOLDOWN_MS = 6 * 60 * 60 * 1000; // 6 giờ

// Micro-batch queue cho lượt xem trang (non-blocking, gộp 1 request thay vì bắn lẻ từng URL)
const pendingQueue = new Set();
let queueFlushTimer = null;
let isFlushingQueue = false;
let rateLimitedUntil = 0;
const QUEUE_FLUSH_DELAY_MS = 15000;
const MAX_PENDING_QUEUE = 500;

const BLOCKED_STATIC_SLUGS = new Set([
    'trai-cam',
    'moi-thu-la-loi-co-ay',
    'michael',
    'dac-vu-xuyen-quoc-gia',
    'xac-song-thanh-pho-chet-phan-2'
]);

function isBlockedMovieSlug(slug) {
    if (!slug) return false;
    const clean = String(slug).toLowerCase().trim();
    if (BLOCKED_STATIC_SLUGS.has(clean)) return true;
    try {
        const moviesControl = require('./moviesControl');
        return Boolean(moviesControl.isBlockedDMCA(clean) || moviesControl.isHidden(clean));
    } catch (_) {
        return false;
    }
}

function isIndexableUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    const trimmed = rawUrl.trim();

    let parsed;
    try {
        parsed = new URL(trimmed);
    } catch (_) {
        return false;
    }
    if (parsed.origin !== BASE_URL) return false;

    const p = parsed.pathname.toLowerCase();
    const spKeys = new Set(Array.from(parsed.searchParams.keys()).map(k => k.toLowerCase()));
    // Không gửi các route private, admin, API, search hoặc URL có query rác lên IndexNow
    if (
        p.startsWith('/api/') ||
        p.startsWith('/admin') ||
        p.startsWith('/aphim-quan-tri') ||
        p.startsWith('/profile') ||
        p.startsWith('/tai-khoan') ||
        p.startsWith('/reset-password') ||
        p.startsWith('/thu-vien') ||
        p.startsWith('/tv-activate') ||
        p.startsWith('/search') ||
        p.startsWith('/tim-kiem') ||
        p.startsWith('/phim-ngan/tim-kiem') ||
        p.startsWith('/phim-ngan/thu-vien') ||
        (/^\/phim-ngan\/xem\/[^/]+/.test(p) && spKeys.has('ep')) ||
        p.endsWith('.xml') ||
        spKeys.has('country') ||
        spKeys.has('year') ||
        spKeys.has('lang') ||
        spKeys.has('status') ||
        spKeys.has('sort') ||
        spKeys.has('list') ||
        spKeys.has('type') ||
        spKeys.has('category') ||
        spKeys.has('server') ||
        spKeys.has('return') ||
        spKeys.has('ref') ||
        spKeys.has('keyword') ||
        spKeys.has('q') ||
        spKeys.has('notice')
    ) {
        return false;
    }

    // Kiểm tra slug phim bị DMCA / ẩn
    const slugMatch = p.match(/^\/(?:phim|xem-phim)\/([^/]+)/);
    if (slugMatch && isBlockedMovieSlug(slugMatch[1])) {
        return false;
    }

    return true;
}

function pruneSubmittedCache(now = Date.now()) {
    for (const [url, ts] of recentlySubmittedUrls.entries()) {
        if (now - ts > RESUBMIT_COOLDOWN_MS || recentlySubmittedUrls.size > MAX_HISTORY) {
            recentlySubmittedUrls.delete(url);
        } else if (recentlySubmittedUrls.size <= MAX_HISTORY) {
            break;
        }
    }
}

/**
 * Suy đoán phim lẻ hay phim bộ để IndexNow gửi đúng URL canonical (/full vs /tap-1)
 * Tránh gửi /tap-1 cho phim lẻ (gây 301 redirect waste).
 */
function isSingleMovieItem(movie) {
    if (!movie || typeof movie !== 'object') return false;
    const rawType = String(movie.type || '').trim().toLowerCase();
    const epTotal = String(movie.episode_total || '').trim().toLowerCase();
    const epCurrent = String(movie.episode_current || '').trim().toLowerCase();
    const catList = Array.isArray(movie.category)
        ? movie.category.map(c => (typeof c === 'string' ? c : (c?.name || c?.slug || '')).toLowerCase())
        : [];

    const parsedTotal = parseInt(epTotal.replace(/[^0-9]/g, ''), 10);
    const isMultiTotal = !isNaN(parsedTotal) && parsedTotal > 1;
    const hasSeriesCat = catList.some(c => c.includes('phim bộ') || c.includes('phim-bo') || c.includes('tv series'));
    const isExplicitSeries = rawType === 'series' || rawType === 'tvshows';
    const isOngoingSeriesEp = /tập\s*\d+/i.test(epCurrent) && !epCurrent.includes('full') && !epCurrent.includes('trọn bộ') && !epCurrent.includes('hoàn tất');

    if (isExplicitSeries || isMultiTotal || isOngoingSeriesEp || hasSeriesCat) return false;
    return Boolean(
        rawType === 'single' ||
        rawType === 'movie' ||
        movie.chieu_rap === true ||
        epTotal === '1' ||
        epTotal === '01' ||
        epCurrent.includes('full') ||
        epCurrent.includes('chiếu rạp')
    );
}

/**
 * Gửi mảng danh sách URLs đến IndexNow API (có dedupe, lọc non-indexable, batching & rate-limit guard)
 * @param {string[]} urls - Danh sách URL cần index
 * @returns {Promise<{success: boolean, count: number, message: string}>}
 */
async function submitUrlsToIndexNow(urls = []) {
    if (!Array.isArray(urls) || urls.length === 0) {
        return { success: false, count: 0, message: 'Danh sách URL trống' };
    }

    const now = Date.now();
    if (now < rateLimitedUntil) {
        return { success: false, count: 0, message: 'IndexNow đang tạm nghỉ do rate-limit (429)' };
    }

    pruneSubmittedCache(now);

    const freshSet = new Set();
    for (const raw of urls) {
        const u = String(raw || '').trim();
        if (!u || !isIndexableUrl(u)) continue;
        const lastTs = recentlySubmittedUrls.get(u);
        if (lastTs && (now - lastTs < RESUBMIT_COOLDOWN_MS)) continue;
        freshSet.add(u);
    }

    const freshUrls = Array.from(freshSet);
    if (freshUrls.length === 0) {
        return { success: true, count: 0, message: 'Tất cả URL đã được submit gần đây hoặc không hợp lệ (No new URLs)' };
    }

    let totalSubmitted = 0;
    let lastStatus = 0;

    // IndexNow cho phép tối đa 10,000 URLs / request, chia lô an toàn 1,000 URLs
    for (let i = 0; i < Math.min(freshUrls.length, 5000); i += 1000) {
        const batch = freshUrls.slice(i, i + 1000);
        const payload = {
            host: HOST,
            key: INDEXNOW_KEY,
            keyLocation: KEY_LOCATION,
            urlList: batch
        };

        let batchOk = false;
        for (const ep of INDEXNOW_ENDPOINTS) {
            try {
                const res = await axios.post(ep, payload, {
                    headers: { 'Content-Type': 'application/json; charset=utf-8' },
                    timeout: 8000,
                    validateStatus: () => true
                });
                lastStatus = res.status;
                if (res.status === 200 || res.status === 202) {
                    batchOk = true;
                    break;
                }
                if (res.status === 429) {
                    rateLimitedUntil = Date.now() + 10 * 60 * 1000; // Nghỉ 10 phút nếu bị 429
                    break;
                }
            } catch (err) {
                lastStatus = err?.response?.status || 500;
            }
        }

        if (batchOk) {
            const stamp = Date.now();
            batch.forEach(u => {
                recentlySubmittedUrls.set(u, stamp);
                if (recentlySubmittedUrls.size > MAX_HISTORY) {
                    const first = recentlySubmittedUrls.values().next().value;
                    recentlySubmittedUrls.delete(first);
                }
            });
            totalSubmitted += batch.length;
        } else if (Date.now() < rateLimitedUntil) {
            break;
        }
    }

    if (totalSubmitted > 0) {
        console.log(`⚡ [IndexNow] Đã bắn thành công ${totalSubmitted} URLs tới IndexNow API (Status ${lastStatus})`);
        return { success: true, count: totalSubmitted, message: `Đã submit thành công ${totalSubmitted} URLs` };
    }

    console.warn(`⚠️ [IndexNow] Gửi URL thất bại với mã phản hồi: ${lastStatus}`);
    return { success: false, count: 0, message: `Gửi thất bại (Status ${lastStatus})` };
}

/**
 * Đưa URL vào hàng đợi micro-batch không chặn request (dùng cho lượt truy cập /phim/:slug, /xem-phim/:slug)
 * Gộp nhiều URL thành 1 batch mỗi 15 giây (hoặc 50 URLs) để tránh HTTP 429 và không bao giờ block SSR.
 */
function queueUrlsForIndexNow(urls = []) {
    if (!Array.isArray(urls) || urls.length === 0) return 0;
    const now = Date.now();
    let added = 0;

    for (const raw of urls) {
        const u = String(raw || '').trim();
        if (!u || !isIndexableUrl(u)) continue;
        const lastTs = recentlySubmittedUrls.get(u);
        if (lastTs && (now - lastTs < RESUBMIT_COOLDOWN_MS)) continue;
        if (pendingQueue.size >= MAX_PENDING_QUEUE) break;
        if (!pendingQueue.has(u)) {
            pendingQueue.add(u);
            added++;
        }
    }

    if (pendingQueue.size >= 50) {
        if (queueFlushTimer) {
            clearTimeout(queueFlushTimer);
            queueFlushTimer = null;
        }
        setImmediate(() => flushQueuedIndexNow().catch(() => {}));
    } else if (added > 0 && !queueFlushTimer) {
        queueFlushTimer = setTimeout(() => {
            queueFlushTimer = null;
            flushQueuedIndexNow().catch(() => {});
        }, QUEUE_FLUSH_DELAY_MS);
        if (typeof queueFlushTimer.unref === 'function') queueFlushTimer.unref();
    }

    return added;
}

async function flushQueuedIndexNow() {
    if (isFlushingQueue || pendingQueue.size === 0) return { success: true, count: 0 };
    isFlushingQueue = true;
    try {
        const batch = Array.from(pendingQueue).slice(0, 1000);
        batch.forEach(u => pendingQueue.delete(u));
        return await submitUrlsToIndexNow(batch);
    } catch (err) {
        console.warn('⚠️ [IndexNow Queue] Lỗi flush hàng đợi:', err?.message || err);
        return { success: false, count: 0, message: err?.message || 'Queue error' };
    } finally {
        isFlushingQueue = false;
        if (pendingQueue.size > 0 && !queueFlushTimer && Date.now() >= rateLimitedUntil) {
            queueFlushTimer = setTimeout(() => {
                queueFlushTimer = null;
                flushQueuedIndexNow().catch(() => {});
            }, QUEUE_FLUSH_DELAY_MS);
            if (typeof queueFlushTimer.unref === 'function') queueFlushTimer.unref();
        }
    }
}

/**
 * Tự động thu thập phim mới nhất & phim đang thịnh hành để submit IndexNow (chỉ gửi URL 200 OK chuẩn canonical)
 */
async function autoSubmitRecentMovies() {
    try {
        const urls = new Set([
            `${BASE_URL}/`,
            `${BASE_URL}/phim-moi-cap-nhat`,
            `${BASE_URL}/phim-bo`,
            `${BASE_URL}/phim-le`,
            `${BASE_URL}/phim-song-ngu`,
            `${BASE_URL}/phim-ngan`,
            `${BASE_URL}/reels`,
            `${BASE_URL}/the-loai`
        ]);

        // 1. Bổ sung phim đang lên xu hướng từ trendsControl
        try {
            const trendsControl = require('./trendsControl');
            const trends = trendsControl.getStoredTrends() || [];
            for (const t of trends.slice(0, 20)) {
                const s = String(t.movie_slug || t.slug || '').trim().toLowerCase();
                if (s && !isBlockedMovieSlug(s)) {
                    urls.add(`${BASE_URL}/phim/${s}`);
                }
            }
        } catch (_) {}

        // 2. Lấy phim mới cập nhật từ PhimAPI (phân biệt rõ /full cho phim lẻ và /tap-1 cho phim bộ)
        const res = await axios.get('https://phimapi.com/danh-sach/phim-moi-cap-nhat?page=1', { timeout: 8000 });
        const items = res.data?.items || [];
        if (Array.isArray(items)) {
            items.forEach(movie => {
                const slug = String(movie?.slug || '').trim().toLowerCase();
                if (!slug || isBlockedMovieSlug(slug)) return;
                urls.add(`${BASE_URL}/phim/${slug}`);
                const watchPath = isSingleMovieItem(movie) ? 'full' : 'tap-1';
                urls.add(`${BASE_URL}/xem-phim/${slug}/${watchPath}`);
            });
        }

        return await submitUrlsToIndexNow(Array.from(urls));
    } catch (err) {
        console.warn('⚠️ [IndexNow Auto] Lỗi khi lấy danh sách phim mới:', err.message);
        return { success: false, count: 0, message: err.message };
    }
}

module.exports = {
    INDEXNOW_KEY,
    submitUrlsToIndexNow,
    queueUrlsForIndexNow,
    flushQueuedIndexNow,
    autoSubmitRecentMovies,
    isIndexableUrl
};
