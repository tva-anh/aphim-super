/**
 * APHIM SUPER - MOBILE 3D SHOWCASE ADMIN CONTROLLER
 * Quản lý danh sách phim hiển thị trên khối 3D Coverflow Mobile Trang chủ
 * Tích hợp gợi ý nhanh 1-click, Live Search Debounce & Tự động điền đầy đủ
 */
(function() {
    'use strict';

    let showcaseItems = [];
    let isSaving = false;
    let searchDebounceTimer = null;
    let cachedTrendingList = [];
    let cachedCinemaHotList = [];
    let draggedShowcaseIndex = null;
    let reorderSaveTimer = null;
    let pendingSaveAfterCurrent = false;
    let lastRenderSig = '';
    let lastRenderContainer = null;
    let modalPosterDirty = false;
    let modalOriginalPosterUrl = '';

    const FALLBACK_POSTER = 'https://phimimg.com/upload/vod/20240506-1/3ea3a7267104b2bfe6f481c4e72750db.jpg';

    // Scoped Lucide renderer (never scans the full document)
    const renderIcons = (root) => {
        if (!root) return;
        return window.AdminUI ? window.AdminUI.renderIcons(root) : (window.lucide && window.lucide.createIcons(root ? { root } : undefined));
    };

    // Local fallback mirroring admin-core AdminMedia.thumb (i0.wp.com / wsrv.nl / TMDB sizes)
    function localRawOrigin(rawUrl) {
        if (!rawUrl || typeof rawUrl !== 'string') return '';
        let u = rawUrl.trim();
        if (!u) return '';
        try {
            if (u.includes('i0.wp.com/')) {
                const m = u.match(/^https?:\/\/i0\.wp\.com\/([^?]+)(?:\?(.*))?$/i);
                if (m) u = 'https://' + m[1];
            } else if (u.includes('wsrv.nl/')) {
                const inner = new URL(u).searchParams.get('url');
                if (inner) u = inner;
            }
        } catch (_) {}
        return u;
    }

    function localThumb(url, width = 240, quality = 80) {
        const direct = localRawOrigin(url);
        if (!direct || !/^https?:\/\//i.test(direct)) return direct;
        const w = Math.max(48, Math.min(1200, Number(width) || 240));
        const q = Math.max(50, Math.min(95, Number(quality) || 80));
        if (direct.includes('image.tmdb.org/t/p/')) {
            const size = w <= 200 ? 'w185' : (w <= 360 ? 'w300' : 'w500');
            return direct.replace(/\/t\/p\/(original|w\d+)\//, `/t/p/${size}/`);
        }
        try {
            const parsed = new URL(direct);
            const host = parsed.hostname.toLowerCase();
            if (host.includes('phimimg.com') || host.includes('oncdn.vip') || host.startsWith('img.ophim')) {
                const sep = parsed.search ? '&' : '?';
                return `https://i0.wp.com/${parsed.host}${parsed.pathname}${parsed.search}${sep}w=${w}&quality=${q}&ssl=1`;
            }
            if (host.includes('ibyteimg.com') || host.includes('nguonc.com')) {
                return `https://wsrv.nl/?url=${encodeURIComponent(direct)}&w=${w}&q=${q}&output=webp&we`;
            }
        } catch (_) {}
        return direct;
    }

    // Thumbnail URL for small preview <img> ONLY (raw URL stays in form values / payloads)
    function thumbUrl(url, width = 240) {
        if (!url) return '';
        try {
            if (window.AdminMedia && typeof window.AdminMedia.thumb === 'function') {
                return window.AdminMedia.thumb(url, width) || url;
            }
        } catch (_) {}
        return localThumb(url, width) || url;
    }

    function escAttr(v) {
        return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    function getAdminToken() {
        try {
            if (window.AdminAuth && typeof window.AdminAuth.getToken === 'function') {
                const shared = window.AdminAuth.getToken();
                if (shared) return shared;
            }
        } catch (_) {}
        try {
            return sessionStorage.getItem('cinestream_admin_token') || 
                   sessionStorage.getItem('aphim_admin_token') ||
                   sessionStorage.getItem('adminToken') ||
                   sessionStorage.getItem('token') ||
                   localStorage.getItem('cinestream_admin_token') || 
                   localStorage.getItem('aphim_admin_token') || 
                   localStorage.getItem('adminToken') || 
                   localStorage.getItem('token') ||
                   (document.cookie.match(/adminToken=([^;]+)/) || [])[1] || 
                   (document.cookie.match(/cinestream_admin_token=([^;]+)/) || [])[1] ||
                   (document.cookie.match(/aphim_admin_token=([^;]+)/) || [])[1] ||
                   (document.cookie.match(/token=([^;]+)/) || [])[1] ||
                   (document.cookie.match(/sb-access-token=([^;]+)/) || [])[1] || '';
        } catch (e) {
            return '';
        }
    }

    function showNotice(msg, type = 'success') {
        if (window.AdminUI && typeof window.AdminUI.toast === 'function') {
            window.AdminUI.toast(msg, type);
        } else if (window.AdminCore && typeof window.AdminCore.showToast === 'function') {
            window.AdminCore.showToast(msg, type);
        } else {
            const existingToast = document.getElementById('showcaseAdminToast');
            if (existingToast) existingToast.remove();

            const toast = document.createElement('div');
            toast.id = 'showcaseAdminToast';
            toast.style.cssText = `position:fixed;bottom:24px;right:24px;z-index:9999999;padding:12px 20px;border-radius:12px;background:${type === 'error' ? '#ef4444' : '#0284c7'};color:#fff;font-weight:700;font-size:13.5px;box-shadow:0 10px 30px rgba(0,0,0,0.5);display:flex;align-items:center;gap:10px;`;
            toast.innerHTML = `<span>${msg}</span>`;
            document.body.appendChild(toast);
            setTimeout(() => { toast.remove(); }, 3500);
        }
    }

    const MobileShowcaseAdmin = {
        autoSlideState: {
            enabled: true,
            interval: 5
        },
        _autoSlideSaveTimer: null,

        // PJAX-safe: runs EXACTLY ONCE per #mobileShowcaseList DOM node (direct load or PJAX swap)
        async init() {
            const container = document.getElementById('mobileShowcaseList');
            if (!container) return;
            if (container.dataset.showcaseInit === '1') return;
            container.dataset.showcaseInit = '1';

            this.bindEvents();
            renderIcons(document.getElementById('mobile3DAutoSlideCard'));
            await this.loadData();
            if (!cachedTrendingList || cachedTrendingList.length === 0) {
                if (window.requestIdleCallback) {
                    window.requestIdleCallback(() => this.preloadTrending());
                } else {
                    setTimeout(() => this.preloadTrending(), 1000);
                }
            }
        },

        // Binding tracked per DOM element (el.dataset.bound) so freshly swapped PJAX DOM is re-bound
        bindEvents() {
            const openBtn = document.getElementById('btnOpenAddShowcase3D');
            if (openBtn && openBtn.dataset.bound !== '1') {
                openBtn.dataset.bound = '1';
                openBtn.onclick = (e) => {
                    e.preventDefault();
                    this.openAddModal();
                };
            }

            // document persists across PJAX swaps -> bind once per document
            if (!document.__aphimShowcaseEscBound) {
                document.__aphimShowcaseEscBound = true;
                document.addEventListener('keydown', (e) => {
                    if (e.key === 'Escape') {
                        const modal = document.getElementById('modalAddShowcase3D');
                        if (modal && modal.style.display === 'flex') {
                            MobileShowcaseAdmin.closeModal();
                        }
                    }
                });
            }

            // Live poster input change listener (debounced 300ms -> no 404 storm per keystroke)
            const posterInput = document.getElementById('scPoster');
            if (posterInput && posterInput.dataset.bound !== '1') {
                posterInput.dataset.bound = '1';
                let previewTimer = null;
                posterInput.oninput = (e) => {
                    const target = e.target;
                    const curVal = (target.value || '').trim();
                    if (curVal && curVal !== modalOriginalPosterUrl) {
                        modalPosterDirty = true;
                        const lockEl = document.getElementById('scCustomPosterLock');
                        if (lockEl) lockEl.checked = true;
                    }
                    clearTimeout(previewTimer);
                    previewTimer = setTimeout(() => {
                        const url = (target.value || '').trim();
                        const name = document.getElementById('scName')?.value || 'Phim mới';
                        const year = document.getElementById('scYear')?.value || '';
                        this.updatePosterPreview(url, name, year);
                    }, 300);
                };
            }
        },

        async loadData(force = false) {
            const container = document.getElementById('mobileShowcaseList');
            if (!container) return;

            // Render existing cached items immediately (once) if already in memory and not forcing fresh fetch
            if (!force && showcaseItems && showcaseItems.length > 0) {
                this.renderList();
            }

            try {
                const ts = Date.now();
                const [res, autoRes] = await Promise.all([
                    fetch(`/api/settings/mobile-3d-showcase?fresh=1&_t=${ts}`, { credentials: 'same-origin', cache: 'no-store' }).then(r => r.json()).catch(() => ({ success: false })),
                    fetch(`/api/settings/mobile-3d-autoslide?fresh=1&_t=${ts}`, { credentials: 'same-origin', cache: 'no-store' }).then(r => r.json()).catch(() => ({ success: false }))
                ]);

                if (autoRes && autoRes.success && autoRes.data && typeof autoRes.data === 'object') {
                    this.renderAutoSlideControls(autoRes.data);
                } else {
                    this.renderAutoSlideControls(this.autoSlideState);
                }

                if (res && res.success && Array.isArray(res.data)) {
                    showcaseItems = res.data;
                    this.renderList(!!force); // skipped automatically when payload identical unless force=true
                } else if (!showcaseItems.length) {
                    container.innerHTML = '<div style="color:#ef4444;text-align:center;padding:20px;">Không thể tải dữ liệu 3D Showcase</div>';
                }
            } catch (e) {
                console.error('Lỗi load mobile showcase:', e);
                if (!showcaseItems.length) {
                    container.innerHTML = '<div style="color:#ef4444;text-align:center;padding:20px;">Lỗi kết nối máy chủ</div>';
                }
            }
        },

        // ================================================================
        // MOBILE 3D AUTO-SLIDE CONTROLS (BẬT / TẮT TỰ CHUYỂN ĐỘNG 3D MOBILE)
        // ================================================================
        renderAutoSlideControls(data) {
            if (!data || typeof data !== 'object') return;
            this.autoSlideState.enabled = typeof data.enabled === 'boolean' ? data.enabled : true;
            const parsed = parseInt(data.interval, 10);
            this.autoSlideState.interval = Math.min(10, Math.max(3, !isNaN(parsed) ? parsed : 5));

            const cardEl = document.getElementById('mobile3DAutoSlideCard');
            const toggleEl = document.getElementById('mobile3DAutoSlideToggle');
            const intervalEl = document.getElementById('mobile3DAutoSlideIntervalInput');
            const badgeEl = document.getElementById('mobile3DAutoSlideStatusBadge');
            const timingWrap = document.getElementById('mobile3DAutoSlideTimingWrap');

            if (toggleEl) toggleEl.checked = this.autoSlideState.enabled;
            if (intervalEl) intervalEl.value = this.autoSlideState.interval;
            if (cardEl) cardEl.classList.toggle('is-off', !this.autoSlideState.enabled);
            if (timingWrap) timingWrap.classList.toggle('is-disabled', !this.autoSlideState.enabled);

            if (badgeEl) {
                badgeEl.classList.toggle('is-on', this.autoSlideState.enabled);
                badgeEl.classList.toggle('is-off', !this.autoSlideState.enabled);
                badgeEl.textContent = this.autoSlideState.enabled
                    ? `Đang Bật (${this.autoSlideState.interval}s/phim)`
                    : 'Đã Tắt (Vuốt tay thủ công)';
            }

            if (cardEl) {
                cardEl.querySelectorAll('[data-mobile-preset]').forEach(btn => {
                    const sec = parseInt(btn.getAttribute('data-mobile-preset'), 10);
                    btn.classList.toggle('is-active', this.autoSlideState.enabled && sec === this.autoSlideState.interval);
                });
            }
        },

        handleAutoSlideToggle(checked) {
            const prev = { ...this.autoSlideState };
            this.autoSlideState.enabled = !!checked;
            this.renderAutoSlideControls(this.autoSlideState);
            this.saveAutoSlideConfig(prev);
        },

        handleAutoSlideIntervalInput(val) {
            let num = parseInt(val, 10);
            if (isNaN(num)) num = 5;
            if (num > 10) {
                num = 10;
                const el = document.getElementById('mobile3DAutoSlideIntervalInput');
                if (el) el.value = 10;
                showNotice('Giới hạn thời gian tự chuyển động 3D Mobile tối đa là 10 giây!', 'info');
            }
            if (num < 3 && val !== '') {
                num = 3;
            }
            this.autoSlideState.interval = num;
            this.renderAutoSlideControls(this.autoSlideState);
            this.saveAutoSlideConfigDebounced();
        },

        setAutoSlidePreset(seconds) {
            const prev = { ...this.autoSlideState };
            const num = Math.min(10, Math.max(3, parseInt(seconds, 10) || 5));
            this.autoSlideState.interval = num;
            this.autoSlideState.enabled = true;
            this.renderAutoSlideControls(this.autoSlideState);
            this.saveAutoSlideConfig(prev);
        },

        saveAutoSlideConfigDebounced() {
            if (this._autoSlideSaveTimer) clearTimeout(this._autoSlideSaveTimer);
            this._autoSlideSaveTimer = setTimeout(() => {
                this.saveAutoSlideConfig();
            }, 500);
        },

        async saveAutoSlideConfig(fallbackState = null) {
            try {
                const token = getAdminToken();
                const headers = { 'Content-Type': 'application/json' };
                if (token) headers['Authorization'] = `Bearer ${token}`;

                const res = await fetch('/api/settings/mobile-3d-autoslide', {
                    method: 'PUT',
                    credentials: 'same-origin',
                    headers,
                    body: JSON.stringify(this.autoSlideState)
                });
                const data = await res.json();
                if (res.ok && data && data.success) {
                    if (data.data && typeof data.data === 'object') {
                        this.renderAutoSlideControls(data.data);
                    }
                    const msg = data.message || 'Đã lưu cấu hình tự chuyển động 3D Mobile!';
                    if (window.AdminNotice) {
                        AdminNotice.toast(msg, 'success');
                    } else {
                        showNotice(msg, 'success');
                    }
                    return true;
                }
                if (fallbackState) this.renderAutoSlideControls(fallbackState);
                const errMsg = (data && data.message) || 'Không thể lưu cấu hình tự chuyển động 3D Mobile';
                if (window.AdminNotice) {
                    AdminNotice.toast(`❌ ${errMsg}`, 'error');
                } else {
                    showNotice(`❌ ${errMsg}`, 'error');
                }
                return false;
            } catch (err) {
                if (fallbackState) this.renderAutoSlideControls(fallbackState);
                console.warn('Lỗi lưu cấu hình Mobile 3D AutoSlide:', err);
                showNotice('❌ Lỗi kết nối khi lưu cấu hình tự chuyển động 3D Mobile', 'error');
                return false;
            }
        },

        reloadFromServer() {
            return this.loadData(true);
        },

        applySyncedItems(items, meta = {}) {
            if (!Array.isArray(items)) {
                return this.loadData(true);
            }
            showcaseItems = items.slice();
            this.renderList(true);

            const container = document.getElementById('mobileShowcaseList');
            if (container) {
                container.classList.remove('is-just-synced');
                void container.offsetWidth;
                container.classList.add('is-just-synced');
                setTimeout(() => container.classList.remove('is-just-synced'), 1250);
            }

            const pill = document.getElementById('mobileSyncStatusPill');
            const pillText = document.getElementById('mobileSyncStatusText');
            if (pill && pillText) {
                let timeStr = '';
                try {
                    const dt = meta && meta.syncedAt ? new Date(meta.syncedAt) : new Date();
                    if (!isNaN(dt.getTime())) {
                        timeStr = dt.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
                    }
                } catch (_) {}
                const preservedCount = Number(meta && meta.preservedMobilePostersCount) || 0;
                const preservedText = preservedCount > 0 ? `, giữ ${preservedCount} poster riêng` : '';
                pillText.textContent = `Đã đồng bộ từ Hero Desktop (${showcaseItems.length} phim${preservedText})${timeStr ? ' · ' + timeStr : ''}`;
                pill.style.display = 'inline-flex';
                renderIcons(pill);
            }

            return showcaseItems.length;
        },

        renderList(force = false) {
            const container = document.getElementById('mobileShowcaseList');
            if (!container) return;

            const sig = JSON.stringify(showcaseItems);
            if (!force && container === lastRenderContainer && sig === lastRenderSig && container.childElementCount > 0) {
                return; // identical data already rendered in this DOM node
            }
            lastRenderSig = sig;
            lastRenderContainer = container;

            if (!showcaseItems.length) {
                container.innerHTML = `
                    <div style="grid-column: 1 / -1; text-align: center; padding: 38px 20px; background: var(--bg-secondary, #faf7f2); border-radius: 14px; border: 1.5px dashed var(--border-default, #e7e0d3);">
                        <i data-lucide="film" style="width: 36px; height: 36px; color: var(--text-muted, #6b6560); margin: 0 auto 10px auto;"></i>
                        <p style="color: var(--text-muted, #6b6560); font-size: 13.5px; margin: 0 0 12px 0;">Chưa có phim nào trong danh sách 3D Showcase Mobile.</p>
                        <button class="btn-top-action btn-top-cyan-outline" onclick="MobileShowcaseAdmin.openAddModal()">
                            <i data-lucide="plus"></i> Thêm Phim Đầu Tiên
                        </button>
                    </div>
                `;
                renderIcons(container);
                return;
            }

            container.innerHTML = showcaseItems.map((item, idx) => `
                <div class="mobile-card-v2 mobile-showcase-card" 
                     draggable="true"
                     data-index="${idx}"
                     ondragstart="MobileShowcaseAdmin.handleDragStart(event, ${idx})"
                     ondragenter="MobileShowcaseAdmin.handleDragEnter(event, ${idx})"
                     ondragover="MobileShowcaseAdmin.handleDragOver(event, ${idx})"
                     ondragleave="MobileShowcaseAdmin.handleDragLeave(event)"
                     ondrop="MobileShowcaseAdmin.handleDrop(event, ${idx})"
                     ondragend="MobileShowcaseAdmin.handleDragEnd(event)"
                     style="display: flex; gap: 13px; padding: 13px; position: relative; cursor: grab; user-select: none;">
                    <!-- Solid Glass Order Number + Drag indicator -->
                    <div class="banner-overlay-rank cyan" style="position: absolute; top: 9px; left: 9px; z-index: 5; pointer-events: none;">
                        <i data-lucide="grip-vertical" style="width: 10px; height: 10px; opacity: 0.9;"></i>
                        <span>#${idx + 1}</span>
                    </div>

                    <!-- Poster -->
                    <div class="mobile-showcase-poster">
                        <img src="${escAttr(thumbUrl(item.poster_url || item.thumb_url || '', 180))}" data-original-url="${escAttr(item.poster_url || item.thumb_url || '')}" alt="${escAttr(item.name || '')}" loading="lazy" decoding="async" style="width: 100%; height: 100%; object-fit: cover;" onerror="if(this.dataset.originalUrl &amp;&amp; this.src!==this.dataset.originalUrl &amp;&amp; !this.dataset.fb){this.dataset.fb='1';this.src=this.dataset.originalUrl;}else{this.onerror=null;this.src='${FALLBACK_POSTER}';}">
                    </div>

                    <!-- Info -->
                    <div style="flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: space-between;">
                        <div>
                            <h4 style="color: var(--text-primary, #1c1917); font-size: 13.5px; font-weight: 700; margin: 0 0 2px 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${escAttr(item.name || '')}">
                                ${item.name || 'Chưa đặt tên'}
                            </h4>
                            <div style="color: var(--text-muted, #6b6560); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-bottom: 8px;">
                                ${item.origin_name || item.slug || ''}
                            </div>
                            <div style="display: flex; gap: 4px; flex-wrap: wrap; align-items: center;">
                                <span class="banner-meta-chip quality">${item.quality || 'FHD'}</span>
                                <span class="banner-meta-chip">${item.year || '2026'}</span>
                                <span class="banner-meta-chip">${item.lang || 'Vietsub'}</span>
                                ${(item.customPoster === true || item.mobile_custom_poster === true) ? `<span class="mobile-custom-poster-badge" title="Ảnh poster dọc cài riêng cho Mobile — được bảo vệ không bị ghi đè khi đồng bộ từ Desktop"><i data-lucide="lock"></i> Poster riêng</span>` : ''}
                            </div>
                        </div>

                        <!-- Actions Toolbar (Unified Symmetrical Buttons) -->
                        <div class="unified-action-bar" style="cursor: default;" onmousedown="event.stopPropagation()">
                            <div class="u-btn-group">
                                <button type="button" class="u-btn u-btn-icon" onclick="MobileShowcaseAdmin.moveItem(${idx}, -1)" ${idx === 0 ? 'disabled' : ''} title="Đưa lên trên">
                                    <i data-lucide="chevron-up" style="width:13px;height:13px;"></i>
                                </button>
                                <button type="button" class="u-btn u-btn-icon" onclick="MobileShowcaseAdmin.moveItem(${idx}, 1)" ${idx === showcaseItems.length - 1 ? 'disabled' : ''} title="Đưa xuống dưới">
                                    <i data-lucide="chevron-down" style="width:13px;height:13px;"></i>
                                </button>
                            </div>
                            <div class="u-btn-group">
                                <button type="button" class="u-btn u-btn-amber" onclick="MobileShowcaseAdmin.editItem(${idx})" title="Chỉnh sửa">
                                    <i data-lucide="edit" style="width:12px;height:12px;"></i> Sửa
                                </button>
                                <button type="button" class="u-btn u-btn-rose u-btn-icon" onclick="MobileShowcaseAdmin.removeItem(${idx})" title="Xóa khỏi 3D Showcase">
                                    <i data-lucide="trash-2" style="width:12px;height:12px;"></i>
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            `).join('');

            renderIcons(container);
        },

        // ================================================================
        // DRAG AND DROP HANDLERS (KÉO THẢ ĐỔI THỨ TỰ BẰNG CHUỘT)
        // ================================================================
        scheduleReorderSave() {
            clearTimeout(reorderSaveTimer);
            reorderSaveTimer = setTimeout(() => {
                this.saveConfig(true);
            }, 400);
        },

        handleDragStart(e, index) {
            draggedShowcaseIndex = index;
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', index);
            if (e.currentTarget) {
                e.currentTarget.classList.add('dragging');
            }
        },

        handleDragEnter(e, index) {
            const targetCard = e.currentTarget;
            if (targetCard && draggedShowcaseIndex !== null && draggedShowcaseIndex !== index) {
                targetCard.classList.add('drag-over');
            }
        },

        handleDragOver(e, index) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
        },

        handleDragLeave(e) {
            const targetCard = e.currentTarget;
            if (targetCard && (!e.relatedTarget || !targetCard.contains(e.relatedTarget))) {
                targetCard.classList.remove('drag-over');
            }
        },

        async handleDrop(e, targetIndex) {
            e.preventDefault();
            const targetCard = e.currentTarget;
            if (targetCard) {
                targetCard.classList.remove('drag-over', 'dragging');
            }

            if (draggedShowcaseIndex === null || draggedShowcaseIndex === targetIndex) return;

            const fromIndex = draggedShowcaseIndex;
            const draggedItem = showcaseItems.splice(fromIndex, 1)[0];
            showcaseItems.splice(targetIndex, 0, draggedItem);
            draggedShowcaseIndex = null;

            this.renderList(true);
            this.scheduleReorderSave();
            const msg = `Đã chuyển phim "${draggedItem.name}" (#${fromIndex + 1} ➔ #${targetIndex + 1})!`;
            if (window.AdminNotice) {
                AdminNotice.toast(msg, 'success');
            } else {
                showNotice(msg, 'success');
            }
        },

        handleDragEnd(e) {
            if (e.currentTarget) {
                e.currentTarget.classList.remove('dragging', 'drag-over');
            }
            draggedShowcaseIndex = null;
            document.querySelectorAll('.mobile-card-v2').forEach(card => {
                card.classList.remove('dragging', 'drag-over');
            });
        },

        async moveItem(index, direction) {
            const targetIndex = index + direction;
            if (targetIndex < 0 || targetIndex >= showcaseItems.length) return;

            const temp = showcaseItems[index];
            showcaseItems[index] = showcaseItems[targetIndex];
            showcaseItems[targetIndex] = temp;

            this.renderList(true);
            this.scheduleReorderSave();
        },

        async removeItem(index) {
            const item = showcaseItems[index];
            if (!item) return;
            
            const doRemove = async () => {
                showcaseItems.splice(index, 1);
                this.renderList(true);
                await this.saveConfig(true);
                if (window.AdminNotice) {
                    AdminNotice.toast(`Đã xóa phim "${item.name}" khỏi 3D Showcase`, 'info');
                }
            };

            if (window.AdminNotice) {
                AdminNotice.confirm('Xóa Phim 3D Showcase', `Bạn có chắc muốn xóa phim "${item.name}" khỏi danh sách Showcase 3D Mobile?`, doRemove);
            } else {
                if (confirm(`Bạn có chắc muốn xóa phim "${item.name}" khỏi 3D Showcase Mobile?`)) {
                    await doRemove();
                }
            }
        },

        editItem(index) {
            const item = showcaseItems[index];
            if (!item) return;
            this.openAddModal(item, index);
        },

        openAddModal(existingItem = null, editIndex = -1) {
            const modal = document.getElementById('modalAddShowcase3D');
            if (!modal) return;

            const titleEl = document.getElementById('modalShowcase3DTitle');
            if (titleEl) {
                titleEl.textContent = editIndex >= 0 ? '✏️ Chỉnh Sửa Phim 3D Showcase' : '✨ Thêm Phim Mới Vào 3D Showcase Mobile';
            }

            const editIndexInput = document.getElementById('scEditIndex');
            if (editIndexInput) editIndexInput.value = editIndex;

            if (document.getElementById('scName')) document.getElementById('scName').value = existingItem?.name || '';
            if (document.getElementById('scOriginName')) document.getElementById('scOriginName').value = existingItem?.origin_name || '';
            if (document.getElementById('scSlug')) document.getElementById('scSlug').value = existingItem?.slug || '';
            if (document.getElementById('scPoster')) document.getElementById('scPoster').value = existingItem?.poster_url || existingItem?.thumb_url || '';
            if (document.getElementById('scQuality')) document.getElementById('scQuality').value = existingItem?.quality || 'FHD';
            if (document.getElementById('scYear')) document.getElementById('scYear').value = existingItem?.year || '2026';
            if (document.getElementById('scLang')) document.getElementById('scLang').value = existingItem?.lang || 'Vietsub Full';
            if (document.getElementById('scContent')) document.getElementById('scContent').value = existingItem?.content || '';

            const posterUrl = existingItem?.poster_url || existingItem?.thumb_url || '';
            modalPosterDirty = false;
            modalOriginalPosterUrl = posterUrl;

            const lockEl = document.getElementById('scCustomPosterLock');
            if (lockEl) {
                lockEl.checked = Boolean(
                    editIndex < 0 ||
                    existingItem?.customPoster === true ||
                    existingItem?.mobile_custom_poster === true
                );
            }

            if (posterUrl) {
                this.updatePosterPreview(posterUrl, existingItem?.name || '', existingItem?.year || '');
            } else {
                const previewWrap = document.getElementById('scPosterPreviewWrap');
                if (previewWrap) previewWrap.style.display = 'none';
            }

            const searchInput = document.getElementById('inputSearchMovieAPI');
            if (searchInput) searchInput.value = '';

            modal.style.display = 'flex';
            renderIcons(modal);

            // Load TMDB Poster gallery if movie info is present
            if (existingItem?.name || existingItem?.slug) {
                this.loadPostersForMovie(existingItem.name, existingItem.origin_name, existingItem.slug);
            } else {
                const gallery = document.getElementById('scPosterGallery');
                if (gallery) {
                    gallery.innerHTML = '<div style="color:#64748b;font-size:11.5px;text-align:center;padding:12px;grid-column:1/-1;">Tìm kiếm hoặc chọn phim bên trên để tải bộ sưu tập Poster HD/4K...</div>';
                }
            }

            // Hiển thị danh sách phim hot gợi ý ngay khi mở modal nếu chưa gõ gì
            if (editIndex === -1) {
                this.renderTrendingSuggestions();
            } else {
                const resultsBox = document.getElementById('apiSearchResults');
                if (resultsBox) resultsBox.style.display = 'none';
            }

            if (searchInput) setTimeout(() => searchInput.focus(), 150);
        },

        closeModal() {
            const modal = document.getElementById('modalAddShowcase3D');
            if (modal) modal.style.display = 'none';
        },

        async loadPostersForMovie(name, originName = '', slug = '', tmdbId = '') {
            const gallery = document.getElementById('scPosterGallery');
            const loading = document.getElementById('scPosterGalleryLoading');
            if (!gallery) return;

            if (loading) loading.style.display = 'inline';
            gallery.innerHTML = '<div style="color:#38bdf8;font-size:11.5px;text-align:center;padding:12px;grid-column:1/-1;">⏳ Đang tải bộ sưu tập Poster từ TMDB & PhimAPI...</div>';

            try {
                const queryParams = new URLSearchParams({
                    name: name || '',
                    origin_name: originName || '',
                    slug: slug || ''
                });
                if (tmdbId) queryParams.set('tmdbId', tmdbId);

                const res = await fetch(`/api/settings/movie-backdrops?${queryParams.toString()}`, { credentials: 'same-origin' });
                const data = await res.json();

                const currentPoster = document.getElementById('scPoster')?.value || '';
                const posterList = (data.success && Array.isArray(data.posters) && data.posters.length > 0) ? data.posters : [];

                if (posterList.length > 0) {
                    gallery.innerHTML = posterList.map(p => {
                        const rawUrl = p.url || '';
                        const isSelected = currentPoster === rawUrl || currentPoster === p.previewUrl;
                        const smallSrc = thumbUrl(p.previewUrl || rawUrl, 220);
                        return `
                            <div onclick="MobileShowcaseAdmin.selectPoster(this.dataset.originalUrl)" data-original-url="${escAttr(rawUrl)}" class="sc-poster-item" style="aspect-ratio:2/3;border-radius:8px;overflow:hidden;background:#000;position:relative;cursor:pointer;border:2px solid ${isSelected ? '#38bdf8' : 'rgba(255,255,255,0.15)'};transition:transform 0.16s, border-color 0.16s, box-shadow 0.16s;box-shadow:${isSelected ? '0 0 12px rgba(56,189,248,0.5)' : 'none'};" onmouseover="this.style.borderColor='#38bdf8';this.style.transform='scale(1.04)';" onmouseout="this.style.borderColor='${isSelected ? '#38bdf8' : 'rgba(255,255,255,0.15)'}';this.style.transform='scale(1)';">
                                <img src="${escAttr(smallSrc)}" data-original-url="${escAttr(rawUrl)}" alt="Poster" loading="lazy" decoding="async" style="width:100%;height:100%;object-fit:cover;" onerror="if(this.dataset.originalUrl &amp;&amp; this.src!==this.dataset.originalUrl &amp;&amp; !this.dataset.fb){this.dataset.fb='1';this.src=this.dataset.originalUrl;}else{this.onerror=null;this.src='${FALLBACK_POSTER}';}">
                                <div style="position:absolute;bottom:3px;left:3px;background:rgba(0,0,0,0.8);color:#fff;font-size:8.5px;font-weight:700;padding:1px 4px;border-radius:4px;backdrop-filter:blur(4px);">
                                    ${p.height ? `${p.height}p` : (p.width ? `${p.width}w` : 'HD')}
                                </div>
                                <div style="position:absolute;top:3px;right:3px;background:${isSelected ? '#0284c7' : 'rgba(56,189,248,0.9)'};color:#fff;font-size:8.5px;font-weight:800;padding:1px 5px;border-radius:4px;box-shadow:0 1px 4px rgba(0,0,0,0.5);">
                                    ${isSelected ? '✓ Đang dùng' : 'Chọn'}
                                </div>
                            </div>
                        `;
                    }).join('');
                } else if (data.backdrops && data.backdrops.length > 0) {
                    // Fallback to backdrops if no vertical posters
                    gallery.innerHTML = data.backdrops.map(b => {
                        const rawUrl = b.url || '';
                        const isSelected = currentPoster === rawUrl || currentPoster === b.previewUrl;
                        const smallSrc = thumbUrl(b.previewUrl || rawUrl, 220);
                        return `
                            <div onclick="MobileShowcaseAdmin.selectPoster(this.dataset.originalUrl)" data-original-url="${escAttr(rawUrl)}" class="sc-poster-item" style="aspect-ratio:2/3;border-radius:8px;overflow:hidden;background:#000;position:relative;cursor:pointer;border:2px solid ${isSelected ? '#38bdf8' : 'rgba(255,255,255,0.15)'};transition:transform 0.16s, border-color 0.16s;" onmouseover="this.style.borderColor='#38bdf8';this.style.transform='scale(1.04)';" onmouseout="this.style.borderColor='${isSelected ? '#38bdf8' : 'rgba(255,255,255,0.15)'}';this.style.transform='scale(1)';">
                                <img src="${escAttr(smallSrc)}" data-original-url="${escAttr(rawUrl)}" alt="Backdrop" loading="lazy" decoding="async" style="width:100%;height:100%;object-fit:cover;">
                                <div style="position:absolute;bottom:3px;left:3px;background:rgba(0,0,0,0.8);color:#fff;font-size:8.5px;font-weight:700;padding:1px 4px;border-radius:4px;">
                                    ${b.width ? `${b.width}p` : 'HD'}
                                </div>
                                <div style="position:absolute;top:3px;right:3px;background:${isSelected ? '#0284c7' : '#38bdf8'};color:${isSelected ? '#fff' : '#000'};font-size:8.5px;font-weight:800;padding:1px 5px;border-radius:4px;">
                                    ${isSelected ? '✓ Đang dùng' : 'Chọn'}
                                </div>
                            </div>
                        `;
                    }).join('');
                } else {
                    gallery.innerHTML = '<div style="color:#94a3b8;font-size:11.5px;text-align:center;padding:12px;grid-column:1/-1;">Không tìm thấy thêm ảnh TMDB. Bạn có thể dán link ảnh trực tiếp vào ô URL bên dưới.</div>';
                }
            } catch (err) {
                gallery.innerHTML = `<div style="color:#ef4444;font-size:11.5px;padding:8px;text-align:center;grid-column:1/-1;">Lỗi tải ảnh: ${err.message}</div>`;
            } finally {
                if (loading) loading.style.display = 'none';
            }
        },

        selectPoster(url) {
            if (!url) return;
            const posterInput = document.getElementById('scPoster');
            if (posterInput) posterInput.value = url;
            modalPosterDirty = true;
            const lockEl = document.getElementById('scCustomPosterLock');
            if (lockEl) lockEl.checked = true;

            const name = document.getElementById('scName')?.value || 'Phim mới';
            const year = document.getElementById('scYear')?.value || '';
            this.updatePosterPreview(url, name, year);

            // Highlight only using original URL comparison (img.src uses thumb proxy)
            const gallery = document.getElementById('scPosterGallery');
            if (gallery) {
                const items = gallery.querySelectorAll('.sc-poster-item');
                items.forEach(item => {
                    const img = item.querySelector('img');
                    const orig = item.dataset.originalUrl || (img && img.dataset.originalUrl) || (img && img.src) || '';
                    const badge = item.querySelectorAll('div')[1];
                    if (orig && (orig === url || url.includes(orig.split('?')[0]))) {
                        item.style.borderColor = '#38bdf8';
                        item.style.boxShadow = '0 0 12px rgba(56,189,248,0.5)';
                        if (badge) {
                            badge.textContent = '✓ Đang dùng';
                            badge.style.background = '#0284c7';
                            badge.style.color = '#fff';
                        }
                    } else {
                        item.style.borderColor = 'rgba(255,255,255,0.15)';
                        item.style.boxShadow = 'none';
                        if (badge) {
                            badge.textContent = 'Chọn';
                            badge.style.background = 'rgba(56,189,248,0.9)';
                            badge.style.color = '#fff';
                        }
                    }
                });
            }

            if (window.AdminNotice) {
                AdminNotice.toast('✨ Đã chọn ảnh Poster cho 3D Showcase Mobile!', 'success');
            } else {
                showNotice('✨ Đã chọn ảnh Poster cho 3D Showcase Mobile!', 'success');
            }
        },

        quickSearch(keyword) {
            const searchInput = document.getElementById('inputSearchMovieAPI');
            if (searchInput) {
                searchInput.value = keyword;
                this.searchMovieFromAPI(keyword);
            }
        },

        handleSearchInput(val) {
            clearTimeout(searchDebounceTimer);
            const query = (val || '').trim();
            if (!query) {
                this.renderTrendingSuggestions();
                return;
            }
            if (query.length < 2) return;

            const indicator = document.getElementById('searchLoadingIndicator');
            if (indicator) indicator.style.display = 'inline';

            searchDebounceTimer = setTimeout(() => {
                this.searchMovieFromAPI(query);
            }, 300);
        },

        async preloadTrending() {
            try {
                if (!cachedTrendingList || cachedTrendingList.length === 0) {
                    const res = await fetch('https://phimapi.com/danh-sach/phim-moi-cap-nhat?page=1');
                    const data = await res.json();
                    if (data.status === true && data.items?.length) {
                        cachedTrendingList = data.items;
                    }
                }
            } catch (e) {}

            try {
                if (!cachedCinemaHotList || cachedCinemaHotList.length === 0) {
                    const cRes = await fetch('/api/movies/cinema-hot', { credentials: 'same-origin' });
                    const cData = await cRes.json();
                    if (cData.success && Array.isArray(cData.items) && cData.items.length > 0) {
                        cachedCinemaHotList = cData.items;
                    }
                }
            } catch (e) {}
        },

        renderTrendingSuggestions() {
            const resultsBox = document.getElementById('apiSearchResults');
            if (!resultsBox) return;

            const hasCinema = cachedCinemaHotList && cachedCinemaHotList.length > 0;
            const hasTrending = cachedTrendingList && cachedTrendingList.length > 0;

            if (hasCinema || hasTrending) {
                resultsBox.style.display = 'flex';
                let html = '';

                if (hasCinema) {
                    html += `
                        <div style="font-size:11.5px;color:#f59e0b;font-weight:800;padding:4px 6px;display:flex;align-items:center;gap:6px;background:rgba(245,158,11,0.12);border-radius:6px;">
                            <span>🎬 ĐANG CHIẾU RẠP HOT (MOMO CINEMA):</span>
                        </div>
                    ` + cachedCinemaHotList.slice(0, 8).map(m => {
                        const poster = m.fallback_poster || m.poster || '';
                        const jsonStr = JSON.stringify({
                            name: m.name || '',
                            origin_name: m.origin_name || m.name || '',
                            slug: m.slug || '',
                            poster_url: poster,
                            year: String((m.release_date || '').split('-')[0] || '2026'),
                            quality: 'Chiếu Rạp',
                            lang: 'Vietsub Full',
                            rating: m.rating || '9.6',
                            content: m.synopsis || ''
                        });

                        return `
                            <div data-movie="${escAttr(jsonStr)}" onclick="MobileShowcaseAdmin.selectSearchMovie(this.dataset.movie)" style="display:flex;align-items:center;gap:10px;padding:7px 10px;background:rgba(245,158,11,0.08);border:1px solid rgba(245,158,11,0.25);border-radius:8px;cursor:pointer;transition:background 0.16s;" onmouseover="this.style.background='rgba(245,158,11,0.25)'" onmouseout="this.style.background='rgba(245,158,11,0.08)'">
                                <img src="${escAttr(thumbUrl(poster, 120))}" loading="lazy" decoding="async" style="width:34px;height:48px;border-radius:6px;object-fit:cover;background:#000;flex-shrink:0;">
                                <div style="flex:1;min-width:0;">
                                    <div style="color:#ffffff;font-size:12.5px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                                        <span style="background:#f59e0b;color:#000;font-size:9.5px;font-weight:900;padding:1px 4px;border-radius:3px;margin-right:4px;">RẠP</span>${m.name}
                                    </div>
                                    <div style="color:#fbbf24;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                                        ⭐ ${m.rating || '9.6'} • ${m.duration || 'Chiếu Rạp'} • ${m.genres || 'Phim Rạp'}
                                    </div>
                                </div>
                                <span style="color:#f59e0b;font-size:11.5px;font-weight:800;background:rgba(245,158,11,0.2);padding:3px 8px;border-radius:5px;flex-shrink:0;">Chọn ➔</span>
                            </div>
                        `;
                    }).join('');
                }

                if (hasTrending) {
                    html += `
                        <div style="font-size:11.5px;color:#38bdf8;font-weight:700;padding:6px 6px 2px 6px;margin-top:6px;">
                            🔥 Phim Mới Cập Nhật Online:
                        </div>
                    ` + cachedTrendingList.slice(0, 6).map(m => {
                        const poster = m.poster_url || m.thumb_url || '';
                        const fullPoster = poster.startsWith('http') ? poster : `https://phimimg.com/${poster.replace(/^\//, '')}`;
                        const jsonStr = JSON.stringify({
                            name: m.name || '',
                            origin_name: m.origin_name || '',
                            slug: m.slug || '',
                            poster_url: fullPoster,
                            year: String(m.year || '2026'),
                            quality: m.quality || 'FHD',
                            lang: m.lang || 'Vietsub Full',
                            content: m.content ? m.content.replace(/<[^>]*>/g, '').trim() : ''
                        });

                        return `
                            <div data-movie="${escAttr(jsonStr)}" onclick="MobileShowcaseAdmin.selectSearchMovie(this.dataset.movie)" style="display:flex;align-items:center;gap:10px;padding:7px 10px;background:rgba(255,255,255,0.06);border-radius:8px;cursor:pointer;transition:background 0.16s;" onmouseover="this.style.background='rgba(56,189,248,0.2)'" onmouseout="this.style.background='rgba(255,255,255,0.06)'">
                                <img src="${escAttr(thumbUrl(fullPoster, 120))}" data-original-url="${escAttr(fullPoster)}" loading="lazy" decoding="async" style="width:34px;height:48px;border-radius:6px;object-fit:cover;background:#000;flex-shrink:0;" onerror="if(this.dataset.originalUrl &amp;&amp; this.src!==this.dataset.originalUrl &amp;&amp; !this.dataset.fb){this.dataset.fb='1';this.src=this.dataset.originalUrl;}else{this.onerror=null;this.src='${FALLBACK_POSTER}';}">
                                <div style="flex:1;min-width:0;">
                                    <div style="color:#ffffff;font-size:12.5px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${m.name}</div>
                                    <div style="color:#94a3b8;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${m.origin_name || ''} • <span style="color:#38bdf8;font-weight:700;">${m.year || ''}</span></div>
                                </div>
                                <span style="color:#38bdf8;font-size:11.5px;font-weight:800;background:rgba(56,189,248,0.18);padding:3px 8px;border-radius:5px;flex-shrink:0;">Chọn ➔</span>
                            </div>
                        `;
                    }).join('');
                }

                resultsBox.innerHTML = html;
            } else {
                resultsBox.style.display = 'none';
            }
        },

        async searchMovieFromAPI(manualQuery = '') {
            const query = (manualQuery || document.getElementById('inputSearchMovieAPI')?.value || '').trim();
            const resultsBox = document.getElementById('apiSearchResults');
            const indicator = document.getElementById('searchLoadingIndicator');
            if (!query || !resultsBox) return;

            resultsBox.style.display = 'flex';
            resultsBox.innerHTML = '<div style="color:#38bdf8;font-size:12px;padding:8px;text-align:center;">⏳ Đang tìm kiếm phim (MoMo & API)...</div>';
            if (indicator) indicator.style.display = 'inline';

            try {
                let list = [];

                // Gọi backend search-admin tổng hợp (MoMo Cinema + PhimAPI + OPhim) — 100% KHÔNG BỊ CORS!
                try {
                    const res = await fetch(`/api/movies/search-admin?keyword=${encodeURIComponent(query)}`, { credentials: 'same-origin' });
                    const data = await res.json();
                    if (data.success && Array.isArray(data.items) && data.items.length > 0) {
                        list = data.items;
                    }
                } catch (e) {}

                // Fallback trực tiếp PhimAPI nếu backend bận
                if (!list.length) {
                    try {
                        const res1 = await fetch(`https://phimapi.com/v1/api/tim-kiem?keyword=${encodeURIComponent(query)}&limit=10&page=1`);
                        const data1 = await res1.json();
                        if (data1.status === 'success' && data1.data?.items?.length) {
                            list = data1.data.items;
                        }
                    } catch(e) {}
                }

                if (!list.length) {
                    resultsBox.innerHTML = '<div style="color:#94a3b8;font-size:12px;padding:8px;text-align:center;">Không tìm thấy phim phù hợp với từ khóa "' + query + '". Bạn có thể tự điền vào form bên dưới.</div>';
                    return;
                }

                resultsBox.innerHTML = `
                    <div style="font-size:11.5px;color:#38bdf8;font-weight:700;padding:2px 4px;">
                        ✨ Kết quả tìm kiếm (${list.length} phim):
                    </div>
                ` + list.slice(0, 10).map(m => {
                    const poster = m.poster_url || m.thumb_url || '';
                    const fullPoster = poster.startsWith('http') ? poster : `https://phimimg.com/${poster.replace(/^\//, '')}`;
                    const jsonStr = JSON.stringify({
                        name: m.name || '',
                        origin_name: m.origin_name || '',
                        slug: m.slug || '',
                        poster_url: fullPoster,
                        year: String(m.year || '2026'),
                        quality: m.quality || 'FHD',
                        lang: m.lang || 'Vietsub Full',
                        content: m.content ? m.content.replace(/<[^>]*>/g, '').trim() : ''
                    });

                    const isMomo = !!m.is_momo;

                    return `
                        <div data-movie="${escAttr(jsonStr)}" onclick="MobileShowcaseAdmin.selectSearchMovie(this.dataset.movie)" style="display:flex;align-items:center;gap:10px;padding:8px 12px;background:${isMomo ? 'rgba(245,158,11,0.12)' : 'rgba(255,255,255,0.06)'};border:${isMomo ? '1px solid rgba(245,158,11,0.4)' : '1px solid transparent'};border-radius:8px;cursor:pointer;transition:background 0.16s;" onmouseover="this.style.background='${isMomo ? 'rgba(245,158,11,0.25)' : 'rgba(56,189,248,0.2)'}'" onmouseout="this.style.background='${isMomo ? 'rgba(245,158,11,0.12)' : 'rgba(255,255,255,0.06)'}'">
                            <img src="${escAttr(thumbUrl(fullPoster, 120))}" data-original-url="${escAttr(fullPoster)}" loading="lazy" decoding="async" style="width:34px;height:48px;border-radius:6px;object-fit:cover;background:#000;flex-shrink:0;" onerror="if(this.dataset.originalUrl &amp;&amp; this.src!==this.dataset.originalUrl &amp;&amp; !this.dataset.fb){this.dataset.fb='1';this.src=this.dataset.originalUrl;}else{this.onerror=null;this.src='${FALLBACK_POSTER}';}">
                            <div style="flex:1;min-width:0;">
                                <div style="color:#ffffff;font-size:13px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                                    ${isMomo ? '<span style="background:#f59e0b;color:#000;font-size:10px;font-weight:900;padding:1px 5px;border-radius:3px;margin-right:5px;">PHIM RẠP</span>' : ''}${m.name}
                                </div>
                                <div style="color:${isMomo ? '#fbbf24' : '#94a3b8'};font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                                    ${m.origin_name || ''} • <span style="font-weight:700;">${m.quality || m.year || '2026'}</span> ${m.rating ? '• ⭐ ' + m.rating : ''}
                                </div>
                            </div>
                            <span style="color:${isMomo ? '#f59e0b' : '#38bdf8'};font-size:12px;font-weight:800;background:${isMomo ? 'rgba(245,158,11,0.18)' : 'rgba(56,189,248,0.18)'};padding:4px 10px;border-radius:6px;flex-shrink:0;">Chọn ➔</span>
                        </div>
                    `;
                }).join('');
            } catch (err) {
                resultsBox.innerHTML = `<div style="color:#ef4444;font-size:12px;padding:6px;">Lỗi tìm kiếm: ${err.message}</div>`;
            } finally {
                if (indicator) indicator.style.display = 'none';
            }
        },

        async selectSearchMovie(jsonStr) {
            try {
                let m;
                try { m = JSON.parse(jsonStr); } catch (_) { m = JSON.parse(String(jsonStr || '').replace(/&quot;/g, '"')); }
                if (document.getElementById('scName')) document.getElementById('scName').value = m.name || '';
                if (document.getElementById('scOriginName')) document.getElementById('scOriginName').value = m.origin_name || '';
                if (document.getElementById('scSlug')) document.getElementById('scSlug').value = m.slug || '';
                if (document.getElementById('scPoster')) document.getElementById('scPoster').value = m.poster_url || '';
                if (document.getElementById('scQuality')) document.getElementById('scQuality').value = m.quality || 'FHD';
                if (document.getElementById('scYear')) document.getElementById('scYear').value = m.year || '2026';
                if (document.getElementById('scLang')) document.getElementById('scLang').value = m.lang || 'Vietsub Full';

                const contentEl = document.getElementById('scContent');
                if (contentEl) {
                    contentEl.value = m.content || '';
                    if (!m.content) {
                        contentEl.placeholder = '⏳ Đang tự động lấy tóm tắt nội dung phim...';
                    }
                }

                this.updatePosterPreview(m.poster_url, m.name, m.year);

                const resultsBox = document.getElementById('apiSearchResults');
                if (resultsBox) resultsBox.style.display = 'none';

                showNotice(`Đã chọn phim "${m.name}". Đang tải poster & nội dung...`, 'info');

                // Load kho ảnh Poster TMDB ngay lập tức
                this.loadPostersForMovie(m.name, m.origin_name, m.slug);

                // Tự động fetch nội dung chi tiết từ API nếu chưa có hoặc cập nhật đầy đủ nhất
                if (m.slug) {
                    await this.fetchAndFillMovieDetails(m.slug);
                }
            } catch (e) {
                console.error('Lỗi parse movie json:', e);
            }
        },

        async fetchAndFillMovieDetails(slug) {
            if (!slug) return;
            const contentEl = document.getElementById('scContent');

            try {
                let detail = null;

                // 1. PhimAPI detail
                try {
                    const res = await fetch(`https://phimapi.com/phim/${encodeURIComponent(slug)}`);
                    const data = await res.json();
                    if (data.status === true && data.movie) {
                        detail = data.movie;
                    }
                } catch(e) {}

                // 2. Ophim detail fallback
                if (!detail) {
                    try {
                        const res2 = await fetch(`https://ophim1.com/phim/${encodeURIComponent(slug)}`);
                        const data2 = await res2.json();
                        if (data2.status === 'success' && data2.data?.item) {
                            detail = data2.data.item;
                        }
                    } catch(e) {}
                }

                // 3. NguonC detail fallback
                if (!detail) {
                    try {
                        const res3 = await fetch(`https://phim.nguonc.com/api/film/${encodeURIComponent(slug)}`);
                        const data3 = await res3.json();
                        if (data3.movie) {
                            detail = data3.movie;
                        }
                    } catch(e) {}
                }

                if (!detail && cachedCinemaHotList && cachedCinemaHotList.length > 0) {
                    const mFound = cachedCinemaHotList.find(it => it.slug === slug);
                    if (mFound) {
                        detail = {
                            name: mFound.name,
                            origin_name: mFound.origin_name || mFound.name,
                            slug: mFound.slug,
                            content: mFound.synopsis || '',
                            quality: 'Chiếu Rạp',
                            year: String((mFound.release_date || '').split('-')[0] || '2026'),
                            lang: 'Vietsub Full',
                            poster_url: mFound.fallback_poster || mFound.poster
                        };
                    }
                }

                if (detail) {
                    // Clean HTML tags and entities
                    let rawContent = detail.content || detail.description || '';
                    let cleanContent = rawContent
                        .replace(/<[^>]*>/g, '')
                        .replace(/&nbsp;/g, ' ')
                        .replace(/&amp;/g, '&')
                        .replace(/&quot;/g, '"')
                        .replace(/&#39;/g, "'")
                        .replace(/\s+/g, ' ')
                        .trim();

                    if (cleanContent && contentEl) {
                        contentEl.value = cleanContent;
                        contentEl.placeholder = 'Nội dung ngắn của phim...';
                    }

                    // Update extra info if available
                    if (detail.quality && document.getElementById('scQuality')) {
                        document.getElementById('scQuality').value = detail.quality;
                    }
                    if (detail.year && document.getElementById('scYear')) {
                        document.getElementById('scYear').value = String(detail.year);
                    }
                    if (detail.lang && document.getElementById('scLang')) {
                        document.getElementById('scLang').value = detail.lang;
                    }

                    // High res poster fallback — KHÔNG ghi đè nếu Admin đã tự chọn/nhập poster riêng trong modal
                    const fullPoster = detail.poster_url || detail.thumb_url;
                    const posterEl = document.getElementById('scPoster');
                    if (fullPoster && posterEl && !modalPosterDirty) {
                        const resolvedPoster = fullPoster.startsWith('http') ? fullPoster : `https://phimimg.com/${fullPoster.replace(/^\//, '')}`;
                        posterEl.value = resolvedPoster;
                        this.updatePosterPreview(resolvedPoster, detail.name, detail.year);
                    }

                    showNotice('✅ Đã tự động lấy trọn vẹn tóm tắt nội dung phim!', 'success');
                }
            } catch (err) {
                console.warn('Không thể tự động tải chi tiết phim:', err);
                if (contentEl) contentEl.placeholder = 'Nội dung ngắn của phim...';
            }
        },

        updatePosterPreview(url, name = '', year = '') {
            const wrap = document.getElementById('scPosterPreviewWrap');
            const img = document.getElementById('scPosterPreviewImg');
            const title = document.getElementById('scPosterPreviewTitle');
            const meta = document.getElementById('scPosterPreviewMeta');

            if (!wrap || !img) return;
            if (!url) {
                wrap.style.display = 'none';
                return;
            }

            img.loading = 'lazy';
            img.decoding = 'async';
            img.dataset.originalUrl = url;
            img.src = thumbUrl(url, 240);
            if (title) title.textContent = name || 'Chưa đặt tên phim';
            if (meta) meta.textContent = `Năm: ${year || '2026'} • Đã sẵn sàng lưu`;
            wrap.style.display = 'flex';
        },

        async submitForm(e) {
            if (e) e.preventDefault();
            const editIndex = parseInt(document.getElementById('scEditIndex')?.value || '-1', 10);
            const name = document.getElementById('scName')?.value.trim();
            const origin_name = document.getElementById('scOriginName')?.value.trim();
            const slug = document.getElementById('scSlug')?.value.trim();
            const poster_url = document.getElementById('scPoster')?.value.trim();
            const quality = document.getElementById('scQuality')?.value.trim() || 'FHD';
            const year = document.getElementById('scYear')?.value.trim() || '2026';
            const lang = document.getElementById('scLang')?.value.trim() || 'Vietsub Full';
            const content = document.getElementById('scContent')?.value.trim() || '';

            if (!name || !slug || !poster_url) {
                if (window.AdminNotice) {
                    AdminNotice.toast('Vui lòng điền đầy đủ Tên phim, Slug và Link Poster!', 'error');
                } else {
                    showNotice('Vui lòng điền đầy đủ Tên phim, Slug và Link Poster!', 'error');
                }
                return;
            }

            const existing = (editIndex >= 0 && editIndex < showcaseItems.length) ? showcaseItems[editIndex] : null;
            const lockEl = document.getElementById('scCustomPosterLock');
            const posterChanged = Boolean(poster_url && poster_url !== modalOriginalPosterUrl);
            const isCustomPoster = lockEl
                ? Boolean(lockEl.checked || posterChanged)
                : Boolean(posterChanged || editIndex < 0 || existing?.customPoster === true || existing?.mobile_custom_poster === true);

            const item = {
                ...(existing || {}),
                name,
                origin_name,
                slug,
                poster_url,
                thumb_url: poster_url,
                quality,
                year,
                lang,
                content,
                customPoster: isCustomPoster,
                mobile_custom_poster: isCustomPoster,
                syncedDesktopPoster: existing?.syncedDesktopPoster || ''
            };

            if (editIndex >= 0 && editIndex < showcaseItems.length) {
                showcaseItems[editIndex] = item;
            } else {
                showcaseItems.push(item);
            }

            this.closeModal();
            this.renderList(true);

            // Auto-save immediately
            const ok = await this.saveConfig(false);
            if (ok) {
                const msg = isCustomPoster
                    ? `Đã lưu phim "${name}" kèm poster dọc riêng Mobile (được bảo vệ khi đồng bộ)!`
                    : `Đã cập nhật phim "${name}" vào 3D Showcase Mobile thành công!`;
                if (window.AdminNotice) {
                    AdminNotice.toast(msg, 'success');
                } else {
                    showNotice(msg, 'success');
                }
            }
        },

        async saveConfig(isSilent = false) {
            if (isSaving) {
                pendingSaveAfterCurrent = true;
                return false;
            }
            const btn = document.getElementById('btnSave3DShowcase');
            const token = getAdminToken();

            try {
                isSaving = true;
                if (btn && !isSilent) {
                    btn.disabled = true;
                    btn.innerHTML = '<i data-lucide="loader-2" class="animate-spin"></i> Đang lưu...';
                    renderIcons(btn);
                }

                const headers = { 'Content-Type': 'application/json' };
                if (token) headers['Authorization'] = `Bearer ${token}`;

                const res = await fetch('/api/settings/mobile-3d-showcase', {
                    method: 'PUT',
                    credentials: 'same-origin',
                    headers,
                    body: JSON.stringify({ items: showcaseItems })
                });

                const data = await res.json();
                if (data.success) {
                    if (Array.isArray(data.data)) {
                        showcaseItems = data.data;
                        this.renderList(true);
                    }
                    const pill = document.getElementById('mobileSyncStatusPill');
                    const pillText = document.getElementById('mobileSyncStatusText');
                    if (pill && pillText) {
                        const nowStr = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
                        const customCount = showcaseItems.filter(it => it && (it.customPoster === true || it.mobile_custom_poster === true)).length;
                        pillText.textContent = customCount > 0
                            ? `Đã lưu cấu hình Mobile (${customCount} poster riêng) · ${nowStr}`
                            : `Đã lưu cấu hình Mobile · ${nowStr}`;
                        pill.style.display = 'inline-flex';
                        renderIcons(pill);
                    }
                    if (window.AdminNotice) {
                        AdminNotice.toast(isSilent ? 'Đã lưu thay đổi vào hệ thống' : 'Đã lưu cấu hình Showcase 3D Mobile thành công!', 'success');
                    } else {
                        showNotice(isSilent ? 'Đã lưu thay đổi vào hệ thống' : 'Đã lưu cấu hình Showcase 3D Mobile thành công!', 'success');
                    }
                    return true;
                } else {
                    const errMsg = data.message || 'Thao tác thất bại';
                    if (window.AdminNotice) {
                        AdminNotice.toast(`❌ Lỗi khi lưu: ${errMsg}`, 'error');
                    } else {
                        showNotice(`❌ Lỗi khi lưu: ${errMsg}`, 'error');
                    }
                    return false;
                }
            } catch (err) {
                showNotice(!isSilent ? ('❌ Lỗi kết nối: ' + err.message) : 'Lỗi kết nối máy chủ', 'error');
                return false;
            } finally {
                isSaving = false;
                if (btn) {
                    btn.disabled = false;
                    btn.innerHTML = '<i data-lucide="save"></i> Lưu Cấu Hình 3D Mobile';
                    renderIcons(btn);
                }
                if (pendingSaveAfterCurrent) {
                    pendingSaveAfterCurrent = false;
                    setTimeout(() => this.saveConfig(true), 50);
                }
            }
        }
    };

    window.MobileShowcaseAdmin = MobileShowcaseAdmin;

    // Standalone fallback only when admin-core shell is NOT running (container guard still prevents double boot)
    const fallbackBoot = () => {
        if (window.__aphimAdminShellInit || (window.AdminCore && typeof window.AdminCore.initCurrentAdminPage === 'function')) return;
        if (document.getElementById('mobileShowcaseList')) {
            MobileShowcaseAdmin.init();
        }
    };
    const scheduleFallbackBoot = () => setTimeout(fallbackBoot, 0);
    if (document.readyState === 'loading' || (document.readyState !== 'complete' && document.currentScript && document.currentScript.defer)) {
        document.addEventListener('DOMContentLoaded', scheduleFallbackBoot, { once: true });
    } else {
        scheduleFallbackBoot();
    }
})();
