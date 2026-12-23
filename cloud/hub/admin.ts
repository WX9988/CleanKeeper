import {
  RESERVED_APP_IDS, computeEffectiveMembership, isValidEmail, jsonRes, loadAppConfig,
  pbkdf2Hash, randomHex, randomLicenseCode, revokeAllUserSessions, safeAppRow,
  safeUserRow, sbFetch, sbRpc, sendBrandedEmail, timingSafeEq, verifyAdminJwt, writeAudit,
} from './utils.ts';

export async function handleAdminRoute(
  request: Request, route: string, method: string, url: URL, body: Record<string, any>, settings: any
) {
  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const adminEmail = await verifyAdminJwt(token, settings);
  if (!adminEmail) return jsonRes({ ok: false, error: '管理员登录已失效，请重新登录' }, 401);

  if (route === 'admin/logout-all' && method === 'POST') {
    const nextVer = (Number(settings.admin_token_version) || 1) + 1;
    const res = await sbFetch('hub_settings?id=eq.1', { method: 'PATCH', body: { admin_token_version: nextVer, updated_at: new Date().toISOString() } });
    if (!res.ok) return jsonRes({ ok: false, error: '注销失败' }, 500);
    await writeAudit(adminEmail, 'admin.logout_all', '', adminEmail, '吊销所有管理员登录令牌');
    return jsonRes({ ok: true, message: '已使所有管理员会话立即失效' });
  }

  if (route === 'admin/settings' && method === 'GET') {
    return jsonRes({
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
    if (!res.ok) return jsonRes({ ok: false, error: '保存全局设置失败' }, 500);
    await writeAudit(adminEmail, 'settings.update', '', 'global', '更新全局人机验证 / 默认发信配置');
    return jsonRes({ ok: true, message: '全局配置已保存' });
  }

  if (route === 'admin/change-password' && method === 'POST') {
    const oldPassword = String(body.old_password || '');
    const newPassword = String(body.new_password || '');
    if (newPassword.length < 8 || newPassword.length > 128) return jsonRes({ ok: false, error: '新密码需 8~128 位' }, 400);
    const oldHash = await pbkdf2Hash(oldPassword, settings.admin_password_salt);
    if (!timingSafeEq(oldHash, settings.admin_password_hash)) return jsonRes({ ok: false, error: '当前管理员密码不正确' }, 401);
    const nextSalt = randomHex(16);
    const nextHash = await pbkdf2Hash(newPassword, nextSalt);
    const nextVer = (Number(settings.admin_token_version) || 1) + 1;
    const upd = await sbFetch('hub_settings?id=eq.1', {
      method: 'PATCH',
      body: { admin_password_salt: nextSalt, admin_password_hash: nextHash, admin_token_version: nextVer, updated_at: new Date().toISOString() },
    });
    if (!upd.ok || !Array.isArray(upd.data) || upd.data.length === 0) return jsonRes({ ok: false, error: '修改密码失败，请重试' }, 500);
    await writeAudit(adminEmail, 'password.change', '', adminEmail, '修改管理员密码并吊销全部旧令牌');
    return jsonRes({ ok: true, relogin_required: true, message: '密码已更新，所有旧会话已失效，请用新密码重新登录' });
  }

  if (route === 'admin/dashboard' && method === 'GET') {
    const appFilter = (url.searchParams.get('app_id') || 'all').trim().toLowerCase();
    const days = Math.max(1, Math.min(90, Number(url.searchParams.get('days')) || 14));
    const sinceIso = new Date(Date.now() - days * 86400_000).toISOString();
    const dayAgoIso = new Date(Date.now() - 86400_000).toISOString();
    const appQ = appFilter !== 'all' ? `&app_id=eq.${encodeURIComponent(appFilter)}` : '';

    const [appsRes, usersRes, allUsersRes, eventsRes, allEventsRes, otpLogsRes, ordersRes, licensesRes] = await Promise.all([
      sbFetch('app_configs?order=created_at.asc'),
      sbFetch(`app_users?select=id,app_id,email,display_name,is_banned,membership_tier,membership_type,membership_expires_at,created_at,last_login_at${appQ}&order=created_at.desc&limit=5000`),
      sbFetch('app_users?select=id,app_id,is_banned,membership_tier,membership_type,membership_expires_at,created_at&order=created_at.desc&limit=10000'),
      sbFetch(`app_telemetry?select=app_id,install_id,event_name,platform,app_version,created_at&created_at=gte.${encodeURIComponent(sinceIso)}${appQ}&order=created_at.desc&limit=10000`),
      sbFetch(`app_telemetry?select=app_id,install_id,event_name,created_at&created_at=gte.${encodeURIComponent(new Date(Date.now() - 7 * 86400_000).toISOString())}&order=created_at.desc&limit=10000`),
      sbFetch(`otp_send_logs?select=id,app_id,status,created_at&status=eq.sent&created_at=gte.${encodeURIComponent(dayAgoIso)}${appQ}&limit=5000`),
      sbFetch(`app_orders?select=id,app_id,amount_cents,currency,is_gift,status,created_at${appQ}&order=created_at.desc&limit=5000`),
      sbFetch(`app_license_keys?select=id,app_id,status${appQ}&order=created_at.desc&limit=5000`),
    ]);

    if (!appsRes.ok || !usersRes.ok || !ordersRes.ok) {
      return jsonRes({ ok: false, error: '大盘数据源查询异常，请稍后重试' }, 503);
    }

    const apps = (Array.isArray(appsRes.data) ? appsRes.data : []).map((a: any) => safeAppRow(a, settings));
    const users = Array.isArray(usersRes.data) ? usersRes.data : [];
    const allUsers = Array.isArray(allUsersRes.data) ? allUsersRes.data : [];
    const events = Array.isArray(eventsRes.data) ? eventsRes.data : [];
    const allEvents7d = Array.isArray(allEventsRes.data) ? allEventsRes.data : [];
    const otps24h = Array.isArray(otpLogsRes.data) ? otpLogsRes.data.length : 0;
    const orders = Array.isArray(ordersRes.data) ? ordersRes.data : [];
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
    const paidCashOrders = orders.filter((o: any) => o.status === 'paid' && !o.is_gift && (Number(o.amount_cents) || 0) > 0);
    const revenueByCurrency: Record<string, number> = {};
    for (const o of paidCashOrders) {
      const cur = String(o.currency || 'CNY').toUpperCase();
      revenueByCurrency[cur] = (revenueByCurrency[cur] || 0) + (Number(o.amount_cents) || 0);
    }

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
      dailyTrend.push({
        day,
        dau: dayDau.size,
        signups: users.filter((u: any) => String(u.created_at).slice(0, 10) === day).length,
        opens: dayOpens,
        revenue_cents: paidCashOrders.filter((o: any) => (o.currency || 'CNY') === 'CNY' && String(o.created_at).slice(0, 10) === day).reduce((s: number, o: any) => s + (Number(o.amount_cents) || 0), 0),
      });
    }

    return jsonRes({
      ok: true,
      filter_app_id: appFilter,
      truncated: users.length >= 5000 || events.length >= 10000 || orders.length >= 5000,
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
        total_revenue_cents: revenueByCurrency.CNY || 0,
        revenue_by_currency: revenueByCurrency,
        paid_orders_count: paidCashOrders.length,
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
    if (!res.ok) return jsonRes({ ok: false, error: '查询用户列表失败' }, 503);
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
    return jsonRes({ ok: true, total: rows.length, page, page_size: pageSize, users: rows.slice(start, start + pageSize) });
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
    if (!appId || !(await loadAppConfig(appId))) return jsonRes({ ok: false, error: '请选择有效的所属应用' }, 400);
    if (!isValidEmail(email) || password.length < 8) return jsonRes({ ok: false, error: '请输入有效邮箱和至少 8 位初始密码' }, 400);
    if (memType === 'timed' && (days <= 0 || tier === 'free')) return jsonRes({ ok: false, error: '限时会员需指定大于 0 的天数与有效等级' }, 400);
    const expiresAt = memType === 'timed' ? new Date(Date.now() + days * 86400_000).toISOString() : null;
    const passSalt = randomHex(16);
    const passHash = await pbkdf2Hash(password, passSalt);
    const res = await sbFetch('app_users', {
      method: 'POST',
      body: { app_id: appId, email, display_name: displayName, avatar_id: 'dario', password_salt: passSalt, password_hash: passHash, admin_note: adminNote, membership_tier: tier, membership_type: memType, membership_expires_at: expiresAt },
    });
    if (!res.ok) return jsonRes({ ok: false, error: '创建失败，该邮箱在此应用可能已存在' }, 409);
    const created = Array.isArray(res.data) ? res.data[0] : res.data;
    await writeAudit(adminEmail, 'user.create', appId, email, `手动创建账号 (${memType}/${tier})`);
    return jsonRes({ ok: true, user: safeUserRow(created) });
  }

  if (route.startsWith('admin/users/') && route.endsWith('/membership') && method === 'POST') {
    const userId = decodeURIComponent(route.slice('admin/users/'.length, -'/membership'.length));
    const appId = String(body.app_id || '').trim().toLowerCase();
    if (!appId) return jsonRes({ ok: false, error: '缺少 app_id' }, 400);
    const rpcRes = await sbRpc('rpc_admin_grant_membership_atomic', {
      p_app_id: appId,
      p_user_id: userId,
      p_tier: String(body.membership_tier || 'pro').trim().toLowerCase(),
      p_type: String(body.membership_type || 'timed').trim().toLowerCase(),
      p_grant_days: Math.round(Number(body.grant_days) || 0),
      p_actor: adminEmail,
      p_note: String(body.note || '').trim(),
      p_force_downgrade: Boolean(body.force_downgrade),
      p_create_order: false,
    });
    if (!rpcRes.ok || !rpcRes.data) return jsonRes({ ok: false, error: '会员调整事务失败' }, 500);
    return jsonRes(rpcRes.data, rpcRes.data.ok ? 200 : (rpcRes.data.status || 400));
  }

  if (route.startsWith('admin/users/') && method === 'PATCH') {
    const userId = decodeURIComponent(route.slice('admin/users/'.length));
    const existingRes = await sbFetch(`app_users?id=eq.${encodeURIComponent(userId)}&limit=1`);
    const existing = Array.isArray(existingRes.data) ? existingRes.data[0] : null;
    if (!existing) return jsonRes({ ok: false, error: '未找到该用户' }, 404);
    const patch: Record<string, unknown> = {};
    const changes: string[] = [];
    let revokeSessions = false;
    if (typeof body.display_name === 'string') { patch.display_name = body.display_name.trim().slice(0, 64); changes.push('修改昵称'); }
    if (typeof body.admin_note === 'string') { patch.admin_note = body.admin_note.trim().slice(0, 500); changes.push('更新备注'); }
    if (typeof body.is_banned === 'boolean') {
      patch.is_banned = body.is_banned;
      patch.ban_reason = body.is_banned ? String(body.ban_reason || '').trim().slice(0, 200) : '';
      if (body.is_banned) revokeSessions = true;
      changes.push(body.is_banned ? '封禁账号' : '解除封禁');
    }
    if (typeof body.new_password === 'string' && body.new_password.trim()) {
      const np = body.new_password.trim();
      if (np.length < 8 || np.length > 128) return jsonRes({ ok: false, error: '重置密码需 8~128 位' }, 400);
      const salt = randomHex(16);
      patch.password_salt = salt;
      patch.password_hash = await pbkdf2Hash(np, salt);
      revokeSessions = true;
      changes.push('强制重置密码');
    }
    if (revokeSessions) patch.session_version = (Number(existing.session_version) || 1) + 1;
    const res = await sbFetch(`app_users?id=eq.${encodeURIComponent(userId)}`, { method: 'PATCH', body: patch });
    const updated = Array.isArray(res.data) ? res.data[0] : null;
    if (!res.ok || !updated) return jsonRes({ ok: false, error: '更新用户失败' }, 500);
    if (revokeSessions) await revokeAllUserSessions(existing.id);
    await writeAudit(adminEmail, 'user.update', updated.app_id || '', updated.email || userId, changes.join('、') || '更新资料');
    return jsonRes({ ok: true, user: safeUserRow(updated) });
  }

  if (route.startsWith('admin/users/') && method === 'DELETE') {
    const userId = decodeURIComponent(route.slice('admin/users/'.length));
    const existing = await sbFetch(`app_users?id=eq.${encodeURIComponent(userId)}&select=id,app_id,email&limit=1`);
    const u = Array.isArray(existing.data) ? existing.data[0] : null;
    if (!u) return jsonRes({ ok: false, error: '用户不存在' }, 404);
    const res = await sbFetch(`app_users?id=eq.${encodeURIComponent(userId)}`, { method: 'DELETE', prefer: 'return=minimal' });
    if (!res.ok) return jsonRes({ ok: false, error: '删除用户失败' }, 500);
    await writeAudit(adminEmail, 'user.delete', u.app_id, u.email, '永久删除用户账号');
    return jsonRes({ ok: true });
  }

  if (route === 'admin/plans' && method === 'GET') {
    const appFilter = (url.searchParams.get('app_id') || 'all').trim().toLowerCase();
    let q = 'app_plans?order=app_id.asc,sort_order.asc,created_at.asc';
    if (appFilter !== 'all') q += `&app_id=eq.${encodeURIComponent(appFilter)}`;
    const res = await sbFetch(q);
    if (!res.ok) return jsonRes({ ok: false, error: '查询套餐失败' }, 503);
    return jsonRes({ ok: true, plans: Array.isArray(res.data) ? res.data : [] });
  }

  if (route === 'admin/plans' && method === 'POST') {
    const appId = String(body.app_id || '').trim().toLowerCase();
    const planCode = String(body.plan_code || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    const name = String(body.name || '').trim();
    const entType = body.entitlement_type === 'lifetime' ? 'lifetime' : 'timed';
    const priceCents = Math.max(0, Math.round(Number(body.price_cents) || 0));
    const durationDays = entType === 'lifetime' ? 0 : Math.round(Number(body.duration_days) || 0);
    const features = Array.isArray(body.features) ? body.features.map((f) => String(f).trim()).filter(Boolean) : [];
    if (!appId || !planCode || !name || planCode === 'free') return jsonRes({ ok: false, error: '应用、有效套餐编码（不可为 free）与名称不能为空' }, 400);
    if (entType === 'timed' && durationDays <= 0) return jsonRes({ ok: false, error: '限时套餐天数必须大于 0' }, 400);
    const res = await sbFetch('app_plans', {
      method: 'POST',
      body: { app_id: appId, plan_code: planCode, name, entitlement_type: entType, price_cents: priceCents, currency: String(body.currency || 'CNY').toUpperCase(), duration_days: durationDays, features, is_active: body.is_active !== false, sort_order: Number(body.sort_order) || 0 },
    });
    if (!res.ok) return jsonRes({ ok: false, error: '创建套餐失败，编码可能重复' }, 409);
    await writeAudit(adminEmail, 'plan.create', appId, planCode, `新增套餐 ${name} (${entType})`);
    return jsonRes({ ok: true, plan: Array.isArray(res.data) ? res.data[0] : res.data });
  }

  if (route.startsWith('admin/plans/') && method === 'PUT') {
    const planId = decodeURIComponent(route.slice('admin/plans/'.length));
    const patch: Record<string, unknown> = {};
    if (typeof body.name === 'string') patch.name = body.name.trim();
    if ('price_cents' in body) patch.price_cents = Math.max(0, Math.round(Number(body.price_cents) || 0));
    if (typeof body.entitlement_type === 'string' && ['timed', 'lifetime'].includes(body.entitlement_type)) {
      patch.entitlement_type = body.entitlement_type;
      if (body.entitlement_type === 'lifetime') patch.duration_days = 0;
    }
    if ('duration_days' in body && patch.entitlement_type !== 'lifetime') {
      const d = Math.round(Number(body.duration_days) || 0);
      if (d <= 0) return jsonRes({ ok: false, error: '限时套餐天数必须大于 0' }, 400);
      patch.duration_days = d;
    }
    if (Array.isArray(body.features)) patch.features = body.features.map((f) => String(f).trim()).filter(Boolean);
    if (typeof body.is_active === 'boolean') patch.is_active = body.is_active;
    const res = await sbFetch(`app_plans?id=eq.${encodeURIComponent(planId)}`, { method: 'PATCH', body: patch });
    if (!res.ok) return jsonRes({ ok: false, error: '更新套餐失败' }, 500);
    await writeAudit(adminEmail, 'plan.update', '', planId, '更新会员套餐');
    return jsonRes({ ok: true, plan: Array.isArray(res.data) ? res.data[0] : null });
  }

  if (route.startsWith('admin/plans/') && method === 'DELETE') {
    const planId = decodeURIComponent(route.slice('admin/plans/'.length));
    const res = await sbFetch(`app_plans?id=eq.${encodeURIComponent(planId)}`, { method: 'DELETE', prefer: 'return=minimal' });
    if (!res.ok) return jsonRes({ ok: false, error: '删除套餐失败' }, 500);
    await writeAudit(adminEmail, 'plan.delete', '', planId, '删除会员套餐');
    return jsonRes({ ok: true });
  }

  if (route === 'admin/licenses' && method === 'GET') {
    const appFilter = (url.searchParams.get('app_id') || 'all').trim().toLowerCase();
    const statusFilter = (url.searchParams.get('status') || 'all').trim().toLowerCase();
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    let query = 'app_license_keys?order=created_at.desc&limit=500';
    if (appFilter !== 'all') query += `&app_id=eq.${encodeURIComponent(appFilter)}`;
    if (statusFilter !== 'all') query += `&status=eq.${encodeURIComponent(statusFilter)}`;
    const res = await sbFetch(query);
    if (!res.ok) return jsonRes({ ok: false, error: '查询卡密失败' }, 503);
    let rows = Array.isArray(res.data) ? res.data : [];
    if (q) {
      rows = rows.filter((k: any) =>
        String(k.code || '').toLowerCase().includes(q) ||
        String(k.batch_note || '').toLowerCase().includes(q) ||
        String(k.redeemed_by_email || '').toLowerCase().includes(q)
      );
    }
    return jsonRes({ ok: true, licenses: rows });
  }

  if (route === 'admin/licenses/generate' && method === 'POST') {
    const appId = String(body.app_id || '').trim().toLowerCase();
    const appCfg = await loadAppConfig(appId);
    if (!appCfg) return jsonRes({ ok: false, error: '请选择有效软件' }, 400);
    if (!appCfg.billing_enabled) return jsonRes({ ok: false, error: `请先开启「${appCfg.app_name}」的商业化会员收费总开关后再制卡` }, 400);

    let planCode = String(body.plan_code || '').trim().toLowerCase();
    let planName = String(body.plan_name || '').trim();
    let entType = body.entitlement_type === 'lifetime' ? 'lifetime' : 'timed';
    let durationDays = entType === 'lifetime' ? 0 : Math.round(Number(body.duration_days) || 0);
    let priceCents = Math.max(0, Math.round(Number(body.price_cents) || 0));
    let currency = String(body.currency || appCfg.billing_currency || 'CNY').toUpperCase();

    if (body.plan_id) {
      const pRes = await sbFetch(`app_plans?id=eq.${encodeURIComponent(String(body.plan_id))}&app_id=eq.${encodeURIComponent(appId)}&limit=1`);
      const plan = Array.isArray(pRes.data) ? pRes.data[0] : null;
      if (!plan || !plan.is_active) return jsonRes({ ok: false, error: '所选套餐不存在或已下架' }, 400);
      planCode = plan.plan_code;
      planName = plan.name;
      entType = plan.entitlement_type;
      durationDays = plan.duration_days;
      priceCents = plan.price_cents;
      currency = plan.currency;
    }

    if (!planCode || planCode === 'free' || !planName) return jsonRes({ ok: false, error: '请填写有效套餐等级（不可为 free）和名称' }, 400);
    if (entType === 'timed' && durationDays <= 0) return jsonRes({ ok: false, error: '限时卡密天数必须大于 0' }, 400);

    const isGift = Boolean(body.is_gift);
    const count = Math.max(1, Math.min(200, Math.round(Number(body.count) || 1)));
    const prefix = String(body.prefix || appId.slice(0, 3) || 'PRO').toUpperCase();
    const batchNote = String(body.batch_note || '').trim();

    const records = Array.from({ length: count }, () => ({
      app_id: appId, code: randomLicenseCode(prefix), plan_code: planCode, plan_name: planName,
      entitlement_type: entType, duration_days: durationDays, price_cents: isGift ? 0 : priceCents,
      currency, is_gift: isGift, batch_note: batchNote, status: 'unused',
    }));
    const res = await sbFetch('app_license_keys', { method: 'POST', body: records });
    if (!res.ok) return jsonRes({ ok: false, error: '生成卡密失败' }, 500);
    await writeAudit(adminEmail, 'license.generate', appId, `${count}张`, `批量制卡 ${count} 张「${planName}」${isGift ? '(赠卡)' : ''}`);
    return jsonRes({ ok: true, licenses: Array.isArray(res.data) ? res.data : [] });
  }

  if ((route === 'admin/licenses/preview-redeem' || route === 'admin/licenses/admin-redeem') && method === 'POST') {
    const dryRun = route === 'admin/licenses/preview-redeem';
    const appId = String(body.app_id || '').trim().toLowerCase();
    const email = String(body.email || '').trim().toLowerCase();
    const code = String(body.code || '').trim().toUpperCase();
    if (!appId || !isValidEmail(email) || !code) return jsonRes({ ok: false, error: '请填写所属软件、已注册邮箱与卡密' }, 400);
    const uRes = await sbFetch(`app_users?app_id=eq.${encodeURIComponent(appId)}&email=eq.${encodeURIComponent(email)}&select=id&limit=1`);
    const u = Array.isArray(uRes.data) ? uRes.data[0] : null;
    if (!u) return jsonRes({ ok: false, error: '该邮箱尚未在此软件注册' }, 404);
    const rpcRes = await sbRpc('rpc_redeem_license_atomic', {
      p_app_id: appId,
      p_user_id: u.id,
      p_code: code,
      p_idempotency_key: dryRun ? '' : String(body.idempotency_key || ''),
      p_actor: `admin:${adminEmail}`,
      p_dry_run: dryRun,
    });
    if (!rpcRes.ok || !rpcRes.data) return jsonRes({ ok: false, error: '卡密核验服务异常' }, 500);
    if (!dryRun && rpcRes.data.ok) await writeAudit(adminEmail, 'license.admin_redeem', appId, email, `代客核销卡密 ${code}`);
    return jsonRes(rpcRes.data, rpcRes.data.ok ? 200 : (rpcRes.data.status || 400));
  }

  if (route.startsWith('admin/licenses/') && method === 'PATCH') {
    const id = decodeURIComponent(route.slice('admin/licenses/'.length));
    const curRes = await sbFetch(`app_license_keys?id=eq.${encodeURIComponent(id)}&limit=1`);
    const cur = Array.isArray(curRes.data) ? curRes.data[0] : null;
    if (!cur) return jsonRes({ ok: false, error: '卡密不存在' }, 404);
    if (cur.status === 'redeemed') return jsonRes({ ok: false, error: '已兑换卡密不可更改状态' }, 409);
    const status = body.status === 'unused' ? 'unused' : 'revoked';
    const res = await sbFetch(`app_license_keys?id=eq.${encodeURIComponent(id)}&status=neq.redeemed`, { method: 'PATCH', body: { status } });
    if (!res.ok) return jsonRes({ ok: false, error: '更新卡密失败' }, 500);
    await writeAudit(adminEmail, 'license.status', cur.app_id, cur.code, status === 'revoked' ? '作废卡密' : '恢复卡密');
    return jsonRes({ ok: true, license: Array.isArray(res.data) ? res.data[0] : null });
  }

  if (route.startsWith('admin/licenses/') && method === 'DELETE') {
    const id = decodeURIComponent(route.slice('admin/licenses/'.length));
    const curRes = await sbFetch(`app_license_keys?id=eq.${encodeURIComponent(id)}&limit=1`);
    const cur = Array.isArray(curRes.data) ? curRes.data[0] : null;
    if (!cur) return jsonRes({ ok: false, error: '卡密不存在' }, 404);
    if (cur.status === 'redeemed') return jsonRes({ ok: false, error: '已兑换卡密属于财务凭证，禁止物理删除' }, 409);
    const res = await sbFetch(`app_license_keys?id=eq.${encodeURIComponent(id)}&status=neq.redeemed`, { method: 'DELETE', prefer: 'return=minimal' });
    if (!res.ok) return jsonRes({ ok: false, error: '删除卡密失败' }, 500);
    await writeAudit(adminEmail, 'license.delete', cur.app_id, cur.code, '删除未兑换卡密');
    return jsonRes({ ok: true });
  }

  if (route === 'admin/orders' && method === 'GET') {
    const appFilter = (url.searchParams.get('app_id') || 'all').trim().toLowerCase();
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    let query = 'app_orders?order=created_at.desc&limit=500';
    if (appFilter !== 'all') query += `&app_id=eq.${encodeURIComponent(appFilter)}`;
    const res = await sbFetch(query);
    if (!res.ok) return jsonRes({ ok: false, error: '查询订单失败' }, 503);
    const allRows = Array.isArray(res.data) ? res.data : [];
    const totalPaidCash = allRows.filter((o: any) => o.status === 'paid' && !o.is_gift).reduce((s: number, o: any) => s + (Number(o.amount_cents) || 0), 0);
    const rows = q
      ? allRows.filter((o: any) =>
          String(o.order_no || '').toLowerCase().includes(q) ||
          String(o.user_email || '').toLowerCase().includes(q) ||
          String(o.external_ref || '').toLowerCase().includes(q)
        )
      : allRows;
    return jsonRes({ ok: true, total_paid_cash_cents: totalPaidCash, total_count: allRows.length, orders: rows });
  }

  if (route === 'admin/orders' && method === 'POST') {
    const appId = String(body.app_id || '').trim().toLowerCase();
    const userEmail = String(body.user_email || '').trim().toLowerCase();
    if (!appId || !isValidEmail(userEmail)) return jsonRes({ ok: false, error: '请填写所属软件和有效用户邮箱' }, 400);
    const uRes = await sbFetch(`app_users?app_id=eq.${encodeURIComponent(appId)}&email=eq.${encodeURIComponent(userEmail)}&select=id&limit=1`);
    const u = Array.isArray(uRes.data) ? uRes.data[0] : null;
    if (!u) return jsonRes({ ok: false, error: '目标邮箱尚未在此软件注册，请先创建账号再录单' }, 404);

    const entType = body.entitlement_type === 'lifetime' ? 'lifetime' : 'timed';
    const grantDays = entType === 'lifetime' ? 0 : Math.round(Number(body.grant_days) || 0);
    const rpcRes = await sbRpc('rpc_admin_grant_membership_atomic', {
      p_app_id: appId,
      p_user_id: u.id,
      p_tier: entType === 'lifetime' ? 'lifetime' : String(body.plan_code || 'pro').trim().toLowerCase(),
      p_type: entType,
      p_grant_days: grantDays,
      p_actor: adminEmail,
      p_note: String(body.note || '').trim(),
      p_force_downgrade: false,
      p_create_order: true,
      p_amount_cents: Math.max(0, Math.round(Number(body.amount_cents) || 0)),
      p_currency: String(body.currency || 'CNY').toUpperCase(),
      p_channel: String(body.channel || 'manual_grant').trim(),
      p_plan_name: String(body.plan_name || '人工开通会员').trim(),
      p_external_ref: String(body.external_ref || '').trim(),
      p_idempotency_key: String(body.idempotency_key || request.headers.get('X-Idempotency-Key') || ''),
    });
    if (!rpcRes.ok || !rpcRes.data) return jsonRes({ ok: false, error: '录单事务执行失败' }, 500);
    return jsonRes(rpcRes.data, rpcRes.data.ok ? 200 : (rpcRes.data.status || 400));
  }

  if (route.startsWith('admin/orders/') && route.endsWith('/refund') && method === 'POST') {
    const orderId = decodeURIComponent(route.slice('admin/orders/'.length, -'/refund'.length));
    const rpcRes = await sbRpc('rpc_admin_refund_order_atomic', {
      p_order_id: orderId,
      p_reverse_entitlement: body.reverse_entitlement !== false,
      p_actor: adminEmail,
      p_reason: String(body.reason || '').trim(),
    });
    if (!rpcRes.ok || !rpcRes.data) return jsonRes({ ok: false, error: '退款冲正事务失败' }, 500);
    return jsonRes(rpcRes.data, rpcRes.data.ok ? 200 : (rpcRes.data.status || 400));
  }

  if (route === 'admin/otps' && method === 'GET') {
    const appFilter = (url.searchParams.get('app_id') || 'all').trim().toLowerCase();
    const limit = Math.max(10, Math.min(200, Number(url.searchParams.get('limit')) || 80));
    let query = `app_otps?select=id,app_id,email,purpose,attempts,consumed_at,expires_at,created_at&order=created_at.desc&limit=${limit}`;
    if (appFilter !== 'all') query += `&app_id=eq.${encodeURIComponent(appFilter)}`;
    const res = await sbFetch(query);
    return jsonRes({ ok: true, otps: Array.isArray(res.data) ? res.data : [] });
  }

  if (route === 'admin/otps/expired' && method === 'DELETE') {
    const appFilter = (url.searchParams.get('app_id') || 'all').trim().toLowerCase();
    let q = `app_otps?expires_at=lt.${encodeURIComponent(new Date().toISOString())}`;
    if (appFilter !== 'all') q += `&app_id=eq.${encodeURIComponent(appFilter)}`;
    await sbFetch(q, { method: 'DELETE', prefer: 'return=minimal' });
    await writeAudit(adminEmail, 'otp.cleanup', appFilter === 'all' ? '' : appFilter, 'expired', '清理过期验证码挑战（保留频控历史）');
    return jsonRes({ ok: true, message: '已清理过期验证码（不影响每小时限频统计）' });
  }

  if (route === 'admin/telemetry' && method === 'GET') {
    const appFilter = (url.searchParams.get('app_id') || 'all').trim().toLowerCase();
    const limit = Math.max(10, Math.min(300, Number(url.searchParams.get('limit')) || 100));
    let query = `app_telemetry?select=id,app_id,install_id,event_name,platform,app_version,created_at&order=created_at.desc&limit=${limit}`;
    if (appFilter !== 'all') query += `&app_id=eq.${encodeURIComponent(appFilter)}`;
    const res = await sbFetch(query);
    return jsonRes({ ok: true, events: Array.isArray(res.data) ? res.data : [] });
  }

  if (route === 'admin/audit-logs' && method === 'GET') {
    const appFilter = (url.searchParams.get('app_id') || 'all').trim().toLowerCase();
    const limit = Math.max(10, Math.min(200, Number(url.searchParams.get('limit')) || 80));
    let query = `admin_audit_logs?order=created_at.desc&limit=${limit}`;
    if (appFilter !== 'all') query += `&target_app_id=eq.${encodeURIComponent(appFilter)}`;
    const res = await sbFetch(query);
    return jsonRes({ ok: true, logs: Array.isArray(res.data) ? res.data : [] });
  }

  if (route === 'admin/apps' && method === 'POST') {
    const rawId = String(body.app_id || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{1,31}$/.test(rawId) || RESERVED_APP_IDS.has(rawId)) {
      return jsonRes({ ok: false, error: '应用 ID 仅允许 2~32 位小写字母、数字、下划线或连字符，且不能使用保留词' }, 400);
    }
    const appName = String(body.app_name || '').trim();
    if (!appName) return jsonRes({ ok: false, error: '应用名称不能为空' }, 400);
    const res = await sbFetch('app_configs', {
      method: 'POST',
      body: {
        app_id: rawId, app_name: appName, brand_subtitle: String(body.brand_subtitle || ''),
        app_icon_url: String(body.app_icon_url || ''), github_repo: String(body.github_repo || ''),
        billing_enabled: Boolean(body.billing_enabled), sender_name: String(body.sender_name || `${appName} 安全验证`),
        signup_subject: `[${appName}] 邮箱安全验证`, reset_subject: `[${appName}] 重置登录密码验证`,
        latest_version: String(body.latest_version || '1.0.0'), community_title: String(body.community_title || `${appName} 交流社群`),
        community_slogan: String(body.community_slogan || '开源免费 · 共同进步'),
      },
    });
    if (!res.ok) return jsonRes({ ok: false, error: '创建失败，应用 ID 可能已存在' }, 409);
    const created = Array.isArray(res.data) ? res.data[0] : res.data;
    await writeAudit(adminEmail, 'app.create', rawId, appName, `新增接入软件 ${rawId}`);
    return jsonRes({ ok: true, app: safeAppRow(created, settings) });
  }

  if (route.startsWith('admin/apps/') && method === 'PUT') {
    const appId = decodeURIComponent(route.slice('admin/apps/'.length));
    const allowed = [
      'app_name', 'brand_subtitle', 'app_icon_url', 'github_repo', 'billing_enabled', 'billing_currency', 'is_archived',
      'sender_name', 'sender_email', 'signup_subject', 'signup_html', 'reset_subject', 'reset_html',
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
    if (!res.ok || !updated) return jsonRes({ ok: false, error: '保存配置失败' }, 500);
    await writeAudit(adminEmail, 'app.update', appId, appId, '更新软件配置');
    return jsonRes({ ok: true, app: safeAppRow(updated, settings) });
  }

  if (route.startsWith('admin/apps/') && method === 'DELETE') {
    const appId = decodeURIComponent(route.slice('admin/apps/'.length));
    if (appId === 'cleankeeper') return jsonRes({ ok: false, error: '主应用 cleankeeper 不可删除' }, 400);
    const [uCheck, oCheck] = await Promise.all([
      sbFetch(`app_users?app_id=eq.${encodeURIComponent(appId)}&select=id&limit=1`),
      sbFetch(`app_orders?app_id=eq.${encodeURIComponent(appId)}&select=id&limit=1`),
    ]);
    if ((Array.isArray(uCheck.data) && uCheck.data.length > 0) || (Array.isArray(oCheck.data) && oCheck.data.length > 0)) {
      return jsonRes({ ok: false, error: '该应用已有注册用户或历史订单，为防数据永久丢失已禁止物理删除，请改用「归档」' }, 409);
    }
    const res = await sbFetch(`app_configs?app_id=eq.${encodeURIComponent(appId)}`, { method: 'DELETE', prefer: 'return=minimal' });
    if (!res.ok) return jsonRes({ ok: false, error: '删除应用失败' }, 500);
    await writeAudit(adminEmail, 'app.delete', appId, appId, `删除无用户空应用 ${appId}`);
    return jsonRes({ ok: true });
  }

  if (route === 'admin/test-email' && method === 'POST') {
    const appId = String(body.app_id || '').trim().toLowerCase();
    const toEmail = String(body.to_email || '').trim().toLowerCase();
    const purpose = body.purpose === 'reset' ? 'reset' : 'signup';
    if (!isValidEmail(toEmail)) return jsonRes({ ok: false, error: '请输入有效的测试收件邮箱' }, 400);
    const appCfg = await loadAppConfig(appId);
    if (!appCfg) return jsonRes({ ok: false, error: '未找到该应用' }, 404);
    const rl = await sbRpc('rpc_check_rate_limit', { p_scope: 'admin_test_email', p_bucket_key: adminEmail, p_window_sec: 3600, p_max_hits: 20 });
    if (rl.ok && rl.data && rl.data.ok === false) return jsonRes({ ok: false, error: '每小时最多发送 20 封测试邮件' }, 429);
    const res = await sendBrandedEmail(settings, appCfg, toEmail, purpose, '849206', {
      subject: typeof body.preview_subject === 'string' ? body.preview_subject : undefined,
      html: typeof body.preview_html === 'string' ? body.preview_html : undefined,
    });
    if (res.ok) await writeAudit(adminEmail, 'email.test', appId, toEmail, `发送测试邮件 (${purpose})`);
    return jsonRes(res, res.ok ? 200 : 502);
  }

  return jsonRes({ ok: false, error: 'Not Found' }, 404);
}
