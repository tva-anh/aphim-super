// User Service - Favorites, History, Progress
class UserService {
    constructor() {
        this.authService = typeof authService !== 'undefined' ? authService : (typeof window !== 'undefined' ? window.authService : null);
        this.lastProgressSyncTime = 0; // Kiểm soát tần suất đồng bộ cloud
        this._lastHistorySyncTime = 0;
        this._lastHistorySyncKey = '';
    }

    _getAuthToken() {
        const auth = this.getAuth();
        if (!auth || typeof auth.isLoggedIn !== 'function' || !auth.isLoggedIn()) return '';
        const token = typeof auth.getToken === 'function' ? String(auth.getToken() || '').trim() : '';
        if (!token || token.startsWith('demo_') || token.startsWith('mock-')) return '';
        return token;
    }

    _getApiBase() {
        return (typeof API_CONFIG !== 'undefined' && API_CONFIG.BACKEND_URL)
            ? API_CONFIG.BACKEND_URL
            : '/api';
    }

    _syncHistoryToServer(payload, force = false) {
        if (!payload || !payload.slug) return;
        const token = this._getAuthToken();
        if (!token) return;

        const cleanSlug = String(payload.slug || '').trim().toLowerCase();
        const cleanEpisode = String(payload.episodeSlug || payload.episode || '').trim();
        const syncKey = `${cleanSlug}::${cleanEpisode}`;
        const now = Date.now();
        const lastSync = Math.max(this._lastHistorySyncTime || 0, this.lastProgressSyncTime || 0);

        // Chống spam: tối thiểu 10s giữa 2 lần sync cùng phim/tập (trừ khi đổi phim/tập hoặc hoàn thành)
        if (!force && this._lastHistorySyncKey === syncKey && (now - lastSync < 10000)) {
            return;
        }
        this._lastHistorySyncKey = syncKey;
        this._lastHistorySyncTime = now;
        this.lastProgressSyncTime = now;

        const body = {
            slug: cleanSlug,
            name: String(payload.name || '').trim() || cleanSlug,
            thumb_url: String(payload.thumb_url || payload.poster_url || '').trim(),
            poster_url: String(payload.poster_url || payload.thumb_url || '').trim(),
            episode: cleanEpisode,
            episode_name: String(payload.episode_name || payload.episode || cleanEpisode).trim(),
            server_name: String(payload.server_name || '').trim(),
            progress_seconds: Number.isFinite(Number(payload.progress_seconds)) ? Math.max(0, Math.floor(Number(payload.progress_seconds))) : 0,
            duration_seconds: Number.isFinite(Number(payload.duration_seconds)) ? Math.max(0, Math.floor(Number(payload.duration_seconds))) : 0,
            year: payload.year || ''
        };

        fetch(`${this._getApiBase()}/history/update`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify(body)
        }).catch(() => {});
    }

    _clearHistoryOnServer() {
        const token = this._getAuthToken();
        if (!token) return;
        fetch(`${this._getApiBase()}/history`, {
            method: 'DELETE',
            headers: {
                'Authorization': `Bearer ${token}`
            }
        }).catch(() => {});
    }

    getAuth() {
        if (!this.authService || typeof this.authService.isLoggedIn !== 'function') {
            this.authService = (typeof window !== 'undefined' && window.authService) ? window.authService : (typeof authService !== 'undefined' ? authService : null);
        }
        return this.authService;
    }

    // Get user favorites (Chỉ dành cho tài khoản đã đăng nhập)
    getFavorites() {
        const auth = this.getAuth();
        if (!auth || typeof auth.isLoggedIn !== 'function' || !auth.isLoggedIn()) {
            return [];
        }
        try {
            const favStr = localStorage.getItem(STORAGE_KEYS.FAVORITES);
            let favorites = favStr ? JSON.parse(favStr) : [];
            if ((!favorites || favorites.length === 0) && auth.currentUser && Array.isArray(auth.currentUser.favorites)) {
                favorites = auth.currentUser.favorites;
                localStorage.setItem(STORAGE_KEYS.FAVORITES, JSON.stringify(favorites));
            }
            return Array.isArray(favorites) ? favorites : [];
        } catch (e) {
            return [];
        }
    }

    // Add to favorites (Yêu cầu đăng nhập tài khoản)
    addToFavorites(movie) {
        if (!movie || (!movie.slug && !movie.id)) return false;

        const auth = this.getAuth();
        if (!auth || typeof auth.isLoggedIn !== 'function' || !auth.isLoggedIn()) {
            if (typeof window.showAuthModal === 'function') window.showAuthModal('login');
            return false;
        }

        const targetSlug = movie.slug || movie.id;
        const favorites = this.getFavorites();
        const exists = favorites.find(m => (m.slug || m.id) === targetSlug);

        if (exists) {
            return false;
        }

        const favItem = {
            slug: targetSlug,
            name: movie.name || movie.title || movie.name_vi || 'Phim',
            thumb_url: movie.thumb_url || movie.poster_url || movie.thumb || movie.poster || '',
            poster_url: movie.poster_url || movie.thumb_url || '',
            year: movie.year || '',
            addedAt: new Date().toISOString()
        };

        // Đưa phim mới lưu lên đầu danh sách
        favorites.unshift(favItem);

        localStorage.setItem(STORAGE_KEYS.FAVORITES, JSON.stringify(favorites));

        // Tự động đồng bộ lên cloud tài khoản cá nhân
        auth.updateProfile({ favorites }).catch(() => {});

        try {
            window.dispatchEvent(new CustomEvent('favoritesUpdated', { detail: favorites }));
        } catch (e) {}

        return true;
    }

    // Remove from favorites
    removeFromFavorites(slug) {
        if (!slug) return false;
        const auth = this.getAuth();
        if (!auth || typeof auth.isLoggedIn !== 'function' || !auth.isLoggedIn()) {
            return false;
        }

        const favorites = this.getFavorites();
        const filtered = favorites.filter(m => (m.slug || m.id) !== slug);
        localStorage.setItem(STORAGE_KEYS.FAVORITES, JSON.stringify(filtered));

        auth.updateProfile({ favorites: filtered }).catch(() => {});

        try {
            window.dispatchEvent(new CustomEvent('favoritesUpdated', { detail: filtered }));
        } catch (e) {}

        return true;
    }

    // Check if movie is in favorites
    isFavorite(slug) {
        if (!slug) return false;
        const auth = this.getAuth();
        if (!auth || typeof auth.isLoggedIn !== 'function' || !auth.isLoggedIn()) {
            return false;
        }
        const favorites = this.getFavorites();
        return favorites.some(m => (m.slug || m.id) === slug);
    }

    // Get watch history
    getWatchHistory() {
        const historyStr = localStorage.getItem(STORAGE_KEYS.WATCH_HISTORY);
        return historyStr ? JSON.parse(historyStr) : [];
    }

    // Add to watch history (Hỗ trợ cả Khách & Thành viên)
    addToHistory(movie, episode = null, extra = {}) {
        if (!movie || !movie.slug) return;

        const history = this.getWatchHistory();
        const filtered = history.filter(m => m.slug !== movie.slug);

        const item = {
            slug: movie.slug,
            name: movie.name || movie.title || '',
            thumb_url: movie.thumb_url || movie.poster_url || '',
            poster_url: movie.poster_url || movie.thumb_url || '',
            year: movie.year || '',
            episode: episode || extra.episode || '',
            episodeSlug: extra.episodeSlug || (typeof episode === 'string' ? episode : (episode?.slug || '')),
            currentTime: extra.currentTime || 0,
            duration: extra.duration || 0,
            watchedAt: new Date().toISOString()
        };

        filtered.unshift(item);

        // Keep only last 50 items
        const limited = filtered.slice(0, 50);
        localStorage.setItem(STORAGE_KEYS.WATCH_HISTORY, JSON.stringify(limited));

        try {
            window.dispatchEvent(new CustomEvent('watchHistoryUpdated', { detail: limited }));
        } catch(e) {}

        this._syncHistoryToServer({
            slug: item.slug,
            name: item.name,
            thumb_url: item.thumb_url,
            poster_url: item.poster_url,
            year: item.year,
            episode: item.episodeSlug || (typeof item.episode === 'string' ? item.episode : (item.episode?.slug || '')),
            episodeSlug: item.episodeSlug,
            episode_name: extra.episode_name || (typeof item.episode === 'string' ? item.episode : (item.episode?.name || '')),
            server_name: extra.server_name || '',
            progress_seconds: item.currentTime || 0,
            duration_seconds: item.duration || 0
        });
    }

    // Clear watch history
    clearHistory() {
        localStorage.setItem(STORAGE_KEYS.WATCH_HISTORY, '[]');
        try {
            window.dispatchEvent(new CustomEvent('watchHistoryUpdated', { detail: [] }));
        } catch(e) {}
        this._clearHistoryOnServer();
    }

    // Get watch progress for a movie or specific episode
    getWatchProgress(slug, episode = null) {
        if (!slug) return { currentTime: 0, duration: 0, percentage: 0 };
        const progressStr = localStorage.getItem(STORAGE_KEYS.WATCH_PROGRESS);
        const allProgress = progressStr ? JSON.parse(progressStr) : {};

        let prog = null;
        if (episode) {
            const key = `${slug}_${episode}`;
            if (allProgress[key]) {
                prog = allProgress[key];
            } else {
                // Try normalizing episode slug (tap-01 vs tap-1 vs 1)
                const cleanEp = String(episode).replace(/^tap-/, '').replace(/^0+/, '');
                for (const k in allProgress) {
                    if (k.startsWith(`${slug}_`)) {
                        const savedEp = k.slice(slug.length + 1);
                        const cleanSaved = String(savedEp).replace(/^tap-/, '').replace(/^0+/, '');
                        if (cleanSaved === cleanEp) {
                            prog = allProgress[k];
                            break;
                        }
                    }
                }
            }
            // CRITICAL: If no progress found for THIS specific episode, return 0!
            // NEVER fall back to allProgress[slug], because allProgress[slug] stores the previous episode's end time!
            if (!prog) {
                return { currentTime: 0, duration: 0, percentage: 0 };
            }
        } else {
            prog = allProgress[slug];
        }

        if (!prog) {
            return { currentTime: 0, duration: 0, percentage: 0 };
        }

        // If the user already watched 95%+ of the video or reached the last 15 seconds, consider it finished.
        // Returning currentTime: 0 prevents resuming at the end credits and immediately looping next episode!
        const isNearEnd = prog.duration > 0 && (
            (prog.duration - prog.currentTime <= 15) || 
            (prog.currentTime / prog.duration >= 0.95)
        );
        if (isNearEnd || prog.completed) {
            return { ...prog, currentTime: 0, percentage: 100, completed: true };
        }

        return prog;
    }

    // Save watch progress (Hỗ trợ cả Khách & Thành viên)
    saveWatchProgress(slug, currentTime, duration, episode = null, movieInfo = null) {
        if (!slug) return;

        const progressStr = localStorage.getItem(STORAGE_KEYS.WATCH_PROGRESS);
        const allProgress = progressStr ? JSON.parse(progressStr) : {};

        const key = episode ? `${slug}_${episode}` : slug;
        const isCompleted = duration > 0 && (
            (duration - currentTime <= 15) || 
            (currentTime / duration >= 0.95)
        );

        const progressData = {
            slug,
            episode,
            currentTime,
            duration,
            percentage: duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0,
            completed: Boolean(isCompleted),
            updatedAt: new Date().toISOString()
        };

        allProgress[key] = progressData;
        allProgress[slug] = progressData; // Luôn cập nhật tiến trình mới nhất cho movie slug

        // 1. Luôn lưu ngay lập tức vào LocalStorage trên máy hiện tại
        localStorage.setItem(STORAGE_KEYS.WATCH_PROGRESS, JSON.stringify(allProgress));

        try {
            window.dispatchEvent(new CustomEvent('watchProgressUpdated', { detail: allProgress }));
        } catch(e) {}

        if (movieInfo) {
            this.addToHistory(movieInfo, episode, { currentTime, duration, episodeSlug: episode });
        }

        // 2. Đồng bộ trực tiếp lên MongoDB qua POST /api/history/update (tránh spam auth.updateProfile)
        let histMeta = movieInfo;
        if (!histMeta) {
            try {
                const hist = this.getWatchHistory();
                histMeta = hist.find(m => m && m.slug === slug) || null;
            } catch (e) {}
        }
        this._syncHistoryToServer({
            slug,
            name: histMeta?.name || histMeta?.title || '',
            thumb_url: histMeta?.thumb_url || histMeta?.poster_url || '',
            poster_url: histMeta?.poster_url || histMeta?.thumb_url || '',
            year: histMeta?.year || '',
            episode: episode || histMeta?.episodeSlug || '',
            episodeSlug: episode || histMeta?.episodeSlug || '',
            episode_name: histMeta?.episode || episode || '',
            progress_seconds: currentTime,
            duration_seconds: duration
        }, Boolean(isCompleted));
    }

    // Get subscription info
    getSubscription() {
        const auth = this.getAuth();
        const user = auth ? auth.getCurrentUser() : null;
        if (!user) return (typeof APP_CONFIG !== 'undefined' && APP_CONFIG.SUBSCRIPTION_PLANS) ? APP_CONFIG.SUBSCRIPTION_PLANS.FREE : { name: 'FREE' };

        const subStr = localStorage.getItem(STORAGE_KEYS.SUBSCRIPTION);
        const subscription = subStr ? JSON.parse(subStr) : null;

        if (!subscription || new Date(subscription.expiresAt) < new Date()) {
            return (typeof APP_CONFIG !== 'undefined' && APP_CONFIG.SUBSCRIPTION_PLANS) ? APP_CONFIG.SUBSCRIPTION_PLANS.FREE : { name: 'FREE' };
        }

        return subscription;
    }

    // Upgrade subscription
    upgradeSubscription(plan, paymentMethod) {
        const auth = this.getAuth();
        if (!auth || !auth.isLoggedIn()) {
            return { success: false, message: 'Vui lòng đăng nhập' };
        }

        const planConfig = APP_CONFIG.SUBSCRIPTION_PLANS[plan];
        if (!planConfig) {
            return { success: false, message: 'Gói không hợp lệ' };
        }

        // Simulate payment processing
        const subscription = {
            plan,
            ...planConfig,
            startDate: new Date().toISOString(),
            expiresAt: new Date(Date.now() + (planConfig.yearly ? 365 : 30) * 24 * 60 * 60 * 1000).toISOString(),
            paymentMethod,
            transactionId: 'TXN' + Date.now()
        };

        localStorage.setItem(STORAGE_KEYS.SUBSCRIPTION, JSON.stringify(subscription));
        auth.updateProfile({ subscription: plan });

        return { success: true, subscription };
    }

    // Get payment history
    getPaymentHistory() {
        const historyStr = localStorage.getItem('cinestream_payment_history');
        return historyStr ? JSON.parse(historyStr) : [];
    }

    // Add payment to history
    addPaymentHistory(payment) {
        const history = this.getPaymentHistory();
        history.unshift({
            ...payment,
            createdAt: new Date().toISOString()
        });
        localStorage.setItem('cinestream_payment_history', JSON.stringify(history));
    }
}

// Initialize User Service
const userService = new UserService();
