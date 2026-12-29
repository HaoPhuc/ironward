// Ironward — every nuclide, and every collision on the Bench, as liquid drops.
//
// Rules this file holds to:
// 1. In one shot everything shares one scale: radius = 1.2 fm × A^(1/3), the
//    same rule the Coulomb barrier uses. Lighter pairs are only zoomed in on.
// 2. Protons and neutrons are conserved one by one: the balls that go in are
//    the balls that come out.
// 3. Products leave along the directions cloudTracks.ts worked out. This file
//    animates them; it decides no physics. Fission stays schematic.

import { NUCLIDES, ba } from '../data/nuclei.ts';
import type { NuclideId } from '../data/nuclei.ts';
import type { ResultKind } from '../data/reactions.ts';
import { OFF_PLATE } from './cloudTracks.ts';
import type { Outgoing } from './cloudTracks.ts';
import { carry, joined, smooth } from './drops.ts';
import type { Body, Drop, Moment, Nucleon } from './drops.ts';

/** Nucleon radius in units of r0 = 1.2 fm. */
export const BALL = 0.62;
/** Femtometres per unit. */
export const FM = 1.2;

const mix = (a: number, b: number, f: number) => a + (b - a) * f;
const radius = (A: number) => Math.cbrt(A);

// --- scale --------------------------------------------------------------------

/** Px per unit for a pair: heavy pairs from further off, light ones close up. */
export function pxPerUnit(a: NuclideId, b: NuclideId): number {
  const big = radius(Math.max(NUCLIDES[a].A, NUCLIDES[b].A));
  return Math.min(26, 28 * big ** -0.56);
}

/** Centre distance, in px, at which the two drops touch. */
export function touchPx(a: NuclideId, b: NuclideId): number {
  return pxPerUnit(a, b) * (radius(NUCLIDES[a].A) + radius(NUCLIDES[b].A));
}

// --- a nucleus at rest ----------------------------------------------------------

/** A nucleon's place in a drop of radius 1; z points at the viewer. */
interface Dot {
  x: number;
  y: number;
  z: number;
  proton: boolean;
}
export interface Cluster {
  A: number;
  dots: Dot[];
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** Step through A places so that protons land evenly among the neutrons. */
function stride(A: number): number {
  let k = Math.round(A * 0.618);
  while (gcd(k, A) !== 1) k++;
  return k;
}

const layouts = new Map<string, Cluster>();

/** Few enough to place by hand: a pair, a triangle, a tetrahedron (in units). */
const SMALL: Record<number, Array<[number, number, number]>> = {
  1: [[0, 0, 0]],
  2: [
    [-0.52, -0.32, 0],
    [0.52, 0.32, 0],
  ],
  3: [
    [0, -0.8, 0],
    [0.69, 0.4, 0],
    [-0.69, 0.4, 0],
  ],
  4: [
    [-0.36, -0.69, 0.55],
    [0.36, 0.69, 0.55],
    [0.69, -0.36, -0.55],
    [-0.69, 0.36, -0.55],
  ],
};

/** Z protons and A − Z neutrons spread evenly through a ball. */
export function layoutOf(A: number, Z: number): Cluster {
  const key = `${A}/${Z}`;
  const hit = layouts.get(key);
  if (hit) return hit;
  const R = radius(A);
  let pts: number[][];
  if (SMALL[A]) {
    pts = SMALL[A].map((p) => p.map((v) => v / R));
  } else {
    let seed = 7 + A;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const wall = (R - BALL) / R;
    pts = [];
    while (pts.length < A) {
      const p = [rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1];
      if (Math.hypot(...p) <= 1) pts.push(p.map((v) => v * wall));
    }
    // push neighbours apart until they fill the ball
    const apart = (1.95 + 0.75 * Math.cbrt(12 / A)) * wall * Math.cbrt(0.74 / A);
    for (let round = 0; round < (A > 80 ? 16 : 60); round++) {
      for (let i = 0; i < A; i++) {
        for (let j = i + 1; j < A; j++) {
          const p = pts[i];
          const q = pts[j];
          const dx = q[0] - p[0];
          const dy = q[1] - p[1];
          const dz = q[2] - p[2];
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 >= apart * apart) continue;
          const d = Math.sqrt(d2) || 1e-6;
          const push = (0.25 * (apart - d)) / d;
          p[0] -= dx * push;
          p[1] -= dy * push;
          p[2] -= dz * push;
          q[0] += dx * push;
          q[1] += dy * push;
          q[2] += dz * push;
        }
      }
      for (const p of pts) {
        const d = Math.hypot(...p);
        if (d > wall) for (let k = 0; k < 3; k++) p[k] *= wall / d;
      }
    }
    pts.sort((a, b) => a[0] - b[0]);
  }
  const step = stride(A);
  const cluster = {
    A,
    dots: pts.map(([x, y, z], i) => ({ x, y, z, proton: A <= 4 ? i < Z : (i * step) % A < Z })),
  };
  layouts.set(key, cluster);
  return cluster;
}

const balls = new Map<number, Body>();

function ball(A: number): Body {
  let b = balls.get(A);
  if (!b) {
    const R = radius(A);
    b = Array.from({ length: 49 }, (_, i) => {
      const a = (Math.PI * i) / 48;
      return { z: -R * Math.cos(a), r: i === 0 || i === 48 ? 0 : R * Math.sin(a) };
    });
    balls.set(A, b);
  }
  return b;
}

/** 0 floppy … 1 taut: binding energy per nucleon as a share of the best there is. */
export const tautOf = (id: NuclideId) => ba(NUCLIDES[id]) / ba(NUCLIDES.Ni62);
const FRAGMENT_TAUT = 0.96;

/** One nuclide sitting still. `angle` is only the axis it rings along. */
export function atRest(id: NuclideId, angle = 0, label = ''): Moment {
  const { A, Z } = NUCLIDES[id];
  const R = radius(A);
  return {
    drops: [{ body: ball(A), angle, label, above: true, taut: tautOf(id), skin: A > 1 ? 1 : 0 }],
    nucleons: layoutOf(A, Z).dots.map((d) => ({
      x: d.x * R,
      y: d.y * R,
      depth: A > 1 ? d.z : 1,
      proton: d.proton,
      home: 0,
    })),
    glow: 0,
  };
}

// --- two drops as one fluid -------------------------------------------------------

interface Fluid {
  u: number;
  v: number;
  depth: number;
  proton: boolean;
}

/** Read a cluster along an axis: share of the volume behind each dot, and its place across. */
function fluidOf(c: Cluster, angle: number): Fluid[] {
  const k = Math.cos(angle);
  const s = Math.sin(angle);
  return c.dots.map((d) => {
    const x = Math.max(-0.999, Math.min(0.999, d.x * k + d.y * s));
    const across = Math.sqrt(1 - x * x);
    return {
      u: ((1 + x) ** 2 * (2 - x)) / 4,
      v: (-d.x * s + d.y * k) / across,
      depth: d.z / across,
      proton: d.proton,
    };
  });
}

/** Two clusters that share one skin: `a` behind, `b` ahead along the axis. */
interface Pair {
  A1: number;
  A2: number;
  angle: number;
  reach: number;
  /** Centre distance at which the neck gives way. */
  snap: number;
  fluid: Fluid[];
  first: number;
}

function pairUp(a: Cluster, b: Cluster, angle: number): Pair {
  const share = a.A / (a.A + b.A);
  const reach = 0.42 * radius(Math.min(a.A, b.A));
  return {
    A1: a.A,
    A2: b.A,
    angle,
    reach,
    snap: radius(a.A) + radius(b.A) + reach,
    fluid: [
      ...fluidOf(a, angle).map((f) => ({ ...f, u: f.u * share })),
      ...fluidOf(b, angle).map((f) => ({ ...f, u: share + f.u * (1 - share) })),
    ],
    first: a.dots.length,
  };
}

interface Shape {
  bodies: Body[];
  dots: Nucleon[];
}

/** The pair with centres d apart, centre of mass at the origin, in screen axes. */
function shapeOf(p: Pair, d: number, reach = p.reach): Shape {
  const bodies = joined(p.A1, p.A2, d, reach, p.A1 + p.A2 > 60 ? 100 : 72);
  const inside = carry(bodies);
  const k = Math.cos(p.angle);
  const s = Math.sin(p.angle);
  return {
    bodies,
    dots: p.fluid.map((f, i) => {
      const q = inside(f.u, f.v);
      return {
        x: q.x * k - q.y * s,
        y: q.x * s + q.y * k,
        depth: Math.max(-1, Math.min(1, f.depth)),
        proton: f.proton,
        home: bodies.length > 1 && i >= p.first ? 1 : 0,
      };
    }),
  };
}

/** Both clusters mixed into one ball. */
function merged(p: Pair): Cluster {
  const A = p.A1 + p.A2;
  const R = radius(A);
  return {
    A,
    dots: shapeOf(p, 0).dots.map((n) => {
      const x = n.x / R;
      const y = n.y / R;
      return { x, y, z: n.depth * Math.sqrt(Math.max(0, 1 - x * x - y * y)), proton: n.proton };
    }),
  };
}

// --- a collision ------------------------------------------------------------------

export interface Collision {
  /** Seconds at which the products part, or the capture is complete. */
  release: number;
  end: number;
  /** When the skins are knocked, and how hard. */
  jolts: Array<[number, number]>;
  /** The scene t seconds after contact, in units about the target's centre. */
  at: (t: number) => Moment;
  /** How far along track i of `out` its particle has got, in px. */
  reach: (i: number, t: number) => number;
}

/** What the merged drop is called while it lasts. */
const COMPOUND: Record<string, string> = {
  '4/2': 'excited He4',
  '5/2': 'He5, for an instant',
  '5/3': 'Li5, for an instant',
  '8/4': 'Be8, for an instant',
  '12/6': 'excited C12',
  '236/92': 'U236',
  '239/92': 'U239',
};

const PLATE_SPEED = 640;
const SETTLE = 0.9;

/** Distance from the centre `secs` after leaving from `start` (units). */
export function travelled(o: Outgoing, start: number, secs: number, fastest: number, px: number): number {
  if (secs <= 0) return start;
  if (o.length >= OFF_PLATE) {
    const pace = o.v === null || fastest === 0 ? 1 : Math.max(0.35, o.v / fastest);
    return start + (PLATE_SPEED * pace * secs) / px;
  }
  // it slows down and stops where its track ends
  const end = Math.max(o.length / px, start + 1.3);
  return start + (end - start) * (1 - (1 - Math.min(1, secs / SETTLE)) ** 3);
}

const speedOf = (o: Outgoing) => o.v ?? 1;

/** Direction from one outgoing particle to another as they part. */
function parting(a: { x: number; y: number }, b: { x: number; y: number }) {
  return Math.atan2(b.y - a.y, b.x - a.x);
}
const velocity = (o: Outgoing) => ({ x: o.dir.x * speedOf(o), y: o.dir.y * speedOf(o) });

/** For each slot, the nearest ball of the same kind that is still free. */
function matchUp(from: Dot[], to: Dot[]): number[] {
  const free = new Set(from.map((_, i) => i));
  return to.map((t) => {
    let best = -1;
    let least = Infinity;
    for (const i of free) {
      const f = from[i];
      if (f.proton !== t.proton) continue;
      const d = (f.x - t.x) ** 2 + (f.y - t.y) ** 2 + (f.z - t.z) ** 2;
      if (d < least) [best, least] = [i, d];
    }
    free.delete(best);
    return best;
  });
}

/**
 * The collision of a shot that reached its target and joined it. `inward` is
 * the direction from the shot to the target at contact, `px` the scale.
 */
export function collide(
  shot: NuclideId,
  target: NuclideId,
  kind: ResultKind,
  out: Outgoing[],
  inward: number,
  px: number
): Collision {
  const a = NUCLIDES[shot];
  const b = NUCLIDES[target];
  const A = a.A + b.A;
  const heavy = A > 60;
  const label = COMPOUND[`${A}/${a.Z + b.Z}`] ?? '';
  const joining = pairUp(layoutOf(a.A, a.Z), layoutOf(b.A, b.Z), inward);
  const touch = radius(a.A) + radius(b.A);
  const before = merged(joining);
  const R = radius(A);
  const MERGE = 0.42;
  const loose = heavy ? 0.86 : 0.4;

  const merging = (t: number): Moment => {
    const f = smooth(0, MERGE, t);
    const d = touch * (1 - f);
    // the skins reach for each other only once they have touched
    const { bodies, dots } = shapeOf(joining, d, joining.reach * Math.max(0.02, smooth(0, 0.3, t / MERGE)));
    // the target holds its place while the shot sinks in
    const back = (-d * a.A) / A;
    const dx = Math.cos(inward) * back;
    const dy = Math.sin(inward) * back;
    const own = [tautOf(shot), tautOf(target)];
    return {
      drops: bodies.map((body, i) => ({
        body,
        angle: inward,
        label: '',
        taut: bodies.length > 1 ? own[i] : loose,
        skin: bodies.length > 1 && [a, b][i].A === 1 ? smooth(0, 0.2, t / MERGE) : 1,
        dx,
        dy,
      })),
      nucleons: dots.map((n) => ({ ...n, x: n.x + dx, y: n.y + dy })),
      glow: 0,
    };
  };

  const whole = (dots: Dot[], angle: number): Moment => ({
    drops: [{ body: ball(A), angle, label, above: true, taut: loose, skin: 1 }],
    nucleons: dots.map((d) => ({ x: d.x * R, y: d.y * R, depth: d.z, proton: d.proton, home: 0 })),
    glow: 0,
  });

  if (kind === 'capture') {
    return {
      release: MERGE,
      end: MERGE + 1.9,
      jolts: [[MERGE * 0.8, 0.09]],
      at: (t) => (t < MERGE ? merging(t) : whole(before.dots, inward)),
      reach: () => 0,
    };
  }

  // --- how it comes apart ---
  const count = kind === 'fission' ? 2 : out.length;
  const main = out.slice(0, count);
  const freed = out.slice(count);
  const fastest = Math.max(...out.map((o) => o.v ?? 0));
  const clusters = main.map((o) => layoutOf(o.A, o.Z));
  // three pieces leave in two steps, as they do in nature: one He4, then Be8
  // breaks in two
  const later = count === 3 ? pairUp(clusters[1], clusters[2], parting(velocity(main[1]), velocity(main[2]))) : null;
  const rest = later ? merged(later) : clusters[1];
  const ahead = later
    ? { x: (velocity(main[1]).x + velocity(main[2]).x) / 2, y: (velocity(main[1]).y + velocity(main[2]).y) / 2 }
    : velocity(main[1]);
  const axis = parting(velocity(main[0]), ahead);
  const leaving = pairUp(clusters[0], rest, axis);
  const along = { x: Math.cos(axis), y: Math.sin(axis) };

  // spare neutrons wait in the neck
  const waist = (2 * leaving.A1) / (leaving.A1 + leaving.A2) - 1;
  const spare: Dot[] = freed.map((_, i) => {
    const y = (i - (freed.length - 1) / 2) * 0.34;
    return {
      x: along.x * waist - along.y * y,
      y: along.y * waist + along.x * y,
      z: 0.6,
      proton: false,
    };
  });
  const after = [...merged(leaving).dots, ...spare];
  const source = matchUp(before.dots, after);

  const HOLD = kind === 'be8' ? 0.6 : 0.4;
  const opens = MERGE + HOLD;
  const release = opens + (heavy ? 0.95 : 0.42);
  const second = release + 0.18;
  const last = later ? second + 0.4 : release;
  const end = last + 2.1;

  const make = (o: Outgoing, body: Body, angle: number, x: number, y: number, z: number, secs: number): Drop => ({
    body,
    angle,
    label: o.label,
    taut: o.id ? tautOf(o.id) : FRAGMENT_TAUT,
    skin: o.A === 1 ? 1 - smooth(0, 0.25, secs) : 1,
    dx: x - Math.cos(angle) * z,
    dy: y - Math.sin(angle) * z,
  });

  /** Where a particle is that left `from` (units) `secs` ago. */
  const fly = (o: Outgoing, from: { x: number; y: number }, secs: number) => {
    const start = Math.hypot(from.x, from.y);
    const s = travelled(o, start, secs, fastest, px);
    const off = 1 - smooth(0, 0.35, secs);
    return { x: o.dir.x * s + (from.x - o.dir.x * start) * off, y: o.dir.y * s + (from.y - o.dir.y * start) * off };
  };

  /** Two parted drops wherever they are now, still drawn out where the neck was. */
  const parted = (p: Pair, c1: { x: number; y: number }, c2: { x: number; y: number }) => {
    const d = Math.max(p.snap, Math.hypot(c2.x - c1.x, c2.y - c1.y));
    const z = [(-d * p.A2) / (p.A1 + p.A2), (d * p.A1) / (p.A1 + p.A2)];
    const shape = shapeOf(p, d);
    const at = [c1, c2];
    const dots = shape.dots.map((n) => {
      const h = n.home ?? 0;
      return {
        ...n,
        x: n.x + at[h].x - Math.cos(p.angle) * z[h],
        y: n.y + at[h].y - Math.sin(p.angle) * z[h],
      };
    });
    return { bodies: shape.bodies, z, dots };
  };

  const D = leaving.snap;
  const total = leaving.A1 + leaving.A2;
  const from1 = { x: (-along.x * D * leaving.A2) / total, y: (-along.y * D * leaving.A2) / total };
  const from2 = { x: (along.x * D * leaving.A1) / total, y: (along.y * D * leaving.A1) / total };
  const laterFrom = later
    ? [-later.A2, later.A1].map((w) => ({
        x: from2.x + (Math.cos(later.angle) * later.snap * w) / (later.A1 + later.A2),
        y: from2.y + (Math.sin(later.angle) * later.snap * w) / (later.A1 + later.A2),
      }))
    : [];
  const neck = {
    x: along.x * (radius(leaving.A1) + leaving.reach / 2) + from1.x,
    y: along.y * (radius(leaving.A1) + leaving.reach / 2) + from1.y,
  };
  const starts = [from1, ...(later ? laterFrom : [from2]), ...freed.map(() => neck)];
  const leaves = [release, ...(later ? [last, last] : [release]), ...freed.map(() => release)];

  const glowing = kind === 'be8' ? 0 : 1;

  const at = (t: number): Moment => {
    if (t < MERGE) return merging(t);
    const glow = glowing * smooth(opens, release, t) * (1 - smooth(release, release + 1, t));
    if (t < opens) {
      // the balls trade places while the drop is one
      const f = smooth(0, 1, (t - MERGE) / HOLD);
      return whole(
        after.map((d, i) => {
          const s = before.dots[source[i]];
          return { x: mix(s.x, d.x, f), y: mix(s.y, d.y, f), z: mix(s.z, d.z, f), proton: d.proton };
        }),
        t < MERGE + HOLD / 2 ? inward : axis
      );
    }
    if (t < release) {
      const f = (t - opens) / (release - opens);
      const { bodies, dots } = shapeOf(leaving, D * (heavy ? 0.35 * f + 0.65 * f * f : f ** 1.4));
      return {
        drops: bodies.map((body) => ({ body, angle: axis, label: f < 0.6 ? label : '', above: true, taut: loose, skin: 1 })),
        nucleons: [
          ...dots,
          ...spare.map((d) => ({
            x: mix(d.x * R, neck.x, f) - along.y * 0.5 * (d.x * -along.y + d.y * along.x),
            y: mix(d.y * R, neck.y, f) + along.x * 0.5 * (d.x * -along.y + d.y * along.x),
            depth: 0.6,
            proton: false,
          })),
        ],
        glow,
      };
    }

    const secs = t - release;
    const drops: Drop[] = [];
    const nucleons: Nucleon[] = [];
    const add = (p: Pair, parts: Array<Outgoing | null>, c: Array<{ x: number; y: number }>, age: number) => {
      const s = parted(p, c[0], c[1]);
      const base = drops.length;
      parts.forEach((o, i) => {
        const body = s.bodies[i] ?? ball([p.A1, p.A2][i]);
        if (o) drops.push(make(o, body, p.angle, c[i].x, c[i].y, s.z[i], age));
        else {
          drops.push({
            body,
            angle: p.angle,
            label: COMPOUND['8/4'],
            taut: loose,
            skin: 1,
            dx: c[i].x - Math.cos(p.angle) * s.z[i],
            dy: c[i].y - Math.sin(p.angle) * s.z[i],
          });
        }
      });
      nucleons.push(...s.dots.map((n) => ({ ...n, home: base + (n.home ?? 0) })));
    };

    const c1 = fly(main[0], from1, secs);
    if (!later) {
      add(leaving, main, [c1, fly(main[1], from2, secs)], secs);
    } else if (t < second) {
      add(leaving, [main[0], null], [c1, from2], secs);
    } else {
      // the first He4 is on its way; what is left opens in turn
      const R4 = radius(main[0].A);
      drops.push({ ...make(main[0], ball(main[0].A), axis, c1.x, c1.y, 0, secs) });
      nucleons.push(
        ...clusters[0].dots.map((d) => ({ x: c1.x + d.x * R4, y: c1.y + d.y * R4, depth: d.z, proton: d.proton, home: 0 }))
      );
      if (t < last) {
        const f = (t - second) / (last - second);
        const { bodies, dots } = shapeOf(later, later.snap * f ** 1.4);
        bodies.forEach((body) =>
          drops.push({
            body,
            angle: later.angle,
            label: bodies.length === 1 && f < 0.6 ? COMPOUND['8/4'] : '',
            taut: loose,
            skin: 1,
            dx: from2.x,
            dy: from2.y,
          })
        );
        nucleons.push(...dots.map((n) => ({ ...n, x: n.x + from2.x, y: n.y + from2.y, home: 1 + (n.home ?? 0) })));
      } else {
        add(later, main.slice(1), [fly(main[1], laterFrom[0], t - last), fly(main[2], laterFrom[1], t - last)], t - last);
      }
    }
    for (const o of freed) {
      const c = fly(o, neck, secs);
      drops.push({ body: ball(1), angle: 0, label: secs > 0.12 ? o.label : '', taut: 1, skin: 0, dx: c.x, dy: c.y });
      nucleons.push({ x: c.x, y: c.y, depth: 1, proton: false, home: drops.length - 1 });
    }
    return { drops, nucleons, glow };
  };

  return {
    release,
    end,
    jolts: [
      [0.08, 0.08],
      [MERGE, heavy ? 0.07 : 0.14],
      [release, 0.15],
      ...(later ? ([[last, 0.15]] as Array<[number, number]>) : []),
    ],
    at,
    reach: (i, t) =>
      t < leaves[i] ? 0 : travelled(out[i], Math.hypot(starts[i].x, starts[i].y), t - leaves[i], fastest, px) * px,
  };
}
