import React, { useEffect, useState } from 'react';
import { AuthClientConfig, UserSession } from '../types';
import { CleanKeeperLogo } from '../components/BrandLogo';
import { AVATAR_OPTIONS, getAvatarLabel, isPresetAvatarLabel, UserAvatar } from '../components/Avatars';
import HumanVerifyBox from '../components/HumanVerifyBox';

interface Props {
  notice?: string | null;
  onAuthenticated: (session: UserSession) => void;
}

export default function AuthPage({ notice, onAuthenticated }: Props) {
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('login');
  const [authConfig, setAuthConfig] = useState<AuthClientConfig | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [avatarId, setAvatarId] = useState('dario');
  const [displayName, setDisplayName] = useState(() => getAvatarLabel('dario'));

  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);
  const [otpCode, setOtpCode] = useState('');
  const [sendingOtp, setSendingOtp] = useState(false);
  const [cooldownSec, setCooldownSec] = useState(0);
  const [otpHint, setOtpHint] = useState('');
  const [previewOtpCode, setPreviewOtpCode] = useState<string | null>(null);

  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    void window.cleanKeeper.getAuthConfig().then(setAuthConfig);
  }, []);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const timer = setTimeout(() => setCooldownSec((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldownSec]);

  const switchMode = (next: 'login' | 'register' | 'reset') => {
    setMode(next);
    setError('');
    setOtpHint('');
    setPreviewOtpCode(null);
    setOtpCode('');
    setCaptchaReset((v) => v + 1);
  };

  const handleSendOtp = async () => {
    setError('');
    setOtpHint('');

    if (!email.trim()) {
      setError('请先填写邮箱地址');
      return;
    }
    if (mode === 'register') {
      if (password.length < 6) {
        setError('请先设置至少 6 位登录密码');
        return;
      }
      if (password !== confirmPassword) {
        setError('两次输入的密码不一致');
        return;
      }
    }
    if (!captchaToken) {
      setError('请先完成下方人机验证');
      return;
    }

    setSendingOtp(true);
    try {
      const effectiveName = displayName.trim() || getAvatarLabel(avatarId);
      const res =
        mode === 'reset'
          ? await window.cleanKeeper.sendResetCode(email, captchaToken)
          : await window.cleanKeeper.sendVerificationCode(
              email,
              password,
              captchaToken,
              effectiveName,
              avatarId
            );
      if (!res.ok) {
        if (typeof res.retryAfter === 'number' && res.retryAfter > 0) {
          setCooldownSec(Math.ceil(res.retryAfter));
        }
        setError(res.error || '发送验证码失败');
        setCaptchaReset((v) => v + 1);
        return;
      }
      setCooldownSec(res.cooldownSec || 60);
      setOtpHint(res.message || '6 位验证码已发送，请查收邮箱');
      setPreviewOtpCode(res.mode === 'local_preview' ? res.previewCode || null : null);
    } finally {
      setSendingOtp(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (mode === 'register' || mode === 'reset') {
      if (password.length < 6) {
        setError('密码长度至少为 6 位');
        return;
      }
      if (password !== confirmPassword) {
        setError('两次输入的密码不一致');
        return;
      }
      if (!/^\d{6}$/.test(otpCode.trim())) {
        setError('请输入 6 位数字邮箱验证码');
        return;
      }
    }

    setSubmitting(true);
    try {
      const effectiveName = displayName.trim() || getAvatarLabel(avatarId);
      const res =
        mode === 'login'
          ? await window.cleanKeeper.login(email, password, captchaToken || undefined)
          : mode === 'register'
          ? await window.cleanKeeper.register(email, password, otpCode, effectiveName, avatarId)
          : await window.cleanKeeper.resetPassword(email, otpCode, password);
      if (!res.ok || !res.session) {
        setError(res.error || '操作失败');
        return;
      }
      onAuthenticated(res.session);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex h-screen w-screen items-center justify-center bg-[#f5f5f7] px-6 dark:bg-[#161618]">
      <div className="w-full max-w-[410px] rounded-2xl border border-[#e5e5ea] bg-white p-7 shadow-[0_8px_30px_rgba(0,0,0,0.06)] dark:border-[#2c2c2e] dark:bg-[#1c1c1e]">
        <div className="mb-5 flex flex-col items-center">
          <div className="mb-2.5">
            <CleanKeeperLogo size={46} />
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-neutral-900 dark:text-white">
            CleanKeeper
          </h1>
        </div>

        {notice && (
          <div className="mb-4 rounded-xl border border-[#FF9F0A]/35 bg-[#FF9F0A]/10 px-3.5 py-2.5 text-xs leading-relaxed text-[#9A5B00] dark:text-[#FFD60A]">
            {notice}
          </div>
        )}

        {mode === 'reset' ? (
          <div className="mb-4 flex items-center justify-between">
            <span className="text-sm font-semibold text-neutral-900 dark:text-white">
              邮箱验证码重置密码
            </span>
            <button
              type="button"
              onClick={() => switchMode('login')}
              className="text-xs font-medium text-[#4285F4] hover:underline dark:text-[#60A5FA]"
            >
              返回登录
            </button>
          </div>
        ) : (
          <div className="mb-4 grid grid-cols-2 rounded-xl bg-neutral-100 p-1 dark:bg-[#242426]">
            {(
              [
                { id: 'login', label: '邮箱登录' },
                { id: 'register', label: '注册账号' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => switchMode(item.id)}
                className={`rounded-lg py-1.5 text-xs font-medium transition-colors ${
                  mode === item.id
                    ? 'bg-white text-neutral-900 shadow-sm dark:bg-[#3a3a3c] dark:text-white'
                    : 'text-neutral-500 dark:text-neutral-400'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-2.5">
          {mode === 'register' && (
            <>
              <div className="flex items-center justify-between gap-1 rounded-xl bg-[#f9f9fb] px-2.5 py-2 dark:bg-[#242426]">
                {AVATAR_OPTIONS.map((av) => (
                  <button
                    key={av.id}
                    type="button"
                    title={av.label}
                    onClick={() => {
                      setAvatarId(av.id);
                      if (isPresetAvatarLabel(displayName)) {
                        setDisplayName(av.label);
                      }
                    }}
                    className={`rounded-full p-0.5 transition-transform ${
                      avatarId === av.id
                        ? 'scale-110 ring-2 ring-[#4285F4]'
                        : 'opacity-70 hover:opacity-100'
                    }`}
                  >
                    <UserAvatar avatarId={av.id} size={28} />
                  </button>
                ))}
              </div>

              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder={`昵称（默认跟随头像：${getAvatarLabel(avatarId)}，可修改）`}
                className="w-full rounded-xl border border-[#e5e5ea] bg-[#f9f9fb] px-3.5 py-2 text-sm text-neutral-900 placeholder-neutral-400 focus:border-[#34C759] focus:bg-white focus:outline-none dark:border-[#3a3a3c] dark:bg-[#242426] dark:text-white"
              />
            </>
          )}

          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={
              mode === 'reset' ? '输入注册邮箱地址' : '常用邮箱地址（不支持临时邮箱）'
            }
            className="w-full rounded-xl border border-[#e5e5ea] bg-[#f9f9fb] px-3.5 py-2 text-sm text-neutral-900 placeholder-neutral-400 focus:border-[#34C759] focus:bg-white focus:outline-none dark:border-[#3a3a3c] dark:bg-[#242426] dark:text-white"
          />

          {mode === 'login' ? (
            <div>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="登录密码"
                className="w-full rounded-xl border border-[#e5e5ea] bg-[#f9f9fb] px-3.5 py-2 text-sm text-neutral-900 placeholder-neutral-400 focus:border-[#34C759] focus:bg-white focus:outline-none dark:border-[#3a3a3c] dark:bg-[#242426] dark:text-white"
              />
              <div className="mt-1.5 flex justify-end">
                <button
                  type="button"
                  onClick={() => switchMode('reset')}
                  className="text-[11px] font-medium text-neutral-400 transition-colors hover:text-[#4285F4] dark:hover:text-[#60A5FA]"
                >
                  忘记密码？
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'reset' ? '设置新密码（6位+）' : '密码（至少 6 位）'}
                className="w-full rounded-xl border border-[#e5e5ea] bg-[#f9f9fb] px-3 py-2 text-sm text-neutral-900 placeholder-neutral-400 focus:border-[#34C759] focus:bg-white focus:outline-none dark:border-[#3a3a3c] dark:bg-[#242426] dark:text-white"
              />
              <input
                type="password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder={mode === 'reset' ? '确认新密码' : '确认密码'}
                className="w-full rounded-xl border border-[#e5e5ea] bg-[#f9f9fb] px-3 py-2 text-sm text-neutral-900 placeholder-neutral-400 focus:border-[#34C759] focus:bg-white focus:outline-none dark:border-[#3a3a3c] dark:bg-[#242426] dark:text-white"
              />
            </div>
          )}

          {(mode === 'register' || mode === 'reset') && (
            <>
              <HumanVerifyBox
                authConfig={authConfig}
                resetSignal={captchaReset}
                onTokenChange={setCaptchaToken}
              />

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="6 位邮箱验证码"
                  className="min-w-0 flex-1 rounded-xl border border-[#e5e5ea] bg-[#f9f9fb] px-3.5 py-2 font-mono text-sm tracking-widest text-neutral-900 placeholder-neutral-400 focus:border-[#34C759] focus:bg-white focus:outline-none dark:border-[#3a3a3c] dark:bg-[#242426] dark:text-white"
                />
                <button
                  type="button"
                  disabled={sendingOtp || cooldownSec > 0 || !captchaToken}
                  onClick={() => void handleSendOtp()}
                  className="shrink-0 rounded-xl border border-[#4285F4]/30 bg-[#4285F4]/10 px-3.5 py-2 text-xs font-medium text-[#2563EB] transition-colors hover:bg-[#4285F4] hover:text-white disabled:cursor-not-allowed disabled:opacity-45 dark:text-[#60A5FA]"
                >
                  {sendingOtp
                    ? '发送中...'
                    : cooldownSec > 0
                    ? `${cooldownSec}s 重发`
                    : '获取验证码'}
                </button>
              </div>

              {otpHint && (
                <div className="rounded-lg bg-[#4285F4]/10 px-3 py-2 text-[11px] leading-relaxed text-[#1d5fd1] dark:text-[#60A5FA]">
                  <div>{otpHint}</div>
                  {previewOtpCode && (
                    <div className="mt-1 flex items-center justify-between font-mono font-semibold">
                      <span>本地体验码：{previewOtpCode}</span>
                      <button
                        type="button"
                        onClick={() => setOtpCode(previewOtpCode)}
                        className="underline hover:opacity-80"
                      >
                        一键填入
                      </button>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {error && (
            <div className="rounded-lg bg-[#FF3B30]/10 px-3 py-2 text-xs text-[#d72b22] dark:text-[#FF6961]">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="mt-1 w-full rounded-xl bg-[#34C759] py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#2fb851] disabled:opacity-60 dark:bg-[#30D158]"
          >
            {mode === 'login'
              ? '登录'
              : mode === 'register'
              ? '验证邮箱并注册'
              : '重置密码并登录'}
          </button>
        </form>

        <div className="mt-4 text-center text-[11px] text-neutral-400">
          {mode === 'login'
            ? '首次使用？切换到上方「注册账号」即可免费创建'
            : mode === 'reset'
            ? '通过邮箱验证码重置密码后将自动登录'
            : authConfig?.cloudEnabled
            ? '已启用 Cloudflare Turnstile 无感人机校验与云端邮箱验证'
            : '已内置防批量临时邮箱拦截与 PoW/Turnstile 人机校验'}
        </div>
      </div>
    </div>
  );
}
