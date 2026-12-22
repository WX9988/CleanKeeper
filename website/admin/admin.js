(function () {
  const API_BASE = ((window.CK_SITE_CONFIG && window.CK_SITE_CONFIG.apiBaseUrl) || '').replace(/\/+$/, '') + '/api';

  const TAB_META = {
    overview: '全局数据大盘',
    users: '用户与会员',
    billing: '套餐与卡密工厂',
    orders: '订单与收款流水',
    apps: '应用矩阵与发版',
    email: '邮件模板工坊',
    community: '公告与社群热更',
    security: '安全风控与审计',
    settings: '全局设置与接入台',
  };

  const state = {
    token: localStorage.getItem('ck_admin_token') || '',
    adminEmail: localStorage.getItem('ck_admin_email') || '',
    tab: localStorage.getItem('ck_admin_tab') || 'overview',
    appFilter: 'all',
    selectedAppId: 'cleankeeper',
    days: 14,
    chartMetric: 'dau',
    dashboard: null,
    apps: [],
    globalSettings: null,
    users: { rows: [], total: 0, page: 1, q: '', status: 'all' },
    plans: [],
    licenses: { rows: [], status: 'all', q: '' },
    orders: { rows: [], q: '' },
    otps: [],
    telemetry: { rows: [], event: 'all' },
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

  function fmtMoney(cents) {
    return '¥' + ((Number(cents) || 0) / 100).toFixed(2);
  }

  function toast(msg, type = '') {
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    el.textContent = msg;
    $('toastStack').appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  function downloadCsv(filename, headers, rows) {
    const line = (arr) => arr.map((v) => '"' + String(v ?? '').replace(/"/g, '""') + '"').join(',');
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
    if (res.status === 401 && path !== '/admin/login') {
      logout(true);
      throw new Error(data.error || '登录已过期');
    }
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `请求失败 (${res.status})`);
    }
    return data;
  }

  function currentApp() {
    if (state.appFilter !== 'all') {
      const f = state.apps.find((a) => a.app_id === state.appFilter);
      if (f) return f;
    }
    return state.apps.find((a) => a.app_id === state.selectedAppId) || state.apps[0] || null;
  }

  function appNameOf(appId) {
    const a = state.apps.find((x) => x.app_id === appId);
    return a ? a.app_name : appId;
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
    if (onMount) onMount($('drawerBody'));
  }

  function closeDrawer() {
    $('drawerBackdrop').classList.add('hidden');
    $('drawer').classList.add('hidden');
  }

  function applyTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    localStorage.setItem('ck_admin_theme', t);
  }
  applyTheme(localStorage.getItem('ck_admin_theme') || 'light');

  if (localStorage.getItem('ck_admin_sb_collapsed') === '1') {
    $('sidebar').classList.add('collapsed');
  }

  function logout(silent = false) {
    state.token = '';
    state.adminEmail = '';
    localStorage.removeItem('ck_admin_token');
    localStorage.removeItem('ck_admin_email');
    $('appShell').classList.add('hidden');
    $('loginView').classList.remove('hidden');
    if (!silent) toast('已安全退出控制台');
  }

  function renderAppPicker() {
    const sel = $('globalAppSelect');
    const opts = [`<option value="all"${state.appFilter === 'all' ? ' selected' : ''}>全部软件汇总 (${state.apps.length})</option>`];
    state.apps.forEach((a) => {
      opts.push(`<option value="${esc(a.app_id)}"${state.appFilter === a.app_id ? ' selected' : ''}>${esc(a.app_name)} (${esc(a.app_id)})</option>`);
    });
    sel.innerHTML = opts.join('');
    $('scopeBadge').textContent = state.appFilter === 'all' ? `全部软件 (${state.apps.length})` : appNameOf(state.appFilter);
  }

  function sparkSvg(vals, color) {
    const list = vals && vals.length ? vals : [0, 0, 0, 0];
    const max = Math.max(1, ...list);
    const pts = list.map((v, i) => {
      const x = (i / Math.max(1, list.length - 1)) * 56 + 1;
      const y = 20 - (v / max) * 16;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    return `<svg class="spark" viewBox="0 0 58 22"><polyline fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" points="${pts.join(' ')}" /></svg>`;
  }

  function buildDefaultEmailTemplate(app, purpose) {
    const isReset = purpose === 'reset';
    const accent = isReset ? 'linear-gradient(90deg,#4285F4 0%,#F59E0B 55%,#EA4335 100%)' : 'linear-gradient(90deg,#4285F4 0%,#34C759 35%,#FBBC05 70%,#EA4335 100%)';
    const iconHtml = app.app_icon_url
      ? `<img src="${app.app_icon_url}" width="32" height="32" alt="{{APP_NAME}}" style="display:block;margin:0 auto;border-radius:50%;" />`
      : `<span style="display:inline-block;width:14px;height:14px;border-radius:999px;background-color:${isReset ? '#4285F4' : '#34C759'};"></span>`;
    return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8" /></head>
<body style="margin:0;padding:0;background-color:#F5F6F8;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','PingFang SC','Microsoft YaHei UI',sans-serif;color:#121317;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F5F6F8;padding:44px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:488px;background-color:#FFFFFF;border-radius:24px;border:1px solid #E6E8EE;overflow:hidden;box-shadow:0 12px 36px rgba(18,19,23,0.06);">
        <tr><td style="height:4px;background:${accent};">&nbsp;</td></tr>
        <tr><td style="padding:40px 38px 32px 38px;">
          <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:28px;">
            <tr>
              <td style="width:44px;height:44px;border-radius:14px;background:#fff;border:1px solid #E8EAF0;text-align:center;vertical-align:middle;">${iconHtml}</td>
              <td style="padding-left:14px;">
                <div style="font-size:17px;font-weight:700;color:#121317;">{{APP_NAME}}</div>
                <div style="font-size:12px;color:#7C808B;margin-top:3px;">${app.brand_subtitle || '邮箱安全验证'}</div>
              </td>
            </tr>
          </table>
          <h1 style="margin:0 0 10px 0;font-size:22px;font-weight:600;color:#121317;">${isReset ? '重置你的登录密码' : '验证你的电子邮箱'}</h1>
          <p style="margin:0 0 26px 0;font-size:14.5px;line-height:1.68;color:#45474D;">${isReset ? '我们收到了你在 {{APP_NAME}} 的密码重置请求，请输入下方 6 位验证码：' : '欢迎加入 {{APP_NAME}}。请在桌面客户端输入下方 6 位数字验证码以完成注册：'}</p>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:24px;">
            <tr><td align="center" style="background-color:#F8F9FC;border:1px solid #E6E8EE;border-radius:18px;padding:26px 16px;">
              <div style="font-size:11px;font-weight:600;letter-spacing:0.1em;color:#7C808B;margin-bottom:10px;">6 位安全验证码</div>
              <div style="font-family:'SF Mono',Consolas,Menlo,monospace;font-size:38px;font-weight:700;letter-spacing:12px;color:#121317;padding-left:12px;">{{CODE}}</div>
              <div style="font-size:12px;color:#86868B;margin-top:10px;">有效期 10 分钟 · 单次有效</div>
            </td></tr>
          </table>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:${isReset ? '#FFF7ED' : '#F0FDF4'};border:1px solid ${isReset ? '#FFEDD5' : '#DCFCE7'};border-radius:14px;">
            <tr><td style="padding:13px 16px;font-size:12.5px;line-height:1.6;color:${isReset ? '#9A3412' : '#166534'};">${isReset ? '安全提醒：如非本人操作，请勿泄露此验证码，原密码将保持不变。' : '请勿将验证码转发给他人。如非本人操作直接忽略即可。'}</td></tr>
          </table>
        </td></tr>
        <tr><td style="background-color:#FAFBFD;border-top:1px solid #ECEEF3;padding:20px 38px;text-align:center;">
          <div style="font-size:12.5px;font-weight:500;color:#45474D;">${app.community_slogan || '开源免费 · 一起迈向无限可能的 AI 时代'}</div>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
  }

  function renderAppSelectorBar(onSelect) {
    const cur = currentApp();
    if (!cur) return '';
    return `<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
      <span style="font-size:12px;color:var(--muted)">编辑目标软件：</span>
      <select id="inlineAppPicker" style="padding:6px 11px;border-radius:9px;border:1px solid var(--border-strong);background:var(--surface);font-size:13px;font-weight:600;outline:none">
        ${state.apps.map((a) => `<option value="${esc(a.app_id)}"${a.app_id === cur.app_id ? ' selected' : ''}>${esc(a.app_name)} (${esc(a.app_id)})</option>`).join('')}
      </select>
    </div>`;
  }

  function bindInlineAppPicker(cb) {
    const el = $('inlineAppPicker');
    if (!el) return;
    el.addEventListener('change', () => {
      state.selectedAppId = el.value;
      if (state.appFilter !== 'all') {
        state.appFilter = el.value;
        renderAppPicker();
      }
      cb(el.value);
    });
  }

  async function loadDashboard() {
    const d = await api(`/admin/dashboard?app_id=${encodeURIComponent(state.appFilter)}&days=${state.days}`);
    state.dashboard = d;
    state.apps = d.apps || [];
    if (!state.apps.some((a) => a.app_id === state.selectedAppId) && state.apps[0]) {
      state.selectedAppId = state.apps[0].app_id;
    }
    renderAppPicker();
  }

  function renderInteractiveChart(trend) {
    const metricMap = {
      dau: { label: '24h 活跃设备', color: '#2563eb', fmt: (v) => `${v} 台` },
      signups: { label: '新增注册用户', color: '#16a34a', fmt: (v) => `${v} 人` },
      opens: { label: '客户端启动次数', color: '#7c3aed', fmt: (v) => `${v} 次` },
      revenue_cents: { label: '收款营收', color: '#d97706', fmt: (v) => fmtMoney(v) },
    };
    const m = metricMap[state.chartMetric] || metricMap.dau;
    const vals = trend.map((d) => Number(d[state.chartMetric]) || 0);
    const max = Math.max(1, ...vals);
    const W = 760, H = 210, padL = 34, padR = 16, padT = 16, padB = 28;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const stepX = trend.length > 1 ? plotW / (trend.length - 1) : plotW;

    const coords = vals.map((v, i) => ({
      x: padL + i * stepX,
      y: padT + plotH - (v / max) * plotH,
      v,
      day: trend[i].day,
      raw: trend[i],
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
      { label: '有效付费会员', val: s.paid_members || 0, sub: `封禁 ${s.banned_users || 0}`, badge: 'b-purple', spark: trend.map((x) => x.signups), color: '#7c3aed' },
      { label: '累计收款营收', val: fmtMoney(s.total_revenue_cents), sub: `共 ${s.paid_orders_count || 0} 笔`, badge: 'b-amber', spark: trend.map((x) => x.revenue_cents), color: '#d97706' },
      { label: '7 日客户端启动', val: s.opens_7d || 0, sub: `累计设备 ${s.total_installs || 0}`, badge: 'b-gray', spark: trend.map((x) => x.opens), color: '#2563eb' },
      { label: '待兑换卡密库存', val: s.licenses_unused || 0, sub: `已兑换 ${s.licenses_redeemed || 0}`, badge: 'b-green', spark: [1, 2, 2, 3], color: '#16a34a' },
    ];

    const breakdown = d.app_breakdown || [];
    const platforms = d.platforms || [];
    const versions = d.versions || [];
    const maxPlat = Math.max(1, ...platforms.map((p) => p.count));
    const maxVer = Math.max(1, ...versions.map((v) => v.count));

    root.innerHTML = `
      <div class="section-head">
        <div>
          <h2>全局运营总览</h2>
          <p>实时掌握旗下全部软件的用户增长、活跃设备、付费会员与发信健康度</p>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-soft btn-sm" id="ovGenLic">💎 批量生成卡密</button>
          <button type="button" class="btn btn-primary btn-sm" id="ovAddApp">+ 接入新软件</button>
        </div>
      </div>

      <div class="kpi-grid">
        ${kpis.map((k) => `
          <div class="kpi-card">
            <div class="kpi-top"><span>${k.label}</span></div>
            <div class="kpi-val tnum">${k.val}</div>
            <div class="kpi-foot">
              <span class="badge ${k.badge}">${k.sub}</span>
              ${sparkSvg(k.spark, k.color)}
            </div>
          </div>
        `).join('')}
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-head">
            <div>
              <h3>近 ${state.days} 天核心趋势</h3>
              <p>悬停数据节点查看当日明细</p>
            </div>
            <div class="filter-pills" id="chartMetricPills">
              <button class="fpill${state.chartMetric === 'dau' ? ' active' : ''}" data-m="dau">日活设备</button>
              <button class="fpill${state.chartMetric === 'signups' ? ' active' : ''}" data-m="signups">新增注册</button>
              <button class="fpill${state.chartMetric === 'opens' ? ' active' : ''}" data-m="opens">启动次数</button>
              <button class="fpill${state.chartMetric === 'revenue_cents' ? ' active' : ''}" data-m="revenue_cents">日营收</button>
            </div>
          </div>
          <div class="card-body">${renderInteractiveChart(trend)}</div>
        </div>

        <div class="card">
          <div class="card-head">
            <div><h3>系统与版本分布</h3><p>近 ${state.days} 天去重活跃设备</p></div>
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
          <div><h3>多软件矩阵健康度</h3><p>点击任意软件卡片直接切入该软件视角</p></div>
          <span class="badge ${d.global_status?.default_email_ready ? 'b-green' : 'b-amber'}">${d.global_status?.default_email_ready ? '● 默认发信就绪' : '○ 待配默认发信'}</span>
        </div>
        <div class="card-body">
          <div class="grid-eq-3">
            ${breakdown.map((a) => `
              <div class="app-card${state.appFilter === a.app_id ? ' selected' : ''}" data-focus-app="${esc(a.app_id)}">
                <div class="app-card-top">
                  <div>
                    <div style="font-weight:600;font-size:14.5px">${esc(a.app_name)}</div>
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
                  <div><span>付费会员</span><strong>${a.paid_count}</strong></div>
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

    root.querySelectorAll('#chartMetricPills .fpill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.chartMetric = btn.dataset.m;
        renderOverview();
      });
    });

    root.querySelectorAll('[data-focus-app]').forEach((card) => {
      card.addEventListener('click', async () => {
        const id = card.dataset.focusApp;
        state.appFilter = state.appFilter === id ? 'all' : id;
        state.selectedAppId = id;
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
          tip.innerHTML = `<strong>${item.day}</strong><br>活跃：${item.dau} 台 · 注册：${item.signups} 人<br>启动：${item.opens} 次 · 营收：${fmtMoney(item.revenue_cents)}`;
          tip.classList.remove('hidden');
        });
        dot.addEventListener('mouseleave', () => tip.classList.add('hidden'));
      });
    }
  }

  function membershipBadge(u) {
    if (!u.membership_active || u.effective_tier === 'free') return '<span class="badge b-gray">免费版</span>';
    if (u.effective_tier === 'lifetime') return '<span class="badge b-purple">✦ 终身会员</span>';
    const leftDays = u.membership_expires_at ? Math.max(1, Math.ceil((new Date(u.membership_expires_at).getTime() - Date.now()) / 86400_000)) : 0;
    return `<span class="badge b-amber">★ ${esc(u.effective_tier.toUpperCase())} · 剩 ${leftDays} 天</span>`;
  }

  async function loadUsers() {
    const u = state.users;
    const res = await api(`/admin/users?app_id=${encodeURIComponent(state.appFilter)}&status=${encodeURIComponent(u.status)}&q=${encodeURIComponent(u.q)}&page=${u.page}&page_size=25`);
    u.rows = res.users || [];
    u.total = res.total || 0;
    renderUsers();
  }

  function renderUsers() {
    const u = state.users;
    const totalPages = Math.max(1, Math.ceil(u.total / 25));
    const root = $('viewRoot');
    root.innerHTML = `
      <div class="section-head">
        <div>
          <h2>用户与会员管理</h2>
          <p>点击任意用户行从右侧滑出完整控制抽屉（会员续期、封禁拦截、重置密码与备注）</p>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-soft btn-sm" id="btnExportUsers">导出 CSV</button>
          <button type="button" class="btn btn-primary btn-sm" id="btnCreateUser">+ 手动创建用户</button>
        </div>
      </div>

      <div class="card">
        <div class="toolbar">
          <div class="toolbar-l">
            <input id="userSearch" class="search-input" type="search" value="${esc(u.q)}" placeholder="搜索邮箱、昵称或管理员备注..." />
            <div class="filter-pills" id="userStatusPills">
              ${[['all', '全部'], ['active', '正常'], ['paid', '付费会员'], ['free', '免费版'], ['banned', '已封禁']].map(([k, lbl]) =>
                `<button type="button" class="fpill${u.status === k ? ' active' : ''}" data-st="${k}">${lbl}</button>`
              ).join('')}
            </div>
          </div>
          <div class="toolbar-r"><span style="font-size:12px;color:var(--muted)" class="tnum">共 ${u.total} 位用户</span></div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>用户</th>
                <th>所属软件</th>
                <th>会员等级</th>
                <th>账号状态</th>
                <th>备注</th>
                <th>最近登录</th>
                <th>注册时间</th>
                <th style="text-align:right">操作</th>
              </tr>
            </thead>
            <tbody>
              ${u.rows.length ? u.rows.map((row) => `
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
              `).join('') : '<tr><td colspan="8" class="empty">当前筛选条件下暂无用户数据</td></tr>'}
            </tbody>
          </table>
        </div>
        <div class="pager">
          <span>第 ${u.page} / ${totalPages} 页</span>
          <div style="display:flex;gap:6px">
            <button type="button" class="btn btn-soft btn-sm" id="uPrev"${u.page <= 1 ? ' disabled' : ''}>上一页</button>
            <button type="button" class="btn btn-soft btn-sm" id="uNext"${u.page >= totalPages ? ' disabled' : ''}>下一页</button>
          </div>
        </div>
      </div>
    `;

    let timer = null;
    $('userSearch').addEventListener('input', (e) => {
      clearTimeout(timer);
      timer = setTimeout(() => { state.users.q = e.target.value; state.users.page = 1; loadUsers(); }, 260);
    });
    root.querySelectorAll('#userStatusPills .fpill').forEach((b) => {
      b.addEventListener('click', () => { state.users.status = b.dataset.st; state.users.page = 1; loadUsers(); });
    });
    $('uPrev').addEventListener('click', () => { if (state.users.page > 1) { state.users.page--; loadUsers(); } });
    $('uNext').addEventListener('click', () => { if (state.users.page < totalPages) { state.users.page++; loadUsers(); } });

    $('btnExportUsers').addEventListener('click', () => {
      downloadCsv(
        `users-${state.appFilter}-${new Date().toISOString().slice(0, 10)}.csv`,
        ['邮箱', '昵称', '所属软件', '会员等级', '到期时间', '账号状态', '备注', '注册时间', '最近登录'],
        u.rows.map((r) => [r.email, r.display_name, appNameOf(r.app_id), r.effective_tier, r.membership_expires_at || '', r.is_banned ? '已封禁' : '正常', r.admin_note, fmtDate(r.created_at), fmtDate(r.last_login_at)])
      );
      toast('已导出当前列表 CSV', 'ok');
    });

    $('btnCreateUser').addEventListener('click', openCreateUserModal);
    root.querySelectorAll('tr[data-uid]').forEach((tr) => {
      tr.addEventListener('click', () => {
        const user = u.rows.find((x) => x.id === tr.dataset.uid);
        if (user) openUserDrawer(user);
      });
    });
  }

  function openCreateUserModal() {
    openModal('手动创建用户账号', `
      <form id="newUserForm" class="form-stack">
        <div class="form-grid">
          <div class="field">
            <label>所属软件</label>
            <select name="app_id">${state.apps.map((a) => `<option value="${esc(a.app_id)}"${a.app_id === (state.appFilter !== 'all' ? state.appFilter : state.selectedAppId) ? ' selected' : ''}>${esc(a.app_name)}</option>`).join('')}</select>
          </div>
          <div class="field">
            <label>初始会员等级</label>
            <select name="membership_tier">
              <option value="free">免费版</option>
              <option value="pro">Pro 会员（30 天）</option>
              <option value="lifetime">终身会员</option>
            </select>
          </div>
        </div>
        <div class="field"><label>邮箱地址 *</label><input name="email" type="email" required placeholder="user@example.com" /></div>
        <div class="form-grid">
          <div class="field"><label>昵称</label><input name="display_name" placeholder="可选，默认取邮箱前缀" /></div>
          <div class="field"><label>初始密码 * (至少 6 位)</label><input name="password" type="text" required minlength="6" placeholder="如 123456" /></div>
        </div>
        <div class="field"><label>管理员备注</label><input name="admin_note" placeholder="如 内测种子用户 / 群友赠送" /></div>
        <button type="submit" class="btn btn-primary btn-full">确认创建</button>
      </form>
    `, (box) => {
      box.querySelector('#newUserForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const tier = fd.get('membership_tier');
        try {
          await api('/admin/users', {
            method: 'POST',
            body: {
              app_id: fd.get('app_id'),
              email: fd.get('email'),
              display_name: fd.get('display_name'),
              password: fd.get('password'),
              admin_note: fd.get('admin_note'),
              membership_tier: tier,
              grant_days: tier === 'pro' ? 30 : 0,
            },
          });
          closeModal();
          toast('用户账号已创建', 'ok');
          loadUsers();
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
        <div class="card-head"><h3>💎 会员授权与快捷续期</h3></div>
        <div class="card-body form-stack">
          <div style="font-size:12.5px;color:var(--muted)">当前到期时间：<strong class="tnum" style="color:var(--text)">${u.effective_tier === 'lifetime' ? '永久有效' : (u.membership_expires_at ? fmtDate(u.membership_expires_at) : '未开通')}</strong></div>
          <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:8px">
            <button type="button" class="btn btn-soft btn-sm" data-grant="pro" data-days="30">+30 天月卡</button>
            <button type="button" class="btn btn-soft btn-sm" data-grant="pro" data-days="365">+365 天年卡</button>
            <button type="button" class="btn btn-blue btn-sm" data-grant="lifetime" data-days="0">✦ 设为终身会员</button>
            <button type="button" class="btn btn-soft btn-sm" data-grant="free" data-days="0">降回免费版</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>资料与备注</h3></div>
        <div class="card-body form-stack">
          <div class="field"><label>显示昵称</label><input id="drName" value="${esc(u.display_name)}" /></div>
          <div class="field"><label>管理员备注</label><textarea id="drNote" style="min-height:68px" placeholder="仅后台可见">${esc(u.admin_note)}</textarea></div>
          <button type="button" id="drSaveProfile" class="btn btn-primary btn-sm">保存资料与备注</button>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>安全管控</h3></div>
        <div class="card-body form-stack">
          <div class="field">
            <label>强制重置密码</label>
            <div style="display:flex;gap:8px">
              <input id="drNewPass" type="text" placeholder="输入 6 位以上新密码" />
              <button type="button" id="drResetPass" class="btn btn-soft btn-sm">重置</button>
            </div>
          </div>
          <div class="divider"></div>
          <div class="field">
            <label>封禁原因（封禁后客户端立即拒绝登录）</label>
            <input id="drBanReason" value="${esc(u.ban_reason || '')}" placeholder="如 异常批量刷接口" />
          </div>
          <div style="display:flex;gap:8px">
            <button type="button" id="drToggleBan" class="btn ${u.is_banned ? 'btn-soft' : 'btn-danger'} btn-sm" style="flex:1">${u.is_banned ? '解除封禁' : '封禁此账号'}</button>
            <button type="button" id="drDeleteUser" class="btn btn-danger btn-sm">永久删除</button>
          </div>
        </div>
      </div>
    `, (box) => {
      box.querySelectorAll('[data-grant]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await api(`/admin/users/${encodeURIComponent(u.id)}`, {
              method: 'PATCH',
              body: { membership_tier: btn.dataset.grant, grant_days: Number(btn.dataset.days) || 0 },
            });
            toast('会员状态已更新', 'ok');
            closeDrawer();
            loadUsers();
          } catch (err) { toast(err.message, 'err'); }
        });
      });

      box.querySelector('#drSaveProfile').addEventListener('click', async () => {
        try {
          await api(`/admin/users/${encodeURIComponent(u.id)}`, {
            method: 'PATCH',
            body: { display_name: box.querySelector('#drName').value, admin_note: box.querySelector('#drNote').value },
          });
          toast('资料已保存', 'ok');
          loadUsers();
        } catch (err) { toast(err.message, 'err'); }
      });

      box.querySelector('#drResetPass').addEventListener('click', async () => {
        const np = box.querySelector('#drNewPass').value.trim();
        if (np.length < 6) return toast('新密码至少 6 位', 'err');
        try {
          await api(`/admin/users/${encodeURIComponent(u.id)}`, { method: 'PATCH', body: { new_password: np } });
          box.querySelector('#drNewPass').value = '';
          toast('密码已强制重置', 'ok');
        } catch (err) { toast(err.message, 'err'); }
      });

      box.querySelector('#drToggleBan').addEventListener('click', async () => {
        try {
          await api(`/admin/users/${encodeURIComponent(u.id)}`, {
            method: 'PATCH',
            body: { is_banned: !u.is_banned, ban_reason: box.querySelector('#drBanReason').value },
          });
          toast(u.is_banned ? '已解除封禁' : '已封禁该账号', 'ok');
          closeDrawer();
          loadUsers();
        } catch (err) { toast(err.message, 'err'); }
      });

      box.querySelector('#drDeleteUser').addEventListener('click', async () => {
        if (!confirm(`确定永久删除账号 ${u.email} 吗？此操作不可撤销。`)) return;
        try {
          await api(`/admin/users/${encodeURIComponent(u.id)}`, { method: 'DELETE' });
          toast('账号已删除', 'ok');
          closeDrawer();
          loadUsers();
        } catch (err) { toast(err.message, 'err'); }
      });
    });
  }

  async function loadBilling() {
    const app = currentApp();
    const targetApp = state.appFilter !== 'all' ? state.appFilter : (app ? app.app_id : 'all');
    const [pRes, lRes] = await Promise.all([
      api(`/admin/plans?app_id=${encodeURIComponent(targetApp)}`),
      api(`/admin/licenses?app_id=${encodeURIComponent(state.appFilter)}&status=${encodeURIComponent(state.licenses.status)}&q=${encodeURIComponent(state.licenses.q)}`),
    ]);
    state.plans = pRes.plans || [];
    state.licenses.rows = lRes.licenses || [];
    renderBilling();
  }

  function renderBilling() {
    const app = currentApp();
    const root = $('viewRoot');
    const lic = state.licenses;
    root.innerHTML = `
      <div class="section-head">
        <div>
          <h2>商业化中心：会员套餐与卡密工厂</h2>
          <p>按软件独立开启收费模式，批量生成高强度激活码用于小红书 / 微信群 / 面包多销售变现</p>
        </div>
        <div class="head-actions">
          ${renderAppSelectorBar()}
          <button type="button" class="btn btn-soft btn-sm" id="btnTestRedeem">模拟兑换测试</button>
          <button type="button" class="btn btn-primary btn-sm" id="btnGenLicenses">+ 批量生成卡密</button>
        </div>
      </div>

      ${app ? `
      <div class="toggle-row">
        <div>
          <strong>${esc(app.app_name)} · 商业化会员收费总开关</strong>
          <span>关闭时客户端不展示付费入口（CleanKeeper 保持免费）；未来收费软件打开即可下发套餐与激活码兑换</span>
        </div>
        <label class="switch">
          <input id="toggleAppBilling" type="checkbox"${app.billing_enabled ? ' checked' : ''} />
          <span class="slider"></span>
        </label>
      </div>` : ''}

      <div class="card">
        <div class="card-head">
          <div><h3>会员套餐定价 (${app ? esc(app.app_name) : '全部'})</h3><p>配置月卡 / 年卡 / 终身买断价，客户端自动读取展示</p></div>
          <button type="button" class="btn btn-soft btn-sm" id="btnNewPlan">+ 新建套餐</button>
        </div>
        <div class="card-body">
          ${state.plans.length ? `<div class="grid-eq-3">${state.plans.map((p) => `
            <div class="app-card" style="cursor:default">
              <div class="app-card-top">
                <div>
                  <div style="font-weight:600;font-size:15px">${esc(p.name)}</div>
                  <div class="mono" style="font-size:11.5px;color:var(--muted)">${esc(p.plan_code)} · ${p.duration_days === 0 ? '终身买断' : p.duration_days + ' 天'}</div>
                </div>
                <span class="badge ${p.is_active ? 'b-green' : 'b-gray'}">${p.is_active ? '上架中' : '已下架'}</span>
              </div>
              <div class="tnum" style="font-size:26px;font-weight:700">${fmtMoney(p.price_cents)}</div>
              <div style="font-size:12px;color:var(--text-2);min-height:36px">${(p.features || []).map((f) => `• ${esc(f)}`).join('<br>') || '暂未填写权益说明'}</div>
              <div style="display:flex;gap:8px;padding-top:8px;border-top:1px solid var(--border)">
                <button type="button" class="btn btn-soft btn-sm" data-toggle-plan="${esc(p.id)}" data-act="${p.is_active ? '0' : '1'}">${p.is_active ? '下架' : '上架'}</button>
                <button type="button" class="btn btn-danger btn-sm" data-del-plan="${esc(p.id)}">删除</button>
              </div>
            </div>
          `).join('')}</div>` : '<div class="empty">当前软件暂未配置会员套餐，点击右上角「+ 新建套餐」即可创建月卡 / 年卡 / 终身版</div>'}
        </div>
      </div>

      <div class="card">
        <div class="toolbar">
          <div class="toolbar-l">
            <input id="licSearch" class="search-input" type="search" value="${esc(lic.q)}" placeholder="搜索卡密、兑换邮箱或批次备注..." />
            <div class="filter-pills" id="licStatusPills">
              ${[['all', '全部'], ['unused', '未使用'], ['redeemed', '已兑换'], ['revoked', '已作废']].map(([k, l]) =>
                `<button type="button" class="fpill${lic.status === k ? ' active' : ''}" data-st="${k}">${l}</button>`
              ).join('')}
            </div>
          </div>
          <div class="toolbar-r">
            <button type="button" class="btn btn-soft btn-sm" id="btnExportLic">导出卡密 CSV</button>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>激活码 / 卡密</th>
                <th>所属软件</th>
                <th>套餐与时长</th>
                <th>面值</th>
                <th>批次备注</th>
                <th>状态</th>
                <th>兑换账号</th>
                <th style="text-align:right">操作</th>
              </tr>
            </thead>
            <tbody>
              ${lic.rows.length ? lic.rows.map((k) => `
                <tr>
                  <td class="mono" style="font-weight:600">${esc(k.code)}</td>
                  <td><span class="badge b-blue">${esc(appNameOf(k.app_id))}</span></td>
                  <td>${esc(k.plan_name)} <span style="color:var(--muted)">(${k.duration_days === 0 ? '终身' : k.duration_days + '天'})</span></td>
                  <td class="tnum">${fmtMoney(k.price_cents)}</td>
                  <td style="color:var(--muted)">${esc(k.batch_note || '—')}</td>
                  <td>${k.status === 'unused' ? '<span class="badge b-green">可用</span>' : k.status === 'redeemed' ? '<span class="badge b-purple">已兑换</span>' : '<span class="badge b-red">已作废</span>'}</td>
                  <td class="mono" style="font-size:12px;color:var(--muted)">${esc(k.redeemed_by_email || '—')}</td>
                  <td style="text-align:right;white-space:nowrap">
                    <button type="button" class="btn btn-soft btn-sm" data-copy-code="${esc(k.code)}">复制</button>
                    ${k.status !== 'redeemed' ? `<button type="button" class="btn btn-soft btn-sm" data-rev-lic="${esc(k.id)}" data-next="${k.status === 'unused' ? 'revoked' : 'unused'}">${k.status === 'unused' ? '作废' : '恢复'}</button>` : ''}
                    <button type="button" class="btn btn-danger btn-sm" data-del-lic="${esc(k.id)}">删</button>
                  </td>
                </tr>
              `).join('') : '<tr><td colspan="8" class="empty">暂无卡密记录，点击「+ 批量生成卡密」立即制卡</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;

    bindInlineAppPicker(() => loadBilling());

    if ($('toggleAppBilling')) {
      $('toggleAppBilling').addEventListener('change', async (e) => {
        try {
          await api(`/admin/apps/${encodeURIComponent(app.app_id)}`, { method: 'PUT', body: { billing_enabled: e.target.checked } });
          await loadDashboard();
          toast(e.target.checked ? `已为 ${app.app_name} 开启会员收费模式` : `已关闭 ${app.app_name} 收费模式`, 'ok');
        } catch (err) { toast(err.message, 'err'); e.target.checked = !e.target.checked; }
      });
    }

    $('btnNewPlan').addEventListener('click', openNewPlanModal);
    $('btnGenLicenses').addEventListener('click', openGenLicensesModal);
    $('btnTestRedeem').addEventListener('click', openTestRedeemModal);

    let t = null;
    $('licSearch').addEventListener('input', (e) => {
      clearTimeout(t);
      t = setTimeout(() => { state.licenses.q = e.target.value; loadBilling(); }, 250);
    });
    root.querySelectorAll('#licStatusPills .fpill').forEach((b) => {
      b.addEventListener('click', () => { state.licenses.status = b.dataset.st; loadBilling(); });
    });
    $('btnExportLic').addEventListener('click', () => {
      downloadCsv(
        `licenses-${new Date().toISOString().slice(0, 10)}.csv`,
        ['卡密', '软件', '套餐', '天数', '面值(元)', '状态', '批次备注', '兑换邮箱', '创建时间'],
        lic.rows.map((k) => [k.code, appNameOf(k.app_id), k.plan_name, k.duration_days === 0 ? '终身' : k.duration_days, (k.price_cents / 100).toFixed(2), k.status, k.batch_note, k.redeemed_by_email || '', fmtDate(k.created_at)])
      );
      toast('已导出卡密 CSV', 'ok');
    });

    root.querySelectorAll('[data-toggle-plan]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await api(`/admin/plans/${encodeURIComponent(b.dataset.togglePlan)}`, { method: 'PUT', body: { is_active: b.dataset.act === '1' } });
          toast('套餐状态已更新', 'ok');
          loadBilling();
        } catch (err) { toast(err.message, 'err'); }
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
      b.addEventListener('click', () => { navigator.clipboard.writeText(b.dataset.copyCode); toast('已复制卡密：' + b.dataset.copyCode, 'ok'); });
    });
    root.querySelectorAll('[data-rev-lic]').forEach((b) => {
      b.addEventListener('click', async () => {
        try { await api(`/admin/licenses/${encodeURIComponent(b.dataset.revLic)}`, { method: 'PATCH', body: { status: b.dataset.next } }); toast('卡密状态已更新', 'ok'); loadBilling(); }
        catch (err) { toast(err.message, 'err'); }
      });
    });
    root.querySelectorAll('[data-del-lic]').forEach((b) => {
      b.addEventListener('click', async () => {
        if (!confirm('确认删除这条卡密记录？')) return;
        try { await api(`/admin/licenses/${encodeURIComponent(b.dataset.delLic)}`, { method: 'DELETE' }); toast('已删除', 'ok'); loadBilling(); }
        catch (err) { toast(err.message, 'err'); }
      });
    });
  }

  function openNewPlanModal() {
    const cur = currentApp();
    openModal('新建会员套餐', `
      <form id="planForm" class="form-stack">
        <div class="form-grid">
          <div class="field"><label>所属软件</label><select name="app_id">${state.apps.map((a) => `<option value="${esc(a.app_id)}"${cur && a.app_id === cur.app_id ? ' selected' : ''}>${esc(a.app_name)}</option>`).join('')}</select></div>
          <div class="field"><label>套餐编码 (英文)</label><input name="plan_code" required placeholder="如 pro_month / lifetime" /></div>
        </div>
        <div class="form-grid">
          <div class="field"><label>套餐名称</label><input name="name" required placeholder="如 月度会员" /></div>
          <div class="field"><label>售价 (元)</label><input name="price_yuan" type="number" step="0.01" min="0" value="19.90" required /></div>
        </div>
        <div class="field"><label>有效天数（填 0 代表终身买断）</label><input name="duration_days" type="number" min="0" value="30" required /></div>
        <div class="field"><label>权益列表（每行一条）</label><textarea name="features" placeholder="解锁全部高级功能&#10;优先技术支持&#10;多设备同步"></textarea></div>
        <button type="submit" class="btn btn-primary btn-full">创建套餐</button>
      </form>
    `, (box) => {
      box.querySelector('#planForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await api('/admin/plans', {
            method: 'POST',
            body: {
              app_id: fd.get('app_id'),
              plan_code: fd.get('plan_code'),
              name: fd.get('name'),
              price_cents: Math.round(Number(fd.get('price_yuan')) * 100),
              duration_days: Number(fd.get('duration_days')),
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
    openModal('批量生成会员激活码 / 卡密', `
      <form id="licForm" class="form-stack">
        <div class="form-grid">
          <div class="field"><label>所属软件</label><select name="app_id">${state.apps.map((a) => `<option value="${esc(a.app_id)}"${cur && a.app_id === cur.app_id ? ' selected' : ''}>${esc(a.app_name)}</option>`).join('')}</select></div>
          <div class="field"><label>卡密前缀 (如 PRO / VIP)</label><input name="prefix" value="PRO" maxlength="6" /></div>
        </div>
        <div class="form-grid">
          <div class="field"><label>对应会员名称</label><input name="plan_name" value="专业月卡" required /></div>
          <div class="field"><label>套餐等级标识</label><input name="plan_code" value="pro" required /></div>
        </div>
        <div class="form-grid">
          <div class="field"><label>有效天数（0 = 终身）</label><input name="duration_days" type="number" min="0" value="30" required /></div>
          <div class="field"><label>记账面值 (元)</label><input name="price_yuan" type="number" step="0.01" min="0" value="19.90" required /></div>
        </div>
        <div class="form-grid">
          <div class="field"><label>生成数量 (1~200 张)</label><input name="count" type="number" min="1" max="200" value="10" required /></div>
          <div class="field"><label>批次备注</label><input name="batch_note" placeholder="如 小红书首发 / 微信群福利" /></div>
        </div>
        <button type="submit" class="btn btn-primary btn-full">立即批量制卡</button>
      </form>
    `, (box) => {
      box.querySelector('#licForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          const res = await api('/admin/licenses/generate', {
            method: 'POST',
            body: {
              app_id: fd.get('app_id'),
              prefix: fd.get('prefix'),
              plan_name: fd.get('plan_name'),
              plan_code: fd.get('plan_code'),
              duration_days: Number(fd.get('duration_days')),
              price_cents: Math.round(Number(fd.get('price_yuan')) * 100),
              count: Number(fd.get('count')),
              batch_note: fd.get('batch_note'),
            },
          });
          const codes = (res.licenses || []).map((x) => x.code);
          loadBilling();
          openModal(`成功生成 ${codes.length} 张卡密`, `
            <div class="form-stack">
              <div class="code-box">${esc(codes.join('\n'))}</div>
              <div style="display:flex;gap:8px">
                <button type="button" id="copyAllCodes" class="btn btn-primary" style="flex:1">一键复制全部卡密</button>
                <button type="button" id="closeCodes" class="btn btn-soft">完成</button>
              </div>
            </div>
          `, (b2) => {
            b2.querySelector('#copyAllCodes').addEventListener('click', () => {
              navigator.clipboard.writeText(codes.join('\n'));
              toast('已复制全部卡密到剪贴板', 'ok');
            });
            b2.querySelector('#closeCodes').addEventListener('click', closeModal);
          });
        } catch (err) { toast(err.message, 'err'); }
      });
    });
  }

  function openTestRedeemModal() {
    const cur = currentApp();
    openModal('模拟客户端兑换卡密', `
      <form id="redeemForm" class="form-stack">
        <div class="field"><label>所属软件</label><select name="app_id">${state.apps.map((a) => `<option value="${esc(a.app_id)}"${cur && a.app_id === cur.app_id ? ' selected' : ''}>${esc(a.app_name)}</option>`).join('')}</select></div>
        <div class="field"><label>已注册用户邮箱</label><input name="email" type="email" required placeholder="输入该软件下已注册的邮箱" /></div>
        <div class="field"><label>激活码 / 卡密</label><input name="code" class="mono" required placeholder="PRO-XXXX-XXXX-XXXX" /></div>
        <button type="submit" class="btn btn-blue btn-full">执行真实兑换 (/api/membership/redeem)</button>
      </form>
    `, (box) => {
      box.querySelector('#redeemForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          const res = await fetch(API_BASE + '/membership/redeem', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ app_id: fd.get('app_id'), email: fd.get('email'), code: fd.get('code') }),
          });
          const data = await res.json();
          if (!res.ok || !data.ok) throw new Error(data.error || '兑换失败');
          closeModal();
          toast(data.message || '兑换成功', 'ok');
          loadBilling();
        } catch (err) { toast(err.message, 'err'); }
      });
    });
  }

  async function loadOrders() {
    const res = await api(`/admin/orders?app_id=${encodeURIComponent(state.appFilter)}&q=${encodeURIComponent(state.orders.q)}`);
    state.orders.rows = res.orders || [];
    renderOrders();
  }

  function renderOrders() {
    const rows = state.orders.rows;
    const paidRows = rows.filter((o) => o.status === 'paid');
    const sumCents = paidRows.reduce((s, o) => s + (Number(o.amount_cents) || 0), 0);
    const channelLabel = { license_key: '卡密兑换', manual_grant: '人工录单', wechat: '微信收款', alipay: '支付宝', stripe: 'Stripe' };
    const root = $('viewRoot');

    root.innerHTML = `
      <div class="section-head">
        <div>
          <h2>订单与收款流水</h2>
          <p>自动汇总卡密兑换与私下收款录单，支持一键导出财务对账表</p>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-soft btn-sm" id="btnExportOrders">导出对账 CSV</button>
          <button type="button" class="btn btn-primary btn-sm" id="btnNewOrder">+ 人工录单并开通会员</button>
        </div>
      </div>

      <div class="grid-eq-3">
        <div class="kpi-card"><div class="kpi-top"><span>有效收款总额</span></div><div class="kpi-val tnum">${fmtMoney(sumCents)}</div><div class="kpi-foot"><span class="badge b-green">已入账</span></div></div>
        <div class="kpi-card"><div class="kpi-top"><span>有效支付订单</span></div><div class="kpi-val tnum">${paidRows.length}</div><div class="kpi-foot"><span class="badge b-blue">笔</span></div></div>
        <div class="kpi-card"><div class="kpi-top"><span>退款订单</span></div><div class="kpi-val tnum">${rows.filter((o) => o.status === 'refunded').length}</div><div class="kpi-foot"><span class="badge b-gray">笔</span></div></div>
      </div>

      <div class="card">
        <div class="toolbar">
          <div class="toolbar-l">
            <input id="ordSearch" class="search-input" type="search" value="${esc(state.orders.q)}" placeholder="搜索订单号、用户邮箱或卡密..." />
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>订单号</th><th>软件</th><th>用户邮箱</th><th>套餐</th><th>金额</th><th>渠道</th><th>状态</th><th>时间</th><th style="text-align:right">操作</th></tr>
            </thead>
            <tbody>
              ${rows.length ? rows.map((o) => `
                <tr>
                  <td class="mono" style="font-size:12px">${esc(o.order_no)}</td>
                  <td><span class="badge b-blue">${esc(appNameOf(o.app_id))}</span></td>
                  <td class="mono" style="font-size:12px">${esc(o.user_email)}</td>
                  <td>${esc(o.plan_name)}</td>
                  <td class="tnum" style="font-weight:600">${fmtMoney(o.amount_cents)}</td>
                  <td><span class="badge b-gray">${esc(channelLabel[o.channel] || o.channel)}</span></td>
                  <td>${o.status === 'paid' ? '<span class="badge b-green">已支付</span>' : '<span class="badge b-red">已退款</span>'}</td>
                  <td class="tnum" style="color:var(--muted)">${fmtDate(o.created_at)}</td>
                  <td style="text-align:right">
                    <button type="button" class="btn btn-soft btn-sm" data-ord-id="${esc(o.id)}" data-next="${o.status === 'paid' ? 'refunded' : 'paid'}">${o.status === 'paid' ? '标记退款' : '恢复已付'}</button>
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
        ['订单号', '软件', '用户邮箱', '套餐', '金额(元)', '渠道', '状态', '卡密', '备注', '时间'],
        rows.map((o) => [o.order_no, appNameOf(o.app_id), o.user_email, o.plan_name, (o.amount_cents / 100).toFixed(2), o.channel, o.status, o.license_code || '', o.note, fmtDate(o.created_at)])
      );
      toast('已导出订单 CSV', 'ok');
    });
    $('btnNewOrder').addEventListener('click', openNewOrderModal);
    root.querySelectorAll('[data-ord-id]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await api(`/admin/orders/${encodeURIComponent(b.dataset.ordId)}`, { method: 'PATCH', body: { status: b.dataset.next } });
          toast('订单状态已更新', 'ok');
          loadOrders();
        } catch (err) { toast(err.message, 'err'); }
      });
    });
  }

  function openNewOrderModal() {
    const cur = currentApp();
    openModal('人工录单并自动开通会员', `
      <form id="ordForm" class="form-stack">
        <div class="form-grid">
          <div class="field"><label>所属软件</label><select name="app_id">${state.apps.map((a) => `<option value="${esc(a.app_id)}"${cur && a.app_id === cur.app_id ? ' selected' : ''}>${esc(a.app_name)}</option>`).join('')}</select></div>
          <div class="field"><label>收款渠道</label><select name="channel"><option value="wechat">微信收款</option><option value="alipay">支付宝</option><option value="manual_grant">人工赠送</option></select></div>
        </div>
        <div class="field"><label>用户邮箱 *</label><input name="user_email" type="email" required placeholder="user@example.com" /></div>
        <div class="form-grid">
          <div class="field"><label>套餐名称</label><input name="plan_name" value="年度会员" required /></div>
          <div class="field"><label>实收金额 (元)</label><input name="amount_yuan" type="number" step="0.01" min="0" value="99" required /></div>
        </div>
        <div class="form-grid">
          <div class="field"><label>自动增加天数（0 = 终身）</label><input name="grant_days" type="number" min="0" value="365" required /></div>
          <div class="field"><label>备注</label><input name="note" placeholder="微信转账尾号 / 备注" /></div>
        </div>
        <button type="submit" class="btn btn-primary btn-full">确认录单并开通</button>
      </form>
    `, (box) => {
      box.querySelector('#ordForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await api('/admin/orders', {
            method: 'POST',
            body: {
              app_id: fd.get('app_id'),
              channel: fd.get('channel'),
              user_email: fd.get('user_email'),
              plan_name: fd.get('plan_name'),
              plan_code: Number(fd.get('grant_days')) === 0 ? 'lifetime' : 'pro',
              amount_cents: Math.round(Number(fd.get('amount_yuan')) * 100),
              grant_days: Number(fd.get('grant_days')),
              note: fd.get('note'),
              upgrade_user: true,
            },
          });
          closeModal();
          toast('录单成功，用户会员已自动延长', 'ok');
          loadOrders();
        } catch (err) { toast(err.message, 'err'); }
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
          <p>统一管理旗下所有桌面/移动端产品，支持一键从 GitHub Release 同步最新版下载直链</p>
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
              <span class="badge ${a.billing_enabled ? 'b-purple' : 'b-green'}">${a.billing_enabled ? '会员收费制' : '开源免费'}</span>
              <span class="badge ${a.email_ready ? 'b-green' : 'b-amber'}">${a.email_ready ? '发信就绪' : '待配发信'}</span>
            </div>
          </div>
        `).join('')}
      </div>

      ${app ? `
      <div class="card">
        <div class="card-head">
          <div><h3>编辑「${esc(app.app_name)}」配置与版本发布</h3><p>保存后官网与桌面端「检查更新」将立即拉取最新配置</p></div>
          <div style="display:flex;gap:8px">
            <button type="button" id="btnSyncGh" class="btn btn-soft btn-sm">⚡ 从 GitHub 同步最新版</button>
            ${app.app_id !== 'cleankeeper' ? `<button type="button" id="btnDelApp" class="btn btn-danger btn-sm">删除此应用</button>` : ''}
          </div>
        </div>
        <div class="card-body">
          <form id="appEditForm" class="form-stack">
            <div class="form-grid">
              <div class="field"><label>软件名称</label><input name="app_name" value="${esc(app.app_name)}" required /></div>
              <div class="field"><label>品牌副标题</label><input name="brand_subtitle" value="${esc(app.brand_subtitle)}" /></div>
              <div class="field"><label>图标 URL（用于邮件和客户端展示）</label><input name="app_icon_url" value="${esc(app.app_icon_url)}" placeholder="https://.../logo.png" /></div>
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
      c.addEventListener('click', () => { state.selectedAppId = c.dataset.pickApp; renderApps(); });
    });

    if (app && $('btnSyncGh')) {
      $('btnSyncGh').addEventListener('click', async () => {
        const repo = root.querySelector('[name="github_repo"]').value.trim();
        if (!repo) return toast('请先填写 GitHub 仓库（如 WX9988/CleanKeeper）', 'err');
        try {
          const r = await fetch(`https://api.github.com/repos/${repo}/releases/latest`);
          if (!r.ok) throw new Error('未找到公开发布的 Release');
          const rel = await r.json();
          const assets = Array.isArray(rel.assets) ? rel.assets : [];
          const win = assets.find((x) => /\.exe$/i.test(x.name) && /setup/i.test(x.name)) || assets.find((x) => /\.exe$/i.test(x.name));
          const mac = assets.find((x) => /\.dmg$/i.test(x.name)) || assets.find((x) => /\.zip$/i.test(x.name));
          root.querySelector('[name="latest_version"]').value = String(rel.tag_name || '').replace(/^v/i, '');
          if (win) root.querySelector('[name="win_download_url"]').value = win.browser_download_url;
          if (mac) root.querySelector('[name="mac_download_url"]').value = mac.browser_download_url;
          if (rel.body) root.querySelector('[name="release_notes"]').value = rel.body;
          toast(`已自动同步 ${rel.tag_name}，请点击「保存」生效`, 'ok');
        } catch (err) { toast(err.message, 'err'); }
      });
    }

    if (app && $('btnDelApp')) {
      $('btnDelApp').addEventListener('click', async () => {
        if (!confirm(`确定删除应用「${app.app_name}」吗？其下属套餐与卡密也将一并删除。`)) return;
        try {
          await api(`/admin/apps/${encodeURIComponent(app.app_id)}`, { method: 'DELETE' });
          state.selectedAppId = 'cleankeeper';
          state.appFilter = 'all';
          await loadDashboard();
          toast('应用已删除', 'ok');
          renderApps();
        } catch (err) { toast(err.message, 'err'); }
      });
    }

    if (app && $('appEditForm')) {
      $('appEditForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await api(`/admin/apps/${encodeURIComponent(app.app_id)}`, {
            method: 'PUT',
            body: Object.fromEntries(fd.entries()),
          });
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
          <div class="field"><label>软件唯一 ID (英文/数字) *</label><input name="app_id" class="mono" required placeholder="如 ai_writer" /></div>
          <div class="field"><label>软件中文/品牌名称 *</label><input name="app_name" required placeholder="如 妙笔 AI 写作" /></div>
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
          state.selectedAppId = res.app?.app_id || state.selectedAppId;
          toast('新软件接入成功！可在「全局与接入台」一键复制接入文档', 'ok');
          refreshCurrentView();
        } catch (err) { toast(err.message, 'err'); }
      });
    });
  }

  function renderEmailStudio() {
    const app = currentApp();
    if (!app) return;
    const isReset = state.emailPurpose === 'reset';
    const curSubject = isReset ? app.reset_subject : app.signup_subject;
    const curHtml = (isReset ? app.reset_html : app.signup_html) || buildDefaultEmailTemplate(app, state.emailPurpose);
    const root = $('viewRoot');

    root.innerHTML = `
      <div class="section-head">
        <div>
          <h2>邮件发信与可视化模板工坊</h2>
          <p>每个软件独立发件名称与品牌 HTML 模板，左侧修改右侧实时预览，支持实弹测试发信</p>
        </div>
        <div class="head-actions">${renderAppSelectorBar()}</div>
      </div>

      <div class="card">
        <div class="card-head">
          <div><h3>发信通道配置 (${esc(app.app_name)})</h3><p>留空独立 Key 时自动沿用全局默认 Resend 发信通道</p></div>
          <span class="badge ${app.email_ready ? 'b-green' : 'b-amber'}">${app.email_ready ? '● 发信通道就绪' : '○ 尚未配置'}</span>
        </div>
        <div class="card-body">
          <div class="form-grid">
            <div class="field"><label>发件人显示名称</label><input id="emSenderName" value="${esc(app.sender_name)}" /></div>
            <div class="field"><label>发件邮箱（留空则继承全局默认）</label><input id="emSenderEmail" value="${esc(app.sender_email)}" placeholder="onboarding@resend.dev 或 noreply@yourdomain.com" /></div>
            <div class="field span-2">
              <label>独立 Resend API Key（可选，当前：${esc(app.resend_api_key_masked || '继承全局默认')}）</label>
              <input id="emResendKey" type="password" placeholder="如需为该软件单独使用另一把 re_xxx 密钥再填写，否则留空" />
            </div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div class="filter-pills" id="emPurposePills">
            <button type="button" class="fpill${!isReset ? ' active' : ''}" data-p="signup">注册验证码模板</button>
            <button type="button" class="fpill${isReset ? ' active' : ''}" data-p="reset">重置密码模板</button>
          </div>
          <div style="display:flex;gap:8px;align-items:center">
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
                <label>邮件标题（支持 {{CODE}} / {{APP_NAME}} 变量）</label>
                <input id="emSubject" value="${esc(curSubject)}" />
              </div>
              <div class="field">
                <label>HTML 模板源码（实时联动右侧预览）</label>
                <textarea id="emHtml" class="mono" style="min-height:430px;font-size:12px">${esc(curHtml)}</textarea>
              </div>
            </div>
            <div class="form-stack">
              <div style="font-size:12px;color:var(--muted)">实时邮件预览（模拟验证码 <strong class="mono">849206</strong>）</div>
              <div class="preview-frame-wrap">
                <iframe id="emFrame" class="preview-frame${state.emailDevice === 'mobile' ? ' mobile' : ''}" sandbox="allow-same-origin"></iframe>
              </div>
              <div style="display:flex;gap:8px">
                <input id="emTestTo" class="search-input" style="flex:1;min-width:0" value="${esc(state.adminEmail)}" placeholder="输入收件邮箱实弹测试当前模板..." />
                <button type="button" id="btnSendTest" class="btn btn-blue btn-sm">发送测试邮件</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    bindInlineAppPicker(() => renderEmailStudio());

    const updatePreview = () => {
      const html = $('emHtml').value
        .replace(/\{\{\s*(CODE|\.Token)\s*\}\}/g, '849206')
        .replace(/\{\{\s*APP_NAME\s*\}\}/g, app.app_name);
      $('emFrame').srcdoc = html;
    };
    updatePreview();
    $('emHtml').addEventListener('input', updatePreview);

    root.querySelectorAll('#emPurposePills .fpill').forEach((b) => {
      b.addEventListener('click', () => { state.emailPurpose = b.dataset.p; renderEmailStudio(); });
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
      updatePreview();
      toast('已载入高定苹果风模板，点击「保存」生效');
    });

    $('btnSaveEmail').addEventListener('click', async () => {
      const payload = {
        sender_name: $('emSenderName').value.trim(),
        sender_email: $('emSenderEmail').value.trim(),
        resend_api_key: $('emResendKey').value.trim(),
      };
      if (isReset) {
        payload.reset_subject = $('emSubject').value;
        payload.reset_html = $('emHtml').value;
      } else {
        payload.signup_subject = $('emSubject').value;
        payload.signup_html = $('emHtml').value;
      }
      try {
        await api(`/admin/apps/${encodeURIComponent(app.app_id)}`, { method: 'PUT', body: payload });
        await loadDashboard();
        toast('发信配置与模板已保存', 'ok');
        renderEmailStudio();
      } catch (err) { toast(err.message, 'err'); }
    });

    $('btnSendTest').addEventListener('click', async () => {
      const to = $('emTestTo').value.trim();
      if (!to) return toast('请填写测试收件邮箱', 'err');
      $('btnSendTest').disabled = true;
      try {
        await api('/admin/test-email', {
          method: 'POST',
          body: {
            app_id: app.app_id,
            to_email: to,
            purpose: state.emailPurpose,
            preview_subject: $('emSubject').value,
            preview_html: $('emHtml').value,
          },
        });
        toast('测试邮件已发送至 ' + to, 'ok');
      } catch (err) { toast(err.message, 'err'); }
      finally { $('btnSendTest').disabled = false; }
    });
  }

  function renderCommunity() {
    const app = currentApp();
    if (!app) return;
    const root = $('viewRoot');
    root.innerHTML = `
      <div class="section-head">
        <div>
          <h2>社群二维码与热更新公告</h2>
          <p>修改后所有客户端下次启动自动热生效，无需重新打包安装包</p>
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
              <div class="field"><label>社群二维码图片 URL</label><input id="cmQr" value="${esc(app.community_qr_url)}" placeholder="https://.../community-qr.png" /></div>
              <div class="divider"></div>
              <div class="toggle-row">
                <div><strong>启用客户端实时公告</strong><span>开启后用户打开软件顶部将显示此公告通知</span></div>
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
              <img id="pvQr" src="${esc(app.community_qr_url || '../assets/community-qr.png')}" alt="QR Preview" />
              <span style="font-size:11.5px;color:var(--muted)">微信扫码入群 · 免重打包实时同步</span>
            </div>
          </div>
        </div>
      </div>
    `;

    bindInlineAppPicker(() => renderCommunity());

    const syncPv = () => {
      $('pvTitle').textContent = $('cmTitle').value || '交流社群';
      $('pvSlogan').textContent = $('cmSlogan').value || '';
      if ($('cmQr').value.trim()) $('pvQr').src = $('cmQr').value.trim();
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

  async function loadSecurity() {
    const [oRes, tRes, aRes] = await Promise.all([
      api(`/admin/otps?app_id=${encodeURIComponent(state.appFilter)}&limit=80`),
      api(`/admin/telemetry?app_id=${encodeURIComponent(state.appFilter)}&event=${encodeURIComponent(state.telemetry.event)}&limit=100`),
      api('/admin/audit-logs?limit=80'),
    ]);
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
          const expired = new Date(o.expires_at).getTime() < now;
          return `<tr>
            <td><span class="badge b-blue">${esc(appNameOf(o.app_id))}</span></td>
            <td class="mono">${esc(o.email)}</td>
            <td><span class="badge ${o.purpose === 'reset' ? 'b-amber' : 'b-gray'}">${o.purpose === 'reset' ? '重置密码' : '注册验证'}</span></td>
            <td class="tnum">${o.attempts || 0} / 5</td>
            <td>${expired ? '<span class="badge b-gray">已过期</span>' : '<span class="badge b-green">有效中</span>'}</td>
            <td class="tnum" style="color:var(--muted)">${fmtDate(o.created_at)}</td>
          </tr>`;
        }).join('') : '<tr><td colspan="6" class="empty">暂无待验证的验证码记录</td></tr>'}</tbody>
      </table>`;
    } else if (sub === 'telemetry') {
      tableHtml = `<table>
        <thead><tr><th>软件</th><th>事件</th><th>设备 ID</th><th>系统</th><th>版本</th><th>关联邮箱</th><th>时间</th></tr></thead>
        <tbody>${state.telemetry.rows.length ? state.telemetry.rows.map((ev) => `
          <tr>
            <td><span class="badge b-blue">${esc(appNameOf(ev.app_id))}</span></td>
            <td><span class="badge ${ev.event_name === 'signup' ? 'b-green' : ev.event_name === 'login' ? 'b-purple' : 'b-gray'}">${esc(ev.event_name)}</span></td>
            <td class="mono" style="font-size:11.5px;color:var(--muted)">${esc(ev.install_id.slice(0, 14))}…</td>
            <td>${esc(ev.platform)}</td>
            <td class="mono">v${esc(ev.app_version)}</td>
            <td class="mono" style="font-size:12px">${esc(ev.user_email || '—')}</td>
            <td class="tnum" style="color:var(--muted)">${fmtDate(ev.created_at)}</td>
          </tr>
        `).join('') : '<tr><td colspan="7" class="empty">暂无客户端活跃事件</td></tr>'}</tbody>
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
          <p>按软件配置防刷策略，全程审计验证码异常、客户端事件与管理员操作</p>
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
                <div><strong>Cloudflare Turnstile 人机验证</strong><span>发送验证码前强制完成前沿无感人机核验</span></div>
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
              <button type="button" class="fpill${sub === 'otps' ? ' active' : ''}" data-s="otps">验证码记录 (${state.otps.length})</button>
              <button type="button" class="fpill${sub === 'telemetry' ? ' active' : ''}" data-s="telemetry">客户端活跃流 (${state.telemetry.rows.length})</button>
              <button type="button" class="fpill${sub === 'audit' ? ' active' : ''}" data-s="audit">管理员审计日志 (${state.auditLogs.length})</button>
            </div>
          </div>
          <div class="toolbar-r">
            ${sub === 'otps' ? '<button type="button" id="btnCleanOtp" class="btn btn-soft btn-sm">清理过期验证码</button>' : ''}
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
        try { await api('/admin/otps/expired', { method: 'DELETE' }); toast('已清理全部过期验证码', 'ok'); loadSecurity(); }
        catch (err) { toast(err.message, 'err'); }
      });
    }
    if ($('secForm')) {
      $('secForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await api(`/admin/apps/${encodeURIComponent(app.app_id)}`, {
            method: 'PUT',
            body: {
              turnstile_enabled: $('scTurn').checked,
              allow_disposable_email: !$('scBlockDisp').checked,
              otp_cooldown_sec: Number($('scCool').value) || 60,
              otp_hourly_limit: Number($('scHour').value) || 5,
            },
          });
          await loadDashboard();
          toast('防刷风控策略已更新', 'ok');
        } catch (err) { toast(err.message, 'err'); }
      });
    }
  }

  async function loadSettings() {
    const res = await api('/admin/settings');
    state.globalSettings = res.settings;
    renderSettings();
  }

  function buildSdkPrompt(app) {
    const base = window.location.origin;
    const siteKey = (state.globalSettings && state.globalSettings.turnstile_site_key) || '';
    return `请将当前项目接入我的统一云端中台（零密钥前端架构）：
- HUB_BASE_URL: ${base}
- APP_ID: ${app.app_id}
- TURNSTILE_SITE_KEY: ${siteKey}
- 商业化会员模式: ${app.billing_enabled ? '已开启（需对接套餐展示与激活码兑换）' : '免费开源模式'}

核心云端接口（无需携带任何后端密钥）：
1. 拉取热更新/公告/套餐/二维码：GET  ${base}/api/app-config?app_id=${app.app_id}
2. 发送注册验证码：POST ${base}/api/auth/send-otp        { app_id, email, captcha_token }
3. 邮箱验证码注册：POST ${base}/api/auth/register        { app_id, email, password, code, display_name }
4. 邮箱登录（返回 membershipTier & 封禁状态）：POST ${base}/api/auth/login { app_id, email, password }
5. 忘记密码重置：POST ${base}/api/auth/send-reset-otp & ${base}/api/auth/reset-password
6. 查询实时会员状态：GET  ${base}/api/membership/status?app_id=${app.app_id}&email=...
7. 激活码/卡密兑换升级会员：POST ${base}/api/membership/redeem { app_id, email, code }
8. 启动活跃度上报：POST ${base}/api/telemetry            { app_id, install_id, event_name, platform, app_version }
9. Cloudflare Turnstile 桌面端桥接页：${base}/verify/?sitekey=${siteKey}`;
  }

  function renderSettings() {
    const gs = state.globalSettings || {};
    const app = currentApp();
    const root = $('viewRoot');
    root.innerHTML = `
      <div class="section-head">
        <div>
          <h2>平台全局设置与新软件一键接入台</h2>
          <p>配置全平台默认发信与人机验证底座，未来每开发一个新软件 3 分钟复制接入</p>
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
              <div class="field"><label>默认发件邮箱（买好域名后在此一键换成 noreply@你的域名）</label><input id="gsFrom" value="${esc(gs.default_sender_email)}" /></div>
              <div class="field"><label>默认 Resend API Key（当前：${esc(gs.default_resend_masked || '未配置')}）</label><input id="gsResend" type="password" placeholder="不修改请留空" /></div>
              <button type="submit" class="btn btn-primary">保存全局底座配置</button>
            </form>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3>管理员安全密码</h3></div>
          <div class="card-body">
            <form id="passForm" class="form-stack">
              <div class="field"><label>管理员登录账号</label><input value="${esc(gs.admin_email)}" disabled /></div>
              <div class="field"><label>当前密码</label><input id="pwOld" type="password" required /></div>
              <div class="field"><label>新密码（至少 8 位）</label><input id="pwNew" type="password" minlength="8" required /></div>
              <button type="submit" class="btn btn-soft">修改管理员密码</button>
            </form>
          </div>
        </div>
      </div>

      ${app ? `
      <div class="card">
        <div class="card-head">
          <div><h3>🚀 新软件 3 分钟 AI 接入指南生成器</h3><p>切换目标软件，复制下方提示词直接发给 Codex / Antigravity 即可完成全栈接入</p></div>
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
        await api('/admin/change-password', {
          method: 'POST',
          body: { old_password: $('pwOld').value, new_password: $('pwNew').value },
        });
        $('pwOld').value = '';
        $('pwNew').value = '';
        toast('管理员密码已修改', 'ok');
      } catch (err) { toast(err.message, 'err'); }
    });

    if ($('btnCopySdk')) {
      $('btnCopySdk').addEventListener('click', () => {
        navigator.clipboard.writeText($('sdkBox').textContent);
        toast('已复制接入指令到剪贴板', 'ok');
      });
    }
  }

  async function refreshCurrentView() {
    $('pageTitle').textContent = TAB_META[state.tab] || '控制台';
    document.querySelectorAll('#sbNav .nav-item').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === state.tab);
    });
    try {
      if (!state.dashboard || state.tab === 'overview') await loadDashboard();
      if (state.tab === 'overview') renderOverview();
      else if (state.tab === 'users') await loadUsers();
      else if (state.tab === 'billing') await loadBilling();
      else if (state.tab === 'orders') await loadOrders();
      else if (state.tab === 'apps') renderApps();
      else if (state.tab === 'email') renderEmailStudio();
      else if (state.tab === 'community') renderCommunity();
      else if (state.tab === 'security') await loadSecurity();
      else if (state.tab === 'settings') await loadSettings();
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  function switchTab(tab) {
    state.tab = tab;
    localStorage.setItem('ck_admin_tab', tab);
    $('sidebar').classList.remove('mobile-open');
    refreshCurrentView();
  }

  const CMD_ITEMS = [
    { name: '全局数据大盘', sub: '查看注册量、DAU、营收趋势', run: () => switchTab('overview') },
    { name: '用户与会员管理', sub: '搜索、封禁、会员续期、导出 CSV', run: () => switchTab('users') },
    { name: '套餐与卡密工厂', sub: '配置月卡/年卡/终身版、批量制卡', run: () => switchTab('billing') },
    { name: '批量生成会员卡密', sub: '快捷弹窗制卡', run: () => { switchTab('billing'); setTimeout(openGenLicensesModal, 120); } },
    { name: '订单与收款流水', sub: '查看卡密兑换与人工录单', run: () => switchTab('orders') },
    { name: '应用矩阵与发版', sub: '管理软件、从 GitHub 一键同步下载链接', run: () => switchTab('apps') },
    { name: '接入一款新软件', sub: '创建独立隔离的新应用', run: () => openCreateAppModal() },
    { name: '邮件模板可视化工坊', sub: '左右分栏实时预览与测试发信', run: () => switchTab('email') },
    { name: '社群二维码与热更新公告', sub: '免重打包实时修改弹窗公告', run: () => switchTab('community') },
    { name: '安全风控与审计日志', sub: '防刷配置、验证码监控与操作审计', run: () => switchTab('security') },
    { name: '全局设置与 AI 接入台', sub: '一键复制新软件对接提示词', run: () => switchTab('settings') },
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
  $('cmdInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const first = $('cmdList').querySelector('.cmd-item');
      if (first) first.click();
    }
  });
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
  $('btnLogout').addEventListener('click', () => logout(false));
  $('btnAddAppQuick').addEventListener('click', openCreateAppModal);

  $('globalAppSelect').addEventListener('change', async (e) => {
    state.appFilter = e.target.value;
    if (state.appFilter !== 'all') state.selectedAppId = state.appFilter;
    renderAppPicker();
    await loadDashboard();
    await refreshCurrentView();
  });

  document.querySelectorAll('#sbNav .nav-item').forEach((b) => {
    b.addEventListener('click', () => switchTab(b.dataset.tab));
  });

  document.querySelectorAll('#rangeSeg button').forEach((b) => {
    b.addEventListener('click', async () => {
      state.days = Number(b.dataset.days) || 14;
      document.querySelectorAll('#rangeSeg button').forEach((x) => x.classList.toggle('active', x === b));
      await loadDashboard();
      if (state.tab === 'overview') renderOverview();
    });
  });

  async function enterConsole() {
    $('loginView').classList.add('hidden');
    $('appShell').classList.remove('hidden');
    $('adminEmailDisplay').textContent = state.adminEmail || '管理员';
    await loadDashboard();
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
      localStorage.setItem('ck_admin_token', res.token);
      localStorage.setItem('ck_admin_email', res.email);
      await enterConsole();
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove('hidden');
    } finally {
      $('loginBtn').disabled = false;
    }
  });

  if (state.token) {
    enterConsole().catch(() => logout(true));
  }
})();
