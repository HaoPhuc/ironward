// Ironward — nuclei as liquid drops.
//
// Pure geometry and motion, plus the two stories of the /drops prototype. The
// drawing lives in dropArt.ts, the Bench's collisions in collide.ts. Rules:
// 1. Nuclear matter hardly compresses, so a drop keeps its volume however it is
//    stretched, joined or pinched. Radii go as A^(1/3). One unit = one nucleon.
// 2. A split or a merge keeps the centre of mass where it was.
// 3. The hills are sketches. They get the order right (climb, top, long way
//    down) and carry no numbers. Fission stays schematic.

export interface Slice {
  z: number;
  r: number;
}
/** One closed drop as a profile of revolution about the axis. */
export type Body = Slice[];

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
export const smooth = (a: number, b: number, x: number) => {
  const f = clamp01((x - a) / (b - a));
  return f * f * (3 - 2 * f);
};
const mix = (a: number, b: number, f: number) => a + (b - a) * f;

/** Two spheres blended into one skin. Negative inside. */
function skin(z: number, r: number, z1: number, r1: number, z2: number, r2: number, k: number): number {
  const a = Math.hypot(z - z1, r) - r1;
  const b = Math.hypot(z - z2, r) - r2;
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(0, k - Math.abs(a - b)) / k;
  return Math.min(a, b) - (h * h * k) / 4;
}

function profile(z1: number, r1: number, z2: number, r2: number, k: number, samples: number): Body[] {
  const on = (z: number) => skin(z, 0, z1, r1, z2, r2, k);
  const lo = Math.min(z1 - r1, z2 - r2) - k - 0.05;
  const hi = Math.max(z1 + r1, z2 + r2) + k + 0.05;
  const edge = (out: number, into: number) => {
    for (let i = 0; i < 20; i++) {
      const m = (out + into) / 2;
      if (on(m) < 0) into = m;
      else out = m;
    }
    return into;
  };
  // where the axis runs through matter
  const spans: Array<[number, number]> = [];
  const coarse = 90;
  let start: number | null = null;
  for (let i = 0; i <= coarse; i++) {
    const z = lo + ((hi - lo) * i) / coarse;
    const before = lo + ((hi - lo) * (i - 1)) / coarse;
    if (on(z) < 0 && start === null) start = edge(before, z);
    if (on(z) >= 0 && start !== null) {
      spans.push([start, edge(z, before)]);
      start = null;
    }
  }
  const top = r1 + r2 + k;
  return spans.map(([a, b]) =>
    Array.from({ length: samples + 1 }, (_, i) => {
      // cosine spacing keeps the round ends round
      const z = (a + b) / 2 - ((b - a) / 2) * Math.cos((Math.PI * i) / samples);
      if (i === 0 || i === samples) return { z, r: 0 };
      let inside = 0;
      let outside = top;
      for (let j = 0; j < 15; j++) {
        const m = (inside + outside) / 2;
        if (skin(z, m, z1, r1, z2, r2, k) < 0) inside = m;
        else outside = m;
      }
      return { z, r: inside };
    })
  );
}

export function volume(bodies: Body[]): number {
  let v = 0;
  for (const b of bodies) {
    for (let i = 1; i < b.length; i++) {
      const p = b[i - 1];
      const q = b[i];
      v += ((q.z - p.z) * Math.PI * (p.r * p.r + p.r * q.r + q.r * q.r)) / 3;
    }
  }
  return v;
}

export const volumeOf = (A: number) => (4 / 3) * Math.PI * A;

/**
 * Drops of A1 and A2 nucleons with centres `d` apart, A1 on the left. They
 * share a skin while close and a neck while parting; `reach` is how far apart
 * their surfaces can be and still be joined.
 */
export function joined(A1: number, A2: number, d: number, reach: number, samples = 90): Body[] {
  const r1 = Math.cbrt(A1);
  const r2 = Math.cbrt(A2);
  const k0 = reach * 2.1;
  const gap = d - r1 - r2;
  const k = k0 * (1 - smooth(0.35 * k0, 1.1 * k0, gap));
  const z1 = (-d * A2) / (A1 + A2);
  const z2 = (d * A1) / (A1 + A2);
  // scale the spheres until the volume is exactly that of the nucleons
  let lo = 0.6;
  let hi = 1.5;
  for (let i = 0; i < 11; i++) {
    const s = (lo + hi) / 2;
    if (volume(profile(z1, r1 * s, z2, r2 * s, k, 64)) < volumeOf(A1 + A2)) lo = s;
    else hi = s;
  }
  const s = (lo + hi) / 2;
  return profile(z1, r1 * s, z2, r2 * s, k, samples);
}

/**
 * Where a piece of the fluid sits: `u` is the share of the volume to its left,
 * `v` its place across the drop (-1…1). Following fixed (u, v) is how an
 * incompressible drop carries its nucleons along as it changes shape.
 */
export function carry(bodies: Body[]): (u: number, v: number) => { x: number; y: number } {
  const steps: Array<{ p: Slice; q: Slice; until: number; dv: number }> = [];
  let seen = 0;
  for (const b of bodies) {
    for (let i = 1; i < b.length; i++) {
      const p = b[i - 1];
      const q = b[i];
      const dv = ((q.z - p.z) * Math.PI * (p.r * p.r + p.r * q.r + q.r * q.r)) / 3;
      if (dv <= 0) continue;
      seen += dv;
      steps.push({ p, q, until: seen, dv });
    }
  }
  return (u, v) => {
    const goal = clamp01(u) * seen;
    let lo = 0;
    let hi = steps.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (steps[m].until >= goal) hi = m;
      else lo = m + 1;
    }
    const { p, q, until, dv } = steps[lo];
    const f = clamp01((goal - until + dv) / dv);
    return { x: mix(p.z, q.z, f), y: v * mix(p.r, q.r, f) };
  };
}

// --- the two stories ---------------------------------------------------------

export interface Nucleon {
  x: number;
  y: number;
  /** -1 at the back of the drop, 1 at the front. */
  depth: number;
  proton: boolean;
  /** Which drop holds it; worked out from its place when left out. */
  home?: number;
}

export interface Drop {
  body: Body;
  /** Direction of the body's axis, radians. */
  angle: number;
  label: string;
  /** Name above the drop instead of below, out of an incoming shot's way. */
  above?: boolean;
  /** 0 floppy … 1 taut, from binding energy per nucleon. */
  taut: number;
  /** 1 with a skin; fades to 0 for a lone nucleon, which is no drop at all. */
  skin: number;
  /** How far the whole drop has moved off its axis. */
  dx?: number;
  dy?: number;
}

export interface Moment {
  drops: Drop[];
  nucleons: Nucleon[];
  /** 0…1, energy arriving in the scene. */
  glow: number;
}

export interface Knot {
  t: number;
  /** Height on the sketched hill. */
  u: number;
  slope: number;
}

export interface Story {
  hill: Knot[];
  /** The top of the hill: let go before it and things go back. */
  top: number;
  /** Stage boundaries and what to say in each. */
  stages: Array<{ until: number; name: string; say: string }>;
  /** Centre distance at time t, for a stage of half-width `half` units. */
  apart: (t: number, half: number) => number;
  at: (t: number, half: number) => Moment;
}

/** Height of the hill at t (cubic between knots). */
export function height(hill: Knot[], t: number): number {
  const i = Math.max(1, hill.findIndex((k) => k.t >= t));
  const a = hill[i - 1];
  const b = hill[i];
  const w = b.t - a.t;
  const f = clamp01((t - a.t) / w);
  const f2 = f * f;
  const f3 = f2 * f;
  return (
    (2 * f3 - 3 * f2 + 1) * a.u +
    (f3 - 2 * f2 + f) * w * a.slope +
    (3 * f2 - 2 * f3) * b.u +
    (f3 - f2) * w * b.slope
  );
}

export function slopeAt(hill: Knot[], t: number): number {
  const e = 1e-3;
  const a = Math.max(0, t - e);
  const b = Math.min(1, t + e);
  return (height(hill, b) - height(hill, a)) / (b - a);
}

export interface Rolling {
  t: number;
  v: number;
}

/** Let the ball roll for dt seconds, with drag. It stops at either end. */
export function roll(s: Rolling, hill: Knot[], dt: number): Rolling {
  let { t, v } = s;
  const n = Math.max(1, Math.ceil(dt / 0.004));
  for (let i = 0; i < n; i++) {
    v += (-1.1 * slopeAt(hill, t) - 4.2 * v) * (dt / n);
    t += v * (dt / n);
    if (t <= 0 || t >= 1) return { t: clamp01(t), v: 0 };
  }
  return { t, v };
}

/** B/A over iron's: how tightly the skin holds. */
const TAUT = { D: 0.13, T: 0.32, He4: 0.8, heavy: 0.86, fragment: 0.96 };

// D + T: two protons and three neutrons. (u, v) before the merge, then after.
const DT: Array<{ u: number; v: number; u2: number; v2: number; proton: boolean }> = [
  { u: 0.12, v: -0.35, u2: 0.16, v2: 0.1, proton: true },
  { u: 0.28, v: 0.35, u2: 0.38, v2: -0.62, proton: false },
  { u: 0.54, v: -0.1, u2: 0.42, v2: 0.62, proton: true },
  { u: 0.8, v: -0.58, u2: 0.64, v2: -0.1, proton: false },
  { u: 0.8, v: 0.58, u2: 0.9, v2: 0, proton: false },
];
const DT_NECK = 0.62;
const DT_TOUCH = Math.cbrt(2) + Math.cbrt(3) + DT_NECK * 0.9;
const THROW = -0.56;

const turn = (p: { x: number; y: number }, a: number) => ({
  x: p.x * Math.cos(a) - p.y * Math.sin(a),
  y: p.x * Math.sin(a) + p.y * Math.cos(a),
});

export const FUSION: Story = {
  top: 0.36,
  hill: [
    { t: 0, u: 0, slope: 0.35 },
    { t: 0.36, u: 0.42, slope: 0 },
    { t: 0.56, u: -0.5, slope: -2.6 },
    { t: 0.7, u: -0.74, slope: -1 },
    { t: 1, u: -1.05, slope: -1.1 },
  ],
  stages: [
    { until: 0.02, name: 'Apart', say: 'Deuterium and tritium. Pull them together, or push the ball up the hill.' },
    { until: 0.36, name: 'Pushing apart', say: 'Both are positive, so they push each other away, harder the closer they get. Let go now and they drift back.' },
    { until: 0.44, name: 'Touching', say: 'Over the top. The strong force only reaches this far, and now it takes over.' },
    { until: 0.56, name: 'Joining', say: 'The skins join and the two drops pull into one.' },
    { until: 0.68, name: 'One drop', say: 'Five nucleons, for an instant. This drop cannot hold them all.' },
    { until: 0.97, name: 'Throwing one out', say: 'One neutron is thrown out. The four that stay close up into He4.' },
    { until: 1.01, name: 'Done', say: 'He4 is far more tightly bound. The difference, 17.6 MeV, leaves as motion, most of it with the neutron.' },
  ],
  apart: (t, half) => {
    const far = (half - 1.9) / 0.6;
    if (t < 0.4) return mix(far, DT_TOUCH, t / 0.4);
    return DT_TOUCH * (1 - smooth(0.4, 0.56, t));
  },
  at: (t, half) => {
    const before = t < 0.61;
    const leave = clamp01((t - 0.66) / 0.34) * Math.min(6, (half - 1.4) / (0.8 * Math.cos(THROW)));
    const swap = smooth(0.56, 0.66, t);
    const after = swap >= 1 ? joined(4, 1, leave, 0.5) : null;
    const first = after ?? joined(2, 3, FUSION.apart(Math.min(t, 0.61), half), DT_NECK);
    // both shapes are the same ball while the nucleons change places
    const second = after ?? (swap > 0 ? joined(4, 1, leave, 0.5) : first);
    const bodies = before ? first : second;
    const apart = bodies.length > 1;
    const names = before ? ['D', 'T'] : ['He4', 'n'];
    const taut = before ? [TAUT.D, TAUT.T] : [TAUT.He4, 1];
    const inFirst = carry(first);
    const inSecond = carry(second);
    return {
      drops: bodies.map((body, i) => ({
        body,
        angle: before ? 0 : THROW,
        label: apart ? names[i] : t > 0.52 && t < 0.72 ? 'He5, for an instant' : '',
        taut: apart ? taut[i] : 0.35,
        skin: apart && names[i] === 'n' ? 1 - smooth(0.72, 0.84, t) : 1,
      })),
      nucleons: DT.map((n) => {
        const a = inFirst(n.u, n.v);
        const b = turn(inSecond(n.u2, n.v2), THROW);
        return { x: mix(a.x, b.x, swap), y: mix(a.y, b.y, swap), depth: 1, proton: n.proton };
      }),
      glow: smooth(0.4, 0.58, t) * (1 - smooth(0.62, 1, t)),
    };
  },
};

const LIGHT = 94;
const HEAVY = 140;
const NECK = 1.7;
const SNAP = Math.cbrt(LIGHT) + Math.cbrt(HEAVY) + NECK * 0.96;

/**
 * 234 nucleons packed evenly in a ball, then read off left to right, so the
 * light fragment takes the left 94. Protons are shared 38 / 54.
 */
const FLUID = (() => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pts: Array<{ x: number; y: number; z: number }> = [];
  while (pts.length < LIGHT + HEAVY) {
    // of a few random spots, keep the one with the most room around it
    let best = { x: 0, y: 0, z: 0 };
    let room = -1;
    for (let c = 0; c < 14; ) {
      const q = { x: rnd() * 2 - 1, y: rnd() * 2 - 1, z: rnd() * 2 - 1 };
      if (Math.hypot(q.x, q.y, q.z) > 1) continue;
      c++;
      const d = pts.reduce((m, o) => Math.min(m, (o.x - q.x) ** 2 + (o.y - q.y) ** 2 + (o.z - q.z) ** 2), 9);
      if (d > room) [best, room] = [q, d];
    }
    pts.push(best);
  }
  pts.sort((a, b) => a.x - b.x);
  return pts.map((q, i) => {
    const light = i < LIGHT;
    const [z, a] = light ? [38, LIGHT] : [54, HEAVY];
    const k = ((light ? i : i - LIGHT) * 37) % a;
    const across = Math.sqrt(Math.max(1e-6, 1 - q.x * q.x));
    return { u: 0.02 + (0.96 * (i + 0.5)) / pts.length, v: (0.9 * q.y) / across, depth: q.z / across, proton: k < z };
  });
})();

/** The two neutrons that leave: from where in the drop, and which way. */
const FREED = [
  { u: 0.37, v: -0.35, angle: -1.12 },
  { u: 0.45, v: 0.35, angle: 1.9 },
];

export const FISSION: Story = {
  top: 0.42,
  hill: [
    { t: 0, u: 0, slope: 0.25 },
    { t: 0.24, u: 0.26, slope: 1.15 },
    { t: 0.42, u: 0.38, slope: 0 },
    { t: 0.68, u: -0.12, slope: -2.2 },
    { t: 1, u: -0.9, slope: -1.7 },
  ],
  stages: [
    { until: 0.02, name: 'At rest', say: 'U-236, just after U-235 took in a neutron. Pull its ends apart, or push the ball up the hill.' },
    { until: 0.42, name: 'Stretching', say: 'Surface tension wants a ball. Let go now and the drop springs back.' },
    { until: 0.6, name: 'Past the top', say: 'Over the top. The protons’ push now beats the surface tension, and the drop stretches on its own.' },
    { until: 0.68, name: 'Necking', say: 'A neck forms and thins. The two ends are already two nuclei.' },
    { until: 0.97, name: 'Split', say: 'The neck snaps. The halves pull round and drive each other apart, and spare neutrons come loose.' },
    { until: 1.01, name: 'Done', say: 'Two fragments nearer iron, and two neutrons. This game uses a fixed 200 MeV for every split.' },
  ],
  apart: (t, half) => {
    const far = Math.max(SNAP + 2, (half - 5.6) / 0.6);
    if (t < 0.42) return mix(0, 7.4, t / 0.42);
    if (t < 0.68) return mix(7.4, SNAP, (t - 0.42) / 0.26);
    return mix(SNAP, far, (t - 0.68) / 0.32);
  },
  at: (t, half) => {
    const bodies = joined(LIGHT, HEAVY, FISSION.apart(t, half), NECK, 120);
    const apart = bodies.length > 1;
    const free = clamp01((t - 0.7) / 0.3);
    const inside = carry(bodies);
    return {
      drops: [
        ...bodies.map((body, i) => ({
          body,
          angle: 0,
          label: apart ? ['light fragment', 'heavy fragment'][i] : t < 0.3 ? 'U-236' : '',
          taut: apart ? TAUT.fragment : TAUT.heavy,
          skin: 1,
        })),
      ],
      nucleons: [
        ...FLUID.map((n) => ({ ...inside(n.u, n.v), depth: n.depth, proton: n.proton })),
        ...FREED.map((n) => {
          const p = inside(n.u, n.v);
          const fly = 8.2 * free;
          // leave the fragment they were in, then fly clear of it
          return {
            x: mix(p.x, 0, smooth(0, 0.2, free)) + Math.cos(n.angle) * fly,
            y: p.y + Math.sin(n.angle) * fly,
            depth: 1,
            proton: false,
          };
        }),
      ],
      glow: smooth(0.6, 0.72, t) * (1 - smooth(0.74, 1, t)),
    };
  },
};

export function stageAt(story: Story, t: number) {
  return story.stages.find((s) => t < s.until) ?? story.stages[story.stages.length - 1];
}
