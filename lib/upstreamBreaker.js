/**
 * lib/upstreamBreaker.js
 * Shared CommonJS circuit breaker for external movie/stream upstream providers.
 * Prevents dead or blocked upstreams (ophim 404, nguonc CF 403, dead tophim/sofaflix mirrors)
 * from stalling requests with repeated multi-second timeouts.
 */

const DEFAULT_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes
const DEFAULT_TRANSIENT_COOLDOWN_MS = 105 * 1000; // 105 seconds after consecutive transient failures
const DEFAULT_FAILURE_WINDOW_MS = 60 * 1000; // 60-second sliding streak window
const PROVIDER_COOLDOWNS_MS = Object.freeze({
    ophim: 30 * 60 * 1000,        // 30 minutes (permanently dead/stopped)
    nguonc: 6 * 60 * 1000,        // 6 minutes for hard 403/CF block (not 30m!)
    tophim: 15 * 60 * 1000,       // 15 minutes
    sofaflix_cam: 30 * 60 * 1000  // 30 minutes
});

/**
 * providerKey -> {
 *   openUntil: number,
 *   reason: string,
 *   trippedAt: number | null,
 *   trips: number,
 *   consecutiveFailures: number,
 *   lastFailureAt: number | null,
 *   lastSuccessAt: number | null
 * }
 */
const circuits = new Map();

function normalizeKey(providerKey) {
    return String(providerKey || '').trim().toLowerCase();
}

function getDefaultCooldown(key) {
    return PROVIDER_COOLDOWNS_MS[key] || DEFAULT_COOLDOWN_MS;
}

/**
 * Check whether the circuit breaker is currently open for a provider.
 * @param {string} providerKey
 * @returns {boolean}
 */
function isOpen(providerKey) {
    const key = normalizeKey(providerKey);
    if (!key) return false;
    const state = circuits.get(key);
    if (!state || !state.openUntil) return false;
    if (Date.now() < state.openUntil) {
        return true;
    }
    // Cooldown elapsed — close window cleanly so next failure logs once for the new window
    state.openUntil = 0;
    return false;
}

/**
 * Trip (open) the circuit breaker for a provider.
 * Logs once per open window to avoid log spam under concurrency.
 * @param {string} providerKey
 * @param {string} [reason='']
 * @param {number} [ttlMs]
 */
function trip(providerKey, reason = '', ttlMs) {
    const key = normalizeKey(providerKey);
    if (!key) return;

    const now = Date.now();
    const cooldownMs = (typeof ttlMs === 'number' && Number.isFinite(ttlMs) && ttlMs > 0)
        ? ttlMs
        : getDefaultCooldown(key);

    const prev = circuits.get(key);
    const wasAlreadyOpen = Boolean(prev && prev.openUntil && now < prev.openUntil);
    const cleanReason = String(reason || '').trim();
    // Avoid endlessly extending openUntil from concurrent in-flight calls that fail while circuit is already open
    const nextOpenUntil = wasAlreadyOpen
        ? prev.openUntil
        : (now + cooldownMs);

    const nextState = {
        openUntil: nextOpenUntil,
        reason: cleanReason || (prev ? prev.reason : ''),
        trippedAt: wasAlreadyOpen && prev.trippedAt ? prev.trippedAt : now,
        trips: (prev ? prev.trips : 0) + (wasAlreadyOpen ? 0 : 1),
        consecutiveFailures: 0,
        lastFailureAt: now,
        lastSuccessAt: prev ? prev.lastSuccessAt : null
    };
    circuits.set(key, nextState);

    if (!wasAlreadyOpen) {
        const secs = Math.round(cooldownMs / 1000);
        console.warn(
            `[UpstreamBreaker] Circuit OPEN for "${key}" (${secs}s)${cleanReason ? ` — ${cleanReason}` : ''}`
        );
    }
}

/**
 * Record a transient failure (timeout / ECONNABORTED / 5xx).
 * Trips the circuit ONLY after `threshold` consecutive failures within `windowMs`,
 * using a short cooldown (`ttlMs`, default 105s) instead of banning the provider on a single blip.
 * @param {string} providerKey
 * @param {string} [reason='']
 * @param {{ threshold?: number, ttlMs?: number, windowMs?: number }} [options]
 * @returns {{ tripped: boolean, consecutiveFailures: number }}
 */
function recordFailure(providerKey, reason = '', options = {}) {
    const key = normalizeKey(providerKey);
    if (!key) return { tripped: false, consecutiveFailures: 0 };

    const opts = (options && typeof options === 'object') ? options : {};
    const threshold = (typeof opts.threshold === 'number' && Number.isFinite(opts.threshold) && opts.threshold >= 1)
        ? Math.floor(opts.threshold)
        : 3;
    const ttlMs = (typeof opts.ttlMs === 'number' && Number.isFinite(opts.ttlMs) && opts.ttlMs > 0)
        ? opts.ttlMs
        : DEFAULT_TRANSIENT_COOLDOWN_MS;
    const windowMs = (typeof opts.windowMs === 'number' && Number.isFinite(opts.windowMs) && opts.windowMs > 0)
        ? opts.windowMs
        : DEFAULT_FAILURE_WINDOW_MS;

    const now = Date.now();
    const prev = circuits.get(key);
    if (prev && prev.openUntil && now < prev.openUntil) {
        return { tripped: true, consecutiveFailures: prev.consecutiveFailures || 0 };
    }

    const withinWindow = Boolean(prev && prev.lastFailureAt && (now - prev.lastFailureAt <= windowMs));
    const nextStreak = withinWindow ? ((prev.consecutiveFailures || 0) + 1) : 1;

    const nextState = {
        openUntil: 0,
        reason: String(reason || '').trim() || (prev ? prev.reason : ''),
        trippedAt: prev ? prev.trippedAt : null,
        trips: prev ? prev.trips : 0,
        consecutiveFailures: nextStreak,
        lastFailureAt: now,
        lastSuccessAt: prev ? prev.lastSuccessAt : null
    };
    circuits.set(key, nextState);

    if (nextStreak >= threshold) {
        trip(key, `${reason || 'transient'} (${nextStreak}x)`, ttlMs);
        return { tripped: true, consecutiveFailures: nextStreak };
    }
    return { tripped: false, consecutiveFailures: nextStreak };
}

/**
 * Record a successful call for a provider and immediately close any open circuit.
 * @param {string} providerKey
 */
function recordSuccess(providerKey) {
    const key = normalizeKey(providerKey);
    if (!key) return;

    const now = Date.now();
    const prev = circuits.get(key);
    if (!prev) {
        circuits.set(key, {
            openUntil: 0,
            reason: '',
            trippedAt: null,
            trips: 0,
            consecutiveFailures: 0,
            lastFailureAt: null,
            lastSuccessAt: now
        });
        return;
    }

    prev.openUntil = 0;
    prev.reason = '';
    prev.consecutiveFailures = 0;
    prev.lastSuccessAt = now;
}

/**
 * Determine whether an HTTP status code should trip a provider circuit.
 * @param {number} status
 * @returns {boolean}
 */
function shouldTripStatus(status) {
    const code = Number(status);
    if (!Number.isFinite(code)) return false;
    return code === 403 || code === 404 || code === 410 || code >= 500;
}

/**
 * Return a read-only snapshot of all tracked circuits.
 * @returns {Record<string, { open: boolean, remainingMs: number, openUntil: number, reason: string, trips: number, trippedAt: number | null, lastSuccessAt: number | null }>}
 */
function getStatus() {
    const now = Date.now();
    const snapshot = {};
    for (const [key, state] of circuits.entries()) {
        const open = Boolean(state.openUntil && now < state.openUntil);
        snapshot[key] = {
            open,
            remainingMs: open ? Math.max(0, state.openUntil - now) : 0,
            openUntil: open ? state.openUntil : 0,
            reason: state.reason || '',
            trips: state.trips || 0,
            consecutiveFailures: state.consecutiveFailures || 0,
            trippedAt: state.trippedAt || null,
            lastFailureAt: state.lastFailureAt || null,
            lastSuccessAt: state.lastSuccessAt || null
        };
    }
    return snapshot;
}

module.exports = {
    isOpen,
    trip,
    recordFailure,
    recordSuccess,
    shouldTripStatus,
    getStatus
};
