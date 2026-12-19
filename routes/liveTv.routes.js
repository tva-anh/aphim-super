/**
 * routes/liveTv.routes.js
 * APhim Live TV SSR Pages (/xem-tv, /xem-tv/:channelSlug) & Public JSON API (/api/live-tv/*)
 * Strictly isolated from Smart TV (/api/tv/*) and 0% VPS bandwidth (Direct Browser-to-CDN HLS).
 */

const express = require('express');
const liveTvService = require('../lib/liveTv.service');

const pageRouter = express.Router();
const apiRouter = express.Router();

const SITE_CANONICAL = 'https://aphim.store';
const DEFAULT_OG_IMAGE = `${SITE_CANONICAL}/android-chrome-512x512.png`;
const TV_ASSET_VERSION = liveTvService.TV_ASSET_VERSION || '20261219tv17';

let _liveTvLogosMod = null;
function getLiveTvLogosModule() {
    if (_liveTvLogosMod) return _liveTvLogosMod;
    try {
        const mod = require('../public/js/live-tv-logos.js');
        if (mod && typeof mod.renderSvg === 'function') {
            _liveTvLogosMod = mod;
            return _liveTvLogosMod;
        }
    } catch (_) {
        return null;
    }
    return null;
}

function escapeLogoHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function renderTvLogoSvg(channelOrSlug, variant) {
    const mod = getLiveTvLogosModule();
    if (mod && typeof mod.renderSvg === 'function') {
        try {
            const svg = mod.renderSvg(channelOrSlug, variant || 'tile');
            if (svg && typeof svg === 'string') return svg;
        } catch (_) {}
    }
    const ch = (channelOrSlug && typeof channelOrSlug === 'object')
        ? channelOrSlug
        : liveTvService.getChannelBySlug(channelOrSlug);
    const label = escapeLogoHtml((ch && (ch.shortName || (ch.logo && ch.logo.code) || ch.name)) || String(channelOrSlug || 'TV'));
    const safeVariant = escapeLogoHtml(variant || 'tile');
    return `<span class="tv-brand-fallback tv-brand-fallback--${safeVariant}">${label}</span>`;
}

function getTvLogoAccent(channelOrSlug) {
    const slug = (channelOrSlug && typeof channelOrSlug === 'object') ? channelOrSlug.slug : String(channelOrSlug || '');
    const mod = getLiveTvLogosModule();
    if (mod && typeof mod.getAccentColor === 'function') {
        try {
            const c = mod.getAccentColor(slug);
            if (c) return c;
        } catch (_) {}
    }
    const ch = (channelOrSlug && typeof channelOrSlug === 'object')
        ? channelOrSlug
        : liveTvService.getChannelBySlug(slug);
    return (ch && ch.logo && (ch.logo.from || ch.logo.accent)) || '#e11d48';
}

function setPublicEdgeCache(res, { browserSec = 60, edgeSec = 300, swrSec = 600 } = {}) {
    res.setHeader('Cache-Control', `public, max-age=${browserSec}, s-maxage=${edgeSec}, stale-while-revalidate=${swrSec}`);
    res.setHeader('CDN-Cache-Control', `public, max-age=${edgeSec}, stale-while-revalidate=${swrSec}`);
    res.setHeader('Cloudflare-CDN-Cache-Control', `public, max-age=${edgeSec}, stale-while-revalidate=${swrSec}`);
    res.setHeader('Vary', 'Accept-Encoding');
}

function safeSerializeForScript(obj) {
    return JSON.stringify(obj)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
}

function buildLiveTvSeo({ channel, isChannelDeepLink, isNotFound, totalChannels }) {
    const chName = channel ? channel.name : 'VTV1 HD';
    const chShort = channel ? channel.shortName : 'VTV1';
    const chSlug = channel ? channel.slug : 'vtv1';
    const chDesc = channel ? channel.description : 'Xem truyền hình trực tuyến miễn phí Full HD tốc độ cao trên APhim.';
    const uploadDateIso = new Date(Date.now() + 7 * 3600 * 1000).toISOString().replace(/\.\d{3}Z$/, '+07:00');

    if (isNotFound) {
        return {
            title: 'Không Tìm Thấy Kênh TV - Xem TV Trực Tuyến | APhim',
            metaDescription: `Kênh truyền hình bạn tìm không tồn tại hoặc đã thay đổi. Chọn ngay ${totalChannels} kênh VTV, HTV, THVL, SCTV trực tiếp miễn phí tại APhim.`,
            metaKeywords: 'xem tv truc tuyen, xem vtv1, xem vtv3, htv7, thvl1, truyen hinh truc tiep, aphim',
            canonicalUrl: `${SITE_CANONICAL}/xem-tv`,
            ogImage: DEFAULT_OG_IMAGE,
            ogType: 'website',
            noindex: true,
            schemaData: {
                '@context': 'https://schema.org',
                '@type': 'BreadcrumbList',
                'itemListElement': [
                    { '@type': 'ListItem', 'position': 1, 'name': 'Trang Chủ', 'item': `${SITE_CANONICAL}/` },
                    { '@type': 'ListItem', 'position': 2, 'name': 'Xem TV Trực Tuyến', 'item': `${SITE_CANONICAL}/xem-tv` }
                ]
            }
        };
    }

    if (isChannelDeepLink && channel) {
        const canonicalUrl = `${SITE_CANONICAL}/xem-tv/${encodeURIComponent(chSlug)}`;
        const title = `Xem ${chName} Trực Tiếp HD Không Giật Lag - APhim`;
        const metaDescription = `Xem trực tiếp kênh ${chName} (${chShort}) trực tuyến chất lượng ${channel.quality || 'HD'} miễn phí, không quảng cáo làm phiền. ${chDesc}`.slice(0, 158);
        const metaKeywords = [
            `xem ${chShort.toLowerCase()}`,
            `${chName.toLowerCase()} truc tiep`,
            `xem tv ${chShort.toLowerCase()}`,
            'xem tv truc tuyen',
            'truyen hinh truc tiep',
            'aphim'
        ].concat(Array.isArray(channel.tags) ? channel.tags : []).join(', ');

        const schemaData = {
            '@context': 'https://schema.org',
            '@graph': [
                {
                    '@type': 'BroadcastChannel',
                    'name': chName,
                    'alternateName': chShort,
                    'broadcastChannelId': chSlug,
                    'inBroadcastLineup': {
                        '@type': 'CableOrSatelliteService',
                        'name': 'APhim Live TV'
                    },
                    'url': canonicalUrl,
                    'description': chDesc
                },
                {
                    '@type': 'VideoObject',
                    'name': `Phát trực tiếp ${chName} - APhim Live TV`,
                    'description': metaDescription,
                    'thumbnailUrl': [DEFAULT_OG_IMAGE],
                    'uploadDate': uploadDateIso,
                    'inLanguage': 'vi-VN',
                    'isLiveBroadcast': true,
                    'publication': {
                        '@type': 'BroadcastEvent',
                        'isLiveBroadcast': true,
                        'startDate': uploadDateIso
                    },
                    'embedUrl': canonicalUrl
                },
                {
                    '@type': 'BreadcrumbList',
                    'itemListElement': [
                        { '@type': 'ListItem', 'position': 1, 'name': 'Trang Chủ', 'item': `${SITE_CANONICAL}/` },
                        { '@type': 'ListItem', 'position': 2, 'name': 'Xem TV Trực Tuyến', 'item': `${SITE_CANONICAL}/xem-tv` },
                        { '@type': 'ListItem', 'position': 3, 'name': chName, 'item': canonicalUrl }
                    ]
                }
            ]
        };

        return {
            title,
            metaDescription,
            metaKeywords,
            canonicalUrl,
            ogImage: DEFAULT_OG_IMAGE,
            ogType: 'video.other',
            noindex: false,
            schemaData
        };
    }

    const canonicalUrl = `${SITE_CANONICAL}/xem-tv`;
    const title = `Xem TV Trực Tuyến HD Miễn Phí (${totalChannels} Kênh VTV, HTV, THVL) - APhim`;
    const metaDescription = `Xem TV trực tuyến miễn phí ${totalChannels} kênh truyền hình HD mượt mà: VTV1, VTV3, VTV5, VTV Cần Thơ, HTV7, HTV9, THVL1, Phim SCTV, Đài Địa Phương và Quốc Tế 24/7 tại APhim.`;
    const metaKeywords = 'xem tv truc tuyen, xem vtv1, xem vtv3, vtv can tho, htv7, htv9, thvl1, sctv9, sctv14, truyen hinh truc tiep mien phi, live tv viet nam, aphim';

    const schemaData = {
        '@context': 'https://schema.org',
        '@graph': [
            {
                '@type': 'CollectionPage',
                'name': 'Xem TV Trực Tuyến Miễn Phí HD - APhim',
                'description': metaDescription,
                'url': canonicalUrl,
                'inLanguage': 'vi-VN'
            },
            {
                '@type': 'BroadcastChannel',
                'name': chName,
                'broadcastChannelId': chSlug,
                'url': `${SITE_CANONICAL}/xem-tv/${encodeURIComponent(chSlug)}`,
                'description': chDesc
            },
            {
                '@type': 'VideoObject',
                'name': `Xem TV Trực Tuyến - ${chName} | APhim`,
                'description': metaDescription,
                'thumbnailUrl': [DEFAULT_OG_IMAGE],
                'uploadDate': uploadDateIso,
                'inLanguage': 'vi-VN',
                'isLiveBroadcast': true,
                'publication': {
                    '@type': 'BroadcastEvent',
                    'isLiveBroadcast': true,
                    'startDate': uploadDateIso
                }
            },
            {
                '@type': 'BreadcrumbList',
                'itemListElement': [
                    { '@type': 'ListItem', 'position': 1, 'name': 'Trang Chủ', 'item': `${SITE_CANONICAL}/` },
                    { '@type': 'ListItem', 'position': 2, 'name': 'Xem TV Trực Tuyến', 'item': canonicalUrl }
                ]
            }
        ]
    };

    return {
        title,
        metaDescription,
        metaKeywords,
        canonicalUrl,
        ogImage: DEFAULT_OG_IMAGE,
        ogType: 'website',
        noindex: false,
        schemaData
    };
}

function renderLiveTvPage(req, res, { requestedSlug = '', isDeepLinkRequest = false } = {}) {
    const categories = liveTvService.getCategoriesWithCounts();
    const channels = liveTvService.getEnabledChannels();
    const defaultChannel = liveTvService.getDefaultChannel();

    let initialChannel = defaultChannel;
    let isNotFound = false;
    let isChannelDeepLink = false;

    if (isDeepLinkRequest) {
        const matched = liveTvService.getChannelBySlug(requestedSlug);
        if (matched) {
            initialChannel = matched;
            isChannelDeepLink = true;
        } else {
            isNotFound = true;
            initialChannel = defaultChannel;
        }
    }

    const totalChannels = channels.length;
    const seo = buildLiveTvSeo({
        channel: initialChannel,
        isChannelDeepLink,
        isNotFound,
        totalChannels
    });

    const initialSlug = initialChannel ? initialChannel.slug : '';
    const liveTvBootstrapJson = safeSerializeForScript({
        initialSlug,
        isChannelDeepLink,
        isNotFound,
        requestedSlug: String(requestedSlug || ''),
        categories,
        channels
    });

    if (isNotFound) {
        res.status(404);
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        res.setHeader('Cache-Control', 'public, max-age=60');
        res.setHeader('Vary', 'Accept-Encoding');
    } else {
        setPublicEdgeCache(res, { browserSec: 60, edgeSec: 300, swrSec: 600 });
    }

    return res.render('xem-tv', {
        title: seo.title,
        metaDescription: seo.metaDescription,
        metaKeywords: seo.metaKeywords,
        canonicalUrl: seo.canonicalUrl,
        ogImage: seo.ogImage,
        ogType: seo.ogType,
        schemaData: seo.schemaData,
        noindex: seo.noindex,
        activePage: 'xem-tv',
        bodyPageClass: 'page-live-tv',
        tvAssetVersion: TV_ASSET_VERSION,
        isNotFound,
        requestedSlug: String(requestedSlug || ''),
        isChannelDeepLink,
        categories,
        channels,
        initialChannel,
        totalChannels,
        liveTvBootstrapJson,
        renderTvLogoSvg,
        getTvLogoAccent,
        initialGlowColor: getTvLogoAccent(initialChannel)
    });
}

// =======================================================
// PAGE ROUTES (mounted at /xem-tv)
// =======================================================
pageRouter.get('/', (req, res) => {
    return renderLiveTvPage(req, res, { requestedSlug: '', isDeepLinkRequest: false });
});

pageRouter.get('/:channelSlug', (req, res) => {
    const rawSlug = String(req.params.channelSlug || '').trim();
    return renderLiveTvPage(req, res, { requestedSlug: rawSlug, isDeepLinkRequest: true });
});

// =======================================================
// PUBLIC JSON API ROUTES (mounted at /api/live-tv)
// =======================================================
apiRouter.get('/channels', (req, res) => {
    setPublicEdgeCache(res, { browserSec: 60, edgeSec: 300, swrSec: 600 });
    return res.json(liveTvService.getPublicApiPayload());
});

apiRouter.get('/channels/:slug', (req, res) => {
    const payload = liveTvService.getChannelApiPayload(req.params.slug);
    if (!payload) {
        res.setHeader('Cache-Control', 'public, max-age=60');
        return res.status(404).json({
            success: false,
            error: 'Channel not found'
        });
    }
    setPublicEdgeCache(res, { browserSec: 60, edgeSec: 300, swrSec: 600 });
    return res.json(payload);
});

module.exports = {
    pageRouter,
    apiRouter,
    TV_ASSET_VERSION
};
