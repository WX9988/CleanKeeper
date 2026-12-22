import React from 'react';

export function ScoreGauge({
  score,
  isWatching,
}: {
  score: number;
  isWatching?: boolean;
}) {
  const clamped = Math.max(0, Math.min(100, score));
  const size = 90;
  const ringThickness = 7;
  const center = size / 2;
  const orbitRadius = center - ringThickness / 2;

  const angleDeg = -90 + (clamped / 100) * 360;
  const angleRad = (angleDeg * Math.PI) / 180;
  const dotX = center + orbitRadius * Math.cos(angleRad);
  const dotY = center + orbitRadius * Math.sin(angleRad);

  const markerColor =
    clamped < 40 ? '#EA4335' : clamped < 70 ? '#F59E0B' : '#22C55E';

  return (
    <div
      className="relative flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
    >
      {isWatching && (
        <span className="absolute -inset-1 rounded-full bg-[#34C759]/10 animate-pulse" />
      )}

      <div
        className="relative rounded-full"
        style={{
          width: size,
          height: size,
          background:
            'conic-gradient(from 0deg, #EA4335 0deg, #F97316 90deg, #FACC15 180deg, #84CC16 260deg, #22C55E 345deg, #22C55E 360deg)',
          WebkitMaskImage: `radial-gradient(farthest-side, transparent calc(100% - ${ringThickness}px), #000 calc(100% - ${ringThickness - 0.5}px))`,
          maskImage: `radial-gradient(farthest-side, transparent calc(100% - ${ringThickness}px), #000 calc(100% - ${ringThickness - 0.5}px))`,
        }}
      />

      <span
        className="pointer-events-none absolute h-3.5 w-3.5 rounded-full border-[2.5px] border-white shadow-md transition-all duration-500 dark:border-[#242426]"
        style={{
          backgroundColor: markerColor,
          left: dotX - 7,
          top: dotY - 7,
        }}
      />

      <div className="pointer-events-none absolute flex flex-col items-center">
        <span className="text-[25px] font-bold leading-none tracking-tight text-neutral-900 dark:text-white">
          {clamped}
        </span>
      </div>
    </div>
  );
}
