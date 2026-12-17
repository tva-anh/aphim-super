/**
 * routes/settings.routes.js — Cài đặt hệ thống (Supabase)
 * routes/banner.routes.js   — Banners & Ads (Supabase)
 */
const express = require('express');
const router  = express.Router();
const { requireAdmin } = require('../middleware/adminAuth.middleware');
const { supabaseAdmin } = require('../lib/supabase');
const AdminLog = require('../models/AdminLog');
const SiteSetting = require('../models/SiteSetting');
const tvFleet = require('../lib/tvFleet.service');
const upstreamBreaker = require('../lib/upstreamBreaker');
const { uploadAdminInterestImage } = require('../lib/adminMediaStorage');

// ── In-Memory SWR Cache cho các settings & backdrops endpoints (0ms RAM + single-flight + bounded) ──
const fs = require('fs');
const path = require('path');
const SETTINGS_SWR_TTL = 5 * 60 * 1000;
const ADMIN_SETTINGS_SWR_TTL = 30 * 1000;
const MOVIE_BACKDROPS_SWR_TTL = 30 * 60 * 1000;
const MAX_SETTINGS_CACHE_ENTRIES = 250;
const _settingsCache = new Map();
const _settingsInFlight = new Map();
let _settingsCacheEpoch = 0;

function setSettingsCacheValue(cacheKey, value) {
    if (_settingsCache.has(cacheKey)) {
        _settingsCache.delete(cacheKey);
    } else if (_settingsCache.size >= MAX_SETTINGS_CACHE_ENTRIES) {
        const oldestKey = _settingsCache.keys().next().value;
        if (oldestKey !== undefined) _settingsCache.delete(oldestKey);
    }
    _settingsCache.set(cacheKey, { value, ts: Date.now() });
}

function withSettingsTimeout(promise, ms, fallbackValue) {
    return Promise.race([
        promise,
        new Promise((resolve) => setTimeout(() => resolve(fallbackValue), ms))
    ]);
}

async function getCachedSettingEntry(cacheKey, ttlMs, loaderFn, timeoutMs = 3500) {
    const now = Date.now();
    const cached = _settingsCache.get(cacheKey);
    if (cached && (now - cached.ts < ttlMs)) {
        // Touch recency for LRU ordering
        _settingsCache.delete(cacheKey);
        _settingsCache.set(cacheKey, cached);
        return { value: cached.value, state: 'HIT' };
    }

    const triggerRefresh = () => {
        const reqEpoch = _settingsCacheEpoch;
        const existing = _settingsInFlight.get(cacheKey);
        if (existing && existing.epoch === reqEpoch) return existing.promise;
        const p = Promise.resolve()
            .then(() => withSettingsTimeout(loaderFn(), timeoutMs, null))
            .then((fresh) => {
                if (fresh !== null && fresh !== undefined && reqEpoch === _settingsCacheEpoch) {
                    setSettingsCacheValue(cacheKey, fresh);
                }
                return fresh;
            })
            .catch(() => null)
            .finally(() => {
                const cur = _settingsInFlight.get(cacheKey);
                if (cur && cur.promise === p) _settingsInFlight.delete(cacheKey);
            });
        _settingsInFlight.set(cacheKey, { epoch: reqEpoch, promise: p });
        return p;
    };

    if (cached) {
        triggerRefresh();
        return { value: cached.value, state: 'STALE' };
    }

    const fresh = await triggerRefresh();
    if (fresh !== null && fresh !== undefined) {
        return { value: fresh, state: 'MISS' };
    }
    return { value: null, state: 'FALLBACK' };
}

function invalidateSettingsCache(prefix = '') {
    _settingsCacheEpoch++;
    if (!prefix) {
        _settingsCache.clear();
        _settingsInFlight.clear();
        return;
    }
    for (const key of _settingsCache.keys()) {
        if (key === prefix || key.startsWith(prefix)) {
            _settingsCache.delete(key);
        }
    }
    for (const key of _settingsInFlight.keys()) {
        if (key === prefix || key.startsWith(prefix)) {
            _settingsInFlight.delete(key);
        }
    }
}
global.invalidateSettingsRouteCache = invalidateSettingsCache;

async function fetchPublicSettingsData() {
    const { data: rows, error } = await supabaseAdmin
        .from('system_settings')
        .select('key, value')
        .in('key', ['site_name','maintenance_mode','allow_register','allow_comments','api_primary','api_secondary','enable_phim_x']);
    if (error) return null;

    const settings = {};
    (rows || []).forEach(r => { settings[r.key] = r.value; });
    return {
        general: {
            siteName:        settings.site_name        || 'APhim Super',
            maintenanceMode: settings.maintenance_mode === true || settings.maintenance_mode === 'true',
            allowRegister:   settings.allow_register   !== false && settings.allow_register !== 'false',
            allowComments:   settings.allow_comments   !== false && settings.allow_comments !== 'false'
        },
        content: {
            apiBase:            settings.api_primary   || 'https://phimapi.com/v1/api',
            apiSecondary:       settings.api_secondary || 'https://phimapi.com',
            enablePhimX:        settings.enable_phim_x === true
        }
    };
}

// ── GET /api/settings/public — Không cần auth (SWR RAM + Edge Cache) ──────────
router.get('/public', async (req, res) => {
    try {
        const result = await getCachedSettingEntry('public', SETTINGS_SWR_TTL, fetchPublicSettingsData);
        const payload = result.value || {
            general: {
                siteName: 'APhim Super',
                maintenanceMode: false,
                allowRegister: true,
                allowComments: true
            },
            content: {
                apiBase: 'https://phimapi.com/v1/api',
                apiSecondary: 'https://phimapi.com',
                enablePhimX: false
            }
        };
        res.setHeader('X-Settings-Cache', result.state);
        if (result.state !== 'FALLBACK') {
            res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
        }
        return res.json({ success: true, data: payload });
    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── GET /api/settings/payment-public — Thông tin thanh toán public ───────────
router.get('/payment-public', async (req, res) => {
    try {
        const result = await getCachedSettingEntry('payment-public', SETTINGS_SWR_TTL, async () => {
            const { data: rows, error } = await supabaseAdmin
                .from('system_settings')
                .select('key, value')
                .in('key', ['bank_name','bank_account','bank_owner','price_premium','price_family']);
            if (error) return null;
            const s = {};
            (rows || []).forEach(r => { s[r.key] = r.value; });
            return {
                bankName:         s.bank_name     || 'MB Bank',
                bankAccount:      s.bank_account  || '048889019999',
                bankOwner:        s.bank_owner    || 'TRAN VAN ANH',
                pricePremium:     s.price_premium || 69000,
                pricePremiumYear: s.price_family  || 699000
            };
        });
        res.setHeader('X-Settings-Cache', result.state);
        if (result.state !== 'FALLBACK') {
            res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
        }
        return res.json({
            success: true,
            data: result.value || {
                bankName: 'MB Bank',
                bankAccount: '048889019999',
                bankOwner: 'TRAN VAN ANH',
                pricePremium: 69000,
                pricePremiumYear: 699000
            }
        });
    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

function isFreshSettingRequest(req) {
    const q = req && req.query ? req.query : {};
    return q.fresh === '1' || q.fresh === 'true' || q.nocache === '1' || q.nocache === 'true';
}

function setNoStoreHeaders(res) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('CDN-Cache-Control', 'no-store');
    res.setHeader('Cloudflare-CDN-Cache-Control', 'no-store');
}

async function getSettingEntryForRequest(req, res, cacheKey, ttlMs, loaderFn, timeoutMs = 3500) {
    if (isFreshSettingRequest(req)) {
        const fresh = await withSettingsTimeout(loaderFn(), timeoutMs, null);
        if (fresh !== null && fresh !== undefined) {
            setSettingsCacheValue(cacheKey, fresh);
            setNoStoreHeaders(res);
            return { value: fresh, state: 'FRESH', freshBypass: true };
        }
        const cached = _settingsCache.get(cacheKey);
        setNoStoreHeaders(res);
        return { value: cached ? cached.value : null, state: 'FRESH_FALLBACK', freshBypass: true };
    }
    const result = await getCachedSettingEntry(cacheKey, ttlMs, loaderFn, timeoutMs);
    return { ...result, freshBypass: false };
}

// ── GET /api/settings/mobile-3d-showcase — Public, phục vụ Mobile 3D Coverflow ────────
router.get('/mobile-3d-showcase', async (req, res) => {
    try {
        const result = await getSettingEntryForRequest(req, res, 'mobile-3d-showcase', SETTINGS_SWR_TTL, async () => {
            const { data: row, error } = await supabaseAdmin
                .from('system_settings')
                .select('value')
                .eq('key', 'mobile_3d_showcase')
                .maybeSingle();
            if (error) return null;
            return (row && Array.isArray(row.value) && row.value.length > 0) ? row.value : [];
        });
        if (Array.isArray(result.value) && result.value.length > 0) {
            res.setHeader('X-Settings-Cache', result.state);
            if (!result.freshBypass) {
                res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
            }
            return res.json({ success: true, data: result.value });
        }

        // Fallback default list nếu Admin chưa cấu hình tùy chỉnh - Phim thật 100%
        const defaultShowcase = [
            {
                slug: 'doraemon-nobita-va-lau-dai-duoi-day-bien-phien-ban-moi',
                name: 'Doraemon: Nobita và Lâu Đài Dưới Đáy Biển (Phiên Bản Mới)',
                origin_name: 'Doraemon the Movie: New Nobita and the Castle of the Undersea Devil',
                poster_url: 'https://phimimg.com/uploads/movies/20260829/doraemon-nobita-va-lau-dai-duoi-day-bien-phien-ban-moi-poster.webp',
                thumb_url: 'https://phimimg.com/uploads/movies/20260829/doraemon-nobita-va-lau-dai-duoi-day-bien-phien-ban-moi-thumb.webp',
                quality: 'FHD',
                year: '2026',
                lang: 'Vietsub + Lồng Tiếng',
                content: '"Doraemon: Nobita và Lâu đài dưới đáy biển" là một trong những tác phẩm kinh điển thuộc loạt truyện dài Doraemon. Chuyến thám hiểm đáy đại dương kỳ vĩ và hấp dẫn của nhóm bạn Nobita.'
            },
            {
                slug: 'quat-mo-trung-ma',
                name: 'Quật Mộ Trùng Ma',
                origin_name: 'Exhuma',
                poster_url: 'https://phimimg.com/upload/vod/20250530-1/759df554cc21bf9d6805966dc3fe2b67.jpg',
                thumb_url: 'https://phimimg.com/upload/vod/20250530-1/fdf11774cff47f0ffc9c2dbe2e02d0ca.jpg',
                quality: 'FHD',
                year: '2024',
                lang: 'Vietsub Full',
                content: 'Hai pháp sư, một thầy phong thuỷ và một chuyên gia khâm liệm cùng hợp lực khai quật ngôi mộ bí ẩn của một gia tộc giàu có, mở ra chuỗi sự kiện kinh dị tâm linh rùng rợn.'
            },
            {
                slug: 'tham-tu-lung-danh-conan-ngoi-sao-5-canh-1-trieu-do',
                name: 'Thám Tử Lừng Danh Conan: Ngôi Sao 5 Cánh 1 Triệu Đô',
                origin_name: 'Detective Conan Movie 27: The Million Dollar Pentagram',
                poster_url: 'https://phimimg.com/upload/vod/20241229-1/01a129f40195c588ebc3d00c225fa33c.jpg',
                thumb_url: 'https://phimimg.com/upload/vod/20241229-1/309e1f1623755fa993140a83167f577b.jpg',
                quality: 'FHD',
                year: '2024',
                lang: 'Vietsub + Lồng Tiếng',
                content: 'Cuộc đối đầu kịch tính giữa Siêu trộm Kaito Kid, Thám tử miền Tây Hattori Heiji và Conan tại Hakodate xoay quanh thanh kiếm Nhật cổ chứa đựng bí mật lịch sử chấn động.'
            },
            {
                slug: 'deadpool-va-wolverine',
                name: 'Deadpool Và Wolverine',
                origin_name: 'Deadpool & Wolverine',
                poster_url: 'https://phimimg.com/upload/vod/20250821-1/45b6b9aad03ae0aa2aceb5d73419831a.jpg',
                thumb_url: 'https://phimimg.com/upload/vod/20250821-1/1ec414f82adc729512410edd1b083996.jpg',
                quality: 'FHD',
                year: '2024',
                lang: 'Vietsub + Thuyết Minh',
                content: 'Bom tấn siêu anh hùng Marvel với màn hợp tác đầy bùng nổ, hài hước và mãn nhãn giữa hai nhân vật bất trị Deadpool và Wolverine để giải cứu đa vũ trụ.'
            },
            {
                slug: 'do-anh-cong-duoc-toi',
                name: 'Đố Anh Còng Được Tôi',
                origin_name: 'I, The Executioner',
                poster_url: 'https://phimimg.com/upload/vod/20241118-1/9f929fc12384573847849f8786f16ae2.jpg',
                thumb_url: 'https://phimimg.com/upload/vod/20241118-1/3b9d2f3c9a5cf65d15a23db8d0c870ac.jpg',
                quality: 'FHD',
                year: '2024',
                lang: 'Vietsub Full',
                content: 'Thám tử lão làng Seo Do-cheol cùng tân binh trẻ tài năng đối đầu với tên sát nhân hàng loạt nguy hiểm trong một cuộc rượt đuổi nghẹt thở đầy gay cấn.'
            }
        ];

        return res.json({ success: true, data: defaultShowcase });
    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── GET /api/settings/desktop-hero-showcase — Public, 7 Phim Hero Desktop ────────
router.get('/desktop-hero-showcase', async (req, res) => {
    try {
        const result = await getSettingEntryForRequest(req, res, 'desktop-hero-showcase', SETTINGS_SWR_TTL, async () => {
            const { data: row, error } = await supabaseAdmin
                .from('system_settings')
                .select('value')
                .eq('key', 'desktop_hero_showcase')
                .maybeSingle();
            if (error) return null;
            return (row && Array.isArray(row.value) && row.value.length > 0) ? row.value : [];
        });

        if (Array.isArray(result.value) && result.value.length > 0) {
            res.setHeader('X-Settings-Cache', result.state);
            if (!result.freshBypass) {
                res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
            }
            return res.json({ success: true, data: result.value });
        }

        const defaultHeroSlides = [
            {
                movieSlug: 'nhat-au-xuan',
                slug: 'nhat-au-xuan',
                name: 'Nhất Âu Xuân',
                originName: 'Spring Of The Blade',
                origin_name: 'Spring Of The Blade',
                imageUrl: 'https://phimimg.com/upload/vod/20260620-1/00083387b890aaac69f0490b3fda8c13.jpg',
                thumbUrl: 'https://phimimg.com/upload/vod/20260620-1/00083387b890aaac69f0490b3fda8c13.jpg',
                thumb_url: 'https://phimimg.com/upload/vod/20260620-1/00083387b890aaac69f0490b3fda8c13.jpg',
                posterUrl: 'https://phimimg.com/uploads/movies/20260917/nhat-au-xuan-poster.webp',
                poster_url: 'https://phimimg.com/uploads/movies/20260917/nhat-au-xuan-poster.webp',
                year: '2026',
                quality: 'FHD',
                lang: 'Vietsub Full',
                episodeCurrent: 'Tập 30',
                episode_current: 'Tập 30',
                content: '"Người đàn ông sát phạt quyết đoán, thâm sâu mưu mô" Thẩm Nhuận và cô gái "thông minh tỉnh táo như bông sen đen" Tạ Thanh Viên trở thành lưỡi dao của nhau, cùng nhau bước trên con đường báo thù đan xen trong lý trí và tình cảm...',
                category: [{ name: 'Chính Kịch', slug: 'chinh-kich' }, { name: 'Gia Đình', slug: 'gia-dinh' }],
                tmdb: { id: 294990, type: 'tv', vote_average: 9.5 },
                imdb: { id: 'tt45956347', vote_average: 9.5 },
                logoUrl: 'https://image.tmdb.org/t/p/w500/uyABqIMLGBYCrLkeIrt6k7WEaK2.png'
            },
            {
                movieSlug: 'minecraft',
                slug: 'minecraft',
                name: 'Một bộ phim Minecraft',
                originName: 'A Minecraft Movie',
                origin_name: 'A Minecraft Movie',
                imageUrl: 'https://image.tmdb.org/t/p/w1280/2Nti3gYAX513wvhp8IiLL6ZDyOm.jpg',
                thumbUrl: 'https://image.tmdb.org/t/p/w1280/2Nti3gYAX513wvhp8IiLL6ZDyOm.jpg',
                thumb_url: 'https://image.tmdb.org/t/p/w1280/2Nti3gYAX513wvhp8IiLL6ZDyOm.jpg',
                posterUrl: 'https://vsmov.com/storage/images/2Nti3gYAX513wvhp8IiLL6ZDyOm.jpg',
                poster_url: 'https://vsmov.com/storage/images/2Nti3gYAX513wvhp8IiLL6ZDyOm.jpg',
                year: '2025',
                quality: 'FHD',
                lang: 'Vietsub + Thuyết Minh',
                episodeCurrent: 'Full',
                episode_current: 'Full',
                content: 'Chào mừng bạn đến với thế giới của Minecraft, nơi sự sáng tạo không chỉ giúp bạn chế tạo mà còn là yếu tố quan trọng để sống sót! Bốn kẻ lạc lõng bất ngờ bị kéo qua một cánh cổng bí ẩn vào Overworld...',
                category: [{ name: 'Giả Tưởng', slug: 'gia-tuong' }, { name: 'Phiêu Lưu', slug: 'phieu-luu' }, { name: 'Hài', slug: 'hai' }],
                tmdb: { id: 950387, type: 'movie', vote_average: 6.2 },
                imdb: { id: 'tt3566834', vote_average: 6.2 },
                logoUrl: 'https://image.tmdb.org/t/p/w500/5gFN6sNEuzTwx2BY2BrN795JwZl.png'
            },
            {
                movieSlug: 'quat-mo-trung-ma',
                slug: 'quat-mo-trung-ma',
                name: 'Quật Mộ Trùng Ma',
                originName: 'Exhuma',
                origin_name: 'Exhuma',
                imageUrl: 'https://phimimg.com/upload/vod/20250530-1/fdf11774cff47f0ffc9c2dbe2e02d0ca.jpg',
                thumbUrl: 'https://phimimg.com/upload/vod/20250530-1/fdf11774cff47f0ffc9c2dbe2e02d0ca.jpg',
                thumb_url: 'https://phimimg.com/upload/vod/20250530-1/fdf11774cff47f0ffc9c2dbe2e02d0ca.jpg',
                posterUrl: 'https://phimimg.com/upload/vod/20250530-1/759df554cc21bf9d6805966dc3fe2b67.jpg',
                poster_url: 'https://phimimg.com/upload/vod/20250530-1/759df554cc21bf9d6805966dc3fe2b67.jpg',
                year: '2024',
                quality: 'FHD',
                lang: 'Vietsub Full',
                episodeCurrent: 'Full',
                episode_current: 'Full',
                content: 'Hai pháp sư, một thầy phong thuỷ và một chuyên gia khâm liệm cùng hợp lực khai quật ngôi mộ bị nguyền rủa của một gia đình giàu có, nhằm cứu lấy sinh mạng đứa con mới sinh, nhưng vô tình giải phóng ác linh cổ xưa...',
                category: [{ name: 'Bí Ẩn', slug: 'bi-an' }, { name: 'Kinh Dị', slug: 'kinh-di' }, { name: 'Tâm Lý', slug: 'tam-ly' }],
                tmdb: { id: 838209, type: 'movie', vote_average: 7.6 },
                imdb: { id: 'tt27802490', vote_average: 6.9 },
                logoUrl: 'https://image.tmdb.org/t/p/w500/zzeosUcmoNVZyTUteGFsD5kdSga.png'
            },
            {
                movieSlug: 'deadpool-va-wolverine',
                slug: 'deadpool-va-wolverine',
                name: 'Deadpool Và Wolverine',
                originName: 'Deadpool & Wolverine',
                origin_name: 'Deadpool & Wolverine',
                imageUrl: 'https://phimimg.com/upload/vod/20250821-1/1ec414f82adc729512410edd1b083996.jpg',
                thumbUrl: 'https://phimimg.com/upload/vod/20250821-1/1ec414f82adc729512410edd1b083996.jpg',
                thumb_url: 'https://phimimg.com/upload/vod/20250821-1/1ec414f82adc729512410edd1b083996.jpg',
                posterUrl: 'https://phimimg.com/upload/vod/20250821-1/45b6b9aad03ae0aa2aceb5d73419831a.jpg',
                poster_url: 'https://phimimg.com/upload/vod/20250821-1/45b6b9aad03ae0aa2aceb5d73419831a.jpg',
                year: '2024',
                quality: 'FHD',
                lang: 'Vietsub + Thuyết Minh',
                episodeCurrent: 'Full',
                episode_current: 'Full',
                content: 'Wade Wilson đang cố gắng sống cuộc đời bình thường sau những ngày làm lính đánh thuê. Nhưng khi quê hương và dòng thời gian của mình đối mặt với hiểm họa hủy diệt, anh phải tìm kiếm sự trợ giúp từ một Wolverine đầy tổn thương...',
                category: [{ name: 'Hành Động', slug: 'hanh-dong' }, { name: 'Hài Hước', slug: 'hai-huoc' }, { name: 'Viễn Tưởng', slug: 'vien-tuong' }],
                tmdb: { id: 533535, type: 'movie', vote_average: 7.6 },
                imdb: { id: 'tt6263850', vote_average: 7.5 },
                logoUrl: 'https://image.tmdb.org/t/p/w500/2o48U3kMXGIqRAkKZQ3n5OTWSBy.png'
            },
            {
                movieSlug: 'do-anh-cong-duoc-toi',
                slug: 'do-anh-cong-duoc-toi',
                name: 'Đố Anh Còng Được Tôi',
                originName: 'I, The Executioner',
                origin_name: 'I, The Executioner',
                imageUrl: 'https://phimimg.com/upload/vod/20241118-1/3b9d2f3c9a5cf65d15a23db8d0c870ac.jpg',
                thumbUrl: 'https://phimimg.com/upload/vod/20241118-1/3b9d2f3c9a5cf65d15a23db8d0c870ac.jpg',
                thumb_url: 'https://phimimg.com/upload/vod/20241118-1/3b9d2f3c9a5cf65d15a23db8d0c870ac.jpg',
                posterUrl: 'https://phimimg.com/upload/vod/20241118-1/9f929fc12384573847849f8786f16ae2.jpg',
                poster_url: 'https://phimimg.com/upload/vod/20241118-1/9f929fc12384573847849f8786f16ae2.jpg',
                year: '2024',
                quality: 'FHD',
                lang: 'Vietsub Full',
                episodeCurrent: 'Full',
                episode_current: 'Full',
                content: 'Thám tử kỳ cựu Seo Do-cheol và Đội Điều tra Tội phạm Bạo lực đối mặt với một kẻ giết người hàng loạt bí ẩn gieo rắc kinh hoàng khắp đất nước, kích động sự phẫn nộ của dư luận và thách thức công lý...',
                category: [{ name: 'Hành Động', slug: 'hanh-dong' }, { name: 'Hình Sự', slug: 'hinh-su' }],
                tmdb: { id: 995926, type: 'movie', vote_average: 7.0 },
                imdb: { id: 'tt30287778', vote_average: 6.3 },
                logoUrl: 'https://image.tmdb.org/t/p/w500/qdDvXw018inT0E08ZfPGEFs68nL.png'
            },
            {
                movieSlug: 'van-tu-hanh',
                slug: 'van-tu-hanh',
                name: 'Vân Tú Hành',
                originName: 'The Legend Of Rosy Clouds',
                origin_name: 'The Legend Of Rosy Clouds',
                imageUrl: 'https://phimimg.com/upload/vod/20250901-1/377ca3402a12c55372f0145f49c0e4a5.jpg',
                thumbUrl: 'https://phimimg.com/upload/vod/20250901-1/377ca3402a12c55372f0145f49c0e4a5.jpg',
                thumb_url: 'https://phimimg.com/upload/vod/20250901-1/377ca3402a12c55372f0145f49c0e4a5.jpg',
                posterUrl: 'https://phimimg.com/upload/vod/20260620-1/6b7cf552ac9b66e18a5382c922d2bd0d.jpg',
                poster_url: 'https://phimimg.com/upload/vod/20260620-1/6b7cf552ac9b66e18a5382c922d2bd0d.jpg',
                year: '2026',
                quality: 'FHD',
                lang: 'Vietsub Full',
                episodeCurrent: 'Tập 36',
                episode_current: 'Tập 36',
                content: 'Bộ phim cổ trang chuyển thể theo chân thiếu nữ Hồng Tú Lệ thông minh, kiên cường, dấn thân vào chốn quan trường đầy sóng gió để giúp vị hoàng đế trẻ chấn hưng triều chính, viết nên giai thoại truyền kỳ chốn cung đình...',
                category: [{ name: 'Chính Kịch', slug: 'chinh-kich' }, { name: 'Cổ Trang', slug: 'co-trang' }, { name: 'Hài Hước', slug: 'hai-huoc' }],
                tmdb: { id: 239901, type: 'tv', vote_average: 8.0 },
                imdb: { id: 'tt29489359', vote_average: 5.2 },
                logoUrl: 'https://image.tmdb.org/t/p/w500/76jBz2bfJFkDQgw1rvQNONhn9Zs.png'
            },
            {
                movieSlug: 'tham-tu-lung-danh-conan',
                slug: 'tham-tu-lung-danh-conan',
                name: 'Thám Tử Lừng Danh Conan',
                originName: 'Detective Conan',
                origin_name: 'Detective Conan',
                imageUrl: 'https://phimimg.com/upload/vod/20241229-1/01a129f40195c588ebc3d00c225fa33c.jpg',
                thumbUrl: 'https://phimimg.com/upload/vod/20241229-1/01a129f40195c588ebc3d00c225fa33c.jpg',
                thumb_url: 'https://phimimg.com/upload/vod/20241229-1/01a129f40195c588ebc3d00c225fa33c.jpg',
                posterUrl: 'https://phimimg.com/upload/vod/20240310-1/025424cf62248b9a7b54279ef5416e26.jpg',
                poster_url: 'https://phimimg.com/upload/vod/20240310-1/025424cf62248b9a7b54279ef5416e26.jpg',
                year: '1996',
                quality: 'FHD',
                lang: 'Vietsub + Thuyết Minh',
                episodeCurrent: 'Tập 1214',
                episode_current: 'Tập 1214',
                content: 'Thám tử học sinh Kudo Shinichi bị Tổ chức Áo Đen đầu độc khiến cơ thể bị teo nhỏ thành đứa trẻ tiểu học. Dưới danh phận Edogawa Conan, cậu âm thầm phá giải hàng loạt vụ án hóc búa để tìm kiếm thuốc giải...',
                category: [{ name: 'Bí Ẩn', slug: 'bi-an' }, { name: 'Hài Hước', slug: 'hai-huoc' }],
                tmdb: { id: 30983, type: 'tv', vote_average: 8.5 },
                imdb: { id: 'tt0131179', vote_average: 8.5 },
                logoUrl: 'https://image.tmdb.org/t/p/w500/vX0VEwZViadujTUGcL0EU5orV8p.png'
            }
        ];

        return res.json({ success: true, data: defaultHeroSlides });
    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server: ' + err.message });
    }
});

function parseOptionalSyncFlag(val, defaultVal = true) {
    if (val === undefined || val === null) return defaultVal;
    if (typeof val === 'boolean') return val;
    if (typeof val === 'number') return val !== 0;
    if (typeof val === 'string') {
        const lower = val.trim().toLowerCase();
        if (lower === 'false' || lower === '0' || lower === 'no' || lower === 'off' || lower === '') return false;
        if (lower === 'true' || lower === '1' || lower === 'yes' || lower === 'on') return true;
    }
    return Boolean(val);
}

function isMongoSiteSettingConnected() {
    try {
        return Boolean(SiteSetting && SiteSetting.db && SiteSetting.db.readyState === 1);
    } catch (_) {
        return false;
    }
}

function extractPrimitiveRating(it) {
    if (!it || typeof it !== 'object') return '9.2';
    const candidates = [
        typeof it.imdb === 'object' && it.imdb !== null ? it.imdb.vote_average : it.imdb,
        it.vote_average,
        typeof it.tmdb === 'object' && it.tmdb !== null ? it.tmdb.vote_average : null,
        it.rating
    ];
    for (const raw of candidates) {
        if (raw === undefined || raw === null || raw === '') continue;
        if (typeof raw === 'object') continue;
        const num = Number(raw);
        if (Number.isFinite(num) && num > 0) {
            return String(Math.round(num * 10) / 10);
        }
        const str = String(raw).trim();
        if (str && str !== '0' && str !== 'N/A' && str !== '[object Object]') {
            return str;
        }
    }
    return '9.2';
}

const DEFAULT_DESKTOP_HERO_SYNC_CONFIG = Object.freeze({
    autoSyncEnabled: true,
    preserveMobileCustomPosters: true,
    lastSyncedAt: null,
    lastSyncMeta: null,
    updatedAt: null,
    updatedBy: null
});

function normalizeDesktopHeroSyncConfig(raw) {
    const obj = raw && typeof raw === 'object' ? raw : {};
    return {
        autoSyncEnabled: parseOptionalSyncFlag(obj.autoSyncEnabled, DEFAULT_DESKTOP_HERO_SYNC_CONFIG.autoSyncEnabled),
        preserveMobileCustomPosters: parseOptionalSyncFlag(
            obj.preserveMobileCustomPosters,
            DEFAULT_DESKTOP_HERO_SYNC_CONFIG.preserveMobileCustomPosters
        ),
        lastSyncedAt: obj.lastSyncedAt ? String(obj.lastSyncedAt) : null,
        lastSyncMeta: obj.lastSyncMeta && typeof obj.lastSyncMeta === 'object' ? obj.lastSyncMeta : null,
        updatedAt: obj.updatedAt ? String(obj.updatedAt) : null,
        updatedBy: obj.updatedBy ? String(obj.updatedBy) : null
    };
}

async function loadDesktopHeroSyncConfig(bypassCache = false) {
    const loader = async () => {
        const { data: row, error } = await supabaseAdmin
            .from('system_settings')
            .select('value, updated_at')
            .eq('key', 'desktop_hero_sync_config')
            .maybeSingle();
        if (error) return null;
        if (row && row.value && typeof row.value === 'object') {
            return normalizeDesktopHeroSyncConfig({
                ...row.value,
                updatedAt: row.value.updatedAt || row.updated_at || null
            });
        }
        return normalizeDesktopHeroSyncConfig(DEFAULT_DESKTOP_HERO_SYNC_CONFIG);
    };

    if (bypassCache) {
        const fresh = await withSettingsTimeout(loader(), 3500, null);
        if (fresh) {
            setSettingsCacheValue('desktop-hero-sync-config', fresh);
            return fresh;
        }
        const cached = _settingsCache.get('desktop-hero-sync-config');
        return cached ? normalizeDesktopHeroSyncConfig(cached.value) : normalizeDesktopHeroSyncConfig(DEFAULT_DESKTOP_HERO_SYNC_CONFIG);
    }

    const res = await getCachedSettingEntry('desktop-hero-sync-config', ADMIN_SETTINGS_SWR_TTL, loader);
    return normalizeDesktopHeroSyncConfig(res.value || DEFAULT_DESKTOP_HERO_SYNC_CONFIG);
}

async function saveDesktopHeroSyncConfig(patch, actorName = 'Admin') {
    const current = await loadDesktopHeroSyncConfig(true);
    const nowIso = new Date().toISOString();
    const nextConfig = normalizeDesktopHeroSyncConfig({
        ...current,
        ...(patch && typeof patch === 'object' ? patch : {}),
        updatedAt: nowIso,
        updatedBy: actorName
    });

    const { error } = await supabaseAdmin
        .from('system_settings')
        .upsert({
            key: 'desktop_hero_sync_config',
            value: nextConfig,
            category: 'content',
            updated_at: nowIso
        }, { onConflict: 'key' });
    if (error) throw error;

    setSettingsCacheValue('desktop-hero-sync-config', nextConfig);
    invalidateSettingsCache('admin:all-settings');
    return nextConfig;
}

async function loadExistingMobile3DShowcase() {
    try {
        const { data: row, error } = await supabaseAdmin
            .from('system_settings')
            .select('value')
            .eq('key', 'mobile_3d_showcase')
            .maybeSingle();
        if (!error && row && Array.isArray(row.value)) {
            return row.value;
        }
    } catch (e) {
        console.warn('[Desktop Hero Sync] Load existing mobile_3d_showcase warning:', e.message);
    }
    return [];
}

/**
 * Chuyển đổi sạch danh sách Hero Banner Desktop -> Mobile 3D Showcase
 * - Bảo toàn thứ tự mảng, chuẩn hóa toàn bộ trường và làm phẳng imdb/vote_average thành chuỗi nguyên thủy (chống [object Object]).
 * - TỰ ĐỘNG BẢO VỆ POSTER RIÊNG CỦA MOBILE (preserveCustomPosters=true): không ghi đè poster dọc mà Admin đã cài riêng cho Mobile.
 */
function mapDesktopHeroToMobileShowcase(items, existingMobileItems = [], options = {}) {
    if (!Array.isArray(items)) return [];
    const preserveCustomPosters = options.preserveCustomPosters !== false;
    const existingBySlug = new Map();
    if (Array.isArray(existingMobileItems)) {
        for (const prev of existingMobileItems) {
            if (!prev || typeof prev !== 'object') continue;
            const prevSlug = String(prev.slug || prev.movieSlug || '').trim().toLowerCase();
            if (prevSlug && !existingBySlug.has(prevSlug)) {
                existingBySlug.set(prevSlug, prev);
            }
        }
    }

    const seenSlugs = new Set();
    const mapped = [];

    for (const it of items) {
        if (!it || typeof it !== 'object') continue;
        const slug = String(it.slug || it.movieSlug || '').trim();
        const name = String(it.name || it.title || '').trim();
        if (!slug && !name) continue;

        const dedupeKey = slug ? slug.toLowerCase() : '';
        if (dedupeKey) {
            if (seenSlugs.has(dedupeKey)) continue;
            seenSlugs.add(dedupeKey);
        }

        const origin_name = String(it.origin_name || it.originName || '').trim();
        const desktopImageUrl = String(it.imageUrl || '').trim();
        const desktopPosterUrl = String(
            it.poster_url || it.posterUrl || it.thumb_url || it.thumbUrl || desktopImageUrl || ''
        ).trim();
        const desktopThumbUrl = String(
            it.thumb_url || it.thumbUrl || desktopImageUrl || it.poster_url || it.posterUrl || ''
        ).trim();

        const prev = dedupeKey ? existingBySlug.get(dedupeKey) : null;
        const prevPosterUrl = prev ? String(prev.poster_url || '').trim() : '';
        const prevThumbUrl = prev ? String(prev.thumb_url || '').trim() : '';
        const prevSyncedDesktopPoster = prev ? String(prev.syncedDesktopPoster || '').trim() : '';
        const explicitlyCustom = Boolean(prev && (prev.customPoster === true || prev.mobile_custom_poster === true));
        const implicitlyCustom = Boolean(
            prev &&
            prevPosterUrl &&
            prev.customPoster !== false &&
            prevPosterUrl !== desktopPosterUrl &&
            prevPosterUrl !== desktopThumbUrl &&
            prevPosterUrl !== desktopImageUrl &&
            (!prevSyncedDesktopPoster || prevPosterUrl !== prevSyncedDesktopPoster)
        );
        const keepCustomPoster = Boolean(preserveCustomPosters && prevPosterUrl && (explicitlyCustom || implicitlyCustom));

        const poster_url = keepCustomPoster ? prevPosterUrl : desktopPosterUrl;
        const thumb_url = keepCustomPoster ? (prevThumbUrl || prevPosterUrl) : desktopThumbUrl;
        const quality = String(it.quality || 'FHD').trim() || 'FHD';
        const year = String(it.year || '2026').trim() || '2026';
        const lang = String(it.lang || 'Vietsub Full').trim() || 'Vietsub Full';
        const episode_current = String(it.episode_current || it.episodeCurrent || 'Full').trim() || 'Full';
        const imdb = extractPrimitiveRating(it);
        const content = String(it.content || it.overview || '')
            .replace(/<[^>]*>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
        const category = Array.isArray(it.category)
            ? it.category
                .map((c) => {
                    if (!c) return null;
                    if (typeof c === 'string') {
                        const cName = c.trim();
                        return cName ? { name: cName, slug: '' } : null;
                    }
                    if (typeof c === 'object') {
                        const cName = String(c.name || c.title || '').trim();
                        const cSlug = String(c.slug || '').trim();
                        return (cName || cSlug) ? { name: cName, slug: cSlug } : null;
                    }
                    return null;
                })
                .filter(Boolean)
            : [];

        mapped.push({
            slug,
            name,
            origin_name,
            poster_url,
            thumb_url,
            quality,
            year,
            lang,
            episode_current,
            imdb,
            vote_average: imdb,
            content,
            category,
            customPoster: keepCustomPoster,
            mobile_custom_poster: keepCustomPoster,
            syncedDesktopPoster: desktopPosterUrl
        });
    }

    return mapped;
}

async function loadExistingDesktopHeroShowcase() {
    try {
        const { data: row, error } = await supabaseAdmin
            .from('system_settings')
            .select('value')
            .eq('key', 'desktop_hero_showcase')
            .maybeSingle();
        if (!error && row && Array.isArray(row.value) && row.value.length > 0) {
            return row.value;
        }
    } catch (e) {
        console.warn('[Desktop Hero Sync] Supabase read fallback warning:', e.message);
    }

    if (isMongoSiteSettingConnected()) {
        try {
            const doc = await SiteSetting.findOne({ key: 'desktop_hero_showcase' })
                .maxTimeMS(3000)
                .lean();
            if (doc && doc.value) {
                if (Array.isArray(doc.value) && doc.value.length > 0) return doc.value;
                if (Array.isArray(doc.value.items) && doc.value.items.length > 0) return doc.value.items;
            }
        } catch (e) {
            console.warn('[Desktop Hero Sync] MongoDB read fallback warning:', e.message);
        }
    }

    return [];
}

async function handleSaveAndSyncDesktopHeroShowcase(req, res, { allowFallbackRead = false, auditAction = 'update_desktop_hero_showcase' } = {}) {
    try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const persistedSyncConfig = await loadDesktopHeroSyncConfig(true);
        const defaultSyncFlag = allowFallbackRead ? true : persistedSyncConfig.autoSyncEnabled;
        const syncMobile = parseOptionalSyncFlag(body.syncMobile, defaultSyncFlag);
        const syncTv = parseOptionalSyncFlag(body.syncTv, defaultSyncFlag);
        const preserveMobileCustomPosters = parseOptionalSyncFlag(
            body.preserveMobileCustomPosters,
            persistedSyncConfig.preserveMobileCustomPosters
        );

        let items = body.items;
        if (allowFallbackRead && (!Array.isArray(items) || items.length === 0)) {
            items = await loadExistingDesktopHeroShowcase();
            if (!Array.isArray(items) || items.length === 0) {
                return res.status(400).json({
                    success: false,
                    message: 'Chưa có danh sách phim Hero Desktop để đồng bộ.'
                });
            }
        } else if (!Array.isArray(items)) {
            return res.status(400).json({
                success: false,
                message: 'Dữ liệu items phải là mảng danh sách phim.'
            });
        }

        const syncedAt = new Date().toISOString();
        const actorName = String(req.admin?.profile?.name || req.admin?.email || 'Admin').trim();
        const adminInfo = {
            adminId: req.admin?.id || '',
            id: req.admin?.id || '',
            email: req.admin?.email || actorName
        };

        // 1. Lưu cấu hình Hero Desktop vào Supabase system_settings (nguồn Web SSR)
        const { error: desktopUpsertErr } = await supabaseAdmin
            .from('system_settings')
            .upsert({
                key: 'desktop_hero_showcase',
                value: items,
                category: 'content',
                updated_at: syncedAt
            }, { onConflict: 'key' });
        if (desktopUpsertErr) {
            throw desktopUpsertErr;
        }

        // 2. Chỉ cập nhật bản mirror Smart TV trên MongoDB Atlas SiteSetting KHI syncTv = true
        // (Nếu Admin đã tắt đồng bộ, giữ nguyên danh sách Hero Smart TV hiện có, không ghi đè/xóa nhầm)
        if (syncTv && isMongoSiteSettingConnected()) {
            try {
                await SiteSetting.findOneAndUpdate(
                    { key: 'desktop_hero_showcase' },
                    {
                        $set: {
                            key: 'desktop_hero_showcase',
                            value: {
                                items,
                                syncMobile: Boolean(syncMobile),
                                syncTv: true,
                                syncedAt,
                                updatedBy: actorName
                            }
                        }
                    },
                    { upsert: true, returnDocument: 'after' }
                ).maxTimeMS(3000);
            } catch (mongoErr) {
                console.warn('[Desktop Hero Sync] MongoDB SiteSetting mirror warning:', mongoErr.message);
            }
        }

        // 3. Đồng bộ sang Mobile 3D Showcase nếu bật syncMobile (TỰ ĐỘNG BẢO VỆ POSTER RIÊNG MOBILE)
        let mobileItems = [];
        let mobileSynced = false;
        let preservedMobilePostersCount = 0;
        if (syncMobile) {
            const existingMobileItems = preserveMobileCustomPosters
                ? await loadExistingMobile3DShowcase()
                : [];
            mobileItems = mapDesktopHeroToMobileShowcase(items, existingMobileItems, {
                preserveCustomPosters: preserveMobileCustomPosters
            });
            preservedMobilePostersCount = mobileItems.filter(it => it && it.customPoster === true).length;

            const { error: mobileUpsertErr } = await supabaseAdmin
                .from('system_settings')
                .upsert({
                    key: 'mobile_3d_showcase',
                    value: mobileItems,
                    category: 'content',
                    updated_at: syncedAt
                }, { onConflict: 'key' });
            if (mobileUpsertErr) {
                throw mobileUpsertErr;
            }
            mobileSynced = true;
            invalidateSettingsCache('mobile-3d-showcase');
            if (typeof global.invalidateMobile3DShowcaseCache === 'function') {
                global.invalidateMobile3DShowcaseCache();
            }
        }

        // 4. Xóa sạch cache Desktop + Trang chủ
        invalidateSettingsCache('desktop-hero-showcase');
        invalidateSettingsCache('admin:all-settings');
        if (typeof global.invalidateHeroCache === 'function') {
            global.invalidateHeroCache();
        }
        if (typeof global.invalidateHomepageCache === 'function') {
            global.invalidateHomepageCache();
        }
        if (typeof global.invalidateAllShowcaseCaches === 'function') {
            global.invalidateAllShowcaseCaches();
        }

        // 5. Đồng bộ sang Smart TV (cập nhật tvHeroMode='featured_sync', xóa cache TV + phát Redis Pub/Sub & SSE)
        let tvSynced = false;
        let tvHeroMode = 'auto';
        let deliveredTvCount = 0;

        try {
            if (tvFleet && typeof tvFleet.getTvRemoteConfig === 'function') {
                const currentRemote = await tvFleet.getTvRemoteConfig(false);
                if (currentRemote && currentRemote.tvHeroMode) {
                    tvHeroMode = currentRemote.tvHeroMode;
                }
            }
        } catch (tvReadErr) {
            console.warn('[Desktop Hero Sync] getTvRemoteConfig warning:', tvReadErr.message);
        }

        if (syncTv) {
            try {
                if (tvHeroMode !== 'featured_sync' && tvFleet && typeof tvFleet.updateTvRemoteConfig === 'function') {
                    const updatedRemote = await tvFleet.updateTvRemoteConfig({ tvHeroMode: 'featured_sync' }, adminInfo);
                    tvHeroMode = updatedRemote?.tvHeroMode || 'featured_sync';
                } else {
                    tvHeroMode = 'featured_sync';
                }
            } catch (tvCfgErr) {
                console.warn('[Desktop Hero Sync] updateTvRemoteConfig warning:', tvCfgErr.message);
            }

            if (typeof global.invalidateTvCatalogCaches === 'function') {
                global.invalidateTvCatalogCaches();
            }

            try {
                if (tvFleet && typeof tvFleet.broadcastCatalogUpdated === 'function') {
                    const tvRes = tvFleet.broadcastCatalogUpdated({
                        scope: 'hero',
                        count: items.length,
                        label: `Đồng bộ Hero Banner (${items.length} phim) → Smart TV`,
                        actor: actorName
                    });
                    deliveredTvCount = Number(tvRes?.deliveredTvCount) || 0;
                } else if (tvFleet && typeof tvFleet.publishCatalogCacheInvalidation === 'function') {
                    tvFleet.publishCatalogCacheInvalidation({ scope: 'hero' });
                }
                tvSynced = true;
            } catch (tvBroadcastErr) {
                console.warn('[Desktop Hero Sync] broadcastCatalogUpdated warning:', tvBroadcastErr.message);
            }
        }

        // 6. Ghi nhận metadata lần lưu/đồng bộ gần nhất mà KHÔNG bật ngược lại autoSyncEnabled nếu Admin đang tắt
        const lastSyncMeta = {
            desktopCount: items.length,
            mobileSynced,
            mobileCount: mobileSynced ? mobileItems.length : 0,
            preservedMobilePostersCount,
            tvSynced,
            tvCount: tvSynced ? items.length : 0,
            deliveredTvCount,
            syncedAt
        };
        let savedSyncConfig = persistedSyncConfig;
        try {
            const configPatch = {
                preserveMobileCustomPosters,
                lastSyncMeta
            };
            if (mobileSynced || tvSynced) {
                configPatch.lastSyncedAt = syncedAt;
            }
            if (body.persistAutoSync === true && typeof body.autoSyncEnabled === 'boolean') {
                configPatch.autoSyncEnabled = body.autoSyncEnabled;
            }
            savedSyncConfig = await saveDesktopHeroSyncConfig(configPatch, actorName);
        } catch (cfgErr) {
            console.warn('[Desktop Hero Sync] Save sync metadata warning:', cfgErr.message);
        }

        try {
            if (AdminLog && req.admin) {
                AdminLog.create({
                    admin_id: req.admin.id,
                    admin_name: actorName,
                    action: auditAction,
                    target_type: 'showcase',
                    after: {
                        desktopCount: items.length,
                        mobileSynced,
                        mobileCount: mobileSynced ? mobileItems.length : 0,
                        preservedMobilePostersCount,
                        tvSynced,
                        tvCount: tvSynced ? items.length : 0,
                        tvHeroMode,
                        deliveredTvCount,
                        syncedAt
                    },
                    ip: req.ip
                }).catch(e => console.warn('[AdminLog warning]', e.message));
            }
        } catch (logErr) {}

        const preservedNote = preservedMobilePostersCount > 0
            ? `, giữ nguyên ${preservedMobilePostersCount} poster riêng Mobile`
            : '';
        let message = `Đã lưu Hero Desktop (${items.length} phim) thành công!`;
        if (mobileSynced && tvSynced) {
            message = `Đã lưu Hero Desktop (${items.length} phim) & đồng bộ tức thì sang Mobile (${mobileItems.length} phim${preservedNote}) + Smart TV (${items.length} phim)!`;
        } else if (mobileSynced) {
            message = `Đã lưu Hero Desktop (${items.length} phim) & đồng bộ sang Mobile (${mobileItems.length} phim${preservedNote})!`;
        } else if (tvSynced) {
            message = `Đã lưu Hero Desktop (${items.length} phim) & đồng bộ sang Smart TV (${items.length} phim)!`;
        }

        setNoStoreHeaders(res);
        return res.json({
            success: true,
            message,
            data: items,
            desktopCount: items.length,
            mobileSynced,
            mobileCount: mobileSynced ? mobileItems.length : 0,
            preservedMobilePostersCount,
            mobileItems: mobileSynced ? mobileItems : undefined,
            tvSynced,
            tvCount: tvSynced ? items.length : 0,
            tvHeroMode,
            deliveredTvCount,
            autoSyncEnabled: savedSyncConfig.autoSyncEnabled,
            preserveMobileCustomPosters: savedSyncConfig.preserveMobileCustomPosters,
            syncedAt
        });
    } catch (err) {
        console.error('[Desktop Hero Showcase Save/Sync Error]', err);
        return res.status(500).json({ success: false, message: 'Lỗi server: ' + err.message });
    }
}

// ── GET /api/settings/desktop-hero-sync-config — Trạng thái bật/tắt đồng bộ bền vững (không cache) ──
router.get('/desktop-hero-sync-config', async (req, res) => {
    try {
        const config = await loadDesktopHeroSyncConfig(true);
        setNoStoreHeaders(res);
        return res.json({ success: true, data: config });
    } catch (err) {
        setNoStoreHeaders(res);
        return res.json({ success: true, data: normalizeDesktopHeroSyncConfig(DEFAULT_DESKTOP_HERO_SYNC_CONFIG) });
    }
});

// ── PUT /api/settings/desktop-hero-sync-config — Lưu trạng thái bật/tắt đồng bộ Hero Desktop ↔ Mobile/TV ──
router.put('/desktop-hero-sync-config', requireAdmin, async (req, res) => {
    try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const actorName = String(req.admin?.profile?.name || req.admin?.email || 'Admin').trim();
        const patch = {};
        if (body.autoSyncEnabled !== undefined) {
            patch.autoSyncEnabled = parseOptionalSyncFlag(body.autoSyncEnabled, true);
        }
        if (body.preserveMobileCustomPosters !== undefined) {
            patch.preserveMobileCustomPosters = parseOptionalSyncFlag(body.preserveMobileCustomPosters, true);
        }

        const updated = await saveDesktopHeroSyncConfig(patch, actorName);

        try {
            if (AdminLog && req.admin) {
                AdminLog.create({
                    admin_id: req.admin.id,
                    admin_name: actorName,
                    action: 'update_desktop_hero_sync_config',
                    target_type: 'showcase',
                    after: updated,
                    ip: req.ip
                }).catch(() => {});
            }
        } catch (_) {}

        setNoStoreHeaders(res);
        return res.json({
            success: true,
            data: updated,
            message: updated.autoSyncEnabled
                ? 'Đã lưu: Bật tự động đồng bộ Hero Desktop sang Mobile & Smart TV.'
                : 'Đã lưu: Tắt tự động đồng bộ. Desktop, Mobile & Smart TV hoạt động độc lập.'
        });
    } catch (err) {
        console.error('[Desktop Hero Sync Config Save Error]', err);
        return res.status(500).json({ success: false, message: 'Không thể lưu cấu hình đồng bộ: ' + err.message });
    }
});

// ── PUT / POST /api/settings/desktop-hero-showcase — Admin lưu & tự động đồng bộ Hero sang Mobile + Smart TV ──
router.put('/desktop-hero-showcase', requireAdmin, (req, res) =>
    handleSaveAndSyncDesktopHeroShowcase(req, res, { allowFallbackRead: false, auditAction: 'update_desktop_hero_showcase' })
);

router.post('/desktop-hero-showcase', requireAdmin, (req, res) =>
    handleSaveAndSyncDesktopHeroShowcase(req, res, { allowFallbackRead: false, auditAction: 'update_desktop_hero_showcase' })
);

// ── POST /api/settings/desktop-hero-showcase/sync-all — Đồng bộ 1 chạm Hero Desktop → Mobile 3D + Smart TV ──
router.post('/desktop-hero-showcase/sync-all', requireAdmin, (req, res) =>
    handleSaveAndSyncDesktopHeroShowcase(req, res, { allowFallbackRead: true, auditAction: 'sync_desktop_hero_all_platforms' })
);

// ── GET /api/settings/desktop-hero-autoslide — Public/Admin ──────────────────────
router.get('/desktop-hero-autoslide', async (req, res) => {
    try {
        const defaultConfig = {
            enabled: true,
            interval: 6, // Giới hạn tối đa 10s theo cấu hình Admin
            pauseOnHover: true
        };
        const result = await getSettingEntryForRequest(req, res, 'desktop-hero-autoslide', SETTINGS_SWR_TTL, async () => {
            const { data: row, error } = await supabaseAdmin
                .from('system_settings')
                .select('value')
                .eq('key', 'desktop_hero_autoslide')
                .maybeSingle();
            if (error) return null;
            if (row && row.value && typeof row.value === 'object') {
                const val = row.value;
                const parsedInterval = parseInt(val.interval, 10);
                return {
                    enabled: typeof val.enabled === 'boolean' ? val.enabled : true,
                    interval: Math.min(10, Math.max(3, !isNaN(parsedInterval) ? parsedInterval : 6)),
                    pauseOnHover: typeof val.pauseOnHover === 'boolean' ? val.pauseOnHover : true
                };
            }
            return defaultConfig;
        });

        res.setHeader('X-Settings-Cache', result.state);
        if (!result.freshBypass && result.state !== 'FALLBACK') {
            res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
        }
        return res.json({ success: true, data: result.value || defaultConfig });
    } catch (e) {
        return res.json({ success: true, data: { enabled: true, interval: 6, pauseOnHover: true } });
    }
});

// ── PUT /api/settings/desktop-hero-autoslide — Admin cập nhật Tự Động Chuyển Slide ──
router.put('/desktop-hero-autoslide', requireAdmin, async (req, res) => {
    try {
        const { enabled, interval, pauseOnHover } = req.body;
        const parsedInterval = parseInt(interval, 10);
        // Giới hạn cấu hình từ 3s đến 10s (KHÔNG vượt quá ngưỡng 10s)
        const cleanInterval = Math.min(10, Math.max(3, !isNaN(parsedInterval) ? parsedInterval : 6));
        const cleanConfig = {
            enabled: enabled === true || enabled === 'true' || enabled === 1,
            interval: cleanInterval,
            pauseOnHover: pauseOnHover !== false && pauseOnHover !== 'false' && pauseOnHover !== 0
        };

        await supabaseAdmin.from('system_settings').upsert({
            key: 'desktop_hero_autoslide',
            value: cleanConfig,
            category: 'content',
            updated_at: new Date().toISOString()
        }, { onConflict: 'key' });

        invalidateSettingsCache('desktop-hero-autoslide');
        invalidateSettingsCache('admin:all-settings');
        if (typeof global.invalidateHeroCache === 'function') {
            global.invalidateHeroCache();
        }

        return res.json({
            success: true,
            message: `Đã lưu cấu hình tự động chuyển Hero Banner (${cleanConfig.enabled ? `Bật, mỗi ${cleanConfig.interval}s` : 'Đã Tắt'}) thành công!`,
            data: cleanConfig
        });
    } catch (err) {
        console.error('[Desktop Hero AutoSlide Save Error]', err);
        return res.status(500).json({ success: false, message: 'Lỗi server: ' + err.message });
    }
});

// ── GET /api/settings/mobile-3d-autoslide — Public/Admin (Bật/Tắt tự chuyển động 3D Mobile) ──
router.get('/mobile-3d-autoslide', async (req, res) => {
    try {
        const defaultConfig = {
            enabled: true,
            interval: 5 // Mặc định 5s, giới hạn 3s - 10s
        };
        const result = await getSettingEntryForRequest(req, res, 'mobile-3d-autoslide', SETTINGS_SWR_TTL, async () => {
            const { data: row, error } = await supabaseAdmin
                .from('system_settings')
                .select('value')
                .eq('key', 'mobile_3d_autoslide')
                .maybeSingle();
            if (error) return null;
            if (row && row.value && typeof row.value === 'object') {
                const val = row.value;
                const parsedInterval = parseInt(val.interval, 10);
                return {
                    enabled: typeof val.enabled === 'boolean' ? val.enabled : true,
                    interval: Math.min(10, Math.max(3, !isNaN(parsedInterval) ? parsedInterval : 5))
                };
            }
            return defaultConfig;
        });

        res.setHeader('X-Settings-Cache', result.state);
        if (!result.freshBypass && result.state !== 'FALLBACK') {
            res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
        }
        return res.json({ success: true, data: result.value || defaultConfig });
    } catch (e) {
        return res.json({ success: true, data: { enabled: true, interval: 5 } });
    }
});

// ── PUT /api/settings/mobile-3d-autoslide — Admin cập nhật Tự Chuyển Động 3D Coverflow Mobile ──
router.put('/mobile-3d-autoslide', requireAdmin, async (req, res) => {
    try {
        const { enabled, interval } = req.body || {};
        const parsedInterval = parseInt(interval, 10);
        const cleanInterval = Math.min(10, Math.max(3, !isNaN(parsedInterval) ? parsedInterval : 5));
        const cleanConfig = {
            enabled: enabled === true || enabled === 'true' || enabled === 1,
            interval: cleanInterval
        };

        const { error: upsertErr } = await supabaseAdmin.from('system_settings').upsert({
            key: 'mobile_3d_autoslide',
            value: cleanConfig,
            category: 'content',
            updated_at: new Date().toISOString()
        }, { onConflict: 'key' });
        if (upsertErr) {
            throw upsertErr;
        }

        invalidateSettingsCache('mobile-3d-autoslide');
        invalidateSettingsCache('admin:all-settings');
        if (typeof global.invalidateMobile3DShowcaseCache === 'function') {
            global.invalidateMobile3DShowcaseCache();
        }
        if (typeof global.invalidateHomepageCache === 'function') {
            global.invalidateHomepageCache();
        }

        try {
            if (AdminLog && req.admin) {
                AdminLog.create({
                    admin_id: req.admin.id,
                    admin_name: req.admin.profile?.name || req.admin.email || 'Admin',
                    action: 'update_mobile_3d_autoslide',
                    target_type: 'showcase',
                    after: cleanConfig,
                    ip: req.ip
                }).catch(e => console.warn('[AdminLog warning]', e.message));
            }
        } catch (_) {}

        setNoStoreHeaders(res);
        return res.json({
            success: true,
            message: `Đã lưu cấu hình tự chuyển động 3D Mobile (${cleanConfig.enabled ? `Bật, mỗi ${cleanConfig.interval}s` : 'Đã Tắt'}) thành công!`,
            data: cleanConfig
        });
    } catch (err) {
        console.error('[Mobile 3D AutoSlide Save Error]', err);
        return res.status(500).json({ success: false, message: 'Lỗi server: ' + err.message });
    }
});

// ── GET /api/settings/desktop-interests — Public, Cụm "Bạn đang quan tâm gì?" ──
router.get('/desktop-interests', async (req, res) => {
    try {
        const result = await getSettingEntryForRequest(req, res, 'desktop-interests', SETTINGS_SWR_TTL, async () => {
            const { data: row, error } = await supabaseAdmin
                .from('system_settings')
                .select('value')
                .eq('key', 'desktop_interests')
                .maybeSingle();
            if (error) return null;
            if (row && Array.isArray(row.value) && row.value.length > 0) {
                return row.value.map(item => ({
                    ...item,
                    iconSvg: item.iconSvg ? item.iconSvg.replace(/14s1\.5\s*2\s*4\s*2\s*4-2(\s*4-2)?/g, '14c1.5 2 6.5 2 8 0') : item.iconSvg
                }));
            }
            return [];
        });

        if (Array.isArray(result.value) && result.value.length > 0) {
            res.setHeader('X-Settings-Cache', result.state);
            if (!result.freshBypass) {
                res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
            }
            return res.json({ success: true, data: result.value });
        }

        const defaultInterests = [
            {
                id: 'phim-bo',
                title: 'Phim Bộ',
                actionText: 'XEM NGAY',
                link: '/danh-sach?list=phim-bo',
                gradient: 'linear-gradient(135deg, #7c3aed 0%, #6366f1 55%, #4338ca 100%)',
                imageUrl: 'https://phimimg.com/upload/vod/20240310-1/759bbb161873247310b3ad71ac96d95b.jpg',
                iconSvg: '<svg fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><rect x="2" y="7" width="20" height="15" rx="2" ry="2"></rect><polyline points="17 2 12 7 7 2"></polyline></svg>'
            },
            {
                id: 'phim-moi',
                title: 'Phim Mới',
                actionText: 'XEM NGAY',
                link: '/danh-sach?list=phim-moi-cap-nhat',
                gradient: 'linear-gradient(135deg, #ef4444 0%, #dc2626 55%, #991b1b 100%)',
                imageUrl: 'https://phimimg.com/upload/vod/20250530-1/fdf11774cff47f0ffc9c2dbe2e02d0ca.jpg',
                iconSvg: '<svg fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M17.657 18.657A8 8 0 016.343 7.343S7 9 9 10c0-2 .5-5 2.986-7C14 5 16.09 5.777 17.656 7.343A7.975 7.975 0 0120 13a7.975 7.975 0 01-2.343 5.657z"/></svg>'
            },
            {
                id: 'hanh-dong',
                title: 'Hành Động',
                actionText: 'XEM NGAY',
                link: '/categories?category=hanh-dong',
                gradient: 'linear-gradient(135deg, #f97316 0%, #ea580c 55%, #c2410c 100%)',
                imageUrl: 'https://phimimg.com/upload/vod/20250821-1/1ec414f82adc729512410edd1b083996.jpg',
                iconSvg: '<svg fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z"/></svg>'
            },
            {
                id: 'tinh-cam',
                title: 'Tình Cảm',
                actionText: 'XEM NGAY',
                link: '/categories?category=tinh-cam',
                gradient: 'linear-gradient(135deg, #ec4899 0%, #db2777 55%, #be185d 100%)',
                imageUrl: 'https://phimimg.com/upload/vod/20250901-1/377ca3402a12c55372f0145f49c0e4a5.jpg',
                iconSvg: '<svg fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z"/></svg>'
            },
            {
                id: 'hai-huoc',
                title: 'Hài Hước',
                actionText: 'XEM NGAY',
                link: '/categories?category=hai-huoc',
                gradient: 'linear-gradient(135deg, #eab308 0%, #ca8a04 55%, #854d0e 100%)',
                imageUrl: 'https://phimimg.com/upload/vod/20241118-1/3b9d2f3c9a5cf65d15a23db8d0c870ac.jpg',
                iconSvg: '<svg fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"></circle><path stroke-linecap="round" stroke-linejoin="round" d="M8 14c1.5 2 6.5 2 8 0M9 9h.01M15 9h.01"></path></svg>'
            },
            {
                id: 'hoat-hinh',
                title: 'Hoạt Hình',
                actionText: 'XEM NGAY',
                link: '/danh-sach?list=hoat-hinh',
                gradient: 'linear-gradient(135deg, #10b981 0%, #059669 55%, #065f46 100%)',
                imageUrl: 'https://phimimg.com/upload/vod/20241229-1/01a129f40195c588ebc3d00c225fa33c.jpg',
                iconSvg: '<svg fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M14.828 14.828a4 4 0 01-5.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>'
            }
        ];

        return res.json({ success: true, data: defaultInterests });
    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server: ' + err.message });
    }
});

// ── PUT /api/settings/desktop-interests — Admin cập nhật "Bạn đang quan tâm gì?" ──
router.put('/desktop-interests', requireAdmin, async (req, res) => {
    try {
        const { items } = req.body;
        if (!Array.isArray(items)) {
            return res.status(400).json({ success: false, message: 'Dữ liệu items phải là mảng danh sách thẻ.' });
        }

        await supabaseAdmin.from('system_settings').upsert({
            key: 'desktop_interests',
            value: items,
            category: 'content',
            updated_at: new Date().toISOString()
        }, { onConflict: 'key' });

        invalidateSettingsCache('desktop-interests');
        invalidateSettingsCache('admin:all-settings');
        if (typeof global.invalidateInterestsCache === 'function') {
            global.invalidateInterestsCache();
        }

        return res.json({ success: true, message: 'Đã lưu cấu hình "Bạn đang quan tâm gì?" thành công!', data: items });
    } catch (err) {
        console.error('[Desktop Interests Save Error]', err);
        return res.status(500).json({ success: false, message: 'Lỗi server: ' + err.message });
    }
});

// ── POST /api/settings/upload-interest-image — Nén ảnh PNG/WebP xóa phông siêu nhẹ lên Cloudflare R2 ──
router.post('/upload-interest-image', requireAdmin, async (req, res) => {
    try {
        const { dataUrl, cardId, cardIndex, trimTransparent = true } = req.body || {};
        if (!dataUrl || typeof dataUrl !== 'string') {
            return res.status(400).json({ success: false, message: 'Thiếu dữ liệu ảnh tải lên.' });
        }

        const slotSlug = cardId
            ? `interest-${cardId}`
            : `interest-slot-${Number.isInteger(Number(cardIndex)) && Number(cardIndex) >= 0 ? Number(cardIndex) + 1 : Date.now()}`;

        const result = await uploadAdminInterestImage({
            dataUrl,
            slotKey: slotSlug,
            trimTransparent: trimTransparent !== false,
            maxWidth: 760,
            maxHeight: 440
        });

        if (AdminLog && typeof AdminLog.create === 'function') {
            AdminLog.create({
                admin_id: req.admin.id,
                admin_name: req.admin.profile?.name || 'Admin',
                action: 'upload_interest_image',
                target_type: 'setting',
                target_id: slotSlug,
                after: {
                    url: result.url,
                    provider: result.provider,
                    originalBytes: result.originalBytes,
                    optimizedBytes: result.optimizedBytes,
                    hasTransparency: result.hasTransparency
                },
                note: `Tải ảnh thẻ "Bạn đang quan tâm gì?" (${Math.round(result.originalBytes / 1024)}KB → ${Math.round(result.optimizedBytes / 1024)}KB WebP)`,
                ip: req.ip
            }).catch(() => {});
        }

        return res.json({
            success: true,
            url: result.url,
            provider: result.provider,
            originalBytes: result.originalBytes,
            optimizedBytes: result.optimizedBytes,
            savedPercent: result.savedPercent,
            hasTransparency: result.hasTransparency,
            width: result.width,
            height: result.height,
            message: `Đã nén ảnh thành công (${Math.round(result.originalBytes / 1024)}KB → ${Math.round(result.optimizedBytes / 1024)}KB WebP)!`
        });
    } catch (err) {
        console.error('[Upload Interest Image Error]', err);
        return res.status(400).json({
            success: false,
            message: err.message || 'Lỗi khi nén và tải ảnh lên đám mây.'
        });
    }
});

// ── GET /api/settings/movie-backdrops — Tìm kiếm & Tải tất cả Backdrop & Logo TMDB cho phim (Parallel + 30m SWR RAM Cache) ──
async function fetchJsonWithTimeout(url, timeoutMs = 4500) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) return null;
        return await res.json();
    } catch (_) {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

// ── Helper: So khớp nghiêm ngặt kết quả TMDB theo Tên phim + Năm + Ngôn ngữ (chống lấy nhầm phim khác nhiều vote) ──
function normalizeTmdbTitleExact(str) {
    return String(str || '')
        .toLowerCase()
        .normalize('NFC')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function normalizeTmdbTitleAscii(str) {
    return String(str || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[đĐ]/g, 'd')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function stripSeasonPartSuffix(normStr) {
    return String(normStr || '')
        .replace(/\b(phan|mua|tap|season|part|ss|vol|volume)\s*\d+\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function hasVietnameseDiacritics(str) {
    return /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(String(str || ''));
}

function computeTmdbTitleScore(candTitles, targetEntries) {
    let best = 0;
    for (const rawCand of candTitles) {
        if (!rawCand) continue;
        const cExact = normalizeTmdbTitleExact(rawCand);
        const cAscii = normalizeTmdbTitleAscii(rawCand);
        const cCompact = cAscii.replace(/\s+/g, '');
        const cBase = stripSeasonPartSuffix(cAscii);
        const cTokens = cAscii ? cAscii.split(' ').filter(Boolean) : [];
        if (!cExact && !cAscii) continue;

        for (const t of targetEntries) {
            if (t.exact && cExact && cExact === t.exact) {
                best = Math.max(best, 1000);
                continue;
            }
            if (t.ascii && cAscii && cAscii === t.ascii) {
                best = Math.max(best, 880);
                continue;
            }
            if (t.compact && cCompact && cCompact === t.compact && cCompact.length >= 3) {
                best = Math.max(best, 820);
                continue;
            }
            if (t.base && cBase && cBase === t.base && cBase.length >= 4) {
                best = Math.max(best, 680);
                continue;
            }
            // Khớp tiền tố theo ranh giới từ (VD: "lat mat 7" khớp "lat mat 7 mot dieu uoc")
            if (t.ascii && cAscii) {
                const shorter = t.ascii.length <= cAscii.length ? t.ascii : cAscii;
                const longer = t.ascii.length <= cAscii.length ? cAscii : t.ascii;
                const shorterWords = shorter.split(' ').filter(Boolean);
                if (
                    (shorterWords.length >= 2 || shorter.length >= 6) &&
                    longer.startsWith(shorter + ' ')
                ) {
                    best = Math.max(best, 520);
                    continue;
                }
            }
            // Khớp tập từ chặt chẽ (yêu cầu >= 2 từ và Jaccard >= 0.65 để không dính nhầm từ chung như "me", "my", "love")
            if (t.tokens.length >= 2 && cTokens.length >= 2) {
                const cSet = new Set(cTokens);
                const tSet = new Set(t.tokens);
                let inter = 0;
                for (const tok of tSet) {
                    if (cSet.has(tok)) inter++;
                }
                const union = new Set([...tSet, ...cSet]).size;
                const jaccard = union > 0 ? inter / union : 0;
                const allTargetPresent = inter === tSet.size;
                const allCandPresent = inter === cSet.size;
                if ((allTargetPresent || allCandPresent) && jaccard >= 0.65) {
                    best = Math.max(best, 380);
                } else if (jaccard >= 0.75) {
                    best = Math.max(best, 350);
                }
            }
        }
    }
    return best;
}

function pickBestTmdbMatch(candidates, rawTargetStrings, targetYear) {
    const cleanTargets = Array.from(new Set((rawTargetStrings || []).map(s => String(s || '').trim()).filter(Boolean)));
    if (!cleanTargets.length || !Array.isArray(candidates) || !candidates.length) return null;

    const targetEntries = cleanTargets.map(str => {
        const exact = normalizeTmdbTitleExact(str);
        const ascii = normalizeTmdbTitleAscii(str);
        return {
            raw: str,
            exact,
            ascii,
            compact: ascii.replace(/\s+/g, ''),
            base: stripSeasonPartSuffix(ascii),
            tokens: ascii ? ascii.split(' ').filter(Boolean) : []
        };
    }).filter(t => t.exact || t.ascii);

    const expectsVietnamese = cleanTargets.some(hasVietnameseDiacritics);
    const parsedYear = parseInt(targetYear, 10);
    const validTargetYear = (!isNaN(parsedYear) && parsedYear >= 1900 && parsedYear <= 2100) ? parsedYear : null;

    let bestCandidate = null;
    let bestScore = -Infinity;

    for (const cand of candidates) {
        if (!cand || (cand.media_type !== 'movie' && cand.media_type !== 'tv')) continue;
        const candTitles = Array.isArray(cand._allTitles) && cand._allTitles.length
            ? cand._allTitles
            : [cand.title, cand.name, cand.original_title, cand.original_name].filter(Boolean);

        const titleScore = computeTmdbTitleScore(candTitles, targetEntries);
        // Cổng bắt buộc: không khớp tên phim -> loại thẳng (không bao giờ chọn phim lạ chỉ vì vote_count cao)
        if (titleScore < 350) continue;

        let score = titleScore;

        // Điểm khớp năm phát hành
        const dateStr = cand.release_date || cand.first_air_date || '';
        const candYear = parseInt(String(dateStr).slice(0, 4), 10);
        if (validTargetYear && !isNaN(candYear)) {
            const diff = Math.abs(candYear - validTargetYear);
            if (diff === 0) score += 250;
            else if (diff === 1) score += 150;
            else if (diff === 2) score += 60;
            else if (diff >= 5) score -= 450;
            else score -= 120;
        }

        // Ưu tiên phim Việt Nam nếu tên đầu vào có dấu tiếng Việt
        if (expectsVietnamese && cand.original_language === 'vi') {
            score += 180;
        }

        // Tie-breaker nhẹ theo vote_count (logarithmic, tối đa 120) + có backdrop
        score += Math.min(120, Math.log10(Math.max(0, Number(cand.vote_count) || 0) + 1) * 35);
        if (cand.backdrop_path) score += 25;

        if (score > bestScore) {
            bestScore = score;
            bestCandidate = cand;
        }
    }

    // Chặn trường hợp khớp yếu lại lệch năm quá xa (bestScore tụt dưới ngưỡng an toàn)
    if (!bestCandidate || bestScore < 350) return null;
    return bestCandidate;
}

router.get('/movie-backdrops', async (req, res) => {
    try {
        const { query = '', name = '', origin_name = '', tmdbId, mediaType, slug = '', year = '' } = req.query;
        const cleanSlugKey = String(slug || '').trim().toLowerCase();
        const cleanTmdbIdKey = tmdbId ? String(tmdbId).trim() : '';
        const cleanYearKey = year ? String(year).trim() : '';
        const fallbackKey = (!cleanSlugKey && !cleanTmdbIdKey)
            ? String(origin_name || name || query || '').trim().toLowerCase()
            : '';
        const cacheKey = `movie-backdrops-v2:${cleanSlugKey || fallbackKey}|${cleanTmdbIdKey}|${cleanYearKey}`;

        const loadMovieBackdrops = async () => {
            const TMDB_KEY = process.env.TMDB_API_KEY || '5fb3c8d9ad2ca4cd2029836befcc3ab5';

            let targetId = tmdbId ? parseInt(tmdbId, 10) : null;
            let targetType = mediaType || null;
            let movieDetail = null;

            // 1. Nếu có slug, truy vấn SONG SONG PhimAPI + OPhim + MoMo Cinema (đã cache RAM) thay vì nối tiếp
            if (slug) {
                const movieRoutes = (() => {
                    try { return require('./movie.routes'); } catch (_) { return null; }
                })();

                const [pRes, oRes, momoRes] = await Promise.allSettled([
                    (movieRoutes && typeof movieRoutes.fetchPhimApiCached === 'function')
                        ? movieRoutes.fetchPhimApiCached(`/phim/${encodeURIComponent(slug)}`)
                        : fetchJsonWithTimeout(`https://phimapi.com/phim/${encodeURIComponent(slug)}`, 3500),
                    upstreamBreaker.isOpen('ophim')
                        ? Promise.resolve(null)
                        : (async () => {
                            const controller = new AbortController();
                            const timer = setTimeout(() => controller.abort(), 3500);
                            try {
                                const res = await fetch(`https://ophim1.com/phim/${encodeURIComponent(slug)}`, { signal: controller.signal });
                                if (!res.ok) {
                                    if (upstreamBreaker.shouldTripStatus(res.status)) {
                                        upstreamBreaker.trip('ophim', `HTTP ${res.status}`);
                                    }
                                    return null;
                                }
                                upstreamBreaker.recordSuccess('ophim');
                                return await res.json();
                            } catch (err) {
                                upstreamBreaker.trip('ophim', err?.name || err?.message || 'network_error');
                                return null;
                            } finally {
                                clearTimeout(timer);
                            }
                        })(),
                    (movieRoutes && typeof movieRoutes.fetchFromMoMoCinema === 'function')
                        ? movieRoutes.fetchFromMoMoCinema()
                        : Promise.resolve(null)
                ]);

                const pData = pRes.status === 'fulfilled' ? pRes.value : null;
                if (pData && pData.status === true && pData.movie) {
                    movieDetail = pData.movie;
                    if (!targetId && movieDetail.tmdb && movieDetail.tmdb.id) {
                        targetId = parseInt(movieDetail.tmdb.id, 10);
                        targetType = movieDetail.tmdb.type || (movieDetail.type === 'series' || movieDetail.type === 'hoathinh' || movieDetail.type === 'tvshows' ? 'tv' : 'movie');
                    }
                }

                if (!targetId && !movieDetail) {
                    const ophimData = oRes.status === 'fulfilled' ? oRes.value : null;
                    if (ophimData && ophimData.status === 'success' && ophimData.data?.item) {
                        movieDetail = ophimData.data.item;
                        if (movieDetail.tmdb && movieDetail.tmdb.id) {
                            targetId = parseInt(movieDetail.tmdb.id, 10);
                            targetType = movieDetail.tmdb.type || (movieDetail.type === 'series' ? 'tv' : 'movie');
                        }
                    }
                }

                if (!targetId && !movieDetail) {
                    const momoItems = momoRes.status === 'fulfilled' ? momoRes.value : null;
                    if (Array.isArray(momoItems)) {
                        const cleanTargetSlug = (slug || '').trim().toLowerCase();
                        const cleanTargetName = (name || query || '').trim().toLowerCase();
                        const mFound = momoItems.find(m =>
                            (cleanTargetSlug && m.slug === cleanTargetSlug) ||
                            (cleanTargetName && m.name && m.name.toLowerCase().includes(cleanTargetName)) ||
                            (cleanTargetName && m.slug && cleanTargetName.includes(m.slug))
                        );
                        if (mFound) {
                            movieDetail = {
                                name: mFound.name,
                                origin_name: mFound.origin_name || mFound.name,
                                slug: mFound.slug,
                                year: mFound.year || year || '',
                                poster_url: mFound.poster || mFound.fallback_poster,
                                thumb_url: mFound.fallback_poster || mFound.poster
                            };
                        }
                    }
                }
            }

            // 2. Song song hóa TMDB Multi Search (cả vi-VN lẫn en-US) + chấm điểm khớp tên/năm nghiêm ngặt
            if (!targetId) {
                const slugPhrase = slug ? String(slug).replace(/-/g, ' ').trim() : '';
                const rawTerms = [
                    origin_name,
                    name,
                    movieDetail?.origin_name,
                    movieDetail?.name,
                    query,
                    slugPhrase
                ].filter(Boolean);
                const searchTerms = Array.from(new Set(rawTerms.map(t => String(t).trim()).filter(Boolean)));
                const targetYear = year || movieDetail?.year || '';

                if (searchTerms.length > 0) {
                    // Tìm tối đa 3 từ khóa ưu tiên với cả vi-VN và en-US để giữ đủ cả tựa Việt lẫn tựa Anh
                    const queryPairs = [];
                    const primaryTerms = searchTerms.slice(0, 3);
                    for (const term of primaryTerms) {
                        queryPairs.push({ term, lang: 'vi-VN' });
                        queryPairs.push({ term, lang: 'en-US' });
                    }

                    const searchResults = await Promise.allSettled(
                        queryPairs.map(({ term, lang }) =>
                            fetchJsonWithTimeout(
                                `https://api.tmdb.org/3/search/multi?api_key=${TMDB_KEY}&query=${encodeURIComponent(term)}&language=${lang}&include_adult=false`,
                                4000
                            )
                        )
                    );

                    // Gộp kết quả theo media_type:id và hợp nhất tất cả tên (vi + en + original)
                    const candidateMap = new Map();
                    for (const resItem of searchResults) {
                        const multiData = resItem.status === 'fulfilled' ? resItem.value : null;
                        if (!multiData || !Array.isArray(multiData.results)) continue;
                        for (const r of multiData.results) {
                            if (!r || (r.media_type !== 'movie' && r.media_type !== 'tv')) continue;
                            const key = `${r.media_type}:${r.id}`;
                            const titlesHere = [r.title, r.name, r.original_title, r.original_name].filter(Boolean);
                            if (!candidateMap.has(key)) {
                                candidateMap.set(key, {
                                    ...r,
                                    _allTitles: Array.from(new Set(titlesHere))
                                });
                            } else {
                                const prev = candidateMap.get(key);
                                prev._allTitles = Array.from(new Set([...prev._allTitles, ...titlesHere]));
                                if (!prev.backdrop_path && r.backdrop_path) prev.backdrop_path = r.backdrop_path;
                                if (!prev.release_date && r.release_date) prev.release_date = r.release_date;
                                if (!prev.first_air_date && r.first_air_date) prev.first_air_date = r.first_air_date;
                            }
                        }
                    }

                    const bestMatch = pickBestTmdbMatch(Array.from(candidateMap.values()), searchTerms, targetYear);
                    if (bestMatch) {
                        targetId = bestMatch.id;
                        targetType = bestMatch.media_type;
                    }
                }
            }

            if (!targetType) {
                targetType = 'movie';
            }

            const backdrops = [];
            const posters = [];
            const logos = [];

            // 3. Fetch images từ TMDB nếu có targetId
            if (targetId) {
                try {
                    let imgData = await fetchJsonWithTimeout(`https://api.tmdb.org/3/${targetType}/${targetId}/images?api_key=${TMDB_KEY}&include_image_language=vi,en,zh,ja,ko,null`, 4500);

                    if (!imgData || ((!imgData.backdrops || !imgData.backdrops.length) && (!imgData.logos || !imgData.logos.length))) {
                        const altType = targetType === 'tv' ? 'movie' : 'tv';
                        const altData = await fetchJsonWithTimeout(`https://api.tmdb.org/3/${altType}/${targetId}/images?api_key=${TMDB_KEY}&include_image_language=vi,en,zh,ja,ko,null`, 4500);
                        if (altData && ((altData.backdrops && altData.backdrops.length) || (altData.logos && altData.logos.length))) {
                            targetType = altType;
                            imgData = altData;
                        }
                    }

                    if (imgData && Array.isArray(imgData.posters)) {
                        imgData.posters.slice(0, 24).forEach(p => {
                            posters.push({
                                url: `https://image.tmdb.org/t/p/original${p.file_path}`,
                                previewUrl: `https://image.tmdb.org/t/p/w500${p.file_path}`,
                                width: p.width,
                                height: p.height,
                                aspectRatio: p.aspect_ratio,
                                voteAverage: p.vote_average
                            });
                        });
                    }

                    if (imgData && Array.isArray(imgData.backdrops)) {
                        imgData.backdrops
                            .filter(b => (!b.aspect_ratio || b.aspect_ratio >= 1.2) && (!b.width || !b.height || b.width > b.height))
                            .slice(0, 24)
                            .forEach(b => {
                                backdrops.push({
                                    url: `https://image.tmdb.org/t/p/original${b.file_path}`,
                                    previewUrl: `https://image.tmdb.org/t/p/w780${b.file_path}`,
                                    width: b.width,
                                    height: b.height,
                                    aspectRatio: b.aspect_ratio,
                                    voteAverage: b.vote_average
                                });
                            });
                    }

                    if (imgData && Array.isArray(imgData.logos)) {
                        imgData.logos.slice(0, 20).forEach(l => {
                            logos.push({
                                url: `https://image.tmdb.org/t/p/w500${l.file_path}`,
                                previewUrl: `https://image.tmdb.org/t/p/w300${l.file_path}`,
                                lang: l.iso_639_1 || 'en',
                                aspectRatio: l.aspect_ratio
                            });
                        });
                    }
                } catch (e) {
                    console.warn('[TMDB Image Fetch Warning]', e);
                }
            }

            // 4. Bổ sung ảnh từ movieDetail nếu có
            if (movieDetail) {
                if (movieDetail.poster_url) {
                    const fullPoster = movieDetail.poster_url.startsWith('http') ? movieDetail.poster_url : `https://phimimg.com/${movieDetail.poster_url.replace(/^\//, '')}`;
                    if (!posters.some(p => p.url === fullPoster)) {
                        posters.unshift({
                            url: fullPoster,
                            previewUrl: fullPoster,
                            width: 800,
                            height: 1200,
                            isPrimary: true
                        });
                    }
                }
                if (movieDetail.thumb_url) {
                    const fullThumb = movieDetail.thumb_url.startsWith('http') ? movieDetail.thumb_url : `https://phimimg.com/${movieDetail.thumb_url.replace(/^\//, '')}`;
                    if (!backdrops.some(b => b.url === fullThumb)) {
                        backdrops.unshift({
                            url: fullThumb,
                            previewUrl: fullThumb,
                            width: 1920,
                            height: 1080,
                            isPrimary: true
                        });
                    }
                }
            }

            // 5. Bổ sung Logo Tiếng Việt (Async fs.promises.access, không block event loop)
            try {
                const localLogosDir = path.join(__dirname, '..', 'public', 'images', 'logos');
                const cleanSlug = (slug || '').trim().toLowerCase();
                const cleanName = (name || '').trim().toLowerCase();

                if (cleanSlug) {
                    const possibleFiles = [
                        `${cleanSlug}.png`,
                        `${cleanSlug}.webp`,
                        `${cleanSlug}-logo.png`,
                        `${cleanSlug}-logo.webp`
                    ];
                    const checks = await Promise.all(
                        possibleFiles.map(file =>
                            fs.promises.access(path.join(localLogosDir, file))
                                .then(() => file)
                                .catch(() => null)
                        )
                    );
                    const matchedFile = checks.find(Boolean);
                    if (matchedFile) {
                        const localUrl = `/images/logos/${matchedFile}`;
                        if (!logos.some(l => l.url === localUrl)) {
                            logos.unshift({
                                url: localUrl,
                                previewUrl: localUrl,
                                lang: 'vi',
                                isVietnamese: true,
                                name: 'Logo Tiếng Việt'
                            });
                        }
                    }
                }

                // Đặc biệt bổ sung cho phim Thập Vạn Cuồng Hoa Nhập Mộng Lai
                if (cleanSlug.includes('thap-van-cuong-hoa') || cleanName.includes('thập vạn cuồng hoa') || (origin_name && origin_name.toLowerCase().includes('blossom in darkness'))) {
                    const tvLogoUrl = '/images/logos/thap-van-cuong-hoa-nhap-mong-lai.png';
                    if (!logos.some(l => l.url === tvLogoUrl || l.url === '/images/logos/thap-van-cuong-hoa-nhap-mong-lai.webp')) {
                        logos.unshift({
                            url: tvLogoUrl,
                            previewUrl: '/images/logos/thap-van-cuong-hoa-nhap-mong-lai.webp',
                            lang: 'vi',
                            isVietnamese: true,
                            name: 'Logo Tiếng Việt (Thập Vạn Cuồng Hoa Nhập Mộng Lai)'
                        });
                    }
                }

                logos.sort((a, b) => {
                    if (a.isVietnamese || a.lang === 'vi') return -1;
                    if (b.isVietnamese || b.lang === 'vi') return 1;
                    return 0;
                });
            } catch (eLogo) {
                console.warn('[Logo VN Enrichment Warning]', eLogo.message);
            }

            return {
                success: true,
                tmdbId: targetId,
                mediaType: targetType,
                posters,
                backdrops,
                logos
            };
        };

        const result = await getCachedSettingEntry(cacheKey, MOVIE_BACKDROPS_SWR_TTL, loadMovieBackdrops, 12000);
        res.setHeader('X-Settings-Cache', result.state);
        if (result.value) {
            return res.json(result.value);
        }
        return res.json({ success: true, tmdbId: null, mediaType: 'movie', posters: [], backdrops: [], logos: [] });
    } catch (err) {
        return res.status(500).json({ success: false, message: err.message, posters: [], backdrops: [], logos: [] });
    }
});

// ── PUT /api/settings/mobile-3d-showcase — Admin cập nhật danh sách Showcase 3D ──
router.put('/mobile-3d-showcase', requireAdmin, async (req, res) => {
    try {
        const { items } = req.body;
        if (!Array.isArray(items)) {
            return res.status(400).json({ success: false, message: 'Dữ liệu items phải là mảng danh sách phim.' });
        }

        const existingDesktop = await loadExistingDesktopHeroShowcase();
        const desktopBySlug = new Map();
        for (const d of existingDesktop) {
            const dSlug = String(d?.slug || d?.movieSlug || '').trim().toLowerCase();
            if (dSlug && !desktopBySlug.has(dSlug)) {
                desktopBySlug.set(dSlug, d);
            }
        }

        const normalizedItems = items
            .filter(it => it && typeof it === 'object')
            .map(it => {
                const slug = String(it.slug || '').trim();
                const posterUrl = String(it.poster_url || it.thumb_url || '').trim();
                const dMatch = slug ? desktopBySlug.get(slug.toLowerCase()) : null;
                const dPoster = dMatch
                    ? String(dMatch.poster_url || dMatch.posterUrl || dMatch.thumb_url || dMatch.thumbUrl || dMatch.imageUrl || '').trim()
                    : '';
                const dImg = dMatch ? String(dMatch.imageUrl || '').trim() : '';
                const isExplicitCustom = it.customPoster === true || it.mobile_custom_poster === true;
                const isExplicitReset = it.customPoster === false && it.mobile_custom_poster === false;
                const differsFromDesktop = Boolean(dMatch && posterUrl && posterUrl !== dPoster && posterUrl !== dImg);
                const customPoster = isExplicitReset ? false : Boolean(isExplicitCustom || differsFromDesktop);

                return {
                    ...it,
                    slug,
                    poster_url: posterUrl,
                    thumb_url: String(it.thumb_url || posterUrl).trim(),
                    customPoster,
                    mobile_custom_poster: customPoster,
                    syncedDesktopPoster: String(it.syncedDesktopPoster || dPoster || '').trim()
                };
            });

        const nowIso = new Date().toISOString();
        const { error: upsertErr } = await supabaseAdmin.from('system_settings').upsert({
            key: 'mobile_3d_showcase',
            value: normalizedItems,
            category: 'content',
            updated_at: nowIso
        }, { onConflict: 'key' });
        if (upsertErr) {
            throw upsertErr;
        }

        invalidateSettingsCache('mobile-3d-showcase');
        invalidateSettingsCache('admin:all-settings');
        if (typeof global.invalidateMobile3DShowcaseCache === 'function') {
            global.invalidateMobile3DShowcaseCache();
        }
        if (typeof global.invalidateHomepageCache === 'function') {
            global.invalidateHomepageCache();
        }

        try {
            if (AdminLog && req.admin) {
                AdminLog.create({
                    admin_id: req.admin.id,
                    admin_name: req.admin.profile?.name || req.admin.email || 'Admin',
                    action: 'update_mobile_3d_showcase',
                    target_type: 'showcase',
                    after: normalizedItems,
                    ip: req.ip
                }).catch(e => console.warn('[AdminLog warning]', e.message));
            }
        } catch(logErr) {}

        setNoStoreHeaders(res);
        return res.json({
            success: true,
            message: 'Đã lưu cấu hình Showcase 3D Mobile thành công!',
            data: normalizedItems
        });
    } catch (err) {
        console.error('[Mobile 3D Showcase Save Error]', err);
        return res.status(500).json({ success: false, message: 'Lỗi server: ' + err.message });
    }
});

// ── GET /api/settings — Admin, toàn bộ settings (30s SWR RAM Cache) ──────────
router.get('/', requireAdmin, async (req, res) => {
    try {
        const result = await getCachedSettingEntry('admin:all-settings', ADMIN_SETTINGS_SWR_TTL, async () => {
            const { data: rows, error } = await supabaseAdmin
                .from('system_settings')
                .select('*')
                .order('category');
            if (error) return null;
            return rows || [];
        });
        res.setHeader('X-Settings-Cache', result.state);
        return res.json({ success: true, data: result.value || [] });
    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── PUT /api/settings — Admin, cập nhật setting (Single Bulk Upsert) ─────────
router.put('/', requireAdmin, async (req, res) => {
    try {
        const { updates } = req.body; // [{ key, value, category }]
        if (!Array.isArray(updates) || updates.length === 0) {
            return res.status(400).json({ success: false, message: 'Dữ liệu cập nhật không hợp lệ.' });
        }

        const nowIso = new Date().toISOString();
        // Deduplicate by key (last value wins) để tránh lỗi Postgres SQLSTATE 21000 khi bulk upsert
        const dedupedByKey = new Map();
        for (const u of updates) {
            if (!u || !u.key) continue;
            const cleanKey = String(u.key).trim();
            if (!cleanKey) continue;
            dedupedByKey.set(cleanKey, {
                key: cleanKey,
                value: u.value,
                category: u.category || 'general',
                updated_at: nowIso
            });
        }
        const rows = Array.from(dedupedByKey.values());

        if (rows.length === 0) {
            return res.status(400).json({ success: false, message: 'Dữ liệu cập nhật không hợp lệ.' });
        }

        const { error: upsertErr } = await supabaseAdmin
            .from('system_settings')
            .upsert(rows, { onConflict: 'key' });
        if (upsertErr) throw upsertErr;

        invalidateSettingsCache();
        if (typeof global.invalidateHomepageCache === 'function') global.invalidateHomepageCache();

        if (AdminLog && typeof AdminLog.create === 'function') {
            AdminLog.create({
                admin_id: req.admin.id, admin_name: req.admin.profile?.name || 'Admin',
                action: 'update_settings', target_type: 'setting',
                after: updates, ip: req.ip
            }).catch(() => {});
        }

        return res.json({ success: true, message: 'Đã cập nhật cài đặt hệ thống.' });
    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ══════════════════════════════════════════════════════════════
// BANNER ROUTES
// ══════════════════════════════════════════════════════════════

// ── GET /api/banners — Public (SWR RAM + Edge Cache) ──────────────────────────
router.get('/banners', async (req, res) => {
    try {
        const { type } = req.query;
        const cacheKey = `banners:${type || 'all'}`;
        const result = await getCachedSettingEntry(cacheKey, 3 * 60 * 1000, async () => {
            let query = supabaseAdmin.from('banners').select('*').eq('is_active', true).order('position');
            if (type) query = query.eq('type', type);
            const { data: banners, error } = await query;
            if (error) return null;
            return banners || [];
        });
        res.setHeader('X-Settings-Cache', result.state);
        if (result.state !== 'FALLBACK') {
            res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=180, stale-while-revalidate=600');
        }
        return res.json({ success: true, data: result.value || [] });
    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── GET /api/banners/all — Admin (30s SWR RAM Cache) ─────────────────────────
router.get('/banners/all', requireAdmin, async (req, res) => {
    try {
        const result = await getCachedSettingEntry('banners:admin-all', ADMIN_SETTINGS_SWR_TTL, async () => {
            const { data: banners, error } = await supabaseAdmin
                .from('banners').select('*').order('type').order('position');
            if (error) return null;
            return banners || [];
        });
        res.setHeader('X-Settings-Cache', result.state);
        return res.json({ success: true, data: result.value || [] });
    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── POST /api/banners — Admin, tạo banner ────────────────────────────────────
router.post('/banners', requireAdmin, async (req, res) => {
    try {
        const { type, title, image_url, link_url = '', is_active = true, position = 0, target = 'all' } = req.body;

        const { data: banner, error } = await supabaseAdmin
            .from('banners').insert({ type, title, image_url, link_url, is_active, position, target })
            .select().single();

        if (error) throw error;
        invalidateSettingsCache('banners:');
        return res.status(201).json({ success: true, data: banner });
    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── PUT /api/banners/:id — Admin, cập nhật banner ────────────────────────────
router.put('/banners/:id', requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const { title, image_url, link_url, is_active, position, target } = req.body;
        const updates = {};
        if (title !== undefined)     updates.title = title;
        if (image_url !== undefined) updates.image_url = image_url;
        if (link_url !== undefined)  updates.link_url = link_url;
        if (is_active !== undefined) updates.is_active = is_active;
        if (position !== undefined)  updates.position = position;
        if (target !== undefined)    updates.target = target;

        const { data: banner, error } = await supabaseAdmin
            .from('banners').update(updates).eq('id', id).select().single();
        if (error) throw error;
        invalidateSettingsCache('banners:');
        return res.json({ success: true, data: banner });
    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── DELETE /api/banners/:id — Admin ──────────────────────────────────────────
router.delete('/banners/:id', requireAdmin, async (req, res) => {
    try {
        await supabaseAdmin.from('banners').delete().eq('id', req.params.id);
        invalidateSettingsCache('banners:');
        return res.json({ success: true, message: 'Đã xóa banner.' });
    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

global.prewarmPublicSettingsCache = function () {
    getCachedSettingEntry('public', SETTINGS_SWR_TTL, fetchPublicSettingsData).catch(() => {});
};

router.mapDesktopHeroToMobileShowcase = mapDesktopHeroToMobileShowcase;

module.exports = router;
