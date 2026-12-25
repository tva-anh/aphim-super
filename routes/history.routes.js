/**
 * routes/history.routes.js
 * Lịch sử xem phim (MongoDB WatchHistory SSOT) + Yêu thích (MongoDB + Cloud Sync Mirror sang Supabase user_metadata)
 */
const express = require('express');
const router  = express.Router();
const { requireAuth } = require('../middleware/auth.middleware');
const { supabaseAdmin } = require('../lib/supabase');
const WatchHistory = require('../models/WatchHistory');
const customStreams = require('../lib/customStreams');
const tvFleet = require('../lib/tvFleet.service');

const MAX_HISTORY = 200;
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

function extractFavoriteSlug(item) {
    if (!item) return '';
    if (typeof item === 'string') return item.trim().toLowerCase();
    if (typeof item === 'object') {
        return String(item.slug || item.id || '').trim().toLowerCase();
    }
    return '';
}

function normalizeLegacyHistoryItems(rawList) {
    if (!Array.isArray(rawList)) return [];
    return rawList
        .filter(item => item && item.slug)
        .slice(0, MAX_HISTORY)
        .map(item => {
            const rawProg = Number(item.progress_seconds ?? item.currentTime ?? 0);
            const progressSec = Number.isFinite(rawProg) ? Math.max(0, Math.floor(rawProg)) : 0;
            const rawDur = Number(item.duration_seconds ?? item.duration ?? 0);
            const durationSec = Number.isFinite(rawDur) ? Math.max(0, Math.floor(rawDur)) : 0;
            const rawPct = Number(item.progress_percent ?? 0);
            const progressPct = durationSec > 0
                ? Math.min(100, Math.round((progressSec / durationSec) * 100))
                : (Number.isFinite(rawPct) ? Math.min(100, Math.max(0, Math.round(rawPct))) : 0);
            return {
                slug: String(item.slug || '').trim().toLowerCase(),
                name: String(item.name || item.title || item.slug || '').trim(),
                thumb_url: String(item.thumb_url || item.poster_url || '').trim(),
                episode: String(item.episodeSlug || item.episode || '').trim(),
                episode_name: String(item.episode_name || item.episode || '').trim(),
                server_name: String(item.server_name || '').trim(),
                watched_at: item.watched_at || item.watchedAt || new Date().toISOString(),
                progress_seconds: progressSec,
                duration_seconds: durationSec,
                progress_percent: progressPct
            };
        });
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
        const doc = await WatchHistory.findOne({ user_id: req.user.id }).lean();
        if (doc) {
            return res.json({
                success: true,
                data: {
                    history:   doc.history   || [],
                    favorites: doc.favorites || []
                }
            });
        }
        // Read-only legacy fallback chỉ khi document MongoDB chưa tồn tại
        const meta = req.user?.user_metadata || {};
        const legacyHistory = normalizeLegacyHistoryItems(meta.watchHistory || meta.watch_history);
        const legacyFavorites = Array.isArray(meta.favorites)
            ? Array.from(new Set(meta.favorites.map(extractFavoriteSlug).filter(Boolean)))
            : [];
        return res.json({
            success: true,
            data: {
                history:   legacyHistory,
                favorites: legacyFavorites
            }
        });
    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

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

        // Lưu bền vững tại MongoDB WatchHistory (không mirror watchHistory/watchProgress vào Supabase user_metadata để tránh phình JWT)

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
        await WatchHistory.findOneAndUpdate(
            { user_id: userId },
            { $set: { history: [] } },
            { upsert: true }
        );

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
