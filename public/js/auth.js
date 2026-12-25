// Authentication Service with Backend Integration
const STORAGE_KEYS = {
    USER: 'cinestream_user',
    TOKEN: 'cinestream_token',
    TOKEN_EXPIRY: 'cinestream_token_expiry',
    REMEMBER_ME: 'cinestream_remember_me',
    THEME: 'cinestream_theme',
    FAVORITES: 'cinestream_favorites',
    WATCH_HISTORY: 'cinestream_watch_history',
    WATCH_PROGRESS: 'cinestream_watch_progress',
    SUBSCRIPTION: 'cinestream_subscription',
    PLAYLISTS: 'cinestream_playlists'
};


// Lightweight privacy-safe client device signals (no canvas/WebGL fingerprinting)
function getClientDeviceSignals() {
    const DEVICE_ID_KEY = 'ap_device_id';
    let deviceId = '';
    try {
        deviceId = localStorage.getItem(DEVICE_ID_KEY) || '';
    } catch (e) { }

    if (!deviceId) {
        try {
            if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
                deviceId = crypto.randomUUID();
            } else if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
                const bytes = new Uint8Array(16);
                crypto.getRandomValues(bytes);
                bytes[6] = (bytes[6] & 0x0f) | 0x40;
                bytes[8] = (bytes[8] & 0x3f) | 0x80;
                const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
                deviceId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
            }
        } catch (e) { }
        if (!deviceId) {
            deviceId = 'dev_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 12);
        }
        try {
            localStorage.setItem(DEVICE_ID_KEY, deviceId);
        } catch (e) { }
    }

    let tz = '';
    try {
        tz = (typeof Intl !== 'undefined' && Intl.DateTimeFormat)
            ? (Intl.DateTimeFormat().resolvedOptions().timeZone || '')
            : '';
    } catch (e) { }
    if (!tz) {
        try { tz = 'off_' + new Date().getTimezoneOffset(); } catch (e) { }
    }

    const scr = (typeof screen !== 'undefined' && screen) ? screen : {};
    const nav = (typeof navigator !== 'undefined' && navigator) ? navigator : {};
    const platform = (nav.userAgentData && nav.userAgentData.platform) || nav.platform || '';
    const rawTraits = [
        `${scr.width || 0}x${scr.height || 0}x${scr.colorDepth || 0}`,
        tz,
        nav.language || '',
        platform,
        nav.hardwareConcurrency || '',
        nav.maxTouchPoints || 0
    ].join('|');

    // Dual 32-bit FNV-1a + djb2 non-cryptographic hash -> 16-char hex fingerprint
    let h1 = 0x811c9dc5;
    let h2 = 5381;
    for (let i = 0; i < rawTraits.length; i++) {
        const ch = rawTraits.charCodeAt(i);
        h1 ^= ch;
        h1 = Math.imul(h1, 0x01000193);
        h2 = ((h2 << 5) + h2) ^ ch;
    }
    const deviceFp = 'fp_' + (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');

    return { device_id: deviceId, device_fp: deviceFp };
}
if (typeof window !== 'undefined') {
    window.getClientDeviceSignals = getClientDeviceSignals;
}


class AuthService {
    constructor() {
        this.instanceId = 'tab_' + Math.random().toString(36).slice(2) + '_' + Date.now();
        this.backendURL = (typeof API_CONFIG !== 'undefined' && API_CONFIG.BACKEND_URL) ? API_CONFIG.BACKEND_URL : ((typeof window !== 'undefined' && window.location && window.location.origin ? window.location.origin : '') + '/api');
        // Always use backend for authentication
        this.useBackend = typeof API_CONFIG !== 'undefined' ? API_CONFIG.USE_BACKEND_FOR_AUTH : true;

        // 🚀 FIX SAFARI SESSION LOSS: Restore data from secure persistent cookies if localStorage got cleared
        this.restoreFromCookies();

        this.currentUser = this.loadUser();
        this.refreshInterval = null;
        this.isSyncing = false;
        this._pendingForceSync = false;
        this._tokenExpired = false;
        this._refreshPromise = null;
        this._updateQueue = Promise.resolve();
        this._lastHiddenAt = 0;
        this._whenReadyResolve = null;
        this.whenReady = new Promise((resolve) => {
            this._whenReadyResolve = resolve;
        });

        // Startup auth bootstrap: refresh expired/missing access token via refresh_token BEFORE initial sync
        this._initStartupAuth();

        // Start proactive auto token refresh ONLY if user has a session
        if (this.isLoggedIn()) {
            this.startTokenRefresh();
        }

        // 📡 Real-time Multi-Tab / Multi-Window Sync Bus with sender ID deduplication
        try {
            if (typeof BroadcastChannel !== 'undefined') {
                this.syncChannel = new BroadcastChannel('aphim_cloud_sync_bus');
                this.syncChannel.onmessage = (event) => {
                    const msg = event && event.data;
                    if (!msg) return;
                    // Ignore broadcasts from this same tab to prevent runaway ping-pong loops
                    if (msg.senderId && msg.senderId === this.instanceId) return;
                    if (msg.type === 'token_refreshed') {
                        this._tokenExpired = false;
                        try {
                            window.dispatchEvent(new CustomEvent('auth:tokenRefreshed', {
                                detail: { token: this.getToken(), fromBroadcast: true }
                            }));
                        } catch (e) { }
                        return;
                    }
                    if (msg.type === 'cloud_data_synced' || msg.type === 'profile_updated') {
                        this.syncProfile(true);
                    }
                };
            }
        } catch (e) { }

        // Listen for storage changes across tabs
        window.addEventListener('storage', (e) => {
            if (e.key === STORAGE_KEYS.TOKEN && e.newValue) {
                this._tokenExpired = false;
            }
            if (e.key === STORAGE_KEYS.WATCH_HISTORY || e.key === STORAGE_KEYS.FAVORITES || e.key === STORAGE_KEYS.WATCH_PROGRESS || e.key === STORAGE_KEYS.USER) {
                this.currentUser = this.loadUser();
                window.dispatchEvent(new CustomEvent('ap:user-updated', { detail: this.currentUser }));
                if (typeof window.updateUserUI === 'function') try { window.updateUserUI(); } catch (err) { }
            }
        });

        // Throttled sync when user returns/focuses the window
        window.addEventListener('focus', () => {
            if (!this.isLoggedIn()) return;
            const lastSync = Number(sessionStorage.getItem('ap_last_profile_sync_ts') || 0);
            if ((Date.now() - lastSync) >= 20000) {
                this.syncProfile(true);
            } else {
                this.syncProfile(false);
            }
        });

        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                this._lastHiddenAt = Date.now();
                return;
            }
            if (!this.isLoggedIn()) return;
            const awayMs = this._lastHiddenAt ? (Date.now() - this._lastHiddenAt) : 0;
            const lastSync = Number(sessionStorage.getItem('ap_last_profile_sync_ts') || 0);
            const shouldForce = awayMs >= 20000 || (Date.now() - lastSync) >= 20000;
            if (shouldForce) {
                if (this.isTokenExpiringSoon() && this.getRefreshToken() && !this._isDemoSession(this.getToken(), this.currentUser)) {
                    this.refreshToken().then((refreshed) => {
                        if (refreshed === true || !this._tokenExpired) {
                            this.syncProfile(true);
                        }
                    });
                } else {
                    this.syncProfile(true);
                }
            } else {
                this.syncProfile(false);
            }
        });

        window.addEventListener('pageshow', (e) => {
            if (!this.isLoggedIn()) return;
            const lastSync = Number(sessionStorage.getItem('ap_last_profile_sync_ts') || 0);
            if (e.persisted || (Date.now() - lastSync) >= 20000) {
                this.syncProfile(true);
            }
        });

        // 🔄 Low-overhead background sync heartbeat (every 90s instead of aggressive 4s)
        setInterval(() => {
            if (this.isLoggedIn() && !document.hidden) {
                this.syncProfile(false);
            }
        }, 90000);
    }

    async _initStartupAuth() {
        try {
            const u = this.loadUser();
            const t = this.getToken();
            const rt = this.getRefreshToken();
            if (u && !this._isDemoSession(t, u)) {
                const expiry = this.getTokenExpiry();
                const needsRefresh = Boolean(rt && (!t || (expiry !== null && (expiry - Date.now()) < 5 * 60 * 1000)));
                if (needsRefresh) {
                    const refreshed = await this.refreshToken(t || '');
                    if (refreshed) {
                        this.startTokenRefresh();
                        this.syncProfile(true);
                        return;
                    }
                }
                if (this.isLoggedIn()) {
                    setTimeout(() => this.syncProfile(false), 200);
                }
            }
        } catch (e) {
            console.warn('[AuthService] Startup auth bootstrap warning:', e);
        } finally {
            if (this._whenReadyResolve) {
                this._whenReadyResolve(true);
                this._whenReadyResolve = null;
            }
        }
    }

    _isDemoSession(token, user) {
        const t = token || '';
        const u = user || this.currentUser;
        return Boolean(
            (t && (t.startsWith('demo_') || t.startsWith('mock-') || t.startsWith('token_')))
            || (u && u.email === 'testuser@aphim.vn')
        );
    }

    _decodeJwtExpMs(token) {
        try {
            if (!token || typeof token !== 'string') return null;
            const parts = token.split('.');
            if (parts.length !== 3) return null;
            const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
            const pad = b64.length % 4 ? '='.repeat(4 - (b64.length % 4)) : '';
            const payload = JSON.parse(atob(b64 + pad));
            if (payload && typeof payload.exp === 'number' && Number.isFinite(payload.exp) && payload.exp > 0) {
                return payload.exp * 1000;
            }
        } catch (e) { }
        return null;
    }

    getToken() {
        try {
            return localStorage.getItem(STORAGE_KEYS.TOKEN) || '';
        } catch (e) {
            return '';
        }
    }

    getRefreshToken() {
        try {
            return localStorage.getItem('cinestream_refresh_token') || '';
        } catch (e) {
            return '';
        }
    }

    _markTokenExpired(reason = 'unauthorized') {
        this._tokenExpired = true;
        try {
            window.dispatchEvent(new CustomEvent('auth:sessionExpired', {
                detail: { reason, timestamp: Date.now() }
            }));
        } catch (e) { }
    }

    _hasVisualOrIdentityFields(updates) {
        if (!updates || typeof updates !== 'object') return false;
        const visualKeys = [
            'name', 'displayName', 'fullName', 'phone', 'phoneNumber',
            'bio', 'birthday', 'gender', 'nameIcon', 'name_icon',
            'isPublic', 'is_public',
            'avatar', 'avatar_url', 'avatarUrl',
            'profileCover', 'profile_cover',
            'equippedFrame', 'equipped_frame',
            'equippedFrameUrl', 'equipped_frame_url',
            'equippedFrameClass', 'equipped_frame_class',
            'equippedBanner', 'equipped_banner',
            'equippedColor', 'equipped_color',
            'equippedBadge', 'equipped_badge', 'badge',
            'bannerAura', 'banner_aura',
            'profileAura', 'profile_aura'
        ];
        return visualKeys.some((k) => updates[k] !== undefined);
    }

    _postSyncBroadcast(payload) {
        try {
            const msg = Object.assign({ timestamp: Date.now() }, payload || {}, { senderId: this.instanceId });
            if (this.syncChannel) {
                this.syncChannel.postMessage(msg);
            } else if (typeof BroadcastChannel !== 'undefined') {
                const bc = new BroadcastChannel('aphim_cloud_sync_bus');
                bc.postMessage(msg);
                bc.close();
            }
        } catch (e) { }
    }

    _getValidPendingIconTs() {
        try {
            const raw = localStorage.getItem('ap_name_icon_pending');
            if (!raw) return 0;
            let ts = Number(raw);
            if (!Number.isFinite(ts) || ts < 1e12) {
                ts = Number(localStorage.getItem('ap_last_profile_save_ts') || 0);
            }
            const TTL_5M = 5 * 60 * 1000;
            if (!ts || (Date.now() - ts) > TTL_5M) {
                localStorage.removeItem('ap_name_icon_pending');
                return 0;
            }
            return ts;
        } catch (e) {
            return 0;
        }
    }

    // 🍪 SECURE COOKIE DOUBLE-LOCK MECHANISM
    // This fixes Safari losing session upon browser closing
    setCookie(name, value, days) {
        let expires = "";
        if (days) {
            const date = new Date();
            date.setTime(date.getTime() + (days * 24 * 60 * 60 * 1000));
            expires = "; expires=" + date.toUTCString();
        }
        // Use domain-wide path, secure and lax attributes
        document.cookie = name + "=" + (value || "") + expires + "; path=/; SameSite=Lax" + (window.location.protocol === 'https:' ? '; Secure' : '');
    }

    getCookie(name) {
        const nameEQ = name + "=";
        const ca = document.cookie.split(';');
        for (let i = 0; i < ca.length; i++) {
            let c = ca[i];
            while (c.charAt(0) === ' ') c = c.substring(1, c.length);
            if (c.indexOf(nameEQ) === 0) return c.substring(nameEQ.length, c.length);
        }
        return null;
    }

    eraseCookie(name) {
        document.cookie = name + '=; Path=/; Expires=Thu, 01 Jan 1970 00:00:01 GMT;';
    }

    restoreFromCookies() {
        try {
            const cookieToken = this.getCookie(STORAGE_KEYS.TOKEN);
            const localToken = localStorage.getItem(STORAGE_KEYS.TOKEN);

            if (cookieToken && !localToken) {
                console.log('🔄 [Safari Protection] Restoring authentication token from persistent Cookie...');
                localStorage.setItem(STORAGE_KEYS.TOKEN, cookieToken);
            }

            // Cleanup legacy bloated user cookie that causes HTTP 431 Request Header Fields Too Large
            if (this.getCookie(STORAGE_KEYS.USER)) {
                this.eraseCookie(STORAGE_KEYS.USER);
            }
        } catch (e) {
            console.warn('[AuthService] Restore from cookies failed', e);
        }
    }

    // Load user from localStorage
    loadUser() {
        try {
            const userStr = localStorage.getItem(STORAGE_KEYS.USER) || localStorage.getItem('A Phim_user') || localStorage.getItem('user');
            return userStr ? JSON.parse(userStr) : null;
        } catch (e) {
            return null;
        }
    }

    // Fetch latest user data from backend
    async syncProfile(force = false) {
        if (!this.useBackend || !this.isLoggedIn()) return;
        if (this.isSyncing) {
            if (force) this._pendingForceSync = true;
            return;
        }

        let token = this.getToken();
        if (this._isDemoSession(token, this.currentUser)) return;

        // If access token is missing but refresh token exists, recover session first
        if (!token && this.getRefreshToken()) {
            const recovered = await this.refreshToken('');
            if (!recovered) return;
            token = this.getToken();
        }
        if (!token || this._isDemoSession(token, this.currentUser)) return;

        // Throttling: force=true bypasses cooldown; auto-sync waits 45s (or 3s only if a valid non-expired pending write exists)
        const now = Date.now();
        const pendingIconTs = this._getValidPendingIconTs();
        const lastSync = Number(sessionStorage.getItem('ap_last_profile_sync_ts') || 0);
        if (!force) {
            const minCooldown = pendingIconTs > 0 ? 3000 : 45000;
            if (now - lastSync < minCooldown) {
                return;
            }
        }

        this.isSyncing = true;
        try {
            let activeToken = token;
            const meUrl = force
                ? `${this.backendURL}/auth/me?fresh=1&_t=${Date.now()}`
                : `${this.backendURL}/auth/me`;
            let response = await fetch(meUrl, {
                headers: { 'Authorization': `Bearer ${activeToken}` },
                cache: 'no-store'
            });

            if (response.status === 401) {
                const refreshed = await this.refreshToken(activeToken);
                if (refreshed) {
                    activeToken = this.getToken();
                    if (activeToken) {
                        response = await fetch(meUrl, {
                            headers: { 'Authorization': `Bearer ${activeToken}` },
                            cache: 'no-store'
                        });
                    }
                }
            }

            if (!response.ok) {
                if (response.status === 401) {
                    this._markTokenExpired('sync_401');
                    console.warn('[AuthService] Backend token sync 401 after refresh attempt.');
                    return;
                }
                if (response.status === 431) {
                    this.eraseCookie(STORAGE_KEYS.TOKEN);
                }
                return;
            }

            const data = await response.json();
            if (data.success && data.data) {
                this._tokenExpired = false;
                // Record cooldown timestamp ONLY AFTER sync succeeds (never burn 45s cooldown on a failed call!)
                try { sessionStorage.setItem('ap_last_profile_sync_ts', String(Date.now())); } catch (e) { }

                const serverUser = data.data;
                const localUser = this.loadUser() || {};

                // Normalize camelCase & snake_case aesthetics from server so downstream UI never falls back to stale localStorage
                const srvAvatar = serverUser.avatar || serverUser.avatar_url || '';
                const srvFrame = serverUser.equippedFrame !== undefined ? serverUser.equippedFrame : serverUser.equipped_frame;
                const srvFrameUrl = serverUser.equippedFrameUrl !== undefined ? serverUser.equippedFrameUrl : serverUser.equipped_frame_url;
                const srvFrameClass = serverUser.equippedFrameClass !== undefined ? serverUser.equippedFrameClass : serverUser.equipped_frame_class;
                const srvBanner = serverUser.equippedBanner !== undefined ? serverUser.equippedBanner : serverUser.equipped_banner;
                const srvColor = serverUser.equippedColor !== undefined ? serverUser.equippedColor : serverUser.equipped_color;
                const srvBadge = serverUser.equippedBadge !== undefined
                    ? serverUser.equippedBadge
                    : (serverUser.equipped_badge !== undefined ? serverUser.equipped_badge : serverUser.badge);
                const srvCover = serverUser.profileCover !== undefined ? serverUser.profileCover : serverUser.profile_cover;
                const srvBannerAura = serverUser.bannerAura !== undefined ? serverUser.bannerAura : serverUser.banner_aura;
                const srvProfileAura = serverUser.profileAura !== undefined ? serverUser.profileAura : serverUser.profile_aura;
                const srvNameIcon = serverUser.nameIcon !== undefined ? serverUser.nameIcon : serverUser.name_icon;

                if (srvAvatar) {
                    serverUser.avatar = srvAvatar;
                    serverUser.avatar_url = srvAvatar;
                }
                if (srvFrame !== undefined) {
                    serverUser.equippedFrame = srvFrame;
                    serverUser.equipped_frame = srvFrame;
                }
                if (srvFrameUrl !== undefined) {
                    serverUser.equippedFrameUrl = srvFrameUrl;
                    serverUser.equipped_frame_url = srvFrameUrl;
                }
                if (srvFrameClass !== undefined) {
                    serverUser.equippedFrameClass = srvFrameClass;
                    serverUser.equipped_frame_class = srvFrameClass;
                }
                if (srvBanner !== undefined) {
                    serverUser.equippedBanner = srvBanner;
                    serverUser.equipped_banner = srvBanner;
                }
                if (srvColor !== undefined) {
                    serverUser.equippedColor = srvColor;
                    serverUser.equipped_color = srvColor;
                }
                if (srvBadge !== undefined) {
                    serverUser.equippedBadge = srvBadge;
                    serverUser.equipped_badge = srvBadge;
                    serverUser.badge = srvBadge;
                }
                if (srvCover !== undefined) {
                    serverUser.profileCover = srvCover;
                    serverUser.profile_cover = srvCover;
                }
                if (srvBannerAura !== undefined) {
                    serverUser.bannerAura = srvBannerAura;
                    serverUser.banner_aura = srvBannerAura;
                }
                if (srvProfileAura !== undefined) {
                    serverUser.profileAura = srvProfileAura;
                    serverUser.profile_aura = srvProfileAura;
                }
                if (srvNameIcon !== undefined) {
                    serverUser.nameIcon = srvNameIcon;
                    serverUser.name_icon = srvNameIcon;
                }

                const rawSrvUpdated = serverUser.updatedAt || serverUser.updated_at || serverUser.profileUpdatedAt || 0;
                const serverUpdatedAtMs = rawSrvUpdated
                    ? (typeof rawSrvUpdated === 'number' ? rawSrvUpdated : Date.parse(rawSrvUpdated)) || 0
                    : 0;

                let needPush = false;
                const pushPayload = {};

                // Only replay explicit local pending writes that failed to reach server within last 5 minutes AND are newer than server updatedAt
                const PENDING_TTL_MS = 5 * 60 * 1000;
                const rawPendingWriteTs = Number(localStorage.getItem('ap_pending_profile_write_ts') || 0);
                if (rawPendingWriteTs > 0) {
                    const isWithinTtl = (Date.now() - rawPendingWriteTs) <= PENDING_TTL_MS;
                    const isNewerThanServer = !serverUpdatedAtMs || rawPendingWriteTs > serverUpdatedAtMs;
                    if (isWithinTtl && isNewerThanServer) {
                        try {
                            const pendingPayloadRaw = localStorage.getItem('ap_pending_profile_payload');
                            const pendingPayload = pendingPayloadRaw ? JSON.parse(pendingPayloadRaw) : null;
                            if (pendingPayload && typeof pendingPayload === 'object' && Object.keys(pendingPayload).length > 0) {
                                Object.assign(pushPayload, pendingPayload);
                                Object.assign(serverUser, pendingPayload);
                                needPush = true;
                            }
                        } catch (e) { }
                    } else {
                        try {
                            localStorage.removeItem('ap_pending_profile_write_ts');
                            localStorage.removeItem('ap_pending_profile_payload');
                        } catch (e) { }
                    }
                }

                // Handle ap_name_icon_pending strictly within 5-minute TTL and only if newer than server updatedAt
                const validIconPendingTs = this._getValidPendingIconTs();
                if (validIconPendingTs > 0) {
                    const rawLocalIcon = localStorage.getItem('ap_user_name_icon');
                    const effectiveLocalIcon = rawLocalIcon !== null
                        ? rawLocalIcon
                        : (localUser.nameIcon !== undefined ? localUser.nameIcon : localUser.name_icon);
                    const isNewerThanServer = !serverUpdatedAtMs || validIconPendingTs > serverUpdatedAtMs;
                    if (isNewerThanServer && effectiveLocalIcon !== undefined && String(srvNameIcon || '') !== String(effectiveLocalIcon || '')) {
                        serverUser.nameIcon = effectiveLocalIcon;
                        serverUser.name_icon = effectiveLocalIcon;
                        pushPayload.nameIcon = effectiveLocalIcon;
                        pushPayload.name_icon = effectiveLocalIcon;
                        needPush = true;
                    } else {
                        try { localStorage.removeItem('ap_name_icon_pending'); } catch (e) { }
                    }
                }

                // Protect fresh local Xu/XP earned within the last 15s (only if newer than server updatedAt)
                const lastXuChangeTs = Number(localStorage.getItem('ap_last_xu_change_ts') || 0);
                if (lastXuChangeTs > 0 && (Date.now() - lastXuChangeTs) < 15000 && (!serverUpdatedAtMs || lastXuChangeTs > serverUpdatedAtMs)) {
                    const localXuRaw = localStorage.getItem('cinestream_xu');
                    const localXpRaw = localStorage.getItem('cinestream_xp');
                    if (localXuRaw !== null && !isNaN(Number(localXuRaw))) {
                        const localXuVal = Number(localXuRaw);
                        if (serverUser.xu !== localXuVal) {
                            serverUser.xu = localXuVal;
                            serverUser.coins = localXuVal;
                            pushPayload.xu = localXuVal;
                            needPush = true;
                        }
                    }
                    if (localXpRaw !== null && !isNaN(Number(localXpRaw))) {
                        const localXpVal = Number(localXpRaw);
                        if (localXpVal > Number(serverUser.xp || 0)) {
                            serverUser.xp = localXpVal;
                            pushPayload.xp = localXpVal;
                            needPush = true;
                        }
                    }
                }

                // Helper Merge Functions
                const mergeHistory = (loc, srv) => {
                    const map = new Map();
                    (srv || []).forEach(it => { if (it && it.slug) map.set(it.slug, it); });
                    (loc || []).forEach(it => {
                        if (it && it.slug) {
                            const ex = map.get(it.slug);
                            if (!ex || new Date(it.watchedAt || 0) > new Date(ex.watchedAt || 0)) {
                                map.set(it.slug, it);
                            }
                        }
                    });
                    return Array.from(map.values()).sort((a, b) => new Date(b.watchedAt || 0) - new Date(a.watchedAt || 0)).slice(0, 60);
                };

                const mergeFavs = (loc, srv) => {
                    const map = new Map();
                    (srv || []).forEach(it => { const k = it?.slug || it?.id; if (k) map.set(k, it); });
                    (loc || []).forEach(it => { const k = it?.slug || it?.id; if (k) map.set(k, it); });
                    return Array.from(map.values()).slice(0, 100);
                };

                // Merged Watch History (kept locally; MongoDB /api/history is SSOT — avoid pushing watchHistory back into /auth/profile user_metadata)
                const localHistStr = localStorage.getItem('cinestream_watch_history');
                const localHist = localHistStr ? JSON.parse(localHistStr) : [];
                const mergedHist = mergeHistory(localHist, serverUser.watchHistory);
                serverUser.watchHistory = mergedHist;

                // Merged Favorites
                const localFavsStr = localStorage.getItem('cinestream_favorites');
                const localFavs = localFavsStr ? JSON.parse(localFavsStr) : [];
                const srvFavSlugs = new Set((serverUser.favorites || []).map(f => f && (f.slug || f.id)));
                const newLocalFavs = localFavs.filter(f => f && (f.slug || f.id) && !srvFavSlugs.has(f.slug || f.id));
                const mergedFavs = mergeFavs(localFavs, serverUser.favorites);
                if (newLocalFavs.length > 0) {
                    pushPayload.favorites = mergedFavs;
                    needPush = true;
                }
                serverUser.favorites = mergedFavs;

                // Merged Inventory & Owned Items
                const localItemsStr = localStorage.getItem('ap_user_items');
                const localItems = localItemsStr ? JSON.parse(localItemsStr) : [];
                const serverItems = serverUser.ownedItems || (serverUser.inventory ? [...(serverUser.inventory.frames || []), ...(serverUser.inventory.banners || [])] : []);
                const missingOnServer = localItems.filter(it => !serverItems.includes(it));
                const mergedItems = Array.from(new Set([...serverItems, ...localItems]));
                if (missingOnServer.length > 0) {
                    pushPayload.ownedItems = mergedItems;
                    needPush = true;
                }
                serverUser.ownedItems = mergedItems;

                // Daily Streak & Missions sync (STRICT DATE CHECK)
                const localStreakStr = localStorage.getItem('ap_daily_streak_v2') || localStorage.getItem('ap_daily_streak');
                let localStreak = null;
                try { localStreak = localStreakStr ? JSON.parse(localStreakStr) : null; } catch (e) { }

                const serverStreak = serverUser.streakData || serverUser.streak_data || (serverUser.streak_last_claimed ? { streak: serverUser.streak_current || 0, lastDate: serverUser.streak_last_claimed } : null);

                if (localStreak && localStreak.lastDate) {
                    const localTime = new Date(localStreak.lastDate).getTime();
                    const serverTime = serverStreak && serverStreak.lastDate ? new Date(serverStreak.lastDate).getTime() : 0;
                    if (localTime > serverTime) {
                        serverUser.streak_current = localStreak.streak || localStreak.current || 0;
                        serverUser.streak_last_claimed = localStreak.lastDate;
                        serverUser.streakData = localStreak;
                        pushPayload.streak_current = serverUser.streak_current;
                        pushPayload.streak_last_claimed = serverUser.streak_last_claimed;
                        pushPayload.streakData = localStreak;
                        needPush = true;
                    } else if (serverStreak && serverStreak.lastDate) {
                        try { localStorage.setItem('ap_daily_streak_v2', JSON.stringify(serverStreak)); } catch (e) { }
                    }
                }

                // Update local storage with authoritative server user data
                this.saveUser(serverUser);

                if (needPush && Object.keys(pushPayload).length > 0) {
                    this.updateProfile(pushPayload).catch(e => console.warn('[AuthService] Push error:', e));
                }

                if (serverUser.playlists && typeof playlistService !== 'undefined') {
                    playlistService.syncFromProfile(serverUser.playlists);
                }

                // Dispatch event and update UI across current page
                window.dispatchEvent(new CustomEvent('auth:profileSynced', { detail: serverUser }));
                window.dispatchEvent(new CustomEvent('ap:user-updated', { detail: serverUser }));
                if (typeof window.GamificationCore !== 'undefined' && typeof window.GamificationCore.updateHeaderChips === 'function') {
                    try { window.GamificationCore.updateHeaderChips(); } catch (e) { }
                }
                if (typeof window.updateUserUI === 'function') {
                    try { window.updateUserUI(); } catch (e) { }
                }
                if (typeof window.updateMobileMenuUser === 'function') {
                    try { window.updateMobileMenuUser(); } catch (e) { }
                }
                if (typeof window.updateJourneyUI === 'function') {
                    try { window.updateJourneyUI(); } catch (e) { }
                }
            }
        } catch (e) {
            console.warn('[AuthService] Auto-sync profile failed', e);
        } finally {
            this.isSyncing = false;
            if (this._pendingForceSync) {
                this._pendingForceSync = false;
                setTimeout(() => this.syncProfile(true), 50);
            }
        }
    }

    // Save user to localStorage
    saveUser(user) {
        if (!user) return;

        // Clean up legacy large cookie if still present
        this.eraseCookie(STORAGE_KEYS.USER);

        // 1. Resolve Streak BEFORE JSON.stringify(cinestream_user)
        let existingStreak = null;
        try {
            existingStreak = JSON.parse(localStorage.getItem('ap_daily_streak_v2') || localStorage.getItem('ap_daily_streak') || '{}');
        } catch (e) { }

        const serverStreakCount = user.streak_current ?? user.streakData?.streak ?? user.streakData?.current;
        const serverStreakLast = user.streak_last_claimed || user.streakData?.lastDate || user.streakData?.lastClaimed;

        let stLast = serverStreakLast || existingStreak?.lastDate || existingStreak?.lastClaimed || '';
        if (existingStreak?.lastDate && (!serverStreakLast || new Date(existingStreak.lastDate) >= new Date(serverStreakLast))) {
            stLast = existingStreak.lastDate;
        }

        let stCount = Number(serverStreakCount != null ? serverStreakCount : (existingStreak?.streak ?? existingStreak?.current ?? 0));
        if (existingStreak?.streak && existingStreak.streak > stCount && stLast === existingStreak.lastDate) {
            stCount = Number(existingStreak.streak);
        }

        const claimedDates = Array.isArray(existingStreak?.claimedDates) && existingStreak.claimedDates.length > 0
            ? existingStreak.claimedDates
            : (stLast ? [stLast] : []);

        const streakObj = {
            streak: stCount,
            current: stCount,
            lastDate: stLast,
            claimedDates: claimedDates
        };
        localStorage.setItem('ap_daily_streak_v2', JSON.stringify(streakObj));
        localStorage.setItem('ap_daily_streak', JSON.stringify(streakObj));
        user.streak_current = stCount;
        user.streak_last_claimed = stLast;
        user.streakData = streakObj;

        // 2. Resolve Avatar & Frames & Aesthetics BEFORE JSON.stringify(cinestream_user)
        const userId = user.id || user._id || user.email;
        const avatar = user.avatar || user.avatar_url;
        if (avatar) {
            user.avatar = avatar;
            user.avatar_url = avatar;
            if (userId) {
                localStorage.setItem(`avatar_${userId}`, avatar);
                localStorage.setItem(`ap_avatar_${userId}`, avatar);
            }
            localStorage.setItem('user_avatar', avatar);
            localStorage.setItem('ap_chosen_avatar', avatar);
        }

        const rawFrameId = user.equippedFrame !== undefined ? user.equippedFrame : user.equipped_frame;
        const rawFrameUrl = user.equippedFrameUrl !== undefined ? user.equippedFrameUrl : user.equipped_frame_url;
        const rawFrameClass = user.equippedFrameClass !== undefined ? user.equippedFrameClass : user.equipped_frame_class;
        const hasExplicitFrame = (
            rawFrameId !== undefined || rawFrameUrl !== undefined || rawFrameClass !== undefined
        );

        if (hasExplicitFrame) {
            const frameId = rawFrameId ? String(rawFrameId).trim() : '';
            if (frameId === 'frame_none' || frameId === 'none' || (!frameId && !rawFrameUrl && !rawFrameClass)) {
                const noneId = frameId || 'frame_none';
                user.equippedFrame = noneId;
                user.equipped_frame = noneId;
                user.equippedFrameUrl = '';
                user.equipped_frame_url = '';
                user.equippedFrameClass = '';
                user.equipped_frame_class = '';
                localStorage.setItem('ap_frame_id', noneId);
                localStorage.setItem('ap_equipped_frame', noneId);
                localStorage.removeItem('ap_frame_url');
                localStorage.removeItem('ap_equipped_frame_url');
                localStorage.removeItem('ap_frame_class');
            } else {
                let frameUrl = rawFrameUrl ? String(rawFrameUrl).trim() : '';
                let frameClass = rawFrameClass ? String(rawFrameClass).trim() : '';

                if (!frameUrl && frameId && (frameId.startsWith('http') || frameId.startsWith('data:'))) {
                    frameUrl = frameId;
                }
                if (!frameUrl && !frameClass && frameId) {
                    if (typeof window.resolveFrameUrl === 'function') {
                        frameUrl = window.resolveFrameUrl(frameId) || '';
                    } else if (window.DISCORD_FRAMES_MAP && window.DISCORD_FRAMES_MAP[frameId]) {
                        frameUrl = window.DISCORD_FRAMES_MAP[frameId];
                    } else if (window._shopFramesMap && window._shopFramesMap[frameId]) {
                        const item = window._shopFramesMap[frameId];
                        if (item.frameImg) frameUrl = item.frameImg;
                        else if (item.class) frameClass = item.class;
                    }
                }
                if (!frameUrl && !frameClass && frameId && typeof window.getEquippedFrameInfo === 'function') {
                    const resolved = window.getEquippedFrameInfo({
                        equippedFrame: frameId,
                        equippedFrameUrl: '',
                        equippedFrameClass: ''
                    });
                    if (resolved && resolved.type === 'url') frameUrl = resolved.value;
                    else if (resolved && resolved.type === 'class') frameClass = resolved.value;
                }

                if (frameId) {
                    user.equippedFrame = frameId;
                    user.equipped_frame = frameId;
                    localStorage.setItem('ap_frame_id', frameId);
                    localStorage.setItem('ap_equipped_frame', frameId);
                }

                if (frameUrl) {
                    // Switching to URL frame -> clear opposite CSS frame key
                    user.equippedFrameUrl = frameUrl;
                    user.equipped_frame_url = frameUrl;
                    user.equippedFrameClass = '';
                    user.equipped_frame_class = '';
                    localStorage.setItem('ap_frame_url', frameUrl);
                    localStorage.setItem('ap_equipped_frame_url', frameUrl);
                    localStorage.removeItem('ap_frame_class');
                } else if (frameClass && frameClass !== 'none') {
                    // Switching to CSS frame -> clear opposite URL frame keys
                    user.equippedFrameClass = frameClass;
                    user.equipped_frame_class = frameClass;
                    user.equippedFrameUrl = '';
                    user.equipped_frame_url = '';
                    localStorage.setItem('ap_frame_class', frameClass);
                    localStorage.removeItem('ap_frame_url');
                    localStorage.removeItem('ap_equipped_frame_url');
                } else {
                    user.equippedFrameUrl = '';
                    user.equipped_frame_url = '';
                    user.equippedFrameClass = '';
                    user.equipped_frame_class = '';
                    localStorage.removeItem('ap_frame_url');
                    localStorage.removeItem('ap_equipped_frame_url');
                    localStorage.removeItem('ap_frame_class');
                }
            }
        }

        const banner = user.equippedBanner !== undefined ? user.equippedBanner : user.equipped_banner;
        if (banner !== undefined) {
            const cleanBanner = banner || 'banner_default';
            user.equippedBanner = cleanBanner;
            user.equipped_banner = cleanBanner;
            localStorage.setItem('ap_equipped_banner', cleanBanner);
        }

        const color = user.equippedColor !== undefined ? user.equippedColor : user.equipped_color;
        if (color !== undefined) {
            const cleanColor = color || 'color_default';
            user.equippedColor = cleanColor;
            user.equipped_color = cleanColor;
            localStorage.setItem('ap_name_color', cleanColor);
            localStorage.setItem('ap_equipped_color', cleanColor);
        }

        const badge = user.equippedBadge !== undefined
            ? user.equippedBadge
            : (user.equipped_badge !== undefined ? user.equipped_badge : user.badge);
        if (badge !== undefined) {
            user.equippedBadge = badge;
            user.equipped_badge = badge;
            user.badge = badge;
            if (badge) {
                localStorage.setItem('ap_equipped_badge', badge);
                localStorage.setItem('ap_equipped_title', badge);
            } else {
                localStorage.removeItem('ap_equipped_badge');
                localStorage.removeItem('ap_equipped_title');
            }
        }

        if (typeof user.bio === 'string') {
            localStorage.setItem('user_bio', user.bio);
        }
        if (user.gender) {
            localStorage.setItem('ap_user_gender', user.gender);
        }
        const nameIcon = user.nameIcon !== undefined ? user.nameIcon : user.name_icon;
        if (nameIcon !== undefined) {
            const cleanIcon = String(nameIcon || '');
            user.nameIcon = cleanIcon;
            user.name_icon = cleanIcon;
            localStorage.setItem('ap_user_name_icon', cleanIcon);
        }

        const cover = user.profileCover !== undefined ? user.profileCover : user.profile_cover;
        if (cover !== undefined) {
            user.profileCover = cover || '';
            user.profile_cover = cover || '';
            if (cover) localStorage.setItem('ap_profile_cover', cover);
            else localStorage.removeItem('ap_profile_cover');
        }

        const bannerAura = user.bannerAura !== undefined ? user.bannerAura : user.banner_aura;
        if (bannerAura !== undefined) {
            user.bannerAura = bannerAura;
            user.banner_aura = bannerAura;
        }
        const profileAura = user.profileAura !== undefined ? user.profileAura : user.profile_aura;
        if (profileAura !== undefined) {
            user.profileAura = profileAura;
            user.profile_aura = profileAura;
        }

        // 3. Persist fully resolved user JSON to localStorage
        localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(user));
        this.currentUser = user;

        // 4. Sync arrays back to local storage WITHOUT wiping non-empty local data with empty server defaults
        if (user.favorites && Array.isArray(user.favorites)) {
            let localFav = [];
            try { localFav = JSON.parse(localStorage.getItem('cinestream_favorites') || '[]'); } catch (e) { }
            if (user.favorites.length > 0 || localFav.length === 0) {
                localStorage.setItem('cinestream_favorites', JSON.stringify(user.favorites));
                try { window.dispatchEvent(new CustomEvent('favoritesUpdated', { detail: user.favorites })); } catch (e) { }
            }
        }
        if ((user.watchHistory || user.watch_history) && Array.isArray(user.watchHistory || user.watch_history)) {
            const hist = user.watchHistory || user.watch_history;
            let localHist = [];
            try { localHist = JSON.parse(localStorage.getItem('cinestream_watch_history') || '[]'); } catch (e) { }
            if (hist.length > 0 || localHist.length === 0) {
                localStorage.setItem('cinestream_watch_history', JSON.stringify(hist));
                try { window.dispatchEvent(new CustomEvent('watchHistoryUpdated', { detail: hist })); } catch (e) { }
            }
        }
        // Cập nhật: Đồng bộ TIẾN TRÌNH XEM PHIM (giây hiện tại, % hoàn thành) từ Server mà không xóa mất tiến trình local
        if (user.watchProgress || user.watch_progress) {
            const prog = user.watchProgress || user.watch_progress;
            let localProg = {};
            try { localProg = JSON.parse(localStorage.getItem('cinestream_watch_progress') || '{}'); } catch (e) { }
            const mergedProg = (prog && typeof prog === 'object' && Object.keys(prog).length > 0)
                ? { ...localProg, ...prog }
                : localProg;
            if (Object.keys(mergedProg).length > 0) {
                localStorage.setItem('cinestream_watch_progress', JSON.stringify(mergedProg));
                try { window.dispatchEvent(new CustomEvent('watchProgressUpdated', { detail: mergedProg })); } catch (e) { }
            }
        }
        // Đảm bảo đồng bộ Playlists nếu có dữ liệu thực tế từ server
        if (user.playlists && Array.isArray(user.playlists)) {
            let localPl = [];
            try { localPl = JSON.parse(localStorage.getItem('cinestream_playlists') || '[]'); } catch (e) { }
            if (user.playlists.length > 0 || localPl.length === 0) {
                localStorage.setItem('cinestream_playlists', JSON.stringify(user.playlists));
            }
        }
        // Đồng bộ kho đồ đã sở hữu (Owned Items & Inventory)
        if (user.ownedItems || user.owned_items || user.inventory) {
            const items = user.ownedItems || user.owned_items || (user.inventory ? [...(user.inventory.frames || []), ...(user.inventory.banners || [])] : []);
            if (Array.isArray(items) && items.length > 0) {
                localStorage.setItem('ap_user_items', JSON.stringify(items));
            }
        }
        if (user.ownedFrames || user.owned_frames) {
            const f = user.ownedFrames || user.owned_frames;
            if (Array.isArray(f) && f.length > 0) localStorage.setItem('ap_owned_frames', JSON.stringify(f));
        }
        if (user.ownedBanners || user.owned_banners) {
            const b = user.ownedBanners || user.owned_banners;
            if (Array.isArray(b) && b.length > 0) localStorage.setItem('ap_owned_banners', JSON.stringify(b));
        }
        // Đồng bộ XP & Level vào localStorage
        if (user.xp != null) {
            localStorage.setItem('cinestream_xp', String(user.xp));
        }
        if (user.level != null) {
            localStorage.setItem('cinestream_level', String(user.level));
        }
        if (user.missionsData || user.missions_data) {
            localStorage.setItem('ap_daily_missions', JSON.stringify(user.missionsData || user.missions_data));
        }

        // ĐỒNG BỘ THÔNG BÁO TỪ BACKEND CLOUD
        if (user.notifications && Array.isArray(user.notifications) && user.notifications.length > 0) {
            if (userId) localStorage.setItem(`ap_notifs_${userId}`, JSON.stringify(user.notifications));
            localStorage.setItem('cinestream_notifications', JSON.stringify(user.notifications));
            try { window.dispatchEvent(new CustomEvent('ap:notifications-updated', { detail: user.notifications })); } catch (e) { }
        }

        // ĐỒNG BỘ SỐ DƯ XU VÀ TIỀN TỆ (20 Xu mặc định cho tài khoản mới)
        if (user.xu != null || user.coins != null) {
            const userXu = Number(user.xu != null ? user.xu : user.coins);
            localStorage.setItem('cinestream_xu', String(userXu));
        } else if (!localStorage.getItem('cinestream_xu')) {
            localStorage.setItem('cinestream_xu', '20');
        }
    }

    // Register new user
    async register(email, password, name, phone = '', rememberMe = false, extraProfile = {}) {
        const gender = (extraProfile && extraProfile.gender) || 'other';
        const nameIcon = (extraProfile && (extraProfile.nameIcon || extraProfile.name_icon)) || '';
        const chosenAvatar = (extraProfile && extraProfile.avatar)
            || (typeof window.getDefaultAnimeAvatar === 'function' ? window.getDefaultAnimeAvatar(email || name, gender) : '/images/avatars/anime-girl-1.webp');
        const deviceSignals = getClientDeviceSignals();
        if (this.useBackend) {
            try {
                console.log('📝 Registering via backend:', email);
                const response = await fetch(`${this.backendURL}/auth/register`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        email,
                        password,
                        name,
                        phone,
                        rememberMe,
                        gender,
                        nameIcon,
                        avatar: chosenAvatar,
                        device_id: deviceSignals.device_id,
                        device_fp: deviceSignals.device_fp
                    })
                });

                let data = {};
                try {
                    data = await response.json();
                } catch (parseErr) {
                    if (!response.ok) {
                        return {
                            success: false,
                            message: response.status === 429
                                ? 'Quá nhiều yêu cầu đăng ký. Vui lòng thử lại sau.'
                                : 'Không thể đăng ký lúc này. Vui lòng thử lại sau.'
                        };
                    }
                    throw parseErr;
                }
                console.log('📊 Backend response:', data);

                if (data.success) {
                    this._tokenExpired = false;
                    try { sessionStorage.removeItem('ap_explicit_logout'); } catch (e) { }
                    this.saveUser(data.user);
                    if (data.token) {
                        this.saveToken(data.token, data.expiresIn || 3600, data.expiresAt);
                        try { localStorage.setItem('ap_token_refreshed_at', String(Date.now())); } catch (e) { }
                    }
                    if (data.refresh_token) {
                        try { localStorage.setItem('cinestream_refresh_token', data.refresh_token); } catch (e) { }
                    }
                    this.saveRememberMe(rememberMe);
                    this.startTokenRefresh();
                    try {
                        window.dispatchEvent(new CustomEvent('auth:login', { detail: data.user }));
                        window.dispatchEvent(new CustomEvent('userLogin', { detail: data.user }));
                    } catch (e) { }
                    console.log('✅ Registration successful');
                    return { success: true, user: data.user };
                }
                console.log('❌ Registration failed:', data.message);
                return { success: false, message: data.message, code: data.code || '' };
            } catch (error) {
                console.error('❌ Registration network error:', error);
                return {
                    success: false,
                    code: 'NETWORK_ERROR',
                    message: 'Không thể kết nối máy chủ. Vui lòng kiểm tra mạng và thử lại.'
                };
            }
        }

        return {
            success: false,
            code: 'BACKEND_DISABLED',
            message: 'Hệ thống đăng ký tạm thời không khả dụng. Vui lòng thử lại sau.'
        };
    }

    // Login user
    async login(email, password, rememberMe = false) {
        if (this.useBackend) {
            try {
                console.log('🔐 Logging in via backend:', email, 'Remember Me:', rememberMe);
                const response = await fetch(`${this.backendURL}/auth/login`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email, password, rememberMe })
                });

                let data = {};
                try {
                    data = await response.json();
                } catch (parseErr) {
                    if (!response.ok) {
                        const isRateLimited = response.status === 429;
                        return {
                            success: false,
                            status: response.status,
                            code: isRateLimited ? 'RATE_LIMITED' : 'HTTP_ERROR',
                            message: isRateLimited
                                ? 'Quá nhiều yêu cầu đăng nhập. Vui lòng thử lại sau ít phút.'
                                : 'Không thể đăng nhập lúc này. Vui lòng thử lại sau.',
                            deletedAt: null
                        };
                    }
                    throw parseErr;
                }
                console.log('📊 Backend response:', data);

                if (response.ok && data && data.success) {
                    this._tokenExpired = false;
                    try { sessionStorage.removeItem('ap_explicit_logout'); } catch (e) { }
                    this.saveUser(data.user);
                    if (data.token) {
                        this.saveToken(data.token, data.expiresIn || 3600, data.expiresAt);
                        try { localStorage.setItem('ap_token_refreshed_at', String(Date.now())); } catch (e) { }
                    }
                    if (data.refresh_token) {
                        try { localStorage.setItem('cinestream_refresh_token', data.refresh_token); } catch (e) { }
                    }
                    this.saveRememberMe(rememberMe);
                    this.startTokenRefresh();
                    console.log('✅ Login successful, token saved with expiry:', data.expiresIn);

                    try {
                        window.dispatchEvent(new CustomEvent('auth:login', { detail: data.user }));
                        window.dispatchEvent(new CustomEvent('userLogin', { detail: data.user }));
                    } catch (e) { }

                    if (typeof window.syncNotifications === 'function') {
                        try { window.syncNotifications(true); } catch (e) { }
                    }
                    if (typeof window.updateUserUI === 'function') {
                        try { window.updateUserUI(); } catch (e) { }
                    }
                    if (typeof window.updateMobileMenuUser === 'function') {
                        try { window.updateMobileMenuUser(); } catch (e) { }
                    }
                    return { success: true, user: data.user };
                }

                const resolvedCode = (data && data.code)
                    ? String(data.code)
                    : (response.status === 429
                        ? 'RATE_LIMITED'
                        : (response.status === 401 ? 'INVALID_CREDENTIALS' : ''));
                const fallbackMessage = response.status === 429
                    ? 'Quá nhiều yêu cầu đăng nhập. Vui lòng thử lại sau ít phút.'
                    : (resolvedCode === 'ACCOUNT_DELETED'
                        ? 'Tài khoản này đã bị Quản Trị Viên xóa vĩnh viễn khỏi hệ thống. Vui lòng liên hệ hỗ trợ nếu bạn cho rằng đây là nhầm lẫn.'
                        : (resolvedCode === 'ACCOUNT_BLOCKED'
                            ? 'Tài khoản của bạn đã bị Quản Trị Viên khóa. Vui lòng liên hệ hỗ trợ để được giải đáp.'
                            : 'Email hoặc mật khẩu không đúng.'));
                const deletedAt = (data && data.deletedAt !== undefined)
                    ? data.deletedAt
                    : ((data && data.deleted_at !== undefined) ? data.deleted_at : null);

                console.log('❌ Login failed:', resolvedCode || response.status, (data && data.message) || fallbackMessage);
                return {
                    success: false,
                    status: response.status,
                    code: resolvedCode,
                    message: (data && data.message) || fallbackMessage,
                    deletedAt: deletedAt
                };
            } catch (error) {
                console.error('❌ Login network error:', error);
                return {
                    success: false,
                    code: 'NETWORK_ERROR',
                    message: 'Không thể kết nối máy chủ. Vui lòng kiểm tra mạng và thử lại.'
                };
            }
        }

        return {
            success: false,
            code: 'BACKEND_DISABLED',
            message: 'Hệ thống đăng nhập tạm thời không khả dụng. Vui lòng thử lại sau.'
        };
    }

    _clearAuthStorage() {
        const keysToRemove = [
            STORAGE_KEYS.USER,
            STORAGE_KEYS.TOKEN,
            STORAGE_KEYS.TOKEN_EXPIRY,
            STORAGE_KEYS.REMEMBER_ME,
            STORAGE_KEYS.SUBSCRIPTION,
            STORAGE_KEYS.FAVORITES,
            STORAGE_KEYS.WATCH_HISTORY,
            STORAGE_KEYS.WATCH_PROGRESS,
            STORAGE_KEYS.PLAYLISTS,
            'cinestream_user',
            'cinestream_token',
            'cinestream_refresh_token',
            'cinestream_token_expiry',
            'cinestream_remember_me',
            'cinestream_subscription',
            'cinestream_payment_history',
            'cinestream_notifications',
            'cinestream_xu',
            'cinestream_xp',
            'cinestream_level',
            'cinestream_watch_history',
            'cinestream_watch_progress',
            'cinestream_playlists',
            'token',
            'aphim_token',
            'currentUser',
            'A Phim_user',
            'user',
            'aphim_user_cache',
            'user_bio',
            'user_avatar',
            'ap_last_user_sync',
            'ap_last_profile_save_ts',
            'ap_pending_profile_write_ts',
            'ap_pending_profile_payload',
            'ap_token_refreshed_at',
            'aphim_token_refresh_lock_ts',
            'ap_chosen_avatar',
            'ap_frame_id',
            'ap_frame_url',
            'ap_frame_class',
            'ap_profile_cover',
            'ap_user_items',
            'ap_owned_frames',
            'ap_owned_banners',
            'ap_equipped_frame',
            'ap_equipped_frame_url',
            'ap_equipped_banner',
            'ap_equipped_color',
            'ap_equipped_badge',
            'ap_equipped_title',
            'ap_user_gender',
            'ap_user_name_icon',
            'ap_name_icon_pending',
            'ap_name_color',
            'ap_daily_streak',
            'ap_daily_streak_v2',
            'ap_daily_missions',
            'ap_daily_missions_v2'
        ];

        keysToRemove.forEach(k => {
            try { localStorage.removeItem(k); } catch (e) { }
        });

        // Clear dynamic keys with prefixes
        try {
            const allKeys = Object.keys(localStorage);
            allKeys.forEach(k => {
                if (
                    k.startsWith('ap_notifs_') ||
                    k.startsWith('avatar_') ||
                    k.startsWith('ap_avatar_') ||
                    k.startsWith('ep_') ||
                    k.startsWith('cinestream_last_tab_') ||
                    k.startsWith('ap_equipped_') ||
                    k.startsWith('ap_daily_streak') ||
                    k.startsWith('ap_daily_missions')
                ) {
                    localStorage.removeItem(k);
                }
            });
        } catch (e) { }

        try { sessionStorage.removeItem('ap_last_profile_sync_ts'); } catch (e) { }

        // Wipe corresponding cookies
        this.eraseCookie(STORAGE_KEYS.TOKEN);
        this.eraseCookie(STORAGE_KEYS.USER);
        this.eraseCookie('cinestream_token');
        this.eraseCookie('cinestream_user');
        this.eraseCookie('token');
        this.eraseCookie('user');

        this.currentUser = null;
        this._tokenExpired = false;
        this._refreshPromise = null;
    }

    // Logout (Non-reload on public pages; clean redirect only on member-only routes)
    logout() {
        this.stopTokenRefresh();
        try { sessionStorage.setItem('ap_explicit_logout', '1'); } catch (e) { }
        this._clearAuthStorage();
        if (document.documentElement) {
            document.documentElement.classList.remove('user-logged-in');
        }

        // Close open dropdowns / notification panels immediately
        try {
            if (window.APHeaderBellNotif && typeof window.APHeaderBellNotif.setPanelOpen === 'function') {
                window.APHeaderBellNotif.setPanelOpen(false);
            }
            document.querySelectorAll('.nav-profile-dropdown.is-open').forEach(d => d.classList.remove('is-open'));
        } catch (e) { }

        // Reset profile banner aura
        if (typeof window.applyProfileBannerAura === 'function') {
            try { window.applyProfileBannerAura('banner_default'); } catch (e) { }
        }

        // Thông báo cho các module khác (premium-ad-blocker, mobile-menu, realtime-sync, etc.)
        try {
            window.dispatchEvent(new CustomEvent('auth:logout'));
        } catch (e) { }

        // Update UI to unauthenticated Guest mode immediately without destroying video/scroll state
        if (typeof window.updateUserUI === 'function') {
            try { window.updateUserUI(); } catch (e) { }
        }
        if (typeof window.updateMobileMenuUser === 'function') {
            try { window.updateMobileMenuUser(); } catch (e) { }
        }
        if (typeof window.rebuildMobileMenu === 'function') {
            try { window.rebuildMobileMenu(); } catch (e) { }
        }
        if (typeof window.rebuildBottomNav === 'function') {
            try { window.rebuildBottomNav(); } catch (e) { }
        }

        const currentPath = (window.location.pathname || '').toLowerCase();
        if (currentPath.startsWith('/profile') || currentPath.startsWith('/tai-khoan') || currentPath.startsWith('/admin') || currentPath.startsWith('/tv-activate')) {
            window.location.href = '/';
        } else if (typeof window.showToast === 'function') {
            window.showToast('Đã đăng xuất tài khoản', 'info');
        }
    }

    // Silent logout when token is expired without page reload
    logoutSilently() {
        this.stopTokenRefresh();
        this._clearAuthStorage();

        // Reset profile banner aura
        if (typeof window.applyProfileBannerAura === 'function') {
            try { window.applyProfileBannerAura('banner_default'); } catch (e) { }
        }

        try {
            window.dispatchEvent(new CustomEvent('auth:logout'));
        } catch (e) { }

        if (typeof window.updateUserUI === 'function') {
            try { window.updateUserUI(); } catch (e) { }
        }
        if (typeof window.updateMobileMenuUser === 'function') {
            try { window.updateMobileMenuUser(); } catch (e) { }
        }
    }

    // Check if logged in (prevents zombie state while never kicking users with a valid refresh token)
    isLoggedIn() {
        if (this._tokenExpired) return false;
        const u = this.getCurrentUser();
        if (!u) return false;
        const t = this.getToken();
        const rt = this.getRefreshToken();
        return Boolean(t || rt || this._refreshPromise);
    }

    // Get current user
    getCurrentUser() {
        this.currentUser = this.loadUser();
        return this.currentUser;
    }

    // Serialize profile updates sequentially per tab so rapid multi-item equips never clobber newer fields
    updateProfile(updates) {
        const run = () => this._executeUpdateProfile(updates);
        const next = this._updateQueue.then(run, run);
        this._updateQueue = next.catch(() => { });
        return next;
    }

    async _executeUpdateProfile(updates) {
        this.currentUser = this.loadUser();
        if (!this.currentUser) {
            return { success: false, user: null, tokenExpired: false, savedLocalOnly: false, message: 'Chưa đăng nhập' };
        }

        const hasIdentityFields = Boolean(
            updates && (
                updates.bio !== undefined || updates.gender !== undefined ||
                updates.nameIcon !== undefined || updates.name_icon !== undefined ||
                updates.birthday !== undefined || updates.name !== undefined ||
                updates.displayName !== undefined || updates.phone !== undefined
            )
        );
        const hasVisualFields = this._hasVisualOrIdentityFields(updates);

        let token = this.getToken();
        const isDemoOrOfflineSession = this._isDemoSession(token, this.currentUser);
        if (isDemoOrOfflineSession || !this.useBackend) {
            if (hasIdentityFields) {
                try { localStorage.setItem('ap_last_profile_save_ts', String(Date.now())); } catch (e) { }
            }
            const updated = { ...this.currentUser, ...updates };
            this.currentUser = updated;
            this.saveUser(updated);
            if (typeof window.updateUserUI === 'function') {
                try { window.updateUserUI(); } catch (e) { }
            }
            return { success: true, user: updated, tokenExpired: false, savedLocalOnly: true, message: '' };
        }

        // If access token is missing but refresh token exists, recover token before giving up
        if (!token && this.getRefreshToken()) {
            const recovered = await this.refreshToken('');
            if (recovered) {
                token = this.getToken();
            }
        }

        if (!token) {
            this._markTokenExpired('update_no_token');
            return {
                success: false,
                tokenExpired: true,
                savedLocalOnly: false,
                user: this.currentUser,
                message: 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.'
            };
        }

        if (this.useBackend) {
            try {
                const doPut = (bearer) => fetch(`${this.backendURL}/auth/updatedetails`, {
                    method: 'PUT',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${bearer}`
                    },
                    body: JSON.stringify(updates)
                });

                let response = await doPut(token);

                // Tự động làm mới Supabase JWT bằng refresh_token (single-flight mutex) 1 lần nếu 401
                if (response.status === 401) {
                    const refreshed = await this.refreshToken(token);
                    if (refreshed) {
                        token = this.getToken();
                        if (token) {
                            response = await doPut(token);
                        }
                    }
                }

                if (response.status === 401) {
                    this._markTokenExpired('update_401');
                    return {
                        success: false,
                        tokenExpired: true,
                        savedLocalOnly: false,
                        user: this.currentUser,
                        message: 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.'
                    };
                }

                const contentType = (response.headers.get('content-type') || '').toLowerCase();
                const isJson = contentType.includes('application/json');

                if (!response.ok && !isJson) {
                    let msg;
                    if (response.status === 400 || response.status === 431) {
                        this.eraseCookie(STORAGE_KEYS.TOKEN);
                        msg = 'Phiên đăng nhập quá lớn hoặc lỗi header (' + response.status + '). Vui lòng đăng xuất rồi đăng nhập lại!';
                    } else if (response.status === 413) {
                        msg = 'Dữ liệu gửi lên vượt quá dung lượng cho phép (413).';
                    } else {
                        msg = 'Máy chủ tạm gián đoạn (' + response.status + '). Vui lòng thử lại sau ít phút.';
                    }
                    return {
                        success: false,
                        user: this.currentUser,
                        tokenExpired: false,
                        savedLocalOnly: false,
                        message: msg
                    };
                }

                let data = {};
                if (isJson) {
                    try { data = await response.json(); } catch (e) { data = {}; }
                }

                if (response.ok && data.success) {
                    this._tokenExpired = false;
                    const updatedUser = data.data || data.user || { ...this.currentUser, ...updates };
                    if (hasIdentityFields) {
                        try { localStorage.setItem('ap_last_profile_save_ts', String(Date.now())); } catch (e) { }
                    }
                    if (updates && (updates.nameIcon !== undefined || updates.name_icon !== undefined)) {
                        try { localStorage.removeItem('ap_name_icon_pending'); } catch (e) { }
                    }
                    try {
                        localStorage.removeItem('ap_pending_profile_write_ts');
                        localStorage.removeItem('ap_pending_profile_payload');
                    } catch (e) { }
                    this.saveUser(updatedUser);
                    if (typeof window.updateUserUI === 'function') {
                        try { window.updateUserUI(); } catch (e) { }
                    }
                    this._postSyncBroadcast({
                        type: 'cloud_data_synced',
                        userId: updatedUser.id || updatedUser._id
                    });
                    try {
                        window.dispatchEvent(new CustomEvent('auth:profileUpdated', { detail: updatedUser }));
                        window.dispatchEvent(new CustomEvent('ap:user-updated', { detail: updatedUser }));
                        window.dispatchEvent(new CustomEvent('userProfileUpdated', { detail: updatedUser }));
                    } catch (e) { }
                    return { success: true, user: updatedUser, tokenExpired: false, savedLocalOnly: false, message: data.message || '' };
                }

                // Non-2xx or backend reported failure (e.g. 400/403/503 DB write failed):
                // Tuyệt đối KHÔNG ghi đè localStorage bằng dữ liệu bị server từ chối.
                return {
                    success: false,
                    user: this.currentUser,
                    tokenExpired: false,
                    savedLocalOnly: false,
                    message: data.message || 'Không thể lưu thay đổi lên máy chủ lúc này.'
                };
            } catch (error) {
                // Với thay đổi danh tính/thẩm mỹ (icon, tên, giới tính, avatar, khung...), KHÔNG ghi giả vào localStorage khi mất mạng
                if (hasVisualFields) {
                    return {
                        success: false,
                        tokenExpired: false,
                        savedLocalOnly: false,
                        networkError: true,
                        user: this.currentUser,
                        message: 'Không thể kết nối máy chủ để đồng bộ.'
                    };
                }
                const updated = { ...this.currentUser, ...updates };
                this.currentUser = updated;
                this.saveUser(updated);
                // Record explicit pending write timestamp & payload so syncProfile can replay within 5m for non-visual syncs
                try {
                    const prevPayload = JSON.parse(localStorage.getItem('ap_pending_profile_payload') || '{}');
                    localStorage.setItem('ap_pending_profile_payload', JSON.stringify(Object.assign({}, prevPayload, updates)));
                    localStorage.setItem('ap_pending_profile_write_ts', String(Date.now()));
                } catch (e) { }
                return {
                    success: false,
                    tokenExpired: false,
                    savedLocalOnly: true,
                    networkError: true,
                    user: updated,
                    message: 'Không thể kết nối máy chủ để đồng bộ.'
                };
            }
        }

        // Fallback
        const users = this.getAllUsers();
        const index = users.findIndex(u => u.id === this.currentUser.id);
        if (index !== -1) {
            users[index] = { ...users[index], ...updates };
            localStorage.setItem('cinestream_all_users', JSON.stringify(users));
            this.saveUser(users[index]);
            if (typeof window.updateUserUI === 'function') {
                try { window.updateUserUI(); } catch (e) { }
            }
            return { success: true, user: users[index], tokenExpired: false, savedLocalOnly: true, message: '' };
        }
        return { success: false, user: null, tokenExpired: false, savedLocalOnly: false, message: 'Không tìm thấy người dùng' };
    }

    // Change password (with 401 -> refreshToken -> retry-once safety)
    async changePassword(oldPassword, newPassword) {
        if (!this.currentUser) return { success: false, message: 'Chưa đăng nhập' };

        if (this.useBackend) {
            const doUpdate = async (bearerToken) => {
                return fetch(`${this.backendURL}/auth/updatepassword`, {
                    method: 'PUT',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${bearerToken}`
                    },
                    body: JSON.stringify({ currentPassword: oldPassword, newPassword })
                });
            };
            try {
                let token = this.getToken() || localStorage.getItem(STORAGE_KEYS.TOKEN) || '';
                if (!token && this.getRefreshToken() && typeof this.refreshToken === 'function') {
                    const recovered = await this.refreshToken('');
                    if (recovered) {
                        token = this.getToken() || localStorage.getItem(STORAGE_KEYS.TOKEN) || '';
                    }
                }
                if (!token) {
                    return { success: false, message: 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.' };
                }

                let response = await doUpdate(token);

                if (response.status === 401 && typeof this.refreshToken === 'function') {
                    const refreshed = await this.refreshToken(token);
                    if (refreshed) {
                        token = this.getToken() || localStorage.getItem(STORAGE_KEYS.TOKEN) || '';
                        if (token) {
                            response = await doUpdate(token);
                        }
                    }
                }

                const data = await response.json().catch(() => ({}));
                if (response.ok && data.success) {
                    if (data.token) this.saveToken(data.token);
                    return { success: true };
                }
                return { success: false, message: data.message || 'Không thể đổi mật khẩu. Vui lòng thử lại.' };
            } catch (error) {
                return { success: false, message: 'Lỗi kết nối server' };
            }
        }

        return { success: false, message: 'Vui lòng đăng nhập lại để đổi mật khẩu an toàn trên hệ thống.' };
    }

    // Helper methods
    getAllUsers() {
        const usersStr = localStorage.getItem('cinestream_all_users');
        return usersStr ? JSON.parse(usersStr) : [];
    }

    generateToken(user) {
        return btoa(JSON.stringify({ id: user.id, email: user.email, timestamp: Date.now() }));
    }

    saveToken(token, expiresIn = 3600, expiresAt = null) {
        localStorage.setItem(STORAGE_KEYS.TOKEN, token);

        // Prefer explicit expiresAt (ms or epoch s), then JWT exp claim, then parseExpiry(expiresIn)
        let expiryTimestamp = null;
        if (expiresAt !== null && expiresAt !== undefined && expiresAt !== '') {
            const parsedAt = Number(expiresAt);
            if (Number.isFinite(parsedAt) && parsedAt > 1e12) {
                expiryTimestamp = Math.floor(parsedAt);
            } else if (Number.isFinite(parsedAt) && parsedAt > 1e9) {
                expiryTimestamp = Math.floor(parsedAt * 1000);
            }
        }
        if (!expiryTimestamp) {
            const jwtExp = this._decodeJwtExpMs(token);
            if (jwtExp && Number.isFinite(jwtExp)) {
                expiryTimestamp = jwtExp;
            } else {
                const expiryMs = this.parseExpiry(expiresIn);
                expiryTimestamp = Date.now() + expiryMs;
            }
        }
        localStorage.setItem(STORAGE_KEYS.TOKEN_EXPIRY, String(expiryTimestamp));

        // Save backup token to persistent cookie
        const remainingMs = Math.max(24 * 60 * 60 * 1000, expiryTimestamp - Date.now());
        const days = Math.max(1, Math.ceil(remainingMs / (24 * 60 * 60 * 1000)));
        this.setCookie(STORAGE_KEYS.TOKEN, token, this.getRememberMe() ? Math.max(30, days) : days);
    }

    saveRememberMe(rememberMe) {
        localStorage.setItem(STORAGE_KEYS.REMEMBER_ME, rememberMe ? 'true' : 'false');
    }

    getRememberMe() {
        return localStorage.getItem(STORAGE_KEYS.REMEMBER_ME) === 'true';
    }

    parseExpiry(expiresIn) {
        const DEFAULT_MS = 3600 * 1000; // Default 1 hour (Supabase JWT standard)
        if (expiresIn === null || expiresIn === undefined || expiresIn === '') {
            return DEFAULT_MS;
        }
        if (typeof expiresIn === 'number' && Number.isFinite(expiresIn)) {
            if (expiresIn <= 0) return 0;
            // Epoch ms (> 1e12) -> remaining ms until timestamp
            if (expiresIn > 1e12) return Math.max(0, expiresIn - Date.now());
            // Numeric seconds (e.g. 3600)
            return expiresIn * 1000;
        }
        const str = String(expiresIn).trim();
        if (/^\d+(?:\.\d+)?$/.test(str)) {
            const num = Number(str);
            if (num <= 0) return 0;
            if (num > 1e12) return Math.max(0, num - Date.now());
            return num * 1000;
        }

        // Parse expiry string like "3600s", "1h", "30d" to milliseconds
        const match = str.match(/^(\d+(?:\.\d+)?)\s*([dhms])$/i);
        if (!match) return DEFAULT_MS;

        const value = parseFloat(match[1]);
        const unit = match[2].toLowerCase();

        switch (unit) {
            case 'd': return value * 24 * 60 * 60 * 1000;
            case 'h': return value * 60 * 60 * 1000;
            case 'm': return value * 60 * 1000;
            case 's': return value * 1000;
            default: return DEFAULT_MS;
        }
    }

    getTokenExpiry() {
        const jwtExp = this._decodeJwtExpMs(this.getToken());
        if (jwtExp && Number.isFinite(jwtExp)) {
            return jwtExp;
        }
        const expiry = localStorage.getItem(STORAGE_KEYS.TOKEN_EXPIRY);
        const parsed = expiry ? parseInt(expiry, 10) : null;
        return Number.isFinite(parsed) ? parsed : null;
    }

    isTokenExpiringSoon() {
        const expiry = this.getTokenExpiry();
        if (!expiry) return true;

        // Proactively refresh when remaining TTL < 5 minutes
        const fiveMinutes = 5 * 60 * 1000;
        return (expiry - Date.now()) < fiveMinutes;
    }

    async _withCrossTabRefreshLock(fn) {
        if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
            return navigator.locks.request('aphim_token_refresh_lock', fn);
        }
        // Fallback cross-tab lock using localStorage timestamp
        const LOCK_KEY = 'aphim_token_refresh_lock_ts';
        const LOCK_TTL_MS = 8000;
        const deadline = Date.now() + 9000;
        while (Date.now() < deadline) {
            let existing = null;
            try {
                const raw = localStorage.getItem(LOCK_KEY);
                existing = raw ? JSON.parse(raw) : null;
            } catch (e) { existing = null; }
            if (!existing || !existing.ts || (Date.now() - existing.ts) > LOCK_TTL_MS || existing.owner === this.instanceId) {
                break;
            }
            await new Promise(r => setTimeout(r, 120));
        }
        try {
            localStorage.setItem(LOCK_KEY, JSON.stringify({ owner: this.instanceId, ts: Date.now() }));
        } catch (e) { }
        try {
            return await fn();
        } finally {
            try {
                const cur = JSON.parse(localStorage.getItem(LOCK_KEY) || 'null');
                if (cur && cur.owner === this.instanceId) {
                    localStorage.removeItem(LOCK_KEY);
                }
            } catch (e) { }
        }
    }

    async refreshToken(failedToken = null) {
        // Single-flight mutex: concurrent 401s in the same tab share ONE refresh request
        if (this._refreshPromise) {
            return this._refreshPromise;
        }

        const user = this.getCurrentUser();
        const tokenAtCall = failedToken !== null ? failedToken : this.getToken();
        const rtAtCall = this.getRefreshToken();

        // NEVER return true when both token & refreshToken are absent, or for demo/test sessions
        if (!tokenAtCall && !rtAtCall) {
            return false;
        }
        if (!user && !rtAtCall) {
            return false;
        }
        if (this._isDemoSession(tokenAtCall, user)) {
            return false;
        }

        this._refreshPromise = (async () => {
            try {
                return await this._withCrossTabRefreshLock(async () => {
                    // Check if another tab already rotated cinestream_token while waiting on the lock
                    const currentToken = this.getToken();
                    const currentExp = this.getTokenExpiry();
                    const isFreshEnough = !currentExp || (currentExp - Date.now()) > 60 * 1000;
                    const justRefreshedInOtherTab = Boolean(
                        currentToken &&
                        !this._isDemoSession(currentToken, user) &&
                        isFreshEnough &&
                        (!tokenAtCall || currentToken !== tokenAtCall)
                    );
                    if (justRefreshedInOtherTab) {
                        this._tokenExpired = false;
                        try {
                            window.dispatchEvent(new CustomEvent('auth:tokenRefreshed', {
                                detail: { token: currentToken, reused: true }
                            }));
                        } catch (e) { }
                        return true;
                    }

                    // Allow refresh using cinestream_refresh_token EVEN IF cinestream_token is missing/empty!
                    const refreshTokenVal = this.getRefreshToken();
                    if (!refreshTokenVal) {
                        return false;
                    }

                    // Không gắn Authorization header vào /auth/refresh (endpoint chỉ đọc refresh_token trong body, tránh lỗi 400 header quá lớn)
                    const headers = { 'Content-Type': 'application/json' };

                    console.log('🔄 Refreshing Supabase session token...');

                    const response = await fetch(`${this.backendURL}/auth/refresh`, {
                        method: 'POST',
                        headers,
                        body: JSON.stringify({ refresh_token: refreshTokenVal })
                    });

                    const contentType = (response.headers.get('content-type') || '').toLowerCase();
                    const isJson = contentType.includes('application/json');
                    let data = null;

                    const adoptRotatedTokenIfChanged = () => {
                        const latestRefreshToken = this.getRefreshToken();
                        if (latestRefreshToken && latestRefreshToken !== refreshTokenVal) {
                            const latestToken = this.getToken();
                            this._tokenExpired = false;
                            try {
                                window.dispatchEvent(new CustomEvent('auth:tokenRefreshed', {
                                    detail: { token: latestToken, reused: true }
                                }));
                            } catch (e) { }
                            return Boolean(latestToken);
                        }
                        return null;
                    };

                    if (response.status === 401) {
                        const adopted = adoptRotatedTokenIfChanged();
                        if (adopted !== null) return adopted;
                        console.warn('⚠️ Refresh token expired or invalid (401)');
                        this._markTokenExpired('refresh_401');
                        return false;
                    }

                    if (response.status === 400) {
                        if (isJson) {
                            try { data = await response.json(); } catch (e) { data = null; }
                            if (data && data.success === false) {
                                const adopted = adoptRotatedTokenIfChanged();
                                if (adopted !== null) return adopted;
                                console.warn('⚠️ Refresh token expired or invalid (400 JSON)');
                                this._markTokenExpired('refresh_401');
                                return false;
                            }
                        }
                        console.warn('⚠️ Token refresh received HTTP 400 non-JSON/proxy response; session not marked expired');
                        return false;
                    }

                    if (!response.ok) {
                        console.warn('⚠️ Token refresh HTTP error:', response.status);
                        return false;
                    }

                    data = await response.json();

                    if (data && data.success && data.token) {
                        this._tokenExpired = false;
                        this.saveToken(data.token, data.expiresIn || 3600, data.expiresAt);
                        if (data.refresh_token) {
                            try { localStorage.setItem('cinestream_refresh_token', data.refresh_token); } catch (e) { }
                        }
                        try { localStorage.setItem('ap_token_refreshed_at', String(Date.now())); } catch (e) { }
                        try {
                            window.dispatchEvent(new CustomEvent('auth:tokenRefreshed', {
                                detail: { token: data.token }
                            }));
                        } catch (e) { }
                        this._postSyncBroadcast({ type: 'token_refreshed' });
                        console.log('✅ Token refreshed successfully');
                        return true;
                    }

                    console.warn('⚠️ Token refresh failed:', data && data.message);
                    return false;
                });
            } catch (error) {
                console.error('❌ Token refresh error:', error);
                return false;
            } finally {
                this._refreshPromise = null;
            }
        })();

        return this._refreshPromise;
    }

    startTokenRefresh() {
        // Clear any existing interval
        this.stopTokenRefresh();

        // Don't start refresh if not logged in
        if (!this.isLoggedIn()) {
            console.log('⏭️ Skip token refresh setup - not logged in');
            return;
        }

        // Proactively check token expiry every 2 minutes (refreshes when remaining TTL < 5 min)
        this.refreshInterval = setInterval(async () => {
            if (!this.isLoggedIn()) return;
            const t = this.getToken();
            if (this._isDemoSession(t, this.currentUser)) return;
            if (!this.getRefreshToken()) return;
            if (this.isTokenExpiringSoon()) {
                console.log('⏰ Token expiring soon (<5m), refreshing...');
                await this.refreshToken();
            }
        }, 2 * 60 * 1000);
    }

    stopTokenRefresh() {
        if (this.refreshInterval) {
            clearInterval(this.refreshInterval);
            this.refreshInterval = null;
        }
    }

    // Social login
    socialLogin(provider, profile) {
        if (!profile || !profile.email) {
            return { success: false, message: 'Thông tin không hợp lệ' };
        }

        // Check if user exists
        const users = this.getAllUsers();
        let user = users.find(u => u.email === profile.email);

        if (!user) {
            // Create new user from social profile
            user = {
                id: Date.now().toString(),
                email: profile.email,
                name: profile.name || profile.email.split('@')[0],
                phone: '',
                password: '', // No password for social login
                avatar: profile.picture || '',
                subscription: { plan: 'FREE' },
                socialProvider: provider,
                createdAt: new Date().toISOString()
            };

            users.push(user);
            localStorage.setItem('cinestream_all_users', JSON.stringify(users));
        }

        this.saveUser(user);
        this.saveToken(this.generateToken(user));

        return { success: true, user };
    }

    // Password reset & recovery methods
    async requestPasswordReset(email) {
        return this.sendPasswordResetEmail(email);
    }

    async forgotPassword(email) {
        return this.sendPasswordResetEmail(email);
    }

    async sendPasswordResetEmail(email) {
        try {
            const endpoint = `${this.backendURL}/auth/forgot-password`;
            const response = await fetch(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: (email || '').trim().toLowerCase() })
            });
            const data = await response.json();
            return data;
        } catch (error) {
            console.error('[Auth] Send reset email error:', error);
            return { success: false, message: 'Không thể kết nối đến máy chủ. Vui lòng kiểm tra lại mạng.' };
        }
    }

    async resetPasswordWithToken(accessToken, newPassword) {
        try {
            const endpoint = `${this.backendURL}/auth/reset-password`;
            const response = await fetch(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    accessToken: accessToken,
                    newPassword: newPassword
                })
            });
            const data = await response.json();
            return data;
        } catch (error) {
            console.error('[Auth] Reset password with token error:', error);
            return { success: false, message: 'Lỗi kết nối máy chủ khi đặt lại mật khẩu.' };
        }
    }
}

// Initialize Auth Service
const authService = new AuthService();
window.authService = authService;
window.doLogout = function () {
    if (window.authService) {
        window.authService.logout();
    } else {
        localStorage.clear();
        window.location.href = '/';
    }
};

// ── iOS Web Clip One-Time Login Handoff (0ms khi URL không có #ios_login=) ──
(function claimIosWebClipHandoff() {
    try {
        var rawHash = window.location.hash || '';
        if (!rawHash || rawHash.indexOf('ios_login=') === -1) return;
        var match = rawHash.match(/(?:^|[#&])ios_login=([A-Za-z0-9_-]{32,96})(?:&|$)/);
        var ticket = match ? match[1] : '';

        // Xóa ngay mã khỏi thanh địa chỉ để F5 không chạy lại và không lộ ticket
        try {
            var remainingHash = rawHash
                .replace(/^#/, '')
                .split('&')
                .filter(function (part) { return part && part.indexOf('ios_login=') !== 0; })
                .join('&');
            var cleanUrl = window.location.pathname + window.location.search + (remainingHash ? '#' + remainingHash : '');
            window.history.replaceState(null, '', cleanUrl);
        } catch (_) {}

        if (!ticket) return;

        // Nếu Web Clip / trình duyệt đã đăng nhập rồi (vd. lần mở lạnh thứ 2) -> bỏ qua hoàn toàn
        var hasExistingSession = false;
        try {
            hasExistingSession = Boolean(
                localStorage.getItem('cinestream_token') ||
                localStorage.getItem('cinestream_refresh_token')
            );
        } catch (_) {}
        if (hasExistingSession) return;

        fetch('/api/ios-app/claim-handoff', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ticket: ticket }),
            credentials: 'same-origin'
        })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (data) {
                if (!data || !data.success || !data.token || !data.user) return;
                authService._tokenExpired = false;
                try { sessionStorage.removeItem('ap_explicit_logout'); } catch (_) {}
                authService.saveUser(data.user);
                authService.saveToken(data.token, data.expiresIn || 3600, data.expiresAt);
                try { localStorage.setItem('ap_token_refreshed_at', String(Date.now())); } catch (_) {}
                if (data.refresh_token) {
                    try { localStorage.setItem('cinestream_refresh_token', data.refresh_token); } catch (_) {}
                }
                authService.saveRememberMe(true);
                authService.startTokenRefresh();
                try {
                    window.dispatchEvent(new CustomEvent('auth:login', { detail: data.user }));
                    window.dispatchEvent(new CustomEvent('userLogin', { detail: data.user }));
                    window.dispatchEvent(new CustomEvent('ap:user-updated', { detail: data.user }));
                } catch (_) {}
                try {
                    if (typeof window.showToast === 'function') {
                        var displayName = data.user.name || data.user.displayName || '';
                        window.showToast(
                            displayName ? ('Đã tự động đăng nhập: ' + displayName) : 'Đã tự động đăng nhập tài khoản của bạn',
                            'success'
                        );
                    }
                } catch (_) {}
            })
            .catch(function () {
                // Silent fail — never disturb normal browsing when a one-time ticket is expired/consumed
            });
    } catch (_) {}
})();
