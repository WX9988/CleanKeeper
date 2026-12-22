import React from 'react';
import logoPng from '../assets/logo.png';

export function CleanKeeperLogo({ size = 28 }: { size?: number }) {
  return (
    <img
      src={logoPng}
      alt="CleanKeeper"
      width={size}
      height={size}
      draggable={false}
      style={{ width: size, height: size }}
      className="shrink-0 rounded-full object-contain drop-shadow-[0_1px_2px_rgba(0,0,0,0.08)]"
    />
  );
}
