import {
  RESEND_DAILY_LIMIT, RESERVED_APP_IDS, computeEffectiveMembership, isValidEmail, jsonRes,
  loadAppConfig, maskLicenseCode, pbkdf2Hash, randomHex, randomLicenseCode, requireRateLimit,
  safeAppRow, safeUserRow, sbFetch, sbRpc, sendBrandedEmail, timingSafeEq, verifyAdminSession,
  writeAudit,
} from './utils.ts';

export async function handleAdminRoute(
  request: Request,
  route: string,
  method: string,
  url: URL,
  body: Record<string, any>,
  settings: any,
  corsOrigin = '*'
) {
  const resJson = (data: unknown, status = 200) => jsonRes(data, status, true, corsOrigin);

  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const adminCheck = await verifyAdminSession(token, settings);
  if (!adminCheck.ok) return resJson({ ok: false, error: adminCheck.error }, adminCheck.status);
  const adminEmail = adminCheck.email;
  const adminSessionId = adminCheck.sessionId;

  if (route === 'admin/logout' && method === 'POST') {
    const rev = await sbFetch(`admin_sessions?id=eq.${encodeURIComponent(adminSessionId)}&revoked_at=is.null`, {
      method: 'PATCH',
      body: { revoked_at: new Date().toISOString() },
      prefer: 'return=representation',
    });
    if (!rev.ok) return resJson({ ok: false, cloudRevoked: false, error: '退出撤销会话失败，请重试' }, 503);
    let confirmed = Array.isArray(rev.data) && rev.data.length >= 1;
    if (!confirmed) {
      const check = await sbFetch(`admin_sessions?id=eq.${encodeURIComponent(adminSessionId)}&select=id,revoked_at,expires_at&limit=1`);
      if (!check.ok) return resJson({ ok: false, cloudRevoked: false, error: '无法确认云端会话撤销状态，请重试' }, 503);
      const row = Array.isArray(check.data) ? check.data[0] : null;
      confirmed = !row || Boolean(row.revoked_at) || new Date(row.expires_at).getTime() <= Date.now();
    }
    if (!confirmed) return resJson({ ok: false, cloudRevoked: false, error: '云端管理员会话未能确认撤销，请重试' }, 503);
    await writeAudit(adminEmail, 'admin.logout', '', adminSessionId.slice(0, 8), '退出当前管理员会话');
    return resJson({ ok: true, cloudRevoked: true, message: '当前管理员会话已在服务端撤销' });
  }

  if (route === 'admin/logout-all' && method === 'POST') {
    const rpcRes = await sbRpc('rpc_admin_revoke_all_sessions', { p_admin_email: adminEmail });
    if (!rpcRes.ok || !rpcRes.data?.ok) return resJson({ ok: false, error: '注销失败，请重试' }, 503);
    return resJson({ ok: true, message: '已使所有管理员会话立即失效' });
  }

  if (route === 'admin/settings' && method === 'GET') {
    return resJson({
      ok: true,
      settings: {
        admin_email: settings.admin_email,
        turnstile_site_key: settings.turnstile_site_key || '',
        turnstile_secret_masked: settings.turnstile_secret_key ? '已配置 (***' + String(settings.turnstile_secret_key).slice(-4) + ')' : '',
        default_sender_email: settings.default_sender_email || '',
        default_resend_masked: settings.default_resend_api_key ? '已配置 (***' + String(settings.default_resend_api_key).slice(-4) + ')' : '',
        updated_at: settings.updated_at,
      },
    });
  }

  if (route === 'admin/settings' && method === 'PUT') {
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (typeof body.turnstile_site_key === 'string') patch.turnstile_site_key = body.turnstile_site_key.trim();
    if (typeof body.turnstile_secret_key === 'string' && body.turnstile_secret_key.trim()) patch.turnstile_secret_key = body.turnstile_secret_key.trim();
    if (typeof body.default_sender_email === 'string') patch.default_sender_email = body.default_sender_email.trim();
    if (typeof body.default_resend_api_key === 'string' && body.default_resend_api_key.trim()) patch.default_resend_api_key = body.default_resend_api_key.trim();
    const res = await sbFetch('hub_settings?id=eq.1', { method: 'PATCH', body: patch, prefer: 'return=minimal' });
    if (!res.ok) return resJson({ ok: false, error: '保存全局设置失败' }, 500);
    await writeAudit(adminEmail, 'settings.update', '', 'global', '更新全局人机验证 / 默认发信配置');
    return resJson({ ok: true, message: '全局配置已保存' });
  }

  if (route === 'admin/change-password' && method === 'POST') {
    const oldPassword = String(body.old_password || '');
    const newPassword = String(body.new_password || '');
    if (newPassword.length < 8 || newPassword.length > 128) return resJson({ ok: false, error: '新密码需 8~128 位' }, 400);
    const oldHash = await pbkdf2Hash(oldPassword, settings.admin_password_salt);
    if (!timingSafeEq(oldHash, settings.admin_password_hash)) return resJson({ ok: false, error: '当前管理员密码不正确' }, 401);
    const nextSalt = randomHex(16);
    const nextHash = await pbkdf2Hash(newPassword, nextSalt);
    const rpcRes = await sbRpc('rpc_admin_change_password', {
      p_admin_email: adminEmail,
      p_expected_hash: settings.admin_password_hash,
      p_new_salt: nextSalt,
      p_new_hash: nextHash,
    });
    if (!rpcRes.ok || !rpcRes.data) return resJson({ ok: false, error: '修改密码失败，请重试' }, 503);
    if (!rpcRes.data.ok) return resJson({ ok: false, error: rpcRes.data.error }, rpcRes.data.status || 409);
    return resJson({ ok: true, relogin_required: true, message: '密码已更新，所有旧会话已失效，请用新密码重新登录' });
  }

  if (route === 'admin/dashboard' && method === 'GET') {
    const appFilter = (url.searchParams.get('app_id') || 'all').trim().toLowerCase();
    const days = Math.max(1, Math.min(90, Number(url.searchParams.get('days')) || 14));
    const sinceIso = new Date(Date.now() - days * 86400_000).toISOString();
    const dayAgoIso = new Date(Date.now() - 86400_000).toISOString();
    const appQ = appFilter !== 'all' ? `&app_id=eq.${encodeURIComponent(appFilter)}` : '';

    const [appsRes, usersRes, allUsersRes, eventsRes, allEventsRes, otpLogsRes, globalOtpLogsRes, openFeedbackRes, finRes, licensesRes] = await Promise.all([
      sbFetch('app_configs?order=created_at.asc'),
      sbFetch(`app_users?select=id,app_id,email,display_name,is_banned,membership_tier,membership_type,membership_expires_at,created_at,last_login_at${appQ}&order=created_at.desc&limit=5000`),
      sbFetch('app_users?select=id,app_id,is_banned,membership_tier,membership_type,membership_expires_at,created_at&order=created_at.desc&limit=10000'),
      sbFetch(`app_telemetry?select=app_id,install_id,event_name,platform,app_version,created_at&created_at=gte.${encodeURIComponent(sinceIso)}${appQ}&order=created_at.desc&limit=10000`),
      sbFetch(`app_telemetry?select=app_id,install_id,event_name,created_at&created_at=gte.${encodeURIComponent(new Date(Date.now() - 7 * 86400_000).toISOString())}&order=created_at.desc&limit=10000`),
      sbFetch(`otp_send_logs?select=id,app_id,status,created_at&status=eq.sent&created_at=gte.${encodeURIComponent(dayAgoIso)}${appQ}&limit=5000`),
      sbFetch(`otp_send_logs?select=id&status=eq.sent&created_at=gte.${encodeURIComponent(dayAgoIso)}&limit=5000`),
      sbFetch(`app_feedback?select=id&status=eq.open${appQ}&limit=5000`),
      sbRpc('rpc_admin_financial_summary', { p_app_id: appFilter, p_days: days }),
      sbFetch(`app_license_keys?select=id,app_id,status${appQ}&order=created_at.desc&limit=5000`),
    ]);

    if (!appsRes.ok || !usersRes.ok || !finRes.ok || !finRes.data?.ok) {
      return resJson({ ok: false, error: '大盘数据源查询异常，请稍后重试' }, 503);
    }

    const apps = (Array.isArray(appsRes.data) ? appsRes.data : []).map((a: any) => safeAppRow(a, settings));
    const users = Array.isArray(usersRes.data) ? usersRes.data : [];
    const allUsers = Array.isArray(allUsersRes.data) ? allUsersRes.data : [];
    const events = Array.isArray(eventsRes.data) ? eventsRes.data : [];
    const allEvents7d = Array.isArray(allEventsRes.data) ? allEventsRes.data : [];
    const otps24h = Array.isArray(otpLogsRes.data) ? otpLogsRes.data.length : 0;
    const globalOtps24h = Array.isArray(globalOtpLogsRes.data) ? globalOtpLogsRes.data.length : otps24h;
    const feedbackOpenCount = Array.isArray(openFeedbackRes.data) ? openFeedbackRes.data.length : 0;
    const fin = finRes.data;
    const licenses = Array.isArray(licensesRes.data) ? licensesRes.data : [];

    const now = Date.now();
    const todayStr = new Date().toISOString().slice(0, 10);
    const dauSet = new Set<string>();
    const wauSet = new Set<string>();
    const totalInstallSet = new Set<string>();
    let opens7d = 0;
    const platformMap = new Map<string, Set<string>>();
    const versionMap = new Map<string, Set<string>>();

    for (const ev of events) {
      const ts = new Date(ev.created_at).getTime();
      const devKey = `${ev.app_id}:${ev.install_id}`;
      totalInstallSet.add(devKey);
      if (now - ts <= 86400_000) dauSet.add(devKey);
      if (now - ts <= 7 * 86400_000) {
        wauSet.add(devKey);
        if (ev.event_name === 'app_open') opens7d += 1;
      }
      if (!platformMap.has(ev.platform)) platformMap.set(ev.platform, new Set());
      platformMap.get(ev.platform)!.add(devKey);
      if (!versionMap.has(ev.app_version)) versionMap.set(ev.app_version, new Set());
      versionMap.get(ev.app_version)!.add(devKey);
    }

    const activeMembers = users.filter((u: any) => !u.is_banned && computeEffectiveMembership(u).active).length;
    const revenueByCurrency: Record<string, number> = fin.revenue_by_currency || {};
    const dailyRevRows: any[] = Array.isArray(fin.daily_revenue) ? fin.daily_revenue : [];

    const appBreakdown = apps.map((a: any) => {
      const uList = allUsers.filter((u: any) => u.app_id === a.app_id);
      const eList = allEvents7d.filter((e: any) => e.app_id === a.app_id);
      return {
        app_id: a.app_id, app_name: a.app_name, latest_version: a.latest_version, is_archived: Boolean(a.is_archived),
        billing_enabled: Boolean(a.billing_enabled), email_ready: a.email_ready,
        turnstile_enabled: Boolean(a.turnstile_enabled), users_count: uList.length,
        paid_count: uList.filter((u: any) => !u.is_banned && computeEffectiveMembership(u).active).length,
        banned_count: uList.filter((u: any) => u.is_banned).length,
        dau_24h: new Set(eList.filter((e: any) => now - new Date(e.created_at).getTime() <= 86400_000).map((e: any) => e.install_id)).size,
        wau_7d: new Set(eList.map((e: any) => e.install_id)).size,
        opens_7d: eList.filter((e: any) => e.event_name === 'app_open').length,
      };
    });

    const dailyTrend = [];
    for (let i = days - 1; i >= 0; i--) {
      const day = new Date(now - i * 86400_000).toISOString().slice(0, 10);
      const dayDau = new Set<string>();
      let dayOpens = 0;
      for (const ev of events) {
        if (String(ev.created_at).slice(0, 10) === day) {
          dayDau.add(`${ev.app_id}:${ev.install_id}`);
          if (ev.event_name === 'app_open') dayOpens += 1;
        }
      }
      const cnyRev = dailyRevRows.find((r) => r.day === day && r.currency === 'CNY')?.amount_cents || 0;
      dailyTrend.push({
        day,
        dau: dayDau.size,
        signups: users.filter((u: any) => String(u.created_at).slice(0, 10) === day).length,
        opens: dayOpens,
        revenue_cents: Number(cnyRev) || 0,
      });
    }

    return resJson({
      ok: true,
      filter_app_id: appFilter,
      truncated: users.length >= 5000 || events.length >= 10000,
      summary: {
        total_users: users.length,
        today_signups: users.filter((u: any) => String(u.created_at).slice(0, 10) === todayStr).length,
        paid_members: activeMembers,
        banned_users: users.filter((u: any) => u.is_banned).length,
        dau_24h: dauSet.size,
        wau_7d: wauSet.size,
        total_installs: totalInstallSet.size,
        opens_7d: opens7d,
        otps_24h: otps24h,
        global_otps_24h: globalOtps24h,
        otp_daily_limit: RESEND_DAILY_LIMIT,
        feedback_open_count: feedbackOpenCount,
        total_revenue_cents: Number(revenueByCurrency.CNY) || 0,
        revenue_by_currency: revenueByCurrency,
        paid_orders_count: Number(fin.paid_cash_orders_count) || 0,
        licenses_unused: licenses.filter((k: any) => k.status === 'unused').length,
        licenses_redeemed: licenses.filter((k: any) => k.status === 'redeemed').length,
      },
      global_status: {
        turnstile_site_key: settings.turnstile_site_key || '',
        turnstile_ready: Boolean(settings.turnstile_site_key && settings.turnstile_secret_key),
        default_email_ready: Boolean(settings.default_resend_api_key && settings.default_sender_email),
        default_sender_email: settings.default_sender_email || '',
        admin_email: settings.admin_email,
      },
      apps,
      app_breakdown: appBreakdown,
      daily_trend: dailyTrend,
      platforms: Array.from(platformMap.entries()).map(([platform, s]) => ({ platform, count: s.size })).sort((a, b) => b.count - a.count),
      versions: Array.from(versionMap.entries()).map(([app_version, s]) => ({ app_version, count: s.size })).sort((a, b) => b.count - a.count),
    });
  }

  if (route === 'admin/users' && method === 'GET') {
    const appFilter = (url.searchParams.get('app_id') || 'all').trim().toLowerCase();
    const statusFilter = (url.searchParams.get('status') || 'all').trim().toLowerCase();
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
    const pageSize = Math.max(5, Math.min(100, Number(url.searchParams.get('page_size')) || 25));
    let query = 'app_users?select=id,app_id,email,display_name,avatar_id,is_banned,ban_reason,admin_note,membership_tier,membership_type,membership_expires_at,created_at,last_login_at&order=created_at.desc,id.desc&limit=5000';
    if (appFilter !== 'all') query += `&app_id=eq.${encodeURIComponent(appFilter)}`;
    const res = await sbFetch(query);
    if (!res.ok) return resJson({ ok: false, error: '查询用户列表失败' }, 503);
    let rows = (Array.isArray(res.data) ? res.data : []).map((u: any) => safeUserRow(u)!);
    if (statusFilter === 'banned') rows = rows.filter((u) => u.is_banned);
    else if (statusFilter === 'active') rows = rows.filter((u) => !u.is_banned);
    else if (statusFilter === 'paid') rows = rows.filter((u) => !u.is_banned && u.membership_active);
    else if (statusFilter === 'free') rows = rows.filter((u) => !u.membership_active);
    if (q) {
      rows = rows.filter((u) =>
        u.email.toLowerCase().includes(q) ||
        u.display_name.toLowerCase().includes(q) ||
        u.admin_note.toLowerCase().includes(q)
      );
    }
    const start = (page - 1) * pageSize;
    return resJson({ ok: true, total: rows.length, page, page_size: pageSize, users: rows.slice(start, start + pageSize) });
  }

  if (route === 'admin/users' && method === 'POST') {
    const appId = String(body.app_id || '').trim().toLowerCase();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const displayName = String(body.display_name || '').trim() || email.split('@')[0];
    const adminNote = String(body.admin_note || '').trim();
    const memType = String(body.membership_type || 'free').trim().toLowerCase();
    const tier = memType === 'lifetime' ? 'lifetime' : memType === 'timed' ? (String(body.membership_tier || 'pro').trim().toLowerCase() || 'pro') : 'free';
    const days = Math.max(0, Math.round(Number(body.grant_days) || 0));
    if (!appId) return resJson({ ok: false, error: '请选择有效的所属应用' }, 400);
    if (!isValidEmail(email) || password.length < 8 || password.length > 128) {
      return resJson({ ok: false, error: '请输入有效邮箱和 8~128 位初始密码' }, 400);
    }
    const passSalt = randomHex(16);
    const passHash = await pbkdf2Hash(password, passSalt);
    const rpcRes = await sbRpc('rpc_admin_create_user_atomic', {
      p_app_id: appId, p_email: email, p_display_name: displayName,
      p_password_salt: passSalt, p_password_hash: passHash, p_admin_note: adminNote,
      p_mem_type: memType, p_mem_tier: tier, p_grant_days: days, p_actor: adminEmail,
    });
    if (!rpcRes.ok || !rpcRes.data) return resJson({ ok: false, error: '创建账号事务失败' }, 503);
    if (!rpcRes.data.ok) return resJson({ ok: false, error: rpcRes.data.error }, rpcRes.data.status || 400);
    return resJson({ ok: true, user: safeUserRow(rpcRes.data.user) });
  }

  if (route.startsWith('admin/users/') && route.endsWith('/membership') && method === 'POST') {
    const userId = decodeURIComponent(route.slice('admin/users/'.length, -'/membership'.length));
    const appId = String(body.app_id || '').trim().toLowerCase();
    if (!appId) return resJson({ ok: false, error: '缺少 app_id' }, 400);
    const rpcRes = await sbRpc('rpc_admin_grant_membership_v4', {
      p_app_id: appId,
      p_user_id: userId,
      p_tier: String(body.membership_tier || 'pro').trim().toLowerCase(),
      p_type: String(body.membership_type || 'timed').trim().toLowerCase(),
      p_grant_days: Math.round(Number(body.grant_days) || 0),
      p_actor: adminEmail,
      p_note: String(body.note || '').trim(),
      p_force_downgrade: Boolean(body.force_downgrade),
      p_create_order: false,
      p_idempotency_key: String(body.idempotency_key || request.headers.get('X-Idempotency-Key') || '').trim(),
      p_allow_banned: Boolean(body.allow_banned),
    });
    if (!rpcRes.ok || !rpcRes.data) return resJson({ ok: false, error: '会员调整事务失败' }, 503);
    return resJson(rpcRes.data, rpcRes.data.ok ? 200 : (rpcRes.data.status || 400));
  }

  if (route.startsWith('admin/users/') && method === 'PATCH') {
    const userId = decodeURIComponent(route.slice('admin/users/'.length));
    let newSalt: string | null = null;
    let newHash: string | null = null;
    if (typeof body.new_password === 'string' && body.new_password.trim()) {
      const np = body.new_password.trim();
      if (np.length < 8 || np.length > 128) return resJson({ ok: false, error: '重置密码需 8~128 位' }, 400);
      newSalt = randomHex(16);
      newHash = await pbkdf2Hash(np, newSalt);
    }
    const rpcRes = await sbRpc('rpc_admin_update_user_security', {
      p_user_id: userId,
      p_display_name: typeof body.display_name === 'string' ? body.display_name.trim().slice(0, 64) : null,
      p_admin_note: typeof body.admin_note === 'string' ? body.admin_note.trim().slice(0, 500) : null,
      p_is_banned: typeof body.is_banned === 'boolean' ? body.is_banned : null,
      p_ban_reason: typeof body.ban_reason === 'string' ? body.ban_reason.trim().slice(0, 200) : null,
      p_new_salt: newSalt,
      p_new_hash: newHash,
      p_actor: adminEmail,
    });
    if (!rpcRes.ok || !rpcRes.data) return resJson({ ok: false, error: '更新用户事务失败' }, 503);
    if (!rpcRes.data.ok) return resJson({ ok: false, error: rpcRes.data.error }, rpcRes.data.status || 400);
    return resJson({ ok: true, user: safeUserRow(rpcRes.data.user) });
  }

  if (route.startsWith('admin/users/') && method === 'DELETE') {
    return resJson({ ok: false, error: '为保护财务订单与权益流水审计完整性，生产环境已停用用户物理删除，请改用「封禁并强制下线」' }, 405);
  }

  if (route === 'admin/plans' && method === 'GET') {
    const appFilter = (url.searchParams.get('app_id') || 'all').trim().toLowerCase();
    let q = 'app_plans?order=app_id.asc,sort_order.asc,created_at.asc';
    if (appFilter !== 'all') q += `&app_id=eq.${encodeURIComponent(appFilter)}`;
    const res = await sbFetch(q);
    if (!res.ok) return resJson({ ok: false, error: '查询套餐失败' }, 503);
    return resJson({ ok: true, plans: Array.isArray(res.data) ? res.data : [] });
  }

  if (route === 'admin/plans' && method === 'POST') {
    const appId = String(body.app_id || '').trim().toLowerCase();
    const planCode = String(body.plan_code || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    const name = String(body.name || '').trim();
    const entType = body.entitlement_type === 'lifetime' ? 'lifetime' : 'timed';
    const priceCents = Math.max(0, Math.round(Number(body.price_cents) || 0));
    const durationDays = entType === 'lifetime' ? 0 : Math.round(Number(body.duration_days) || 0);
    const features = Array.isArray(body.features) ? body.features.map((f) => String(f).trim()).filter(Boolean) : [];
    if (!appId || !planCode || !name || planCode === 'free') {
      return resJson({ ok: false, error: '应用、有效套餐编码（不可为 free）与名称不能为空' }, 400);
    }
    if (entType === 'timed' && (planCode === 'lifetime' || durationDays <= 0)) {
      return resJson({ ok: false, error: '限时套餐不能使用保留编码 lifetime，且天数必须大于 0' }, 400);
    }
    const res = await sbFetch('app_plans', {
      method: 'POST',
      body: { app_id: appId, plan_code: planCode, name, entitlement_type: entType, price_cents: priceCents, currency: String(body.currency || 'CNY').toUpperCase(), duration_days: durationDays, features, is_active: body.is_active !== false, sort_order: Number(body.sort_order) || 0 },
    });
    if (!res.ok) return resJson({ ok: false, error: '创建套餐失败，编码可能重复' }, 409);
    await writeAudit(adminEmail, 'plan.create', appId, planCode, `新增套餐 ${name} (${entType})`);
    return resJson({ ok: true, plan: Array.isArray(res.data) ? res.data[0] : res.data });
  }

  if (route.startsWith('admin/plans/') && method === 'PUT') {
    const planId = decodeURIComponent(route.slice('admin/plans/'.length));
    const curRes = await sbFetch(`app_plans?id=eq.${encodeURIComponent(planId)}&limit=1`);
    const cur = Array.isArray(curRes.data) ? curRes.data[0] : null;
    if (!cur) return resJson({ ok: false, error: '套餐不存在' }, 404);
    const nextEntType = typeof body.entitlement_type === 'string' && ['timed', 'lifetime'].includes(body.entitlement_type)
      ? body.entitlement_type
      : cur.entitlement_type;
    if (nextEntType === 'timed' && cur.plan_code === 'lifetime') {
      return resJson({ ok: false, error: '编码为 lifetime 的套餐不可改为限时类型' }, 400);
    }
    const patch: Record<string, unknown> = {};
    if (typeof body.name === 'string') patch.name = body.name.trim();
    if ('price_cents' in body) patch.price_cents = Math.max(0, Math.round(Number(body.price_cents) || 0));
    if (typeof body.entitlement_type === 'string' && ['timed', 'lifetime'].includes(body.entitlement_type)) {
      patch.entitlement_type = body.entitlement_type;
      if (body.entitlement_type === 'lifetime') patch.duration_days = 0;
    }
    if ('duration_days' in body && nextEntType !== 'lifetime') {
      const d = Math.round(Number(body.duration_days) || 0);
      if (d <= 0) return resJson({ ok: false, error: '限时套餐天数必须大于 0' }, 400);
      patch.duration_days = d;
    }
    if (Array.isArray(body.features)) patch.features = body.features.map((f) => String(f).trim()).filter(Boolean);
    if (typeof body.is_active === 'boolean') patch.is_active = body.is_active;
    const res = await sbFetch(`app_plans?id=eq.${encodeURIComponent(planId)}`, { method: 'PATCH', body: patch });
    if (!res.ok || !Array.isArray(res.data) || res.data.length !== 1) return resJson({ ok: false, error: '更新套餐失败' }, 500);
    await writeAudit(adminEmail, 'plan.update', cur.app_id || '', cur.plan_code || planId, '更新会员套餐');
    return resJson({ ok: true, plan: res.data[0] });
  }

  if (route.startsWith('admin/plans/') && method === 'DELETE') {
    const planId = decodeURIComponent(route.slice('admin/plans/'.length));
    const res = await sbFetch(`app_plans?id=eq.${encodeURIComponent(planId)}`, { method: 'PATCH', body: { is_active: false } });
    if (!res.ok || !Array.isArray(res.data) || res.data.length !== 1) return resJson({ ok: false, error: '下架套餐失败' }, 500);
    await writeAudit(adminEmail, 'plan.archive', res.data[0].app_id || '', res.data[0].plan_code || planId, '安全下架会员套餐');
    return resJson({ ok: true, message: '套餐已安全下架（保留历史订单关联）' });
  }

  if (route === 'admin/licenses' && method === 'GET') {
    const appFilter = (url.searchParams.get('app_id') || 'all').trim().toLowerCase();
    const statusFilter = (url.searchParams.get('status') || 'all').trim().toLowerCase();
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    let query = 'app_license_keys?order=created_at.desc&limit=500';
    if (appFilter !== 'all') query += `&app_id=eq.${encodeURIComponent(appFilter)}`;
    if (statusFilter !== 'all') query += `&status=eq.${encodeURIComponent(statusFilter)}`;
    const res = await sbFetch(query);
    if (!res.ok) return resJson({ ok: false, error: '查询卡密失败' }, 503);
    let rows = Array.isArray(res.data) ? res.data : [];
    if (q) {
      rows = rows.filter((k: any) =>
        String(k.code || '').toLowerCase().includes(q) ||
        String(k.batch_note || '').toLowerCase().includes(q) ||
        String(k.redeemed_by_email || '').toLowerCase().includes(q)
      );
    }
    const sanitized = rows.map((k: any) => ({
      ...k,
      code: k.status === 'unused' ? k.code : maskLicenseCode(k.code),
      code_masked: maskLicenseCode(k.code),
    }));
    return resJson({ ok: true, licenses: sanitized });
  }

  if (route === 'admin/licenses/generate' && method === 'POST') {
    const appId = String(body.app_id || '').trim().toLowerCase();
    const appCfg = await loadAppConfig(appId);
    if (!appCfg || appCfg.is_archived) return resJson({ ok: false, error: '请选择有效且未归档的软件' }, 400);
    if (!appCfg.billing_enabled) return resJson({ ok: false, error: `请先开启「${appCfg.app_name}」的商业化会员收费总开关后再制卡` }, 400);

    let planId: string | null = null;
    let planCode = String(body.plan_code || '').trim().toLowerCase();
    let planName = String(body.plan_name || '').trim();
    let entType = body.entitlement_type === 'lifetime' ? 'lifetime' : 'timed';
    let durationDays = entType === 'lifetime' ? 0 : Math.round(Number(body.duration_days) || 0);
    let priceCents = Math.max(0, Math.round(Number(body.price_cents) || 0));
    let currency = String(body.currency || appCfg.billing_currency || 'CNY').toUpperCase();

    if (body.plan_id) {
      const pRes = await sbFetch(`app_plans?id=eq.${encodeURIComponent(String(body.plan_id))}&app_id=eq.${encodeURIComponent(appId)}&limit=1`);
      const plan = Array.isArray(pRes.data) ? pRes.data[0] : null;
      if (!plan || !plan.is_active) return resJson({ ok: false, error: '所选套餐不存在或已下架' }, 400);
      planId = plan.id;
      planCode = plan.plan_code;
      planName = plan.name;
      entType = plan.entitlement_type;
      durationDays = plan.duration_days;
      priceCents = plan.price_cents;
      currency = plan.currency;
    }

    if (!planCode || planCode === 'free' || !planName) return resJson({ ok: false, error: '请填写有效套餐等级（不可为 free）和名称' }, 400);
    if (entType === 'timed' && (planCode === 'lifetime' || durationDays <= 0)) {
      return resJson({ ok: false, error: '限时卡密不能使用 lifetime 编码，且天数必须大于 0' }, 400);
    }

    const isGift = Boolean(body.is_gift);
    const bookRevOnRedeem = !isGift && Boolean(body.book_revenue_on_redeem);
    const count = Math.max(1, Math.min(200, Math.round(Number(body.count) || 1)));
    const prefix = String(body.prefix || appId.slice(0, 3) || 'PRO').toUpperCase();
    const batchNote = String(body.batch_note || '').trim();
    const saleRef = String(body.sale_ref || '').trim().slice(0, 120);

    const records = Array.from({ length: count }, () => ({
      app_id: appId, plan_id: planId, code: randomLicenseCode(prefix), plan_code: planCode, plan_name: planName,
      entitlement_type: entType, duration_days: durationDays, price_cents: isGift ? 0 : priceCents,
      currency, is_gift: isGift, book_revenue_on_redeem: bookRevOnRedeem, sale_ref: saleRef, batch_note: batchNote, status: 'unused',
    }));
    const res = await sbFetch('app_license_keys', { method: 'POST', body: records });
    if (!res.ok) return resJson({ ok: false, error: '生成卡密失败' }, 500);
    await writeAudit(adminEmail, 'license.generate', appId, `${count}张`, `批量制卡 ${count} 张「${planName}」${isGift ? '(赠卡)' : bookRevOnRedeem ? '(兑换记实收)' : '(预售履约)'}`);
    return resJson({ ok: true, licenses: Array.isArray(res.data) ? res.data : [] });
  }

  if ((route === 'admin/licenses/preview-redeem' || route === 'admin/licenses/admin-redeem') && method === 'POST') {
    const dryRun = route === 'admin/licenses/preview-redeem';
    const appId = String(body.app_id || '').trim().toLowerCase();
    const email = String(body.email || '').trim().toLowerCase();
    const code = String(body.code || '').trim().toUpperCase();
    if (!appId || !isValidEmail(email) || !code) return resJson({ ok: false, error: '请填写所属软件、已注册邮箱与卡密' }, 400);
    const uRes = await sbFetch(`app_users?app_id=eq.${encodeURIComponent(appId)}&email=eq.${encodeURIComponent(email)}&select=id&limit=1`);
    const u = Array.isArray(uRes.data) ? uRes.data[0] : null;
    if (!u) return resJson({ ok: false, error: '该邮箱尚未在此软件注册' }, 404);
    const rpcRes = await sbRpc('rpc_redeem_license_atomic', {
      p_app_id: appId,
      p_user_id: u.id,
      p_code: code,
      p_idempotency_key: dryRun ? '' : String(body.idempotency_key || request.headers.get('X-Idempotency-Key') || ''),
      p_actor: `admin:${adminEmail}`,
      p_dry_run: dryRun,
    });
    if (!rpcRes.ok || !rpcRes.data) return resJson({ ok: false, error: '卡密核验服务异常' }, 503);
    if (!dryRun && rpcRes.data.ok && !rpcRes.data.idempotent) {
      await writeAudit(adminEmail, 'license.admin_redeem', appId, email, `代客核销卡密 ${maskLicenseCode(code)}`);
    }
    return resJson(rpcRes.data, rpcRes.data.ok ? 200 : (rpcRes.data.status || 400));
  }

  if (route.startsWith('admin/licenses/') && method === 'PATCH') {
    const id = decodeURIComponent(route.slice('admin/licenses/'.length));
    const curRes = await sbFetch(`app_license_keys?id=eq.${encodeURIComponent(id)}&limit=1`);
    const cur = Array.isArray(curRes.data) ? curRes.data[0] : null;
    if (!cur) return resJson({ ok: false, error: '卡密不存在' }, 404);
    if (cur.status === 'redeemed') return resJson({ ok: false, error: '已兑换卡密不可更改状态' }, 409);
    const status = body.status === 'unused' ? 'unused' : 'revoked';
    const res = await sbFetch(`app_license_keys?id=eq.${encodeURIComponent(id)}&status=neq.redeemed`, {
      method: 'PATCH',
      body: { status },
      prefer: 'return=representation',
    });
    if (!res.ok) return resJson({ ok: false, error: '更新卡密失败' }, 500);
    if (!Array.isArray(res.data) || res.data.length !== 1) {
      return resJson({ ok: false, error: '卡密状态已被并发变更（可能已被兑换），操作已取消' }, 409);
    }
    await writeAudit(adminEmail, 'license.status', cur.app_id, maskLicenseCode(cur.code), status === 'revoked' ? '作废卡密' : '恢复卡密');
    return resJson({ ok: true, license: { ...res.data[0], code: status === 'unused' ? res.data[0].code : maskLicenseCode(res.data[0].code) } });
  }

  if (route.startsWith('admin/licenses/') && method === 'DELETE') {
    const id = decodeURIComponent(route.slice('admin/licenses/'.length));
    const curRes = await sbFetch(`app_license_keys?id=eq.${encodeURIComponent(id)}&limit=1`);
    const cur = Array.isArray(curRes.data) ? curRes.data[0] : null;
    if (!cur) return resJson({ ok: false, error: '卡密不存在' }, 404);
    if (cur.status === 'redeemed') return resJson({ ok: false, error: '已兑换卡密属于财务凭证，禁止物理删除' }, 409);
    const res = await sbFetch(`app_license_keys?id=eq.${encodeURIComponent(id)}&status=neq.redeemed`, {
      method: 'DELETE',
      prefer: 'return=representation',
    });
    if (!res.ok) return resJson({ ok: false, error: '删除卡密失败' }, 500);
    if (!Array.isArray(res.data) || res.data.length !== 1) {
      return resJson({ ok: false, error: '卡密已被并发兑换或删除，操作已中止' }, 409);
    }
    await writeAudit(adminEmail, 'license.delete', cur.app_id, maskLicenseCode(cur.code), '删除未兑换卡密');
    return resJson({ ok: true });
  }

  if (route === 'admin/orders' && method === 'GET') {
    const appFilter = (url.searchParams.get('app_id') || 'all').trim().toLowerCase();
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    let query = 'app_orders?order=created_at.desc&limit=500';
    if (appFilter !== 'all') query += `&app_id=eq.${encodeURIComponent(appFilter)}`;
    const [res, finRes] = await Promise.all([
      sbFetch(query),
      sbRpc('rpc_admin_financial_summary', { p_app_id: appFilter, p_days: 30 }),
    ]);
    if (!res.ok || !finRes.ok || !finRes.data?.ok) return resJson({ ok: false, error: '查询订单失败' }, 503);
    const allRows = Array.isArray(res.data) ? res.data : [];
    const fin = finRes.data;
    const rows = q
      ? allRows.filter((o: any) =>
          String(o.order_no || '').toLowerCase().includes(q) ||
          String(o.user_email || '').toLowerCase().includes(q) ||
          String(o.external_ref || '').toLowerCase().includes(q)
        )
      : allRows;
    return resJson({
      ok: true,
      truncated: allRows.length >= 500,
      revenue_by_currency: fin.revenue_by_currency || {},
      total_paid_cash_cents: Number(fin.revenue_by_currency?.CNY) || 0,
      paid_cash_orders_count: Number(fin.paid_cash_orders_count) || 0,
      refunded_orders_count: Number(fin.refunded_orders_count) || 0,
      total_count: Number(fin.total_orders_count) || allRows.length,
      orders: rows,
    });
  }

  if (route === 'admin/orders' && method === 'POST') {
    const appId = String(body.app_id || '').trim().toLowerCase();
    const userEmail = String(body.user_email || '').trim().toLowerCase();
    if (!appId || !isValidEmail(userEmail)) return resJson({ ok: false, error: '请填写所属软件和有效用户邮箱' }, 400);
    const uRes = await sbFetch(`app_users?app_id=eq.${encodeURIComponent(appId)}&email=eq.${encodeURIComponent(userEmail)}&select=id&limit=1`);
    const u = Array.isArray(uRes.data) ? uRes.data[0] : null;
    if (!u) return resJson({ ok: false, error: '目标邮箱尚未在此软件注册，请先创建账号再录单' }, 404);

    const entType = body.entitlement_type === 'lifetime' ? 'lifetime' : 'timed';
    const grantDays = entType === 'lifetime' ? 0 : Math.round(Number(body.grant_days) || 0);
    const rpcRes = await sbRpc('rpc_admin_grant_membership_v4', {
      p_app_id: appId,
      p_user_id: u.id,
      p_tier: entType === 'lifetime' ? 'lifetime' : String(body.plan_code || 'pro').trim().toLowerCase(),
      p_type: entType,
      p_grant_days: grantDays,
      p_actor: adminEmail,
      p_note: String(body.note || '').trim(),
      p_force_downgrade: Boolean(body.force_downgrade),
      p_create_order: true,
      p_amount_cents: Math.max(0, Math.round(Number(body.amount_cents) || 0)),
      p_currency: String(body.currency || 'CNY').toUpperCase(),
      p_channel: String(body.channel || 'manual_grant').trim(),
      p_plan_name: String(body.plan_name || '人工开通会员').trim(),
      p_external_ref: String(body.external_ref || '').trim(),
      p_idempotency_key: String(body.idempotency_key || request.headers.get('X-Idempotency-Key') || '').trim(),
      p_plan_id: body.plan_id ? String(body.plan_id).trim() : null,
      p_allow_banned: Boolean(body.allow_banned),
    });
    if (!rpcRes.ok || !rpcRes.data) {
      const errCode = rpcRes.data && typeof rpcRes.data === 'object' ? String(rpcRes.data.code || '') : '';
      const errText = rpcRes.data && typeof rpcRes.data === 'object'
        ? `${rpcRes.data.message || ''} ${rpcRes.data.details || ''}`
        : String(rpcRes.data || '');
      if (errCode === '23505' && errText.includes('uq_app_orders_channel_extref')) {
        return resJson({ ok: false, error: '该渠道的外部收款凭证号已入账，请勿重复录单' }, 409);
      }
      return resJson({ ok: false, error: '录单事务执行失败' }, 503);
    }
    return resJson(rpcRes.data, rpcRes.data.ok ? 200 : (rpcRes.data.status || 400));
  }

  if (route.startsWith('admin/orders/') && route.endsWith('/refund') && method === 'POST') {
    const orderId = decodeURIComponent(route.slice('admin/orders/'.length, -'/refund'.length));
    const rpcRes = await sbRpc('rpc_admin_refund_order_atomic', {
      p_order_id: orderId,
      p_reverse_entitlement: body.reverse_entitlement !== false,
      p_actor: adminEmail,
      p_reason: String(body.reason || '').trim(),
    });
    if (!rpcRes.ok || !rpcRes.data) return resJson({ ok: false, error: '退款冲正事务失败' }, 503);
    return resJson(rpcRes.data, rpcRes.data.ok ? 200 : (rpcRes.data.status || 400));
  }

  if (route === 'admin/otps' && method === 'GET') {
    const appFilter = (url.searchParams.get('app_id') || 'all').trim().toLowerCase();
    const limit = Math.max(10, Math.min(200, Number(url.searchParams.get('limit')) || 80));
    let query = `app_otps?select=id,app_id,email,purpose,attempts,consumed_at,revoked_at,expires_at,created_at&order=created_at.desc&limit=${limit}`;
    if (appFilter !== 'all') query += `&app_id=eq.${encodeURIComponent(appFilter)}`;
    const res = await sbFetch(query);
    return resJson({ ok: true, otps: Array.isArray(res.data) ? res.data : [] });
  }

  if (route === 'admin/otps/expired' && method === 'DELETE') {
    const appFilter = (url.searchParams.get('app_id') || 'all').trim().toLowerCase();
    let q = `app_otps?expires_at=lt.${encodeURIComponent(new Date().toISOString())}`;
    if (appFilter !== 'all') q += `&app_id=eq.${encodeURIComponent(appFilter)}`;
    await sbFetch(q, { method: 'DELETE', prefer: 'return=minimal' });
    await writeAudit(adminEmail, 'otp.cleanup', appFilter === 'all' ? '' : appFilter, 'expired', '清理过期验证码挑战（保留频控历史）');
    return resJson({ ok: true, message: '已清理过期验证码（不影响每小时限频统计）' });
  }

  if (route === 'admin/telemetry' && method === 'GET') {
    const appFilter = (url.searchParams.get('app_id') || 'all').trim().toLowerCase();
    const limit = Math.max(10, Math.min(300, Number(url.searchParams.get('limit')) || 100));
    let query = `app_telemetry?select=id,app_id,install_id,event_name,platform,app_version,created_at&order=created_at.desc&limit=${limit}`;
    if (appFilter !== 'all') query += `&app_id=eq.${encodeURIComponent(appFilter)}`;
    const res = await sbFetch(query);
    return resJson({ ok: true, events: Array.isArray(res.data) ? res.data : [] });
  }

  if (route === 'admin/audit-logs' && method === 'GET') {
    const appFilter = (url.searchParams.get('app_id') || 'all').trim().toLowerCase();
    const limit = Math.max(10, Math.min(200, Number(url.searchParams.get('limit')) || 80));
    let query = `admin_audit_logs?order=created_at.desc&limit=${limit}`;
    if (appFilter !== 'all') query += `&target_app_id=eq.${encodeURIComponent(appFilter)}`;
    const res = await sbFetch(query);
    return resJson({ ok: true, logs: Array.isArray(res.data) ? res.data : [] });
  }

  if (route === 'admin/feedback' && method === 'GET') {
    const appFilter = (url.searchParams.get('app_id') || 'all').trim().toLowerCase();
    const statusFilter = (url.searchParams.get('status') || 'all').trim().toLowerCase();
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    let query = 'app_feedback?order=created_at.desc&limit=200';
    if (appFilter !== 'all') query += `&app_id=eq.${encodeURIComponent(appFilter)}`;
    if (['open', 'reviewing', 'resolved', 'ignored'].includes(statusFilter)) {
      query += `&status=eq.${encodeURIComponent(statusFilter)}`;
    }
    const res = await sbFetch(query);
    if (!res.ok) return resJson({ ok: false, error: '查询用户反馈失败' }, 503);
    let rows = Array.isArray(res.data) ? res.data : [];
    if (q) {
      rows = rows.filter((f: any) =>
        String(f.content || '').toLowerCase().includes(q) ||
        String(f.contact || '').toLowerCase().includes(q) ||
        String(f.user_email || '').toLowerCase().includes(q) ||
        String(f.admin_reply || '').toLowerCase().includes(q) ||
        String(f.app_version || '').toLowerCase().includes(q) ||
        String(f.platform || '').toLowerCase().includes(q)
      );
    }
    return resJson({ ok: true, total: rows.length, feedbacks: rows });
  }

  if (route.startsWith('admin/feedback/') && method === 'PATCH') {
    const id = decodeURIComponent(route.slice('admin/feedback/'.length));
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (typeof body.status === 'string') {
      const nextStatus = body.status.trim().toLowerCase();
      if (!['open', 'reviewing', 'resolved', 'ignored'].includes(nextStatus)) {
        return resJson({ ok: false, error: '无效的处理状态' }, 400);
      }
      patch.status = nextStatus;
    }
    if (typeof body.admin_reply === 'string') {
      const reply = body.admin_reply.trim();
      if (reply.length > 1000) return resJson({ ok: false, error: '处理备注不能超过 1000 字' }, 400);
      patch.admin_reply = reply;
    }
    const res = await sbFetch(`app_feedback?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: patch,
      prefer: 'return=representation',
    });
    if (!res.ok) return resJson({ ok: false, error: '更新反馈状态失败' }, 503);
    const updated = Array.isArray(res.data) ? res.data[0] : null;
    if (!updated) return resJson({ ok: false, error: '未找到该条反馈记录' }, 404);
    await writeAudit(
      adminEmail,
      'feedback.update',
      String(updated.app_id || ''),
      String(updated.id || id).slice(0, 36),
      `状态: ${updated.status}${updated.admin_reply ? ` · 备注: ${String(updated.admin_reply).slice(0, 80)}` : ''}`
    );
    return resJson({ ok: true, feedback: updated });
  }

  if (route === 'admin/apps' && method === 'POST') {
    const rawId = String(body.app_id || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{1,31}$/.test(rawId) || RESERVED_APP_IDS.has(rawId)) {
      return resJson({ ok: false, error: '应用 ID 仅允许 2~32 位小写字母、数字、下划线或连字符，且不能使用保留词' }, 400);
    }
    const appName = String(body.app_name || '').trim();
    if (!appName) return resJson({ ok: false, error: '应用名称不能为空' }, 400);
    const res = await sbFetch('app_configs', {
      method: 'POST',
      body: {
        app_id: rawId, app_name: appName, brand_subtitle: String(body.brand_subtitle || ''),
        app_icon_url: String(body.app_icon_url || ''), github_repo: String(body.github_repo || ''),
        billing_enabled: Boolean(body.billing_enabled), sender_name: String(body.sender_name || `${appName} 安全验证`),
        signup_subject: `[${appName}] 邮箱安全验证`,
        login_subject: `[${appName}] 邮箱登录安全验证`,
        reset_subject: `[${appName}] 重置登录密码验证`,
        latest_version: String(body.latest_version || '1.0.0'), community_title: String(body.community_title || `${appName} 交流社群`),
        community_slogan: String(body.community_slogan || '开源免费 · 共同进步'),
      },
    });
    if (!res.ok) return resJson({ ok: false, error: '创建失败，应用 ID 可能已存在' }, 409);
    const created = Array.isArray(res.data) ? res.data[0] : res.data;
    await writeAudit(adminEmail, 'app.create', rawId, appName, `新增接入软件 ${rawId}`);
    return resJson({ ok: true, app: safeAppRow(created, settings) });
  }

  if (route.startsWith('admin/apps/') && method === 'PUT') {
    const appId = decodeURIComponent(route.slice('admin/apps/'.length));
    const allowed = [
      'app_name', 'brand_subtitle', 'app_icon_url', 'github_repo', 'billing_enabled', 'billing_currency', 'is_archived',
      'sender_name', 'sender_email', 'signup_subject', 'signup_html', 'login_subject', 'login_html', 'reset_subject', 'reset_html',
      'otp_cooldown_sec', 'otp_hourly_limit', 'turnstile_enabled', 'allow_disposable_email',
      'latest_version', 'win_download_url', 'mac_download_url', 'release_notes',
      'community_title', 'community_slogan', 'community_qr_url',
      'announcement_enabled', 'announcement_title', 'announcement_body',
    ];
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    for (const k of allowed) if (k in body) patch[k] = body[k];
    if (body.clear_resend_api_key === true) patch.resend_api_key = '';
    else if (typeof body.resend_api_key === 'string' && body.resend_api_key.trim()) patch.resend_api_key = body.resend_api_key.trim();
    const res = await sbFetch(`app_configs?app_id=eq.${encodeURIComponent(appId)}`, { method: 'PATCH', body: patch });
    const updated = Array.isArray(res.data) ? res.data[0] : null;
    if (!res.ok || !updated) return resJson({ ok: false, error: '保存配置失败' }, 500);
    await writeAudit(adminEmail, 'app.update', appId, appId, '更新软件配置');
    return resJson({ ok: true, app: safeAppRow(updated, settings) });
  }

  if (route.startsWith('admin/apps/') && method === 'DELETE') {
    return resJson({ ok: false, error: '为保护关联用户、卡密与历史账务完整性，生产环境已停用应用物理删除，请改用「归档此应用」' }, 405);
  }

  if (route === 'admin/test-email' && method === 'POST') {
    const appId = String(body.app_id || '').trim().toLowerCase();
    const toEmail = String(body.to_email || '').trim().toLowerCase();
    const purpose: 'signup' | 'login' | 'reset' = body.purpose === 'reset' ? 'reset' : body.purpose === 'login' ? 'login' : 'signup';
    if (!isValidEmail(toEmail)) return resJson({ ok: false, error: '请输入有效的测试收件邮箱' }, 400);
    const appCfg = await loadAppConfig(appId);
    if (!appCfg) return resJson({ ok: false, error: '未找到该应用' }, 404);
    const rl = await requireRateLimit('admin_test_email', adminEmail, 3600, 20, '每小时最多发送 20 封测试邮件');
    if (!rl.ok) return resJson({ ok: false, error: rl.error }, rl.status);
    const res = await sendBrandedEmail(settings, appCfg, toEmail, purpose, '849206', {
      subject: typeof body.preview_subject === 'string' ? body.preview_subject : undefined,
      html: typeof body.preview_html === 'string' ? body.preview_html : undefined,
    });
    if (res.ok) await writeAudit(adminEmail, 'email.test', appId, toEmail, `发送测试邮件 (${purpose})`);
    return resJson(res, res.ok ? 200 : (res.outcome === 'unknown' ? 504 : 502));
  }

  return resJson({ ok: false, error: 'Not Found' }, 404);
}
