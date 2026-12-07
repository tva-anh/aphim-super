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

        // Background auto-sync to pull latest avatar/favorites/history from Cloud
        // Only sync if user is logged in
        if (this.isLoggedIn()) {
            setTimeout(() => this.syncProfile(false), 200);
        }

        // Start auto token refresh ONLY if user is logged in
        if (this.isLoggedIn()) {
            this.startTokenRefresh();
        }

        // 📡 Real-time Multi-Tab / Multi-Window Sync Bus with sender ID deduplication
        try {
            if (typeof BroadcastChannel !== 'undefined') {
                this.syncChannel = new BroadcastChannel('aphim_cloud_sync_bus');
                this.syncChannel.onmessage = (event) => {
                    if (event.data && (event.data.type === 'cloud_data_synced' || event.data.type === 'profile_updated')) {
                        // Ignore broadcasts from this same tab to prevent runaway ping-pong loops
                        if (event.data.senderId === this.instanceId) return;
                        this.syncProfile(false);
                    }
                };
            }
        } catch (e) { }

        // Listen for storage changes across tabs
        window.addEventListener('storage', (e) => {
            if (e.key === STORAGE_KEYS.WATCH_HISTORY || e.key === STORAGE_KEYS.FAVORITES || e.key === STORAGE_KEYS.WATCH_PROGRESS || e.key === STORAGE_KEYS.USER) {
                this.currentUser = this.loadUser();
                window.dispatchEvent(new CustomEvent('ap:user-updated', { detail: this.currentUser }));
                if (typeof window.updateUserUI === 'function') try { window.updateUserUI(); } catch (err) { }
            }
        });

        // Throttled sync when user returns/focuses the window (cooldown protected)
        window.addEventListener('focus', () => {
            if (this.isLoggedIn()) this.syncProfile(false);
        });
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden && this.isLoggedIn()) {
                this.syncProfile(false);
            }
        });

        // 🔄 Low-overhead background sync heartbeat (every 90s instead of aggressive 4s)
        setInterval(() => {
            if (this.isLoggedIn() && !document.hidden) {
                this.syncProfile(false);
            }
        }, 90000);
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
        if (this.isSyncing) return;

        const token = localStorage.getItem(STORAGE_KEYS.TOKEN);
        if (!token || token.startsWith('demo_') || token.startsWith('mock-') || token.startsWith('token_')) return;

        // Throttling: avoid duplicate calls within cooldown (3s for force, 45s for auto focus/tab switch)
        const now = Date.now();
        const lastSync = Number(sessionStorage.getItem('ap_last_profile_sync_ts') || 0);
        const minCooldown = force ? 3000 : 45000;
        if (now - lastSync < minCooldown) {
            return;
        }
        sessionStorage.setItem('ap_last_profile_sync_ts', String(now));

        this.isSyncing = true;
        try {
            let activeToken = token;
            let response = await fetch(`${this.backendURL}/auth/me`, {
                headers: { 'Authorization': `Bearer ${activeToken}` },
                cache: 'no-store'
            });

            if (response.status === 401 && localStorage.getItem('cinestream_refresh_token')) {
                const refreshed = await this.refreshToken();
                if (refreshed) {
                    activeToken = localStorage.getItem(STORAGE_KEYS.TOKEN);
                    response = await fetch(`${this.backendURL}/auth/me`, {
                        headers: { 'Authorization': `Bearer ${activeToken}` },
                        cache: 'no-store'
                    });
                }
            }

            if (!response.ok) {
                if (response.status === 401) {
                    console.warn('[AuthService] Backend token sync 401. Giữ nguyên phiên cục bộ.');
                    return;
                }
                if (response.status === 431) {
                    this.eraseCookie(STORAGE_KEYS.USER);
                }
                return;
            }

            const data = await response.json();
            if (data.success && data.data) {
                const serverUser = data.data;
                const localUser = this.loadUser() || {};
                const userId = serverUser.id || serverUser._id || localUser.id;

                // Check if local device has unsynced decorations that server is missing
                const localAvatar = (userId ? localStorage.getItem(`avatar_${userId}`) : null) || localStorage.getItem('user_avatar') || localUser.avatar;
                const localFrame = localStorage.getItem('ap_frame_id') || localStorage.getItem('ap_equipped_frame') || localUser.equippedFrame;
                const localFrameClass = localStorage.getItem('ap_frame_class') || localUser.equippedFrameClass;
                const localFrameUrl = localStorage.getItem('ap_frame_url') || localUser.equippedFrameUrl;
                const localBanner = localStorage.getItem('ap_equipped_banner') || localUser.equippedBanner;
                const localColor = localStorage.getItem('ap_equipped_color') || localStorage.getItem('ap_name_color') || localUser.equippedColor;
                const localBadge = localStorage.getItem('ap_equipped_badge') || localUser.equippedBadge;
                const localCover = localStorage.getItem('ap_profile_cover') || localUser.profileCover;

                let needPush = false;
                const pushPayload = {};

                // 1. If server has avatar, apply to local device; if server has none but local does, push to cloud
                if (serverUser.avatar || serverUser.avatar_url) {
                    const srvAvatar = serverUser.avatar || serverUser.avatar_url;
                    if (userId) {
                        localStorage.setItem(`avatar_${userId}`, srvAvatar);
                        localStorage.setItem(`ap_avatar_${userId}`, srvAvatar);
                    }
                    localStorage.setItem('user_avatar', srvAvatar);
                    localStorage.setItem('ap_chosen_avatar', srvAvatar);
                } else if (localAvatar && localAvatar.length > 5 && !localAvatar.includes('android-chrome')) {
                    pushPayload.avatar = localAvatar;
                    pushPayload.avatar_url = localAvatar;
                    serverUser.avatar = localAvatar;
                    serverUser.avatar_url = localAvatar;
                    needPush = true;
                }
                // 2. Sync Equipped Frame (respect explicit 'frame_none' unequip on server unless local was just changed)
                if (!serverUser.equippedFrame && localFrame && localFrame !== 'frame_none' && localFrame !== 'none') {
                    pushPayload.equippedFrame = localFrame;
                    if (localFrameClass) pushPayload.equippedFrameClass = localFrameClass;
                    if (localFrameUrl) pushPayload.equippedFrameUrl = localFrameUrl;
                    serverUser.equippedFrame = localFrame;
                    needPush = true;
                }
                // 3. Sync Equipped Banner (respect explicit 'banner_default' unequip on server)
                if (!serverUser.equippedBanner && localBanner && localBanner !== 'banner_default') {
                    pushPayload.equippedBanner = localBanner;
                    serverUser.equippedBanner = localBanner;
                    needPush = true;
                }
                // 4. Sync Equipped Color (respect explicit 'color_default' unequip on server)
                if (!serverUser.equippedColor && localColor && localColor !== 'color_default') {
                    pushPayload.equippedColor = localColor;
                    serverUser.equippedColor = localColor;
                    needPush = true;
                }
                // 4.1 Protect fresh local Xu/XP earned within the last 15s from being overwritten by an older /auth/me response
                const lastXuChangeTs = Number(localStorage.getItem('ap_last_xu_change_ts') || 0);
                if (Date.now() - lastXuChangeTs < 15000) {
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
                // 5. If server has no cover but local has cover, push to cloud
                if (!serverUser.profileCover && localCover) {
                    pushPayload.profileCover = localCover;
                    needPush = true;
                }
                // 6. Sync Badge / Title
                if (serverUser.equippedBadge || serverUser.badge) {
                    const srvBadge = serverUser.equippedBadge || serverUser.badge;
                    localStorage.setItem('ap_equipped_badge', srvBadge);
                    localStorage.setItem('ap_equipped_title', srvBadge);
                } else if (localBadge && localBadge !== 'LV.15' && localBadge !== 'badge_default') {
                    pushPayload.equippedBadge = localBadge;
                    pushPayload.badge = localBadge;
                    serverUser.equippedBadge = localBadge;
                    serverUser.badge = localBadge;
                    needPush = true;
                }

                // 6.1 Protect freshly saved bio / gender / nameIcon / birthday within last 15s from stale /auth/me cache
                const lastProfileSaveTs = Number(localStorage.getItem('ap_last_profile_save_ts') || 0);
                if (Date.now() - lastProfileSaveTs < 15000) {
                    if (localUser.bio !== undefined && !serverUser.bio && localUser.bio) {
                        serverUser.bio = localUser.bio;
                        pushPayload.bio = localUser.bio;
                        needPush = true;
                    }
                    if (localUser.birthday && !serverUser.birthday) {
                        serverUser.birthday = localUser.birthday;
                        pushPayload.birthday = localUser.birthday;
                        needPush = true;
                    }
                    if (localUser.gender && serverUser.gender !== localUser.gender) {
                        serverUser.gender = localUser.gender;
                        pushPayload.gender = localUser.gender;
                        needPush = true;
                    }
                    if (localUser.nameIcon !== undefined && serverUser.nameIcon !== localUser.nameIcon) {
                        serverUser.nameIcon = localUser.nameIcon;
                        serverUser.name_icon = localUser.nameIcon;
                        pushPayload.nameIcon = localUser.nameIcon;
                        pushPayload.name_icon = localUser.nameIcon;
                        needPush = true;
                    }
                } else if (!serverUser.bio && localUser.bio && localUser.bio.trim()) {
                    // Nếu thiết bị cũ đang có bio chưa đẩy lên server, tự động đồng bộ 1 lần
                    serverUser.bio = localUser.bio.trim();
                    pushPayload.bio = serverUser.bio;
                    needPush = true;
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

                // 7. Merged Watch History
                const localHistStr = localStorage.getItem('cinestream_watch_history');
                const localHist = localHistStr ? JSON.parse(localHistStr) : [];
                const srvSlugs = new Set((serverUser.watchHistory || []).map(h => h && h.slug));
                const newLocalMovies = localHist.filter(h => h && h.slug && !srvSlugs.has(h.slug));
                const mergedHist = mergeHistory(localHist, serverUser.watchHistory);
                if (newLocalMovies.length > 0) {
                    pushPayload.watchHistory = mergedHist;
                    needPush = true;
                }
                serverUser.watchHistory = mergedHist;

                // 8. Merged Favorites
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

                // 9. Merged Inventory & Owned Items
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

                // 10. Daily Streak & Missions sync (STRICT DATE CHECK)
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

                // Update local storage with merged user data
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
        }
    }

    // Save user to localStorage
    saveUser(user) {
        if (!user) return;
        localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(user));
        this.currentUser = user;

        // Clean up legacy large cookie if still present
        this.eraseCookie(STORAGE_KEYS.USER);

        // Sync arrays back to local storage WITHOUT wiping non-empty local data with empty server defaults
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
        // Đồng bộ XP & Level & Streak vào localStorage
        if (user.xp != null) {
            localStorage.setItem('cinestream_xp', String(user.xp));
        }
        if (user.level != null) {
            localStorage.setItem('cinestream_level', String(user.level));
        }
        // Đồng bộ Streak thông minh (không ghi đè ngày hợp lệ bằng chuỗi rỗng)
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
        if (user.missionsData || user.missions_data) {
            localStorage.setItem('ap_daily_missions', JSON.stringify(user.missionsData || user.missions_data));
        }

        // ĐỒNG BỘ TOÀN DIỆN AVATAR & TRANG TRÍ (Frames, Banners, Name Color, Profile Cover)
        const userId = user.id || user._id || user.email;
        const avatar = user.avatar || user.avatar_url;
        if (avatar) {
            if (userId) localStorage.setItem(`avatar_${userId}`, avatar);
            localStorage.setItem('user_avatar', avatar);
        }
        const frameClass = user.equippedFrameClass || user.equipped_frame_class;
        if (frameClass) localStorage.setItem('ap_frame_class', frameClass);

        const frameId = user.equippedFrame || user.equipped_frame;
        if (frameId) {
            localStorage.setItem('ap_frame_id', frameId);
            localStorage.setItem('ap_equipped_frame', frameId);
            if (frameId === 'frame_none' || frameId === 'none') {
                localStorage.removeItem('ap_frame_url');
                localStorage.removeItem('ap_equipped_frame_url');
                localStorage.removeItem('ap_frame_class');
            }
        }
        let frameUrl = (frameId === 'frame_none' || frameId === 'none') ? '' : (user.equippedFrameUrl || user.equipped_frame_url);
        if (!frameUrl && frameId && frameId !== 'frame_none' && frameId !== 'none') {
            if (typeof window.resolveFrameUrl === 'function') {
                frameUrl = window.resolveFrameUrl(frameId);
            } else if (window.DISCORD_FRAMES_MAP && window.DISCORD_FRAMES_MAP[frameId]) {
                frameUrl = window.DISCORD_FRAMES_MAP[frameId];
            }
            if (frameUrl) {
                user.equippedFrameUrl = frameUrl;
            }
        }
        if (frameUrl) {
            localStorage.setItem('ap_frame_url', frameUrl);
            localStorage.setItem('ap_equipped_frame_url', frameUrl);
        }

        const banner = user.equippedBanner || user.equipped_banner;
        if (banner) localStorage.setItem('ap_equipped_banner', banner);

        const color = user.equippedColor || user.equipped_color;
        if (color) {
            localStorage.setItem('ap_name_color', color);
            localStorage.setItem('ap_equipped_color', color);
        }

        const badge = user.equippedBadge || user.equipped_badge || user.badge;
        if (badge) {
            localStorage.setItem('ap_equipped_badge', badge);
            localStorage.setItem('ap_equipped_title', badge);
        }

        if (typeof user.bio === 'string') {
            localStorage.setItem('user_bio', user.bio);
        }
        if (user.gender) {
            localStorage.setItem('ap_user_gender', user.gender);
        }
        const nameIcon = user.nameIcon !== undefined ? user.nameIcon : user.name_icon;
        if (nameIcon !== undefined) {
            localStorage.setItem('ap_user_name_icon', String(nameIcon || ''));
        }

        const cover = user.profileCover || user.profile_cover;
        if (cover) localStorage.setItem('ap_profile_cover', cover);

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
        if (this.useBackend) {
            try {
                console.log('📝 Registering via backend:', email);
                const response = await fetch(`${this.backendURL}/auth/register`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email, password, name, phone, rememberMe, gender, nameIcon, avatar: chosenAvatar })
                });

                const data = await response.json();
                console.log('📊 Backend response:', data);

                if (data.success) {
                    this._tokenExpired = false;
                    this.saveUser(data.user);
                    if (data.token) this.saveToken(data.token, data.expiresIn || '30d');
                    if (data.refresh_token) {
                        try { localStorage.setItem('cinestream_refresh_token', data.refresh_token); } catch (e) { }
                    }
                    this.saveRememberMe(rememberMe);
                    this.startTokenRefresh();
                    console.log('✅ Registration successful');
                    return { success: true, user: data.user };
                }
                console.log('❌ Registration failed:', data.message);
                return { success: false, message: data.message };
            } catch (error) {
                console.warn('⚠️ Backend not reachable, using local fallback mode for offline/demo register');
                const fallbackUser = {
                    id: 'user_' + Date.now(),
                    name: name || (email ? email.split('@')[0] : 'mayman1'),
                    email: email || 'demo@aphim.com',
                    role: 'user',
                    xu: 20,
                    coins: 20,
                    avatar: '',
                    equippedFrame: 'frame_none',
                    equippedColor: 'color_default',
                    equippedBanner: 'banner_default'
                };
                this.saveUser(fallbackUser);
                this.saveToken('demo_token_' + Date.now(), '30d');
                this.saveRememberMe(rememberMe);
                return { success: true, user: fallbackUser };
            }
        }

        const fallbackUser = {
            id: 'user_' + Date.now(),
            name: name || (email ? email.split('@')[0] : 'mayman1'),
            email: email || 'demo@aphim.com',
            role: 'user',
            xu: 20,
            coins: 20,
            avatar: '',
            equippedFrame: 'frame_none',
            equippedColor: 'color_default',
            equippedBanner: 'banner_default'
        };
        this.saveUser(fallbackUser);
        this.saveToken('demo_token_' + Date.now(), '30d');
        return { success: true, user: fallbackUser };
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

                const data = await response.json();
                console.log('📊 Backend response:', data);

                if (data.success) {
                    this._tokenExpired = false;
                    this.saveUser(data.user);
                    this.saveToken(data.token, data.expiresIn);
                    if (data.refresh_token) {
                        try { localStorage.setItem('cinestream_refresh_token', data.refresh_token); } catch (e) { }
                    }
                    this.saveRememberMe(rememberMe);
                    this.startTokenRefresh();
                    console.log('✅ Login successful, token saved with expiry:', data.expiresIn);

                    // Force background sync profile from server to guarantee fresh cloud metadata (frames, banners, xu, xp)
                    this.syncProfile(true);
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
                console.log('❌ Login failed:', data.message);
                return { success: false, message: data.message };
            } catch (error) {
                console.warn('⚠️ Backend not reachable, using local fallback mode for offline/demo login');
                const fallbackUser = {
                    id: 'user_' + Date.now(),
                    name: (email ? email.split('@')[0] : 'mayman1'),
                    email: email || 'demo@aphim.com',
                    role: 'user',
                    avatar: '',
                    equippedFrame: 'frame_none',
                    equippedColor: 'color_default',
                    equippedBanner: 'banner_default'
                };
                this.saveUser(fallbackUser);
                this.saveToken('demo_token_' + Date.now(), '30d');
                this.saveRememberMe(rememberMe);
                return { success: true, user: fallbackUser };
            }
        }

        const fallbackUser = {
            id: 'user_' + Date.now(),
            name: (email ? email.split('@')[0] : 'mayman1'),
            email: email || 'demo@aphim.com',
            role: 'user',
            avatar: '',
            equippedFrame: 'frame_none',
            equippedColor: 'color_default',
            equippedBanner: 'banner_default'
        };
        this.saveUser(fallbackUser);
        this.saveToken('demo_token_' + Date.now(), '30d');
        return { success: true, user: fallbackUser };
    }

    // Logout
    logout() {
        this.stopTokenRefresh();

        // 1. Thoroughly wipe all authentication and user state from localStorage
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
            'user_bio',
            'ap_last_profile_save_ts',
            'cinestream_remember_me',
            'cinestream_subscription',
            'cinestream_payment_history',
            'cinestream_notifications',
            'A Phim_user',
            'user',
            'aphim_user_cache',
            'ap_last_user_sync',
            'ap_chosen_avatar',
            'ap_frame_id',
            'ap_frame_url',
            'ap_frame_class',
            'ap_profile_cover',
            'user_avatar',
            'ap_user_items',
            'ap_equipped_frame',
            'ap_equipped_frame_url',
            'ap_equipped_banner',
            'ap_equipped_color',
            'ap_equipped_badge',
            'ap_equipped_title',
            'ap_user_gender',
            'ap_user_name_icon',
            'ap_name_color',
            'cinestream_xu',
            'cinestream_watch_history',
            'cinestream_watch_progress',
            'cinestream_playlists',
            'ap_daily_streak'
        ];

        keysToRemove.forEach(k => {
            try { localStorage.removeItem(k); } catch (e) { }
        });

        // Clear dynamic keys with prefixes
        try {
            const allKeys = Object.keys(localStorage);
            allKeys.forEach(k => {
                if (k.startsWith('ap_notifs_') || k.startsWith('avatar_') || k.startsWith('ep_') || k.startsWith('cinestream_last_tab_') || k.startsWith('ap_equipped_')) {
                    localStorage.removeItem(k);
                }
            });
        } catch (e) { }

        // 2. Wipe corresponding cookies
        this.eraseCookie(STORAGE_KEYS.TOKEN);
        this.eraseCookie(STORAGE_KEYS.USER);
        this.eraseCookie('cinestream_token');
        this.eraseCookie('cinestream_user');
        this.eraseCookie('token');
        this.eraseCookie('user');

        this.currentUser = null;

        // Reset profile banner aura
        if (typeof window.applyProfileBannerAura === 'function') {
            try { window.applyProfileBannerAura('banner_default'); } catch (e) { }
        }

        // 3. Thông báo cho các module khác (premium-ad-blocker, mobile-menu, realtime-sync, etc.)
        try {
            window.dispatchEvent(new CustomEvent('auth:logout'));
        } catch (e) { }

        // 4. Update UI to unauthenticated Guest mode immediately
        if (typeof window.updateUserUI === 'function') {
            try { window.updateUserUI(); } catch (e) { }
        }
        if (typeof window.updateMobileMenuUser === 'function') {
            try { window.updateMobileMenuUser(); } catch (e) { }
        }

        // 5. If on member-only pages (/profile, /tai-khoan, /admin), redirect to Home ('/')
        // Otherwise reload current page to reflect clean unauthenticated guest UI
        const currentPath = (window.location.pathname || '').toLowerCase();
        if (currentPath.startsWith('/profile') || currentPath.startsWith('/tai-khoan') || currentPath.startsWith('/admin')) {
            window.location.href = '/';
        } else {
            window.location.reload();
        }
    }

    // Silent logout when token is expired without page reload
    logoutSilently() {
        this.stopTokenRefresh();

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
            'user_bio',
            'ap_last_profile_save_ts',
            'cinestream_remember_me',
            'cinestream_subscription',
            'cinestream_payment_history',
            'cinestream_notifications',
            'A Phim_user',
            'user',
            'aphim_user_cache',
            'ap_last_user_sync',
            'ap_chosen_avatar',
            'ap_frame_id',
            'ap_frame_url',
            'ap_frame_class',
            'ap_profile_cover',
            'user_avatar',
            'ap_user_items',
            'ap_equipped_frame',
            'ap_equipped_frame_url',
            'ap_equipped_banner',
            'ap_equipped_color',
            'ap_equipped_badge',
            'ap_equipped_title',
            'ap_user_gender',
            'ap_user_name_icon',
            'ap_name_color',
            'cinestream_xu',
            'cinestream_watch_history',
            'cinestream_watch_progress',
            'cinestream_playlists',
            'ap_daily_streak'
        ];

        keysToRemove.forEach(k => {
            try { localStorage.removeItem(k); } catch (e) { }
        });

        try {
            const allKeys = Object.keys(localStorage);
            allKeys.forEach(k => {
                if (k.startsWith('ap_notifs_') || k.startsWith('avatar_') || k.startsWith('ep_') || k.startsWith('cinestream_last_tab_') || k.startsWith('ap_equipped_')) {
                    localStorage.removeItem(k);
                }
            });
        } catch (e) { }

        this.eraseCookie(STORAGE_KEYS.TOKEN);
        this.eraseCookie(STORAGE_KEYS.USER);
        this.eraseCookie('cinestream_token');
        this.eraseCookie('cinestream_user');
        this.eraseCookie('token');
        this.eraseCookie('user');

        this.currentUser = null;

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

    // Check if logged in
    isLoggedIn() {
        const u = this.getCurrentUser();
        const t = localStorage.getItem(STORAGE_KEYS.TOKEN);
        return !!(u && (t || u.id || u.email));
    }

    // Get current user
    getCurrentUser() {
        this.currentUser = this.loadUser();
        return this.currentUser;
    }

    // Update profile
    async updateProfile(updates) {
        if (!this.currentUser) this.currentUser = this.loadUser();
        if (!this.currentUser) return { success: false, message: 'Chưa đăng nhập' };

        if (updates && (updates.bio !== undefined || updates.gender !== undefined || updates.nameIcon !== undefined || updates.name_icon !== undefined || updates.birthday !== undefined || updates.name !== undefined || updates.phone !== undefined)) {
            try { localStorage.setItem('ap_last_profile_save_ts', String(Date.now())); } catch (e) { }
        }

        let token = localStorage.getItem(STORAGE_KEYS.TOKEN);
        if (!token || token.startsWith('demo_') || token.startsWith('mock-') || token.startsWith('token_') || (this.currentUser && this.currentUser.email === 'testuser@aphim.vn')) {
            const updated = { ...this.currentUser, ...updates };
            this.currentUser = updated;
            this.saveUser(updated);
            if (typeof window.updateUserUI === 'function') {
                try { window.updateUserUI(); } catch (e) { }
            }
            return { success: true, user: updated };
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

                // Tự động làm mới Supabase JWT bằng refresh_token nếu access_token đã hết hạn sau 1 giờ
                if (response.status === 401 && localStorage.getItem('cinestream_refresh_token')) {
                    const refreshed = await this.refreshToken();
                    if (refreshed) {
                        token = localStorage.getItem(STORAGE_KEYS.TOKEN);
                        response = await doPut(token);
                    }
                }

                if (response.status === 401) {
                    this._tokenExpired = true;
                    const updated = { ...this.currentUser, ...updates };
                    this.currentUser = updated;
                    this.saveUser(updated);
                    if (typeof window.updateUserUI === 'function') {
                        try { window.updateUserUI(); } catch (e) { }
                    }
                    return {
                        success: false,
                        tokenExpired: true,
                        savedLocalOnly: true,
                        user: updated,
                        message: 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại để lưu vĩnh viễn lên tài khoản!'
                    };
                }

                const data = await response.json();
                if (data.success) {
                    this._tokenExpired = false;
                    const updatedUser = data.data || data.user;
                    this.saveUser(updatedUser);
                    if (typeof window.updateUserUI === 'function') {
                        try { window.updateUserUI(); } catch (e) { }
                    }
                    try {
                        if (typeof BroadcastChannel !== 'undefined') {
                            const bc = new BroadcastChannel('aphim_cloud_sync_bus');
                            bc.postMessage({ type: 'cloud_data_synced', userId: updatedUser.id, timestamp: Date.now() });
                            bc.close();
                        }
                    } catch (e) { }
                    try {
                        window.dispatchEvent(new CustomEvent('auth:profileUpdated', { detail: updatedUser }));
                    } catch (e) { }
                    return { success: true, user: updatedUser };
                }
                return { success: false, message: data.message };
            } catch (error) {
                const updated = { ...this.currentUser, ...updates };
                this.currentUser = updated;
                this.saveUser(updated);
                if (typeof window.updateUserUI === 'function') {
                    try { window.updateUserUI(); } catch (e) { }
                }
                return { success: false, savedLocalOnly: true, user: updated, message: 'Không thể kết nối máy chủ để đồng bộ.' };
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
            return { success: true, user: users[index] };
        }
        return { success: false, message: 'Không tìm thấy người dùng' };
    }

    // Change password
    async changePassword(oldPassword, newPassword) {
        if (!this.currentUser) return { success: false, message: 'Chưa đăng nhập' };

        if (this.useBackend) {
            try {
                const token = localStorage.getItem(STORAGE_KEYS.TOKEN);
                const response = await fetch(`${this.backendURL}/auth/updatepassword`, {
                    method: 'PUT',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${token}`
                    },
                    body: JSON.stringify({ currentPassword: oldPassword, newPassword })
                });

                const data = await response.json();
                if (data.success) {
                    if (data.token) this.saveToken(data.token);
                    return { success: true };
                }
                return { success: false, message: data.message };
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

    saveToken(token, expiresIn = '30d') {
        localStorage.setItem(STORAGE_KEYS.TOKEN, token);

        // Calculate expiry timestamp
        const expiryMs = this.parseExpiry(expiresIn);
        const expiryTimestamp = Date.now() + expiryMs;
        localStorage.setItem(STORAGE_KEYS.TOKEN_EXPIRY, expiryTimestamp.toString());

        // Save backup token to persistent cookie
        const days = Math.ceil(expiryMs / (24 * 60 * 60 * 1000));
        this.setCookie(STORAGE_KEYS.TOKEN, token, days);
    }

    saveRememberMe(rememberMe) {
        localStorage.setItem(STORAGE_KEYS.REMEMBER_ME, rememberMe ? 'true' : 'false');
    }

    getRememberMe() {
        return localStorage.getItem(STORAGE_KEYS.REMEMBER_ME) === 'true';
    }

    parseExpiry(expiresIn) {
        // Parse expiry string like "30d", "90d", "7d" to milliseconds
        const match = expiresIn.match(/^(\d+)([dhms])$/);
        if (!match) return 30 * 24 * 60 * 60 * 1000; // Default 30 days

        const value = parseInt(match[1]);
        const unit = match[2];

        switch (unit) {
            case 'd': return value * 24 * 60 * 60 * 1000;
            case 'h': return value * 60 * 60 * 1000;
            case 'm': return value * 60 * 1000;
            case 's': return value * 1000;
            default: return 30 * 24 * 60 * 60 * 1000;
        }
    }

    getTokenExpiry() {
        const expiry = localStorage.getItem(STORAGE_KEYS.TOKEN_EXPIRY);
        return expiry ? parseInt(expiry) : null;
    }

    isTokenExpiringSoon() {
        const expiry = this.getTokenExpiry();
        if (!expiry) return true;

        // Refresh if token expires in less than 7 days
        const sevenDays = 7 * 24 * 60 * 60 * 1000;
        return (expiry - Date.now()) < sevenDays;
    }

    async refreshToken() {
        // Don't refresh if not logged in or no token
        if (!this.isLoggedIn()) {
            console.log('⏭️ Skip token refresh - not logged in');
            return false;
        }

        const token = localStorage.getItem(STORAGE_KEYS.TOKEN);
        if (!token || token.startsWith('demo_token_') || (this.currentUser && this.currentUser.email === 'testuser@aphim.vn')) {
            console.log('⏭️ Skip token refresh - demo token or test account');
            return true;
        }

        try {
            const rememberMe = this.getRememberMe();
            const refreshTokenVal = localStorage.getItem('cinestream_refresh_token');
            if (!refreshTokenVal) {
                return false;
            }

            console.log('🔄 Refreshing Supabase session token...');

            const response = await fetch(`${this.backendURL}/auth/refresh`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({ refresh_token: refreshTokenVal, rememberMe })
            });

            if (response.status === 401 || response.status === 400) {
                console.warn('⚠️ Refresh token expired or invalid');
                this._tokenExpired = true;
                return false;
            }

            const data = await response.json();

            if (data.success && data.token) {
                this._tokenExpired = false;
                this.saveToken(data.token, data.expiresIn || '30d');
                if (data.refresh_token) {
                    try { localStorage.setItem('cinestream_refresh_token', data.refresh_token); } catch (e) { }
                }
                console.log('✅ Token refreshed successfully');
                return true;
            } else {
                console.warn('⚠️ Token refresh failed:', data.message);
                return false;
            }
        } catch (error) {
            console.error('❌ Token refresh error:', error);
            return false;
        }
    }

    startTokenRefresh() {
        // Clear any existing interval
        this.stopTokenRefresh();

        // Don't start refresh if not logged in
        if (!this.isLoggedIn()) {
            console.log('⏭️ Skip token refresh setup - not logged in');
            return;
        }

        // Check token expiry every 6 hours
        this.refreshInterval = setInterval(async () => {
            if (this.isLoggedIn() && this.isTokenExpiringSoon()) {
                console.log('⏰ Token expiring soon, refreshing...');
                await this.refreshToken();
            }
        }, 6 * 60 * 60 * 1000); // 6 hours

        // Also check immediately on startup (after 5 seconds)
        setTimeout(async () => {
            if (this.isLoggedIn() && this.isTokenExpiringSoon()) {
                console.log('⏰ Token expiring soon on startup, refreshing...');
                await this.refreshToken();
            }
        }, 5000); // 5 seconds after startup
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
