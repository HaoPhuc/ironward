// Ironward — Coulomb "resistance" for the observation chamber.
//
// The projectile flies under an inverse-square repulsion from the charged
// target. The simulated barrier is scaled so a head-on shot turns back exactly
// when the classroom rule says it should: KE < 0.15·B (see reactions.ts).
// Neutrons feel nothing and fly straight (rule 4).

import { barrierFor } from '../data/reactions.ts';
import type { NuclideId } from '../data/nuclei.ts';
import { touchPx } from './collide.ts';

/** Launch speed (px/s) for a given KE — used by both sim and straight shots. */
export function speedFor(ke: number): number {
  return 250 + 200 * Math.sqrt(Math.max(0, ke));
}

export interface SimParams {
  /** ½·v² of a shot at exactly 0.15·B (px²/s²) */
  vthresh2: number;
  /** contact distance in px (the two drops touch) */
  rc: number;
  /** potential U(r) = ½·vthresh2·rc/r */
  K: number;
}

/** null → no force (neutron involved): fly straight. */
export function simParamsFor(targetId: NuclideId, projId: NuclideId): SimParams | null {
  const B = barrierFor(targetId, projId);
  if (B === 0) return null;
  const keBar = 0.15 * B;
  const vth = speedFor(keBar);
  const rc = touchPx(targetId, projId);
  return { vthresh2: vth * vth, rc, K: 0.5 * vth * vth * rc };
}

export interface Body {
  x: number;
  y: number;
  vx: number;
  vy: number;
  closing?: boolean;
}

const DT = 1 / 240;

/** One fixed small step. Returns true on contact (dist ≤ rc). */
export function step(b: Body, p: SimParams, tx: number, ty: number): boolean {
  let dx = b.x - tx;
  let dy = b.y - ty;
  let r = Math.hypot(dx, dy);
  if (r < p.rc) return true;
  if (r < 1) r = 1;
  const a = p.K / (r * r);
  b.vx += (dx / r) * a * DT;
  b.vy += (dy / r) * a * DT;
  b.x += b.vx * DT;
  b.y += b.vy * DT;
  dx = b.x - tx;
  dy = b.y - ty;
  return Math.hypot(dx, dy) <= p.rc;
}

/**
 * Advance `secs` of simulated flight (fixed substeps).
 * Returns contact=true when it reaches the target, turned=true once the shot is
 * on its way back out. `b.closing` remembers, from one call to the next, that it
 * was on its way in: a shot fired away from the target never turned.
 */
export function advance(
  b: Body,
  p: SimParams,
  tx: number,
  ty: number,
  secs: number,
  onStep?: (x: number, y: number) => void
): { contact: boolean; turned: boolean } {
  const steps = Math.max(1, Math.round(secs / DT));
  let contact = false;
  let turned = false;
  for (let i = 0; i < steps; i++) {
    const contactNow = step(b, p, tx, ty);
    if (onStep) onStep(b.x, b.y);
    if (contactNow) {
      contact = true;
      break;
    }
    const dx = b.x - tx;
    const dy = b.y - ty;
    const r = Math.hypot(dx, dy);
    const outward = (b.vx * dx + b.vy * dy) / (r * Math.hypot(b.vx, b.vy) || 1);
    if (outward < 0) b.closing = true;
    if (b.closing && outward > 0.25 && r > p.rc * 1.7) {
      turned = true;
      break;
    }
  }
  return { contact, turned };
}

/** Dotted preview path while aiming (bounded sample count). */
export function previewPath(
  x0: number,
  y0: number,
  vx: number,
  vy: number,
  p: SimParams | null,
  tx: number,
  ty: number,
  bounds: { w: number; h: number }
): Array<{ x: number; y: number }> {
  const b: Body = { x: x0, y: y0, vx, vy };
  const pts: Array<{ x: number; y: number }> = [];
  const mark = (x: number, y: number) => {
    if (pts.length === 0 || Math.hypot(x - pts[pts.length - 1].x, y - pts[pts.length - 1].y) > 9) {
      pts.push({ x, y });
    }
  };
  if (p) {
    advance(b, p, tx, ty, 3.2, mark);
  } else {
    // straight line for neutrons
    const sp = Math.hypot(vx, vy) || 1;
    for (let d = 14; d < 700; d += 14) {
      const x = x0 + (vx / sp) * d;
      const y = y0 + (vy / sp) * d;
      if (x < 0 || x > bounds.w || y < 0 || y > bounds.h) break;
      mark(x, y);
    }
  }
  return pts;
}
