/**
 * lib/streamRanker.js
 * Shared CommonJS CDN ranking, VSMov direct HLS derivation, and Vietnamese title-slug helper.
 * Used across Web SSR (server.js), Smart TV backend (routes/tv.routes.js), and Bilingual/SofaFlix service.
 */

const VSMOV_EMBED_RE = /^https:\/\/(v\d+\.streamvsmov\.com)\/video\/([a-zA-Z0-9_-]+)/i;

/**
 * Convert Vietnamese (or general UTF-8) movie titles into ASCII kebab-case slugs.
 * Handles đ/Đ, strips combining diacritics and punctuation.
 * Example: "Tantara: Chậm Mà Mãnh Liệt" -> "tantara-cham-ma-manh-liet"
 * @param {string} str
 * @returns {string}
 */
function slugifyVietnamese(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/[đĐ]/g, 'd')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

/**
 * Extract sub-title parts split around ':', '-', em/en dashes, or parentheses
 * when the resulting part has at least 2 words.
 * @param {string} rawTitle
 * @returns {string[]}
 */
function extractSplitTitleSlugs(rawTitle) {
    if (!rawTitle || typeof rawTitle !== 'string') return [];
    const results = [];
    const pushIfMultiWord = (part) => {
        const s = slugifyVietnamese(part);
        if (!s) return;
        const wordCount = s.split('-').filter(Boolean).length;
        if (wordCount >= 2) {
            results.push(s);
        }
    };

    // First split around colons and parentheses so hyphenated titles inside remain intact
    const colonParenParts = rawTitle.split(/[:()[\]]+/);
    if (colonParenParts.length > 1) {
        for (const p of colonParenParts) {
            pushIfMultiWord(p);
        }
    }

    // Also split around dashes (:, -, –, —) when parts have >= 2 words
    const dashParts = rawTitle.split(/[:\-\u2013\u2014()[\]]+/);
    if (dashParts.length > 1) {
        for (const p of dashParts) {
            pushIfMultiWord(p);
        }
    }

    return results;
}

/**
 * Build a deduplicated array of candidate alternative slugs excluding the primary `slug`.
 * @param {object} params
 * @param {string} [params.slug]
 * @param {string} [params.name]
 * @param {string} [params.originName]
 * @param {string[]} [params.existingSlugs=[]]
 * @returns {string[]}
 */
function buildAltSlugs({ slug = '', name = '', originName = '', existingSlugs = [] } = {}) {
    const cleanSlug = String(slug || '').trim().toLowerCase();
    const seen = new Set();
    if (cleanSlug) seen.add(cleanSlug);

    const out = [];
    const addCandidate = (cand) => {
        const clean = String(cand || '').trim().toLowerCase();
        if (!clean || seen.has(clean)) return;
        seen.add(clean);
        out.push(clean);
    };

    if (name) {
        addCandidate(slugifyVietnamese(name));
    }
    if (originName) {
        addCandidate(slugifyVietnamese(originName));
    }
    if (name) {
        for (const partSlug of extractSplitTitleSlugs(name)) {
            addCandidate(partSlug);
        }
    }
    if (originName) {
        for (const partSlug of extractSplitTitleSlugs(originName)) {
            addCandidate(partSlug);
        }
    }
    if (Array.isArray(existingSlugs)) {
        for (const existing of existingSlugs) {
            if (!existing) continue;
            const raw = String(existing).trim().toLowerCase();
            // Preserve valid slug tokens directly; slugify only if non-slug text was passed
            if (/^[a-z0-9-]+$/.test(raw)) {
                addCandidate(raw);
            } else {
                addCandidate(slugifyVietnamese(raw));
            }
        }
    }

    return out;
}

/**
 * Derive direct native HLS master playlist URL from a VSMov embed URL.
 * Example:
 *   "https://v8.streamvsmov.com/video/a483bc57-92d4-423b-9d62-467114679666"
 *   -> "https://v8.streamvsmov.com/stream/a483bc57-92d4-423b-9d62-467114679666/master.m3u8"
 * @param {string} embedUrl
 * @returns {string}
 */
function deriveVsmovMasterM3u8(embedUrl) {
    const raw = String(embedUrl || '').trim();
    if (!raw) return '';
    const m = raw.match(VSMOV_EMBED_RE);
    if (!m) return '';
    return `https://${m[1].toLowerCase()}/stream/${m[2]}/master.m3u8`;
}

/**
 * Enrich a single episode object if it has a VSMov link_embed and missing/empty link_m3u8.
 * Preserves link_embed intact for Safari / fallback playback.
 * @param {object} ep
 * @returns {object}
 */
function enrichVsmovEpisodeItem(ep) {
    if (!ep || typeof ep !== 'object') return ep;
    if (ep.prefer_embed === true) return ep;
    const currentM3u8 = String(ep.link_m3u8 || '').trim();
    if (currentM3u8) return ep;
    const derived = deriveVsmovMasterM3u8(ep.link_embed || '');
    if (!derived) return ep;
    return {
        ...ep,
        link_m3u8: derived
    };
}

/**
 * Normalize an episodes array (server groups `[{ server_name, server_data }]` or flat episode items)
 * so any VSMov episode with missing/empty `link_m3u8` receives its derived `master.m3u8` URL
 * while keeping `link_embed` intact.
 * @param {Array} episodes
 * @returns {Array}
 */
function enrichVsmovEpisodes(episodes) {
    if (!Array.isArray(episodes)) return [];
    return episodes.map((item) => {
        if (!item || typeof item !== 'object') return item;
        if (item.prefer_embed === true) return item;
        if (Array.isArray(item.server_data)) {
            let changed = false;
            const nextData = item.server_data.map((ep) => {
                const enriched = enrichVsmovEpisodeItem(ep);
                if (enriched !== ep) changed = true;
                return enriched;
            });
            return changed ? { ...item, server_data: nextData } : { ...item, server_data: nextData };
        }
        return enrichVsmovEpisodeItem(item);
    });
}

/**
 * Unwrap internal proxy wrapper URLs (`/api/proxy/m3u8?url=...` or `/api/proxy/media?url=...`)
 * so CDN family detection inspects the real upstream target URL.
 * @param {string} rawUrl
 * @returns {string}
 */
function unwrapProxyUrl(rawUrl) {
    const str = String(rawUrl || '').trim();
    if (!str) return '';
    if (str.includes('/api/proxy/') && str.includes('url=')) {
        try {
            const qIdx = str.indexOf('?');
            if (qIdx !== -1) {
                const params = new URLSearchParams(str.slice(qIdx + 1));
                const target = params.get('url');
                if (target) return target.trim();
            }
        } catch (_) {
            const match = str.match(/[?&]url=([^&]+)/i);
            if (match && match[1]) {
                try {
                    return decodeURIComponent(match[1]).trim();
                } catch (__) {
                    return match[1].trim();
                }
            }
        }
    }
    return str;
}

/**
 * Classify a stream URL into its CDN family.
 * @param {string} url
 * @returns {'r2' | 'vsmov' | 'vicdn' | 'oncdn' | 'kkphim' | 'other'}
 */
function getStreamCdnFamily(url) {
    const raw = String(url || '').trim();
    if (!raw) return 'other';

    const rawLower = raw.toLowerCase();
    if (rawLower.includes('/api/stream/')) return 'r2';

    const target = unwrapProxyUrl(raw).toLowerCase();
    if (!target) return 'other';

    if (
        target.includes('/api/stream/') ||
        target.includes('.r2.dev') ||
        target.includes('.r2.cloudflarestorage.com')
    ) {
        return 'r2';
    }
    if (target.includes('streamvsmov.com') || target.includes('vsmov.com')) {
        return 'vsmov';
    }
    if (target.includes('vicdn.cc') || target.includes('vicdn-cc.pages.dev')) {
        return 'vicdn';
    }
    if (target.includes('oncdn.vip') || target.includes('tophim.vip')) {
        return 'oncdn';
    }
    if (
        target.includes('kkphimplayer') ||
        /(?:^|\/\/|\.)kvp\d+\./i.test(target) ||
        target.includes('phim1280.tv')
    ) {
        return 'kkphim';
    }
    return 'other';
}

function isBrokenManifestUrl(url) {
    const u = String(url || '').trim().toLowerCase();
    if (!u) return true;
    if (u === '/api/proxy/m3u8?url=' || u.endsWith('url=')) return true;
    return u.includes('chophim') || u.includes('stringdeptrai') || u.includes('/api/playback/manifest');
}

/**
 * Compute speed tier for a server object (0 = fastest, 5 = embed-only/empty):
 * - 0: Custom/R2 VIP (`/api/stream/`, `.r2.dev`, `is_custom`, `is_secure_proxy`)
 * - 1: VSMov HLS (`streamvsmov.com/stream/`) or ViCDN CF Edge (`vicdn.cc` / `vicdn-cc.pages.dev`)
 * - 2: Other non-KKPhim direct HLS
 * - 3: Direct KKPhim/KVP (`kkphimplayer` / `kvp\d+`)
 * - 4: Slow `oncdn.vip`
 * - 5: Embed-only or empty
 * @param {object} server
 * @returns {number}
 */
function getServerSpeedTier(server) {
    if (!server || typeof server !== 'object') return 5;
    // Link riêng được Admin đặt chế độ "Dự phòng sau API" -> luôn xếp sau các nguồn API cùng ngôn ngữ
    if (server.alias_priority === 'backup') return 6;
    const eps = Array.isArray(server.server_data) ? server.server_data : [];
    if (eps.length === 0) return 5;

    // Sample up to first 5 episodes to avoid false misses if ep 0 is a placeholder
    const sample = eps.slice(0, 5);
    let bestTier = 5;

    for (const ep of sample) {
        if (!ep || typeof ep !== 'object') continue;
        const m3u8 = String(ep.link_m3u8 || '').trim();
        const embed = String(ep.link_embed || '').trim();

        // Tier 0: Custom / R2 VIP streams
        if (
            ep.is_secure_proxy === true ||
            (m3u8 && getStreamCdnFamily(m3u8) === 'r2') ||
            (embed && getStreamCdnFamily(embed) === 'r2') ||
            (server.is_custom === true && (m3u8 || embed))
        ) {
            return 0;
        }

        if (server.prefer_embed === true || ep.prefer_embed === true) {
            if (embed && bestTier > 5) bestTier = 5;
            continue;
        }

        if (!m3u8 || isBrokenManifestUrl(m3u8)) {
            continue;
        }

        const unwrapped = unwrapProxyUrl(m3u8).toLowerCase();
        const family = getStreamCdnFamily(m3u8);
        let tier = 5;

        if (family === 'r2') {
            tier = 0;
        } else if (family === 'vsmov') {
            tier = (unwrapped.includes('streamvsmov.com/stream/') || unwrapped.includes('.m3u8')) ? 1 : 5;
        } else if (family === 'vicdn') {
            tier = 1;
        } else if (family === 'other') {
            tier = 2;
        } else if (family === 'kkphim') {
            tier = 3;
        } else if (family === 'oncdn') {
            tier = 4;
        }

        if (tier < bestTier) bestTier = tier;
        if (bestTier === 0) return 0;
    }

    return bestTier;
}

/**
 * Language priority rank:
 * 0 = Vietsub / Phụ Đề (primary default)
 * 1 = Neutral / Unlabeled
 * 2 = Song Ngữ / Bilingual
 * 3 = Thuyết Minh / Lồng Tiếng
 * @param {object} server
 * @returns {number}
 */
function getServerLanguageRank(server) {
    const label = String(server?.server_name || server?.original_server_name || '').toLowerCase();
    if (!label) return 1;

    // Song Ngữ luôn kiểm tra TRƯỚC Thuyết Minh để "Song Ngữ + Thuyết Minh (SofaFlix)" nằm đúng nhóm Song Ngữ
    const isBilingual =
        label.includes('song ngữ') ||
        label.includes('song ngu') ||
        label.includes('bilingual');
    if (isBilingual) return 2;

    const isDub =
        label.includes('thuyết minh') ||
        label.includes('thuyet minh') ||
        label.includes('lồng tiếng') ||
        label.includes('long tieng') ||
        /\b(tm|lt)\b/i.test(label);
    if (isDub) return 3;

    const isVietsub =
        label.includes('vietsub') ||
        label.includes('phụ đề') ||
        label.includes('phu de');
    if (isVietsub) return 0;

    return 1;
}

/**
 * Detect whether a Vietsub server provides burned-in hardsub directly from API
 * (KKPhim / OPhim / NguonC / R2 VIP / confirmed-hardsub VSMov) rather than external soft-sub VTT.
 * @param {object} srv
 * @returns {boolean}
 */
function isHardsubVietsubServer(srv) {
    if (!srv || typeof srv !== 'object') return false;
    if (srv.subtitle_status === 'hardsub' || srv.has_hardsub === true) return true;
    if (srv.subtitle_status === 'vtt' || srv.subtitle_status === 'unverified' || srv.has_hardsub === false) return false;

    const eps = Array.isArray(srv.server_data) ? srv.server_data : [];
    const sample = eps.slice(0, 5);
    for (const ep of sample) {
        if (!ep || typeof ep !== 'object') continue;
        if (ep.subtitle_status === 'vtt' || ep.subtitle_status === 'unverified' || ep.has_hardsub === false) {
            return false;
        }
        if (Array.isArray(ep.subtitles) && ep.subtitles.length > 0) {
            return false;
        }
        const primaryUrl = String(ep.link_m3u8 || ep.link_embed || '').trim();
        if (primaryUrl && getStreamCdnFamily(primaryUrl) === 'vsmov' && ep.has_hardsub !== true) {
            return false;
        }
    }
    return true;
}

/**
 * Compute priority bucket for a server so ready Hardsub API Vietsub ALWAYS takes #0,
 * with verified Soft-sub VTT (e.g. VSMov) right behind as backup #1 (and automatic primary if no hardsub exists):
 * 0 = Hardsub Vietsub HLS playable (R2 VIP, KKPhim, OPhim, NguonC, confirmed hardsub)
 * 1 = Verified Soft-sub VTT Vietsub HLS playable (e.g. VSMov with Vietnamese VTT track)
 * 2 = Vietsub embed / Neutral HLS playable
 * 3 = Song Ngữ playable (langRank === 2, tier <= 4)
 * 4 = Thuyết Minh / Lồng Tiếng playable (langRank === 3, tier <= 4)
 * 5 = Unverified VSMov (lacking confirmed Vietnamese sub) / Non-Vietsub embed-only / Empty
 * @param {object} srv
 * @param {number} tier
 * @param {number} langRank
 * @returns {number}
 */
function getServerPriorityGroup(srv, tier, langRank) {
    if (srv && srv.alias_priority === 'backup') {
        if (langRank === 2) return 3;
        if (langRank === 3) return 4;
        return 2;
    }
    const isPreferEmbed = Boolean(srv && srv.prefer_embed === true);
    const isUnverifiedSub = Boolean(
        srv &&
        !isPreferEmbed &&
        (srv.subtitle_status === 'unverified' || (langRank === 0 && srv.has_vietsub === false))
    );

    if (langRank === 0 && tier <= 4 && !isUnverifiedSub) {
        return isHardsubVietsubServer(srv) ? 0 : 1;
    }
    if ((langRank === 1 && tier <= 4 && !isUnverifiedSub) || (langRank === 0 && tier === 5 && !isUnverifiedSub)) return 2;
    if (langRank === 2 && (tier <= 4 || isPreferEmbed)) return 3;
    if (langRank === 3 && (tier <= 4 || isPreferEmbed)) return 4;
    return 5;
}

/**
 * Return a stably sorted shallow copy of server groups:
 * 1) Hardsub Vietsub HLS playable (R2 > ViCDN/hardsub > Other > KKPhim > OnCDN)
 * 2) Verified Soft-sub VTT Vietsub HLS playable (e.g. VSMov VTT backup)
 * 3) Neutral playable / Vietsub embed
 * 4) Song Ngữ playable (sorted by CDN speed tier)
 * 5) Thuyết Minh / Lồng Tiếng playable (sorted by CDN speed tier)
 * 6) Unverified VSMov / Embed-only / Empty
 * @param {Array} episodes
 * @returns {Array}
 */
function sortServersBySpeed(episodes) {
    if (!Array.isArray(episodes)) return [];
    return episodes
        .map((srv, idx) => {
            const tier = getServerSpeedTier(srv);
            const langRank = getServerLanguageRank(srv);
            const group = getServerPriorityGroup(srv, tier, langRank);
            return { srv, idx, tier, langRank, group };
        })
        .sort((a, b) => {
            if (a.group !== b.group) return a.group - b.group;
            if (a.tier !== b.tier) return a.tier - b.tier;
            if (a.langRank !== b.langRank) return a.langRank - b.langRank;
            return a.idx - b.idx;
        })
        .map((entry) => entry.srv);
}

module.exports = {
    slugifyVietnamese,
    buildAltSlugs,
    deriveVsmovMasterM3u8,
    enrichVsmovEpisodes,
    getStreamCdnFamily,
    getServerSpeedTier,
    getServerLanguageRank,
    isHardsubVietsubServer,
    sortServersBySpeed
};
