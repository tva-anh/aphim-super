/* Extracted core homepage runtime from views/index.ejs (SEO HTML Weight Diet) */
(function () {
                        try {
                            for (let i = sessionStorage.length - 1; i >= 0; i--) {
                                const k = sessionStorage.key(i);
                                if (k && (k.startsWith('tmdb_card_poster_') || k.startsWith('aphim_sec_v2_') || k.startsWith('aphim_api_cache_'))) {
                                    sessionStorage.removeItem(k);
                                }
                            }
                        } catch (_) {}

                        const API_BASE = 'https://phimapi.com';

                        function unwrapDirectImgUrl(u) {
                            if (!u || typeof u !== 'string') return '';
                            let s = u.trim();
                            if (s.includes('wsrv.nl')) {
                                const m = s.match(/[?&]url=([^&]+)/);
                                if (m && m[1]) {
                                    try { s = decodeURIComponent(m[1]); } catch (_) {}
                                }
                            }
                            const wpMatch = s.match(/^https?:\/\/i[0-9]+\.wp\.com\/(.+)$/i);
                            if (wpMatch && wpMatch[1]) {
                                s = 'https://' + wpMatch[1].replace(/[?&](?:w|quality|ssl|resize|fit)=[^&]*/gi, '').replace(/[?&]$/, '');
                            }
                            return s;
                        }

                        // Host-aware image helper (#55):
                        // - Large Hero backdrops (opts.hero === true || width >= 900) stay 100% sharp (w1280 Desktop / w780 Mobile or direct high-res).
                        // - Small card thumbnails route through working edge proxies:
                        //   * phimimg.com, oncdn.vip, img.ophim* -> i0.wp.com
                        //   * *.ibyteimg.com, img.nguonc.com     -> wsrv.nl
                        //   * image.tmdb.org                     -> native /t/p/w500/ (or w1280/w780 for hero)
                        function getImgUrl(url, cdnDomain, width = 420, quality = 82, opts = {}) {
                            if (!url) return '';
                            let u = unwrapDirectImgUrl(String(url).trim());
                            if (!u) return '';
                            if (u.startsWith('data:image')) return u;

                            // Tự động gỡ bỏ nhân đôi tiền tố uploads/movies/upload/vod/...
                            u = u.replace(/(?:https?:\/\/[^\/]+)?\/?(?:uploads\/movies\/)+(upload\/vod\/)/, '$1');
                            u = u.replace(/^(?:uploads\/movies\/)+(upload\/vod\/)/, '$1');

                            let full = '';
                            if (u.startsWith('http://') || u.startsWith('https://')) {
                                full = u.replace('img.ophimimg.com', 'phimimg.com')
                                    .replace('ophim1.com/uploads', 'phimimg.com/uploads')
                                    .replace('img.phimapi.com', 'phimimg.com');
                            } else {
                                let clean = u.replace(/^\//, '');
                                clean = clean.replace(/^(uploads\/movies\/)+/, 'uploads/movies/');
                                clean = clean.replace(/^(upload\/vod\/)+/, 'upload/vod/');
                                if (clean.startsWith('img/')) {
                                    full = 'https://oncdn.vip/' + clean;
                                } else if (clean.startsWith('upload/') || clean.startsWith('uploads/')) {
                                    full = 'https://phimimg.com/' + clean;
                                } else if (clean.match(/^\d{8}-\d+\//)) {
                                    full = 'https://phimimg.com/upload/vod/' + clean;
                                } else if (clean.includes('.vn/') || clean.includes('.com/') || clean.includes('.org/') || clean.includes('.net/')) {
                                    full = 'https://' + clean;
                                } else {
                                    full = 'https://phimimg.com/uploads/movies/' + clean;
                                }
                            }

                            const isHero = Boolean(opts && (opts.hero || opts.direct)) || (typeof width === 'number' && width >= 900);
                            if (full.includes('image.tmdb.org/t/p/')) {
                                if (isHero) {
                                    if (opts && opts.mobileHero) {
                                        return full.replace(/image\.tmdb\.org\/t\/p\/(?:original|w\d+)\//, 'image.tmdb.org/t/p/w780/');
                                    }
                                    return full;
                                }
                                return full.replace(/image\.tmdb\.org\/t\/p\/(?:original|w\d+)\//, 'image.tmdb.org/t/p/w500/');
                            }
                            if (isHero) return full;

                            const targetW = Math.max(120, Math.min(720, Number(width) || 420));
                            const targetQ = Math.max(60, Math.min(90, Number(quality) || 82));
                            try {
                                const parsed = new URL(full);
                                const host = parsed.hostname.toLowerCase();
                                if (/(?:^|\.)(?:phimimg\.com|oncdn\.vip|ophim[a-z0-9.-]*)$/.test(host)) {
                                    return 'https://i0.wp.com/' + parsed.host + parsed.pathname + '?w=' + targetW + '&quality=' + targetQ + '&ssl=1';
                                }
                                if (/(?:^|\.)(?:ibyteimg\.com|nguonc\.com)$/.test(host)) {
                                    return 'https://wsrv.nl/?url=' + encodeURIComponent(full) + '&w=' + targetW + '&q=' + targetQ + '&output=webp&we';
                                }
                            } catch (_) {}
                            return full;
                        }

                        function getDirectOriginUrl(url) {
                            if (!url || typeof url !== 'string') return '';
                            return unwrapDirectImgUrl(url);
                        }

                        // Desktop home: dừng shimmer vô hạn ngay khi poster đã tải xong (giảm repaint liên tục khi cuộn)
                        document.addEventListener('load', function (e) {
                            var t = e.target;
                            if (t && t.tagName === 'IMG') {
                                var w = t.closest && t.closest('.landscape-poster-wrap, .grid-poster-wrap, .de-cu-poster-wrap');
                                if (w) w.classList.add('aphim-poster-loaded');
                            }
                        }, true);

                        // 🛡️ ULTRA ROBUST SELF-HEALING IMAGE RESTORATION
                        window.handleCardImgError = function (imgEl) {
                            if (!imgEl) return;
                            const curSrc = imgEl.src || '';
                            const originalSrc = imgEl.dataset.originalSrc || curSrc;

                            // BƯỚC 0: Nếu đang qua i0.wp.com hoặc wsrv.nl bị lỗi -> fallback ngay về URL gốc trực tiếp
                            if (!imgEl.dataset.triedDirect && (curSrc.includes('i0.wp.com/') || curSrc.includes('wsrv.nl') || originalSrc.includes('i0.wp.com/') || originalSrc.includes('wsrv.nl'))) {
                                imgEl.dataset.triedDirect = '1';
                                const direct = getDirectOriginUrl(originalSrc) || getDirectOriginUrl(curSrc);
                                if (direct && direct.startsWith('http') && direct !== curSrc) {
                                    imgEl.src = direct;
                                    return;
                                }
                            }

                            if (!imgEl.dataset.triedOncdn && curSrc.includes('phimimg.com/uploads/movies/img/')) {
                                imgEl.dataset.triedOncdn = '1';
                                imgEl.src = curSrc.replace('phimimg.com/uploads/movies/img/', 'oncdn.vip/img/');
                                return;
                            }
                            const fallbackUrl = imgEl.dataset.fallback || '';
                            const currentSrc = imgEl.src || '';
                            const title = imgEl.dataset.title || imgEl.alt || '';
                            const originTitle = imgEl.dataset.origin || '';
                            const slug = imgEl.dataset.slug || '';

                            // BƯỚC 1: Thử fallbackUrl (direct origin fallback ưu tiên khi proxy lỗi)
                            if (!imgEl.dataset.triedFallback && fallbackUrl && fallbackUrl !== currentSrc && !fallbackUrl.includes('no-poster') && fallbackUrl.startsWith('http')) {
                                imgEl.dataset.triedFallback = '1';
                                imgEl.src = fallbackUrl;
                                return;
                            }

                            // BƯỚC 2: Thử direct fallback nếu fallbackUrl cũng là proxy
                            if (!imgEl.dataset.triedFallbackDirect && fallbackUrl && (fallbackUrl.includes('i0.wp.com/') || fallbackUrl.includes('wsrv.nl'))) {
                                imgEl.dataset.triedFallbackDirect = '1';
                                const directFb = getDirectOriginUrl(fallbackUrl);
                                if (directFb && directFb.startsWith('http') && directFb !== currentSrc) {
                                    imgEl.src = directFb;
                                    return;
                                }
                            }

                            // BƯỚC 2.2: Thử lấy ảnh thật từ /api/movie-merged/:slug?meta=1 trước khi fallback TMDB
                            if (!imgEl.dataset.triedMerged && slug) {
                                imgEl.dataset.triedMerged = '1';
                                const isLandscapeCard = Boolean(imgEl.closest('.landscape-poster-wrap'));
                                fetch(`/api/movie-merged/${encodeURIComponent(slug)}?meta=1`)
                                    .then(r => r.ok ? r.json() : null)
                                    .then(data => {
                                        const mv = data?.movie;
                                        const candidate = isLandscapeCard
                                            ? (mv?.thumb_url || mv?.poster_url)
                                            : (mv?.poster_url || mv?.thumb_url);
                                        if (candidate && imgEl.isConnected && !/\/example\.(?:jpe?g|png|webp)(?:$|\?)/i.test(candidate)) {
                                            imgEl.src = candidate;
                                        } else {
                                            window.handleCardImgError(imgEl);
                                        }
                                    })
                                    .catch(() => window.handleCardImgError(imgEl));
                                return;
                            }

                            // BƯỚC 2.5: Thử TMDB Fast CDN WebP Poster (30ms) nếu server nguồn bị đơ/chậm
                            if (!imgEl.dataset.triedTmdb && slug) {
                                imgEl.dataset.triedTmdb = '1';
                                const isLandscapeCard = Boolean(imgEl.closest('.landscape-poster-wrap'));
                                try {
                                    const cached = sessionStorage.getItem('tmdb_card_poster_' + slug);
                                    if (cached && cached !== currentSrc) {
                                        imgEl.src = cached;
                                        return;
                                    }
                                    const q = originTitle || title || slug.replace(/-/g, ' ');
                                    if (q) {
                                        fetch(`/api/tmdb/search/multi?query=${encodeURIComponent(q)}`)
                                            .then(r => r.ok ? r.json() : null)
                                            .then(data => {
                                                const match = data?.results?.[0];
                                                const p = isLandscapeCard
                                                    ? (match?.backdrop_path || match?.poster_path)
                                                    : (match?.poster_path || match?.backdrop_path);
                                                if (p && imgEl.isConnected) {
                                                    const tmdbImg = `https://image.tmdb.org/t/p/${isLandscapeCard ? 'w780' : 'w300'}${p}`;
                                                    try { sessionStorage.setItem('tmdb_card_poster_' + slug, tmdbImg); } catch (_) {}
                                                    imgEl.src = tmdbImg;
                                                } else {
                                                    renderCardFallbackSvg(imgEl, title || originTitle, slug, originalSrc);
                                                }
                                            })
                                            .catch(() => renderCardFallbackSvg(imgEl, title || originTitle, slug, originalSrc));
                                        return;
                                    }
                                } catch (_) {}
                            }

                            // BƯỚC 3: Render SVG fallback thanh lịch với tên phim
                            renderCardFallbackSvg(imgEl, title || originTitle, slug, originalSrc);
                        };

                        function renderCardFallbackSvg(imgEl, title, slug, originalSrc) {
                            if (!imgEl) return;
                            imgEl.onerror = null;
                            const cleanTitle = (title || slug.replace(/-/g, ' ')).replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
                            const isLight = document.documentElement.classList.contains('light-mode') || document.body.classList.contains('light-mode');
                            const stopColor1 = isLight ? '%23f8f6f0' : '%23181b24';
                            const stopColor2 = isLight ? '%23ece6da' : '%230f1218';
                            const circleFill = isLight ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.06)';
                            const playFill = isLight ? '%23ea580c' : '%23f59e0b';
                            const textColor = isLight ? '%23475569' : '%23e2e8f0';

                            imgEl.src = "data:image/svg+xml;charset=UTF-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='225' viewBox='0 0 400 225'%3E%3Cdefs%3E%3ClinearGradient id='bg' x1='0%25' y1='0%25' x2='100%25' y2='100%25'%3E%3Cstop offset='0%25' stop-color='" + stopColor1 + "'/%3E%3Cstop offset='100%25' stop-color='" + stopColor2 + "'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='400' height='225' fill='url(%23bg)'/%3E%3Ccircle cx='200' cy='95' r='32' fill='" + circleFill + "'/%3E%3Cpath d='M192 82 L214 95 L192 108 Z' fill='" + playFill + "'/%3E%3Ctext x='200' y='160' text-anchor='middle' fill='" + textColor + "' font-family='sans-serif' font-size='14' font-weight='700'%3E" + encodeURIComponent(cleanTitle.slice(0, 32)) + "%3C/text%3E%3C/svg%3E";

                            // 🔄 Tự động phục hồi lại ảnh gốc khi mạng rảnh rỗi (sau 4s)
                            if (originalSrc && !originalSrc.startsWith('data:')) {
                                setTimeout(function () {
                                    if (!imgEl || !imgEl.isConnected) return;
                                    const idleProbe = new Image();
                                    idleProbe.onload = function () {
                                        if (imgEl && imgEl.isConnected) {
                                            imgEl.src = idleProbe.src;
                                            imgEl.removeAttribute('data-err-step');
                                        }
                                    };
                                    idleProbe.src = originalSrc;
                                }, 4000);
                            }
                        }

                        window.scrollSlider = function (amount) {
                            const slider = document.getElementById('slider-de-cu');
                            if (!slider) return;
                            const cardWidth = window.innerWidth < 640 ? 170 : 215;
                            const scrollStep = Math.sign(amount) * (cardWidth * 2);
                            const maxScroll = Math.max(0, slider.scrollWidth - slider.clientWidth);

                            let target = (slider._targetScrollLeft !== undefined) ? slider._targetScrollLeft : slider.scrollLeft;
                            target = Math.max(0, Math.min(maxScroll, target + scrollStep));
                            slider._targetScrollLeft = target;

                            slider.classList.add('is-scrolling');
                            clearTimeout(slider._navScrollEndTimer);
                            slider._navScrollEndTimer = setTimeout(() => {
                                slider.classList.remove('is-scrolling');
                                slider._targetScrollLeft = undefined;
                            }, 450);

                            slider.scrollTo({ left: target, behavior: 'smooth' });
                        };

                        window.scrollCinemaHotSlider = function (amount) {
                            const slider = document.getElementById('slider-cinema-hot');
                            if (!slider) return;

                            if (slider.classList.contains('cinema-hot-stage-mobile') && typeof window.updateCinemaHot3DStage === 'function') {
                                if (typeof window.pauseCinemaHotOnUserAction === 'function') {
                                    window.pauseCinemaHotOnUserAction();
                                }
                                const total = (slider.querySelectorAll('.cinema-hot-card') || []).length;
                                if (total > 0) {
                                    if (amount > 0) {
                                        cinemaHotActiveIndex = (cinemaHotActiveIndex + 1) % total;
                                    } else {
                                        cinemaHotActiveIndex = (cinemaHotActiveIndex - 1 + total) % total;
                                    }
                                    window.updateCinemaHot3DStage(slider);
                                    if (typeof window.resumeCinemaHotAfterUserAction === 'function') {
                                        window.resumeCinemaHotAfterUserAction();
                                    }
                                    return;
                                }
                            }

                            const cardWidth = window.innerWidth < 640 ? 160 : 208;
                            const scrollStep = Math.sign(amount) * (cardWidth * 2);
                            const maxScroll = Math.max(0, slider.scrollWidth - slider.clientWidth);

                            // ⚡ Tối ưu trượt 120FPS mượt như bơ: Tính toán đích đến liên tục và khóa hover khi đang lướt
                            let target = (slider._targetScrollLeft !== undefined) ? slider._targetScrollLeft : slider.scrollLeft;
                            target = Math.max(0, Math.min(maxScroll, target + scrollStep));
                            slider._targetScrollLeft = target;

                            slider.classList.add('is-scrolling');
                            clearTimeout(slider._navScrollEndTimer);
                            slider._navScrollEndTimer = setTimeout(() => {
                                slider.classList.remove('is-scrolling');
                                slider._targetScrollLeft = undefined;
                            }, 450);

                            slider.scrollTo({ left: target, behavior: 'smooth' });
                        };

                        // 🎯 ICONIC PHIMMOI HOLLOW STROKE PLAY TRIANGLE
                        const PLAY_SVG_HTML = `<svg viewBox="0 0 24 24"><polygon points="7,4 19,12 7,20"/></svg>`;

                        // 🌟 CHECK XEM PHIM CÓ PHỤ ĐỀ SONG NGỮ KHÔNG
                        function isMovieBilingual(movie) {
                            if (!movie) return false;
                            if (movie.is_song_ngu || movie.has_bilingual) return true;
                            const lang = (movie.lang || '').toLowerCase();
                            if (lang.includes('song ngữ') || lang.includes('song ngu')) return true;
                            const slug = (movie.slug || '').toLowerCase().trim();
                            if (window.__BILINGUAL_SLUGS__ && window.__BILINGUAL_SLUGS__.has(slug)) return true;
                            if (window.APhimCore && typeof window.APhimCore.isBilingualSlug === 'function' && window.APhimCore.isBilingualSlug(slug)) return true;
                            return false;
                        }

                        // 🌟 BỘ NHÃN CAO CẤP MỚI (CHUẨN CHẤT NHƯ SONG NGỮ, KHÔNG CHE POSTER)
                        // 🌟 1. BADGES CHO CARD NGANG (PHIM BỘ MỚI CẬP NHẬT, PHIM CHIẾU RẠP, TOP 10, PHIM LẺ...)
                        // Hiển thị đầy đủ nhãn Tập, Vietsub, Thuyết minh, Lồng tiếng chuyên nghiệp ở góc trên bên trái
                        function renderCardBadgesHeader(movie, options = {}) {
                            const isSongNgu = isMovieBilingual(movie);
                            
                            // Nhãn Song Ngữ tím độc lập ở góc trên bên phải
                            const songNguHTML = isSongNgu ? `
                                <div class="badge-song-ngu-pill" title="Phim có phụ đề song ngữ chất lượng cao">
                                    <svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor">
                                        <path d="m12.87 15.07-2.54-2.51.03-.03c1.74-1.94 2.98-4.17 3.71-6.53H17V4h-7V2H8v2H1v1.99h11.17C11.5 7.92 10.44 9.75 9 11.35 8.07 10.32 7.3 9.19 6.69 8h-2c.73 1.63 1.73 3.17 2.98 4.56l-5.09 5.02L4 19l5-5 3.11 3.11.76-2.04zM18.5 10h-2L12 22h2l1.12-3h4.75L21 22h2l-4.5-12zm-2.62 7 1.62-4.33L19.12 17h-3.24z"/>
                                    </svg>
                                    <span>Song Ngữ</span>
                                </div>
                            ` : '';

                            const lang = (movie.lang || 'Vietsub').toLowerCase();
                            const epRaw = (movie.episode_current || movie.episode || '').trim();
                            const type = movie.type || '';

                            // Lọc bỏ placeholder "Song Ngữ", "FHD", "HD" để không bị lỗi "Tập Song Ngữ"
                            const isPlaceholder = epRaw.toLowerCase().includes('song ngữ') || 
                                                 epRaw.toLowerCase().includes('song ngu') || 
                                                 epRaw.toLowerCase() === 'fhd' || 
                                                 epRaw.toLowerCase() === 'hd';
                            const cleanEpRaw = isPlaceholder ? '' : epRaw;

                            const hasSub = lang.includes('sub') || lang.includes('phụ đề') || lang.includes('phu de') || lang.includes('vietsub') || (!lang.includes('thuyết minh') && !lang.includes('lồng tiếng'));
                            const hasTm = lang.includes('thuyết minh') || lang.includes('thuyet minh') || lang.includes('t.minh');
                            const hasLt = lang.includes('lồng tiếng') || lang.includes('long tieng') || lang.includes('l.tiếng');

                            let leftPills = [];

                            // 1. Rank #1..10 nếu có (Top 10)
                            if (options.rank) {
                                leftPills.push(`<span class="ap-badge-rank">#${options.rank}</span>`);
                            }

                            // 2. Star Score nếu có (Top 10)
                            if (options.starRating) {
                                leftPills.push(`
                                    <span class="ap-badge-score">
                                        <svg viewBox="0 0 24 24"><path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg>
                                        <span>${options.starRating}</span>
                                    </span>
                                `);
                            }

                            // 3. Nhãn số tập / Full (Vàng Hoàng Kim) - Chống tuyệt đối lỗi "Tập Song Ngữ"
                            let num = '';
                            if (cleanEpRaw) {
                                const numMatch = cleanEpRaw.match(/(\d+)\s*\/\s*(\d+)/);
                                if (numMatch) {
                                    num = numMatch[1];
                                } else {
                                    const singleNumMatch = cleanEpRaw.match(/(?:tập|tap)?\s*(\d+)/i);
                                    if (singleNumMatch) {
                                        num = singleNumMatch[1];
                                    }
                                }
                            }

                            const isFull = !num && (
                                !cleanEpRaw ||
                                cleanEpRaw.toLowerCase().includes('full') || 
                                cleanEpRaw.toLowerCase().includes('hoàn tất') || 
                                cleanEpRaw.toLowerCase().includes('hoan tat') || 
                                type === 'single' || 
                                type === 'phim-le' ||
                                isPlaceholder
                            );

                            const epLower = cleanEpRaw.toLowerCase();
                            const epLabel = isFull
                                ? 'Full'
                                : (num
                                    ? `Tập ${num}`
                                    : (epLower === 'ongoing' || epLower === 'đang chiếu' || epLower === 'dang chieu'
                                        ? 'Đang chiếu'
                                        : (epLower === 'trailer'
                                            ? 'Trailer'
                                            : (cleanEpRaw ? (epLower.startsWith('tập') ? cleanEpRaw : `Tập ${cleanEpRaw}`) : 'Full'))));
                            leftPills.push(`<span class="ap-badge-gold">${epLabel}</span>`);

                            // 4. Nhãn Phụ đề / Vietsub (Xanh Mint Ngọc Lục Bảo) - nếu chưa có nhãn Song Ngữ hoặc muốn hiển thị
                            if (hasSub && !isSongNgu) {
                                leftPills.push(`<span class="ap-badge-mint">Vietsub</span>`);
                            }

                            // 5. Bổ sung Nhãn Thuyết minh nếu phim có (Xanh Cyan Điện Quang)
                            if (hasTm) {
                                leftPills.push(`<span class="ap-badge-cyan">T.Minh</span>`);
                            }

                            // 6. Bổ sung Nhãn Lồng tiếng nếu phim có (Hồng San Hô)
                            if (hasLt && leftPills.length < 5) {
                                leftPills.push(`<span class="ap-badge-rose">L.Tiếng</span>`);
                            }

                            return `
                                <div class="card-top-badges ${isSongNgu ? 'has-song-ngu' : ''}">
                                    <div class="card-pills-left">
                                        ${leftPills.join('')}
                                    </div>
                                </div>
                                ${songNguHTML}
                            `;
                        }

                        // 🌟 2. BADGES CHO SLIDER DỌC ĐỀ CỬ (PHIM MỚI ĐỀ CỬ TRÊN CÙNG)
                        // Hiển thị thanh ghép PĐ.X / TM.X dính sát đáy poster theo Hình 1
                        function renderDeCuBadgesHeader(movie) {
                            const isSongNgu = isMovieBilingual(movie);
                            const songNguHTML = isSongNgu ? `
                                <div class="badge-song-ngu-pill" title="Phim có phụ đề song ngữ chất lượng cao">
                                    <svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor">
                                        <path d="m12.87 15.07-2.54-2.51.03-.03c1.74-1.94 2.98-4.17 3.71-6.53H17V4h-7V2H8v2H1v1.99h11.17C11.5 7.92 10.44 9.75 9 11.35 8.07 10.32 7.3 9.19 6.69 8h-2c.73 1.63 1.73 3.17 2.98 4.56l-5.09 5.02L4 19l5-5 3.11 3.11.76-2.04zM18.5 10h-2L12 22h2l1.12-3h4.75L21 22h2l-4.5-12zm-2.62 7 1.62-4.33L19.12 17h-3.24z"/>
                                    </svg>
                                    <span>Song Ngữ</span>
                                </div>
                            ` : '';

                            const lang = (movie.lang || 'Vietsub').toLowerCase();
                            const epRaw = (movie.episode_current || movie.episode || '').trim();
                            const type = movie.type || '';

                            const hasSub = lang.includes('sub') || lang.includes('phụ đề') || lang.includes('phu de') || lang.includes('vietsub') || (!lang.includes('thuyết minh') && !lang.includes('lồng tiếng'));
                            const hasTm = lang.includes('thuyết minh') || lang.includes('thuyet minh') || lang.includes('t.minh');
                            const hasLt = lang.includes('lồng tiếng') || lang.includes('long tieng') || lang.includes('l.tiếng');

                            let num = '';
                            const numMatch = epRaw.match(/(\d+)\s*\/\s*(\d+)/);
                            if (numMatch) {
                                num = numMatch[1];
                            } else {
                                const singleNumMatch = epRaw.match(/(?:tập|tap)?\s*(\d+)/i);
                                if (singleNumMatch) {
                                    num = singleNumMatch[1];
                                }
                            }

                            const isFull = !num && (
                                epRaw.toLowerCase().includes('full') || 
                                epRaw.toLowerCase().includes('hoàn tất') || 
                                epRaw.toLowerCase().includes('hoan tat') || 
                                type === 'single' || 
                                type === 'phim-le'
                            );

                            const epSuffix = num ? `. ${num}` : '';

                            let bottomBadges = [];

                            if (Array.isArray(movie.available_languages) && movie.available_languages.length > 0) {
                                movie.available_languages.forEach(item => {
                                    const parts = String(item).split(':');
                                    const tag = parts[0].toUpperCase().trim();
                                    const val = (parts[1] || '').trim();
                                    const isSingleEp = val === '1' || val.toLowerCase() === 'full' || epRaw.includes('1/1') || type === 'single' || type === 'phim-le';
                                    const epVal = (!isSingleEp && val && val.toLowerCase() !== 'full') ? `. ${val}` : (!isSingleEp && num ? `. ${num}` : '');
                                    if (tag === 'PD') {
                                        bottomBadges.push(`<span class="badge-seg-sub">${isSingleEp ? 'Full' : 'PĐ' + epVal}</span>`);
                                    } else if (tag === 'TM') {
                                        bottomBadges.push(`<span class="badge-seg-tm">TM${epVal}</span>`);
                                    } else if (tag === 'LT') {
                                        bottomBadges.push(`<span class="badge-seg-lt">LT${epVal}</span>`);
                                    }
                                });
                            }

                            if (bottomBadges.length === 0) {
                                if (hasSub) {
                                    bottomBadges.push(`<span class="badge-seg-sub">PĐ${epSuffix}</span>`);
                                }
                                if (hasTm) {
                                    bottomBadges.push(`<span class="badge-seg-tm">TM${epSuffix}</span>`);
                                }
                                if (hasLt && bottomBadges.length < 3) {
                                    bottomBadges.push(`<span class="badge-seg-lt">LT${epSuffix}</span>`);
                                }
                            }

                            if (bottomBadges.length === 0) {
                                const fallbackLabel = isFull ? 'Full' : (num ? `Tập ${num}` : 'HD');
                                bottomBadges.push(`<span class="badge-seg-sub">${fallbackLabel}</span>`);
                            }

                            return `
                                ${songNguHTML}
                                <div class="card-bottom-pills-center">
                                    ${bottomBadges.join('')}
                                </div>
                            `;
                        }

                        function createDeCuCardHTML(movie, idx = 0) {
                            const watchUrl = '/phim/' + movie.slug;
                            const rawPrimary = movie.poster_url || movie.thumb_url;
                            const rawFallback = movie.thumb_url || movie.poster_url;
                            const directPrimary = getImgUrl(rawPrimary, null, 0, 82, { direct: true });
                            const primaryImg = getImgUrl(rawPrimary, null, 420, 82);
                            const fallbackImg = getImgUrl(rawFallback, null, 420, 82);
                            const badgesHeaderHTML = renderDeCuBadgesHeader(movie);
                            const isAboveFold = idx < 3;

                            return `
                <div class="de-cu-card">
                    <a href="${watchUrl}" title="${movie.name}" style="text-decoration:none;" class="block">
                        <div class="de-cu-poster-wrap">
                            ${badgesHeaderHTML}

                            <img src="${primaryImg}" data-original-src="${directPrimary || primaryImg}" data-fallback="${fallbackImg}" data-slug="${movie.slug || ''}" data-title="${(movie.name || '').replace(/"/g, '&quot;')}" data-origin="${(movie.origin_name || '').replace(/"/g, '&quot;')}" alt="Xem phim ${(movie.name || 'APhim').replace(/"/g, '&quot;')} Vietsub Full HD" loading="${isAboveFold ? 'eager' : 'lazy'}" fetchpriority="auto" decoding="async" referrerpolicy="no-referrer" onerror="window.handleCardImgError(this)" />

                            <div class="phimmoi-play-overlay">
                                <div class="phimmoi-play-btn">
                                    ${PLAY_SVG_HTML}
                                </div>
                            </div>
                        </div>

                        <div class="de-cu-title-wrap">
                            <div class="de-cu-title-vi">${movie.name}</div>
                            <div class="de-cu-title-en">${movie.origin_name || '&nbsp;'}</div>
                        </div>
                    </a>
                </div>
            `;
                        }

                        // 2. Render Featured Card (Large 2x2 16:9 HD Display - Chuẩn hiện đại không che ảnh)
                        function createFeaturedCardHTML(movie) {
                            const watchUrl = '/phim/' + movie.slug;
                            const rawPrimary = movie.thumb_url || movie.poster_url;
                            const rawFallback = movie.poster_url || movie.thumb_url;
                            const directPrimary = getImgUrl(rawPrimary, null, 0, 82, { direct: true });
                            const primaryImg = getImgUrl(rawPrimary, null, 640, 82);
                            const fallbackImg = getImgUrl(rawFallback, null, 640, 82);
                            const badgesHeaderHTML = renderCardBadgesHeader(movie);

                            return `
                <div class="featured-card-item">
                    <a href="${watchUrl}" title="Xem phim ${(movie.name || '').replace(/"/g, '&quot;')} Vietsub Full HD" class="block w-full h-full relative" style="text-decoration:none;">
                        <div class="landscape-poster-wrap">
                            ${badgesHeaderHTML}

                            <img src="${primaryImg}" data-original-src="${directPrimary || primaryImg}" data-fallback="${fallbackImg}" data-slug="${movie.slug || ''}" data-title="${(movie.name || '').replace(/"/g, '&quot;')}" data-origin="${(movie.origin_name || '').replace(/"/g, '&quot;')}" alt="Xem phim ${(movie.name || 'APhim').replace(/"/g, '&quot;')} Vietsub Full HD" loading="lazy" fetchpriority="auto" decoding="async" referrerpolicy="no-referrer" class="single-feature-img" onerror="window.handleCardImgError(this)" />

                            <div class="phimmoi-play-overlay">
                                <div class="phimmoi-play-btn">
                                    ${PLAY_SVG_HTML}
                                </div>
                            </div>

                            <div class="card-bottom-overlay">
                                <div class="card-title-vi">${movie.name}</div>
                                <div class="card-title-en">${movie.origin_name || ''} ${movie.year ? '(' + movie.year + ')' : ''}</div>
                            </div>
                        </div>
                    </a>
                </div>
            `;
                        }

                        // 3. Render Normal Card Item (1x1 in Unified Grid - 16:9 Sharp Display)
                        function createNormalCardHTML(movie, idx = 0) {
                            const watchUrl = '/phim/' + movie.slug;
                            const rawPrimary = movie.thumb_url || movie.poster_url;
                            const rawFallback = movie.poster_url || movie.thumb_url;
                            const directPrimary = getImgUrl(rawPrimary, null, 0, 82, { direct: true });
                            const primaryImg = getImgUrl(rawPrimary, null, 480, 82);
                            const fallbackImg = getImgUrl(rawFallback, null, 480, 82);
                            const badgesHeaderHTML = renderCardBadgesHeader(movie);

                            return `
                <div class="normal-card-item">
                    <a href="${watchUrl}" title="Xem phim ${(movie.name || '').replace(/"/g, '&quot;')} Vietsub Full HD" class="block" style="text-decoration:none;">
                        <div class="landscape-poster-wrap">
                            ${badgesHeaderHTML}

                            <img src="${primaryImg}" data-original-src="${directPrimary || primaryImg}" data-fallback="${fallbackImg}" data-slug="${movie.slug || ''}" data-title="${(movie.name || '').replace(/"/g, '&quot;')}" data-origin="${(movie.origin_name || '').replace(/"/g, '&quot;')}" alt="Xem phim ${(movie.name || 'APhim').replace(/"/g, '&quot;')} Vietsub Full HD" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="window.handleCardImgError(this)" />

                            <div class="phimmoi-play-overlay">
                                <div class="phimmoi-play-btn">
                                    ${PLAY_SVG_HTML}
                                </div>
                            </div>

                            <div class="card-bottom-overlay">
                                <div class="card-title-vi">${movie.name}</div>
                                ${movie.origin_name ? `<div class="card-title-en">${movie.origin_name}</div>` : ''}
                            </div>
                        </div>
                    </a>
                </div>
            `;
                        }

                        // 🎯 In-Memory Cache for Section Tabs (0ms Instant Tab Switching)
                        const _sectionTabCache = new Map();

                        // 🎯 Tab Switching Handler for Section Filters (Zero Layout Shift + 0ms Switch)
                        window.switchSectionTab = async function (btnElement, containerId, apiUrl) {
                            const tabsContainer = btnElement.closest('.section-header-tabs');
                            if (tabsContainer) {
                                const tabs = tabsContainer.querySelectorAll('.section-header-tab');
                                tabs.forEach(tab => {
                                    tab.classList.remove('active');
                                    tab.classList.add('inactive');
                                });
                                btnElement.classList.remove('inactive');
                                btnElement.classList.add('active');
                            }

                            const gridEl = document.getElementById(containerId);
                            if (!gridEl) return;

                            const cacheKey = `${containerId}_${apiUrl}`;
                            if (_sectionTabCache.has(cacheKey)) {
                                gridEl.innerHTML = _sectionTabCache.get(cacheKey);
                                gridEl.style.opacity = '1';
                                return;
                            }

                            // Giữ nguyên layout, chỉ làm mờ nhẹ trong lúc nạp ngầm để trang không bị giật nhảy lên xuống
                            gridEl.style.transition = 'opacity 0.15s ease';
                            gridEl.style.opacity = '0.5';
                            gridEl.style.pointerEvents = 'none';

                            await loadUnifiedSection(apiUrl, containerId, 12);

                            gridEl.style.opacity = '1';
                            gridEl.style.pointerEvents = '';
                        };

                        // 🎯 Helper to safely get APhimCore even if script finishes parsing after DOMContentLoaded
                        async function getAPhimCore() {
                            if (window.APhimCore && typeof window.APhimCore.fetchMovieGridData === 'function') {
                                return window.APhimCore;
                            }
                            return new Promise((resolve) => {
                                let attempts = 0;
                                const interval = setInterval(() => {
                                    attempts++;
                                    if (window.APhimCore && typeof window.APhimCore.fetchMovieGridData === 'function') {
                                        clearInterval(interval);
                                        resolve(window.APhimCore);
                                    } else if (attempts > 150) {
                                        clearInterval(interval);
                                        resolve(window.APhimCore || {});
                                    }
                                }, 40);
                            });
                        }

                        // Single-flight deduplication across concurrent homepage sections/prewarmers
                        const _homeGridInflight = new Map();
                        async function fetchHomeGridDeduped(type, paramVal, page = 1) {
                            const key = `${type}|${paramVal || ''}|${page}`;
                            if (_homeGridInflight.has(key)) {
                                return _homeGridInflight.get(key);
                            }
                            const p = (async () => {
                                const core = await getAPhimCore();
                                if (typeof core.fetchMovieGridData !== 'function') {
                                    return { items: [], totalPages: 1, titlePage: '' };
                                }
                                return core.fetchMovieGridData(type, paramVal, page);
                            })().finally(() => {
                                _homeGridInflight.delete(key);
                            });
                            _homeGridInflight.set(key, p);
                            return p;
                        }

                        // 🎯 EXACT PHOTO #3 5-COLUMN RENDER LOGIC: 12 Items Total (1 Featured + 6 Right + 5 Bottom = 12 items, 3 FULL ROWS)
                        async function loadUnifiedSection(arg1, arg2, arg3, arg4 = 12) {
                            let type = 'list';
                            let paramVal = 'phim-moi-cap-nhat';
                            let containerId = '';
                            let limitCount = 12;

                            if (typeof arg1 === 'string' && (arg1.startsWith('http') || arg1.startsWith('/v1/api/'))) {
                                // Called via switchSectionTab(apiUrl, containerId, 12)
                                type = arg1;
                                paramVal = '';
                                containerId = arg2;
                                limitCount = arg3 || 12;
                            } else {
                                // Called via loadUnifiedSection(type, paramVal, containerId, limitCount)
                                type = arg1;
                                paramVal = arg2;
                                containerId = arg3;
                                limitCount = arg4 || 12;
                            }

                            const cacheKey = `${containerId}_${type}${paramVal ? '_' + paramVal : ''}`;
                            const sessionKey = `aphim_sec_v3_${cacheKey}`;
                            let cachedHTML = _sectionTabCache.get(cacheKey);
                            if (!cachedHTML) {
                                try {
                                    const saved = sessionStorage.getItem(sessionKey);
                                    if (saved) {
                                        cachedHTML = saved;
                                        _sectionTabCache.set(cacheKey, saved);
                                    }
                                } catch (e) { }
                            }
                            if (cachedHTML) {
                                const gridEl = document.getElementById(containerId);
                                if (gridEl) {
                                    gridEl.innerHTML = cachedHTML;
                                }
                                return;
                            }

                            try {
                                const res = await fetchHomeGridDeduped(type, paramVal, 1);
                                const items = res?.items || [];
                                if (!items.length) return;

                                const gridEl = document.getElementById(containerId);
                                if (gridEl) {
                                    const featuredHTML = createFeaturedCardHTML(items[0]);
                                    const normalCount = limitCount - 1; // 11 normal cards
                                    const normalHTML = items.slice(1, normalCount + 1).map((m, idx) => createNormalCardHTML(m, idx)).join('');
                                    const finalHTML = featuredHTML + normalHTML;
                                    _sectionTabCache.set(cacheKey, finalHTML);
                                    try { sessionStorage.setItem(sessionKey, finalHTML); } catch (e) { }
                                    gridEl.innerHTML = finalHTML;
                                }
                            } catch (err) {
                                console.warn('Lỗi API section:', type, paramVal, err);
                            }
                        }


                        // ==========================================
                        // 🎬 SHOWCASE "PHIM CHIẾU RẠP MỚI" — hero lớn + dải poster (desktop) / dots (mobile)
                        // ==========================================
                        // 15 poster cho dải desktop; mobile vẫn 12 chấm (giữ đúng như cũ)
                        const RAP_LIMIT_DESKTOP = 15;
                        const RAP_LIMIT_MOBILE = 12;
                        const rapLimit = function () {
                            try { return window.matchMedia('(min-width: 1024px)').matches ? RAP_LIMIT_DESKTOP : RAP_LIMIT_MOBILE; }
                            catch (e) { return RAP_LIMIT_DESKTOP; }
                        };
                        const RAP_ROTATE_MS = 7000;
                        const RAP_DESC_CACHE_KEY = 'aphim_rap_desc_v1';
                        let rapItems = [];
                        let rapIndex = 0;
                        let rapTimer = null;
                        let rapHoverPause = false;
                        const rapDescMemory = new Map();
                        // tmdb.id → URL backdrop lớn (1280px). phimimg chỉ có thumb 780×439 nên ảnh nền bị nhòe khi phóng ~1.8x
                        const rapBackdropMemory = new Map();

                        // Bỏ HTML trong mô tả phimapi → text thuần gọn để đè lên hero
                        function rapPlainHtml(html) {
                            return String(html || '')
                                .replace(/<\s*br\s*\/?\s*>/gi, ' ')
                                .replace(/<\/\s*p\s*>/gi, ' ')
                                .replace(/<[^>]+>/g, ' ')
                                .replace(/&mdash;|&ndash;|&#8212;|&#8211;/gi, '-')
                                .replace(/[\u2013\u2014\u2015]/g, '-')
                                .replace(/\s+/g, ' ')
                                .trim();
                        }

                        function rapEpisodeSlug(movie) {
                            const ep = String(movie.episode_current || '').trim();
                            if (!ep || /full|trọn\s*bộ|1080|480p|720p|hd\b/i.test(ep)) return 'full';
                            const num = ep.replace(/[^0-9]/g, '');
                            return num ? 'tap-' + num : 'full';
                        }

                        function rapWatchUrl(movie) {
                            return '/xem-phim/' + movie.slug + '/' + rapEpisodeSlug(movie);
                        }

                        function rapReadDescCache() {
                            try {
                                const raw = sessionStorage.getItem(RAP_DESC_CACHE_KEY);
                                if (!raw) return {};
                                const obj = JSON.parse(raw);
                                return (obj && typeof obj === 'object') ? obj : {};
                            } catch (e) { return {}; }
                        }

                        function rapWriteDescCache(slug, text) {
                            try {
                                const obj = rapReadDescCache();
                                obj[slug] = text || '';
                                sessionStorage.setItem(RAP_DESC_CACHE_KEY, JSON.stringify(obj));
                            } catch (e) { }
                        }

                        // Mô tả KHÔNG có trong payload danh sách ⇒ xin chi tiết cho riêng phim đang hiện (cache lại)
                        async function rapEnsureDesc(movie) {
                            if (!movie || !movie.slug) return '';
                            if (rapDescMemory.has(movie.slug)) return rapDescMemory.get(movie.slug);
                            const cached = rapReadDescCache();
                            if (typeof cached[movie.slug] === 'string') {
                                rapDescMemory.set(movie.slug, cached[movie.slug]);
                                return cached[movie.slug];
                            }
                            try {
                                const res = await fetch('/api/movie-merged/' + encodeURIComponent(movie.slug) + '?meta=1');
                                if (!res.ok) throw new Error('HTTP ' + res.status);
                                const json = await res.json();
                                const raw = (json && json.movie && (json.movie.content || json.movie.overview)) || '';
                                const text = rapPlainHtml(raw).slice(0, 320);
                                rapDescMemory.set(movie.slug, text);
                                rapWriteDescCache(movie.slug, text);
                                return text;
                            } catch (err) {
                                rapDescMemory.set(movie.slug, '');
                                return '';
                            }
                        }

                        // Lấy backdrop 1280px của TMDB (qua proxy /api/tmdb đã cache 15 phút ở server).
                        // Không có tmdb.id / không có backdrop_path → trả '' và giữ ảnh phimimg 780px.
                        async function rapEnsureBackdrop(movie) {
                            const t = movie && movie.tmdb;
                            const id = t && t.id;
                            if (!id) return '';
                            const key = String(id);
                            if (rapBackdropMemory.has(key)) return rapBackdropMemory.get(key);
                            try {
                                const res = await fetch('/api/tmdb/' + (t.type === 'tv' ? 'tv' : 'movie') + '/' + encodeURIComponent(id));
                                if (!res.ok) throw new Error('HTTP ' + res.status);
                                const json = await res.json();
                                const bp = json && json.backdrop_path;
                                const rapTmdbSize = (typeof window !== 'undefined' && window.innerWidth < 768) ? 'w780' : 'original';
                                const url = bp ? 'https://image.tmdb.org/t/p/' + rapTmdbSize + bp : '';
                                rapBackdropMemory.set(key, url);
                                return url;
                            } catch (err) {
                                rapBackdropMemory.set(key, '');
                                return '';
                            }
                        }

                        // Đổi src khi ảnh mới đã tải xong để không bị nháy/trắng giữa chừng
                        function rapApplyBackdrop(movie, hero) {
                            if (!hero) return;
                            const img = hero.querySelector('.rap-hero-media img');
                            if (!img) return;
                            const t = movie && movie.tmdb;
                            const key = t && t.id ? String(t.id) : '';
                            const use = function (url) {
                                if (!url || img.getAttribute('data-original-src') === url) return;
                                img.setAttribute('data-original-src', url);
                                img.setAttribute('data-src', url);
                                img.src = url;
                            };
                            if (key && rapBackdropMemory.has(key)) { use(rapBackdropMemory.get(key)); return; }
                            rapEnsureBackdrop(movie).then(function (url) {
                                if (!url) return;
                                if (!rapItems[rapIndex] || rapItems[rapIndex].slug !== movie.slug) return;
                                const pre = new Image();
                                pre.onload = function () {
                                    const cur = hero.querySelector('.rap-hero-media img');
                                    if (cur && rapItems[rapIndex] && rapItems[rapIndex].slug === movie.slug) use(url);
                                };
                                pre.src = url;
                            });
                        }

                        function rapHeroMetaHTML(movie) {
                            const chips = [];
                            const vote = movie.tmdb && Number(movie.tmdb.vote_average);
                            if (vote > 0) {
                                chips.push('<span class="rap-chip rap-chip-tmdb"><span class="tmdb-k">TMDB</span><span class="tmdb-v">' + vote.toFixed(1) + '</span></span>');
                            }
                            if (movie.year) chips.push('<span class="rap-chip">' + movie.year + '</span>');
                            const epLabel = String(movie.episode_current || '').trim() || 'Full';
                            chips.push('<span class="rap-chip">' + epLabel + '</span>');
                            if (movie.time) chips.push('<span class="rap-chip">' + movie.time + '</span>');
                            return chips.join('');
                        }

                        function rapHeroGenresHTML(movie) {
                            const cats = Array.isArray(movie.category) ? movie.category : [];
                            return cats.slice(0, 4).map(function (c) {
                                return '<span class="rap-genre">' + (c.name || '') + '</span>';
                            }).join('');
                        }

                        // desc = chuỗi mô tả;  desc = null → đặt skeleton 3 dòng trong lúc chờ API chi tiết
                        function rapHeroBodyHTML(movie, desc) {
                            const viTitle = movie.name || '';
                            const origin = movie.origin_name || '';
                            const descBlock = (desc === null)
                                ? '<div class="rap-hero-desc-skel">' + rapSkeletonDescHTML() + '</div>'
                                : '<p class="rap-hero-desc">' + (desc || '') + '</p>';
                            return '' +
                                '<h3 class="rap-hero-title"><a href="/phim/' + movie.slug + '" title="' + viTitle.replace(/"/g, '&quot;') + '">' + viTitle + '</a></h3>' +
                                (origin ? '<div class="rap-hero-origin">' + origin + '</div>' : '') +
                                '<div class="rap-hero-meta">' + rapHeroMetaHTML(movie) + '</div>' +
                                '<div class="rap-hero-genres">' + rapHeroGenresHTML(movie) + '</div>' +
                                descBlock +
                                '<div class="rap-hero-actions">' +
                                    '<a class="rap-play" href="' + rapWatchUrl(movie) + '" title="Xem ngay ' + viTitle.replace(/"/g, '&quot;') + '">' + PLAY_SVG_HTML + '</a>' +
                                    '<div class="rap-soft-btns">' +
                                        '<button type="button" class="rap-soft-btn" data-rap-fav aria-label="Thêm vào yêu thích">' +
                                            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.6l-1-1a5.5 5.5 0 1 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8z"/></svg>' +
                                        '</button>' +
                                        '<span class="rap-soft-divider"></span>' +
                                        '<a class="rap-soft-btn" href="/phim/' + movie.slug + '" aria-label="Thông tin phim">' +
                                            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"></circle><line x1="12" y1="11" x2="12" y2="17"></line><line x1="12" y1="7.5" x2="12" y2="7.6"></line></svg>' +
                                        '</a>' +
                                    '</div>' +
                                '</div>';
                        }

                        // 5 đốm sáng vàng lơ lửng trên nền hero (chỉ tạo ở desktop ≥1024px để không tốn blur GPU trên mobile)
                        function rapOrbsHTML() {
                            if (window.innerWidth < 1024) return '';
                            return '<i class="rap-hero-orb"></i><i class="rap-hero-orb"></i><i class="rap-hero-orb"></i>' +
                                '<i class="rap-hero-orb"></i><i class="rap-hero-orb"></i>';
                        }

                        function rapSkeletonDescHTML() {
                            return '<div class="rap-skel-line w85"><div class="skeleton-shimmer-bar"></div></div>' +
                                '<div class="rap-skel-line w85" style="width:72%"><div class="skeleton-shimmer-bar"></div></div>' +
                                '<div class="rap-skel-line w35"><div class="skeleton-shimmer-bar"></div></div>';
                        }

                        function rapRenderHero() {
                            const host = document.getElementById('rapShowcase');
                            if (!host || !rapItems.length) return;
                            const movie = rapItems[rapIndex];
                            let hero = host.querySelector('.rap-hero');
                            if (!hero) {
                                hero = document.createElement('div');
                                hero.className = 'rap-hero';
                                host.insertBefore(hero, host.firstChild);
                            }
                            const isRapDesktop = window.innerWidth >= 1024;
                            const img = isRapDesktop
                                ? getImgUrl(movie.thumb_url || movie.poster_url, null, 1280, 90, { hero: true })
                                : getImgUrl(movie.thumb_url || movie.poster_url, null, 780, 88, { hero: true, mobileHero: true });
                            const fallback = getImgUrl(movie.poster_url || movie.thumb_url, null, isRapDesktop ? 1280 : 780, 88, { hero: true, mobileHero: !isRapDesktop });
                            const cachedDesc = rapDescMemory.has(movie.slug) ? (rapDescMemory.get(movie.slug) || '') : null;
                            // Dải poster nằm BÊN TRONG ô hero, mà innerHTML sẽ xóa sạch con → giữ lại rồi gắn lại sau
                            const strip = host.querySelector('#rapStrip');
                            const safeRapName = String(movie.name || 'APhim').replace(/"/g, '&quot;');
                            const safeRapOrigin = String(movie.origin_name || '').replace(/"/g, '&quot;');
                            hero.innerHTML =
                                '<a class="rap-hero-media" href="/phim/' + movie.slug + '" title="Xem phim ' + safeRapName + ' Full HD Vietsub">' +
                                    '<img src="' + img + '" data-original-src="' + img + '" data-fallback="' + fallback + '" data-slug="' + (movie.slug || '') + '" data-title="' + safeRapName + '" data-origin="' + safeRapOrigin + '" alt="Xem phim ' + safeRapName + ' Vietsub Full HD" loading="' + (isRapDesktop ? 'eager' : 'lazy') + '" fetchpriority="' + (isRapDesktop && rapIndex === 0 ? 'high' : 'auto') + '" decoding="async" referrerpolicy="no-referrer" onerror="window.handleCardImgError(this)" />' +
                                    '<span class="rap-hero-fade"></span>' +
                                    '<span class="rap-hero-grain"></span>' +
                                    '<span class="rap-hero-orbs">' + rapOrbsHTML() + '</span>' +
                                '</a>' +
                                '<div class="rap-hero-body">' + rapHeroBodyHTML(movie, cachedDesc) + '</div>';
                            if (strip) hero.appendChild(strip);
                            rapApplyBackdrop(movie, hero);

                            if (cachedDesc !== null) return;
                            rapEnsureDesc(movie).then(function (text) {
                                // Chỉ điền nếu người xem vẫn đang ở đúng phim (đừng ghi đè sau khi đã chuyển)
                                if (!rapItems[rapIndex] || rapItems[rapIndex].slug !== movie.slug) return;
                                const body = host.querySelector('.rap-hero-body');
                                if (body) body.innerHTML = rapHeroBodyHTML(movie, text || '');
                            });
                        }

                        function rapRenderStrip() {
                            const strip = document.getElementById('rapStrip');
                            if (!strip) return;
                            // Mobile (<1024px) dùng .rap-dots, không tạo 12 <img> ẩn trong DOM để giảm giải mã ảnh & RAM
                            if (window.innerWidth < 1024) {
                                strip.innerHTML = '';
                                if (!strip.dataset.desktopResizeBound && window.matchMedia) {
                                    strip.dataset.desktopResizeBound = '1';
                                    const mq = window.matchMedia('(min-width: 1024px)');
                                    const onWide = function (e) { if (e.matches && rapItems.length && !strip.children.length) rapRenderStrip(); };
                                    if (mq.addEventListener) mq.addEventListener('change', onWide);
                                    else if (mq.addListener) mq.addListener(onWide);
                                }
                                return;
                            }
                            strip.innerHTML = rapItems.map(function (m, i) {
                                const rawPoster = m.poster_url || m.thumb_url;
                                const directPoster = getImgUrl(rawPoster, null, 0, 82, { direct: true });
                                const poster = getImgUrl(rawPoster, null, 240, 82);
                                const safeStripName = String(m.name || 'APhim').replace(/"/g, '&quot;');
                                return '<div class="rap-thumb' + (i === rapIndex ? ' active' : '') + '" data-rap-idx="' + i + '" title="Xem phim ' + safeStripName + ' Full HD Vietsub">' +
                                    '<img src="' + poster + '" data-original-src="' + (directPoster || poster) + '" alt="Xem phim ' + safeStripName + ' Vietsub Full HD" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="window.handleCardImgError(this)" />' +
                                '</div>';
                            }).join('');
                        }

                        function rapRenderDots() {
                            const dots = document.getElementById('rapDots');
                            if (!dots) return;
                            dots.innerHTML = rapItems.map(function (m, i) {
                                return '<button type="button" class="rap-dot' + (i === rapIndex ? ' active' : '') + '" data-rap-idx="' + i + '" aria-label="' + String(m.name || '').replace(/"/g, '&quot;') + '"></button>';
                            }).join('');
                        }

                        function rapMarkActive() {
                            document.querySelectorAll('#rapStrip .rap-thumb, #rapDots .rap-dot').forEach(function (el) {
                                el.classList.toggle('active', Number(el.getAttribute('data-rap-idx')) === rapIndex);
                            });
                        }

                        function rapGo(nextIdx, byUser) {
                            if (!rapItems.length) return;
                            const n = rapItems.length;
                            rapIndex = ((nextIdx % n) + n) % n;
                            const host = document.getElementById('rapShowcase');
                            const hero = host && host.querySelector('.rap-hero');
                            if (hero) hero.classList.add('is-swapping');
                            setTimeout(function () {
                                rapRenderHero();
                                rapMarkActive();
                                const h2 = host && host.querySelector('.rap-hero');
                                if (h2) h2.classList.remove('is-swapping');
                            }, hero ? 180 : 0);
                            if (byUser) rapRestartRotate();
                        }

                        function rapRestartRotate() {
                            if (rapTimer) clearInterval(rapTimer);
                            rapTimer = setInterval(function () {
                                if (rapHoverPause || document.hidden) return;
                                rapGo(rapIndex + 1, false);
                            }, RAP_ROTATE_MS);
                        }

                        function rapToggleFav(btn, movie) {
                            if (!movie) return;
                            if (typeof authService !== 'undefined' && !authService.isLoggedIn()) {
                                if (typeof showAuthModal === 'function') showAuthModal('login');
                                return;
                            }
                            if (typeof userService === 'undefined') return;
                            if (userService.isFavorite(movie.slug)) {
                                userService.removeFromFavorites(movie.slug);
                                if (typeof showNotification === 'function') showNotification('Đã xóa khỏi danh sách yêu thích', 'info');
                            } else {
                                userService.addToFavorites({ slug: movie.slug, name: movie.name, thumb_url: movie.thumb_url, year: movie.year || '' });
                                if (typeof showNotification === 'function') showNotification('Đã thêm vào danh sách yêu thích', 'success');
                            }
                            const svg = btn.querySelector('svg');
                            const on = userService.isFavorite(movie.slug);
                            if (svg) {
                                svg.setAttribute('fill', on ? '#ef4444' : 'none');
                                svg.style.color = on ? '#ef4444' : '#fff';
                            }
                        }

                        async function loadRapShowcase() {
                            const host = document.getElementById('rapShowcase');
                            if (!host || rapItems.length) return;
                            try {
                                const res = await fetchHomeGridDeduped('list', 'phim-chieu-rap', 1);
                                const items = (res && res.items) ? res.items.slice(0, rapLimit()) : [];
                                if (!items.length) return;
                                rapItems = items;
                                rapIndex = 0;

                                if (!host.querySelector('#rapStrip')) {
                                    const strip = document.createElement('div');
                                    strip.id = 'rapStrip';
                                    strip.className = 'rap-strip';
                                    host.appendChild(strip);
                                }
                                if (!host.querySelector('#rapDots')) {
                                    const dots = document.createElement('div');
                                    dots.id = 'rapDots';
                                    dots.className = 'rap-dots';
                                    host.appendChild(dots);
                                }

                                rapRenderHero();
                                rapRenderStrip();
                                rapRenderDots();
                                rapRestartRotate();

                                // Warm sẵn mô tả + backdrop 2 phim kế tiếp để chuyển hero là có nội dung/ảnh nét ngay
                                (async function () {
                                    for (let k = 1; k <= 2 && k < rapItems.length; k++) {
                                        await rapEnsureDesc(rapItems[k]);
                                        rapEnsureBackdrop(rapItems[k]);
                                    }
                                })();

                                // Desktop: hover vào hero thì tạm dừng tự xoay
                                host.addEventListener('mouseenter', function () { rapHoverPause = true; });
                                host.addEventListener('mouseleave', function () { rapHoverPause = false; });

                                // 1 chạm: poster / dot / nút yêu thích (delegated, không cần onclick inline)
                                host.addEventListener('click', function (ev) {
                                    const pick = ev.target.closest('[data-rap-idx]');
                                    if (pick) {
                                        ev.preventDefault();
                                        rapGo(Number(pick.getAttribute('data-rap-idx')), true);
                                        return;
                                    }
                                    const fav = ev.target.closest('[data-rap-fav]');
                                    if (fav) {
                                        ev.preventDefault();
                                        rapToggleFav(fav, rapItems[rapIndex]);
                                    }
                                });

                                // Mobile: vuốt trái/phải trên hero để đổi phim
                                let rapTouchX = null;
                                host.addEventListener('touchstart', function (ev) {
                                    rapTouchX = ev.touches[0].clientX;
                                    rapHoverPause = true;
                                }, { passive: true });
                                host.addEventListener('touchend', function (ev) {
                                    if (rapTouchX === null) return;
                                    const dx = (ev.changedTouches[0] || {}).clientX - rapTouchX;
                                    rapTouchX = null;
                                    rapHoverPause = false;
                                    if (Math.abs(dx) > 48) rapGo(rapIndex + (dx < 0 ? 1 : -1), true);
                                }, { passive: true });
                            } catch (err) {
                                console.warn('Lỗi showcase phim chiếu rạp:', err);
                            }
                        }


                        // 🎯 RENDER TOP #10 CARD (LANDSCAPE 16:9 WITH STAR RATING & PLATFORM RANK BADGES)
                        function createTop10CardHTML(movie, index) {
                            const watchUrl = '/phim/' + movie.slug;
                            const rawPrimary = movie.thumb_url || movie.poster_url;
                            const rawFallback = movie.poster_url || movie.thumb_url;
                            const directPrimary = getImgUrl(rawPrimary, null, 0, 82, { direct: true });
                            const img = getImgUrl(rawPrimary, null, 480, 82);
                            const fallbackImg = getImgUrl(rawFallback, null, 480, 82);
                            const rank = index + 1;
                            const isFirst = (index === 0);

                            let starVal = movie.starRating;
                            if (!starVal) {
                                const base = 9.8 - (index * 0.12);
                                starVal = base.toFixed(1);
                            }

                            const badgesHeaderHTML = renderCardBadgesHeader(movie, { rank, starRating: starVal });
                            const enTitle = movie.origin_name || movie.name || '';

                            return `
                <a href="${watchUrl}" title="${movie.name}" class="top10-card normal-card-item ${isFirst ? 'top10-card-first' : ''}">
                    <div class="landscape-poster-wrap">
                        ${badgesHeaderHTML}
                        <img src="${img}" data-original-src="${directPrimary || img}" data-fallback="${fallbackImg}" data-slug="${movie.slug || ''}" data-title="${(movie.name || '').replace(/"/g, '&quot;')}" data-origin="${enTitle.replace(/"/g, '&quot;')}" alt="${movie.name}" loading="lazy" fetchpriority="auto" decoding="async" referrerpolicy="no-referrer" onerror="window.handleCardImgError(this)" />
                        <div class="card-bottom-overlay">
                            <div class="card-title-vi" title="${movie.name}">${movie.name}</div>
                            <div class="card-title-en" title="${enTitle}">${enTitle}</div>
                        </div>
                    </div>
                </a>
            `;
                        }

                        let currentTop10Type = 'phim-le';
                        let currentTop10Platform = 'netflix';
                        let currentTop10Region = 'viet-nam';
                        const _top10MemoryCache = new Map();

                        // 🎯 CHỮ KÝ ĐẶC TRƯNG & SIÊU PHẨM CHÍNH HÃNG CỦA TỪNG NỀN TẢNG STREAMING
                        const PLATFORM_SIGNATURES = {
                            netflix: {
                                name: 'Netflix',
                                phimLe: ['red notice', 'extraction', 'the gray man', 'heart of stone', 'glass onion', 'society of the snow', 'rebel moon', 'lift', 'atlas', 'carry-on', 'damsel', 'beverly hills cop', 'leave the world behind', 'bird box', 'space sweepers'],
                                phimBo: ['squid game', 'stranger things', 'wednesday', 'the witcher', 'one piece', 'queen of tears', 'all of us are dead', 'bridgerton', 'money heist', 'the glory', 'sweet home', 'parasyte the grey', 'monsters', 'avatar the last airbender', 'cobra kai', 'black knight']
                            },
                            appletv: {
                                name: 'Apple TV+',
                                phimLe: ['killers of the flower moon', 'napoleon', 'fly me to the moon', 'argylle', 'coda', 'greyhound', 'the family plan', 'ghosted', 'finch', 'tetris', 'wolfs', 'the banker', 'cherry', 'emancipation'],
                                phimBo: ['ted lasso', 'severance', 'silo', 'foundation', 'the morning show', 'slow horses', 'hijack', 'pachinko', 'masters of the air', 'presumed innocent', 'see', 'black bird', 'dark matter', 'shrinking', 'sugar', 'manhunt', 'bad monkey']
                            },
                            prime: {
                                name: 'Amazon Prime',
                                phimLe: ['road house', 'the idea of you', 'red one', 'air', 'saltburn', 'the tomorrow war', 'shotgun wedding', 'samaritan', 'thirteen lives', 'my policeman', 'creed', 'the bees keeper', 'oppenheimer'],
                                phimBo: ['the boys', 'rings of power', 'fallout', 'reacher', 'invincible', 'the wheel of time', 'gen v', 'jack ryan', 'citadel', 'mr and mrs smith', 'hazbin hotel', 'the summer i turned pretty', 'the peripheral', 'outer range']
                            },
                            disney: {
                                name: 'Disney+',
                                phimLe: ['inside out 2', 'deadpool & wolverine', 'deadpool', 'moana', 'guardians of the galaxy', 'avatar the way of water', 'elemental', 'wish', 'haunted mansion', 'the marvels', 'the little mermaid', 'turning red', 'encanto', 'indiana jones', 'frozen'],
                                phimBo: ['shogun', 'loki', 'moving', 'the mandalorian', 'ahsoka', 'wandavision', 'percy jackson', 'star wars', 'secret invasion', 'agatha all along', 'moon knight', 'big bet', 'x-men 97', 'what if', 'andor', 'the acolyte']
                            },
                            max: {
                                name: 'Max (HBO)',
                                phimLe: ['dune part two', 'dune', 'the batman', 'barbie', 'oppenheimer', 'wonka', 'aquaman and the lost kingdom', 'furiosa a mad max saga', 'beetlejuice', 'godzilla x kong', 'meg 2', 'the flash', 'blue beetle', 'joker'],
                                phimBo: ['house of the dragon', 'the penguin', 'the last of us', 'game of thrones', 'succession', 'euphoria', 'dune prophecy', 'true detective', 'the white lotus', 'tokyo vice', 'chernobyl', 'industry', 'hacks', 'barry', 'peacemaker']
                            },
                            paramount: {
                                name: 'Paramount+',
                                phimLe: ['mission impossible', 'top gun maverick', 'a quiet place day one', 'a quiet place', 'transformers', 'dungeons & dragons', 'scream', 'babylon', 'smile', 'bob marley', 'paw patrol', 'sonic the hedgehog'],
                                phimBo: ['yellowstone', 'tulsa king', 'mayor of kingstown', '1923', '1883', 'special ops lioness', 'landman', 'halo', 'knuckles', 'star trek', 'the curse', 'rabbit hole', 'evil', 'lawmen bass reeves', 'criminal minds']
                            },
                            mgm: {
                                name: 'MGM+',
                                phimLe: ['no time to die', 'creed iii', 'the bees keeper', 'challengers', 'american fiction', 'saltburn', 'bottoms', 'air', 'the covenant', 'operation fortune', 'wrath of man', 'house of gucci', 'skyfall'],
                                phimBo: ['from', 'godfather of harlem', 'billy the kid', 'beacon 23', 'hotel cocaine', 'belgravia', 'rogue heroes', 'condor', 'domina', 'emperor of ocean park', 'war of the worlds', 'bridge and tunnel']
                            },
                            amc: {
                                name: 'AMC+',
                                phimLe: ['the walking dead', 'silent night', 'boyhood', 'snowpiercer', 'the green knight', 'midsommar', 'drive', 'whiplash', 'the witch', 'hereditary', 'nightcrawler', 'sicario'],
                                phimBo: ['the walking dead daryl dixon', 'the walking dead the ones who live', 'the walking dead dead city', 'the walking dead', 'better call saul', 'breaking bad', 'interview with the vampire', 'dark winds', 'mayfair witches', 'monsieur spade', 'parish', 'gangs of london', 'the terror']
                            },
                            canal: {
                                name: 'CANAL+',
                                phimLe: ['anatomy of a fall', 'the zone of interest', 'the count of monte cristo', 'jeanne du barry', 'emilia perez', 'the three musketeers', 'french connection', 'bac nord', 'la haine', 'the artist', 'intouchables'],
                                phimBo: ['b.r.i', 'paris police', 'the bureau', 'spiral', 'baron noir', 'django', 'marie antoinette', 'valide', 'infiniti', 'midnight sun', 'zerozerozero', 'the young pope', 'lupin']
                            },
                            peacock: {
                                name: 'Peacock',
                                phimLe: ['oppenheimer', 'five nights at freddys', 'the holdovers', 'exorcist believer', 'monkey man', 'despicable me 4', 'abigail', 'the fall guy', 'm3gan', 'tar', 'nope', 'cocaine bear'],
                                phimBo: ['ted', 'poker face', 'twisted metal', 'the continental', 'those about to die', 'bel-air', 'dr death', 'based on a true story', 'apples never fall', 'mr robot', 'the resort', 'bates motel']
                            },
                            hulu: {
                                name: 'Hulu',
                                phimLe: ['prey', 'poor things', 'all of us strangers', 'no one will save you', 'boston strangler', 'fresh', 'palm springs', 'run', 'hellraiser', 'vacation friends', 'the menu', 'predator'],
                                phimBo: ['the bear', 'only murders in the building', 'shogun', 'the handmaids tale', 'tell me lies', 'under the bridge', 'a murder at the end of the world', 'fargo', 'american horror story', 'nine perfect strangers', 'the dropout', 'dopesick', 'futurama']
                            }
                        };

                        // 🎯 TỪ KHÓA SIÊU HIT THEO TỪNG QUỐC GIA & KHU VỰC
                        const COUNTRY_HIT_QUERIES = {
                            'viet-nam': ['mai', 'lat mat', 'dat rung phuong nam', 'gap lai chi bau', 'ke an hon', 'nguoi vo cuoi cung', 'nha ba nu', 'bo gia', 'tro tan ruc ro', 'con nhot mot chong', 'chi chi em em', 'tet o lang dia nguc'],
                            'han-quoc': ['queen of tears', 'squid game', 'all of us are dead', 'moving', 'the glory', 'sweet home', 'parasyte the grey', 'crash landing on you', 'vincenzo', 'king the land', 'big bet', 'exhuma'],
                            'trung-quoc': ['cau chuyen hoa hong', 'duong trieu quy su luc', 'khanh du nien', 'mac vu van gian', 'vung bien trong mo uoc', 'truong tuong tu', 'than an', 'ninh an nhu mong'],
                            'au-my': ['oppenheimer', 'dune', 'deadpool', 'inside out', 'house of the dragon', 'the boys', 'fallout', 'shogun', 'ted lasso', 'yellowstone', 'from'],
                            'nhat-ban': ['doraemon', 'conan', 'jujutsu kaisen', 'demon slayer', 'godzilla minus one', 'shogun', 'one piece', 'attack on titan'],
                            'thai-lan': ['gia tai cua ngoai', 'thien tai bat hao', 'tinh nguoi duyen ma', 'tee yod', 'bay tinh yeu', 'nguoi hung yeu dau']
                        };

                        // 🚀 SIÊU ĐỘNG CƠ XẾP HẠNG TOP #10 TỨC THÌ (0ms INSTANT IN-MEMORY ENGINE)
                        let _top10IsFetching = false;

                        async function fetchTop10Data(forceRefresh = false) {
                            const gridEl = document.getElementById('grid-top-10');
                            if (!gridEl) return;

                            const cacheKey = `${currentTop10Platform}_${currentTop10Type}_${currentTop10Region}`;
                            const sessionKey = `aphim_top10_v1_${cacheKey}`;

                            // ⚡ 1. SIÊU TỐC: Trả kết quả ngay lập tức trong 0ms từ bộ nhớ Cache (RAM + SessionStorage)
                            let cachedMovies = _top10MemoryCache.get(cacheKey);
                            if (!cachedMovies) {
                                try {
                                    const saved = sessionStorage.getItem(sessionKey);
                                    if (saved) {
                                        cachedMovies = JSON.parse(saved);
                                        _top10MemoryCache.set(cacheKey, cachedMovies);
                                    }
                                } catch (e) { }
                            }
                            if (!forceRefresh && cachedMovies && cachedMovies.length) {
                                gridEl.innerHTML = cachedMovies.map((m, idx) => createTop10CardHTML(m, idx)).join('');
                                return;
                            }

                            // Nếu đã có phim cũ đang hiển thị, giữ nguyên và chỉ thêm hiệu ứng nhẹ, không xoá trắng gây giật
                            if (!gridEl.children.length || gridEl.querySelector('.animate-spin')) {
                                gridEl.innerHTML = `
                    <div class="col-span-full py-10 flex items-center justify-center text-gray-400">
                        <div class="inline-block w-7 h-7 border-3 border-[#38bdf8] border-t-transparent rounded-full animate-spin"></div>
                        <span class="ml-3 text-sm font-semibold tracking-wide">Đang nạp nhanh TOP #10...</span>
                    </div>
                `;
                            }

                            try {
                                const platformInfo = PLATFORM_SIGNATURES[currentTop10Platform] || PLATFORM_SIGNATURES['netflix'];
                                const pool = [];
                                const seen = new Set();

                                // ⚡ 2. TỐI ƯU HÓA: Tải song song nhanh kho phim chính theo luồng (single-flight deduped)
                                if (currentTop10Region === 'toan-cau') {
                                    // Luồng Toàn Cầu: Lấy 2 trang đầu của danh mục + 4 từ khóa hot nhất
                                    const queryList = (currentTop10Type === 'phim-le') ? (platformInfo.phimLe || []) : (platformInfo.phimBo || []);
                                    const fastQueries = queryList.slice(0, 4);

                                    const searchPromises = fastQueries.map(kw =>
                                        fetchHomeGridDeduped('search', kw, 1).then(r => (r && r.items && r.items[0]) ? r.items[0] : null).catch(() => null)
                                    );

                                    const [searchResults, listP1, listP2] = await Promise.all([
                                        Promise.all(searchPromises),
                                        fetchHomeGridDeduped('list', currentTop10Type, 1).catch(() => ({ items: [] })),
                                        fetchHomeGridDeduped('list', currentTop10Type, 2).catch(() => ({ items: [] }))
                                    ]);

                                    for (const m of searchResults) {
                                        if (m && m.slug && !seen.has(m.slug)) {
                                            seen.add(m.slug);
                                            m._isPlatformExclusive = true;
                                            pool.push(m);
                                        }
                                    }

                                    const combinedList = [...(listP1.items || []), ...(listP2.items || [])];
                                    for (const m of combinedList) {
                                        if (m && m.slug && !seen.has(m.slug)) {
                                            seen.add(m.slug);
                                            pool.push(m);
                                        }
                                    }
                                } else {
                                    // Luồng Quốc Gia: Lấy trực tiếp danh sách quốc gia (Trang 1 & 2) + 3 hit quốc gia
                                    const countryKwList = COUNTRY_HIT_QUERIES[currentTop10Region] || [];
                                    const fastCountryQueries = countryKwList.slice(0, 3);

                                    const searchPromises = fastCountryQueries.map(kw =>
                                        fetchHomeGridDeduped('search', kw, 1).then(r => (r && r.items && r.items[0]) ? r.items[0] : null).catch(() => null)
                                    );

                                    const [searchResults, countryP1, countryP2] = await Promise.all([
                                        Promise.all(searchPromises),
                                        fetchHomeGridDeduped('country', currentTop10Region, 1).catch(() => ({ items: [] })),
                                        fetchHomeGridDeduped('country', currentTop10Region, 2).catch(() => ({ items: [] }))
                                    ]);

                                    for (const m of searchResults) {
                                        if (m && m.slug && !seen.has(m.slug)) {
                                            seen.add(m.slug);
                                            m._isCountryHit = true;
                                            pool.push(m);
                                        }
                                    }

                                    const combinedCountry = [...(countryP1.items || []), ...(countryP2.items || [])];
                                    for (const m of combinedCountry) {
                                        if (m && m.slug && !seen.has(m.slug)) {
                                            seen.add(m.slug);
                                            pool.push(m);
                                        }
                                    }
                                }

                                // ⚡ 3. LỌC ĐÚNG LOẠI PHIM & CHẤM ĐIỂM XẾP HẠNG
                                const scoredMovies = pool
                                    .filter(movie => {
                                        if (!movie || !movie.slug) return false;
                                        const ep = (movie.episode_current || movie.episode || '').toLowerCase();
                                        const isSingle = (movie.type === 'single' || ep.includes('full'));
                                        if (currentTop10Type === 'phim-le') return isSingle;
                                        if (currentTop10Type === 'phim-bo') return !isSingle;
                                        return true;
                                    })
                                    .map((movie, idx) => {
                                        let score = 0;

                                        if (movie._isPlatformExclusive || movie._isCountryHit) {
                                            score += 150;
                                        }

                                        // Đánh giá sao & độ thịnh hành
                                        const rawRating = parseFloat(movie.tmdb?.vote_average || movie.rating || movie.imdb_rating || 0);
                                        if (rawRating > 0) {
                                            score += (rawRating * 16);
                                            movie.starRating = rawRating.toFixed(1);
                                        } else {
                                            const genStar = (9.9 - (idx * 0.08) - (Math.random() * 0.12)).toFixed(1);
                                            movie.starRating = Math.max(8.5, Math.min(9.9, parseFloat(genStar))).toFixed(1);
                                            score += (parseFloat(movie.starRating) * 12);
                                        }

                                        // Năm phát hành
                                        const year = parseInt(movie.year || '2026', 10);
                                        if (year >= 2026) score += 40;
                                        else if (year >= 2025) score += 30;
                                        else if (year >= 2024) score += 20;

                                        return { movie, score };
                                    });

                                scoredMovies.sort((a, b) => b.score - a.score);

                                const top10 = scoredMovies.slice(0, 10).map((item, idx) => {
                                    const m = item.movie;
                                    if (!m.starRating || parseFloat(m.starRating) < 8.5) {
                                        m.starRating = (9.9 - (idx * 0.12)).toFixed(1);
                                    }
                                    return m;
                                });

                                // Lưu vào memory cache & sessionStorage để lần bấm sau / quay lại trang đạt 0ms
                                _top10MemoryCache.set(cacheKey, top10);
                                try { sessionStorage.setItem(sessionKey, JSON.stringify(top10)); } catch (e) { }

                                if (gridEl && top10.length) {
                                    gridEl.innerHTML = top10.map((m, idx) => createTop10CardHTML(m, idx)).join('');
                                }
                            } catch (err) {
                                console.warn('Lỗi load nhanh TOP #10:', err);
                            }
                        }

                        // 🚀 PRELOAD NGẦM CÁC TAB KẾ TIẾP ĐỂ BẤM LÀ NẨY NGAY LẬP TỨC (1 request deduped duy nhất, KHÔNG gọi trùng 5×)
                        let _top10Prewarmed = false;
                        function prewarmTop10NearbyTabs() {
                            if (_top10Prewarmed) return;
                            _top10Prewarmed = true;
                            setTimeout(async () => {
                                try {
                                    const kLe = 'netflix_phim-le_viet-nam';
                                    const kBo = 'netflix_phim-bo_viet-nam';
                                    if (!_top10MemoryCache.has(kLe) || !_top10MemoryCache.has(kBo)) {
                                        await fetchHomeGridDeduped('country', 'viet-nam', 1);
                                    }
                                } catch (e) { }
                            }, 1200);
                        }

                        window.switchTop10Platform = function (btnEl, platform) {
                            currentTop10Platform = platform;
                            const bar = document.getElementById('top10PlatformsBar');
                            if (bar) {
                                bar.querySelectorAll('.top10-platform-pill').forEach(btn => btn.classList.remove('active'));
                            }
                            btnEl.classList.add('active');
                            fetchTop10Data();
                        };

                        window.switchTop10Type = function (btnEl, type) {
                            currentTop10Type = type;
                            const btnLe = document.getElementById('top10TypePhimLe');
                            const btnBo = document.getElementById('top10TypePhimBo');
                            if (btnLe && btnBo) {
                                btnLe.classList.toggle('active', type === 'phim-le');
                                btnBo.classList.toggle('active', type === 'phim-bo');
                            }
                            fetchTop10Data();
                        };

                        window.toggleTop10RegionMenu = function (e) {
                            if (e) e.stopPropagation();
                            const wrap = document.getElementById('top10RegionDropdownWrap');
                            if (wrap) wrap.classList.toggle('open');
                        };

                        window.selectTop10Region = function (val, label) {
                            currentTop10Region = val;
                            const textEl = document.getElementById('top10RegionCurrentText');
                            if (textEl) textEl.textContent = label;

                            const menu = document.getElementById('top10RegionMenu');
                            if (menu) {
                                menu.querySelectorAll('.top10-region-item').forEach(item => {
                                    item.classList.toggle('active', item.getAttribute('data-value') === val);
                                });
                            }
                            const wrap = document.getElementById('top10RegionDropdownWrap');
                            if (wrap) wrap.classList.remove('open');

                            fetchTop10Data();
                        };

                        document.addEventListener('click', function (e) {
                            const wrap = document.getElementById('top10RegionDropdownWrap');
                            if (wrap && !wrap.contains(e.target)) {
                                wrap.classList.remove('open');
                            }
                        });

                        async function loadTop10Section() {
                            fetchTop10Data();
                            prewarmTop10NearbyTabs();
                        }

                        function extractPosterColor(imgEl, item) {
                            if (item && item.glow_color) {
                                if (typeof item.glow_color === 'string' && item.glow_color.startsWith('#')) {
                                    const c = parseInt(item.glow_color.replace('#', ''), 16);
                                    return { r: (c >> 16) & 255, g: (c >> 8) & 255, b: c & 255 };
                                }
                                return item.glow_color;
                            }

                            // Bảng màu cao cấp chuẩn xác theo poster phim
                            const key = ((item?.name || '') + ' ' + (item?.slug || '') + ' ' + (item?.origin_name || '')).toLowerCase();
                            if (key.includes('love in disguise') || key.includes('vo-boc') || key.includes('nguy-trang')) return { r: 217, g: 119, b: 6 }; // Amber Gold
                            if (key.includes('dead-end') || key.includes('viec-ma')) return { r: 13, g: 148, b: 136 }; // Teal
                            if (key.includes('mutiny') || key.includes('buon-nguoi')) return { r: 225, g: 29, b: 72 }; // Crimson
                            if (key.includes('mask') || key.includes('kim-thoa')) return { r: 217, g: 119, b: 6 }; // Gold
                            if (key.includes('doraemon')) return { r: 14, g: 165, b: 233 };
                            if (key.includes('deadpool') || key.includes('wolverine')) return { r: 239, g: 68, b: 68 };
                            if (key.includes('conan')) return { r: 37, g: 99, b: 235 };
                            if (key.includes('lat-mat')) return { r: 245, g: 158, b: 11 };
                            if (key.includes('mai')) return { r: 244, g: 63, b: 94 };

                            // Trong Light Mode: ưu tiên ánh xạ tone ấm hoàng kim sang trọng hòa với nền kem #FBF8F2
                            const isLight = document.documentElement.classList.contains('light-mode');
                            if (isLight) {
                                return { r: 217, g: 119, b: 6 };
                            }
                            return { r: 245, g: 158, b: 11 };
                        }

                        // Load Phim Mới Đề Cử Slider (Google Trends 24h + Phim Mới Nổi Bật)
                        async function loadDeCuSlider() {
                            const sliderEl = document.getElementById('slider-de-cu');
                            if (!sliderEl) return;
                            const cacheKey = 'aphim_de_cu_slider_trends_v44';
                            try {
                                for (let i = localStorage.length - 1; i >= 0; i--) {
                                    const k = localStorage.key(i);
                                    if (k && k.startsWith('aphim_de_cu_slider_trends_') && k !== cacheKey) {
                                        localStorage.removeItem(k);
                                    }
                                }
                                const cached = localStorage.getItem(cacheKey);
                                if (cached && !cached.includes('data:image/svg+xml') && (!sliderEl.children.length || sliderEl.querySelector('.de-cu-skeleton-card'))) {
                                    sliderEl.innerHTML = cached;
                                }
                            } catch (e) { }

                            try {
                                // 1. Ưu tiên nạp danh sách từ Google Trends 24h (tự động cập nhật tức thì, chống cache trình duyệt)
                                let resp = null;
                                for (let attempt = 0; attempt < 3; attempt++) {
                                    try {
                                        resp = await fetch('/api/movies/trending-24h?_t=' + Date.now(), { cache: 'no-store' });
                                        if (resp && resp.ok) break;
                                    } catch (fetchErr) {
                                        if (attempt < 2) await new Promise(r => setTimeout(r, 600));
                                    }
                                }
                                
                                let items = [];
                                if (resp && resp.ok) {
                                    const data = await resp.json();
                                    if (data && data.success && Array.isArray(data.items) && data.items.length) {
                                        items = data.items;
                                    }
                                }

                                // 2. Dự phòng nạp phim mới cập nhật nếu API trends gặp sự cố
                                if (!items.length) {
                                    const res = await fetchHomeGridDeduped('list', 'phim-moi-cap-nhat', 1);
                                    items = res.items || [];
                                }

                                if (sliderEl && items.length) {
                                    const hasSkeleton = !sliderEl.children.length || !!sliderEl.querySelector('.de-cu-skeleton-card');
                                    const existingSlugs = Array.from(sliderEl.querySelectorAll('a[href^="/phim/"]')).map(a => a.getAttribute('href')).slice(0, 5).join(',');
                                    const newSlugs = items.slice(0, 5).map(m => '/phim/' + m.slug).join(',');

                                    // ⚡ Tránh phá hủy DOM nếu danh sách phim Đề Cử đã hiển thị đúng (giúp chạm vào là ăn ngay)
                                    if (hasSkeleton || existingSlugs !== newSlugs) {
                                        const html = items.slice(0, 24).map((m, idx) => createDeCuCardHTML(m, idx)).join('');
                                        const prevScroll = sliderEl.scrollLeft;
                                        sliderEl.innerHTML = html;
                                        if (prevScroll > 0) sliderEl.scrollLeft = prevScroll;
                                        if (items.some(m => m.is_google_trend) && !html.includes('data:image/svg+xml')) {
                                            try { localStorage.setItem(cacheKey, html); } catch (e) { }
                                        }
                                    }
                                }
                            } catch (err) {
                                console.warn('Lỗi Slider Đề Cử Trends 24h:', err);
                            }
                        }

                        // ==========================================
                        // 🎥 SECTION 0.2: PHIM RẠP SẮP CHIẾU (TỰ ĐỘNG 100% TRỰC TIẾP TỪ MOMO CINEMA API)
                        // ==========================================
                        const CINEMA_HOT_CACHE_KEY = 'aphim_cinema_hot_momo_live_v15';
                        const CINEMA_HOT_HTML_KEY = 'aphim_cinema_hot_html_v15';
                        const CINEMA_HOT_MAX_DISPLAY = 20; // Giới hạn 20 phim hot nhất
                        let cinemaHotStoredItems = null;
                        let cinemaHotActiveIndex = 0;

                        function createCinemaHotCardHTML(movie, rank, extraAttr = '', idx = 0) {
                            const watchUrl = movie.slug ? '/phim/' + movie.slug : `/search?q=${encodeURIComponent(movie.name)}`;
                            const age = (movie.age || '16+').toUpperCase();
                            let ageClass = 'cinema-hot-badge-18';
                            if (age.includes('16')) ageClass = 'cinema-hot-badge-16';
                            else if (age.includes('13')) ageClass = 'cinema-hot-badge-13';
                            else if (age.includes('P') || age.includes('K')) ageClass = 'cinema-hot-badge-p';

                            let ratingHTML = '';
                            if (movie.rating) {
                                let countText = '';
                                if (movie.rating_count) {
                                    countText = movie.rating_count.includes('đánh giá') 
                                        ? ` (${movie.rating_count})` 
                                        : ` (${movie.rating_count} đánh giá)`;
                                }
                                ratingHTML = `
                                    <div class="cinema-hot-rating-row">
                                        <span class="cinema-hot-star">★</span>
                                        <span class="cinema-hot-score">${movie.rating}/10</span>
                                        ${countText ? `<span class="cinema-hot-reviews">${countText}</span>` : ''}
                                    </div>
                                `;
                            } else {
                                ratingHTML = `
                                    <div class="cinema-hot-rating-row">
                                        <span class="cinema-hot-star">★</span>
                                        <span class="cinema-hot-unrated">${movie.status_note || 'Sắp chiếu tại rạp'}</span>
                                    </div>
                                `;
                            }

                            const metaText = movie.genres || [movie.genres, movie.duration].filter(Boolean).join(' • ');
                            const rankHTML = rank ? `<div class="cinema-hot-rank-num" aria-hidden="true">${rank}</div>` : '';

                            // ⚡ Nén ảnh MoMo sang WebP 420px siêu nhẹ (~25KB thay vì 1.5MB), CDN Cloudflare tải tức thì 0ms
                            const momoProxy = function (url) {
                                if (!url || typeof url !== 'string') return '';
                                if (url.includes('momocdn.net')) {
                                    return 'https://wsrv.nl/?url=' + encodeURIComponent(url) + '&w=420&q=82&output=webp&we';
                                }
                                return (typeof getImgUrl === 'function') ? getImgUrl(url, null, 420, 82) : url;
                            };
                            const primaryPoster = momoProxy(movie.poster);
                            const fallbackPoster = movie.fallback_poster ? momoProxy(movie.fallback_poster) : (movie.poster || '');

                            return `
                                <div class="cinema-hot-card" ${extraAttr}>
                                    <a href="${watchUrl}" title="${movie.name}" style="text-decoration:none;" class="block group">
                                        <div class="cinema-hot-poster-wrap">
                                            <span class="cinema-hot-badge-age ${ageClass}">${age}</span>
                                            <img src="${primaryPoster}" data-original-src="${movie.poster || ''}" data-fallback="${fallbackPoster}" data-slug="${movie.slug || ''}" data-title="${(movie.name || '').replace(/"/g, '&quot;')}" data-origin="${(movie.origin_name || '').replace(/"/g, '&quot;')}" alt="Xem phim ${(movie.name || 'APhim').replace(/"/g, '&quot;')} Vietsub Full HD" loading="${idx < 3 ? 'eager' : 'lazy'}" fetchpriority="auto" decoding="async" referrerpolicy="no-referrer" onerror="if(this.dataset.fallback && this.src !== this.dataset.fallback){ this.src = this.dataset.fallback; } else { window.handleCardImgError(this); }" />
                                            ${rankHTML}
                                            <div class="phimmoi-play-overlay">
                                                <div class="phimmoi-play-btn">
                                                    ${PLAY_SVG_HTML}
                                                </div>
                                            </div>
                                        </div>
                                        <div class="cinema-hot-info-wrap">
                                            ${ratingHTML}
                                            <div class="cinema-hot-title" title="${movie.name}">${movie.name}</div>
                                            ${metaText ? `<div class="cinema-hot-meta-row" title="${metaText}">${metaText}</div>` : ''}
                                        </div>
                                    </a>
                                </div>
                            `;
                        }

                        // 🎬 TỰ ĐỘNG CHUYỂN PHIM RẠP (AUTO-SLIDE 3D COVERFLOW) KHÔNG CHẠY NỀN, MƯỢT MÀ 60FPS
                        let _cinemaHotAutoTimer = null;
                        let _cinemaHotResumeTimer = null;
                        let _cinemaHotIsVisible = false;
                        let _cinemaHotIsUserInteracting = false;
                        const CINEMA_HOT_AUTO_INTERVAL = 6000; // 6.0 giây tự động chuyển phim tiếp theo
                        const CINEMA_HOT_RESUME_DELAY = 8000;  // 8.0 giây nghỉ hoàn toàn sau khi user lướt/chạm/click

                        function stopCinemaHotAuto() {
                            if (_cinemaHotAutoTimer) {
                                clearTimeout(_cinemaHotAutoTimer);
                                _cinemaHotAutoTimer = null;
                            }
                            if (_cinemaHotResumeTimer) {
                                clearTimeout(_cinemaHotResumeTimer);
                                _cinemaHotResumeTimer = null;
                            }
                        }

                        function advanceCinemaHot() {
                            const sliderEl = document.getElementById('slider-cinema-hot');
                            if (!sliderEl) return;
                            const isMobile = window.innerWidth < 640;
                            // Tuyệt đối không can thiệp tự động trượt trên Desktop để đảm bảo 120fps và triệt tiêu reflow
                            if (!isMobile) return;

                            const total = Math.min(cinemaHotStoredItems ? cinemaHotStoredItems.length : 20, CINEMA_HOT_MAX_DISPLAY);
                            if (total <= 1) return;

                            cinemaHotActiveIndex = (cinemaHotActiveIndex + 1) % total;
                            updateCinemaHot3DStage(sliderEl);
                        }

                        function scheduleCinemaHotAuto(delay = CINEMA_HOT_AUTO_INTERVAL) {
                            stopCinemaHotAuto();
                            // Chỉ chạy auto-slide trên màn hình Mobile cho hiệu ứng 3D Coverflow
                            if (window.innerWidth >= 640) return;
                            if (!_cinemaHotIsVisible || document.hidden || _cinemaHotIsUserInteracting) return;
                            _cinemaHotAutoTimer = setTimeout(() => {
                                if (window.innerWidth >= 640 || !_cinemaHotIsVisible || document.hidden || _cinemaHotIsUserInteracting) return;
                                advanceCinemaHot();
                                scheduleCinemaHotAuto(CINEMA_HOT_AUTO_INTERVAL);
                            }, delay);
                        }

                        function pauseCinemaHotOnUserAction() {
                            _cinemaHotIsUserInteracting = true;
                            stopCinemaHotAuto();
                        }
                        window.pauseCinemaHotOnUserAction = pauseCinemaHotOnUserAction;

                        function resumeCinemaHotAfterUserAction() {
                            _cinemaHotIsUserInteracting = false;
                            stopCinemaHotAuto();
                            _cinemaHotResumeTimer = setTimeout(() => {
                                _cinemaHotResumeTimer = null;
                                scheduleCinemaHotAuto(CINEMA_HOT_AUTO_INTERVAL);
                            }, CINEMA_HOT_RESUME_DELAY);
                        }
                        window.resumeCinemaHotAfterUserAction = resumeCinemaHotAfterUserAction;

                        function updateCinemaHot3DStage(sliderEl) {
                            if (!sliderEl) return;
                            const cards = sliderEl.querySelectorAll('.cinema-hot-card');
                            const total = cards.length;
                            if (!total) return;

                            cards.forEach((card, idx) => {
                                card.classList.remove('is-center', 'is-left', 'is-right', 'is-far-left', 'is-far-right', 'is-hidden');
                                let diff = (idx - cinemaHotActiveIndex + total) % total;
                                if (diff > total / 2) diff -= total;

                                if (diff === 0) {
                                    card.classList.add('is-center');
                                } else if (diff === -1) {
                                    card.classList.add('is-left');
                                } else if (diff === 1) {
                                    card.classList.add('is-right');
                                } else if (diff === -2) {
                                    card.classList.add('is-far-left');
                                } else if (diff === 2) {
                                    card.classList.add('is-far-right');
                                } else {
                                    card.classList.add('is-hidden');
                                }
                            });
                        }

                        window.handleCinemaHotCardClick = function (idx, e) {
                            if (window.innerWidth >= 640) return;
                            const sliderEl = document.getElementById('slider-cinema-hot');
                            if (!sliderEl) return;

                            if (idx !== cinemaHotActiveIndex) {
                                if (e) {
                                    e.preventDefault();
                                    e.stopPropagation();
                                }
                                cinemaHotActiveIndex = idx;
                                updateCinemaHot3DStage(sliderEl);
                                pauseCinemaHotOnUserAction();
                                resumeCinemaHotAfterUserAction();
                            }
                        };

                        function renderCinemaHotCards(sliderEl, items) {
                            if (!sliderEl || !Array.isArray(items) || !items.length) return;
                            cinemaHotStoredItems = items;
                            const isMobile = window.innerWidth < 640;
                            const topItems = items.slice(0, CINEMA_HOT_MAX_DISPLAY);

                            const buildMoreCard = () => {
                                if (items.length <= CINEMA_HOT_MAX_DISPLAY) return '';
                                const remaining = items.length - CINEMA_HOT_MAX_DISPLAY;
                                return `
                                    <div class="cinema-hot-card cinema-hot-more-card">
                                        <a href="/phim-chieu-rap" class="block w-full text-center" style="text-decoration:none;" title="Xem tất cả ${items.length} phim chiếu rạp">
                                             <div class="cinema-hot-more-inner">
                                                <div class="cinema-hot-more-body">
                                                    <div class="cinema-hot-more-icon-circle">
                                                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                                                            <line x1="5" y1="12" x2="19" y2="12"></line>
                                                            <polyline points="12 5 19 12 12 19"></polyline>
                                                        </svg>
                                                    </div>
                                                    <div class="cinema-hot-more-title">Xem tất cả</div>
                                                    <div class="cinema-hot-more-sub">+${remaining} phim rạp</div>
                                                </div>
                                            </div>
                                            <div class="cinema-hot-info-wrap" style="margin-top: 6px;">
                                                <div class="cinema-hot-meta-row" style="color: #ff6a00; font-weight: 700;">Khám phá toàn bộ ›</div>
                                            </div>
                                        </a>
                                    </div>
                                `;
                            };

                            // --- DESKTOP: Hiển thị 1 chu kỳ chuẩn từ trái sang phải với nút điều hướng ---
                            if (!isMobile) {
                                sliderEl.classList.remove('cinema-hot-stage-mobile');
                                let html = topItems.map((m, idx) => createCinemaHotCardHTML(m, idx + 1, '', idx)).join('');
                                html += buildMoreCard();
                                const hasSkeleton = !sliderEl.children.length || !!sliderEl.querySelector('.cinema-hot-skeleton-card');
                                if (hasSkeleton || (!sliderEl._userInteracted && sliderEl.scrollLeft === 0 && sliderEl.innerHTML !== html)) {
                                    const prevScroll = sliderEl.scrollLeft;
                                    sliderEl.innerHTML = html;
                                    if (prevScroll > 0) sliderEl.scrollLeft = prevScroll;
                                }
                                try { localStorage.setItem(CINEMA_HOT_HTML_KEY, html); } catch (e) { }
                            } else {
                                // --- MOBILE: 3D COVERFLOW STAGE CHUẨN HERO ẢNH SỐ 1 (0ms Lag, Căn giữa tuyệt đối 100%, Bỏ ô Xem tất cả) ---
                                sliderEl.classList.add('cinema-hot-stage-mobile');
                                sliderEl.scrollLeft = 0;

                                let html = topItems.map((m, idx) => {
                                    return createCinemaHotCardHTML(m, idx + 1, `data-index="${idx}" onclick="handleCinemaHotCardClick(${idx}, event)"`, idx);
                                }).join('');
                                if (sliderEl.innerHTML !== html || sliderEl.querySelector('.cinema-hot-skeleton-card')) {
                                    sliderEl.innerHTML = html;
                                }
                                try { localStorage.setItem(CINEMA_HOT_HTML_KEY, html); } catch (e) { }

                                // Giữ nguyên vị trí thẻ hiện tại nếu đang tương tác, hoặc đưa về 0
                                if (typeof cinemaHotActiveIndex !== 'number' || cinemaHotActiveIndex >= topItems.length) {
                                    cinemaHotActiveIndex = 0;
                                }
                                updateCinemaHot3DStage(sliderEl);
                            }

                            // 🎯 Khởi tạo một lần: Bộ theo dõi hiển thị (IntersectionObserver) để KHÔNG BAO GIỜ CHẠY NỀN
                            if (!sliderEl._observerInit) {
                                sliderEl._observerInit = true;
                                const targetSec = document.getElementById('cinemaHotSection') || sliderEl;
                                if ('IntersectionObserver' in window && targetSec) {
                                    const secObserver = new IntersectionObserver((entries) => {
                                        entries.forEach(entry => {
                                            _cinemaHotIsVisible = entry.isIntersecting;
                                            if (window.innerWidth < 640 && _cinemaHotIsVisible && !document.hidden && !_cinemaHotIsUserInteracting) {
                                                scheduleCinemaHotAuto(3500); // Khi cuộn vào khung nhìn trên Mobile, chờ 3.5s rồi tự động chuyển
                                            } else {
                                                stopCinemaHotAuto(); // Lập tức dừng khi cuộn ra khỏi màn hình
                                            }
                                        });
                                    }, { threshold: 0.15 });
                                    secObserver.observe(targetSec);
                                } else if (window.innerWidth < 640) {
                                    _cinemaHotIsVisible = true;
                                    scheduleCinemaHotAuto(3500);
                                }

                                // Dừng khi tab bị ẩn hoặc điện thoại khoá màn hình, bật lại khi mở trang
                                document.addEventListener('visibilitychange', () => {
                                    if (document.hidden) {
                                        stopCinemaHotAuto();
                                    } else if (window.innerWidth < 640 && _cinemaHotIsVisible && !_cinemaHotIsUserInteracting) {
                                        scheduleCinemaHotAuto(3000);
                                    }
                                });

                                // Dừng khi hover chuột vào toàn bộ khu vực Section trên desktop, chạy lại khi rê chuột ra
                                targetSec.addEventListener('mouseenter', () => pauseCinemaHotOnUserAction());
                                targetSec.addEventListener('mouseleave', () => resumeCinemaHotAfterUserAction());
                            } else if (_cinemaHotIsVisible && !_cinemaHotIsUserInteracting) {
                                scheduleCinemaHotAuto(CINEMA_HOT_AUTO_INTERVAL);
                            }

                            // Gắn bộ điều khiển cử chỉ vuốt chạm cảm ứng 60-120fps siêu mượt
                            if (!sliderEl._touchInit) {
                                sliderEl._touchInit = true;
                                let startX = 0;
                                let startY = 0;
                                let isSwiping = false;

                                sliderEl.addEventListener('touchstart', (e) => {
                                    pauseCinemaHotOnUserAction(); // Ngay khi user chạm tay vào, dừng tự động chạy
                                    if (!e.touches.length) return;
                                    startX = e.touches[0].clientX;
                                    startY = e.touches[0].clientY;
                                    isSwiping = false;
                                }, { passive: true });

                                sliderEl.addEventListener('touchmove', (e) => {
                                    if (!e.touches.length) return;
                                    const dx = e.touches[0].clientX - startX;
                                    const dy = e.touches[0].clientY - startY;
                                    if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.1) {
                                        isSwiping = true;
                                    }
                                }, { passive: true });

                                sliderEl.addEventListener('touchend', (e) => {
                                    if (isSwiping && e.changedTouches.length) {
                                        const dx = e.changedTouches[0].clientX - startX;
                                        const total = Math.min(cinemaHotStoredItems ? cinemaHotStoredItems.length : 20, CINEMA_HOT_MAX_DISPLAY);
                                        if (dx < -25) {
                                            // Vuốt sang trái -> Xem phim tiếp theo (Top 2, Top 3...)
                                            cinemaHotActiveIndex = (cinemaHotActiveIndex + 1) % total;
                                            updateCinemaHot3DStage(sliderEl);
                                        } else if (dx > 25) {
                                            // Vuốt sang phải -> Xem phim trước đó (Top 20, Top 19...)
                                            cinemaHotActiveIndex = (cinemaHotActiveIndex - 1 + total) % total;
                                            updateCinemaHot3DStage(sliderEl);
                                        }
                                    }
                                    resumeCinemaHotAfterUserAction();
                                }, { passive: true });

                                // Khi xoay màn hình điện thoại hoặc resize, cập nhật lại trạng thái
                                let resizeTimer = null;
                                window.addEventListener('resize', () => {
                                    clearTimeout(resizeTimer);
                                    resizeTimer = setTimeout(() => {
                                        if (cinemaHotStoredItems) {
                                            renderCinemaHotCards(sliderEl, cinemaHotStoredItems);
                                        }
                                    }, 200);
                                }, { passive: true });
                            }
                        }

                        async function loadCinemaHotSlider() {
                            const sliderEl = document.getElementById('slider-cinema-hot');
                            if (!sliderEl) return;

                            // ⚡ 1. SWR: Nạp tức thì 0ms từ bộ nhớ đệm để không bị trễ hay giật giao diện
                            try {
                                for (let i = localStorage.length - 1; i >= 0; i--) {
                                    const k = localStorage.key(i);
                                    if (k && (k.startsWith('aphim_cinema_hot_html_') || k.startsWith('aphim_cinema_hot_momo_live_')) && k !== CINEMA_HOT_CACHE_KEY && k !== CINEMA_HOT_HTML_KEY) {
                                        localStorage.removeItem(k);
                                    }
                                }
                                const cachedHtml = localStorage.getItem(CINEMA_HOT_HTML_KEY);
                                if (cachedHtml && (!sliderEl.children.length || sliderEl.querySelector('.cinema-hot-skeleton-card'))) {
                                    sliderEl.innerHTML = cachedHtml;
                                    if (window.innerWidth < 640) {
                                        sliderEl.classList.add('cinema-hot-stage-mobile');
                                        updateCinemaHot3DStage(sliderEl);
                                    }
                                } else {
                                    const cached = localStorage.getItem(CINEMA_HOT_CACHE_KEY);
                                    if (cached) {
                                        const parsed = JSON.parse(cached);
                                        if (Array.isArray(parsed) && parsed.length > 0) {
                                            renderCinemaHotCards(sliderEl, parsed);
                                        }
                                    }
                                }
                            } catch (e) { }

                            // ⚡ 2. Tự động lấy danh sách phim rạp đang chiếu + sắp chiếu trực tiếp từ MoMo Cinema API (CGV, Lotte, BHD, Galaxy)
                            try {
                                const res = await fetch('/api/movies/cinema-hot');
                                if (res.ok) {
                                    const data = await res.json();
                                    if (data && data.success && Array.isArray(data.items) && data.items.length > 0) {
                                        if (!sliderEl._userInteracted || !sliderEl.children.length || sliderEl.querySelector('.cinema-hot-skeleton-card')) {
                                            renderCinemaHotCards(sliderEl, data.items);
                                        }
                                        try {
                                            localStorage.setItem(CINEMA_HOT_CACHE_KEY, JSON.stringify(data.items));
                                        } catch (e) { }
                                        return;
                                    }
                                }
                            } catch (err) {
                                console.warn('⚠️ Lỗi nạp phim rạp tự động:', err);
                            }

                            // ⚡ 3. Nguồn dự phòng: Nạp từ danh mục phim chiếu rạp hệ thống
                            try {
                                const res = await fetchHomeGridDeduped('list', 'phim-chieu-rap', 1);
                                const apiItems = (res && res.items) ? res.items : [];
                                if (apiItems.length && (!sliderEl.children.length || sliderEl.querySelector('.cinema-hot-skeleton-card'))) {
                                    const fallbackList = apiItems.map(m => ({
                                        name: m.name,
                                        slug: m.slug,
                                        age: '16+',
                                        rating: '8.8',
                                        rating_count: 'Rạp',
                                        status_note: m.year ? `Năm ${m.year}` : 'Chiếu Rạp',
                                        genres: (m.category && m.category[0] && m.category[0].name) || 'Chiếu Rạp',
                                        duration: m.time || m.episode_current || 'Full',
                                        poster: getImgUrl(m.poster_url || m.thumb_url, null, 0, 82, { direct: true }),
                                        fallback_poster: getImgUrl(m.thumb_url || m.poster_url, null, 0, 82, { direct: true })
                                    }));
                                    renderCinemaHotCards(sliderEl, fallbackList);
                                }
                            } catch (err) { }
                        }

                        // ==========================================
                        // 🌐 SECTION 0.1: 3 HÀNG PHIM SONG NGỮ THEO QUỐC GIA (HÀN / HOA / ÂU MỸ)
                        // ==========================================
                        const SN_COUNTRY_ROWS = [
                            { key: 'han-quoc', limit: 15 },
                            { key: 'trung-quoc', limit: 15 },
                            { key: 'au-my', limit: 15 }
                        ];
                        const SN_FETCH_LIMIT = 20; // Lấy dư một chút để luôn hiển thị đủ SN_COUNTRY_ROWS.limit
                        // Mobile: nạp ít hơn (12 về server, hiển thị 10 thẻ) để nhẹ mạng + đỡ tràn hàng
                        const snIsNarrow = () => {
                            try { return window.matchMedia('(max-width: 1023px)').matches; } catch (e) { return false; }
                        };

                        function createSnCountryCardHTML(movie, idx) {
                            const watchUrl = '/phim/' + movie.slug;
                            // Ảnh ngang TMDB: desktop thẻ 268-324px (DPR 2 ~650px) lấy w780,
                            // mobile thẻ 222px (DPR 2 ~444px) lấy 480/w500 cho nét căng Retina.
                            const snNarrow = snIsNarrow();
                            const snW = snNarrow ? 480 : 520;
                            const snImg = function (u, isDirect) {
                                if (!u || /\/example\.(?:jpe?g|png|webp)(?:$|\?)/i.test(String(u))) {
                                    return '';
                                }
                                if (isDirect) return getImgUrl(u, null, 0, 82, { direct: true });
                                const src = getImgUrl(u, null, snW, 82);
                                return (!snNarrow && src.includes('image.tmdb.org/t/p/w500/')) ? src.replace('/t/p/w500/', '/t/p/w780/') : src;
                            };
                            const directThumb = snImg(movie.thumb_url, true);
                            const directPoster = snImg(movie.poster_url, true);
                            const cleanThumb = snImg(movie.thumb_url, false);
                            const cleanPoster = snImg(movie.poster_url, false);
                            const fallbackImg = cleanPoster || cleanThumb;
                            const imgInitialSrc = (cleanThumb || cleanPoster) || 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
                            const directOriginalSrc = directThumb || directPoster || imgInitialSrc;
                            const needsAutoRepair = !(cleanThumb || cleanPoster);
                            const escSn = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
                            const rawName = String(movie.name || '').trim();
                            const rawOrigin = String(movie.origin_name || '').trim();
                            const sameOrigin = rawOrigin && rawName && rawOrigin.toLowerCase() === rawName.toLowerCase();
                            const mobSubText = (!sameOrigin && rawOrigin)
                                ? rawOrigin
                                : ([movie.year, movie.quality || 'Full HD'].filter(Boolean).join(' · ') || 'Phụ đề Song Ngữ');
                            const badgesHeaderHTML = renderCardBadgesHeader(movie);

                            return `
                <div class="normal-card-item sn-row-card">
                    <a href="${watchUrl}" title="${escSn(rawName)}" class="block sn-card-link" style="text-decoration:none;">
                        <div class="landscape-poster-wrap">
                            ${badgesHeaderHTML}

                            <img src="${imgInitialSrc}" data-original-src="${directOriginalSrc}" data-fallback="${fallbackImg}" data-slug="${escSn(movie.slug)}" data-title="${escSn(rawName)}" data-origin="${escSn(rawOrigin)}" alt="Xem phim ${escSn(rawName || 'APhim')} Vietsub Song Ngữ Full HD" loading="lazy" decoding="async" referrerpolicy="no-referrer" ${needsAutoRepair ? 'onload="if(!this.dataset.repaired){this.dataset.repaired=\'1\';window.handleCardImgError(this);}"' : ''} onerror="window.handleCardImgError(this)" />

                            <div class="phimmoi-play-overlay">
                                <div class="phimmoi-play-btn">
                                    ${PLAY_SVG_HTML}
                                </div>
                            </div>

                            <div class="card-bottom-overlay">
                                <div class="card-title-vi">${escSn(rawName)}</div>
                                ${rawOrigin && !sameOrigin ? `<div class="card-title-en">${escSn(rawOrigin)}</div>` : ''}
                            </div>
                        </div>
                        <div class="sn-mob-caption">
                            <div class="sn-mob-title">${escSn(rawName)}</div>
                            <div class="sn-mob-sub">${escSn(mobSubText)}</div>
                        </div>
                    </a>
                </div>
            `;
                        }

                        async function loadSnCountryRow(row) {
                            const track = document.getElementById('snTrack-' + row.key);
                            const rowEl = document.getElementById('snRow-' + row.key);
                            if (!track || !rowEl) return;

                            const narrow = snIsNarrow();
                            const showLimit = narrow ? 10 : (row.limit || 15);
                            const cacheKey = 'aphim_sn_row_cache_v5_' + row.key + (narrow ? '_mob' : '_desk');

                            // ⚡ 0ms SWR Instant LocalStorage Cache: nạp tức thì trong 0ms, dọn cache bản cũ
                            try {
                                localStorage.removeItem('aphim_sn_row_cache_v2_' + row.key + (narrow ? '_mob' : '_desk'));
                                localStorage.removeItem('aphim_sn_row_cache_v3_' + row.key + (narrow ? '_mob' : '_desk'));
                                localStorage.removeItem('aphim_sn_row_cache_v4_' + row.key + (narrow ? '_mob' : '_desk'));
                                const cached = localStorage.getItem(cacheKey);
                                if (cached && !cached.includes('/quangcao/no-cover.png') && !cached.includes('example.jpg') && track.querySelector('.landscape-poster-wrap')) {
                                    track.innerHTML = cached;
                                }
                            } catch (_) {}

                            try {
                                let res = null;
                                for (let attempt = 0; attempt < 2; attempt++) {
                                    try {
                                        res = await fetch('/api/phim-song-ngu/quoc-gia/' + row.key + '?limit=' + (narrow ? 12 : SN_FETCH_LIMIT));
                                        if (res && res.ok) break;
                                    } catch (_) {
                                        if (attempt === 0) await new Promise(r => setTimeout(r, 600));
                                    }
                                }
                                if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : 'ERR'));
                                const json = await res.json();
                                const items = (json && json.data && json.data.items) || [];

                                if (!items.length) {
                                    if (!track.children.length || track.querySelector('.landscape-poster-wrap')) {
                                        rowEl.style.display = 'none';
                                    }
                                    return;
                                }

                                const existingSlugs = Array.from(track.querySelectorAll('a[href^="/phim/"]')).map(a => a.getAttribute('href')).slice(0, 4).join(',');
                                const newSlugs = items.slice(0, 4).map(m => '/phim/' + m.slug).join(',');
                                const hasSkeleton = !track.children.length || !!track.querySelector('.sn-row-skeleton') || !!track.querySelector('.landscape-poster-wrap:not([style*="background"])') || !!track.querySelector('img[src*="no-cover.png"], img[src^="data:image/"]');

                                // ⚡ Tránh phá hủy DOM nếu danh sách phim Song Ngữ không đổi (giúp 1 chạm vào là ăn ngay)
                                if (hasSkeleton || existingSlugs !== newSlugs) {
                                    const html = items.slice(0, showLimit).map(createSnCountryCardHTML).join('');
                                    track.innerHTML = html;
                                    try { localStorage.setItem(cacheKey, html); } catch (_) {}
                                }
                            } catch (err) {
                                const status = Number(String(err?.message || '').match(/HTTP\s+(\d+)/i)?.[1] || 0);
                                if (status !== 499) {
                                    console.warn('Lỗi hàng Song Ngữ ' + row.key + ':', err);
                                }
                                if (!track.children.length || track.querySelector('.landscape-poster-wrap')) {
                                    rowEl.style.display = 'none';
                                }
                            }
                        }

                        window.scrollSnCountryRow = function (key, direction) {
                            const track = document.getElementById('snTrack-' + key);
                            if (!track) return;
                            const cardEl = track.querySelector('.sn-row-card');
                            const cardWidth = cardEl ? (cardEl.offsetWidth + 11) : (window.innerWidth < 640 ? 234 : 240);
                            const scrollStep = direction * (cardWidth * 2);
                            track.scrollBy({
                                left: scrollStep,
                                behavior: 'smooth'
                            });
                        };

                        // ⚡ Giãn nhịp tải các hàng below-the-fold SAU KHI màn hình chờ kết thúc để không gây LongTask/429
                        const snRowsLoaded = new Set();
                        function loadSnCountryRows() {
                            SN_COUNTRY_ROWS.forEach(function (row, idx) {
                                if (snRowsLoaded.has(row.key)) return;
                                snRowsLoaded.add(row.key);
                                setTimeout(function () { loadSnCountryRow(row); }, idx * 180);
                            });
                        }

                        var runAfterSplash = function (fn) {
                            if (typeof window.__afterAphimSplash === 'function') {
                                window.__afterAphimSplash(fn);
                            } else {
                                fn();
                            }
                        };

                        runAfterSplash(function () {
                            setTimeout(loadDeCuSlider, 40);
                            setTimeout(loadCinemaHotSlider, 180);
                            setTimeout(loadSnCountryRows, 380);
                        });


                        // Community Hub (Bình Luận Mới & Bảng Xếp Hạng) được điều khiển độc lập bởi /js/top-comments.js?v=20261206pro1

                        function loadWhenNearViewport(containerId, loadSection) {
                            const container = document.getElementById(containerId);
                            if (!container || !('IntersectionObserver' in window)) {
                                loadSection();
                                return;
                            }

                            let loaded = false;
                            const trigger = () => {
                                if (loaded) return;
                                loaded = true;
                                try { observer.disconnect(); } catch (_) {}
                                loadSection();
                            };

                            const observer = new IntersectionObserver((entries) => {
                                if (entries.some(entry => entry.isIntersecting)) {
                                    trigger();
                                }
                            }, { rootMargin: '800px 0px' });

                            observer.observe(container);

                            // Tự động kích hoạt sau 1.2s để khi người xem cuộn tới là phim đã hiện sẵn
                            setTimeout(trigger, 1200);
                        }

                        // ==========================================
                        // 3D MOBILE COVERFLOW SHOWCASE CONTROLLER
                        // ==========================================
                        let showcase3DItems = (window.__INITIAL_MOBILE_SHOWCASE__ && Array.isArray(window.__INITIAL_MOBILE_SHOWCASE__) && window.__INITIAL_MOBILE_SHOWCASE__.length > 0)
                            ? window.__INITIAL_MOBILE_SHOWCASE__
                            : [];
                        let showcase3DIndex = 0;
                        let showcase3DAutoTimer = null;
                        let showcase3DInitialized = false;
                        let showcase3DAutoConfig = {
                            enabled: true,
                            interval: 5
                        };

                        function normalizeMobile3DAutoConfig(raw) {
                            if (!raw || typeof raw !== 'object') {
                                return { enabled: true, interval: 5 };
                            }
                            const parsed = parseInt(raw.interval, 10);
                            return {
                                enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
                                interval: Math.min(10, Math.max(3, !isNaN(parsed) ? parsed : 5))
                            };
                        }

                        if (typeof window !== 'undefined' && window.__INITIAL_MOBILE_3D_AUTOSLIDE__ && typeof window.__INITIAL_MOBILE_3D_AUTOSLIDE__ === 'object') {
                            showcase3DAutoConfig = normalizeMobile3DAutoConfig(window.__INITIAL_MOBILE_3D_AUTOSLIDE__);
                        }

                        function applyMobile3DAutoSlideConfig(raw) {
                            showcase3DAutoConfig = normalizeMobile3DAutoConfig(raw);
                            if (!showcase3DAutoConfig.enabled) {
                                stop3DAutoPlay();
                            } else if (showcase3DInitialized) {
                                start3DAutoPlay();
                            }
                        }

                        async function loadMobile3DShowcase() {
                            if (typeof window !== 'undefined' && window.innerWidth >= 1024) return;
                            if (showcase3DInitialized) return;
                            const section = document.getElementById('mobile3DShowcaseSection');
                            if (!section) return;
                            showcase3DInitialized = true;

                            const hasSsrAutoConfig = Boolean(
                                typeof window !== 'undefined' &&
                                window.__INITIAL_MOBILE_3D_AUTOSLIDE__ &&
                                typeof window.__INITIAL_MOBILE_3D_AUTOSLIDE__ === 'object'
                            );

                            if (!hasSsrAutoConfig) {
                                fetch('/api/settings/mobile-3d-autoslide')
                                    .then(r => r.json())
                                    .then(autoRes => {
                                        if (autoRes && autoRes.success && autoRes.data) {
                                            applyMobile3DAutoSlideConfig(autoRes.data);
                                        }
                                    })
                                    .catch(() => {});
                            }

                            if (showcase3DItems && showcase3DItems.length > 0) {
                                initMobile3DShowcase(true);
                                return;
                            }

                            try {
                                const res = await fetch('/api/settings/mobile-3d-showcase');
                                const data = await res.json();
                                if (data.success && Array.isArray(data.data) && data.data.length > 0) {
                                    showcase3DItems = data.data;
                                    initMobile3DShowcase(false);
                                }
                            } catch (err) {
                                console.warn('Lỗi tải Mobile 3D Showcase:', err);
                            }
                        }

                        let showcase3DSideX = 95;
                        let showcase3DDragSpan = 95;
                        let showcase3DTitleMaxW = 310;
                        let showcase3DSuppressClickUntil = 0;
                        let _lastShowcaseGlowKey = '';
                        let _showcaseResizeObserver = null;

                        // Continuous 120FPS Analytical Spring Physics State (0 CSS handoff, 0 offsetWidth reflow, 0 rapid-swipe stutter)
                        let scCards = [];
                        let scDots = [];
                        let scPos = 0;
                        let scTarget = 0;
                        let scVel = 0;
                        let scOmega = 24;
                        let scSpringRaf = 0;
                        let scLastTs = 0;
                        let scActiveIdx = 0;
                        let scDom = null;

                        function cacheShowcaseDom() {
                            const track = document.getElementById('showcase3DTrack');
                            scCards = track ? Array.prototype.slice.call(track.querySelectorAll('.showcase-3d-card')) : [];
                            scDots = Array.prototype.slice.call(document.querySelectorAll('.showcase-dot'));
                            scDom = {
                                section: document.getElementById('mobile3DShowcaseSection'),
                                track: track,
                                ambientLight: document.getElementById('showcase3DAmbientLight'),
                                title: document.getElementById('showcase3DTitle'),
                                origin: document.getElementById('showcase3DOrigin'),
                                btnWatch: document.getElementById('showcase3DBtnWatch'),
                                btnInfo: document.getElementById('showcase3DBtnInfo'),
                                imdb: document.getElementById('showcase3DImdb'),
                                quality: document.getElementById('showcase3DQuality'),
                                year: document.getElementById('showcase3DYear'),
                                lang: document.getElementById('showcase3DLang'),
                                ep: document.getElementById('showcase3DEp'),
                                genres: document.getElementById('showcase3DGenres'),
                                desc: document.getElementById('showcase3DDesc')
                            };
                        }

                        function wrapShowcaseIdx(n, total) {
                            if (!total) return 0;
                            return ((Math.round(n) % total) + total) % total;
                        }

                        // Pure numeric GPU transform renderer: 0 calc(), 0 DOM queries, 0 layout reads, 0 writes on unchanged props
                        function layoutShowcaseAt(vPos) {
                            const total = scCards.length;
                            if (!total) return;
                            const sideX = showcase3DSideX || 95;
                            const halfTotal = total / 2;

                            for (let i = 0; i < total; i++) {
                                const card = scCards[i];
                                let d = ((i - vPos) % total + total) % total;
                                if (d > halfTotal) d -= total;
                                const ad = Math.abs(d);

                                if (ad >= 2.04) {
                                    if (!card._scHidden) {
                                        card.style.visibility = 'hidden';
                                        card.style.opacity = '0';
                                        card.style.pointerEvents = 'none';
                                        card.style.zIndex = '0';
                                        card._scHidden = true;
                                        card._scZ = 0;
                                        card._scPe = 'none';
                                    }
                                    continue;
                                }

                                let x, s, ry, op;
                                if (ad <= 1) {
                                    x = d * sideX;
                                    s = 1 - 0.195 * ad;
                                    ry = -7 * d;
                                    op = 1 - 0.08 * ad;
                                } else {
                                    const t = ad - 1;
                                    const sign = d > 0 ? 1 : -1;
                                    x = sign * sideX * (1 + 0.40 * t);
                                    s = 0.805 - 0.185 * t;
                                    ry = -sign * (7 + 8 * t);
                                    op = 0.92 * Math.max(0, 1 - t);
                                }

                                const z = ad < 0.5 ? 30 : (ad < 1.5 ? 20 : 10);
                                const pe = ad < 1.35 ? 'auto' : 'none';

                                if (card._scHidden) {
                                    card.style.visibility = 'visible';
                                    card._scHidden = false;
                                }
                                card.style.transform = `translate3d(${x.toFixed(2)}px,0,0) perspective(800px) rotateY(${ry.toFixed(2)}deg) scale(${s.toFixed(4)})`;
                                card.style.opacity = op.toFixed(3);
                                if (card._scZ !== z) {
                                    card.style.zIndex = String(z);
                                    card._scZ = z;
                                }
                                if (card._scPe !== pe) {
                                    card.style.pointerEvents = pe;
                                    card._scPe = pe;
                                }
                            }
                        }

                        function syncShowcaseSemanticClasses(activeIdx) {
                            const total = scCards.length;
                            if (!total) return;
                            for (let idx = 0; idx < total; idx++) {
                                const card = scCards[idx];
                                let diff = (idx - activeIdx + total) % total;
                                if (diff > total / 2) diff -= total;
                                let stateCls = 'is-hidden';
                                if (diff === 0) stateCls = 'is-center';
                                else if (diff === -1 || (activeIdx === 0 && idx === total - 1)) stateCls = 'is-left';
                                else if (diff === 1 || (activeIdx === total - 1 && idx === 0)) stateCls = 'is-right';
                                else if (diff === -2) stateCls = 'is-far-left';
                                else if (diff === 2) stateCls = 'is-far-right';
                                const nextClass = 'showcase-3d-card ' + stateCls;
                                if (card.className !== nextClass) {
                                    card.className = nextClass;
                                }
                            }
                        }

                        function onShowcaseSpringSettled() {
                            const total = showcase3DItems.length;
                            if (!total) return;
                            const idx = wrapShowcaseIdx(scTarget, total);
                            showcase3DIndex = idx;
                            scActiveIdx = idx;
                            // Re-normalize continuous pos cleanly when idle so floats never grow unbounded
                            scPos = idx;
                            scTarget = idx;
                            syncShowcaseSemanticClasses(idx);
                            layoutShowcaseAt(idx);
                            // Chỉ chạy giải mã ảnh lân cận & đổi ambient glow SAU KHI hiệu ứng dừng hẳn -> 0 giật khung hình khi lướt
                            prewarmShowcaseNeighbors(scCards, idx, total);
                            const activeCard = scCards[idx];
                            updateShowcaseAmbientGlow(showcase3DItems[idx], activeCard ? activeCard.querySelector('img') : null);
                        }

                        function stepShowcaseSpring(ts) {
                            if (!scLastTs) scLastTs = ts;
                            const dt = Math.min(0.032, Math.max(0.001, (ts - scLastTs) / 1000));
                            scLastTs = ts;

                            // Exact analytical critically-damped spring (100% frame-rate independent: 60/90/120/144Hz, 0 overshoot)
                            const x0 = scPos - scTarget;
                            const exp = Math.exp(-scOmega * dt);
                            const newX = (x0 + (scVel + scOmega * x0) * dt) * exp;
                            const newVel = (scVel - (scVel + scOmega * x0) * scOmega * dt) * exp;
                            scPos = scTarget + newX;
                            scVel = newVel;

                            if (Math.abs(newX) < 0.0012 && Math.abs(newVel) < 0.015) {
                                scPos = scTarget;
                                scVel = 0;
                                scSpringRaf = 0;
                                scLastTs = 0;
                                onShowcaseSpringSettled();
                                return;
                            }

                            layoutShowcaseAt(scPos);
                            scSpringRaf = requestAnimationFrame(stepShowcaseSpring);
                        }

                        function springToShowcaseTarget(targetFloat, initialVel, omega = 24) {
                            const total = showcase3DItems.length;
                            if (!total) return;
                            if (!scDom || !scCards.length) cacheShowcaseDom();
                            if (scDom && scDom.track && !scDom.track.classList.contains('is-physics-ready')) {
                                scDom.track.classList.add('is-physics-ready');
                            }
                            scTarget = Math.round(targetFloat);
                            scOmega = omega;
                            if (typeof initialVel === 'number' && !isNaN(initialVel)) {
                                // Khóa vận tốc cùng hướng đích <= omega * |dist| -> lao nhanh tối đa theo đà ngón tay nhưng TUYỆT ĐỐI 0 vọt lố / 0 giật lùi
                                const dist = scTarget - scPos;
                                if (dist * initialVel > 0) {
                                    const maxNoOvershoot = Math.min(14, scOmega * Math.abs(dist));
                                    scVel = (initialVel > 0 ? 1 : -1) * Math.min(Math.abs(initialVel), maxNoOvershoot);
                                } else {
                                    scVel = 0;
                                }
                            }
                            const nextIdx = wrapShowcaseIdx(scTarget, total);
                            if (nextIdx !== showcase3DIndex) {
                                showcase3DIndex = nextIdx;
                                scActiveIdx = nextIdx;
                                update3DShowcasePositions({ deferHeavy: true });
                            }
                            if (!scSpringRaf) {
                                scLastTs = 0;
                                scSpringRaf = requestAnimationFrame(stepShowcaseSpring);
                            }
                        }

                        function syncShowcase3DMetrics(instantSnap = false) {
                            if (typeof window === 'undefined' || window.innerWidth > 768) return;
                            const section = (scDom && scDom.section) || document.getElementById('mobile3DShowcaseSection');
                            const track = (scDom && scDom.track) || document.getElementById('showcase3DTrack');
                            if (!section || !track) return;
                            const trackW = track.clientWidth;
                            if (!trackW) return;
                            const sampleCard = (scCards && scCards[0]) || track.querySelector('.showcase-3d-card');
                            const cardW = sampleCard ? sampleCard.offsetWidth : Math.min(232, Math.max(180, window.innerWidth * 0.54));
                            if (!cardW) return;

                            const titleEl = (scDom && scDom.title) || document.getElementById('showcase3DTitle');
                            if (titleEl && titleEl.clientWidth > 80) {
                                showcase3DTitleMaxW = titleEl.clientWidth;
                            }

                            // Phép chiếu chính xác cho: translate3d(±sideX, 0, 0) perspective(800px) rotateY(∓7deg) scale(0.805)
                            const sideScale = 0.805;
                            const rad = (7 * Math.PI) / 180;
                            const r = (cardW / 2) * sideScale;
                            const outerHalfW = r * Math.cos(rad) * (800 / (800 - r * Math.sin(rad)));
                            const sideX = Math.max(66, Math.min(155, (trackW / 2) - outerHalfW));

                            showcase3DSideX = sideX;
                            // Kéo tay 1:1 tuyệt đối đúng bằng cự ly thẻ phụ (sideX ~90px -> tay đi 1px thẻ đi đúng 1px)
                            showcase3DDragSpan = Math.max(82, Math.min(130, sideX));
                            section.style.setProperty('--sc-side-x', sideX.toFixed(2) + 'px');

                            if (scCards.length > 0 && track.classList.contains('is-physics-ready')) {
                                layoutShowcaseAt(scPos);
                            }
                        }

                        function prewarmShowcaseNeighbors(cards, activeIdx, total) {
                            if (!cards || !cards.length || !total) return;
                            const offsets = [0, 1, -1, 2, -2];
                            for (let i = 0; i < offsets.length; i++) {
                                const targetIdx = (activeIdx + offsets[i] + total) % total;
                                const card = cards[targetIdx];
                                if (!card) continue;
                                const img = card.querySelector('img');
                                if (!img) continue;
                                if (img.dataset.mobileSrc && img.getAttribute('src') !== img.dataset.mobileSrc) {
                                    img.src = img.dataset.mobileSrc;
                                }
                                if (img.loading === 'lazy') img.loading = 'eager';
                                if (!img.dataset.decoded && typeof img.decode === 'function') {
                                    img.dataset.decoded = '1';
                                    img.decode().catch(() => { delete img.dataset.decoded; });
                                }
                            }
                        }

                        function initMobile3DShowcase(isAlreadyRendered = false) {
                            const track = document.getElementById('showcase3DTrack');
                            const pagination = document.getElementById('showcase3DPagination');
                            if (!track || !showcase3DItems.length) return;

                            // If not SSR rendered or cards don't exist yet, render 3D Cards (keep crisp w780 on mobile hero!)
                            if (!isAlreadyRendered || !track.querySelector('.showcase-3d-card')) {
                                const total = showcase3DItems.length;
                                track.innerHTML = showcase3DItems.map((item, idx) => {
                                    const rawImg = item.poster_url || item.thumb_url || 'https://phimimg.com/upload/vod/20240506-1/3ea3a7267104b2bfe6f481c4e72750db.jpg';
                                    const finalImg = getImgUrl(rawImg, null, 780, 90, { hero: true, mobileHero: true });
                                    const fallbackImg = getImgUrl(item.thumb_url || item.poster_url || rawImg, null, 780, 90, { hero: true, mobileHero: true });
                                    let cls = 'is-hidden';
                                    if (idx === 0) cls = 'is-center';
                                    else if (idx === 1) cls = 'is-right';
                                    else if (idx === total - 1) cls = 'is-left';
                                    else if (idx === 2) cls = 'is-far-right';
                                    else if (total > 3 && idx === total - 2) cls = 'is-far-left';
                                    return `
                    <div class="showcase-3d-card ${cls}" data-index="${idx}" onclick="handle3DCardClick(${idx})" role="button" aria-label="${item.name || 'Phim'}">
                        <img src="${finalImg}" data-original-src="${finalImg}" data-fallback="${fallbackImg}" alt="${item.name || 'Phim'}" loading="${(idx <= 2 || idx >= total - 2) ? 'eager' : 'lazy'}" fetchpriority="${idx === 0 ? 'high' : 'low'}" decoding="${idx === 0 ? 'sync' : 'async'}" referrerpolicy="no-referrer" onerror="window.handleCardImgError ? window.handleCardImgError(this) : (this.src='/images/comment-mascot.webp')">
                    </div>
                `;
                                }).join('');

                                if (pagination) {
                                    pagination.innerHTML = showcase3DItems.map((_, idx) => `
                        <div class="showcase-dot ${idx === 0 ? 'active' : ''}" onclick="goTo3DShowcaseSlide(${idx})" role="button" aria-label="Chuyển sang phim ${idx + 1}"></div>
                    `).join('');
                                }
                            }

                            cacheShowcaseDom();
                            track.classList.add('is-physics-ready');
                            scPos = showcase3DIndex;
                            scTarget = showcase3DIndex;
                            scVel = 0;

                            syncShowcase3DMetrics(true);
                            if (typeof ResizeObserver !== 'undefined' && !_showcaseResizeObserver) {
                                _showcaseResizeObserver = new ResizeObserver(() => syncShowcase3DMetrics(true));
                                _showcaseResizeObserver.observe(track);
                            }
                            syncShowcaseSemanticClasses(showcase3DIndex);
                            layoutShowcaseAt(scPos);
                            update3DShowcasePositions({ skipTitleFit: true });
                            start3DAutoPlay();

                            // ============================================================
                            // CONTINUOUS 120FPS ANALYTICAL SPRING COVERFLOW ENGINE
                            // - 0 forced layout reflow (0 offsetWidth, 0 clientWidth khi vuốt)
                            // - 0 CSS-handoff stutter: 1 vòng lặp rAF duy nhất cho kéo + thả + lướt liên thanh
                            // - Bắt nhịp giữa chừng mượt mà khi vuốt liên tục 3-5 phim liên tiếp
                            // - Khóa trục ngang/dọc chính xác + chống click nhầm cả khi kéo ngang & cuộn dọc
                            // ============================================================
                            const showcaseSection = document.getElementById('mobile3DShowcaseSection');
                            if (showcaseSection && !showcaseSection.dataset.touchInit) {
                                showcaseSection.dataset.touchInit = 'true';

                                let startX = 0;
                                let startY = 0;
                                let currentDx = 0;
                                let maxMoveDist = 0;
                                let dragStartPos = 0;
                                let gestureBaseTarget = 0;
                                let axisLock = null; // null | 'x' | 'y'
                                let isTracking = false;
                                let hasDragged = false;
                                let dragRafId = 0;
                                let moveSamples = []; // Ring window 80ms gần nhất để đo chính xác vận tốc cú vẩy 1 nhịp (kể cả khi chạm giữ rồi mới vẩy)

                                // Lướt 1 nhịp chuẩn mobile: bám tay 1:1 trọn 1 khung phim, kéo lố quá 1 khung có đệm đàn hồi mềm (không nhảy cóc)
                                const mapSingleSwipeDelta = (dx, dragSpan) => {
                                    const raw = -dx / dragSpan;
                                    const absRaw = Math.abs(raw);
                                    if (absRaw <= 1) return raw;
                                    return (raw > 0 ? 1 : -1) * (1 + Math.min(0.18, (absRaw - 1) * 0.22));
                                };

                                const recordSample = (x, t) => {
                                    moveSamples.push({ x, t });
                                    if (moveSamples.length > 6) moveSamples.shift();
                                };

                                const computeFlickVelocity = (now) => {
                                    if (moveSamples.length < 2) return 0;
                                    const last = moveSamples[moveSamples.length - 1];
                                    // Nếu tay đã dừng yên > 95ms trước khi nhấc lên -> không tính là vẩy nhanh
                                    if (now - last.t > 95) return 0;
                                    let ref = moveSamples[0];
                                    for (let i = moveSamples.length - 2; i >= 0; i--) {
                                        ref = moveSamples[i];
                                        if (last.t - ref.t >= 24) break;
                                    }
                                    const dt = Math.max(8, last.t - ref.t);
                                    return (last.x - ref.x) / dt; // px/ms
                                };

                                const isInteractiveControl = (target) => {
                                    if (!target || typeof target.closest !== 'function') return false;
                                    return Boolean(target.closest('.showcase-3d-actions, .showcase-3d-pagination, .showcase-3d-topbar, a, button'));
                                };

                                const beginGesture = (clientX, clientY, target) => {
                                    if (showcase3DItems.length <= 1) return false;
                                    if (isInteractiveControl(target)) return false;
                                    const now = performance.now();
                                    isTracking = true;
                                    hasDragged = false;
                                    axisLock = null;
                                    startX = clientX;
                                    startY = clientY;
                                    currentDx = 0;
                                    maxMoveDist = 0;
                                    moveSamples = [{ x: clientX, t: now }];
                                    // Bắt dính đúng vị trí thẻ đang bay nếu người dùng chạm giữa chừng (0 nhảy giật)
                                    gestureBaseTarget = scTarget;
                                    if (scSpringRaf) {
                                        cancelAnimationFrame(scSpringRaf);
                                        scSpringRaf = 0;
                                        scLastTs = 0;
                                        scVel = 0;
                                    }
                                    dragStartPos = scPos;
                                    stop3DAutoPlay();
                                    return true;
                                };

                                const moveGesture = (clientX, clientY, nativeEvent) => {
                                    if (!isTracking) return;
                                    const dx = clientX - startX;
                                    const dy = clientY - startY;
                                    maxMoveDist = Math.max(maxMoveDist, Math.abs(dx), Math.abs(dy));

                                    if (!axisLock) {
                                        if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
                                        if (Math.abs(dx) > Math.abs(dy) * 1.05) {
                                            axisLock = 'x';
                                            hasDragged = true;
                                            track.classList.add('is-dragging');
                                            currentDx = dx;
                                            recordSample(clientX, performance.now());
                                            scPos = dragStartPos + mapSingleSwipeDelta(dx, showcase3DDragSpan || 95);
                                            layoutShowcaseAt(scPos);
                                        } else {
                                            axisLock = 'y';
                                            return;
                                        }
                                    }

                                    if (axisLock !== 'x') return;
                                    if (nativeEvent && nativeEvent.cancelable) {
                                        nativeEvent.preventDefault();
                                    }

                                    recordSample(clientX, performance.now());
                                    currentDx = dx;

                                    if (!dragRafId) {
                                        dragRafId = requestAnimationFrame(() => {
                                            dragRafId = 0;
                                            if (isTracking && axisLock === 'x') {
                                                scPos = dragStartPos + mapSingleSwipeDelta(currentDx, showcase3DDragSpan || 95);
                                                layoutShowcaseAt(scPos);
                                            }
                                        });
                                    }
                                };

                                const finishGesture = (cancelled = false) => {
                                    if (!isTracking) return;
                                    isTracking = false;
                                    if (dragRafId) {
                                        cancelAnimationFrame(dragRafId);
                                        dragRafId = 0;
                                    }

                                    const now = performance.now();
                                    const wasHorizontalDrag = axisLock === 'x' && hasDragged;
                                    const movedTooFar = maxMoveDist > 10;
                                    const finalDx = currentDx;
                                    const vx = computeFlickVelocity(now); // px/ms trong cửa sổ 80ms cuối

                                    axisLock = null;
                                    hasDragged = false;
                                    maxMoveDist = 0;
                                    moveSamples = [];

                                    // Chặn tuyệt đối click nhầm sau cả kéo ngang lẫn cuộn dọc vượt 10px
                                    if (wasHorizontalDrag || movedTooFar) {
                                        showcase3DSuppressClickUntil = Date.now() + 260;
                                    }

                                    if (wasHorizontalDrag) {
                                        track.classList.remove('is-dragging');
                                        const dragSpan = showcase3DDragSpan || 95;
                                        scPos = dragStartPos + mapSingleSwipeDelta(finalDx, dragSpan);

                                        // Lướt 1 nhịp chuẩn mobile: mỗi cú vuốt luôn chuyển đúng ±1 phim (không nhảy cóc qua phim kế)
                                        const baseIdx = gestureBaseTarget;
                                        let nextTarget = baseIdx;
                                        if (!cancelled) {
                                            const distThreshold = Math.max(20, dragSpan * 0.21);
                                            const isFastFlick = Math.abs(vx) > 0.16 && Math.abs(finalDx) > 8;
                                            if (finalDx < -distThreshold || (isFastFlick && vx < -0.16 && finalDx < -8)) {
                                                nextTarget = baseIdx + 1;
                                            } else if (finalDx > distThreshold || (isFastFlick && vx > 0.16 && finalDx > 8)) {
                                                nextTarget = baseIdx - 1;
                                            }
                                        }

                                        if (nextTarget !== baseIdx) {
                                            showcase3DHasInteracted = true;
                                        }

                                        // Kế thừa vận tốc ngón tay lúc thả vào lò xo giảm chấn tới hạn (0 vọt lố, 0 khựng!)
                                        const releaseVel = cancelled ? 0 : (-vx / dragSpan) * 1000;
                                        springToShowcaseTarget(nextTarget, releaseVel, 25);
                                    } else if (Math.abs(scPos - scTarget) > 0.001) {
                                        // Nếu người dùng chỉ chạm nhẹ làm dừng lò xo giữa chừng -> tiếp tục đưa về đích mượt mà
                                        springToShowcaseTarget(scTarget, 0, 24);
                                    }

                                    start3DAutoPlay();
                                };

                                // Touch events (mobile thật — passive:false để khóa cuộn dọc chỉ khi đã lock trục ngang)
                                showcaseSection.addEventListener('touchstart', (e) => {
                                    if (!e.touches || e.touches.length !== 1) return;
                                    beginGesture(e.touches[0].clientX, e.touches[0].clientY, e.target);
                                }, { passive: true });

                                showcaseSection.addEventListener('touchmove', (e) => {
                                    if (!isTracking || !e.touches || !e.touches.length) return;
                                    moveGesture(e.touches[0].clientX, e.touches[0].clientY, e);
                                }, { passive: false });

                                showcaseSection.addEventListener('touchend', () => finishGesture(false), { passive: true });
                                showcaseSection.addEventListener('touchcancel', () => finishGesture(true), { passive: true });

                                // Mouse drag support trên #showcase3DStage (giúp giả lập mobile trên Chrome DevTools cũng lướt 1:1 mượt như thật)
                                const stageEl = document.getElementById('showcase3DStage');
                                if (stageEl) {
                                    let mouseDragging = false;
                                    stageEl.addEventListener('mousedown', (e) => {
                                        if (e.button !== 0 || window.innerWidth > 768) return;
                                        if (beginGesture(e.clientX, e.clientY, e.target)) {
                                            mouseDragging = true;
                                        }
                                    });
                                    window.addEventListener('mousemove', (e) => {
                                        if (!mouseDragging) return;
                                        moveGesture(e.clientX, e.clientY, e);
                                    });
                                    window.addEventListener('mouseup', () => {
                                        if (!mouseDragging) return;
                                        mouseDragging = false;
                                        finishGesture(false);
                                    });
                                }
                            }
                        }

                        function updateShowcaseAmbientGlow(current, activeImg) {
                            const section = (scDom && scDom.section) || document.getElementById('mobile3DShowcaseSection');
                            if (!section) return;

                            const rgb = extractPosterColor(activeImg, current);
                            const isLight = document.documentElement.classList.contains('light-mode');
                            const nextGlowKey = `${isLight ? 'L' : 'D'}:${rgb.r},${rgb.g},${rgb.b}`;
                            if (nextGlowKey === _lastShowcaseGlowKey) return;
                            _lastShowcaseGlowKey = nextGlowKey;

                            // Tinh chỉnh độ đậm nhạt & hào quang phù hợp từng chế độ (Light vs Dark)
                            const glowAlpha = isLight ? 0.26 : 0.50;
                            const ambientAlpha = isLight ? 0.18 : 0.35;
                            const ambientSubAlpha = isLight ? 0.06 : 0.12;

                            const glowRgba = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${glowAlpha})`;
                            const ambientRgba = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${ambientAlpha})`;
                            const ambientSub = `rgba(${Math.round(rgb.r * 0.85)}, ${Math.round(rgb.g * 0.85)}, ${Math.round(rgb.b * 0.85)}, ${ambientSubAlpha})`;
                            const glowSolid = `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;

                            section.style.setProperty('--showcase-glow-color', glowRgba);
                            section.style.setProperty('--showcase-ambient-color', ambientRgba);
                            section.style.setProperty('--showcase-ambient-sub', ambientSub);
                            section.style.setProperty('--showcase-glow-solid', glowSolid);
                            section.style.setProperty('--showcase-rgb', `${rgb.r}, ${rgb.g}, ${rgb.b}`);

                            const ambientLight = (scDom && scDom.ambientLight) || document.getElementById('showcase3DAmbientLight');
                            if (ambientLight) {
                                ambientLight.style.background = `radial-gradient(ellipse at 50% 50%, ${ambientRgba} 0%, ${ambientSub} 44%, transparent 72%)`;
                            }
                        }

                        function fitShowcase3DTitle(el) {
                            if (!el || window.innerWidth > 768) return;
                            // Dùng showcase3DTitleMaxW đã cache sẵn từ init/resize -> 0 forced layout reflow khi lướt!
                            const textLen = (el.textContent || '').trim().length;
                            const maxW = showcase3DTitleMaxW || 310;
                            if (!maxW || !textLen) return;
                            const estimatedW = textLen * 9.8;
                            let nextSize = 19;
                            if (estimatedW > maxW) {
                                nextSize = Math.max(12.5, Math.min(19, Math.floor((maxW / textLen) / 0.515 * 2) / 2));
                            }
                            if (el.style.fontSize !== nextSize + 'px') {
                                el.style.fontSize = nextSize + 'px';
                            }
                        }

                        if (typeof window !== 'undefined') {
                            let _fitResizeTimer = null;
                            window.addEventListener('resize', () => {
                                if (window.innerWidth > 768) return;
                                if (!showcase3DInitialized) loadMobile3DShowcase();
                                syncShowcase3DMetrics(true);
                                clearTimeout(_fitResizeTimer);
                                _fitResizeTimer = setTimeout(() => {
                                    syncShowcase3DMetrics(true);
                                    const t = document.getElementById('showcase3DTitle');
                                    if (t) fitShowcase3DTitle(t);
                                }, 90);
                            }, { passive: true });
                            if (window.innerWidth <= 768) {
                                requestAnimationFrame(() => {
                                    syncShowcase3DMetrics(true);
                                    const t = document.getElementById('showcase3DTitle');
                                    if (t) fitShowcase3DTitle(t);
                                });
                            }
                        }

                        function update3DShowcasePositions(opts = {}) {
                            if (!scDom || !scCards.length) cacheShowcaseDom();
                            const cards = scCards;
                            const dots = scDots;
                            const total = showcase3DItems.length;
                            if (!total) return;

                            const current = showcase3DItems[showcase3DIndex];
                            if (!current) return;

                            // Update Info Section using pre-cached DOM refs (0 getElementById queries)
                            const elTitle = scDom.title;
                            const elOrigin = scDom.origin;
                            const elBtnWatch = scDom.btnWatch;
                            const elBtnInfo = scDom.btnInfo;
                            const elImdb = scDom.imdb;
                            const elQuality = scDom.quality;
                            const elYear = scDom.year;
                            const elLang = scDom.lang;
                            const elEp = scDom.ep;
                            const elGenres = scDom.genres;
                            const elDesc = scDom.desc;

                            if (elTitle) {
                                const nextTitle = current.name || '';
                                if (elTitle.textContent !== nextTitle) {
                                    elTitle.textContent = nextTitle;
                                }
                                if (!opts.skipTitleFit) fitShowcase3DTitle(elTitle);
                            }
                            if (elOrigin) elOrigin.textContent = current.origin_name || '';
                            const isCurSingle = Boolean(current && (
                                current.type === 'single' ||
                                current.type === 'movie' ||
                                current.chieu_rap === true ||
                                current.is_cinema === true ||
                                String(current.episode_total || '').trim() === '1' ||
                                String(current.episode_total || '').trim() === '01' ||
                                String(current.episode_current || '').toLowerCase().includes('full') ||
                                String(current.episode_current || '').toLowerCase().includes('chiếu rạp')
                            ));
                            if (elBtnWatch) elBtnWatch.href = `/xem-phim/${current.slug}/${isCurSingle ? 'full' : 'tap-1'}`;
                            if (elBtnInfo) elBtnInfo.href = `/phim/${current.slug}`;

                            // IMDb Badge
                            if (elImdb) elImdb.textContent = current.imdb || current.vote_average || '9.2';

                            // Quality
                            if (elQuality) elQuality.textContent = current.quality || 'FHD';

                            // Compact / Clean Lang (e.g., "VS.1", "LT", "VS + LT")
                            if (elLang) {
                                let l = (current.lang || 'Vietsub').trim();
                                if (l.toLowerCase().includes('vietsub') && l.toLowerCase().includes('lồng tiếng')) {
                                    l = 'VS + LT';
                                } else if (l.toLowerCase().includes('vietsub') && l.toLowerCase().includes('thuyết minh')) {
                                    l = 'VS + TM';
                                } else if (l.toLowerCase().includes('vietsub')) {
                                    l = 'VS.1';
                                } else if (l.toLowerCase().includes('thuyết minh')) {
                                    l = 'TM';
                                } else if (l.toLowerCase().includes('lồng tiếng')) {
                                    l = 'LT';
                                }
                                elLang.textContent = l;
                            }

                            // Episode / Type (e.g. "12 Tập", "Series", "Phim Lẻ")
                            if (elEp) {
                                let ep = current.episode_current || current.episode_total || current.episodes || '';
                                if (!ep) {
                                    if (current.type === 'single' || current.type === 'movie') ep = 'Phim Lẻ';
                                    else if (current.type === 'series') ep = 'Series';
                                    else ep = '12 Tập';
                                }
                                elEp.textContent = ep;
                            }

                            // Year
                            if (elYear) elYear.textContent = current.year || '2026';

                            // Colorful Pastel Genres (Image 1 style)
                            if (elGenres) {
                                const genreColors = ['genre-blue', 'genre-purple', 'genre-pink', 'genre-mint', 'genre-amber'];
                                let cats = current.category || current.categories || current.genres || [];
                                if (!Array.isArray(cats) || cats.length === 0) {
                                    if (typeof cats === 'string' && cats.trim()) {
                                        cats = cats.split(/[,/|]/).map(s => s.trim()).filter(Boolean);
                                    } else {
                                        // Intelligent fallback genres
                                        cats = ['Chính Kịch', 'Hài Hước', 'Tình Cảm'];
                                    }
                                }
                                elGenres.innerHTML = cats.slice(0, 4).map((c, i) => {
                                    const cName = typeof c === 'object' ? (c.name || c.title || '') : String(c);
                                    const colorClass = genreColors[i % genreColors.length];
                                    return `<span class="showcase-genre-pill ${colorClass}">${cName}</span>`;
                                }).join('');
                            }

                            if (elDesc) elDesc.textContent = current.content ? current.content.replace(/<[^>]*>/g, '').trim() : '';

                            // Update Pagination Dots
                            for (let idx = 0; idx < dots.length; idx++) {
                                if (idx === showcase3DIndex) {
                                    dots[idx].classList.add('active');
                                } else {
                                    dots[idx].classList.remove('active');
                                }
                            }

                            // Cập nhật semantic class ngay để accessibility/test luôn khớp (không gây giật vì is-physics-ready tắt transition)
                            syncShowcaseSemanticClasses(showcase3DIndex);

                            // Khi đang lướt lò xo: hoãn decode ảnh & ambient glow tới lúc onShowcaseSpringSettled() -> 120FPS 0 khựng!
                            if (!opts.deferHeavy) {
                                prewarmShowcaseNeighbors(cards, showcase3DIndex, total);
                                const activeCard = cards[showcase3DIndex];
                                updateShowcaseAmbientGlow(current, activeCard ? activeCard.querySelector('img') : null);
                            }
                        }

                        window.handle3DCardClick = function (idx) {
                            // Chặn tuyệt đối click nhầm phát sinh ngay sau cử chỉ vuốt tay
                            if (Date.now() < showcase3DSuppressClickUntil) return;

                            // Logic trực quan chuẩn iOS/Netflix:
                            // - Chạm vào thẻ TRUNG TÂM đang nổi: mở xem phim ngay (1 chạm ăn ngay)
                            // - Chạm vào 2 thẻ phụ bên TRÁI / PHẢI: xoay mượt thẻ đó vào trung tâm để xem thông tin trước
                            if (idx === showcase3DIndex) {
                                const current = showcase3DItems[idx];
                                if (current && current.slug) {
                                    const isCurSingle = Boolean(
                                        current.type === 'single' ||
                                        current.type === 'movie' ||
                                        current.chieu_rap === true ||
                                        current.is_cinema === true ||
                                        String(current.episode_total || '').trim() === '1' ||
                                        String(current.episode_total || '').trim() === '01' ||
                                        String(current.episode_current || '').toLowerCase().includes('full') ||
                                        String(current.episode_current || '').toLowerCase().includes('chiếu rạp')
                                    );
                                    if (typeof window.triggerNavProgress === 'function') {
                                        window.triggerNavProgress();
                                    }
                                    window.location.href = `/xem-phim/${current.slug}/${isCurSingle ? 'full' : 'tap-1'}`;
                                }
                            } else {
                                goTo3DShowcaseSlide(idx);
                            }
                        };

                        let showcase3DHasInteracted = false;
                        window.goTo3DShowcaseSlide = function (idx) {
                            const total = showcase3DItems.length;
                            if (!total) return;
                            showcase3DHasInteracted = true;
                            const targetMod = ((idx % total) + total) % total;
                            const curRounded = Math.round(scPos);
                            const curMod = wrapShowcaseIdx(curRounded, total);
                            let delta = (targetMod - curMod + total) % total;
                            if (delta > total / 2) delta -= total;
                            springToShowcaseTarget(curRounded + delta, 0, 24);
                            stop3DAutoPlay();
                            start3DAutoPlay();
                        };

                        window.next3DShowcaseSlide = function () {
                            if (!showcase3DItems.length) return;
                            springToShowcaseTarget(Math.round(scTarget) + 1, 0, 22);
                        };

                        window.prev3DShowcaseSlide = function () {
                            if (!showcase3DItems.length) return;
                            springToShowcaseTarget(Math.round(scTarget) - 1, 0, 22);
                        };

                        let isShowcaseVisible = true;
                        let showcase3DWarmLcpLockUntil = Date.now() + 8500;

                        function start3DAutoPlay() {
                            stop3DAutoPlay();
                            if (!showcase3DAutoConfig.enabled) return;
                            if (!showcase3DItems || showcase3DItems.length <= 1) return;
                            if (!isShowcaseVisible || (typeof document !== 'undefined' && document.hidden)) return;
                            const intervalMs = Math.min(10, Math.max(3, parseInt(showcase3DAutoConfig.interval, 10) || 5)) * 1000;
                            // Wait past initial LCP finalization window before auto-rotating so slide 1's promotion from
                            // scale(0.85) -> full size never re-triggers a late 5.3s LCP entry on warm loads.
                            const remainingLcpWindow = Math.max(0, showcase3DWarmLcpLockUntil - Date.now());
                            const initialDelay = showcase3DHasInteracted ? intervalMs : Math.max(intervalMs, remainingLcpWindow + 500);
                            showcase3DAutoTimer = setTimeout(() => {
                                if (!showcase3DAutoConfig.enabled || !isShowcaseVisible || (typeof document !== 'undefined' && document.hidden)) return;
                                next3DShowcaseSlide();
                                showcase3DAutoTimer = setInterval(() => {
                                    if (!showcase3DAutoConfig.enabled || !isShowcaseVisible || (typeof document !== 'undefined' && document.hidden)) {
                                        stop3DAutoPlay();
                                        return;
                                    }
                                    next3DShowcaseSlide();
                                }, intervalMs);
                            }, initialDelay);
                        }

                        function stop3DAutoPlay() {
                            if (showcase3DAutoTimer) {
                                clearTimeout(showcase3DAutoTimer);
                                clearInterval(showcase3DAutoTimer);
                                showcase3DAutoTimer = null;
                            }
                        }

                        // ❄️ Tối ưu hóa GPU & Pin: Tự động ngắt timer khi cuộn ra ngoài màn hình để chống nóng máy
                        if (typeof window !== 'undefined' && 'IntersectionObserver' in window) {
                            const scObserver = new IntersectionObserver((entries) => {
                                entries.forEach(entry => {
                                    isShowcaseVisible = entry.isIntersecting;
                                    if (entry.isIntersecting) {
                                        start3DAutoPlay();
                                    } else {
                                        stop3DAutoPlay();
                                    }
                                });
                            }, { threshold: 0.15 });

                            const scEl = document.getElementById('mobile3DShowcaseSection');
                            if (scEl) scObserver.observe(scEl);
                        }

                        if (typeof document !== 'undefined') {
                            document.addEventListener('visibilitychange', () => {
                                if (document.hidden) {
                                    stop3DAutoPlay();
                                } else if (isShowcaseVisible) {
                                    start3DAutoPlay();
                                }
                            });
                        }

                        // Load the first row immediately after Splash; defer lower rows until the user is approaching them.
                        document.addEventListener('DOMContentLoaded', function () {
                            try {
                                Object.keys(sessionStorage).forEach(k => {
                                    if (k.startsWith('aphim_sec_')) sessionStorage.removeItem(k);
                                });
                                Object.keys(localStorage).forEach(k => {
                                    if (k.startsWith('aphim_de_cu_slider_trends_v40') || k.startsWith('aphim_cinema_hot_html_v12')) {
                                        localStorage.removeItem(k);
                                    }
                                });
                            } catch (e) { }

                            var scheduleInit = function (fn) {
                                if (typeof window.__afterAphimSplash === 'function') {
                                    window.__afterAphimSplash(fn);
                                } else {
                                    fn();
                                }
                            };

                            scheduleInit(function () {
                                if (window.innerWidth >= 1024) {
                                    if (typeof loadHeroBanner === 'function') loadHeroBanner();
                                } else {
                                    loadMobile3DShowcase();
                                }

                                // ✅ Các section dưới màn dùng IntersectionObserver + hard-timeout
                                setTimeout(function () {
                                    loadWhenNearViewport('grid-phim-bo', () => loadUnifiedSection('list', 'phim-bo', 'grid-phim-bo', 12));
                                    loadWhenNearViewport('grid-top-10', loadTop10Section);
                                    loadWhenNearViewport('rapShowcase', loadRapShowcase);
                                }, 260);
                            });
                        });
                    })();
