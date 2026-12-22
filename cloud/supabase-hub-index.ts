import "jsr:@supabase/functions-js/edge-runtime.d.ts";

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

const SUPABASE_URL = (Deno.env.get('SUPABASE_URL') || '').replace(/\/+$/, '');
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

function jsonRes(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    },
  });
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 160;
}

function isDisposableEmail(email: string): boolean {
  const domain = (email.split('@')[1] || '').toLowerCase();
  if (!domain) return true;
  if (DISPOSABLE_DOMAINS.has(domain)) return true;
  for (const d of DISPOSABLE_DOMAINS) {
    if (domain.endsWith('.' + d)) return true;
  }
  return false;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function randomHex(len = 16): string {
  const buf = new Uint8Array(len);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

function randomOtp6(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(100000 + (buf[0] % 900000));
}

function randomLicenseCode(prefix = 'PRO'): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const buf = new Uint8Array(12);
  crypto.getRandomValues(buf);
  const seg = (start: number) =>
    Array.from(buf.slice(start, start + 4), (b) => chars[b % chars.length]).join('');
  const cleanPrefix = prefix.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'PRO';
  return `${cleanPrefix}-${seg(0)}-${seg(4)}-${seg(8)}`;
}

function makeOrderNo(): string {
  const d = new Date();
  const stamp = d.toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
  return `ORD${stamp}${randomHex(3).toUpperCase()}`;
}

function computeEffectiveMembership(user: any) {
  const rawTier = String(user?.membership_tier || 'free').trim().toLowerCase();
  const exp = user?.membership_expires_at ? String(user.membership_expires_at) : null;
  if (rawTier === 'free') return { tier: 'free', active: false, expiresAt: null };
  if (rawTier === 'lifetime' || !exp) return { tier: rawTier, active: true, expiresAt: exp };
  const active = new Date(exp).getTime() > Date.now();
  return { tier: active ? rawTier : 'free', active, expiresAt: exp };
}

async function sha256Hex(text: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return bytesToHex(new Uint8Array(hash));
}

async function pbkdf2Hash(password: string, salt: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: enc.encode(salt), iterations: 100000, hash: 'SHA-256' },
    key,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

function timingSafeEq(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function b64urlEncode(str: string): string {
  return btoa(str).replace(/=+$/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function signAdminJwt(email: string, secret: string): Promise<string> {
  const header = b64urlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64urlEncode(
    JSON.stringify({ email: email.toLowerCase(), exp: Math.floor(Date.now() / 1000) + 86400 * 7 })
  );
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(`${header}.${payload}`));
  const sig = b64urlEncode(String.fromCharCode(...new Uint8Array(sigBuf)));
  return `${header}.${payload}.${sig}`;
}

async function verifyAdminJwt(token: string, secret: string): Promise<string | null> {
  if (!token || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(`${parts[0]}.${parts[1]}`));
    const expected = b64urlEncode(String.fromCharCode(...new Uint8Array(sigBuf)));
    if (!timingSafeEq(expected, parts[2])) return null;
    const payloadJson = atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'));
    const payload = JSON.parse(payloadJson);
    if (!payload.email || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return String(payload.email);
  } catch {
    return null;
  }
}

async function sbFetch(pathWithQuery: string, options: { method?: string; body?: unknown; prefer?: string } = {}) {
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
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { ok: res.ok, status: res.status, data };
}

async function writeAudit(adminEmail: string, action: string, targetAppId = '', targetRef = '', detail = '') {
  try {
    await sbFetch('admin_audit_logs', {
      method: 'POST',
      body: {
        admin_email: adminEmail.slice(0, 160),
        action: action.slice(0, 64),
        target_app_id: targetAppId.slice(0, 64),
        target_ref: targetRef.slice(0, 160),
        detail: detail.slice(0, 500),
      },
    });
  } catch {}
}

async function loadHubSettings(): Promise<any | null> {
  const res = await sbFetch('hub_settings?id=eq.1&limit=1');
  if (!res.ok || !Array.isArray(res.data) || res.data.length === 0) return null;
  return res.data[0];
}

async function loadAppConfig(appId: string): Promise<any | null> {
  const id = String(appId || 'cleankeeper').trim().toLowerCase();
  const res = await sbFetch(`app_configs?app_id=eq.${encodeURIComponent(id)}&limit=1`);
  if (!res.ok || !Array.isArray(res.data) || res.data.length === 0) return null;
  return res.data[0];
}

async function verifyHumanCaptcha(settings: any, appCfg: any, token: string, remoteIp: string): Promise<boolean> {
  if (!token || !token.trim()) return false;
  if (token.startsWith('pow:')) {
    const parts = token.split(':');
    if (parts.length !== 4) return false;
    const computed = await sha256Hex(`${parts[1]}:${parts[2]}`);
    if (computed !== parts[3] || !computed.startsWith('000')) return false;
    return !(appCfg.turnstile_enabled && settings?.turnstile_secret_key);
  }
  const secret = String(settings?.turnstile_secret_key || '').trim();
  if (!secret) return token.length >= 16;
  const form = new URLSearchParams();
  form.set('secret', secret);
  form.set('response', token);
  if (remoteIp) form.set('remoteip', remoteIp);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: form,
  });
  const out = await res.json();
  return Boolean(out && out.success);
}

function buildDefaultEmailHtml(appCfg: any, purpose: 'signup' | 'reset', code: string): string {
  const isReset = purpose === 'reset';
  const accent = isReset
    ? 'linear-gradient(90deg,#4285F4 0%,#F59E0B 55%,#EA4335 100%)'
    : 'linear-gradient(90deg,#4285F4 0%,#34C759 35%,#FBBC05 70%,#EA4335 100%)';
  const iconHtml = appCfg.app_icon_url
    ? `<img src="${appCfg.app_icon_url}" width="32" height="32" alt="${appCfg.app_name}" style="display:block;margin:0 auto;border-radius:50%;" />`
    : `<span style="display:inline-block;width:14px;height:14px;border-radius:999px;background-color:${isReset ? '#4285F4' : '#34C759'};vertical-align:middle;"></span>`;
  const title = isReset ? '重置你的登录密码' : '验证你的电子邮箱';
  const intro = isReset
    ? `我们收到了你在 ${appCfg.app_name} 的密码重置请求。请在客户端输入下方 6 位验证码并设置新密码：`
    : `欢迎加入 ${appCfg.app_name}。请在客户端输入下方 6 位数字验证码以完成账号注册：`;
  const noteBg = isReset ? '#FFF7ED' : '#F0FDF4';
  const noteBorder = isReset ? '#FFEDD5' : '#DCFCE7';
  const noteColor = isReset ? '#9A3412' : '#166534';
  const noteText = isReset
    ? '安全提醒：验证码 <strong>10 分钟内有效</strong>。如非本人操作，请勿向任何人泄露，原密码保持不变。'
    : '此验证码 <strong>10 分钟内有效</strong>，请勿转发给他人。如非本人操作请直接忽略本邮件。';
  const slogan = appCfg.community_slogan || '全部开源 · 永久免费 · 一起迈向无限可能的 AI 时代';

  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8" /></head>
<body style="margin:0;padding:0;background-color:#F5F6F8;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','PingFang SC','Microsoft YaHei UI',sans-serif;color:#121317;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F5F6F8;padding:44px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:488px;background-color:#FFFFFF;border-radius:24px;border:1px solid #E6E8EE;overflow:hidden;box-shadow:0 12px 36px rgba(18,19,23,0.06);">
        <tr><td style="height:4px;background:${accent};font-size:0;line-height:0;">&nbsp;</td></tr>
        <tr><td style="padding:40px 38px 32px 38px;">
          <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:28px;">
            <tr>
              <td style="width:44px;height:44px;border-radius:14px;background-color:#FFFFFF;border:1px solid #E8EAF0;text-align:center;vertical-align:middle;box-shadow:0 4px 12px rgba(18,19,23,0.06);">${iconHtml}</td>
              <td style="padding-left:14px;">
                <div style="font-size:17px;font-weight:700;color:#121317;letter-spacing:-0.02em;line-height:1.2;">${appCfg.app_name}</div>
                <div style="font-size:12px;color:#7C808B;margin-top:3px;">${appCfg.brand_subtitle || '邮箱安全验证'}</div>
              </td>
            </tr>
          </table>
          <h1 style="margin:0 0 10px 0;font-size:22px;font-weight:600;color:#121317;">${title}</h1>
          <p style="margin:0 0 26px 0;font-size:14.5px;line-height:1.68;color:#45474D;">${intro}</p>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:24px;">
            <tr><td align="center" style="background-color:#F8F9FC;border:1px solid #E6E8EE;border-radius:18px;padding:26px 16px;">
              <div style="font-size:11px;font-weight:600;letter-spacing:0.1em;color:#7C808B;margin-bottom:10px;">6 位安全验证码</div>
              <div style="font-family:'SF Mono',Consolas,Menlo,monospace;font-size:38px;font-weight:700;letter-spacing:12px;color:#121317;padding-left:12px;line-height:1.15;">${code}</div>
              <div style="font-size:12px;color:#86868B;margin-top:10px;">有效期 10 分钟 · 单次有效</div>
            </td></tr>
          </table>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:${noteBg};border:1px solid ${noteBorder};border-radius:14px;">
            <tr><td style="padding:13px 16px;font-size:12.5px;line-height:1.6;color:${noteColor};">${noteText}</td></tr>
          </table>
        </td></tr>
        <tr><td style="background-color:#FAFBFD;border-top:1px solid #ECEEF3;padding:20px 38px;text-align:center;">
          <div style="font-size:12.5px;font-weight:500;color:#45474D;">${slogan}</div>
          <div style="font-size:11px;color:#9CA3AF;margin-top:5px;">本邮件由系统自动发送，请勿直接回复</div>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
}

async function sendBrandedEmail(
  settings: any,
  appCfg: any,
  toEmail: string,
  purpose: 'signup' | 'reset',
  code: string,
  overrides?: { subject?: string; html?: string }
) {
  const apiKey = String(appCfg.resend_api_key || settings?.default_resend_api_key || '').trim();
  const fromEmail = String(appCfg.sender_email || settings?.default_sender_email || '').trim();
  const fromName = String(appCfg.sender_name || appCfg.app_name || 'CleanKeeper').trim();
  if (!apiKey || !fromEmail) {
    return { ok: false, error: '当前应用及全局均未配置发件邮箱或 Resend API Key' };
  }

  const rawSubject =
    overrides?.subject && overrides.subject.trim()
      ? overrides.subject.trim()
      : purpose === 'reset'
      ? appCfg.reset_subject || `[${appCfg.app_name}] 重置密码验证码：{{CODE}}`
      : appCfg.signup_subject || `[${appCfg.app_name}] 你的邮箱验证码：{{CODE}}`;
  const subject = rawSubject
    .replace(/\{\{\s*(CODE|\.Token)\s*\}\}/g, code)
    .replace(/\{\{\s*APP_NAME\s*\}\}/g, appCfg.app_name);

  const customHtml =
    overrides?.html !== undefined
      ? overrides.html
      : purpose === 'reset'
      ? appCfg.reset_html
      : appCfg.signup_html;
  const html =
    customHtml && String(customHtml).trim()
      ? String(customHtml)
          .replace(/\{\{\s*(CODE|\.Token)\s*\}\}/g, code)
          .replace(/\{\{\s*APP_NAME\s*\}\}/g, appCfg.app_name)
      : buildDefaultEmailHtml(appCfg, purpose, code);

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      from: `${fromName} <${fromEmail}>`,
      to: [toEmail],
      subject,
      html,
    }),
  });
  if (!res.ok) {
    const errTxt = await res.text();
    return { ok: false, error: `发信通道返回错误 (${res.status})：${errTxt.slice(0, 160)}` };
  }
  return { ok: true };
}

function publicAppConfig(cfg: any, settings: any, plans: any[] = []) {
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
  };
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return jsonRes({ ok: true }, 200);

  const url = new URL(request.url);
  const route = url.pathname
    .replace(/^\/functions\/v1\/hub\/?/, '')
    .replace(/^\/hub\/?/, '')
    .replace(/^\/api\/?/, '')
    .replace(/\/+$/, '');
  const method = request.method.toUpperCase();

  let body: Record<string, any> = {};
  if (method !== 'GET' && method !== 'HEAD') {
    try {
      body = await request.json();
    } catch {
      body = {};
    }
  }

  const settings = await loadHubSettings();
  if (!settings) {
    return jsonRes({ ok: false, error: '中台数据库尚未初始化' }, 503);
  }

  if (route === 'app-config' && method === 'GET') {
    const appId = url.searchParams.get('app_id') || 'cleankeeper';
    const cfg = await loadAppConfig(appId);
    if (!cfg) return jsonRes({ ok: false, error: '未找到该应用配置' }, 404);
    let plans: any[] = [];
    if (cfg.billing_enabled) {
      const pRes = await sbFetch(`app_plans?app_id=eq.${encodeURIComponent(cfg.app_id)}&order=sort_order.asc,created_at.asc`);
      plans = Array.isArray(pRes.data) ? pRes.data : [];
    }
    return jsonRes({ ok: true, config: publicAppConfig(cfg, settings, plans) });
  }

  if (route === 'membership/status' && method === 'GET') {
    const appId = (url.searchParams.get('app_id') || 'cleankeeper').trim().toLowerCase();
    const email = (url.searchParams.get('email') || '').trim().toLowerCase();
    if (!isValidEmail(email)) return jsonRes({ ok: false, error: '无效邮箱' }, 400);
    const uRes = await sbFetch(
      `app_users?app_id=eq.${encodeURIComponent(appId)}&email=eq.${encodeURIComponent(email)}&select=email,display_name,is_banned,membership_tier,membership_expires_at&limit=1`
    );
    const u = Array.isArray(uRes.data) ? uRes.data[0] : null;
    if (!u) return jsonRes({ ok: false, error: '未找到用户' }, 404);
    const mem = computeEffectiveMembership(u);
    return jsonRes({ ok: true, is_banned: Boolean(u.is_banned), membership: mem });
  }

  if (route === 'membership/redeem' && method === 'POST') {
    const appId = String(body.app_id || 'cleankeeper').trim().toLowerCase();
    const email = String(body.email || '').trim().toLowerCase();
    const code = String(body.code || '').trim().toUpperCase();
    if (!isValidEmail(email) || !code) {
      return jsonRes({ ok: false, error: '请填写完整的账号邮箱与激活码' }, 400);
    }
    const [uRes, kRes] = await Promise.all([
      sbFetch(`app_users?app_id=eq.${encodeURIComponent(appId)}&email=eq.${encodeURIComponent(email)}&limit=1`),
      sbFetch(`app_license_keys?app_id=eq.${encodeURIComponent(appId)}&code=eq.${encodeURIComponent(code)}&limit=1`),
    ]);
    const user = Array.isArray(uRes.data) ? uRes.data[0] : null;
    if (!user) return jsonRes({ ok: false, error: '该邮箱尚未在此软件注册' }, 404);
    if (user.is_banned) return jsonRes({ ok: false, error: '该账号已被停用，无法兑换' }, 403);
    const key = Array.isArray(kRes.data) ? kRes.data[0] : null;
    if (!key) return jsonRes({ ok: false, error: '激活码无效或不属于当前软件' }, 404);
    if (key.status !== 'unused') {
      return jsonRes({ ok: false, error: key.status === 'redeemed' ? '该激活码已被使用' : '该激活码已作废' }, 409);
    }

    let nextTier = key.duration_days === 0 ? 'lifetime' : (key.plan_code || 'pro');
    let nextExpiresAt: string | null = null;
    if (key.duration_days > 0) {
      const curExp = user.membership_expires_at ? new Date(user.membership_expires_at).getTime() : 0;
      const baseMs = Math.max(Date.now(), curExp);
      nextExpiresAt = new Date(baseMs + key.duration_days * 86400_000).toISOString();
      if (user.membership_tier === 'lifetime') {
        nextTier = 'lifetime';
        nextExpiresAt = null;
      }
    }

    const nowIso = new Date().toISOString();
    await Promise.all([
      sbFetch(`app_license_keys?id=eq.${key.id}`, {
        method: 'PATCH',
        body: { status: 'redeemed', redeemed_by_email: email, redeemed_at: nowIso },
      }),
      sbFetch(`app_users?id=eq.${user.id}`, {
        method: 'PATCH',
        body: { membership_tier: nextTier, membership_expires_at: nextExpiresAt },
      }),
      sbFetch('app_orders', {
        method: 'POST',
        body: {
          order_no: makeOrderNo(),
          app_id: appId,
          user_email: email,
          plan_code: key.plan_code,
          plan_name: key.plan_name,
          amount_cents: key.price_cents || 0,
          currency: 'CNY',
          channel: 'license_key',
          status: 'paid',
          license_code: key.code,
          note: key.batch_note || '客户端卡密兑换',
        },
      }),
    ]);

    return jsonRes({
      ok: true,
      message: `兑换成功！已开通「${key.plan_name}」`,
      membership: { tier: nextTier, active: true, expiresAt: nextExpiresAt },
    });
  }

  if (route === 'telemetry' && method === 'POST') {
    const appId = String(body.app_id || 'cleankeeper').trim().toLowerCase();
    const installId = String(body.install_id || '').trim();
    const eventName = String(body.event_name || 'app_open').trim();
    if (!installId || !['app_open', 'signup', 'login'].includes(eventName)) {
      return jsonRes({ ok: false, error: 'invalid telemetry payload' }, 400);
    }
    await sbFetch('app_telemetry', {
      method: 'POST',
      body: {
        app_id: appId,
        install_id: installId.slice(0, 128),
        event_name: eventName,
        platform: String(body.platform || 'unknown').slice(0, 32),
        app_version: String(body.app_version || '1.0.0').slice(0, 32),
        user_email: body.user_email ? String(body.user_email).toLowerCase().slice(0, 160) : null,
      },
    });
    return jsonRes({ ok: true });
  }

  if ((route === 'auth/send-otp' || route === 'auth/send-reset-otp') && method === 'POST') {
    const purpose = route === 'auth/send-reset-otp' ? 'reset' : 'signup';
    const appId = String(body.app_id || 'cleankeeper').trim().toLowerCase();
    const email = String(body.email || '').trim().toLowerCase();
    const captchaToken = String(body.captcha_token || '').trim();

    const appCfg = await loadAppConfig(appId);
    if (!appCfg) return jsonRes({ ok: false, error: '未注册的应用标识' }, 404);
    if (!isValidEmail(email)) return jsonRes({ ok: false, error: '请输入有效的邮箱地址' }, 400);
    if (!appCfg.allow_disposable_email && isDisposableEmail(email)) {
      return jsonRes({ ok: false, error: '暂不支持临时 / 一次性邮箱，请使用常用邮箱' }, 400);
    }

    const remoteIp =
      request.headers.get('X-Client-IP') ||
      request.headers.get('CF-Connecting-IP') ||
      request.headers.get('x-forwarded-for') ||
      '';
    const humanOk = await verifyHumanCaptcha(settings, appCfg, captchaToken, remoteIp);
    if (!humanOk) return jsonRes({ ok: false, error: '人机验证未通过或已过期，请重新验证' }, 400);

    const existingUserRes = await sbFetch(
      `app_users?app_id=eq.${encodeURIComponent(appId)}&email=eq.${encodeURIComponent(email)}&select=id,is_banned&limit=1`
    );
    const existingUser = Array.isArray(existingUserRes.data) ? existingUserRes.data[0] : null;
    if (purpose === 'signup' && existingUser) {
      return jsonRes({ ok: false, error: '该邮箱已在此软件注册，请直接切换到「邮箱登录」' }, 409);
    }
    if (purpose === 'reset' && !existingUser) {
      return jsonRes({ ok: false, error: '该邮箱尚未注册，请先注册账号' }, 404);
    }
    if (purpose === 'reset' && existingUser?.is_banned) {
      return jsonRes({ ok: false, error: '该账号已被管理员停用，无法重置密码' }, 403);
    }

    const oneHourAgo = new Date(Date.now() - 3600_000).toISOString();
    const recentRes = await sbFetch(
      `app_otps?app_id=eq.${encodeURIComponent(appId)}&email=eq.${encodeURIComponent(email)}&created_at=gte.${encodeURIComponent(oneHourAgo)}&order=created_at.desc`
    );
    const recentOtps = Array.isArray(recentRes.data) ? recentRes.data : [];
    const cooldownSec = Math.max(15, Number(appCfg.otp_cooldown_sec) || 60);
    const hourlyLimit = Math.max(1, Number(appCfg.otp_hourly_limit) || 5);

    if (recentOtps.length > 0) {
      const elapsed = Math.floor((Date.now() - new Date(recentOtps[0].created_at).getTime()) / 1000);
      if (elapsed < cooldownSec) {
        return jsonRes({ ok: false, error: `发送过于频繁，请 ${cooldownSec - elapsed} 秒后再试` }, 429);
      }
    }
    if (recentOtps.length >= hourlyLimit) {
      return jsonRes({ ok: false, error: `该邮箱每小时最多发送 ${hourlyLimit} 次验证码，请稍后再试` }, 429);
    }

    const code = randomOtp6();
    const codeSalt = randomHex(12);
    const codeHash = await sha256Hex(`${codeSalt}:${code}`);
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();

    const mailRes = await sendBrandedEmail(settings, appCfg, email, purpose, code);
    if (!mailRes.ok) return jsonRes({ ok: false, error: mailRes.error }, 502);

    await sbFetch('app_otps', {
      method: 'POST',
      body: { app_id: appId, email, purpose, code_salt: codeSalt, code_hash: codeHash, expires_at: expiresAt },
    });

    return jsonRes({
      ok: true,
      mode: 'cloud',
      cooldownSec,
      message: '6 位验证码已发送至你的邮箱，请查收（含垃圾邮件箱）',
    });
  }

  if (route === 'auth/register' && method === 'POST') {
    const appId = String(body.app_id || 'cleankeeper').trim().toLowerCase();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const code = String(body.code || '').trim();
    const displayName = String(body.display_name || '').trim() || email.split('@')[0];
    const avatarId = String(body.avatar_id || 'dario').trim();

    if (!isValidEmail(email) || password.length < 6 || !/^\d{6}$/.test(code)) {
      return jsonRes({ ok: false, error: '请填写完整的邮箱、6 位以上密码及 6 位数字验证码' }, 400);
    }

    const otpRes = await sbFetch(
      `app_otps?app_id=eq.${encodeURIComponent(appId)}&email=eq.${encodeURIComponent(email)}&purpose=eq.signup&order=created_at.desc&limit=1`
    );
    const otp = Array.isArray(otpRes.data) ? otpRes.data[0] : null;
    if (!otp) return jsonRes({ ok: false, error: '请先获取邮箱验证码' }, 400);
    if (new Date(otp.expires_at).getTime() < Date.now()) {
      return jsonRes({ ok: false, error: '验证码已过期，请重新获取' }, 400);
    }
    if (otp.attempts >= 5) {
      return jsonRes({ ok: false, error: '验证码错误次数过多，请重新获取' }, 429);
    }

    const candidateHash = await sha256Hex(`${otp.code_salt}:${code}`);
    if (!timingSafeEq(candidateHash, otp.code_hash)) {
      await sbFetch(`app_otps?id=eq.${otp.id}`, {
        method: 'PATCH',
        body: { attempts: (otp.attempts || 0) + 1 },
      });
      return jsonRes({ ok: false, error: '邮箱验证码错误，请核对后重试' }, 400);
    }

    const passSalt = randomHex(16);
    const passHash = await pbkdf2Hash(password, passSalt);
    const createRes = await sbFetch('app_users', {
      method: 'POST',
      body: {
        app_id: appId,
        email,
        display_name: displayName,
        avatar_id: avatarId,
        password_salt: passSalt,
        password_hash: passHash,
      },
    });
    if (!createRes.ok) return jsonRes({ ok: false, error: '该邮箱已注册，请直接登录' }, 409);

    await sbFetch(`app_otps?app_id=eq.${encodeURIComponent(appId)}&email=eq.${encodeURIComponent(email)}&purpose=eq.signup`, {
      method: 'DELETE',
    });

    if (body.install_id) {
      await sbFetch('app_telemetry', {
        method: 'POST',
        body: {
          app_id: appId,
          install_id: String(body.install_id).slice(0, 128),
          event_name: 'signup',
          platform: String(body.platform || 'unknown').slice(0, 32),
          app_version: String(body.app_version || '1.0.0').slice(0, 32),
          user_email: email,
        },
      });
    }

    return jsonRes({
      ok: true,
      session: {
        email,
        displayName,
        avatarId,
        isGuest: false,
        membershipTier: 'free',
        membershipExpiresAt: null,
        loggedInAt: new Date().toISOString(),
      },
    });
  }

  if (route === 'auth/login' && method === 'POST') {
    const appId = String(body.app_id || 'cleankeeper').trim().toLowerCase();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');

    const userRes = await sbFetch(
      `app_users?app_id=eq.${encodeURIComponent(appId)}&email=eq.${encodeURIComponent(email)}&limit=1`
    );
    const user = Array.isArray(userRes.data) ? userRes.data[0] : null;
    if (!user) return jsonRes({ ok: false, error: '邮箱或密码错误' }, 401);
    if (user.is_banned) {
      return jsonRes({
        ok: false,
        error: user.ban_reason ? `该账号已被停用：${user.ban_reason}` : '该账号已被管理员停用，如有疑问请联系社群管理员',
      }, 403);
    }

    const computed = await pbkdf2Hash(password, user.password_salt);
    if (!timingSafeEq(computed, user.password_hash)) {
      return jsonRes({ ok: false, error: '邮箱或密码错误' }, 401);
    }

    await sbFetch(`app_users?id=eq.${user.id}`, {
      method: 'PATCH',
      body: { last_login_at: new Date().toISOString() },
    });

    if (body.install_id) {
      await sbFetch('app_telemetry', {
        method: 'POST',
        body: {
          app_id: appId,
          install_id: String(body.install_id).slice(0, 128),
          event_name: 'login',
          platform: String(body.platform || 'unknown').slice(0, 32),
          app_version: String(body.app_version || '1.0.0').slice(0, 32),
          user_email: email,
        },
      });
    }

    const mem = computeEffectiveMembership(user);
    return jsonRes({
      ok: true,
      session: {
        email: user.email,
        displayName: user.display_name || user.email.split('@')[0],
        avatarId: user.avatar_id || 'dario',
        isGuest: false,
        membershipTier: mem.tier,
        membershipExpiresAt: mem.expiresAt,
        loggedInAt: new Date().toISOString(),
      },
    });
  }

  if (route === 'auth/reset-password' && method === 'POST') {
    const appId = String(body.app_id || 'cleankeeper').trim().toLowerCase();
    const email = String(body.email || '').trim().toLowerCase();
    const code = String(body.code || '').trim();
    const newPassword = String(body.new_password || '');

    if (!isValidEmail(email) || newPassword.length < 6 || !/^\d{6}$/.test(code)) {
      return jsonRes({ ok: false, error: '请填写完整的邮箱、6 位以上新密码及 6 位验证码' }, 400);
    }

    const otpRes = await sbFetch(
      `app_otps?app_id=eq.${encodeURIComponent(appId)}&email=eq.${encodeURIComponent(email)}&purpose=eq.reset&order=created_at.desc&limit=1`
    );
    const otp = Array.isArray(otpRes.data) ? otpRes.data[0] : null;
    if (!otp) return jsonRes({ ok: false, error: '请先获取重置验证码' }, 400);
    if (new Date(otp.expires_at).getTime() < Date.now()) {
      return jsonRes({ ok: false, error: '验证码已过期，请重新获取' }, 400);
    }
    if (otp.attempts >= 5) {
      return jsonRes({ ok: false, error: '验证码错误次数过多，请重新获取' }, 429);
    }

    const candidateHash = await sha256Hex(`${otp.code_salt}:${code}`);
    if (!timingSafeEq(candidateHash, otp.code_hash)) {
      await sbFetch(`app_otps?id=eq.${otp.id}`, {
        method: 'PATCH',
        body: { attempts: (otp.attempts || 0) + 1 },
      });
      return jsonRes({ ok: false, error: '重置验证码错误，请核对后重试' }, 400);
    }

    const passSalt = randomHex(16);
    const passHash = await pbkdf2Hash(newPassword, passSalt);
    const updRes = await sbFetch(
      `app_users?app_id=eq.${encodeURIComponent(appId)}&email=eq.${encodeURIComponent(email)}`,
      {
        method: 'PATCH',
        body: { password_salt: passSalt, password_hash: passHash, last_login_at: new Date().toISOString() },
      }
    );
    const updatedUser = Array.isArray(updRes.data) ? updRes.data[0] : null;
    if (!updatedUser) return jsonRes({ ok: false, error: '未找到该账号' }, 404);

    await sbFetch(`app_otps?app_id=eq.${encodeURIComponent(appId)}&email=eq.${encodeURIComponent(email)}&purpose=eq.reset`, {
      method: 'DELETE',
    });

    const mem = computeEffectiveMembership(updatedUser);
    return jsonRes({
      ok: true,
      session: {
        email: updatedUser.email,
        displayName: updatedUser.display_name || updatedUser.email.split('@')[0],
        avatarId: updatedUser.avatar_id || 'dario',
        isGuest: false,
        membershipTier: mem.tier,
        membershipExpiresAt: mem.expiresAt,
        loggedInAt: new Date().toISOString(),
      },
    });
  }

  if (route === 'admin/login' && method === 'POST') {
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (email !== String(settings.admin_email || '').trim().toLowerCase()) {
      return jsonRes({ ok: false, error: '管理员邮箱或密码错误' }, 401);
    }
    const computed = await pbkdf2Hash(password, settings.admin_password_salt);
    if (!timingSafeEq(computed, settings.admin_password_hash)) {
      return jsonRes({ ok: false, error: '管理员邮箱或密码错误' }, 401);
    }
    const token = await signAdminJwt(email, settings.admin_jwt_secret);
    await writeAudit(email, 'admin.login', '', email, '登录统一管理中台');
    return jsonRes({ ok: true, token, email });
  }

  if (route.startsWith('admin/')) {
    const auth = request.headers.get('Authorization') || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const adminEmail = await verifyAdminJwt(token, settings.admin_jwt_secret);
    if (!adminEmail) return jsonRes({ ok: false, error: '管理员登录已失效，请重新登录' }, 401);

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
      if (typeof body.turnstile_secret_key === 'string' && body.turnstile_secret_key.trim()) {
        patch.turnstile_secret_key = body.turnstile_secret_key.trim();
      }
      if (typeof body.default_sender_email === 'string') patch.default_sender_email = body.default_sender_email.trim();
      if (typeof body.default_resend_api_key === 'string' && body.default_resend_api_key.trim()) {
        patch.default_resend_api_key = body.default_resend_api_key.trim();
      }
      const res = await sbFetch('hub_settings?id=eq.1', { method: 'PATCH', body: patch });
      if (!res.ok) return jsonRes({ ok: false, error: '保存全局设置失败' }, 500);
      await writeAudit(adminEmail, 'settings.update', '', 'global', '更新全局人机验证 / 默认发信配置');
      return jsonRes({ ok: true, message: '全局配置已保存' });
    }

    if (route === 'admin/change-password' && method === 'POST') {
      const oldPassword = String(body.old_password || '');
      const newPassword = String(body.new_password || '');
      if (newPassword.length < 8) return jsonRes({ ok: false, error: '新密码至少 8 位' }, 400);
      const oldHash = await pbkdf2Hash(oldPassword, settings.admin_password_salt);
      if (!timingSafeEq(oldHash, settings.admin_password_hash)) {
        return jsonRes({ ok: false, error: '当前管理员密码不正确' }, 401);
      }
      const nextSalt = randomHex(16);
      const nextHash = await pbkdf2Hash(newPassword, nextSalt);
      await sbFetch('hub_settings?id=eq.1', {
        method: 'PATCH',
        body: { admin_password_salt: nextSalt, admin_password_hash: nextHash, updated_at: new Date().toISOString() },
      });
      await writeAudit(adminEmail, 'password.change', '', adminEmail, '修改管理员登录密码');
      return jsonRes({ ok: true, message: '管理员密码已更新' });
    }

    if (route === 'admin/dashboard' && method === 'GET') {
      const appFilter = (url.searchParams.get('app_id') || 'all').trim().toLowerCase();
      const days = Math.max(1, Math.min(90, Number(url.searchParams.get('days')) || 14));
      const sinceIso = new Date(Date.now() - days * 86400_000).toISOString();
      const dayAgoIso = new Date(Date.now() - 86400_000).toISOString();

      const appQ = appFilter !== 'all' ? `&app_id=eq.${encodeURIComponent(appFilter)}` : '';
      const [appsRes, usersRes, allUsersRes, eventsRes, allEventsRes, otpsRes, ordersRes, licensesRes] = await Promise.all([
        sbFetch('app_configs?order=created_at.asc'),
        sbFetch(`app_users?select=id,app_id,email,display_name,is_banned,membership_tier,membership_expires_at,created_at,last_login_at${appQ}&order=created_at.desc&limit=5000`),
        sbFetch('app_users?select=id,app_id,is_banned,membership_tier,membership_expires_at,created_at&limit=10000'),
        sbFetch(`app_telemetry?select=app_id,install_id,event_name,platform,app_version,user_email,created_at&created_at=gte.${encodeURIComponent(sinceIso)}${appQ}&order=created_at.desc&limit=10000`),
        sbFetch(`app_telemetry?select=app_id,install_id,event_name,created_at&created_at=gte.${encodeURIComponent(new Date(Date.now() - 7 * 86400_000).toISOString())}&limit=10000`),
        sbFetch(`app_otps?select=id,app_id,created_at&created_at=gte.${encodeURIComponent(dayAgoIso)}${appQ}&limit=2000`),
        sbFetch(`app_orders?select=id,app_id,amount_cents,status,created_at${appQ}&order=created_at.desc&limit=5000`),
        sbFetch(`app_license_keys?select=id,app_id,status${appQ}&limit=5000`),
      ]);

      const rawApps = Array.isArray(appsRes.data) ? appsRes.data : [];
      const apps = rawApps.map((a: any) => ({
        ...a,
        email_ready: Boolean((a.resend_api_key || settings.default_resend_api_key) && (a.sender_email || settings.default_sender_email)),
        resend_api_key_masked: a.resend_api_key ? '已独立配置 (***' + String(a.resend_api_key).slice(-4) + ')' : '',
        resend_api_key: '',
      }));
      const users = Array.isArray(usersRes.data) ? usersRes.data : [];
      const allUsers = Array.isArray(allUsersRes.data) ? allUsersRes.data : [];
      const events = Array.isArray(eventsRes.data) ? eventsRes.data : [];
      const allEvents7d = Array.isArray(allEventsRes.data) ? allEventsRes.data : [];
      const otps24h = Array.isArray(otpsRes.data) ? otpsRes.data.length : 0;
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
        totalInstallSet.add(ev.install_id);
        if (now - ts <= 86400_000) dauSet.add(ev.install_id);
        if (now - ts <= 7 * 86400_000) {
          wauSet.add(ev.install_id);
          if (ev.event_name === 'app_open') opens7d += 1;
        }
        if (!platformMap.has(ev.platform)) platformMap.set(ev.platform, new Set());
        platformMap.get(ev.platform)!.add(ev.install_id);
        if (!versionMap.has(ev.app_version)) versionMap.set(ev.app_version, new Set());
        versionMap.get(ev.app_version)!.add(ev.install_id);
      }

      const paidMembers = users.filter((u: any) => computeEffectiveMembership(u).active).length;
      const paidOrders = orders.filter((o: any) => o.status === 'paid');
      const totalRevenueCents = paidOrders.reduce((acc: number, o: any) => acc + (Number(o.amount_cents) || 0), 0);
      const licensesUnused = licenses.filter((k: any) => k.status === 'unused').length;
      const licensesRedeemed = licenses.filter((k: any) => k.status === 'redeemed').length;

      const appBreakdown = apps.map((a: any) => {
        const uList = allUsers.filter((u: any) => u.app_id === a.app_id);
        const eList = allEvents7d.filter((e: any) => e.app_id === a.app_id);
        const aDau = new Set(eList.filter((e: any) => now - new Date(e.created_at).getTime() <= 86400_000).map((e: any) => e.install_id)).size;
        const aWau = new Set(eList.map((e: any) => e.install_id)).size;
        const aOpens = eList.filter((e: any) => e.event_name === 'app_open').length;
        const aPaid = uList.filter((u: any) => computeEffectiveMembership(u).active).length;
        return {
          app_id: a.app_id,
          app_name: a.app_name,
          latest_version: a.latest_version,
          billing_enabled: Boolean(a.billing_enabled),
          email_ready: a.email_ready,
          turnstile_enabled: Boolean(a.turnstile_enabled),
          users_count: uList.length,
          paid_count: aPaid,
          banned_count: uList.filter((u: any) => u.is_banned).length,
          dau_24h: aDau,
          wau_7d: aWau,
          opens_7d: aOpens,
        };
      });

      const dailyTrend = [];
      for (let i = days - 1; i >= 0; i--) {
        const day = new Date(now - i * 86400_000).toISOString().slice(0, 10);
        const dayDau = new Set<string>();
        let dayOpens = 0;
        for (const ev of events) {
          if (String(ev.created_at).slice(0, 10) === day) {
            dayDau.add(ev.install_id);
            if (ev.event_name === 'app_open') dayOpens += 1;
          }
        }
        const daySignups = users.filter((u: any) => String(u.created_at).slice(0, 10) === day).length;
        const dayRev = paidOrders
          .filter((o: any) => String(o.created_at).slice(0, 10) === day)
          .reduce((s: number, o: any) => s + (Number(o.amount_cents) || 0), 0);
        dailyTrend.push({ day, dau: dayDau.size, signups: daySignups, opens: dayOpens, revenue_cents: dayRev });
      }

      return jsonRes({
        ok: true,
        filter_app_id: appFilter,
        summary: {
          total_users: users.length,
          today_signups: users.filter((u: any) => String(u.created_at).slice(0, 10) === todayStr).length,
          paid_members: paidMembers,
          banned_users: users.filter((u: any) => u.is_banned).length,
          dau_24h: dauSet.size,
          wau_7d: wauSet.size,
          total_installs: totalInstallSet.size,
          opens_7d: opens7d,
          otps_24h: otps24h,
          total_revenue_cents: totalRevenueCents,
          paid_orders_count: paidOrders.length,
          licenses_unused: licensesUnused,
          licenses_redeemed: licensesRedeemed,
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
        platforms: Array.from(platformMap.entries())
          .map(([platform, s]) => ({ platform, count: s.size }))
          .sort((a, b) => b.count - a.count),
        versions: Array.from(versionMap.entries())
          .map(([app_version, s]) => ({ app_version, count: s.size }))
          .sort((a, b) => b.count - a.count),
        recent_users: users.slice(0, 12),
        recent_events: events.slice(0, 18),
      });
    }

    if (route === 'admin/users' && method === 'GET') {
      const appFilter = (url.searchParams.get('app_id') || 'all').trim().toLowerCase();
      const statusFilter = (url.searchParams.get('status') || 'all').trim().toLowerCase();
      const q = (url.searchParams.get('q') || '').trim().toLowerCase();
      const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
      const pageSize = Math.max(5, Math.min(100, Number(url.searchParams.get('page_size')) || 25));

      let query = 'app_users?select=id,app_id,email,display_name,avatar_id,is_banned,ban_reason,admin_note,membership_tier,membership_expires_at,created_at,last_login_at&order=created_at.desc&limit=5000';
      if (appFilter !== 'all') query += `&app_id=eq.${encodeURIComponent(appFilter)}`;

      const res = await sbFetch(query);
      let rows = (Array.isArray(res.data) ? res.data : []).map((u: any) => ({
        ...u,
        membership_active: computeEffectiveMembership(u).active,
        effective_tier: computeEffectiveMembership(u).tier,
      }));
      if (statusFilter === 'banned') rows = rows.filter((u: any) => u.is_banned);
      else if (statusFilter === 'active') rows = rows.filter((u: any) => !u.is_banned);
      else if (statusFilter === 'paid') rows = rows.filter((u: any) => u.membership_active);
      else if (statusFilter === 'free') rows = rows.filter((u: any) => !u.membership_active);
      if (q) {
        rows = rows.filter(
          (u: any) =>
            String(u.email || '').toLowerCase().includes(q) ||
            String(u.display_name || '').toLowerCase().includes(q) ||
            String(u.admin_note || '').toLowerCase().includes(q)
        );
      }
      const total = rows.length;
      const start = (page - 1) * pageSize;
      return jsonRes({ ok: true, total, page, page_size: pageSize, users: rows.slice(start, start + pageSize) });
    }

    if (route === 'admin/users' && method === 'POST') {
      const appId = String(body.app_id || 'cleankeeper').trim().toLowerCase();
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const displayName = String(body.display_name || '').trim() || email.split('@')[0];
      const adminNote = String(body.admin_note || '').trim();
      const tier = String(body.membership_tier || 'free').trim().toLowerCase();
      const days = Number(body.grant_days) || 0;
      let expiresAt: string | null = null;
      if (tier !== 'free' && tier !== 'lifetime' && days > 0) {
        expiresAt = new Date(Date.now() + days * 86400_000).toISOString();
      }
      if (!isValidEmail(email) || password.length < 6) {
        return jsonRes({ ok: false, error: '请输入有效邮箱和至少 6 位初始密码' }, 400);
      }
      const passSalt = randomHex(16);
      const passHash = await pbkdf2Hash(password, passSalt);
      const res = await sbFetch('app_users', {
        method: 'POST',
        body: {
          app_id: appId,
          email,
          display_name: displayName,
          avatar_id: 'dario',
          password_salt: passSalt,
          password_hash: passHash,
          admin_note: adminNote,
          membership_tier: tier,
          membership_expires_at: expiresAt,
        },
      });
      if (!res.ok) return jsonRes({ ok: false, error: '创建失败，该邮箱在此应用可能已存在' }, 409);
      const created = Array.isArray(res.data) ? res.data[0] : res.data;
      await writeAudit(adminEmail, 'user.create', appId, email, `手动创建账号 (${tier})`);
      return jsonRes({ ok: true, user: created });
    }

    if (route.startsWith('admin/users/') && method === 'PATCH') {
      const userId = decodeURIComponent(route.slice('admin/users/'.length));
      const existingRes = await sbFetch(`app_users?id=eq.${encodeURIComponent(userId)}&limit=1`);
      const existing = Array.isArray(existingRes.data) ? existingRes.data[0] : null;
      if (!existing) return jsonRes({ ok: false, error: '未找到该用户' }, 404);

      const patch: Record<string, unknown> = {};
      const changes: string[] = [];
      if (typeof body.display_name === 'string') {
        patch.display_name = body.display_name.trim();
        changes.push('修改昵称');
      }
      if (typeof body.admin_note === 'string') {
        patch.admin_note = body.admin_note.trim();
        changes.push('更新备注');
      }
      if (typeof body.is_banned === 'boolean') {
        patch.is_banned = body.is_banned;
        patch.ban_reason = body.is_banned ? String(body.ban_reason || '').trim() : '';
        changes.push(body.is_banned ? '封禁账号' : '解除封禁');
      }
      if (typeof body.membership_tier === 'string') {
        const tier = body.membership_tier.trim().toLowerCase() || 'free';
        patch.membership_tier = tier;
        if (tier === 'free' || tier === 'lifetime') {
          patch.membership_expires_at = null;
        } else if (typeof body.grant_days === 'number' && body.grant_days > 0) {
          const base = existing.membership_expires_at ? Math.max(Date.now(), new Date(existing.membership_expires_at).getTime()) : Date.now();
          patch.membership_expires_at = new Date(base + body.grant_days * 86400_000).toISOString();
        } else if ('membership_expires_at' in body) {
          patch.membership_expires_at = body.membership_expires_at || null;
        }
        changes.push(`会员设为 ${tier}`);
      }
      if (typeof body.new_password === 'string' && body.new_password.trim()) {
        if (body.new_password.trim().length < 6) {
          return jsonRes({ ok: false, error: '重置密码至少 6 位' }, 400);
        }
        const salt = randomHex(16);
        patch.password_salt = salt;
        patch.password_hash = await pbkdf2Hash(body.new_password.trim(), salt);
        changes.push('强制重置密码');
      }
      const res = await sbFetch(`app_users?id=eq.${encodeURIComponent(userId)}`, { method: 'PATCH', body: patch });
      const updated = Array.isArray(res.data) ? res.data[0] : null;
      if (!res.ok || !updated) return jsonRes({ ok: false, error: '更新用户失败' }, 500);
      await writeAudit(adminEmail, 'user.update', updated.app_id || '', updated.email || userId, changes.join('、') || '更新用户信息');
      return jsonRes({ ok: true, user: updated });
    }

    if (route.startsWith('admin/users/') && method === 'DELETE') {
      const userId = decodeURIComponent(route.slice('admin/users/'.length));
      const existing = await sbFetch(`app_users?id=eq.${encodeURIComponent(userId)}&select=id,app_id,email&limit=1`);
      const u = Array.isArray(existing.data) ? existing.data[0] : null;
      const res = await sbFetch(`app_users?id=eq.${encodeURIComponent(userId)}`, { method: 'DELETE' });
      if (!res.ok) return jsonRes({ ok: false, error: '删除用户失败' }, 500);
      await writeAudit(adminEmail, 'user.delete', u?.app_id || '', u?.email || userId, '永久删除用户账号');
      return jsonRes({ ok: true });
    }

    if (route === 'admin/plans' && method === 'GET') {
      const appFilter = (url.searchParams.get('app_id') || 'all').trim().toLowerCase();
      let q = 'app_plans?order=app_id.asc,sort_order.asc,created_at.asc';
      if (appFilter !== 'all') q += `&app_id=eq.${encodeURIComponent(appFilter)}`;
      const res = await sbFetch(q);
      return jsonRes({ ok: true, plans: Array.isArray(res.data) ? res.data : [] });
    }

    if (route === 'admin/plans' && method === 'POST') {
      const appId = String(body.app_id || '').trim().toLowerCase();
      const planCode = String(body.plan_code || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
      const name = String(body.name || '').trim();
      const priceCents = Math.max(0, Math.round(Number(body.price_cents) || 0));
      const durationDays = Math.max(0, Math.round(Number(body.duration_days) || 0));
      const features = Array.isArray(body.features) ? body.features.map((f) => String(f).trim()).filter(Boolean) : [];
      if (!appId || !planCode || !name) {
        return jsonRes({ ok: false, error: '应用、套餐编码与套餐名称不能为空' }, 400);
      }
      const res = await sbFetch('app_plans', {
        method: 'POST',
        body: {
          app_id: appId,
          plan_code: planCode,
          name,
          price_cents: priceCents,
          currency: String(body.currency || 'CNY'),
          duration_days: durationDays,
          features,
          is_active: body.is_active !== false,
          sort_order: Number(body.sort_order) || 0,
        },
      });
      if (!res.ok) return jsonRes({ ok: false, error: '创建套餐失败，该套餐编码可能已存在' }, 409);
      await writeAudit(adminEmail, 'plan.create', appId, planCode, `新增套餐 ${name} (${priceCents / 100}元 / ${durationDays === 0 ? '终身' : durationDays + '天'})`);
      return jsonRes({ ok: true, plan: Array.isArray(res.data) ? res.data[0] : res.data });
    }

    if (route.startsWith('admin/plans/') && method === 'PUT') {
      const planId = decodeURIComponent(route.slice('admin/plans/'.length));
      const patch: Record<string, unknown> = {};
      if (typeof body.name === 'string') patch.name = body.name.trim();
      if ('price_cents' in body) patch.price_cents = Math.max(0, Math.round(Number(body.price_cents) || 0));
      if ('duration_days' in body) patch.duration_days = Math.max(0, Math.round(Number(body.duration_days) || 0));
      if (Array.isArray(body.features)) patch.features = body.features.map((f) => String(f).trim()).filter(Boolean);
      if (typeof body.is_active === 'boolean') patch.is_active = body.is_active;
      const res = await sbFetch(`app_plans?id=eq.${encodeURIComponent(planId)}`, { method: 'PATCH', body: patch });
      if (!res.ok) return jsonRes({ ok: false, error: '更新套餐失败' }, 500);
      await writeAudit(adminEmail, 'plan.update', '', planId, '更新会员套餐配置');
      return jsonRes({ ok: true, plan: Array.isArray(res.data) ? res.data[0] : null });
    }

    if (route.startsWith('admin/plans/') && method === 'DELETE') {
      const planId = decodeURIComponent(route.slice('admin/plans/'.length));
      const res = await sbFetch(`app_plans?id=eq.${encodeURIComponent(planId)}`, { method: 'DELETE' });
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
      let rows = Array.isArray(res.data) ? res.data : [];
      if (q) {
        rows = rows.filter(
          (k: any) =>
            String(k.code || '').toLowerCase().includes(q) ||
            String(k.batch_note || '').toLowerCase().includes(q) ||
            String(k.redeemed_by_email || '').toLowerCase().includes(q)
        );
      }
      return jsonRes({ ok: true, licenses: rows });
    }

    if (route === 'admin/licenses/generate' && method === 'POST') {
      const appId = String(body.app_id || '').trim().toLowerCase();
      const planCode = String(body.plan_code || 'pro').trim().toLowerCase();
      const planName = String(body.plan_name || '专业会员').trim();
      const durationDays = Math.max(0, Math.round(Number(body.duration_days) || 0));
      const priceCents = Math.max(0, Math.round(Number(body.price_cents) || 0));
      const count = Math.max(1, Math.min(200, Math.round(Number(body.count) || 1)));
      const prefix = String(body.prefix || appId.slice(0, 3) || 'PRO').toUpperCase();
      const batchNote = String(body.batch_note || '').trim();
      if (!appId) return jsonRes({ ok: false, error: '请选择所属应用' }, 400);

      const records = Array.from({ length: count }, () => ({
        app_id: appId,
        code: randomLicenseCode(prefix),
        plan_code: planCode,
        plan_name: planName,
        duration_days: durationDays,
        price_cents: priceCents,
        batch_note: batchNote,
        status: 'unused',
      }));
      const res = await sbFetch('app_license_keys', { method: 'POST', body: records });
      if (!res.ok) return jsonRes({ ok: false, error: '生成卡密失败' }, 500);
      const created = Array.isArray(res.data) ? res.data : [];
      await writeAudit(adminEmail, 'license.generate', appId, `${count}张`, `批量生成 ${count} 张「${planName}」卡密 (${batchNote || '无备注'})`);
      return jsonRes({ ok: true, licenses: created });
    }

    if (route.startsWith('admin/licenses/') && method === 'PATCH') {
      const id = decodeURIComponent(route.slice('admin/licenses/'.length));
      const status = body.status === 'unused' ? 'unused' : 'revoked';
      const res = await sbFetch(`app_license_keys?id=eq.${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: { status },
      });
      if (!res.ok) return jsonRes({ ok: false, error: '更新卡密状态失败' }, 500);
      await writeAudit(adminEmail, 'license.status', '', id, status === 'revoked' ? '作废卡密' : '恢复卡密为可用');
      return jsonRes({ ok: true, license: Array.isArray(res.data) ? res.data[0] : null });
    }

    if (route.startsWith('admin/licenses/') && method === 'DELETE') {
      const id = decodeURIComponent(route.slice('admin/licenses/'.length));
      const res = await sbFetch(`app_license_keys?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) return jsonRes({ ok: false, error: '删除卡密失败' }, 500);
      await writeAudit(adminEmail, 'license.delete', '', id, '删除卡密记录');
      return jsonRes({ ok: true });
    }

    if (route === 'admin/orders' && method === 'GET') {
      const appFilter = (url.searchParams.get('app_id') || 'all').trim().toLowerCase();
      const q = (url.searchParams.get('q') || '').trim().toLowerCase();
      let query = 'app_orders?order=created_at.desc&limit=500';
      if (appFilter !== 'all') query += `&app_id=eq.${encodeURIComponent(appFilter)}`;
      const res = await sbFetch(query);
      let rows = Array.isArray(res.data) ? res.data : [];
      if (q) {
        rows = rows.filter(
          (o: any) =>
            String(o.order_no || '').toLowerCase().includes(q) ||
            String(o.user_email || '').toLowerCase().includes(q) ||
            String(o.license_code || '').toLowerCase().includes(q)
        );
      }
      return jsonRes({ ok: true, orders: rows });
    }

    if (route === 'admin/orders' && method === 'POST') {
      const appId = String(body.app_id || '').trim().toLowerCase();
      const userEmail = String(body.user_email || '').trim().toLowerCase();
      const planCode = String(body.plan_code || 'pro').trim().toLowerCase();
      const planName = String(body.plan_name || '人工开通会员').trim();
      const amountCents = Math.max(0, Math.round(Number(body.amount_cents) || 0));
      const channel = String(body.channel || 'manual_grant').trim();
      const note = String(body.note || '').trim();
      const grantDays = Math.max(0, Math.round(Number(body.grant_days) || 0));
      if (!appId || !isValidEmail(userEmail)) {
        return jsonRes({ ok: false, error: '请填写所属应用和有效用户邮箱' }, 400);
      }
      const res = await sbFetch('app_orders', {
        method: 'POST',
        body: {
          order_no: makeOrderNo(),
          app_id: appId,
          user_email: userEmail,
          plan_code: planCode,
          plan_name: planName,
          amount_cents: amountCents,
          currency: 'CNY',
          channel,
          status: 'paid',
          note,
        },
      });
      if (!res.ok) return jsonRes({ ok: false, error: '录单失败' }, 500);
      if (body.upgrade_user !== false) {
        const uRes = await sbFetch(`app_users?app_id=eq.${encodeURIComponent(appId)}&email=eq.${encodeURIComponent(userEmail)}&limit=1`);
        const u = Array.isArray(uRes.data) ? uRes.data[0] : null;
        if (u) {
          const nextTier = grantDays === 0 ? 'lifetime' : planCode;
          const nextExp =
            grantDays === 0
              ? null
              : new Date(
                  Math.max(Date.now(), u.membership_expires_at ? new Date(u.membership_expires_at).getTime() : 0) +
                    grantDays * 86400_000
                ).toISOString();
          await sbFetch(`app_users?id=eq.${u.id}`, {
            method: 'PATCH',
            body: { membership_tier: nextTier, membership_expires_at: nextExp },
          });
        }
      }
      await writeAudit(adminEmail, 'order.create', appId, userEmail, `录入订单 ¥${(amountCents / 100).toFixed(2)} (${planName})`);
      return jsonRes({ ok: true, order: Array.isArray(res.data) ? res.data[0] : res.data });
    }

    if (route.startsWith('admin/orders/') && method === 'PATCH') {
      const id = decodeURIComponent(route.slice('admin/orders/'.length));
      const status = body.status === 'refunded' ? 'refunded' : 'paid';
      const res = await sbFetch(`app_orders?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: { status } });
      if (!res.ok) return jsonRes({ ok: false, error: '更新订单状态失败' }, 500);
      await writeAudit(adminEmail, 'order.status', '', id, `订单状态改为 ${status}`);
      return jsonRes({ ok: true });
    }

    if (route === 'admin/otps' && method === 'GET') {
      const appFilter = (url.searchParams.get('app_id') || 'all').trim().toLowerCase();
      const limit = Math.max(10, Math.min(200, Number(url.searchParams.get('limit')) || 80));
      let query = `app_otps?select=id,app_id,email,purpose,attempts,expires_at,created_at&order=created_at.desc&limit=${limit}`;
      if (appFilter !== 'all') query += `&app_id=eq.${encodeURIComponent(appFilter)}`;
      const res = await sbFetch(query);
      return jsonRes({ ok: true, otps: Array.isArray(res.data) ? res.data : [] });
    }

    if (route === 'admin/otps/expired' && method === 'DELETE') {
      const nowIso = new Date().toISOString();
      await sbFetch(`app_otps?expires_at=lt.${encodeURIComponent(nowIso)}`, { method: 'DELETE' });
      await writeAudit(adminEmail, 'otp.cleanup', '', 'expired', '清理全部过期验证码记录');
      return jsonRes({ ok: true, message: '已清理过期验证码记录' });
    }

    if (route === 'admin/telemetry' && method === 'GET') {
      const appFilter = (url.searchParams.get('app_id') || 'all').trim().toLowerCase();
      const eventFilter = (url.searchParams.get('event') || 'all').trim().toLowerCase();
      const limit = Math.max(10, Math.min(300, Number(url.searchParams.get('limit')) || 100));
      let query = `app_telemetry?select=id,app_id,install_id,event_name,platform,app_version,user_email,created_at&order=created_at.desc&limit=${limit}`;
      if (appFilter !== 'all') query += `&app_id=eq.${encodeURIComponent(appFilter)}`;
      if (eventFilter !== 'all') query += `&event_name=eq.${encodeURIComponent(eventFilter)}`;
      const res = await sbFetch(query);
      return jsonRes({ ok: true, events: Array.isArray(res.data) ? res.data : [] });
    }

    if (route === 'admin/audit-logs' && method === 'GET') {
      const limit = Math.max(10, Math.min(200, Number(url.searchParams.get('limit')) || 80));
      const res = await sbFetch(`admin_audit_logs?order=created_at.desc&limit=${limit}`);
      return jsonRes({ ok: true, logs: Array.isArray(res.data) ? res.data : [] });
    }

    if (route === 'admin/apps' && method === 'POST') {
      const appId = String(body.app_id || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
      const appName = String(body.app_name || '').trim();
      if (!appId || appId.length < 2 || !appName) {
        return jsonRes({ ok: false, error: '应用 ID（仅限英文数字）与应用名称不能为空' }, 400);
      }
      const res = await sbFetch('app_configs', {
        method: 'POST',
        body: {
          app_id: appId,
          app_name: appName,
          brand_subtitle: String(body.brand_subtitle || ''),
          app_icon_url: String(body.app_icon_url || ''),
          github_repo: String(body.github_repo || ''),
          billing_enabled: Boolean(body.billing_enabled),
          sender_name: String(body.sender_name || `${appName} 安全验证`),
          signup_subject: `[${appName}] 你的邮箱验证码：{{CODE}}`,
          reset_subject: `[${appName}] 重置密码验证码：{{CODE}}`,
          latest_version: String(body.latest_version || '1.0.0'),
          community_title: String(body.community_title || `${appName} 交流社群`),
          community_slogan: String(body.community_slogan || '开源免费 · 共同进步'),
        },
      });
      if (!res.ok) return jsonRes({ ok: false, error: '创建失败，该应用 ID 可能已存在' }, 409);
      await writeAudit(adminEmail, 'app.create', appId, appName, `新增接入软件 ${appId}`);
      return jsonRes({ ok: true, app: Array.isArray(res.data) ? res.data[0] : res.data });
    }

    if (route.startsWith('admin/apps/') && method === 'PUT') {
      const appId = decodeURIComponent(route.slice('admin/apps/'.length));
      const allowed = [
        'app_name', 'brand_subtitle', 'app_icon_url', 'github_repo',
        'billing_enabled', 'billing_currency',
        'sender_name', 'sender_email',
        'signup_subject', 'signup_html', 'reset_subject', 'reset_html',
        'otp_cooldown_sec', 'otp_hourly_limit', 'turnstile_enabled', 'allow_disposable_email',
        'latest_version', 'win_download_url', 'mac_download_url', 'release_notes',
        'community_title', 'community_slogan', 'community_qr_url',
        'announcement_enabled', 'announcement_title', 'announcement_body',
      ];
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      for (const k of allowed) {
        if (k in body) patch[k] = body[k];
      }
      if (typeof body.resend_api_key === 'string' && body.resend_api_key.trim()) {
        patch.resend_api_key = body.resend_api_key.trim();
      }
      const res = await sbFetch(`app_configs?app_id=eq.${encodeURIComponent(appId)}`, {
        method: 'PATCH',
        body: patch,
      });
      if (!res.ok) return jsonRes({ ok: false, error: '保存配置失败' }, 500);
      await writeAudit(adminEmail, 'app.update', appId, appId, `更新配置 (${Object.keys(patch).filter((k) => k !== 'updated_at').slice(0, 5).join(', ')})`);
      return jsonRes({ ok: true, app: Array.isArray(res.data) ? res.data[0] : null });
    }

    if (route.startsWith('admin/apps/') && method === 'DELETE') {
      const appId = decodeURIComponent(route.slice('admin/apps/'.length));
      if (appId === 'cleankeeper') {
        return jsonRes({ ok: false, error: '主应用 cleankeeper 不可删除' }, 400);
      }
      const res = await sbFetch(`app_configs?app_id=eq.${encodeURIComponent(appId)}`, { method: 'DELETE' });
      if (!res.ok) return jsonRes({ ok: false, error: '删除应用失败' }, 500);
      await writeAudit(adminEmail, 'app.delete', appId, appId, `删除应用 ${appId}`);
      return jsonRes({ ok: true });
    }

    if (route === 'admin/test-email' && method === 'POST') {
      const appId = String(body.app_id || '').trim().toLowerCase();
      const toEmail = String(body.to_email || '').trim().toLowerCase();
      const purpose = body.purpose === 'reset' ? 'reset' : 'signup';
      if (!isValidEmail(toEmail)) return jsonRes({ ok: false, error: '请输入有效的测试收件邮箱' }, 400);
      const appCfg = await loadAppConfig(appId);
      if (!appCfg) return jsonRes({ ok: false, error: '未找到该应用' }, 404);
      const res = await sendBrandedEmail(settings, appCfg, toEmail, purpose, '849206', {
        subject: typeof body.preview_subject === 'string' ? body.preview_subject : undefined,
        html: typeof body.preview_html === 'string' ? body.preview_html : undefined,
      });
      if (res.ok) {
        await writeAudit(adminEmail, 'email.test', appId, toEmail, `发送测试邮件 (${purpose})`);
      }
      return jsonRes(res, res.ok ? 200 : 502);
    }
  }

  return jsonRes({ ok: false, error: 'Not Found' }, 404);
});
