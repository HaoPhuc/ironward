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
  return Math.min(50, 17 + 4.8 * Math.cbrt(A));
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
  const rn = A <= 1
    ? R * 0.85
    : Math.min(R * (A <= 4 ? 0.46 : 0.34), Math.max(1.9, (R * 0.8) / (0.5 + 0.62 * Math.sqrt(A - 1))));

  if (A <= 1) {
    nucleons.push({ dx: 0, dy: 0, proton: Z > 0 });
  } else if (A <= 4) {
    // Few enough to place by hand: a pair, a triangle, or a triangle with
    // the fourth ball sitting on top.
    const ring = Math.min(A, 3);
    const reach = A === 2 ? 0.44 : 0.5;
    const tilt = A === 2 ? 0.5 : -Math.PI / 2;
    for (let i = 0; i < ring; i++) {
      const ang = tilt + (i / ring) * Math.PI * 2;
      nucleons.push({ dx: Math.cos(ang) * R * reach, dy: Math.sin(ang) * R * reach, proton: i < Z });
    }
    if (A === 4) nucleons.push({ dx: 0, dy: 0, proton: false });
  } else {
    // Sunflower packing with golden angle + jitter, then a seeded shuffle
    // decides which dots are protons (exactly Z of them). Tight packing so
    // the ball reads as solid.
    const pts: Array<{ dx: number; dy: number }> = [];
    const golden = 2.39996323;
    for (let i = 0; i < A; i++) {
      const t = A === 1 ? 0 : i / (A - 1);
      const rad = (R * 0.99 - rn) * Math.sqrt(t);
      const ang = i * golden + (rnd() - 0.5) * 0.22;
      pts.push({
        dx: rad * Math.cos(ang) + (rnd() - 0.5) * R * 0.05,
        dy: rad * Math.sin(ang) + (rnd() - 0.5) * R * 0.05,
      });
    }
    // Rim first, centre last: the middle of the ball sits in front.
    pts.reverse();
    const order = pts.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    const protonSet = new Set(order.slice(0, Z));
    pts.forEach((p, i) => nucleons.push({ ...p, proton: protonSet.has(i) }));
  }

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

/** Schematic fission fragments (not real nuclide IDs). A/Z only set the drawing. */
export const FRAG_LIGHT = 'frag-light';
export const FRAG_HEAVY = 'frag-heavy';

export function artForFragment(kind: 'light' | 'heavy'): AtomArt {
  return kind === 'light'
    ? getAtomArt(FRAG_LIGHT, 94, 38, 'light fragment')
    : getAtomArt(FRAG_HEAVY, 140, 54, 'heavy fragment');
}

// A heavy nucleus is 238 shaded balls per frame, so each kind of ball is painted
// once per size and stamped from then on.
const sprites = new Map<string, HTMLCanvasElement>();
const SPRITE_PAD = 1.12;

function nucleonSprite(proton: boolean, devicePx: number): HTMLCanvasElement {
  const size = devicePx > 48 ? 160 : devicePx > 20 ? 64 : 28;
  const key = `${proton ? 'p' : 'n'}${size}`;
  let c = sprites.get(key);
  if (!c) {
    c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const sctx = c.getContext('2d');
    if (sctx) paintNucleon(sctx, size / 2, size / 2, size / 2 / SPRITE_PAD, proton);
    sprites.set(key, c);
  }
  return c;
}

function drawNucleon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  proton: boolean
) {
  const dpr = ctx.getTransform().a || 1;
  const half = r * SPRITE_PAD;
  ctx.drawImage(nucleonSprite(proton, half * 2 * dpr), x - half, y - half, half * 2, half * 2);
}

function paintNucleon(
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
  // soft sphere: bright key light top-left, deep terminator, dark limb
  const g = ctx.createRadialGradient(x - r * 0.38, y - r * 0.42, r * 0.08, x - r * 0.1, y - r * 0.1, r * 1.15);
  if (proton) {
    g.addColorStop(0, '#ffd9ec');
    g.addColorStop(0.22, '#ff9ec8');
    g.addColorStop(0.52, COLORS.proton);
    g.addColorStop(0.8, '#c9216f');
    g.addColorStop(1, '#7a0f43');
  } else {
    g.addColorStop(0, '#eef4ff');
    g.addColorStop(0.25, '#c2d5f5');
    g.addColorStop(0.55, COLORS.neutron);
    g.addColorStop(0.82, '#4f629c');
    g.addColorStop(1, '#28345c');
  }
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  // rim light wrapping the shaded side (the studio-light look)
  ctx.strokeStyle = proton ? 'rgba(255, 170, 212, 0.3)' : 'rgba(190, 214, 255, 0.26)';
  ctx.lineWidth = Math.max(0.7, r * 0.16);
  ctx.beginPath();
  ctx.arc(x, y, r - ctx.lineWidth * 0.5, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();
  // specular: one small hot dot inside a fainter halo, reads as polished
  if (r >= 3) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.beginPath();
    ctx.arc(x - r * 0.3, y - r * 0.36, r * 0.34, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.beginPath();
    ctx.arc(x - r * 0.33, y - r * 0.4, r * 0.16, 0, Math.PI * 2);
    ctx.fill();
  }
}

export interface DrawAtomOpts {
  scale?: number;
  alpha?: number;
  showLabel?: boolean;
  /** hue shift for the ball edge on special moments */
  hot?: number; // 0..1 white-hot mix on the rim
  /** 0..1 extra energy: brighter border glow + more violent shake */
  energy?: number;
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

  // energy level: a slow breath by default, raised by opts
  const breath = 0.45 + 0.18 * Math.sin(tSec * 2.1);
  const energy = Math.max(breath, opts.energy ?? 0, opts.hot ?? 0);

  // the whole nucleus trembles in place
  const wobbleAmp = (0.5 + energy) * scale;
  const wx = Math.sin(tSec * 13.7) * wobbleAmp;
  const wy = Math.cos(tSec * 11.3) * wobbleAmp;
  x += wx;
  y += wy;

  ctx.save();
  ctx.globalAlpha = alpha;

  // energy aura: a soft colored ring hugging the border
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const glow = ctx.createRadialGradient(x, y, R * 0.86, x, y, R * (1.3 + 0.25 * energy));
  glow.addColorStop(0, `rgba(255, 90, 158, ${0.1 + 0.3 * energy})`);
  glow.addColorStop(0.35, `rgba(157, 107, 255, ${0.06 + 0.16 * energy})`);
  glow.addColorStop(1, 'rgba(157, 107, 255, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(x, y, R * (1.3 + 0.25 * energy), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // a lone nucleon is just its ball; anything bigger sits in a dark sphere
  if (art.nucleons.length > 1) {
    // dark sphere base
    const bg = ctx.createRadialGradient(x - R * 0.3, y - R * 0.35, R * 0.1, x, y, R);
    bg.addColorStop(0, COLORS.ballTop);
    bg.addColorStop(1, COLORS.ballBottom);
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(x, y, R, 0, Math.PI * 2);
    ctx.fill();

    // rim: violet line plus an energy halo that brightens with energy
    ctx.lineWidth = 1.6;
    ctx.shadowColor = `rgba(255, 60, 150, ${0.35 + 0.55 * energy})`;
    ctx.shadowBlur = 4 + 14 * energy * scale;
    ctx.strokeStyle = opts.hot && opts.hot > 0.02
      ? `rgba(255, ${Math.round(120 + 135 * opts.hot)}, ${Math.round(180 + 70 * opts.hot)}, ${0.35 + 0.6 * opts.hot})`
      : `rgba(${178 + Math.round(60 * energy)}, ${156 - Math.round(40 * energy)}, 255, ${0.4 + 0.35 * energy})`;
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';
  }

  // orbits behind
  for (const shell of art.shells) {
    ctx.beginPath();
    ctx.ellipse(x, y, shell.radius * scale, shell.radius * 0.62 * scale, 0, 0, Math.PI * 2);
    ctx.strokeStyle = COLORS.orbit;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // per-nucleon thermal vibration: each ball hums around its lattice spot
  const jitterAmp = (art.rn * 0.16 + 0.3) * (0.55 + 0.85 * energy) * scale;
  const jx = (i: number) => Math.sin(tSec * (8.3 + (i % 5) * 1.7) + i * 2.4) * jitterAmp;
  const jy = (i: number) => Math.cos(tSec * (7.1 + (i % 4) * 1.9) + i * 1.7) * jitterAmp;

  // contact shadow pass: dark halos under every ball deepen the crevices
  // between nucleons, so the cluster reads as packed solid spheres
  const rn = art.rn * scale;
  ctx.fillStyle = 'rgba(4, 1, 12, 0.42)';
  ctx.beginPath();
  for (let i = 0; i < art.nucleons.length; i++) {
    const nuc = art.nucleons[i];
    const nx = x + (nuc.dx + jx(i)) * scale;
    const ny = y + (nuc.dy + jy(i)) * scale;
    const nr = rn * 1.24;
    ctx.moveTo(nx + nr, ny);
    ctx.arc(nx, ny, nr, 0, Math.PI * 2);
  }
  ctx.fill();

  // nucleons
  for (let i = 0; i < art.nucleons.length; i++) {
    const nuc = art.nucleons[i];
    drawNucleon(ctx, x + (nuc.dx + jx(i)) * scale, y + (nuc.dy + jy(i)) * scale, rn, nuc.proton);
  }

  // one light for the whole ball: lit top-left, falling into shadow bottom-right
  if (art.nucleons.length > 8) {
    const shade = ctx.createRadialGradient(x - R * 0.34, y - R * 0.4, R * 0.1, x - R * 0.12, y - R * 0.14, R * 1.12);
    shade.addColorStop(0, 'rgba(255, 240, 255, 0.2)');
    shade.addColorStop(0.38, 'rgba(255, 240, 255, 0)');
    shade.addColorStop(0.62, 'rgba(8, 2, 28, 0.14)');
    shade.addColorStop(1, 'rgba(8, 2, 28, 0.78)');
    ctx.fillStyle = shade;
    ctx.beginPath();
    ctx.arc(x, y, R, 0, Math.PI * 2);
    ctx.fill();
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
    ctx.font = '600 15px "Source Sans 3", sans-serif';
    ctx.textAlign = 'center';
    ctx.globalAlpha = alpha * 0.95;
    ctx.fillText(art.symbol, x, y + Math.max(R, (art.shells.at(-1)?.radius ?? 0) * 0.62 * scale) + 20);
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
