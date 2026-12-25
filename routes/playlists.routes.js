/**
 * routes/playlists.routes.js
 * Danh sách phát tự tạo của user (MongoDB Playlist SSOT)
 */
const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth.middleware');
const Playlist = require('../models/Playlist');

const MAX_PLAYLISTS = 50;
const MAX_MOVIES_PER_PLAYLIST = 200;

function extractMovieSlug(item) {
    if (!item) return '';
    if (typeof item === 'string') return item.trim().toLowerCase();
    if (typeof item === 'object') {
        return String(item.slug || item.id || '').trim().toLowerCase();
    }
    return '';
}

function safeDate(val) {
    const d = val ? new Date(val) : null;
    return (d && !Number.isNaN(d.getTime())) ? d : new Date();
}

function normalizeMovieEntry(item, fallbackSlug) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return fallbackSlug;
    const clean = { slug: fallbackSlug };
    const copyStr = (k, max = 300) => {
        if (typeof item[k] === 'string' && item[k].trim()) clean[k] = item[k].trim().slice(0, max);
    };
    copyStr('name', 200);
    copyStr('origin_name', 200);
    copyStr('thumb_url', 500);
    copyStr('poster_url', 500);
    copyStr('quality', 60);
    copyStr('lang', 60);
    copyStr('episode_current', 60);
    copyStr('addedAt', 40);
    if (item.year !== undefined && item.year !== null && item.year !== '') {
        clean.year = item.year;
    }
    return clean;
}

function normalizePlaylistsForSchema(rawPlaylists) {
    if (!Array.isArray(rawPlaylists)) return [];
    const seenIds = new Set();
    const out = [];

    for (let i = 0; i < rawPlaylists.length && out.length < MAX_PLAYLISTS; i++) {
        const pl = rawPlaylists[i];
        if (!pl || typeof pl !== 'object' || Array.isArray(pl)) continue;

        const rawId = String(pl.id || '').trim().slice(0, 120);
        const rawName = String(pl.name || '').trim().slice(0, 160);
        if (!rawId && !rawName) continue;

        const id = rawId || `pl_${Date.now()}_${i}`;
        if (seenIds.has(id)) continue;
        seenIds.add(id);

        const name = rawName || 'Danh sách phát';
        const description = typeof pl.description === 'string' ? pl.description.trim().slice(0, 500) : '';
        const seenMovies = new Set();
        const movies = [];
        if (Array.isArray(pl.movies)) {
            for (const m of pl.movies) {
                const slug = extractMovieSlug(m);
                if (!slug || seenMovies.has(slug)) continue;
                seenMovies.add(slug);
                movies.push(normalizeMovieEntry(m, slug));
                if (movies.length >= MAX_MOVIES_PER_PLAYLIST) break;
            }
        }

        out.push({
            id,
            name,
            description,
            movies,
            created_at: safeDate(pl.created_at || pl.createdAt)
        });
    }

    return out;
}

// ── GET /api/playlists ───────────────────────────────────────────────────────
router.get('/', requireAuth, async (req, res) => {
    try {
        const userId = String(req.user.id);
        const doc = await Playlist.findOne({ user_id: userId }).lean();
        if (doc) {
            return res.json({
                success: true,
                data: Array.isArray(doc.playlists) ? doc.playlists : []
            });
        }

        // Read-only legacy fallback chỉ khi document MongoDB chưa tồn tại
        const fallback = Array.isArray(req.user?.user_metadata?.playlists)
            ? req.user.user_metadata.playlists
            : [];
        return res.json({
            success: true,
            data: fallback
        });
    } catch (err) {
        console.error('[Playlists] GET error:', err.message);
        return res.status(500).json({ success: false, message: 'Lỗi server khi tải danh sách phát.' });
    }
});

// ── PUT /api/playlists ───────────────────────────────────────────────────────
router.put('/', requireAuth, async (req, res) => {
    try {
        const rawPlaylists = req.body?.playlists;
        if (!Array.isArray(rawPlaylists)) {
            return res.status(400).json({
                success: false,
                message: 'Dữ liệu playlists phải là một mảng.'
            });
        }

        const userId = String(req.user.id);
        const normalized = normalizePlaylistsForSchema(rawPlaylists);

        const saved = await Playlist.findOneAndUpdate(
            { user_id: userId },
            { $set: { playlists: normalized, updated_at: new Date() } },
            { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
        ).lean();

        return res.json({
            success: true,
            data: Array.isArray(saved?.playlists) ? saved.playlists : normalized
        });
    } catch (err) {
        console.error('[Playlists] PUT error:', err.message);
        return res.status(500).json({ success: false, message: 'Lỗi server khi lưu danh sách phát.' });
    }
});

module.exports = router;
