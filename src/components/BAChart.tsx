'use client';

// The binding-energy-per-nucleon chart: a thick black sketch curve on a cream
// panel, real nuclides from the table plotted as dots, an orange tick at the
// iron peak. Mini variant marks reactants and products of the last shot.

import { NUCLIDES, TRAY_ORDER, ba } from '../data/nuclei.ts';
import { baCurveSamples } from '../lib/baCurve.ts';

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

const W = 580;
const H = 350;
const PAD = { l: 52, r: 18, t: 16, b: 44 };
const A_MAX = 240;
const BA_MAX = 9.5;

function x(a: number, width = W): number {
  const w = width;
  return PAD.l + (a / A_MAX) * (w - PAD.l - PAD.r);
}
function y(b: number, height = H): number {
  const h = height;
  return PAD.t + (1 - b / BA_MAX) * (h - PAD.t - PAD.b);
}

export default function BAChart({ markers = [], arrows = [], mini = false }: BAChartProps) {
  const width = mini ? 320 : W;
  const height = mini ? 200 : H;
  const sx = (a: number) => x(a, width);
  const sy = (b: number) => y(b, height);

  const samples = baCurveSamples();
  const path = samples
    .map(([a, b], i) => `${i === 0 ? 'M' : 'L'}${sx(a).toFixed(1)},${sy(b).toFixed(1)}`)
    .join(' ');

  const dotNuclides = mini
    ? []
    : TRAY_ORDER.filter((id) => id !== 'n' && id !== 'p');

  return (
    <figure className={`ba-chart${mini ? ' ba-chart-mini' : ''}`}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Binding energy per nucleon against mass number, sketch curve with table dots"
      >
        <rect
          x={PAD.l}
          y={PAD.t}
          width={width - PAD.l - PAD.r}
          height={height - PAD.t - PAD.b}
          fill="var(--cream-panel)"
          stroke="var(--rule)"
          strokeWidth="1.5"
        />
        {/* faint horizontal rules */}
        {[2, 4, 6, 8].map((b) => (
          <g key={b}>
            <line
              x1={PAD.l}
              x2={width - PAD.r}
              y1={sy(b)}
              y2={sy(b)}
              stroke="var(--rule)"
              strokeWidth="1"
            />
            <text x={PAD.l - 8} y={sy(b) + 4} textAnchor="end" className="chart-tick">
              {b}
            </text>
          </g>
        ))}
        {/* axis ticks */}
        {[0, 60, 120, 180, 240].map((a) => (
          <text key={a} x={sx(a)} y={height - PAD.b + 18} textAnchor="middle" className="chart-tick">
            {a}
          </text>
        ))}
        <text x={sx(120)} y={height - 6} textAnchor="middle" className="chart-axis">
          mass number A
        </text>
        <text
          x={14}
          y={sy(5)}
          textAnchor="middle"
          className="chart-axis"
          transform={`rotate(-90 14 ${sy(5)})`}
        >
          B/A (MeV per nucleon)
        </text>

        {/* the sketch curve */}
        <path d={path} fill="none" stroke="var(--ink)" strokeWidth={mini ? 3 : 4.5} strokeLinecap="round" />

        {/* iron peak tick */}
        <line
          x1={sx(56)}
          x2={sx(56)}
          y1={sy(9.4)}
          y2={sy(8.2)}
          stroke="var(--accent)"
          strokeWidth="3.5"
        />
        {!mini && (
          <text x={sx(56) + 6} y={sy(9.3)} className="chart-note">
            iron peak
          </text>
        )}

        {/* table dots */}
        {dotNuclides.map((id) => {
          const n = NUCLIDES[id];
          const peak = id === 'Fe56' || id === 'Ni62';
          return (
            <circle
              key={id}
              cx={sx(n.A)}
              cy={sy(ba(n))}
              r={mini ? 3 : 5}
              fill={peak ? 'var(--accent)' : 'var(--ink)'}
            />
          );
        })}
        {!mini && (
          <>
            <text x={sx(62) + 8} y={sy(8.8) - 8} className="chart-note">
              Ni-62
            </text>
            <text x={sx(235) - 6} y={sy(7.59) - 12} textAnchor="end" className="chart-note">
              U-235
            </text>
          </>
        )}

        {/* arrows (fission: U-235 up toward the fragments) */}
        {arrows.map((arr, i) => {
          const x1 = sx(arr.fromA);
          const y1 = sy(arr.fromBa);
          const x2 = sx(arr.toA);
          const y2 = sy(arr.toBa);
          const angle = Math.atan2(y2 - y1, x2 - x1);
          const head = 9;
          const bx = x2 - head * Math.cos(angle);
          const by = y2 - head * Math.sin(angle);
          return (
            <g key={i}>
              <line x1={x1} y1={y1} x2={bx} y2={by} stroke="var(--accent)" strokeWidth="2.5" />
              <polygon
                points={`${x2},${y2} ${bx + head * 0.5 * Math.cos(angle + Math.PI / 2)},${by + head * 0.5 * Math.sin(angle + Math.PI / 2)} ${bx + head * 0.5 * Math.cos(angle - Math.PI / 2)},${by + head * 0.5 * Math.sin(angle - Math.PI / 2)}`}
                fill="var(--accent)"
              />
            </g>
          );
        })}

        {/* shot markers */}
        {markers.map((m, i) => (
          <g key={`${m.label}-${i}`}>
            <circle
              cx={sx(m.a)}
              cy={sy(m.ba)}
              r={mini ? 5 : 7}
              fill={m.kind === 'product' ? 'var(--accent)' : 'var(--paper)'}
              stroke="var(--ink)"
              strokeWidth="2.5"
            />
            <text x={sx(m.a)} y={sy(m.ba) - 12} textAnchor="middle" className="chart-note">
              {m.label}
            </text>
          </g>
        ))}
      </svg>
    </figure>
  );
}
