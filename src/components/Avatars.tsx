import React from 'react';
import samImg from '../assets/avatars/sam.png';
import jensenImg from '../assets/avatars/jensen.png';
import darioImg from '../assets/avatars/dario.png';
import demisImg from '../assets/avatars/demis.png';
import karpathyImg from '../assets/avatars/karpathy.png';
import feifeiImg from '../assets/avatars/feifei.png';
import hintonImg from '../assets/avatars/hinton.png';
import muskImg from '../assets/avatars/musk.png';

export interface AvatarOption {
  id: string;
  label: string;
  src: string;
}

export const AVATAR_OPTIONS: AvatarOption[] = [
  { id: 'dario', label: '达里奥', src: darioImg },
  { id: 'jensen', label: '黄仁勋', src: jensenImg },
  { id: 'sam', label: '奥特曼', src: samImg },
  { id: 'demis', label: '哈萨比斯', src: demisImg },
  { id: 'karpathy', label: '卡帕西', src: karpathyImg },
  { id: 'feifei', label: '李飞飞', src: feifeiImg },
  { id: 'hinton', label: '辛顿', src: hintonImg },
  { id: 'musk', label: '马斯克', src: muskImg },
];

const LEGACY_MAP: Record<string, string> = {
  aurora: 'dario',
  whale: 'jensen',
  cat: 'sam',
  astro: 'demis',
  breeze: 'karpathy',
  nebula: 'feifei',
  fox: 'hinton',
  leaf: 'musk',
};

export function normalizeAvatarId(avatarId?: string): string {
  const mappedId = avatarId ? LEGACY_MAP[avatarId] || avatarId : 'dario';
  return AVATAR_OPTIONS.some((a) => a.id === mappedId) ? mappedId : AVATAR_OPTIONS[0].id;
}

export function getAvatarLabel(avatarId?: string): string {
  const normalized = normalizeAvatarId(avatarId);
  return (AVATAR_OPTIONS.find((a) => a.id === normalized) || AVATAR_OPTIONS[0]).label;
}

export function isPresetAvatarLabel(name?: string): boolean {
  const trimmed = (name || '').trim();
  return !trimmed || AVATAR_OPTIONS.some((a) => a.label === trimmed);
}

export function UserAvatar({ avatarId, size = 30 }: { avatarId?: string; size?: number }) {
  const normalized = normalizeAvatarId(avatarId);
  const found = AVATAR_OPTIONS.find((a) => a.id === normalized) || AVATAR_OPTIONS[0];
  return (
    <img
      src={found.src}
      alt={found.label}
      width={size}
      height={size}
      draggable={false}
      style={{ width: size, height: size }}
      className="inline-block shrink-0 rounded-full object-cover shadow-sm"
    />
  );
}
