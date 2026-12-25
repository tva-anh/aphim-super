/**
 * A PHIM — Mobile Bottom Navigation Bar JS (Cinema Pro Edition)
 * 5 Tabs: Phim ngắn — Xem TV — [Trang chủ Floating Gold Medallion] — Lịch sử — Tài khoản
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
        if (path.startsWith('/xem-tv')) return 'xem-tv';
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

    // Sculpted filled rounded Cinema Home vector crowned with a borderless mini Santa hat hugging the right roof slope (+36°)
    const HOME_ICON_SVG = `
        <svg class="bn-center-icon bn-noel-home-svg" viewBox="0 0 26 26" fill="none" aria-hidden="true">
            <path class="bn-home-solid" d="M11.65 6.8a2 2 0 0 1 2.7 0l6.85 5.65a1.85 1.85 0 0 1 .65 1.4v7.15a2.1 2.1 0 0 1-2.1 2.1h-3.4a.95.95 0 0 1-.95-.95v-3.85a2.4 2.4 0 0 0-4.8 0v3.85a.95.95 0 0 1-.95.95H6.25a2.1 2.1 0 0 1-2.1-2.1v-7.15c0-.54.24-1.05.65-1.4l6.85-5.65Z" fill="currentColor"/>
            <!-- Santa hat tilted +36° to sit flush along the right roof ridge from peak to eave -->
            <g transform="translate(16.4, 8.95) rotate(36)">
                <path d="M-4.0 -1.5C-3.0 -5.9 1.6 -6.5 4.4 -4.4C5.4 -3.6 5.9 -2.5 5.9 -1.4L4.1 -1.1L-4.0 -1.5Z" fill="#ef4444"/>
                <path d="M-2.2 -3.8C-0.5 -5.0 1.4 -5.0 2.9 -4.1" stroke="#fca5a5" stroke-width="0.9" stroke-linecap="round" stroke-opacity="0.78"/>
                <circle cx="6.1" cy="-0.8" r="1.4" fill="#ffffff"/>
                <rect x="-4.7" y="-2.2" width="9.4" height="2.4" rx="1.2" fill="#ffffff"/>
            </g>
        </svg>
    `;

    // CapCut-inspired festive illustrated Noel icon set (v4)
    // Every icon shares: thick soft slate-gray outline + two-tone pastel Mint-Green / Coral-Red zigzag split interior
    // Unified optical box: core body y=9.0..21.5, cx=13.0, zero dot beside "Phim ngắn"
    const NOEL_ICONS = {
        // 1. Phim ngắn — Camcorder with green/red zigzag interior + crisp RED play triangle (pops against green/coral!)
        phimNgan: `
            <svg class="bn-tab-icon bn-noel-svg bn-noel-phim-ngan" viewBox="0 0 26 26" fill="none" aria-hidden="true">
                <defs>
                    <clipPath id="bn-cp-pn">
                        <rect x="3.1" y="9.5" width="12.9" height="11.4" rx="2.7"/>
                    </clipPath>
                    <clipPath id="bn-cp-pnt">
                        <path d="M16.9 12.8l4.4-2.45a.7.7 0 0 1 1.05.61v8.48a.7.7 0 0 1-1.05.61l-4.4-2.45v-4.8Z"/>
                    </clipPath>
                </defs>
                <g transform="translate(0.5, 0)">
                    <g clip-path="url(#bn-cp-pnt)">
                        <rect class="bn-ni-fill-top" x="16" y="9.5" width="7" height="6.2" fill="#58dc84"/>
                        <path class="bn-ni-fill-bot" d="M16 14.9L18 16.0L20 14.9L22.6 16.1V21.5H16Z" fill="#ff6262"/>
                    </g>
                    <path class="bn-ni-outline" d="M16.5 12.6l4.75-2.65a1 1 0 0 1 1.45.88v8.74a1 1 0 0 1-1.45.88L16.5 17.8v-5.2Z" stroke="#7c8999" stroke-width="1.65" stroke-linejoin="round"/>
                    <g clip-path="url(#bn-cp-pn)">
                        <rect class="bn-ni-fill-top" x="2.6" y="9.0" width="14" height="7.5" fill="#58dc84"/>
                        <path class="bn-ni-fill-bot" d="M2.6 15.8L4.7 14.5L6.9 16.1L9.1 14.5L11.3 16.1L13.5 14.5L16.6 16.1V21.5H2.6Z" fill="#ff6262"/>
                    </g>
                    <rect class="bn-ni-outline" x="2.6" y="9.0" width="13.9" height="12.4" rx="3.3" stroke="#7c8999" stroke-width="1.65"/>
                    <polygon class="bn-ni-play bn-ni-play-pn" points="7.8 12.0 13.0 15.2 7.8 18.4" fill="#ffffff" stroke="none"/>
                    <path class="bn-ni-leaf" d="M7.5 8.85C5.1 8.2 3.9 6.3 4.6 4.9c1.8-.3 3.4.9 3.7 3.2Z" fill="#2db872" stroke="none"/>
                    <path class="bn-ni-leaf-alt" d="M9.4 8.85c2.4-.65 3.6-2.55 2.9-3.95-1.8-.3-3.4.9-3.7 3.2Z" fill="#63dc8f" stroke="none"/>
                    <circle class="bn-ni-berry" cx="7.45" cy="8.5" r="1.45" fill="#f45b5b" stroke="none"/>
                    <circle class="bn-ni-berry" cx="9.55" cy="8.9" r="1.3" fill="#f45b5b" stroke="none"/>
                    <circle cx="7.0" cy="8.02" r="0.4" fill="#ffffff" fill-opacity="0.92"/>
                </g>
            </svg>
        `,
        // 2. Xem TV — Festive TV with green/red zigzag screen + crisp GREEN play triangle (pops against red/mint!)
        xemTv: `
            <svg class="bn-tab-icon bn-noel-svg bn-noel-xem-tv" viewBox="0 0 26 26" fill="none" aria-hidden="true">
                <defs>
                    <clipPath id="bn-cp-tv">
                        <rect x="3.7" y="9.5" width="18.6" height="11.4" rx="2.7"/>
                    </clipPath>
                </defs>
                <path class="bn-ni-outline" d="M9.2 5.2L13 8.95L16.8 5.2" stroke="#7c8999" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
                <circle class="bn-ni-gold" cx="8.9" cy="4.85" r="1.3" fill="#f59e0b" stroke="none"/>
                <circle class="bn-ni-gold" cx="17.1" cy="4.85" r="1.3" fill="#f59e0b" stroke="none"/>
                <g clip-path="url(#bn-cp-tv)">
                    <rect class="bn-ni-fill-top" x="3.0" y="9.0" width="20.0" height="7.5" fill="#58dc84"/>
                    <path class="bn-ni-fill-bot" d="M3.0 15.8L5.5 14.4L8.0 16.1L10.5 14.4L13.0 16.1L15.5 14.4L18.0 16.1L20.5 14.4L23.0 16.0V21.5H3.0Z" fill="#ff6262"/>
                </g>
                <rect class="bn-ni-outline" x="3.2" y="9.0" width="19.6" height="12.4" rx="3.3" stroke="#7c8999" stroke-width="1.65"/>
                <polygon class="bn-ni-play bn-ni-play-tv" points="10.8 12.0 16.3 15.2 10.8 18.4" fill="#ffffff" stroke="none"/>
                <path class="bn-ni-leaf" d="M12.2 8.75c-1.8-.35-2.8-1.45-2.3-2.55 1.35-.15 2.55.65 2.85 2.05Z" fill="#2db872" stroke="none"/>
                <path class="bn-ni-leaf-alt" d="M13.8 8.75c1.8-.35 2.8-1.45 2.3-2.55-1.35-.15-2.55.65-2.85 2.05Z" fill="#63dc8f" stroke="none"/>
                <circle class="bn-ni-berry" cx="13" cy="8.7" r="1.4" fill="#f45b5b" stroke="none"/>
                <circle cx="12.55" cy="8.22" r="0.38" fill="#ffffff" fill-opacity="0.92"/>
            </svg>
        `,
        // 3. Lịch sử — Rewind Clock (enlarged r=7.9 to match optical weight of Phim ngắn & Xem TV) + sharp white hands
        history: `
            <svg class="bn-tab-icon bn-noel-svg bn-noel-history" viewBox="0 0 26 26" fill="none" aria-hidden="true">
                <defs>
                    <clipPath id="bn-cp-his">
                        <circle cx="13" cy="13.6" r="7.4"/>
                    </clipPath>
                </defs>
                <g clip-path="url(#bn-cp-his)">
                    <rect class="bn-ni-fill-top" x="4.8" y="5.4" width="16.4" height="9.4" fill="#58dc84"/>
                    <path class="bn-ni-fill-bot" d="M4.8 14.3L7.0 12.9L9.4 14.7L11.8 12.9L14.2 14.7L16.6 12.9L19.0 14.7L21.2 13.2V22.2H4.8Z" fill="#ff6262"/>
                </g>
                <path class="bn-ni-outline" d="M5.1 13.6A7.9 7.9 0 1 0 13 5.7a8.15 8.15 0 0 0-5.7 2.3L5.1 10.1" stroke="#7c8999" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
                <path class="bn-ni-outline" d="M5.1 5.9v4.2h4.2" stroke="#7c8999" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
                <path class="bn-ni-hand-light" d="M13 9.2v4.4l3.15 2.05" stroke="#ffffff" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>
                <circle class="bn-ni-pivot" cx="13" cy="13.6" r="1.05" fill="#ffffff" stroke="none"/>
                <path class="bn-ni-leaf" d="M17.8 6.9c-1.15-1.5-.75-3.0.65-3.4 1.15.85 1.25 2.35.25 3.55Z" fill="#2db872" stroke="none"/>
                <path class="bn-ni-leaf-alt" d="M19.9 7.75c1.65-.65 3.0.15 2.9 1.55-1.05.8-2.55.5-3.3-.65Z" fill="#63dc8f" stroke="none"/>
                <path class="bn-ni-berry" d="M18.9 7.3c-1.25-1.05-2.55-.5-2.4.6.1.85 1.25 1.05 2.4.35 1.15.7 2.3.5 2.4-.35.15-1.1-1.15-1.65-2.4-.6Z" fill="#f45b5b" stroke="none"/>
                <circle cx="18.9" cy="7.65" r="0.82" fill="#fecaca"/>
            </svg>
        `,
        // 4. Tài khoản — Balanced Silhouette (wider shoulders x=3.5..22.5, r=4.15 head) with green/red zigzag sweater + Santa Hat
        account: `
            <svg class="bn-tab-icon bn-noel-svg bn-noel-account" viewBox="0 0 26 26" fill="none" aria-hidden="true">
                <defs>
                    <clipPath id="bn-cp-acc">
                        <path d="M4.0 20.15c0-3.45 3.85-5.75 9.0-5.75s9.0 2.3 9.0 5.75a.85.85 0 0 1-.85.85H4.85a.85.85 0 0 1-.85-.85Z"/>
                    </clipPath>
                </defs>
                <g clip-path="url(#bn-cp-acc)">
                    <rect class="bn-ni-fill-top" x="3.2" y="13.8" width="19.6" height="4.7" fill="#58dc84"/>
                    <path class="bn-ni-fill-bot" d="M3.2 17.8L5.5 16.5L7.9 18.1L10.3 16.5L12.7 18.1L15.1 16.5L17.5 18.1L19.9 16.5L22.8 17.9V22.0H3.2Z" fill="#ff6262"/>
                </g>
                <path class="bn-ni-outline" d="M3.55 20.2c0-3.7 4.2-6.25 9.45-6.25s9.45 2.55 9.45 6.25a1.2 1.2 0 0 1-1.2 1.2H4.75a1.2 1.2 0 0 1-1.2-1.2Z" stroke="#7c8999" stroke-width="1.65" stroke-linejoin="round"/>
                <circle class="bn-ni-head-fill" cx="13" cy="10.95" r="4.05" fill="#e2e8f0"/>
                <circle class="bn-ni-outline" cx="13" cy="10.95" r="4.15" stroke="#7c8999" stroke-width="1.65"/>
                <path class="bn-ni-hat" d="M8.15 8.65C8.55 4.9 11.55 2.9 15.25 3.35c2.2.26 3.95 1.35 4.7 3.0l-2.1 0.9-9.7 1.4Z" fill="#f45b5b" stroke="none"/>
                <path d="M10.9 5.5c1.45-1.05 3.15-1.35 4.7-0.95" stroke="#fecaca" stroke-width="0.9" stroke-linecap="round" stroke-opacity="0.78"/>
                <circle class="bn-ni-pom" cx="20.1" cy="6.6" r="1.55" fill="#ffffff" stroke="rgba(124,137,153,0.42)" stroke-width="0.45"/>
                <rect class="bn-ni-brim" x="7.3" y="7.55" width="10.8" height="2.75" rx="1.37" transform="rotate(-4 12.7 8.92)" fill="#ffffff" stroke="rgba(124,137,153,0.42)" stroke-width="0.45"/>
            </svg>
        `,
        // Phim Ngắn sub-mode festive variants (matching CapCut two-tone zigzag folder exact!)
        pnBack: `
            <svg class="bn-tab-icon bn-noel-svg bn-noel-pn-back" viewBox="0 0 26 26" fill="none" aria-hidden="true">
                <path class="bn-ni-outline" d="M20 14.5H6M6 14.5L12 8.5M6 14.5L12 20.5" stroke="#7c8999" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>
                <path class="bn-ni-leaf" d="M16.2 9.4c-1.5-.45-2.4-1.7-1.95-2.85 1.3-.2 2.5.65 2.75 2.2Z" fill="#2db872" stroke="none"/>
                <path class="bn-ni-leaf-alt" d="M17.5 9.25c1.2-.65 2.0-1.75 1.55-2.75-1.15.05-2.1.85-2.25 2.1Z" fill="#63dc8f" stroke="none"/>
                <circle class="bn-ni-berry" cx="16.8" cy="9.25" r="1.35" fill="#f45b5b" stroke="none"/>
            </svg>
        `,
        pnRecommend: `
            <svg class="bn-tab-icon bn-noel-svg bn-noel-pn-star" viewBox="0 0 26 26" fill="none" aria-hidden="true">
                <defs>
                    <clipPath id="bn-cp-star">
                        <polygon points="13 4.8 15.65 10.1 21.5 10.95 17.25 15.05 18.25 20.85 13 18.05 7.75 20.85 8.75 15.05 4.5 10.95 10.35 10.1 13 4.8"/>
                    </clipPath>
                </defs>
                <g clip-path="url(#bn-cp-star)">
                    <rect class="bn-ni-fill-top" x="3" y="4" width="20" height="9.8" fill="#58dc84"/>
                    <path class="bn-ni-fill-bot" d="M3 13.6L5.5 12.1L8.0 13.9L10.5 12.1L13.0 13.9L15.5 12.1L18.0 13.9L20.5 12.1L23 13.6V22H3Z" fill="#ff6262"/>
                </g>
                <polygon class="bn-ni-outline" points="13 4.2 15.85 9.85 22.1 10.75 17.55 15.1 18.65 21.3 13 18.3 7.35 21.3 8.45 15.1 3.9 10.75 10.15 9.85 13 4.2" stroke="#7c8999" stroke-width="1.6" stroke-linejoin="round"/>
            </svg>
        `,
        pnSearch: `
            <svg class="bn-tab-icon bn-noel-svg bn-noel-pn-search" viewBox="0 0 26 26" fill="none" aria-hidden="true">
                <defs>
                    <clipPath id="bn-cp-srch">
                        <circle cx="11.8" cy="12.4" r="6.1"/>
                    </clipPath>
                </defs>
                <g clip-path="url(#bn-cp-srch)">
                    <rect class="bn-ni-fill-top" x="5" y="5.5" width="14" height="7.8" fill="#58dc84"/>
                    <path class="bn-ni-fill-bot" d="M5 13.1L7.2 11.7L9.5 13.4L11.8 11.7L14.1 13.4L16.4 11.7L19 13.3V19.5H5Z" fill="#ff6262"/>
                </g>
                <circle class="bn-ni-outline" cx="11.8" cy="12.4" r="6.6" stroke="#7c8999" stroke-width="1.65"/>
                <path class="bn-ni-berry-stroke" d="M16.7 17.3L21.4 21.8" stroke="#f45b5b" stroke-width="2.2" stroke-linecap="round"/>
                <path class="bn-ni-leaf" d="M14.7 7.6c.2-1.65 1.35-2.6 2.55-2.25.3 1.25-.55 2.55-2.05 2.85Z" fill="#2db872" stroke="none"/>
                <circle class="bn-ni-berry" cx="14.6" cy="7.7" r="1.25" fill="#f45b5b" stroke="none"/>
            </svg>
        `,
        pnLibrary: `
            <svg class="bn-tab-icon bn-noel-svg bn-noel-pn-library" viewBox="0 0 26 26" fill="none" aria-hidden="true">
                <defs>
                    <clipPath id="bn-cp-lib">
                        <path d="M4.1 10.0h17.8v9.4a1.6 1.6 0 0 1-1.6 1.6H5.7a1.6 1.6 0 0 1-1.6-1.6V10.0Z"/>
                    </clipPath>
                </defs>
                <path class="bn-ni-fill-bot" d="M4.6 9.5V8.6a1.1 1.1 0 0 1 1.1-1.1h3.5l1.3 2.0H4.6Z" fill="#ff6262"/>
                <g clip-path="url(#bn-cp-lib)">
                    <rect class="bn-ni-fill-top" x="3.5" y="9.5" width="19.0" height="7.5" fill="#58dc84"/>
                    <path class="bn-ni-fill-bot" d="M3.5 16.3L6.0 14.5L8.6 16.5L11.2 14.5L13.8 16.5L16.4 14.5L19.0 16.5L22.5 14.4V21.5H3.5Z" fill="#ff6262"/>
                </g>
                <path class="bn-ni-outline" d="M3.6 9.0a2 2 0 0 1 2-2h4.1l1.75 2.0h8.95a2 2 0 0 1 2 2v8.4a2.1 2.1 0 0 1-2.1 2.1H5.7a2.1 2.1 0 0 1-2.1-2.1V9.0Z" stroke="#7c8999" stroke-width="1.65" stroke-linejoin="round"/>
            </svg>
        `
    };

    /* ────────────────────────────────────────────
       BUILD BOTTOM NAV DOCK
    ──────────────────────────────────────────── */
    function buildDock() {
        const existing = document.getElementById('bottom-nav-dock');
        if (existing) existing.remove();

        const dock = document.createElement('nav');
        dock.id = 'bottom-nav-dock';
        dock.classList.add('bn-noel-icons');
        dock.setAttribute('aria-label', 'Bottom Navigation');

        // 🟢 ĐIỀU HƯỚNG RIÊNG KHI VÀO MỤC PHIM NGẮN TRÊN MOBILE (CHUẨN HEADER ĐỒNG BỘ)
        if (isPhimNganPage()) {
            dock.classList.add('bn-phim-ngan-mode');
            const pnActive = getPhimNganActiveTab();
            dock.innerHTML = `
                ${buildNotchSvgMarkup(true)}
                <div class="bn-safe-apron" aria-hidden="true"></div>

                <div class="bn-tabs-container">
                    <!-- 1. Về Phim Chính (Noel Holly Arrow) -->
                    <a href="/" class="bn-tab" id="bn-tab-main-site" aria-label="Về Phim Chính" title="Quay lại trang chính APhim">
                        ${NOEL_ICONS.pnBack}
                        <span class="bn-tab-label">Về Phim</span>
                    </a>

                    <!-- 2. Đề xuất (Noel Star + Holly Berry) -->
                    <a href="/phim-ngan/de-xuat" class="bn-tab ${pnActive === 'recommend' ? 'active' : ''}" id="bn-tab-pn-recommend" aria-label="Đề xuất" onclick="return handlePhimNganTabClick(event, 'recommend');">
                        ${NOEL_ICONS.pnRecommend}
                        <span class="bn-tab-label">Đề xuất</span>
                    </a>

                    <!-- 3. Nút tròn Trang chủ Phim Ngắn (Home + Mini Santa Hat) -->
                    <a href="/phim-ngan" class="bn-tab-center ${pnActive === 'home' ? 'active' : ''}" id="bn-tab-pn-home" aria-label="Trang chủ Phim Ngắn" onclick="return handlePhimNganTabClick(event, 'home');">
                        <div class="bn-center-circle bn-center-circle-lime">
                            ${HOME_ICON_SVG}
                        </div>
                        <span class="bn-center-indicator" aria-hidden="true"></span>
                    </a>

                    <!-- 4. Tìm kiếm (Candy-Handle Glass + Holly) -->
                    <a href="/phim-ngan/tim-kiem" class="bn-tab ${pnActive === 'search' ? 'active' : ''}" id="bn-tab-pn-search" aria-label="Tìm kiếm" onclick="return handlePhimNganTabClick(event, 'search');">
                        ${NOEL_ICONS.pnSearch}
                        <span class="bn-tab-label">Tìm kiếm</span>
                    </a>

                    <!-- 5. Thư viện (Gift-Box Folder) -->
                    <a href="/phim-ngan/thu-vien" class="bn-tab ${pnActive === 'library' ? 'active' : ''}" id="bn-tab-pn-library" aria-label="Thư viện" onclick="return handlePhimNganTabClick(event, 'library');">
                        ${NOEL_ICONS.pnLibrary}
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
                <!-- 1. Phim ngắn (Camcorder + Holly & Berries) -->
                <a href="/phim-ngan" class="bn-tab ${active === 'phim-ngan' ? 'active' : ''}" id="bn-tab-phim-ngan" aria-label="Phim ngắn">
                    ${NOEL_ICONS.phimNgan}
                    <span class="bn-tab-label">Phim ngắn</span>
                </a>

                <!-- 2. Xem TV (Festive TV + Gold Baubles & Holly) -->
                <a href="/xem-tv" class="bn-tab ${active === 'xem-tv' ? 'active' : ''}" id="bn-tab-xem-tv" aria-label="Xem TV" title="Xem TV trực tuyến miễn phí 50 kênh HD">
                    ${NOEL_ICONS.xemTv}
                    <span class="bn-tab-label">Xem TV</span>
                </a>

                <!-- 3. Floating Center Home Medallion (Home + Mini Santa Hat) -->
                <a href="/" class="bn-tab-center ${active === 'home' ? 'active' : ''}" id="bn-tab-home" aria-label="Trang chủ">
                    <div class="bn-center-circle">
                        ${HOME_ICON_SVG}
                    </div>
                    <span class="bn-center-indicator" aria-hidden="true"></span>
                </a>

                <!-- 4. Lịch sử (Wreath-Crown Rewind Clock) -->
                <a href="/profile?tab=history" class="bn-tab ${active === 'history' ? 'active' : ''}" id="bn-tab-history" aria-label="Lịch sử" onclick="return handleHistoryTabClick(event)">
                    ${NOEL_ICONS.history}
                    <span class="bn-tab-label">Lịch sử</span>
                </a>

                <!-- 5. Tài khoản (Silhouette + Santa Hat & Pine Scarf) -->
                <a href="/profile?tab=account" class="bn-tab ${active === 'account' ? 'active' : ''}" id="bn-tab-account" aria-label="Tài khoản" onclick="return handleAccountTabClick(event)">
                    ${NOEL_ICONS.account}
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
