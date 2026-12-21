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

function isLikelyThumbUrl(url) {
    return /(?:[-_/]thumb(?:nail)?(?:[-_.]|$))/i.test(String(url || ''));
}

function shouldUpgradePosterUrl(existingPoster, existingThumb, candidatePoster, candidateThumb) {
    if (!candidatePoster) return false;
    if (!existingPoster) return true;
    if (candidatePoster === existingPoster) return false;
    if (isLikelyThumbUrl(existingPoster) && !isLikelyThumbUrl(candidatePoster)) return true;
    if (existingPoster === existingThumb && candidatePoster !== candidateThumb && !isLikelyThumbUrl(candidatePoster)) {
        return true;
    }
    return false;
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

    // 3. NguonC Main List (Dự phòng thêm kho phim phong phú — lưu ý NguonC đảo ngược: thumb_url là poster dọc, poster_url là ảnh ngang)
    for (let p = 1; p <= 250; p++) {
        targets.push({
            url: `https://phim.nguonc.com/api/films/phim-moi-cap-nhat?page=${p}`,
            source: 'nguonc',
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
                                const rawPoster = target.source === 'nguonc'
                                    ? getCleanImageUrl(m.thumb_url || '')
                                    : getCleanImageUrl(m.poster_url || '');
                                const rawThumb = target.source === 'nguonc'
                                    ? getCleanImageUrl(m.poster_url || '')
                                    : getCleanImageUrl(m.thumb_url || '');
                                const poster = rawPoster || rawThumb;
                                const thumb = rawThumb || rawPoster;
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
                                    if (shouldUpgradePosterUrl(existing.poster_url, existing.thumb_url, rawPoster, rawThumb)) {
                                        existing.poster_url = rawPoster;
                                    } else if (!existing.poster_url && poster) {
                                        existing.poster_url = poster;
                                    }
                                    if (rawThumb && (!existing.thumb_url || (existing.thumb_url === existing.poster_url && rawThumb !== existing.poster_url))) {
                                        existing.thumb_url = rawThumb;
                                    } else if (!existing.thumb_url && thumb) {
                                        existing.thumb_url = thumb;
                                    }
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
    const movies = Array.from(uniqueMoviesMap.values()).sort((a, b) => {
        const modA = safeIsoDate(a.updated_at, '');
        const modB = safeIsoDate(b.updated_at, '');
        if (modB !== modA) return modB.localeCompare(modA);
        return (a.slug || '').localeCompare(b.slug || '');
    });
    console.log(`\n🎉 HOÀN TẤT THU THẬP! Tổng cộng: ${movies.length} bộ phim độc nhất.`);

    // 12 Viral Topic Hubs chuẩn đồng bộ 100% với routes/seo.routes.js & server.js
    const viralTopics = [
        'hot-ran-ran',
        'chua-lanh-tam-hon',
        'thanh-xuan-vuon-truong',
        'cay-hoai-khong-chan',
        'chuyen-the-tu-van-hoc',
        'co-trang-huyen-huyen',
        'dam-my-bl',
        'bach-hop-gl',
        'phim-4k-sieu-net',
        'kinh-di-am-anh',
        'chieu-rap-bom-tan',
        'xuyen-khong-trong-sinh'
    ];

    // Thư mục xuất file
    const publicDir = path.join(__dirname, 'public');
    if (!fs.existsSync(publicDir)) {
        fs.mkdirSync(publicDir, { recursive: true });
    }

    // 🛡️ GIỚI HẠN SHARD SIÊU TỐC CHO GOOGLEBOT: Tối đa 2,500 URL/file (~300–800 KB, <200ms crawl)
    const MAX_URLS_PER_SITEMAP = 2500;

    // Tính số lượng shard thực tế khớp 100% với routes/seo.routes.js
    const singleMovies = movies.filter(m => m.isSingle === true);
    const seriesAndOtherMovies = movies.filter(m => m.isSingle !== true);
    const confirmedSeriesMovies = movies.filter(m => m.isSingle === false);

    let singleUrlCount = 0;
    for (const m of singleMovies) {
        singleUrlCount += 2; // /phim/:slug + /xem-phim/:slug/full
        if (m.isBilingual) singleUrlCount += 1;
    }

    let seriesUrlCount = 0;
    for (const m of seriesAndOtherMovies) {
        seriesUrlCount += 1; // /phim/:slug
        if (m.isSingle === false) {
            seriesUrlCount += 1; // /xem-phim/:slug/tap-1
            if (m.isBilingual) seriesUrlCount += 1;
        }
    }

    let episodeUrlCount = 0;
    for (const m of confirmedSeriesMovies) {
        const maxEp = Math.min(Number(m.episodeCount || 0), 250);
        if (maxEp >= 2) {
            episodeUrlCount += (maxEp - 1) * (m.isBilingual ? 2 : 1);
        }
    }

    const imageMovies = movies.filter(m => getCleanImageUrl(m.poster_url) || getCleanImageUrl(m.thumb_url));
    const singleShards = Math.max(1, Math.ceil(singleUrlCount / MAX_URLS_PER_SITEMAP));
    const seriesShards = Math.max(1, Math.ceil(seriesUrlCount / MAX_URLS_PER_SITEMAP));
    const episodeShards = Math.max(1, Math.ceil(episodeUrlCount / MAX_URLS_PER_SITEMAP));
    const imageShards = Math.max(1, Math.ceil(imageMovies.length / MAX_URLS_PER_SITEMAP));

    // Xây dựng Master <sitemapindex> gọn nhẹ (~6 KB thay vì file monolithic 9 MB)
    const indexEntries = [
        { loc: `${BASE_URL}/sitemap-main.xml`, lastmod: TODAY },
        { loc: `${BASE_URL}/sitemap-categories.xml`, lastmod: TODAY },
        { loc: `${BASE_URL}/sitemap-topics.xml`, lastmod: TODAY }
    ];
    for (let i = 1; i <= singleShards; i++) {
        indexEntries.push({ loc: `${BASE_URL}/sitemap-movies-single-${i}.xml`, lastmod: TODAY });
    }
    for (let i = 1; i <= seriesShards; i++) {
        indexEntries.push({ loc: `${BASE_URL}/sitemap-movies-series-${i}.xml`, lastmod: TODAY });
    }
    for (let i = 1; i <= episodeShards; i++) {
        indexEntries.push({ loc: `${BASE_URL}/sitemap-episodes-series-${i}.xml`, lastmod: TODAY });
    }
    for (let i = 1; i <= imageShards; i++) {
        indexEntries.push({ loc: `${BASE_URL}/sitemap-images-${i}.xml`, lastmod: TODAY });
    }
    indexEntries.push(
        { loc: `${BASE_URL}/sitemap-reels.xml`, lastmod: TODAY },
        { loc: `${BASE_URL}/sitemap-phim-ngan.xml`, lastmod: TODAY }
    );

    const indexXml = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        ...indexEntries.map(sm => `  <sitemap>\n    <loc>${escapeXmlRaw(sm.loc)}</loc>\n    <lastmod>${sm.lastmod}</lastmod>\n  </sitemap>`),
        '</sitemapindex>'
    ].join('\n');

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
        fs.writeFileSync(sitemapPath, indexXml, 'utf-8');
        console.log(`📄 Đã tạo Master Sitemap Index gọn nhẹ: ${sitemapPath} (${indexEntries.length} child sitemaps, ${Buffer.byteLength(indexXml, 'utf8')} bytes)`);

        const imagesStream = fs.createWriteStream(imagesPath, { encoding: 'utf-8' });
        imagesStream.write('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"\n        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n');

        let imageCount = 0;
        for (const movie of imageMovies) {
            if (imageCount >= MAX_URLS_PER_SITEMAP) break;
            const slug = movie.slug;
            const name = escapeXml(movie.name || slug);
            const detailUrl = `${BASE_URL}/phim/${encodeURIComponent(slug)}`;
            const poster = getCleanImageUrl(movie.poster_url);
            const thumb = getCleanImageUrl(movie.thumb_url);
            const primaryImg = poster || thumb;

            let imgs = '';
            if (primaryImg) {
                imgs += `\n        <image:image><image:loc>${escapeXmlRaw(primaryImg)}</image:loc><image:title>${name}</image:title></image:image>`;
            }
            if (thumb && thumb !== primaryImg) {
                imgs += `\n        <image:image><image:loc>${escapeXmlRaw(thumb)}</image:loc><image:title>${name} - Thumbnail</image:title></image:image>`;
            }

            if (imgs) {
                imageCount++;
                imagesStream.write(`    <url>\n        <loc>${escapeXmlRaw(detailUrl)}</loc>${imgs}\n    </url>\n`);
            }
        }

        imagesStream.write('</urlset>');

        streamPromises.push(
            finishStream(imagesStream).then(() => {
                console.log(`🖼️ Đã tạo file ảnh shard 1: ${imagesPath} (Tổng ${imageCount} phim mới nhất <= ${MAX_URLS_PER_SITEMAP} URLs)`);
            })
        );
    });

    await Promise.all(streamPromises);

    // 4. KÍCH HOẠT INDEXNOW PROTOCOL TRỰC TIẾP CHO CLEAN HUBS & TOP 500 PHIM MỚI NHẤT
    if (!isOfflineBuild) {
        try {
            const topMovies = movies.slice(0, 500);
            const indexNowUrls = [
                `${BASE_URL}/`,
                `${BASE_URL}/phim-moi-cap-nhat`,
                `${BASE_URL}/phim-bo`,
                `${BASE_URL}/phim-le`,
                `${BASE_URL}/phim-chieu-rap`,
                `${BASE_URL}/phim-hot`,
                `${BASE_URL}/phim-vietsub`,
                `${BASE_URL}/phim-thuyet-minh`,
                `${BASE_URL}/phim-long-tieng`,
                `${BASE_URL}/hoat-hinh`,
                `${BASE_URL}/tv-shows`,
                `${BASE_URL}/phim-song-ngu`,
                `${BASE_URL}/az-list`,
                `${BASE_URL}/the-loai`,
                `${BASE_URL}/quoc-gia`,
                `${BASE_URL}/nam-phat-hanh`,
                `${BASE_URL}/nam-phat-hanh/2027`,
                `${BASE_URL}/nam-phat-hanh/2026`,
                `${BASE_URL}/chu-de`,
                ...viralTopics.map(t => `${BASE_URL}/chu-de/${encodeURIComponent(t)}`),
                `${BASE_URL}/phim-ngan`,
                `${BASE_URL}/reels`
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
