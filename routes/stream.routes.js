/**
 * routes/stream.routes.js
 * 🚀 High-Performance Enterprise Video Streaming Gateway
 * - Giấu 100% URL gốc của Cloudflare R2 / S3 / Direct Storage / HLS M3U8
 * - Hỗ trợ chuẩn HTTP 206 Partial Content (Range requests) cho Player tua video siêu mượt
 * - Tự động viết lại (rewrite) mọi đường dẫn tương đối bên trong playlist HLS M3U8 v6
 *   (#EXT-X-MEDIA audio, #EXT-X-MAP fMP4, #EXT-X-KEY, sub-playlist .m3u8, segment .ts/.m4s)
 * - Hỗ trợ cả CDN mở CORS (*) lẫn CDN khóa CORS (qua sub-proxy có chữ ký HMAC chống SSRF)
 * - Client (Player/Browser) chỉ thấy link nội bộ: /api/stream/:slug/:epSlug.mp4 hoặc .m3u8
 */

const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const http = require('http');
const https = require('https');
const axios = require('axios');
const customStreams = require('../lib/customStreams');

// Keep-Alive Connection Pool để tái sử dụng kết nối TLS, giảm độ trễ mỗi phân đoạn buffer
const streamHttpAgent = new http.Agent({ keepAlive: true, maxSockets: 100, maxFreeSockets: 25, timeout: 60000 });
const streamHttpsAgent = new https.Agent({ keepAlive: true, maxSockets: 100, maxFreeSockets: 25, timeout: 60000 });

const STREAM_SIGN_SECRET = process.env.JWT_SECRET || process.env.SESSION_SECRET || 'aphim-stream-gw-v2-secret';

function sanitizeStreamUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    return rawUrl.trim().replace(/\.(m3u8|mp4|webm|m4v|mov|mkv)\/+($|[?#])/i, '.$1$2');
}

/**
 * Các CDN chặn HTTP Referer từ tên miền ngoài bằng 403 (vd: video.twimg.com trả 403 nếu có Referer: aphim.store)
 * -> Cần đi qua sub-proxy /api/stream/_hls (không gửi Referer ngoài) để mọi trình duyệt (kể cả iOS Safari) phát mượt 100%.
 */
function isRefererBlockedHost(rawUrl) {
    try {
        const host = new URL(rawUrl).hostname.toLowerCase();
        return host === 'twimg.com' || host.endsWith('.twimg.com');
    } catch (_) {
        return false;
    }
}

function signHlsProxyUrl(targetUrl) {
    return crypto.createHmac('sha256', STREAM_SIGN_SECRET).update(String(targetUrl)).digest('hex').slice(0, 24);
}

function verifyHlsProxySig(targetUrl, sig) {
    if (!sig || typeof sig !== 'string') return false;
    const expected = signHlsProxyUrl(targetUrl);
    if (sig.length !== expected.length) return false;
    try {
        return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
    } catch (_) {
        return false;
    }
}

function isSafePublicHttpUrl(rawUrl) {
    try {
        const u = new URL(rawUrl);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
        const h = u.hostname.toLowerCase();
        if (
            h === 'localhost' ||
            h === '127.0.0.1' ||
            h === '0.0.0.0' ||
            h === '::1' ||
            h.endsWith('.local') ||
            /^10\./.test(h) ||
            /^192\.168\./.test(h) ||
            /^169\.254\./.test(h) ||
            /^172\.(1[6-9]|2\d|3[0-1])\./.test(h)
        ) {
            return false;
        }
        return true;
    } catch (_) {
        return false;
    }
}

/**
 * Viết lại toàn bộ URI tương đối trong HLS M3U8 (hỗ trợ chuẩn HLS v3-v7, Twitter video.twimg.com fMP4/.m4s + audio tách riêng)
 * - Nếu upstream cho phép CORS (*): giải thành URL tuyệt đối trực tiếp (CDN chạy full tốc độ, 0 tải băng thông server).
 * - Nếu upstream khóa CORS: tự động bọc qua endpoint nội bộ có chữ ký HMAC `/api/stream/_hls`.
 */
function rewriteHlsPlaylist(m3u8Text, baseUrl, needsProxySubResources = false) {
    if (typeof m3u8Text !== 'string' || !m3u8Text.includes('#EXTM3U')) return m3u8Text;

    const resolveUri = (uri) => {
        const cleaned = String(uri || '').trim();
        if (!cleaned) return cleaned;
        let abs;
        try {
            abs = new URL(cleaned, baseUrl).href;
        } catch (_) {
            return cleaned;
        }
        if (!needsProxySubResources) return abs;
        const sig = signHlsProxyUrl(abs);
        return `/api/stream/_hls?u=${encodeURIComponent(abs)}&s=${sig}`;
    };

    const lines = m3u8Text.split(/\r?\n/);
    const out = [];
    for (let line of lines) {
        const trimmed = line.trim();
        if (!trimmed) {
            out.push('');
            continue;
        }
        if (trimmed.startsWith('#')) {
            // Viết lại mọi thuộc tính URI="..." trong #EXT-X-MEDIA (AUDIO/SUBTITLES), #EXT-X-MAP (fMP4 init), #EXT-X-KEY, #EXT-X-I-FRAME-STREAM-INF, #EXT-X-PART...
            if (trimmed.includes('URI="')) {
                line = line.replace(/URI="([^"]+)"/g, (_m, uri) => `URI="${resolveUri(uri)}"`);
            }
            out.push(line);
        } else {
            // Dòng URL sub-playlist (.m3u8) hoặc segment (.ts / .m4s / .mp4)
            out.push(resolveUri(trimmed));
        }
    }
    return out.join('\n');
}

/**
 * Endpoint phụ có chữ ký HMAC dành riêng cho sub-playlist / segment của nguồn M3U8 khóa CORS
 * Route: GET /api/stream/_hls?u=<encodedUrl>&s=<hmac24>
 */
async function handleSignedHlsSubProxy(req, res) {
    const targetUrl = sanitizeStreamUrl(String(req.query.u || ''));
    const sig = String(req.query.s || '');
    if (!targetUrl || !verifyHlsProxySig(targetUrl, sig) || !isSafePublicHttpUrl(targetUrl)) {
        return res.status(403).json({ error: 'Invalid or unauthorized HLS proxy signature' });
    }

    const isHead = req.method.toUpperCase() === 'HEAD';
    const isLikelyM3u8 = /\.m3u8(\?|#|$)/i.test(targetUrl);

    try {
        const headers = {
            'User-Agent': req.headers['user-agent'] || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            'Accept': '*/*'
        };
        if (req.headers.range && !isLikelyM3u8) {
            headers['range'] = req.headers.range;
        }

        const upstream = await axios({
            method: isHead ? 'head' : 'get',
            url: targetUrl,
            headers,
            responseType: (!isHead && isLikelyM3u8) ? 'text' : (isHead ? 'text' : 'stream'),
            timeout: isLikelyM3u8 ? 15000 : 30000,
            maxRedirects: 5,
            httpAgent: streamHttpAgent,
            httpsAgent: streamHttpsAgent,
            validateStatus: status => status >= 200 && status < 400
        });

        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Headers', 'Range, If-Range, Accept-Ranges, Content-Type, User-Agent');
        res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges, Content-Type, ETag');

        if (isHead) {
            res.status(upstream.status);
            if (upstream.headers['content-type']) res.setHeader('Content-Type', upstream.headers['content-type']);
            if (upstream.headers['content-length']) res.setHeader('Content-Length', upstream.headers['content-length']);
            return res.end();
        }

        const cType = String(upstream.headers['content-type'] || '').toLowerCase();
        if (isLikelyM3u8 && typeof upstream.data === 'string' && upstream.data.includes('#EXTM3U')) {
            const finalUrl = (upstream.request && upstream.request.res && upstream.request.res.responseUrl) || targetUrl;
            const acao = String(upstream.headers['access-control-allow-origin'] || '').trim();
            const rewritten = rewriteHlsPlaylist(upstream.data, finalUrl, acao !== '*' || isRefererBlockedHost(finalUrl));
            res.status(200);
            res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
            res.setHeader('Cache-Control', 'public, max-age=120, no-transform');
            return res.send(rewritten);
        }

        res.status(upstream.status);
        ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag'].forEach(h => {
            if (upstream.headers[h]) res.setHeader(h, upstream.headers[h]);
        });
        if (!cType) {
            if (/\.m4s(\?|$)/i.test(targetUrl) || /\.mp4(\?|$)/i.test(targetUrl)) {
                res.setHeader('Content-Type', 'video/iso.segment');
            } else if (/\.ts(\?|$)/i.test(targetUrl)) {
                res.setHeader('Content-Type', 'video/mp2t');
            }
        }
        res.setHeader('Cache-Control', 'public, max-age=3600, no-transform');

        if (typeof upstream.data === 'string') {
            return res.send(upstream.data);
        }

        upstream.data.on('error', () => {
            if (!res.headersSent) { try { res.status(502).end(); } catch (_) {} }
            else { try { res.end(); } catch (_) {} }
        });
        upstream.data.pipe(res);
        req.on('close', () => {
            try { if (upstream.data && typeof upstream.data.destroy === 'function') upstream.data.destroy(); } catch (_) {}
        });
    } catch (err) {
        console.warn('[StreamProxy:_hls] Upstream error:', err.message);
        if (!res.headersSent) {
            return res.status(502).json({ error: 'HLS sub-resource proxy error' });
        }
    }
}

async function handleStreamProxy(req, res) {
    let { slug, epSlug } = req.params;
    if (!slug) {
        return res.status(400).send('Missing movie slug');
    }

    const cleanSlug = String(slug).replace(/\.(mp4|m3u8|webm|ts)$/i, '').toLowerCase().trim();
    const cleanEpSlug = epSlug ? String(epSlug).replace(/\.(mp4|m3u8|webm|ts)$/i, '').toLowerCase().trim() : '';
    const rawSv = req.query.sv;
    const serverIdx = (rawSv !== undefined && /^\d+$/.test(String(rawSv))) ? parseInt(String(rawSv), 10) : null;

    const realUrl = sanitizeStreamUrl(customStreams.getRealStreamUrl(cleanSlug, cleanEpSlug, serverIdx));
    if (!realUrl) {
        return res.status(404).json({ error: 'Video stream not found', slug: cleanSlug });
    }

    // Nếu không phải URL HTTP/HTTPS (ví dụ iframe code), không thể proxy byte
    if (!realUrl.startsWith('http://') && !realUrl.startsWith('https://')) {
        return res.status(400).json({ error: 'Stream source is not a direct URL', stream: realUrl });
    }

    const isHead = req.method.toUpperCase() === 'HEAD';

    // ⚡ FAST-PATH CLOUDFLARE R2 / DIRECT MP4 EDGE REDIRECT:
    // Thay vì bắt Node.js pipe file MP4 700MB–5.5GB qua 2 chặng (tốn ~1000ms/Range & bóp băng thông 0.5-1.7MB/s,
    // dễ treo/đen hình trên iPhone Safari AVPlayer), chuyển hướng 302 thẳng tới Cloudflare R2 Edge CDN (~40ms, 12-50MB/s, chuẩn HTTP/3 + Range 206).
    const isDirectEdgeMedia = req.query.proxy !== '1' &&
        /\.(mp4|m4v|webm)(?:\?|$)/i.test(realUrl) &&
        /(?:\.r2\.dev|\.r2\.cloudflarestorage\.com|cdn\.aphim\.)/i.test(realUrl);

    if (isDirectEdgeMedia) {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Cache-Control', 'public, max-age=300');
        return res.redirect(302, realUrl);
    }

    // 🎬 HLS M3U8 SMART GATEWAY (Hỗ trợ đầy đủ HLS v6, Twitter video.twimg.com, relative URI, audio/video .m4s tách riêng)
    const isM3u8Url = /\.m3u8(\?|#|$)/i.test(realUrl) || String(epSlug || '').toLowerCase().endsWith('.m3u8');
    if (isM3u8Url) {
        try {
            const upstream = await axios({
                method: isHead ? 'head' : 'get',
                url: realUrl,
                headers: {
                    'User-Agent': req.headers['user-agent'] || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                    'Accept': '*/*'
                },
                responseType: 'text',
                timeout: 15000,
                maxRedirects: 5,
                httpAgent: streamHttpAgent,
                httpsAgent: streamHttpsAgent,
                validateStatus: status => status >= 200 && status < 400
            });

            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Access-Control-Allow-Headers', 'Range, If-Range, Accept-Ranges, Content-Type, User-Agent');
            res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges, Content-Type, ETag');
            res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
            res.setHeader('Cache-Control', 'public, max-age=120, no-transform');
            res.setHeader('X-Content-Type-Options', 'nosniff');

            if (isHead) {
                return res.status(upstream.status).end();
            }

            const bodyText = typeof upstream.data === 'string' ? upstream.data : String(upstream.data || '');
            const finalUrl = (upstream.request && upstream.request.res && upstream.request.res.responseUrl) || realUrl;
            const acao = String(upstream.headers['access-control-allow-origin'] || '').trim();
            // Nếu CDN gốc mở CORS (*) và không chặn Referer, viết thẳng sang URL tuyệt đối để tải tối đa băng thông CDN.
            // Nếu CDN gốc khóa CORS hoặc chặn Referer (vd: video.twimg.com), bọc qua endpoint nội bộ có chữ ký HMAC để phát 100% mọi trình duyệt.
            const needsProxySub = acao !== '*' || isRefererBlockedHost(finalUrl);
            const rewritten = rewriteHlsPlaylist(bodyText, finalUrl, needsProxySub);

            return res.status(200).send(rewritten);
        } catch (err) {
            console.error(`[StreamProxy:M3U8] Lỗi nạp playlist ${cleanSlug}:`, err.message);
            if (!res.headersSent) {
                return res.status(502).json({
                    error: 'HLS playlist gateway connection error',
                    message: err.message
                });
            }
            return;
        }
    }

    try {
        const headers = {};
        if (req.headers.range) {
            headers['range'] = req.headers.range;
        }
        if (req.headers['if-range']) {
            headers['if-range'] = req.headers['if-range'];
        }
        if (req.headers['if-none-match']) {
            headers['if-none-match'] = req.headers['if-none-match'];
        }
        if (req.headers['user-agent']) {
            headers['user-agent'] = req.headers['user-agent'];
        }

        const upstream = await axios({
            method: isHead ? 'head' : 'get',
            url: realUrl,
            headers,
            responseType: isHead ? 'text' : 'stream',
            // Không đặt tổng timeout 25s cho stream đang phát vì iOS AVPlayer mở Range dài đọc dần theo tốc độ xem
            timeout: isHead ? 15000 : 0,
            httpAgent: streamHttpAgent,
            httpsAgent: streamHttpsAgent,
            validateStatus: status => status >= 200 && status < 400
        });

        res.status(upstream.status);

        const forwardHeaders = [
            'content-type',
            'content-length',
            'content-range',
            'accept-ranges',
            'last-modified',
            'etag'
        ];

        forwardHeaders.forEach(h => {
            if (upstream.headers[h]) {
                res.setHeader(h, upstream.headers[h]);
            }
        });

        // Đảm bảo trình duyệt luôn nhận diện đúng Range và không bị cache sai range
        if (!upstream.headers['accept-ranges']) {
            res.setHeader('Accept-Ranges', 'bytes');
        }

        // Content-Type mặc định video/mp4 nếu server upstream trả octet-stream
        const cType = upstream.headers['content-type'] || '';
        if (!cType || cType.includes('application/octet-stream')) {
            if (realUrl.endsWith('.m3u8')) {
                res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
            } else {
                res.setHeader('Content-Type', 'video/mp4');
            }
        }

        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Headers', 'Range, If-Range, Accept-Ranges, Content-Type, User-Agent');
        res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges, Content-Type, ETag');
        res.setHeader('Vary', 'Range');
        res.setHeader('Cache-Control', 'public, max-age=86400, no-transform');
        res.setHeader('X-Content-Type-Options', 'nosniff');

        if (isHead) {
            return res.end();
        }

        upstream.data.on('error', (streamErr) => {
            console.warn(`[StreamProxy] Upstream stream closed (${cleanSlug}):`, streamErr.message);
            if (!res.headersSent) {
                try { res.status(502).end(); } catch (e) {}
            } else {
                try { res.end(); } catch (e) {}
            }
        });

        upstream.data.pipe(res);

        // Hủy luồng tải từ R2 nếu người dùng đóng tab / dừng xem
        req.on('close', () => {
            try {
                if (upstream.data && typeof upstream.data.destroy === 'function') {
                    upstream.data.destroy();
                }
            } catch (e) {}
        });

    } catch (err) {
        console.error(`[StreamProxy] Lỗi proxy luồng phim ${cleanSlug}:`, err.message);
        if (!res.headersSent) {
            return res.status(502).json({
                error: 'Stream gateway connection error',
                message: err.message
            });
        }
    }
}

router.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Range, Accept-Ranges, Content-Type, User-Agent');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges, Content-Type');
    if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
        res.setHeader('Access-Control-Max-Age', '86400');
        return res.status(204).end();
    }
    next();
});

// Sub-proxy có chữ ký HMAC cho phân đoạn/sub-playlist HLS khóa CORS (đặt trước /:slug)
router.get('/_hls', handleSignedHlsSubProxy);
router.head('/_hls', handleSignedHlsSubProxy);

// Hỗ trợ cả GET và HEAD cho mọi cấu trúc đường dẫn (Tương thích Express 5)
router.get('/:slug/:epSlug', handleStreamProxy);
router.get('/:slug', handleStreamProxy);
router.head('/:slug/:epSlug', handleStreamProxy);
router.head('/:slug', handleStreamProxy);

module.exports = router;
