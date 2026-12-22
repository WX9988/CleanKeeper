import React from 'react';

const MONOGRAM_PALETTE = [
  { bg: '#EEF4FF', fg: '#2563EB' },
  { bg: '#ECFDF3', fg: '#16A34A' },
  { bg: '#FFF4EB', fg: '#EA580C' },
  { bg: '#F3EFFE', fg: '#7C3AED' },
  { bg: '#FEF2F2', fg: '#DC2626' },
  { bg: '#ECFEFF', fg: '#0891B2' },
];

function pickMonogram(name: string) {
  const clean = (name || '?').trim();
  const ch = clean.charAt(0).toUpperCase() || '?';
  let hash = 0;
  for (let i = 0; i < clean.length; i += 1) {
    hash = (hash * 31 + clean.charCodeAt(i)) | 0;
  }
  const tone = MONOGRAM_PALETTE[Math.abs(hash) % MONOGRAM_PALETTE.length];
  return { ch, ...tone };
}

export function OfficialAppIcon({
  appId,
  name,
  iconDataUrl,
  size = 28,
}: {
  appId: string;
  name: string;
  iconDataUrl?: string;
  size?: number;
}) {
  if (iconDataUrl) {
    return (
      <img
        src={iconDataUrl}
        alt={name}
        width={size}
        height={size}
        className="shrink-0 rounded-lg object-contain"
        style={{ width: size, height: size }}
      />
    );
  }

  const lower = `${appId} ${name}`.toLowerCase();

  if (lower.includes('claude')) {
    return (
      <svg width={size} height={size} viewBox="0 0 32 32" className="shrink-0 rounded-lg">
        <rect width="32" height="32" rx="8" fill="#D97757" />
        <g transform="translate(5.5 5.5) scale(0.875)">
          <path
            fill="#FFFFFF"
            d="m4.714 15.956l4.718-2.648l.079-.23l-.08-.128h-.23l-.79-.048l-2.695-.073l-2.337-.097l-2.265-.122l-.57-.121l-.535-.704l.055-.353l.48-.321l.685.06l1.518.104l2.277.157l1.651.098l2.447.255h.389l.054-.158l-.133-.097l-.103-.098l-2.356-1.596l-2.55-1.688l-1.336-.972l-.722-.491L2 6.223l-.158-1.008l.656-.722l.88.06l.224.061l.893.686l1.906 1.476l2.49 1.833l.364.304l.146-.104l.018-.072l-.164-.274l-1.354-2.446l-1.445-2.49l-.644-1.032l-.17-.619a3 3 0 0 1-.103-.729L6.287.133L6.7 0l.995.134l.42.364l.619 1.415L9.735 4.14l1.555 3.03l.455.898l.243.832l.09.255h.159V9.01l.127-1.706l.237-2.095l.23-2.695l.08-.76l.376-.91l.747-.492l.583.28l.48.685l-.067.444l-.286 1.851l-.558 2.903l-.365 1.942h.213l.243-.242l.983-1.306l1.652-2.064l.728-.82l.85-.904l.547-.431h1.032l.759 1.129l-.34 1.166l-1.063 1.347l-.88 1.142l-1.263 1.7l-.79 1.36l.074.11l.188-.02l2.853-.606l1.542-.28l1.84-.315l.832.388l.09.395l-.327.807l-1.967.486l-2.307.462l-3.436.813l-.043.03l.049.061l1.548.146l.662.036h1.62l3.018.225l.79.522l.473.638l-.08.485l-1.213.62l-1.64-.389l-3.825-.91l-1.31-.329h-.183v.11l1.093 1.068l2.003 1.81l2.508 2.33l.127.578l-.321.455l-.34-.049l-2.204-1.657l-.85-.747l-1.925-1.62h-.127v.17l.443.649l2.343 3.521l.122 1.08l-.17.353l-.607.213l-.668-.122l-1.372-1.924l-1.415-2.168l-1.141-1.943l-.14.08l-.674 7.254l-.316.37l-.728.28l-.607-.461l-.322-.747l.322-1.476l.388-1.924l.316-1.53l.285-1.9l.17-.632l-.012-.042l-.14.018l-1.432 1.967l-2.18 2.945l-1.724 1.845l-.413.164l-.716-.37l.066-.662l.401-.589l2.386-3.036l1.439-1.882l.929-1.086l-.006-.158h-.055L4.138 18.56l-1.13.146l-.485-.456l.06-.746l.231-.243l1.907-1.312Z"
          />
        </g>
      </svg>
    );
  }

  if (lower.includes('orca')) {
    return (
      <svg width={size} height={size} viewBox="0 0 32 32" className="shrink-0 rounded-lg">
        <rect width="32" height="32" rx="8" fill="#141517" />
        <g transform="translate(3.5 7.5) scale(0.078)">
          <path
            fill="#FFFFFF"
            d="m 171.15,177.67 c 23.82,-41.3 40.54,-66.85 49.51,-75.67 6.82,-6.7 10.07,-8.74 20.07,-12.54 34.58,-13.17 61.05,-26.79 72.37,-37.24 9.63,-8.89 9.34,-9.01 -23.44,-9.96 -35.72,-1.04 -43.73,0.42 -62.18,11.32 -16.72,9.88 -34.2,30.11 -42.75,49.47 -2.57,5.83 -14.81,44.31 -27.96,87.91 -2.86,9.48 -3.02,11.72 -0.86,11.72 0.44,0 7.3,-11.25 15.23,-25 z m -65.15,-8.32 c 7.33,-0.68 17.83,-2.5 23.33,-4.05 5.5,-1.55 12.25,-3.14 15,-3.53 2.75,-0.39 5,-0.95 5,-1.25 0,-0.3 2.15,-7.58 4.78,-16.19 8.49,-27.8 12.21,-40.42 21.14,-71.65 4.82,-16.87 11.24,-39.19 14.26,-49.6 5.13,-17.66 5.75,-23.07 2.64,-23.07 -1.85,0 -4.07,6.91 -16.72,52 -21.79,77.66 -20.81,74.74 -26.85,79.72 -7.59,6.26 -25.04,14.83 -36.11,17.73 -17.09,4.49 -33.41,3.87 -53.12,-2.02 -18.57,-5.54 -23.14,-5.8 -33.64,-1.9 -5.88,2.18 -9.86,5.04 -16.72,11.99 -4.95,5.02 -9,10.03 -9,11.13 0,1.75 5.93,2 46.33,1.96 25.48,-0.02 52.33,-0.6 59.67,-1.28 z M 246.03,33.97 c 12.18,-3.49 15.77,-7.9 9.64,-11.84 -10.19,-6.55 -36.2,-1.77 -41.19,7.56 -1.26,2.35 -0.99,3.2 1.68,5.38 2.69,2.19 4.6,2.48 12.54,1.88 5.15,-0.39 12.95,-1.73 17.33,-2.98 z"
          />
        </g>
      </svg>
    );
  }

  if (lower.includes('cursor')) {
    return (
      <svg width={size} height={size} viewBox="0 0 32 32" className="shrink-0 rounded-lg">
        <rect width="32" height="32" rx="8" fill="#18181B" />
        <polygon points="16,5 25.5,10.5 25.5,21.5 16,27 6.5,21.5 6.5,10.5" fill="#27272A" stroke="#E4E4E7" strokeWidth="1.2" />
        <polygon points="16,5 25.5,10.5 16,16 6.5,10.5" fill="#FAFAFA" />
        <polygon points="16,16 25.5,10.5 25.5,21.5 16,27" fill="#A1A1AA" />
      </svg>
    );
  }

  if (lower.includes('chatgpt') || lower.includes('openai')) {
    return (
      <svg width={size} height={size} viewBox="0 0 32 32" className="shrink-0 rounded-lg">
        <rect width="32" height="32" rx="8" fill="#10A37F" />
        <g fill="none" stroke="#FFFFFF" strokeWidth="1.8" transform="translate(16 16)">
          <circle cx="0" cy="-4.5" r="4.2" />
          <circle cx="3.9" cy="-2.2" r="4.2" />
          <circle cx="3.9" cy="2.2" r="4.2" />
          <circle cx="0" cy="4.5" r="4.2" />
          <circle cx="-3.9" cy="2.2" r="4.2" />
          <circle cx="-3.9" cy="-2.2" r="4.2" />
        </g>
      </svg>
    );
  }

  if (lower.includes('telegram')) {
    return (
      <svg width={size} height={size} viewBox="0 0 32 32" className="shrink-0 rounded-lg">
        <rect width="32" height="32" rx="8" fill="#229ED9" />
        <path d="M23.5 9.5L7.8 15.6c-1.1.4-1.1 1.1-.2 1.4l4 1.2 9.3-5.9c.4-.3.8-.1.5.2l-7.5 6.8-.3 4.1c.4 0 .6-.2.9-.4l2.1-2 4.3 3.2c.8.4 1.4.2 1.6-.7l2.8-13.2c.3-1.1-.4-1.6-1.8-1.1z" fill="#FFFFFF" />
      </svg>
    );
  }

  if (lower.includes('discord')) {
    return (
      <svg width={size} height={size} viewBox="0 0 32 32" className="shrink-0 rounded-lg">
        <rect width="32" height="32" rx="8" fill="#5865F2" />
        <path
          d="M22.2 10.6c-1.2-.5-2.4-.9-3.7-1.1-.2.3-.3.7-.5 1a14 14 0 00-4 0c-.1-.3-.3-.7-.5-1-1.3.2-2.5.6-3.7 1.1-2.3 3.5-3 6.9-2.7 10.2 1.5 1.1 3 1.8 4.5 2.3.4-.5.7-1.1 1-1.7-.5-.2-1.1-.5-1.6-.8l.4-.3c3 1.4 6.4 1.4 9.4 0l.4.3c-.5.3-1.1.6-1.6.8.3.6.6 1.2 1 1.7 1.5-.5 3-1.2 4.5-2.3.4-3.9-.6-7.2-2.7-10.2z"
          fill="#FFFFFF"
        />
        <circle cx="13" cy="17.2" r="1.4" fill="#5865F2" />
        <circle cx="19" cy="17.2" r="1.4" fill="#5865F2" />
      </svg>
    );
  }

  if (lower.includes('chrome')) {
    return (
      <svg width={size} height={size} viewBox="0 0 32 32" className="shrink-0 rounded-lg">
        <rect width="32" height="32" rx="8" fill="#F8FAFC" />
        <circle cx="16" cy="16" r="10" fill="#FBBC05" />
        <path d="M16 6a10 10 0 019 5.5H16z" fill="#EA4335" />
        <path d="M7.3 11A10 10 0 0016 26l4.3-7.5-4.3-2.5z" fill="#34A853" />
        <circle cx="16" cy="16" r="4.5" fill="#FFFFFF" />
        <circle cx="16" cy="16" r="3.4" fill="#4285F4" />
      </svg>
    );
  }

  if (lower.includes('微信') || lower.includes('weixin') || lower.includes('wechat')) {
    return (
      <svg width={size} height={size} viewBox="0 0 32 32" className="shrink-0 rounded-lg">
        <rect width="32" height="32" rx="8" fill="#07C160" />
        <ellipse cx="13.5" cy="14" rx="6.8" ry="5.5" fill="#FFFFFF" />
        <circle cx="11.3" cy="13.3" r="1" fill="#07C160" />
        <circle cx="15.7" cy="13.3" r="1" fill="#07C160" />
        <ellipse cx="19.8" cy="19.2" rx="5.5" ry="4.5" fill="#DCFCE7" />
        <circle cx="18.1" cy="18.8" r="0.9" fill="#07C160" />
        <circle cx="21.5" cy="18.8" r="0.9" fill="#07C160" />
      </svg>
    );
  }

  if (lower.includes('飞书') || lower.includes('feishu') || lower.includes('lark')) {
    return (
      <svg width={size} height={size} viewBox="0 0 32 32" className="shrink-0 rounded-lg">
        <rect width="32" height="32" rx="8" fill="#00D6B9" />
        <path d="M9 12l13-4-4 13-9-9z" fill="#3370FF" />
        <path d="M9 12l9 9-6 3-3-12z" fill="#FFFFFF" fillOpacity="0.9" />
      </svg>
    );
  }

  if (lower.includes('剪映') || lower.includes('jianying')) {
    return (
      <svg width={size} height={size} viewBox="0 0 32 32" className="shrink-0 rounded-lg">
        <rect width="32" height="32" rx="8" fill="#111111" />
        <path
          d="M9 10.5l14 11M9 21.5l14-11"
          stroke="#FFFFFF"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
        <rect x="8.5" y="13.2" width="15" height="5.6" rx="1.8" fill="none" stroke="#FFFFFF" strokeWidth="1.6" />
      </svg>
    );
  }

  if (lower.includes('edge') || lower.includes('msedge')) {
    return (
      <svg width={size} height={size} viewBox="0 0 32 32" className="shrink-0 rounded-lg">
        <rect width="32" height="32" rx="8" fill="#EFF6FF" />
        <circle cx="16" cy="16" r="10" fill="#0078D4" />
        <path d="M16 6a10 10 0 019.6 7.2c-2.2-1.8-5.3-2.2-8.2-1.2-3.4 1.2-5 4.4-4 7.4.8 2.4 3.4 4 6.4 3.6a10 10 0 01-13.8-7A10 10 0 0116 6z" fill="#34D399" />
      </svg>
    );
  }

  if (lower.includes('vscode') || lower.includes('vs code')) {
    return (
      <svg width={size} height={size} viewBox="0 0 32 32" className="shrink-0 rounded-lg">
        <rect width="32" height="32" rx="8" fill="#007ACC" />
        <path d="M22 7l3 1.5v15L22 25l-9-7.5L9.5 20.5 7 19.2v-6.4l2.5-1.3L13 14.5 22 7z" fill="#FFFFFF" />
      </svg>
    );
  }

  const mono = pickMonogram(name);
  return (
    <span
      style={{ width: size, height: size, backgroundColor: mono.bg, color: mono.fg }}
      className="inline-flex shrink-0 items-center justify-center rounded-lg text-[13px] font-semibold select-none"
    >
      {mono.ch}
    </span>
  );
}
