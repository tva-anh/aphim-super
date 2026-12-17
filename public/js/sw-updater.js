/**
 * sw-updater.js — Phát hiện cập nhật mới và thông báo người dùng
 * Nhỏ gọn, không phụ thuộc thư viện nào.
 */
(function () {
    if (!('serviceWorker' in navigator)) return;

    // ── Đăng ký Service Worker ────────────────────────
    navigator.serviceWorker.register('/service-worker.js')
        .then(registration => {
            // Kiểm tra cập nhật định kỳ (mỗi 3 phút)
            setInterval(() => registration.update(), 3 * 60 * 1000);

            // Lắng nghe khi có SW mới đang chờ kích hoạt
            registration.addEventListener('updatefound', () => {
                const newWorker = registration.installing;
                if (!newWorker) return;

                newWorker.addEventListener('statechange', () => {
                    if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                        // Có bản mới → Hiện thông báo
                        showUpdateToast(newWorker);
                    }
                });
            });
        })
        .catch(err => console.warn('[SW Updater] Lỗi đăng ký:', err));

    // Lắng nghe reload sau khi SW mới kiểm soát trang (chỉ reload khi cập nhật bản mới, tránh reload nháy màn hình ở lần truy cập đầu tiên)
    let refreshing = false;
    const isControlled = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (isControlled && !refreshing) {
            refreshing = true;
            window.location.reload();
        }
    });

    // ── Hiện toast thông báo cập nhật (styled by /css/toast-system.css) ──
    function showUpdateToast(newWorker) {
        // Không tạo 2 lần
        if (document.getElementById('sw-update-toast')) return;

        const updateIconSvg = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/></svg>';
        const closeIconSvg = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';

        const toast = document.createElement('div');
        toast.id = 'sw-update-toast';
        toast.className = 'sw-update-toast';
        toast.setAttribute('role', 'status');
        toast.innerHTML = `
            <span class="sw-icon" aria-hidden="true">${updateIconSvg}</span>
            <div class="sw-text">
                <strong>Phiên bản mới đã có</strong>
                <span>Giao diện vừa được cập nhật</span>
            </div>
            <button type="button" class="sw-reload-btn" id="sw-reload">Tải lại</button>
            <button type="button" class="sw-dismiss-btn" id="sw-dismiss" aria-label="Đóng thông báo">${closeIconSvg}</button>
        `;
        document.body.appendChild(toast);

        const dismiss = () => {
            if (!toast.parentElement) return;
            toast.classList.remove('show');
            toast.classList.add('is-leaving');
            setTimeout(() => {
                if (toast.parentElement) toast.remove();
            }, 300);
        };

        // Animate vào
        requestAnimationFrame(() => requestAnimationFrame(() => toast.classList.add('show')));

        // Nút tải lại
        const reloadBtn = document.getElementById('sw-reload');
        if (reloadBtn) {
            reloadBtn.addEventListener('click', () => {
                newWorker.postMessage({ type: 'SKIP_WAITING' });
            });
        }

        // Nút bỏ qua
        const dismissBtn = document.getElementById('sw-dismiss');
        if (dismissBtn) {
            dismissBtn.addEventListener('click', dismiss);
        }

        // Tự ẩn sau 15 giây nếu không thao tác
        setTimeout(() => {
            if (document.getElementById('sw-update-toast')) dismiss();
        }, 15000);
    }
})();
