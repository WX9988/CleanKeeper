const DISPOSABLE_DOMAINS = new Set([
  '10minutemail.com', '10minutemail.net', 'guerrillamail.com', 'guerrillamail.net',
  'mailinator.com', 'tempmail.com', 'temp-mail.org', 'temp-mail.io', 'yopmail.com',
  'yopmail.fr', 'yopmail.net', 'throwawaymail.com', 'getnada.com', 'maildrop.cc',
  'dispostable.com', 'trashmail.com', 'sharklasers.com', 'moakt.com', 'mohmal.com',
  'fakemail.net', 'emailondeck.com', 'mailnesia.com', 'mintemail.com', 'mytemp.email',
  'linshi-email.com', 'bccto.me', 'chacuo.net', '027168.com', 'mail.tm', 'mail.gw',
  'dropmail.me', 'tmpmail.org', 'tmpmail.net', 'internxt.com', 'burnermail.io',
  'inboxkitten.com', 'harakirimail.com', 'mailcatch.com', 'spamgourmet.com',
  'jetable.org', 'crazymailing.com', 'tempail.com', 'tmailor.com', 'emailfake.com',
  'generator.email', 'incognitomail.org', 'instant-mail.de', 'mailsac.com',
]);

export const RESERVED_APP_IDS = new Set(['all', 'admin', 'api', 'hub', 'system', 'global', 'root', 'auth']);
const SUPABASE_URL = (Deno.env.get('SUPABASE_URL') || '').replace(/\/+$/, '');
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

export function jsonRes(data: unknown, status = 200, noStore = true) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Idempotency-Key',
  };
  if (noStore) headers['Cache-Control'] = 'no-store, no-cache, must-revalidate';
  return new Response(JSON.stringify(data), { status, headers });
}

export function escHtml(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c));
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 160;
}

export function isDisposableEmail(email: string): boolean {
  const domain = (email.split('@')[1] || '').toLowerCase();
  if (!domain) return true;
  if (DISPOSABLE_DOMAINS.has(domain)) return true;
  for (const d of DISPOSABLE_DOMAINS) if (domain.endsWith('.' + d)) return true;
  return false;
}

export function getClientIp(request: Request): string {
  const ip = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Client-IP') || request.headers.get('x-forwarded-for') || '';
  return ip.split(',')[0].trim().slice(0, 64);
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function randomHex(len = 16): string {
  const buf = new Uint8Array(len);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

export function randomOtp6(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(100000 + (buf[0] % 900000));
}

export function randomLicenseCode(prefix = 'PRO'): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const buf = new Uint8Array(12);
  crypto.getRandomValues(buf);
  const seg = (s: number) => Array.from(buf.slice(s, s + 4), (b) => chars[b % chars.length]).join('');
  const clean = prefix.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'PRO';
  return `${clean}-${seg(0)}-${seg(4)}-${seg(8)}`;
}

export function computeEffectiveMembership(user: any) {
  const type = String(user?.membership_type || 'free').trim().toLowerCase();
  const tier = String(user?.membership_tier || 'free').trim().toLowerCase();
  const exp = user?.membership_expires_at ? String(user.membership_expires_at) : null;
  if (type === 'lifetime') return { tier: 'lifetime', type: 'lifetime', active: true, expiresAt: null };
  if (type === 'timed' && exp && new Date(exp).getTime() > Date.now()) {
    return { tier: tier && tier !== 'free' ? tier : 'pro', type: 'timed', active: true, expiresAt: exp };
  }
  return { tier: 'free', type: 'free', active: false, expiresAt: exp };
}

export function safeUserRow(u: any) {
  if (!u) return null;
  const mem = computeEffectiveMembership(u);
  return {
    id: u.id,
    app_id: u.app_id,
    email: u.email,
    display_name: u.display_name || '',
    avatar_id: u.avatar_id || 'dario',
    is_banned: Boolean(u.is_banned),
    ban_reason: u.ban_reason || '',
    admin_note: u.admin_note || '',
    membership_tier: u.membership_tier || 'free',
    membership_type: u.membership_type || 'free',
    membership_expires_at: u.membership_expires_at || null,
    membership_active: mem.active,
    effective_tier: mem.tier,
    created_at: u.created_at,
    last_login_at: u.last_login_at,
  };
}

export function safeAppRow(a: any, settings?: any) {
  if (!a) return null;
  const { resend_api_key, ...rest } = a;
  return {
    ...rest,
    email_ready: Boolean((resend_api_key || settings?.default_resend_api_key) && (a.sender_email || settings?.default_sender_email)),
    resend_api_key_masked: resend_api_key ? '已独立配置 (***' + String(resend_api_key).slice(-4) + ')' : '',
    has_custom_resend_key: Boolean(resend_api_key),
  };
}

export async function sha256Hex(text: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return bytesToHex(new Uint8Array(hash));
}

export async function pbkdf2Hash(password: string, salt: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: enc.encode(salt), iterations: 100000, hash: 'SHA-256' },
    key,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

export function timingSafeEq(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function b64urlEncode(str: string): string {
  return btoa(str).replace(/=+$/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

export async function signAdminJwt(email: string, tokenVersion: number, secret: string): Promise<string> {
  const header = b64urlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = b64urlEncode(JSON.stringify({
    email: email.toLowerCase(),
    purpose: 'admin',
    ver: Number(tokenVersion) || 1,
    iat: nowSec,
    exp: nowSec + 43200,
  }));
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(`${header}.${payload}`));
  return `${header}.${payload}.${b64urlEncode(String.fromCharCode(...new Uint8Array(sigBuf)))}`;
}

export async function verifyAdminJwt(token: string, settings: any): Promise<string | null> {
  const secret = String(settings?.admin_jwt_secret || '');
  if (!token || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const hdr = JSON.parse(atob(parts[0].replace(/-/g, '+').replace(/_/g, '/')));
    if (hdr.alg !== 'HS256' || hdr.typ !== 'JWT') return null;
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(`${parts[0]}.${parts[1]}`));
    const expected = b64urlEncode(String.fromCharCode(...new Uint8Array(sigBuf)));
    if (!timingSafeEq(expected, parts[2])) return null;
    const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (payload.purpose !== 'admin') return null;
    if (typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000)) return null;
    if (Number(payload.ver) !== (Number(settings.admin_token_version) || 1)) return null;
    if (String(payload.email || '').toLowerCase() !== String(settings.admin_email || '').toLowerCase()) return null;
    return String(payload.email).toLowerCase();
  } catch {
    return null;
  }
}

export async function sbFetch(pathWithQuery: string, options: { method?: string; body?: unknown; prefer?: string } = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${pathWithQuery}`, {
    method: options.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      Prefer: options.prefer || 'return=representation',
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { ok: res.ok, status: res.status, data };
}

export async function sbRpc(fnName: string, params: Record<string, unknown>) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${encodeURIComponent(fnName)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
    },
    body: JSON.stringify(params),
  });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { ok: res.ok, status: res.status, data };
}

export async function createUserSession(user: any, deviceId = '', platform = '') {
  const rawToken = `ck_u_${randomHex(32)}`;
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + 30 * 86400_000).toISOString();
  const res = await sbFetch('user_sessions', {
    method: 'POST',
    body: {
      user_id: user.id,
      app_id: user.app_id,
      token_hash: tokenHash,
      session_version: Number(user.session_version) || 1,
      device_id: String(deviceId || '').slice(0, 128),
      platform: String(platform || '').slice(0, 32),
      expires_at: expiresAt,
    },
  });
  if (!res.ok) return null;
  return { token: rawToken, expiresAt };
}

export async function revokeAllUserSessions(userId: string) {
  await sbFetch(`user_sessions?user_id=eq.${encodeURIComponent(userId)}&revoked_at=is.null`, {
    method: 'PATCH',
    body: { revoked_at: new Date().toISOString() },
  });
}

export async function resolveUserSession(request: Request, expectedAppId?: string) {
  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token || !token.startsWith('ck_u_')) return { ok: false as const, status: 401, error: '请先登录账号' };
  const tokenHash = await sha256Hex(token);
  const sRes = await sbFetch(`user_sessions?token_hash=eq.${encodeURIComponent(tokenHash)}&limit=1`);
  if (!sRes.ok) return { ok: false as const, status: 503, error: '会话校验服务暂不可用' };
  const sess = Array.isArray(sRes.data) ? sRes.data[0] : null;
  if (!sess || sess.revoked_at || new Date(sess.expires_at).getTime() <= Date.now()) {
    return { ok: false as const, status: 401, error: '登录会话已失效，请重新登录' };
  }
  if (expectedAppId && sess.app_id !== expectedAppId) {
    return { ok: false as const, status: 403, error: '会话与目标应用不匹配' };
  }
  const uRes = await sbFetch(`app_users?id=eq.${encodeURIComponent(sess.user_id)}&app_id=eq.${encodeURIComponent(sess.app_id)}&limit=1`);
  if (!uRes.ok) return { ok: false as const, status: 503, error: '账号校验服务暂不可用' };
  const user = Array.isArray(uRes.data) ? uRes.data[0] : null;
  if (!user) return { ok: false as const, status: 401, error: '账号不存在' };
  if (user.is_banned) return { ok: false as const, status: 403, error: '该账号已被管理员停用' };
  if (Number(sess.session_version) !== (Number(user.session_version) || 1)) {
    return { ok: false as const, status: 401, error: '账号安全状态已变更，请重新登录' };
  }
  sbFetch(`user_sessions?id=eq.${sess.id}`, { method: 'PATCH', body: { last_seen_at: new Date().toISOString() }, prefer: 'return=minimal' }).catch(() => {});
  return { ok: true as const, session: sess, user };
}

export async function writeAudit(adminEmail: string, action: string, targetAppId = '', targetRef = '', detail = '') {
  const res = await sbFetch('admin_audit_logs', {
    method: 'POST',
    prefer: 'return=minimal',
    body: {
      admin_email: adminEmail.slice(0, 160),
      action: action.slice(0, 64),
      target_app_id: targetAppId.slice(0, 64),
      target_ref: targetRef.slice(0, 160),
      detail: detail.slice(0, 500),
    },
  });
  return res.ok;
}

export async function loadHubSettings(): Promise<any | null> {
  const res = await sbFetch('hub_settings?id=eq.1&limit=1');
  return res.ok && Array.isArray(res.data) && res.data.length > 0 ? res.data[0] : null;
}

export async function loadAppConfig(appId: string): Promise<any | null> {
  const id = String(appId || '').trim().toLowerCase();
  if (!id) return null;
  const res = await sbFetch(`app_configs?app_id=eq.${encodeURIComponent(id)}&limit=1`);
  return res.ok && Array.isArray(res.data) && res.data.length > 0 ? res.data[0] : null;
}

export async function verifyHumanCaptcha(settings: any, appCfg: any, token: string, remoteIp: string): Promise<{ ok: boolean; status?: number; error?: string }> {
  if (!appCfg.turnstile_enabled) return { ok: true };
  const secret = String(settings?.turnstile_secret_key || '').trim();
  if (!secret) return { ok: false, status: 503, error: '人机验证服务未配置完成，已暂停发送' };
  if (!token || !token.trim() || token.startsWith('pow:')) {
    return { ok: false, status: 400, error: '请先完成 Cloudflare Turnstile 人机验证' };
  }
  const form = new URLSearchParams();
  form.set('secret', secret);
  form.set('response', token.trim());
  if (remoteIp) form.set('remoteip', remoteIp);
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form, signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return { ok: false, status: 502, error: '人机验证服务响应异常，请重试' };
    const out = await res.json();
    if (!out || out.success !== true) return { ok: false, status: 400, error: '人机验证未通过或已过期，请重新验证' };
    return { ok: true };
  } catch {
    return { ok: false, status: 504, error: '人机验证超时，请检查网络后重试' };
  }
}

export function buildDefaultEmailHtml(appCfg: any, purpose: 'signup' | 'reset' | 'login', code: string): string {
  const isReset = purpose === 'reset';
  const isLogin = purpose === 'login';
  const appName = escHtml(appCfg.app_name || 'CleanKeeper');
  const subtitle = escHtml(appCfg.brand_subtitle || '邮箱安全验证');
  const slogan = escHtml(appCfg.community_slogan || '全部开源 · 永久免费 · 一起迈向无限可能的 AI 时代');
  const safeIcon = /^https:\/\//i.test(String(appCfg.app_icon_url || '')) ? escHtml(appCfg.app_icon_url) : '';
  const accent = isReset ? '#F59E0B' : '#3279F9';
  const iconHtml = safeIcon
    ? `<img src="${safeIcon}" width="32" height="32" alt="${appName}" style="display:block;margin:0 auto;border-radius:50%;" />`
    : `<span style="display:inline-block;width:14px;height:14px;border-radius:999px;background-color:${accent};"></span>`;
  const title = isReset ? '重置你的登录密码' : isLogin ? '邮箱验证码登录' : '验证你的电子邮箱';
  const intro = isReset
    ? `我们收到了你在 ${appName} 的密码重置请求。请在客户端输入下方 6 位验证码并设置新密码：`
    : isLogin
    ? `你正在通过验证码登录 ${appName}，请在客户端输入下方 6 位数字验证码：`
    : `欢迎加入 ${appName}。请在客户端输入下方 6 位数字验证码以完成注册：`;
  const noteBg = isReset ? '#FFF7ED' : '#F0FDF4';
  const noteBorder = isReset ? '#FFEDD5' : '#DCFCE7';
  const noteColor = isReset ? '#9A3412' : '#166534';
  const noteText = isReset
    ? '安全提醒：验证码 <strong>10 分钟内有效</strong>。如非本人操作，请勿泄露，原密码保持不变。'
    : '此验证码 <strong>10 分钟内有效</strong>，请勿转发给他人。如非本人操作请直接忽略。';

  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width,initial-scale=1.0" /></head><body style="margin:0;padding:0;background-color:#F5F6F8;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','PingFang SC','Microsoft YaHei UI',sans-serif;color:#121317;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F5F6F8;padding:28px 12px;"><tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:480px;background-color:#FFFFFF;border-radius:20px;border:1px solid #E6E8EE;overflow:hidden;"><tr><td style="height:4px;background-color:${accent};background-image:linear-gradient(90deg,#4285F4 0%,#34C759 35%,#FBBC05 70%,#EA4335 100%);font-size:0;line-height:0;">&nbsp;</td></tr><tr><td style="padding:30px 26px 24px 26px;"><table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:22px;"><tr><td style="width:42px;height:42px;border-radius:12px;background-color:#FFFFFF;border:1px solid #E8EAF0;text-align:center;vertical-align:middle;">${iconHtml}</td><td style="padding-left:12px;"><div style="font-size:16px;font-weight:700;color:#121317;">${appName}</div><div style="font-size:12px;color:#7C808B;margin-top:2px;">${subtitle}</div></td></tr></table><h1 style="margin:0 0 8px 0;font-size:20px;font-weight:600;color:#121317;">${title}</h1><p style="margin:0 0 22px 0;font-size:14px;line-height:1.65;color:#45474D;">${intro}</p><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:20px;"><tr><td align="center" style="background-color:#F8F9FC;border:1px solid #E6E8EE;border-radius:16px;padding:22px 12px;"><div style="font-size:11px;font-weight:600;letter-spacing:0.08em;color:#7C808B;margin-bottom:8px;">6 位安全验证码</div><div style="font-family:'SF Mono',Consolas,Menlo,monospace;font-size:32px;font-weight:700;letter-spacing:6px;color:#121317;padding-left:6px;">${escHtml(code)}</div><div style="font-size:12px;color:#86868B;margin-top:8px;">有效期 10 分钟 · 单次有效</div></td></tr></table><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:${noteBg};border:1px solid ${noteBorder};border-radius:12px;"><tr><td style="padding:12px 14px;font-size:12.5px;line-height:1.6;color:${noteColor};">${noteText}</td></tr></table></td></tr><tr><td style="background-color:#FAFBFD;border-top:1px solid #ECEEF3;padding:16px 26px;text-align:center;"><div style="font-size:12px;font-weight:500;color:#45474D;">${slogan}</div><div style="font-size:11px;color:#9CA3AF;margin-top:4px;">本邮件由系统自动发送，请勿直接回复</div></td></tr></table></td></tr></table></body></html>`;
}

export async function sendBrandedEmail(settings: any, appCfg: any, toEmail: string, purpose: 'signup' | 'reset' | 'login', code: string, overrides?: { subject?: string; html?: string }) {
  const apiKey = String(appCfg.resend_api_key || settings?.default_resend_api_key || '').trim();
  const fromEmail = String(appCfg.sender_email || settings?.default_sender_email || '').trim();
  const fromName = String(appCfg.sender_name || appCfg.app_name || 'CleanKeeper').trim();
  if (!apiKey || !fromEmail) return { ok: false, error: '当前应用及全局均未配置发件邮箱或 Resend API Key' };

  const defaultSubject = purpose === 'reset'
    ? `[${appCfg.app_name}] 重置登录密码验证`
    : purpose === 'login'
    ? `[${appCfg.app_name}] 邮箱登录安全验证`
    : `[${appCfg.app_name}] 邮箱安全验证`;
  const rawSubject = overrides?.subject?.trim()
    ? overrides.subject.trim()
    : purpose === 'reset'
    ? appCfg.reset_subject || defaultSubject
    : appCfg.signup_subject || defaultSubject;
  const subject = rawSubject
    .replace(/\{\{\s*(CODE|\.Token)\s*\}\}/g, () => code)
    .replace(/\{\{\s*APP_NAME\s*\}\}/g, () => String(appCfg.app_name || ''));

  const customHtml = overrides?.html !== undefined ? overrides.html : purpose === 'reset' ? appCfg.reset_html : appCfg.signup_html;
  const html = customHtml && String(customHtml).trim()
    ? String(customHtml)
        .replace(/\{\{\s*(CODE|\.Token)\s*\}\}/g, () => escHtml(code))
        .replace(/\{\{\s*APP_NAME\s*\}\}/g, () => escHtml(appCfg.app_name || ''))
    : buildDefaultEmailHtml(appCfg, purpose, code);

  const text = `${appCfg.app_name} 安全验证码：${code}（10 分钟内有效，请勿泄露给他人）`;

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ from: `${fromName} <${fromEmail}>`, to: [toEmail], subject, html, text }),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return { ok: false, error: `发信服务暂时不可用 (${res.status})，请稍后重试` };
    const out = await res.json().catch(() => ({}));
    return { ok: true, messageId: String(out?.id || '') };
  } catch {
    return { ok: false, error: '发信请求超时，请稍后重试' };
  }
}

export function publicAppConfig(cfg: any, settings: any, plans: any[] = []) {
  return {
    app_id: cfg.app_id,
    app_name: cfg.app_name,
    brand_subtitle: cfg.brand_subtitle,
    app_icon_url: cfg.app_icon_url || '',
    github_repo: cfg.github_repo || '',
    billing_enabled: Boolean(cfg.billing_enabled),
    billing_currency: cfg.billing_currency || 'CNY',
    plans: cfg.billing_enabled ? plans.filter((p) => p.is_active) : [],
    turnstile_enabled: Boolean(cfg.turnstile_enabled),
    turnstile_site_key: String(settings?.turnstile_site_key || ''),
    otp_cooldown_sec: cfg.otp_cooldown_sec || 60,
    otp_ttl_sec: 600,
    latest_version: cfg.latest_version || '1.0.0',
    win_download_url: cfg.win_download_url || '',
    mac_download_url: cfg.mac_download_url || '',
    release_notes: cfg.release_notes || '',
    community_title: cfg.community_title || '',
    community_slogan: cfg.community_slogan || '',
    community_qr_url: cfg.community_qr_url || '',
    announcement_enabled: Boolean(cfg.announcement_enabled),
    announcement_title: cfg.announcement_title || '',
    announcement_body: cfg.announcement_body || '',
    capabilities: { sessions: true, otp_login: true, membership: Boolean(cfg.billing_enabled) },
  };
}
