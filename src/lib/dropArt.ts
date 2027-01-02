// Drawing for nuclei as liquid drops: skin, nucleons and labels. Shared by the
// Bench and the /drops prototype. Shapes and motion come from drops.ts and
// collide.ts; nothing here decides physics.

import type { Drop, Moment } from './drops.ts';

export const INK = '#efeaff';
const labelFont = (px: number) => `600 ${px}px "Source Sans 3", sans-serif`;
export const LABEL_FONT = labelFont(15);

let sprites: { proton: HTMLCanvasElement; neutron: HTMLCanvasElement } | null = null;

function ballSprite(light: string, mid: string, dark: string) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  if (g) {
    const f = g.createRadialGradient(24, 22, 2, 32, 32, 30);
    f.addColorStop(0, light);
    f.addColorStop(0.45, mid);
    f.addColorStop(1, dark);
    g.fillStyle = f;
    g.beginPath();
    g.arc(32, 32, 30, 0, Math.PI * 2);
    g.fill();
  }
  return c;
}

/** One proton or neutron of radius r px. */
export function drawNucleon(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, proton: boolean) {
  // painted once each, then stamped: a uranium drop holds 238 of them
  sprites ??= {
    proton: ballSprite('#ffd3e6', '#ff4d9c', '#8d1257'),
    neutron: ballSprite('#ffffff', '#a9b8e6', '#465089'),
  };
  ctx.drawImage(proton ? sprites.proton : sprites.neutron, x - r, y - r, r * 2, r * 2);
}

const middle = (d: Drop) => (d.body[0].z + d.body[d.body.length - 1].z) / 2;
const widest = (d: Drop) => d.body.reduce((m, s) => Math.max(m, s.r), 0);

export interface DrawOpts {
  /** Ringing of the skins right now: + is longer along the axis. */
  swing: number;
  /** Seconds, for the idle ripple; null keeps everything still. */
  clock: number | null;
  /** Nucleon radius in units. */
  ball: number;
  alpha?: number;
  /** Label size in px, 15 when left out. */
  labelPx?: number;
  /** Labels stay inside this box, in px about the origin. */
  bounds?: { x: number; top: number; bottom: number };
}

/** Draw a moment about the current origin at u px per unit. */
export function drawMoment(ctx: CanvasRenderingContext2D, m: Moment, u: number, o: DrawOpts) {
  const alpha = o.alpha ?? 1;
  if (alpha <= 0) return;
  ctx.save();

  // outlines first: the nucleons are drawn between two coats of the skin
  const shapes = m.drops.map((d) => {
    const mid = middle(d);
    const amp = o.swing * (1.15 - 0.55 * d.taut);
    const sz = 1 + amp;
    const sr = 1 / Math.sqrt(1 + amp);
    const ripple = o.clock === null ? 0 : 0.03 * (1 - d.taut);
    const c = Math.cos(d.angle);
    const k = Math.sin(d.angle);
    const dx = d.dx ?? 0;
    const dy = d.dy ?? 0;
    const path = new Path2D();
    const n = d.body.length - 1;
    const at = (i: number, side: number) => {
      const p = d.body[i];
      const wave = 1 + ripple * Math.sin((i / n) * 9 + (o.clock ?? 0) * 2.6 + side);
      const z = mid + (p.z - mid) * sz;
      const y = side * p.r * sr * wave;
      return [(z * c - y * k + dx) * u, (z * k + y * c + dy) * u] as const;
    };
    for (let i = 0; i <= n; i++) path.lineTo(...at(i, 1));
    for (let i = n - 1; i > 0; i--) path.lineTo(...at(i, -1));
    path.closePath();
    return {
      d,
      path,
      sz,
      sr,
      c,
      k,
      cx: mid * c + dx,
      cy: mid * k + dy,
      half: (d.body[n].z - d.body[0].z) / 2,
      r: widest(d),
    };
  });
  for (const { d, path } of shapes) {
    ctx.globalAlpha = d.skin * alpha;
    ctx.fillStyle = 'rgba(66, 40, 138, 0.62)';
    ctx.fill(path);
  }

  const paint = (i: number, home: (typeof shapes)[number] | undefined) => {
    const n = m.nucleons[i];
    let { x, y } = n;
    if (o.clock !== null) {
      // nucleons are never quite still
      x += 0.035 * Math.sin(o.clock * (5.3 + (i % 5)) + i * 2.4);
      y += 0.035 * Math.cos(o.clock * (4.7 + (i % 4)) + i * 1.7);
    }
    // ride along with the ringing of the drop that holds this one
    if (home) {
      const { c, k, cx, cy, sz, sr } = home;
      const z = ((x - cx) * c + (y - cy) * k) * sz;
      const r = (-(x - cx) * k + (y - cy) * c) * sr;
      x = cx + z * c - r * k;
      y = cy + z * k + r * c;
    }
    const near = (n.depth + 1) / 2;
    ctx.globalAlpha = (0.3 + 0.65 * near) * alpha;
    drawNucleon(ctx, x * u, y * u, o.ball * u * (0.78 + 0.22 * near), n.proton);
  };
  const order = m.nucleons.map((_, i) => i).sort((a, b) => m.nucleons[a].depth - m.nucleons[b].depth);
  const homes = m.nucleons.map((n) =>
    n.home !== undefined
      ? shapes[n.home]
      : shapes.find((q) => Math.hypot(n.x - q.cx, n.y - q.cy) <= Math.max(q.half, q.r) * 1.02)
  );
  for (const shape of shapes) {
    ctx.save();
    // nothing pokes through the skin
    if (shape.d.skin === 1) ctx.clip(shape.path);
    for (const i of order) if (homes[i] === shape) paint(i, shape);
    ctx.restore();
  }
  for (const i of order) if (!homes[i]) paint(i, undefined);

  for (const { d, path, cx, cy, r } of shapes) {
    if (d.skin === 0) continue;
    ctx.save();
    ctx.globalAlpha = d.skin * alpha;
    ctx.clip(path);
    const R = r * u;
    const gloss = ctx.createRadialGradient(cx * u - R * 0.4, cy * u - R * 0.5, R * 0.1, cx * u, cy * u, R * 1.5);
    gloss.addColorStop(0, 'rgba(255, 255, 255, 0.2)');
    gloss.addColorStop(0.5, 'rgba(150, 120, 235, 0.08)');
    gloss.addColorStop(1, 'rgba(20, 6, 52, 0.55)');
    ctx.fillStyle = gloss;
    ctx.fill(path);
    // light caught inside the upper edge
    const lit = ctx.createLinearGradient(0, cy * u - R, 0, cy * u + R);
    lit.addColorStop(0, 'rgba(255, 255, 255, 0.5)');
    lit.addColorStop(0.45, 'rgba(255, 255, 255, 0.05)');
    lit.addColorStop(1, 'rgba(157, 107, 255, 0.35)');
    ctx.strokeStyle = lit;
    ctx.lineWidth = Math.max(Math.min(7, R * 0.3), R * 0.17);
    ctx.stroke(path);
    ctx.restore();
    // the skin itself: a tightly bound drop has a firmer one
    ctx.globalAlpha = d.skin * alpha;
    ctx.strokeStyle = `rgba(239, 234, 255, ${0.5 + 0.45 * d.taut})`;
    ctx.lineWidth = 1 + 1.8 * d.taut;
    ctx.stroke(path);
  }

  ctx.globalAlpha = alpha;
  ctx.textAlign = 'center';
  const size = o.labelPx ?? 15;
  ctx.font = labelFont(size);
  ctx.fillStyle = INK;
  ctx.strokeStyle = 'rgba(13, 8, 32, 0.85)';
  ctx.lineWidth = 4;
  ctx.lineJoin = 'round';
  for (const { d, cx, cy, half, r, c, k } of shapes) {
    if (!d.label) continue;
    let x = cx * u;
    // a bare nucleon has no skin, so its name sits under the ball itself
    const reach = o.ball + (Math.hypot(half * k, r * c) - o.ball) * d.skin;
    let y = d.above ? (cy - reach) * u - 13 : (cy + reach) * u + 9 + size;
    if (o.bounds) {
      const b = o.bounds;
      if (Math.abs(x) > b.x || cy * u < b.top || cy * u > b.bottom) continue;
      const w = ctx.measureText(d.label).width / 2 + 8;
      x = Math.max(w - b.x, Math.min(b.x - w, x));
      y = Math.max(b.top + 5 + size, Math.min(b.bottom, y));
    }
    ctx.strokeText(d.label, x, y);
    ctx.fillText(d.label, x, y);
  }
  ctx.restore();
}
