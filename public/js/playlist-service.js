// ═══════════════════════════════════════════════════════
//  Playlist Service  –  CRUD + localStorage + backend sync
// ═══════════════════════════════════════════════════════
class PlaylistService {
    constructor() {
        this._key = 'cinestream_playlists'; // same as STORAGE_KEYS.PLAYLISTS
    }

    // ── Helpers ──────────────────────────────────────────
    _load() {
        try {
            const legacy = localStorage.getItem('ap_playlists');
            if (legacy) {
                try {
                    const legacyData = JSON.parse(legacy);
                    const currentData = JSON.parse(localStorage.getItem(this._key) || '[]');
                    if (Array.isArray(legacyData) && legacyData.length > 0) {
                        legacyData.forEach(item => {
                            if (!currentData.some(c => c.id === item.id)) {
                                currentData.push(item);
                            }
                        });
                        localStorage.setItem(this._key, JSON.stringify(currentData));
                    }
                    localStorage.removeItem('ap_playlists');
                } catch (e) {}
            }
            return JSON.parse(localStorage.getItem(this._key) || '[]');
        }
        catch { return []; }
    }
    _getAuthToken() {
        const auth = (typeof authService !== 'undefined' && authService)
            ? authService
            : (typeof window !== 'undefined' ? window.authService : null);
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

    _movieSlug(m) {
        if (!m) return '';
        if (typeof m === 'string') return m.trim().toLowerCase();
        return String(m.slug || m.id || '').trim().toLowerCase();
    }

    _mergeWithLocalMeta(serverPlaylists, localPlaylists) {
        const localById = new Map();
        const localByName = new Map();
        const localMovieMeta = new Map();

        if (Array.isArray(localPlaylists)) {
            localPlaylists.forEach(pl => {
                if (!pl || typeof pl !== 'object') return;
                if (pl.id) localById.set(String(pl.id), pl);
                if (pl.name) localByName.set(String(pl.name).trim().toLowerCase(), pl);
                if (Array.isArray(pl.movies)) {
                    pl.movies.forEach(m => {
                        if (m && typeof m === 'object') {
                            const s = this._movieSlug(m);
                            if (s && !localMovieMeta.has(s)) localMovieMeta.set(s, m);
                        }
                    });
                }
            });
        }

        return serverPlaylists
            .filter(pl => pl && typeof pl === 'object')
            .map(pl => {
                const match = (pl.id && localById.get(String(pl.id)))
                    || (pl.name && localByName.get(String(pl.name).trim().toLowerCase()))
                    || null;
                const localMoviesBySlug = new Map();
                if (match && Array.isArray(match.movies)) {
                    match.movies.forEach(m => {
                        if (m && typeof m === 'object') {
                            const s = this._movieSlug(m);
                            if (s) localMoviesBySlug.set(s, m);
                        }
                    });
                }
                const normalizedMovies = Array.isArray(pl.movies)
                    ? pl.movies.map(m => {
                        if (m && typeof m === 'object') {
                            const s = this._movieSlug(m);
                            return s ? { ...m, slug: m.slug || s } : m;
                        }
                        const slug = this._movieSlug(m);
                        if (!slug) return null;
                        return localMoviesBySlug.get(slug)
                            || localMovieMeta.get(slug)
                            || { slug, name: slug.replace(/-/g, ' '), thumb_url: '', year: '' };
                    }).filter(Boolean)
                    : [];

                return {
                    ...pl,
                    description: pl.description !== undefined ? pl.description : (match?.description || ''),
                    createdAt: pl.createdAt || pl.created_at || match?.createdAt || new Date().toISOString(),
                    movies: normalizedMovies
                };
            });
    }

    _save(playlists) {
        localStorage.setItem(this._key, JSON.stringify(playlists));
        // Đồng bộ trực tiếp lên MongoDB qua PUT /api/playlists (non-blocking)
        this.syncWithServer('push', playlists).catch(() => {});
    }
    _uid() {
        return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    }

    // ── Public API ────────────────────────────────────────

    /** Get all playlists */
    getAll() {
        return this._load();
    }

    /** Get one playlist by id */
    getById(id) {
        if (!id) return null;
        return this._load().find(p => p.id === id) || null;
    }

    /** Create new playlist, returns the new playlist object */
    create(name, description = '') {
        if (!name || !name.trim()) return null;
        const playlists = this._load();
        const pl = {
            id: this._uid(),
            name: name.trim(),
            description: description.trim(),
            movies: [],
            createdAt: new Date().toISOString()
        };
        playlists.unshift(pl);
        this._save(playlists);
        try {
            window.dispatchEvent(new CustomEvent('ap:playlists-updated', { detail: playlists }));
        } catch (e) { }
        return pl;
    }

    /** Rename / update description */
    update(id, name, description) {
        const playlists = this._load();
        const idx = playlists.findIndex(p => p.id === id);
        if (idx === -1) return false;
        if (name !== undefined) playlists[idx].name = name.trim();
        if (description !== undefined) playlists[idx].description = description.trim();
        this._save(playlists);
        try {
            window.dispatchEvent(new CustomEvent('ap:playlists-updated', { detail: playlists }));
        } catch (e) { }
        return true;
    }

    /** Delete a playlist */
    delete(id) {
        const playlists = this._load().filter(p => p.id !== id);
        this._save(playlists);
        try {
            window.dispatchEvent(new CustomEvent('ap:playlists-updated', { detail: playlists }));
        } catch (e) { }
    }

    /** Add movie to playlist. movie = {slug, name, thumb_url, year} */
    addMovie(playlistId, movie) {
        const playlists = this._load();
        const pl = playlists.find(p => p.id === playlistId);
        if (!pl) return false;
        const targetSlug = this._movieSlug(movie);
        if (!targetSlug) return false;
        if (pl.movies.some(m => this._movieSlug(m) === targetSlug)) return false; // already in
        pl.movies.push({ slug: movie.slug || targetSlug, name: movie.name, thumb_url: movie.thumb_url, year: movie.year, addedAt: new Date().toISOString() });
        this._save(playlists);
        try {
            window.dispatchEvent(new CustomEvent('ap:playlists-updated', { detail: playlists }));
        } catch (e) { }
        return true;
    }

    /** Remove movie from playlist */
    removeMovie(playlistId, slug) {
        const playlists = this._load();
        const pl = playlists.find(p => p.id === playlistId);
        if (!pl) return;
        const targetSlug = this._movieSlug(slug);
        pl.movies = pl.movies.filter(m => this._movieSlug(m) !== targetSlug);
        this._save(playlists);
        try {
            window.dispatchEvent(new CustomEvent('ap:playlists-updated', { detail: playlists }));
        } catch (e) { }
    }

    /** Check if movie is in any playlist */
    isInPlaylist(playlistId, slug) {
        const pl = this.getById(playlistId);
        const targetSlug = this._movieSlug(slug);
        return pl ? pl.movies.some(m => this._movieSlug(m) === targetSlug) : false;
    }

    /** Sync from backend profile data (call after login) */
    syncFromProfile(profilePlaylists) {
        if (!Array.isArray(profilePlaylists)) return;
        const currentLocal = this._load();
        // Không để mảng rỗng từ server ghi đè mất playlists local chưa kịp đồng bộ (khớp guard ở auth.js saveUser)
        if (profilePlaylists.length === 0 && currentLocal.length > 0) return;
        const merged = this._mergeWithLocalMeta(profilePlaylists, currentLocal);
        localStorage.setItem(this._key, JSON.stringify(merged));
        try {
            window.dispatchEvent(new CustomEvent('ap:playlists-updated', { detail: merged }));
        } catch (e) { }
    }

    /** Lightweight sync with /api/playlists (mode: 'pull' | 'push') */
    async syncWithServer(mode = 'pull', playlistsOverride = null) {
        try {
            const token = this._getAuthToken();
            if (!token) return { ok: false, skipped: true };

            const url = `${this._getApiBase()}/playlists`;
            if (mode === 'push') {
                const payload = Array.isArray(playlistsOverride) ? playlistsOverride : this._load();
                const res = await fetch(url, {
                    method: 'PUT',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${token}`
                    },
                    body: JSON.stringify({ playlists: payload })
                });
                if (!res.ok) return { ok: false, status: res.status };
                const json = await res.json().catch(() => null);
                return { ok: Boolean(json && json.success), data: json?.data || null };
            }

            const res = await fetch(url, {
                method: 'GET',
                headers: {
                    'Authorization': `Bearer ${token}`
                }
            });
            if (!res.ok) return { ok: false, status: res.status };
            const json = await res.json().catch(() => null);
            if (json && json.success && Array.isArray(json.data)) {
                this.syncFromProfile(json.data);
                return { ok: true, data: json.data };
            }
            return { ok: false };
        } catch (e) {
            return { ok: false, error: e?.message || 'network_error' };
        }
    }
}

// Singleton
const playlistService = new PlaylistService();
