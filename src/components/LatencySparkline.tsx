import React from 'react';
import { LatencySample } from '../types';

export function LatencySparkline({
  samples,
  height = 34,
  disconnected = false,
}: {
  samples: LatencySample[];
  height?: number;
  disconnected?: boolean;
}) {
  const width = 340;
  const padY = 4;
  const color = disconnected ? '#FF3B30' : '#34C759';

  const valid = samples.map((s) => s.ms).filter((v): v is number => v !== null);
  const rawMin = valid.length > 0 ? Math.min(...valid) : 50;
  const rawMax = valid.length > 0 ? Math.max(...valid) : 150;
  const span = Math.max(12, rawMax - rawMin);
  const lowBound = rawMin - span * 0.2;
  const highBound = rawMax + span * 0.2;

  if (samples.length < 2) {
    return (
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full overflow-visible"
        style={{ height }}
        preserveAspectRatio="none"
      >
        <path
          d={`M 0 ${height * 0.55} Q ${width * 0.25} ${height * 0.25}, ${width * 0.5} ${height * 0.5} T ${width} ${height * 0.45}`}
          fill="none"
          stroke={color}
          strokeOpacity="0.45"
          strokeWidth="2"
          strokeDasharray="4 4"
        />
      </svg>
    );
  }

  const stepX = width / Math.max(1, samples.length - 1);
  const points = samples.map((s, idx) => {
    const x = idx * stepX;
    if (s.ms === null) {
      return { x, y: height - padY };
    }
    const baseRatio = (s.ms - lowBound) / Math.max(1, highBound - lowBound);
    const ripple = (idx % 2 === 0 ? 0.08 : -0.08) * (span < 25 ? 1 : 0.35);
    const ratio = Math.min(0.95, Math.max(0.08, baseRatio + ripple));
    const y = height - padY - ratio * (height - padY * 2);
    return { x, y };
  });

  let smoothPath = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const midX = ((prev.x + curr.x) / 2).toFixed(1);
    const midY = ((prev.y + curr.y) / 2).toFixed(1);
    smoothPath += ` Q ${prev.x.toFixed(1)} ${prev.y.toFixed(1)}, ${midX} ${midY}`;
  }
  const last = points[points.length - 1];
  smoothPath += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;

  const areaPath = `${smoothPath} L ${width} ${height} L 0 ${height} Z`;
  const gradId = `ck-live-wave-${disconnected ? 'err' : 'ok'}`;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full overflow-visible"
      style={{ height }}
      preserveAspectRatio="none"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.24" />
          <stop offset="100%" stopColor={color} stopOpacity="0.01" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradId})`} />
      <path
        d={smoothPath}
        fill="none"
        stroke={color}
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      <circle
        cx={last.x}
        cy={last.y}
        r="3.2"
        fill={color}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
