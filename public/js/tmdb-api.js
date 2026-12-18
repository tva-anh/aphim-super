// TMDB API Integration for Actor Images
// Proxied securely through backend /api/tmdb to hide API key

const TMDB_PROXY_BASE = '/api/tmdb';
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p/w300';

// Wrapper to fetch TMDB data directly & cleanly
async function fetchWithProxy(targetUrl) {
    try {
        const response = await fetch(targetUrl);
        if (response && response.ok) return response;
    } catch (err) {}
    return { ok: false };
}

// Load actor images from TMDB based on movie data (deduped in-flight, max 2 fallback queries)
window.__tmdbActorPromises = window.__tmdbActorPromises || new Map();

async function loadActorImagesFromTMDB(movie) {
    if (!movie) return false;
    const slugKey = String(movie.slug || movie.name || '');

    // Check cache first
    const cacheKey = `tmdb_actors_${movie.slug}`;
    try {
        const cached = sessionStorage.getItem(cacheKey);
        if (cached) {
            const cachedData = JSON.parse(cached);
            updateActorAvatars(movie.actor, cachedData);
            return true;
        }
    } catch (_) {}

    if (slugKey && window.__tmdbActorPromises.has(slugKey)) {
        return window.__tmdbActorPromises.get(slugKey);
    }

    const work = (async () => {
        try {
            // Try exact TMDB ID matching first if provided by Ophim API
            if (movie.tmdb && movie.tmdb.id && String(movie.tmdb.id).trim() !== '') {
                try {
                    const tmdbType = movie.tmdb.type === 'tv' ? 'tv' : 'movie';
                    const creditsUrl = `${TMDB_PROXY_BASE}/${tmdbType}/${movie.tmdb.id}/credits`;
                    const creditsResponse = await fetchWithProxy(creditsUrl);

                    if (creditsResponse.ok) {
                        const creditsData = await creditsResponse.json();
                        if (creditsData.cast && creditsData.cast.length > 0) {
                            try { sessionStorage.setItem(cacheKey, JSON.stringify(creditsData.cast)); } catch (_) {}
                            updateActorAvatars(movie.actor, creditsData.cast);
                            return true;
                        }
                    }
                } catch (err) {}
            }

            // Cap fallback search strategies to max 2 deduplicated queries
            const isVNForActor = typeof isVietnameseMovie === 'function' ? isVietnameseMovie(movie) : false;
            const rawStrategies = isVNForActor ? [
                { query: movie.name, year: movie.year },
                { query: removeVietnameseAccents(movie.name), year: null }
            ] : [
                { query: movie.origin_name || movie.name, year: movie.year },
                { query: movie.name, year: null }
            ];
            const seenQueries = new Set();
            const searchStrategies = [];
            for (const st of rawStrategies) {
                const q = String(st.query || '').trim();
                if (!q) continue;
                const dedupKey = q.toLowerCase() + '|' + (st.year || '');
                if (seenQueries.has(dedupKey)) continue;
                seenQueries.add(dedupKey);
                searchStrategies.push({ query: q, year: st.year });
                if (searchStrategies.length >= 2) break;
            }

            const isSeriesHint = Boolean(
                (movie.tmdb && movie.tmdb.type === 'tv') ||
                movie.type === 'series' ||
                movie.type === 'hoathinh' ||
                (movie.episode_total && parseInt(movie.episode_total, 10) > 1)
            );
            const searchTypes = isSeriesHint ? ['tv', 'movie'] : ['movie', 'tv'];

            for (const strategy of searchStrategies) {
                const searchQuery = encodeURIComponent(strategy.query);
                for (const sType of searchTypes) {
                    const yearParam = strategy.year ? (sType === 'tv' ? `&first_air_date_year=${strategy.year}` : `&year=${strategy.year}`) : '';
                    const searchUrl = `${TMDB_PROXY_BASE}/search/${sType}?query=${searchQuery}${yearParam}`;

                    try {
                        const searchResponse = await fetchWithProxy(searchUrl);
                        if (!searchResponse || !searchResponse.ok) continue;

                        const searchData = await searchResponse.json();
                        if (searchData.results && searchData.results.length > 0) {
                            const tmdbMovie = searchData.results[0];
                            const creditsUrl = `${TMDB_PROXY_BASE}/${sType}/${tmdbMovie.id}/credits`;
                            const creditsResponse = await fetchWithProxy(creditsUrl);
                            if (!creditsResponse || !creditsResponse.ok) continue;
                            const creditsData = await creditsResponse.json();

                            if (creditsData.cast && creditsData.cast.length > 0) {
                                try { sessionStorage.setItem(cacheKey, JSON.stringify(creditsData.cast)); } catch (_) {}
                                await updateActorAvatars(movie.actor, creditsData.cast);
                                return true;
                            }
                        }
                    } catch (err) {
                        continue;
                    }
                }
            }

            // Fallback: tra cứu ảnh từng diễn viên qua /api/actor-avatar nếu TMDB không khớp tiêu đề phim
            if (movie.actor && movie.actor.length > 0) {
                await updateActorAvatars(movie.actor, []);
                return true;
            }

            return false;
        } catch (error) {
            return false;
        } finally {
            if (slugKey) window.__tmdbActorPromises.delete(slugKey);
        }
    })();

    if (slugKey) window.__tmdbActorPromises.set(slugKey, work);
    return work;
}

// Try searching for actors directly by name
async function trySearchActorsDirectly(movie) {
    if (!movie.actor || movie.actor.length === 0) {
        console.log('⚠️ No actors to search for');
        return false;
    }

    console.log('🔍 Searching for actors directly...');
    const actorElements = document.querySelectorAll('[data-actor-name]');
    let foundCount = 0;

    // Search for each actor individually
    for (let i = 0; i < Math.min(movie.actor.length, 10); i++) {
        const actorName = movie.actor[i];
        const actorElement = actorElements[i];

        if (!actorElement) continue;

        try {
            const searchQuery = encodeURIComponent(actorName);
            const searchUrl = `${TMDB_PROXY_BASE}/search/person?query=${searchQuery}`;

            const response = await fetchWithProxy(searchUrl);
            const data = await response.json();

            if (data.results && data.results.length > 0) {
                const cleanA = cleanActorTitle(actorName);
                const aNorm = removeVietnameseAccents(cleanA);
                const actor = data.results.find(p => {
                    if (!p || !p.profile_path) return false;
                    const pNorm = removeVietnameseAccents(p.name || '');
                    const pOrig = removeVietnameseAccents(p.original_name || '');
                    if (pNorm && pNorm === aNorm) return true;
                    if (pOrig && pOrig === aNorm) return true;
                    if (pNorm && pNorm.length >= 4 && aNorm.length >= 4 && (pNorm.includes(aNorm) || aNorm.includes(pNorm))) return true;
                    return false;
                });

                if (actor && actor.profile_path) {
                    const imageUrl = TMDB_IMAGE_BASE + actor.profile_path;

                    const avatarContainer = actorElement.querySelector('.actor-avatar-container');
                    if (avatarContainer) {
                        const img = document.createElement('img');
                        img.src = imageUrl;
                        img.alt = actorName;
                        img.className = 'w-full h-full object-cover';

                        img.onload = () => {
                            avatarContainer.innerHTML = '';
                            avatarContainer.appendChild(img);

                            const gradientClasses = [
                                'bg-gradient-to-br', 'from-red-500', 'to-red-700',
                                'from-blue-500', 'to-blue-700', 'from-green-500', 'to-green-700',
                                'from-yellow-500', 'to-yellow-700', 'from-purple-500', 'to-purple-700',
                                'from-pink-500', 'to-pink-700', 'from-indigo-500', 'to-indigo-700',
                                'from-teal-500', 'to-teal-700'
                            ];
                            avatarContainer.classList.remove(...gradientClasses);
                        };

                        img.onerror = () => {};

                        foundCount++;
                    }
                }
            }

            // Add small delay to avoid rate limiting
            await new Promise(resolve => setTimeout(resolve, 150));

        } catch (error) {}
    }

    return foundCount > 0;
}

// Global Client-Side Actor Avatar Cache + Concurrency-Limited Fetcher (max 2 concurrent)
window.__actorAvatarClientCache = window.__actorAvatarClientCache || new Map();
window.__actorAvatarInflight = window.__actorAvatarInflight || new Map();
const _actorAvatarQueue = [];
let _actorAvatarActive = 0;
const ACTOR_AVATAR_MAX_CONCURRENT = 4;

function _enqueueActorAvatarTask(fn) {
    return new Promise((resolve) => {
        const run = async () => {
            _actorAvatarActive++;
            try {
                resolve(await fn());
            } catch (_) {
                resolve(null);
            } finally {
                _actorAvatarActive--;
                const next = _actorAvatarQueue.shift();
                if (next) next();
            }
        };
        if (_actorAvatarActive < ACTOR_AVATAR_MAX_CONCURRENT) {
            run();
        } else {
            _actorAvatarQueue.push(run);
        }
    });
}

function cleanActorTitle(name) {
    if (!name) return '';
    return name.replace(/^(NSƯT|NSND|Nghệ sĩ|Đạo diễn|MC|Diễn viên)\s+/i, '').trim();
}

async function getActorAvatarClient(actorName) {
    if (!actorName || actorName === 'Đang cập nhật') return null;
    const cleanName = cleanActorTitle(actorName);
    if (!cleanName) return null;
    const key = cleanName.toLowerCase();

    // 1. Check in-memory map
    if (window.__actorAvatarClientCache.has(key)) {
        return window.__actorAvatarClientCache.get(key);
    }

    // 2. Check sessionStorage (version 2 to avoid poisoned cache)
    try {
        const stored = sessionStorage.getItem(`actor_avatar_v2_${key}`);
        if (stored !== null) {
            window.__actorAvatarClientCache.set(key, stored || null);
            return stored || null;
        }
    } catch (e) {}

    // 3. Dedupe concurrent requests + throttle concurrency (avoid 7 simultaneous calls)
    if (window.__actorAvatarInflight.has(key)) {
        return window.__actorAvatarInflight.get(key);
    }

    const req = _enqueueActorAvatarTask(async () => {
        try {
            const res = await fetch(`/api/actor-avatar?name=${encodeURIComponent(cleanName)}`);
            if (res.ok) {
                const data = await res.json();
                const url = (data && data.success && data.url) ? data.url : '';
                window.__actorAvatarClientCache.set(key, url || null);
                try {
                    sessionStorage.setItem(`actor_avatar_v2_${key}`, url);
                } catch (e) {}
                return url || null;
            }
        } catch (e) {}
        return null;
    }).finally(() => {
        window.__actorAvatarInflight.delete(key);
    });

    window.__actorAvatarInflight.set(key, req);
    return req;
}

// Attach to window so movie-detail.js can also access
window.getActorAvatarClient = getActorAvatarClient;

// Update actor avatars with TMDB images (Zero duplicate photo guarantee, throttled fallback)
async function updateActorAvatars(localActors, tmdbCast) {
    if (!localActors || localActors.length === 0) {
        return;
    }
    const safeCast = Array.isArray(tmdbCast) ? tmdbCast : [];
    const actorElements = document.querySelectorAll('[data-actor-name], .actor-card');
    if (!actorElements || actorElements.length === 0) {
        return;
    }

    const assignedTmdbIds = new Set();
    const assignedAvatarUrls = new Set();
    const fallbackTasks = [];
    const gradientClasses = [
        'ap-cast-placeholder',
        'bg-gradient-to-br', 'from-red-500', 'to-red-700',
        'from-blue-500', 'to-blue-700', 'from-green-500', 'to-green-700',
        'from-yellow-500', 'to-yellow-700', 'from-purple-500', 'to-purple-700',
        'from-pink-500', 'to-pink-700', 'from-indigo-500', 'to-indigo-700',
        'from-teal-500', 'to-teal-700'
    ];

    const mountAvatarImg = (avatarContainer, imgSrc, actorName) => {
        if (!avatarContainer || !imgSrc) return;
        const img = document.createElement('img');
        img.alt = actorName;
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        img.className = 'w-full h-full object-cover';
        let mounted = false;
        const commitMount = () => {
            if (mounted) return;
            mounted = true;
            avatarContainer.innerHTML = '';
            avatarContainer.appendChild(img);
            avatarContainer.classList.remove(...gradientClasses);
        };
        img.onload = commitMount;
        img.onerror = () => {};
        // Quan trọng: KHÔNG đặt img.loading='lazy' trên thẻ <img> chưa gắn vào DOM (trình duyệt sẽ khóa vĩnh viễn không tải & không bắn onload)
        img.src = imgSrc;
        if (img.complete && img.naturalWidth > 0) {
            commitMount();
        }
    };

    Array.from(actorElements).slice(0, 12).forEach((element) => {
        const actorName = element.getAttribute('data-actor-name');
        if (!actorName || actorName.trim().length < 2) return;
        const avatarContainer = element.querySelector('.actor-avatar-container');
        if (!avatarContainer) return;

        const cleanedLocal = cleanActorTitle(actorName);
        const normalizedLocal = removeVietnameseAccents(cleanedLocal).toLowerCase().trim();

        let tmdbActor = null;
        if (safeCast.length > 0 && normalizedLocal && normalizedLocal.length >= 2) {
            tmdbActor = safeCast.find(cast => {
                if (!cast || !cast.name || (cast.id && assignedTmdbIds.has(cast.id))) return false;
                const normalizedTmdb = removeVietnameseAccents(cast.name).toLowerCase().trim();
                const normalizedOrig = removeVietnameseAccents(cast.original_name || '').toLowerCase().trim();

                if (normalizedTmdb && normalizedTmdb === normalizedLocal) return true;
                if (normalizedOrig && normalizedOrig === normalizedLocal) return true;

                if (normalizedTmdb && normalizedTmdb.length >= 4 && normalizedLocal.length >= 4) {
                    if (normalizedTmdb.includes(normalizedLocal) || normalizedLocal.includes(normalizedTmdb)) return true;
                }
                if (normalizedOrig && normalizedOrig.length >= 4 && normalizedLocal.length >= 4) {
                    if (normalizedOrig.includes(normalizedLocal) || normalizedLocal.includes(normalizedOrig)) return true;
                }
                return false;
            });
        }

        if (tmdbActor && tmdbActor.id) {
            assignedTmdbIds.add(tmdbActor.id);
        }

        let imageUrl = tmdbActor && tmdbActor.profile_path ? (TMDB_IMAGE_BASE + tmdbActor.profile_path) : '';
        if (imageUrl && assignedAvatarUrls.has(imageUrl)) {
            imageUrl = '';
        }
        if (imageUrl) {
            assignedAvatarUrls.add(imageUrl);
            mountAvatarImg(avatarContainer, imageUrl, actorName);
        } else if (fallbackTasks.length < 12) {
            fallbackTasks.push(async () => {
                const avatarUrl = await getActorAvatarClient(actorName);
                if (avatarUrl && !assignedAvatarUrls.has(avatarUrl)) {
                    assignedAvatarUrls.add(avatarUrl);
                    mountAvatarImg(avatarContainer, avatarUrl, actorName);
                }
            });
        }
    });

    if (fallbackTasks.length > 0) {
        await Promise.all(fallbackTasks.map(fn => fn()));
    }
}

// Helper function to remove Vietnamese accents for better name matching
function removeVietnameseAccents(str) {
    if (!str) return '';
    return str
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D');
}

// 🛡️ Helper to reliably detect if a movie is Vietnamese
function isVietnameseMovie(movie) {
    if (!movie) return false;
    const countries = Array.isArray(movie.country)
        ? movie.country.map(c => (typeof c === 'object' ? (c.name || c.slug || '') : String(c)).toLowerCase())
        : [String(movie.country || '').toLowerCase()];

    const isVNCountry = countries.some(c =>
        c.includes('việt nam') || c.includes('viet nam') || c === 'vn' || c === 'viet-nam'
    );
    if (isVNCountry) return true;

    // Ký tự tiếng Việt có dấu
    const vnCharRegex = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;
    const hasVnChar = vnCharRegex.test(movie.name || '');
    if (hasVnChar) {
        const isOtherCountry = countries.some(c =>
            c.includes('trung quốc') || c.includes('hàn quốc') || c.includes('nhật bản') ||
            c.includes('mỹ') || c.includes('thái lan') || c.includes('anh') || c.includes('pháp') ||
            c.includes('âu mỹ') || c.includes('hong kong') || c.includes('đài loan') ||
            c.includes('tây ban nha') || c.includes('thổ nhĩ kỳ') || c.includes('ấn độ')
        );
        if (!isOtherCountry) return true;
    }
    return false;
}

function cleanAlphaClient(str) {
    return removeVietnameseAccents(str || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isCountryCompatibleClient(cand, movie, isVN) {
    if (!cand || !movie) return true;
    const candLang = String(cand.original_language || '').toLowerCase();
    const candCountries = Array.isArray(cand.origin_country)
        ? cand.origin_country.map(c => String(c).toUpperCase())
        : (Array.isArray(cand.production_countries) ? cand.production_countries.map(c => String(c.iso_3166_1 || '').toUpperCase()) : []);

    if (isVN) {
        return candLang === 'vi' || candCountries.includes('VN');
    }

    const mCountries = (Array.isArray(movie.country) ? movie.country : [movie.country || ''])
        .map(c => removeVietnameseAccents(typeof c === 'object' ? (c.name || c.slug || '') : String(c)).toLowerCase())
        .filter(Boolean);
    if (mCountries.length === 0 || (!candLang && candCountries.length === 0)) return true;

    const isKR = mCountries.some(c => c.includes('han quoc') || c === 'kr');
    const isCN = mCountries.some(c => c.includes('trung quoc') || c.includes('hong kong') || c.includes('dai loan') || c === 'cn' || c === 'hk' || c === 'tw');
    const isJP = mCountries.some(c => c.includes('nhat ban') || c === 'jp');
    const isTH = mCountries.some(c => c.includes('thai lan') || c === 'th');

    if (isKR && !isCN && !isJP) {
        if (candLang && candLang !== 'ko') return false;
        if (candCountries.length > 0 && !candCountries.includes('KR')) return false;
    } else if (isCN && !isKR && !isJP) {
        if (candLang && !['zh', 'cn', 'yue', 'bo'].includes(candLang)) return false;
        if (candCountries.length > 0 && !candCountries.some(code => ['CN', 'HK', 'TW', 'SG'].includes(code))) return false;
    } else if (isJP && !isKR && !isCN) {
        if (candLang && candLang !== 'ja') return false;
        if (candCountries.length > 0 && !candCountries.includes('JP')) return false;
    } else if (isTH) {
        if (candLang && candLang !== 'th') return false;
        if (candCountries.length > 0 && !candCountries.includes('TH')) return false;
    }
    return true;
}

// 🛡️ Strict validation guard for TMDB search results to prevent mismatching (e.g. Korean Family Matters matching US Mathis Family Matters)
function isValidTMDBResult(cand, movie, isVN, isDirectId = false) {
    if (!cand) return false;
    if (!cand.backdrop_path && !cand.poster_path) return false;

    if (!isCountryCompatibleClient(cand, movie, isVN)) {
        return false;
    }

    if (movie.year) {
        const dateStr = cand.release_date || cand.first_air_date || '';
        if (dateStr && dateStr.length >= 4) {
            const candYear = parseInt(dateStr.substring(0, 4), 10);
            const mYear = parseInt(movie.year, 10);
            if (!isNaN(candYear) && !isNaN(mYear)) {
                const maxDiff = isDirectId ? 3 : 2;
                if (Math.abs(candYear - mYear) > maxDiff) return false;
            }
        }
    }

    if (isDirectId) {
        return true;
    }

    const cTitleClean = cleanAlphaClient(cand.title || cand.name || '');
    const cOrigClean = cleanAlphaClient(cand.original_title || cand.original_name || '');
    const mNameClean = cleanAlphaClient(movie.name || '');
    const mOrigClean = cleanAlphaClient(movie.origin_name || '');

    const isExactOrSeasonSuffix = (candStr, targetStr) => {
        if (!candStr || !targetStr) return false;
        if (candStr === targetStr) return true;
        if (targetStr.length >= 8 && candStr.startsWith(targetStr)) {
            const suffix = candStr.slice(targetStr.length);
            if (/^(season\d*|part\d*|phan\d*|ss\d*|\d+)$/.test(suffix)) return true;
        }
        if (candStr.length >= 8 && targetStr.startsWith(candStr)) {
            const suffix = targetStr.slice(candStr.length);
            if (/^(season\d*|part\d*|phan\d*|ss\d*|\d+)$/.test(suffix)) return true;
        }
        return false;
    };

    return (
        isExactOrSeasonSuffix(cTitleClean, mNameClean) ||
        isExactOrSeasonSuffix(cOrigClean, mNameClean) ||
        isExactOrSeasonSuffix(cTitleClean, mOrigClean) ||
        isExactOrSeasonSuffix(cOrigClean, mOrigClean)
    );
}

// --- HERO BANNER IMAGE FETCHING ---
window.__tmdbHeroPromises = window.__tmdbHeroPromises || new Map();

function _normalizeHeroResultUrls(res) {
    if (!res) return null;
    const out = { ...res };
    if (out.backdrop && out.backdrop.includes('image.tmdb.org/t/p/')) {
        out.backdrop = out.backdrop.replace(/\/t\/p\/(original|w\d+)\//, '/t/p/original/');
        out.backdrop780 = out.backdrop.replace('/t/p/original/', '/t/p/w780/');
    }
    if (out.poster && out.poster.includes('image.tmdb.org/t/p/')) {
        out.poster = out.poster.replace(/\/t\/p\/(original|w\d+)\//, '/t/p/w500/');
    }
    return out;
}

async function getHeroImagesFromTMDB(movie) {
    if (!movie) return null;

    const cacheKey = `tmdb_hero_v7_${movie.slug}`;
    try {
        ['', '_v2', '_v3', '_v4', '_v5', '_v6'].forEach(ver => {
            sessionStorage.removeItem(`tmdb_hero${ver}_${movie.slug}`);
            localStorage.removeItem(`tmdb_hero${ver}_${movie.slug}`);
        });
    } catch (e) {}

    // Short-circuit immediately if movie already carries a crisp TMDB backdrop URL
    if (movie.backdrop_url && String(movie.backdrop_url).includes('image.tmdb.org/t/p/')) {
        const fastRes = _normalizeHeroResultUrls({
            backdrop: movie.backdrop_url,
            poster: (movie.poster_url && String(movie.poster_url).includes('image.tmdb.org/t/p/')) ? movie.poster_url : null
        });
        try { sessionStorage.setItem(cacheKey, JSON.stringify(fastRes)); } catch (_) {}
        return fastRes;
    }

    try {
        const cached = sessionStorage.getItem(cacheKey);
        if (cached) {
            return _normalizeHeroResultUrls(JSON.parse(cached));
        }
    } catch (_) {}

    const slugKey = String(movie.slug || movie.name || '');
    if (slugKey && window.__tmdbHeroPromises.has(slugKey)) {
        return window.__tmdbHeroPromises.get(slugKey);
    }

    const work = (async () => {
        const isVN = isVietnameseMovie(movie);

        try {
            let tmdbMovie = null;

            // 1. Exact ID match (nếu PhimAPI/Ophim cung cấp tmdb.id)
            if (movie.tmdb && movie.tmdb.id && String(movie.tmdb.id).trim() !== '') {
                try {
                    const tmdbType = movie.tmdb.type === 'tv' ? 'tv' : (movie.type === 'series' ? 'tv' : 'movie');
                    const detailUrl = `${TMDB_PROXY_BASE}/${tmdbType}/${movie.tmdb.id}?language=vi-VN`;
                    const response = await fetchWithProxy(detailUrl);
                    if (response.ok) {
                        const detailData = await response.json();
                        if (isValidTMDBResult(detailData, movie, isVN, true)) {
                            tmdbMovie = detailData;
                        }
                    }
                } catch (err) {}
            }

            // 2. Fallback to Search (max 2 deduplicated queries to avoid sequential latency waterfalls)
            if (!tmdbMovie) {
                const rawStrategies = isVN ? [
                    { query: movie.name, year: movie.year, lang: 'vi-VN' },
                    { query: removeVietnameseAccents(movie.name), year: null, lang: 'vi-VN' }
                ] : [
                    { query: movie.origin_name || movie.name, year: movie.year, lang: 'en-US' },
                    { query: movie.name, year: null, lang: 'vi-VN' }
                ];
                const seenQ = new Set();
                const searchStrategies = [];
                for (const st of rawStrategies) {
                    const q = String(st.query || '').trim();
                    if (!q) continue;
                    const dedupKey = q.toLowerCase() + '|' + (st.year || '');
                    if (seenQ.has(dedupKey)) continue;
                    seenQ.add(dedupKey);
                    searchStrategies.push({ query: q, year: st.year, lang: st.lang });
                    if (searchStrategies.length >= 2) break;
                }

                for (const strategy of searchStrategies) {
                    const query = encodeURIComponent(strategy.query);
                    const yearParam = strategy.year ? `&year=${strategy.year}` : '';
                    const langParam = strategy.lang || 'vi-VN';
                    const searchUrl = `${TMDB_PROXY_BASE}/search/multi?query=${query}${yearParam}&language=${langParam}`;

                    try {
                        const res = await fetchWithProxy(searchUrl);
                        if (res.ok) {
                            const data = await res.json();
                            if (data.results && data.results.length > 0) {
                                const matched = data.results.find(cand => isValidTMDBResult(cand, movie, isVN, false));
                                if (matched) {
                                    tmdbMovie = matched;
                                    break;
                                }
                            }
                        }
                    } catch (err) { continue; }
                }
            }

            if (tmdbMovie && (tmdbMovie.backdrop_path || tmdbMovie.poster_path)) {
                // Full original (2K/4K WebP via TMDB CDN) on Desktop, w780 Retina on Mobile, w500 for card posters
                const result = {
                    backdrop: tmdbMovie.backdrop_path ? `https://image.tmdb.org/t/p/original${tmdbMovie.backdrop_path}` : null,
                    backdrop780: tmdbMovie.backdrop_path ? `https://image.tmdb.org/t/p/w780${tmdbMovie.backdrop_path}` : null,
                    poster: tmdbMovie.poster_path ? `https://image.tmdb.org/t/p/w500${tmdbMovie.poster_path}` : null
                };
                try { sessionStorage.setItem(cacheKey, JSON.stringify(result)); } catch (_) {}
                return result;
            }
        } catch (e) {}

        // Cache null so we don't retry failed movies
        try { sessionStorage.setItem(cacheKey, JSON.stringify(null)); } catch (_) {}
        return null;
    })().finally(() => {
        if (slugKey) window.__tmdbHeroPromises.delete(slugKey);
    });

    if (slugKey) window.__tmdbHeroPromises.set(slugKey, work);
    return work;
}

// --- FETCH TRENDING MOVIES FROM TMDB ---
async function getTrendingFromTMDB() {
    // We fetch trending movies for the week
    const trendingUrl = `${TMDB_PROXY_BASE}/trending/movie/week?language=vi-VN`;
    try {
        const response = await fetchWithProxy(trendingUrl);
        if (response.ok) {
            const data = await response.json();
            return data.results || [];
        }
    } catch (e) {
        console.error('Error fetching TMDB Trending:', e);
    }
    return [];
}

// Export for use in other files
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { loadActorImagesFromTMDB, getHeroImagesFromTMDB, getTrendingFromTMDB };
} else {
    window.getHeroImagesFromTMDB = getHeroImagesFromTMDB;
    window.getTrendingFromTMDB = getTrendingFromTMDB;
}

