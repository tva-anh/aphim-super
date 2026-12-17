/**
 * middleware/auth.middleware.js
 * Xác thực JWT Supabase & APhim TV Session Token — bảo vệ các route cần đăng nhập
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { supabaseAdmin } = require('../lib/supabase');
const tvFleet = require('../lib/tvFleet.service');

// Bounded LRU RAM micro-cache (12s, max 1000) cho Web Supabase JWT nhằm triệt tiêu 2 external round-trips mỗi API call
const WEB_AUTH_CACHE_TTL_MS = 12 * 1000;
const MAX_WEB_AUTH_CACHE_ENTRIES = 1000;
const _webAuthCache = new Map(); // sha256(token) -> { user, profile, userId, ts, expMs }
const _userTokenIndex = new Map(); // userId -> Set<tokenHash>

function hashAuthToken(token) {
    return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

function extractJwtExpMs(token) {
    try {
        const parts = String(token || '').split('.');
        if (parts.length !== 3) return 0;
        const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
        const expSec = Number(payload && payload.exp);
        return Number.isFinite(expSec) && expSec > 0 ? expSec * 1000 : 0;
    } catch (_) {
        return 0;
    }
}

function removeWebAuthHash(tokenHash) {
    const existing = _webAuthCache.get(tokenHash);
    if (!existing) return;
    _webAuthCache.delete(tokenHash);
    if (existing.userId) {
        const set = _userTokenIndex.get(existing.userId);
        if (set) {
            set.delete(tokenHash);
            if (set.size === 0) _userTokenIndex.delete(existing.userId);
        }
    }
}

function getCachedWebAuth(token) {
    if (!token) return null;
    const tokenHash = hashAuthToken(token);
    const entry = _webAuthCache.get(tokenHash);
    if (!entry) return null;
    const now = Date.now();
    if ((now - entry.ts >= WEB_AUTH_CACHE_TTL_MS) || (entry.expMs && now >= entry.expMs - 2000)) {
        removeWebAuthHash(tokenHash);
        return null;
    }
    // Touch LRU recency
    _webAuthCache.delete(tokenHash);
    _webAuthCache.set(tokenHash, entry);
    return {
        user: entry.user,
        profile: entry.profile ? { ...entry.profile } : {}
    };
}

function setCachedWebAuth(token, user, profile) {
    if (!token || !user || !user.id) return;
    const tokenHash = hashAuthToken(token);
    const userId = String(user.id);
    if (_webAuthCache.has(tokenHash)) {
        removeWebAuthHash(tokenHash);
    } else if (_webAuthCache.size >= MAX_WEB_AUTH_CACHE_ENTRIES) {
        const oldestHash = _webAuthCache.keys().next().value;
        if (oldestHash !== undefined) removeWebAuthHash(oldestHash);
    }
    const expMs = extractJwtExpMs(token);
    _webAuthCache.set(tokenHash, {
        user,
        profile: profile ? { ...profile } : {},
        userId,
        ts: Date.now(),
        expMs
    });
    let set = _userTokenIndex.get(userId);
    if (!set) {
        set = new Set();
        _userTokenIndex.set(userId, set);
    }
    set.add(tokenHash);
}

function invalidateAuthTokenCache(userId) {
    if (!userId) {
        _webAuthCache.clear();
        _userTokenIndex.clear();
        return;
    }
    const cleanId = String(userId).trim();
    const set = _userTokenIndex.get(cleanId);
    if (!set) return;
    for (const tokenHash of Array.from(set)) {
        _webAuthCache.delete(tokenHash);
    }
    _userTokenIndex.delete(cleanId);
}
global.invalidateAuthTokenCache = invalidateAuthTokenCache;

async function loadSupabaseProfile(userId) {
    const { data } = await supabaseAdmin
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .single();
    return data || {};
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

        // 1. Ưu tiên kiểm tra APhim Smart TV Session Token (local HS256 + 60s RAM cache)
        const tvDecoded = verifyTvSessionToken(token);
        if (tvDecoded) {
            const headerHwId = String(req.headers['x-tv-hardware-id'] || '').trim();
            const sessionCheck = await tvFleet.getCachedTvSessionCheck(
                tvDecoded.sid,
                tvDecoded.tvId,
                headerHwId
            );

            if (sessionCheck.banned) {
                return res.status(403).json({
                    success: false,
                    code: 'TV_DEVICE_BANNED',
                    message: 'Thiết bị Smart TV này đã bị quản trị viên khóa truy cập.'
                });
            }

            if (sessionCheck.revoked) {
                return res.status(401).json({
                    success: false,
                    code: 'SESSION_REVOKED',
                    message: 'Phiên đăng nhập Smart TV đã bị thu hồi. Vui lòng đăng nhập lại.'
                });
            }

            const profile = await tvFleet.getCachedTvUserProfile(tvDecoded.sub, loadSupabaseProfile);

            if (profile?.is_blocked) {
                return res.status(403).json({ success: false, message: 'Tài khoản của bạn đã bị khóa.' });
            }

            const sid = String(tvDecoded.sid || '');
            const tvId = String(tvDecoded.tvId || sessionCheck.doc?.tv_id || '');
            req.tvSessionId = sid;
            req.tvId = tvId;

            req.user = {
                id: tvDecoded.sub,
                email: tvDecoded.email || profile?.email || '',
                isTvSession: true,
                tvId,
                sessionId: sid,
                profile: profile || {}
            };
            return next();
        }

        // 2. Xác thực token với Supabase (luồng web/mobile + bounded 12s LRU RAM micro-cache)
        const bypassAuthCache = Boolean(req.query && (req.query.fresh === '1' || req.query.fresh === 'true'));
        if (!bypassAuthCache) {
            const cachedWeb = getCachedWebAuth(token);
            if (cachedWeb) {
                if (cachedWeb.profile?.is_blocked) {
                    return res.status(403).json({ success: false, message: 'Tài khoản của bạn đã bị khóa.' });
                }
                req.user = { ...cachedWeb.user, profile: cachedWeb.profile || {} };
                req._authCacheHit = true;
                return next();
            }
        }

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
            invalidateAuthTokenCache(user.id);
            return res.status(403).json({ success: false, message: 'Tài khoản của bạn đã bị khóa.' });
        }

        setCachedWebAuth(token, user, profile || {});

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
                const headerHwId = String(req.headers['x-tv-hardware-id'] || '').trim();
                const sessionCheck = await tvFleet.getCachedTvSessionCheck(
                    tvDecoded.sid,
                    tvDecoded.tvId,
                    headerHwId
                );
                if (sessionCheck.banned || sessionCheck.revoked) {
                    return next();
                }

                const profile = await tvFleet.getCachedTvUserProfile(tvDecoded.sub, loadSupabaseProfile);
                if (!profile?.is_blocked) {
                    const sid = String(tvDecoded.sid || '');
                    const tvId = String(tvDecoded.tvId || sessionCheck.doc?.tv_id || '');
                    req.tvSessionId = sid;
                    req.tvId = tvId;
                    req.user = {
                        id: tvDecoded.sub,
                        email: tvDecoded.email || profile?.email || '',
                        isTvSession: true,
                        tvId,
                        sessionId: sid,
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

module.exports = { requireAuth, optionalAuth, signTvSessionToken, verifyTvSessionToken, invalidateAuthTokenCache };
