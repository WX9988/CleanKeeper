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
  const webviewRef = useRef<HTMLElement | null>(null);
  const onTokenChangeRef = useRef(onTokenChange);
  onTokenChangeRef.current = onTokenChange;

  const useCloudTurnstile = Boolean(
    authConfig?.turnstileVerifyUrl && authConfig?.turnstileSiteKey
  );

  useEffect(() => {
    setStatus('idle');
    onTokenChangeRef.current(null);
  }, [resetSignal]);

  useEffect(() => {
    if (!useCloudTurnstile || !webviewRef.current) return;
    const el = webviewRef.current;
    const onIpc = (ev: Event & { channel?: string; args?: unknown[] }) => {
      if (ev.channel !== 'ck-turnstile') return;
      const payload = (ev.args && ev.args[0]) as { type?: string; token?: string } | undefined;
      if (!payload) return;
      if (payload.type === '__CK_TURNSTILE__' && typeof payload.token === 'string' && payload.token.trim()) {
        setStatus('verified');
        onTokenChangeRef.current(payload.token.trim());
      } else if (payload.type === '__CK_TURNSTILE_EXPIRED__' || payload.type === '__CK_TURNSTILE_ERROR__') {
        setStatus('idle');
        onTokenChangeRef.current(null);
      }
    };
    el.addEventListener('ipc-message', onIpc as EventListener);
    return () => {
      el.removeEventListener('ipc-message', onIpc as EventListener);
    };
  }, [useCloudTurnstile, resetSignal]);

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
    )}&action=otp_auth`;
    return (
      <div className="overflow-hidden rounded-xl border border-[#E5E5EA] bg-[#F9F9FB] dark:border-[#3A3A3C] dark:bg-[#242426]">
        <webview
          key={resetSignal}
          ref={webviewRef as React.RefObject<never>}
          src={src}
          preload={authConfig.verifyPreloadUrl}
          className="h-[68px] w-full"
        />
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
