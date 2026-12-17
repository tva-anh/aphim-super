/**
 * APhim Super Enterprise — Admin Web Notification & Broadcast Studio Controller
 * 1-Click 9-Template Gallery • Live Multi-Viewport Preview • Full CRUD • PJAX Safe
 */
(function () {
  'use strict';

  const API_BASE = '/api/admin/web-notifications';

  const TYPE_META = {
    tv_app: {
      label: 'App Smart TV',
      defaultBadge: 'APP SMART TV',
      icon: 'tv',
      lightBg: '#e0f2fe',
      lightText: '#0369a1',
      lightBorder: '#7dd3fc',
      darkBg: 'rgba(14, 165, 233, 0.2)',
      darkText: '#7dd3fc',
      darkBorder: 'rgba(56, 189, 248, 0.38)'
    },
    app_update: {
      label: 'Bản Cập Nhật',
      defaultBadge: 'BẢN CẬP NHẬT',
      icon: 'download',
      lightBg: '#f3e8ff',
      lightText: '#6d28d9',
      lightBorder: '#d8b4fe',
      darkBg: 'rgba(139, 92, 246, 0.22)',
      darkText: '#c4b5fd',
      darkBorder: 'rgba(167, 139, 250, 0.38)'
    },
    movie: {
      label: 'Phim Mới',
      defaultBadge: 'PHIM MỚI',
      icon: 'film',
      lightBg: '#ffe4e6',
      lightText: '#be123c',
      lightBorder: '#fda4af',
      darkBg: 'rgba(244, 63, 94, 0.22)',
      darkText: '#fda4af',
      darkBorder: 'rgba(251, 113, 133, 0.38)'
    },
    vip: {
      label: 'Ưu Đãi VIP',
      defaultBadge: 'ƯU ĐÃI VIP',
      icon: 'crown',
      lightBg: '#fef3c7',
      lightText: '#b45309',
      lightBorder: '#fcd34d',
      darkBg: 'rgba(245, 158, 11, 0.22)',
      darkText: '#fcd34d',
      darkBorder: 'rgba(251, 191, 36, 0.38)'
    },
    shop: {
      label: 'Cửa Hàng',
      defaultBadge: 'CỬA HÀNG',
      icon: 'shopping-bag',
      lightBg: '#fce7f3',
      lightText: '#be185d',
      lightBorder: '#f9a8d4',
      darkBg: 'rgba(236, 72, 153, 0.22)',
      darkText: '#f9a8d4',
      darkBorder: 'rgba(244, 114, 182, 0.38)'
    },
    community: {
      label: 'Cộng Đồng',
      defaultBadge: 'CỘNG ĐỒNG',
      icon: 'message-circle',
      lightBg: '#e0f2fe',
      lightText: '#0284c7',
      lightBorder: '#7dd3fc',
      darkBg: 'rgba(56, 189, 248, 0.22)',
      darkText: '#7dd3fc',
      darkBorder: 'rgba(56, 189, 248, 0.38)'
    },
    coin: {
      label: 'Xu & Quà',
      defaultBadge: 'XU & QUÀ',
      icon: 'coins',
      lightBg: '#ffedd5',
      lightText: '#c2410c',
      lightBorder: '#fdba74',
      darkBg: 'rgba(249, 115, 22, 0.22)',
      darkText: '#fdba74',
      darkBorder: 'rgba(251, 146, 60, 0.38)'
    },
    system: {
      label: 'Hệ Thống',
      defaultBadge: 'HỆ THỐNG',
      icon: 'settings',
      lightBg: '#eef2ff',
      lightText: '#4338ca',
      lightBorder: '#c7d2fe',
      darkBg: 'rgba(99, 102, 241, 0.22)',
      darkText: '#a5b4fc',
      darkBorder: 'rgba(129, 140, 248, 0.38)'
    }
  };

  const AUDIENCE_META = {
    public: { label: 'Công khai (Khách chưa ĐN + Thành viên)', short: 'Công khai · Khách + TV', chip: 'Công khai', icon: 'globe', cls: 'public' },
    guest: { label: 'Chỉ Khách chưa đăng nhập', short: 'Chỉ Khách chưa ĐN', chip: 'Chỉ Khách', icon: 'user-plus', cls: 'guest' },
    all: { label: 'Thành viên đã đăng nhập', short: 'Thành viên', chip: 'Thành viên', icon: 'users', cls: 'member' },
    vip: { label: 'Chỉ Thành viên VIP', short: 'Chỉ VIP', chip: 'Chỉ VIP', icon: 'crown', cls: 'vip' },
    free: { label: 'Chỉ Tài khoản thường (Free)', short: 'Tài khoản Free', chip: 'Free', icon: 'user', cls: 'free' },
    specific_users: { label: 'Gửi riêng theo User ID', short: 'Gửi riêng', chip: 'Gửi riêng', icon: 'user-check', cls: 'specific' }
  };

  // 10 Curated 1-Click Vietnamese Templates (aligned 1:1 with backend WEB_NOTIFICATION_TEMPLATES keys)
  const FALLBACK_TEMPLATES = [
    {
      key: 'smart_tv_launch',
      name: 'Ra mắt / Cập nhật App Smart TV',
      description: 'Giới thiệu ứng dụng APhim TV 4K công khai cho cả Khách & Thành viên, đồng bộ Chuông TV.',
      type: 'tv_app',
      badge_label: 'APP SMART TV',
      title: 'APhim TV đã có mặt trên Smart TV & Android TV!',
      message: 'Xem phim 4K mượt mà trên màn hình lớn, đăng nhập 1 chạm bằng mã QR và ưu tiên Vietsub siêu nhanh.',
      detail: 'Trải nghiệm ứng dụng APhim TV chính thức dành cho Android TV, Google TV, TV Box và trình duyệt Smart TV. Hỗ trợ điều khiển Remote 10-foot, tự động ưu tiên máy chủ Vietsub tốc độ cao và đồng bộ lịch sử xem tức thì qua mã QR.',
      link: '/tai-app',
      cta_label: 'Tải App TV Ngay',
      target_audience: 'public',
      is_pinned: true,
      show_toast: true,
      sync_to_tv: true
    },
    {
      key: 'app_version_update',
      name: 'Cập nhật phiên bản Web/App mới',
      description: 'Thông báo tính năng mới, tối ưu tốc độ phát phim & sửa lỗi.',
      type: 'app_update',
      badge_label: 'BẢN CẬP NHẬT',
      title: 'Nâng cấp phiên bản mới — Tải phim nhanh gấp đôi!',
      message: 'Tối ưu trình phát HLS, giao diện mới sắc nét trên Mobile & Smart TV cùng hàng loạt cải tiến mượt mà.',
      detail: 'Bản cập nhật mới đã chính thức triển khai trên toàn hệ thống APhim: tăng tốc khởi phát video HLS, tối ưu hóa phụ đề Vietsub rõ nét, làm mới giao diện di động & Smart TV và vá nhiều lỗi ổn định.',
      link: '/tai-app',
      cta_label: 'Khám Phá Ngay',
      target_audience: 'public',
      is_pinned: false,
      show_toast: false,
      sync_to_tv: true
    },
    {
      key: 'new_movie_4k',
      name: 'Phim Bom Tấn / Tập Mới 4K',
      description: 'Quảng bá phim chiếu rạp, bom tấn hoặc tập mới Vietsub/Thuyết minh.',
      type: 'movie',
      badge_label: 'PHIM MỚI',
      title: 'Đã cập nhật tập mới bản 4K Vietsub siêu nét!',
      message: 'Siêu phẩm hot nhất tuần đã lên sóng đầy đủ Vietsub + Thuyết minh tốc độ cao, xem ngay không quảng cáo.',
      detail: 'Tập mới nhất bản đẹp 4K/FHD đã sẵn sàng trên hệ thống máy chủ tốc độ cao của APhim. Nhấn nút bên dưới để thưởng thức ngay cùng phụ đề Vietsub chuẩn xác.',
      link: '/phim/',
      cta_label: 'Xem Phim Ngay',
      target_audience: 'public',
      is_pinned: false,
      show_toast: false,
      sync_to_tv: false
    },
    {
      key: 'vip_promo',
      name: 'Ưu Đãi / Khuyến Mãi Gói VIP',
      description: 'Khuyến mãi nâng cấp VIP, tặng ngày xem hoặc ưu đãi nạp Xu.',
      type: 'vip',
      badge_label: 'ƯU ĐÃI VIP',
      title: 'Ưu đãi nâng cấp gói VIP 4K — Tặng thêm ngày xem!',
      message: 'Mở khóa kho phim 4K UltraHD, máy chủ VIP riêng không giật lag và khung avatar độc quyền với giá siêu tốt.',
      detail: 'Chương trình ưu đãi đặc biệt dành cho thành viên APhim: nâng cấp gói VIP hôm nay để nhận ngay quyền lợi xem phim 4K không giới hạn, tốc độ đường truyền ưu tiên trên cả Web, Mobile và Smart TV.',
      link: '/mua-vip',
      cta_label: 'Nâng Cấp VIP',
      target_audience: 'public',
      is_pinned: true,
      show_toast: false,
      sync_to_tv: false
    },
    {
      key: 'shop_new_items',
      name: 'Vật Phẩm Cửa Hàng / Khung Avatar Mới',
      description: 'Ra mắt khung viền Avatar, danh hiệu hoặc vật phẩm đổi bằng Xu (dành cho Thành viên).',
      type: 'shop',
      badge_label: 'CỬA HÀNG',
      title: 'Bộ sưu tập Khung Avatar giới hạn vừa mở bán!',
      message: 'Dùng Xu điểm danh để đổi ngay khung avatar hiệu ứng đặc biệt và nổi bật trong phòng chat cộng đồng.',
      detail: 'Cửa hàng vật phẩm APhim vừa cập nhật loạt khung avatar phiên bản mới cực chất. Bạn có thể dùng Xu tích lũy từ điểm danh hằng ngày hoặc nhiệm vụ xem phim để sở hữu miễn phí.',
      link: '/profile?tab=shop',
      cta_label: 'Xem Cửa Hàng',
      target_audience: 'all',
      is_pinned: false,
      show_toast: false,
      sync_to_tv: false
    },
    {
      key: 'telegram_community',
      name: 'Nhóm Cộng Đồng Telegram APhim',
      description: 'Mời thành viên & khách vào nhóm Telegram cập nhật phim hot & nhận link dự phòng.',
      type: 'community',
      badge_label: 'CỘNG ĐỒNG',
      title: 'Tham Gia Nhóm Telegram Chính Thức APhim!',
      message: 'Cập nhật phim mới mỗi ngày, nhận tên miền dự phòng tức thì khi bị chặn và gửi yêu cầu phim 4K trực tiếp.',
      detail: 'Tham gia cộng đồng Telegram chính thức của APhim để cập nhật lịch chiếu phim mới sớm nhất, nhận link truy cập dự phòng 24/7 khi nhà mạng chặn và yêu cầu phim 4K / Vietsub trực tiếp với đội ngũ quản trị.',
      link: 'https://t.me/+VsCfrulXuXw1NTE9',
      cta_label: 'Vào Nhóm Telegram',
      target_audience: 'public',
      is_pinned: false,
      show_toast: false,
      sync_to_tv: false
    },
    {
      key: 'coin_checkin_event',
      name: 'Sự Kiện Điểm Danh / Tặng Xu',
      description: 'Nhắc thành viên đã đăng nhập điểm danh hằng ngày, làm nhiệm vụ săn Xu & XP.',
      type: 'coin',
      badge_label: 'XU & QUÀ',
      title: 'Sự kiện Điểm Danh 7 Ngày — Nhân đôi thưởng Xu!',
      message: 'Hoàn thành nhiệm vụ xem phim và điểm danh mỗi ngày để nhận thêm Xu đổi gói VIP và khung avatar.',
      detail: 'Đừng quên điểm danh hằng ngày trong trang cá nhân để tích lũy chuỗi thưởng Xu & XP cực lớn. Hoàn thành nhiệm vụ xem phim mỗi ngày để mở khóa thêm nhiều phần quà hấp dẫn.',
      link: '/profile?tab=quests',
      cta_label: 'Nhận Quà Ngay',
      target_audience: 'all',
      is_pinned: false,
      show_toast: false,
      sync_to_tv: false
    },
    {
      key: 'system_maintenance',
      name: 'Bảo Trì / Nâng Cấp Hệ Thống',
      description: 'Thông báo công khai lịch bảo trì máy chủ, nâng cấp CDN cho mọi người xem.',
      type: 'system',
      badge_label: 'HỆ THỐNG',
      title: 'Thông báo nâng cấp hạ tầng máy chủ APhim',
      message: 'Hệ thống sẽ bảo trì nhanh trong ít phút để tăng tốc độ truyền tải video. Rất mong bạn thông cảm!',
      detail: 'Đội ngũ kỹ thuật APhim tiến hành nâng cấp máy chủ phát phim nhằm mang lại trải nghiệm xem mượt mà và ổn định hơn vào khung giờ cao điểm. Quá trình nâng cấp sẽ hoàn tất nhanh chóng.',
      link: '/',
      cta_label: 'Xem Chi Tiết',
      target_audience: 'public',
      is_pinned: false,
      show_toast: true,
      sync_to_tv: false
    },
    {
      key: 'backup_domain',
      name: 'Thông Báo Link Dự Phòng',
      description: 'Hướng dẫn lưu link dự phòng qua Telegram khi nhà mạng chặn truy cập.',
      type: 'system',
      badge_label: 'HỆ THỐNG',
      title: 'Lưu ngay tên miền dự phòng khi nhà mạng chặn!',
      message: 'Theo dõi kênh Telegram APhim để luôn có link truy cập mới nhất và không bỏ lỡ tập phim yêu thích.',
      detail: 'Để tránh gián đoạn khi một số nhà mạng hạn chế truy cập, bạn hãy lưu lại kênh Telegram chính thức của APhim để nhận link dự phòng hoạt động ổn định 24/7 trên mọi thiết bị.',
      link: 'https://t.me/+VsCfrulXuXw1NTE9',
      cta_label: 'Lưu Link Dự Phòng',
      target_audience: 'public',
      is_pinned: true,
      show_toast: false,
      sync_to_tv: false
    },
    {
      key: 'guest_welcome_signup',
      name: 'Mời Khách Đăng Ký Nhận Quà Tân Thủ',
      description: 'Chỉ hiển thị riêng cho Khách chưa đăng nhập — kêu gọi tạo tài khoản miễn phí.',
      type: 'vip',
      badge_label: 'QUÀ TÂN THỦ',
      title: 'Đăng ký tài khoản miễn phí nhận quà tân thủ & lưu lịch sử phim!',
      message: 'Tạo tài khoản APhim trong 10 giây để đồng bộ lịch sử xem trên Smart TV, điểm danh nhận Xu & mở khung Avatar.',
      detail: 'Đăng ký tài khoản APhim hoàn toàn miễn phí để mở khóa trọn bộ tiện ích:\n• Tự động lưu lịch sử xem, tủ phim yêu thích và đồng bộ mượt mà giữa điện thoại, máy tính và Smart TV.\n• Điểm danh hằng ngày nhận Xu thưởng đổi khung Avatar & ưu đãi gói VIP.',
      link: '/tai-app',
      cta_label: 'Khám Phá Quyền Lợi',
      target_audience: 'guest',
      is_pinned: true,
      show_toast: false,
      sync_to_tv: false
    }
  ];

  const state = {
    initialized: false,
    eventsAbort: null,
    items: [],
    templates: FALLBACK_TEMPLATES.slice(),
    stats: { total: 0, active: 0, pinned: 0, scheduled: 0, expired: 0, disabled: 0 },
    filterStatus: 'all',
    filterType: 'all',
    filterAudience: 'all_audiences',
    searchQuery: '',
    previewMode: 'bell',   // 'bell' | 'profile' | 'mobile'
    previewTheme: 'light', // 'light' | 'dark'
    activeTemplateKey: '',
    editingId: '',
    isSubmitting: false,
    searchTimer: null
  };

  function getCore() {
    return window.AdminCore || {};
  }

  function esc(str) {
    const core = getCore();
    if (typeof core.sanitize === 'function') return core.sanitize(str);
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function toast(msg, type) {
    const core = getCore();
    if (typeof core.showToast === 'function') {
      core.showToast(msg, type || 'info');
    } else if (window.AdminUI && typeof window.AdminUI.toast === 'function') {
      window.AdminUI.toast(msg, type || 'info');
    }
  }

  function renderIcons(root) {
    const core = getCore();
    if (typeof core.renderScopedIcons === 'function') {
      core.renderScopedIcons(root);
      return;
    }
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      try {
        window.lucide.createIcons(root ? { root } : undefined);
      } catch (_) {}
    }
  }

  function getToken() {
    const core = getCore();
    if (typeof core.getToken === 'function') return core.getToken();
    try {
      return localStorage.getItem('aphim_admin_token') ||
        sessionStorage.getItem('aphim_admin_token') ||
        localStorage.getItem('cinestream_admin_token') || '';
    } catch (_) {
      return '';
    }
  }

  function fmtNum(n) {
    return new Intl.NumberFormat('vi-VN').format(Number(n) || 0);
  }

  function fmtDateTime(val) {
    if (!val) return '';
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function fmtRelTime(val) {
    if (!val) return 'Vừa xong';
    const d = new Date(val);
    const ts = d.getTime();
    if (Number.isNaN(ts)) return 'Vừa xong';
    const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diff < 45) return 'Vừa xong';
    if (diff < 3600) return `${Math.floor(diff / 60)} phút trước`;
    if (diff < 86400) return `${Math.floor(diff / 3600)} giờ trước`;
    const days = Math.floor(diff / 86400);
    if (days < 30) return `${days} ngày trước`;
    return fmtDateTime(val);
  }

  function toDatetimeLocalValue(val) {
    if (!val) return '';
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function validateSafeLink(raw) {
    const val = String(raw || '').trim();
    if (!val) return { valid: true, normalized: '' };
    if (/^(javascript|data|vbscript|file):/i.test(val)) {
      return { valid: false, error: 'Liên kết không an toàn (không chấp nhận javascript:, data:).' };
    }
    if (val.startsWith('//')) {
      return { valid: false, error: 'Đường dẫn nội bộ không được bắt đầu bằng "//".' };
    }
    if (val.startsWith('/')) {
      return { valid: true, normalized: val };
    }
    if (/^https:\/\/[^\s]+$/i.test(val)) {
      return { valid: true, normalized: val };
    }
    return { valid: false, error: 'Liên kết phải bắt đầu bằng "/" (nội bộ) hoặc "https://".' };
  }

  function parseUserIds(raw) {
    const s = String(raw || '').trim();
    if (!s) return [];
    const seen = new Set();
    const out = [];
    s.split(/[\s,;]+/).forEach((part) => {
      const clean = part.trim();
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        out.push(clean);
      }
    });
    return out;
  }

  function normalizeType(t) {
    const k = String(t || 'system').trim().toLowerCase();
    return TYPE_META[k] ? k : 'system';
  }

  function getTypeMeta(t) {
    return TYPE_META[normalizeType(t)] || TYPE_META.system;
  }

  function getItemId(item) {
    return String(item?.id || item?._id || '').trim();
  }

  function getItemStatus(item) {
    if (!item || item.is_active === false) return 'disabled';
    const now = Date.now();
    const startsTs = item.starts_at ? new Date(item.starts_at).getTime() : 0;
    const expiresTs = item.expires_at ? new Date(item.expires_at).getTime() : 0;
    if (startsTs && !Number.isNaN(startsTs) && startsTs > now) return 'scheduled';
    if (expiresTs && !Number.isNaN(expiresTs) && expiresTs <= now) return 'expired';
    return 'active';
  }

  function getStatusLabel(status) {
    switch (status) {
      case 'active': return 'Đang chạy';
      case 'scheduled': return 'Hẹn giờ';
      case 'expired': return 'Hết hạn';
      default: return 'Đã tắt';
    }
  }

  function normalizeTemplates(serverTemplates) {
    if (!Array.isArray(serverTemplates) || serverTemplates.length === 0) {
      return FALLBACK_TEMPLATES.slice();
    }
    const merged = [];
    const seen = new Set();

    serverTemplates.forEach((raw, idx) => {
      if (!raw || typeof raw !== 'object') return;
      const key = String(raw.key || raw.template_key || raw.id || `tpl_${idx}`).trim();
      const fb = FALLBACK_TEMPLATES.find((f) => f.key === key) || {};
      const type = normalizeType(raw.type || fb.type || 'system');
      const tm = getTypeMeta(type);
      const item = {
        key,
        name: String(raw.name || raw.label || fb.name || raw.title || `Mẫu #${idx + 1}`).trim(),
        description: String(raw.description || raw.summary || fb.description || raw.message || '').trim(),
        type,
        badge_label: String(raw.badge_label || raw.badgeLabel || fb.badge_label || tm.defaultBadge).trim(),
        title: String(raw.title || fb.title || '').trim(),
        message: String(raw.message || fb.message || '').trim(),
        detail: String(raw.detail || fb.detail || '').trim(),
        link: String(raw.link !== undefined ? raw.link : (fb.link || '')).trim(),
        cta_label: String(raw.cta_label || raw.ctaLabel || fb.cta_label || '').trim(),
        target_audience: AUDIENCE_META[raw.target_audience] ? raw.target_audience : (fb.target_audience || 'public'),
        is_pinned: raw.is_pinned !== undefined ? !!raw.is_pinned : !!fb.is_pinned,
        show_toast: raw.show_toast !== undefined ? !!raw.show_toast : !!fb.show_toast,
        sync_to_tv: raw.sync_to_tv !== undefined ? !!raw.sync_to_tv : !!fb.sync_to_tv
      };
      seen.add(key);
      merged.push(item);
    });

    // If backend returned fewer than all local curated templates, append missing presets cleanly
    if (merged.length < FALLBACK_TEMPLATES.length) {
      FALLBACK_TEMPLATES.forEach((fb) => {
        if (!seen.has(fb.key)) {
          seen.add(fb.key);
          merged.push(Object.assign({}, fb));
        }
      });
    }
    return merged;
  }

  async function apiRequest(subPath, opts) {
    const options = opts || {};
    const method = (options.method || 'GET').toUpperCase();
    const headers = Object.assign({ 'Accept': 'application/json' }, options.headers || {});
    const token = getToken();
    if (token) headers['Authorization'] = 'Bearer ' + token;
    if (options.body !== undefined && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    const fetchOpts = {
      method,
      headers,
      credentials: 'same-origin'
    };
    if (options.body !== undefined) {
      fetchOpts.body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
    }
    if (method === 'GET' && !options.noAbort) {
      const core = getCore();
      const sig = typeof core.getPageSignal === 'function' ? core.getPageSignal() : undefined;
      if (sig) fetchOpts.signal = sig;
    }

    const res = await fetch(API_BASE + (subPath || ''), fetchOpts);
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  // ─── COMPOSER FORM HELPERS ──────────────────────────────────────────────────

  function getFormValues() {
    const type = normalizeType(document.getElementById('wnFieldType')?.value || 'system');
    const tm = getTypeMeta(type);
    const badgeRaw = (document.getElementById('wnInputBadge')?.value || '').trim();
    const title = (document.getElementById('wnInputTitle')?.value || '').trim();
    const message = (document.getElementById('wnInputMessage')?.value || '').trim();
    const detail = (document.getElementById('wnInputDetail')?.value || '').trim();
    const link = (document.getElementById('wnInputLink')?.value || '').trim();
    const cta_label = (document.getElementById('wnInputCta')?.value || '').trim();
    const target_audience = document.getElementById('wnFieldAudience')?.value || 'public';
    const target_user_ids = target_audience === 'specific_users'
      ? parseUserIds(document.getElementById('wnInputTargetUserIds')?.value || '')
      : [];
    const is_active = !!document.getElementById('wnChkActive')?.checked;
    const is_pinned = !!document.getElementById('wnChkPinned')?.checked;
    const show_toast = !!document.getElementById('wnChkToast')?.checked;
    const sync_to_tv = !!document.getElementById('wnChkSyncTv')?.checked;
    const startsLocal = (document.getElementById('wnInputStartsAt')?.value || '').trim();
    const expiresLocal = (document.getElementById('wnInputExpiresAt')?.value || '').trim();
    const template_key = (document.getElementById('wnFieldTemplateKey')?.value || '').trim();

    let starts_at = null;
    if (startsLocal) {
      const d = new Date(startsLocal);
      if (!Number.isNaN(d.getTime())) starts_at = d.toISOString();
    }
    let expires_at = null;
    if (expiresLocal) {
      const d = new Date(expiresLocal);
      if (!Number.isNaN(d.getTime())) expires_at = d.toISOString();
    }

    return {
      type,
      badge_label: badgeRaw || tm.defaultBadge,
      raw_badge_label: badgeRaw,
      title,
      message,
      detail,
      link,
      cta_label,
      target_audience,
      target_user_ids,
      is_active,
      is_pinned,
      show_toast,
      sync_to_tv,
      starts_at,
      expires_at,
      template_key
    };
  }

  function updateCountersAndValidation() {
    const pairs = [
      { input: 'wnInputTitle', counter: 'wnCounterTitle', max: 140 },
      { input: 'wnInputBadge', counter: 'wnCounterBadge', max: 24 },
      { input: 'wnInputMessage', counter: 'wnCounterMessage', max: 320 },
      { input: 'wnInputDetail', counter: 'wnCounterDetail', max: 2500 },
      { input: 'wnInputCta', counter: 'wnCounterCta', max: 40 }
    ];
    pairs.forEach(({ input, counter, max }) => {
      const inp = document.getElementById(input);
      const cnt = document.getElementById(counter);
      if (!inp || !cnt) return;
      const len = inp.value.length;
      cnt.textContent = `${len} / ${max}`;
      cnt.classList.toggle('is-warn', len >= max * 0.85 && len <= max);
      cnt.classList.toggle('is-over', len > max);
    });

    const targetIdsInp = document.getElementById('wnInputTargetUserIds');
    const targetIdsCnt = document.getElementById('wnTargetUsersCount');
    if (targetIdsInp && targetIdsCnt) {
      const ids = parseUserIds(targetIdsInp.value);
      targetIdsCnt.textContent = `${ids.length} User ID`;
    }

    const linkInp = document.getElementById('wnInputLink');
    const linkErr = document.getElementById('wnLinkError');
    if (linkInp && linkErr) {
      const check = validateSafeLink(linkInp.value);
      if (!check.valid) {
        linkErr.textContent = check.error;
        linkErr.style.display = 'block';
      } else {
        linkErr.textContent = '';
        linkErr.style.display = 'none';
      }
    }

    // Sync toggle card active styles
    const togglePairs = [
      ['wnChkPinned', 'wnToggleCardPin'],
      ['wnChkToast', 'wnToggleCardToast'],
      ['wnChkSyncTv', 'wnToggleCardTv']
    ];
    togglePairs.forEach(([chkId, cardId]) => {
      const chk = document.getElementById(chkId);
      const card = document.getElementById(cardId);
      if (chk && card) card.classList.toggle('is-checked', !!chk.checked);
    });

    const activeChk = document.getElementById('wnChkActive');
    const activeLbl = document.getElementById('wnActiveStateLabel');
    if (activeChk && activeLbl) {
      activeLbl.textContent = activeChk.checked
        ? 'Kích hoạt hiển thị ngay sau khi lưu'
        : 'Lưu ở trạng thái Tạm tắt (bản nháp)';
    }
  }

  function setSelectedType(typeKey) {
    const norm = normalizeType(typeKey);
    const hidden = document.getElementById('wnFieldType');
    if (hidden) hidden.value = norm;
    document.querySelectorAll('#wnTypePills .wn-type-pill').forEach((btn) => {
      const isMatch = btn.getAttribute('data-type') === norm;
      btn.classList.toggle('is-active', isMatch);
      btn.setAttribute('aria-checked', String(isMatch));
    });
    const badgeInput = document.getElementById('wnInputBadge');
    if (badgeInput) {
      badgeInput.placeholder = `VD: ${getTypeMeta(norm).defaultBadge} (để trống lấy mặc định)`;
    }
  }

  function setSelectedAudience(audKey) {
    const norm = AUDIENCE_META[audKey] ? audKey : 'public';
    const hidden = document.getElementById('wnFieldAudience');
    if (hidden) hidden.value = norm;
    document.querySelectorAll('#wnAudiencePills .wn-audience-btn').forEach((btn) => {
      const isMatch = btn.getAttribute('data-audience') === norm;
      btn.classList.toggle('is-active', isMatch);
      btn.setAttribute('aria-checked', String(isMatch));
    });
    const specificBox = document.getElementById('wnSpecificUsersBox');
    if (specificBox) {
      specificBox.classList.toggle('is-visible', norm === 'specific_users');
    }
  }

  function updateEditModeUI() {
    const isEdit = !!state.editingId;
    const heading = document.getElementById('wnComposerHeading');
    const banner = document.getElementById('wnEditModeBanner');
    const idLabel = document.getElementById('wnEditingIdLabel');
    const cancelTop = document.getElementById('wnBtnCancelEditTop');
    const submitBtn = document.getElementById('wnBtnSubmit');
    const submitTxt = document.getElementById('wnSubmitBtnText');
    const resetTxt = document.getElementById('wnResetBtnText');

    if (heading) heading.textContent = isEdit ? 'Chỉnh Sửa Thông Báo' : 'Soạn Thông Báo Mới';
    if (banner) banner.classList.toggle('is-visible', isEdit);
    if (idLabel) idLabel.textContent = state.editingId || '';
    if (cancelTop) cancelTop.style.display = isEdit ? 'inline-flex' : 'none';
    if (submitBtn) {
      submitBtn.classList.toggle('wn-btn-amber', isEdit);
      submitBtn.classList.toggle('wn-btn-primary', !isEdit);
    }
    if (submitTxt) submitTxt.textContent = isEdit ? 'Lưu Cập Nhật' : 'Phát Thông Báo Ngay';
    if (resetTxt) resetTxt.textContent = isEdit ? 'Hủy sửa' : 'Làm mới form';
  }

  // ─── TEMPLATE GALLERY RENDER ────────────────────────────────────────────────

  function renderTemplateGallery() {
    const grid = document.getElementById('wnTemplateGallery');
    if (!grid) return;

    grid.innerHTML = state.templates.map((tpl) => {
      const tm = getTypeMeta(tpl.type);
      const aud = AUDIENCE_META[tpl.target_audience] || AUDIENCE_META.public;
      const isActive = state.activeTemplateKey === tpl.key;
      return `
        <button type="button" class="wn-tpl-chip${isActive ? ' is-active' : ''}" data-tpl-key="${esc(tpl.key)}">
          <span class="wn-tpl-icon" style="background:${tm.lightBg};color:${tm.lightText};border:1px solid ${tm.lightBorder};">
            <i data-lucide="${tm.icon}"></i>
          </span>
          <span class="wn-tpl-copy">
            <span class="wn-tpl-top">
              <span class="wn-tpl-name">${esc(tpl.name)}</span>
              <span class="wn-aud-chip ${aud.cls}" style="padding:1px 6px;font-size:10px;border-radius:6px;">${esc(aud.chip)}</span>
            </span>
            <span class="wn-tpl-desc">${esc(tpl.description || tpl.message)}</span>
          </span>
          <span class="wn-tpl-check" aria-hidden="true"><i data-lucide="check"></i></span>
        </button>
      `;
    }).join('');

    const pillText = document.getElementById('wnActiveTemplateText');
    if (pillText) {
      const activeTpl = state.templates.find((t) => t.key === state.activeTemplateKey);
      pillText.textContent = activeTpl
        ? `Đang dùng mẫu: ${activeTpl.name}`
        : `${state.templates.length} mẫu sẵn sàng`;
    }

    renderIcons(grid);
  }

  function applyTemplate(key) {
    const tpl = state.templates.find((t) => t.key === key);
    if (!tpl) return;

    state.activeTemplateKey = tpl.key;
    const fTpl = document.getElementById('wnFieldTemplateKey');
    if (fTpl) fTpl.value = tpl.key;

    setSelectedType(tpl.type);
    setSelectedAudience(tpl.target_audience || 'public');

    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.value = val || '';
    };
    const setChk = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.checked = !!val;
    };

    setVal('wnInputBadge', tpl.badge_label || getTypeMeta(tpl.type).defaultBadge);
    setVal('wnInputTitle', tpl.title);
    setVal('wnInputMessage', tpl.message);
    setVal('wnInputDetail', tpl.detail);
    setVal('wnInputLink', tpl.link);
    setVal('wnInputCta', tpl.cta_label);

    setChk('wnChkPinned', tpl.is_pinned);
    setChk('wnChkToast', tpl.show_toast);
    setChk('wnChkSyncTv', tpl.sync_to_tv);
    setChk('wnChkActive', true);

    renderTemplateGallery();
    updateCountersAndValidation();
    renderLivePreview(true);
    toast(`Đã áp dụng mẫu "${tpl.name}" — Kiểm tra xem trước bên phải!`, 'success');
  }

  // ─── LIVE PREVIEW RENDERER (Bell Header | Profile Page | Mobile 390px) ──────

  function getBadgeInlineStyle(type, isDark) {
    const tm = getTypeMeta(type);
    if (isDark) {
      return `background:${tm.darkBg};color:${tm.darkText};border:1px solid ${tm.darkBorder};`;
    }
    return `background:${tm.lightBg};color:${tm.lightText};border:1px solid ${tm.lightBorder};`;
  }

  function renderLivePreview(pulse) {
    const stage = document.getElementById('wnPreviewStage');
    const metaEl = document.getElementById('wnPreviewMeta');
    if (!stage) return;

    const form = getFormValues();
    const isDark = state.previewTheme === 'dark';
    const tm = getTypeMeta(form.type);
    const aud = AUDIENCE_META[form.target_audience] || AUDIENCE_META.public;
    const isGuestContext = form.target_audience === 'guest';
    const isPublicContext = form.target_audience === 'public';
    stage.setAttribute('data-preview-theme', state.previewTheme);

    // Sync Live Preview header audience badge
    const pvAudBadge = document.getElementById('wnPreviewAudBadge');
    if (pvAudBadge) {
      const audBadgeText = form.target_audience === 'specific_users'
        ? `${aud.short} (${form.target_user_ids.length} ID)`
        : aud.short;
      pvAudBadge.className = `wn-aud-chip ${aud.cls}`;
      pvAudBadge.innerHTML = `<i data-lucide="${aud.icon}"></i> ${esc(audBadgeText)}`;
      renderIcons(pvAudBadge);
    }

    const pvTitle = form.title || 'Tiêu đề thông báo sẽ hiển thị sắc nét tại đây';
    const pvMsg = form.message || 'Nội dung ngắn (tối đa 2 dòng trên Chuông Header) giúp người xem nắm ngay thông tin quan trọng chỉ trong 1 ánh nhìn.';
    const pvDetail = form.detail;
    const pvBadge = (form.badge_label || tm.defaultBadge).toUpperCase();
    const hasLink = !!form.link && validateSafeLink(form.link).valid;
    const pvCta = form.cta_label || (hasLink ? 'Xem chi tiết' : '');
    const badgeStyle = getBadgeInlineStyle(form.type, isDark);

    const iconBoxHtml = `
      <span class="wn-pv-item-icon" style="${badgeStyle}">
        <i data-lucide="${tm.icon}"></i>
      </span>
    `;

    const pinBadgeHtml = form.is_pinned
      ? `<span class="wn-pv-pin"><i data-lucide="pin" style="width:10px;height:10px;"></i> Ghim</span>`
      : '';

    const ctaHtml = hasLink
      ? `<div class="wn-pv-cta-row">
           <span class="wn-pv-cta-btn">
             <span>${esc(pvCta)}</span>
             <i data-lucide="external-link"></i>
           </span>
           <span style="font-size:10.5px;opacity:0.65;max-width:170px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(form.link)}</span>
         </div>`
      : '';

    const toastMockHtml = form.show_toast
      ? `<div class="wn-pv-toast" aria-label="Xem trước Toast realtime">
           <span class="wn-pv-item-icon" style="${getBadgeInlineStyle(form.type, true)};width:30px;height:30px;border-radius:8px;">
             <i data-lucide="${tm.icon}" style="width:14px;height:14px;"></i>
           </span>
           <div style="min-width:0;flex:1;">
             <div class="wn-pv-toast-label">Realtime Toast · Socket.IO</div>
             <div style="font-size:12px;font-weight:700;line-height:1.3;margin-bottom:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(pvTitle)}</div>
             <div style="font-size:11px;color:#cbd5e1;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">${esc(pvMsg)}</div>
           </div>
         </div>`
      : '';

    if (state.previewMode === 'bell') {
      const bellFooterHtml = (isGuestContext || isPublicContext)
        ? `<div class="wn-pv-guest-footer">
             <span>${isGuestContext ? 'Chế độ Khách chưa ĐN · Đăng nhập xem Xu, VIP &amp; Phim' : 'Khách chưa ĐN &amp; Thành viên đều thấy · Khách thấy nút Đăng nhập'}</span>
             <span>&rarr;</span>
           </div>`
        : '';
      stage.innerHTML = `
        <div class="wn-pv-bell-shell">
          <div class="wn-pv-bell-head">
            <span class="wn-pv-bell-title">
              <i data-lucide="bell" style="width:15px;height:15px;color:#4f46e5;"></i>
              <span>${isGuestContext ? 'Thông báo (Khách)' : 'Thông báo'}</span>
              <span class="wn-pv-unread-pill">1 mới</span>
            </span>
            <span style="font-size:11px;font-weight:700;color:#4f46e5;">Đã đọc</span>
          </div>
          <div class="wn-pv-tabs">
            <div class="wn-pv-tab-pills">
              <span class="wn-pv-tab-pill active">Tất cả</span>
              <span class="wn-pv-tab-pill muted">Chưa đọc (1)</span>
            </div>
            <span style="font-size:10.5px;opacity:0.65;">${esc(aud.chip)}</span>
          </div>

          <div class="wn-pv-item is-unread wn-pv-live-item">
            ${iconBoxHtml}
            <div class="wn-pv-item-body">
              <div class="wn-pv-meta-row">
                <span class="wn-pv-badge" style="${badgeStyle}">${esc(pvBadge)}</span>
                ${pinBadgeHtml}
                <span class="wn-pv-time">Vừa xong</span>
              </div>
              <div class="wn-pv-item-title">${esc(pvTitle)}</div>
              <div class="wn-pv-item-msg">${esc(pvMsg)}</div>
              ${ctaHtml}
            </div>
            <span class="wn-pv-unread-dot" title="Chưa đọc"></span>
          </div>

          ${isGuestContext ? '' : `
          <div class="wn-pv-item" style="opacity:0.56;">
            <span class="wn-pv-item-icon" style="${getBadgeInlineStyle('coin', isDark)}">
              <i data-lucide="coins"></i>
            </span>
            <div class="wn-pv-item-body">
              <div class="wn-pv-meta-row">
                <span class="wn-pv-badge" style="${getBadgeInlineStyle('coin', isDark)}">XU &amp; QUÀ</span>
                <span class="wn-pv-time">2 giờ trước</span>
              </div>
              <div class="wn-pv-item-title">Điểm danh thành công +20 Xu thưởng</div>
              <div class="wn-pv-item-msg">Chuỗi điểm danh ngày thứ 5 đã được cộng vào ví tài khoản của bạn.</div>
            </div>
          </div>`}
          ${bellFooterHtml}
        </div>
        ${toastMockHtml}
      `;
    } else if (state.previewMode === 'profile') {
      stage.innerHTML = `
        <div class="wn-pv-profile-shell">
          <div class="wn-pv-bell-head">
            <span class="wn-pv-bell-title">
              <i data-lucide="bell-ring" style="width:15px;height:15px;color:#4f46e5;"></i>
              <span>${isGuestContext ? 'Chỉ hiển thị Chuông Khách (Ẩn với Thành viên)' : 'Trung tâm thông báo · /profile?tab=notifications'}</span>
            </span>
            <span style="font-size:11px;font-weight:700;color:#4f46e5;">Đánh dấu đã đọc</span>
          </div>
          <div class="wn-pv-item is-unread wn-pv-live-item" style="border-bottom:none;padding:15px;">
            ${iconBoxHtml}
            <div class="wn-pv-item-body">
              <div class="wn-pv-meta-row">
                <span class="wn-pv-badge" style="${badgeStyle}">${esc(pvBadge)}</span>
                ${pinBadgeHtml}
                <span class="wn-pv-badge" style="${isDark ? 'background:rgba(255,255,255,0.08);color:#cbd5e1;' : 'background:#f1f5f9;color:#475569;'}">${esc(aud.short)}</span>
                <span class="wn-pv-time">Vừa xong</span>
              </div>
              <div class="wn-pv-item-title" style="font-size:14.5px;margin-bottom:5px;">${esc(pvTitle)}</div>
              <div class="wn-pv-item-msg" style="-webkit-line-clamp:4;font-size:12.5px;">${esc(pvMsg)}</div>
              ${pvDetail ? `<div class="wn-pv-detail-box">${esc(pvDetail)}</div>` : ''}
              ${ctaHtml}
            </div>
          </div>
        </div>
        ${toastMockHtml}
      `;
    } else {
      // Mobile 390px viewport mockup
      stage.innerHTML = `
        <div class="wn-pv-phone" aria-label="Xem trước Mobile 390px">
          <div class="wn-pv-phone-notch">
            <span>9:41</span>
            <span>390 × 844 · ${esc(aud.chip)}</span>
          </div>
          <div class="wn-pv-phone-bar">
            <span style="display:inline-flex;align-items:center;gap:6px;">
              <i data-lucide="bell" style="width:14px;height:14px;color:#4f46e5;"></i>
              Thông báo (1)
            </span>
            <span style="font-size:10.5px;color:#4f46e5;font-weight:700;">Đã đọc hết</span>
          </div>
          <div class="wn-pv-item is-unread wn-pv-live-item" style="padding:11px 12px;">
            <span class="wn-pv-item-icon" style="${badgeStyle};width:30px;height:30px;border-radius:9px;">
              <i data-lucide="${tm.icon}" style="width:14px;height:14px;"></i>
            </span>
            <div class="wn-pv-item-body">
              <div class="wn-pv-meta-row">
                <span class="wn-pv-badge" style="${badgeStyle};font-size:9.5px;">${esc(pvBadge)}</span>
                ${pinBadgeHtml}
                <span class="wn-pv-time" style="font-size:10px;">Vừa xong</span>
              </div>
              <div class="wn-pv-item-title" style="font-size:12.5px;">${esc(pvTitle)}</div>
              <div class="wn-pv-item-msg" style="font-size:11.5px;">${esc(pvMsg)}</div>
              ${hasLink ? `<div class="wn-pv-cta-row"><span class="wn-pv-cta-btn" style="padding:4px 9px;font-size:11px;">${esc(pvCta)} <i data-lucide="external-link"></i></span></div>` : ''}
            </div>
          </div>
          ${(isGuestContext || isPublicContext) ? `
            <div class="wn-pv-guest-footer" style="font-size:10.5px;padding:7px 12px;">
              <span>Đăng nhập xem thông báo Xu, VIP &amp; Phim</span>
              <span>&rarr;</span>
            </div>
          ` : ''}
          ${form.sync_to_tv ? `
            <div style="padding:8px 12px;font-size:11px;display:flex;align-items:center;gap:6px;background:${isDark ? 'rgba(14,165,233,0.14)' : '#f0f9ff'};color:${isDark ? '#7dd3fc' : '#0369a1'};font-weight:700;">
              <i data-lucide="tv" style="width:13px;height:13px;"></i>
              <span>Sẽ đồng bộ tự động lên Chuông Smart TV</span>
            </div>
          ` : ''}
        </div>
        ${toastMockHtml}
      `;
    }

    if (pulse) {
      stage.classList.remove('is-pulse');
      void stage.offsetWidth;
      stage.classList.add('is-pulse');
    }
    renderIcons(stage);

    if (metaEl) {
      const audMeta = AUDIENCE_META[form.target_audience] || AUDIENCE_META.public;
      const audText = form.target_audience === 'specific_users'
        ? `${audMeta.short} (${form.target_user_ids.length} ID)`
        : audMeta.short;
      const schedText = form.starts_at
        ? `Hẹn: ${fmtDateTime(form.starts_at)}`
        : 'Phát ngay lập tức';
      metaEl.innerHTML = `
        <span class="wn-aud-chip ${audMeta.cls}" style="padding:3px 8px;font-size:11px;"><i data-lucide="${audMeta.icon}"></i> ${esc(audText)}</span>
        <span class="wn-meta-chip"><i data-lucide="clock"></i> ${esc(schedText)}</span>
        <span class="wn-meta-chip${form.show_toast ? ' is-on' : ''}"><i data-lucide="zap"></i> Toast: ${form.show_toast ? 'Bật' : 'Tắt'}</span>
        <span class="wn-meta-chip${form.sync_to_tv ? ' is-tv' : ''}"><i data-lucide="tv"></i> Smart TV: ${form.sync_to_tv ? 'Đồng bộ' : 'Chỉ Web'}</span>
      `;
      renderIcons(metaEl);
    }
  }

  // ─── KPI & LIST RENDERING ───────────────────────────────────────────────────

  function computeStatsFromItems(items) {
    let active = 0;
    let pinned = 0;
    let scheduled = 0;
    let expired = 0;
    let disabled = 0;
    items.forEach((it) => {
      const st = getItemStatus(it);
      if (st === 'active') active++;
      else if (st === 'scheduled') scheduled++;
      else if (st === 'expired') expired++;
      else disabled++;
      if (it.is_pinned && st !== 'disabled' && st !== 'expired') pinned++;
    });
    return { total: items.length, active, pinned, scheduled, expired, disabled };
  }

  function renderKpisAndCounts() {
    const computed = computeStatsFromItems(state.items);
    const s = state.stats && typeof state.stats.total === 'number'
      ? Object.assign({}, computed, state.stats)
      : computed;

    const setText = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    setText('wnKpiActive', fmtNum(s.active));
    setText('wnKpiPinned', fmtNum(s.pinned));
    setText('wnKpiScheduled', fmtNum(s.scheduled));
    setText('wnKpiTotal', fmtNum(s.total));
    setText('wnKpiTotalSub', `${fmtNum(s.disabled)} đã tắt · ${fmtNum(s.expired)} hết hạn`);

    const inactiveCount = (Number(s.disabled) || 0) + (Number(s.expired) || 0);
    setText('wnCountAll', fmtNum(s.total));
    setText('wnCountActive', fmtNum(s.active));
    setText('wnCountPinned', fmtNum(computed.pinned));
    setText('wnCountScheduled', fmtNum(s.scheduled));
    setText('wnCountInactive', fmtNum(inactiveCount));

    document.querySelectorAll('.wn-kpi-card').forEach((card) => {
      card.classList.toggle('is-selected', card.getAttribute('data-kpi-filter') === state.filterStatus);
    });
    document.querySelectorAll('#wnFilterTabs .wn-filter-tab').forEach((tab) => {
      tab.classList.toggle('is-active', tab.getAttribute('data-filter') === state.filterStatus);
    });
  }

  function getFilteredItems() {
    const q = state.searchQuery.trim().toLowerCase();
    return state.items.filter((item) => {
      const st = getItemStatus(item);
      if (state.filterStatus === 'active' && st !== 'active') return false;
      if (state.filterStatus === 'pinned' && !item.is_pinned) return false;
      if (state.filterStatus === 'scheduled' && st !== 'scheduled') return false;
      if (state.filterStatus === 'inactive' && st !== 'disabled' && st !== 'expired') return false;

      if (state.filterType !== 'all' && normalizeType(item.type) !== state.filterType) return false;
      if (state.filterAudience !== 'all_audiences') {
        const itemAud = AUDIENCE_META[item.target_audience] ? item.target_audience : 'all';
        if (itemAud !== state.filterAudience) return false;
      }

      if (q) {
        const audInfo = AUDIENCE_META[item.target_audience] || AUDIENCE_META.all;
        const hay = [
          item.title,
          item.message,
          item.detail,
          item.badge_label,
          item.link,
          item.cta_label,
          item.type,
          item.target_audience,
          audInfo.label,
          getItemId(item)
        ].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderActionButtons(item) {
    const id = getItemId(item);
    const idAttr = esc(id);
    const isActive = item.is_active !== false;
    const isPinned = !!item.is_pinned;

    return `
      <div class="wn-actions">
        <button type="button" class="wn-act-btn${isActive ? ' is-on' : ''}" data-wn-action="toggle" data-id="${idAttr}" title="${isActive ? 'Tạm tắt thông báo' : 'Bật hiển thị thông báo'}" aria-label="${isActive ? 'Tạm tắt' : 'Bật hiển thị'}">
          <i data-lucide="power"></i>
        </button>
        <button type="button" class="wn-act-btn${isPinned ? ' is-pinned' : ''}" data-wn-action="pin" data-id="${idAttr}" title="${isPinned ? 'Bỏ ghim đầu danh sách' : 'Ghim lên đầu danh sách'}" aria-label="${isPinned ? 'Bỏ ghim' : 'Ghim'}">
          <i data-lucide="pin"></i>
        </button>
        <button type="button" class="wn-act-btn resend" data-wn-action="resend" data-id="${idAttr}" title="Phát lại realtime tới người dùng đang online (Socket.IO)" aria-label="Phát lại realtime">
          <i data-lucide="send"></i>
        </button>
        <button type="button" class="wn-act-btn edit" data-wn-action="edit" data-id="${idAttr}" title="Sửa thông báo trên Studio" aria-label="Chỉnh sửa">
          <i data-lucide="pencil"></i>
        </button>
        <button type="button" class="wn-act-btn delete" data-wn-action="delete" data-id="${idAttr}" title="Xóa vĩnh viễn thông báo" aria-label="Xóa">
          <i data-lucide="trash-2"></i>
        </button>
      </div>
    `;
  }

  function renderAudienceChip(item) {
    const audKey = AUDIENCE_META[item.target_audience] ? item.target_audience : 'all';
    const aud = AUDIENCE_META[audKey];
    const count = Array.isArray(item.target_user_ids) ? item.target_user_ids.length : 0;
    const label = audKey === 'specific_users' ? `Gửi riêng (${count} ID)` : aud.short;
    return `<span class="wn-aud-chip ${aud.cls}" title="${esc(aud.label)}"><i data-lucide="${aud.icon}"></i> ${esc(label)}</span>`;
  }

  function renderItemsList() {
    const tbody = document.getElementById('wnTableBody');
    const mobileWrap = document.getElementById('wnMobileCards');
    const summaryEl = document.getElementById('wnListSummaryText');
    if (!tbody || !mobileWrap) return;

    const filtered = getFilteredItems();
    if (summaryEl) {
      summaryEl.textContent = `Hiển thị ${fmtNum(filtered.length)} / ${fmtNum(state.items.length)} thông báo`;
    }

    if (filtered.length === 0) {
      const hasFilters = state.filterStatus !== 'all' || state.filterType !== 'all' || state.filterAudience !== 'all_audiences' || !!state.searchQuery.trim();
      const emptyHtml = `
        <div class="wn-empty">
          <div class="wn-empty-icon"><i data-lucide="bell-ring"></i></div>
          <div class="wn-empty-title">${hasFilters ? 'Không tìm thấy thông báo phù hợp' : 'Chưa có thông báo web nào được tạo'}</div>
          <div class="wn-empty-sub">${hasFilters ? 'Hãy thử đổi bộ lọc trạng thái, phân loại hoặc xóa từ khóa tìm kiếm.' : 'Chọn ngay 1 trong 9 mẫu phía trên để tạo thông báo đầu tiên trong vài giây!'}</div>
          ${hasFilters
            ? `<button type="button" class="wn-btn wn-btn-secondary" onclick="window.WebNotificationsAdmin && window.WebNotificationsAdmin.resetListFilters()"><i data-lucide="rotate-ccw"></i> Đặt lại bộ lọc</button>`
            : `<button type="button" class="wn-btn wn-btn-primary" onclick="window.WebNotificationsAdmin && window.WebNotificationsAdmin.applyTemplate('smart_tv_launch')"><i data-lucide="sparkles"></i> Dùng mẫu App Smart TV</button>`
          }
        </div>
      `;
      tbody.innerHTML = `<tr><td colspan="5">${emptyHtml}</td></tr>`;
      mobileWrap.innerHTML = emptyHtml;
      renderIcons(tbody);
      renderIcons(mobileWrap);
      return;
    }

    // Desktop table rows
    tbody.innerHTML = filtered.map((item) => {
      const id = getItemId(item);
      const st = getItemStatus(item);
      const tm = getTypeMeta(item.type);
      const badgeLabel = (item.badge_label || tm.defaultBadge).toUpperCase();
      const badgeStyle = getBadgeInlineStyle(item.type, false);
      const isEditing = state.editingId && state.editingId === id;
      const createdAt = item.created_at || item.createdAt;
      const authorName = item.created_by?.name || item.createdBy?.name || 'Admin';

      const scheduleLines = [];
      if (item.starts_at) scheduleLines.push(`Bắt đầu: ${fmtDateTime(item.starts_at)}`);
      if (item.expires_at) scheduleLines.push(`Hết hạn: ${fmtDateTime(item.expires_at)}`);
      if (scheduleLines.length === 0) scheduleLines.push('Hiển thị không giới hạn');

      const tagsHtml = [];
      if (item.is_pinned) tagsHtml.push(`<span class="wn-mini-tag pin"><i data-lucide="pin"></i> Đã ghim</span>`);
      if (item.show_toast) tagsHtml.push(`<span class="wn-mini-tag toast"><i data-lucide="zap"></i> Toast Realtime</span>`);
      if (item.sync_to_tv) tagsHtml.push(`<span class="wn-mini-tag tv"><i data-lucide="tv"></i> Đồng bộ Smart TV</span>`);
      if (item.link) tagsHtml.push(`<span class="wn-mini-tag" title="${esc(item.link)}"><i data-lucide="link-2"></i> ${esc(item.cta_label ? `${item.cta_label} (${item.link})` : item.link)}</span>`);

      return `
        <tr class="${isEditing ? 'is-editing-row' : ''}${st === 'disabled' ? ' is-disabled-row' : ''}">
          <td>
            <div class="wn-status-stack">
              <span class="wn-status-pill ${st}"><span class="dot"></span> ${esc(getStatusLabel(st))}</span>
              <span class="wn-pv-badge" style="${badgeStyle}">
                <i data-lucide="${tm.icon}" style="width:11px;height:11px;"></i> ${esc(badgeLabel)}
              </span>
            </div>
          </td>
          <td>
            <div class="wn-row-title-line">
              <span class="wn-row-title">${esc(item.title)}</span>
            </div>
            <div class="wn-row-msg">${esc(item.message)}</div>
            ${tagsHtml.length ? `<div class="wn-row-tags">${tagsHtml.join('')}</div>` : ''}
          </td>
          <td>${renderAudienceChip(item)}</td>
          <td>
            <div class="wn-time-col">
              <div><strong>${esc(fmtRelTime(createdAt))}</strong></div>
              <div class="wn-time-sub">bởi ${esc(authorName)}</div>
              <div class="wn-time-sub" style="margin-top:3px;">${esc(scheduleLines.join(' · '))}</div>
            </div>
          </td>
          <td style="text-align:right;">${renderActionButtons(item)}</td>
        </tr>
      `;
    }).join('');

    // Mobile stacked cards
    mobileWrap.innerHTML = filtered.map((item) => {
      const id = getItemId(item);
      const st = getItemStatus(item);
      const tm = getTypeMeta(item.type);
      const badgeLabel = (item.badge_label || tm.defaultBadge).toUpperCase();
      const badgeStyle = getBadgeInlineStyle(item.type, false);
      const createdAt = item.created_at || item.createdAt;

      return `
        <article class="wn-mcard" style="${state.editingId === id ? 'border-color:#f59e0b;background:#fffbeb;' : ''}">
          <div class="wn-mcard-top">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <span class="wn-status-pill ${st}"><span class="dot"></span> ${esc(getStatusLabel(st))}</span>
              <span class="wn-pv-badge" style="${badgeStyle}">${esc(badgeLabel)}</span>
              ${item.is_pinned ? '<span class="wn-mini-tag pin"><i data-lucide="pin"></i> Ghim</span>' : ''}
            </div>
            <span class="wn-time-sub">${esc(fmtRelTime(createdAt))}</span>
          </div>
          <div class="wn-row-title">${esc(item.title)}</div>
          <div class="wn-row-msg">${esc(item.message)}</div>
          <div class="wn-mcard-foot">
            ${renderAudienceChip(item)}
            ${renderActionButtons(item)}
          </div>
        </article>
      `;
    }).join('');

    renderIcons(tbody);
    renderIcons(mobileWrap);
  }

  // ─── DATA LOADING & CRUD ACTIONS ────────────────────────────────────────────

  async function loadAll(showFeedback) {
    const refreshBtn = document.getElementById('wnBtnRefresh');
    if (refreshBtn) refreshBtn.disabled = true;

    try {
      const { ok, status, data } = await apiRequest('', { method: 'GET' });
      if (status === 401 || status === 403) {
        toast('Phiên quản trị hết hạn hoặc không có quyền truy cập.', 'error');
        return;
      }
      if (!ok || !data || data.success === false) {
        throw new Error(data?.message || `Lỗi máy chủ (${status})`);
      }

      state.items = Array.isArray(data.items) ? data.items : [];
      state.stats = data.stats || computeStatsFromItems(state.items);
      state.templates = normalizeTemplates(data.templates);

      renderTemplateGallery();
      renderKpisAndCounts();
      renderItemsList();

      if (showFeedback) {
        toast(`Đã đồng bộ ${fmtNum(state.items.length)} thông báo web!`, 'success');
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      renderTemplateGallery();
      renderKpisAndCounts();
      const tbody = document.getElementById('wnTableBody');
      if (tbody) {
        tbody.innerHTML = `
          <tr>
            <td colspan="5">
              <div class="wn-empty">
                <div class="wn-empty-icon"><i data-lucide="info"></i></div>
                <div class="wn-empty-title">Không thể tải danh sách thông báo</div>
                <div class="wn-empty-sub">${esc(err?.message || 'Vui lòng kiểm tra kết nối máy chủ API /api/admin/web-notifications.')}</div>
                <button type="button" class="wn-btn wn-btn-secondary" onclick="window.WebNotificationsAdmin && window.WebNotificationsAdmin.refresh(true)">
                  <i data-lucide="refresh-cw"></i> Thử lại
                </button>
              </div>
            </td>
          </tr>
        `;
        renderIcons(tbody);
      }
    } finally {
      if (refreshBtn) refreshBtn.disabled = false;
    }
  }

  async function submitForm() {
    if (state.isSubmitting) return;
    const form = getFormValues();

    if (!form.title) {
      toast('Vui lòng nhập tiêu đề thông báo!', 'warning');
      document.getElementById('wnInputTitle')?.focus();
      return;
    }
    if (!form.message) {
      toast('Vui lòng nhập nội dung ngắn hiển thị trên Chuông Header!', 'warning');
      document.getElementById('wnInputMessage')?.focus();
      return;
    }
    const linkCheck = validateSafeLink(form.link);
    if (!linkCheck.valid) {
      toast(linkCheck.error, 'error');
      document.getElementById('wnInputLink')?.focus();
      return;
    }
    if (form.target_audience === 'specific_users' && form.target_user_ids.length === 0) {
      toast('Vui lòng nhập ít nhất 1 User ID khi chọn "Gửi riêng User ID"!', 'warning');
      document.getElementById('wnInputTargetUserIds')?.focus();
      return;
    }
    if (form.starts_at && form.expires_at && new Date(form.expires_at) <= new Date(form.starts_at)) {
      toast('Thời gian hết hạn phải lớn hơn thời gian bắt đầu!', 'warning');
      return;
    }

    const payload = {
      title: form.title,
      message: form.message,
      detail: form.detail,
      type: form.type,
      badge_label: form.raw_badge_label || form.badge_label,
      link: linkCheck.normalized,
      cta_label: form.cta_label,
      target_audience: form.target_audience,
      target_user_ids: form.target_user_ids,
      is_active: form.is_active,
      is_pinned: form.is_pinned,
      show_toast: form.show_toast,
      sync_to_tv: form.sync_to_tv,
      starts_at: form.starts_at,
      expires_at: form.expires_at,
      template_key: form.template_key || undefined
    };

    const isEdit = !!state.editingId;
    const submitBtn = document.getElementById('wnBtnSubmit');
    const submitTxt = document.getElementById('wnSubmitBtnText');
    state.isSubmitting = true;
    if (submitBtn) submitBtn.disabled = true;
    if (submitTxt) submitTxt.textContent = isEdit ? 'Đang lưu...' : 'Đang phát sóng...';

    try {
      const path = isEdit ? `/${encodeURIComponent(state.editingId)}` : '';
      const method = isEdit ? 'PUT' : 'POST';
      const { ok, status, data } = await apiRequest(path, { method, body: payload });

      if (!ok || !data || data.success === false) {
        throw new Error(data?.message || `Thao tác thất bại (HTTP ${status})`);
      }

      const tvSuffix = data.tvSynced ? ' · Đã đồng bộ lên Chuông Smart TV!' : '';
      toast(
        isEdit
          ? `Đã cập nhật thông báo "${form.title}"${tvSuffix}`
          : `Đã phát sóng thông báo "${form.title}" thành công!${tvSuffix}`,
        'success'
      );

      resetComposer(true);
      await loadAll(false);
    } catch (err) {
      toast(err?.message || 'Không thể lưu thông báo, vui lòng thử lại.', 'error');
    } finally {
      state.isSubmitting = false;
      if (submitBtn) submitBtn.disabled = false;
      updateEditModeUI();
    }
  }

  async function toggleActive(id) {
    if (!id) return;
    try {
      const { ok, data } = await apiRequest(`/${encodeURIComponent(id)}/toggle`, { method: 'PATCH' });
      if (!ok || !data?.success) throw new Error(data?.message || 'Không thể đổi trạng thái.');
      const nextState = data.item ? data.item.is_active : null;
      toast(
        nextState === false ? 'Đã tạm tắt thông báo.' : 'Đã bật hiển thị thông báo!',
        'success'
      );
      await loadAll(false);
    } catch (err) {
      toast(err?.message || 'Lỗi khi đổi trạng thái hiển thị.', 'error');
    }
  }

  async function togglePin(id) {
    if (!id) return;
    try {
      const { ok, data } = await apiRequest(`/${encodeURIComponent(id)}/pin`, { method: 'PATCH' });
      if (!ok || !data?.success) throw new Error(data?.message || 'Không thể đổi trạng thái ghim.');
      const isPinned = data.item ? data.item.is_pinned : null;
      toast(isPinned ? 'Đã ghim thông báo lên đầu danh sách!' : 'Đã bỏ ghim thông báo.', 'success');
      await loadAll(false);
    } catch (err) {
      toast(err?.message || 'Lỗi khi đổi trạng thái ghim.', 'error');
    }
  }

  async function resendNotice(id) {
    if (!id) return;
    const item = state.items.find((it) => getItemId(it) === id);
    try {
      const { ok, data } = await apiRequest(`/${encodeURIComponent(id)}/resend`, { method: 'POST' });
      if (!ok || !data?.success) throw new Error(data?.message || 'Không thể phát lại realtime.');
      toast(`Đã phát lại realtime "${item?.title || id}" qua Socket.IO!`, 'success');
    } catch (err) {
      toast(err?.message || 'Lỗi khi phát lại thông báo realtime.', 'error');
    }
  }

  function editNotice(id) {
    const item = state.items.find((it) => getItemId(it) === id);
    if (!item) return;

    state.editingId = id;
    state.activeTemplateKey = item.template_key || '';

    const setVal = (elId, val) => {
      const el = document.getElementById(elId);
      if (el) el.value = val || '';
    };
    const setChk = (elId, val) => {
      const el = document.getElementById(elId);
      if (el) el.checked = !!val;
    };

    setVal('wnFieldId', id);
    setVal('wnFieldTemplateKey', item.template_key || '');
    setSelectedType(item.type || 'system');
    setSelectedAudience(item.target_audience || 'all');

    setVal('wnInputTitle', item.title);
    setVal('wnInputBadge', item.badge_label || '');
    setVal('wnInputMessage', item.message);
    setVal('wnInputDetail', item.detail || '');
    setVal('wnInputLink', item.link || '');
    setVal('wnInputCta', item.cta_label || '');
    setVal('wnInputTargetUserIds', Array.isArray(item.target_user_ids) ? item.target_user_ids.join(', ') : '');
    setVal('wnInputStartsAt', toDatetimeLocalValue(item.starts_at));
    setVal('wnInputExpiresAt', toDatetimeLocalValue(item.expires_at));

    setChk('wnChkActive', item.is_active !== false);
    setChk('wnChkPinned', !!item.is_pinned);
    setChk('wnChkToast', !!item.show_toast);
    setChk('wnChkSyncTv', !!item.sync_to_tv);

    updateEditModeUI();
    renderTemplateGallery();
    updateCountersAndValidation();
    renderLivePreview(true);
    renderItemsList();

    const ws = document.getElementById('wnComposerWorkspace');
    if (ws) ws.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => document.getElementById('wnInputTitle')?.focus(), 220);
  }

  async function deleteNotice(id) {
    if (!id) return;
    const item = state.items.find((it) => getItemId(it) === id);
    const core = getCore();
    let confirmed = true;
    if (typeof core.showConfirmDialog === 'function') {
      confirmed = await core.showConfirmDialog({
        title: 'Xóa thông báo web?',
        message: `Bạn có chắc muốn xóa vĩnh viễn thông báo "${item?.title || id}"?\nThông báo sẽ biến mất khỏi Chuông Header và Trang Thông Báo của toàn bộ thành viên.`,
        confirmText: 'Xóa vĩnh viễn',
        cancelText: 'Giữ lại',
        danger: true
      });
    } else {
      confirmed = window.confirm(`Xóa vĩnh viễn thông báo "${item?.title || id}"?`);
    }
    if (!confirmed) return;

    try {
      const { ok, data } = await apiRequest(`/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!ok || !data?.success) throw new Error(data?.message || 'Không thể xóa thông báo.');
      if (state.editingId === id) resetComposer(true);
      toast('Đã xóa thông báo vĩnh viễn.', 'success');
      await loadAll(false);
    } catch (err) {
      toast(err?.message || 'Lỗi khi xóa thông báo.', 'error');
    }
  }

  function resetComposer(silent) {
    state.editingId = '';
    state.activeTemplateKey = '';

    const formEl = document.getElementById('wnComposerForm');
    if (formEl) formEl.reset();

    const setVal = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.value = v;
    };
    const setChk = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.checked = v;
    };

    setVal('wnFieldId', '');
    setVal('wnFieldTemplateKey', '');
    setSelectedType('system');
    setSelectedAudience('public');
    setChk('wnChkActive', true);
    setChk('wnChkPinned', false);
    setChk('wnChkToast', true);
    setChk('wnChkSyncTv', false);

    updateEditModeUI();
    renderTemplateGallery();
    updateCountersAndValidation();
    renderLivePreview(false);
    renderItemsList();

    if (!silent) toast('Đã đặt lại biểu mẫu soạn thông báo.', 'info');
  }

  function cancelEdit() {
    resetComposer(true);
    toast('Đã thoát chế độ chỉnh sửa.', 'info');
  }

  function startNew() {
    resetComposer(true);
    const ws = document.getElementById('wnComposerWorkspace');
    if (ws) ws.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => document.getElementById('wnInputTitle')?.focus(), 180);
  }

  function setQuickExpiry(hours) {
    const startInput = document.getElementById('wnInputStartsAt');
    const expInput = document.getElementById('wnInputExpiresAt');
    if (!expInput) return;
    const baseMs = startInput && startInput.value ? new Date(startInput.value).getTime() : Date.now();
    const safeBase = Number.isNaN(baseMs) ? Date.now() : baseMs;
    const target = new Date(safeBase + Number(hours) * 3600 * 1000);
    expInput.value = toDatetimeLocalValue(target.toISOString());
    renderLivePreview(false);
  }

  function clearSchedule() {
    const s = document.getElementById('wnInputStartsAt');
    const e = document.getElementById('wnInputExpiresAt');
    if (s) s.value = '';
    if (e) e.value = '';
    renderLivePreview(false);
  }

  function jumpFilter(filterKey) {
    state.filterStatus = filterKey || 'all';
    renderKpisAndCounts();
    renderItemsList();
    const sec = document.getElementById('wnManagementSection');
    if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function resetListFilters() {
    state.filterStatus = 'all';
    state.filterType = 'all';
    state.filterAudience = 'all_audiences';
    state.searchQuery = '';
    const sInp = document.getElementById('wnSearchInput');
    const tSel = document.getElementById('wnTypeFilterSelect');
    const aSel = document.getElementById('wnAudienceFilterSelect');
    if (sInp) sInp.value = '';
    if (tSel) tSel.value = 'all';
    if (aSel) aSel.value = 'all_audiences';
    renderKpisAndCounts();
    renderItemsList();
  }

  // ─── EVENT BINDING (ABORTABLE FOR CLEAN PJAX LIFECYCLE) ─────────────────────

  function bindEvents(root) {
    if (state.eventsAbort) {
      try { state.eventsAbort.abort(); } catch (_) {}
    }
    state.eventsAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const sig = state.eventsAbort ? state.eventsAbort.signal : undefined;
    const on = (el, evt, fn) => {
      if (!el) return;
      el.addEventListener(evt, fn, sig ? { signal: sig } : false);
    };

    // Template gallery click delegation
    on(document.getElementById('wnTemplateGallery'), 'click', (e) => {
      const chip = e.target.closest('[data-tpl-key]');
      if (!chip) return;
      applyTemplate(chip.getAttribute('data-tpl-key'));
    });

    // Type pills delegation
    on(document.getElementById('wnTypePills'), 'click', (e) => {
      const pill = e.target.closest('[data-type]');
      if (!pill) return;
      setSelectedType(pill.getAttribute('data-type'));
      renderLivePreview(true);
    });

    // Audience pills delegation
    on(document.getElementById('wnAudiencePills'), 'click', (e) => {
      const btn = e.target.closest('[data-audience]');
      if (!btn) return;
      setSelectedAudience(btn.getAttribute('data-audience'));
      updateCountersAndValidation();
      renderLivePreview(false);
    });

    // Quick route chips
    on(root, 'click', (e) => {
      const routeBtn = e.target.closest('[data-quick-link]');
      if (!routeBtn) return;
      const linkInp = document.getElementById('wnInputLink');
      const ctaInp = document.getElementById('wnInputCta');
      if (linkInp) linkInp.value = routeBtn.getAttribute('data-quick-link') || '';
      if (ctaInp && !ctaInp.value.trim()) {
        ctaInp.value = routeBtn.getAttribute('data-quick-cta') || '';
      }
      updateCountersAndValidation();
      renderLivePreview(true);
    });

    // Live composer inputs -> preview & counters
    const liveIds = [
      'wnInputTitle',
      'wnInputBadge',
      'wnInputMessage',
      'wnInputDetail',
      'wnInputLink',
      'wnInputCta',
      'wnInputTargetUserIds',
      'wnInputStartsAt',
      'wnInputExpiresAt'
    ];
    liveIds.forEach((id) => {
      const el = document.getElementById(id);
      on(el, 'input', () => {
        updateCountersAndValidation();
        renderLivePreview(false);
      });
      on(el, 'change', () => {
        updateCountersAndValidation();
        renderLivePreview(false);
      });
    });

    ['wnChkActive', 'wnChkPinned', 'wnChkToast', 'wnChkSyncTv'].forEach((id) => {
      on(document.getElementById(id), 'change', () => {
        updateCountersAndValidation();
        renderLivePreview(true);
      });
    });

    // Preview mode tabs
    on(document.getElementById('wnPreviewModeTabs'), 'click', (e) => {
      const tab = e.target.closest('[data-preview-mode]');
      if (!tab) return;
      state.previewMode = tab.getAttribute('data-preview-mode') || 'bell';
      document.querySelectorAll('#wnPreviewModeTabs .wn-seg-btn').forEach((b) => {
        const active = b === tab;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', String(active));
      });
      renderLivePreview(true);
    });

    // Preview light/dark theme toggle
    on(document.getElementById('wnPreviewThemeToggle'), 'click', (e) => {
      const btn = e.target.closest('[data-preview-theme]');
      if (!btn) return;
      state.previewTheme = btn.getAttribute('data-preview-theme') === 'dark' ? 'dark' : 'light';
      document.querySelectorAll('#wnPreviewThemeToggle .wn-theme-btn').forEach((b) => {
        b.classList.toggle('is-active', b === btn);
      });
      renderLivePreview(false);
    });

    // Management filter tabs
    on(document.getElementById('wnFilterTabs'), 'click', (e) => {
      const tab = e.target.closest('[data-filter]');
      if (!tab) return;
      state.filterStatus = tab.getAttribute('data-filter') || 'all';
      renderKpisAndCounts();
      renderItemsList();
    });

    // Instant search & type filter
    on(document.getElementById('wnSearchInput'), 'input', (e) => {
      clearTimeout(state.searchTimer);
      const val = e.target.value || '';
      state.searchTimer = setTimeout(() => {
        state.searchQuery = val;
        renderItemsList();
      }, 120);
    });

    on(document.getElementById('wnTypeFilterSelect'), 'change', (e) => {
      state.filterType = e.target.value || 'all';
      renderItemsList();
    });

    on(document.getElementById('wnAudienceFilterSelect'), 'change', (e) => {
      state.filterAudience = e.target.value || 'all_audiences';
      renderItemsList();
    });

    // Delegated row actions (both Desktop table & Mobile cards)
    const handleActionClick = (e) => {
      const btn = e.target.closest('[data-wn-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-wn-action');
      const id = btn.getAttribute('data-id');
      if (!id) return;
      if (action === 'toggle') toggleActive(id);
      else if (action === 'pin') togglePin(id);
      else if (action === 'resend') resendNotice(id);
      else if (action === 'edit') editNotice(id);
      else if (action === 'delete') deleteNotice(id);
    };
    on(document.getElementById('wnTableBody'), 'click', handleActionClick);
    on(document.getElementById('wnMobileCards'), 'click', handleActionClick);
  }

  function init() {
    const root = document.getElementById('webNotifStudioRoot');
    if (!root) return;

    state.initialized = true;
    state.editingId = '';
    state.activeTemplateKey = '';
    state.filterStatus = 'all';
    state.filterType = 'all';
    state.filterAudience = 'all_audiences';
    state.searchQuery = '';

    bindEvents(root);
    renderTemplateGallery();
    updateEditModeUI();
    updateCountersAndValidation();
    renderLivePreview(false);
    renderIcons(root);
    loadAll(false);
  }

  function destroy() {
    state.initialized = false;
    clearTimeout(state.searchTimer);
    if (state.eventsAbort) {
      try { state.eventsAbort.abort(); } catch (_) {}
      state.eventsAbort = null;
    }
  }

  window.WebNotificationsAdmin = {
    init,
    destroy,
    refresh: loadAll,
    applyTemplate,
    startNew,
    resetComposer,
    cancelEdit,
    submitForm,
    setQuickExpiry,
    clearSchedule,
    jumpFilter,
    resetListFilters,
    toggleActive,
    togglePin,
    resendNotice,
    editNotice,
    deleteNotice
  };

  // Direct full-page boot fallback if admin-core.js ran before this deferred script executed
  function autoBootIfMounted() {
    if (!state.initialized && document.getElementById('webNotifStudioRoot')) {
      init();
    }
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoBootIfMounted, { once: true });
  } else {
    autoBootIfMounted();
  }
})();
