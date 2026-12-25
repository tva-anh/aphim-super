/**
 * A PHIM - Firebase Comments Service v4
 * Giữ nguyên Input Box chuẩn ban đầu + Nâng cấp Giao diện bình luận phía dưới
 */

(function () {
    'use strict';

    // Firebase Project MỚI: aphim-super-new
    const COMMENTS_CONFIG = {
        apiKey           : "AIzaSyBoB2gTGuPAVy_HyYv4j3b7NU9rbTVQmno",
        authDomain       : "aphim-super-new.firebaseapp.com",
        projectId        : "aphim-super-new",
        storageBucket    : "aphim-super-new.firebasestorage.app",
        messagingSenderId: "276319755678",
        appId            : "1:276319755678:web:4d74442ea51112e6e4ca8f",
        measurementId    : "G-WX2RYSDNPC"
    };

    const COMMENTS_APP_NAME = 'aphim-comments';
    const COMMENT_LIMIT = 200;

    const AVATAR_COLORS = [
        '#f59e0b','#10b981','#3b82f6','#ef4444','#8b5cf6',
        '#f97316','#06b6d4','#ec4899','#84cc16','#6366f1'
    ];

    const AVATAR_LIST = [
        "https://i.ex-cdn.com/giadinhmoi.vn/files/content/2024/12/13/470107535_1156674079362932_3220600486106282952_n-0953.jpg",
        "https://hoanghamobile.com/tin-tuc/wp-content/uploads/2024/07/anh-son-tung-2.jpg",
        "https://cdn2.fptshop.com.vn/unsafe/800x0/anh_lisa_6_d83ab4e404.jpg",
        "https://img.tripi.vn/cdn-cgi/image/width=700,height=700/https://gcs.tripi.vn/public-tripi/tripi-feed/img/482756agE/anh-mo-ta.png",
        "https://tophinhanh.net/wp-content/uploads/2023/12/anh-kim-jisoo-cute-1.jpg",
        "https://i.pinimg.com/736x/3c/d7/24/3cd724dd754d0b42bd6599efe18ceff0.jpg"
    ];

    function getAvatarColor(name) {
        let hash = 0;
        for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
        return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
    }

    function timeAgo(ts) {
        if (!ts) return '';
        const date = ts.toDate ? ts.toDate() : new Date(ts);
        const diff = Math.floor((new Date() - date) / 1000);
        if (diff < 60)     return 'vừa xong';
        if (diff < 3600)   return `${Math.floor(diff / 60)} phút trước`;
        if (diff < 86400)  return `${Math.floor(diff / 3600)} giờ trước`;
        if (diff < 604800) return `${Math.floor(diff / 86400)} ngày trước`;
        return date.toLocaleDateString('vi-VN');
    }

    function sanitize(str) {
        if (typeof str !== 'string') return '';
        const d = document.createElement('div');
        d.textContent = str;
        return d.innerHTML;
    }

    // Lấy thông tin tập phim tự động
    function getEpisodeInfo() {
        try {
            const activeEp = document.querySelector('#episode-list a.active, .episode-btn.active, .server-btn.active');
            if (activeEp) {
                let epText = activeEp.textContent.trim();
                if (/^\d+$/.test(epText)) epText = `Tập ${epText}`;
                return `P.1 - ${epText}`;
            }
        } catch(e) {}
        return '';
    }

    function getCurrentUser() {
        try {
            if (typeof authService !== 'undefined' && authService.isLoggedIn()) {
                const u = authService.getCurrentUser();
                if (u) return u;
            }
        } catch (e) {}
        try {
            const uStr = localStorage.getItem('cinestream_user')
                || localStorage.getItem('A Phim_user')
                || localStorage.getItem('user');
            if (uStr) return JSON.parse(uStr);
        } catch (e) {}
        return null;
    }

    // ── API SERVICE (Replaced Firebase) ──────────────────────────────────────────────
    const API_URL = (typeof API_CONFIG !== 'undefined' && API_CONFIG.BACKEND_URL) 
        ? API_CONFIG.BACKEND_URL 
        : '/api';

    function getUserToken() {
        if (typeof STORAGE_KEYS !== 'undefined') {
            return localStorage.getItem(STORAGE_KEYS.TOKEN) || sessionStorage.getItem(STORAGE_KEYS.TOKEN) || localStorage.getItem('cinestream_token');
        }
        return localStorage.getItem('cinestream_token')
            || localStorage.getItem('A Phim_token')
            || sessionStorage.getItem('cinestream_token')
            || sessionStorage.getItem('A Phim_token');
    }

    // ── STORED REACTIONS (Guest & Logged User Reactions Persistence) ──
    function getStoredReactions(slug) {
        try {
            const str = localStorage.getItem('ap_reactions_' + (slug || 'main'));
            return str ? JSON.parse(str) : {};
        } catch(e) { return {}; }
    }

    function saveStoredReaction(slug, commentId, reactionType, userKey) {
        try {
            const stored = getStoredReactions(slug);
            if (!stored[commentId]) stored[commentId] = {};
            
            for (const type of Object.keys(stored[commentId])) {
                if (Array.isArray(stored[commentId][type])) {
                    stored[commentId][type] = stored[commentId][type].filter(u => u !== userKey);
                    if (stored[commentId][type].length === 0) delete stored[commentId][type];
                }
            }
            
            if (reactionType) {
                if (!stored[commentId][reactionType]) stored[commentId][reactionType] = [];
                if (!stored[commentId][reactionType].includes(userKey)) {
                    stored[commentId][reactionType].push(userKey);
                }
            }
            localStorage.setItem('ap_reactions_' + (slug || 'main'), JSON.stringify(stored));
        } catch(e) {}
    }

    class APIComments {
        constructor() {
            this.ready = true;
            this._onReady = [];
            this.currentSlug = null;
            this.pollInterval = null;
            this.eventSource = null;
            this._bc = null;
            this._lastServerList = [];
            this._syncingLocalIds = new Set();
            this._retryAttempts = new Map();
            this._refetchPending = false;
            this._sseObserver = null;
            this._sseWanted = false;
            this._ssePausedForHidden = false;
            this._sseHiddenTimer = null;
            this._sseRetryTimer = null;
            this._sseVisibilityHandler = null;
            this._sseInitFn = null;
            this._sseInteractCleanup = null;
        }

        _closeEventSource() {
            if (this._sseRetryTimer) {
                clearTimeout(this._sseRetryTimer);
                this._sseRetryTimer = null;
            }
            if (this.eventSource) {
                try { this.eventSource.close(); } catch(e) {}
                this.eventSource = null;
            }
        }

        _cleanupSseLifecycle() {
            if (this._sseObserver) {
                try { this._sseObserver.disconnect(); } catch(e) {}
                this._sseObserver = null;
            }
            if (this._sseInteractCleanup) {
                try { this._sseInteractCleanup(); } catch(e) {}
                this._sseInteractCleanup = null;
            }
            if (this._sseHiddenTimer) {
                clearTimeout(this._sseHiddenTimer);
                this._sseHiddenTimer = null;
            }
            if (this._sseVisibilityHandler) {
                document.removeEventListener('visibilitychange', this._sseVisibilityHandler);
                this._sseVisibilityHandler = null;
            }
            this._ssePausedForHidden = false;
        }

        ensureSSE() {
            if (typeof this._sseInitFn === 'function') {
                this._sseInitFn();
            }
        }

        _notifySynced(payload) {
            const now = Date.now();
            try { localStorage.setItem('ap_comments_dirty_at', String(now)); } catch (e) {}
            try {
                if (typeof BroadcastChannel !== 'undefined') {
                    const bc = new BroadcastChannel('ap_movie_comments');
                    bc.postMessage(Object.assign({ synced: true, timestamp: now }, payload || {}));
                    bc.close();
                }
            } catch (e) {}
        }

        onReady(fn) { fn(); }

        async getMovieIdFromSlug(slug) {
            return slug;
        }

        _buildAndEmit(slug, serverList, cb) {
            const localKey = 'ap_local_comments_' + (slug || 'main');
            let localList = [];
            try {
                const localStr = localStorage.getItem(localKey);
                localList = localStr ? JSON.parse(localStr).map(item => ({ ...item, timestamp: new Date(item.timestamp) })) : [];
            } catch (e) { localList = []; }

            const combinedMap = new Map();
            (serverList || []).forEach(c => combinedMap.set(c.id, c));
            localList.forEach(c => {
                if (!combinedMap.has(c.id)) {
                    const isDupe = (serverList || []).some(s =>
                        s.email === c.email && s.text === c.text && Math.abs(new Date(s.timestamp) - new Date(c.timestamp)) < 20000
                    );
                    if (!isDupe) combinedMap.set(c.id, c);
                }
            });

            const rawList = Array.from(combinedMap.values());
            const commentMap = {};
            const topLevelComments = [];
            rawList.forEach(c => {
                commentMap[c.id] = { ...c, replies: c.replies ? [...c.replies] : [] };
            });
            rawList.forEach(c => {
                if (c.parentId && commentMap[c.parentId]) {
                    commentMap[c.parentId].replies.push(commentMap[c.id]);
                } else if (!c.parentId) {
                    topLevelComments.push(commentMap[c.id]);
                }
            });

            topLevelComments.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

            const storedReactions = getStoredReactions(slug);
            const user = getCurrentUser();
            const uKey = user ? (user.email || user.id || user._id) : (localStorage.getItem('ap_guest_react_id') || '');

            function applyReactions(c) {
                if (!c.reactions) {
                    c.reactions = {};
                    if (c.likedBy && Array.isArray(c.likedBy)) c.reactions.like = Array.from(c.likedBy);
                }
                if (storedReactions[c.id]) {
                    for (const [rType, uList] of Object.entries(storedReactions[c.id])) {
                        if (!c.reactions[rType]) c.reactions[rType] = [];
                        if (Array.isArray(uList)) {
                            uList.forEach(u => { if (!c.reactions[rType].includes(u)) c.reactions[rType].push(u); });
                        }
                    }
                }
                c.userReaction = null;
                if (uKey) {
                    for (const [rType, uList] of Object.entries(c.reactions)) {
                        if (Array.isArray(uList) && uList.includes(uKey)) { c.userReaction = rType; break; }
                    }
                }
                if (c.replies && Array.isArray(c.replies)) c.replies.forEach(applyReactions);
            }

            topLevelComments.forEach(applyReactions);
            let totalCount = topLevelComments.length;
            topLevelComments.forEach(tc => { if (tc.replies) totalCount += tc.replies.length; });

            if (typeof cb === 'function') {
                cb({ comments: topLevelComments, count: totalCount });
            }
        }

        async add(slug, { name, text, isSpoiler, parentId, userEmail, avatarUrl }) {
            text = (text || '').trim();
            if (text.length < 1)    return { ok: false, msg: 'Vui lòng nhập nội dung bình luận!' };
            if (text.length > 1000) return { ok: false, msg: 'Tối đa 1000 ký tự!' };
            
            const user = getCurrentUser();
            if (!user) return { ok: false, msg: 'Vui lòng đăng nhập để bình luận!' };

            this.ensureSSE();

            const userFrameInfo = typeof getEquippedFrameInfo === 'function' ? getEquippedFrameInfo(user) : { type: 'none', value: '' };
            const rawUserFrameId = (user.equippedFrame !== undefined ? user.equippedFrame : user.equipped_frame) || '';
            const payloadEquippedFrame = userFrameInfo.type === 'none'
                ? 'frame_none'
                : (rawUserFrameId || (userFrameInfo.type === 'class' ? userFrameInfo.value : ''));
            const payloadFrameUrl = userFrameInfo.type === 'url' ? userFrameInfo.value : '';
            const payloadFrameClass = userFrameInfo.type === 'class' ? userFrameInfo.value : '';
            const userId = user.id || user._id || user.email || '';
            const userAva = avatarUrl || user.avatar || user.avatar_url || user.avatarUrl || (typeof avatarService !== 'undefined' ? avatarService.getAvatar(userId) : null) || localStorage.getItem('user_avatar') || localStorage.getItem('ap_chosen_avatar') || '';
            const userBadge = typeof getEquippedBadge === 'function' ? getEquippedBadge(user) : (user.equippedBadge || user.equipped_badge || user.badge || localStorage.getItem('ap_equipped_badge') || (user.role === 'admin' ? 'ADMIN TOP 1' : (user.isVip ? 'VIP PRO' : 'LV.' + (user.level || 15))));
            
            const localId = 'local-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
            const commentPayload = {
                id: localId,
                movieSlug: slug,
                movieId: window.currentMovie ? window.currentMovie._id : slug,
                content: text,
                isSpoiler: !!isSpoiler,
                parentId: parentId || null,
                episodeInfo: getEpisodeInfo(),
                user: {
                    id: userId,
                    displayName: user.displayName || user.name || name || 'Người dùng',
                    name: user.displayName || user.name || name || 'Người dùng',
                    email: user.email || userEmail || '',
                    avatarUrl: userAva,
                    avatar: userAva,
                    equippedFrame: payloadEquippedFrame,
                    equippedFrameUrl: payloadFrameUrl,
                    equippedFrameClass: payloadFrameClass,
                    equippedColor: typeof getEquippedColorId === 'function' ? getEquippedColorId(user) : (user.equippedColor || user.equipped_color || localStorage.getItem('ap_equipped_color') || 'color_default'),
                    gender: typeof getUserGender === 'function' ? getUserGender(user) : (user.gender || localStorage.getItem('ap_user_gender') || ''),
                    nameIcon: typeof getUserNameIcon === 'function' ? getUserNameIcon(user) : (user.nameIcon !== undefined ? user.nameIcon : (user.name_icon !== undefined ? user.name_icon : (localStorage.getItem('ap_user_name_icon') || ''))),
                    role: user.role || 'user',
                    level: user.level || 15,
                    badge: userBadge,
                    equippedBadge: userBadge
                }
            };

            // Save comment locally for instantaneous 0ms optimistic render
            const localKey = 'ap_local_comments_' + (slug || 'main');
            let localList = [];
            try {
                const existingLocalStr = localStorage.getItem(localKey);
                localList = existingLocalStr ? JSON.parse(existingLocalStr) : [];
            } catch (e) { localList = []; }
            
            const optimisticComment = {
                id: localId,
                userId: userId,
                name: commentPayload.user.displayName,
                email: commentPayload.user.email,
                text: text,
                color: getAvatarColor(commentPayload.user.name || 'U'),
                avatarUrl: userAva,
                equippedFrame: commentPayload.user.equippedFrame,
                equippedFrameUrl: commentPayload.user.equippedFrameUrl,
                equippedFrameClass: commentPayload.user.equippedFrameClass,
                equippedColor: commentPayload.user.equippedColor,
                gender: commentPayload.user.gender,
                nameIcon: commentPayload.user.nameIcon,
                userRole: commentPayload.user.role,
                level: commentPayload.user.level,
                badge: commentPayload.user.badge,
                equippedBadge: commentPayload.user.equippedBadge,
                timestamp: new Date(),
                isSpoiler: !!isSpoiler,
                parentId: parentId || null,
                episodeInfo: commentPayload.episodeInfo,
                likedBy: [],
                dislikedBy: []
            };

            localList.push(optimisticComment);
            try { localStorage.setItem(localKey, JSON.stringify(localList)); } catch (e) {}

            // ⚡ Render INSTANTLY (< 2ms) without waiting for network roundtrip!
            if (this._lastCb) {
                this._buildAndEmit(slug, this._lastServerList, this._lastCb);
            }

            // Gamification hook: Progress comment mission & increment total user comments
            try {
                if (window.GamificationCore && typeof window.GamificationCore.progressDailyMission === 'function') {
                    window.GamificationCore.progressDailyMission('comment', 1);
                    let cCount = Number(localStorage.getItem('ap_user_comment_count') || 0) + 1;
                    localStorage.setItem('ap_user_comment_count', cCount);
                }
            } catch(e) {}

            // Mark dirty immediately so fast back-navigation to Home triggers a fresh hub fetch
            try { localStorage.setItem('ap_comments_dirty_at', String(Date.now())); } catch(e) {}

            // Send to Realtime Backend Database asynchronously in background (deduped via _syncingLocalIds)
            const token = getUserToken();
            this._syncingLocalIds.add(localId);
            fetch(`${API_URL}/comments`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(token ? { 'Authorization': `Bearer ${token}` } : {})
                },
                body: JSON.stringify(commentPayload)
            }).then(r => r.json()).then(resData => {
                if (resData && resData.success && resData.data && resData.data._id) {
                    const savedId = String(resData.data._id);
                    try {
                        const freshLocal = JSON.parse(localStorage.getItem(localKey) || '[]');
                        const updatedLocal = freshLocal.map(item => item.id === localId ? { ...item, id: savedId } : item);
                        localStorage.setItem(localKey, JSON.stringify(updatedLocal));
                    } catch (e) {}
                    // Broadcast AFTER server DB save & cache invalidation so other tabs / Home get fresh data immediately
                    this._notifySynced({ type: 'new_comment', slug, commentId: savedId });
                    if (this._lastCb) this.fetchData(slug, this._lastCb);
                }
            }).catch(e => {
                console.warn('[Comments] Offline/fallback save used:', e.message);
            }).finally(() => {
                this._syncingLocalIds.delete(localId);
            });

            return { ok: true, id: localId };
        }

        async vote(slug, commentId, type, userEmail) {}

        async toggleSpoiler(slug, commentId, currentState) {}

        async fetchData(slug, cb) {
            if (!slug) return;
            if (this._isFetching && this._fetchingSlug === slug) {
                this._refetchPending = true;
                return;
            }
            this._isFetching = true;
            this._fetchingSlug = slug;
            this._refetchPending = false;
            let serverList = [];
            let serverOk = false;
            try {
                const res = await fetch(`${API_URL}/comments/movie/${encodeURIComponent(slug)}`, {
                    cache: 'no-store',
                    headers: { 'Cache-Control': 'no-cache' }
                }).catch(() => null);
                if (res && res.ok) {
                    const data = await res.json();
                    if (data && data.success && Array.isArray(data.data)) {
                        serverOk = true;
                        serverList = data.data.map(d => ({
                            id: String(d._id),
                            userId: d.user ? String(d.user.id || d.user._id || '') : '',
                            name: d.user ? (d.user.displayName || d.user.name) : 'Thành viên',
                            email: d.user ? d.user.email : '',
                            text: d.content,
                            color: getAvatarColor(d.user ? (d.user.name || 'U') : 'U'),
                            avatarUrl: d.user ? (d.user.avatarUrl || d.user.avatar || d.user.avatar_url || '') : '',
                            equippedFrame: d.user ? (d.user.equippedFrame !== undefined ? d.user.equippedFrame : (d.user.equipped_frame || '')) : '',
                            equippedFrameUrl: d.user ? (d.user.equippedFrameUrl || d.user.equipped_frame_url || '') : '',
                            equippedFrameClass: d.user ? (d.user.equippedFrameClass || d.user.equipped_frame_class || '') : '',
                            equippedColor: d.user ? (d.user.equippedColor || d.user.equipped_color || 'color_default') : 'color_default',
                            gender: d.user ? (d.user.gender || '') : '',
                            nameIcon: d.user ? (d.user.nameIcon !== undefined ? d.user.nameIcon : (d.user.name_icon || '')) : '',
                            userRole: d.user ? (d.user.role || 'user') : 'user',
                            level: d.user ? (d.user.level || 15) : 15,
                            badge: d.user ? (d.user.equippedBadge || d.user.equipped_badge || d.user.badge || (d.user.role === 'admin' ? 'ADMIN TOP 1' : (d.user.isVip ? 'VIP PRO' : 'LV.' + (d.user.level || 15)))) : '',
                            timestamp: new Date(d.createdAt || Date.now()),
                            isSpoiler: d.isSpoiler || false,
                            parentId: d.parent || d.parentId || null, 
                            episodeInfo: d.episodeInfo || '',
                            reactions: d.reactions || {},
                            likedBy: d.likes || [],
                            dislikedBy: []
                        }));
                    }
                }
            } catch(e) {}
            finally {
                this._isFetching = false;
            }

            // Store latest server list for instant 0ms optimistic merges (keep previous list on transient network error)
            if (serverOk) {
                this._lastServerList = serverList;
            } else if (this._lastServerList && this._lastServerList.length > 0) {
                serverList = this._lastServerList;
            }

            // Load local user added comments & prune already-synced MongoDB IDs so Admin-hidden/deleted comments never resurrect
            const localKey = 'ap_local_comments_' + (slug || 'main');
            let localList = [];
            try {
                const localStr = localStorage.getItem(localKey);
                const parsed = localStr ? JSON.parse(localStr) : [];
                if (serverOk && Array.isArray(parsed) && parsed.length > 0) {
                    const serverIdSet = new Set(serverList.map(s => String(s.id)));
                    const cleaned = parsed.filter(item => {
                        const idStr = String(item && item.id || '');
                        if (!idStr) return false;
                        // Already persisted in MongoDB (24-hex ObjectId) -> server is now source of truth
                        if (/^[a-f0-9]{24}$/i.test(idStr)) return false;
                        if (serverIdSet.has(idStr)) return false;
                        // Matched an already-synced server comment -> safe to drop local copy
                        const isDupe = serverList.some(s =>
                            s.email === item.email && s.text === item.text &&
                            Math.abs(new Date(s.timestamp) - new Date(item.timestamp)) < 20000
                        );
                        return !isDupe;
                    });
                    if (cleaned.length !== parsed.length) {
                        if (cleaned.length > 0) localStorage.setItem(localKey, JSON.stringify(cleaned));
                        else localStorage.removeItem(localKey);
                    }
                    localList = cleaned.map(item => ({ ...item, timestamp: new Date(item.timestamp) }));
                } else {
                    localList = Array.isArray(parsed) ? parsed.map(item => ({ ...item, timestamp: new Date(item.timestamp) })) : [];
                }
            } catch (e) { localList = []; }

            // Auto-push any pending offline local comments to MongoDB Atlas (capped at max 5 attempts per localId!)
            if (localList.length > 0) {
                const MAX_OFFLINE_RETRIES = 5;
                const unsynced = localList.filter(item => {
                    const idStr = String(item.id || '');
                    if (!idStr.startsWith('local-') || this._syncingLocalIds.has(idStr)) return false;
                    const attempts = Math.max(Number(item._retryAttempts || 0), this._retryAttempts.get(idStr) || 0);
                    return attempts < MAX_OFFLINE_RETRIES;
                });
                if (unsynced.length > 0) {
                    unsynced.forEach(async (unsyncedItem) => {
                        const origId = unsyncedItem.id;
                        const prevAttempts = Math.max(Number(unsyncedItem._retryAttempts || 0), this._retryAttempts.get(origId) || 0);
                        if (prevAttempts >= MAX_OFFLINE_RETRIES) return;
                        const nextAttempts = prevAttempts + 1;
                        this._retryAttempts.set(origId, nextAttempts);
                        this._syncingLocalIds.add(origId);
                        let syncedOk = false;
                        try {
                            const token = (window.authService && typeof window.authService.getToken === 'function')
                                ? window.authService.getToken()
                                : getUserToken();
                            const res = await fetch(`${API_URL}/comments`, {
                                method: 'POST',
                                headers: {
                                    'Content-Type': 'application/json',
                                    ...(token ? { 'Authorization': `Bearer ${token}` } : {})
                                },
                                body: JSON.stringify({
                                    movieSlug: slug,
                                    movieId: window.currentMovie ? window.currentMovie._id : slug,
                                    content: unsyncedItem.text,
                                    isSpoiler: !!unsyncedItem.isSpoiler,
                                    parentId: unsyncedItem.parentId || null,
                                    episodeInfo: unsyncedItem.episodeInfo || '',
                                    user: {
                                        id: unsyncedItem.userId || '',
                                        displayName: unsyncedItem.name || 'Người dùng',
                                        name: unsyncedItem.name || 'Người dùng',
                                        email: unsyncedItem.email || '',
                                        avatarUrl: unsyncedItem.avatarUrl || '',
                                        avatar: unsyncedItem.avatarUrl || '',
                                        equippedFrame: unsyncedItem.equippedFrame || '',
                                        equippedFrameUrl: unsyncedItem.equippedFrameUrl || '',
                                        equippedFrameClass: unsyncedItem.equippedFrameClass || '',
                                        equippedColor: unsyncedItem.equippedColor || 'color_default',
                                        gender: unsyncedItem.gender || '',
                                        nameIcon: unsyncedItem.nameIcon || '',
                                        role: unsyncedItem.userRole || 'user',
                                        level: unsyncedItem.level || 15,
                                        badge: unsyncedItem.badge || '',
                                        equippedBadge: unsyncedItem.equippedBadge || unsyncedItem.badge || ''
                                    }
                                })
                            });
                            const data = await res.json();
                            if (data && data.success && data.data && data.data._id) {
                                syncedOk = true;
                                this._retryAttempts.delete(origId);
                                const syncedId = String(data.data._id);
                                try {
                                    const fresh = JSON.parse(localStorage.getItem(localKey) || '[]');
                                    const updated = fresh.map(x => x.id === origId ? { ...x, id: syncedId } : x);
                                    localStorage.setItem(localKey, JSON.stringify(updated));
                                } catch (err) {}
                                this._notifySynced({ type: 'new_comment', slug, commentId: syncedId });
                            }
                        } catch(e) {}
                        finally {
                            if (!syncedOk) {
                                try {
                                    const fresh = JSON.parse(localStorage.getItem(localKey) || '[]');
                                    const updated = fresh.map(x => x.id === origId ? { ...x, _retryAttempts: nextAttempts } : x);
                                    localStorage.setItem(localKey, JSON.stringify(updated));
                                } catch (err) {}
                            }
                            this._syncingLocalIds.delete(origId);
                        }
                    });
                }
            }

            this._buildAndEmit(slug, serverList, cb);

            // Flush a queued refresh if an SSE event or post-save arrived while this fetch was in flight
            if (this._refetchPending && this.currentSlug === slug) {
                this._refetchPending = false;
                setTimeout(() => this.fetchData(slug, cb), 60);
            }
        }

        listen(slug, cb) {
            this.currentSlug = slug;
            this._lastCb = cb;
            this.fetchData(slug, cb);

            // Clean up any previous SSE stream / observers / timers before attaching for this slug
            this._cleanupSseLifecycle();
            this._closeEventSource();
            this._sseWanted = false;
            this._sseInitFn = null;
            
            // 1. Realtime Server-Sent Events (SSE) Stream (Lazy viewport init + hidden tab disconnect)
            if (typeof EventSource !== 'undefined') {
                const connectSSE = () => {
                    if (this.currentSlug !== slug || document.hidden || this.eventSource) return;
                    if (this._sseRetryTimer) {
                        clearTimeout(this._sseRetryTimer);
                        this._sseRetryTimer = null;
                    }
                    try {
                        this.eventSource = new EventSource(`/api/comments/stream/${encodeURIComponent(slug)}`);
                        this.eventSource.addEventListener('new_comment', () => {
                            this.fetchData(slug, cb);
                        });
                        this.eventSource.addEventListener('reaction_updated', () => {
                            this.fetchData(slug, cb);
                        });
                        this.eventSource.addEventListener('comment_deleted', () => {
                            this.fetchData(slug, cb);
                        });
                        let consecutiveErrors = 0;
                        this.eventSource.addEventListener('connected', () => {
                            consecutiveErrors = 0;
                        });
                        this.eventSource.onopen = () => {
                            consecutiveErrors = 0;
                        };
                        this.eventSource.onerror = () => {
                            consecutiveErrors++;
                            if (consecutiveErrors >= 3) {
                                this._closeEventSource();
                                if (!document.hidden && this.currentSlug === slug && this._sseWanted) {
                                    this._sseRetryTimer = setTimeout(() => {
                                        this._sseRetryTimer = null;
                                        if (this.currentSlug === slug && this._sseWanted && !document.hidden) {
                                            connectSSE();
                                        }
                                    }, 15000);
                                }
                            }
                        };
                    } catch(e) {
                        console.warn('[CommentsSSE] Stream init warning:', e);
                    }
                };

                const startSSE = () => {
                    if (this.currentSlug !== slug) return;
                    this._sseWanted = true;
                    if (this._sseObserver) {
                        try { this._sseObserver.disconnect(); } catch(e) {}
                        this._sseObserver = null;
                    }
                    if (this._sseInteractCleanup) {
                        try { this._sseInteractCleanup(); } catch(e) {}
                        this._sseInteractCleanup = null;
                    }
                    if (!document.hidden && !this.eventSource && !this._sseRetryTimer) {
                        connectSSE();
                    }
                };

                this._sseInitFn = startSSE;

                this._sseVisibilityHandler = () => {
                    if (this.currentSlug !== slug) return;
                    if (document.hidden) {
                        if (this._sseHiddenTimer) clearTimeout(this._sseHiddenTimer);
                        this._sseHiddenTimer = setTimeout(() => {
                            this._sseHiddenTimer = null;
                            if (document.hidden && this.currentSlug === slug && this.eventSource) {
                                this._closeEventSource();
                                this._ssePausedForHidden = true;
                            }
                        }, 30000);
                    } else {
                        if (this._sseHiddenTimer) {
                            clearTimeout(this._sseHiddenTimer);
                            this._sseHiddenTimer = null;
                        }
                        if (this._ssePausedForHidden) {
                            this._ssePausedForHidden = false;
                            this.fetchData(slug, cb);
                            if (this._sseWanted) connectSSE();
                        } else if (this._sseWanted && !this.eventSource && !this._sseRetryTimer) {
                            connectSSE();
                        }
                    }
                };
                document.addEventListener('visibilitychange', this._sseVisibilityHandler);

                const commentsSection = document.getElementById('comments-section');
                if (typeof IntersectionObserver !== 'undefined' && commentsSection) {
                    const onInteract = () => startSSE();
                    commentsSection.addEventListener('pointerdown', onInteract, { once: true, passive: true });
                    commentsSection.addEventListener('focusin', onInteract, { once: true });
                    commentsSection.addEventListener('keydown', onInteract, { once: true });
                    this._sseInteractCleanup = () => {
                        commentsSection.removeEventListener('pointerdown', onInteract);
                        commentsSection.removeEventListener('focusin', onInteract);
                        commentsSection.removeEventListener('keydown', onInteract);
                    };

                    this._sseObserver = new IntersectionObserver(
                        (entries) => {
                            for (let i = 0; i < entries.length; i++) {
                                if (entries[i].isIntersecting) {
                                    startSSE();
                                    return;
                                }
                            }
                        },
                        { rootMargin: '300px' }
                    );
                    this._sseObserver.observe(commentsSection);
                } else {
                    if (document.readyState === 'complete') {
                        setTimeout(startSSE, 100);
                    } else {
                        window.addEventListener('load', () => setTimeout(startSSE, 100), { once: true });
                    }
                }
            }

            // 2. Cross-tab Broadcast Channel
            if (typeof BroadcastChannel !== 'undefined') {
                if (this._bc) {
                    try { this._bc.close(); } catch(e) {}
                }
                try {
                    this._bc = new BroadcastChannel('ap_movie_comments');
                    this._bc.onmessage = (e) => {
                        if (e.data && e.data.slug === slug) {
                            this.fetchData(slug, cb);
                        }
                    };
                } catch(e) {}
            }

            // 3. Relaxed fallback poll (every 90s) — skipped when SSE is OPEN or tab is hidden
            if (this.pollInterval) clearInterval(this.pollInterval);
            this.pollInterval = setInterval(() => {
                if (document.hidden) return;
                const sseOpen = Boolean(
                    typeof EventSource !== 'undefined' &&
                    this.eventSource &&
                    this.eventSource.readyState === EventSource.OPEN
                );
                if (sseOpen) return;
                this.fetchData(slug, cb);
            }, 90000);
        }

        stopListen() { 
            this._cleanupSseLifecycle();
            this._closeEventSource();
            this._sseWanted = false;
            this._sseInitFn = null;
            if (this._bc) {
                try { this._bc.close(); } catch(e) {}
                this._bc = null;
            }
            if (this.pollInterval) {
                clearInterval(this.pollInterval);
                this.pollInterval = null;
            }
        }
    }

    if(!window.firebaseComments) {
        window.firebaseComments = new APIComments();
    }

    // ════════════════════════════════════════════════════════════════════
    // ── UI CONTROLLER ─────────────────────────────────────────────────
    function injectStyles() {
        if (document.getElementById('ap-cmt-css-v4')) return;
        const s = document.createElement('style');
        s.id = 'ap-cmt-css-v4';
        s.textContent = `
        /* ── Wrapper ── */
        .ap-cmt-wrapper { margin-top:0; }

        /* ── BOX CHƯA ĐĂNG NHẬP (LẤY LẠI GIAO DIỆN CŨ) ── */
        .ap-cmt-guest {
            padding: 24px 20px; text-align: center;
            background: rgba(255,255,255,0.03); border: 1px dashed rgba(255,255,255,0.12);
            border-radius: 16px; margin-bottom: 14px;
        }
        .ap-guest-icon { font-size: 48px; margin-bottom: 12px; color: rgba(255,255,255,0.3); }
        .ap-cmt-guest h4 { font-size: 16px; font-weight: 700; color: #fff; margin-bottom: 8px; }
        .ap-cmt-guest p { font-size: 13px; color: #9ca3af; margin-bottom: 20px; }
        .ap-guest-btns { display:flex; gap:10px; justify-content:center; flex-wrap:wrap; }
        .ap-btn-login {
            display:inline-flex; align-items:center; gap:6px;
            padding: 10px 24px; border-radius: 24px;
            background: #fcd576; color: #1a1200;
            font-weight: 700; font-size: 14px; text-decoration: none; transition: background 0.2s; border:none; cursor:pointer;
        }
        .ap-btn-login:hover { background: #e0b84e; }
        .ap-btn-register {
            display:inline-flex; align-items:center; gap:6px;
            padding: 10px 24px; border-radius: 24px;
            background: rgba(255,255,255,0.08); color: #fff;
            font-weight: 600; font-size: 14px; text-decoration: none; border: 1px solid rgba(255,255,255,0.15);
            transition: background 0.2s; cursor:pointer;
        }
        .ap-btn-register:hover { background: rgba(255,255,255,0.14); }

        /* ── BOX ĐÃ ĐĂNG NHẬP (LẤY LẠI GIAO DIỆN CŨ ĐẸP) ── */
        .ap-cmt-form-logged {
            background: rgba(30, 33, 42, 0.85); 
            border: 1px solid rgba(255, 255, 255, 0.05); 
            border-radius: 20px; 
            overflow: hidden; 
            transition: all 0.3s ease; 
            margin-bottom: 14px;
            box-shadow: 0 8px 32px rgba(0, 0, 0, 0.15);
            backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
        }
        .ap-cmt-form-logged:focus-within { 
            border-color: rgba(252, 213, 118, 0.3); 
            box-shadow: 0 8px 32px rgba(252, 213, 118, 0.05);
        }
        .ap-form-user-bar {
            display: flex; align-items: center; gap: 10px; padding: 14px 18px 4px 18px;
            background: transparent; border-bottom: none;
        }
        .ap-form-user-ava {
            width: 32px; height: 32px; border-radius: 50%;
            display: flex; align-items: center; justify-content: center;
            font-weight: 700; font-size: 13px; color: #fff; flex-shrink:0;
            position: relative; overflow: visible;
        }
        .ap-form-user-name { font-size: 13px; font-weight: 600; color: #fff; }
        .ap-form-user-badge {
            font-size: 11px; color: #10b981; font-weight:500;
            background: rgba(16,185,129,0.12); padding: 2px 8px; border-radius: 12px;
        }
        .ap-form-logout-btn {
            margin-left: auto; font-size: 11px; color: #6b7280;
            background: none; border: none; cursor: pointer;
            padding: 4px 8px; border-radius: 8px; transition: color 0.2s;
        }
        .ap-form-logout-btn:hover { color: #ef4444; }

        .ap-cmt-textarea {
            width: 100%; box-sizing: border-box !important; background: transparent; border: none; outline: none;
            color: #e5e7eb; font-size: 14px; line-height: 1.6;
            padding: 10px 18px; resize: none; font-family: inherit;
            box-sizing: border-box; min-height: 60px; max-height: 160px;
            -webkit-appearance: none; box-shadow: none !important; border-radius: 0;
            overflow-y: auto;
        }
        .ap-cmt-textarea::placeholder { color: #6b7280; font-weight: 400; }

        .ap-form-footer-wrap {
            display: flex; flex-direction: column;
            background: rgba(0, 0, 0, 0.15); /* Seamless slight contrast */
            padding: 12px 18px;
            border-top: 1px solid rgba(255,255,255,0.03);
        }

        .ap-form-footer { flex-wrap: wrap; gap: 8px;
            display: flex; align-items: center; justify-content: space-between;
            padding: 0; border-top: none;
        }
        
        /* Chuyển Slider UI (Spoiler Toggle) của cũ */
        .ap-spoiler-row {
            display: flex; align-items: center; gap: 10px; padding: 0 0 12px 0; border-top: none;
        }
        .ap-toggle-wrap { display: flex; align-items: center; gap: 8px; cursor: pointer; user-select: none; }
        .ap-toggle { position: relative; width: 36px; height: 20px; flex-shrink: 0; }
        .ap-toggle input { opacity: 0; width: 0; height: 0; position: absolute; }
        .ap-toggle-track { position: absolute; inset: 0; background: #4b5563; border-radius: 20px; transition: background 0.25s; }
        .ap-toggle input:checked + .ap-toggle-track { background: #fcd576; }
        .ap-toggle-thumb {
            position: absolute; left: 3px; top: 3px; width: 14px; height: 14px; 
            border-radius: 50%; background: #fff; transition: transform 0.25s; pointer-events: none;
        }
        .ap-toggle input:checked ~ .ap-toggle-thumb { transform: translateX(16px); }
        .ap-spoiler-label { font-size: 13px; color: #9ca3af; }
        .ap-spoiler-label.active { color: #fcd576; font-weight: 600; }

        .ap-char-count { font-size: 11px; color: #6b7280; transition: color 0.15s ease; }
        .ap-send-btn {
            white-space: nowrap; flex-shrink: 0;
            display: inline-flex; align-items: center; justify-content: center; gap: 6px;
            padding: 7px 16px; border-radius: 999px;
            background: linear-gradient(135deg, #fcd576 0%, #f59e0b 100%);
            color: #1a1000;
            font-weight: 800; font-size: 13px; border: none;
            box-shadow: 0 4px 14px rgba(245, 158, 11, 0.32);
            cursor: pointer; transition: transform 0.16s ease, box-shadow 0.16s ease, opacity 0.16s ease, background 0.16s ease;
        }
        .ap-send-btn svg { width: 14px; height: 14px; fill: currentColor; flex-shrink: 0; transition: transform 0.16s ease; }
        .ap-send-btn:not(:disabled):hover {
            transform: translateY(-1px);
            box-shadow: 0 6px 18px rgba(245, 158, 11, 0.42);
        }
        .ap-send-btn:not(:disabled):hover svg { transform: translateX(1.5px); }
        .ap-send-btn:not(:disabled):active { transform: scale(0.96); }
        .ap-send-btn:disabled {
            background: rgba(148, 163, 184, 0.16);
            color: #64748b;
            box-shadow: none;
            opacity: 0.72;
            cursor: not-allowed;
            transform: none;
        }
        html.light-mode .ap-send-btn {
            background: linear-gradient(135deg, #f59e0b 0%, #d97706 100%) !important;
            color: #ffffff !important;
            box-shadow: 0 4px 12px rgba(217, 119, 6, 0.28) !important;
        }
        html.light-mode .ap-send-btn:disabled {
            background: #f1ece2 !important;
            color: #a8a29e !important;
            box-shadow: none !important;
            opacity: 0.9 !important;
        }
        .ap-send-hint {
            font-size: 11px;
            color: #64748b;
            user-select: none;
        }
        html.light-mode .ap-send-hint { color: #a8a29e !important; }
        @media (max-width: 768px) { .ap-send-hint { display: none !important; } }
        
        /* ── MODERN EMOJI & GIF PICKER (PORTALED FIXED SHEET ON MOBILE / VIEWPORT-CLAMPED POPOVER ON DESKTOP) ── */
        .ap-emoji-select { position: relative; display: inline-flex; align-items: center; }
        .ap-btn-emoji-trigger {
            display: inline-flex; align-items: center; gap: 6px; padding: 5px 11px; border-radius: 20px;
            background: rgba(255, 255, 255, 0.06); border: 1px solid rgba(255, 255, 255, 0.12);
            color: #fcd576; font-size: 13px; font-weight: 700; cursor: pointer; transition: background-color 0.18s ease, border-color 0.18s ease, transform 0.14s ease;
            user-select: none; -webkit-user-select: none; touch-action: manipulation !important; -webkit-tap-highlight-color: transparent;
        }
        .ap-btn-emoji-trigger > *,
        .ap-emoji-tab-btn > * {
            pointer-events: none !important;
            touch-action: manipulation !important;
        }
        @media (hover: hover) {
            .ap-btn-emoji-trigger:hover {
                background: rgba(252, 213, 118, 0.15); border-color: rgba(252, 213, 118, 0.4);
                transform: translateY(-1px);
            }
        }
        .ap-btn-emoji-trigger:active { transform: scale(0.96); }

        #ap-emoji-mobile-backdrop {
            position: fixed !important; inset: 0 !important; z-index: 100024 !important;
            background: rgba(8, 10, 18, 0.24);
            opacity: 0; visibility: hidden; pointer-events: none;
            transition: opacity 0.18s ease, visibility 0.18s ease;
            touch-action: none !important;
        }
        #ap-emoji-mobile-backdrop.show {
            opacity: 1 !important; visibility: visible !important; pointer-events: auto !important;
        }
        html.light-mode #ap-emoji-mobile-backdrop {
            background: rgba(34, 27, 19, 0.14) !important;
        }

        .ap-emoji-popover {
            position: fixed !important;
            z-index: 100025 !important;
            width: 332px !important; max-width: calc(100vw - 24px) !important;
            background: #141724;
            border: 1px solid rgba(255, 255, 255, 0.14); border-radius: 18px;
            padding: 12px 12px 12px 12px;
            box-shadow: 0 18px 48px rgba(0, 0, 0, 0.72), 0 0 0 1px rgba(255, 255, 255, 0.04);
            opacity: 0; visibility: hidden;
            transform: translate3d(0, 8px, 0) scale(0.97);
            transition: opacity 0.16s ease, transform 0.18s cubic-bezier(0.22, 1, 0.36, 1), visibility 0.16s ease;
            box-sizing: border-box !important;
            pointer-events: none;
            overscroll-behavior: contain !important;
            touch-action: manipulation !important;
            -webkit-tap-highlight-color: transparent;
            user-select: none; -webkit-user-select: none;
            font-family: 'Be Vietnam Pro', 'Inter', system-ui, -apple-system, sans-serif !important;
        }
        .ap-emoji-popover *,
        .ap-emoji-popover .ap-emoji-body-stage,
        .ap-emoji-popover .ap-emoji-grid,
        .ap-emoji-popover .ap-gif-grid {
            touch-action: manipulation !important;
            -webkit-tap-highlight-color: transparent !important;
        }
        .ap-emoji-popover.show {
            opacity: 1 !important; visibility: visible !important;
            transform: translate3d(0, 0, 0) scale(1) !important;
            pointer-events: auto !important;
        }

        /* Mobile Bottom Sheet Mode: Locked rock-solid at bottom, zero drift, zero off-screen projection */
        .ap-emoji-popover.is-mobile-sheet {
            left: 0 !important; right: 0 !important; bottom: 0 !important; top: auto !important;
            width: 100% !important; max-width: 100vw !important;
            border-radius: 22px 22px 0 0 !important;
            border-left: none !important; border-right: none !important; border-bottom: none !important;
            padding: 8px 14px calc(14px + env(safe-area-inset-bottom, 0px)) 14px !important;
            box-shadow: 0 -12px 42px rgba(0, 0, 0, 0.55) !important;
            transform: translate3d(0, 24px, 0);
            transition: transform 0.18s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.15s ease, visibility 0.15s ease;
        }
        .ap-emoji-popover.is-mobile-sheet.show {
            transform: translate3d(0, 0, 0) !important;
            opacity: 1 !important; visibility: visible !important;
            pointer-events: auto !important;
        }

        .ap-emoji-sheet-handle {
            display: none;
            width: 36px; height: 4px; border-radius: 999px;
            background: rgba(148, 163, 184, 0.35);
            margin: 0 auto 10px auto;
        }
        .ap-emoji-popover.is-mobile-sheet .ap-emoji-sheet-handle { display: block; }

        .ap-emoji-header-bar {
            display: flex; align-items: center; justify-content: space-between; gap: 8px;
            margin-bottom: 10px; padding-bottom: 8px;
            border-bottom: 1px solid rgba(148, 163, 184, 0.16);
        }
        .ap-emoji-tabs {
            display: inline-flex; align-items: center; gap: 6px;
        }
        .ap-emoji-tab-btn {
            display: inline-flex; align-items: center; gap: 5px;
            padding: 5px 11px; border-radius: 999px;
            background: rgba(255, 255, 255, 0.06); border: 1px solid rgba(255, 255, 255, 0.08);
            color: #94a3b8; font-size: 12px; font-weight: 700; cursor: pointer;
            touch-action: manipulation !important; -webkit-tap-highlight-color: transparent;
            transition: background-color 0.14s ease, color 0.14s ease, border-color 0.14s ease;
        }
        .ap-emoji-tab-btn.active {
            background: rgba(252, 213, 118, 0.16); border-color: rgba(252, 213, 118, 0.42);
            color: #fcd576;
        }
        .ap-emoji-close-btn {
            padding: 5px 12px; border-radius: 999px;
            background: rgba(255, 255, 255, 0.07); border: none;
            color: #cbd5e1; font-size: 12px; font-weight: 700; cursor: pointer;
            touch-action: manipulation !important; -webkit-tap-highlight-color: transparent;
            transition: background-color 0.14s ease, color 0.14s ease;
        }
        .ap-emoji-close-btn:active { background: rgba(255, 255, 255, 0.14); color: #ffffff; }

        /* Fixed-height body so switching Biểu cảm <-> GIF never changes sheet height */
        .ap-emoji-body-stage {
            height: 224px;
            overflow-y: auto;
            overscroll-behavior: contain;
            -webkit-overflow-scrolling: touch;
            scrollbar-width: none;
            -ms-overflow-style: none;
        }
        .ap-emoji-body-stage::-webkit-scrollbar { display: none !important; width: 0 !important; }

        .ap-emoji-grid {
            display: grid;
            grid-template-columns: repeat(7, 1fr);
            gap: 8px 4px;
            justify-items: center;
            align-content: start;
        }
        .ap-emoji-item {
            display: flex; align-items: center; justify-content: center;
            width: 40px; height: 40px; border-radius: 12px;
            cursor: pointer; background: transparent !important; border: none !important; padding: 0 !important;
            user-select: none; -webkit-user-select: none;
            touch-action: manipulation !important; -webkit-tap-highlight-color: transparent;
            transition: transform 0.14s ease, background-color 0.12s ease;
        }
        .ap-emoji-popover.is-mobile-sheet .ap-emoji-item {
            width: 44px; height: 44px;
        }
        @media (hover: hover) {
            .ap-emoji-item:hover {
                background: rgba(255, 255, 255, 0.12) !important;
                transform: scale(1.22);
                z-index: 5;
            }
        }
        .ap-emoji-item:active {
            transform: scale(0.88);
            background: rgba(252, 213, 118, 0.18) !important;
        }
        .ap-emoji-item img {
            width: 28px !important; height: 28px !important;
            object-fit: contain !important; pointer-events: none; display: block;
        }
        .ap-emoji-popover.is-mobile-sheet .ap-emoji-item img {
            width: 30px !important; height: 30px !important;
        }

        /* GIF Grid inside fixed stage */
        .ap-gif-grid {
            display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px;
            padding-bottom: 4px;
        }
        .ap-gif-item {
            border-radius: 10px; overflow: hidden; cursor: pointer;
            border: 1.5px solid rgba(255, 255, 255, 0.08);
            transition: border-color 0.15s ease, transform 0.14s ease;
            aspect-ratio: 16/10; background: #0f121d;
            touch-action: manipulation !important; -webkit-tap-highlight-color: transparent;
        }
        .ap-gif-item img { width: 100%; height: 100%; object-fit: cover; display: block; pointer-events: none; }
        @media (hover: hover) {
            .ap-gif-item:hover { border-color: #fcd576; transform: scale(1.03); }
        }
        .ap-gif-item:active { border-color: #fcd576; transform: scale(0.97); }

        /* Light Mode Overrides for Emoji & GIF Sheet/Popover */
        html.light-mode .ap-emoji-popover {
            background: #faf7f2 !important; border-color: #e4dccd !important;
            box-shadow: 0 18px 46px rgba(46, 36, 22, 0.22) !important;
        }
        html.light-mode .ap-emoji-popover.is-mobile-sheet {
            box-shadow: 0 -10px 36px rgba(46, 36, 22, 0.18) !important;
        }
        html.light-mode .ap-emoji-sheet-handle { background: #d6cebf !important; }
        html.light-mode .ap-emoji-header-bar { border-bottom-color: #eae2d5 !important; }
        html.light-mode .ap-emoji-tab-btn {
            background: #f1eadf !important; border-color: #e4dccd !important; color: #6b6359 !important;
        }
        html.light-mode .ap-emoji-tab-btn.active {
            background: #fef3c7 !important; border-color: #f3d18d !important; color: #b45309 !important;
        }
        html.light-mode .ap-emoji-close-btn {
            background: #efe8dc !important; color: #57534e !important;
        }
        html.light-mode .ap-emoji-close-btn:active {
            background: #e4dbcb !important; color: #1c1917 !important;
        }
        @media (hover: hover) {
            html.light-mode .ap-emoji-item:hover { background: #efe8dc !important; }
        }
        html.light-mode .ap-emoji-item:active { background: #fde68a !important; }
        html.light-mode .ap-gif-item { background: #ebe5d8 !important; border-color: #e2d9c9 !important; }
        html.light-mode .ap-btn-emoji-trigger {
            background: #f8fafc !important; border-color: #cbd5e1 !important; color: #d97706 !important;
        }
        @media (hover: hover) {
            html.light-mode .ap-btn-emoji-trigger:hover {
                background: #f1f5f9 !important; border-color: #d97706 !important;
            }
        }

        /* Attached GIF Live Preview in Input Box */
        .ap-attached-gif-wrap {
            position: relative; width: fit-content; max-width: 220px;
            margin: 10px 0 6px 0; border-radius: 12px; overflow: hidden;
            border: 1.5px solid rgba(252, 213, 118, 0.45);
            box-shadow: 0 4px 18px rgba(0,0,0,0.5); background: #0b0d14;
            animation: apGifFadeIn 0.25s cubic-bezier(0.16, 1, 0.3, 1);
        }
        @keyframes apGifFadeIn {
            from { opacity: 0; transform: scale(0.92) translateY(6px); }
            to { opacity: 1; transform: scale(1) translateY(0); }
        }
        .ap-gif-remove-btn {
            position: absolute; top: 6px; right: 6px;
            background: rgba(0,0,0,0.75); color: #ffffff;
            border: 1px solid rgba(255,255,255,0.3); border-radius: 50%;
            width: 24px; height: 24px; font-size: 11px; font-weight: 700; line-height: 1;
            cursor: pointer; display: flex; align-items: center; justify-content: center;
            backdrop-filter: blur(4px); transition: all 0.2s cubic-bezier(0.34, 1.56, 0.64, 1);
        }
        .ap-gif-remove-btn:hover {
            background: #ef4444; color: #ffffff; border-color: #ef4444; transform: scale(1.15);
        }


        /* ── GIAO DIỆN BÌNH LUẬN TRẢ LỜI ĐẸP & THANH LỊCH NHƯ TIKTOK/YOUTUBE ── */
        #comments-section {
            margin-top: 24px !important;
            margin-bottom: 16px !important;
            padding-bottom: 0 !important;
        }
        @media (min-width: 1024px) {
            #comments-section {
                margin-top: 32px !important;
                margin-bottom: 24px !important;
                padding-bottom: 0 !important;
            }
            /* Căn mép dưới khung bình luận trang /phim thẳng hàng tuyệt đối với mép dưới thẻ #10 bên cột trái */
            body.page-phim-detail #comments-section {
                margin-top: 24px !important;
                margin-bottom: 0 !important;
                flex: 1 1 auto !important;
                display: flex !important;
                flex-direction: column !important;
            }
            body.page-phim-detail .ap-cmt-wrapper {
                flex: 1 1 auto !important;
                display: flex !important;
                flex-direction: column !important;
                width: 100% !important;
            }
            body.page-phim-detail .ap-cmt-list {
                flex: 1 1 auto !important;
            }
            body.page-phim-detail .ap-cmt-empty-msg {
                flex: 0 0 auto !important;
                margin: auto !important;
            }
        }
        .ap-cmt-wrapper {
            margin-top: 0 !important;
            margin-bottom: 0 !important;
            padding: 0 !important;
        }
        .ap-cmt-input-container {
            margin-bottom: 16px !important;
        }
        .ap-cmt-textarea {
            min-height: 82px !important;
            padding: 12px 16px !important;
            padding-right: 65px !important;
            font-size: 14.5px !important;
            line-height: 1.55 !important;
        }
        @media (max-width: 1023px), (hover: none) and (pointer: coarse) {
            .ap-cmt-textarea,
            .ap-reply-form-container .ap-cmt-textarea,
            textarea#ap-input-main,
            textarea[id^="ap-input-"] {
                font-size: 16px !important;
                line-height: 1.5 !important;
                touch-action: manipulation !important;
            }
            .ap-cmt-textarea::placeholder {
                font-size: 14.5px !important;
            }
        }
        .ap-cmt-list { 
            display: flex; flex-direction: column; text-align: left; gap: 12px !important;
            width: 100% !important;
            max-width: 100% !important;
            min-height: 0 !important;
            max-height: none !important;
            overflow: visible !important;
            overflow-y: visible !important;
            padding: 18px 20px !important;
            background: rgba(24, 26, 36, 0.42) !important;
            border: 1px solid rgba(255, 255, 255, 0.08) !important;
            border-radius: 14px !important;
            box-shadow: none !important;
            box-sizing: border-box !important;
            touch-action: pan-y !important;
            overscroll-behavior: auto !important;
        }
        html.light-mode .ap-cmt-list, body.light-mode .ap-cmt-list {
            background: rgba(255, 255, 255, 0.68) !important;
            border: 1px solid #e6dfd3 !important;
            border-radius: 14px !important;
            box-shadow: 0 2px 10px rgba(78, 64, 45, 0.03) !important;
            max-height: none !important;
            overflow: visible !important;
            overflow-y: visible !important;
        }
        .ap-cmt-list::-webkit-scrollbar { width: 0 !important; height: 0 !important; display: none !important; }
        .ap-cmt-list::-webkit-scrollbar-track { display: none !important; background: transparent !important; }
        .ap-cmt-list::-webkit-scrollbar-thumb { display: none !important; background: transparent !important; }
        .ap-cmt-item { 
            display: flex; flex-direction: column; gap: 3px !important; padding: 4px 0 !important; 
            margin: 0 !important;
            background: transparent !important;
            border: none !important; border-radius: 0 !important;
            position:relative; align-items: flex-start; text-align: left;
            overflow: visible !important;
            width: 100%;
            box-sizing: border-box;
        }

        /* ── INLINE 3D ANIMATED EMOJI TRONG BÌNH LUẬN & NÚT ── */
        img.ap-inline-emoji {
            width: 22px !important;
            height: 22px !important;
            display: inline-block !important;
            vertical-align: -5px !important;
            margin: 0 2px !important;
            object-fit: contain !important;
            pointer-events: none;
            filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.15));
        }
        .ap-chip-emoji-img {
            width: 19px !important;
            height: 19px !important;
            display: inline-block !important;
            object-fit: contain !important;
            flex-shrink: 0 !important;
            filter: drop-shadow(0 2px 3px rgba(0, 0, 0, 0.18));
        }

        /* ── EMPTY STATE CHUYÊN NGHIỆP TỐI GIẢN (KHÔNG ICON RƯỜM RÀ, KHÔNG CHỮ GỢI Ý) ── */
        .ap-cmt-empty-msg {
            width: 100% !important;
            box-sizing: border-box !important;
            display: flex !important;
            flex-direction: column !important;
            align-items: center !important;
            justify-content: center !important;
            text-align: center !important;
            padding: 26px 16px !important;
            margin: 0 auto !important;
            border-radius: 12px !important;
            background: transparent !important;
            border: none !important;
            box-shadow: none !important;
            gap: 0 !important;
        }
        html.light-mode .ap-cmt-empty-msg,
        body.light-mode .ap-cmt-empty-msg {
            background: transparent !important;
            border: none !important;
            box-shadow: none !important;
        }
        .ap-cmt-empty-title {
            font-size: 13.5px;
            font-weight: 500;
            color: #94a3b8;
            margin: 0;
            line-height: 1.5;
            letter-spacing: 0.05px;
        }
        html.light-mode .ap-cmt-empty-title,
        body.light-mode .ap-cmt-empty-title {
            color: #78716c !important;
        }
        
        .ap-cmt-main-row {
            display: flex; gap: 8px; width: 100%; align-items: flex-start;
            overflow: visible !important;
        }
        
        /* ── Header Icon & Modern Pill Tab Switcher (Bình luận / Đánh giá) ── */
        .ap-cmt-icon-wrap {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: auto;
            height: auto;
            padding: 0;
            border: none;
            border-radius: 0;
            background: transparent !important;
            box-shadow: none !important;
            color: #fcd576;
            flex-shrink: 0;
        }
        .ap-cmt-icon {
            width: 17px;
            height: 17px;
            fill: none !important;
            stroke: currentColor !important;
            flex-shrink: 0;
        }
        .ap-cmt-tabs-wrap {
            display: inline-flex;
            align-items: center;
            gap: 2px;
            background: rgba(255, 255, 255, 0.05);
            border: 1px solid rgba(255, 255, 255, 0.09);
            border-radius: 9999px;
            padding: 3px;
            user-select: none;
        }
        .ap-cmt-tab-btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 5px;
            padding: 5px 13px;
            border-radius: 9999px;
            font-size: 12.5px;
            font-weight: 600;
            line-height: 1.2;
            background: transparent;
            color: #94a3b8;
            border: none;
            cursor: pointer;
            transition: all 0.2s cubic-bezier(0.22, 1, 0.36, 1);
            white-space: nowrap;
        }
        .ap-cmt-tab-btn svg {
            width: 13px;
            height: 13px;
            fill: none !important;
            stroke: currentColor !important;
            flex-shrink: 0;
            opacity: 0.78;
        }
        .ap-cmt-tab-btn:hover:not(.active) {
            color: #e2e8f0;
        }
        .ap-cmt-tab-btn.active {
            background: #ffffff;
            color: #0f172a;
            font-weight: 700;
            box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25);
        }
        .ap-cmt-tab-btn.active svg {
            opacity: 1;
            stroke: #d97706 !important;
        }
        .ap-cmt-title { color: #ffffff; }
        .ap-cmt-count { color: #94a3b8; }

        /* Light Mode Header Icon & Pill Tab Switcher Overrides */
        html.light-mode .ap-cmt-icon-wrap {
            background: transparent !important;
            border: none !important;
            box-shadow: none !important;
            color: #d97706 !important;
        }
        html.light-mode .ap-cmt-icon {
            fill: none !important;
            stroke: #d97706 !important;
            color: #d97706 !important;
        }
        html.light-mode .ap-cmt-tabs-wrap {
            background: #ece6dc !important;
            border: 1px solid rgba(180, 165, 145, 0.35) !important;
            border-radius: 9999px !important;
            padding: 3px !important;
            box-shadow: none !important;
        }
        html.light-mode .ap-cmt-tab-btn {
            color: #57534e !important;
            border-radius: 9999px !important;
        }
        html.light-mode .ap-cmt-tab-btn svg {
            fill: none !important;
            stroke: #78716c !important;
        }
        html.light-mode .ap-cmt-tab-btn.active {
            background: #ffffff !important;
            color: #1c1917 !important;
            font-weight: 700 !important;
            border: none !important;
            box-shadow: 0 1px 4px rgba(28, 25, 23, 0.1) !important;
        }
        html.light-mode .ap-cmt-tab-btn.active svg {
            stroke: #b45309 !important;
        }
        html.light-mode .ap-cmt-title { color: #1c1917 !important; }
        html.light-mode .ap-cmt-count { color: #78716c !important; }

        /* ── AVATAR FRAME v9 INTEGRATION ── */
        .ap-cmt-avatar, .ap-form-user-ava, .shop-frame-wrap, .user-avatar-frame-wrap {
            overflow: visible !important;
        }
        .ap-cmt-avatar, .ap-form-user-ava {
            flex-shrink: 0; display: flex; align-items: center; justify-content: center; position: relative; z-index: 1;
        }
        /* Overwrite size-sm specifically for comment context */
        .ap-cmt-avatar.shop-frame-wrap.size-sm { 
            width: 38px !important; 
            height: 38px !important; 
            min-width: 38px !important;
            max-width: 38px !important;
            overflow: visible !important;
        }
        .ap-form-user-ava.shop-frame-wrap.size-sm { 
            width: 38px !important; 
            height: 38px !important; 
            min-width: 38px !important;
            max-width: 38px !important;
            overflow: visible !important;
        }
        .ap-cmt-avatar img, .ap-form-user-ava img {
            width: 100% !important; height: 100% !important; border-radius: 50% !important; object-fit: cover !important; position: relative; z-index: 1;
        }
        
        .ap-cmt-body { flex: 1; min-width: 0; overflow: visible !important; display:flex; flex-direction:column; align-items: flex-start; text-align: left; margin-left: 0; position: relative; }
        
        .ap-cmt-info { display: flex; align-items: center; gap: 6px; margin-bottom: 2px; flex-wrap:wrap; width: 100%;}
        .ap-cmt-badge { font-size: 8px; font-weight: 700; color: #10b981; border: 1px solid rgba(16,185,129,0.5); padding: 1px 4px; border-radius: 4px; background: rgba(16,185,129,0.1); letter-spacing: 0.5px; }
        .ap-cmt-name { font-weight: 600; font-size: 13.5px; color: #fff; display:flex; align-items:center; gap:4px; letter-spacing: 0.1px; }
        .ap-cmt-name .infinity { color: #f59e0b; font-size: 13px; font-weight:bold; line-height: 1;}
        
        .ap-ep-tag { 
            font-size: 11px; font-weight: 700; padding: 2.5px 8px; border-radius: 6px; 
            background: rgba(252, 213, 118, 0.15); color: #fcd576; border: 1px solid rgba(252, 213, 118, 0.35); 
            display: inline-flex; align-items: center; gap: 4px; margin-left: auto; line-height: 1.2;
        }
        .ap-ep-tag svg { width: 10px; height: 10px; fill: currentColor; flex-shrink: 0; }
        
        html.light-mode .ap-ep-tag, body.light-mode .ap-ep-tag {
            background: rgba(245, 158, 11, 0.14) !important;
            color: #b45309 !important;
            border: 1px solid rgba(217, 119, 6, 0.45) !important;
            font-weight: 700 !important;
        }
        html.light-mode .ap-ep-tag svg, body.light-mode .ap-ep-tag svg {
            fill: #b45309 !important;
        }

        .ap-cmt-text { 
            font-size: 15px; font-weight: 400; color: #FFFFFF; line-height: 1.45; margin-bottom: 4px; margin-top: 2px;
            white-space: pre-wrap; word-break: break-word; transition: filter 0.3s;
            text-align: left; width: 100%; box-sizing: border-box !important;
            background: transparent; padding: 0; border-radius: 0;
            display: inline-block; max-width: 100%;
        }
        .ap-cmt-text.is-spoiler { cursor: pointer; display: flex; flex-direction: column; align-items: flex-start; gap: 5px; }
        .ap-spoiler-pill {
            display: inline-flex; align-items: center; gap: 5px;
            padding: 3px 10px; border-radius: 999px;
            font-size: 11.5px; font-weight: 700; line-height: 1.3;
            background: rgba(252, 213, 118, 0.14);
            color: #fcd576;
            border: 1px solid rgba(252, 213, 118, 0.35);
            user-select: none;
            transition: opacity 0.2s ease, transform 0.2s ease;
        }
        html.light-mode .ap-spoiler-pill, body.light-mode .ap-spoiler-pill {
            background: #fef3c7 !important;
            color: #b45309 !important;
            border-color: #f59e0b !important;
        }
        .ap-spoiler-body {
            filter: blur(6.5px);
            user-select: none;
            transition: filter 0.25s ease;
            display: block;
            width: 100%;
        }
        .ap-cmt-text.is-spoiler.revealed { cursor: text; }
        .ap-cmt-text.is-spoiler.revealed .ap-spoiler-body { filter: blur(0); user-select: text; }
        .ap-cmt-text.is-spoiler.revealed .ap-spoiler-pill { display: none; }

        .ap-cmt-actions-bottom { display: flex; align-items: center; gap: 8px; margin-top: 3px; flex-wrap: wrap; position: relative; z-index: 50; overflow: visible !important; }
        .ap-cmt-time { font-size: 12px; color: #9ca3af; }
        .ap-action-reply-btn { background: none; border: none; color: #9ca3af; cursor: pointer; font-size: 13px; font-weight: 600; padding: 2px 4px; border-radius: 4px; transition: color 0.15s; }
        .ap-action-reply-btn:hover { color: #f8fafc; background: transparent !important; }
        
        /* ── LIGHT MODE CONTRAST OVERRIDES (IMAGE 1 & 4) ── */
        html.light-mode .ap-cmt-text, body.light-mode .ap-cmt-text {
            color: #1e293b !important;
        }
        html.light-mode .ap-cmt-name, body.light-mode .ap-cmt-name {
            color: #0f172a !important;
        }
        html.light-mode .ap-action-reply-btn, body.light-mode .ap-action-reply-btn {
            color: #334155 !important;
            font-weight: 700 !important;
        }
        html.light-mode .ap-action-reply-btn:hover, body.light-mode .ap-action-reply-btn:hover {
            color: #0f172a !important;
            background: transparent !important;
            background-color: transparent !important;
            box-shadow: none !important;
        }
        html.light-mode .ap-cmt-time, body.light-mode .ap-cmt-time {
            color: #475569 !important;
            font-weight: 600 !important;
        }
        html.light-mode .fb-dot, body.light-mode .fb-dot {
            color: #64748b !important;
            font-weight: 700 !important;
        }
        html.light-mode .ap-cmt-notice-text, body.light-mode .ap-cmt-notice-text {
            color: #334155 !important;
        }
        html.light-mode .ap-cmt-notice-sub, body.light-mode .ap-cmt-notice-sub {
            color: #64748b !important;
        }
        html.light-mode .ap-cmt-textarea, body.light-mode .ap-cmt-textarea {
            color: #0f172a !important;
            background: transparent !important;
            border: none !important;
            box-shadow: none !important;
            outline: none !important;
            border-radius: 0 !important;
        }
        html.light-mode .ap-cmt-textarea::placeholder, body.light-mode .ap-cmt-textarea::placeholder {
            color: #64748b !important;
        }
        /* ── LIGHT MODE: Ẩn viền hộp bình luận trên nền kem ── */
        html.light-mode .ap-cmt-form-logged, body.light-mode .ap-cmt-form-logged {
            background: rgba(255, 252, 245, 0.7) !important;
            border: none !important;
            box-shadow: none !important;
            backdrop-filter: none !important;
            -webkit-backdrop-filter: none !important;
        }
        html.light-mode .ap-cmt-form-logged:focus-within, body.light-mode .ap-cmt-form-logged:focus-within {
            border: none !important;
            box-shadow: none !important;
        }
        html.light-mode .ap-form-footer-wrap, body.light-mode .ap-form-footer-wrap {
            background: rgba(0,0,0,0.04) !important;
            border-top: 1px solid rgba(0,0,0,0.05) !important;
        }
        html.light-mode .ap-form-user-name, body.light-mode .ap-form-user-name {
            color: #1c1917 !important;
        }
        html.light-mode .ap-form-logout-btn, body.light-mode .ap-form-logout-btn {
            color: #78716c !important;
        }
        html.light-mode .ap-char-count, body.light-mode .ap-char-count {
            color: #78716c !important;
        }
        html.light-mode .ap-cancel-reply-btn, body.light-mode .ap-cancel-reply-btn {
            background: rgba(0,0,0,0.05) !important;
            border-color: rgba(0,0,0,0.12) !important;
            color: #64748b !important;
        }
        html.light-mode .ap-cancel-reply-btn:hover, body.light-mode .ap-cancel-reply-btn:hover {
            background: rgba(0,0,0,0.08) !important;
            color: #1e293b !important;
        }
        html.light-mode .ap-reply-header-close-btn, body.light-mode .ap-reply-header-close-btn {
            background: rgba(0,0,0,0.06) !important;
            color: #64748b !important;
        }
        
        .ap-cmt-right-actions { display: none !important; }

        /* ── USER NAME ALIGNMENT & SIZING FIX (IMAGE 1 & 4) ── */
        .ap-cmt-user-highlight {
            font-size: 14px !important;
            font-weight: 700 !important;
            display: inline-flex !important;
            align-items: center !important;
            vertical-align: middle !important;
            line-height: 1.2 !important;
            margin: 0 !important;
            padding: 0 !important;
        }
        .ap-cmt-user-highlight.has-custom-name-color {
            font-size: 14px !important;
            display: inline-flex !important;
            align-items: center !important;
            vertical-align: middle !important;
            line-height: 1.2 !important;
        }
        .ap-cmt-notice-user-row {
            display: inline-flex !important;
            align-items: center !important;
            gap: 6px !important;
            flex-wrap: wrap !important;
            line-height: 1.2 !important;
        }
        .ap-cmt-notice-user-row .ap-user-badge-tag,
        .ap-cmt-notice-user-row .ap-cmt-badge-wrap {
            display: inline-flex !important;
            align-items: center !important;
            vertical-align: middle !important;
            transform: translateY(2px) !important;
        }
        .ap-cmt-name.has-custom-name-color {
            font-size: 13.5px !important;
            line-height: 1.3 !important;
            padding: 1px 3px 2px 1px;
            margin: -1px -3px -2px -1px;
        }
        @media (max-width: 640px) {
            .ap-cmt-name.has-custom-name-color {
                font-size: 13px !important;
            }
        }

        /* ── FACEBOOK REACTION POPOVER & BUTTONS (SILKY SMOOTH + INSTANT TOOLTIP) ── */
        .fb-reaction-wrap {
            position: relative;
            display: inline-flex;
            align-items: center;
            overflow: visible !important;
            z-index: 100;
        }
        
        .fb-reaction-popover {
            position: absolute;
            bottom: calc(100% + 10px);
            left: 0px;
            display: flex;
            align-items: center;
            gap: 6px;
            background: #242526;
            border: 1px solid rgba(255, 255, 255, 0.15);
            border-radius: 36px;
            padding: 6px 12px;
            box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
            opacity: 0;
            visibility: hidden;
            transform: translateY(6px) scale(0.9);
            transform-origin: bottom left;
            transition: opacity 0.1s ease, transform 0.1s ease, visibility 0.1s;
            transition-delay: 0.12s;
            z-index: 99999;
            pointer-events: auto;
            overflow: visible !important;
            will-change: transform, opacity;
        }

        /* Invisible hover bridge extending 28px downward to cover the gap above the Thích button */
        .fb-reaction-popover::after {
            content: '';
            position: absolute;
            top: 100%;
            left: 0;
            right: 0;
            height: 28px;
            background: transparent;
        }

        html.light-mode .fb-reaction-popover {
            background: #ffffff !important;
            border: 1px solid rgba(0, 0, 0, 0.1) !important;
            box-shadow: 0 4px 18px rgba(0, 0, 0, 0.1) !important;
        }

        .fb-reaction-wrap:hover .fb-reaction-popover,
        .fb-reaction-popover:hover {
            opacity: 1;
            visibility: visible;
            transform: translateY(0) scale(1);
            transition-delay: 0s !important;
        }

        .fb-react-btn {
            position: relative;
            background: transparent !important;
            border: none !important;
            cursor: pointer;
            padding: 2px 4px;
            display: flex;
            align-items: center;
            justify-content: center;
            outline: none;
            box-shadow: none !important;
            overflow: visible !important;
            transform: translateZ(0);
            will-change: transform;
            transition: transform 0.12s cubic-bezier(0.2, 0.9, 0.3, 1.3);
        }

        .fb-react-icon-anim {
            font-size: 26px;
            line-height: 1;
            display: inline-block;
            transform: translateZ(0);
            transition: transform 0.12s cubic-bezier(0.2, 0.9, 0.3, 1.3);
            filter: drop-shadow(0 2px 4px rgba(0,0,0,0.25));
        }

        .fb-react-btn:hover {
            transform: scale(1.36) translateY(-6px);
            z-index: 100000;
        }

        .fb-react-tooltip {
            position: absolute;
            bottom: calc(100% + 8px);
            left: 50%;
            transform: translateX(-50%);
            background: rgba(0, 0, 0, 0.92);
            color: #ffffff;
            font-size: 11px;
            font-weight: 700;
            padding: 3px 9px;
            border-radius: 20px;
            white-space: nowrap;
            opacity: 0;
            visibility: hidden;
            pointer-events: none;
            box-shadow: 0 4px 14px rgba(0, 0, 0, 0.4);
            z-index: 100001;
            transition: none !important;
        }

        .fb-react-btn:hover .fb-react-tooltip {
            opacity: 1 !important;
            visibility: visible !important;
        }

        .fb-like-trigger-btn {
            background: transparent !important;
            border: none !important;
            color: #94a3b8;
            font-size: 13px;
            font-weight: 600;
            cursor: pointer;
            display: inline-flex;
            align-items: center;
            gap: 5px;
            padding: 0 !important;
            border-radius: 0 !important;
            box-shadow: none !important;
            transition: color 0.15s;
        }

        html.light-mode .fb-like-trigger-btn {
            color: #57534e !important;
            background: transparent !important;
            border: none !important;
            box-shadow: none !important;
        }

        .fb-like-trigger-btn:hover {
            color: #38bdf8 !important;
            background: transparent !important;
            border: none !important;
            box-shadow: none !important;
        }

        html.light-mode .fb-like-trigger-btn:hover {
            color: #0284c7 !important;
            background: transparent !important;
            border: none !important;
            box-shadow: none !important;
        }

        .fb-like-trigger-btn.active {
            color: #38bdf8;
            font-weight: 700;
        }

        .fb-reaction-count-pill {
            display: inline-flex;
            align-items: center;
            gap: 3px;
            background: transparent !important;
            border: none !important;
            box-shadow: none !important;
            padding: 0 !important;
            font-size: 12px;
            color: #cbd5e1;
            cursor: pointer;
        }

        html.light-mode .fb-reaction-count-pill {
            background: transparent !important;
            border: none !important;
            box-shadow: none !important;
            color: #44403c !important;
        }

        .fb-count-icons {
            display: inline-flex;
            align-items: center;
            margin-right: 2px;
        }

        .fb-count-icon {
            font-size: 13px;
            line-height: 1;
            margin-left: -3px;
        }
        .fb-count-icon:first-child {
            margin-left: 0;
        }

        .fb-dot {
            color: #64748b;
            font-size: 10px;
        }

        /* ── VIVID GREEN SPOILER TOGGLE SWITCH (IMAGE 2) ── */
        .ap-toggle { position: relative; width: 34px; height: 19px; display: inline-flex; align-items: center; flex-shrink: 0; }
        .ap-toggle-track {
            position: absolute; inset: 0;
            background: #334155; border: 1px solid rgba(255, 255, 255, 0.2);
            border-radius: 20px; transition: all 0.22s ease;
        }
        .ap-toggle-thumb {
            position: absolute; top: 2px; left: 2px;
            width: 13px; height: 13px; border-radius: 50%;
            background: #94a3b8; transition: transform 0.22s cubic-bezier(0.4, 0, 0.2, 1), background-color 0.2s;
            box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
            pointer-events: none;
        }
        .ap-toggle input:checked ~ .ap-toggle-track {
            background: #10b981 !important; border-color: #059669 !important;
        }
        .ap-toggle input:checked ~ .ap-toggle-thumb {
            transform: translateX(15px) !important; background: #ffffff !important;
        }
        .ap-spoiler-label {
            font-size: 13px; color: #94a3b8; transition: color 0.2s; font-weight: 500;
        }
        .ap-spoiler-label.active {
            color: #10b981 !important; font-weight: 700 !important;
        }

        /* Light Mode Toggle Overrides (Image 2) */
        html.light-mode .ap-toggle-track {
            background: #e2e8f0 !important;
            border: 1px solid #cbd5e1 !important;
        }
        html.light-mode .ap-toggle-thumb {
            background: #64748b !important;
        }
        html.light-mode .ap-toggle input:checked ~ .ap-toggle-track {
            background: #10b981 !important;
            border-color: #059669 !important;
        }
        html.light-mode .ap-toggle input:checked ~ .ap-toggle-thumb {
            background: #ffffff !important;
        }
        html.light-mode .ap-spoiler-label {
            color: #475569 !important;
            font-weight: 600 !important;
        }
        html.light-mode .ap-spoiler-label.active {
            color: #059669 !important;
            font-weight: 700 !important;
        }

        .ap-btn-ava:hover { background: rgba(255,255,255,0.12) !important; }

        /* ── DESKTOP ONLY TWEAKS (>= 768px) ── */
        @media (min-width: 768px) {
            .ap-cmt-avatar.shop-frame-wrap.size-sm { width: 34px; height: 34px; }
            .ap-cmt-list { max-width: 100%; gap: 12px !important; padding: 16px 18px !important; }
            .ap-cmt-item { border-bottom: none !important; padding: 4px 0 !important; margin: 0 !important; transition: none; background: transparent !important; }
            .ap-cmt-item:last-child { border-bottom: none !important; }
            .ap-cmt-item:hover { background: transparent !important; border-bottom-color: transparent !important; box-shadow: none !important; }
            
            .ap-cmt-name { font-size: 13px; font-weight: bold; }
            .ap-cmt-text { font-size: 14px; }
            .ap-cmt-time { font-size: 12px; }
            .ap-action-reply-btn { font-size: 12px; }
            
            .ap-cmt-right-actions { flex-direction: row; gap: 12px; margin-left: 12px; width: auto; align-items: center; justify-content: flex-end; }
            .ap-right-btn { flex-direction: row; gap: 4px; font-size: 12px; color: #9ca3af; }
            .ap-right-btn .material-icons-round { font-size: 16px; }
        }

        /* Dropdown Thêm */
        .ap-dropdown-wrap { position: relative; }
        .ap-dropdown-menu {
            position: absolute; bottom: 100%; right: 0; left: auto; margin-bottom: 8px;
            background: #ffffff; border-radius: 8px; padding: 6px 0;
            box-shadow: 0 4px 20px rgba(0,0,0,0.3); z-index: 50; min-width: 160px; pointer-events: none;
            opacity: 0; transform: translateY(10px); transition: all 0.2s ease;
        }
        .ap-dropdown-menu.show { opacity: 1; transform: translateY(0); pointer-events: auto; }
        .ap-dropdown-item { display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; padding: 10px 16px; background: none; border: none; font-size: 14px; color: #1f2937; cursor: pointer; }
        .ap-dropdown-item:hover { background: #f3f4f6; }
        .ap-dropdown-item .material-icons-round { font-size: 18px; color: #4b5563; }

        /* ── TIKTOK STYLE COMMENT SYSTEM ── */
        .tiktok-actions-row {
            display: flex !important;
            align-items: center !important;
            justify-content: space-between !important;
            width: 100% !important;
            margin-top: 5px !important;
            padding-top: 2px !important;
        }
        .tiktok-actions-left {
            display: flex;
            align-items: center;
            gap: 12px;
        }
        .tiktok-actions-left .ap-cmt-time {
            font-size: 12px;
            color: #9ca3af;
            font-weight: 500;
        }
        html.light-mode .tiktok-actions-left .ap-cmt-time {
            color: #64748b !important;
        }
        .tiktok-actions-left .ap-action-reply-btn {
            background: none;
            border: none;
            color: #9ca3af;
            font-size: 12.5px;
            font-weight: 600;
            cursor: pointer;
            padding: 0;
            transition: color 0.15s;
        }
        .tiktok-actions-left .ap-action-reply-btn:hover {
            color: #f1f5f9;
        }
        html.light-mode .tiktok-actions-left .ap-action-reply-btn {
            color: #475569 !important;
        }
        html.light-mode .tiktok-actions-left .ap-action-reply-btn:hover {
            color: #0f172a !important;
        }

        .tiktok-actions-right {
            display: flex;
            align-items: center;
            gap: 12px;
            margin-left: auto;
            padding-right: 2px;
        }
        .tiktok-react-btn {
            background: transparent !important;
            border: none !important;
            padding: 2px 2px !important;
            cursor: pointer;
            display: inline-flex;
            align-items: center;
            gap: 4px;
            color: #1c1917 !important;
            font-size: 12px;
            font-weight: 600;
            line-height: 1;
            transition: transform 0.15s cubic-bezier(0.2, 0.9, 0.3, 1.3), color 0.15s;
            user-select: none;
            -webkit-tap-highlight-color: transparent;
        }
        html:not(.light-mode) .tiktok-react-btn {
            color: #9ca3af !important;
        }
        .tiktok-react-btn:hover {
            transform: scale(1.15);
        }
        .tiktok-react-btn:active {
            transform: scale(0.92);
        }

        /* ── Trái tim: ruột màu kem/transparent, viền đen mảnh (cân xứng với nút like bên cạnh) ── */
        #comments-section .tiktok-heart-icon,
        .tiktok-heart-icon {
            width: 17px !important;
            height: 17px !important;
            fill: none !important;
            stroke: #1c1917 !important;
            stroke-width: 1.6px !important;
            display: inline-block !important;
            vertical-align: middle !important;
            transition: transform 0.2s cubic-bezier(0.175, 0.885, 0.32, 1.275);
        }
        #comments-section .tiktok-heart-icon path,
        .tiktok-heart-icon path {
            fill: none !important;
            stroke: #1c1917 !important;
            stroke-width: 1.6px !important;
        }
        html:not(.light-mode) #comments-section .tiktok-heart-icon,
        html:not(.light-mode) .tiktok-heart-icon {
            stroke: #9ca3af !important;
        }
        html:not(.light-mode) #comments-section .tiktok-heart-icon path,
        html:not(.light-mode) .tiktok-heart-icon path {
            stroke: #9ca3af !important;
        }
        .tiktok-heart-btn.active {
            color: #fe2c55 !important;
        }
        #comments-section .tiktok-heart-btn.active .tiktok-heart-icon,
        .tiktok-heart-btn.active .tiktok-heart-icon {
            fill: #fe2c55 !important;
            stroke: #fe2c55 !important;
            animation: tiktokHeartPop 0.32s cubic-bezier(0.175, 0.885, 0.32, 1.275);
        }
        #comments-section .tiktok-heart-btn.active .tiktok-heart-icon path,
        .tiktok-heart-btn.active .tiktok-heart-icon path {
            fill: #fe2c55 !important;
            stroke: #fe2c55 !important;
        }
        @keyframes tiktokHeartPop {
            0% { transform: scale(1); }
            45% { transform: scale(1.35); }
            100% { transform: scale(1); }
        }

        /* ── Nút Thumbs Down (Nút like bên cạnh): ruột kem, viền đen ── */
        #comments-section .tiktok-dislike-icon,
        .tiktok-dislike-icon {
            width: 16px !important;
            height: 16px !important;
            fill: none !important;
            stroke: #1c1917 !important;
            stroke-width: 1.6px !important;
            display: inline-block !important;
            vertical-align: middle !important;
            transition: transform 0.2s cubic-bezier(0.175, 0.885, 0.32, 1.275);
        }
        #comments-section .tiktok-dislike-icon path,
        .tiktok-dislike-icon path {
            fill: none !important;
            stroke: #1c1917 !important;
            stroke-width: 1.6px !important;
        }
        html:not(.light-mode) #comments-section .tiktok-dislike-icon,
        html:not(.light-mode) .tiktok-dislike-icon {
            stroke: #9ca3af !important;
        }
        html:not(.light-mode) #comments-section .tiktok-dislike-icon path,
        html:not(.light-mode) .tiktok-dislike-icon path {
            stroke: #9ca3af !important;
        }
        .tiktok-dislike-btn.active {
            color: #18181b !important;
        }
        html.light-mode .tiktok-dislike-btn.active {
            color: #0f172a !important;
        }
        #comments-section .tiktok-dislike-btn.active .tiktok-dislike-icon path,
        .tiktok-dislike-btn.active .tiktok-dislike-icon path {
            fill: #1c1917 !important;
            stroke: #1c1917 !important;
        }
        html:not(.light-mode) #comments-section .tiktok-dislike-btn.active .tiktok-dislike-icon path,
        html:not(.light-mode) .tiktok-dislike-btn.active .tiktok-dislike-icon path {
            fill: #e2e8f0 !important;
            stroke: #e2e8f0 !important;
        }
        .tiktok-count {
            font-size: 12px;
            font-weight: 600;
            color: #475569 !important;
            letter-spacing: -0.2px;
            line-height: 1;
            margin-left: 2px;
            display: inline-block;
        }
        html.light-mode .tiktok-count {
            color: #334155 !important;
        }
        html:not(.light-mode) .tiktok-count {
            color: #94a3b8 !important;
        }
        .tiktok-heart-btn.active .tiktok-count {
            color: #fe2c55 !important;
        }

        /* ── Che mờ / Ẩn bình luận khi Dislike ── */
        .ap-cmt-item.is-disliked-hidden {
            opacity: 0.22 !important;
            filter: blur(3.5px) !important;
            transition: opacity 0.3s ease, filter 0.3s ease !important;
            user-select: none !important;
        }
        .ap-cmt-item.is-disliked-hidden:hover {
            opacity: 0.65 !important;
            filter: blur(1px) !important;
        }

        /* ── Loại bỏ hoàn toàn viền vàng trên avatar user mặc định ── */
        #comments-section .ap-avatar-no-frame,
        #comments-section .ap-user-avatar-badge,
        .ap-cmt-avatar-clean {
            background: transparent !important;
            border: none !important;
            box-shadow: none !important;
        }

        /* Nested Comments Layout (No Left Vertical Border) */
        .ap-cmt-replies { 
            display: flex; flex-direction: column;
            margin-left: 48px;
            padding-left: 0;
            border-left: none !important;
            border: none !important;
            gap: 3px; 
            margin-top: 3px;
        }
        html.light-mode .ap-cmt-replies {
            border-left: none !important;
            border: none !important;
        }
        .ap-cmt-replies .ap-cmt-item { padding: 2px 0 !important; margin: 0 !important; background: transparent; }
        .ap-cmt-replies .ap-cmt-avatar.shop-frame-wrap.size-sm { width: 28px; height: 28px; }
        .ap-cmt-replies .ap-cmt-name { font-size: 12px; }
        .ap-cmt-replies .ap-cmt-text { font-size: 13px; }
        .ap-cmt-replies .ap-cmt-time { font-size: 11px; }

        /* TikTok Reply Triggers: Xem câu trả lời & Ẩn */
        .tiktok-replies-section {
            display: flex;
            flex-direction: column;
            width: 100%;
        }
        .tiktok-toggle-replies-btn,
        .tiktok-collapse-replies-btn {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            margin-top: 6px;
            margin-bottom: 4px;
            padding: 4px 0;
            cursor: pointer;
            color: #9ca3af;
            font-size: 13px;
            font-weight: 600;
            user-select: none;
            transition: color 0.15s ease;
            -webkit-tap-highlight-color: transparent;
        }
        .tiktok-toggle-replies-btn {
            margin-left: 48px;
        }
        .tiktok-collapse-replies-btn {
            margin-left: 0;
        }
        html.light-mode .tiktok-toggle-replies-btn,
        html.light-mode .tiktok-collapse-replies-btn {
            color: #64748b !important;
        }
        .tiktok-toggle-replies-btn:hover,
        .tiktok-collapse-replies-btn:hover {
            color: #f1f5f9;
        }
        html.light-mode .tiktok-toggle-replies-btn:hover,
        html.light-mode .tiktok-collapse-replies-btn:hover {
            color: #0f172a !important;
        }
        .tiktok-dash-line {
            width: 24px;
            height: 1.5px;
            background: #64748b;
            flex-shrink: 0;
            border-radius: 1px;
            transition: background 0.15s;
        }
        html.light-mode .tiktok-dash-line {
            background: #94a3b8 !important;
        }
        .tiktok-toggle-replies-btn:hover .tiktok-dash-line,
        .tiktok-collapse-replies-btn:hover .tiktok-dash-line {
            background: #cbd5e1;
        }
        html.light-mode .tiktok-toggle-replies-btn:hover .tiktok-dash-line,
        html.light-mode .tiktok-collapse-replies-btn:hover .tiktok-dash-line {
            background: #475569 !important;
        }
        .tiktok-toggle-text {
            line-height: 1.2;
        }
        #comments-section .tiktok-chevron-icon,
        .tiktok-chevron-icon {
            width: 14px !important;
            height: 14px !important;
            fill: none !important;
            stroke: currentColor !important;
            stroke-width: 2.2px !important;
            flex-shrink: 0;
            display: inline-block !important;
            vertical-align: middle !important;
            transition: transform 0.2s ease;
        }
        #comments-section .tiktok-chevron-icon path,
        .tiktok-chevron-icon path {
            fill: none !important;
            stroke: currentColor !important;
            stroke-width: 2.2px !important;
        }
        .tiktok-toggle-replies-btn:hover .tiktok-chevron-icon {
            transform: translateY(1.5px);
        }
        .tiktok-collapse-replies-btn:hover .tiktok-chevron-icon {
            transform: translateY(-1.5px);
        }

        @media (max-width: 768px) {
            .ap-cmt-replies {
                margin-left: 36px !important;
            }
            .tiktok-toggle-replies-btn {
                margin-left: 36px !important;
            }
            .tiktok-collapse-replies-btn {
                margin-left: 0 !important;
            }
        }
        
        /* Form Trả lời lồng nhau */
        .ap-reply-form-container { 
            margin-top: 14px; 
            display: none; 
            margin-bottom: 8px; 
            width: calc(100% - 48px); 
            max-width: calc(100% - 48px); 
            margin-left: 48px; 
            box-sizing: border-box; 
            padding-right: 0;
        }
        .ap-reply-form-container.active { display: block; animation: ap-in 0.2s ease; }

        @keyframes ap-in { from { opacity:0; transform:translateY(6px); } to { opacity:1; transform:translateY(0); } }

        /* Toast delegated to global Liquid-Glass toast-system.js */

        /* =================================================================
           MOBILE FIX — chỉ khóa scroll ngang, không phá layout chữ
           ================================================================= */

        @media (max-width: 768px) {
            /* Đảm bảo khung bình luận cuộn tự nhiên 100% cùng trang web, không khựng, không bẫy cuộn lồng */
            #comments-section,
            .ap-cmt-wrapper {
                max-height: none !important;
                overflow: visible !important;
                overflow-y: visible !important;
                touch-action: pan-y !important;
                overscroll-behavior: auto !important;
            }

            /* Khung trả lời bình luận cố định chuẩn 100% trên mobile, không bị tràn màn hình hay gây xê dịch ngang */
            .ap-reply-form-container {
                width: 100% !important;
                max-width: 100% !important;
                margin-left: 0 !important;
                margin-right: 0 !important;
                padding: 0 !important;
                margin-top: 10px !important;
                margin-bottom: 6px !important;
                box-sizing: border-box !important;
                overflow: hidden !important;
            }

            .ap-reply-form-container .ap-cmt-input-container {
                width: 100% !important;
                max-width: 100% !important;
                margin-left: 0 !important;
                margin-right: 0 !important;
                margin-bottom: 10px !important;
                padding: 0 !important;
                box-sizing: border-box !important;
            }

            .ap-reply-form-container .ap-cmt-form-box {
                padding: 10px 12px !important;
                border-radius: 12px !important;
                box-sizing: border-box !important;
                width: 100% !important;
                max-width: 100% !important;
            }

            .ap-reply-form-container .ap-cmt-textarea {
                font-size: 16px !important;
                line-height: 1.5 !important;
                min-height: 60px !important;
                padding-right: 60px !important;
                touch-action: manipulation !important;
            }

            .ap-cmt-wrapper {
                padding: 0 2px 4px 2px !important;
                margin-bottom: 0 !important;
                overflow: visible !important;
                width: 100% !important;
                box-sizing: border-box !important;
                max-width: 100% !important;
            }

            .ap-cmt-input-container {
                width: 100% !important;
                max-width: 100% !important;
                box-sizing: border-box !important;
                overflow: visible !important;
                margin-bottom: 14px !important;
                touch-action: pan-y !important;
            }

            .ap-cmt-list {
                width: 100% !important;
                max-width: 100% !important;
                min-height: 0 !important;
                max-height: none !important;
                overflow: visible !important;
                overflow-y: visible !important;
                box-sizing: border-box !important;
                gap: 10px !important;
                padding: 14px 14px !important;
                border-radius: 16px !important;
                scrollbar-width: none !important;
                -ms-overflow-style: none !important;
                touch-action: pan-y !important;
                overscroll-behavior: auto !important;
                -webkit-overflow-scrolling: touch !important;
            }
            .ap-cmt-list::-webkit-scrollbar { width: 0 !important; height: 0 !important; display: none !important; }
            .ap-cmt-list::-webkit-scrollbar-track { display: none !important; background: transparent !important; }
            .ap-cmt-list::-webkit-scrollbar-thumb { display: none !important; background: transparent !important; }

            .ap-cmt-item {
                width: 100% !important;
                max-width: 100% !important;
                box-sizing: border-box !important;
                padding: 4px 0 !important;
                margin: 0 !important;
                overflow: visible !important;
            }

            .ap-cmt-main-row {
                display: flex !important;
                gap: 8px !important;
                width: 100% !important;
                align-items: flex-start !important;
                overflow: visible !important;
            }

            /* Avatar cố định kích thước & overflow visible để khung cánh/hào quang không bị lấn/cắt */
            .ap-cmt-avatar.shop-frame-wrap.size-sm,
            .ap-form-user-ava.shop-frame-wrap.size-sm {
                width: 36px !important;
                height: 36px !important;
                min-width: 36px !important;
                max-width: 36px !important;
                flex-shrink: 0 !important;
                overflow: visible !important;
            }

            /* Body: canh đều thẳng hàng từ trên xuống */
            .ap-cmt-body {
                flex: 1 !important;
                min-width: 0 !important;
                max-width: 100% !important;
                width: 100% !important;
                overflow: visible !important;
                display: flex !important;
                flex-direction: column !important;
                align-items: flex-start !important;
                text-align: left !important;
                margin-left: 0 !important;
            }

            /* Text: word-wrap chuẩn xác, thẳng hàng */
            .ap-cmt-text {
                max-width: 100% !important;
                width: 100% !important;
                box-sizing: border-box !important;
                word-break: break-word !important;
                overflow-wrap: break-word !important;
                white-space: pre-wrap !important;
                font-size: 13.5px !important;
                line-height: 1.45 !important;
                text-align: left !important;
                margin: 3px 0 4px 0 !important;
                padding: 0 !important;
            }

            .ap-cmt-info {
                gap: 6px !important;
                flex-wrap: wrap !important;
                overflow: visible !important;
                align-items: center !important;
                width: 100% !important;
            }

            .ap-cmt-name {
                font-size: 13px !important;
                font-weight: 700 !important;
                line-height: 1.3 !important;
                max-width: 100% !important;
                display: inline-flex !important;
                align-items: center !important;
                flex-wrap: wrap !important;
            }
            .ap-cmt-time { font-size: 11px !important; white-space: nowrap !important; flex-shrink: 0 !important; }
            .ap-ep-tag { display: none !important; }

            .ap-cmt-actions-bottom {
                display: flex !important;
                align-items: center !important;
                gap: 8px !important;
                margin-top: 6px !important;
                flex-wrap: wrap !important;
                position: relative !important;
                z-index: 10 !important;
                overflow: visible !important;
                width: 100% !important;
            }

            .ap-cmt-actions {
                flex-wrap: nowrap !important;
                gap: 0 !important;
                overflow: hidden !important;
            }
            .ap-action-btn {
                padding: 4px 5px !important;
                font-size: 11px !important;
                flex-shrink: 0 !important;
                white-space: nowrap !important;
            }
            .ap-action-btn .action-label { display: none !important; }

            /* Replies */
            .ap-cmt-replies {
                margin-left: 20px !important;
                padding-left: 0 !important;
                border-left: none !important;
                border: none !important;
                margin-top: 6px !important;
                gap: 4px !important;
                box-sizing: border-box !important;
                overflow: visible !important;
            }
            .ap-cmt-replies .ap-cmt-avatar.shop-frame-wrap.size-sm {
                width: 28px !important;
                height: 28px !important;
                min-width: 28px !important;
                max-width: 28px !important;
                overflow: visible !important;
            }

            /* Form */
            .ap-cmt-form-logged, .ap-cmt-guest {
                width: 100% !important;
                max-width: 100% !important;
                box-sizing: border-box !important;
            }
            .ap-form-footer { flex-wrap: wrap !important; gap: 6px !important; padding: 8px 12px !important; }
            .ap-cmt-textarea { font-size: 16px !important; line-height: 1.5 !important; touch-action: manipulation !important; }
            .ap-cmt-textarea::placeholder { font-size: 16px !important; }
            
            .ap-form-user-bar {
                flex-wrap: nowrap !important;
                gap: 6px !important;
                padding: 12px 14px 4px 14px !important;
            }
            .ap-form-user-name {
                font-size: 12px !important;
                white-space: nowrap !important;
                overflow: hidden !important;
                text-overflow: ellipsis !important;
                max-width: 30vw !important;
            }
            .ap-form-user-badge {
                font-size: 10px !important;
                white-space: nowrap !important;
                padding: 2px 6px !important;
            }
            .ap-form-logout-btn {
                font-size: 10px !important;
                white-space: nowrap !important;
                padding: 4px 6px !important;
                margin-left: auto !important;
            }

            .ap-dropdown-menu { right: 0 !important; left: auto !important; max-width: 80vw !important; }
            .ap-ava-dropdown { right: 0 !important; max-width: 75vw !important; }
        }

        @media (max-width: 390px) {
            .ap-cmt-replies { margin-left: 10px !important; }
            .ap-cmt-name { max-width: 35vw !important; }
        }
        `;
        document.head.insertBefore(s, document.head.firstChild);
    }

    function showToast(msg, type = 'info') {
        if (typeof window.showToast === 'function') {
            window.showToast(msg, type, 3200);
            return;
        }
        if (typeof window.showMessage === 'function') {
            window.showMessage(msg, type, 3200);
            return;
        }
        console.info('[Comments]', msg);
    }


    const MODERN_COMMENT_EMOJIS = [
        { id: 'smile', code: '1f60a', file: 'smile.webp', char: '😊', name: 'Vui vẻ' },
        { id: 'laugh', code: '1f602', file: 'laugh.webp', char: '😂', name: 'Cười ra nước mắt' },
        { id: 'rofl', code: '1f923', file: 'rofl.webp', char: '🤣', name: 'Cười vỡ bụng' },
        { id: 'love', code: '1f970', file: 'love.webp', char: '🥰', name: 'Mê mẩn' },
        { id: 'cry', code: '1f62d', file: 'cry.webp', char: '😭', name: 'Khóc cảm động' },
        { id: 'scared', code: '1f631', file: 'scared.webp', char: '😱', name: 'Kinh ngạc' },
        { id: 'mindblown', code: '1f92f', file: 'mindblown.webp', char: '🤯', name: 'Xoắn não' },
        { id: 'think', code: '1f914', file: 'think.webp', char: '🤔', name: 'Suy ngẫm / Twist' },
        { id: 'cool', code: '1f60e', file: 'cool.webp', char: '😎', name: 'Ngầu đét' },
        { id: 'party', code: '1f389', file: 'party.webp', char: '🎉', name: 'Ăn mừng' },
        { id: 'like', code: '1f44d', file: 'like.webp', char: '👍', name: 'Tuyệt vời / Thích' },
        { id: 'dislike', code: '1f44e', file: 'dislike.webp', char: '👎', name: 'Chưa hay' },
        { id: 'fire', code: '1f525', file: 'fire.webp', char: '🔥', name: 'Siêu phẩm / Cháy' },
        { id: 'clap', code: '1f44f', file: 'clap.webp', char: '👏', name: 'Vỗ tay' },
        { id: 'sparkles', code: '2728', file: 'sparkles.webp', char: '✨', name: 'Lung linh' },
        { id: 'heart', code: '2764_fe0f', file: 'heart.webp', char: '❤️', name: 'Trái tim' },
        { id: 'sparkle_heart', code: '1f496', file: 'sparkle_heart.webp', char: '💖', name: 'Yêu thích' },
        { id: 'pray', code: '1f64f', file: 'pray.webp', char: '🙏', name: 'Cầu tập mới / Cảm ơn' },
        { id: 'popcorn', code: '1f37f', file: 'popcorn.webp', char: '🍿', name: 'Bắp rang / Hóng phim' },
        { id: 'cinema', code: '1f3ac', file: 'cinema.webp', char: '🎬', name: 'Điện ảnh' },
        { id: 'hundred', code: '1f4af', file: 'hundred.webp', char: '💯', name: '100 Điểm' },
        { id: 'crown', code: '1f451', file: 'crown.webp', char: '👑', name: 'Đẳng cấp hoàng gia' },
        { id: 'lightning', code: '26a1', file: 'lightning.webp', char: '⚡', name: 'Cuốn hút' },
        { id: 'rocket', code: '1f680', file: 'rocket.webp', char: '🚀', name: 'Đỉnh nóc' },
        { id: 'bomb', code: '1f4a3', file: 'bomb.webp', char: '💣', name: 'Bom tấn' },
        { id: 'trophy', code: '1f3c6', file: 'trophy.webp', char: '🏆', name: 'Tuyệt tác' },
        { id: 'star', code: '1f929', file: 'star.webp', char: '🤩', name: 'Mê ly / Tuyệt đỉnh' },
        { id: 'eyes', code: '1f440', file: 'eyes.webp', char: '👀', name: 'Hóng kịch tính' }
    ];

    // Map thêm các emoji phổ biến user thường gõ tay (😍, 💗, 💕, 🥺, 😘, 🥳, 😡, 🌟, ❤) sang ảnh 3D động
    const EXTRA_INLINE_EMOJI_MAP = {
        '😍': { code: '1f60d', file: 'love.webp', name: 'Đáng yêu' },
        '🥺': { code: '1f97a', file: 'cry.webp', name: 'Xúc động' },
        '😘': { code: '1f618', file: 'love.webp', name: 'Hôn gió' },
        '🥳': { code: '1f973', file: 'party.webp', name: 'Tuyệt vời' },
        '😡': { code: '1f621', file: 'fire.webp', name: 'Tức giận' },
        '🌟': { code: '1f31f', file: 'star.webp', name: 'Ngôi sao' },
        '❤':  { code: '2764_fe0f', file: 'heart.webp', name: 'Trái tim' },
        '💗': { code: '1f497', file: 'sparkle_heart.webp', name: 'Trái tim lớn' },
        '💓': { code: '1f493', file: 'sparkle_heart.webp', name: 'Tim đập' },
        '💕': { code: '1f495', file: 'sparkle_heart.webp', name: 'Yêu thương' },
        '💘': { code: '1f498', file: 'sparkle_heart.webp', name: 'Trúng tim' },
        '💝': { code: '1f49d', file: 'sparkle_heart.webp', name: 'Quà tim' }
    };

    const INLINE_EMOJI_LOOKUP = {};
    MODERN_COMMENT_EMOJIS.forEach(e => {
        INLINE_EMOJI_LOOKUP[e.char] = { code: e.code, file: e.file, name: e.name };
    });
    Object.assign(INLINE_EMOJI_LOOKUP, EXTRA_INLINE_EMOJI_MAP);

    function getAnimatedEmojiUrl(code) {
        return `https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@emojis/${code}.webp`;
    }

    const TRENDING_COMMENT_GIFS = [
        { name: 'Ăn bắp hóng phim', url: 'https://media.giphy.com/media/t3sZxY5zS5B0z5zMIz/giphy.gif' },
        { name: 'Kinh ngạc Wow', url: 'https://media.giphy.com/media/26ufdipQqU2lhNA4g/giphy.gif' },
        { name: 'Bùng nổ Mind blown', url: 'https://media.giphy.com/media/xT0xeJpnrWC4XWblEk/giphy.gif' },
        { name: 'Vỗ tay Clapping', url: 'https://media.giphy.com/media/l3q2XhfQ8oCkm1RwY/giphy.gif' },
        { name: 'Khóc cảm động', url: 'https://media.giphy.com/media/d2lcHJTG5Tscg/giphy.gif' },
        { name: 'Cười vỡ bụng', url: 'https://media.giphy.com/media/10JhviFuU2gWD6/giphy.gif' },
        { name: 'Ngầu thần thái', url: 'https://media.giphy.com/media/62PP2yEIAZF6g/giphy.gif' },
        { name: 'Tuyệt vời 10 điểm', url: 'https://media.giphy.com/media/l41lI4bYmcsPJX9Go/giphy.gif' }
    ];

    function renderEmojiPickerHtml(pid) {
        let emojisGrid = MODERN_COMMENT_EMOJIS.map(item => `
            <button type="button" class="ap-emoji-item" tabindex="-1" title="${item.name}" onmousedown="event.preventDefault()" onclick="window.insertCommentEmoji('${item.char}', '${pid}', event)">
                <img src="${getAnimatedEmojiUrl(item.code)}" onerror="this.onerror=null;this.src='/images/emojis/${item.file}';" alt="${item.name}" width="30" height="30" loading="lazy">
            </button>
        `).join('');

        let gifsGrid = TRENDING_COMMENT_GIFS.map(g => `
            <div class="ap-gif-item" title="${g.name}" onmousedown="event.preventDefault()" onclick="window.insertCommentGif('${g.url}', '${pid}', event)">
                <img src="${g.url}" loading="lazy" alt="${g.name}">
            </div>
        `).join('');

        return `
        <div class="ap-emoji-inner-container">
            <div class="ap-emoji-sheet-handle" aria-hidden="true"></div>
            <div class="ap-emoji-header-bar">
                <div class="ap-emoji-tabs" role="tablist">
                    <button type="button" id="ap-tab-emoji-${pid}" tabindex="-1" class="ap-emoji-tab-btn active" onmousedown="event.preventDefault()" onclick="window.toggleGifView('${pid}', false, event)">
                        <img src="${getAnimatedEmojiUrl('2728')}" onerror="this.onerror=null;this.src='/images/emojis/sparkles.webp';" width="15" height="15" style="width:15px;height:15px;object-fit:contain;pointer-events:none;">
                        <span>Biểu cảm 3D</span>
                    </button>
                    <button type="button" id="ap-tab-gif-${pid}" tabindex="-1" class="ap-emoji-tab-btn" onmousedown="event.preventDefault()" onclick="window.toggleGifView('${pid}', true, event)">
                        <img src="${getAnimatedEmojiUrl('1f3ac')}" onerror="this.onerror=null;this.src='/images/emojis/cinema.webp';" width="15" height="15" style="width:15px;height:15px;object-fit:contain;pointer-events:none;">
                        <span>GIF</span>
                    </button>
                </div>
                <button type="button" class="ap-emoji-close-btn" tabindex="-1" onmousedown="event.preventDefault()" onclick="window.closeEmojiPopover(event)" aria-label="Đóng biểu cảm">Xong</button>
            </div>
            <div class="ap-emoji-body-stage">
                <div id="ap-emoji-view-${pid}">
                    <div class="ap-emoji-grid">
                        ${emojisGrid}
                    </div>
                </div>
                <div id="ap-gif-view-${pid}" style="display:none;">
                    <div class="ap-gif-grid">
                        ${gifsGrid}
                    </div>
                </div>
            </div>
        </div>
        `;
    }

    const INLINE_EMOJI_REGEX = new RegExp(
        Object.keys(INLINE_EMOJI_LOOKUP)
            .sort((a, b) => b.length - a.length)
            .map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
            .join('|'),
        'g'
    );

    function formatCommentText(rawText) {
        if (!rawText) return '';
        let formatted = sanitize(rawText);

        // Render [gif:https://...]
        formatted = formatted.replace(/\[gif:(https?:\/\/[^\]\s]+)\]/gi, (match, url) => {
            return `<div class="ap-cmt-gif-wrap" style="margin: 8px 0 4px 0; max-width: 260px; border-radius: 12px; overflow: hidden; border: 1px solid rgba(255,255,255,0.12); box-shadow: 0 4px 16px rgba(0,0,0,0.35);"><img src="${url}" loading="lazy" style="width: 100%; height: auto; display: block; object-fit: cover;" alt="GIF"></div>`;
        });

        // Upgrade inline Unicode emojis to 3D Animated Emoji images (unified 3-tier fallback)
        if (typeof window.renderAnimatedTextEmojis === 'function') {
            formatted = window.renderAnimatedTextEmojis(formatted, { className: 'ap-inline-emoji ap-anim-emoji' });
        } else {
            formatted = formatted.replace(INLINE_EMOJI_REGEX, (matchedChar) => {
                const info = INLINE_EMOJI_LOOKUP[matchedChar];
                if (!info) return matchedChar;
                return `<img class="ap-inline-emoji" src="${getAnimatedEmojiUrl(info.code)}" onerror="this.onerror=null;this.src='/images/emojis/${info.file}';" alt="${matchedChar}" title="${info.name}" loading="lazy">`;
            });
        }

        formatted = formatted.replace(/\n/g, '<br>');
        return formatted;
    }

    // ── Generate Input Header Notice HTML (reusable for live profile sync updates without clearing textarea) ──
    function renderInputNoticeHtml(boxId) {
        const user = getCurrentUser();
        const pid = boxId || 'main';
        const isReply = !!boxId && boxId !== 'main';

        const displayName = user ? sanitize(user.displayName || user.name || user.email || 'Người dùng') : '';
        const userId = user ? (user._id || user.id || user.email) : '';
        const savedAva = user
            ? ((typeof avatarService !== 'undefined' ? avatarService.getAvatar(userId) : null)
               || user.avatar
               || user.avatar_url
               || user.avatarUrl
               || localStorage.getItem('ap_chosen_avatar')
               || '')
            : '';

        const nameColorClass = user && typeof getEquippedNameColorClass === 'function' ? getEquippedNameColorClass(user) : '';
        const nameColorStyle = user && typeof getEquippedNameColorStyle === 'function' ? getEquippedNameColorStyle(user) : '';

        const frameInfo = user && typeof getEquippedFrameInfo === 'function' ? getEquippedFrameInfo(user) : { type: 'none', value: '' };
        const avaInner = savedAva
            ? `<img src="${savedAva}" style="width:100%;height:100%;border-radius:50%;object-fit:cover;">`
            : `<div style="width:100%;height:100%;border-radius:50%;background:#fcd576;color:#1a1000;display:flex;align-items:center;justify-content:center;font-weight:900;">${(displayName.charAt(0) || 'U').toUpperCase()}</div>`;
        const userAvaWithFrame = typeof renderAvatarWithFrame === 'function'
            ? renderAvatarWithFrame(avaInner, 38, frameInfo)
            : avaInner;

        const userBadgeText = typeof getEquippedBadge === 'function' ? getEquippedBadge(user) : (user ? (user.equippedBadge || user.equipped_badge || user.badge || localStorage.getItem('ap_equipped_badge') || (user.role === 'admin' ? 'ADMIN TOP 1' : (user.isVip ? 'VIP PRO' : 'LV.' + (user.level || 15)))) : 'LV.15');
        const userBadgeHtml = typeof renderUserBadgeHtml === 'function' ? renderUserBadgeHtml(userBadgeText) : `<span style="font-size: 10px; font-weight: 700; background: rgba(255,255,255,0.12); color: #cbd5e1; padding: 2px 7px; border-radius: 4px;">${userBadgeText}</span>`;

        const userGender = user && typeof getUserGender === 'function' ? getUserGender(user) : (user ? (user.gender || '') : '');
        const userNameIcon = user && typeof getUserNameIcon === 'function' ? getUserNameIcon(user) : (user ? (user.nameIcon || user.name_icon || '') : '');
        const userFlairHtml = typeof renderUserFlairHtml === 'function' ? renderUserFlairHtml(userNameIcon, userGender, { size: 'xs' }) : '';

        return user
            ? `<div style="font-size: 13.5px; color: #94a3b8; margin-bottom: 14px; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; padding: 4px 6px 0 6px; overflow: visible !important;" class="ap-cmt-notice-text" data-box-id="${sanitize(pid)}">
                 <div style="display: inline-flex; align-items: center; gap: 12px; overflow: visible !important;">
                     <div style="display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; padding: 4px 6px; overflow: visible !important;">
                         ${userAvaWithFrame}
                     </div>
                     <div style="display: flex; flex-direction: column; justify-content: center; gap: 2px;">
                         <span style="font-size: 12px; color: #94a3b8; font-weight: 500; line-height: 1.2;" class="ap-cmt-notice-sub">${isReply ? 'Trả lời bình luận với tên' : 'Bình luận với tên'}</span> 
                         <div class="ap-cmt-notice-user-row" style="display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; line-height: 1.2;">
                             <strong class="ap-cmt-user-highlight ${nameColorClass}" style="${nameColorStyle}">${displayName}</strong>${userFlairHtml}
                             <span class="ap-cmt-badge-wrap" style="display: inline-flex; align-items: center; vertical-align: middle; transform: translateY(2px);">${userBadgeHtml}</span>
                         </div>
                     </div>
                 </div>
                 <div style="display: flex; align-items: center; gap: 8px;">
                     <button style="font-size: 12px; color: #94a3b8; background: none; border: none; cursor: pointer; text-decoration: underline;" onclick="try{ if(typeof authService !== 'undefined') authService.logout(); else { localStorage.removeItem('A Phim_user'); localStorage.removeItem('user'); window.location.reload(); } } catch(e){ window.location.reload(); }">Đăng xuất</button>
                     ${isReply ? `<button type="button" class="ap-reply-header-close-btn" onclick="window.actionCloseReply('${pid}')" title="Đóng trả lời" style="background: rgba(255,255,255,0.08); border: none; color: #94a3b8; width: 22px; height: 22px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; font-size: 13px; line-height: 1; cursor: pointer;">✕</button>` : ''}
                 </div>
               </div>`
            : `<div style="font-size: 13.5px; color: #94a3b8; margin-bottom: 14px; padding: 4px 6px 0 6px; display: flex; align-items: center; justify-content: space-between;" class="select-none ap-cmt-notice-text" data-box-id="${sanitize(pid)}">
                 <div>Vui lòng <span style="color: #fcd576; font-weight: 700; cursor: pointer;" onclick="if(window.showAuthModal){window.showAuthModal('login');}else{alert('Vui lòng đăng nhập!');}">đăng nhập</span> để tham gia bình luận.</div>
                 ${isReply ? `<button type="button" class="ap-reply-header-close-btn" onclick="window.actionCloseReply('${pid}')" title="Đóng trả lời" style="background: rgba(255,255,255,0.08); border: none; color: #94a3b8; width: 22px; height: 22px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; font-size: 13px; line-height: 1; cursor: pointer;">✕</button>` : ''}
               </div>`;
    }

    function refreshCommentInputHeaders() {
        const notices = document.querySelectorAll('#comments-section .ap-cmt-notice-text');
        notices.forEach(el => {
            const pid = el.getAttribute('data-box-id') || 'main';
            const tmp = document.createElement('div');
            tmp.innerHTML = renderInputNoticeHtml(pid === 'main' ? null : pid);
            if (tmp.firstElementChild && el.parentNode) {
                el.parentNode.replaceChild(tmp.firstElementChild, el);
            }
        });
    }

    // ── Generate Main Input Box HTML ─────────────────────────────────
    function renderInputForm(boxId, rootId) {
        const pid = boxId || 'main';
        const isReply = !!boxId && boxId !== 'main';
        const submitPid = rootId || boxId || '';
        const noticeHtml = renderInputNoticeHtml(boxId);

        return `
        <div class="ap-cmt-input-container" style="margin-bottom: 20px; width: 100%; box-sizing: border-box; overflow: visible !important;">
            ${noticeHtml}

            <!-- Form Container -->
            <div class="ap-cmt-form-box focus-within:border-[#fcd576]/50" style="position: relative; width: 100%; background: #181a24; border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 14px; padding: 14px 16px 12px 16px; transition: border-color 0.2s; box-sizing: border-box;">
                <textarea class="ap-cmt-textarea" 
                          id="ap-input-${pid}" 
                          placeholder="${isReply ? 'Viết câu trả lời của bạn...' : 'Viết bình luận...'}" 
                          maxlength="1000" 
                          rows="3" 
                          style="width: 100%; background: transparent; border: none; outline: none; color: #e2e8f0; resize: none; font-family: inherit; box-sizing: border-box; padding-right: 65px; min-height: 70px;"></textarea>
                <span class="ap-char-count" id="ap-count-${pid}" style="position: absolute; top: 14px; right: 24px; font-size: 11px; color: #64748b; font-weight: 500; user-select: none;">0 / 1000</span>

                <!-- Attached GIF Live Preview Card -->
                <div class="ap-attached-gif-wrap" id="ap-gif-preview-${pid}" style="display: none;">
                    <img id="ap-gif-preview-img-${pid}" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" style="width: 100%; max-height: 150px; display: block; object-fit: cover; border-radius: 10px;" alt="GIF đã chọn">
                    <button type="button" class="ap-gif-remove-btn" onclick="window.removeAttachedGif('${pid}', event)" title="Gỡ GIF">✕</button>
                </div>

                <!-- Bottom Toolbar -->
                <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; margin-top: 12px; padding-top: 10px; border-top: 1px solid rgba(255, 255, 255, 0.05);">
                    <!-- Left tools: Toggle + Emoji/GIF Picker -->
                    <div style="display: flex; align-items: center; gap: 14px;">
                        <!-- Spoiler Toggle Switch (Vivid Green Active Indicator) -->
                        <label style="display: flex; align-items: center; gap: 8px; cursor: pointer; user-select: none;">
                            <span class="ap-toggle">
                                <input type="checkbox" id="ap-spoiler-${pid}" style="opacity: 0; width: 0; height: 0; position: absolute;" onchange="const lb=this.closest('label')?.querySelector('.ap-spoiler-label'); if(lb){if(this.checked){lb.classList.add('active');}else{lb.classList.remove('active');}}">
                                <span class="ap-toggle-track"></span>
                                <span class="ap-toggle-thumb"></span>
                            </span>
                            <span class="ap-spoiler-label">Tiết lộ?</span>
                        </label>

                        <!-- Modern Emoji & GIF Button (3D Animated Icon - Portal sheet on document.body) -->
                        <div class="ap-emoji-select" id="ap-emoji-select-${pid}">
                            <button type="button" class="ap-btn-emoji-trigger" tabindex="-1" onmousedown="event.preventDefault()" onclick="window.toggleEmojiPopover('${pid}', event)">
                                <img src="${getAnimatedEmojiUrl('1f929')}" onerror="this.onerror=null;this.src='/images/emojis/smile.webp';" width="20" height="20" alt="Biểu cảm" style="width:20px;height:20px;object-fit:contain;display:block;flex-shrink:0;">
                                <span>Biểu cảm</span>
                            </button>
                        </div>
                    </div>

                    <!-- Right tool: Shortcut hint + Submit & Cancel Buttons -->
                    <div style="display: flex; align-items: center; gap: 10px;">
                        <span class="ap-send-hint">Ctrl + Enter để gửi</span>
                        ${isReply ? `
                        <button type="button" class="ap-cancel-reply-btn" onclick="window.actionCloseReply('${pid}')" style="background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.12); color: #94a3b8; font-size: 12.5px; font-weight: 600; cursor: pointer; padding: 6px 12px; border-radius: 999px; transition: all 0.2s;">
                            Hủy
                        </button>` : ''}
                        <button type="button" class="ap-send-btn" id="ap-btn-${pid}" onclick="window.submitComment('${submitPid}', '${pid}')" disabled>
                            <span>Gửi</span>
                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>
                        </button>
                    </div>
                </div>
            </div>
        </div>
        `;
    }

    // ── Expanded TikTok Reply State Persistence ──────────────────────
    window._expandedTikTokReplies = window._expandedTikTokReplies || new Set();

    // ── Generate Comment List Item ───────────────────────────────────
    function generateHtml(c, userEmail, isChild = false, rootId = null) {
        const initial = sanitize((c.name || 'K').charAt(0).toUpperCase());
        const tAgo = sanitize(timeAgo(c.timestamp));
        const txt = formatCommentText(c.text);
        const localHidden = localStorage.getItem('ap_hide_' + c.id) === '1';
        const isDisliked = localHidden;

        // TikTok Reaction State
        const localLiked = localStorage.getItem('ap_like_' + c.id) === '1';
        let isUserLiked = false;
        let totalLikes = 0;

        if (c.reactions && typeof c.reactions === 'object') {
            for (const [rType, uList] of Object.entries(c.reactions)) {
                const cnt = Array.isArray(uList) ? uList.length : (typeof uList === 'number' ? uList : 0);
                if (rType === 'like' || rType === 'love') {
                    totalLikes += cnt;
                }
                if (Array.isArray(uList) && userEmail && uList.includes(userEmail)) {
                    isUserLiked = true;
                }
            }
        }
        if (Array.isArray(c.likedBy)) {
            totalLikes = Math.max(totalLikes, c.likedBy.length);
            if (userEmail && c.likedBy.includes(userEmail)) isUserLiked = true;
        }
        if (Array.isArray(c.likes)) {
            totalLikes = Math.max(totalLikes, c.likes.length);
            if (userEmail && c.likes.includes(userEmail)) isUserLiked = true;
        }

        // Apply local storage override
        if (localLiked) {
            if (!isUserLiked) {
                totalLikes += 1;
                isUserLiked = true;
            }
        } else if (localStorage.getItem('ap_like_' + c.id) === '0') {
            if (isUserLiked) {
                totalLikes = Math.max(0, totalLikes - 1);
                isUserLiked = false;
            }
        }

        // Custom Name Colors for Comment Author (2026 Dual-Mode CSS Class Driven — Auto Light/Dark!)
        // Only apply local aesthetic overrides when authService has an active non-expired token (never bleed stale zombie localStorage!)
        const currentUser = getCurrentUser();
        const hasActiveAuthSession = Boolean(
            typeof window !== 'undefined' &&
            window.authService &&
            typeof window.authService.getToken === 'function' &&
            window.authService.getToken() &&
            !window.authService._tokenExpired
        );
        const curUid = currentUser ? String(currentUser.id || currentUser._id || '').trim() : '';
        const cmtUid = c.userId ? String(c.userId).trim() : '';
        const isOwnAuthor = Boolean(
            hasActiveAuthSession &&
            currentUser &&
            (
                (curUid && cmtUid && curUid === cmtUid) ||
                (currentUser.email && c.email && String(currentUser.email).toLowerCase() === String(c.email).toLowerCase())
            )
        );
        let resolvedColorId = c.equippedColor || '';
        if (isOwnAuthor && typeof getEquippedColorId === 'function') {
            const liveColor = getEquippedColorId(currentUser);
            if (liveColor) resolvedColorId = liveColor;
        }
        const cleanColorId = (resolvedColorId && resolvedColorId !== 'color_default' && resolvedColorId !== 'none')
            ? String(resolvedColorId).replace(/[^a-z0-9_-]/gi, '')
            : '';
        const nameColorClass = cleanColorId
            ? `ap-nc-${cleanColorId} has-custom-name-color`
            : (c.nameColorClass || 'ap-nc-color_default');

        // Flair Icon + Gender Symbol (plinh 🍑 ∞) — Rendered outside gradient text clip!
        let resolvedGender = c.gender || '';
        let resolvedNameIcon = c.nameIcon || '';
        if (isOwnAuthor) {
            if (typeof getUserGender === 'function') {
                const liveGender = getUserGender(currentUser);
                if (liveGender) resolvedGender = liveGender;
            }
            const hasLocalIconKey = (
                currentUser.nameIcon !== undefined ||
                currentUser.name_icon !== undefined ||
                (typeof localStorage !== 'undefined' && localStorage.getItem('ap_user_name_icon') !== null)
            );
            if (hasLocalIconKey && typeof getUserNameIcon === 'function') {
                resolvedNameIcon = getUserNameIcon(currentUser);
            }
        }
        const flairHtml = typeof renderUserFlairHtml === 'function'
            ? renderUserFlairHtml(resolvedNameIcon, resolvedGender, { size: 'xs' })
            : '';

        // Badge / Level / Role rendering via modern SVG badge helper
        let liveOwnBadge = '';
        if (isOwnAuthor && typeof getEquippedBadge === 'function') {
            liveOwnBadge = getEquippedBadge(currentUser) || '';
        }
        const authorBadgeText = liveOwnBadge || c.badge || (c.userRole === 'admin' ? 'ADMIN TOP 1' : (c.level ? ('LV.' + c.level) : 'LV.15'));
        const badgeHtml = typeof renderUserBadgeHtml === 'function' 
            ? renderUserBadgeHtml(authorBadgeText, c.badgeClass) 
            : `<span class="ap-cmt-badge">${sanitize(authorBadgeText)}</span>`;

        // 3D Cosmic Star Icon matching Image 1 in header menu
        const cosmicStarIconHtml = typeof renderCosmicStarSvg === 'function' 
            ? renderCosmicStarSvg(18) 
            : `<span class="ap-vip-modern-badge" title="Thành viên nổi bật" style="display:inline-flex; align-items:center; justify-content:center; flex-shrink:0; vertical-align:middle; margin-left:3px; line-height:1;"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" style="display:block; filter:drop-shadow(0 2px 6px rgba(129,140,248,0.7)); overflow:visible;"><defs><linearGradient id="facetNW_fb" x1="12" y1="1.5" x2="10" y2="12" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#ffffff"/><stop offset="100%" stop-color="#a5b4fc"/></linearGradient><linearGradient id="facetNE_fb" x1="12" y1="1.5" x2="14" y2="12" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#e0e7ff"/><stop offset="100%" stop-color="#818cf8"/></linearGradient><linearGradient id="facetEN_fb" x1="22.5" y1="12" x2="12" y2="9.5" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#c084fc"/><stop offset="100%" stop-color="#a855f7"/></linearGradient><linearGradient id="facetES_fb" x1="22.5" y1="12" x2="12" y2="14.5" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#f472b6"/><stop offset="100%" stop-color="#c026d3"/></linearGradient><linearGradient id="facetSE_fb" x1="12" y1="22.5" x2="14" y2="12" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#ec4899"/><stop offset="100%" stop-color="#9333ea"/></linearGradient><linearGradient id="facetSW_fb" x1="12" y1="22.5" x2="10" y2="12" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#7c3aed"/><stop offset="100%" stop-color="#4f46e5"/></linearGradient><linearGradient id="facetWS_fb" x1="1.5" y1="12" x2="12" y2="14.5" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#38bdf8"/><stop offset="100%" stop-color="#2563eb"/></linearGradient><linearGradient id="facetWN_fb" x1="1.5" y1="12" x2="12" y2="9.5" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#67e8f9"/><stop offset="100%" stop-color="#6366f1"/></linearGradient></defs><polygon points="12,1.5 9.5,9.5 12,12" fill="url(#facetNW_fb)"/><polygon points="12,1.5 14.5,9.5 12,12" fill="url(#facetNE_fb)"/><polygon points="22.5,12 14.5,9.5 12,12" fill="url(#facetEN_fb)"/><polygon points="22.5,12 14.5,14.5 12,12" fill="url(#facetES_fb)"/><polygon points="12,22.5 14.5,14.5 12,12" fill="url(#facetSE_fb)"/><polygon points="12,22.5 9.5,14.5 12,12" fill="url(#facetSW_fb)"/><polygon points="1.5,12 9.5,14.5 12,12" fill="url(#facetWS_fb)"/><polygon points="1.5,12 9.5,9.5 12,12" fill="url(#facetWN_fb)"/><polygon points="12,8.5 13.8,12 12,15.5 10.2,12" fill="#ffffff" opacity="0.9"/><circle cx="20" cy="4" r="1.3" fill="#e0e7ff" opacity="0.95"/><circle cx="4" cy="20" r="1.1" fill="#c084fc" opacity="0.9"/></svg></span>`;

        const currentRootId = rootId || c.id;

        // ── TIKTOK REPLIES DISPLAY SYSTEM (IMAGE 1 & IMAGE 2) ──
        let repliesHtml = '';
        if (c.replies && c.replies.length > 0) {
            const repliesCount = c.replies.length;
            
            if (repliesCount === 1) {
                // Rule 1: Exactly 1 reply -> Show directly under parent comment, NO button, matching Image 1 bottom
                const singleReplyHtml = generateHtml(c.replies[0], userEmail, true, currentRootId);
                repliesHtml = `
                <div class="ap-cmt-replies tiktok-replies-wrap" id="replies-wrap-${c.id}">
                    ${singleReplyHtml}
                </div>`;
            } else {
                // Rule 2: 2 or more replies -> Hidden by default, show "Xem {N} câu trả lời ⌄", matching Image 1 top
                const isExpanded = window._expandedTikTokReplies && window._expandedTikTokReplies.has(c.id);
                const allRepliesHtml = c.replies.map(r => generateHtml(r, userEmail, true, currentRootId)).join('');
                
                repliesHtml = `
                <div class="tiktok-replies-section" id="tiktok-replies-sec-${c.id}">
                    <div class="tiktok-toggle-replies-btn" id="show-replies-btn-${c.id}" 
                         style="display: ${isExpanded ? 'none' : 'inline-flex'};" 
                         onclick="window.toggleTikTokReplies('${c.id}', true)">
                        <span class="tiktok-dash-line"></span>
                        <span class="tiktok-toggle-text">Xem ${repliesCount} câu trả lời</span>
                        <svg class="tiktok-chevron-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M6 9l6 6 6-6"/>
                        </svg>
                    </div>

                    <div class="ap-cmt-replies tiktok-replies-wrap tiktok-collapsible-replies" 
                         id="replies-box-${c.id}" 
                         style="display: ${isExpanded ? 'flex' : 'none'};">
                        ${allRepliesHtml}
                        <!-- Rule 3: Collapse button "Ẩn ⌃" placed right below the last reply, matching Image 2 -->
                        <div class="tiktok-collapse-replies-btn" onclick="window.toggleTikTokReplies('${c.id}', false)">
                            <span class="tiktok-dash-line"></span>
                            <span class="tiktok-toggle-text">Ẩn</span>
                            <svg class="tiktok-chevron-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                                <path d="M18 15l-6-6-6 6"/>
                            </svg>
                        </div>
                    </div>
                </div>`;
            }
        }

        // Frame Info (strictly isolated per comment author — NEVER bleed viewer's localStorage onto other users' comments!)
        let frameInfo = { type: 'none', value: '' };
        if (isOwnAuthor) {
            frameInfo = typeof getEquippedFrameInfo === 'function'
                ? getEquippedFrameInfo(currentUser)
                : { type: 'none', value: '' };
        } else {
            const authorFrameId = typeof c.equippedFrame === 'string' ? c.equippedFrame.trim() : '';
            if (authorFrameId === 'frame_none' || authorFrameId === 'none') {
                frameInfo = { type: 'none', value: '' };
            } else if (typeof getEquippedFrameInfo === 'function') {
                frameInfo = getEquippedFrameInfo({
                    equippedFrame: authorFrameId,
                    equippedFrameUrl: c.equippedFrameUrl || c.frameUrl || '',
                    equippedFrameClass: c.equippedFrameClass || c.frameClass || ''
                });
            } else if (c.equippedFrameUrl || c.frameUrl) {
                frameInfo = { type: 'url', value: c.equippedFrameUrl || c.frameUrl };
            } else if (c.equippedFrameClass || c.frameClass) {
                frameInfo = { type: 'class', value: c.equippedFrameClass || c.frameClass };
            }
        }

        const liveOwnAvatar = isOwnAuthor && currentUser
            ? (currentUser.avatar || currentUser.avatar_url || localStorage.getItem('user_avatar') || '')
            : '';
        const effectiveAvatarUrl = (liveOwnAvatar && !/api\.dicebear\.com/i.test(liveOwnAvatar))
            ? liveOwnAvatar
            : c.avatarUrl;
        const rawCmtAva = (effectiveAvatarUrl && !/api\.dicebear\.com/i.test(effectiveAvatarUrl))
            ? effectiveAvatarUrl
            : (typeof getDefaultAnimeAvatar === 'function'
                ? getDefaultAnimeAvatar(c.userId || c.email || c.name || 'user', resolvedGender)
                : '/images/avatars/anime-girl-1.webp');
        const avaInnerList = `<img src="${sanitize(rawCmtAva)}" alt="${sanitize(c.name || 'User')}" loading="lazy" decoding="async" onerror="if(!this.dataset.fb){this.dataset.fb='1';this.src='/images/avatars/anime-girl-1.webp';}" style="width:100% !important; height:100% !important; border-radius:50% !important; object-fit:cover !important; display:block !important; position:relative; z-index:2;">`;

        // Render avatar: no gold frame/ring for normal users without equipped shop frame
        const userAva = (frameInfo && frameInfo.type !== 'none' && typeof renderAvatarWithFrame === 'function')
            ? renderAvatarWithFrame(avaInnerList, isChild ? 30 : 38, frameInfo)
            : `<div class="ap-cmt-avatar-clean" style="width:${isChild ? 30 : 38}px; height:${isChild ? 30 : 38}px; border-radius:50%; overflow:hidden; display:flex; align-items:center; justify-content:center; flex-shrink:0; position:relative; z-index:1; border:none !important; box-shadow:none !important; background:transparent !important;">${avaInnerList}</div>`;

        return `
        <div class="ap-cmt-item ${isDisliked ? 'is-disliked-hidden' : ''}" data-id="${c.id}">
            <div class="ap-cmt-main-row">
                <div style="display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; padding: 4px 6px; overflow: visible !important;">
                    ${userAva}
                </div>
                <div class="ap-cmt-body">
                    <div class="ap-cmt-info">
                        ${badgeHtml}
                        <span class="ap-cmt-name ${nameColorClass}">${sanitize(c.name)}</span>${flairHtml}
                        ${!isChild && c.episodeInfo ? `<span class="ap-ep-tag"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg> ${sanitize(c.episodeInfo)}</span>` : ''}
                    </div>
                    
                    ${c.isSpoiler
                        ? `<div class="ap-cmt-text is-spoiler" onclick="this.classList.add('revealed')" title="Chạm để xem nội dung tiết lộ"><span class="ap-spoiler-pill">👁️ Tiết lộ nội dung · Chạm để xem</span><span class="ap-spoiler-body">${txt}</span></div>`
                        : `<div class="ap-cmt-text">${txt}</div>`}
                    
                    <!-- ── TIKTOK ACTIONS ROW (IMAGE 1 & IMAGE 2) ── -->
                    <div class="ap-cmt-actions-bottom tiktok-actions-row">
                        <div class="tiktok-actions-left">
                            <span class="ap-cmt-time">${tAgo}</span>
                            <button type="button" class="ap-action-reply-btn" onclick="window.actionReplyToggle('${c.id}', '${currentRootId}')">Trả lời</button>
                        </div>

                        <div class="tiktok-actions-right">
                            <!-- TikTok Heart (Like) Icon + Count -->
                            <button type="button" class="tiktok-react-btn tiktok-heart-btn ${isUserLiked ? 'active' : ''}" 
                                    onclick="window.actionTikTokReact('${c.id}', 'like', event)" 
                                    title="Thích" aria-label="Thích">
                                <svg class="tiktok-heart-icon" viewBox="0 0 24 24" width="17" height="17" fill="${isUserLiked ? '#fe2c55' : 'none'}" stroke="${isUserLiked ? '#fe2c55' : 'currentColor'}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                                    <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
                                </svg>
                                <span class="tiktok-count tiktok-heart-count" style="${totalLikes > 0 ? '' : 'display:none;'}">${totalLikes > 0 ? totalLikes : ''}</span>
                            </button>

                            <!-- TikTok Dislike (Thumbs down) Icon -->
                            <button type="button" class="tiktok-react-btn tiktok-dislike-btn ${isDisliked ? 'active' : ''}" 
                                    onclick="window.actionTikTokReact('${c.id}', 'dislike', event)" 
                                    title="Không thích" aria-label="Không thích">
                                <svg class="tiktok-dislike-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                                    <path d="M17 14V2"/>
                                    <path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22h-1.5a1.5 1.5 0 0 1-1.5-1.5z"/>
                                </svg>
                            </button>
                        </div>
                    </div>
                </div>
            </div>
            
            <div class="ap-reply-form-container" id="reply-form-${c.id}"></div>

            ${repliesHtml}
        </div>
        `;
    }

    // ── Global Handlers for TikTok Replies & Reactions ─────────────────
    window.toggleTikTokReplies = function(commentId, expand) {
        const box = document.getElementById(`replies-box-${commentId}`);
        const showBtn = document.getElementById(`show-replies-btn-${commentId}`);
        
        if (expand) {
            window._expandedTikTokReplies.add(commentId);
            if (box) {
                box.style.display = 'flex';
                box.style.animation = 'ap-in 0.22s ease';
            }
            if (showBtn) {
                showBtn.style.display = 'none';
            }
        } else {
            window._expandedTikTokReplies.delete(commentId);
            if (box) {
                box.style.display = 'none';
            }
            if (showBtn) {
                showBtn.style.display = 'inline-flex';
            }
        }
    };

    window.actionToggleReplies = function(cmtId) {
        const box = document.getElementById(`replies-box-${cmtId}`);
        const isHidden = !box || box.style.display === 'none';
        window.toggleTikTokReplies(cmtId, isHidden);
    };

    window.actionTikTokReact = function(commentId, type, event) {
        if (event) {
            event.stopPropagation();
            event.preventDefault();
        }

        const user = getCurrentUser();
        let userKey = user ? (user.email || user.id || user._id) : (localStorage.getItem('ap_guest_react_id') || '');
        if (!userKey) {
            userKey = 'guest_' + Math.random().toString(36).substr(2, 9);
            localStorage.setItem('ap_guest_react_id', userKey);
        }

        const cmtItem = document.querySelector(`.ap-cmt-item[data-id="${commentId}"]`);
        const heartBtn = cmtItem ? cmtItem.querySelector('.tiktok-heart-btn') : null;
        const dislikeBtn = cmtItem ? cmtItem.querySelector('.tiktok-dislike-btn') : null;
        const heartCountEl = heartBtn ? heartBtn.querySelector('.tiktok-heart-count') : null;

        const isCurrentlyLiked = localStorage.getItem('ap_like_' + commentId) === '1';
        const isCurrentlyDisliked = localStorage.getItem('ap_hide_' + commentId) === '1';

        const slug = (window.firebaseComments && window.firebaseComments.currentSlug) || 'main';

        if (type === 'like') {
            const nextLiked = !isCurrentlyLiked;
            if (nextLiked) {
                localStorage.setItem('ap_like_' + commentId, '1');
                if (typeof saveStoredReaction === 'function') {
                    saveStoredReaction(slug, commentId, 'like', userKey);
                }
                if (heartBtn) heartBtn.classList.add('active');
                
                // If it was disliked, undo dislike and unblur comment
                if (isCurrentlyDisliked) {
                    localStorage.removeItem('ap_hide_' + commentId);
                    if (dislikeBtn) dislikeBtn.classList.remove('active');
                    if (cmtItem) cmtItem.classList.remove('is-disliked-hidden');
                }

                // Update count in UI immediately to the right of heart
                let count = heartCountEl ? (parseInt(heartCountEl.textContent.trim()) || 0) : 0;
                count += 1;
                if (heartCountEl) {
                    heartCountEl.textContent = count;
                    heartCountEl.style.display = 'inline-block';
                } else if (heartBtn) {
                    heartBtn.insertAdjacentHTML('beforeend', `<span class="tiktok-count tiktok-heart-count" style="display:inline-block;">${count}</span>`);
                }

                const svg = heartBtn ? heartBtn.querySelector('.tiktok-heart-icon') : null;
                const svgPath = heartBtn ? heartBtn.querySelector('.tiktok-heart-icon path') : null;
                if (svg) {
                    svg.style.setProperty('fill', '#fe2c55', 'important');
                    svg.style.setProperty('stroke', '#fe2c55', 'important');
                }
                if (svgPath) {
                    svgPath.style.setProperty('fill', '#fe2c55', 'important');
                    svgPath.style.setProperty('stroke', '#fe2c55', 'important');
                }
            } else {
                localStorage.setItem('ap_like_' + commentId, '0');
                if (typeof saveStoredReaction === 'function') {
                    saveStoredReaction(slug, commentId, null, userKey);
                }
                if (heartBtn) heartBtn.classList.remove('active');

                if (heartCountEl) {
                    let count = parseInt(heartCountEl.textContent.trim()) || 1;
                    count = Math.max(0, count - 1);
                    if (count > 0) {
                        heartCountEl.textContent = count;
                        heartCountEl.style.display = 'inline-block';
                    } else {
                        heartCountEl.textContent = '';
                        heartCountEl.style.display = 'none';
                    }
                }

                const svg = heartBtn ? heartBtn.querySelector('.tiktok-heart-icon') : null;
                const svgPath = heartBtn ? heartBtn.querySelector('.tiktok-heart-icon path') : null;
                if (svg) {
                    svg.style.setProperty('fill', 'none', 'important');
                    svg.style.removeProperty('stroke');
                }
                if (svgPath) {
                    svgPath.style.setProperty('fill', 'none', 'important');
                    svgPath.style.removeProperty('stroke');
                }
            }

            // Sync with backend API (broadcast AFTER server save so Home & other tabs read updated count)
            try {
                fetch(`${API_URL}/comments/${encodeURIComponent(commentId)}/react`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ slug, reactionType: nextLiked ? 'like' : null, userKey })
                }).then(() => {
                    if (window.firebaseComments && typeof window.firebaseComments._notifySynced === 'function') {
                        window.firebaseComments._notifySynced({ type: 'reaction_updated', slug, commentId, reactionType: nextLiked ? 'like' : null, userKey });
                    }
                }).catch(() => {});
            } catch(e) {}

        } else if (type === 'dislike') {
            const nextDisliked = !isCurrentlyDisliked;
            if (nextDisliked) {
                localStorage.setItem('ap_hide_' + commentId, '1');
                if (dislikeBtn) dislikeBtn.classList.add('active');

                // If currently liked, remove like
                if (isCurrentlyLiked) {
                    localStorage.setItem('ap_like_' + commentId, '0');
                    if (typeof saveStoredReaction === 'function') {
                        saveStoredReaction(slug, commentId, null, userKey);
                    }
                    if (heartBtn) heartBtn.classList.remove('active');
                    if (heartCountEl) {
                        let count = parseInt(heartCountEl.textContent.trim()) || 1;
                        count = Math.max(0, count - 1);
                        if (count > 0) {
                            heartCountEl.textContent = count;
                            heartCountEl.style.display = 'inline-block';
                        } else {
                            heartCountEl.textContent = '';
                            heartCountEl.style.display = 'none';
                        }
                    }
                    const svg = heartBtn ? heartBtn.querySelector('.tiktok-heart-icon') : null;
                    if (svg) {
                        svg.setAttribute('fill', 'none');
                        svg.setAttribute('stroke', 'currentColor');
                    }
                    try {
                        fetch(`${API_URL}/comments/${encodeURIComponent(commentId)}/react`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ slug, reactionType: null, userKey })
                        }).then(() => {
                            if (window.firebaseComments && typeof window.firebaseComments._notifySynced === 'function') {
                                window.firebaseComments._notifySynced({ type: 'reaction_updated', slug, commentId, reactionType: null, userKey });
                            }
                        }).catch(() => {});
                    } catch(e) {}
                }

                // Che mờ / Ẩn bình luận
                if (cmtItem) {
                    cmtItem.classList.add('is-disliked-hidden');
                }
                showToast('Đã làm mờ bình luận không thích', 'info');
            } else {
                localStorage.removeItem('ap_hide_' + commentId);
                if (dislikeBtn) dislikeBtn.classList.remove('active');
                if (cmtItem) {
                    cmtItem.classList.remove('is-disliked-hidden');
                }
                showToast('Đã bỏ ẩn bình luận', 'info');
            }
        }
    };

    window.actionReact = function(commentId, reactionType, event) {
        window.actionTikTokReact(commentId, reactionType === 'dislike' ? 'dislike' : 'like', event);
    };

    window.actionReplyToggle = function(clickId, rootId) {
        const user = getCurrentUser();
        if (!user) { window.showAuthModal && window.showAuthModal('login'); return; }

        if(!rootId) rootId = clickId;

        const box = document.getElementById(`reply-form-${clickId}`);
        if (!box) return;
        
        document.querySelectorAll('.ap-reply-form-container.active').forEach(el => {
            if (el.id !== `reply-form-${clickId}`) {
                el.innerHTML = ''; el.classList.remove('active');
            }
        });

        if (box.classList.contains('active')) {
            box.innerHTML = ''; box.classList.remove('active');
        } else {
            box.innerHTML = renderInputForm(clickId, rootId);
            box.classList.add('active');
            setupInputEvents(clickId);
            const inputEl = document.getElementById(`ap-input-${clickId}`);
            if (inputEl) inputEl.focus();
        }
    };

    window.actionCloseReply = function(clickId) {
        if (clickId && clickId !== 'main') {
            const box = document.getElementById(`reply-form-${clickId}`);
            if (box) {
                box.innerHTML = '';
                box.classList.remove('active');
            }
        } else {
            document.querySelectorAll('.ap-reply-form-container.active').forEach(el => {
                el.innerHTML = '';
                el.classList.remove('active');
            });
        }
    };

    // Tự động đóng khung trả lời khi user click hoặc chạm tay ở khu vực xung quanh
    (function initOutsideReplyDismiss() {
        let touchStartX = 0, touchStartY = 0, isTouchMoving = false;

        document.addEventListener('touchstart', function(e) {
            if (!e.touches || e.touches.length === 0) return;
            touchStartX = e.touches[0].clientX;
            touchStartY = e.touches[0].clientY;
            isTouchMoving = false;
        }, { passive: true });

        document.addEventListener('touchmove', function(e) {
            if (!e.touches || e.touches.length === 0) return;
            const dx = Math.abs(e.touches[0].clientX - touchStartX);
            const dy = Math.abs(e.touches[0].clientY - touchStartY);
            if (dx > 10 || dy > 10) {
                isTouchMoving = true;
            }
        }, { passive: true });

        function handleOutsideDismiss(target) {
            const activeForms = document.querySelectorAll('.ap-reply-form-container.active');
            if (!activeForms.length) return;

            // Không đóng nếu thao tác bên trong form trả lời hoặc nút bấm trả lời / biểu cảm
            if (target.closest('.ap-reply-form-container') ||
                target.closest('.ap-action-reply-btn') ||
                target.closest('.ap-emoji-popover') ||
                target.closest('#ap-emoji-mobile-backdrop') ||
                target.closest('.ap-btn-emoji-trigger') ||
                target.closest('.fb-reaction-popover') ||
                target.closest('.fb-react-btn')) {
                return;
            }

            activeForms.forEach(el => {
                el.innerHTML = '';
                el.classList.remove('active');
            });
        }

        document.addEventListener('touchend', function(e) {
            if (isTouchMoving) return; // User đang cuộn trang, không phải chạm ra ngoài
            const target = e.target;
            if (target) handleOutsideDismiss(target);
        }, { passive: true });

        document.addEventListener('click', function(e) {
            if (e.target) handleOutsideDismiss(e.target);
        });
    })();

    window.actionToggleMore = function(commentId) {
        const mId = `ap-menu-${commentId}`;
        document.querySelectorAll('.ap-dropdown-menu').forEach(menu => {
            if (menu.id !== mId) menu.classList.remove('show');
        });
        const m = document.getElementById(mId);
        if (m) m.classList.toggle('show');
    };

    function isMobileEmojiMode() {
        return window.innerWidth <= 768 || (window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches && window.innerWidth <= 1024);
    }

    let _emojiPortalEl = null;
    let _emojiBackdropEl = null;
    let _emojiActivePid = null;
    let _emojiAnchorBtn = null;
    let _emojiOpenTimer = null;

    function ensureEmojiPortal() {
        if (!_emojiBackdropEl) {
            _emojiBackdropEl = document.getElementById('ap-emoji-mobile-backdrop');
            if (!_emojiBackdropEl) {
                _emojiBackdropEl = document.createElement('div');
                _emojiBackdropEl.id = 'ap-emoji-mobile-backdrop';
                _emojiBackdropEl.addEventListener('click', (e) => {
                    e.stopPropagation();
                    window.closeEmojiPopover();
                });
                _emojiBackdropEl.addEventListener('touchmove', (e) => {
                    e.preventDefault();
                }, { passive: false });
                document.body.appendChild(_emojiBackdropEl);
            }
        }
        if (!_emojiPortalEl) {
            _emojiPortalEl = document.getElementById('ap-emoji-portal-sheet');
            if (!_emojiPortalEl) {
                _emojiPortalEl = document.createElement('div');
                _emojiPortalEl.id = 'ap-emoji-portal-sheet';
                _emojiPortalEl.className = 'ap-emoji-popover';
                _emojiPortalEl.setAttribute('role', 'dialog');
                _emojiPortalEl.setAttribute('aria-label', 'Chọn biểu cảm hoặc GIF');
                _emojiPortalEl.addEventListener('click', (e) => e.stopPropagation());
                document.body.appendChild(_emojiPortalEl);
            }
        }
        return { portal: _emojiPortalEl, backdrop: _emojiBackdropEl };
    }

    function positionDesktopEmojiPortal() {
        if (!_emojiPortalEl || !_emojiPortalEl.classList.contains('show') || _emojiPortalEl.classList.contains('is-mobile-sheet')) return;
        if (!_emojiAnchorBtn || !_emojiAnchorBtn.isConnected) {
            window.closeEmojiPopover();
            return;
        }
        const rect = _emojiAnchorBtn.getBoundingClientRect();
        if (rect.bottom < 0 || rect.top > window.innerHeight) {
            window.closeEmojiPopover();
            return;
        }
        const popW = Math.min(332, window.innerWidth - 24);
        const popH = _emojiPortalEl.offsetHeight || 292;
        const left = Math.max(12, Math.min(rect.left, window.innerWidth - popW - 12));
        const spaceAbove = rect.top - 12;
        const spaceBelow = window.innerHeight - rect.bottom - 12;
        let top;
        if (spaceAbove >= popH + 8 || spaceAbove >= spaceBelow) {
            top = Math.max(12, rect.top - popH - 10);
        } else {
            top = Math.min(window.innerHeight - popH - 12, rect.bottom + 10);
        }
        _emojiPortalEl.style.left = Math.round(left) + 'px';
        _emojiPortalEl.style.top = Math.round(top) + 'px';
        _emojiPortalEl.style.bottom = 'auto';
        _emojiPortalEl.style.right = 'auto';
    }

    window.closeEmojiPopover = function(event) {
        if (event) { event.stopPropagation(); }
        if (_emojiOpenTimer) { clearTimeout(_emojiOpenTimer); _emojiOpenTimer = null; }
        if (_emojiPortalEl) _emojiPortalEl.classList.remove('show');
        if (_emojiBackdropEl) _emojiBackdropEl.classList.remove('show');
        document.querySelectorAll('.ap-emoji-popover.show').forEach(p => p.classList.remove('show'));
        _emojiActivePid = null;
        _emojiAnchorBtn = null;
    };

    window.toggleEmojiPopover = function(pid, event) {
        if (event) { event.stopPropagation(); }
        if (_emojiOpenTimer) { clearTimeout(_emojiOpenTimer); _emojiOpenTimer = null; }
        const { portal, backdrop } = ensureEmojiPortal();
        const isSameOpen = portal.classList.contains('show') && _emojiActivePid === pid;
        if (isSameOpen) {
            window.closeEmojiPopover();
            return;
        }

        const ta = document.getElementById(`ap-input-${pid}`);
        const mobileMode = isMobileEmojiMode();
        let wasTaFocused = false;
        if (ta) {
            const s = ta.selectionStart != null ? ta.selectionStart : ta.value.length;
            const e = ta.selectionEnd != null ? ta.selectionEnd : ta.value.length;
            ta.dataset.selStart = String(s);
            ta.dataset.selEnd = String(e);
            wasTaFocused = mobileMode && document.activeElement === ta;
            if (wasTaFocused) {
                ta.blur();
            }
        }

        _emojiActivePid = pid;
        _emojiAnchorBtn = (event && event.currentTarget && event.currentTarget.closest)
            ? (event.currentTarget.closest('.ap-btn-emoji-trigger') || event.currentTarget)
            : document.querySelector(`#ap-emoji-select-${pid} .ap-btn-emoji-trigger`);

        if (portal.dataset.renderedPid !== String(pid) || !portal.innerHTML.trim()) {
            portal.innerHTML = renderEmojiPickerHtml(pid);
            portal.dataset.renderedPid = String(pid);
        } else {
            window.toggleGifView(pid, false);
        }

        const showMobileSheet = () => {
            if (_emojiActivePid !== pid) return;
            portal.classList.add('is-mobile-sheet');
            portal.style.left = '';
            portal.style.top = '';
            portal.style.right = '';
            portal.style.bottom = '';
            backdrop.classList.add('show');
            portal.classList.add('show');
            if (window.scrollX !== 0) {
                try { window.scrollTo(0, window.scrollY); } catch (_) {}
            }
        };

        if (mobileMode) {
            // Nếu bàn phím iOS đang mở -> chờ 140ms cho bàn phím hạ hẳn rồi mới hiện sheet, tránh nhảy khung theo viewport resize
            if (wasTaFocused) {
                _emojiOpenTimer = setTimeout(showMobileSheet, 140);
            } else {
                showMobileSheet();
            }
        } else {
            portal.classList.remove('is-mobile-sheet');
            backdrop.classList.remove('show');
            portal.classList.add('show');
            positionDesktopEmojiPortal();
        }
    };

    window.toggleGifView = function(pid, showGif, event) {
        if (event) { event.stopPropagation(); }
        const emojiView = document.getElementById(`ap-emoji-view-${pid}`);
        const gifView = document.getElementById(`ap-gif-view-${pid}`);
        const tabEmoji = document.getElementById(`ap-tab-emoji-${pid}`);
        const tabGif = document.getElementById(`ap-tab-gif-${pid}`);
        if (emojiView && gifView) {
            emojiView.style.display = showGif ? 'none' : 'block';
            gifView.style.display = showGif ? 'block' : 'none';
        }
        if (tabEmoji) tabEmoji.classList.toggle('active', !showGif);
        if (tabGif) tabGif.classList.toggle('active', !!showGif);
    };

    window.insertCommentEmoji = function(emoji, pid, event) {
        if (event) { event.stopPropagation(); }
        const ta = document.getElementById(`ap-input-${pid}`);
        if (!ta) return;

        const mobileMode = isMobileEmojiMode();
        const isFocused = (document.activeElement === ta);
        let start = isFocused && ta.selectionStart != null
            ? ta.selectionStart
            : (ta.dataset.selStart != null ? Math.min(Number(ta.dataset.selStart), ta.value.length) : ta.value.length);
        let end = isFocused && ta.selectionEnd != null
            ? ta.selectionEnd
            : (ta.dataset.selEnd != null ? Math.min(Number(ta.dataset.selEnd), ta.value.length) : start);
        if (isNaN(start) || start < 0) start = ta.value.length;
        if (isNaN(end) || end < start) end = start;

        const val = ta.value;
        ta.value = val.substring(0, start) + emoji + val.substring(end);
        const nextPos = start + emoji.length;
        ta.dataset.selStart = String(nextPos);
        ta.dataset.selEnd = String(nextPos);

        // Trên Desktop giữ focus mượt không cuộn trang; trên Mobile KHÔNG gọi ta.focus() để tránh bật bàn phím & giật/dịch trang
        if (!mobileMode) {
            try { ta.focus({ preventScroll: true }); } catch (_) { ta.focus(); }
            try { ta.selectionStart = ta.selectionEnd = nextPos; } catch (_) {}
        }

        ta.dispatchEvent(new Event('input', { bubbles: true }));
    };

    window.insertCommentGif = function(gifUrl, pid, event) {
        if (event) { event.stopPropagation(); }
        const ta = document.getElementById(`ap-input-${pid}`);
        const preview = document.getElementById(`ap-gif-preview-${pid}`);
        const previewImg = document.getElementById(`ap-gif-preview-img-${pid}`);
        const sb = document.getElementById(`ap-btn-${pid}`);

        if (ta && preview && previewImg) {
            ta.dataset.attachedGif = gifUrl;
            previewImg.src = gifUrl;
            preview.style.display = 'block';
            if (sb) {
                sb.disabled = false;
                sb.style.opacity = '1';
            }
        }

        window.closeEmojiPopover();
    };

    window.removeAttachedGif = function(pid, event) {
        if (event) { event.stopPropagation(); }
        const ta = document.getElementById(`ap-input-${pid}`);
        const preview = document.getElementById(`ap-gif-preview-${pid}`);
        const previewImg = document.getElementById(`ap-gif-preview-img-${pid}`);
        const sb = document.getElementById(`ap-btn-${pid}`);

        if (ta) {
            delete ta.dataset.attachedGif;
        }
        if (previewImg) previewImg.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
        if (preview) preview.style.display = 'none';

        if (ta && sb) {
            sb.disabled = ta.value.trim().length < 1;
        }
    };

    // Close emoji popovers on click outside / Escape; keep desktop popover anchored on scroll
    document.addEventListener('click', (e) => {
        if (!e.target.closest('.ap-emoji-select') && !e.target.closest('.ap-emoji-popover')) {
            window.closeEmojiPopover();
        }
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && _emojiPortalEl && _emojiPortalEl.classList.contains('show')) {
            window.closeEmojiPopover();
        }
    });
    window.addEventListener('scroll', () => {
        if (_emojiPortalEl && _emojiPortalEl.classList.contains('show') && !_emojiPortalEl.classList.contains('is-mobile-sheet')) {
            positionDesktopEmojiPortal();
        }
    }, { passive: true });
    window.addEventListener('resize', () => {
        if (_emojiPortalEl && _emojiPortalEl.classList.contains('show')) {
            if (isMobileEmojiMode()) {
                _emojiPortalEl.classList.add('is-mobile-sheet');
                if (_emojiBackdropEl) _emojiBackdropEl.classList.add('show');
            } else {
                _emojiPortalEl.classList.remove('is-mobile-sheet');
                if (_emojiBackdropEl) _emojiBackdropEl.classList.remove('show');
                positionDesktopEmojiPortal();
            }
        }
    }, { passive: true });

    window.selectAvatar = function(url, pid) {
        // Save with avatarService (per-user) OR fallback to legacy key
        const user = getCurrentUser();
        if (user && typeof avatarService !== 'undefined') {
            const userId = user._id || user.id || user.email;
            avatarService.saveAvatar(userId, url).catch(()=>{});
        } else {
            localStorage.setItem('ap_chosen_avatar', url);
        }
        // Legacy key for backward compat
        localStorage.setItem('ap_chosen_avatar', url);
        document.querySelectorAll(`#ap-ava-drop-${pid} .ap-ava-option`).forEach(img => img.classList.remove('selected'));
        if (event && event.target) event.target.classList.add('selected');
        
        const preview = document.getElementById(`ap-preview-${pid}`);
        if(preview) {
            if(preview.tagName === 'SPAN') {
                preview.outerHTML = `<img src="${url}" class="ap-ava-preview" id="ap-preview-${pid}">`;
            } else {
                preview.src = url;
            }
        }
        document.getElementById(`ap-ava-drop-${pid}`)?.classList.remove('show');
        
        // Cập nhật DOM ảnh đại diện ở bar góc trên (Bar User) cho tất cả các form hiện tại
        document.querySelectorAll('div[id^="ap-user-ava-"], img[id^="ap-user-ava-"]').forEach(barAva => {
            if(barAva.tagName === 'DIV') {
                barAva.outerHTML = `<img src="${url}" class="ap-form-user-ava" id="${barAva.id}" style="object-fit:cover;">`;
            } else {
                barAva.src = url;
            }
        });
    }

    window.actionReact = function(commentId, reactionType, event) {
        if (event) {
            event.stopPropagation();
            event.preventDefault();
        }
        const user = getCurrentUser();
        let userKey = user ? (user.email || user.id || user._id) : (localStorage.getItem('ap_guest_react_id') || '');
        if (!userKey) {
            userKey = 'guest_' + Math.random().toString(36).substr(2, 9);
            localStorage.setItem('ap_guest_react_id', userKey);
        }

        const slug = (window.firebaseComments && window.firebaseComments.currentSlug) || 'main';
        const stored = getStoredReactions(slug);
        
        let currentReact = null;
        if (stored[commentId]) {
            for (const [rType, uList] of Object.entries(stored[commentId])) {
                if (Array.isArray(uList) && uList.includes(userKey)) {
                    currentReact = rType;
                    break;
                }
            }
        }

        let targetReaction = reactionType;
        if (reactionType === 'toggle') {
            targetReaction = currentReact ? null : 'like';
        } else if (currentReact === reactionType) {
            targetReaction = null;
        }

        saveStoredReaction(slug, commentId, targetReaction, userKey);

        // Send to real-time server database (broadcast AFTER server save)
        try {
            fetch(`${API_URL}/comments/${encodeURIComponent(commentId)}/react`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ slug, reactionType: targetReaction, userKey })
            }).then(() => {
                if (window.firebaseComments && typeof window.firebaseComments._notifySynced === 'function') {
                    window.firebaseComments._notifySynced({ type: 'reaction_updated', slug, commentId, reactionType: targetReaction, userKey });
                }
                if (window.firebaseComments && window.firebaseComments._lastCb) {
                    window.firebaseComments.fetchData(slug, window.firebaseComments._lastCb);
                }
            }).catch(() => {});
        } catch(e) {}
    };

    window.actionVote = async function(commentId, type, e) {
        if (e) e.preventDefault();
        const btn = e ? e.currentTarget : (event ? event.currentTarget : null);

        if (type === 'down') {
            if (!btn) return;
            const isDisliked = localStorage.getItem('ap_hide_' + commentId) === '1';
            const item = document.querySelector(`.ap-cmt-item[data-id="${commentId}"]`);
            
            if (isDisliked) {
                localStorage.removeItem('ap_hide_' + commentId);
                btn.classList.remove('active');
                if (item) {
                    item.style.opacity = '1';
                    item.style.filter = 'none';
                }
            } else {
                localStorage.setItem('ap_hide_' + commentId, '1');
                btn.classList.add('active');
                if (item) {
                    item.style.opacity = '0.4';
                    item.style.filter = 'blur(1.5px)';
                }
                showToast('Đã làm mờ bình luận!', 'info');
            }
            return;
        }

        if (type === 'up') {
            if (!btn) return;
            const isLiked = localStorage.getItem('ap_like_' + commentId) === '1';
            
            // Toggle local state
            if (isLiked) {
                localStorage.removeItem('ap_like_' + commentId);
                btn.classList.remove('active');
            } else {
                localStorage.setItem('ap_like_' + commentId, '1');
                btn.classList.add('active');
            }

            // Update UI count
            const countSpan = btn.querySelector('.like-count');
            let currentCount = countSpan ? parseInt(countSpan.innerText) : 0;
            if (isNaN(currentCount)) currentCount = 0;
            
            let newCount = isLiked ? currentCount - 1 : currentCount + 1;
            
            if (newCount > 0) {
                if (countSpan) {
                    countSpan.innerText = newCount;
                } else {
                    btn.insertAdjacentHTML('beforeend', `<span class="like-count">${newCount}</span>`);
                }
            } else {
                if (countSpan) countSpan.remove();
            }
        }
    }

    window.actionToggleSpoiler = async function(commentId, isCurrentlySpoiler) {
        const user = getCurrentUser();
        if(!user) return;
        await window.firebaseComments.toggleSpoiler(window.firebaseComments.currentSlug, commentId, isCurrentlySpoiler);
        document.getElementById(`ap-menu-${commentId}`).classList.remove('show');
        showToast('Đã cập nhật trạng thái hiển thị!', 'success');
    }

    const SEND_BTN_HTML = '<span>Gửi</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>';

    window.submitComment = async function(submitParentId, boxId) {
        const pid = boxId || 'main';
        const btn = document.getElementById(`ap-btn-${pid}`);
        if (btn && btn.dataset.submitting === '1') return;

        const user = getCurrentUser();
        if (!user) {
            showToast('Vui lòng đăng nhập để gửi bình luận!', 'info');
            if (typeof window.showAuthModal === 'function') {
                window.showAuthModal('login');
            }
            return;
        }
        const slug = window.firebaseComments.currentSlug;
        // Get per-user avatar
        const userId2 = user._id || user.id || user.email;
        const avatarUrl = (typeof avatarService !== 'undefined' ? avatarService.getAvatar(userId2) : null)
                       || user.avatar
                       || user.avatarUrl
                       || localStorage.getItem('ap_chosen_avatar')
                       || '';

        const ta = document.getElementById(`ap-input-${pid}`);
        let text = ta ? ta.value.trim() : '';
        const attachedGif = ta ? ta.dataset.attachedGif : '';
        if (attachedGif) {
            text = (text ? text + ' ' : '') + `[gif:${attachedGif}]`;
        }

        if (!text) {
            showToast('Vui lòng nhập nội dung bình luận hoặc chọn GIF!', 'info');
            if (ta) ta.focus();
            return;
        }

        const sc = document.getElementById(`ap-spoiler-${pid}`);
        const isSpoiler = sc ? sc.checked : false;

        if (btn) {
            btn.dataset.submitting = '1';
            btn.disabled = true;
            btn.innerHTML = '<span>Đang gửi...</span>';
        }

        try {
            const res = await window.firebaseComments.add(slug, {
                name: user.displayName || user.name || 'Người dùng',
                userEmail: user.email,
                text,
                isSpoiler,
                parentId: submitParentId || null,
                avatarUrl
            });

            if (res && res.ok) {
                if (ta) {
                    ta.value = '';
                    ta.style.height = '';
                    delete ta.dataset.attachedGif;
                }
                if (sc) {
                    sc.checked = false;
                    const spLabel = sc.closest('label')?.querySelector('.ap-spoiler-label');
                    if (spLabel) spLabel.classList.remove('active');
                }
                if (typeof window.closeEmojiPopover === 'function') window.closeEmojiPopover();

                const preview = document.getElementById(`ap-gif-preview-${pid}`);
                const previewImg = document.getElementById(`ap-gif-preview-img-${pid}`);
                if (preview) preview.style.display = 'none';
                if (previewImg) previewImg.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
                
                const countEl = document.getElementById(`ap-count-${pid}`);
                if (countEl) {
                    countEl.textContent = '0 / 1000';
                    countEl.style.color = '#6b7280';
                }

                if (boxId && boxId !== 'main') {
                    const b = document.getElementById(`reply-form-${boxId}`);
                    if (b) { b.classList.remove('active'); b.innerHTML = ''; }
                }
                showToast('Bình luận đã được gửi!', 'success');

                // Smoothly scroll newly posted comment into view
                requestAnimationFrame(() => {
                    const newEl = res.id ? document.querySelector(`.ap-cmt-item[data-id="${res.id}"]`) : null;
                    if (newEl && typeof newEl.scrollIntoView === 'function') {
                        newEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    }
                });
            } else {
                showToast((res && res.msg) || 'Không thể gửi bình luận lúc này', 'error');
            }
        } catch (err) {
            showToast('Có lỗi khi gửi bình luận, vui lòng thử lại!', 'error');
        } finally {
            if (btn && btn.isConnected) {
                delete btn.dataset.submitting;
                btn.innerHTML = SEND_BTN_HTML;
                const hasContent = ta ? (ta.value.trim().length > 0 || Boolean(ta.dataset.attachedGif)) : false;
                btn.disabled = !hasContent;
            }
        }
    };

    // ── Input Length, Auto-Resize & Ctrl+Enter Helper ──────────
    function setupInputEvents(idSuffix) {
        const ta = document.getElementById(`ap-input-${idSuffix}`);
        const c  = document.getElementById(`ap-count-${idSuffix}`);
        const sb = document.getElementById(`ap-btn-${idSuffix}`);
        if (!ta || !c || !sb) return;
        const autoResize = () => {
            const prevH = ta.offsetHeight || 76;
            if (ta.scrollHeight <= prevH && prevH <= 84) return;
            const savedX = window.scrollX;
            const savedY = window.scrollY;
            ta.style.height = 'auto';
            const nextH = Math.min(180, Math.max(76, ta.scrollHeight));
            ta.style.height = nextH + 'px';
            if (window.scrollX !== savedX || window.scrollY !== savedY) {
                try { window.scrollTo(savedX, savedY); } catch (_) {}
            }
        };
        const updateCount = (e) => {
            if (e && e.isComposing) return;
            const rawLen = ta.value.length;
            const trimLen = ta.value.trim().length;
            const hasGif = Boolean(ta.dataset.attachedGif);
            c.textContent = `${rawLen} / 1000`;
            c.style.color = rawLen > 900 ? '#ef4444' : rawLen > 700 ? '#f59e0b' : '#6b7280';
            if (sb.dataset.submitting !== '1') {
                sb.disabled = (trimLen < 1 && !hasGif);
            }
            autoResize();
        };
        ta.addEventListener('input', updateCount);
        ta.addEventListener('compositionend', () => updateCount());
        ta.addEventListener('keydown', (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                if (!sb.disabled) sb.click();
            } else if (e.key === 'Escape') {
                if (typeof window.closeEmojiPopover === 'function') window.closeEmojiPopover();
            }
        });
    }

    // ── Khởi Tạo Chính ──────────────────────────────────────────────────
    function initCommentUI() {
        const params = new URLSearchParams(window.location.search);
        let slug = params.get('slug');
        if (!slug) {
            const pathname = window.location.pathname;
            const mXem = pathname.match(/\/xem-phim\/([^\/]+)/);
            if (mXem) {
                slug = mXem[1];
            } else {
                const mPhim = pathname.match(/\/phim\/([^\/]+)/);
                if (mPhim) slug = mPhim[1];
            }
        }
        if (!slug && typeof currentMovie !== 'undefined' && currentMovie && currentMovie.slug) {
            slug = currentMovie.slug;
        }
        if (!slug && typeof window !== 'undefined' && window.initialMovie && window.initialMovie.slug) {
            slug = window.initialMovie.slug;
        }
        if (!slug && window.location.pathname.includes('watch.html')) slug = 'demo-cam-nang-yeu';
        if (!slug) return;

        const section = document.getElementById('comments-section');
        if (!section) return;

        // If already initialized for this exact slug, don't wipe and rebuild DOM to prevent flickering
        if (section.dataset.initialized === slug) {
            if (window.firebaseComments && window.firebaseComments._lastCb) {
                window.firebaseComments.fetchData(slug, window.firebaseComments._lastCb);
            }
            return;
        }
        section.dataset.initialized = slug;

        section.style.background = 'transparent';
        section.style.border = 'none';
        section.style.boxShadow = 'none';
        section.style.padding = '0';

        injectStyles();
        window._apInitComment = initCommentUI;

        window.fillQuickComment = function(sampleText) {
            const input = document.getElementById('ap-input-main');
            if (!input) return;
            input.value = sampleText;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.focus();
            try {
                input.setSelectionRange(sampleText.length, sampleText.length);
            } catch (_) {}
        };

        let activeCmtTab = 'cmt';

        function renderEmptyCommentsState(tabMode) {
            const msg = tabMode === 'rating'
                ? 'Chưa có đánh giá nào cho phim này'
                : 'Chưa có bình luận nào cho phim này';
            return `
            <div class="ap-cmt-empty-msg">
                <p class="ap-cmt-empty-title">${msg}</p>
            </div>`;
        }

        window.switchCmtTab = function(tabMode) {
            activeCmtTab = tabMode === 'rating' ? 'rating' : 'cmt';
            const btnCmt = document.getElementById('ap-tab-cmt');
            const btnRating = document.getElementById('ap-tab-rating');
            if (btnCmt) btnCmt.classList.toggle('active', activeCmtTab === 'cmt');
            if (btnRating) btnRating.classList.toggle('active', activeCmtTab === 'rating');
            const emptyTitle = document.querySelector('#comments-section .ap-cmt-empty-title');
            if (emptyTitle) {
                emptyTitle.textContent = activeCmtTab === 'rating'
                    ? 'Chưa có đánh giá nào cho phim này'
                    : 'Chưa có bình luận nào cho phim này';
            }
        };

        // Wipe any legacy/static HTML inside #comments-section completely
        section.innerHTML = '';

        // 1. Header Bar (Modern outlined vector icon + Sleek Pill Tab Switcher)
        const headerWrap = document.createElement('div');
        headerWrap.className = 'ap-cmt-header-wrap';
        headerWrap.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; border-bottom: none !important; padding-bottom: 0 !important; width: 100%;';
        headerWrap.innerHTML = `
            <div style="display: flex; align-items: center; gap: 9px;">
                <span class="ap-cmt-icon-wrap" aria-hidden="true">
                    <svg class="ap-cmt-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>
                        <path d="M8.5 11.5h7M8.5 14.5h4.5" stroke-width="1.75"/>
                    </svg>
                </span>
                <h3 class="ap-cmt-title" style="font-weight: 700; font-size: 16.5px; margin: 0; display: flex; align-items: center; gap: 5px; letter-spacing: -0.2px;">
                    Bình luận <span id="ap-cmt-count-span" class="ap-cmt-count" style="font-weight: 600; font-size: 15px;">(0)</span>
                </h3>
            </div>
            <div class="ap-cmt-tabs-wrap">
                <button type="button" class="ap-cmt-tab-btn active" id="ap-tab-cmt" onclick="window.switchCmtTab && window.switchCmtTab('cmt')">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
                    <span>Bình luận</span>
                </button>
                <button type="button" class="ap-cmt-tab-btn" id="ap-tab-rating" onclick="window.switchCmtTab && window.switchCmtTab('rating')">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                    <span>Đánh giá</span>
                </button>
            </div>
        `;
        section.appendChild(headerWrap);

        // 2. Main Wrapper
        const wrapper = document.createElement('div');
        wrapper.className = 'ap-cmt-wrapper';
        section.appendChild(wrapper);

        // 3. Form Input Box at Top
        const formWrap = document.createElement('div');
        formWrap.innerHTML = renderInputForm(null);
        wrapper.appendChild(formWrap);
        setupInputEvents('main');

        // 4. Comments List Box at Bottom
        const listEl = document.createElement('div');
        listEl.className = 'ap-cmt-list';
        listEl.innerHTML = '<div style="text-align:center;color:#6b7280;padding:16px;width:100%;">⏳ Đang tải bình luận...</div>';
        wrapper.appendChild(listEl);

        window.firebaseComments.onReady(() => {
            window.firebaseComments.listen(slug, ({ comments, count }) => {
                const liveUser = getCurrentUser();
                const liveEmail = liveUser ? liveUser.email : null;
                const countSpan = document.getElementById('ap-cmt-count-span');
                if (countSpan) countSpan.textContent = `(${count})`;

                const newHtml = comments.length === 0 
                    ? renderEmptyCommentsState(activeCmtTab)
                    : comments.map(c => generateHtml(c, liveEmail, false)).join('');

                if (listEl.dataset.lastHtml !== newHtml) {
                    listEl.dataset.lastHtml = newHtml;
                    const prevScrollTop = listEl.scrollTop;
                    listEl.innerHTML = newHtml;
                    listEl.scrollTop = prevScrollTop;
                }
            });
        });

        // Live sync input avatar/frame/name & rendered comments when profile syncs or updates across tabs/devices
        if (!window._apCmtProfileSyncBound) {
            window._apCmtProfileSyncBound = true;
            const handleProfileSyncVisuals = (refetch) => {
                try { refreshCommentInputHeaders(); } catch (e) { }
                const svc = window.firebaseComments;
                if (svc && svc.currentSlug && svc._lastCb) {
                    try { svc._buildAndEmit(svc.currentSlug, svc._lastServerList, svc._lastCb); } catch (e) { }
                    if (refetch) {
                        try { svc.fetchData(svc.currentSlug, svc._lastCb); } catch (e) { }
                    }
                }
            };
            window.addEventListener('auth:profileSynced', () => handleProfileSyncVisuals(false));
            window.addEventListener('ap:user-updated', () => handleProfileSyncVisuals(false));
            window.addEventListener('userProfileUpdated', () => handleProfileSyncVisuals(true));
            window.addEventListener('auth:login', () => handleProfileSyncVisuals(true));
            window.addEventListener('auth:logout', () => handleProfileSyncVisuals(false));
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initCommentUI);
    } else {
        setTimeout(initCommentUI, 100);
    }

})();

