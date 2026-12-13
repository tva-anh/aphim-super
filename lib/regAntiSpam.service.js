/**
 * lib/regAntiSpam.service.js
 * Hệ thống Chống Spam Đăng Ký theo IP & Thiết Bị + Phân Tích Mục Đích Hành Vi (Behavioral Intent Intelligence)
 *
 * Kiến trúc 3 collection MongoDB độc lập (RegistrationEvent, RegistrationAlert, RegistrationPolicy)
 * + RAM cache 30s cho Policy giúp kiểm tra pre-register < 1ms và không bao giờ làm sập luồng đăng ký khi DB chậm.
 */
const { mongoose } = require('./mongodb');
const RegistrationEvent  = require('../models/RegistrationEvent');
const RegistrationAlert  = require('../models/RegistrationAlert');
const RegistrationPolicy = require('../models/RegistrationPolicy');
const Gamification       = require('../models/Gamification');
const Comment            = require('../models/Comment');
const WatchHistory       = require('../models/WatchHistory');
const SecurityLog        = require('../models/SecurityLog');

const DEFAULT_POLICY = RegistrationPolicy.DEFAULT_POLICY || {
    max_accounts_per_ip_24h: 3,
    max_accounts_per_device_24h: 2,
    alert_threshold_ip: 3,
    alert_threshold_device: 2,
    burst_window_minutes: 10,
    burst_threshold: 3,
    action_mode: 'soft_limit'
};

const POLICY_CACHE_TTL_MS     = 30 * 1000;
const HISTORICAL_SCAN_TTL_MS  = 60 * 1000;
const PRE_REG_QUERY_TIMEOUT   = 3500;
const MAX_ALERT_ACCOUNTS      = 100;
const DAY_MS                  = 24 * 60 * 60 * 1000;
const THIRTY_DAYS_MS          = 30 * DAY_MS;

const VALID_ACTION_MODES = new Set(['alert_only', 'soft_limit', 'strict_block']);
const VALID_ALERT_STATUS = new Set(['open', 'resolved', 'dismissed']);

const TEMP_MAIL_DOMAINS = new Set([
    'tempmail.com', 'temp-mail.org', 'temp-mail.io', 'tempmail.net', 'tempmailo.com', 'tempmail.plus',
    'mailinator.com', 'mailinator.net', 'mailinator.org',
    '10minutemail.com', '10minutemail.net', '10minutemail.org', '10minemail.com',
    'guerrillamail.com', 'guerrillamail.net', 'guerrillamail.org', 'guerrillamail.biz', 'guerrillamail.de', 'guerrillamailblock.com',
    'sharklasers.com', 'grr.la', 'pokemail.net', 'spam4.me',
    'yopmail.com', 'yopmail.fr', 'yopmail.net', 'cool.fr.nf', 'jetable.fr.nf',
    'trashmail.com', 'trashmail.net', 'trashmail.me', 'trashmail.org',
    'dispostable.com', 'maildrop.cc', 'getnada.com', 'nada.email', 'mohmal.com',
    'fakeinbox.com', 'burnermail.io', 'minuteinbox.com', 'emailondeck.com',
    'throwawaymail.com', 'tmpmail.org', 'tmpmail.net', 'moakt.com', 'moakt.ws',
    'dropmail.me', 'harakirimail.com', 'inboxbear.com', 'mailnesia.com',
    'spamgourmet.com', 'mytemp.email', 'tempr.email', 'crazymailing.com',
    'mailcatch.com', 'mail-temp.com', 'luxusmail.org', 'discard.email',
    '1secmail.com', '1secmail.org', '1secmail.net', 'mailto.plus',
    'fexpost.com', 'fexbox.org', 'inboxes.com', 'tmailor.com', 'mailtemp.net'
]);

const TEMP_MAIL_REGEX = /(?:^|\.)(?:temp-?mail|10min(?:ute)?mail|guerrillamail|yopmail|trashmail|throwawaymail|fakeinbox|mailinator|1secmail|tmpmail|dropmail|burnermail|sharklasers|maildrop|dispostable)/i;

const PROMO_COMMENT_REGEX = /(?:https?:\/\/|www\.|t\.me\/|telegram\.me\/|zalo\.me\/|bit\.ly\/|tinyurl\.com\/|linktr\.ee\/|\b(?:nha\s*cai|khuyen\s*mai\s*nap|nap\s*rut|cuoc\s*bong|link\s*tai\s*app|lien\s*he\s*tele|inbox\s*zalo|ban\s*acc|keo\s*thom|code\s*tan\s*thu)\b)/i;

// RAM Cache cho RegistrationPolicy (TTL 30s)
let _policyCache = null;
// Throttle cho quét cụm lịch sử từ SecurityLog (TTL 60s)
let _lastHistoricalScanTs = 0;

// ─────────────────────────────────────────────────────────────────────────────
// 1. Utility Helpers
// ─────────────────────────────────────────────────────────────────────────────

function isMongoReady() {
    return Boolean(mongoose && mongoose.connection && mongoose.connection.readyState === 1);
}

function normalizeIp(rawIp) {
    if (!rawIp || typeof rawIp !== 'string') return '';
    let ip = rawIp.split(',')[0].trim();
    if (!ip) return '';
    ip = ip.replace(/^\[|\]$/g, '');
    if (ip.toLowerCase().startsWith('::ffff:')) {
        ip = ip.slice(7);
    }
    // Strip :port on IPv4 (e.g., 1.2.3.4:54321)
    if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(ip)) {
        ip = ip.split(':')[0];
    }
    ip = ip.trim().toLowerCase();
    if (!ip || ip === 'unknown' || ip === 'null' || ip === 'undefined') return '';
    return ip.slice(0, 64);
}

function sanitizeDeviceToken(raw) {
    if (!raw || typeof raw !== 'string') return '';
    const cleaned = raw.replace(/[\x00-\x1f\x7f\s]+/g, '').trim();
    if (!cleaned || cleaned.toLowerCase() === 'unknown' || cleaned.toLowerCase() === 'null') return '';
    return cleaned.slice(0, 128);
}

function parseDeviceLabel(ua) {
    if (!ua || typeof ua !== 'string') return 'Trình duyệt không xác định';
    const s = ua.trim();
    if (!s) return 'Trình duyệt không xác định';

    let browser = 'Trình duyệt khác';
    if (/curl|python-requests|python-urllib|axios|node-fetch|postman|httpclient|scrapy|bot|spider|crawler|headlesschrome/i.test(s)) {
        browser = 'Bot / Script';
    } else if (/coc_coc_browser|coccoc/i.test(s)) {
        browser = 'Cốc Cốc';
    } else if (/EdgA?\/|EdgiOS\//i.test(s)) {
        browser = 'Edge';
    } else if (/OPR\/|Opera/i.test(s)) {
        browser = 'Opera';
    } else if (/SamsungBrowser\//i.test(s)) {
        browser = 'Samsung Internet';
    } else if (/Zalo/i.test(s)) {
        browser = 'Zalo App';
    } else if (/FBAN|FBAV/i.test(s)) {
        browser = 'Facebook App';
    } else if (/TikTok|BytedanceWebview/i.test(s)) {
        browser = 'TikTok App';
    } else if (/FxiOS\/|Firefox\//i.test(s)) {
        browser = 'Firefox';
    } else if (/CriOS\/|Chrome\//i.test(s)) {
        browser = 'Chrome';
    } else if (/Safari\//i.test(s)) {
        browser = 'Safari';
    }

    let os = 'Không rõ HĐH';
    if (/iPhone/i.test(s)) {
        os = 'iPhone';
    } else if (/iPad/i.test(s)) {
        os = 'iPad';
    } else if (/Android/i.test(s)) {
        os = 'Android';
    } else if (/Windows/i.test(s)) {
        os = 'Windows';
    } else if (/Macintosh|Mac OS X/i.test(s)) {
        os = 'macOS';
    } else if (/CrOS/i.test(s)) {
        os = 'ChromeOS';
    } else if (/Linux/i.test(s)) {
        os = 'Linux';
    }

    return `${browser} • ${os}`;
}

function escapeRegex(str) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripDiacriticsLower(text) {
    return String(text || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'd')
        .toLowerCase();
}

function normalizeCommentForCompare(text) {
    return stripDiacriticsLower(text)
        .replace(/https?:\/\/\S+/g, ' __url__ ')
        .replace(/[^a-z0-9\s_]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function buildTrigrams(str) {
    const s = String(str || '');
    const set = new Set();
    if (s.length < 3) {
        if (s) set.add(s);
        return set;
    }
    for (let i = 0; i <= s.length - 3; i++) {
        set.add(s.slice(i, i + 3));
    }
    return set;
}

function trigramSimilarity(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    const setA = buildTrigrams(a);
    const setB = buildTrigrams(b);
    if (!setA.size || !setB.size) return 0;
    let inter = 0;
    for (const g of setA) {
        if (setB.has(g)) inter++;
    }
    return inter / (setA.size + setB.size - inter);
}

function isDisposableEmail(email) {
    if (!email || typeof email !== 'string') return false;
    const parts = email.trim().toLowerCase().split('@');
    if (parts.length !== 2) return false;
    const domain = parts[1].trim();
    if (!domain) return false;
    if (TEMP_MAIL_DOMAINS.has(domain)) return true;
    return TEMP_MAIL_REGEX.test(domain);
}

function clampInt(val, min, max, fallback) {
    const n = parseInt(val, 10);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
}

function computeRiskLevel(score) {
    const s = Number(score) || 0;
    if (s >= 75) return 'critical';
    if (s >= 55) return 'high';
    if (s >= 30) return 'medium';
    return 'low';
}

function shortDeviceHash(hash) {
    const h = String(hash || '');
    if (h.length <= 14) return h;
    return `${h.slice(0, 8)}…${h.slice(-4)}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. Policy Cache & Configuration CRUD
// ─────────────────────────────────────────────────────────────────────────────

function invalidatePolicyCache() {
    _policyCache = null;
}

function buildPolicyCacheEntry(doc) {
    const mergedPolicy = {
        ...DEFAULT_POLICY,
        ...(doc && doc.policy ? doc.policy : {})
    };
    const blockedIps = Array.isArray(doc?.blocked_ips) ? doc.blocked_ips : [];
    const blockedDevices = Array.isArray(doc?.blocked_devices) ? doc.blocked_devices : [];
    const whitelistedIps = Array.isArray(doc?.whitelisted_ips) ? doc.whitelisted_ips : [];

    const blockedIpMap = new Map();
    for (const item of blockedIps) {
        const key = normalizeIp(item?.ip);
        if (key) blockedIpMap.set(key, item);
    }
    const blockedDeviceMap = new Map();
    for (const item of blockedDevices) {
        const key = sanitizeDeviceToken(item?.device_hash);
        if (key) blockedDeviceMap.set(key, item);
    }
    const whitelistIpMap = new Map();
    for (const item of whitelistedIps) {
        const key = normalizeIp(item?.ip);
        if (key) whitelistIpMap.set(key, item);
    }

    return {
        ts: Date.now(),
        doc: {
            _id: 'default',
            policy: mergedPolicy,
            blocked_ips: blockedIps,
            blocked_devices: blockedDevices,
            whitelisted_ips: whitelistedIps,
            updated_at: doc?.updated_at || new Date()
        },
        policy: mergedPolicy,
        blockedIpMap,
        blockedDeviceMap,
        whitelistIpMap
    };
}

async function getPolicyDoc({ forceRefresh = false } = {}) {
    if (!forceRefresh && _policyCache && (Date.now() - _policyCache.ts < POLICY_CACHE_TTL_MS)) {
        return _policyCache;
    }

    if (!isMongoReady()) {
        const fallback = buildPolicyCacheEntry(null);
        // Không giữ cache lâu nếu Mongo đang mất kết nối
        return fallback;
    }

    try {
        let doc = await RegistrationPolicy.findById('default').maxTimeMS(PRE_REG_QUERY_TIMEOUT).lean();
        if (!doc) {
            doc = await RegistrationPolicy.findOneAndUpdate(
                { _id: 'default' },
                {
                    $setOnInsert: {
                        _id: 'default',
                        policy: { ...DEFAULT_POLICY },
                        blocked_ips: [],
                        blocked_devices: [],
                        whitelisted_ips: []
                    }
                },
                { upsert: true, returnDocument: 'after' }
            ).maxTimeMS(PRE_REG_QUERY_TIMEOUT).lean();
        }
        _policyCache = buildPolicyCacheEntry(doc);
        return _policyCache;
    } catch (err) {
        console.warn('[RegAntiSpam] getPolicyDoc fallback warning:', err.message);
        if (_policyCache) return _policyCache;
        return buildPolicyCacheEntry(null);
    }
}

async function ensurePolicyDocExists() {
    if (!isMongoReady()) throw new Error('MongoDB chưa sẵn sàng.');
    await RegistrationPolicy.findOneAndUpdate(
        { _id: 'default' },
        {
            $setOnInsert: {
                _id: 'default',
                policy: { ...DEFAULT_POLICY },
                blocked_ips: [],
                blocked_devices: [],
                whitelisted_ips: []
            }
        },
        { upsert: true }
    );
}

async function updatePolicy(patch = {}, adminEmail = 'admin') {
    await ensurePolicyDocExists();
    const current = (await getPolicyDoc({ forceRefresh: true })).policy;

    const nextPolicy = {
        max_accounts_per_ip_24h:     patch.max_accounts_per_ip_24h     !== undefined ? clampInt(patch.max_accounts_per_ip_24h, 1, 100, current.max_accounts_per_ip_24h)         : current.max_accounts_per_ip_24h,
        max_accounts_per_device_24h: patch.max_accounts_per_device_24h !== undefined ? clampInt(patch.max_accounts_per_device_24h, 1, 100, current.max_accounts_per_device_24h) : current.max_accounts_per_device_24h,
        alert_threshold_ip:          patch.alert_threshold_ip          !== undefined ? clampInt(patch.alert_threshold_ip, 1, 100, current.alert_threshold_ip)                   : current.alert_threshold_ip,
        alert_threshold_device:      patch.alert_threshold_device      !== undefined ? clampInt(patch.alert_threshold_device, 1, 100, current.alert_threshold_device)           : current.alert_threshold_device,
        burst_window_minutes:        patch.burst_window_minutes        !== undefined ? clampInt(patch.burst_window_minutes, 1, 120, current.burst_window_minutes)               : current.burst_window_minutes,
        burst_threshold:             patch.burst_threshold             !== undefined ? clampInt(patch.burst_threshold, 2, 50, current.burst_threshold)                          : current.burst_threshold,
        action_mode:                 (patch.action_mode && VALID_ACTION_MODES.has(String(patch.action_mode))) ? String(patch.action_mode) : current.action_mode
    };

    const updated = await RegistrationPolicy.findByIdAndUpdate(
        'default',
        { $set: { policy: nextPolicy, updated_at: new Date() } },
        { returnDocument: 'after' }
    ).lean();

    invalidatePolicyCache();
    return {
        policy: updated?.policy || nextPolicy,
        updated_by: adminEmail,
        updated_at: updated?.updated_at || new Date()
    };
}

async function setBlockedIp({ ip, reason = '', adminEmail = 'admin', unblock = false } = {}) {
    const cleanIp = normalizeIp(ip);
    if (!cleanIp) throw new Error('Địa chỉ IP không hợp lệ.');
    await ensurePolicyDocExists();

    // Luôn gỡ bản cũ trước để tránh trùng lặp
    await RegistrationPolicy.updateOne(
        { _id: 'default' },
        { $pull: { blocked_ips: { ip: cleanIp } }, $set: { updated_at: new Date() } }
    );

    if (!unblock) {
        // Nếu chặn IP thì gỡ khỏi whitelist để tránh mâu thuẫn chính sách
        await RegistrationPolicy.updateOne(
            { _id: 'default' },
            {
                $pull: { whitelisted_ips: { ip: cleanIp } },
                $push: {
                    blocked_ips: {
                        ip: cleanIp,
                        reason: String(reason || 'Chặn thủ công bởi Quản trị viên').trim().slice(0, 300),
                        blocked_by: String(adminEmail || 'admin').slice(0, 120),
                        blocked_at: new Date()
                    }
                },
                $set: { updated_at: new Date() }
            }
        );
    }

    invalidatePolicyCache();
    const fresh = await getPolicyDoc({ forceRefresh: true });
    return {
        ip: cleanIp,
        blocked: !unblock,
        blocked_ips: fresh.doc.blocked_ips,
        whitelisted_ips: fresh.doc.whitelisted_ips
    };
}

async function setBlockedDevice({ device_hash, label = '', reason = '', adminEmail = 'admin', unblock = false } = {}) {
    const cleanHash = sanitizeDeviceToken(device_hash);
    if (!cleanHash) throw new Error('Mã thiết bị (device_hash) không hợp lệ.');
    await ensurePolicyDocExists();

    await RegistrationPolicy.updateOne(
        { _id: 'default' },
        { $pull: { blocked_devices: { device_hash: cleanHash } }, $set: { updated_at: new Date() } }
    );

    if (!unblock) {
        await RegistrationPolicy.updateOne(
            { _id: 'default' },
            {
                $push: {
                    blocked_devices: {
                        device_hash: cleanHash,
                        label: String(label || '').trim().slice(0, 120),
                        reason: String(reason || 'Chặn thiết bị spam bởi Quản trị viên').trim().slice(0, 300),
                        blocked_by: String(adminEmail || 'admin').slice(0, 120),
                        blocked_at: new Date()
                    }
                },
                $set: { updated_at: new Date() }
            }
        );
    }

    invalidatePolicyCache();
    const fresh = await getPolicyDoc({ forceRefresh: true });
    return {
        device_hash: cleanHash,
        blocked: !unblock,
        blocked_devices: fresh.doc.blocked_devices
    };
}

async function setWhitelistIp({ ip, note = '', adminEmail = 'admin', remove = false } = {}) {
    const cleanIp = normalizeIp(ip);
    if (!cleanIp) throw new Error('Địa chỉ IP không hợp lệ.');
    await ensurePolicyDocExists();

    await RegistrationPolicy.updateOne(
        { _id: 'default' },
        { $pull: { whitelisted_ips: { ip: cleanIp } }, $set: { updated_at: new Date() } }
    );

    if (!remove) {
        // Đưa vào Whitelist đồng thời gỡ khỏi danh sách chặn IP
        await RegistrationPolicy.updateOne(
            { _id: 'default' },
            {
                $pull: { blocked_ips: { ip: cleanIp } },
                $push: {
                    whitelisted_ips: {
                        ip: cleanIp,
                        note: String(note || 'IP tin cậy / WiFi dùng chung').trim().slice(0, 300),
                        added_by: String(adminEmail || 'admin').slice(0, 120),
                        added_at: new Date()
                    }
                },
                $set: { updated_at: new Date() }
            }
        );
    }

    invalidatePolicyCache();
    const fresh = await getPolicyDoc({ forceRefresh: true });
    return {
        ip: cleanIp,
        whitelisted: !remove,
        whitelisted_ips: fresh.doc.whitelisted_ips,
        blocked_ips: fresh.doc.blocked_ips
    };
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. Pre-Register Evaluation & Blocked Attempt Tracking
// ─────────────────────────────────────────────────────────────────────────────

function buildDeviceMatchFilter(deviceId, deviceFp) {
    const clauses = [];
    if (deviceId) clauses.push({ device_id: deviceId });
    if (deviceFp) clauses.push({ device_fp: deviceFp });
    if (clauses.length === 0) return null;
    if (clauses.length === 1) return clauses[0];
    return { $or: clauses };
}

async function evaluatePreRegister({ ip, deviceId, deviceFp } = {}) {
    const cleanIp    = normalizeIp(ip);
    const cleanDevId = sanitizeDeviceToken(deviceId);
    const cleanDevFp = sanitizeDeviceToken(deviceFp);
    const counts     = { ip24h: 0, ip30d: 0, device24h: 0, device30d: 0 };

    const policyState = await getPolicyDoc();
    const { policy, blockedIpMap, blockedDeviceMap, whitelistIpMap } = policyState;

    // 1. Kiểm tra IP bị chặn cứng
    if (cleanIp && blockedIpMap.has(cleanIp)) {
        const entry = blockedIpMap.get(cleanIp);
        return {
            allowed: false,
            httpStatus: 403,
            code: 'IP_BLOCKED',
            reason: entry?.reason || `IP ${cleanIp} đang nằm trong danh sách chặn`,
            message: 'Địa chỉ mạng (IP) của bạn hiện đang bị hạn chế đăng ký tài khoản mới do phát hiện hoạt động bất thường. Vui lòng liên hệ hỗ trợ nếu đây là nhầm lẫn.',
            counts,
            isWhitelisted: false,
            mode: policy.action_mode
        };
    }

    // 2. Kiểm tra Thiết bị bị chặn (khớp deviceId HOẶC deviceFp)
    const matchedDevBlock = (cleanDevId && blockedDeviceMap.get(cleanDevId))
        || (cleanDevFp && blockedDeviceMap.get(cleanDevFp))
        || null;
    if (matchedDevBlock) {
        return {
            allowed: false,
            httpStatus: 403,
            code: 'DEVICE_BLOCKED',
            reason: matchedDevBlock.reason || 'Thiết bị đang nằm trong danh sách chặn',
            message: 'Thiết bị của bạn hiện đang bị hạn chế đăng ký tài khoản mới do phát hiện hành vi spam. Vui lòng đăng nhập tài khoản hiện có hoặc liên hệ hỗ trợ.',
            counts,
            isWhitelisted: Boolean(cleanIp && whitelistIpMap.has(cleanIp)),
            mode: policy.action_mode
        };
    }

    const isWhitelisted = Boolean(cleanIp && whitelistIpMap.has(cleanIp));

    // 3. Nếu MongoDB chưa kết nối -> fail-open an toàn (không bao giờ làm hỏng đăng ký)
    if (!isMongoReady()) {
        return {
            allowed: true,
            degraded: true,
            counts,
            isWhitelisted,
            mode: policy.action_mode
        };
    }

    // 4. Đếm số lượng đăng ký 24h và 30 ngày theo IP & Thiết bị
    const now      = Date.now();
    const since24h = new Date(now - DAY_MS);
    const since30d = new Date(now - THIRTY_DAYS_MS);
    const devFilter = buildDeviceMatchFilter(cleanDevId, cleanDevFp);

    try {
        const [ip24h, ip30d, device24h, device30d] = await Promise.all([
            cleanIp
                ? RegistrationEvent.countDocuments({ ip: cleanIp, created_at: { $gte: since24h } }).maxTimeMS(PRE_REG_QUERY_TIMEOUT)
                : Promise.resolve(0),
            cleanIp
                ? RegistrationEvent.countDocuments({ ip: cleanIp, created_at: { $gte: since30d } }).maxTimeMS(PRE_REG_QUERY_TIMEOUT)
                : Promise.resolve(0),
            devFilter
                ? RegistrationEvent.countDocuments({ ...devFilter, created_at: { $gte: since24h } }).maxTimeMS(PRE_REG_QUERY_TIMEOUT)
                : Promise.resolve(0),
            devFilter
                ? RegistrationEvent.countDocuments({ ...devFilter, created_at: { $gte: since30d } }).maxTimeMS(PRE_REG_QUERY_TIMEOUT)
                : Promise.resolve(0)
        ]);
        counts.ip24h = ip24h || 0;
        counts.ip30d = ip30d || 0;
        counts.device24h = device24h || 0;
        counts.device30d = device30d || 0;
    } catch (err) {
        console.warn('[RegAntiSpam] Pre-register count timeout/warn (fail-open):', err.message);
        return {
            allowed: true,
            degraded: true,
            counts,
            isWhitelisted,
            mode: policy.action_mode
        };
    }

    const mode      = policy.action_mode || 'soft_limit';
    const maxIp24h  = Number(policy.max_accounts_per_ip_24h) || DEFAULT_POLICY.max_accounts_per_ip_24h;
    const maxDev24h = Number(policy.max_accounts_per_device_24h) || DEFAULT_POLICY.max_accounts_per_device_24h;

    if (mode === 'alert_only') {
        return { allowed: true, counts, isWhitelisted, mode, policy };
    }

    // soft_limit & strict_block: giới hạn 24h theo thiết bị (luôn áp dụng) & theo IP (trừ whitelist)
    if (devFilter && counts.device24h >= maxDev24h) {
        return {
            allowed: false,
            httpStatus: 429,
            code: 'DEVICE_LIMIT_24H',
            reason: `Thiết bị đã đăng ký ${counts.device24h}/${maxDev24h} tài khoản trong 24 giờ`,
            message: `Thiết bị này đã đạt giới hạn đăng ký (${maxDev24h} tài khoản trong 24 giờ). Vui lòng đăng nhập tài khoản đã có hoặc thử lại sau 24 giờ.`,
            counts,
            isWhitelisted,
            mode
        };
    }

    if (!isWhitelisted && cleanIp && counts.ip24h >= maxIp24h) {
        return {
            allowed: false,
            httpStatus: 429,
            code: 'IP_LIMIT_24H',
            reason: `IP ${cleanIp} đã đăng ký ${counts.ip24h}/${maxIp24h} tài khoản trong 24 giờ`,
            message: `Mạng Internet của bạn đã đạt giới hạn tạo tài khoản mới (${maxIp24h} tài khoản/24 giờ). Vui lòng thử lại sau hoặc liên hệ hỗ trợ nếu đang dùng WiFi công cộng.`,
            counts,
            isWhitelisted,
            mode
        };
    }

    // strict_block: thêm trần cứng 30 ngày = 2x giới hạn 24h
    if (mode === 'strict_block') {
        const maxDev30d = maxDev24h * 2;
        const maxIp30d  = maxIp24h * 2;

        if (devFilter && counts.device30d >= maxDev30d) {
            return {
                allowed: false,
                httpStatus: 403,
                code: 'DEVICE_STRICT_LIMIT_30D',
                reason: `Thiết bị vượt giới hạn nghiêm ngặt 30 ngày (${counts.device30d}/${maxDev30d} TK)`,
                message: `Thiết bị này đã vượt quá số lượng tài khoản tối đa cho phép (${maxDev30d} tài khoản/30 ngày). Vui lòng sử dụng tài khoản hiện có.`,
                counts,
                isWhitelisted,
                mode
            };
        }

        if (!isWhitelisted && cleanIp && counts.ip30d >= maxIp30d) {
            return {
                allowed: false,
                httpStatus: 403,
                code: 'IP_STRICT_LIMIT_30D',
                reason: `IP ${cleanIp} vượt giới hạn nghiêm ngặt 30 ngày (${counts.ip30d}/${maxIp30d} TK)`,
                message: `Địa chỉ mạng này đã vượt giới hạn đăng ký nghiêm ngặt (${maxIp30d} tài khoản/30 ngày). Vui lòng liên hệ hỗ trợ nếu đây là mạng dùng chung.`,
                counts,
                isWhitelisted,
                mode
            };
        }
    }

    return { allowed: true, counts, isWhitelisted, mode, policy };
}

async function recordBlockedAttempt({ ip, deviceId, deviceFp, email, userAgent, reason, code } = {}) {
    if (!isMongoReady()) return null;

    const cleanIp    = normalizeIp(ip);
    const cleanDevId = sanitizeDeviceToken(deviceId);
    const cleanDevFp = sanitizeDeviceToken(deviceFp);
    const cleanEmail = String(email || 'unknown@blocked').trim().toLowerCase();
    const label      = parseDeviceLabel(userAgent);
    const note       = `[${code || 'REG_BLOCKED'}] ${reason || 'Chặn đăng ký do vượt giới hạn chống spam'}`;

    try {
        await SecurityLog.create({
            user_id: '',
            email: cleanEmail,
            action: 'register_blocked',
            ip_address: cleanIp || 'Unknown',
            user_agent: String(userAgent || '').slice(0, 400),
            status: 'blocked',
            note
        });
    } catch (err) {
        console.warn('[RegAntiSpam] SecurityLog register_blocked warn:', err.message);
    }

    try {
        const isDeviceCode = String(code || '').startsWith('DEVICE_');
        const deviceKey = cleanDevId || cleanDevFp;
        const clusterType = (isDeviceCode && deviceKey) ? 'device' : (cleanIp ? 'ip' : (deviceKey ? 'device' : null));
        if (!clusterType) return null;

        const clusterKey = clusterType === 'device' ? `device:${deviceKey}` : `ip:${cleanIp}`;
        const existing = await RegistrationAlert.findOne({ cluster_key: clusterKey });

        if (existing) {
            const update = {
                $inc: { blocked_attempts: 1 },
                $set: { last_triggered_at: new Date() }
            };
            if (existing.status !== 'open') {
                update.$set.status = 'open';
                update.$set.resolved_at = null;
                update.$set.resolved_by = '';
            }
            return await RegistrationAlert.findByIdAndUpdate(existing._id, update, { returnDocument: 'after' }).lean();
        }

        // Nếu chưa có alert cho cụm này -> gom event hiện có (nếu có) và tạo alert mở mới
        const events = await gatherClusterEvents({
            type: clusterType,
            ip: cleanIp,
            deviceId: cleanDevId,
            deviceFp: cleanDevFp
        });
        const now = Date.now();
        const accounts24h = events.filter(ev => (now - new Date(ev.registered_at || ev.created_at || 0).getTime()) <= DAY_MS).length;
        const isHardBlock = code === 'IP_BLOCKED' || code === 'DEVICE_BLOCKED';

        let analysis = null;
        if (events.length >= 2) {
            analysis = await analyzeClusterIntent({ events });
        }

        const riskScore = Math.max(analysis ? analysis.risk_score : 0, isHardBlock ? 85 : 65);
        const purposes  = analysis && analysis.suspected_purposes.length
            ? Array.from(new Set([...analysis.suspected_purposes, 'Cố tình vượt giới hạn đăng ký']))
            : ['Cố tình vượt giới hạn đăng ký'];
        const evidenceTags = analysis ? [...analysis.evidence_tags] : [];
        evidenceTags.push(`Đã tự động chặn nỗ lực đăng ký (${code || 'LIMIT'}) với email ${cleanEmail}`);

        return await RegistrationAlert.findOneAndUpdate(
            { cluster_key: clusterKey },
            {
                $inc: { blocked_attempts: 1 },
                $set: {
                    cluster_type: clusterType,
                    ip: cleanIp,
                    device_id: cleanDevId,
                    device_fp: cleanDevFp,
                    device_label: label,
                    account_count: events.length,
                    accounts_24h: accounts24h,
                    accounts: events.slice(-MAX_ALERT_ACCOUNTS),
                    risk_score: riskScore,
                    risk_level: computeRiskLevel(riskScore),
                    suspected_purposes: purposes,
                    primary_purpose: analysis?.primary_purpose || 'Cố tình vượt giới hạn đăng ký',
                    evidence_tags: evidenceTags.slice(0, 10),
                    recommended_action: analysis?.recommended_action || 'Hệ thống đã tự động chặn lượt đăng ký vượt ngưỡng. Kiểm tra lại cụm tài khoản và chặn vĩnh viễn nếu xác nhận spam.',
                    status: 'open',
                    last_triggered_at: new Date()
                }
            },
            { upsert: true, returnDocument: 'after' }
        ).lean();
    } catch (err) {
        console.warn('[RegAntiSpam] recordBlockedAttempt alert update warn:', err.message);
        return null;
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. Behavioral Intent Intelligence Engine
// ─────────────────────────────────────────────────────────────────────────────

function detectSequentialEmails(emails) {
    const unique = Array.from(new Set(
        (emails || [])
            .map(e => String(e || '').trim().toLowerCase())
            .filter(e => e.includes('@'))
    ));
    if (unique.length < 2) return { detected: false, matchedCount: 0, sample: '' };

    // 1. Kiểm tra +alias (user+1@gmail.com, user+2@gmail.com)
    const plusGroups = new Map();
    for (const email of unique) {
        const [local, domain] = email.split('@');
        if (local.includes('+')) {
            const base = `${local.split('+')[0]}@${domain}`;
            if (!plusGroups.has(base)) plusGroups.set(base, []);
            plusGroups.get(base).push(email);
        }
    }
    for (const [base, list] of plusGroups.entries()) {
        if (list.length >= 2) {
            return { detected: true, matchedCount: list.length, sample: `biến thể +alias từ ${base}` };
        }
    }

    // 2. Kiểm tra Gmail dot-trick (a.b.c@gmail.com vs abc@gmail.com)
    const dotGroups = new Map();
    for (const email of unique) {
        const [local, domain] = email.split('@');
        if (domain === 'gmail.com' || domain === 'googlemail.com') {
            const canonical = local.split('+')[0].replace(/\./g, '');
            if (!dotGroups.has(canonical)) dotGroups.set(canonical, []);
            dotGroups.get(canonical).push(email);
        }
    }
    for (const [canonical, list] of dotGroups.entries()) {
        if (list.length >= 2) {
            return { detected: true, matchedCount: list.length, sample: `biến thể dấu chấm Gmail (${canonical}@gmail.com)` };
        }
    }

    // 3. Kiểm tra tiền tố giống nhau + hậu tố số tuần tự (abc1@, abc2@, clone_01@, clone_02@)
    const stemGroups = new Map();
    for (const email of unique) {
        const [local] = email.split('@');
        const m = local.match(/^([a-z][a-z._-]{1,}?)[._-]?(\d+)$/i);
        if (m) {
            const stem = m[1].replace(/[._-]+$/g, '');
            if (stem.length >= 2) {
                if (!stemGroups.has(stem)) stemGroups.set(stem, []);
                stemGroups.get(stem).push({ email, num: parseInt(m[2], 10) });
            }
        }
    }
    for (const [stem, list] of stemGroups.entries()) {
        if (list.length >= 2) {
            return {
                detected: true,
                matchedCount: list.length,
                sample: `chuỗi tiền tố "${stem}*" (${list.slice(0, 3).map(i => i.email.split('@')[0]).join(', ')})`
            };
        }
    }

    return { detected: false, matchedCount: 0, sample: '' };
}

function detectRegistrationBurst(events, burstWindowMinutes, burstThreshold) {
    const timestamps = (events || [])
        .map(ev => new Date(ev.registered_at || ev.created_at || 0).getTime())
        .filter(ts => Number.isFinite(ts) && ts > 0)
        .sort((a, b) => a - b);

    if (timestamps.length < burstThreshold) {
        return { detected: false, maxInWindow: timestamps.length, spanMinutes: 0 };
    }

    const windowMs = Math.max(1, burstWindowMinutes) * 60 * 1000;
    let maxCount = 1;
    let bestSpanMs = 0;
    let left = 0;

    for (let right = 0; right < timestamps.length; right++) {
        while (timestamps[right] - timestamps[left] > windowMs) {
            left++;
        }
        const count = right - left + 1;
        if (count > maxCount) {
            maxCount = count;
            bestSpanMs = timestamps[right] - timestamps[left];
        }
    }

    return {
        detected: maxCount >= burstThreshold,
        maxInWindow: maxCount,
        spanMinutes: Math.max(1, Math.round(bestSpanMs / 60000))
    };
}

function detectCommentAbuse(commentsList, emailToUserId) {
    if (!Array.isArray(commentsList) || commentsList.length === 0) {
        return { detected: false, duplicatePairs: 0, burstCount: 0, promoCount: 0, evidence: [] };
    }

    const normalizedItems = commentsList.map((c) => {
        const rawUserId = String(c?.user?.id || c?.user_id || '').trim();
        const rawEmail  = String(c?.user?.email || c?.email || '').trim().toLowerCase();
        const ownerId   = rawUserId || (rawEmail && emailToUserId.get(rawEmail)) || rawEmail || 'unknown';
        const content   = String(c?.content || '').trim();
        const norm      = normalizeCommentForCompare(content);
        const ts        = new Date(c?.createdAt || c?.created_at || 0).getTime();
        return { ownerId, content, norm, ts };
    }).filter(item => item.content.length > 0);

    // 1. Bình luận trùng / na ná nhau giữa >= 2 tài khoản trong cụm
    let duplicateCrossAccount = 0;
    const dupOwners = new Set();
    const checkedLimit = Math.min(normalizedItems.length, 120);
    for (let i = 0; i < checkedLimit; i++) {
        for (let j = i + 1; j < checkedLimit; j++) {
            const a = normalizedItems[i];
            const b = normalizedItems[j];
            if (!a.norm || !b.norm) continue;
            if (a.ownerId === b.ownerId) continue;

            const isExact = a.norm.length >= 3 && a.norm === b.norm;
            const isNear  = !isExact && a.norm.length >= 10 && b.norm.length >= 10 && trigramSimilarity(a.norm, b.norm) >= 0.72;
            if (isExact || isNear) {
                duplicateCrossAccount++;
                dupOwners.add(a.ownerId);
                dupOwners.add(b.ownerId);
            }
        }
    }

    // 2. Burst bình luận (>= 5 bình luận trong vòng 10 phút)
    const sortedTs = normalizedItems.map(i => i.ts).filter(ts => Number.isFinite(ts) && ts > 0).sort((a, b) => a - b);
    let maxBurst = 0;
    let left = 0;
    const BURST_CMT_WINDOW = 10 * 60 * 1000;
    for (let right = 0; right < sortedTs.length; right++) {
        while (sortedTs[right] - sortedTs[left] > BURST_CMT_WINDOW) left++;
        const cnt = right - left + 1;
        if (cnt > maxBurst) maxBurst = cnt;
    }

    // 3. Bình luận chứa URL quảng cáo / seeding
    let promoCount = 0;
    for (const item of normalizedItems) {
        const stripped = stripDiacriticsLower(item.content);
        if (PROMO_COMMENT_REGEX.test(item.content) || PROMO_COMMENT_REGEX.test(stripped)) {
            promoCount++;
        }
    }

    const evidence = [];
    if (duplicateCrossAccount > 0) {
        evidence.push(`Phát hiện bình luận trùng lặp/na ná nội dung giữa ${dupOwners.size} tài khoản trong cụm (${duplicateCrossAccount} cặp trùng)`);
    }
    if (maxBurst >= 5) {
        evidence.push(`Đăng dồn dập ${maxBurst} bình luận chỉ trong vòng 10 phút từ các tài khoản cùng cụm`);
    }
    if (promoCount > 0) {
        evidence.push(`Phát hiện ${promoCount} bình luận chứa đường dẫn hoặc từ khóa quảng cáo / seeding`);
    }

    const detected = duplicateCrossAccount > 0 || maxBurst >= 5 || promoCount > 0;
    return { detected, duplicatePairs: duplicateCrossAccount, burstCount: maxBurst, promoCount, evidence };
}

async function analyzeClusterIntent(input = {}) {
    const eventsInput = Array.isArray(input.events) ? input.events : [];
    const policyIn    = input.policy || (await getPolicyDoc()).policy || DEFAULT_POLICY;
    const preloaded   = input.preloaded || null;

    // Gộp danh sách tài khoản theo user_id (hoặc email fallback)
    const accountMap = new Map();
    for (const ev of eventsInput) {
        const uid   = String(ev?.user_id || '').trim();
        const email = String(ev?.email || '').trim().toLowerCase();
        const key   = uid || email;
        if (!key) continue;
        if (!accountMap.has(key)) {
            accountMap.set(key, {
                user_id: uid,
                email,
                name: String(ev?.name || ''),
                ip: normalizeIp(ev?.ip || ev?.ip_address || ''),
                device_id: sanitizeDeviceToken(ev?.device_id || ''),
                device_fp: sanitizeDeviceToken(ev?.device_fp || ''),
                user_agent: String(ev?.user_agent || ''),
                device_label: String(ev?.device_label || parseDeviceLabel(ev?.user_agent || '')),
                registered_at: ev?.registered_at || ev?.created_at || new Date()
            });
        }
    }

    const accounts = Array.from(accountMap.values());
    const explicitUserIds = Array.isArray(input.userIds) ? input.userIds.map(id => String(id || '').trim()).filter(Boolean) : [];
    const userIdSet = new Set([...explicitUserIds, ...accounts.map(a => a.user_id).filter(Boolean)]);
    const userIds = Array.from(userIdSet);

    const emailToUserId = new Map();
    const emails = [];
    for (const acc of accounts) {
        if (acc.email) {
            emails.push(acc.email);
            if (acc.user_id) emailToUserId.set(acc.email, acc.user_id);
        }
    }

    // Lấy dữ liệu hành vi thực từ 4 collection (hoặc từ preloaded khi unit test)
    let gamifications  = input.gamifications  || preloaded?.gamifications  || null;
    let comments       = input.comments       || preloaded?.comments       || null;
    let watchHistories = input.watchHistories || preloaded?.watchHistories || null;
    let securityLogs   = input.securityLogs   || preloaded?.securityLogs   || null;

    const needsDbFetch = (gamifications === null || comments === null || watchHistories === null || securityLogs === null);
    if (needsDbFetch && isMongoReady() && (userIds.length > 0 || emails.length > 0)) {
        try {
            const commentQuery = [];
            if (userIds.length > 0) commentQuery.push({ 'user.id': { $in: userIds } });
            if (emails.length > 0)  commentQuery.push({ 'user.email': { $in: emails } });

            const [gDocs, cDocs, wDocs, sDocs] = await Promise.all([
                gamifications !== null
                    ? Promise.resolve(gamifications)
                    : (userIds.length > 0
                        ? Gamification.find({ user_id: { $in: userIds } })
                            .select('user_id xu xu_lifetime xp level streak_current streak_longest streak_last_claimed missions achievements')
                            .lean()
                            .catch(() => [])
                        : Promise.resolve([])),
                comments !== null
                    ? Promise.resolve(comments)
                    : (commentQuery.length > 0
                        ? Comment.find({ $or: commentQuery })
                            .select('user.id user.email content movieSlug createdAt')
                            .sort({ createdAt: -1 })
                            .limit(300)
                            .lean()
                            .catch(() => [])
                        : Promise.resolve([])),
                watchHistories !== null
                    ? Promise.resolve(watchHistories)
                    : (userIds.length > 0
                        ? WatchHistory.find({ user_id: { $in: userIds } })
                            .select('user_id history.slug short_drama_history.id favorites')
                            .lean()
                            .catch(() => [])
                        : Promise.resolve([])),
                securityLogs !== null
                    ? Promise.resolve(securityLogs)
                    : (userIds.length > 0
                        ? SecurityLog.find({ user_id: { $in: userIds }, action: 'login_success' })
                            .select('user_id email ip_address created_at')
                            .sort({ created_at: -1 })
                            .limit(200)
                            .lean()
                            .catch(() => [])
                        : Promise.resolve([]))
            ]);
            gamifications  = gDocs  || [];
            comments       = cDocs  || [];
            watchHistories = wDocs  || [];
            securityLogs   = sDocs  || [];
        } catch (err) {
            console.warn('[RegAntiSpam] analyzeClusterIntent DB query warn:', err.message);
        }
    }

    gamifications  = Array.isArray(gamifications)  ? gamifications  : [];
    comments       = Array.isArray(comments)       ? comments       : [];
    watchHistories = Array.isArray(watchHistories) ? watchHistories : [];
    securityLogs   = Array.isArray(securityLogs)   ? securityLogs   : [];

    // Map dữ liệu theo từng user_id
    const gamifMap = new Map();
    for (const g of gamifications) {
        if (g && g.user_id) gamifMap.set(String(g.user_id), g);
    }

    const watchMap = new Map();
    for (const w of watchHistories) {
        if (w && w.user_id) watchMap.set(String(w.user_id), w);
    }

    const commentCountByUser = new Map();
    for (const c of comments) {
        const cid = String(c?.user?.id || c?.user_id || '').trim()
            || (c?.user?.email ? emailToUserId.get(String(c.user.email).trim().toLowerCase()) : '')
            || '';
        if (cid) {
            commentCountByUser.set(cid, (commentCountByUser.get(cid) || 0) + 1);
        }
    }

    const lastLoginByUser = new Map();
    for (const s of securityLogs) {
        const sid = String(s?.user_id || '').trim();
        if (!sid) continue;
        const ts = s.created_at || s.createdAt || null;
        if (!lastLoginByUser.has(sid) && ts) {
            lastLoginByUser.set(sid, ts);
        }
    }

    // Tổng hợp thống kê từng tài khoản
    const perAccountStats = {};
    const allStatIds = Array.from(new Set([...userIds, ...accounts.map(a => a.user_id || a.email).filter(Boolean)]));
    const totalAccounts = Math.max(accounts.length, userIds.length);

    let xuFarmersCount = 0;
    let totalXuInCluster = 0;
    let watchersCount = 0;
    let totalWatchItems = 0;
    let ghostCount = 0;
    const distinctWatchedMovies = new Set();

    const accountEmailById = new Map();
    for (const a of accounts) {
        const key = a.user_id || a.email;
        if (key && a.email) accountEmailById.set(key, a.email);
    }

    for (const uid of allStatIds) {
        const g = gamifMap.get(uid) || null;
        const w = watchMap.get(uid) || null;
        const cCount = commentCountByUser.get(uid) || 0;

        const regularHist = Array.isArray(w?.history) ? w.history : [];
        const shortHist   = Array.isArray(w?.short_drama_history) ? w.short_drama_history : [];
        const watchCount  = regularHist.length + shortHist.length;

        const userMovieSet = new Set();
        for (const h of regularHist) {
            const slug = String(h?.slug || h?.name || '').trim();
            if (slug) {
                userMovieSet.add(`m:${slug}`);
                distinctWatchedMovies.add(`m:${slug}`);
            }
        }
        for (const sh of shortHist) {
            const sid = String(sh?.id || sh?.title || '').trim();
            if (sid) {
                userMovieSet.add(`s:${sid}`);
                distinctWatchedMovies.add(`s:${sid}`);
            }
        }

        const xu         = g && g.xu !== undefined ? Number(g.xu) : 20;
        const xuLifetime = g && g.xu_lifetime !== undefined ? Number(g.xu_lifetime) : xu;
        const streak     = g && g.streak_current !== undefined ? Number(g.streak_current) : 0;
        const streakBest = g && g.streak_longest !== undefined ? Number(g.streak_longest) : 0;
        const streakLast = String(g?.streak_last_claimed || '');
        const hasClaimedMission = Array.isArray(g?.missions) && g.missions.some(m => m && m.claimed);
        const hasClaimedAchiev  = Array.isArray(g?.achievements) && g.achievements.some(a => a && a.claimed);

        // Mặc định tài khoản mới có 20 Xu -> chỉ tính có hoạt động cày Xu/điểm danh nếu vượt 20 Xu hoặc đã điểm danh/nhận thưởng
        const hasXuActivity = Boolean(
            g && (
                streak > 0 ||
                streakBest > 0 ||
                Boolean(streakLast) ||
                xu > 20 ||
                xuLifetime > 20 ||
                hasClaimedMission ||
                hasClaimedAchiev
            )
        );

        const email = accountEmailById.get(uid) || '';
        const tempMail = isDisposableEmail(email);

        perAccountStats[uid] = {
            xu,
            xu_lifetime: xuLifetime,
            streak,
            streak_last_claimed: streakLast,
            commentCount: cCount,
            watchCount,
            distinctMoviesWatched: userMovieSet.size,
            hasXuActivity,
            isTempMail: tempMail,
            lastLoginAt: lastLoginByUser.get(uid) || null
        };

        totalXuInCluster += xu;
        if (hasXuActivity && watchCount === 0) xuFarmersCount++;
        if (watchCount > 0) {
            watchersCount++;
            totalWatchItems += watchCount;
        }
        if (!hasXuActivity && watchCount === 0 && cCount === 0) {
            ghostCount++;
        }
    }

    // Đếm email rác / tạm thời
    const tempMailDomainsFound = new Set();
    let tempMailCount = 0;
    for (const acc of accounts) {
        if (isDisposableEmail(acc.email)) {
            tempMailCount++;
            const dom = acc.email.split('@')[1];
            if (dom) tempMailDomainsFound.add(dom);
        }
    }

    // Đếm số thiết bị phân biệt trong cụm
    const distinctFpSet  = new Set();
    const distinctSigSet = new Set();
    for (const acc of accounts) {
        if (acc.device_fp) distinctFpSet.add(acc.device_fp);
        const sig = acc.device_fp
            || acc.device_id
            || (acc.user_agent ? `${parseDeviceLabel(acc.user_agent)}|${acc.user_agent.slice(0, 64)}` : '');
        if (sig) distinctSigSet.add(sig);
    }
    const distinctDeviceCount = Math.max(distinctFpSet.size, distinctSigSet.size);

    // Đánh giá 5 nhóm tín hiệu hành vi
    const burstWindowMin = Number(policyIn.burst_window_minutes) || DEFAULT_POLICY.burst_window_minutes;
    const burstThreshold = Number(policyIn.burst_threshold) || DEFAULT_POLICY.burst_threshold;
    const burstRes       = detectRegistrationBurst(accounts, burstWindowMin, burstThreshold);
    const seqEmailRes    = detectSequentialEmails(emails);
    const commentAbuse   = detectCommentAbuse(comments, emailToUserId);

    const hasBotBurst    = burstRes.detected || seqEmailRes.detected;
    const hasXuFarming   = xuFarmersCount >= 2;
    const hasCommentSpam = commentAbuse.detected;

    // Kiểm tra giảm nhẹ: Khả Năng WiFi Chung / Quán Net (nhiều thiết bị thật + có lịch sử xem phim + 0 dấu hiệu lạm dụng)
    const isLikelySharedWifi = Boolean(
        distinctDeviceCount >= 2 &&
        watchersCount >= 2 &&
        (distinctWatchedMovies.size >= 2 || totalWatchItems >= 2) &&
        !hasBotBurst &&
        !hasXuFarming &&
        !hasCommentSpam &&
        tempMailCount === 0
    );

    const hasGhostCluster = !isLikelySharedWifi && ghostCount >= 3 && (watchersCount === 0 || (ghostCount / Math.max(1, totalAccounts)) >= 0.75);
    const hasTempMailOrGhost = tempMailCount >= 1 || hasGhostCluster;

    // Tính điểm rủi ro (0..100)
    let score = 0;
    if (distinctDeviceCount === 1 && totalAccounts >= 2) score += 15;
    if (totalAccounts >= 5) score += 15;
    else if (totalAccounts >= 3) score += 10;
    else if (totalAccounts >= 2) score += 5;

    const weightedPurposes = [];
    const evidenceTags = [];

    if (hasBotBurst) {
        score += 45;
        weightedPurposes.push({ label: 'Đăng Ký Dồn Dập / Bot Clone', weight: 45 });
        if (burstRes.detected) {
            evidenceTags.push(`${burstRes.maxInWindow} tài khoản tạo dồn dập trong ${burstRes.spanMinutes} phút (ngưỡng ${burstThreshold} TK/${burstWindowMin} phút)`);
        }
        if (seqEmailRes.detected) {
            evidenceTags.push(`Phát hiện mẫu email clone theo chuỗi / alias (${seqEmailRes.sample})`);
        }
    }

    if (hasXuFarming) {
        score += 40;
        weightedPurposes.push({ label: 'Cày Xu / Điểm Danh Clone', weight: 40 });
        evidenceTags.push(`${xuFarmersCount}/${totalAccounts} tài khoản có hoạt động nhận Xu / điểm danh (tổng ${totalXuInCluster} Xu) nhưng chưa xem bộ phim nào (0 lượt xem)`);
    }

    if (hasCommentSpam) {
        score += 35;
        weightedPurposes.push({ label: 'Spam Bình Luận / Seeding', weight: 35 });
        for (const ev of commentAbuse.evidence) evidenceTags.push(ev);
    }

    if (hasTempMailOrGhost) {
        score += 25;
        weightedPurposes.push({ label: 'Tài Khoản Ảo / Rác', weight: 25 });
        if (tempMailCount >= 1) {
            const domList = Array.from(tempMailDomainsFound).slice(0, 3).join(', ');
            evidenceTags.push(`Phát hiện ${tempMailCount} tài khoản dùng dịch vụ email tạm/rác (${domList})`);
        }
        if (hasGhostCluster) {
            evidenceTags.push(`${ghostCount}/${totalAccounts} tài khoản không có lịch sử xem phim, bình luận hay tương tác nào`);
        }
    }

    let suspectedPurposes = [];
    let primaryPurpose = 'Tạo Nhiều Tài Khoản — Đang Theo Dõi Hành Vi';
    let recommendedAction = '';

    if (isLikelySharedWifi) {
        score = Math.max(5, Math.min(24, score - 25));
        suspectedPurposes = ['Khả Năng WiFi Chung / Quán Net'];
        primaryPurpose = 'Khả Năng WiFi Chung / Quán Net';
        evidenceTags.push(`Phát hiện ${distinctDeviceCount} thiết bị/trình duyệt khác nhau trên cùng địa chỉ IP`);
        evidenceTags.push(`${watchersCount}/${totalAccounts} tài khoản có lịch sử xem phim thực tế (${distinctWatchedMovies.size || totalWatchItems} phim) và không có dấu hiệu spam hay cày Xu`);
        recommendedAction = 'Khả năng cao là người dùng thật dùng chung mạng WiFi gia đình / văn phòng / quán net. Cân nhắc thêm IP vào Whitelist để tránh chặn nhầm.';
    } else if (weightedPurposes.length > 0) {
        weightedPurposes.sort((a, b) => b.weight - a.weight);
        suspectedPurposes = weightedPurposes.map(p => p.label);
        primaryPurpose = weightedPurposes[0].label;
        if (distinctDeviceCount === 1 && totalAccounts >= 2) {
            evidenceTags.push(`Tất cả ${totalAccounts} tài khoản đều tạo từ cùng 1 thiết bị / dấu vân tay trình duyệt`);
        }
    } else {
        // Fallback: mới tạo >= 2 tài khoản, chưa đủ hành vi xấu hay tốt
        score = Math.max(35, Math.min(50, score + 20));
        suspectedPurposes = ['Tạo Nhiều Tài Khoản — Đang Theo Dõi Hành Vi'];
        primaryPurpose = 'Tạo Nhiều Tài Khoản — Đang Theo Dõi Hành Vi';
        evidenceTags.push(`Ghi nhận ${totalAccounts} tài khoản tạo cùng nguồn nhưng chưa phát sinh hành vi bất thường rõ rệt — đang tiếp tục theo dõi`);
        if (distinctDeviceCount === 1 && totalAccounts >= 2) {
            evidenceTags.push(`Cùng chung 1 dấu vân tay thiết bị / trình duyệt`);
        }
    }

    const riskScore = Math.max(0, Math.min(100, Math.round(score)));
    const riskLevel = isLikelySharedWifi ? 'low' : computeRiskLevel(riskScore);

    if (!recommendedAction) {
        if (riskLevel === 'critical' || riskLevel === 'high') {
            recommendedAction = 'Nguy cơ lạm dụng cao — khuyến nghị chặn ngay IP/Thiết bị này và khóa hàng loạt các tài khoản clone phụ (giữ lại tài khoản gốc đầu tiên nếu cần).';
        } else if (riskLevel === 'medium') {
            if (hasXuFarming || hasCommentSpam || hasTempMailOrGhost) {
                recommendedAction = 'Kiểm tra danh sách tài khoản trong cụm, khóa các tài khoản clone và duy trì chế độ Giới hạn mềm 24h hoặc Chặn nghiêm ngặt.';
            } else {
                recommendedAction = 'Tiếp tục theo dõi hoạt động xem phim và bình luận của cụm tài khoản này; chưa cần khóa ngay nếu chưa có hành vi spam.';
            }
        } else {
            recommendedAction = 'Mức rủi ro thấp — theo dõi thụ động hoặc thêm IP vào Whitelist nếu xác nhận mạng dùng chung.';
        }
    }

    return {
        risk_score: riskScore,
        risk_level: riskLevel,
        suspected_purposes: suspectedPurposes,
        primary_purpose: primaryPurpose,
        evidence_tags: evidenceTags.slice(0, 10),
        recommended_action: recommendedAction,
        perAccountStats
    };
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. Post-Register Recording & Cluster Gathering (including SecurityLog Backfill)
// ─────────────────────────────────────────────────────────────────────────────

async function gatherClusterEvents({ type, ip, deviceId, deviceFp, sinceDays = 30 } = {}) {
    if (!isMongoReady()) return [];
    const sinceDate = new Date(Date.now() - sinceDays * DAY_MS);
    const cleanIp = normalizeIp(ip);
    const cleanDevId = sanitizeDeviceToken(deviceId);
    const cleanDevFp = sanitizeDeviceToken(deviceFp);

    const byKey = new Map();

    const addAccount = (item) => {
        const uid   = String(item.user_id || '').trim();
        const email = String(item.email || '').trim().toLowerCase();
        const key   = uid || email;
        if (!key) return;
        const ts = new Date(item.registered_at || item.created_at || Date.now());
        const existing = byKey.get(key);
        if (!existing) {
            byKey.set(key, {
                user_id: uid,
                email,
                name: String(item.name || (email ? email.split('@')[0] : '')),
                ip: normalizeIp(item.ip || item.ip_address || cleanIp),
                device_id: sanitizeDeviceToken(item.device_id || ''),
                device_fp: sanitizeDeviceToken(item.device_fp || ''),
                user_agent: String(item.user_agent || ''),
                device_label: String(item.device_label || parseDeviceLabel(item.user_agent || '')),
                registered_at: ts
            });
        } else {
            // Bổ sung thông tin thiết bị nếu bản cũ lấy từ SecurityLog thiếu
            if (!existing.device_id && item.device_id) existing.device_id = sanitizeDeviceToken(item.device_id);
            if (!existing.device_fp && item.device_fp) existing.device_fp = sanitizeDeviceToken(item.device_fp);
            if (!existing.name && item.name) existing.name = String(item.name);
            if (ts < existing.registered_at) existing.registered_at = ts;
        }
    };

    try {
        if (type === 'device') {
            const devFilter = buildDeviceMatchFilter(cleanDevId, cleanDevFp);
            if (devFilter) {
                const evs = await RegistrationEvent.find({
                    ...devFilter,
                    created_at: { $gte: sinceDate }
                }).sort({ created_at: 1 }).limit(MAX_ALERT_ACCOUNTS).lean();
                for (const ev of evs) addAccount(ev);
            }
        } else if (type === 'ip' && cleanIp) {
            const ipVariants = [cleanIp, `::ffff:${cleanIp}`];
            const [evs, secLogs] = await Promise.all([
                RegistrationEvent.find({
                    ip: cleanIp,
                    created_at: { $gte: sinceDate }
                }).sort({ created_at: 1 }).limit(MAX_ALERT_ACCOUNTS).lean(),
                SecurityLog.find({
                    action: 'register',
                    status: 'success',
                    ip_address: { $in: ipVariants },
                    created_at: { $gte: sinceDate }
                }).sort({ created_at: 1 }).limit(MAX_ALERT_ACCOUNTS).lean().catch(() => [])
            ]);
            for (const ev of evs) addAccount(ev);
            for (const log of secLogs) {
                addAccount({
                    user_id: log.user_id,
                    email: log.email,
                    name: log.email ? String(log.email).split('@')[0] : '',
                    ip: normalizeIp(log.ip_address),
                    user_agent: log.user_agent,
                    device_label: parseDeviceLabel(log.user_agent),
                    registered_at: log.created_at
                });
            }
        }
    } catch (err) {
        console.warn('[RegAntiSpam] gatherClusterEvents warn:', err.message);
    }

    return Array.from(byKey.values()).sort(
        (a, b) => new Date(a.registered_at).getTime() - new Date(b.registered_at).getTime()
    );
}

async function upsertClusterAlert({ clusterType, clusterKey, ip, deviceId, deviceFp, deviceLabel, events, policy }) {
    const now = Date.now();
    const accounts24h = events.filter(ev => (now - new Date(ev.registered_at || 0).getTime()) <= DAY_MS).length;
    const analysis = await analyzeClusterIntent({
        userIds: events.map(e => e.user_id).filter(Boolean),
        events,
        policy
    });

    const latestEvent = events[events.length - 1] || {};
    const existing = await RegistrationAlert.findOne({ cluster_key: clusterKey }).lean();

    const shouldReopen = !existing
        || existing.status === 'open'
        || existing.status === 'resolved'
        || (existing.status === 'dismissed' && events.length > (existing.account_count || 0));

    const updateSet = {
        cluster_type: clusterType,
        ip: ip || latestEvent.ip || existing?.ip || '',
        device_id: deviceId || latestEvent.device_id || existing?.device_id || '',
        device_fp: deviceFp || latestEvent.device_fp || existing?.device_fp || '',
        device_label: deviceLabel || latestEvent.device_label || existing?.device_label || '',
        account_count: events.length,
        accounts_24h: accounts24h,
        accounts: events.slice(-MAX_ALERT_ACCOUNTS),
        risk_score: analysis.risk_score,
        risk_level: analysis.risk_level,
        suspected_purposes: analysis.suspected_purposes,
        primary_purpose: analysis.primary_purpose,
        evidence_tags: analysis.evidence_tags,
        recommended_action: analysis.recommended_action,
        last_triggered_at: new Date()
    };

    if (shouldReopen) {
        updateSet.status = 'open';
        updateSet.resolved_by = '';
        updateSet.resolved_at = null;
    }

    return await RegistrationAlert.findOneAndUpdate(
        { cluster_key: clusterKey },
        {
            $set: updateSet,
            $setOnInsert: {
                blocked_attempts: 0,
                admin_note: ''
            }
        },
        { upsert: true, returnDocument: 'after' }
    ).lean();
}

async function recordAndAnalyzeRegistration({ userId, email, name, ip, deviceId, deviceFp, userAgent } = {}) {
    if (!isMongoReady()) return { event: null, deviceAlert: null, ipAlert: null, triggered: false, degraded: true };

    const cleanIp    = normalizeIp(ip) || 'unknown';
    const cleanDevId = sanitizeDeviceToken(deviceId);
    const cleanDevFp = sanitizeDeviceToken(deviceFp);
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName  = String(name || '').trim().slice(0, 120);
    const label      = parseDeviceLabel(userAgent);

    let eventDoc = null;
    try {
        eventDoc = await RegistrationEvent.create({
            user_id: String(userId || ''),
            email: cleanEmail,
            name: cleanName,
            ip: cleanIp,
            device_id: cleanDevId,
            device_fp: cleanDevFp,
            user_agent: String(userAgent || '').slice(0, 500),
            device_label: label,
            created_at: new Date()
        });
    } catch (err) {
        console.warn('[RegAntiSpam] RegistrationEvent create warn:', err.message);
    }

    const policyState = await getPolicyDoc();
    const { policy, whitelistIpMap } = policyState;
    const isWhitelisted = Boolean(cleanIp !== 'unknown' && whitelistIpMap.has(cleanIp));

    let deviceAlert = null;
    let ipAlert = null;

    // 1. Phân tích cụm theo Thiết bị
    const deviceKey = cleanDevId || cleanDevFp;
    if (deviceKey) {
        const deviceEvents = await gatherClusterEvents({
            type: 'device',
            deviceId: cleanDevId,
            deviceFp: cleanDevFp
        });
        const thresholdDev = Number(policy.alert_threshold_device) || DEFAULT_POLICY.alert_threshold_device;
        if (deviceEvents.length >= thresholdDev) {
            // Tái sử dụng cluster_key hiện có nếu cùng device_id hoặc device_fp (kể cả khi user xóa localStorage / ẩn danh)
            const devOrClauses = [];
            if (cleanDevId) devOrClauses.push({ device_id: cleanDevId });
            if (cleanDevFp) devOrClauses.push({ device_fp: cleanDevFp });
            const existingDevAlert = devOrClauses.length
                ? await RegistrationAlert.findOne({ cluster_type: 'device', $or: devOrClauses }).select('cluster_key').lean().catch(() => null)
                : null;
            const resolvedDevClusterKey = existingDevAlert?.cluster_key || `device:${deviceKey}`;

            deviceAlert = await upsertClusterAlert({
                clusterType: 'device',
                clusterKey: resolvedDevClusterKey,
                ip: cleanIp === 'unknown' ? '' : cleanIp,
                deviceId: cleanDevId,
                deviceFp: cleanDevFp,
                deviceLabel: label,
                events: deviceEvents,
                policy
            });
        }
    }

    // 2. Phân tích cụm theo IP (bỏ qua nếu IP thuộc Whitelist)
    if (cleanIp && cleanIp !== 'unknown' && !isWhitelisted) {
        const ipEvents = await gatherClusterEvents({
            type: 'ip',
            ip: cleanIp
        });
        const thresholdIp = Number(policy.alert_threshold_ip) || DEFAULT_POLICY.alert_threshold_ip;
        if (ipEvents.length >= thresholdIp) {
            ipAlert = await upsertClusterAlert({
                clusterType: 'ip',
                clusterKey: `ip:${cleanIp}`,
                ip: cleanIp,
                deviceId: cleanDevId,
                deviceFp: cleanDevFp,
                deviceLabel: label,
                events: ipEvents,
                policy
            });
        }
    }

    return {
        event: eventDoc,
        deviceAlert,
        ipAlert,
        triggered: Boolean(deviceAlert || ipAlert)
    };
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. Admin Query, Historical Backfill & Notification APIs
// ─────────────────────────────────────────────────────────────────────────────

async function syncHistoricalIpClustersFromSecurityLog(policyState) {
    if (!isMongoReady()) return;
    if (Date.now() - _lastHistoricalScanTs < HISTORICAL_SCAN_TTL_MS) return;
    _lastHistoricalScanTs = Date.now();

    try {
        const thresholdIp = Number(policyState?.policy?.alert_threshold_ip) || DEFAULT_POLICY.alert_threshold_ip;
        const since30d = new Date(Date.now() - THIRTY_DAYS_MS);

        const agg = await SecurityLog.aggregate([
            {
                $match: {
                    action: 'register',
                    status: 'success',
                    created_at: { $gte: since30d },
                    ip_address: { $nin: ['', 'Unknown', 'unknown', null] }
                }
            },
            {
                $group: {
                    _id: '$ip_address',
                    emails: { $addToSet: '$email' },
                    lastAt: { $max: '$created_at' }
                }
            },
            {
                $project: {
                    ip: '$_id',
                    count: { $size: '$emails' },
                    lastAt: 1
                }
            },
            { $match: { count: { $gte: thresholdIp } } },
            { $sort: { count: -1, lastAt: -1 } },
            { $limit: 20 }
        ]).option({ maxTimeMS: 4000 });

        if (!Array.isArray(agg) || agg.length === 0) return;

        const whitelistMap = policyState?.whitelistIpMap || new Map();
        const candidateKeys = [];
        const ipByClusterKey = new Map();

        for (const row of agg) {
            const cleanIp = normalizeIp(row.ip);
            if (!cleanIp || whitelistMap.has(cleanIp)) continue;
            const cKey = `ip:${cleanIp}`;
            if (!ipByClusterKey.has(cKey)) {
                ipByClusterKey.set(cKey, cleanIp);
                candidateKeys.push(cKey);
            }
        }
        if (candidateKeys.length === 0) return;

        // Chỉ tạo mới cho các IP chưa từng có RegistrationAlert (không đụng alert đã dismissed/resolved)
        const existingDocs = await RegistrationAlert.find({ cluster_key: { $in: candidateKeys } })
            .select('cluster_key')
            .lean();
        const existingSet = new Set(existingDocs.map(d => d.cluster_key));

        for (const cKey of candidateKeys) {
            if (existingSet.has(cKey)) continue;
            const cleanIp = ipByClusterKey.get(cKey);
            const events = await gatherClusterEvents({ type: 'ip', ip: cleanIp, sinceDays: 30 });
            if (events.length >= thresholdIp) {
                await upsertClusterAlert({
                    clusterType: 'ip',
                    clusterKey: cKey,
                    ip: cleanIp,
                    deviceId: '',
                    deviceFp: '',
                    deviceLabel: events[events.length - 1]?.device_label || '',
                    events,
                    policy: policyState.policy
                });
            }
        }
    } catch (err) {
        console.warn('[RegAntiSpam] syncHistoricalIpClusters warn:', err.message);
    }
}

async function getOverviewAndClusters({ status, type, risk, search, page = 1, limit = 20 } = {}) {
    const policyState = await getPolicyDoc();
    const { doc: policyDoc, blockedIpMap, blockedDeviceMap, whitelistIpMap } = policyState;

    if (!isMongoReady()) {
        return {
            kpis: {
                open_alerts: 0,
                critical_high_alerts: 0,
                suspicious_ips: 0,
                suspicious_devices: 0,
                blocked_ips_count: policyDoc.blocked_ips.length,
                blocked_devices_count: policyDoc.blocked_devices.length,
                blocked_total: policyDoc.blocked_ips.length + policyDoc.blocked_devices.length,
                whitelisted_ips_count: policyDoc.whitelisted_ips.length,
                blocked_attempts_total: 0
            },
            policy: policyDoc.policy,
            blocked_ips: policyDoc.blocked_ips,
            blocked_devices: policyDoc.blocked_devices,
            whitelisted_ips: policyDoc.whitelisted_ips,
            alerts: [],
            total: 0,
            page: 1,
            limit: 20,
            totalPages: 1
        };
    }

    // Quét bổ sung cụm IP lịch sử từ SecurityLog (có throttle 60s)
    await syncHistoricalIpClustersFromSecurityLog(policyState);

    // Xây dựng bộ lọc truy vấn
    const query = {};
    if (status && status !== 'all' && VALID_ALERT_STATUS.has(String(status))) {
        query.status = String(status);
    }
    if (type && type !== 'all' && (type === 'ip' || type === 'device')) {
        query.cluster_type = String(type);
    }
    if (risk && risk !== 'all') {
        if (risk === 'high_plus' || risk === 'high_critical') {
            query.risk_level = { $in: ['high', 'critical'] };
        } else if (['low', 'medium', 'high', 'critical'].includes(String(risk))) {
            query.risk_level = String(risk);
        }
    }
    if (search && String(search).trim()) {
        const re = new RegExp(escapeRegex(String(search).trim()), 'i');
        query.$or = [
            { ip: re },
            { device_id: re },
            { device_fp: re },
            { device_label: re },
            { primary_purpose: re },
            { 'accounts.email': re },
            { 'accounts.name': re }
        ];
    }

    const safePage  = clampInt(page, 1, 1000, 1);
    const safeLimit = clampInt(limit, 1, 100, 20);
    const skip      = (safePage - 1) * safeLimit;

    const [alertsRaw, total, kpiAgg] = await Promise.all([
        RegistrationAlert.aggregate([
            { $match: query },
            {
                $addFields: {
                    _statusOrder: {
                        $switch: {
                            branches: [
                                { case: { $eq: ['$status', 'open'] }, then: 0 },
                                { case: { $eq: ['$status', 'resolved'] }, then: 1 }
                            ],
                            default: 2
                        }
                    }
                }
            },
            { $sort: { _statusOrder: 1, risk_score: -1, last_triggered_at: -1 } },
            { $skip: skip },
            { $limit: safeLimit },
            { $project: { _statusOrder: 0 } }
        ]),
        RegistrationAlert.countDocuments(query),
        RegistrationAlert.aggregate([
            {
                $group: {
                    _id: null,
                    open_alerts: { $sum: { $cond: [{ $eq: ['$status', 'open'] }, 1, 0] } },
                    critical_high_alerts: {
                        $sum: {
                            $cond: [
                                { $and: [{ $eq: ['$status', 'open'] }, { $in: ['$risk_level', ['high', 'critical']] }] },
                                1,
                                0
                            ]
                        }
                    },
                    suspicious_ips: {
                        $sum: {
                            $cond: [
                                { $and: [{ $eq: ['$status', 'open'] }, { $eq: ['$cluster_type', 'ip'] }] },
                                1,
                                0
                            ]
                        }
                    },
                    suspicious_devices: {
                        $sum: {
                            $cond: [
                                { $and: [{ $eq: ['$status', 'open'] }, { $eq: ['$cluster_type', 'device'] }] },
                                1,
                                0
                            ]
                        }
                    },
                    blocked_attempts_total: { $sum: { $ifNull: ['$blocked_attempts', 0] } }
                }
            }
        ])
    ]);

    const aggStats = kpiAgg[0] || {};
    const alerts = (alertsRaw || []).map(a => ({
        ...a,
        is_ip_blocked: Boolean(a.ip && blockedIpMap.has(normalizeIp(a.ip))),
        is_device_blocked: Boolean(
            (a.device_id && blockedDeviceMap.has(sanitizeDeviceToken(a.device_id))) ||
            (a.device_fp && blockedDeviceMap.has(sanitizeDeviceToken(a.device_fp)))
        ),
        is_ip_whitelisted: Boolean(a.ip && whitelistIpMap.has(normalizeIp(a.ip)))
    }));

    const blockedIpsCount     = policyDoc.blocked_ips.length;
    const blockedDevicesCount = policyDoc.blocked_devices.length;

    return {
        kpis: {
            open_alerts: aggStats.open_alerts || 0,
            critical_high_alerts: aggStats.critical_high_alerts || 0,
            suspicious_ips: aggStats.suspicious_ips || 0,
            suspicious_devices: aggStats.suspicious_devices || 0,
            blocked_ips_count: blockedIpsCount,
            blocked_devices_count: blockedDevicesCount,
            blocked_total: blockedIpsCount + blockedDevicesCount,
            whitelisted_ips_count: policyDoc.whitelisted_ips.length,
            blocked_attempts_total: aggStats.blocked_attempts_total || 0
        },
        policy: policyDoc.policy,
        blocked_ips: policyDoc.blocked_ips,
        blocked_devices: policyDoc.blocked_devices,
        whitelisted_ips: policyDoc.whitelisted_ips,
        alerts,
        total,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.max(1, Math.ceil(total / safeLimit))
    };
}

async function inspectCluster({ alertId, type, key } = {}) {
    const policyState = await getPolicyDoc();
    const { policy, blockedIpMap, blockedDeviceMap, whitelistIpMap } = policyState;

    let alertDoc = null;
    if (isMongoReady()) {
        if (alertId && mongoose.Types.ObjectId.isValid(String(alertId))) {
            alertDoc = await RegistrationAlert.findById(alertId).lean();
        }
        if (!alertDoc && type && key) {
            const cleanKey = type === 'ip' ? normalizeIp(key) : sanitizeDeviceToken(key);
            if (cleanKey) {
                alertDoc = await RegistrationAlert.findOne({ cluster_key: `${type}:${cleanKey}` }).lean();
                if (!alertDoc && type === 'device') {
                    alertDoc = await RegistrationAlert.findOne({
                        cluster_type: 'device',
                        $or: [{ device_id: cleanKey }, { device_fp: cleanKey }]
                    }).lean();
                }
            }
        }
    }

    const resolvedType = alertDoc?.cluster_type || (type === 'device' ? 'device' : 'ip');
    const resolvedIp   = alertDoc?.ip || (resolvedType === 'ip' ? normalizeIp(key) : '');
    const resolvedDevId = alertDoc?.device_id || (resolvedType === 'device' ? sanitizeDeviceToken(key) : '');
    const resolvedDevFp = alertDoc?.device_fp || (resolvedType === 'device' ? sanitizeDeviceToken(key) : '');

    if (!alertDoc && !resolvedIp && !resolvedDevId && !resolvedDevFp) {
        return null;
    }

    // Gom lại danh sách event mới nhất từ DB và hợp nhất với alertDoc.accounts (nếu có)
    const liveEvents = await gatherClusterEvents({
        type: resolvedType,
        ip: resolvedIp,
        deviceId: resolvedDevId,
        deviceFp: resolvedDevFp,
        sinceDays: 30
    });

    const mergedMap = new Map();
    const seedList = [...(alertDoc?.accounts || []), ...liveEvents];
    for (const acc of seedList) {
        const k = String(acc.user_id || acc.email || '').trim().toLowerCase();
        if (!k) continue;
        if (!mergedMap.has(k)) {
            mergedMap.set(k, {
                user_id: String(acc.user_id || ''),
                email: String(acc.email || '').trim().toLowerCase(),
                name: String(acc.name || ''),
                ip: normalizeIp(acc.ip || resolvedIp),
                device_id: sanitizeDeviceToken(acc.device_id || ''),
                device_fp: sanitizeDeviceToken(acc.device_fp || ''),
                user_agent: String(acc.user_agent || ''),
                device_label: String(acc.device_label || parseDeviceLabel(acc.user_agent || '')),
                registered_at: acc.registered_at || new Date()
            });
        }
    }

    const sortedAccounts = Array.from(mergedMap.values()).sort(
        (a, b) => new Date(a.registered_at).getTime() - new Date(b.registered_at).getTime()
    );

    const analysis = await analyzeClusterIntent({
        userIds: sortedAccounts.map(a => a.user_id).filter(Boolean),
        events: sortedAccounts,
        policy
    });

    const now = Date.now();
    const accounts24h = sortedAccounts.filter(a => (now - new Date(a.registered_at).getTime()) <= DAY_MS).length;

    // Lưu làm tươi phân tích vào RegistrationAlert nếu tồn tại (không đổi status)
    if (alertDoc && alertDoc._id && isMongoReady()) {
        await RegistrationAlert.updateOne(
            { _id: alertDoc._id },
            {
                $set: {
                    account_count: sortedAccounts.length,
                    accounts_24h: accounts24h,
                    accounts: sortedAccounts.slice(-MAX_ALERT_ACCOUNTS),
                    risk_score: analysis.risk_score,
                    risk_level: analysis.risk_level,
                    suspected_purposes: analysis.suspected_purposes,
                    primary_purpose: analysis.primary_purpose,
                    evidence_tags: analysis.evidence_tags,
                    recommended_action: analysis.recommended_action
                }
            }
        ).catch(() => {});
    }

    const enrichedAccounts = sortedAccounts.map((acc, idx) => {
        const statKey = acc.user_id || acc.email;
        const st = analysis.perAccountStats[statKey] || {
            xu: 20,
            xu_lifetime: 20,
            streak: 0,
            streak_last_claimed: '',
            commentCount: 0,
            watchCount: 0,
            distinctMoviesWatched: 0,
            hasXuActivity: false,
            isTempMail: isDisposableEmail(acc.email),
            lastLoginAt: null
        };
        return {
            ...acc,
            is_primary_account: idx === 0,
            xu: st.xu,
            xu_lifetime: st.xu_lifetime,
            streak: st.streak,
            streak_last_claimed: st.streak_last_claimed,
            commentCount: st.commentCount,
            watchCount: st.watchCount,
            distinctMoviesWatched: st.distinctMoviesWatched,
            hasXuActivity: st.hasXuActivity,
            isTempMail: st.isTempMail,
            lastLoginAt: st.lastLoginAt
        };
    });

    const latestAcc = sortedAccounts[sortedAccounts.length - 1] || {};
    const finalIp = resolvedIp || latestAcc.ip || '';
    const finalDevId = resolvedDevId || latestAcc.device_id || '';
    const finalDevFp = resolvedDevFp || latestAcc.device_fp || '';

    return {
        _id: alertDoc?._id || null,
        cluster_key: alertDoc?.cluster_key || `${resolvedType}:${resolvedType === 'device' ? (finalDevId || finalDevFp) : finalIp}`,
        cluster_type: resolvedType,
        ip: finalIp,
        device_id: finalDevId,
        device_fp: finalDevFp,
        device_label: alertDoc?.device_label || latestAcc.device_label || parseDeviceLabel(latestAcc.user_agent || ''),
        account_count: enrichedAccounts.length,
        accounts_24h: accounts24h,
        accounts: enrichedAccounts,
        risk_score: analysis.risk_score,
        risk_level: analysis.risk_level,
        suspected_purposes: analysis.suspected_purposes,
        primary_purpose: analysis.primary_purpose,
        evidence_tags: analysis.evidence_tags,
        recommended_action: analysis.recommended_action,
        blocked_attempts: alertDoc?.blocked_attempts || 0,
        status: alertDoc?.status || 'open',
        admin_note: alertDoc?.admin_note || '',
        resolved_by: alertDoc?.resolved_by || '',
        resolved_at: alertDoc?.resolved_at || null,
        last_triggered_at: alertDoc?.last_triggered_at || latestAcc.registered_at || new Date(),
        created_at: alertDoc?.created_at || sortedAccounts[0]?.registered_at || new Date(),
        is_ip_blocked: Boolean(finalIp && blockedIpMap.has(normalizeIp(finalIp))),
        is_device_blocked: Boolean(
            (finalDevId && blockedDeviceMap.has(sanitizeDeviceToken(finalDevId))) ||
            (finalDevFp && blockedDeviceMap.has(sanitizeDeviceToken(finalDevFp)))
        ),
        is_ip_whitelisted: Boolean(finalIp && whitelistIpMap.has(normalizeIp(finalIp))),
        perAccountStats: analysis.perAccountStats
    };
}

async function updateAlertStatus(alertId, { status, admin_note, adminEmail = 'admin' } = {}) {
    if (!isMongoReady()) throw new Error('MongoDB chưa sẵn sàng.');
    if (!alertId || !mongoose.Types.ObjectId.isValid(String(alertId))) {
        throw new Error('ID cảnh báo không hợp lệ.');
    }

    const updateFields = {};
    if (status !== undefined) {
        const cleanStatus = String(status).trim();
        if (!VALID_ALERT_STATUS.has(cleanStatus)) {
            throw new Error('Trạng thái cảnh báo không hợp lệ (chỉ chấp nhận: open, resolved, dismissed).');
        }
        updateFields.status = cleanStatus;
        if (cleanStatus === 'open') {
            updateFields.resolved_by = '';
            updateFields.resolved_at = null;
        } else {
            updateFields.resolved_by = String(adminEmail || 'admin').slice(0, 120);
            updateFields.resolved_at = new Date();
        }
    }

    if (admin_note !== undefined) {
        updateFields.admin_note = String(admin_note || '').trim().slice(0, 1000);
    }

    const updated = await RegistrationAlert.findByIdAndUpdate(
        alertId,
        { $set: updateFields },
        { returnDocument: 'after' }
    ).lean();

    if (!updated) throw new Error('Không tìm thấy cảnh báo.');
    return updated;
}

async function getOpenAlertNotifications(limit = 12) {
    if (!isMongoReady()) return [];
    const safeLimit = clampInt(limit, 1, 50, 12);

    try {
        const alerts = await RegistrationAlert.find({ status: 'open' })
            .sort({ risk_score: -1, last_triggered_at: -1 })
            .limit(safeLimit)
            .select('_id cluster_type ip device_id device_fp device_label account_count accounts_24h risk_score risk_level primary_purpose last_triggered_at created_at')
            .lean();

        return (alerts || []).map((alert) => {
            const isDevice = alert.cluster_type === 'device';
            const shortKey = isDevice
                ? (alert.device_label ? `${alert.device_label} (${shortDeviceHash(alert.device_id || alert.device_fp)})` : shortDeviceHash(alert.device_id || alert.device_fp))
                : (alert.ip || 'IP ẩn');
            const label = isDevice ? `Thiết bị ${shortKey}` : `IP ${shortKey}`;
            const msg = `${alert.primary_purpose || 'Tạo nhiều tài khoản bất thường'} • ${alert.accounts_24h || 0} TK trong 24h (Rủi ro ${alert.risk_score || 0}/100)`;
            const alertIdStr = String(alert._id);

            return {
                id: `reg_abuse_${alertIdStr}`,
                alertId: alertIdStr,
                type: 'security',
                category: 'security',
                severity: alert.risk_level || 'medium',
                risk_score: alert.risk_score || 0,
                cluster_type: alert.cluster_type,
                account_count: alert.account_count || 0,
                accounts_24h: alert.accounts_24h || 0,
                primary_purpose: alert.primary_purpose || '',
                title: `Cảnh báo Spam ĐK: ${label} (${alert.account_count || 0} TK)`,
                message: msg,
                desc: msg,
                icon: 'shield-alert',
                badgeColor: (alert.risk_level === 'critical' || alert.risk_level === 'high') ? 'rose' : 'amber',
                link: `/security?tab=reg-abuse&alert=${alertIdStr}`,
                read: false,
                time: alert.last_triggered_at || alert.created_at
            };
        });
    } catch (err) {
        console.warn('[RegAntiSpam] getOpenAlertNotifications warn:', err.message);
        return [];
    }
}

module.exports = {
    DEFAULT_POLICY,
    normalizeIp,
    sanitizeDeviceToken,
    parseDeviceLabel,
    isDisposableEmail,
    getPolicyDoc,
    invalidatePolicyCache,
    evaluatePreRegister,
    recordBlockedAttempt,
    analyzeClusterIntent,
    recordAndAnalyzeRegistration,
    getOverviewAndClusters,
    inspectCluster,
    setBlockedIp,
    setBlockedDevice,
    setWhitelistIp,
    updatePolicy,
    updateAlertStatus,
    getOpenAlertNotifications
};
