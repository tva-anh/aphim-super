/**
 * routes/phimNgan.routes.js
 * 🎬 APhim Phim Ngắn (Short Drama) Routes
 * Dedicated route for vertical & short dramas (Hongguo / AllShorts).
 */

const express = require('express');
const router = express.Router();
const axios = require('axios');
const http = require('http');
const https = require('https');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { spawn } = require('child_process');
const phimNganService = require('../lib/phimNgan.service');
const { optionalAuth, requireAuth } = require('../middleware/auth.middleware');
const { requireAdmin } = require('../middleware/adminAuth.middleware');
const WatchHistory = require('../models/WatchHistory');

const CRAWLER_STATUS_PATH = path.join(__dirname, '..', 'data', '.pn-crawler-status.json');
const CRAWLER_LOCK_PATH = path.join(__dirname, '..', 'data', '.pn-crawler.lock');
const CRAWLER_WORKER_SCRIPT = path.join(__dirname, '..', 'scripts', 'crawler-worker.js');
const CRAWLER_LOCK_STALE_MS = 2 * 60 * 60 * 1000;

const EMPTY_HOME_FALLBACK = {
    heroDramas: [],
    trendingDramas: [],
    top10Dramas: [],
    shelves: [],
    totalShelves: 0,
    allShelfMeta: [],
    popularDramas: [],
    latestDramas: [],
    initialDrama: null,
    initialEpisode: 1,
    activePage: 'phim-ngan'
};

function setEdgeCacheHeaders(res, { browserSec = 60, edgeSec = 300, swrSec = 600 } = {}) {
    res.setHeader('Cache-Control', `public, max-age=${browserSec}, s-maxage=${edgeSec}, stale-while-revalidate=${swrSec}`);
    res.setHeader('CDN-Cache-Control', `public, max-age=${edgeSec}, stale-while-revalidate=${swrSec}`);
    res.setHeader('Cloudflare-CDN-Cache-Control', `public, max-age=${edgeSec}, stale-while-revalidate=${swrSec}`);
}

function pipeSafeUpstream(stream, req, res, label = 'Stream', idleTimeoutMs = 30000) {
    if (!stream || typeof stream.pipe !== 'function') {
        if (!res.headersSent) res.status(502).end();
        return;
    }
    let cleaned = false;
    let idleTimer = null;

    const resetIdle = () => {
        if (idleTimer) clearTimeout(idleTimer);
        if (idleTimeoutMs > 0) {
            idleTimer = setTimeout(() => {
                cleanup();
                if (!res.writableEnded) {
                    try { res.end(); } catch (_) {}
                }
            }, idleTimeoutMs);
            if (typeof idleTimer.unref === 'function') idleTimer.unref();
        }
    };

    const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        if (idleTimer) {
            clearTimeout(idleTimer);
            idleTimer = null;
        }
        try { stream.destroy(); } catch (_) {}
    };

    resetIdle();
    stream.on('data', resetIdle);
    stream.once('end', () => {
        if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
    });
    stream.once('error', (err) => {
        cleanup();
        if (err && err.code !== 'ECONNRESET' && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
            console.warn(`[PhimNgan ${label}] Upstream stream error:`, err.message);
        }
        if (!res.headersSent) {
            res.status(502).send('Stream interrupted');
        } else if (!res.writableEnded) {
            try { res.end(); } catch (_) {}
        }
    });
    res.once('close', cleanup);
    res.once('error', cleanup);
    req.once('aborted', cleanup);
    stream.pipe(res);
}

// 🚀 Keep-Alive connection pool for media streaming (tái sử dụng kết nối TLS, giảm 400ms-800ms độ trễ mỗi phân đoạn video)
const streamingHttpAgent = new http.Agent({ keepAlive: true, maxSockets: 100, maxFreeSockets: 25, timeout: 60000 });
const streamingHttpsAgent = new https.Agent({ keepAlive: true, maxSockets: 100, maxFreeSockets: 25, timeout: 60000 });
const streamingAxios = axios.create({
    httpAgent: streamingHttpAgent,
    httpsAgent: streamingHttpsAgent,
    timeout: 15000
});

// =======================================================
// 🚀 SEO STRATEGY SUITE: DYNAMIC METADATA & SCHEMA BUILDER
// =======================================================
const SITE_CANONICAL = 'https://aphim.store';
const DEFAULT_SEO_KEYWORDS = 'phim ngắn, phim ngắn hay 2026, xem phim ngắn Vietsub, phim ngắn Thuyết Minh, phim ngắn tổng tài, phim ngắn nghịch tập, phim ngắn báo thù, phim ngắn xuyên không, phim ngắn Full HD, APhim';
const DEFAULT_OG_IMAGE = `${SITE_CANONICAL}/logo-aphim2.png`;

function cleanPhimNganText(str) {
    if (!str) return '';
    return String(str)
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#0*39;|&apos;/gi, "'")
        .replace(/\.{2,}/g, '.')
        .replace(/\s+/g, ' ')
        .trim();
}

function truncatePhimNganWords(text, maxLen, suffix = '...') {
    const clean = cleanPhimNganText(text);
    if (!clean || clean.length <= maxLen) return clean;
    const limit = Math.max(10, maxLen - suffix.length);
    let cut = clean.slice(0, limit);
    if (clean.charAt(limit) && !/[\s.,;:!?()\[\]]/.test(clean.charAt(limit))) {
        const lastSpace = cut.lastIndexOf(' ');
        if (lastSpace >= Math.floor(limit * 0.5)) cut = cut.slice(0, lastSpace);
    }
    cut = cut.replace(/[\s,;:\-|/(\[.]+$/g, '').trim();
    return cut ? `${cut}${suffix}` : clean.slice(0, limit).trim();
}

function formatPhimNganTitle(rawTitle, maxLen = 65) {
    const clean = cleanPhimNganText(rawTitle);
    if (!clean) return 'Phim Ngắn Hay Mới Nhất 2026 Vietsub - APhim';
    if (clean.length <= maxLen) return clean;
    const brand = ' - APhim';
    const normalized = clean
        .replace(/\s*\|\s*APhim\s+Phim\s+Ngắn$/i, brand)
        .replace(/\s*\|\s*Phim\s+Ngắn\s+APhim$/i, brand)
        .replace(/\s*\|\s*APhim$/i, brand);
    if (normalized.length <= maxLen) return normalized;
    if (normalized.endsWith(brand)) {
        const main = normalized.slice(0, normalized.length - brand.length).trim();
        return `${truncatePhimNganWords(main, maxLen - brand.length, '...')}${brand}`;
    }
    return truncatePhimNganWords(normalized, maxLen, '...');
}

function formatPhimNganDesc(rawDesc, maxLen = 155) {
    return truncatePhimNganWords(rawDesc, maxLen, '...');
}

function buildPhimNganSEO(type, params = {}) {
    const currentYear = Math.max(2026, new Date().getFullYear());
    if (type === 'home') {
        const title = formatPhimNganTitle(`Phim Ngắn Hay Mới Nhất ${currentYear} Vietsub Full HD - APhim`, 65);
        const metaDescription = formatPhimNganDesc(`Xem kho phim ngắn hay mới nhất ${currentYear} Full HD Vietsub, Thuyết Minh: tổng tài, nghịch tập, báo thù kịch tính cập nhật mỗi ngày tại APhim.`, 155);
        const canonicalUrl = `${SITE_CANONICAL}/phim-ngan`;
        const schemaData = {
            '@context': 'https://schema.org',
            '@graph': [
                {
                    '@type': 'BreadcrumbList',
                    'itemListElement': [
                        { '@type': 'ListItem', 'position': 1, 'name': 'Trang Chủ', 'item': `${SITE_CANONICAL}/` },
                        { '@type': 'ListItem', 'position': 2, 'name': 'Phim Ngắn', 'item': canonicalUrl }
                    ]
                },
                {
                    '@type': 'CollectionPage',
                    'name': `Kho Phim Ngắn Hay Kịch Tính ${currentYear} - APhim`,
                    'description': metaDescription,
                    'url': canonicalUrl,
                    'inLanguage': 'vi-VN'
                }
            ]
        };
        return {
            title,
            pageTitle: 'Kho Phim Ngắn APhim',
            metaDescription,
            metaKeywords: DEFAULT_SEO_KEYWORDS,
            canonicalUrl,
            ogImage: DEFAULT_OG_IMAGE,
            ogType: 'website',
            schemaData
        };
    }

    if (type === 'detail') {
        const drama = params.drama || {};
        const titleText = cleanPhimNganText(drama.title || 'Phim Ngắn Chọn Lọc');
        const totalEp = (drama.episodes && drama.episodes.length) ? drama.episodes.length : (drama.totalEpisodes || 'nhiều');
        const introText = drama.intro ? truncatePhimNganWords(drama.intro, 75, '...') : '';
        const title = formatPhimNganTitle(`${titleText} - Phim Ngắn Full HD Vietsub - APhim`, 65);
        const metaDescription = formatPhimNganDesc(`Xem trọn bộ phim ngắn ${titleText} (${totalEp} tập) Full HD Vietsub, Thuyết Minh hay nhất.${introText ? ' ' + introText : ''} Xem miễn phí tại APhim.`, 155);
        const metaKeywords = `${titleText}, xem phim ngắn ${titleText}, ${titleText} Vietsub, ${titleText} Thuyết Minh, ${titleText} trọn bộ, phim ngắn Full HD, APhim`;
        const canonicalId = params.dramaId || drama.id || '';
        const canonicalUrl = `${SITE_CANONICAL}/phim-ngan/thong-tin/${canonicalId}`;
        const ogImage = drama.cover || drama.thumb_url || DEFAULT_OG_IMAGE;
        const schemaData = {
            '@context': 'https://schema.org',
            '@graph': [
                {
                    '@type': 'BreadcrumbList',
                    'itemListElement': [
                        { '@type': 'ListItem', 'position': 1, 'name': 'Trang Chủ', 'item': `${SITE_CANONICAL}/` },
                        { '@type': 'ListItem', 'position': 2, 'name': 'Phim Ngắn', 'item': `${SITE_CANONICAL}/phim-ngan` },
                        { '@type': 'ListItem', 'position': 3, 'name': titleText, 'item': canonicalUrl }
                    ]
                },
                {
                    '@type': 'Movie',
                    'name': titleText,
                    'description': cleanPhimNganText(drama.intro) || metaDescription,
                    'image': ogImage,
                    'url': canonicalUrl,
                    'genre': (drama.tags && drama.tags.length) ? drama.tags : ['Phim Ngắn', 'Kịch Tính', 'Tình Cảm'],
                    'inLanguage': 'vi-VN',
                    'aggregateRating': {
                        '@type': 'AggregateRating',
                        'ratingValue': String(drama.rating || '9.6'),
                        'bestRating': '10',
                        'worstRating': '1',
                        'ratingCount': parseInt(String(drama.play_count || '1280').replace(/\D/g, ''), 10) || 1280
                    }
                }
            ]
        };
        return {
            title,
            pageTitle: titleText,
            metaDescription,
            metaKeywords,
            canonicalUrl,
            ogImage,
            ogType: 'video.movie',
            schemaData
        };
    }

    if (type === 'watch') {
        const drama = params.drama || {};
        const epNo = params.epNo || 1;
        const canonicalId = params.dramaId || drama.id || '';
        const titleText = cleanPhimNganText(drama.title || 'Phim Ngắn Chọn Lọc');
        const totalEp = (drama.episodes && drama.episodes.length) ? drama.episodes.length : (drama.totalEpisodes || 'nhiều');
        const introPart = drama.intro ? ` ${truncatePhimNganWords(drama.intro, 65, '...')}` : '';
        const title = formatPhimNganTitle(`Xem ${titleText} Tập ${epNo} Full HD Vietsub - APhim`, 65);
        const metaDescription = formatPhimNganDesc(`Xem phim ngắn ${titleText} tập ${epNo}/${totalEp} Full HD Vietsub, Thuyết Minh nhanh không giật lag.${introPart} Trọn bộ tại APhim.`, 155);
        const metaKeywords = `${titleText} tập ${epNo}, xem phim ngắn ${titleText} tập ${epNo}, ${titleText} Vietsub, phim ngắn Thuyết Minh, APhim`;
        const canonicalUrl = `${SITE_CANONICAL}/phim-ngan/xem/${canonicalId}${Number(epNo) > 1 ? '?ep=' + epNo : ''}`;
        const ogImage = drama.cover || drama.thumb_url || DEFAULT_OG_IMAGE;
        const schemaData = {
            '@context': 'https://schema.org',
            '@graph': [
                {
                    '@type': 'BreadcrumbList',
                    'itemListElement': [
                        { '@type': 'ListItem', 'position': 1, 'name': 'Trang Chủ', 'item': `${SITE_CANONICAL}/` },
                        { '@type': 'ListItem', 'position': 2, 'name': 'Phim Ngắn', 'item': `${SITE_CANONICAL}/phim-ngan` },
                        { '@type': 'ListItem', 'position': 3, 'name': titleText, 'item': `${SITE_CANONICAL}/phim-ngan/thong-tin/${canonicalId}` },
                        { '@type': 'ListItem', 'position': 4, 'name': `Tập ${epNo}`, 'item': canonicalUrl }
                    ]
                },
                {
                    '@type': 'TVEpisode',
                    'name': `${titleText} - Tập ${epNo}`,
                    'episodeNumber': epNo,
                    'description': metaDescription,
                    'image': ogImage,
                    'url': canonicalUrl,
                    'inLanguage': 'vi-VN',
                    'partOfSeries': {
                        '@type': 'TVSeries',
                        'name': titleText,
                        'url': `${SITE_CANONICAL}/phim-ngan/thong-tin/${canonicalId}`
                    }
                }
            ]
        };
        return {
            title,
            pageTitle: `${titleText} - Tập ${epNo}`,
            metaDescription,
            metaKeywords,
            canonicalUrl,
            ogImage,
            ogType: 'video.episode',
            noindex: true,
            robotsMeta: 'noindex, follow',
            schemaData
        };
    }

    if (type === 'recommend') {
        const title = formatPhimNganTitle(`Đề Xuất Phim Ngắn Hot Nhất ${currentYear} Vietsub - APhim`, 65);
        const metaDescription = formatPhimNganDesc(`Top phim ngắn đề xuất hot nhất ${currentYear}: tổng tài, nghịch tập, trọng sinh báo thù Full HD Vietsub Thuyết Minh cập nhật mỗi ngày tại APhim.`, 155);
        const metaKeywords = `đề xuất phim ngắn, top phim ngắn, bảng xếp hạng phim ngắn, phim ngắn hot ${currentYear}, phim ngắn Vietsub, APhim`;
        const canonicalUrl = `${SITE_CANONICAL}/phim-ngan/de-xuat`;
        return {
            title,
            pageTitle: 'Đề Xuất Phim Ngắn - Bảng Xếp Hạng Thịnh Hành',
            metaDescription,
            metaKeywords,
            canonicalUrl,
            ogImage: DEFAULT_OG_IMAGE,
            ogType: 'website',
            schemaData: {
                '@context': 'https://schema.org',
                '@type': 'CollectionPage',
                'name': title,
                'description': metaDescription,
                'url': canonicalUrl,
                'inLanguage': 'vi-VN'
            }
        };
    }

    if (type === 'search') {
        const title = formatPhimNganTitle('Tìm Kiếm Phim Ngắn Vietsub Full HD - APhim', 65);
        const metaDescription = formatPhimNganDesc('Tìm kiếm phim ngắn tổng tài, báo thù, xuyên không, gia đình, hài hước Full HD Vietsub Thuyết Minh nhanh chóng tại APhim.', 155);
        const metaKeywords = 'tìm kiếm phim ngắn, tìm phim ngắn Vietsub, phim ngắn tổng tài, phim ngắn báo thù, APhim';
        const canonicalUrl = `${SITE_CANONICAL}/phim-ngan/tim-kiem`;
        return {
            title,
            pageTitle: 'Tìm Kiếm - Phim Ngắn APhim',
            metaDescription,
            metaKeywords,
            canonicalUrl,
            noindex: true,
            robotsMeta: 'noindex, follow',
            ogImage: DEFAULT_OG_IMAGE,
            ogType: 'website'
        };
    }

    if (type === 'library') {
        const sub = params.sub || '';
        let title = 'Thư Viện Phim Ngắn Của Bạn - APhim';
        let metaDescription = 'Thư viện phim ngắn cá nhân trên APhim: quản lý lịch sử xem gần đây, danh sách phim ngắn yêu thích và danh sách phát đã lưu.';
        if (sub === 'fav') {
            title = 'Phim Ngắn Yêu Thích Của Bạn - APhim';
            metaDescription = 'Danh sách các bộ phim ngắn bạn yêu thích nhất trên APhim. Xem lại dễ dàng mọi lúc mọi nơi.';
        } else if (sub === 'playlist') {
            title = 'Danh Sách Phát Phim Ngắn Của Bạn - APhim';
            metaDescription = 'Các danh sách phát phim ngắn bạn đã tạo và tuyển chọn trên APhim.';
        } else if (sub === 'recent') {
            title = 'Lịch Sử Xem Phim Ngắn Gần Đây - APhim';
            metaDescription = 'Lịch sử các tập phim ngắn bạn đã xem gần đây trên APhim, tiếp tục xem dễ dàng chỉ với một chạm.';
        }
        const subRouteMap = { fav: 'yeu-thich', playlist: 'danh-sach-phat', recent: 'da-xem' };
        const subSlug = params.hasExplicitSubRoute ? (subRouteMap[sub] || '') : '';
        return {
            title: formatPhimNganTitle(title, 65),
            pageTitle: title,
            metaDescription: formatPhimNganDesc(metaDescription, 155),
            metaKeywords: 'thư viện phim ngắn, phim ngắn yêu thích, lịch sử xem phim ngắn, danh sách phát phim ngắn',
            canonicalUrl: `${SITE_CANONICAL}/phim-ngan/thu-vien${subSlug ? '/' + subSlug : ''}`,
            noindex: true,
            robotsMeta: 'noindex, nofollow',
            ogImage: DEFAULT_OG_IMAGE,
            ogType: 'website'
        };
    }

    return {};
}

// 1. Phim Ngắn Hub (Main View — SSR 4 shelves đầu, các kệ tiếp theo tải lười qua /phim-ngan/api/shelves)
router.get('/', async (req, res) => {
    setEdgeCacheHeaders(res, { browserSec: 60, edgeSec: 300, swrSec: 600 });
    try {
        const homeData = await phimNganService.getHomeDramas({ includeAllShelves: false, initialShelfCount: 4 });
        const shelves = homeData.shelves || [];
        const totalShelves = typeof homeData.totalShelves === 'number' ? homeData.totalShelves : shelves.length;
        const seo = buildPhimNganSEO('home');
        res.render('phim-ngan', Object.assign({
            heroDramas: homeData.hero || [],
            trendingDramas: homeData.trending || [],
            top10Dramas: homeData.top10 || [],
            shelves,
            totalShelves,
            allShelfMeta: homeData.allShelfMeta || [],
            popularDramas: homeData.popular || [],
            latestDramas: homeData.latest || [],
            initialDrama: null,
            initialEpisode: 1,
            activePage: 'phim-ngan'
        }, seo));
    } catch (err) {
        console.error('[PhimNgan Route] Error rendering home:', err);
        const seo = buildPhimNganSEO('home');
        res.render('phim-ngan', Object.assign({}, EMPTY_HOME_FALLBACK, seo));
    }
});

// Helper: lấy data nhẹ theo ngữ cảnh view (không dựng 14 kệ cho các trang đề xuất / tìm kiếm / thư viện / chi tiết / xem)
async function buildPhimNganHomeData(options = { includeAllShelves: false, initialShelfCount: 0 }) {
    const homeData = await phimNganService.getHomeDramas(options);
    const shelves = options.initialShelfCount === 0 ? [] : (homeData.shelves || []);
    const totalShelves = typeof homeData.totalShelves === 'number'
        ? homeData.totalShelves
        : (Array.isArray(homeData.shelves) ? homeData.shelves.length : 0);
    return {
        heroDramas: homeData.hero || [],
        trendingDramas: homeData.trending || [],
        top10Dramas: homeData.top10 || [],
        shelves,
        totalShelves,
        allShelfMeta: homeData.allShelfMeta || [],
        popularDramas: homeData.popular || [],
        latestDramas: homeData.latest || [],
        initialDrama: null,
        initialEpisode: 1,
        activePage: 'phim-ngan'
    };
}

// 1b. Trang ĐỀ XUẤT (trang riêng — layout player 3 cột)
router.get('/de-xuat', async (req, res) => {
    setEdgeCacheHeaders(res, { browserSec: 60, edgeSec: 300, swrSec: 600 });
    try {
        const homeData = await buildPhimNganHomeData();
        const allPool = [...(homeData.heroDramas || []), ...(homeData.trendingDramas || []), ...(homeData.popularDramas || []), ...(homeData.latestDramas || [])];
        // Ưu tiên chọn phim ngắn Vietsub mới nhất có sẵn trong kho
        const targetRec = allPool.find(d => d && (d.hasSub || d.hasEmbeddedSub || d.source === 'vietshort' || d.source === 'narto' || d.isDubbed)) || allPool[0] || null;
        if (targetRec) {
            homeData.primaryHero = targetRec;
            homeData.recDrama = targetRec;
            homeData.initialDrama = null;
        }
        const seo = buildPhimNganSEO('recommend');
        res.render('phim-ngan', Object.assign(homeData, seo, {
            pnView: 'recommend',
            primaryHero: targetRec,
            recDrama: targetRec
        }));
    } catch (err) {
        console.error('[PhimNgan Route] Error rendering de-xuat:', err);
        const seo = buildPhimNganSEO('recommend');
        res.status(500).render('phim-ngan', Object.assign({}, EMPTY_HOME_FALLBACK, seo, { pnView: 'recommend' }));
    }
});

// 1c. Trang TÌM KIẾM (trang riêng)
router.get('/tim-kiem', async (req, res) => {
    res.setHeader('X-Robots-Tag', 'noindex, follow');
    setEdgeCacheHeaders(res, { browserSec: 30, edgeSec: 120, swrSec: 300 });
    try {
        const seo = buildPhimNganSEO('search');
        res.render('phim-ngan', Object.assign(await buildPhimNganHomeData(), seo, {
            pnView: 'search'
        }));
    } catch (err) {
        console.error('[PhimNgan Route] Error rendering tim-kiem:', err);
        const seo = buildPhimNganSEO('search');
        res.status(500).render('phim-ngan', Object.assign({}, EMPTY_HOME_FALLBACK, seo, { pnView: 'search' }));
    }
});

// 1d. Trang THƯ VIỆN & các mục con riêng biệt (/da-xem, /yeu-thich, /danh-sach-phat)
router.get(['/thu-vien', '/thu-vien/da-xem', '/thu-vien/yeu-thich', '/thu-vien/danh-sach-phat'], optionalAuth, async (req, res) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    try {
        const homeData = await buildPhimNganHomeData();
        let initialTab = 'recent';
        if (req.path.endsWith('/yeu-thich')) initialTab = 'fav';
        else if (req.path.endsWith('/danh-sach-phat')) initialTab = 'playlist';
        else if (req.path.endsWith('/da-xem')) initialTab = 'recent';

        let dbLibrary = null;
        if (req.user) {
            try {
                const doc = await WatchHistory.findOne({ user_id: req.user.id })
                    .select('short_drama_history short_drama_favorites short_drama_playlists')
                    .lean();
                if (doc) {
                    dbLibrary = {
                        history: doc.short_drama_history || [],
                        favorites: doc.short_drama_favorites || [],
                        playlists: doc.short_drama_playlists || []
                    };
                }
            } catch (dbErr) {
                console.error('[PhimNgan Route] Error reading MongoDB for thu-vien:', dbErr);
            }
        }
        const hasExplicitSubRoute = req.path.endsWith('/yeu-thich') || req.path.endsWith('/danh-sach-phat') || req.path.endsWith('/da-xem');
        const seo = buildPhimNganSEO('library', { sub: initialTab, hasExplicitSubRoute });
        res.render('phim-ngan', Object.assign(homeData, seo, {
            pnView: 'library',
            initialLibraryTab: initialTab,
            user: req.user || null,
            initialDbLibrary: dbLibrary
        }));
    } catch (err) {
        console.error('[PhimNgan Route] Error rendering thu-vien:', err);
        const seo = buildPhimNganSEO('library');
        res.status(500).render('phim-ngan', Object.assign({}, EMPTY_HOME_FALLBACK, seo, { pnView: 'library', initialLibraryTab: 'recent', user: null, initialDbLibrary: null }));
    }
});

// Route fallback nếu user vào thẳng /phim-ngan/thong-tin hoặc /phim-ngan/xem (không kèm ID)
router.get(['/thong-tin', '/xem', '/phim'], async (req, res) => {
    try {
        const seeds = phimNganService.loadLocalSeeds();
        const firstDrama = (seeds.rank && seeds.rank[0]) || (seeds.catalog && seeds.catalog[0]);
        if (firstDrama && firstDrama.id) {
            const isWatch = req.path.includes('/xem') || req.path.includes('/phim');
            return res.redirect(301, isWatch ? `/phim-ngan/xem/${firstDrama.id}` : `/phim-ngan/thong-tin/${firstDrama.id}`);
        }
        res.redirect('/phim-ngan');
    } catch (e) {
        res.redirect('/phim-ngan');
    }
});

// 2. Direct Watch Link & Detail View: /phim-ngan/xem/:dramaId & /phim-ngan/phim/:dramaId & /phim-ngan/thong-tin/:dramaId
router.get(['/xem/:dramaId', '/phim/:dramaId', '/thong-tin/:dramaId'], async (req, res) => {
    setEdgeCacheHeaders(res, { browserSec: 60, edgeSec: 300, swrSec: 600 });
    try {
        const dramaId = String(req.params.dramaId || '').trim();
        const episodeNo = parseInt(req.query.ep, 10) || 1;
        const isDetailView = req.path.includes('/thong-tin/');
        if (req.path.includes('/phim/')) {
            return res.redirect(301, `/phim-ngan/xem/${encodeURIComponent(dramaId)}${episodeNo > 1 ? '?ep=' + episodeNo : ''}`);
        }

        // If legacy ID, redirect cleanly to mapped real drama ID so URLs are always consistent
        const knownSeed = phimNganService.findSeedDrama(dramaId);
        if (!knownSeed) {
            const seeds = phimNganService.loadLocalSeeds();
            const mappedId = seeds.legacyMap && seeds.legacyMap[dramaId];
            if (mappedId && mappedId !== dramaId) {
                const targetPath = isDetailView ? `/phim-ngan/thong-tin/${mappedId}` : `/phim-ngan/xem/${mappedId}${episodeNo > 1 ? '?ep=' + episodeNo : ''}`;
                return res.redirect(301, targetPath);
            }
        }

        const [homeData, dramaDetail] = await Promise.all([
            phimNganService.getHomeDramas({ includeAllShelves: false, initialShelfCount: 0 }),
            phimNganService.getDramaDetail(dramaId)
        ]);

        const totalShelves = typeof homeData.totalShelves === 'number'
            ? homeData.totalShelves
            : (Array.isArray(homeData.shelves) ? homeData.shelves.length : 0);

        const isMissingDrama = !dramaDetail || !String(dramaDetail.title || '').trim();
        const seo = isDetailView
            ? buildPhimNganSEO('detail', { drama: dramaDetail, dramaId })
            : buildPhimNganSEO('watch', { drama: dramaDetail, epNo: episodeNo, dramaId });

        if (isMissingDrama) {
            res.status(404);
            res.setHeader('X-Robots-Tag', 'noindex, nofollow');
            res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=60');
            seo.title = 'Không tìm thấy phim ngắn - APhim';
            seo.pageTitle = 'Không tìm thấy phim ngắn';
            seo.noindex = true;
            seo.robotsMeta = 'noindex, nofollow';
        } else if (!isDetailView) {
            res.setHeader('X-Robots-Tag', 'noindex, follow');
        }

        res.render('phim-ngan', Object.assign({
            heroDramas: homeData.hero || [],
            trendingDramas: homeData.trending || [],
            top10Dramas: homeData.top10 || [],
            shelves: [],
            totalShelves,
            allShelfMeta: homeData.allShelfMeta || [],
            popularDramas: homeData.popular || [],
            latestDramas: homeData.latest || [],
            initialDrama: dramaDetail,
            initialEpisode: episodeNo,
            viewMode: isDetailView ? 'detail' : 'player',
            /* pnView đồng bộ 'detail' / 'watch' với views/phim-ngan.ejs để render đúng 1 <h1> SSR */
            pnView: isDetailView ? 'detail' : 'watch',
            activePage: 'phim-ngan'
        }, seo));
    } catch (err) {
        console.error('[PhimNgan Route] Error watch/detail drama:', err);
        res.redirect('/phim-ngan');
    }
});

// 3. API: Get Drama Detail + Episodes
router.get(['/detail/:id', '/api/detail/:id'], async (req, res) => {
    try {
        const drama = await phimNganService.getDramaDetail(req.params.id);
        if (!drama) {
            return res.status(404).json({ success: false, message: 'Không tìm thấy phim ngắn' });
        }
        setEdgeCacheHeaders(res, { browserSec: 60, edgeSec: 300, swrSec: 600 });
        res.json({ success: true, data: drama });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// 3b. API: Lazy-Load Home Shelves (offset & limit)
router.get(['/api/shelves', '/shelves'], async (req, res) => {
    try {
        const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 4, 1), 12);
        let result;
        if (typeof phimNganService.getShelves === 'function') {
            result = await phimNganService.getShelves(offset, limit);
        } else {
            const home = await phimNganService.getHomeDramas({ includeAllShelves: true });
            const all = Array.isArray(home?.shelves) ? home.shelves : [];
            const sliced = all.slice(offset, offset + limit);
            result = {
                shelves: sliced,
                total: all.length,
                hasMore: offset + sliced.length < all.length,
                nextOffset: offset + sliced.length
            };
        }
        setEdgeCacheHeaders(res, { browserSec: 60, edgeSec: 300, swrSec: 600 });
        res.json({ success: true, ...result });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// 4. API: Get Category List (Paginated)
router.get(['/list', '/api/list'], async (req, res) => {
    try {
        const category = req.query.category || 'rank-hot-drama';
        const page = parseInt(req.query.page, 10) || 1;
        const result = await phimNganService.getCategoryDramas(category, page);
        setEdgeCacheHeaders(res, { browserSec: 60, edgeSec: 300, swrSec: 600 });
        res.json({ success: true, ...result });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// 5. API: Search Dramas
router.get(['/search', '/api/search'], async (req, res) => {
    try {
        const query = req.query.q || '';
        const items = await phimNganService.searchDramas(query);
        setEdgeCacheHeaders(res, { browserSec: 30, edgeSec: 180, swrSec: 300 });
        res.json({ success: true, items });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// 5b. API: Get Stream URL (Proxy to avoid CORS)
router.get('/api/get-stream', async (req, res) => {
    try {
        const { dramaId, ep } = req.query;
        if (!dramaId) return res.status(400).json({ success: false, message: 'Missing dramaId' });

        const epNo = parseInt(ep, 10) || 1;
        // getEpisodeStream nhận (dramaId, videoId), construct videoId dạng dramaId_epNo
        const episodeId = `${dramaId}_${epNo}`;
        const rawStreamUrl = await phimNganService.getEpisodeStream(dramaId, episodeId);
        const streamUrl = extractDirectMediaUrl(rawStreamUrl);

        if (streamUrl && /^https?:\/\//i.test(streamUrl) && !streamUrl.includes('allshorts.net/hgdec') && !streamUrl.includes('resources-oss.flextv.cc')) {
            return res.json({ success: true, streamUrl });
        }

        res.status(404).json({ success: false, message: 'Stream not found' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// 6. Direct Video Stream Redirect (Trung thực 100%: KHÔNG đánh tráo sang phim Trung Feifan khi luồng chết)
router.get('/stream', async (req, res) => {
    const { sid, vid } = req.query;
    if (!sid) {
        return res.status(400).json({ success: false, message: 'Thiếu mã phim (sid)' });
    }

    try {
        const rawStreamUrl = await phimNganService.getEpisodeStream(sid, vid);
        const directUrl = extractDirectMediaUrl(rawStreamUrl);
        if (
            directUrl &&
            /^https?:\/\//i.test(directUrl) &&
            !directUrl.includes('allshorts.net/hgdec') &&
            !directUrl.includes('resources-oss.flextv.cc')
        ) {
            return res.redirect(302, directUrl);
        }
    } catch (e) {
        console.warn(`[PhimNgan Stream] Lookup error:`, e.message);
    }

    // Không chuyển hướng sang phim Trung Feifan hay video giả — trả 404 sạch để player hiển thị Thử lại / Tập kế tiếp
    return res.status(404).json({
        success: false,
        message: 'Luồng phát tập này hiện không khả dụng. Vui lòng thử lại hoặc chuyển tập kế tiếp.'
    });
});

// Hàm trích xuất link stream/phụ đề trực tiếp từ JWT token Narto trên cả narto-drama.com & nartodrama-api.online
function extractDirectMediaUrl(url) {
    if (!url || typeof url !== 'string') return url;
    if (typeof phimNganService.unwrapNartoMediaUrl === 'function') {
        try {
            const unwrapped = phimNganService.unwrapNartoMediaUrl(url);
            if (unwrapped && unwrapped !== url) return unwrapped;
        } catch (_) {}
    }
    try {
        const parsed = new URL(url);
        const host = parsed.hostname.toLowerCase();
        const isNartoHost =
            host === 'narto-drama.com' ||
            host.endsWith('.narto-drama.com') ||
            host === 'nartodrama-api.online' ||
            host.endsWith('.nartodrama-api.online');
        if (!isNartoHost) {
            return url;
        }
        if (!parsed.pathname.includes('/e/')) return url;
        const tokenMatch = parsed.pathname.match(/\/e\/[ms]\/([A-Za-z0-9_-]+)/);
        if (tokenMatch && tokenMatch[1]) {
            const b64 = tokenMatch[1].replace(/-/g, '+').replace(/_/g, '/');
            const rawPayload = Buffer.from(b64, 'base64').toString('utf8');
            const data = JSON.parse(rawPayload);
            if (data && typeof data.src === 'string' && /^https?:\/\//i.test(data.src)) {
                const srcParsed = new URL(data.src);
                if (srcParsed.protocol === 'http:' || srcParsed.protocol === 'https:') {
                    return srcParsed.href;
                }
            }
        }
    } catch (e) { }
    return url;
}

// 6b. Ultra-fast HLS Reverse Proxy (Hardened Anti-SSRF, Safe Redirects & Stream Error Shield)
const { signProxyUrl, trustUpstreamHost, validateSafeUpstreamUrl } = require('../lib/securityShield');

async function fetchUpstreamWithSafeRedirects(initialUrl, axiosOpts, maxHops = 2) {
    let currentUrl = initialUrl;
    for (let hop = 0; hop <= maxHops; hop++) {
        const res = await streamingAxios.get(currentUrl, {
            ...axiosOpts,
            maxRedirects: 0,
            validateStatus: status => status >= 200 && status < 400
        });
        if (res.status >= 300 && res.status < 400 && res.headers?.location) {
            try { res.data?.destroy?.(); } catch (_) {}
            if (hop >= maxHops) {
                throw new Error('Too many redirects');
            }
            const nextUrl = new URL(res.headers.location, currentUrl).href;
            const nextCheck = await validateSafeUpstreamUrl(nextUrl);
            if (!nextCheck.safe) {
                const err = new Error('Forbidden redirect upstream target');
                err.statusCode = 403;
                throw err;
            }
            currentUrl = nextCheck.url;
            continue;
        }
        res._finalUrl = currentUrl;
        return res;
    }
    throw new Error('Redirect resolution failed');
}

router.options('/proxy-hls', (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Range, Origin, Accept, Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
    return res.status(204).end();
});

router.get('/proxy-hls', async (req, res) => {
    const rawUrl = req.query.url;
    if (!rawUrl || typeof rawUrl !== 'string' || !/^https?:\/\//i.test(rawUrl)) {
        return res.status(400).send('Invalid or missing target URL');
    }

    try {
        let targetUrl = rawUrl;
        try {
            targetUrl = decodeURIComponent(rawUrl);
        } catch (e) {
            targetUrl = rawUrl;
        }

        // ⚡ Narto Direct CDN Extractor: chỉ trích xuất trên host narto-drama.com thật và LUÔN kiểm tra validateSafeUpstreamUrl
        // Tuyệt đối KHÔNG gọi trustUpstreamHost() trước khi xác thực URL để chống đầu độc allowlist / SSRF!
        const extractedUrl = extractDirectMediaUrl(targetUrl);
        let urlCheck;
        if (extractedUrl !== targetUrl) {
            // URL đích được giải mã từ JWT narto PHẢI tự vượt qua allowlist + anti-SSRF; nếu không thì chặn ngay 403
            urlCheck = await validateSafeUpstreamUrl(extractedUrl);
        } else {
            urlCheck = await validateSafeUpstreamUrl(targetUrl, { sig: req.query.sig });
        }

        if (!urlCheck || !urlCheck.safe) {
            return res.status(403).send('Forbidden upstream target');
        }
        targetUrl = urlCheck.url;

        const parsedTarget = urlCheck.parsed || new URL(targetUrl);
        const isM3u8 = targetUrl.includes('.m3u8') || targetUrl.endsWith('.m3u8') || parsedTarget.pathname.includes('/e/m/');

        const requestHeaders = {
            'User-Agent': req.headers['user-agent'] || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            'Referer': `${parsedTarget.protocol}//${parsedTarget.host}/`,
            'Origin': `${parsedTarget.protocol}//${parsedTarget.host}`
        };

        if (req.headers.range) {
            requestHeaders['Range'] = req.headers.range;
        }

        if (isM3u8) {
            // Fetch playlist as text (bounded 2MB) and rewrite relative links with HMAC sig
            const upstream = await fetchUpstreamWithSafeRedirects(targetUrl, {
                headers: requestHeaders,
                responseType: 'text',
                timeout: 10000,
                maxContentLength: 2 * 1024 * 1024,
                maxBodyLength: 2 * 1024 * 1024
            }, 2);
            const finalBaseUrl = upstream._finalUrl || targetUrl;

            res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
            res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=60');

            const content = typeof upstream.data === 'string' ? upstream.data : String(upstream.data || '');
            const lines = content.split(/\r?\n/);
            const rewritten = lines.map(line => {
                const trimmed = line.trim();
                if (!trimmed) return line;

                // Handle ANY tag containing URI="..." (EXT-X-KEY, EXT-X-MEDIA, EXT-X-MAP, etc.)
                if (trimmed.startsWith('#') && trimmed.includes('URI=')) {
                    return trimmed.replace(/URI=["']([^"']+)["']/gi, (match, tagUri) => {
                        try {
                            const resolvedUri = new URL(tagUri, finalBaseUrl).href;
                            trustUpstreamHost(resolvedUri);
                            const sig = signProxyUrl(resolvedUri);
                            return `URI="/phim-ngan/proxy-hls?url=${encodeURIComponent(resolvedUri)}&sig=${sig}"`;
                        } catch (e) {
                            return match;
                        }
                    });
                }

                // Any comment or tag line
                if (trimmed.startsWith('#')) return line;

                // Media segment or sub-playlist URL
                try {
                    const resolved = new URL(trimmed, finalBaseUrl).href;
                    trustUpstreamHost(resolved);
                    const sig = signProxyUrl(resolved);
                    return `/phim-ngan/proxy-hls?url=${encodeURIComponent(resolved)}&sig=${sig}`;
                } catch (e) {
                    return line;
                }
            }).join('\n');

            return res.send(rewritten);
        } else {
            // Binary media segment (.ts, .mp4, .m4s, etc.)
            const upstream = await fetchUpstreamWithSafeRedirects(targetUrl, {
                headers: requestHeaders,
                responseType: 'stream',
                timeout: 15000
            }, 2);

            res.status(upstream.status);
            if (upstream.headers['content-type']) res.setHeader('Content-Type', upstream.headers['content-type']);
            if (upstream.headers['content-length']) res.setHeader('Content-Length', upstream.headers['content-length']);
            if (upstream.headers['content-range']) res.setHeader('Content-Range', upstream.headers['content-range']);
            if (upstream.headers['accept-ranges']) res.setHeader('Accept-Ranges', upstream.headers['accept-ranges']);
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
            res.setHeader(
                'Cache-Control',
                upstream.status === 200 ? 'public, max-age=31536000, immutable' : 'public, max-age=3600'
            );

            pipeSafeUpstream(upstream.data, req, res, 'ProxyHLS', 30000);
        }
    } catch (err) {
        if (err && err.statusCode === 403) {
            return res.status(403).send('Forbidden upstream target');
        }
        console.warn(`[Proxy-HLS] Error streaming ${rawUrl}:`, err.message);
        if (!res.headersSent) {
            res.status(502).send('Error streaming media');
        }
    }
});

// 6c. Smart Poster Proxy (dùng streamingAxios Keep-Alive + safe stream error guard)
router.get(['/assets/poster/:file', '/poster/:file'], async (req, res) => {
    const file = req.params.file;
    const fallbackImg = path.join(__dirname, '..', 'public', 'images', 'avatar-default.png');
    if (!file || !/^[a-zA-Z0-9._-]+$/.test(file)) {
        return res.sendFile(fallbackImg);
    }
    const cdnUrl = `https://img.nartodrama-api.online/poster/${encodeURIComponent(file)}`;
    try {
        const upstream = await streamingAxios.get(cdnUrl, {
            responseType: 'stream',
            timeout: 5000,
            maxRedirects: 2,
            validateStatus: s => s >= 200 && s < 300
        });
        res.setHeader('Content-Type', upstream.headers['content-type'] || 'image/jpeg');
        res.setHeader('Cache-Control', 'public, max-age=604800');
        pipeSafeUpstream(upstream.data, req, res, 'PosterProxy', 10000);
    } catch (e) {
        if (!res.headersSent) {
            res.setHeader('Cache-Control', 'public, max-age=86400');
            res.sendFile(fallbackImg);
        }
    }
});

// 7. Subtitle Endpoint (Returns WEBVTT)
router.get(['/subtitle', '/subtitles'], async (req, res) => {
    const { dramaId, ep, lang } = req.query;
    if (!dramaId || !phimNganService.isSafeDramaId(String(dramaId).trim())) {
        return res.status(400).send('Invalid or missing dramaId');
    }
    try {
        const vtt = await phimNganService.getEpisodeSubtitle(dramaId, ep || 1, lang || 'vi_VN');
        if (!vtt) return res.status(404).send('No subtitles available');
        res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.send(vtt);
    } catch (err) {
        res.status(500).send('Error fetching subtitle');
    }
});

// 8. Subtitle JSON API (Returns VTT content or detailed reason)
router.get(['/api/subtitle', '/api/subtitles'], async (req, res) => {
    const { dramaId, ep, lang } = req.query;
    if (!dramaId || !phimNganService.isSafeDramaId(String(dramaId).trim())) {
        return res.status(400).json({ success: false, message: 'Invalid or missing dramaId' });
    }
    try {
        const result = await phimNganService.getEpisodeSubtitleResult(dramaId, ep || 1, lang || 'vi_VN');
        res.json(result);
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// 9. Batch Translate Trigger API (Admin Only — chống công khai DoS API Gemini/Disk)
router.all(['/api/batch-translate', '/batch-translate'], requireAdmin, async (req, res) => {
    const dramaId = req.body?.dramaId || req.query.dramaId;
    const start = req.body?.start || req.query.start;
    const end = req.body?.end || req.query.end;
    const delay = req.body?.delay || req.query.delay;
    if (!dramaId || !phimNganService.isSafeDramaId(String(dramaId).trim())) {
        return res.status(400).json({ success: false, message: 'Invalid or missing dramaId' });
    }
    const startEp = parseInt(start, 10) || 1;
    const endEp = parseInt(end, 10) || 50;
    const delayMs = parseInt(delay, 10) || 4000;
    const result = await phimNganService.batchTranslateDrama(dramaId, startEp, endEp, delayMs);
    res.json(result);
});

// 10. Focus Drama Pipeline (Chỉ chấp nhận dramaId hợp lệ có trong kho, giới hạn concurrency ở service)
router.all(['/api/focus', '/focus'], async (req, res) => {
    const dramaId = String(req.body?.dramaId || req.query.dramaId || '').trim();
    const ep = req.body?.ep || req.query.ep;
    if (!dramaId || !phimNganService.isSafeDramaId(dramaId)) {
        return res.status(400).json({ success: false, message: 'Invalid or missing dramaId' });
    }
    const queued = phimNganService.focusDrama(dramaId, parseInt(ep, 10) || 1);
    res.json({ success: true, queued: Boolean(queued), message: `Đã xử lý tín hiệu xem phim ${dramaId}` });
});

// 11. Get Ready Subtitles List for Drama
router.get(['/api/ready-subs', '/ready-subs'], async (req, res) => {
    const dramaId = String(req.query.dramaId || '').trim();
    if (!dramaId || !phimNganService.isSafeDramaId(dramaId)) {
        return res.status(400).json({ success: false, message: 'Invalid or missing dramaId' });
    }
    const ready = await phimNganService.getReadySubtitles(dramaId);
    res.json({ success: true, readyEpisodes: ready, totalReady: ready.length });
});

// 12. Out-of-Process Crawler Control & Status Endpoints (ZERO in-process crawler load trên server.js!)
function isCrawlerPidAlive(pid) {
    const num = parseInt(pid, 10);
    if (!Number.isFinite(num) || num <= 0) return false;
    try {
        process.kill(num, 0);
        return true;
    } catch (e) {
        return Boolean(e && e.code === 'EPERM');
    }
}

async function readCrawlerLockState() {
    try {
        const raw = await fsp.readFile(CRAWLER_LOCK_PATH, 'utf8');
        const parsed = JSON.parse(raw);
        const ageMs = parsed?.startedAt ? (Date.now() - new Date(parsed.startedAt).getTime()) : CRAWLER_LOCK_STALE_MS + 1;
        const alive = parsed?.pid ? isCrawlerPidAlive(parsed.pid) : false;
        if (alive && ageMs < CRAWLER_LOCK_STALE_MS) {
            return { running: true, pid: parsed.pid, startedAt: parsed.startedAt || null };
        }
    } catch (_) {}
    return { running: false, pid: null, startedAt: null };
}

router.get(['/api/crawler/status', '/crawler/status'], requireAdmin, async (req, res) => {
    try {
        const [lockState, savedStatus] = await Promise.all([
            readCrawlerLockState(),
            fsp.readFile(CRAWLER_STATUS_PATH, 'utf8').then(JSON.parse).catch(() => null)
        ]);

        const base = savedStatus && typeof savedStatus === 'object' ? savedStatus : {
            totalFound: 0,
            totalScanned: 0,
            totalAdded: 0,
            totalPlayable: 0,
            rejectedCount: 0,
            addedBySource: { vietshort: 0, narto: 0 },
            pruneStats: { checked: 0, failed: 0, quarantined: 0, cursor: 0, lastPrunedAt: null },
            currentDrama: null,
            lastRunTime: null,
            lastCompletedTime: null,
            logs: []
        };

        return res.json({
            ...base,
            isRunning: lockState.running,
            workerPid: lockState.pid,
            lockStartedAt: lockState.startedAt,
            mode: 'out-of-process'
        });
    } catch (err) {
        return res.status(500).json({ success: false, message: err.message });
    }
});

router.all(['/api/crawler/start', '/crawler/start'], requireAdmin, async (req, res) => {
    try {
        const lockState = await readCrawlerLockState();
        if (lockState.running) {
            return res.json({
                success: false,
                isRunning: true,
                workerPid: lockState.pid,
                message: `Tiến trình crawler độc lập đang chạy (PID ${lockState.pid}).`
            });
        }

        const rawMax = parseInt(req.body?.max || req.query?.max, 10) || 20;
        const max = Math.min(Math.max(rawMax, 1), 50);
        const rawSource = String(req.body?.source || req.query?.source || 'all').trim().toLowerCase();
        const source = ['all', 'vietshort', 'narto'].includes(rawSource) ? rawSource : 'all';
        const rawPrune = req.body?.prune ?? req.query?.prune;
        const shouldPrune = rawPrune === undefined ? true : !(['0', 'false', 'no'].includes(String(rawPrune).toLowerCase()));

        const workerArgs = [
            CRAWLER_WORKER_SCRIPT,
            '--once',
            `--max=${max}`,
            `--source=${source}`
        ];
        if (shouldPrune) workerArgs.push('--prune');

        const child = spawn(process.execPath, workerArgs, {
            cwd: path.join(__dirname, '..'),
            detached: true,
            stdio: 'ignore',
            windowsHide: true
        });
        child.unref();

        return res.json({
            success: true,
            spawned: true,
            workerPid: child.pid,
            options: { max, source, prune: shouldPrune },
            message: `Đã khởi chạy worker cào phim độc lập (PID ${child.pid}, max=${max}, source=${source}).`
        });
    } catch (err) {
        return res.status(500).json({ success: false, message: err.message });
    }
});

// 13. Phim Ngắn Library & History API (MongoDB for logged-in users, fallback localStorage for guests)
const MAX_SHORT_DRAMA_HISTORY = 200;
const MAX_SHORT_DRAMA_FAVORITES = 200;
const MAX_SHORT_DRAMA_PLAYLISTS = 100;

function sanitizeShortDramaLibraryItem(item) {
    if (!item || !item.id) return null;
    return {
        id: String(item.id).slice(0, 80),
        title: String(item.title || '').slice(0, 200),
        cover: String(item.cover || '').slice(0, 500),
        epNo: Math.max(1, parseInt(item.epNo, 10) || 1),
        totalEpisodes: Math.max(1, parseInt(item.totalEpisodes, 10) || 1),
        watched_at: item.watched_at ? new Date(item.watched_at) : new Date()
    };
}

// GET /phim-ngan/api/library - lấy dữ liệu 3 mục (Đã xem gần đây, Yêu thích, Danh sách phát) từ MongoDB nếu đã đăng nhập
router.get('/api/library', optionalAuth, async (req, res) => {
    try {
        if (!req.user) {
            return res.json({
                success: true,
                loggedIn: false,
                history: [],
                favorites: [],
                playlists: []
            });
        }

        const doc = await WatchHistory.findOne({ user_id: req.user.id })
            .select('short_drama_history short_drama_favorites short_drama_playlists')
            .lean();
        return res.json({
            success: true,
            loggedIn: true,
            user_id: req.user.id,
            history: doc?.short_drama_history || [],
            favorites: doc?.short_drama_favorites || [],
            playlists: doc?.short_drama_playlists || []
        });
    } catch (err) {
        console.error('[PhimNgan Route] Error fetching library from MongoDB:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server khi tải thư viện từ MongoDB.' });
    }
});

// POST /phim-ngan/api/history - lưu lịch sử xem phim ngắn vào MongoDB nếu đã đăng nhập
router.post('/api/history', optionalAuth, async (req, res) => {
    try {
        const { id, title, cover, epNo, totalEpisodes, currentTime, duration } = req.body;
        if (!id) return res.status(400).json({ success: false, message: 'Thiếu drama ID' });

        if (!req.user) {
            return res.json({
                success: true,
                loggedIn: false,
                message: 'Chưa đăng nhập — lưu lịch sử trên thiết bị (localStorage).'
            });
        }

        const userId = req.user.id;
        let doc = await WatchHistory.findOne({ user_id: userId });
        if (!doc) doc = await WatchHistory.create({ user_id: userId });

        if (!Array.isArray(doc.short_drama_history)) {
            doc.short_drama_history = [];
        }

        // Lọc bỏ entry cũ nếu đã có phim này
        doc.short_drama_history = doc.short_drama_history.filter(h => h && String(h.id) !== String(id));

        // Thêm vào đầu danh sách với mốc thời gian đang xem
        doc.short_drama_history.unshift({
            id: String(id),
            title: title || '',
            cover: cover || '',
            epNo: parseInt(epNo, 10) || 1,
            totalEpisodes: parseInt(totalEpisodes, 10) || 1,
            currentTime: Math.floor(currentTime || 0),
            duration: Math.floor(duration || 0),
            watched_at: new Date(),
            timestamp: Date.now()
        });

        // Giới hạn max 200 phim
        if (doc.short_drama_history.length > MAX_SHORT_DRAMA_HISTORY) {
            doc.short_drama_history = doc.short_drama_history.slice(0, MAX_SHORT_DRAMA_HISTORY);
        }

        await doc.save();
        return res.json({
            success: true,
            loggedIn: true,
            message: 'Đã lưu lịch sử xem phim ngắn vào MongoDB thành công.'
        });
    } catch (err) {
        console.error('[PhimNgan Route] Error saving watch history to MongoDB:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server khi lưu lịch sử vào MongoDB.' });
    }
});

// POST /phim-ngan/api/sync-library - Đồng bộ dữ liệu từ localStorage sang MongoDB khi đăng nhập
router.post('/api/sync-library', optionalAuth, async (req, res) => {
    try {
        if (!req.user) {
            return res.status(401).json({ success: false, message: 'Chưa đăng nhập' });
        }

        const { history = [], favorites = [], playlists = [] } = req.body;
        const userId = req.user.id;
        let doc = await WatchHistory.findOne({ user_id: userId });
        if (!doc) doc = await WatchHistory.create({ user_id: userId });

        if (!Array.isArray(doc.short_drama_history)) doc.short_drama_history = [];
        if (!Array.isArray(doc.short_drama_favorites)) doc.short_drama_favorites = [];
        if (!Array.isArray(doc.short_drama_playlists)) doc.short_drama_playlists = [];

        // Đồng bộ lịch sử
        if (Array.isArray(history) && history.length > 0) {
            history.forEach(item => {
                if (!item || !item.id) return;
                const existingIdx = doc.short_drama_history.findIndex(h => h && String(h.id) === String(item.id));
                const entry = {
                    id: String(item.id),
                    title: item.title || '',
                    cover: item.cover || '',
                    epNo: parseInt(item.epNo, 10) || 1,
                    totalEpisodes: parseInt(item.totalEpisodes, 10) || 1,
                    currentTime: Math.floor(item.currentTime || 0),
                    duration: Math.floor(item.duration || 0),
                    watched_at: item.watched_at ? new Date(item.watched_at) : new Date(),
                    timestamp: item.timestamp || Date.now()
                };
                if (existingIdx !== -1) {
                    if ((entry.timestamp || 0) >= (doc.short_drama_history[existingIdx].timestamp || 0)) {
                        doc.short_drama_history[existingIdx] = entry;
                    }
                } else {
                    doc.short_drama_history.push(entry);
                }
            });
            doc.short_drama_history.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
            if (doc.short_drama_history.length > MAX_SHORT_DRAMA_HISTORY) {
                doc.short_drama_history = doc.short_drama_history.slice(0, MAX_SHORT_DRAMA_HISTORY);
            }
        }

        // Đồng bộ yêu thích (sanitized & capped max 200)
        if (Array.isArray(favorites) && favorites.length > 0) {
            favorites.slice(0, MAX_SHORT_DRAMA_FAVORITES).forEach(item => {
                const clean = sanitizeShortDramaLibraryItem(item);
                if (!clean) return;
                if (!doc.short_drama_favorites.some(f => f && String(f.id) === clean.id)) {
                    doc.short_drama_favorites.push(clean);
                }
            });
            if (doc.short_drama_favorites.length > MAX_SHORT_DRAMA_FAVORITES) {
                doc.short_drama_favorites = doc.short_drama_favorites.slice(0, MAX_SHORT_DRAMA_FAVORITES);
            }
        }

        // Đồng bộ danh sách phát (sanitized & capped max 100)
        if (Array.isArray(playlists) && playlists.length > 0) {
            playlists.slice(0, MAX_SHORT_DRAMA_PLAYLISTS).forEach(pl => {
                const clean = sanitizeShortDramaLibraryItem(pl);
                if (!clean) return;
                if (!doc.short_drama_playlists.some(p => p && String(p.id) === clean.id)) {
                    doc.short_drama_playlists.push(clean);
                }
            });
            if (doc.short_drama_playlists.length > MAX_SHORT_DRAMA_PLAYLISTS) {
                doc.short_drama_playlists = doc.short_drama_playlists.slice(0, MAX_SHORT_DRAMA_PLAYLISTS);
            }
        }

        await doc.save();
        return res.json({
            success: true,
            loggedIn: true,
            history: doc.short_drama_history,
            favorites: doc.short_drama_favorites,
            playlists: doc.short_drama_playlists
        });
    } catch (err) {
        console.error('[PhimNgan Route] Error syncing library to MongoDB:', err);
        return res.status(500).json({ success: false, message: 'Lỗi đồng bộ vào MongoDB.' });
    }
});

// POST /phim-ngan/api/favorite-toggle - Thích / bỏ thích phim ngắn (lưu vào MongoDB nếu đã login)
router.post('/api/favorite-toggle', optionalAuth, async (req, res) => {
    try {
        const { id, title, cover, epNo, totalEpisodes } = req.body;
        if (!id) return res.status(400).json({ success: false, message: 'Thiếu drama ID' });

        if (!req.user) {
            return res.json({ success: true, loggedIn: false, message: 'Khách — lưu ở localStorage' });
        }

        const userId = req.user.id;
        let doc = await WatchHistory.findOne({ user_id: userId });
        if (!doc) doc = await WatchHistory.create({ user_id: userId });

        if (!Array.isArray(doc.short_drama_favorites)) doc.short_drama_favorites = [];

        const idx = doc.short_drama_favorites.findIndex(f => f && String(f.id) === String(id));
        let added = false;
        if (idx === -1) {
            doc.short_drama_favorites.unshift(sanitizeShortDramaLibraryItem({
                id, title, cover, epNo, totalEpisodes
            }));
            if (doc.short_drama_favorites.length > MAX_SHORT_DRAMA_FAVORITES) {
                doc.short_drama_favorites = doc.short_drama_favorites.slice(0, MAX_SHORT_DRAMA_FAVORITES);
            }
            added = true;
        } else {
            doc.short_drama_favorites.splice(idx, 1);
        }

        await doc.save();
        return res.json({
            success: true,
            loggedIn: true,
            added,
            favorites: doc.short_drama_favorites
        });
    } catch (err) {
        console.error('[PhimNgan Route] Error toggling favorite:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// POST /phim-ngan/api/playlist-toggle - Thêm / xóa phim vào danh sách phát (lưu vào MongoDB nếu đã login)
router.post('/api/playlist-toggle', optionalAuth, async (req, res) => {
    try {
        const { id, title, cover, epNo, totalEpisodes } = req.body;
        if (!id) return res.status(400).json({ success: false, message: 'Thiếu drama ID' });

        if (!req.user) {
            return res.json({ success: true, loggedIn: false, message: 'Khách — lưu ở localStorage' });
        }

        const userId = req.user.id;
        let doc = await WatchHistory.findOne({ user_id: userId });
        if (!doc) doc = await WatchHistory.create({ user_id: userId });

        if (!Array.isArray(doc.short_drama_playlists)) doc.short_drama_playlists = [];

        const idx = doc.short_drama_playlists.findIndex(f => f && String(f.id) === String(id));
        let added = false;
        if (idx === -1) {
            doc.short_drama_playlists.unshift(sanitizeShortDramaLibraryItem({
                id, title, cover, epNo, totalEpisodes
            }));
            if (doc.short_drama_playlists.length > MAX_SHORT_DRAMA_PLAYLISTS) {
                doc.short_drama_playlists = doc.short_drama_playlists.slice(0, MAX_SHORT_DRAMA_PLAYLISTS);
            }
            added = true;
        } else {
            doc.short_drama_playlists.splice(idx, 1);
        }

        await doc.save();
        return res.json({
            success: true,
            loggedIn: true,
            added,
            playlists: doc.short_drama_playlists
        });
    } catch (err) {
        console.error('[PhimNgan Route] Error toggling playlist:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// DELETE /phim-ngan/api/history/:dramaId - Xóa 1 phim khỏi lịch sử
router.delete('/api/history/:dramaId', optionalAuth, async (req, res) => {
    try {
        const { dramaId } = req.params;
        if (!req.user) return res.json({ success: true, loggedIn: false });

        const doc = await WatchHistory.findOne({ user_id: req.user.id });
        if (doc && Array.isArray(doc.short_drama_history)) {
            doc.short_drama_history = doc.short_drama_history.filter(h => h && String(h.id) !== String(dramaId));
            await doc.save();
        }
        return res.json({ success: true, loggedIn: true, message: 'Đã xóa phim khỏi lịch sử.' });
    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// DELETE /phim-ngan/api/history - Xóa sạch lịch sử xem phim ngắn
router.delete('/api/history', optionalAuth, async (req, res) => {
    try {
        if (!req.user) return res.json({ success: true, loggedIn: false });
        await WatchHistory.findOneAndUpdate({ user_id: req.user.id }, { short_drama_history: [] });
        return res.json({ success: true, loggedIn: true, message: 'Đã xóa toàn bộ lịch sử xem phim ngắn.' });
    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

module.exports = router;
