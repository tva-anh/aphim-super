/**
 * ⚡ APhim Super Enterprise Admin — Bảng Vàng & Trao Thưởng + Sổ Cái Lộ Trình Xu
 * Strictly XSS-safe (escHtml everywhere), PJAX-compatible, Warm Cream Champagne tokens.
 */
(function () {
  'use strict';

  const FALLBACK_AVATAR = 'https://images.unsplash.com/photo-1570295999919-56ceb5ecca61?w=100&auto=format&fit=crop&q=80';
  const VN_NUM = new Intl.NumberFormat('vi-VN');

  // Exact CoinLedger.source enum map (13 values)
  const SOURCE_META = {
    claim_streak:        { label: 'Điểm danh',       tone: 'emerald' },
    mission_claim:       { label: 'Nhiệm vụ',        tone: 'indigo' },
    watch_reward:        { label: 'Xem phim',        tone: 'cyan' },
    achievement:         { label: 'Thành tựu',       tone: 'purple' },
    leaderboard_weekly:  { label: 'Quán Quân Tuần',  tone: 'gold' },
    leaderboard_monthly: { label: 'Quán Quân Tháng', tone: 'gold' },
    shop_purchase:       { label: 'Mua Shop',        tone: 'rose' },
    redeem_vip:          { label: 'Đổi VIP',         tone: 'purple' },
    xu_topup:            { label: 'Nạp Xu',          tone: 'emerald' },
    admin_adjust:        { label: 'Admin cộng/trừ',  tone: 'amber' },
    admin_gamification:  { label: 'Admin sửa hồ sơ', tone: 'amber' },
    grant_vip:           { label: 'Cấp VIP',         tone: 'purple' },
    system:              { label: 'Hệ thống',        tone: 'slate' }
  };

  const TF_LABELS = {
    weekly: 'Tuần này',
    monthly: 'Tháng này',
    all: 'Mọi thời đại'
  };

  const ACTOR_LABELS = {
    user: 'Người dùng',
    admin: 'Quản trị viên',
    system: 'Hệ thống',
    cron: 'Tự động'
  };

  const state = {
    activeTab: 'members',
    lbTimeframe: 'weekly',
    lbSeasonKey: '',
    lbData: null,
    lbLoadedOnce: false,
    lbLoading: false,
    awardTarget: null,
    awardSubmitting: false,
    clPage: 1,
    clLimit: 30,
    clLoadedOnce: false,
    clLoading: false,
    clLastMeta: { pages: 1, total: 0, page: 1 },
    clSearchTimer: null,
    lastFocusedBeforeModal: null,
    eventsBound: false,
    globalKeyBound: false
  };

  // ─── Helpers ───
  function escHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function fmtNum(val) {
    return VN_NUM.format(Number(val) || 0);
  }

  function fmtDateTime(val) {
    if (!val) return '—';
    try {
      const d = new Date(val);
      if (Number.isNaN(d.getTime())) return '—';
      return d.toLocaleString('vi-VN', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch (_) {
      return '—';
    }
  }

  function fmtHours(val) {
    const n = Number(val) || 0;
    return n % 1 === 0 ? `${n} giờ` : `${n.toFixed(1)} giờ`;
  }

  function getAuthToken() {
    if (window.AdminCore && typeof window.AdminCore.getToken === 'function') {
      return window.AdminCore.getToken() || '';
    }
    if (window.AdminAuth && typeof window.AdminAuth.getToken === 'function') {
      return window.AdminAuth.getToken() || '';
    }
    try {
      return localStorage.getItem('aphim_admin_token') ||
             sessionStorage.getItem('aphim_admin_token') ||
             '';
    } catch (_) {
      return '';
    }
  }

  async function adminFetch(url, options) {
    const token = getAuthToken();
    const opts = Object.assign({ credentials: 'same-origin' }, options || {});
    if (opts.signal === undefined && window.AdminCore && typeof window.AdminCore.getPageSignal === 'function') {
      opts.signal = window.AdminCore.getPageSignal();
    }
    const headers = Object.assign({ Accept: 'application/json' }, opts.headers || {});
    if (token) headers.Authorization = 'Bearer ' + token;
    if (opts.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    opts.headers = headers;
    return fetch(url, opts);
  }

  function notify(msg, type) {
    if (window.AdminCore && typeof window.AdminCore.toast === 'function') {
      window.AdminCore.toast(msg, type || 'info');
      return;
    }
    if (window.AdminCore && typeof window.AdminCore.showToast === 'function') {
      window.AdminCore.showToast(msg, type || 'info');
      return;
    }
    if (window.AdminUI && typeof window.AdminUI.toast === 'function') {
      window.AdminUI.toast(msg, type || 'info');
      return;
    }
    // Lightweight fallback toast
    try {
      const container = document.getElementById('toastContainer') || document.body;
      const el = document.createElement('div');
      el.className = 'toast ' + (type || 'info');
      el.textContent = String(msg || '');
      el.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:9999;padding:10px 16px;border-radius:10px;background:#1c1917;color:#fff;font-size:13px;font-weight:600;box-shadow:0 8px 24px rgba(0,0,0,0.25);';
      container.appendChild(el);
      setTimeout(() => el.remove(), 3500);
    } catch (_) {}
  }

  function renderIcons(root) {
    try {
      if (window.AdminUI && typeof window.AdminUI.renderIcons === 'function') {
        window.AdminUI.renderIcons(root);
        return;
      }
      if (window.lucide && typeof window.lucide.createIcons === 'function') {
        window.lucide.createIcons(root ? { root } : undefined);
      }
    } catch (_) {}
  }

  function safeAvatar(url) {
    if (!url || typeof url !== 'string') return FALLBACK_AVATAR;
    const trimmed = url.trim();
    if (!trimmed) return FALLBACK_AVATAR;
    if (window.AdminMedia && typeof window.AdminMedia.thumb === 'function') {
      return window.AdminMedia.thumb(trimmed, 96, 80);
    }
    return /^https?:\/\//i.test(trimmed) || trimmed.startsWith('/') ? trimmed : FALLBACK_AVATAR;
  }

  function getSourceMeta(sourceKey) {
    const key = String(sourceKey || '').trim().toLowerCase();
    if (SOURCE_META[key]) return SOURCE_META[key];
    return { label: sourceKey || 'Khác', tone: 'slate' };
  }

  function renderSourceBadge(sourceKey) {
    const meta = getSourceMeta(sourceKey);
    return `<span class="cl-source-badge cl-tone-${escHtml(meta.tone)}">${escHtml(meta.label)}</span>`;
  }

  function getRankLabel(pos) {
    const n = Number(pos) || 0;
    if (n === 1) return '#1 Quán Quân';
    if (n === 2) return '#2 Á Quân';
    if (n === 3) return '#3 Quý Quân';
    return `#${n}`;
  }

  function renderRankBadge(pos) {
    const n = Number(pos) || 0;
    if (n === 1) return `<span class="lb-rank-badge lb-rank-1"><i data-lucide="crown"></i> ${escHtml(getRankLabel(n))}</span>`;
    if (n === 2) return `<span class="lb-rank-badge lb-rank-2"><i data-lucide="medal"></i> ${escHtml(getRankLabel(n))}</span>`;
    if (n === 3) return `<span class="lb-rank-badge lb-rank-3"><i data-lucide="award"></i> ${escHtml(getRankLabel(n))}</span>`;
    return `<span class="lb-rank-badge lb-rank-default">#${n}</span>`;
  }

  function formatDeltaXu(delta) {
    const n = Number(delta) || 0;
    if (n > 0) return `<span class="cl-delta-pos">+${fmtNum(n)} Xu</span>`;
    if (n < 0) return `<span class="cl-delta-neg">${fmtNum(n)} Xu</span>`;
    return `<span class="cl-delta-zero">0 Xu</span>`;
  }

  function formatDeltaXp(delta) {
    const n = Number(delta) || 0;
    if (n > 0) return `<span class="cl-xp-pill">+${fmtNum(n)} XP</span>`;
    if (n < 0) return `<span class="cl-delta-neg">${fmtNum(n)} XP</span>`;
    return `<span class="cl-delta-zero">—</span>`;
  }

  function formatVipDays(days) {
    const n = Number(days) || 0;
    if (n > 0) return `<span class="cl-vip-pill">+${fmtNum(n)} ngày</span>`;
    return `<span class="cl-delta-zero">—</span>`;
  }

  function inspectUserSafe(userId) {
    if (!userId) return;
    if (window.AdminCore && typeof window.AdminCore.inspectUser === 'function') {
      window.AdminCore.inspectUser(String(userId));
    }
  }

  function syncSourceDropdown() {
    const sel = document.getElementById('clSourceFilter');
    if (!sel) return;
    const current = sel.value;
    const opts = ['<option value="">Tất cả nguồn</option>'];
    Object.keys(SOURCE_META).forEach((key) => {
      opts.push(`<option value="${escHtml(key)}">${escHtml(SOURCE_META[key].label)}</option>`);
    });
    sel.innerHTML = opts.join('');
    if (current && SOURCE_META[current]) sel.value = current;
  }

  // ─── Tabs ───
  function switchTab(tabId) {
    const valid = ['members', 'leaderboard', 'ledger'];
    const target = valid.includes(tabId) ? tabId : 'members';
    state.activeTab = target;

    document.querySelectorAll('.u-tab-btn').forEach((btn) => {
      const isActive = btn.getAttribute('data-u-tab') === target;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });

    document.querySelectorAll('.u-tab-pane').forEach((pane) => {
      pane.classList.toggle('active', pane.getAttribute('data-u-pane') === target);
    });

    if (target === 'leaderboard' && (!state.lbLoadedOnce || !state.lbData)) {
      loadLeaderboard(false);
    } else if (target === 'ledger' && !state.clLoadedOnce) {
      loadLedger(1);
    }
  }

  // ─── Leaderboard ───
  function setLeaderboardTf(tf) {
    const allowed = ['weekly', 'monthly', 'all'];
    const next = allowed.includes(tf) ? tf : 'weekly';
    state.lbTimeframe = next;
    state.lbSeasonKey = '';

    document.querySelectorAll('.lb-tf-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-lb-tf') === next);
    });

    loadLeaderboard(true);
  }

  function renderLeaderboardSkeleton() {
    const tbody = document.getElementById('lbTableBody');
    if (!tbody) return;
    let rows = '';
    for (let i = 0; i < 6; i++) {
      rows += `
        <tr class="skeleton-row">
          <td><span class="skeleton-bar sm"></span></td>
          <td>
            <div style="display:flex;align-items:center;gap:10px;">
              <span class="skeleton-circle"></span>
              <div style="flex:1;display:flex;flex-direction:column;gap:6px;">
                <span class="skeleton-bar lg"></span>
                <span class="skeleton-bar sm"></span>
              </div>
            </div>
          </td>
          <td class="num-col"><span class="skeleton-bar sm" style="margin-left:auto;"></span></td>
          <td class="num-col"><span class="skeleton-bar md" style="margin-left:auto;"></span></td>
          <td class="num-col"><span class="skeleton-bar sm" style="margin-left:auto;"></span></td>
          <td style="text-align:right;"><span class="skeleton-bar md" style="margin-left:auto;"></span></td>
        </tr>
      `;
    }
    tbody.innerHTML = rows;
  }

  async function loadLeaderboard(force) {
    const tbody = document.getElementById('lbTableBody');
    if (!tbody) return;
    if (state.lbLoading && !force) return;

    state.lbLoading = true;
    const refreshBtn = document.getElementById('btnLbRefresh');
    const refreshIcon = refreshBtn ? refreshBtn.querySelector('svg, [data-lucide]') : null;
    if (refreshBtn) refreshBtn.disabled = true;
    if (refreshIcon) refreshIcon.classList.add('spin');

    renderLeaderboardSkeleton();

    try {
      const qs = new URLSearchParams({
        timeframe: state.lbTimeframe,
        season_key: state.lbSeasonKey || ''
      });
      const res = await adminFetch('/api/admin/leaderboard?' + qs.toString());
      const json = await res.json().catch(() => null);

      if (!res.ok || !json || !json.success) {
        const msg = (json && json.message) || `Lỗi tải Bảng Vàng (HTTP ${res.status})`;
        tbody.innerHTML = `<tr><td colspan="6" class="cl-empty-state"><div class="cl-empty-title">${escHtml(msg)}</div><div class="cl-empty-desc">Vui lòng kiểm tra kết nối và nhấn Làm Mới.</div></td></tr>`;
        notify(msg, 'error');
        return;
      }

      const data = json.data || {};
      state.lbData = data;
      state.lbSeasonKey = data.seasonKey || '';
      state.lbLoadedOnce = true;

      renderLeaderboard(data);
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      tbody.innerHTML = `<tr><td colspan="6" class="cl-empty-state"><div class="cl-empty-title">Không thể kết nối máy chủ</div><div class="cl-empty-desc">Hãy thử tải lại sau ít giây.</div></td></tr>`;
      notify('Lỗi kết nối khi tải Bảng Vàng.', 'error');
    } finally {
      state.lbLoading = false;
      if (refreshBtn) refreshBtn.disabled = false;
      if (refreshIcon) refreshIcon.classList.remove('spin');
    }
  }

  function renderLeaderboard(data) {
    const tf = data.timeframe || state.lbTimeframe;
    const seasonKey = data.seasonKey || 'all';
    const rewardCfg = data.rewardConfig || null;
    const hasSeasonalData = data.hasSeasonalData !== false;
    const items = Array.isArray(data.items) ? data.items : [];
    const history = Array.isArray(data.awardedHistory) ? data.awardedHistory : [];

    // Heading & badges
    const headingEl = document.getElementById('lbBoardHeading');
    if (headingEl) headingEl.textContent = `Bảng Vàng Top 20 — ${TF_LABELS[tf] || tf}`;

    const seasonBadge = document.getElementById('lbSeasonKeyBadge');
    if (seasonBadge) seasonBadge.textContent = seasonKey;

    const rewardPill = document.getElementById('lbRewardConfigBadge');
    const rewardText = document.getElementById('lbRewardConfigText');
    if (rewardPill && rewardText) {
      if (rewardCfg && (rewardCfg.xu || rewardCfg.vipDays)) {
        const parts = [];
        if (rewardCfg.xu) parts.push(`${fmtNum(rewardCfg.xu)} Xu`);
        if (rewardCfg.vipDays) parts.push(`${fmtNum(rewardCfg.vipDays)} ngày VIP`);
        rewardText.textContent = `Mức chuẩn #1: ${parts.join(' + ')}`;
        rewardPill.style.display = 'inline-flex';
      } else {
        rewardPill.style.display = 'none';
      }
    }

    const noSeasonal = document.getElementById('lbNoSeasonalBanner');
    if (noSeasonal) {
      noSeasonal.style.display = (tf !== 'all' && !hasSeasonalData) ? 'flex' : 'none';
    }

    const tabBadge = document.getElementById('uTabBadgeLeaderboard');
    if (tabBadge) tabBadge.textContent = items.length > 0 ? `Top ${items.length}` : 'Top 20';

    // Top 20 rows
    const tbody = document.getElementById('lbTableBody');
    if (tbody) {
      if (items.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="6">
              <div class="cl-empty-state">
                <i data-lucide="trophy"></i>
                <div class="cl-empty-title">Chưa có dữ liệu xếp hạng</div>
                <div class="cl-empty-desc">Thành viên tích lũy XP khi xem phim, điểm danh và hoàn thành nhiệm vụ.</div>
              </div>
            </td>
          </tr>
        `;
      } else {
        const canAward = tf === 'weekly' || tf === 'monthly';
        tbody.innerHTML = items.map((item, idx) => {
          const pos = Number(item.position) || (idx + 1);
          const uid = String(item.id || item.user_id || '');
          const name = item.name || 'Thành viên';
          const email = item.email || '';
          const xp = Number(item.xp) || 0;
          const xpTotal = Number(item.xpTotal) || 0;
          const hours = Number(item.hours) || 0;
          const streak = Number(item.streak) || 0;
          const xu = Number(item.xu) || 0;
          const awarded = Boolean(item.awarded);
          const awardedInfo = item.awardedInfo || null;
          const avatarSrc = safeAvatar(item.avatar);

          let actionHtml = '';
          if (awarded) {
            const subParts = [];
            if (awardedInfo && awardedInfo.delta_xu) subParts.push(`+${fmtNum(awardedInfo.delta_xu)} Xu`);
            if (awardedInfo && awardedInfo.vip_days) subParts.push(`+${fmtNum(awardedInfo.vip_days)}d VIP`);
            actionHtml = `
              <div class="lb-awarded-wrap">
                <span class="lb-awarded-badge"><i data-lucide="check-circle-2"></i> Đã trao thưởng</span>
                ${subParts.length ? `<span class="lb-awarded-note">${escHtml(subParts.join(' · '))}</span>` : ''}
              </div>
            `;
          } else if (canAward && uid) {
            actionHtml = `
              <button type="button" class="lb-btn-award ${pos === 1 ? '' : 'secondary'}" data-lb-award-idx="${idx}">
                <i data-lucide="gift"></i> Trao Thưởng
              </button>
            `;
          } else {
            actionHtml = `<span style="font-size:12px;color:var(--text-muted);">Chỉ xem</span>`;
          }

          return `
            <tr class="${pos === 1 ? 'lb-row-top1' : ''}">
              <td>${renderRankBadge(pos)}</td>
              <td>
                <div class="lb-user-cell">
                  <img class="lb-avatar" src="${escHtml(avatarSrc)}" alt="${escHtml(name)}" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='${FALLBACK_AVATAR}';">
                  <div style="min-width:0;">
                    <div class="lb-user-name" data-inspect-uid="${escHtml(uid)}">${escHtml(name)}</div>
                    <div class="lb-user-email">${escHtml(email || uid)}</div>
                  </div>
                </div>
              </td>
              <td class="num-col">
                <div class="lb-xp-main">${fmtNum(xp)} XP</div>
                <div class="lb-xp-sub">Tổng: ${fmtNum(xpTotal)} · Lv.${fmtNum(item.level || 1)}</div>
              </td>
              <td class="num-col">
                <div class="lb-stat-stack">
                  <span class="lb-stat-chip">${escHtml(fmtHours(hours))}</span>
                  <span class="lb-stat-chip ${streak > 0 ? 'streak' : ''}">${fmtNum(streak)}d streak</span>
                </div>
              </td>
              <td class="num-col">
                <span class="tag-xu-block">${fmtNum(xu)} Xu</span>
              </td>
              <td style="text-align:right;">${actionHtml}</td>
            </tr>
          `;
        }).join('');
      }
      renderIcons(tbody);
    }

    // Awarded history table
    const hBody = document.getElementById('lbHistoryBody');
    const hCount = document.getElementById('lbHistoryCount');
    if (hCount) hCount.textContent = `${fmtNum(history.length)} lượt trao thưởng`;

    if (hBody) {
      if (history.length === 0) {
        hBody.innerHTML = `
          <tr>
            <td colspan="6" class="text-center" style="padding: 24px; color: var(--text-muted);">
              Chưa có lịch sử trao thưởng Quán Quân cho chu kỳ này.
            </td>
          </tr>
        `;
      } else {
        hBody.innerHTML = history.map((entry) => {
          const rewardParts = [];
          if (Number(entry.delta_xu) > 0) rewardParts.push(`<span class="cl-delta-pos">+${fmtNum(entry.delta_xu)} Xu</span>`);
          if (Number(entry.vip_days) > 0) rewardParts.push(`<span class="cl-vip-pill">+${fmtNum(entry.vip_days)} ngày VIP</span>`);
          const uid = String(entry.user_id || '');
          return `
            <tr>
              <td style="white-space:nowrap;font-size:12px;font-variant-numeric:tabular-nums;">${escHtml(fmtDateTime(entry.created_at))}</td>
              <td>
                <div class="lb-user-name" data-inspect-uid="${escHtml(uid)}">${escHtml(entry.user_name || 'Thành viên')}</div>
                <div class="lb-user-email">${escHtml(entry.user_email || uid)}</div>
              </td>
              <td>
                ${renderSourceBadge(entry.source)}
                <div style="margin-top:3px;font-size:11.5px;color:var(--text-muted);font-variant-numeric:tabular-nums;">
                  <code>${escHtml(entry.season_key || '—')}</code> · Hạng #${fmtNum(entry.rank || 1)}
                </div>
              </td>
              <td class="num-col">${rewardParts.length ? rewardParts.join(' ') : '<span class="cl-delta-zero">—</span>'}</td>
              <td class="cl-reason-cell"><div class="cl-reason-text">${escHtml(entry.reason || '—')}</div></td>
              <td class="cl-actor-cell">
                <div class="cl-actor-name">${escHtml(entry.actor_name || 'Admin')}</div>
              </td>
            </tr>
          `;
        }).join('');
      }
      renderIcons(hBody);
    }
  }

  // ─── Award Modal ───
  function openAwardModal(itemOrIdx) {
    const data = state.lbData;
    if (!data) return;
    let item = null;
    if (typeof itemOrIdx === 'number') {
      item = Array.isArray(data.items) ? data.items[itemOrIdx] : null;
    } else if (itemOrIdx && typeof itemOrIdx === 'object') {
      item = itemOrIdx;
    }
    if (!item) return;

    const tf = data.timeframe || state.lbTimeframe;
    if (tf !== 'weekly' && tf !== 'monthly') {
      notify('Chỉ trao thưởng cho bảng xếp hạng Tuần hoặc Tháng.', 'warning');
      return;
    }

    const pos = Number(item.position) || 1;
    const rewardCfg = data.rewardConfig || null;
    let defaultXu = 0;
    let defaultVip = 0;
    if (pos === 1 && rewardCfg) {
      defaultXu = Number(rewardCfg.xu) || (tf === 'monthly' ? 300 : 100);
      defaultVip = Number(rewardCfg.vipDays) || (tf === 'monthly' ? 7 : 3);
    } else if (pos === 1) {
      defaultXu = tf === 'monthly' ? 300 : 100;
      defaultVip = tf === 'monthly' ? 7 : 3;
    } else if (pos === 2) {
      defaultXu = tf === 'monthly' ? 150 : 50;
      defaultVip = tf === 'monthly' ? 3 : 1;
    } else if (pos === 3) {
      defaultXu = tf === 'monthly' ? 80 : 30;
      defaultVip = tf === 'monthly' ? 1 : 0;
    }

    state.awardTarget = {
      timeframe: tf,
      season_key: data.seasonKey || state.lbSeasonKey,
      user_id: String(item.id || item.user_id || ''),
      name: item.name || 'Thành viên',
      email: item.email || '',
      avatar: item.avatar || '',
      rank: pos
    };

    const avatarEl = document.getElementById('lbAwardAvatar');
    const nameEl = document.getElementById('lbAwardUserName');
    const metaEl = document.getElementById('lbAwardUserMeta');
    const rankEl = document.getElementById('lbAwardRankBadge');
    const xuEl = document.getElementById('lbAwardXuInput');
    const vipEl = document.getElementById('lbAwardVipInput');
    const noteEl = document.getElementById('lbAwardNoteInput');
    const errEl = document.getElementById('lbAwardError');

    if (avatarEl) {
      avatarEl.src = safeAvatar(item.avatar);
      avatarEl.onerror = function () { this.onerror = null; this.src = FALLBACK_AVATAR; };
    }
    if (nameEl) nameEl.textContent = state.awardTarget.name;
    if (metaEl) {
      metaEl.textContent = `${tf === 'monthly' ? 'Tháng' : 'Tuần'} · Mùa ${state.awardTarget.season_key} · ${state.awardTarget.email || state.awardTarget.user_id}`;
    }
    if (rankEl) {
      rankEl.className = 'lb-rank-badge ' + (pos === 1 ? 'lb-rank-1' : (pos === 2 ? 'lb-rank-2' : (pos === 3 ? 'lb-rank-3' : 'lb-rank-default')));
      rankEl.textContent = getRankLabel(pos);
    }
    if (xuEl) xuEl.value = String(defaultXu);
    if (vipEl) vipEl.value = String(defaultVip);
    if (noteEl) {
      const label = tf === 'monthly' ? 'Tháng' : 'Tuần';
      noteEl.value = `Thưởng ${getRankLabel(pos)} ${label} (${state.awardTarget.season_key})`;
    }
    if (errEl) {
      errEl.textContent = '';
      errEl.classList.remove('show');
    }

    const modal = document.getElementById('lbAwardModal');
    if (modal) {
      state.lastFocusedBeforeModal = document.activeElement || null;
      modal.classList.add('open');
      renderIcons(modal);
      setTimeout(() => { try { if (xuEl) xuEl.focus(); } catch (_) {} }, 50);
    }
  }

  function closeAwardModal() {
    const modal = document.getElementById('lbAwardModal');
    if (modal) modal.classList.remove('open');
    state.awardTarget = null;
    state.awardSubmitting = false;
    const errEl = document.getElementById('lbAwardError');
    if (errEl) {
      errEl.textContent = '';
      errEl.classList.remove('show');
    }
    const restoreEl = state.lastFocusedBeforeModal;
    state.lastFocusedBeforeModal = null;
    if (restoreEl && typeof restoreEl.focus === 'function' && document.contains(restoreEl)) {
      try { restoreEl.focus(); } catch (_) {}
    }
  }

  function showAwardError(msg) {
    const errEl = document.getElementById('lbAwardError');
    if (!errEl) return;
    errEl.textContent = String(msg || 'Đã xảy ra lỗi.');
    errEl.classList.add('show');
  }

  async function submitAward() {
    if (state.awardSubmitting || !state.awardTarget) return;
    const xuEl = document.getElementById('lbAwardXuInput');
    const vipEl = document.getElementById('lbAwardVipInput');
    const noteEl = document.getElementById('lbAwardNoteInput');
    const btn = document.getElementById('lbAwardSubmitBtn');

    const rawXu = String(xuEl ? xuEl.value : '').trim();
    const rawVip = String(vipEl ? vipEl.value : '').trim();
    const note = (noteEl ? noteEl.value : '').trim();

    if (!/^\d+$/.test(rawXu)) {
      showAwardError('Số Xu trao thưởng phải là số nguyên từ 0 đến 50.000.');
      return;
    }
    if (!/^\d+$/.test(rawVip)) {
      showAwardError('Số ngày VIP phải là số nguyên từ 0 đến 365.');
      return;
    }
    const xuAmount = Number(rawXu);
    const vipDays = Number(rawVip);

    if (!Number.isSafeInteger(xuAmount) || xuAmount < 0 || xuAmount > 50000) {
      showAwardError('Số Xu trao thưởng phải là số nguyên từ 0 đến 50.000.');
      return;
    }
    if (!Number.isSafeInteger(vipDays) || vipDays < 0 || vipDays > 365) {
      showAwardError('Số ngày VIP phải là số nguyên từ 0 đến 365.');
      return;
    }
    if (xuAmount === 0 && vipDays === 0) {
      showAwardError('Vui lòng nhập ít nhất Xu thưởng hoặc ngày VIP > 0.');
      return;
    }

    state.awardSubmitting = true;
    const origHtml = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner-sm" style="width:14px;height:14px;border-width:2px;"></span> <span>Đang trao thưởng...</span>';
    }

    try {
      const payload = {
        timeframe: state.awardTarget.timeframe,
        season_key: state.awardTarget.season_key,
        user_id: state.awardTarget.user_id,
        rank: state.awardTarget.rank,
        xu_amount: xuAmount,
        vip_days: vipDays,
        note
      };
      const res = await adminFetch('/api/admin/leaderboard/award', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      const json = await res.json().catch(() => null);

      if (res.status === 409) {
        const dupMsg = (json && json.message) || 'Hạng hoặc thành viên này đã được trao thưởng trong mùa này.';
        showAwardError(dupMsg);
        notify(dupMsg, 'warning');
        await loadLeaderboard(true);
        return;
      }

      if (!res.ok || !json || !json.success) {
        showAwardError((json && json.message) || `Không thể trao thưởng (HTTP ${res.status}).`);
        return;
      }

      notify(json.message || `Đã trao thưởng cho ${state.awardTarget.name}!`, 'success');
      closeAwardModal();
      state.clLoadedOnce = false; // ensure ledger reloads fresh next visit
      await loadLeaderboard(true);
      if (window.AdminCore) {
        if (typeof window.AdminCore.clearCache === 'function') {
          try { window.AdminCore.clearCache(); } catch (_) {}
        }
        if (typeof window.AdminCore.loadUsers === 'function') {
          try { window.AdminCore.loadUsers(); } catch (_) {}
        }
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      showAwardError('Lỗi kết nối tới máy chủ. Vui lòng thử lại.');
    } finally {
      state.awardSubmitting = false;
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
        renderIcons(btn);
      }
    }
  }

  // ─── Coin Ledger ───
  function readLedgerFilters(pageOverride) {
    const q = (document.getElementById('clSearchInput')?.value || '').trim();
    const source = document.getElementById('clSourceFilter')?.value || '';
    const direction = document.getElementById('clDirectionFilter')?.value || '';
    const from = document.getElementById('clFromDate')?.value || '';
    const to = document.getElementById('clToDate')?.value || '';
    const page = pageOverride || state.clPage || 1;
    return { page, limit: state.clLimit, q, source, direction, from, to };
  }

  function renderLedgerSkeleton() {
    const tbody = document.getElementById('clTableBody');
    if (!tbody) return;
    let rows = '';
    for (let i = 0; i < 6; i++) {
      rows += `
        <tr class="skeleton-row">
          <td><span class="skeleton-bar sm"></span></td>
          <td><span class="skeleton-bar md"></span></td>
          <td><span class="skeleton-bar sm"></span></td>
          <td class="num-col"><span class="skeleton-bar sm" style="margin-left:auto;"></span></td>
          <td class="num-col"><span class="skeleton-bar sm" style="margin-left:auto;"></span></td>
          <td class="num-col"><span class="skeleton-bar sm" style="margin-left:auto;"></span></td>
          <td class="num-col"><span class="skeleton-bar md" style="margin-left:auto;"></span></td>
          <td><span class="skeleton-bar lg"></span></td>
          <td><span class="skeleton-bar sm"></span></td>
        </tr>
      `;
    }
    tbody.innerHTML = rows;
  }

  async function loadLedger(pageOverride) {
    const tbody = document.getElementById('clTableBody');
    if (!tbody) return;
    if (typeof pageOverride === 'number' && pageOverride >= 1) {
      state.clPage = pageOverride;
    }

    const params = readLedgerFilters(state.clPage);
    state.clLoading = true;
    renderLedgerSkeleton();

    try {
      const qs = new URLSearchParams();
      qs.set('page', String(params.page));
      qs.set('limit', String(params.limit));
      if (params.q) qs.set('q', params.q);
      if (params.source) qs.set('source', params.source);
      if (params.direction) qs.set('direction', params.direction);
      if (params.from) qs.set('from', params.from);
      if (params.to) qs.set('to', params.to);

      const res = await adminFetch('/api/admin/coin-ledger?' + qs.toString());
      const json = await res.json().catch(() => null);

      if (!res.ok || !json || !json.success) {
        const msg = (json && json.message) || `Lỗi tải Sổ Cái (HTTP ${res.status})`;
        tbody.innerHTML = `<tr><td colspan="9" class="cl-empty-state"><div class="cl-empty-title">${escHtml(msg)}</div></td></tr>`;
        notify(msg, 'error');
        return;
      }

      state.clLoadedOnce = true;
      renderLedgerKpi(json.kpi || {});
      renderLedgerTable(Array.isArray(json.data) ? json.data : []);
      renderLedgerPagination(json.pagination || { page: params.page, limit: params.limit, total: 0, pages: 1 });
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      tbody.innerHTML = `<tr><td colspan="9" class="cl-empty-state"><div class="cl-empty-title">Không thể kết nối máy chủ</div><div class="cl-empty-desc">Vui lòng thử lại sau ít giây.</div></td></tr>`;
      notify('Lỗi kết nối khi tải Sổ Cái Xu.', 'error');
    } finally {
      state.clLoading = false;
    }
  }

  function renderLedgerKpi(kpi) {
    const granted = document.getElementById('clKpiGrantedXu');
    const deducted = document.getElementById('clKpiDeductedXu');
    const total = document.getElementById('clKpiTotalEntries');
    const champs = document.getElementById('clKpiChampionsPaid');
    const badge = document.getElementById('uTabBadgeLedger');

    if (granted) granted.textContent = `+${fmtNum(kpi.totalGrantedXu || 0)} Xu`;
    if (deducted) deducted.textContent = `-${fmtNum(Math.abs(Number(kpi.totalDeductedXu) || 0))} Xu`;
    if (total) total.textContent = fmtNum(kpi.totalEntries || 0);
    if (champs) champs.textContent = fmtNum(kpi.totalChampionsPaid || 0);
    if (badge) badge.textContent = fmtNum(kpi.totalEntries || 0);
  }

  function renderLedgerTable(entries) {
    const tbody = document.getElementById('clTableBody');
    if (!tbody) return;

    if (!entries.length) {
      tbody.innerHTML = `
        <tr>
          <td colspan="9">
            <div class="cl-empty-state">
              <i data-lucide="scroll-text"></i>
              <div class="cl-empty-title">Không có bản ghi sổ cái nào phù hợp</div>
              <div class="cl-empty-desc">Hãy thử đổi bộ lọc nguồn, hướng cộng/trừ hoặc khoảng ngày.</div>
            </div>
          </td>
        </tr>
      `;
      renderIcons(tbody);
      return;
    }

    tbody.innerHTML = entries.map((e) => {
      const uid = String(e.user_id || '');
      const hasBalances = e.balance_before !== undefined && e.balance_before !== null &&
                          e.balance_after !== undefined && e.balance_after !== null;
      const balanceHtml = hasBalances
        ? `<span class="cl-balance-flow">${fmtNum(e.balance_before)}<span class="arrow">→</span><strong>${fmtNum(e.balance_after)}</strong></span>`
        : `<span class="cl-delta-zero">—</span>`;

      const seasonTag = e.season_key
        ? `<span class="cl-season-tag">${escHtml(e.season_key)}${e.rank ? ` · #${fmtNum(e.rank)}` : ''}</span>`
        : '';
      const actorType = ACTOR_LABELS[String(e.actor_type || '').toLowerCase()] || e.actor_type || '';

      return `
        <tr>
          <td style="white-space:nowrap;font-size:12px;font-variant-numeric:tabular-nums;">${escHtml(fmtDateTime(e.created_at))}</td>
          <td>
            <div class="lb-user-name" data-inspect-uid="${escHtml(uid)}">${escHtml(e.user_name || 'Thành viên')}</div>
            <div class="lb-user-email">${escHtml(e.user_email || uid)}</div>
          </td>
          <td>${renderSourceBadge(e.source)}</td>
          <td class="num-col">${formatDeltaXu(e.delta_xu)}</td>
          <td class="num-col">${formatDeltaXp(e.delta_xp)}</td>
          <td class="num-col">${formatVipDays(e.vip_days)}</td>
          <td class="num-col">${balanceHtml}</td>
          <td class="cl-reason-cell">
            <div class="cl-reason-text">${escHtml(e.reason || '—')}</div>
            ${seasonTag}
          </td>
          <td class="cl-actor-cell">
            <div class="cl-actor-name">${escHtml(e.actor_name || (actorType || 'Hệ thống'))}</div>
            ${actorType ? `<div class="cl-actor-type">${escHtml(actorType)}</div>` : ''}
          </td>
        </tr>
      `;
    }).join('');
  }

  function renderLedgerPagination(pg) {
    const info = document.getElementById('clPaginationInfo');
    const ctrls = document.getElementById('clPaginationControls');
    const page = Math.max(1, Number(pg.page) || 1);
    const limit = Math.max(1, Number(pg.limit) || state.clLimit);
    const total = Math.max(0, Number(pg.total) || 0);
    const pages = Math.max(1, Number(pg.pages) || Math.ceil(total / limit) || 1);
    state.clLastMeta = { page, limit, total, pages };

    if (info) {
      if (total === 0) {
        info.innerHTML = 'Hiển thị <strong>0</strong> giao dịch';
      } else {
        const start = (page - 1) * limit + 1;
        const end = Math.min(total, page * limit);
        info.innerHTML = `Hiển thị <strong>${fmtNum(start)}–${fmtNum(end)}</strong> / <strong>${fmtNum(total)}</strong> giao dịch <span class="pagination-badge-pill">Trang <b>${page}</b> / ${pages}</span>`;
      }
    }

    if (!ctrls) return;
    if (pages <= 1) {
      ctrls.innerHTML = '';
      return;
    }

    const nums = [];
    const pushNum = (p) => { if (!nums.includes(p) && p >= 1 && p <= pages) nums.push(p); };
    pushNum(1);
    for (let p = page - 1; p <= page + 1; p++) pushNum(p);
    pushNum(pages);
    nums.sort((a, b) => a - b);

    let chipsHtml = '';
    for (let i = 0; i < nums.length; i++) {
      if (i > 0 && nums[i] - nums[i - 1] > 1) {
        chipsHtml += '<span class="pagination-ellipsis">…</span>';
      }
      const p = nums[i];
      chipsHtml += `<button type="button" class="btn-page-chip ${p === page ? 'active' : ''}" data-cl-page="${p}" ${p === page ? 'disabled' : ''}>${p}</button>`;
    }

    ctrls.innerHTML = `
      <div class="pagination-nav-group">
        <button type="button" class="btn-page-nav prev-btn" data-cl-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>Trước</button>
      </div>
      <div class="pagination-page-chips">${chipsHtml}</div>
      <div class="pagination-nav-group">
        <button type="button" class="btn-page-nav next-btn" data-cl-page="${page + 1}" ${page >= pages ? 'disabled' : ''}>Sau</button>
      </div>
    `;
  }

  function setLedgerPage(p) {
    const num = Math.max(1, Math.min(state.clLastMeta.pages || 1, Number(p) || 1));
    loadLedger(num);
  }

  function resetLedgerFilters() {
    const s = document.getElementById('clSearchInput');
    const src = document.getElementById('clSourceFilter');
    const dir = document.getElementById('clDirectionFilter');
    const f = document.getElementById('clFromDate');
    const t = document.getElementById('clToDate');
    if (s) s.value = '';
    if (src) src.value = '';
    if (dir) dir.value = '';
    if (f) f.value = '';
    if (t) t.value = '';
    state.clPage = 1;
    loadLedger(1);
  }

  function csvCell(val, protectFormula) {
    let s = val === null || val === undefined ? '' : String(val);
    if (protectFormula && /^(?:\s*[=+\-@]|[\t\r\n])/.test(s)) {
      s = "'" + s;
    }
    if (/[",\r\n]/.test(s)) {
      s = '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  async function exportLedgerCsv() {
    const btn = document.getElementById('btnClExportCsv');
    if (btn) btn.disabled = true;

    try {
      const params = readLedgerFilters(1);
      const allRows = [];
      const maxPages = 10; // Cap at 1000 rows client-side (matching server cap 100/page)
      const perPage = 100;
      let totalRows = 0;

      for (let p = 1; p <= maxPages; p++) {
        const qs = new URLSearchParams({ page: String(p), limit: String(perPage) });
        if (params.q) qs.set('q', params.q);
        if (params.source) qs.set('source', params.source);
        if (params.direction) qs.set('direction', params.direction);
        if (params.from) qs.set('from', params.from);
        if (params.to) qs.set('to', params.to);

        const res = await adminFetch('/api/admin/coin-ledger?' + qs.toString());
        const json = await res.json().catch(() => null);
        if (!res.ok || !json || !json.success) {
          throw new Error((json && json.message) || 'Không thể xuất CSV');
        }
        const chunk = Array.isArray(json.data) ? json.data : [];
        allRows.push(...chunk);
        totalRows = Number(json.pagination && json.pagination.total) || allRows.length;
        const pages = (json.pagination && json.pagination.pages) || 1;
        if (p >= pages || chunk.length === 0) break;
      }

      const headers = [
        'Thời gian', 'User ID', 'Tên', 'Email', 'Nguồn',
        '±Xu', '±XP', 'Ngày VIP', 'Số dư trước', 'Số dư sau',
        'Mùa', 'Hạng', 'Lý do', 'Loại tác nhân', 'Người thực hiện'
      ];
      const lines = [headers.map((h) => csvCell(h, false)).join(',')];

      allRows.forEach((e) => {
        const meta = getSourceMeta(e.source);
        lines.push([
          csvCell(fmtDateTime(e.created_at), false),
          csvCell(e.user_id || '', true),
          csvCell(e.user_name || '', true),
          csvCell(e.user_email || '', true),
          csvCell(meta.label, true),
          csvCell(Number(e.delta_xu) || 0, false),
          csvCell(Number(e.delta_xp) || 0, false),
          csvCell(Number(e.vip_days) || 0, false),
          csvCell(e.balance_before ?? '', false),
          csvCell(e.balance_after ?? '', false),
          csvCell(e.season_key || '', true),
          csvCell(e.rank ?? '', false),
          csvCell(e.reason || '', true),
          csvCell(ACTOR_LABELS[String(e.actor_type || '').toLowerCase()] || e.actor_type || '', true),
          csvCell(e.actor_name || '', true)
        ].join(','));
      });

      const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `so-cai-lo-trinh-xu-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (totalRows > allRows.length) {
        notify(`Đã xuất ${fmtNum(allRows.length)}/${fmtNum(totalRows)} dòng (giới hạn ${fmtNum(maxPages * perPage)} dòng mỗi lần). Hãy thu hẹp khoảng ngày để xuất đầy đủ.`, 'warning');
      } else {
        notify(`Đã xuất ${fmtNum(allRows.length)} dòng sổ cái ra CSV!`, 'success');
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      notify((err && err.message) || 'Lỗi khi xuất CSV sổ cái.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // ─── Drawer Helpers: Render CoinLedger timeline + Adjust Xu ───
  function renderUserLedgerHtml(entries) {
    const list = Array.isArray(entries) ? entries : [];
    if (list.length === 0) {
      return '<div class="insp-cl-empty">Chưa có biến động nào trong Lộ Trình Xu (CoinLedger).</div>';
    }
    return list.map((e) => {
      const hasBalances = e.balance_before !== undefined && e.balance_before !== null &&
                          e.balance_after !== undefined && e.balance_after !== null;
      const balText = hasBalances
        ? `Số dư: ${fmtNum(e.balance_before)} → ${fmtNum(e.balance_after)}`
        : '';
      const extras = [];
      if (Number(e.delta_xp)) extras.push(`${Number(e.delta_xp) > 0 ? '+' : ''}${fmtNum(e.delta_xp)} XP`);
      if (Number(e.vip_days) > 0) extras.push(`+${fmtNum(e.vip_days)} ngày VIP`);
      if (e.season_key) extras.push(`Mùa ${e.season_key}${e.rank ? ` (#${e.rank})` : ''}`);

      return `
        <div class="insp-cl-item">
          <div class="insp-cl-item-top">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              ${renderSourceBadge(e.source)}
              ${extras.length ? `<span style="font-size:11px;color:var(--text-muted);font-weight:600;">${escHtml(extras.join(' · '))}</span>` : ''}
            </div>
            <div>${formatDeltaXu(e.delta_xu)}</div>
          </div>
          ${e.reason ? `<div class="insp-cl-item-reason">${escHtml(e.reason)}</div>` : ''}
          <div class="insp-cl-item-meta">
            <span>${escHtml(fmtDateTime(e.created_at))}${e.actor_name ? ` · ${escHtml(e.actor_name)}` : ''}</span>
            <span>${escHtml(balText)}</span>
          </div>
        </div>
      `;
    }).join('');
  }

  async function adjustUserXuPromptOrForm(userId, opts) {
    if (!userId) return { success: false };
    const options = opts || {};
    const rawAmount = String(options.amount ?? '').trim();
    const amount = /^-?\d+$/.test(rawAmount) ? Number(rawAmount) : NaN;
    const reason = String(options.reason || '').trim().slice(0, 200);

    if (!Number.isSafeInteger(amount) || amount === 0 || amount < -1000000 || amount > 1000000) {
      return { success: false, message: 'Số Xu điều chỉnh phải là số nguyên khác 0 (-1.000.000 đến 1.000.000).' };
    }
    if (!reason) {
      return { success: false, message: 'Vui lòng nhập lý do cộng/trừ Xu để lưu vết Sổ Cái.' };
    }

    const res = await adminFetch(`/api/admin/users/${encodeURIComponent(userId)}/adjust-xu`, {
      method: 'POST',
      body: JSON.stringify({ amount, reason })
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json || !json.success) {
      return {
        success: false,
        message: (json && json.message) || `Lỗi điều chỉnh Xu (HTTP ${res.status})`
      };
    }
    return json;
  }

  async function submitDrawerAdjustXu(userId) {
    const amtEl = document.getElementById('inspAdjXuAmount');
    const rsnEl = document.getElementById('inspAdjXuReason');
    const btn = document.getElementById('inspAdjXuSubmitBtn');
    const fb = document.getElementById('inspAdjXuFeedback');

    const showFb = (msg, ok) => {
      if (!fb) return;
      fb.textContent = msg;
      fb.className = 'insp-xu-adjust-feedback show ' + (ok ? 'ok' : 'err');
    };

    const rawAmt = amtEl ? amtEl.value : '';
    const rawRsn = rsnEl ? rsnEl.value : '';
    if (btn) btn.disabled = true;

    try {
      const result = await adjustUserXuPromptOrForm(userId, { amount: rawAmt, reason: rawRsn });
      if (!result || !result.success) {
        const errMsg = (result && result.message) || 'Không thể điều chỉnh Xu.';
        showFb(errMsg, false);
        notify(errMsg, 'error');
        return;
      }

      const okMsg = result.message || `Đã cập nhật Xu thành công! Số dư mới: ${fmtNum(result.new_xu)} Xu`;
      showFb(okMsg, true);
      notify(okMsg, 'success');

      // Update balance field immediately if present
      const xuInput = document.getElementById('userCoinsInput');
      if (xuInput && result.new_xu !== undefined) xuInput.value = String(result.new_xu);
      state.clLoadedOnce = false;

      if (window.AdminCore) {
        if (typeof window.AdminCore.clearCache === 'function') {
          try { window.AdminCore.clearCache(); } catch (_) {}
        }
        if (typeof window.AdminCore.loadUsers === 'function') {
          try { window.AdminCore.loadUsers(); } catch (_) {}
        }
        if (typeof window.AdminCore.inspectUser === 'function') {
          await window.AdminCore.inspectUser(String(userId));
          if (typeof window.AdminCore.switchUserInspectorTab === 'function') {
            window.AdminCore.switchUserInspectorTab('ledger');
          }
        }
      }
      if (state.activeTab === 'ledger') loadLedger(1);
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      showFb('Lỗi kết nối tới máy chủ.', false);
      notify('Lỗi kết nối khi điều chỉnh Xu.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // ─── Event Binding (PJAX-safe) ───
  function bindEvents() {
    syncSourceDropdown();

    const searchEl = document.getElementById('clSearchInput');
    if (searchEl && !searchEl.dataset.clBound) {
      searchEl.dataset.clBound = '1';
      searchEl.addEventListener('input', () => {
        clearTimeout(state.clSearchTimer);
        state.clSearchTimer = setTimeout(() => {
          state.clPage = 1;
          loadLedger(1);
        }, 260);
      });
      searchEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          clearTimeout(state.clSearchTimer);
          state.clPage = 1;
          loadLedger(1);
        }
      });
    }

    ['clSourceFilter', 'clDirectionFilter', 'clFromDate', 'clToDate'].forEach((id) => {
      const el = document.getElementById(id);
      if (el && !el.dataset.clBound) {
        el.dataset.clBound = '1';
        el.addEventListener('change', () => {
          state.clPage = 1;
          loadLedger(1);
        });
      }
    });

    // Delegated clicks inside leaderboard tables
    const lbPane = document.getElementById('usersTabPaneLeaderboard');
    if (lbPane && !lbPane.dataset.clBound) {
      lbPane.dataset.clBound = '1';
      lbPane.addEventListener('click', (e) => {
        const awardBtn = e.target.closest('[data-lb-award-idx]');
        if (awardBtn) {
          const idx = parseInt(awardBtn.getAttribute('data-lb-award-idx'), 10);
          if (!Number.isNaN(idx)) openAwardModal(idx);
          return;
        }
        const userBtn = e.target.closest('[data-inspect-uid]');
        if (userBtn) {
          inspectUserSafe(userBtn.getAttribute('data-inspect-uid'));
        }
      });
    }

    // Delegated clicks inside ledger pane (user inspect + pagination)
    const clPane = document.getElementById('usersTabPaneLedger');
    if (clPane && !clPane.dataset.clBound) {
      clPane.dataset.clBound = '1';
      clPane.addEventListener('click', (e) => {
        const pageBtn = e.target.closest('[data-cl-page]');
        if (pageBtn && !pageBtn.disabled) {
          setLedgerPage(parseInt(pageBtn.getAttribute('data-cl-page'), 10));
          return;
        }
        const userBtn = e.target.closest('[data-inspect-uid]');
        if (userBtn) {
          inspectUserSafe(userBtn.getAttribute('data-inspect-uid'));
        }
      });
    }

    // Backdrop click on award modal
    const modal = document.getElementById('lbAwardModal');
    if (modal && !modal.dataset.clBound) {
      modal.dataset.clBound = '1';
      modal.addEventListener('click', (e) => {
        if (e.target === modal) closeAwardModal();
      });
    }

    if (!state.globalKeyBound) {
      state.globalKeyBound = true;
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          const m = document.getElementById('lbAwardModal');
          if (m && m.classList.contains('open')) {
            e.preventDefault();
            e.stopPropagation();
            if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
            closeAwardModal();
          }
        }
      }, true);
    }
  }

  function init() {
    if (!document.getElementById('usersTabPaneMembers')) return;
    // Reset pane caches cleanly on PJAX re-entry
    state.activeTab = 'members';
    state.lbLoadedOnce = false;
    state.lbData = null;
    state.clLoadedOnce = false;
    state.clPage = 1;
    clearTimeout(state.clSearchTimer);
    bindEvents();
    renderIcons(document.querySelector('.u-tab-bar'));
  }

  window.AdminCoinLedger = {
    init,
    switchTab,
    loadLeaderboard,
    setLeaderboardTf,
    openAwardModal,
    closeAwardModal,
    submitAward,
    loadLedger,
    setLedgerPage,
    resetLedgerFilters,
    exportLedgerCsv,
    adjustUserXuPromptOrForm,
    submitDrawerAdjustXu,
    renderUserLedgerHtml,
    getSourceMeta
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
