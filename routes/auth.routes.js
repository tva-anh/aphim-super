/**
 * routes/auth.routes.js
 * Đăng ký, đăng nhập, profile — dùng Supabase Auth
 */
const express = require('express');
const router = express.Router();
const { supabase, supabaseAdmin, createStatelessSupabaseClient } = require('../lib/supabase');
const { isBase64ImageDataUrl, uploadAvatarIfBase64, stripBase64FromMetadata } = require('../lib/avatarStorage');
const { pickDefaultAnimeAvatar, isLegacyDicebearUrl, sanitizePresetAvatarUrl } = require('../lib/defaultAvatars');
const { requireAuth, invalidateAuthTokenCache } = require('../middleware/auth.middleware');
const rateLimit = require('express-rate-limit');
const logger = require('../lib/logger');
const SecurityLog = require('../models/SecurityLog');
const DeletedAccount = require('../models/DeletedAccount');
const AdminLog = require('../models/AdminLog');
const WatchHistory = require('../models/WatchHistory');
const Playlist = require('../models/Playlist');
const regAntiSpam = require('../lib/regAntiSpam.service');

function extractSlugString(item) {
    if (!item) return '';
    if (typeof item === 'string') return item.trim().toLowerCase();
    if (typeof item === 'object') {
        return String(item.slug || item.id || '').trim().toLowerCase();
    }
    return '';
}

function normalizeRichMovieEntry(item, fallbackSlug) {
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
    if (item.year !== undefined && item.year !== null && item.year !== '') clean.year = item.year;
    return clean;
}

function normalizeFavoriteSlugs(rawFavorites, maxLen = 200) {
    if (!Array.isArray(rawFavorites)) return [];
    const seen = new Set();
    const out = [];
    for (const item of rawFavorites) {
        const slug = extractSlugString(item);
        if (!slug || seen.has(slug)) continue;
        seen.add(slug);
        out.push(normalizeRichMovieEntry(item, slug));
        if (out.length >= maxLen) break;
    }
    return out;
}

function normalizePlaylistDocs(rawPlaylists, maxPlaylists = 50, maxMovies = 200) {
    if (!Array.isArray(rawPlaylists)) return [];
    const seenIds = new Set();
    const out = [];
    for (let i = 0; i < rawPlaylists.length && out.length < maxPlaylists; i++) {
        const pl = rawPlaylists[i];
        if (!pl || typeof pl !== 'object' || Array.isArray(pl)) continue;
        const rawId = String(pl.id || '').trim().slice(0, 120);
        const rawName = String(pl.name || '').trim().slice(0, 160);
        if (!rawId && !rawName) continue;
        const id = rawId || `pl_${Date.now()}_${i}`;
        if (seenIds.has(id)) continue;
        seenIds.add(id);

        const description = typeof pl.description === 'string' ? pl.description.trim().slice(0, 500) : '';
        const seenMovies = new Set();
        const movies = [];
        if (Array.isArray(pl.movies)) {
            for (const m of pl.movies) {
                const slug = extractSlugString(m);
                if (!slug || seenMovies.has(slug)) continue;
                seenMovies.add(slug);
                movies.push(normalizeRichMovieEntry(m, slug));
                if (movies.length >= maxMovies) break;
            }
        }
        const parsedDate = (pl.created_at || pl.createdAt) ? new Date(pl.created_at || pl.createdAt) : null;
        out.push({
            id,
            name: rawName || 'Danh sách phát',
            description,
            movies,
            created_at: (parsedDate && !Number.isNaN(parsedDate.getTime())) ? parsedDate : new Date()
        });
    }
    return out;
}

// Shared per-user in-process async mutex (coordinated with history.routes.js & tv.routes.js)
async function withUserProfileLock(userId, fn) {
    const locks = (global.__aphimUserMetaLocks = global.__aphimUserMetaLocks || new Map());
    const key = String(userId || '').trim();
    if (!key) return Promise.resolve().then(fn);
    const prev = locks.get(key) || Promise.resolve();
    let release;
    const current = new Promise(resolve => { release = resolve; });
    const tail = prev.catch(() => {}).then(() => current);
    locks.set(key, tail);
    await prev.catch(() => {});
    try {
        return await fn();
    } finally {
        release();
        if (locks.get(key) === tail) {
            locks.delete(key);
        }
    }
}

function buildSessionExpiryFields(session) {
    const expiresIn = Number(session?.expires_in) || 3600;
    const expiresAt = session?.expires_at
        ? Number(session.expires_at) * 1000
        : (Date.now() + expiresIn * 1000);
    return { expiresIn, expiresAt };
}

function pickDefined(obj, ...keys) {
    if (!obj || typeof obj !== 'object') return undefined;
    for (const k of keys) {
        if (obj[k] !== undefined) return obj[k];
    }
    return undefined;
}

function isDangerousMediaScheme(val) {
    if (typeof val !== 'string') return false;
    const trimmed = val.trim();
    return /^(?:javascript|vbscript):/i.test(trimmed) || /^data:image\/svg/i.test(trimmed);
}

function isSafeImageUrl(val) {
    if (val === '') return true;
    if (typeof val !== 'string') return false;
    const trimmed = val.trim();
    if (!trimmed) return true;
    if (isDangerousMediaScheme(trimmed)) return false;
    return /^https?:\/\//i.test(trimmed) || trimmed.startsWith('/') || /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(trimmed);
}

function mergeUniqueStrings(existingArr, incomingArr, maxLen = 500) {
    const base = Array.isArray(existingArr) ? existingArr.map(v => String(v || '').trim()).filter(Boolean) : [];
    const seen = new Set(base);
    let addedCount = 0;
    const merged = [...base];
    if (Array.isArray(incomingArr)) {
        for (const item of incomingArr) {
            const clean = String(item || '').trim();
            if (clean && !seen.has(clean)) {
                seen.add(clean);
                merged.push(clean);
                addedCount++;
            }
        }
    }
    return { merged: merged.slice(0, maxLen), addedCount };
}

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 phút
    max: 5, // Chỉ cho phép sai 5 lần
    message: { success: false, message: 'Bạn đã thử đăng nhập sai quá nhiều lần. Vui lòng thử lại sau 15 phút.' },
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true
});

const registerLimiter = rateLimit({
    windowMs: 60 * 60 * 1000, // 1 giờ
    max: 10, // 10 lần đăng ký mỗi IP/giờ
    message: { success: false, message: 'Quá nhiều yêu cầu đăng ký, vui lòng thử lại sau 1 giờ.' },
    standardHeaders: true,
    legacyHeaders: false,
});

// Trích xuất IP thật của người dùng kể cả khi đứng sau Cloudflare / Nginx
function getClientIp(req) {
    const cfIp = req.headers['cf-connecting-ip'];
    if (cfIp && typeof cfIp === 'string' && cfIp.trim()) {
        return cfIp.split(',')[0].trim();
    }
    return (req.headers['x-forwarded-for'] ? String(req.headers['x-forwarded-for']).split(',')[0].trim() : null) ||
           req.ip ||
           req.socket?.remoteAddress ||
           'Unknown';
}

function invalidateAdminSecurityLogsCache() {
    try {
        const adminRoutes = require('./admin.routes');
        if (adminRoutes && typeof adminRoutes.invalidateAdminCache === 'function') {
            adminRoutes.invalidateAdminCache('security_logs');
        }
    } catch (_) {}
}

/**
 * Kiểm tra xem email có thuộc tài khoản đã bị Quản Trị Viên xóa vĩnh viễn hay không.
 * Ưu tiên bản ghi tombstone trong DeletedAccount (re_registered_at: null), sau đó fallback
 * sang AdminLog (action: 'delete_user') cho tài khoản bị xóa trước bản vá này.
 */
async function findDeletedAccountByEmail(cleanEmail) {
    if (!cleanEmail || typeof cleanEmail !== 'string') return null;
    const normalizedEmail = cleanEmail.trim().toLowerCase();
    if (!normalizedEmail) return null;

    try {
        const tombstone = await DeletedAccount.findOne({
            email: normalizedEmail,
            re_registered_at: null
        }).sort({ deleted_at: -1 }).lean();

        if (tombstone) {
            return {
                user_id: tombstone.user_id || '',
                email: tombstone.email || normalizedEmail,
                name: tombstone.name || '',
                deleted_by_id: tombstone.deleted_by_id || '',
                deleted_by_name: tombstone.deleted_by_name || '',
                reason: tombstone.reason || '',
                deleted_at: tombstone.deleted_at || null,
                source: 'deleted_account'
            };
        }
    } catch (tombErr) {
        console.warn('[Auth] DeletedAccount lookup warn:', tombErr.message);
    }

    try {
        const adminLog = await AdminLog.findOne({
            action: 'delete_user',
            'before.email': normalizedEmail
        }).sort({ created_at: -1 }).lean();

        if (!adminLog) return null;

        // Nếu email đã từng đăng ký mới lại sau thời điểm xóa trong AdminLog thì không coi là đã xóa nữa
        try {
            const reRegistered = await DeletedAccount.findOne({
                email: normalizedEmail,
                re_registered_at: { $ne: null }
            }).sort({ re_registered_at: -1 }).lean();

            if (reRegistered && reRegistered.re_registered_at) {
                const reRegTs = new Date(reRegistered.re_registered_at).getTime();
                const adminLogTs = adminLog.created_at ? new Date(adminLog.created_at).getTime() : 0;
                if (!Number.isNaN(reRegTs) && reRegTs >= adminLogTs) {
                    return null;
                }
            }
        } catch (reRegErr) {
            console.warn('[Auth] DeletedAccount re-register check warn:', reRegErr.message);
        }

        return {
            user_id: adminLog.target_id || '',
            email: normalizedEmail,
            name: adminLog.target_name || adminLog.before?.name || '',
            deleted_by_id: adminLog.admin_id || '',
            deleted_by_name: adminLog.admin_name || '',
            reason: adminLog.note || '',
            deleted_at: adminLog.created_at || null,
            source: 'admin_log'
        };
    } catch (adminLogErr) {
        console.warn('[Auth] AdminLog delete_user fallback warn:', adminLogErr.message);
        return null;
    }
}

const ALLOWED_NAME_ICONS = new Set([
    '🍑', '🔥', '⚡', '👑', '🎬', '🍿', '💎', '🦋',
    '🌸', '🦊', '🐱', '🐻', '🌙', '⭐', '❄️', '🍓',
    '🍒', '🍀', '🎧', '🎮', '🖤', '✨', '🐉', '🪽'
]);

function normalizeGenderValue(raw) {
    if (typeof raw !== 'string') return '';
    const v = raw.trim().toLowerCase();
    if (!v) return '';
    if (v === 'male' || v === 'nam' || v === 'm' || v === '♂') return 'male';
    if (v === 'female' || v === 'nữ' || v === 'nu' || v === 'f' || v === '♀') return 'female';
    if (v === 'other' || v === 'khác' || v === 'khac' || v === 'secret' || v === 'bí mật' || v === 'không xác định' || v === '∞') return 'other';
    return '';
}

function sanitizeNameIconValue(raw) {
    if (typeof raw !== 'string') return '';
    let clean = raw.trim();
    if (!clean) return '';
    if (clean === '\u2744') clean = '\u2744\uFE0F';
    return ALLOWED_NAME_ICONS.has(clean) ? clean : '';
}

/**
 * Kiểm tra xem tên hiển thị có chứa các danh xưng đặc quyền của Admin/BQT hay không
 */
function isReservedAdminName(name) {
    if (!name || typeof name !== 'string') return false;
    
    // Normalize: Bỏ dấu tiếng Việt, chuyển chữ thường, thay ký tự đặc biệt bằng khoảng trắng
    const normalized = name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/đ/g, 'd')
        .replace(/[^a-z0-9]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    // Các từ khóa đặc quyền
    const reservedTerms = [
        'admin',
        'administrator',
        'superadmin',
        'super admin',
        'quan tri',
        'quan tri vien',
        'ban quan tri',
        'bqt',
        'moderator',
        'mod aphim',
        'aphim mod',
        'he thong',
        'system',
        'support aphim',
        'aphim support',
        'aphim official',
        'developer',
        'dev aphim'
    ];

    for (const term of reservedTerms) {
        const regex = new RegExp(`(^|\\s)${term.replace(/\s+/g, '\\s+')}(\\s|$)`, 'i');
        if (regex.test(normalized) || regex.test(name.toLowerCase())) {
            return true;
        }
        if (['admin', 'administrator', 'superadmin', 'quan tri vien', 'ban quan tri'].includes(term)) {
            if (normalized.includes(term.replace(/\s+/g, ' '))) {
                return true;
            }
        }
    }
    return false;
}

// ── POST /api/auth/register ──────────────────────────────────────────────────
router.post('/register', registerLimiter, async (req, res) => {
    try {
        const { email, password, name, phone = '' } = req.body;
        const gender = normalizeGenderValue(req.body.gender) || 'other';
        const nameIcon = sanitizeNameIconValue(req.body.nameIcon ?? req.body.name_icon ?? '');
        const defaultAvatar = sanitizePresetAvatarUrl(req.body.avatar || req.body.avatar_url)
            || pickDefaultAnimeAvatar(String(email || name || Date.now()).trim().toLowerCase(), gender);

        if (!email || !password || !name) {
            return res.status(400).json({ success: false, message: 'Vui lòng điền đầy đủ: email, mật khẩu, tên.' });
        }

        if (isReservedAdminName(name)) {
            return res.status(400).json({
                success: false,
                message: 'Tên hiển thị chứa từ khóa đặc quyền của Admin (Admin, Quản trị viên, BQT...). Chỉ Ban Quản Trị mới có thể sử dụng tên này.'
            });
        }

        const passwordRegex = /^(?=.*[A-Za-z])(?=.*\d)[A-Za-z\d@$!%*#?&]{8,}$/;
        if (!passwordRegex.test(password)) {
            return res.status(400).json({ success: false, message: 'Mật khẩu phải ít nhất 8 ký tự, gồm ít nhất 1 chữ cái và 1 chữ số.' });
        }

        // 🛡️ Chống spam đăng ký theo IP & Thiết bị trước khi tạo tài khoản trên Supabase
        const clientIp  = getClientIp(req);
        const userAgent = String(req.headers['user-agent'] || '');
        const deviceId  = String(req.body.device_id || req.body.deviceId || req.headers['x-device-id'] || '').trim().slice(0, 128);
        const deviceFp  = String(req.body.device_fp || req.body.deviceFp || req.headers['x-device-fp'] || '').trim().slice(0, 128);

        let antiSpamCheck = { allowed: true };
        try {
            antiSpamCheck = await regAntiSpam.evaluatePreRegister({
                ip: clientIp,
                deviceId,
                deviceFp
            });
        } catch (asErr) {
            console.warn('[RegAntiSpam] Pre-register check degraded (fail-open):', asErr.message);
        }

        if (antiSpamCheck && !antiSpamCheck.allowed) {
            logger.warn(`Registration blocked for ${email}: ${antiSpamCheck.code}`, { ip: clientIp });
            regAntiSpam.recordBlockedAttempt({
                ip: clientIp,
                deviceId,
                deviceFp,
                email: email.trim().toLowerCase(),
                userAgent,
                reason: antiSpamCheck.reason,
                code: antiSpamCheck.code
            }).catch(err => console.warn('[RegAntiSpam] recordBlockedAttempt warn:', err.message));

            try {
                const adminRoutes = require('./admin.routes');
                if (adminRoutes.invalidateAdminCache) {
                    adminRoutes.invalidateAdminCache('notifications');
                }
            } catch (_) {}

            const statusCode = antiSpamCheck.httpStatus || (
                (antiSpamCheck.code === 'IP_BLOCKED' || antiSpamCheck.code === 'DEVICE_BLOCKED') ? 403 : 429
            );
            return res.status(statusCode).json({
                success: false,
                message: antiSpamCheck.message || 'Yêu cầu đăng ký tạm thời bị giới hạn do hệ thống chống spam.',
                code: antiSpamCheck.code || 'REG_SPAM_BLOCKED'
            });
        }

        // Đăng ký qua Supabase Admin để tự động xác thực email ngay lập tức (không cần SMTP)
        const { data, error } = await supabaseAdmin.auth.admin.createUser({
            email: email.trim().toLowerCase(),
            password,
            email_confirm: true,
            user_metadata: {
                name: name.trim(),
                displayName: name.trim(),
                phone,
                gender,
                nameIcon,
                name_icon: nameIcon,
                avatar_url: defaultAvatar
            }
        });

        if (error) {
            if (error.message.includes('already') || error.message.includes('exists')) {
                return res.status(400).json({ success: false, message: 'Email này đã được đăng ký.' });
            }
            return res.status(400).json({ success: false, message: error.message });
        }

        const cleanRegEmail = email.trim().toLowerCase();
        const Gamification = require('../models/Gamification');

        // Chạy SONG SONG: lưu profile Supabase + khởi tạo Gamification MongoDB + tạo session JWT
        const [profileRes, mongoDoc, regSession] = await Promise.all([
            (async () => {
                let { data: prof } = await supabaseAdmin
                    .from('profiles')
                    .upsert({
                        id: data.user.id,
                        name: name.trim(),
                        email: cleanRegEmail,
                        avatar_url: defaultAvatar,
                        updated_at: new Date().toISOString()
                    }, { onConflict: 'id' })
                    .select('*')
                    .single();

                if (!prof) {
                    const pRes = await supabaseAdmin
                        .from('profiles')
                        .select('*')
                        .eq('id', data.user.id)
                        .single();
                    prof = pRes.data || { id: data.user.id, name: name.trim(), avatar_url: defaultAvatar };
                }
                return prof;
            })(),
            Gamification.findOneAndUpdate(
                { user_id: data.user.id },
                { $set: { gender, name_icon: nameIcon, updated_at: new Date() } },
                { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
            ).lean().catch((gerr) => {
                console.warn('[Auth] Register MongoDB profile mirror warn:', gerr.message);
                return null;
            }),
            (async () => {
                if (data.session) return data.session;
                try {
                    const authClient = createStatelessSupabaseClient();
                    const signInRes = await authClient.auth.signInWithPassword({
                        email: cleanRegEmail,
                        password
                    });
                    return signInRes?.data?.session || null;
                } catch (siErr) {
                    console.warn('[Auth] Post-register auto signIn warn:', siErr.message);
                    return null;
                }
            })()
        ]);
        const profile = profileRes;

        logger.info(`New user registered: ${email}`, { ip: clientIp });

        // Non-blocking fire-and-forget: SecurityLog + DeletedAccount tombstone + Anti-Spam analysis
        SecurityLog.create({
            user_id: data.user.id,
            email: cleanRegEmail,
            action: 'register',
            ip_address: clientIp,
            user_agent: userAgent,
            status: 'success'
        }).catch(err => console.error('[SecurityLog] Error:', err.message));

        const reRegNow = new Date();
        DeletedAccount.updateMany(
            { email: cleanRegEmail, re_registered_at: null },
            { $set: { re_registered_at: reRegNow, re_registered_user_id: data.user.id } }
        ).then(async (updRes) => {
            if (!updRes || !(updRes.matchedCount || updRes.modifiedCount || updRes.n)) {
                const prevAdminDel = await AdminLog.findOne({
                    action: 'delete_user',
                    'before.email': cleanRegEmail
                }).sort({ created_at: -1 }).lean();
                if (prevAdminDel) {
                    await DeletedAccount.create({
                        email: cleanRegEmail,
                        user_id: prevAdminDel.target_id || '',
                        name: prevAdminDel.target_name || prevAdminDel.before?.name || '',
                        deleted_by_id: prevAdminDel.admin_id || '',
                        deleted_by_name: prevAdminDel.admin_name || '',
                        reason: prevAdminDel.note || '',
                        deleted_at: prevAdminDel.created_at || reRegNow,
                        re_registered_at: reRegNow,
                        re_registered_user_id: data.user.id
                    });
                }
            }
        }).catch(err => console.warn('[Auth] DeletedAccount re-register update warn:', err.message));

        Promise.resolve().then(() => regAntiSpam.recordAndAnalyzeRegistration({
            userId: data.user.id,
            email: cleanRegEmail,
            name: name.trim(),
            ip: clientIp,
            deviceId,
            deviceFp,
            userAgent
        })).catch(regTrackErr => {
            console.warn('[RegAntiSpam] Post-register tracking warn:', regTrackErr.message);
        });

        try {
            const adminRoutes = require('./admin.routes');
            if (adminRoutes.invalidateAdminCache) {
                adminRoutes.invalidateAdminCache('dashboard');
                adminRoutes.invalidateAdminCache('users');
                adminRoutes.invalidateAdminCache('notifications');
            }
        } catch (e) {}

        const { expiresIn, expiresAt } = buildSessionExpiryFields(regSession);
        return res.status(201).json({
            success: true,
            message: 'Đăng ký thành công!',
            token: regSession?.access_token || null,
            refresh_token: regSession?.refresh_token || null,
            expiresIn,
            expiresAt,
            user: buildUserResponse(data.user, profile, null, mongoDoc)
        });

    } catch (err) {
        console.error('[Auth] Register error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server khi đăng ký.' });
    }
});

// ── POST /api/auth/login ─────────────────────────────────────────────────────
router.post('/login', loginLimiter, async (req, res) => {
    try {
        const { email, password } = req.body;
        const cleanEmail = String(email || '').trim().toLowerCase();

        if (!cleanEmail || !password) {
            return res.status(400).json({ success: false, message: 'Vui lòng nhập email và mật khẩu.' });
        }

        const clientIp = getClientIp(req);
        const userAgent = req.headers['user-agent'] || '';

        const authClient = createStatelessSupabaseClient();
        const { data, error } = await authClient.auth.signInWithPassword({
            email: cleanEmail,
            password
        });

        if (error) {
            // Chạy song song kiểm tra tài khoản đã xóa và tài khoản bị khóa để phản hồi lỗi tức thì
            const [deletedInfo, blockedProfile] = await Promise.all([
                findDeletedAccountByEmail(cleanEmail),
                (async () => {
                    try {
                        const { data: existingProfile, error: profErr } = await supabaseAdmin
                            .from('profiles')
                            .select('id, email, is_blocked')
                            .eq('email', cleanEmail)
                            .maybeSingle();
                        if (!profErr && existingProfile && existingProfile.is_blocked === true) {
                            return existingProfile;
                        }
                    } catch (profCheckErr) {
                        console.warn('[Auth] Blocked profile check on login error warn:', profCheckErr.message);
                    }
                    return null;
                })()
            ]);

            if (deletedInfo) {
                const deletedByText = deletedInfo.deleted_by_name
                    ? ` bởi ${deletedInfo.deleted_by_name}`
                    : '';
                const reasonText = deletedInfo.reason
                    ? ` — Lý do: ${deletedInfo.reason}`
                    : '';
                const deletedNote = `Tài khoản đã bị Quản Trị Viên xóa vĩnh viễn${deletedByText}${reasonText}. Cố gắng đăng nhập lại bị từ chối.`;

                logger.warn(`Deleted account login attempt for ${cleanEmail}`, { ip: clientIp });
                SecurityLog.create({
                    user_id: deletedInfo.user_id || '',
                    email: cleanEmail,
                    action: 'login_deleted_account',
                    ip_address: clientIp,
                    user_agent: userAgent,
                    status: 'blocked',
                    note: deletedNote
                }).then(() => invalidateAdminSecurityLogsCache())
                  .catch(err => console.error('[SecurityLog] Error:', err.message));

                return res.status(403).json({
                    success: false,
                    code: 'ACCOUNT_DELETED',
                    message: 'Tài khoản này đã bị Quản Trị Viên xóa vĩnh viễn khỏi hệ thống. Vui lòng liên hệ hỗ trợ nếu bạn cho rằng đây là nhầm lẫn.',
                    deletedAt: deletedInfo.deleted_at || null
                });
            }

            if (blockedProfile) {
                logger.warn(`Blocked account login attempt for ${cleanEmail}`, { ip: clientIp });
                SecurityLog.create({
                    user_id: blockedProfile.id || '',
                    email: cleanEmail,
                    action: 'login_blocked',
                    ip_address: clientIp,
                    user_agent: userAgent,
                    status: 'blocked',
                    note: 'Tài khoản đang bị Quản Trị Viên khóa cố gắng đăng nhập'
                }).then(() => invalidateAdminSecurityLogsCache())
                  .catch(err => console.error('[SecurityLog] Error:', err.message));

                return res.status(403).json({
                    success: false,
                    code: 'ACCOUNT_BLOCKED',
                    message: 'Tài khoản của bạn đã bị Quản Trị Viên khóa. Vui lòng liên hệ hỗ trợ để được giải đáp.'
                });
            }

            // 3) Sai email hoặc mật khẩu thông thường
            logger.warn(`Login failed for ${cleanEmail}: ${error.message}`, { ip: clientIp });
            SecurityLog.create({
                email: cleanEmail,
                action: 'login_failed',
                ip_address: clientIp,
                user_agent: userAgent,
                status: 'failed',
                note: error.message
            }).then(() => invalidateAdminSecurityLogsCache())
              .catch(err => console.error('[SecurityLog] Error:', err.message));

            return res.status(401).json({
                success: false,
                code: 'INVALID_CREDENTIALS',
                message: 'Email hoặc mật khẩu không đúng.'
            });
        }

        // Chạy SONG SONG profiles + vip_subscriptions + MongoDB Gamification (giảm 3x round-trip)
        const Gamification = require('../models/Gamification');
        const [profileQueryRes, subQueryRes, loginMongoDoc] = await Promise.all([
            supabaseAdmin
                .from('profiles')
                .select('*')
                .eq('id', data.user.id)
                .single(),
            supabaseAdmin
                .from('vip_subscriptions')
                .select('*')
                .eq('user_id', data.user.id)
                .eq('status', 'active')
                .gt('expires_at', new Date().toISOString())
                .order('expires_at', { ascending: false })
                .limit(1)
                .maybeSingle(),
            Gamification.findOne({ user_id: data.user.id }).lean().catch((gerr) => {
                console.warn('[Auth] Login MongoDB profile read warn:', gerr.message);
                return null;
            })
        ]);

        let profile = profileQueryRes?.data || null;
        const subscription = subQueryRes?.data || null;

        if (!profile) {
            const meta = data.user.user_metadata || {};
            const initialProfile = {
                id: data.user.id,
                name: meta.name || meta.displayName || (data.user.email ? data.user.email.split('@')[0] : 'User'),
                avatar_url: meta.avatar_url || meta.avatar || '',
                xu: meta.xu || 150,
                xp: meta.xp || 0,
                level: meta.level || 1
            };
            const { data: createdProfile } = await supabaseAdmin
                .from('profiles')
                .upsert(initialProfile, { onConflict: 'id' })
                .select()
                .single();
            profile = createdProfile || initialProfile;
        }

        if (profile?.is_blocked) {
            invalidateAuthTokenCache(data.user.id);
            logger.warn(`Blocked account login attempt for ${cleanEmail}`, { ip: clientIp });
            SecurityLog.create({
                user_id: data.user.id,
                email: cleanEmail,
                action: 'login_blocked',
                ip_address: clientIp,
                user_agent: userAgent,
                status: 'blocked',
                note: 'Tài khoản đang bị Quản Trị Viên khóa cố gắng đăng nhập'
            }).then(() => invalidateAdminSecurityLogsCache())
              .catch(err => console.error('[SecurityLog] Error:', err.message));

            return res.status(403).json({
                success: false,
                code: 'ACCOUNT_BLOCKED',
                message: 'Tài khoản của bạn đã bị Quản Trị Viên khóa. Vui lòng liên hệ hỗ trợ để được giải đáp.'
            });
        }

        if (loginMongoDoc) {
            if (loginMongoDoc.xu != null) profile.xu = loginMongoDoc.xu;
            if (loginMongoDoc.xp != null) profile.xp = loginMongoDoc.xp;
            if (loginMongoDoc.level != null) profile.level = loginMongoDoc.level;
            profile.streak_current = loginMongoDoc.streak_current || 0;
            profile.streak_last_claimed = loginMongoDoc.streak_last_claimed || '';
        }

        logger.info(`Login successful for ${cleanEmail}`, { ip: clientIp });
        SecurityLog.create({
            user_id: data.user.id,
            email: cleanEmail,
            action: 'login_success',
            ip_address: clientIp,
            user_agent: userAgent,
            status: 'success'
        }).then(() => invalidateAdminSecurityLogsCache())
          .catch(err => console.error('[SecurityLog] Error:', err.message));

        const { expiresIn, expiresAt } = buildSessionExpiryFields(data.session);
        return res.json({
            success: true,
            message: 'Đăng nhập thành công!',
            token: data.session.access_token,
            refresh_token: data.session.refresh_token,
            expiresIn,
            expiresAt,
            user: buildUserResponse(data.user, profile, subscription, loginMongoDoc)
        });

    } catch (err) {
        console.error('[Auth] Login error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server khi đăng nhập.' });
    }
});

// ── POST /api/auth/logout ────────────────────────────────────────────────────
router.post('/logout', requireAuth, async (req, res) => {
    try {
        const userId = req.user.id;
        const email = req.user.email;

        clearUserProfileCache(userId);
        const clientIp = getClientIp(req);
        SecurityLog.create({
            user_id: userId,
            email: email,
            action: 'logout',
            ip_address: clientIp,
            user_agent: req.headers['user-agent'],
            status: 'success'
        }).catch(err => console.error('[SecurityLog] Error:', err.message));

        return res.json({ success: true, message: 'Đăng xuất thành công.' });
    } catch (err) {
        console.error('[Auth] Logout error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server khi đăng xuất.' });
    }
});

// ⚡ User Profile Micro-Cache (5s) — giảm roundtrip DB nhưng luôn tươi mới đa thiết bị
const userProfileMicroCache = new Map();
const USER_PROFILE_CACHE_TTL = 5 * 1000;

function clearUserProfileCache(userId) {
    if (userId) {
        userProfileMicroCache.delete(String(userId));
        invalidateAuthTokenCache(userId);
    } else {
        userProfileMicroCache.clear();
        invalidateAuthTokenCache();
    }
}
global.clearUserProfileCache = clearUserProfileCache;

function buildCompactUserResponse(fullUser) {
    if (!fullUser || typeof fullUser !== 'object') return fullUser;
    const sub = fullUser.subscription || { plan: 'FREE', status: 'active' };
    const planUpper = String(sub.plan || 'FREE').toUpperCase();
    const isVip = Boolean(
        ['admin', 'superadmin', 'moderator'].includes(String(fullUser.role || '').toLowerCase()) ||
        (planUpper && planUpper !== 'FREE' && sub.status !== 'inactive' && sub.status !== 'cancelled' && sub.status !== 'blocked')
    );
    return {
        id: fullUser.id,
        _id: fullUser._id,
        email: fullUser.email,
        name: fullUser.name,
        gender: fullUser.gender,
        nameIcon: fullUser.nameIcon,
        name_icon: fullUser.name_icon,
        avatar: fullUser.avatar,
        avatar_url: fullUser.avatar_url,
        role: fullUser.role,
        is_blocked: fullUser.is_blocked,
        isVip,
        xu: fullUser.xu,
        coins: fullUser.coins,
        xp: fullUser.xp,
        level: fullUser.level,
        streak_current: fullUser.streak_current,
        streak_last_claimed: fullUser.streak_last_claimed,
        equippedFrame: fullUser.equippedFrame,
        equipped_frame: fullUser.equipped_frame,
        equippedFrameUrl: fullUser.equippedFrameUrl,
        equipped_frame_url: fullUser.equipped_frame_url,
        equippedFrameClass: fullUser.equippedFrameClass,
        equipped_frame_class: fullUser.equipped_frame_class,
        equippedBanner: fullUser.equippedBanner,
        equipped_banner: fullUser.equipped_banner,
        bannerAura: fullUser.bannerAura,
        banner_aura: fullUser.banner_aura,
        profileAura: fullUser.profileAura,
        profile_aura: fullUser.profile_aura,
        equippedColor: fullUser.equippedColor,
        equipped_color: fullUser.equipped_color,
        equippedBadge: fullUser.equippedBadge,
        equipped_badge: fullUser.equipped_badge,
        profileCover: fullUser.profileCover,
        profile_cover: fullUser.profile_cover,
        subscription: sub,
        updatedAt: fullUser.updatedAt,
        updated_at: fullUser.updated_at,
        profileVersion: fullUser.profileVersion,
        profile_version: fullUser.profile_version
    };
}

// ── GET /api/auth/me ─────────────────────────────────────────────────────────
router.get('/me', requireAuth, async (req, res) => {
    try {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        const userId = req.user.id;
        const cacheKey = String(userId);
        const now = Date.now();
        const isCompact = req.query.compact === '1' || req.query.compact === 'true';
        const isExplicitFresh = req.query.fresh === '1' || req.query.fresh === 'true';
        const bypassCache = isExplicitFresh || Boolean(req.query.t);
        const cached = !bypassCache ? userProfileMicroCache.get(cacheKey) : null;
        if (cached && (now - cached.time < USER_PROFILE_CACHE_TTL)) {
            res.setHeader('X-Profile-Cache', 'HIT');
            return res.json({ success: true, data: isCompact ? buildCompactUserResponse(cached.data) : cached.data });
        }

        // Tái sử dụng req.user.profile từ requireAuth (không query trùng profiles trừ khi chưa có hoặc yêu cầu fresh mới khi auth hit cache)
        const hasAuthProfile = Boolean(req.user?.profile && req.user.profile.id);
        const needFreshProfile = !hasAuthProfile || (isExplicitFresh && req._authCacheHit);
        const Gamification = require('../models/Gamification');

        const [profileRes, subRes, meMongoDoc] = await Promise.all([
            needFreshProfile
                ? supabaseAdmin.from('profiles').select('*').eq('id', userId).single().then(r => r?.data || null).catch(() => null)
                : Promise.resolve({ ...req.user.profile }),
            supabaseAdmin
                .from('vip_subscriptions')
                .select('*')
                .eq('user_id', userId)
                .eq('status', 'active')
                .gt('expires_at', new Date().toISOString())
                .order('expires_at', { ascending: false })
                .limit(1)
                .maybeSingle()
                .then(r => r?.data || null)
                .catch(() => null),
            Gamification.findOne({ user_id: userId }).lean().catch((gerr) => {
                console.warn('[Auth] MongoDB Gamification fetch error:', gerr.message);
                return null;
            })
        ]);

        let profile = profileRes;
        const subscription = subRes;

        if (!profile) {
            const meta = req.user.user_metadata || {};
            const initialProfile = {
                id: userId,
                name: meta.name || meta.displayName || (req.user.email ? req.user.email.split('@')[0] : 'User'),
                avatar_url: meta.avatar_url || meta.avatar || '',
                xu: meta.xu || 150,
                xp: meta.xp || 0,
                level: meta.level || 1
            };
            const { data: createdProfile } = await supabaseAdmin
                .from('profiles')
                .upsert(initialProfile, { onConflict: 'id' })
                .select()
                .single();
            profile = createdProfile || initialProfile;
        }

        if (meMongoDoc) {
            if (meMongoDoc.xu != null) profile.xu = meMongoDoc.xu;
            if (meMongoDoc.xp != null) profile.xp = meMongoDoc.xp;
            if (meMongoDoc.level != null) profile.level = meMongoDoc.level;
            profile.streak_current = meMongoDoc.streak_current || 0;
            profile.streak_last_claimed = meMongoDoc.streak_last_claimed || '';
        }

        const responseData = buildUserResponse(req.user, profile, subscription, meMongoDoc);
        userProfileMicroCache.set(cacheKey, { data: responseData, time: Date.now() });
        res.setHeader('X-Profile-Cache', bypassCache ? 'BYPASS' : 'MISS');
        return res.json({
            success: true,
            data: isCompact ? buildCompactUserResponse(responseData) : responseData
        });

    } catch (err) {
        console.error('[Auth] Me error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server khi lấy thông tin.' });
    }
});

// ── PUT /api/auth/profile & /api/auth/updatedetails ─────────────────────────
const handleUpdateProfile = async (req, res) => {
    const userId = req.user.id;
    const body = req.body || {};

    // Kiểm tra sớm các trường hợp input không hợp lệ trước khi vào lock
    const rawName = pickDefined(body, 'name', 'displayName', 'fullName');
    const name = (typeof rawName === 'string' && rawName.trim() !== '') ? rawName.trim().slice(0, 120) : undefined;

    // Chặn người dùng thường đặt tên có chứa danh xưng đặc quyền của Admin/BQT
    if (name !== undefined) {
        const userRole = req.user?.profile?.role || req.user?.user_metadata?.role;
        const isAdmin = userRole === 'admin' || req.user?.email === 'admin@aphim.io.vn';
        if (!isAdmin && isReservedAdminName(name)) {
            return res.status(400).json({
                success: false,
                message: 'Tên hiển thị chứa danh xưng đặc quyền của Admin (Admin, Quản trị viên, BQT...). Chỉ Ban Quản Trị mới có thể sử dụng tên này.'
            });
        }
    }

    const rawProfileCover = pickDefined(body, 'profile_cover', 'profileCover');
    if (typeof rawProfileCover === 'string' && isDangerousMediaScheme(rawProfileCover)) {
        return res.status(400).json({
            success: false,
            message: 'URL ảnh bìa không hợp lệ.'
        });
    }

    const rawAvatar = pickDefined(body, 'avatar', 'avatar_url', 'avatarUrl');
    if (typeof rawAvatar === 'string' && isDangerousMediaScheme(rawAvatar)) {
        return res.status(400).json({
            success: false,
            message: 'URL ảnh đại diện không hợp lệ.'
        });
    }

    const rawEquippedFrameUrl = pickDefined(body, 'equipped_frame_url', 'equippedFrameUrl');
    if (typeof rawEquippedFrameUrl === 'string' && isDangerousMediaScheme(rawEquippedFrameUrl)) {
        return res.status(400).json({
            success: false,
            message: 'URL khung avatar không hợp lệ.'
        });
    }

    return withUserProfileLock(userId, async () => {
        try {
            const rawPhone = pickDefined(body, 'phone', 'phoneNumber');
            const phone = typeof rawPhone === 'string' ? rawPhone.trim().slice(0, 32) : undefined;
            const bio = typeof body.bio === 'string' ? body.bio.slice(0, 400) : undefined;
            const birthday = typeof body.birthday === 'string' ? body.birthday.slice(0, 32) : undefined;
            const gender = typeof body.gender === 'string' ? (normalizeGenderValue(body.gender) || 'other') : undefined;
            const rawNameIcon = pickDefined(body, 'nameIcon', 'name_icon');
            const name_icon = rawNameIcon !== undefined ? sanitizeNameIconValue(String(rawNameIcon || '')) : undefined;
            const rawIsPublic = pickDefined(body, 'isPublic', 'is_public');
            const isPublic = typeof rawIsPublic === 'boolean' ? rawIsPublic : undefined;

            let avatar = (rawAvatar !== undefined && isSafeImageUrl(rawAvatar)) ? String(rawAvatar).trim() : undefined;
            // Đẩy ảnh đại diện Base64 lên Cloudflare R2 (WebP 320x320) và chỉ lưu URL CDN ngắn
            if (avatar && isBase64ImageDataUrl(avatar)) {
                try {
                    const uploaded = await uploadAvatarIfBase64(userId, avatar);
                    if (uploaded && uploaded.uploaded && uploaded.url) {
                        avatar = uploaded.url;
                    }
                } catch (upErr) {
                    console.warn('[Auth] Avatar cloud upload warning:', upErr.message);
                }
            }

            let profile_cover = (rawProfileCover !== undefined && isSafeImageUrl(rawProfileCover))
                ? String(rawProfileCover).trim()
                : undefined;
            // Đẩy ảnh bìa Base64 lên R2/Storage với prefix riêng 'cover_' để không ghi đè file avatar
            if (profile_cover && isBase64ImageDataUrl(profile_cover)) {
                try {
                    const uploadedCover = await uploadAvatarIfBase64(`cover_${userId}`, profile_cover);
                    if (uploadedCover && uploadedCover.uploaded && uploadedCover.url) {
                        profile_cover = uploadedCover.url;
                    }
                } catch (upErr) {
                    console.warn('[Auth] Cover cloud upload warning:', upErr.message);
                }
            }

            // Dùng !== undefined (KHÔNG dùng ||) để các giá trị "", 'frame_none', 'color_default' thực sự xóa đồ cũ
            const rawEquippedFrame = pickDefined(body, 'equipped_frame', 'equippedFrame');
            let equipped_frame = typeof rawEquippedFrame === 'string' ? rawEquippedFrame.trim().slice(0, 120) : undefined;

            let equipped_frame_url = (rawEquippedFrameUrl !== undefined && isSafeImageUrl(rawEquippedFrameUrl))
                ? String(rawEquippedFrameUrl).trim()
                : undefined;

            const rawEquippedFrameClass = pickDefined(body, 'equipped_frame_class', 'equippedFrameClass');
            let equipped_frame_class = typeof rawEquippedFrameClass === 'string' ? rawEquippedFrameClass.trim().slice(0, 120) : undefined;

            // Tự động làm sạch đối cực khi chuyển loại khung hoặc gỡ khung (tránh lỗi ghost dual-frame)
            if (equipped_frame === '' || equipped_frame === 'frame_none' || equipped_frame === 'none') {
                equipped_frame = 'frame_none';
                equipped_frame_url = '';
                equipped_frame_class = '';
            } else {
                if (equipped_frame_url && equipped_frame_class === undefined) {
                    equipped_frame_class = '';
                } else if (equipped_frame_class && equipped_frame_url === undefined) {
                    equipped_frame_url = '';
                } else if (equipped_frame !== undefined && equipped_frame_url === undefined && equipped_frame_class === undefined) {
                    if (equipped_frame.startsWith('disc_frame_')) {
                        equipped_frame_class = '';
                    } else {
                        equipped_frame_url = '';
                    }
                }
            }

            const rawEquippedBanner = pickDefined(body, 'equipped_banner', 'equippedBanner');
            const equipped_banner = typeof rawEquippedBanner === 'string' ? rawEquippedBanner.trim().slice(0, 120) : undefined;

            const rawEquippedColor = pickDefined(body, 'equipped_color', 'equippedColor');
            const equipped_color = typeof rawEquippedColor === 'string' ? rawEquippedColor.trim().slice(0, 80) : undefined;

            const rawEquippedBadge = pickDefined(body, 'equipped_badge', 'equippedBadge', 'badge');
            const equipped_badge = typeof rawEquippedBadge === 'string' ? rawEquippedBadge.trim().slice(0, 80) : undefined;

            const rawBannerAura = pickDefined(body, 'banner_aura', 'bannerAura');
            const banner_aura = typeof rawBannerAura === 'string' ? rawBannerAura.trim().slice(0, 120) : undefined;

            const rawProfileAura = pickDefined(body, 'profile_aura', 'profileAura');
            const profile_aura = typeof rawProfileAura === 'string' ? rawProfileAura.trim().slice(0, 120) : undefined;

            const favorites = Array.isArray(body.favorites) ? body.favorites.slice(0, 200) : undefined;
            const rawWatchHistory = pickDefined(body, 'watchHistory', 'watch_history');
            const watchHistory = Array.isArray(rawWatchHistory) ? rawWatchHistory.slice(0, 100) : undefined;
            const rawWatchProgress = pickDefined(body, 'watchProgress', 'watch_progress');
            let watchProgress;
            if (rawWatchProgress && typeof rawWatchProgress === 'object' && !Array.isArray(rawWatchProgress)) {
                const entries = Object.entries(rawWatchProgress).slice(0, 200);
                watchProgress = Object.fromEntries(entries);
            }
            const playlists = Array.isArray(body.playlists) ? body.playlists.slice(0, 50) : undefined;
            const rawInventory = body.inventory;
            const rawOwnedFrames = pickDefined(body, 'ownedFrames', 'owned_frames');
            const rawOwnedBanners = pickDefined(body, 'ownedBanners', 'owned_banners');
            const rawOwnedItems = pickDefined(body, 'ownedItems', 'owned_items');
            const streakData = pickDefined(body, 'streakData', 'streak_data');
            const missionsData = pickDefined(body, 'missionsData', 'missions_data');
            const settings = body.settings;

            // Luôn lấy snapshot MỚI NHẤT từ Supabase Auth & MongoDB Gamification bên trong mutex trước khi hợp nhất/ghi
            const Gamification = require('../models/Gamification');
            const [freshAuthResult, existingGamif] = await Promise.all([
                supabaseAdmin.auth.admin.getUserById(userId).catch((err) => {
                    console.warn('[Auth] Fresh getUserById before profile update warn:', err.message);
                    return { data: null, error: err };
                }),
                Gamification.findOne({ user_id: userId }).lean().catch((err) => {
                    console.warn('[Auth] Read existing Gamification warn:', err.message);
                    return null;
                })
            ]);

            let authUser = (!freshAuthResult?.error && freshAuthResult?.data?.user) ? freshAuthResult.data.user : req.user;
            const existingMeta = authUser?.user_metadata || {};

            // Hợp nhất vật phẩm đã sở hữu (chỉ thêm mới, không để thiết bị cũ xóa mất đồ đã mua)
            let mergedOwnedFrames;
            let mergedOwnedBanners;
            let mergedOwnedItems;
            let mergedInventory;
            let ownedGrew = false;

            if (Array.isArray(rawOwnedFrames)) {
                const resFrames = mergeUniqueStrings(existingMeta.ownedFrames || existingMeta.owned_frames, rawOwnedFrames);
                mergedOwnedFrames = resFrames.merged;
                if (resFrames.addedCount > 0) ownedGrew = true;
            }
            if (Array.isArray(rawOwnedBanners)) {
                const resBanners = mergeUniqueStrings(existingMeta.ownedBanners || existingMeta.owned_banners, rawOwnedBanners);
                mergedOwnedBanners = resBanners.merged;
                if (resBanners.addedCount > 0) ownedGrew = true;
            }
            if (Array.isArray(rawOwnedItems)) {
                const resItems = mergeUniqueStrings(existingMeta.ownedItems || existingMeta.owned_items, rawOwnedItems);
                mergedOwnedItems = resItems.merged;
                if (resItems.addedCount > 0) ownedGrew = true;
            }
            if (rawInventory && typeof rawInventory === 'object' && !Array.isArray(rawInventory)) {
                const curInv = (existingMeta.inventory && typeof existingMeta.inventory === 'object') ? existingMeta.inventory : {};
                const invFrames = mergeUniqueStrings(curInv.frames, rawInventory.frames);
                const invBanners = mergeUniqueStrings(curInv.banners, rawInventory.banners);
                if (invFrames.addedCount > 0 || invBanners.addedCount > 0) ownedGrew = true;
                mergedInventory = {
                    ...curInv,
                    ...rawInventory,
                    ...(Array.isArray(rawInventory.frames) ? { frames: invFrames.merged } : {}),
                    ...(Array.isArray(rawInventory.banners) ? { banners: invBanners.merged } : {})
                };
            }

            // Chống client tự bơm Xu/XP/Level qua PUT /api/auth/profile & /updatedetails; chỉ cho phép trừ Xu trong luồng mua Shop hợp lệ
            const rawXu = pickDefined(body, 'xu', 'coins');
            const parsedXu = (rawXu !== undefined && rawXu !== null && rawXu !== '' && Number.isFinite(Number(rawXu)))
                ? Math.max(0, Math.round(Number(rawXu)))
                : undefined;

            const rawDbXu = existingGamif?.xu ?? req.user?.profile?.xu;
            const dbXu = (rawDbXu !== undefined && rawDbXu !== null && Number.isFinite(Number(rawDbXu)))
                ? Number(rawDbXu)
                : undefined;

            const txAmount = Number(body.transactionLog && body.transactionLog.amount);
            const hasNegativeTxLog = Number.isFinite(txAmount) && txAmount < 0 && txAmount >= -500000;
            const isExplicitShopPurchase = body.shopPurchase === true || ownedGrew || hasNegativeTxLog;

            let xu;
            let xp;
            let level;

            if (isExplicitShopPurchase && parsedXu !== undefined && dbXu !== undefined && parsedXu <= dbXu) {
                // Chỉ cho phép giảm Xu (không cho tự bơm Xu cao hơn số dư DB, chặn mọi thao tác ghi xp/level từ client)
                xu = parsedXu;
            }
            // Mọi nỗ lực gửi xu > dbXu, xp hoặc level từ client đều bị chặn hoàn toàn.

            const nowIso = new Date().toISOString();
            const updates = { updated_at: nowIso };
            if (name !== undefined) updates.name = name;
            if (phone !== undefined) updates.phone = phone;
            if (avatar !== undefined) updates.avatar_url = avatar;
            if (equipped_frame !== undefined) updates.equipped_frame = equipped_frame;
            if (equipped_frame_url !== undefined) updates.equipped_frame_url = equipped_frame_url;
            if (equipped_frame_class !== undefined) updates.equipped_frame_class = equipped_frame_class;
            if (equipped_banner !== undefined) updates.equipped_banner = equipped_banner;
            if (equipped_color !== undefined) updates.equipped_color = equipped_color;
            if (equipped_badge !== undefined) updates.equipped_badge = equipped_badge;
            if (profile_cover !== undefined) updates.profile_cover = profile_cover;
            if (banner_aura !== undefined) updates.banner_aura = banner_aura;
            if (profile_aura !== undefined) updates.profile_aura = profile_aura;
            if (bio !== undefined) updates.bio = bio;
            if (birthday !== undefined) updates.birthday = birthday;
            if (gender !== undefined) updates.gender = gender;
            if (name_icon !== undefined) updates.name_icon = name_icon;
            if (isPublic !== undefined) updates.is_public = isPublic;
            if (xu !== undefined) updates.xu = xu;
            if (xp !== undefined) updates.xp = xp;
            if (level !== undefined) updates.level = level;

            const currentProfileVersion = Math.max(
                Number(existingGamif?.profile_version || 0),
                Number(existingMeta?.profile_version || 0),
                Number(req.user?.profile?.profile_version || 0)
            );
            const nextProfileVersion = currentProfileVersion + 1;
            updates.profile_version = nextProfileVersion;

            // Backfill các cột mở rộng lần đầu khi chuyển sang profiles SSOT (tránh ghi đè bằng SQL DEFAULT)
            if (Number(req.user?.profile?.profile_version || 0) === 0) {
                const seedColor = existingGamif?.equipped_color ?? existingMeta.equipped_color ?? existingMeta.equippedColor;
                const seedBadge = existingGamif?.equipped_badge ?? existingMeta.equipped_badge ?? existingMeta.equippedBadge;
                const seedFrameUrl = existingGamif?.equipped_frame_url ?? existingMeta.equipped_frame_url ?? existingMeta.equippedFrameUrl;
                const seedFrameClass = existingGamif?.equipped_frame_class ?? existingMeta.equipped_frame_class ?? existingMeta.equippedFrameClass;
                const seedNameIcon = existingGamif?.name_icon ?? existingMeta.nameIcon ?? existingMeta.name_icon;
                const seedGender = existingGamif?.gender ?? existingMeta.gender;
                const seedBio = existingGamif?.bio ?? existingMeta.bio;
                const seedBirthday = existingGamif?.birthday ?? existingMeta.birthday;
                if (updates.equipped_color === undefined && typeof seedColor === 'string' && seedColor) updates.equipped_color = seedColor;
                if (updates.equipped_badge === undefined && typeof seedBadge === 'string' && seedBadge) updates.equipped_badge = seedBadge;
                if (updates.equipped_frame_url === undefined && typeof seedFrameUrl === 'string' && seedFrameUrl) updates.equipped_frame_url = seedFrameUrl;
                if (updates.equipped_frame_class === undefined && typeof seedFrameClass === 'string' && seedFrameClass) updates.equipped_frame_class = seedFrameClass;
                if (updates.name_icon === undefined && typeof seedNameIcon === 'string' && seedNameIcon) updates.name_icon = seedNameIcon;
                if (updates.gender === undefined && typeof seedGender === 'string' && seedGender) updates.gender = seedGender;
                if (updates.bio === undefined && typeof seedBio === 'string' && seedBio) updates.bio = seedBio;
                if (updates.birthday === undefined && typeof seedBirthday === 'string' && seedBirthday) updates.birthday = seedBirthday;
            }

            // 1. Cập nhật bảng profiles trên Supabase (luôn cập nhật updated_at để kích hoạt cross-instance Realtime)
            let profile = null;
            let profilesSaved = false;
            let profilesExtendedSaved = false;

            const detailedRes = await supabaseAdmin
                .from('profiles')
                .upsert({ id: userId, ...updates }, { onConflict: 'id' })
                .select()
                .single();

            if (!detailedRes.error && detailedRes.data) {
                profile = detailedRes.data;
                profilesSaved = true;
                profilesExtendedSaved = true;
            } else {
                console.warn('[Auth] Detailed profile upsert failed, falling back to core columns:', detailedRes.error?.message);
                const coreUpdates = { updated_at: nowIso };
                if (name !== undefined) coreUpdates.name = name;
                if (phone !== undefined) coreUpdates.phone = phone;
                if (avatar !== undefined) coreUpdates.avatar_url = avatar;
                if (equipped_frame !== undefined) coreUpdates.equipped_frame = equipped_frame;
                if (equipped_banner !== undefined) coreUpdates.equipped_banner = equipped_banner;
                if (profile_cover !== undefined) coreUpdates.profile_cover = profile_cover;
                if (xu !== undefined) coreUpdates.xu = xu;
                if (xp !== undefined) coreUpdates.xp = xp;
                if (level !== undefined) coreUpdates.level = level;

                const fallbackRes = await supabaseAdmin
                    .from('profiles')
                    .upsert({ id: userId, ...coreUpdates }, { onConflict: 'id' })
                    .select()
                    .single();

                if (fallbackRes.error) {
                    console.error('[Auth] Fallback profile upsert failed:', fallbackRes.error.message);
                } else if (fallbackRes.data) {
                    profile = fallbackRes.data;
                    profilesSaved = true;
                }
            }

            // 2. Đồng bộ bền vững toàn bộ thẩm mỹ hồ sơ + xu/xp/level + profile_version sang MongoDB Gamification
            let savedMongoDoc = existingGamif || null;
            let mongoSaved = false;
            const mongoPatch = { updated_at: new Date(nowIso) };
            // Nếu user cũ chưa có document Gamification, khởi tạo xu/xp/level từ profiles hiện có thay vì default 20/100/1
            if (!existingGamif) {
                const seedProfile = profile || req.user?.profile || {};
                if (xu === undefined && seedProfile.xu != null) mongoPatch.xu = Number(seedProfile.xu);
                if (xp === undefined && seedProfile.xp != null) mongoPatch.xp = Number(seedProfile.xp);
                if (level === undefined && seedProfile.level != null) mongoPatch.level = Number(seedProfile.level);
            }
            if (xu !== undefined) mongoPatch.xu = xu;
            if (xp !== undefined) mongoPatch.xp = xp;
            if (level !== undefined) mongoPatch.level = level;
            if (bio !== undefined) mongoPatch.bio = bio;
            if (birthday !== undefined) mongoPatch.birthday = birthday;
            if (gender !== undefined) mongoPatch.gender = gender;
            if (name_icon !== undefined) mongoPatch.name_icon = name_icon;
            if (isPublic !== undefined) mongoPatch.is_public = isPublic;
            if (equipped_color !== undefined) mongoPatch.equipped_color = equipped_color;
            if (equipped_badge !== undefined) mongoPatch.equipped_badge = equipped_badge;
            if (equipped_frame !== undefined) mongoPatch.equipped_frame = equipped_frame;
            if (equipped_frame_url !== undefined) mongoPatch.equipped_frame_url = equipped_frame_url;
            if (equipped_frame_class !== undefined) mongoPatch.equipped_frame_class = equipped_frame_class;
            if (equipped_banner !== undefined) mongoPatch.equipped_banner = equipped_banner;
            if (profile_cover !== undefined) mongoPatch.profile_cover = profile_cover;
            if (banner_aura !== undefined) mongoPatch.banner_aura = banner_aura;
            if (profile_aura !== undefined) mongoPatch.profile_aura = profile_aura;

            try {
                const mongoRes = await Gamification.findOneAndUpdate(
                    { user_id: userId },
                    { $set: mongoPatch, $inc: { profile_version: 1 } },
                    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
                ).lean();
                if (mongoRes) {
                    savedMongoDoc = mongoRes;
                    mongoSaved = true;
                }
            } catch (gerr) {
                console.error('[Auth] MongoDB profile/gamification sync error:', gerr.message);
            }

            const finalProfileVersion = Number(savedMongoDoc?.profile_version ?? profile?.profile_version ?? nextProfileVersion) || nextProfileVersion;

            // 2b. Lưu favorites / playlists trực tiếp vào MongoDB (SSOT), KHÔNG ghi vào Supabase user_metadata
            let favoritesMongoSaved = false;
            if (favorites !== undefined) {
                try {
                    const favSlugs = normalizeFavoriteSlugs(favorites, 200);
                    const favRes = await WatchHistory.findOneAndUpdate(
                        { user_id: userId },
                        { $set: { favorites: favSlugs, updated_at: new Date(nowIso) } },
                        { upsert: true, returnDocument: 'after' }
                    ).lean();
                    if (favRes) {
                        favoritesMongoSaved = true;
                    }
                } catch (favErr) {
                    console.error('[Auth] MongoDB favorites sync error:', favErr.message);
                }
            }

            let playlistsMongoSaved = false;
            if (playlists !== undefined) {
                try {
                    const normalizedPlaylists = normalizePlaylistDocs(playlists, 50, 200);
                    const plRes = await Playlist.findOneAndUpdate(
                        { user_id: userId },
                        { $set: { playlists: normalizedPlaylists, updated_at: new Date(nowIso) } },
                        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
                    ).lean();
                    if (plRes) {
                        playlistsMongoSaved = true;
                    }
                } catch (plErr) {
                    console.error('[Auth] MongoDB playlists sync error:', plErr.message);
                }
            }

            // 3. Đồng bộ user_metadata trên Supabase Auth bằng fresh existingMeta (chặn Base64 để JWT gọn nhẹ)
            let metaSaved = false;
            try {
                const safeMetaAvatar = (avatar !== undefined && !isBase64ImageDataUrl(avatar)) ? avatar : undefined;
                const safeMetaCover = (profile_cover !== undefined && !isBase64ImageDataUrl(profile_cover)) ? profile_cover : undefined;
                const metaUpdates = { ...updates };
                if (isBase64ImageDataUrl(metaUpdates.avatar_url)) delete metaUpdates.avatar_url;
                if (isBase64ImageDataUrl(metaUpdates.profile_cover)) delete metaUpdates.profile_cover;

                const metaPayload = stripBase64FromMetadata({
                    ...existingMeta,
                    ...metaUpdates,
                    updated_at: nowIso,
                    profile_version: finalProfileVersion,
                    ...(name !== undefined ? { name, displayName: name, fullName: name } : {}),
                    ...(phone !== undefined ? { phone } : {}),
                    ...(safeMetaAvatar !== undefined ? { avatar_url: safeMetaAvatar } : {}),
                    ...(equipped_frame !== undefined ? { equippedFrame: equipped_frame, equipped_frame } : {}),
                    ...(equipped_frame_url !== undefined ? { equippedFrameUrl: equipped_frame_url, equipped_frame_url } : {}),
                    ...(equipped_frame_class !== undefined ? { equippedFrameClass: equipped_frame_class, equipped_frame_class } : {}),
                    ...(equipped_banner !== undefined ? { equippedBanner: equipped_banner, equipped_banner } : {}),
                    ...(banner_aura !== undefined ? { bannerAura: banner_aura, banner_aura } : {}),
                    ...(profile_aura !== undefined ? { profileAura: profile_aura, profile_aura } : {}),
                    ...(equipped_color !== undefined ? { equippedColor: equipped_color, equipped_color } : {}),
                    ...(equipped_badge !== undefined ? { equippedBadge: equipped_badge, equipped_badge } : {}),
                    ...(safeMetaCover !== undefined ? { profile_cover: safeMetaCover } : {}),
                    ...(bio !== undefined ? { bio } : {}),
                    ...(birthday !== undefined ? { birthday } : {}),
                    ...(gender !== undefined ? { gender } : {}),
                    ...(name_icon !== undefined ? { nameIcon: name_icon, name_icon } : {}),
                    ...(isPublic !== undefined ? { isPublic, is_public: isPublic } : {}),
                    ...(mergedInventory !== undefined ? { inventory: mergedInventory } : {}),
                    ...(mergedOwnedFrames !== undefined ? { ownedFrames: mergedOwnedFrames, owned_frames: mergedOwnedFrames } : {}),
                    ...(mergedOwnedBanners !== undefined ? { ownedBanners: mergedOwnedBanners, owned_banners: mergedOwnedBanners } : {}),
                    ...(mergedOwnedItems !== undefined ? { ownedItems: mergedOwnedItems, owned_items: mergedOwnedItems } : {}),
                    ...(streakData !== undefined ? { streakData, streak_data: streakData } : {}),
                    ...(missionsData !== undefined ? { missionsData, missions_data: missionsData } : {}),
                    ...(settings !== undefined ? { settings } : {})
                });
                // Ghi đè null lên key trùng lặp avatar/profileCover để Supabase Auth thực sự xóa Base64 cũ
                if (safeMetaAvatar !== undefined) metaPayload.avatar = null;
                if (safeMetaCover !== undefined) metaPayload.profileCover = null;
                // Ghi đè null để Supabase Auth xóa hẳn các key phình JWT (dữ liệu đã lưu ở MongoDB WatchHistory & UserNotification)
                metaPayload.watchHistory = null;
                metaPayload.watch_history = null;
                metaPayload.watchProgress = null;
                metaPayload.watch_progress = null;
                metaPayload.notifications = null;
                // Chỉ xóa favorites/playlists khỏi user_metadata sau khi đã xác nhận ghi thành công vào MongoDB
                if (favoritesMongoSaved) metaPayload.favorites = null;
                if (playlistsMongoSaved) metaPayload.playlists = null;

                const updateMetaRes = await supabaseAdmin.auth.admin.updateUserById(userId, {
                    user_metadata: metaPayload
                });
                if (updateMetaRes.error) {
                    console.warn('[Auth] user_metadata updateUserById error:', updateMetaRes.error.message);
                } else if (updateMetaRes.data?.user) {
                    authUser = updateMetaRes.data.user;
                    metaSaved = true;
                }
            } catch (metaErr) {
                console.warn('[Auth] user_metadata sync warning:', metaErr.message);
            }

            // Guard thất bại ghi DB — tuyệt đối không trả 200 OK giả khi lưu thất bại
            const hasCoreIdentityWrite = (name !== undefined || phone !== undefined || avatar !== undefined);
            const hasVisualFieldWrite = (
                avatar !== undefined || equipped_frame !== undefined || equipped_frame_url !== undefined ||
                equipped_frame_class !== undefined || equipped_banner !== undefined || profile_cover !== undefined ||
                banner_aura !== undefined || profile_aura !== undefined || equipped_color !== undefined ||
                equipped_badge !== undefined || name_icon !== undefined || gender !== undefined
            );
            const hasExtendedOnlyWrite = (
                bio !== undefined || birthday !== undefined || gender !== undefined || name_icon !== undefined ||
                isPublic !== undefined || equipped_color !== undefined || equipped_badge !== undefined ||
                equipped_frame_url !== undefined || equipped_frame_class !== undefined ||
                banner_aura !== undefined || profile_aura !== undefined
            );

            const writeFailed = (
                (!profilesSaved && !metaSaved && !mongoSaved) ||
                (hasVisualFieldWrite && !profilesSaved && !mongoSaved) ||
                (hasCoreIdentityWrite && !profilesSaved && !metaSaved) ||
                (hasExtendedOnlyWrite && !profilesExtendedSaved && !mongoSaved) ||
                (avatar !== undefined && isBase64ImageDataUrl(avatar) && !profilesSaved) ||
                (favorites !== undefined && !favoritesMongoSaved) ||
                (playlists !== undefined && !playlistsMongoSaved)
            );

            if (writeFailed) {
                console.error('[Auth] Profile persistence failed across target stores:', {
                    userId, profilesSaved, profilesExtendedSaved, metaSaved, mongoSaved
                });
                return res.status(503).json({
                    success: false,
                    message: 'Không thể đồng bộ hồ sơ lên máy chủ lúc này, vui lòng thử lại!'
                });
            }

            // 4. Chỉ cho phép ghi log trừ xu mua vật phẩm (chặn client tự tạo giao dịch cộng xu giả)
            if (hasNegativeTxLog || (isExplicitShopPurchase && xu !== undefined && dbXu !== undefined && xu < dbXu)) {
                const shopDelta = hasNegativeTxLog ? Math.round(txAmount) : (xu - dbXu);
                const shopReason = String((body.transactionLog && body.transactionLog.title) || 'Mua vật phẩm Cửa Hàng').slice(0, 120);
                try {
                    const { recordCoinLedgerEntry } = require('../lib/coinLedger.service');
                    const finalXuAfter = xu !== undefined ? xu : (savedMongoDoc?.xu ?? profile?.xu ?? null);
                    recordCoinLedgerEntry({
                        user_id: userId,
                        user_name: authUser?.user_metadata?.name || profile?.name || req.user?.profile?.name || '',
                        user_email: authUser?.email || req.user?.email || '',
                        source: 'shop_purchase',
                        delta_xu: shopDelta,
                        delta_xp: 0,
                        vip_days: 0,
                        balance_before: typeof dbXu === 'number' ? dbXu : null,
                        balance_after: typeof finalXuAfter === 'number' ? finalXuAfter : null,
                        reason: shopReason,
                        actor_type: 'user',
                        actor_id: userId,
                        actor_name: authUser?.user_metadata?.name || profile?.name || ''
                    }).catch(() => {});
                } catch (_) {}
                if (hasNegativeTxLog) {
                    try {
                        const { error: txErr } = await supabaseAdmin.from('transactions').insert({
                            user_id: userId,
                            type: 'shop_purchase',
                            amount_vnd: 0,
                            xu_amount: shopDelta,
                            status: 'confirmed',
                            transfer_content: shopReason,
                            created_at: nowIso
                        });
                        if (txErr) {
                            console.warn('[Auth] Record shop transaction warning:', txErr.message);
                        }
                    } catch (tErr) {
                        console.warn('[Auth] Record shop transaction error:', tErr.message);
                    }
                }
            }

            // Lấy gói VIP hiện tại
            const { data: subscription } = await supabaseAdmin
                .from('vip_subscriptions')
                .select('*')
                .eq('user_id', userId)
                .eq('status', 'active')
                .gt('expires_at', nowIso)
                .order('expires_at', { ascending: false })
                .limit(1)
                .single();

            // 5. Xóa cache toàn hệ thống ngay lập tức
            clearUserProfileCache(userId);
            const hasPublicVisualChange = (
                name !== undefined || avatar !== undefined || equipped_frame !== undefined ||
                equipped_frame_url !== undefined || equipped_frame_class !== undefined ||
                equipped_color !== undefined || equipped_badge !== undefined || gender !== undefined ||
                name_icon !== undefined || equipped_banner !== undefined || profile_cover !== undefined ||
                banner_aura !== undefined || profile_aura !== undefined || level !== undefined ||
                xp !== undefined || xu !== undefined || bio !== undefined || isPublic !== undefined
            );
            if (hasPublicVisualChange) {
                try { if (typeof global.clearCommentProfileCache === 'function') global.clearCommentProfileCache(userId); } catch (_) {}
                try { if (typeof global.invalidateHomeShowcaseCommentsCache === 'function') global.invalidateHomeShowcaseCommentsCache(); } catch (_) {}
                try { if (typeof global.clearLeaderboardMetaCache === 'function') global.clearLeaderboardMetaCache(userId); } catch (_) {}
                try {
                    if (typeof global.invalidateCommunityHubCache === 'function') {
                        global.invalidateCommunityHubCache();
                    } else {
                        const communityHub = require('../lib/communityHub.service');
                        if (communityHub && typeof communityHub.invalidateCommunityHubCache === 'function') {
                            communityHub.invalidateCommunityHubCache();
                        }
                    }
                } catch (_) {}
                try {
                    const adminRoutes = require('./admin.routes');
                    if (adminRoutes && typeof adminRoutes.invalidateAdminCache === 'function') {
                        adminRoutes.invalidateAdminCache('users');
                    }
                } catch (_) {}
            }

            const responseOverrides = {};
            if (favorites !== undefined && favoritesMongoSaved) responseOverrides.favorites = favorites;
            if (playlists !== undefined && playlistsMongoSaved) responseOverrides.playlists = playlists;
            const userResponse = buildUserResponse(authUser, profile || req.user?.profile, subscription, savedMongoDoc, responseOverrides);
            const updatedAt = userResponse.updatedAt || nowIso;
            const profileVersion = userResponse.profileVersion || nextProfileVersion;

            // 6. Phát sự kiện Realtime tới các thiết bị/tab khác của cùng tài khoản
            try {
                if (typeof global.emitUserRealtimeUpdate === 'function') {
                    global.emitUserRealtimeUpdate(userId, {
                        type: 'profile_updated',
                        user: userResponse,
                        profileVersion,
                        updatedAt
                    });
                }
            } catch (rtErr) {
                console.warn('[Auth] emitUserRealtimeUpdate warn:', rtErr.message);
            }

            return res.json({
                success: true,
                message: 'Cập nhật hồ sơ thành công!',
                data: userResponse,
                user: userResponse,
                updatedAt,
                profileVersion
            });

        } catch (err) {
            console.error('[Auth] Update profile error:', err);
            return res.status(500).json({ success: false, message: 'Lỗi khi cập nhật thông tin.' });
        }
    });
};

router.put('/profile', requireAuth, handleUpdateProfile);
router.put('/updatedetails', requireAuth, handleUpdateProfile);

// ── POST /api/auth/forgot-password ──────────────────────────────────────────
const forgotLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: { success: false, message: 'Bạn đã yêu cầu đặt lại mật khẩu quá nhiều lần. Vui lòng thử lại sau 15 phút.' },
    standardHeaders: true,
    legacyHeaders: false
});

router.put('/updatepassword', requireAuth, forgotLimiter, async (req, res) => {
    try {
        const { currentPassword, newPassword } = req.body || {};
        if (!currentPassword || !newPassword) {
            return res.status(400).json({ success: false, message: 'Vui lòng nhập đầy đủ mật khẩu hiện tại và mật khẩu mới.' });
        }
        const passwordRegex = /^(?=.*[A-Za-z])(?=.*\d)[A-Za-z\d@$!%*#?&]{8,}$/;
        if (!passwordRegex.test(String(newPassword))) {
            return res.status(400).json({ success: false, message: 'Mật khẩu mới phải ít nhất 8 ký tự, gồm ít nhất 1 chữ cái và 1 chữ số.' });
        }
        const email = req.user && req.user.email;
        if (!email) {
            return res.status(400).json({ success: false, message: 'Không tìm thấy email tài khoản.' });
        }
        const authClient = createStatelessSupabaseClient();
        const { error: verifyErr } = await authClient.auth.signInWithPassword({ email, password: String(currentPassword) });
        if (verifyErr) {
            return res.status(400).json({ success: false, message: 'Mật khẩu hiện tại không đúng.' });
        }
        const { error: updateErr } = await supabaseAdmin.auth.admin.updateUserById(req.user.id, { password: String(newPassword) });
        if (updateErr) {
            return res.status(500).json({ success: false, message: 'Không thể cập nhật mật khẩu: ' + updateErr.message });
        }
        clearUserProfileCache(req.user.id);
        return res.json({ success: true, message: 'Đổi mật khẩu thành công!' });
    } catch (err) {
        console.error('[Auth] Update password error:', err.message);
        return res.status(500).json({ success: false, message: 'Lỗi server khi đổi mật khẩu.' });
    }
});

router.post('/forgot-password', forgotLimiter, async (req, res) => {
    try {
        const { email } = req.body;
        if (!email) return res.status(400).json({ success: false, message: 'Vui lòng nhập email.' });

        const TRUSTED_RESET_ORIGINS = ['https://aphim.store', 'https://www.aphim.store', 'http://localhost:3005'];
        const rawOrigin = String(req.get('origin') || process.env.SITE_URL || 'https://aphim.store').replace(/\/+$/, '');
        const cleanOrigin = TRUSTED_RESET_ORIGINS.includes(rawOrigin) ? rawOrigin : (process.env.SITE_URL || 'https://aphim.store').replace(/\/+$/, '');
        const redirectTo = `${cleanOrigin}/reset-password`;

        const authClient = createStatelessSupabaseClient();
        const { error } = await authClient.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
            redirectTo: redirectTo
        });

        if (error) {
            console.warn('[Auth] Supabase resetPassword error:', error.message);
        }

        // Luôn trả về thành công để tránh email enumeration bảo mật
        return res.json({ 
            success: true, 
            message: 'Nếu email tồn tại trong hệ thống, liên kết đặt lại mật khẩu đã được gửi đến hộp thư của bạn.' 
        });

    } catch (err) {
        console.error('[Auth] Forgot password error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server khi xử lý yêu cầu.' });
    }
});

// ── POST /api/auth/reset-password ───────────────────────────────────────────
router.post('/reset-password', async (req, res) => {
    try {
        const { accessToken, token, newPassword } = req.body;
        const validToken = accessToken || token;

        if (!validToken) {
            return res.status(400).json({ 
                success: false, 
                message: 'Thiếu mã xác thực đặt lại mật khẩu hoặc liên kết đã hết hạn.' 
            });
        }

        if (!newPassword) {
            return res.status(400).json({ 
                success: false, 
                message: 'Vui lòng nhập mật khẩu mới.' 
            });
        }

        const passwordRegex = /^(?=.*[A-Za-z])(?=.*\d)[A-Za-z\d@$!%*#?&]{8,}$/;
        if (!passwordRegex.test(newPassword)) {
            return res.status(400).json({ 
                success: false, 
                message: 'Mật khẩu mới phải có ít nhất 8 ký tự, gồm ít nhất 1 chữ cái và 1 chữ số.' 
            });
        }

        // Lấy thông tin user từ Access Token Supabase (dùng stateless client)
        const authClient = createStatelessSupabaseClient();
        const { data: { user }, error: userErr } = await authClient.auth.getUser(validToken);
        if (userErr || !user) {
            return res.status(401).json({ 
                success: false, 
                message: 'Liên kết xác thực đã hết hạn hoặc không hợp lệ. Vui lòng gửi lại yêu cầu mới.' 
            });
        }

        // Cập nhật mật khẩu mới qua Supabase Admin API
        const { error: updateErr } = await supabaseAdmin.auth.admin.updateUserById(user.id, {
            password: newPassword
        });

        if (updateErr) {
            console.error('[Auth] Update password error:', updateErr);
            return res.status(400).json({ 
                success: false, 
                message: updateErr.message || 'Không thể đổi mật khẩu, vui lòng thử lại.' 
            });
        }

        // Ghi log bảo mật
        if (SecurityLog) {
            SecurityLog.create({
                user_id: user.id,
                email: user.email,
                action: 'reset_password',
                ip_address: getClientIp(req),
                user_agent: req.headers['user-agent'],
                status: 'success'
            }).catch(err => console.error('[SecurityLog] Error:', err.message));
        }

        return res.json({
            success: true,
            message: 'Đặt lại mật khẩu thành công! Bạn có thể đăng nhập bằng mật khẩu mới ngay bây giờ.'
        });

    } catch (err) {
        console.error('[Auth] Reset password error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server khi đặt lại mật khẩu.' });
    }
});

// ── POST /api/auth/refresh ───────────────────────────────────────────────────
router.post('/refresh', async (req, res) => {
    try {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        const refresh_token = req.body?.refresh_token || req.body?.refreshToken;
        if (!refresh_token) {
            return res.status(400).json({ success: false, message: 'Thiếu refresh_token.' });
        }

        const authClient = createStatelessSupabaseClient();
        const { data, error } = await authClient.auth.refreshSession({ refresh_token });
        if (error || !data?.session) {
            return res.status(401).json({ success: false, message: 'Refresh token không hợp lệ hoặc đã hết hạn.' });
        }

        const { expiresIn, expiresAt } = buildSessionExpiryFields(data.session);
        return res.json({
            success: true,
            token: data.session.access_token,
            refresh_token: data.session.refresh_token,
            expiresIn,
            expiresAt
        });

    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server khi refresh token.' });
    }
});

// ── Helper: Build user response object ──────────────────────────────────────
function buildUserResponse(authUser, profile, subscription = null, mongoDoc = null, overrides = null) {
    const meta = authUser?.user_metadata || {};
    const mongoTs = mongoDoc?.updated_at ? (new Date(mongoDoc.updated_at).getTime() || 0) : 0;
    const profileTs = profile?.updated_at ? (new Date(profile.updated_at).getTime() || 0) : 0;
    const metaTs = meta.updated_at ? (new Date(meta.updated_at).getTime() || 0) : 0;
    const authTs = authUser?.updated_at ? (new Date(authUser.updated_at).getTime() || 0) : 0;
    // Nếu Admin cập nhật trực tiếp bảng profiles mới hơn MongoDB (>2s), ưu tiên cột lõi của profiles
    const preferProfileCore = Boolean(profileTs && mongoTs && profileTs > mongoTs + 2000);
    // Chỉ coi giá trị mặc định SQL ở các cột mở rộng mới thêm trên `profiles` là chính thức sau khi profile_version > 0
    const profileHasExtendedWrites = Number(profile?.profile_version || 0) > 0;

    const resolveField = (mongoVal, profileVal, metaVal, defaultVal) => {
        if (mongoVal !== undefined && mongoVal !== null) return mongoVal;
        if (profileVal !== undefined && profileVal !== null) {
            if (profileHasExtendedWrites || profileVal !== defaultVal) return profileVal;
        }
        if (metaVal !== undefined && metaVal !== null) return metaVal;
        if (profileVal !== undefined && profileVal !== null) return profileVal;
        return defaultVal;
    };

    const resolveCoreVisualField = (mongoVal, profileVal, metaVal, defaultVal) => {
        if (preferProfileCore && profileVal !== undefined && profileVal !== null) return profileVal;
        if (mongoVal !== undefined && mongoVal !== null) return mongoVal;
        if (profileVal !== undefined && profileVal !== null) return profileVal;
        if (metaVal !== undefined && metaVal !== null) return metaVal;
        return defaultVal;
    };

    const resolvedGender = normalizeGenderValue(
        resolveField(mongoDoc?.gender, profile?.gender, meta.gender, 'other')
    ) || 'other';

    // Ưu tiên profiles.avatar_url -> meta.avatar_url -> legacy meta.avatar
    const rawAvatar = (typeof profile?.avatar_url === 'string' && profile.avatar_url !== '')
        ? profile.avatar_url
        : (profile?.avatar_url === '' && (meta.avatar_url === '' || meta.avatar_url === null))
            ? ''
            : (meta.avatar_url || meta.avatar || '');
    const avatar = (rawAvatar && !isLegacyDicebearUrl(rawAvatar))
        ? rawAvatar
        : pickDefaultAnimeAvatar(authUser?.id || authUser?.email || profile?.name, resolvedGender);

    const metaFrame = meta.equipped_frame !== undefined ? meta.equipped_frame : meta.equippedFrame;
    const rawFrame = resolveCoreVisualField(mongoDoc?.equipped_frame, profile?.equipped_frame, metaFrame, 'frame_none');
    const frame = (!rawFrame || rawFrame === 'none') ? 'frame_none' : rawFrame;

    const metaFrameUrl = meta.equipped_frame_url !== undefined ? meta.equipped_frame_url : meta.equippedFrameUrl;
    const metaFrameClass = meta.equipped_frame_class !== undefined ? meta.equipped_frame_class : meta.equippedFrameClass;
    const frameUrl = frame === 'frame_none'
        ? ''
        : resolveField(mongoDoc?.equipped_frame_url, profile?.equipped_frame_url, metaFrameUrl, '');
    const frameClass = frame === 'frame_none'
        ? ''
        : resolveField(mongoDoc?.equipped_frame_class, profile?.equipped_frame_class, metaFrameClass, '');

    const metaBanner = meta.equipped_banner !== undefined ? meta.equipped_banner : meta.equippedBanner;
    const rawBanner = resolveCoreVisualField(mongoDoc?.equipped_banner, profile?.equipped_banner, metaBanner, 'banner_default');
    const banner = rawBanner || 'banner_default';

    const metaColor = meta.equipped_color !== undefined ? meta.equipped_color : meta.equippedColor;
    const rawColor = resolveField(mongoDoc?.equipped_color, profile?.equipped_color, metaColor, 'color_default');
    const color = rawColor || 'color_default';

    const metaBadge = meta.equipped_badge !== undefined ? meta.equipped_badge : meta.equippedBadge;
    const badge = resolveField(mongoDoc?.equipped_badge, profile?.equipped_badge, metaBadge, '');

    const metaCover = meta.profile_cover !== undefined ? meta.profile_cover : meta.profileCover;
    const cover = resolveCoreVisualField(mongoDoc?.profile_cover, profile?.profile_cover, metaCover, '');

    const metaBannerAura = meta.banner_aura !== undefined ? meta.banner_aura : meta.bannerAura;
    const bannerAura = resolveField(mongoDoc?.banner_aura, profile?.banner_aura, metaBannerAura, '');

    const metaProfileAura = meta.profile_aura !== undefined ? meta.profile_aura : meta.profileAura;
    const profileAura = resolveField(mongoDoc?.profile_aura, profile?.profile_aura, metaProfileAura, '');

    const resolvedBio = String(resolveField(mongoDoc?.bio, profile?.bio, meta.bio, '') || '');
    const resolvedBirthday = String(resolveField(mongoDoc?.birthday, profile?.birthday, meta.birthday, '') || '');

    const metaNameIcon = meta.nameIcon !== undefined ? meta.nameIcon : meta.name_icon;
    const resolvedNameIcon = sanitizeNameIconValue(
        String(resolveField(mongoDoc?.name_icon, profile?.name_icon, metaNameIcon, '') || '')
    );

    const resolvedIsPublic = (mongoDoc && typeof mongoDoc.is_public === 'boolean')
        ? mongoDoc.is_public
        : (typeof profile?.is_public === 'boolean'
            ? profile.is_public
            : (meta.isPublic !== undefined
                ? Boolean(meta.isPublic)
                : (meta.is_public !== undefined ? Boolean(meta.is_public) : true)));

    const resolvedXu = mongoDoc?.xu ?? profile?.xu ?? meta.xu ?? 150;
    const resolvedXp = mongoDoc?.xp ?? profile?.xp ?? meta.xp ?? 0;
    const resolvedLevel = mongoDoc?.level ?? profile?.level ?? meta.level ?? 1;
    const resolvedStreak = mongoDoc?.streak_current ?? profile?.streak_current ?? meta.streak_current ?? 0;
    const resolvedStreakLast = mongoDoc?.streak_last_claimed || profile?.streak_last_claimed || '';

    const maxUpdatedTs = Math.max(mongoTs, profileTs, metaTs, authTs);
    const resolvedUpdatedAt = maxUpdatedTs > 0 ? new Date(maxUpdatedTs).toISOString() : new Date().toISOString();
    const resolvedProfileVersion = Number(mongoDoc?.profile_version ?? profile?.profile_version ?? meta.profile_version ?? 0) || 0;

    const favorites = (overrides && Array.isArray(overrides.favorites))
        ? overrides.favorites
        : (Array.isArray(meta.favorites) ? meta.favorites : []);
    const watchHistory = meta.watchHistory || meta.watch_history || [];
    const watchProgress = meta.watchProgress || meta.watch_progress || {};
    const playlists = (overrides && Array.isArray(overrides.playlists))
        ? overrides.playlists
        : (Array.isArray(meta.playlists) ? meta.playlists : []);
    const inventory = meta.inventory || { frames: [], banners: [] };
    const ownedFrames = meta.ownedFrames || meta.owned_frames || [];
    const ownedBanners = meta.ownedBanners || meta.owned_banners || [];
    const ownedItems = meta.ownedItems || meta.owned_items || [];
    const streakData = meta.streakData || meta.streak_data || null;
    const missionsData = meta.missionsData || meta.missions_data || null;

    return {
        id: authUser.id,
        _id: authUser.id,
        email: authUser.email,
        name: profile?.name || meta.name || (authUser.email ? authUser.email.split('@')[0] : 'User'),
        phone: (profile?.phone !== undefined && profile?.phone !== null) ? profile.phone : (meta.phone || ''),
        bio: resolvedBio,
        birthday: resolvedBirthday,
        gender: resolvedGender,
        nameIcon: resolvedNameIcon,
        name_icon: resolvedNameIcon,
        isPublic: resolvedIsPublic,
        avatar: avatar,
        avatar_url: avatar,
        role: profile?.role || meta.role || 'user',
        is_blocked: profile?.is_blocked || false,
        xu: resolvedXu,
        coins: resolvedXu,
        xp: resolvedXp,
        level: resolvedLevel,
        streak_current: resolvedStreak,
        streak_last_claimed: resolvedStreakLast,
        equippedFrame: frame,
        equipped_frame: frame,
        equippedFrameUrl: frameUrl,
        equipped_frame_url: frameUrl,
        equippedFrameClass: frameClass,
        equipped_frame_class: frameClass,
        equippedBanner: banner,
        equipped_banner: banner,
        bannerAura: bannerAura,
        banner_aura: bannerAura,
        profileAura: profileAura,
        profile_aura: profileAura,
        equippedColor: color,
        equipped_color: color,
        equippedBadge: badge,
        equipped_badge: badge,
        profileCover: cover,
        profile_cover: cover,
        favorites: favorites,
        watchHistory: watchHistory,
        watch_history: watchHistory,
        watchProgress: watchProgress,
        watch_progress: watchProgress,
        playlists: playlists,
        inventory: inventory,
        ownedFrames: ownedFrames,
        owned_frames: ownedFrames,
        ownedBanners: ownedBanners,
        owned_banners: ownedBanners,
        ownedItems: ownedItems,
        owned_items: ownedItems,
        streakData: {
            streak: resolvedStreak ?? streakData?.streak ?? 0,
            current: resolvedStreak ?? streakData?.current ?? 0,
            lastDate: resolvedStreakLast || streakData?.lastDate || ''
        },
        missionsData: missionsData,
        settings: meta.settings || {},
        notifications: meta.notifications || [],
        subscription: subscription ? {
            plan: subscription.plan,
            status: subscription.status,
            expires_at: subscription.expires_at,
            endDate: subscription.expires_at
        } : { plan: 'FREE', status: 'active' },
        updatedAt: resolvedUpdatedAt,
        updated_at: resolvedUpdatedAt,
        profileVersion: resolvedProfileVersion,
        profile_version: resolvedProfileVersion,
        created_at: authUser.created_at
    };
}

router._internal = {
    findDeletedAccountByEmail,
    buildUserResponse,
    buildSessionExpiryFields
};

module.exports = router;
