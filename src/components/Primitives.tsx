import React from 'react';
import communityQrImg from '../assets/community-qr.png';

export function maskIp(ip: string | null | undefined, hidden: boolean): string {
  if (!ip) return '—';
  if (!hidden) return ip;
  const parts = ip.split('.');
  if (parts.length === 4) return `${parts[0]}.${parts[1]}.*.*`;
  return '••••:••••';
}

export function AppleSwitch({ checked, onChange }: { checked: boolean; onChange: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onChange}
      className={`relative inline-flex h-[22px] w-[38px] shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 ${
        checked ? 'bg-[#34C759] dark:bg-[#30D158]' : 'bg-neutral-300 dark:bg-neutral-700'
      }`}
    >
      <span
        className={`inline-block h-[18px] w-[18px] transform rounded-full bg-white shadow-sm transition-transform duration-200 ${
          checked ? 'translate-x-[18px]' : 'translate-x-[2px]'
        }`}
      />
    </button>
  );
}

export function StatusPill({
  tone,
  text,
}: {
  tone: 'green' | 'amber' | 'red' | 'neutral' | 'blue';
  text: string;
}) {
  const styles: Record<typeof tone, string> = {
    green: 'bg-[#34C759]/15 text-[#1f8b3c] dark:text-[#30D158]',
    amber: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
    red: 'bg-[#FF3B30]/15 text-[#d72b22] dark:text-[#FF6961]',
    blue: 'bg-[#007AFF]/12 text-[#007AFF] dark:text-[#0A84FF]',
    neutral: 'bg-neutral-200/75 text-neutral-600 dark:bg-neutral-700/80 dark:text-neutral-300',
  };
  return (
    <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium ${styles[tone]}`}>
      {text}
    </span>
  );
}

export function CommunityQrCode({ size = 224, srcUrl }: { size?: number; srcUrl?: string }) {
  const [src, setSrc] = React.useState(srcUrl || communityQrImg);
  React.useEffect(() => {
    setSrc(srcUrl || communityQrImg);
  }, [srcUrl]);

  return (
    <div
      style={{ width: size }}
      className="overflow-hidden rounded-2xl border border-[#E6E8EC] bg-white p-2 shadow-sm dark:border-[#3A3A3C]"
    >
      <img
        src={src}
        onError={() => setSrc(communityQrImg)}
        alt="AI 交流社群微信二维码"
        draggable={false}
        className="h-auto w-full rounded-xl object-contain"
      />
    </div>
  );
}
