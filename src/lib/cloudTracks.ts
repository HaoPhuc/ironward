// Ironward — what a cloud chamber would keep of each shot.
//
// Rules this file holds to:
// 1. Only charged particles leave a track. A neutron leaves nothing; it can
//    still knock a charged nucleus loose, and that one does leave a track.
// 2. Outgoing directions conserve momentum in the plane of the plate, with the
//    shot's own momentum included (non-relativistic, masses taken as A).
// 3. Track weight follows ionisation, z²/v². Length follows range in air, on a
//    compressed scale so a 1 mm stub and a 10 cm track both fit.
// 4. Fission stays schematic: two fixed-length fragment tracks, no energies.

import { NUCLIDES } from '../data/nuclei.ts';
import type { NuclideId } from '../data/nuclei.ts';
import type { ShotResult } from '../data/reactions.ts';

export interface Vec {
  x: number;
  y: number;
}

export interface Outgoing {
  label: string;
  /** Unit direction on the plate. */
  dir: Vec;
  /** False for neutrons: nothing to see. */
  charged: boolean;
  /** Track length in plate units. */
  length: number;
  /** 0…1, how dense the droplets are. */
  weight: number;
  A: number;
  Z: number;
  /** The stocked nuclide, when it is one. */
  id?: NuclideId;
  /** Speed in √(MeV per nucleon); null for the schematic fragments. */
  v: number | null;
}

/** Tracks shorter than this many mm of air are too short to see. */
const MIN_RANGE_MM = 0.5;
/** Anything that would travel this far runs off the plate. */
const LEAVES_MM = 500;
export const OFF_PLATE = 1200;

/** v²/c² for E MeV shared over A nucleons. */
const beta2 = (E: number, A: number) => (2 * E) / (931.5 * A);

/** A slow ion drags some of its electrons along, which hides part of its charge. */
function effectiveZ(E: number, A: number, Z: number): number {
  return Z * (1 - Math.exp(-125 * Math.sqrt(beta2(E, A)) * Z ** (-2 / 3)));
}

/** Rough range in air: the proton rule (E/9.3)^1.8 m, scaled by A/z². */
export function rangeMm(E: number, A: number, Z: number): number {
  if (Z === 0 || E <= 0) return 0;
  return (A / effectiveZ(E, A, Z) ** 2) * (E / A / 9.3) ** 1.8 * 1000;
}

export function trackLength(mm: number): number {
  if (mm < MIN_RANGE_MM) return 0;
  if (mm >= LEAVES_MM) return OFF_PLATE;
  return 34 + 62 * Math.log10(mm);
}

/** Droplet density from ionisation, on a log scale. */
export function trackWeight(E: number, A: number, Z: number): number {
  if (Z === 0 || E <= 0) return 0;
  const ionisation = effectiveZ(E, A, Z) ** 2 / beta2(E, A);
  return Math.max(0.1, Math.min(1, (Math.log10(ionisation) - 1.2) / 2.8));
}

function particle(id: NuclideId, vx: number, vy: number): Outgoing {
  const { A, Z, symbol } = NUCLIDES[id];
  const v = Math.hypot(vx, vy);
  const E = 0.5 * A * v * v;
  return {
    label: symbol,
    dir: v > 0 ? { x: vx / v, y: vy / v } : { x: 0, y: 1 },
    charged: Z > 0,
    length: Z > 0 ? trackLength(rangeMm(E, A, Z)) : OFF_PLATE,
    weight: trackWeight(E, A, Z),
    A,
    Z,
    id,
    v,
  };
}

/** Two or three bodies thrown out of the centre of mass, then carried along by it. */
function burst(ids: NuclideId[], q: number, result: ShotResult, dir: Vec, rnd: () => number): Outgoing[] {
  const mt = NUCLIDES[result.reactants[0]].A;
  const mp = NUCLIDES[result.reactants[1]].A;
  const drift = (mp * Math.sqrt((2 * result.ke) / mp)) / (mp + mt);
  const E = Math.max(0, q + (result.ke * mt) / (mp + mt));
  const turn = rnd() * Math.PI * 2;
  return ids.map((id, i) => {
    const m = NUCLIDES[id].A;
    // two bodies share momentum; three equal ones leave 120° apart
    const speed =
      ids.length === 2
        ? Math.sqrt((2 * E * (NUCLIDES[ids[1 - i]].A / m)) / (mp + mt))
        : Math.sqrt((2 * E) / (ids.length * m));
    const ang = turn + (i / ids.length) * Math.PI * 2;
    return particle(id, drift * dir.x + speed * Math.cos(ang), drift * dir.y + speed * Math.sin(ang));
  });
}

/**
 * Everything that leaves the collision point, neutrons included. `dir` is the
 * shot's direction at contact and `normal` points from the target to it. For a
 * scatter this is only the struck nucleus: the shot draws its own way out.
 */
export function outgoing(result: ShotResult, dir: Vec, normal: Vec, rnd: () => number): Outgoing[] {
  if (result.kind === 'capture') return [];
  if (result.kind === 'be8') return burst(['He4', 'He4'], 0, result, dir, rnd);
  if (result.kind === 'reaction') {
    const ids = result.products.flatMap((p) => (p.id ? Array<NuclideId>(p.count).fill(p.id) : []));
    return burst(ids, result.q ?? 0, result, dir, rnd);
  }
  if (result.kind === 'fission') {
    const ang = rnd() * Math.PI * 2;
    // the 38 and 54 protons only colour the drawing; they add up to uranium's 92
    const fragment = (label: string, a: number, length: number, A: number, Z: number): Outgoing => ({
      label,
      dir: { x: Math.cos(a), y: Math.sin(a) },
      charged: true,
      length,
      weight: 1,
      A,
      Z,
      v: null,
    });
    const [light, heavy] = result.products;
    return [
      fragment('light fragment', ang, 132, light.schematicA ?? 0, 38),
      fragment('heavy fragment', ang + Math.PI, 104, heavy.schematicA ?? 0, 54),
      ...Array.from({ length: result.fissionNeutrons ?? 0 }, () => {
        const a = rnd() * Math.PI * 2;
        return { ...particle('n', Math.cos(a), Math.sin(a)), v: null };
      }),
    ];
  }
  // a bounce: the target takes the push along the line of centres
  const mt = NUCLIDES[result.reactants[0]].A;
  const mp = NUCLIDES[result.reactants[1]].A;
  const into = -(dir.x * normal.x + dir.y * normal.y) * Math.sqrt((2 * result.ke) / mp);
  const kick = ((2 * mp) / (mp + mt)) * Math.max(0, into);
  return [particle(result.reactants[0], -normal.x * kick, -normal.y * kick)];
}

const COUNT = ['none', 'one', 'two', 'three', 'four'];

/** One line on how to read the shot off the plate. */
export function readPlate(result: ShotResult | null, shot: NuclideId, out: Outgoing[]): string {
  const chargedIn = NUCLIDES[shot].Z > 0;
  if (!result) {
    return chargedIn
      ? 'It missed. One track, and nothing else.'
      : 'The neutron missed. Nothing on the plate.';
  }
  const seen = out.filter((o) => o.charged && o.length > 0).length;
  const hidden = out.filter((o) => !o.charged).length;
  if (result.kind === 'capture') return 'The neutron went in and nothing came out. The plate is blank.';
  const bounced = !['reaction', 'fission', 'be8'].includes(result.kind);
  if (bounced) {
    if (chargedIn) {
      return seen
        ? 'One track with a sharp kink. The stub at the kink is the nucleus it hit.'
        : 'One track with a sharp kink. The nucleus it hit barely moved.';
    }
    return seen
      ? 'A track that starts from nowhere: the nucleus an unseen neutron hit.'
      : 'The neutron bounced off. Nothing on the plate.';
  }
  const parts = `${chargedIn ? 'One track in' : 'No track in'}, ${COUNT[seen]} out.`;
  if (!hidden) return parts;
  return `${parts} ${hidden === 1 ? 'A neutron left too, unseen.' : `${COUNT[hidden][0].toUpperCase()}${COUNT[hidden].slice(1)} neutrons left too, unseen.`}`;
}
