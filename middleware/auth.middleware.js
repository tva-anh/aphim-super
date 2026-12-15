/**
 * middleware/auth.middleware.js
 * Xác thực JWT Supabase & APhim TV Session Token — bảo vệ các route cần đăng nhập
 */
const jwt = require('jsonwebtoken');
const { supabaseAdmin } = require('../lib/supabase');
const TvDeviceSession = require('../models/TvDeviceSession');

const TV_SESSION_TOUCH_INTERVAL_MS = 5 * 60 * 1000;

/**
 * Kiểm tra trạng thái phiên Smart TV (revoked / cập nhật last_active_at non-blocking)
 * Non-fatal nếu MongoDB tạm thời không khả dụng.
 * @param {string} sid
 * @returns {Promise<{ revoked: boolean }>}
 */
async function checkTvDeviceSession(sid) {
    const cleanSid = String(sid || '').trim();
    if (!cleanSid) return { revoked: false };
    try {
        const doc = await TvDeviceSession.findOne({ session_id: cleanSid }).maxTimeMS(2500).lean();
        if (!doc) return { revoked: false };
        if (doc.revoked === true) {
            return { revoked: true };
        }
        const lastActiveMs = doc.last_active_at ? new Date(doc.last_active_at).getTime() : 0;
        if (!lastActiveMs || (Date.now() - lastActiveMs > TV_SESSION_TOUCH_INTERVAL_MS)) {
            TvDeviceSession.updateOne(
                { session_id: cleanSid },
                { $set: { last_active_at: new Date() } }
            ).catch(() => {});
        }
        return { revoked: false };
    } catch (_) {
        return { revoked: false };
    }
}

/**
 * Derive secret ổn định cho APhim Smart TV session token (HS256, 90 ngày)
 */
function getTvSessionSecret() {
    const base = process.env.JWT_SECRET || process.env.SUPABASE_SERVICE_KEY || 'aphim-tv-session-fallback';
    return `${base}:aphim-tv-session-v1`;
}

/**
 * Ký APhim Smart TV Session Token (HS256, hạn 90 ngày)
 * @param {{ id: string, email?: string, tvId?: string, sessionId?: string }} payload
 * @returns {string}
 */
function signTvSessionToken({ id, email = '', tvId = '', sessionId = '' } = {}) {
    if (!id) {
        throw new Error('signTvSessionToken requires a valid user id');
    }
    return jwt.sign(
        {
            sub: String(id),
            email: String(email || ''),
            tvId: String(tvId || ''),
            sid: String(sessionId || ''),
            typ: 'aphim_tv_session'
        },
        getTvSessionSecret(),
        {
            algorithm: 'HS256',
            expiresIn: '90d'
        }
    );
}

/**
 * Xác minh APhim Smart TV Session Token (trả về decoded payload hoặc null)
 * @param {string} token
 * @returns {object|null}
 */
function verifyTvSessionToken(token) {
    if (!token || typeof token !== 'string') return null;
    try {
        const decoded = jwt.verify(token, getTvSessionSecret(), { algorithms: ['HS256'] });
        if (!decoded || decoded.typ !== 'aphim_tv_session' || !decoded.sub) {
            return null;
        }
        return decoded;
    } catch (_) {
        return null;
    }
}

/**
 * Trích xuất JWT an toàn từ Authorization Bearer header hoặc cookie cinestream_token
 */
function extractAuthToken(req) {
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
        const bearer = authHeader.slice(7).trim();
        if (bearer && bearer !== 'null' && bearer !== 'undefined') {
            return bearer;
        }
    }

    if (req.headers.cookie) {
        const match = String(req.headers.cookie).match(/(?:^|;\s*)cinestream_token=([^;]+)/);
        if (match && match[1]) {
            try {
                const decoded = decodeURIComponent(match[1].trim());
                if (decoded && decoded !== 'null' && decoded !== 'undefined') {
                    return decoded;
                }
            } catch (_) {
                return null;
            }
        }
    }

    return null;
}

/**
 * Middleware: Yêu cầu user đăng nhập (hỗ trợ cả TV Session JWT & Supabase JWT)
 */
async function requireAuth(req, res, next) {
    try {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        const token = extractAuthToken(req);

        if (!token) {
            return res.status(401).json({ success: false, message: 'Chưa đăng nhập — thiếu token xác thực.' });
        }

        // 1. Ưu tiên kiểm tra APhim Smart TV Session Token (local HS256, 0ms)
        const tvDecoded = verifyTvSessionToken(token);
        if (tvDecoded) {
            const sessionCheck = await checkTvDeviceSession(tvDecoded.sid);
            if (sessionCheck.revoked) {
                return res.status(401).json({
                    success: false,
                    code: 'SESSION_REVOKED',
                    message: 'Phiên đăng nhập trên TV này đã bị đăng xuất từ xa.'
                });
            }

            const { data: profile } = await supabaseAdmin
                .from('profiles')
                .select('*')
                .eq('id', tvDecoded.sub)
                .single();

            if (profile?.is_blocked) {
                return res.status(403).json({ success: false, message: 'Tài khoản của bạn đã bị khóa.' });
            }

            req.user = {
                id: tvDecoded.sub,
                email: tvDecoded.email || profile?.email || '',
                isTvSession: true,
                tvId: tvDecoded.tvId || '',
                sessionId: tvDecoded.sid || '',
                profile: profile || {}
            };
            return next();
        }

        // 2. Xác thực token với Supabase (luồng web/mobile gốc)
        const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);

        if (error || !user) {
            return res.status(401).json({ success: false, message: 'Token không hợp lệ hoặc đã hết hạn.' });
        }

        // Lấy profile từ bảng profiles
        const { data: profile } = await supabaseAdmin
            .from('profiles')
            .select('*')
            .eq('id', user.id)
            .single();

        if (profile?.is_blocked) {
            return res.status(403).json({ success: false, message: 'Tài khoản của bạn đã bị khóa.' });
        }

        // Gắn user vào request để các route dùng tiếp
        req.user = { ...user, profile: profile || {} };
        next();

    } catch (err) {
        console.error('[Auth Middleware]', err.message);
        return res.status(500).json({ success: false, message: 'Lỗi xác thực server.' });
    }
}

/**
 * Middleware: Optional auth — không bắt buộc đăng nhập
 */
async function optionalAuth(req, res, next) {
    try {
        const token = extractAuthToken(req);

        if (token) {
            const tvDecoded = verifyTvSessionToken(token);
            if (tvDecoded) {
                const sessionCheck = await checkTvDeviceSession(tvDecoded.sid);
                if (sessionCheck.revoked) {
                    return next();
                }

                const { data: profile } = await supabaseAdmin
                    .from('profiles')
                    .select('*')
                    .eq('id', tvDecoded.sub)
                    .single();
                if (!profile?.is_blocked) {
                    req.user = {
                        id: tvDecoded.sub,
                        email: tvDecoded.email || profile?.email || '',
                        isTvSession: true,
                        tvId: tvDecoded.tvId || '',
                        sessionId: tvDecoded.sid || '',
                        profile: profile || {}
                    };
                }
                return next();
            }

            const { data: { user } } = await supabaseAdmin.auth.getUser(token);
            if (user) {
                const { data: profile } = await supabaseAdmin
                    .from('profiles')
                    .select('*')
                    .eq('id', user.id)
                    .single();
                req.user = { ...user, profile: profile || {} };
            }
        }
        next();
    } catch (err) {
        next(); // Bỏ qua lỗi auth khi optional
    }
}

module.exports = { requireAuth, optionalAuth, signTvSessionToken, verifyTvSessionToken };
