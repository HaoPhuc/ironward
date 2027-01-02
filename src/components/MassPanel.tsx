'use client';

// The "last shot" panel, which really loses the mass that became energy: the
// piece missing from its corner has exactly that share of the panel's area.
// The piece breaks off, travels to the Q number and turns into it.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

interface MassPanelProps {
  /** Share of the reactants' mass that left; null or ≤ 0 leaves the panel whole. */
  fraction: number | null;
  /** Changes with every shot, so each one breaks its own piece. */
  shotKey: unknown;
  children: ReactNode;
}

// A rough break from the top edge to the right edge, before scaling. Points are
// distances (left from the corner, down from the corner).
const BREAK: Array<[number, number]> = [
  [1, 0],
  [0.83, 0.1],
  [0.74, 0.31],
  [0.52, 0.42],
  [0.41, 0.64],
  [0.17, 0.77],
  [0, 1],
];

/** Area of the unit piece, corner included (shoelace). */
const UNIT_AREA = (() => {
  const pts: Array<[number, number]> = [[0, 0], ...BREAK];
  const twice = pts.reduce((s, [x, y], i) => {
    const [x2, y2] = pts[(i + 1) % pts.length];
    return s + x * y2 - x2 * y;
  }, 0);
  return Math.abs(twice) / 2;
})();

export default function MassPanel({ fraction, shotKey, children }: MassPanelProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const pieceRef = useRef<SVGSVGElement | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setBox({ w: el.offsetWidth, h: el.offsetHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const lost = fraction !== null && fraction > 0 && box.w > 0;
  const size = lost ? Math.sqrt((fraction * box.w * box.h) / UNIT_AREA) : 0;
  const edge = BREAK.map(([l, d]) => [box.w - l * size, d * size]);
  const line = edge.map(([x, y]) => `${x.toFixed(2)}px ${y.toFixed(2)}px`).join(', ');
  const points = BREAK.map(([l, d]) => `${((1 - l) * size).toFixed(2)},${(d * size).toFixed(2)}`).join(' ');

  // the piece flies to the number; the number arrives as it lands
  useEffect(() => {
    const el = ref.current;
    const piece = pieceRef.current;
    const num = el?.querySelector<HTMLElement>('.q-num');
    if (!el || !piece || !num) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const a = piece.getBoundingClientRect();
    const b = num.getBoundingClientRect();
    const dx = b.left + b.width / 2 - (a.left + a.width / 2);
    const dy = b.top + b.height / 2 - (a.top + a.height / 2);
    const flight = piece.animate(
      [
        { opacity: 1, transform: 'none' },
        { opacity: 1, transform: 'translate(9px, -7px) rotate(9deg)', offset: 0.28 },
        { opacity: 1, transform: `translate(${dx}px, ${dy}px) rotate(-70deg) scale(1.5)`, offset: 0.86 },
        { opacity: 0, transform: `translate(${dx}px, ${dy}px) rotate(-80deg) scale(3)` },
      ],
      { duration: 1150, easing: 'cubic-bezier(0.5, 0, 0.2, 1)' }
    );
    const arrival = num.animate(
      [
        { opacity: 0, transform: 'scale(0.7)' },
        { opacity: 0, transform: 'scale(0.7)', offset: 0.7 },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 1250, easing: 'ease-out' }
    );
    return () => {
      flight.cancel();
      arrival.cancel();
    };
    // `lost` turns true once the panel has been measured
  }, [shotKey, lost]);

  return (
    <div className="mass-panel">
      <div
        ref={ref}
        className="panel"
        style={lost ? { clipPath: `polygon(0 0, ${line}, 100% 100%, 0 100%)` } : undefined}
      >
        {children}
      </div>
      {lost && (
        <>
          <svg className="mass-edge" width={size} height={size} aria-hidden="true">
            <polyline points={points} />
          </svg>
          <svg ref={pieceRef} className="mass-piece" width={size} height={size} aria-hidden="true">
            <polygon points={`${points} ${size.toFixed(2)},0`} />
          </svg>
        </>
      )}
    </div>
  );
}
