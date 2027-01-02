// Vapour droplets for the cloud chamber: the live track that condenses behind a
// charged particle, and the plate where finished tracks stay.

export interface Droplet {
  x: number;
  y: number;
  r: number;
  a: number;
  /** Distance along the track, so droplets can condense in order. */
  s: number;
}

export interface Track {
  label: string;
  /** Neutrons are kept as uncharged tracks: no droplets, shown only on request. */
  charged: boolean;
  weight: number;
  from: { x: number; y: number };
  end: { x: number; y: number };
  /** Corner points, for drawing an unseen path as a dashed line. */
  path: Array<{ x: number; y: number }>;
  droplets: Droplet[];
  length: number;
  /** How far the particle has got; droplets behind it have condensed. */
  reach: number;
}

export interface PlateShot {
  n: number;
  title: string;
  reading: string;
  tracks: Track[];
}

export function newTrack(label: string, charged: boolean, weight: number, x: number, y: number): Track {
  return {
    label,
    charged,
    weight,
    from: { x, y },
    end: { x, y },
    path: [{ x, y }],
    droplets: [],
    length: 0,
    reach: 0,
  };
}

/** Lay the track on to (x, y), scattering droplets around the line. */
export function extend(t: Track, x: number, y: number) {
  const dx = x - t.end.x;
  const dy = y - t.end.y;
  const d = Math.hypot(dx, dy);
  if (d < 0.01) return;
  if (t.charged) {
    const count = Math.max(1, Math.round(d * (0.35 + 1.75 * t.weight)));
    const spread = 0.9 + 2 * t.weight;
    for (let i = 0; i < count; i++) {
      const f = (i + Math.random()) / count;
      // two uniforms make a soft peak on the line itself
      const off = (Math.random() + Math.random() - 1) * spread;
      t.droplets.push({
        x: t.end.x + dx * f - (dy / d) * off,
        y: t.end.y + dy * f + (dx / d) * off,
        r: 0.45 + Math.random() * (0.55 + 0.5 * t.weight),
        a: 0.35 + Math.random() * 0.6,
        s: t.length + d * f,
      });
    }
  }
  t.length += d;
  t.end = { x, y };
  t.path.push({ x, y });
}

/** Droplets take this long, in track units, to grow to full size. */
const GROW = 70;

export function drawTrack(ctx: CanvasRenderingContext2D, t: Track, alpha: number, settled = false) {
  if (!t.charged || alpha <= 0) return;
  ctx.fillStyle = '#efeaff';
  for (const d of t.droplets) {
    const grown = settled ? 1 : Math.min(1, (t.reach - d.s) / GROW);
    if (grown <= 0) continue;
    ctx.globalAlpha = alpha * d.a * grown;
    ctx.beginPath();
    ctx.arc(d.x, d.y, d.r * (0.5 + 0.5 * grown), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/** The path a neutron really took: never on the plate, only drawn on request. */
export function drawUnseen(ctx: CanvasRenderingContext2D, t: Track, alpha: number) {
  if (t.charged || t.path.length < 2) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = '#33e6f0';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([3, 7]);
  ctx.beginPath();
  t.path.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.stroke();
  ctx.restore();
}
