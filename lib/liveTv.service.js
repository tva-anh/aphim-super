/**
 * lib/liveTv.service.js
 * Curated Direct-CORS Live TV Channel Service for APhim (/xem-tv & /api/live-tv)
 * - Mtime-cached JSON loader from data/tv_channels.json
 * - Strictly enforces HTTPS direct-CORS stream URLs (0% VPS bandwidth / zero proxy)
 * - Normalizes categories, counts, slug lookups, and public API payloads
 */

const fs = require('fs');
const path = require('path');

const TV_ASSET_VERSION = '20261219tv15';
const CHANNELS_FILE = path.join(__dirname, '..', 'data', 'tv_channels.json');

let _cache = null;
let _cachedMtimeMs = -1;

function normalizeSlug(raw) {
    return String(raw || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '');
}

function isSafeHttpsUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    try {
        const parsed = new URL(rawUrl.trim());
        return parsed.protocol === 'https:' && Boolean(parsed.hostname);
    } catch (_) {
        return false;
    }
}

function sanitizeStream(rawStream, index) {
    if (!rawStream || typeof rawStream !== 'object') return null;
    const url = String(rawStream.url || '').trim();
    if (!isSafeHttpsUrl(url)) return null;
    if (rawStream.directCors === false) return null;

    const priority = Number.isFinite(Number(rawStream.priority))
        ? Number(rawStream.priority)
        : (index + 1);
    const tier = Number.isFinite(Number(rawStream.tier)) ? Number(rawStream.tier) : 1;

    return {
        id: String(rawStream.id || (index === 0 ? 'primary' : `backup-${index}`)).trim(),
        label: String(rawStream.label || `Luồng ${index + 1}`).trim(),
        url,
        type: String(rawStream.type || 'hls').trim().toLowerCase(),
        tier,
        directCors: true,
        priority
    };
}

function sanitizeLogo(rawLogo, shortName) {
    const src = (rawLogo && typeof rawLogo === 'object') ? rawLogo : {};
    const type = src.type === 'vtv-badge' ? 'vtv-badge' : 'badge';
    return {
        type,
        code: String(src.code || shortName || 'TV').trim().slice(0, 12),
        from: String(src.from || '#1d4ed8').trim(),
        to: String(src.to || '#1e3a8a').trim(),
        accent: String(src.accent || '#fcd576').trim()
    };
}

function sanitizeChannel(raw, index, validCategoryIds) {
    if (!raw || typeof raw !== 'object') return null;
    if (raw.enabled === false) return null;

    const slug = normalizeSlug(raw.slug);
    if (!slug) return null;

    const rawStreams = Array.isArray(raw.streams) ? raw.streams : [];
    const streams = rawStreams
        .map((s, idx) => sanitizeStream(s, idx))
        .filter(Boolean)
        .sort((a, b) => a.priority - b.priority);

    if (streams.length === 0) return null;

    const sortOrder = Number.isFinite(Number(raw.sortOrder))
        ? Number(raw.sortOrder)
        : (index + 1);
    const shortName = String(raw.shortName || raw.name || slug.toUpperCase()).trim();
    const rawCat = String(raw.category || '').trim().toLowerCase();
    const category = validCategoryIds.has(rawCat) ? rawCat : (validCategoryIds.values().next().value || 'vtv');
    const targetDuration = Math.max(2, Math.min(20, Number(raw.targetDuration) || 4));
    const tags = Array.isArray(raw.tags)
        ? raw.tags.map((t) => String(t || '').trim().toLowerCase()).filter(Boolean)
        : [];

    return {
        slug,
        number: String(raw.number || String(sortOrder).padStart(2, '0')).trim(),
        name: String(raw.name || shortName).trim(),
        shortName,
        provider: String(raw.provider || '').trim(),
        category,
        kind: String(raw.kind || 'video').trim().toLowerCase(),
        tags,
        description: String(raw.description || `Xem trực tiếp kênh ${raw.name || shortName} Full HD miễn phí trên APhim.`).trim(),
        quality: String(raw.quality || '720p').trim(),
        targetDuration,
        featured: Boolean(raw.featured),
        enabled: true,
        sortOrder,
        logo: sanitizeLogo(raw.logo, shortName),
        streams
    };
}

function buildEmptyCatalog() {
    return {
        version: 1,
        updatedAt: new Date().toISOString(),
        categories: [],
        channels: [],
        bySlug: new Map()
    };
}

function loadCatalog() {
    let mtimeMs = 0;
    try {
        const stat = fs.statSync(CHANNELS_FILE);
        mtimeMs = stat ? stat.mtimeMs : 0;
    } catch (_) {
        if (_cache) return _cache;
        return buildEmptyCatalog();
    }

    if (_cache && mtimeMs === _cachedMtimeMs) {
        return _cache;
    }

    try {
        const rawText = fs.readFileSync(CHANNELS_FILE, 'utf8');
        const parsed = JSON.parse(rawText);

        const rawCategories = Array.isArray(parsed.categories) ? parsed.categories : [];
        const categories = rawCategories
            .filter((c) => c && c.id && c.name)
            .map((c, idx) => ({
                id: String(c.id).trim().toLowerCase(),
                name: String(c.name).trim(),
                slug: String(c.slug || c.id).trim().toLowerCase(),
                order: Number.isFinite(Number(c.order)) ? Number(c.order) : (idx + 1),
                count: 0
            }))
            .sort((a, b) => a.order - b.order);

        const validCategoryIds = new Set(categories.map((c) => c.id));
        const seenSlugs = new Set();
        const rawChannels = Array.isArray(parsed.channels) ? parsed.channels : [];
        const channels = [];

        for (let i = 0; i < rawChannels.length; i++) {
            const ch = sanitizeChannel(rawChannels[i], i, validCategoryIds);
            if (!ch || seenSlugs.has(ch.slug)) continue;
            seenSlugs.add(ch.slug);
            channels.push(ch);
        }

        channels.sort((a, b) => a.sortOrder - b.sortOrder);

        const countMap = new Map();
        const bySlug = new Map();
        for (const ch of channels) {
            bySlug.set(ch.slug, ch);
            countMap.set(ch.category, (countMap.get(ch.category) || 0) + 1);
        }

        const categoriesWithCounts = categories.map((c) => ({
            id: c.id,
            name: c.name,
            slug: c.slug,
            order: c.order,
            count: countMap.get(c.id) || 0
        }));

        _cache = {
            version: Number(parsed.version) || 1,
            updatedAt: String(parsed.updatedAt || new Date().toISOString()),
            categories: categoriesWithCounts,
            channels,
            bySlug
        };
        _cachedMtimeMs = mtimeMs;
        return _cache;
    } catch (err) {
        console.error('[LiveTV Service] Failed to load tv_channels.json:', err?.message || err);
        return _cache || buildEmptyCatalog();
    }
}

function getEnabledChannels() {
    return loadCatalog().channels;
}

function getCategoriesWithCounts() {
    return loadCatalog().categories;
}

function getChannelBySlug(rawSlug) {
    const clean = normalizeSlug(rawSlug);
    if (!clean) return null;
    return loadCatalog().bySlug.get(clean) || null;
}

function getDefaultChannel() {
    const catalog = loadCatalog();
    return catalog.bySlug.get('vtv1') || catalog.channels[0] || null;
}

function getPublicApiPayload() {
    const catalog = loadCatalog();
    return {
        success: true,
        version: catalog.version,
        updatedAt: catalog.updatedAt,
        assetVersion: TV_ASSET_VERSION,
        totalChannels: catalog.channels.length,
        categories: catalog.categories,
        channels: catalog.channels
    };
}

function getChannelApiPayload(rawSlug) {
    const channel = getChannelBySlug(rawSlug);
    if (!channel) return null;
    return {
        success: true,
        channel
    };
}

function invalidateCache() {
    _cache = null;
    _cachedMtimeMs = -1;
}

module.exports = {
    TV_ASSET_VERSION,
    loadCatalog,
    getEnabledChannels,
    getCategoriesWithCounts,
    getChannelBySlug,
    getDefaultChannel,
    getPublicApiPayload,
    getChannelApiPayload,
    invalidateCache
};
