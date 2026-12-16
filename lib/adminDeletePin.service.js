/**
 * lib/adminDeletePin.service.js
 * Dịch vụ xác thực Mã PIN 6 số cấp cao cho thao tác Xóa Vĩnh Viễn Tài Khoản.
 * - Lưu hash scrypt (N=16384, r=8, p=1, salt 32 bytes) trên SiteSetting nếu Admin đổi mã PIN qua UI,
 *   hoặc đối chiếu constant-time với biến môi trường ADMIN_DELETE_PIN (mặc định fallback: 093701).
 * - Chống dò mã (Brute-force): tối đa 5 lần sai trong 15 phút -> khóa 15 phút theo adminId + IP.
 * - Tuyệt đối không bao giờ trả mã PIN hay hash về phía Frontend.
 */
const crypto = require('crypto');
const SiteSetting = require('../models/SiteSetting');

const SETTING_KEY = 'admin_delete_pin_hash';
const DEFAULT_FALLBACK_PIN = '093701';
const PIN_REGEX = /^\d{6}$/;

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000; // 15 phút

const PIN_CACHE_TTL_MS = 30 * 1000;
let cachedDbPinSetting = { loadedAt: 0, value: null };
let defaultPinProdWarned = false;

function warnIfDefaultPinInProduction(source) {
    if (source !== 'default' || defaultPinProdWarned) return;
    if (process.env.NODE_ENV === 'production') {
        defaultPinProdWarned = true;
        console.warn(
            '[Security][AdminDeletePin] ⚠️ Đang sử dụng mã PIN xóa tài khoản MẶC ĐỊNH trong production! ' +
            'Vui lòng thiết lập ADMIN_DELETE_PIN hoặc đổi mã PIN 6 số trong Admin Dashboard.'
        );
    }
}

// Bộ đếm chống brute-force trong RAM (key: `${adminId}:${ip}`)
const failureStore = new Map();

function normalizePin(raw) {
    return String(raw ?? '').trim();
}

function isValidSixDigitPin(pin) {
    return PIN_REGEX.test(normalizePin(pin));
}

function hashPinScrypt(pin) {
    const clean = normalizePin(pin);
    if (!PIN_REGEX.test(clean)) {
        throw new Error('Mã PIN phải gồm đúng 6 chữ số (0-9).');
    }
    const salt = crypto.randomBytes(32).toString('hex');
    const derived = crypto.scryptSync(clean, salt, SCRYPT_KEYLEN, {
        N: SCRYPT_N,
        r: SCRYPT_R,
        p: SCRYPT_P
    }).toString('hex');
    return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt}$${derived}`;
}

function verifyPinScrypt(pin, storedHash) {
    const clean = normalizePin(pin);
    if (!PIN_REGEX.test(clean) || typeof storedHash !== 'string') return false;
    const parts = storedHash.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;

    const N = parseInt(parts[1], 10);
    const r = parseInt(parts[2], 10);
    const p = parseInt(parts[3], 10);
    const salt = parts[4];
    const expectedHex = parts[5];
    if (!Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p) || !salt || !expectedHex) {
        return false;
    }

    try {
        const expectedBuf = Buffer.from(expectedHex, 'hex');
        const actualBuf = crypto.scryptSync(clean, salt, expectedBuf.length, { N, r, p });
        if (actualBuf.length !== expectedBuf.length) return false;
        return crypto.timingSafeEqual(actualBuf, expectedBuf);
    } catch (_) {
        return false;
    }
}

function timingSafeComparePlain(inputPin, targetPin) {
    const a = crypto.createHash('sha256').update(normalizePin(inputPin)).digest();
    const b = crypto.createHash('sha256').update(normalizePin(targetPin)).digest();
    return crypto.timingSafeEqual(a, b);
}

function invalidatePinCache() {
    cachedDbPinSetting = { loadedAt: 0, value: null };
}

async function getDbPinSetting() {
    const now = Date.now();
    if (cachedDbPinSetting.loadedAt && now - cachedDbPinSetting.loadedAt < PIN_CACHE_TTL_MS) {
        return cachedDbPinSetting.value;
    }
    if (!SiteSetting || !SiteSetting.db || SiteSetting.db.readyState !== 1) {
        return null;
    }
    try {
        const doc = await SiteSetting.findOne({ key: SETTING_KEY }).lean();
        const val = doc && doc.value && typeof doc.value === 'object' ? doc.value : null;
        cachedDbPinSetting = { loadedAt: now, value: val };
        return val;
    } catch (_) {
        return null;
    }
}

async function resolveActivePinConfig() {
    const dbVal = await getDbPinSetting();
    if (dbVal && typeof dbVal.hash === 'string' && dbVal.hash.startsWith('scrypt$')) {
        return {
            source: 'db',
            hash: dbVal.hash,
            updatedAt: dbVal.updated_at || null,
            updatedBy: dbVal.updated_by || ''
        };
    }

    const envRaw = normalizePin(process.env.ADMIN_DELETE_PIN);
    if (PIN_REGEX.test(envRaw)) {
        return {
            source: 'env',
            plain: envRaw,
            updatedAt: null,
            updatedBy: 'ENV'
        };
    }

    warnIfDefaultPinInProduction('default');
    return {
        source: 'default',
        plain: DEFAULT_FALLBACK_PIN,
        updatedAt: null,
        updatedBy: 'SYSTEM_DEFAULT'
    };
}

function getLockKey(adminId, ip) {
    const safeAdmin = String(adminId || 'unknown').trim();
    const safeIp = String(ip || 'unknown').trim();
    return `${safeAdmin}:${safeIp}`;
}

function cleanupExpiredFailures(now) {
    if (failureStore.size < 200) return;
    for (const [k, entry] of failureStore.entries()) {
        if (!entry || (entry.lockedUntil && now > entry.lockedUntil && now - entry.lastFailAt > LOCKOUT_WINDOW_MS)) {
            failureStore.delete(k);
        }
    }
}

function getLockoutStatus(adminId, ip) {
    const now = Date.now();
    const key = getLockKey(adminId, ip);
    const entry = failureStore.get(key);
    if (!entry) {
        return { locked: false, failedCount: 0, remainingAttempts: MAX_FAILED_ATTEMPTS, retryAfterSeconds: 0 };
    }
    if (entry.lockedUntil && now < entry.lockedUntil) {
        return {
            locked: true,
            failedCount: entry.count,
            remainingAttempts: 0,
            retryAfterSeconds: Math.max(1, Math.ceil((entry.lockedUntil - now) / 1000))
        };
    }
    if (now - entry.firstFailAt > LOCKOUT_WINDOW_MS) {
        failureStore.delete(key);
        return { locked: false, failedCount: 0, remainingAttempts: MAX_FAILED_ATTEMPTS, retryAfterSeconds: 0 };
    }
    return {
        locked: false,
        failedCount: entry.count,
        remainingAttempts: Math.max(0, MAX_FAILED_ATTEMPTS - entry.count),
        retryAfterSeconds: 0
    };
}

function recordPinFailure(adminId, ip) {
    const now = Date.now();
    cleanupExpiredFailures(now);
    const key = getLockKey(adminId, ip);
    const prev = failureStore.get(key);

    let entry;
    if (!prev || now - prev.firstFailAt > LOCKOUT_WINDOW_MS || (prev.lockedUntil && now >= prev.lockedUntil)) {
        entry = { count: 1, firstFailAt: now, lastFailAt: now, lockedUntil: 0 };
    } else {
        entry = {
            count: prev.count + 1,
            firstFailAt: prev.firstFailAt,
            lastFailAt: now,
            lockedUntil: prev.lockedUntil || 0
        };
    }

    if (entry.count >= MAX_FAILED_ATTEMPTS) {
        entry.lockedUntil = now + LOCKOUT_WINDOW_MS;
    }
    failureStore.set(key, entry);

    const locked = entry.lockedUntil > now;
    return {
        locked,
        failedCount: entry.count,
        remainingAttempts: locked ? 0 : Math.max(0, MAX_FAILED_ATTEMPTS - entry.count),
        retryAfterSeconds: locked ? Math.max(1, Math.ceil((entry.lockedUntil - now) / 1000)) : 0
    };
}

function clearPinFailures(adminId, ip) {
    failureStore.delete(getLockKey(adminId, ip));
}

function resetAllFailuresForTest() {
    failureStore.clear();
}

/**
 * Xác thực mã PIN 6 số (kiểm tra khóa brute-force + so khớp an toàn timingSafeEqual)
 */
async function verifyAdminDeletePin({ pin, adminId, ip }) {
    const lock = getLockoutStatus(adminId, ip);
    if (lock.locked) {
        return {
            ok: false,
            code: 'PIN_LOCKED',
            message: `Bạn đã nhập sai mã PIN quá ${MAX_FAILED_ATTEMPTS} lần. Vui lòng thử lại sau ${Math.ceil(lock.retryAfterSeconds / 60)} phút.`,
            remainingAttempts: 0,
            retryAfterSeconds: lock.retryAfterSeconds
        };
    }

    const clean = normalizePin(pin);
    if (!PIN_REGEX.test(clean)) {
        return {
            ok: false,
            code: 'INVALID_FORMAT',
            message: 'Mã xác thực xóa tài khoản phải gồm đúng 6 chữ số (0-9).',
            remainingAttempts: lock.remainingAttempts,
            retryAfterSeconds: 0
        };
    }

    const config = await resolveActivePinConfig();
    let matched = false;
    if (config.source === 'db') {
        matched = verifyPinScrypt(clean, config.hash);
    } else {
        matched = timingSafeComparePlain(clean, config.plain);
    }

    if (!matched) {
        const fail = recordPinFailure(adminId, ip);
        return {
            ok: false,
            code: fail.locked ? 'PIN_LOCKED' : 'PIN_MISMATCH',
            message: fail.locked
                ? `Mã PIN không chính xác. Đã khóa thao tác xóa trong 15 phút để bảo vệ hệ thống.`
                : `Mã PIN 6 số không chính xác. Còn ${fail.remainingAttempts} lần thử.`,
            remainingAttempts: fail.remainingAttempts,
            retryAfterSeconds: fail.retryAfterSeconds,
            failedCount: fail.failedCount
        };
    }

    clearPinFailures(adminId, ip);
    return {
        ok: true,
        source: config.source,
        remainingAttempts: MAX_FAILED_ATTEMPTS,
        retryAfterSeconds: 0
    };
}

/**
 * Đổi mã PIN 6 số và lưu dạng hash scrypt vào MongoDB SiteSetting
 */
async function rotateAdminDeletePin({ currentPin, newPin, adminId, adminEmail, ip }) {
    const verify = await verifyAdminDeletePin({ pin: currentPin, adminId, ip });
    if (!verify.ok) {
        return verify;
    }

    const cleanNew = normalizePin(newPin);
    if (!PIN_REGEX.test(cleanNew)) {
        return {
            ok: false,
            code: 'INVALID_NEW_PIN',
            message: 'Mã PIN mới phải gồm đúng 6 chữ số (0-9).'
        };
    }

    const hash = hashPinScrypt(cleanNew);
    const updatedAt = new Date().toISOString();
    await SiteSetting.findOneAndUpdate(
        { key: SETTING_KEY },
        {
            $set: {
                value: {
                    hash,
                    updated_at: updatedAt,
                    updated_by: String(adminEmail || adminId || 'Admin')
                }
            }
        },
        { upsert: true, returnDocument: 'after' }
    );
    invalidatePinCache();

    return {
        ok: true,
        source: 'db',
        updatedAt
    };
}

async function getPinSecurityStatus() {
    const config = await resolveActivePinConfig();
    return {
        source: config.source,
        isDefault: config.source === 'default',
        updatedAt: config.updatedAt
    };
}

async function getPinStatus(adminId, ip) {
    const config = await resolveActivePinConfig();
    const lock = getLockoutStatus(adminId, ip);
    return {
        configured: true,
        source: config.source,
        isDefault: config.source === 'default',
        updatedAt: config.updatedAt,
        updatedBy: config.updatedBy,
        maxAttempts: MAX_FAILED_ATTEMPTS,
        lockoutMinutes: Math.round(LOCKOUT_WINDOW_MS / 60000),
        locked: lock.locked,
        remainingAttempts: lock.remainingAttempts,
        retryAfterSeconds: lock.retryAfterSeconds
    };
}

module.exports = {
    DEFAULT_FALLBACK_PIN,
    MAX_FAILED_ATTEMPTS,
    LOCKOUT_WINDOW_MS,
    isValidSixDigitPin,
    hashPinScrypt,
    verifyPinScrypt,
    verifyAdminDeletePin,
    rotateAdminDeletePin,
    getPinSecurityStatus,
    getPinStatus,
    getLockoutStatus,
    clearPinFailures,
    invalidatePinCache,
    resetAllFailuresForTest
};
