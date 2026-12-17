/**
 * REAL-TIME USER DATA SYNC MODULE
 * Authenticates over Socket.IO with user JWT, listens to private USER_UPDATE room events,
 * refreshes authoritative server state via authService.syncProfile(true), and updates UI instantaneously.
 */

class RealtimeSync {
    constructor() {
        this.socket = null;
        this.socketMode = null;
        this.currentToken = '';
        this.currentUserId = '';
        this._initPromise = null;
        this._guestInitPromise = null;
        this._guestIdleTimer = null;
        this._hadAuthConnectedOnce = false;
        this._hadGuestConnectedOnce = false;
        this._lastAuthRefreshAttempt = 0;
        this._handlingUpdate = false;
        this._pendingUpdateData = null;
        this.backendUrl = (typeof API_CONFIG !== 'undefined' && API_CONFIG.BACKEND_URL)
            ? API_CONFIG.BACKEND_URL.replace(/\/api\/?$/, '')
            : (typeof window !== 'undefined' && window.location ? window.location.origin : 'http://localhost:3005');

        this._setupListeners();

        this._bootTriggered = false;
        const triggerBoot = () => {
            if (this._bootTriggered) return;
            this._bootTriggered = true;
            this.delayedInit();
        };
        if (document.readyState === 'complete') {
            triggerBoot();
        } else {
            window.addEventListener('load', triggerBoot, { once: true });
            // Never stall behind slow external movie posters or ad scripts
            setTimeout(triggerBoot, 900);
        }
    }

    _getAuthToken() {
        try {
            if (typeof authService !== 'undefined' && authService && typeof authService.getToken === 'function') {
                const t = authService.getToken();
                if (t && typeof t === 'string') {
                    const clean = t.trim();
                    if (clean && !clean.startsWith('demo_') && !clean.startsWith('mock-')) return clean;
                }
            }
        } catch (_) {}
        try {
            const raw = localStorage.getItem('cinestream_token') || localStorage.getItem('token') || localStorage.getItem('aphim_token') || '';
            const clean = String(raw).trim();
            if (clean && !clean.startsWith('demo_') && !clean.startsWith('mock-')) return clean;
        } catch (_) {}
        return '';
    }

    _getCurrentUserSafe() {
        try {
            if (typeof authService !== 'undefined' && authService && typeof authService.getCurrentUser === 'function') {
                return authService.getCurrentUser() || null;
            }
        } catch (_) {}
        return null;
    }

    _getUserIdSafe(userObj) {
        const u = userObj || this._getCurrentUserSafe();
        if (!u || typeof u !== 'object') return '';
        return String(u.id || u._id || '').trim();
    }

    _isLoggedInSafe() {
        try {
            return typeof authService !== 'undefined' && authService && typeof authService.isLoggedIn === 'function' && authService.isLoggedIn();
        } catch (_) {
            return false;
        }
    }

    _setupListeners() {
        const handleAuthEvent = () => {
            this._clearGuestIdleTimer();
            this.ensureConnectedWithLatestToken();
        };

        // Reconnect / sync auth on login, token refresh, or profile sync
        window.addEventListener('auth:login', handleAuthEvent);
        window.addEventListener('auth:tokenRefreshed', handleAuthEvent);
        window.addEventListener('userLogin', handleAuthEvent);
        window.addEventListener('auth:profileSynced', handleAuthEvent);

        // Tear down auth socket cleanly on logout, then resume lightweight guest broadcast socket
        window.addEventListener('auth:logout', () => {
            this.disconnect();
            this._scheduleGuestConnect(1200);
        });

        // Self-heal immediately on tab return or network recovery (both Member and Guest)
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) return;
            if (this._isLoggedInSafe()) {
                this.ensureConnectedWithLatestToken();
            } else {
                this.ensureGuestConnected();
            }
        });
        window.addEventListener('online', () => {
            if (this._isLoggedInSafe()) {
                this.ensureConnectedWithLatestToken();
            } else {
                this.ensureGuestConnected();
            }
        });

        // Periodic self-healing check for authenticated sessions only (zero background polling for guests)
        setInterval(() => {
            if (this._isLoggedInSafe() && (!this.socket || !this.socket.connected || this.socketMode !== 'auth')) {
                this.ensureConnectedWithLatestToken();
            }
        }, 10000);
    }

    _clearGuestIdleTimer() {
        if (this._guestIdleTimer) {
            clearTimeout(this._guestIdleTimer);
            this._guestIdleTimer = null;
        }
    }

    _scheduleGuestConnect(delayMs = 800) {
        this._clearGuestIdleTimer();
        this._guestIdleTimer = setTimeout(() => {
            this._guestIdleTimer = null;
            if (this._isLoggedInSafe() || document.hidden) return;
            const run = () => {
                if (!this._isLoggedInSafe() && !document.hidden) {
                    this.ensureGuestConnected();
                }
            };
            if (typeof window.requestIdleCallback === 'function') {
                window.requestIdleCallback(run, { timeout: 600 });
            } else {
                run();
            }
        }, delayMs);
    }

    async delayedInit() {
        let attempts = 0;
        while (typeof authService === 'undefined' && attempts < 30) {
            await new Promise((r) => setTimeout(r, 150));
            attempts++;
        }

        if (typeof authService !== 'undefined' && authService && authService.whenReady) {
            try {
                await Promise.race([
                    authService.whenReady,
                    new Promise((r) => setTimeout(r, 1200))
                ]);
            } catch (_) {}
        }

        if (this._isLoggedInSafe()) {
            this.init();
        } else {
            this._scheduleGuestConnect(800);
        }
    }

    disconnect() {
        this._clearGuestIdleTimer();
        this.socketMode = null;
        this.currentToken = '';
        this.currentUserId = '';
        this._hadAuthConnectedOnce = false;
        this._hadGuestConnectedOnce = false;
        if (this.socket) {
            try {
                this.socket.removeAllListeners();
                this.socket.disconnect();
            } catch (_) {}
            this.socket = null;
        }
    }

    async _ensureSocketIoLoaded() {
        if (typeof io !== 'undefined') return true;
        try {
            await this.loadScript(`${this.backendUrl}/socket.io/socket.io.js`);
        } catch (_) {
            try {
                await this.loadScript('https://cdn.socket.io/4.7.2/socket.io.min.js');
            } catch (e) {
                console.warn('[Realtime] Socket.io client load failed:', e);
                return false;
            }
        }
        return typeof io !== 'undefined';
    }

    _mapNotifToastType(rawType) {
        const t = String(rawType || 'info').trim().toLowerCase();
        if (t === 'tv_app' || t === 'app_update' || t === 'vip' || t === 'promotion') return 'promo';
        if (t === 'success' || t === 'error' || t === 'warning' || t === 'coin') return t;
        return 'info';
    }

    _dispatchRealtimeToast(payload) {
        if (!payload || payload.show_toast !== true) return;
        const body = String(payload.message || payload.title || '').trim();
        if (!body) return;
        const title = String(payload.badge_label || payload.title || '').trim();
        const type = this._mapNotifToastType(payload.type);
        const safeLink = (payload.link && typeof payload.link === 'string' && /^(\/|https?:\/\/)/i.test(payload.link.trim()))
            ? payload.link.trim()
            : '';
        try {
            if (typeof window.showToast === 'function') {
                window.showToast(body, {
                    type,
                    title: title && title !== body ? title : undefined,
                    duration: 5500,
                    onClick: safeLink ? () => { window.location.href = safeLink; } : null
                });
            } else if (typeof showMessage === 'function') {
                showMessage(body, type, 5500);
            }
        } catch (_) {}
    }

    _isClientAuthenticated() {
        try {
            if (this._isLoggedInSafe()) return true;
            const tok = this._getAuthToken();
            const usr = this._getCurrentUserSafe();
            return Boolean(tok && usr);
        } catch (_) {
            return false;
        }
    }

    _unhideBroadcastId(rawId) {
        const clean = String(rawId || '').trim();
        if (!clean) return;
        try {
            if (typeof window.unhideNotificationId === 'function') {
                window.unhideNotificationId(clean);
            } else if (window.APHeaderBellNotif && typeof window.APHeaderBellNotif.removeGuestDeletedId === 'function') {
                window.APHeaderBellNotif.removeGuestDeletedId(clean);
            }
        } catch (_) {}
    }

    _handleSystemNotification(data) {
        const payload = (data && typeof data === 'object') ? data : {};
        const audience = String(payload.target_audience || payload.audience || '').toLowerCase();
        const action = String(payload.action || '').toLowerCase();
        const isResend = action === 'resend' || Boolean(payload.resent_at);
        const annId = String(payload.id || payload._id || payload.announcement_id || '').trim();

        const loggedIn = this._isClientAuthenticated();
        if (loggedIn) {
            // Guest-only announcements never target logged-in members
            if (audience === 'guest') return;
            if (isResend && annId) {
                this._unhideBroadcastId(annId);
            }
            if (typeof window.syncNotifications === 'function') {
                try { window.syncNotifications(true); } catch (_) {}
            }
            if (payload.title || payload.message) {
                this._dispatchRealtimeToast(payload);
            }
            return;
        }

        // Guest mode: ONLY react when explicitly marked public_visible === true (public or guest audience)
        if (payload.public_visible !== true) return;
        if (audience && audience !== 'public' && audience !== 'guest') return;

        if (isResend && annId) {
            this._unhideBroadcastId(annId);
        }
        if (typeof window.syncGuestNotifications === 'function') {
            try { window.syncGuestNotifications(true); } catch (_) {}
        }
        if (payload.title || payload.message) {
            this._dispatchRealtimeToast(payload);
        }
    }

    async ensureGuestConnected() {
        if (this._isLoggedInSafe()) {
            return this.ensureConnectedWithLatestToken();
        }
        if (this.socket && this.socketMode === 'guest') {
            if (!this.socket.connected && !this.socket.active) {
                try { this.socket.connect(); } catch (_) {}
            }
            return;
        }
        if (this._guestInitPromise) return this._guestInitPromise;
        this._guestInitPromise = this._doInitGuest().finally(() => {
            this._guestInitPromise = null;
        });
        return this._guestInitPromise;
    }

    async _doInitGuest() {
        if (this._isLoggedInSafe()) return;
        if (this.socket && this.socketMode === 'guest' && (this.socket.connected || this.socket.active)) {
            return;
        }

        const loaded = await this._ensureSocketIoLoaded();
        if (!loaded || this._isLoggedInSafe()) return;

        if (this.socket) {
            this.disconnect();
        }

        this.socketMode = 'guest';
        this.currentToken = '';
        this.currentUserId = '';
        this._hadGuestConnectedOnce = false;

        this.socket = io(this.backendUrl, {
            path: '/socket.io/',
            transports: ['websocket', 'polling'],
            reconnection: true,
            reconnectionDelay: 3000,
            reconnectionDelayMax: 60000,
            timeout: 10000
        });

        this.socket.on('connect', () => {
            const isReconnect = this._hadGuestConnectedOnce;
            this._hadGuestConnectedOnce = true;
            if (isReconnect && !this._isLoggedInSafe() && typeof window.syncGuestNotifications === 'function') {
                try { window.syncGuestNotifications(true); } catch (_) {}
            }
        });

        this.socket.on('SYSTEM_NOTIFICATION', (data) => {
            this._handleSystemNotification(data);
        });
    }

    async ensureConnectedWithLatestToken() {
        if (!this._isLoggedInSafe()) return;
        const token = this._getAuthToken();
        const userId = this._getUserIdSafe();
        if (!token || !userId) return;

        if (!this.socket || this.socketMode !== 'auth') {
            return this.init();
        }

        const tokenChanged = token !== this.currentToken;
        const userChanged = userId !== this.currentUserId;

        if (tokenChanged || userChanged) {
            this.currentToken = token;
            this.currentUserId = userId;
            try {
                this.socket.auth = { token };
                if (this.socket.connected) {
                    // Re-authenticate room cleanly or reconnect with updated handshake JWT
                    this.socket.disconnect();
                }
                this.socket.connect();
            } catch (_) {
                this.disconnect();
                this.init();
            }
            return;
        }

        if (!this.socket.connected && !this.socket.active) {
            try {
                this.socket.auth = { token };
                this.socket.connect();
            } catch (_) {}
        }
    }

    async init() {
        if (this._initPromise) return this._initPromise;
        this._initPromise = this._doInit().finally(() => {
            this._initPromise = null;
        });
        return this._initPromise;
    }

    async _doInit() {
        if (!this._isLoggedInSafe()) return;

        const token = this._getAuthToken();
        const user = this._getCurrentUserSafe();
        const userId = this._getUserIdSafe(user);

        if (!token || !userId) {
            return;
        }

        if (this.socket && this.socketMode === 'auth' && this.socket.connected && this.currentToken === token && this.currentUserId === userId) {
            return;
        }

        // 1. Dynamically load Socket.IO Client (prefer same-origin server bundle, fallback to CDN)
        const loaded = await this._ensureSocketIoLoaded();
        if (!loaded || !this._isLoggedInSafe()) return;

        // If an existing socket exists (guest socket or another user/token), tear it down before reconnecting
        if (this.socket) {
            this.disconnect();
        }

        this.socketMode = 'auth';
        this.currentToken = token;
        this.currentUserId = userId;
        this._hadAuthConnectedOnce = false;

        // 2. Connect authenticated Socket.IO client (unbounded exponential backoff, no dead-end attempts cap)
        this.socket = io(this.backendUrl, {
            path: '/socket.io/',
            transports: ['websocket', 'polling'],
            auth: { token },
            reconnection: true,
            reconnectionDelay: 2000,
            reconnectionDelayMax: 30000,
            timeout: 10000
        });

        this.socket.on('connect', () => {
            const isReconnect = this._hadAuthConnectedOnce;
            this._hadAuthConnectedOnce = true;
            const liveToken = this._getAuthToken() || this.currentToken;
            if (liveToken && this.socket) {
                this.socket.emit('join_user_room', { token: liveToken });
            }
            if (isReconnect && typeof window.syncNotifications === 'function') {
                try { window.syncNotifications(true); } catch (_) {}
            }
        });

        this.socket.on('connect_error', async (err) => {
            const msg = String(err && err.message ? err.message : '');
            if ((msg.includes('AUTH_TOKEN_INVALID') || msg.includes('UNAUTHORIZED')) &&
                typeof authService !== 'undefined' &&
                typeof authService.refreshToken === 'function') {
                const now = Date.now();
                if (now - this._lastAuthRefreshAttempt > 15000) {
                    this._lastAuthRefreshAttempt = now;
                    try {
                        const refreshed = await authService.refreshToken();
                        if (refreshed) {
                            const nextToken = this._getAuthToken();
                            if (nextToken && this.socket) {
                                this.currentToken = nextToken;
                                this.socket.auth = { token: nextToken };
                                this.socket.connect();
                            }
                        }
                    } catch (_) {}
                }
            }
        });

        // 3. Listen to authenticated private room USER_UPDATE events
        this.socket.on('USER_UPDATE', (data) => {
            this._enqueueUserUpdate(data || {});
        });

        // 4. Listen to private NEW_NOTIFICATION events (force bypass 15s cooldown)
        this.socket.on('NEW_NOTIFICATION', (data) => {
            const payload = (data && typeof data === 'object') ? data : {};
            const isResend = String(payload.action || '').toLowerCase() === 'resend' || Boolean(payload.resent_at);
            const notifId = String(payload.id || payload._id || '').trim();
            if (isResend && notifId) {
                this._unhideBroadcastId(notifId);
            }
            if (typeof window.syncNotifications === 'function') {
                try { window.syncNotifications(true); } catch (_) {}
            }
            if (payload.title || payload.message) {
                this._dispatchRealtimeToast(payload);
            }
        });

        // 5. Listen to system-wide broadcasts (strict Guest vs Member isolation)
        this.socket.on('SYSTEM_NOTIFICATION', (data) => {
            this._handleSystemNotification(data);
        });
    }

    async _enqueueUserUpdate(data) {
        if (this._handlingUpdate) {
            this._pendingUpdateData = { ...(this._pendingUpdateData || {}), ...(data || {}) };
            return;
        }
        this._handlingUpdate = true;
        try {
            await this._handleUserUpdate(data || {});
            while (this._pendingUpdateData) {
                const next = this._pendingUpdateData;
                this._pendingUpdateData = null;
                await this._handleUserUpdate(next);
            }
        } finally {
            this._handlingUpdate = false;
        }
    }

    async _handleUserUpdate(data) {
        try {
            // 1. Force-sync authoritative profile from backend (/api/auth/me)
            if (typeof authService !== 'undefined' && authService && typeof authService.syncProfile === 'function') {
                try {
                    await authService.syncProfile(true);
                } catch (_) {}
            }

            const newUser = this._getCurrentUserSafe();

            // 2. Apply chat role / ban updates safely
            if (data.chatRole !== undefined) {
                if (newUser) {
                    newUser.chatRole = data.chatRole;
                    try { localStorage.setItem('cinestream_user', JSON.stringify(newUser)); } catch (_) {}
                }
                if (window.apChat && typeof window.apChat._restoreUser === 'function') {
                    try {
                        window.apChat._restoreUser();
                        if (typeof window.apChat._syncUserUI === 'function') window.apChat._syncUserUI();
                    } catch (_) {}
                }
            }

            if (data.isChatBanned !== undefined) {
                if (newUser) {
                    newUser.isChatBanned = data.isChatBanned;
                    try { localStorage.setItem('cinestream_user', JSON.stringify(newUser)); } catch (_) {}
                }
                if (window.apChat) {
                    window.apChat.isBanned = data.isChatBanned;
                    const input = document.getElementById('chatMessageInput');
                    const sendBtn = document.getElementById('chatSendBtn');
                    if (input) {
                        input.placeholder = data.isChatBanned ? 'Tài khoản đã bị cấm chat.' : 'Viết tin nhắn...';
                        input.disabled = !!data.isChatBanned;
                    }
                    if (sendBtn) sendBtn.disabled = !!data.isChatBanned;
                }
            }

            // 3. Dispatch cross-component profile update events
            const eventDetail = newUser || data || {};
            try { window.dispatchEvent(new CustomEvent('userProfileUpdated', { detail: eventDetail })); } catch (_) {}
            try { window.dispatchEvent(new CustomEvent('ap:user-updated', { detail: eventDetail })); } catch (_) {}

            // 4. Refresh global header/sidebar/avatar/frame/banner/color UI
            if (typeof window.updateUserUI === 'function') {
                try { window.updateUserUI(); } catch (_) {}
            }
            if (typeof window.updateMobileMenuUser === 'function') {
                try { window.updateMobileMenuUser(); } catch (_) {}
            }

            // 5. Update coins / XP / level / streak / subscription DOM counters
            this.updateGlobalSelectors(data, newUser);

            // 6. Trigger page-specific refresh hooks if mounted
            if (typeof updateJourneyUI === 'function') {
                try { updateJourneyUI(); } catch (_) {}
            }
            if (typeof refreshAllUI === 'function') {
                try { refreshAllUI(); } catch (_) {}
            }
            if (typeof updateBalanceDisplay === 'function') {
                try { updateBalanceDisplay(); } catch (_) {}
            }

            // 7. Sync persistent notifications if needed (force bypass 15s cooldown)
            if (typeof window.syncNotifications === 'function' && data.type !== 'profile_updated') {
                try { window.syncNotifications(true); } catch (_) {}
            }

            // 8. Display user-facing toast only for explicit server messages or coin adjustments
            if (data.coinDiff !== undefined && data.coinDiff !== 0 && typeof showCoinChange === 'function') {
                try { showCoinChange(data.coinDiff, data.message || 'Số dư Xu của bạn vừa được cập nhật'); } catch (_) {}
            } else if (data.message && typeof showMessage === 'function') {
                try { showMessage(data.message, 'success'); } catch (_) {}
            }
        } catch (err) {
            console.warn('[Realtime] USER_UPDATE handler warning:', err);
        }
    }

    updateGlobalSelectors(data, userObj) {
        const d = data || {};
        const u = userObj || this._getCurrentUserSafe() || {};

        // --- 1. COINS (Xu) ---
        const rawCoins = d.coins !== undefined ? d.coins : (d.xu !== undefined ? d.xu : (u.coins !== undefined ? u.coins : u.xu));
        if (rawCoins !== undefined && rawCoins !== null && !Number.isNaN(Number(rawCoins))) {
            const coinValue = Number(rawCoins);
            const coinIds = [
                'sidebarXuBalance',
                'shopBalance',
                'xuModalBalance',
                'userCoinsText',
                'heroXuBalance',
                'navXuText',
                'heroCoinPill'
            ];

            coinIds.forEach((id) => {
                const el = document.getElementById(id);
                if (el) {
                    el.style.transition = 'all 0.5s cubic-bezier(0.175, 0.885, 0.32, 1.275)';
                    el.style.transform = 'scale(1.25)';
                    el.style.color = '#4ade80';
                    el.textContent = coinValue.toLocaleString('vi-VN');
                    setTimeout(() => {
                        el.style.transform = 'scale(1)';
                        el.style.color = '';
                    }, 1500);
                }
            });

            if (typeof window.GamificationCore !== 'undefined' && typeof window.GamificationCore.updateHeaderChips === 'function') {
                try { window.GamificationCore.updateHeaderChips(); } catch (_) {}
            }
        }

        // --- 2. XP & LEVEL ---
        if (d.xp !== undefined || d.level !== undefined || u.xp !== undefined || u.level !== undefined) {
            const currentXP = d.xp !== undefined ? Number(d.xp) : (Number(u.xp) || 0);
            const level = d.level !== undefined ? Number(d.level) : (Number(u.level) || (Math.floor(currentXP / 150) + 1));
            const currentXPInLevel = currentXP % 150;
            const nextLevel = level + 1;

            const xpIds = ['currentXP', 'statXP', 'heroXPText'];
            const lvlIds = ['statLevel', 'currentLevelLabel', 'heroLevelPill', 'epLevelPill', 'navLevelText', 'nextLevel', 'sidebarLevelTxt'];
            const neededXPIds = ['neededXP', 'xpToNextLv'];

            xpIds.forEach((id) => {
                const el = document.getElementById(id);
                if (el) {
                    el.textContent = currentXP;
                    el.style.transform = 'scale(1.15)';
                    setTimeout(() => { el.style.transform = 'scale(1)'; }, 500);
                }
            });

            lvlIds.forEach((id) => {
                const el = document.getElementById(id);
                if (el) {
                    if (id === 'heroLevelPill' || id === 'epLevelPill') el.textContent = `Cấp ${level}`;
                    else if (id === 'nextLevel') el.textContent = nextLevel;
                    else if (id === 'sidebarLevelTxt') el.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9v3a6 6 0 0012 0V9M6 9H4a2 2 0 01-2-2V5a2 2 0 012-2h2m12 6h2a2 2 0 002-2V5a2 2 0 00-2-2h-2M12 18v3m-4 0h8"/></svg> VIP Level ${level}`;
                    else el.textContent = level;
                }
            });

            neededXPIds.forEach((id) => {
                const el = document.getElementById(id);
                if (el) {
                    if (id === 'neededXP') el.textContent = `${currentXPInLevel}/150`;
                    else el.textContent = 150 - currentXPInLevel;
                }
            });

            const xpBar = document.getElementById('xpProgressBar');
            if (xpBar) {
                const pct = (currentXPInLevel / 150) * 100;
                xpBar.style.width = `${pct}%`;
            }
        }

        // --- 2.5 STREAK ---
        const streakRaw = d.streak_current !== undefined ? d.streak_current : u.streak_current;
        if (streakRaw !== undefined && !Number.isNaN(Number(streakRaw))) {
            const streakVal = Number(streakRaw);
            const streakEls = document.querySelectorAll('#sidebarStreakTxt, .streak-badge-val, .user-streak-val');
            streakEls.forEach((el) => {
                if (el.id === 'sidebarStreakTxt') el.textContent = `${streakVal}/7 Ngày`;
                else el.textContent = `${streakVal} Ngày`;
            });
        }

        // --- 3. SUBSCRIPTION ---
        const sub = d.subscription || u.subscription;
        if (sub) {
            let plan = 'FREE';
            if (sub && sub.plan) {
                const endDate = sub.endDate || sub.expiresAt;
                let isExpired = false;
                if (endDate) {
                    const expiry = new Date(endDate);
                    expiry.setDate(expiry.getDate() + 1);
                    if (new Date() > expiry) isExpired = true;
                }
                if (!isExpired && sub.status !== 'blocked' && sub.status !== 'inactive' && sub.status !== 'cancelled') {
                    plan = sub.plan;
                }
            }
            const subIds = ['heroPlanBadge', 'sidebarPlanLabel', 'epPlanBadge'];
            subIds.forEach((id) => {
                const el = document.getElementById(id);
                if (el) {
                    el.textContent = plan === 'FREE' ? 'Khán Giả' : plan;
                    el.style.animation = 'pulse-gold 1.5s infinite';
                }
            });

            if (typeof loadSubscriptionInfo === 'function') {
                try { loadSubscriptionInfo(); } catch (_) {}
            }
        }
    }

    loadScript(src) {
        return new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = src;
            s.async = true;
            s.onload = resolve;
            s.onerror = reject;
            document.head.appendChild(s);
        });
    }
}

// Global singleton initialization (works for both defer and dynamic script injection)
(function initRealtimeSyncSingleton() {
    const start = () => {
        if (!window.rtSync) {
            window.rtSync = new RealtimeSync();
        }
    };
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start, { once: true });
    } else {
        start();
    }
})();
