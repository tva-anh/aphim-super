/**
 * APhim SEO Optimizer & Dynamic Schema Generator
 * Tối ưu hóa SEO cho Google Bots, Rich Snippets & Search Console
 * Cập nhật Title, Meta Tags, Canonical và JSON-LD an toàn khi chuyển trang / chuyển tập
 * mà không làm mất dữ liệu SSR hoặc chặn luồng chính (INP/FCP).
 */

const SEO = {
    siteName: 'APhim',
    domain: 'https://aphim.store',
    _lastEpisodeKey: null,

    truncateClean(text, maxLen) {
        const clean = String(text || '').replace(/\s+/g, ' ').trim();
        if (clean.length <= maxLen) return clean;
        const cut = clean.slice(0, maxLen - 1);
        const lastSpace = cut.lastIndexOf(' ');
        return (lastSpace > Math.floor(maxLen * 0.6) ? cut.slice(0, lastSpace) : cut).trim();
    },

    toAbsoluteMediaUrl(url) {
        if (!url) return `${this.domain}/android-chrome-512x512.png`;
        const str = String(url).trim();
        if (!str) return `${this.domain}/android-chrome-512x512.png`;
        if (/^https?:\/\//i.test(str)) return str;
        return `https://phimimg.com/${str.replace(/^\//, '')}`;
    },

    scheduleWork(fn) {
        if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
            window.requestIdleCallback(fn, { timeout: 300 });
        } else {
            setTimeout(fn, 0);
        }
    },

    // Dynamic Movie Meta & Schema Injection
    updateMovieSEO(movie, currentEpisode = null) {
        if (!movie) return;

        const title = String(movie.name || movie.title || '').trim();
        if (!title) return;

        const originTitle = String(movie.origin_name || '').trim();
        const year = movie.year || new Date().getFullYear();
        const quality = movie.quality || 'Full HD';
        const lang = movie.lang || 'Vietsub';
        const slug = String(movie.slug || '').trim();

        // 1. Phân tích tập phim hiện tại
        let episodeInfo = '';
        if (currentEpisode && currentEpisode.name) {
            const epName = String(currentEpisode.name).trim();
            if (/^\d+$/.test(epName)) {
                episodeInfo = `Tập ${epName}`;
            } else {
                episodeInfo = epName.toLowerCase().includes('tập') ? epName : `Tập ${epName}`;
            }
        } else if (movie.episode_current) {
            const epCur = String(movie.episode_current).trim();
            episodeInfo = /^\d+$/.test(epCur) ? `Tập ${epCur}` : epCur;
        }

        const isWatchPage = window.location.pathname.includes('/watch') || window.location.pathname.includes('/xem-phim');
        const episodeKey = `${slug}:${isWatchPage ? 'watch' : 'detail'}:${currentEpisode ? (currentEpisode.slug || currentEpisode.name || '') : ''}`;

        // Bảo vệ dữ liệu SSR khi mới tải trang (chỉ ghi đè khi chuyển tập hoặc chưa có SSR schema)
        const hasSsrSchema = Boolean(document.getElementById('aphim-ssr-schema'));
        const existingCanonical = document.querySelector('link[rel="canonical"]')?.getAttribute('href') || '';
        const isInitialHydration = hasSsrSchema && (
            !isWatchPage ||
            this._lastEpisodeKey === null ||
            this._lastEpisodeKey === episodeKey
        );
        this._lastEpisodeKey = episodeKey;

        if (isInitialHydration && existingCanonical.includes(slug)) {
            return;
        }

        // 2. Làm sạch nội dung mô tả
        let cleanSynopsis = '';
        if (movie.content) {
            cleanSynopsis = String(movie.content)
                .replace(/<[^>]*>?/gm, ' ')
                .replace(/&nbsp;/g, ' ')
                .replace(/\s+/g, ' ')
                .trim();
        }

        // 3. Tiêu đề chuẩn SEO (<= 65 ký tự, không cắt giữa từ)
        let candidateTitle;
        if (isWatchPage) {
            const epPart = episodeInfo ? `${episodeInfo} ` : '';
            candidateTitle = `Xem Phim ${title} ${epPart}[${quality} ${lang}] - ${this.siteName}`;
            if (candidateTitle.length > 68) {
                candidateTitle = `Xem Phim ${title} ${epPart}- ${this.siteName}`;
            }
        } else {
            candidateTitle = `Phim ${title} (${originTitle || year}) [${quality} ${lang}] - ${this.siteName}`;
            if (candidateTitle.length > 68) {
                candidateTitle = `Phim ${title} (${year}) - ${this.siteName}`;
            }
        }
        const pageTitle = this.truncateClean(candidateTitle, 68);
        if (document.title !== pageTitle) {
            document.title = pageTitle;
        }

        // 4. Meta Description chuẩn <= 155 ký tự
        const genreList = Array.isArray(movie.category)
            ? movie.category.map(c => (typeof c === 'object' ? c.name : c)).filter(Boolean).join(', ')
            : 'Hành Động, Tình Cảm';
        const countryList = Array.isArray(movie.country)
            ? movie.country.map(c => (typeof c === 'object' ? c.name : c)).filter(Boolean).join(', ')
            : 'Châu Á';
        const actorList = Array.isArray(movie.actor)
            ? movie.actor.filter(Boolean).slice(0, 4).join(', ')
            : '';

        let rawDesc = '';
        if (isWatchPage) {
            rawDesc = `Xem phim ${title} ${episodeInfo ? episodeInfo + ' ' : ''}Full HD ${lang} mượt mà không quảng cáo. Thể loại: ${genreList}. Quốc gia: ${countryList}. Xem ngay tại ${this.siteName}.`;
        } else {
            const actorSnippet = actorList ? ` Diễn viên: ${actorList}.` : '';
            const descSnippet = cleanSynopsis ? ` ${cleanSynopsis.slice(0, 90)}` : '';
            rawDesc = `Xem phim ${title}${originTitle ? ' (' + originTitle + ')' : ''} ${year} ${quality} ${lang}.${actorSnippet}${descSnippet} Miễn phí tại ${this.siteName}.`;
        }
        const metaDesc = this.truncateClean(rawDesc, 155);

        this.setMeta('description', metaDesc);
        this.setMeta('keywords', `${title}, xem phim ${title}, ${title} full hd, ${title} vietsub, ${title} thuyết minh${originTitle ? ', ' + originTitle : ''}, phim ${year}, ${genreList}, aphim, aphim.store`);

        // 5. Open Graph & Twitter Cards
        const thumbUrl = isWatchPage
            ? (movie.thumb_url || movie.poster_url)
            : (movie.poster_url || movie.thumb_url);
        const absoluteThumb = this.toAbsoluteMediaUrl(thumbUrl);

        // Giữ nguyên URL tập hiện tại trên trang xem phim thay vì cắt mất /tap-x hoặc /full
        const pathname = window.location.pathname || '';
        const canonicalUrl = isWatchPage && pathname.startsWith(`/xem-phim/${slug}`)
            ? `${this.domain}${pathname}`
            : (isWatchPage ? `${this.domain}/xem-phim/${slug}` : `${this.domain}/phim/${slug}`);

        this.setOG('og:title', pageTitle);
        this.setOG('og:description', metaDesc);
        this.setOG('og:image', absoluteThumb);
        this.setOG('og:image:alt', pageTitle);
        this.setOG('og:url', canonicalUrl);
        this.setOG('og:type', isWatchPage ? 'video.movie' : 'website');
        this.setOG('og:site_name', this.siteName);

        this.setTwitter('twitter:title', pageTitle);
        this.setTwitter('twitter:description', metaDesc);
        this.setTwitter('twitter:image', absoluteThumb);
        this.setTwitter('twitter:image:alt', pageTitle);

        // 6. Set Canonical Tag chuẩn
        this.setCanonical(canonicalUrl);

        // 7. Inject Schema.org JSON-LD nhẹ nhàng ở idle frame để không ảnh hưởng INP
        this.scheduleWork(() => {
            this.injectMovieSchema(movie, metaDesc, absoluteThumb, canonicalUrl, isWatchPage, episodeInfo);
            this.injectBreadcrumbSchema(movie, isWatchPage, canonicalUrl, episodeInfo);
        });
    },

    setMeta(name, content) {
        let el = document.querySelector(`meta[name="${name}"]`);
        if (!el) {
            el = document.createElement('meta');
            el.setAttribute('name', name);
            document.head.appendChild(el);
        }
        if (el.getAttribute('content') !== content) {
            el.setAttribute('content', content);
        }
    },

    setOG(property, content) {
        let el = document.querySelector(`meta[property="${property}"]`);
        if (!el) {
            el = document.createElement('meta');
            el.setAttribute('property', property);
            document.head.appendChild(el);
        }
        if (el.getAttribute('content') !== content) {
            el.setAttribute('content', content);
        }
    },

    setTwitter(name, content) {
        let el = document.querySelector(`meta[name="${name}"]`);
        if (!el) {
            el = document.createElement('meta');
            el.setAttribute('name', name);
            document.head.appendChild(el);
        }
        if (el.getAttribute('content') !== content) {
            el.setAttribute('content', content);
        }
    },

    setCanonical(urlStr) {
        try {
            let link = document.querySelector('link[rel="canonical"]');
            if (!link) {
                link = document.createElement('link');
                link.setAttribute('rel', 'canonical');
                document.head.appendChild(link);
            }
            if (link.getAttribute('href') !== urlStr) {
                link.setAttribute('href', urlStr);
            }
        } catch (e) {
            console.error('[SEO] Error setting canonical:', e);
        }
    },

    injectMovieSchema(movie, desc, imgUrl, pageUrl, isWatchPage, episodeInfo) {
        const ssrSchema = document.getElementById('aphim-ssr-schema');
        if (ssrSchema) ssrSchema.remove();

        const oldSchema = document.getElementById('aphim-movie-ld-schema');
        if (oldSchema) oldSchema.remove();

        const name = movie.name || movie.title || '';
        const isSeries = movie.type === 'series';
        const schemaType = isSeries ? 'TVSeries' : 'Movie';

        const categories = Array.isArray(movie.category)
            ? movie.category.map(c => (typeof c === 'object' ? c.name : c)).filter(Boolean)
            : ['Phim mới'];
        const actors = Array.isArray(movie.actor)
            ? movie.actor.filter(Boolean).map(a => ({ "@type": "Person", "name": typeof a === 'object' ? a.name : a }))
            : [];
        const directors = Array.isArray(movie.director)
            ? movie.director.filter(Boolean).map(d => ({ "@type": "Person", "name": typeof d === 'object' ? d.name : d }))
            : [];

        const graph = [];

        const movieSchema = {
            "@type": schemaType,
            "name": name,
            "alternateName": movie.origin_name || "",
            "url": pageUrl,
            "image": imgUrl,
            "description": desc,
            "dateCreated": `${movie.year || new Date().getFullYear()}-01-01`,
            "genre": categories,
            "actor": actors.slice(0, 8),
            "director": directors.slice(0, 3)
        };

        const tmdbRating = Number(movie.tmdb && movie.tmdb.vote_average);
        const tmdbVotes = Number(movie.tmdb && movie.tmdb.vote_count);
        if (tmdbRating > 0 && tmdbVotes > 0) {
            movieSchema.aggregateRating = {
                "@type": "AggregateRating",
                "ratingValue": tmdbRating.toFixed(1),
                "bestRating": "10",
                "worstRating": "1",
                "ratingCount": String(tmdbVotes)
            };
        }

        graph.push(movieSchema);

        // Chỉ bổ sung VideoObject nếu trang xem phim chưa có #video-schema-ld từ watch.js
        if (isWatchPage && !document.getElementById('video-schema-ld')) {
            const landscapeThumb = movie.thumb_url ? this.toAbsoluteMediaUrl(movie.thumb_url) : imgUrl;
            const posterThumb = movie.poster_url ? this.toAbsoluteMediaUrl(movie.poster_url) : '';
            const thumbList = [landscapeThumb, posterThumb].filter(Boolean);

            const videoSchema = {
                "@type": "VideoObject",
                "name": `Xem phim ${name}${episodeInfo ? ' - ' + episodeInfo : ''} Full HD Vietsub`,
                "description": desc,
                "thumbnailUrl": thumbList.length ? thumbList : [imgUrl],
                "uploadDate": movie.created?.time ? new Date(movie.created.time).toISOString() : `${movie.year || new Date().getFullYear()}-01-01T00:00:00+07:00`,
                "contentUrl": pageUrl,
                "embedUrl": pageUrl,
                "inLanguage": "vi"
            };
            graph.push(videoSchema);
        }

        const script = document.createElement('script');
        script.id = 'aphim-movie-ld-schema';
        script.type = 'application/ld+json';
        script.textContent = JSON.stringify(
            graph.length === 1
                ? { "@context": "https://schema.org", ...graph[0] }
                : { "@context": "https://schema.org", "@graph": graph }
        );
        document.head.appendChild(script);
    },

    injectBreadcrumbSchema(movie, isWatchPage, canonicalUrl, episodeInfo) {
        if (!movie) return;

        const oldSchema = document.getElementById('aphim-breadcrumb-ld-schema');
        if (oldSchema) oldSchema.remove();

        const name = movie.name || movie.title || '';
        const slug = movie.slug || '';
        const firstCat = Array.isArray(movie.category) && movie.category[0] ? movie.category[0] : null;
        const categoryName = firstCat ? (typeof firstCat === 'object' ? firstCat.name : firstCat) : 'Thể Loại';
        const categorySlug = firstCat && typeof firstCat === 'object' && firstCat.slug ? firstCat.slug : '';
        const categoryUrl = categorySlug
            ? `${this.domain}/categories?category=${encodeURIComponent(categorySlug)}`
            : `${this.domain}/categories`;

        const breadcrumbs = [
            {
                "@type": "ListItem",
                "position": 1,
                "name": "Trang Chủ",
                "item": `${this.domain}/`
            },
            {
                "@type": "ListItem",
                "position": 2,
                "name": categoryName,
                "item": categoryUrl
            },
            {
                "@type": "ListItem",
                "position": 3,
                "name": name,
                "item": `${this.domain}/phim/${slug}`
            }
        ];

        if (isWatchPage) {
            breadcrumbs.push({
                "@type": "ListItem",
                "position": 4,
                "name": episodeInfo ? `Xem Phim ${episodeInfo}` : 'Xem Phim',
                "item": canonicalUrl || `${this.domain}/xem-phim/${slug}`
            });
        }

        const schemaData = {
            "@context": "https://schema.org",
            "@type": "BreadcrumbList",
            "itemListElement": breadcrumbs
        };

        const script = document.createElement('script');
        script.id = 'aphim-breadcrumb-ld-schema';
        script.type = 'application/ld+json';
        script.textContent = JSON.stringify(schemaData);
        document.head.appendChild(script);
    },

    // Injects ItemList Schema for home movie carousels (tránh trùng lặp với SSR ItemList)
    injectItemListSchema(movies) {
        if (!movies || !Array.isArray(movies) || movies.length === 0) return;

        const ssrSchemaEl = document.getElementById('aphim-ssr-schema');
        if (ssrSchemaEl && ssrSchemaEl.textContent && ssrSchemaEl.textContent.includes('"ItemList"')) {
            return;
        }

        this.scheduleWork(() => {
            const oldSchema = document.getElementById('aphim-itemlist-ld-schema');
            if (oldSchema) oldSchema.remove();

            const itemListElement = movies.slice(0, 24).map((movie, index) => {
                const name = movie.name || movie.title || '';
                const img = this.toAbsoluteMediaUrl(movie.thumb_url || movie.poster_url);
                const slug = movie.slug || '';
                const movieUrl = `${this.domain}/phim/${slug}`;

                return {
                    "@type": "ListItem",
                    "position": index + 1,
                    "item": {
                        "@type": "Movie",
                        "name": name,
                        "url": movieUrl,
                        "image": img,
                        "dateCreated": String(movie.year || new Date().getFullYear()),
                        "description": `Xem phim ${name} chất lượng cao Full HD Vietsub tại ${this.siteName}.`
                    }
                };
            });

            const schemaData = {
                "@context": "https://schema.org",
                "@type": "ItemList",
                "name": "Kho Phim Mới Cập Nhật 2026 - APhim",
                "numberOfItems": itemListElement.length,
                "itemListElement": itemListElement
            };

            const script = document.createElement('script');
            script.id = 'aphim-itemlist-ld-schema';
            script.type = 'application/ld+json';
            script.textContent = JSON.stringify(schemaData);
            document.head.appendChild(script);
        });
    }
};

// Fallback khởi tạo schema WebSite & Organization nếu trang chưa có SSR global schema
(function initAPhimSEO() {
    document.addEventListener('DOMContentLoaded', () => {
        if (document.getElementById('aphim-global-schema') || document.getElementById('aphim-global-org-schema')) return;

        const globalSchema = {
            "@context": "https://schema.org",
            "@graph": [
                {
                    "@type": "Organization",
                    "@id": "https://aphim.store/#organization",
                    "name": "APhim",
                    "alternateName": ["APhim Super", "APhim Store", "A Phim"],
                    "url": "https://aphim.store/",
                    "logo": "https://aphim.store/android-chrome-512x512.png",
                    "description": "APhim - Nền tảng xem phim trực tuyến tốc độ cao, Full HD 4K Vietsub Thuyết minh mượt mà miễn phí."
                },
                {
                    "@type": "WebSite",
                    "@id": "https://aphim.store/#website",
                    "name": "APhim",
                    "alternateName": ["APhim Super", "APhim Store", "Xem Phim APhim"],
                    "url": "https://aphim.store/",
                    "inLanguage": "vi-VN",
                    "potentialAction": {
                        "@type": "SearchAction",
                        "target": "https://aphim.store/search?keyword={search_term_string}",
                        "query-input": "required name=search_term_string"
                    }
                }
            ]
        };

        const script = document.createElement('script');
        script.id = 'aphim-global-org-schema';
        script.type = 'application/ld+json';
        script.textContent = JSON.stringify(globalSchema);
        document.head.appendChild(script);
    });
})();
