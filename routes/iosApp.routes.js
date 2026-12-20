/**
 * routes/iosApp.routes.js
 * Tạo và phục vụ hồ sơ cấu hình Apple iOS Web Clip (.mobileconfig) cho APhim.
 * Cho phép cài biểu tượng APhim lên màn hình chính iPhone / iPad ở chế độ toàn màn hình (Standalone)
 * cho cả tên miền production lẫn IP mạng Wi-Fi LAN nội bộ khi kiểm thử trực tiếp trên điện thoại.
 */

const express = require('express');
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const { mongoose } = require('../lib/mongodb');
const { supabaseAdmin, createStatelessSupabaseClient } = require('../lib/supabase');
const { requireAuth, invalidateAuthTokenCache } = require('../middleware/auth.middleware');
const IosHandoffSession = require('../models/IosHandoffSession');
const Gamification = require('../models/Gamification');
const authRoutes = require('./auth.routes');

const router = express.Router();

const HANDOFF_TICKET_RE = /^[A-Za-z0-9_-]{32,96}$/;
const HANDOFF_TTL_MS = 30 * 60 * 1000; // 30 phút
const MAX_MEM_HANDOFFS = 500;
const _memHandoffs = new Map(); // Fallback khi MongoDB tạm ngắt kết nối

const iosHandoffLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Quá nhiều yêu cầu đồng bộ đăng nhập iOS, vui lòng thử lại sau.' }
});

function hashHandoffTicket(ticket) {
    return crypto.createHash('sha256').update(String(ticket || '')).digest('hex');
}

function pruneMemHandoffs(now = Date.now()) {
    for (const [key, val] of _memHandoffs.entries()) {
        if (!val || val.status !== 'pending' || (now - val.createdAt) >= HANDOFF_TTL_MS) {
            _memHandoffs.delete(key);
        }
    }
    while (_memHandoffs.size > MAX_MEM_HANDOFFS) {
        const oldestKey = _memHandoffs.keys().next().value;
        if (oldestKey === undefined) break;
        _memHandoffs.delete(oldestKey);
    }
}

function sanitizeHandoffTicket(raw) {
    const clean = String(raw || '').trim();
    return HANDOFF_TICKET_RE.test(clean) ? clean : '';
}

const DEFAULT_PUBLIC_ORIGIN = 'https://aphim.store';
const PUBLIC_SITE_HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*aphim\.(?:store|io\.vn)$/;
const STRICT_HOST_PORT_RE = /^([a-z0-9.-]+)(?::(\d{1,5}))?$/;
const APPLE_TOUCH_ICON_PATH = path.join(__dirname, '..', 'public', 'apple-touch-icon.png');

let CACHED_APPLE_ICON_BASE64 = '';
try {
    if (fs.existsSync(APPLE_TOUCH_ICON_PATH)) {
        const iconBuffer = fs.readFileSync(APPLE_TOUCH_ICON_PATH);
        if (Buffer.isBuffer(iconBuffer) && iconBuffer.length > 0) {
            CACHED_APPLE_ICON_BASE64 = iconBuffer.toString('base64');
        }
    }
} catch (err) {
    console.warn('[iosApp.routes] Không thể đọc public/apple-touch-icon.png:', err?.message || err);
}

function isValidPrivateLanIpv4(hostname) {
    const clean = String(hostname || '').trim();
    if (!clean || !net.isIPv4(clean)) return false;
    const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(clean);
    if (!match) return false;
    const octets = match.slice(1).map((part) => Number(part));
    if (octets.some((n, idx) => !Number.isInteger(n) || n < 0 || n > 255 || String(n) !== match[idx + 1])) {
        return false;
    }
    const [a, b] = octets;
    return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

function getPrimaryLanIpv4() {
    let ifaces;
    try {
        ifaces = os.networkInterfaces();
    } catch (_) {
        return '';
    }
    if (!ifaces || typeof ifaces !== 'object') return '';

    let bestAddress = '';
    let bestScore = -Infinity;

    for (const [ifName, entries] of Object.entries(ifaces)) {
        if (!Array.isArray(entries)) continue;
        const lowerName = String(ifName || '').toLowerCase();
        let ifaceScore = 0;

        if (/^(wi-?fi|wlan|ethernet|en0|eth0)/.test(lowerName) || /wi-?fi|ethernet/.test(lowerName)) {
            ifaceScore += 50;
        }
        if (/(vethernet|wsl|docker|vmware|virtualbox|vbox|hyper-v|tailscale|zerotier|hamachi|bluetooth|npcap|loopback|tun|tap)/.test(lowerName)) {
            ifaceScore -= 100;
        }

        for (const item of entries) {
            if (!item || item.internal) continue;
            const isIpv4 = item.family === 'IPv4' || item.family === 4;
            if (!isIpv4 || !isValidPrivateLanIpv4(item.address)) continue;

            let addrScore = ifaceScore;
            if (item.address.startsWith('192.168.')) addrScore += 20;
            else if (item.address.startsWith('10.')) addrScore += 10;
            else addrScore += 5;

            if (addrScore > bestScore) {
                bestScore = addrScore;
                bestAddress = item.address;
            }
        }
    }

    return bestAddress;
}

function classifyWhitelistedOrigin(hostOnly, portStr, rawProto) {
    const portNum = portStr ? parseInt(portStr, 10) : 0;
    if (portStr && (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535)) {
        return null;
    }

    if (hostOnly === 'localhost' || hostOnly === '127.0.0.1' || isValidPrivateLanIpv4(hostOnly)) {
        const cleanProto = String(rawProto || 'http').split(',')[0].trim().toLowerCase();
        const proto = cleanProto === 'https' ? 'https' : 'http';
        const includePort = Boolean(portStr) && !((proto === 'http' && portNum === 80) || (proto === 'https' && portNum === 443));
        return {
            origin: `${proto}://${hostOnly}${includePort ? ':' + portNum : ''}`,
            hostOnly,
            port: includePort ? String(portNum) : '',
            isLocal: hostOnly === 'localhost' || hostOnly === '127.0.0.1',
            isLan: isValidPrivateLanIpv4(hostOnly),
            isProdDomain: false
        };
    }

    if (PUBLIC_SITE_HOST_RE.test(hostOnly) && (!portStr || portNum === 443)) {
        return {
            origin: `https://${hostOnly}`,
            hostOnly,
            port: '',
            isLocal: false,
            isLan: false,
            isProdDomain: true
        };
    }

    return null;
}

function parseWhitelistedOriginString(rawOrigin) {
    const raw = String(rawOrigin || '').trim();
    if (!raw || raw.length > 256) return null;

    let parsed;
    try {
        parsed = new URL(raw);
    } catch (_) {
        return null;
    }

    if (parsed.username || parsed.password) return null;
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if ((parsed.pathname && parsed.pathname !== '/') || parsed.search || parsed.hash) return null;

    const hostOnly = String(parsed.hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
    return classifyWhitelistedOrigin(hostOnly, parsed.port || '', parsed.protocol.slice(0, -1));
}

function parseWhitelistedHostHeader(rawHost, rawProto) {
    const cleanHost = String(rawHost || '').split(',')[0].trim().toLowerCase();
    if (!cleanHost || cleanHost.length > 255) return null;

    const match = STRICT_HOST_PORT_RE.exec(cleanHost);
    if (!match) return null;

    return classifyWhitelistedOrigin(match[1], match[2] || '', rawProto);
}

function resolveWebClipOriginInfo(req, { allowQueryOrigin = false } = {}) {
    if (allowQueryOrigin && req?.query?.origin) {
        const fromQuery = parseWhitelistedOriginString(req.query.origin);
        if (fromQuery) return fromQuery;
    }

    const rawProto = req?.headers?.['x-forwarded-proto'] || req?.protocol || 'http';
    const rawForwardedHost = String(req?.headers?.['x-forwarded-host'] || '').split(',')[0].trim();
    if (rawForwardedHost) {
        const fromForwarded = parseWhitelistedHostHeader(rawForwardedHost, rawProto);
        if (fromForwarded) return fromForwarded;
    }

    const rawHeaderHost = String((req?.get ? req.get('host') : req?.headers?.host) || '').trim();
    if (rawHeaderHost) {
        const fromHost = parseWhitelistedHostHeader(rawHeaderHost, rawProto);
        if (fromHost) return fromHost;
    }

    return {
        origin: DEFAULT_PUBLIC_ORIGIN,
        hostOnly: 'aphim.store',
        port: '',
        isLocal: false,
        isLan: false,
        isProdDomain: true
    };
}

function escapeXml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function deterministicUuid(seed) {
    const bytes = crypto.createHash('sha256').update(String(seed)).digest().subarray(0, 16);
    bytes[6] = (bytes[6] & 0x0f) | 0x50;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = bytes.toString('hex').toUpperCase();
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function buildMobileConfigXml(origin, handoffTicket = '') {
    const cleanOrigin = String(origin || DEFAULT_PUBLIC_ORIGIN).replace(/\/+$/, '');
    const safeTicket = sanitizeHandoffTicket(handoffTicket);
    // Dùng hash fragment (#ios_login=...) để mã tạm không bao giờ lọt vào access log hoặc Referer
    const targetUrl = safeTicket ? `${cleanOrigin}/#ios_login=${safeTicket}` : `${cleanOrigin}/`;

    let hostKey = 'aphim-store';
    try {
        const parsed = new URL(cleanOrigin);
        hostKey = parsed.host.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'aphim-store';
    } catch (_) {}

    const profileIdentifier = `store.aphim.profile.${hostKey}`;
    const webClipIdentifier = `store.aphim.webclip.${hostKey}`;
    const profileUuid = deterministicUuid(`aphim:ios-profile:v1:${cleanOrigin}`);
    const webClipUuid = deterministicUuid(`aphim:ios-webclip:v1:${cleanOrigin}`);

    const iconEntry = CACHED_APPLE_ICON_BASE64
        ? `\n            <key>Icon</key>\n            <data>${CACHED_APPLE_ICON_BASE64}</data>`
        : '';

    return [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
        '<plist version="1.0">',
        '<dict>',
        '    <key>PayloadContent</key>',
        '    <array>',
        '        <dict>',
        '            <key>FullScreen</key>',
        '            <true/>' + iconEntry,
        '            <key>IgnoreManifestScope</key>',
        '            <false/>',
        '            <key>IsRemovable</key>',
        '            <true/>',
        '            <key>Label</key>',
        '            <string>APhim</string>',
        '            <key>PayloadDescription</key>',
        '            <string>Lối tắt ứng dụng APhim (aphim.store) — Xem phim 4K Vietsub, Thuyết minh toàn màn hình trên iPhone và iPad.</string>',
        '            <key>PayloadDisplayName</key>',
        '            <string>APhim - Xem Phim 4K</string>',
        '            <key>PayloadIdentifier</key>',
        `            <string>${escapeXml(webClipIdentifier)}</string>`,
        '            <key>PayloadOrganization</key>',
        '            <string>APhim · aphim.store</string>',
        '            <key>PayloadType</key>',
        '            <string>com.apple.webClip.managed</string>',
        '            <key>PayloadUUID</key>',
        `            <string>${escapeXml(webClipUuid)}</string>`,
        '            <key>PayloadVersion</key>',
        '            <integer>1</integer>',
        '            <key>Precomposed</key>',
        '            <true/>',
        '            <key>URL</key>',
        `            <string>${escapeXml(targetUrl)}</string>`,
        '        </dict>',
        '    </array>',
        '    <key>PayloadDescription</key>',
        '    <string>Cài biểu tượng APhim (aphim.store) lên Màn hình chính để xem Phim Bộ, Phim Lẻ &amp; Chiếu Rạp 4K Vietsub, Thuyết minh, Lồng tiếng toàn màn hình — tự đồng bộ tủ phim và lịch sử xem.</string>',
        '    <key>PayloadDisplayName</key>',
        '    <string>APhim - Xem Phim 4K</string>',
        '    <key>PayloadIdentifier</key>',
        `    <string>${escapeXml(profileIdentifier)}</string>`,
        '    <key>PayloadOrganization</key>',
        '    <string>APhim · aphim.store</string>',
        '    <key>PayloadRemovalDisallowed</key>',
        '    <false/>',
        '    <key>PayloadType</key>',
        '    <string>Configuration</string>',
        '    <key>PayloadUUID</key>',
        `    <string>${escapeXml(profileUuid)}</string>`,
        '    <key>PayloadVersion</key>',
        '    <integer>1</integer>',
        '</dict>',
        '</plist>',
        ''
    ].join('\n');
}

router.post('/api/ios-app/create-handoff', iosHandoffLimiter, requireAuth, async (req, res) => {
    try {
        res.setHeader('Cache-Control', 'no-store');
        const userId = String(req.user?.id || '').trim();
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Vui lòng đăng nhập trước.' });
        }
        if (req.user?.profile?.is_blocked) {
            return res.status(403).json({ success: false, code: 'ACCOUNT_BLOCKED', message: 'Tài khoản đang bị khóa.' });
        }

        let email = String(req.user?.email || '').trim().toLowerCase();
        if (!email) {
            const { data: userRes } = await Promise.resolve(supabaseAdmin.auth.admin.getUserById(userId)).catch(() => ({ data: null }));
            email = String(userRes?.user?.email || '').trim().toLowerCase();
        }
        if (!email) {
            return res.status(400).json({ success: false, message: 'Không tìm thấy email của tài khoản hiện tại.' });
        }

        const ticket = crypto.randomBytes(32).toString('base64url');
        const ticketHash = hashHandoffTicket(ticket);
        const now = Date.now();

        if (mongoose.connection && mongoose.connection.readyState === 1) {
            await IosHandoffSession.create({
                ticket_hash: ticketHash,
                user_id: userId,
                email,
                status: 'pending',
                created_at: new Date(now)
            });
        } else {
            pruneMemHandoffs(now);
            _memHandoffs.set(ticketHash, {
                ticket_hash: ticketHash,
                user_id: userId,
                email,
                status: 'pending',
                createdAt: now
            });
        }

        return res.status(200).json({
            success: true,
            handoff: ticket,
            expiresIn: Math.floor(HANDOFF_TTL_MS / 1000),
            profileUrl: `/tai-app/aphim-ios.mobileconfig?handoff=${encodeURIComponent(ticket)}`
        });
    } catch (err) {
        console.error('[iosApp.routes] create-handoff error:', err?.message || err);
        return res.status(500).json({ success: false, message: 'Không thể tạo mã đồng bộ đăng nhập.' });
    }
});

router.post('/api/ios-app/claim-handoff', iosHandoffLimiter, async (req, res) => {
    try {
        res.setHeader('Cache-Control', 'no-store');
        const ticket = sanitizeHandoffTicket(req.body?.ticket || req.body?.handoff);
        if (!ticket) {
            return res.status(400).json({ success: false, code: 'INVALID_TICKET', message: 'Mã đồng bộ không hợp lệ.' });
        }

        const ticketHash = hashHandoffTicket(ticket);
        const now = Date.now();
        let record = null;

        if (mongoose.connection && mongoose.connection.readyState === 1) {
            const consumed = await IosHandoffSession.findOneAndUpdate(
                { ticket_hash: ticketHash, status: 'pending' },
                { $set: { status: 'consumed' } },
                { returnDocument: 'after' }
            ).lean();
            if (consumed) {
                const createdMs = consumed.created_at ? new Date(consumed.created_at).getTime() : 0;
                if (!createdMs || (now - createdMs) <= HANDOFF_TTL_MS) {
                    record = consumed;
                }
            }
        }

        if (!record) {
            const mem = _memHandoffs.get(ticketHash);
            if (mem && mem.status === 'pending' && (now - mem.createdAt) <= HANDOFF_TTL_MS) {
                mem.status = 'consumed';
                _memHandoffs.delete(ticketHash);
                record = mem;
            }
        }

        if (!record || !record.email || !record.user_id) {
            return res.status(410).json({ success: false, code: 'TICKET_EXPIRED', message: 'Mã đồng bộ đã sử dụng hoặc hết hạn.' });
        }

        // Kiểm tra trạng thái khóa tài khoản & lấy thông tin mới nhất trước khi cấp phiên độc lập
        // Dùng .then(r => r, err => ...) vì PostgrestBuilder của Supabase là thenable (không có .catch trực tiếp)
        const [profileRes, subRes, mongoDoc] = await Promise.all([
            supabaseAdmin.from('profiles').select('*').eq('id', record.user_id).maybeSingle().then(r => r, () => ({ data: null })),
            supabaseAdmin
                .from('vip_subscriptions')
                .select('*')
                .eq('user_id', record.user_id)
                .eq('status', 'active')
                .gt('expires_at', new Date(now).toISOString())
                .order('expires_at', { ascending: false })
                .limit(1)
                .maybeSingle()
                .then(r => r, () => ({ data: null })),
            Gamification.findOne({ user_id: record.user_id }).lean().catch(() => null)
        ]);

        const profile = profileRes?.data || null;
        if (profile?.is_blocked) {
            invalidateAuthTokenCache(record.user_id);
            return res.status(403).json({ success: false, code: 'ACCOUNT_BLOCKED', message: 'Tài khoản đang bị khóa.' });
        }

        // Cấp phiên Supabase MỚI ĐỘC LẬP (KHÔNG dùng chung refresh_token với Safari để tránh đá phiên nhau!)
        const { data: linkData, error: linkErr } = await supabaseAdmin.auth.admin.generateLink({
            type: 'magiclink',
            email: record.email
        });
        const hashedToken = linkData?.properties?.hashed_token;
        if (linkErr || !hashedToken) {
            console.error('[iosApp.routes] generateLink failed:', linkErr?.message || 'missing hashed_token');
            return res.status(500).json({ success: false, message: 'Không thể khởi tạo phiên đăng nhập mới.' });
        }

        const statelessClient = createStatelessSupabaseClient();
        const { data: otpData, error: otpErr } = await statelessClient.auth.verifyOtp({
            token_hash: hashedToken,
            type: 'magiclink'
        });
        if (otpErr || !otpData?.session || !otpData?.user) {
            console.error('[iosApp.routes] verifyOtp failed:', otpErr?.message || 'missing session');
            return res.status(500).json({ success: false, message: 'Không thể xác nhận phiên đăng nhập mới.' });
        }

        // Bảo vệ phòng hờ nếu ID không khớp email
        if (String(otpData.user.id) !== String(record.user_id)) {
            console.error('[iosApp.routes] user_id mismatch on handoff claim');
            return res.status(403).json({ success: false, code: 'USER_MISMATCH', message: 'Phiên đăng nhập không khớp.' });
        }

        const buildUserResponse = authRoutes?._internal?.buildUserResponse;
        const buildSessionExpiryFields = authRoutes?._internal?.buildSessionExpiryFields;
        const { expiresIn, expiresAt } = buildSessionExpiryFields
            ? buildSessionExpiryFields(otpData.session)
            : {
                expiresIn: Number(otpData.session.expires_in) || 3600,
                expiresAt: otpData.session.expires_at ? Number(otpData.session.expires_at) * 1000 : (now + 3600 * 1000)
            };

        const subscription = subRes?.data || null;
        let userPayload;
        if (buildUserResponse) {
            const mergedProfile = profile ? { ...profile } : {
                id: otpData.user.id,
                name: otpData.user.user_metadata?.name || record.email.split('@')[0]
            };
            if (mongoDoc) {
                if (mongoDoc.xu != null) mergedProfile.xu = mongoDoc.xu;
                if (mongoDoc.xp != null) mergedProfile.xp = mongoDoc.xp;
                if (mongoDoc.level != null) mergedProfile.level = mongoDoc.level;
                mergedProfile.streak_current = mongoDoc.streak_current || 0;
                mergedProfile.streak_last_claimed = mongoDoc.streak_last_claimed || '';
            }
            userPayload = buildUserResponse(otpData.user, mergedProfile, subscription, mongoDoc);
        } else {
            userPayload = {
                id: otpData.user.id,
                email: otpData.user.email,
                name: profile?.name || otpData.user.user_metadata?.name || record.email.split('@')[0],
                avatar: profile?.avatar_url || otpData.user.user_metadata?.avatar_url || ''
            };
        }

        return res.status(200).json({
            success: true,
            token: otpData.session.access_token,
            refresh_token: otpData.session.refresh_token,
            expiresIn,
            expiresAt,
            user: userPayload
        });
    } catch (err) {
        console.error('[iosApp.routes] claim-handoff error:', err?.message || err);
        return res.status(500).json({ success: false, message: 'Lỗi server khi đồng bộ đăng nhập.' });
    }
});

router.get('/tai-app/aphim-ios.mobileconfig', (req, res) => {
    const originInfo = resolveWebClipOriginInfo(req, { allowQueryOrigin: true });
    const handoffTicket = sanitizeHandoffTicket(req.query?.handoff);
    const xml = buildMobileConfigXml(originInfo.origin, handoffTicket);

    res.setHeader('Content-Type', 'application/x-apple-aspen-config; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="APhim-iOS.mobileconfig"');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('CDN-Cache-Control', 'no-store');
    res.setHeader('Cloudflare-CDN-Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');

    return res.status(200).send(xml);
});

router.isValidPrivateLanIpv4 = isValidPrivateLanIpv4;
router.getPrimaryLanIpv4 = getPrimaryLanIpv4;
router.resolveWebClipOriginInfo = resolveWebClipOriginInfo;
router.buildMobileConfigXml = buildMobileConfigXml;

module.exports = router;
