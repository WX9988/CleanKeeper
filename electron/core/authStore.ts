import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { app, safeStorage } from 'electron';
import { AuthResult, LogoutResult, SendOtpResult, UserSession } from '../types';
import {
  cloudLoginPassword,
  cloudLogoutSession,
  cloudSendResetOtp,
  cloudSendSignupOtp,
  cloudSendTelemetry,
  cloudUpdateProfile,
  cloudVerifyResetPassword,
  cloudVerifySession,
  cloudVerifySignupOtp,
  isCloudAuthConfigured,
} from './cloudConfig';
import { isDisposableEmail, isValidEmailFormat } from './emailGuard';

interface StoredAccount {
  email: string;
  displayName: string;
  avatarId: string;
  salt: string;
  passwordHash: string;
  createdAt: string;
}

interface AuthDatabase {
  accounts: StoredAccount[];
  session: UserSession | null;
  sessionTokenEnc?: string;
}

interface PendingOtp {
  codeHash: string;
  salt: string;
  expiresAt: number;
  lastSentAt: number;
  attempts: number;
}

const DEFAULT_AVATARS = ['dario', 'jensen', 'sam', 'demis', 'karpathy', 'feifei', 'hinton', 'musk'];

function pickDefaultAvatar(seed: string): string {
  let sum = 0;
  for (let i = 0; i < seed.length; i++) sum += seed.charCodeAt(i);
  return DEFAULT_AVATARS[sum % DEFAULT_AVATARS.length];
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function verifyPowCaptchaToken(token: string): boolean {
  if (!token || !token.trim()) return false;
  if (!token.startsWith('pow:')) {
    return token.trim().length >= 16;
  }
  const parts = token.split(':');
  if (parts.length !== 4) return false;
  const [, challenge, nonce, digest] = parts;
  const computed = crypto
    .createHash('sha256')
    .update(`${challenge}:${nonce}`)
    .digest('hex');
  return computed === digest && computed.startsWith('000');
}

export class AuthStore {
  private filePath: string;
  private db: AuthDatabase;
  private memoryToken = '';
  private sessionGen = 0;
  private sessionListeners = new Set<(session: UserSession | null) => void>();
  private pendingOtps = new Map<string, PendingOtp>();
  private pendingResetOtps = new Map<string, PendingOtp>();
  private hourlySendLog = new Map<string, number[]>();

  constructor() {
    this.filePath = path.join(app.getPath('userData'), 'cleankeeper-auth.json');
    this.db = this.load();
  }

  onSessionChange(cb: (session: UserSession | null) => void): () => void {
    this.sessionListeners.add(cb);
    return () => this.sessionListeners.delete(cb);
  }

  private emitSession() {
    const snap = this.db.session ? { ...this.db.session } : null;
    for (const cb of this.sessionListeners) {
      try {
        cb(snap);
      } catch {
      }
    }
  }

  private setActiveToken(raw?: string): string | undefined {
    this.memoryToken = raw ? String(raw) : '';
    if (!this.memoryToken) return undefined;
    try {
      if (safeStorage.isEncryptionAvailable()) {
        return 'enc:' + safeStorage.encryptString(this.memoryToken).toString('base64');
      }
    } catch {
    }
    return undefined;
  }

  private getActiveToken(): string {
    if (this.memoryToken) return this.memoryToken;
    const stored = this.db.sessionTokenEnc;
    if (!stored || !stored.startsWith('enc:')) return '';
    try {
      if (safeStorage.isEncryptionAvailable()) {
        const plain = safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'));
        this.memoryToken = plain;
        return plain;
      }
    } catch {
    }
    return '';
  }

  private load(): AuthDatabase {
    let needsCleanup = false;
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as Partial<AuthDatabase>;
        let sessionTokenEnc = parsed.sessionTokenEnc;
        if (typeof sessionTokenEnc === 'string' && sessionTokenEnc.startsWith('raw:')) {
          sessionTokenEnc = undefined;
          needsCleanup = true;
        }
        const session =
          parsed.session && !parsed.session.isGuest && parsed.session.email
            ? {
                ...parsed.session,
                avatarId:
                  parsed.session.avatarId || pickDefaultAvatar(parsed.session.displayName || 'u'),
              }
            : null;
        const db: AuthDatabase = {
          accounts: Array.isArray(parsed.accounts)
            ? parsed.accounts.map((a) => ({
                ...a,
                avatarId: a.avatarId || pickDefaultAvatar(a.email || 'u'),
              }))
            : [],
          session,
          sessionTokenEnc,
        };
        if (needsCleanup) {
          this.db = db;
          this.persist();
        }
        return db;
      }
    } catch {
    }
    return { accounts: [], session: null };
  }

  private persist() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.db, null, 2), 'utf-8');
    } catch {
    }
  }

  getCachedSession(): UserSession | null {
    return this.db.session;
  }

  getSessionToken(): string {
    return this.getActiveToken();
  }

  async verifyAndGetSession(): Promise<UserSession | null> {
    if (!this.db.session) return null;
    if (!isCloudAuthConfigured()) return this.db.session;

    const token = this.getActiveToken();
    if (!token) {
      this.sessionGen += 1;
      this.db.session = null;
      this.db.sessionTokenEnc = undefined;
      this.memoryToken = '';
      this.persist();
      this.emitSession();
      return null;
    }

    const myGen = this.sessionGen;
    const check = await cloudVerifySession(token);
    if (myGen !== this.sessionGen) {
      return this.db.session;
    }

    if (check.status === 'revoked') {
      this.db.session = null;
      this.db.sessionTokenEnc = undefined;
      this.memoryToken = '';
      this.persist();
      this.emitSession();
      return null;
    }

    if (check.status === 'valid' && check.session && this.db.session) {
      this.db.session = { ...this.db.session, ...check.session, cloudVerified: true };
      this.persist();
      this.emitSession();
      return this.db.session;
    }

    if (this.db.session) {
      this.db.session = {
        ...this.db.session,
        cloudVerified: false,
        membershipActive: false,
        membershipTier: 'free',
        membershipType: 'free',
      };
      this.emitSession();
    }
    return this.db.session;
  }

  getSession(): UserSession | null {
    return this.db.session;
  }

  async sendVerificationCode(
    emailRaw: string,
    password: string,
    captchaToken: string,
    displayNameRaw?: string,
    avatarIdRaw?: string
  ): Promise<SendOtpResult> {
    const email = emailRaw.trim().toLowerCase();
    if (!isValidEmailFormat(email)) {
      return { ok: false, error: '请输入有效的邮箱地址' };
    }
    if (isDisposableEmail(email)) {
      return { ok: false, error: '暂不支持临时 / 一次性邮箱注册，请使用常用邮箱' };
    }
    if (password.length < 6) {
      return { ok: false, error: '请先设置至少 6 位登录密码后再获取验证码' };
    }
    if (!verifyPowCaptchaToken(captchaToken)) {
      return { ok: false, error: '请先完成人机验证后再获取验证码' };
    }

    const now = Date.now();
    const existingOtp = this.pendingOtps.get(email);
    if (existingOtp && now - existingOtp.lastSentAt < 60_000) {
      const waitSec = Math.ceil((60_000 - (now - existingOtp.lastSentAt)) / 1000);
      return { ok: false, error: `发送过于频繁，请 ${waitSec} 秒后再试` };
    }

    const recentSends = (this.hourlySendLog.get(email) || []).filter((t) => now - t < 3600_000);
    if (recentSends.length >= 5) {
      return { ok: false, error: '该邮箱每小时最多发送 5 次验证码，请稍后再试' };
    }

    const displayName = (displayNameRaw || '').trim() || email.split('@')[0];
    const avatarId = (avatarIdRaw || '').trim() || pickDefaultAvatar(email);

    if (isCloudAuthConfigured()) {
      const res = await cloudSendSignupOtp(email, password, displayName, avatarId, captchaToken);
      if (res.ok) {
        this.hourlySendLog.set(email, [...recentSends, now]);
        this.pendingOtps.set(email, {
          codeHash: '',
          salt: '',
          expiresAt: now + 10 * 60_000,
          lastSentAt: now,
          attempts: 0,
        });
      }
      return res;
    }

    if (this.db.accounts.some((a) => a.email === email)) {
      return { ok: false, error: '该邮箱已注册，请直接切换到「邮箱登录」' };
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const salt = crypto.randomBytes(12).toString('hex');
    const codeHash = crypto.createHash('sha256').update(`${salt}:${code}`).digest('hex');

    this.pendingOtps.set(email, {
      codeHash,
      salt,
      expiresAt: now + 10 * 60_000,
      lastSentAt: now,
      attempts: 0,
    });
    this.hourlySendLog.set(email, [...recentSends, now]);

    return {
      ok: true,
      mode: 'local_preview',
      cooldownSec: 60,
      previewCode: code,
      message: '验证码已生成（当前为本地体验模式，绑定云端后将真实发送至邮箱）',
    };
  }

  async register(
    emailRaw: string,
    password: string,
    codeRaw: string,
    displayNameRaw?: string,
    avatarIdRaw?: string
  ): Promise<AuthResult> {
    const email = emailRaw.trim().toLowerCase();
    const code = codeRaw.trim();

    if (!isValidEmailFormat(email)) {
      return { ok: false, error: '请输入有效的邮箱地址' };
    }
    if (isDisposableEmail(email)) {
      return { ok: false, error: '暂不支持临时 / 一次性邮箱注册，请使用常用邮箱' };
    }
    if (password.length < 6) {
      return { ok: false, error: '密码长度至少为 6 位' };
    }
    if (!/^\d{6}$/.test(code)) {
      return { ok: false, error: '请输入 6 位数字邮箱验证码' };
    }

    const displayName = (displayNameRaw || '').trim() || email.split('@')[0];
    const avatarId = (avatarIdRaw || '').trim() || pickDefaultAvatar(email);

    if (isCloudAuthConfigured()) {
      const opGen = ++this.sessionGen;
      const res = await cloudVerifySignupOtp(email, code, displayName, avatarId, password);
      if (opGen !== this.sessionGen) {
        return { ok: false, error: '登录状态已变更，本次旧请求已忽略' };
      }
      if (res.ok && res.session) {
        this.pendingOtps.delete(email);
        this.db.session = { ...res.session, cloudVerified: true };
        this.db.sessionTokenEnc = this.setActiveToken(res.sessionToken);
        this.persist();
        this.emitSession();
        return { ok: true, session: this.db.session };
      }
      return { ok: false, error: res.error };
    }

    if (this.db.accounts.some((a) => a.email === email)) {
      return { ok: false, error: '该邮箱已注册，请直接登录' };
    }

    const pending = this.pendingOtps.get(email);
    if (!pending) {
      return { ok: false, error: '请先完成人机验证并点击「获取验证码」' };
    }
    if (Date.now() > pending.expiresAt) {
      this.pendingOtps.delete(email);
      return { ok: false, error: '验证码已过期，请重新获取' };
    }
    if (pending.attempts >= 5) {
      this.pendingOtps.delete(email);
      return { ok: false, error: '验证码错误次数过多，请重新获取' };
    }

    const candidateHash = crypto
      .createHash('sha256')
      .update(`${pending.salt}:${code}`)
      .digest('hex');
    const matches = crypto.timingSafeEqual(
      Buffer.from(candidateHash, 'hex'),
      Buffer.from(pending.codeHash, 'hex')
    );

    if (!matches) {
      pending.attempts += 1;
      return { ok: false, error: '邮箱验证码错误，请核对后重试' };
    }

    this.pendingOtps.delete(email);
    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = hashPassword(password, salt);

    this.db.accounts.push({
      email,
      displayName,
      avatarId,
      salt,
      passwordHash,
      createdAt: new Date().toISOString(),
    });

    const session: UserSession = {
      email,
      displayName,
      avatarId,
      isGuest: false,
      loggedInAt: new Date().toISOString(),
    };
    this.db.session = session;
    this.persist();
    return { ok: true, session };
  }

  async login(emailRaw: string, password: string, captchaToken?: string): Promise<AuthResult> {
    const email = emailRaw.trim().toLowerCase();
    if (!isValidEmailFormat(email)) {
      return { ok: false, error: '请输入有效的邮箱地址' };
    }

    if (isCloudAuthConfigured()) {
      const opGen = ++this.sessionGen;
      const res = await cloudLoginPassword(email, password, captchaToken);
      if (opGen !== this.sessionGen) {
        return { ok: false, error: '登录状态已变更，本次旧请求已忽略' };
      }
      if (res.ok && res.session) {
        this.db.session = { ...res.session, cloudVerified: true };
        this.db.sessionTokenEnc = this.setActiveToken(res.sessionToken);
        this.persist();
        this.emitSession();
        return { ok: true, session: this.db.session };
      }
      return { ok: false, error: res.error };
    }

    const account = this.db.accounts.find((a) => a.email === email);
    if (!account) {
      return { ok: false, error: '账号不存在，请先注册' };
    }
    const computed = hashPassword(password, account.salt);
    const matches = crypto.timingSafeEqual(
      Buffer.from(computed, 'hex'),
      Buffer.from(account.passwordHash, 'hex')
    );
    if (!matches) {
      return { ok: false, error: '邮箱或密码错误' };
    }

    const session: UserSession = {
      email: account.email,
      displayName: account.displayName,
      avatarId: account.avatarId || pickDefaultAvatar(account.email),
      isGuest: false,
      loggedInAt: new Date().toISOString(),
    };
    this.db.session = session;
    this.persist();
    void cloudSendTelemetry('login', session);
    return { ok: true, session };
  }

  async sendResetCode(emailRaw: string, captchaToken: string): Promise<SendOtpResult> {
    const email = emailRaw.trim().toLowerCase();
    if (!isValidEmailFormat(email)) {
      return { ok: false, error: '请输入有效的邮箱地址' };
    }
    if (!verifyPowCaptchaToken(captchaToken)) {
      return { ok: false, error: '请先完成人机验证后再获取验证码' };
    }

    const now = Date.now();
    const existingOtp = this.pendingResetOtps.get(email);
    if (existingOtp && now - existingOtp.lastSentAt < 60_000) {
      const waitSec = Math.ceil((60_000 - (now - existingOtp.lastSentAt)) / 1000);
      return { ok: false, error: `发送过于频繁，请 ${waitSec} 秒后再试` };
    }

    const recentSends = (this.hourlySendLog.get(email) || []).filter((t) => now - t < 3600_000);
    if (recentSends.length >= 5) {
      return { ok: false, error: '该邮箱每小时最多发送 5 次验证码，请稍后再试' };
    }

    if (isCloudAuthConfigured()) {
      const res = await cloudSendResetOtp(email, captchaToken);
      if (res.ok) {
        this.hourlySendLog.set(email, [...recentSends, now]);
        this.pendingResetOtps.set(email, {
          codeHash: '',
          salt: '',
          expiresAt: now + 10 * 60_000,
          lastSentAt: now,
          attempts: 0,
        });
      }
      return res;
    }

    if (!this.db.accounts.some((a) => a.email === email)) {
      return { ok: false, error: '该邮箱尚未注册，请先注册账号' };
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const salt = crypto.randomBytes(12).toString('hex');
    const codeHash = crypto.createHash('sha256').update(`${salt}:${code}`).digest('hex');

    this.pendingResetOtps.set(email, {
      codeHash,
      salt,
      expiresAt: now + 10 * 60_000,
      lastSentAt: now,
      attempts: 0,
    });
    this.hourlySendLog.set(email, [...recentSends, now]);

    return {
      ok: true,
      mode: 'local_preview',
      cooldownSec: 60,
      previewCode: code,
      message: '重置验证码已生成（当前为本地体验模式，绑定云端后将真实发送至邮箱）',
    };
  }

  async resetPassword(
    emailRaw: string,
    codeRaw: string,
    newPassword: string
  ): Promise<AuthResult> {
    const email = emailRaw.trim().toLowerCase();
    const code = codeRaw.trim();
    if (!isValidEmailFormat(email)) {
      return { ok: false, error: '请输入有效的邮箱地址' };
    }
    if (newPassword.length < 6) {
      return { ok: false, error: '新密码长度至少为 6 位' };
    }
    if (!/^\d{6}$/.test(code)) {
      return { ok: false, error: '请输入 6 位数字重置验证码' };
    }

    if (isCloudAuthConfigured()) {
      const opGen = ++this.sessionGen;
      const res = await cloudVerifyResetPassword(email, code, newPassword);
      if (opGen !== this.sessionGen) {
        return { ok: false, error: '登录状态已变更，本次旧请求已忽略' };
      }
      if (res.ok && res.session) {
        this.pendingResetOtps.delete(email);
        this.db.session = { ...res.session, cloudVerified: true };
        this.db.sessionTokenEnc = this.setActiveToken(res.sessionToken);
        this.persist();
        this.emitSession();
        return { ok: true, session: this.db.session };
      }
      return { ok: false, error: res.error };
    }

    const account = this.db.accounts.find((a) => a.email === email);
    if (!account) {
      return { ok: false, error: '账号不存在，请先注册' };
    }

    const pending = this.pendingResetOtps.get(email);
    if (!pending) {
      return { ok: false, error: '请先完成人机验证并获取重置验证码' };
    }
    if (Date.now() > pending.expiresAt) {
      this.pendingResetOtps.delete(email);
      return { ok: false, error: '验证码已过期，请重新获取' };
    }
    if (pending.attempts >= 5) {
      this.pendingResetOtps.delete(email);
      return { ok: false, error: '验证码错误次数过多，请重新获取' };
    }

    const candidateHash = crypto
      .createHash('sha256')
      .update(`${pending.salt}:${code}`)
      .digest('hex');
    const matches = crypto.timingSafeEqual(
      Buffer.from(candidateHash, 'hex'),
      Buffer.from(pending.codeHash, 'hex')
    );
    if (!matches) {
      pending.attempts += 1;
      return { ok: false, error: '重置验证码错误，请核对后重试' };
    }

    this.pendingResetOtps.delete(email);
    const salt = crypto.randomBytes(16).toString('hex');
    account.salt = salt;
    account.passwordHash = hashPassword(newPassword, salt);

    const session: UserSession = {
      email: account.email,
      displayName: account.displayName,
      avatarId: account.avatarId || pickDefaultAvatar(account.email),
      isGuest: false,
      loggedInAt: new Date().toISOString(),
    };
    this.db.session = session;
    this.persist();
    return { ok: true, session };
  }

  enterAsGuest(): AuthResult {
    return { ok: false, error: '请使用邮箱登录后进入软件' };
  }

  updateProfile(displayNameRaw: string, avatarId: string): UserSession | null {
    if (!this.db.session) return null;
    const displayName = displayNameRaw.trim() || this.db.session.displayName;
    const nextAvatar = avatarId.trim() || this.db.session.avatarId;
    this.db.session = {
      ...this.db.session,
      displayName,
      avatarId: nextAvatar,
    };
    if (!this.db.session.isGuest && this.db.session.email) {
      const acc = this.db.accounts.find((a) => a.email === this.db.session!.email);
      if (acc) {
        acc.displayName = displayName;
        acc.avatarId = nextAvatar;
      }
    }
    const token = this.getActiveToken();
    if (token) void cloudUpdateProfile(token, displayName, nextAvatar);
    this.persist();
    this.emitSession();
    return this.db.session;
  }

  async logout(): Promise<LogoutResult> {
    const token = this.getActiveToken();
    this.sessionGen += 1;
    this.db.session = null;
    this.db.sessionTokenEnc = undefined;
    this.memoryToken = '';
    this.persist();
    this.emitSession();
    const cloudRevoked = token ? await cloudLogoutSession(token) : true;
    return {
      ok: true,
      cloudRevoked,
      message: cloudRevoked ? '已安全退出并撤销云端会话' : '已退出本机，云端撤销未确认',
    };
  }
}
