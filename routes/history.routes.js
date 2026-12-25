/**
 * routes/history.routes.js
 * Lịch sử xem phim & Yêu thích (MongoDB WatchHistory SSOT — không mirror vào Supabase user_metadata)
 */
const express = require('express');
const router  = express.Router();
const { requireAuth } = require('../middleware/auth.middleware');
const WatchHistory = require('../models/WatchHistory');
const tvFleet = require('../lib/tvFleet.service');

const MAX_HISTORY = 200;
const MAX_FAVORITES = 200;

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
        if (doc) {
            return res.json({ success: true, data: Array.isArray(doc.favorites) ? doc.favorites : [] });
        }
        // Read-only legacy fallback chỉ khi document MongoDB chưa tồn tại
        const metaFavs = Array.isArray(req.user?.user_metadata?.favorites) ? req.user.user_metadata.favorites : [];
        return res.json({ success: true, data: metaFavs.slice(0, MAX_FAVORITES) });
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
        const existingDoc = await WatchHistory.findOne({ user_id: userId }).select('favorites').lean();

        const baseFavs = existingDoc
            ? (Array.isArray(existingDoc.favorites) ? existingDoc.favorites : [])
            : (Array.isArray(req.user?.user_metadata?.favorites) ? req.user.user_metadata.favorites.slice(0, MAX_FAVORITES) : []);

        const inList = baseFavs.some(item => extractFavoriteSlug(item) === cleanSlug);
        const added = !inList;

        let nextFavs;
        if (added) {
            const incomingMovie = (req.body && req.body.movie && typeof req.body.movie === 'object')
                ? { ...req.body.movie, slug: cleanSlug }
                : cleanSlug;
            nextFavs = [incomingMovie, ...baseFavs.filter(item => extractFavoriteSlug(item) !== cleanSlug)].slice(0, MAX_FAVORITES);
        } else {
            nextFavs = baseFavs.filter(item => extractFavoriteSlug(item) !== cleanSlug);
        }

        await WatchHistory.findOneAndUpdate(
            { user_id: userId },
            { $set: { favorites: nextFavs, updated_at: new Date() } },
            { upsert: true }
        );

        return res.json({
            success: true,
            added,
            message: added ? 'Đã thêm vào yêu thích.' : 'Đã xóa khỏi yêu thích.',
            favorites: nextFavs
        });

    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

module.exports = router;
