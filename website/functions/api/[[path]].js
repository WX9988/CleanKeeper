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

function jsonRes(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    },
  });
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 160;
}

function isDisposableEmail(email) {
  const domain = (email.split('@')[1] || '').toLowerCase();
  if (!domain) return true;
  if (DISPOSABLE_DOMAINS.has(domain)) return true;
  for (const d of DISPOSABLE_DOMAINS) {
    if (domain.endsWith('.' + d)) return true;
  }
  return false;
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function randomHex(len = 16) {
  const buf = new Uint8Array(len);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

function randomOtp6() {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(100000 + (buf[0] % 900000));
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(hash));
}

async function pbkdf2Hash(password, salt) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: enc.encode(salt), iterations: 100000, hash: 'SHA-256' },
    key,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

function timingSafeEq(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function signAdminJwt(email, secret) {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).replace(/=+$/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  const payload = btoa(
    JSON.stringify({ email: email.toLowerCase(), exp: Math.floor(Date.now() / 1000) + 86400 * 7 })
  ).replace(/=+$/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(header + '.' + payload));
  const sig = btoa(String.fromCharCode(...new Uint8Array(sigBuf))).replace(/=+$/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  return header + '.' + payload + '.' + sig;
}

async function verifyAdminJwt(token, secret) {
  if (!token || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(parts[0] + '.' + parts[1]));
    const expected = btoa(String.fromCharCode(...new Uint8Array(sigBuf))).replace(/=+$/g, '').replace(/\+/g, '-').replace(/\//g, '_');
    if (!timingSafeEq(expected, parts[2])) return null;
    const payloadJson = atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'));
    const payload = JSON.parse(payloadJson);
    if (!payload.email || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload.email;
  } catch {
    return null;
  }
}

async function sbFetch(env, pathWithQuery, options = {}) {
  const base = (env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = env.SUPABASE_SERVICE_ROLE_KEY || '';
  const res = await fetch(`${base}/rest/v1/${pathWithQuery}`, {
    method: options.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      apikey: key,
      Authorization: `Bearer ${key}`,
      Prefer: options.prefer || 'return=representation',
      ...(options.headers || {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { ok: res.ok, status: res.status, data };
}

async function verifyHumanCaptcha(env, appCfg, token, remoteIp) {
  if (!token || !token.trim()) return false;
  if (token.startsWith('pow:')) {
    const parts = token.split(':');
    if (parts.length !== 4) return false;
    const computed = await sha256Hex(`${parts[1]}:${parts[2]}`);
    if (computed !== parts[3] || !computed.startsWith('000')) return false;
    return !(appCfg.turnstile_enabled && env.TURNSTILE_SECRET_KEY);
  }
  if (!env.TURNSTILE_SECRET_KEY) return token.length >= 16;
  const form = new URLSearchParams();
  form.set('secret', env.TURNSTILE_SECRET_KEY);
  form.set('response', token);
  if (remoteIp) form.set('remoteip', remoteIp);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: form,
  });
  const out = await res.json();
  return Boolean(out && out.success);
}

function buildDefaultEmailHtml(appCfg, purpose, code) {
  const isReset = purpose === 'reset';
  const accent = isReset
    ? 'linear-gradient(90deg,#4285F4 0%,#FF9500 55%,#EA4335 100%)'
    : 'linear-gradient(90deg,#4285F4 0%,#34C759 35%,#FBBC05 70%,#EA4335 100%)';
  const dotColor = isReset ? '#4285F4' : '#34C759';
  const title = isReset ? '重置你的登录密码' : '验证你的电子邮箱';
  const intro = isReset
    ? `我们收到了你在 ${appCfg.app_name} 的密码重置请求。请在客户端输入下方 6 位验证码并设置新密码：`
    : `欢迎使用 ${appCfg.app_name}。请在客户端输入下方 6 位数字验证码以完成账号注册：`;
  const noteBg = isReset ? '#FFF7ED' : '#F0FDF4';
  const noteBorder = isReset ? '#FFEDD5' : '#DCFCE7';
  const noteColor = isReset ? '#9A3412' : '#166534';
  const noteText = isReset
    ? '安全提醒：验证码 <strong>10 分钟内有效</strong>。如非本人操作，请勿向任何人泄露，原密码保持不变。'
    : '此验证码 <strong>10 分钟内有效</strong>，请勿转发给他人。如非本人操作请直接忽略本邮件。';
  const slogan = appCfg.community_slogan || '开源免费 · 一起迈向无限可能的 AI 时代';

  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8" /></head>
<body style="margin:0;padding:0;background-color:#F5F5F7;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','PingFang SC','Microsoft YaHei',sans-serif;color:#1D1D1F;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F5F5F7;padding:40px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:480px;background-color:#FFFFFF;border-radius:20px;border:1px solid #E8E8ED;overflow:hidden;box-shadow:0 8px 30px rgba(0,0,0,0.04);">
        <tr><td style="height:4px;background:${accent};font-size:0;line-height:0;">&nbsp;</td></tr>
        <tr><td style="padding:36px 36px 28px 36px;">
          <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:24px;">
            <tr>
              <td style="width:36px;height:36px;border-radius:10px;background-color:#F5F5F7;border:1px solid #E8E8ED;text-align:center;vertical-align:middle;">
                <span style="display:inline-block;width:12px;height:12px;border-radius:999px;background-color:${dotColor};vertical-align:middle;"></span>
              </td>
              <td style="padding-left:12px;">
                <div style="font-size:16px;font-weight:700;color:#1D1D1F;line-height:1.2;">${appCfg.app_name}</div>
                <div style="font-size:11px;color:#86868B;margin-top:2px;">${appCfg.brand_subtitle || '邮箱安全验证'}</div>
              </td>
            </tr>
          </table>
          <h1 style="margin:0 0 10px 0;font-size:21px;font-weight:600;color:#1D1D1F;">${title}</h1>
          <p style="margin:0 0 24px 0;font-size:14px;line-height:1.65;color:#515154;">${intro}</p>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:22px;">
            <tr><td align="center" style="background-color:#F5F5F7;border:1px solid #E8E8ED;border-radius:14px;padding:22px 16px;">
              <div style="font-size:11px;font-weight:600;letter-spacing:0.08em;color:#86868B;margin-bottom:8px;">6 位安全验证码</div>
              <div style="font-family:'SF Mono',Consolas,Menlo,monospace;font-size:34px;font-weight:700;letter-spacing:10px;color:#1D1D1F;padding-left:10px;line-height:1.2;">${code}</div>
            </td></tr>
          </table>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:${noteBg};border:1px solid ${noteBorder};border-radius:12px;">
            <tr><td style="padding:12px 14px;font-size:12.5px;line-height:1.6;color:${noteColor};">${noteText}</td></tr>
          </table>
        </td></tr>
        <tr><td style="background-color:#FAFBFD;border-top:1px solid #ECECF0;padding:18px 36px;text-align:center;">
          <div style="font-size:12px;font-weight:500;color:#515154;">${slogan}</div>
          <div style="font-size:11px;color:#A1A1A6;margin-top:4px;">本邮件由系统自动发送，请勿直接回复</div>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
}

async function sendBrandedEmail(env, appCfg, toEmail, purpose, code) {
  const apiKey = (appCfg.resend_api_key || env.DEFAULT_RESEND_API_KEY || '').trim();
  const fromEmail = (appCfg.sender_email || env.DEFAULT_SENDER_EMAIL || '').trim();
  const fromName = (appCfg.sender_name || appCfg.app_name || 'CleanKeeper').trim();
  if (!apiKey || !fromEmail) {
    return { ok: false, error: '当前应用尚未在管理后台配置发件邮箱或 Resend API Key' };
  }

  const rawSubject =
    purpose === 'reset'
      ? appCfg.reset_subject || `[${appCfg.app_name}] 重置密码验证码：{{CODE}}`
      : appCfg.signup_subject || `[${appCfg.app_name}] 你的邮箱验证码：{{CODE}}`;
  const subject = rawSubject.replace(/\{\{\s*(CODE|\.Token)\s*\}\}/g, code);

  const customHtml = purpose === 'reset' ? appCfg.reset_html : appCfg.signup_html;
  const html =
    customHtml && customHtml.trim()
      ? customHtml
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
    return { ok: false, error: `发信通道返回错误 (${res.status})：${errTxt.slice(0, 140)}` };
  }
  return { ok: true };
}

async function loadAppConfig(env, appId) {
  const id = String(appId || 'cleankeeper').trim().toLowerCase();
  const res = await sbFetch(env, `app_configs?app_id=eq.${encodeURIComponent(id)}&limit=1`);
  if (!res.ok || !Array.isArray(res.data) || res.data.length === 0) return null;
  return res.data[0];
}

async function requireAdmin(request, env) {
  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const secret = env.ADMIN_JWT_SECRET || env.SUPABASE_SERVICE_ROLE_KEY || '';
  const email = await verifyAdminJwt(token, secret);
  if (!email) return null;
  return email;
}

function publicAppConfig(cfg, env) {
  return {
    app_id: cfg.app_id,
    app_name: cfg.app_name,
    brand_subtitle: cfg.brand_subtitle,
    turnstile_enabled: Boolean(cfg.turnstile_enabled),
    turnstile_site_key: env.TURNSTILE_SITE_KEY || '',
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

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return jsonRes({ ok: true }, 200);

  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return jsonRes({ ok: false, error: '服务端尚未绑定 SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 环境变量' }, 503);
  }

  const url = new URL(request.url);
  const route = url.pathname.replace(/^\/api\/?/, '').replace(/\/+$/, '');
  const method = request.method.toUpperCase();

  let body = {};
  if (method !== 'GET' && method !== 'HEAD') {
    try {
      body = await request.json();
    } catch {
      body = {};
    }
  }

  if (route === 'app-config' && method === 'GET') {
    const appId = url.searchParams.get('app_id') || 'cleankeeper';
    const cfg = await loadAppConfig(env, appId);
    if (!cfg) return jsonRes({ ok: false, error: '未找到该应用配置' }, 404);
    return jsonRes({ ok: true, config: publicAppConfig(cfg, env) });
  }

  if (route === 'telemetry' && method === 'POST') {
    const appId = String(body.app_id || 'cleankeeper').trim().toLowerCase();
    const installId = String(body.install_id || '').trim();
    const eventName = String(body.event_name || 'app_open').trim();
    if (!installId || !['app_open', 'signup', 'login'].includes(eventName)) {
      return jsonRes({ ok: false, error: 'invalid telemetry payload' }, 400);
    }
    await sbFetch(env, 'app_telemetry', {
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

    const appCfg = await loadAppConfig(env, appId);
    if (!appCfg) return jsonRes({ ok: false, error: '未注册的应用标识' }, 404);
    if (!isValidEmail(email)) return jsonRes({ ok: false, error: '请输入有效的邮箱地址' }, 400);
    if (!appCfg.allow_disposable_email && isDisposableEmail(email)) {
      return jsonRes({ ok: false, error: '暂不支持临时 / 一次性邮箱，请使用常用邮箱' }, 400);
    }

    const remoteIp = request.headers.get('CF-Connecting-IP') || '';
    const humanOk = await verifyHumanCaptcha(env, appCfg, captchaToken, remoteIp);
    if (!humanOk) return jsonRes({ ok: false, error: '人机验证未通过或已过期，请重新验证' }, 400);

    const existingUser = await sbFetch(
      env,
      `app_users?app_id=eq.${encodeURIComponent(appId)}&email=eq.${encodeURIComponent(email)}&select=id&limit=1`
    );
    const userExists = Array.isArray(existingUser.data) && existingUser.data.length > 0;
    if (purpose === 'signup' && userExists) {
      return jsonRes({ ok: false, error: '该邮箱已在此软件注册，请直接切换到「邮箱登录」' }, 409);
    }
    if (purpose === 'reset' && !userExists) {
      return jsonRes({ ok: false, error: '该邮箱尚未注册，请先注册账号' }, 404);
    }

    const oneHourAgo = new Date(Date.now() - 3600_000).toISOString();
    const recentRes = await sbFetch(
      env,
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

    const mailRes = await sendBrandedEmail(env, appCfg, email, purpose, code);
    if (!mailRes.ok) return jsonRes({ ok: false, error: mailRes.error }, 502);

    await sbFetch(env, 'app_otps', {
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
      env,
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
      await sbFetch(env, `app_otps?id=eq.${otp.id}`, {
        method: 'PATCH',
        body: { attempts: (otp.attempts || 0) + 1 },
      });
      return jsonRes({ ok: false, error: '邮箱验证码错误，请核对后重试' }, 400);
    }

    const passSalt = randomHex(16);
    const passHash = await pbkdf2Hash(password, passSalt);
    const createRes = await sbFetch(env, 'app_users', {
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
    if (!createRes.ok) {
      return jsonRes({ ok: false, error: '该邮箱已注册，请直接登录' }, 409);
    }

    await sbFetch(env, `app_otps?app_id=eq.${encodeURIComponent(appId)}&email=eq.${encodeURIComponent(email)}&purpose=eq.signup`, {
      method: 'DELETE',
    });

    if (body.install_id) {
      await sbFetch(env, 'app_telemetry', {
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
        loggedInAt: new Date().toISOString(),
      },
    });
  }

  if (route === 'auth/login' && method === 'POST') {
    const appId = String(body.app_id || 'cleankeeper').trim().toLowerCase();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');

    const userRes = await sbFetch(
      env,
      `app_users?app_id=eq.${encodeURIComponent(appId)}&email=eq.${encodeURIComponent(email)}&limit=1`
    );
    const user = Array.isArray(userRes.data) ? userRes.data[0] : null;
    if (!user) return jsonRes({ ok: false, error: '邮箱或密码错误' }, 401);

    const computed = await pbkdf2Hash(password, user.password_salt);
    if (!timingSafeEq(computed, user.password_hash)) {
      return jsonRes({ ok: false, error: '邮箱或密码错误' }, 401);
    }

    await sbFetch(env, `app_users?id=eq.${user.id}`, {
      method: 'PATCH',
      body: { last_login_at: new Date().toISOString() },
    });

    if (body.install_id) {
      await sbFetch(env, 'app_telemetry', {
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

    return jsonRes({
      ok: true,
      session: {
        email: user.email,
        displayName: user.display_name || user.email.split('@')[0],
        avatarId: user.avatar_id || 'dario',
        isGuest: false,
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
      env,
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
      await sbFetch(env, `app_otps?id=eq.${otp.id}`, {
        method: 'PATCH',
        body: { attempts: (otp.attempts || 0) + 1 },
      });
      return jsonRes({ ok: false, error: '重置验证码错误，请核对后重试' }, 400);
    }

    const passSalt = randomHex(16);
    const passHash = await pbkdf2Hash(newPassword, passSalt);
    const updRes = await sbFetch(
      env,
      `app_users?app_id=eq.${encodeURIComponent(appId)}&email=eq.${encodeURIComponent(email)}`,
      {
        method: 'PATCH',
        body: { password_salt: passSalt, password_hash: passHash, last_login_at: new Date().toISOString() },
      }
    );
    const updatedUser = Array.isArray(updRes.data) ? updRes.data[0] : null;
    if (!updatedUser) return jsonRes({ ok: false, error: '未找到该账号' }, 404);

    await sbFetch(env, `app_otps?app_id=eq.${encodeURIComponent(appId)}&email=eq.${encodeURIComponent(email)}&purpose=eq.reset`, {
      method: 'DELETE',
    });

    return jsonRes({
      ok: true,
      session: {
        email: updatedUser.email,
        displayName: updatedUser.display_name || updatedUser.email.split('@')[0],
        avatarId: updatedUser.avatar_id || 'dario',
        isGuest: false,
        loggedInAt: new Date().toISOString(),
      },
    });
  }

  if (route === 'admin/login' && method === 'POST') {
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const configuredEmail = String(env.ADMIN_EMAIL || '').trim().toLowerCase();
    const configuredPass = String(env.ADMIN_PASSWORD || '');

    if (!configuredPass) {
      return jsonRes({ ok: false, error: '尚未在 Cloudflare 环境变量中设置 ADMIN_EMAIL 与 ADMIN_PASSWORD' }, 503);
    }
    if ((configuredEmail && email !== configuredEmail) || !timingSafeEq(password, configuredPass)) {
      return jsonRes({ ok: false, error: '管理员邮箱或密码错误' }, 401);
    }

    const secret = env.ADMIN_JWT_SECRET || env.SUPABASE_SERVICE_ROLE_KEY;
    const token = await signAdminJwt(email || configuredEmail || 'admin', secret);
    return jsonRes({ ok: true, token, email: email || configuredEmail });
  }

  if (route.startsWith('admin/')) {
    const adminEmail = await requireAdmin(request, env);
    if (!adminEmail) return jsonRes({ ok: false, error: '管理员登录已失效，请重新登录' }, 401);

    if (route === 'admin/dashboard' && method === 'GET') {
      const appFilter = (url.searchParams.get('app_id') || 'all').trim().toLowerCase();
      const days = Math.max(1, Math.min(90, Number(url.searchParams.get('days')) || 14));
      const sinceIso = new Date(Date.now() - days * 86400_000).toISOString();

      const [appsRes, usersRes, eventsRes] = await Promise.all([
        sbFetch(env, 'app_configs?order=created_at.asc'),
        sbFetch(
          env,
          `app_users?select=id,app_id,email,display_name,created_at,last_login_at${
            appFilter !== 'all' ? `&app_id=eq.${encodeURIComponent(appFilter)}` : ''
          }&order=created_at.desc&limit=5000`
        ),
        sbFetch(
          env,
          `app_telemetry?select=app_id,install_id,event_name,platform,app_version,user_email,created_at&created_at=gte.${encodeURIComponent(
            sinceIso
          )}${appFilter !== 'all' ? `&app_id=eq.${encodeURIComponent(appFilter)}` : ''}&order=created_at.desc&limit=10000`
        ),
      ]);

      const apps = (Array.isArray(appsRes.data) ? appsRes.data : []).map((a) => ({
        ...a,
        resend_api_key_masked: a.resend_api_key ? '已独立配置 (***' + a.resend_api_key.slice(-4) + ')' : '',
        resend_api_key: '',
      }));
      const users = Array.isArray(usersRes.data) ? usersRes.data : [];
      const events = Array.isArray(eventsRes.data) ? eventsRes.data : [];

      const now = Date.now();
      const todayStr = new Date().toISOString().slice(0, 10);
      const dauSet = new Set();
      const wauSet = new Set();
      const totalInstallSet = new Set();
      let opens7d = 0;
      const platformMap = new Map();
      const versionMap = new Map();

      for (const ev of events) {
        const ts = new Date(ev.created_at).getTime();
        totalInstallSet.add(ev.install_id);
        if (now - ts <= 86400_000) dauSet.add(ev.install_id);
        if (now - ts <= 7 * 86400_000) {
          wauSet.add(ev.install_id);
          if (ev.event_name === 'app_open') opens7d += 1;
        }
        if (!platformMap.has(ev.platform)) platformMap.set(ev.platform, new Set());
        platformMap.get(ev.platform).add(ev.install_id);
        if (!versionMap.has(ev.app_version)) versionMap.set(ev.app_version, new Set());
        versionMap.get(ev.app_version).add(ev.install_id);
      }

      const dailyTrend = [];
      for (let i = days - 1; i >= 0; i--) {
        const day = new Date(now - i * 86400_000).toISOString().slice(0, 10);
        const dayDau = new Set();
        let dayOpens = 0;
        for (const ev of events) {
          if (String(ev.created_at).slice(0, 10) === day) {
            dayDau.add(ev.install_id);
            if (ev.event_name === 'app_open') dayOpens += 1;
          }
        }
        const daySignups = users.filter((u) => String(u.created_at).slice(0, 10) === day).length;
        dailyTrend.push({ day, dau: dayDau.size, signups: daySignups, opens: dayOpens });
      }

      return jsonRes({
        ok: true,
        filter_app_id: appFilter,
        summary: {
          total_users: users.length,
          today_signups: users.filter((u) => String(u.created_at).slice(0, 10) === todayStr).length,
          dau_24h: dauSet.size,
          wau_7d: wauSet.size,
          total_installs: totalInstallSet.size,
          opens_7d: opens7d,
        },
        apps,
        daily_trend: dailyTrend,
        platforms: Array.from(platformMap.entries())
          .map(([platform, s]) => ({ platform, count: s.size }))
          .sort((a, b) => b.count - a.count),
        versions: Array.from(versionMap.entries())
          .map(([app_version, s]) => ({ app_version, count: s.size }))
          .sort((a, b) => b.count - a.count),
        recent_users: users.slice(0, 25),
        recent_events: events.slice(0, 30),
      });
    }

    if (route === 'admin/apps' && method === 'POST') {
      const appId = String(body.app_id || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
      const appName = String(body.app_name || '').trim();
      if (!appId || appId.length < 2 || !appName) {
        return jsonRes({ ok: false, error: '应用 ID（仅限英文数字）与应用名称不能为空' }, 400);
      }
      const res = await sbFetch(env, 'app_configs', {
        method: 'POST',
        body: {
          app_id: appId,
          app_name: appName,
          brand_subtitle: String(body.brand_subtitle || ''),
          sender_name: String(body.sender_name || `${appName} 安全验证`),
          signup_subject: `[${appName}] 你的邮箱验证码：{{CODE}}`,
          reset_subject: `[${appName}] 重置密码验证码：{{CODE}}`,
          latest_version: String(body.latest_version || '1.0.0'),
          community_title: String(body.community_title || `${appName} 交流社群`),
          community_slogan: String(body.community_slogan || '开源免费 · 共同进步'),
        },
      });
      if (!res.ok) return jsonRes({ ok: false, error: '创建失败，该应用 ID 可能已存在' }, 409);
      return jsonRes({ ok: true, app: Array.isArray(res.data) ? res.data[0] : res.data });
    }

    if (route.startsWith('admin/apps/') && method === 'PUT') {
      const appId = decodeURIComponent(route.slice('admin/apps/'.length));
      const allowed = [
        'app_name', 'brand_subtitle', 'sender_name', 'sender_email',
        'signup_subject', 'signup_html', 'reset_subject', 'reset_html',
        'otp_cooldown_sec', 'otp_hourly_limit', 'turnstile_enabled', 'allow_disposable_email',
        'latest_version', 'win_download_url', 'mac_download_url', 'release_notes',
        'community_title', 'community_slogan', 'community_qr_url',
        'announcement_enabled', 'announcement_title', 'announcement_body',
      ];
      const patch = { updated_at: new Date().toISOString() };
      for (const k of allowed) {
        if (k in body) patch[k] = body[k];
      }
      if (typeof body.resend_api_key === 'string' && body.resend_api_key.trim()) {
        patch.resend_api_key = body.resend_api_key.trim();
      }
      const res = await sbFetch(env, `app_configs?app_id=eq.${encodeURIComponent(appId)}`, {
        method: 'PATCH',
        body: patch,
      });
      if (!res.ok) return jsonRes({ ok: false, error: '保存配置失败' }, 500);
      return jsonRes({ ok: true, app: Array.isArray(res.data) ? res.data[0] : null });
    }

    if (route === 'admin/test-email' && method === 'POST') {
      const appId = String(body.app_id || '').trim().toLowerCase();
      const toEmail = String(body.to_email || '').trim().toLowerCase();
      if (!isValidEmail(toEmail)) return jsonRes({ ok: false, error: '请输入有效的测试收件邮箱' }, 400);
      const appCfg = await loadAppConfig(env, appId);
      if (!appCfg) return jsonRes({ ok: false, error: '未找到该应用' }, 404);
      const res = await sendBrandedEmail(env, appCfg, toEmail, 'signup', '849206');
      return jsonRes(res, res.ok ? 200 : 502);
    }
  }

  return jsonRes({ ok: false, error: 'Not Found' }, 404);
}
