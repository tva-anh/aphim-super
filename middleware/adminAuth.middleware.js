/**
 * middleware/adminAuth.middleware.js
 * Bảo vệ các route admin — chỉ cho phép role 'admin'
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { supabaseAdmin } = require('../lib/supabase');

const ADMIN_SESSION_SECRET = crypto
    .createHash('sha256')
    .update(String(process.env.JWT_SECRET || process.env.SUPABASE_SERVICE_KEY || 'aphim-admin-fallback-secret') + ':aphim-admin-session-v2')
    .digest('hex');

function signAdminSessionToken(payload) {
    return jwt.sign(
        {
            sub: payload.id || payload.sub,
            email: payload.email || '',
            role: 'admin',
            typ: 'aphim_admin_session'
        },
        ADMIN_SESSION_SECRET,
        { algorithm: 'HS256', expiresIn: '7d' }
    );
}

function verifyAdminSessionToken(token) {
    if (!token || typeof token !== 'string') return null;
    try {
        const decoded = jwt.verify(token, ADMIN_SESSION_SECRET, { algorithms: ['HS256'] });
        if (decoded && decoded.typ === 'aphim_admin_session' && decoded.role === 'admin' && decoded.sub) {
            return decoded;
        }
    } catch (_) {}
    return null;
}

const ADMIN_AUTH_CACHE_TTL_MS = 60_000;
const ADMIN_AUTH_CACHE_MAX_ENTRIES = 200;
const adminAuthCache = new Map();

function hashAuthToken(token) {
    return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function setAdminAuthCacheEntry(key, entry) {
    if (!key) return;
    if (adminAuthCache.has(key)) {
        adminAuthCache.delete(key);
    } else if (adminAuthCache.size >= ADMIN_AUTH_CACHE_MAX_ENTRIES) {
        const oldestKey = adminAuthCache.keys().next().value;
        if (oldestKey !== undefined) adminAuthCache.delete(oldestKey);
    }
    adminAuthCache.set(key, entry);
}

function getAdminAuthCacheEntry(key) {
    if (!key) return null;
    const entry = adminAuthCache.get(key);
    if (!entry) return null;
    if (Date.now() >= entry.expiresAt) {
        adminAuthCache.delete(key);
        return null;
    }
    // Refresh recency for LRU behavior
    adminAuthCache.delete(key);
    adminAuthCache.set(key, entry);
    return entry;
}

function cacheVerifiedAdmin(user, profile, token = null) {
    if (!user || !profile || profile.role !== 'admin' || profile.is_blocked) return;
    const userId = String(user.id || profile.id || '');
    if (!userId) return;
    const expiresAt = Date.now() + ADMIN_AUTH_CACHE_TTL_MS;
    const tokenHash = token ? hashAuthToken(token) : null;
    const payload = { user, profile, userId, tokenHash, expiresAt };
    setAdminAuthCacheEntry(`uid:${userId}`, payload);
    if (tokenHash) {
        setAdminAuthCacheEntry(`tok:${tokenHash}`, payload);
    }
}

function invalidateAdminAuthCache(userIdOrToken) {
    if (!userIdOrToken) {
        adminAuthCache.clear();
        return;
    }
    const raw = String(userIdOrToken).trim();
    if (!raw) return;
    const tokenHash = hashAuthToken(raw);
    adminAuthCache.delete(`uid:${raw}`);
    adminAuthCache.delete(`tok:${raw}`);
    adminAuthCache.delete(`tok:${tokenHash}`);
    for (const [key, entry] of adminAuthCache.entries()) {
        if (
            entry.userId === raw ||
            (entry.profile && String(entry.profile.id) === raw) ||
            (entry.tokenHash && (entry.tokenHash === raw || entry.tokenHash === tokenHash))
        ) {
            adminAuthCache.delete(key);
        }
    }
}

function extractCookieValue(cookieHeader, name) {
    if (!cookieHeader || typeof cookieHeader !== 'string' || !name) return null;
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(?:^|;\\s*)${escaped}=([^;]*)`);
    const match = cookieHeader.match(regex);
    if (!match) return null;
    const rawVal = match[1].trim();
    if (!rawVal) return null;
    try {
        return decodeURIComponent(rawVal);
    } catch (_) {
        return rawVal;
    }
}

async function requireAdmin(req, res, next) {
    try {
        const cookieHeader = req.headers.cookie || '';
        const sessionCookie = (req.cookies && req.cookies.aphim_admin_session) || extractCookieValue(cookieHeader, 'aphim_admin_session');

        const authHeader = req.headers.authorization || '';
        let token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
        if (token === 'null' || token === 'undefined' || !token) {
            token = null;
        }

        if (!token && req.cookies) {
            token = req.cookies.adminToken || req.cookies.cinestream_admin_token || req.cookies.aphim_admin_token || req.cookies['sb-access-token'] || req.cookies.token;
        }

        if (!token && cookieHeader) {
            token = extractCookieValue(cookieHeader, 'aphim_admin_token')
                || extractCookieValue(cookieHeader, 'adminToken')
                || extractCookieValue(cookieHeader, 'cinestream_admin_token')
                || extractCookieValue(cookieHeader, 'sb-access-token')
                || extractCookieValue(cookieHeader, 'token');
        }

        if (!sessionCookie && !token) {
            return res.status(401).json({ success: false, message: 'Truy cập bị từ chối — thiếu admin token.' });
        }

        let user = null;
        let userId = null;
        let profile = null;
        let profErr = null;
        let verifiedSession = null;
        let tokenVerified = false;

        // ⚡ 1. Ưu tiên xác thực local HMAC cookie `aphim_admin_session` trước (<1ms, 0 RTT mạng)
        if (sessionCookie) {
            verifiedSession = verifyAdminSessionToken(sessionCookie);
            if (verifiedSession && verifiedSession.sub) {
                userId = String(verifiedSession.sub);
                user = { id: userId, email: verifiedSession.email || '' };
            }
        }

        // Hỗ trợ trường hợp client gửi thẳng signed HMAC session token trong Authorization/cookie token
        if (!userId && token) {
            const tokenSession = verifyAdminSessionToken(token);
            if (tokenSession && tokenSession.sub) {
                userId = String(tokenSession.sub);
                user = { id: userId, email: tokenSession.email || '' };
                tokenVerified = true;
            }
        }

        // ⚡ 2. Kiểm tra RAM TTL auth cache (60s, max 200 entries) theo userId hoặc sha256(token)
        if (userId) {
            const cachedByUid = getAdminAuthCacheEntry(`uid:${userId}`);
            if (cachedByUid && cachedByUid.profile) {
                user = cachedByUid.user || user;
                profile = cachedByUid.profile;
            }
        } else if (token) {
            const cachedByTok = getAdminAuthCacheEntry(`tok:${hashAuthToken(token)}`);
            if (cachedByTok && cachedByTok.user && cachedByTok.profile) {
                user = cachedByTok.user;
                userId = String(user.id || cachedByTok.userId);
                profile = cachedByTok.profile;
                tokenVerified = true;
            }
        }

        // 🌐 3. Chỉ fallback gọi remote Supabase `auth.getUser(token)` khi chưa xác thực được qua local HMAC hoặc RAM cache
        if (!userId && token) {
            try {
                const { data: authData, error } = await supabaseAdmin.auth.getUser(token);
                if (!error && authData && authData.user) {
                    user = authData.user;
                    userId = String(user.id);
                    tokenVerified = true;
                    const cachedAfterAuth = getAdminAuthCacheEntry(`uid:${userId}`);
                    if (cachedAfterAuth && cachedAfterAuth.profile) {
                        profile = cachedAfterAuth.profile;
                    }
                }
            } catch (e) {}
        }

        if (!userId) {
            return res.status(401).json({ success: false, message: 'Admin token không hợp lệ hoặc phiên làm việc đã kết thúc.' });
        }

        if (!profile) {
            const resProf = await supabaseAdmin
                .from('profiles')
                .select('id, email, role, is_blocked, name, avatar_url')
                .eq('id', userId)
                .single();
            profile = resProf?.data || null;
            profErr = resProf?.error || null;

            if ((profErr || !profile) && user?.email) {
                const { data: profByEmail } = await supabaseAdmin
                    .from('profiles')
                    .select('id, email, role, is_blocked, name, avatar_url')
                    .eq('email', user.email)
                    .single();
                if (profByEmail) {
                    profile = profByEmail;
                    profErr = null;
                }
            }
        }

        if (profErr || !profile || profile.role !== 'admin') {
            invalidateAdminAuthCache(userId);
            if (token) invalidateAdminAuthCache(token);
            try {
                const SecurityLog = require('../models/SecurityLog');
                if (SecurityLog && typeof SecurityLog.create === 'function') {
                    SecurityLog.create({
                        user_id: userId || '',
                        email: user?.email || 'unauthorized',
                        action: 'admin_unauthorized_access',
                        ip_address: req.headers['cf-connecting-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip || '',
                        user_agent: req.headers['user-agent'] || '',
                        status: 'blocked',
                        note: `Cố tình truy cập trái phép API quản trị [${req.method} ${req.originalUrl}] không có vai trò admin`
                    }).catch(() => {});
                }
            } catch (e) {}
            return res.status(403).json({ success: false, message: 'Bạn không có quyền truy cập khu vực admin.' });
        }

        if (profile.is_blocked) {
            invalidateAdminAuthCache(userId);
            if (token) invalidateAdminAuthCache(token);
            return res.status(403).json({ success: false, message: 'Tài khoản admin đã bị khóa.' });
        }

        // Lưu kết quả xác thực vào RAM TTL cache (60s, max 200 entries)
        cacheVerifiedAdmin(user, profile, tokenVerified ? token : null);

        // Tự động cấp cookie phiên ký số chuẩn nếu admin đang có token sống nhưng chưa có session cookie hợp lệ
        if (!verifiedSession && userId) {
            try {
                const signedSession = signAdminSessionToken({ id: userId, email: profile.email || user?.email || '' });
                res.cookie('aphim_admin_session', signedSession, {
                    path: '/',
                    maxAge: 7 * 24 * 60 * 60 * 1000,
                    httpOnly: true,
                    sameSite: 'Lax',
                    secure: process.env.NODE_ENV === 'production' || req.secure || req.headers['x-forwarded-proto'] === 'https'
                });
            } catch (_) {}
        }

        req.admin = { ...user, profile };
        next();

    } catch (err) {
        console.error('[Admin Auth Middleware]', err.message);
        return res.status(500).json({ success: false, message: 'Lỗi xác thực admin.' });
    }
}

module.exports = {
    requireAdmin,
    signAdminSessionToken,
    verifyAdminSessionToken,
    invalidateAdminAuthCache,
    extractCookieValue
};
