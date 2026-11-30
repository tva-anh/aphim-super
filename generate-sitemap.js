/**
 * High-Capacity Multi-Source Sitemap Generator for APhim Super (https://aphim.store)
 * Scans all available endpoints across PhimAPI and NguonC to discover 12,000+ unique movies (25,000+ clean SEO URLs).
 * Outputs clean XML sitemaps to public/ and root directory without any legacy .html paths.
 */

const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { getBilingualSitemapEntries, normalizeSlug } = require('./lib/bilingual-sitemap');
const { submitUrlsToIndexNow } = require('./lib/indexnow.service');

const BASE_URL = (process.env.BASE_URL || 'https://aphim.store').replace(/\/+$/, '');
const TODAY = new Date().toISOString().split('T')[0];

// Danh sách phim bị chặn (DMCA/Vi phạm) — đồng bộ thêm với data/movies_control.json
const STATIC_BLOCKED_SLUGS = [
    'trai-cam',
    'moi-thu-la-loi-co-ay',
    'michael',
    'dac-vu-xuyen-quoc-gia',
    'xac-song-thanh-pho-chet-phan-2'
];

function getBlockedSlugSet() {
    const blocked = new Set(STATIC_BLOCKED_SLUGS);
    try {
        const moviesControl = require('./lib/moviesControl');
        const all = moviesControl.getAll();
        (all.dmca || []).forEach(s => blocked.add(String(s).toLowerCase().trim()));
        (all.hidden || []).forEach(s => blocked.add(String(s).toLowerCase().trim()));
    } catch (_) {}
    return blocked;
}

const BLOCKED_SLUG_SET = getBlockedSlugSet();

function decodeCommonEntities(str) {
    if (!str) return '';
    return String(str)
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/\s+/g, ' ')
        .trim();
}

function escapeXml(unsafe) {
    if (!unsafe) return '';
    return decodeCommonEntities(unsafe)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function escapeXmlRaw(unsafe) {
    if (!unsafe) return '';
    return String(unsafe)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function safeIsoDate(raw, fallback = TODAY) {
    if (!raw) return fallback;
    const str = String(raw).trim();
    const ymd = str.match(/^(\d{4}-\d{2}-\d{2})/);
    if (ymd) {
        const d = new Date(ymd[1]);
        if (!isNaN(d.getTime()) && d.getFullYear() >= 2000 && d.getFullYear() <= 2100) {
            return ymd[1];
        }
    }
    const d = new Date(str);
    if (!isNaN(d.getTime()) && d.getFullYear() >= 2000 && d.getFullYear() <= 2100) {
        return d.toISOString().split('T')[0];
    }
    return fallback;
}

function getCleanImageUrl(rawUrl) {
    if (!rawUrl) return '';
    const trimmed = String(rawUrl).trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) {
        return trimmed
            .replace('phimimg.com/uploads/movies/upload/vod/', 'phimimg.com/upload/vod/')
            .replace('phimimg.com/uploads/movies/img/', 'oncdn.vip/img/')
            .replace('img.phimapi.com', 'phimimg.com')
            .replace('img.ophimimg.com', 'phimimg.com');
    }
    const clean = trimmed.replace(/^\/+/, '');
    if (clean.startsWith('img/')) return `https://oncdn.vip/${clean}`;
    if (clean.startsWith('uploads/movies/upload/vod/')) {
        return `https://phimimg.com/${clean.replace('uploads/movies/', '')}`;
    }
    if (clean.startsWith('uploads/') || clean.startsWith('upload/')) {
        return `https://phimimg.com/${clean}`;
    }
    if (/^\d{8}-\d+\//.test(clean)) {
        return `https://phimimg.com/upload/vod/${clean}`;
    }
    return `https://phimimg.com/uploads/movies/${clean}`;
}

async function fetchJsonWithRetry(url, retries = 2) {
    for (let i = 0; i <= retries; i++) {
        try {
            const res = await axios.get(url, {
                timeout: 8000,
                headers: { 'User-Agent': 'APhim-Super-Sitemap-Scanner/3.0' }
            });
            return res.data;
        } catch (err) {
            if (i === retries) return null;
            await new Promise(r => setTimeout(r, 120 * (i + 1)));
        }
    }
    return null;
}

async function processInBatches(items, batchSize, fn) {
    for (let i = 0; i < items.length; i += batchSize) {
        const batch = items.slice(i, i + batchSize);
        await Promise.allSettled(batch.map(item => fn(item).catch(() => {})));
        await new Promise(r => setTimeout(r, 25));
    }
}

function inferIsSingle(m, listType = '') {
    if (typeof m?.isSingle === 'boolean') return m.isSingle;
    if (listType === 'phim-le') return true;
    if (listType === 'phim-bo' || listType === 'tv-shows') return false;
    const rawType = String(m?.type || '').trim().toLowerCase();
    const epTotal = String(m?.episode_total || '').trim().toLowerCase();
    const epCur = String(m?.episode_current || '').trim().toLowerCase();
    if (rawType === 'series' || rawType === 'tvshows' || /tập\s*\d+/i.test(epCur)) return false;
    if (rawType === 'single' || rawType === 'movie' || m?.chieu_rap === true || epTotal === '1' || epTotal === '01' || epCur.includes('full')) return true;
    return undefined;
}

// 🛡️ CƠ CHẾ TÍCH LŨY DỮ LIỆU VĨNH VIỄN — TUYỆT ĐỐI KHÔNG BAO GIỜ BỊ TỤT SITEMAP
function loadBaseCatalog(uniqueMoviesMap) {
    const catalogPath = path.join(__dirname, 'data', 'sitemap-catalog.json');
    if (fs.existsSync(catalogPath)) {
        try {
            const list = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
            if (Array.isArray(list)) {
                list.forEach(m => {
                    const slug = normalizeSlug(m?.slug || '');
                    if (slug && !BLOCKED_SLUG_SET.has(slug)) {
                        const poster = getCleanImageUrl(m.poster_url || m.thumb_url || '');
                        const thumb = getCleanImageUrl(m.thumb_url || m.poster_url || '');
                        const entry = {
                            slug,
                            name: decodeCommonEntities(m.name || ''),
                            poster_url: poster,
                            thumb_url: thumb,
                            updated_at: safeIsoDate(m.updated_at, TODAY)
                        };
                        if (typeof m.isSingle === 'boolean') entry.isSingle = m.isSingle;
                        uniqueMoviesMap.set(slug, entry);
                    }
                });
                console.log(`📦 Đã nạp thành công ${uniqueMoviesMap.size} phim từ kho lưu trữ tích lũy (data/sitemap-catalog.json).`);
            }
        } catch (e) {
            console.warn('⚠️ Lỗi đọc sitemap-catalog.json:', e.message);
        }
    }
}

function saveBaseCatalog(uniqueMoviesMap) {
    const catalogPath = path.join(__dirname, 'data', 'sitemap-catalog.json');
    const arr = Array.from(uniqueMoviesMap.values()).map(m => {
        const item = {
            slug: m.slug,
            name: m.name || '',
            poster_url: getCleanImageUrl(m.poster_url || ''),
            thumb_url: getCleanImageUrl(m.thumb_url || ''),
            updated_at: safeIsoDate(m.updated_at, TODAY)
        };
        if (typeof m.isSingle === 'boolean') item.isSingle = m.isSingle;
        return item;
    });
    fs.writeFileSync(catalogPath, JSON.stringify(arr), 'utf8');
    console.log(`💾 Đã lưu tích lũy vĩnh viễn ${arr.length} phim vào kho (data/sitemap-catalog.json).`);
}

function finishStream(stream) {
    return new Promise((resolve, reject) => {
        stream.on('finish', resolve);
        stream.on('error', reject);
        stream.end();
    });
}

(async () => {
    console.log(`🚀 Bắt đầu quét kho phim toàn diện cho APhim Super (${BASE_URL}) - Ngày: ${TODAY}...`);
    const uniqueMoviesMap = new Map();
    loadBaseCatalog(uniqueMoviesMap);
    const targets = [];

    // 1. PhimAPI Main Lists (Phim mới, Phim bộ, Phim lẻ, Hoạt hình, TV Shows)
    const lists = [
        { type: 'phim-moi-cap-nhat', pages: 300 },
        { type: 'phim-bo', pages: 200 },
        { type: 'phim-le', pages: 200 },
        { type: 'hoat-hinh', pages: 180 },
        { type: 'tv-shows', pages: 120 }
    ];

    lists.forEach(l => {
        for (let p = 1; p <= l.pages; p++) {
            targets.push({
                url: `https://phimapi.com/v1/api/danh-sach/${l.type}?page=${p}`,
                listType: l.type,
                extractor: data => data?.data?.items || data?.items || []
            });
        }
    });

    // 2. PhimAPI Categories & Countries (Đồng bộ đầy đủ với routes/seo.routes.js & header.ejs)
    const categories = [
        'am-nhac', 'bi-an', 'chien-tranh', 'chinh-kich', 'co-trang', 'gay-can',
        'gia-dinh', 'gia-tuong', 'hai-huoc', 'hanh-dong', 'hinh-su', 'hoat-hinh',
        'hoc-duong', 'khoa-hoc', 'vien-tuong', 'khoa-hoc-vien-tuong', 'kinh-di',
        'kinh-dien', 'lang-man', 'lich-su', 'mien-tay', 'phieu-luu', 'phim-hai',
        'phim-ngan', 'phim-nhac', 'short-drama', 'tai-lieu', 'tam-ly',
        'than-thoai', 'the-thao', 'tinh-cam', 'tre-em', 'tv-shows', 'vo-thuat'
    ];
    categories.forEach(cat => {
        for (let p = 1; p <= 150; p++) {
            targets.push({
                url: `https://phimapi.com/v1/api/the-loai/${cat}?page=${p}`,
                extractor: data => data?.data?.items || []
            });
        }
    });

    const countries = [
        'viet-nam', 'han-quoc', 'trung-quoc', 'nhat-ban', 'thai-lan',
        'au-my', 'hong-kong', 'dai-loan', 'an-do', 'anh', 'phap', 'canada',
        'duc', 'tay-ban-nha', 'tho-nhi-ky', 'indonesia', 'ba-lan', 'thuy-si',
        'estonia', 'uc', 'nga'
    ];
    countries.forEach(c => {
        for (let p = 1; p <= 120; p++) {
            targets.push({
                url: `https://phimapi.com/v1/api/quoc-gia/${c}?page=${p}`,
                extractor: data => data?.data?.items || []
            });
        }
    });

    // 3. NguonC Main List (Dự phòng thêm kho phim phong phú)
    for (let p = 1; p <= 250; p++) {
        targets.push({
            url: `https://phim.nguonc.com/api/films/phim-moi-cap-nhat?page=${p}`,
            extractor: data => data?.items || []
        });
    }

    const isOfflineBuild = process.argv.includes('--offline') || process.argv.includes('--from-catalog');
    if (!isOfflineBuild) {
        console.log(`📋 Tổng số API endpoints đang chờ quét: ${targets.length}`);
        let completed = 0;
        const startTime = Date.now();

        await processInBatches(targets, 25, async (target) => {
            try {
                const data = await fetchJsonWithRetry(target.url);
                if (data) {
                    const items = target.extractor(data);
                    if (Array.isArray(items)) {
                        items.forEach(m => {
                            const slug = normalizeSlug(m?.slug || '');
                            if (slug && !BLOCKED_SLUG_SET.has(slug)) {
                                const detectedSingle = inferIsSingle(m, target.listType);
                                const poster = getCleanImageUrl(m.poster_url || m.thumb_url || '');
                                const thumb = getCleanImageUrl(m.thumb_url || m.poster_url || '');
                                const modDate = safeIsoDate(m.modified?.time, TODAY);
                                if (!uniqueMoviesMap.has(slug)) {
                                    const entry = {
                                        slug,
                                        name: decodeCommonEntities(m.name || m.title || ''),
                                        poster_url: poster,
                                        thumb_url: thumb,
                                        updated_at: modDate
                                    };
                                    if (typeof detectedSingle === 'boolean') entry.isSingle = detectedSingle;
                                    uniqueMoviesMap.set(slug, entry);
                                } else {
                                    const existing = uniqueMoviesMap.get(slug);
                                    if (!existing.poster_url && poster) existing.poster_url = poster;
                                    if (!existing.thumb_url && thumb) existing.thumb_url = thumb;
                                    if (!existing.name && (m.name || m.title)) existing.name = decodeCommonEntities(m.name || m.title);
                                    if (typeof existing.isSingle !== 'boolean' && typeof detectedSingle === 'boolean') {
                                        existing.isSingle = detectedSingle;
                                    }
                                }
                            }
                        });
                    }
                }
            } catch (e) {}
            completed++;
            if (completed % 400 === 0 || completed === targets.length) {
                const elapsed = Math.round((Date.now() - startTime) / 1000);
                console.log(`⏳ Đã quét: ${completed}/${targets.length} endpoints | Số phim độc nhất: ${uniqueMoviesMap.size} | Thời gian: ${elapsed}s`);
            }
        });
    } else {
        console.log(`⚡ Chế độ --offline: Dựng nhanh sitemap chuẩn SEO từ kho tích lũy (${uniqueMoviesMap.size} phim)...`);
    }

    // 4. HỢP NHẤT KHO PHIM SONG NGỮ (catalog cục bộ — không phụ thuộc PhimAPI/NguonC)
    const bilingualEntries = getBilingualSitemapEntries();
    for (const item of bilingualEntries) {
        if (BLOCKED_SLUG_SET.has(item.slug)) continue;
        const existingMovie = uniqueMoviesMap.get(item.slug);
        if (existingMovie) {
            existingMovie.isBilingual = true;
            existingMovie.isSingle = item.isSingle;
            existingMovie.episodeCount = Math.max(existingMovie.episodeCount || 0, item.episodeCount || 0);
            if (!existingMovie.name && item.name) existingMovie.name = decodeCommonEntities(item.name);
            if (!existingMovie.poster_url && item.poster_url) existingMovie.poster_url = getCleanImageUrl(item.poster_url);
            if (!existingMovie.thumb_url && item.thumb_url) existingMovie.thumb_url = getCleanImageUrl(item.thumb_url);
        } else {
            uniqueMoviesMap.set(item.slug, {
                slug: item.slug,
                name: decodeCommonEntities(item.name),
                poster_url: getCleanImageUrl(item.poster_url),
                thumb_url: getCleanImageUrl(item.thumb_url),
                updated_at: safeIsoDate(item.updated_at, TODAY),
                isBilingual: true,
                isSingle: item.isSingle,
                episodeCount: item.episodeCount
            });
        }
    }
    console.log(`🌐 Đã hợp nhất ${bilingualEntries.length} phim Song Ngữ từ catalog.`);
    saveBaseCatalog(uniqueMoviesMap);
    const movies = Array.from(uniqueMoviesMap.values());
    console.log(`\n🎉 HOÀN TẤT THU THẬP! Tổng cộng: ${movies.length} bộ phim độc nhất.`);

    // --- STATIC PAGES CHUẨN CLEAN SEO (100% Indexable, không chứa trang noindex) ---
    const staticPages = [
        '/',
        '/danh-sach',
        '/tat-ca',
        '/phim-song-ngu',
        '/phim-ngan',
        '/phim-ngan/de-xuat',
        '/reels',
        '/categories',
        '/phim-theo-quoc-gia',
        '/hoi-dap',
        '/gioi-thieu',
        '/lien-he',
        '/chinh-sach-bao-mat',
        '/dieu-khoan-su-dung'
    ];

    categories.forEach(cat => staticPages.push(`/categories?category=${encodeURIComponent(cat)}`));
    countries.forEach(c => staticPages.push(`/phim-theo-quoc-gia?country=${encodeURIComponent(c)}`));
    ['phim-moi-cap-nhat', 'phim-bo', 'phim-le', 'tv-shows', 'hoat-hinh', 'phim-vietsub', 'phim-thuyet-minh', 'phim-long-tieng', 'phim-chieu-rap', 'phim-hot'].forEach(l => {
        staticPages.push(`/danh-sach?list=${encodeURIComponent(l)}`);
    });

    const uniqueStaticPages = Array.from(new Set(staticPages));

    // Thư mục xuất file
    const publicDir = path.join(__dirname, 'public');
    if (!fs.existsSync(publicDir)) {
        fs.mkdirSync(publicDir, { recursive: true });
    }

    // 🛡️ GIỚI HẠN CỨNG GOOGLE XML SITEMAP: Tối đa 50.000 URL/file (Giữ mức an toàn <= 45.000 URL và 100% mã HTTP 200 OK)
    const MAX_SAFE_URLS_PER_SITEMAP = 45000;

    const outFiles = [
        {
            sitemapPath: path.join(__dirname, 'sitemap.xml'),
            imagesPath: path.join(__dirname, 'sitemap-images.xml')
        },
        {
            sitemapPath: path.join(publicDir, 'sitemap.xml'),
            imagesPath: path.join(publicDir, 'sitemap-images.xml')
        }
    ];

    const streamPromises = [];

    outFiles.forEach(({ sitemapPath, imagesPath }) => {
        const sitemapStream = fs.createWriteStream(sitemapPath, { encoding: 'utf-8' });
        sitemapStream.write('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n');

        let writtenUrlCount = 0;
        const writtenUrlsSet = new Set();

        const writeUrl = (url, lastmod, changefreq, priority) => {
            if (writtenUrlCount >= MAX_SAFE_URLS_PER_SITEMAP || writtenUrlsSet.has(url)) return false;
            writtenUrlsSet.add(url);
            sitemapStream.write(`    <url>\n        <loc>${escapeXmlRaw(url)}</loc>\n        <lastmod>${safeIsoDate(lastmod, TODAY)}</lastmod>\n        <changefreq>${changefreq}</changefreq>\n        <priority>${priority}</priority>\n    </url>\n`);
            writtenUrlCount++;
            return true;
        };

        // Ghi các trang tĩnh (100% HTTP 200 OK)
        uniqueStaticPages.forEach(p => {
            writeUrl(`${BASE_URL}${p}`, TODAY, p === '/' ? 'daily' : 'weekly', p === '/' ? '1.0' : '0.8');
        });

        const imagesStream = fs.createWriteStream(imagesPath, { encoding: 'utf-8' });
        imagesStream.write('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"\n        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n');

        let imageCount = 0;

        // 1. Ưu tiên ghi toàn bộ URL trang thông tin phim /phim/:slug (100% HTTP 200 OK Canonical, không bao giờ 301)
        movies.forEach(movie => {
            const slug = movie.slug;
            const name = escapeXml(movie.name || slug);
            const detailUrl = `${BASE_URL}/phim/${encodeURIComponent(slug)}`;

            writeUrl(detailUrl, movie.updated_at || TODAY, 'daily', '0.9');

            const thumb = getCleanImageUrl(movie.thumb_url);
            const poster = getCleanImageUrl(movie.poster_url);

            let imgs = '';
            if (thumb) {
                imgs += `\n        <image:image><image:loc>${escapeXmlRaw(thumb)}</image:loc><image:title>${name}</image:title></image:image>`;
            }
            if (poster && poster !== thumb) {
                imgs += `\n        <image:image><image:loc>${escapeXmlRaw(poster)}</image:loc><image:title>${name} - Poster</image:title></image:image>`;
            }

            if (imgs && imageCount < MAX_SAFE_URLS_PER_SITEMAP) {
                imageCount++;
                imagesStream.write(`    <url>\n        <loc>${escapeXmlRaw(detailUrl)}</loc>${imgs}\n    </url>\n`);
            }
        });

        // 2. Ghi các URL xem phim trực tiếp ĐÃ XÁC ĐỊNH RÕ ĐỊNH DẠNG CANONICAL 200 OK (/full, /tap-1, /full-song-ngu, /tap-N-song-ngu)
        movies.forEach(movie => {
            if (writtenUrlCount >= MAX_SAFE_URLS_PER_SITEMAP) return;
            const slug = movie.slug;
            const encodedSlug = encodeURIComponent(slug);
            const lastmod = safeIsoDate(movie.updated_at, TODAY);

            if (typeof movie.isSingle === 'boolean') {
                const canonicalWatchUrl = movie.isSingle
                    ? `${BASE_URL}/xem-phim/${encodedSlug}/full`
                    : `${BASE_URL}/xem-phim/${encodedSlug}/tap-1`;
                writeUrl(canonicalWatchUrl, lastmod, 'daily', '0.85');
            }

            if (movie.isBilingual) {
                if (movie.isSingle) {
                    writeUrl(`${BASE_URL}/xem-phim/${encodedSlug}/full-song-ngu`, lastmod, 'daily', '0.85');
                } else {
                    const maxEp = Math.max(1, Math.min(movie.episodeCount || 1, 250));
                    for (let ep = 1; ep <= maxEp; ep++) {
                        if (writtenUrlCount >= MAX_SAFE_URLS_PER_SITEMAP) break;
                        writeUrl(`${BASE_URL}/xem-phim/${encodedSlug}/tap-${ep}-song-ngu`, lastmod, 'daily', ep === 1 ? '0.85' : '0.75');
                    }
                }
            }
        });

        sitemapStream.write('</urlset>');
        imagesStream.write('</urlset>');

        streamPromises.push(
            finishStream(sitemapStream).then(() => {
                console.log(`📄 Đã tạo file: ${sitemapPath} (Tổng ${writtenUrlCount} URLs chuẩn HTTP 200 OK — dưới ngưỡng 50.000 của Google)`);
            }),
            finishStream(imagesStream).then(() => {
                console.log(`🖼️ Đã tạo file: ${imagesPath} (Tổng ${imageCount} ảnh)`);
            })
        );
    });

    await Promise.all(streamPromises);

    // 4. KÍCH HOẠT INDEXNOW PROTOCOL TRỰC TIẾP CHO TOP 500 PHIM MỚI NHẤT (Chỉ gửi URL trang 200 OK, không gửi URL .xml hay link 301)
    if (!isOfflineBuild) {
        try {
            const topMovies = movies.slice(0, 500);
            const indexNowUrls = [
                `${BASE_URL}/`,
                `${BASE_URL}/danh-sach`,
                `${BASE_URL}/phim-song-ngu`,
                `${BASE_URL}/phim-ngan`,
                `${BASE_URL}/reels`,
                `${BASE_URL}/categories`,
                `${BASE_URL}/phim-theo-quoc-gia`
            ];
            topMovies.forEach(m => {
                const enc = encodeURIComponent(m.slug);
                indexNowUrls.push(`${BASE_URL}/phim/${enc}`);
                if (typeof m.isSingle === 'boolean') {
                    indexNowUrls.push(m.isSingle ? `${BASE_URL}/xem-phim/${enc}/full` : `${BASE_URL}/xem-phim/${enc}/tap-1`);
                }
            });

            console.log(`\n⚡ Đang gửi ${indexNowUrls.length} URLs mới nhất tới IndexNow (Bing, Yandex, Seznam, Naver)...`);
            const inRes = await submitUrlsToIndexNow(indexNowUrls);
            console.log(`✅ IndexNow phản hồi: ${inRes.message || 'OK'}`);
        } catch (inErr) {
            console.warn('IndexNow notice:', inErr.message);
        }
    }

    console.log(`\n✨ TOÀN BỘ SITEMAP CHO APHIM SUPER ĐÃ HOÀN TẤT THÀNH CÔNG!`);
})().catch(err => {
    console.error('Lỗi nghiêm trọng khi tạo sitemap:', err);
    process.exit(1);
});
