import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { handleAdminRoute } from './admin.ts';
import {
  computeEffectiveMembership, createUserSession, getClientIp, isDisposableEmail,
  isValidEmail, jsonRes, loadAppConfig, loadHubSettings, pbkdf2Hash, publicAppConfig,
  randomHex, randomOtp6, resolveUserSession, revokeAllUserSessions, sbFetch, sbRpc,
  sendBrandedEmail, sha256Hex, signAdminJwt, timingSafeEq, verifyHumanCaptcha, writeAudit,
} from './utils.ts';

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return jsonRes({ ok: true }, 200, false);

  const url = new URL(request.url);
  const route = url.pathname
    .replace(/^\/functions\/v1\/hub\/?/, '')
    .replace(/^\/hub\/?/, '')
    .replace(/^\/api\/?/, '')
    .replace(/\/+$/, '');
  const method = request.method.toUpperCase();

  let body: Record<string, any> = {};
  if (method !== 'GET' && method !== 'HEAD') {
    const raw = await request.text();
    if (raw.length > 512_000) return jsonRes({ ok: false, error: '请求体过大' }, 413);
    if (raw.trim()) {
      try { body = JSON.parse(raw); } catch { return jsonRes({ ok: false, error: '无效的 JSON 请求体' }, 400); }
    }
  }

  const settings = await loadHubSettings();
  if (!settings) return jsonRes({ ok: false, error: '中台数据库尚未初始化' }, 503);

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
      },
      membership: mem,
    });
  }

  if (route === 'auth/logout' && method === 'POST') {
    const authRes = await resolveUserSession(request);
    if (authRes.ok) {
      await sbFetch(`user_sessions?id=eq.${authRes.session.id}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: { revoked_at: new Date().toISOString() },
      });
    }
    return jsonRes({ ok: true });
  }

  if (route === 'auth/profile' && method === 'PATCH') {
    const authRes = await resolveUserSession(request);
    if (!authRes.ok) return jsonRes({ ok: false, error: authRes.error }, authRes.status);
    const patch: Record<string, unknown> = {};
    if (typeof body.display_name === 'string' && body.display_name.trim()) patch.display_name = body.display_name.trim().slice(0, 48);
    if (typeof body.avatar_id === 'string' && body.avatar_id.trim()) patch.avatar_id = body.avatar_id.trim().slice(0, 32);
    if (Object.keys(patch).length > 0) {
      await sbFetch(`app_users?id=eq.${authRes.user.id}`, { method: 'PATCH', prefer: 'return=minimal', body: patch });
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
    const rl = await sbRpc('rpc_check_rate_limit', { p_scope: 'redeem', p_bucket_key: `${authRes.user.app_id}:${authRes.user.id}`, p_window_sec: 300, p_max_hits: 15 });
    if (rl.ok && rl.data && rl.data.ok === false) return jsonRes({ ok: false, error: '尝试过于频繁，请 5 分钟后再试' }, 429);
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
    const installId = String(body.install_id || '').trim();
    if (!installId) return jsonRes({ ok: false, error: 'invalid telemetry payload' }, 400);
    const appCfg = await loadAppConfig(appId);
    if (!appCfg) return jsonRes({ ok: false, error: 'unknown app_id' }, 404);
    const ins = await sbFetch('app_telemetry', {
      method: 'POST',
      prefer: 'return=minimal',
      body: {
        app_id: appId,
        install_id: installId.slice(0, 128),
        event_name: 'app_open',
        platform: String(body.platform || 'unknown').slice(0, 32),
        app_version: String(body.app_version || '1.0.0').slice(0, 32),
        user_email: null,
      },
    });
    return jsonRes({ ok: ins.ok }, ins.ok ? 200 : 503);
  }

  if ((route === 'auth/send-otp' || route === 'auth/send-reset-otp') && method === 'POST') {
    const purpose: 'signup' | 'reset' | 'login' =
      route === 'auth/send-reset-otp' ? 'reset' : body.purpose === 'login' ? 'login' : 'signup';
    const appId = String(body.app_id || 'cleankeeper').trim().toLowerCase();
    const email = String(body.email || '').trim().toLowerCase();
    const captchaToken = String(body.captcha_token || '').trim();
    const appCfg = await loadAppConfig(appId);
    if (!appCfg || appCfg.is_archived) return jsonRes({ ok: false, error: '未注册的应用标识' }, 404);
    if (!isValidEmail(email)) return jsonRes({ ok: false, error: '请输入有效的邮箱地址' }, 400);
    if (!appCfg.allow_disposable_email && isDisposableEmail(email)) {
      return jsonRes({ ok: false, error: '暂不支持临时 / 一次性邮箱，请使用常用邮箱' }, 400);
    }

    const human = await verifyHumanCaptcha(settings, appCfg, captchaToken, remoteIp);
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
    if (!quota.ok || !quota.data) return jsonRes({ ok: false, error: '频控服务暂不可用，请重试' }, 503);
    if (!quota.data.ok) return jsonRes({ ok: false, error: quota.data.error, retryAfter: quota.data.retry_after }, quota.data.status || 429);

    const logId = quota.data.log_id;
    const code = randomOtp6();
    const codeSalt = randomHex(12);
    const codeHash = await sha256Hex(`${codeSalt}:${code}`);
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();

    const otpInsert = await sbFetch('app_otps', {
      method: 'POST',
      body: { app_id: appId, email, purpose, code_salt: codeSalt, code_hash: codeHash, expires_at: expiresAt },
    });
    if (!otpInsert.ok) {
      await sbFetch(`otp_send_logs?id=eq.${logId}`, { method: 'PATCH', prefer: 'return=minimal', body: { status: 'failed' } });
      return jsonRes({ ok: false, error: '验证码持久化失败，请重试' }, 503);
    }

    const mailRes = await sendBrandedEmail(settings, appCfg, email, purpose, code);
    if (!mailRes.ok) {
      const otpRow = Array.isArray(otpInsert.data) ? otpInsert.data[0] : null;
      if (otpRow?.id) await sbFetch(`app_otps?id=eq.${otpRow.id}`, { method: 'DELETE', prefer: 'return=minimal' });
      await sbFetch(`otp_send_logs?id=eq.${logId}`, { method: 'PATCH', prefer: 'return=minimal', body: { status: 'failed' } });
      return jsonRes({ ok: false, error: mailRes.error }, 502);
    }

    await sbFetch(`otp_send_logs?id=eq.${logId}`, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: { status: 'sent', provider_message_id: mailRes.messageId || '' },
    });

    return jsonRes({ ok: true, sent: true, mode: 'cloud', cooldownSec, ttlSec: 600, message: '6 位验证码已发送至你的邮箱，请查收（含垃圾邮件箱）' });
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

    const vRes = await sbRpc('rpc_verify_and_consume_otp', { p_app_id: appId, p_email: email, p_purpose: 'signup', p_code: code });
    if (!vRes.ok || !vRes.data) return jsonRes({ ok: false, error: '验证服务异常' }, 503);
    if (!vRes.data.ok) return jsonRes({ ok: false, error: vRes.data.error }, vRes.data.status || 400);

    const passSalt = randomHex(16);
    const passHash = await pbkdf2Hash(password, passSalt);
    const createRes = await sbFetch('app_users', {
      method: 'POST',
      body: { app_id: appId, email, display_name: displayName, avatar_id: avatarId, password_salt: passSalt, password_hash: passHash },
    });
    if (!createRes.ok) {
      return jsonRes({ ok: false, error: createRes.status === 409 ? '该邮箱已注册，请直接登录' : '账号创建失败，请稍后重试' }, createRes.status === 409 ? 409 : 500);
    }
    const user = Array.isArray(createRes.data) ? createRes.data[0] : createRes.data;
    const sess = await createUserSession(user, body.install_id, body.platform);
    if (!sess) return jsonRes({ ok: false, error: '会话创建失败，请直接登录' }, 500);

    if (body.install_id) {
      sbFetch('app_telemetry', { method: 'POST', prefer: 'return=minimal', body: { app_id: appId, install_id: String(body.install_id).slice(0, 128), event_name: 'signup', platform: String(body.platform || 'unknown').slice(0, 32), app_version: String(body.app_version || '1.0.0').slice(0, 32), user_email: null } }).catch(() => {});
    }

    return jsonRes({
      ok: true,
      token: sess.token,
      sessionExpiresAt: sess.expiresAt,
      session: { userId: user.id, email, displayName, avatarId, isGuest: false, membershipTier: 'free', membershipType: 'free', membershipActive: false, membershipExpiresAt: null, loggedInAt: new Date().toISOString() },
    });
  }

  if (route === 'auth/login-otp' && method === 'POST') {
    const appId = String(body.app_id || 'cleankeeper').trim().toLowerCase();
    const email = String(body.email || '').trim().toLowerCase();
    const code = String(body.code || '').trim();
    if (!isValidEmail(email) || !/^\d{6}$/.test(code)) return jsonRes({ ok: false, error: '请填写完整邮箱和 6 位验证码' }, 400);

    const vRes = await sbRpc('rpc_verify_and_consume_otp', { p_app_id: appId, p_email: email, p_purpose: 'login', p_code: code });
    if (!vRes.ok || !vRes.data) return jsonRes({ ok: false, error: '验证服务异常' }, 503);
    if (!vRes.data.ok) return jsonRes({ ok: false, error: vRes.data.error }, vRes.data.status || 400);

    const uRes = await sbFetch(`app_users?app_id=eq.${encodeURIComponent(appId)}&email=eq.${encodeURIComponent(email)}&limit=1`);
    const user = Array.isArray(uRes.data) ? uRes.data[0] : null;
    if (!user) return jsonRes({ ok: false, error: '该邮箱尚未注册' }, 404);
    if (user.is_banned) return jsonRes({ ok: false, error: '该账号已被管理员停用' }, 403);

    await sbFetch(`app_users?id=eq.${user.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { last_login_at: new Date().toISOString() } });
    const sess = await createUserSession(user, body.install_id, body.platform);
    if (!sess) return jsonRes({ ok: false, error: '会话创建失败' }, 500);
    const mem = computeEffectiveMembership(user);
    return jsonRes({
      ok: true,
      token: sess.token,
      sessionExpiresAt: sess.expiresAt,
      session: { userId: user.id, email: user.email, displayName: user.display_name || user.email.split('@')[0], avatarId: user.avatar_id || 'dario', isGuest: false, membershipTier: mem.tier, membershipType: mem.type, membershipActive: mem.active, membershipExpiresAt: mem.expiresAt, loggedInAt: new Date().toISOString() },
    });
  }

  if (route === 'auth/login' && method === 'POST') {
    const appId = String(body.app_id || 'cleankeeper').trim().toLowerCase();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const rl = await sbRpc('rpc_check_rate_limit', { p_scope: 'user_login', p_bucket_key: `${remoteIp}:${appId}:${email}`, p_window_sec: 900, p_max_hits: 15 });
    if (rl.ok && rl.data && rl.data.ok === false) return jsonRes({ ok: false, error: '登录尝试次数过多，请 15 分钟后再试' }, 429);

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

    await sbFetch(`app_users?id=eq.${user.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { last_login_at: new Date().toISOString() } });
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
      session: { userId: user.id, email: user.email, displayName: user.display_name || user.email.split('@')[0], avatarId: user.avatar_id || 'dario', isGuest: false, membershipTier: mem.tier, membershipType: mem.type, membershipActive: mem.active, membershipExpiresAt: mem.expiresAt, loggedInAt: new Date().toISOString() },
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

    const uRes = await sbFetch(`app_users?app_id=eq.${encodeURIComponent(appId)}&email=eq.${encodeURIComponent(email)}&limit=1`);
    const existing = Array.isArray(uRes.data) ? uRes.data[0] : null;
    if (!existing) return jsonRes({ ok: false, error: '未找到该账号' }, 404);
    if (existing.is_banned) return jsonRes({ ok: false, error: '该账号已被停用，无法重置密码' }, 403);

    const vRes = await sbRpc('rpc_verify_and_consume_otp', { p_app_id: appId, p_email: email, p_purpose: 'reset', p_code: code });
    if (!vRes.ok || !vRes.data) return jsonRes({ ok: false, error: '验证服务异常' }, 503);
    if (!vRes.data.ok) return jsonRes({ ok: false, error: vRes.data.error }, vRes.data.status || 400);

    const passSalt = randomHex(16);
    const passHash = await pbkdf2Hash(newPassword, passSalt);
    const nextVer = (Number(existing.session_version) || 1) + 1;
    const updRes = await sbFetch(`app_users?id=eq.${existing.id}&is_banned=eq.false`, {
      method: 'PATCH',
      body: { password_salt: passSalt, password_hash: passHash, session_version: nextVer, last_login_at: new Date().toISOString() },
    });
    const updatedUser = Array.isArray(updRes.data) ? updRes.data[0] : null;
    if (!updRes.ok || !updatedUser) return jsonRes({ ok: false, error: '密码更新失败或账号状态已变更' }, 403);

    await revokeAllUserSessions(updatedUser.id);
    const sess = await createUserSession(updatedUser, body.install_id, body.platform);
    if (!sess) return jsonRes({ ok: false, error: '密码已重置，请重新登录' }, 500);

    const mem = computeEffectiveMembership(updatedUser);
    return jsonRes({
      ok: true,
      token: sess.token,
      sessionExpiresAt: sess.expiresAt,
      session: { userId: updatedUser.id, email: updatedUser.email, displayName: updatedUser.display_name || updatedUser.email.split('@')[0], avatarId: updatedUser.avatar_id || 'dario', isGuest: false, membershipTier: mem.tier, membershipType: mem.type, membershipActive: mem.active, membershipExpiresAt: mem.expiresAt, loggedInAt: new Date().toISOString() },
    });
  }

  if (route === 'admin/login' && method === 'POST') {
    const rl = await sbRpc('rpc_check_rate_limit', { p_scope: 'admin_login', p_bucket_key: remoteIp || 'unknown', p_window_sec: 900, p_max_hits: 10 });
    if (rl.ok && rl.data && rl.data.ok === false) return jsonRes({ ok: false, error: '管理员登录尝试过多，请 15 分钟后再试' }, 429);

    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const expectedEmail = String(settings.admin_email || '').trim().toLowerCase();
    const computed = await pbkdf2Hash(password, settings.admin_password_salt);
    if (email !== expectedEmail || !timingSafeEq(computed, settings.admin_password_hash)) {
      return jsonRes({ ok: false, error: '管理员邮箱或密码错误' }, 401);
    }
    const token = await signAdminJwt(email, Number(settings.admin_token_version) || 1, settings.admin_jwt_secret);
    await writeAudit(email, 'admin.login', '', email, '登录统一管理中台');
    return jsonRes({ ok: true, token, email });
  }

  if (route.startsWith('admin/')) {
    return handleAdminRoute(request, route, method, url, body, settings);
  }

  return jsonRes({ ok: false, error: 'Not Found' }, 404);
});
