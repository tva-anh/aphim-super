/**
 * A PHIM — Mobile Bottom Navigation Bar JS (Cinema Pro Edition)
 * 5 Tabs: Phim ngắn — Khám phá — [Trang chủ Floating Gold Medallion] — Lịch sử — Tài khoản
 * Precision viewport-exact curved notch SVG, optical-keyline duotone SVGs, safe tactile feedback
 */
(function () {
    'use strict';

    function getCurrentUser() {
        try {
            if (typeof authService !== 'undefined' && authService && typeof authService.getCurrentUser === 'function') {
                const u = authService.getCurrentUser();
                if (u) return u;
            }
            const stored = localStorage.getItem('cinestream_user') || localStorage.getItem('user') || localStorage.getItem('A Phim_user') || localStorage.getItem('currentUser') || localStorage.getItem('aphim_admin_user');
            if (stored) return JSON.parse(stored);
        } catch (e) {}
        return null;
    }

    // Determine active tab based on window location (accurate neutral state on /phim & /xem-phim)
    function getActiveTab() {
        const path = window.location.pathname.toLowerCase();
        const search = window.location.search.toLowerCase();

        if (path.startsWith('/phim-ngan')) return 'phim-ngan';
        if (
            path.includes('danh-sach') ||
            path.includes('tat-ca') ||
            path.includes('the-loai') ||
            path.includes('quoc-gia') ||
            path.includes('tim-kiem') ||
            search.includes('phim-moi-cap-nhat') ||
            search.includes('list=')
        ) {
            return 'kham-pha';
        }
        if (path === '/' || path === '/index.html' || path === '') return 'home';
        if (path.includes('lich-su') || search.includes('tab=history')) return 'history';
        if (path.includes('profile') || path.includes('tai-khoan') || path.includes('login') || path.includes('register')) return 'account';

        // Movie detail (/phim/...) and watch (/xem-phim/...) stay neutral so no tab looks falsely active
        return '';
    }

    function isPhimNganPage() {
        const path = window.location.pathname.toLowerCase();
        return path.startsWith('/phim-ngan') || (document.body && document.body.classList.contains('page-phim-ngan'));
    }

    function getPhimNganActiveTab() {
        const path = window.location.pathname.toLowerCase();
        if (path.includes('/de-xuat')) return 'recommend';
        if (path.includes('/tim-kiem')) return 'search';
        if (path.includes('/thu-vien')) return 'library';
        return 'home';
    }

    /**
     * Generates a pixel-exact, mathematically concentric SVG surface for the current viewport width.
     * Uses true G1-tangent circular fillet arcs + a concentric circular cradle around the center orb
     * and embeds 6 Noel fairy-light beads flush along the top rim wire on the main cinema bar.
     */
    function buildNotchSvgMarkup(isPhimNgan) {
        const W = Math.max(320, Math.round(window.innerWidth || 390));
        const H = 62;
        const wireY = 0.8; // Flush top rim wire position
        const cx = W / 2;

        // Exact orb geometry per responsive breakpoint (matches bottom-nav.css)
        let orbCenterY = 5;   // 54px orb at top: -22px -> center y = +5px
        let cradleR = 33.5;   // uniform ~6.5px radial clearance around 27px orb
        let filletR = 13;     // smooth shoulder transition radius
        if (W <= 360) {
            orbCenterY = 5;   // 46px orb at top: -18px -> center y = +5px
            cradleR = 29;
            filletR = 11;
        } else if (W <= 390) {
            orbCenterY = 5;   // 50px orb at top: -20px -> center y = +5px
            cradleR = 31.2;
            filletR = 12;
        }

        // Exact tangent intersection between shoulder fillet (center y = filletR) and cradle (center y = orbCenterY)
        const sumR = cradleR + filletR;
        const dy = filletR - orbCenterY;
        const dx = Math.sqrt(Math.max(1, sumR * sumR - dy * dy));
        const tFrac = cradleR / sumR;
        const joinX = dx * tFrac;
        const joinY = orbCenterY + dy * tFrac;

        const lx0Num = cx - dx;
        const lx0 = lx0Num.toFixed(2);
        const lxt = (cx - joinX).toFixed(2);
        const rxt = (cx + joinX).toFixed(2);
        const rx0 = (cx + dx).toFixed(2);
        const jtY = joinY.toFixed(2);

        const fillPath = [
            `M 0,${H}`,
            `L 0,${wireY}`,
            `L ${lx0},${wireY}`,
            `A ${filletR} ${filletR} 0 0 1 ${lxt},${jtY}`,
            `A ${cradleR} ${cradleR} 0 0 0 ${rxt},${jtY}`,
            `A ${filletR} ${filletR} 0 0 1 ${rx0},${wireY}`,
            `L ${W},${wireY}`,
            `L ${W},${H}`,
            'Z'
        ].join(' ');

        const strokePath = [
            `M 0,${wireY}`,
            `L ${lx0},${wireY}`,
            `A ${filletR} ${filletR} 0 0 1 ${lxt},${(joinY + 0.35).toFixed(2)}`,
            `A ${cradleR} ${cradleR} 0 0 0 ${rxt},${(joinY + 0.35).toFixed(2)}`,
            `A ${filletR} ${filletR} 0 0 1 ${rx0},${wireY}`,
            `L ${W},${wireY}`
        ].join(' ');

        if (isPhimNgan) {
            return `
                <svg class="bn-bg-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
                    <defs>
                        <linearGradient id="bn-glass-fill-pn" x1="0%" y1="0%" x2="0%" y2="100%">
                            <stop offset="0%" stop-color="#131e15" stop-opacity="1"></stop>
                            <stop offset="100%" stop-color="#0b110d" stop-opacity="1"></stop>
                        </linearGradient>
                        <linearGradient id="bn-glass-stroke-pn" x1="0%" y1="0%" x2="100%" y2="0%">
                            <stop offset="0%" stop-color="rgba(255, 255, 255, 0.14)"></stop>
                            <stop offset="30%" stop-color="rgba(255, 255, 255, 0.20)"></stop>
                            <stop offset="50%" stop-color="rgba(163, 230, 53, 0.65)"></stop>
                            <stop offset="70%" stop-color="rgba(255, 255, 255, 0.20)"></stop>
                            <stop offset="100%" stop-color="rgba(255, 255, 255, 0.14)"></stop>
                        </linearGradient>
                    </defs>
                    <path class="bn-bg-fill" d="${fillPath}" fill="url(#bn-glass-fill-pn)" stroke="none"></path>
                    <path class="bn-bg-rim" d="${strokePath}" fill="none" stroke="url(#bn-glass-stroke-pn)" stroke-width="1.25" stroke-linecap="round"></path>
                </svg>
            `;
        }

        // 6 Festive Noel Fairy Bulbs threaded flush onto the top rim wire (3 left, 3 right — symmetric)
        // Separated from .bn-bg-svg (which has drop-shadow) into 3 ultra-light GPU compositor layers
        // so blinking runs with 0% repaint / 0% drop-shadow re-rasterization even on low-end Android.
        const bulbs = [
            { x: +(lx0Num * 0.18).toFixed(1), color: 'red',   group: 'odd'  },
            { x: +(lx0Num * 0.49).toFixed(1), color: 'green', group: 'even' },
            { x: +(lx0Num * 0.80).toFixed(1), color: 'gold',  group: 'odd'  },
            { x: +(W - lx0Num * 0.80).toFixed(1), color: 'blue',  group: 'even' },
            { x: +(W - lx0Num * 0.49).toFixed(1), color: 'red',   group: 'odd'  },
            { x: +(W - lx0Num * 0.18).toFixed(1), color: 'green', group: 'even' }
        ];

        const lightH = 18;
        const lightCy = 8.8; // top: -8px + 8.8px === exact +0.8px flush on top rim wire

        const shellNodes = bulbs.map(b =>
            `<circle class="bn-noel-shell bn-noel-shell-${b.color}" cx="${b.x}" cy="${lightCy}" r="3.65" stroke-width="1.1"></circle>`
        ).join('');

        const renderLitNodes = (groupName, suffix) => bulbs
            .filter(b => b.group === groupName)
            .map(b => `
                <circle class="bn-noel-halo" cx="${b.x}" cy="${lightCy}" r="7.5" fill="url(#bn-noel-halo-${b.color}-${suffix})"></circle>
                <circle class="bn-noel-core" cx="${b.x}" cy="${lightCy}" r="3.2" fill="url(#bn-noel-core-${b.color}-${suffix})"></circle>
                <circle class="bn-noel-glint" cx="${(b.x - 1.05).toFixed(1)}" cy="${(lightCy - 1.05).toFixed(1)}" r="0.95" fill="#ffffff" fill-opacity="0.92"></circle>
            `).join('');

        const buildLitDefs = (suffix) => `
            <defs>
                <radialGradient id="bn-noel-core-red-${suffix}" cx="40%" cy="35%" r="65%">
                    <stop offset="0%" stop-color="#ffffff"></stop>
                    <stop offset="38%" stop-color="#ff5a5f"></stop>
                    <stop offset="100%" stop-color="#dc2626"></stop>
                </radialGradient>
                <radialGradient id="bn-noel-core-green-${suffix}" cx="40%" cy="35%" r="65%">
                    <stop offset="0%" stop-color="#ffffff"></stop>
                    <stop offset="38%" stop-color="#4ade80"></stop>
                    <stop offset="100%" stop-color="#16a34a"></stop>
                </radialGradient>
                <radialGradient id="bn-noel-core-gold-${suffix}" cx="40%" cy="35%" r="65%">
                    <stop offset="0%" stop-color="#ffffff"></stop>
                    <stop offset="38%" stop-color="#ffe45e"></stop>
                    <stop offset="100%" stop-color="#f59e0b"></stop>
                </radialGradient>
                <radialGradient id="bn-noel-core-blue-${suffix}" cx="40%" cy="35%" r="65%">
                    <stop offset="0%" stop-color="#ffffff"></stop>
                    <stop offset="38%" stop-color="#38bdf8"></stop>
                    <stop offset="100%" stop-color="#2563eb"></stop>
                </radialGradient>
                <radialGradient id="bn-noel-halo-red-${suffix}" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stop-color="#ff4d57" stop-opacity="0.68"></stop>
                    <stop offset="100%" stop-color="#ff4d57" stop-opacity="0"></stop>
                </radialGradient>
                <radialGradient id="bn-noel-halo-green-${suffix}" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stop-color="#22c55e" stop-opacity="0.64"></stop>
                    <stop offset="100%" stop-color="#22c55e" stop-opacity="0"></stop>
                </radialGradient>
                <radialGradient id="bn-noel-halo-gold-${suffix}" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stop-color="#facc15" stop-opacity="0.72"></stop>
                    <stop offset="100%" stop-color="#facc15" stop-opacity="0"></stop>
                </radialGradient>
                <radialGradient id="bn-noel-halo-blue-${suffix}" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.68"></stop>
                    <stop offset="100%" stop-color="#38bdf8" stop-opacity="0"></stop>
                </radialGradient>
            </defs>
        `;

        return `
            <svg class="bn-bg-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
                <defs>
                    <linearGradient id="bn-glass-fill" x1="0%" y1="0%" x2="0%" y2="100%">
                        <stop offset="0%" stop-color="#161c2a" stop-opacity="1"></stop>
                        <stop offset="100%" stop-color="#0d111b" stop-opacity="1"></stop>
                    </linearGradient>
                    <linearGradient id="bn-glass-stroke" x1="0%" y1="0%" x2="100%" y2="0%">
                        <stop offset="0%" stop-color="rgba(203, 213, 225, 0.34)"></stop>
                        <stop offset="34%" stop-color="rgba(203, 213, 225, 0.42)"></stop>
                        <stop offset="50%" stop-color="rgba(250, 204, 21, 0.56)"></stop>
                        <stop offset="66%" stop-color="rgba(203, 213, 225, 0.42)"></stop>
                        <stop offset="100%" stop-color="rgba(203, 213, 225, 0.34)"></stop>
                    </linearGradient>
                </defs>
                <path class="bn-bg-fill" d="${fillPath}" fill="url(#bn-glass-fill)" stroke="none"></path>
                <path class="bn-bg-rim" d="${strokePath}" fill="none" stroke="url(#bn-glass-stroke)" stroke-width="1.3" stroke-linecap="round"></path>
            </svg>
            <div class="bn-noel-lights-wrap" aria-hidden="true">
                <svg class="bn-noel-layer bn-noel-shells-svg" viewBox="0 0 ${W} ${lightH}" preserveAspectRatio="none">${shellNodes}</svg>
                <svg class="bn-noel-layer bn-noel-lit-layer bn-noel-lit-odd" viewBox="0 0 ${W} ${lightH}" preserveAspectRatio="none">${buildLitDefs('odd')}${renderLitNodes('odd', 'odd')}</svg>
                <svg class="bn-noel-layer bn-noel-lit-layer bn-noel-lit-even" viewBox="0 0 ${W} ${lightH}" preserveAspectRatio="none">${buildLitDefs('even')}${renderLitNodes('even', 'even')}</svg>
            </div>
        `;
    }

    // Sculpted filled rounded Cinema Home vector (clean arched doorway, high clarity at 24px)
    const HOME_ICON_SVG = `
        <svg class="bn-center-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path class="bn-home-solid" d="M10.75 3.1a2 2 0 0 1 2.5 0l7.1 5.9a1.85 1.85 0 0 1 .65 1.41v8.34A2.25 2.25 0 0 1 18.75 21H15.5a1 1 0 0 1-1-1v-4.25a2.5 2.5 0 0 0-5 0V20a1 1 0 0 1-1 1H5.25A2.25 2.25 0 0 1 3 18.75v-8.34c0-.55.24-1.06.65-1.41l7.1-5.9Z" fill="currentColor"/>
        </svg>
    `;

    /* ────────────────────────────────────────────
       BUILD BOTTOM NAV DOCK
    ──────────────────────────────────────────── */
    function buildDock() {
        const existing = document.getElementById('bottom-nav-dock');
        if (existing) existing.remove();

        const dock = document.createElement('nav');
        dock.id = 'bottom-nav-dock';
        dock.setAttribute('aria-label', 'Bottom Navigation');

        // 🟢 ĐIỀU HƯỚNG RIÊNG KHI VÀO MỤC PHIM NGẮN TRÊN MOBILE (CHUẨN HEADER ĐỒNG BỘ)
        if (isPhimNganPage()) {
            dock.classList.add('bn-phim-ngan-mode');
            const pnActive = getPhimNganActiveTab();
            dock.innerHTML = `
                ${buildNotchSvgMarkup(true)}
                <div class="bn-safe-apron" aria-hidden="true"></div>

                <div class="bn-tabs-container">
                    <!-- 1. Về Phim Chính (Icon cũ giữ nguyên) -->
                    <a href="/" class="bn-tab" id="bn-tab-main-site" aria-label="Về Phim Chính" title="Quay lại trang chính APhim">
                        <svg class="bn-tab-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                            <path d="M19 12H5M5 12L11 6M5 12L11 18" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
                        </svg>
                        <span class="bn-tab-label">Về Phim</span>
                    </a>

                    <!-- 2. Đề xuất (Icon cũ giữ nguyên) -->
                    <a href="/phim-ngan/de-xuat" class="bn-tab ${pnActive === 'recommend' ? 'active' : ''}" id="bn-tab-pn-recommend" aria-label="Đề xuất" onclick="return handlePhimNganTabClick(event, 'recommend');">
                        <svg class="bn-tab-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                            <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/>
                        </svg>
                        <span class="bn-tab-label">Đề xuất</span>
                    </a>

                    <!-- 3. Nút tròn Trang chủ Phim Ngắn (Giữ icon mới, bỏ viền trắng) -->
                    <a href="/phim-ngan" class="bn-tab-center ${pnActive === 'home' ? 'active' : ''}" id="bn-tab-pn-home" aria-label="Trang chủ Phim Ngắn" onclick="return handlePhimNganTabClick(event, 'home');">
                        <div class="bn-center-circle bn-center-circle-lime">
                            ${HOME_ICON_SVG}
                        </div>
                        <span class="bn-center-indicator" aria-hidden="true"></span>
                    </a>

                    <!-- 4. Tìm kiếm (Icon cũ giữ nguyên) -->
                    <a href="/phim-ngan/tim-kiem" class="bn-tab ${pnActive === 'search' ? 'active' : ''}" id="bn-tab-pn-search" aria-label="Tìm kiếm" onclick="return handlePhimNganTabClick(event, 'search');">
                        <svg class="bn-tab-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                            <circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="1.4"/>
                            <line x1="16.5" y1="16.5" x2="21" y2="21" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
                        </svg>
                        <span class="bn-tab-label">Tìm kiếm</span>
                    </a>

                    <!-- 5. Thư viện (Icon cũ giữ nguyên) -->
                    <a href="/phim-ngan/thu-vien" class="bn-tab ${pnActive === 'library' ? 'active' : ''}" id="bn-tab-pn-library" aria-label="Thư viện" onclick="return handlePhimNganTabClick(event, 'library');">
                        <svg class="bn-tab-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                            <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" stroke="currentColor" stroke-width="1.35"/>
                            <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" stroke="currentColor" stroke-width="1.35"/>
                            <line x1="8" y1="6" x2="16" y2="6" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/>
                            <line x1="8" y1="10" x2="14" y2="10" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/>
                        </svg>
                        <span class="bn-tab-label">Thư viện</span>
                    </a>
                </div>
            `;
            document.body.appendChild(dock);
            attachInstantDockInteractions(dock);
            return;
        }

        const active = getActiveTab();

        dock.innerHTML = `
            ${buildNotchSvgMarkup(false)}
            <div class="bn-safe-apron" aria-hidden="true"></div>

            <div class="bn-tabs-container">
                <!-- 1. Phim ngắn (Icon cũ giữ nguyên) -->
                <a href="/phim-ngan" class="bn-tab ${active === 'phim-ngan' ? 'active' : ''}" id="bn-tab-phim-ngan" aria-label="Phim ngắn">
                    <svg class="bn-tab-icon bn-phim-ngan-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <path class="bn-pn-tail" d="M15.8 10.2l4.8-3.4A1 1 0 0 1 22 7.6v8.8a1 1 0 0 1-1.4.8l-4.8-3.4v-3.8z" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/>
                        <rect class="bn-pn-body" x="2.2" y="4" width="13.6" height="16" rx="3.5" stroke="currentColor" stroke-width="1.45"/>
                        <polygon class="bn-pn-play" points="7.2 9.2 11.8 12 7.2 14.8" fill="currentColor"/>
                    </svg>
                    <span class="bn-tab-label bn-pn-label-wrap">
                        <span>Phim ngắn</span><span class="bn-pn-dot"></span>
                    </span>
                </a>

                <!-- 2. Khám phá (Icon cũ giữ nguyên) -->
                <a href="/danh-sach?list=phim-moi-cap-nhat" class="bn-tab ${active === 'kham-pha' ? 'active' : ''}" id="bn-tab-kham-pha" aria-label="Khám phá">
                    <svg class="bn-tab-icon bn-kham-pha-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.35"/>
                        <polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" fill="currentColor" fill-opacity="0.15"/>
                    </svg>
                    <span class="bn-tab-label">Khám phá</span>
                </a>

                <!-- 3. Floating Center Home Medallion (Giữ icon Trang chủ mới, bỏ viền trắng) -->
                <a href="/" class="bn-tab-center ${active === 'home' ? 'active' : ''}" id="bn-tab-home" aria-label="Trang chủ">
                    <div class="bn-center-circle">
                        ${HOME_ICON_SVG}
                    </div>
                    <span class="bn-center-indicator" aria-hidden="true"></span>
                </a>

                <!-- 4. Lịch sử (Icon cũ giữ nguyên) -->
                <a href="/profile?tab=history" class="bn-tab ${active === 'history' ? 'active' : ''}" id="bn-tab-history" aria-label="Lịch sử" onclick="return handleHistoryTabClick(event)">
                    <svg class="bn-tab-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/>
                        <path d="M3 3v5h5M12 7v5l3 3" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/>
                    </svg>
                    <span class="bn-tab-label">Lịch sử</span>
                </a>

                <!-- 5. Tài khoản (Icon cũ giữ nguyên) -->
                <a href="/profile?tab=account" class="bn-tab ${active === 'account' ? 'active' : ''}" id="bn-tab-account" aria-label="Tài khoản" onclick="return handleAccountTabClick(event)">
                    <svg class="bn-tab-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/>
                        <circle cx="12" cy="7" r="4" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/>
                    </svg>
                    <span class="bn-tab-label">Tài khoản</span>
                </a>
            </div>
        `;

        document.body.appendChild(dock);
        attachInstantDockInteractions(dock);
    }

    // ⚡ Safe 0ms Tactile Press + Smart Preheat (never falsely triggers active/progress on scroll drag)
    function attachInstantDockInteractions(dock) {
        if (!dock) return;

        let pressStartY = 0;
        let pressStartX = 0;
        let activePressedTab = null;

        dock.addEventListener('touchstart', function (e) {
            const tab = e.target.closest('.bn-tab, .bn-tab-center');
            if (!tab) return;

            const t = e.touches && e.touches[0];
            pressStartX = t ? t.clientX : 0;
            pressStartY = t ? t.clientY : 0;
            activePressedTab = tab;
            tab.classList.add('bn-pressing');

            // Subtle micro haptic
            if (typeof window.triggerHaptic === 'function') {
                window.triggerHaptic(5);
            }

            // Pre-warm destination HTML during thumb down (~120ms head start)
            const href = tab.getAttribute('href');
            if (href && href.startsWith('/') && typeof window.preheatUrl === 'function') {
                window.preheatUrl(href);
            }
        }, { passive: true });

        dock.addEventListener('touchmove', function (e) {
            if (!activePressedTab) return;
            const t = e.touches && e.touches[0];
            if (!t) return;
            if (Math.abs(t.clientY - pressStartY) > 8 || Math.abs(t.clientX - pressStartX) > 10) {
                activePressedTab.classList.remove('bn-pressing');
                activePressedTab = null;
            }
        }, { passive: true });

        function clearPressState() {
            if (activePressedTab) {
                activePressedTab.classList.remove('bn-pressing');
                activePressedTab = null;
            }
        }

        dock.addEventListener('touchend', clearPressState, { passive: true });
        dock.addEventListener('touchcancel', clearPressState, { passive: true });

        // Optimistic active feedback & nav progress strictly on genuine full-page navigation
        dock.addEventListener('click', function (e) {
            const tab = e.target.closest('.bn-tab, .bn-tab-center');
            if (!tab) return;
            if (dock.classList.contains('bn-phim-ngan-mode')) return;
            const tabId = tab.id || '';
            const onProfile = window.location.pathname.startsWith('/profile');
            const isGuestAccountTap = tabId === 'bn-tab-account' && !getCurrentUser() && typeof window.showAuthModal === 'function';
            if (isGuestAccountTap) return;
            dock.querySelectorAll('.bn-tab, .bn-tab-center').forEach(t => t.classList.remove('active'));
            tab.classList.add('active');
            const isInPageProfileSwitch = onProfile && (tabId === 'bn-tab-account' || tabId === 'bn-tab-history' || tabId === 'bn-tab-favorites');
            if (!isInPageProfileSwitch && !e.defaultPrevented && typeof window.triggerNavProgress === 'function') {
                window.triggerNavProgress();
            }
        });
    }

    window.handleFavoritesTabClick = function (e) {
        if (window.location.pathname.startsWith('/profile')) {
            if (e) e.preventDefault();
            if (typeof switchTab === 'function') {
                switchTab('favorites');
            }
            return false;
        }
        if (e && typeof e.preventDefault === 'function') e.preventDefault();
        if (typeof window.triggerNavProgress === 'function') window.triggerNavProgress();
        window.location.href = '/profile?tab=favorites';
        return false;
    };

    window.handleHistoryTabClick = function (e) {
        if (window.location.pathname.startsWith('/profile')) {
            if (e) e.preventDefault();
            if (typeof switchTab === 'function') {
                switchTab('history');
            }
            return false;
        }
        if (e && typeof e.preventDefault === 'function') e.preventDefault();
        if (typeof window.triggerNavProgress === 'function') window.triggerNavProgress();
        window.location.href = '/profile?tab=history';
        return false;
    };

    window.handleAccountTabClick = function (e) {
        const user = getCurrentUser();
        if (!user && window.showAuthModal) {
            if (e) e.preventDefault();
            window.showAuthModal('login');
            return false;
        }
        if (window.location.pathname.startsWith('/profile')) {
            if (e) e.preventDefault();
            if (typeof switchTab === 'function') {
                switchTab('account');
            }
            return false;
        }
        if (e && typeof e.preventDefault === 'function') e.preventDefault();
        if (typeof window.triggerNavProgress === 'function') window.triggerNavProgress();
        window.location.href = '/profile?tab=account';
        return false;
    };

    /* ────────────────────────────────────────────
       PHIM NGẮN SPA TAB SWITCHING & SYNC
       Không reload trang, giữ mini player phát liên tục không bị khựng/lag
    ──────────────────────────────────────────── */
    window.handlePhimNganTabClick = function (e, tab) {
        if (e && (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (typeof e.button === 'number' && e.button !== 0))) {
            return true;
        }
        const onPhimNganRoute = String(window.location.pathname || '').startsWith('/phim-ngan');
        if (onPhimNganRoute && typeof window.showPhimNganView === 'function') {
            if (e) {
                e.preventDefault();
                e.stopPropagation();
            }

            const targetUrl = tab === 'recommend' ? '/phim-ngan/de-xuat' :
                              tab === 'search' ? '/phim-ngan/tim-kiem' :
                              tab === 'library' ? '/phim-ngan/thu-vien' : '/phim-ngan';
            try {
                if (window.location.pathname !== targetUrl) {
                    window.history.pushState({ view: tab, fromBottomNav: true }, '', targetUrl);
                }
            } catch (err) {}

            try {
                window.showPhimNganView(tab);
            } catch (err) {
                window.location.href = targetUrl;
                return false;
            }

            if (typeof window.syncBottomNavActive === 'function') {
                window.syncBottomNavActive(tab);
            }

            return false;
        }
        return true;
    };

    window.syncBottomNavActive = function (tab) {
        const dock = document.getElementById('bottom-nav-dock');
        if (!dock) return;
        const tabs = [
            { id: 'bn-tab-pn-recommend', name: 'recommend' },
            { id: 'bn-tab-pn-home', name: 'home' },
            { id: 'bn-tab-pn-search', name: 'search' },
            { id: 'bn-tab-pn-library', name: 'library' }
        ];
        tabs.forEach(t => {
            const el = document.getElementById(t.id);
            if (!el) return;
            if (tab === t.name) {
                el.classList.add('active');
            } else {
                el.classList.remove('active');
            }
        });
    };

    /* ────────────────────────────────────────────
       INIT & RESIZE OBSERVER
    ──────────────────────────────────────────── */
    let lastBuiltWidth = 0;

    function init() {
        if (window.innerWidth >= 1024 || window.location.pathname.startsWith('/reels')) {
            const existing = document.getElementById('bottom-nav-dock');
            if (existing) existing.remove();
            lastBuiltWidth = 0;
            return;
        }
        const curW = Math.round(window.innerWidth);
        if (document.getElementById('bottom-nav-dock') && Math.abs(curW - lastBuiltWidth) < 2) {
            return;
        }
        lastBuiltWidth = curW;
        buildDock();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    let resizeTimer;
    window.addEventListener('resize', function () {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(init, 140);
    });

    window.addEventListener('orientationchange', function () {
        lastBuiltWidth = 0;
        setTimeout(init, 200);
    });

    window.rebuildBottomNav = function () {
        lastBuiltWidth = 0;
        document.getElementById('bottom-nav-dock')?.remove();
        init();
    };
})();
