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
export const RESEND_DAILY_LIMIT = Math.max(20, Number(Deno.env.get('RESEND_DAILY_LIMIT')) || 100);
const SUPABASE_URL = (Deno.env.get('SUPABASE_URL') || '').replace(/\/+$/, '');
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const HUB_PROXY_SECRET = (Deno.env.get('HUB_PROXY_SECRET') || '').trim();
const REQUIRE_PROXY_SECRET = Boolean(
  Deno.env.get('DENO_DEPLOYMENT_ID') ||
  (Deno.env.get('REQUIRE_PROXY_SECRET') || '').trim().toLowerCase() === 'true'
);
const ALLOWED_ADMIN_ORIGINS = new Set(
  (Deno.env.get('ALLOWED_ADMIN_ORIGINS') || 'https://hub.kyxqai.com,https://cleankeeper.kyxqai.com,https://ck.kyxqai.com,https://cleankeeper-hub.cleankeeper-wx.workers.dev')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
);
const ALLOWED_TURNSTILE_HOSTS = new Set(
  (Deno.env.get('ALLOWED_TURNSTILE_HOSTS') || 'hub.kyxqai.com,cleankeeper.kyxqai.com,ck.kyxqai.com,cleankeeper-hub.cleankeeper-wx.workers.dev')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
);

export function jsonRes(data: unknown, status = 200, noStore = true, corsOrigin = '*') {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': corsOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Idempotency-Key',
  };
  if (corsOrigin !== '*') headers['Vary'] = 'Origin';
  if (noStore) headers['Cache-Control'] = 'no-store, no-cache, must-revalidate';
  return new Response(JSON.stringify(data), { status, headers });
}

export function resolveCorsOrigin(request: Request, isAdminRoute: boolean): string {
  if (!isAdminRoute) return '*';
  const reqOrigin = (request.headers.get('Origin') || '').trim();
  if (reqOrigin && ALLOWED_ADMIN_ORIGINS.has(reqOrigin)) return reqOrigin;
  return Array.from(ALLOWED_ADMIN_ORIGINS)[0] || 'https://hub.kyxqai.com';
}

export function verifyProxyOrigin(
  request: Request,
  settings?: any
): { ok: true } | { ok: false; status: number; error: string } {
  const effectiveSecret = HUB_PROXY_SECRET || String(settings?.proxy_secret || '').trim();
  if (!effectiveSecret) {
    if (REQUIRE_PROXY_SECRET && settings !== undefined) {
      return { ok: false, status: 503, error: '服务端未配置代理来源密钥，已暂停对外服务' };
    }
    return { ok: true };
  }
  const provided = request.headers.get('X-CK-Proxy-Secret') || '';
  if (!timingSafeEq(provided, effectiveSecret)) {
    return { ok: false, status: 403, error: '非法来源访问' };
  }
  return { ok: true };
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
  const ip =
    request.headers.get('X-CK-Client-IP') ||
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('x-forwarded-for') ||
    '';
  return ip.split(',')[0].trim().slice(0, 64);
}

export function maskLicenseCode(code: string): string {
  const s = String(code || '').trim();
  if (s.length <= 8) return '****';
  return s.slice(0, 4) + '****' + s.slice(-4);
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
    return { tier: tier && tier !== 'free' && tier !== 'lifetime' ? tier : 'pro', type: 'timed', active: true, expiresAt: exp };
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
  const customKey = String(a.resend_api_key || '').trim();
  const defaultKey = String(settings?.default_resend_api_key || '').trim();
  const senderEmail = String(a.sender_email || '').trim();
  const defaultSender = String(settings?.default_sender_email || '').trim();
  return {
    app_id: a.app_id,
    app_name: a.app_name || '',
    brand_subtitle: a.brand_subtitle || '',
    app_icon_url: a.app_icon_url || '',
    github_repo: a.github_repo || '',
    is_archived: Boolean(a.is_archived),
    billing_enabled: Boolean(a.billing_enabled),
    billing_currency: a.billing_currency || 'CNY',
    sender_name: a.sender_name || '',
    sender_email: senderEmail,
    signup_subject: a.signup_subject || '',
    signup_html: a.signup_html || '',
    login_subject: a.login_subject || '',
    login_html: a.login_html || '',
    reset_subject: a.reset_subject || '',
    reset_html: a.reset_html || '',
    otp_cooldown_sec: Number(a.otp_cooldown_sec) || 60,
    otp_hourly_limit: Number(a.otp_hourly_limit) || 5,
    turnstile_enabled: Boolean(a.turnstile_enabled),
    allow_disposable_email: Boolean(a.allow_disposable_email),
    latest_version: a.latest_version || '1.0.0',
    win_download_url: a.win_download_url || '',
    mac_download_url: a.mac_download_url || '',
    release_notes: a.release_notes || '',
    community_title: a.community_title || '',
    community_slogan: a.community_slogan || '',
    community_qr_url: a.community_qr_url || '',
    announcement_enabled: Boolean(a.announcement_enabled),
    announcement_title: a.announcement_title || '',
    announcement_body: a.announcement_body || '',
    created_at: a.created_at,
    updated_at: a.updated_at,
    email_ready: Boolean((customKey || defaultKey) && (senderEmail || defaultSender)),
    resend_api_key_masked: customKey ? '已独立配置 (***' + customKey.slice(-4) + ')' : '',
    has_custom_resend_key: Boolean(customKey),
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

export async function signAdminJwt(email: string, tokenVersion: number, secret: string, jti: string): Promise<string> {
  const header = b64urlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = b64urlEncode(JSON.stringify({
    email: email.toLowerCase(),
    purpose: 'admin',
    ver: Number(tokenVersion) || 1,
    jti,
    iat: nowSec,
    exp: nowSec + 43200,
  }));
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(`${header}.${payload}`));
  return `${header}.${payload}.${b64urlEncode(String.fromCharCode(...new Uint8Array(sigBuf)))}`;
}

export async function createAdminSession(email: string, tokenVersion: number, secret: string, remoteIp = '') {
  const sessionId = crypto.randomUUID();
  const token = await signAdminJwt(email, tokenVersion, secret, sessionId);
  const tokenHash = await sha256Hex(token);
  const expiresAt = new Date(Date.now() + 43200_000).toISOString();
  const res = await sbFetch('admin_sessions', {
    method: 'POST',
    body: {
      id: sessionId,
      admin_email: email.toLowerCase(),
      token_hash: tokenHash,
      token_version: Number(tokenVersion) || 1,
      remote_ip: String(remoteIp || '').slice(0, 64),
      expires_at: expiresAt,
    },
  });
  if (!res.ok) return null;
  return { token, sessionId, expiresAt };
}

export async function verifyAdminSession(token: string, settings: any): Promise<
  { ok: true; email: string; sessionId: string } | { ok: false; status: number; error: string }
> {
  const secret = String(settings?.admin_jwt_secret || '');
  if (!token || !secret) return { ok: false, status: 401, error: '管理员登录已失效，请重新登录' };
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, status: 401, error: '管理员登录已失效，请重新登录' };
  let payload: any;
  try {
    const hdr = JSON.parse(atob(parts[0].replace(/-/g, '+').replace(/_/g, '/')));
    if (hdr.alg !== 'HS256' || hdr.typ !== 'JWT') return { ok: false, status: 401, error: '管理员令牌格式无效' };
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(`${parts[0]}.${parts[1]}`));
    const expected = b64urlEncode(String.fromCharCode(...new Uint8Array(sigBuf)));
    if (!timingSafeEq(expected, parts[2])) return { ok: false, status: 401, error: '管理员签名验证失败' };
    payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
  } catch {
    return { ok: false, status: 401, error: '管理员令牌解析失败' };
  }
  const jti = String(payload?.jti || '').trim();
  const email = String(payload?.email || '').toLowerCase();
  if (
    payload.purpose !== 'admin' ||
    !jti ||
    typeof payload.exp !== 'number' ||
    payload.exp < Math.floor(Date.now() / 1000) ||
    Number(payload.ver) !== (Number(settings.admin_token_version) || 1) ||
    email !== String(settings.admin_email || '').toLowerCase()
  ) {
    return { ok: false, status: 401, error: '管理员登录已过期或已吊销，请重新登录' };
  }

  const sRes = await sbFetch(`admin_sessions?id=eq.${encodeURIComponent(jti)}&limit=1`);
  if (!sRes.ok) return { ok: false, status: 503, error: '管理员会话校验服务暂不可用' };
  const row = Array.isArray(sRes.data) ? sRes.data[0] : null;
  const tokenHash = await sha256Hex(token);
  if (
    !row ||
    row.revoked_at ||
    new Date(row.expires_at).getTime() <= Date.now() ||
    Number(row.token_version) !== (Number(settings.admin_token_version) || 1) ||
    !timingSafeEq(String(row.token_hash || ''), tokenHash)
  ) {
    return { ok: false, status: 401, error: '当前管理员会话已退出或失效，请重新登录' };
  }
  sbFetch(`admin_sessions?id=eq.${encodeURIComponent(row.id)}`, {
    method: 'PATCH',
    body: { last_seen_at: new Date().toISOString() },
    prefer: 'return=minimal',
  }).catch(() => {});
  return { ok: true, email, sessionId: row.id };
}

export async function sbFetch(pathWithQuery: string, options: { method?: string; body?: unknown; prefer?: string; timeoutMs?: number } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), options.timeoutMs || 6000);
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${pathWithQuery}`, {
      method: options.method || 'GET',
      signal: ctrl.signal,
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
  } catch {
    return { ok: false, status: 503, data: { error: 'upstream_transport_error' } };
  } finally {
    clearTimeout(timer);
  }
}

export async function sbRpc(fnName: string, params: Record<string, unknown>, timeoutMs = 6000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${encodeURIComponent(fnName)}`, {
      method: 'POST',
      signal: ctrl.signal,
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
  } catch {
    return { ok: false, status: 503, data: { error: 'upstream_transport_error' } };
  } finally {
    clearTimeout(timer);
  }
}

export async function requireRateLimit(
  scope: string,
  bucketKey: string,
  windowSec: number,
  maxHits: number,
  limitErrorMsg: string
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const rl = await sbRpc('rpc_check_rate_limit', {
    p_scope: scope,
    p_bucket_key: bucketKey,
    p_window_sec: windowSec,
    p_max_hits: maxHits,
  });
  if (!rl.ok || !rl.data || typeof rl.data.ok !== 'boolean') {
    return { ok: false, status: 503, error: '频控服务暂不可用，请稍后重试' };
  }
  if (rl.data.ok !== true) {
    return { ok: false, status: 429, error: limitErrorMsg };
  }
  return { ok: true };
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
  const [uRes, aRes] = await Promise.all([
    sbFetch(`app_users?id=eq.${encodeURIComponent(sess.user_id)}&app_id=eq.${encodeURIComponent(sess.app_id)}&limit=1`),
    sbFetch(`app_configs?app_id=eq.${encodeURIComponent(sess.app_id)}&select=app_id,is_archived&limit=1`),
  ]);
  if (!uRes.ok || !aRes.ok) return { ok: false as const, status: 503, error: '账号校验服务暂不可用' };
  const appCfg = Array.isArray(aRes.data) ? aRes.data[0] : null;
  if (!appCfg || appCfg.is_archived) return { ok: false as const, status: 403, error: '该应用已归档停用' };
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

export async function verifyHumanCaptcha(
  settings: any,
  appCfg: any,
  token: string,
  remoteIp: string,
  expectedAction = 'otp_auth'
): Promise<{ ok: boolean; status?: number; error?: string }> {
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
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form, signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return { ok: false, status: 502, error: '人机验证服务响应异常，请重试' };
    const out = await res.json();
    if (!out || out.success !== true) return { ok: false, status: 400, error: '人机验证未通过或已过期，请重新验证' };
    if (ALLOWED_TURNSTILE_HOSTS.size > 0) {
      const host = typeof out.hostname === 'string' ? out.hostname.trim().toLowerCase() : '';
      if (!host || !ALLOWED_TURNSTILE_HOSTS.has(host)) {
        return { ok: false, status: 400, error: '人机验证来源站点缺失或不匹配' };
      }
    }
    if (expectedAction) {
      const act = typeof out.action === 'string' ? out.action.trim() : '';
      if (!act || act !== expectedAction) {
        return { ok: false, status: 400, error: '人机验证场景缺失或不匹配，请重试' };
      }
    }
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

export async function sendBrandedEmail(
  settings: any,
  appCfg: any,
  toEmail: string,
  purpose: 'signup' | 'reset' | 'login',
  code: string,
  overrides?: { subject?: string; html?: string }
): Promise<{ ok: true; messageId: string } | { ok: false; outcome: 'rejected' | 'unknown'; error: string }> {
  const apiKey = String(appCfg.resend_api_key || settings?.default_resend_api_key || '').trim();
  const fromEmail = String(appCfg.sender_email || settings?.default_sender_email || '').trim();
  const fromName = String(appCfg.sender_name || appCfg.app_name || 'CleanKeeper').trim();
  if (!apiKey || !fromEmail) {
    return { ok: false, outcome: 'rejected', error: '当前应用及全局均未配置发件邮箱或 Resend API Key' };
  }

  const defaultSubject = purpose === 'reset'
    ? `[${appCfg.app_name}] 重置登录密码验证`
    : purpose === 'login'
    ? `[${appCfg.app_name}] 邮箱登录安全验证`
    : `[${appCfg.app_name}] 邮箱安全验证`;
  const rawSubject = overrides?.subject?.trim()
    ? overrides.subject.trim()
    : purpose === 'reset'
    ? appCfg.reset_subject || defaultSubject
    : purpose === 'login'
    ? appCfg.login_subject || defaultSubject
    : appCfg.signup_subject || defaultSubject;
  const subject = rawSubject
    .replace(/\{\{\s*(CODE|\.Token)\s*\}\}/g, () => code)
    .replace(/\{\{\s*APP_NAME\s*\}\}/g, () => String(appCfg.app_name || ''));

  const customHtml = overrides?.html !== undefined
    ? overrides.html
    : purpose === 'reset'
    ? appCfg.reset_html
    : purpose === 'login'
    ? appCfg.login_html
    : appCfg.signup_html;
  const html = customHtml && String(customHtml).trim()
    ? String(customHtml)
        .replace(/\{\{\s*(CODE|\.Token)\s*\}\}/g, () => escHtml(code))
        .replace(/\{\{\s*APP_NAME\s*\}\}/g, () => escHtml(appCfg.app_name || ''))
    : buildDefaultEmailHtml(appCfg, purpose, code);

  const text = `${appCfg.app_name} 安全验证码：${code}（10 分钟内有效，请勿泄露给他人）`;

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ from: `${fromName} <${fromEmail}>`, to: [toEmail], subject, html, text }),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      const outcome = res.status >= 400 && res.status < 500 ? 'rejected' : 'unknown';
      return { ok: false, outcome, error: `发信服务暂时不可用 (${res.status})，请稍后重试` };
    }
    const out = await res.json().catch(() => ({}));
    return { ok: true, messageId: String(out?.id || '') };
  } catch {
    return { ok: false, outcome: 'unknown', error: '发信请求超时，若稍后收到邮件仍可直接使用，请勿重复频繁点击' };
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

const SENSITIVE_DIAG_KEY_RE = /(token|password|passwd|secret|email|authorization|cookie|private_?key|api_?key)/i;
const SENSITIVE_IP_KEY_RE = /(^|[_-])ip([_-]|$|addr|address)/i;
const SENSITIVE_IP_CAMEL_RE = /([a-z0-9])Ip($|[A-Z0-9])|^ip(addr|address|v4|v6)$/i;

function stripSensitiveKeys(val: unknown, depth = 0): unknown {
  if (depth > 4) return undefined;
  if (val === null || typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return typeof val === 'string' ? val.slice(0, 500) : val;
  }
  if (Array.isArray(val)) {
    return val.slice(0, 32).map((item) => stripSensitiveKeys(item, depth + 1)).filter((v) => v !== undefined);
  }
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (SENSITIVE_DIAG_KEY_RE.test(k) || SENSITIVE_IP_KEY_RE.test(k) || SENSITIVE_IP_CAMEL_RE.test(k)) continue;
      const cleaned = stripSensitiveKeys(v, depth + 1);
      if (cleaned !== undefined) out[k.slice(0, 64)] = cleaned;
    }
    return out;
  }
  return undefined;
}

export function sanitizeDiagnostics(raw: unknown): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: {} };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: '诊断信息必须为 JSON 对象' };
  }
  let serialized = '';
  try {
    serialized = JSON.stringify(raw);
  } catch {
    return { ok: false, error: '诊断信息格式无效' };
  }
  if (new TextEncoder().encode(serialized).length > 4096) {
    return { ok: false, error: '诊断信息体积不能超过 4096 字节' };
  }
  const cleaned = stripSensitiveKeys(raw) as Record<string, unknown>;
  return { ok: true, value: cleaned && typeof cleaned === 'object' && !Array.isArray(cleaned) ? cleaned : {} };
}

function beijingDateStr(nowMs = Date.now()): string {
  return new Date(nowMs + 8 * 3600_000).toISOString().slice(0, 10);
}

export async function countGlobalSentOtps24h(): Promise<number> {
  const dayAgoIso = new Date(Date.now() - 86400_000).toISOString();
  const res = await sbFetch(`otp_send_logs?select=id&status=eq.sent&created_at=gte.${encodeURIComponent(dayAgoIso)}&limit=5000`);
  if (!res.ok || !Array.isArray(res.data)) return -1;
  return res.data.length;
}

export async function sendSystemAlertEmail(
  settings: any,
  subject: string,
  html: string,
  text: string
): Promise<{ ok: true; messageId: string } | { ok: false; error: string }> {
  const apiKey = String(settings?.default_resend_api_key || '').trim();
  const fromEmail = String(settings?.default_sender_email || '').trim() || 'noreply@kyxqai.com';
  const toEmail = String(settings?.admin_email || '').trim();
  if (!apiKey || !toEmail) {
    return { ok: false, error: '未配置全局发信密钥或管理员邮箱' };
  }
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        from: `CleanKeeper Hub <${fromEmail}>`,
        to: [toEmail],
        subject,
        html,
        text,
      }),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return { ok: false, error: `alert_send_failed_${res.status}` };
    const out = await res.json().catch(() => ({}));
    return { ok: true, messageId: String(out?.id || '') };
  } catch {
    return { ok: false, error: 'alert_send_timeout' };
  }
}

export async function maybeTriggerOtpQuotaAlert(settings: any): Promise<void> {
  const sent24h = await countGlobalSentOtps24h();
  if (sent24h < 0) return;
  const limit = RESEND_DAILY_LIMIT;
  const warn70 = Math.floor(limit * 0.7);
  const warn90 = Math.floor(limit * 0.9);
  if (sent24h < warn70) return;

  const isCritical = sent24h >= warn90;
  const tier = isCritical ? '90' : '70';
  const bjDate = beijingDateStr();
  const alertKey = `otp_quota_${tier}:${bjDate}`;
  const remaining = Math.max(0, limit - sent24h);
  const pct = Math.min(999, Math.round((sent24h / limit) * 100));
  const detail = `全平台 24h 发信量 ${sent24h}/${limit} (${pct}%)，剩余 ${remaining} 封`;

  const ins = await sbFetch('hub_alert_logs?on_conflict=alert_key', {
    method: 'POST',
    prefer: 'resolution=ignore-duplicates,return=representation',
    body: {
      alert_key: alertKey,
      alert_type: `otp_quota_${tier}`,
      detail: detail.slice(0, 1000),
    },
  });
  if (!ins.ok || !Array.isArray(ins.data) || ins.data.length === 0) return;

  const levelLabel = isCritical ? '紧急预警（90%）' : '额度预警（70%）';
  const accent = isCritical ? '#DC2626' : '#D97706';
  const subject = `[Hub ${levelLabel}] 24h 发信量已达 ${sent24h}/${limit}（${pct}%）`;
  const html = `<!DOCTYPE html><html lang="zh-CN"><body style="margin:0;padding:24px;background:#F5F6F8;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei UI',sans-serif;color:#111318;">
    <div style="max-width:520px;margin:0 auto;background:#FFFFFF;border:1px solid #E5E7EC;border-radius:16px;overflow:hidden;">
      <div style="height:4px;background:${accent};"></div>
      <div style="padding:24px;">
        <h2 style="margin:0 0 8px 0;font-size:18px;color:#111318;">发信额度${levelLabel}</h2>
        <p style="margin:0 0 16px 0;font-size:13.5px;color:#4B505C;line-height:1.6;">统一软件中台全平台近 24 小时实发验证码邮件已达到预设阈值，请及时关注发信池余量。</p>
        <div style="background:#F8F9FC;border:1px solid #E5E7EC;border-radius:12px;padding:14px 16px;margin-bottom:16px;font-size:13.5px;line-height:1.8;">
          <div><strong>统计日期（北京时间）：</strong>${escHtml(bjDate)}</div>
          <div><strong>24h 实发 / 日上限：</strong><span style="color:${accent};font-weight:700;">${sent24h} / ${limit}</span>（${pct}%）</div>
          <div><strong>当前剩余余量：</strong>${remaining} 封</div>
        </div>
        <div style="background:#FFFBEB;border:1px solid #FDE68A;border-radius:12px;padding:14px 16px;font-size:13px;color:#92400E;line-height:1.65;">
          <strong>扩容指引（Resend Pro）：</strong><br/>
          1. 登录 Resend 控制台 → Billing 升级至 <strong>Pro 套餐（$20/月 = 50,000 封/月，无 100 封/日硬上限）</strong>；<br/>
          2. 现有 API Key 与发件域名无需更换，升级即刻生效；<br/>
          3. 在云端环境变量同步调高 <code>RESEND_DAILY_LIMIT</code> 即可更新中台预警阈值与后台进度条上限。
        </div>
      </div>
    </div>
  </body></html>`;
  const text = `发信额度${levelLabel}\n北京时间日期：${bjDate}\n24h 实发 / 上限：${sent24h} / ${limit} (${pct}%)\n剩余余量：${remaining} 封\n扩容指引：登录 Resend Billing 升级 Pro ($20/月 = 50,000 封/月)，现有 API Key 无需更换，同步调整 RESEND_DAILY_LIMIT 环境变量即可。`;

  await sendSystemAlertEmail(settings, subject, html, text);
  await writeAudit(String(settings?.admin_email || 'system'), 'system.quota_alert', '', alertKey, detail);
}

const FEEDBACK_CATEGORY_LABELS: Record<string, string> = {
  bug: 'Bug 反馈',
  feature: '功能建议',
  compat: '节点兼容',
  other: '其他反馈',
};

export async function maybeNotifyNewFeedback(settings: any, appCfg: any, feedback: any): Promise<void> {
  const sent24h = await countGlobalSentOtps24h();
  if (sent24h < 0 || sent24h >= Math.floor(RESEND_DAILY_LIMIT * 0.6)) return;

  const appId = String(appCfg?.app_id || feedback?.app_id || '');
  const tenMinAgoIso = new Date(Date.now() - 10 * 60_000).toISOString();
  const recentRes = await sbFetch(
    `hub_alert_logs?alert_type=eq.feedback_notify&alert_key=like.${encodeURIComponent(`feedback_notify:${appId}:*`)}&created_at=gte.${encodeURIComponent(tenMinAgoIso)}&select=id&limit=1`
  );
  if (!recentRes.ok || (Array.isArray(recentRes.data) && recentRes.data.length > 0)) return;

  const bucket = Math.floor(Date.now() / 600_000);
  const alertKey = `feedback_notify:${appId}:${bucket}`;
  const catLabel = FEEDBACK_CATEGORY_LABELS[String(feedback?.category || 'bug')] || '用户反馈';
  const ins = await sbFetch('hub_alert_logs?on_conflict=alert_key', {
    method: 'POST',
    prefer: 'resolution=ignore-duplicates,return=representation',
    body: {
      alert_key: alertKey,
      alert_type: 'feedback_notify',
      detail: `${appCfg?.app_name || appId} 收到新反馈 (${catLabel})`.slice(0, 1000),
    },
  });
  if (!ins.ok || !Array.isArray(ins.data) || ins.data.length === 0) return;

  const appName = String(appCfg?.app_name || appId);
  const contactStr = String(feedback?.contact || feedback?.user_email || '未留联系方式');
  const diagObj = feedback?.diagnostics && typeof feedback.diagnostics === 'object' ? feedback.diagnostics : {};
  const diagSummary = Object.keys(diagObj).length > 0 ? JSON.stringify(diagObj) : '未附带诊断摘要';
  const subject = `[${appName} 新反馈 · ${catLabel}] ${String(feedback?.content || '').slice(0, 32)}`;
  const html = `<!DOCTYPE html><html lang="zh-CN"><body style="margin:0;padding:24px;background:#F5F6F8;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei UI',sans-serif;color:#111318;">
    <div style="max-width:520px;margin:0 auto;background:#FFFFFF;border:1px solid #E5E7EC;border-radius:16px;padding:24px;">
      <div style="font-size:12px;color:#2563EB;font-weight:600;margin-bottom:6px;">${escHtml(appName)} · ${escHtml(catLabel)}</div>
      <div style="white-space:pre-wrap;font-size:14px;line-height:1.65;color:#111318;background:#F8F9FC;border:1px solid #E5E7EC;border-radius:12px;padding:14px;margin-bottom:14px;">${escHtml(feedback?.content || '')}</div>
      <div style="font-size:12.5px;color:#4B505C;line-height:1.8;">
        <div><strong>联系方式：</strong>${escHtml(contactStr)}</div>
        <div><strong>版本与平台：</strong>${escHtml(feedback?.platform || '—')} · ${escHtml(feedback?.app_version || '—')}</div>
        <div><strong>匿名诊断摘要：</strong><code style="font-size:11.5px;word-break:break-all;">${escHtml(diagSummary)}</code></div>
      </div>
    </div>
  </body></html>`;
  const text = `[${appName} 新反馈 · ${catLabel}]\n内容：${feedback?.content || ''}\n联系方式：${contactStr}\n平台版本：${feedback?.platform || '-'} / ${feedback?.app_version || '-'}\n诊断摘要：${diagSummary}`;

  await sendSystemAlertEmail(settings, subject, html, text);
}
