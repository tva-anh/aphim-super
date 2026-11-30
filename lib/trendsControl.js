/**
 * lib/trendsControl.js
 * Quản lý danh sách từ khóa xu hướng Google Trends 24h chuẩn xác & cố định vĩnh viễn
 * 
 * Kiến trúc bảo vệ đa tầng (Multi-tier Enterprise Resilience):
 * 1. Cloud Database: Đồng bộ vĩnh viễn với MongoDB Atlas (không bao giờ mất khi git pull / deploy VPS / restart)
 * 2. Primary File: data/google_trends.json
 * 3. Shadow Backup: data/google_trends.backup.json
 * 4. RAM Cache: In-memory cache cho tốc độ phản hồi 0ms trên trang chủ và admin
 * 5. Auto-Preserve: Giữ nguyên 100% phim đã gán (movie_slug, poster, v.v.) khi cập nhật từ Google Trends
 */
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { KNOWN_SLUG_ALIASES } = require('./bilingual-aliases');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DATA_FILE = path.join(DATA_DIR, 'google_trends.json');
const DATA_BACKUP_FILE = path.join(DATA_DIR, 'google_trends.backup.json');

// Danh sách phim cấu hình chuẩn mặc định (đầy đủ metadata & slug thực tế)
const KNOWN_ORIGIN_NAMES = {
    "viec-ma-luong-quai": "Dead-End Job",
    "trai-buon-nguoi": "Mutiny",
    "ga-kim-thoa-ga-tram-vang": "Where the Mask Ends",
    "100-ngay-lua-doi": "100 Days of Deception",
    "tien-nghich": "Renegade Immortal",
    "project-y-gai-ngoan-doi-doi": "Project Y",
    "ngu-dinh-dao": "Royal Betrothal",
    "vision-truy-tim-ban-nga": "Vision Quest",
    "vision-hanh-trinh-tim-lai-ky-uc": "Vision Quest",
    "vung-dat-quy-du-2026": "Resident Evil (2026)",
    "quy-quyet-ranh-gioi-vo-dinh": "Insidious: Out of the Further",
    "carrie-2026": "Carrie (2026)",
    "nap-day-trai-tim": "Take Charge Of My Heart",
    "giua-nhung-buoc-chan": "Between Steps",
    "buoc-vao-tim-em": "Step by Step Love",
    "tai-phiet-va-canh-sat-phan-2": "Flex X Cop 2",
    "tinh-yeu-trong-vo-boc": "Love in Disguise",
    "sep-chinh-la-than-tuong": "My Bias, My Boss",
    "bac-si-x": "Doctor X: Mafia in White",
    "chuyen-gia-dinh": "Family Matters",
    "quy-tac-nua-dem": "The Rules",
    "chao-me-tam-biet": "Hi Bye, Mama!",
    "hoang-hau-tai-hon": "The Remarried Empress",
    "gap-anh-trang": "When I Meet the Moon",
    "dau-xuan-tuoi-sang": "The Early Spring",
    "lan-huong-nhu-co": "Against The Current",
    "thuong-cong-chua": "Tigers Sniff the Rose",
    "hom-nay-troi-do-mua-bong-may": "Sunshine Through the Rain"
};

const NOISY_SHORT_TREND_TOKENS = new Set([
    'viec', 'trai', 'bac si', 'phim', 'xem', 'xem phim', 'tinh yeu trong vo',
    'hay', 'moi', 'online', 'chieu rap', 've', 'thay doi', 'ai'
]);

const KNOWN_VIETNAMESE_TYPOS = [
    [/Quy Tắc Nữa Đêm/gi, 'Quy Tắc Nửa Đêm'],
    [/quy tắc nữa đêm/gi, 'quy tắc nửa đêm'],
    [/Nữa Đêm/g, 'Nửa Đêm'],
    [/nữa đêm/g, 'nửa đêm']
];

const INITIAL_TRENDS = [
    {
        query: 'xem phim việc ma lương quái',
        title: 'việc ma lương quái',
        traffic: '+Đột Biến%',
        movie_slug: 'viec-ma-luong-quai',
        movie_name: 'Việc Ma, Lương Quái',
        origin_name: 'Dead-End Job',
        poster_url: 'https://phimimg.com/uploads/movies/20261031/viec-ma-luong-quai-poster.webp',
        thumb_url: 'https://phimimg.com/uploads/movies/20261031/viec-ma-luong-quai-thumb.webp',
        year: '2026',
        quality: 'FHD',
        lang: 'Vietsub',
        is_custom: false,
        is_momo: false
    },
    {
        query: 'xem phim trại buôn người',
        title: 'trại buôn người',
        traffic: '+Đột Biến%',
        movie_slug: 'trai-buon-nguoi',
        movie_name: 'Trại Buôn Người',
        origin_name: 'Mutiny',
        poster_url: 'https://cinema.momocdn.net/img/867383626301392-tbnpo.jpg',
        thumb_url: 'https://cinema.momocdn.net/img/74805855983673840-tbn1.jpg',
        year: '2026',
        quality: 'Bản Đẹp Rạp (Full HD)',
        lang: 'Thuyết Minh / Vietsub',
        is_custom: true,
        is_momo: true
    },
    {
        query: 'gả kim thoa',
        title: 'gả kim thoa',
        traffic: '+950%',
        movie_slug: 'ga-kim-thoa-ga-tram-vang',
        movie_name: 'Gả Kim Thoa / Gả trâm vàng',
        poster_url: 'https://phimimg.com/uploads/movies/20261016/ga-kim-thoa-ga-tram-vang-poster.webp',
        thumb_url: 'https://phimimg.com/uploads/movies/20261016/ga-kim-thoa-ga-tram-vang-thumb.webp',
        year: '2026',
        quality: 'FHD',
        lang: 'Vietsub + Thuyết Minh',
        is_custom: false,
        is_momo: false
    },
    {
        query: 'xem phim 100 ngày lừa dối',
        title: 'ngày lừa dối',
        traffic: '+300%',
        movie_slug: '100-ngay-lua-doi',
        movie_name: '100 Ngày Lừa Dối',
        poster_url: 'https://phimimg.com/uploads/movies/20261011/100-ngay-lua-doi-poster.webp',
        thumb_url: 'https://phimimg.com/uploads/movies/20261011/100-ngay-lua-doi-thumb.webp',
        year: '2026',
        quality: 'FHD',
        lang: 'Vietsub',
        is_custom: false,
        is_momo: false
    },
    {
        query: 'xem phim tiên nghịch',
        title: 'tiên nghịch',
        traffic: '+150%',
        movie_slug: 'tien-nghich',
        movie_name: 'Tiên Nghịch',
        poster_url: 'https://phimimg.com/uploads/movies/20260720/tien-nghich-poster.webp',
        thumb_url: 'https://phimimg.com/uploads/movies/20260720/tien-nghich-thumb.webp',
        year: '2023',
        quality: 'FHD',
        lang: 'Vietsub + Thuyết Minh',
        is_custom: false,
        is_momo: false
    },
    {
        query: 'gái ngoan đổi đời xem phim',
        title: 'gái ngoan đổi đời',
        traffic: '+70%',
        movie_slug: 'project-y-gai-ngoan-doi-doi',
        movie_name: 'Project Y: Gái Ngoan Đổi Đời',
        poster_url: 'https://phimimg.com/upload/vod/20260318-1/8545339897a3469172ad61ba0a43ee75.jpg',
        thumb_url: 'https://phimimg.com/upload/vod/20260318-1/ed2843ccbd0785dc0d55d9b85c27c636.jpg',
        year: '2026',
        quality: 'FHD',
        lang: 'Vietsub + Thuyết Minh + Lồng Tiếng',
        is_custom: false,
        is_momo: false
    },
    {
        query: 'nhà gia tiên xem phim',
        title: 'nhà gia tiên',
        traffic: '+60%',
        movie_slug: 'nha-gia-tien',
        movie_name: 'Nhà Gia Tiên',
        poster_url: 'https://phimimg.com/upload/vod/20250710-1/5af1cd558e89eb88b67d72181906edac.jpg',
        thumb_url: 'https://phimimg.com/upload/vod/20250710-1/3024e503f4c8cecdb0578c20c77e4cdf.jpg',
        year: '2025',
        quality: 'FHD',
        lang: 'Vietsub',
        is_custom: false,
        is_momo: false
    },
    {
        query: 'xem phim phá đám sinh nhật mẹ',
        title: 'phá đám sinh nhật mẹ',
        traffic: '+550%',
        movie_slug: 'pha-dam-sinh-nhat-me',
        movie_name: 'Phá Đám: Sinh Nhật Mẹ',
        poster_url: 'https://phimimg.com/upload/vod/20260517-1/cf6c033ac490be0f8414ce3abadf4246.jpg',
        thumb_url: 'https://phimimg.com/upload/vod/20260517-1/ad67ffa5d2d07e1566bb07f27bdeb123.jpg',
        year: '2025',
        quality: 'FHD',
        lang: 'Vietsub',
        is_custom: false,
        is_momo: false
    },
    {
        query: 'xem phim khó dỗ dành',
        title: 'khó dỗ dành',
        traffic: '+20%',
        movie_slug: 'kho-do-danh',
        movie_name: 'Khó Dỗ Dành',
        poster_url: 'https://phimimg.com/upload/vod/20250218-1/7812aa97a4c6bfdd29e1bc33386b72e1.jpg',
        thumb_url: 'https://phimimg.com/upload/vod/20250218-1/397055acaa0da79ba975b51df4dbf50f.jpg',
        year: '2025',
        quality: 'FHD',
        lang: 'Vietsub + Thuyết Minh',
        is_custom: false,
        is_momo: false
    },
    {
        query: 'xem phim lan hương như cố',
        title: 'lan hương như cố',
        traffic: '+100%',
        movie_slug: 'lan-huong-nhu-co',
        movie_name: 'Lan Hương Như Cố',
        poster_url: 'https://phimimg.com/uploads/movies/20260912/lan-huong-nhu-co-poster.webp',
        thumb_url: 'https://phimimg.com/uploads/movies/20260912/lan-huong-nhu-co-thumb.webp',
        year: '2026',
        quality: 'FHD',
        lang: 'Vietsub',
        is_custom: false,
        is_momo: false
    },
    {
        query: 'xem phim không thể thay thế',
        title: 'không thể thay thế',
        traffic: '+80%',
        movie_slug: 'khong-the-thay-the-2026',
        movie_name: 'Không Thể Thay Thế',
        poster_url: 'https://phimimg.com/uploads/movies/20260929/khong-the-thay-the-phan-1-poster.webp',
        thumb_url: 'https://phimimg.com/uploads/movies/20260929/khong-the-thay-the-phan-1-thumb.webp',
        year: '2026',
        quality: 'FHD',
        lang: 'Vietsub + Thuyết Minh',
        is_custom: false,
        is_momo: false
    },
    {
        query: 'xem phim merry berry love',
        title: 'merry berry love',
        traffic: '+70%',
        movie_slug: 'dau-tay-ngot-ngao-phan-1',
        movie_name: 'Dâu Tây Ngọt Ngào (Phần 1)',
        poster_url: 'https://phimimg.com/uploads/movies/20261008/dau-tay-ngot-ngao-phan-1-poster.webp',
        thumb_url: 'https://phimimg.com/uploads/movies/20261008/dau-tay-ngot-ngao-phan-1-thumb.webp',
        year: '2026',
        quality: 'FHD',
        lang: 'Vietsub',
        is_custom: false,
        is_momo: false
    },
    {
        query: 'xem phim trúng số độc đắc vẫn phải đi làm',
        title: 'trúng số độc đắc vẫn phải đi làm',
        traffic: '+30%',
        movie_slug: 'trung-so-doc-dac-van-phai-di-lam',
        movie_name: 'Trúng Số Độc Đắc Vẫn Phải Đi Làm',
        poster_url: 'https://phimimg.com/uploads/movies/20260910/trung-so-doc-dac-van-phai-di-lam-poster.webp',
        thumb_url: 'https://phimimg.com/uploads/movies/20260910/trung-so-doc-dac-van-phai-di-lam-thumb.webp',
        year: '2026',
        quality: 'FHD',
        lang: 'Vietsub',
        is_custom: false,
        is_momo: false
    }
];

// In-memory cache để phản hồi siêu tốc < 1ms
let inMemoryTrends = null;
let inMemoryUpdatedAt = null;
const remoteMatchCache = new Map();
const REMOTE_MATCH_TTL_MS = 15 * 60 * 1000;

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

function cleanKeyword(str) {
    if (!str) return '';
    return String(str)
        .toLowerCase()
        .replace(/^(\d+[\.\s\t]+)?(xem phim|phim|vé xem phim)\s+/i, '')
        .replace(/^\d+[\.\s\t]+/i, '')
        .replace(/\s*\([a-z0-9\-_]+\)\s*/gi, ' ')
        .replace(/\s*=>\s*.*$/i, '')
        .replace(/\s+(xem phim|xem|phim|tập\s+\d+.*)$/i, '')
        .trim();
}

function sanitizeVietnameseText(str) {
    if (!str) return '';
    let out = String(str).replace(/\s+/g, ' ').trim();
    for (const [pattern, replacement] of KNOWN_VIETNAMESE_TYPOS) {
        out = out.replace(pattern, replacement);
    }
    return out;
}

function sanitizeTrafficLabel(raw) {
    const text = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!text) return 'Thịnh hành';
    const pctMatch = text.match(/^([+-]?\s*\d+(?:[.,]\d+)?%)/);
    if (pctMatch) return pctMatch[1].replace(/\s+/g, '');
    if (text.includes('Đột Biến') || text.includes('Thịnh hành') || text.includes('Top Search')) {
        return text;
    }
    return 'Thịnh hành';
}

function normalizeTrendImageUrl(raw) {
    const u = String(raw || '').trim();
    if (!u) return '';
    return u
        .replace('phimimg.com/uploads/movies/upload/vod/', 'phimimg.com/upload/vod/')
        .replace('phimimg.com/uploads/movies/img/', 'oncdn.vip/img/')
        .replace('img.phimapi.com', 'phimimg.com');
}

function resolveCanonicalTrendSlug(slug) {
    const clean = String(slug || '').trim().toLowerCase();
    if (!clean) return '';
    return KNOWN_SLUG_ALIASES[clean] || clean;
}

function isBlockedTrendSlug(slug) {
    const clean = resolveCanonicalTrendSlug(slug);
    if (!clean) return false;
    try {
        const moviesControl = require('./moviesControl');
        return Boolean(moviesControl.isBlockedDMCA(clean) || moviesControl.isHidden(clean));
    } catch (_) {
        return false;
    }
}

function isNoisyShortTrendLabel(label, fallbackMovieName) {
    if (!label) return true;
    const norm = toSlug(label).replace(/-/g, ' ').trim();
    if (!norm) return true;
    if (NOISY_SHORT_TREND_TOKENS.has(norm)) return true;
    if (fallbackMovieName && toSlug(fallbackMovieName) !== toSlug(label) && norm.split(' ').length <= 1 && norm.length < 8) {
        return true;
    }
    return false;
}

function sanitizeTrendItem(item) {
    if (!item || typeof item !== 'object') return null;
    const rawSlug = item.movie_slug || item.slug || '';
    const canonicalSlug = resolveCanonicalTrendSlug(rawSlug);
    if (canonicalSlug && isBlockedTrendSlug(canonicalSlug)) return null;

    const cleanMovieName = sanitizeVietnameseText(item.movie_name || item.name || '');
    const rawTitle = sanitizeVietnameseText(item.title || '');
    const rawQuery = sanitizeVietnameseText(item.query || '');
    const cleanTitle = isNoisyShortTrendLabel(rawTitle, cleanMovieName)
        ? (cleanMovieName ? cleanMovieName.toLowerCase() : rawTitle)
        : rawTitle;
    const cleanQuery = isNoisyShortTrendLabel(rawQuery, cleanMovieName)
        ? (cleanMovieName ? `xem phim ${cleanMovieName.toLowerCase()}` : rawQuery)
        : rawQuery;

    const out = {
        ...item,
        query: cleanQuery || cleanTitle || (cleanMovieName ? `xem phim ${cleanMovieName.toLowerCase()}` : ''),
        title: cleanTitle || cleanMovieName || cleanQuery,
        traffic: sanitizeTrafficLabel(item.traffic),
        poster_url: normalizeTrendImageUrl(item.poster_url),
        thumb_url: normalizeTrendImageUrl(item.thumb_url)
    };
    if (canonicalSlug) out.movie_slug = canonicalSlug;
    if (cleanMovieName) out.movie_name = cleanMovieName;
    if (item.origin_name) out.origin_name = sanitizeVietnameseText(item.origin_name);
    else if (canonicalSlug && KNOWN_ORIGIN_NAMES[canonicalSlug]) {
        out.origin_name = KNOWN_ORIGIN_NAMES[canonicalSlug];
    }
    return out;
}

function normalizeTrendList(items) {
    if (!Array.isArray(items)) return [];
    const seenSlugs = new Set();
    const result = [];
    for (const raw of items) {
        const clean = sanitizeTrendItem(raw);
        if (!clean) continue;
        const slugKey = clean.movie_slug ? clean.movie_slug.toLowerCase() : '';
        if (slugKey) {
            if (seenSlugs.has(slugKey)) continue;
            seenSlugs.add(slugKey);
        }
        result.push(clean);
    }
    return result;
}

function ensureFile() {
    if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
    }

    // Nếu file chính chưa tồn tại, thử khôi phục từ RAM hoặc backup
    if (!fs.existsSync(DATA_FILE)) {
        if (inMemoryTrends && Array.isArray(inMemoryTrends) && inMemoryTrends.length > 0) {
            try {
                const payload = {
                    updatedAt: inMemoryUpdatedAt || new Date().toISOString(),
                    items: inMemoryTrends
                };
                fs.writeFileSync(DATA_FILE, JSON.stringify(payload, null, 2), 'utf8');
                return;
            } catch (_) {}
        }

        if (fs.existsSync(DATA_BACKUP_FILE)) {
            try {
                fs.copyFileSync(DATA_BACKUP_FILE, DATA_FILE);
                console.log('[TrendsControl] 🛡️ Đã tự động khôi phục google_trends.json từ file backup.');
                return;
            } catch (_) {}
        }

        const payload = {
            updatedAt: new Date().toISOString(),
            items: INITIAL_TRENDS
        };
        fs.writeFileSync(DATA_FILE, JSON.stringify(payload, null, 2), 'utf8');
        try {
            fs.writeFileSync(DATA_BACKUP_FILE, JSON.stringify(payload, null, 2), 'utf8');
        } catch (_) {}
    }
}

/**
 * Lấy danh sách Trends hiện tại (0ms RAM Cache -> Primary File -> Shadow Backup -> INITIAL)
 */
function getStoredTrends() {
    if (inMemoryTrends && Array.isArray(inMemoryTrends) && inMemoryTrends.length > 0) {
        return inMemoryTrends;
    }

    ensureFile();

    // 1. Đọc file chính
    try {
        if (fs.existsSync(DATA_FILE)) {
            const raw = fs.readFileSync(DATA_FILE, 'utf8');
            const data = JSON.parse(raw);
            if (Array.isArray(data.items) && data.items.length > 0) {
                inMemoryTrends = normalizeTrendList(data.items);
                inMemoryUpdatedAt = data.updatedAt || new Date().toISOString();
                return inMemoryTrends;
            }
        }
    } catch (e) {
        console.error('[TrendsControl] Đọc file chính lỗi:', e.message);
    }

    // 2. Thử đọc file backup
    try {
        if (fs.existsSync(DATA_BACKUP_FILE)) {
            const rawBackup = fs.readFileSync(DATA_BACKUP_FILE, 'utf8');
            const dataBackup = JSON.parse(rawBackup);
            if (Array.isArray(dataBackup.items) && dataBackup.items.length > 0) {
                console.log('[TrendsControl] 🛡️ Khôi phục dữ liệu từ backup file!');
                inMemoryTrends = normalizeTrendList(dataBackup.items);
                inMemoryUpdatedAt = dataBackup.updatedAt || new Date().toISOString();
                fs.writeFileSync(DATA_FILE, JSON.stringify(dataBackup, null, 2), 'utf8');
                return inMemoryTrends;
            }
        }
    } catch (_) {}

    inMemoryTrends = normalizeTrendList(INITIAL_TRENDS);
    inMemoryUpdatedAt = inMemoryUpdatedAt || new Date().toISOString();
    return inMemoryTrends;
}

/**
 * Lưu danh sách Trends — Tự động bảo vệ và bảo lưu phim đã gán (Auto-Preserve Movie Mappings)
 */
function saveStoredTrends(items) {
    ensureFile();
    try {
        const currentList = getStoredTrends();
        const existingBySlug = new Map();
        const existingByQuery = new Map();
        const existingByClean = new Map();

        for (const cur of currentList) {
            if (cur.movie_slug) {
                existingBySlug.set(cur.movie_slug.toLowerCase().trim(), cur);
            }
            const qSlug = toSlug(cur.query || '');
            if (qSlug) existingByQuery.set(qSlug, cur);
            const cSlug = toSlug(cleanKeyword(cur.query || cur.title || ''));
            if (cSlug) existingByClean.set(cSlug, cur);
        }

        const cleanItems = (Array.isArray(items) ? items : []).map(item => {
            const rawQuery = sanitizeVietnameseText(item.query || item.title || '');
            const cleanTitle = sanitizeVietnameseText(String(item.title || item.query || '').replace(/^(xem phim|phim)\s+/i, ''));
            const traffic = sanitizeTrafficLabel(item.traffic);

            const clean = {
                query: rawQuery || cleanTitle,
                title: cleanTitle || rawQuery,
                traffic: traffic || 'Thịnh hành'
            };

            if (item.movie_slug) clean.movie_slug = resolveCanonicalTrendSlug(item.movie_slug);
            if (item.movie_name) clean.movie_name = sanitizeVietnameseText(item.movie_name);
            if (item.origin_name) clean.origin_name = sanitizeVietnameseText(item.origin_name);
            if (item.poster_url) clean.poster_url = normalizeTrendImageUrl(item.poster_url);
            if (item.thumb_url) clean.thumb_url = normalizeTrendImageUrl(item.thumb_url);
            if (item.year) clean.year = String(item.year).trim();
            if (item.quality) clean.quality = String(item.quality).trim();
            if (item.lang) clean.lang = String(item.lang).trim();
            if (item.is_custom !== undefined) clean.is_custom = !!item.is_custom;
            if (item.is_momo !== undefined) clean.is_momo = !!item.is_momo;

            // Bảo lưu metadata từ slug đã gán trước đó nếu thiếu
            if (clean.movie_slug) {
                const matchBySlug = existingBySlug.get(clean.movie_slug.toLowerCase());
                if (matchBySlug) {
                    clean.movie_name = clean.movie_name || matchBySlug.movie_name;
                    clean.origin_name = clean.origin_name || matchBySlug.origin_name;
                    clean.poster_url = clean.poster_url || matchBySlug.poster_url;
                    clean.thumb_url = clean.thumb_url || matchBySlug.thumb_url;
                    clean.year = clean.year || matchBySlug.year;
                    clean.quality = clean.quality || matchBySlug.quality;
                    clean.lang = clean.lang || matchBySlug.lang;
                }
            } else {
                // AUTO-PRESERVE khi bulk import từ Google Trends
                const qKey = toSlug(clean.query);
                const cKey = toSlug(cleanKeyword(clean.query));
                const matchOld = existingByQuery.get(qKey) || existingByClean.get(cKey);
                if (matchOld && matchOld.movie_slug) {
                    clean.movie_slug = matchOld.movie_slug;
                    clean.movie_name = matchOld.movie_name || clean.movie_name;
                    clean.origin_name = matchOld.origin_name || clean.origin_name;
                    clean.poster_url = matchOld.poster_url || clean.poster_url;
                    clean.thumb_url = matchOld.thumb_url || clean.thumb_url;
                    clean.year = matchOld.year || clean.year;
                    clean.quality = matchOld.quality || clean.quality;
                    clean.lang = matchOld.lang || clean.lang;
                    clean.is_custom = !!matchOld.is_custom;
                    clean.is_momo = !!matchOld.is_momo;
                }
            }

            return sanitizeTrendItem(clean);
        }).filter(it => it && ((it.query && it.query.length > 0) || (it.title && it.title.length > 0) || (it.movie_slug && it.movie_slug.length > 0)));

        const nowIso = new Date().toISOString();
        const payload = {
            updatedAt: nowIso,
            items: cleanItems
        };

        inMemoryTrends = cleanItems;
        inMemoryUpdatedAt = nowIso;

        fs.writeFileSync(DATA_FILE, JSON.stringify(payload, null, 2), 'utf8');
        try {
            fs.writeFileSync(DATA_BACKUP_FILE, JSON.stringify(payload, null, 2), 'utf8');
        } catch (_) {}

        syncToDatabaseAsync(payload);

        return { success: true, count: cleanItems.length, items: cleanItems };
    } catch (e) {
        console.error('[TrendsControl] Lưu file lỗi:', e.message);
        return { success: false, message: e.message };
    }
}

async function syncToDatabaseAsync(payload) {
    try {
        const SiteSetting = require('../models/SiteSetting');
        if (SiteSetting) {
            await SiteSetting.findOneAndUpdate(
                { key: 'google_trends_24h' },
                { key: 'google_trends_24h', value: payload },
                { upsert: true, returnDocument: 'after' }
            );
        }
    } catch (e) {
        console.warn('[TrendsControl] Cảnh báo sao lưu MongoDB:', e.message);
    }
}

async function syncWithDatabase() {
    try {
        const SiteSetting = require('../models/SiteSetting');
        if (!SiteSetting) return;

        const doc = await SiteSetting.findOne({ key: 'google_trends_24h' }).lean();
        if (doc && doc.value && Array.isArray(doc.value.items) && doc.value.items.length > 0) {
            const dbPayload = doc.value;
            const dbItems = normalizeTrendList(dbPayload.items);

            fs.writeFileSync(DATA_FILE, JSON.stringify(dbPayload, null, 2), 'utf8');
            try {
                fs.writeFileSync(DATA_BACKUP_FILE, JSON.stringify(dbPayload, null, 2), 'utf8');
            } catch (_) {}
            inMemoryTrends = dbItems;
            inMemoryUpdatedAt = dbPayload.updatedAt || new Date().toISOString();
            console.log(`[TrendsControl] 🛡️ Đã đồng bộ an toàn ${dbItems.length} phim Trends từ MongoDB Atlas vào hệ thống.`);
        } else {
            const current = getStoredTrends();
            if (current && current.length > 0) {
                await SiteSetting.findOneAndUpdate(
                    { key: 'google_trends_24h' },
                    { key: 'google_trends_24h', value: { updatedAt: new Date().toISOString(), items: current } },
                    { upsert: true, returnDocument: 'after' }
                );
                console.log(`[TrendsControl] 🚀 Đã khởi tạo ${current.length} phim Trends lên MongoDB Atlas.`);
            }
        }
    } catch (e) {
        console.warn('[TrendsControl] Lỗi syncWithDatabase:', e.message);
    }
}

/**
 * Khớp nối danh sách từ khóa Trends với thông tin phim để hiển thị lên Slider Trang Chủ
 * Tận dụng metadata tại chỗ (<1ms) + bounded concurrency & RAM cache 15 phút cho các mục thiếu slug/poster.
 */
async function matchTrendsWithMovies(trendItems = []) {
    const rawList = Array.isArray(trendItems) && trendItems.length > 0 ? trendItems : getStoredTrends();
    const list = normalizeTrendList(rawList);
    const matchedMovies = new Array(list.length).fill(null);
    const seenSlugs = new Set();
    const remoteTasks = [];

    let customStreams = null;
    try {
        customStreams = require('./customStreams');
    } catch (_) {}

    const currentYear = String(new Date().getFullYear());

    list.forEach((item, idx) => {
        if (item.movie_slug) {
            const slug = resolveCanonicalTrendSlug(item.movie_slug);
            if (!slug || seenSlugs.has(slug) || isBlockedTrendSlug(slug)) return;
            seenSlugs.add(slug);

            if (customStreams && typeof customStreams.getBySlug === 'function') {
                const custom = customStreams.getBySlug(slug);
                if (custom) {
                    matchedMovies[idx] = {
                        name: sanitizeVietnameseText(custom.title || custom.name || item.movie_name),
                        origin_name: KNOWN_ORIGIN_NAMES[slug] || custom.original_title || custom.origin_name || custom.title || custom.name,
                        slug: custom.slug,
                        poster_url: normalizeTrendImageUrl(custom.poster_url || custom.thumb_url || item.poster_url),
                        thumb_url: normalizeTrendImageUrl(custom.thumb_url || custom.poster_url || item.thumb_url),
                        year: custom.year || item.year || currentYear,
                        quality: custom.quality || item.quality || 'FHD R2 VIP',
                        lang: custom.lang || item.lang || 'Vietsub / Thuyết Minh',
                        is_custom: true,
                        is_google_trend: true,
                        trend_keyword: item.query || item.title,
                        trend_traffic: item.traffic || 'Thịnh hành'
                    };
                    return;
                }
            }

            if (item.movie_name && (item.poster_url || item.thumb_url)) {
                matchedMovies[idx] = {
                    name: item.movie_name,
                    origin_name: item.origin_name || KNOWN_ORIGIN_NAMES[slug] || item.movie_name || '',
                    slug,
                    poster_url: item.poster_url || item.thumb_url || '',
                    thumb_url: item.thumb_url || item.poster_url || '',
                    year: item.year || currentYear,
                    quality: item.quality || (item.is_custom ? 'FHD R2 VIP' : 'FHD'),
                    lang: item.lang || 'Vietsub',
                    is_custom: !!item.is_custom,
                    is_cinema: !!item.is_momo,
                    is_google_trend: true,
                    trend_keyword: item.query || item.title,
                    trend_traffic: item.traffic || 'Thịnh hành'
                };
                return;
            }

            const cacheKey = `slug:${slug}`;
            const cachedRemote = remoteMatchCache.get(cacheKey);
            if (cachedRemote && (Date.now() - cachedRemote.ts < REMOTE_MATCH_TTL_MS)) {
                matchedMovies[idx] = cachedRemote.movie
                    ? { ...cachedRemote.movie, is_google_trend: true, trend_keyword: item.query || item.title, trend_traffic: item.traffic || 'Thịnh hành' }
                    : null;
                return;
            }

            remoteTasks.push(async () => {
                try {
                    const detailRes = await axios.get(`https://phimapi.com/phim/${encodeURIComponent(slug)}`, { timeout: 1500 });
                    const m = detailRes.data?.movie;
                    if (m && m.slug) {
                        remoteMatchCache.set(cacheKey, { ts: Date.now(), movie: m });
                        matchedMovies[idx] = {
                            ...m,
                            is_google_trend: true,
                            trend_keyword: item.query || item.title,
                            trend_traffic: item.traffic || 'Thịnh hành'
                        };
                        return;
                    }
                } catch (_) {}

                matchedMovies[idx] = {
                    name: item.movie_name || item.title || item.query,
                    origin_name: item.origin_name || KNOWN_ORIGIN_NAMES[slug] || item.movie_name || item.title || item.query,
                    slug,
                    poster_url: item.poster_url || item.thumb_url || '',
                    thumb_url: item.thumb_url || item.poster_url || '',
                    year: item.year || currentYear,
                    quality: item.quality || 'FHD',
                    lang: item.lang || 'Vietsub',
                    is_custom: !!item.is_custom,
                    is_google_trend: true,
                    trend_keyword: item.query || item.title,
                    trend_traffic: item.traffic || 'Thịnh hành'
                };
            });
            return;
        }

        const searchKeyword = item.movie_name || item.target_keyword || item.title || item.query;
        if (!searchKeyword) return;

        if (customStreams && typeof customStreams.getAll === 'function') {
            const allCustom = customStreams.getAll(true) || [];
            const kSlug = toSlug(searchKeyword);
            const foundCustom = allCustom.find(c => {
                const cSlug = toSlug(c.name || c.title || '');
                const oSlug = toSlug(c.origin_name || c.original_title || '');
                const s = c.slug || '';
                return cSlug.includes(kSlug) || kSlug.includes(cSlug) ||
                       oSlug.includes(kSlug) || kSlug.includes(oSlug) ||
                       s.includes(kSlug);
            });
            if (foundCustom && !seenSlugs.has(foundCustom.slug) && !isBlockedTrendSlug(foundCustom.slug)) {
                seenSlugs.add(foundCustom.slug);
                matchedMovies[idx] = {
                    name: foundCustom.title || foundCustom.name,
                    origin_name: foundCustom.original_title || foundCustom.origin_name || foundCustom.title,
                    slug: foundCustom.slug,
                    poster_url: normalizeTrendImageUrl(foundCustom.poster_url || foundCustom.thumb_url),
                    thumb_url: normalizeTrendImageUrl(foundCustom.thumb_url || foundCustom.poster_url),
                    year: foundCustom.year || currentYear,
                    quality: foundCustom.quality || 'FHD R2 VIP',
                    lang: foundCustom.lang || 'Vietsub / Thuyết Minh',
                    is_custom: true,
                    is_google_trend: true,
                    trend_keyword: item.query || item.title,
                    trend_traffic: item.traffic || 'Thịnh hành'
                };
                return;
            }
        }

        const kwCacheKey = `kw:${toSlug(searchKeyword)}`;
        const cachedKw = remoteMatchCache.get(kwCacheKey);
        if (cachedKw && (Date.now() - cachedKw.ts < REMOTE_MATCH_TTL_MS)) {
            if (cachedKw.movie && !seenSlugs.has(cachedKw.movie.slug) && !isBlockedTrendSlug(cachedKw.movie.slug)) {
                seenSlugs.add(cachedKw.movie.slug);
                matchedMovies[idx] = {
                    ...cachedKw.movie,
                    is_google_trend: true,
                    trend_keyword: item.query || item.title,
                    trend_traffic: item.traffic || 'Thịnh hành'
                };
            }
            return;
        }

        remoteTasks.push(async () => {
            try {
                const searchRes = await axios.get(`https://phimapi.com/v1/api/tim-kiem?keyword=${encodeURIComponent(searchKeyword)}&limit=4`, {
                    timeout: 1500
                });
                const items = searchRes.data?.data?.items || [];
                if (!items.length) return;

                const titleSlug = toSlug(searchKeyword);
                const found = items.find(m => {
                    const mSlug = toSlug(m.name || '');
                    const oSlug = toSlug(m.origin_name || '');
                    const slug = m.slug || '';
                    return mSlug.includes(titleSlug) || titleSlug.includes(mSlug) ||
                           oSlug.includes(titleSlug) || titleSlug.includes(oSlug) ||
                           slug.includes(titleSlug);
                });

                if (found && !isBlockedTrendSlug(found.slug)) {
                    remoteMatchCache.set(kwCacheKey, { ts: Date.now(), movie: found });
                    if (remoteMatchCache.size > 200) {
                        remoteMatchCache.delete(remoteMatchCache.keys().next().value);
                    }
                    if (!seenSlugs.has(found.slug)) {
                        seenSlugs.add(found.slug);
                        matchedMovies[idx] = {
                            ...found,
                            is_google_trend: true,
                            trend_keyword: item.query || item.title,
                            trend_traffic: item.traffic || 'Thịnh hành'
                        };
                    }
                }
            } catch (_) {}
        });
    });

    // Chạy song song có giới hạn 4 tác vụ cùng lúc để không nghẽn mạng và không chặn lâu
    for (let i = 0; i < remoteTasks.length; i += 4) {
        await Promise.allSettled(remoteTasks.slice(i, i + 4).map(fn => fn()));
    }

    return matchedMovies.filter(Boolean);
}

/**
 * Metadata độ tươi của dữ liệu xu hướng (0ms từ RAM) phục vụ SSR freshness & JSON-LD
 */
function getTrendsFreshnessMetadata() {
    const items = getStoredTrends();
    const updatedAt = inMemoryUpdatedAt || new Date().toISOString();
    const parsedMs = Date.parse(updatedAt);
    const updatedAtMs = Number.isFinite(parsedMs) ? parsedMs : Date.now();
    const ageMinutes = Math.max(0, Math.round((Date.now() - updatedAtMs) / 60000));
    return {
        updatedAt,
        updatedAtMs,
        ageMinutes,
        isFresh: ageMinutes <= 24 * 60,
        count: items.length,
        topKeywords: items.slice(0, 8).map(t => t.movie_name || t.title).filter(Boolean)
    };
}

/**
 * Danh sách liên kết xu hướng đã chuẩn hóa cho SSR & ItemList Schema (không rác, không DMCA)
 */
function getTrendingLinksForSeo(limit = 16) {
    const items = getStoredTrends();
    const links = [];
    const seen = new Set();
    for (const item of items) {
        const slug = resolveCanonicalTrendSlug(item.movie_slug || item.slug || '');
        const name = sanitizeVietnameseText(item.movie_name || item.name || item.title || '');
        if (!slug || !name || seen.has(slug) || isBlockedTrendSlug(slug)) continue;
        seen.add(slug);
        links.push({
            slug,
            movie_slug: slug,
            name,
            movie_name: name,
            origin_name: item.origin_name || KNOWN_ORIGIN_NAMES[slug] || '',
            query: item.query || name,
            traffic: sanitizeTrafficLabel(item.traffic),
            lang: item.lang || 'Vietsub',
            quality: item.quality || 'Full HD',
            year: item.year || String(new Date().getFullYear()),
            poster_url: item.poster_url || item.thumb_url || '',
            url: `https://aphim.store/phim/${slug}`
        });
        if (links.length >= limit) break;
    }
    return links;
}

/**
 * Sinh bộ từ khóa long-tail tiếng Việt có dấu + song ngữ sạch sẽ, chống keyword stuffing
 */
function buildTrendingSeoKeywords({
    limit = 12,
    baseKeywords = [],
    movieName = '',
    originName = '',
    category = '',
    country = '',
    year = ''
} = {}) {
    const out = [];
    const seen = new Set();
    const currentYear = String(year || Math.max(2026, new Date().getFullYear()));
    const pushKw = (raw) => {
        const clean = sanitizeVietnameseText(raw);
        if (!clean || clean.length < 2) return;
        const norm = toSlug(clean);
        if (!norm || seen.has(norm)) return;
        seen.add(norm);
        out.push(clean);
    };

    if (movieName) {
        const cleanMovie = sanitizeVietnameseText(movieName);
        pushKw(`xem phim ${cleanMovie}`);
        pushKw(`${cleanMovie} Vietsub Full HD`);
        pushKw(`${cleanMovie} Thuyết Minh`);
        pushKw(`${cleanMovie} ${currentYear}`);
        if (originName && toSlug(originName) !== toSlug(cleanMovie)) {
            pushKw(`${originName} Vietsub`);
        }
    }

    if (category) {
        const cleanCat = sanitizeVietnameseText(category).replace(/^phim\s+/i, '');
        if (cleanCat) {
            pushKw(`phim ${cleanCat.toLowerCase()} mới nhất ${currentYear}`);
            pushKw(`phim ${cleanCat.toLowerCase()} Vietsub Full HD`);
        }
    }

    if (country) {
        const cleanCountry = sanitizeVietnameseText(country).replace(/^phim\s+/i, '');
        if (cleanCountry) {
            pushKw(`phim ${cleanCountry} mới nhất ${currentYear}`);
            pushKw(`phim ${cleanCountry} Thuyết Minh`);
        }
    }

    if (Array.isArray(baseKeywords)) {
        for (const k of baseKeywords) pushKw(k);
    }

    if (out.length < limit) {
        const trendItems = getTrendingLinksForSeo(6);
        for (const t of trendItems) {
            if (out.length >= limit) break;
            pushKw(`xem phim ${t.name} Vietsub`);
        }
    }

    const coreDefaults = [
        `phim mới ${currentYear}`,
        'xem phim online Full HD 4K',
        'phim Vietsub Thuyết Minh Lồng Tiếng',
        'phim bộ mới nhất',
        'phim lẻ chiếu rạp',
        'phim song ngữ Anh Việt',
        'phim ngắn hot',
        'APhim'
    ];
    for (const d of coreDefaults) {
        if (out.length >= limit) break;
        pushKw(d);
    }

    return out.slice(0, limit).join(', ');
}

module.exports = {
    getStoredTrends,
    saveStoredTrends,
    matchTrendsWithMovies,
    syncWithDatabase,
    getTrendsFreshnessMetadata,
    getTrendingLinksForSeo,
    buildTrendingSeoKeywords,
    sanitizeVietnameseText,
    sanitizeTrafficLabel,
    INITIAL_TRENDS
};
