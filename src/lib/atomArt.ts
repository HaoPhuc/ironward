// Ironward — atom rendering for the observation chamber.
// Nuclei are drawn as balls of sticking protons and neutrons with electrons
// orbiting outside. Schematic, but the counts are honest: Z protons, A−Z
// neutrons, up to 14 electrons shown.

import { NUCLIDES } from '../data/nuclei.ts';
import type { NuclideId } from '../data/nuclei.ts';

export const COLORS = {
  // protons run hot (plasma magenta), neutrons run cold (cyan-slate)
  proton: '#ff3d8f',
  protonRim: '#8a0f42',
  protonHot: '#ffb0cf',
  neutron: '#8aa2d6',
  neutronRim: '#33406b',
  neutronCool: '#c8d8f2',
  electron: '#5ce8ff',
  orbit: 'rgba(140, 190, 255, 0.22)',
  ballEdge: 'rgba(178, 156, 255, 0.55)',
  ballTop: '#261046',
  ballBottom: '#08031a',
  label: '#cfc4ee',
};

export function discR(A: number): number {
  return Math.min(44, 13 + 4.2 * Math.cbrt(A));
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export interface NucleonDot {
  dx: number;
  dy: number;
  proton: boolean;
}

export interface AtomArt {
  key: string;
  symbol: string;
  R: number;
  nucleons: NucleonDot[];
  /** r_n of one nucleon ball */
  rn: number;
  /** electrons shown, grouped by shell */
  shells: Array<{ radius: number; speed: number; count: number; phase0: number }>;
  electronCount: number;
}

const cache = new Map<string, AtomArt>();

/**
 * Build (and cache) the drawing plan for one nuclide or schematic fragment.
 * A/Z 0/0 with a custom symbol draws a schematic fragment cluster.
 */
export function getAtomArt(
  key: string,
  A: number,
  Z: number,
  symbol: string,
  radiusOverride?: number
): AtomArt {
  const hit = cache.get(key);
  if (hit) return hit;

  const R = radiusOverride ?? discR(A);
  const rnd = mulberry32(hashStr(key));
  const nucleons: NucleonDot[] = [];

  if (A <= 1) {
    nucleons.push({ dx: 0, dy: 0, proton: Z > 0 });
  } else {
    // Sunflower packing with golden angle + jitter, then a seeded shuffle
    // decides which dots are protons (exactly Z of them). Tight packing so
    // the ball reads as solid.
    const pts: Array<{ dx: number; dy: number }> = [];
    const golden = 2.39996323;
    for (let i = 0; i < A; i++) {
      const t = A === 1 ? 0 : i / (A - 1);
      const rad = R * 0.8 * Math.sqrt(t);
      const ang = i * golden + (rnd() - 0.5) * 0.22;
      pts.push({
        dx: rad * Math.cos(ang) + (rnd() - 0.5) * R * 0.05,
        dy: rad * Math.sin(ang) + (rnd() - 0.5) * R * 0.05,
      });
    }
    const order = pts.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    const protonSet = new Set(order.slice(0, Z));
    pts.forEach((p, i) => nucleons.push({ ...p, proton: protonSet.has(i) }));
  }

  const rn = A <= 1
    ? R * 0.85
    : Math.min(R * 0.5, Math.max(1.9, (R * 0.8) / (0.5 + 0.62 * Math.sqrt(A - 1))));

  // Electrons: at most 14 shown, on up to 3 shells.
  const shown = Math.min(Z, 14);
  const shellCount = Z <= 0 ? 0 : Z <= 2 ? 1 : Z <= 10 ? 2 : 3;
  const baseSpeeds = [1.7, -1.15, 0.85];
  const shells: AtomArt['shells'] = [];
  if (shellCount > 0) {
    const per = Math.ceil(shown / shellCount);
    for (let s = 0; s < shellCount; s++) {
      const count = Math.min(per, shown - s * per);
      if (count <= 0) continue;
      shells.push({
        radius: R * (1.28 + 0.2 * s),
        speed: baseSpeeds[s],
        count,
        phase0: rnd() * Math.PI * 2,
      });
    }
  }

  const art: AtomArt = {
    key,
    symbol,
    R,
    nucleons,
    rn,
    shells,
    electronCount: shown,
  };
  cache.set(key, art);
  return art;
}

export function artForNuclide(id: NuclideId): AtomArt {
  const n = NUCLIDES[id];
  return getAtomArt(id, n.A, n.Z, n.symbol);
}

/** Schematic fission fragments (not real nuclide IDs). */
export const FRAG_LIGHT = 'frag-light';
export const FRAG_HEAVY = 'frag-heavy';

export function artForFragment(kind: 'light' | 'heavy'): AtomArt {
  return kind === 'light'
    ? getAtomArt(FRAG_LIGHT, 9, 3, 'light frag.', 19)
    : getAtomArt(FRAG_HEAVY, 15, 5, 'heavy frag.', 25);
}

function drawNucleon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  proton: boolean
) {
  if (r < 2.6) {
    ctx.fillStyle = proton ? COLORS.proton : COLORS.neutron;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.12, x, y, r);
  if (proton) {
    g.addColorStop(0, COLORS.protonHot);
    g.addColorStop(0.45, COLORS.proton);
    g.addColorStop(1, COLORS.protonRim);
  } else {
    g.addColorStop(0, COLORS.neutronCool);
    g.addColorStop(0.45, COLORS.neutron);
    g.addColorStop(1, COLORS.neutronRim);
  }
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  // specular dot: makes each nucleon read as a solid marble
  if (r >= 3) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
    ctx.beginPath();
    ctx.arc(x - r * 0.32, y - r * 0.38, r * 0.2, 0, Math.PI * 2);
    ctx.fill();
  }
}

export interface DrawAtomOpts {
  scale?: number;
  alpha?: number;
  showLabel?: boolean;
  /** hue shift for the ball edge on special moments */
  hot?: number; // 0..1 white-hot mix on the rim
}

export function drawAtom(
  ctx: CanvasRenderingContext2D,
  art: AtomArt,
  x: number,
  y: number,
  tSec: number,
  opts: DrawAtomOpts = {}
) {
  const scale = opts.scale ?? 1;
  const alpha = opts.alpha ?? 1;
  const R = art.R * scale;
  if (alpha <= 0.01 || R < 1) return;

  ctx.save();
  ctx.globalAlpha = alpha;

  // dark sphere base
  const bg = ctx.createRadialGradient(x - R * 0.3, y - R * 0.35, R * 0.1, x, y, R);
  bg.addColorStop(0, COLORS.ballTop);
  bg.addColorStop(1, COLORS.ballBottom);
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.arc(x, y, R, 0, Math.PI * 2);
  ctx.fill();

  // rim
  ctx.lineWidth = 1.6;
  if (opts.hot && opts.hot > 0.02) {
    ctx.strokeStyle = `rgba(255, ${Math.round(120 + 135 * opts.hot)}, ${Math.round(180 + 70 * opts.hot)}, ${0.35 + 0.6 * opts.hot})`;
  } else {
    ctx.strokeStyle = COLORS.ballEdge;
  }
  ctx.stroke();

  // orbits behind
  for (const shell of art.shells) {
    ctx.beginPath();
    ctx.ellipse(x, y, shell.radius * scale, shell.radius * 0.62 * scale, 0, 0, Math.PI * 2);
    ctx.strokeStyle = COLORS.orbit;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // nucleons
  for (const nuc of art.nucleons) {
    drawNucleon(ctx, x + nuc.dx * scale, y + nuc.dy * scale, art.rn * scale, nuc.proton);
  }

  // electrons in front
  for (const shell of art.shells) {
    for (let i = 0; i < shell.count; i++) {
      const ang = shell.phase0 + (i / shell.count) * Math.PI * 2 + tSec * shell.speed;
      const ex = x + Math.cos(ang) * shell.radius * scale;
      const ey = y + Math.sin(ang) * shell.radius * 0.62 * scale;
      ctx.save();
      ctx.shadowColor = COLORS.electron;
      ctx.shadowBlur = 5;
      ctx.fillStyle = COLORS.electron;
      ctx.beginPath();
      ctx.arc(ex, ey, 2.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  if (opts.showLabel !== false && R >= 9) {
    ctx.fillStyle = COLORS.label;
    ctx.font = '600 12px "Source Sans 3", sans-serif';
    ctx.textAlign = 'center';
    ctx.globalAlpha = alpha * 0.85;
    ctx.fillText(art.symbol, x, y + R + 15);
  }

  ctx.restore();
}

/** A lone neutron (or emitted nucleon): slate ball with a soft rim. */
export function drawLooseNucleon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  tSec: number,
  opts: { scale?: number; alpha?: number; proton?: boolean; trailPulse?: number } = {}
) {
  const scale = opts.scale ?? 1;
  const alpha = opts.alpha ?? 1;
  const r = 10 * scale;
  ctx.save();
  ctx.globalAlpha = alpha;
  if (opts.trailPulse && opts.trailPulse > 0) {
    ctx.strokeStyle = `rgba(92, 232, 255, ${0.4 * opts.trailPulse})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, r + 4 + 3 * (1 - opts.trailPulse), 0, Math.PI * 2);
    ctx.stroke();
  }
  drawNucleon(ctx, x, y, r, opts.proton ?? false);
  ctx.restore();
}
