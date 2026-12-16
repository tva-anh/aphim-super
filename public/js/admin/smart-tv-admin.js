/**
 * APhim Super Enterprise — Smart TV Fleet, QR Audit, Kill-Switches, Audit Logs & APK Release Controller
 * 3D Ceramic-Glass Tactile Enterprise • Dark-Glass Command Bar • Cookie-Only SSE Realtime • PJAX Safe
 */
(function () {
  'use strict';

  const CHART_COLORS = [
    '#4f46e5',
    '#059669',
    '#0284c7',
    '#d97706',
    '#db2777',
    '#7c3aed',
    '#0d9488',
    '#64748b'
  ];

  const PLATFORM_NAMES = {
    'android-tv': 'Android TV',
    'android-box': 'Android Box',
    'tizen': 'Samsung Tizen',
    'webos': 'LG webOS',
    'web-tv': 'Web TV',
    'unknown': 'Khác'
  };

  const AUDIT_ACTION_LABELS = {
    tv_update_config: { label: 'Cập nhật cấu hình', tone: 'indigo' },
    tv_broadcast_now: { label: 'Phát thông báo TV', tone: 'emerald' },
    tv_ban_device: { label: 'Khóa cứng TV', tone: 'rose' },
    tv_unban_device: { label: 'Mở khóa TV', tone: 'emerald' },
    tv_revoke_session: { label: 'Đăng xuất TV', tone: 'amber' },
    tv_delete_session: { label: 'Xóa phiên TV', tone: 'rose' },
    tv_revoke_all_user_sessions: { label: 'Thu hồi TV User', tone: 'rose' },
    tv_revoke_all_fleet: { label: 'Ngắt toàn bộ TV', tone: 'rose' },
    tv_bulk_revoke: { label: 'Thu hồi hàng loạt', tone: 'amber' },
    tv_bulk_ban: { label: 'Khóa hàng loạt', tone: 'rose' },
    tv_cancel_pair_code: { label: 'Hủy mã QR', tone: 'amber' },
    tv_bulk_cancel_pairs: { label: 'Hủy QR hàng loạt', tone: 'amber' },
    tv_cancel_all_live_pairs: { label: 'Xóa sạch QR sống', tone: 'rose' },
    tv_ip_block: { label: 'Chặn IP /24', tone: 'rose' },
    tv_ip_unblock: { label: 'Gỡ chặn IP', tone: 'emerald' },
    tv_clear_cache: { label: 'Xóa Cache TV', tone: 'sky' },
    tv_export_data: { label: 'Xuất báo cáo', tone: 'indigo' }
  };

  const CRITICAL_FIELD_LABELS = {
    apkDownloadUrl: 'Link tải APK',
    apkSha256: 'Mã băm SHA-256 APK',
    maintenanceMode: 'Chế độ bảo trì (503)',
    forceUpdate: 'Ép cập nhật (426)',
    pausePairing: 'Tạm dừng ghép QR',
    pauseTvLogin: 'Tạm dừng ĐN mật khẩu TV',
    pauseTaiAppDownload: 'Tạm ẩn nút tải /tai-app',
    disableGuestTv: 'Tắt chế độ Khách TV',
    pauseTvEnrichment: 'Tắt tra TMDB/Wiki TV',
    blockCountryMismatchPair: 'Chặn QR khác quốc gia',
    activationCodeEnabled: 'Cổng Mã kích hoạt Admin (Legacy)'
  };

  const KILL_SWITCH_DEFS = [
    { field: 'maintenanceMode', inputId: 'cfgMaintenanceMode', requiresPin: true, blocking: true },
    { field: 'forceUpdate', inputId: 'cfgForceUpdate', requiresPin: true, blocking: false },
    { field: 'pausePairing', inputId: 'cfgPausePairing', requiresPin: true, blocking: true },
    { field: 'pauseTvLogin', inputId: 'cfgPauseTvLogin', requiresPin: true, blocking: true },
    { field: 'pauseTaiAppDownload', inputId: 'cfgPauseTaiAppDownload', requiresPin: true, blocking: true },
    { field: 'disableGuestTv', inputId: 'cfgDisableGuestTv', requiresPin: true, blocking: true },
    { field: 'pauseTvEnrichment', inputId: 'cfgPauseTvEnrichment', requiresPin: true, blocking: false },
    { field: 'blockCountryMismatchPair', inputId: 'cfgBlockCountryMismatchPair', requiresPin: true, blocking: false },
    { field: 'activationCodeEnabled', inputId: 'cfgActivationCodeEnabled', requiresPin: false, blocking: false }
  ];

  const SSE_RECONNECT_BACKOFF_MS = [2500, 5000, 10000, 20000, 30000];
  const SSE_DEVICES_DEBOUNCE_MS = 3500;
  const SSE_OVERVIEW_DEBOUNCE_MS = 4000;
  const SSE_PAIRS_DEBOUNCE_MS = 2000;
  const MAX_FEED_EVENTS = 20;
  const MAX_VISIBLE_FEED_CHIPS = 8;

  const VALID_TABS = ['overview', 'devices', 'pair-logs', 'config', 'audit-logs'];

  const TAB_META = {
    overview: {
      slug: '',
      subTitle: 'Tổng Quan & Phân Tích',
      breadcrumb: 'Smart TV & Thiết Bị'
    },
    devices: {
      slug: 'thiet-bi',
      subTitle: 'Thiết Bị TV',
      breadcrumb: 'Smart TV · Thiết Bị TV'
    },
    'pair-logs': {
      slug: 'nhat-ky-qr',
      subTitle: 'Nhật Ký Ghép Mã QR',
      breadcrumb: 'Smart TV · Nhật Ký Ghép Mã QR'
    },
    config: {
      slug: 'cau-hinh',
      subTitle: 'Cấu Hình & Phát Hành APK',
      breadcrumb: 'Smart TV · Cấu Hình & Phát Hành APK'
    },
    'audit-logs': {
      slug: '',
      queryTab: 'audit-logs',
      subTitle: 'Nhật Ký & Xuất Dữ Liệu',
      breadcrumb: 'Smart TV · Nhật Ký & Xuất Dữ Liệu'
    }
  };

  const SUB_PATH_TO_TAB = {
    '': 'overview',
    'tong-quan': 'overview',
    'overview': 'overview',
    'thiet-bi': 'devices',
    'devices': 'devices',
    'nhat-ky-qr': 'pair-logs',
    'pair-logs': 'pair-logs',
    'cau-hinh': 'config',
    'config': 'config',
    'audit-logs': 'audit-logs',
    'audit': 'audit-logs',
    'nhat-ky': 'audit-logs'
  };

  const VALID_DEVICE_CHIPS = [
    'all',
    'online',
    'watching',
    'active',
    'overLimit',
    'guest',
    'qr',
    'password',
    'revoked',
    'banned'
  ];
  const VALID_PAIR_STATUSES = ['all', 'live', 'confirmed', 'rejected', 'expired', 'mismatch'];

  const state = {
    initialized: false,
    activeTab: 'overview',
    doughnutMode: 'platform',
    overviewData: null,
    configCache: null,

    // Devices tab state
    devPage: 1,
    devLimit: 25,
    devChip: 'all',
    devSearch: '',
    devBrand: '',
    devPlatform: '',
    devSearchTimer: null,
    includeInactiveBans: false,
    devicesById: new Map(),
    selectedDeviceKeys: new Set(),

    // IP Blocklist sub-panel state
    ipBlocklistOpen: false,
    blockedIps: [],

    // Pair logs tab state
    pairPage: 1,
    pairLimit: 25,
    pairStatus: 'all',
    pairSearch: '',
    pairSearchTimer: null,
    pairRowsById: new Map(),
    selectedPairIds: new Set(),

    // Audit logs tab state (Tab 5)
    auditPage: 1,
    auditLimit: 25,
    auditAction: 'all',
    auditSearch: '',
    auditFrom: '',
    auditTo: '',
    auditSearchTimer: null,

    // Charts & fallback timer
    doughnutChart: null,
    trendChart: null,
    liveTimer: null,

    // SSE Realtime stream & debounced refreshers
    sseSource: null,
    sseState: 'connecting',
    sseRetryCount: 0,
    sseReconnectTimer: null,
    visibilityHandler: null,
    lastOnlineTotal: 0,
    lastOnlineAuthed: 0,
    lastOnlineGuest: 0,
    lastWatchingCount: 0,
    overviewRefreshTimer: null,
    devicesRefreshTimer: null,
    pairsRefreshTimer: null,
    inspectorRefreshTimer: null,
    feedPulseTimer: null,
    kpiFlashTimers: new Map(),

    // Live activity feed strip
    recentEvents: [],
    feedTrayOpen: false,

    // Open Device Inspector drawer context (for realtime updates)
    openInspector: null,

    // Config studio dirty tracking & delegated listeners
    configDirty: false,
    configPaneEl: null,
    configFormHandler: null,
    beforeUnloadHandler: null,

    tabLoaded: {
      overview: false,
      devices: false,
      'pair-logs': false,
      config: false,
      'audit-logs': false
    }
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

  function escAttr(str) {
    return esc(String(str ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, ' '));
  }

  function toast(msg, type) {
    const core = getCore();
    if (typeof core.showToast === 'function') {
      core.showToast(msg, type || 'info');
    }
  }

  function requirePinModal(core) {
    if (core && typeof core.openTvSecurityPinModal === 'function') {
      return true;
    }
    toast('Chưa tải xong module PIN bảo mật, vui lòng nhấn Ctrl+F5 tải lại trang.', 'error');
    return false;
  }

  function buildRealtimeToast(baseMsg, deliveredCount) {
    const msg = String(baseMsg || '').trim();
    if (typeof deliveredCount !== 'number' || !Number.isFinite(deliveredCount)) {
      return msg;
    }
    if (/đồng bộ tức thì|smart tv đang mở|tv đang mở/i.test(msg)) {
      return msg;
    }
    if (deliveredCount > 0) {
      return `${msg} — Đã đồng bộ tức thì tới ${fmtNumber(deliveredCount)} Smart TV đang mở.`;
    }
    return `${msg} (0 Smart TV đang mở SSE, sẽ tự đồng bộ khi kết nối).`;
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
      return localStorage.getItem('aphim_admin_token') || '';
    } catch (_) {
      return '';
    }
  }

  function getSignal() {
    const core = getCore();
    return typeof core.getPageSignal === 'function' ? core.getPageSignal() : undefined;
  }

  function fmtNumber(n) {
    return new Intl.NumberFormat('vi-VN').format(Number(n) || 0);
  }

  function fmtDateTime(val) {
    if (!val) return '—';
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function fmtRelTime(val) {
    if (!val) return '—';
    const d = new Date(val);
    const ts = d.getTime();
    if (Number.isNaN(ts)) return '—';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 45) return 'Vừa xong';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)} phút trước`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} giờ trước`;
    const days = Math.floor(diffSec / 86400);
    if (days < 30) return `${days} ngày trước`;
    return fmtDateTime(val);
  }

  function shortId(id, len) {
    const s = String(id || '').trim();
    if (!s) return '—';
    const max = len || 14;
    return s.length <= max ? s : s.slice(0, max) + '...';
  }

  function platformIconName(platform) {
    switch (String(platform || '').toLowerCase()) {
      case 'android-tv': return 'tv';
      case 'android-box': return 'hard-drive';
      case 'tizen': return 'monitor';
      case 'webos': return 'monitor-play';
      default: return 'globe';
    }
  }

  function platformLabel(platform, fallback) {
    const key = String(platform || '').toLowerCase();
    if (PLATFORM_NAMES[key]) return PLATFORM_NAMES[key];
    return fallback || 'Web TV';
  }

  function computeDurationIso(durKey) {
    const now = Date.now();
    if (durKey === '1h') return new Date(now + 1 * 3600 * 1000).toISOString();
    if (durKey === '24h') return new Date(now + 24 * 3600 * 1000).toISOString();
    if (durKey === '7d') return new Date(now + 7 * 24 * 3600 * 1000).toISOString();
    if (durKey === '30d') return new Date(now + 30 * 24 * 3600 * 1000).toISOString();
    return null;
  }

  async function tvApi(path, opts) {
    const options = opts || {};
    const method = (options.method || 'GET').toUpperCase();
    const headers = Object.assign(
      { 'Accept': 'application/json' },
      options.headers || {}
    );
    const token = getToken();
    if (token) headers['Authorization'] = 'Bearer ' + token;
    if (options.body && typeof options.body === 'object' && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    const fetchOpts = {
      method,
      headers,
      credentials: 'same-origin'
    };
    if (method === 'GET' && !options.noAbort) {
      const sig = getSignal();
      if (sig) fetchOpts.signal = sig;
    }
    if (options.body !== undefined) {
      fetchOpts.body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
    }

    const res = await fetch('/api/admin/tv' + path, fetchOpts);
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  async function copyText(text, label) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(String(text));
      toast(`Đã sao chép ${label || 'nội dung'}!`, 'success');
    } catch (_) {
      toast('Không thể sao chép tự động trên trình duyệt này.', 'warning');
    }
  }

  function setText(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  }

  function renderTableErrorRow(tbody, colspan, title, subtitle, retryCall) {
    if (!tbody) return;
    const retryHtml = retryCall
      ? `<button type="button" class="tv-error-retry-btn" onclick="${retryCall}"><i data-lucide="refresh-cw"></i><span>Thử lại</span></button>`
      : '';
    tbody.innerHTML = `
      <tr>
        <td colspan="${Number(colspan) || 6}" class="tv-empty-cell tv-error-cell">
          <i data-lucide="alert-circle"></i>
          <div class="tv-empty-title">${esc(title || 'Không thể tải dữ liệu')}</div>
          ${subtitle ? `<div class="tv-empty-sub">${esc(subtitle)}</div>` : ''}
          ${retryHtml}
        </td>
      </tr>
    `;
    renderIcons(tbody);
  }

  // ─── REALTIME SSE ENGINE & LIVE FEED STRIP ─────────────────────────────────

  function setRealtimePillState(mode, onlineCount) {
    state.sseState = mode;
    const pill = document.getElementById('tvRealtimeStatusPill');
    const textEl = document.getElementById('tvRealtimeStatusText');
    if (!pill || !textEl) return;

    const count = Math.max(0, Number(onlineCount !== undefined ? onlineCount : state.lastOnlineTotal) || 0);
    pill.classList.remove('is-live', 'is-connecting', 'is-reconnecting');

    if (mode === 'live') {
      pill.classList.add('is-live');
      textEl.textContent = `Realtime Live · ${fmtNumber(count)} TV`;
    } else if (mode === 'reconnecting') {
      pill.classList.add('is-reconnecting');
      textEl.textContent = `SSE · Đang kết nối lại (${fmtNumber(count)} TV)`;
    } else {
      pill.classList.add('is-connecting');
      textEl.textContent = 'Realtime SSE · Đang kết nối';
    }
  }

  function flashKpiCard(cardId) {
    const card = document.getElementById(cardId);
    if (!card) return;
    const prevTimer = state.kpiFlashTimers.get(cardId);
    if (prevTimer) clearTimeout(prevTimer);

    card.classList.remove('is-live-flash');
    void card.offsetWidth;
    card.classList.add('is-live-flash');

    const t = setTimeout(() => {
      card.classList.remove('is-live-flash');
      state.kpiFlashTimers.delete(cardId);
    }, 980);
    state.kpiFlashTimers.set(cardId, t);
  }

  function applySseStats(sseStats) {
    if (!sseStats || typeof sseStats !== 'object') return;
    const tvTotal = Math.max(0, Number(sseStats.tvStreamCount || 0));
    const tvAuthed = Math.max(0, Number(sseStats.tvAuthedStreamCount ?? Math.max(0, tvTotal - Number(sseStats.tvGuestStreamCount || 0))));
    const tvGuest = Math.max(0, Number(sseStats.tvGuestStreamCount || 0));
    const adminTotal = Math.max(0, Number(sseStats.adminStreamCount || 0));
    setText(
      'tvSseStatsSummary',
      `TV SSE: ${fmtNumber(tvTotal)} (${fmtNumber(tvAuthed)} TV / ${fmtNumber(tvGuest)} Khách) · Admin SSE: ${fmtNumber(adminTotal)}`
    );
  }

  function applyOnlineStats(rawStats, shouldFlash) {
    if (!rawStats || typeof rawStats !== 'object') return;
    const onlineAuthed = Math.max(0, Number(rawStats.onlineAuthed ?? rawStats.authed ?? rawStats.authenticated ?? 0) || 0);
    const onlineGuest = Math.max(0, Number(rawStats.onlineGuest ?? rawStats.guest ?? rawStats.guests ?? 0) || 0);
    const onlineTotal = Math.max(0, Number(rawStats.onlineTotal ?? rawStats.total ?? (onlineAuthed + onlineGuest)) || 0);
    const hasWatching = rawStats.watchingCount !== undefined || rawStats.watchingTotal !== undefined || rawStats.watching !== undefined;
    const watchingCount = hasWatching
      ? Math.max(0, Number(rawStats.watchingCount ?? rawStats.watchingTotal ?? rawStats.watching ?? 0) || 0)
      : state.lastWatchingCount;

    const changed = onlineTotal !== state.lastOnlineTotal
      || onlineAuthed !== state.lastOnlineAuthed
      || onlineGuest !== state.lastOnlineGuest;
    const watchingChanged = hasWatching && watchingCount !== state.lastWatchingCount;

    state.lastOnlineTotal = onlineTotal;
    state.lastOnlineAuthed = onlineAuthed;
    state.lastOnlineGuest = onlineGuest;
    if (hasWatching) state.lastWatchingCount = watchingCount;

    setText('tvKpiOnlineTotal', fmtNumber(onlineTotal));
    setText('tvKpiOnlineSub', `${fmtNumber(onlineAuthed)} Thành viên · ${fmtNumber(onlineGuest)} Khách`);
    if (hasWatching) {
      setText('tvKpiWatchingCount', fmtNumber(watchingCount));
    }

    if (state.sseState === 'live') {
      setRealtimePillState('live', onlineTotal);
    }

    if (typeof getCore().updateSidebarTvBadge === 'function') {
      getCore().updateSidebarTvBadge(onlineTotal);
    }

    if (shouldFlash || changed) {
      flashKpiCard('tvKpiCardOnline');
    }
    if (shouldFlash && watchingChanged) {
      flashKpiCard('tvKpiCardWatching');
    }
  }

  function normalizeFeedEvent(raw, fallbackType) {
    if (!raw || typeof raw !== 'object') return null;
    const ts = Number(raw.ts) || Date.now();
    const type = String(raw.type || fallbackType || 'event').trim();
    const title = String(raw.title || 'Sự kiện Smart TV').trim();
    const detail = String(raw.detail || '').trim();
    const brand = String(raw.brand || '').trim();
    const tvId = String(raw.tvId || raw.tv_id || '').trim();
    const userEmail = String(raw.userEmail || raw.user_email || '').trim();
    const level = String(raw.level || 'info').trim().toLowerCase();
    const id = String(raw.id || `${type}:${tvId || ''}:${title}:${ts}`);
    return { id, type, title, detail, brand, tvId, userEmail, level, ts };
  }

  function mapEventTone(evt) {
    const lvl = String(evt?.level || '').toLowerCase();
    const type = String(evt?.type || '').toLowerCase();
    if (lvl === 'danger' || lvl === 'error' || lvl === 'urgent' || lvl === 'critical' || type === 'device_banned') return 'rose';
    if (lvl === 'warning' || lvl === 'warn' || type === 'session_revoked') return 'amber';
    if (type === 'pair_event' || type === 'config_updated' || type === 'policy_updated') return 'indigo';
    return 'emerald';
  }

  function mapTimeTagLevelClass(evt) {
    const tone = mapEventTone(evt);
    if (tone === 'rose') return 'level-danger';
    if (tone === 'amber') return 'level-warning';
    if (tone === 'indigo') return 'level-indigo';
    return '';
  }

  function pushLiveFeedEvents(events, pulseStrip) {
    const list = Array.isArray(events) ? events : [events];
    let added = false;

    for (let i = list.length - 1; i >= 0; i--) {
      const norm = normalizeFeedEvent(list[i]);
      if (!norm) continue;
      const existingIdx = state.recentEvents.findIndex((e) => e.id === norm.id);
      if (existingIdx !== -1) {
        state.recentEvents.splice(existingIdx, 1);
      }
      state.recentEvents.unshift(norm);
      added = true;
    }

    if (state.recentEvents.length > MAX_FEED_EVENTS) {
      state.recentEvents.length = MAX_FEED_EVENTS;
    }

    renderLiveFeedStrip();

    if (added && pulseStrip) {
      const strip = document.getElementById('tvLiveFeedStrip');
      if (strip) {
        clearTimeout(state.feedPulseTimer);
        strip.classList.remove('is-pulse');
        void strip.offsetWidth;
        strip.classList.add('is-pulse');
        state.feedPulseTimer = setTimeout(() => {
          strip.classList.remove('is-pulse');
        }, 900);
      }
    }
  }

  function renderLiveFeedStrip() {
    const latestEl = document.getElementById('tvLiveLatestEvent');
    const countEl = document.getElementById('tvLiveFeedCount');
    const chipsListEl = document.getElementById('tvLiveFeedChipsList');
    const events = state.recentEvents;

    if (countEl) {
      countEl.textContent = `${fmtNumber(events.length)} sự kiện`;
    }

    if (latestEl) {
      if (events.length === 0) {
        latestEl.innerHTML = `
          <span class="tv-live-time-tag">Realtime</span>
          <span class="tv-live-msg">Đang lắng nghe sự kiện phát phim, ghép mã QR và đồng bộ cấu hình từ Smart TV...</span>
        `;
      } else {
        const latest = events[0];
        const tagCls = mapTimeTagLevelClass(latest);
        const detailPart = latest.detail ? ` &mdash; ${esc(latest.detail)}` : '';
        latestEl.innerHTML = `
          <span class="tv-live-time-tag ${tagCls}">${esc(fmtRelTime(latest.ts))}</span>
          <span class="tv-live-msg" title="${esc(latest.title + (latest.detail ? ' — ' + latest.detail : ''))}"><strong>${esc(latest.title)}</strong>${detailPart}</span>
        `;
      }
    }

    if (chipsListEl) {
      if (events.length === 0) {
        chipsListEl.innerHTML = '<div class="tv-live-chips-empty">Chưa ghi nhận sự kiện realtime nào trong phiên làm việc hiện tại.</div>';
      } else {
        chipsListEl.innerHTML = events.slice(0, MAX_VISIBLE_FEED_CHIPS).map((evt, idx) => {
          const tone = mapEventTone(evt);
          const sub = [evt.detail, fmtRelTime(evt.ts)].filter(Boolean).join(' · ');
          return `
            <button type="button" class="tv-live-chip" onclick="window.SmartTvAdmin && window.SmartTvAdmin.onLiveFeedChipClick(${idx})" title="${esc(evt.title + (evt.detail ? ' — ' + evt.detail : ''))}">
              <span class="tv-live-chip-dot ${tone}" aria-hidden="true"></span>
              <span class="tv-live-chip-body">
                <span class="tv-live-chip-title">${esc(evt.title)}</span>
                <span class="tv-live-chip-meta">${esc(sub)}</span>
              </span>
            </button>
          `;
        }).join('');
      }
    }
  }

  function toggleLiveFeedTray() {
    state.feedTrayOpen = !state.feedTrayOpen;
    const tray = document.getElementById('tvLiveFeedChipsTray');
    const btn = document.getElementById('btnToggleLiveFeedDrawer');
    const label = document.getElementById('tvLiveExpandLabel');
    if (tray) tray.hidden = !state.feedTrayOpen;
    if (btn) btn.setAttribute('aria-expanded', String(state.feedTrayOpen));
    if (label) label.textContent = state.feedTrayOpen ? 'Thu gọn' : 'Gần đây';
  }

  function onLiveFeedChipClick(index) {
    const evt = state.recentEvents[index];
    if (!evt) return;
    if (evt.type === 'pair_event') {
      switchTab('pair-logs');
    } else if (evt.type === 'config_updated' || evt.type === 'policy_updated') {
      switchTab('config');
    } else if (evt.tvId) {
      state.devSearch = evt.tvId;
      state.devChip = 'all';
      state.devPage = 1;
      const input = document.getElementById('tvDeviceSearchInput');
      if (input) input.value = evt.tvId;
      syncDeviceChipUI();
      switchTab('devices');
    } else {
      switchTab('devices');
    }
  }

  function synthesizeActivity(eventName, payload) {
    if (payload && payload.activity && typeof payload.activity === 'object') {
      return payload.activity;
    }
    const ts = Number(payload?.ts) || Date.now();
    const item = payload?.item || {};
    const label = item.deviceName || [item.brand, item.model].filter(Boolean).join(' ') || payload?.tvId || 'Smart TV';

    if (eventName === 'presence_update') {
      const act = String(payload?.action || '').toLowerCase();
      if (act === 'offline' || act === 'disconnected') {
        return { type: 'presence_update', title: `${label} vừa ngắt kết nối`, detail: item.userEmail || 'Smart TV Offline', tvId: item.tvId || '', level: 'info', ts };
      }
      if (item.state === 'watching') {
        return { type: 'presence_update', title: `${label} vừa bắt đầu xem phim`, detail: item.watchingSlug ? `Phim: ${item.watchingSlug}` : (item.userEmail || 'Đang phát video'), tvId: item.tvId || '', level: 'success', ts };
      }
      return { type: 'presence_update', title: `${label} đang trực tuyến`, detail: item.userEmail || 'Khách chưa đăng nhập', tvId: item.tvId || '', level: 'success', ts };
    }
    if (eventName === 'pair_event') {
      const act = String(payload?.action || payload?.final_status || '').toLowerCase();
      const map = {
        created: 'Tạo mã ghép QR mới',
        scanned: 'Đã quét mã QR trên điện thoại',
        confirmed: 'Đã xác nhận ghép mã QR',
        consumed: 'Hoàn tất đăng nhập TV qua QR',
        rejected: 'Từ chối ghép mã QR',
        blocked: 'Chặn yêu cầu ghép mã QR',
        cancelled: 'Admin đã hủy mã QR'
      };
      return { type: 'pair_event', title: map[act] || 'Cập nhật ghép mã QR', detail: payload?.code_hint ? `Mã ${payload.code_hint}` : '', tvId: payload?.tv_id || payload?.tvId || '', level: (act === 'rejected' || act === 'blocked') ? 'warning' : 'info', ts };
    }
    if (eventName === 'session_revoked') {
      return { type: 'session_revoked', title: 'Thu hồi phiên Smart TV', detail: payload?.deliveredCount ? `Đã ngắt tức thì ${payload.deliveredCount} TV` : (payload?.reason || 'Đăng xuất từ xa'), tvId: payload?.tvId || '', level: 'warning', ts };
    }
    if (eventName === 'device_banned') {
      return { type: 'device_banned', title: `Khóa cứng thiết bị ${payload?.tvId || 'Smart TV'}`, detail: payload?.reason || 'Bị chặn phần cứng', tvId: payload?.tvId || '', level: 'danger', ts };
    }
    if (eventName === 'device_unbanned') {
      return { type: 'device_unbanned', title: `Mở khóa thiết bị ${payload?.tvId || 'Smart TV'}`, detail: 'Cho phép kết nối lại', tvId: payload?.tvId || '', level: 'success', ts };
    }
    if (eventName === 'config_updated') {
      const ver = payload?.configVersion || payload?.remote?.configVersion || '';
      const deliv = Number(payload?.deliveredCount ?? 0);
      return { type: 'config_updated', title: `Đồng bộ cấu hình TV${ver ? ' v' + ver : ''}`, detail: `Đã đẩy tức thì tới ${fmtNumber(deliv)} Smart TV`, level: 'info', ts };
    }
    if (eventName === 'policy_updated') {
      return { type: 'policy_updated', title: 'Cập nhật chính sách giới hạn TV', detail: 'Áp dụng ngay trên toàn hệ thống', level: 'info', ts };
    }
    return null;
  }

  function scheduleOverviewRefresh(delayMs) {
    clearTimeout(state.overviewRefreshTimer);
    state.overviewRefreshTimer = setTimeout(() => {
      if (!state.initialized || !document.getElementById('tvAdminPageRoot')) return;
      loadOverview(true);
    }, delayMs || SSE_OVERVIEW_DEBOUNCE_MS);
  }

  function scheduleDevicesRefresh(delayMs) {
    if (state.activeTab !== 'devices') return;
    clearTimeout(state.devicesRefreshTimer);
    state.devicesRefreshTimer = setTimeout(() => {
      if (!state.initialized || state.activeTab !== 'devices') return;
      loadDevices(true);
    }, delayMs || SSE_DEVICES_DEBOUNCE_MS);
  }

  function schedulePairLogsRefresh(delayMs) {
    if (state.activeTab !== 'pair-logs') return;
    clearTimeout(state.pairsRefreshTimer);
    state.pairsRefreshTimer = setTimeout(() => {
      if (!state.initialized || state.activeTab !== 'pair-logs') return;
      loadPairLogs(true);
    }, delayMs || SSE_PAIRS_DEBOUNCE_MS);
  }

  function maybeRefreshOpenInspector(payload) {
    if (!state.openInspector || !state.openInspector.key) return;
    const drawer = document.getElementById('slideDrawer');
    if (!drawer || !drawer.classList.contains('open')) {
      state.openInspector = null;
      return;
    }

    const matchSid = payload?.sid || payload?.sessionId || payload?.item?.sid || '';
    const matchTvId = payload?.tvId || payload?.tv_id || payload?.item?.tvId || '';
    const matchHw = payload?.hardwareId || payload?.hardware_id || payload?.item?.hardwareId || '';
    const cur = state.openInspector;

    const isMatch = Boolean(
      (matchSid && cur.sid && String(matchSid) === String(cur.sid)) ||
      (matchTvId && cur.tvId && String(matchTvId) === String(cur.tvId)) ||
      (matchHw && cur.hardwareId && String(matchHw) === String(cur.hardwareId))
    );
    if (!isMatch) return;

    clearTimeout(state.inspectorRefreshTimer);
    state.inspectorRefreshTimer = setTimeout(() => {
      if (!state.openInspector || !document.getElementById('slideDrawer')?.classList.contains('open')) return;
      openDeviceInspector(state.openInspector.key, true);
    }, 600);
  }

  function parseSseData(event) {
    if (!event || !event.data) return {};
    try {
      return JSON.parse(event.data);
    } catch (_) {
      return {};
    }
  }

  function buildAdminStreamUrl() {
    // P0-3: Cookie-only auth (HttpOnly aphim_admin_session) — never append ?token= to URL
    return '/api/admin/tv/stream';
  }

  function closeSseStream() {
    clearTimeout(state.sseReconnectTimer);
    state.sseReconnectTimer = null;
    if (state.sseSource) {
      try { state.sseSource.close(); } catch (_) {}
      state.sseSource = null;
    }
  }

  function connectSseStream() {
    if (typeof window.EventSource === 'undefined') {
      setRealtimePillState('live', state.lastOnlineTotal);
      return;
    }
    if (!state.initialized || !document.getElementById('tvAdminPageRoot')) return;

    closeSseStream();

    // Pause shell-level sidebar badge stream to keep strictly 1 SSE connection per tab
    if (typeof getCore().pauseSidebarTvStream === 'function') {
      getCore().pauseSidebarTvStream();
    }

    setRealtimePillState(state.sseRetryCount > 0 ? 'reconnecting' : 'connecting', state.lastOnlineTotal);

    let es;
    try {
      es = new window.EventSource(buildAdminStreamUrl(), { withCredentials: true });
    } catch (_) {
      setRealtimePillState('reconnecting', state.lastOnlineTotal);
      return;
    }
    state.sseSource = es;

    es.onopen = () => {
      state.sseRetryCount = 0;
    };

    es.addEventListener('init', (ev) => {
      state.sseRetryCount = 0;
      const payload = parseSseData(ev);
      const stats = payload.onlineStats || payload.stats || payload;
      applyOnlineStats(stats, false);
      if (payload.sseStats) applySseStats(payload.sseStats);
      setRealtimePillState('live', state.lastOnlineTotal);

      if (payload.configVersion) {
        updateConfigVersionOnly(payload.configVersion);
      }
      if (Array.isArray(payload.recentEvents) && payload.recentEvents.length > 0) {
        pushLiveFeedEvents(payload.recentEvents, false);
      }
    });

    es.addEventListener('presence_update', (ev) => {
      const payload = parseSseData(ev);
      const stats = payload.stats || payload.onlineStats || null;
      if (stats) {
        applyOnlineStats(stats, true);
      }
      if (payload.sseStats) applySseStats(payload.sseStats);
      setRealtimePillState('live', state.lastOnlineTotal);

      const act = synthesizeActivity('presence_update', payload);
      if (act) pushLiveFeedEvents(act, true);

      // P1-1: Debounce DB refresh to 3500ms so TV heartbeat/reconnect bursts never hammer MongoDB
      scheduleDevicesRefresh(SSE_DEVICES_DEBOUNCE_MS);
      maybeRefreshOpenInspector(payload);
    });

    es.addEventListener('pair_event', (ev) => {
      const payload = parseSseData(ev);
      flashKpiCard('tvKpiCardQr');

      const act = synthesizeActivity('pair_event', payload);
      if (act) pushLiveFeedEvents(act, true);

      scheduleOverviewRefresh(SSE_OVERVIEW_DEBOUNCE_MS);
      schedulePairLogsRefresh(SSE_PAIRS_DEBOUNCE_MS);
    });

    es.addEventListener('session_revoked', (ev) => {
      const payload = parseSseData(ev);
      if (payload.stats || payload.onlineStats) {
        applyOnlineStats(payload.stats || payload.onlineStats, true);
      } else {
        flashKpiCard('tvKpiCardOnline');
      }
      flashKpiCard('tvKpiCardRegistered');

      const act = synthesizeActivity('session_revoked', payload);
      if (act) pushLiveFeedEvents(act, true);

      scheduleOverviewRefresh(SSE_OVERVIEW_DEBOUNCE_MS);
      scheduleDevicesRefresh(SSE_DEVICES_DEBOUNCE_MS);
      maybeRefreshOpenInspector(payload);
    });

    es.addEventListener('device_banned', (ev) => {
      const payload = parseSseData(ev);
      if (payload.stats || payload.onlineStats) {
        applyOnlineStats(payload.stats || payload.onlineStats, true);
      }
      flashKpiCard('tvKpiCardBanned');

      const act = synthesizeActivity('device_banned', payload);
      if (act) pushLiveFeedEvents(act, true);

      scheduleOverviewRefresh(SSE_OVERVIEW_DEBOUNCE_MS);
      scheduleDevicesRefresh(SSE_DEVICES_DEBOUNCE_MS);
      maybeRefreshOpenInspector(payload);
    });

    es.addEventListener('device_unbanned', (ev) => {
      const payload = parseSseData(ev);
      flashKpiCard('tvKpiCardBanned');

      const act = synthesizeActivity('device_unbanned', payload);
      if (act) pushLiveFeedEvents(act, true);

      scheduleOverviewRefresh(SSE_OVERVIEW_DEBOUNCE_MS);
      scheduleDevicesRefresh(SSE_DEVICES_DEBOUNCE_MS);
      maybeRefreshOpenInspector(payload);
    });

    es.addEventListener('config_updated', (ev) => {
      const payload = parseSseData(ev);
      if (payload.remote) {
        if (!state.configCache) state.configCache = {};
        state.configCache.remote = payload.remote;
        updateConfigStatusChip(payload.remote);
        if (!state.configDirty && state.tabLoaded.config) {
          populateConfigForm({
            policy: state.configCache.policy || {},
            remote: payload.remote,
            pinStatus: state.configCache.pinStatus
          });
        } else {
          syncConfigControlStates();
        }
      } else if (payload.configVersion) {
        updateConfigVersionOnly(payload.configVersion);
      }

      const act = synthesizeActivity('config_updated', payload);
      if (act) pushLiveFeedEvents(act, true);
    });

    es.addEventListener('policy_updated', (ev) => {
      const payload = parseSseData(ev);
      if (payload.policy) {
        if (!state.configCache) state.configCache = {};
        state.configCache.policy = payload.policy;
        if (!state.configDirty && state.tabLoaded.config && state.configCache.remote) {
          populateConfigForm({
            policy: payload.policy,
            remote: state.configCache.remote,
            pinStatus: state.configCache.pinStatus
          });
        }
      }

      const act = synthesizeActivity('policy_updated', payload);
      if (act) pushLiveFeedEvents(act, true);
    });

    es.onerror = () => {
      if (state.sseSource !== es) return;
      closeSseStream();
      if (!state.initialized || !document.getElementById('tvAdminPageRoot')) return;

      setRealtimePillState('reconnecting', state.lastOnlineTotal);
      const idx = Math.min(state.sseRetryCount, SSE_RECONNECT_BACKOFF_MS.length - 1);
      const waitMs = SSE_RECONNECT_BACKOFF_MS[idx];
      state.sseRetryCount++;

      state.sseReconnectTimer = setTimeout(() => {
        if (!state.initialized || !document.getElementById('tvAdminPageRoot')) return;
        if (document.hidden) return;
        connectSseStream();
      }, waitMs);
    };
  }

  // ─── LIFECYCLE ─────────────────────────────────────────────────────────────

  function destroyCharts() {
    if (state.doughnutChart) {
      try { state.doughnutChart.destroy(); } catch (_) {}
      state.doughnutChart = null;
    }
    if (state.trendChart) {
      try { state.trendChart.destroy(); } catch (_) {}
      state.trendChart = null;
    }
  }

  function destroy() {
    closeSseStream();
    destroyCharts();
    clearTimeout(state.devSearchTimer);
    clearTimeout(state.pairSearchTimer);
    clearTimeout(state.auditSearchTimer);
    clearTimeout(state.overviewRefreshTimer);
    clearTimeout(state.devicesRefreshTimer);
    clearTimeout(state.pairsRefreshTimer);
    clearTimeout(state.inspectorRefreshTimer);
    clearTimeout(state.feedPulseTimer);

    state.kpiFlashTimers.forEach((t) => clearTimeout(t));
    state.kpiFlashTimers.clear();

    if (state.liveTimer) {
      clearInterval(state.liveTimer);
      state.liveTimer = null;
    }
    if (state.visibilityHandler) {
      document.removeEventListener('visibilitychange', state.visibilityHandler);
      state.visibilityHandler = null;
    }
    if (state.beforeUnloadHandler) {
      window.removeEventListener('beforeunload', state.beforeUnloadHandler);
      state.beforeUnloadHandler = null;
    }
    if (state.configPaneEl && state.configFormHandler) {
      state.configPaneEl.removeEventListener('input', state.configFormHandler);
      state.configPaneEl.removeEventListener('change', state.configFormHandler);
    }
    state.configPaneEl = null;
    state.configFormHandler = null;
    state.configDirty = false;
    state.devicesById.clear();
    state.selectedDeviceKeys.clear();
    state.pairRowsById.clear();
    state.selectedPairIds.clear();
    state.openInspector = null;
    state.initialized = false;
  }

  // ─── URL SUB-ROUTE & FILTER HYDRATION ENGINE ───────────────────────────────

  function getSmartTvBasePath() {
    const root = document.getElementById('tvAdminPageRoot');
    const dataBase = root ? String(root.getAttribute('data-tv-base') || '').trim().replace(/\/+$/, '') : '';
    if (dataBase) return dataBase;
    const path = String(window.location.pathname || '').split('#')[0].split('?')[0].replace(/\/+$/, '');
    const match = path.match(/^(\/[^/]+\/smart-tv)(?:\/|$)/i);
    if (match && match[1]) return match[1];
    const pfx = String(window.ADMIN_PREFIX || '/aphim-quan-tri-2026').trim().replace(/\/+$/, '');
    return pfx + '/smart-tv';
  }

  function parseTabFromUrl(opts) {
    const allowDatasetFallback = !(opts && opts.useDatasetFallback === false);
    const base = getSmartTvBasePath().toLowerCase();
    const rawPath = String(window.location.pathname || '').split('#')[0].split('?')[0].replace(/\/+$/, '');
    const lowerPath = rawPath.toLowerCase();

    let subSeg = '';
    if (lowerPath.startsWith(base + '/')) {
      subSeg = lowerPath.slice(base.length + 1).split('/')[0] || '';
    } else {
      const m = lowerPath.match(/\/smart-tv\/([^/]+)/);
      if (m && m[1]) subSeg = m[1];
    }
    if (subSeg && SUB_PATH_TO_TAB[subSeg]) {
      return SUB_PATH_TO_TAB[subSeg];
    }

    try {
      const sp = new URLSearchParams(window.location.search || '');
      const qTab = String(sp.get('tab') || '').trim().toLowerCase();
      if (qTab && SUB_PATH_TO_TAB[qTab]) {
        return SUB_PATH_TO_TAB[qTab];
      }
    } catch (_) {}

    if (allowDatasetFallback) {
      const root = document.getElementById('tvAdminPageRoot');
      const initTab = String(root?.dataset?.initialTab || '').trim().toLowerCase();
      if (VALID_TABS.includes(initTab)) {
        return initTab;
      }
    }

    return 'overview';
  }

  function buildTabUrl(tabKey) {
    const key = VALID_TABS.includes(tabKey) ? tabKey : 'overview';
    const base = getSmartTvBasePath();
    const meta = TAB_META[key] || TAB_META.overview;
    const pathname = meta.slug ? `${base}/${meta.slug}` : base;
    const params = new URLSearchParams();

    if (meta.queryTab) {
      params.set('tab', meta.queryTab);
    }

    if (key === 'devices') {
      if (state.devPage > 1) params.set('page', String(state.devPage));
      if (state.devChip && state.devChip !== 'all') params.set('chip', state.devChip);
      if (state.devBrand) params.set('brand', state.devBrand);
      if (state.devPlatform) params.set('platform', state.devPlatform);
      if (state.devSearch) params.set('q', state.devSearch);
      if (state.devLimit && state.devLimit !== 25) params.set('limit', String(state.devLimit));
    } else if (key === 'pair-logs') {
      if (state.pairPage > 1) params.set('page', String(state.pairPage));
      if (state.pairStatus && state.pairStatus !== 'all') params.set('status', state.pairStatus);
      if (state.pairSearch) params.set('q', state.pairSearch);
    } else if (key === 'audit-logs') {
      if (state.auditPage > 1) params.set('page', String(state.auditPage));
      if (state.auditAction && state.auditAction !== 'all') params.set('action', state.auditAction);
      if (state.auditSearch) params.set('q', state.auditSearch);
      if (state.auditFrom) params.set('from', state.auditFrom);
      if (state.auditTo) params.set('to', state.auditTo);
    }

    const qs = params.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  }

  function syncUrl(tabKey, opts) {
    const options = opts || {};
    const key = VALID_TABS.includes(tabKey) ? tabKey : state.activeTab;
    const nextUrl = buildTabUrl(key);
    const currentUrl = window.location.pathname + window.location.search;
    if (nextUrl === currentUrl) return nextUrl;

    try {
      const historyState = { tvTab: key, url: nextUrl };
      if (options.replace) {
        window.history.replaceState(historyState, '', nextUrl);
      } else {
        window.history.pushState(historyState, '', nextUrl);
      }
    } catch (_) {}
    return nextUrl;
  }

  function updatePageTitleAndBreadcrumb(tabKey) {
    const key = VALID_TABS.includes(tabKey) ? tabKey : 'overview';
    const meta = TAB_META[key] || TAB_META.overview;
    document.title = `${meta.subTitle} — Smart TV & Thiết Bị | APhim Super Enterprise`;

    document.querySelectorAll('.admin-header .breadcrumb-current, .header-page-title, .admin-breadcrumb-current').forEach((el) => {
      el.textContent = meta.breadcrumb;
    });
  }

  function syncDeviceFiltersUI() {
    const searchInput = document.getElementById('tvDeviceSearchInput');
    if (searchInput) searchInput.value = state.devSearch || '';

    const brandSel = document.getElementById('tvBrandFilter');
    if (brandSel) {
      if (state.devBrand) {
        const lowerTarget = state.devBrand.toLowerCase();
        const existingOpt = Array.from(brandSel.options).find((o) => String(o.value || '').toLowerCase() === lowerTarget);
        if (existingOpt) {
          brandSel.value = existingOpt.value;
        } else {
          const opt = document.createElement('option');
          opt.value = state.devBrand;
          opt.textContent = state.devBrand;
          brandSel.appendChild(opt);
          brandSel.value = state.devBrand;
        }
      } else {
        brandSel.value = '';
      }
    }

    const platSel = document.getElementById('tvPlatformFilter');
    if (platSel) {
      const hasPlat = Array.from(platSel.options).some((o) => o.value === state.devPlatform);
      platSel.value = hasPlat ? state.devPlatform : '';
    }

    const sizeSel = document.getElementById('tvDevicesPageSize');
    if (sizeSel) {
      const limitStr = String(state.devLimit || 25);
      const hasLimit = Array.from(sizeSel.options).some((o) => o.value === limitStr);
      if (!hasLimit && state.devLimit >= 10 && state.devLimit <= 100) {
        const opt = document.createElement('option');
        opt.value = limitStr;
        opt.textContent = `${limitStr} dòng`;
        sizeSel.appendChild(opt);
      }
      sizeSel.value = limitStr;
    }

    const incToggle = document.getElementById('tvIncludeInactiveBansToggle');
    if (incToggle) incToggle.checked = Boolean(state.includeInactiveBans);

    syncDeviceChipUI();
  }

  function syncPairFiltersUI() {
    const searchInput = document.getElementById('tvPairSearchInput');
    if (searchInput) searchInput.value = state.pairSearch || '';
    syncPairChipUI();
  }

  function syncAuditFiltersUI() {
    setInputVal('tvAuditSearchInput', state.auditSearch || '');
    setInputVal('tvAuditActionFilter', state.auditAction || 'all');
    setInputVal('tvAuditFromInput', state.auditFrom || '');
    setInputVal('tvAuditToInput', state.auditTo || '');
  }

  function hydrateFiltersFromUrl(tabKey) {
    let sp;
    try {
      sp = new URLSearchParams(window.location.search || '');
    } catch (_) {
      return;
    }

    if (tabKey === 'devices') {
      const pageNum = parseInt(sp.get('page') || '', 10);
      state.devPage = Number.isFinite(pageNum) && pageNum >= 1 ? pageNum : 1;

      const rawChip = String(sp.get('chip') || '').trim();
      const matchedChip = VALID_DEVICE_CHIPS.find((c) => c.toLowerCase() === rawChip.toLowerCase());
      if (sp.get('overLimit') === '1' || sp.get('overLimit') === 'true') {
        state.devChip = 'overLimit';
      } else {
        state.devChip = matchedChip || 'all';
      }

      state.devBrand = String(sp.get('brand') || '').trim();
      state.devPlatform = String(sp.get('platform') || '').trim();
      state.devSearch = String(sp.get('q') || '').trim();

      const limitNum = parseInt(sp.get('limit') || '', 10);
      state.devLimit = (Number.isFinite(limitNum) && limitNum >= 10 && limitNum <= 100) ? limitNum : 25;

      syncDeviceFiltersUI();
    } else if (tabKey === 'pair-logs') {
      const pageNum = parseInt(sp.get('page') || '', 10);
      state.pairPage = Number.isFinite(pageNum) && pageNum >= 1 ? pageNum : 1;

      const rawStatus = String(sp.get('status') || '').trim().toLowerCase();
      state.pairStatus = VALID_PAIR_STATUSES.includes(rawStatus) ? rawStatus : 'all';

      state.pairSearch = String(sp.get('q') || '').trim();

      syncPairFiltersUI();
    } else if (tabKey === 'audit-logs') {
      const pageNum = parseInt(sp.get('page') || '', 10);
      state.auditPage = Number.isFinite(pageNum) && pageNum >= 1 ? pageNum : 1;
      state.auditAction = String(sp.get('action') || 'all').trim() || 'all';
      state.auditSearch = String(sp.get('q') || '').trim();
      state.auditFrom = String(sp.get('from') || '').trim();
      state.auditTo = String(sp.get('to') || '').trim();
      syncAuditFiltersUI();
    }
  }

  function applyTabDomState(tabKey, btnEl) {
    document.querySelectorAll('.tv-zone-tab').forEach((btn) => {
      const isMatch = btnEl ? btn === btnEl : btn.getAttribute('data-tv-tab') === tabKey;
      btn.classList.toggle('active', isMatch);
      btn.setAttribute('aria-selected', String(isMatch));
    });

    const paneMap = {
      overview: 'tvPaneOverview',
      devices: 'tvPaneDevices',
      'pair-logs': 'tvPanePairLogs',
      config: 'tvPaneConfig',
      'audit-logs': 'tvPaneAuditLogs'
    };
    Object.entries(paneMap).forEach(([key, id]) => {
      const pane = document.getElementById(id);
      if (pane) pane.classList.toggle('active', key === tabKey);
    });
  }

  function syncFromUrl() {
    if (!document.getElementById('tvAdminPageRoot')) return;
    const nextTab = parseTabFromUrl({ useDatasetFallback: false });
    hydrateFiltersFromUrl(nextTab);
    switchTab(nextTab, null, { skipHistory: true });
  }

  function init() {
    const root = document.getElementById('tvAdminPageRoot');
    if (!root) return;

    destroy();
    state.initialized = true;
    state.activeTab = 'overview';
    state.doughnutMode = 'platform';
    state.devPage = 1;
    state.devLimit = 25;
    state.devChip = 'all';
    state.devSearch = '';
    state.devBrand = '';
    state.devPlatform = '';
    state.includeInactiveBans = false;
    state.ipBlocklistOpen = false;
    state.blockedIps = [];
    state.pairPage = 1;
    state.pairStatus = 'all';
    state.pairSearch = '';
    state.auditPage = 1;
    state.auditAction = 'all';
    state.auditSearch = '';
    state.auditFrom = '';
    state.auditTo = '';
    state.sseRetryCount = 0;
    state.feedTrayOpen = false;
    state.recentEvents = [];
    state.openInspector = null;
    state.selectedDeviceKeys.clear();
    state.selectedPairIds.clear();
    state.tabLoaded = { overview: false, devices: false, 'pair-logs': false, config: false, 'audit-logs': false };

    renderIcons(root);
    bindConfigFormListeners();
    syncConfigControlStates();
    markConfigDirty(false);

    // Resolve initial tab from pathname -> ?tab= -> data-initial-tab -> 'overview'
    const initialTab = parseTabFromUrl({ useDatasetFallback: true });
    hydrateFiltersFromUrl(initialTab);
    updatePageTitleAndBreadcrumb(initialTab);
    if (typeof getCore().updateActiveSidebarNav === 'function') {
      getCore().updateActiveSidebarNav(window.location.pathname + window.location.search);
    }

    // Load overview (KPIs & badges) + config version status + open live SSE stream immediately
    loadOverview();
    if (initialTab !== 'config') {
      loadConfig(false);
    }
    connectSseStream();

    if (initialTab !== 'overview') {
      switchTab(initialTab, null, { skipHistory: true });
    } else {
      applyTabDomState('overview', null);
    }

    state.visibilityHandler = () => {
      if (!state.initialized || !document.getElementById('tvAdminPageRoot')) return;
      if (!document.hidden && !state.sseSource) {
        state.sseRetryCount = 0;
        connectSseStream();
      }
    };
    document.addEventListener('visibilitychange', state.visibilityHandler);

    state.beforeUnloadHandler = (ev) => {
      if (!state.initialized || !state.configDirty) return;
      ev.preventDefault();
      ev.returnValue = '';
      return '';
    };
    window.addEventListener('beforeunload', state.beforeUnloadHandler);

    // Gentle 45s safety sync (keeps relative timestamps & 7d trend fresh)
    state.liveTimer = setInterval(() => {
      if (document.hidden || !document.getElementById('tvAdminPageRoot')) return;
      renderLiveFeedStrip();
      loadOverview(true);
      if (state.activeTab === 'devices' && (state.devChip === 'online' || state.devChip === 'watching' || state.devChip === 'guest')) {
        loadDevices(true);
      } else if (state.activeTab === 'pair-logs' && state.pairStatus === 'live') {
        loadPairLogs(true);
      }
    }, 45000);
  }

  function switchTab(tabKey, btnEl, opts) {
    const isEventObj = opts && typeof opts === 'object' && typeof opts.preventDefault === 'function';
    const ev = isEventObj ? opts : (opts && opts.event);
    if (ev) {
      if (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey || (typeof ev.button === 'number' && ev.button !== 0)) {
        return;
      }
      if (typeof ev.preventDefault === 'function') ev.preventDefault();
    }
    const options = isEventObj ? {} : (opts || {});

    if (!VALID_TABS.includes(tabKey)) return;
    if (state.activeTab === 'config' && tabKey !== 'config' && state.configDirty) {
      toast('Lưu ý: Bạn vẫn còn thay đổi Cấu hình / Kill-Switch chưa lưu ở tab Cấu Hình & APK.', 'warning');
    }
    clearTimeout(state.devSearchTimer);
    clearTimeout(state.pairSearchTimer);
    clearTimeout(state.auditSearchTimer);
    state.activeTab = tabKey;

    applyTabDomState(tabKey, btnEl);
    updatePageTitleAndBreadcrumb(tabKey);

    if (!options.skipHistory) {
      syncUrl(tabKey, { replace: Boolean(options.replace) });
    }

    if (typeof getCore().updateActiveSidebarNav === 'function') {
      getCore().updateActiveSidebarNav(window.location.pathname + window.location.search);
    }

    if (tabKey === 'overview') {
      if (!state.tabLoaded.overview) loadOverview();
      else renderCharts();
    } else if (tabKey === 'devices') {
      loadDevices();
      if (state.ipBlocklistOpen) loadBlockedIps(false);
    } else if (tabKey === 'pair-logs') {
      loadPairLogs();
    } else if (tabKey === 'config') {
      if (!state.tabLoaded.config) loadConfig(false);
      else {
        updateBroadcastPreview();
        syncConfigControlStates();
      }
    } else if (tabKey === 'audit-logs') {
      loadAuditLogs();
    }
  }

  async function refreshAll(showFeedback) {
    const btn = document.getElementById('btnTvRefreshAll');
    if (btn && showFeedback) {
      btn.disabled = true;
      btn.innerHTML = '<i data-lucide="loader-2" class="spin"></i><span>Đang tải...</span>';
      renderIcons(btn);
    }
    try {
      const jobs = [loadOverview(false, Boolean(showFeedback))];
      let skippedConfigRefresh = false;
      if (state.activeTab === 'devices') {
        jobs.push(loadDevices());
        if (state.ipBlocklistOpen) jobs.push(loadBlockedIps(true));
      }
      if (state.activeTab === 'pair-logs') jobs.push(loadPairLogs());
      if (state.activeTab === 'config') {
        if (state.configDirty) {
          skippedConfigRefresh = true;
        } else {
          jobs.push(loadConfig(false));
        }
      }
      if (state.activeTab === 'audit-logs') jobs.push(loadAuditLogs());
      await Promise.all(jobs);
      if (!state.sseSource && state.initialized) {
        state.sseRetryCount = 0;
        connectSseStream();
      }
      if (showFeedback) {
        if (skippedConfigRefresh) {
          toast('Đã làm mới tổng quan — giữ nguyên các thay đổi Cấu hình / Kill-Switch chưa lưu của bạn.', 'warning');
        } else {
          toast('Đã cập nhật dữ liệu Smart TV mới nhất.', 'success');
        }
      }
    } finally {
      if (btn && showFeedback) {
        btn.disabled = false;
        btn.innerHTML = '<i data-lucide="refresh-cw"></i><span>Làm Mới</span>';
        renderIcons(btn);
      }
    }
  }

  function jumpToBroadcast() {
    switchTab('config');
    setTimeout(() => {
      const card = document.getElementById('tvBroadcastCard');
      if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const input = document.getElementById('cfgTickerText');
      if (input) input.focus();
    }, 80);
  }

  function quickFilterDevices(chip) {
    state.devChip = VALID_DEVICE_CHIPS.includes(chip) ? chip : 'all';
    state.devPage = 1;
    if (state.devChip !== 'banned') {
      state.includeInactiveBans = false;
    }
    syncDeviceChipUI();
    switchTab('devices');
  }

  function quickFilterPairs(status) {
    state.pairStatus = status || 'all';
    state.pairPage = 1;
    syncPairChipUI();
    switchTab('pair-logs');
  }

  function scrollToTopUsers() {
    const card = document.getElementById('tvTopUsersCard');
    if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function scrollToViolators() {
    const card = document.getElementById('tvConcurrentViolatorsCard');
    if (card && card.style.display !== 'none') {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      quickFilterDevices('watching');
    }
  }

  // ─── EMERGENCY ACTIONS & DEFAULT PIN BANNER ────────────────────────────────

  function renderDefaultPinBanner(pinStatus) {
    const banner = document.getElementById('tvDefaultPinBanner');
    if (!banner) return;
    const isDefault = Boolean(pinStatus && pinStatus.isDefault === true);
    banner.style.display = isDefault ? '' : 'none';
    if (isDefault) renderIcons(banner);
  }

  async function clearTvCaches() {
    const btn = document.getElementById('btnTvClearCache');
    const origHtml = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i data-lucide="loader-2" class="spin"></i><span>Đang xóa cache...</span>';
      renderIcons(btn);
    }
    try {
      const { ok, data } = await tvApi('/cache/clear', { method: 'POST', body: {} });
      if (ok && data.success) {
        toast(data.message || 'Đã xóa toàn bộ bộ nhớ đệm Smart TV & đồng bộ DMCA/CAM!', 'success');
        loadOverview(true, true);
      } else {
        toast(data?.message || 'Không thể xóa bộ nhớ đệm Smart TV.', 'error');
      }
    } catch (_) {
      toast('Lỗi kết nối máy chủ khi xóa cache Smart TV.', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
        renderIcons(btn);
      }
    }
  }

  async function cancelAllLivePairs() {
    const core = getCore();
    if (!requirePinModal(core)) return;

    const res = await core.openTvSecurityPinModal({
      title: 'Xóa Sạch Toàn Bộ Mã QR Đang Chờ',
      subtitle: 'Hủy khẩn cấp tất cả mã ghép nối QR đang sống (pending / scanned) trên mọi Smart TV.',
      warningText: 'Mọi TV đang mở màn hình QR chưa hoàn tất đăng nhập sẽ bị hủy mã ngay lập tức và phải tạo lại mã mới.',
      targetTitle: 'Toàn bộ mã QR đang sống',
      targetMeta: 'POST /api/admin/tv/pair-logs/cancel-all-live',
      targetBadge: 'HỦY TẤT CẢ QR',
      confirmLabel: 'Xác Nhận Hủy Toàn Bộ QR',
      confirmIcon: 'qr-code',
      danger: true,
      showReason: true,
      reasonPlaceholder: 'Lý do hủy hàng loạt QR (VD: Đang có đợt spam quét QR)...',
      defaultReason: '',
      onConfirm: async ({ pin, reason }) => {
        return tvApi('/pair-logs/cancel-all-live', {
          method: 'POST',
          body: { pin, reason: reason || 'admin_cancel_all_pairs' }
        });
      }
    });

    if (res && res.data && res.data.success) {
      toast(buildRealtimeToast(res.data.message || 'Đã hủy toàn bộ mã QR đang sống!', res.data.deliveredCount), 'warning');
      loadOverview(true, true);
      if (state.activeTab === 'pair-logs') loadPairLogs(true);
    }
  }

  async function revokeAllFleetPanic() {
    const core = getCore();
    if (!requirePinModal(core)) return;

    const res = await core.openTvSecurityPinModal({
      title: 'NGẮT TOÀN BỘ SMART TV (PANIC REVOKE)',
      subtitle: 'Thu hồi khẩn cấp TẤT CẢ phiên đăng nhập Smart TV trên toàn hệ thống và đóng mọi luồng SSE đã xác thực.',
      warningText: 'THAO TÁC KHẨN CẤP CẤP HỆ THỐNG: Mọi khách hàng đang xem phim trên Smart TV sẽ bị đăng xuất ngay lập tức và phải ghép mã QR lại từ đầu!',
      targetTitle: 'TOÀN BỘ HỆ THỐNG SMART TV FLEET',
      targetMeta: 'POST /api/admin/tv/sessions/revoke-all-fleet',
      targetBadge: 'PANIC',
      confirmLabel: 'Xác Nhận Ngắt Toàn Bộ TV',
      confirmIcon: 'power-off',
      danger: true,
      showReason: true,
      reasonPlaceholder: 'Lý do ngắt khẩn cấp (VD: Sự cố bảo mật, xoay vòng khóa phiên)...',
      defaultReason: '',
      onConfirm: async ({ pin, reason }) => {
        return tvApi('/sessions/revoke-all-fleet', {
          method: 'POST',
          body: { pin, reason: reason || 'admin_panic_revoke_all' }
        });
      }
    });

    if (res && res.data && res.data.success) {
      toast(buildRealtimeToast(res.data.message || 'Đã thu hồi khẩn cấp toàn bộ Smart TV!', res.data.deliveredCount), 'warning');
      loadOverview(true, true);
      if (state.activeTab === 'devices') loadDevices(true);
    }
  }

  // ─── TAB 1: OVERVIEW, CHARTS, NEW ANALYTICS WIDGETS & TOP USERS ────────────

  async function loadOverview(silent, forceFresh) {
    try {
      const qs = forceFresh ? '?fresh=1' : '';
      const { ok, data } = await tvApi('/overview' + qs);
      if (!ok || !data || !data.success) {
        if (!silent) toast(data?.message || 'Không thể tải tổng quan Smart TV.', 'error');
        return;
      }

      state.overviewData = data;
      state.tabLoaded.overview = true;

      const k = data.kpis || data;
      const totalReg = Number(k.totalRegisteredTvs || 0);
      const activeSessions = Number(k.activeSessions || 0);
      const onlineTotal = Number(k.onlineTotal || 0);
      const onlineAuthed = Number(k.onlineAuthed || 0);
      const onlineGuest = Number(k.onlineGuest || 0);
      const watchingCount = Number(k.watchingCount || 0);
      const qr24h = Number(k.qrPairs24h || 0);
      const qrConfirmed24h = Number(k.qrConfirmed24h || 0);
      const bannedCount = Number(k.bannedDevicesCount || 0);
      const overLimitCount = Number(k.overLimitUsersCount || 0);
      const blockedIpsCount = Number(k.blockedIpsCount ?? data.blockedIpsCount ?? 0);
      const violators = Array.isArray(data.concurrentViolators) ? data.concurrentViolators : [];
      const violatorsCount = Number(k.concurrentViolatorsCount ?? violators.length ?? 0);

      setText('tvKpiTotalRegistered', fmtNumber(totalReg));
      setText('tvKpiActiveSessionsSub', `${fmtNumber(activeSessions)} phiên hoạt động`);
      setText('tvKpiWatchingCount', fmtNumber(watchingCount));
      setText('tvKpiWatchingSub', violatorsCount > 0 ? `${fmtNumber(violatorsCount)} vi phạm đồng thời` : 'Phát video trực tiếp');
      setText('tvKpiQr24h', fmtNumber(qr24h));
      setText('tvKpiQrConfirmedSub', `${fmtNumber(qrConfirmed24h)} đã xác nhận`);
      setText('tvKpiBannedCount', fmtNumber(bannedCount));
      setText('tvKpiBannedSub', `${fmtNumber(blockedIpsCount)} IP / dải /24 bị chặn`);
      setText('tvKpiOverLimitCount', fmtNumber(overLimitCount));

      setText('tvTeleBlockedIpsText', `${fmtNumber(blockedIpsCount)} IP bị chặn`);
      setText('tvTeleViolatorsText', `${fmtNumber(violatorsCount)} vi phạm đồng thời`);
      setText('tvIpBlocklistBtnCount', fmtNumber(blockedIpsCount));
      setText('tvBlockedIpsCountBadge', `${fmtNumber(blockedIpsCount)} đang chặn`);

      const violBtn = document.getElementById('tvTeleViolatorsBtn');
      if (violBtn) violBtn.classList.toggle('is-alert', violatorsCount > 0);
      const blkBtn = document.getElementById('tvTeleBlockedIpsBtn');
      if (blkBtn) blkBtn.classList.toggle('is-alert', blockedIpsCount > 0);

      applyOnlineStats({ onlineTotal, onlineAuthed, onlineGuest, watchingCount }, false);
      if (data.sseStats) applySseStats(data.sseStats);
      if (data.pinStatus) renderDefaultPinBanner(data.pinStatus);

      setText('tvTabBadgeDevices', fmtNumber(activeSessions));
      setText('tvTabBadgePairLogs', fmtNumber(qr24h));

      if (Array.isArray(data.recentEvents) && data.recentEvents.length > 0 && state.recentEvents.length === 0) {
        pushLiveFeedEvents(data.recentEvents, false);
      }

      renderSpamAlerts(Array.isArray(data.qrSpamAlerts) ? data.qrSpamAlerts : []);
      renderConcurrentViolators(violators);
      renderAppVersionBreakdown(Array.isArray(data.appVersionBreakdown) ? data.appVersionBreakdown : []);
      renderTopAbusiveIps24h(Array.isArray(data.topAbusiveIps24h) ? data.topAbusiveIps24h : []);
      renderTopUsers(Array.isArray(data.topUsers) ? data.topUsers : []);
      if (state.activeTab === 'overview') {
        renderCharts();
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (!silent) toast('Lỗi kết nối khi tải dữ liệu tổng quan Smart TV.', 'error');
    }
  }

  function renderSpamAlerts(alerts) {
    const banner = document.getElementById('tvQrSpamBanner');
    if (!banner) return;
    if (!alerts || alerts.length === 0) {
      banner.style.display = 'none';
      banner.innerHTML = '';
      return;
    }

    const chipsHtml = alerts.map((a) => {
      const ipRaw = String(a.ip || '').trim();
      const ipSafe = escAttr(ipRaw);
      const displayIp = a.ip || a.maskedIp || 'Unknown';
      return `
        <div class="tv-alert-ip-group">
          <button type="button" class="tv-alert-ip-btn" onclick="window.SmartTvAdmin.filterPairsByIp('${ipSafe}')" title="Lọc Nhật Ký QR theo IP này">
            <i data-lucide="search"></i>
            <span>${esc(displayIp)}</span>
            <strong>(${fmtNumber(a.count)} mã / 10p)</strong>
          </button>
          ${ipRaw ? `
            <button type="button" class="tv-alert-block-btn" onclick="window.SmartTvAdmin.blockTvIpQuick('${ipSafe}', false, 'Spam QR (${Number(a.count) || 0} mã/10p)')" title="Chặn ngay địa chỉ IP này">
              Chặn IP
            </button>
            <button type="button" class="tv-alert-block-btn is-subnet" onclick="window.SmartTvAdmin.blockTvIpQuick('${ipSafe}', true, 'Spam QR dải /24 (${Number(a.count) || 0} mã/10p)')" title="Chặn toàn bộ dải mạng /24 của IP này">
              Chặn /24
            </button>
          ` : ''}
        </div>
      `;
    }).join('');

    banner.innerHTML = `
      <div class="tv-alert-inner">
        <div class="tv-alert-left">
          <div class="tv-alert-icon">
            <i data-lucide="shield-alert"></i>
          </div>
          <div>
            <div class="tv-alert-title">Cảnh báo bất thường: Phát hiện ${alerts.length} địa chỉ IP tạo mã QR vượt ngưỡng trong 10 phút gần nhất</div>
            <div class="tv-alert-desc">Nhấn IP để kiểm tra nhật ký ghép mã QR, hoặc bấm <strong>Chặn IP / Chặn /24</strong> ngay lập tức để ngắt tấn công.</div>
            <div class="tv-alert-chips">${chipsHtml}</div>
          </div>
        </div>
        <button type="button" class="btn btn-outline btn-sm tv-alert-cta-btn" onclick="window.SmartTvAdmin.quickFilterPairs('mismatch')">
          <i data-lucide="eye"></i> Kiểm tra QR rủi ro
        </button>
      </div>
    `;
    banner.style.display = '';
    renderIcons(banner);
  }

  function renderConcurrentViolators(list) {
    const card = document.getElementById('tvConcurrentViolatorsCard');
    const body = document.getElementById('tvConcurrentViolatorsList');
    const badge = document.getElementById('tvViolatorsCountBadge');
    if (!card || !body) return;

    if (!Array.isArray(list) || list.length === 0) {
      card.style.display = 'none';
      body.innerHTML = '';
      return;
    }

    if (badge) badge.textContent = `${fmtNumber(list.length)} tài khoản vi phạm`;

    body.innerHTML = list.map((v) => {
      const uid = String(v.userId || '').trim();
      const safeUid = escAttr(uid);
      const email = String(v.userEmail || uid || 'Unknown');
      const safeEmail = escAttr(email);
      const watching = Number(v.watchingCount || 0);
      const allowed = Math.max(1, Number(v.allowedStreams || 1));
      const excess = Math.max(1, Number(v.excessCount || (watching - allowed)));
      const tierLabel = String(v.tier || 'free').toUpperCase();
      const devs = Array.isArray(v.devices) ? v.devices : [];
      const devSummary = devs.slice(0, 4).map((d) => {
        const name = d.deviceName || d.brand || d.tvId || 'TV';
        const slug = d.watchingSlug ? ` (${d.watchingSlug})` : '';
        return `<span class="tv-violator-dev-chip">${esc(name + slug)}</span>`;
      }).join('');

      return `
        <div class="tv-violator-row">
          <div class="tv-violator-main">
            <div class="tv-violator-head">
              <button type="button" class="tv-owner-btn" onclick="AdminCore.inspectUser('${safeUid}')">
                <span>${esc(email)}</span>
              </button>
              <span class="tv-method-pill qr">${esc(tierLabel)}</span>
              <span class="tv-state-pill banned"><span class="tv-state-dot"></span> ${watching}/${allowed} luồng (+${excess})</span>
            </div>
            ${devSummary ? `<div class="tv-violator-devs">${devSummary}</div>` : ''}
          </div>
          <div class="tv-row-actions">
            <button type="button" class="tv-act-btn" title="Mở Hồ Sơ Thành Viên" onclick="AdminCore.inspectUser('${safeUid}')">
              <i data-lucide="user-round"></i>
            </button>
            <button type="button" class="tv-act-btn danger" title="Thu hồi toàn bộ Smart TV của tài khoản này (PIN)" onclick="window.SmartTvAdmin.revokeAllUserTvs('${safeUid}', '${safeEmail}')">
              <i data-lucide="log-out"></i>
            </button>
          </div>
        </div>
      `;
    }).join('');

    card.style.display = '';
    renderIcons(card);
  }

  function renderAppVersionBreakdown(list) {
    const container = document.getElementById('tvAppVersionList');
    const badge = document.getElementById('tvAppVersionTotalBadge');
    if (!container) return;

    const rows = Array.isArray(list) ? list : [];
    const total = rows.reduce((sum, r) => sum + Number(r.count || 0), 0);
    const minBuild = Number(state.configCache?.remote?.minAppBuild || 1);

    if (badge) badge.textContent = `${fmtNumber(total)} phiên`;

    if (rows.length === 0 || total === 0) {
      container.innerHTML = '<div class="tv-empty-inline">Chưa có dữ liệu phiên bản ứng dụng TV đang hoạt động.</div>';
      return;
    }

    container.innerHTML = `
      <div class="tv-version-bars">
        ${rows.map((r, idx) => {
          const ver = String(r.app_version || '1.1.0');
          const build = Number(r.app_build || 1);
          const count = Number(r.count || 0);
          const pct = Math.max(1, Math.round((count / total) * 100));
          const isBelowMin = build < minBuild;
          const barColor = isBelowMin ? '#e11d48' : CHART_COLORS[idx % CHART_COLORS.length];
          return `
            <div class="tv-ver-row${isBelowMin ? ' is-outdated' : ''}">
              <div class="tv-ver-head">
                <div class="tv-ver-left">
                  <span class="tv-apk-pill">v${esc(ver)}</span>
                  <span class="tv-ver-build">Build #${fmtNumber(build)}</span>
                  ${isBelowMin ? `<span class="tv-ver-warn-tag"><i data-lucide="alert-triangle"></i> Sẽ bị chặn khi bật Force Update (&lt; #${fmtNumber(minBuild)})</span>` : ''}
                </div>
                <div class="tv-ver-right">
                  <strong>${fmtNumber(count)}</strong>
                  <span>(${pct}%)</span>
                </div>
              </div>
              <div class="tv-ver-track">
                <div class="tv-ver-fill" style="width:${pct}%;background:${barColor};"></div>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
    renderIcons(container);
  }

  function renderTopAbusiveIps24h(list) {
    const container = document.getElementById('tvAbusiveIpsList');
    const badge = document.getElementById('tvAbusiveIpsCountBadge');
    if (!container) return;

    const rows = Array.isArray(list) ? list : [];
    if (badge) {
      badge.textContent = `${fmtNumber(rows.length)} IP`;
      badge.classList.toggle('is-danger', rows.length > 0);
    }

    if (rows.length === 0) {
      container.innerHTML = `
        <div class="tv-empty-inline tv-empty-good">
          <i data-lucide="shield-check"></i>
          <span>Không phát hiện IP bất thường (&ge;5 mã QR/24h) trong 24 giờ gần nhất.</span>
        </div>
      `;
      renderIcons(container);
      return;
    }

    container.innerHTML = `
      <div class="tv-abusive-ip-list">
        ${rows.map((item) => {
          const ip = String(item.ip || '').trim();
          const safeIp = escAttr(ip);
          const displayIp = ip || item.maskedIp || 'Unknown';
          const total = Number(item.total || 0);
          const rejected = Number(item.rejected || 0);
          const expired = Number(item.expired || 0);
          const mismatch = Number(item.mismatch || 0);
          return `
            <div class="tv-abusive-ip-row">
              <div class="tv-abusive-ip-info">
                <div class="tv-abusive-ip-top">
                  <button type="button" class="tv-ip-code tv-ip-link-btn" onclick="window.SmartTvAdmin.filterPairsByIp('${safeIp}')" title="Lọc Nhật Ký QR theo IP này">
                    ${esc(displayIp)}
                  </button>
                  <span class="tv-abusive-total">${fmtNumber(total)} QR</span>
                  <span class="tv-abusive-time">${esc(fmtRelTime(item.lastAt))}</span>
                </div>
                <div class="tv-abusive-stats">
                  <span class="tv-abusive-stat ${rejected > 0 ? 'is-rose' : ''}">Từ chối: <b>${fmtNumber(rejected)}</b></span>
                  <span class="tv-abusive-stat ${expired > 0 ? 'is-amber' : ''}">Hết hạn: <b>${fmtNumber(expired)}</b></span>
                  <span class="tv-abusive-stat ${mismatch > 0 ? 'is-rose' : ''}">Lệch IP: <b>${fmtNumber(mismatch)}</b></span>
                </div>
              </div>
              ${ip ? `
                <div class="tv-abusive-actions">
                  <button type="button" class="tv-mini-action-btn is-danger" onclick="window.SmartTvAdmin.blockTvIpQuick('${safeIp}', false, 'IP nghi vấn QR 24h (${total} mã, ${mismatch} lệch IP)')" title="Chặn địa chỉ IP này">
                    Chặn IP
                  </button>
                  <button type="button" class="tv-mini-action-btn is-dark is-subnet" onclick="window.SmartTvAdmin.blockTvIpQuick('${safeIp}', true, 'Chặn dải /24 nghi vấn QR 24h (${total} mã)')" title="Chặn cả dải /24">
                    Chặn /24
                  </button>
                </div>
              ` : ''}
            </div>
          `;
        }).join('')}
      </div>
    `;
    renderIcons(container);
  }

  function filterPairsByIp(ip) {
    state.pairSearch = String(ip || '').trim();
    state.pairStatus = 'all';
    state.pairPage = 1;
    const input = document.getElementById('tvPairSearchInput');
    if (input) input.value = state.pairSearch;
    syncPairChipUI();
    switchTab('pair-logs');
  }

  function setDoughnutMode(mode, btn) {
    state.doughnutMode = mode === 'brand' ? 'brand' : 'platform';
    document.querySelectorAll('.tv-mini-seg').forEach((b) => {
      const active = btn ? b === btn : b.getAttribute('data-chart-mode') === state.doughnutMode;
      b.classList.toggle('active', active);
    });
    renderDoughnutChart();
  }

  function renderCharts() {
    if (typeof window.Chart === 'undefined' || !state.overviewData) return;
    renderDoughnutChart();
    renderTrendChart();
  }

  function renderDoughnutChart() {
    const canvas = document.getElementById('tvPlatformChart');
    const legendEl = document.getElementById('tvDoughnutLegend');
    if (!canvas || !state.overviewData || typeof window.Chart === 'undefined') return;

    const rawList = state.doughnutMode === 'brand'
      ? (state.overviewData.brandBreakdown || []).map((b) => ({ label: b.brand || 'Unknown', count: Number(b.count || 0) }))
      : (state.overviewData.platformBreakdown || []).map((p) => ({ label: p.label || platformLabel(p.platform), count: Number(p.count || 0) }));

    const nonZero = rawList.filter((x) => x.count > 0);
    const total = nonZero.reduce((sum, x) => sum + x.count, 0);

    if (state.doughnutChart) {
      try { state.doughnutChart.destroy(); } catch (_) {}
      state.doughnutChart = null;
    }

    const labels = nonZero.length > 0 ? nonZero.map((x) => x.label) : ['Chưa có thiết bị'];
    const values = nonZero.length > 0 ? nonZero.map((x) => x.count) : [1];
    const colors = nonZero.length > 0
      ? nonZero.map((_, idx) => CHART_COLORS[idx % CHART_COLORS.length])
      : ['#e7e0d3'];

    state.doughnutChart = new window.Chart(canvas.getContext('2d'), {
      type: 'doughnut',
      data: {
        labels,
        datasets: [{
          data: values,
          backgroundColor: colors,
          borderColor: '#ffffff',
          borderWidth: 2,
          hoverOffset: 5
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '66%',
        plugins: {
          legend: { display: false },
          tooltip: {
            enabled: nonZero.length > 0,
            backgroundColor: '#0f172a',
            titleColor: '#faf7f2',
            bodyColor: '#ffffff',
            padding: 10,
            cornerRadius: 8,
            callbacks: {
              label(ctx) {
                const v = Number(ctx.raw || 0);
                const pct = total > 0 ? Math.round((v / total) * 100) : 0;
                return ` ${ctx.label}: ${fmtNumber(v)} TV (${pct}%)`;
              }
            }
          }
        }
      }
    });

    if (legendEl) {
      if (nonZero.length === 0) {
        legendEl.innerHTML = '<div class="tv-empty-inline">Chưa có thiết bị Smart TV đang hoạt động.</div>';
      } else {
        legendEl.innerHTML = nonZero.slice(0, 7).map((item, idx) => {
          const pct = total > 0 ? Math.round((item.count / total) * 100) : 0;
          const swatch = CHART_COLORS[idx % CHART_COLORS.length];
          return `
            <div class="tv-legend-row">
              <div class="tv-legend-left">
                <span class="tv-legend-swatch" style="background:${swatch};"></span>
                <span class="tv-legend-name" title="${esc(item.label)}">${esc(item.label)}</span>
              </div>
              <div class="tv-legend-val">${fmtNumber(item.count)}<span class="tv-legend-pct">(${pct}%)</span></div>
            </div>
          `;
        }).join('');
      }
    }
  }

  function renderTrendChart() {
    const canvas = document.getElementById('tvQrTrendChart');
    if (!canvas || !state.overviewData || typeof window.Chart === 'undefined') return;

    const trend = Array.isArray(state.overviewData.qrTrend7d) ? state.overviewData.qrTrend7d : [];
    const labels = trend.map((d) => d.label || d.date || '');
    const totals = trend.map((d) => Number(d.total || 0));
    const confirmed = trend.map((d) => Number(d.confirmed || 0));
    const risky = trend.map((d) => Number(d.mismatch || 0) + Number(d.rejected || 0));

    if (state.trendChart) {
      try { state.trendChart.destroy(); } catch (_) {}
      state.trendChart = null;
    }

    state.trendChart = new window.Chart(canvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            type: 'bar',
            label: 'Tổng mã QR tạo',
            data: totals,
            backgroundColor: 'rgba(79, 70, 229, 0.2)',
            borderColor: '#4f46e5',
            borderWidth: 1.5,
            borderRadius: 6,
            maxBarThickness: 28,
            order: 3
          },
          {
            type: 'line',
            label: 'Đã xác nhận',
            data: confirmed,
            borderColor: '#059669',
            backgroundColor: '#059669',
            borderWidth: 2.5,
            tension: 0.35,
            pointRadius: 3.5,
            pointHoverRadius: 5,
            order: 1
          },
          {
            type: 'line',
            label: 'Khác mạng / Từ chối',
            data: risky,
            borderColor: '#d97706',
            backgroundColor: '#d97706',
            borderWidth: 2,
            borderDash: [5, 4],
            tension: 0.35,
            pointRadius: 3,
            order: 2
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            position: 'bottom',
            labels: {
              usePointStyle: true,
              boxWidth: 8,
              color: '#44403c',
              font: { size: 11.5, weight: '600' },
              padding: 14
            }
          },
          tooltip: {
            backgroundColor: '#0f172a',
            titleColor: '#faf7f2',
            bodyColor: '#ffffff',
            padding: 10,
            cornerRadius: 8
          }
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: '#78716c', font: { size: 11, weight: '600' } }
          },
          y: {
            beginAtZero: true,
            ticks: { precision: 0, color: '#78716c', font: { size: 11 } },
            grid: { color: '#f0eae0' }
          }
        }
      }
    });
  }

  function renderTopUsers(users) {
    const tbody = document.getElementById('tvTopUsersTableBody');
    const countBadge = document.getElementById('tvTopUsersCountBadge');
    if (!tbody) return;

    if (countBadge) countBadge.textContent = `${users.length} tài khoản`;

    if (!users || users.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6" class="tv-empty-cell">
            <i data-lucide="tv"></i>
            <div class="tv-empty-title">Chưa có tài khoản nào gắn thiết bị Smart TV</div>
          </td>
        </tr>
      `;
      renderIcons(tbody);
      return;
    }

    tbody.innerHTML = users.map((u, idx) => {
      const uid = String(u.user_id || '');
      const safeUid = escAttr(uid);
      const name = String(u.user_name || u.user_email || uid.slice(0, 8));
      const safeName = escAttr(name);
      const limit = Math.max(1, Number(u.limit || 1));
      const tvCount = Number(u.tvCount || 0);
      const onlineCount = Number(u.onlineCount || 0);
      const pct = Math.min(100, Math.round((tvCount / limit) * 100));
      const fillCls = u.isOverLimit ? 'over' : (pct >= 85 ? 'warn' : '');

      let tierPill = '<span class="tv-method-pill password">FREE</span>';
      if (u.tier === 'admin' || u.role === 'admin') {
        tierPill = '<span class="tv-method-pill code">ADMIN</span>';
      } else if (u.isVip) {
        tierPill = `<span class="tv-method-pill qr">${esc(u.vipPlan || 'VIP')}</span>`;
      }

      return `
        <tr>
          <td class="tv-rank-num">#${idx + 1}</td>
          <td>
            <button type="button" class="tv-owner-btn" onclick="AdminCore.inspectUser('${safeUid}')" title="Mở Hồ Sơ Thành Viên">
              <span>${esc(name)}</span>
            </button>
            <div class="tv-owner-sub">${esc(u.user_email || uid)}</div>
          </td>
          <td>${tierPill}</td>
          <td>
            <div class="tv-quota-wrap">
              <div class="tv-quota-head">
                <span class="tv-quota-val${u.isOverLimit ? ' is-over' : ''}">${tvCount} / ${limit} TV</span>
                ${u.isOverLimit ? '<span class="tv-state-pill banned is-compact">Vượt mức</span>' : ''}
              </div>
              <div class="tv-quota-bar"><div class="tv-quota-fill ${fillCls}" style="width:${pct}%;"></div></div>
            </div>
          </td>
          <td class="tv-td-center">
            ${onlineCount > 0
              ? `<span class="tv-state-pill online"><span class="tv-state-dot"></span> ${onlineCount} Online</span>`
              : '<span class="tv-state-pill offline">0 Online</span>'}
          </td>
          <td class="tv-td-right">
            <div class="tv-row-actions">
              <button type="button" class="tv-act-btn" title="Xem Hồ Sơ Thành Viên" onclick="AdminCore.inspectUser('${safeUid}')">
                <i data-lucide="user-round"></i>
              </button>
              <button type="button" class="tv-act-btn danger" title="Thu hồi toàn bộ Smart TV của tài khoản này (PIN 6 số)" onclick="window.SmartTvAdmin.revokeAllUserTvs('${safeUid}', '${safeName}')">
                <i data-lucide="log-out"></i>
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    renderIcons(tbody);
  }

  function revokeAllUserTvs(userId, userName) {
    const core = getCore();
    if (typeof core.revokeAllUserTvFromInspector === 'function') {
      core.revokeAllUserTvFromInspector(userId, userName, () => {
        loadOverview(true, true);
        if (state.activeTab === 'devices') loadDevices(true);
      });
    }
  }

  // ─── TAB 2: DEVICES TABLE, BULK OPS, BAN HISTORY & IP BLOCKLIST ────────────

  function syncDeviceChipUI() {
    document.querySelectorAll('#tvDeviceQuickChips .tv-chip-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-dev-chip') === state.devChip);
    });
    const banToolbar = document.getElementById('tvBannedHistoryToolbar');
    if (banToolbar) {
      banToolbar.style.display = state.devChip === 'banned' ? '' : 'none';
    }
  }

  function selectDeviceChip(chip, btn) {
    state.devChip = VALID_DEVICE_CHIPS.includes(chip) ? chip : 'all';
    state.devPage = 1;
    state.selectedDeviceKeys.clear();
    updateDeviceBulkBar();

    if (state.devChip !== 'banned') {
      state.includeInactiveBans = false;
      const incToggle = document.getElementById('tvIncludeInactiveBansToggle');
      if (incToggle) incToggle.checked = false;
    }

    if (btn) {
      document.querySelectorAll('#tvDeviceQuickChips .tv-chip-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
    }
    syncDeviceChipUI();
    syncUrl(state.activeTab, { replace: true });
    loadDevices();
  }

  function toggleIncludeInactiveBans(checked) {
    state.includeInactiveBans = Boolean(checked);
    state.devPage = 1;
    state.selectedDeviceKeys.clear();
    updateDeviceBulkBar();
    loadDevices();
  }

  function onDeviceSearchInput(val) {
    state.devSearch = String(val || '').trim();
    clearTimeout(state.devSearchTimer);
    state.devSearchTimer = setTimeout(() => {
      if (!state.initialized || state.activeTab !== 'devices') return;
      state.devPage = 1;
      syncUrl(state.activeTab, { replace: true });
      loadDevices();
    }, 240);
  }

  function onDeviceFilterChange() {
    const brandSel = document.getElementById('tvBrandFilter');
    const platSel = document.getElementById('tvPlatformFilter');
    state.devBrand = brandSel ? brandSel.value : '';
    state.devPlatform = platSel ? platSel.value : '';
    state.devPage = 1;
    syncUrl(state.activeTab, { replace: true });
    loadDevices();
  }

  function resetDeviceFilters() {
    state.devSearch = '';
    state.devBrand = '';
    state.devPlatform = '';
    state.devChip = 'all';
    state.devPage = 1;
    state.includeInactiveBans = false;
    state.selectedDeviceKeys.clear();
    updateDeviceBulkBar();
    const s = document.getElementById('tvDeviceSearchInput');
    const b = document.getElementById('tvBrandFilter');
    const p = document.getElementById('tvPlatformFilter');
    const t = document.getElementById('tvIncludeInactiveBansToggle');
    if (s) s.value = '';
    if (b) b.value = '';
    if (p) p.value = '';
    if (t) t.checked = false;
    syncDeviceChipUI();
    syncUrl(state.activeTab, { replace: true });
    loadDevices();
  }

  function changeDevicesPageSize(val) {
    state.devLimit = Math.max(10, Math.min(100, parseInt(val, 10) || 25));
    state.devPage = 1;
    syncUrl(state.activeTab, { replace: true });
    loadDevices();
  }

  function goToDevicesPage(page) {
    state.devPage = Math.max(1, parseInt(page, 10) || 1);
    syncUrl(state.activeTab, { replace: true });
    loadDevices();
  }

  function syncBrandDropdown(brands) {
    const sel = document.getElementById('tvBrandFilter');
    if (!sel || !Array.isArray(brands)) return;
    const current = state.devBrand || sel.value || '';
    const opts = ['<option value="">Tất cả Hãng TV</option>'];
    const seen = new Set();
    let matchedVal = current;
    brands.forEach((b) => {
      const clean = String(b || '').trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      const isMatch = Boolean(current && key === current.toLowerCase());
      if (isMatch) matchedVal = clean;
      opts.push(`<option value="${esc(clean)}" ${isMatch ? 'selected' : ''}>${esc(clean)}</option>`);
    });
    if (current && !seen.has(current.toLowerCase())) {
      opts.push(`<option value="${esc(current)}" selected>${esc(current)}</option>`);
    }
    sel.innerHTML = opts.join('');
    sel.value = matchedVal;
  }

  function updateDeviceBulkBar() {
    const bar = document.getElementById('tvDevicesBulkBar');
    const countEl = document.getElementById('tvDevicesBulkCount');
    const selectAll = document.getElementById('tvDevicesSelectAll');
    const n = state.selectedDeviceKeys.size;
    if (countEl) countEl.textContent = fmtNumber(n);
    if (bar) bar.hidden = n === 0 || (state.devChip === 'banned' && state.includeInactiveBans);

    if (selectAll) {
      const cbs = Array.from(document.querySelectorAll('#tvDevicesTableBody .tv-dev-row-cb'));
      const checkedCount = cbs.filter((cb) => cb.checked).length;
      selectAll.checked = cbs.length > 0 && checkedCount === cbs.length;
      selectAll.indeterminate = checkedCount > 0 && checkedCount < cbs.length;
    }
  }

  function toggleDeviceRowSelect(rowKey, checked) {
    if (!rowKey) return;
    if (checked) state.selectedDeviceKeys.add(rowKey);
    else state.selectedDeviceKeys.delete(rowKey);
    updateDeviceBulkBar();
  }

  function toggleSelectAllDevices(checked) {
    const cbs = document.querySelectorAll('#tvDevicesTableBody .tv-dev-row-cb');
    cbs.forEach((cb) => {
      const key = cb.getAttribute('data-dev-key') || '';
      cb.checked = Boolean(checked);
      if (key) {
        if (checked) state.selectedDeviceKeys.add(key);
        else state.selectedDeviceKeys.delete(key);
      }
    });
    updateDeviceBulkBar();
  }

  function clearDeviceSelection() {
    state.selectedDeviceKeys.clear();
    document.querySelectorAll('#tvDevicesTableBody .tv-dev-row-cb').forEach((cb) => { cb.checked = false; });
    updateDeviceBulkBar();
  }

  async function bulkRevokeSelectedDevices() {
    const core = getCore();
    if (!requirePinModal(core)) return;

    const sessionIds = [];
    for (const key of state.selectedDeviceKeys) {
      const row = state.devicesById.get(key);
      if (row && !row.isGuest && !row.isBanRecordOnly && !row.revoked && row.session_id) {
        sessionIds.push(String(row.session_id));
      }
    }
    const uniqueSids = Array.from(new Set(sessionIds));
    if (uniqueSids.length === 0) {
      toast('Không có phiên hoạt động hợp lệ nào trong các dòng đã chọn (bỏ qua Khách / Đã đăng xuất).', 'warning');
      return;
    }
    if (uniqueSids.length > 100) {
      toast('Chỉ được thu hồi tối đa 100 phiên trong 1 lần thao tác.', 'warning');
      return;
    }

    const res = await core.openTvSecurityPinModal({
      title: `Thu Hồi Hàng Loạt ${uniqueSids.length} Phiên Smart TV`,
      subtitle: 'Tất cả thiết bị đã chọn sẽ bị đăng xuất tức thì qua SSE Realtime và phải đăng nhập lại.',
      warningText: `Sẽ thu hồi ${uniqueSids.length} phiên hoạt động (tối đa 100 phiên/lần). Yêu cầu xác thực Mã PIN 6 số.`,
      targetTitle: `${uniqueSids.length} thiết bị Smart TV đã chọn`,
      targetMeta: 'POST /api/admin/tv/bulk/revoke',
      targetBadge: 'BULK REVOKE',
      confirmLabel: `Thu Hồi ${uniqueSids.length} Phiên`,
      confirmIcon: 'log-out',
      danger: true,
      showReason: true,
      reasonPlaceholder: 'Lý do thu hồi hàng loạt...',
      defaultReason: '',
      onConfirm: async ({ pin, reason }) => {
        return tvApi('/bulk/revoke', {
          method: 'POST',
          body: {
            sessionIds: uniqueSids,
            pin,
            reason: reason || 'admin_bulk_revoke'
          }
        });
      }
    });

    if (res && res.data && res.data.success) {
      clearDeviceSelection();
      toast(buildRealtimeToast(res.data.message || 'Đã thu hồi hàng loạt phiên Smart TV!', res.data.deliveredCount), 'success');
      loadDevices(true);
      loadOverview(true, true);
    }
  }

  async function bulkBanSelectedDevices() {
    const core = getCore();
    if (!requirePinModal(core)) return;

    const items = [];
    const seenTv = new Set();
    for (const key of state.selectedDeviceKeys) {
      const row = state.devicesById.get(key);
      const tvId = String(row?.tv_id || '').trim();
      if (!tvId || seenTv.has(tvId)) continue;
      seenTv.add(tvId);
      items.push({
        tvId,
        hardwareId: row.hardware_id || '',
        deviceName: row.device_name || 'Smart TV',
        brand: row.brand || '',
        model: row.model || '',
        ip: row.ip_address || ''
      });
    }

    if (items.length === 0) {
      toast('Không tìm thấy mã thiết bị TV (tv_id) hợp lệ trong các dòng đã chọn.', 'warning');
      return;
    }
    if (items.length > 50) {
      toast('Chỉ được khóa cứng tối đa 50 thiết bị trong 1 lần thao tác.', 'warning');
      return;
    }

    const res = await core.openTvSecurityPinModal({
      title: `Khóa Cứng Hàng Loạt ${items.length} Thiết Bị Smart TV`,
      subtitle: 'Thu hồi phiên và chặn TV ID / Hardware ID trong thời hạn đã chọn. Bắt buộc xác thực Mã PIN 6 số.',
      warningText: `Sẽ khóa cứng ${items.length} thiết bị Smart TV đã chọn và ngắt kết nối ngay lập tức.`,
      targetTitle: `${items.length} thiết bị Smart TV`,
      targetMeta: items.slice(0, 3).map((i) => i.deviceName || i.tvId).join(', ') + (items.length > 3 ? ` +${items.length - 3} máy khác` : ''),
      targetBadge: 'BULK BAN',
      confirmLabel: `Khóa Cứng ${items.length} TV`,
      confirmIcon: 'shield-ban',
      danger: true,
      showReason: true,
      showDuration: true,
      defaultDuration: 'permanent',
      reasonPlaceholder: 'Lý do khóa hàng loạt (VD: Chia sẻ VIP trái phép, spam QR)...',
      defaultReason: '',
      onConfirm: async ({ pin, reason, expiresAt }) => {
        return tvApi('/bulk/ban', {
          method: 'POST',
          body: {
            tvIds: items,
            pin,
            reason: reason || 'Vi phạm chính sách sử dụng Smart TV',
            expiresAt
          }
        });
      }
    });

    if (res && res.data && res.data.success) {
      clearDeviceSelection();
      toast(buildRealtimeToast(res.data.message || 'Đã khóa cứng hàng loạt thiết bị Smart TV!', res.data.deliveredCount), 'warning');
      loadDevices(true);
      loadOverview(true, true);
    }
  }

  async function loadDevices(silent) {
    const devWrap = document.getElementById('tvDevicesTableWrap');
    const banWrap = document.getElementById('tvBanHistoryTableWrap');
    const tbody = document.getElementById('tvDevicesTableBody');
    const banHistoryTbody = document.getElementById('tvBanHistoryTableBody');
    if (!tbody) return;

    // Dedicated Ban History mode when chip === 'banned' && includeInactiveBans === true
    if (state.devChip === 'banned' && state.includeInactiveBans) {
      if (devWrap) devWrap.style.display = 'none';
      if (banWrap) banWrap.style.display = '';
      updateDeviceBulkBar();

      if (!silent && banHistoryTbody && typeof getCore().renderTableSkeleton === 'function') {
        banHistoryTbody.innerHTML = getCore().renderTableSkeleton(6, 5);
      }
      try {
        const bp = new URLSearchParams();
        bp.set('includeInactive', '1');
        bp.set('page', String(state.devPage));
        bp.set('limit', String(state.devLimit));
        if (state.devSearch) bp.set('q', state.devSearch);

        const { ok, status, data } = await tvApi('/banned?' + bp.toString());
        if (!ok || !data || !data.success) {
          const errMsg = data?.message || `Không thể tải lịch sử thiết bị bị khóa (HTTP ${status || 500}).`;
          if (!silent) {
            toast(errMsg, 'error');
            renderTableErrorRow(banHistoryTbody, 6, 'Không thể tải lịch sử thiết bị bị khóa', errMsg, 'window.SmartTvAdmin.loadDevices()');
            setText('tvDevicesPaginationInfo', 'Không thể tải lịch sử thiết bị bị khóa');
          }
          return;
        }
        state.tabLoaded.devices = true;
        const rows = Array.isArray(data.devices) ? data.devices : [];
        setText('tvBannedHistoryCount', `Tổng ${fmtNumber(data.total ?? rows.length)} bản ghi lịch sử Ban`);
        renderBanHistoryTable(rows);
        renderDevicesPagination(
          data.pagination || { total: rows.length, page: state.devPage, limit: state.devLimit, totalPages: 1 },
          rows.length
        );
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        if (!silent) {
          toast('Lỗi kết nối khi tải lịch sử thiết bị bị khóa.', 'error');
          renderTableErrorRow(banHistoryTbody, 6, 'Lỗi kết nối máy chủ', 'Không thể truy vấn danh sách thiết bị bị khóa.', 'window.SmartTvAdmin.loadDevices()');
          setText('tvDevicesPaginationInfo', 'Lỗi kết nối khi tải dữ liệu');
        }
      }
      return;
    }

    if (devWrap) devWrap.style.display = '';
    if (banWrap) banWrap.style.display = 'none';
    if (state.devChip === 'banned') {
      setText('tvBannedHistoryCount', 'Chỉ thiết bị đang bị khóa');
    }

    if (!silent && typeof getCore().renderTableSkeleton === 'function') {
      tbody.innerHTML = getCore().renderTableSkeleton(9, 6);
    }

    const params = new URLSearchParams();
    params.set('page', String(state.devPage));
    params.set('limit', String(state.devLimit));
    if (state.devSearch) params.set('q', state.devSearch);
    if (state.devBrand) params.set('brand', state.devBrand);
    if (state.devPlatform) params.set('platform', state.devPlatform);

    if (state.devChip === 'qr' || state.devChip === 'password') {
      params.set('status', 'all');
      params.set('loginMethod', state.devChip);
    } else if (state.devChip === 'overLimit') {
      params.set('status', 'active');
      params.set('overLimit', '1');
    } else if (state.devChip === 'watching') {
      params.set('status', 'watching');
    } else {
      params.set('status', state.devChip || 'all');
    }

    try {
      const reqs = [tvApi('/devices?' + params.toString())];
      if (state.devChip === 'banned') {
        const bp = new URLSearchParams();
        if (state.devSearch) bp.set('q', state.devSearch);
        reqs.push(tvApi('/banned?' + bp.toString()));
      }

      const [devRes, banRes] = await Promise.all(reqs);
      if (!devRes.ok || !devRes.data || !devRes.data.success) {
        const errMsg = devRes.data?.message || `Không thể tải danh sách thiết bị Smart TV (HTTP ${devRes.status || 500}).`;
        if (!silent) {
          toast(errMsg, 'error');
          renderTableErrorRow(tbody, 9, 'Không thể tải danh sách thiết bị Smart TV', errMsg, 'window.SmartTvAdmin.loadDevices()');
          setText('tvDevicesPaginationInfo', 'Không thể tải danh sách thiết bị');
          const controls = document.getElementById('tvDevicesPaginationControls');
          if (controls) controls.innerHTML = '';
        }
        return;
      }

      state.tabLoaded.devices = true;
      const data = devRes.data;
      syncBrandDropdown(data.availableBrands || []);

      let rows = [];
      if (state.devChip === 'guest') {
        rows = Array.isArray(data.guestOnlineDevices) ? data.guestOnlineDevices : [];
      } else if (state.devChip === 'online' || state.devChip === 'watching') {
        rows = [
          ...(Array.isArray(data.devices) ? data.devices : []),
          ...(Array.isArray(data.guestOnlineDevices) ? data.guestOnlineDevices : [])
        ];
      } else if (state.devChip === 'banned') {
        const sessionRows = Array.isArray(data.devices) ? data.devices : [];
        const existingTvIds = new Set(sessionRows.map((d) => String(d.tv_id || '')));
        const orphanBans = (banRes && banRes.ok && Array.isArray(banRes.data?.devices) ? banRes.data.devices : [])
          .filter((b) => b.tv_id && !existingTvIds.has(String(b.tv_id)))
          .map((b) => ({
            _id: 'ban:' + String(b._id || b.tv_id),
            isBanRecordOnly: true,
            session_id: '',
            tv_id: b.tv_id,
            hardware_id: b.hardware_id || '',
            device_name: b.device_name || 'Smart TV bị khóa',
            brand: b.brand || 'Unknown',
            model: b.model || '',
            platform: 'unknown',
            platform_label: 'Khóa phần cứng',
            app_version: '',
            ip_address: b.ip_last_seen || '',
            login_method: '',
            revoked: true,
            isOnline: false,
            isBannedDevice: true,
            banReason: b.reason || '',
            banId: String(b._id || ''),
            last_active_at: b.banned_at || b.created_at
          }));
        rows = [...sessionRows, ...orphanBans];
      } else {
        rows = Array.isArray(data.devices) ? data.devices : [];
      }

      state.devicesById.clear();
      const validKeys = new Set();
      rows.forEach((r) => {
        const key = r.isGuest
          ? `guest:${r.tv_id}`
          : String(r.session_id || r._id || r.tv_id || '');
        if (key) {
          state.devicesById.set(key, r);
          validKeys.add(key);
        }
      });
      // Prune stale selections not in current page
      for (const k of Array.from(state.selectedDeviceKeys)) {
        if (!validKeys.has(k)) state.selectedDeviceKeys.delete(k);
      }

      renderDevicesTable(rows);
      updateDeviceBulkBar();
      renderDevicesPagination(data.pagination || { total: rows.length, page: state.devPage, limit: state.devLimit, totalPages: 1 }, rows.length);
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (!silent) {
        toast('Lỗi kết nối khi tải danh sách thiết bị TV.', 'error');
        renderTableErrorRow(tbody, 9, 'Lỗi kết nối máy chủ', 'Không thể tải danh sách thiết bị Smart TV.', 'window.SmartTvAdmin.loadDevices()');
        setText('tvDevicesPaginationInfo', 'Lỗi kết nối khi tải dữ liệu');
        const controls = document.getElementById('tvDevicesPaginationControls');
        if (controls) controls.innerHTML = '';
      }
    }
  }

  function renderBanHistoryTable(rows) {
    const tbody = document.getElementById('tvBanHistoryTableBody');
    if (!tbody) return;

    if (!rows || rows.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6" class="tv-empty-cell">
            <i data-lucide="shield-check"></i>
            <div class="tv-empty-title">Chưa có bản ghi lịch sử khóa thiết bị nào</div>
          </td>
        </tr>
      `;
      renderIcons(tbody);
      return;
    }

    const nowMs = Date.now();
    tbody.innerHTML = rows.map((b) => {
      const tvId = String(b.tv_id || '');
      const safeTvId = escAttr(tvId || String(b._id || ''));
      const devName = String(b.device_name || 'Smart TV');
      const safeName = escAttr(devName);
      const brandModel = [b.brand && b.brand !== 'Unknown' ? b.brand : '', b.model || ''].filter(Boolean).join(' ') || 'Smart TV';
      const expMs = b.expires_at ? new Date(b.expires_at).getTime() : null;
      const isExpired = Boolean(expMs && Number.isFinite(expMs) && expMs <= nowMs);
      const isActive = Boolean(b.is_active) && !isExpired;

      let stateHtml = '<span class="tv-state-pill banned"><span class="tv-state-dot"></span> Đang khóa</span>';
      if (!b.is_active) {
        stateHtml = `<span class="tv-state-pill online"><span class="tv-state-dot"></span> Đã mở khóa</span>${b.unbanned_at ? `<div class="tv-device-sub">Gỡ lúc: ${esc(fmtDateTime(b.unbanned_at))}</div>` : ''}`;
      } else if (isExpired) {
        stateHtml = '<span class="tv-state-pill offline"><span class="tv-state-dot"></span> Đã hết hạn</span>';
      }

      const expLabel = b.expires_at
        ? `Hết hạn: ${fmtDateTime(b.expires_at)}`
        : 'Vĩnh viễn';

      return `
        <tr>
          <td>
            <div class="tv-device-name" title="${esc(devName)}">${esc(devName)}</div>
            <div class="tv-device-sub">${esc(brandModel)} &middot; TV: ${esc(shortId(tvId, 14))}</div>
            ${b.hardware_id ? `<div class="tv-device-sub">HW: ${esc(shortId(b.hardware_id, 16))}</div>` : ''}
          </td>
          <td>
            <div class="tv-cell-reason">${esc(b.reason || 'Vi phạm chính sách')}</div>
            ${b.ip_last_seen ? `<div class="tv-device-sub">IP cuối: ${esc(b.ip_last_seen)}</div>` : ''}
          </td>
          <td>
            <div class="tv-cell-strong">${esc(b.banned_by || 'Admin')}</div>
          </td>
          <td>
            <div class="tv-cell-time">${esc(fmtDateTime(b.banned_at || b.created_at))}</div>
            <div class="tv-device-sub">${esc(expLabel)}</div>
          </td>
          <td>${stateHtml}</td>
          <td class="tv-td-right">
            <div class="tv-row-actions">
              ${isActive ? `
                <button type="button" class="tv-act-btn success" title="Mở khóa thiết bị (PIN 6 số)" onclick="window.SmartTvAdmin.unbanDevice('${safeTvId}', '${safeName}')">
                  <i data-lucide="unlock"></i>
                </button>
              ` : '<span class="tv-cell-muted">Lưu trữ</span>'}
            </div>
          </td>
        </tr>
      `;
    }).join('');
    renderIcons(tbody);
  }

  function renderDevicesTable(rows) {
    const tbody = document.getElementById('tvDevicesTableBody');
    if (!tbody) return;

    if (!rows || rows.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="9" class="tv-empty-cell">
            <i data-lucide="tv"></i>
            <div class="tv-empty-title">Không tìm thấy thiết bị Smart TV phù hợp bộ lọc</div>
            <div class="tv-empty-sub">Thử đổi chip lọc nhanh hoặc xóa từ khóa tìm kiếm.</div>
          </td>
        </tr>
      `;
      renderIcons(tbody);
      return;
    }

    tbody.innerHTML = rows.map((dev) => {
      const isGuest = Boolean(dev.isGuest);
      const isBanOnly = Boolean(dev.isBanRecordOnly);
      const sid = String(dev.session_id || '');
      const inspectKey = isGuest ? `guest:${dev.tv_id}` : (sid || String(dev._id || dev.tv_id || ''));
      const tvId = String(dev.tv_id || '');
      const isBanned = Boolean(dev.isBannedDevice || dev.is_banned);
      const isRevoked = Boolean(dev.revoked);
      const isOnline = Boolean(!isRevoked && dev.isOnline);
      const isWatching = isOnline && dev.presenceState === 'watching';
      const brandModel = [dev.brand && dev.brand !== 'Unknown' ? dev.brand : '', dev.model || ''].filter(Boolean).join(' ') || 'Smart TV';

      let statusHtml = '<span class="tv-state-pill offline"><span class="tv-state-dot"></span> Offline</span>';
      if (isBanned) {
        statusHtml = `<span class="tv-state-pill banned" title="${esc(dev.banReason || 'Thiết bị bị khóa cứng')}"><span class="tv-state-dot"></span> Bị khóa</span>`;
      } else if (isRevoked) {
        statusHtml = '<span class="tv-state-pill revoked"><span class="tv-state-dot"></span> Đã đăng xuất</span>';
      } else if (isWatching) {
        statusHtml = `<span class="tv-state-pill watching" title="Đang xem: ${esc(dev.watchingSlug || 'Phim')}"><span class="tv-state-dot"></span> Đang xem</span>`;
      } else if (isOnline) {
        statusHtml = '<span class="tv-state-pill online"><span class="tv-state-dot"></span> Online</span>';
      }

      let methodHtml = '<span class="tv-method-pill password"><i data-lucide="key-round"></i> Mật khẩu</span>';
      if (isGuest) {
        methodHtml = '<span class="tv-method-pill guest"><i data-lucide="user-round"></i> Khách</span>';
      } else if (isBanOnly) {
        methodHtml = '<span class="tv-method-pill guest">—</span>';
      } else if (dev.login_method === 'qr') {
        methodHtml = `<span class="tv-method-pill qr" title="${dev.pair_code_hint ? 'Mã: ' + esc(dev.pair_code_hint) : 'Đăng nhập QR'}"><i data-lucide="qr-code"></i> QR</span>`;
      } else if (dev.login_method === 'activation_code') {
        methodHtml = '<span class="tv-method-pill code"><i data-lucide="ticket"></i> Mã KH</span>';
      }

      const ownerHtml = dev.user_id
        ? `
          <button type="button" class="tv-owner-btn" onclick="AdminCore.inspectUser('${escAttr(dev.user_id)}')" title="Mở Hồ Sơ Thành Viên">
            <span>${esc(dev.user_email || dev.user_name || dev.user_id)}</span>
          </button>
          <div class="tv-owner-sub">${esc(dev.user_name || '')}${dev.user_is_vip ? ' <span class="tv-vip-tag">VIP</span>' : ''}</div>
        `
        : `<span class="tv-cell-muted">${isGuest ? 'Khách chưa đăng nhập' : 'Chưa liên kết'}</span>`;

      const lastTs = dev.lastPresenceAt || dev.last_heartbeat_at || dev.last_active_at || dev.created_at;
      const safeInspectKey = escAttr(inspectKey);
      const safeSid = escAttr(sid);
      const safeTvId = escAttr(tvId);
      const safeName = escAttr(dev.device_name || 'Smart TV');
      const iconBoxCls = isBanned ? 'is-banned' : (isOnline ? 'is-online' : '');
      const isSelected = state.selectedDeviceKeys.has(inspectKey);

      return `
        <tr class="${isSelected ? 'is-selected-row' : ''}">
          <td class="tv-col-check">
            <input type="checkbox" class="tv-row-checkbox tv-dev-row-cb" data-dev-key="${safeInspectKey}" ${isSelected ? 'checked' : ''} aria-label="Chọn ${safeName}" onchange="window.SmartTvAdmin && window.SmartTvAdmin.toggleDeviceRowSelect('${safeInspectKey}', this.checked)">
          </td>
          <td>
            <div class="tv-device-cell">
              <div class="tv-device-icon-box ${iconBoxCls}">
                <i data-lucide="${platformIconName(dev.platform)}"></i>
              </div>
              <div class="tv-device-info">
                <div class="tv-device-title-row">
                  <span class="tv-device-name" title="${esc(dev.device_name || 'Smart TV')}">${esc(dev.device_name || 'Smart TV')}</span>
                  ${dev.app_version ? `<span class="tv-apk-pill">v${esc(dev.app_version)}</span>` : ''}
                </div>
                <div class="tv-device-sub" title="${esc(brandModel)} • TV ID: ${esc(tvId)}">${esc(brandModel)} &middot; ${esc(shortId(tvId, 12))}</div>
              </div>
            </div>
          </td>
          <td>${ownerHtml}</td>
          <td>${statusHtml}</td>
          <td>${methodHtml}</td>
          <td>
            <span class="tv-platform-tag">${esc(platformLabel(dev.platform, dev.platform_label))}</span>
            ${dev.os_version ? `<div class="tv-device-sub">OS ${esc(dev.os_version)}</div>` : ''}
          </td>
          <td><span class="tv-ip-code" title="${esc(dev.ip_address || '')}">${esc(dev.ip_address || '—')}</span></td>
          <td title="${esc(fmtDateTime(lastTs))}">
            <div class="tv-cell-time">${esc(fmtRelTime(lastTs))}</div>
          </td>
          <td class="tv-td-right">
            <div class="tv-row-actions">
              ${!isBanOnly ? `
                <button type="button" class="tv-act-btn" title="Chi tiết thiết bị & phần cứng" onclick="window.SmartTvAdmin.openDeviceInspector('${safeInspectKey}')">
                  <i data-lucide="eye"></i>
                </button>
              ` : ''}
              ${!isGuest && !isBanOnly && !isRevoked && sid ? `
                <button type="button" class="tv-act-btn warn" title="Đăng xuất Smart TV từ xa" onclick="window.SmartTvAdmin.revokeSession('${safeSid}', '${safeName}')">
                  <i data-lucide="log-out"></i>
                </button>
              ` : ''}
              ${tvId ? (isBanned ? `
                <button type="button" class="tv-act-btn success" title="Mở khóa thiết bị Smart TV (PIN 6 số)" onclick="window.SmartTvAdmin.unbanDevice('${safeTvId}', '${safeName}')">
                  <i data-lucide="unlock"></i>
                </button>
              ` : `
                <button type="button" class="tv-act-btn danger" title="Khóa cứng TV ID (PIN 6 số + thời hạn)" onclick="window.SmartTvAdmin.openBanDeviceModal('${safeInspectKey}', '${safeTvId}', '${safeName}')">
                  <i data-lucide="shield-ban"></i>
                </button>
              `) : ''}
              ${!isGuest && !isBanOnly && sid ? `
                <button type="button" class="tv-act-btn danger" title="Xóa cứng bản ghi phiên TV (PIN 6 số)" onclick="window.SmartTvAdmin.deleteSession('${safeSid}', '${safeName}')">
                  <i data-lucide="trash-2"></i>
                </button>
              ` : ''}
            </div>
          </td>
        </tr>
      `;
    }).join('');

    renderIcons(tbody);
  }

  function renderDevicesPagination(pg, renderedCount) {
    const info = document.getElementById('tvDevicesPaginationInfo');
    const controls = document.getElementById('tvDevicesPaginationControls');
    const total = Number(pg.total || renderedCount || 0);
    const page = Number(pg.page || 1);
    const totalPages = Math.max(1, Number(pg.totalPages || 1));

    if (info) {
      info.innerHTML = `Hiển thị <strong>${fmtNumber(renderedCount)}</strong> / <strong>${fmtNumber(total)}</strong> bản ghi (Trang <strong>${page}/${totalPages}</strong>)`;
    }
    if (controls) {
      controls.innerHTML = buildPaginationButtons(page, totalPages, 'window.SmartTvAdmin.goToDevicesPage');
    }
  }

  function buildPaginationButtons(page, totalPages, fnName) {
    if (totalPages <= 1) return '';
    const btns = [];
    btns.push(`<button type="button" class="tv-page-btn" ${page <= 1 ? 'disabled' : ''} onclick="${fnName}(${page - 1})">Trước</button>`);
    const start = Math.max(1, page - 2);
    const end = Math.min(totalPages, page + 2);
    for (let p = start; p <= end; p++) {
      btns.push(`<button type="button" class="tv-page-btn ${p === page ? 'active' : ''}" onclick="${fnName}(${p})">${p}</button>`);
    }
    btns.push(`<button type="button" class="tv-page-btn" ${page >= totalPages ? 'disabled' : ''} onclick="${fnName}(${page + 1})">Sau</button>`);
    return btns.join('');
  }

  function revokeSession(sessionId, deviceName) {
    const core = getCore();
    if (typeof core.revokeTvSessionQuick === 'function') {
      core.revokeTvSessionQuick(sessionId, deviceName, () => {
        loadDevices(true);
        loadOverview(true, true);
      });
    }
  }

  function unbanDevice(tvId, deviceName) {
    const core = getCore();
    if (typeof core.unbanTvDeviceQuick === 'function') {
      core.unbanTvDeviceQuick(tvId, deviceName, () => {
        loadDevices(true);
        loadOverview(true, true);
      });
    }
  }

  function openBanDeviceModal(rowKey, tvId, fallbackName) {
    const core = getCore();
    if (typeof core.openBanTvDevicePinModal !== 'function') return;
    const row = state.devicesById.get(rowKey) || {};
    core.openBanTvDevicePinModal({
      tvId: tvId || row.tv_id || '',
      hardwareId: row.hardware_id || '',
      deviceName: fallbackName || row.device_name || 'Smart TV',
      brand: row.brand || '',
      model: row.model || '',
      ip: row.ip_address || ''
    }, () => {
      loadDevices(true);
      loadOverview(true, true);
      if (state.activeTab === 'pair-logs') loadPairLogs(true);
    });
  }

  async function deleteSession(sessionId, deviceName) {
    const core = getCore();
    if (!requirePinModal(core)) return;

    const res = await core.openTvSecurityPinModal({
      title: 'Xóa Cứng Bản Ghi Phiên Smart TV',
      subtitle: `Xóa vĩnh viễn bản ghi phiên của thiết bị "${deviceName || sessionId}". Nếu TV đang hoạt động sẽ bị đăng xuất ngay lập tức.`,
      warningText: 'Thao tác xóa cứng không thể hoàn tác. Bắt buộc xác thực Mã PIN quản trị 6 số.',
      targetTitle: deviceName || sessionId,
      targetMeta: `Session ID: ${sessionId}`,
      targetBadge: 'XÓA PHIÊN',
      confirmLabel: 'Xác Nhận Xóa Cứng',
      confirmIcon: 'trash-2',
      danger: true,
      showReason: true,
      reasonPlaceholder: 'Lý do xóa bản ghi phiên (tùy chọn)...',
      defaultReason: '',
      onConfirm: async ({ pin, reason }) => {
        return tvApi(`/sessions/${encodeURIComponent(sessionId)}`, {
          method: 'DELETE',
          body: { pin, reason: reason || 'admin_deleted_session' }
        });
      }
    });

    if (res && res.data && res.data.success) {
      toast(buildRealtimeToast(res.data.message || 'Đã xóa bản ghi phiên Smart TV.', res.data.deliveredCount), 'success');
      loadDevices(true);
      loadOverview(true, true);
    }
  }

  // ─── TV IP / /24 BLOCKLIST PANEL ───────────────────────────────────────────

  function toggleIpBlocklistPanel(forceOpen) {
    const body = document.getElementById('tvBlockedIpsBody');
    const btn = document.getElementById('btnCollapseIpBlocklist');
    const next = typeof forceOpen === 'boolean' ? forceOpen : !state.ipBlocklistOpen;
    state.ipBlocklistOpen = next;
    if (body) body.hidden = !next;
    if (btn) {
      btn.setAttribute('aria-expanded', String(next));
      btn.classList.toggle('is-rotated', next);
    }
    if (next) {
      loadBlockedIps(true);
    }
  }

  function openIpBlocklistPanel() {
    if (state.activeTab !== 'devices') {
      switchTab('devices');
    }
    toggleIpBlocklistPanel(true);
    setTimeout(() => {
      const card = document.getElementById('tvBlockedIpsCard');
      if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
      const inp = document.getElementById('tvBlockIpTarget');
      if (inp) inp.focus();
    }, 100);
  }

  async function loadBlockedIps(fresh) {
    const tbody = document.getElementById('tvBlockedIpsTableBody');
    try {
      const { ok, data } = await tvApi('/blocked-ips' + (fresh ? '?fresh=1' : ''));
      if (!ok || !data || !data.success) return;
      const items = Array.isArray(data.items) ? data.items : (Array.isArray(data.blockedIps) ? data.blockedIps : []);
      state.blockedIps = items;
      setText('tvBlockedIpsCountBadge', `${fmtNumber(items.length)} đang chặn`);
      setText('tvIpBlocklistBtnCount', fmtNumber(items.length));
      setText('tvTeleBlockedIpsText', `${fmtNumber(items.length)} IP bị chặn`);
      setText('tvKpiBannedSub', `${fmtNumber(items.length)} IP / dải /24 bị chặn`);

      if (!tbody) return;
      if (items.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="6" class="tv-empty-cell">
              <i data-lucide="shield-check"></i>
              <div class="tv-empty-title">Chưa có địa chỉ IP hoặc dải /24 nào đang bị chặn</div>
            </td>
          </tr>
        `;
        renderIcons(tbody);
        return;
      }

      tbody.innerHTML = items.map((item) => {
        const target = String(item.target || '');
        const safeTarget = escAttr(target);
        const typePill = item.isSubnet24
          ? '<span class="tv-state-pill banned">Dải /24</span>'
          : '<span class="tv-state-pill revoked">IP đơn</span>';
        const expText = item.expiresAt ? fmtDateTime(item.expiresAt) : 'Vĩnh viễn';
        return `
          <tr>
            <td><span class="tv-ip-code">${esc(target)}</span></td>
            <td>${typePill}</td>
            <td><div class="tv-cell-reason">${esc(item.reason || 'Chặn bởi Admin')}</div></td>
            <td><div class="${item.expiresAt ? 'tv-cell-warn' : 'tv-cell-danger'}">${esc(expText)}</div></td>
            <td>
              <div class="tv-cell-strong">${esc(item.adminEmail || item.adminId || 'Admin')}</div>
              <div class="tv-device-sub">${esc(fmtRelTime(item.createdAt || item.updatedAt))}</div>
            </td>
            <td class="tv-td-right">
              <button type="button" class="tv-mini-action-btn is-success" onclick="window.SmartTvAdmin.unblockTvIp('${safeTarget}')" title="Gỡ chặn mục tiêu này">
                Gỡ chặn
              </button>
            </td>
          </tr>
        `;
      }).join('');
      renderIcons(tbody);
    } catch (_) {}
  }

  async function submitBlockIpForm() {
    const targetInput = document.getElementById('tvBlockIpTarget');
    const reasonInput = document.getElementById('tvBlockIpReason');
    const durSel = document.getElementById('tvBlockIpDuration');
    const subnetCb = document.getElementById('tvBlockIpSubnet24');
    const btn = document.getElementById('btnSubmitBlockIp');

    const target = String(targetInput?.value || '').trim();
    if (!target) {
      toast('Vui lòng nhập địa chỉ IP hoặc dải mạng /24 cần chặn.', 'warning');
      if (targetInput) targetInput.focus();
      return;
    }
    const isSubnet24 = Boolean(subnetCb?.checked) || target.endsWith('/24');
    const reason = String(reasonInput?.value || '').trim();
    const expiresAt = computeDurationIso(durSel ? durSel.value : 'permanent');

    if (btn) btn.disabled = true;
    try {
      const { ok, data } = await tvApi('/blocked-ips', {
        method: 'POST',
        body: { target, isSubnet24, reason, expiresAt }
      });
      if (ok && data.success) {
        toast(data.message || `Đã chặn ${target}!`, 'warning');
        if (targetInput) targetInput.value = '';
        if (reasonInput) reasonInput.value = '';
        if (subnetCb) subnetCb.checked = false;
        loadBlockedIps(true);
        loadOverview(true, true);
      } else {
        toast(data?.message || 'Không thể chặn địa chỉ IP này.', 'error');
      }
    } catch (_) {
      toast('Lỗi kết nối máy chủ khi chặn IP.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function blockTvIpQuick(ip, isSubnet24, defaultReason) {
    const cleanIp = String(ip || '').trim();
    if (!cleanIp) return;
    const core = getCore();
    const targetLabel = isSubnet24 ? `dải mạng /24 của ${cleanIp}` : `địa chỉ IP ${cleanIp}`;
    const confirmed = typeof core.showConfirmDialog === 'function'
      ? await core.showConfirmDialog({
          title: isSubnet24 ? 'Chặn Dải Mạng /24 Smart TV' : 'Chặn Địa Chỉ IP Smart TV',
          message: `Chặn ngay ${targetLabel} trong 24 giờ và ngắt tức thì mọi kết nối TV SSE trùng khớp? Bạn có thể gỡ chặn bất kỳ lúc nào tại Tab Thiết Bị.`,
          confirmText: isSubnet24 ? 'Chặn dải /24' : 'Chặn IP',
          cancelText: 'Hủy',
          danger: true
        })
      : true;
    if (!confirmed) return;

    try {
      const expiresAt = computeDurationIso('24h');
      const { ok, data } = await tvApi('/blocked-ips', {
        method: 'POST',
        body: {
          target: cleanIp,
          isSubnet24: Boolean(isSubnet24),
          reason: defaultReason || (isSubnet24 ? 'Chặn nhanh dải /24 nghi vấn QR' : 'Chặn nhanh IP nghi vấn QR'),
          expiresAt
        }
      });
      if (ok && data.success) {
        toast(data.message || `Đã chặn ${cleanIp}!`, 'warning');
        loadOverview(true, true);
        if (state.ipBlocklistOpen) loadBlockedIps(true);
      } else {
        toast(data?.message || 'Không thể chặn IP này.', 'error');
      }
    } catch (_) {
      toast('Lỗi kết nối máy chủ khi chặn IP.', 'error');
    }
  }

  async function unblockTvIp(target) {
    const cleanTarget = String(target || '').trim();
    if (!cleanTarget) return;
    const core = getCore();
    const confirmed = typeof core.showConfirmDialog === 'function'
      ? await core.showConfirmDialog({
          title: 'Gỡ Chặn IP Smart TV',
          message: `Gỡ chặn "${cleanTarget}" khỏi danh sách chặn TV IP Blocklist?`,
          confirmText: 'Gỡ chặn',
          cancelText: 'Hủy'
        })
      : true;
    if (!confirmed) return;

    try {
      const { ok, data } = await tvApi(`/blocked-ips/${encodeURIComponent(cleanTarget)}`, {
        method: 'DELETE'
      });
      if (ok && data.success) {
        toast(data.message || `Đã gỡ chặn ${cleanTarget}!`, 'success');
        loadBlockedIps(true);
        loadOverview(true, true);
      } else {
        toast(data?.message || 'Không thể gỡ chặn IP.', 'error');
      }
    } catch (_) {
      toast('Lỗi kết nối máy chủ khi gỡ chặn IP.', 'error');
    }
  }

  // ─── SLIDE-OVER DEVICE INSPECTOR DRAWER ────────────────────────────────────

  async function openDeviceInspector(sessionIdOrKey, silentRefresh) {
    const core = getCore();
    if (typeof core.openDrawer !== 'function') return;

    if (!silentRefresh) {
      core.openDrawer('Chi Tiết Thiết Bị Smart TV', 'Đang truy vấn thông số phần cứng & lịch sử ghép QR...', { icon: 'tv' });
    }
    const primaryBtn = document.getElementById('drawerPrimaryBtn');
    if (primaryBtn) primaryBtn.style.display = 'none';

    const content = document.getElementById('drawerContent');
    if (!content) return;
    if (!silentRefresh) {
      content.innerHTML = `
        <div class="tv-insp-loading">
          <div class="spinner-sm"></div>
          <div class="tv-empty-title">Đang tải thông số thiết bị Smart TV...</div>
        </div>
      `;
    }

    try {
      const { ok, data } = await tvApi(`/devices/${encodeURIComponent(sessionIdOrKey)}`);
      if (!ok || !data || !data.success || !data.device) {
        if (!silentRefresh) {
          content.innerHTML = `<div class="tv-empty-cell">${esc(data?.message || 'Không tìm thấy dữ liệu thiết bị Smart TV.')}</div>`;
        }
        return;
      }

      const dev = data.device;
      const owner = data.user || null;
      const otherTvs = Array.isArray(data.otherUserDevices) ? data.otherUserDevices : [];
      const pairHistory = Array.isArray(data.pairHistory) ? data.pairHistory : [];
      const banRecord = data.banRecord || null;
      const isBanned = Boolean(dev.isBannedDevice || banRecord);
      const isRevoked = Boolean(dev.revoked);
      const isGuest = Boolean(dev.isGuest);
      const sid = String(dev.session_id || '');
      const tvId = String(dev.tv_id || '');
      const safeName = escAttr(dev.device_name || 'Smart TV');

      state.openInspector = {
        key: String(sessionIdOrKey),
        sid,
        tvId,
        hardwareId: String(dev.hardware_id || '')
      };

      const subtitleEl = document.getElementById('drawerSubtitle');
      if (subtitleEl) {
        subtitleEl.textContent = `${dev.device_name || 'Smart TV'} • ${platformLabel(dev.platform, dev.platform_label)}`;
      }

      const banHtml = isBanned ? `
        <div class="tv-insp-ban-banner">
          <div class="tv-insp-ban-head">
            <i data-lucide="shield-ban"></i>
            <span>THIẾT BỊ ĐANG BỊ KHÓA CỨNG (BANNED)</span>
          </div>
          <div>Lý do: <strong>${esc(banRecord?.reason || dev.banReason || 'Vi phạm chính sách')}</strong></div>
          ${banRecord?.banned_at ? `<div class="tv-insp-ban-meta">Thời điểm khóa: ${esc(fmtDateTime(banRecord.banned_at))}${banRecord.expires_at ? ' · Hết hạn: ' + esc(fmtDateTime(banRecord.expires_at)) : ' · Vĩnh viễn'}</div>` : ''}
        </div>
      ` : '';

      const actionsHtml = `
        <div class="tv-insp-actions-bar">
          ${!isGuest && !isRevoked && sid ? `
            <button type="button" class="btn btn-outline btn-sm" onclick="AdminCore.revokeTvSessionQuick('${escAttr(sid)}', '${safeName}', function(){ window.SmartTvAdmin.openDeviceInspector('${escAttr(sessionIdOrKey)}'); window.SmartTvAdmin.refreshAll(false); })">
              <i data-lucide="log-out"></i> Đăng xuất từ xa
            </button>
          ` : ''}
          ${tvId ? (isBanned ? `
            <button type="button" class="btn btn-outline btn-sm tv-insp-btn-success" onclick="AdminCore.unbanTvDeviceQuick('${escAttr(tvId)}', '${safeName}', function(){ window.SmartTvAdmin.openDeviceInspector('${escAttr(sessionIdOrKey)}'); window.SmartTvAdmin.refreshAll(false); })">
              <i data-lucide="unlock"></i> Mở khóa thiết bị (PIN)
            </button>
          ` : `
            <button type="button" class="btn btn-danger btn-sm" onclick="AdminCore.openBanTvDevicePinModal({ tvId: '${escAttr(tvId)}', hardwareId: '${escAttr(dev.hardware_id || '')}', deviceName: '${safeName}', brand: '${escAttr(dev.brand || '')}', model: '${escAttr(dev.model || '')}', ip: '${escAttr(dev.ip_address || '')}' }, function(){ window.SmartTvAdmin.openDeviceInspector('${escAttr(sessionIdOrKey)}'); window.SmartTvAdmin.refreshAll(false); })">
              <i data-lucide="shield-ban"></i> Khóa cứng TV ID (PIN 6 số)
            </button>
          `) : ''}
          ${dev.ip_address ? `
            <button type="button" class="btn btn-outline btn-sm tv-insp-btn-danger" onclick="window.SmartTvAdmin.blockTvIpQuick('${escAttr(dev.ip_address)}', false, 'Chặn từ Device Inspector (${safeName})')">
              <i data-lucide="shield-off"></i> Chặn IP TV
            </button>
          ` : ''}
        </div>
      `;

      const ownerSectionHtml = owner ? `
        <div class="tv-insp-section">
          <div class="tv-insp-section-title">
            <span>Chủ Tài Khoản Đang Gắn</span>
            <button type="button" class="btn btn-xs btn-outline" onclick="AdminCore.inspectUser('${escAttr(owner.id)}')">
              <i data-lucide="user-round"></i> Mở Hồ Sơ
            </button>
          </div>
          <div class="tv-insp-owner-row">
            <div>
              <div class="tv-insp-owner-name">${esc(owner.name || owner.email)}</div>
              <div class="tv-insp-owner-sub">${esc(owner.email || owner.id)} &middot; ${owner.isVip ? esc(owner.vipPlan || 'VIP') : 'FREE'}</div>
            </div>
            <span class="tv-mini-pill">Đang gắn ${owner.activeTvCount || 0} / ${owner.limit || 1} TV</span>
          </div>
          ${otherTvs.length > 0 ? `
            <div class="tv-insp-other-wrap">
              <div class="tv-insp-other-title">THIẾT BỊ TV KHÁC CỦA TÀI KHOẢN NÀY (${otherTvs.length})</div>
              <div class="tv-insp-history-list">
                ${otherTvs.slice(0, 5).map((ot) => `
                  <div class="tv-insp-history-item">
                    <div class="tv-insp-hist-main">
                      <strong class="tv-cell-strong">${esc(ot.device_name || 'Smart TV')}</strong>
                      <div class="tv-insp-hist-meta">${esc(ot.brand || '')} ${esc(ot.model || '')} &middot; ${esc(ot.ip_address || '—')}</div>
                    </div>
                    <span class="tv-state-pill ${ot.revoked ? 'revoked' : (ot.isOnline ? 'online' : 'offline')}">${ot.revoked ? 'Đã đăng xuất' : (ot.isOnline ? 'Online' : 'Offline')}</span>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}
        </div>
      ` : '';

      const historyHtml = `
        <div class="tv-insp-section">
          <div class="tv-insp-section-title">
            <span>10 Lần Ghép Mã QR Gần Nhất Của Máy Này</span>
            <span class="tv-mini-pill">${pairHistory.length} lượt</span>
          </div>
          ${pairHistory.length === 0 ? `
            <div class="tv-empty-inline">Chưa ghi nhận lịch sử ghép mã QR nào từ TV ID này.</div>
          ` : `
            <div class="tv-insp-history-list">
              ${pairHistory.map((p) => {
                const st = formatPairStatusBadge(p.effectiveStatus || p.final_status);
                const net = formatNetworkBadge(p);
                return `
                  <div class="tv-insp-history-item">
                    <div class="tv-insp-hist-main">
                      <div class="tv-insp-hist-tags">
                        <span class="tv-code-hint is-sm">${esc(p.code_hint || '••••')}</span>
                        ${st}
                        ${net}
                      </div>
                      <div class="tv-insp-hist-meta">
                        ${esc(p.user_email || 'Chưa xác nhận')} &middot; TV: ${esc(p.tv_ip || '—')} ${p.phone_ip ? '→ ĐT: ' + esc(p.phone_ip) : ''}
                      </div>
                    </div>
                    <div class="tv-insp-hist-time">${esc(fmtRelTime(p.created_at))}</div>
                  </div>
                `;
              }).join('')}
            </div>
          `}
        </div>
      `;

      content.innerHTML = `
        ${banHtml}
        ${actionsHtml}

        <div class="tv-insp-section">
          <div class="tv-insp-section-title">
            <span>Thông Số Phần Cứng &amp; Ứng Dụng TV</span>
            <span class="tv-state-pill ${isBanned ? 'banned' : (isRevoked ? 'revoked' : (dev.presenceState === 'watching' && dev.isOnline ? 'watching' : (dev.isOnline ? 'online' : 'offline')))}">
              <span class="tv-state-dot"></span>
              ${isBanned ? 'Bị khóa' : (isRevoked ? 'Đã đăng xuất' : (dev.presenceState === 'watching' && dev.isOnline ? 'Đang xem' : (dev.isOnline ? 'Online' : 'Offline')))}
            </span>
          </div>
          <div class="tv-insp-spec-grid">
            <div class="tv-insp-spec-item">
              <div class="tv-insp-spec-label">TV ID</div>
              <div class="tv-insp-spec-val mono">${esc(tvId || '—')}</div>
            </div>
            <div class="tv-insp-spec-item">
              <div class="tv-insp-spec-label">Hardware ID</div>
              <div class="tv-insp-spec-val mono">${esc(dev.hardware_id || 'Chưa có')}</div>
            </div>
            <div class="tv-insp-spec-item">
              <div class="tv-insp-spec-label">Hãng &amp; Model</div>
              <div class="tv-insp-spec-val">${esc(dev.brand || 'Unknown')} ${esc(dev.model || '')}</div>
            </div>
            <div class="tv-insp-spec-item">
              <div class="tv-insp-spec-label">Nền tảng &amp; Hệ điều hành</div>
              <div class="tv-insp-spec-val">${esc(platformLabel(dev.platform, dev.platform_label))}${dev.os_version ? ' • OS ' + esc(dev.os_version) : ''}</div>
            </div>
            <div class="tv-insp-spec-item">
              <div class="tv-insp-spec-label">Phiên bản APK / Build</div>
              <div class="tv-insp-spec-val">v${esc(dev.app_version || '1.1.0')} (Build #${esc(dev.app_build || 1)})</div>
            </div>
            <div class="tv-insp-spec-item">
              <div class="tv-insp-spec-label">Độ phân giải / Leanback</div>
              <div class="tv-insp-spec-val">${esc(dev.screen_res || '—')} &middot; ${dev.is_leanback ? 'Leanback TV' : 'Standard'}</div>
            </div>
            <div class="tv-insp-spec-item">
              <div class="tv-insp-spec-label">IP TV / IP ghép QR</div>
              <div class="tv-insp-spec-val mono">${esc(dev.ip_address || '—')}${dev.paired_by_ip ? ' / ' + esc(dev.paired_by_ip) : ''}</div>
            </div>
            <div class="tv-insp-spec-item">
              <div class="tv-insp-spec-label">Hoạt động gần nhất</div>
              <div class="tv-insp-spec-val">${esc(fmtDateTime(dev.lastPresenceAt || dev.last_heartbeat_at || dev.last_active_at))}</div>
            </div>
          </div>
          ${dev.tv_user_agent ? `
            <div class="tv-insp-ua-wrap">
              <div class="tv-insp-spec-label">TV User-Agent</div>
              <pre class="tv-insp-ua-pre">${esc(dev.tv_user_agent)}</pre>
            </div>
          ` : ''}
        </div>

        ${ownerSectionHtml}
        ${historyHtml}
      `;

      renderIcons(content);
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (!silentRefresh) {
        content.innerHTML = '<div class="tv-empty-cell">Lỗi kết nối máy chủ khi tải chi tiết thiết bị Smart TV.</div>';
      }
    }
  }

  // ─── TAB 3: QR PAIR AUDIT LOGS & BULK CANCEL ───────────────────────────────

  function syncPairChipUI() {
    document.querySelectorAll('#tvPairStatusChips .tv-chip-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-pair-status') === state.pairStatus);
    });
  }

  function selectPairStatus(status, btn) {
    state.pairStatus = status || 'all';
    state.pairPage = 1;
    state.selectedPairIds.clear();
    updatePairBulkBar();
    if (btn) {
      document.querySelectorAll('#tvPairStatusChips .tv-chip-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
    } else {
      syncPairChipUI();
    }
    syncUrl(state.activeTab, { replace: true });
    loadPairLogs();
  }

  function onPairSearchInput(val) {
    state.pairSearch = String(val || '').trim();
    clearTimeout(state.pairSearchTimer);
    state.pairSearchTimer = setTimeout(() => {
      if (!state.initialized || state.activeTab !== 'pair-logs') return;
      state.pairPage = 1;
      syncUrl(state.activeTab, { replace: true });
      loadPairLogs();
    }, 240);
  }

  function goToPairsPage(page) {
    state.pairPage = Math.max(1, parseInt(page, 10) || 1);
    syncUrl(state.activeTab, { replace: true });
    loadPairLogs();
  }

  function updatePairBulkBar() {
    const bar = document.getElementById('tvPairsBulkBar');
    const countEl = document.getElementById('tvPairsBulkCount');
    const selectAll = document.getElementById('tvPairsSelectAll');
    const n = state.selectedPairIds.size;
    if (countEl) countEl.textContent = fmtNumber(n);
    if (bar) bar.hidden = n === 0;

    if (selectAll) {
      const cbs = Array.from(document.querySelectorAll('#tvPairLogsTableBody .tv-pair-row-cb'));
      const checkedCount = cbs.filter((cb) => cb.checked).length;
      selectAll.checked = cbs.length > 0 && checkedCount === cbs.length;
      selectAll.indeterminate = checkedCount > 0 && checkedCount < cbs.length;
    }
  }

  function togglePairRowSelect(pairId, checked) {
    if (!pairId) return;
    if (checked) state.selectedPairIds.add(pairId);
    else state.selectedPairIds.delete(pairId);
    updatePairBulkBar();
  }

  function toggleSelectAllPairs(checked) {
    const cbs = document.querySelectorAll('#tvPairLogsTableBody .tv-pair-row-cb');
    cbs.forEach((cb) => {
      const pid = cb.getAttribute('data-pair-id') || '';
      cb.checked = Boolean(checked);
      if (pid) {
        if (checked) state.selectedPairIds.add(pid);
        else state.selectedPairIds.delete(pid);
      }
    });
    updatePairBulkBar();
  }

  function clearPairSelection() {
    state.selectedPairIds.clear();
    document.querySelectorAll('#tvPairLogsTableBody .tv-pair-row-cb').forEach((cb) => { cb.checked = false; });
    updatePairBulkBar();
  }

  async function bulkCancelSelectedPairs() {
    const pairIds = Array.from(state.selectedPairIds);
    if (pairIds.length === 0) return;
    if (pairIds.length > 100) {
      toast('Chỉ được hủy tối đa 100 mã QR trong 1 lần thao tác.', 'warning');
      return;
    }

    const core = getCore();
    const ok = typeof core.showConfirmDialog === 'function'
      ? await core.showConfirmDialog({
          title: `Hủy Hàng Loạt ${pairIds.length} Mã QR`,
          message: `Xác nhận hủy ngay ${pairIds.length} mã ghép nối QR đã chọn? Các Smart TV đang hiển thị mã này sẽ không thể hoàn tất ghép nối.`,
          confirmText: `Hủy ${pairIds.length} mã QR`,
          cancelText: 'Giữ lại',
          danger: true
        })
      : true;
    if (!ok) return;

    try {
      const { ok: resOk, data } = await tvApi('/bulk/cancel-pairs', {
        method: 'POST',
        body: { pairIds, reason: 'admin_bulk_cancel_pair' }
      });
      if (resOk && data.success) {
        clearPairSelection();
        toast(data.message || `Đã hủy ${pairIds.length} mã QR thành công!`, 'success');
        loadPairLogs(true);
        loadOverview(true, true);
      } else {
        toast(data?.message || 'Không thể hủy hàng loạt mã QR.', 'error');
      }
    } catch (_) {
      toast('Lỗi kết nối máy chủ.', 'error');
    }
  }

  function formatPairStatusBadge(status) {
    switch (String(status || '').toLowerCase()) {
      case 'pending':   return '<span class="tv-state-pill pending"><span class="tv-state-dot"></span> Đang chờ</span>';
      case 'scanned':   return '<span class="tv-state-pill watching"><span class="tv-state-dot"></span> Đã quét QR</span>';
      case 'confirmed':
      case 'consumed':  return '<span class="tv-state-pill online"><span class="tv-state-dot"></span> Đã xác nhận</span>';
      case 'rejected':  return '<span class="tv-state-pill banned"><span class="tv-state-dot"></span> Từ chối</span>';
      case 'blocked':   return '<span class="tv-state-pill banned"><span class="tv-state-dot"></span> Bị chặn</span>';
      case 'cancelled': return '<span class="tv-state-pill revoked"><span class="tv-state-dot"></span> Đã hủy</span>';
      case 'expired':   return '<span class="tv-state-pill offline"><span class="tv-state-dot"></span> Hết hạn</span>';
      default:          return `<span class="tv-state-pill offline">${esc(status || '—')}</span>`;
    }
  }

  function formatNetworkBadge(log) {
    if (!log.phone_ip && !log.phone_masked_ip) {
      return '<span class="tv-net-badge none"><i data-lucide="minus"></i> Chưa quét</span>';
    }
    if (log.country_mismatch) {
      return '<span class="tv-net-badge country"><i data-lucide="globe"></i> Khác quốc gia</span>';
    }
    if (log.ip_mismatch || log.subnet_mismatch) {
      return '<span class="tv-net-badge diff"><i data-lucide="alert-triangle"></i> Khác mạng</span>';
    }
    return '<span class="tv-net-badge same"><i data-lucide="wifi"></i> Cùng mạng</span>';
  }

  async function loadPairLogs(silent) {
    const tbody = document.getElementById('tvPairLogsTableBody');
    if (!tbody) return;
    if (!silent && typeof getCore().renderTableSkeleton === 'function') {
      tbody.innerHTML = getCore().renderTableSkeleton(8, 6);
    }

    const params = new URLSearchParams();
    params.set('page', String(state.pairPage));
    params.set('limit', String(state.pairLimit));
    params.set('status', state.pairStatus || 'all');
    if (state.pairSearch) params.set('q', state.pairSearch);

    try {
      const { ok, status, data } = await tvApi('/pair-logs?' + params.toString());
      if (!ok || !data || !data.success) {
        const errMsg = data?.message || `Không thể tải nhật ký ghép mã QR (HTTP ${status || 500}).`;
        if (!silent) {
          toast(errMsg, 'error');
          renderTableErrorRow(tbody, 8, 'Không thể tải nhật ký ghép mã QR', errMsg, 'window.SmartTvAdmin.loadPairLogs()');
          setText('tvPairPaginationInfo', 'Không thể tải nhật ký ghép mã QR');
          const controls = document.getElementById('tvPairPaginationControls');
          if (controls) controls.innerHTML = '';
        }
        return;
      }

      state.tabLoaded['pair-logs'] = true;
      setText('tvPairLiveCount', fmtNumber(data.liveCount || 0));
      setText('tvPairMismatchCount', fmtNumber(data.mismatchCount24h || 0));

      const logs = Array.isArray(data.logs) ? data.logs : [];
      state.pairRowsById.clear();
      const validIds = new Set();
      logs.forEach((l) => {
        const pid = String(l.pair_id || l._id || '');
        if (pid) {
          state.pairRowsById.set(pid, l);
          validIds.add(pid);
        }
      });
      for (const pid of Array.from(state.selectedPairIds)) {
        if (!validIds.has(pid)) state.selectedPairIds.delete(pid);
      }

      renderPairLogsTable(logs);
      updatePairBulkBar();

      const pg = data.pagination || { total: logs.length, page: state.pairPage, totalPages: 1 };
      const info = document.getElementById('tvPairPaginationInfo');
      const controls = document.getElementById('tvPairPaginationControls');
      if (info) {
        info.innerHTML = `Hiển thị <strong>${fmtNumber(logs.length)}</strong> / <strong>${fmtNumber(pg.total || 0)}</strong> lượt ghép QR (Trang <strong>${pg.page || 1}/${pg.totalPages || 1}</strong>)`;
      }
      if (controls) {
        controls.innerHTML = buildPaginationButtons(Number(pg.page || 1), Math.max(1, Number(pg.totalPages || 1)), 'window.SmartTvAdmin.goToPairsPage');
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (!silent) {
        toast('Lỗi kết nối khi tải nhật ký ghép mã QR.', 'error');
        renderTableErrorRow(tbody, 8, 'Lỗi kết nối máy chủ', 'Không thể tải nhật ký ghép mã QR.', 'window.SmartTvAdmin.loadPairLogs()');
        setText('tvPairPaginationInfo', 'Lỗi kết nối khi tải dữ liệu');
        const controls = document.getElementById('tvPairPaginationControls');
        if (controls) controls.innerHTML = '';
      }
    }
  }

  function renderPairLogsTable(logs) {
    const tbody = document.getElementById('tvPairLogsTableBody');
    if (!tbody) return;

    if (!logs || logs.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="8" class="tv-empty-cell">
            <i data-lucide="qr-code"></i>
            <div class="tv-empty-title">Chưa có nhật ký ghép mã QR phù hợp</div>
            <div class="tv-empty-sub">Thử đổi bộ lọc trạng thái hoặc từ khóa tìm kiếm.</div>
          </td>
        </tr>
      `;
      renderIcons(tbody);
      return;
    }

    tbody.innerHTML = logs.map((log) => {
      const eff = String(log.effectiveStatus || log.final_status || 'pending').toLowerCase();
      const canCancel = eff === 'pending' || eff === 'scanned';
      const riskScore = Math.max(0, Number(log.risk_score || 0));
      const hasPhoneIp = Boolean(log.phone_ip || log.phone_masked_ip);
      const isSuspicious = Boolean(
        log.country_mismatch || log.ip_mismatch || log.subnet_mismatch ||
        riskScore > 0 || eff === 'rejected' || eff === 'blocked'
      );
      const brandModel = [log.brand && log.brand !== 'Unknown' ? log.brand : '', log.model || ''].filter(Boolean).join(' ') || platformLabel(log.platform);
      const rawTvIp = String(log.tv_ip || '').trim();
      const tvIp = rawTvIp || log.tv_masked_ip || '—';
      const phoneIp = log.phone_ip || log.phone_masked_ip || '—';
      const pairId = String(log.pair_id || log._id || '');
      const safePairId = escAttr(pairId);
      const safeTvId = escAttr(log.tv_id || '');
      const safeTvIp = escAttr(rawTvIp);
      const safeName = escAttr(log.device_name || 'Smart TV');
      const isSelected = state.selectedPairIds.has(pairId);

      const phoneChipMod = !hasPhoneIp
        ? ' is-pending'
        : (log.country_mismatch
          ? ' is-country-diff'
          : ((log.ip_mismatch || log.subnet_mismatch) ? ' is-diff' : ''));

      const riskPillHtml = riskScore > 0
        ? `<span class="tv-risk-pill ${riskScore >= 50 || log.country_mismatch ? 'is-high' : 'is-med'}" title="Điểm rủi ro ghép QR: ${riskScore}"><i data-lucide="shield-alert"></i> Rủi ro ${fmtNumber(riskScore)}</span>`
        : '';

      const ownerHtml = log.user_id
        ? `<button type="button" class="tv-owner-btn" onclick="AdminCore.inspectUser('${escAttr(log.user_id)}')" title="Mở Hồ Sơ Thành Viên"><span>${esc(log.user_email || log.user_id)}</span></button>`
        : `<span class="tv-cell-muted">${esc(log.user_email || 'Chưa xác nhận')}</span>`;

      return `
        <tr class="${isSelected ? 'is-selected-row' : ''}">
          <td class="tv-col-check">
            ${pairId ? `<input type="checkbox" class="tv-row-checkbox tv-pair-row-cb" data-pair-id="${safePairId}" ${isSelected ? 'checked' : ''} aria-label="Chọn mã QR ${escAttr(log.code_hint || pairId)}" onchange="window.SmartTvAdmin && window.SmartTvAdmin.togglePairRowSelect('${safePairId}', this.checked)">` : ''}
          </td>
          <td>
            <span class="tv-code-hint">${esc(log.code_hint || '••••')}</span>
          </td>
          <td>
            <div class="tv-device-info">
              <div class="tv-device-name" title="${esc(log.device_name || 'Smart TV')}">${esc(log.device_name || 'Smart TV')}</div>
              <div class="tv-device-sub" title="${esc(brandModel)} • TV ID: ${esc(log.tv_id || '')}">${esc(brandModel)} &middot; ${esc(shortId(log.tv_id, 12))}</div>
            </div>
          </td>
          <td>${ownerHtml}</td>
          <td>
            <div class="tv-ip-pair-stack">
              <div class="tv-ip-pair-ips">
                <span class="tv-ip-chip is-tv" title="IP Smart TV${log.tv_country ? ' (' + esc(log.tv_country) + ')' : ''}"><b>TV</b> <span>${esc(tvIp)}</span>${log.tv_country ? `<em class="tv-ip-cc">${esc(log.tv_country)}</em>` : ''}</span>
                <span class="tv-ip-arrow" aria-hidden="true">&rarr;</span>
                <span class="tv-ip-chip is-phone${phoneChipMod}" title="IP Điện thoại${log.phone_country ? ' (' + esc(log.phone_country) + ')' : ''}"><b>ĐT</b> <span>${esc(phoneIp)}</span>${log.phone_country ? `<em class="tv-ip-cc">${esc(log.phone_country)}</em>` : ''}</span>
              </div>
              <div class="tv-ip-pair-meta">
                ${formatNetworkBadge(log)}
                ${riskPillHtml}
              </div>
            </div>
          </td>
          <td>${formatPairStatusBadge(eff)}</td>
          <td title="${esc(fmtDateTime(log.created_at))}">
            <div class="tv-cell-time">${esc(fmtRelTime(log.created_at))}</div>
          </td>
          <td class="tv-td-right">
            <div class="tv-row-actions">
              ${canCancel && safePairId ? `
                <button type="button" class="tv-act-btn warn" title="Hủy mã QR đang chờ" onclick="window.SmartTvAdmin.cancelPairCode('${safePairId}')">
                  <i data-lucide="x-circle"></i>
                </button>
              ` : ''}
              ${rawTvIp ? `
                <button type="button" class="tv-act-btn ${isSuspicious ? 'danger' : 'warn'}" title="Chặn IP Smart TV (${esc(rawTvIp)})" onclick="window.SmartTvAdmin.blockTvIpQuick('${safeTvIp}', false, 'QR ghép nối đáng ngờ (Mã ${escAttr(log.code_hint || '')})')">
                  <i data-lucide="shield-off"></i>
                </button>
              ` : ''}
              ${safeTvId ? `
                <button type="button" class="tv-act-btn danger" title="Khóa cứng thiết bị TV này (PIN 6 số)" onclick="AdminCore.openBanTvDevicePinModal({ tvId: '${safeTvId}', hardwareId: '${escAttr(log.hardware_id || '')}', deviceName: '${safeName}', brand: '${escAttr(log.brand || '')}', model: '${escAttr(log.model || '')}', ip: '${safeTvIp}' }, function(){ window.SmartTvAdmin.refreshAll(false); })">
                  <i data-lucide="shield-ban"></i>
                </button>
              ` : ''}
            </div>
          </td>
        </tr>
      `;
    }).join('');

    renderIcons(tbody);
  }

  async function cancelPairCode(pairId) {
    const core = getCore();
    const ok = typeof core.showConfirmDialog === 'function'
      ? await core.showConfirmDialog({
          title: 'Hủy mã ghép nối QR',
          message: 'Hủy ngay lập tức mã QR đang chờ này? TV sẽ không thể hoàn tất ghép nối với mã cũ.',
          confirmText: 'Hủy mã QR',
          cancelText: 'Giữ lại',
          danger: true
        })
      : true;
    if (!ok) return;

    try {
      const { ok: resOk, data } = await tvApi(`/pair-logs/${encodeURIComponent(pairId)}/cancel`, {
        method: 'POST',
        body: { reason: 'admin_cancelled' }
      });
      if (resOk && data.success) {
        toast(data.message || 'Đã hủy mã QR thành công!', 'success');
        loadPairLogs(true);
      } else {
        toast(data?.message || 'Không thể hủy mã QR.', 'error');
      }
    } catch (_) {
      toast('Lỗi kết nối máy chủ.', 'error');
    }
  }

  // ─── TAB 4: CONFIG, POLICY, KILL-SWITCHES, APK CHECK & 3D BROADCAST STAGE ──

  const BROADCAST_PRESETS = {
    new4k: {
      text: 'Kho phim 4K Dolby Vision mới vừa lên sóng! Mở mục Phim Lẻ & Phim Bộ để trải nghiệm sắc nét ngay trên Smart TV.',
      level: 'info',
      enabled: true
    },
    vip: {
      text: 'Ưu đãi thành viên VIP: Xem phim 4K không quảng cáo, tốc độ tải cực nhanh và đồng bộ nhiều Smart TV trong gia đình.',
      level: 'info',
      enabled: true
    },
    maint: {
      text: 'Thông báo bảo trì: Hệ thống máy chủ Smart TV dự kiến nâng cấp nhanh trong 15 phút tới để tối ưu đường truyền 4K.',
      level: 'warning',
      enabled: true
    },
    clear: {
      text: '',
      level: 'info',
      enabled: false
    }
  };

  function toDatetimeLocalVal(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function populateConfigForm(data) {
    if (!data || typeof data !== 'object') return;
    const policy = data.policy || {};
    const remote = data.remote || {};
    const maxReg = policy.maxRegisteredTvs || {};
    const maxStr = policy.maxConcurrentStreams || {};
    const ticker = remote.broadcastTicker || {};
    const enabledTabs = remote.taiAppEnabledTabs || {};

    if (data.pinStatus) {
      renderDefaultPinBanner(data.pinStatus);
    }

    setInputVal('cfgMaxRegFree', maxReg.free ?? 1);
    setInputVal('cfgMaxRegVip', maxReg.vip ?? 3);
    setInputVal('cfgMaxRegVipYear', maxReg.vip_year ?? 5);
    setInputVal('cfgMaxRegAdmin', maxReg.admin ?? 20);
    setInputVal('cfgMaxStreamFree', maxStr.free ?? 1);
    setInputVal('cfgMaxStreamVip', maxStr.vip ?? 2);
    setInputVal('cfgMaxStreamVipYear', maxStr.vip_year ?? 3);
    setInputVal('cfgMaxStreamAdmin', maxStr.admin ?? 10);
    setInputVal('cfgQrSpamThreshold', policy.qrRatePer10mAlert ?? 10);
    setInputVal('cfgQrCreateLimitPer5mPerTv', policy.qrCreateLimitPer5mPerTv ?? 6);
    setInputVal('cfgQrCreateLimitPer5mPerIp', policy.qrCreateLimitPer5mPerIp ?? 20);
    setInputVal('cfgConcurrentStreamAction', policy.concurrentStreamAction === 'warn_only' ? 'warn_only' : 'kick_oldest');

    const mode = policy.limitMode === 'strict_block' ? 'strict_block' : 'auto_kick_oldest';
    const radioMode = document.querySelector(`input[name="tvLimitMode"][value="${mode}"]`);
    if (radioMode) radioMode.checked = true;

    setInputVal('cfgLatestAppVersion', remote.latestAppVersion || '1.1.0');
    setInputVal('cfgLatestAppBuild', remote.latestAppBuild ?? 0);
    setInputVal('cfgMinAppBuild', remote.minAppBuild ?? 1);
    setInputVal('cfgApkDownloadUrl', remote.apkDownloadUrl || '');
    setInputVal('cfgApkSha256', remote.apkSha256 || '');
    setInputVal('cfgApkSizeMb', remote.apkSizeMb || '');
    setInputVal('cfgDownloaderCode', remote.downloaderCode || '');
    setInputVal('cfgTvWebOrigin', remote.tvWebOrigin || '');
    setInputVal('cfgWebBuildVersion', remote.webBuildVersion || '');
    setInputVal('cfgTaiAppBanner', remote.taiAppBanner || '');
    setInputVal('cfgTvHeroMode', remote.tvHeroMode === 'featured_sync' ? 'featured_sync' : 'auto');
    setInputVal('cfgReleaseNotes', remote.releaseNotes || '');

    setChecked('cfgTaiAppTabAndroidTv', enabledTabs.androidTv !== false);
    setChecked('cfgTaiAppTabSmartTv', enabledTabs.smartTv !== false);
    setChecked('cfgTaiAppTabIos', enabledTabs.ios !== false);
    setChecked('cfgTaiAppTabAndroidPhone', enabledTabs.androidPhone !== false);

    // Server-Enforced Kill-Switches
    setChecked('cfgForceUpdate', Boolean(remote.forceUpdate));
    setChecked('cfgMaintenanceMode', Boolean(remote.maintenanceMode));
    setInputVal('cfgMaintenanceMessage', remote.maintenanceMessage || '');
    setChecked('cfgPausePairing', Boolean(remote.pausePairing));
    setChecked('cfgPauseTvLogin', Boolean(remote.pauseTvLogin));
    setChecked('cfgPauseTaiAppDownload', Boolean(remote.pauseTaiAppDownload));
    setChecked('cfgDisableGuestTv', Boolean(remote.disableGuestTv));
    setChecked('cfgPauseTvEnrichment', Boolean(remote.pauseTvEnrichment));
    setChecked('cfgBlockCountryMismatchPair', Boolean(remote.blockCountryMismatchPair));
    setChecked('cfgActivationCodeEnabled', Boolean(remote.activationCodeEnabled));

    // Broadcast Ticker
    setChecked('cfgTickerEnabled', Boolean(ticker.enabled));
    setInputVal('cfgTickerText', ticker.text || '');
    setInputVal('cfgTickerExpiresAt', toDatetimeLocalVal(ticker.expiresAt));

    const rawLvl = String(ticker.level || 'info').toLowerCase();
    const normLvl = rawLvl === 'critical'
      ? 'critical'
      : ((rawLvl === 'danger' || rawLvl === 'urgent') ? 'urgent' : (rawLvl === 'warning' ? 'warning' : 'info'));
    const radioLvl = document.querySelector(`input[name="tvTickerLevel"][value="${normLvl}"]`);
    if (radioLvl) radioLvl.checked = true;

    const checkBox = document.getElementById('tvApkCheckResult');
    if (checkBox) {
      checkBox.style.display = 'none';
      checkBox.innerHTML = '';
    }

    updateConfigStatusChip(remote);
    renderBellNotificationsList(remote.notifications);
    updateBroadcastPreview();
    syncConfigControlStates();
    markConfigDirty(false);

    // Re-render app version widget if loaded so minAppBuild warnings reflect latest config
    if (state.overviewData && Array.isArray(state.overviewData.appVersionBreakdown)) {
      renderAppVersionBreakdown(state.overviewData.appVersionBreakdown);
    }
  }

  function bindConfigFormListeners() {
    const pane = document.getElementById('tvPaneConfig');
    if (!pane) return;
    if (state.configPaneEl && state.configFormHandler) {
      state.configPaneEl.removeEventListener('input', state.configFormHandler);
      state.configPaneEl.removeEventListener('change', state.configFormHandler);
    }

    const handler = (ev) => {
      const target = ev && ev.target;
      if (!target || !target.matches || !target.matches('input, textarea, select')) return;
      if (target.id === 'cfgTickerText') {
        pane.querySelectorAll('.tv-preset-btn.is-active').forEach((b) => b.classList.remove('is-active'));
      }
      syncConfigControlStates();
      markConfigDirty(computeConfigFormDirty());
      if (
        target.id === 'cfgForceUpdate' ||
        target.id === 'cfgMaintenanceMode' ||
        target.id === 'cfgMaintenanceMessage' ||
        target.id === 'cfgTickerEnabled' ||
        target.id === 'cfgTickerText' ||
        target.name === 'tvTickerLevel'
      ) {
        updateBroadcastPreview();
      }
    };

    pane.addEventListener('input', handler);
    pane.addEventListener('change', handler);
    state.configPaneEl = pane;
    state.configFormHandler = handler;
  }

  function computeConfigFormDirty() {
    if (!state.configCache || !state.configCache.remote) {
      return true;
    }
    const policy = state.configCache.policy || {};
    const remote = state.configCache.remote || {};
    const maxReg = policy.maxRegisteredTvs || {};
    const maxStr = policy.maxConcurrentStreams || {};
    const ticker = remote.broadcastTicker || {};
    const enabledTabs = remote.taiAppEnabledTabs || {};

    const numDiff = (id, expected) => {
      const el = document.getElementById(id);
      if (!el) return false;
      const cur = parseInt(el.value, 10);
      return (Number.isFinite(cur) ? cur : 0) !== Number(expected);
    };
    const strDiff = (id, expected) => {
      const el = document.getElementById(id);
      if (!el) return false;
      return String(el.value || '').trim() !== String(expected ?? '').trim();
    };
    const boolDiff = (id, expected) => {
      const el = document.getElementById(id);
      if (!el) return false;
      return Boolean(el.checked) !== Boolean(expected);
    };

    // Policy fields
    if (
      numDiff('cfgMaxRegFree', maxReg.free ?? 1) ||
      numDiff('cfgMaxRegVip', maxReg.vip ?? 3) ||
      numDiff('cfgMaxRegVipYear', maxReg.vip_year ?? 5) ||
      numDiff('cfgMaxRegAdmin', maxReg.admin ?? 20) ||
      numDiff('cfgMaxStreamFree', maxStr.free ?? 1) ||
      numDiff('cfgMaxStreamVip', maxStr.vip ?? 2) ||
      numDiff('cfgMaxStreamVipYear', maxStr.vip_year ?? 3) ||
      numDiff('cfgMaxStreamAdmin', maxStr.admin ?? 10) ||
      numDiff('cfgQrSpamThreshold', policy.qrRatePer10mAlert ?? 10) ||
      numDiff('cfgQrCreateLimitPer5mPerTv', policy.qrCreateLimitPer5mPerTv ?? 6) ||
      numDiff('cfgQrCreateLimitPer5mPerIp', policy.qrCreateLimitPer5mPerIp ?? 20)
    ) {
      return true;
    }

    const expectedLimitMode = policy.limitMode === 'strict_block' ? 'strict_block' : 'auto_kick_oldest';
    const curLimitMode = document.querySelector('input[name="tvLimitMode"]:checked')?.value || 'auto_kick_oldest';
    if (curLimitMode !== expectedLimitMode) return true;

    const expectedConcAction = policy.concurrentStreamAction === 'warn_only' ? 'warn_only' : 'kick_oldest';
    const curConcAction = document.getElementById('cfgConcurrentStreamAction')?.value === 'warn_only' ? 'warn_only' : 'kick_oldest';
    if (curConcAction !== expectedConcAction) return true;

    // APK & /tai-app fields
    if (
      strDiff('cfgLatestAppVersion', remote.latestAppVersion || '1.1.0') ||
      numDiff('cfgLatestAppBuild', remote.latestAppBuild ?? 0) ||
      numDiff('cfgMinAppBuild', remote.minAppBuild ?? 1) ||
      strDiff('cfgApkDownloadUrl', remote.apkDownloadUrl || '') ||
      String(document.getElementById('cfgApkSha256')?.value || '').trim().toLowerCase() !== String(remote.apkSha256 || '').trim().toLowerCase() ||
      strDiff('cfgApkSizeMb', remote.apkSizeMb || '') ||
      strDiff('cfgDownloaderCode', remote.downloaderCode || '') ||
      strDiff('cfgTvWebOrigin', remote.tvWebOrigin || '') ||
      strDiff('cfgWebBuildVersion', remote.webBuildVersion || '') ||
      strDiff('cfgTaiAppBanner', remote.taiAppBanner || '') ||
      strDiff('cfgReleaseNotes', remote.releaseNotes || '') ||
      strDiff('cfgMaintenanceMessage', remote.maintenanceMessage || '')
    ) {
      return true;
    }

    const expectedHeroMode = remote.tvHeroMode === 'featured_sync' ? 'featured_sync' : 'auto';
    const curHeroMode = document.getElementById('cfgTvHeroMode')?.value === 'featured_sync' ? 'featured_sync' : 'auto';
    if (curHeroMode !== expectedHeroMode) return true;

    if (
      boolDiff('cfgTaiAppTabAndroidTv', enabledTabs.androidTv !== false) ||
      boolDiff('cfgTaiAppTabSmartTv', enabledTabs.smartTv !== false) ||
      boolDiff('cfgTaiAppTabIos', enabledTabs.ios !== false) ||
      boolDiff('cfgTaiAppTabAndroidPhone', enabledTabs.androidPhone !== false)
    ) {
      return true;
    }

    // All 9 Kill-Switches
    for (const def of KILL_SWITCH_DEFS) {
      if (boolDiff(def.inputId, Boolean(remote[def.field]))) {
        return true;
      }
    }

    // Broadcast Ticker
    const rawLvl = String(ticker.level || 'info').toLowerCase();
    const expectedLvl = rawLvl === 'critical'
      ? 'critical'
      : ((rawLvl === 'danger' || rawLvl === 'urgent') ? 'urgent' : (rawLvl === 'warning' ? 'warning' : 'info'));
    const curLvl = document.querySelector('input[name="tvTickerLevel"]:checked')?.value || 'info';
    if (
      boolDiff('cfgTickerEnabled', Boolean(ticker.enabled)) ||
      strDiff('cfgTickerText', ticker.text || '') ||
      strDiff('cfgTickerExpiresAt', toDatetimeLocalVal(ticker.expiresAt)) ||
      curLvl !== expectedLvl
    ) {
      return true;
    }

    return false;
  }

  function syncKillSwitchCardUI() {
    const savedRemote = state.configCache && state.configCache.remote ? state.configCache.remote : null;
    let pendingCount = 0;
    let savedActiveCount = 0;

    for (const def of KILL_SWITCH_DEFS) {
      const cb = document.getElementById(def.inputId);
      const row = cb ? cb.closest('.tv-switch-row') : document.querySelector(`.tv-switch-row[data-ks-field="${def.field}"]`);
      const badge = row ? row.querySelector('[data-ks-badge]') : null;
      const isChecked = Boolean(cb && cb.checked);
      const isSavedOn = savedRemote ? Boolean(savedRemote[def.field]) : isChecked;
      const isPending = Boolean(savedRemote) && (isChecked !== isSavedOn);

      if (isSavedOn) savedActiveCount++;
      if (isPending) pendingCount++;

      if (row) {
        row.classList.toggle('is-pending', isPending);
      }

      if (badge) {
        if (isPending) {
          badge.className = 'tv-switch-state-badge is-pending';
          badge.textContent = 'Chưa lưu';
          badge.title = isChecked
            ? 'Thay đổi cục bộ: sẽ BẬT công tắc này trên máy chủ sau khi bấm Lưu'
            : 'Thay đổi cục bộ: sẽ TẮT công tắc này trên máy chủ sau khi bấm Lưu';
        } else if (isChecked) {
          badge.className = 'tv-switch-state-badge is-active';
          badge.textContent = 'Đang bật';
          badge.title = 'Đã đồng bộ và đang thực thi trên máy chủ';
        } else {
          badge.className = 'tv-switch-state-badge';
          badge.textContent = '';
          badge.removeAttribute('title');
        }
      }
    }

    const actionBar = document.getElementById('tvKillSwitchesActionBar');
    const syncBadge = document.getElementById('tvKsSyncBadge');
    const syncText = document.getElementById('tvKsSyncText');
    const activeSummary = document.getElementById('tvKsActiveSummary');
    const resetBtn = document.getElementById('btnResetTvKillSwitches');
    const saveBtn = document.getElementById('btnSaveTvKillSwitches');

    if (actionBar) {
      actionBar.classList.toggle('is-pending', pendingCount > 0);
      actionBar.classList.toggle('is-synced', pendingCount === 0);
    }
    if (syncBadge) {
      syncBadge.classList.toggle('is-pending', pendingCount > 0);
      syncBadge.classList.toggle('is-synced', pendingCount === 0);
    }
    if (syncText) {
      syncText.textContent = pendingCount > 0
        ? `Có ${pendingCount} công tắc chưa lưu — bấm Lưu để áp dụng thật`
        : 'Đã đồng bộ máy chủ';
    }
    if (activeSummary) {
      activeSummary.textContent = savedActiveCount > 0
        ? `Đang bật ${savedActiveCount}/${KILL_SWITCH_DEFS.length} công tắc trên máy chủ`
        : 'Tất cả công tắc đang tắt trên máy chủ';
    }
    if (resetBtn) {
      resetBtn.style.display = pendingCount > 0 ? '' : 'none';
    }
    if (saveBtn) {
      saveBtn.classList.toggle('is-pending-cta', pendingCount > 0);
    }
  }

  function resetKillSwitchEdits() {
    const savedRemote = state.configCache && state.configCache.remote ? state.configCache.remote : null;
    if (!savedRemote) {
      loadConfig(true);
      return;
    }
    for (const def of KILL_SWITCH_DEFS) {
      setChecked(def.inputId, Boolean(savedRemote[def.field]));
    }
    updateBroadcastPreview();
    syncConfigControlStates();
    markConfigDirty(computeConfigFormDirty());
    toast('Đã hoàn tác các thay đổi Kill-Switch chưa lưu về đúng trạng thái máy chủ.', 'info');
  }

  function markConfigDirty(isDirty) {
    const dirty = isDirty === undefined ? true : Boolean(isDirty);
    state.configDirty = dirty;

    const bar = document.getElementById('tvConfigSaveBar');
    if (bar) {
      bar.classList.toggle('is-dirty', dirty);
    }

    const pill = document.getElementById('tvConfigDirtyPill');
    if (pill) {
      pill.classList.toggle('is-dirty', dirty);
      const labelText = dirty ? 'Có thay đổi chưa lưu' : 'Đã đồng bộ';
      const innerText = pill.querySelector('.tv-dirty-label, .tv-dirty-text');
      if (innerText) {
        innerText.textContent = labelText;
      } else {
        pill.textContent = labelText;
      }
    }
  }

  function syncConfigControlStates() {
    const pane = document.getElementById('tvPaneConfig');
    const scope = pane || document;

    // 1. Sync Radio Cards (.tv-radio-card -> .is-selected)
    scope.querySelectorAll('.tv-radio-card').forEach((card) => {
      const radio = card.querySelector('input[type="radio"]');
      card.classList.toggle('is-selected', Boolean(radio && radio.checked));
    });

    // 2. Sync Level Pills (.tv-level-pill -> .is-selected)
    scope.querySelectorAll('.tv-level-pill').forEach((pill) => {
      const radio = pill.querySelector('input[type="radio"]');
      pill.classList.toggle('is-selected', Boolean(radio && radio.checked));
    });

    // 3. Sync Smart Tone Switch Rows (.tv-switch-row -> .is-on)
    scope.querySelectorAll('.tv-switch-row').forEach((row) => {
      const cb = row.querySelector('input[type="checkbox"]');
      row.classList.toggle('is-on', Boolean(cb && cb.checked));
    });

    // 3a. Sync In-Card Kill-Switch pending/active badges & save bar
    syncKillSwitchCardUI();

    // 3b. Sync /tai-app tab pills
    scope.querySelectorAll('.tv-tab-check-pill').forEach((pill) => {
      const cb = pill.querySelector('input[type="checkbox"]');
      pill.classList.toggle('is-checked', Boolean(cb && cb.checked));
    });

    // 4. Sync QR Spam Preset Chips (.tv-preset-chip -> .active)
    const qrInput = document.getElementById('cfgQrSpamThreshold');
    const qrVal = qrInput ? parseInt(qrInput.value, 10) : NaN;
    scope.querySelectorAll('.tv-preset-chip').forEach((chip) => {
      const raw = chip.getAttribute('data-qr-val')
        ?? chip.getAttribute('data-preset')
        ?? chip.getAttribute('data-val')
        ?? chip.getAttribute('data-value')
        ?? chip.textContent;
      const chipVal = parseInt(String(raw || '').replace(/[^\d-]/g, ''), 10);
      const isMatch = Number.isFinite(qrVal) && Number.isFinite(chipVal) && chipVal === qrVal;
      chip.classList.toggle('active', isMatch);
      chip.setAttribute('aria-pressed', String(isMatch));
    });

    // 5. Sync Stepper boundary states
    scope.querySelectorAll('.tv-stepper').forEach((wrap) => {
      const input = wrap.querySelector('input[type="number"], .tv-stepper-input');
      const btns = wrap.querySelectorAll('.tv-step-btn');
      if (!input || btns.length < 2) return;
      const min = Number.isFinite(parseInt(input.min, 10)) ? parseInt(input.min, 10) : 0;
      const max = Number.isFinite(parseInt(input.max, 10)) ? parseInt(input.max, 10) : 9999;
      const val = parseInt(input.value, 10);
      if (Number.isFinite(val)) {
        btns[0].disabled = val <= min;
        btns[btns.length - 1].disabled = val >= max;
      }
    });

    // 6. Sync Live APK Status Strip (#cfgSummaryVer, #cfgSummaryBuild, #cfgSummaryChannel)
    const rawVer = String(document.getElementById('cfgLatestAppVersion')?.value || '1.1.0').trim();
    const cleanVer = rawVer ? rawVer.replace(/^v/i, '') : '1.1.0';
    setText('cfgSummaryVer', `v${cleanVer}`);

    const rawBuild = parseInt(document.getElementById('cfgMinAppBuild')?.value, 10);
    const buildNum = Number.isFinite(rawBuild) && rawBuild >= 1 ? rawBuild : 1;
    const rawLatestBuild = parseInt(document.getElementById('cfgLatestAppBuild')?.value, 10);
    const latestBuildNum = Number.isFinite(rawLatestBuild) && rawLatestBuild > 0 ? rawLatestBuild : 0;
    setText('cfgSummaryBuild', latestBuildNum > 0 ? `Build >= ${buildNum} · Mới #${latestBuildNum}` : `Build >= ${buildNum}`);

    const bellMetaRow = document.getElementById('tvBroadcastBellMetaRow');
    const saveToBellCb = document.getElementById('cfgBroadcastSaveToBell');
    if (bellMetaRow && saveToBellCb) {
      bellMetaRow.style.display = saveToBellCb.checked ? '' : 'none';
    }

    const apkUrl = String(document.getElementById('cfgApkDownloadUrl')?.value || '').trim();
    const isDirectApk = Boolean(apkUrl);
    const channelEl = document.getElementById('cfgSummaryChannel');
    if (channelEl) {
      channelEl.textContent = isDirectApk ? 'APK trực tiếp' : 'Web TV';
      channelEl.classList.toggle('is-direct', isDirectApk);
      const statCard = channelEl.closest('.tv-apk-stat');
      if (statCard) statCard.classList.toggle('is-direct', isDirectApk);
    }
  }

  function stepNum(inputId, delta) {
    const el = document.getElementById(inputId);
    if (!el) return;
    const min = Number.isFinite(parseInt(el.min, 10)) ? parseInt(el.min, 10) : 1;
    const max = Number.isFinite(parseInt(el.max, 10)) ? parseInt(el.max, 10) : 9999;
    const cur = parseInt(el.value, 10);
    const base = Number.isFinite(cur) ? cur : min;
    const step = Number(delta || 0);
    const next = Math.min(max, Math.max(min, base + step));
    el.value = String(next);
    syncConfigControlStates();
    markConfigDirty(computeConfigFormDirty());
  }

  function setQrThreshold(val) {
    const el = document.getElementById('cfgQrSpamThreshold');
    if (!el) return;
    const min = Number.isFinite(parseInt(el.min, 10)) ? parseInt(el.min, 10) : 3;
    const max = Number.isFinite(parseInt(el.max, 10)) ? parseInt(el.max, 10) : 500;
    const parsed = parseInt(val, 10);
    const clamped = Math.min(max, Math.max(min, Number.isFinite(parsed) ? parsed : 10));
    el.value = String(clamped);
    syncConfigControlStates();
    markConfigDirty(computeConfigFormDirty());
  }

  async function checkApkUrl(btnEl) {
    const urlInput = document.getElementById('cfgApkDownloadUrl');
    const resultEl = document.getElementById('tvApkCheckResult');
    const sizeInput = document.getElementById('cfgApkSizeMb');
    const url = String(urlInput?.value || '').trim();

    if (!url) {
      toast('Vui lòng nhập đường dẫn tải APK trước khi kiểm tra.', 'warning');
      if (urlInput) urlInput.focus();
      return;
    }

    const origHtml = btnEl ? btnEl.innerHTML : '';
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.innerHTML = '<i data-lucide="loader-2" class="spin"></i><span>Đang kiểm tra...</span>';
      renderIcons(btnEl);
    }

    try {
      const { ok, data } = await tvApi('/apk/check', {
        method: 'POST',
        body: { url }
      });

      if (!resultEl) return;

      if (!ok || !data || !data.success) {
        resultEl.className = 'tv-apk-check-result is-error';
        resultEl.innerHTML = `
          <i data-lucide="x-circle"></i>
          <div class="tv-apk-check-body">
            <span class="tv-apk-check-badge is-err">Không hợp lệ</span>
            <span class="tv-apk-check-meta">${esc(data?.message || 'URL APK không vượt qua kiểm tra bảo mật.')}</span>
          </div>
        `;
        resultEl.style.display = 'flex';
        renderIcons(resultEl);
        toast(data?.message || 'Link tải APK không hợp lệ.', 'error');
        return;
      }

      if (data.reachable) {
        const sizeText = data.sizeMb !== null && data.sizeMb !== undefined ? `${data.sizeMb} MB` : 'Chưa rõ dung lượng';
        const ctText = data.contentType || 'application/octet-stream';
        const redirectPart = data.finalUrl && data.finalUrl !== url
          ? ` · Redirect → ${shortId(data.finalUrl, 40)}`
          : '';
        resultEl.className = 'tv-apk-check-result is-ok';
        resultEl.innerHTML = `
          <i data-lucide="check-circle-2"></i>
          <div class="tv-apk-check-body">
            <span class="tv-apk-check-badge is-ok">HTTP ${esc(data.status)} OK</span>
            <span class="tv-apk-check-pill">${esc(sizeText)}</span>
            <span class="tv-apk-check-meta">${esc(ctText)}${esc(redirectPart)}</span>
          </div>
        `;
        resultEl.style.display = 'flex';
        renderIcons(resultEl);

        if (data.sizeMb !== null && data.sizeMb !== undefined && sizeInput) {
          const formattedSize = `${data.sizeMb} MB`;
          if (sizeInput.value !== formattedSize) {
            sizeInput.value = formattedSize;
            markConfigDirty(computeConfigFormDirty());
          }
        }
        toast(`Kiểm tra link APK thành công (HTTP ${data.status} · ${sizeText})!`, 'success');
      } else {
        resultEl.className = 'tv-apk-check-result is-error';
        resultEl.innerHTML = `
          <i data-lucide="alert-triangle"></i>
          <div class="tv-apk-check-body">
            <span class="tv-apk-check-badge is-err">HTTP ${esc(data.status || 0)}</span>
            <span class="tv-apk-check-meta">${esc(data.error || 'Máy chủ đích không phản hồi 2xx/3xx.')}</span>
          </div>
        `;
        resultEl.style.display = 'flex';
        renderIcons(resultEl);
        toast(`Link APK trả về lỗi (HTTP ${data.status || 0}).`, 'warning');
      }
    } catch (_) {
      toast('Lỗi kết nối máy chủ khi kiểm tra link APK.', 'error');
    } finally {
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.innerHTML = origHtml;
        renderIcons(btnEl);
      }
    }
  }

  async function copyApkUrl(btnEl) {
    const input = document.getElementById('cfgApkDownloadUrl');
    const url = String(input?.value || '').trim();
    if (!url) {
      toast('Chưa có link tải APK để sao chép.', 'warning');
      if (input) input.focus();
      return;
    }

    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(url);
        copied = true;
      }
    } catch (_) {}

    if (!copied) {
      try {
        const tmp = document.createElement('textarea');
        tmp.value = url;
        tmp.setAttribute('readonly', '');
        tmp.style.position = 'fixed';
        tmp.style.opacity = '0';
        document.body.appendChild(tmp);
        tmp.select();
        copied = document.execCommand('copy');
        document.body.removeChild(tmp);
      } catch (_) {}
    }

    if (!copied) {
      toast('Không thể sao chép tự động trên trình duyệt này.', 'warning');
      return;
    }

    toast('Đã sao chép link tải APK!', 'success');

    if (btnEl) {
      if (!btnEl.dataset.origHtml) {
        btnEl.dataset.origHtml = btnEl.innerHTML;
      }
      if (btnEl._copyResetTimer) {
        clearTimeout(btnEl._copyResetTimer);
      }
      btnEl.classList.add('is-copied');
      btnEl.innerHTML = '<i data-lucide="check"></i><span>Đã chép</span>';
      renderIcons(btnEl);
      btnEl._copyResetTimer = setTimeout(() => {
        btnEl.classList.remove('is-copied');
        if (btnEl.dataset.origHtml) {
          btnEl.innerHTML = btnEl.dataset.origHtml;
          renderIcons(btnEl);
        }
        btnEl._copyResetTimer = null;
      }, 1800);
    }
  }

  function applyBroadcastPreset(key) {
    const preset = BROADCAST_PRESETS[String(key || '').toLowerCase()];
    if (!preset) return;

    const textEl = document.getElementById('cfgTickerText');
    const toggleEl = document.getElementById('cfgTickerEnabled');
    if (textEl) textEl.value = preset.text;
    if (toggleEl) toggleEl.checked = Boolean(preset.text ? true : preset.enabled);

    const radioLvl = document.querySelector(`input[name="tvTickerLevel"][value="${preset.level}"]`);
    if (radioLvl) radioLvl.checked = true;

    const pane = document.getElementById('tvPaneConfig');
    if (pane) {
      pane.querySelectorAll('.tv-preset-btn').forEach((btn) => {
        const btnKey = btn.getAttribute('data-preset-key') || btn.getAttribute('data-preset') || '';
        btn.classList.toggle('is-active', Boolean(btnKey && btnKey === key && key !== 'clear'));
      });
    }

    updateBroadcastPreview();
    syncConfigControlStates();
    markConfigDirty(computeConfigFormDirty());
  }

  async function loadConfig(showToastMsg) {
    try {
      const { ok, data } = await tvApi('/config');
      if (!ok || !data || !data.success) {
        if (showToastMsg) toast(data?.message || 'Không thể tải cấu hình Smart TV.', 'error');
        return;
      }

      state.configCache = data;
      state.tabLoaded.config = true;
      populateConfigForm(data);
      if (showToastMsg) toast('Đã tải lại cấu hình từ máy chủ.', 'info');
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (showToastMsg) toast('Lỗi kết nối khi tải cấu hình Smart TV.', 'error');
    }
  }

  function setInputVal(id, val) {
    const el = document.getElementById(id);
    if (el) el.value = val !== undefined && val !== null ? String(val) : '';
  }

  function setChecked(id, checked) {
    const el = document.getElementById(id);
    if (el) el.checked = Boolean(checked);
  }

  function updateConfigVersionOnly(version) {
    const v = Math.max(1, Number(version) || 1);
    const verBadge = document.getElementById('tvConfigVersionBadge');
    const readout = document.getElementById('cfgVersionReadout');
    if (verBadge) {
      verBadge.innerHTML = `<i data-lucide="layers"></i> v${v}`;
      renderIcons(verBadge);
    }
    if (readout) readout.textContent = `v${v}`;
  }

  function updateConfigStatusChip(remote) {
    const version = Number(remote?.configVersion || 1);
    const chip = document.getElementById('tvConfigStatusChip');
    const stateLabel = document.getElementById('tvConfigStateLabel');

    updateConfigVersionOnly(version);

    const isMaint = Boolean(remote?.maintenanceMode);
    const isForce = Boolean(remote?.forceUpdate);
    const isPausedPair = Boolean(remote?.pausePairing);
    const isPausedLogin = Boolean(remote?.pauseTvLogin);
    const isPausedTaiApp = Boolean(remote?.pauseTaiAppDownload);
    const isDisableGuest = Boolean(remote?.disableGuestTv);
    const isPausedEnrich = Boolean(remote?.pauseTvEnrichment);
    const isBlockCountry = Boolean(remote?.blockCountryMismatchPair);

    const hasBlockingSwitch = isMaint || isPausedPair || isPausedLogin || isDisableGuest || isPausedTaiApp;
    const activeSecurityFields = KILL_SWITCH_DEFS
      .filter((d) => d.requiresPin && Boolean(remote?.[d.field]))
      .map((d) => CRITICAL_FIELD_LABELS[d.field] || d.field);
    const activeSecurityCount = activeSecurityFields.length;
    const activeNonForceCount = [
      isPausedPair,
      isPausedLogin,
      isPausedTaiApp,
      isDisableGuest,
      isPausedEnrich,
      isBlockCountry
    ].filter(Boolean).length;

    if (chip) {
      chip.classList.toggle('is-maint', isMaint);
      chip.classList.toggle('is-warn', !isMaint && (hasBlockingSwitch || isForce || activeSecurityCount > 0));
      chip.title = activeSecurityCount > 0
        ? `Remote Config v${version} · Đang bật ${activeSecurityCount} Kill-Switch: ${activeSecurityFields.join(', ')}`
        : `Phiên bản Remote Config v${version} đang đồng bộ với các ứng dụng TV`;
    }

    if (stateLabel) {
      if (isMaint) {
        stateLabel.textContent = activeSecurityCount > 1
          ? `Bảo trì TV (503) · ${activeSecurityCount} Kill-Switch`
          : 'Đang bật Bảo trì TV (503)';
      } else if (isForce) {
        stateLabel.textContent = activeNonForceCount > 0
          ? `Ép cập nhật >= Build ${remote.minAppBuild || 1} · +${activeNonForceCount} Kill-Switch`
          : `Ép cập nhật >= Build ${remote.minAppBuild || 1} (1 Kill-Switch)`;
      } else if (activeNonForceCount === 1) {
        if (isPausedPair) stateLabel.textContent = 'Tạm dừng ghép QR (1 Kill-Switch)';
        else if (isPausedLogin) stateLabel.textContent = 'Tạm dừng ĐN mật khẩu TV (1 Kill-Switch)';
        else if (isDisableGuest) stateLabel.textContent = 'Đã tắt Khách TV (1 Kill-Switch)';
        else if (isPausedTaiApp) stateLabel.textContent = 'Đang ẩn tải /tai-app (1 Kill-Switch)';
        else stateLabel.textContent = 'Đang bật 1 Kill-Switch';
      } else if (activeNonForceCount > 1) {
        stateLabel.textContent = `Đang bật ${activeNonForceCount} Kill-Switch`;
      } else {
        stateLabel.textContent = 'Hoạt động bình thường';
      }
    }
  }

  function updateBroadcastPreview() {
    const enabled = Boolean(document.getElementById('cfgTickerEnabled')?.checked);
    const text = String(document.getElementById('cfgTickerText')?.value || '');
    const levelRadio = document.querySelector('input[name="tvTickerLevel"]:checked');
    const rawLevel = String(levelRadio ? levelRadio.value : 'info').toLowerCase();
    const level = ['info', 'warning', 'urgent', 'critical'].includes(rawLevel) ? rawLevel : 'info';
    const maintEnabled = Boolean(document.getElementById('cfgMaintenanceMode')?.checked);
    const maintMsg = String(document.getElementById('cfgMaintenanceMessage')?.value || '').trim();

    document.querySelectorAll('#tvPaneConfig .tv-level-pill').forEach((pill) => {
      const radio = pill.querySelector('input[type="radio"]');
      pill.classList.toggle('is-selected', Boolean(radio && radio.checked));
    });

    const charCount = document.getElementById('cfgTickerCharCount');
    if (charCount) charCount.textContent = `${text.length} / 280`;

    const maintWrap = document.getElementById('cfgMaintenanceMsgWrap');
    if (maintWrap) maintWrap.style.display = maintEnabled ? '' : 'none';

    const statusTag = document.getElementById('tvPreviewStatusTag');
    if (statusTag) {
      if (maintEnabled) {
        statusTag.textContent = 'Đang bảo trì';
        statusTag.className = 'tv-preview-status-tag maint';
      } else {
        statusTag.textContent = enabled ? 'Đang phát sóng' : 'Đang tắt';
        statusTag.className = 'tv-preview-status-tag ' + (enabled ? 'on' : 'off');
      }
    }

    const stage = document.getElementById('tvPreviewStage3d');
    if (stage) {
      stage.setAttribute('data-glow', maintEnabled ? 'maintenance' : level);
    }

    const tickerBar = document.getElementById('tvPreviewTickerBar');
    const tickerBadge = document.getElementById('tvPreviewTickerBadge');
    const tickerText = document.getElementById('tvPreviewTickerText');
    if (tickerBar) {
      tickerBar.className = `tv-screen-ticker level-${level}${enabled ? '' : ' is-hidden'}`;
    }
    if (tickerBadge) {
      tickerBadge.textContent = level === 'critical'
        ? 'NGHIÊM TRỌNG'
        : (level === 'urgent' ? 'KHẨN CẤP' : (level === 'warning' ? 'CẢNH BÁO' : 'THÔNG BÁO'));
    }
    if (tickerText) {
      tickerText.textContent = text.trim() || 'Nhập nội dung thông báo để xem trước trực tiếp trên màn hình Smart TV...';
    }

    const maintOverlay = document.getElementById('tvPreviewMaintOverlay');
    const maintOverlayText = document.getElementById('tvPreviewMaintText');
    if (maintOverlay) maintOverlay.style.display = maintEnabled ? 'flex' : 'none';
    if (maintOverlayText) {
      maintOverlayText.textContent = maintMsg || 'Hệ thống Smart TV đang nâng cấp máy chủ, vui lòng quay lại sau ít phút.';
    }
  }

  function detectCriticalConfigChanges(nextRemote, prevRemote) {
    if (!nextRemote || typeof nextRemote !== 'object') return [];
    const prev = prevRemote || {};
    const changed = [];

    if (String(nextRemote.apkDownloadUrl || '').trim() !== String(prev.apkDownloadUrl || '').trim()) {
      changed.push('apkDownloadUrl');
    }

    if (String(nextRemote.apkSha256 || '').trim().toLowerCase() !== String(prev.apkSha256 || '').trim().toLowerCase()) {
      changed.push('apkSha256');
    }

    const boolFields = [
      'maintenanceMode',
      'forceUpdate',
      'pausePairing',
      'pauseTvLogin',
      'pauseTaiAppDownload',
      'disableGuestTv',
      'pauseTvEnrichment',
      'blockCountryMismatchPair'
    ];
    for (const f of boolFields) {
      if (Boolean(nextRemote[f]) !== Boolean(prev[f])) {
        changed.push(f);
      }
    }

    const bt = nextRemote.broadcastTicker;
    if (bt && bt.enabled && (bt.level === 'urgent' || bt.level === 'critical')) {
      const prevBt = prev.broadcastTicker || {};
      const tickerChanged = (
        Boolean(prevBt.enabled) !== Boolean(bt.enabled) ||
        String(prevBt.level || 'info') !== String(bt.level || 'info') ||
        String(prevBt.text || '') !== String(bt.text || '') ||
        String(prevBt.expiresAt || '') !== String(bt.expiresAt || '')
      );
      if (tickerChanged) {
        changed.push(`broadcastTicker(${bt.level})`);
      }
    }

    return changed;
  }

  function renderBellNotificationsList(list) {
    const container = document.getElementById('tvBellNotificationsList');
    const countEl = document.getElementById('tvBellNotificationsCount');
    const clearBtn = document.getElementById('btnClearBellNotifications');
    const items = Array.isArray(list) ? list : [];
    if (countEl) countEl.textContent = String(items.length);
    if (clearBtn) clearBtn.style.display = items.length > 0 ? '' : 'none';
    if (!container) return;

    if (items.length === 0) {
      container.innerHTML = '<div style="font-size:12px;color:#94a3b8;padding:8px 10px;border-radius:8px;border:1px dashed rgba(255,255,255,0.08);">Chưa có thông báo nào được lưu trong Chuông TV. Bật tùy chọn "Lưu thêm vào Chuông Thông báo" khi phát sóng để thêm tin.</div>';
      return;
    }

    const levelColor = {
      urgent: '#ef4444',
      warning: '#f59e0b',
      gold: '#eab308',
      info: '#38bdf8'
    };

    container.innerHTML = items.map((item) => {
      const id = String(item?.id || '');
      const lvl = String(item?.level || 'info').toLowerCase();
      const accent = levelColor[lvl] || '#38bdf8';
      const title = esc(item?.title || 'Thông báo từ APhim TV');
      const bodyText = esc(item?.body || '');
      const created = item?.createdAt ? fmtDateTime(item.createdAt) : '';
      const routeBadge = item?.actionRoute ? ` · <code>${esc(item.actionRoute)}</code>` : '';
      return `
        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:8px 10px;border-radius:8px;border:1px solid rgba(255,255,255,0.08);border-left:3px solid ${accent};background:rgba(15,23,42,0.55);">
          <div style="min-width:0;flex:1;">
            <div style="font-size:12.5px;font-weight:700;color:#f8fafc;line-height:1.3;">${title}</div>
            ${bodyText ? `<div style="font-size:12px;color:#cbd5e1;margin-top:2px;word-break:break-word;">${bodyText}</div>` : ''}
            <div style="font-size:11px;color:#94a3b8;margin-top:4px;">${esc(lvl.toUpperCase())}${created ? ` · ${esc(created)}` : ''}${routeBadge}</div>
          </div>
          <button type="button" class="tv-inline-action-btn" style="flex-shrink:0;padding:4px 8px;" onclick="window.SmartTvAdmin && window.SmartTvAdmin.removeBellNotification('${escAttr(id)}')" title="Xóa thông báo này khỏi Chuông TV">
            <i data-lucide="x"></i>
          </button>
        </div>
      `;
    }).join('');
    renderIcons(container);
  }

  async function updateBellNotifications(nextList, successMsg) {
    try {
      const { ok, data } = await tvApi('/config', {
        method: 'PUT',
        body: { remote: { notifications: nextList } }
      });
      if (ok && data && data.success) {
        if (!state.configCache) state.configCache = {};
        if (data.remote) {
          state.configCache.remote = data.remote;
          updateConfigStatusChip(data.remote);
          renderBellNotificationsList(data.remote.notifications);
        }
        toast(buildRealtimeToast(successMsg || 'Đã cập nhật Hộp thư Chuông Thông báo TV.', data.deliveredCount), 'success');
      } else {
        toast(data?.message || 'Không thể cập nhật danh sách Chuông Thông báo TV.', 'error');
      }
    } catch (_) {
      toast('Lỗi kết nối máy chủ khi cập nhật Chuông Thông báo TV.', 'error');
    }
  }

  async function removeBellNotification(notifId) {
    if (!notifId) return;
    const current = Array.isArray(state.configCache?.remote?.notifications)
      ? state.configCache.remote.notifications
      : [];
    const nextList = current.filter((n) => String(n?.id || '') !== String(notifId));
    await updateBellNotifications(nextList, 'Đã xóa thông báo khỏi Chuông TV.');
  }

  async function clearAllBellNotifications() {
    const current = Array.isArray(state.configCache?.remote?.notifications)
      ? state.configCache.remote.notifications
      : [];
    if (current.length === 0) return;
    await updateBellNotifications([], 'Đã xóa toàn bộ thông báo trong Chuông TV.');
  }

  function handleBroadcastSuccess(data, enabled) {
    if (!state.configCache) state.configCache = {};
    if (data.remote) {
      state.configCache.remote = data.remote;
      updateConfigStatusChip(data.remote);
      renderBellNotificationsList(data.remote.notifications);
      const bt = data.remote.broadcastTicker || {};
      setChecked('cfgTickerEnabled', Boolean(bt.enabled));
      setInputVal('cfgTickerText', bt.text || '');
      setInputVal('cfgTickerExpiresAt', toDatetimeLocalVal(bt.expiresAt));
      if (data.savedNotification) {
        setInputVal('cfgBroadcastBellTitle', '');
      }
      const rawLvl = String(bt.level || 'info').toLowerCase();
      const normLvl = rawLvl === 'critical'
        ? 'critical'
        : ((rawLvl === 'danger' || rawLvl === 'urgent') ? 'urgent' : (rawLvl === 'warning' ? 'warning' : 'info'));
      const radioLvl = document.querySelector(`input[name="tvTickerLevel"][value="${normLvl}"]`);
      if (radioLvl) radioLvl.checked = true;
      updateBroadcastPreview();
      syncConfigControlStates();
      markConfigDirty(computeConfigFormDirty());
    } else if (data.configVersion) {
      updateConfigVersionOnly(data.configVersion);
      markConfigDirty(computeConfigFormDirty());
    }
    const delivered = Number(data.deliveredCount ?? 0);
    const fallbackMsg = enabled
      ? `Đã đồng bộ tức thì thông báo tới ${fmtNumber(delivered)} Smart TV đang mở.`
      : `Đã tắt thông báo và đồng bộ tức thì tới ${fmtNumber(delivered)} Smart TV đang mở.`;
    toast(buildRealtimeToast(data.message || fallbackMsg, delivered), 'success');
  }

  async function broadcastNow() {
    const btn = document.getElementById('tvBroadcastInstantBtn');
    const toggleEl = document.getElementById('cfgTickerEnabled');
    const textEl = document.getElementById('cfgTickerText');
    const text = String(textEl?.value || '').trim().slice(0, 280);
    const level = document.querySelector('input[name="tvTickerLevel"]:checked')?.value || 'info';
    const rawExp = String(document.getElementById('cfgTickerExpiresAt')?.value || '').trim();
    const expiresAt = rawExp ? new Date(rawExp).toISOString() : null;
    const saveToBellInbox = Boolean(document.getElementById('cfgBroadcastSaveToBell')?.checked);
    const title = String(document.getElementById('cfgBroadcastBellTitle')?.value || '').trim().slice(0, 120);
    const actionRoute = String(document.getElementById('cfgBroadcastActionRoute')?.value || '').trim();

    let enabled = Boolean(toggleEl?.checked);
    const wasSavedEnabled = Boolean(state.configCache?.remote?.broadcastTicker?.enabled);

    if (!enabled && text && !wasSavedEnabled) {
      enabled = true;
      if (toggleEl) toggleEl.checked = true;
      updateBroadcastPreview();
    }

    if (enabled && !text) {
      toast('Vui lòng nhập nội dung thông báo chạy chữ trước khi phát tức thì lên Smart TV.', 'warning');
      if (textEl) textEl.focus();
      return;
    }

    const broadcastBody = { enabled, text, level, expiresAt, saveToBellInbox, title, actionRoute };

    const core = getCore();
    const needsPin = level === 'urgent' || level === 'critical';

    const promptPinBroadcast = async () => {
      if (!requirePinModal(core)) return;
      const modalRes = await core.openTvSecurityPinModal({
        title: `Xác Thực Phát Thông Báo Mức ${level === 'critical' ? 'NGHIÊM TRỌNG' : 'KHẨN CẤP'}`,
        subtitle: 'Thông báo mức Khẩn cấp / Nghiêm trọng sẽ hiển thị nổi bật ngay lập tức trên toàn bộ màn hình Smart TV đang mở.',
        warningText: text ? `Nội dung phát sóng: "${text.slice(0, 140)}${text.length > 140 ? '...' : ''}"` : 'Tắt thông báo khẩn cấp trên toàn bộ Smart TV.',
        targetTitle: `Broadcast Ticker (${level.toUpperCase()})`,
        targetMeta: 'POST /api/admin/tv/broadcast-now',
        targetBadge: level.toUpperCase(),
        confirmLabel: 'Xác Nhận Phát Sóng TV',
        confirmIcon: 'zap',
        danger: true,
        showReason: false,
        onConfirm: async ({ pin }) => {
          return tvApi('/broadcast-now', {
            method: 'POST',
            body: { ...broadcastBody, pin }
          });
        }
      });
      if (modalRes && modalRes.data && modalRes.data.success) {
        handleBroadcastSuccess(modalRes.data, enabled);
      }
    };

    if (needsPin) {
      await promptPinBroadcast();
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i data-lucide="loader-2" class="spin"></i><span>Đang phát sóng...</span>';
      renderIcons(btn);
    }

    try {
      const { ok, status, data } = await tvApi('/broadcast-now', {
        method: 'POST',
        body: broadcastBody
      });
      if (ok && data.success) {
        handleBroadcastSuccess(data, enabled);
      } else if (status === 400 && data?.code === 'PIN_REQUIRED') {
        await promptPinBroadcast();
      } else {
        toast(data?.message || 'Không thể phát thông báo tức thì lên Smart TV.', 'error');
      }
    } catch (_) {
      toast('Lỗi kết nối máy chủ khi phát thông báo Smart TV.', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<i data-lucide="zap"></i><span>Gửi Tức Thì Lên TV</span>';
        renderIcons(btn);
      }
    }
  }

  function detectServerConfigMismatch(submittedRemote, returnedRemote) {
    if (!submittedRemote || !returnedRemote || typeof returnedRemote !== 'object') return [];
    const mismatched = [];
    for (const def of KILL_SWITCH_DEFS) {
      const expected = Boolean(submittedRemote[def.field]);
      const hasKey = Object.prototype.hasOwnProperty.call(returnedRemote, def.field);
      const actual = Boolean(returnedRemote[def.field]);
      if (!hasKey || actual !== expected) {
        mismatched.push(def.field);
      }
    }
    return mismatched;
  }

  function applySavedConfigState(data, submittedPayload) {
    const nextCache = {
      ...(state.configCache || {}),
      policy: data.policy || state.configCache?.policy || {},
      remote: data.remote || state.configCache?.remote || {},
      pinStatus: data.pinStatus || state.configCache?.pinStatus
    };
    state.configCache = nextCache;
    state.tabLoaded.config = true;

    populateConfigForm({
      policy: nextCache.policy,
      remote: nextCache.remote,
      pinStatus: nextCache.pinStatus
    });

    const mismatchedFields = detectServerConfigMismatch(submittedPayload?.remote, data.remote);
    if (mismatchedFields.length > 0) {
      const readable = mismatchedFields.map((f) => CRITICAL_FIELD_LABELS[f] || f).join(', ');
      toast(
        `Cảnh báo: Máy chủ chưa áp dụng công tắc mới (cần khởi động lại server Node.js)! Chưa đồng bộ: ${readable}.`,
        'error'
      );
      return;
    }

    toast(buildRealtimeToast(data.message || 'Đã lưu cấu hình Smart TV thành công!', data.deliveredCount), 'success');
  }

  async function saveConfig() {
    const btn = document.getElementById('btnSaveTvConfig');
    const ksBtn = document.getElementById('btnSaveTvKillSwitches');
    const apkUrl = String(document.getElementById('cfgApkDownloadUrl')?.value || '').trim();
    if (apkUrl && !/^https?:\/\//i.test(apkUrl)) {
      toast('Link tải APK phải bắt đầu bằng https:// hoặc http://.', 'error');
      return;
    }

    const apkSha256 = String(document.getElementById('cfgApkSha256')?.value || '').trim().toLowerCase();
    if (apkSha256 && !/^[a-f0-9]{64}$/.test(apkSha256)) {
      toast('Mã SHA-256 phải gồm đúng 64 ký tự thập lục phân (a-f, 0-9).', 'error');
      const shaEl = document.getElementById('cfgApkSha256');
      if (shaEl) shaEl.focus();
      return;
    }

    const tvWebOrigin = String(document.getElementById('cfgTvWebOrigin')?.value || '').trim();
    if (tvWebOrigin && !/^https:\/\//i.test(tvWebOrigin)) {
      toast('Origin Web TV phải bắt đầu bằng https://.', 'error');
      const orgEl = document.getElementById('cfgTvWebOrigin');
      if (orgEl) orgEl.focus();
      return;
    }

    const limitMode = document.querySelector('input[name="tvLimitMode"]:checked')?.value || 'auto_kick_oldest';
    const concurrentStreamAction = document.getElementById('cfgConcurrentStreamAction')?.value === 'warn_only' ? 'warn_only' : 'kick_oldest';
    const tickerLevel = document.querySelector('input[name="tvTickerLevel"]:checked')?.value || 'info';
    const rawExp = String(document.getElementById('cfgTickerExpiresAt')?.value || '').trim();
    const expiresAt = rawExp ? new Date(rawExp).toISOString() : null;

    const payload = {
      policy: {
        maxRegisteredTvs: {
          free: parseInt(document.getElementById('cfgMaxRegFree')?.value, 10) || 1,
          vip: parseInt(document.getElementById('cfgMaxRegVip')?.value, 10) || 3,
          vip_year: parseInt(document.getElementById('cfgMaxRegVipYear')?.value, 10) || 5,
          admin: parseInt(document.getElementById('cfgMaxRegAdmin')?.value, 10) || 20
        },
        maxConcurrentStreams: {
          free: parseInt(document.getElementById('cfgMaxStreamFree')?.value, 10) || 1,
          vip: parseInt(document.getElementById('cfgMaxStreamVip')?.value, 10) || 2,
          vip_year: parseInt(document.getElementById('cfgMaxStreamVipYear')?.value, 10) || 3,
          admin: parseInt(document.getElementById('cfgMaxStreamAdmin')?.value, 10) || 10
        },
        limitMode,
        concurrentStreamAction,
        qrRatePer10mAlert: parseInt(document.getElementById('cfgQrSpamThreshold')?.value, 10) || 10,
        qrCreateLimitPer5mPerTv: parseInt(document.getElementById('cfgQrCreateLimitPer5mPerTv')?.value, 10) || 6,
        qrCreateLimitPer5mPerIp: parseInt(document.getElementById('cfgQrCreateLimitPer5mPerIp')?.value, 10) || 20
      },
      remote: {
        latestAppVersion: String(document.getElementById('cfgLatestAppVersion')?.value || '1.1.0').trim(),
        latestAppBuild: Math.max(0, parseInt(document.getElementById('cfgLatestAppBuild')?.value, 10) || 0),
        minAppBuild: parseInt(document.getElementById('cfgMinAppBuild')?.value, 10) || 1,
        webBuildVersion: String(document.getElementById('cfgWebBuildVersion')?.value || '').trim().slice(0, 48),
        apkDownloadUrl: apkUrl,
        apkSha256,
        apkSizeMb: String(document.getElementById('cfgApkSizeMb')?.value || '').trim(),
        downloaderCode: String(document.getElementById('cfgDownloaderCode')?.value || '').trim(),
        tvWebOrigin,
        taiAppBanner: String(document.getElementById('cfgTaiAppBanner')?.value || '').trim(),
        taiAppEnabledTabs: {
          androidTv: Boolean(document.getElementById('cfgTaiAppTabAndroidTv')?.checked),
          smartTv: Boolean(document.getElementById('cfgTaiAppTabSmartTv')?.checked),
          ios: Boolean(document.getElementById('cfgTaiAppTabIos')?.checked),
          androidPhone: Boolean(document.getElementById('cfgTaiAppTabAndroidPhone')?.checked)
        },
        tvHeroMode: document.getElementById('cfgTvHeroMode')?.value === 'featured_sync' ? 'featured_sync' : 'auto',
        releaseNotes: String(document.getElementById('cfgReleaseNotes')?.value || '').trim(),
        forceUpdate: Boolean(document.getElementById('cfgForceUpdate')?.checked),
        maintenanceMode: Boolean(document.getElementById('cfgMaintenanceMode')?.checked),
        maintenanceMessage: String(document.getElementById('cfgMaintenanceMessage')?.value || '').trim(),
        pausePairing: Boolean(document.getElementById('cfgPausePairing')?.checked),
        pauseTvLogin: Boolean(document.getElementById('cfgPauseTvLogin')?.checked),
        pauseTaiAppDownload: Boolean(document.getElementById('cfgPauseTaiAppDownload')?.checked),
        disableGuestTv: Boolean(document.getElementById('cfgDisableGuestTv')?.checked),
        pauseTvEnrichment: Boolean(document.getElementById('cfgPauseTvEnrichment')?.checked),
        blockCountryMismatchPair: Boolean(document.getElementById('cfgBlockCountryMismatchPair')?.checked),
        activationCodeEnabled: Boolean(document.getElementById('cfgActivationCodeEnabled')?.checked),
        broadcastTicker: {
          enabled: Boolean(document.getElementById('cfgTickerEnabled')?.checked),
          text: String(document.getElementById('cfgTickerText')?.value || '').trim().slice(0, 280),
          level: tickerLevel,
          expiresAt
        }
      }
    };

    const criticalFields = detectCriticalConfigChanges(payload.remote, state.configCache?.remote);
    const core = getCore();

    const promptPinSave = async (fieldsList) => {
      if (!requirePinModal(core)) return;
      const readableFields = (fieldsList || []).map((f) => CRITICAL_FIELD_LABELS[f] || f);
      const modalRes = await core.openTvSecurityPinModal({
        title: 'Xác Thực Thay Đổi Cấu Hình Quan Trọng Smart TV',
        subtitle: 'Thay đổi Kill-Switch, đường dẫn tải APK hoặc thông báo khẩn cấp sẽ áp dụng ngay trên toàn hệ thống TV & /tai-app.',
        warningText: readableFields.length > 0
          ? `Các mục quan trọng sắp thay đổi: ${readableFields.join(', ')}.`
          : 'Thay đổi cấu hình độ ảnh hưởng cao yêu cầu xác thực Mã PIN 6 số.',
        targetTitle: 'Cấu Hình Smart TV & Kill-Switches',
        targetMeta: 'PUT /api/admin/tv/config',
        targetBadge: 'CRITICAL CONFIG',
        confirmLabel: 'Xác Nhận Lưu Cấu Hình',
        confirmIcon: 'save',
        danger: true,
        showReason: true,
        reasonPlaceholder: 'Ghi chú lý do thay đổi (lưu vào Nhật ký Quản trị)...',
        defaultReason: '',
        onConfirm: async ({ pin, reason }) => {
          return tvApi('/config', {
            method: 'PUT',
            body: { ...payload, pin, note: reason || undefined }
          });
        }
      });
      if (modalRes && modalRes.data && modalRes.data.success) {
        applySavedConfigState(modalRes.data, payload);
      }
    };

    if (criticalFields.length > 0) {
      await promptPinSave(criticalFields);
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i data-lucide="loader-2" class="spin"></i><span>Đang lưu...</span>';
      renderIcons(btn);
    }
    if (ksBtn) {
      ksBtn.disabled = true;
      ksBtn.innerHTML = '<i data-lucide="loader-2" class="spin"></i><span>Đang lưu...</span>';
      renderIcons(ksBtn);
    }

    try {
      const { ok, status, data } = await tvApi('/config', {
        method: 'PUT',
        body: payload
      });
      if (ok && data.success) {
        applySavedConfigState(data, payload);
      } else if (status === 400 && data?.code === 'PIN_REQUIRED') {
        await promptPinSave([]);
      } else {
        toast(data?.message || 'Không thể lưu cấu hình Smart TV.', 'error');
      }
    } catch (_) {
      toast('Lỗi kết nối máy chủ khi lưu cấu hình.', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<i data-lucide="save"></i><span>Lưu Cấu Hình</span>';
        renderIcons(btn);
      }
      if (ksBtn) {
        ksBtn.disabled = false;
        ksBtn.innerHTML = '<i data-lucide="shield-check"></i><span>Lưu Công Tắc Ngay (PIN)</span>';
        renderIcons(ksBtn);
      }
    }
  }

  // ─── TAB 5: AUDIT LOGS & DATA EXPORT ───────────────────────────────────────

  function onAuditSearchInput(val) {
    state.auditSearch = String(val || '').trim();
    clearTimeout(state.auditSearchTimer);
    state.auditSearchTimer = setTimeout(() => {
      if (!state.initialized || state.activeTab !== 'audit-logs') return;
      state.auditPage = 1;
      syncUrl(state.activeTab, { replace: true });
      loadAuditLogs();
    }, 240);
  }

  function onAuditFilterChange() {
    state.auditAction = document.getElementById('tvAuditActionFilter')?.value || 'all';
    state.auditFrom = String(document.getElementById('tvAuditFromInput')?.value || '').trim();
    state.auditTo = String(document.getElementById('tvAuditToInput')?.value || '').trim();
    state.auditPage = 1;
    syncUrl(state.activeTab, { replace: true });
    loadAuditLogs();
  }

  function resetAuditFilters() {
    state.auditAction = 'all';
    state.auditSearch = '';
    state.auditFrom = '';
    state.auditTo = '';
    state.auditPage = 1;
    syncAuditFiltersUI();
    syncUrl(state.activeTab, { replace: true });
    loadAuditLogs();
  }

  function goToAuditPage(page) {
    state.auditPage = Math.max(1, parseInt(page, 10) || 1);
    syncUrl(state.activeTab, { replace: true });
    loadAuditLogs();
  }

  function formatAuditActionPill(action) {
    const key = String(action || '').trim();
    if (key.endsWith('_pin_failed')) {
      return `<span class="tv-audit-pill is-rose" title="${esc(key)}">Sai / Khóa PIN</span>`;
    }
    const meta = AUDIT_ACTION_LABELS[key];
    if (meta) {
      return `<span class="tv-audit-pill is-${meta.tone}" title="${esc(key)}">${esc(meta.label)}</span>`;
    }
    return `<span class="tv-audit-pill is-slate" title="${esc(key)}">${esc(key || 'tv_action')}</span>`;
  }

  async function loadAuditLogs(silent) {
    const tbody = document.getElementById('tvAuditLogsTableBody');
    if (!tbody) return;
    if (!silent && typeof getCore().renderTableSkeleton === 'function') {
      tbody.innerHTML = getCore().renderTableSkeleton(6, 5);
    }

    const params = new URLSearchParams();
    params.set('page', String(state.auditPage));
    params.set('limit', String(state.auditLimit));
    if (state.auditAction && state.auditAction !== 'all') params.set('action', state.auditAction);
    if (state.auditSearch) params.set('q', state.auditSearch);
    if (state.auditFrom) params.set('from', state.auditFrom);
    if (state.auditTo) params.set('to', state.auditTo);

    try {
      const { ok, status, data } = await tvApi('/audit-logs?' + params.toString());
      if (!ok || !data || !data.success) {
        const errTitle = status === 404
          ? 'API Nhật ký quản trị chưa sẵn sàng trên tiến trình máy chủ hiện tại'
          : 'Không thể tải nhật ký quản trị Smart TV';
        const errSub = data?.message || (status === 404
          ? 'Tiến trình máy chủ cần khởi động lại để nạp endpoint /api/admin/tv/audit-logs (HTTP 404).'
          : `Máy chủ phản hồi lỗi (HTTP ${status || 500}).`);
        if (!silent) {
          toast(data?.message || 'Không thể tải nhật ký quản trị Smart TV.', 'error');
          renderTableErrorRow(tbody, 6, errTitle, errSub, 'window.SmartTvAdmin.loadAuditLogs()');
          setText('tvAuditPaginationInfo', 'Không thể tải nhật ký quản trị');
          const controls = document.getElementById('tvAuditPaginationControls');
          if (controls) controls.innerHTML = '';
        }
        return;
      }

      state.tabLoaded['audit-logs'] = true;
      const logs = Array.isArray(data.logs) ? data.logs : [];
      renderAuditLogsTable(logs);

      const pg = data.pagination || { total: logs.length, page: state.auditPage, totalPages: 1 };
      const info = document.getElementById('tvAuditPaginationInfo');
      const controls = document.getElementById('tvAuditPaginationControls');
      if (info) {
        info.innerHTML = `Hiển thị <strong>${fmtNumber(logs.length)}</strong> / <strong>${fmtNumber(pg.total || 0)}</strong> bản ghi nhật ký (Trang <strong>${pg.page || 1}/${pg.totalPages || 1}</strong>)`;
      }
      if (controls) {
        controls.innerHTML = buildPaginationButtons(Number(pg.page || 1), Math.max(1, Number(pg.totalPages || 1)), 'window.SmartTvAdmin.goToAuditPage');
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (!silent) {
        toast('Lỗi kết nối khi tải nhật ký quản trị Smart TV.', 'error');
        renderTableErrorRow(tbody, 6, 'Lỗi kết nối máy chủ', 'Không thể truy vấn nhật ký quản trị Smart TV.', 'window.SmartTvAdmin.loadAuditLogs()');
        setText('tvAuditPaginationInfo', 'Lỗi kết nối khi tải dữ liệu');
        const controls = document.getElementById('tvAuditPaginationControls');
        if (controls) controls.innerHTML = '';
      }
    }
  }

  function renderAuditLogsTable(logs) {
    const tbody = document.getElementById('tvAuditLogsTableBody');
    if (!tbody) return;

    if (!logs || logs.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6" class="tv-empty-cell">
            <i data-lucide="file-clock"></i>
            <div class="tv-empty-title">Chưa có nhật ký thao tác quản trị Smart TV phù hợp bộ lọc</div>
            <div class="tv-empty-sub">Mọi thao tác cấu hình, khóa TV, chặn IP và xuất dữ liệu sẽ được ghi lại tự động tại đây.</div>
          </td>
        </tr>
      `;
      renderIcons(tbody);
      return;
    }

    tbody.innerHTML = logs.map((log) => {
      const targetName = log.target_name || log.target_id || '—';
      const targetType = log.target_type || 'tv';
      const note = log.note || log.details || '—';
      return `
        <tr>
          <td title="${esc(fmtDateTime(log.created_at))}">
            <div class="tv-cell-time">${esc(fmtDateTime(log.created_at))}</div>
            <div class="tv-device-sub">${esc(fmtRelTime(log.created_at))}</div>
          </td>
          <td>
            <div class="tv-cell-strong">${esc(log.admin_name || 'Admin')}</div>
            <div class="tv-device-sub">${esc(shortId(log.admin_id || '', 14))}</div>
          </td>
          <td>${formatAuditActionPill(log.action)}</td>
          <td>
            <div class="tv-cell-strong tv-cell-ellipsis" title="${esc(targetName)}">${esc(targetName)}</div>
            <div class="tv-device-sub">${esc(targetType)}${log.target_id && log.target_id !== targetName ? ' · ' + esc(shortId(log.target_id, 14)) : ''}</div>
          </td>
          <td>
            <div class="tv-audit-note" title="${esc(note)}">${esc(note)}</div>
          </td>
          <td>
            <span class="tv-ip-code" title="${esc(log.ip || '')}">${esc(log.ip || '—')}</span>
          </td>
        </tr>
      `;
    }).join('');
    renderIcons(tbody);
  }

  async function exportTvData(type, format, btnEl) {
    const cleanType = String(type || '').trim().toLowerCase();
    const cleanFormat = String(format || 'csv').trim().toLowerCase();
    if (!cleanType) return;

    const params = new URLSearchParams();
    params.set('type', cleanType);
    params.set('format', cleanFormat);

    if (cleanType === 'banned') {
      const inc = document.getElementById('tvExportBannedIncludeInactive')?.checked;
      if (inc) params.set('includeInactive', '1');
    } else if (cleanType === 'audit-logs') {
      if (state.auditAction && state.auditAction !== 'all') params.set('action', state.auditAction);
      if (state.auditSearch) params.set('q', state.auditSearch);
      if (state.auditFrom) params.set('from', state.auditFrom);
      if (state.auditTo) params.set('to', state.auditTo);
    }

    const origHtml = btnEl ? btnEl.innerHTML : '';
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.innerHTML = '<i data-lucide="loader-2" class="spin"></i> Đang xuất...';
      renderIcons(btnEl);
    }

    try {
      const headers = {};
      const token = getToken();
      if (token) headers['Authorization'] = 'Bearer ' + token;

      const res = await fetch('/api/admin/tv/export?' + params.toString(), {
        method: 'GET',
        headers,
        credentials: 'same-origin'
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        toast(errJson?.message || 'Không thể xuất dữ liệu Smart TV.', 'error');
        return;
      }

      const blob = await res.blob();
      const disp = res.headers.get('content-disposition') || '';
      const fnMatch = disp.match(/filename\*?=(?:UTF-8'')?"?([^";\r\n]+)"?/i);
      const filename = fnMatch && fnMatch[1]
        ? decodeURIComponent(fnMatch[1])
        : `aphim-tv-${cleanType}-${new Date().toISOString().slice(0, 10)}.${cleanFormat}`;

      const dlUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = dlUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => { try { URL.revokeObjectURL(dlUrl); } catch (_) {} }, 3000);

      toast(`Đã tải xuống báo cáo ${filename}!`, 'success');
      if (state.activeTab === 'audit-logs') {
        setTimeout(() => loadAuditLogs(true), 600);
      }
    } catch (_) {
      toast('Lỗi kết nối máy chủ khi xuất dữ liệu.', 'error');
    } finally {
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.innerHTML = origHtml;
        renderIcons(btnEl);
      }
    }
  }

  window.SmartTvAdmin = {
    init,
    destroy,
    switchTab,
    syncFromUrl,
    getSmartTvBasePath,
    parseTabFromUrl,
    buildTabUrl,
    syncUrl,
    refreshAll,
    jumpToBroadcast,
    quickFilterDevices,
    quickFilterPairs,
    scrollToTopUsers,
    scrollToViolators,
    clearTvCaches,
    cancelAllLivePairs,
    revokeAllFleetPanic,
    setDoughnutMode,
    filterPairsByIp,
    revokeAllUserTvs,
    selectDeviceChip,
    toggleIncludeInactiveBans,
    onDeviceSearchInput,
    onDeviceFilterChange,
    resetDeviceFilters,
    changeDevicesPageSize,
    goToDevicesPage,
    toggleDeviceRowSelect,
    toggleSelectAllDevices,
    clearDeviceSelection,
    bulkRevokeSelectedDevices,
    bulkBanSelectedDevices,
    revokeSession,
    unbanDevice,
    openBanDeviceModal,
    deleteSession,
    openDeviceInspector,
    toggleIpBlocklistPanel,
    openIpBlocklistPanel,
    loadBlockedIps,
    submitBlockIpForm,
    blockTvIpQuick,
    unblockTvIp,
    selectPairStatus,
    onPairSearchInput,
    goToPairsPage,
    togglePairRowSelect,
    toggleSelectAllPairs,
    clearPairSelection,
    bulkCancelSelectedPairs,
    cancelPairCode,
    loadConfig,
    populateConfigForm,
    saveConfig,
    broadcastNow,
    removeBellNotification,
    clearAllBellNotifications,
    updateBroadcastPreview,
    stepNum,
    setQrThreshold,
    checkApkUrl,
    checkApkHealth: checkApkUrl,
    copyApkUrl,
    loadDevices,
    loadPairLogs,
    applyBroadcastPreset,
    syncConfigControlStates,
    syncKillSwitchCardUI,
    resetKillSwitchEdits,
    markConfigDirty,
    toggleLiveFeedTray,
    onLiveFeedChipClick,
    onAuditSearchInput,
    onAuditFilterChange,
    resetAuditFilters,
    goToAuditPage,
    loadAuditLogs,
    exportTvData,
    copyText
  };
})();
