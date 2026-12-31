import React, { useEffect, useRef, useState } from 'react';
import { Check, Loader2, ShieldCheck } from 'lucide-react';
import { AuthClientConfig } from '../types';

interface Props {
  authConfig: AuthClientConfig | null;
  resetSignal: number;
  onTokenChange: (token: string | null) => void;
}

async function solveProofOfWork(): Promise<string> {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const challenge = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const encoder = new TextEncoder();

  for (let nonce = 0; nonce < 500000; nonce += 1) {
    const data = encoder.encode(`${challenge}:${nonce}`);
    const hashBuf = await crypto.subtle.digest('SHA-256', data);
    const hex = Array.from(new Uint8Array(hashBuf), (b) => b.toString(16).padStart(2, '0')).join('');
    if (hex.startsWith('000')) {
      return `pow:${challenge}:${nonce}:${hex}`;
    }
    if (nonce % 400 === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  throw new Error('PoW failed');
}

export default function HumanVerifyBox({ authConfig, resetSignal, onTokenChange }: Props) {
  const [status, setStatus] = useState<'idle' | 'verifying' | 'verified'>('idle');
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [manualReload, setManualReload] = useState(0);
  const onTokenChangeRef = useRef(onTokenChange);
  onTokenChangeRef.current = onTokenChange;

  const useCloudTurnstile = Boolean(
    authConfig?.turnstileVerifyUrl && authConfig?.turnstileSiteKey
  );

  useEffect(() => {
    setStatus('idle');
    setIframeLoaded(false);
    setLoadFailed(false);
    onTokenChangeRef.current(null);
  }, [resetSignal]);

  useEffect(() => {
    if (!useCloudTurnstile || iframeLoaded || status === 'verified') return;
    const timer = setTimeout(() => {
      setLoadFailed(true);
    }, 13000);
    return () => clearTimeout(timer);
  }, [useCloudTurnstile, iframeLoaded, status, resetSignal, manualReload]);

  useEffect(() => {
    if (!useCloudTurnstile || !authConfig?.turnstileVerifyUrl) return;
    let expectedOrigin = '';
    try {
      expectedOrigin = new URL(authConfig.turnstileVerifyUrl).origin;
    } catch {
      return;
    }
    const onMessage = (ev: MessageEvent) => {
      if (ev.origin !== expectedOrigin) return;
      const payload = ev.data as { type?: string; token?: string; error?: string } | null;
      if (!payload || typeof payload !== 'object') return;
      if (payload.type === '__CK_TURNSTILE_READY__') {
        setIframeLoaded(true);
        setLoadFailed(false);
      } else if (
        payload.type === '__CK_TURNSTILE__' &&
        typeof payload.token === 'string' &&
        payload.token.trim()
      ) {
        setIframeLoaded(true);
        setLoadFailed(false);
        setStatus('verified');
        onTokenChangeRef.current(payload.token.trim());
      } else if (
        payload.type === '__CK_TURNSTILE_EXPIRED__' ||
        payload.type === '__CK_TURNSTILE_ERROR__'
      ) {
        setIframeLoaded(true);
        if (payload.error === 'script_load_failed' || payload.error === 'challenge_failed') {
          setLoadFailed(true);
        }
        setStatus('idle');
        onTokenChangeRef.current(null);
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
    };
  }, [useCloudTurnstile, authConfig?.turnstileVerifyUrl, resetSignal]);

  const handleLocalVerify = async () => {
    if (status !== 'idle') return;
    setStatus('verifying');
    try {
      const [token] = await Promise.all([
        solveProofOfWork(),
        new Promise((r) => setTimeout(r, 380)),
      ]);
      setStatus('verified');
      onTokenChangeRef.current(token);
    } catch {
      setStatus('idle');
      onTokenChangeRef.current(null);
    }
  };

  if (useCloudTurnstile && authConfig) {
    const src = `${authConfig.turnstileVerifyUrl}?sitekey=${encodeURIComponent(
      authConfig.turnstileSiteKey
    )}&action=otp_auth&embed=electron_iframe`;
    return (
      <div className="space-y-1.5">
        <div className="relative overflow-hidden rounded-xl border border-[#E5E5EA] bg-[#F9F9FB] dark:border-[#3A3A3C] dark:bg-[#242426]">
          {!iframeLoaded && status !== 'verified' && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-xs text-neutral-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#4285F4]" />
              <span>正在加载安全人机校验...</span>
            </div>
          )}
          <iframe
            key={`${resetSignal}-${manualReload}`}
            title="安全人机校验"
            src={src}
            onLoad={() => setIframeLoaded(true)}
            className="relative z-10 h-[72px] w-full border-0 bg-transparent"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
          />
        </div>
        {status !== 'verified' && (
          <div className="flex items-center justify-between gap-2 px-1 text-[11px]">
            <span className={loadFailed ? 'text-[#9A5B00] dark:text-[#FFB340]' : 'text-neutral-400'}>
              {loadFailed
                ? '连接 Cloudflare 验证超时（常见于当前线路阻断），请开启/切换代理节点后点右侧重试'
                : '人机校验通常 2~5 秒自动通过；网络较慢时请稍候或点重试'}
            </span>
            <button
              type="button"
              onClick={() => {
                setStatus('idle');
                setIframeLoaded(false);
                setLoadFailed(false);
                onTokenChangeRef.current(null);
                setManualReload((v) => v + 1);
              }}
              className="shrink-0 font-medium text-[#4285F4] hover:underline dark:text-[#60A5FA]"
            >
              刷新验证
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => void handleLocalVerify()}
      className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
        status === 'verified'
          ? 'border-[#34C759]/50 bg-[#34C759]/[0.07] dark:border-[#30D158]/50'
          : 'border-[#E5E5EA] bg-[#F9F9FB] hover:border-neutral-300 dark:border-[#3A3A3C] dark:bg-[#242426] dark:hover:border-neutral-600'
      }`}
    >
      <div className="flex items-center gap-2.5">
        <span
          className={`flex h-5 w-5 items-center justify-center rounded-md border transition-colors ${
            status === 'verified'
              ? 'border-[#34C759] bg-[#34C759] text-white'
              : status === 'verifying'
              ? 'border-[#4285F4] bg-white text-[#4285F4] dark:bg-[#1C1C1E]'
              : 'border-neutral-300 bg-white dark:border-neutral-600 dark:bg-[#1C1C1E]'
          }`}
        >
          {status === 'verified' ? (
            <Check className="h-3.5 w-3.5 stroke-[2.8]" />
          ) : status === 'verifying' ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : null}
        </span>

        <span
          className={`text-xs font-medium ${
            status === 'verified'
              ? 'text-[#1f8b3c] dark:text-[#30D158]'
              : 'text-neutral-700 dark:text-neutral-200'
          }`}
        >
          {status === 'verified'
            ? '人机验证已通过'
            : status === 'verifying'
            ? '正在执行无感安全校验...'
            : '点击确认您是真人'}
        </span>
      </div>

      <div className="flex items-center gap-1 text-[10px] text-neutral-400">
        <ShieldCheck className="h-3.5 w-3.5 text-[#F38020]" />
        <span>Turnstile / PoW</span>
      </div>
    </button>
  );
}
