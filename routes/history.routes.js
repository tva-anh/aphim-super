/**
 * routes/history.routes.js
 * Lịch sử xem phim + Yêu thích — MongoDB + Cloud Sync Mirror sang Supabase user_metadata
 */
const express = require('express');
const router  = express.Router();
const { requireAuth } = require('../middleware/auth.middleware');
const { supabaseAdmin } = require('../lib/supabase');
const WatchHistory = require('../models/WatchHistory');
const customStreams = require('../lib/customStreams');
const tvFleet = require('../lib/tvFleet.service');

const MAX_HISTORY = 200;
const MAX_CLOUD_HISTORY = 60;
const MAX_CLOUD_PROGRESS_KEYS = 200;
const MAX_CLOUD_FAVORITES = 200;

// Shared per-user in-process async mutex (coordinated with routes/tv.routes.js)
function withUserMetaLock(userId, fn) {
    const locks = (global.__aphimUserMetaLocks = global.__aphimUserMetaLocks || new Map());
    const key = String(userId || '').trim();
    if (!key) return Promise.resolve().then(fn);
    const prev = locks.get(key) || Promise.resolve();
    let release;
    const current = new Promise(resolve => { release = resolve; });
    const tail = prev.catch(() => {}).then(() => current);
    locks.set(key, tail);
    return prev.catch(() => {}).then(async () => {
        try {
            return await fn();
        } finally {
            release();
            if (locks.get(key) === tail) {
                locks.delete(key);
            }
        }
    });
}

async function fetchSupabaseAuthUser(userId) {
    const cleanId = String(userId || '').trim();
    if (!cleanId) return null;
    try {
        const { data, error } = await supabaseAdmin.auth.admin.getUserById(cleanId);
        if (error) return null;
        return data?.user || null;
    } catch (err) {
        console.warn('[History CloudSync] getUserById warn:', err.message);
        return null;
    }
}

async function mirrorUserMetadataCloud(userId, patchFn, prefetchedUser = null) {
    const cleanId = String(userId || '').trim();
    if (!cleanId || typeof patchFn !== 'function') return false;
    return withUserMetaLock(cleanId, async () => {
        try {
            const sbUser = prefetchedUser || await fetchSupabaseAuthUser(cleanId);
            if (!sbUser) return false;
            const currentMeta = (sbUser.user_metadata && typeof sbUser.user_metadata === 'object' && !Array.isArray(sbUser.user_metadata))
                ? { ...sbUser.user_metadata }
                : {};
            const patched = await patchFn(currentMeta);
            if (patched === false) return false;
            const nextMeta = (patched && typeof patched === 'object' && !Array.isArray(patched))
                ? patched
                : currentMeta;
            const { error } = await supabaseAdmin.auth.admin.updateUserById(cleanId, {
                user_metadata: nextMeta
            });
            if (error) {
                console.warn('[History CloudSync] updateUserById warn:', error.message);
                return false;
            }
            try {
                if (typeof global.clearUserProfileCache === 'function') {
                    global.clearUserProfileCache(cleanId);
                }
            } catch (_) {}
            return true;
        } catch (err) {
            console.warn('[History CloudSync] mirrorUserMetadataCloud warn:', err.message);
            return false;
        }
    });
}

function settleNonBlocking(promise, maxWaitMs = 1200) {
    const safePromise = Promise.resolve(promise).catch(() => false);
    if (!maxWaitMs || maxWaitMs <= 0) return Promise.resolve();
    return Promise.race([
        safePromise,
        new Promise((resolve) => {
            const timer = setTimeout(resolve, maxWaitMs);
            if (typeof timer.unref === 'function') timer.unref();
        })
    ]);
}

function extractFavoriteSlug(item) {
    if (!item) return '';
    if (typeof item === 'string') return item.trim().toLowerCase();
    if (typeof item === 'object') {
        return String(item.slug || item.id || '').trim().toLowerCase();
    }
    return '';
}

function removeSlugFromWatchProgress(rawProgress, targetSlug) {
    if (!rawProgress || typeof rawProgress !== 'object' || Array.isArray(rawProgress)) {
        return {};
    }
    const cleanTarget = String(targetSlug || '').trim().toLowerCase();
    if (!cleanTarget) return { ...rawProgress };
    const next = {};
    for (const [key, val] of Object.entries(rawProgress)) {
        const keyLower = String(key || '').trim().toLowerCase();
        const entrySlug = String(val?.slug || '').trim().toLowerCase();
        if (
            keyLower === cleanTarget ||
            keyLower.startsWith(`${cleanTarget}_`) ||
            entrySlug === cleanTarget
        ) {
            continue;
        }
        next[key] = val;
    }
    return next;
}

function pruneWatchProgressMap(progObj, maxEntries = MAX_CLOUD_PROGRESS_KEYS) {
    if (!progObj || typeof progObj !== 'object' || Array.isArray(progObj)) return {};
    const entries = Object.entries(progObj);
    if (entries.length <= maxEntries) return progObj;
    entries.sort((a, b) => {
        const tsA = new Date(a[1]?.updatedAt || a[1]?.watched_at || 0).getTime() || 0;
        const tsB = new Date(b[1]?.updatedAt || b[1]?.watched_at || 0).getTime() || 0;
        return tsB - tsA;
    });
    return Object.fromEntries(entries.slice(0, maxEntries));
}

function lookupRamMovieQuick(slug, docHistory = []) {
    const clean = String(slug || '').trim().toLowerCase();
    if (!clean) return null;

    if (Array.isArray(docHistory)) {
        const fromHist = docHistory.find(h => String(h?.slug || '').trim().toLowerCase() === clean);
        if (fromHist && (fromHist.name || fromHist.thumb_url)) {
            return {
                name: String(fromHist.name || '').trim(),
                thumb_url: String(fromHist.thumb_url || '').trim(),
                poster_url: String(fromHist.thumb_url || '').trim(),
                year: ''
            };
        }
    }

    try {
        const custom = customStreams.getBySlug(clean, true);
        if (custom) {
            return {
                name: String(custom.name || custom.title || '').trim(),
                thumb_url: String(custom.thumb_url || custom.poster_url || '').trim(),
                poster_url: String(custom.poster_url || custom.thumb_url || '').trim(),
                year: custom.year || ''
            };
        }
    } catch (_) {}

    if (global.seoCatalogMap instanceof Map) {
        const seoItem = global.seoCatalogMap.get(clean);
        if (seoItem) {
            return {
                name: String(seoItem.name || '').trim(),
                thumb_url: String(seoItem.thumb_url || seoItem.poster_url || '').trim(),
                poster_url: String(seoItem.poster_url || seoItem.thumb_url || '').trim(),
                year: seoItem.year || ''
            };
        }
    } else if (Array.isArray(global.seoCatalogMovies)) {
        const seoItem = global.seoCatalogMovies.find(m => m && String(m.slug || '').toLowerCase() === clean);
        if (seoItem) {
            return {
                name: String(seoItem.name || '').trim(),
                thumb_url: String(seoItem.thumb_url || seoItem.poster_url || '').trim(),
                poster_url: String(seoItem.poster_url || seoItem.thumb_url || '').trim(),
                year: seoItem.year || ''
            };
        }
    }

    return null;
}

function buildWebFavoriteItem(slug, body = {}, docHistory = []) {
    const clean = String(slug || '').trim().toLowerCase();
    let name = String(body?.name || body?.title || '').trim();
    let thumbUrl = String(body?.thumb_url || body?.thumb || '').trim();
    let posterUrl = String(body?.poster_url || body?.poster || '').trim();
    let year = body?.year || '';

    if (!name || !thumbUrl || !posterUrl) {
        const ram = lookupRamMovieQuick(clean, docHistory);
        if (ram) {
            if (!name && ram.name) name = ram.name;
            if (!thumbUrl && ram.thumb_url) thumbUrl = ram.thumb_url;
            if (!posterUrl && ram.poster_url) posterUrl = ram.poster_url;
            if (!year && ram.year) year = ram.year;
        }
    }

    return {
        slug: clean,
        name: name || clean.replace(/-/g, ' '),
        thumb_url: thumbUrl || posterUrl || '',
        poster_url: posterUrl || thumbUrl || '',
        year: year || '',
        addedAt: new Date().toISOString()
    };
}

// ── GET /api/history ─────────────────────────────────────────────────────────
router.get('/', requireAuth, async (req, res) => {
    try {
        const doc = await WatchHistory.findOne({ user_id: req.user.id });
        return res.json({
            success: true,
            data: {
                history:   doc?.history   || [],
                favorites: doc?.favorites || []
            }
        });
    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

const HISTORY_CLOUD_SYNC_DEBOUNCE_MS = 4000;
const _pendingHistoryCloudSync = new Map(); // userId -> { timer, patches: Map<slug, payload> }

function scheduleDebouncedHistoryCloudMirror(userId, entryPayload) {
    const cleanId = String(userId || '').trim();
    if (!cleanId || !entryPayload || !entryPayload.cleanSlug) return;
    let bucket = _pendingHistoryCloudSync.get(cleanId);
    if (!bucket) {
        bucket = { timer: null, patches: new Map() };
        _pendingHistoryCloudSync.set(cleanId, bucket);
    }
    bucket.patches.set(entryPayload.cleanSlug, entryPayload);
    if (bucket.timer) return;

    bucket.timer = setTimeout(() => {
        const cur = _pendingHistoryCloudSync.get(cleanId);
        _pendingHistoryCloudSync.delete(cleanId);
        if (!cur || !cur.patches || cur.patches.size === 0) return;
        const batch = Array.from(cur.patches.values());
        mirrorUserMetadataCloud(cleanId, (meta) => {
            let existingHistory = Array.isArray(meta.watchHistory)
                ? meta.watchHistory
                : (Array.isArray(meta.watch_history) ? meta.watch_history : []);
            const existingProgress = (meta.watchProgress && typeof meta.watchProgress === 'object' && !Array.isArray(meta.watchProgress))
                ? { ...meta.watchProgress }
                : ((meta.watch_progress && typeof meta.watch_progress === 'object' && !Array.isArray(meta.watch_progress))
                    ? { ...meta.watch_progress }
                    : {});

            for (const item of batch) {
                const {
                    cleanSlug, cleanName, cleanThumb, cleanPoster, year,
                    cleanEpisode, cleanEpisodeName, cleanServerName,
                    progressSec, durationSec, progressPct, nowIso
                } = item;
                const prevEntry = existingHistory.find(
                    h => String(h?.slug || '').trim().toLowerCase() === cleanSlug
                );
                const filteredHistory = existingHistory.filter(
                    h => String(h?.slug || '').trim().toLowerCase() !== cleanSlug
                );
                const resolvedName = (cleanName && cleanName.toLowerCase() !== cleanSlug)
                    ? cleanName
                    : (prevEntry?.name || prevEntry?.title || cleanName);
                const resolvedThumb = cleanThumb || prevEntry?.thumb_url || prevEntry?.poster_url || '';
                const resolvedPoster = cleanPoster || prevEntry?.poster_url || resolvedThumb;

                const webHistoryEntry = {
                    slug: cleanSlug,
                    name: resolvedName,
                    thumb_url: resolvedThumb,
                    poster_url: resolvedPoster,
                    year: year || prevEntry?.year || '',
                    episode: cleanEpisodeName || cleanEpisode || prevEntry?.episode || '',
                    episodeSlug: cleanEpisode || prevEntry?.episodeSlug || '',
                    episode_name: cleanEpisodeName || prevEntry?.episode_name || '',
                    server_name: cleanServerName || prevEntry?.server_name || '',
                    currentTime: progressSec,
                    duration: durationSec,
                    progress_seconds: progressSec,
                    duration_seconds: durationSec,
                    progress_percent: progressPct,
                    watchedAt: nowIso,
                    watched_at: nowIso
                };
                existingHistory = [webHistoryEntry, ...filteredHistory].slice(0, MAX_CLOUD_HISTORY);

                const isCompleted = durationSec > 0 && (
                    (durationSec - progressSec <= 15) ||
                    (progressSec / durationSec >= 0.95)
                );
                const progressEntry = {
                    slug: cleanSlug,
                    episode: cleanEpisode || null,
                    currentTime: progressSec,
                    duration: durationSec,
                    percentage: durationSec > 0 ? Math.min(100, Math.round((progressSec / durationSec) * 1000) / 10) : progressPct,
                    completed: Boolean(isCompleted),
                    updatedAt: nowIso
                };
                existingProgress[cleanSlug] = progressEntry;
                if (cleanEpisode) {
                    existingProgress[`${cleanSlug}_${cleanEpisode}`] = progressEntry;
                }
            }

            meta.watchHistory = existingHistory;
            delete meta.watch_history;
            meta.watchProgress = pruneWatchProgressMap(existingProgress, MAX_CLOUD_PROGRESS_KEYS);
            delete meta.watch_progress;
            return meta;
        }).catch(() => {});
    }, HISTORY_CLOUD_SYNC_DEBOUNCE_MS);
    if (typeof bucket.timer.unref === 'function') bucket.timer.unref();
}

// ── POST /api/history/update ─────────────────────────────────────────────────
router.post('/update', requireAuth, async (req, res) => {
    try {
        const { slug, name, thumb_url, poster_url, episode, episode_name, server_name, progress_seconds, duration_seconds, year } = req.body || {};
        const cleanSlug = String(slug || '').trim().toLowerCase();
        if (!cleanSlug) return res.status(400).json({ success: false, message: 'Thiếu slug phim.' });

        const cleanEpisode = String(episode || '').trim();
        const cleanEpisodeName = String(episode_name || '').trim();
        const cleanServerName = String(server_name || '').trim();
        const cleanName = String(name || '').trim() || cleanSlug;
        const cleanThumb = String(thumb_url || '').trim();
        const cleanPoster = String(poster_url || '').trim();

        const rawProg = Number(progress_seconds || 0);
        const progressSec = Number.isFinite(rawProg) ? Math.max(0, Math.floor(rawProg)) : 0;
        const rawDur = Number(duration_seconds || 0);
        const durationSec = Number.isFinite(rawDur) ? Math.max(0, Math.floor(rawDur)) : 0;
        const progressPct = durationSec > 0
            ? Math.min(100, Math.round((progressSec / durationSec) * 100))
            : 0;

        const nowDate = new Date();
        const nowIso = nowDate.toISOString();
        const userId = String(req.user.id);

        const newHistoryItem = {
            slug: cleanSlug,
            name: cleanName,
            thumb_url: cleanThumb,
            episode: cleanEpisode,
            episode_name: cleanEpisodeName,
            server_name: cleanServerName,
            watched_at: nowDate,
            progress_seconds: progressSec,
            duration_seconds: durationSec,
            progress_percent: progressPct
        };

        // Cập nhật MongoDB atomic (tránh đọc/ghi nguyên mảng 200 mục qua Mongoose doc.save)
        await WatchHistory.updateOne(
            { user_id: userId },
            { $pull: { history: { slug: cleanSlug, episode: cleanEpisode } } }
        );
        await WatchHistory.findOneAndUpdate(
            { user_id: userId },
            {
                $push: {
                    history: {
                        $each: [newHistoryItem],
                        $position: 0,
                        $slice: MAX_HISTORY
                    }
                }
            },
            { upsert: true }
        );

        // Non-blocking debounced/coalesced 4s mirror sang Supabase user_metadata (không spam Supabase)
        scheduleDebouncedHistoryCloudMirror(userId, {
            cleanSlug, cleanName, cleanThumb, cleanPoster, year,
            cleanEpisode, cleanEpisodeName, cleanServerName,
            progressSec, durationSec, progressPct, nowIso
        });

        // Piggyback Smart TV presence (non-blocking RAM update -> đẩy Admin SSE ● Đang xem tức thì, 0 DB write)
        try {
            const tvSid = String(req.tvSessionId || req.user?.sessionId || '').trim();
            const tvId = String(req.tvId || req.user?.tvId || req.headers['x-tv-id'] || '').trim();
            if (tvSid || tvId) {
                tvFleet.recordPresence({
                    sid: tvSid,
                    tvId,
                    hardwareId: String(req.headers['x-tv-hardware-id'] || '').trim(),
                    userId: req.user?.id,
                    userEmail: req.user?.email || '',
                    ip: tvFleet.extractClientIp(req),
                    state: 'watching',
                    watchingSlug: cleanSlug,
                    watchingTitle: cleanName
                });
            }
        } catch (_) {}

        return res.json({ success: true, message: 'Đã cập nhật lịch sử xem.' });

    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── DELETE /api/history/:slug ────────────────────────────────────────────────
router.delete('/:slug', requireAuth, async (req, res) => {
    try {
        const targetSlug = String(req.params.slug || '').trim().toLowerCase();
        const userId = String(req.user.id);

        if (targetSlug) {
            await WatchHistory.updateOne(
                { user_id: userId },
                { $pull: { history: { slug: targetSlug } } }
            );

            // Đẩy đồng bộ Supabase chạy hoàn toàn ở nền — trả response tức thì cho người dùng
            const prefetchedUser = (req.user && req.user.user_metadata && !req.user.isTvSession) ? req.user : null;
            mirrorUserMetadataCloud(userId, (meta) => {
                const existingHistory = Array.isArray(meta.watchHistory)
                    ? meta.watchHistory
                    : (Array.isArray(meta.watch_history) ? meta.watch_history : []);
                const filtered = existingHistory.filter(
                    h => String(h?.slug || '').trim().toLowerCase() !== targetSlug
                );
                meta.watchHistory = filtered;
                delete meta.watch_history;

                const baseProgress = (meta.watchProgress && typeof meta.watchProgress === 'object' && !Array.isArray(meta.watchProgress))
                    ? meta.watchProgress
                    : ((meta.watch_progress && typeof meta.watch_progress === 'object' && !Array.isArray(meta.watch_progress))
                        ? meta.watch_progress
                        : null);
                if (baseProgress) {
                    meta.watchProgress = removeSlugFromWatchProgress(baseProgress, targetSlug);
                }
                delete meta.watch_progress;
                return meta;
            }, prefetchedUser).catch(() => {});
        }

        return res.json({ success: true, message: 'Đã xóa khỏi lịch sử.' });

    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── DELETE /api/history (xóa toàn bộ) ───────────────────────────────────────
router.delete('/', requireAuth, async (req, res) => {
    try {
        const userId = String(req.user.id);
        await WatchHistory.findOneAndUpdate({ user_id: userId }, { $set: { history: [] } });

        const prefetchedUser = (req.user && req.user.user_metadata && !req.user.isTvSession) ? req.user : null;
        mirrorUserMetadataCloud(userId, (meta) => {
            meta.watchHistory = [];
            delete meta.watch_history;
            meta.watchProgress = {};
            delete meta.watch_progress;
            return meta;
        }, prefetchedUser).catch(() => {});

        return res.json({ success: true, message: 'Đã xóa toàn bộ lịch sử xem.' });
    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── GET /api/favorites ───────────────────────────────────────────────────────
router.get('/favorites', requireAuth, async (req, res) => {
    try {
        const doc = await WatchHistory.findOne({ user_id: req.user.id }).select('favorites').lean();
        return res.json({ success: true, data: doc?.favorites || [] });
    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── POST /api/favorites/toggle ───────────────────────────────────────────────
router.post('/favorites/toggle', requireAuth, async (req, res) => {
    try {
        const rawSlug = String(req.body?.slug || '').trim();
        const cleanSlug = rawSlug.toLowerCase();
        if (!cleanSlug) return res.status(400).json({ success: false, message: 'Thiếu slug phim.' });

        const userId = String(req.user.id);
        // Bỏ gọi thừa fetchSupabaseAuthUser khi req.user.user_metadata đã có sẵn từ requireAuth
        const hasReqUserMeta = Boolean(req.user && req.user.user_metadata && typeof req.user.user_metadata === 'object' && !req.user.isTvSession);
        const [existingDoc, sbUser] = await Promise.all([
            WatchHistory.findOne({ user_id: userId }).select('favorites history').lean(),
            hasReqUserMeta ? Promise.resolve(req.user) : fetchSupabaseAuthUser(userId)
        ]);

        const mongoFavs = Array.isArray(existingDoc?.favorites) ? existingDoc.favorites : [];
        const inMongo = mongoFavs.some(s => String(s || '').trim().toLowerCase() === cleanSlug);

        const metaFavs = Array.isArray(sbUser?.user_metadata?.favorites)
            ? sbUser.user_metadata.favorites
            : [];
        const inMeta = metaFavs.some(item => extractFavoriteSlug(item) === cleanSlug);

        const currentlyFavorited = inMongo || inMeta;
        const added = !currentlyFavorited;

        // Cập nhật MongoDB atomic tức thì (không doc.save() toàn bộ mảng history)
        if (added) {
            await WatchHistory.findOneAndUpdate(
                { user_id: userId },
                { $addToSet: { favorites: cleanSlug } },
                { upsert: true }
            );
        } else {
            await WatchHistory.updateOne(
                { user_id: userId },
                { $pull: { favorites: cleanSlug } }
            );
        }

        const nextMongoFavs = added
            ? Array.from(new Set([...mongoFavs.map(s => String(s || '').trim().toLowerCase()).filter(Boolean), cleanSlug]))
            : mongoFavs.map(s => String(s || '').trim().toLowerCase()).filter(s => s && s !== cleanSlug);

        const favItemObj = added ? buildWebFavoriteItem(cleanSlug, req.body, existingDoc?.history || []) : null;

        // Non-blocking background sync sang Supabase user_metadata (không chặn nút Tim 1200ms!)
        mirrorUserMetadataCloud(userId, (meta) => {
            const existing = Array.isArray(meta.favorites) ? meta.favorites : [];
            const filtered = existing.filter(item => extractFavoriteSlug(item) !== cleanSlug);
            if (added && favItemObj) {
                meta.favorites = [favItemObj, ...filtered].slice(0, MAX_CLOUD_FAVORITES);
            } else {
                meta.favorites = filtered;
            }
            return meta;
        }, sbUser).catch(() => {});

        const mergedSlugs = Array.from(new Set([
            ...nextMongoFavs,
            ...metaFavs
                .map(extractFavoriteSlug)
                .filter(s => Boolean(s) && (added || s !== cleanSlug))
        ]));

        return res.json({
            success: true,
            added,
            message: added ? 'Đã thêm vào yêu thích.' : 'Đã xóa khỏi yêu thích.',
            favorites: mergedSlugs
        });

    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

module.exports = router;
