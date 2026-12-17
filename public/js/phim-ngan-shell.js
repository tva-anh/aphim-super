/* APhim Phim Ngắn (Shorts) Client Application — Extracted from views/phim-ngan.ejs */
const __PN_BOOT__ = (typeof window !== "undefined" && window.__PN_BOOTSTRAP__) ? window.__PN_BOOTSTRAP__ : {};
const HERO_ITEMS = Array.isArray(__PN_BOOT__.HERO_ITEMS) ? __PN_BOOT__.HERO_ITEMS : [];
const PRIMARY_HERO = __PN_BOOT__.PRIMARY_HERO || null;
const TRENDING_DRAMAS = Array.isArray(__PN_BOOT__.TRENDING_DRAMAS) ? __PN_BOOT__.TRENDING_DRAMAS : [];
const SEARCH_POOL = Array.isArray(__PN_BOOT__.SEARCH_POOL) ? __PN_BOOT__.SEARCH_POOL : [];
const SEARCH_GENRES = Array.isArray(__PN_BOOT__.SEARCH_GENRES) ? __PN_BOOT__.SEARCH_GENRES : [];
const SUGGEST_DRAMAS = Array.isArray(__PN_BOOT__.SUGGEST_DRAMAS) ? __PN_BOOT__.SUGGEST_DRAMAS : [];
const INITIAL_REC_DRAMA = __PN_BOOT__.INITIAL_REC_DRAMA || null;
const ALL_RECOMMEND_DRAMAS = Array.isArray(__PN_BOOT__.ALL_RECOMMEND_DRAMAS) ? __PN_BOOT__.ALL_RECOMMEND_DRAMAS : [];

                    // =======================================================
                    // 🛑 QUẢN LÝ DỪNG PHÁT VÀ TRIỆT TIÊU ÂM THANH CHẠY NGẦM
                    // =======================================================
                    var readyBadgeInterval = null;
                    var activeSubPoller = null;
                    var currentCues = [];

                    function stopCinemaPlayback(options = {}) {
                        const keepMini = options && options.keepMini === true;

                        // 1. Dừng các timer polling phụ đề và badge (nếu không giữ mini)
                        if (!keepMini) {
                            if (readyBadgeInterval) {
                                clearInterval(readyBadgeInterval);
                                readyBadgeInterval = null;
                            }
                            if (activeSubPoller) {
                                clearInterval(activeSubPoller);
                                activeSubPoller = null;
                            }
                            if (window._asSubInterval) {
                                clearInterval(window._asSubInterval);
                                window._asSubInterval = null;
                            }
                        }

                        // 2. Gỡ bỏ mọi listener tự bật lại âm thanh khi người dùng click/chạm
                        if (typeof window._asAutoplayCleanup === 'function') {
                            try { window._asAutoplayCleanup(); } catch (e) { }
                            window._asAutoplayCleanup = null;
                        }
                        if (typeof window._asReelsAutoplayCleanup === 'function') {
                            try { window._asReelsAutoplayCleanup(); } catch (e) { }
                            window._asReelsAutoplayCleanup = null;
                        }
                        if (typeof recSubPoller !== 'undefined' && recSubPoller) {
                            try { clearInterval(recSubPoller); } catch (e) { }
                            recSubPoller = null;
                        }

                        // 3. Dừng và giải phóng HLS + video element chính (CHỈ khi không giữ lại Mini Player)
                        const videoEl = document.getElementById('asVideoEl');
                        if (!keepMini && videoEl) {
                            videoEl.onerror = null;
                            videoEl.onplaying = null;
                            videoEl.ontimeupdate = null;
                            videoEl.onended = null;
                            videoEl.onpause = null;
                            if (videoEl._rescueTimer) {
                                clearTimeout(videoEl._rescueTimer);
                                videoEl._rescueTimer = null;
                            }
                            if (videoEl._spinnerSafety) {
                                clearTimeout(videoEl._spinnerSafety);
                                videoEl._spinnerSafety = null;
                            }
                            if (videoEl._spinnerGuard) {
                                clearInterval(videoEl._spinnerGuard);
                                videoEl._spinnerGuard = null;
                            }
                            try { videoEl.pause(); videoEl.muted = true; } catch (e) { }
                            if (videoEl._hlsInstance) {
                                try {
                                    videoEl._hlsInstance.stopLoad();
                                    videoEl._hlsInstance.detachMedia();
                                    videoEl._hlsInstance.destroy();
                                } catch (e) { }
                                videoEl._hlsInstance = null;
                            }
                            try {
                                videoEl.removeAttribute('src');
                                videoEl.src = '';
                                videoEl.load();
                            } catch (e) { }
                        }

                        // 3b. 🔥 DỪNG TRIỆT ĐỂ TẤT CẢ VIDEO KHÁC TRÊN TRANG (Reels, Đề xuất nền, v.v.)
                        const recVideo = document.getElementById('asRecVideoElement');
                        if (recVideo) {
                            try {
                                recVideo.pause();
                                recVideo.muted = true;
                                if (recVideo._hlsInstance) {
                                    try {
                                        recVideo._hlsInstance.stopLoad();
                                        recVideo._hlsInstance.detachMedia();
                                        recVideo._hlsInstance.destroy();
                                    } catch (e) { }
                                    recVideo._hlsInstance = null;
                                }
                            } catch (e) { }
                        }
                        const reelsVideo = document.getElementById('asReelsVideo');
                        if (reelsVideo) {
                            try {
                                reelsVideo.pause();
                                reelsVideo.muted = true;
                            } catch (e) { }
                        }

                        document.querySelectorAll('video').forEach(v => {
                            if (keepMini && v === videoEl) return;
                            try {
                                v.pause();
                                v.muted = true;
                                if (v._hlsInstance) {
                                    try {
                                        v._hlsInstance.stopLoad();
                                        v._hlsInstance.detachMedia();
                                        v._hlsInstance.destroy();
                                    } catch (e) { }
                                    v._hlsInstance = null;
                                }
                                if (v !== videoEl && v !== recVideo) {
                                    try {
                                        v.removeAttribute('src');
                                        v.src = '';
                                        v.load();
                                    } catch (e) { }
                                }
                            } catch (e) { }
                        });

                        // 4. Xóa sạch overlay phụ đề (chỉ khi không giữ Mini Player)
                        if (!keepMini) {
                            const subOverlay = document.getElementById('asSubOverlay');
                            if (subOverlay) subOverlay.textContent = '';
                            currentCues = [];
                        }

                        // 5. Đóng sạch mini player nếu không giữ lại (chỉ đóng khi mini đang chạy và không kích hoạt restoreView)
                        if (!keepMini) {
                            const mini = document.getElementById('asMiniPlayer');
                            if (miniPlayerActive || (mini && mini.classList.contains('active'))) {
                                if (typeof closeMiniPlayer === 'function') {
                                    closeMiniPlayer({ restoreView: false, fromStopPlayback: true });
                                } else if (typeof dismissMiniPlayerForNewWatch === 'function') {
                                    dismissMiniPlayerForNewWatch();
                                }
                            }
                            try { localStorage.removeItem('aphim_pn_mini_state'); } catch (e) { }
                        }
                    }
                    window.stopCinemaPlayback = stopCinemaPlayback;

                    // =======================================================
                    // 🧭 ĐIỀU HƯỚNG 4 VIEW: Trang chủ / Đề xuất / Tìm kiếm / Thư viện (SPA Siêu Mượt)
                    // =======================================================
                    let _isShowingPhimNganView = false;
                    function showPhimNganView(view) {
                        if (_isShowingPhimNganView) return;
                        _isShowingPhimNganView = true;
                        try {
                        // Rời trang Đề xuất (hoặc vào lại nó) thì thoát fullscreen để
                        // không bị kẹt lớp fullscreen che trang
                        const prevFs = document.fullscreenElement || document.webkitFullscreenElement;
                        if (prevFs && document.getElementById('asRecommendView') &&
                            document.getElementById('asRecommendView').contains(prevFs) && view !== 'recommend') {
                            forceExitFullscreen();
                        }

                        // Rời trang xem: Nếu vào tab Đề xuất (reels riêng) thì đóng mini player để tránh xung đột âm thanh
                        if (view === 'recommend') {
                            stopCinemaPlayback({ keepMini: false });
                        } else if (!miniPlayerActive) {
                            stopCinemaPlayback({ keepMini: false });
                        } else {
                            // Mini player đang chạy: chỉ tắt video Đề xuất/Reels nền
                            const recVideo = document.getElementById('asRecVideoElement');
                            if (recVideo) { try { recVideo.pause(); recVideo.muted = true; } catch (e) { } }
                        }

                        // Tắt âm thanh/video tab Đề xuất (reels) nếu chuyển sang tab khác
                        if (view !== 'recommend') {
                            const recVideo = document.getElementById('asRecVideoElement');
                            if (recVideo) {
                                try { recVideo.pause(); recVideo.muted = true; } catch (e) { }
                            }
                            if (typeof recSubPoller !== 'undefined' && recSubPoller) {
                                clearInterval(recSubPoller);
                                recSubPoller = null;
                            }
                            if (typeof window._asReelsAutoplayCleanup === 'function') {
                                try { window._asReelsAutoplayCleanup(); } catch (e) { }
                                window._asReelsAutoplayCleanup = null;
                            }
                        }

                        /* AN TOÀN: nếu rạp chiếu đang mở mà chuyển sang tab danh sách thì
                           PHẢI đóng rạp chiếu trước. Nếu không, CSS
                           body:has(.as-cinema-modal.active) #asMainHub sẽ ẩn main hub
                           trong khi rạp chiếu cũng không hiện -> trang TRẮNG. */
                        {
                            const modal = document.getElementById('asTheaterModal');
                            if (modal && modal.classList.contains('active')) {
                                modal.classList.remove('active', 'mobile-fs', 'cinema-fs');
                                modal.style.setProperty('display', 'none', 'important');
                                modal.style.pointerEvents = 'none';
                                document.body.style.overflow = '';
                                if (typeof forceExitFullscreen === 'function') forceExitFullscreen();
                            }
                        }
                        const hub = document.getElementById('asMainHub');
                        const search = document.getElementById('asSearchView');
                        const library = document.getElementById('asLibraryView');
                        const recommend = document.getElementById('asRecommendView');
                        const detailView = document.getElementById('asDramaDetailView');
                        const footerWrap = document.getElementById('asSiteFooterWrap');

                        // Ẩn trang chi tiết khi chuyển sang các tab danh sách
                        if (detailView) {
                            detailView.style.removeProperty('display');
                            detailView.style.setProperty('display', 'none', 'important');
                            detailView.classList.remove('as-view-active-enter');
                        }

                        // Xóa animation enter cũ để kích hoạt lại mượt mà
                        [hub, search, library, recommend].forEach(el => {
                            if (el) el.classList.remove('as-view-active-enter');
                        });

                        let activeEl = null;
                        // Xóa sạch thuộc tính display cũ có !important để tránh bị kẹt không hiển thị
                        if (hub) {
                            hub.style.removeProperty('display');
                            hub.style.removeProperty('visibility');
                            hub.style.removeProperty('pointer-events');
                            const isHome = (view === 'home' || !view);
                            hub.style.display = isHome ? '' : 'none';
                            if (isHome) {
                                activeEl = hub;
                                hub.style.removeProperty('display');
                            }
                        }
                        if (search) {
                            search.style.removeProperty('display');
                            search.style.removeProperty('visibility');
                            search.style.removeProperty('pointer-events');
                            search.style.display = (view === 'search') ? 'block' : 'none';
                            if (view === 'search') {
                                activeEl = search;
                                search.style.removeProperty('display');
                                search.style.setProperty('display', 'block', 'important');
                                if (typeof renderSearchResults === 'function') {
                                    renderSearchResults();
                                }
                            }
                        }
                        if (library) {
                            library.style.removeProperty('display');
                            library.style.removeProperty('visibility');
                            library.style.removeProperty('pointer-events');
                            library.style.display = (view === 'library') ? 'block' : 'none';
                            if (view === 'library') {
                                activeEl = library;
                                library.style.removeProperty('display');
                                library.style.setProperty('display', 'block', 'important');
                            }
                        }
                        if (recommend) {
                            recommend.style.removeProperty('display');
                            recommend.style.removeProperty('pointer-events');
                            recommend.style.removeProperty('visibility');
                            recommend.style.removeProperty('z-index');
                            recommend.style.display = (view === 'recommend') ? 'flex' : 'none';
                            if (view === 'recommend') {
                                activeEl = recommend;
                                recommend.style.removeProperty('display');
                                recommend.style.setProperty('display', 'flex', 'important');
                            }
                        }
                        if (footerWrap) {
                            footerWrap.style.removeProperty('display');
                            footerWrap.style.display = (view === 'recommend') ? 'none' : '';
                        }

                        // Kích hoạt hiệu ứng fade-lift mượt mà cho view được chọn
                        if (activeEl) {
                            activeEl.style.removeProperty('display');
                            if (view === 'recommend') activeEl.style.setProperty('display', 'flex', 'important');
                            else if (view === 'home') activeEl.style.display = '';
                            else activeEl.style.setProperty('display', 'block', 'important');
                            void activeEl.offsetWidth;
                            activeEl.classList.add('as-view-active-enter');
                        }

                        document.body.classList.remove('page-detail-mode');
                        document.body.classList.toggle('page-recommend-mode', view === 'recommend');
                        if (view !== 'recommend') {
                            document.body.style.overflow = '';
                            document.body.style.height = '';
                            document.body.style.touchAction = '';
                            document.documentElement.style.overflow = '';
                        }
                        // Cuộn tức thì: cuộn mượt gây cảm giác chậm khi đổi trang
                        window.scrollTo(0, 0);
                        try {
                            window.dispatchEvent(new Event('scroll'));
                        } catch (e) { }
                        if (view === 'library') {
                            const path = window.location.pathname;
                            let tab = currentLibraryTab || 'recent';
                            if (path.endsWith('/yeu-thich')) tab = 'fav';
                            else if (path.endsWith('/danh-sach-phat')) tab = 'playlist';
                            else if (path.endsWith('/da-xem')) tab = 'recent';
                            switchLibraryTab(tab, null, false);
                        }
                        if (view === 'recommend') initRecommendReels();

                        // Cập nhật Document Title chuẩn SEO cho từng tab
                        const viewTitles = {
                            'home': 'Phim Ngắn APhim - Kho Phim Đứng Full HD Vietsub Mới Nhất 2026',
                            'recommend': 'Đề xuất Phim Ngắn - Kịch Tính & Lôi Cuốn | APhim',
                            'search': 'Tìm kiếm Phim Ngắn | APhim',
                            'library': 'Thư viện Phim Ngắn Của Bạn | APhim'
                        };
                        if (viewTitles[view]) {
                            document.title = viewTitles[view];
                        }

                        // Đồng bộ trạng thái active trên Bottom Nav & Header Nav
                        syncTopNavActive(view);
                        if (typeof syncBottomNavActive === 'function') {
                            syncBottomNavActive(view);
                        }
                    } finally {
                        _isShowingPhimNganView = false;
                    }
                }
                window.showPhimNganView = showPhimNganView;

                    function syncTopNavActive(view) {
                        const navLinks = document.querySelectorAll('.as-nav-links .as-nav-link, .sofa-nav-links .as-pn-nav-link');
                        if (!navLinks.length) return;
                        const viewMap = {
                            'home': '/phim-ngan',
                            'recommend': '/phim-ngan/de-xuat',
                            'search': '/phim-ngan/tim-kiem',
                            'library': '/phim-ngan/thu-vien'
                        };
                        const targetHref = viewMap[view] || '/phim-ngan';
                        navLinks.forEach(link => {
                            const href = link.getAttribute('href');
                            const isMatch = (view !== 'detail' && (
                                href === targetHref ||
                                (view === 'home' && (href === '/phim-ngan' || href === '/phim-ngan/')) ||
                                (view === 'library' && (href === '/phim-ngan/thu-vien' || (href && href.startsWith('/phim-ngan/thu-vien/'))))
                            ));
                            link.classList.toggle('active', isMatch);
                            let dot = link.querySelector('.as-pn-dot');
                            if (isMatch) {
                                if (!dot) {
                                    dot = document.createElement('span');
                                    dot.className = 'as-pn-dot';
                                    link.appendChild(dot);
                                }
                                dot.style.display = '';
                            } else if (dot) {
                                dot.style.display = 'none';
                            }
                        });
                    }
                    window.syncTopNavActive = syncTopNavActive;

                    window.handlePhimNganTabClick = function (e, tab) {
                        if (e) {
                            try { e.preventDefault(); e.stopPropagation(); } catch (err) {}
                        }
                        const targetUrl = tab === 'recommend' ? '/phim-ngan/de-xuat' :
                                          tab === 'search' ? '/phim-ngan/tim-kiem' :
                                          tab === 'library' ? '/phim-ngan/thu-vien' : '/phim-ngan';
                        try {
                            if (window.location.pathname !== targetUrl) {
                                window.history.pushState({ view: tab }, '', targetUrl);
                            }
                        } catch (err) {}

                        if (typeof showPhimNganView === 'function') {
                            showPhimNganView(tab);
                        }
                        if (tab === 'recommend') {
                            document.title = 'Bảng Xếp Hạng & Đề Xuất Phim Ngắn Hot Nhất 2026 | APhim';
                        } else if (tab === 'search') {
                            document.title = 'Tìm Kiếm Phim Ngắn - Kho Phim Ngắn Vietsub Đầy Đủ Nhất | APhim';
                        } else if (tab === 'library') {
                            document.title = 'Thư Viện Phim Ngắn Của Bạn - Lịch Sử & Yêu Thích | APhim';
                        } else {
                            document.title = 'Phim Ngắn Hay Mới Nhất 2026 - Tuyển Tập Phim Ngắn Kịch Tính Vietsub Trọn Bộ | APhim';
                        }
                        if (typeof window.syncBottomNavActive === 'function') {
                            window.syncBottomNavActive(tab);
                        }
                        syncTopNavActive(tab);
                        return false;
                    };

let currentLibraryTab = (typeof __PN_BOOT__.initialLibraryTab === 'string' && __PN_BOOT__.initialLibraryTab) ? __PN_BOOT__.initialLibraryTab : 'recent';
                    let libraryCurrentPage = 1;

                    // Số lượng phim hiển thị theo yêu cầu:
                    // - Mobile (<= 1023px): 3 dòng x 3 bộ = 9 bộ / trang (giữ nguyên chuẩn mobile)
                    // - Desktop:
                    //   * Màn rộng (>= 1300px): 6 cột x 2 dòng = 12 bộ / trang (thu nhỏ vừa vặn, lấp đầy chiều ngang)
                    //   * Màn vừa (1024px - 1299px): 5 cột x 2 dòng = 10 bộ / trang
                    function getLibraryItemsPerPage() {
                        if (window.innerWidth >= 1300) return 12;
                        if (window.innerWidth >= 1024) return 10;
                        return 9;
                    }

                    // Đường dẫn URL nhận diện riêng cho từng mục
                    function getLibraryTabPath(tab) {
                        if (tab === 'fav') return '/phim-ngan/thu-vien/yeu-thich';
                        if (tab === 'playlist') return '/phim-ngan/thu-vien/danh-sach-phat';
                        return '/phim-ngan/thu-vien/da-xem';
                    }

                    function switchLibraryTab(tab, btn, updateUrl = true) {
                        currentLibraryTab = tab;
                        libraryCurrentPage = 1; // Luôn reset về trang 1 khi đổi mục
                        window._pnActivePlaylistDetailId = null; // Reset trạng thái xem playlist chi tiết

                        document.querySelectorAll('.as-library-tab').forEach(b => {
                            const isMatch = (btn && b === btn) || (b.dataset.tab === tab);
                            b.classList.toggle('active', isMatch);
                        });

                        const sub = document.getElementById('asLibrarySubheading');
                        if (sub) {
                            sub.textContent = tab === 'recent' ? 'Đã xem gần đây' : (tab === 'fav' ? 'Yêu thích' : 'Danh sách phát');
                        }

                        // Cập nhật đường dẫn trên thanh địa chỉ trình duyệt để nhận diện từng mục riêng biệt
                        if (updateUrl && window.history && window.history.pushState) {
                            const targetPath = getLibraryTabPath(tab);
                            if (window.location.pathname !== targetPath) {
                                window.history.pushState({ view: 'library', tab: tab }, '', targetPath);
                            }
                        }

                        renderLibraryGrid(tab);
                    }

                    // Điều hướng sang trang khác (Nút Prev / Next mũi tên tròn chuẩn Ảnh 5)
                    function changeLibraryPage(delta) {
                        const totalPages = window._pnLibTotalPages || 1;
                        const newPage = libraryCurrentPage + delta;
                        if (newPage >= 1 && newPage <= totalPages) {
                            libraryCurrentPage = newPage;
                            renderLibraryGridDirect(currentLibraryTab);
                            const head = document.querySelector('.as-library-head') || document.getElementById('asLibraryView');
                            if (head) head.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }
                    }

                    // Nhập số trang trực tiếp để chuyển trang
                    function jumpToLibraryPage(val) {
                        const totalPages = window._pnLibTotalPages || 1;
                        let page = parseInt(val, 10);
                        if (isNaN(page) || page < 1) page = 1;
                        if (page > totalPages) page = totalPages;
                        libraryCurrentPage = page;
                        renderLibraryGridDirect(currentLibraryTab);
                        const head = document.querySelector('.as-library-head') || document.getElementById('asLibraryView');
                        if (head) head.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }

                    // Cập nhật hiển thị bộ đếm chuyển trang chuẩn Ảnh số 5
                    function renderLibraryPagination(totalItems, perPage) {
                        const wrap = document.getElementById('asLibPaginationWrap');
                        if (!wrap) return;

                        const totalPages = Math.max(1, Math.ceil(totalItems / perPage));
                        window._pnLibTotalPages = totalPages;

                        // Nếu số lượng phim ít hơn hoặc bằng giới hạn 1 trang: ẩn bộ chuyển trang
                        if (totalItems <= perPage) {
                            wrap.style.display = 'none';
                            return;
                        }

                        wrap.style.display = 'flex';

                        const prevBtn = document.getElementById('asLibPrevBtn');
                        const nextBtn = document.getElementById('asLibNextBtn');
                        const pageInput = document.getElementById('asLibPageInput');
                        const totalPagesText = document.getElementById('asLibTotalPages');

                        if (prevBtn) prevBtn.disabled = libraryCurrentPage <= 1;
                        if (nextBtn) nextBtn.disabled = libraryCurrentPage >= totalPages;
                        if (pageInput) {
                            pageInput.value = libraryCurrentPage;
                            pageInput.max = totalPages;
                        }
                        if (totalPagesText) totalPagesText.textContent = totalPages;
                    }

                    // 1. Lấy danh sách phim đã xem gần đây (MongoDB nếu đã đăng nhập, localStorage nếu là khách)
                    function getRecentlyWatched() {
                        if (window._pnMongoLibrary && window._pnMongoLibrary.loggedIn && Array.isArray(window._pnMongoLibrary.history)) {
                            return window._pnMongoLibrary.history;
                        }
                        try {
                            const rawList = localStorage.getItem('aphim_pn_continue_list');
                            if (rawList) {
                                const list = JSON.parse(rawList);
                                if (Array.isArray(list) && list.length > 0) return list;
                            }
                            const raw = localStorage.getItem('aphim_pn_continue');
                            if (!raw) return [];
                            const data = JSON.parse(raw);
                            if (Array.isArray(data)) return data;
                            if (data && data.id) return [data];
                            return [];
                        } catch (e) { return []; }
                    }

                    // 2. Lấy danh sách phim yêu thích (MongoDB nếu đã đăng nhập, localStorage nếu là khách)
                    function getDramaFavorites() {
                        if (window._pnMongoLibrary && window._pnMongoLibrary.loggedIn && Array.isArray(window._pnMongoLibrary.favorites)) {
                            return window._pnMongoLibrary.favorites;
                        }
                        try {
                            const raw = localStorage.getItem('aphim_pn_favorites');
                            return raw ? JSON.parse(raw) : [];
                        } catch (e) { return []; }
                    }

                    // 3. Lấy danh sách phát (MongoDB nếu đã đăng nhập, localStorage nếu là khách)
                    function getDramaPlaylists() {
                        if (window._pnMongoLibrary && window._pnMongoLibrary.loggedIn && Array.isArray(window._pnMongoLibrary.playlists)) {
                            return window._pnMongoLibrary.playlists;
                        }
                        try {
                            const raw = localStorage.getItem('aphim_pn_playlists');
                            return raw ? JSON.parse(raw) : [];
                        } catch (e) { return []; }
                    }

                    // Thêm / xóa phim yêu thích thực tế (Lưu localStorage + MongoDB)
                    function toggleDramaFavorite(drama, btn) {
                        if (!drama || !drama.id) return;
                        const dramaId = String(drama.id);
                        let favs = getDramaFavorites();
                        const idx = favs.findIndex(f => f && String(f.id) === dramaId);
                        let isAdded = false;

                        if (idx === -1) {
                            favs.unshift({
                                id: dramaId,
                                title: drama.title || '',
                                cover: drama.cover || '',
                                epNo: drama.epNo || 1,
                                totalEpisodes: drama.totalEpisodes || (drama.episodes ? drama.episodes.length : 60),
                                timestamp: Date.now()
                            });
                            isAdded = true;
                        } else {
                            favs.splice(idx, 1);
                            isAdded = false;
                        }

                        // Lưu vào localStorage
                        localStorage.setItem('aphim_pn_favorites', JSON.stringify(favs));
                        if (window._pnMongoLibrary) {
                            window._pnMongoLibrary.favorites = favs;
                        }

                        if (btn) {
                            btn.classList.toggle('on', isAdded);
                            btn.classList.toggle('active', isAdded);
                        }
                        showToolToast(isAdded ? 'Đã thêm vào danh sách yêu thích' : 'Đã bỏ yêu thích');

                        // Lưu vào MongoDB nếu đã đăng nhập
                        try {
                            const token = localStorage.getItem('cinestream_token');
                            const headers = { 'Content-Type': 'application/json' };
                            if (token) headers['Authorization'] = 'Bearer ' + token;

                            fetch('/phim-ngan/api/favorite-toggle', {
                                method: 'POST',
                                headers: headers,
                                body: JSON.stringify({
                                    id: dramaId,
                                    title: drama.title || '',
                                    cover: drama.cover || '',
                                    epNo: drama.epNo || 1,
                                    totalEpisodes: drama.totalEpisodes || (drama.episodes ? drama.episodes.length : 60)
                                })
                            }).then(r => r.json()).then(res => {
                                if (res && res.success && res.loggedIn) {
                                    if (window._pnMongoLibrary) {
                                        window._pnMongoLibrary.favorites = res.favorites || [];
                                    }
                                }
                            }).catch(() => { });
                        } catch (e) { }

                        if (currentLibraryTab === 'fav') {
                            renderLibraryGridDirect('fav');
                        }
                    }

                    // Thêm / xóa phim danh sách phát thực tế (Lưu localStorage + MongoDB)
                    function toggleDramaPlaylist(drama, btn) {
                        if (!drama || !drama.id) return;
                        const dramaId = String(drama.id);
                        let pls = getDramaPlaylists();
                        const idx = pls.findIndex(p => p && String(p.id) === dramaId);
                        let isAdded = false;

                        if (idx === -1) {
                            pls.unshift({
                                id: dramaId,
                                title: drama.title || '',
                                cover: drama.cover || '',
                                epNo: drama.epNo || 1,
                                totalEpisodes: drama.totalEpisodes || (drama.episodes ? drama.episodes.length : 60),
                                timestamp: Date.now()
                            });
                            isAdded = true;
                        } else {
                            pls.splice(idx, 1);
                            isAdded = false;
                        }

                        localStorage.setItem('aphim_pn_playlists', JSON.stringify(pls));
                        if (window._pnMongoLibrary) {
                            window._pnMongoLibrary.playlists = pls;
                        }

                        if (btn) {
                            btn.classList.toggle('active', isAdded);
                        }
                        showToolToast(isAdded ? 'Đã lưu vào danh sách phát' : 'Đã xóa khỏi danh sách phát');

                        // Lưu vào MongoDB nếu đã đăng nhập
                        try {
                            const token = localStorage.getItem('cinestream_token');
                            const headers = { 'Content-Type': 'application/json' };
                            if (token) headers['Authorization'] = 'Bearer ' + token;

                            fetch('/phim-ngan/api/playlist-toggle', {
                                method: 'POST',
                                headers: headers,
                                body: JSON.stringify({
                                    id: dramaId,
                                    title: drama.title || '',
                                    cover: drama.cover || '',
                                    epNo: drama.epNo || 1,
                                    totalEpisodes: drama.totalEpisodes || (drama.episodes ? drama.episodes.length : 60)
                                })
                            }).then(r => r.json()).then(res => {
                                if (res && res.success && res.loggedIn) {
                                    if (window._pnMongoLibrary) {
                                        window._pnMongoLibrary.playlists = res.playlists || [];
                                    }
                                }
                            }).catch(() => { });
                        } catch (e) { }

                        if (currentLibraryTab === 'playlist') {
                            renderLibraryGridDirect('playlist');
                        }
                    }

                    // Tải dữ liệu thư viện từ MongoDB cho tài khoản đã đăng nhập
                    async function fetchLibraryFromMongo() {
                        try {
                            const token = localStorage.getItem('cinestream_token');
                            const headers = { 'Content-Type': 'application/json' };
                            if (token) headers['Authorization'] = 'Bearer ' + token;

                            const res = await fetch('/phim-ngan/api/library', { headers });
                            const json = await res.json();
                            if (json && json.success && json.loggedIn) {
                                window._pnMongoLibrary = {
                                    loaded: true,
                                    loggedIn: true,
                                    history: json.history || [],
                                    favorites: json.favorites || [],
                                    playlists: json.playlists || []
                                };

                                // Tự động đồng bộ các phim xem trước đó từ localStorage vào MongoDB
                                const localHistory = JSON.parse(localStorage.getItem('aphim_pn_continue_list') || '[]');
                                if (Array.isArray(localHistory) && localHistory.length > 0) {
                                    syncLocalLibraryToMongo(localHistory);
                                }
                            } else {
                                window._pnMongoLibrary = { loaded: true, loggedIn: false };
                            }
                        } catch (e) {
                            window._pnMongoLibrary = { loaded: true, loggedIn: false };
                        }
                    }

                    // Đồng bộ từ localStorage sang MongoDB khi user đã đăng nhập
                    function syncLocalLibraryToMongo(localHistory) {
                        try {
                            const token = localStorage.getItem('cinestream_token');
                            if (!token && !localStorage.getItem('cinestream_user')) return;
                            const headers = { 'Content-Type': 'application/json' };
                            if (token) headers['Authorization'] = 'Bearer ' + token;

                            let favs = [];
                            try { favs = JSON.parse(localStorage.getItem('aphim_pn_favorites') || '[]'); } catch (e) { }
                            let pls = [];
                            try { pls = JSON.parse(localStorage.getItem('aphim_pn_playlists') || '[]'); } catch (e) { }

                            fetch('/phim-ngan/api/sync-library', {
                                method: 'POST',
                                headers: headers,
                                body: JSON.stringify({
                                    history: localHistory,
                                    favorites: favs,
                                    playlists: pls
                                })
                            }).then(r => r.json()).then(res => {
                                if (res && res.success && res.loggedIn) {
                                    if (window._pnMongoLibrary) {
                                        window._pnMongoLibrary.history = res.history || [];
                                        window._pnMongoLibrary.favorites = res.favorites || [];
                                        window._pnMongoLibrary.playlists = res.playlists || [];
                                    }
                                    renderLibraryGridDirect(currentLibraryTab);
                                }
                            }).catch(() => { });
                        } catch (e) { }
                    }

                    // Render danh sách phim trong tab thư viện
                    async function renderLibraryGrid(tab) {
                        const grid = document.getElementById('asLibraryGrid');
                        if (!grid) return;

                        // Kiểm tra trạng thái đăng nhập
                        const token = localStorage.getItem('cinestream_token');
                        const isClientLoggedIn = !!(token || localStorage.getItem('cinestream_user'));

                        // Nếu user đã đăng nhập mà chưa có cache từ MongoDB: lấy từ MongoDB
                        if (isClientLoggedIn && (!window._pnMongoLibrary || !window._pnMongoLibrary.loaded)) {
                            grid.innerHTML = '<div class="as-library-empty" style="opacity:0.75;">Đang tải dữ liệu thư viện từ tài khoản...</div>';
                            await fetchLibraryFromMongo();
                        }

                        renderLibraryGridDirect(tab);
                    }

                    function handleCreatePlaylistStandalone(evt) {
                        if (evt && typeof evt.stopPropagation === 'function') evt.stopPropagation();
                        if (typeof window.openCreatePlaylistModalStandalone === 'function') {
                            window.openCreatePlaylistModalStandalone();
                        } else if (typeof openCreatePlaylistModalStandalone === 'function') {
                            openCreatePlaylistModalStandalone();
                        } else {
                            showToolToast('Đang tải danh sách phát...');
                        }
                    }

                    function renderLibraryGridDirect(tab) {
                        const grid = document.getElementById('asLibraryGrid');
                        if (!grid) return;

                        // Chuyên mục Danh sách phát (Playlist Folders & Playlist Detail)
                        if (tab === 'playlist') {
                            renderPlaylistLibraryView();
                            return;
                        }

                        // Các tab thông thường (Đã xem gần đây, Yêu thích)
                        grid.className = 'as-library-grid';
                        const sub = document.getElementById('asLibrarySubheading');
                        if (sub) {
                            sub.textContent = tab === 'recent' ? 'Đã xem gần đây' : 'Yêu thích';
                        }

                        let items = [];
                        if (tab === 'recent') {
                            items = getRecentlyWatched();
                        } else if (tab === 'fav') {
                            items = getDramaFavorites();
                        }

                        const perPage = getLibraryItemsPerPage();
                        const totalItems = items ? items.length : 0;
                        const totalPages = Math.max(1, Math.ceil(totalItems / perPage));
                        if (libraryCurrentPage > totalPages) libraryCurrentPage = totalPages;

                        if (!items || items.length === 0) {
                            let emptyMsg = 'Chưa có phim nào. Hãy xem vài bộ phim ngắn nhé!';
                            if (tab === 'fav') emptyMsg = 'Chưa có phim ngắn yêu thích nào. Nhấn biểu tượng trái tim để lưu lại nhé!';
                            grid.innerHTML = `<div class="as-library-empty">${emptyMsg}</div>`;
                            renderLibraryPagination(0, perPage);
                            return;
                        }

                        const startIdx = (libraryCurrentPage - 1) * perPage;
                        const pageItems = items.slice(startIdx, startIdx + perPage);

                        grid.innerHTML = pageItems.map(d => {
                            const dramaId = String(d.id || '').replace(/'/g, "\\'");
                            const title = (d.title || '').replace(/"/g, '&quot;');
                            const saved = (typeof getSavedProgressForDrama === 'function') ? getSavedProgressForDrama(d.id) : null;
                            const epNo = (saved && saved.epNo) ? saved.epNo : (d.epNo || 1);
                            const curTime = (saved && typeof saved.currentTime === 'number') ? Math.floor(saved.currentTime) : Math.floor(d.currentTime || 0);
                            const durTime = (saved && typeof saved.duration === 'number') ? Math.floor(saved.duration) : Math.floor(d.duration || 0);
                            const hasProgress = curTime > 0;
                            const progressPct = (durTime > 0) ? Math.min(100, Math.max(4, Math.round((curTime / durTime) * 100))) : 0;
                            const timeStr = hasProgress ? formatTimeSeconds(curTime) : '';

                            return `
                <div class="as-library-card" onclick="playDramaFromLibrary('${dramaId}', ${epNo}, ${curTime})" title="Tiếp tục xem: ${title}">
                    <div class="as-search-genre-poster">
                        <img src="${d.cover || ''}" alt="${title}" loading="lazy">
                        <div class="as-library-card-play-overlay">
                            <div class="as-library-play-btn">
                                <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                                    <polygon points="6 4 20 12 6 20 6 4"/>
                                </svg>
                            </div>
                        </div>
                        ${hasProgress ? `
                        <div class="as-library-progress-bar-wrap">
                            <div class="as-library-progress-bar-fill" style="width: ${progressPct > 0 ? progressPct + '%' : '35%'}"></div>
                        </div>` : ''}
                    </div>
                    <div class="as-library-card-title">${title}</div>
                    <div class="as-library-card-meta">
                        <span>Tập ${epNo} / ${d.totalEpisodes || '?'}</span>
                        ${hasProgress ? `<span class="as-library-time-tag"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" style="display:inline-block; vertical-align:-1px; margin-right:3px;"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>${timeStr}</span>` : ''}
                    </div>
                </div>`;
                        }).join('');

                        renderLibraryPagination(totalItems, perPage);
                    }

                    // Render danh sách phát dạng Folder chuyên nghiệp (chuẩn APhim / Spotify / Netflix)
                    function renderPlaylistLibraryView() {
                        const grid = document.getElementById('asLibraryGrid');
                        const sub = document.getElementById('asLibrarySubheading');
                        const pagWrap = document.getElementById('asLibPaginationWrap');
                        if (!grid) return;

                        // Nếu đang xem chi tiết một Playlist cụ thể
                        if (window._pnActivePlaylistDetailId) {
                            renderPlaylistDetailInsideLibrary(window._pnActivePlaylistDetailId);
                            return;
                        }

                        if (sub) {
                            sub.innerHTML = `<span>Danh sách phát</span>`;
                        }

                        let playlists = [];
                        if (typeof playlistService !== 'undefined') {
                            playlists = playlistService.getAll() || [];
                        } else {
                            try {
                                playlists = JSON.parse(localStorage.getItem('cinestream_playlists') || '[]');
                            } catch (e) { playlists = []; }
                        }

                        if (!playlists || playlists.length === 0) {
                            grid.className = 'as-library-grid';
                            grid.innerHTML = `
                                <div class="as-playlist-empty-card">
                                    <div class="as-playlist-empty-icon">
                                        <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                                            <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path>
                                        </svg>
                                    </div>
                                    <h4 class="as-playlist-empty-title">Bạn chưa có danh sách phát nào</h4>
                                    <p class="as-playlist-empty-desc">Tạo các danh sách phát riêng để lưu trữ và phân loại các bộ phim ngắn bạn yêu thích theo chủ đề.</p>
                                    <button type="button" class="as-btn-create-playlist" onclick="handleCreatePlaylistStandalone(event)">
                                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                                        <span>Tạo danh sách phát mới</span>
                                    </button>
                                </div>`;
                            if (pagWrap) pagWrap.style.display = 'none';
                            return;
                        }

                        grid.className = 'as-playlist-grid';
                        grid.innerHTML = playlists.map(pl => {
                            const count = pl.movies ? pl.movies.length : 0;
                            const firstMovie = (pl.movies && pl.movies.length > 0) ? pl.movies[0] : null;
                            const poster = firstMovie ? (firstMovie.thumb_url || firstMovie.cover || firstMovie.poster || '') : '';
                            return `
                                <div class="as-playlist-card" onclick="openPlaylistDetailView('${String(pl.id).replace(/'/g, "\\'")}')">
                                    <div class="as-playlist-thumb-wrap">
                                        ${poster ? `<img src="${poster}" class="as-playlist-thumb-img" alt="${(pl.name || '').replace(/"/g, '&quot;')}" loading="lazy" onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';"><div style="display:none; font-size:32px; opacity:0.6;">📁</div>` : `<div style="font-size:32px; opacity:0.6;">📁</div>`}
                                        <div class="as-playlist-badge">
                                            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg>
                                            <span>${count} phim</span>
                                        </div>
                                    </div>
                                    <div class="as-playlist-info">
                                        <h4 class="as-playlist-title" title="${(pl.name || '').replace(/"/g, '&quot;')}">${pl.name || 'Danh sách phát'}</h4>
                                        <p class="as-playlist-desc">${pl.description || pl.desc || 'Danh sách phát cá nhân'}</p>
                                        <div class="as-playlist-actions">
                                            <button class="as-playlist-btn-sub" type="button" onclick="event.stopPropagation(); if(window.openEditPlaylistModal) window.openEditPlaylistModal('${pl.id}')" title="Đổi tên / mô tả">
                                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
                                                <span>Sửa</span>
                                            </button>
                                            <button class="as-playlist-btn-sub as-playlist-btn-del" type="button" onclick="event.stopPropagation(); if(window.openDeletePlaylistModal) window.openDeletePlaylistModal('${pl.id}')" title="Xóa danh sách">
                                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                                                <span>Xóa</span>
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            `;
                        }).join('');

                        if (pagWrap) pagWrap.style.display = 'none';
                    }

                    function openPlaylistDetailView(plId) {
                        window._pnActivePlaylistDetailId = plId;
                        renderPlaylistDetailInsideLibrary(plId);
                    }

                    function closePlaylistDetailView() {
                        window._pnActivePlaylistDetailId = null;
                        renderPlaylistLibraryView();
                    }

                    function renderPlaylistDetailInsideLibrary(plId) {
                        const grid = document.getElementById('asLibraryGrid');
                        const sub = document.getElementById('asLibrarySubheading');
                        const pagWrap = document.getElementById('asLibPaginationWrap');
                        if (!grid) return;

                        let pl = null;
                        if (typeof playlistService !== 'undefined') pl = playlistService.getById(plId);
                        if (!pl) {
                            try {
                                const list = JSON.parse(localStorage.getItem('cinestream_playlists') || '[]');
                                pl = list.find(p => p.id === plId);
                            } catch(e) {}
                        }

                        if (!pl) {
                            window._pnActivePlaylistDetailId = null;
                            renderPlaylistLibraryView();
                            return;
                        }

                        const movies = pl.movies || [];

                        if (sub) {
                            sub.innerHTML = `
                                <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
                                    <button type="button" onclick="closePlaylistDetailView()" style="background:rgba(255,255,255,0.08); border:none; color:var(--as-ink); padding:6px 12px; border-radius:8px; cursor:pointer; font-weight:700; font-size:13px; display:inline-flex; align-items:center; gap:6px;">
                                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="15 18 9 12 15 6"></polyline></svg>
                                        <span>Quay lại</span>
                                    </button>
                                    <span style="opacity:0.35;">/</span>
                                    <span>${(pl.name || 'Danh sách phát')}</span>
                                    <span style="font-size:13px; opacity:0.6; font-weight:500;">(${movies.length} phim)</span>
                                </div>
                            `;
                        }

                        grid.className = 'as-library-grid';

                        if (movies.length === 0) {
                            grid.innerHTML = `
                                <div class="as-playlist-empty-card">
                                    <div class="as-playlist-empty-icon">🎬</div>
                                    <h4 class="as-playlist-empty-title">Chưa có phim ngắn nào trong danh sách</h4>
                                    <p class="as-playlist-empty-desc">Khi xem phim, bạn có thể nhấn nút "Lưu danh sách" trên trang chi tiết để thêm phim vào đây.</p>
                                    <button type="button" class="as-btn-create-playlist" onclick="switchNavView('hub')">
                                        <span>Khám phá phim ngay</span>
                                    </button>
                                </div>
                            `;
                            if (pagWrap) pagWrap.style.display = 'none';
                            return;
                        }

                        grid.innerHTML = movies.map(m => {
                            const dramaId = String(m.slug || m.id || '');
                            const title = (m.name || m.title || 'Phim ngắn').replace(/"/g, '&quot;');
                            const poster = m.thumb_url || m.cover || m.poster || '';
                            const saved = (typeof getSavedProgressForDrama === 'function') ? getSavedProgressForDrama(dramaId) : null;
                            const epNo = (saved && saved.epNo) ? saved.epNo : 1;
                            const curTime = (saved && typeof saved.currentTime === 'number') ? Math.floor(saved.currentTime) : 0;
                            const durTime = (saved && typeof saved.duration === 'number') ? Math.floor(saved.duration) : 0;
                            const hasProgress = curTime > 0;
                            const progressPct = (durTime > 0) ? Math.min(100, Math.max(4, Math.round((curTime / durTime) * 100))) : 0;
                            const timeStr = hasProgress ? formatTimeSeconds(curTime) : '';

                            return `
                                <div class="as-library-card" onclick="playDramaFromLibrary('${dramaId.replace(/'/g, "\\'")}', ${epNo}, ${curTime})" title="Tiếp tục xem: ${title}">
                                    <div class="as-search-genre-poster">
                                        <img src="${poster}" alt="${title}" loading="lazy">
                                        <div class="as-library-card-play-overlay">
                                            <div class="as-library-play-btn">
                                                <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                                                    <polygon points="6 4 20 12 6 20 6 4"/>
                                                </svg>
                                            </div>
                                        </div>
                                        ${hasProgress ? `
                                        <div class="as-library-progress-bar-wrap">
                                            <div class="as-library-progress-bar-fill" style="width: ${progressPct > 0 ? progressPct + '%' : '35%'}"></div>
                                        </div>` : ''}
                                        <button class="as-pl-remove-movie-btn" title="Xóa khỏi danh sách" onclick="event.stopPropagation(); removeMovieFromCurrentPlaylist('${pl.id}', '${dramaId.replace(/'/g, "\\'")}')">
                                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                                        </button>
                                    </div>
                                    <div class="as-library-card-title">${title}</div>
                                    <div class="as-library-card-meta">
                                        <span>Tập ${epNo}</span>
                                        ${hasProgress ? `<span class="as-library-time-tag"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" style="display:inline-block; vertical-align:-1px; margin-right:3px;"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>${timeStr}</span>` : ''}
                                    </div>
                                </div>
                            `;
                        }).join('');

                        if (pagWrap) pagWrap.style.display = 'none';
                    }

                    function removeMovieFromCurrentPlaylist(plId, movieSlug) {
                        if (typeof playlistService !== 'undefined') {
                            playlistService.removeMovie(plId, movieSlug);
                        } else {
                            try {
                                let list = JSON.parse(localStorage.getItem('cinestream_playlists') || '[]');
                                const p = list.find(x => x.id === plId);
                                if (p && p.movies) {
                                    p.movies = p.movies.filter(m => (m.slug !== movieSlug && m.id !== movieSlug));
                                    localStorage.setItem('cinestream_playlists', JSON.stringify(list));
                                }
                            } catch(e) {}
                        }
                        showToolToast('Đã xóa phim khỏi danh sách phát');
                        renderPlaylistDetailInsideLibrary(plId);
                    }

                    // Tự động lắng nghe sự kiện cập nhật danh sách phát toàn cục
                    window.addEventListener('ap:playlists-updated', () => {
                        if (typeof currentLibraryTab !== 'undefined' && currentLibraryTab === 'playlist') {
                            renderLibraryGridDirect('playlist');
                        }
                        const drama = (typeof currentActiveDrama !== 'undefined' && currentActiveDrama) || (typeof currentDetailDrama !== 'undefined' && currentDetailDrama) || (typeof getActiveDetailDrama === 'function' ? getActiveDetailDrama() : null);
                        if (drama) syncDetailActionButtons(drama);
                    });

                    // Lắng nghe sự thay đổi kích thước màn hình để tự động điều chỉnh số bộ / trang
                    window.addEventListener('resize', () => {
                        const libView = document.getElementById('asLibraryView');
                        if (libView && libView.style.display !== 'none') {
                            renderLibraryGridDirect(currentLibraryTab);
                        }
                    });

                    // Lắng nghe nút quay lại / tiến tới của trình duyệt để chuyển tab theo URL
                    window.addEventListener('popstate', (e) => {
                        const path = window.location.pathname;
                        if (path.includes('/phim-ngan/thu-vien')) {
                            let tab = 'recent';
                            if (path.endsWith('/yeu-thich')) tab = 'fav';
                            else if (path.endsWith('/danh-sach-phat')) tab = 'playlist';
                            switchLibraryTab(tab, null, false);
                        }
                    });

                    // =======================================================
                    // 🔍 TRANG TÌM KIẾM — tìm phim ngắn thật
                    // =======================================================
                    let searchState = { q: '', genre: '', status: '', sort: '' };
                    let searchDebounce = null;

                    function onSearchInput(q) {
                        clearTimeout(searchDebounce);
                        searchDebounce = setTimeout(() => {
                            searchState.q = (q || '').trim();
                            currentSearchPage = 1;
                            renderSearchResults();
                            syncSearchUrl();
                        }, 180);
                    }

                    /* Ghi từ khoá lên URL để F5 hoặc copy link vẫn giữ kết quả */
                    function syncSearchUrl() {
                        try {
                            const url = new URL(window.location.href);
                            if (searchState.q) url.searchParams.set('q', searchState.q);
                            else url.searchParams.delete('q');
                            window.history.replaceState({}, '', url.toString());
                        } catch (e) { }
                    }

                    /* Khi user gõ tìm kiếm ở HEADER khi đang ở /phim-ngan thì trình duyệt
                       chuyển sang /phim-ngan/tim-kiem?q=... -> đọc từ khoá và chạy tìm luôn */
                    (function initSearchFromHeader() {
                        const apply = () => {
                            let q = '';
                            try {
                                q = new URLSearchParams(window.location.search || '').get('q') || '';
                            } catch (e) { }
                            q = q.trim();
                            if (!q) return;
                            const inp = document.getElementById('asSearchInput');
                            if (inp) inp.value = q;
                            searchState.q = q;
                            if (typeof renderSearchResults === 'function') renderSearchResults();
                            const results = document.getElementById('asSearchResults');
                            if (results) results.style.display = 'grid';
                        };
                        if (document.readyState === 'loading') {
                            document.addEventListener('DOMContentLoaded', apply);
                        } else {
                            apply();
                        }
                    })();

                    // Đóng mọi filter menu đang mở
                    function closeAllFilterMenus() {
                        document.querySelectorAll('.as-filter-menu.open').forEach(m => m.classList.remove('open'));
                        document.querySelectorAll('.as-filter-pill.open').forEach(b => b.classList.remove('open'));
                    }

                    // Mở/đóng menu của 1 filter pill
                    function toggleFilterMenu(btn) {
                        const type = btn.dataset.filter;
                        if (!type) return;
                        const menu = document.getElementById('asFilterMenu' + type.charAt(0).toUpperCase() + type.slice(1));
                        if (!menu) return;
                        const willOpen = !menu.classList.contains('open');
                        closeAllFilterMenus();
                        if (willOpen) {
                            menu.classList.add('open');
                            btn.classList.add('open');
                        }
                    }

                    // Danh sách thể loại chuẩn Ảnh 1
                    const SEARCH_GENRE_PRESETS = [
                        'Tất cả thể loại',
                        'Tổng tài & Hào môn',
                        'Báo thù & Vả mặt',
                        'Nghịch tập & Vươn lên',
                        'Trọng sinh',
                        'Xuyên không',
                        'Ngọt sủng',
                        'Ngược tâm',
                        'Cưới trước yêu sau',
                        'Gia đình & Tình thân',
                        'Cổ trang & Cung đấu',
                        'Huyền huyễn & Tiên hiệp',
                        'Người sói & Siêu nhiên',
                        'Mafia & Xã hội đen',
                        'Danh tính bí ẩn',
                        'Thanh xuân & Học đường',
                        'Nữ cường',
                        'Chiến thần & Đô thị',
                        'Kinh dị & Bí ẩn',
                        'Hài hước & Nhẹ nhàng'
                    ];

                    // Dựng option cho các filter menu (gọi 1 lần khi vào trang)
                    function buildFilterMenus() {
                        const genreBody = document.getElementById('asFilterGenreBody');
                        if (genreBody) {
                            const combined = [...new Set([...SEARCH_GENRE_PRESETS, ...(SEARCH_GENRES || [])])];
                            genreBody.innerHTML = combined.map(g => {
                                const isAll = (g === 'Tất cả thể loại' || g === 'Tất cả');
                                const label = isAll ? 'Tất cả thể loại' : g;
                                const val = isAll ? '' : g;
                                return `<button type="button" class="as-filter-genre-pill" data-genre="${encodeURIComponent(val)}" onclick="selectGenrePill('${String(val).replace(/'/g, "\\'")}', this)">${label}</button>`;
                            }).join('');
                        }
                        const statusMenu = document.getElementById('asFilterMenuStatus');
                        if (statusMenu) {
                            statusMenu.innerHTML = ['Tất cả', 'Hoàn thành'].map(s => `
                    <button class="as-filter-opt" onclick="setSearchFilter('status', ${s === 'Tất cả' ? "''" : `'${s}'`}, this)">
                        <span>${s}</span>
                        <span class="as-filter-check"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span>
                    </button>`).join('');
                        }
                        const sortMenu = document.getElementById('asFilterMenuSort');
                        if (sortMenu) {
                            sortMenu.innerHTML = [
                                { v: '', label: 'Mặc định' },
                                { v: 'views', label: 'Lượt xem' },
                                { v: 'likes', label: 'Lượt thích' },
                                { v: 'episodes', label: 'Số tập' }
                            ].map(o => `
                    <button class="as-filter-opt" onclick="setSearchFilter('sort', '${o.v}', this)">
                        <span>${o.label}</span>
                        <span class="as-filter-check"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span>
                    </button>`).join('');
                        }
                        markFilterActive();
                    }

                    // Chọn thể loại dạng viên thuốc (Ảnh 1)
                    function selectGenrePill(genreName, btn) {
                        searchState.genre = genreName || '';
                        currentSearchPage = 1;
                        markFilterActive();
                        renderSearchResults();
                    }

                    // Đánh dấu option đang chọn
                    function markFilterActive() {
                        // Genre cloud pills
                        const genreBody = document.getElementById('asFilterGenreBody');
                        if (genreBody) {
                            const cur = (searchState.genre || '').trim().toLowerCase();
                            genreBody.querySelectorAll('.as-filter-genre-pill').forEach(pill => {
                                const gVal = decodeURIComponent(pill.dataset.genre || '').trim().toLowerCase();
                                const isMatch = (!cur && !gVal) || (cur && gVal === cur);
                                pill.classList.toggle('active', !!isMatch);
                            });
                        }

                        // Status & Sort menus
                        ['status', 'sort'].forEach(type => {
                            const menu = document.getElementById('asFilterMenu' + type.charAt(0).toUpperCase() + type.slice(1));
                            if (!menu) return;
                            menu.querySelectorAll('.as-filter-opt').forEach(opt => {
                                const label = (opt.querySelector('span') || {}).textContent || '';
                                opt.classList.toggle('active', !!(searchState[type] && label === searchState[type]));
                            });
                        });

                        // Filter pills trên thanh tìm kiếm
                        ['genre', 'status', 'sort'].forEach(type => {
                            const pill = document.querySelector(`.as-filter-pill[data-filter="${type}"]`);
                            if (pill) {
                                const base = type === 'genre' ? 'Thể loại' : (type === 'status' ? 'Tình trạng' : 'Sắp xếp');
                                const cur = searchState[type];
                                const label = cur ? (cur.length > 14 ? cur.slice(0, 14) + '…' : cur) : base;
                                const svg = pill.querySelector('svg');
                                pill.innerHTML = `${label} `;
                                if (svg) pill.appendChild(svg);
                                pill.classList.toggle('active', !!cur);
                            }
                        });
                    }

                    function setSearchFilter(type, value, optBtn) {
                        searchState[type] = value || '';
                        currentSearchPage = 1;
                        markFilterActive();
                        closeAllFilterMenus();
                        renderSearchResults();
                    }

                    // Nút "Lượt xem" / "Lượt thích": sắp xếp nhanh
                    function sortSearchBy(key) {
                        searchState.sort = (searchState.sort === key) ? '' : key;
                        currentSearchPage = 1;
                        markFilterActive();
                        renderSearchResults();
                    }

                    function isSearchActive() {
                        return !!(searchState.q || searchState.genre || searchState.status || searchState.sort);
                    }

                    let currentSearchPage = 1;
                    const SEARCH_PAGE_SIZE = 18;
                    let lastFilteredSearchResults = [];

                    function renderSearchResults() {
                        const results = document.getElementById('asSearchResults');
                        const status = document.getElementById('asSearchStatus');
                        const statusText = document.getElementById('asSearchStatusText');
                        const hint = document.getElementById('asSearchHint');
                        const pagWrap = document.getElementById('asSearchPaginationWrap');
                        if (!results) return;

                        // Lọc theo từ khóa + thể loại + tình trạng (hỗ trợ cả tiếng Việt có dấu & không dấu)
                        function stripVnTones(str) {
                            return String(str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().trim();
                        }

                        const q = (searchState.q || '').toLowerCase().trim();
                        const qClean = stripVnTones(searchState.q);
                        const filterGenre = (searchState.genre || '').toLowerCase().trim();
                        const filterGenreClean = stripVnTones(searchState.genre);

                        let items = (typeof SEARCH_POOL !== 'undefined' && Array.isArray(SEARCH_POOL)) ? [...SEARCH_POOL] : [];

                        if (qClean || filterGenreClean || searchState.status) {
                            items = items.filter(d => {
                                if (filterGenreClean) {
                                    const dGenre = stripVnTones(d.genre);
                                    const dTitle = stripVnTones(d.title);
                                    let match = dGenre.includes(filterGenreClean) || dTitle.includes(filterGenreClean);
                                    if (!match) {
                                        const tokens = filterGenreClean.split(/&|,|\s+/).map(t => t.trim()).filter(t => t.length > 2);
                                        match = tokens.some(t => dGenre.includes(t) || dTitle.includes(t));
                                    }
                                    if (!match) return false;
                                }
                                if (searchState.status === 'Hoàn thành' && String(d.totalEpisodes) === '0') return false;
                                if (qClean) {
                                    const titleClean = stripVnTones(d.title);
                                    const genreClean = stripVnTones(d.genre);
                                    return titleClean.includes(qClean) || genreClean.includes(qClean);
                                }
                                return true;
                            });
                        }

                        // Sắp xếp
                        if (searchState.sort === 'views') items.sort((a, b) => (b.stats?.views || 0) - (a.stats?.views || 0));
                        else if (searchState.sort === 'likes') items.sort((a, b) => (b.stats?.likes || 0) - (a.stats?.likes || 0));
                        else if (searchState.sort === 'episodes') items.sort((a, b) => (b.totalEpisodes || 0) - (a.totalEpisodes || 0));
                        else {
                            // Mặc định: Phim có Vietsub / Lồng tiếng được xếp ưu tiên lên đầu
                            items.sort((a, b) => {
                                const aSub = (a.hasSub || a.isDubbed) ? 1 : 0;
                                const bSub = (b.hasSub || b.isDubbed) ? 1 : 0;
                                return bSub - aSub;
                            });
                        }

                        lastFilteredSearchResults = items;

                        // Trạng thái thông báo
                        if (isSearchActive()) {
                            if (status) {
                                status.style.display = 'flex';
                                const kw = searchState.q ? ` cho "${searchState.q}"` : (searchState.genre ? ` thể loại "${searchState.genre}"` : '');
                                if (statusText) statusText.textContent = `${items.length} phim ngắn${kw}`;
                            }
                            if (hint) hint.textContent = `Hiển thị danh sách kết quả phù hợp (${items.length} phim)`;
                        } else {
                            if (status) status.style.display = 'none';
                            if (hint) hint.textContent = 'Tất cả phim ngắn đặc sắc — Khám phá & thưởng thức';
                        }

                        // Phân trang
                        const totalPages = Math.max(1, Math.ceil(items.length / SEARCH_PAGE_SIZE));
                        if (currentSearchPage > totalPages) currentSearchPage = 1;
                        if (currentSearchPage < 1) currentSearchPage = 1;

                        const startIdx = (currentSearchPage - 1) * SEARCH_PAGE_SIZE;
                        const pageItems = items.slice(startIdx, startIdx + SEARCH_PAGE_SIZE);

                        if (items.length === 0) {
                            results.innerHTML = '<div class="as-search-empty"><svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" style="margin-bottom:12px;opacity:0.6;"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg><p style="font-size:15px;font-weight:600;margin-bottom:4px;">Không tìm thấy phim ngắn nào phù hợp.</p><p style="font-size:13px;opacity:0.75;">Thử thay đổi từ khóa hoặc bộ lọc thể loại khác nhé!</p></div>';
                            if (pagWrap) pagWrap.style.display = 'none';
                            return;
                        }

                        results.innerHTML = pageItems.map(d => {
                            const titleEsc = (d.title || '').replace(/"/g, '&quot;');
                            const dramaIdEsc = String(d.id || '').replace(/'/g, "\\'");
                            const coverUrl = d.cover || 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=500&auto=format&fit=crop';
                            const epCount = d.totalEpisodes ? (d.totalEpisodes + ' tập') : '';
                            const viewsCount = (d.stats && d.stats.views) ? (d.stats.views >= 1000 ? (d.stats.views / 1000).toFixed(1) + 'k' : d.stats.views) : '';
                            const genreBadge = d.genre ? d.genre.split(/[,/&]/)[0].trim() : '';

                            const isDub = d.isDubbed || (d.title && (d.title.toLowerCase().includes('lồng tiếng') || d.title.toLowerCase().includes('thuyết minh')));
                            const subBadgeHtml = isDub ? `<span class="as-badge-dub">🎙️ LỒNG TIẾNG</span>` : `<span class="as-badge-sub">CC VIETSUB</span>`;

                            return `
                                <div class="as-search-result-item" onclick="openDramaDetail('${dramaIdEsc}')" title="${titleEsc}">
                                    <div class="as-search-result-poster">
                                        <img src="${coverUrl}" alt="${titleEsc}" loading="lazy" onerror="this.onerror=null; this.src='https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=500&auto=format&fit=crop';">
                                        <div class="as-search-result-play-overlay">
                                            <div class="as-search-play-btn">
                                                <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                                                    <polygon points="6 4 20 12 6 20 6 4"/>
                                                </svg>
                                            </div>
                                        </div>
                                        ${subBadgeHtml}
                                        ${epCount ? `<span class="as-search-ep-badge">${epCount}</span>` : ''}
                                    </div>
                                    <div class="as-search-result-name">${d.title || ''}</div>
                                    <div class="as-search-result-meta">
                                        ${genreBadge ? `<span class="as-search-meta-genre">${genreBadge}</span>` : ''}
                                        ${viewsCount ? `
                                            <span class="as-search-meta-views">
                                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" style="display:inline-block; vertical-align:-1px; margin-right:2px;"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>${viewsCount}
                                            </span>
                                        ` : ''}
                                    </div>
                                </div>
                            `;
                        }).join('');

                        // Cập nhật giao diện phân trang
                        if (pagWrap) {
                            if (totalPages > 1) {
                                pagWrap.style.display = 'flex';
                                const prevBtn = document.getElementById('asSearchPrevBtn');
                                const nextBtn = document.getElementById('asSearchNextBtn');
                                const pageInp = document.getElementById('asSearchPageInput');
                                const totalSpan = document.getElementById('asSearchTotalPages');
                                if (prevBtn) prevBtn.disabled = (currentSearchPage <= 1);
                                if (nextBtn) nextBtn.disabled = (currentSearchPage >= totalPages);
                                if (pageInp) {
                                    pageInp.value = currentSearchPage;
                                    pageInp.max = totalPages;
                                }
                                if (totalSpan) totalSpan.textContent = totalPages;
                            } else {
                                pagWrap.style.display = 'none';
                            }
                        }
                    }

                    function changeSearchPage(delta) {
                        const totalPages = Math.max(1, Math.ceil((lastFilteredSearchResults.length || 0) / SEARCH_PAGE_SIZE));
                        const target = currentSearchPage + delta;
                        if (target >= 1 && target <= totalPages) {
                            currentSearchPage = target;
                            renderSearchResults();
                            const results = document.getElementById('asSearchResults');
                            if (results) results.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }
                    }

                    function jumpToSearchPage(val) {
                        const totalPages = Math.max(1, Math.ceil((lastFilteredSearchResults.length || 0) / SEARCH_PAGE_SIZE));
                        let num = parseInt(val, 10);
                        if (isNaN(num)) num = 1;
                        if (num < 1) num = 1;
                        if (num > totalPages) num = totalPages;
                        currentSearchPage = num;
                        renderSearchResults();
                        const results = document.getElementById('asSearchResults');
                        if (results) results.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }

                    function clearSearch() {
                        searchState = { q: '', genre: '', status: '', sort: '' };
                        currentSearchPage = 1;
                        const inp = document.getElementById('asSearchInput');
                        if (inp) inp.value = '';
                        markFilterActive();
                        renderSearchResults();
                    }

                    // Bấm thẻ thể loại => mở trang THÔNG TIN phim (như user yêu cầu: bấm để xem thông tin)
                    function onGenreItemClick(genreName, dramaId) {
                        if (dramaId) {
                            // Mở luôn chi tiết + danh sách tập của phim đầu tiên trong nhóm này
                            if (typeof openDramaDetail === 'function') openDramaDetail(dramaId);
                            else showPhimNganView('search');
                            return;
                        }
                        // Không xác định được phim cụ thể thì lọc theo tên nhóm như trước
                        searchState.genre = (searchState.genre === genreName) ? '' : genreName;
                        markFilterActive();
                        renderSearchResults();
                        const grid = document.getElementById('asSearchGenreGrid');
                        if (grid) grid.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }

                    // Đóng filter menu khi click ra ngoài
                    document.addEventListener('click', (e) => {
                        if (!e.target.closest || !e.target.closest('.as-filter-wrap')) closeAllFilterMenus();
                    });
                    document.addEventListener('DOMContentLoaded', buildFilterMenus);

                    // =======================================================
                    // 🎬 REELS — Chuyển mượt sang trang Đề xuất /phim-ngan/de-xuat
                    // =======================================================
                    let reelsLock = false;

                    function openReels() {
                        // Đảm bảo đóng modal Reels cũ nếu có để không bị kẹt overlay đen
                        const feed = document.getElementById('asReelsFeed');
                        if (feed) feed.classList.remove('active');
                        const feedVideo = document.getElementById('asReelsVideo');
                        if (feedVideo) {
                            try { feedVideo.pause(); feedVideo.src = ''; } catch (e) { }
                        }
                        document.body.style.overflow = '';

                        // Lấy thông tin phim hiện tại đang xem/ở trang chi tiết
                        let dramaToPlay = currentActiveDrama || currentDetailDrama || null;
                        if (!dramaToPlay && typeof PN_DETAIL_CACHE !== 'undefined') {
                            const m = window.location.pathname.match(/\/thong-tin\/([^\/?#]+)/);
                            if (m && m[1]) {
                                dramaToPlay = PN_DETAIL_CACHE.get(m[1]);
                            }
                        }
                        if (!dramaToPlay && typeof initDrama !== 'undefined' && initDrama) {
                            dramaToPlay = initDrama;
                        }

                        let epToPlay = 1;
                        if (typeof currentDetailEpNo !== 'undefined' && currentDetailEpNo > 0) {
                            epToPlay = currentDetailEpNo;
                        } else if (typeof currentActiveEpIdx !== 'undefined' && currentActiveEpIdx >= 0) {
                            epToPlay = currentActiveEpIdx + 1;
                        }

                        if (dramaToPlay) {
                            recDrama = dramaToPlay;
                            recEpisode = epToPlay;
                            if (dramaToPlay.id) {
                                recDramaDetailCache.set(String(dramaToPlay.id), dramaToPlay);
                            }
                            const pool = getRecommendPool();
                            const existingIdx = pool.findIndex(item => String(item.id) === String(dramaToPlay.id));
                            if (existingIdx > 0) {
                                pool.splice(existingIdx, 1);
                                pool.unshift(dramaToPlay);
                            } else if (existingIdx === -1) {
                                pool.unshift(dramaToPlay);
                            }
                        }

                        // Cập nhật URL trình duyệt sang trang /phim-ngan/de-xuat
                        try {
                            if (window.location.pathname !== '/phim-ngan/de-xuat') {
                                window.history.pushState({ view: 'recommend', dramaId: dramaToPlay ? dramaToPlay.id : '' }, '', '/phim-ngan/de-xuat');
                            }
                        } catch (e) { }

                        // Chuyển sang view Đề xuất
                        if (typeof showPhimNganView === 'function') {
                            showPhimNganView('recommend');
                        } else if (typeof handlePhimNganTabClick === 'function') {
                            handlePhimNganTabClick(null, 'recommend');
                        }
                    }

                    function closeReels() {
                        const feed = document.getElementById('asReelsFeed');
                        const video = document.getElementById('asReelsVideo');
                        if (video) { video.pause(); video.src = ''; }
                        if (feed) feed.classList.remove('active');
                        document.body.style.overflow = '';
                        reelsLock = false;
                        // Quay lại phát tập đang xem trong trình phát lớn
                        if (currentActiveDrama && typeof currentActiveDrama.episodes !== 'undefined' &&
                            currentActiveDrama.episodes[currentActiveEpIdx]) {
                            playEpisodeByIndex(currentActiveEpIdx);
                        }
                    }

                    function loadReelsEpisode(idx) {
                        if (!currentActiveDrama || !currentActiveDrama.episodes) return;
                        const eps = currentActiveDrama.episodes;
                        if (idx < 0 || idx >= eps.length) return;
                        currentActiveEpIdx = idx;
                        const ep = eps[idx];
                        const total = eps.length;
                        const video = document.getElementById('asReelsVideo');
                        const label = document.getElementById('asReelsEpLabel');
                        const title = document.getElementById('asReelsTitle');
                        const progress = document.getElementById('asReelsProgressFill');
                        if (label) label.textContent = `Tập ${ep.no || (idx + 1)} · xem trước`;
                        if (title) title.textContent = currentActiveDrama.title || '';
                        if (progress) progress.style.width = ((idx + 1) / total * 100) + '%';
                        if (video && ep.videoUrl) {
                            video.src = ep.videoUrl;
                            video.load();
                            const p = video.play();
                            if (p && p.catch) p.catch(() => { });
                        }
                    }

                    // Lướt lên → tập trước, lướt xuống → tập sau
                    function reelsStep(direction) {
                        if (reelsLock || !currentActiveDrama) return;
                        const next = currentActiveEpIdx + direction;
                        const total = (currentActiveDrama.episodes || []).length;
                        if (next < 0 || next >= total) return;
                        reelsLock = true;
                        loadReelsEpisode(next);
                        setTimeout(() => { reelsLock = false; }, 600);
                    }

                    // Bắt sự kiện lướt/phiím cho Reels
                    (function initReelsGestures() {
                        const feed = document.getElementById('asReelsFeed');
                        if (!feed) return;
                        let touchStartY = null;
                        feed.addEventListener('wheel', (e) => {
                            if (Math.abs(e.deltaY) < 8) return;
                            e.preventDefault();
                            reelsStep(e.deltaY > 0 ? 1 : -1);
                        }, { passive: false });
                        feed.addEventListener('touchstart', (e) => {
                            touchStartY = e.touches[0].clientY;
                        }, { passive: true });
                        feed.addEventListener('touchend', (e) => {
                            if (touchStartY === null) return;
                            const delta = touchStartY - (e.changedTouches[0] ? e.changedTouches[0].clientY : touchStartY);
                            if (Math.abs(delta) > 40) reelsStep(delta > 0 ? 1 : -1);
                            touchStartY = null;
                        }, { passive: true });
                        document.addEventListener('keydown', (e) => {
                            const feedEl = document.getElementById('asReelsFeed');
                            if (!feedEl || !feedEl.classList.contains('active')) return;
                            if (e.key === 'ArrowDown' || e.key === 'PageDown') { e.preventDefault(); reelsStep(1); }
                            else if (e.key === 'ArrowUp' || e.key === 'PageUp') { e.preventDefault(); reelsStep(-1); }
                            else if (e.key === 'Escape') closeReels();
                        });
                    })();

                    // Mở đúng view khi vào bằng link /phim-ngan#asSearchView hoặc #asLibraryView hoặc URL trực tiếp
                    document.addEventListener('DOMContentLoaded', () => {
                        const hash = (window.location.hash || '');
                        const path = (window.location.pathname || '');

                        /* AN TOÀN (lớp 2): URL là trang xem (/phim-ngan/xem/:id) mà rạp chiếu
                           chưa mở — do trình duyệt dùng HTML cũ còn cache — thì bật ngay.
                           Không có lớp này, người dùng sẽ thấy trang chủ/A-Z/footer thay vì
                           trình phát và phải tự F5 mới đúng. */
                        if (path.includes('/xem/') || path.includes('/phim/')) {
                            const modal = document.getElementById('asTheaterModal');
                            if (modal && !modal.classList.contains('active')) {
                                if (typeof dismissMiniPlayerForNewWatch === 'function') dismissMiniPlayerForNewWatch();
                                if (typeof hideAllPhimNganViews === 'function') hideAllPhimNganViews();
                                modal.style.removeProperty('display');
                                modal.style.removeProperty('pointer-events');
                                modal.classList.add('active');
                                document.body.style.overflow = 'hidden';
                                if (typeof currentActiveDrama !== 'undefined' && currentActiveDrama) {
                                    const epMatch = (window.location.search || '').match(/[?&]ep=(\d+)/);
                                    const epNo = epMatch ? Math.max(1, parseInt(epMatch[1], 10) || 1) : 1;
                                    if (typeof startPlayingFromDetail === 'function') startPlayingFromDetail(epNo);
                                }
                            }
                        }

                        if (hash === '#asSearchView' || path.endsWith('/tim-kiem')) {
                            showPhimNganView('search');
                        } else if (hash === '#asLibraryView' || path.endsWith('/thu-vien')) {
                            showPhimNganView('library');
                        } else if (hash === '#asRecommendView' || path.endsWith('/de-xuat') || (typeof pnView !== 'undefined' && pnView === 'recommend')) {
                            showPhimNganView('recommend');
                        }
                    });

                    // Xử lý nút Back/Forward của trình duyệt để đồng bộ view, URL và trạng thái rạp chiếu
                    window.addEventListener('popstate', (e) => {
                        const path = window.location.pathname || '';
                        const modal = document.getElementById('asTheaterModal');
                        const detailView = document.getElementById('asDramaDetailView');
                        const mainHub = document.getElementById('asMainHub');

                        if (path.includes('/xem/') || path.includes('/phim/')) {
                            // Vào trang xem phim: tắt mini player và kích hoạt rạp chiếu
                            if (typeof dismissMiniPlayerForNewWatch === 'function') dismissMiniPlayerForNewWatch();
                            const m = path.match(/\/(?:xem|phim)\/([^\/?#]+)/);
                            const did = (e.state && e.state.dramaId) || (m ? m[1] : (currentActiveDrama ? currentActiveDrama.id : ''));
                            const urlParams = new URLSearchParams(window.location.search || '');
                            const epNo = parseInt(urlParams.get('ep') || '1', 10);
                            const seekTime = parseFloat(urlParams.get('t') || '0');
                            if (did) {
                                if (currentActiveDrama && currentActiveDrama.id === did) {
                                    startPlayingFromDetail(epNo, seekTime);
                                } else if (typeof openDramaPlayer === 'function') {
                                    openDramaPlayer(did, epNo, seekTime);
                                }
                            }
                            return;
                        } else {
                            // Thoát khỏi rạp chiếu nếu đang mở
                            if (modal && modal.classList.contains('active')) {
                                const video = document.getElementById('asVideoEl');
                                if (currentActiveDrama && video && !video.paused) {
                                    startMiniPlayer();
                                } else {
                                    stopCinemaPlayback({ keepMini: false });
                                }
                            } else if (!miniPlayerActive) {
                                stopCinemaPlayback({ keepMini: false });
                            }
                            const recVideo = document.getElementById('asRecVideoElement');
                            if (recVideo) { try { recVideo.pause(); recVideo.muted = true; } catch (e) { } }
                            if (typeof recSubPoller !== 'undefined' && recSubPoller) {
                                clearInterval(recSubPoller);
                                recSubPoller = null;
                            }
                            if (typeof window._asReelsAutoplayCleanup === 'function') {
                                try { window._asReelsAutoplayCleanup(); } catch (e) { }
                                window._asReelsAutoplayCleanup = null;
                            }

                            if (typeof closeMobileCinemaSheet === 'function') closeMobileCinemaSheet();
                            if (typeof closeToolPop === 'function') closeToolPop();
                            if (typeof cleanupTheaterFs === 'function') cleanupTheaterFs();

                            if (modal) {
                                modal.classList.remove('active', 'mobile-fs', 'cinema-fs');
                                modal.style.setProperty('display', 'none', 'important');
                                modal.style.setProperty('visibility', 'hidden', 'important');
                                modal.style.setProperty('pointer-events', 'none', 'important');
                                modal.style.setProperty('z-index', '-1', 'important');
                            }
                            const mBackdrop = document.getElementById('asMobileSheetBackdrop');
                            if (mBackdrop) {
                                mBackdrop.classList.remove('active');
                                mBackdrop.style.pointerEvents = 'none';
                                mBackdrop.style.display = 'none';
                            }
                            const rBackdrop = document.getElementById('asRecSheetBackdrop');
                            if (rBackdrop) {
                                rBackdrop.classList.remove('active');
                                rBackdrop.style.pointerEvents = 'none';
                                rBackdrop.style.display = 'none';
                            }

                            document.body.classList.remove('as-cinema-open', 'theater-mode-active', 'page-player-mode', 'as-theater-fullscreen-active');
                            document.documentElement.classList.remove('as-cinema-open', 'theater-mode-active');
                            document.body.style.overflow = '';
                            document.body.style.height = '';
                            document.body.style.touchAction = '';
                            document.documentElement.style.overflow = '';
                            document.documentElement.style.height = '';

                            if (path.includes('/thong-tin/')) {
                                document.body.classList.remove('page-recommend-mode');
                                document.body.classList.add('page-detail-mode');
                                const dramaMatch = path.match(/\/thong-tin\/([^\/?#]+)/);
                                const did = (e.state && e.state.dramaId) || (dramaMatch ? dramaMatch[1] : (currentActiveDrama ? currentActiveDrama.id : ''));
                                if (did) {
                                    switchToDetailView(did, { isPopState: true });
                                    if (currentActiveDrama && currentActiveDrama.id === did) {
                                        if (typeof renderDramaDetailView === 'function') {
                                            renderDramaDetailView(currentActiveDrama, currentActiveEpIdx + 1);
                                        }
                                    } else if (typeof openDramaDetail === 'function') {
                                        openDramaDetail(did, 1, { isPopState: true });
                                    }
                                } else {
                                    if (detailView) {
                                        detailView.style.removeProperty('display');
                                        detailView.style.setProperty('display', 'block', 'important');
                                    }
                                }
                            } else if (path.includes('/xem/')) {
                                const epMatch = (window.location.search || '').match(/ep=(\d+)/);
                                const ep = epMatch ? parseInt(epMatch[1], 10) : 1;
                                const dramaMatch = path.match(/\/xem\/([^\/?#]+)/);
                                const did = (e.state && e.state.dramaId) || (dramaMatch ? dramaMatch[1] : '');
                                if (did) {
                                    openDramaPlayer(did, ep);
                                } else {
                                    showPhimNganView('home');
                                }
                            } else if (path.includes('/de-xuat')) {
                                showPhimNganView('recommend');
                            } else if (path.includes('/tim-kiem')) {
                                showPhimNganView('search');
                            } else if (path.includes('/thu-vien')) {
                                showPhimNganView('library');
                            } else {
                                showPhimNganView('home');
                            }
                        }
                    });

                    // =======================================================
                    // ⭐ TRANG ĐỀ XUẤT — REELS SHORT DRAMA PLAYER (Chuẩn TikTok / Reels)
                    // =======================================================
                    let recDrama = null;
                    let recEpisode = 1;
                    let recPool = [];
                    let recSoundMuted = false;
                    let isReelsSliding = false;
                    let lastWheelTime = 0;
                    const recDramaDetailCache = new Map();

                    function getRecommendPool() {
                        if (recPool.length > 0) return recPool;
                        const seen = new Set();
                        const combined = [];
                        const all = [
                            ...(INITIAL_REC_DRAMA ? [INITIAL_REC_DRAMA] : []),
                            ...(typeof PRIMARY_HERO !== 'undefined' && PRIMARY_HERO ? [PRIMARY_HERO] : []),
                            ...(typeof ALL_RECOMMEND_DRAMAS !== 'undefined' ? ALL_RECOMMEND_DRAMAS : []),
                            ...(HERO_ITEMS || []),
                            ...(TRENDING_DRAMAS || []),
                            ...(SUGGEST_DRAMAS || [])
                        ];
                        all.forEach(d => {
                            if (d && d.id && !seen.has(String(d.id))) {
                                seen.add(String(d.id));
                                combined.push(d);
                            }
                        });
                        recPool = combined;
                        return recPool;
                    }

                    // Khởi tạo Reels khi vào trang
                    function initRecommendReels() {
                        const pool = getRecommendPool();
                        if (!recDrama) {
                            recDrama = INITIAL_REC_DRAMA || pool[0] || null;
                            recEpisode = 1;
                        }
                        renderRecommend();
                        initReelsListeners();
                    }

                    function renderRecommend(direction = null) {
                        const pool = getRecommendPool();
                        if (!recDrama && pool.length > 0) recDrama = pool[0];
                        const d = recDrama;
                        if (!d) return;

                        const frameEl = document.getElementById('asRecVideoFrame');
                        const posterEl = document.getElementById('asRecVideoPoster');
                        const videoEl = document.getElementById('asRecVideoElement');
                        const titleEl = document.getElementById('asRecTitle');
                        const genresEl = document.getElementById('asRecGenres');
                        const descEl = document.getElementById('asRecDesc');
                        const epCountEl = document.getElementById('asRecEpCount');
                        const counterEl = document.getElementById('asRecCounter');
                        const noteEl = document.getElementById('asRecNote');
                        const playLabel = document.getElementById('asRecPlayLabel');
                        const epNums = document.getElementById('asRecEpNums');
                        const nextList = document.getElementById('asRecNextList');
                        const moreBtn = document.querySelector('.as-rec-more');
                        const subCn = document.getElementById('asRecSubCn');
                        const subVi = document.getElementById('asRecSubVi');

                        // Slide Animation Reels NỘI BỘ (Chỉ video/ảnh trượt bên trong khung, khung ngoài & cột xung quanh đứng yên 100%)
                        if (direction && frameEl) {
                            frameEl.classList.remove('reels-slide-next', 'reels-slide-prev');
                            /* Restart animation khong can doc layout (khong bi bao forced reflow) */
                            try { frameEl.getAnimations().forEach(a => a.cancel()); } catch (e) { }
                            frameEl.classList.add(direction > 0 ? 'reels-slide-next' : 'reels-slide-prev');
                            setTimeout(() => {
                                frameEl.classList.remove('reels-slide-next', 'reels-slide-prev');
                            }, 350);
                        }

                        const total = d.totalEpisodes || (d.episodes ? d.episodes.length : 0) || 1;
                        const currentIdx = pool.findIndex(item => String(item.id) === String(d.id));
                        const displayIdx = currentIdx >= 0 ? (currentIdx + 1) : 1;
                        const totalCount = pool.length > 0 ? pool.length : 1;

                        // Cập nhật thông tin cột trái
                        if (titleEl) titleEl.textContent = d.title || 'Phim ngắn';
                        if (genresEl) genresEl.textContent = d.genre || 'Phim ngắn kịch tính';
                        if (descEl) descEl.textContent = d.intro || '';
                        if (epCountEl) epCountEl.textContent = total + ' tập';
                        const counterText = String(displayIdx).padStart(2, '0') + ' / ' + String(totalCount).padStart(2, '0');
                        if (counterEl) counterEl.textContent = counterText;
                        // Đồng bộ counter trong nhóm nổi trên video (mobile)
                        document.querySelectorAll('.as-rec-topbar-right .as-rec-counter').forEach(el => {
                            el.textContent = counterText;
                        });
                        if (noteEl) noteEl.innerHTML = `<span class="as-rec-dot">●</span> Tập ${recEpisode} · xem trước`;
                        if (playLabel) playLabel.textContent = recEpisode === 1 ? 'Xem từ tập 1' : ('Xem tiếp tập ' + recEpisode);
                        if (moreBtn) moreBtn.style.display = d.intro ? '' : 'none';

                        // Triệt tiêu 100% các dòng phụ đề fake ngẫu nhiên
                        if (subCn) {
                            subCn.textContent = '';
                            subCn.style.display = 'none';
                        }
                        if (subVi) {
                            subVi.textContent = '';
                            subVi.style.display = 'none';
                        }
                        recCues = [];
                        if (descEl) descEl.style.webkitLineClamp = '3';

                        // Poster
                        const fallbackPoster = 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=500&auto=format&fit=crop';
                        if (posterEl) {
                            posterEl.classList.remove('hidden');
                            posterEl.src = d.cover || fallbackPoster;
                        }

                        // Dãy số tập 1..7 + "..."
                        if (epNums) {
                            epNums.innerHTML = '';
                            const maxBtn = Math.min(7, total);
                            for (let i = 1; i <= maxBtn; i++) {
                                const b = document.createElement('button');
                                b.className = 'as-rec-ep-num' + (i === recEpisode ? ' active' : '');
                                b.textContent = String(i);
                                b.onclick = () => pickRecEpisode(i);
                                epNums.appendChild(b);
                            }
                            if (total > 7) {
                                const more = document.createElement('button');
                                more.className = 'as-rec-ep-more';
                                more.textContent = '•••';
                                more.onclick = () => openRecPlay();
                                epNums.appendChild(more);
                            }
                        }

                        // Danh sách 4 phim "Tiếp theo"
                        if (nextList) {
                            const upcoming = [];
                            for (let i = 1; i <= 4; i++) {
                                const nextIndex = (currentIdx + i) % pool.length;
                                if (pool[nextIndex]) upcoming.push(pool[nextIndex]);
                            }
                            nextList.innerHTML = upcoming.map(dd => `
                    <div class="as-rec-next-item" onclick="switchRecDrama('${String(dd.id).replace(/'/g, "\\'")}')">
                        <img src="${dd.cover || fallbackPoster}" alt="${dd.title || ''}" loading="lazy" onerror="this.onerror=null; this.src='${fallbackPoster}';">
                        <div class="as-rec-next-item-title">${dd.title || ''}</div>
                    </div>`).join('');
                        }

                        // Tự động load và phát video thật của phim
                        loadAndPlayReelsVideo(d, recEpisode);
                    }

                    // Lấy video tập phim và phát trực tiếp
                    async function loadAndPlayReelsVideo(drama, epNo = 1) {
                        const recView = document.getElementById('asRecommendView');
                        if (!recView || recView.style.display === 'none') {
                            // Tab Đề xuất không mở -> tuyệt đối không nạp và không phát video Reels!
                            return;
                        }
                        const videoEl = document.getElementById('asRecVideoElement');
                        const posterEl = document.getElementById('asRecVideoPoster');
                        const spinner = document.getElementById('asRecSpinner');
                        if (!videoEl || !drama) return;

                        if (spinner) spinner.classList.add('active');

                        // Đảm bảo hiển thị poster phim ngay khi bắt đầu tải tập mới
                        if (posterEl && drama.cover) {
                            posterEl.src = drama.cover;
                            posterEl.classList.remove('hidden');
                        }

                        try {
                            let detail = recDramaDetailCache.get(String(drama.id));
                            if (!detail) {
                                if (drama.episodes && drama.episodes.length > 0) {
                                    detail = drama;
                                    recDramaDetailCache.set(String(drama.id), detail);
                                } else if (typeof PN_DETAIL_CACHE !== 'undefined' && PN_DETAIL_CACHE.get(String(drama.id))) {
                                    detail = PN_DETAIL_CACHE.get(String(drama.id));
                                    recDramaDetailCache.set(String(drama.id), detail);
                                } else {
                                    const res = await fetch(`/phim-ngan/detail/${encodeURIComponent(drama.id)}`);
                                    const json = await res.json();
                                    if (json && json.success && json.data) {
                                        detail = json.data;
                                        recDramaDetailCache.set(String(drama.id), detail);
                                    }
                                }
                            }

                            if (detail) {
                                if (detail.cover && !drama.cover) {
                                    drama.cover = detail.cover;
                                    if (posterEl) posterEl.src = detail.cover;
                                }
                                if (detail.episodes && (!drama.episodes || drama.episodes.length === 0)) {
                                    drama.episodes = detail.episodes;
                                }
                                if (detail.totalEpisodes && !drama.totalEpisodes) {
                                    drama.totalEpisodes = detail.totalEpisodes;
                                }
                                // Đồng bộ lại metadata chi tiết chính xác nhất sau khi nạp detail
                                if (recDrama && String(recDrama.id) === String(detail.id)) {
                                    const titleEl = document.getElementById('asRecTitle');
                                    const genresEl = document.getElementById('asRecGenres');
                                    const descEl = document.getElementById('asRecDesc');
                                    const epCountEl = document.getElementById('asRecEpCount');
                                    if (titleEl && detail.title) titleEl.textContent = detail.title;
                                    if (genresEl && detail.genre) genresEl.textContent = detail.genre;
                                    if (descEl && detail.intro) descEl.textContent = detail.intro;
                                    if (epCountEl && detail.totalEpisodes) epCountEl.textContent = detail.totalEpisodes + ' tập';
                                }
                            }

                            let streamUrl = '';
                            if (detail && detail.episodes && detail.episodes.length > 0) {
                                const targetEp = detail.episodes[epNo - 1] || detail.episodes[0];
                                if (targetEp && (targetEp.streamUrl || targetEp.url)) {
                                    const raw = (targetEp.streamUrl || targetEp.url).trim();
                                    if (raw.includes('cdn.vietshort.com')) {
                                        streamUrl = `/phim-ngan/stream?sid=${encodeURIComponent(drama.id)}&vid=${encodeURIComponent(targetEp.id || epNo)}&rescue=1`;
                                    } else if (raw.includes('.m3u8') && raw.startsWith('http') && !raw.includes('/phim-ngan/proxy-hls')) {
                                        streamUrl = `/phim-ngan/proxy-hls?url=${encodeURIComponent(raw)}`;
                                    } else {
                                        streamUrl = raw;
                                    }
                                } else if (targetEp && targetEp.id) {
                                    streamUrl = `/phim-ngan/stream?sid=${encodeURIComponent(drama.id)}&vid=${encodeURIComponent(targetEp.id)}`;
                                }
                            }

                            if (!streamUrl) {
                                streamUrl = `/phim-ngan/stream?sid=${encodeURIComponent(drama.id)}&vid=1`;
                            }

                            // Tránh ngắt quãng và lỗi AbortError nếu video đang phát/tải đúng tập này
                            const loadedKey = `${drama.id}_${epNo}_${streamUrl}`;
                            if (videoEl.getAttribute('data-loaded-key') === loadedKey && (videoEl.src || videoEl._hlsInstance)) {
                                if (videoEl.paused) attemptReelsAutoplay(videoEl);
                                return;
                            }
                            videoEl.setAttribute('data-loaded-key', loadedKey);

                            if (videoEl._hlsInstance) {
                                try { videoEl._hlsInstance.destroy(); } catch (e) { }
                                videoEl._hlsInstance = null;
                            }

                            // Ẩn poster và spinner khi video load — nghe nhiều sự kiện + timeout bảo hiểm
                            const onReady = () => {
                                if (spinner) spinner.classList.remove('active');
                                if (posterEl) posterEl.classList.add('hidden');
                            };
                            ['playing', 'loadeddata', 'canplay', 'canplaythrough', 'timeupdate', 'error'].forEach(ev => {
                                videoEl.addEventListener(ev, onReady, { once: true });
                            });
                            clearTimeout(videoEl._spinnerSafety);
                            videoEl._spinnerSafety = setTimeout(onReady, 6000);

                            if (streamUrl && streamUrl.includes('.m3u8') && typeof Hls !== 'undefined' && Hls.isSupported()) {
                                const hls = new Hls({ enableWorker: true, lowLatencyMode: false });
                                hls.loadSource(streamUrl);
                                hls.attachMedia(videoEl);
                                hls.on(Hls.Events.MANIFEST_PARSED, function () {
                                    videoEl.muted = recSoundMuted;
                                    attemptReelsAutoplay(videoEl);
                                });
                                videoEl._hlsInstance = hls;
                            } else {
                                videoEl.src = streamUrl;
                                videoEl.muted = recSoundMuted;
                                videoEl.load();
                                attemptReelsAutoplay(videoEl);
                            }

                            loadRecSubtitles(drama.id, epNo);
                        } catch (err) {
                            console.warn('[Reels] Load video error:', err);
                            if (spinner) spinner.classList.remove('active');
                        }
                    }

                    // Tự động phát xử lý chính sách Autoplay của trình duyệt mượt mà, không bao giờ crash console
                    function attemptReelsAutoplay(videoEl) {
                        if (!videoEl) return;
                        const recView = document.getElementById('asRecommendView');
                        if (!recView || recView.style.display === 'none' || document.body.classList.contains('as-cinema-open') || miniPlayerActive) {
                            try { videoEl.pause(); videoEl.muted = true; } catch (e) { }
                            return;
                        }
                        videoEl.muted = recSoundMuted;

                        const playPromise = videoEl.play();
                        if (playPromise !== undefined && typeof playPromise.catch === 'function') {
                            playPromise.catch((err) => {
                                if (err && err.name === 'AbortError') {
                                    // Thao tác play bị hủy do chuyển video hoặc đổi tập mới => an toàn bỏ qua
                                    return;
                                }
                                // Trình duyệt chặn âm thanh tự phát => muted và phát tiếp
                                videoEl.muted = true;
                                recSoundMuted = true;
                                updateRecSoundIcon();
                                const p2 = videoEl.play();
                                if (p2 && typeof p2.catch === 'function') {
                                    p2.catch((e2) => {
                                        if (e2 && e2.name === 'AbortError') return;
                                        // Hiện nút Play ở giữa nếu cả muted autoplay cũng bị chặn
                                        const centerPlay = document.getElementById('asRecCenterPlay');
                                        const centerPlaySvg = document.getElementById('asRecCenterPlaySvg');
                                        if (centerPlay && centerPlaySvg) {
                                            centerPlaySvg.innerHTML = '<polygon points="7 4 20 12 7 20 7 4"/>';
                                            centerPlay.classList.add('show');
                                        }
                                    });
                                }

                                // Tương tác đầu tiên trên màn hình (chạm / click) sẽ mở tiếng và tiếp tục phát
                                const unlockSound = () => {
                                    document.removeEventListener('click', unlockSound);
                                    document.removeEventListener('touchstart', unlockSound);
                                    document.removeEventListener('keydown', unlockSound);
                                    window._asReelsAutoplayCleanup = null;
                                    const recView = document.getElementById('asRecommendView');
                                    if (!recView || recView.style.display === 'none') return;
                                    if (!videoEl || !videoEl.src || videoEl.paused) return;
                                    videoEl.muted = false;
                                    recSoundMuted = false;
                                    updateRecSoundIcon();
                                    const p3 = videoEl.play();
                                    if (p3 && typeof p3.catch === 'function') p3.catch(() => { });
                                };
                                window._asReelsAutoplayCleanup = () => {
                                    document.removeEventListener('click', unlockSound);
                                    document.removeEventListener('touchstart', unlockSound);
                                    document.removeEventListener('keydown', unlockSound);
                                };
                                document.addEventListener('click', unlockSound, { once: true });
                                document.addEventListener('touchstart', unlockSound, { once: true });
                            });
                        }
                        updateRecSoundIcon();
                    }

                    // Quản lý và đồng bộ phụ đề tiếng Việt chuẩn thời gian thực cho trang Đề xuất
                    let recCues = [];
                    let recSubTarget = null;
                    let recSubPoller = null;

                    async function loadRecSubtitles(dramaId, epNo = 1) {
                        const subVi = document.getElementById('asRecSubVi');
                        const subCn = document.getElementById('asRecSubCn');
                        const subWrap = document.getElementById('asRecSubtitles');
                        if (subCn) {
                            subCn.textContent = '';
                            subCn.style.display = 'none';
                        }
                        if (subVi) {
                            subVi.textContent = '';
                            subVi.style.display = 'none';
                            if (typeof applyRecSavedSubtitleStyle === 'function') {
                                applyRecSavedSubtitleStyle();
                            }
                        }
                        recCues = [];
                        if (recSubPoller) {
                            clearInterval(recSubPoller);
                            recSubPoller = null;
                        }
                        recSubTarget = { dramaId: String(dramaId), epNo: Number(epNo) };

                        // Kiểm tra nếu phim đã lồng tiếng hoặc có sẵn sub cứng: KHÔNG hiện overlay phụ đề đè lên
                        const detail = recDramaDetailCache.get(String(dramaId)) || (recDrama && String(recDrama.id) === String(dramaId) ? recDrama : null);
                        if (detail && (detail.isDubbed || (detail.title && (detail.title.includes('Lồng tiếng') || detail.title.includes('Thuyết minh'))))) {
                            return;
                        }

                        const applyVtt = (vttText, isEmbedded) => {
                            if (isEmbedded) {
                                recCues = [];
                                if (subVi) {
                                    subVi.textContent = '';
                                    subVi.style.display = 'none';
                                }
                                return;
                            }
                            try {
                                if (typeof parseWebVTT === 'function') {
                                    recCues = parseWebVTT(vttText).filter(c => !c.text.includes('✨ Phim đã có sẵn Vietsub'));
                                }
                            } catch (e) {
                                console.warn('[RecSub] parseWebVTT error:', e);
                            }
                        };

                        try {
                            const res = await fetch(`/phim-ngan/api/subtitle?dramaId=${encodeURIComponent(dramaId)}&ep=${epNo}`);
                            const data = await res.json();
                            if (data && data.success) {
                                if (data.isEmbedded || data.isDubbed) {
                                    recCues = [];
                                    if (subVi) {
                                        subVi.textContent = '';
                                        subVi.style.display = 'none';
                                    }
                                    return;
                                }
                                if (data.vtt) {
                                    applyVtt(data.vtt, false);
                                    return;
                                }
                            }
                        } catch (err) {
                            console.warn('[RecSub] Fetch error:', err);
                        }

                        // Polling ngầm nếu server đang tạo phụ đề cho tập này
                        let attempts = 0;
                        recSubPoller = setInterval(async () => {
                            attempts++;
                            const recView = document.getElementById('asRecommendView');
                            if (!recView || recView.style.display === 'none') {
                                clearInterval(recSubPoller);
                                recSubPoller = null;
                                return;
                            }
                            if (!recSubTarget || recSubTarget.dramaId !== String(dramaId) || recSubTarget.epNo !== Number(epNo)) {
                                clearInterval(recSubPoller);
                                recSubPoller = null;
                                return;
                            }
                            try {
                                const pRes = await fetch(`/phim-ngan/api/subtitle?dramaId=${encodeURIComponent(dramaId)}&ep=${epNo}`);
                                const pData = await pRes.json();
                                if (pData && pData.success) {
                                    clearInterval(recSubPoller);
                                    recSubPoller = null;
                                    if (!pData.isEmbedded && !pData.isDubbed && pData.vtt) {
                                        applyVtt(pData.vtt, false);
                                    }
                                    return;
                                }
                            } catch (e) { }

                            if (attempts >= 15) {
                                clearInterval(recSubPoller);
                                recSubPoller = null;
                            }
                        }, 2000);
                    }

                    // Đồng bộ font chữ, màu sắc, viền chữ phụ đề đã lưu từ trang xem (/phim-ngan/xem) sang Đề xuất (/phim-ngan/de-xuat)
                    // và loại bỏ hoàn toàn ô bọc/nền đen bao quanh phụ đề theo yêu cầu
                    function applyRecSavedSubtitleStyle() {
                        const subVi = document.getElementById('asRecSubVi');
                        if (!subVi) return;

                        let savedCc = null;
                        try {
                            const raw = localStorage.getItem('asPlayerSettings.v1');
                            if (raw) {
                                const data = JSON.parse(raw);
                                if (data && data.cc) savedCc = data.cc;
                            }
                        } catch (e) { }

                        const cfg = savedCc || (typeof ccCfg !== 'undefined' ? ccCfg : {
                            size: 18, color: '#ffffff', outline: 2, outlineColor: '#000000'
                        });

                        const fontSize = (cfg && typeof cfg.size === 'number' && cfg.size > 0) ? cfg.size : 18;
                        const color = (cfg && cfg.color) ? cfg.color : '#ffffff';
                        const outlineW = (cfg && typeof cfg.outline === 'number') ? cfg.outline : 2;
                        const outlineColor = (cfg && cfg.outlineColor) ? cfg.outlineColor : '#000000';

                        // Áp dụng font chữ chuẩn rạp chiếu phim (không có bất kỳ ô bọc nền nào)
                        subVi.style.setProperty('font-family', '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif', 'important');
                        subVi.style.setProperty('font-size', `clamp(${Math.max(14, fontSize - 2)}px, 2.4vh, ${Math.max(18, fontSize + 2)}px)`, 'important');
                        subVi.style.setProperty('font-weight', '700', 'important');
                        subVi.style.setProperty('color', color, 'important');
                        subVi.style.setProperty('background', 'transparent', 'important');
                        subVi.style.setProperty('border', 'none', 'important');
                        subVi.style.setProperty('border-radius', '0', 'important');
                        subVi.style.setProperty('box-shadow', 'none', 'important');
                        subVi.style.setProperty('backdrop-filter', 'none', 'important');
                        subVi.style.setProperty('-webkit-backdrop-filter', 'none', 'important');
                        subVi.style.setProperty('padding', '0', 'important');
                        subVi.style.setProperty('line-height', '1.38', 'important');

                        if (outlineW <= 0) {
                            subVi.style.setProperty('-webkit-text-stroke', '0px transparent', 'important');
                            subVi.style.setProperty('text-shadow', '0 1px 2px rgba(0,0,0,0.95), 0 2px 5px rgba(0,0,0,0.9), 0 0 8px rgba(0,0,0,0.7)', 'important');
                        } else {
                            subVi.style.setProperty('-webkit-text-stroke', `${outlineW}px ${outlineColor}`, 'important');
                            subVi.style.setProperty('paint-order', 'stroke fill', 'important');
                            if (outlineW === 1) {
                                subVi.style.setProperty('text-shadow', `0 1px 2px ${outlineColor}, 0 -1px 2px ${outlineColor}, 1px 0 2px ${outlineColor}, -1px 0 2px ${outlineColor}`, 'important');
                            } else if (outlineW === 2) {
                                subVi.style.setProperty('text-shadow', `0 1px 3px ${outlineColor}, 0 -1px 3px ${outlineColor}, 1px 0 3px ${outlineColor}, -1px 0 3px ${outlineColor}, 0 2px 6px rgba(0,0,0,0.95)`, 'important');
                            } else {
                                subVi.style.setProperty('text-shadow', `0 2px 4px ${outlineColor}, 0 -2px 4px ${outlineColor}, 2px 0 4px ${outlineColor}, -2px 0 4px ${outlineColor}, 0 3px 10px rgba(0,0,0,0.95)`, 'important');
                            }
                        }
                    }

                    window.addEventListener('storage', function (e) {
                        if (e.key === 'asPlayerSettings.v1') {
                            applyRecSavedSubtitleStyle();
                        }
                    });

                    function syncRecSubtitleCue(currentTime) {
                        const subWrap = document.getElementById('asRecSubtitles');
                        const subVi = document.getElementById('asRecSubVi');
                        if (!subVi || !subWrap) return;
                        if (subWrap.style.display === 'none') return;

                        if (!recCues || recCues.length === 0) {
                            subVi.textContent = '';
                            subVi.style.display = 'none';
                            return;
                        }
                        const matched = recCues.find(c => currentTime >= c.start && currentTime <= c.end);
                        if (matched && matched.text) {
                            const clean = matched.text.replace(/<[^>]*>/g, '').trim();
                            if (subVi.textContent !== clean) {
                                subVi.textContent = clean;
                                applyRecSavedSubtitleStyle();
                            }
                            subVi.style.display = clean ? 'inline-block' : 'none';
                        } else {
                            subVi.textContent = '';
                            subVi.style.display = 'none';
                        }
                    }

                    // Bật / tắt âm thanh Reels
                    function toggleRecSound() {
                        const videoEl = document.getElementById('asRecVideoElement');
                        if (!videoEl) return;
                        recSoundMuted = !recSoundMuted;
                        videoEl.muted = recSoundMuted;
                        updateRecSoundIcon();
                        showToolToast(recSoundMuted ? 'Đã tắt tiếng' : 'Đã bật tiếng');
                    }

                    /* ===== Menu Cài đặt riêng cho trang Đề xuất (/phim-ngan/de-xuat) ===== */
                    function openRecSettings(e) {
                        if (e) { e.preventDefault(); e.stopPropagation(); }
                        const pop = document.getElementById('asRecSettingsPop');
                        if (!pop) return;
                        // Đang mở thì bấm lại là đóng
                        if (pop.classList.contains('open')) {
                            closeRecSettings();
                            return;
                        }
                        closeToolPop();
                        // Đồng bộ trạng thái hiện tại lên menu trước khi mở
                        syncRecSettingsSwitches();
                        pop.classList.add('open');
                    }

                    function closeRecSettings() {
                        const pop = document.getElementById('asRecSettingsPop');
                        if (pop) pop.classList.remove('open');
                    }

                    function syncRecSettingsSwitches() {
                        const videoEl = document.getElementById('asRecVideoElement');
                        const soundSw = document.getElementById('asRecSetSoundSwitch');
                        const ccSw = document.getElementById('asRecSetCcSwitch');
                        const dubSw = document.getElementById('asRecSetDubSwitch');
                        const autoNextSw = document.getElementById('asRecAutoNextSwitch');
                        const favLabel = document.getElementById('asRecMenuFavLabel');
                        const favBtn = document.querySelector('.as-rec-actions .as-rec-action[data-rec-action="fav"]');
                        if (soundSw) soundSw.classList.toggle('on', !!(videoEl && !videoEl.muted));
                        const subWrap = document.getElementById('asRecSubtitles');
                        const ccOn = subWrap ? subWrap.style.display !== 'none' : true;
                        if (ccSw) ccSw.classList.toggle('on', ccOn);
                        if (autoNextSw) autoNextSw.classList.toggle('on', recAutoNextEnabled);
                        if (favLabel && favBtn) {
                            const isFav = favBtn.classList.contains('on') || favBtn.classList.contains('active');
                            favLabel.textContent = isFav ? 'Bỏ thích phim này' : 'Thích phim này';
                        }
                    }

                    function toggleRecSoundFromSettings(btn) {
                        toggleRecSound();
                        setTimeout(syncRecSettingsSwitches, 0);
                    }

                    function toggleRecSubtitleFromSettings(btn) {
                        const subWrap = document.getElementById('asRecSubtitles');
                        if (!subWrap) return;
                        const isHidden = subWrap.style.display === 'none';
                        subWrap.style.display = isHidden ? '' : 'none';
                        if (btn) btn.classList.toggle('on', isHidden);
                        showToolToast(isHidden ? 'Đã bật phụ đề' : 'Đã tắt phụ đề');
                    }

                    function toggleRecDubFromSettings(btn) {
                        if (btn) btn.classList.toggle('on');
                        const isOn = btn && btn.classList.contains('on');
                        showToolToast(isOn ? 'Đã bật thuyết minh AI' : 'Đã tắt thuyết minh AI');
                    }

                    let recAutoNextEnabled = true;
                    function toggleRecAutoNext(btn) {
                        recAutoNextEnabled = !recAutoNextEnabled;
                        if (btn) btn.classList.toggle('on', recAutoNextEnabled);
                        showToolToast(recAutoNextEnabled ? 'Tự chuyển tập: Bật' : 'Tự chuyển tập: Tắt');
                    }

                    function pickRecSpeed(btn) {
                        const videoEl = document.getElementById('asRecVideoElement');
                        if (!videoEl || !btn) return;
                        const spd = parseFloat(btn.dataset.speed || '1');
                        videoEl.playbackRate = spd;
                        document.querySelectorAll('#asRecSpeedSeg .as-tool-seg-btn').forEach(b => b.classList.remove('on'));
                        btn.classList.add('on');
                        showToolToast('Tốc độ phát ' + btn.textContent.trim());
                    }

                    /* Thích phim ngay trong menu cài đặt, đồng bộ với nút Thích bên ngoài */
                    function recToggleFavFromSettings() {
                        const btn = document.querySelector('.as-rec-actions .as-rec-action[data-rec-action="fav"]');
                        if (btn && typeof toggleRecFav === 'function') toggleRecFav(btn);
                        setTimeout(syncRecSettingsSwitches, 0);
                    }

                    function recToggleSaveFromSettings() {
                        const btn = document.querySelector('.as-rec-actions .as-rec-action[data-rec-action="save"]');
                        if (btn && typeof toggleRecSave === 'function') toggleRecSave(btn);
                    }

                    function retranslateRecEpisode() {
                        showToolToast('Đang làm mới phụ đề tiếng Việt...');
                        if (recDrama) {
                            loadRecSubtitles(recDrama.id, recEpisode || 1);
                        }
                        setTimeout(() => {
                            showToolToast('Phụ đề đã được làm mới bản dịch chuẩn nhất!');
                        }, 800);
                    }

                    /* Dự phòng: gắn trực tiếp listener cho cột nút tương tác của trang Đề xuất.
                       Mỗi nút KHÔNG dùng onclick inline nữa để tránh chạy 2 lần
                       (trước đây bị bấm 1 cái mà hàm chạy 2 lần: Thích bật rồi tắt ngay,
                       Cài đặt mở rồi đóng ngay → tưởng như không bấm được). */
                    (function bindRecActions() {
                        const ACTIONS = {
                            fav: (ev, btn) => toggleRecFav(btn),
                            save: (ev, btn) => toggleRecSave(btn),
                            comment: () => openRecCommentDrawer(),
                            episodes: () => openRecEpisodeDrawer(),
                            share: (ev) => openRecShare(ev),
                            fs: () => toggleRecFullscreen(),
                            settings: (ev) => openRecSettings(ev)
                        };

                        const wire = () => {
                            document.querySelectorAll('.as-rec-actions .as-rec-action[data-rec-action]').forEach(btn => {
                                if (btn.dataset.recWired) return;
                                btn.dataset.recWired = '1';
                                const act = ACTIONS[btn.dataset.recAction];
                                if (!act) return;
                                btn.addEventListener('click', function (ev) {
                                    ev.preventDefault();
                                    ev.stopPropagation();
                                    try { act(ev, btn); } catch (err) { console.error(err); }
                                });
                            });
                        };

                        if (document.readyState === 'loading') {
                            document.addEventListener('DOMContentLoaded', () => {
                                wire();
                                if (typeof applyRecSavedSubtitleStyle === 'function') applyRecSavedSubtitleStyle();
                            });
                        } else {
                            wire();
                            if (typeof applyRecSavedSubtitleStyle === 'function') applyRecSavedSubtitleStyle();
                        }
                    })();

                    /* Mở / Đóng ngăn kéo chọn tập (Bottom Sheet) trên Mobile cho trang Đề xuất */
                    function openRecEpisodeDrawer() {
                        const drawer = document.getElementById('asRecSheetDrawer');
                        const backdrop = document.getElementById('asRecSheetBackdrop');
                        const body = document.getElementById('asRecSheetBody');
                        const heading = drawer ? drawer.querySelector('.as-rec-sheet-heading') : null;
                        if (!drawer || !backdrop || !recDrama) return;

                        const total = recDrama.totalEpisodes || (recDrama.episodes ? recDrama.episodes.length : 0) || 68;
                        if (heading) heading.innerHTML = `Danh sách tập (<span id="asRecSheetCount">${total} tập</span>)`;

                        if (body) {
                            body.style.display = 'grid';
                            body.style.gridTemplateColumns = 'repeat(6, 1fr)';
                            body.style.flexDirection = '';
                            body.style.gap = '10px';
                            body.style.maxHeight = 'calc(100vh - 262px)';
                            body.style.overflow = 'hidden';
                            let html = '';
                            for (let i = 1; i <= total; i++) {
                                const activeClass = i === recEpisode ? ' active' : '';
                                html += `<button type="button" class="as-rec-sheet-ep-btn${activeClass}" onclick="pickRecEpisode(${i}); closeRecEpisodeDrawer();">${i}</button>`;
                            }
                            body.innerHTML = html;
                        }

                        backdrop.classList.add('active');
                        drawer.classList.add('active');
                        document.body.style.overflow = 'hidden';
                    }

                    /* Dữ liệu bình luận mẫu cho sheet bình luận trang Đề xuất.
                       Đủ nhiều bình luận để danh sách dài hơn khung nhìn → lướt được. */
                    const REC_COMMENTS = [
                        {
                            name: 'Mai Anh',
                            avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=80&auto=format&fit=crop',
                            time: '10 phút trước',
                            text: 'Phim hay xuất sắc luôn á, nam nữ chính đóng đạt dã man!'
                        },
                        {
                            name: 'Quốc Huy',
                            avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=80&auto=format&fit=crop',
                            time: '1 giờ trước',
                            text: 'Mới xem hết 40 tập, cốt truyện lôi cuốn không dứt ra được luôn.'
                        },
                        {
                            name: 'Thùy Dung',
                            avatar: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=80&auto=format&fit=crop',
                            time: 'Hôm qua',
                            text: 'Tập sau chừng nào ra vậy admin? Hóng đoạn vả mặt quá!'
                        },
                        {
                            name: 'Hoàng Nam',
                            avatar: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=80&auto=format&fit=crop',
                            time: 'Hôm qua',
                            text: 'Nhạc nền hay, cảnh quay đẹp, nhất là đoạn ở trang viên Ravenhurst.'
                        },
                        {
                            name: 'Bích Ngọc',
                            avatar: 'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=80&auto=format&fit=crop',
                            time: '2 ngày trước',
                            text: 'Nữ chính diễn xuất tốt quá, đoạn khóc mà mình cũng muốn khóc theo.'
                        },
                        {
                            name: 'Minh Tuấn',
                            avatar: 'https://images.unsplash.com/photo-1531427186611-ecfd6d936c79?w=80&auto=format&fit=crop',
                            time: '2 ngày trước',
                            text: 'Xem đi xem lại 3 lần rồi mà vẫn không chán, kịch bản quá đỉnh.'
                        },
                        {
                            name: 'Thanh Hà',
                            avatar: 'https://images.unsplash.com/photo-1524504388940-b1c1722653e1?w=80&auto=format&fit=crop',
                            time: '3 ngày trước',
                            text: 'Tóm tắt không dài dòng mà đủ hiểu, kiểu này cuốn thật sự.'
                        },
                        {
                            name: 'Đức Anh',
                            avatar: 'https://images.unsplash.com/photo-1492562080023-ab3db95bfbce?w=80&auto=format&fit=crop',
                            time: '3 ngày trước',
                            text: 'Phụ đề Việt chuẩn, đọc không bị lệch thời gian, cảm ơn team dịch nhé.'
                        },
                        {
                            name: 'Hương Giang',
                            avatar: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=80&auto=format&fit=crop',
                            time: '4 ngày trước',
                            text: 'Cặp đôi này chemistry quá, mong có phần 2 với cốt truyện mới.'
                        },
                        {
                            name: 'Văn Long',
                            avatar: 'https://images.unsplash.com/photo-1521119989659-a83eee488004?w=80&auto=format&fit=crop',
                            time: '5 ngày trước',
                            text: 'Mở đầu hơi chậm nhưng từ tập 10 trở đi gấp hẳn, đáng xem.'
                        },
                        {
                            name: 'Kim Chi',
                            avatar: 'https://images.unsplash.com/photo-1531123897727-8f129e1688ce?w=80&auto=format&fit=crop',
                            time: '6 ngày trước',
                            text: 'Trang viên Ravenhurst đúng kiểu mình thích, bí ẩn mà lãng mạn.'
                        },
                        {
                            name: 'Tiến Đạt',
                            avatar: 'https://images.unsplash.com/photo-1547425260-76bcadfb4f2c?w=80&auto=format&fit=crop',
                            time: '1 tuần trước',
                            text: 'Khuyên mọi người nên xem từ tập 1, bỏ một tập là mất dấu cốt truyện.'
                        }
                    ];

                    /* Mở / Đóng ngăn kéo bình luận trên Mobile cho trang Đề xuất */
                    function openRecCommentDrawer() {
                        const drawer = document.getElementById('asRecSheetDrawer');
                        const backdrop = document.getElementById('asRecSheetBackdrop');
                        const body = document.getElementById('asRecSheetBody');
                        const heading = drawer ? drawer.querySelector('.as-rec-sheet-heading') : null;
                        if (!drawer || !backdrop) return;

                        if (heading) heading.innerHTML = 'Bình luận (<span id="asRecCommentCount">28</span>)';

                        if (body) {
                            /* Chỉ DANH SÁCH bình luận là vùng cuộn.
                               Sheet body không được cuộn (overflow hidden) nếu không nó sẽ
                               tranh vai với list, làm ô nhập bị đẩy bay và lướt không mượt. */
                            body.style.display = 'flex';
                            body.style.gridTemplateColumns = '';
                            body.style.flexDirection = 'column';
                            body.style.gap = '14px';
                            body.style.maxHeight = 'calc(100vh - 262px)';
                            body.style.setProperty('overflow', 'hidden', 'important');
                            body.innerHTML = `
                    <div class="as-rec-comments-list">
                        ${REC_COMMENTS.map(c => `
                        <div class="as-rec-comment-item">
                            <img src="${c.avatar}" alt="${c.name}" class="as-rec-comment-avatar" loading="lazy">
                            <div class="as-rec-comment-main">
                                <div class="as-rec-comment-top">
                                    <span class="as-rec-comment-name">${c.name}</span>
                                    <span class="as-rec-comment-time">${c.time}</span>
                                </div>
                                <p class="as-rec-comment-text">${c.text}</p>
                            </div>
                        </div>`).join('')}
                    </div>
                    <form class="as-rec-comment-form" onsubmit="event.preventDefault(); submitRecComment(this);">
                        <input type="text" placeholder="Viết bình luận của bạn..." class="as-rec-comment-input" autocomplete="off">
                        <button type="submit" class="as-rec-comment-submit">Gửi</button>
                    </form>
                `;
                        }

                        backdrop.classList.add('active');
                        drawer.classList.add('active');
                        document.body.style.overflow = 'hidden';
                    }

                    function submitRecComment(form) {
                        const input = form.querySelector('input');
                        if (!input || !input.value.trim()) return;
                        showToolToast('Đã gửi bình luận của bạn!');
                        input.value = '';
                    }

                    function closeRecEpisodeDrawer() {
                        const drawer = document.getElementById('asRecSheetDrawer');
                        const backdrop = document.getElementById('asRecSheetBackdrop');
                        if (drawer) drawer.classList.remove('active');
                        if (backdrop) backdrop.classList.remove('active');

                        /* Khôi phục cuộn trang theo ĐÚNG trạng thái hiện tại.
                           Trước đây chỉ reset khi page-recommend-mode nên khi đang ở trang
                           Chi tiết (hoặc sau khi rời Đề xuất) body giữ overflow:hidden
                           => người dùng không lướt được gì. */
                        const modal = document.getElementById('asTheaterModal');
                        const isRecommendMode = document.body.classList.contains('page-recommend-mode') &&
                            document.getElementById('asRecommendView') &&
                            document.getElementById('asRecommendView').style.display !== 'none';
                        const isTheater = modal && modal.classList.contains('active');
                        document.body.style.overflow = (isRecommendMode || isTheater) ? 'hidden' : '';
                    }

                    function closeRecCommentDrawer() {
                        closeRecEpisodeDrawer();
                    }

                    function toggleRecSave(btn) {
                        const target = recDrama || (HERO_ITEMS && HERO_ITEMS[activeHeroIdx]);
                        if (!target) return;
                        toggleDramaPlaylist(target, btn);
                    }

                    function openRecShare(ev) {
                        const title = (recDrama && recDrama.title) ? recDrama.title : 'Phim Ngắn APhim';
                        const url = window.location.href;
                        if (navigator.share) {
                            navigator.share({ title: title, url: url }).catch(() => { });
                        } else {
                            if (navigator.clipboard) {
                                navigator.clipboard.writeText(url).then(() => showToolToast('Đã sao chép liên kết chia sẻ!')).catch(() => showToolToast('Đã sao chép liên kết chia sẻ!'));
                            } else {
                                showToolToast('Đã sao chép liên kết chia sẻ!');
                            }
                        }
                    }

                    /* Bấm ra ngoài là đóng menu Cài đặt của trang Đề xuất */
                    document.addEventListener('click', function (ev) {
                        const pop = document.getElementById('asRecSettingsPop');
                        if (!pop || !pop.classList.contains('open')) return;
                        if (pop.contains(ev.target)) return;
                        if (ev.target.closest && ev.target.closest('.as-rec-action')) return;
                        closeRecSettings();
                    });

                    /* Nhấn Esc cũng đóng popover/drawer và thoát toàn màn hình */
                    document.addEventListener('keydown', function (ev) {
                        if (ev.key === 'Escape') {
                            closeRecSettings();
                            closeRecEpisodeDrawer();
                            const recView = document.getElementById('asRecommendView');
                            if (recView && recView.classList.contains('rec-mobile-fs')) {
                                toggleRecFullscreen();
                            }
                            const modal = document.getElementById('asTheaterModal');
                            if (modal && modal.classList.contains('mobile-fs')) {
                                toggleMobileCinemaFullscreen();
                            }
                        }
                    });

                    function updateRecSoundIcon() {
                        const mutedIco = document.getElementById('asRecSoundMutedIco');
                        const activeIco = document.getElementById('asRecSoundActiveIco');
                        if (!mutedIco || !activeIco) return;
                        if (recSoundMuted) {
                            mutedIco.style.display = 'block';
                            activeIco.style.display = 'none';
                        } else {
                            mutedIco.style.display = 'none';
                            activeIco.style.display = 'block';
                        }
                    }

                    // Bấm video để Play / Pause
                    function toggleRecPlayPause(ev) {
                        if (ev && ev.target) {
                            if (ev.target.closest('button') || ev.target.closest('a') ||
                                ev.target.closest('.as-rec-actions') || ev.target.closest('.as-rec-info') ||
                                ev.target.closest('.as-rec-progress') || ev.target.closest('.as-rec-topbar-right-wrap') ||
                                ev.target.closest('.as-tool-pop') || ev.target.closest('#asRecSheetDrawer')) {
                                return;
                            }
                        }
                        const videoEl = document.getElementById('asRecVideoElement');
                        const centerPlay = document.getElementById('asRecCenterPlay');
                        const centerPlaySvg = document.getElementById('asRecCenterPlaySvg');
                        if (!videoEl) return;

                        if (videoEl.paused) {
                            const p = videoEl.play();
                            if (p && typeof p.catch === 'function') p.catch(() => { });
                            if (centerPlay && centerPlaySvg) {
                                centerPlaySvg.innerHTML = '<polygon points="7 4 20 12 7 20 7 4"/>';
                                centerPlay.classList.add('show');
                                setTimeout(() => centerPlay.classList.remove('show'), 350);
                            }
                        } else {
                            videoEl.pause();
                            if (centerPlay && centerPlaySvg) {
                                centerPlaySvg.innerHTML = '<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>';
                                centerPlay.classList.add('show');
                                setTimeout(() => centerPlay.classList.remove('show'), 350);
                            }
                        }
                    }

                    // Tua video khi bấm thanh tiến trình
                    function seekRecVideo(e) {
                        const videoEl = document.getElementById('asRecVideoElement');
                        const bar = document.getElementById('asRecProgress');
                        if (!videoEl || !bar || !videoEl.duration) return;
                        const rect = bar.getBoundingClientRect();
                        const pos = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                        videoEl.currentTime = pos * videoEl.duration;
                    }

                    // Cập nhật thanh tiến trình theo thời gian video
                    document.addEventListener('DOMContentLoaded', () => {
                        const v = document.getElementById('asRecVideoElement');
                        const fill = document.getElementById('asRecProgressFill');
                        if (v && fill) {
                            v.addEventListener('timeupdate', () => {
                                if (v.duration) {
                                    fill.style.width = ((v.currentTime / v.duration) * 100) + '%';
                                }
                                syncRecSubtitleCue(v.currentTime);
                            });
                        }
                    });

                    // 📱 Lướt sang phim kế tiếp / phim trước chuẩn Reels (Gesture & Mouse Wheel)
                    function reelsStepDrama(delta) {
                        if (isReelsSliding) return;
                        const pool = getRecommendPool();
                        if (!pool.length) return;

                        isReelsSliding = true;
                        let idx = pool.findIndex(d => String(d.id) === String(recDrama?.id));
                        if (idx === -1) idx = 0;
                        idx = (idx + delta + pool.length) % pool.length;

                        closeRecSettings();
                        recDrama = pool[idx];
                        recEpisode = 1;
                        renderRecommend(delta);

                        setTimeout(() => {
                            isReelsSliding = false;
                        }, 420);
                    }

                    function switchRecDrama(dramaId) {
                        const pool = getRecommendPool();
                        const found = pool.find(d => String(d.id) === String(dramaId));
                        if (found) {
                            closeRecSettings();
                            recDrama = found;
                            recEpisode = 1;
                            renderRecommend(1);
                        }
                    }

                    function pickRecEpisode(n) {
                        const total = recDrama ? (recDrama.totalEpisodes || (recDrama.episodes ? recDrama.episodes.length : 0) || 100) : 100;
                        recEpisode = Math.max(1, Math.min(n, total));
                        const noteEl = document.getElementById('asRecNote');
                        if (noteEl) noteEl.innerHTML = `<span class="as-rec-dot">●</span> Tập ${recEpisode} · xem trước`;
                        document.querySelectorAll('.as-rec-ep-num').forEach(b => {
                            b.classList.toggle('active', b.textContent === String(recEpisode));
                        });
                        const playLabel = document.getElementById('asRecPlayLabel');
                        if (playLabel) playLabel.textContent = recEpisode === 1 ? 'Xem từ tập 1' : ('Xem tiếp tập ' + recEpisode);
                        loadAndPlayReelsVideo(recDrama, recEpisode);
                    }

                    function recStepEpisode(delta) {
                        pickRecEpisode(recEpisode + delta);
                    }

                    async function openRecPlay() {
                        if (!recDrama) return;
                        closeRecSettings();
                        forceExitFullscreen();
                        const ep = Math.min(recEpisode || 1, recDrama.totalEpisodes || 99);
                        const recVideo = document.getElementById('asRecVideoElement');
                        if (recVideo) recVideo.pause();

                        // Mở trực tiếp Rạp chiếu phim (Cinema Player /phim-ngan/xem/...)
                        const cached = PN_DETAIL_CACHE.get(recDrama.id);
                        if (cached) {
                            currentActiveDrama = cached;
                            currentDetailDrama = cached;
                            startPlayingFromDetail(ep);
                            return;
                        }

                        try {
                            const res = await fetch(`/phim-ngan/detail/${encodeURIComponent(recDrama.id)}`);
                            const json = await res.json();
                            if (json.success && json.data) {
                                PN_DETAIL_CACHE.set(recDrama.id, json.data);
                                currentActiveDrama = json.data;
                                currentDetailDrama = json.data;
                                startPlayingFromDetail(ep);
                                return;
                            }
                        } catch (err) {
                            console.error(err);
                        }

                        // Fallback điều hướng sang route /phim-ngan/xem/:id?ep=...
                        window.location.href = `/phim-ngan/xem/${recDrama.id}?ep=${ep}`;
                    }

                    function openRecDetailModal() {
                        if (!recDrama) return;
                        closeRecSettings();
                        forceExitFullscreen();
                        openDramaDetail(recDrama.id);
                    }

                    function toggleRecFullscreen(ev) {
                        if (ev) {
                            if (typeof ev.preventDefault === 'function') ev.preventDefault();
                            if (typeof ev.stopPropagation === 'function') ev.stopPropagation();
                        }
                        const recView = document.getElementById('asRecommendView');
                        if (!recView) return;

                        const fsEl = document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement;
                        const isCustomFs = recView.classList.contains('rec-mobile-fs');

                        if (fsEl || isCustomFs) {
                            // Thoát toàn màn hình
                            recView.classList.remove('rec-mobile-fs');
                            const exit = document.exitFullscreen || document.webkitExitFullscreen || document.mozCancelFullScreen || document.msExitFullscreen;
                            if (fsEl && exit) {
                                try {
                                    const p = exit.call(document);
                                    if (p && typeof p.catch === 'function') p.catch(() => { });
                                } catch (e) { }
                            }
                            return;
                        }

                        // Đóng mọi sheet/popover đang mở (kiểm tra an toàn trước khi gọi)
                        if (typeof closeRecSettings === 'function') closeRecSettings();
                        if (typeof closeRecCommentDrawer === 'function') closeRecCommentDrawer();
                        if (typeof closeRecEpisodeDrawer === 'function') closeRecEpisodeDrawer();

                        // Luôn thêm class rec-mobile-fs để mở full màn hình ngay lập tức (hoạt động 100% trên cả Desktop và Mobile)
                        recView.classList.add('rec-mobile-fs');

                        // Thử gọi native requestFullscreen nếu thiết bị hỗ trợ
                        const req = recView.requestFullscreen || recView.webkitRequestFullscreen || recView.mozRequestFullScreen || recView.msRequestFullscreen;
                        if (req) {
                            try {
                                const p = req.call(recView);
                                if (p && typeof p.catch === 'function') {
                                    p.catch(() => { });
                                }
                            } catch (e) { }
                        }
                    }

                    function toggleRecFav(btn) {
                        const target = recDrama || (HERO_ITEMS && HERO_ITEMS[activeHeroIdx]);
                        if (!target) return;
                        toggleDramaFavorite(target, btn);
                    }

                    function toggleRecDesc(btn) {
                        const desc = document.getElementById('asRecDesc');
                        if (!desc) return;
                        const expanded = desc.style.webkitLineClamp === '99' || desc.style.webkitLineClamp === 'unset';
                        desc.style.webkitLineClamp = expanded ? '3' : '99';
                        btn.textContent = expanded ? 'xem thêm' : 'thu gọn';
                    }

                    // Bắt sự kiện lướt chuột (wheel), cảm ứng (swipe), kéo (drag)
                    let reelsListenersAttached = false;
                    function initReelsListeners() {
                        if (reelsListenersAttached) return;
                        reelsListenersAttached = true;

                        const recView = document.getElementById('asRecommendView');
                        const frame = document.getElementById('asRecVideoFrame');
                        if (!recView || !frame) return;

                        if (typeof applyRecSavedSubtitleStyle === 'function') {
                            applyRecSavedSubtitleStyle();
                        }

                        // 1. Cuộn chuột (Wheel) trên trang đề xuất — Chỉ bắt sự kiện khi ĐANG Ở VIEW ĐỀ XUẤT
                        window.addEventListener('wheel', (e) => {
                            const recViewEl = document.getElementById('asRecommendView');
                            if (!recViewEl) return;
                            const isRecVisible = document.body.classList.contains('page-recommend-mode') || 
                                (recViewEl.style.display !== 'none' && recViewEl.style.display !== '' && recViewEl.offsetParent !== null);
                            if (!isRecVisible) return;
                            if (e.target.closest('#asRecEpNums') || e.target.closest('#asRecNextList') || e.target.closest('#asRecSheetDrawer')) return;
                            e.preventDefault();
                            const now = Date.now();
                            if (now - lastWheelTime < 400 || isReelsSliding) return;
                            if (Math.abs(e.deltaY) > 20) {
                                lastWheelTime = now;
                                reelsStepDrama(e.deltaY > 0 ? 1 : -1);
                            }
                        }, { passive: false });

                        // 2. Vuốt cảm ứng (Touch swipe) mượt mà trên Mobile
                        let touchY = 0;
                        let touchX = 0;
                        let touchStartTime = 0;

                        const isInteractiveTouch = (el) => {
                            return !!(el && el.closest && (
                                el.closest('.as-rec-actions') ||
                                el.closest('.as-rec-btns') ||
                                el.closest('.as-tool-pop') ||
                                el.closest('#asRecSheetDrawer') ||
                                el.closest('#asDramaDetailModal') ||
                                el.closest('.as-rec-sound-btn') ||
                                el.closest('.as-rec-topbar-right-wrap') ||
                                el.closest('.as-rec-topbar-right') ||
                                el.closest('.as-rec-progress') ||
                                el.closest('.as-rec-fs-exit') ||
                                el.closest('button') ||
                                el.closest('a')
                            ));
                        };

                        recView.addEventListener('touchmove', (e) => {
                            const recViewEl = document.getElementById('asRecommendView');
                            if (!recViewEl || recViewEl.style.display === 'none') return;
                            if (isInteractiveTouch(e.target)) return;
                            if (e.cancelable) e.preventDefault();
                        }, { passive: false });

                        recView.addEventListener('touchstart', (e) => {
                            if (isInteractiveTouch(e.target)) {
                                touchStartTime = 0;
                                return;
                            }
                            if (e.touches && e.touches.length === 1) {
                                touchY = e.touches[0].clientY;
                                touchX = e.touches[0].clientX;
                                touchStartTime = Date.now();
                            }
                        }, { passive: true });

                        recView.addEventListener('touchend', (e) => {
                            if (isInteractiveTouch(e.target) || touchStartTime === 0) {
                                touchStartTime = 0;
                                return;
                            }
                            if (isReelsSliding || !e.changedTouches || !e.changedTouches[0]) return;
                            const dY = touchY - e.changedTouches[0].clientY;
                            const dX = touchX - e.changedTouches[0].clientX;
                            const dt = Date.now() - touchStartTime;
                            touchStartTime = 0;
                            if ((Math.abs(dY) > 35 || (Math.abs(dY) > 20 && dt < 400)) && Math.abs(dY) > Math.abs(dX) * 1.1) {
                                reelsStepDrama(dY > 0 ? 1 : -1);
                            }
                        }, { passive: true });

                        // 3. Kéo chuột (Mouse drag lên / xuống trên desktop)
                        let dragStartY = null;
                        frame.addEventListener('mousedown', (e) => {
                            if (e.button !== 0 || isInteractiveTouch(e.target)) return;
                            dragStartY = e.clientY;
                        });
                        frame.addEventListener('mouseup', (e) => {
                            if (dragStartY === null || isReelsSliding || isInteractiveTouch(e.target)) {
                                dragStartY = null;
                                return;
                            }
                            const dY = dragStartY - e.clientY;
                            dragStartY = null;
                            if (Math.abs(dY) > 50) {
                                reelsStepDrama(dY > 0 ? 1 : -1);
                            }
                        });
                    }

                    // Hotkeys đổi phim / dừng video
                    document.addEventListener('keydown', (e) => {
                        const recView = document.getElementById('asRecommendView');
                        if (!recView || recView.style.display === 'none') return;
                        if (['input', 'textarea'].includes((document.activeElement?.tagName || '').toLowerCase())) return;

                        if (e.key === 'ArrowDown' || e.key === 'PageDown') {
                            e.preventDefault();
                            reelsStepDrama(1);
                        } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
                            e.preventDefault();
                            reelsStepDrama(-1);
                        } else if (e.code === 'Space') {
                            e.preventDefault();
                            toggleRecPlayPause();
                        } else if (e.key === 'm' || e.key === 'M') {
                            e.preventDefault();
                            toggleRecSound();
                        } else if (e.key === 'f' || e.key === 'F') {
                            e.preventDefault();
                            toggleRecFullscreen();
                        }
                    });

                    let activeHeroIdx = 0;
                    let heroAutoTimer = null;

                    let currentActiveDrama = null;
                    let currentActiveEpIdx = 0;

                    // On DOM Load
                    document.addEventListener('DOMContentLoaded', () => {
                        // Triệt tiêu toàn bộ banner quảng cáo trên trang phim ngắn
                        document.querySelectorAll('.aphim-catfish-wrapper, #aphimCatfishBanner, [class*="catfish"]').forEach(el => el.remove());

                        initHeroSlider();
                        loadContinueWatchingState();
            
if (__PN_BOOT__.hasInitialDrama && __PN_BOOT__.initialDrama) {
    const initDrama = __PN_BOOT__.initialDrama;
    const initEp = __PN_BOOT__.initialEpisode || 1;
    const initViewMode = __PN_BOOT__.viewMode || 'player';
                            currentDetailDrama = initDrama;
                            currentActiveDrama = initDrama;
                            const mainHub = document.getElementById('asMainHub');
                            const detailView = document.getElementById('asDramaDetailView');
                            if (mainHub) mainHub.style.display = 'none';

                            // Chỉ tự động mở rạp chiếu khi viewMode là 'player' (đường dẫn /phim-ngan/xem/:id)
                            // Khi URL là trang thông tin/chi tiết (/phim-ngan/thong-tin/:id) hoặc người dùng đã thoát khỏi rạp chiếu,
                            // tải lại trang (F5) PHẢI ĐỨNG NGUYÊN trên trang chi tiết, KHÔNG ĐƯỢC ép mở rạp chiếu về /phim-ngan/xem
                            if (initViewMode === 'player') {
                                if (detailView) detailView.style.setProperty('display', 'none', 'important');
                                if (typeof dismissMiniPlayerForNewWatch === 'function') dismissMiniPlayerForNewWatch();
                                startPlayingFromDetail(initEp);
                                if (typeof syncDetailActionButtons === 'function') syncDetailActionButtons(initDrama);
                            } else {
                                renderDramaDetailView(initDrama, initEp);
                                // ĐẢM BẢO DỪNG MỌI VIDEO & ÂM THANH NỀN TRÊN TRANG CHI TIẾT
                                if (typeof stopCinemaPlayback === 'function') stopCinemaPlayback({ keepMini: false });
                                document.querySelectorAll('video').forEach(v => {
                                    try {
                                        v.pause();
                                        v.muted = true;
                                        if (v._hlsInstance) {
                                            try { v._hlsInstance.stopLoad(); v._hlsInstance.detachMedia(); v._hlsInstance.destroy(); } catch (e) { }
                                            v._hlsInstance = null;
                                        }
                                        v.removeAttribute('src');
                                        v.src = '';
                                        v.load();
                                    } catch (e) { }
                                });
                                const modal = document.getElementById('asTheaterModal');
                                if (modal) {
                                    modal.classList.remove('active', 'mobile-fs', 'cinema-fs');
                                    modal.style.setProperty('display', 'none', 'important');
                                    modal.style.setProperty('visibility', 'hidden', 'important');
                                    modal.style.setProperty('pointer-events', 'none', 'important');
                                    modal.style.setProperty('z-index', '-1', 'important');
                                }
                                document.body.classList.remove('as-cinema-open', 'theater-mode-active', 'page-player-mode', 'as-theater-fullscreen-active', 'page-recommend-mode');
                                document.body.classList.add('page-detail-mode');
                                if (detailView) {
                                    detailView.style.removeProperty('display');
                                    detailView.style.setProperty('display', 'block', 'important');
                                }
                                updateDetailBackButton();
                                updateReadyEpisodesBadge(initDrama.id);
                            }
}
                        // Fallback an toàn: Chỉ fetch và hiển thị nếu URL là /thong-tin/:id hoặc /xem/:id mà initialDrama chưa có từ SSR
                        const curInitPath = window.location.pathname || '';
                        if (curInitPath.includes('/thong-tin/')) {
                            const matchId = curInitPath.match(/\/thong-tin\/([^\/?#]+)/);
                            if (matchId && matchId[1]) {
                                const did = matchId[1];
                                if (!currentDetailDrama || String(currentDetailDrama.id) !== did) {
                                    switchToDetailView(did, { isPopState: true });
                                    openDramaDetail(did, 1, { isPopState: true });
                                }
                            }
                        } else if (curInitPath.includes('/xem/') || curInitPath.includes('/phim/')) {
                            const matchId = curInitPath.match(/\/(?:xem|phim)\/([^\/?#]+)/);
                            if (matchId && matchId[1]) {
                                const did = matchId[1];
                                const searchParams = new URLSearchParams(window.location.search || '');
                                const epNo = parseInt(searchParams.get('ep'), 10) || 1;
                                if (!currentActiveDrama || String(currentActiveDrama.id) !== did) {
                                    openDramaPlayer(did, epNo, { isPopState: true });
                                }
                            }
                        }
        });

                    // 1. HERO SLIDER LOGIC
                    let heroJustSwiped = false;   // chống mở nhầm player sau khi vuốt/kéo

                    function initHeroSlider() {
                        if (!HERO_ITEMS || HERO_ITEMS.length <= 1) return;
                        startHeroAutoPlay();
                        initHeroSwipe();
                    }

                    /* =======================================================
                       👆 LƯỚT HERO: vuốt tay (mobile) + kéo chuột (desktop)
                       Kéo sang trái -> phim kế tiếp; kéo sang phải -> phim trước.
                       Kéo quá 50px thì đổi slide, và coi như KHÔNG phải bấm
                       nên sẽ không mở nhầm trình phát.
                       ======================================================= */
                    function initHeroSwipe() {
                        const hero = document.getElementById('asHeroSection');
                        if (!hero) return;

                        let startX = 0, startY = 0, dragging = false, moved = false;

                        const onStart = (x, y) => {
                            startX = x;
                            startY = y;
                            dragging = true;
                            moved = false;
                            hero.classList.add('as-hero-dragging');
                        };

                        const onMove = (x, y) => {
                            if (!dragging) return;
                            const dx = x - startX;
                            const dy = y - startY;
                            // Chỉ coi là "lướt" khi kéo ngang rõ ràng (hơn dọc)
                            if (!moved && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
                                moved = true;
                            }
                        };

                        const onEnd = (x, y) => {
                            if (!dragging) return;
                            dragging = false;
                            hero.classList.remove('as-hero-dragging');
                            const dx = x - startX;
                            const dy = typeof y === 'number' ? (y - startY) : 0;
                            // Chỉ đổi slide khi đúng là LƯỚT NGANG (moved) và kéo đủ 50px
                            if (!moved) return;
                            if (Math.abs(dx) < 50) return;
                            // Nếu dọc nhiều hơn ngang thì bỏ qua (người dùng đang cuộn trang)
                            if (Math.abs(dy) > Math.abs(dx)) return;
                            heroJustSwiped = true;
                            // Kéo sang trái (dx âm) -> sang phim sau
                            const dir = dx < 0 ? 1 : -1;
                            const next = (activeHeroIdx + dir + HERO_ITEMS.length) % HERO_ITEMS.length;
                            selectHeroSlide(next);
                            // Tránh cờ bị kẹt nếu không có click phát sinh
                            setTimeout(() => { heroJustSwiped = false; }, 350);
                        };

                        // ---- Cảm ứng (mobile / máy tính bảng) ----
                        hero.addEventListener('touchstart', (e) => {
                            const t = e.touches[0];
                            if (t) onStart(t.clientX, t.clientY);
                        }, { passive: true });
                        hero.addEventListener('touchmove', (e) => {
                            const t = e.touches[0];
                            if (t) onMove(t.clientX, t.clientY);
                        }, { passive: true });
                        hero.addEventListener('touchend', (e) => {
                            const t = e.changedTouches && e.changedTouches[0];
                            if (t) onEnd(t.clientX, t.clientY);
                        }, { passive: true });
                        hero.addEventListener('touchcancel', () => {
                            dragging = false;
                            moved = false;
                            hero.classList.remove('as-hero-dragging');
                        }, { passive: true });

                        // ---- Chuột (desktop) ----
                        hero.addEventListener('mousedown', (e) => {
                            // Không cản nút/chức năng bên trong
                            if (e.button !== 0) return;
                            onStart(e.clientX, e.clientY);
                        });
                        hero.addEventListener('mousemove', (e) => onMove(e.clientX, e.clientY));
                        hero.addEventListener('mouseup', (e) => onEnd(e.clientX, e.clientY));
                        // Thả chuột ngoài khung hero cũng phải xử lý
                        hero.addEventListener('mouseleave', (e) => {
                            if (dragging) onEnd(e.clientX, e.clientY);
                        });

                        // Chặn hành vi kéo ảnh mặc định của trình duyệt
                        hero.addEventListener('dragstart', (e) => e.preventDefault());
                    }

                    function startHeroAutoPlay() {
                        clearInterval(heroAutoTimer);
                        const recView = document.getElementById('asRecommendView');
                        if (recView && recView.style.display !== 'none') return;
                        heroAutoTimer = setInterval(() => {
                            const recViewNow = document.getElementById('asRecommendView');
                            if (recViewNow && recViewNow.style.display !== 'none') return;
                            const nextIdx = (activeHeroIdx + 1) % HERO_ITEMS.length;
                            selectHeroSlide(nextIdx);
                        }, 6000);
                    }

                    function selectHeroSlide(index) {
                        if (index < 0 || index >= HERO_ITEMS.length) return;
                        activeHeroIdx = index;
                        const item = HERO_ITEMS[index];

                        // Update Titles & Subtitles
                        const titleEl = document.getElementById('asHeroTitle');
                        const metaEl = document.getElementById('asHeroMeta');
                        const counterEl = document.getElementById('asSlideCounter');

                        if (titleEl) {
                            titleEl.style.opacity = '0.4';
                            titleEl.textContent = item.title;
                            setTimeout(() => {
                                titleEl.style.opacity = '1';
                            }, 80);
                        }
                        if (metaEl) {
                            metaEl.innerHTML = `<span>${item.genre || 'Ngọt sủng, Cưới trước yêu sau'}</span><span>·</span><span>${item.totalEpisodes} tập</span>`;
                        }
                        if (counterEl) {
                            counterEl.textContent = `${String(index + 1).padStart(2, '0')} / ${String(HERO_ITEMS.length).padStart(2, '0')}`;
                        }

                        // Update Mobile Cover Backdrop
                        const mobileCover = document.getElementById('asHeroMobileCover');
                        if (mobileCover && item.cover) {
                            mobileCover.style.opacity = '0.6';
                            mobileCover.src = item.cover;
                            setTimeout(() => {
                                mobileCover.style.opacity = '1';
                            }, 100);
                        }

                        // Update Thumbnails Active Class
                        document.querySelectorAll('.as-thumb-item').forEach((el, i) => {
                            el.classList.toggle('active', i === index);
                        });

                        // Update 3D Stack Cards Position
                        update3DStackCards(index);
                        startHeroAutoPlay();
                    }

                    function update3DStackCards(centerIndex) {
                        const wrap = document.getElementById('as3DStackWrap');
                        if (!wrap) return;

                        const stackIndices = [
                            centerIndex,
                            (centerIndex + 1) % HERO_ITEMS.length,
                            (centerIndex + 2) % HERO_ITEMS.length
                        ];

                        wrap.innerHTML = stackIndices.map((idx, pos) => {
                            const drama = HERO_ITEMS[idx];
                            return `
                    <div class="as-stack-card pos-${pos}" onclick="playCurrentHero()">
                        <img src="${drama.cover}" alt="${drama.title}">
                    </div>
                `;
                        }).join('');
                    }

                    function playCurrentHero() {
                        // Vừa vuốt/kéo xong thì coi như KHÔNG phải bấm mở phim
                        if (heroJustSwiped) {
                            heroJustSwiped = false;
                            return;
                        }
                        if (HERO_ITEMS[activeHeroIdx]) {
                            openDramaPlayer(HERO_ITEMS[activeHeroIdx].id, 1);
                        }
                    }

                    function openHeroDetails() {
                        if (HERO_ITEMS && HERO_ITEMS[activeHeroIdx] && HERO_ITEMS[activeHeroIdx].id) {
                            openDramaDetail(HERO_ITEMS[activeHeroIdx].id);
                        }
                    }

                    function toggleHeroBookmark() {
                        if (!HERO_ITEMS[activeHeroIdx]) return;
                        const msg = `Đã lưu "${HERO_ITEMS[activeHeroIdx].title}" vào thư viện của bạn!`;
                        if (typeof window.showToast === 'function') window.showToast(msg, 'success');
                        else if (typeof showToolToast === 'function') showToolToast(msg);
                    }

                    // 2. CONTINUE WATCHING STATE (LOCALSTORAGE CHO KHÁCH & MONGODB CHO USER ĐÃ ĐĂNG NHẬP)
                    let _lastMongoHistorySyncTime = 0;
                    let _pendingMongoHistoryTimeout = null;

                    function saveContinueState(drama, epNo, currentTime = 0, duration = 0, immediateSync = false) {
                        try {
                            if (!drama || !drama.id) return;
                            let list = [];
                            try {
                                list = JSON.parse(localStorage.getItem('aphim_pn_continue_list') || '[]');
                                if (!Array.isArray(list)) list = [];
                            } catch (e) {
                                list = [];
                            }

                            const total = drama.totalEpisodes || (drama.episodes ? drama.episodes.length : 60);
                            const videoEl = document.getElementById('asVideoEl');
                            const curSec = Math.floor(currentTime > 0 ? currentTime : (videoEl && !isNaN(videoEl.currentTime) ? videoEl.currentTime : 0));
                            const durSec = Math.floor(duration > 0 ? duration : (videoEl && !isNaN(videoEl.duration) ? videoEl.duration : 0));

                            const current = {
                                id: String(drama.id),
                                title: drama.title || '',
                                cover: drama.cover || '',
                                totalEpisodes: total,
                                epNo: epNo || 1,
                                currentTime: curSec,
                                duration: durSec,
                                timestamp: Date.now()
                            };

                            list = list.filter(item => item && String(item.id) !== String(drama.id));
                            list.unshift(current);
                            if (list.length > 50) list = list.slice(0, 50);

                            // Luôn cập nhật localStorage (đáp ứng trọn vẹn cho khách xem không đăng nhập)
                            localStorage.setItem('aphim_pn_continue_list', JSON.stringify(list));
                            localStorage.setItem('aphim_pn_continue', JSON.stringify(current));
                            loadContinueWatchingState();

                            // 🌟 NẾU USER ĐÃ ĐĂNG NHẬP: LƯU LỊCH SỬ XEM PHIM VÀO MONGODB
                            syncWatchHistoryToMongo(current, immediateSync);
                        } catch (e) { }
                    }

                    function syncWatchHistoryToMongo(current, immediate = false) {
                        try {
                            const token = localStorage.getItem('cinestream_token');
                            const headers = { 'Content-Type': 'application/json' };
                            if (token) headers['Authorization'] = 'Bearer ' + token;

                            const doSync = () => {
                                _lastMongoHistorySyncTime = Date.now();
                                fetch('/phim-ngan/api/history', {
                                    method: 'POST',
                                    headers: headers,
                                    body: JSON.stringify({
                                        id: current.id,
                                        title: current.title,
                                        cover: current.cover,
                                        epNo: current.epNo,
                                        totalEpisodes: current.totalEpisodes,
                                        currentTime: current.currentTime || 0,
                                        duration: current.duration || 0
                                    })
                                }).then(r => r.json()).then(res => {
                                    if (res && res.loggedIn && res.success) {
                                        // Cập nhật bộ nhớ đệm MongoDB trong phiên nếu đang duyệt
                                        if (window._pnMongoLibrary && Array.isArray(window._pnMongoLibrary.history)) {
                                            window._pnMongoLibrary.history = window._pnMongoLibrary.history.filter(h => h && String(h.id) !== String(current.id));
                                            window._pnMongoLibrary.history.unshift(current);
                                        }
                                    }
                                }).catch(() => { });
                            };

                            if (immediate || (Date.now() - _lastMongoHistorySyncTime > 4000)) {
                                if (_pendingMongoHistoryTimeout) {
                                    clearTimeout(_pendingMongoHistoryTimeout);
                                    _pendingMongoHistoryTimeout = null;
                                }
                                doSync();
                            } else if (!_pendingMongoHistoryTimeout) {
                                _pendingMongoHistoryTimeout = setTimeout(() => {
                                    _pendingMongoHistoryTimeout = null;
                                    doSync();
                                }, 4000);
                            }
                        } catch (e) { }
                    }

                    // Helper tra cứu tiến trình đã xem của một phim (Tập bao nhiêu, giây thứ mấy)
                    function getSavedProgressForDrama(dramaId) {
                        if (!dramaId) return null;
                        const sId = String(dramaId);
                        const history = getRecentlyWatched() || [];
                        const match = history.find(h => h && String(h.id) === sId);
                        if (match) {
                            return {
                                epNo: parseInt(match.epNo, 10) || 1,
                                currentTime: parseFloat(match.currentTime) || 0,
                                duration: parseFloat(match.duration) || 0
                            };
                        }
                        try {
                            const single = JSON.parse(localStorage.getItem('aphim_pn_continue') || '{}');
                            if (single && String(single.id) === sId) {
                                return {
                                    epNo: parseInt(single.epNo, 10) || 1,
                                    currentTime: parseFloat(single.currentTime) || 0,
                                    duration: parseFloat(single.duration) || 0
                                };
                            }
                        } catch (e) { }
                        return null;
                    }

                    // Mở rạp xem phim từ Thư viện: Khôi phục chính xác Tập và Mốc thời gian đang xem dở
                    function playDramaFromLibrary(dramaId, fallbackEp = 1, fallbackTime = 0) {
                        if (!dramaId) return;
                        const progress = getSavedProgressForDrama(dramaId);
                        const epNo = (progress && progress.epNo) ? progress.epNo : (fallbackEp || 1);
                        const seekTime = (progress && typeof progress.currentTime === 'number') ? progress.currentTime : (fallbackTime || 0);

                        console.log(`[APhim Library] 🎬 Mở xem phim ${dramaId} từ thư viện: Tập ${epNo}, mốc ${seekTime}s`);
                        openDramaPlayer(dramaId, epNo, seekTime);
                    }

                    function loadContinueWatchingState() {
                        try {
                            let list = [];
                            try {
                                list = JSON.parse(localStorage.getItem('aphim_pn_continue_list') || '[]');
                                if (!Array.isArray(list)) list = [];
                            } catch (e) {
                                list = [];
                            }

                            if (list.length === 0) {
                                const raw = localStorage.getItem('aphim_pn_continue');
                                if (raw) {
                                    try { list.push(JSON.parse(raw)); } catch (e) { }
                                }
                            }

                            if (list.length === 0) return;

                            // Cập nhật các card xem tiếp theo thứ tự
                            list.slice(0, 4).forEach((state, idx) => {
                                const coverEl = document.getElementById(`asContinueCover_${idx}`);
                                const titleEl = document.getElementById(`asContinueTitle_${idx}`);
                                const epLabelEl = document.getElementById(`asContinueEpLabel_${idx}`);
                                const fillEl = document.getElementById(`asProgressBarFill_${idx}`);
                                const nextLabelEl = document.getElementById(`asContinueNextLabel_${idx}`);
                                const remLabelEl = document.getElementById(`asContinueRemainingLabel_${idx}`);
                                const cardEl = document.getElementById(`asContinueCard_${idx}`);

                                if (coverEl && state.cover) coverEl.src = state.cover;
                                if (titleEl && state.title) {
                                    titleEl.textContent = state.title;
                                    titleEl.title = state.title;
                                }
                                if (epLabelEl && state.epNo && state.totalEpisodes) {
                                    epLabelEl.textContent = `Tập ${state.epNo} / ${state.totalEpisodes}`;
                                }
                                if (nextLabelEl && state.epNo) {
                                    const timeTag = (state.currentTime > 0) ? ` • ${formatTimeSeconds(state.currentTime)}` : '';
                                    nextLabelEl.textContent = `Tiếp tục tập ${state.epNo}${timeTag}`;
                                }
                                if (remLabelEl && state.epNo && state.totalEpisodes) {
                                    const remaining = Math.max(0, state.totalEpisodes - state.epNo);
                                    remLabelEl.textContent = `Còn ${remaining} tập`;
                                }
                                if (fillEl && state.epNo && state.totalEpisodes) {
                                    const pct = Math.min(100, Math.max(5, Math.round((state.epNo / state.totalEpisodes) * 100)));
                                    fillEl.style.width = `${pct}%`;
                                }
                                if (cardEl && state.id) {
                                    cardEl.onclick = () => openDramaPlayer(state.id, state.epNo || 1, state.currentTime || 0);
                                }
                            });
                        } catch (e) { }
                    }

                    function handleContinueClick() {
                        try {
                            const raw = localStorage.getItem('aphim_pn_continue');
                            if (raw) {
                                const state = JSON.parse(raw);
                                openDramaPlayer(state.id, state.epNo || 1, state.currentTime || 0);
                                return;
                            }
                        } catch (e) { }
                        // Mở phim đầu tiên trong danh sách 4 thẻ xem tiếp
                        const firstCard = document.querySelector('#asContinueCardsGrid .as-continue-card');
                        if (firstCard && firstCard.dataset.dramaId) {
                            const ep = parseInt(firstCard.dataset.ep || '1', 10);
                            openDramaPlayer(firstCard.dataset.dramaId, ep);
                            return;
                        }
                        if (HERO_ITEMS && HERO_ITEMS[0]) {
                            openDramaPlayer(HERO_ITEMS[0].id, 1);
                        }
                    }

                    // 3. CAROUSEL HORIZONTAL SCROLL
                    function scrollCarousel(elementId, distance) {
                        const el = document.getElementById(elementId);
                        if (el) {
                            el.scrollBy({ left: distance, behavior: 'smooth' });
                        }
                    }

                    function scrollToShelf(targetId) {
                        const el = document.getElementById(targetId);
                        if (el) {
                            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        }
                    }

                    // 4. LEADERBOARD FILTERS
                    async function filterLeaderboard(catId, btnEl) {
                        document.querySelectorAll('.as-lb-pill').forEach(b => b.classList.remove('active'));
                        if (btnEl) btnEl.classList.add('active');

                        const carousel = document.getElementById('asLbCarousel');
                        if (carousel) carousel.innerHTML = '<div style="padding:20px; color:#9ca3af;">Đang tải dữ liệu bảng xếp hạng...</div>';

                        try {
                            const res = await fetch(`/phim-ngan/list?category=${encodeURIComponent(catId)}`);
                            const json = await res.json();
                            if (json.success && json.items) {
                                carousel.innerHTML = json.items.map((d, i) => `
                        <div class="as-lb-card" onclick="openDramaDetail('${d.id}')">
                            <div class="as-lb-rank as-rank-${i + 1}">
                                ${i === 0 ? '<span class="as-rank-icon">👑</span>' : ''}
                                <span>${i + 1}</span>
                            </div>
                            <img src="${d.cover}" alt="${d.title}" loading="lazy">
                            <div class="as-card-bottom-stats">
                                <span>${d.stats ? d.stats.views : (25 - i)} <span class="as-stat-ico" style="background:rgba(163,230,53,0.22);"><svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="#a3e635" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3.2"/></svg></span></span>
                                <span>${d.stats ? d.stats.likes : 1} <span class="as-stat-ico" style="background:rgba(244,114,182,0.2);"><svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="#f472b6" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg></span></span>
                                <span>${d.stats ? d.stats.stars : 0} <span class="as-stat-ico" style="background:rgba(250,204,21,0.2);"><svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="#facc15" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg></span></span>
                            </div>
                        </div>
                    `).join('');
                            }
                        } catch (e) {
                            console.error(e);
                        }
                    }

                    function switchLbSubfilter(type, btnEl) {
                        document.querySelectorAll('.as-lb-subpill').forEach(b => b.classList.remove('active'));
                        if (btnEl) btnEl.classList.add('active');
                        filterLeaderboard('rank-hot-drama', document.querySelector('.as-lb-pill.active'));
                    }

                    function savePlaylistNotification() {
                        const msg = 'Đã lưu danh sách phát thành công vào tài khoản của bạn!';
                        if (typeof window.showToast === 'function') window.showToast(msg, 'success');
                        else if (typeof showToolToast === 'function') showToolToast(msg);
                    }

                    // =======================================================
                    // 🌟 5. DRAMA DETAIL VIEW LOGIC (SCREENSHOT 1 & 2)
                    // =======================================================
                    let currentDetailDrama = null;
                    let currentDetailActiveChunk = 0;
                    // Tập đang được chọn trên trang chi tiết (dùng cho nút "Xem tiếp tập N" / "Xem từ tập N")
                    let currentDetailEpNo = 1;
                    let selectedStarScore = 0;
                    let dramaOriginPath = '/phim-ngan';
                    let dramaOriginView = 'home';

                    // =======================================================
                    // ⚡ TĂNG TỐC PHẢN HỒI KHI BẤM VÀO PHIM
                    //  1. Cache thông tin phim đã tải
                    //  2. Tải trước khi user rê chuột / chạm vào thẻ
                    //  3. Chuyển khung chi tiết NGAY, không đợi mạng
                    // =======================================================
                    const PN_DETAIL_CACHE = new Map();

                    function prefetchDramaDetail(dramaId) {
                        if (!dramaId || dramaId === 'undefined' || dramaId === 'null') return;
                        const _id = String(dramaId).trim();
                        if (!_id || _id.toLowerCase() === 'undefined' || _id.toLowerCase() === 'null') return;
                        if (PN_DETAIL_CACHE.has(dramaId)) return;
                        PN_DETAIL_CACHE.set(dramaId, null); // đánh dấu đang tải, tránh gọi lặp
                        fetch(`/phim-ngan/detail/${encodeURIComponent(dramaId)}`)
                            .then(r => r.json())
                            .then(j => {
                                if (j && j.success && j.data) PN_DETAIL_CACHE.set(dramaId, j.data);
                                else PN_DETAIL_CACHE.delete(dramaId);
                            })
                            .catch(() => { /* IM LANG: day chi la toi uu tuong tac */ });
                    }

                    /* Rê chuột / chạm vào thẻ phim là tải trước thông tin (không chặn tương tác) */
                    document.addEventListener('pointerover', function (ev) {
                        const el = ev.target && ev.target.closest
                            ? ev.target.closest('[onclick*="openDramaPlayer"], [onclick*="openDramaDetail"]')
                            : null;
                        if (!el) return;
                        const m = /openDrama(?:Player|Detail)\(['"]([^'"]+)['"]/.exec(el.getAttribute('onclick') || '');
                        if (m) prefetchDramaDetail(m[1]);
                    }, { passive: true });

                    /* Chuyển sang khung chi tiết ngay lập tức (không còn cảnh bười người dùng đợi) */
                    /* Chuyển sang khung chi tiết ngay lập tức (không còn cảnh bắt người dùng đợi) */
                    function switchToDetailView(dramaId, options = {}) {
                        const wantKeepMini = (options && options.keepMini === true) || miniPlayerActive;
                        if (!wantKeepMini) {
                            if (typeof stopCinemaPlayback === 'function') {
                                stopCinemaPlayback({ keepMini: false });
                            }
                            document.querySelectorAll('video').forEach(v => {
                                try {
                                    v.pause();
                                    v.muted = true;
                                    if (v._hlsInstance) {
                                        try { v._hlsInstance.stopLoad(); v._hlsInstance.detachMedia(); v._hlsInstance.destroy(); } catch (e) { }
                                        v._hlsInstance = null;
                                    }
                                    v.removeAttribute('src');
                                    v.src = '';
                                    v.load();
                                } catch (e) { }
                            });
                        } else {
                            // Đang có Mini Player: DỪNG TRIỆT ĐỂ mọi video khác (Reels, Đề xuất nền)
                            const recVideo = document.getElementById('asRecVideoElement');
                            if (recVideo) { try { recVideo.pause(); recVideo.muted = true; } catch (e) { } }
                            const reelsVideo = document.getElementById('asReelsVideo');
                            if (reelsVideo) { try { reelsVideo.pause(); reelsVideo.muted = true; } catch (e) { } }
                        }
                        if (typeof recSubPoller !== 'undefined' && recSubPoller) {
                            try { clearInterval(recSubPoller); } catch (e) { }
                            recSubPoller = null;
                        }
                        if (typeof window._asReelsAutoplayCleanup === 'function') {
                            try { window._asReelsAutoplayCleanup(); } catch (e) { }
                            window._asReelsAutoplayCleanup = null;
                        }
                        if (typeof window._asAutoplayCleanup === 'function') {
                            try { window._asAutoplayCleanup(); } catch (e) { }
                            window._asAutoplayCleanup = null;
                        }

                        document.body.classList.remove('page-recommend-mode', 'as-cinema-open', 'theater-mode-active', 'as-theater-fullscreen-active');
                        document.body.classList.add('page-detail-mode');
                        document.documentElement.classList.remove('as-cinema-open', 'theater-mode-active');

                        // Xóa triệt để các style khóa cuộn trang
                        document.body.style.overflow = '';
                        document.body.style.height = '';
                        document.body.style.touchAction = '';
                        document.documentElement.style.overflow = '';
                        document.documentElement.style.height = '';

                        const mainHub = document.getElementById('asMainHub');
                        const detailView = document.getElementById('asDramaDetailView');
                        const recView = document.getElementById('asRecommendView');
                        const sView = document.getElementById('asSearchView');
                        const libView = document.getElementById('asLibraryView');
                        const footerWrap = document.getElementById('asSiteFooterWrap');

                        // Đóng rạp chiếu nếu đang mở
                        const modal = document.getElementById('asTheaterModal');
                        if (modal) {
                            modal.classList.remove('active', 'mobile-fs', 'cinema-fs');
                            modal.style.removeProperty('display');
                            modal.style.setProperty('display', 'none', 'important');
                            modal.style.pointerEvents = 'none';
                            modal.style.zIndex = '-9999';
                        }

                        // Đóng và vô hiệu hóa tất cả backdrop/drawer
                        const mBackdrop = document.getElementById('asMobileSheetBackdrop');
                        if (mBackdrop) {
                            mBackdrop.classList.remove('active');
                            mBackdrop.style.pointerEvents = 'none';
                            mBackdrop.style.display = 'none';
                        }
                        const rBackdrop = document.getElementById('asRecSheetBackdrop');
                        if (rBackdrop) {
                            rBackdrop.classList.remove('active');
                            rBackdrop.style.pointerEvents = 'none';
                            rBackdrop.style.display = 'none';
                        }
                        if (typeof closeMobileCinemaSheet === 'function') closeMobileCinemaSheet();
                        if (typeof closeRecEpisodeDrawer === 'function') closeRecEpisodeDrawer();
                        if (typeof closeToolPop === 'function') closeToolPop();

                        if (recView) {
                            recView.style.removeProperty('display');
                            recView.style.setProperty('display', 'none', 'important');
                            recView.style.pointerEvents = 'none';
                            const recVideo = document.getElementById('asRecVideoElement');
                            if (recVideo) recVideo.pause();
                        }
                        if (mainHub) {
                            mainHub.style.removeProperty('display');
                            mainHub.style.setProperty('display', 'none', 'important');
                            mainHub.style.pointerEvents = 'none';
                        }
                        if (sView) {
                            sView.style.removeProperty('display');
                            sView.style.setProperty('display', 'none', 'important');
                            sView.style.pointerEvents = 'none';
                        }
                        if (libView) {
                            libView.style.removeProperty('display');
                            libView.style.setProperty('display', 'none', 'important');
                            libView.style.pointerEvents = 'none';
                        }
                        if (detailView) {
                            detailView.style.removeProperty('display');
                            detailView.style.setProperty('display', 'block', 'important');
                            detailView.style.removeProperty('visibility');
                            detailView.style.setProperty('visibility', 'visible', 'important');
                            detailView.style.removeProperty('opacity');
                            detailView.style.setProperty('pointer-events', 'auto', 'important');
                            detailView.classList.remove('as-view-active-enter');
                            void detailView.offsetWidth;
                            detailView.classList.add('as-view-active-enter');
                        }
                        if (footerWrap) {
                            footerWrap.style.removeProperty('display');
                            footerWrap.style.display = '';
                        }
                        if (typeof syncTopNavActive === 'function') syncTopNavActive('detail');
                        if (typeof syncBottomNavActive === 'function') syncBottomNavActive('detail');
                        if (currentDetailDrama && currentDetailDrama.title) {
                            document.title = `${currentDetailDrama.title} - Phim Ngắn | APhim`;
                        }
                        // Cuộn tức thì (scroll mượt gây cảm giác chậm khi đổi trang)
                        window.scrollTo(0, 0);
                        updateDetailBackButton();
                        const backBtn = document.getElementById('asDetailBackBtn');
                        if (backBtn) backBtn.classList.remove('is-expanded');
                        if (dramaId && (!options || !options.isPopState)) {
                            try {
                                if (!window.location.pathname.includes(`/thong-tin/${dramaId}`)) {
                                    window.history.pushState({ view: 'detail', dramaId: dramaId }, '', `/phim-ngan/thong-tin/${dramaId}`);
                                }
                            } catch (e) { }
                        }
                    }

                    /* Hiện trạng thái đang tải trong khi chờ dữ liệu */
                    function showDetailLoading() {
                        const titleEl = document.getElementById('asDetailTitle');
                        if (titleEl) {
                            titleEl.dataset.loading = '1';
                            titleEl.textContent = 'Đang tải thông tin…';
                        }
                    }

                    /* =======================================================
                       ⚡ TÌM KIẾM TỪ HEADER: KHÔNG TẢI LẠI TRANG
                       Trước đây form header submit sang /phim-ngan/tim-kiem?q=...
                       phải tải lại toàn bộ trang (EJS + ảnh + JS) rất chậm.
                       Giờ chuyển view và chạy tìm ngay tại chỗ → phản hồi tức thì.
                       ======================================================= */
                    (function bindHeaderSearch() {
                        const runSearch = (rawQ) => {
                            const q = (rawQ || '').trim();
                            if (typeof showPhimNganView === 'function') showPhimNganView('search');
                            const inp = document.getElementById('asSearchInput');
                            if (inp) inp.value = q;
                            searchState.q = q;
                            try {
                                const url = new URL(window.location.href);
                                if (q) url.searchParams.set('q', q);
                                else url.searchParams.delete('q');
                                window.history.pushState({}, '', url.toString());
                            } catch (e) { }
                            if (typeof renderSearchResults === 'function') renderSearchResults();
                            const sView = document.getElementById('asSearchView');
                            if (sView) sView.scrollIntoView({ behavior: 'auto', block: 'start' });
                            if (typeof closeMobileSearchOverlay === 'function') closeMobileSearchOverlay();
                        };

                        const wire = () => {
                            document.querySelectorAll('form[data-pn-search]').forEach(form => {
                                if (form.dataset.pnWired) return;
                                form.dataset.pnWired = '1';
                                form.addEventListener('submit', function (ev) {
                                    ev.preventDefault();
                                    const input = form.querySelector('input[name="q"]') || form.querySelector('input[type="text"]');
                                    runSearch(input ? input.value : '');
                                });
                            });

                            // Nút "Bộ lọc" trong thanh tìm kiếm: mở trang tìm kiếm ngay, khỏi tải lại
                            document.querySelectorAll('a[data-pn-filter]').forEach(a => {
                                if (a.dataset.pnWired) return;
                                a.dataset.pnWired = '1';
                                a.addEventListener('click', function (ev) {
                                    ev.preventDefault();
                                    runSearch('');
                                });
                            });
                        };

                        if (document.readyState === 'loading') {
                            document.addEventListener('DOMContentLoaded', wire);
                        } else {
                            wire();
                        }
                    })();

                    async function openDramaDetail(dramaId, defaultEp = 1) {
                        const mainHub = document.getElementById('asMainHub');
                        const detailView = document.getElementById('asDramaDetailView');
                        if (!detailView) return;

                        // Ghi nhớ view và URL trước đó để khi thoát chi tiết sẽ quay lại đúng trang đó
                        const curPath = window.location.pathname;
                        if (!curPath.includes('/thong-tin/') && !curPath.includes('/xem/')) {
                            dramaOriginPath = curPath + (window.location.search || '');
                            if (curPath.endsWith('/de-xuat')) dramaOriginView = 'recommend';
                            else if (curPath.endsWith('/tim-kiem')) dramaOriginView = 'search';
                            else if (curPath.endsWith('/thu-vien')) dramaOriginView = 'library';
                            else dramaOriginView = 'home';
                        }

                        // Nếu đang fullscreen (rạp chiếu / trang đề xuất) thì thoát trước,
                        // tránh lớp fullscreen kẹt lại che toàn trang khi xem chi tiết
                        cleanupTheaterFs();
                        forceExitFullscreen();

                        // ⚡ Chuyển khung NGAY để user thấy phản hồi tức thì, không đợi mạng
                        switchToDetailView(dramaId);

                        // Đã tải trước (hover) hoặc từng xem -> render tức thì, khỏi chờ
                        const cached = PN_DETAIL_CACHE.get(dramaId);
                        if (cached) {
                            currentDetailDrama = cached;
                            currentActiveDrama = cached;
                            renderDramaDetailView(cached, defaultEp);
                            updateReadyEpisodesBadge(dramaId);
                            return;
                        }

                        showDetailLoading();
                        try {
                            const res = await fetch(`/phim-ngan/detail/${encodeURIComponent(dramaId)}`);
                            const json = await res.json();
                            if (json.success && json.data) {
                                PN_DETAIL_CACHE.set(dramaId, json.data);
                                currentDetailDrama = json.data;
                                currentActiveDrama = json.data;
                                renderDramaDetailView(json.data, defaultEp);
                                updateReadyEpisodesBadge(dramaId);
                            } else {
                                if (typeof window.showToast === 'function') window.showToast('Không thể tải thông tin phim!', 'error');
                                else if (typeof showToolToast === 'function') showToolToast('Không thể tải thông tin phim!');
                            }
                        } catch (err) {
                            console.error(err);
                            if (typeof window.showToast === 'function') window.showToast('Có lỗi xảy ra khi tải thông tin phim!', 'error');
                            else if (typeof showToolToast === 'function') showToolToast('Có lỗi xảy ra khi tải thông tin phim!');
                        }
                    }

                    /* Nhận diện nhãn nút quay lại phù hợp theo luồng điều hướng */
                    function updateDetailBackButton() {
                        const textEl = document.getElementById('asDetailBackText');
                        if (!textEl) return;

                        let label = 'Quay lại Trang chủ';
                        const origin = dramaOriginView || '';
                        const path = dramaOriginPath || window.location.pathname || '';

                        if (origin === 'search' || path.includes('/tim-kiem')) {
                            label = 'Quay lại Tìm kiếm';
                        } else if (origin === 'recommend' || path.includes('/de-xuat')) {
                            label = 'Quay lại Đề xuất';
                        } else if (origin === 'library' || path.includes('/thu-vien')) {
                            label = 'Quay lại Thư viện';
                        } else {
                            label = 'Quay lại Trang chủ';
                        }

                        textEl.textContent = label;
                    }

                    let detailBackAutoCollapseTimer = null;

                    function handleDetailBackClick(e) {
                        if (e) {
                            e.preventDefault();
                            e.stopPropagation();
                        }
                        const btn = document.getElementById('asDetailBackBtn');
                        if (!btn) {
                            backToDramaHub();
                            return;
                        }

                        // Trên mobile (màn hình <= 1023px)
                        if (window.innerWidth <= 1023) {
                            const isExpanded = btn.classList.contains('is-expanded');
                            if (!isExpanded) {
                                // Lần ấn 1: Đổ ra dài để hiển thị nhãn quay lại
                                btn.classList.add('is-expanded');

                                // Tự động thu gọn lại icon sau 4.5 giây nếu không ấn tiếp
                                clearTimeout(detailBackAutoCollapseTimer);
                                detailBackAutoCollapseTimer = setTimeout(() => {
                                    btn.classList.remove('is-expanded');
                                }, 4500);

                                // Bắt sự kiện click ra ngoài màn hình để thu gọn lại icon
                                const onOutsideClick = (evt) => {
                                    if (!btn.contains(evt.target)) {
                                        btn.classList.remove('is-expanded');
                                        clearTimeout(detailBackAutoCollapseTimer);
                                        document.removeEventListener('click', onOutsideClick, true);
                                        document.removeEventListener('touchstart', onOutsideClick, true);
                                    }
                                };
                                setTimeout(() => {
                                    document.addEventListener('click', onOutsideClick, true);
                                    document.addEventListener('touchstart', onOutsideClick, true);
                                }, 50);

                                return;
                            }
                        }

                        // Lần ấn 2 (hoặc trên desktop): Thực hiện quay về trang chủ/trang trước
                        clearTimeout(detailBackAutoCollapseTimer);
                        btn.classList.remove('is-expanded');
                        backToDramaHub();
                    }
                    window.handleDetailBackClick = handleDetailBackClick;

                    function backToDramaHub() {
                        const detailView = document.getElementById('asDramaDetailView');
                        if (detailView) {
                            detailView.style.removeProperty('display');
                            detailView.style.setProperty('display', 'none', 'important');
                        }

                        cleanupTheaterFs();

                        const targetPath = (dramaOriginPath && !dramaOriginPath.includes('/xem/') && !dramaOriginPath.includes('/thong-tin/'))
                            ? dramaOriginPath
                            : '/phim-ngan';
                        const targetView = dramaOriginView || 'home';

                        showPhimNganView(targetView);
                        try {
                            window.history.pushState({ view: targetView }, '', targetPath);
                        } catch (e) { }
                        try {
                            window.dispatchEvent(new Event('scroll'));
                        } catch (e) { }
                    }

                    function renderDramaDetailView(drama, activeEpNo = 1) {
                        if (!drama) return;
                        if (drama.title) {
                            document.title = `${drama.title} - Xem Trọn Bộ Full HD Vietsub | Phim Ngắn APhim`;
                        }
                        const posterEl = document.getElementById('asDetailPoster');
                        const titleEl = document.getElementById('asDetailTitle');
                        const genresEl = document.getElementById('asDetailGenres');
                        const metaEl = document.getElementById('asDetailMeta');
                        const synopsisEl = document.getElementById('asDetailSynopsis');
                        const playHeroLabel = document.getElementById('asPlayHeroLabel');
                        const statusLabel = document.getElementById('asDetailStatusLabel');

                        const totalEps = drama.totalEpisodes || (drama.episodes ? drama.episodes.length : 1);
                        const viewsCount = drama.stats ? (drama.stats.views || 29) : 29;

                        if (posterEl) posterEl.src = drama.cover || '';
                        if (titleEl) {
                            titleEl.textContent = drama.title;
                            delete titleEl.dataset.loading;
                        }
                        if (genresEl) {
                            genresEl.textContent = Array.isArray(drama.labels) && drama.labels.length > 0
                                ? drama.labels.join(', ')
                                : (drama.genre || 'Ngọt sủng, Cưới trước yêu sau, Huyền huyễn & Tiên hiệp, Kinh dị & Bí ẩn');
                        }
                        if (metaEl) {
                            metaEl.textContent = `${totalEps} tập · Hoàn thành · ${viewsCount} lượt xem`;
                        }
                        if (synopsisEl) {
                            synopsisEl.textContent = drama.intro || 'Arthur bị mắc kẹt trong trò chơi hôn lễ chết chóc tại Trang viên Ravenhurst. Gắn với hệ thống thoát hiểm lãng mạn, anh phải giành được tình cảm của Cô Dâu Đẫm Máu Lilith mới sống sót.';
                        }
                        if (playHeroLabel) {
                            // Ghi nhớ tập đang chọn để nút "Xem" phát đúng tập (trước đây hardcode luôn tập 1)
                            currentDetailEpNo = Math.max(1, parseInt(activeEpNo, 10) || 1);
                            playHeroLabel.textContent = currentDetailEpNo > 1 ? `Xem tiếp tập ${currentDetailEpNo}` : 'Xem từ tập 1';
                        }
                        if (statusLabel) {
                            statusLabel.textContent = `Đang xem: tập ${activeEpNo}.`;
                        }

                        // Stats row
                        const viewsEl = document.getElementById('asRatingViews');
                        if (viewsEl) viewsEl.textContent = viewsCount;

                        // Thẻ Phần + gợi ý phim
                        renderDetailParts(drama);
                        renderDetailSuggestions();

                        // Reset trạng thái thu gọn tóm tắt
                        const synWrap = document.getElementById('asDetailSynopsis');
                        if (synWrap) synWrap.classList.add('collapsed');
                        const synBtn = document.getElementById('asDetailSynopsisToggle');
                        if (synBtn) synBtn.textContent = 'xem thêm';

                        // Render Tabs Phân Đoạn Tập & Grid
                        renderDetailEpisodeChunks(drama.episodes || [], activeEpNo);

                        // Đồng bộ trạng thái các nút hành động (Yêu thích, Lưu danh sách)
                        syncDetailActionButtons(drama);
                    }

                    // Thu gọn / mở rộng bản tóm tắt
                    function toggleDetailSynopsis() {
                        const el = document.getElementById('asDetailSynopsis');
                        const btn = document.getElementById('asDetailSynopsisToggle');
                        if (!el || !btn) return;
                        const collapsed = el.classList.toggle('collapsed');
                        btn.textContent = collapsed ? 'xem thêm' : 'thu gọn';
                    }

                    // Thẻ "Phần" + meta (Screenshot 1)
                    function renderDetailParts(drama) {
                        const titleEl = document.getElementById('asDetailPartsTitle');
                        const metaEl = document.getElementById('asDetailPartsMeta');
                        const tabsEl = document.getElementById('asDetailPartTabs');
                        const totalEps = drama.totalEpisodes || (drama.episodes ? drama.episodes.length : 1);
                        const partCount = totalEps >= 100 ? 2 : 1;

                        if (titleEl) titleEl.textContent = drama.title;
                        if (metaEl) metaEl.textContent = `${partCount} phần · ${totalEps} tập`;

                        if (tabsEl) {
                            tabsEl.innerHTML = '';
                            const p1 = document.createElement('button');
                            p1.className = 'as-detail-part-tab active';
                            p1.textContent = `Phần 1 · ${totalEps} tập`;
                            tabsEl.appendChild(p1);
                            if (partCount >= 2) {
                                const p2 = document.createElement('button');
                                p2.className = 'as-detail-part-tab';
                                p2.textContent = 'Phần 2 · 0 tập';
                                p2.disabled = true;
                                tabsEl.appendChild(p2);
                            }
                        }
                    }

                    // Hàng "Có thể bạn thích" (Screenshot 3)
                    function renderDetailSuggestions() {
                        const row = document.getElementById('asDetailSuggestRow');
                        const section = document.getElementById('asDetailSuggestSection');
                        if (!row) return;
                        const list = (SUGGEST_DRAMAS || [])
                            .filter(d => d && d.id && (!currentActiveDrama || d.id !== currentActiveDrama.id))
                            .slice(0, 12);

                        if (list.length === 0) {
                            if (section) section.style.display = 'none';
                            return;
                        }
                        if (section) section.style.display = '';
                        row.innerHTML = list.map(d => {
                            const views = (d.stats && d.stats.views) || 0;
                            const likes = (d.stats && d.stats.likes) || 0;
                            const stars = (d.stats && d.stats.stars) || 0;
                            const safeId = String(d.id).replace(/'/g, "\\'");
                            const safeTitle = String(d.title || '').replace(/"/g, '&quot;');
                            return `
                <div class="as-suggest-card" onclick="openDramaDetail('${safeId}')" title="${safeTitle}">
                    <img class="as-suggest-card-img" src="${d.cover || ''}" alt="${safeTitle}" loading="lazy">
                    <div class="as-suggest-card-overlay">
                        <span class="as-suggest-stat" title="Lượt xem">
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                            ${views}
                        </span>
                        <span class="as-suggest-stat" title="Bình luận">
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>
                            ${likes}
                        </span>
                        <span class="as-suggest-stat" title="Đánh giá sao">
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                            ${stars}
                        </span>
                    </div>
                </div>`;
                        }).join('');
                    }

                    // ---- Bình luận sidebar ----
                    // Có sẵn bình luận mẫu để khung bình luận không trống và người dùng
                    // lướt được trong khung (xem .as-sidebar-comments-list).
                    let sidebarComments = [
                        {
                            name: 'Minh Anh',
                            time: '5 phút trước',
                            text: 'Tập này hay quá, nam chính đẹp trai lại còn tốt bụng nữa!'
                        },
                        {
                            name: 'Hoàng Long',
                            time: '12 phút trước',
                            text: 'Cốt truyện cuốn thật sự, vừa xem vừa đoán mãi không ra kết cục.'
                        },
                        {
                            name: 'Thu Hà',
                            time: '35 phút trước',
                            text: 'Phụ đề Tiếng Việt chuẩn quá, đọc không bị lệch với lời thoại.'
                        },
                        {
                            name: 'Quang Hải',
                            time: '1 giờ trước',
                            text: 'Nhạc nền hợp lắm, đoạn cao trào nghe mà nổi hết cả da gà.'
                        },
                        {
                            name: 'Bích Ngọc',
                            time: '2 giờ trước',
                            text: 'Mình xem đi xem lại 3 lần rồi, mỗi lần lại thấy một chi tiết hay.'
                        },
                        {
                            name: 'Đức Trung',
                            time: '3 giờ trước',
                            text: 'Ai chưa xem thì xem đi, đáng để dành thời gian lắm nha.'
                        },
                        {
                            name: 'Thanh Tâm',
                            time: '5 giờ trước',
                            text: 'Nữ chính xinh mà diễn hay, ánh mắt biết nói luôn á.'
                        },
                        {
                            name: 'Văn Kiên',
                            time: 'Hôm qua',
                            text: 'Tập sau ra lúc nào vậy mọi người, hóng quá trời!'
                        }
                    ];

                    function submitSidebarComment() {
                        const input = document.getElementById('asSidebarCommentInput');
                        if (!input) return;
                        const text = input.value.trim();
                        if (!text) return;
                        sidebarComments.unshift({
                            name: 'Bạn',
                            time: 'Vừa xong',
                            text: text.replace(/</g, '&lt;').replace(/>/g, '&gt;')
                        });
                        input.value = '';
                        renderSidebarComments();
                        showToolToast('Đã gửi bình luận');
                    }

                    function renderSidebarComments() {
                        const list = document.getElementById('asSidebarCommentsList');
                        const empty = document.getElementById('asSidebarCommentsEmpty');
                        if (!list) return;
                        if (sidebarComments.length === 0) {
                            list.innerHTML = '';
                            if (empty) empty.style.display = '';
                            return;
                        }
                        if (empty) empty.style.display = 'none';
                        list.innerHTML = sidebarComments.map(c => `
                <div class="as-sidebar-comment-item">
                    <div class="as-sidebar-comment-item-head">
                        <span class="as-sidebar-comment-item-name">${c.name}</span>
                        <span class="as-sidebar-comment-item-time">${c.time}</span>
                    </div>
                    <div class="as-sidebar-comment-item-text">${c.text}</div>
                </div>`).join('');
                    }

                    function renderDetailEpisodeChunks(episodes, activeEpNo = 1) {
                        const chunkTabsWrap = document.getElementById('asDetailChunkTabs');
                        const gridWrap = document.getElementById('asDetailEpGrid');
                        if (!chunkTabsWrap || !gridWrap) return;

                        const CHUNK_SIZE = 30;
                        const totalEps = episodes.length;
                        const chunkCount = Math.ceil(totalEps / CHUNK_SIZE);
                        currentDetailActiveChunk = Math.floor((activeEpNo - 1) / CHUNK_SIZE);

                        // Render Chunk Tabs: "Tập 1 – 30", "Tập 31 – 51"...
                        chunkTabsWrap.innerHTML = '';
                        for (let i = 0; i < chunkCount; i++) {
                            const start = i * CHUNK_SIZE + 1;
                            const end = Math.min((i + 1) * CHUNK_SIZE, totalEps);
                            const btn = document.createElement('button');
                            btn.className = `as-chunk-tab ${i === currentDetailActiveChunk ? 'active' : ''}`;
                            btn.textContent = `Tập ${start} – ${end}`;
                            btn.onclick = () => {
                                currentDetailActiveChunk = i;
                                document.querySelectorAll('.as-chunk-tab').forEach((t, idx) => t.classList.toggle('active', idx === i));
                                renderDetailChunkGrid(episodes, i, CHUNK_SIZE, activeEpNo);
                            };
                            chunkTabsWrap.appendChild(btn);
                        }

                        renderDetailChunkGrid(episodes, currentDetailActiveChunk, CHUNK_SIZE, activeEpNo);
                    }

                    function renderDetailChunkGrid(episodes, chunkIndex, chunkSize, activeEpNo) {
                        const gridWrap = document.getElementById('asDetailEpGrid');
                        if (!gridWrap) return;
                        gridWrap.innerHTML = '';

                        const startIdx = chunkIndex * chunkSize;
                        const endIdx = Math.min((chunkIndex + 1) * chunkSize, episodes.length);

                        for (let i = startIdx; i < endIdx; i++) {
                            const ep = episodes[i];
                            const epNo = ep.no || (i + 1);
                            const btn = document.createElement('button');
                            btn.className = `as-detail-ep-btn as-modal-ep-btn has-sub ${epNo === activeEpNo ? 'active' : ''}`;
                            btn.dataset.ep = epNo;
                            const badgeHtml = '<span class="as-ep-badge">3s</span>';
                            const checkHtml = '<span class="as-ep-check"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span>';
                            btn.innerHTML = `<span class="as-ep-num">${epNo}</span>${checkHtml}${badgeHtml}`;
                            btn.title = `Tập ${epNo}: Đã có Vietsub`;
                            btn.onclick = () => startPlayingFromDetail(epNo);
                            gridWrap.appendChild(btn);
                        }

                        // Đồng bộ trạng thái phụ đề đỏ/xanh ngay lập tức
                        if (currentDetailDrama) {
                            updateReadyEpisodesBadge(currentDetailDrama.id);
                        }
                    }

                    function scrollToDetailEpisodes() {
                        const wrap = document.getElementById('asDetailEpisodesWrap');
                        if (wrap) wrap.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }

                    function getActiveDetailDrama() {
                        if (typeof currentDetailDrama !== 'undefined' && currentDetailDrama && currentDetailDrama.id) return currentDetailDrama;
                        if (typeof currentActiveDrama !== 'undefined' && currentActiveDrama && currentActiveDrama.id) return currentActiveDrama;
                        // Fallback: parse from URL
                        const m = window.location.pathname.match(/\/(?:thong-tin|xem|phim)\/([^/?#]+)/);
                        if (m && m[1]) {
                            const id = m[1];
                            if (typeof PN_DETAIL_CACHE !== 'undefined' && PN_DETAIL_CACHE.has(id)) {
                                return PN_DETAIL_CACHE.get(id);
                            }
                            const titleEl = document.getElementById('asDetailTitle');
                            const posterEl = document.getElementById('asDetailPoster');
                            return {
                                id: id,
                                title: titleEl ? titleEl.textContent : 'Phim Ngắn',
                                cover: posterEl ? posterEl.src : ''
                            };
                        }
                        return null;
                    }

                    function syncDetailActionButtons(drama) {
                        const target = drama || (typeof currentActiveDrama !== 'undefined' && currentActiveDrama && currentActiveDrama.id ? currentActiveDrama : null) || (typeof currentDetailDrama !== 'undefined' && currentDetailDrama && currentDetailDrama.id ? currentDetailDrama : null) || (typeof getActiveDetailDrama === 'function' ? getActiveDetailDrama() : null);
                        if (!target || !target.id) return;
                        const dramaId = String(target.id);
                        const favBtn = document.getElementById('asDetailFavBtn');
                        const plBtn = document.getElementById('asDetailPlaylistBtn');
                        const cinemaFavBtn = document.getElementById('asFavBtn');
                        const mobFavBtn = document.getElementById('asMobileFavBtn');
                        const cinemaSaveBtn = document.getElementById('asSaveBtn');
                        const mobSaveBtn = document.getElementById('asMobileSaveBtn');

                        // Trạng thái Yêu thích
                        const favs = typeof getDramaFavorites === 'function' ? getDramaFavorites() : [];
                        const isFav = favs.some(f => f && String(f.id) === dramaId);

                        if (favBtn) {
                            favBtn.classList.toggle('active', isFav);
                            const svg = favBtn.querySelector('svg');
                            if (svg) {
                                svg.setAttribute('fill', isFav ? '#ef4444' : 'none');
                                svg.setAttribute('stroke', isFav ? '#ef4444' : 'currentColor');
                            }
                        }
                        if (cinemaFavBtn) {
                            cinemaFavBtn.classList.toggle('active', isFav);
                            const cSvg = cinemaFavBtn.querySelector('svg');
                            if (cSvg) {
                                cSvg.setAttribute('fill', isFav ? 'var(--as-lime, #a3e635)' : 'none');
                                cSvg.setAttribute('stroke', isFav ? 'var(--as-lime, #a3e635)' : 'currentColor');
                            }
                        }
                        if (mobFavBtn) {
                            mobFavBtn.classList.toggle('active', isFav);
                            const mSvg = mobFavBtn.querySelector('svg');
                            if (mSvg) {
                                mSvg.setAttribute('fill', isFav ? '#ef4444' : 'none');
                                mSvg.setAttribute('stroke', isFav ? '#ef4444' : 'currentColor');
                            }
                            const mobLabel = document.getElementById('asMobileFavLabel');
                            if (mobLabel) mobLabel.textContent = isFav ? 'Đã thích' : 'Thích';
                        }
                        const menuLabel = document.getElementById('asMenuFavLabel');
                        if (menuLabel) menuLabel.textContent = isFav ? 'Bỏ thích phim này' : 'Thích phim này';

                        // Trạng thái Danh sách phát
                        let isPl = false;
                        if (typeof playlistService !== 'undefined') {
                            const allPls = playlistService.getAll() || [];
                            isPl = allPls.some(p => p && Array.isArray(p.movies) && p.movies.some(m => String(m.slug || m.id) === dramaId));
                        }
                        if (!isPl) {
                            const pls = typeof getDramaPlaylists === 'function' ? getDramaPlaylists() : [];
                            isPl = pls.some(p => p && String(p.id) === dramaId);
                        }

                        if (plBtn) {
                            plBtn.classList.toggle('active', isPl);
                            const svg = plBtn.querySelector('svg');
                            if (svg) {
                                svg.setAttribute('fill', isPl ? 'var(--as-lime, #a3e635)' : 'none');
                                svg.setAttribute('stroke', isPl ? 'var(--as-lime, #a3e635)' : 'currentColor');
                            }
                        }
                        if (cinemaSaveBtn) {
                            cinemaSaveBtn.classList.toggle('active', isPl);
                            const svg = cinemaSaveBtn.querySelector('svg');
                            if (svg) {
                                svg.setAttribute('fill', isPl ? 'var(--as-lime, #a3e635)' : 'none');
                                svg.setAttribute('stroke', isPl ? 'var(--as-lime, #a3e635)' : 'currentColor');
                            }
                        }
                        if (mobSaveBtn) {
                            mobSaveBtn.classList.toggle('active', isPl);
                            const svg = mobSaveBtn.querySelector('svg');
                            if (svg) {
                                svg.setAttribute('fill', isPl ? 'var(--as-lime, #a3e635)' : 'none');
                                svg.setAttribute('stroke', isPl ? 'var(--as-lime, #a3e635)' : 'currentColor');
                            }
                            const mobSaveLabel = mobSaveBtn.querySelector('.as-mobile-action-label');
                            if (mobSaveLabel) mobSaveLabel.textContent = isPl ? 'Đã lưu' : 'Lưu';
                        }
                    }

                    function toggleDetailBookmark(evt) {
                        if (evt && typeof evt.stopPropagation === 'function') evt.stopPropagation();
                        const drama = getActiveDetailDrama();
                        if (!drama || !drama.id) {
                            showToolToast('Không thể xác định thông tin phim');
                            return;
                        }
                        const dramaId = String(drama.id);
                        let favs = typeof getDramaFavorites === 'function' ? getDramaFavorites() : [];
                        const idx = favs.findIndex(f => f && String(f.id) === dramaId);
                        let isAdded = false;

                        if (idx === -1) {
                            favs.unshift({
                                id: dramaId,
                                title: drama.title || '',
                                cover: drama.cover || '',
                                epNo: drama.epNo || (typeof currentDetailEpNo !== 'undefined' ? currentDetailEpNo : 1),
                                totalEpisodes: drama.totalEpisodes || (drama.episodes ? drama.episodes.length : 60),
                                timestamp: Date.now()
                            });
                            isAdded = true;
                        } else {
                            favs.splice(idx, 1);
                            isAdded = false;
                        }

                        try { localStorage.setItem('aphim_pn_favorites', JSON.stringify(favs)); } catch (e) { }
                        if (window._pnMongoLibrary) window._pnMongoLibrary.favorites = favs;

                        const btn = document.getElementById('asDetailFavBtn');
                        if (btn) {
                            btn.classList.toggle('active', isAdded);
                            const svg = btn.querySelector('svg');
                            if (svg) {
                                svg.setAttribute('fill', isAdded ? '#ef4444' : 'none');
                                svg.setAttribute('stroke', isAdded ? '#ef4444' : 'currentColor');
                            }
                        }

                        // Đồng bộ nút rạp chiếu nếu có
                        const cinemaFavBtn = document.getElementById('asFavBtn');
                        if (cinemaFavBtn) {
                            cinemaFavBtn.classList.toggle('active', isAdded);
                            const cSvg = cinemaFavBtn.querySelector('svg');
                            if (cSvg) cSvg.setAttribute('fill', isAdded ? 'var(--as-lime)' : 'none');
                        }

                        showToolToast(isAdded ? 'Đã thêm vào danh sách yêu thích' : 'Đã bỏ yêu thích');

                        // Lưu backend nếu đăng nhập
                        try {
                            const token = localStorage.getItem('cinestream_token');
                            const headers = { 'Content-Type': 'application/json' };
                            if (token) headers['Authorization'] = 'Bearer ' + token;
                            fetch('/phim-ngan/api/favorite-toggle', {
                                method: 'POST',
                                headers: headers,
                                body: JSON.stringify({
                                    id: dramaId,
                                    title: drama.title || '',
                                    cover: drama.cover || '',
                                    epNo: drama.epNo || (typeof currentDetailEpNo !== 'undefined' ? currentDetailEpNo : 1),
                                    totalEpisodes: drama.totalEpisodes || (drama.episodes ? drama.episodes.length : 60)
                                })
                            }).catch(() => { });
                        } catch (e) { }

                        if (typeof currentLibraryTab !== 'undefined' && currentLibraryTab === 'fav' && typeof renderLibraryGridDirect === 'function') {
                            renderLibraryGridDirect('fav');
                        }
                    }

                    function toggleDetailSavePlaylist(evt) {
                        if (evt && typeof evt.stopPropagation === 'function') evt.stopPropagation();
                        const drama = getActiveDetailDrama();
                        if (!drama || !drama.id) {
                            showToolToast('Không thể xác định thông tin phim');
                            return;
                        }

                        const movieObj = {
                            slug: String(drama.id),
                            id: String(drama.id),
                            name: drama.title || 'Phim ngắn',
                            title: drama.title || 'Phim ngắn',
                            thumb_url: drama.cover || '',
                            poster: drama.cover || '',
                            cover: drama.cover || '',
                            year: drama.totalEpisodes ? `${drama.totalEpisodes} Tập` : 'Phim ngắn',
                            isDrama: true
                        };

                        if (typeof window.openPlaylistModal === 'function') {
                            window.openPlaylistModal(movieObj);
                            return;
                        }

                        if (typeof window.openCreatePlaylistModalStandalone === 'function') {
                            window.openCreatePlaylistModalStandalone();
                            return;
                        }

                        showToolToast('Đang mở danh sách phát...');
                    }

                    function handleDetailDownloadClick(evt) {
                        if (evt && typeof evt.stopPropagation === 'function') evt.stopPropagation();
                        const drama = getActiveDetailDrama();
                        const title = drama ? (drama.title || 'Phim') : 'Phim';
                        showToolToast(`Tính năng tải ngoại tuyến tập phim đang được đồng bộ cho "${title}"`);
                    }

                    function shareCurrentDrama(evt) {
                        if (evt && typeof evt.stopPropagation === 'function') evt.stopPropagation();
                        const drama = getActiveDetailDrama();
                        const title = (drama && drama.title) || document.title || 'APhim Phim Ngắn';
                        const url = window.location.href;

                        const shareBtn = document.getElementById('asDetailShareBtn');
                        if (shareBtn) {
                            shareBtn.style.transform = 'scale(1.15)';
                            setTimeout(() => { shareBtn.style.transform = ''; }, 250);
                        }

                        // Sao chép clipboard
                        function fallbackCopy(text) {
                            try {
                                const ta = document.createElement('textarea');
                                ta.value = text;
                                ta.style.position = 'fixed';
                                ta.style.opacity = '0';
                                document.body.appendChild(ta);
                                ta.select();
                                document.execCommand('copy');
                                document.body.removeChild(ta);
                                showToolToast('Đã sao chép liên kết phim vào clipboard!');
                            } catch (e) {
                                showToolToast('Không thể sao chép liên kết!');
                            }
                        }

                        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                            navigator.clipboard.writeText(url).then(() => {
                                showToolToast('Đã sao chép liên kết phim vào clipboard!');
                            }).catch(() => {
                                fallbackCopy(url);
                            });
                        } else {
                            fallbackCopy(url);
                        }

                        // Mở native share trên thiết bị di động
                        const isMobileDevice = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
                        if (isMobileDevice && navigator.share) {
                            navigator.share({
                                title: title,
                                text: (drama && drama.intro) || 'Xem phim ngắn đỉnh cao trên APhim!',
                                url: url
                            }).catch(() => { });
                        }
                    }

                    // Đánh giá sao, Quick Tags & Gửi nhận xét trực quan
                    function rateStar(star) {
                        selectedStarScore = star;
                        document.querySelectorAll('#asStarsPicker .as-star-btn').forEach(btn => {
                            const val = parseInt(btn.dataset.star, 10);
                            btn.classList.toggle('active', val <= star);
                        });
                        const hintEl = document.getElementById('asStarHint');
                        const hints = [
                            '👎 1 sao - Cốt truyện chưa hợp gu',
                            '😐 2 sao - Bình thường, chưa nhiều điểm nhấn',
                            '👌 3 sao - Tạm ổn, giải trí xem lúc rảnh!',
                            '✨ 4 sao - Phim rất hay, kịch bản & diễn xuất tốt!',
                            '🌟 5 sao - Cực phẩm kịch tính, xem cuốn từ đầu đến cuối!'
                        ];
                        if (hintEl) hintEl.textContent = hints[star - 1] || 'Chạm vào sao để đánh giá';
                    }

                    function appendQuickTag(tagText) {
                        const input = document.getElementById('asReviewInput');
                        if (!input) return;
                        if (!input.value.includes(tagText.trim())) {
                            input.value = (input.value.trim() ? input.value.trim() + ' ' : '') + tagText;
                        }
                        input.focus();
                        updateCharCount();
                    }

                    function updateCharCount() {
                        const input = document.getElementById('asReviewInput');
                        const counter = document.getElementById('asCharCount');
                        if (!input || !counter) return;
                        const len = input.value.length;
                        const isValid = len >= 10;
                        counter.classList.toggle('valid', isValid);
                        counter.textContent = `${len}/500 ký tự • ${!isValid ? `cần thêm ít nhất ${10 - len} ký tự` : 'đủ điều kiện gửi'}`;
                    }

                    function submitDramaReview() {
                        const input = document.getElementById('asReviewInput');
                        if (!input) return;
                        const val = input.value.trim();
                        if (val.length < 10) {
                            if (typeof showToolToast === 'function') {
                                showToolToast('Vui lòng nhập tối thiểu 10 ký tự cảm nhận!');
                            } else if (typeof window.showToast === 'function') {
                                window.showToast('Vui lòng nhập tối thiểu 10 ký tự cảm nhận!', 'warning');
                            }
                            input.focus();
                            return;
                        }

                        const starsCount = selectedStarScore || 5;
                        const starStr = '★'.repeat(starsCount) + '☆'.repeat(5 - starsCount);
                        const reviewsList = document.getElementById('asReviewsList');
                        const totalBadge = document.getElementById('asReviewTotalBadge');
                        const countEl = document.getElementById('asRatingCount');

                        if (reviewsList) {
                            const emptyEl = document.getElementById('asReviewsEmpty');
                            if (emptyEl) emptyEl.style.display = 'none';
                            const newCard = document.createElement('div');
                            newCard.className = 'as-review-card';
                            newCard.style.animation = 'asFadeIn 0.35s ease';
                            newCard.innerHTML = `
                    <div class="as-review-avatar" style="background:linear-gradient(135deg, #10b981, #059669);">B</div>
                    <div class="as-review-content">
                        <div class="as-review-top">
                            <div class="as-review-user-wrap">
                                <span class="as-review-username">Bạn</span>
                                <span class="as-review-badge-vip" style="background:linear-gradient(135deg, #3b82f6, #1d4ed8); color:#fff;">Vừa xong</span>
                            </div>
                            <span class="as-review-time">Vài giây trước</span>
                        </div>
                        <div class="as-review-stars">${starStr}</div>
                        <p class="as-review-text">${val.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>
                        <div class="as-review-actions-bar">
                            <button type="button" class="as-review-like-btn" onclick="toggleReviewLike(this, 1)">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>
                                <span>1</span>
                            </button>
                        </div>
                    </div>
                `;
                            reviewsList.insertBefore(newCard, reviewsList.firstChild);
                        }

                        if (totalBadge) {
                            const cur = parseInt(totalBadge.textContent, 10) || 0;
                            totalBadge.textContent = cur + 1;
                            totalBadge.style.display = 'inline-block';
                        }
                        if (countEl) {
                            const cur = parseInt(countEl.textContent, 10) || 0;
                            countEl.textContent = cur + 1;
                        }

                        input.value = '';
                        updateCharCount();
                        if (typeof showToolToast === 'function') {
                            showToolToast('Đã gửi nhận xét thành công! Cảm ơn bạn.');
                        } else if (typeof window.showToast === 'function') {
                            window.showToast('Đã gửi nhận xét thành công! Cảm ơn bạn.', 'success');
                        }
                    }

                    function toggleReviewLike(btn, initialCount = 0) {
                        const isLiked = btn.classList.toggle('liked');
                        const span = btn.querySelector('span');
                        if (span) {
                            let cur = parseInt(span.textContent, 10) || initialCount;
                            span.textContent = isLiked ? (cur + 1) : Math.max(0, cur - 1);
                        }
                    }

                    function setReviewFilter(btn) {
                        document.querySelectorAll('.as-review-filter-btn').forEach(b => b.classList.remove('active'));
                        btn.classList.add('active');
                        if (typeof showToolToast === 'function') {
                            showToolToast(`Đang lọc: ${btn.textContent.trim()}`);
                        }
                    }

                    // =======================================================
                    // 🎬 6. CINEMA THEATER PLAYER LOGIC (SCREENSHOT 3 & 4)
                    // =======================================================
                    let cinemaCurrentSpeedIdx = 1;
                    const PLAYBACK_SPEEDS = [0.75, 1, 1.25, 1.5, 2];
                    let cinemaOriginPath = '';
                    let cinemaOriginView = 'detail';

                    /* =======================================================
                       Ẩn TOÀN BỘ view phim ngắn (trang chủ, đề xuất, tìm kiếm, thư viện, chi tiết)
                       để không có nội dung nào lộ ra sau khi mở trình phát.
                       ======================================================= */
                    function hideAllPhimNganViews() {
                        document.body.classList.remove('page-recommend-mode');
                        /* Đóng nốt sheet chọn tập/bình luận để không còn lớp che sau khi
                           mở rạp chiếu hoặc chuyển view */
                        if (typeof closeRecEpisodeDrawer === 'function') closeRecEpisodeDrawer();
                        const ids = ['asMainHub', 'asRecommendView', 'asSearchView', 'asLibraryView', 'asDramaDetailView'];
                        ids.forEach(id => {
                            const el = document.getElementById(id);
                            if (el) el.style.setProperty('display', 'none', 'important');
                        });
                        const recVideo = document.getElementById('asRecVideoElement');
                        if (recVideo) recVideo.pause();
                    }

                    /* Khôi phục view đúng theo trạng thái hiện tại của trang */
                    function restorePhimNganView() {
                        if (_isShowingPhimNganView) return;
                        const path = window.location.pathname || '';
                        if (path.includes('/xem/') || path.includes('/thong-tin/')) {
                            // Đang ở trang xem/chi tiết -> hiện lại trang chi tiết và render đúng dữ liệu
                            const dramaMatch = path.match(/\/(?:xem|thong-tin)\/([^\/?#]+)/);
                            const did = (currentActiveDrama && currentActiveDrama.id) || (currentDetailDrama && currentDetailDrama.id) || (dramaMatch ? dramaMatch[1] : '');
                            if (did) {
                                switchToDetailView(did, { isPopState: true });
                                if (currentActiveDrama && String(currentActiveDrama.id) === String(did)) {
                                    if (typeof renderDramaDetailView === 'function') {
                                        renderDramaDetailView(currentActiveDrama, currentActiveEpIdx + 1);
                                    }
                                } else if (typeof openDramaDetail === 'function') {
                                    openDramaDetail(did, 1, { isPopState: true });
                                }
                            } else {
                                showPhimNganView('home');
                            }
                            return;
                        }
                        if (path.endsWith('/de-xuat')) { showPhimNganView('recommend'); return; }
                        if (path.endsWith('/tim-kiem')) { showPhimNganView('search'); return; }
                        if (path.endsWith('/thu-vien')) { showPhimNganView('library'); return; }
                        showPhimNganView('home');
                    }

                    function startPlayingFromDetail(epNo = 1, seekTime = 0) {
                        const modal = document.getElementById('asTheaterModal');
                        if (!modal || !currentActiveDrama) return;

                        // Nếu chưa có seekTime, tự động tra cứu tiến trình đã lưu trước đó của phim này
                        if (seekTime <= 0 && typeof getSavedProgressForDrama === 'function') {
                            const saved = getSavedProgressForDrama(currentActiveDrama.id);
                            if (saved && saved.epNo === epNo && saved.currentTime > 0) {
                                seekTime = saved.currentTime;
                            }
                        }

                        /* Rạp chiếu là lớp trên cùng: đóng nếu đang mở sheet chọn tập/bình luận
                           (tránh khi quay về chi tiết sheet còn active và chặn toàn trang) */
                        if (typeof closeRecEpisodeDrawer === 'function') closeRecEpisodeDrawer();

                        // Ghi nhớ đích gốc nơi người dùng đã đứng trước khi vào xem phim
                        const curPath = window.location.pathname;
                        if (!curPath.includes('/xem/')) {
                            cinemaOriginPath = curPath + (window.location.search || '');
                            if (curPath.endsWith('/de-xuat')) {
                                cinemaOriginView = 'recommend';
                            } else if (curPath.includes('/thong-tin/')) {
                                cinemaOriginView = 'detail';
                            } else if (curPath.endsWith('/tim-kiem')) {
                                cinemaOriginView = 'search';
                            } else if (curPath.endsWith('/thu-vien')) {
                                cinemaOriginView = 'library';
                            } else if (curPath.endsWith('/phim-ngan') || curPath === '/') {
                                cinemaOriginView = 'home';
                            } else {
                                cinemaOriginView = 'detail';
                            }
                        }

                        // Tắt hoàn toàn mini player trước khi mở rạp chiếu lớn
                        if (typeof dismissMiniPlayerForNewWatch === 'function') {
                            dismissMiniPlayerForNewWatch();
                        }

                        // Đảm bảo video + phụ đề nằm chắc chắn trong rạp chiếu lớn
                        const video = document.getElementById('asVideoEl');
                        const stage = document.getElementById('asVideoStage');
                        const vBox = stage && stage.querySelector('.as-cinema-video-box');
                        if (vBox && video && video.parentElement !== vBox) {
                            vBox.appendChild(video);
                            const overlay = document.getElementById('asSubOverlay');
                            if (overlay) vBox.appendChild(overlay);
                        }

                        // Luôn bật âm thanh khi user mở xem phim
                        if (video) {
                            video.muted = false;
                            if (typeof video.volume === 'number' && video.volume <= 0.05) video.volume = 1;
                            if (typeof updateVolumeIcon === 'function') updateVolumeIcon();
                            if (typeof syncVolumeSlider === 'function') syncVolumeSlider();
                        }

                        // Ẩn mọi view phim ngắn phía sau để không bị trang Đề xuất lộ ra
                        hideAllPhimNganViews();

                        // Hiển thị rạp chiếu toàn màn hình
                        if (modal) {
                            modal.classList.add('active');
                            modal.classList.remove('sidebar-hidden');
                            modal.style.setProperty('display', 'flex', 'important');
                            modal.style.setProperty('visibility', 'visible', 'important');
                            modal.style.setProperty('pointer-events', 'auto', 'important');
                            modal.style.setProperty('z-index', '100000', 'important');
                        }
                        document.body.classList.add('as-cinema-open', 'theater-mode-active', 'page-player-mode');
                        document.body.classList.remove('page-detail-mode', 'page-recommend-mode');
                        document.body.style.overflow = 'hidden';

                        // Ambient Blur Background (Hình 4)
                        const ambientBg = document.getElementById('asAmbientBg');
                        if (ambientBg && currentActiveDrama.cover) {
                            ambientBg.style.backgroundImage = `url('${currentActiveDrama.cover}')`;
                        }

                        // Fill Sidebar Data (Hình 3)
                        const sidebarTitle = document.getElementById('asSidebarTitle');
                        const sidebarDesc = document.getElementById('asSidebarDesc');
                        if (sidebarTitle) sidebarTitle.textContent = currentActiveDrama.title;
                        if (sidebarDesc) sidebarDesc.textContent = currentActiveDrama.intro || 'Arthur bị mắc kẹt trong trò chơi hôn lễ chết chóc...';

                        // Đẩy URL sang trang xem /phim-ngan/xem/:id?ep=N vào history nếu chưa phải URL xem
                        try {
                            if (!window.location.pathname.includes('/xem/')) {
                                window.history.pushState({ view: 'player', dramaId: currentActiveDrama.id, ep: epNo }, '', `/phim-ngan/xem/${currentActiveDrama.id}?ep=${epNo}`);
                            }
                        } catch (e) { }

                        loadAndPlayDrama(currentActiveDrama, epNo, seekTime);
                    }

                    function backFromCinemaToDetail(forceStop = false) {
                        const video = document.getElementById('asVideoEl');
                        const modal = document.getElementById('asTheaterModal');
                        // 🌟 Lưu lại mốc thời gian xem phim ngay khi rời rạp chiếu
                        if (currentActiveDrama && video && video.currentTime > 0) {
                            const curEp = (currentActiveDrama.episodes && currentActiveDrama.episodes[currentActiveEpIdx]) ? (currentActiveDrama.episodes[currentActiveEpIdx].no || (currentActiveEpIdx + 1)) : 1;
                            saveContinueState(currentActiveDrama, curEp, video.currentTime, video.duration, true);
                        }

                        // Nếu không ép dừng (forceStop !== true) và phim đang phát:
                        // Tự động thu nhỏ sang chế độ Mini Player ở góc dưới
                        if (forceStop !== true && currentActiveDrama && video && (video.src || video._hlsInstance) && !video.paused) {
                            startMiniPlayer();
                            return;
                        }

                        // Người dùng bấm đóng rạp hoặc video đang tạm dừng: DỪNG TRIỆT ĐỂ toàn bộ phim và âm thanh
                        stopCinemaPlayback({ keepMini: false });

                        closeMobileCinemaSheet();
                        cleanupTheaterFs();
                        if (typeof closeToolPop === 'function') closeToolPop();
                        if (typeof mobileActionsHideTimer !== 'undefined' && mobileActionsHideTimer) {
                            clearTimeout(mobileActionsHideTimer);
                            mobileActionsHideTimer = null;
                        }
                        const mActions = document.getElementById('asMobileCinemaActions');
                        if (mActions) mActions.classList.remove('is-hidden');

                        // Cưỡng chế ẩn rạp chiếu và tắt chặn tương tác chuột/chạm
                        if (modal) {
                            modal.classList.remove('active', 'mobile-fs', 'cinema-fs');
                            modal.style.setProperty('display', 'none', 'important');
                            modal.style.setProperty('visibility', 'hidden', 'important');
                            modal.style.setProperty('pointer-events', 'none', 'important');
                            modal.style.setProperty('z-index', '-1', 'important');
                        }
                        document.body.classList.remove('as-cinema-open', 'theater-mode-active', 'page-player-mode', 'as-theater-fullscreen-active', 'page-recommend-mode');
                        document.documentElement.classList.remove('as-cinema-open', 'theater-mode-active');
                        document.body.style.overflow = '';
                        document.body.style.height = '';
                        document.body.style.touchAction = '';
                        document.body.style.position = '';
                        document.documentElement.style.overflow = '';
                        document.documentElement.style.height = '';

                        // Đảm bảo đóng sạch các backdrop che toàn màn hình
                        const mBackdrop = document.getElementById('asMobileSheetBackdrop');
                        if (mBackdrop) {
                            mBackdrop.classList.remove('active');
                            mBackdrop.style.pointerEvents = 'none';
                            mBackdrop.style.display = 'none';
                        }
                        const rBackdrop = document.getElementById('asRecSheetBackdrop');
                        if (rBackdrop) {
                            rBackdrop.classList.remove('active');
                            rBackdrop.style.pointerEvents = 'none';
                            rBackdrop.style.display = 'none';
                        }

                        // ĐIỀU HƯỚNG QUAY VỀ ĐÚNG ĐÍCH BAN ĐẦU MÀ USER ĐÃ ĐỨNG
                        // Dừng và ngắt âm thanh triệt để mọi video nền (Đề xuất / Reels)
                        const recVideo = document.getElementById('asRecVideoElement');
                        if (recVideo) {
                            try {
                                recVideo.pause();
                                recVideo.muted = true;
                            } catch (e) { }
                        }
                        if (typeof recSubPoller !== 'undefined' && recSubPoller) {
                            try { clearInterval(recSubPoller); } catch (e) { }
                            recSubPoller = null;
                        }
                        if (typeof window._asReelsAutoplayCleanup === 'function') {
                            try { window._asReelsAutoplayCleanup(); } catch (e) { }
                            window._asReelsAutoplayCleanup = null;
                        }

                        // ĐIỀU HƯỚNG QUAY VỀ:
                        if (cinemaOriginView === 'search' || (cinemaOriginPath && cinemaOriginPath.includes('/tim-kiem'))) {
                            const detailView = document.getElementById('asDramaDetailView');
                            if (detailView) detailView.style.display = 'none';
                            showPhimNganView('search');
                            try {
                                window.history.pushState({ view: 'search' }, '', cinemaOriginPath || '/phim-ngan/tim-kiem');
                            } catch (e) { }
                        } else if (cinemaOriginView === 'library' || (cinemaOriginPath && cinemaOriginPath.includes('/thu-vien'))) {
                            const detailView = document.getElementById('asDramaDetailView');
                            if (detailView) detailView.style.display = 'none';
                            showPhimNganView('library');
                            try {
                                window.history.pushState({ view: 'library' }, '', cinemaOriginPath || '/phim-ngan/thu-vien');
                            } catch (e) { }
                        } else if (cinemaOriginView === 'home' && (!cinemaOriginPath || cinemaOriginPath === '/phim-ngan')) {
                            const detailView = document.getElementById('asDramaDetailView');
                            if (detailView) detailView.style.display = 'none';
                            showPhimNganView('home');
                            try {
                                window.history.pushState({ view: 'home' }, '', '/phim-ngan');
                            } catch (e) { }
                        } else if (currentActiveDrama && currentActiveDrama.id) {
                            // Mặc định: Quay về trang Thông tin chi tiết của CHÍNH PHIM ĐÓ
                            switchToDetailView(currentActiveDrama.id);
                            currentDetailDrama = currentActiveDrama;
                            if (typeof renderDramaDetailView === 'function') {
                                renderDramaDetailView(currentActiveDrama, currentActiveEpIdx + 1);
                            }
                            try {
                                window.history.pushState({ view: 'detail', dramaId: currentActiveDrama.id }, '', `/phim-ngan/thong-tin/${currentActiveDrama.id}`);
                            } catch (e) { }
                        } else if (cinemaOriginView === 'recommend' || (cinemaOriginPath && cinemaOriginPath.includes('/de-xuat'))) {
                            const detailView = document.getElementById('asDramaDetailView');
                            if (detailView) detailView.style.display = 'none';
                            showPhimNganView('recommend');
                            try {
                                window.history.pushState({ view: 'recommend' }, '', '/phim-ngan/de-xuat');
                            } catch (e) { }
                            if (recVideo) {
                                try { recVideo.pause(); recVideo.muted = true; } catch (e) { }
                            }
                        } else {
                            const targetDrama = currentActiveDrama || currentDetailDrama;
                            if (targetDrama && targetDrama.id) {
                                switchToDetailView(targetDrama.id);
                                currentDetailDrama = targetDrama;
                                if (typeof renderDramaDetailView === 'function') {
                                    renderDramaDetailView(targetDrama, (typeof currentActiveEpIdx !== 'undefined' && currentActiveEpIdx >= 0 ? currentActiveEpIdx + 1 : 1));
                                }
                                try {
                                    window.history.pushState({ view: 'detail', dramaId: targetDrama.id }, '', `/phim-ngan/thong-tin/${targetDrama.id}`);
                                } catch (e) { }
                            } else {
                                const m = window.location.pathname.match(/\/phim-ngan\/(?:xem|phim|thong-tin)\/([^\/?#]+)/);
                                if (m && m[1]) {
                                    window.location.href = `/phim-ngan/thong-tin/${m[1]}`;
                                } else {
                                    showPhimNganView('home');
                                    try {
                                        window.history.pushState({ view: 'home' }, '', '/phim-ngan');
                                    } catch (e) { }
                                }
                            }
                        }
                    }

                    // Mở/Thu gọn Sidebar (Chuyển đổi giữa Hình 3 và Hình 4)
                    function toggleCinemaSidebar() {
                        const modal = document.getElementById('asTheaterModal');
                        const toggleBtn = document.getElementById('asSidebarToggleBtn');
                        const restoreBtn = document.getElementById('asSidebarRestoreBtn');
                        if (!modal) return;
                        const isHidden = modal.classList.toggle('sidebar-hidden');
                        if (toggleBtn) toggleBtn.classList.toggle('active', !isHidden);
                        // Khi sidebar ẩn: hiện nút khôi phục ở góc phải trên cùng để user bấm mở lại
                        if (restoreBtn) restoreBtn.style.display = isHidden ? 'inline-flex' : 'none';
                    }

                    // Mở rộng / Thu gọn tóm tắt phim trong sidebar (/phim-ngan/xem)
                    function toggleSidebarDesc() {
                        const desc = document.getElementById('asSidebarDesc');
                        const link = document.getElementById('asSidebarMoreLink') || document.querySelector('.as-sidebar-more-link');
                        if (!desc) return;
                        const isExp = desc.classList.toggle('expanded');
                        if (link) link.textContent = isExp ? 'thu gọn' : 'xem thêm';
                    }

                    // =======================================================
                    // 🎞 MINI PLAYER: phim tiếp tục phát ở góc dưới khi thoát
                    // =======================================================
                    let miniPlayerActive = false;
                    let miniProgressTimer = null;
                    let miniPlayerDraggedJustNow = false;
                    const MINI_STORAGE_KEY = 'aphim_pn_mini_state';
                    const MINI_POS_STORAGE_KEY = 'aphim_pn_mini_pos';

                    function saveMiniPlayerPosition(left, top) {
                        try {
                            const payload = {
                                left: Math.round(left),
                                top: Math.round(top),
                                vw: window.innerWidth,
                                vh: window.innerHeight
                            };
                            localStorage.setItem(MINI_POS_STORAGE_KEY, JSON.stringify(payload));
                        } catch (e) { }
                    }

                    function resetMiniPlayerDefaultPosition() {
                        const mini = document.getElementById('asMiniPlayer');
                        if (!mini) return;
                        mini.style.removeProperty('left');
                        mini.style.removeProperty('top');
                        mini.style.removeProperty('right');
                        mini.style.removeProperty('bottom');
                        if (window.innerWidth <= 1023) {
                            mini.style.setProperty('bottom', 'calc(92px + env(safe-area-inset-bottom, 0px))', 'important');
                            mini.style.setProperty('right', '14px', 'important');
                        } else {
                            mini.style.setProperty('bottom', '32px', 'important');
                            mini.style.setProperty('right', '28px', 'important');
                        }
                    }

                    function applySavedMiniPlayerPosition() {
                        const mini = document.getElementById('asMiniPlayer');
                        if (!mini) return;
                        try {
                            const raw = localStorage.getItem(MINI_POS_STORAGE_KEY);
                            if (raw) {
                                const pos = JSON.parse(raw);
                                if (pos && typeof pos.left === 'number' && typeof pos.top === 'number') {
                                    const curW = mini.offsetWidth || (window.innerWidth <= 768 ? 320 : 360);
                                    const curH = mini.offsetHeight || 96;
                                    const snapMargin = (window.innerWidth <= 768) ? 12 : 18;
                                    const headerSafe = 68;
                                    const dockHeight = (window.innerWidth <= 1023) ? 96 : 32;
                                    const maxSafeY = Math.max(headerSafe, window.innerHeight - dockHeight - curH);

                                    const left = Math.max(snapMargin, Math.min(pos.left, window.innerWidth - curW - snapMargin));
                                    const top = Math.max(headerSafe, Math.min(pos.top, maxSafeY));

                                    mini.style.setProperty('left', left + 'px', 'important');
                                    mini.style.setProperty('top', top + 'px', 'important');
                                    mini.style.setProperty('right', 'auto', 'important');
                                    mini.style.setProperty('bottom', 'auto', 'important');
                                    return;
                                }
                            }
                        } catch (e) { }
                        resetMiniPlayerDefaultPosition();
                    }

                    function initMiniPlayerDrag() {
                        const dragSize = { w: 0, h: 0 };
                        const mini = document.getElementById('asMiniPlayer');
                        if (!mini || mini._dragInitialized) return;
                        mini._dragInitialized = true;

                        let startX = 0, startY = 0;
                        let origX = 0, origY = 0;
                        let currX = 0, currY = 0;
                        let isDragging = false;
                        let activePointerId = null;
                        let rafId = null;

                        const updatePosition = () => {
                            if (!isDragging || !mini) return;
                            mini.style.setProperty('left', currX + 'px', 'important');
                            mini.style.setProperty('top', currY + 'px', 'important');
                            mini.style.setProperty('right', 'auto', 'important');
                            mini.style.setProperty('bottom', 'auto', 'important');
                            rafId = null;
                        };

                        const onPointerMove = (moveEvt) => {
                            if (moveEvt.pointerId !== activePointerId) return;
                            const dx = moveEvt.clientX - startX;
                            const dy = moveEvt.clientY - startY;

                            if (!isDragging) {
                                if (Math.hypot(dx, dy) > 5) {
                                    isDragging = true;
                                    miniPlayerDraggedJustNow = true;
                                    mini.classList.remove('as-mini-snapping');
                                    mini.classList.add('as-mini-dragging');
                                }
                            }

                            if (isDragging) {
                                if (moveEvt.cancelable) moveEvt.preventDefault();
                                const curW = dragSize.w || (window.innerWidth <= 768 ? 320 : 360);
                                const curH = dragSize.h || 96;
                                const minX = 4;
                                const maxX = Math.max(4, window.innerWidth - curW - 4);
                                const minY = 64;
                                const dockHeight = (window.innerWidth <= 1023) ? 96 : 32;
                                const maxY = Math.max(minY, window.innerHeight - dockHeight - curH);

                                currX = Math.max(minX, Math.min(origX + dx, maxX));
                                currY = Math.max(minY, Math.min(origY + dy, maxY));

                                if (!rafId) {
                                    rafId = requestAnimationFrame(updatePosition);
                                }
                            }
                        };

                        const onPointerUp = (upEvt) => {
                            if (upEvt.pointerId !== activePointerId) return;
                            window.removeEventListener('pointermove', onPointerMove);
                            window.removeEventListener('pointerup', onPointerUp);
                            window.removeEventListener('pointercancel', onPointerUp);

                            if (rafId) {
                                cancelAnimationFrame(rafId);
                                rafId = null;
                            }

                            try {
                                mini.releasePointerCapture(activePointerId);
                            } catch (err) { }

                            if (isDragging) {
                                mini.classList.remove('as-mini-dragging');

                                // 🧲 MAGNETIC SNAP TO EDGE (Tự động hít mép trái hoặc phải siêu mượt chuẩn iOS/TikTok)
                                const curW = dragSize.w || (window.innerWidth <= 768 ? 320 : 360);
                                const curH = dragSize.h || 96;
                                const snapMargin = (window.innerWidth <= 768) ? 12 : 18;
                                const headerSafe = 68;
                                const dockHeight = (window.innerWidth <= 1023) ? 96 : 32;
                                const maxSafeY = Math.max(headerSafe, window.innerHeight - dockHeight - curH);

                                // Hít về mép gần nhất
                                const centerX = currX + curW / 2;
                                const snapX = (centerX < window.innerWidth / 2) ? snapMargin : (window.innerWidth - curW - snapMargin);
                                const snapY = Math.max(headerSafe, Math.min(currY, maxSafeY));

                                mini.classList.add('as-mini-snapping');
                                mini.style.setProperty('left', snapX + 'px', 'important');
                                mini.style.setProperty('top', snapY + 'px', 'important');
                                mini.style.setProperty('right', 'auto', 'important');
                                mini.style.setProperty('bottom', 'auto', 'important');

                                saveMiniPlayerPosition(snapX, snapY);

                                setTimeout(() => {
                                    mini.classList.remove('as-mini-snapping');
                                }, 380);

                                miniPlayerDraggedJustNow = true;
                                setTimeout(() => {
                                    miniPlayerDraggedJustNow = false;
                                }, 350);
                            } else {
                                miniPlayerDraggedJustNow = false;
                                // Nếu người dùng chỉ click/chạm vào Mini Player mà không kéo -> Mở rộng rạp chiếu ngay!
                                if (upEvt && upEvt.target && !upEvt.target.closest('button, .as-mini-btn, .as-mini-close, .as-miniplayer-bar, input')) {
                                    expandMiniPlayer();
                                }
                            }
                            isDragging = false;
                            activePointerId = null;
                        };

                        mini.addEventListener('pointerdown', (e) => {
                            // Bỏ qua nếu chạm vào các nút điều khiển bên trong
                            if (e.target.closest('button, .as-mini-btn, .as-mini-close, .as-miniplayer-bar, input')) {
                                return;
                            }
                            // Chỉ xử lý chuột trái hoặc ngón tay cảm ứng mobile
                            if (e.pointerType === 'mouse' && e.button !== 0) return;

                            const rect = mini.getBoundingClientRect();
                            startX = e.clientX;
                            startY = e.clientY;
                            origX = rect.left;
                            origY = rect.top;
                            currX = origX;
                            currY = origY;
                            isDragging = false;
                            activePointerId = e.pointerId;

                            try {
                                mini.setPointerCapture(activePointerId);
                            } catch (err) { }

                            dragSize.w = mini.offsetWidth || (window.innerWidth <= 768 ? 320 : 360);
                            dragSize.h = mini.offsetHeight || 96;
                            window.addEventListener('pointermove', onPointerMove, { passive: false });
                            window.addEventListener('pointerup', onPointerUp);
                            window.addEventListener('pointercancel', onPointerUp);
                        });
                    }

                    window.addEventListener('resize', () => {
                        const mini = document.getElementById('asMiniPlayer');
                        if (mini && mini.classList.contains('active') && mini.style.left) {
                            applySavedMiniPlayerPosition();
                        }
                    });

                    document.addEventListener('DOMContentLoaded', () => {
                        initMiniPlayerDrag();
                        const mini = document.getElementById('asMiniPlayer');
                        if (mini && mini.classList.contains('active')) {
                            applySavedMiniPlayerPosition();
                        }
                    });

                    function saveMiniPlayerState(forceActive = null) {
                        if (!currentActiveDrama || !currentActiveDrama.episodes) return;
                        const video = document.getElementById('asVideoEl');
                        const isActive = forceActive !== null ? forceActive : miniPlayerActive;
                        if (!isActive) {
                            try { localStorage.removeItem(MINI_STORAGE_KEY); } catch (e) { }
                            return;
                        }
                        const state = {
                            active: true,
                            drama: {
                                id: currentActiveDrama.id,
                                title: currentActiveDrama.title,
                                cover: currentActiveDrama.cover,
                                episodes: currentActiveDrama.episodes,
                                totalEpisodes: currentActiveDrama.totalEpisodes || currentActiveDrama.episodes.length
                            },
                            epIdx: currentActiveEpIdx,
                            currentTime: video ? (video.currentTime || 0) : 0,
                            paused: video ? video.paused : false,
                            updatedAt: Date.now()
                        };
                        try {
                            localStorage.setItem(MINI_STORAGE_KEY, JSON.stringify(state));
                        } catch (e) { }
                    }

                    function clearMiniPlayerState() {
                        try { localStorage.removeItem(MINI_STORAGE_KEY); } catch (e) { }
                    }

                    function getSavedMiniPlayerState() {
                        try {
                            const raw = localStorage.getItem(MINI_STORAGE_KEY);
                            if (!raw) return null;
                            const data = JSON.parse(raw);
                            if (data && data.active && data.drama && data.drama.id && Array.isArray(data.drama.episodes) && data.drama.episodes.length > 0) {
                                return data;
                            }
                        } catch (e) { }
                        return null;
                    }

                    function dismissMiniPlayerForNewWatch() {
                        const mini = document.getElementById('asMiniPlayer');
                        if (mini) mini.classList.remove('active');
                        miniPlayerActive = false;
                        if (miniProgressTimer) { clearInterval(miniProgressTimer); miniProgressTimer = null; }
                        clearMiniPlayerState();

                        // Đưa video element về lại stage chính của rạp chiếu
                        const video = document.getElementById('asVideoEl');
                        const stage = document.getElementById('asVideoStage');
                        const vBox = stage && stage.querySelector('.as-cinema-video-box');
                        if (vBox && video && video.parentElement !== vBox) {
                            vBox.appendChild(video);
                            const overlay = document.getElementById('asSubOverlay');
                            if (overlay) vBox.appendChild(overlay);
                        }
                    }

                    function restoreMiniPlayerIfSaved() {
                        // Nếu đang ở trang xem (/phim-ngan/xem/...) thì tự động ẩn mini player để nhường chỗ rạp chiếu
                        const isWatchPage = window.location.pathname.includes('/xem/');
                        if (isWatchPage) {
                            dismissMiniPlayerForNewWatch();
                            return;
                        }

                        const saved = getSavedMiniPlayerState();
                        if (!saved) return;

                        const mini = document.getElementById('asMiniPlayer');
                        const video = document.getElementById('asVideoEl');
                        const box = document.getElementById('asMiniVideoBox');
                        if (!mini || !video || !box) return;

                        currentActiveDrama = saved.drama;
                        currentActiveEpIdx = Math.max(0, Math.min(saved.epIdx || 0, saved.drama.episodes.length - 1));

                        // Đưa video + overlay vào khung mini player
                        box.insertBefore(video, box.firstChild);
                        const overlay = document.getElementById('asSubOverlay');
                        if (overlay) {
                            overlay.style.left = '0';
                            overlay.style.right = '0';
                            overlay.style.width = '100%';
                            overlay.style.maxWidth = 'none';
                            overlay.style.transform = 'none';
                            overlay.style.bottom = '6px';
                            box.appendChild(overlay);
                        }

                        updateMiniInfo();
                        mini.classList.add('active');
                        miniPlayerActive = true;
                        initMiniPlayerDrag();
                        applySavedMiniPlayerPosition();

                        const ep = currentActiveDrama.episodes[currentActiveEpIdx];
                        if (!ep) return;
                        const epNo = ep.no || (currentActiveEpIdx + 1);
                        let streamUrl = '';
                        if (ep && ep.url && ep.url.startsWith('http')) {
                            streamUrl = ep.url;
                        } else if (ep && ep.streamUrl && ep.streamUrl.startsWith('http') && !ep.streamUrl.includes('allshorts.net/hgdec')) {
                            streamUrl = ep.streamUrl;
                        } else {
                            streamUrl = `/phim-ngan/stream?sid=${encodeURIComponent(currentActiveDrama.id)}&vid=${encodeURIComponent(ep.id)}`;
                        }

                        // Gán lại stream url và khôi phục currentTime
                        if (video._hlsInstance) {
                            try { video._hlsInstance.destroy(); } catch (e) { }
                            video._hlsInstance = null;
                        }
                        if (streamUrl && streamUrl.includes('.m3u8') && typeof Hls !== 'undefined' && Hls.isSupported()) {
                            const hls = new Hls({ enableWorker: true, lowLatencyMode: false });
                            hls.loadSource(streamUrl);
                            hls.attachMedia(video);
                            video._hlsInstance = hls;
                            const targetTime = saved.currentTime || 0;
                            hls.on(Hls.Events.MANIFEST_PARSED, () => {
                                if (targetTime > 0) video.currentTime = targetTime;
                                updateMiniProgress();
                            });
                        } else if (!video.src || !video.src.includes(encodeURIComponent(ep.id))) {
                            video.src = streamUrl;
                            const targetTime = saved.currentTime || 0;
                            const onMeta = () => {
                                if (targetTime > 0) video.currentTime = targetTime;
                                updateMiniProgress();
                                video.removeEventListener('loadedmetadata', onMeta);
                            };
                            video.addEventListener('loadedmetadata', onMeta);
                            video.load();
                        } else if (saved.currentTime > 0) {
                            video.currentTime = saved.currentTime;
                        }

                        // Luôn luôn ở trạng thái tạm dừng khi phục hồi từ storage để không bao giờ tự phát âm thanh ngầm
                        video.pause();

                        syncMiniPlayIcon();

                        if (miniProgressTimer) clearInterval(miniProgressTimer);
                        miniProgressTimer = setInterval(() => {
                            updateMiniProgress();
                            saveMiniPlayerState(true);
                        }, 1000);
                    }

                    function startMiniPlayer() {
                        const mini = document.getElementById('asMiniPlayer');
                        const video = document.getElementById('asVideoEl');
                        const box = document.getElementById('asMiniVideoBox');
                        const modal = document.getElementById('asTheaterModal');
                        if (!mini || !video || !box || !currentActiveDrama) return;

                        // 1. Chuyển video element và overlay phụ đề vào khung nhỏ Mini Player
                        box.insertBefore(video, box.firstChild);
                        const overlay = document.getElementById('asSubOverlay');
                        if (overlay) {
                            overlay.style.left = '0';
                            overlay.style.right = '0';
                            overlay.style.width = '100%';
                            overlay.style.maxWidth = 'none';
                            overlay.style.transform = 'none';
                            overlay.style.bottom = '6px';
                            box.appendChild(overlay);
                        }

                        updateMiniInfo();
                        cleanupTheaterFs();
                        if (typeof closeToolPop === 'function') closeToolPop();
                        if (typeof closeMobileCinemaSheet === 'function') closeMobileCinemaSheet();

                        // 2. Ẩn modal rạp chiếu lớn
                        if (modal) {
                            modal.classList.remove('active', 'mobile-fs', 'cinema-fs');
                            modal.style.setProperty('display', 'none', 'important');
                            modal.style.setProperty('visibility', 'hidden', 'important');
                            modal.style.setProperty('pointer-events', 'none', 'important');
                            modal.style.setProperty('z-index', '-1', 'important');
                        }
                        document.body.classList.remove('as-cinema-open', 'theater-mode-active', 'page-player-mode', 'as-theater-fullscreen-active', 'page-recommend-mode');
                        document.documentElement.classList.remove('as-cinema-open', 'theater-mode-active');
                        document.body.style.overflow = '';
                        document.body.style.height = '';
                        document.body.style.touchAction = '';
                        document.body.style.position = '';
                        document.documentElement.style.overflow = '';
                        document.documentElement.style.height = '';

                        // 3. Đảm bảo dừng và tắt âm thanh triệt để mọi video nền (Reels, Đề xuất)
                        const recVideo = document.getElementById('asRecVideoElement');
                        if (recVideo) { try { recVideo.pause(); recVideo.muted = true; } catch (e) { } }
                        const reelsVideo = document.getElementById('asReelsVideo');
                        if (reelsVideo) { try { reelsVideo.pause(); reelsVideo.muted = true; } catch (e) { } }
                        if (typeof recSubPoller !== 'undefined' && recSubPoller) { try { clearInterval(recSubPoller); } catch (e) { } recSubPoller = null; }
                        if (typeof window._asReelsAutoplayCleanup === 'function') { try { window._asReelsAutoplayCleanup(); } catch (e) { } window._asReelsAutoplayCleanup = null; }

                        // 4. Kích hoạt Mini Player UI
                        mini.classList.add('active');
                        miniPlayerActive = true;
                        initMiniPlayerDrag();
                        applySavedMiniPlayerPosition();

                        // 5. Hiển thị view phù hợp bên dưới mà KHÔNG dừng mini player và cập nhật URL
                        try {
                            if (cinemaOriginView === 'search' || (cinemaOriginPath && cinemaOriginPath.includes('/tim-kiem'))) {
                                showPhimNganView('search');
                                window.history.replaceState({ view: 'search' }, '', cinemaOriginPath || '/phim-ngan/tim-kiem');
                            } else if (cinemaOriginView === 'library' || (cinemaOriginPath && cinemaOriginPath.includes('/thu-vien'))) {
                                showPhimNganView('library');
                                window.history.replaceState({ view: 'library' }, '', cinemaOriginPath || '/phim-ngan/thu-vien');
                            } else if (cinemaOriginView === 'home' && (!cinemaOriginPath || cinemaOriginPath === '/phim-ngan')) {
                                showPhimNganView('home');
                                window.history.replaceState({ view: 'home' }, '', '/phim-ngan');
                            } else if (currentActiveDrama && currentActiveDrama.id) {
                                switchToDetailView(currentActiveDrama.id, { keepMini: true });
                                currentDetailDrama = currentActiveDrama;
                                if (typeof renderDramaDetailView === 'function') {
                                    renderDramaDetailView(currentActiveDrama, currentActiveEpIdx + 1);
                                }
                                window.history.replaceState({ view: 'detail', dramaId: currentActiveDrama.id }, '', `/phim-ngan/thong-tin/${currentActiveDrama.id}`);
                            } else {
                                showPhimNganView('home');
                                window.history.replaceState({ view: 'home' }, '', '/phim-ngan');
                            }
                        } catch (e) { }

                        // 6. Lưu trạng thái mini player vào storage
                        saveMiniPlayerState(true);

                        if (miniProgressTimer) clearInterval(miniProgressTimer);
                        miniProgressTimer = setInterval(() => {
                            updateMiniProgress();
                            saveMiniPlayerState(true);
                        }, 1000);
                        updateMiniProgress();
                        syncMiniPlayIcon();
                    }

                    function expandMiniPlayer() {
                        if (miniPlayerDraggedJustNow) return;
                        const mini = document.getElementById('asMiniPlayer');
                        const video = document.getElementById('asVideoEl');
                        const stage = document.getElementById('asVideoStage');
                        const modal = document.getElementById('asTheaterModal');
                        if (!currentActiveDrama) {
                            const saved = getSavedMiniPlayerState();
                            if (saved && saved.drama) {
                                currentActiveDrama = saved.drama;
                                currentActiveEpIdx = saved.epIdx || 0;
                            }
                        }
                        if (!video || !stage || !modal || !currentActiveDrama) return;

                        // Đưa video + phụ đề về khung chiếu lớn (không nạp lại, phát liên tục)
                        const vBox = stage.querySelector('.as-cinema-video-box');
                        if (vBox) {
                            vBox.appendChild(video);
                            const overlay = document.getElementById('asSubOverlay');
                            if (overlay) vBox.appendChild(overlay);
                        }
                        if (mini) mini.classList.remove('active');
                        if (modal) {
                            modal.classList.add('active');
                            modal.classList.remove('sidebar-hidden');
                            modal.style.removeProperty('display');
                            modal.style.removeProperty('visibility');
                            modal.style.removeProperty('pointer-events');
                            modal.style.removeProperty('z-index');
                            modal.style.setProperty('display', 'flex', 'important');
                            modal.style.setProperty('visibility', 'visible', 'important');
                            modal.style.setProperty('pointer-events', 'auto', 'important');
                            modal.style.setProperty('z-index', '100000', 'important');
                        }
                        hideAllPhimNganViews();
                        document.body.classList.add('as-cinema-open', 'theater-mode-active', 'page-player-mode');
                        document.body.classList.remove('page-detail-mode', 'page-recommend-mode');
                        document.body.style.overflow = 'hidden';
                        miniPlayerActive = false;
                        if (miniProgressTimer) { clearInterval(miniProgressTimer); miniProgressTimer = null; }
                        applyCcStyle();

                        // Khôi phục Ambient Background & Sidebar
                        const ambientBg = document.getElementById('asAmbientBg');
                        if (ambientBg && currentActiveDrama.cover) {
                            ambientBg.style.backgroundImage = `url('${currentActiveDrama.cover}')`;
                        }
                        const sidebarTitle = document.getElementById('asSidebarTitle');
                        const sidebarDesc = document.getElementById('asSidebarDesc');
                        if (sidebarTitle) sidebarTitle.textContent = currentActiveDrama.title;
                        if (sidebarDesc) sidebarDesc.textContent = currentActiveDrama.intro || '';
                        const counterEl = document.getElementById('asSidebarEpCounter');
                        const eps = currentActiveDrama.episodes || [];
                        const ep = eps[currentActiveEpIdx];
                        const epNo = ep ? (ep.no || currentActiveEpIdx + 1) : currentActiveEpIdx + 1;
                        if (counterEl) counterEl.textContent = `Tập ${epNo} / ${eps.length || 1}`;

                        // Đảm bảo video tiếp tục phát mượt mà
                        try {
                            if (video.paused) {
                                const p = video.play();
                                if (p && typeof p.catch === 'function') p.catch(() => {});
                            }
                        } catch (e) { }

                        // Khôi phục URL xem khi mở rộng lại mini player
                        try {
                            window.history.pushState({ view: 'player', dramaId: currentActiveDrama.id, ep: epNo }, '', `/phim-ngan/xem/${currentActiveDrama.id}?ep=${epNo}`);
                        } catch (e) { }
                    }

                    let _isClosingMiniPlayer = false;
                    function closeMiniPlayer(options = {}) {
                        if (_isClosingMiniPlayer) return;
                        _isClosingMiniPlayer = true;
                        try {
                        const mini = document.getElementById('asMiniPlayer');
                        const video = document.getElementById('asVideoEl');
                        const stage = document.getElementById('asVideoStage');
                        const modal = document.getElementById('asTheaterModal');

                        // 0. Dọn dẹp triệt để timer polling phụ đề và badge
                        if (readyBadgeInterval) {
                            clearInterval(readyBadgeInterval);
                            readyBadgeInterval = null;
                        }
                        if (activeSubPoller) {
                            clearInterval(activeSubPoller);
                            activeSubPoller = null;
                        }
                        if (typeof window._asAutoplayCleanup === 'function') {
                            try { window._asAutoplayCleanup(); } catch (e) { }
                            window._asAutoplayCleanup = null;
                        }

                        // 1. Dừng triệt để video chính, gỡ sạch listener để KHÔNG kích hoạt cứu cánh tự phát ngầm
                        if (video) {
                            video.onerror = null;
                            video.onplaying = null;
                            video.ontimeupdate = null;
                            video.onended = null;
                            video.onpause = null;
                            if (video._rescueTimer) {
                                clearTimeout(video._rescueTimer);
                                video._rescueTimer = null;
                            }
                            if (video._spinnerSafety) {
                                clearTimeout(video._spinnerSafety);
                                video._spinnerSafety = null;
                            }
                            if (video._spinnerGuard) {
                                clearInterval(video._spinnerGuard);
                                video._spinnerGuard = null;
                            }
                            try { video.pause(); video.muted = true; } catch (e) { }
                            if (video._hlsInstance) {
                                try {
                                    video._hlsInstance.stopLoad();
                                    video._hlsInstance.detachMedia();
                                    video._hlsInstance.destroy();
                                } catch (e) { }
                                video._hlsInstance = null;
                            }
                            try {
                                video.removeAttribute('src');
                                video.src = '';
                                video.load();
                            } catch (e) { }
                        }

                        // 2. Dừng tất cả các video trên trang để tránh âm thanh phát ngầm
                        document.querySelectorAll('video').forEach(v => {
                            try {
                                v.pause();
                                v.muted = true;
                                if (v._hlsInstance && v !== video) {
                                    try {
                                        v._hlsInstance.stopLoad();
                                        v._hlsInstance.detachMedia();
                                        v._hlsInstance.destroy();
                                    } catch (e) { }
                                    v._hlsInstance = null;
                                }
                            } catch (e) { }
                        });

                        // 3. Đưa video element và phụ đề về lại stage chính của rạp chiếu
                        const vBox = stage && stage.querySelector('.as-cinema-video-box');
                        if (vBox && video) vBox.appendChild(video);
                        const overlay = document.getElementById('asSubOverlay');
                        if (vBox && overlay) vBox.appendChild(overlay);
                        const subOverlay = document.getElementById('asSubOverlay');
                        if (subOverlay) subOverlay.textContent = '';
                        currentCues = [];
                        cleanupTheaterFs();
                        if (mini) mini.classList.remove('active');
                        if (modal) {
                            modal.classList.remove('active', 'mobile-fs', 'cinema-fs');
                            modal.style.removeProperty('display');
                            modal.style.setProperty('display', 'none', 'important');
                            modal.style.pointerEvents = 'none';
                        }
                        document.body.style.overflow = '';
                        miniPlayerActive = false;
                        if (miniProgressTimer) { clearInterval(miniProgressTimer); miniProgressTimer = null; }

                        // 4. Cập nhật lại URL nếu trình duyệt đang ở dạng /xem/... và khôi phục view hiển thị chuẩn xác
                        try {
                            if (window.location.pathname.includes('/xem/')) {
                                if (currentActiveDrama && currentActiveDrama.id) {
                                    window.history.replaceState({ view: 'detail', dramaId: currentActiveDrama.id }, '', `/phim-ngan/thong-tin/${currentActiveDrama.id}`);
                                    switchToDetailView(currentActiveDrama.id, { isPopState: true });
                                    if (typeof renderDramaDetailView === 'function') {
                                        renderDramaDetailView(currentActiveDrama, currentActiveEpIdx + 1);
                                    }
                                } else {
                                    window.history.replaceState({ view: 'home' }, '', '/phim-ngan');
                                    if (!_isShowingPhimNganView) showPhimNganView('home');
                                }
                            } else if (options && options.restoreView === true) {
                                if (!_isShowingPhimNganView) {
                                    restorePhimNganView();
                                }
                            }
                        } catch (e) { }

                        // Xóa state khỏi storage khi user chủ động đóng
                        clearMiniPlayerState();
                    } finally {
                        _isClosingMiniPlayer = false;
                    }
                }

                    function updateMiniInfo() {
                        const titleEl = document.getElementById('asMiniTitle');
                        const subEl = document.getElementById('asMiniSub');
                        if (!currentActiveDrama) return;
                        if (titleEl) titleEl.textContent = currentActiveDrama.title || 'Đang phát';
                        const eps = currentActiveDrama.episodes || [];
                        const ep = eps[currentActiveEpIdx];
                        const epNo = ep ? (ep.no || currentActiveEpIdx + 1) : currentActiveEpIdx + 1;
                        if (subEl) subEl.textContent = `Tập ${epNo} / ${eps.length || 1}`;
                    }

                    function updateMiniProgress() {
                        const video = document.getElementById('asVideoEl');
                        const fill = document.getElementById('asMiniBarFill');
                        if (!video) return;
                        const pct = video.duration ? (video.currentTime / video.duration) * 100 : 0;
                        if (fill) fill.style.width = pct + '%';
                    }

                    function seekMiniBar(e) {
                        if (e && e.stopPropagation) e.stopPropagation();
                        const bar = document.getElementById('asMiniBar');
                        const video = document.getElementById('asVideoEl');
                        if (!bar || !video || !video.duration) return;
                        const rect = bar.getBoundingClientRect();
                        const clickX = e.clientX - rect.left;
                        const pct = Math.max(0, Math.min(1, clickX / rect.width));
                        video.currentTime = pct * video.duration;
                        updateMiniProgress();
                        saveMiniPlayerState(true);
                    }

                    function miniSeek(delta) {
                        const video = document.getElementById('asVideoEl');
                        if (!video || !video.duration) return;
                        video.currentTime = Math.max(0, Math.min(video.duration, video.currentTime + delta));
                        updateMiniProgress();
                        saveMiniPlayerState(true);
                    }

                    function toggleMiniPlay() {
                        const video = document.getElementById('asVideoEl');
                        if (!video) return;
                        if (video.paused) {
                            video.play().catch(() => { });
                        } else {
                            video.pause();
                        }
                        syncMiniPlayIcon();
                        saveMiniPlayerState(true);
                    }

                    function syncMiniPlayIcon() {
                        const video = document.getElementById('asVideoEl');
                        const btn = document.getElementById('asMiniPlayBtn');
                        if (!video || !btn) return;
                        if (video.paused) {
                            btn.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><polygon points="7 4 20 12 7 20 7 4"/></svg>`;
                            btn.title = 'Phát';
                        } else {
                            btn.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`;
                            btn.title = 'Tạm dừng';
                        }
                    }

                    // =======================================================
                    // 🌫 AMBIENT: lấy chính frame video đang phát làm mờ 2 bên
                    // =======================================================
                    // Nền ambient 2 bên khung chiếu: CHỈ dùng ảnh bìa phim làm sáng/mờ.
                    // (Theo yêu cầu: nền sau khung chiếu chỉ là ảnh phim, không chụp frame video đang chạy)
                    let ambientCaptureTimer = null;

                    function captureAmbientFrame() {
                        // Đã tắt: giữ nguyên ảnh bìa (drama.cover) đang hiển thị làm nền
                        return;
                    }

                    function startAmbientCapture() {
                        // Đã tắt: không chạy chu kỳ chụp frame video
                    }

                    function stopAmbientCapture() {
                        if (ambientCaptureTimer) {
                            clearInterval(ambientCaptureTimer);
                            ambientCaptureTimer = null;
                        }
                    }

                    // =======================================================
                    // 🧰 POPOVER BỘ CÔNG CỤ
                    // =======================================================
                    const TOOL_POP_ANCHOR = {
                        asPopPlaylist: 'asSaveBtn',
                        asPopCc: 'asCcBtn',
                        asPopDub: 'asDubBtn',
                        asPopShare: 'asShareBtn',
                        asPopVolume: 'asVolumeBtn',
                        asPopSettings: 'asSettingsBtn'
                    };

                    const DEFAULT_POP_WIDTH = {
                        asPopVolume: 320,
                        asPopCc: 420,
                        asPopDub: 420,
                        asPopShare: 360,
                        asPopSettings: 340,
                        asPopPlaylist: 420
                    };

                    function hoistToolPops() {
                        const modal = document.getElementById('asTheaterModal');
                        if (!modal) return;
                        document.querySelectorAll('.as-tool-pop, .as-tool-toast').forEach(el => {
                            if (el.parentElement !== modal) modal.appendChild(el);
                            if (!el._eventsHooked) {
                                el._eventsHooked = true;
                                // ⚡ Ngăn mọi click, chạm, kéo bên trong popover bị nổi bọt ra ngoài, đảm bảo trượt/chạm không bị đóng nhầm
                                ['click', 'mousedown', 'pointerdown', 'touchstart'].forEach(evt => {
                                    el.addEventListener(evt, (e) => e.stopPropagation());
                                });
                            }
                        });
                    }
                    document.addEventListener('DOMContentLoaded', hoistToolPops);

                    let lastToolPopTrigger = null;

                    function openToolPop(id, event) {
                        if (event && typeof event.stopPropagation === 'function') {
                            event.stopPropagation();
                        }
                        if (event) {
                            lastToolPopTrigger = event.currentTarget || (event.target && event.target.closest ? event.target.closest('button, .as-top-icon-btn, .as-mobile-action-btn, [data-pop-anchor]') : null);
                        } else {
                            lastToolPopTrigger = null;
                        }
                        const el = document.getElementById(id);
                        if (!el) return;
                        const wasOpen = el.classList.contains('open');
                        closeToolPop();
                        if (wasOpen) return;

                        // ⚡ Định vị trước khi mở để triệt tiêu độ trễ và không giật vị trí
                        anchorToolPop(el, id, lastToolPopTrigger);
                        el.classList.add('open');
                        anchorToolPop(el, id, lastToolPopTrigger);

                        if (id === 'asPopCc') {
                            syncCcSwitches();
                            syncCcControls();
                            applyCcStyle();
                        }
                        if (id === 'asPopDub') syncDubSwitches();
                        if (id === 'asPopVolume') syncVolumeSlider();
                    }

                    function closeToolPop() {
                        document.querySelectorAll('.as-tool-pop.open').forEach(p => p.classList.remove('open'));
                    }

                    function anchorToolPop(el, id, triggerBtn = null) {
                        if (!el) return;
                        const isMobile = window.innerWidth <= 1023;

                        // 🟢 XỬ LÝ ĐẶC BIỆT CHO MOBILE (/phim-ngan/xem): Dock sát đáy, tràn đầy 2 bên 100vw
                        if (isMobile) {
                            el.style.left = '0px';
                            el.style.right = '0px';
                            el.style.top = 'auto';
                            el.style.bottom = '0px';
                            el.style.width = '100vw';
                            el.style.maxWidth = '100vw';
                            el.style.minWidth = '100vw';
                            el.style.margin = '0';
                            el.style.transform = 'none';
                            return;
                        }

                        // Giới hạn trong PHẠM VI KHUNG CHIẾU (stage), không tràn ra sidebar
                        const stage = document.getElementById('asVideoStage');
                        const stageRect = (stage && typeof stage.getBoundingClientRect === 'function')
                            ? stage.getBoundingClientRect()
                            : { left: 0, top: 0, right: window.innerWidth || 0, bottom: window.innerHeight || 0, width: window.innerWidth || 0, height: window.innerHeight || 0 };
                        const pad = 12;

                        // Không cho menu rộng hơn khung chiếu
                        const maxPopW = Math.max(240, stageRect.width - pad * 2);
                        el.style.maxWidth = maxPopW + 'px';

                        // ---- Modal "Thêm vào danh sách phát": căn giữa TRONG khung chiếu ----
                        if (el.classList.contains('as-pop-modal')) {
                            const w = el.offsetWidth || DEFAULT_POP_WIDTH[id] || 420;
                            const h = el.offsetHeight || 240;
                            el.style.transform = 'none';
                            el.style.animation = 'none';
                            el.style.left = Math.round(Math.max(stageRect.left + pad, stageRect.left + (stageRect.width - w) / 2)) + 'px';
                            el.style.top = Math.round(Math.max(stageRect.top + pad, stageRect.top + (stageRect.height - h) / 2)) + 'px';
                            el.style.maxHeight = Math.max(180, stageRect.height - pad * 2) + 'px';
                            return;
                        }

                        // Tìm nút kích hoạt chính xác
                        let btn = triggerBtn || lastToolPopTrigger;
                        if (!btn || !btn.getBoundingClientRect) {
                            const mobMap = {
                                asPopPlaylist: 'asMobileSaveBtn',
                                asPopShare: 'asMobileShareBtn',
                                asPopSettings: 'asMobileSettingsBtn'
                            };
                            if (isMobile && mobMap[id]) {
                                btn = document.getElementById(mobMap[id]);
                            }
                            if (!btn) {
                                const btnId = TOOL_POP_ANCHOR[id];
                                btn = btnId ? document.getElementById(btnId) : null;
                            }
                        }
                        if (!btn || typeof btn.getBoundingClientRect !== 'function') return;

                        const r = btn.getBoundingClientRect();
                        const popW = Math.min(el.offsetWidth || DEFAULT_POP_WIDTH[id] || 320, maxPopW);
                        const popH = el.offsetHeight || 280;

                        // Desktop / Căn thông thường:
                        el.style.right = 'auto';
                        el.style.bottom = 'auto';
                        const gap = 12;
                        let left = r.left + (r.width / 2) - (popW / 2);
                        const minLeft = stageRect.left + pad;
                        const maxLeft = Math.max(minLeft, stageRect.right - popW - pad);
                        if (left > maxLeft) left = maxLeft;
                        if (left < minLeft) left = minLeft;

                        const top = r.bottom + gap;
                        el.style.left = Math.round(left) + 'px';
                        el.style.top = Math.round(top) + 'px';
                        const stageBottom = Math.min(window.innerHeight || 0, stageRect.bottom);
                        const maxH = Math.max(180, stageBottom - top - pad);
                        el.style.maxHeight = maxH + 'px';
                    }

                    window.addEventListener('resize', () => {
                        const open = document.querySelector('.as-tool-pop.open');
                        if (open) anchorToolPop(open, open.id);
                    });

                    function showToolToast(message) {
                        if (!message) return;
                        let toast = document.getElementById('asFavToast');
                        if (!toast) {
                            toast = document.createElement('div');
                            toast.className = 'as-tool-toast';
                            toast.id = 'asFavToast';
                            document.body.appendChild(toast);
                        } else if (toast.parentElement !== document.body) {
                            document.body.appendChild(toast);
                        }
                        toast.textContent = message;
                        toast.style.display = 'block';
                        clearTimeout(toast._timer);
                        toast._timer = setTimeout(() => { toast.style.display = 'none'; }, 2600);
                    }

                    // Đóng popover khi bấm ra ngoài / nhấn Escape
                    document.addEventListener('click', (e) => {
                        const pop = e.target.closest ? e.target.closest('.as-tool-pop') : null;
                        const btn = e.target.closest ? e.target.closest('.as-top-icon-btn, .as-btn-cinema-back') : null;
                        if (!pop && !btn) closeToolPop();
                    });
                    document.addEventListener('keydown', (e) => {
                        if (e.key === 'Escape') closeToolPop();

                        const modal = document.getElementById('asTheaterModal');
                        const isCinemaOpen = modal && (modal.classList.contains('active') || modal.style.display !== 'none');
                        if (!isCinemaOpen) return;

                        // Bỏ qua nếu đang gõ chữ vào input / textarea
                        const activeTag = document.activeElement ? document.activeElement.tagName.toLowerCase() : '';
                        if (e.target.matches('input, textarea') || activeTag === 'input' || activeTag === 'textarea') {
                            return;
                        }

                        // 💻 PHÍM MŨI TÊN TRÊN DESKTOP: QUA PHẢI +5s, QUA TRÁI -5s
                        if (e.key === 'ArrowRight') {
                            e.preventDefault();
                            skipCinemaTime(5);
                            if (typeof showSeekRipple === 'function') showSeekRipple('right', '+5s');
                        } else if (e.key === 'ArrowLeft') {
                            e.preventDefault();
                            skipCinemaTime(-5);
                            if (typeof showSeekRipple === 'function') showSeekRipple('left', '-5s');
                        } else if (e.key === ' ' || e.code === 'Space' || e.key === 'k' || e.key === 'K') {
                            e.preventDefault();
                            toggleCinemaPlay();
                        } else if (e.key === 'f' || e.key === 'F') {
                            e.preventDefault();
                            toggleCinemaFullscreen();
                        } else if (e.key === 'ArrowUp') {
                            e.preventDefault();
                            const v = document.getElementById('asVideoEl');
                            if (v) {
                                v.volume = Math.min(1, Math.round((v.volume + 0.1) * 10) / 10);
                                v.muted = false;
                                if (typeof updateVolumeIcon === 'function') updateVolumeIcon();
                                if (typeof syncVolumeSlider === 'function') syncVolumeSlider();
                            }
                        } else if (e.key === 'ArrowDown') {
                            e.preventDefault();
                            const v = document.getElementById('asVideoEl');
                            if (v) {
                                v.volume = Math.max(0, Math.round((v.volume - 0.1) * 10) / 10);
                                if (v.volume === 0) v.muted = true;
                                if (typeof updateVolumeIcon === 'function') updateVolumeIcon();
                                if (typeof syncVolumeSlider === 'function') syncVolumeSlider();
                            }
                        } else if (e.key === 'm' || e.key === 'M') {
                            e.preventDefault();
                            const v = document.getElementById('asVideoEl');
                            if (v) {
                                v.muted = !v.muted;
                                if (typeof updateVolumeIcon === 'function') updateVolumeIcon();
                            }
                        }
                    });

                    function toggleCinemaFavFromMenu(btn) {
                        toggleCinemaFav();
                    }

                    function toggleCinemaFav(evt) {
                        if (evt && typeof evt.stopPropagation === 'function') evt.stopPropagation();
                        const drama = currentActiveDrama || (typeof currentDetailDrama !== 'undefined' ? currentDetailDrama : null);
                        if (drama && typeof toggleDramaFavorite === 'function') {
                            const btn = document.getElementById('asFavBtn');
                            toggleDramaFavorite(drama, btn);
                            const favs = typeof getDramaFavorites === 'function' ? getDramaFavorites() : [];
                            const isFav = favs.some(f => f && String(f.id) === String(drama.id));

                            const mobBtn = document.getElementById('asMobileFavBtn');
                            if (mobBtn) {
                                mobBtn.classList.toggle('active', isFav);
                                const mobSvg = mobBtn.querySelector('svg');
                                if (mobSvg) {
                                    mobSvg.setAttribute('fill', isFav ? '#ef4444' : 'none');
                                    mobSvg.setAttribute('stroke', isFav ? '#ef4444' : 'currentColor');
                                }
                                const mobLabel = document.getElementById('asMobileFavLabel');
                                if (mobLabel) mobLabel.textContent = isFav ? 'Đã thích' : 'Thích';
                            }
                            const menuLabel = document.getElementById('asMenuFavLabel');
                            if (menuLabel) menuLabel.textContent = isFav ? 'Bỏ thích phim này' : 'Thích phim này';

                            // Đồng bộ lại nút trên trang chi tiết nếu có
                            const detailFavBtn = document.getElementById('asDetailFavBtn');
                            if (detailFavBtn) {
                                detailFavBtn.classList.toggle('active', isFav);
                                const dSvg = detailFavBtn.querySelector('svg');
                                if (dSvg) {
                                    dSvg.setAttribute('fill', isFav ? '#ef4444' : 'none');
                                    dSvg.setAttribute('stroke', isFav ? '#ef4444' : 'currentColor');
                                }
                            }
                            return;
                        }
                    }

                    function toggleCinemaSavePlaylist(evt) {
                        if (evt && typeof evt.stopPropagation === 'function') evt.stopPropagation();
                        if (typeof closeToolPop === 'function') closeToolPop();

                        let drama = currentActiveDrama || (typeof currentDetailDrama !== 'undefined' ? currentDetailDrama : null);
                        if (!drama || !drama.id) {
                            if (typeof getActiveDetailDrama === 'function') {
                                drama = getActiveDetailDrama();
                            }
                        }

                        if (!drama || !drama.id) {
                            showToolToast('Không thể xác định thông tin phim');
                            return;
                        }

                        const epCount = drama.totalEpisodes || (drama.episodes ? drama.episodes.length : null);
                        const movieObj = {
                            slug: String(drama.id),
                            id: String(drama.id),
                            name: drama.title || 'Phim ngắn',
                            title: drama.title || 'Phim ngắn',
                            thumb_url: drama.cover || '',
                            poster: drama.cover || '',
                            cover: drama.cover || '',
                            year: epCount ? `${epCount} Tập` : 'Phim ngắn',
                            isDrama: true
                        };

                        if (typeof window.openPlaylistModal === 'function') {
                            window.openPlaylistModal(movieObj);
                            return;
                        }

                        if (typeof window.openCreatePlaylistModalStandalone === 'function') {
                            window.openCreatePlaylistModalStandalone();
                            return;
                        }

                        showToolToast('Đang mở danh sách phát...');
                    }

                    function createNewPlaylist() {
                        toggleCinemaSavePlaylist();
                    }

                    function shareTo(platform) {
                        const url = window.location.href;
                        const title = (currentActiveDrama && currentActiveDrama.title) || 'APhim';
                        const map = {
                            facebook: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`,
                            twitter: `https://twitter.com/intent/tweet?url=${encodeURIComponent(url)}&text=${encodeURIComponent(title)}`,
                            telegram: `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(title)}`
                        };
                        const target = map[platform];
                        if (target) {
                            window.open(target, '_blank', 'noopener');
                        } else {
                            copyDramaLink();
                        }
                    }

                    function copyDramaLink() {
                        const url = window.location.href;
                        const done = () => showToolToast('Đã sao chép liên kết phim');
                        if (navigator.clipboard && navigator.clipboard.writeText) {
                            navigator.clipboard.writeText(url).then(done).catch(() => fallbackCopy(url, done));
                        } else {
                            fallbackCopy(url, done);
                        }
                    }

                    function fallbackCopy(text, done) {
                        try {
                            const ta = document.createElement('textarea');
                            ta.value = text;
                            ta.style.position = 'fixed';
                            ta.style.opacity = '0';
                            document.body.appendChild(ta);
                            ta.select();
                            document.execCommand('copy');
                            document.body.removeChild(ta);
                            done();
                        } catch (e) {
                            showToolToast('Không sao chép được, hãy copy thủ công');
                        }
                    }

                    function reportCurrentDrama() {
                        closeToolPop();
                        showToolToast('Đã gửi báo cáo lỗi cho bộ phận quản trị');
                    }

                    function downloadCurrentEpisode() {
                        closeToolPop();
                        const video = document.getElementById('asVideoEl');
                        if (video && video.src) {
                            window.open(video.src, '_blank', 'noopener');
                        } else {
                            showToolToast('Chưa có tập nào để tải');
                        }
                    }

                    function retranslateCurrentEpisode() {
                        const notice = document.getElementById('asSubNotice');
                        const noticeText = document.getElementById('asSubNoticeText');
                        const spinner = document.getElementById('asVideoSpinner');
                        if (spinner) spinner.classList.add('active');
                        if (noticeText) noticeText.textContent = '✨ Đang dịch lại phụ đề Tiếng Việt...';
                        if (notice) notice.classList.add('show');
                        if (typeof playEpisodeByIndex === 'function' && typeof currentActiveEpIdx === 'number') {
                            playEpisodeByIndex(currentActiveEpIdx);
                        }
                        setTimeout(() => {
                            if (spinner) spinner.classList.remove('active');
                            if (noticeText) noticeText.textContent = '✨ Phụ đề Tiếng Việt đã sẵn sàng!';
                            setTimeout(() => { if (notice) notice.classList.remove('show'); }, 1500);
                        }, 1500);
                    }

                    // ---- Âm lượng ----
                    function updateVolumeIcon() {
                        const videoEl = document.getElementById('asVideoEl');
                        const btn = document.getElementById('asVolumeBtn');
                        if (!btn) return;
                        if (videoEl && videoEl.muted) {
                            btn.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="1" y1="1" x2="23" y2="23"/><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/></svg>`;
                            btn.title = 'Bật âm lượng';
                        } else {
                            btn.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>`;
                            btn.title = 'Tắt âm thanh';
                        }
                    }

                    function toggleCinemaMute() {
                        const videoEl = document.getElementById('asVideoEl');
                        if (!videoEl) return;
                        videoEl.muted = !videoEl.muted;
                        updateVolumeIcon();
                        syncVolumeSlider();
                        saveAsSettings();
                    }

                    function syncVolumeSlider() {
                        const video = document.getElementById('asVideoEl');
                        const slider = document.getElementById('asVolSlider');
                        const val = document.getElementById('asVolVal');
                        const v = video ? Math.round(video.volume * 100) : 100;
                        if (slider) slider.value = v;
                        if (val) val.textContent = v + '%';
                        updateVolumeIcon();
                    }

                    function onVolumeSliderChange(el) {
                        const v = parseInt(el.value, 10);
                        const video = document.getElementById('asVideoEl');
                        const val = document.getElementById('asVolVal');
                        if (val) val.textContent = v + '%';
                        if (video) {
                            video.volume = v / 100;
                            video.muted = (v === 0);
                        }
                        updateVolumeIcon();
                        saveAsSettings();
                    }

                    // ---- Tốc độ phát ----
                    function pickSpeed(btn) {
                        document.querySelectorAll('#asSpeedSeg .as-tool-seg-btn').forEach(b => b.classList.remove('on'));
                        btn.classList.add('on');
                        const speed = parseFloat(btn.dataset.speed);
                        const video = document.getElementById('asVideoEl');
                        if (video) video.playbackRate = speed;
                        const speedBtn = document.getElementById('asSpeedBtn');
                        if (speedBtn) speedBtn.textContent = `${speed}x`;
                        cinemaCurrentSpeedIdx = Math.max(0, PLAYBACK_SPEEDS.indexOf(speed));
                        saveAsSettings();
                    }

                    // ---- Cấu hình phụ đề ----
                    var ccCfg = {
                        size: 18, color: '#ffffff',
                        outline: 2, outlineColor: '#000000',
                        bg: '0,0,0', bgOpacity: 0, marginX: 15, marginY: 3,
                        pushBottom: 10
                    };

                    function applyCcStyle() {
                        const overlay = document.getElementById('asSubOverlay');
                        const preview = document.getElementById('asCcPreview');
                        const isMini = miniPlayerActive;
                        const alpha = (typeof ccCfg.bgOpacity === 'number' ? ccCfg.bgOpacity : 0) / 100;
                        const bg = alpha > 0 ? `rgba(${ccCfg.bg},${alpha})` : 'transparent';
                        const color = ccCfg.color || '#ffffff';
                        const outlineW = typeof ccCfg.outline === 'number' ? ccCfg.outline : 2;
                        const outlineColor = ccCfg.outlineColor || '#000000';
                        const fontSize = typeof ccCfg.size === 'number' ? ccCfg.size : 18;

                        [overlay, preview].forEach(el => {
                            if (!el) return;
                            const sizePx = (isMini && el === overlay ? Math.max(8, Math.round(fontSize * 0.55)) : fontSize) + 'px';
                            el.style.setProperty('font-size', sizePx, 'important');
                            el.style.setProperty('color', color, 'important');
                            el.style.setProperty('background', bg, 'important');

                            if (outlineW <= 0) {
                                el.style.webkitTextStroke = '0px transparent';
                                el.style.textShadow = 'none';
                            } else {
                                el.style.webkitTextStroke = `${outlineW}px ${outlineColor}`;
                                el.style.paintOrder = 'stroke fill';
                                if (outlineW === 1) {
                                    el.style.textShadow = `0 1px 2px ${outlineColor}, 0 -1px 2px ${outlineColor}, 1px 0 2px ${outlineColor}, -1px 0 2px ${outlineColor}`;
                                } else if (outlineW === 2) {
                                    el.style.textShadow = `0 1px 3px ${outlineColor}, 0 -1px 3px ${outlineColor}, 1px 0 3px ${outlineColor}, -1px 0 3px ${outlineColor}, 0 2px 5px rgba(0,0,0,0.85)`;
                                } else {
                                    el.style.textShadow = `0 2px 4px ${outlineColor}, 0 -2px 4px ${outlineColor}, 2px 0 4px ${outlineColor}, -2px 0 4px ${outlineColor}, 0 3px 8px rgba(0,0,0,0.95)`;
                                }
                            }

                            if (el === overlay) {
                                if (isMini) {
                                    el.style.left = '0';
                                    el.style.right = '0';
                                    el.style.width = '100%';
                                    el.style.maxWidth = 'none';
                                    el.style.transform = 'none';
                                    el.style.bottom = '6px';
                                } else {
                                    el.style.setProperty('left', ccCfg.marginX + '%', 'important');
                                    el.style.setProperty('right', ccCfg.marginX + '%', 'important');
                                    el.style.setProperty('width', 'auto', 'important');
                                    el.style.setProperty('max-width', 'none', 'important');
                                    el.style.setProperty('transform', 'none', 'important');
                                    el.style.setProperty('bottom', `calc(${ccCfg.pushBottom}% + ${ccCfg.marginY}%)`, 'important');
                                }
                            }
                        });
                    }

                    function syncCcControls() {
                        const setInput = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
                        const setText = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
                        setInput('asCcSize', ccCfg.size);
                        setText('asCcSizeVal', ccCfg.size + 'px');
                        setInput('asCcBgOpacity', ccCfg.bgOpacity);
                        setText('asCcBgOpacityVal', ccCfg.bgOpacity + '%');
                        setInput('asCcMarginX', ccCfg.marginX);
                        setText('asCcMarginXVal', (ccCfg.marginX / 10).toFixed(1) + '%');
                        setInput('asCcMarginY', ccCfg.marginY);
                        setText('asCcMarginYVal', (ccCfg.marginY / 10).toFixed(1) + '%');
                        setInput('asCcPush', ccCfg.pushBottom);
                        setText('asCcPushVal', ccCfg.pushBottom + '%');
                        const pickSwatch = (containerId, target) => {
                            document.querySelectorAll(containerId + ' .as-tool-swatch').forEach(b => {
                                b.classList.toggle('on', b.dataset.color === target);
                            });
                        };
                        pickSwatch('#asCcColors', ccCfg.color);
                        pickSwatch('#asCcOutlineColors', ccCfg.outlineColor);
                        pickSwatch('#asCcBgColors', ccCfg.bg);
                        document.querySelectorAll('#asCcOutline .as-tool-seg-btn').forEach(b => {
                            b.classList.toggle('on', parseInt(b.dataset.w, 10) === ccCfg.outline);
                        });
                    }

                    function syncCcSwitches() {
                        document.querySelectorAll('#asCcSwitch, #asSetCcSwitch').forEach(s => s.classList.toggle('on', subtitlesEnabled));
                    }

                    function setCcEnabled(on) {
                        subtitlesEnabled = on;
                        document.querySelectorAll('#asCcSwitch, #asSetCcSwitch').forEach(s => s.classList.toggle('on', on));
                        const ccBtn = document.getElementById('asCcBtn');
                        if (ccBtn) ccBtn.classList.toggle('active', on);
                        const bCc = document.getElementById('asBottomCcBtn');
                        if (bCc) bCc.classList.toggle('active', !!on);
                        const subOverlay = document.getElementById('asSubOverlay');
                        if (!on && subOverlay) subOverlay.textContent = '';
                        saveAsSettings();
                    }

                    function toggleCcEnabled(btn) {
                        setCcEnabled(!subtitlesEnabled);
                    }

                    function onCcSizeChange(el) {
                        ccCfg.size = parseInt(el.value, 10);
                        const val = document.getElementById('asCcSizeVal');
                        if (val) val.textContent = ccCfg.size + 'px';
                        applyCcStyle();
                        saveAsSettings();
                    }

                    function pickCcColor(btn) {
                        document.querySelectorAll('#asCcColors .as-tool-swatch').forEach(b => b.classList.remove('on'));
                        btn.classList.add('on');
                        ccCfg.color = btn.dataset.color;
                        applyCcStyle();
                        saveAsSettings();
                    }

                    function pickCcOutline(btn) {
                        document.querySelectorAll('#asCcOutline .as-tool-seg-btn').forEach(b => b.classList.remove('on'));
                        btn.classList.add('on');
                        ccCfg.outline = parseInt(btn.dataset.w, 10);
                        applyCcStyle();
                        saveAsSettings();
                    }

                    function pickCcOutlineColor(btn) {
                        document.querySelectorAll('#asCcOutlineColors .as-tool-swatch').forEach(b => b.classList.remove('on'));
                        btn.classList.add('on');
                        ccCfg.outlineColor = btn.dataset.color;
                        applyCcStyle();
                        saveAsSettings();
                    }

                    function pickCcBg(btn) {
                        document.querySelectorAll('#asCcBgColors .as-tool-swatch').forEach(b => b.classList.remove('on'));
                        btn.classList.add('on');
                        ccCfg.bg = btn.dataset.color;
                        if (ccCfg.bgOpacity === 0) {
                            ccCfg.bgOpacity = 60;
                            const opSlider = document.getElementById('asCcBgOpacity');
                            if (opSlider) opSlider.value = 60;
                            const opVal = document.getElementById('asCcBgOpacityVal');
                            if (opVal) opVal.textContent = '60%';
                        }
                        applyCcStyle();
                        saveAsSettings();
                    }

                    function onCcBgOpacityChange(el) {
                        ccCfg.bgOpacity = parseInt(el.value, 10);
                        const val = document.getElementById('asCcBgOpacityVal');
                        if (val) val.textContent = ccCfg.bgOpacity + '%';
                        applyCcStyle();
                        saveAsSettings();
                    }

                    function onCcMarginChange(el) {
                        ccCfg.marginX = parseInt(el.value, 10) / 10;
                        const val = document.getElementById('asCcMarginXVal');
                        if (val) val.textContent = ccCfg.marginX.toFixed(1) + '%';
                        applyCcStyle();
                        saveAsSettings();
                    }

                    function onCcMarginYChange(el) {
                        ccCfg.marginY = parseInt(el.value, 10) / 10;
                        const val = document.getElementById('asCcMarginYVal');
                        if (val) val.textContent = ccCfg.marginY.toFixed(1) + '%';
                        applyCcStyle();
                        saveAsSettings();
                    }

                    function onCcPushChange(el) {
                        ccCfg.pushBottom = parseInt(el.value, 10);
                        const val = document.getElementById('asCcPushVal');
                        if (val) val.textContent = ccCfg.pushBottom + '%';
                        applyCcStyle();
                        saveAsSettings();
                    }

                    function resetCcDefaults() {
                        ccCfg.size = 18;
                        ccCfg.color = '#ffffff';
                        ccCfg.outline = 2;
                        ccCfg.outlineColor = '#000000';
                        ccCfg.bg = '0,0,0';
                        ccCfg.bgOpacity = 0;
                        ccCfg.marginX = 15;
                        ccCfg.marginY = 3;
                        ccCfg.pushBottom = 10;
                        syncCcControls();
                        applyCcStyle();
                        saveAsSettings();
                        showToolToast('Đã đặt lại cấu hình phụ đề');
                    }

                    // ---- Thuyết minh ----
                    function syncDubSwitches() {
                        const on = dubState === 'dub';
                        document.querySelectorAll('#asDubSwitch, #asSetDubSwitch').forEach(s => s.classList.toggle('on', on));
                        const dubBtn = document.getElementById('asDubBtn');
                        if (dubBtn) dubBtn.classList.toggle('active', on);
                        const bDub = document.getElementById('asBottomDubBtn');
                        if (bDub) bDub.classList.toggle('active', !!on);
                    }

                    function setDubEnabled(on) {
                        dubState = on ? 'dub' : 'origin';
                        document.querySelectorAll('#asDubSwitch, #asSetDubSwitch').forEach(s => s.classList.toggle('on', on));
                        const dubBtn = document.getElementById('asDubBtn');
                        if (dubBtn) dubBtn.classList.toggle('active', on);
                        saveAsSettings();
                    }

                    function toggleDubEnabled(btn) {
                        const on = dubState !== 'dub';
                        setDubEnabled(on);
                        showToolToast(on ? 'Đã bật Thuyết minh' : 'Đang phát Âm thanh gốc + Vietsub');
                    }

                    function pickDubVoice(btn) {
                        document.querySelectorAll('#asDubVoices .as-tool-seg-btn').forEach(b => b.classList.remove('on'));
                        btn.classList.add('on');
                        dubVoice = btn.textContent.trim();
                        saveAsSettings();
                        showToolToast('Giọng đọc: ' + dubVoice);
                    }

                    function onDubVolumeChange(el) {
                        const v = parseInt(el.value, 10);
                        const val = document.getElementById('asDubVolVal');
                        if (val) val.textContent = v + '%';
                        saveAsSettings();
                    }

                    // ---- Tự chuyển tập ----
                    function toggleAutoNext(btn) {
                        btn.classList.toggle('on');
                        saveAsSettings();
                    }

                    // =======================================================
                    // 💾 LƯU CẤU HÌNH (localStorage) — load lại trang vẫn còn
                    // =======================================================
                    const AS_SAVE_KEY = 'asPlayerSettings.v1';

                    function saveAsSettings() {
                        try {
                            const video = document.getElementById('asVideoEl');
                            const autoNext = document.getElementById('asAutoNextSwitch');
                            const dubVol = document.getElementById('asDubVol');
                            const dubVoiceBtn = document.querySelector('#asDubVoices .as-tool-seg-btn.on');
                            const speedBtn = document.querySelector('#asSpeedSeg .as-tool-seg-btn.on');
                            const data = {
                                cc: {
                                    size: ccCfg.size, color: ccCfg.color,
                                    outline: ccCfg.outline, outlineColor: ccCfg.outlineColor,
                                    bg: ccCfg.bg, bgOpacity: ccCfg.bgOpacity,
                                    marginX: ccCfg.marginX, marginY: ccCfg.marginY,
                                    pushBottom: ccCfg.pushBottom
                                },
                                ccEnabled: (typeof subtitlesEnabled !== 'undefined') ? subtitlesEnabled : true,
                                dubEnabled: dubState === 'dub',
                                dubVoice: dubVoiceBtn ? dubVoiceBtn.textContent.trim() : dubVoice,
                                dubVolume: dubVol ? parseInt(dubVol.value, 10) : 50,
                                volume: video ? video.volume : 1,
                                muted: video ? video.muted : false,
                                speed: speedBtn ? parseFloat(speedBtn.dataset.speed) : 1,
                                autoNext: autoNext ? autoNext.classList.contains('on') : true
                            };
                            localStorage.setItem(AS_SAVE_KEY, JSON.stringify(data));
                            if (typeof applyRecSavedSubtitleStyle === 'function') {
                                applyRecSavedSubtitleStyle();
                            }
                        } catch (e) { }
                    }

                    function loadAsSettings() {
                        try {
                            const raw = localStorage.getItem(AS_SAVE_KEY);
                            if (!raw) return null;
                            const data = JSON.parse(raw);
                            return (data && typeof data === 'object') ? data : null;
                        } catch (e) { return null; }
                    }

                    function applySavedSettings() {
                        const saved = loadAsSettings();
                        if (saved) {
                            if (saved.cc) {
                                ['size', 'color', 'outline', 'outlineColor', 'bg', 'bgOpacity', 'marginX', 'marginY', 'pushBottom'].forEach(k => {
                                    if (saved.cc[k] !== undefined && saved.cc[k] !== null) ccCfg[k] = saved.cc[k];
                                });
                                syncCcControls();
                            }
                            if (typeof saved.ccEnabled === 'boolean') setCcEnabled(saved.ccEnabled);
                            if (typeof saved.dubEnabled === 'boolean') setDubEnabled(saved.dubEnabled);
                            if (saved.dubVoice) {
                                dubVoice = saved.dubVoice;
                                document.querySelectorAll('#asDubVoices .as-tool-seg-btn').forEach(b => {
                                    b.classList.toggle('on', b.textContent.trim() === dubVoice);
                                });
                            }
                            if (saved.dubVolume !== undefined && saved.dubVolume !== null) {
                                const dv = document.getElementById('asDubVol');
                                const dvl = document.getElementById('asDubVolVal');
                                if (dv) dv.value = saved.dubVolume;
                                if (dvl) dvl.textContent = saved.dubVolume + '%';
                            }
                            if (typeof saved.autoNext === 'boolean') {
                                const an = document.getElementById('asAutoNextSwitch');
                                if (an) an.classList.toggle('on', saved.autoNext);
                            }
                            if (saved.speed) {
                                const speed = parseFloat(saved.speed);
                                const idx = PLAYBACK_SPEEDS.indexOf(speed);
                                if (idx >= 0) cinemaCurrentSpeedIdx = idx;
                                document.querySelectorAll('#asSpeedSeg .as-tool-seg-btn').forEach(b => {
                                    b.classList.toggle('on', parseFloat(b.dataset.speed) === speed);
                                });
                                const video = document.getElementById('asVideoEl');
                                if (video) video.playbackRate = speed;
                                const speedBtn = document.getElementById('asSpeedBtn');
                                if (speedBtn) speedBtn.textContent = speed + 'x';
                            }
                            if (saved.volume !== undefined && saved.volume !== null) {
                                const video = document.getElementById('asVideoEl');
                                if (video) {
                                    const v = parseFloat(saved.volume);
                                    video.volume = (isNaN(v) || v <= 0.05) ? 1 : Math.max(0.1, Math.min(1, v));
                                    video.muted = false; // Người dùng yêu cầu: luôn bật âm thanh khi user vào xem
                                }
                            }
                        }
                        const modal = document.getElementById('asTheaterModal');
                        const videoEl = document.getElementById('asVideoEl');
                        if (videoEl) {
                            if ((modal && modal.classList.contains('active')) || miniPlayerActive) {
                                videoEl.muted = false;
                                if (typeof videoEl.volume === 'number' && videoEl.volume <= 0.05) videoEl.volume = 1;
                            } else {
                                videoEl.muted = true;
                            }
                            videoEl.addEventListener('volumechange', updateVolumeIcon);
                        }
                        updateVolumeIcon();
                        syncVolumeSlider();
                        applyCcStyle();
                    }
                    document.addEventListener('DOMContentLoaded', applySavedSettings);

                    // ---- Chính sách autoplay của trình duyệt ----
                    function attemptAutoplay(videoEl, spinner) {
                        if (!videoEl) return;
                        const modal = document.getElementById('asTheaterModal');
                        const isTheaterActive = modal && modal.classList.contains('active');
                        if (!isTheaterActive && !miniPlayerActive) {
                            // Cả rạp chiếu lẫn mini player đều không mở -> tuyệt đối không play()
                            try { videoEl.pause(); videoEl.muted = true; } catch (e) { }
                            return;
                        }
                        // Người dùng yêu cầu: luôn bật âm thanh khi user vào xem
                        videoEl.muted = false;
                        if (typeof videoEl.volume === 'number' && videoEl.volume <= 0.05) videoEl.volume = 1;
                        if (typeof updateVolumeIcon === 'function') updateVolumeIcon();
                        if (typeof syncVolumeSlider === 'function') syncVolumeSlider();

                        const showPausedUI = () => {
                            if (spinner) spinner.classList.remove('active');
                            const playIcon = document.getElementById('asPlayIconSvg');
                            const pauseIcon = document.getElementById('asPauseIconSvg');
                            const centerPlayBtn = document.getElementById('asCenterPlayBtn');
                            if (playIcon) playIcon.style.display = 'block';
                            if (pauseIcon) pauseIcon.style.display = 'none';
                            if (centerPlayBtn) centerPlayBtn.classList.add('show');
                        };

                        const p = videoEl.play();
                        if (!p || typeof p.catch !== 'function') return;
                        p.catch(() => {
                            // Bị chặn autoplay có tiếng => thử phát tạm tắt tiếng để tránh khựng video
                            videoEl.muted = true;
                            if (typeof updateVolumeIcon === 'function') updateVolumeIcon();
                            const p2 = videoEl.play();
                            if (p2 && typeof p2.catch === 'function') p2.catch(showPausedUI);

                            // Ngay ở tương tác đầu tiên: bật lại tiếng và tiếp tục phát
                            const restoreSound = () => {
                                document.removeEventListener('click', restoreSound);
                                document.removeEventListener('touchstart', restoreSound);
                                document.removeEventListener('keydown', restoreSound);
                                window._asAutoplayCleanup = null;
                                const modal = document.getElementById('asTheaterModal');
                                if (!modal || !modal.classList.contains('active')) return;
                                if (!videoEl || !videoEl.src || videoEl.src === window.location.href || videoEl.paused) return;
                                videoEl.muted = false;
                                if (typeof videoEl.volume === 'number' && videoEl.volume <= 0.05) videoEl.volume = 1;
                                if (typeof updateVolumeIcon === 'function') updateVolumeIcon();
                                if (typeof syncVolumeSlider === 'function') syncVolumeSlider();
                                const p3 = videoEl.play();
                                if (p3 && p3.catch) p3.catch(() => { });
                            };
                            window._asAutoplayCleanup = () => {
                                document.removeEventListener('click', restoreSound);
                                document.removeEventListener('touchstart', restoreSound);
                                document.removeEventListener('keydown', restoreSound);
                            };
                            document.addEventListener('click', restoreSound, { once: true });
                            document.addEventListener('touchstart', restoreSound, { once: true });
                            document.addEventListener('keydown', restoreSound, { once: true });
                        });
                    }

                    // ---- Toàn màn hình ----
                    let _fsSyncTimer = null;
                    function syncFullscreenClass() {
                        const modal = document.getElementById('asTheaterModal');
                        if (!modal) return;
                        const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
                        const isFs = !!(fsEl && (fsEl === modal || modal.contains(fsEl)));
                        modal.classList.toggle('cinema-fs', isFs);
                        if (isFs) {
                            hoistToolPops();
                            if (!_fsSyncTimer) {
                                // Polling dự phòng: một số trình duyệt không bắn fullscreenchange kịp
                                _fsSyncTimer = setInterval(() => {
                                    const curFs = document.fullscreenElement || document.webkitFullscreenElement;
                                    if (!curFs) {
                                        clearInterval(_fsSyncTimer);
                                        _fsSyncTimer = null;
                                        modal.classList.remove('cinema-fs');
                                    }
                                }, 400);
                            }
                        } else {
                            if (_fsSyncTimer) {
                                clearInterval(_fsSyncTimer);
                                _fsSyncTimer = null;
                            }
                        }
                    }
                    document.addEventListener('fullscreenchange', syncFullscreenClass);
                    document.addEventListener('webkitfullscreenchange', syncFullscreenClass);

                    /* =======================================================
                       🛟 CỨU LỖI "FULLSCREEN MA": khi vào fullscreen rồi rời trang
                       (bấm poster, mở rạp chiếu, quay lại...) trình duyệt có thể KHÔNG
                       tự thoát. Khi đó lớp fullscreen bám lại che toàn trang: mọi thứ
                       bị mờ và KHÔNG BẤM ĐƯỢC GÌ.
                       => Kiểm định kỳ: phần tử đang fullscreen mà bị ẩn/Gỡ khỏi DOM thì
                          thoát fullscreen ngay để trả quyền điều khiển về cho trang.
                       ======================================================= */
                    function isFullscreenElementAlive() {
                        const el = document.fullscreenElement || document.webkitFullscreenElement;
                        if (!el) return true;
                        // Bị gỡ khỏi DOM
                        if (!el.isConnected) return false;
                        // Bị ẩn (display:none ở chính nó hoặc bất kỳ cha nào)
                        let node = el;
                        while (node && node.nodeType === 1) {
                            let hidden = false;
                            try { hidden = node.style && node.style.display === 'none'; } catch (e) { }
                            if (hidden) return false;
                            node = node.parentElement;
                        }
                        return true;
                    }

                    function fullscreenWatchdog() {
                        const fs = document.fullscreenElement || document.webkitFullscreenElement;
                        if (fs && !isFullscreenElementAlive()) {
                            syncFullscreenClass();
                            const exit = document.exitFullscreen || document.webkitExitFullscreen;
                            if (exit) {
                                (exit.call(document) || Promise.resolve()).catch(() => { });
                            }
                            syncFullscreenClass();
                        }
                    }
                    setInterval(fullscreenWatchdog, 600);
                    // Chỉ chạy khi quay lại tab (tránh tốn pin khi ẩn)
                    document.addEventListener('visibilitychange', fullscreenWatchdog);

                    // Rời trang Đề xuất hoặc mở rạp chiếu thì buộc thoát fullscreen trước
                    function forceExitFullscreen() {
                        const fs = document.fullscreenElement || document.webkitFullscreenElement;
                        if (!fs) return;
                        const exit = document.exitFullscreen || document.webkitExitFullscreen;
                        if (exit) (exit.call(document) || Promise.resolve()).catch(() => { });
                        syncFullscreenClass();
                    }

                    /* =======================================================
                       📱 HEADER THEO CUỘN TRANG (mobile)
                       Trang phim ngắn không nạp sticky-nav.js của site nên phải tự gắn
                       class 'scrolled' cho header:
                         • đầu trang (chưa cuộn) -> header trong suốt, poster hiện ra phía sau
                         • cuộn xuống (>50px)    -> header có nền đặc như trang thường
                       ======================================================= */
                    (function bindHeaderScrollState() {
                        let ticking = false;
                        const header = () => document.getElementById('sofa-header') || document.querySelector('header');

                        /* Helper an toàn: trình duyệt nào cũng có setProperty/removeProperty,
                           nhưng vẫn phòng khi style object bị thay bằng object thường. */
                        const setInline = (h, prop, val) => {
                            if (!h || !h.style) return;
                            if (typeof h.style.setProperty === 'function') h.style.setProperty(prop, val, 'important');
                            else h.style[prop] = val;
                        };
                        const clearInline = (h, prop) => {
                            if (!h || !h.style) return;
                            if (typeof h.style.removeProperty === 'function') h.style.removeProperty(prop);
                            else if (typeof h.style.setProperty === 'function') h.style.setProperty(prop, '');
                            else delete h.style[prop];
                        };

                        /* Ép header trong suốt ở đầu trang bằng INLINE style.
                           Cần thiết vì một số file CSS (mobile-viewport-fix.css) set
                           'background: #13151b !important' cho cả trạng thái chưa cuộn,
                           đủ sức thắng rule CSS thường của trang này. */
                        const forceTransparent = (h) => {
                            if (!h) return;
                            setInline(h, 'background', 'transparent');
                            setInline(h, 'background-color', 'transparent');
                            setInline(h, 'background-image', 'none');
                            setInline(h, 'border', 'none');
                            setInline(h, 'border-bottom', 'none');
                            setInline(h, 'box-shadow', 'none');
                            setInline(h, 'backdrop-filter', 'none');
                            setInline(h, '-webkit-backdrop-filter', 'none');
                        };

                        const releaseTransparent = (h) => {
                            if (!h) return;
                            ['background', 'background-color', 'background-image', 'border', 'border-bottom',
                                'box-shadow', 'backdrop-filter', '-webkit-backdrop-filter'].forEach(p => clearInline(h, p));
                        };

                        const sync = () => {
                            const h = header();
                            if (!h) { ticking = false; return; }
                            const top = window.pageYOffset || 0;
                            const isLight = document.documentElement.classList.contains('light-mode');

                            // Luôn dọn sạch inline styles cũ của theme trước để không bị dính màu nền kem
                            releaseTransparent(h);

                            if (top > 50) {
                                if (isLight) {
                                    setInline(h, 'background', 'rgba(250, 247, 242, 0.98)');
                                    setInline(h, 'background-color', '#faf7f2');
                                    setInline(h, 'border-bottom', '1px solid #e7e0d3');
                                    setInline(h, 'box-shadow', '0 4px 20px rgba(78, 64, 45, 0.08)');
                                    setInline(h, 'backdrop-filter', 'blur(12px)');
                                    setInline(h, '-webkit-backdrop-filter', 'blur(12px)');
                                } else {
                                    // Chế độ tối khi cuộn: dọn sạch inline styles để CSS dark header (#11141a) tự xử lý
                                    releaseTransparent(h);
                                }
                                h.classList.add('scrolled');
                                h.classList.add('sofa-header-scrolled');
                            } else {
                                // 🌟 Ở ĐẦU TRANG (top <= 50): Header LUÔN trong suốt hoàn toàn ở cả Dark Mode lẫn Light Mode
                                // để poster phim ở /phim-ngan và /phim-ngan/thong-tin tràn sát mép trên header như ban đầu!
                                const isLibraryOrSearch = document.body.classList.contains('page-library-mode') ||
                                    document.body.classList.contains('page-search-mode') ||
                                    (document.getElementById('asLibraryView') && document.getElementById('asLibraryView').style.display !== 'none') ||
                                    (document.getElementById('asSearchView') && document.getElementById('asSearchView').style.display !== 'none');

                                if (isLibraryOrSearch) {
                                    if (isLight) {
                                        setInline(h, 'background', 'rgba(250, 247, 242, 0.98)');
                                        setInline(h, 'background-color', '#faf7f2');
                                        setInline(h, 'border-bottom', '1px solid #e7e0d3');
                                        setInline(h, 'box-shadow', '0 4px 20px rgba(78, 64, 45, 0.08)');
                                    } else {
                                        releaseTransparent(h);
                                    }
                                } else {
                                    forceTransparent(h);
                                }
                                h.classList.remove('scrolled');
                                h.classList.remove('sofa-header-scrolled');
                            }
                            ticking = false;
                        };
                        const onScroll = () => {
                            if (ticking) return;
                            ticking = true;
                            if (window.requestAnimationFrame) window.requestAnimationFrame(sync);
                            else setTimeout(sync, 60);
                        };
                        window.addEventListener('scroll', onScroll, { passive: true });
                        window.addEventListener('resize', onScroll, { passive: true });
                        window.addEventListener('pageshow', sync);

                        // 🌟 Theo dõi thay đổi class 'light-mode' trên thẻ <html> bằng MutationObserver để phản ứng TỨC THÌ
                        try {
                            const observer = new MutationObserver((mutations) => {
                                for (const m of mutations) {
                                    if (m.attributeName === 'class') {
                                        sync();
                                        break;
                                    }
                                }
                            });
                            observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
                        } catch (e) { }

                        // Lắng nghe các event đổi theme từ floating-dock hoặc localStorage
                        window.addEventListener('aphim:theme-change', sync);
                        window.addEventListener('themeChanged', sync);
                        window.addEventListener('storage', (e) => {
                            if (e.key === 'aphim_theme' || e.key === 'cinestream_theme') sync();
                        });

                        if (document.readyState === 'loading') {
                            document.addEventListener('DOMContentLoaded', sync);
                        } else {
                            sync();
                        }
                    })();

                    /* Gọi mỗi khi đóng rạp chiếu: nếu rạp chiếu đang giữ fullscreen thì
                       thoát ngay, tránh lớp fullscreen kẹt lại che toàn trang (mất click) */
                    function cleanupTheaterFs() {
                        const fs = document.fullscreenElement || document.webkitFullscreenElement;
                        if (!fs) { syncFullscreenClass(); return; }
                        const modal = document.getElementById('asTheaterModal');
                        if (fs === modal || (modal && modal.contains(fs))) {
                            forceExitFullscreen();
                        } else {
                            syncFullscreenClass();
                        }
                    }

                    // Gắn sự kiện video: có frame mới hoặc tua thì chụp lại nền
                    document.addEventListener('DOMContentLoaded', () => {
                        const videoEl = document.getElementById('asVideoEl');
                        if (!videoEl) return;

                        // Ẩn vòng quay ở MỌI đường dẫn: canplay/playing/loadeddata/timeupdate
                        const hideSpinnerAny = () => {
                            const sp = document.getElementById('asVideoSpinner');
                            if (sp) sp.classList.remove('active');
                        };
                        ['canplay', 'canplaythrough', 'playing', 'loadeddata', 'error', 'timeupdate'].forEach(ev => {
                            videoEl.addEventListener(ev, hideSpinnerAny);
                        });
                    });

                    // An toàn cuối (top-level, không phụ thuộc DOMContentLoaded):
                    // nếu video đã có khung hình hoặc đang phát mà spinner vẫn bật thì ẩn ngay
                    setInterval(() => {
                        const v = document.getElementById('asVideoEl');
                        const sp = document.getElementById('asVideoSpinner');
                        if (!v || !sp) return;
                        const hasFrame = v.readyState >= 1 || !v.paused || v.currentTime > 0;
                        if (hasFrame && sp.classList.contains('active')) {
                            sp.classList.remove('active');
                        }
                    }, 500);

                    function toggleSidebarDesc() {
                        const desc = document.getElementById('asSidebarDesc');
                        if (desc) desc.classList.toggle('expanded');
                    }

                    // =======================================================
                    // 📱 MOBILE CINEMA ACTIONS BAR AUTO-HIDE & SCREEN TAP INTERACTION
                    // =======================================================
                    let mobileActionsHideTimer = null;

                    function hideMobileCinemaActions() {
                        if (window.innerWidth > 991) return;
                        const actions = document.getElementById('asMobileCinemaActions');
                        if (actions) {
                            actions.classList.add('is-hidden');
                        }
                        if (mobileActionsHideTimer) {
                            clearTimeout(mobileActionsHideTimer);
                            mobileActionsHideTimer = null;
                        }
                    }

                    function showMobileCinemaActions(autoHideDelay = 3500) {
                        if (window.innerWidth > 991) return;
                        const actions = document.getElementById('asMobileCinemaActions');
                        if (actions) {
                            actions.classList.remove('is-hidden');
                        }
                        if (mobileActionsHideTimer) {
                            clearTimeout(mobileActionsHideTimer);
                            mobileActionsHideTimer = null;
                        }
                        if (autoHideDelay > 0) {
                            scheduleMobileCinemaActionsAutoHide(autoHideDelay);
                        }
                    }

                    function scheduleMobileCinemaActionsAutoHide(delay = 2500) {
                        if (window.innerWidth > 991) return;
                        if (mobileActionsHideTimer) {
                            clearTimeout(mobileActionsHideTimer);
                            mobileActionsHideTimer = null;
                        }
                        mobileActionsHideTimer = setTimeout(() => {
                            const v = document.getElementById('asVideoEl');
                            if (v && !v.paused) {
                                hideMobileCinemaActions();
                            }
                        }, delay);
                    }

                    function toggleMobileCinemaActions() {
                        if (window.innerWidth > 991) return;
                        const actions = document.getElementById('asMobileCinemaActions');
                        if (!actions) return;
                        const isHidden = actions.classList.contains('is-hidden');
                        if (isHidden) {
                            showMobileCinemaActions(3500);
                        } else {
                            hideMobileCinemaActions();
                        }
                    }

                    // =======================================================
                    // ⚡ TUA NHANH 5S (DOUBLE-TAP CẠNH TRÁI / PHẢI) & HIỆU ỨNG RIPPLE
                    // =======================================================
                    let lastCinemaTapTime = 0;
                    let lastCinemaTapSide = null;
                    let cinemaSingleTapTimeout = null;
                    let seekRippleTimer = null;

                    function showSeekRipple(side, text = '5s') {
                        const rippleId = (side === 'right') ? 'asSeekRippleRight' : 'asSeekRippleLeft';
                        const rippleEl = document.getElementById(rippleId);
                        if (!rippleEl) return;

                        rippleEl.classList.remove('active');
                        void rippleEl.offsetWidth; // Buộc reflow để kích hoạt lại animation ngay lập tức
                        rippleEl.classList.add('active');

                        const textEl = rippleEl.querySelector('.as-seek-text');
                        if (textEl && text) textEl.textContent = text;

                        if (seekRippleTimer) clearTimeout(seekRippleTimer);
                        seekRippleTimer = setTimeout(() => {
                            const l = document.getElementById('asSeekRippleLeft');
                            const r = document.getElementById('asSeekRippleRight');
                            if (l) l.classList.remove('active');
                            if (r) r.classList.remove('active');
                            seekRippleTimer = null;
                        }, 600);
                    }

                    function handleCinemaVideoClick(event) {
                        if (event) {
                            const target = event.target;
                            if (target && (target.closest('.as-mobile-cinema-actions') ||
                                target.closest('.as-cinema-bottom-bar-wrap') ||
                                target.closest('.as-cinema-topbar') ||
                                target.closest('.as-video-center-play-btn') ||
                                target.closest('.as-tool-pop') ||
                                target.closest('.as-mobile-cinema-sheet') ||
                                target.closest('.as-sub-notice') ||
                                target.closest('button'))) {
                                return;
                            }
                        }

                        // 💻 Trên Desktop: Click màn hình để phát / dừng video như bình thường
                        if (window.innerWidth > 991) {
                            toggleCinemaPlay();
                            return;
                        }

                        // 📱 Trên Mobile:
                        if (event) {
                            event.preventDefault();
                            event.stopPropagation();
                        }

                        // Xác định tọa độ chạm xem nằm ở nửa bên trái hay nửa bên phải video
                        const box = document.querySelector('.as-cinema-video-box') || document.getElementById('asVideoStage');
                        const rect = box ? box.getBoundingClientRect() : { left: 0, width: window.innerWidth };
                        let clickX = (event && typeof event.clientX === 'number' && event.clientX > 0) ? event.clientX : 0;
                        if (!clickX && event && event.changedTouches && event.changedTouches.length) {
                            clickX = event.changedTouches[0].clientX;
                        }
                        if (!clickX) clickX = window.innerWidth / 2;

                        const relativeX = clickX - rect.left;
                        const isRightSide = relativeX > (rect.width / 2);
                        const side = isRightSide ? 'right' : 'left';

                        const now = Date.now();
                        const timeDiff = now - lastCinemaTapTime;

                        // ⚡ KIỂM TRA DOUBLE TAP: Chạm 2 lần liên tiếp (< 360ms) vào cùng một cạnh
                        if (timeDiff < 360 && lastCinemaTapSide === side) {
                            // Hủy thao tác chạm đơn (không ẩn/hiện menu khi đang tua)
                            if (cinemaSingleTapTimeout) {
                                clearTimeout(cinemaSingleTapTimeout);
                                cinemaSingleTapTimeout = null;
                            }
                            lastCinemaTapTime = now;
                            lastCinemaTapSide = side;

                            if (side === 'right') {
                                skipCinemaTime(5);
                                showSeekRipple('right', '+5s');
                            } else {
                                skipCinemaTime(-5);
                                showSeekRipple('left', '-5s');
                            }
                            return;
                        }

                        // Ghi nhận lần chạm đầu tiên
                        lastCinemaTapTime = now;
                        lastCinemaTapSide = side;

                        // Đợi 260ms: nếu người dùng không chạm lần 2 -> thực hiện Single Tap bật/tắt menu icon bên phải
                        if (cinemaSingleTapTimeout) clearTimeout(cinemaSingleTapTimeout);
                        cinemaSingleTapTimeout = setTimeout(() => {
                            cinemaSingleTapTimeout = null;
                            lastCinemaTapTime = 0;
                            lastCinemaTapSide = null;
                            toggleMobileCinemaActions();
                        }, 260);
                    }

                    function toggleCinemaPlay() {
                        const videoEl = document.getElementById('asVideoEl');
                        const playIcon = document.getElementById('asPlayIconSvg');
                        const pauseIcon = document.getElementById('asPauseIconSvg');
                        const centerPlayBtn = document.getElementById('asCenterPlayBtn');
                        if (!videoEl) return;
                        if (videoEl.paused) {
                            videoEl.play().catch(() => { });
                            if (playIcon) playIcon.style.display = 'none';
                            if (pauseIcon) pauseIcon.style.display = 'block';
                            if (centerPlayBtn) centerPlayBtn.classList.remove('show');
                            scheduleMobileCinemaActionsAutoHide(2200);
                        } else {
                            videoEl.pause();
                            if (playIcon) playIcon.style.display = 'block';
                            if (pauseIcon) pauseIcon.style.display = 'none';
                            if (centerPlayBtn) centerPlayBtn.classList.add('show');
                            showMobileCinemaActions(0);
                        }
                    }

                    function skipCinemaTime(delta) {
                        const videoEl = document.getElementById('asVideoEl');
                        if (videoEl) {
                            videoEl.currentTime = Math.max(0, Math.min(videoEl.duration || 0, videoEl.currentTime + delta));
                        }
                    }

                    function cycleCinemaSpeed() {
                        const videoEl = document.getElementById('asVideoEl');
                        const speedBtn = document.getElementById('asSpeedBtn');
                        cinemaCurrentSpeedIdx = (cinemaCurrentSpeedIdx + 1) % PLAYBACK_SPEEDS.length;
                        const speed = PLAYBACK_SPEEDS[cinemaCurrentSpeedIdx];
                        if (videoEl) videoEl.playbackRate = speed;
                        if (speedBtn) speedBtn.textContent = `${speed}x`;
                        document.querySelectorAll('#asSpeedSeg .as-tool-seg-btn').forEach(b => {
                            b.classList.toggle('on', parseFloat(b.dataset.speed) === speed);
                        });
                        saveAsSettings();
                    }

                    function toggleCinemaWideMode() {
                        const stage = document.getElementById('asVideoStage');
                        const btn = document.getElementById('asCinemaWideBtn');
                        if (!stage) return;
                        const isWide = stage.classList.toggle('cinema-film-mode');
                        if (btn) btn.classList.toggle('active', isWide);
                    }

                    let dubState = 'origin';
                    let dubVoice = 'Nữ 1';
                    function cycleDubMode() {
                        const dubBtn = document.getElementById('asDubBtn');
                        if (dubState === 'origin') {
                            dubState = 'dub';
                            if (dubBtn) dubBtn.classList.add('active');
                            if (typeof window.showToast === 'function') window.showToast('Đang bật chế độ Thuyết minh Tiếng Việt (AI)', 'info');
                            else if (typeof showToolToast === 'function') showToolToast('Đang bật chế độ Thuyết minh Tiếng Việt (AI)');
                        } else {
                            dubState = 'origin';
                            if (dubBtn) dubBtn.classList.remove('active');
                            if (typeof window.showToast === 'function') window.showToast('Đang phát Âm thanh gốc + Vietsub', 'info');
                            else if (typeof showToolToast === 'function') showToolToast('Đang phát Âm thanh gốc + Vietsub');
                        }
                    }

                    function showMoreDramaOptions() {
                        const msg = 'Cài đặt phát: Tự động chuyển tập [Bật] • Chất lượng [Full HD 1080p]';
                        if (typeof window.showToast === 'function') window.showToast(msg, 'info');
                        else if (typeof showToolToast === 'function') showToolToast(msg);
                    }

                    function toggleCinemaFullscreen() {
                        const stage = document.getElementById('asTheaterModal');
                        if (!stage) return;
                        const isFs = document.fullscreenElement || document.webkitFullscreenElement;
                        if (!isFs) {
                            // Tự động ẩn sidebar khi bật toàn màn hình để video chiếm 100% diện tích
                            stage.classList.add('sidebar-hidden');
                            if (stage.requestFullscreen) {
                                stage.requestFullscreen().catch(() => { });
                            } else if (stage.webkitRequestFullscreen) {
                                stage.webkitRequestFullscreen();
                            } else if (stage.msRequestFullscreen) {
                                stage.msRequestFullscreen();
                            }
                        } else {
                            if (document.exitFullscreen) {
                                document.exitFullscreen().catch(() => { });
                            } else if (document.webkitExitFullscreen) {
                                document.webkitExitFullscreen();
                            }
                        }
                        setTimeout(syncFullscreenClass, 60);
                    }

                    function toggleCinemaFitCover(e) {
                        if (e && e.stopPropagation) e.stopPropagation();
                        const modal = document.getElementById('asTheaterModal');
                        if (!modal) return;
                        const isCover = modal.classList.toggle('cinema-cover-mode');
                        const btn = document.getElementById('asFitCoverBtn');
                        if (btn) {
                            btn.classList.toggle('active', isCover);
                            btn.title = isCover ? 'Thu nhỏ vừa màn hình (Fit)' : 'Phóng to tràn viền (Cover)';
                        }
                    }

                    function onSeekbarInput(el) {
                        const videoEl = document.getElementById('asVideoEl');
                        const pct = parseFloat(el.value) || 0;
                        el.style.setProperty('--seek-pct', `${pct}%`);
                        if (videoEl && videoEl.duration) {
                            videoEl.currentTime = (pct / 100) * videoEl.duration;
                        }
                    }

                    function onSeekbarChange(el) {
                        onSeekbarInput(el);
                    }

                    function formatTimeSeconds(s) {
                        if (isNaN(s) || s < 0) return '00:00';
                        const mins = Math.floor(s / 60);
                        const secs = Math.floor(s % 60);
                        return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
                    }

                    // =======================================================
                    // 7. PLAY EPISODE & SYNC (ALL SCREENS)
                    // =======================================================
                    activeSubPoller = null;
                    let activeSubTarget = null;
                    readyBadgeInterval = null;

                    let _readyBadgeTimer = null;
                    function updateReadyEpisodesBadge(dramaId) {
                        if (!dramaId) return;
                        if (_readyBadgeTimer) clearTimeout(_readyBadgeTimer);
                        _readyBadgeTimer = setTimeout(async () => {
                            try {
                                const res = await fetch(`/phim-ngan/api/ready-subs?dramaId=${encodeURIComponent(dramaId)}`);
                                const data = await res.json();
                                if (data.success && Array.isArray(data.readyEpisodes)) {
                                    const readySet = new Set(data.readyEpisodes);
                                    const totalEps = (currentActiveDrama && (currentActiveDrama.totalEpisodes || (currentActiveDrama.episodes && currentActiveDrama.episodes.length))) || 50;

                                    // ⚡ Batch DOM update trong requestAnimationFrame để triệt tiêu Forced Reflow
                                    requestAnimationFrame(() => {
                                        document.querySelectorAll('.as-modal-ep-btn, .as-detail-ep-btn, .as-sidebar-ep-btn').forEach(btn => {
                                            const epNo = parseInt(btn.dataset.ep, 10);
                                            if (readySet.has(epNo)) {
                                                btn.classList.add('has-sub');
                                                btn.title = `Tập ${epNo}: Đã có Vietsub`;
                                            } else {
                                                btn.classList.remove('has-sub');
                                                btn.title = `Tập ${epNo}: Chưa dịch tới (Bấm xem để tự động dịch)`;
                                            }
                                        });

                                        const pickerLabel = document.getElementById('asModalEpPickerLabel');
                                        const progressBar = document.getElementById('asModalSubProgressBar');
                                        const readyCount = data.totalReady || readySet.size;

                                        if (pickerLabel) {
                                            pickerLabel.innerHTML = `Tổng ${totalEps} tập • <span style="color:var(--as-lime); font-weight:700;">${readyCount}/${totalEps} Vietsub</span>`;
                                        }
                                        if (progressBar) {
                                            const pct = Math.min(100, Math.round((readyCount / totalEps) * 100));
                                            progressBar.style.width = `${pct}%`;
                                        }

                                        const subCount = document.getElementById('asSidebarSubCount');
                                        const subTotal = document.getElementById('asSidebarSubTotal');
                                        if (subCount) subCount.textContent = readyCount;
                                        if (subTotal) subTotal.textContent = totalEps;

                                        if (readyCount >= totalEps && readyBadgeInterval) {
                                            clearInterval(readyBadgeInterval);
                                            readyBadgeInterval = null;
                                        }
                                    });
                                }
                            } catch (e) { }
                        }, 200);
                    }

                    function loadAndPlayDrama(drama, epNo = 1, seekTime = 0) {
                        currentActiveDrama = drama;
                        if (typeof syncDetailActionButtons === 'function') {
                            syncDetailActionButtons(drama);
                        }

                        const ambientBg = document.getElementById('asAmbientBg');
                        if (ambientBg && drama.cover) {
                            ambientBg.style.backgroundImage = `url('${drama.cover}')`;
                        }

                        // Render Sidebar Episodes & Tabs (Hình 3)
                        renderSidebarEpisodeChunks(drama.episodes || [], epNo);

                        const targetEpIdx = Math.max(0, epNo - 1);
                        playEpisodeByIndex(targetEpIdx, seekTime);

                        // On-demand fetch
                        fetch(`/phim-ngan/api/focus?dramaId=${encodeURIComponent(drama.id)}&ep=${epNo}`).catch(() => { });
                        updateReadyEpisodesBadge(drama.id);

                        if (readyBadgeInterval) clearInterval(readyBadgeInterval);
                        readyBadgeInterval = setInterval(() => {
                            const modal = document.getElementById('asTheaterModal');
                            if (!modal || !modal.classList.contains('active')) {
                                clearInterval(readyBadgeInterval);
                                readyBadgeInterval = null;
                                return;
                            }
                            if (currentActiveDrama) updateReadyEpisodesBadge(currentActiveDrama.id);
                        }, 3500);
                    }

                    function renderSidebarEpisodeChunks(episodes, activeEpNo = 1) {
                        const tabsWrap = document.getElementById('asSidebarChunkTabs');
                        const gridWrap = document.getElementById('asSidebarEpGrid');
                        const counterEl = document.getElementById('asSidebarEpCounter');
                        if (!tabsWrap || !gridWrap) return;

                        const totalEps = episodes.length;
                        if (counterEl) counterEl.textContent = `Tập ${activeEpNo} / ${totalEps}`;

                        const CHUNK_SIZE = 30;
                        const chunkCount = Math.ceil(totalEps / CHUNK_SIZE);
                        const activeChunk = Math.floor((activeEpNo - 1) / CHUNK_SIZE);

                        // Render Tabs 1 - 30, 31 - 51...
                        tabsWrap.innerHTML = '';
                        for (let i = 0; i < chunkCount; i++) {
                            const start = i * CHUNK_SIZE + 1;
                            const end = Math.min((i + 1) * CHUNK_SIZE, totalEps);
                            const btn = document.createElement('button');
                            btn.className = `as-sidebar-chunk-tab ${i === activeChunk ? 'active' : ''}`;
                            btn.textContent = `${start} – ${end}`;
                            btn.onclick = () => {
                                document.querySelectorAll('.as-sidebar-chunk-tab').forEach((t, idx) => t.classList.toggle('active', idx === i));
                                renderSidebarChunkGrid(episodes, i, CHUNK_SIZE, activeEpNo);
                            };
                            tabsWrap.appendChild(btn);
                        }

                        renderSidebarChunkGrid(episodes, activeChunk, CHUNK_SIZE, activeEpNo);
                    }

                    function renderSidebarChunkGrid(episodes, chunkIndex, chunkSize, activeEpNo) {
                        const gridWrap = document.getElementById('asSidebarEpGrid');
                        if (!gridWrap) return;
                        gridWrap.innerHTML = '';

                        const startIdx = chunkIndex * chunkSize;
                        const endIdx = Math.min((chunkIndex + 1) * chunkSize, episodes.length);

                        for (let i = startIdx; i < endIdx; i++) {
                            const ep = episodes[i];
                            const epNo = ep.no || (i + 1);
                            const btn = document.createElement('button');
                            btn.className = `as-sidebar-ep-btn as-modal-ep-btn ${epNo === activeEpNo ? 'active' : ''}`;
                            btn.id = `asSidebarBtn_${i}`;
                            btn.dataset.ep = epNo;
                            const badgeHtml = '<span class="as-ep-badge">3s</span>';
                            const checkHtml = '<span class="as-ep-check"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span>';
                            btn.innerHTML = `<span class="as-ep-num">${epNo}</span>${checkHtml}${badgeHtml}`;
                            btn.title = `Tập ${epNo}`;
                            btn.onclick = () => playEpisodeByIndex(i);
                            gridWrap.appendChild(btn);
                        }

                        if (currentActiveDrama) {
                            updateReadyEpisodesBadge(currentActiveDrama.id);
                        }
                    }

                    /* =======================================================
                       [MOBILE CINEMA] Đồng bộ thông tin phim hiển thị góc dưới bên trái
                       ======================================================= */
                    /* =======================================================
                       [MOBILE FS] Toàn màn hình: ẩn toàn bộ icon bên phải + thông tin phim
                       - Dùng Fullscreen API của trình duyệt khi có
                       - Dự phòng "toàn màn trong app" (class mobile-fs) cho iOS Safari
                       ======================================================= */
                    function toggleMobileCinemaFullscreen(ev) {
                        if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
                        const modal = document.getElementById('asTheaterModal');
                        if (!modal) return;

                        const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
                        // Đang ở chế độ toàn màn hình -> thoát và phục hồi lại đầy đủ giao diện công cụ bên phải
                        if (fsEl || modal.classList.contains('mobile-fs') || modal.classList.contains('cinema-fs')) {
                            const exit = document.exitFullscreen || document.webkitExitFullscreen;
                            if (fsEl && exit) (exit.call(document) || Promise.resolve()).catch(() => { });
                            modal.classList.remove('mobile-fs');
                            modal.classList.remove('cinema-fs');
                            return;
                        }

                        // Đóng mọi sheet/popover đang mở để vào full cho sạch
                        if (typeof closeMobileCinemaSheet === 'function') closeMobileCinemaSheet();
                        if (typeof closeToolPop === 'function') closeToolPop();

                        // Luôn thêm class mobile-fs để ẩn các nút và hiện nút ESC góc trái trên ngay lập tức
                        modal.classList.add('mobile-fs');

                        // Thử Fullscreen API thật nếu thiết bị hỗ trợ
                        const req = modal.requestFullscreen || modal.webkitRequestFullscreen;
                        if (req) {
                            try {
                                const p = req.call(modal);
                                if (p && typeof p.catch === 'function') {
                                    p.catch(() => { });
                                }
                            } catch (e) { }
                        }
                    }

                    // Khi toàn màn hình thật bị tắt (nút back, Esc) thì dọn class dự phòng
                    document.addEventListener('fullscreenchange', function () {
                        const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
                        if (!fsEl) {
                            const modal = document.getElementById('asTheaterModal');
                            if (modal) modal.classList.remove('mobile-fs');
                            const recView = document.getElementById('asRecommendView');
                            if (recView) recView.classList.remove('rec-mobile-fs');
                        }
                    });

                    function syncMobileDramaInfo(title, epNo, totalEps) {
                        const t = document.getElementById('asMobileDramaTitle');
                        if (t) t.textContent = title || '';
                        const e = document.getElementById('asMobileDramaEp');
                        if (e) e.textContent = `Tập ${epNo} / ${totalEps}`;
                    }

                    /* =======================================================
                       [MOBILE CINEMA] Bottom Sheet: mở danh sách tập / bình luận
                       ======================================================= */
                    function openMobileCinemaSheet(mode, ev) {
                        if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
                        if (typeof mobileActionsHideTimer !== 'undefined' && mobileActionsHideTimer) {
                            clearTimeout(mobileActionsHideTimer);
                            mobileActionsHideTimer = null;
                        }
                        const sidebar = document.getElementById('asCinemaSidebar');
                        const backdrop = document.getElementById('asMobileSheetBackdrop');
                        const titleEl = document.getElementById('asMobileSheetTitle');
                        if (!sidebar) return;

                        // Đóng mọi popover công cụ đang mở để sheet là lớp trên cùng
                        if (typeof closeToolPop === 'function') closeToolPop();

                        sidebar.classList.add('mobile-sheet-open');
                        if (backdrop) {
                            backdrop.classList.add('active');
                            backdrop.style.pointerEvents = 'auto';
                        }

                        const wantEpisodes = (mode !== 'comments');
                        if (titleEl) titleEl.textContent = wantEpisodes ? 'Danh sách tập' : 'Bình luận';

                        // ⚡ Khi user ấn vào ô tập: tự động ở trên đầu, KHÔNG cuộn xuống cuối
                        sidebar.scrollTop = 0;
                        try { sidebar.scrollTo({ top: 0, behavior: 'instant' }); } catch (e) { }

                        // Chỉ khi người dùng chọn mở bình luận mới cuộn xuống khối bình luận
                        if (!wantEpisodes) {
                            const cBlock = sidebar.querySelector('.as-sidebar-comments-block');
                            if (cBlock) {
                                setTimeout(() => {
                                    try { cBlock.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { }
                                }, 80);
                            }
                        }
                        document.body.style.overflow = 'hidden';
                    }

                    function closeMobileCinemaSheet() {
                        const sidebar = document.getElementById('asCinemaSidebar');
                        const backdrop = document.getElementById('asMobileSheetBackdrop');
                        if (sidebar) sidebar.classList.remove('mobile-sheet-open');
                        if (backdrop) {
                            backdrop.classList.remove('active');
                            backdrop.style.pointerEvents = 'none';
                        }
                        // Chỉ khôi phục cuộn trang nếu rạp chiếu không còn hoạt động
                        const modal = document.getElementById('asTheaterModal');
                        if (modal && modal.classList.contains('active')) document.body.style.overflow = 'hidden';
                        else document.body.style.overflow = '';

                        if (typeof scheduleMobileCinemaActionsAutoHide === 'function') {
                            scheduleMobileCinemaActionsAutoHide(2500);
                        }
                    }

                    const ALLSHORTS_KEY_B64 = "223QON86QMVdNyCOZumR4ZLNUmiltER1x4ioU6qCPUs=";
                    let allshortsCryptoKey = null;

                    async function getAllshortsCryptoKey() {
                        if (allshortsCryptoKey) return allshortsCryptoKey;
                        const raw = Uint8Array.from(atob(ALLSHORTS_KEY_B64), c => c.charCodeAt(0));
                        allshortsCryptoKey = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
                        return allshortsCryptoKey;
                    }

                    async function decryptAllshortsPayload(b64) {
                        const raw = Uint8Array.from(atob(b64.trim()), c => c.charCodeAt(0));
                        const iv = raw.subarray(0, 12);
                        const ciphertext = raw.subarray(12);
                        const key = await getAllshortsCryptoKey();
                        const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
                        return JSON.parse(new TextDecoder().decode(decrypted));
                    }

                    async function tryFetchAllshortsStream(provider, dramaId, epNo) {
                        try {
                            // ✅ Sửa: Gọi qua backend proxy thay vì trực tiếp allshorts.net (tránh CORS + 403)
                            const url = `/phim-ngan/api/get-stream?dramaId=${dramaId}&ep=${epNo}`;
                            const res = await fetch(url);
                            if (res.ok) {
                                const json = await res.json();
                                if (json.success && json.streamUrl) return json.streamUrl;
                            }
                        } catch (e) {
                            console.warn('[Stream Fetch] Error:', e.message);
                        }
                        return null;
                    }

                    // 🚀 Client-side Narto Direct Extractor: giải mã payload JWT narto để kết nối trực tiếp CDN, giảm 1 trạm trung gian
                    function extractDirectMediaUrlClient(url) {
                        if (!url || typeof url !== 'string') return url;
                        if (url.includes('narto-drama.com/e/')) {
                            try {
                                const tokenMatch = url.match(/\/e\/[ms]\/([A-Za-z0-9_-]+)/);
                                if (tokenMatch && tokenMatch[1]) {
                                    const b64 = tokenMatch[1].replace(/-/g, '+').replace(/_/g, '/');
                                    const rawPayload = decodeURIComponent(escape(atob(b64)));
                                    const data = JSON.parse(rawPayload);
                                    if (data && data.src && data.src.startsWith('http')) {
                                        return data.src;
                                    }
                                }
                            } catch (e) { }
                        }
                        return url;
                    }

                    // 🚀 Factory khởi tạo HLS.js siêu tối ưu cho Mobile (progressive buffer, prefetch frag 1, lowLatencyMode false)
                    function createOptimizedHls(customOpts = {}) {
                        return new Hls(Object.assign({
                            enableWorker: true,
                            lowLatencyMode: false, // ⚡ VOD PHẢI LÀ FALSE: Tránh stall / rebuffer trên mạng 4G/5G
                            startFragPrefetch: true, // ⚡ Tải trước phân đoạn video đầu tiên ngay khi manifest đang parse
                            progressive: true, // ⚡ Bơm dữ liệu vào SourceBuffer tức thì khi tải từng chunk, không chờ full 3MB TS
                            testBandwidth: false, // ⚡ Bỏ qua test băng thông ban đầu, phát ngay với initial level
                            maxBufferLength: 15, // ⚡ Tối ưu RAM cho mobile (15s đệm phía trước)
                            maxMaxBufferLength: 30,
                            maxBufferSize: 20 * 1024 * 1024, // 20MB buffer trần
                            maxBufferHole: 0.8, // ⚡ Bỏ qua khe hở timestamp nhỏ, không bị khựng video
                            backBufferLength: 10, // ⚡ Giải phóng bộ nhớ video phía sau để mobile không bị tràn RAM
                            nudgeOffset: 0.1,
                            nudgeMaxRetry: 5,
                            manifestLoadingTimeOut: 10000,
                            fragLoadingTimeOut: 15000
                        }, customOpts));
                    }

                    function playEpisodeByIndex(index, seekTime = 0) {
                        if (!currentActiveDrama || !currentActiveDrama.episodes || !currentActiveDrama.episodes[index]) return;

                        currentActiveEpIdx = index;
                        const ep = currentActiveDrama.episodes[index];
                        const epNo = ep.no || (index + 1);
                        const totalEps = currentActiveDrama.episodes.length;

                        // 🔍 Tự động khôi phục mốc thời gian đã lưu nếu seekTime chưa được truyền
                        if (seekTime <= 0 && typeof getSavedProgressForDrama === 'function') {
                            const saved = getSavedProgressForDrama(currentActiveDrama.id);
                            if (saved && saved.epNo === epNo && saved.currentTime > 0) {
                                seekTime = saved.currentTime;
                            }
                        }

                        const videoEl = document.getElementById('asVideoEl');
                        const spinner = document.getElementById('asVideoSpinner');
                        const counterEl = document.getElementById('asSidebarEpCounter');
                        const playIcon = document.getElementById('asPlayIconSvg');
                        const pauseIcon = document.getElementById('asPauseIconSvg');
                        const centerPlayBtn = document.getElementById('asCenterPlayBtn');

                        // Luôn bật âm thanh khi user mở tập xem
                        if (videoEl) {
                            videoEl.muted = false;
                            if (typeof videoEl.volume === 'number' && videoEl.volume <= 0.05) videoEl.volume = 1;
                            if (typeof updateVolumeIcon === 'function') updateVolumeIcon();
                            if (typeof syncVolumeSlider === 'function') syncVolumeSlider();
                        }

                        if (counterEl) counterEl.textContent = `Tập ${epNo} / ${totalEps}`;
                        syncMobileDramaInfo(currentActiveDrama.title, epNo, totalEps);

                        // Cập nhật URL sang dạng /xem/<id>?ep=N để load lại trang vẫn tự phát đúng tập CHỈ KHI RẠP CHIẾU ĐANG MỞ
                        const modal = document.getElementById('asTheaterModal');
                        if (!miniPlayerActive && modal && modal.classList.contains('active')) {
                            try {
                                document.title = `Xem Phim ${currentActiveDrama.title} Tập ${epNo} Full HD Vietsub | APhim Phim Ngắn`;
                                window.history.replaceState({}, '', `/phim-ngan/xem/${currentActiveDrama.id}?ep=${epNo}`);
                            } catch (e) { }
                        }

                        // Đang ở khung nhỏ: cập nhật tên phim + số tập trên khung nhỏ
                        if (miniPlayerActive) updateMiniInfo();

                        // Highlight buttons in sidebar & detail
                        document.querySelectorAll('.as-sidebar-ep-btn').forEach(b => {
                            b.classList.toggle('active', parseInt(b.dataset.ep, 10) === epNo);
                        });
                        document.querySelectorAll('.as-detail-ep-btn').forEach(b => {
                            b.classList.toggle('active', parseInt(b.dataset.ep, 10) === epNo);
                        });

                        // Update status text on detail view
                        const statusLabel = document.getElementById('asDetailStatusLabel');
                        if (statusLabel) statusLabel.textContent = `Đang xem: tập ${epNo}.`;
                        const playHeroLabel = document.getElementById('asPlayHeroLabel');
                        if (playHeroLabel) playHeroLabel.textContent = `Xem từ tập ${epNo}`;
                        if (window.innerWidth <= 991) { closeMobileCinemaSheet(); }

                        // ⚡ Kỹ thuật nạp thông minh: Tự bóc tách link direct CDN (bỏ qua proxy nếu CDN đã hỗ trợ CORS)
                        let streamUrl = '';
                        if (ep && (ep.streamUrl || ep.url)) {
                            let raw = (ep.streamUrl || ep.url).trim();
                            raw = extractDirectMediaUrlClient(raw);

                            if (raw.includes('cdn.vietshort.com')) {
                                streamUrl = `/phim-ngan/stream?sid=${encodeURIComponent(currentActiveDrama.id)}&vid=${encodeURIComponent(ep ? ep.id : epNo)}&rescue=1`;
                            } else if (raw.includes('vip.ffzy-play') || raw.includes('tiktokcdn.com') || raw.includes('cloudfront.net') || raw.includes('allshorts.net')) {
                                // ⚡ Phát trực tiếp siêu tốc từ CDN gốc không qua Node proxy
                                streamUrl = raw;
                            } else if ((raw.includes('.m3u8') || raw.includes('/e/m/')) && raw.startsWith('http') && !raw.includes('/phim-ngan/proxy-hls')) {
                                streamUrl = `/phim-ngan/proxy-hls?url=${encodeURIComponent(raw)}`;
                            } else {
                                streamUrl = raw;
                            }
                        } else {
                            streamUrl = `/phim-ngan/stream?sid=${encodeURIComponent(currentActiveDrama.id)}&vid=${encodeURIComponent(ep ? ep.id : (index + 1))}`;
                        }

                        // Tự động nâng cấp sang luồng 1080p Full HD trực tiếp từ ByteDance CDN nếu khác với luồng hiện tại
                        if (currentActiveDrama && !String(currentActiveDrama.id).startsWith('narto_') && (currentActiveDrama.source === 'hongguo' || currentActiveDrama.provider === 'hongguo' || String(currentActiveDrama.id).startsWith('76'))) {
                            tryFetchAllshortsStream(currentActiveDrama.provider || 'hongguo', currentActiveDrama.id, epNo).then(hdUrl => {
                                if (!hdUrl) return;
                                const cleanCurrent = streamUrl.replace('/phim-ngan/proxy-hls?url=', '');
                                const isSameStream = (cleanCurrent === hdUrl) || (decodeURIComponent(cleanCurrent) === hdUrl);
                                if (isSameStream) return; // ✅ Đã là luồng chuẩn, không hủy player đang nạp

                                if (currentActiveEpIdx === index && videoEl && !hasStartedPlaying) {
                                    console.log('[APhim Cinema] ⚡ Nâng cấp sang luồng 1080p Full HD ByteDance:', hdUrl);
                                    if (videoEl._hlsInstance) {
                                        try { videoEl._hlsInstance.destroy(); } catch (e) { }
                                        videoEl._hlsInstance = null;
                                    }
                                    if (hdUrl.includes('.m3u8') && typeof Hls !== 'undefined' && Hls.isSupported()) {
                                        const hls = createOptimizedHls();
                                        hls.loadSource(hdUrl);
                                        hls.attachMedia(videoEl);
                                        hls.on(Hls.Events.MANIFEST_PARSED, function () {
                                            attemptAutoplay(videoEl, spinner);
                                            performSeekOnce();
                                        });
                                        videoEl._hlsInstance = hls;
                                    } else {
                                        videoEl.src = hdUrl;
                                        videoEl.load();
                                        attemptAutoplay(videoEl, spinner);
                                    }
                                }
                            }).catch(() => { });
                        }

                        // Đảm bảo video nằm đúng trong khung chiếu
                        const videoStage = document.getElementById('asVideoStage');
                        const videoBox = videoStage && videoStage.querySelector('.as-cinema-video-box');
                        if (videoEl && videoBox && videoEl.parentElement !== videoBox) {
                            videoBox.appendChild(videoEl);
                            const overlay = document.getElementById('asSubOverlay');
                            if (overlay) videoBox.appendChild(overlay);
                        }

                        if (videoEl) {
                            if (spinner) spinner.classList.add('active');

                            // Thiết lập logic tua mốc thời gian đã lưu (seekTime)
                            videoEl._seekTargetTime = seekTime > 0 ? seekTime : 0;
                            videoEl._seekPerformed = false;
                            const performSeekOnce = () => {
                                if (videoEl._seekTargetTime > 0 && !videoEl._seekPerformed) {
                                    try {
                                        if (videoEl.duration && videoEl._seekTargetTime >= Math.max(0, videoEl.duration - 1)) {
                                            return;
                                        }
                                        videoEl.currentTime = videoEl._seekTargetTime;
                                        videoEl._seekPerformed = true;
                                        console.log(`[APhim Cinema] ⏩ Đã khôi phục mốc xem tập ${epNo}: ${videoEl._seekTargetTime}s`);
                                        if (typeof showToolToast === 'function') {
                                            showToolToast(`Đang tiếp tục xem từ ${formatTimeSeconds(videoEl._seekTargetTime)}`);
                                        }
                                    } catch (err) { }
                                }
                            };
                            ['loadedmetadata', 'canplay', 'playing'].forEach(evName => {
                                videoEl.addEventListener(evName, performSeekOnce, { passive: true });
                            });

                            // Dọn dẹp phiên Hls cũ và timer giải cứu cũ
                            if (videoEl._hlsInstance) {
                                try { videoEl._hlsInstance.destroy(); } catch (e) { }
                                videoEl._hlsInstance = null;
                            }
                            if (videoEl._rescueTimer) {
                                clearTimeout(videoEl._rescueTimer);
                                videoEl._rescueTimer = null;
                            }

                            // 🛡️ BẢO HIỂM GIẢI CỨU 8S: Tự động kích hoạt luồng cứu cánh nếu stream ngoài bị lỗi hoặc nghẽn
                            let hasStartedPlaying = false;
                            const triggerRescue = () => {
                                const m = document.getElementById('asTheaterModal');
                                const isTheaterActive = m && m.classList.contains('active');
                                if (!isTheaterActive && !miniPlayerActive) {
                                    return;
                                }
                                if (hasStartedPlaying) return;
                                hasStartedPlaying = true;
                                const rescueUrl = `/phim-ngan/stream?sid=${encodeURIComponent(currentActiveDrama.id)}&vid=${encodeURIComponent(ep ? ep.id : epNo)}&rescue=1`;
                                console.warn('[APhim Cinema] ⚡ Kích hoạt luồng cứu cánh siêu tốc:', rescueUrl);
                                if (videoEl._hlsInstance) {
                                    try { videoEl._hlsInstance.destroy(); } catch (e) { }
                                    videoEl._hlsInstance = null;
                                }
                                if (typeof Hls !== 'undefined' && Hls.isSupported()) {
                                    const rescueHls = createOptimizedHls();
                                    rescueHls.loadSource(rescueUrl);
                                    rescueHls.attachMedia(videoEl);
                                    rescueHls.on(Hls.Events.MANIFEST_PARSED, function () {
                                        attemptAutoplay(videoEl, spinner);
                                        performSeekOnce();
                                    });
                                    rescueHls.on(Hls.Events.ERROR, function (ev, errData) {
                                        if (errData && errData.fatal) {
                                            videoEl.src = rescueUrl;
                                            videoEl.load();
                                            attemptAutoplay(videoEl, spinner);
                                        }
                                    });
                                    videoEl._hlsInstance = rescueHls;
                                } else {
                                    videoEl.src = rescueUrl;
                                    videoEl.preload = 'auto';
                                    videoEl.load();
                                    attemptAutoplay(videoEl, spinner);
                                }
                            };

                            videoEl._rescueTimer = setTimeout(() => {
                                if (!hasStartedPlaying && videoEl.readyState < 2 && videoEl.paused) {
                                    triggerRescue();
                                }
                            }, 8000);

                            const isHls = streamUrl && streamUrl.includes('.m3u8');
                            if (isHls && typeof Hls !== 'undefined' && Hls.isSupported()) {
                                const hls = createOptimizedHls();
                                hls.loadSource(streamUrl);
                                hls.attachMedia(videoEl);
                                hls.on(Hls.Events.MANIFEST_PARSED, function () {
                                    attemptAutoplay(videoEl, spinner);
                                    performSeekOnce();
                                });
                                hls.on(Hls.Events.FRAG_LOADED, function () {
                                    hasStartedPlaying = true;
                                    if (videoEl._rescueTimer) clearTimeout(videoEl._rescueTimer);
                                    performSeekOnce();
                                });
                                hls.on(Hls.Events.ERROR, function (event, data) {
                                    if (data.fatal) {
                                        if (!streamUrl.includes('/phim-ngan/proxy-hls')) {
                                            console.warn('[APhim Cinema] Fallback direct HLS error sang proxy-hls:', streamUrl);
                                            const proxyUrl = `/phim-ngan/proxy-hls?url=${encodeURIComponent(streamUrl)}`;
                                            hls.loadSource(proxyUrl);
                                            return;
                                        }
                                        triggerRescue();
                                    }
                                });
                                videoEl._hlsInstance = hls;
                            } else {
                                // 🚀 Luồng trực tiếp MP4 hoặc Safari iOS native HLS (Khởi động tức thì < 100ms)
                                videoEl.src = streamUrl;
                                videoEl.preload = 'auto';
                                videoEl.load();
                                attemptAutoplay(videoEl, spinner);
                            }

                            // ⚡ Tải trước (Prefetch) metadata & DNS tập kế tiếp để chuyển tập 0ms
                            const nextEpIdx = index + 1;
                            if (currentActiveDrama.episodes && currentActiveDrama.episodes[nextEpIdx]) {
                                const nextEp = currentActiveDrama.episodes[nextEpIdx];
                                let nextRaw = (nextEp.streamUrl || nextEp.url || '').trim();
                                if (nextRaw) {
                                    nextRaw = extractDirectMediaUrlClient(nextRaw);
                                    try {
                                        const preLink = document.createElement('link');
                                        preLink.rel = 'prefetch';
                                        preLink.href = nextRaw;
                                        document.head.appendChild(preLink);
                                    } catch (e) { }
                                }
                            }

                            if (playIcon) playIcon.style.display = 'none';
                            if (pauseIcon) pauseIcon.style.display = 'block';
                            if (centerPlayBtn) centerPlayBtn.classList.remove('show');

                            videoEl.onerror = () => {
                                const m = document.getElementById('asTheaterModal');
                                const isTheaterActive = m && m.classList.contains('active');
                                if (!isTheaterActive && !miniPlayerActive) return;
                                if (!videoEl.src || videoEl.src === window.location.href || videoEl.src.endsWith('/')) return;
                                console.warn('[APhim Cinema] Video element error:', videoEl.src);
                                triggerRescue();
                            };

                            // Ẩn vòng quay khi video sẵn sàng/phát (Thuần Event-driven, không dùng polling setInterval gây forced reflow)
                            const hideSpinner = () => {
                                if (spinner && spinner.classList.contains('active')) spinner.classList.remove('active');
                            };
                            ['playing', 'canplay', 'canplaythrough', 'loadeddata', 'timeupdate'].forEach(ev => {
                                videoEl.addEventListener(ev, hideSpinner, { passive: true });
                            });
                            clearTimeout(videoEl._spinnerSafety);
                            videoEl._spinnerSafety = setTimeout(hideSpinner, 3500);

                            videoEl.onplaying = () => {
                                hasStartedPlaying = true;
                                if (videoEl._rescueTimer) clearTimeout(videoEl._rescueTimer);
                                hideSpinner();
                                if (playIcon) playIcon.style.display = 'none';
                                if (pauseIcon) pauseIcon.style.display = 'block';
                                if (centerPlayBtn) centerPlayBtn.classList.remove('show');
                                performSeekOnce();
                                if (typeof scheduleMobileCinemaActionsAutoHide === 'function') {
                                    scheduleMobileCinemaActionsAutoHide(2200);
                                }
                            };

                            videoEl.onpause = () => {
                                if (playIcon) playIcon.style.display = 'block';
                                if (pauseIcon) pauseIcon.style.display = 'none';
                                if (centerPlayBtn) centerPlayBtn.classList.add('show');
                                if (typeof showMobileCinemaActions === 'function') {
                                    showMobileCinemaActions(0);
                                }
                                if (videoEl.currentTime > 0) {
                                    saveContinueState(currentActiveDrama, epNo, videoEl.currentTime, videoEl.duration, true);
                                }
                            };

                            videoEl.onended = () => {
                                if (currentActiveEpIdx < currentActiveDrama.episodes.length - 1) {
                                    navigateDramaEpisode(1);
                                }
                            };

                            // Real-time Subtitle & Seekbar (Tối ưu hóa: Cache DOM nodes, không query lặp lại mỗi frame)
                            const curLabel = document.getElementById('asCurrentTimeLabel');
                            const durLabel = document.getElementById('asDurationLabel');
                            const seekbar = document.getElementById('asSeekbar');
                            const subOverlay = document.getElementById('asSubOverlay');

                            videoEl.ontimeupdate = () => {
                                const cur = videoEl.currentTime;
                                const dur = videoEl.duration || 0;

                                // ⚡ Tự động lưu tiến trình xem định kỳ mỗi 3.5 giây
                                const now = Date.now();
                                if (!videoEl._lastSaveTime || (now - videoEl._lastSaveTime > 3500)) {
                                    videoEl._lastSaveTime = now;
                                    if (cur > 0) {
                                        saveContinueState(currentActiveDrama, epNo, cur, dur);
                                    }
                                }

                                if (curLabel) curLabel.textContent = formatTimeSeconds(cur);
                                if (durLabel && dur) durLabel.textContent = formatTimeSeconds(dur);
                                if (seekbar && dur) {
                                    const pct = Math.min(100, Math.max(0, (cur / dur) * 100));
                                    seekbar.value = pct;
                                    seekbar.style.setProperty('--seek-pct', `${pct}%`);
                                }

                                if (!subtitlesEnabled || currentCues.length === 0) {
                                    if (subOverlay && subOverlay.textContent !== '') {
                                        subOverlay.textContent = '';
                                        subOverlay.style.display = 'none';
                                    }
                                    return;
                                }
                                const matchedCue = currentCues.find(c => cur >= c.start && cur <= c.end);
                                if (subOverlay) {
                                    if (matchedCue && matchedCue.text) {
                                        const cleanText = matchedCue.text.replace(/<[^>]*>/g, '').trim();
                                        if (subOverlay.textContent !== cleanText) {
                                            subOverlay.textContent = cleanText;
                                            subOverlay.style.display = cleanText ? 'block' : 'none';
                                        }
                                    } else if (subOverlay.textContent !== '') {
                                        subOverlay.textContent = '';
                                        subOverlay.style.display = 'none';
                                    }
                                }
                            };
                        }

                        // Load subtitle
                        loadEpisodeSubtitles(currentActiveDrama.id, epNo);

                        // Trigger on-demand focus for this ep
                        fetch(`/phim-ngan/api/focus?dramaId=${encodeURIComponent(currentActiveDrama.id)}&ep=${epNo}`).catch(() => { });
                        setTimeout(() => { updateReadyEpisodesBadge(currentActiveDrama.id); }, 1500);

                        // Save continue
                        saveContinueState(currentActiveDrama, epNo, seekTime > 0 ? seekTime : 0);
                    }

                    // =======================================================
                    // 8. SUBTITLE ENGINE
                    // =======================================================
                    currentCues = [];
                    let subtitlesEnabled = true;

                    function parseWebVTT(vttText) {
                        if (!vttText) return [];
                        const lines = vttText.split(/\r?\n/);
                        const cues = [];
                        let currentCue = null;
                        const timeRegex = /((?:\d{2}:)?\d{2}:\d{2}[.,]\d{3})\s*-->\s*((?:\d{2}:)?\d{2}:\d{2}[.,]\d{3})/;

                        function parseSeconds(tStr) {
                            if (!tStr) return 0;
                            const parts = tStr.trim().replace(',', '.').split(':');
                            if (parts.length === 3) {
                                return parseFloat(parts[0]) * 3600 + parseFloat(parts[1]) * 60 + parseFloat(parts[2]);
                            }
                            return parseFloat(parts[0]) * 60 + parseFloat(parts[1]);
                        }

                        for (let i = 0; i < lines.length; i++) {
                            const line = lines[i].trim();
                            const match = line.match(timeRegex);
                            if (match) {
                                currentCue = {
                                    start: parseSeconds(match[1]),
                                    end: parseSeconds(match[2]),
                                    text: ''
                                };
                                cues.push(currentCue);
                            } else if (currentCue && line && !line.match(/^\d+$/) && !line.startsWith('WEBVTT') && !line.startsWith('NOTE')) {
                                currentCue.text = currentCue.text ? (currentCue.text + '\n' + line) : line;
                            }
                        }
                        return cues;
                    }

                    let subNoticeTimeout = null;

                    function dismissSubNotice() {
                        const notice = document.getElementById('asSubNotice');
                        if (notice) notice.style.display = 'none';
                        if (subNoticeTimeout) clearTimeout(subNoticeTimeout);
                    }

                    function applySubtitleData(vttText, epNo, isEmbedded = false) {
                        const subOverlay = document.getElementById('asSubOverlay');
                        const ccBtn = document.getElementById('asCcBtn');
                        const notice = document.getElementById('asSubNotice');
                        const noticeText = document.getElementById('asSubNoticeText');

                        if (isEmbedded) {
                            currentCues = [];
                            if (subOverlay) {
                                subOverlay.textContent = '';
                                subOverlay.style.display = 'none';
                            }
                        } else {
                            currentCues = parseWebVTT(vttText);
                        }
                        if (ccBtn) ccBtn.classList.add('active');

                        // Cập nhật ngay phụ đề tại thời điểm hiện tại của video (kể cả khi video đang pause)
                        if (!isEmbedded && currentCues.length > 0 && subOverlay) {
                            const videoEl = document.getElementById('asCinemaVideo');
                            if (videoEl && typeof videoEl.currentTime === 'number') {
                                const cur = videoEl.currentTime;
                                const matchedCue = currentCues.find(c => cur >= c.start && cur <= c.end);
                                if (matchedCue && matchedCue.text) {
                                    const cleanText = matchedCue.text.replace(/<[^>]*>/g, '').trim();
                                    subOverlay.textContent = cleanText;
                                    subOverlay.style.display = cleanText ? 'block' : 'none';
                                }
                            }
                        }

                        // Mark button as has-sub
                        document.querySelectorAll(`.as-modal-ep-btn[data-ep="${epNo}"]`).forEach(b => {
                            b.classList.add('has-sub');
                            b.title = `Tập ${epNo}: Đã có Vietsub`;
                        });

                        if (notice && noticeText) {
                            noticeText.innerHTML = isEmbedded ? `✨ Phim đã tích hợp sẵn Vietsub 1080p` : `✨ Phụ đề Tiếng Việt đã sẵn sàng`;
                            notice.style.display = 'flex';
                            subNoticeTimeout = setTimeout(dismissSubNotice, 1500);
                        }
                    }

                    async function loadEpisodeSubtitles(dramaId, epNo) {
                        const subOverlay = document.getElementById('asSubOverlay');
                        const notice = document.getElementById('asSubNotice');
                        const noticeText = document.getElementById('asSubNoticeText');

                        if (subOverlay) subOverlay.textContent = '';
                        currentCues = [];
                        dismissSubNotice();

                        if (activeSubPoller) {
                            clearInterval(activeSubPoller);
                            activeSubPoller = null;
                        }
                        activeSubTarget = { dramaId, epNo };

                        if (notice && noticeText) {
                            noticeText.innerHTML = `✨ Đang đồng bộ phụ đề Tiếng Việt cho Tập ${epNo}...`;
                            notice.style.display = 'flex';
                        }

                        try {
                            const res = await fetch(`/phim-ngan/api/subtitle?dramaId=${encodeURIComponent(dramaId)}&ep=${epNo}`);
                            const data = await res.json();
                            if (data.success && data.vtt) {
                                applySubtitleData(data.vtt, epNo, Boolean(data.isEmbedded));
                                return;
                            }
                        } catch (err) { }

                        let attempts = 0;
                        activeSubPoller = setInterval(async () => {
                            attempts++;
                            const modal = document.getElementById('asTheaterModal');
                            if (!modal || !modal.classList.contains('active')) {
                                clearInterval(activeSubPoller);
                                activeSubPoller = null;
                                return;
                            }
                            if (!activeSubTarget || activeSubTarget.dramaId !== dramaId || activeSubTarget.epNo !== epNo) {
                                clearInterval(activeSubPoller);
                                activeSubPoller = null;
                                return;
                            }

                            try {
                                const pRes = await fetch(`/phim-ngan/api/subtitle?dramaId=${encodeURIComponent(dramaId)}&ep=${epNo}`);
                                const pData = await pRes.json();
                                if (pData.success && pData.vtt) {
                                    clearInterval(activeSubPoller);
                                    activeSubPoller = null;
                                    applySubtitleData(pData.vtt, epNo, Boolean(pData.isEmbedded));
                                    updateReadyEpisodesBadge(dramaId);
                                    return;
                                }
                            } catch (e) { }

                            if (attempts >= 18) {
                                clearInterval(activeSubPoller);
                                activeSubPoller = null;
                                if (notice && noticeText) {
                                    noticeText.innerHTML = `✨ Đang chuẩn bị phụ đề cho tập này...`;
                                    subNoticeTimeout = setTimeout(dismissSubNotice, 2500);
                                }
                            }
                        }, 1800);
                    }

                    function toggleSubtitles() {
                        subtitlesEnabled = !subtitlesEnabled;
                        const ccBtn = document.getElementById('asCcBtn');
                        const subOverlay = document.getElementById('asSubOverlay');
                        if (ccBtn) ccBtn.classList.toggle('active', subtitlesEnabled);
                        if (!subtitlesEnabled && subOverlay) {
                            subOverlay.textContent = '';
                        }
                    }

                    function navigateDramaEpisode(dir) {
                        if (!currentActiveDrama || !currentActiveDrama.episodes) return;
                        const nextIdx = currentActiveEpIdx + dir;
                        if (nextIdx >= 0 && nextIdx < currentActiveDrama.episodes.length) {
                            playEpisodeByIndex(nextIdx);
                        }
                    }

                    function closeDramaPlayer() {
                        backFromCinemaToDetail(true);
                    }

                    // Mở trực tiếp Rạp chiếu phim (Cinema Player /phim-ngan/xem/...)
                    async function openDramaPlayer(dramaId, epNo = 1, seekTime = 0) {
                        forceExitFullscreen();

                        // 🔍 Tự động tra cứu tiến trình xem phim đã lưu (cả tập phim & mốc giây xem)
                        if (seekTime <= 0 && typeof getSavedProgressForDrama === 'function') {
                            const saved = getSavedProgressForDrama(dramaId);
                            if (saved) {
                                if (epNo === 1 && saved.epNo > 1) epNo = saved.epNo;
                                if (saved.epNo === epNo && saved.currentTime > 0) {
                                    seekTime = saved.currentTime;
                                }
                            }
                        }

                        const cached = PN_DETAIL_CACHE.get(dramaId);
                        if (cached) {
                            currentActiveDrama = cached;
                            currentDetailDrama = cached;
                            startPlayingFromDetail(epNo, seekTime);
                            return;
                        }
                        try {
                            const res = await fetch(`/phim-ngan/detail/${encodeURIComponent(dramaId)}`);
                            const json = await res.json();
                            if (json.success && json.data) {
                                PN_DETAIL_CACHE.set(dramaId, json.data);
                                currentActiveDrama = json.data;   // Cập nhật trước khi phát
                                currentDetailDrama = json.data;
                                startPlayingFromDetail(epNo, seekTime);
                                return;
                            }
                        } catch (e) { }
                        window.location.href = `/phim-ngan/xem/${dramaId}?ep=${epNo}${seekTime > 0 ? `&t=${seekTime}` : ''}`;
                    }

                    // Mở rộng hoặc thu gọn danh sách Phim mới hôm nay để cân bằng với ô bộ lọc bên phải
                    function toggleReleasesList() {
                        const extras = document.querySelectorAll('.as-release-row-extra');
                        const textSpan = document.getElementById('asToggleReleasesText');
                        const iconSvg = document.getElementById('asToggleReleasesIcon');
                        if (!extras.length) return;

                        const isExpanded = extras[0].style.display === 'flex';
                        if (isExpanded) {
                            extras.forEach(el => el.style.display = 'none');
                            if (textSpan) textSpan.textContent = `Xem thêm ${extras.length} phim mới`;
                            if (iconSvg) iconSvg.style.transform = 'rotate(0deg)';
                            const section = document.querySelector('.as-two-col-left');
                            if (section) section.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                        } else {
                            extras.forEach(el => el.style.display = 'flex');
                            if (textSpan) textSpan.textContent = 'Thu gọn';
                            if (iconSvg) iconSvg.style.transform = 'rotate(180deg)';
                        }
                    }



