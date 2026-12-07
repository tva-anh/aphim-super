/**
 * routes/community.routes.js
 * Public Community Hub API — Real Comments, Most Active, Most Favorited, Hot Genres
 */
const express = require('express');
const router = express.Router();
const {
    getCommunityHubData,
    warmCommunityHubCache
} = require('../lib/communityHub.service');

// Gentle background warmup after server boot (.unref() so test scripts exit cleanly)
const warmupTimer = setTimeout(() => {
    warmCommunityHubCache();
}, 3500);
if (typeof warmupTimer.unref === 'function') {
    warmupTimer.unref();
}

/**
 * GET /api/community/hub
 * Query: ?expanded=1 (returns up to 15 items per ranking column; default 5 rankings / 12 comments)
 */
router.get('/hub', async (req, res) => {
    try {
        const rawExpanded = String(req.query.expanded || '').trim().toLowerCase();
        const expanded = rawExpanded === '1' || rawExpanded === 'true';

        const payload = await getCommunityHubData({ expanded });

        res.setHeader('X-API-Cache', payload.cacheStatus || 'MISS');
        res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=60, stale-while-revalidate=300');
        return res.json(payload);
    } catch (err) {
        console.error('[CommunityHub API] Error:', err.message);
        res.setHeader('Cache-Control', 'no-store');
        return res.status(500).json({
            success: false,
            message: 'Không thể tải dữ liệu cộng đồng lúc này.',
            data: {
                recentComments: [],
                mostActive: [],
                mostFavorited: [],
                hotGenres: [],
                statsSummary: {
                    totalComments: 0,
                    totalViews: 0,
                    totalFavorites: 0,
                    activeMovies: 0,
                    totalUsers: 0,
                    catalogMovies: 0
                }
            }
        });
    }
});

module.exports = router;
