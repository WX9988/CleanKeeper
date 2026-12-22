import React, { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Info } from 'lucide-react';

export function HoverTip({
  text,
  children,
  align = 'center',
}: {
  text: string;
  children: React.ReactNode;
  align?: 'left' | 'center' | 'right';
}) {
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const tipRef = useRef<HTMLSpanElement | null>(null);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) {
      setCoords(null);
      return;
    }
    const updatePosition = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const tipW = tipRef.current?.offsetWidth || 220;
      const tipH = tipRef.current?.offsetHeight || 36;
      const margin = 8;

      let left =
        align === 'left'
          ? rect.left
          : align === 'right'
          ? rect.right - tipW
          : rect.left + rect.width / 2 - tipW / 2;

      left = Math.max(margin, Math.min(window.innerWidth - tipW - margin, left));

      let top = rect.top - tipH - 8;
      if (top < margin) {
        top = rect.bottom + 8;
      }

      setCoords({ top, left });
    };

    updatePosition();
    const raf = requestAnimationFrame(updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    window.addEventListener('resize', updatePosition);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', updatePosition, true);
      window.removeEventListener('resize', updatePosition);
    };
  }, [open, align, text]);

  return (
    <span
      ref={triggerRef}
      className="relative inline-flex items-center"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      {children}
      {open &&
        createPortal(
          <span
            ref={tipRef}
            role="tooltip"
            style={{
              position: 'fixed',
              top: coords ? coords.top : -9999,
              left: coords ? coords.left : -9999,
              opacity: coords ? 1 : 0,
            }}
            className="pointer-events-none z-[9999] w-max max-w-[260px] rounded-lg border border-neutral-200/80 bg-neutral-900/95 px-2.5 py-1.5 text-[11px] font-normal leading-relaxed text-white shadow-xl backdrop-blur dark:border-neutral-700 dark:bg-neutral-800"
          >
            {text}
          </span>,
          document.body
        )}
    </span>
  );
}

export function InfoTip({
  text,
  align = 'center',
}: {
  text: string;
  align?: 'left' | 'center' | 'right';
}) {
  return (
    <HoverTip text={text} align={align}>
      <Info className="h-3.5 w-3.5 cursor-help text-neutral-400 transition-colors hover:text-neutral-600 dark:hover:text-neutral-200" />
    </HoverTip>
  );
}
