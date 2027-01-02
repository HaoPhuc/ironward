// Ironward — reaction engine.
//
// Scientific rules (do not "improve"):
// 1. Yield = Q = (total BE of products) − (total BE of reactants), in MeV.
//    The ONLY hard-coded Q-values are fission (fixed 200 MeV schematic) and
//    the He4+He4 special case (−0.09 MeV). Everything else is computed from
//    src/data/nuclei.ts.
// 2. Charged nuclei must cross a Coulomb barrier; neutrons ignore it.
// 3. Pairs with no channel below play an elastic scatter. No invented isotopes.

import { NUCLIDES, ba, massU, mevToU } from './nuclei.ts';
import type { NuclideId } from './nuclei.ts';

export type LineKind = 'toward' | 'away' | 'scatter';

export interface ProductSpec {
  /** Real stocked nuclide, when there is one. */
  id?: NuclideId;
  /** Schematic fission fragment label ("light fragment" / "heavy fragment"). */
  schematic?: 'light' | 'heavy';
  count: number;
  /** B/A used for chart markers of schematic fragments. */
  schematicBa?: number;
  schematicA?: number;
}

export type ResultKind =
  | 'reaction'
  | 'fission'
  | 'capture'
  | 'be8'
  | 'rutherford'
  | 'no-reaction'
  | 'costs-more'
  | 'past-iron';

export interface SplitItem {
  label: string;
  MeV: number;
}

export interface ShotResult {
  kind: ResultKind;
  channelName: string;
  /** Q in MeV; null when nothing was scored. */
  q: number | null;
  /** Q per nucleon of the reactants; null when nothing was scored. */
  qPerNucleon: number | null;
  note: string;
  line: LineKind;
  products: ProductSpec[];
  /** Kinetic-energy split to display (D+T shows the 3.5 / 14.1 MeV split). */
  split?: SplitItem[];
  /** Number of neutrons emitted in a fission event (2 or 3). */
  fissionNeutrons?: number;
  /** True when Q was actually scored (released or absorbed). */
  scored: boolean;
  reactants: [NuclideId, NuclideId];
  ke: number;
}

export const COPY = {
  dtSplitNote:
    'The alpha can stay and heat a plasma. The neutron leaves and damages a wall.',
  ddNote: 'Two deuterons, two doors: the reaction takes either branch about equally.',
  dhe3Note: 'Almost no neutron. Harder barrier than D+T.',
  pb11Note: 'Aneutronic, but the barrier is brutal.',
  be8Note: 'Be-8 falls apart. Stars need a third alpha.',
  pastIronNote:
    'Past iron, fusion absorbs energy. Supernovae spend energy to make the heavy elements.',
  captureNote:
    'U-238 swallowed the neutron. Thermal neutrons do not fission it. No chain.',
  fastFissionNote:
    'Fast fission is possible. A thermal chain reaction still needs fissile U-235 or Pu-239, which this lab does not stock.',
  slowFissionNote:
    'A thermal neutron slips into U-235; the nucleus splits and spits out 2–3 neutrons. The pile chain lives here.',
  fastU235FissionNote:
    'Fast neutrons fission U-235 too — this nucleus does not care how the neutron arrived.',
  moderatorNote:
    'Scatter. Light nuclei can slow a neutron; they are moderators, not fuel.',
  noReactionNote: 'No reaction in this lab — they scatter.',
  rutherfordNote: 'Turned by the Coulomb barrier.',
  costsMoreNote: 'That channel costs more energy than this shot brought.',
} as const;

// ---------------------------------------------------------------------------
// Coulomb barrier (two charged nuclei). Neutrons get 0.
// B = 1.44 * Z1 * Z2 / (1.2 * (A1^(1/3) + A2^(1/3))) MeV
// ---------------------------------------------------------------------------

export function barrierFor(aId: NuclideId, bId: NuclideId): number {
  const a = NUCLIDES[aId];
  const b = NUCLIDES[bId];
  if (a.Z === 0 || b.Z === 0) return 0;
  return (1.44 * a.Z * b.Z) / (1.2 * (Math.cbrt(a.A) + Math.cbrt(b.A)));
}

// ---------------------------------------------------------------------------
// Channel table. Reactant pairs are stored sorted for lookup.
// Q is computed from the BE table unless qOverride is given.
// ---------------------------------------------------------------------------

interface Channel {
  name: string;
  products?: ProductSpec[];
  qOverride?: number;
  note: string;
  split?: SplitItem[];
  /** He4+He4 special case: no products, fixed Q = −0.09. */
  specialBe8?: boolean;
}

function pairKey(a: NuclideId, b: NuclideId): string {
  return [a, b].sort().join('+');
}

function qOf(reactants: NuclideId[], products: NuclideId[]): number {
  const sum = (ids: NuclideId[]) =>
    ids.reduce((acc, id) => acc + NUCLIDES[id].BE_MeV, 0);
  return sum(products) - sum(reactants);
}

const CHANNELS: Record<string, Channel> = {
  [pairKey('D', 'T')]: {
    name: 'D + T → He4 + n',
    products: [{ id: 'He4', count: 1 }, { id: 'n', count: 1 }],
    note: COPY.dtSplitNote,
    split: [
      { label: 'He4 kinetic', MeV: 3.5 },
      { label: 'n kinetic', MeV: 14.1 },
    ],
  },
  [pairKey('D', 'D')]: {
    name: 'D + D → two branches',
    note: COPY.ddNote,
  },
  [pairKey('D', 'He3')]: {
    name: 'D + He3 → He4 + p',
    products: [{ id: 'He4', count: 1 }, { id: 'p', count: 1 }],
    note: COPY.dhe3Note,
  },
  [pairKey('B11', 'p')]: {
    name: 'p + B11 → 3 He4',
    products: [{ id: 'He4', count: 3 }],
    note: COPY.pb11Note,
  },
  [pairKey('He4', 'He4')]: {
    name: 'He4 + He4 → (Be-8, unbound)',
    qOverride: -0.09,
    note: COPY.be8Note,
    specialBe8: true,
  },
};

// D + D has two branches of equal chance; Q comes from the table.
const DD_BRANCHES: Array<{ name: string; products: ProductSpec[]; note: string }> = [
  {
    name: 'D + D → He3 + n',
    products: [{ id: 'He3', count: 1 }, { id: 'n', count: 1 }],
    note: COPY.ddNote,
  },
  {
    name: 'D + D → T + p',
    products: [{ id: 'T', count: 1 }, { id: 'p', count: 1 }],
    note: COPY.ddNote,
  },
];

/** Speed classes for neutron channels. Slow < 0.1 MeV, fast ≥ 1 MeV. */
export function neutronSpeed(ke: number): 'slow' | 'intermediate' | 'fast' {
  if (ke < 0.1) return 'slow';
  if (ke >= 1) return 'fast';
  return 'intermediate';
}

function scatterResult(
  reactants: [NuclideId, NuclideId],
  ke: number,
  note: string,
  kind: ResultKind = 'no-reaction'
): ShotResult {
  return {
    kind,
    channelName: 'elastic scatter',
    q: null,
    qPerNucleon: null,
    note,
    line: 'scatter',
    products: [],
    scored: false,
    reactants,
    ke,
  };
}

/** Schematic heavy fragment mass number; the light one takes what is left. */
const HEAVY_FRAGMENT_A = 140;
/** Schematic fragment B/A, for chart markers only (fission Q stays the fixed 200 MeV). */
const FRAGMENT_BA = 8.5;

/**
 * Schematic fission products for a compound nucleus of mass number
 * `compoundA` (236 for n + U-235). Nucleons are conserved: the light fragment,
 * the heavy fragment and the emitted neutrons add up to compoundA.
 */
function fissionProducts(compoundA: number, neutrons: number): ProductSpec[] {
  return [
    {
      schematic: 'light',
      count: 1,
      schematicA: compoundA - HEAVY_FRAGMENT_A - neutrons,
      schematicBa: FRAGMENT_BA,
    },
    { schematic: 'heavy', count: 1, schematicA: HEAVY_FRAGMENT_A, schematicBa: FRAGMENT_BA },
    { id: 'n', count: neutrons },
  ];
}

/**
 * Resolve a shot: target sits on the pedestal, projectile arrives with `ke` MeV.
 */
export function resolveShot(
  target: NuclideId,
  projectile: NuclideId,
  ke: number
): ShotResult {
  const reactants: [NuclideId, NuclideId] = [target, projectile];
  const a = NUCLIDES[target];
  const b = NUCLIDES[projectile];

  // --- Neutron channels: energy chooses the channel, never the barrier. ---
  if (a.Z === 0 || b.Z === 0) {
    const other = a.Z === 0 ? b : a;
    const otherId = a.Z === 0 ? projectile : target;

    if (otherId === 'U235') {
      // Fission: slow or fast, same fixed 200 MeV schematic.
      const speed = neutronSpeed(ke);
      const fissionNeutrons = Math.random() < 0.5 ? 2 : 3;
      return {
        kind: 'fission',
        channelName:
          speed === 'slow'
            ? 'slow n + U-235 → fission (schematic)'
            : 'fast n + U-235 → fission (schematic)',
        q: 200,
        qPerNucleon: 200 / (a.A + b.A),
        note: speed === 'slow' ? COPY.slowFissionNote : COPY.fastU235FissionNote,
        line: 'toward',
        products: fissionProducts(a.A + b.A, fissionNeutrons),
        fissionNeutrons,
        scored: true,
        reactants,
        ke,
      };
    }

    if (otherId === 'U238') {
      if (ke >= 1) {
        // Fast fission, same 200 MeV schematic.
        const fissionNeutrons = Math.random() < 0.5 ? 2 : 3;
        return {
          kind: 'fission',
          channelName: 'fast n + U-238 → fission (schematic)',
          q: 200,
          qPerNucleon: 200 / (a.A + b.A),
          note: COPY.fastFissionNote,
          line: 'toward',
          products: fissionProducts(a.A + b.A, fissionNeutrons),
          fissionNeutrons,
          scored: true,
          reactants,
          ke,
        };
      }
      // Slow (or intermediate) neutron: capture, score 0.
      return {
        kind: 'capture',
        channelName: 'n + U-238 → capture',
        q: 0,
        qPerNucleon: 0,
        note: COPY.captureNote,
        line: 'scatter',
        products: [],
        scored: false,
        reactants,
        ke,
      };
    }

    if (otherId === 'C12' || otherId === 'Fe56' || otherId === 'Ni62') {
      return scatterResult(reactants, ke, COPY.moderatorNote, 'no-reaction');
    }

    // n + any other stocked nuclide: no channel in the table.
    return scatterResult(reactants, ke, COPY.noReactionNote);
  }

  // --- Two charged nuclei: barrier first. ---
  const B = barrierFor(target, projectile);
  if (ke < 0.15 * B) {
    return {
      kind: 'rutherford',
      channelName: 'Rutherford scatter',
      q: null,
      qPerNucleon: null,
      note: COPY.rutherfordNote,
      line: 'scatter',
      products: [],
      scored: false,
      reactants,
      ke,
    };
  }

  const channel = CHANNELS[pairKey(target, projectile)];

  if (channel) {
    // He4 + He4 special case: no products, fixed Q = −0.09.
    if (channel.specialBe8) {
      if (ke < Math.abs(channel.qOverride!)) {
        return {
          kind: 'costs-more',
          channelName: channel.name,
          q: null,
          qPerNucleon: null,
          note: COPY.costsMoreNote,
          line: 'away',
          products: [],
          scored: false,
          reactants,
          ke,
        };
      }
      return {
        kind: 'be8',
        channelName: channel.name,
        q: channel.qOverride!,
        qPerNucleon: channel.qOverride! / (a.A + b.A),
        note: channel.note,
        line: 'away',
        products: [],
        scored: true,
        reactants,
        ke,
      };
    }

    // D + D: pick a branch at equal chance.
    let products: ProductSpec[];
    let name: string;
    let note: string;
    if (pairKey(target, projectile) === pairKey('D', 'D')) {
      const branch = DD_BRANCHES[Math.random() < 0.5 ? 0 : 1];
      products = branch.products;
      name = branch.name;
      note = branch.note;
    } else {
      products = channel.products!;
      name = channel.name;
      note = channel.note;
    }

    const productIds = products.flatMap((p) =>
      p.id ? Array<ProductIdLike>(p.count).fill(p.id) : []
    );
    const q = qOf([target, projectile], productIds as NuclideId[]);

    // A negative-Q channel needs the shot to bring at least |Q|.
    if (q < 0 && ke < Math.abs(q)) {
      return {
        kind: 'costs-more',
        channelName: name,
        q: null,
        qPerNucleon: null,
        note: COPY.costsMoreNote,
        line: 'away',
        products: [],
        scored: false,
        reactants,
        ke,
      };
    }

    return {
      kind: 'reaction',
      channelName: name,
      q,
      qPerNucleon: q / (a.A + b.A),
      note,
      line: q >= 0 ? 'toward' : 'away',
      products,
      split: channel.split,
      scored: true,
      reactants,
      ke,
    };
  }

  // Charged nucleus onto Fe56 / Ni62: past the peak, only a failed attempt.
  const heavy = [target, projectile].find(
    (id) => id === 'Fe56' || id === 'Ni62'
  );
  if (heavy) {
    return {
      kind: 'past-iron',
      channelName: `fusion attempt: ${NUCLIDES[reactants[0]].symbol} + ${
        NUCLIDES[reactants[1]].symbol
      } (past the peak)`,
      q: null,
      qPerNucleon: null,
      note: COPY.pastIronNote,
      line: 'away',
      products: [],
      scored: false,
      reactants,
      ke,
    };
  }

  // No channel for this pair in the table: elastic scatter.
  return scatterResult(reactants, ke, COPY.noReactionNote);
}

type ProductIdLike = NuclideId;

// Chart helper for the Bench side panel: B/A points to mark.
export function markersFor(result: ShotResult) {
  const reactantMarkers = result.reactants.map((id) => ({
    a: NUCLIDES[id].A,
    ba: ba(NUCLIDES[id]),
    label: NUCLIDES[id].symbol,
    kind: 'reactant' as const,
  }));
  const productMarkers = result.products.flatMap((p) => {
    if (p.id) {
      return [
        {
          a: NUCLIDES[p.id].A,
          ba: ba(NUCLIDES[p.id]),
          label: NUCLIDES[p.id].symbol,
          kind: 'product' as const,
        },
      ];
    }
    if (p.schematic) {
      return [
        {
          a: p.schematicA ?? 0,
          ba: p.schematicBa ?? 8.5,
          label: p.schematic === 'light' ? 'light frag.' : 'heavy frag.',
          kind: 'product' as const,
        },
      ];
    }
    return [];
  });
  return { reactantMarkers, productMarkers };
}

/**
 * Nucleon-weighted average binding per nucleon before and after a table
 * reaction: <B/A> = (total BE) / (total A). Because A is conserved,
 * Q = nucleons × (baAfter − baBefore) exactly, and Q per nucleon is simply
 * the rise in average B/A. Only for 'reaction' results: fission Q is a fixed
 * schematic and He4+He4 has no stocked product.
 */
export interface BindingBalance {
  nucleons: number;
  baBefore: number;
  baAfter: number;
}

export function bindingBalance(result: ShotResult): BindingBalance | null {
  if (result.kind !== 'reaction') return null;
  if (result.products.some((p) => !p.id)) return null;
  const nucleons = result.reactants.reduce((s, id) => s + NUCLIDES[id].A, 0);
  const beBefore = result.reactants.reduce((s, id) => s + NUCLIDES[id].BE_MeV, 0);
  const beAfter = result.products.reduce(
    (s, p) => s + NUCLIDES[p.id as NuclideId].BE_MeV * p.count,
    0
  );
  return { nucleons, baBefore: beBefore / nucleons, baAfter: beAfter / nucleons };
}

/**
 * The mass that went missing as Q = Δm·c². `fraction` is the share of the
 * reactants' rest mass; it is negative when the products are heavier. Null when
 * no Q was scored: a scatter rearranges nothing, and the capture's real Q is
 * not modelled here, so it must not be reported as "no mass lost".
 */
export interface MassLedger {
  beforeU: number;
  lostU: number;
  fraction: number;
}

export function massLedger(result: ShotResult): MassLedger | null {
  if (!result.scored || result.q === null) return null;
  const beforeU = result.reactants.reduce((s, id) => s + massU(NUCLIDES[id]), 0);
  const lostU = mevToU(result.q);
  return { beforeU, lostU, fraction: lostU / beforeU };
}
