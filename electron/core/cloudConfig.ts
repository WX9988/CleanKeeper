import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { pathToFileURL } from 'url';
import { app } from 'electron';
import {
  AuthClientConfig,
  AuthResult,
  FeedbackCategory,
  FeedbackDiagnosticsSummary,
  FeedbackSubmitResult,
  RemoteAppConfig,
  SendOtpResult,
  UserSession,
} from '../types';

interface BundledCloudConfig {
  appId?: string;
  hubUrl?: string;
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  turnstileSiteKey?: string;
  turnstileVerifyUrl?: string;
}

function loadBundledCloudConfig(): BundledCloudConfig {
  const candidates = [
    path.join(__dirname, '../../assets/cloud-config.json'),
    path.join(process.resourcesPath || '', 'assets/cloud-config.json'),
  ];
  for (const file of candidates) {
    try {
      if (file && fs.existsSync(file)) {
        return JSON.parse(fs.readFileSync(file, 'utf-8')) as BundledCloudConfig;
      }
    } catch {
    }
  }
  return {};
}

const bundled = loadBundledCloudConfig();

export const CLOUD_CONFIG = {
  appId: process.env.CLEANKEEPER_APP_ID || bundled.appId || 'cleankeeper',
  hubUrl: (process.env.CLEANKEEPER_HUB_URL || bundled.hubUrl || '').replace(/\/+$/, ''),
  supabaseUrl: (process.env.CLEANKEEPER_SUPABASE_URL || bundled.supabaseUrl || '').replace(/\/+$/, ''),
  supabaseAnonKey: process.env.CLEANKEEPER_SUPABASE_ANON_KEY || bundled.supabaseAnonKey || '',
  turnstileSiteKey: process.env.CLEANKEEPER_TURNSTILE_SITE_KEY || bundled.turnstileSiteKey || '',
  turnstileVerifyUrl:
    process.env.CLEANKEEPER_TURNSTILE_VERIFY_URL || bundled.turnstileVerifyUrl || '',
};

let cachedRemoteConfig: RemoteAppConfig | null = null;
let cachedTurnstileSiteKey = '';

export function isHubConfigured(): boolean {
  return Boolean(CLOUD_CONFIG.hubUrl.trim());
}

export function isCloudAuthConfigured(): boolean {
  return (
    isHubConfigured() ||
    Boolean(CLOUD_CONFIG.supabaseUrl.trim() && CLOUD_CONFIG.supabaseAnonKey.trim())
  );
}

export function getAuthClientConfig(): AuthClientConfig {
  const siteKey = cachedTurnstileSiteKey || CLOUD_CONFIG.turnstileSiteKey.trim();
  const verifyUrl =
    CLOUD_CONFIG.turnstileVerifyUrl.trim() ||
    (CLOUD_CONFIG.hubUrl ? `${CLOUD_CONFIG.hubUrl}/verify/` : '');
  const verifyPreloadPath = path.join(__dirname, '../verifyPreload.js');
  return {
    cloudEnabled: isCloudAuthConfigured(),
    turnstileSiteKey: siteKey,
    turnstileVerifyUrl: verifyUrl,
    verifyPreloadUrl: fs.existsSync(verifyPreloadPath) ? pathToFileURL(verifyPreloadPath).href : undefined,
  };
}

function getAnonymousInstallId(): string {
  const idFile = path.join(app.getPath('userData'), 'install-id.txt');
  try {
    if (fs.existsSync(idFile)) {
      const existing = fs.readFileSync(idFile, 'utf-8').trim();
      if (existing) return existing;
    }
    const created = crypto.randomUUID();
    fs.mkdirSync(path.dirname(idFile), { recursive: true });
    fs.writeFileSync(idFile, created, 'utf-8');
    return created;
  } catch {
    return crypto.createHash('sha256').update(os.hostname()).digest('hex').slice(0, 24);
  }
}

async function hubRequest<T = Record<string, any>>(
  endpoint: string,
  body?: Record<string, unknown>,
  method: 'GET' | 'POST' | 'PATCH' = 'POST',
  bearerToken?: string
): Promise<{ ok: boolean; status: number; data: T }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (bearerToken) headers.Authorization = `Bearer ${bearerToken}`;
    const res = await fetch(`${CLOUD_CONFIG.hubUrl}${endpoint}`, {
      method,
      signal: controller.signal,
      headers,
      body: method === 'GET' ? undefined : JSON.stringify(body || {}),
    });
    const text = await res.text();
    let data: any = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: text };
    }
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: '网络超时，请检查网络连接后重试' } as T };
  } finally {
    clearTimeout(timer);
  }
}

async function supabaseRequest<T = Record<string, any>>(
  endpoint: string,
  body: Record<string, unknown>,
  accessToken?: string,
  method: 'POST' | 'PUT' = 'POST'
): Promise<{ ok: boolean; status: number; data: T }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(`${CLOUD_CONFIG.supabaseUrl}${endpoint}`, {
      method,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        apikey: CLOUD_CONFIG.supabaseAnonKey,
        Authorization: `Bearer ${accessToken || CLOUD_CONFIG.supabaseAnonKey}`,
      },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let data: any = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { message: text };
    }
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { msg: '网络超时，请检查网络连接后重试' } as T };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchRemoteAppConfig(forceRefresh = false): Promise<RemoteAppConfig | null> {
  if (!isHubConfigured()) return null;
  if (cachedRemoteConfig && !forceRefresh) return cachedRemoteConfig;

  const res = await hubRequest<{ ok?: boolean; config?: Record<string, any> }>(
    `/api/app-config?app_id=${encodeURIComponent(CLOUD_CONFIG.appId)}`,
    undefined,
    'GET'
  );
  if (!res.ok || !res.data?.ok || !res.data.config) return cachedRemoteConfig;

  const c = res.data.config;
  if (typeof c.turnstile_site_key === 'string' && c.turnstile_site_key.trim()) {
    cachedTurnstileSiteKey = c.turnstile_site_key.trim();
  }
  const rawQr = String(c.community_qr_url || '').trim();
  const resolvedQr =
    rawQr && rawQr.startsWith('/') ? `${CLOUD_CONFIG.hubUrl}${rawQr}` : rawQr;

  cachedRemoteConfig = {
    appId: String(c.app_id || CLOUD_CONFIG.appId),
    appName: typeof c.app_name === 'string' ? c.app_name : undefined,
    billingEnabled: Boolean(c.billing_enabled),
    turnstileEnabled: Boolean(c.turnstile_enabled),
    otpCooldownSec: Number(c.otp_cooldown_sec) || 60,
    otpTtlSec: Number(c.otp_ttl_sec) || 600,
    latestVersion: String(c.latest_version || '1.0.0'),
    winDownloadUrl: String(c.win_download_url || ''),
    macDownloadUrl: String(c.mac_download_url || ''),
    releaseNotes: String(c.release_notes || ''),
    communityTitle: String(c.community_title || ''),
    communitySlogan: String(c.community_slogan || ''),
    communityQrUrl: resolvedQr,
    announcementEnabled: Boolean(c.announcement_enabled),
    announcementTitle: String(c.announcement_title || ''),
    announcementBody: String(c.announcement_body || ''),
  };
  return cachedRemoteConfig;
}

export async function cloudSendSignupOtp(
  email: string,
  password: string,
  displayName: string,
  avatarId: string,
  captchaToken: string
): Promise<SendOtpResult> {
  if (isHubConfigured()) {
    const res = await hubRequest('/api/auth/send-otp', {
      app_id: CLOUD_CONFIG.appId,
      email,
      purpose: 'signup',
      captcha_token: captchaToken,
    });
    if (!res.ok || !res.data?.ok) {
      const outcome =
        res.data?.outcome === 'unknown' || res.data?.outcome === 'rejected'
          ? res.data.outcome
          : undefined;
      const retryAfter =
        typeof res.data?.retryAfter === 'number' && Number.isFinite(res.data.retryAfter)
          ? res.data.retryAfter
          : undefined;
      return {
        ok: false,
        outcome,
        retryAfter,
        error: String(res.data?.error || '验证码发送失败，请稍后重试'),
      };
    }
    return {
      ok: true,
      mode: 'cloud',
      cooldownSec: Number(res.data.cooldownSec) || 60,
      message: String(res.data.message || '6 位验证码已发送至你的邮箱，请查收'),
    };
  }

  const payload: Record<string, unknown> = {
    email,
    password,
    data: {
      display_name: displayName,
      avatar_id: avatarId,
      source_app: CLOUD_CONFIG.appId,
      platform: process.platform,
      app_version: app.getVersion() || '1.0.0',
    },
  };
  if (captchaToken && !captchaToken.startsWith('pow:')) {
    payload.gotrue_meta_security = { captcha_token: captchaToken };
  }

  const res = await supabaseRequest('/auth/v1/signup', payload);
  if (!res.ok) {
    const msg = String(res.data?.msg || res.data?.error_description || res.data?.message || '');
    if (/already registered|already exists/i.test(msg)) {
      return { ok: false, error: '该邮箱已注册，请直接切换到「邮箱登录」' };
    }
    if (/captcha/i.test(msg)) {
      return { ok: false, error: '人机验证已过期或未通过，请重新验证' };
    }
    if (/rate limit|too many/i.test(msg)) {
      return { ok: false, error: '发送过于频繁，请稍后再试' };
    }
    return { ok: false, error: msg || '验证码发送失败，请稍后重试' };
  }

  return {
    ok: true,
    mode: 'cloud',
    cooldownSec: 60,
    message: '6 位验证码已发送至你的邮箱，请查收（含垃圾邮件箱）',
  };
}

export async function cloudVerifySignupOtp(
  email: string,
  code: string,
  fallbackDisplayName: string,
  fallbackAvatarId: string,
  password?: string
): Promise<AuthResult> {
  if (isHubConfigured()) {
    const res = await hubRequest('/api/auth/register', {
      app_id: CLOUD_CONFIG.appId,
      email,
      password: password || '',
      code,
      display_name: fallbackDisplayName,
      avatar_id: fallbackAvatarId,
      install_id: getAnonymousInstallId(),
      platform: process.platform,
      app_version: app.getVersion() || '1.0.0',
    });
    if (!res.ok || !res.data?.ok || !res.data?.session) {
      return { ok: false, error: String(res.data?.error || '注册失败，请重试') };
    }
    return {
      ok: true,
      session: res.data.session as UserSession,
      sessionToken: typeof res.data.token === 'string' ? res.data.token : undefined,
      sessionExpiresAt: typeof res.data.sessionExpiresAt === 'string' ? res.data.sessionExpiresAt : undefined,
    };
  }

  const res = await supabaseRequest('/auth/v1/verify', {
    type: 'signup',
    email,
    token: code,
  });

  if (!res.ok) {
    const msg = String(res.data?.msg || res.data?.error_description || res.data?.message || '');
    if (/expired|invalid|token/i.test(msg)) {
      return { ok: false, error: '邮箱验证码错误或已过期，请核对后重试' };
    }
    return { ok: false, error: msg || '验证失败，请重试' };
  }

  const user = res.data?.user || {};
  const meta = user.user_metadata || {};
  const session: UserSession = {
    email: user.email || email,
    displayName: meta.display_name || fallbackDisplayName || email.split('@')[0],
    avatarId: meta.avatar_id || fallbackAvatarId || 'dario',
    isGuest: false,
    loggedInAt: new Date().toISOString(),
  };

  if (res.data?.access_token) {
    void cloudSendTelemetry('signup', session, res.data.access_token);
  }
  return { ok: true, session };
}

export async function cloudSendResetOtp(
  email: string,
  captchaToken: string
): Promise<SendOtpResult> {
  if (isHubConfigured()) {
    const res = await hubRequest('/api/auth/send-otp', {
      app_id: CLOUD_CONFIG.appId,
      email,
      purpose: 'reset',
      captcha_token: captchaToken,
    });
    if (!res.ok || !res.data?.ok) {
      const outcome =
        res.data?.outcome === 'unknown' || res.data?.outcome === 'rejected'
          ? res.data.outcome
          : undefined;
      const retryAfter =
        typeof res.data?.retryAfter === 'number' && Number.isFinite(res.data.retryAfter)
          ? res.data.retryAfter
          : undefined;
      return {
        ok: false,
        outcome,
        retryAfter,
        error: String(res.data?.error || '重置验证码发送失败，请稍后重试'),
      };
    }
    return {
      ok: true,
      mode: 'cloud',
      cooldownSec: Number(res.data.cooldownSec) || 60,
      message: String(res.data.message || '6 位重置验证码已发送至你的邮箱'),
    };
  }

  const payload: Record<string, unknown> = { email };
  if (captchaToken && !captchaToken.startsWith('pow:')) {
    payload.gotrue_meta_security = { captcha_token: captchaToken };
  }
  const res = await supabaseRequest('/auth/v1/recover', payload);
  if (!res.ok) {
    const msg = String(res.data?.msg || res.data?.error_description || res.data?.message || '');
    if (/captcha/i.test(msg)) {
      return { ok: false, error: '人机验证已过期或未通过，请重新验证' };
    }
    if (/rate limit|too many/i.test(msg)) {
      return { ok: false, error: '发送过于频繁，请稍后再试' };
    }
    return { ok: false, error: msg || '重置验证码发送失败，请稍后重试' };
  }
  return {
    ok: true,
    mode: 'cloud',
    cooldownSec: 60,
    message: '6 位重置验证码已发送至你的邮箱，请查收',
  };
}

export async function cloudVerifyResetPassword(
  email: string,
  code: string,
  newPassword: string
): Promise<AuthResult> {
  if (isHubConfigured()) {
    const res = await hubRequest('/api/auth/reset-password', {
      app_id: CLOUD_CONFIG.appId,
      email,
      code,
      new_password: newPassword,
    });
    if (!res.ok || !res.data?.ok || !res.data?.session) {
      return { ok: false, error: String(res.data?.error || '重置失败，请重试') };
    }
    return {
      ok: true,
      session: res.data.session as UserSession,
      sessionToken: typeof res.data.token === 'string' ? res.data.token : undefined,
      sessionExpiresAt: typeof res.data.sessionExpiresAt === 'string' ? res.data.sessionExpiresAt : undefined,
    };
  }

  const verifyRes = await supabaseRequest('/auth/v1/verify', {
    type: 'recovery',
    email,
    token: code,
  });
  if (!verifyRes.ok || !verifyRes.data?.access_token) {
    const msg = String(
      verifyRes.data?.msg || verifyRes.data?.error_description || verifyRes.data?.message || ''
    );
    if (/expired|invalid|token/i.test(msg)) {
      return { ok: false, error: '重置验证码错误或已过期，请重新获取' };
    }
    return { ok: false, error: msg || '验证码核验失败，请重试' };
  }

  const updateRes = await supabaseRequest(
    '/auth/v1/user',
    { password: newPassword },
    verifyRes.data.access_token,
    'PUT'
  );
  if (!updateRes.ok) {
    const msg = String(
      updateRes.data?.msg || updateRes.data?.error_description || updateRes.data?.message || ''
    );
    return { ok: false, error: msg || '新密码设置失败，请重试' };
  }

  const user = updateRes.data?.user || verifyRes.data?.user || {};
  const meta = user.user_metadata || {};
  const session: UserSession = {
    email: user.email || email,
    displayName: meta.display_name || email.split('@')[0],
    avatarId: meta.avatar_id || 'dario',
    isGuest: false,
    loggedInAt: new Date().toISOString(),
  };
  void cloudSendTelemetry('login', session, verifyRes.data.access_token);
  return { ok: true, session };
}

export async function cloudLoginPassword(
  email: string,
  password: string,
  captchaToken?: string
): Promise<AuthResult> {
  if (isHubConfigured()) {
    const res = await hubRequest('/api/auth/login', {
      app_id: CLOUD_CONFIG.appId,
      email,
      password,
      install_id: getAnonymousInstallId(),
      platform: process.platform,
      app_version: app.getVersion() || '1.0.0',
    });
    if (!res.ok || !res.data?.ok || !res.data?.session) {
      return { ok: false, error: String(res.data?.error || '邮箱或密码错误') };
    }
    return {
      ok: true,
      session: res.data.session as UserSession,
      sessionToken: typeof res.data.token === 'string' ? res.data.token : undefined,
      sessionExpiresAt: typeof res.data.sessionExpiresAt === 'string' ? res.data.sessionExpiresAt : undefined,
    };
  }

  const payload: Record<string, unknown> = { email, password };
  if (captchaToken && !captchaToken.startsWith('pow:')) {
    payload.gotrue_meta_security = { captcha_token: captchaToken };
  }
  const res = await supabaseRequest('/auth/v1/token?grant_type=password', payload);
  if (!res.ok) {
    const msg = String(res.data?.msg || res.data?.error_description || res.data?.message || '');
    if (/invalid login|invalid credentials/i.test(msg)) {
      return { ok: false, error: '邮箱或密码错误' };
    }
    if (/email not confirmed/i.test(msg)) {
      return { ok: false, error: '该邮箱尚未完成验证码激活，请先验证邮箱' };
    }
    return { ok: false, error: msg || '登录失败，请重试' };
  }

  const user = res.data?.user || {};
  const meta = user.user_metadata || {};
  const session: UserSession = {
    email: user.email || email,
    displayName: meta.display_name || email.split('@')[0],
    avatarId: meta.avatar_id || 'dario',
    isGuest: false,
    loggedInAt: new Date().toISOString(),
  };

  if (res.data?.access_token) {
    void cloudSendTelemetry('login', session, res.data.access_token);
  }
  return { ok: true, session };
}

export async function cloudVerifySession(
  token: string
): Promise<{ status: 'valid' | 'revoked' | 'unreachable'; session?: UserSession }> {
  if (!isHubConfigured()) return { status: 'valid' };
  if (!token) return { status: 'revoked' };
  const res = await hubRequest<{ ok?: boolean; session?: UserSession }>(
    `/api/auth/me?app_id=${encodeURIComponent(CLOUD_CONFIG.appId)}`,
    undefined,
    'GET',
    token
  );
  if (res.status === 401 || res.status === 403) return { status: 'revoked' };
  if (res.ok && res.data?.ok && res.data.session) return { status: 'valid', session: res.data.session };
  return { status: 'unreachable' };
}

export async function cloudLogoutSession(token: string): Promise<boolean> {
  if (!isHubConfigured() || !token) return true;
  try {
    const res = await hubRequest<{ ok?: boolean; cloudRevoked?: boolean }>('/api/auth/logout', {}, 'POST', token);
    return Boolean(res.ok && res.data?.ok && res.data?.cloudRevoked !== false);
  } catch {
    return false;
  }
}

export async function cloudUpdateProfile(
  token: string,
  displayName: string,
  avatarId: string
): Promise<void> {
  if (!isHubConfigured() || !token) return;
  try {
    await hubRequest('/api/auth/profile', { display_name: displayName, avatar_id: avatarId }, 'PATCH', token);
  } catch {
  }
}

export async function cloudSendTelemetry(
  event: 'app_open' | 'signup' | 'login',
  _session?: UserSession | null,
  accessToken?: string
): Promise<void> {
  if (!isCloudAuthConfigured()) return;
  const payload = {
    app_id: CLOUD_CONFIG.appId,
    install_id: getAnonymousInstallId(),
    event_name: 'app_open',
    platform: process.platform,
    app_version: app.getVersion() || '1.0.0',
  };
  try {
    if (isHubConfigured()) {
      if (event !== 'app_open') return;
      await hubRequest('/api/telemetry', payload, 'POST');
    } else {
      await supabaseRequest('/rest/v1/app_telemetry', payload, accessToken);
    }
  } catch {
  }
}

export interface CloudFeedbackPayload {
  category: FeedbackCategory;
  content: string;
  contact?: string;
  app_version: string;
  platform: string;
  diagnostics?: FeedbackDiagnosticsSummary;
}

export async function cloudSubmitFeedback(
  payload: CloudFeedbackPayload,
  token?: string
): Promise<FeedbackSubmitResult> {
  if (!isHubConfigured()) {
    return { ok: false, error: '当前未配置云端反馈地址，请稍后重试' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${CLOUD_CONFIG.hubUrl}/api/feedback`, {
      method: 'POST',
      signal: controller.signal,
      headers,
      body: JSON.stringify({
        app_id: CLOUD_CONFIG.appId,
        category: payload.category,
        content: payload.content,
        contact: payload.contact || '',
        app_version: payload.app_version,
        platform: payload.platform,
        diagnostics: payload.diagnostics || {},
      }),
    });
    const text = await res.text();
    let data: any = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: text };
    }
    if (!res.ok || !data?.ok) {
      return { ok: false, error: String(data?.error || '反馈提交失败，请稍后重试') };
    }
    return {
      ok: true,
      id: typeof data.id === 'string' ? data.id : undefined,
      message: String(data.message || '感谢反馈，我们已收到并将尽快跟进'),
    };
  } catch {
    return { ok: false, error: '反馈提交超时，请检查网络连接后重试' };
  } finally {
    clearTimeout(timer);
  }
}
