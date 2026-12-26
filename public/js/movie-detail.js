// Movie Detail Page Script
// --- Anti-FOUC CSS injection (Mobile layout jump fix — skip hiding when SSR window.initialMovie is already present) ---
if (!document.getElementById('anti-fouc-style') && !window.initialMovie) {
    const style = document.createElement('style');
    style.id = 'anti-fouc-style';
    style.innerHTML = `
        @media (max-width: 1023px) {
            .movie-content-zone {
                opacity: 0;
                visibility: hidden;
                transition: opacity 0.2s ease-out, visibility 0.2s ease-out;
            }
            .movie-content-zone.loaded {
                opacity: 1;
                visibility: visible;
            }
        }
    `;
    document.head.appendChild(style);
}

// Host-aware small image resizer (#55): i0.wp.com for phimimg/oncdn/ophim, wsrv.nl for ibyteimg/nguonc, native w500/w185 for TMDB
function _aphimRawOriginUrl(rawUrl) {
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

function _aphimDetailThumbUrl(rawUrl, width = 360, quality = 82) {
    const direct = _aphimRawOriginUrl(rawUrl);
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

function _aphimApplyHeroSrc(imgEl, url, wrapEl) {
    if (!imgEl || !url) return;
    if (wrapEl) wrapEl.classList.remove('is-vertical-bg');
    const pic = (imgEl.parentElement && imgEl.parentElement.tagName === 'PICTURE') ? imgEl.parentElement : null;
    if (url.includes('image.tmdb.org/t/p/')) {
        const bOrig = url.replace(/\/t\/p\/(original|w\d+)\//, '/t/p/original/');
        const b1280 = url.replace(/\/t\/p\/(original|w\d+)\//, '/t/p/w1280/');
        const b780 = url.replace(/\/t\/p\/(original|w\d+)\//, '/t/p/w780/');
        const curMobSrc = pic ? pic.querySelector('#movieHeroSrcMobile') : null;
        const curUrl = (curMobSrc && curMobSrc.getAttribute('srcset')) || imgEl.currentSrc || imgEl.getAttribute('src') || '';
        const curFile = curUrl.split('?')[0].split('/').pop();
        const nextFile = b1280.split('?')[0].split('/').pop();
        if (curMobSrc && curFile && nextFile && curFile === nextFile) return;
        if (pic) {
            const setSource = (id, media, srcset) => {
                let s = pic.querySelector(`#${id}`);
                if (!s) {
                    s = document.createElement('source');
                    s.id = id;
                    pic.insertBefore(s, imgEl);
                }
                s.media = media;
                s.srcset = srcset;
            };
            setSource('movieHeroSrcMobile', '(max-width: 767px)', b1280);
            setSource('movieHeroSrcTablet', '(max-width: 1440px)', b1280);
            setSource('movieHeroSrcDesktop', '(min-width: 1441px)', bOrig);
            imgEl.removeAttribute('srcset');
            imgEl.removeAttribute('sizes');
            imgEl.dataset.fallback = b1280;
            const vw = window.innerWidth || 1280;
            imgEl.src = vw <= 1440 ? b1280 : bOrig;
        } else {
            imgEl.dataset.fallback = b1280;
            imgEl.setAttribute('srcset', `${b1280} 1280w, ${bOrig} 1920w`);
            imgEl.setAttribute('sizes', '(max-width: 1440px) 1280px, 100vw');
            const vw = window.innerWidth || 1280;
            imgEl.src = vw <= 1440 ? b1280 : bOrig;
        }
    } else {
        if (pic) pic.querySelectorAll('source').forEach(s => s.remove());
        imgEl.removeAttribute('srcset');
        imgEl.dataset.fallback = url;
        imgEl.src = url;
    }
}

window.__aphimTmdbImagesCache = window.__aphimTmdbImagesCache || new Map();
function _aphimFetchTmdbImagesOnce(tmdbType, tmdbId) {
    if (!tmdbId) return Promise.resolve([]);
    const key = `${tmdbType}:${tmdbId}`;
    if (window.__aphimTmdbImagesCache.has(key)) return window.__aphimTmdbImagesCache.get(key);
    const p = fetch(`/api/tmdb/${tmdbType}/${tmdbId}/images`)
        .then(r => (r.ok ? r.json() : null))
        .then(data => (data && Array.isArray(data.backdrops) ? data.backdrops : []))
        .catch(() => []);
    window.__aphimTmdbImagesCache.set(key, p);
    return p;
}

if (typeof window.openLightbox === 'undefined') {
    window.openLightbox = function (images, index) {
        if (!images || images.length === 0) return;
        let current = index || 0;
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
        btnClose.onclick = () => { if (document.body.contains(overlay)) document.body.removeChild(overlay); };
        overlay.onclick = (e) => { if (e.target === overlay) { if (document.body.contains(overlay)) document.body.removeChild(overlay); } };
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

// ⚡ Cầu nối dữ liệu tức thì: Lưu trữ thông tin phim và tập phim vào sessionStorage để trang /xem-phim dùng ngay trong 0ms
function savePreloadedMovieData(movie) {
    if (!movie || !movie.slug) return;
    try {
        let existingPreloaded = null;
        try {
            const raw = sessionStorage.getItem('aphim_preloaded_movie_' + movie.slug);
            if (raw) existingPreloaded = JSON.parse(raw);
        } catch (e) { }

        const hasStreamLinks = (epList) => {
            if (!epList || !Array.isArray(epList)) return false;
            return epList.some(s => (s.server_data || []).some(ep => Boolean(ep.link_m3u8 || ep.link_embed)));
        };

        let finalEpisodes = movie.episodes || [];
        if (!hasStreamLinks(finalEpisodes) && existingPreloaded && hasStreamLinks(existingPreloaded.episodes)) {
            finalEpisodes = existingPreloaded.episodes;
        }

        const payload = {
            name: movie.name || '',
            origin_name: movie.origin_name || '',
            slug: movie.slug,
            year: movie.year || '',
            thumb_url: movie.thumb_url || movie.poster_url || '',
            poster_url: movie.poster_url || movie.thumb_url || '',
            content: movie.content || '',
            type: movie.type || 'single',
            status: movie.status || 'completed',
            time: movie.time || '',
            quality: movie.quality || 'HD',
            lang: movie.lang || 'Vietsub',
            episode_current: movie.episode_current || '',
            episode_total: movie.episode_total || '',
            category: movie.category || [],
            country: movie.country || [],
            actor: movie.actor || [],
            director: movie.director || [],
            episodes: finalEpisodes,
            tmdb: movie.tmdb || {},
            imdb: movie.imdb || {},
            saved_at: Date.now()
        };
        sessionStorage.setItem('aphim_preloaded_movie_' + movie.slug, JSON.stringify(payload));
        sessionStorage.setItem('aphim_last_preloaded_slug', movie.slug);
    } catch (e) {
        console.warn('⚠️ [Preload] Không thể lưu sessionStorage:', e.message);
    }
}
window.savePreloadedMovieData = savePreloadedMovieData;

let currentMovie = null;

document.addEventListener('DOMContentLoaded', async function () {
    const urlParams = new URLSearchParams(window.location.search);
    let slug = urlParams.get('slug');

    const pathname = window.location.pathname.toLowerCase();
    if (!slug && (pathname.startsWith('/phim/') || pathname.startsWith('/movie/'))) {
        const parts = window.location.pathname.split('/').filter(Boolean);
        if (parts.length >= 2 && !parts[1].endsWith('.html')) {
            slug = parts[1];
        }
    }

    if (!slug && window.initialMovie && window.initialMovie.slug) {
        slug = window.initialMovie.slug;
    }

    if (!slug) {
        console.warn('[MovieDetail] No slug provided, staying on current page.');
        return;
    }

    try {
        sessionStorage.setItem('aphim_last_viewed_slug', slug);
    } catch (e) { }

    await loadMovieDetail(slug);

    // 🎬 Lightweight CSS/SVG hover micro-motion on Watch Now button (zero Lottie bundle cost)
    const watchNowBtn = document.getElementById('watchNowBtn');
    if (watchNowBtn) {
        const playSvg = watchNowBtn.querySelector('svg');
        if (playSvg) {
            playSvg.style.transition = 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)';
            watchNowBtn.addEventListener('pointerenter', () => { playSvg.style.transform = 'translateX(2px) scale(1.12)'; }, { passive: true });
            watchNowBtn.addEventListener('pointerleave', () => { playSvg.style.transform = ''; }, { passive: true });
        }
    }
});

function _aphimDetailNotify(msg, type = 'info') {
    if (typeof window.showToast === 'function') {
        window.showToast(msg, type);
        return;
    }
    if (typeof showMovieDetailToast === 'function') {
        showMovieDetailToast(msg, type === 'success');
        return;
    }
    if (typeof window.showMessage === 'function') {
        window.showMessage(msg, type);
        return;
    }
    console.info('[APhim Detail]', msg);
}

// 🎬 Helper: Tự động tra cứu phim từ TMDB nếu OPhim/NguonC chưa có (tự động 100% cho phim đang chiếu rạp mới)
async function fetchDynamicMovieFromTMDB(slug) {
    // 1. Kiểm tra trước từ danh sách phim rạp trực tiếp của MoMo Cinema
    try {
        const cinemaRes = await fetch('/api/movies/cinema-hot');
        if (cinemaRes.ok) {
            const cinemaData = await cinemaRes.json();
            if (cinemaData && cinemaData.items && Array.isArray(cinemaData.items)) {
                const found = cinemaData.items.find(m => m.slug === slug || m.slug.includes(slug) || slug.includes(m.slug));
                if (found) {
                    const releaseYear = (found.release_date || '').split('-')[0] || new Date().getFullYear();
                    return {
                        slug: found.slug || slug,
                        name: found.name,
                        origin_name: found.origin_name || found.name,
                        year: Number(releaseYear) || new Date().getFullYear(),
                        quality: 'Chiếu Rạp',
                        lang: 'Vietsub',
                        episode_current: 'Chiếu Rạp',
                        episode_total: '1',
                        status: 'trailer',
                        time: found.duration || 'Chiếu Rạp',
                        content: found.synopsis || `Phim điện ảnh ${found.name} hiện đang được công chiếu tại các cụm rạp trên toàn quốc (CGV, Lotte, BHD, Galaxy, Beta). Trang sẽ sớm cập nhật bản đẹp cho bạn thưởng thức.`,
                        thumb_url: found.fallback_poster || found.poster,
                        poster_url: found.poster,
                        actor: [],
                        director: [],
                        category: [{ name: found.genres || 'Phim Chiếu Rạp', slug: 'phim-chieu-rap' }],
                        country: [{ name: 'Chiếu Rạp', slug: 'chieu-rap' }],
                        type: 'single',
                        trailer_url: found.trailer || '',
                        tmdb: null,
                        episodes: []
                    };
                }
            }
        }
    } catch (e) {
        console.warn('⚠️ Lỗi đối chiếu MoMo Cinema:', e.message);
    }

    // 2. Tra cứu TMDB nếu không có trong danh sách MoMo
    try {
        const queryText = (slug || '').replace(/-/g, ' ');
        const res = await fetch(`/api/tmdb/search/multi?query=${encodeURIComponent(queryText)}&language=vi-VN`);
        if (!res.ok) return null;
        const data = await res.json();
        if (data && data.results && data.results.length > 0) {
            const hit = data.results.find(r => r.poster_path) || data.results[0];
            const title = hit.title || hit.name || slug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
            const originalTitle = hit.original_title || hit.original_name || '';
            const year = (hit.release_date || hit.first_air_date || '').split('-')[0] || new Date().getFullYear();
            const posterUrl = hit.poster_path ? `https://image.tmdb.org/t/p/w500${hit.poster_path}` : '';
            const thumbUrl = hit.backdrop_path ? `https://image.tmdb.org/t/p/w1280${hit.backdrop_path}` : posterUrl;

            return {
                slug: slug,
                name: title,
                origin_name: originalTitle,
                year: Number(year) || new Date().getFullYear(),
                quality: 'Chiếu Rạp',
                lang: 'Vietsub',
                episode_current: 'Chiếu Rạp',
                episode_total: '1',
                status: 'trailer',
                time: 'Đang chiếu rạp',
                content: hit.overview || `Phim điện ảnh ${title} hiện đang được công chiếu tại các cụm rạp trên toàn quốc. Trang sẽ sớm cập nhật bản đẹp cho bạn thưởng thức.`,
                thumb_url: thumbUrl,
                poster_url: posterUrl,
                actor: [],
                director: [],
                category: [{ name: 'Phim Chiếu Rạp', slug: 'phim-chieu-rap' }],
                country: [{ name: hit.original_language === 'vi' ? 'Việt Nam' : 'Quốc tế', slug: hit.original_language === 'vi' ? 'viet-nam' : 'quoc-te' }],
                type: hit.media_type === 'tv' ? 'series' : 'single',
                trailer_url: '',
                tmdb: hit,
                episodes: []
            };
        }
    } catch (e) {
        console.warn('⚠️ Lỗi tra cứu tự động TMDB:', e.message);
    }
    return null;
}

// Load movie detail from API
async function loadMovieDetail(slug) {
    let ophimOk = false;

    // 1. Kiểm tra nếu có dữ liệu SSR từ server
    if (window.initialMovie && (window.initialMovie.slug === slug || !slug)) {
        currentMovie = window.initialMovie;
        if (window.initialEpisodes && window.initialEpisodes.length > 0) {
            currentMovie.episodes = window.initialEpisodes;
        }
        renderMovieDetail(currentMovie);
        if (currentMovie.episodes) renderEpisodes(currentMovie.episodes);
        savePreloadedMovieData(currentMovie);
        setupFavoriteButton();
        setupRatingSystem();
        loadRatingsAndComments(currentMovie.slug);
        if (typeof window._apInitComment === 'function') window._apInitComment();

        setTimeout(() => {
            document.querySelector('.movie-content-zone')?.classList.add('loaded');
        }, 50);

        ophimOk = true;

        // Fetch secondary servers in background: defer until idle when SSR already hydrated episodes cleanly
        const runBackgroundEpisodeUpsert = () => {
            movieAPI.getMovieDetail(slug).then(fullData => {
                const fetchedItem = fullData?.data?.item || fullData?.movie || fullData?.data?.movie;
                const fetchedEps = fetchedItem?.episodes || fullData?.episodes;
                if (fetchedEps && Array.isArray(fetchedEps) && fetchedEps.length > 0) {
                    const currentEps = Array.isArray(currentMovie.episodes) ? currentMovie.episodes : [];
                    // Chuẩn hóa khóa máy chủ và URL luồng phát để chống trùng (vd: .../3500kb/hls/index.m3u8 == .../index.m3u8)
                    const getServerKey = (s) => ((s && (s.original_server_name || s.server_name)) || '').trim().toLowerCase();
                    const normalizeStreamKey = (raw) => {
                        if (!raw || typeof raw !== 'string') return '';
                        const cleaned = raw.trim().replace(/\.(m3u8|mp4|webm|m4v|mov|mkv)\/+($|[?#])/i, '.$1$2');
                        if (!cleaned) return '';
                        try {
                            const u = new URL(cleaned, window.location.origin);
                            const path = u.pathname
                                .replace(/\/+/g, '/')
                                .replace(/\/\d+kb\/hls\/index\.m3u8$/i, '/index.m3u8')
                                .replace(/\/+$/, '')
                                .toLowerCase();
                            const sv = path.startsWith('/api/stream/') ? (u.searchParams.get('sv') || '') : '';
                            return `${u.hostname.toLowerCase()}${path}${sv ? `?sv=${sv}` : ''}`;
                        } catch (_) {
                            return cleaned.toLowerCase().replace(/\/\d+kb\/hls\/index\.m3u8$/i, '/index.m3u8').replace(/\/+$/, '');
                        }
                    };
                    const getServerUrlKeys = (s) => {
                        const keys = new Set();
                        if (!s || !Array.isArray(s.server_data)) return keys;
                        for (const ep of s.server_data) {
                            if (!ep) continue;
                            const k1 = normalizeStreamKey(ep.link_m3u8);
                            const k2 = normalizeStreamKey(ep.link_embed);
                            if (k1) keys.add(k1);
                            if (k2) keys.add(k2);
                        }
                        return keys;
                    };
                    const isUrlSubset = (candidateKeys, seenKeys) => {
                        if (!candidateKeys || candidateKeys.size === 0) return false;
                        for (const k of candidateKeys) {
                            if (!seenKeys.has(k)) return false;
                        }
                        return true;
                    };

                    // Map khóa -> server nhiều tập nhất trong fetchedEps
                    const keyToFetched = new Map();
                    for (const s of fetchedEps) {
                        const key = getServerKey(s);
                        if (!key) continue;
                        const prev = keyToFetched.get(key);
                        const prevCount = prev ? (prev.server_data || []).length : -1;
                        const newCount = (s.server_data || []).length;
                        if (newCount > prevCount) keyToFetched.set(key, s);
                    }

                    // 1. Giữ nguyên thứ tự SSR; nếu fetched có server trùng khóa và nhiều tập hơn thì lấy bản fetched
                    const merged = [];
                    const usedKeys = new Set();
                    const usedUrlKeys = new Set();
                    for (const s of currentEps) {
                        const key = getServerKey(s);
                        const better = key ? keyToFetched.get(key) : null;
                        const chosen = (better && (better.server_data || []).length > (s.server_data || []).length) ? better : s;
                        merged.push(chosen);
                        if (key) usedKeys.add(key);
                        getServerUrlKeys(chosen).forEach(k => usedUrlKeys.add(k));
                    }

                    // 2. Nối thêm các server chỉ có trong fetchedEps (không trùng khóa tên VÀ không trùng toàn bộ URL luồng phát)
                    for (const s of fetchedEps) {
                        const key = getServerKey(s);
                        if (key && usedKeys.has(key)) continue;
                        const sUrlKeys = getServerUrlKeys(s);
                        if (isUrlSubset(sUrlKeys, usedUrlKeys)) continue;
                        if (key) usedKeys.add(key);
                        sUrlKeys.forEach(k => usedUrlKeys.add(k));
                        merged.push(s);
                    }

                    const currentEpCount = currentEps.reduce((acc, s) => acc + (s.server_data?.length || 0), 0);
                    const mergedEpCount = merged.reduce((acc, s) => acc + (s.server_data?.length || 0), 0);

                    if (mergedEpCount > currentEpCount || merged.length > currentEps.length || currentEps.length === 0) {
                        currentMovie.episodes = merged;

                        // Cập nhật lại nội dung nếu trước đó là text giữ chỗ chiếu rạp
                        if (fetchedItem.content && (!currentMovie.content || currentMovie.content.includes('công chiếu tại các cụm rạp'))) {
                            currentMovie.content = fetchedItem.content;
                            const descEl = document.querySelector('.movie-description') || document.querySelector('#movieDescription');
                            if (descEl) descEl.innerHTML = currentMovie.content;
                        }

                        renderEpisodes(currentMovie.episodes);
                        if (typeof renderVersions === 'function') renderVersions(currentMovie);
                        if (typeof setupWatchButton === 'function') setupWatchButton(currentMovie);
                        savePreloadedMovieData(currentMovie);

                        // Đóng popup rạp nếu đang mở
                        const openModal = document.getElementById('cinemaNoticeModal');
                        if (openModal) openModal.remove();
                    }
                }
            }).catch(() => {});
        };

        const hasSsrEps = Array.isArray(currentMovie.episodes) && currentMovie.episodes.some(s => (s.server_data || []).length > 0);
        if (!hasSsrEps || currentMovie.is_cinema || currentMovie.chieu_rap) {
            runBackgroundEpisodeUpsert();
        } else if ('requestIdleCallback' in window) {
            requestIdleCallback(runBackgroundEpisodeUpsert, { timeout: 2000 });
        } else {
            setTimeout(runBackgroundEpisodeUpsert, 1200);
        }
        return;
    }

    // 2. Thử fetch từ API OPhim
    try {
        const response = await movieAPI.getMovieDetail(slug);
        const movieItem = response?.data?.item || response?.movie || response?.data?.movie;

        if (response && (response.status === 'success' || response.status === true || response.status) && movieItem) {
            currentMovie = movieItem;
            if (!currentMovie.episodes && response.episodes) {
                currentMovie.episodes = response.episodes;
            }
            renderMovieDetail(currentMovie);
            renderEpisodes(currentMovie.episodes || []);
            savePreloadedMovieData(currentMovie);
            setupFavoriteButton();
            setupRatingSystem();
            loadRatingsAndComments(slug);
            if (typeof window._apInitComment === 'function') window._apInitComment();

            setTimeout(() => {
                document.querySelector('.movie-content-zone')?.classList.add('loaded');
            }, 50);

            ophimOk = true;
        }
    } catch (error) {
        console.warn('⚠️ [Detail] OPhim không có, thử nguồn phụ...');
    }

    // 3. Nếu OPhim không có, tự động tra cứu nguồn phụ (PhimAPI / NguonC)
    if (!ophimOk) {
        const secondary = await getSecondaryEpisodes(slug);
        if (secondary && secondary.status && secondary.movie) {
            currentMovie = {
                ...secondary.movie,
                slug: slug,
                episodes: secondary.episodes || []
            };
            renderMovieDetail(currentMovie);
            renderEpisodes(currentMovie.episodes || []);
            savePreloadedMovieData(currentMovie);
            setupFavoriteButton();
            setupRatingSystem();
            loadRatingsAndComments(slug);
            ophimOk = true;

            setTimeout(() => {
                document.querySelector('.movie-content-zone')?.classList.add('loaded');
            }, 50);
        }
    }

    // 4. Nếu cả OPhim và nguồn phụ đều chưa có (Phim mới đang chiếu rạp) -> Tự động kéo TMDB
    if (!ophimOk) {
        const tmdbMovie = await fetchDynamicMovieFromTMDB(slug);
        if (tmdbMovie) {
            currentMovie = tmdbMovie;
            renderMovieDetail(currentMovie);
            savePreloadedMovieData(currentMovie);
            setupFavoriteButton();
            setupRatingSystem();
            loadRatingsAndComments(slug);
            ophimOk = true;

            setTimeout(() => {
                document.querySelector('.movie-content-zone')?.classList.add('loaded');
            }, 50);
        } else {
            showError('Phim này chưa có nguồn phát — vui lòng thử lại sau');
        }
    }
}

// 🔄 Helper fetch nguồn phụ thông minh: Thử proxy server-side trước, nếu fail thì gọi thẳng phimapi.com (có CORS)
async function getSecondaryEpisodes(slug) {
    let proxyUrl = `/api/vsmov/${encodeURIComponent(slug)}`;

    try {
        const res = await fetch(proxyUrl);
        if (res.ok) {
            const data = await res.json();
            if (data.status && data.episodes && data.episodes.length > 0) {
                return data;
            }
        }
    } catch (e) {
        console.warn('⚠️ Proxy fetch failed, trying direct phimapi.com:', e.message);
    }

    try {
        const directUrl = `https://phimapi.com/phim/${encodeURIComponent(slug)}`;
        const res = await fetch(directUrl);
        if (res.ok) {
            const json = await res.json();
            if (json && json.episodes && json.episodes.length > 0) {
                return {
                    status: true,
                    source: 'phimapi.com',
                    episodes: json.episodes,
                    movie: json.movie || null
                };
            }
        }
    } catch (e) { }

    try {
        const nguonCUrl = `https://phim.nguonc.com/api/film/${encodeURIComponent(slug)}`;
        const res = await fetch(nguonCUrl).catch(() => null);
        if (res && res.ok) {
            const json = await res.json();
            if (json && json.status === 'success' && json.movie && json.movie.episodes) {
                const mappedEps = json.movie.episodes.map(s => ({
                    server_name: s.server_name || 'Vietsub',
                    server_data: (s.items || []).map(it => ({
                        name: it.name && !it.name.toLowerCase().includes('tập') ? `Tập ${it.name}` : (it.name || 'Tập 1'),
                        slug: it.slug || `tap-${it.name}`,
                        link_embed: it.embed || '',
                        link_m3u8: it.m3u8 || ''
                    }))
                }));
                return {
                    status: true,
                    source: 'nguonc.com',
                    episodes: mappedEps,
                    movie: {
                        name: json.movie.name,
                        origin_name: json.movie.original_name,
                        // NguonC returns portrait 2:3 in thumb_url and landscape in poster_url (opposite of PhimAPI)
                        thumb_url: json.movie.poster_url || json.movie.thumb_url,
                        poster_url: json.movie.thumb_url || json.movie.poster_url,
                        content: json.movie.description,
                        quality: json.movie.quality,
                        lang: json.movie.language
                    }
                };
            }
        }
    } catch (e) {
        console.warn('⚠️ Direct NguonC fetch failed:', e.message);
    }

    return null;
}

// 🔄 Fetch và merge các server phụ
async function fetchAndMergeSecondaryServersDetail(slug, isPrimary = false) {
    try {
        const data = await getSecondaryEpisodes(slug);

        if (!data || !data.status || !data.episodes || data.episodes.length === 0) {
            console.warn('⚠️ [Detail] Không có dữ liệu nguồn phụ');
            if (isPrimary) showError('Phim này chưa có nguồn phát — vui lòng thử lại sau');
            return;
        }

        // ── CASE 1: OPhim thất bại → dùng nguồn phụ làm nguồn chính ─────────────
        if (isPrimary) {
            const meta = data.movie || {};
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
                episodes: data.episodes.map((s, idx) => ({
                    ...s,
                    original_server_name: s.original_server_name || s.server_name,
                    server_name: `Nguồn ${idx + 1}`
                }))
            };

            console.log('✅ [Detail] Dùng nguồn phụ làm nguồn chính:', currentMovie.name);
            renderMovieDetail(currentMovie);
            renderEpisodes(currentMovie.episodes);
            savePreloadedMovieData(currentMovie);
            setupFavoriteButton();
            setupRatingSystem();
            loadRatingsAndComments(slug);
            setTimeout(() => {
                document.querySelector('.movie-content-zone')?.classList.add('loaded');
            }, 50);
            return;
        }

        // ── CASE 2: OPhim OK → Đã được gộp tự động bởi api.js ────────────
        if (!isPrimary) {
            console.log('✅ [Detail] OPhim OK, dữ liệu nguồn phụ đã được api.js gộp tự động.');
            return;
        }
    } catch (err) {
        console.warn('⚠️ [Detail] Nguồn phụ thất bại:', err.message);
        if (isPrimary) showError('Đã xảy ra lỗi khi tải thông tin phim');
    }
}


// Render movie detail
function renderMovieDetail(movie) {
    // 🚀 INJECT DYNAMIC SEO - Overrides meta, title & schema
    if (typeof SEO !== 'undefined') {
        SEO.updateMovieSEO(movie);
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
            const cleanName = String(movie.name || '').replace(/\s+/g, ' ').trim();
            const suffix = ' - APhim';
            const candidates = [
                `Xem Phim ${cleanName} Full HD${suffix}`,
                `Xem Phim ${cleanName}${suffix}`
            ];
            let nextTitle = candidates.find(c => c.length <= 65);
            if (!nextTitle) {
                const prefix = 'Xem Phim ';
                const maxNameLen = Math.max(8, 65 - prefix.length - suffix.length);
                const cut = cleanName.slice(0, maxNameLen);
                const lastSpace = cut.lastIndexOf(' ');
                const shortName = (lastSpace > Math.floor(maxNameLen * 0.5) ? cut.slice(0, lastSpace) : cut).trim();
                nextTitle = `${prefix}${shortName}${suffix}`;
            }
            document.title = nextTitle.length <= 65 ? nextTitle : nextTitle.slice(0, 65).trim();
        }
    }

    // Update poster (host-aware w=480 with direct origin fallback)
    const posterImg = document.getElementById('movieDetailPoster') || document.querySelector('.aspect-\\[2\\/3\\] img');
    if (posterImg) {
        posterImg.style.opacity = '1';
        const rawPosterUrl = movie.poster_url || movie.thumb_url || '';
        const directPosterUrl = _aphimRawOriginUrl(rawPosterUrl);
        const targetPosterUrl = _aphimDetailThumbUrl(rawPosterUrl, 480, 85);
        const currentPosterSrc = posterImg.getAttribute('src') || '';
        const isPlaceholder = !currentPosterSrc || currentPosterSrc.startsWith('data:image/gif');
        const currentDirectPoster = _aphimRawOriginUrl(currentPosterSrc);
        const hasValidMoviePoster = !isPlaceholder && Boolean(
            (directPosterUrl && currentDirectPoster === directPosterUrl) ||
            (targetPosterUrl && currentPosterSrc === targetPosterUrl) ||
            (posterImg.complete && posterImg.naturalWidth > 0 && currentPosterSrc.includes(movie.slug))
        );

        posterImg.onerror = () => {
            posterImg.removeAttribute('srcset');
            if (!posterImg.dataset.directFallbackTried && directPosterUrl && posterImg.src !== directPosterUrl) {
                posterImg.dataset.directFallbackTried = '1';
                posterImg.src = directPosterUrl;
                return;
            }
            posterImg.onerror = null;
            posterImg.style.opacity = '1';
            if (movie.tmdb && movie.tmdb.id && typeof imageOptimizer !== 'undefined') {
                imageOptimizer.getTMDBImageUrl({
                    dataset: {
                        tmdbSlug: movie.slug,
                        tmdbId: movie.tmdb.id,
                        tmdbName: movie.name,
                        tmdbOriginName: movie.origin_name || '',
                        tmdbYear: movie.year,
                        tmdbType: 'poster',
                        tmdbMediaType: movie.tmdb.type || (movie.type === 'series' ? 'tv' : 'movie')
                    }
                }).then(url => {
                    if (url) {
                        posterImg.src = _aphimDetailThumbUrl(url, 480, 85);
                    } else if (movie.thumb_url) {
                        posterImg.src = _aphimDetailThumbUrl(movie.thumb_url, 480, 85);
                    }
                    posterImg.style.opacity = '1';
                }).catch(() => {
                    posterImg.style.opacity = '1';
                });
            } else if (movie.thumb_url) {
                posterImg.src = _aphimDetailThumbUrl(movie.thumb_url, 480, 85);
                posterImg.style.opacity = '1';
            }
        };

        const tryFetchTmdbPortraitPoster = () => {
            if (posterImg.dataset.tmdbPortraitTried) return;
            posterImg.dataset.tmdbPortraitTried = '1';
            if (movie.tmdb && movie.tmdb.id && typeof imageOptimizer !== 'undefined') {
                imageOptimizer.getTMDBImageUrl({
                    dataset: {
                        tmdbSlug: movie.slug,
                        tmdbId: movie.tmdb.id,
                        tmdbName: movie.name,
                        tmdbOriginName: movie.origin_name || '',
                        tmdbYear: movie.year,
                        tmdbType: 'poster',
                        tmdbMediaType: movie.tmdb.type || (movie.type === 'series' ? 'tv' : 'movie')
                    }
                }).then(url => {
                    if (url) {
                        posterImg.src = _aphimDetailThumbUrl(url, 480, 85);
                    }
                    posterImg.style.opacity = '1';
                }).catch(() => {
                    posterImg.style.opacity = '1';
                });
            }
        };

        // Guard: auto-heal horizontal 16:9 image loaded into portrait 2:3 poster slot (e.g., SofaFlix -thumb.webp duplicates)
        const handlePosterAspectCheck = () => {
            posterImg.style.opacity = '1';
            if (!posterImg.naturalWidth || !posterImg.naturalHeight) return;
            if (posterImg.naturalWidth > posterImg.naturalHeight * 1.15) {
                const curDirect = _aphimRawOriginUrl(posterImg.currentSrc || posterImg.src || '');
                const altRaw = movie.thumb_url || '';
                const altDirect = _aphimRawOriginUrl(altRaw);
                if (!posterImg.dataset.landscapeSwapTried && altDirect && altDirect !== curDirect) {
                    posterImg.dataset.landscapeSwapTried = '1';
                    posterImg.dataset.fallback = altDirect;
                    posterImg.src = _aphimDetailThumbUrl(altRaw, 480, 85);
                    return;
                }
                tryFetchTmdbPortraitPoster();
            }
        };

        posterImg.onload = handlePosterAspectCheck;
        if (posterImg.complete && posterImg.naturalWidth > 0) {
            handlePosterAspectCheck();
        }

        if ((isPlaceholder || !hasValidMoviePoster) && targetPosterUrl) {
            posterImg.dataset.fallback = directPosterUrl;
            posterImg.src = targetPosterUrl;
        } else {
            posterImg.style.opacity = '1';
        }
        posterImg.alt = `Xem Phim ${movie.name} (${movie.year}) Full HD Vietsub tại APhim`;
    }

    // Update hero background image (Full bleed sharp w1280/w780 backdrop image)
    const bgImg = document.getElementById('movieHeroBackdrop') || document.querySelector('.absolute.top-0 img');
    if (bgImg) {
        const wrap = document.querySelector('.movie-hero-backdrop-wrap');
        const handleBgAspectRatio = (imgElement) => {
            if (!wrap || !imgElement.naturalWidth || !imgElement.naturalHeight) return;
            if (imgElement.naturalHeight >= imgElement.naturalWidth) {
                imgElement.classList.remove('blur-xl', 'blur-2xl', 'lg:blur-2xl', 'lg:blur-3xl');
                wrap.classList.add('is-vertical-bg');
            } else {
                imgElement.classList.remove('blur-xl', 'blur-2xl', 'lg:blur-2xl', 'lg:blur-3xl');
                wrap.classList.remove('is-vertical-bg');
            }
        };

        const currentBgSrc = (bgImg.getAttribute('src') || '').trim();
        const hasValidSrc = currentBgSrc && !currentBgSrc.startsWith('data:image/gif') && !currentBgSrc.includes('placeholder');

        bgImg.onerror = () => {
            bgImg.removeAttribute('srcset');
            const fbDirect = bgImg.dataset.fallback;
            if (!bgImg.dataset.tried && fbDirect && bgImg.src !== fbDirect) {
                bgImg.dataset.tried = '1';
                bgImg.src = fbDirect;
                return;
            }
            bgImg.onerror = null;
            if (movie.poster_url) {
                const fallbackUrl = _aphimRawOriginUrl(movie.poster_url);
                if (fallbackUrl && bgImg.src !== fallbackUrl) {
                    bgImg.src = fallbackUrl;
                }
            }
        };

        if (bgImg.complete && bgImg.naturalWidth > 0) {
            handleBgAspectRatio(bgImg);
        } else {
            bgImg.addEventListener('load', () => handleBgAspectRatio(bgImg), { once: true });
        }

        if (!hasValidSrc) {
            const rawBackdrop = movie.backdrop_url || movie.thumb_url || movie.poster_url;
            const resolvedBd = _aphimRawOriginUrl(rawBackdrop);
            if (resolvedBd) {
                _aphimApplyHeroSrc(bgImg, resolvedBd, wrap);
            }
        }
    }

    // Update title — Sharp, crisp, compact typography matching target design
    const titleElement = document.querySelector('h1');
    if (titleElement) {
        titleElement.className = 'text-center lg:text-left w-full mb-2 lg:mb-4';
        titleElement.innerHTML = `
            <span class="block text-2xl sm:text-4xl lg:text-5xl cinematic-gold-title mb-1">${movie.name}</span>
            ${movie.origin_name ? `<span class="block text-sm sm:text-xl lg:text-2xl cinematic-sub-title">${movie.origin_name}</span>` : ''}
        `;
    }

    // ✅ Update breadcrumb — hiện tên phim thực thay vì hardcode và thêm danh mục
    const breadcrumb = document.getElementById('breadcrumb-movie-name');
    if (breadcrumb && movie) {
        if (movie.name) breadcrumb.textContent = movie.name;

        let categoryName = '';
        let categoryLink = '';

        // Xử lý breadcrumb thông minh: nhớ trang trước đó (referrer)
        const referrer = document.referrer;
        let refMatched = false;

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

        if (categoryName) {
            // Lưu lại state cho trang watch.html dùng
            sessionStorage.setItem('breadcrumbName', categoryName);
            sessionStorage.setItem('breadcrumbLink', categoryLink);

            const catElement = document.getElementById('breadcrumb-category');
            const catSep = document.getElementById('breadcrumb-category-sep');
            if (catElement) {
                catElement.textContent = categoryName;
                catElement.href = categoryLink;
                catElement.style.display = 'inline-block';
                if (catSep) catSep.style.setProperty('display', 'inline-block', 'important');
            } else {
                const separator = document.createElement('span');
                separator.innerHTML = `<svg style="width: 12px !important; height: 12px !important; min-width: 12px !important; min-height: 12px !important; display: inline-block !important;" class="text-gray-200 mx-0.5 flex-shrink-0 drop-shadow" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"/></svg>`;

                const categoryElement = document.createElement('a');
                categoryElement.id = 'breadcrumb-category';
                categoryElement.className = 'hover:text-[#fcd576] transition-colors flex-shrink-0 text-white font-bold whitespace-nowrap [text-shadow:0_1px_4px_rgba(0,0,0,0.8)]';
                categoryElement.href = categoryLink;
                categoryElement.textContent = categoryName;

                breadcrumb.parentNode.insertBefore(categoryElement, breadcrumb);
                breadcrumb.parentNode.insertBefore(separator, breadcrumb);
            }
        }
    }

    // Update info — Cụm nhãn thông số tinh gọn, đồng bộ thẩm mỹ với trang xem phim (IMDb | Vietsub • Series • 2026 | FHD)
    const infoContainer = document.querySelector('.movie-info-container') || document.querySelector('.flex.flex-wrap.items-center.gap-4.mb-8');
    if (infoContainer) {
        infoContainer.className = 'movie-info-container flex flex-col justify-center lg:justify-start items-center lg:items-start gap-2 mb-2 md:mb-3 text-[11px] sm:text-sm md:text-base w-full';

        const imdbVal = (movie.tmdb && movie.tmdb.vote_average) ? movie.tmdb.vote_average : (movie.imdb && movie.imdb.vote_average ? movie.imdb.vote_average : (movie.imdb_rating || ''));
        const imdbHtml = imdbVal ? `
            <span class="ap-phim-imdb-pill">
                <span class="ap-phim-imdb-label">IMDb</span>
                <span class="ap-phim-imdb-score">${imdbVal}</span>
            </span>
        ` : '';

        const typeName = (movie.type === 'series') ? 'Series' : (movie.type === 'hoathinh' ? 'Hoạt hình' : (movie.type === 'tvshows' ? 'TV Shows' : 'Phim Lẻ'));
        const langSeg = movie.lang ? `<span class="ap-phim-seg-lang">${movie.lang}</span>` : '';
        const typeSeg = `<span class="ap-phim-seg-type">${typeName}</span>`;
        const yearSeg = movie.year ? `<span class="ap-phim-seg-year">${movie.year}</span>` : '';
        const capsuleHtml = `
            <div class="ap-phim-meta-capsule">
                ${langSeg}${typeSeg}${yearSeg}
            </div>
        `;

        const qualityHtml = movie.quality ? `<span class="ap-phim-quality-pill">${movie.quality}</span>` : '';

        infoContainer.innerHTML = `
            <div class="ap-phim-meta-bar flex flex-wrap items-center gap-1.5 sm:gap-2 w-full justify-center lg:justify-start">
                ${imdbHtml}
                ${capsuleHtml}
                ${qualityHtml}
            </div>
        `;
    }

    // Update description (chuẩn hóa dấu gạch dài — / – thành dấu gạch ngắn -)
    const normalizeDashes = (str) => String(str || '')
        .replace(/&mdash;|&ndash;|&#8212;|&#8211;/gi, '-')
        .replace(/[\u2013\u2014\u2015]/g, '-');

    const descElement = document.getElementById('movie-content');
    if (descElement) {
        descElement.innerHTML = normalizeDashes(movie.content) || 'Chưa có mô tả';
        if (typeof window.syncMobileSynopsisToggle === 'function') {
            requestAnimationFrame(() => window.syncMobileSynopsisToggle());
        }
    } else {
        const oldDescElement = document.querySelector('.mb-10 p') || document.querySelector('.mb-10.max-w-4xl p');
        if (oldDescElement) {
            const tempDiv = document.createElement('div');
            tempDiv.innerHTML = normalizeDashes(movie.content);
            oldDescElement.textContent = tempDiv.textContent || 'Chưa có mô tả';
        }
    }

    // Update categories and actors
    addMovieMetadata(movie);

    // Populate tab system (Synchronous initials cast immediately; TMDB/avatar/hidden tabs deferred)
    if (typeof populateMovieTabContents === 'function') {
        populateMovieTabContents(movie);
    }

    // Defer optional movie gallery (only if container exists & movie has tmdb.id)
    if (movie.tmdb && movie.tmdb.id && document.getElementById('movie-gallery-container')) {
        const runGallery = () => loadMovieGallery(movie);
        if ('requestIdleCallback' in window) requestIdleCallback(runGallery, { timeout: 2200 });
        else setTimeout(runGallery, 900);
    }

    // Update watch button
    setupWatchButton(movie);

    // Setup trailer button
    const trailerBtn = Array.from(document.querySelectorAll('button')).find(btn =>
        btn.textContent.includes('Xem Trailer') || btn.textContent.includes('Trailer')
    );

    if (trailerBtn && movie.trailer_url) {
        trailerBtn.addEventListener('click', () => {
            showTrailerModal(movie.trailer_url, movie.name);
        });
    } else if (trailerBtn) {
        trailerBtn.classList.add('opacity-50', 'cursor-not-allowed');
        trailerBtn.addEventListener('click', (e) => {
            e.preventDefault();
            _aphimDetailNotify('Phim chưa có trailer', 'info');
        });
    }

    // Tích hợp Các bản chiếu
    renderVersions(movie);

    // 🖼️ Ảnh nền hero sắc nét từ TMDB: skip nếu đã có ảnh TMDB hợp lệ hoặc phim tự up/backdrop custom
    const heroElNow = document.getElementById('movieHeroBackdrop');
    const heroMobSrcNow = document.getElementById('movieHeroSrcMobile');
    const heroSrcNow = (heroMobSrcNow && heroMobSrcNow.getAttribute('srcset')) || (heroElNow && (heroElNow.getAttribute('src') || heroElNow.src)) || '';
    const alreadyHasTmdbHero = heroSrcNow.includes('image.tmdb.org/t/p/');
    if (alreadyHasTmdbHero && heroElNow) {
        if (!heroMobSrcNow) {
            _aphimApplyHeroSrc(heroElNow, heroSrcNow, document.querySelector('.movie-hero-backdrop-wrap'));
        }
    } else if (typeof getHeroImagesFromTMDB === 'function' && !movie.is_custom && !movie.backdrop_url) {
        getHeroImagesFromTMDB(movie).then(function (result) {
            if (!result || !result.backdrop) return;
            var heroBackdrop = document.getElementById('movieHeroBackdrop');
            if (!heroBackdrop) return;

            var currentSrc = heroBackdrop.getAttribute('src') || heroBackdrop.src || '';
            var currentFile = currentSrc.split('?')[0].split('/').pop();
            var newFile = (result.backdrop || '').split('?')[0].split('/').pop();
            if (currentFile && newFile && currentFile === newFile) {
                try {
                    localStorage.setItem('tmdb_hero_v7_' + movie.slug, JSON.stringify(result));
                } catch(e) {}
                return;
            }

            var probe = new Image();
            probe.decoding = 'async';
            probe.onload = function () {
                if (!heroBackdrop) return;
                const applyReady = () => {
                    const wrap = document.querySelector('.movie-hero-backdrop-wrap');
                    if (probe.naturalHeight >= probe.naturalWidth) {
                        heroBackdrop.classList.remove('blur-xl', 'blur-2xl', 'lg:blur-2xl', 'lg:blur-3xl');
                        if (wrap) wrap.classList.add('is-vertical-bg');
                    } else {
                        heroBackdrop.classList.remove('blur-xl', 'blur-2xl', 'lg:blur-2xl', 'lg:blur-3xl');
                        if (wrap) wrap.classList.remove('is-vertical-bg');
                    }

                    _aphimApplyHeroSrc(heroBackdrop, result.backdrop, wrap);

                    try {
                        localStorage.setItem('tmdb_hero_v7_' + movie.slug, JSON.stringify(result));
                    } catch(e) {}
                };
                if (typeof probe.decode === 'function') {
                    probe.decode().then(applyReady, applyReady);
                } else {
                    applyReady();
                }
            };
            probe.src = result.backdrop;
        }).catch(function () {});
    }
}

// 🎬 Setup & đồng bộ hóa nút Xem Ngay thông minh - Tuyệt đối không chặn navigation nếu có tập
function setupWatchButton(movie) {
    if (!movie) return;
    const watchBtn = document.getElementById('watchNowBtn') || document.querySelector('a[href*="/xem-phim"]') || document.querySelector('a[href*="/watch"]');
    if (!watchBtn) return;

    // Check custom admin link
    const movieLinks = JSON.parse(localStorage.getItem('movieLinks') || '{}');
    const customLink = movieLinks[movie.slug];

    const syncPreload = () => {
        if (typeof savePreloadedMovieData === 'function') savePreloadedMovieData(currentMovie || movie);
    };

    if (customLink) {
        const isSingleCustom = String(movie.type || '').toLowerCase() === 'single' || String(movie.episode_total || '') === '1';
        watchBtn.href = isSingleCustom ? `/xem-phim/${movie.slug}/full` : `/xem-phim/${movie.slug}/tap-1`;
        watchBtn.classList.remove('opacity-50', 'cursor-not-allowed');
        watchBtn.onclick = syncPreload;
        watchBtn.onmouseenter = syncPreload;
        watchBtn.ontouchstart = syncPreload;
        return;
    }

    const hasEpisodes = movie.episodes && Array.isArray(movie.episodes) && movie.episodes.length > 0 &&
        movie.episodes.some(s => (s.server_data || []).length > 0);

    if (hasEpisodes) {
        let sIndex = (typeof currentServerIndexDetail !== 'undefined' && currentServerIndexDetail >= 0 && currentServerIndexDetail < movie.episodes.length)
            ? currentServerIndexDetail : -1;
        if (sIndex === -1) {
            const firstVIdx = movie.episodes.findIndex(s => {
                const sName = (s.original_server_name || s.server_name || '').toLowerCase();
                return !sName.includes('song ngữ') && !sName.includes('song ngu') && !sName.includes('bilingual') && !sName.includes('thuyết minh') && !sName.includes('lồng tiếng');
            });
            sIndex = (firstVIdx !== -1) ? firstVIdx : 0;
        }
        const targetServer = movie.episodes[sIndex] || movie.episodes[0];
        const firstEpisode = targetServer?.server_data?.[0] || movie.episodes[0]?.server_data?.[0];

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

        if (firstEpisode) {
            const cleanSlug = String(firstEpisode.slug || '1').replace(/^tap-/, '');
            let catSlug = '';
            if (targetServer) {
                const sName = (targetServer.original_server_name || targetServer.server_name || '').toLowerCase();
                if (sName.includes('thuyết minh') || sName.includes('thuyet minh')) catSlug = '-thuyet-minh';
                else if (sName.includes('lồng tiếng') || sName.includes('long tieng')) catSlug = '-long-tieng';
            }
            const sParam = (sIndex > 0 && !catSlug) ? `?server=${sIndex}` : '';
            if (isSingle) {
                watchBtn.href = `/xem-phim/${movie.slug}/full${catSlug}${sParam}`;
            } else {
                watchBtn.href = `/xem-phim/${movie.slug}/tap-${cleanSlug}${catSlug}${sParam}`;
            }
        } else {
            watchBtn.href = isSingle ? `/xem-phim/${movie.slug}/full` : `/xem-phim/${movie.slug}/tap-1`;
        }

        watchBtn.classList.remove('opacity-50', 'cursor-not-allowed');
        // Không bao giờ chặn e.preventDefault() khi đã có tập
        watchBtn.onclick = syncPreload;
        watchBtn.onmouseenter = syncPreload;
        watchBtn.ontouchstart = syncPreload;
    } else {
        // Chưa có dữ liệu tập
        watchBtn.href = `/xem-phim/${movie.slug}`;
        watchBtn.onclick = function(e) {
            // Kiểm tra tại thời điểm click: nếu đã nạp được tập thì chuyển trang bình thường
            const liveMovie = currentMovie || movie;
            const liveHasEps = liveMovie?.episodes && liveMovie.episodes.length > 0 &&
                liveMovie.episodes.some(s => (s.server_data || []).length > 0);

            if (!liveHasEps) {
                e.preventDefault();
                showCinemaNoticePopup(liveMovie?.name || movie.name);
            } else {
                syncPreload();
            }
        };
        watchBtn.onmouseenter = syncPreload;
        watchBtn.ontouchstart = syncPreload;
    }
}
window.setupWatchButton = setupWatchButton;

// Cache lưu trữ 4 ảnh độc lập cho các bản chiếu (giảm tải tối đa, load tức thì)
window._movieStillsCache = window._movieStillsCache || {};

// Tải 4 ảnh độc lập (ưu tiên ảnh trúng với từng tập phim 1..4, hoặc 4 ảnh cảnh phim backdrop khác nhau)
async function loadVersionCardImages(movie, isEpisodic) {
    if (!movie || !movie.slug) return;

    // 1. Nếu đã có trong cache bộ nhớ thì áp dụng ngay
    if (window._movieStillsCache[movie.slug] && Array.isArray(window._movieStillsCache[movie.slug]) && window._movieStillsCache[movie.slug].length >= 4) {
        applyCardImages(window._movieStillsCache[movie.slug]);
        return;
    }

    let stillUrls = [];
    let isSpecific = false;

    // 2. Nếu là phim bộ: thử lấy ảnh still_path chuẩn của Tập 1, 2, 3, 4 từ TMDB
    if (isEpisodic && movie.tmdb && movie.tmdb.id && (movie.tmdb.type === 'tv' || movie.type === 'series')) {
        try {
            const seasonNo = movie.tmdb.season || 1;
            const res = await fetch(`/api/tmdb/tv/${movie.tmdb.id}/season/${seasonNo}`);
            if (res.ok) {
                const sData = await res.json();
                if (sData && Array.isArray(sData.episodes) && sData.episodes.length > 0) {
                    for (let i = 0; i < 4; i++) {
                        const sp = sData.episodes[i]?.still_path;
                        if (sp) {
                            stillUrls[i] = `https://image.tmdb.org/t/p/w780${sp}`;
                            isSpecific = true;
                        }
                    }
                }
            }
        } catch (e) {
            // Không có season still, tiếp tục thử nguồn backdrop
        }
    }

    // 3. Nếu chưa đủ 4 ảnh (hoặc là phim lẻ): dùng /api/tmdb/:type/:id/images khi có tmdb.id (tránh gọi phimapi.com/.../images hay bị 404)
    if ((!stillUrls[0] || !stillUrls[1] || !stillUrls[2] || !stillUrls[3]) && movie.tmdb && movie.tmdb.id) {
        try {
            const tmdbType = (movie.tmdb.type === 'tv' || movie.type === 'series') ? 'tv' : 'movie';
            const backdrops = await _aphimFetchTmdbImagesOnce(tmdbType, movie.tmdb.id);
            if (Array.isArray(backdrops) && backdrops.length > 0) {
                let bIdx = 0;
                for (let i = 0; i < 4; i++) {
                    if (!stillUrls[i] && backdrops[bIdx]?.file_path) {
                        stillUrls[i] = `https://image.tmdb.org/t/p/w500${backdrops[bIdx].file_path}`;
                        bIdx++;
                    }
                }
            }
        } catch (e) {}
    }

    // 4. Dự phòng mặc định từ poster / thumb qua proxy tối ưu w=420
    const defaultThumb = _aphimDetailThumbUrl(movie.thumb_url || movie.poster_url, 420, 82);
    const defaultPoster = _aphimDetailThumbUrl(movie.poster_url || movie.thumb_url, 420, 82);

    if (!stillUrls[0]) stillUrls[0] = defaultThumb;
    if (!stillUrls[1]) stillUrls[1] = defaultPoster;
    if (!stillUrls[2]) stillUrls[2] = defaultThumb;
    if (!stillUrls[3]) stillUrls[3] = defaultPoster;

    window._movieStillsCache[movie.slug] = stillUrls;
    if (isSpecific) window._movieStillsCache[movie.slug].isEpisodeSpecific = true;
    applyCardImages(stillUrls);
}

function applyCardImages(images) {
    if (!Array.isArray(images)) return;
    for (let i = 0; i < 4; i++) {
        const bg = document.getElementById(`svap-bg-${i + 1}`);
        if (bg && images[i]) bg.style.backgroundImage = `url('${images[i]}')`;
    }
}

// Render "Các bản chiếu" — Lưới 2x2 tinh gọn thẩm mỹ (2 mục/hàng, 2 hàng trên-dưới tiết kiệm >50% diện tích Mobile)
function renderVersions(movie) {
    const actionsContainer = document.querySelector('.movie-actions-container');
    if (!actionsContainer) return;

    const episodesList = (movie && Array.isArray(movie.episodes)) ? movie.episodes : [];
    const currentServer = episodesList[currentServerIndexDetail] || episodesList[0] || null;
    const serverData = (currentServer && Array.isArray(currentServer.server_data)) ? currentServer.server_data : [];

    // Lấy ngôn ngữ/bản theo máy chủ đang chọn (Vietsub / Thuyết Minh / Lồng Tiếng)
    let displayLang = 'Vietsub';
    const sName = (currentServer?.original_server_name || currentServer?.server_name || '').toLowerCase();
    if (sName.includes('thuyết minh') || sName.includes('thuyet minh')) {
        displayLang = 'Thuyết Minh';
    } else if (sName.includes('lồng tiếng') || sName.includes('long tieng')) {
        displayLang = 'Lồng Tiếng';
    } else if (sName.includes('vietsub') || sName.includes('phụ đề')) {
        displayLang = 'Vietsub';
    } else if (movie.lang) {
        displayLang = movie.lang;
    }

    // Kiểm tra xem là phim bộ (có nhiều tập) hay phim lẻ (phim full 1 tập)
    const isEpisodic = serverData.length > 1 || (movie.type === 'series' && serverData.length > 0) || (movie.episode_total && parseInt(movie.episode_total, 10) > 1);

    // Hình ảnh ban đầu dự phòng (resized w=420)
    const defaultThumb = _aphimDetailThumbUrl(movie.thumb_url || movie.poster_url, 420, 82);
    const defaultPoster = _aphimDetailThumbUrl(movie.poster_url || movie.thumb_url, 420, 82);

    let catSlug = '';
    if (sName.includes('thuyết minh') || sName.includes('thuyet minh')) catSlug = '-thuyet-minh';
    else if (sName.includes('lồng tiếng') || sName.includes('long tieng')) catSlug = '-long-tieng';
    const sParam = (currentServerIndexDetail > 0 && !catSlug) ? `?server=${currentServerIndexDetail}` : '';

    const isAudioDub = sName.includes('thuyết minh') || sName.includes('thuyet minh') || sName.includes('lồng tiếng') || sName.includes('long tieng');
    const unifiedGold = '#fcd576';
    const unifiedIcon = isAudioDub
        ? '<svg class="ap-version-tag-icon" width="13" height="13" style="width:13px;height:13px;flex-shrink:0;fill:#fcd576 !important;" viewBox="0 0 24 24"><path d="M12 14c1.66 0 2.99-1.34 2.99-3L15 5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm5.3-3c0 3-2.54 5.1-5.3 5.1S6.7 14 6.7 11H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c3.28-.48 6-3.3 6-6.72h-1.7z"/></svg>'
        : '<svg class="ap-version-tag-icon" width="13" height="13" style="width:13px;height:13px;flex-shrink:0;fill:#fcd576 !important;" viewBox="0 0 24 24"><path d="M19 4H5c-1.11 0-2 .9-2 2v12c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm-8 7H9.5v-.5h-2v3h2V13H11v1c0 .55-.45 1-1 1H7c-.55 0-1-.45-1-1v-4c0-.55.45-1 1-1h3c.55 0 1 .45 1 1v1zm7 0h-1.5v-.5h-2v3h2V13H18v1c0 .55-.45 1-1 1h-3c-.55 0-1-.45-1-1v-4c0-.55.45-1 1-1h3c.55 0 1 .45 1 1v1z"/></svg>';

    let cards = [];

    if (isEpisodic && serverData.length > 0) {
        // Phim bộ: 4 thẻ cân xứng 2 hàng x 2 cột đồng bộ 1 tông vàng kim sang trọng
        const ep1 = serverData[0] || {};
        const ep2 = serverData[1] || serverData[0] || {};
        const ep3 = serverData[2] || serverData[1] || serverData[0] || {};
        const hasEp4 = serverData.length >= 4;
        const ep4 = hasEp4 ? serverData[3] : serverData[serverData.length - 1] || ep1;

        const clean1 = (ep1.slug || '1').replace(/^tap-/, '');
        const clean2 = (ep2.slug || '2').replace(/^tap-/, '');
        const clean3 = (ep3.slug || '3').replace(/^tap-/, '');
        const clean4 = (ep4.slug || '4').replace(/^tap-/, '');

        const url1 = `/xem-phim/${movie.slug}/tap-${clean1}${catSlug}${sParam}`;
        const url2 = `/xem-phim/${movie.slug}/tap-${clean2}${catSlug}${sParam}`;
        const url3 = `/xem-phim/${movie.slug}/tap-${clean3}${catSlug}${sParam}`;
        const url4 = hasEp4
            ? `/xem-phim/${movie.slug}/tap-${clean4}${catSlug}${sParam}`
            : (episodesList[1] ? `/xem-phim/${movie.slug}/tap-${clean1}${catSlug}?server=1` : `/xem-phim/${movie.slug}/tap-${clean4}${catSlug}${sParam}`);

        cards = [
            {
                tag: `${displayLang} • Tập 1`,
                title: `${movie.name} - Tập 1`,
                btnText: 'Xem Tập 1',
                url: url1,
                hasCrown: true,
                color: unifiedGold,
                tagClass: 'version-tag-1',
                icon: unifiedIcon
            },
            {
                tag: `${displayLang} • Tập 2`,
                title: `${movie.name} - Tập 2`,
                btnText: 'Xem Tập 2',
                url: url2,
                hasCrown: false,
                color: unifiedGold,
                tagClass: 'version-tag-2',
                icon: unifiedIcon
            },
            {
                tag: `${displayLang} • Tập 3`,
                title: `${movie.name} - Tập 3`,
                btnText: 'Xem Tập 3',
                url: url3,
                hasCrown: false,
                color: unifiedGold,
                tagClass: 'version-tag-3',
                icon: unifiedIcon
            },
            {
                tag: hasEp4 ? `${displayLang} • Tập 4` : `${displayLang} • Bản VIP`,
                title: hasEp4 ? `${movie.name} - Tập 4` : `${movie.name} (Dự phòng)`,
                btnText: hasEp4 ? 'Xem Tập 4' : 'Xem Bản VIP',
                url: url4,
                hasCrown: false,
                color: unifiedGold,
                tagClass: 'version-tag-4',
                icon: unifiedIcon
            }
        ];
    } else {
        // Phim lẻ / Phim Full: 4 thẻ cân xứng 2 hàng x 2 cột đồng bộ 1 tông vàng kim sang trọng
        const url1 = `/xem-phim/${movie.slug}/full${catSlug}${sParam}`;
        const url2 = episodesList[1] ? `/xem-phim/${movie.slug}/full${catSlug}?server=1` : url1;
        const url3 = episodesList[2] ? `/xem-phim/${movie.slug}/full${catSlug}?server=2` : url1;
        const url4 = episodesList[3] ? `/xem-phim/${movie.slug}/full${catSlug}?server=3` : url2;

        cards = [
            {
                tag: `${displayLang} • Full HD`,
                title: `${movie.name} (Bản Chuẩn)`,
                btnText: 'Xem Bản Full',
                url: url1,
                hasCrown: true,
                color: unifiedGold,
                tagClass: 'version-tag-1',
                icon: unifiedIcon
            },
            {
                tag: `${displayLang} • VIP 2`,
                title: `${movie.name} (Dự Phòng 1)`,
                btnText: 'Xem Bản Full',
                url: url2,
                hasCrown: false,
                color: unifiedGold,
                tagClass: 'version-tag-2',
                icon: unifiedIcon
            },
            {
                tag: `${displayLang} • Tốc Độ Cao`,
                title: `${movie.name} (Dự Phòng 2)`,
                btnText: 'Xem Bản Full',
                url: url3,
                hasCrown: false,
                color: unifiedGold,
                tagClass: 'version-tag-3',
                icon: unifiedIcon
            },
            {
                tag: `${displayLang} • Dự Phòng HD`,
                title: `${movie.name} (Ổn Định)`,
                btnText: 'Xem Bản Full',
                url: url4,
                hasCrown: false,
                color: unifiedGold,
                tagClass: 'version-tag-4',
                icon: unifiedIcon
            }
        ];
    }

    const cachedImages = (window._movieStillsCache && window._movieStillsCache[movie.slug]) || [defaultThumb, defaultPoster, defaultThumb, defaultPoster];

    const cardsHTML = cards.map((c, idx) => {
        const bgId = `svap-bg-${idx + 1}`;
        const initialImg = cachedImages[idx] || (idx % 2 === 1 ? defaultPoster : defaultThumb);
        const crownHTML = c.hasCrown ? `
            <span class="ap-version-crown" aria-hidden="true">
                <svg viewBox="0 0 24 24"><path d="M5 16L3 5l5.5 5L12 4l3.5 6L21 5l-2 11H5zm14 3c0 .55-.45 1-1 1H6c-.55 0-1-.45-1-1v-1h14v1z"/></svg>
            </span>
        ` : '';

        return `
            <div onclick="if(typeof savePreloadedMovieData==='function'&&currentMovie)savePreloadedMovieData(currentMovie); window.location.href='${c.url}';"
                class="ap-version-card relative overflow-hidden rounded-xl text-left flex flex-col justify-between group cursor-pointer">
                <div id="${bgId}" class="ap-version-bg group-hover:scale-105" style="background-image: url('${initialImg}');"></div>
                <div class="ap-version-scrim"></div>
                ${crownHTML}
                <div class="relative z-10 flex flex-col gap-1 min-w-0">
                    <div class="flex items-center gap-1.5 font-bold min-w-0 ${c.tagClass}" style="color: ${c.color} !important; -webkit-text-fill-color: ${c.color} !important;">
                        ${c.icon}
                        <span class="ap-version-tag-text truncate" style="color: ${c.color} !important; -webkit-text-fill-color: ${c.color} !important;">${c.tag}</span>
                    </div>
                    <div class="ap-version-title line-clamp-1 version-card-title">${c.title}</div>
                </div>
                <div class="ap-version-cta bg-white">
                    <span>${c.btnText}</span>
                </div>
            </div>
        `;
    }).join('');

    const versionsHTML = `
        <div class="w-full mt-0 mb-0 pl-0 ml-0">
            <h2 class="text-base sm:text-lg font-bold text-white mb-2.5 flex items-center gap-2 pl-0 ml-0 movie-section-heading">
                <svg class="ap-versions-noel-icon flex-shrink-0" viewBox="0 0 28 28" aria-hidden="true">
                    <rect class="ap-vni-box" x="5" y="7.5" width="18.5" height="18.5" rx="3.8" stroke-width="1.6" fill="none"/>
                    <polygon class="ap-vni-play" points="11.8,12.4 11.8,21.1 18.8,16.75"/>
                    <path class="ap-vni-hat-cap" d="M2.2 9.4 C2.5 3.6 6.8 1.5 10.9 3.3 C12.7 4.1 13.7 5.8 13.5 7.5 L2.2 9.4 Z" stroke-width="1.45" stroke-linejoin="round" stroke-linecap="round"/>
                    <rect class="ap-vni-hat-brim" x="0.8" y="7.1" width="11.8" height="3.6" rx="1.8" transform="rotate(-17 6.7 8.9)" stroke-width="1.45"/>
                </svg>
                Các bản chiếu
            </h2>
            <div class="ap-versions-grid w-full pl-0 ml-0">
                ${cardsHTML}
            </div>
        </div>
    `;

    const oldContainer = document.getElementById('versions-container');
    if (oldContainer) oldContainer.remove();

    const wrapper = document.createElement('div');
    wrapper.id = 'versions-container';
    wrapper.className = 'w-full block';
    wrapper.innerHTML = versionsHTML;

    const mobileEpisodesWrapper = document.getElementById('episodes-mobile')?.closest('.block.lg\\:hidden') || document.getElementById('episodes-mobile')?.parentElement;
    const heroAd = document.getElementById('movie-detail-hero-ad');

    if (window.innerWidth < 1024 && mobileEpisodesWrapper) {
        // Trên mobile, Các bản chiếu nằm dưới Máy Chủ
        const mobileServerWrapper = document.getElementById('server-list-mobile')?.parentElement;
        if (mobileServerWrapper) {
            mobileServerWrapper.after(wrapper);
        } else {
            mobileEpisodesWrapper.after(wrapper);
        }
    } else {
        // Trên desktop, Các bản chiếu nằm dưới Máy Chủ
        const desktopServerWrapper = document.getElementById('desktop-server-wrapper');
        const actionsContainer = document.querySelector('.movie-actions-container');
        const heroAd = document.getElementById('movie-detail-hero-ad');

        if (desktopServerWrapper) {
            // Đảm bảo luôn nằm dưới danh sách Máy Chủ
            desktopServerWrapper.after(wrapper);
        } else if (heroAd) {
            heroAd.after(wrapper);
        } else if (actionsContainer) {
            actionsContainer.after(wrapper);
        }
    }

    // Tự động tải ngầm ảnh trúng với từng tập / cảnh phim độc lập
    loadVersionCardImages(movie, isEpisodic);
}

// Logic chuyển hướng linh hoạt giữa Node và HTML
window.changeVersion = function (domain) {
    const currentDomain = window.location.hostname;

    // Nếu domain mục tiêu trùng với domain hiện tại (hoặc đang test ở localhost mà chọn bản mặc định)
    if (currentDomain.includes(domain) || (domain === 'aphim.store' && (currentDomain === 'localhost' || currentDomain === '127.0.0.1'))) {
        _aphimDetailNotify('Bạn đang xem bản chiếu này rồi!', 'info');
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

// Load movie gallery from cached TMDB proxy (never call phimapi.com/.../images which 404s on custom movies)
async function loadMovieGallery(movie) {
    const galleryContainer = document.getElementById('movie-gallery-container');
    const scrollContainer = document.getElementById('movie-gallery-scroll');
    const galleryCount = document.getElementById('movie-gallery-count');
    if (!galleryContainer || !scrollContainer) return;
    if (!movie || !movie.tmdb || !movie.tmdb.id) return;

    try {
        const tmdbType = (movie.tmdb.type === 'tv' || movie.type === 'series') ? 'tv' : 'movie';
        const backdrops = await _aphimFetchTmdbImagesOnce(tmdbType, movie.tmdb.id);

        if (Array.isArray(backdrops) && backdrops.length > 0) {
            window.movieGalleryImageUrls = backdrops.map(img => `https://image.tmdb.org/t/p/w1280${img.file_path}`);
            galleryContainer.classList.remove('hidden');
            galleryCount.textContent = `(${backdrops.length} ảnh)`;

            scrollContainer.innerHTML = backdrops.map((img, index) => `
                <div style="flex-shrink: 0; width: 280px; aspect-ratio: 16/9; max-width: 80vw;" class="rounded-xl overflow-hidden shadow-lg border border-white/10 group-hover:border-white/30 transition-colors relative cursor-pointer" onclick="openLightbox(window.movieGalleryImageUrls, ${index})">
                    <img src="https://image.tmdb.org/t/p/w500${img.file_path}" alt="Cảnh phim ${movie.name}" loading="lazy" decoding="async" style="width: 100%; height: 100%; object-fit: cover;" class="transform transition-transform duration-500 hover:scale-110">
                </div>
            `).join('');

            setupGalleryScroll();

            const versionsContainer = document.getElementById('versions-container');
            const mobileEpisodesWrapper = document.getElementById('episodes-mobile')?.parentElement;

            if (window.innerWidth < 1024) {
                if (versionsContainer) {
                    versionsContainer.after(galleryContainer);
                } else if (mobileEpisodesWrapper) {
                    mobileEpisodesWrapper.after(galleryContainer);
                }
            } else {
                const descSection = document.querySelector('.mb-10.max-w-4xl') || document.querySelector('#movie-content-section') || document.querySelector('.mb-10.w-full.text-left');
                if (descSection) {
                    descSection.before(galleryContainer);
                }
            }

            // Update SVAP backgrounds with resized w500 gallery images
            const svapBg1 = document.getElementById('svap-bg-1');
            const svapBg2 = document.getElementById('svap-bg-2');
            const svapBg3 = document.getElementById('svap-bg-3');

            if (svapBg1 && svapBg2 && svapBg3) {
                const hasCustomStills = window._movieStillsCache && window._movieStillsCache[movie.slug] && window._movieStillsCache[movie.slug].isEpisodeSpecific;
                const img1 = backdrops[0]?.file_path;
                const img2 = backdrops[1]?.file_path || img1;
                const img3 = backdrops[2]?.file_path || img2;

                if (!hasCustomStills) {
                    if (img1) svapBg1.style.backgroundImage = `url('https://image.tmdb.org/t/p/w500${img1}')`;
                    if (img2) svapBg2.style.backgroundImage = `url('https://image.tmdb.org/t/p/w500${img2}')`;
                    if (img3) svapBg3.style.backgroundImage = `url('https://image.tmdb.org/t/p/w500${img3}')`;
                }
                if (img1) {
                    const topBgImg = document.getElementById('movieHeroBackdrop') || document.querySelector('.absolute.top-0 img');
                    if (topBgImg && (!currentMovie || !currentMovie.thumb_url)) {
                        _aphimApplyHeroSrc(topBgImg, `https://image.tmdb.org/t/p/original${img1}`, document.querySelector('.movie-hero-backdrop-wrap'));
                    }
                }
            }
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
    };

    scrollContainer.addEventListener('scroll', checkScroll);
    setTimeout(checkScroll, 500);
}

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

// Add movie metadata (categories, actors, etc.)
// Add movie metadata (categories, actors, etc.) matching old movie-detail project 1:1
function addMovieMetadata(movie) {
    const metaContainer = document.getElementById('movie-metadata-container');
    if (!metaContainer || !movie) return;

    const tmdbId = (movie.tmdb && movie.tmdb.id) ? movie.tmdb.id : 'N/A';
    const tmdbVote = (movie.tmdb && movie.tmdb.vote_average) ? movie.tmdb.vote_average : '8.8';
    const tmdbCount = (movie.tmdb && movie.tmdb.vote_count) ? movie.tmdb.vote_count : 115;
    const tmdbType = (movie.tmdb && movie.tmdb.type) ? movie.tmdb.type.toUpperCase() : 'TV';

    const imdbId = (movie.imdb && movie.imdb.id) ? movie.imdb.id : 'tt28036189';
    const imdbVote = (movie.imdb && movie.imdb.vote_average) ? movie.imdb.vote_average : 'N/A';

    const directors = (movie.director && Array.isArray(movie.director) && movie.director.length > 0 && movie.director[0] !== '')
        ? movie.director
        : ['Đang cập nhật'];

    const currentEp = movie.episode_current || 'FULL';
    let epDisplay = currentEp;
    if (currentEp.toLowerCase().includes('full')) {
        epDisplay = movie.total_episodes ? `Hoàn Tất (${movie.total_episodes}/${movie.total_episodes})` : 'Hoàn Tất';
    }

    const categories = (movie.category && Array.isArray(movie.category) && movie.category.length > 0)
        ? movie.category
        : [];

    const countries = (movie.country && Array.isArray(movie.country) && movie.country.length > 0)
        ? movie.country
        : [];

    const cardStyle = `background-color: rgba(255, 255, 255, 0.08); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); border: 1px solid rgba(255, 255, 255, 0.15); padding: 12px 12px !important; border-radius: 14px !important; min-height: 125px !important; display: flex; flex-direction: column; justify-content: space-between; box-sizing: border-box !important;`;
    const cardHeaderStyle = `margin-bottom: 6px; padding-bottom: 4px; border-bottom: 1px solid rgba(255,255,255,0.1);`;
    const tagsWrapperStyle = `display: flex; flex-wrap: wrap; align-items: center; align-content: center; row-gap: 5px !important; column-gap: 5px !important; flex-grow: 1; padding: 2px 0 !important;`;
    const textInfoWrapperStyle = `display: flex; flex-direction: column; justify-content: center; row-gap: 8px !important; flex-grow: 1; padding: 2px 0 !important; font-size: 10.5px !important;`;

    // Build 6 metadata cards matching old movie-detail page 1:1 on a SINGLE horizontal row (Scrollbar Hidden)
    const metadataHTML = `
        <div class="scrollbar-hide" style="width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; padding-bottom: 4px; scrollbar-width: none; -ms-overflow-style: none;">
            <div style="display: grid !important; grid-template-columns: repeat(6, minmax(0, 1fr)) !important; gap: 10px !important; width: 100% !important; min-width: 760px !important; text-align: left; box-sizing: border-box !important;">
                <!-- 1. Thể Loại -->
            <div style="${cardStyle}" class="shadow-xl hover:bg-white/15 transition-all duration-300 h-full">
                <div style="${cardHeaderStyle}" class="flex items-center justify-between">
                    <div class="flex items-center">
                        <span style="width:8px;height:8px;border-radius:50%;background:#4A9EFF;display:inline-block;margin-right:6px;box-shadow:0 0 6px rgba(74,158,255,0.6)"></span>
                        <h3 style="color: #60a5fa; text-shadow: 0 1px 2px rgba(0,0,0,0.5); font-size: 12px !important;" class="font-bold tracking-wide">Thể loại</h3>
                    </div>
                    <span style="background-color: rgba(59,130,246,0.25); color: #eff6ff; font-size: 9px !important; padding: 1px 6px !important;" class="font-bold rounded-full shadow-sm">${categories.length || 1}</span>
                </div>
                <div style="${tagsWrapperStyle}">
                    ${categories.length > 0 ? categories.map(cat => `
                        <a href="/search?category=${cat.slug}" style="border: 1px solid rgba(59,130,246,0.4); color: #93c5fd; text-shadow: 0 1px 2px rgba(0,0,0,0.5); display: inline-flex; align-items: center; padding: 3px 8px !important; border-radius: 6px; font-size: 10.5px !important; font-weight: 600;" class="hover:bg-blue-500/30 transition-colors leading-normal shadow-sm">
                            ${cat.name}
                        </a>
                    `).join('') : `
                        <span style="border: 1px solid rgba(59,130,246,0.4); color: #93c5fd; text-shadow: 0 1px 2px rgba(0,0,0,0.5); display: inline-flex; align-items: center; padding: 3px 8px !important; border-radius: 6px; font-size: 10.5px !important; font-weight: 600;">
                            Đang cập nhật
                        </span>
                    `}
                </div>
            </div>
            
            <!-- 2. Quốc Gia -->
            <div style="${cardStyle}" class="shadow-xl hover:bg-white/15 transition-all duration-300 h-full">
                <div style="${cardHeaderStyle}" class="flex items-center justify-between">
                    <div class="flex items-center">
                        <span style="width:8px;height:8px;border-radius:50%;background:#A855F7;display:inline-block;margin-right:6px;box-shadow:0 0 6px rgba(168,85,247,0.6)"></span>
                        <h3 style="color: #c084fc; text-shadow: 0 1px 2px rgba(0,0,0,0.5); font-size: 12px !important;" class="font-bold tracking-wide">Quốc gia</h3>
                    </div>
                    <span style="background-color: rgba(168,85,247,0.25); color: #faf5ff; font-size: 9px !important; padding: 1px 6px !important;" class="font-bold rounded-full shadow-sm">${countries.length || 1}</span>
                </div>
                <div style="${tagsWrapperStyle}">
                    ${countries.length > 0 ? countries.map(c => `
                        <a href="/search?country=${c.slug}" style="border: 1px solid rgba(168,85,247,0.4); color: #d8b4fe; text-shadow: 0 1px 2px rgba(0,0,0,0.5); display: inline-flex; align-items: center; padding: 3px 8px !important; border-radius: 6px; font-size: 10.5px !important; font-weight: 600;" class="hover:bg-purple-500/30 transition-colors leading-normal shadow-sm">
                            ${c.name}
                        </a>
                    `).join('') : `
                        <span style="border: 1px solid rgba(168,85,247,0.4); color: #d8b4fe; text-shadow: 0 1px 2px rgba(0,0,0,0.5); display: inline-flex; align-items: center; padding: 3px 8px !important; border-radius: 6px; font-size: 10.5px !important; font-weight: 600;">
                            Đang cập nhật
                        </span>
                    `}
                </div>
            </div>

            <!-- 3. Thông Tin -->
            <div style="${cardStyle}" class="shadow-xl hover:bg-white/15 transition-all duration-300 h-full">
                <div style="${cardHeaderStyle}" class="flex items-center justify-between">
                    <div class="flex items-center">
                        <span style="width:8px;height:8px;border-radius:50%;background:#22C55E;display:inline-block;margin-right:6px;box-shadow:0 0 6px rgba(34,197,94,0.6)"></span>
                        <h3 style="color: #4ade80; text-shadow: 0 1px 2px rgba(0,0,0,0.5); font-size: 12px !important;" class="font-bold tracking-wide">Thông tin</h3>
                    </div>
                    <span style="background-color: rgba(34,197,94,0.25); color: #f0fdf4; font-size: 9px !important; padding: 1px 6px !important;" class="font-bold rounded-full shadow-sm uppercase">${movie.status === 'completed' ? 'FULL' : 'ONGOING'}</span>
                </div>
                <div style="${textInfoWrapperStyle}">
                    <div class="flex justify-between items-center text-gray-200" style="text-shadow: 0 1px 2px rgba(0,0,0,0.5);">
                        <span>Thời lượng:</span>
                        <span class="text-white font-semibold">${movie.time || 'N/A'}</span>
                    </div>
                    <div class="flex justify-between items-center text-gray-200" style="text-shadow: 0 1px 2px rgba(0,0,0,0.5);">
                        <span>Tập hiện tại:</span>
                        <span style="color: #4ade80;" class="font-bold">${epDisplay}</span>
                    </div>
                </div>
            </div>

            <!-- 4. TMDB -->
            <div style="${cardStyle}" class="shadow-xl hover:bg-white/15 transition-all duration-300 h-full">
                <div style="${cardHeaderStyle}" class="flex items-center justify-between">
                    <div class="flex items-center">
                        <span style="background:#01B4E4;color:white;font-size:9px;font-weight:900;padding:1px 4px;border-radius:3px;margin-right:5px;letter-spacing:0.5px">TMDB</span>
                    </div>
                    <span style="background-color: rgba(14,165,233,0.25); color: #f0f9ff; font-size: 9px !important; padding: 1px 6px !important;" class="font-bold rounded-full shadow-sm uppercase">${tmdbType}</span>
                </div>
                <div style="${textInfoWrapperStyle}">
                    <div class="flex justify-between items-center text-gray-200" style="text-shadow: 0 1px 2px rgba(0,0,0,0.5);">
                        <span>ID:</span>
                        <span class="text-white font-semibold">${tmdbId}</span>
                    </div>
                    <div class="flex justify-between items-center text-gray-200" style="text-shadow: 0 1px 2px rgba(0,0,0,0.5);">
                        <span>Điểm số:</span>
                        <span class="text-white font-semibold"><span style="color: #38bdf8;" class="font-bold">${tmdbVote}</span> /10 <span class="text-gray-400 font-normal">(${tmdbCount})</span></span>
                    </div>
                </div>
            </div>

            <!-- 5. IMDb -->
            <div style="${cardStyle}" class="shadow-xl hover:bg-white/15 transition-all duration-300 h-full">
                <div style="${cardHeaderStyle}" class="flex items-center justify-between">
                    <div class="flex items-center">
                        <span style="background:#F5C518;color:#000000;font-size:9px;font-weight:900;padding:1px 4px;border-radius:3px;margin-right:5px;letter-spacing:0.5px">IMDb</span>
                    </div>
                    <span style="background-color: rgba(234,179,8,0.25); color: #fefce8; font-size: 9px !important; padding: 1px 6px !important;" class="font-bold rounded-full shadow-sm uppercase">RATING</span>
                </div>
                <div style="${textInfoWrapperStyle}">
                    <div class="flex justify-between items-center text-gray-200" style="text-shadow: 0 1px 2px rgba(0,0,0,0.5);">
                        <span>ID:</span>
                        <span class="text-white font-semibold truncate max-w-[85px]">${imdbId}</span>
                    </div>
                    <div class="flex justify-between items-center text-gray-200" style="text-shadow: 0 1px 2px rgba(0,0,0,0.5);">
                        <span>Điểm số:</span>
                        <span class="text-white font-semibold"><span style="color: #fde047;" class="font-bold">${imdbVote}</span> /10</span>
                    </div>
                </div>
            </div>

            <!-- 6. Đạo diễn -->
            <div style="${cardStyle}" class="shadow-xl hover:bg-white/15 transition-all duration-300 h-full">
                <div style="${cardHeaderStyle}" class="flex items-center justify-between">
                    <div class="flex items-center">
                        <span style="width:8px;height:8px;border-radius:50%;background:#F97316;display:inline-block;margin-right:6px;box-shadow:0 0 6px rgba(249,115,22,0.6)"></span>
                        <h3 style="color: #fb923c; text-shadow: 0 1px 2px rgba(0,0,0,0.5); font-size: 12px !important;" class="font-bold tracking-wide">Đạo diễn</h3>
                    </div>
                    <span style="background-color: rgba(249,115,22,0.25); color: #fff7ed; font-size: 9px !important; padding: 1px 6px !important;" class="font-bold rounded-full shadow-sm">${directors.length}</span>
                </div>
                <div style="${tagsWrapperStyle}">
                    ${directors.map(d => `
                        <span style="border: 1px solid rgba(249,115,22,0.4); background-color: rgba(249,115,22,0.1); color: #fed7aa; text-shadow: 0 1px 2px rgba(0,0,0,0.5); display: inline-flex; align-items: center; padding: 3px 8px !important; border-radius: 6px; font-size: 10.5px !important; font-weight: 600;" class="leading-normal shadow-sm">
                            ${d}
                        </span>
                    `).join('')}
                </div>
            </div>
        </div>
    </div>
    `;

    metaContainer.innerHTML = metadataHTML;
    metaContainer.classList.remove('hidden');
}

let currentServerIndexDetail = 0;

// Biến toàn cục cho search/sort ở trang detail
window.episodeSearchTermDetail = window.episodeSearchTermDetail || '';
window.episodeSortOrderDetail = window.episodeSortOrderDetail || 'asc';

function getLangTagDetail(server, movie) {
    const raw = (server.original_server_name || server.server_name || '').toLowerCase();
    if (raw.includes('song ngữ') || raw.includes('song ngu') || raw.includes('bilingual')) return 'Song Ngữ';
    if (raw.includes('thuyết minh') || raw.includes('thuyet minh')) return 'Thuyết Minh';
    if (raw.includes('lồng tiếng') || raw.includes('long tieng')) return 'Lồng Tiếng';
    if (raw.includes('vietsub')) return 'Vietsub';
    if (movie && movie.lang) {
        const mLang = movie.lang.toLowerCase();
        if (mLang.includes('song ngữ') || mLang.includes('song ngu')) return 'Song Ngữ';
        if (mLang.includes('thuyết minh') || mLang.includes('thuyet minh')) return 'Thuyết Minh';
        if (mLang.includes('lồng tiếng') || mLang.includes('long tieng')) return 'Lồng Tiếng';
    }
    return 'Vietsub';
}

// Render episodes
function renderEpisodes(episodes) {
    if (!episodes || episodes.length === 0) return;

    if (currentMovie && currentMovie.slug) {
        try {
            let matchedIdx = -1;
            const urlVer = (typeof window !== 'undefined' && window.location) ? new URLSearchParams(window.location.search).get('version') : '';
            if (urlVer === 'song-ngu') {
                const snIdx = episodes.findIndex(s => {
                    const sName = (s.original_server_name || s.server_name || '').toLowerCase();
                    return sName.includes('song ngữ') || sName.includes('bilingual');
                });
                if (snIdx !== -1) matchedIdx = snIdx;
            }
            const prefStr = matchedIdx === -1 ? localStorage.getItem('aphim_server_pref_' + currentMovie.slug) : null;
            if (prefStr) {
                const pref = JSON.parse(prefStr);
                if (pref && pref.name) {
                    matchedIdx = episodes.findIndex(s => (s.original_server_name || s.server_name || '').toLowerCase() === pref.name.toLowerCase());
                }
                if (matchedIdx === -1 && pref && pref.type) {
                    matchedIdx = episodes.findIndex(s => {
                        const sName = (s.original_server_name || s.server_name || '').toLowerCase();
                        if (pref.type === 'song-ngu') return sName.includes('song ngữ') || sName.includes('bilingual');
                        if (pref.type === 'thuyet-minh') return sName.includes('thuyết minh');
                        if (pref.type === 'long-tieng') return sName.includes('lồng tiếng');
                        if (pref.type === 'vietsub') return sName.includes('vietsub');
                        return false;
                    });
                }
                if (matchedIdx === -1 && pref && typeof pref.index === 'number' && pref.index >= 0 && pref.index < episodes.length) {
                    matchedIdx = pref.index;
                }
            }
            if (matchedIdx === -1) {
                const savedServer = localStorage.getItem('aphim_server_' + currentMovie.slug);
                if (savedServer !== null) {
                    const sIdx = parseInt(savedServer, 10);
                    if (!isNaN(sIdx) && sIdx >= 0 && sIdx < episodes.length) {
                        const sName = (episodes[sIdx].original_server_name || episodes[sIdx].server_name || '').toLowerCase();
                        if (!sName.includes('song ngữ') && !sName.includes('song ngu') && !sName.includes('bilingual')) {
                            matchedIdx = sIdx;
                        }
                    }
                }
            }
            if (matchedIdx === -1) {
                const firstVIdx = episodes.findIndex(s => {
                    const sName = (s.original_server_name || s.server_name || '').toLowerCase();
                    return !sName.includes('song ngữ') && !sName.includes('song ngu') && !sName.includes('bilingual') && !sName.includes('thuyết minh') && !sName.includes('lồng tiếng');
                });
                if (firstVIdx !== -1) matchedIdx = firstVIdx;
            }
            if (matchedIdx >= 0 && matchedIdx < episodes.length) {
                currentServerIndexDetail = matchedIdx;
            }
        } catch (e) {}
    }

    const desktopContainer = document.getElementById('episodes-desktop');
    const mobileContainer = document.getElementById('episodes-mobile');

    // Render Server List
    if (episodes.length > 0) {
        const desktopServerContainer = document.getElementById('server-list-desktop');
        const mobileServerContainer = document.getElementById('server-list-mobile');

        episodes.forEach((s, idx) => {
            if (!s.original_server_name) s.original_server_name = s.server_name;
            s.server_name = `Nguồn ${idx + 1}`;
        });

        const labelHTML = `
            <div class="flex items-center mr-1.5 flex-shrink-0 pl-0 ml-0">
                <span class="ap-detail-srv-label server-label-title">MÁY CHỦ</span>
            </div>
        `;

        const buttonsHTML = episodes.map((server, index) => {
            const isActive = index === currentServerIndexDetail;
            const totalEps = server.server_data ? server.server_data.length : 0;
            const epText = totalEps === 1 ? 'Full' : `${totalEps} tập`;
            const langTag = getLangTagDetail(server, currentMovie);
            const serverName = `${langTag} N${index + 1}`;

            const iconAttrs = 'width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"';
            let langIconHTML;
            let catCls = 'ap-srv-cat-vietsub';
            if (langTag === 'Song Ngữ') {
                catCls = 'ap-srv-cat-song-ngu';
                langIconHTML = '<span style="font-size:10.5px;font-weight:800;line-height:1;letter-spacing:-0.4px;">文A</span>';
            } else if (langTag === 'Thuyết Minh') {
                catCls = 'ap-srv-cat-thuyet-minh';
                langIconHTML = `<svg ${iconAttrs}><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/></svg>`;
            } else if (langTag === 'Lồng Tiếng') {
                catCls = 'ap-srv-cat-long-tieng';
                langIconHTML = `<svg ${iconAttrs}><path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
            } else {
                langIconHTML = `<svg ${iconAttrs}><rect width="18" height="14" x="3" y="5" rx="2"/><path d="M7 13h4"/><path d="M15 13h2"/><path d="M7 16h2"/><path d="M13 16h4"/></svg>`;
            }

            return `
                <button type="button" onclick="changeServerDetail(${index})"
                    class="ap-detail-srv-btn ${catCls} ${isActive ? 'active' : ''}">
                    <span class="ap-detail-srv-ico">${langIconHTML}</span>
                    <span class="ap-detail-srv-name">${serverName}</span>
                    <span class="ap-detail-srv-badge">
                        <span class="ap-detail-srv-dot"></span>
                        <span>${epText}</span>
                    </span>
                </button>
            `;
        }).join('');

        const serverHtml = labelHTML + buttonsHTML;

        if (desktopServerContainer) {
            desktopServerContainer.innerHTML = serverHtml;
            desktopServerContainer.className = "flex flex-wrap items-center gap-2 mb-4 w-full";
        }
        if (mobileServerContainer) {
            mobileServerContainer.innerHTML = serverHtml;
            mobileServerContainer.className = "flex flex-wrap items-center gap-2 mb-3 w-full";
            mobileServerContainer.style.scrollbarWidth = ''; // Đã bỏ ẩn thanh cuộn
        }
    }

    if (!desktopContainer && !mobileContainer) {
        console.warn('⚠️ Episode containers not found');
        return;
    }

    const serverData = episodes[currentServerIndexDetail]?.server_data || episodes[0].server_data;

    // Hiển thị/ẩn thanh tìm kiếm
    ['desktop', 'mobile'].forEach(type => {
        const searchContainer = document.getElementById(`episode-search-${type}`);
        if (searchContainer) {
            searchContainer.style.display = serverData.length > 0 ? 'flex' : 'none';
        }
    });

    // Lọc và Sắp xếp
    let displayEpisodes = [...serverData];
    if (window.episodeSearchTermDetail) {
        const term = window.episodeSearchTermDetail.toLowerCase();
        displayEpisodes = displayEpisodes.filter(ep => ep.name.toLowerCase().includes(term));
    }
    if (window.episodeSortOrderDetail === 'desc') {
        displayEpisodes.reverse();
    }

    const html = displayEpisodes.map((ep) => {
        const _urlP = new URLSearchParams(window.location.search);
        const _epParam = _urlP.get('episode');
        const _epNum = _epParam ? _epParam.replace(/^tap-/, '') : null;
        const isSingle = Boolean(
            currentMovie && (
                currentMovie.type === 'single' ||
                currentMovie.type === 'movie' ||
                currentMovie.chieu_rap === true ||
                currentMovie.is_cinema === true ||
                String(currentMovie.episode_total || '').trim() === '1' ||
                String(currentMovie.episode_total || '').trim() === '01' ||
                String(currentMovie.episode_current || '').toLowerCase().includes('full') ||
                String(currentMovie.episode_current || '').toLowerCase().includes('chiếu rạp') ||
                (Array.isArray(currentMovie.category) && currentMovie.category.some(c => {
                    const n = (typeof c === 'string' ? c : (c.name || c.slug || '')).toLowerCase();
                    return n.includes('chiếu rạp') || n.includes('phim lẻ');
                })) ||
                (Array.isArray(currentMovie.episodes) && currentMovie.episodes.length > 0 && Math.max(...currentMovie.episodes.map(s => (s.server_data || []).length)) === 1)
            )
        );

        const cleanSlug = ep.slug.replace(/^tap-/, '');
        const isActive = _epNum ? (cleanSlug === _epNum) : false;

        let epName = ep.name ? ep.name.trim() : '';
        if (isSingle || cleanSlug === 'full' || (displayEpisodes.length === 1 && (cleanSlug === '1' || epName === '1' || epName.toLowerCase() === 'full'))) {
            epName = 'Bản FULL';
        } else if (/^\d+$/.test(epName)) {
            epName = `Tập ${parseInt(epName, 10)}`;
        } else if (/^tập\s*0*(\d+)/i.test(epName)) {
            epName = epName.replace(/^tập\s*0*(\d+)/i, 'Tập $1');
        }

        const currentServer = currentMovie.episodes[currentServerIndexDetail];
        let catSlug = '';
        if (currentServer) {
            const sName = (currentServer.original_server_name || currentServer.server_name || '').toLowerCase();
            if (sName.includes('song ngữ') || sName.includes('bilingual')) catSlug = '-song-ngu';
            else if (sName.includes('thuyết minh') || sName.includes('thuyet minh')) catSlug = '-thuyet-minh';
            else if (sName.includes('lồng tiếng') || sName.includes('long tieng')) catSlug = '-long-tieng';
        }
        const sParam = (currentServerIndexDetail > 0 && !catSlug) ? `?server=${currentServerIndexDetail}` : '';
        const autoPlayQuery = sParam ? '&autoplay=1' : '?autoplay=1';
        const watchHref = isSingle
            ? `/xem-phim/${currentMovie.slug}/full${catSlug}${sParam}${autoPlayQuery}`
            : `/xem-phim/${currentMovie.slug}/tap-${cleanSlug}${catSlug}${sParam}${autoPlayQuery}`;

        return `
            <a href="${watchHref}"
                onclick="try{sessionStorage.setItem('aphim_direct_play','1');}catch(e){};if(typeof savePreloadedMovieData==='function'&&currentMovie)savePreloadedMovieData(currentMovie);"
                style="min-height: 36px;"
                class="group ${isActive ? 'bg-[#282c3f] border-[#fcd576] text-[#fcd576] font-bold shadow-[0_0_12px_rgba(252,213,118,0.25)]' : 'bg-[#212534] border-white/10 text-white hover:bg-[#2c3144] hover:border-white/20 font-medium'} border rounded-lg py-2.5 px-3 flex items-center justify-center gap-2 transition-all duration-200 w-full text-sm">
                <svg style="width: 14px !important; height: 14px !important; min-width: 14px !important; flex-shrink: 0 !important; display: inline-block !important; fill: currentColor !important;" viewBox="0 0 24 24">
                    <path d="M8 5v14l11-7z"/>
                </svg>
                <span class="truncate">${epName}</span>
            </a>
        `;
    }).join('');

    if (desktopContainer) desktopContainer.innerHTML = html;
    if (mobileContainer) mobileContainer.innerHTML = html;
}

window.changeServerDetail = function (index) {
    if (!currentMovie || !currentMovie.episodes || index < 0 || index >= currentMovie.episodes.length) return;
    if (index === currentServerIndexDetail) return;

    currentServerIndexDetail = index;
    try {
        if (currentMovie && currentMovie.slug) {
            const sObj = currentMovie.episodes[index];
            const rawName = sObj ? (sObj.original_server_name || sObj.server_name || '') : '';
            const type = rawName.toLowerCase().includes('song ngữ') ? 'song-ngu' : (rawName.toLowerCase().includes('thuyết minh') ? 'thuyet-minh' : (rawName.toLowerCase().includes('lồng tiếng') ? 'long-tieng' : 'vietsub'));
            const pref = { index, name: rawName, type, updatedAt: Date.now() };
            localStorage.setItem('aphim_server_pref_' + currentMovie.slug, JSON.stringify(pref));
            localStorage.setItem('aphim_server_' + currentMovie.slug, String(index));
        }
    } catch (e) {}
    renderEpisodes(currentMovie.episodes);
    renderVersions(currentMovie);

    // Cập nhật lại nút Xem Ngay chính khi người dùng đổi máy chủ trên movie-detail
    if (typeof setupWatchButton === 'function') {
        setupWatchButton(currentMovie);
    }
};

// Helper toast for favorite actions
function showMovieDetailToast(msg, isSuccess = true) {
    const toastType = isSuccess ? 'success' : 'info';
    if (typeof window.showToast === 'function') {
        window.showToast(msg, toastType, 3000);
        return;
    }
    if (typeof window.showMessage === 'function') {
        window.showMessage(msg, toastType, 3000);
        return;
    }
    const container = document.getElementById('ap-toast-container') || (() => {
        const c = document.createElement('div');
        c.id = 'ap-toast-container';
        c.className = 'ap-toast-container';
        document.body.appendChild(c);
        return c;
    })();
    const t = document.createElement('div');
    t.className = `ap-toast-card ap-toast--${toastType} ap-toast-${toastType} is-visible`;
    const body = document.createElement('div');
    body.className = 'ap-toast-body';
    const msgEl = document.createElement('div');
    msgEl.className = 'ap-toast-msg';
    msgEl.textContent = String(msg || '');
    body.appendChild(msgEl);
    t.appendChild(body);
    container.appendChild(t);
    setTimeout(() => {
        t.classList.remove('is-visible');
        t.classList.add('is-leaving');
        setTimeout(() => t.remove(), 280);
    }, 2400);
}

// Setup favorite button
function setupFavoriteButton() {
    const buttonsContainer = document.querySelector('.movie-actions-container');
    if (!buttonsContainer || !currentMovie) return;

    const movieSlug = currentMovie.slug || currentMovie.id;
    const isUserLoggedIn = (typeof authService !== 'undefined' && authService && typeof authService.isLoggedIn === 'function') ? authService.isLoggedIn() : false;
    const isFav = isUserLoggedIn ? userService.isFavorite(movieSlug) : false;

    const existingFavBtn = document.getElementById('favoriteMovieBtn');
    const existingPlBtn = document.getElementById('saveMovieBtn');

    if (existingFavBtn && existingPlBtn) {
        // Just bind events and update state to existing buttons
        const favSvg = existingFavBtn.querySelector('svg');
        const favSvgPath = existingFavBtn.querySelector('svg path');
        const favIcon = existingFavBtn.querySelector('.material-icons-round');
        const favText = existingFavBtn.querySelector('span:not(.material-icons-round)');

        const setFavState = (fav) => {
            if (favSvg) {
                favSvg.setAttribute('fill', fav ? '#ef4444' : 'none');
                favSvg.setAttribute('stroke', fav ? '#ef4444' : 'currentColor');
            }
            if (favSvgPath) {
                favSvgPath.setAttribute('d', 'M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z');
                favSvgPath.setAttribute('fill', fav ? '#ef4444' : 'none');
                favSvgPath.setAttribute('stroke', fav ? '#ef4444' : 'currentColor');
            }
            if (favIcon) favIcon.textContent = fav ? 'favorite' : 'favorite_border';
            if (favText) favText.textContent = fav ? 'Đã lưu' : 'Lưu phim';
            if (fav) {
                existingFavBtn.classList.add('is-favorite-active');
                existingFavBtn.setAttribute('title', 'Bỏ lưu phim');
            } else {
                existingFavBtn.classList.remove('is-favorite-active');
                existingFavBtn.setAttribute('title', 'Lưu phim');
            }
        };

        setFavState(isFav);

        // Single click binding to prevent duplicate listeners
        existingFavBtn.onclick = (e) => {
            e.preventDefault();
            const loggedIn = (typeof authService !== 'undefined' && authService && typeof authService.isLoggedIn === 'function') ? authService.isLoggedIn() : false;
            if (!loggedIn) {
                if (typeof window.showAuthModal === 'function') {
                    window.showAuthModal('login');
                } else if (typeof showAuthModal === 'function') {
                    showAuthModal('login');
                } else {
                    _aphimDetailNotify('Vui lòng đăng nhập để lưu phim vào danh sách yêu thích!', 'warning');
                }
                return;
            }

            const targetSlug = currentMovie.slug || currentMovie.id;
            if (userService.isFavorite(targetSlug)) {
                userService.removeFromFavorites(targetSlug);
                setFavState(false);
                showMovieDetailToast('Đã xóa khỏi danh sách yêu thích', false);
            } else {
                if (userService.addToFavorites(currentMovie)) {
                    setFavState(true);
                    showMovieDetailToast('❤️ Đã lưu vào danh sách yêu thích!', true);
                }
            }
        };

                const plSvg = existingPlBtn.querySelector('svg');
        const plSvgPath = existingPlBtn.querySelector('svg path');
        const plText = existingPlBtn.querySelector('span:not(.material-icons-round)');

        const getMoviePlaylistCount = (slug) => {
            if (!slug) return 0;
            const loggedIn = (typeof authService !== 'undefined' && authService && typeof authService.isLoggedIn === 'function') ? authService.isLoggedIn() : false;
            if (!loggedIn) return 0;
            let lists = [];
            try {
                if (typeof playlistService !== 'undefined' && typeof playlistService.getAll === 'function') {
                    lists = playlistService.getAll();
                } else {
                    lists = JSON.parse(localStorage.getItem('cinestream_playlists') || '[]');
                }
            } catch (e) { lists = []; }
            if (!Array.isArray(lists)) return 0;
            return lists.filter(pl => Array.isArray(pl.movies) && pl.movies.some(m => m && (m.slug === slug || m.id === slug))).length;
        };

        const setPlaylistState = (count) => {
            const inList = count > 0;
            if (plSvg) {
                plSvg.setAttribute('fill', 'none');
                plSvg.setAttribute('stroke', inList ? '#34d399' : 'currentColor');
                plSvg.setAttribute('stroke-width', inList ? '2.5' : '2');
            }
            if (plSvgPath) {
                plSvgPath.setAttribute('d', inList ? 'M5 13l4 4L19 7' : 'M12 4v16m8-8H4');
                plSvgPath.setAttribute('fill', 'none');
                plSvgPath.setAttribute('stroke', inList ? '#34d399' : 'currentColor');
            }
            if (plText) plText.textContent = inList ? 'Đã thêm' : 'Thêm vào';
            if (inList) {
                existingPlBtn.classList.add('is-playlist-active');
                existingPlBtn.setAttribute('title', `Đã thêm vào ${count} danh sách phát (Nhấn để chỉnh sửa)`);
            } else {
                existingPlBtn.classList.remove('is-playlist-active');
                existingPlBtn.setAttribute('title', 'Thêm vào danh sách');
            }
        };

        const syncPlaylistBtnState = () => {
            const slug = currentMovie ? (currentMovie.slug || currentMovie.id) : '';
            setPlaylistState(getMoviePlaylistCount(slug));
        };
        syncPlaylistBtnState();

        if (!window._apPlaylistBtnSyncBound) {
            window._apPlaylistBtnSyncBound = true;
            const refreshActionButtons = () => {
                if (typeof window._apSyncPlaylistBtnState === 'function') window._apSyncPlaylistBtnState();
            };
            window.addEventListener('ap:playlists-updated', refreshActionButtons);
            window.addEventListener('auth:profileSynced', refreshActionButtons);
            window.addEventListener('storage', (ev) => {
                if (ev.key === 'cinestream_playlists' || ev.key === 'cinestream_user') refreshActionButtons();
            });
        }
        window._apSyncPlaylistBtnState = syncPlaylistBtnState;

        existingPlBtn.onclick = (e) => {
            e.preventDefault();
            const loggedIn = (typeof authService !== 'undefined' && authService && typeof authService.isLoggedIn === 'function') ? authService.isLoggedIn() : false;
            if (!loggedIn) {
                if (typeof window.showAuthModal === 'function') {
                    window.showAuthModal('login');
                } else if (typeof showAuthModal === 'function') {
                    showAuthModal('login');
                } else {
                    _aphimDetailNotify('Vui lòng đăng nhập để thêm vào danh sách phát!', 'warning');
                }
                return;
            }
            if (typeof openPlaylistModal === 'function') {
                openPlaylistModal({
                    slug: currentMovie.slug || currentMovie.id,
                    name: currentMovie.name || currentMovie.title,
                    thumb_url: currentMovie.thumb_url || currentMovie.poster_url,
                    year: currentMovie.year
                });
            }
        };
        return;
    }

    const favBtn = document.createElement('button');
    favBtn.className = 'px-5 h-10 sm:px-6 sm:h-12 lg:w-auto lg:h-auto lg:px-8 lg:py-4 bg-[#323447] lg:bg-white/10 lg:hover:bg-white/20 text-gray-300 lg:text-white font-semibold rounded-full lg:backdrop-blur-md border border-white/5 lg:border-white/30 lg:hover:border-white/50 transition-all duration-300 flex items-center justify-center gap-0 lg:gap-3 shadow-lg flex-shrink-0';
    favBtn.innerHTML = `
        <span class="material-icons-round text-[18px] sm:text-xl lg:text-xl">${isFav ? 'favorite' : 'favorite_border'}</span>
        <span class="hidden lg:inline text-base whitespace-nowrap">${isFav ? 'Đã lưu' : 'Lưu phim'}</span>
    `;

    favBtn.onclick = (e) => {
        e.preventDefault();
        const loggedIn = (typeof authService !== 'undefined' && authService && typeof authService.isLoggedIn === 'function') ? authService.isLoggedIn() : false;
        if (!loggedIn) {
            if (typeof window.showAuthModal === 'function') {
                window.showAuthModal('login');
            } else if (typeof showAuthModal === 'function') {
                showAuthModal('login');
            } else {
                _aphimDetailNotify('Vui lòng đăng nhập để lưu phim vào danh sách yêu thích!', 'warning');
            }
            return;
        }

        const targetSlug = currentMovie.slug || currentMovie.id;
        if (userService.isFavorite(targetSlug)) {
            userService.removeFromFavorites(targetSlug);
            favBtn.innerHTML = '<span class="material-icons-round text-2xl lg:text-xl">favorite_border</span><span class="hidden lg:inline text-base whitespace-nowrap">Lưu phim</span>';
            showMovieDetailToast('Đã xóa khỏi danh sách yêu thích', false);
        } else {
            if (userService.addToFavorites(currentMovie)) {
                favBtn.innerHTML = '<span class="material-icons-round text-2xl lg:text-xl">favorite</span><span class="hidden lg:inline text-base whitespace-nowrap">Đã lưu</span>';
                showMovieDetailToast('❤️ Đã lưu vào danh sách yêu thích!', true);
            }
        }
    };

    buttonsContainer.appendChild(favBtn);

    // ── Playlist button ──────────────────────────────────
    const plBtn = document.createElement('button');
    plBtn.className = 'px-5 h-10 sm:px-6 sm:h-12 lg:w-auto lg:h-auto lg:px-8 lg:py-4 bg-[#323447] lg:bg-white/10 lg:hover:bg-white/20 text-gray-300 lg:text-white font-semibold rounded-full lg:backdrop-blur-md border border-white/5 lg:border-white/30 lg:hover:border-white/50 transition-all duration-300 flex items-center justify-center gap-0 lg:gap-3 shadow-lg flex-shrink-0';
    plBtn.innerHTML = `
        <span class="material-icons-round text-[18px] sm:text-xl lg:text-xl">playlist_add</span>
        <span class="hidden lg:inline text-base whitespace-nowrap">Thêm vào</span>
    `;
    plBtn.addEventListener('click', () => {
        // ✅ Auth gate: hiện modal nếu chưa đăng nhập
        const loggedIn = (typeof authService !== 'undefined' && authService && typeof authService.isLoggedIn === 'function') ? authService.isLoggedIn() : false;
        if (!loggedIn) {
            if (typeof window.showAuthModal === 'function') window.showAuthModal('login');
            else if (typeof showAuthModal === 'function') showAuthModal('login');
            return;
        }
        if (typeof openPlaylistModal === 'function') {
            openPlaylistModal({
                slug: currentMovie.slug,
                name: currentMovie.name,
                thumb_url: currentMovie.thumb_url || currentMovie.poster_url,
                year: currentMovie.year
            });
        }
    });
    buttonsContainer.appendChild(plBtn);
}

// Setup rating system
function setupRatingSystem() {
    // Comment section is now static in HTML
    const commentsSection = document.getElementById('comments-section') || document.querySelector('#comments-section');

    if (!commentsSection) {
        console.error("DOM Element #comments-section not found!");
        return;
    }

    if (!currentMovie) {
        console.warn("currentMovie is null, cannot setup rating.");
        return;
    }

    if (authService.isLoggedIn()) {
        setupRatingStars();
        setupRatingSubmit();
    } else {
        // ✅ Chưa đăng nhập: gắn click submitRating để hiện auth modal
        const submitBtn = document.getElementById('submitRating');
        if (submitBtn) {
            submitBtn.addEventListener('click', () => {
                if (typeof window.showAuthModal === 'function') window.showAuthModal('login');
            });
        }
    }
}

// Setup rating stars
function setupRatingStars() {
    const stars = document.querySelectorAll('.rating-star');
    const ratingValue = document.getElementById('ratingValue');
    const ratingStarsEl = document.getElementById('ratingStars');

    // Guard: nếu không có element rating stars thì bỏ qua
    if (!ratingStarsEl || stars.length === 0) return;

    let selectedRating = 0;

    // Load user's existing rating
    const userRating = ratingService.getUserRating(currentMovie.slug);
    if (userRating) {
        selectedRating = userRating.rating;
        updateStars(selectedRating);
        document.getElementById('commentInput').value = userRating.comment || '';
    }

    stars.forEach(star => {
        star.addEventListener('click', () => {
            selectedRating = parseInt(star.dataset.rating);
            updateStars(selectedRating);
        });

        star.addEventListener('mouseenter', () => {
            const rating = parseInt(star.dataset.rating);
            updateStars(rating, true);
        });
    });

    document.getElementById('ratingStars').addEventListener('mouseleave', () => {
        updateStars(selectedRating);
    });

    function updateStars(rating, isHover = false) {
        stars.forEach((star, index) => {
            if (index < rating) {
                star.classList.remove('text-gray-600');
                star.classList.add('text-yellow-400');
            } else {
                star.classList.remove('text-yellow-400');
                star.classList.add('text-gray-600');
            }
        });
        ratingValue.textContent = `${rating}/10`;
        if (!isHover) selectedRating = rating;
    }
}

// Setup rating submit
function setupRatingSubmit() {
    const submitBtn = document.getElementById('submitRating');
    const commentInput = document.getElementById('commentInput');
    const ratingValue = document.getElementById('ratingValue');

    // Guard: firebase-comments.js đã xử lý submit rồi, bỏ qua nếu thiếu element
    if (!submitBtn || !ratingValue) return;

    submitBtn.addEventListener('click', () => {
        const rating = parseInt(ratingValue.textContent.split('/')[0]);
        const comment = commentInput.value.trim();

        if (rating === 0) {
            _aphimDetailNotify('Vui lòng chọn số sao đánh giá', 'warning');
            return;
        }

        const result = ratingService.addRating(currentMovie.slug, rating, comment);
        if (result.success) {
            _aphimDetailNotify('Đánh giá của bạn đã được gửi!', 'success');
            loadRatingsAndComments(currentMovie.slug);
        }
    });
}

// Setup comment system
function setupCommentSystem() {
    // Comments will be loaded in loadRatingsAndComments
}

// Load ratings and comments
function loadRatingsAndComments(slug) {
    const ratings = ratingService.getRatings(slug);
    const avg = ratingService.getAverageRating(slug);

    const container = document.getElementById('ratingsContainer');

    if (!container) return;

    if (ratings.length === 0) {
        container.innerHTML = '<p class="text-gray-400 text-center py-8">Chưa có đánh giá nào</p>';
        return;
    }

    container.innerHTML = ratings.map(rating => `
        <div class="border-t border-white/5 pt-6 mt-6">
            <div class="flex items-start gap-4">
                <div class="w-12 h-12 rounded-full bg-primary flex items-center justify-center text-black font-bold flex-shrink-0">
                    ${rating.userName.charAt(0).toUpperCase()}
                </div>
                <div class="flex-1">
                    <div class="flex items-center justify-between mb-2">
                        <div>
                            <div class="font-bold text-white">${rating.userName}</div>
                            <div class="flex items-center gap-2 text-sm text-gray-400">
                                <span class="flex items-center gap-1 text-yellow-400 font-bold">
                                    <span class="material-icons-round text-sm">star</span>
                                    ${rating.rating}/10
                                </span>
                                <span>•</span>
                                <span>${new Date(rating.createdAt).toLocaleDateString('vi-VN')}</span>
                            </div>
                        </div>
                    </div>
                    ${rating.comment ? `<p class="text-gray-300 leading-relaxed">${rating.comment}</p>` : ''}
                </div>
            </div>
        </div>
    `).join('');
}

// Show error / Cinema Notice dạng Popup nổi giữa màn hình (Giữ nguyên trang phim phía sau)
function showError(message) {
    const main = document.querySelector('main');
    if (main) {
        main.classList.add('loaded');
        main.style.opacity = '1';
        main.style.visibility = 'visible';
    }

    // Xác định tên phim tự động (từ dữ liệu phim, DOM hoặc slug)
    const currentSlug = (typeof slug !== 'undefined' && slug) ? slug : (window.location.pathname.split('/').filter(Boolean).pop() || '');
    const movieTitle = (typeof currentMovie !== 'undefined' && currentMovie && currentMovie.name ? currentMovie.name : '') ||
        document.getElementById('breadcrumb-movie-name')?.textContent?.trim() ||
        document.querySelector('h1.movie-title')?.textContent?.trim() ||
        (currentSlug ? currentSlug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') : 'Phim');

    // Nổi popup thông báo lên giữa màn hình trên nền trang phim
    showCinemaNoticePopup(movieTitle);
}

// 🍿 Popup thông báo phim chiếu rạp nổi lên giữa màn hình (chuẩn Ảnh số 3)
function showCinemaNoticePopup(movieTitle) {
    const existing = document.getElementById('cinemaNoticeModal');
    if (existing) existing.remove();

    const title = movieTitle || 'Phim';
    const modal = document.createElement('div');
    modal.id = 'cinemaNoticeModal';
    modal.className = 'cinema-notice-modal-backdrop';
    modal.innerHTML = `
        <div class="cinema-notice-card" onclick="event.stopPropagation();" onpointerdown="event.stopPropagation();">
            <!-- Nút đóng (X) ở góc phải - phản hồi chạm 0ms -->
            <button onpointerdown="closeCinemaNoticePopup(event)" onclick="closeCinemaNoticePopup(event)" class="cinema-notice-close-btn" title="Đóng thông báo">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                    <line x1="18" y1="6" x2="6" y2="18"></line>
                    <line x1="6" y1="6" x2="18" y2="18"></line>
                </svg>
            </button>

            <!-- Bên trái: Mascot gấu ăn bắp rang bơ to rõ không viền bọc -->
            <div class="cinema-notice-mascot">
                <dotlottie-wc src="/icons/panda-popcorn.lottie" autoplay loop></dotlottie-wc>
            </div>

            <!-- Ở giữa: Nội dung rõ ràng, đầy đủ không bị cắt chữ -->
            <div class="cinema-notice-content">
                <div class="cinema-notice-title">
                    Phim đang chiếu Rạp • Sớm có bản đẹp! 🎉
                </div>
                <div class="cinema-notice-desc">
                    <strong style="color: #fef08a;">${title}</strong> hiện đang công chiếu tại rạp. Trang sẽ sớm cập nhật bản đẹp, bạn vui lòng quay lại sau nhé!
                </div>
            </div>

            <!-- Bên phải: Nút "Phim khác" dạng viên thuốc chuẩn Ảnh số 3 -->
            <a href="/danh-sach?list=phim-chieu-rap" class="cinema-notice-btn" title="Khám phá các phim chiếu rạp khác">
                Phim khác
            </a>
        </div>
    `;

    // Chạm/bấm ra ngoài khoảng tối để đóng popup tức thì 0ms
    modal.addEventListener('pointerdown', (e) => {
        if (e.target === modal) closeCinemaNoticePopup(e);
    });
    modal.addEventListener('click', (e) => {
        if (e.target === modal) closeCinemaNoticePopup(e);
    });

    document.body.appendChild(modal);
}
window.showCinemaNoticePopup = showCinemaNoticePopup;

window.closeCinemaNoticePopup = function(e) {
    if (e && typeof e.stopPropagation === 'function') {
        e.stopPropagation();
    }
    const el = document.getElementById('cinemaNoticeModal');
    if (el) {
        if (el._isClosing) return;
        el._isClosing = true;
        const card = el.querySelector('.cinema-notice-card');
        if (card) {
            card.style.transition = 'transform 0.12s cubic-bezier(0.4, 0, 1, 1), opacity 0.12s ease';
            card.style.transform = 'scale(0.88)';
            card.style.opacity = '0';
        }
        el.style.transition = 'opacity 0.12s ease';
        el.style.opacity = '0';
        setTimeout(() => el.remove(), 120);
    }
};

// Show trailer modal
function showTrailerModal(trailerUrl, movieName) {
    // Extract YouTube video ID from URL
    let videoId = '';

    if (trailerUrl.includes('youtube.com/watch?v=')) {
        videoId = trailerUrl.split('v=')[1].split('&')[0];
    } else if (trailerUrl.includes('youtu.be/')) {
        videoId = trailerUrl.split('youtu.be/')[1].split('?')[0];
    } else if (trailerUrl.includes('youtube.com/embed/')) {
        videoId = trailerUrl.split('embed/')[1].split('?')[0];
    }

    // Create modal
    const modal = document.createElement('div');
    modal.className = 'fixed inset-0 z-[100] flex items-center justify-center bg-black/90 backdrop-blur-sm';
    modal.innerHTML = `
        <div class="relative w-full max-w-5xl mx-4">
            <button onclick="this.closest('.fixed').remove()" 
                class="absolute -top-12 right-0 text-white hover:text-primary transition-colors">
                <span class="material-icons-round text-4xl">close</span>
            </button>
            <div class="bg-surface-dark rounded-xl overflow-hidden border border-white/10">
                <div class="p-4 border-b border-white/10">
                    <h3 class="text-xl font-bold text-white">Trailer - ${movieName}</h3>
                </div>
                <div class="relative aspect-video">
                    ${videoId ? `
                        <iframe 
                            src="https://www.youtube.com/embed/${videoId}?autoplay=1" 
                            class="w-full h-full"
                            frameborder="0" 
                            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" 
                            allowfullscreen>
                        </iframe>
                    ` : `
                        <div class="w-full h-full flex items-center justify-center text-gray-400">
                            <p>Không thể phát trailer</p>
                        </div>
                    `}
                </div>
            </div>
        </div>
    `;

    // Close on click outside
    modal.addEventListener('click', (e) => {
        if (e.target === modal) {
            modal.remove();
        }
    });

    // Close on ESC key
    document.addEventListener('keydown', function escHandler(e) {
        if (e.key === 'Escape') {
            modal.remove();
            document.removeEventListener('keydown', escHandler);
        }
    });

    document.body.appendChild(modal);
}



// --- EVENT LISTENERS CHO TÌM KIẾM/SẮP XẾP TẬP PHIM (DETAIL PAGE) ---
document.addEventListener('DOMContentLoaded', () => {
    ['desktop', 'mobile'].forEach(type => {
        const searchInput = document.getElementById(`search-episode-input-${type}`);
        const sortBtn = document.getElementById(`sort-episodes-btn-${type}`);

        if (searchInput) {
            searchInput.addEventListener('input', (e) => {
                window.episodeSearchTermDetail = e.target.value;
                // Đồng bộ 2 input
                ['desktop', 'mobile'].forEach(t => {
                    if (t !== type) {
                        const otherInput = document.getElementById(`search-episode-input-${t}`);
                        if (otherInput) otherInput.value = e.target.value;
                    }
                });
                if (currentMovie && currentMovie.episodes) {
                    renderEpisodes(currentMovie.episodes);
                }
            });
        }

        if (sortBtn) {
            sortBtn.addEventListener('click', () => {
                window.episodeSortOrderDetail = window.episodeSortOrderDetail === 'asc' ? 'desc' : 'asc';
                if (currentMovie && currentMovie.episodes) {
                    renderEpisodes(currentMovie.episodes);
                }
            });
        }
    });
});

// Helper to normalize and remove Vietnamese accents
function removeVietnameseAccents(str) {
    if (!str) return '';
    return str.normalize('NFD')
              .replace(/[\u0300-\u036f]/g, '')
              .replace(/đ/g, 'd').replace(/Đ/g, 'D')
              .toLowerCase()
              .replace(/[^a-z0-9\s]/g, '')
              .replace(/\s+/g, ' ')
              .trim();
}

// Helper to remove prefixes like NSƯT, NSND, etc.
function cleanActorTitle(name) {
    if (!name) return '';
    return name.replace(/^(NSƯT|NSND|Nghệ sĩ|Đạo diễn|MC|Diễn viên)\s+/i, '').trim();
}

// Instant 0ms local SVG initials avatar (replaces slow ~528ms external ui-avatars.com requests)
function _aphimInitialsSvgDataUrl(name) {
    const clean = String(name || 'DV').trim();
    const parts = clean.split(/\s+/).filter(Boolean);
    let initials = 'DV';
    if (parts.length >= 2) {
        initials = (parts[0][0] || '') + (parts[parts.length - 1][0] || '');
    } else if (parts.length === 1) {
        initials = parts[0].slice(0, 2);
    }
    const safeText = initials.toUpperCase().replace(/[&<>"']/g, '');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="185" height="185" viewBox="0 0 185 185"><rect width="185" height="185" fill="#1e2130"/><text x="50%" y="53%" dominant-baseline="middle" text-anchor="middle" fill="#fcd576" font-family="Be Vietnam Pro,system-ui,sans-serif" font-size="72" font-weight="700">${safeText}</text></svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

// Helper to fetch complete cast data with photos & fallbacks (deduped + throttled concurrency)
window.__aphimCastDataPromises = window.__aphimCastDataPromises || new Map();

async function fetchCastDataForMovie(movie) {
    if (!movie) return [];
    const slugKey = String(movie.slug || movie.name || '');
    if (slugKey && window.__aphimCastDataPromises.has(slugKey)) {
        return window.__aphimCastDataPromises.get(slugKey);
    }

    const work = (async () => {
        let tmdbCast = [];
        let actorList = (movie.actor || []).filter(a => a && a.trim() !== '' && a !== 'Đang cập nhật');

        // 1. Try existing tmdb.id
        try {
            if (movie.tmdb && movie.tmdb.id) {
                const tmdbType = movie.tmdb.type === 'tv' ? 'tv' : 'movie';
                const res = await fetch(`/api/tmdb/${tmdbType}/${movie.tmdb.id}/credits`);
                if (res.ok) {
                    const cData = await res.json();
                    tmdbCast = cData.cast || [];
                }
            }
        } catch (e) {}

        // 2. Fallback TMDB multi search ONLY when tmdbCast is empty (skip if custom movie without tmdb/actor hints)
        if (tmdbCast.length === 0 && (movie.origin_name || movie.name) && !movie.is_custom) {
            try {
                const queryName = movie.origin_name || movie.name;
                const searchRes = await fetch(`/api/tmdb/search/multi?query=${encodeURIComponent(queryName)}`);
                if (searchRes.ok) {
                    const sData = await searchRes.json();
                    if (sData.results && sData.results.length > 0) {
                        const match = sData.results[0];
                        const tmdbType = match.media_type === 'tv' ? 'tv' : 'movie';
                        const credRes = await fetch(`/api/tmdb/${tmdbType}/${match.id}/credits`);
                        if (credRes.ok) {
                            const cData = await credRes.json();
                            const candidateCast = cData.cast || [];
                            if (actorList.length > 0) {
                                const hasMatch = candidateCast.some(c => {
                                    if (!c || !c.name) return false;
                                    const cNorm = typeof removeVietnameseAccents === 'function' ? removeVietnameseAccents(c.name) : c.name.toLowerCase();
                                    const cOrig = typeof removeVietnameseAccents === 'function' ? removeVietnameseAccents(c.original_name || '') : (c.original_name || '').toLowerCase();
                                    return actorList.some(a => {
                                        const cleanedA = typeof cleanActorTitle === 'function' ? cleanActorTitle(a) : a;
                                        const aNorm = typeof removeVietnameseAccents === 'function' ? removeVietnameseAccents(cleanedA) : cleanedA.toLowerCase();
                                        if (!aNorm || aNorm.length < 2) return false;
                                        if (cNorm && cNorm === aNorm) return true;
                                        if (cOrig && cOrig === aNorm) return true;
                                        if (cNorm && cNorm.length >= 4 && aNorm.length >= 4 && (cNorm.includes(aNorm) || aNorm.includes(cNorm))) return true;
                                        if (cOrig && cOrig.length >= 4 && aNorm.length >= 4 && (cOrig.includes(aNorm) || aNorm.includes(cOrig))) return true;
                                        return false;
                                    });
                                });
                                if (hasMatch) {
                                    tmdbCast = candidateCast;
                                    movie._verifiedTmdb = { id: match.id, type: tmdbType };
                                }
                            } else {
                                tmdbCast = candidateCast;
                                movie._verifiedTmdb = { id: match.id, type: tmdbType };
                            }
                        }
                    }
                }
            } catch (e) {}
        }

        // 3. Populate actorList if empty
        if (actorList.length === 0 && tmdbCast.length > 0) {
            actorList = tmdbCast.slice(0, 12).map(c => c.name);
            const sidebarActorsEl = document.getElementById('sidebar-actors-text');
            if (sidebarActorsEl) {
                sidebarActorsEl.textContent = actorList.join(', ');
            }
        }

        // 4. Map cast & resolve missing photos using throttled getActorAvatarClient (capped max 10 avatar fallbacks)
        const targetActors = actorList.slice(0, 12);
        const assignedCastIds = new Set();
        const assignedPhotoUrls = new Set();

        const result = targetActors.map((actorName) => {
            const cleanedName = typeof cleanActorTitle === 'function' ? cleanActorTitle(actorName) : String(actorName).trim();
            const aNorm = typeof removeVietnameseAccents === 'function' ? removeVietnameseAccents(cleanedName) : cleanedName.toLowerCase();

            let matched = null;
            if (aNorm && aNorm.length >= 2) {
                matched = tmdbCast.find(c => {
                    if (!c || !c.name || (c.id && assignedCastIds.has(c.id))) return false;
                    const cNorm = typeof removeVietnameseAccents === 'function' ? removeVietnameseAccents(c.name) : c.name.toLowerCase();
                    const cOrig = typeof removeVietnameseAccents === 'function' ? removeVietnameseAccents(c.original_name || '') : (c.original_name || '').toLowerCase();
                    if (cNorm && cNorm === aNorm) return true;
                    if (cOrig && cOrig === aNorm) return true;
                    if (cNorm && cNorm.length >= 4 && aNorm.length >= 4 && (cNorm.includes(aNorm) || aNorm.includes(cNorm))) return true;
                    if (cOrig && cOrig.length >= 4 && aNorm.length >= 4 && (cOrig.includes(aNorm) || aNorm.includes(cOrig))) return true;
                    return false;
                });
            }

            if (matched && matched.id) {
                assignedCastIds.add(matched.id);
            }

            let profileUrl = matched && matched.profile_path ? `https://image.tmdb.org/t/p/w185${matched.profile_path}` : '';
            if (profileUrl && assignedPhotoUrls.has(profileUrl)) {
                profileUrl = '';
            }
            if (profileUrl) {
                assignedPhotoUrls.add(profileUrl);
            }

            const charName = matched && matched.character ? matched.character : 'Diễn viên';
            const fallbackUrl = _aphimInitialsSvgDataUrl(cleanedName || actorName);

            return {
                name: actorName,
                cleanedName,
                character: charName,
                photoUrl: profileUrl,
                fallbackUrl
            };
        });

        // Resolve missing avatars through concurrency-limited window.getActorAvatarClient (max 2 concurrent)
        const missingItems = result.filter(item => !item.photoUrl).slice(0, 10);
        if (missingItems.length > 0 && typeof window.getActorAvatarClient === 'function') {
            await Promise.all(missingItems.map(async (item) => {
                try {
                    const cachedAvatar = await window.getActorAvatarClient(item.cleanedName);
                    if (cachedAvatar && !assignedPhotoUrls.has(cachedAvatar)) {
                        assignedPhotoUrls.add(cachedAvatar);
                        item.photoUrl = _aphimDetailThumbUrl(cachedAvatar, 185, 80);
                        item.directPhotoUrl = cachedAvatar;
                    }
                } catch (_) {}
            }));
        }

        result.forEach(item => {
            if (!item.photoUrl) item.photoUrl = item.fallbackUrl;
        });

        return result;
    })();

    if (slugKey) window.__aphimCastDataPromises.set(slugKey, work);
    return work;
}

function renderCastMarkup(castData) {
    const castGrid = document.getElementById('tab-cast-grid');
    if (castGrid && castData.length > 0) {
        castGrid.innerHTML = castData.map(actor => {
            const safeFb = ((actor.directPhotoUrl && actor.directPhotoUrl !== actor.photoUrl) ? actor.directPhotoUrl : actor.fallbackUrl).replace(/"/g, '&quot;');
            const initialsFb = String(actor.fallbackUrl || '').replace(/"/g, '&quot;');
            const safeName = String(actor.name || '').replace(/"/g, '&quot;');
            const safeChar = String(actor.character || '').replace(/"/g, '&quot;');
            return `
                <div class="ap-cast-tab-card flex flex-col group cursor-pointer transition-all duration-300 hover:-translate-y-1">
                    <div class="w-full aspect-[3/4] bg-[#0d0f1a] rounded-xl overflow-hidden shadow-md border border-white/10 group-hover:border-[#fcd576]/60 transition-all relative flex items-center justify-center">
                        <img src="${actor.photoUrl}" data-safe-fb="${safeFb}" data-fallback="${initialsFb}" alt="${safeName}" class="w-full h-full object-cover object-[center_18%] group-hover:scale-105 transition-transform duration-500" loading="lazy" decoding="async" onerror="if(!this.dataset.tried && this.dataset.safeFb && this.src!==this.dataset.safeFb){this.dataset.tried='1';this.src=this.dataset.safeFb;}else{this.onerror=null;this.src=this.dataset.fallback;}" />
                    </div>
                    <div class="pt-2 text-center flex flex-col justify-center px-0.5">
                        <h3 class="text-white font-semibold text-xs sm:text-[13px] line-clamp-2 leading-snug group-hover:text-[#fcd576] transition-colors" title="${safeName}">${actor.name}</h3>
                        ${actor.character ? `<p class="text-gray-400 text-[10.5px] font-normal line-clamp-1 mt-0.5" title="${safeChar}">${actor.character}</p>` : ''}
                    </div>
                </div>
            `;
        }).join('');
    }

    const sideCastGrid = document.getElementById('movie-cast-side-grid');
    const sideCastSection = document.getElementById('movie-cast-side-section');
    if (sideCastGrid && castData.length > 0) {
        if (sideCastSection) sideCastSection.classList.remove('hidden');
        sideCastGrid.innerHTML = castData.map((actor, idx) => {
            const safeFb = ((actor.directPhotoUrl && actor.directPhotoUrl !== actor.photoUrl) ? actor.directPhotoUrl : actor.fallbackUrl).replace(/"/g, '&quot;');
            const initialsFb = String(actor.fallbackUrl || '').replace(/"/g, '&quot;');
            const safeName = String(actor.name || '').replace(/"/g, '&quot;');
            const safeChar = String(actor.character || '').replace(/"/g, '&quot;');
            const loadingAttr = idx >= 6 ? 'lazy' : 'eager';
            return `
                <div class="ap-cast-card group cursor-pointer flex-shrink-0">
                    <div class="ap-cast-photo">
                        <img src="${actor.photoUrl}" data-safe-fb="${safeFb}" data-fallback="${initialsFb}" alt="${safeName}" loading="${loadingAttr}" decoding="async" onerror="if(!this.dataset.tried && this.dataset.safeFb && this.src!==this.dataset.safeFb){this.dataset.tried='1';this.src=this.dataset.safeFb;}else{this.onerror=null;this.src=this.dataset.fallback;}" />
                    </div>
                    <h3 class="ap-cast-name" title="${safeName}">${actor.name}</h3>
                    ${actor.character && actor.character.trim().toLowerCase() !== 'diễn viên' ? `<p class="ap-cast-role" title="${safeChar}">${actor.character}</p>` : ''}
                </div>
            `;
        }).join('');

        if (window.alignTopWeeklyWithCast) {
            window.alignTopWeeklyWithCast();
            setTimeout(window.alignTopWeeklyWithCast, 300);
        }
    }
}

async function populateGalleryTab(movie) {
    const galleryGrid = document.getElementById('tab-gallery-images');
    if (!galleryGrid || galleryGrid.dataset.loadedSlug === movie.slug) return;
    galleryGrid.dataset.loadedSlug = movie.slug;

    let backdrops = [];
    try {
        if (movie.tmdb && movie.tmdb.id) {
            const tmdbType = movie.tmdb.type === 'tv' ? 'tv' : 'movie';
            backdrops = await _aphimFetchTmdbImagesOnce(tmdbType, movie.tmdb.id);
        }
        if (backdrops.length === 0 && movie._verifiedTmdb) {
            backdrops = await _aphimFetchTmdbImagesOnce(movie._verifiedTmdb.type, movie._verifiedTmdb.id);
        }
    } catch (e) {}

    if (backdrops.length > 0) {
        window.tabGalleryImageUrls = backdrops.slice(0, 12).map((img) => `https://image.tmdb.org/t/p/w1280${img.file_path}`);
        galleryGrid.innerHTML = backdrops.slice(0, 12).map((img, idx) => `
            <div onclick="if(window.openLightbox) window.openLightbox(window.tabGalleryImageUrls, ${idx})" class="aspect-video rounded-xl overflow-hidden bg-gray-900 border border-white/10 hover:border-white/40 transition-all cursor-pointer shadow-lg group">
                <img src="https://image.tmdb.org/t/p/w500${img.file_path}" alt="Gallery Image" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" loading="lazy" decoding="async" />
            </div>
        `).join('');
    } else {
        const fallbackImgs = [movie.poster_url, movie.thumb_url].filter(Boolean);
        if (fallbackImgs.length > 0) {
            window.tabGalleryImageUrls = fallbackImgs.map(url => _aphimRawOriginUrl(url));
            galleryGrid.innerHTML = fallbackImgs.map((url, idx) => {
                const directUrl = _aphimRawOriginUrl(url);
                const thumbUrl = _aphimDetailThumbUrl(url, 480, 82);
                return `
                    <div onclick="if(window.openLightbox) window.openLightbox(window.tabGalleryImageUrls, ${idx})" class="aspect-video rounded-xl overflow-hidden bg-gray-900 border border-white/10 hover:border-white/40 transition-all cursor-pointer shadow-lg group">
                        <img src="${thumbUrl}" data-fallback="${directUrl}" onerror="if(!this.dataset.tried && this.dataset.fallback){this.dataset.tried='1';this.src=this.dataset.fallback;}" alt="Gallery" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" loading="lazy" decoding="async" />
                    </div>
                `;
            }).join('');
        } else {
            galleryGrid.innerHTML = `<p class="text-gray-400 text-sm col-span-full">Đang cập nhật...</p>`;
        }
    }
}

async function populateRecommendTab(movie) {
    const recGrid = document.getElementById('tab-recommend-grid');
    if (!recGrid) return;
    // Keep SSR-rendered recommendations intact unless the grid is empty
    if (recGrid.dataset.loadedSlug === movie.slug || recGrid.querySelectorAll('a').length > 0) return;
    recGrid.dataset.loadedSlug = movie.slug;

    try {
        let recItems = [];
        if (typeof movieAPI !== 'undefined' && movieAPI.fetchWithFallback) {
            const res = await movieAPI.fetchWithFallback('/danh-sach/phim-moi-cap-nhat?page=1&limit=12');
            const rawData = await res.json();
            const data = movieAPI.normalizeResponse ? movieAPI.normalizeResponse(rawData) : rawData;
            recItems = (data?.data?.items || data?.items || []).filter(m => m && m.slug !== movie.slug).slice(0, 12);
        }
        if (!recItems || recItems.length === 0) {
            const res = await fetch('https://phimapi.com/danh-sach/phim-moi-cap-nhat?page=1');
            const data = await res.json();
            recItems = (data?.items || []).filter(m => m && m.slug !== movie.slug).slice(0, 12);
        }

        if (recItems && recItems.length > 0) {
            recGrid.innerHTML = recItems.map(item => {
                const title = (item.name || item.title || '').replace(/"/g, '&quot;');
                const origin = (item.origin_name || '').replace(/"/g, '&quot;');
                const rawImg = item.poster_url || item.thumb_url || '';
                const directUrl = _aphimRawOriginUrl(rawImg);
                const imgUrl = _aphimDetailThumbUrl(rawImg, 360, 82) || '/images/comment-mascot.webp';
                const detailUrl = `/phim/${item.slug}`;
                const epText = item.episode_current || 'Full';

                const langStr = (item.lang || '').toLowerCase();
                const isSub = langStr.includes('vietsub') || langStr.includes('phụ đề') || true;
                const isDub = langStr.includes('thuyết minh') || langStr.includes('lồng tiếng');
                const quality = (item.quality || 'FHD').toUpperCase();

                return `
                    <a href="${detailUrl}" class="group flex flex-col rounded-2xl overflow-hidden bg-[#181b26] border border-white/5 hover:border-white/20 transition-all duration-300 hover:-translate-y-1 shadow-xl text-left">
                        <div class="relative w-full aspect-[2/3] overflow-hidden bg-black/40 rounded-xl">
                            <div class="absolute top-2 left-2 flex items-center gap-1 z-10 flex-wrap max-w-[85%]">
                                ${isSub ? `<span class="bg-[#86efac] text-black font-extrabold text-[10px] px-1.5 py-0.5 rounded-md shadow-md leading-none">P.Đề</span>` : ''}
                                ${isDub ? `<span class="bg-[#86efac] text-black font-extrabold text-[10px] px-1.5 py-0.5 rounded-md shadow-md leading-none">T.Minh</span>` : ''}
                                <span class="bg-[#fcd576] text-black font-extrabold text-[10px] px-1.5 py-0.5 rounded-md shadow-md leading-none">${quality}</span>
                            </div>

                            <img src="${imgUrl}" data-fallback="${directUrl}" onerror="if(!this.dataset.tried && this.dataset.fallback){this.dataset.tried='1';this.src=this.dataset.fallback;}else{this.onerror=null;this.src='/images/comment-mascot.webp';}" alt="${title}" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" loading="lazy" decoding="async" />

                            <span class="absolute bottom-2 right-2 bg-black/60 backdrop-blur-md text-gray-300 font-bold text-[10px] px-1.5 py-0.5 rounded border border-white/10 shadow-md leading-none">${epText}</span>
                        </div>
                        <div class="p-3 flex flex-col gap-1 text-left">
                            <h4 class="text-white font-bold text-xs sm:text-sm line-clamp-1 group-hover:text-[#fcd576] transition-colors text-left leading-snug" title="${title}">${title}</h4>
                            ${origin ? `<p class="text-gray-400 text-[11px] line-clamp-1 font-normal text-left" title="${origin}">${origin}</p>` : ''}
                        </div>
                    </a>
                `;
            }).join('');
        }
    } catch (e) {
        console.warn('[MovieTab] Error populating recommendations:', e);
    }
}

// POPULATE MOVIE TABS CONTENT (Initials cast instant; defer /api/actor-avatar & hidden tabs until viewport/click/idle)
async function populateMovieTabContents(movie) {
    if (!movie) return;

    // 1. Render initial-letter cast placeholders synchronously (0 network calls, 0 layout shift)
    const rawActors = (movie.actor || []).filter(a => a && a.trim() !== '' && a !== 'Đang cập nhật').slice(0, 12);
    if (rawActors.length > 0) {
        const placeholderCast = rawActors.map(actorName => {
            const cleanedName = typeof cleanActorTitle === 'function' ? cleanActorTitle(actorName) : String(actorName).trim();
            const fallbackUrl = _aphimInitialsSvgDataUrl(cleanedName || actorName);
            return { name: actorName, character: 'Diễn viên', photoUrl: fallbackUrl, fallbackUrl };
        });
        renderCastMarkup(placeholderCast);
    }

    // 2. Defer actor avatar API lookups until #movie-cast-side-section is near viewport, Cast tab clicked, or post-load idle
    let castHydrated = false;
    const triggerCastHydration = () => {
        if (castHydrated) return;
        castHydrated = true;
        fetchCastDataForMovie(movie).then(castData => {
            if (castData && castData.length > 0) renderCastMarkup(castData);
        }).catch(() => {});
    };

    const sideCastSection = document.getElementById('movie-cast-side-section');
    if (sideCastSection && 'IntersectionObserver' in window) {
        const io = new IntersectionObserver((entries) => {
            if (entries.some(e => e.isIntersecting)) {
                io.disconnect();
                triggerCastHydration();
            }
        }, { rootMargin: '250px 0px' });
        io.observe(sideCastSection);
    }

    const scheduleIdleCast = () => {
        if ('requestIdleCallback' in window) requestIdleCallback(triggerCastHydration, { timeout: 800 });
        else setTimeout(triggerCastHydration, 600);
    };
    if (document.readyState === 'complete') scheduleIdleCast();
    else window.addEventListener('load', scheduleIdleCast, { once: true });

    // 3. Lazy-populate hidden tabs (Gallery & Recommend) strictly when activated
    if (window._aphimTabChangeMovieSlug !== movie.slug) {
        window._aphimTabChangeMovieSlug = movie.slug;
        document.addEventListener('aphim:tabchange', (ev) => {
            const tab = ev && ev.detail ? ev.detail.tab : '';
            if (tab === 'cast') triggerCastHydration();
            else if (tab === 'gallery') populateGalleryTab(movie);
            else if (tab === 'recommend') populateRecommendTab(movie);
        });
    }
}
window.populateMovieTabContents = populateMovieTabContents;

// 🎭 Interactive Emoji Reaction Voting (Match Hình 1)
window.castReaction = function (reactionType) {
    const reactionNames = {
        te: '😭 Bạn đã đánh giá Tệ',
        tam: '🙁 Bạn đã đánh giá Tạm',
        hay: '😊 Cảm ơn bạn đã đánh giá Hay!',
        thich: '😘 Cảm ơn bạn đã đánh giá Thích!',
        tuyet: '😍 Cảm ơn bạn đã đánh giá Tuyệt vời!'
    };
    const msg = reactionNames[reactionType] || 'Cảm ơn bạn đã đánh giá!';
    _aphimDetailNotify(msg, 'success');
};




