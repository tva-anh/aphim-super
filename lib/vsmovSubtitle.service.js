/**
 * lib/vsmovSubtitle.service.js
 * Shared VSMov Vietnamese VTT subtitle + signedMasterUrl extractor with bounded LRU cache & single-flight dedup.
 * Used by Web SSR + /api/movie-merged + /api/vsmov-subtitles (and compatible with Smart TV routes).
 */

const axios = require('axios');
const http = require('http');
const https = require('https');

const VSMOV_VIDEO_EMBED_RE = /^https:\/\/(v\d+\.streamvsmov\.com)\/video\/([a-zA-Z0-9_-]+)\/?$/i;

const VSMOV_META_CACHE_MAX = 4000;
const VSMOV_META_VTT_TTL_MS = 6 * 60 * 60 * 1000;   // 6h for static VTT URLs
const VSMOV_META_SIGNED_TTL_MS = 20 * 60 * 1000;    // 20m when enableSignedUrl=true (1h upstream expiry)
const VSMOV_META_HARDSUB_TTL_MS = 30 * 60 * 1000;   // 30m for confirmed hardsub (subtitles: [])
const VSMOV_META_ERR_TTL_MS = 60 * 1000;            // 60s for transient embed fetch errors

const vsmovEmbedMetaCache = new Map();
const vsmovEmbedMetaInFlight = new Map();

const vsmovHttpAgent = new http.Agent({ keepAlive: true, maxSockets: 32, maxFreeSockets: 8 });
const vsmovHttpsAgent = new https.Agent({ keepAlive: true, maxSockets: 32, maxFreeSockets: 8 });

const vsmovAxios = axios.create({
    httpAgent: vsmovHttpAgent,
    httpsAgent: vsmovHttpsAgent,
    headers: {
        'Accept': 'text/html,application/xhtml+xml,*/*',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
    }
});

function getLruEntry(cache, key) {
    const entry = cache.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.exp) {
        cache.delete(key);
        return undefined;
    }
    cache.delete(key);
    cache.set(key, entry);
    return entry.val;
}

function setLruEntry(cache, key, val, maxEntries, ttlMs) {
    if (cache.has(key)) cache.delete(key);
    cache.set(key, { val, exp: Date.now() + ttlMs });
    while (cache.size > maxEntries) {
        const oldestKey = cache.keys().next().value;
        if (oldestKey === undefined) break;
        cache.delete(oldestKey);
    }
}

function isHtmlDeadOrChallengePayload(html) {
    if (typeof html !== 'string' || html.length < 40) return true;
    const sample = html.slice(0, 1800).toLowerCase();
    return (
        sample.includes('just a moment') ||
        sample.includes('attention required') ||
        sample.includes('checking your browser') ||
        sample.includes('cf-browser-verification') ||
        sample.includes('error 502') ||
        sample.includes('error 503') ||
        sample.includes('404 not found')
    );
}

function isDubbedServerName(name) {
    const label = String(name || '').toLowerCase();
    if (!label) return false;
    return (
        label.includes('thuyết minh') ||
        label.includes('thuyet minh') ||
        label.includes('lồng tiếng') ||
        label.includes('long tieng') ||
        /\b(tm|lt)\b/i.test(label)
    );
}

function isBilingualServerName(name) {
    const label = String(name || '').toLowerCase();
    if (!label) return false;
    return (
        label.includes('song ngữ') ||
        label.includes('song ngu') ||
        label.includes('bilingual')
    );
}

function isVietnameseSubtitleTrack(track) {
    if (!track || typeof track !== 'object') return false;
    const code = String(track.code || track.language || track.lang || track.srclang || '').toLowerCase().trim();
    const name = String(track.name || track.label || '').toLowerCase().trim();
    const url = String(track.url || track.proxy_url || track.direct_url || '').toLowerCase().trim();
    if (code === 'vi' || code === 'vie' || code === 'vn' || code.startsWith('vi-') || code.startsWith('vi_')) return true;
    if (/\b(vie|vietsub|vietnamese|ti[eế]ng\s*vi[eệ]t)\b/i.test(name) || /^vie[\s_-]/i.test(name)) return true;
    if (/\/subtitle\/vie[_-]/i.test(url)) return true;
    return false;
}

function normalizeEpisodeKey(raw) {
    let s = String(raw || '').trim().toLowerCase();
    if (!s) return '';
    // Strip language suffix if present (e.g. tap-1-vietsub, tap-2-thuyet-minh)
    s = s.replace(/-(?:vietsub|thuyet-minh|long-tieng|song-ngu|ban-cam|raw)$/i, '');
    s = s.replace(/^tap-|^t[aậ]p\s*/i, '');
    if (s === 'full' || s === 'hd' || s === 'fhd') return 'full';
    if (/^0+\d+$/.test(s)) s = String(parseInt(s, 10));
    return s;
}

function findFocusEpisodeIndex(eps, focusEpSlug) {
    if (!Array.isArray(eps) || eps.length === 0 || !focusEpSlug) return -1;
    const target = normalizeEpisodeKey(focusEpSlug);
    if (!target) return -1;
    for (let i = 0; i < eps.length; i++) {
        const ep = eps[i];
        if (!ep) continue;
        if (normalizeEpisodeKey(ep.slug) === target || normalizeEpisodeKey(ep.name) === target) {
            return i;
        }
    }
    return -1;
}

function parseVsmovEmbedHtml(html, embedUrl) {
    const result = {
        ok: true,
        viSubtitles: [],
        allSubtitleCount: 0,
        enableSignedUrl: false,
        signedMasterUrl: '',
        hasHardsub: false
    };
    if (typeof html !== 'string' || !html) {
        return { ...result, ok: false };
    }

    let parsedOrigin = '';
    try {
        parsedOrigin = new URL(embedUrl).origin;
    } catch (_) {
        return { ...result, ok: false };
    }

    const subMatch = html.match(/\bsubtitles\s*:\s*(\[[\s\S]*?\])\s*,/);
    if (subMatch && subMatch[1]) {
        try {
            const rawSubs = JSON.parse(subMatch[1]);
            if (Array.isArray(rawSubs)) {
                result.allSubtitleCount = rawSubs.length;
                const seenUrls = new Set();
                for (const item of rawSubs) {
                    if (!isVietnameseSubtitleTrack(item)) continue;
                    const rawTrackUrl = String(item.url || '').trim();
                    if (!rawTrackUrl) continue;
                    const absUrl = /^https?:\/\//i.test(rawTrackUrl)
                        ? rawTrackUrl
                        : `${parsedOrigin}${rawTrackUrl.startsWith('/') ? rawTrackUrl : `/${rawTrackUrl}`}`;
                    if (seenUrls.has(absUrl)) continue;
                    seenUrls.add(absUrl);
                    const proxyUrl = `/api/proxy/vtt?url=${encodeURIComponent(absUrl)}`;
                    result.viSubtitles.push({
                        label: 'Tiếng Việt',
                        kind: 'subtitles',
                        language: 'vi',
                        lang: 'vi',
                        isDefault: true,
                        url: absUrl,
                        proxy_url: proxyUrl,
                        direct_url: proxyUrl
                    });
                }
            }
        } catch (_) {}
    }

    result.enableSignedUrl = /\benableSignedUrl\s*:\s*true\b/i.test(html);
    const signedMatch = html.match(/\bsignedMasterUrl\s*:\s*["'](https:\/\/[^"']+\.m3u8[^"']*)["']/i);
    if (signedMatch && signedMatch[1]) {
        result.signedMasterUrl = signedMatch[1].trim();
    }

    if (subMatch && result.allSubtitleCount === 0) {
        result.hasHardsub = true;
    }

    return result;
}

async function fetchVsmovEmbedMetadata(embedUrl, timeoutMs = 1300, { bypassErrorCache = false } = {}) {
    const clean = String(embedUrl || '').trim();
    if (!VSMOV_VIDEO_EMBED_RE.test(clean)) return null;

    const cached = getLruEntry(vsmovEmbedMetaCache, clean);
    if (cached !== undefined && !(bypassErrorCache && !cached.ok)) return cached;

    if (vsmovEmbedMetaInFlight.has(clean)) {
        return vsmovEmbedMetaInFlight.get(clean);
    }

    const task = (async () => {
        try {
            const res = await vsmovAxios.get(clean, {
                timeout: timeoutMs,
                responseType: 'text',
                validateStatus: (s) => s >= 200 && s < 400
            });
            const html = typeof res.data === 'string' ? res.data : '';
            if (!html || (isHtmlDeadOrChallengePayload(html) && !html.includes('playerOptions') && !html.includes('subtitles:'))) {
                const errVal = { ok: false, viSubtitles: [], allSubtitleCount: 0, enableSignedUrl: false, signedMasterUrl: '', hasHardsub: false };
                setLruEntry(vsmovEmbedMetaCache, clean, errVal, VSMOV_META_CACHE_MAX, VSMOV_META_ERR_TTL_MS);
                return errVal;
            }
            const parsed = parseVsmovEmbedHtml(html, clean);
            const ttl = !parsed.ok
                ? VSMOV_META_ERR_TTL_MS
                : (parsed.enableSignedUrl
                    ? VSMOV_META_SIGNED_TTL_MS
                    : (parsed.viSubtitles.length > 0 ? VSMOV_META_VTT_TTL_MS : VSMOV_META_HARDSUB_TTL_MS));
            setLruEntry(vsmovEmbedMetaCache, clean, parsed, VSMOV_META_CACHE_MAX, ttl);
            return parsed;
        } catch (_) {
            const errVal = { ok: false, viSubtitles: [], allSubtitleCount: 0, enableSignedUrl: false, signedMasterUrl: '', hasHardsub: false };
            setLruEntry(vsmovEmbedMetaCache, clean, errVal, VSMOV_META_CACHE_MAX, VSMOV_META_ERR_TTL_MS);
            return errVal;
        }
    })().finally(() => {
        if (vsmovEmbedMetaInFlight.get(clean) === task) {
            vsmovEmbedMetaInFlight.delete(clean);
        }
    });

    vsmovEmbedMetaInFlight.set(clean, task);
    return task;
}

async function runBoundedPool(items, concurrency, workerFn) {
    if (!Array.isArray(items) || items.length === 0) return [];
    const results = new Array(items.length);
    let cursor = 0;
    const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
        while (cursor < items.length) {
            const idx = cursor++;
            try {
                results[idx] = await workerFn(items[idx], idx);
            } catch (_) {
                results[idx] = null;
            }
        }
    });
    await Promise.all(workers);
    return results;
}

function raceWithTimeout(promise, budgetMs, onLateResolve) {
    let settled = false;
    return new Promise((resolve) => {
        const timer = setTimeout(() => {
            if (!settled) {
                settled = true;
                resolve({ timedOut: true, value: null });
            }
        }, Math.max(50, budgetMs));
        if (typeof timer.unref === 'function') timer.unref();

        promise.then(
            (val) => {
                clearTimeout(timer);
                if (!settled) {
                    settled = true;
                    resolve({ timedOut: false, value: val });
                } else if (typeof onLateResolve === 'function') {
                    try { onLateResolve(val); } catch (_) {}
                }
            },
            () => {
                clearTimeout(timer);
                if (!settled) {
                    settled = true;
                    resolve({ timedOut: false, value: null });
                }
            }
        );
    });
}

function isVsmovServerWithVideoEmbed(sv) {
    if (!sv || sv.prefer_embed === true || !Array.isArray(sv.server_data) || sv.server_data.length === 0) return false;
    return sv.server_data.some((ep) => ep && ep.prefer_embed !== true && VSMOV_VIDEO_EMBED_RE.test(String(ep.link_embed || '').trim()));
}

function applyVsmovMetaToEpisode(ep, meta, { isDub = false, isBilingual = false } = {}) {
    if (!ep || typeof ep !== 'object') return ep;
    let nextM3u8 = ep.link_m3u8 || '';
    let nextSubs = Array.isArray(ep.subtitles) ? ep.subtitles : [];

    if (meta && meta.ok) {
        if (meta.enableSignedUrl && meta.signedMasterUrl) {
            nextM3u8 = meta.signedMasterUrl;
        }
        // Không ghi đè phụ đề đơn ngữ VSMov vào máy chủ Song Ngữ (Song Ngữ dùng đa ngữ gota/extras + lazy episode_id)
        if (!isDub && !isBilingual && nextSubs.length === 0 && Array.isArray(meta.viSubtitles) && meta.viSubtitles.length > 0) {
            nextSubs = meta.viSubtitles.map((s) => ({ ...s }));
        }
    }

    const hasViVtt = nextSubs.some(isVietnameseSubtitleTrack);
    let hasHardsub = false;
    let hasVietsub = false;
    let subtitleStatus = 'unverified';

    if (isBilingual) {
        hasHardsub = false;
        hasVietsub = Boolean(hasViVtt || nextSubs.length > 0 || ep.episode_id);
        subtitleStatus = hasVietsub ? 'vtt' : 'unverified';
    } else if (isDub) {
        hasHardsub = false;
        hasVietsub = false;
        subtitleStatus = 'dubbed';
    } else if (hasViVtt) {
        hasHardsub = false;
        hasVietsub = true;
        subtitleStatus = 'vtt';
    } else if (meta && meta.ok && meta.hasHardsub) {
        hasHardsub = true;
        hasVietsub = true;
        subtitleStatus = 'hardsub';
    } else {
        hasHardsub = false;
        hasVietsub = false;
        subtitleStatus = 'unverified';
    }

    return {
        ...ep,
        link_m3u8: nextM3u8,
        subtitles: nextSubs,
        has_hardsub: hasHardsub,
        has_vietsub: hasVietsub,
        subtitle_status: subtitleStatus
    };
}

function annotateNonVsmovServer(sv) {
    if (!sv || typeof sv !== 'object' || !Array.isArray(sv.server_data)) return sv;
    const labelStr = `${sv.server_name || ''} ${sv.original_server_name || ''}`;
    const isBilingual = isBilingualServerName(labelStr);
    const isDub = !isBilingual && isDubbedServerName(labelStr);

    let anyViVtt = false;
    const nextData = sv.server_data.map((ep) => {
        if (!ep || typeof ep !== 'object') return ep;
        const subs = Array.isArray(ep.subtitles) ? ep.subtitles : [];
        const epHasViVtt = subs.some(isVietnameseSubtitleTrack);
        if (epHasViVtt) anyViVtt = true;

        if (isDub) {
            return {
                ...ep,
                subtitles: subs,
                has_hardsub: false,
                has_vietsub: false,
                subtitle_status: 'dubbed'
            };
        }
        if (epHasViVtt || (isBilingual && subs.length > 0)) {
            return {
                ...ep,
                subtitles: subs,
                has_hardsub: false,
                has_vietsub: true,
                subtitle_status: 'vtt'
            };
        }
        return {
            ...ep,
            subtitles: subs,
            has_hardsub: true,
            has_vietsub: true,
            subtitle_status: 'hardsub'
        };
    });

    if (isDub) {
        return {
            ...sv,
            has_hardsub: false,
            has_vietsub: false,
            subtitle_status: 'dubbed',
            server_data: nextData
        };
    }
    if (anyViVtt || (isBilingual && nextData.some((ep) => Array.isArray(ep.subtitles) && ep.subtitles.length > 0))) {
        return {
            ...sv,
            has_hardsub: false,
            has_vietsub: true,
            subtitle_status: 'vtt',
            server_data: nextData
        };
    }
    return {
        ...sv,
        has_hardsub: true,
        has_vietsub: true,
        subtitle_status: 'hardsub',
        server_data: nextData
    };
}

function finalizeVsmovServer(sv, metaByEmbed) {
    const labelStr = `${sv.server_name || ''} ${sv.original_server_name || ''}`;
    const isBilingual = isBilingualServerName(labelStr);
    const isDub = !isBilingual && isDubbedServerName(labelStr);
    let vttCount = 0;
    let hardsubCount = 0;
    let nonViOnlyCount = 0;

    const nextData = (sv.server_data || []).map((ep) => {
        const emb = String(ep?.link_embed || '').trim();
        const meta = (metaByEmbed && metaByEmbed.get(emb)) || getLruEntry(vsmovEmbedMetaCache, emb) || null;
        const updated = applyVsmovMetaToEpisode(ep, meta, { isDub, isBilingual });
        if (!isDub && !isBilingual && meta && meta.ok) {
            if (meta.viSubtitles.length > 0) vttCount++;
            else if (meta.hasHardsub) hardsubCount++;
            else if (meta.allSubtitleCount > 0) nonViOnlyCount++;
        }
        return updated;
    });

    let hasVietsub = false;
    let hasHardsub = false;
    let subtitleStatus = 'unverified';

    if (isBilingual) {
        const hasAnySubOrId = nextData.some((ep) => (Array.isArray(ep.subtitles) && ep.subtitles.length > 0) || Boolean(ep.episode_id));
        hasVietsub = hasAnySubOrId;
        hasHardsub = false;
        subtitleStatus = hasAnySubOrId ? 'vtt' : 'unverified';
    } else if (isDub) {
        hasVietsub = false;
        hasHardsub = false;
        subtitleStatus = 'dubbed';
    } else if (vttCount > 0 || nextData.some((ep) => Array.isArray(ep.subtitles) && ep.subtitles.some(isVietnameseSubtitleTrack))) {
        hasVietsub = true;
        hasHardsub = false;
        subtitleStatus = 'vtt';
    } else if (hardsubCount > 0 && nonViOnlyCount === 0) {
        hasVietsub = true;
        hasHardsub = true;
        subtitleStatus = 'hardsub';
    } else if (sv.subtitle_status === 'vtt' || sv.subtitle_status === 'hardsub') {
        hasVietsub = sv.has_vietsub !== false;
        hasHardsub = sv.has_hardsub === true;
        subtitleStatus = sv.subtitle_status;
    } else {
        hasVietsub = false;
        hasHardsub = false;
        subtitleStatus = 'unverified';
    }

    // If server was confirmed hardsub on sampled episodes, mark any remaining unsampled VSMov episodes hardsub too
    const finalData = (subtitleStatus === 'hardsub')
        ? nextData.map((ep) => (ep.subtitle_status === 'unverified'
            ? { ...ep, has_hardsub: true, has_vietsub: true, subtitle_status: 'hardsub' }
            : ep))
        : nextData;

    return {
        ...sv,
        has_vietsub: hasVietsub,
        has_hardsub: hasHardsub,
        subtitle_status: subtitleStatus,
        server_data: finalData
    };
}

/**
 * 0ms synchronous pass: overlays any LRU-cached VSMov VTT/signedMasterUrl metadata onto servers
 * and guarantees consistent `has_vietsub`/`has_hardsub`/`subtitle_status` flags on all servers.
 */
function overlayCachedVsmovMetadata(episodes) {
    if (!Array.isArray(episodes) || episodes.length === 0) return [];
    return episodes.map((sv) => {
        if (!sv || typeof sv !== 'object') return sv;
        if (isVsmovServerWithVideoEmbed(sv)) {
            return finalizeVsmovServer(sv, null);
        }
        return annotateNonVsmovServer(sv);
    });
}

/**
 * Returns true if any VSMov Vietsub server still needs synchronous hydration
 * (either never verified yet, or the focused episode is still unhydrated soft-sub).
 */
function needsVsmovHydration(episodes, focusEpSlug = '') {
    if (!Array.isArray(episodes) || episodes.length === 0) return false;
    for (const sv of episodes) {
        if (!isVsmovServerWithVideoEmbed(sv)) continue;
        const labelStr = `${sv.server_name || ''} ${sv.original_server_name || ''}`;
        const isBilingual = isBilingualServerName(labelStr);
        const isDub = !isBilingual && isDubbedServerName(labelStr);
        const eps = sv.server_data || [];

        if (isDub || isBilingual) {
            const ep0Emb = String(eps[0]?.link_embed || '').trim();
            if (VSMOV_VIDEO_EMBED_RE.test(ep0Emb) && getLruEntry(vsmovEmbedMetaCache, ep0Emb) === undefined) {
                return true;
            }
            continue;
        }

        if (!sv.subtitle_status || sv.subtitle_status === 'unverified') {
            const ep0Emb = String(eps[0]?.link_embed || '').trim();
            if (VSMOV_VIDEO_EMBED_RE.test(ep0Emb) && getLruEntry(vsmovEmbedMetaCache, ep0Emb) === undefined) {
                return true;
            }
        }

        if (focusEpSlug && sv.subtitle_status !== 'hardsub') {
            const fIdx = findFocusEpisodeIndex(eps, focusEpSlug);
            if (fIdx !== -1) {
                const ep = eps[fIdx];
                const emb = String(ep?.link_embed || '').trim();
                const hasSub = Array.isArray(ep?.subtitles) && ep.subtitles.some(isVietnameseSubtitleTrack);
                if (!hasSub && ep?.has_hardsub !== true && VSMOV_VIDEO_EMBED_RE.test(emb) && getLruEntry(vsmovEmbedMetaCache, emb) === undefined) {
                    return true;
                }
            }
        }
    }
    return false;
}

/**
 * Hydrate VSMov servers with Vietnamese VTT subtitles + signedMasterUrl (for v1.streamvsmov.com etc.),
 * prioritizing `focusEpSlug` first, syncing up to `maxSyncEpisodes` within `budgetMs`, and warming remaining episodes in background.
 * Non-VSMov servers receive consistent `has_vietsub`/`has_hardsub`/`subtitle_status` flags at 0ms.
 */
async function hydrateVsmovServers(episodes, { focusEpSlug = '', maxSyncEpisodes = 10, budgetMs = 950, onBackgroundDone = null } = {}) {
    if (!Array.isArray(episodes) || episodes.length === 0) return [];

    const out = episodes.slice();
    const vsmovEntries = [];

    for (let i = 0; i < out.length; i++) {
        const sv = out[i];
        if (!sv || typeof sv !== 'object') continue;
        if (isVsmovServerWithVideoEmbed(sv)) {
            const labelStr = `${sv.server_name || ''} ${sv.original_server_name || ''}`;
            const isBilingual = isBilingualServerName(labelStr);
            const isDub = !isBilingual && isDubbedServerName(labelStr);
            vsmovEntries.push({ idx: i, sv, isDub, isBilingual });
        } else {
            out[i] = annotateNonVsmovServer(sv);
        }
    }

    if (vsmovEntries.length === 0) return out;

    const syncJobs = [];
    const syncJobSet = new Set();
    const bgJobs = [];
    const bgJobSet = new Set();
    const metaByEmbed = new Map();

    const enqueueSync = (emb) => {
        if (!emb || !VSMOV_VIDEO_EMBED_RE.test(emb)) return;
        const cached = getLruEntry(vsmovEmbedMetaCache, emb);
        if (cached !== undefined) {
            metaByEmbed.set(emb, cached);
            return;
        }
        if (!syncJobSet.has(emb)) {
            syncJobSet.add(emb);
            syncJobs.push(emb);
        }
    };

    const enqueueBg = (emb) => {
        if (!emb || !VSMOV_VIDEO_EMBED_RE.test(emb)) return;
        if (metaByEmbed.has(emb) || syncJobSet.has(emb) || bgJobSet.has(emb)) return;
        const cached = getLruEntry(vsmovEmbedMetaCache, emb);
        if (cached !== undefined) {
            metaByEmbed.set(emb, cached);
            return;
        }
        bgJobSet.add(emb);
        bgJobs.push(emb);
    };

    // 1. Prioritize focusEpSlug (+ next episode) first, then episodes 0..maxSyncEpisodes-1
    for (const entry of vsmovEntries) {
        const eps = entry.sv.server_data || [];
        const focusIdx = findFocusEpisodeIndex(eps, focusEpSlug);

        if (entry.isDub || entry.isBilingual) {
            // Probe focus ep (or ep 0) to detect v1 enableSignedUrl without attaching VSMov VTT
            const probeIdx = focusIdx !== -1 ? focusIdx : 0;
            if (eps[probeIdx]) enqueueSync(String(eps[probeIdx].link_embed || '').trim());
            continue;
        }

        if (focusIdx !== -1) {
            enqueueSync(String(eps[focusIdx]?.link_embed || '').trim());
            if (focusIdx + 1 < eps.length) {
                enqueueSync(String(eps[focusIdx + 1]?.link_embed || '').trim());
            }
        }

        const limit = Math.min(Math.max(1, maxSyncEpisodes), eps.length);
        for (let eIdx = 0; eIdx < eps.length; eIdx++) {
            const emb = String(eps[eIdx]?.link_embed || '').trim();
            if (!VSMOV_VIDEO_EMBED_RE.test(emb)) continue;
            const cached = getLruEntry(vsmovEmbedMetaCache, emb);
            if (cached !== undefined) {
                metaByEmbed.set(emb, cached);
                continue;
            }
            if (eIdx < limit) {
                enqueueSync(emb);
            } else {
                enqueueBg(emb);
            }
        }
    }

    // 2. Fetch sync batch in parallel within strict budget (<= budgetMs)
    if (syncJobs.length > 0) {
        const syncPromise = runBoundedPool(syncJobs, 8, async (emb) => {
            const meta = await fetchVsmovEmbedMetadata(emb, Math.min(1250, Math.max(450, budgetMs)));
            if (meta) metaByEmbed.set(emb, meta);
            return { emb, meta };
        });
        const raced = await raceWithTimeout(syncPromise, budgetMs, (lateResults) => {
            if (Array.isArray(lateResults) && lateResults.some((r) => r && r.meta && r.meta.ok)) {
                if (typeof onBackgroundDone === 'function') onBackgroundDone();
            }
        });
        if (!raced.timedOut && Array.isArray(raced.value)) {
            for (const r of raced.value) {
                if (r && r.emb && r.meta) metaByEmbed.set(r.emb, r.meta);
            }
        }
    }

    // 3. If a dubbed/bilingual VSMov server uses signedMasterUrl (e.g. v1.streamvsmov.com), hydrate its other episodes in background too
    for (const entry of vsmovEntries) {
        if (!entry.isDub && !entry.isBilingual) continue;
        const eps = entry.sv.server_data || [];
        const focusIdx = findFocusEpisodeIndex(eps, focusEpSlug);
        const probeIdx = focusIdx !== -1 ? focusIdx : 0;
        const probeEmb = String(eps[probeIdx]?.link_embed || '').trim();
        const probeMeta = metaByEmbed.get(probeEmb) || getLruEntry(vsmovEmbedMetaCache, probeEmb);
        if (probeMeta && probeMeta.enableSignedUrl) {
            for (let eIdx = 0; eIdx < eps.length; eIdx++) {
                if (eIdx === probeIdx) continue;
                enqueueBg(String(eps[eIdx]?.link_embed || '').trim());
            }
        }
    }

    // 4. Non-blocking background warm for remaining episodes (ep 11+, etc.)
    if (bgJobs.length > 0) {
        runBoundedPool(bgJobs, 5, (emb) => fetchVsmovEmbedMetadata(emb, 2200))
            .then(() => {
                if (typeof onBackgroundDone === 'function') onBackgroundDone();
            })
            .catch(() => {});
    }

    // 5. Finalize VSMov server objects with extracted subtitles, signedMasterUrl, and verification flags
    for (const entry of vsmovEntries) {
        out[entry.idx] = finalizeVsmovServer(entry.sv, metaByEmbed);
    }

    return out;
}

module.exports = {
    VSMOV_VIDEO_EMBED_RE,
    isVietnameseSubtitleTrack,
    isDubbedServerName,
    isBilingualServerName,
    isVsmovServerWithVideoEmbed,
    parseVsmovEmbedHtml,
    fetchVsmovEmbedMetadata,
    overlayCachedVsmovMetadata,
    needsVsmovHydration,
    hydrateVsmovServers
};
