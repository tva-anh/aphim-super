#!/usr/bin/env node
/**
 * scripts/split_phim_ngan_store.js
 * Standalone Zero-Burden Migration & Quality-Gate Script for /phim-ngan
 *
 * Reads `data/phim_ngan_seeds.json`:
 * 1. Unwraps all `/e/m/` and `/e/s/` tokens (both `narto-drama.com` and `nartodrama-api.online`)
 *    to permanent direct CDN URLs and normalizes `/assets/poster/...` covers.
 * 2. Prunes dead/expiring hosts, raw Chinese (`feifan`, `chinese_direct_clean`),
 *    and foreign/non-Vietnamese leaks.
 * 3. Quarantines unverified alive dramas (SarosTV, cdn.narto non-dub, dbxhls non-dub,
 *    su-guang, vyntagetv, cloudfront) into `data/phim_ngan_quarantine.json`.
 * 4. Backfills native `vi-VN` VTT/SRT `subtitleUrl` from live Narto watch pages
 *    (`episodeItemsRaw`) for alive FreeReels (`mydramawave.com` non-dub) + Stardust `/prod/`
 *    dramas (concurrency 4, 15s timeout, >= 70% episode coverage + live VTT/SRT verification).
 * 5. Atomically writes:
 *    - `data/phim_ngan_episodes/<safeId>.json`
 *    - `data/phim_ngan_quarantine.json`
 *    - `data/phim_ngan_index.json` (v2 lightweight index, < 2 MB in V8 heap)
 */

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const axios = require('axios');
const {
    isSafeDramaId,
    unwrapNartoMediaUrl,
    normalizeCoverUrl,
    srtToWebVtt,
    validateVietnameseVtt,
    isStrictVietnameseTitle,
    isDeadOrExpiringStreamUrl
} = require('../lib/phimNgan.service');

const DATA_DIR = path.join(__dirname, '..', 'data');
const SEEDS_PATH = path.join(DATA_DIR, 'phim_ngan_seeds.json');
const INDEX_PATH = path.join(DATA_DIR, 'phim_ngan_index.json');
const EPISODES_DIR = path.join(DATA_DIR, 'phim_ngan_episodes');
const QUARANTINE_PATH = path.join(DATA_DIR, 'phim_ngan_quarantine.json');

const BACKFILL_CONCURRENCY = 4;
const WATCH_TIMEOUT_MS = 15000;
const SUB_VERIFY_TIMEOUT_MS = 10000;
const MIN_VTT_COVERAGE_RATIO = 0.70;

const USER_AGENTS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.0.0 Safari/537.36 Edg/127.0.0.0',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36'
];

function safeDecode(str) {
    try {
        return decodeURIComponent(String(str || ''));
    } catch (_) {
        return String(str || '');
    }
}

function makeNartoHeaders(isJson = false) {
    const ua = USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
    const ck = Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    return {
        'User-Agent': ua,
        'Accept': isJson
            ? 'application/json, text/plain, */*'
            : 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.7',
        'Referer': 'https://narto-drama.com/',
        'Cookie': `nd_ck=${ck}; lang=vi-VN`
    };
}

function isValidCover(cover) {
    const norm = normalizeCoverUrl(cover);
    if (!norm) return false;
    if (norm.includes('unsplash.com') || norm.includes('tiktokcdn.com') || norm.startsWith('/assets/poster/')) {
        return false;
    }
    return norm.startsWith('http://') || norm.startsWith('https://') || norm.startsWith('/images/');
}

function getHostname(url) {
    try {
        return new URL(url).hostname.toLowerCase();
    } catch (_) {
        return '';
    }
}

function isStardustViHardsub(url) {
    const host = getHostname(url);
    if (!host.endsWith('stardust-tv.com')) return false;
    const dec = safeDecode(url);
    return dec.includes('/越南语/') || /[_/-]VI(?:[_/.-]|$)/i.test(dec);
}

function isStardustProd(url) {
    const host = getHostname(url);
    if (!host.endsWith('stardust-tv.com')) return false;
    const dec = safeDecode(url);
    return dec.includes('/prod/') && !isStardustViHardsub(url);
}

function isPermanentDubHost(url) {
    const host = getHostname(url);
    if (!host) return false;
    if (host.endsWith('mydramawave.com')) return true;
    if (host.endsWith('crazymaplestudios.com')) return true;
    if (host.endsWith('stardust-tv.com')) return true;
    if (host === 'cdn.vietshort.com') return true;
    if (host === 'cdn.narto-drama.com' || host === 'cdn.nartodrama-api.online') return true;
    if (host === 'stream.narto-drama.com' && url.includes('/dbxhls/')) return true;
    return false;
}

function isUnwrappedNartoDeadWrapper(url) {
    const host = getHostname(url);
    if ((host === 'stream-e1.narto-drama.com' || host === 'stream.narto-drama.com') && !url.includes('/dbxhls/')) {
        return true;
    }
    return false;
}

async function writeJsonAtomic(filePath, dataObj) {
    await fsp.mkdir(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
    const serialized = JSON.stringify(dataObj);
    try {
        await fsp.writeFile(tmpPath, serialized, 'utf-8');
        try {
            await fsp.rename(tmpPath, filePath);
        } catch (err) {
            if (err && (err.code === 'EPERM' || err.code === 'EEXIST' || err.code === 'EXDEV')) {
                await fsp.writeFile(filePath, serialized, 'utf-8');
                await fsp.unlink(tmpPath).catch(() => {});
            } else {
                throw err;
            }
        }
    } catch (err) {
        await fsp.unlink(tmpPath).catch(() => {});
        throw err;
    }
}

function extractViSubFromNartoEp(ep) {
    if (!ep || typeof ep !== 'object') return '';
    let candidate = '';

    // 1. Ưu tiên khớp chính xác mã ngôn ngữ tiếng Việt trong multi_subtitles
    if (Array.isArray(ep.multi_subtitles) && ep.multi_subtitles.length > 0) {
        const viTrack = ep.multi_subtitles.find(s => {
            if (!s) return false;
            const code = String(s.language_code || s.lang || s.code || '').trim();
            const label = String(s.label || s.name || '').trim();
            return /^vi(?:[-_]|$)/i.test(code) || /tiếng\s*việt|vietnamese/i.test(label);
        });
        if (viTrack) {
            candidate = viTrack.subtitle_url || viTrack.direct_subtitle_url || viTrack.url || '';
        }
    }

    // 2. Fallback sang subtitle_url / direct_subtitle_url nếu không có multi_subtitles mâu thuẫn
    if (!candidate) {
        const hasOtherDefault = Array.isArray(ep.multi_subtitles) && ep.multi_subtitles.some(s => {
            if (!s || !s.is_default) return false;
            const code = String(s.language_code || s.lang || '').trim();
            return code && !/^vi(?:[-_]|$)/i.test(code);
        });
        if (!hasOtherDefault) {
            candidate = ep.subtitle_url || ep.direct_subtitle_url || '';
        }
    }

    if (!candidate || typeof candidate !== 'string') return '';
    const unwrapped = unwrapNartoMediaUrl(candidate);
    if (!unwrapped || !/^https?:\/\//i.test(unwrapped)) return '';
    if (isDeadOrExpiringStreamUrl(unwrapped)) return '';
    return unwrapped;
}

async function fetchNartoEpisodeItemsRaw(drama) {
    const slug = String(drama.slug || '').trim();
    const numericId = String(drama.id || '').replace(/^narto_/, '');

    const tryWatchSlug = async (targetSlug) => {
        if (!targetSlug) return null;
        const watchUrl = `https://narto-drama.com/detail/watch/${encodeURIComponent(targetSlug)}/1?lang=vi-VN`;
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                const res = await axios.get(watchUrl, {
                    headers: makeNartoHeaders(false),
                    timeout: WATCH_TIMEOUT_MS,
                    validateStatus: () => true
                });
                if (res.status === 429 && attempt === 0) {
                    await new Promise(r => setTimeout(r, 2500));
                    continue;
                }
                if (res.status !== 200 || typeof res.data !== 'string') return null;
                const m = res.data.match(/episodeItemsRaw\s*=\s*(\[[\s\S]*?\]);/);
                if (!m) return null;
                const parsed = JSON.parse(m[1]);
                if (Array.isArray(parsed) && parsed.length > 0) return parsed;
                return null;
            } catch (_) {
                if (attempt === 0) await new Promise(r => setTimeout(r, 1000));
            }
        }
        return null;
    };

    let rawEps = await tryWatchSlug(slug);
    if (rawEps) return rawEps;

    // Fallback: tìm slug mới nhất trên Narto search bằng tiêu đề + khớp numericId
    if (drama.title) {
        try {
            const res = await axios.get(
                `https://narto-drama.com/search?q=${encodeURIComponent(drama.title)}&limit=10&lang=vi-VN`,
                { headers: makeNartoHeaders(true), timeout: 10000, validateStatus: () => true }
            );
            const items = res.data?.items || [];
            const matched = items.find(it => String(it.id) === numericId) || items[0];
            if (matched && matched.url) {
                const newSlug = String(matched.url).split('?')[0].replace(/^\/detail\/watch\//, '').replace(/\/.*$/, '');
                if (newSlug && newSlug !== slug) {
                    rawEps = await tryWatchSlug(newSlug);
                    if (rawEps) return rawEps;
                }
            }
        } catch (_) {}
    }
    return null;
}

async function verifyLiveSubtitleUrl(subUrl) {
    if (!subUrl || !/^https?:\/\//i.test(subUrl)) return false;
    try {
        const res = await axios.get(subUrl, {
            timeout: SUB_VERIFY_TIMEOUT_MS,
            responseType: 'text',
            maxContentLength: 2 * 1024 * 1024,
            headers: { 'User-Agent': USER_AGENTS[0] },
            validateStatus: () => true
        });
        if (res.status !== 200 || typeof res.data !== 'string' || res.data.trim().length < 20) {
            return false;
        }
        const vtt = srtToWebVtt(res.data);
        return validateVietnameseVtt(vtt, 3);
    } catch (_) {
        return false;
    }
}

async function runPool(items, concurrency, worker) {
    let idx = 0;
    const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
        while (idx < items.length) {
            const current = idx++;
            await worker(items[current], current);
        }
    });
    await Promise.all(workers);
}

function buildCompactEpisodes(rawEpisodes, safeId) {
    const out = [];
    for (let i = 0; i < rawEpisodes.length; i++) {
        const ep = rawEpisodes[i];
        if (!ep) continue;
        const unwrapped = unwrapNartoMediaUrl(ep.url || ep.streamUrl || '');
        if (!unwrapped || !/^https?:\/\//i.test(unwrapped)) continue;
        const no = Number(ep.no) || (i + 1);
        const entry = {
            no,
            id: String(ep.id || `${safeId}_${no}`),
            url: unwrapped,
            duration: Number(ep.duration) || 90
        };
        if (ep.subtitleUrl) {
            const sub = unwrapNartoMediaUrl(ep.subtitleUrl);
            if (sub && /^https?:\/\//i.test(sub) && !isDeadOrExpiringStreamUrl(sub)) {
                entry.subtitleUrl = sub;
            }
        }
        out.push(entry);
    }
    return out;
}

function buildIndexRecord(raw, compactEpisodes, subMode, verifiedVttCount, nowIso) {
    const safeId = String(raw.id).trim();
    const ep1Url = compactEpisodes[0]?.url || '';
    const isDubbed = subMode === 'dub_vi';
    const isHardsub = subMode === 'hardsub_vi';

    return {
        id: safeId,
        slug: String(raw.slug || safeId).trim(),
        title: String(raw.title || '').trim(),
        originalTitle: String(raw.originalTitle || raw.title || '').trim(),
        cover: normalizeCoverUrl(raw.cover || raw.thumb || ''),
        intro: String(raw.intro || raw.description || '').trim(),
        genre: String(raw.genre || raw.category || '').trim(),
        labels: Array.isArray(raw.labels) ? raw.labels : [],
        tags: Array.isArray(raw.tags) ? raw.tags : [],
        totalEpisodes: compactEpisodes.length,
        episodesCount: compactEpisodes.length,
        finished: typeof raw.finished === 'boolean' ? raw.finished : true,
        ep1Url,
        stats: raw.stats || undefined,
        source: raw.source || 'narto',
        subMode,
        isDubbed,
        hasDub: isDubbed,
        hasSub: isHardsub || subMode === 'vtt_native',
        hasEmbeddedSub: isHardsub,
        verifiedVttCount: subMode === 'vtt_native' ? verifiedVttCount : 0,
        playableVerified: true,
        updatedAt: raw.updatedAt || nowIso
    };
}

async function main() {
    const startTs = Date.now();
    if (!fs.existsSync(SEEDS_PATH)) {
        console.error(`[Migration] Missing source file: ${SEEDS_PATH}`);
        process.exit(1);
    }

    const seedsStat = fs.statSync(SEEDS_PATH);
    console.log(`[Migration] Reading ${SEEDS_PATH} (${(seedsStat.size / 1024 / 1024).toFixed(2)} MB)...`);
    const rawSeeds = JSON.parse(fs.readFileSync(SEEDS_PATH, 'utf-8'));
    const nowIso = new Date().toISOString();

    // Dedupe catalog + rank (catalog first)
    const rawAll = [...(rawSeeds.catalog || []), ...(rawSeeds.rank || [])];
    const deduped = [];
    const seenIds = new Set();
    for (const item of rawAll) {
        if (!item || !item.id) continue;
        const idStr = String(item.id).trim();
        if (!isSafeDramaId(idStr) || seenIds.has(idStr)) continue;
        seenIds.add(idStr);
        deduped.push(item);
    }

    console.log(`[Migration] Unique dramas loaded: ${deduped.length}`);

    const stats = {
        inputTotal: deduped.length,
        kept: { dub_vi: 0, hardsub_vi: 0, vtt_native: 0, total: 0, totalEpisodes: 0 },
        pruned: {
            raw_cn_feifan: 0,
            dead_or_expiring_host: 0,
            foreign_non_vi: 0,
            invalid_cover_or_empty: 0,
            total: 0
        },
        quarantined: {
            unverified_alive: 0,
            vtt_backfill_failed: 0,
            total: 0
        },
        backfill: {
            attempted: 0,
            succeeded: 0,
            failed: 0,
            totalVttTracksMapped: 0
        }
    };

    const keptEntries = []; // { indexRec, episodes }
    const quarantineItems = [];
    const backfillCandidates = []; // { raw, episodes }

    // Phase 1: Classify, Prune, Unwrap, and collect VTT backfill candidates
    for (const raw of deduped) {
        const safeId = String(raw.id).trim();
        const title = String(raw.title || '').trim();
        const intro = String(raw.intro || raw.description || '').trim();

        // 1. Prune raw CN / recycled Feifan immediately
        if (raw.source === 'feifan' || raw.source === 'chinese_direct_clean') {
            stats.pruned.raw_cn_feifan++;
            stats.pruned.total++;
            continue;
        }

        const episodes = buildCompactEpisodes(Array.isArray(raw.episodes) ? raw.episodes : [], safeId);
        if (episodes.length === 0) {
            stats.pruned.invalid_cover_or_empty++;
            stats.pruned.total++;
            continue;
        }

        const ep1Url = episodes[0].url;

        // 2. Prune dead/expiring hosts & unresolved broken wrappers
        if (isDeadOrExpiringStreamUrl(ep1Url) || isUnwrappedNartoDeadWrapper(ep1Url)) {
            stats.pruned.dead_or_expiring_host++;
            stats.pruned.total++;
            continue;
        }

        // 3. Prune foreign / non-strict Vietnamese titles
        if (!isStrictVietnameseTitle(title, intro)) {
            stats.pruned.foreign_non_vi++;
            stats.pruned.total++;
            continue;
        }

        // 4. Prune broken covers
        if (!isValidCover(raw.cover || raw.thumb || '')) {
            stats.pruned.invalid_cover_or_empty++;
            stats.pruned.total++;
            continue;
        }

        const host = getHostname(ep1Url);
        const titleLower = title.toLowerCase();
        const isViDub = Boolean(
            raw.isDubbed || raw.hasDub || titleLower.includes('lồng tiếng') || titleLower.includes('thuyết minh')
        );

        // 5a. Verified VI Dub
        if (isViDub && isPermanentDubHost(ep1Url)) {
            const indexRec = buildIndexRecord(raw, episodes, 'dub_vi', 0, nowIso);
            keptEntries.push({ indexRec, episodes });
            stats.kept.dub_vi++;
            continue;
        }

        // 5b. Verified VI Hardsub (VietShort or Stardust /越南语/ / _VI)
        if (raw.source === 'vietshort' || host === 'cdn.vietshort.com' || isStardustViHardsub(ep1Url)) {
            const indexRec = buildIndexRecord(raw, episodes, 'hardsub_vi', 0, nowIso);
            keptEntries.push({ indexRec, episodes });
            stats.kept.hardsub_vi++;
            continue;
        }

        // 5c. Recoverable via Narto Native VTT/SRT backfill: FreeReels (`mydramawave.com` non-dub) + Stardust `/prod/`
        if (host.endsWith('mydramawave.com') || isStardustProd(ep1Url)) {
            backfillCandidates.push({ raw, episodes });
            continue;
        }

        // 5d. Quarantine alive unverified hosts (SarosTV, cdn.narto non-dub, dbxhls non-dub, su-guang, vyntagetv, cloudfront)
        quarantineItems.push({
            id: safeId,
            slug: String(raw.slug || safeId),
            title,
            cover: normalizeCoverUrl(raw.cover || raw.thumb || ''),
            source: raw.source || 'narto',
            host,
            ep1Url,
            totalEpisodes: episodes.length,
            quarantineReason: 'unverified_sub_alive_host',
            quarantinedAt: nowIso
        });
        stats.quarantined.unverified_alive++;
        stats.quarantined.total++;
    }

    console.log(
        `[Migration] Phase 1 complete: ${stats.kept.dub_vi} dub_vi, ${stats.kept.hardsub_vi} hardsub_vi, ` +
        `${backfillCandidates.length} VTT backfill candidates, ${stats.pruned.total} pruned, ${stats.quarantined.unverified_alive} quarantined.`
    );

    // Phase 2: Polite concurrent backfill of native vi-VN VTT/SRT from live Narto watch pages
    stats.backfill.attempted = backfillCandidates.length;
    console.log(`[Migration] Phase 2: Backfilling native vi-VN VTT/SRT for ${backfillCandidates.length} dramas (concurrency=${BACKFILL_CONCURRENCY})...`);

    const backfilledResults = new Array(backfillCandidates.length);
    let processedCount = 0;

    await runPool(backfillCandidates, BACKFILL_CONCURRENCY, async (cand, i) => {
        const { raw, episodes } = cand;
        const safeId = String(raw.id).trim();
        let reason = 'narto_watch_fetch_failed';
        let mappedCount = 0;
        let sampleVerified = false;

        try {
            const liveEps = await fetchNartoEpisodeItemsRaw(raw);
            if (!liveEps || liveEps.length === 0) {
                reason = 'narto_episodeItemsRaw_missing';
            } else {
                // Build map by episode number (1-based)
                const subByNo = new Map();
                for (let j = 0; j < liveEps.length; j++) {
                    const lep = liveEps[j];
                    const no = Number(lep.number) || (j + 1);
                    const subUrl = extractViSubFromNartoEp(lep);
                    if (subUrl) subByNo.set(no, subUrl);
                }

                let firstSubUrl = '';
                for (const ep of episodes) {
                    const subUrl = subByNo.get(ep.no);
                    if (subUrl) {
                        ep.subtitleUrl = subUrl;
                        mappedCount++;
                        if (!firstSubUrl) firstSubUrl = subUrl;
                    }
                }

                const ratio = episodes.length > 0 ? (mappedCount / episodes.length) : 0;
                if (ratio < MIN_VTT_COVERAGE_RATIO) {
                    reason = `vtt_coverage_low_${mappedCount}_of_${episodes.length}`;
                } else if (!firstSubUrl) {
                    reason = 'vtt_url_missing';
                } else {
                    sampleVerified = await verifyLiveSubtitleUrl(firstSubUrl);
                    if (!sampleVerified) {
                        reason = 'vtt_live_probe_failed';
                    }
                }
            }
        } catch (err) {
            reason = `backfill_error_${err.message}`;
        }

        processedCount++;
        if (processedCount % 15 === 0 || processedCount === backfillCandidates.length) {
            console.log(`[Migration] Backfill progress: ${processedCount}/${backfillCandidates.length}`);
        }

        if (sampleVerified && mappedCount > 0) {
            const indexRec = buildIndexRecord(raw, episodes, 'vtt_native', mappedCount, nowIso);
            backfilledResults[i] = { ok: true, indexRec, episodes, mappedCount };
        } else {
            backfilledResults[i] = {
                ok: false,
                quarantine: {
                    id: safeId,
                    slug: String(raw.slug || safeId),
                    title: String(raw.title || '').trim(),
                    cover: normalizeCoverUrl(raw.cover || raw.thumb || ''),
                    source: raw.source || 'narto',
                    host: getHostname(episodes[0]?.url || ''),
                    ep1Url: episodes[0]?.url || '',
                    totalEpisodes: episodes.length,
                    mappedVttCount: mappedCount,
                    quarantineReason: reason,
                    quarantinedAt: nowIso
                }
            };
        }

        // Polite short jitter between requests per worker
        await new Promise(r => setTimeout(r, 150 + Math.floor(Math.random() * 200)));
    });

    for (const res of backfilledResults) {
        if (!res) continue;
        if (res.ok) {
            keptEntries.push({ indexRec: res.indexRec, episodes: res.episodes });
            stats.kept.vtt_native++;
            stats.backfill.succeeded++;
            stats.backfill.totalVttTracksMapped += res.mappedCount;
        } else if (res.quarantine) {
            quarantineItems.push(res.quarantine);
            stats.backfill.failed++;
            stats.quarantined.vtt_backfill_failed++;
            stats.quarantined.total++;
        }
    }

    // Preserve original catalog order across keptEntries
    const orderMap = new Map(deduped.map((item, idx) => [String(item.id).trim(), idx]));
    keptEntries.sort((a, b) => (orderMap.get(a.indexRec.id) ?? 999999) - (orderMap.get(b.indexRec.id) ?? 999999));

    stats.kept.total = keptEntries.length;
    stats.kept.totalEpisodes = keptEntries.reduce((sum, e) => sum + e.episodes.length, 0);

    // Phase 3: Write per-drama episode files atomically FIRST
    await fsp.mkdir(EPISODES_DIR, { recursive: true });
    const keptIdSet = new Set(keptEntries.map(e => e.indexRec.id));

    // Clean any stale episode files not in kept set
    try {
        const existingEpFiles = await fsp.readdir(EPISODES_DIR);
        for (const f of existingEpFiles) {
            if (!f.endsWith('.json')) continue;
            const fileId = f.slice(0, -5);
            if (!keptIdSet.has(fileId)) {
                await fsp.unlink(path.join(EPISODES_DIR, f)).catch(() => {});
            }
        }
    } catch (_) {}

    let totalEpDirBytes = 0;
    for (const entry of keptEntries) {
        const epPath = path.join(EPISODES_DIR, `${entry.indexRec.id}.json`);
        const epPayload = {
            id: entry.indexRec.id,
            updatedAt: entry.indexRec.updatedAt || nowIso,
            episodes: entry.episodes
        };
        await writeJsonAtomic(epPath, epPayload);
        try {
            totalEpDirBytes += fs.statSync(epPath).size;
        } catch (_) {}
    }

    // Build clean rankIds & filtered legacyMap
    const rawRankIds = (rawSeeds.rank || []).map(r => String(r?.id || '').trim()).filter(id => keptIdSet.has(id));
    const rankIds = [...new Set(rawRankIds)];
    for (const e of keptEntries) {
        if (rankIds.length >= 10) break;
        if (!rankIds.includes(e.indexRec.id)) rankIds.push(e.indexRec.id);
    }

    const cleanLegacyMap = {};
    if (rawSeeds.legacyMap && typeof rawSeeds.legacyMap === 'object') {
        for (const [k, v] of Object.entries(rawSeeds.legacyMap)) {
            if (keptIdSet.has(String(v))) {
                cleanLegacyMap[k] = String(v);
            }
        }
    }

    // Write quarantine JSON atomically
    await writeJsonAtomic(QUARANTINE_PATH, {
        version: 2,
        updatedAt: nowIso,
        count: quarantineItems.length,
        items: quarantineItems
    });

    // Write split index JSON atomically LAST (so readers never see missing episode files)
    const indexPayload = {
        version: 2,
        updatedAt: nowIso,
        timestamp: Date.now(),
        legacyMap: cleanLegacyMap,
        rankIds,
        catalog: keptEntries.map(e => e.indexRec)
    };
    await writeJsonAtomic(INDEX_PATH, indexPayload);

    const indexBytes = fs.statSync(INDEX_PATH).size;
    const quarantineBytes = fs.statSync(QUARANTINE_PATH).size;
    const elapsedSec = ((Date.now() - startTs) / 1000).toFixed(1);

    console.log('\n================ SPLIT-STORE MIGRATION SUMMARY ================');
    console.log(JSON.stringify({
        elapsedSeconds: Number(elapsedSec),
        ...stats,
        sizes: {
            legacySeedsKB: Number((seedsStat.size / 1024).toFixed(1)),
            newIndexKB: Number((indexBytes / 1024).toFixed(1)),
            episodesDirKB: Number((totalEpDirBytes / 1024).toFixed(1)),
            quarantineKB: Number((quarantineBytes / 1024).toFixed(1))
        }
    }, null, 2));
    console.log('===============================================================');
}

main().catch(err => {
    console.error('[Migration] Fatal error:', err);
    process.exit(1);
});
