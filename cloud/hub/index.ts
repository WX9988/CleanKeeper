import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { handleAdminRoute } from './admin.ts';
import {
  computeEffectiveMembership, createAdminSession, createUserSession, getClientIp,
  isDisposableEmail, isValidEmail, jsonRes, loadAppConfig, loadHubSettings,
  maybeNotifyNewFeedback, maybeTriggerOtpQuotaAlert, pbkdf2Hash, publicAppConfig,
  randomHex, randomOtp6, requireRateLimit, resolveCorsOrigin, resolveUserSession,
  sanitizeDiagnostics, sbFetch, sbRpc, sendBrandedEmail, sha256Hex, timingSafeEq,
  verifyHumanCaptcha, verifyProxyOrigin, writeAudit,
} from './utils.ts';

Deno.serve(async (request: Request) => {
  const url = new URL(request.url);
  const route = url.pathname
    .replace(/^\/functions\/v1\/hub\/?/, '')
    .replace(/^\/hub\/?/, '')
    .replace(/^\/api\/?/, '')
    .replace(/\/+$/, '');
  const method = request.method.toUpperCase();
  const isAdminRoute = route === 'admin/login' || route.startsWith('admin/');
  const corsOrigin = resolveCorsOrigin(request, isAdminRoute);

  if (method === 'OPTIONS') return jsonRes({ ok: true }, 200, false, corsOrigin);

  try {
  const preProxyCheck = verifyProxyOrigin(request);
  if (!preProxyCheck.ok) {
    return jsonRes({ ok: false, error: preProxyCheck.error }, preProxyCheck.status, true, corsOrigin);
  }

  let body: Record<string, any> = {};
  if (method !== 'GET' && method !== 'HEAD') {
    const raw = await request.text();
    if (raw.length > 512_000) return jsonRes({ ok: false, error: '请求体过大' }, 413, true, corsOrigin);
    if (raw.trim()) {
      try { body = JSON.parse(raw); } catch { return jsonRes({ ok: false, error: '无效的 JSON 请求体' }, 400, true, corsOrigin); }
    }
  }

  const settings = await loadHubSettings();
  if (!settings) return jsonRes({ ok: false, error: '中台数据库尚未初始化' }, 503, true, corsOrigin);

  const proxyCheck = verifyProxyOrigin(request, settings);
  if (!proxyCheck.ok) {
    return jsonRes({ ok: false, error: proxyCheck.error }, proxyCheck.status, true, corsOrigin);
  }

  const remoteIp = getClientIp(request);

  if (route === 'app-config' && method === 'GET') {
    const appId = (url.searchParams.get('app_id') || 'cleankeeper').trim().toLowerCase();
    const cfg = await loadAppConfig(appId);
    if (!cfg || cfg.is_archived) return jsonRes({ ok: false, error: '未找到该应用配置' }, 404);
    let plans: any[] = [];
    if (cfg.billing_enabled) {
      const pRes = await sbFetch(`app_plans?app_id=eq.${encodeURIComponent(cfg.app_id)}&order=sort_order.asc,created_at.asc`);
      plans = Array.isArray(pRes.data) ? pRes.data : [];
    }
    return jsonRes({ ok: true, config: publicAppConfig(cfg, settings, plans) }, 200, false);
  }

  if (route === 'auth/me' && method === 'GET') {
    const expectedApp = (url.searchParams.get('app_id') || '').trim().toLowerCase() || undefined;
    const authRes = await resolveUserSession(request, expectedApp);
    if (!authRes.ok) return jsonRes({ ok: false, error: authRes.error }, authRes.status);
    const u = authRes.user;
    const mem = computeEffectiveMembership(u);
    return jsonRes({
      ok: true,
      signed: true,
      session: {
        userId: u.id,
        appId: u.app_id,
        email: u.email,
        displayName: u.display_name || u.email.split('@')[0],
        avatarId: u.avatar_id || 'dario',
        isGuest: false,
        membershipTier: mem.tier,
        membershipType: mem.type,
        membershipActive: mem.active,
        membershipExpiresAt: mem.expiresAt,
        loggedInAt: u.last_login_at || authRes.session.created_at || new Date().toISOString(),
      },
      membership: mem,
    });
  }

  if (route === 'auth/logout' && method === 'POST') {
    const auth = request.headers.get('Authorization') || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (!token || !token.startsWith('ck_u_')) {
      return jsonRes({ ok: true, cloudRevoked: true, alreadyRevoked: true });
    }
    const tokenHash = await sha256Hex(token);
    const rev = await sbFetch(`user_sessions?token_hash=eq.${encodeURIComponent(tokenHash)}&revoked_at=is.null`, {
      method: 'PATCH',
      body: { revoked_at: new Date().toISOString() },
      prefer: 'return=representation',
    });
    if (!rev.ok) {
      return jsonRes({ ok: false, cloudRevoked: false, error: '云端会话撤销失败，请重试' }, 503);
    }
    if (Array.isArray(rev.data) && rev.data.length >= 1) {
      return jsonRes({ ok: true, cloudRevoked: true });
    }
    const check = await sbFetch(`user_sessions?token_hash=eq.${encodeURIComponent(tokenHash)}&select=id,revoked_at,expires_at&limit=1`);
    if (!check.ok) {
      return jsonRes({ ok: false, cloudRevoked: false, error: '云端会话撤销状态无法确认，请重试' }, 503);
    }
    const row = Array.isArray(check.data) ? check.data[0] : null;
    if (!row || row.revoked_at || new Date(row.expires_at).getTime() <= Date.now()) {
      return jsonRes({ ok: true, cloudRevoked: true, alreadyRevoked: true });
    }
    return jsonRes({ ok: false, cloudRevoked: false, error: '云端会话未能确认撤销，请重试' }, 503);
  }

  if (route === 'auth/profile' && method === 'PATCH') {
    const authRes = await resolveUserSession(request);
    if (!authRes.ok) return jsonRes({ ok: false, error: authRes.error }, authRes.status);
    const patch: Record<string, unknown> = {};
    if (typeof body.display_name === 'string' && body.display_name.trim()) patch.display_name = body.display_name.trim().slice(0, 48);
    if (typeof body.avatar_id === 'string' && body.avatar_id.trim()) patch.avatar_id = body.avatar_id.trim().slice(0, 32);
    if (Object.keys(patch).length > 0) {
      const upd = await sbFetch(`app_users?id=eq.${encodeURIComponent(authRes.user.id)}`, { method: 'PATCH', prefer: 'return=minimal', body: patch });
      if (!upd.ok) return jsonRes({ ok: false, error: '资料保存失败，请重试' }, 503);
    }
    return jsonRes({ ok: true, displayName: patch.display_name || authRes.user.display_name, avatarId: patch.avatar_id || authRes.user.avatar_id });
  }

  if (route === 'membership/status' && method === 'GET') {
    const expectedApp = (url.searchParams.get('app_id') || '').trim().toLowerCase() || undefined;
    const authRes = await resolveUserSession(request, expectedApp);
    if (!authRes.ok) return jsonRes({ ok: false, error: authRes.error }, authRes.status);
    const mem = computeEffectiveMembership(authRes.user);
    return jsonRes({ ok: true, app_id: authRes.user.app_id, membership: mem });
  }

  if (route === 'membership/redeem' && method === 'POST') {
    const expectedApp = String(body.app_id || '').trim().toLowerCase() || undefined;
    const authRes = await resolveUserSession(request, expectedApp);
    if (!authRes.ok) return jsonRes({ ok: false, error: authRes.error }, authRes.status);
    const rl = await requireRateLimit('redeem', `${authRes.user.app_id}:${authRes.user.id}`, 300, 15, '尝试过于频繁，请 5 分钟后再试');
    if (!rl.ok) return jsonRes({ ok: false, error: rl.error }, rl.status);
    const code = String(body.code || '').trim().toUpperCase();
    if (!code) return jsonRes({ ok: false, error: '请输入有效的激活码' }, 400);
    const idemKey = String(body.idempotency_key || request.headers.get('X-Idempotency-Key') || '').trim();
    const rpcRes = await sbRpc('rpc_redeem_license_atomic', {
      p_app_id: authRes.user.app_id,
      p_user_id: authRes.user.id,
      p_code: code,
      p_idempotency_key: idemKey,
      p_actor: 'self',
      p_dry_run: false,
    });
    if (!rpcRes.ok || !rpcRes.data) return jsonRes({ ok: false, error: '兑换服务暂时不可用，请重试' }, 503);
    return jsonRes(rpcRes.data, rpcRes.data.ok ? 200 : (rpcRes.data.status || 400));
  }

  if (route === 'telemetry' && method === 'POST') {
    const appId = String(body.app_id || 'cleankeeper').trim().toLowerCase();
    const installId = String(body.install_id || '').trim().slice(0, 128);
    if (!installId) return jsonRes({ ok: false, error: 'invalid telemetry payload' }, 400);
    const appCfg = await loadAppConfig(appId);
    if (!appCfg || appCfg.is_archived) return jsonRes({ ok: false, error: 'unknown or archived app_id' }, 404);
    const rl = await requireRateLimit('telemetry', `${appId}:${installId}`, 3600, 30, '遥测上报过于频繁');
    if (!rl.ok) return jsonRes({ ok: false, error: rl.error }, rl.status);
    const ins = await sbFetch('app_telemetry', {
      method: 'POST',
      prefer: 'return=minimal',
      body: {
        app_id: appId,
        install_id: installId,
        event_name: 'app_open',
        platform: String(body.platform || 'unknown').slice(0, 32),
        app_version: String(body.app_version || '1.0.0').slice(0, 32),
        user_email: null,
      },
    });
    return jsonRes({ ok: ins.ok }, ins.ok ? 200 : 503);
  }

  if (route === 'feedback' && method === 'POST') {
    const appId = String(body.app_id || 'cleankeeper').trim().toLowerCase();
    const appCfg = await loadAppConfig(appId);
    if (!appCfg || appCfg.is_archived) return jsonRes({ ok: false, error: '未注册或已归档的应用标识' }, 404);

    const rawCat = body.category === undefined || body.category === null || body.category === ''
      ? 'bug'
      : String(body.category).trim().toLowerCase();
    if (!['bug', 'feature', 'compat', 'other'].includes(rawCat)) {
      return jsonRes({ ok: false, error: '无效的反馈类型（支持 bug / feature / compat / other）' }, 400);
    }

    const content = String(body.content || '').trim();
    if (content.length < 5 || content.length > 2000) {
      return jsonRes({ ok: false, error: '反馈内容需在 5~2000 字之间' }, 400);
    }

    const contact = String(body.contact || '').trim();
    if (contact.length > 160) {
      return jsonRes({ ok: false, error: '联系方式长度不能超过 160 字' }, 400);
    }

    const diagCheck = sanitizeDiagnostics(body.diagnostics);
    if (!diagCheck.ok) {
      return jsonRes({ ok: false, error: diagCheck.error }, 400);
    }

    const rl = await requireRateLimit('feedback', `${remoteIp || 'unknown'}:${appId}`, 3600, 5, '反馈提交过于频繁，请 1 小时后再试');
    if (!rl.ok) return jsonRes({ ok: false, error: rl.error }, rl.status);

    let userId: string | null = null;
    let userEmail = '';
    const authHdr = request.headers.get('Authorization') || '';
    if (authHdr.startsWith('Bearer ck_u_')) {
      const authRes = await resolveUserSession(request, appId);
      if (authRes.ok) {
        userId = authRes.user.id;
        userEmail = String(authRes.user.email || '');
      }
    }

    const appVersion = String(body.app_version || '').trim().slice(0, 32);
    const platform = String(body.platform || '').trim().slice(0, 32);
    const ins = await sbFetch('app_feedback', {
      method: 'POST',
      body: {
        app_id: appId,
        user_id: userId,
        user_email: userEmail,
        category: rawCat,
        content,
        contact,
        app_version: appVersion,
        platform,
        diagnostics: diagCheck.value,
        status: 'open',
        remote_ip: remoteIp,
      },
    });
    if (!ins.ok) return jsonRes({ ok: false, error: '反馈提交失败，请稍后重试' }, 503);
    const created = Array.isArray(ins.data) ? ins.data[0] : ins.data;

    void maybeNotifyNewFeedback(settings, appCfg, created || {
      app_id: appId,
      category: rawCat,
      content,
      contact,
      user_email: userEmail,
      app_version: appVersion,
      platform,
      diagnostics: diagCheck.value,
    }).catch(() => {});

    return jsonRes({ ok: true, id: created?.id || '', message: '感谢反馈，我们已收到并将尽快跟进' });
  }

  if ((route === 'auth/send-otp' || route === 'auth/send-reset-otp') && method === 'POST') {
    let purpose: 'signup' | 'login' | 'reset';
    if (route === 'auth/send-reset-otp') {
      purpose = 'reset';
    } else if (body.purpose === undefined || body.purpose === null || body.purpose === '') {
      purpose = 'signup';
    } else if (body.purpose === 'signup' || body.purpose === 'login' || body.purpose === 'reset') {
      purpose = body.purpose;
    } else {
      return jsonRes({ ok: false, error: '无效的验证码用途（仅支持 signup / login / reset）' }, 400);
    }

    const appId = String(body.app_id || 'cleankeeper').trim().toLowerCase();
    const email = String(body.email || '').trim().toLowerCase();
    const captchaToken = String(body.captcha_token || '').trim();
    const appCfg = await loadAppConfig(appId);
    if (!appCfg || appCfg.is_archived) return jsonRes({ ok: false, error: '未注册或已归档的应用标识' }, 404);
    if (!isValidEmail(email)) return jsonRes({ ok: false, error: '请输入有效的邮箱地址' }, 400);
    if (!appCfg.allow_disposable_email && isDisposableEmail(email)) {
      return jsonRes({ ok: false, error: '暂不支持临时 / 一次性邮箱，请使用常用邮箱' }, 400);
    }

    const human = await verifyHumanCaptcha(settings, appCfg, captchaToken, remoteIp, 'otp_auth');
    if (!human.ok) return jsonRes({ ok: false, error: human.error || '人机验证未通过' }, human.status || 400);

    const existingUserRes = await sbFetch(`app_users?app_id=eq.${encodeURIComponent(appId)}&email=eq.${encodeURIComponent(email)}&select=id,is_banned&limit=1`);
    if (!existingUserRes.ok) return jsonRes({ ok: false, error: '账号服务暂时不可用' }, 503);
    const existingUser = Array.isArray(existingUserRes.data) ? existingUserRes.data[0] : null;
    if (purpose === 'signup' && existingUser) return jsonRes({ ok: false, error: '该邮箱已在此软件注册，请直接登录' }, 409);
    if ((purpose === 'reset' || purpose === 'login') && !existingUser) return jsonRes({ ok: false, error: '该邮箱尚未注册，请先注册账号' }, 404);
    if ((purpose === 'reset' || purpose === 'login') && existingUser?.is_banned) return jsonRes({ ok: false, error: '该账号状态异常，暂不可操作' }, 403);

    const cooldownSec = Math.max(15, Number(appCfg.otp_cooldown_sec) || 60);
    const hourlyLimit = Math.max(1, Number(appCfg.otp_hourly_limit) || 5);
    const quota = await sbRpc('rpc_reserve_otp_quota', {
      p_app_id: appId, p_email: email, p_purpose: purpose, p_remote_ip: remoteIp,
      p_cooldown_sec: cooldownSec, p_hourly_limit: hourlyLimit, p_ip_hourly_limit: 30,
    });
    if (!quota.ok || !quota.data || typeof quota.data.ok !== 'boolean') {
      return jsonRes({ ok: false, error: '频控服务暂不可用，请重试' }, 503);
    }
    if (!quota.data.ok) {
      return jsonRes({ ok: false, error: quota.data.error, retryAfter: quota.data.retry_after }, quota.data.status || 429);
    }

    const logId = quota.data.log_id;
    const code = randomOtp6();
    const codeSalt = randomHex(12);
    const codeHash = await sha256Hex(`${codeSalt}:${code}`);
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();

    const issueRes = await sbRpc('rpc_issue_otp_challenge', {
      p_app_id: appId, p_email: email, p_purpose: purpose,
      p_code_salt: codeSalt, p_code_hash: codeHash, p_expires_at: expiresAt,
    });
    if (!issueRes.ok || !issueRes.data?.ok) {
      await sbFetch(`otp_send_logs?id=eq.${logId}`, { method: 'PATCH', prefer: 'return=minimal', body: { status: 'failed' } });
      return jsonRes({ ok: false, error: '验证码持久化失败，请重试' }, 503);
    }

    const otpId = issueRes.data.otp_id;
    const mailRes = await sendBrandedEmail(settings, appCfg, email, purpose, code);
    if (!mailRes.ok) {
      if (mailRes.outcome === 'rejected') {
        if (otpId) await sbFetch(`app_otps?id=eq.${otpId}`, { method: 'PATCH', prefer: 'return=minimal', body: { revoked_at: new Date().toISOString() } });
        await sbFetch(`otp_send_logs?id=eq.${logId}`, { method: 'PATCH', prefer: 'return=minimal', body: { status: 'failed' } });
      } else {
        await sbFetch(`otp_send_logs?id=eq.${logId}`, { method: 'PATCH', prefer: 'return=minimal', body: { status: 'unknown' } });
      }
      return jsonRes({ ok: false, outcome: mailRes.outcome, error: mailRes.error }, mailRes.outcome === 'unknown' ? 504 : 502);
    }

    await sbFetch(`otp_send_logs?id=eq.${logId}`, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: { status: 'sent', provider_message_id: mailRes.messageId || '' },
    });
    void maybeTriggerOtpQuotaAlert(settings).catch(() => {});

    return jsonRes({ ok: true, sent: true, mode: 'cloud', purpose, cooldownSec, ttlSec: 600, message: '6 位验证码已发送至你的邮箱，请查收（含垃圾邮件箱）' });
  }

  if (route === 'auth/register' && method === 'POST') {
    const appId = String(body.app_id || 'cleankeeper').trim().toLowerCase();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const code = String(body.code || '').trim();
    const displayName = String(body.display_name || '').trim().slice(0, 48) || email.split('@')[0];
    const avatarId = String(body.avatar_id || 'dario').trim().slice(0, 32);
    if (!isValidEmail(email) || password.length < 6 || password.length > 128 || !/^\d{6}$/.test(code)) {
      return jsonRes({ ok: false, error: '请填写完整的邮箱、6~128 位密码及 6 位数字验证码' }, 400);
    }
    const appCfg = await loadAppConfig(appId);
    if (!appCfg || appCfg.is_archived) return jsonRes({ ok: false, error: '应用不存在或已归档' }, 404);

    const rl = await requireRateLimit('user_register', `${remoteIp || 'unknown'}:${appId}`, 900, 20, '注册请求过于频繁，请稍后再试');
    if (!rl.ok) return jsonRes({ ok: false, error: rl.error }, rl.status);

    const passSalt = randomHex(16);
    const passHash = await pbkdf2Hash(password, passSalt);
    const rawToken = `ck_u_${randomHex(32)}`;
    const tokenHash = await sha256Hex(rawToken);
    const sessionExpiresAt = new Date(Date.now() + 30 * 86400_000).toISOString();

    const regRes = await sbRpc('rpc_register_with_otp_atomic', {
      p_app_id: appId, p_email: email, p_code: code,
      p_display_name: displayName, p_avatar_id: avatarId,
      p_password_salt: passSalt, p_password_hash: passHash,
      p_session_token_hash: tokenHash, p_session_expires_at: sessionExpiresAt,
      p_device_id: String(body.install_id || ''), p_platform: String(body.platform || ''),
    });
    if (!regRes.ok || !regRes.data) return jsonRes({ ok: false, error: '注册服务异常，请重试' }, 503);
    if (!regRes.data.ok) return jsonRes({ ok: false, error: regRes.data.error }, regRes.data.status || 400);

    const user = regRes.data.user;
    if (body.install_id) {
      sbFetch('app_telemetry', { method: 'POST', prefer: 'return=minimal', body: { app_id: appId, install_id: String(body.install_id).slice(0, 128), event_name: 'signup', platform: String(body.platform || 'unknown').slice(0, 32), app_version: String(body.app_version || '1.0.0').slice(0, 32), user_email: null } }).catch(() => {});
    }

    return jsonRes({
      ok: true,
      token: rawToken,
      sessionExpiresAt,
      session: {
        userId: user.id, appId: user.app_id, email: user.email,
        displayName: user.display_name || displayName, avatarId: user.avatar_id || avatarId,
        isGuest: false, membershipTier: 'free', membershipType: 'free', membershipActive: false,
        membershipExpiresAt: null, loggedInAt: user.last_login_at || new Date().toISOString(),
      },
    });
  }

  if (route === 'auth/login-otp' && method === 'POST') {
    const appId = String(body.app_id || 'cleankeeper').trim().toLowerCase();
    const email = String(body.email || '').trim().toLowerCase();
    const code = String(body.code || '').trim();
    if (!isValidEmail(email) || !/^\d{6}$/.test(code)) return jsonRes({ ok: false, error: '请填写完整邮箱和 6 位验证码' }, 400);
    const appCfg = await loadAppConfig(appId);
    if (!appCfg || appCfg.is_archived) return jsonRes({ ok: false, error: '应用不存在或已归档' }, 404);

    const rl = await requireRateLimit('user_login_otp', `${appId}:${email}`, 900, 15, '验证码登录尝试过多，请稍后再试');
    if (!rl.ok) return jsonRes({ ok: false, error: rl.error }, rl.status);

    const rawToken = `ck_u_${randomHex(32)}`;
    const tokenHash = await sha256Hex(rawToken);
    const sessionExpiresAt = new Date(Date.now() + 30 * 86400_000).toISOString();

    const loginRes = await sbRpc('rpc_login_with_otp_atomic', {
      p_app_id: appId, p_email: email, p_code: code,
      p_session_token_hash: tokenHash, p_session_expires_at: sessionExpiresAt,
      p_device_id: String(body.install_id || ''), p_platform: String(body.platform || ''),
    });
    if (!loginRes.ok || !loginRes.data) return jsonRes({ ok: false, error: '验证登录服务异常，请重试' }, 503);
    if (!loginRes.data.ok) return jsonRes({ ok: false, error: loginRes.data.error }, loginRes.data.status || 400);

    const user = loginRes.data.user;
    const mem = computeEffectiveMembership(user);
    return jsonRes({
      ok: true,
      token: rawToken,
      sessionExpiresAt,
      session: {
        userId: user.id, appId: user.app_id, email: user.email,
        displayName: user.display_name || user.email.split('@')[0], avatarId: user.avatar_id || 'dario',
        isGuest: false, membershipTier: mem.tier, membershipType: mem.type, membershipActive: mem.active,
        membershipExpiresAt: mem.expiresAt, loggedInAt: user.last_login_at || new Date().toISOString(),
      },
    });
  }

  if (route === 'auth/login' && method === 'POST') {
    const appId = String(body.app_id || 'cleankeeper').trim().toLowerCase();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!isValidEmail(email) || !password) return jsonRes({ ok: false, error: '请输入有效的邮箱和密码' }, 400);

    const appCfg = await loadAppConfig(appId);
    if (!appCfg || appCfg.is_archived) return jsonRes({ ok: false, error: '应用不存在或已归档' }, 404);

    const [rlAcct, rlIp] = await Promise.all([
      requireRateLimit('user_login_acct', `${appId}:${email}`, 900, 15, '该账号登录尝试次数过多，请 15 分钟后再试'),
      requireRateLimit('user_login_ip', `${remoteIp || 'unknown'}:${appId}`, 900, 40, '当前网络登录尝试次数过多，请 15 分钟后再试'),
    ]);
    if (!rlAcct.ok) return jsonRes({ ok: false, error: rlAcct.error }, rlAcct.status);
    if (!rlIp.ok) return jsonRes({ ok: false, error: rlIp.error }, rlIp.status);

    const userRes = await sbFetch(`app_users?app_id=eq.${encodeURIComponent(appId)}&email=eq.${encodeURIComponent(email)}&limit=1`);
    if (!userRes.ok) return jsonRes({ ok: false, error: '登录服务暂不可用' }, 503);
    const user = Array.isArray(userRes.data) ? userRes.data[0] : null;
    if (!user) {
      await pbkdf2Hash(password || 'dummy', '0000000000000000');
      return jsonRes({ ok: false, error: '邮箱或密码错误' }, 401);
    }
    if (!timingSafeEq(await pbkdf2Hash(password, user.password_salt), user.password_hash)) {
      return jsonRes({ ok: false, error: '邮箱或密码错误' }, 401);
    }
    if (user.is_banned) return jsonRes({ ok: false, error: '该账号已被管理员停用，如有疑问请联系社群管理员' }, 403);

    const loggedInAt = new Date().toISOString();
    await sbFetch(`app_users?id=eq.${user.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { last_login_at: loggedInAt } });
    const sess = await createUserSession(user, body.install_id, body.platform);
    if (!sess) return jsonRes({ ok: false, error: '会话签发失败，请重试' }, 500);

    if (body.install_id) {
      sbFetch('app_telemetry', { method: 'POST', prefer: 'return=minimal', body: { app_id: appId, install_id: String(body.install_id).slice(0, 128), event_name: 'login', platform: String(body.platform || 'unknown').slice(0, 32), app_version: String(body.app_version || '1.0.0').slice(0, 32), user_email: null } }).catch(() => {});
    }
    const mem = computeEffectiveMembership(user);
    return jsonRes({
      ok: true,
      token: sess.token,
      sessionExpiresAt: sess.expiresAt,
      session: {
        userId: user.id, appId: user.app_id, email: user.email,
        displayName: user.display_name || user.email.split('@')[0], avatarId: user.avatar_id || 'dario',
        isGuest: false, membershipTier: mem.tier, membershipType: mem.type, membershipActive: mem.active,
        membershipExpiresAt: mem.expiresAt, loggedInAt,
      },
    });
  }

  if (route === 'auth/reset-password' && method === 'POST') {
    const appId = String(body.app_id || 'cleankeeper').trim().toLowerCase();
    const email = String(body.email || '').trim().toLowerCase();
    const code = String(body.code || '').trim();
    const newPassword = String(body.new_password || body.password || '');
    if (!isValidEmail(email) || newPassword.length < 6 || newPassword.length > 128 || !/^\d{6}$/.test(code)) {
      return jsonRes({ ok: false, error: '请填写完整的邮箱、6~128 位新密码及 6 位验证码' }, 400);
    }
    const appCfg = await loadAppConfig(appId);
    if (!appCfg || appCfg.is_archived) return jsonRes({ ok: false, error: '应用不存在或已归档' }, 404);

    const rl = await requireRateLimit('user_reset', `${appId}:${email}`, 900, 15, '重置密码尝试过多，请稍后再试');
    if (!rl.ok) return jsonRes({ ok: false, error: rl.error }, rl.status);

    const passSalt = randomHex(16);
    const passHash = await pbkdf2Hash(newPassword, passSalt);
    const rawToken = `ck_u_${randomHex(32)}`;
    const tokenHash = await sha256Hex(rawToken);
    const sessionExpiresAt = new Date(Date.now() + 30 * 86400_000).toISOString();

    const resetRes = await sbRpc('rpc_reset_password_with_otp_atomic', {
      p_app_id: appId, p_email: email, p_code: code,
      p_new_salt: passSalt, p_new_hash: passHash,
      p_session_token_hash: tokenHash, p_session_expires_at: sessionExpiresAt,
      p_device_id: String(body.install_id || ''), p_platform: String(body.platform || ''),
    });
    if (!resetRes.ok || !resetRes.data) return jsonRes({ ok: false, error: '重置密码服务异常，请重试' }, 503);
    if (!resetRes.data.ok) return jsonRes({ ok: false, error: resetRes.data.error }, resetRes.data.status || 400);

    const updatedUser = resetRes.data.user;
    const mem = computeEffectiveMembership(updatedUser);
    return jsonRes({
      ok: true,
      token: rawToken,
      sessionExpiresAt,
      session: {
        userId: updatedUser.id, appId: updatedUser.app_id, email: updatedUser.email,
        displayName: updatedUser.display_name || updatedUser.email.split('@')[0], avatarId: updatedUser.avatar_id || 'dario',
        isGuest: false, membershipTier: mem.tier, membershipType: mem.type, membershipActive: mem.active,
        membershipExpiresAt: mem.expiresAt, loggedInAt: updatedUser.last_login_at || new Date().toISOString(),
      },
    });
  }

  if (route === 'admin/login' && method === 'POST') {
    const rl = await requireRateLimit('admin_login', remoteIp || 'unknown', 900, 10, '管理员登录尝试过多，请 15 分钟后再试');
    if (!rl.ok) return jsonRes({ ok: false, error: rl.error }, rl.status, true, corsOrigin);

    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const expectedEmail = String(settings.admin_email || '').trim().toLowerCase();
    const computed = await pbkdf2Hash(password, settings.admin_password_salt);
    if (email !== expectedEmail || !timingSafeEq(computed, settings.admin_password_hash)) {
      return jsonRes({ ok: false, error: '管理员邮箱或密码错误' }, 401, true, corsOrigin);
    }
    const adminSess = await createAdminSession(email, Number(settings.admin_token_version) || 1, settings.admin_jwt_secret, remoteIp);
    if (!adminSess) return jsonRes({ ok: false, error: '管理员会话签发失败，请重试' }, 503, true, corsOrigin);
    await writeAudit(email, 'admin.login', '', email, '登录统一管理中台');
    return jsonRes({ ok: true, token: adminSess.token, expiresAt: adminSess.expiresAt, email }, 200, true, corsOrigin);
  }

  if (route.startsWith('admin/')) {
    return await handleAdminRoute(request, route, method, url, body, settings, corsOrigin);
  }

  return jsonRes({ ok: false, error: 'Not Found' }, 404);
  } catch {
    return jsonRes({ ok: false, error: '服务暂时不可用，请稍后重试' }, 503, true, corsOrigin);
  }
});
