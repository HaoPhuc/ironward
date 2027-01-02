'use client';

// The binding-energy-per-nucleon chart: a sketch curve with the table's real
// nuclides as dots and the iron peak lit. The A axis is stretched at the light
// end (square-root scale) so D, T, He and B do not pile up on one another; the
// caption says so. Mini variant marks reactants and products of the last shot.

import { useEffect, useId, useRef, useState } from 'react';
import { NUCLIDES, ba } from '../data/nuclei.ts';
import type { NuclideId } from '../data/nuclei.ts';
import { baSketch } from '../lib/baCurve.ts';

export interface ChartMarker {
  a: number;
  ba: number;
  label: string;
  kind: 'reactant' | 'product';
}

export interface ChartArrow {
  fromA: number;
  fromBa: number;
  toA: number;
  toBa: number;
}

interface BAChartProps {
  markers?: ChartMarker[];
  arrows?: ChartArrow[];
  mini?: boolean;
}

const A_MAX = 240;
const BA_MAX = 9.8;
const STEPS = 160;

/** Where each table dot's name sits, so neighbours never collide. */
const DOT_LABELS: Array<{
  id: NuclideId;
  text: string;
  dx: number;
  dy: number;
  anchor: 'start' | 'middle' | 'end';
}> = [
  { id: 'D', text: 'D', dx: 11, dy: 5, anchor: 'start' },
  { id: 'T', text: 'T', dx: -11, dy: -3, anchor: 'end' },
  { id: 'He3', text: 'He-3', dx: 11, dy: 10, anchor: 'start' },
  { id: 'He4', text: 'He-4', dx: -10, dy: -8, anchor: 'end' },
  { id: 'B11', text: 'B-11', dx: 4, dy: 22, anchor: 'middle' },
  { id: 'C12', text: 'C-12', dx: -2, dy: -13, anchor: 'middle' },
  { id: 'Fe56', text: 'Fe-56', dx: -4, dy: -14, anchor: 'end' },
  { id: 'Ni62', text: 'Ni-62', dx: 4, dy: -14, anchor: 'start' },
  { id: 'U235', text: 'U-235', dx: 6, dy: -14, anchor: 'end' },
  { id: 'U238', text: 'U-238', dx: 6, dy: 24, anchor: 'end' },
];

export default function BAChart({ markers = [], arrows = [], mini = false }: BAChartProps) {
  const figRef = useRef<HTMLElement | null>(null);
  const gid = useId();
  const [width, setWidth] = useState(mini ? 340 : 960);

  // Draw at the real pixel width, so the lettering keeps its size on a phone.
  useEffect(() => {
    const el = figRef.current;
    if (!el || !('ResizeObserver' in window)) return;
    const ro = new ResizeObserver(([entry]) => {
      const w = Math.round(entry.contentRect.width);
      if (w > 0) setWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const height = mini ? 210 : Math.round(Math.max(280, Math.min(430, width * 0.42)));
  const pad = mini ? { l: 34, r: 14, t: 18, b: 34 } : { l: 48, r: 18, t: 22, b: 46 };
  const compact = width < 520;

  const span = Math.sqrt(A_MAX) - 1;
  const sx = (a: number) =>
    pad.l + ((Math.sqrt(Math.max(1, a)) - 1) / span) * (width - pad.l - pad.r);
  const sy = (b: number) => pad.t + (1 - b / BA_MAX) * (height - pad.t - pad.b);
  const floor = sy(0);

  const line = Array.from({ length: STEPS + 1 }, (_, i) => {
    const a = (1 + (span * i) / STEPS) ** 2;
    return `${sx(a).toFixed(1)},${sy(baSketch(a)).toFixed(1)}`;
  });
  const path = `M${line.join('L')}`;
  const area = `${path}L${sx(A_MAX)},${floor}L${sx(1)},${floor}Z`;
  const ironX = (sx(56) + sx(62)) / 2;

  // Shot labels: drop repeats, and flip a label under its dot if it would
  // print over one already placed.
  const placed: Array<{ x: number; y: number; w: number }> = [];
  const shotMarkers = markers
    .filter(
      (m, i) => markers.findIndex((o) => o.label === m.label && o.kind === m.kind) === i
    )
    .map((m) => {
      const mx = sx(m.a);
      const w = m.label.length * 6.6;
      const x = Math.min(width - pad.r - w / 2, Math.max(pad.l + w / 2 - 6, mx));
      const above = sy(m.ba) - 13;
      const hit = placed.some((p) => Math.abs(p.x - x) < (p.w + w) / 2 + 4 && Math.abs(p.y - above) < 13);
      const y = hit ? sy(m.ba) + 22 : above;
      placed.push({ x, y, w });
      return { ...m, mx, x, y };
    });

  return (
    <figure ref={figRef} className={`ba-chart${mini ? ' ba-chart-mini' : ''}`}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Binding energy per nucleon against mass number. The curve climbs steeply through the light nuclei, peaks near iron, and falls slowly toward uranium."
      >
        <defs>
          <linearGradient id={`${gid}line`} gradientUnits="userSpaceOnUse" x1={sx(1)} x2={sx(A_MAX)} y1="0" y2="0">
            <stop offset="0" stopColor="#33e6f0" />
            <stop offset="0.46" stopColor="#ffb35c" />
            <stop offset="1" stopColor="#9d6bff" />
          </linearGradient>
          <linearGradient id={`${gid}area`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#9d6bff" stopOpacity="0.3" />
            <stop offset="1" stopColor="#9d6bff" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={`${gid}iron`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#ffb35c" stopOpacity="0.4" />
            <stop offset="1" stopColor="#ffb35c" stopOpacity="0" />
          </linearGradient>
        </defs>

        {[2, 4, 6, 8].map((b) => (
          <g key={b}>
            <line x1={pad.l} x2={width - pad.r} y1={sy(b)} y2={sy(b)} className="chart-grid" />
            <text x={pad.l - 9} y={sy(b) + 4} textAnchor="end" className="chart-tick">
              {/* on a phone the He-4 label needs this spot */}
              {b === 8 && compact && !mini ? '' : b}
            </text>
          </g>
        ))}
        <line x1={pad.l} x2={width - pad.r} y1={floor} y2={floor} className="chart-base" />
        {(mini || compact ? [4, 20, 56, 120, 235] : [2, 4, 12, 30, 56, 100, 160, 235]).map((a) => (
          <text key={a} x={sx(a)} y={floor + 18} textAnchor="middle" className="chart-tick">
            {a}
          </text>
        ))}
        {!mini && (
          <>
            <text x={(pad.l + width - pad.r) / 2} y={height - 6} textAnchor="middle" className="chart-axis">
              Mass number A
            </text>
            <text x={13} y={sy(4.6)} textAnchor="middle" className="chart-axis" transform={`rotate(-90 13 ${sy(4.6)})`}>
              B/A (MeV per nucleon)
            </text>
          </>
        )}

        <rect
          x={ironX - (mini ? 9 : 24)}
          width={mini ? 18 : 48}
          y={sy(baSketch(58))}
          height={floor - sy(baSketch(58))}
          fill={`url(#${gid}iron)`}
        />
        <path d={area} fill={`url(#${gid}area)`} />
        <path d={path} fill="none" stroke={`url(#${gid}line)`} strokeWidth={mini ? 3 : 4} strokeLinecap="round" strokeLinejoin="round" />

        {/* the whole lesson in two arrows */}
        {!mini && (
          <g className="chart-toward">
            {[
              { from: compact ? 9 : 13, to: 46, text: compact ? 'Fusion' : 'Fusion releases energy' },
              { from: 222, to: 74, text: compact ? 'Fission' : 'Fission releases energy' },
            ].map(({ from, to, text }) => {
              const x1 = sx(from);
              const x2 = sx(to);
              const d = Math.sign(x2 - x1);
              const yy = sy(4);
              return (
                <g key={text}>
                  <line x1={x1} x2={x2 - d * 9} y1={yy} y2={yy} />
                  <polygon points={`${x2},${yy} ${x2 - d * 12},${yy - 6} ${x2 - d * 12},${yy + 6}`} />
                  <text x={(x1 + x2) / 2} y={yy - 12} textAnchor="middle">
                    {text}
                  </text>
                </g>
              );
            })}
          </g>
        )}

        {!mini &&
          DOT_LABELS.map(({ id, text, dx, dy, anchor }) => {
            const n = NUCLIDES[id];
            const peak = id === 'Fe56' || id === 'Ni62';
            return (
              <g key={id}>
                <circle cx={sx(n.A)} cy={sy(ba(n))} r={5} className={peak ? 'chart-dot chart-dot-peak' : 'chart-dot'} />
                <text
                  x={sx(n.A) + dx}
                  y={sy(ba(n)) + dy}
                  textAnchor={anchor}
                  className={peak ? 'chart-note chart-note-peak' : 'chart-note'}
                >
                  {text}
                </text>
              </g>
            );
          })}

        {arrows.map((arr, i) => {
          const x1 = sx(arr.fromA);
          const y1 = sy(arr.fromBa);
          const x2 = sx(arr.toA);
          const y2 = sy(arr.toBa);
          const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
          return (
            <g key={i} className="chart-arrow">
              <line x1={x1} y1={y1} x2={x2} y2={y2} />
              <polygon points="0,0 -10,-5 -10,5" transform={`translate(${x2} ${y2}) rotate(${angle})`} />
            </g>
          );
        })}

        {shotMarkers.map((m) => (
          <g key={`${m.kind}-${m.label}`}>
            <circle cx={m.mx} cy={sy(m.ba)} r={5} className={`chart-shot chart-shot-${m.kind}`} />
            <text x={m.x} y={m.y} textAnchor="middle" className="chart-note">
              {m.label}
            </text>
          </g>
        ))}
      </svg>
    </figure>
  );
}
