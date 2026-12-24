(function () {
  const cfgObj = window.CK_SITE_CONFIG || {};
  const API_BASE = String(cfgObj.apiBaseUrl || cfgObj.hubUrl || '').replace(/\/+$/, '') + '/api';

  const TAB_META = {
    overview: '全局数据大盘',
    users: '用户与会员',
    billing: '套餐与卡密工厂',
    orders: '订单与收款流水',
    apps: '应用矩阵与发版',
    email: '邮件模板工坊',
    community: '公告与社群热更',
    feedback: '用户反馈',
    security: '安全风控与审计',
    settings: '全局设置与接入台',
  };

  try { localStorage.removeItem('ck_admin_token'); localStorage.removeItem('ck_admin_email'); } catch (_) {}

  const state = {
    token: sessionStorage.getItem('ck_admin_token') || '',
    adminEmail: sessionStorage.getItem('ck_admin_email') || '',
    tab: localStorage.getItem('ck_admin_tab') || 'overview',
    appFilter: 'all',
    selectedAppId: 'cleankeeper',
    days: 14,
    chartMetric: 'dau',
    reqSeq: 0,
    emailDirty: false,
    dashboard: null,
    apps: [],
    globalSettings: null,
    users: { rows: [], total: 0, page: 1, q: '', status: 'all' },
    plans: [],
    licenses: { rows: [], status: 'all', q: '' },
    orders: { rows: [], revenueByCurrency: {}, totalPaidCashCents: 0, refundedCount: 0, totalCount: 0, truncated: false, q: '' },
    feedback: { rows: [], total: 0, status: 'all', q: '' },
    otps: [],
    telemetry: { rows: [] },
    auditLogs: [],
    securitySub: 'otps',
    emailPurpose: 'signup',
    emailDevice: 'desktop',
  };

  const $ = (id) => document.getElementById(id);

  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function fmtDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function fmtMoney(cents, currency = 'CNY') {
    const sym = currency === 'USD' ? '$' : currency === 'EUR' ? '€' : '¥';
    return sym + ((Number(cents) || 0) / 100).toFixed(2);
  }

  function fmtCurrencyMap(map) {
    const entries = Object.entries(map || {}).filter(([, v]) => Number(v) > 0);
    if (!entries.length) return '¥0.00';
    return entries.map(([cur, v]) => `${cur} ${fmtMoney(v, cur)}`).join(' · ');
  }

  function makeIdemKey(prefix) {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return `${prefix}_${window.crypto.randomUUID()}`;
    }
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }

  function toast(msg, type = '') {
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    el.textContent = msg;
    $('toastStack').appendChild(el);
    setTimeout(() => el.remove(), 3400);
  }

  function escapeCsvCell(v) {
    let s = String(v ?? '').replace(/\r?\n/g, ' ');
    if (/^[\s]*[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }

  function downloadCsv(filename, headers, rows) {
    const line = (arr) => arr.map(escapeCsvCell).join(',');
    const csv = '\uFEFF' + [line(headers), ...rows.map(line)].join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function api(path, opts = {}) {
    const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    if (state.token) headers.Authorization = 'Bearer ' + state.token;
    const res = await fetch(API_BASE + path, {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const data = await res.json().catch(() => ({ ok: false, error: '接口返回异常' }));
    if (res.status === 401 && path !== '/admin/login' && path !== '/admin/logout') {
      void logout(true, true);
      throw new Error(data.error || '登录已过期，请重新登录');
    }
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `请求失败 (${res.status})`);
    }
    return data;
  }

  function currentApp() {
    return state.apps.find((a) => a.app_id === state.selectedAppId) || state.apps[0] || null;
  }

  function appNameOf(appId) {
    const a = state.apps.find((x) => x.app_id === appId);
    return a ? a.app_name : appId;
  }

  function setSelectedApp(appId, syncGlobal = false) {
    if (!appId) return;
    state.selectedAppId = appId;
    if (syncGlobal || state.appFilter !== 'all') {
      state.appFilter = appId;
      renderAppPicker();
    }
    state.users.page = 1;
    closeDrawer();
  }

  function confirmLeaveEmailDraft() {
    if (!state.emailDirty) return true;
    if (confirm('邮件模板有未保存的草稿，确定放弃并离开吗？')) {
      state.emailDirty = false;
      return true;
    }
    return false;
  }

  function openModal(title, html, onMount) {
    $('modalTitle').textContent = title;
    $('modalBody').innerHTML = html;
    $('modalBackdrop').classList.remove('hidden');
    if (onMount) onMount($('modalBody'));
  }

  function closeModal() {
    $('modalBackdrop').classList.add('hidden');
    $('modalBody').innerHTML = '';
  }

  function openDrawer(title, sub, html, onMount) {
    $('drawerTitle').textContent = title;
    $('drawerSub').textContent = sub || '';
    $('drawerBody').innerHTML = html;
    $('drawerBackdrop').classList.remove('hidden');
    $('drawer').classList.remove('hidden');
    $('drawer').setAttribute('aria-hidden', 'false');
    if (onMount) onMount($('drawerBody'));
  }

  function closeDrawer() {
    $('drawerBackdrop').classList.add('hidden');
    $('drawer').classList.add('hidden');
    $('drawer').setAttribute('aria-hidden', 'true');
  }

  function applyTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    localStorage.setItem('ck_admin_theme', t);
  }
  applyTheme(localStorage.getItem('ck_admin_theme') || 'light');

  if (localStorage.getItem('ck_admin_sb_collapsed') === '1') {
    $('sidebar').classList.add('collapsed');
  }

  async function logout(silent = false, skipServer = false) {
    const prevToken = state.token;
    let cloudRevoked = skipServer || !prevToken;
    if (!skipServer && prevToken) {
      try {
        const res = await fetch(API_BASE + '/admin/logout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + prevToken },
          body: '{}',
        });
        const out = await res.json().catch(() => ({}));
        cloudRevoked = Boolean(res.ok && out && out.ok && out.cloudRevoked !== false);
      } catch (_) {
        cloudRevoked = false;
      }
    }
    state.token = '';
    state.adminEmail = '';
    state.dashboard = null;
    state.apps = [];
    state.globalSettings = null;
    state.users = { rows: [], total: 0, page: 1, q: '', status: 'all' };
    state.plans = [];
    state.licenses = { rows: [], status: 'all', q: '' };
    state.orders = { rows: [], revenueByCurrency: {}, totalPaidCashCents: 0, refundedCount: 0, totalCount: 0, truncated: false, q: '' };
    state.feedback = { rows: [], total: 0, status: 'all', q: '' };
    state.otps = [];
    updateFeedbackBadge(0);
    state.telemetry = { rows: [] };
    state.auditLogs = [];
    state.emailDirty = false;
    state.reqSeq += 1;
    sessionStorage.removeItem('ck_admin_token');
    sessionStorage.removeItem('ck_admin_email');
    localStorage.removeItem('ck_admin_token');
    localStorage.removeItem('ck_admin_email');
    closeDrawer();
    closeModal();
    closeCmd();
    if ($('loginPass')) $('loginPass').value = '';
    $('viewRoot').innerHTML = '';
    $('appShell').classList.add('hidden');
    $('loginView').classList.remove('hidden');
    if (!silent) {
      if (cloudRevoked) toast('已安全退出并在服务端吊销当前会话', 'ok');
      else toast('仅已退出本机，云端撤销未确认', 'err');
    }
  }

  function renderAppPicker() {
    const sel = $('globalAppSelect');
    const opts = [`<option value="all"${state.appFilter === 'all' ? ' selected' : ''}>全部软件汇总 (${state.apps.length})</option>`];
    state.apps.forEach((a) => {
      opts.push(`<option value="${esc(a.app_id)}"${state.appFilter === a.app_id ? ' selected' : ''}>${esc(a.app_name)}${a.is_archived ? ' [已归档]' : ''} (${esc(a.app_id)})</option>`);
    });
    sel.innerHTML = opts.join('');
    $('scopeBadge').textContent = state.appFilter === 'all' ? `全部软件 (${state.apps.length})` : appNameOf(state.appFilter);
  }

  function updateFeedbackBadge(count) {
    const el = $('navFeedbackBadge');
    if (!el) return;
    const n = Number(count) || 0;
    if (n > 0) {
      el.textContent = n > 99 ? '99+' : String(n);
      el.classList.remove('hidden');
      el.classList.toggle('urgent', n >= 1);
    } else {
      el.textContent = '0';
      el.classList.add('hidden');
      el.classList.remove('urgent');
    }
  }

  function sparkSvg(vals, color) {
    if (!Array.isArray(vals) || vals.length < 2) return '';
    const max = Math.max(1, ...vals);
    const pts = vals.map((v, i) => {
      const x = (i / (vals.length - 1)) * 56 + 1;
      const y = 20 - (v / max) * 16;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    return `<svg class="spark" viewBox="0 0 58 22"><polyline fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" points="${pts.join(' ')}" /></svg>`;
  }

  function buildDefaultEmailTemplate(app, purpose) {
    const isReset = purpose === 'reset';
    const isLogin = purpose === 'login';
    const accent = isReset ? '#F59E0B' : '#3279F9';
    const safeIcon = /^https:\/\//i.test(String(app.app_icon_url || '')) ? esc(app.app_icon_url) : '';
    const iconHtml = safeIcon
      ? `<img src="${safeIcon}" width="32" height="32" alt="{{APP_NAME}}" style="display:block;margin:0 auto;border-radius:50%;" />`
      : `<span style="display:inline-block;width:14px;height:14px;border-radius:999px;background-color:${accent};"></span>`;
    const title = isReset ? '重置你的登录密码' : isLogin ? '邮箱验证码登录' : '验证你的电子邮箱';
    const intro = isReset
      ? '我们收到了你在 {{APP_NAME}} 的密码重置请求，请输入下方 6 位验证码：'
      : isLogin
      ? '你正在通过邮箱验证码登录 {{APP_NAME}}，请在客户端输入下方 6 位数字验证码：'
      : '欢迎加入 {{APP_NAME}}。请在桌面客户端输入下方 6 位数字验证码以完成注册：';
    return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width,initial-scale=1.0" /></head>
<body style="margin:0;padding:0;background-color:#F5F6F8;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','PingFang SC','Microsoft YaHei UI',sans-serif;color:#121317;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F5F6F8;padding:28px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:480px;background-color:#FFFFFF;border-radius:20px;border:1px solid #E6E8EE;overflow:hidden;">
        <tr><td style="height:4px;background-color:${accent};background-image:linear-gradient(90deg,#4285F4 0%,#34C759 35%,#FBBC05 70%,#EA4335 100%);">&nbsp;</td></tr>
        <tr><td style="padding:30px 26px 24px 26px;">
          <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:22px;">
            <tr>
              <td style="width:42px;height:42px;border-radius:12px;background:#fff;border:1px solid #E8EAF0;text-align:center;vertical-align:middle;">${iconHtml}</td>
              <td style="padding-left:12px;">
                <div style="font-size:16px;font-weight:700;color:#121317;">{{APP_NAME}}</div>
                <div style="font-size:12px;color:#7C808B;margin-top:2px;">${esc(app.brand_subtitle || '邮箱安全验证')}</div>
              </td>
            </tr>
          </table>
          <h1 style="margin:0 0 8px 0;font-size:20px;font-weight:600;color:#121317;">${title}</h1>
          <p style="margin:0 0 22px 0;font-size:14px;line-height:1.65;color:#45474D;">${intro}</p>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:20px;">
            <tr><td align="center" style="background-color:#F8F9FC;border:1px solid #E6E8EE;border-radius:16px;padding:22px 12px;">
              <div style="font-size:11px;font-weight:600;letter-spacing:0.08em;color:#7C808B;margin-bottom:8px;">6 位安全验证码</div>
              <div style="font-family:'SF Mono',Consolas,Menlo,monospace;font-size:32px;font-weight:700;letter-spacing:6px;color:#121317;padding-left:6px;">{{CODE}}</div>
              <div style="font-size:12px;color:#86868B;margin-top:8px;">有效期 10 分钟 · 单次有效</div>
            </td></tr>
          </table>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:${isReset ? '#FFF7ED' : '#F0FDF4'};border:1px solid ${isReset ? '#FFEDD5' : '#DCFCE7'};border-radius:12px;">
            <tr><td style="padding:12px 14px;font-size:12.5px;line-height:1.6;color:${isReset ? '#9A3412' : '#166534'};">${isReset ? '安全提醒：如非本人操作，请勿泄露此验证码，原密码将保持不变。' : '请勿将验证码转发给他人。如非本人操作直接忽略即可。'}</td></tr>
          </table>
        </td></tr>
        <tr><td style="background-color:#FAFBFD;border-top:1px solid #ECEEF3;padding:16px 26px;text-align:center;">
          <div style="font-size:12px;font-weight:500;color:#45474D;">${esc(app.community_slogan || '开源免费 · 一起迈向无限可能的 AI 时代')}</div>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
  }

  function renderEmptyNoApps() {
    $('viewRoot').innerHTML = `<div class="card"><div class="empty">当前尚未接入任何软件。<br><br><button type="button" id="emptyAddApp" class="btn btn-primary btn-sm">+ 立即接入第一款软件</button></div></div>`;
    if ($('emptyAddApp')) $('emptyAddApp').addEventListener('click', openCreateAppModal);
  }

  function renderAppSelectorBar() {
    const cur = currentApp();
    if (!cur) return '';
    return `<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
      <span style="font-size:12px;color:var(--muted)">目标软件：</span>
      <select id="inlineAppPicker" style="padding:6px 11px;border-radius:9px;border:1px solid var(--border-strong);background:var(--surface);font-size:13px;font-weight:600;outline:none">
        ${state.apps.map((a) => `<option value="${esc(a.app_id)}"${a.app_id === cur.app_id ? ' selected' : ''}>${esc(a.app_name)} (${esc(a.app_id)})</option>`).join('')}
      </select>
    </div>`;
  }

  function bindInlineAppPicker(cb) {
    const el = $('inlineAppPicker');
    if (!el) return;
    el.addEventListener('change', () => {
      if (!confirmLeaveEmailDraft()) { el.value = state.selectedAppId; return; }
      setSelectedApp(el.value, false);
      cb(el.value);
    });
  }

  async function loadDashboard() {
    const d = await api(`/admin/dashboard?app_id=${encodeURIComponent(state.appFilter)}&days=${state.days}`);
    state.dashboard = d;
    state.apps = d.apps || [];
    if (state.appFilter !== 'all' && state.apps.some((a) => a.app_id === state.appFilter)) {
      state.selectedAppId = state.appFilter;
    } else if (!state.apps.some((a) => a.app_id === state.selectedAppId) && state.apps[0]) {
      state.selectedAppId = state.apps[0].app_id;
    }
    renderAppPicker();
    updateFeedbackBadge(d.summary?.feedback_open_count || 0);
  }

  function renderInteractiveChart(trend) {
    const metricMap = {
      dau: { label: '24h 活跃设备', color: '#2563eb' },
      signups: { label: '新增注册用户', color: '#16a34a' },
      opens: { label: '客户端启动次数', color: '#7c3aed' },
      revenue_cents: { label: '实收现金营收 (CNY)', color: '#d97706' },
    };
    const m = metricMap[state.chartMetric] || metricMap.dau;
    const vals = trend.map((d) => Number(d[state.chartMetric]) || 0);
    const max = Math.max(1, ...vals);
    const W = 760, H = 210, padL = 38, padR = 16, padT = 16, padB = 28;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const stepX = trend.length > 1 ? plotW / (trend.length - 1) : plotW;

    const coords = vals.map((v, i) => ({
      x: padL + i * stepX,
      y: padT + plotH - (v / max) * plotH,
      v, day: trend[i].day,
    }));

    const linePts = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    const areaPts = `${padL},${padT + plotH} ${linePts} ${(padL + (coords.length - 1) * stepX).toFixed(1)},${padT + plotH}`;
    const yTicks = [0, 0.5, 1].map((r) => {
      const y = padT + plotH * (1 - r);
      const val = Math.round(max * r);
      return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="var(--border)" stroke-dasharray="3 4" />
              <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="var(--muted)">${state.chartMetric === 'revenue_cents' ? (val / 100).toFixed(0) : val}</text>`;
    }).join('');

    const stepLabel = Math.max(1, Math.ceil(trend.length / 7));
    const xLabels = coords.filter((_, i) => i % stepLabel === 0 || i === coords.length - 1).map((c) =>
      `<text x="${c.x}" y="${H - 6}" text-anchor="middle" font-size="10.5" fill="var(--muted)">${c.day.slice(5)}</text>`
    ).join('');

    const dots = coords.map((c, i) =>
      `<circle class="ch-dot" data-idx="${i}" cx="${c.x}" cy="${c.y}" r="4" fill="var(--surface)" stroke="${m.color}" stroke-width="2" style="cursor:pointer" />`
    ).join('');

    return `<div class="chart-box" id="chartWrap">
      <div id="chartTip" class="chart-tip hidden"></div>
      <svg class="chart-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
        <defs>
          <linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${m.color}" stop-opacity="0.24" />
            <stop offset="100%" stop-color="${m.color}" stop-opacity="0.01" />
          </linearGradient>
        </defs>
        ${yTicks}
        <polygon points="${areaPts}" fill="url(#areaGrad)" />
        <polyline points="${linePts}" fill="none" stroke="${m.color}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" />
        ${xLabels}
        ${dots}
      </svg>
    </div>`;
  }

  function renderOverview() {
    const d = state.dashboard;
    if (!d) return;
    const s = d.summary || {};
    const trend = d.daily_trend || [];
    const root = $('viewRoot');

    const kpis = [
      { label: '注册用户总数', val: s.total_users || 0, sub: `今日新增 +${s.today_signups || 0}`, badge: s.today_signups > 0 ? 'b-green' : 'b-gray', spark: trend.map((x) => x.signups), color: '#16a34a' },
      { label: '24h 活跃设备', val: s.dau_24h || 0, sub: `7日活跃 ${s.wau_7d || 0}`, badge: 'b-blue', spark: trend.map((x) => x.dau), color: '#2563eb' },
      { label: '有效在期会员', val: s.paid_members || 0, sub: `不含已封禁 · 封禁 ${s.banned_users || 0}`, badge: 'b-purple', spark: null, color: '#7c3aed' },
      { label: '现金实收总额', val: fmtCurrencyMap(s.revenue_by_currency), sub: `实付 ${s.paid_orders_count || 0} 笔 (全量按币种汇总)`, badge: 'b-amber', spark: trend.map((x) => x.revenue_cents), color: '#d97706' },
      { label: '7 日客户端启动', val: s.opens_7d || 0, sub: `窗口设备 ${s.total_installs || 0}`, badge: 'b-gray', spark: trend.map((x) => x.opens), color: '#2563eb' },
      { label: '24h 实发验证码', val: s.otps_24h || 0, sub: `可用卡密 ${s.licenses_unused || 0}`, badge: 'b-green', spark: null, color: '#16a34a' },
    ];

    const breakdown = d.app_breakdown || [];
    const platforms = d.platforms || [];
    const versions = d.versions || [];
    const maxPlat = Math.max(1, ...platforms.map((p) => p.count));
    const maxVer = Math.max(1, ...versions.map((v) => v.count));

    const globalOtps = Number(s.global_otps_24h ?? s.otps_24h) || 0;
    const otpLimit = Math.max(20, Number(s.otp_daily_limit) || 100);
    const quotaPct = Math.round((globalOtps / otpLimit) * 100);
    const quotaBarWidth = Math.min(100, quotaPct);
    const quotaRemaining = Math.max(0, otpLimit - globalOtps);
    const quotaLevel = quotaPct >= 90 ? 'crit' : quotaPct >= 70 ? 'warn' : 'ok';
    const quotaBadge = quotaLevel === 'crit'
      ? '<span class="badge b-red">紧急预警 · ≥90%</span>'
      : quotaLevel === 'warn'
      ? '<span class="badge b-amber">额度预警 · ≥70%</span>'
      : '<span class="badge b-green">发信池健康</span>';
    const quotaHint = quotaLevel === 'crit'
      ? `剩余仅 ${quotaRemaining} 封！建议立即在 Resend 升级 Pro（$20/月 = 50,000 封/月），无需更换 API Key。`
      : quotaLevel === 'warn'
      ? `剩余 ${quotaRemaining} 封，发信量已接近免费日池上限；如需扩容可升级 Resend Pro（$20/月 = 50,000 封/月）。`
      : `全平台共用发信池剩余 ${quotaRemaining} 封；达到 70% / 90% 将自动邮件告警（扩容：Resend Pro $20/月 = 50,000 封/月）。`;
    const openFeedbackCount = Number(s.feedback_open_count) || 0;

    root.innerHTML = `
      <div class="section-head">
        <div>
          <h2>全局运营总览</h2>
          <p>实时掌握旗下全部软件的用户增长、活跃设备、在期会员与发信健康度（UTC 日界线口径）</p>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-soft btn-sm" id="ovGenLic">💎 卡密工厂</button>
          <button type="button" class="btn btn-primary btn-sm" id="ovAddApp">+ 接入新软件</button>
        </div>
      </div>

      ${d.truncated ? '<div class="alert alert-err">提示：部分数据表已达到单次统计拉取上限，当前汇总可能存在截断。</div>' : ''}

      <div class="quota-grid">
        <div class="quota-card">
          <div class="quota-top">
            <span class="quota-title">全平台 24h 发信额度</span>
            ${quotaBadge}
          </div>
          <div class="quota-nums tnum">
            <strong>${globalOtps} / ${otpLimit}</strong>
            <span>已使用 ${quotaPct}%</span>
          </div>
          <div class="quota-track"><div class="quota-fill ${quotaLevel}" style="width:${quotaBarWidth}%"></div></div>
          <div class="quota-hint ${quotaLevel === 'ok' ? '' : quotaLevel}">${quotaHint}</div>
        </div>

        <div class="quota-card">
          <div class="quota-top">
            <span class="quota-title">待处理用户反馈</span>
            <span class="badge ${openFeedbackCount > 0 ? 'b-red' : 'b-green'}">${openFeedbackCount > 0 ? '待跟进' : '已清零'}</span>
          </div>
          <div class="quota-nums tnum">
            <strong>${openFeedbackCount}</strong>
            <span>条（${state.appFilter === 'all' ? '全部软件' : esc(appNameOf(state.appFilter))}）</span>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
            <span style="font-size:12px;color:var(--muted)">查看匿名诊断摘要并更新状态</span>
            <button type="button" id="ovGoFeedback" class="btn btn-soft btn-sm">前往处理 →</button>
          </div>
        </div>
      </div>

      <div class="kpi-grid">
        ${kpis.map((k) => `
          <div class="kpi-card">
            <div class="kpi-top"><span>${k.label}</span></div>
            <div class="kpi-val tnum">${k.val}</div>
            <div class="kpi-foot">
              <span class="badge ${k.badge}">${k.sub}</span>
              ${k.spark ? sparkSvg(k.spark, k.color) : ''}
            </div>
          </div>
        `).join('')}
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-head">
            <div><h3>近 ${state.days} 天核心趋势</h3><p>悬停节点查看当日实测明细</p></div>
            <div class="filter-pills" id="chartMetricPills">
              <button class="fpill${state.chartMetric === 'dau' ? ' active' : ''}" data-m="dau">日活设备</button>
              <button class="fpill${state.chartMetric === 'signups' ? ' active' : ''}" data-m="signups">新增注册</button>
              <button class="fpill${state.chartMetric === 'opens' ? ' active' : ''}" data-m="opens">启动次数</button>
              <button class="fpill${state.chartMetric === 'revenue_cents' ? ' active' : ''}" data-m="revenue_cents">日实收</button>
            </div>
          </div>
          <div class="card-body">${renderInteractiveChart(trend)}</div>
        </div>

        <div class="card">
          <div class="card-head">
            <div><h3>系统与版本分布</h3><p>近 ${state.days} 天按软件与设备去重</p></div>
          </div>
          <div class="card-body" style="display:flex;flex-direction:column;gap:18px">
            <div>
              <div style="font-size:12px;font-weight:600;color:var(--muted);margin-bottom:8px">操作系统占比</div>
              <div class="bar-list">
                ${platforms.length ? platforms.map((p) => `
                  <div>
                    <div class="bar-row-top"><span>${esc(p.platform)}</span><strong class="tnum">${p.count} 台</strong></div>
                    <div class="bar-track"><div class="bar-fill" style="width:${Math.round((p.count / maxPlat) * 100)}%"></div></div>
                  </div>`).join('') : '<div style="font-size:12.5px;color:var(--muted)">暂无上报数据</div>'}
              </div>
            </div>
            <div class="divider"></div>
            <div>
              <div style="font-size:12px;font-weight:600;color:var(--muted);margin-bottom:8px">客户端版本分布</div>
              <div class="bar-list">
                ${versions.length ? versions.map((v) => `
                  <div>
                    <div class="bar-row-top"><span class="mono">v${esc(v.app_version)}</span><strong class="tnum">${v.count} 台</strong></div>
                    <div class="bar-track"><div class="bar-fill" style="width:${Math.round((v.count / maxVer) * 100)}%;background:var(--green)"></div></div>
                  </div>`).join('') : '<div style="font-size:12.5px;color:var(--muted)">暂无版本数据</div>'}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div><h3>多软件矩阵健康度</h3><p>点击任意软件卡片聚焦该软件视角</p></div>
          <span class="badge ${d.global_status?.default_email_ready ? 'b-green' : 'b-amber'}">${d.global_status?.default_email_ready ? '● 默认发信就绪' : '○ 待配默认发信'}</span>
        </div>
        <div class="card-body">
          <div class="grid-eq-3">
            ${breakdown.map((a) => `
              <div class="app-card${state.appFilter === a.app_id ? ' selected' : ''}" data-focus-app="${esc(a.app_id)}">
                <div class="app-card-top">
                  <div>
                    <div style="font-weight:600;font-size:14.5px">${esc(a.app_name)}${a.is_archived ? ' <span class="badge b-gray">已归档</span>' : ''}</div>
                    <div class="mono" style="font-size:11.5px;color:var(--muted)">${esc(a.app_id)} · v${esc(a.latest_version)}</div>
                  </div>
                  <span class="badge ${a.billing_enabled ? 'b-purple' : 'b-green'}">${a.billing_enabled ? '会员制' : '开源免费'}</span>
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap">
                  <span class="badge ${a.email_ready ? 'b-green' : 'b-amber'}">${a.email_ready ? '发信正常' : '未配发信'}</span>
                  <span class="badge ${a.turnstile_enabled ? 'b-blue' : 'b-gray'}">${a.turnstile_enabled ? '人机防护开' : '人机防护关'}</span>
                </div>
                <div class="app-stats-mini tnum">
                  <div><span>注册用户</span><strong>${a.users_count}</strong></div>
                  <div><span>在期会员</span><strong>${a.paid_count}</strong></div>
                  <div><span>24h 日活</span><strong>${a.dau_24h}</strong></div>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      </div>
    `;

    $('ovAddApp').addEventListener('click', openCreateAppModal);
    $('ovGenLic').addEventListener('click', () => switchTab('billing'));
    if ($('ovGoFeedback')) $('ovGoFeedback').addEventListener('click', () => switchTab('feedback'));

    root.querySelectorAll('#chartMetricPills .fpill').forEach((btn) => {
      btn.addEventListener('click', () => { state.chartMetric = btn.dataset.m; renderOverview(); });
    });

    root.querySelectorAll('[data-focus-app]').forEach((card) => {
      card.addEventListener('click', async () => {
        const id = card.dataset.focusApp;
        if (state.appFilter === id) { state.appFilter = 'all'; renderAppPicker(); }
        else setSelectedApp(id, true);
        await refreshCurrentView();
      });
    });

    const wrap = $('chartWrap');
    const tip = $('chartTip');
    if (wrap && tip) {
      wrap.querySelectorAll('.ch-dot').forEach((dot) => {
        dot.addEventListener('mouseenter', () => {
          const item = trend[Number(dot.dataset.idx)];
          if (!item) return;
          const rect = dot.getBoundingClientRect();
          const wRect = wrap.getBoundingClientRect();
          tip.style.left = (rect.left - wRect.left + 4) + 'px';
          tip.style.top = (rect.top - wRect.top) + 'px';
          tip.innerHTML = `<strong>${item.day}</strong><br>活跃：${item.dau} 台 · 注册：${item.signups} 人<br>启动：${item.opens} 次 · 实收：${fmtMoney(item.revenue_cents)}`;
          tip.classList.remove('hidden');
        });
        dot.addEventListener('mouseleave', () => tip.classList.add('hidden'));
      });
    }
  }

  function membershipBadge(u) {
    if (!u.membership_active || u.effective_tier === 'free') return '<span class="badge b-gray">免费版</span>';
    if (u.membership_type === 'lifetime' || u.effective_tier === 'lifetime') return '<span class="badge b-purple">✦ 终身会员</span>';
    const leftDays = u.membership_expires_at ? Math.max(1, Math.ceil((new Date(u.membership_expires_at).getTime() - Date.now()) / 86400_000)) : 0;
    return `<span class="badge b-amber">★ ${esc(u.effective_tier.toUpperCase())} · 剩 ${leftDays} 天</span>`;
  }

  async function loadUsers(inPlace = false) {
    const seq = ++state.reqSeq;
    const u = state.users;
    const res = await api(`/admin/users?app_id=${encodeURIComponent(state.appFilter)}&status=${encodeURIComponent(u.status)}&q=${encodeURIComponent(u.q)}&page=${u.page}&page_size=25`);
    if (seq !== state.reqSeq || state.tab !== 'users') return;
    u.rows = res.users || [];
    u.total = res.total || 0;
    if (inPlace && $('userTbody')) updateUsersTableInPlace();
    else renderUsers();
  }

  function updateUsersTableInPlace() {
    const u = state.users;
    const totalPages = Math.max(1, Math.ceil(u.total / 25));
    if ($('userTotalLabel')) $('userTotalLabel').textContent = `共 ${u.total} 位用户（导出仅含本页）`;
    if ($('userPageLabel')) $('userPageLabel').textContent = `第 ${u.page} / ${totalPages} 页`;
    if ($('uPrev')) $('uPrev').disabled = u.page <= 1;
    if ($('uNext')) $('uNext').disabled = u.page >= totalPages;
    const tb = $('userTbody');
    if (!tb) return;
    tb.innerHTML = u.rows.length ? u.rows.map((row) => `
      <tr class="clickable" data-uid="${esc(row.id)}">
        <td>
          <div class="user-cell">
            <div class="u-av">${esc((row.display_name || row.email || 'U')[0].toUpperCase())}</div>
            <div>
              <div class="u-name">${esc(row.display_name || '未命名')}</div>
              <div class="u-sub mono">${esc(row.email)}</div>
            </div>
          </div>
        </td>
        <td><span class="badge b-blue">${esc(appNameOf(row.app_id))}</span></td>
        <td>${membershipBadge(row)}</td>
        <td>${row.is_banned ? '<span class="badge b-red">已封禁</span>' : '<span class="badge b-green">正常</span>'}</td>
        <td style="max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted)">${esc(row.admin_note || '—')}</td>
        <td class="tnum" style="color:var(--muted)">${fmtDate(row.last_login_at)}</td>
        <td class="tnum" style="color:var(--muted)">${fmtDate(row.created_at)}</td>
        <td style="text-align:right"><button type="button" class="btn btn-soft btn-sm">管理 →</button></td>
      </tr>
    `).join('') : '<tr><td colspan="8" class="empty">当前筛选条件下暂无用户数据</td></tr>';

    tb.querySelectorAll('tr[data-uid]').forEach((tr) => {
      tr.addEventListener('click', () => {
        const user = u.rows.find((x) => x.id === tr.dataset.uid);
        if (user) openUserDrawer(user);
      });
    });
  }

  function renderUsers() {
    const u = state.users;
    const root = $('viewRoot');
    root.innerHTML = `
      <div class="section-head">
        <div>
          <h2>用户与会员管理</h2>
          <p>点击任意用户行滑出控制抽屉（原子事务续期、封禁秒踢会话、强制重置密码）</p>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-soft btn-sm" id="btnExportUsers">导出本页 CSV</button>
          <button type="button" class="btn btn-primary btn-sm" id="btnCreateUser">+ 手动创建用户</button>
        </div>
      </div>

      <div class="card">
        <div class="toolbar">
          <div class="toolbar-l">
            <input id="userSearch" class="search-input" type="search" value="${esc(u.q)}" placeholder="搜索邮箱、昵称或管理员备注..." />
            <div class="filter-pills" id="userStatusPills">
              ${[['all', '全部'], ['active', '正常'], ['paid', '在期会员'], ['free', '免费版'], ['banned', '已封禁']].map(([k, lbl]) =>
                `<button type="button" class="fpill${u.status === k ? ' active' : ''}" data-st="${k}">${lbl}</button>`
              ).join('')}
            </div>
          </div>
          <div class="toolbar-r"><span id="userTotalLabel" style="font-size:12px;color:var(--muted)" class="tnum"></span></div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>用户</th><th>所属软件</th><th>会员等级</th><th>账号状态</th><th>备注</th><th>最近登录</th><th>注册时间</th><th style="text-align:right">操作</th></tr>
            </thead>
            <tbody id="userTbody"></tbody>
          </table>
        </div>
        <div class="pager">
          <span id="userPageLabel"></span>
          <div style="display:flex;gap:6px">
            <button type="button" class="btn btn-soft btn-sm" id="uPrev">上一页</button>
            <button type="button" class="btn btn-soft btn-sm" id="uNext">下一页</button>
          </div>
        </div>
      </div>
    `;

    updateUsersTableInPlace();

    let timer = null;
    $('userSearch').addEventListener('input', (e) => {
      clearTimeout(timer);
      timer = setTimeout(() => { state.users.q = e.target.value; state.users.page = 1; loadUsers(true); }, 240);
    });
    root.querySelectorAll('#userStatusPills .fpill').forEach((b) => {
      b.addEventListener('click', () => {
        state.users.status = b.dataset.st;
        state.users.page = 1;
        root.querySelectorAll('#userStatusPills .fpill').forEach((x) => x.classList.toggle('active', x === b));
        loadUsers(true);
      });
    });
    $('uPrev').addEventListener('click', () => { if (state.users.page > 1) { state.users.page--; loadUsers(true); } });
    $('uNext').addEventListener('click', () => { state.users.page++; loadUsers(true); });

    $('btnExportUsers').addEventListener('click', () => {
      downloadCsv(
        `users-p${u.page}-${state.appFilter}-${new Date().toISOString().slice(0, 10)}.csv`,
        ['邮箱', '昵称', '所属软件', '会员类型', '会员等级', '到期时间', '账号状态', '备注', '注册时间', '最近登录'],
        u.rows.map((r) => [r.email, r.display_name, appNameOf(r.app_id), r.membership_type, r.effective_tier, r.membership_expires_at || '', r.is_banned ? '已封禁' : '正常', r.admin_note, fmtDate(r.created_at), fmtDate(r.last_login_at)])
      );
      toast('已安全导出本页 CSV（已做公式注入防护）', 'ok');
    });

    $('btnCreateUser').addEventListener('click', openCreateUserModal);
  }

  function openCreateUserModal() {
    const cur = currentApp();
    openModal('手动创建用户账号', `
      <form id="newUserForm" class="form-stack">
        <div class="form-grid">
          <div class="field">
            <label>所属软件</label>
            <select name="app_id">${state.apps.map((a) => `<option value="${esc(a.app_id)}"${cur && a.app_id === cur.app_id ? ' selected' : ''}>${esc(a.app_name)}</option>`).join('')}</select>
          </div>
          <div class="field">
            <label>初始会员类型</label>
            <select name="membership_type">
              <option value="free">免费版</option>
              <option value="timed">Pro 限时会员（30 天）</option>
              <option value="lifetime">终身会员</option>
            </select>
          </div>
        </div>
        <div class="field"><label>邮箱地址 *</label><input name="email" type="email" required placeholder="user@example.com" /></div>
        <div class="form-grid">
          <div class="field"><label>昵称</label><input name="display_name" placeholder="可选" /></div>
          <div class="field"><label>初始密码 * (至少 8 位)</label><input name="password" type="password" required minlength="8" placeholder="至少 8 位强密码" /></div>
        </div>
        <div class="field"><label>管理员备注</label><input name="admin_note" placeholder="如 内测种子用户" /></div>
        <button type="submit" class="btn btn-primary btn-full">确认创建</button>
      </form>
    `, (box) => {
      box.querySelector('#newUserForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const mt = fd.get('membership_type');
        try {
          await api('/admin/users', {
            method: 'POST',
            body: {
              app_id: fd.get('app_id'),
              email: fd.get('email'),
              display_name: fd.get('display_name'),
              password: fd.get('password'),
              admin_note: fd.get('admin_note'),
              membership_type: mt,
              membership_tier: mt === 'timed' ? 'pro' : mt,
              grant_days: mt === 'timed' ? 30 : 0,
            },
          });
          closeModal();
          toast('用户账号已创建', 'ok');
          loadUsers(true);
        } catch (err) { toast(err.message, 'err'); }
      });
    });
  }

  function openUserDrawer(u) {
    openDrawer(u.display_name || u.email, `${u.email} · ${appNameOf(u.app_id)}`, `
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${membershipBadge(u)}
        ${u.is_banned ? '<span class="badge b-red">已封禁</span>' : '<span class="badge b-green">账号正常</span>'}
        <span class="badge b-gray tnum">注册于 ${fmtDate(u.created_at)}</span>
      </div>

      <div class="card">
        <div class="card-head"><h3>💎 原子事务会员授权与续期</h3></div>
        <div class="card-body form-stack">
          <div style="font-size:12.5px;color:var(--muted)">当前到期时间：<strong class="tnum" style="color:var(--text)">${u.membership_type === 'lifetime' ? '永久有效' : (u.membership_expires_at ? fmtDate(u.membership_expires_at) : '未开通')}</strong></div>
          <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:8px">
            <button type="button" class="btn btn-soft btn-sm" data-grant-type="timed" data-tier="pro" data-days="30">+30 天月卡</button>
            <button type="button" class="btn btn-soft btn-sm" data-grant-type="timed" data-tier="pro" data-days="365">+365 天年卡</button>
            <button type="button" class="btn btn-blue btn-sm" data-grant-type="lifetime" data-tier="lifetime" data-days="0">✦ 设为终身会员</button>
            <button type="button" class="btn btn-soft btn-sm" data-grant-type="free" data-tier="free" data-days="0">降回免费版</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>资料与备注</h3></div>
        <div class="card-body form-stack">
          <div class="field"><label>显示昵称</label><input id="drName" value="${esc(u.display_name)}" /></div>
          <div class="field"><label>管理员备注</label><textarea id="drNote" style="min-height:68px">${esc(u.admin_note)}</textarea></div>
          <button type="button" id="drSaveProfile" class="btn btn-primary btn-sm">保存资料与备注</button>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>安全管控（自动吊销该用户所有活跃会话）</h3></div>
        <div class="card-body form-stack">
          <div class="field">
            <label>强制重置密码（至少 8 位）</label>
            <div style="display:flex;gap:8px">
              <input id="drNewPass" type="password" minlength="8" placeholder="输入 8 位以上新密码" />
              <button type="button" id="drResetPass" class="btn btn-soft btn-sm">重置</button>
            </div>
          </div>
          <div class="divider"></div>
          <div class="field">
            <label>封禁内部原因（仅后台留存，不对外明文暴露）</label>
            <input id="drBanReason" value="${esc(u.ban_reason || '')}" placeholder="如 异常批量刷接口" />
          </div>
          <div style="display:flex;gap:8px">
            <button type="button" id="drToggleBan" class="btn ${u.is_banned ? 'btn-soft' : 'btn-danger'} btn-sm" style="flex:1">${u.is_banned ? '解除封禁' : '封禁并强制下线'}</button>
          </div>
          <div style="font-size:11.5px;color:var(--muted)">为保护账务与权益流水审计完整性，生产环境不提供物理删除用户，请使用封禁管控。</div>
        </div>
      </div>
    `, (box) => {
      box.querySelectorAll('[data-grant-type]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (btn.disabled) return;
          const mType = btn.dataset.grantType;
          const mTier = btn.dataset.tier;
          let forceDowngrade = false;
          if (u.membership_type === 'lifetime' && mType !== 'lifetime') {
            if (!confirm('该用户当前是「终身会员」，确认要显式降级并取消终身权益吗？')) return;
            forceDowngrade = true;
          } else if (u.membership_type === 'timed' && u.membership_active && mType === 'timed' && u.membership_tier !== mTier) {
            if (!confirm(`该用户当前有效档位为「${u.membership_tier}」，确认跨档调整为「${mTier}」吗？`)) return;
            forceDowngrade = true;
          }
          btn.disabled = true;
          const idem = makeIdemKey('grant');
          try {
            await api(`/admin/users/${encodeURIComponent(u.id)}/membership`, {
              method: 'POST',
              headers: { 'X-Idempotency-Key': idem },
              body: {
                app_id: u.app_id,
                membership_type: mType,
                membership_tier: mTier,
                grant_days: Number(btn.dataset.days) || 0,
                force_downgrade: forceDowngrade,
                idempotency_key: idem,
                note: '管理员抽屉调整',
              },
            });
            toast('会员权益已原子更新', 'ok');
            closeDrawer();
            loadUsers(true);
          } catch (err) { toast(err.message, 'err'); }
          finally { if (document.body.contains(btn)) btn.disabled = false; }
        });
      });

      box.querySelector('#drSaveProfile').addEventListener('click', async () => {
        try {
          await api(`/admin/users/${encodeURIComponent(u.id)}`, {
            method: 'PATCH',
            body: { display_name: box.querySelector('#drName').value, admin_note: box.querySelector('#drNote').value },
          });
          toast('资料已保存', 'ok');
          loadUsers(true);
        } catch (err) { toast(err.message, 'err'); }
      });

      box.querySelector('#drResetPass').addEventListener('click', async () => {
        const np = box.querySelector('#drNewPass').value.trim();
        if (np.length < 8) return toast('新密码至少 8 位', 'err');
        try {
          await api(`/admin/users/${encodeURIComponent(u.id)}`, { method: 'PATCH', body: { new_password: np } });
          box.querySelector('#drNewPass').value = '';
          toast('密码已重置，该用户全部旧登录会话已失效', 'ok');
        } catch (err) { toast(err.message, 'err'); }
      });

      box.querySelector('#drToggleBan').addEventListener('click', async () => {
        try {
          await api(`/admin/users/${encodeURIComponent(u.id)}`, {
            method: 'PATCH',
            body: { is_banned: !u.is_banned, ban_reason: box.querySelector('#drBanReason').value },
          });
          toast(u.is_banned ? '已解除封禁' : '已封禁账号并踢出所有活跃会话', 'ok');
          closeDrawer();
          loadUsers(true);
        } catch (err) { toast(err.message, 'err'); }
      });
    });
  }

  async function loadBilling() {
    const seq = ++state.reqSeq;
    const app = currentApp();
    if (!app) return renderEmptyNoApps();
    const targetApp = app.app_id;
    const [pRes, lRes] = await Promise.all([
      api(`/admin/plans?app_id=${encodeURIComponent(targetApp)}`),
      api(`/admin/licenses?app_id=${encodeURIComponent(targetApp)}&status=${encodeURIComponent(state.licenses.status)}&q=${encodeURIComponent(state.licenses.q)}`),
    ]);
    if (seq !== state.reqSeq || state.tab !== 'billing') return;
    state.plans = pRes.plans || [];
    state.licenses.rows = lRes.licenses || [];
    renderBilling();
  }

  function renderBilling() {
    const app = currentApp();
    if (!app) return renderEmptyNoApps();
    const root = $('viewRoot');
    const lic = state.licenses;
    root.innerHTML = `
      <div class="section-head">
        <div>
          <h2>商业化中心：套餐与卡密工厂 (${esc(app.app_name)})</h2>
          <p>事务级行锁防并发双花 · 赠卡零现金实收 · 套餐与卡密严格按所选软件隔离</p>
        </div>
        <div class="head-actions">
          ${renderAppSelectorBar()}
          <button type="button" class="btn btn-soft btn-sm" id="btnDryRunRedeem">🔍 只读预演核销</button>
          <button type="button" class="btn btn-soft btn-sm" id="btnAdminRedeem">⚡ 管理员代客核销</button>
          <button type="button" class="btn btn-primary btn-sm" id="btnGenLicenses"${app.billing_enabled ? '' : ' disabled title="请先开启下方会员收费总开关"'}>+ 批量生成卡密</button>
        </div>
      </div>

      <div class="toggle-row">
        <div>
          <strong>${esc(app.app_name)} · 商业化会员收费总开关</strong>
          <span>关闭时禁止新制卡且客户端不展示付费入口（不影响已有会员与存量卡密履约）</span>
        </div>
        <label class="switch">
          <input id="toggleAppBilling" type="checkbox"${app.billing_enabled ? ' checked' : ''} />
          <span class="slider"></span>
        </label>
      </div>

      <div class="card">
        <div class="card-head">
          <div><h3>会员套餐定价 (${esc(app.app_name)})</h3><p>显式区分限时与终身买断，支持多币种定价</p></div>
          <button type="button" class="btn btn-soft btn-sm" id="btnNewPlan">+ 新建套餐</button>
        </div>
        <div class="card-body">
          ${state.plans.length ? `<div class="grid-eq-3">${state.plans.map((p) => `
            <div class="app-card" style="cursor:default">
              <div class="app-card-top">
                <div>
                  <div style="font-weight:600;font-size:15px">${esc(p.name)}</div>
                  <div class="mono" style="font-size:11.5px;color:var(--muted)">${esc(p.plan_code)} · ${p.entitlement_type === 'lifetime' ? '终身买断' : p.duration_days + ' 天'}</div>
                </div>
                <span class="badge ${p.is_active ? 'b-green' : 'b-gray'}">${p.is_active ? '上架中' : '已下架'}</span>
              </div>
              <div class="tnum" style="font-size:26px;font-weight:700">${fmtMoney(p.price_cents, p.currency)}</div>
              <div style="font-size:12px;color:var(--text-2);min-height:36px">${(p.features || []).map((f) => `• ${esc(f)}`).join('<br>') || '暂未填写权益说明'}</div>
              <div style="display:flex;gap:8px;padding-top:8px;border-top:1px solid var(--border)">
                <button type="button" class="btn btn-soft btn-sm" data-toggle-plan="${esc(p.id)}" data-act="${p.is_active ? '0' : '1'}">${p.is_active ? '下架' : '上架'}</button>
                <button type="button" class="btn btn-danger btn-sm" data-del-plan="${esc(p.id)}">删除</button>
              </div>
            </div>
          `).join('')}</div>` : '<div class="empty">当前软件暂未配置会员套餐，点击右上角「+ 新建套餐」即可创建</div>'}
        </div>
      </div>

      <div class="card">
        <div class="toolbar">
          <div class="toolbar-l">
            <input id="licSearch" class="search-input" type="search" value="${esc(lic.q)}" placeholder="搜索卡密、兑换邮箱或批次备注..." />
            <div class="filter-pills" id="licStatusPills">
              ${[['all', '全部'], ['unused', '可用'], ['redeemed', '已兑换'], ['revoked', '已作废']].map(([k, l]) =>
                `<button type="button" class="fpill${lic.status === k ? ' active' : ''}" data-st="${k}">${l}</button>`
              ).join('')}
            </div>
          </div>
          <div class="toolbar-r">
            <button type="button" class="btn btn-soft btn-sm" id="btnExportLic">导出可用卡密 CSV</button>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>激活码</th><th>类型与套餐</th><th>面值 / 属性</th><th>批次备注</th><th>状态</th><th>兑换账号</th><th style="text-align:right">操作</th></tr>
            </thead>
            <tbody>
              ${lic.rows.length ? lic.rows.map((k) => `
                <tr>
                  <td class="mono" style="font-weight:600">${k.status === 'redeemed' ? esc(k.code.slice(0, 9) + '****' + k.code.slice(-4)) : esc(k.code)}</td>
                  <td>${esc(k.plan_name)} <span style="color:var(--muted)">(${k.entitlement_type === 'lifetime' ? '终身' : k.duration_days + '天'})</span></td>
                  <td class="tnum">${k.is_gift ? '<span class="badge b-purple">赠卡 ¥0</span>' : fmtMoney(k.price_cents, k.currency)}</td>
                  <td style="color:var(--muted)">${esc(k.batch_note || '—')}</td>
                  <td>${k.status === 'unused' ? '<span class="badge b-green">可用</span>' : k.status === 'redeemed' ? '<span class="badge b-purple">已兑换</span>' : '<span class="badge b-red">已作废</span>'}</td>
                  <td class="mono" style="font-size:12px;color:var(--muted)">${esc(k.redeemed_by_email || '—')}</td>
                  <td style="text-align:right;white-space:nowrap">
                    ${k.status === 'unused' ? `<button type="button" class="btn btn-soft btn-sm" data-copy-code="${esc(k.code)}">复制</button>` : ''}
                    ${k.status !== 'redeemed' ? `<button type="button" class="btn btn-soft btn-sm" data-rev-lic="${esc(k.id)}" data-next="${k.status === 'unused' ? 'revoked' : 'unused'}">${k.status === 'unused' ? '作废' : '恢复'}</button><button type="button" class="btn btn-danger btn-sm" data-del-lic="${esc(k.id)}">删</button>` : '<span style="font-size:11.5px;color:var(--muted)">财务凭证留存</span>'}
                  </td>
                </tr>
              `).join('') : '<tr><td colspan="7" class="empty">当前软件暂无卡密记录</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;

    bindInlineAppPicker(() => loadBilling());

    $('toggleAppBilling').addEventListener('change', async (e) => {
      try {
        await api(`/admin/apps/${encodeURIComponent(app.app_id)}`, { method: 'PUT', body: { billing_enabled: e.target.checked } });
        await loadDashboard();
        toast(e.target.checked ? `已为 ${app.app_name} 开启会员收费模式` : `已关闭 ${app.app_name} 新制卡与付费入口`, 'ok');
        renderBilling();
      } catch (err) { toast(err.message, 'err'); e.target.checked = !e.target.checked; }
    });

    $('btnNewPlan').addEventListener('click', openNewPlanModal);
    $('btnGenLicenses').addEventListener('click', openGenLicensesModal);
    $('btnDryRunRedeem').addEventListener('click', () => openRedeemModal(true));
    $('btnAdminRedeem').addEventListener('click', () => openRedeemModal(false));

    let t = null;
    $('licSearch').addEventListener('input', (e) => {
      clearTimeout(t);
      t = setTimeout(() => { state.licenses.q = e.target.value; loadBilling(); }, 250);
    });
    root.querySelectorAll('#licStatusPills .fpill').forEach((b) => {
      b.addEventListener('click', () => { state.licenses.status = b.dataset.st; loadBilling(); });
    });
    $('btnExportLic').addEventListener('click', () => {
      const exportRows = lic.rows.filter((k) => k.status === 'unused');
      downloadCsv(
        `unused-licenses-${app.app_id}-${new Date().toISOString().slice(0, 10)}.csv`,
        ['卡密', '软件', '套餐', '类型', '天数', '属性', '面值', '批次备注', '创建时间'],
        exportRows.map((k) => [k.code, app.app_name, k.plan_name, k.entitlement_type, k.duration_days, k.is_gift ? '赠卡' : '售卡', (k.price_cents / 100).toFixed(2), k.batch_note, fmtDate(k.created_at)])
      );
      toast(`已导出 ${exportRows.length} 张可用卡密 CSV`, 'ok');
    });

    root.querySelectorAll('[data-toggle-plan]').forEach((b) => {
      b.addEventListener('click', async () => {
        try { await api(`/admin/plans/${encodeURIComponent(b.dataset.togglePlan)}`, { method: 'PUT', body: { is_active: b.dataset.act === '1' } }); toast('套餐状态已更新', 'ok'); loadBilling(); }
        catch (err) { toast(err.message, 'err'); }
      });
    });
    root.querySelectorAll('[data-del-plan]').forEach((b) => {
      b.addEventListener('click', async () => {
        if (!confirm('确认删除此套餐？')) return;
        try { await api(`/admin/plans/${encodeURIComponent(b.dataset.delPlan)}`, { method: 'DELETE' }); toast('套餐已删除', 'ok'); loadBilling(); }
        catch (err) { toast(err.message, 'err'); }
      });
    });
    root.querySelectorAll('[data-copy-code]').forEach((b) => {
      b.addEventListener('click', () => { navigator.clipboard.writeText(b.dataset.copyCode); toast('已复制卡密', 'ok'); });
    });
    root.querySelectorAll('[data-rev-lic]').forEach((b) => {
      b.addEventListener('click', async () => {
        try { await api(`/admin/licenses/${encodeURIComponent(b.dataset.revLic)}`, { method: 'PATCH', body: { status: b.dataset.next } }); toast('卡密状态已更新', 'ok'); loadBilling(); }
        catch (err) { toast(err.message, 'err'); }
      });
    });
    root.querySelectorAll('[data-del-lic]').forEach((b) => {
      b.addEventListener('click', async () => {
        if (!confirm('确认删除这条未兑换卡密？')) return;
        try { await api(`/admin/licenses/${encodeURIComponent(b.dataset.delLic)}`, { method: 'DELETE' }); toast('已删除', 'ok'); loadBilling(); }
        catch (err) { toast(err.message, 'err'); }
      });
    });
  }

  function openNewPlanModal() {
    const cur = currentApp();
    openModal(`新建会员套餐 (${cur ? cur.app_name : ''})`, `
      <form id="planForm" class="form-stack">
        <div class="form-grid">
          <div class="field"><label>套餐编码 (英文，不可为 free)</label><input name="plan_code" required placeholder="如 pro_month / lifetime" /></div>
          <div class="field"><label>套餐名称</label><input name="name" required placeholder="如 月度会员" /></div>
        </div>
        <div class="form-grid">
          <div class="field"><label>权益类型</label><select name="entitlement_type" id="plType"><option value="timed">限时订阅</option><option value="lifetime">终身买断</option></select></div>
          <div class="field"><label>有效天数</label><input name="duration_days" id="plDays" type="number" min="1" value="30" required /></div>
        </div>
        <div class="form-grid">
          <div class="field"><label>售价</label><input name="price_yuan" type="number" step="0.01" min="0" value="19.90" required /></div>
          <div class="field"><label>币种</label><select name="currency"><option value="CNY">CNY (¥)</option><option value="USD">USD ($)</option></select></div>
        </div>
        <div class="field"><label>权益列表（每行一条）</label><textarea name="features" placeholder="解锁全部高级功能&#10;优先技术支持"></textarea></div>
        <button type="submit" class="btn btn-primary btn-full">创建套餐</button>
      </form>
    `, (box) => {
      const plType = box.querySelector('#plType');
      const plDays = box.querySelector('#plDays');
      plType.addEventListener('change', () => {
        const isLife = plType.value === 'lifetime';
        plDays.disabled = isLife;
        plDays.value = isLife ? '0' : '30';
      });
      box.querySelector('#planForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await api('/admin/plans', {
            method: 'POST',
            body: {
              app_id: cur.app_id,
              plan_code: fd.get('plan_code'),
              name: fd.get('name'),
              entitlement_type: plType.value,
              price_cents: Math.round(Number(fd.get('price_yuan')) * 100),
              currency: fd.get('currency'),
              duration_days: plType.value === 'lifetime' ? 0 : Number(plDays.value),
              features: String(fd.get('features') || '').split('\n').map((x) => x.trim()).filter(Boolean),
            },
          });
          closeModal();
          toast('套餐创建成功', 'ok');
          loadBilling();
        } catch (err) { toast(err.message, 'err'); }
      });
    });
  }

  function openGenLicensesModal() {
    const cur = currentApp();
    const activePlans = state.plans.filter((p) => p.is_active);
    openModal(`批量制卡 (${cur ? cur.app_name : ''})`, `
      <form id="licForm" class="form-stack">
        ${activePlans.length ? `
        <div class="field">
          <label>关联上架套餐（推荐，自动锁定定价与天数）</label>
          <select name="plan_id" id="licPlanId">
            <option value="">自定义参数</option>
            ${activePlans.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} · ${p.entitlement_type === 'lifetime' ? '终身' : p.duration_days + '天'} (${fmtMoney(p.price_cents, p.currency)})</option>`).join('')}
          </select>
        </div>` : ''}
        <div id="customPlanFields" class="form-stack">
          <div class="form-grid">
            <div class="field"><label>对应会员名称</label><input name="plan_name" value="专业月卡" /></div>
            <div class="field"><label>套餐等级编码</label><input name="plan_code" value="pro" /></div>
          </div>
          <div class="form-grid">
            <div class="field"><label>权益类型</label><select name="entitlement_type" id="lcType"><option value="timed">限时会员</option><option value="lifetime">终身买断</option></select></div>
            <div class="field"><label>有效天数</label><input name="duration_days" id="lcDays" type="number" min="1" value="30" /></div>
          </div>
          <div class="field"><label>售卡面值 (元)</label><input name="price_yuan" type="number" step="0.01" min="0" value="19.90" /></div>
        </div>
        <div class="toggle-row">
          <div><strong>设为「赠卡 / 福利卡」</strong><span>开启后用户兑换只加会员天数，记账实收 ¥0.00，不虚增营收</span></div>
          <label class="switch"><input name="is_gift" type="checkbox" /><span class="slider"></span></label>
        </div>
        <div class="toggle-row">
          <div><strong>兑换时按面值记为现金实收</strong><span>默认关闭（推荐）：售卡收款与用户兑卡解耦，避免重复计入现金营收</span></div>
          <label class="switch"><input name="book_revenue_on_redeem" type="checkbox" /><span class="slider"></span></label>
        </div>
        <div class="form-grid">
          <div class="field"><label>卡密前缀</label><input name="prefix" value="PRO" maxlength="6" /></div>
          <div class="field"><label>生成数量 (1~200 张)</label><input name="count" type="number" min="1" max="200" value="10" required /></div>
        </div>
        <div class="field"><label>批次备注</label><input name="batch_note" placeholder="如 小红书首发 / 群友福利" /></div>
        <button type="submit" class="btn btn-primary btn-full">立即批量制卡</button>
      </form>
    `, (box) => {
      const planSel = box.querySelector('#licPlanId');
      const customBox = box.querySelector('#customPlanFields');
      if (planSel) {
        planSel.addEventListener('change', () => { customBox.classList.toggle('hidden', Boolean(planSel.value)); });
      }
      const lcType = box.querySelector('#lcType');
      const lcDays = box.querySelector('#lcDays');
      lcType.addEventListener('change', () => {
        const isLife = lcType.value === 'lifetime';
        lcDays.disabled = isLife;
        lcDays.value = isLife ? '0' : '30';
      });
      box.querySelector('#licForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = e.target.querySelector('button[type="submit"]');
        if (btn.disabled) return;
        btn.disabled = true;
        const fd = new FormData(e.target);
        try {
          const res = await api('/admin/licenses/generate', {
            method: 'POST',
            body: {
              app_id: cur.app_id,
              plan_id: planSel ? planSel.value : '',
              prefix: fd.get('prefix'),
              plan_name: fd.get('plan_name'),
              plan_code: fd.get('plan_code'),
              entitlement_type: lcType.value,
              duration_days: lcType.value === 'lifetime' ? 0 : Number(lcDays.value),
              price_cents: Math.round(Number(fd.get('price_yuan')) * 100),
              is_gift: Boolean(fd.get('is_gift')),
              book_revenue_on_redeem: Boolean(fd.get('book_revenue_on_redeem')),
              count: Number(fd.get('count')),
              batch_note: fd.get('batch_note'),
            },
          });
          const codes = (res.licenses || []).map((x) => x.code);
          loadBilling();
          openModal(`成功生成 ${codes.length} 张卡密（请妥善保存）`, `
            <div class="form-stack">
              <div class="code-box">${esc(codes.join('\n'))}</div>
              <div style="display:flex;gap:8px">
                <button type="button" id="copyAllCodes" class="btn btn-primary" style="flex:1">一键复制全部卡密</button>
                <button type="button" id="closeCodes" class="btn btn-soft">完成</button>
              </div>
            </div>
          `, (b2) => {
            b2.querySelector('#copyAllCodes').addEventListener('click', () => {
              navigator.clipboard.writeText(codes.join('\n')).then(() => toast(`已复制 ${codes.length} 张卡密`, 'ok')).catch(() => toast('复制失败，请手动选中复制', 'err'));
            });
            b2.querySelector('#closeCodes').addEventListener('click', closeModal);
          });
        } catch (err) { toast(err.message, 'err'); if (document.body.contains(btn)) btn.disabled = false; }
      });
    });
  }

  function openRedeemModal(dryRun) {
    const cur = currentApp();
    const modalIdem = dryRun ? '' : makeIdemKey('adm_rdm');
    openModal(dryRun ? '🔍 只读预演核销（不消耗卡密、不写库）' : '⚡ 管理员代客核销（真实扣卡并记审计）', `
      <form id="redeemForm" class="form-stack">
        <div class="field"><label>目标软件</label><input value="${esc(cur.app_name)} (${esc(cur.app_id)})" disabled /></div>
        <div class="field"><label>已注册用户邮箱</label><input name="email" type="email" required placeholder="输入该软件下已注册的邮箱" /></div>
        <div class="field"><label>激活码 / 卡密</label><input name="code" class="mono" required placeholder="PRO-XXXX-XXXX-XXXX" /></div>
        <div id="redeemPreviewOut"></div>
        <button type="submit" class="btn ${dryRun ? 'btn-soft' : 'btn-blue'} btn-full">${dryRun ? '执行只读预演检查' : '确认真实代客核销'}</button>
      </form>
    `, (box) => {
      box.querySelector('#redeemForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = e.target.querySelector('button[type="submit"]');
        if (btn.disabled) return;
        const fd = new FormData(e.target);
        if (!dryRun && !confirm('将真实消耗该卡密并为用户开通会员，同时记录你的管理员代办审计，确认继续？')) return;
        btn.disabled = true;
        try {
          const data = await api(dryRun ? '/admin/licenses/preview-redeem' : '/admin/licenses/admin-redeem', {
            method: 'POST',
            headers: dryRun ? {} : { 'X-Idempotency-Key': modalIdem },
            body: { app_id: cur.app_id, email: fd.get('email'), code: fd.get('code'), idempotency_key: modalIdem },
          });
          if (dryRun) {
            box.querySelector('#redeemPreviewOut').innerHTML = `<div class="announce-preview">
              <strong>预演通过（数据库未做任何修改）</strong>
              <div style="font-size:12px;margin-top:4px;color:var(--text-2)">
                卡密：${esc(data.code_masked || data.code)} · ${esc(data.plan_name)} (${data.is_gift ? '赠卡 ¥0' : data.cash_revenue_cents > 0 ? '实收 ' + fmtMoney(data.cash_revenue_cents) : '履约不重复记现金'})<br>
                原状态：${esc(data.before?.type)} / ${fmtDate(data.before?.expiresAt)}<br>
                核销后：<strong>${esc(data.after?.type)}</strong> / <strong>${data.after?.type === 'lifetime' ? '永久有效' : fmtDate(data.after?.expiresAt)}</strong>
              </div>
            </div>`;
            if (document.body.contains(btn)) btn.disabled = false;
          } else {
            closeModal();
            toast(data.message || '代客核销成功', 'ok');
            loadBilling();
          }
        } catch (err) { toast(err.message, 'err'); if (document.body.contains(btn)) btn.disabled = false; }
      });
    });
  }

  async function loadOrders() {
    const seq = ++state.reqSeq;
    const res = await api(`/admin/orders?app_id=${encodeURIComponent(state.appFilter)}&q=${encodeURIComponent(state.orders.q)}`);
    if (seq !== state.reqSeq || state.tab !== 'orders') return;
    state.orders.rows = res.orders || [];
    state.orders.revenueByCurrency = res.revenue_by_currency || {};
    state.orders.totalPaidCashCents = res.total_paid_cash_cents || 0;
    state.orders.refundedCount = res.refunded_orders_count || 0;
    state.orders.totalCount = res.total_count || 0;
    state.orders.truncated = Boolean(res.truncated);
    renderOrders();
  }

  function renderOrders() {
    const rows = state.orders.rows;
    const channelLabel = { license_key: '售卡入账', prepaid_key: '卡密履约', gift_key: '赠卡兑换', manual_grant: '人工赠送', wechat: '微信收款', alipay: '支付宝', stripe: 'Stripe' };
    const root = $('viewRoot');

    root.innerHTML = `
      <div class="section-head">
        <div>
          <h2>订单与收款流水</h2>
          <p>严格区分现金实收凭证与卡密履约，全量按币种数据库聚合，支持按源重算退款冲正</p>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-soft btn-sm" id="btnExportOrders">导出对账 CSV</button>
          <button type="button" class="btn btn-primary btn-sm" id="btnNewOrder">+ 人工录单并开通会员</button>
        </div>
      </div>

      ${state.orders.truncated ? '<div class="alert alert-err">当前列表仅展示最近 500 笔明细，上方实收与总笔数为数据库全量汇总。</div>' : ''}

      <div class="grid-eq-3">
        <div class="kpi-card"><div class="kpi-top"><span>全量现金实收（按币种分列）</span></div><div class="kpi-val tnum">${fmtCurrencyMap(state.orders.revenueByCurrency)}</div><div class="kpi-foot"><span class="badge b-green">不含赠卡、履约与已退款</span></div></div>
        <div class="kpi-card"><div class="kpi-top"><span>全量订单笔数</span></div><div class="kpi-val tnum">${state.orders.totalCount}</div><div class="kpi-foot"><span class="badge b-blue">当前展示 ${rows.length} 笔</span></div></div>
        <div class="kpi-card"><div class="kpi-top"><span>已登记退款</span></div><div class="kpi-val tnum">${state.orders.refundedCount}</div><div class="kpi-foot"><span class="badge b-gray">笔</span></div></div>
      </div>

      <div class="card">
        <div class="toolbar">
          <div class="toolbar-l">
            <input id="ordSearch" class="search-input" type="search" value="${esc(state.orders.q)}" placeholder="搜索订单号、用户邮箱或外部流水号..." />
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>订单号</th><th>软件</th><th>用户邮箱</th><th>套餐</th><th>实收金额</th><th>渠道 / 凭证</th><th>状态</th><th>时间</th><th style="text-align:right">操作</th></tr>
            </thead>
            <tbody>
              ${rows.length ? rows.map((o) => `
                <tr>
                  <td class="mono" style="font-size:12px">${esc(o.order_no)}</td>
                  <td><span class="badge b-blue">${esc(appNameOf(o.app_id))}</span></td>
                  <td class="mono" style="font-size:12px">${esc(o.user_email)}</td>
                  <td>${esc(o.plan_name)}</td>
                  <td class="tnum" style="font-weight:600">${o.is_gift ? '<span class="badge b-purple">赠卡 ¥0</span>' : fmtMoney(o.amount_cents, o.currency)}</td>
                  <td><span class="badge b-gray">${esc(channelLabel[o.channel] || o.channel)}</span>${o.external_ref ? `<div class="mono" style="font-size:11px;color:var(--muted)">${esc(o.external_ref)}</div>` : ''}</td>
                  <td>${
                    o.status === 'paid'
                      ? '<span class="badge b-green">已入账</span>'
                      : o.status === 'refunded'
                      ? `<span class="badge b-red">已退款${o.reversed_entitlement ? ' · 已扣回' : ''}</span>`
                      : o.status === 'pending'
                      ? '<span class="badge b-amber">待支付</span>'
                      : '<span class="badge b-gray">已取消</span>'
                  }</td>
                  <td class="tnum" style="color:var(--muted)">${fmtDate(o.created_at)}</td>
                  <td style="text-align:right">
                    ${o.status === 'paid' ? `<button type="button" class="btn btn-soft btn-sm" data-refund-id="${esc(o.id)}" data-refund-no="${esc(o.order_no)}" data-refund-days="${o.entitlement_days || 0}">登记退款</button>` : '<span style="font-size:11.5px;color:var(--muted)">已完结</span>'}
                  </td>
                </tr>
              `).join('') : '<tr><td colspan="9" class="empty">暂无订单流水</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;

    let t = null;
    $('ordSearch').addEventListener('input', (e) => {
      clearTimeout(t);
      t = setTimeout(() => { state.orders.q = e.target.value; loadOrders(); }, 250);
    });
    $('btnExportOrders').addEventListener('click', () => {
      downloadCsv(
        `orders-${new Date().toISOString().slice(0, 10)}.csv`,
        ['订单号', '软件', '用户邮箱', '套餐', '实收金额', '币种', '是否赠卡', '渠道', '外部凭证号', '状态', '是否扣回权益', '备注', '时间'],
        rows.map((o) => [o.order_no, appNameOf(o.app_id), o.user_email, o.plan_name, (o.amount_cents / 100).toFixed(2), o.currency || 'CNY', o.is_gift ? '是' : '否', o.channel, o.external_ref || '', o.status, o.reversed_entitlement ? '是' : '否', o.note, fmtDate(o.created_at)])
      );
      toast('已导出财务对账 CSV（不含明文卡密）', 'ok');
    });
    $('btnNewOrder').addEventListener('click', openNewOrderModal);
    root.querySelectorAll('[data-refund-id]').forEach((b) => {
      b.addEventListener('click', () => openRefundModal(b.dataset.refundId, b.dataset.refundNo, Number(b.dataset.refundDays)));
    });
  }

  function openRefundModal(orderId, orderNo, entDays) {
    openModal(`登记线下退款 · ${orderNo}`, `
      <form id="refundForm" class="form-stack">
        <div style="font-size:12.5px;color:var(--muted)">此操作仅做财务登记与会员权益冲正，实际资金请先在微信/支付宝渠道退回给用户。</div>
        <div class="toggle-row">
          <div><strong>同步按源重算并扣回本单权益</strong><span>${entDays > 0 ? `勾选后将核对账户流水并重算扣回本单（${entDays} 天）；若已过期或被终身覆盖则保留其他有效权益，若存在历史差额将中止并提示人工复核` : '勾选后将按源重算并撤销本单终身权益，保留之前仍有效的其他订单权益'}</span></div>
          <label class="switch"><input name="reverse_entitlement" type="checkbox" checked /><span class="slider"></span></label>
        </div>
        <div class="field"><label>退款原因</label><input name="reason" required placeholder="如 用户申请 7 天无理由退款" /></div>
        <button type="submit" class="btn btn-danger btn-full">确认登记退款</button>
      </form>
    `, (box) => {
      box.querySelector('#refundForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = e.target.querySelector('button[type="submit"]');
        if (btn.disabled) return;
        btn.disabled = true;
        const fd = new FormData(e.target);
        try {
          const out = await api(`/admin/orders/${encodeURIComponent(orderId)}/refund`, {
            method: 'POST',
            body: { reverse_entitlement: Boolean(fd.get('reverse_entitlement')), reason: fd.get('reason') },
          });
          closeModal();
          const desc = out.reversal_status === 'reversed' ? '退款已登记并完成按源冲正' : out.reversal_status === 'no_change' ? '退款已登记（原单已过期或被覆盖，其他有效权益已完整保留）' : '退款已登记';
          toast(desc, 'ok');
          loadOrders();
        } catch (err) { toast(err.message, 'err'); if (document.body.contains(btn)) btn.disabled = false; }
      });
    });
  }

  function openNewOrderModal() {
    const cur = currentApp();
    const modalIdem = makeIdemKey('ord');
    const activeApps = state.apps.filter((a) => !a.is_archived);
    const listApps = activeApps.length ? activeApps : state.apps;
    openModal('人工录单并原子开通会员', `
      <form id="ordForm" class="form-stack">
        <div class="form-grid">
          <div class="field"><label>所属软件</label><select name="app_id" id="ordApp">${listApps.map((a) => `<option value="${esc(a.app_id)}"${cur && a.app_id === cur.app_id ? ' selected' : ''}>${esc(a.app_name)}</option>`).join('')}</select></div>
          <div class="field"><label>收款渠道</label><select name="channel" id="ordChannel"><option value="wechat">微信线下收款</option><option value="alipay">支付宝线下收款</option><option value="stripe">Stripe</option><option value="manual_grant">人工赠送（¥0）</option></select></div>
        </div>
        <div class="field"><label>已注册用户邮箱 *</label><input name="user_email" type="email" required placeholder="必须是该软件下已注册邮箱" /></div>
        <div class="form-grid">
          <div class="field"><label>权益类型</label><select name="entitlement_type" id="ordType"><option value="timed">限时会员</option><option value="lifetime">终身买断</option></select></div>
          <div class="field"><label>会员档位编码</label><input name="plan_code" id="ordTier" class="mono" value="pro" required placeholder="如 pro / basic / team" /></div>
        </div>
        <div class="form-grid">
          <div class="field"><label>增加天数</label><input name="grant_days" id="ordDays" type="number" min="1" value="365" required /></div>
          <div class="field"><label>套餐名称</label><input name="plan_name" value="年度会员" required /></div>
        </div>
        <div class="form-grid">
          <div class="field"><label>实收金额 / 币种</label><div style="display:flex;gap:6px"><input name="amount_yuan" id="ordAmt" type="number" step="0.01" min="0" value="99" required style="flex:1" /><select name="currency" style="width:82px"><option value="CNY">CNY</option><option value="USD">USD</option></select></div></div>
          <div class="field"><label>完整外部支付流水号 *（实收必填，同渠道唯一防重）</label><input name="external_ref" id="ordExtRef" class="mono" minlength="6" required placeholder="填写完整微信/支付宝/Stripe 交易单号" /></div>
        </div>
        <div class="field"><label>备注（如与套餐标价不同须填写授权折扣原因）</label><input name="note" placeholder="可选" /></div>
        <button type="submit" class="btn btn-primary btn-full">确认原子录单并开通</button>
      </form>
    `, (box) => {
      const ordType = box.querySelector('#ordType');
      const ordTier = box.querySelector('#ordTier');
      const ordDays = box.querySelector('#ordDays');
      const ordChannel = box.querySelector('#ordChannel');
      const ordAmt = box.querySelector('#ordAmt');
      const ordExtRef = box.querySelector('#ordExtRef');
      const syncReceiptReq = () => {
        const isGrant = ordChannel.value === 'manual_grant';
        if (isGrant) ordAmt.value = '0';
        const needRef = !isGrant && Number(ordAmt.value) > 0;
        ordExtRef.required = needRef;
        ordExtRef.minLength = needRef ? 6 : 0;
      };
      ordType.addEventListener('change', () => {
        const isLife = ordType.value === 'lifetime';
        ordDays.disabled = isLife;
        ordDays.value = isLife ? '0' : '365';
        ordTier.disabled = isLife;
        ordTier.value = isLife ? 'lifetime' : 'pro';
      });
      ordChannel.addEventListener('change', syncReceiptReq);
      ordAmt.addEventListener('input', syncReceiptReq);
      syncReceiptReq();
      box.querySelector('#ordForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = e.target.querySelector('button[type="submit"]');
        if (btn.disabled) return;
        btn.disabled = true;
        const fd = new FormData(e.target);
        try {
          await api('/admin/orders', {
            method: 'POST',
            headers: { 'X-Idempotency-Key': modalIdem },
            body: {
              app_id: fd.get('app_id'),
              channel: fd.get('channel'),
              user_email: fd.get('user_email'),
              plan_name: fd.get('plan_name'),
              plan_code: ordType.value === 'lifetime' ? 'lifetime' : (String(ordTier.value || 'pro').trim().toLowerCase() || 'pro'),
              entitlement_type: ordType.value,
              currency: fd.get('currency') || 'CNY',
              amount_cents: Math.round(Number(fd.get('amount_yuan')) * 100),
              grant_days: ordType.value === 'lifetime' ? 0 : Number(ordDays.value),
              external_ref: fd.get('external_ref'),
              note: fd.get('note'),
              idempotency_key: modalIdem,
            },
          });
          closeModal();
          toast('录单成功，用户会员已在同一事务内延长', 'ok');
          loadOrders();
        } catch (err) { toast(err.message, 'err'); if (document.body.contains(btn)) btn.disabled = false; }
      });
    });
  }

  function renderApps() {
    const app = currentApp();
    const root = $('viewRoot');
    root.innerHTML = `
      <div class="section-head">
        <div>
          <h2>应用矩阵与版本发布</h2>
          <p>统一管理旗下产品，支持归档保护（已有用户/订单的应用禁止物理误删）</p>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-primary btn-sm" id="btnAddApp2">+ 接入新软件</button>
        </div>
      </div>

      <div class="grid-eq-3">
        ${state.apps.map((a) => `
          <div class="app-card${app && a.app_id === app.app_id ? ' selected' : ''}" data-pick-app="${esc(a.app_id)}">
            <div class="app-card-top">
              <div>
                <div style="font-weight:600;font-size:15px">${esc(a.app_name)}</div>
                <div class="mono" style="font-size:11.5px;color:var(--muted)">${esc(a.app_id)}</div>
              </div>
              <span class="badge b-blue mono">v${esc(a.latest_version)}</span>
            </div>
            <div style="font-size:12px;color:var(--muted)">${esc(a.brand_subtitle || '暂无副标题')}</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              ${a.is_archived ? '<span class="badge b-red">已归档</span>' : ''}
              <span class="badge ${a.billing_enabled ? 'b-purple' : 'b-green'}">${a.billing_enabled ? '会员收费制' : '开源免费'}</span>
              <span class="badge ${a.email_ready ? 'b-green' : 'b-amber'}">${a.email_ready ? '发信就绪' : '待配发信'}</span>
            </div>
          </div>
        `).join('')}
      </div>

      ${app ? `
      <div class="card">
        <div class="card-head">
          <div><h3>编辑「${esc(app.app_name)}」配置与版本发布</h3><p>保存后官网与桌面端「检查更新」优先以此版本清单为准</p></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" id="btnSyncGh" class="btn btn-soft btn-sm">⚡ 从 GitHub 同步最新版</button>
            ${app.app_id !== 'cleankeeper' ? `<button type="button" id="btnArchiveApp" class="btn btn-soft btn-sm">${app.is_archived ? '取消归档' : '归档此应用'}</button>` : ''}
          </div>
        </div>
        <div class="card-body">
          <form id="appEditForm" class="form-stack">
            <div class="form-grid">
              <div class="field"><label>软件名称</label><input name="app_name" value="${esc(app.app_name)}" required /></div>
              <div class="field"><label>品牌副标题</label><input name="brand_subtitle" value="${esc(app.brand_subtitle)}" /></div>
              <div class="field"><label>图标 URL（仅限 https://）</label><input name="app_icon_url" value="${esc(app.app_icon_url)}" placeholder="https://.../logo.png" /></div>
              <div class="field"><label>GitHub 仓库 (owner/repo)</label><input name="github_repo" class="mono" value="${esc(app.github_repo)}" placeholder="WX9988/CleanKeeper" /></div>
              <div class="field"><label>最新版本号</label><input name="latest_version" class="mono" value="${esc(app.latest_version)}" placeholder="1.0.0" /></div>
              <div class="field"><label>Windows 安装包直链 (.exe)</label><input name="win_download_url" value="${esc(app.win_download_url)}" /></div>
              <div class="field span-2"><label>macOS 安装包直链 (.dmg)</label><input name="mac_download_url" value="${esc(app.mac_download_url)}" /></div>
              <div class="field span-2"><label>版本更新日志</label><textarea name="release_notes">${esc(app.release_notes)}</textarea></div>
            </div>
            <div style="display:flex;justify-content:flex-end">
              <button type="submit" class="btn btn-primary">保存软件与版本配置</button>
            </div>
          </form>
        </div>
      </div>` : ''}
    `;

    $('btnAddApp2').addEventListener('click', openCreateAppModal);
    root.querySelectorAll('[data-pick-app]').forEach((c) => {
      c.addEventListener('click', () => { setSelectedApp(c.dataset.pickApp, false); renderApps(); });
    });

    if (app && $('btnSyncGh')) {
      $('btnSyncGh').addEventListener('click', async () => {
        const targetId = app.app_id;
        const repo = root.querySelector('[name="github_repo"]').value.trim();
        if (!repo) return toast('请先填写 GitHub 仓库（如 WX9988/CleanKeeper）', 'err');
        try {
          const r = await fetch(`https://api.github.com/repos/${repo}/releases/latest`);
          if (!r.ok) throw new Error('未找到公开发布的 Release');
          const rel = await r.json();
          if (state.tab !== 'apps' || currentApp()?.app_id !== targetId) return;
          const assets = Array.isArray(rel.assets) ? rel.assets : [];
          const win = assets.find((x) => /\.exe$/i.test(x.name) && /setup/i.test(x.name)) || assets.find((x) => /\.exe$/i.test(x.name));
          const mac = assets.find((x) => /\.dmg$/i.test(x.name)) || assets.find((x) => /\.zip$/i.test(x.name) && /mac|darwin/i.test(x.name));
          root.querySelector('[name="latest_version"]').value = String(rel.tag_name || '').replace(/^v/i, '');
          if (win) root.querySelector('[name="win_download_url"]').value = win.browser_download_url;
          if (mac) root.querySelector('[name="mac_download_url"]').value = mac.browser_download_url;
          if (rel.body) root.querySelector('[name="release_notes"]').value = rel.body;
          toast(`已同步 ${rel.tag_name}，点击「保存」生效`, 'ok');
        } catch (err) { toast(err.message, 'err'); }
      });
    }

    if (app && $('btnArchiveApp')) {
      $('btnArchiveApp').addEventListener('click', async () => {
        try {
          await api(`/admin/apps/${encodeURIComponent(app.app_id)}`, { method: 'PUT', body: { is_archived: !app.is_archived } });
          await loadDashboard();
          toast(app.is_archived ? '已取消归档' : '已安全归档（保留全部用户与订单数据）', 'ok');
          renderApps();
        } catch (err) { toast(err.message, 'err'); }
      });
    }

    if (app && $('appEditForm')) {
      $('appEditForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await api(`/admin/apps/${encodeURIComponent(app.app_id)}`, { method: 'PUT', body: Object.fromEntries(fd.entries()) });
          await loadDashboard();
          toast('软件配置已保存', 'ok');
          renderApps();
        } catch (err) { toast(err.message, 'err'); }
      });
    }
  }

  function openCreateAppModal() {
    openModal('接入一款新软件到统一中台', `
      <form id="createAppForm" class="form-stack">
        <div class="form-grid">
          <div class="field"><label>软件唯一 ID (2~32位小写英文/数字) *</label><input name="app_id" class="mono" required placeholder="如 ai_writer" /></div>
          <div class="field"><label>软件品牌名称 *</label><input name="app_name" required placeholder="如 妙笔 AI 写作" /></div>
        </div>
        <div class="field"><label>品牌副标题</label><input name="brand_subtitle" placeholder="如 智能创作助手" /></div>
        <div class="field"><label>GitHub 仓库（可选）</label><input name="github_repo" class="mono" placeholder="WX9988/MyNewApp" /></div>
        <div class="toggle-row">
          <div><strong>启用会员收费模式</strong><span>新软件若计划收会员费 / 卖激活码可开启</span></div>
          <label class="switch"><input name="billing_enabled" type="checkbox" /><span class="slider"></span></label>
        </div>
        <button type="submit" class="btn btn-primary btn-full">确认接入新软件</button>
      </form>
    `, (box) => {
      box.querySelector('#createAppForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          const res = await api('/admin/apps', {
            method: 'POST',
            body: {
              app_id: fd.get('app_id'),
              app_name: fd.get('app_name'),
              brand_subtitle: fd.get('brand_subtitle'),
              github_repo: fd.get('github_repo'),
              billing_enabled: Boolean(fd.get('billing_enabled')),
            },
          });
          closeModal();
          await loadDashboard();
          if (res.app?.app_id) setSelectedApp(res.app.app_id, false);
          toast('新软件接入成功！可在「全局与接入台」一键复制接入规范', 'ok');
          refreshCurrentView();
        } catch (err) { toast(err.message, 'err'); }
      });
    });
  }

  function renderEmailStudio() {
    const app = currentApp();
    if (!app) return renderEmptyNoApps();
    state.emailDirty = false;
    const isReset = state.emailPurpose === 'reset';
    const isLogin = state.emailPurpose === 'login';
    const curSubject = isReset
      ? (app.reset_subject || `[${app.app_name}] 重置登录密码验证`)
      : isLogin
      ? (app.login_subject || `[${app.app_name}] 邮箱登录安全验证`)
      : (app.signup_subject || `[${app.app_name}] 邮箱安全验证`);
    const curHtml = (isReset ? app.reset_html : isLogin ? app.login_html : app.signup_html) || buildDefaultEmailTemplate(app, state.emailPurpose);
    const root = $('viewRoot');

    root.innerHTML = `
      <div class="section-head">
        <div>
          <h2>邮件发信与可视化模板工坊</h2>
          <p>严格零权限沙箱预览 · 标题默认不暴露明文验证码防锁屏偷窥</p>
        </div>
        <div class="head-actions">${renderAppSelectorBar()}</div>
      </div>

      <div class="card">
        <div class="card-head">
          <div><h3>发信通道配置 (${esc(app.app_name)})</h3><p>留空独立 Key 时自动继承全局默认 Resend 发信通道</p></div>
          <div style="display:flex;gap:8px;align-items:center">
            <span class="badge ${app.email_ready ? 'b-green' : 'b-amber'}">${app.email_ready ? '● 发信通道就绪' : '○ 尚未配置'}</span>
            ${app.has_custom_resend_key ? '<button type="button" id="btnClearKey" class="btn btn-danger btn-sm">清除独立 Key</button>' : ''}
          </div>
        </div>
        <div class="card-body">
          <div class="form-grid">
            <div class="field"><label>发件人显示名称</label><input id="emSenderName" value="${esc(app.sender_name)}" /></div>
            <div class="field"><label>发件邮箱（留空继承全局默认）</label><input id="emSenderEmail" value="${esc(app.sender_email)}" placeholder="onboarding@resend.dev 或 noreply@yourdomain.com" /></div>
            <div class="field span-2">
              <label>独立 Resend API Key（当前：${esc(app.resend_api_key_masked || '继承全局默认')}）</label>
              <input id="emResendKey" type="password" placeholder="如需为该软件单独使用另一把密钥再填写，否则留空" />
            </div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div class="filter-pills" id="emPurposePills">
            <button type="button" class="fpill${state.emailPurpose === 'signup' ? ' active' : ''}" data-p="signup">注册验证码模板</button>
            <button type="button" class="fpill${state.emailPurpose === 'login' ? ' active' : ''}" data-p="login">验证码登录模板</button>
            <button type="button" class="fpill${state.emailPurpose === 'reset' ? ' active' : ''}" data-p="reset">重置密码模板</button>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <div class="seg" id="emDevSeg">
              <button type="button" data-d="desktop"${state.emailDevice === 'desktop' ? ' class="active"' : ''}>桌面预览</button>
              <button type="button" data-d="mobile"${state.emailDevice === 'mobile' ? ' class="active"' : ''}>手机预览</button>
            </div>
            <button type="button" id="btnResetTpl" class="btn btn-soft btn-sm">套用苹果风默认模板</button>
            <button type="button" id="btnSaveEmail" class="btn btn-primary btn-sm">保存发信与模板</button>
          </div>
        </div>
        <div class="card-body">
          <div class="email-split">
            <div class="form-stack">
              <div class="field">
                <label>邮件标题（建议不含 {{CODE}} 以防手机锁屏泄露验证码）</label>
                <input id="emSubject" value="${esc(curSubject)}" />
              </div>
              <div class="field">
                <label>HTML 模板源码（支持 {{CODE}} / {{APP_NAME}}）</label>
                <textarea id="emHtml" class="mono" style="min-height:430px;font-size:12px">${esc(curHtml)}</textarea>
              </div>
            </div>
            <div class="form-stack">
              <div style="font-size:12px;color:var(--muted)">零权限沙箱实时预览（样例码 <strong class="mono">849206</strong>）</div>
              <div class="preview-frame-wrap">
                <iframe id="emFrame" class="preview-frame${state.emailDevice === 'mobile' ? ' mobile' : ''}" sandbox=""></iframe>
              </div>
              <div style="display:flex;gap:8px">
                <input id="emTestTo" class="search-input" style="flex:1;min-width:0" value="${esc(state.adminEmail)}" placeholder="输入收件邮箱实弹试发当前模板..." />
                <button type="button" id="btnSendTest" class="btn btn-blue btn-sm">试发当前模板</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    bindInlineAppPicker(() => renderEmailStudio());

    const updatePreview = () => {
      const html = $('emHtml').value
        .replace(/\{\{\s*(CODE|\.Token)\s*\}\}/g, () => '849206')
        .replace(/\{\{\s*APP_NAME\s*\}\}/g, () => esc(app.app_name));
      $('emFrame').srcdoc = html;
    };
    updatePreview();
    ['emHtml', 'emSubject', 'emSenderName', 'emSenderEmail'].forEach((id) => {
      $(id).addEventListener('input', () => { state.emailDirty = true; if (id === 'emHtml') updatePreview(); });
    });

    if ($('btnClearKey')) {
      $('btnClearKey').addEventListener('click', async () => {
        if (!confirm('确认清除该软件独立的 Resend Key 并恢复继承全局默认通道？')) return;
        try {
          await api(`/admin/apps/${encodeURIComponent(app.app_id)}`, { method: 'PUT', body: { clear_resend_api_key: true } });
          await loadDashboard();
          toast('已清除独立密钥，现继承全局默认通道', 'ok');
          renderEmailStudio();
        } catch (err) { toast(err.message, 'err'); }
      });
    }

    root.querySelectorAll('#emPurposePills .fpill').forEach((b) => {
      b.addEventListener('click', () => {
        if (!confirmLeaveEmailDraft()) return;
        state.emailPurpose = b.dataset.p;
        renderEmailStudio();
      });
    });
    root.querySelectorAll('#emDevSeg button').forEach((b) => {
      b.addEventListener('click', () => {
        state.emailDevice = b.dataset.d;
        $('emFrame').classList.toggle('mobile', state.emailDevice === 'mobile');
        root.querySelectorAll('#emDevSeg button').forEach((x) => x.classList.toggle('active', x === b));
      });
    });

    $('btnResetTpl').addEventListener('click', () => {
      $('emHtml').value = buildDefaultEmailTemplate(app, state.emailPurpose);
      state.emailDirty = true;
      updatePreview();
      toast('已载入高定苹果风模板，点击「保存」生效');
    });

    $('btnSaveEmail').addEventListener('click', async () => {
      const payload = {
        sender_name: $('emSenderName').value.trim(),
        sender_email: $('emSenderEmail').value.trim(),
        resend_api_key: $('emResendKey').value.trim(),
      };
      if (isReset) { payload.reset_subject = $('emSubject').value; payload.reset_html = $('emHtml').value; }
      else if (isLogin) { payload.login_subject = $('emSubject').value; payload.login_html = $('emHtml').value; }
      else { payload.signup_subject = $('emSubject').value; payload.signup_html = $('emHtml').value; }
      try {
        await api(`/admin/apps/${encodeURIComponent(app.app_id)}`, { method: 'PUT', body: payload });
        state.emailDirty = false;
        await loadDashboard();
        toast('发信配置与模板已保存', 'ok');
        renderEmailStudio();
      } catch (err) { toast(err.message, 'err'); }
    });

    $('btnSendTest').addEventListener('click', async () => {
      const btn = $('btnSendTest');
      const to = $('emTestTo').value.trim();
      if (!to) return toast('请填写测试收件邮箱', 'err');
      btn.disabled = true;
      try {
        await api('/admin/test-email', {
          method: 'POST',
          body: { app_id: app.app_id, to_email: to, purpose: state.emailPurpose, preview_subject: $('emSubject').value, preview_html: $('emHtml').value },
        });
        toast('测试邮件已发送至 ' + to, 'ok');
      } catch (err) { toast(err.message, 'err'); }
      finally { if (document.body.contains(btn)) btn.disabled = false; }
    });
  }

  function renderCommunity() {
    const app = currentApp();
    if (!app) return renderEmptyNoApps();
    const root = $('viewRoot');
    root.innerHTML = `
      <div class="section-head">
        <div>
          <h2>社群二维码与热更新公告</h2>
          <p>保存后所有客户端下次启动及官网公告栏将立即热生效</p>
        </div>
        <div class="head-actions">${renderAppSelectorBar()}</div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-head"><h3>运营配置 (${esc(app.app_name)})</h3></div>
          <div class="card-body">
            <form id="commForm" class="form-stack">
              <div class="field"><label>社群标题</label><input id="cmTitle" value="${esc(app.community_title)}" /></div>
              <div class="field"><label>社群标语</label><input id="cmSlogan" value="${esc(app.community_slogan)}" /></div>
              <div class="field"><label>社群二维码图片 URL（清空则隐藏自定义二维码）</label><input id="cmQr" value="${esc(app.community_qr_url)}" placeholder="https://.../community-qr.png" /></div>
              <div class="divider"></div>
              <div class="toggle-row">
                <div><strong>启用实时公告</strong><span>开启后客户端顶部与官网公告栏将显示此通知</span></div>
                <label class="switch"><input id="cmAnnOn" type="checkbox"${app.announcement_enabled ? ' checked' : ''} /><span class="slider"></span></label>
              </div>
              <div class="field"><label>公告标题</label><input id="cmAnnTitle" value="${esc(app.announcement_title)}" placeholder="如 v1.1.0 重要更新通知" /></div>
              <div class="field"><label>公告内容</label><textarea id="cmAnnBody" placeholder="公告正文内容">${esc(app.announcement_body)}</textarea></div>
              <button type="submit" class="btn btn-primary">保存并全网热生效</button>
            </form>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3>客户端实时弹窗预览</h3></div>
          <div class="card-body">
            <div class="client-preview">
              <div id="pvAnnBox" class="announce-preview${app.announcement_enabled ? '' : ' hidden'}">
                <strong id="pvAnnTitle" style="font-size:13px">${esc(app.announcement_title || '公告标题')}</strong>
                <div id="pvAnnBody" style="font-size:12px;color:var(--text-2);margin-top:3px">${esc(app.announcement_body || '公告内容预览')}</div>
              </div>
              <strong id="pvTitle" style="font-size:16px">${esc(app.community_title || 'AI 资源交流社群')}</strong>
              <span id="pvSlogan" style="font-size:12.5px;color:var(--muted)">${esc(app.community_slogan || '一起迈向无限可能的 AI 时代')}</span>
              <img id="pvQr" src="${esc(app.community_qr_url || '')}" alt="QR Preview" class="${app.community_qr_url ? '' : 'hidden'}" />
              <div id="pvQrEmpty" class="${app.community_qr_url ? 'hidden' : ''}" style="font-size:12px;color:var(--muted);padding:24px;border:1px dashed var(--border-strong);border-radius:12px">未设置自定义二维码（客户端使用内置默认图）</div>
            </div>
          </div>
        </div>
      </div>
    `;

    bindInlineAppPicker(() => renderCommunity());

    const syncPv = () => {
      $('pvTitle').textContent = $('cmTitle').value || '交流社群';
      $('pvSlogan').textContent = $('cmSlogan').value || '';
      const qv = $('cmQr').value.trim();
      if (qv) { $('pvQr').src = qv; $('pvQr').classList.remove('hidden'); $('pvQrEmpty').classList.add('hidden'); }
      else { $('pvQr').removeAttribute('src'); $('pvQr').classList.add('hidden'); $('pvQrEmpty').classList.remove('hidden'); }
      $('pvAnnBox').classList.toggle('hidden', !$('cmAnnOn').checked);
      $('pvAnnTitle').textContent = $('cmAnnTitle').value || '公告标题';
      $('pvAnnBody').textContent = $('cmAnnBody').value || '';
    };
    ['cmTitle', 'cmSlogan', 'cmQr', 'cmAnnTitle', 'cmAnnBody'].forEach((id) => $(id).addEventListener('input', syncPv));
    $('cmAnnOn').addEventListener('change', syncPv);

    $('commForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api(`/admin/apps/${encodeURIComponent(app.app_id)}`, {
          method: 'PUT',
          body: {
            community_title: $('cmTitle').value.trim(),
            community_slogan: $('cmSlogan').value.trim(),
            community_qr_url: $('cmQr').value.trim(),
            announcement_enabled: $('cmAnnOn').checked,
            announcement_title: $('cmAnnTitle').value.trim(),
            announcement_body: $('cmAnnBody').value.trim(),
          },
        });
        await loadDashboard();
        toast('社群与公告配置已热更新', 'ok');
      } catch (err) { toast(err.message, 'err'); }
    });
  }

  async function loadFeedback() {
    const seq = ++state.reqSeq;
    const fb = state.feedback;
    const res = await api(
      `/admin/feedback?app_id=${encodeURIComponent(state.appFilter)}&status=${encodeURIComponent(fb.status)}&q=${encodeURIComponent(fb.q)}`
    );
    if (seq !== state.reqSeq || state.tab !== 'feedback') return;
    fb.rows = res.feedbacks || [];
    fb.total = Number(res.total) || fb.rows.length;
    renderFeedback();
  }

  function renderFeedback() {
    const fb = state.feedback;
    const root = $('viewRoot');
    const catMap = {
      bug: { label: 'Bug 反馈', cls: 'b-red' },
      feature: { label: '功能建议', cls: 'b-blue' },
      compat: { label: '节点兼容', cls: 'b-purple' },
      other: { label: '其他反馈', cls: 'b-gray' },
    };
    const stMap = {
      open: { label: '待处理', cls: 'b-amber' },
      reviewing: { label: '处理中', cls: 'b-blue' },
      resolved: { label: '已解决', cls: 'b-green' },
      ignored: { label: '已忽略', cls: 'b-gray' },
    };
    const diagLabels = {
      platform: '平台',
      arch: '架构',
      appVersion: '版本',
      guardStatus: '守护状态',
      guardMode: '守护模式',
      tripAction: '熔断方式',
      verdict: '网络结论',
      purityScore: '纯净度评分',
      exitConsistent: '双出口一致',
      dnsLeakWarning: 'DNS 泄露警告',
      ipv6Status: 'IPv6 状态',
      timezoneMatch: '时区一致',
      proxyDetected: '代理检测',
      enabledAppsCount: '受保护应用数',
    };

    const renderDiagBlock = (diag) => {
      if (!diag || typeof diag !== 'object' || Array.isArray(diag)) return '';
      const entries = Object.entries(diag);
      if (!entries.length) return '';
      return `<div class="fb-diag">
        <details>
          <summary>查看匿名诊断摘要（${entries.length} 项脱敏字段）</summary>
          <div class="fb-diag-grid">
            ${entries.map(([k, v]) => {
              const valStr = typeof v === 'object' ? JSON.stringify(v) : String(v ?? '—');
              return `<span class="badge b-gray mono">${esc(diagLabels[k] || k)}: ${esc(valStr)}</span>`;
            }).join('')}
          </div>
        </details>
      </div>`;
    };

    root.innerHTML = `
      <div class="section-head">
        <div>
          <h2>用户反馈管理</h2>
          <p>按软件隔离汇聚桌面端用户反馈与脱敏诊断摘要，支持状态流转与处理备注留档</p>
        </div>
        <div class="head-actions">
          <select id="fbAppFilter" style="padding:6px 11px;border-radius:9px;border:1px solid var(--border-strong);background:var(--surface);font-size:13px;font-weight:600;outline:none">
            <option value="all"${state.appFilter === 'all' ? ' selected' : ''}>全部软件</option>
            ${state.apps.map((a) => `<option value="${esc(a.app_id)}"${state.appFilter === a.app_id ? ' selected' : ''}>${esc(a.app_name)} (${esc(a.app_id)})</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="card">
        <div class="toolbar">
          <div class="toolbar-l">
            <input id="fbSearch" class="search-input" type="search" value="${esc(fb.q)}" placeholder="搜索反馈内容、联系方式、邮箱或版本..." />
            <div class="filter-pills" id="fbStatusPills">
              ${[['all', '全部'], ['open', '待处理'], ['reviewing', '处理中'], ['resolved', '已解决'], ['ignored', '已忽略']].map(([k, lbl]) =>
                `<button type="button" class="fpill${fb.status === k ? ' active' : ''}" data-st="${k}">${lbl}</button>`
              ).join('')}
            </div>
          </div>
          <div class="toolbar-r"><span style="font-size:12px;color:var(--muted)" class="tnum">共 ${fb.total} 条（最多显示 200 条）</span></div>
        </div>

        ${fb.rows.length ? `<div class="fb-list">${fb.rows.map((item) => {
          const cat = catMap[item.category] || catMap.other;
          const st = stMap[item.status] || stMap.open;
          return `<div class="fb-item" data-fb-id="${esc(item.id)}">
            <div class="fb-head">
              <div class="fb-badges">
                <span class="badge b-blue">${esc(appNameOf(item.app_id))}</span>
                <span class="badge ${cat.cls}">${cat.label}</span>
                <span class="badge ${st.cls}">${st.label}</span>
              </div>
              <span class="tnum" style="font-size:12px;color:var(--muted)">${fmtDate(item.created_at)}</span>
            </div>
            <div class="fb-content">${esc(item.content)}</div>
            <div class="fb-meta">
              <span>联系方式：<strong>${esc(item.contact || '—')}</strong></span>
              <span>关联账号：<span class="mono">${esc(item.user_email || '匿名提交')}</span></span>
              <span>客户端：<span class="mono">${esc(item.platform || '—')} · ${esc(item.app_version || '—')}</span></span>
            </div>
            ${renderDiagBlock(item.diagnostics)}
            <div class="fb-actions">
              <select class="fb-status-sel">
                ${[['open', '待处理'], ['reviewing', '处理中'], ['resolved', '已解决'], ['ignored', '已忽略']].map(([k, lbl]) =>
                  `<option value="${k}"${item.status === k ? ' selected' : ''}>${lbl}</option>`
                ).join('')}
              </select>
              <input class="fb-reply-input" type="text" maxlength="1000" value="${esc(item.admin_reply || '')}" placeholder="填写处理备注或跟进记录..." />
              <button type="button" class="btn btn-primary btn-sm fb-save-btn">保存处理</button>
            </div>
          </div>`;
        }).join('')}</div>` : '<div class="empty">当前筛选条件下暂无用户反馈</div>'}
      </div>
    `;

    $('fbAppFilter').addEventListener('change', async (e) => {
      state.appFilter = e.target.value;
      if (state.appFilter !== 'all') state.selectedAppId = state.appFilter;
      renderAppPicker();
      await loadDashboard();
      await loadFeedback();
    });

    let timer = null;
    $('fbSearch').addEventListener('input', (e) => {
      clearTimeout(timer);
      timer = setTimeout(() => { state.feedback.q = e.target.value; loadFeedback(); }, 250);
    });

    root.querySelectorAll('#fbStatusPills .fpill').forEach((b) => {
      b.addEventListener('click', () => {
        state.feedback.status = b.dataset.st;
        loadFeedback();
      });
    });

    root.querySelectorAll('.fb-item').forEach((card) => {
      const btn = card.querySelector('.fb-save-btn');
      const sel = card.querySelector('.fb-status-sel');
      const inp = card.querySelector('.fb-reply-input');
      btn.addEventListener('click', async () => {
        if (btn.disabled) return;
        btn.disabled = true;
        try {
          await api(`/admin/feedback/${encodeURIComponent(card.dataset.fbId)}`, {
            method: 'PATCH',
            body: { status: sel.value, admin_reply: inp.value.trim() },
          });
          toast('反馈状态与处理备注已保存', 'ok');
          await loadDashboard();
          await loadFeedback();
        } catch (err) {
          toast(err.message, 'err');
          if (document.body.contains(btn)) btn.disabled = false;
        }
      });
    });
  }

  async function loadSecurity() {
    const seq = ++state.reqSeq;
    const scope = state.appFilter;
    const [oRes, tRes, aRes] = await Promise.all([
      api(`/admin/otps?app_id=${encodeURIComponent(scope)}&limit=80`),
      api(`/admin/telemetry?app_id=${encodeURIComponent(scope)}&limit=100`),
      api(`/admin/audit-logs?app_id=${encodeURIComponent(scope)}&limit=80`),
    ]);
    if (seq !== state.reqSeq || state.tab !== 'security') return;
    state.otps = oRes.otps || [];
    state.telemetry.rows = tRes.events || [];
    state.auditLogs = aRes.logs || [];
    renderSecurity();
  }

  function renderSecurity() {
    const app = currentApp();
    const root = $('viewRoot');
    const now = Date.now();
    const sub = state.securitySub;

    let tableHtml = '';
    if (sub === 'otps') {
      tableHtml = `<table>
        <thead><tr><th>软件</th><th>目标邮箱</th><th>用途</th><th>错误尝试</th><th>状态</th><th>下发时间</th></tr></thead>
        <tbody>${state.otps.length ? state.otps.map((o) => {
          const consumed = Boolean(o.consumed_at);
          const expired = !consumed && new Date(o.expires_at).getTime() < now;
          return `<tr>
            <td><span class="badge b-blue">${esc(appNameOf(o.app_id))}</span></td>
            <td class="mono">${esc(o.email)}</td>
            <td><span class="badge ${o.purpose === 'reset' ? 'b-amber' : 'b-gray'}">${o.purpose === 'reset' ? '重置密码' : o.purpose === 'login' ? '验证码登录' : '注册验证'}</span></td>
            <td class="tnum">${o.attempts || 0} / 5</td>
            <td>${consumed ? '<span class="badge b-purple">已核销</span>' : expired ? '<span class="badge b-gray">已过期</span>' : '<span class="badge b-green">有效中</span>'}</td>
            <td class="tnum" style="color:var(--muted)">${fmtDate(o.created_at)}</td>
          </tr>`;
        }).join('') : '<tr><td colspan="6" class="empty">暂无验证码挑战记录</td></tr>'}</tbody>
      </table>`;
    } else if (sub === 'telemetry') {
      tableHtml = `<table>
        <thead><tr><th>软件</th><th>事件</th><th>设备 ID</th><th>系统</th><th>版本</th><th>时间</th></tr></thead>
        <tbody>${state.telemetry.rows.length ? state.telemetry.rows.map((ev) => `
          <tr>
            <td><span class="badge b-blue">${esc(appNameOf(ev.app_id))}</span></td>
            <td><span class="badge ${ev.event_name === 'signup' ? 'b-green' : ev.event_name === 'login' ? 'b-purple' : 'b-gray'}">${esc(ev.event_name)}</span></td>
            <td class="mono" style="font-size:11.5px;color:var(--muted)">${esc(ev.install_id.slice(0, 14))}…</td>
            <td>${esc(ev.platform)}</td>
            <td class="mono">v${esc(ev.app_version)}</td>
            <td class="tnum" style="color:var(--muted)">${fmtDate(ev.created_at)}</td>
          </tr>
        `).join('') : '<tr><td colspan="6" class="empty">暂无客户端活跃事件</td></tr>'}</tbody>
      </table>`;
    } else {
      tableHtml = `<table>
        <thead><tr><th>时间</th><th>管理员</th><th>动作</th><th>目标软件</th><th>对象</th><th>详情</th></tr></thead>
        <tbody>${state.auditLogs.length ? state.auditLogs.map((l) => `
          <tr>
            <td class="tnum" style="color:var(--muted)">${fmtDate(l.created_at)}</td>
            <td class="mono" style="font-size:12px">${esc(l.admin_email)}</td>
            <td><span class="badge b-gray mono">${esc(l.action)}</span></td>
            <td>${l.target_app_id ? `<span class="badge b-blue">${esc(appNameOf(l.target_app_id))}</span>` : '全局'}</td>
            <td class="mono" style="font-size:12px">${esc(l.target_ref || '—')}</td>
            <td>${esc(l.detail)}</td>
          </tr>
        `).join('') : '<tr><td colspan="6" class="empty">暂无管理员审计日志</td></tr>'}</tbody>
      </table>`;
    }

    root.innerHTML = `
      <div class="section-head">
        <div>
          <h2>安全风控与三合一审计日志</h2>
          <p>发码限频计数已独立持久化，清理过期挑战不影响每小时防刷限制</p>
        </div>
        <div class="head-actions">${renderAppSelectorBar()}</div>
      </div>

      ${app ? `
      <div class="card">
        <div class="card-head"><h3>防刷策略 (${esc(app.app_name)})</h3></div>
        <div class="card-body">
          <form id="secForm" class="form-stack">
            <div class="grid-eq-2">
              <div class="toggle-row">
                <div><strong>Cloudflare Turnstile 人机验证（Fail-Closed）</strong><span>开启后缺失密钥或验证失败一律拒发验证码</span></div>
                <label class="switch"><input id="scTurn" type="checkbox"${app.turnstile_enabled ? ' checked' : ''} /><span class="slider"></span></label>
              </div>
              <div class="toggle-row">
                <div><strong>拦截一次性临时邮箱</strong><span>自动拦截 40+ 常见临时接码域名防批量注册</span></div>
                <label class="switch"><input id="scBlockDisp" type="checkbox"${!app.allow_disposable_email ? ' checked' : ''} /><span class="slider"></span></label>
              </div>
            </div>
            <div class="form-grid">
              <div class="field"><label>验证码重发冷却（秒）</label><input id="scCool" type="number" min="15" max="600" value="${app.otp_cooldown_sec || 60}" /></div>
              <div class="field"><label>单邮箱每小时发送上限（次）</label><input id="scHour" type="number" min="1" max="50" value="${app.otp_hourly_limit || 5}" /></div>
            </div>
            <div style="display:flex;justify-content:flex-end"><button type="submit" class="btn btn-primary btn-sm">保存风控策略</button></div>
          </form>
        </div>
      </div>` : ''}

      <div class="card">
        <div class="toolbar">
          <div class="toolbar-l">
            <div class="filter-pills" id="secSubPills">
              <button type="button" class="fpill${sub === 'otps' ? ' active' : ''}" data-s="otps">验证码挑战 (${state.otps.length})</button>
              <button type="button" class="fpill${sub === 'telemetry' ? ' active' : ''}" data-s="telemetry">客户端启动流 (${state.telemetry.rows.length})</button>
              <button type="button" class="fpill${sub === 'audit' ? ' active' : ''}" data-s="audit">管理员审计日志 (${state.auditLogs.length})</button>
            </div>
          </div>
          <div class="toolbar-r">
            ${sub === 'otps' ? '<button type="button" id="btnCleanOtp" class="btn btn-soft btn-sm">清理过期挑战</button>' : ''}
          </div>
        </div>
        <div class="table-wrap">${tableHtml}</div>
      </div>
    `;

    bindInlineAppPicker(() => loadSecurity());
    root.querySelectorAll('#secSubPills .fpill').forEach((b) => {
      b.addEventListener('click', () => { state.securitySub = b.dataset.s; renderSecurity(); });
    });
    if ($('btnCleanOtp')) {
      $('btnCleanOtp').addEventListener('click', async () => {
        try { await api(`/admin/otps/expired?app_id=${encodeURIComponent(state.appFilter)}`, { method: 'DELETE' }); toast('已清理过期挑战（频控统计完整保留）', 'ok'); loadSecurity(); }
        catch (err) { toast(err.message, 'err'); }
      });
    }
    if ($('secForm')) {
      $('secForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await api(`/admin/apps/${encodeURIComponent(app.app_id)}`, {
            method: 'PUT',
            body: { turnstile_enabled: $('scTurn').checked, allow_disposable_email: !$('scBlockDisp').checked, otp_cooldown_sec: Number($('scCool').value) || 60, otp_hourly_limit: Number($('scHour').value) || 5 },
          });
          await loadDashboard();
          toast('防刷风控策略已更新', 'ok');
        } catch (err) { toast(err.message, 'err'); }
      });
    }
  }

  async function loadSettings() {
    const seq = ++state.reqSeq;
    const res = await api('/admin/settings');
    if (seq !== state.reqSeq || state.tab !== 'settings') return;
    state.globalSettings = res.settings;
    renderSettings();
  }

  function buildSdkPrompt(app) {
    const base = String(cfgObj.apiBaseUrl || cfgObj.hubUrl || window.location.origin).replace(/\/+$/, '');
    const siteKey = (state.globalSettings && state.globalSettings.turnstile_site_key) || '';
    return `请将当前项目接入我的统一云端中台（Hub v4 标准契约 · 零密钥前端架构）：
- HUB_BASE_URL: ${base}
- APP_ID: ${app.app_id}
- TURNSTILE_SITE_KEY: ${siteKey}
- 商业化模式: ${app.billing_enabled ? '已开启会员订阅与卡密兑换' : '免费开源模式'}

标准接口契约（v4）：
1. 拉取公开配置/套餐/热更新公告：
   GET  ${base}/api/app-config?app_id=${app.app_id}
2. 发送 6 位邮箱验证码（purpose 显式支持 "signup" | "login" | "reset"，10 分钟有效；超限返回 retryAfter，超时返回 504 outcome="unknown"）：
   POST ${base}/api/auth/send-otp        { app_id, email, purpose, captcha_token }
3. 邮箱验证码注册（单事务原子核码建号签发 token + session）：
   POST ${base}/api/auth/register        { app_id, email, password, code, display_name, avatar_id, install_id, platform, app_version }
4. 密码登录 / 验证码登录（返回顶层 token + sessionExpiresAt + session；封禁返回 403）：
   POST ${base}/api/auth/login           { app_id, email, password, install_id, platform, app_version }
   POST ${base}/api/auth/login-otp       { app_id, email, code, install_id, platform, app_version }
5. 忘记密码重置（单事务核码、改密、递增 session_version、吊销全部旧会话并签发新 token）：
   POST ${base}/api/auth/reset-password  { app_id, email, code, new_password }
6. 会话复核 / 资料更新 / 退出注销（均必须带 Header: Authorization: Bearer <token>；退出独立于归档状态并返回 cloudRevoked）：
   GET   ${base}/api/auth/me?app_id=${app.app_id}
   PATCH ${base}/api/auth/profile        { display_name, avatar_id }
   POST  ${base}/api/auth/logout
7. 会员状态与激活码兑换（强绑定 Bearer token，按主体+操作+请求键+摘要去重）：
   GET  ${base}/api/membership/status?app_id=${app.app_id}
   POST ${base}/api/membership/redeem    Header: X-Idempotency-Key + Body: { app_id, code }
8. 启动活跃度上报（匿名设备维度，不传邮箱）：
   POST ${base}/api/telemetry            { app_id, install_id, platform, app_version }
9. Cloudflare Turnstile 人机验证桥接页（含强制 action=otp_auth）：
   ${base}/verify/?sitekey=${siteKey}&action=otp_auth`;
  }

  function renderSettings() {
    const gs = state.globalSettings || {};
    const app = currentApp();
    const root = $('viewRoot');
    root.innerHTML = `
      <div class="section-head">
        <div>
          <h2>平台全局设置与新软件一键接入台</h2>
          <p>配置全平台默认发信与人机验证底座，管理管理员会话安全</p>
        </div>
      </div>

      <div class="grid-eq-2">
        <div class="card">
          <div class="card-head"><h3>全平台默认底座密钥</h3></div>
          <div class="card-body">
            <form id="globalForm" class="form-stack">
              <div class="field"><label>Cloudflare Turnstile Site Key</label><input id="gsSiteKey" class="mono" value="${esc(gs.turnstile_site_key)}" /></div>
              <div class="field"><label>Turnstile Secret Key（当前：${esc(gs.turnstile_secret_masked || '未配置')}）</label><input id="gsSecretKey" type="password" placeholder="不修改请留空" /></div>
              <div class="divider"></div>
              <div class="field"><label>默认发件邮箱（买好域名后在此一键切换为 noreply@你的域名）</label><input id="gsFrom" value="${esc(gs.default_sender_email)}" /></div>
              <div class="field"><label>默认 Resend API Key（当前：${esc(gs.default_resend_masked || '未配置')}）</label><input id="gsResend" type="password" placeholder="不修改请留空" /></div>
              <button type="submit" class="btn btn-primary">保存全局底座配置</button>
            </form>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3>管理员密码与全端会话管控</h3></div>
          <div class="card-body">
            <form id="passForm" class="form-stack">
              <div class="field"><label>管理员登录账号</label><input value="${esc(gs.admin_email)}" disabled /></div>
              <div class="field"><label>当前密码</label><input id="pwOld" type="password" required /></div>
              <div class="field"><label>新密码（至少 8 位，改密后全端旧令牌立即失效）</label><input id="pwNew" type="password" minlength="8" required /></div>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <button type="submit" class="btn btn-primary" style="flex:1">修改密码并重登</button>
                <button type="button" id="btnLogoutAll" class="btn btn-danger">注销所有设备登录</button>
              </div>
            </form>
          </div>
        </div>
      </div>

      ${app ? `
      <div class="card">
        <div class="card-head">
          <div><h3>🚀 新软件 3 分钟 AI 接入规范（v4 标准会话契约）</h3><p>切换目标软件，复制下方规范发给 Codex / Antigravity 即可精准对接</p></div>
          <div style="display:flex;gap:8px;align-items:center">
            ${renderAppSelectorBar()}
            <button type="button" id="btnCopySdk" class="btn btn-blue btn-sm">一键复制给 AI</button>
          </div>
        </div>
        <div class="card-body">
          <div id="sdkBox" class="code-box">${esc(buildSdkPrompt(app))}</div>
        </div>
      </div>` : ''}
    `;

    bindInlineAppPicker(() => renderSettings());

    $('globalForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/admin/settings', {
          method: 'PUT',
          body: {
            turnstile_site_key: $('gsSiteKey').value.trim(),
            turnstile_secret_key: $('gsSecretKey').value.trim(),
            default_sender_email: $('gsFrom').value.trim(),
            default_resend_api_key: $('gsResend').value.trim(),
          },
        });
        toast('全局配置已更新', 'ok');
        loadSettings();
      } catch (err) { toast(err.message, 'err'); }
    });

    $('passForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/admin/change-password', { method: 'POST', body: { old_password: $('pwOld').value, new_password: $('pwNew').value } });
        toast('密码已更新，所有旧会话已失效，请用新密码重新登录', 'ok');
        void logout(true, true);
      } catch (err) { toast(err.message, 'err'); }
    });

    $('btnLogoutAll').addEventListener('click', async () => {
      if (!confirm('将立即吊销所有浏览器上的管理员登录令牌，确认执行？')) return;
      try {
        await api('/admin/logout-all', { method: 'POST' });
        toast('所有管理员令牌已吊销', 'ok');
        void logout(true, true);
      } catch (err) { toast(err.message, 'err'); }
    });

    if ($('btnCopySdk')) {
      $('btnCopySdk').addEventListener('click', () => {
        navigator.clipboard.writeText($('sdkBox').textContent).then(() => toast('已复制 v4 标准接入指令', 'ok')).catch(() => toast('复制失败', 'err'));
      });
    }
  }

  async function refreshCurrentView() {
    $('pageTitle').textContent = TAB_META[state.tab] || '控制台';
    document.querySelectorAll('#sbNav .nav-item').forEach((b) => { b.classList.toggle('active', b.dataset.tab === state.tab); });
    try {
      if (!state.dashboard || state.tab === 'overview') await loadDashboard();
      if (state.tab === 'overview') renderOverview();
      else if (state.tab === 'users') await loadUsers(false);
      else if (state.tab === 'billing') await loadBilling();
      else if (state.tab === 'orders') await loadOrders();
      else if (state.tab === 'apps') renderApps();
      else if (state.tab === 'email') renderEmailStudio();
      else if (state.tab === 'community') renderCommunity();
      else if (state.tab === 'feedback') await loadFeedback();
      else if (state.tab === 'security') await loadSecurity();
      else if (state.tab === 'settings') await loadSettings();
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  function switchTab(tab) {
    if (tab !== state.tab && !confirmLeaveEmailDraft()) return;
    state.tab = tab;
    localStorage.setItem('ck_admin_tab', tab);
    $('sidebar').classList.remove('mobile-open');
    closeDrawer();
    refreshCurrentView();
  }

  const CMD_ITEMS = [
    { name: '全局数据大盘', sub: '查看注册量、DAU、现金实收趋势', run: () => switchTab('overview') },
    { name: '用户与会员管理', sub: '搜索、封禁秒踢、原子续期、导出 CSV', run: () => switchTab('users') },
    { name: '套餐与卡密工厂', sub: '配置套餐、批量制卡、只读预演核销', run: () => switchTab('billing') },
    { name: '订单与收款流水', sub: '实收对账、人工录单、退款冲正', run: () => switchTab('orders') },
    { name: '应用矩阵与发版', sub: '管理软件、归档、GitHub 同步下载链', run: () => switchTab('apps') },
    { name: '接入一款新软件', sub: '创建独立隔离的新应用', run: () => openCreateAppModal() },
    { name: '邮件模板可视化工坊', sub: '沙箱实时预览与测试发信', run: () => switchTab('email') },
    { name: '社群二维码与热更新公告', sub: '免重打包实时修改弹窗公告', run: () => switchTab('community') },
    { name: '用户反馈管理', sub: '筛选反馈、查看匿名诊断并保存处理备注', run: () => switchTab('feedback') },
    { name: '安全风控与审计日志', sub: '防刷策略、验证码挑战与操作审计', run: () => switchTab('security') },
    { name: '全局设置与 AI 接入台', sub: '全局底座配置、吊销会话、v4 接入规范', run: () => switchTab('settings') },
    { name: '切换深色 / 浅色外观', sub: 'Theme Toggle', run: () => applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark') },
  ];

  function openCmd() {
    $('cmdBackdrop').classList.remove('hidden');
    $('cmdInput').value = '';
    renderCmdList('');
    setTimeout(() => $('cmdInput').focus(), 20);
  }
  function closeCmd() { $('cmdBackdrop').classList.add('hidden'); }
  function renderCmdList(q) {
    const s = q.trim().toLowerCase();
    const list = CMD_ITEMS.filter((it) => !s || it.name.toLowerCase().includes(s) || it.sub.toLowerCase().includes(s));
    $('cmdList').innerHTML = list.length ? list.map((it, idx) =>
      `<button type="button" class="cmd-item${idx === 0 ? ' sel' : ''}" data-cidx="${CMD_ITEMS.indexOf(it)}"><strong>${esc(it.name)}</strong><span>${esc(it.sub)}</span></button>`
    ).join('') : '<div class="empty">未匹配到快捷命令</div>';
    $('cmdList').querySelectorAll('.cmd-item').forEach((b) => {
      b.addEventListener('click', () => { closeCmd(); CMD_ITEMS[Number(b.dataset.cidx)].run(); });
    });
  }

  $('cmdInput').addEventListener('input', (e) => renderCmdList(e.target.value));
  $('cmdInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { const first = $('cmdList').querySelector('.cmd-item'); if (first) first.click(); } });
  $('btnCmdOpen').addEventListener('click', openCmd);
  $('cmdBackdrop').addEventListener('click', (e) => { if (e.target === $('cmdBackdrop')) closeCmd(); });
  $('modalClose').addEventListener('click', closeModal);
  $('modalBackdrop').addEventListener('click', (e) => { if (e.target === $('modalBackdrop')) closeModal(); });
  $('drawerClose').addEventListener('click', closeDrawer);
  $('drawerBackdrop').addEventListener('click', closeDrawer);

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      $('cmdBackdrop').classList.contains('hidden') ? openCmd() : closeCmd();
    } else if (e.key === 'Escape') {
      closeCmd(); closeModal(); closeDrawer();
    } else if (e.key === '[' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
      $('sidebar').classList.toggle('collapsed');
      localStorage.setItem('ck_admin_sb_collapsed', $('sidebar').classList.contains('collapsed') ? '1' : '0');
    }
  });

  $('btnCollapse').addEventListener('click', () => {
    $('sidebar').classList.toggle('collapsed');
    localStorage.setItem('ck_admin_sb_collapsed', $('sidebar').classList.contains('collapsed') ? '1' : '0');
  });
  $('btnMobileMenu').addEventListener('click', () => $('sidebar').classList.toggle('mobile-open'));
  $('btnTheme').addEventListener('click', () => applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'));
  $('btnRefresh').addEventListener('click', async () => { await loadDashboard(); await refreshCurrentView(); toast('数据已刷新', 'ok'); });
  $('btnLogout').addEventListener('click', () => { void logout(false, false); });
  $('btnAddAppQuick').addEventListener('click', openCreateAppModal);

  $('globalAppSelect').addEventListener('change', async (e) => {
    if (!confirmLeaveEmailDraft()) { e.target.value = state.appFilter; return; }
    state.appFilter = e.target.value;
    if (state.appFilter !== 'all') state.selectedAppId = state.appFilter;
    state.users.page = 1;
    closeDrawer();
    renderAppPicker();
    await loadDashboard();
    await refreshCurrentView();
  });

  document.querySelectorAll('#sbNav .nav-item').forEach((b) => { b.addEventListener('click', () => switchTab(b.dataset.tab)); });

  document.querySelectorAll('#rangeSeg button').forEach((b) => {
    b.addEventListener('click', async () => {
      state.days = Number(b.dataset.days) || 14;
      document.querySelectorAll('#rangeSeg button').forEach((x) => x.classList.toggle('active', x === b));
      await loadDashboard();
      if (state.tab === 'overview') renderOverview();
    });
  });

  async function enterConsole() {
    await loadDashboard();
    $('loginView').classList.add('hidden');
    $('appShell').classList.remove('hidden');
    $('adminEmailDisplay').textContent = state.adminEmail || '管理员';
    await refreshCurrentView();
  }

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errBox = $('loginErr');
    errBox.classList.add('hidden');
    $('loginBtn').disabled = true;
    try {
      const res = await api('/admin/login', {
        method: 'POST',
        body: { email: $('loginEmail').value.trim(), password: $('loginPass').value },
      });
      state.token = res.token;
      state.adminEmail = res.email;
      sessionStorage.setItem('ck_admin_token', res.token);
      sessionStorage.setItem('ck_admin_email', res.email);
      $('loginPass').value = '';
      await enterConsole();
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove('hidden');
    } finally {
      $('loginBtn').disabled = false;
    }
  });

  if (state.token) {
    enterConsole().catch(() => { void logout(true, true); });
  }
})();
