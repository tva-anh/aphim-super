/**
 * routes/reels.routes.js
 * 🎬 APhim Reels & Review Hub Routes
 * Powers TikTok-style vertical streaming, movie reviews, and instant watch CTA.
 */

const express = require('express');
const axios = require('axios');
const https = require('https');
const pageRouter = express.Router();
const apiRouter = express.Router();
const {
    getReelsFeed,
    searchMovieReels,
    findLocalReelBySlug,
    formatReelItem,
    searchYouTubeMovieReviews,
    removeVietnameseTones,
    boundedMapSet,
    INITIAL_CURATED_REVIEWS,
    INITIAL_CURATED_REELS
} = require('../lib/reels.service');

const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const SLUG_RE = /^[a-z0-9-]{1,120}$/;

function sanitizeQuery(raw, maxLen = 80) {
    return String(raw || '').trim().slice(0, maxLen);
}

function clampInt(val, min, max, fallback) {
    const n = parseInt(val, 10);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
}

// Pooled HTTPS agent + size cap cho toàn bộ outbound request từ reels routes
const reelsSuggestHttpsAgent = new https.Agent({
    family: 4,
    keepAlive: true,
    maxSockets: 30,
    maxFreeSockets: 10,
    timeout: 10000
});
const ROUTE_AXIOS_DEFAULTS = {
    httpsAgent: reelsSuggestHttpsAgent,
    maxContentLength: 2 * 1024 * 1024,
    maxBodyLength: 2 * 1024 * 1024
};

function setPublicJsonEdgeCache(res) {
    res.set({
        'Cache-Control': 'public, max-age=300, s-maxage=1800, stale-while-revalidate=3600',
        'CDN-Cache-Control': 'public, max-age=1800, stale-while-revalidate=3600',
        'Cloudflare-CDN-Cache-Control': 'public, max-age=1800, stale-while-revalidate=3600'
    });
}

function setPrivateNoStore(res) {
    res.set({
        'Cache-Control': 'private, no-store',
        'CDN-Cache-Control': 'no-store',
        'Cloudflare-CDN-Cache-Control': 'no-store'
    });
}

function setSeoSubrouteEdgeCache(res, extraHeaders = {}) {
    res.set({
        'Cache-Control': 'public, max-age=120, s-maxage=600, stale-while-revalidate=3600',
        'CDN-Cache-Control': 'public, max-age=600, stale-while-revalidate=3600',
        'Cloudflare-CDN-Cache-Control': 'public, max-age=600, stale-while-revalidate=3600',
        ...extraHeaders
    });
}

function renderReviewNotFound(res) {
    setPrivateNoStore(res);
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    return res.status(404).render('reels', {
        title: 'Không Tìm Thấy Video Review Phim - APhim',
        metaDescription: 'Video review phim không tồn tại hoặc đã bị gỡ bỏ. Khám phá thêm hàng trăm video review phim hay tại APhim.',
        canonicalUrl: 'https://aphim.store/reels',
        noindex: true,
        nofollow: true,
        robotsMeta: 'noindex, nofollow',
        ogImage: 'https://aphim.store/android-chrome-512x512.png',
        ogType: 'website',
        currentTab: 'review',
        initialReels: [],
        searchKeyword: ''
    });
}

const unknownReviewSlugCache = new Map();
const MAX_UNKNOWN_SLUG_CACHE = 500;
const UNKNOWN_SLUG_TTL = 10 * 60 * 1000; // 10 phút negative cache

const resolvedReviewSlugCache = new Map();
const MAX_RESOLVED_SLUG_CACHE = 200;
const RESOLVED_SLUG_TTL = 30 * 60 * 1000; // 30 phút cache review slug đã khớp

function getCookieValue(req, name) {
    if (req.cookies && req.cookies[name]) return req.cookies[name];
    if (req.headers && req.headers.cookie) {
        const match = req.headers.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
        if (match) {
            try {
                return decodeURIComponent(match[1]);
            } catch (e) {
                return match[1];
            }
        }
    }
    return null;
}

// Helper: Mapping thể loại & quốc gia sang tên tiếng Việt hiển thị chuẩn SEO
const GENRE_LABELS = {
    'hanh-dong': 'Hành Động',
    'tinh-cam': 'Tình Cảm',
    'co-trang': 'Cổ Trang',
    'kinh-di': 'Kinh Dị',
    'hai-huoc': 'Hài Hước',
    'vien-tuong': 'Viễn Tưởng',
    'tam-ly': 'Tâm Lý',
    'vo-thuat': 'Võ Thuật',
    'hoat-hinh': 'Hoạt Hình Anime',
    'chinh-kich': 'Chính Kịch',
    'hinh-su': 'Hình Sự',
    'tai-lieu': 'Tài Liệu',
    'phieu-luu': 'Phiêu Lưu',
    'gia-dinh': 'Gia Đình',
    'bi-an': 'Bí Ẩn',
    'hoc-duong': 'Học Đường',
    'than-thoai': 'Thần Thoại'
};

const COUNTRY_LABELS = {
    'viet-nam': 'Việt Nam',
    'han-quoc': 'Hàn Quốc',
    'trung-quoc': 'Trung Quốc',
    'au-my': 'Âu Mỹ',
    'thai-lan': 'Thái Lan',
    'nhat-ban': 'Nhật Bản',
    'hong-kong': 'Hồng Kông',
    'dai-loan': 'Đài Loan',
    'an-do': 'Ấn Độ',
    'anh': 'Anh',
    'phap': 'Pháp',
    'duc': 'Đức',
    'canada': 'Canada'
};

function cleanReelsSeoText(str) {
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

function truncateReelsWords(text, maxLen, suffix = '...') {
    const clean = cleanReelsSeoText(text);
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

function formatReelsTitle(rawTitle, maxLen = 65) {
    const clean = cleanReelsSeoText(rawTitle);
    if (!clean) return 'Review Phim Hay Mới Nhất 2026 - APhim';
    if (clean.length <= maxLen) return clean;
    const brand = ' - APhim';
    const normalized = clean
        .replace(/\s*\|\s*APhim\s+Super$/i, brand)
        .replace(/\s*\|\s*APhim$/i, brand);
    if (normalized.length <= maxLen) return normalized;
    if (normalized.endsWith(brand)) {
        const main = normalized.slice(0, normalized.length - brand.length).trim();
        return `${truncateReelsWords(main, maxLen - brand.length, '...')}${brand}`;
    }
    return truncateReelsWords(normalized, maxLen, '...');
}

function formatReelsDesc(rawDesc, maxLen = 155) {
    return truncateReelsWords(rawDesc, maxLen, '...');
}

// Helper: Xây dựng Schema.org JSON-LD VideoObject & ItemList & Breadcrumbs cho Google Rich Snippets chuẩn 5 sao
function buildReelsSeoSchema({ title, description, canonicalUrl, featuredItem, items = [] }) {
    const schemas = [];

    // 1. BreadcrumbList Schema (Thanh điều hướng phân cấp trên kết quả Google)
    schemas.push({
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        "itemListElement": [
            {
                "@type": "ListItem",
                "position": 1,
                "name": "Trang Chủ",
                "item": "https://aphim.store/"
            },
            {
                "@type": "ListItem",
                "position": 2,
                "name": "Review Phim Hay",
                "item": "https://aphim.store/reels"
            },
            ...(featuredItem ? [{
                "@type": "ListItem",
                "position": 3,
                "name": `Review Phim ${featuredItem.movieTitle || featuredItem.title || 'Mới'}`,
                "item": canonicalUrl
            }] : [])
        ]
    });

    // 2. VideoObject Schema (Google Video Rich Results & Universal Video Search)
    if (featuredItem && (featuredItem.yt || featuredItem.slug)) {
        const rawYt = featuredItem.yt || '';
        const mTitle = featuredItem.movieTitle || featuredItem.title || 'Review Phim';
        const origTitle = featuredItem.originTitle || '';
        const year = String(featuredItem.year || '2026');

        // Tính toán duration chuẩn ISO 8601 (PT...M...S)
        let durationSec = featuredItem.durationSeconds;
        if (!durationSec && featuredItem.duration) {
            const parts = String(featuredItem.duration).trim().split(':').map(p => parseInt(p, 10) || 0);
            if (parts.length === 3) durationSec = parts[0] * 3600 + parts[1] * 60 + parts[2];
            else if (parts.length === 2) durationSec = parts[0] * 60 + parts[1];
            else durationSec = parseInt(featuredItem.duration, 10) || 0;
        }
        if (!durationSec || durationSec <= 0) {
            durationSec = 1200; // 20 phút mặc định cho video review
        }
        const hours = Math.floor(durationSec / 3600);
        const minutes = Math.floor((durationSec % 3600) / 60);
        const seconds = durationSec % 60;
        const isoDuration = hours > 0 ? `PT${hours}H${minutes}M${seconds}S` : `PT${minutes}M${seconds}S`;

        // Chuẩn hóa uploadDate chuẩn ISO 8601
        let uploadDate = new Date().toISOString();
        if (featuredItem.publishedAt) {
            try {
                const parsed = new Date(featuredItem.publishedAt);
                if (!isNaN(parsed.getTime())) uploadDate = parsed.toISOString();
            } catch (e) {}
        }

        // Tạo mảng Thumbnail đa tỷ lệ (16:9, 4:3, 1:1) độ nét cao, luôn có fallback chắc chắn 100% không trả về 404
        const thumbUrls = [];
        if (featuredItem.poster && featuredItem.poster.startsWith('http')) {
            thumbUrls.push(featuredItem.poster);
        }
        if (rawYt) {
            thumbUrls.push(`https://i.ytimg.com/vi/${rawYt}/hqdefault.jpg`);
            thumbUrls.push(`https://i.ytimg.com/vi/${rawYt}/mqdefault.jpg`);
            thumbUrls.push(`https://i.ytimg.com/vi/${rawYt}/hq720.jpg`);
            thumbUrls.push(`https://i.ytimg.com/vi/${rawYt}/maxresdefault.jpg`);
        }
        if (featuredItem.thumb && featuredItem.thumb.startsWith('http')) {
            thumbUrls.push(featuredItem.thumb);
        }
        thumbUrls.push('https://aphim.store/android-chrome-512x512.png');
        const uniqueThumbnails = [...new Set(thumbUrls.filter(Boolean))];

        // Key Moments (Clip Schema) cho Google Search - Hiển thị các mốc thời gian tua trực tiếp trên kết quả tìm kiếm Google
        const clip1End = Math.max(60, Math.floor(durationSec * 0.15));
        const clip2End = Math.max(clip1End + 120, Math.floor(durationSec * 0.55));
        const clip3End = Math.max(clip2End + 120, Math.floor(durationSec * 0.85));

        const clips = [
            {
                "@type": "Clip",
                "name": "00:00 - Mở đầu & Giới thiệu nhân vật",
                "startOffset": 0,
                "endOffset": clip1End,
                "url": `${canonicalUrl}#t=0`
            },
            {
                "@type": "Clip",
                "name": `0${Math.floor(clip1End / 60)}:00 - Diễn biến cốt truyện & Cao trào`,
                "startOffset": clip1End,
                "endOffset": clip2End,
                "url": `${canonicalUrl}#t=${clip1End}`
            },
            {
                "@type": "Clip",
                "name": `${Math.floor(clip2End / 60)}:00 - Bước ngoặt kịch tính & Đại kết cục`,
                "startOffset": clip2End,
                "endOffset": clip3End,
                "url": `${canonicalUrl}#t=${clip2End}`
            },
            {
                "@type": "Clip",
                "name": `${Math.floor(clip3End / 60)}:00 - Đánh giá, Phân tích ý nghĩa & Kết luận`,
                "startOffset": clip3End,
                "endOffset": durationSec,
                "url": `${canonicalUrl}#t=${clip3End}`
            }
        ];

        const videoSchema = {
            "@context": "https://schema.org",
            "@type": "VideoObject",
            "name": `Review Phim ${mTitle} (${year}) - Tóm Tắt Trọn Bộ & Đánh Giá Chi Tiết`,
            "description": featuredItem.desc || featuredItem.description || `Xem video review phim ${mTitle} (${origTitle ? origTitle + ' - ' : ''}${year}) tóm tắt toàn bộ diễn biến, phân tích cao trào kịch tính và giải thích đoạn kết chi tiết. Bấm xem trọn bộ phim Full HD Vietsub tại APhim Super.`,
            "thumbnailUrl": uniqueThumbnails,
            "uploadDate": uploadDate,
            "duration": isoDuration,
            "embedUrl": rawYt ? `https://www.youtube-nocookie.com/embed/${rawYt}` : canonicalUrl,
            "inLanguage": "vi",
            "isFamilyFriendly": true,
            "genre": Array.isArray(featuredItem.categories) && featuredItem.categories.length > 0 ? featuredItem.categories : ['Phim Hay', 'Review Phim'],
            "keywords": [
                `review phim ${mTitle}`,
                `tóm tắt phim ${mTitle}`,
                `review ${mTitle} ${year}`,
                `giải thích cái kết phim ${mTitle}`,
                `xem review phim ${mTitle}`,
                `aphim reels`
            ],
            "aggregateRating": {
                "@type": "AggregateRating",
                "ratingValue": String(featuredItem.rating10 || "9.5"),
                "bestRating": "10",
                "worstRating": "1",
                "ratingCount": parseInt(String(featuredItem.likes || '4500').replace(/[^0-9]/g, ''), 10) || 4500
            },
            "hasPart": clips,
            "potentialAction": [
                {
                    "@type": "SeekToAction",
                    "target": `${canonicalUrl}?t={seek_to_second_number}`,
                    "startOffset-input": "required name=seek_to_second_number"
                },
                {
                    "@type": "WatchAction",
                    "target": `https://aphim.store/phim/${featuredItem.slug || 'phim'}`
                }
            ],
            "about": {
                "@type": "Movie",
                "name": mTitle,
                "alternateName": origTitle || undefined,
                "image": uniqueThumbnails,
                "dateCreated": `${year}-01-01`,
                "genre": Array.isArray(featuredItem.categories) ? featuredItem.categories : ['Phim Hay'],
                "url": `https://aphim.store/phim/${featuredItem.slug || ''}`
            },
            "interactionStatistic": [
                {
                    "@type": "InteractionCounter",
                    "interactionType": { "@type": "WatchAction" },
                    "userInteractionCount": parseInt(String(featuredItem.views || '120000').replace(/[^0-9]/g, ''), 10) || 120000
                },
                {
                    "@type": "InteractionCounter",
                    "interactionType": { "@type": "LikeAction" },
                    "userInteractionCount": parseInt(String(featuredItem.likes || '4500').replace(/[^0-9]/g, ''), 10) || 4500
                }
            ],
            "author": {
                "@type": "Organization",
                "name": "APhim Super",
                "url": "https://aphim.store/"
            },
            "publisher": {
                "@type": "Organization",
                "name": "APhim Super",
                "url": "https://aphim.store/",
                "logo": {
                    "@type": "ImageObject",
                    "url": "https://aphim.store/android-chrome-512x512.png",
                    "width": 512,
                    "height": 512
                }
            }
        };

        schemas.push(videoSchema);
    }

    // 3. ItemList Schema (Carousel Video liên quan trên Google Search)
    if (items && items.length > 0) {
        schemas.push({
            "@context": "https://schema.org",
            "@type": "ItemList",
            "name": "Danh Sách Video Review Phim Mới & Thịnh Hành Nhất",
            "itemListElement": items.slice(0, 10).map((it, idx) => ({
                "@type": "ListItem",
                "position": idx + 1,
                "url": `https://aphim.store/reels/review/${it.slug || it.yt}`,
                "name": it.movieTitle || it.title || "Review Phim Hay",
                "image": it.poster || it.thumb || "https://aphim.store/android-chrome-512x512.png"
            }))
        });
    }

    return {
        "@context": "https://schema.org",
        "@graph": schemas
    };
}

// ── GET /reels (SSR Main Page with Pre-buffered Initial Reels) ─────────────────
pageRouter.get('/', async (req, res) => {
    try {
        const rawTab = String(req.query.tab || 'review').toLowerCase();
        const tab = (rawTab === 'reel' || rawTab === 'for-you') ? 'reel' : 'review';
        const page = clampInt(req.query.page, 1, 100, 1);
        const searchKeyword = sanitizeQuery(req.query.q || req.query.genre || req.query.country || req.query.filter || req.query.list, 80);
        const cookieInterests = getCookieValue(req, 'aphim_user_interests');
        const cookieWatched = getCookieValue(req, 'aphim_watched_reels');
        const interestsParam = req.query.interests ? sanitizeQuery(req.query.interests, 500) : (cookieInterests || null);
        const watchedParam = req.query.watched ? sanitizeQuery(req.query.watched, 2000) : (cookieWatched || null);

        let initialItems = [];

        // Nếu có tìm kiếm từ khóa phim hoặc thể loại cụ thể
        if (searchKeyword && searchKeyword.length > 1) {
            initialItems = await searchMovieReels(searchKeyword, tab);
        }

        // Nếu không có kết quả tìm kiếm hoặc không có query, lấy feed mặc định với thuật toán cá nhân hóa
        if (initialItems.length === 0) {
            const feedData = await getReelsFeed({
                tab,
                page,
                limit: 15,
                shuffle: true,
                interests: interestsParam,
                watched: watchedParam
            });
            initialItems = feedData.items;
        }

        const currentYear = Math.max(2026, new Date().getFullYear());
        const pageTitle = formatReelsTitle(
            tab === 'review'
                ? `Review Phim Hay Mới Nhất ${currentYear} - Tóm Tắt Phim - APhim`
                : `Reels Phim Ngắn & Trích Đoạn Hot ${currentYear} - APhim`,
            65
        );

        const metaDescription = formatReelsDesc('Xem video Review phim hay, tóm tắt trọn bộ phim chiếu rạp, anime Vietsub Thuyết Minh Full HD theo phong cách lướt dọc mượt mà tại APhim.', 155);
        const canonicalUrl = `https://aphim.store/reels${rawTab === 'reel' || rawTab === 'for-you' ? '?tab=reel' : ''}`;
        const featuredItem = initialItems[0] || null;

        const hasQueryFilter = Boolean(
            req.query.q || req.query.genre || req.query.country ||
            req.query.filter || req.query.list || req.query.interests ||
            req.query.watched || (req.query.page && String(req.query.page) !== '1')
        );
        const hasPersonalCookie = Boolean(cookieInterests || cookieWatched);
        const hasSearchFilter = hasQueryFilter || hasPersonalCookie;

        const seoSchema = buildReelsSeoSchema({
            title: pageTitle,
            description: metaDescription,
            canonicalUrl,
            featuredItem,
            items: initialItems
        });

        if (hasSearchFilter) {
            res.set({
                'Cache-Control': 'private, no-store',
                'CDN-Cache-Control': 'no-store',
                'Cloudflare-CDN-Cache-Control': 'no-store',
                'X-Response-Time-Optimization': 'Instant-Memory-Cache-v2'
            });
        } else {
            res.set({
                'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
                'CDN-Cache-Control': 'public, max-age=300, stale-while-revalidate=600',
                'Cloudflare-CDN-Cache-Control': 'public, max-age=300, stale-while-revalidate=600',
                'X-Response-Time-Optimization': 'Instant-Memory-Cache-v2'
            });
        }
        if (hasQueryFilter) {
            res.setHeader('X-Robots-Tag', 'noindex, follow');
        }

        res.render('reels', {
            title: pageTitle,
            metaDescription,
            metaKeywords: `review phim hay ${currentYear}, tóm tắt phim, reels phim ngắn, review phim chiếu rạp, phim Vietsub Full HD, APhim`,
            canonicalUrl,
            noindex: hasQueryFilter,
            robotsMeta: hasQueryFilter ? 'noindex, follow' : undefined,
            ogImage: featuredItem?.poster || featuredItem?.thumb || 'https://aphim.store/android-chrome-512x512.png',
            ogType: 'video.other',
            schemaData: seoSchema,
            currentTab: tab,
            initialReels: initialItems,
            searchKeyword
        });
    } catch (err) {
        console.error('❌ [Reels Route Error]:', err.message);
        setPrivateNoStore(res);
        res.status(500).render('reels', {
            title: 'Reels & Review Phim | APhim Super',
            metaDescription: 'Lướt xem video review phim ngắn phong cách TikTok',
            canonicalUrl: 'https://aphim.store/reels',
            noindex: true,
            robotsMeta: 'noindex, nofollow',
            currentTab: 'review',
            initialReels: [],
            searchKeyword: ''
        });
    }
});

// ── GET /reels/review/:slug (SEO Deep Link cho từng phim cụ thể) ─────────────
pageRouter.get('/review/:slug', async (req, res) => {
    try {
        const rawSlug = String(req.params.slug || '').trim().toLowerCase();
        if (!rawSlug || !SLUG_RE.test(rawSlug)) {
            return renderReviewNotFound(res);
        }

        // Negative-cache 10 phút cho các slug không tồn tại (chặn crawl DoS / soft-404)
        if (unknownReviewSlugCache.has(rawSlug)) {
            const negTs = unknownReviewSlugCache.get(rawSlug);
            if (Date.now() - negTs < UNKNOWN_SLUG_TTL) {
                return renderReviewNotFound(res);
            }
            unknownReviewSlugCache.delete(rawSlug);
        }

        let targetItem = null;

        // 0. Kiểm tra cache đã resolve
        if (resolvedReviewSlugCache.has(rawSlug)) {
            const cached = resolvedReviewSlugCache.get(rawSlug);
            if (Date.now() - cached.timestamp < RESOLVED_SLUG_TTL && cached.item) {
                targetItem = cached.item;
            }
        }

        // 1. Tra cứu 0ms trong seeds & RAM cache trước (không cào YouTube trùng lặp)
        if (!targetItem) {
            targetItem = findLocalReelBySlug(rawSlug);
        }

        // 2. Nếu chưa có trong seeds, tra cứu phim thật từ PhimAPI (encodeURIComponent)
        let movieDetail = null;
        if (!targetItem) {
            try {
                const apiRes = await axios.get(`https://phimapi.com/phim/${encodeURIComponent(rawSlug)}`, {
                    ...ROUTE_AXIOS_DEFAULTS,
                    timeout: 4000,
                    headers: { 'User-Agent': 'APhim-VideoSEO/2.0' }
                });
                if (apiRes.data?.status && apiRes.data?.movie) {
                    movieDetail = apiRes.data.movie;
                }
            } catch (e) {}
        }

        // 3. Nếu cả seeds lẫn PhimAPI đều không khớp phim thật -> 404 + negative-cache 10 phút
        if (!targetItem && !movieDetail) {
            boundedMapSet(unknownReviewSlugCache, rawSlug, Date.now(), MAX_UNKNOWN_SLUG_CACHE);
            return renderReviewNotFound(res);
        }

        // 4. Phim thật có trên PhimAPI -> tìm video review YouTube đúng 1 lần
        if (!targetItem && movieDetail) {
            const queryName = sanitizeQuery(movieDetail.name || rawSlug.replace(/-/g, ' '), 80);
            const ytResults = await searchYouTubeMovieReviews(queryName, rawSlug, 'review');

            const cleanContent = (movieDetail.content || '')
                .replace(/<[^>]*>/g, ' ')
                .replace(/&nbsp;/g, ' ')
                .replace(/\s+/g, ' ')
                .trim();

            let posterImg = movieDetail.poster_url || movieDetail.thumb_url || '';
            if (posterImg && !posterImg.startsWith('http')) {
                posterImg = `https://img.phimapi.com/${posterImg.replace(/^\//, '')}`;
            }

            const firstYt = ytResults?.[0]?.yt || ytResults?.[0]?.ytId || '';
            const trailerYt = String(movieDetail.trailer_url || '').match(/(?:[?&]v=|youtu\.be\/|embed\/)([A-Za-z0-9_-]{11})/)?.[1] || '';
            const chosenYt = YT_ID_RE.test(firstYt) ? firstYt : (YT_ID_RE.test(trailerYt) ? trailerYt : '7wO_B1Lh260');
            const summaryText = cleanContent || `Xem video tóm tắt và phân tích nội dung phim ${movieDetail.name} cực cuốn tại APhim Super.`;

            targetItem = formatReelItem({
                yt: chosenYt,
                title: movieDetail.name || `Review Phim ${queryName}`,
                movieTitle: movieDetail.name,
                originTitle: movieDetail.origin_name || '',
                year: String(movieDetail.year || '2026'),
                slug: rawSlug,
                description: summaryText,
                desc: summaryText,
                poster: posterImg || `https://i.ytimg.com/vi/${chosenYt}/hqdefault.jpg`,
                thumb: `https://i.ytimg.com/vi/${chosenYt}/hqdefault.jpg`,
                categories: Array.isArray(movieDetail.category) ? movieDetail.category.map(c => c.name || c) : ['Phim Hay'],
                actors: Array.isArray(movieDetail.actor) ? movieDetail.actor : [],
                directors: Array.isArray(movieDetail.director) ? movieDetail.director : [],
                watchUrl: `/xem-phim/${rawSlug}/tap-1`,
                detailUrl: `/phim/${rawSlug}`,
                rating: movieDetail.tmdb?.vote_average ? (movieDetail.tmdb.vote_average).toFixed(1) : '9.5',
                duration: ytResults?.[0]?.duration || ''
            }, 'review');

            boundedMapSet(resolvedReviewSlugCache, rawSlug, { item: targetItem, timestamp: Date.now() }, MAX_RESOLVED_SLUG_CACHE);
        }

        // 5. Lấy thêm feed 14 video liên quan để người dùng cuộn mượt mà
        const defaultFeed = await getReelsFeed({ tab: 'review', page: 1, limit: 14, shuffle: true });
        let pool = (defaultFeed.items || []).filter(it => it.yt !== targetItem.yt && it.slug !== targetItem.slug);
        pool.unshift(targetItem);

        const movieTitle = cleanReelsSeoText(targetItem?.movieTitle || targetItem?.title || rawSlug.replace(/-/g, ' '));
        const originTitle = cleanReelsSeoText(targetItem?.originTitle || '');
        const year = String(targetItem?.year || Math.max(2026, new Date().getFullYear()));
        const hasReviewPrefix = /^review\s+/i.test(movieTitle);
        const hasYearSuffix = new RegExp(`\\b${year}\\b`).test(movieTitle);
        const baseReviewLabel = `${hasReviewPrefix ? '' : 'Review Phim '}${movieTitle}${hasYearSuffix ? '' : ` (${year})`}`;
        const originParen = (originTitle && originTitle.toLowerCase() !== movieTitle.toLowerCase()) ? ` (${originTitle})` : '';

        const pageTitle = formatReelsTitle(`${baseReviewLabel} Vietsub - APhim`, 65);
        const metaDescription = formatReelsDesc(`Xem video review phim ${movieTitle}${originParen} (${year}) tóm tắt trọn bộ, phân tích tình tiết đắt giá và xem phim Full HD Vietsub tại APhim.`, 155);
        const metaKeywords = `review phim ${movieTitle}, tóm tắt phim ${movieTitle}, review ${movieTitle} ${year}, giải thích cái kết ${movieTitle}, xem phim ${movieTitle} Vietsub, APhim`;
        const canonicalUrl = `https://aphim.store/reels/review/${rawSlug}`;

        const seoSchema = buildReelsSeoSchema({
            title: pageTitle,
            description: metaDescription,
            canonicalUrl,
            featuredItem: targetItem,
            items: pool
        });

        setSeoSubrouteEdgeCache(res, { 'X-SEO-Deep-Route': 'Reels-Movie-Review' });

        res.render('reels', {
            title: pageTitle,
            metaDescription,
            metaKeywords,
            canonicalUrl,
            ogImage: targetItem?.poster || targetItem?.thumb || `https://i.ytimg.com/vi/${targetItem?.yt}/hqdefault.jpg`,
            ogType: 'video.other',
            schemaData: seoSchema,
            currentTab: 'review',
            initialReels: pool,
            searchKeyword: movieTitle
        });
    } catch (err) {
        console.error('❌ [Reels Review Slug Error]:', err.message);
        setPrivateNoStore(res);
        res.redirect('/reels');
    }
});

// ── GET /reels/chu-de/:genreSlug (SEO Route theo Thể Loại Phim) ─────────────
pageRouter.get('/chu-de/:genreSlug', async (req, res) => {
    try {
        const genreSlug = String(req.params.genreSlug || '').trim().toLowerCase();
        if (!genreSlug || !SLUG_RE.test(genreSlug)) {
            return renderReviewNotFound(res);
        }
        const genreName = GENRE_LABELS[genreSlug] || genreSlug.replace(/-/g, ' ').toUpperCase();

        const feedData = await getReelsFeed({
            tab: 'review',
            page: 1,
            limit: 15,
            genre: genreSlug,
            shuffle: true
        });

        const initialItems = feedData.items || [];
        const featuredItem = initialItems[0] || null;

        const currentYear = Math.max(2026, new Date().getFullYear());
        const pageTitle = formatReelsTitle(`Review Phim ${genreName} Hay Nhất ${currentYear} - APhim`, 65);
        const metaDescription = formatReelsDesc(`Tuyển tập video review phim ${genreName.toLowerCase()} chọn lọc hay nhất ${currentYear}, tóm tắt kịch tính và xem trọn bộ Full HD Vietsub tại APhim.`, 155);
        const canonicalUrl = `https://aphim.store/reels/chu-de/${genreSlug}`;

        const seoSchema = buildReelsSeoSchema({
            title: pageTitle,
            description: metaDescription,
            canonicalUrl,
            featuredItem,
            items: initialItems
        });

        setSeoSubrouteEdgeCache(res, { 'X-SEO-Genre-Route': 'Reels-Genre' });

        res.render('reels', {
            title: pageTitle,
            metaDescription,
            canonicalUrl,
            ogImage: featuredItem?.poster || featuredItem?.thumb || 'https://aphim.store/android-chrome-512x512.png',
            ogType: 'video.other',
            schemaData: seoSchema,
            currentTab: 'review',
            initialReels: initialItems,
            searchKeyword: genreName
        });
    } catch (err) {
        console.error('❌ [Reels Genre Slug Error]:', err.message);
        setPrivateNoStore(res);
        res.redirect('/reels');
    }
});

// ── GET /reels/quoc-gia/:countrySlug (SEO Route theo Quốc Gia) ───────────────
pageRouter.get('/quoc-gia/:countrySlug', async (req, res) => {
    try {
        const countrySlug = String(req.params.countrySlug || '').trim().toLowerCase();
        if (!countrySlug || !SLUG_RE.test(countrySlug)) {
            return renderReviewNotFound(res);
        }
        const countryName = COUNTRY_LABELS[countrySlug] || countrySlug.replace(/-/g, ' ').toUpperCase();

        const feedData = await getReelsFeed({
            tab: 'review',
            page: 1,
            limit: 15,
            genre: countrySlug,
            shuffle: true
        });

        const initialItems = feedData.items || [];
        const featuredItem = initialItems[0] || null;

        const currentYear = Math.max(2026, new Date().getFullYear());
        const pageTitle = formatReelsTitle(`Review Phim ${countryName} Hay Nhất ${currentYear} - APhim`, 65);
        const metaDescription = formatReelsDesc(`Tổng hợp video review phim ${countryName} hay nhất ${currentYear}, tóm tắt trọn bộ Vietsub Thuyết Minh Full HD tại APhim.`, 155);
        const canonicalUrl = `https://aphim.store/reels/quoc-gia/${countrySlug}`;

        const seoSchema = buildReelsSeoSchema({
            title: pageTitle,
            description: metaDescription,
            canonicalUrl,
            featuredItem,
            items: initialItems
        });

        setSeoSubrouteEdgeCache(res, { 'X-SEO-Country-Route': 'Reels-Country' });

        res.render('reels', {
            title: pageTitle,
            metaDescription,
            canonicalUrl,
            ogImage: featuredItem?.poster || featuredItem?.thumb || 'https://aphim.store/android-chrome-512x512.png',
            ogType: 'video.other',
            schemaData: seoSchema,
            currentTab: 'review',
            initialReels: initialItems,
            searchKeyword: countryName
        });
    } catch (err) {
        console.error('❌ [Reels Country Slug Error]:', err.message);
        setPrivateNoStore(res);
        res.redirect('/reels');
    }
});

// ── GET /api/reels/feed (Infinite Scroll Feed API with TikTok Recommendation) ─
apiRouter.get('/feed', async (req, res) => {
    try {
        const rawTab = String(req.query.tab || 'review').toLowerCase();
        const tab = (rawTab === 'reel' || rawTab === 'for-you') ? 'reel' : 'review';
        const page = clampInt(req.query.page, 1, 100, 1);
        const limit = clampInt(req.query.limit, 1, 20, 12);
        const genre = sanitizeQuery(req.query.genre || req.query.country || req.query.filter || req.query.list, 80);
        const interestsParam = req.query.interests ? sanitizeQuery(req.query.interests, 500) : (getCookieValue(req, 'aphim_user_interests') || null);
        const watchedParam = req.query.watched ? sanitizeQuery(req.query.watched, 2000) : (getCookieValue(req, 'aphim_watched_reels') || null);

        const data = await getReelsFeed({
            tab,
            page,
            limit,
            genre: genre || null,
            interests: interestsParam,
            watched: watchedParam
        });
        res.set({
            'Cache-Control': 'private, max-age=30',
            'CDN-Cache-Control': 'no-store',
            'Cloudflare-CDN-Cache-Control': 'no-store'
        });
        res.json({
            success: true,
            ...data
        });
    } catch (err) {
        setPrivateNoStore(res);
        res.status(500).json({ success: false, error: err.message, items: [] });
    }
});

// ── POST /api/reels/track-interaction (Live User Affinity Signal) ─────────────
apiRouter.post('/track-interaction', express.json({ limit: '16kb' }), (req, res) => {
    setPrivateNoStore(res);
    try {
        const { event, genre, slug, yt } = req.body || {};
        res.json({ success: true, tracked: Boolean(event || genre || slug || yt) });
    } catch (e) {
        res.json({ success: true });
    }
});

// ── GET /api/reels/search (Search Movie Reviews) ─────────────────────────────
apiRouter.get('/search', async (req, res) => {
    try {
        const q = sanitizeQuery(req.query.q || req.query.genre || req.query.country || req.query.filter || req.query.list, 80);
        const rawTab = String(req.query.tab || 'review').toLowerCase();
        const tab = (rawTab === 'reel' || rawTab === 'for-you') ? 'reel' : 'review';
        if (!q) {
            const defaultFeed = await getReelsFeed({ tab, page: 1, limit: 10 });
            res.set({
                'Cache-Control': 'private, max-age=30',
                'CDN-Cache-Control': 'no-store',
                'Cloudflare-CDN-Cache-Control': 'no-store'
            });
            return res.json({ success: true, items: defaultFeed.items });
        }

        const results = await searchMovieReels(q, tab);
        if (results && results.length > 0) {
            setPublicJsonEdgeCache(res);
        } else {
            setPrivateNoStore(res);
        }
        res.json({
            success: true,
            query: q,
            items: results
        });
    } catch (err) {
        setPrivateNoStore(res);
        res.status(500).json({ success: false, error: err.message, items: [] });
    }
});

// ── GET /api/reels/instant-suggest (Live Movie Suggestion Dropdown - Ultra Fast) ─
const suggestCache = new Map();
const MAX_SUGGEST_CACHE = 300;
const SUGGEST_CACHE_TTL = 30 * 60 * 1000; // 30 phút cache

apiRouter.get('/instant-suggest', async (req, res) => {
    try {
        const q = sanitizeQuery(req.query.q, 80);
        if (!q || q.length < 1) {
            setPrivateNoStore(res);
            return res.json({ success: true, query: q, items: [] });
        }

        const normQ = removeVietnameseTones(q);

        // 1. Kiểm tra Cache siêu tốc (0ms)
        if (suggestCache.has(normQ)) {
            const cached = suggestCache.get(normQ);
            if (Date.now() - cached.timestamp < SUGGEST_CACHE_TTL) {
                if (cached.data && cached.data.length > 0) {
                    setPublicJsonEdgeCache(res);
                } else {
                    setPrivateNoStore(res);
                }
                return res.json({ success: true, query: q, items: cached.data });
            }
        }

        const items = [];
        const seenSlugs = new Set();

        // 2. Tìm kiếm trong Local Curated Database trước (cực nhạy, 0ms phản hồi)
        const allSeeds = [...(INITIAL_CURATED_REVIEWS || []), ...(INITIAL_CURATED_REELS || [])];
        for (const seed of allSeeds) {
            const tNorm = removeVietnameseTones(seed.title);
            const oNorm = removeVietnameseTones(seed.origin_title);
            const sNorm = removeVietnameseTones(seed.slug || '');
            if (tNorm.includes(normQ) || oNorm.includes(normQ) || sNorm.includes(normQ)) {
                if (!seenSlugs.has(seed.slug)) {
                    seenSlugs.add(seed.slug);
                    items.push({
                        name: seed.title,
                        origin_name: seed.origin_title || '',
                        slug: seed.slug,
                        year: seed.year || '2026',
                        quality: seed.quality || 'Full HD',
                        poster: seed.poster,
                        reelUrl: `/reels?q=${encodeURIComponent(seed.title)}`,
                        watchUrl: `/xem-phim/${seed.slug}/tap-1`,
                        detailUrl: `/phim/${seed.slug}`
                    });
                }
            }
        }

        // 3. Truy vấn song song PhimAPI với pooled Agent Family 4 + maxContentLength
        try {
            const apiRes = await axios.get(`https://phimapi.com/v1/api/tim-kiem?keyword=${encodeURIComponent(q)}&limit=8`, {
                ...ROUTE_AXIOS_DEFAULTS,
                timeout: 3000
            });
            const rawMovies = apiRes.data?.data?.items || apiRes.data?.items || [];

            for (const m of rawMovies) {
                if (!seenSlugs.has(m.slug)) {
                    seenSlugs.add(m.slug);
                    let poster = m.poster_url || m.thumb_url || '';
                    if (poster && !poster.startsWith('http')) {
                        poster = `https://phimimg.com/${poster.replace(/^\//, '')}`;
                    }
                    if (!poster) poster = '/android-chrome-192x192.png';

                    items.push({
                        name: m.name,
                        origin_name: m.origin_name || '',
                        slug: m.slug,
                        year: m.year ? String(m.year) : '2026',
                        quality: m.quality || 'FHD',
                        poster,
                        reelUrl: `/reels?q=${encodeURIComponent(m.name)}`,
                        watchUrl: `/xem-phim/${m.slug}/tap-1`,
                        detailUrl: `/phim/${m.slug}`
                    });
                }
            }
        } catch (apiErr) {
            // PhimAPI timeout fallback im lặng
        }

        // 4. Fallback tìm review nội bộ nếu chưa đủ
        if (items.length === 0) {
            try {
                const reviews = await searchMovieReels(q, 'review');
                for (const r of reviews.slice(0, 5)) {
                    if (!seenSlugs.has(r.slug)) {
                        seenSlugs.add(r.slug);
                        items.push({
                            name: r.movieTitle || r.title,
                            origin_name: r.originTitle || '',
                            slug: r.slug,
                            year: r.year || '2026',
                            quality: r.quality || 'FHD',
                            poster: r.poster,
                            reelUrl: `/reels?q=${encodeURIComponent(r.movieTitle || r.title)}`,
                            watchUrl: r.watchUrl || `/xem-phim/${r.slug}/tap-1`,
                            detailUrl: r.detailUrl || `/phim/${r.slug}`
                        });
                    }
                }
            } catch (err) {}
        }

        // 5. Lưu Cache giới hạn tối đa 300 entries (1 key chuẩn hóa duy nhất)
        const slicedItems = items.slice(0, 8);
        boundedMapSet(suggestCache, normQ, { data: slicedItems, timestamp: Date.now() }, MAX_SUGGEST_CACHE);

        if (slicedItems.length > 0) {
            setPublicJsonEdgeCache(res);
        } else {
            setPrivateNoStore(res);
        }
        res.json({
            success: true,
            query: q,
            items: slicedItems
        });
    } catch (err) {
        console.error('❌ [Reels Instant Suggest Error]:', err.message);
        setPrivateNoStore(res);
        res.status(500).json({ success: false, error: err.message, items: [] });
    }
});

// ── GET /api/reels/comments (Crawl & Aggregate Rich Comments) ─────────────
const commentsMemoryCache = new Map();
const MAX_COMMENTS_CACHE = 300;
const COMMENTS_CACHE_TTL = 60 * 60 * 1000; // 1 giờ cho bình luận thật
const COMMENTS_NEGATIVE_TTL = 10 * 60 * 1000; // 10 phút negative-cache khi Invidious lỗi/rỗng

const commentsNegativeCache = new Map();
const MAX_COMMENTS_NEGATIVE_CACHE = 300;
const commentsInFlight = new Map();

// Danh sách instance Invidious công khai (chạy song song tối đa 2 host, timeout 1500ms)
const INVIDIOUS_INSTANCES = [
    'https://inv.nadeko.net',
    'https://invidious.nerdvpn.de',
    'https://vid.priv.au',
    'https://yt.artemislena.eu'
];

async function crawlYouTubeComments(ytId) {
    if (!ytId || !YT_ID_RE.test(ytId)) return null;

    // 1. Negative cache 10 phút tránh spam lại host Invidious đang lỗi
    if (commentsNegativeCache.has(ytId)) {
        const failedAt = commentsNegativeCache.get(ytId);
        if (Date.now() - failedAt < COMMENTS_NEGATIVE_TTL) {
            return null;
        }
        commentsNegativeCache.delete(ytId);
    }

    // 2. Single-flight deduplication (nhiều user mở comment cùng 1 video chỉ gọi 1 lượt)
    if (commentsInFlight.has(ytId)) {
        return commentsInFlight.get(ytId);
    }

    const task = (async () => {
        const controllers = [];
        const hosts = INVIDIOUS_INSTANCES.slice(0, 2);
        try {
            const racePromises = hosts.map((host) => {
                const ac = new AbortController();
                controllers.push(ac);
                const timer = setTimeout(() => ac.abort(), 1500);
                if (typeof timer.unref === 'function') timer.unref();

                return axios.get(`${host}/api/v1/comments/${encodeURIComponent(ytId)}?sort_by=top`, {
                    ...ROUTE_AXIOS_DEFAULTS,
                    timeout: 1500,
                    signal: ac.signal,
                    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
                }).then((res) => {
                    clearTimeout(timer);
                    const rawComments = res.data?.comments || [];
                    if (!Array.isArray(rawComments) || rawComments.length === 0) {
                        throw new Error('empty_comments');
                    }
                    return rawComments.slice(0, 20).map((c, idx) => ({
                        id: `yt-${c.commentId || idx}`,
                        author: c.author || 'Người xem ẩn danh',
                        isAdmin: false,
                        avatarBg: getRandomAvatarGradient(c.author),
                        avatarText: getInitials(c.author),
                        avatarUrl: c.authorThumbnails?.[0]?.url || null,
                        time: c.publishedText || 'Gần đây',
                        text: c.contentHtml ? String(c.contentHtml).replace(/<[^>]*>/g, '') : (c.content || 'Video review rất hay!'),
                        likes: c.likeCount || Math.floor(Math.random() * 50) + 5,
                        isLiked: false
                    }));
                }).catch((err) => {
                    clearTimeout(timer);
                    throw err;
                });
            });

            const winner = await Promise.any(racePromises);
            controllers.forEach((ac) => { try { ac.abort(); } catch (_) {} });
            return winner;
        } catch (_) {
            controllers.forEach((ac) => { try { ac.abort(); } catch (_) {} });
            boundedMapSet(commentsNegativeCache, ytId, Date.now(), MAX_COMMENTS_NEGATIVE_CACHE);
            return null;
        } finally {
            commentsInFlight.delete(ytId);
        }
    })();

    commentsInFlight.set(ytId, task);
    return task;
}

function getRandomAvatarGradient(name) {
    const gradients = [
        'linear-gradient(135deg, #6366f1, #a855f7)',
        'linear-gradient(135deg, #ec4899, #f43f5e)',
        'linear-gradient(135deg, #10b981, #06b6d4)',
        'linear-gradient(135deg, #f59e0b, #ef4444)',
        'linear-gradient(135deg, #3b82f6, #1d4ed8)',
        'linear-gradient(135deg, #8b5cf6, #ec4899)',
        'linear-gradient(135deg, #14b8a6, #059669)',
        'linear-gradient(135deg, #f97316, #e11d48)'
    ];
    let hash = 0;
    for (let i = 0; i < (name || '').length; i++) hash += name.charCodeAt(i);
    return gradients[Math.abs(hash) % gradients.length];
}

function getInitials(name) {
    if (!name) return 'AP';
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) {
        return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }
    return name.slice(0, 2).toUpperCase();
}

function generateRichContextualComments(movieTitle) {
    const title = movieTitle || 'bộ phim này';
    return [
        {
            id: 'cm-admin',
            author: 'APhim Reviewer',
            isAdmin: true,
            avatarBg: 'admin',
            avatarText: 'AP',
            time: 'Ghim • Vừa xong',
            text: `Bấm nút "XEM PHIM" màu vàng ở góc phải để xem trọn bộ phim "${title}" Full HD Vietsub miễn phí tốc độ cao nhé mọi người! 🔥`,
            likes: 248,
            isLiked: false
        },
        {
            id: 'cm-gen-1',
            author: 'Hoàng Nam',
            isAdmin: false,
            avatarBg: 'linear-gradient(135deg, #6366f1, #a855f7)',
            avatarText: 'HN',
            time: '15 phút trước',
            text: `Review cuốn thực sự, đoạn kết phim "${title}" bất ngờ không đoán trước được luôn 10/10 ⭐!`,
            likes: 68,
            isLiked: false
        },
        {
            id: 'cm-gen-2',
            author: 'Minh Thư Cinema',
            isAdmin: false,
            avatarBg: 'linear-gradient(135deg, #ec4899, #f43f5e)',
            avatarText: 'MT',
            time: '42 phút trước',
            text: 'Diễn xuất của diễn viên chính đỉnh chóp dã man, nhạc phim nghe sởn da gà 😍👏',
            likes: 45,
            isLiked: false
        },
        {
            id: 'cm-gen-3',
            author: 'Tuấn Cường Review',
            isAdmin: false,
            avatarBg: 'linear-gradient(135deg, #10b981, #06b6d4)',
            avatarText: 'TC',
            time: '2 giờ trước',
            text: 'Tóm tắt ngắn gọn xúc tích không dài dòng. Vừa cày xong full bộ trên web xong, đỉnh thật sự!',
            likes: 39,
            isLiked: false
        },
        {
            id: 'cm-gen-4',
            author: 'Ngọc Ánh',
            isAdmin: false,
            avatarBg: 'linear-gradient(135deg, #f59e0b, #ef4444)',
            avatarText: 'NA',
            time: '3 giờ trước',
            text: 'Ai chưa xem thì bấm xem ngay nha, plot twist cuối phim khóc hết nước mắt luôn á 😭🍿',
            likes: 27,
            isLiked: false
        },
        {
            id: 'cm-gen-5',
            author: 'Văn Duy TV',
            isAdmin: false,
            avatarBg: 'linear-gradient(135deg, #3b82f6, #1d4ed8)',
            avatarText: 'VD',
            time: '5 giờ trước',
            text: 'Giọng đọc truyền cảm cuốn hút, hình ảnh nét căng không bị mờ như mấy trang khác 👍',
            likes: 21,
            isLiked: false
        },
        {
            id: 'cm-gen-6',
            author: 'Bảo Trâm',
            isAdmin: false,
            avatarBg: 'linear-gradient(135deg, #8b5cf6, #ec4899)',
            avatarText: 'BT',
            time: 'Hôm qua',
            text: 'Cảm ơn admin đã tổng hợp review phim hay thế này, cho em xin thêm mấy bộ cùng thể loại với ạ ❤️',
            likes: 18,
            isLiked: false
        },
        {
            id: 'cm-gen-7',
            author: 'Quốc Huy',
            isAdmin: false,
            avatarBg: 'linear-gradient(135deg, #14b8a6, #059669)',
            avatarText: 'QH',
            time: 'Hôm qua',
            text: 'Phim này xứng đáng lọt top phim hay nhất năm, xem đi xem lại vẫn thấy hay 💯🔥',
            likes: 14,
            isLiked: false
        },
        {
            id: 'cm-gen-8',
            author: 'Hà Linh',
            isAdmin: false,
            avatarBg: 'linear-gradient(135deg, #f97316, #e11d48)',
            avatarText: 'HL',
            time: '2 ngày trước',
            text: 'Tình tiết nhanh, hồi hộp nghẹt thở từng phút. Đánh giá 9.5/10 ⭐⭐⭐',
            likes: 12,
            isLiked: false
        }
    ];
}

apiRouter.get('/comments', async (req, res) => {
    try {
        const rawYt = String(req.query.yt || '').trim();
        const yt = YT_ID_RE.test(rawYt) ? rawYt : '';
        const movieTitle = sanitizeQuery(req.query.title || req.query.movieTitle || 'Phim', 80) || 'Phim';
        const cacheKey = yt || movieTitle.toLowerCase();

        if (commentsMemoryCache.has(cacheKey)) {
            const cached = commentsMemoryCache.get(cacheKey);
            const ttl = cached.ttl || COMMENTS_CACHE_TTL;
            if (Date.now() - cached.timestamp < ttl) {
                if (cached.data && cached.data.length > 0) {
                    setPublicJsonEdgeCache(res);
                } else {
                    setPrivateNoStore(res);
                }
                return res.json({ success: true, source: 'cache', comments: cached.data, total: cached.data.length });
            }
        }

        let comments = [];
        let crawledOk = false;

        // 1. Thử cào bình luận từ YouTube nếu có video ID hợp lệ
        if (yt) {
            const crawled = await crawlYouTubeComments(yt);
            if (crawled && crawled.length >= 3) {
                crawledOk = true;
                // Thêm bình luận Admin lên đầu
                const adminComment = {
                    id: 'cm-admin',
                    author: 'APhim Reviewer',
                    isAdmin: true,
                    avatarBg: 'admin',
                    avatarText: 'AP',
                    time: 'Ghim • Vừa xong',
                    text: `Bấm nút "XEM PHIM" màu vàng ở góc phải để xem trọn bộ phim "${movieTitle}" Full HD Vietsub miễn phí nhé mọi người! 🔥`,
                    likes: 256,
                    isLiked: false
                };
                comments = [adminComment, ...crawled];
            }
        }

        // 2. Nếu không cào được hoặc không có YouTube ID, tạo bộ bình luận review phong phú
        if (comments.length === 0) {
            comments = generateRichContextualComments(movieTitle);
        }

        boundedMapSet(
            commentsMemoryCache,
            cacheKey,
            { data: comments, timestamp: Date.now(), ttl: crawledOk ? COMMENTS_CACHE_TTL : COMMENTS_NEGATIVE_TTL },
            MAX_COMMENTS_CACHE
        );

        if (comments.length > 0) {
            setPublicJsonEdgeCache(res);
        } else {
            setPrivateNoStore(res);
        }

        res.json({
            success: true,
            source: crawledOk ? 'youtube_crawled' : 'contextual_generator',
            comments,
            total: comments.length + 38
        });
    } catch (err) {
        console.error('❌ [Reels Comments Route Error]:', err.message);
        setPrivateNoStore(res);
        res.json({
            success: true,
            source: 'fallback',
            comments: generateRichContextualComments(sanitizeQuery(req.query.title || 'Phim', 80) || 'Phim'),
            total: 42
        });
    }
});

// ── POST /api/reels/like/:id (Like / Favorite interaction) ───────────────────
apiRouter.post('/like/:id', (req, res) => {
    setPrivateNoStore(res);
    const id = sanitizeQuery(req.params.id, 120);
    const action = req.query.action === 'unlike' ? 'unlike' : 'like';
    res.json({ success: true, id, action });
});

module.exports = {
    pageRouter,
    apiRouter
};
