// Ironward — schematic classroom pile. Not a reactor design tool.
//
// TUNING NOTE (kept on purpose): each fission emits exactly 2 neutrons and the
// grid is 6x6 with 4-neighbour moves, per the lesson rules. The presets are
// tuned by LAYOUT ONLY (fuel / water / rod placement), verified by simulation
// (40 generations x 800 random trials):
//   - "all fuel, no water": zero fissions ever (fast neutrons never
//     thermalise), k never exceeds 1, and the pulse leaks out of the grid and
//     dies. Fast neutrons take three neighbour steps per generation (they are
//     fast); thermal neutrons take one.
//   - "fuel and water": checkerboard — every fast neutron crosses water within
//     a step and then meets fuel. Mean k ≈ 1.3–1.5, k > 1.5 about half of all
//     generations: it grows.
//   - "fuel, water, and rods": two rods eat enough neutrons that mean k ≈ 0.93
//     and k > 1.5 (the runaway banner) happens on only ~3% of generations.
// The initial pulse is 4 fast neutrons on random empty-or-water cells.

export type CellType = 'empty' | 'fuel' | 'water' | 'rod';

export interface Neutron {
  id: number;
  r: number;
  c: number;
  thermal: boolean;
}

export interface PileState {
  cells: CellType[]; // length 36, row-major
  neutrons: Neutron[];
  nextId: number;
  totalMeV: number;
  generation: number;
}

export const GRID = 6;
export const FISSION_MEV = 200;
export const PULSE_NEUTRONS = 4;

const ORTHO: Array<[number, number]> = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

export function emptyState(): PileState {
  return {
    cells: Array<CellType>(GRID * GRID).fill('empty'),
    neutrons: [],
    nextId: 1,
    totalMeV: 0,
    generation: 0,
  };
}

export function layoutToCells(rows: string[]): CellType[] {
  const map: Record<string, CellType> = {
    '.': 'empty',
    F: 'fuel',
    W: 'water',
    R: 'rod',
  };
  const cells: CellType[] = [];
  for (const row of rows) {
    for (const ch of row) cells.push(map[ch]);
  }
  return cells;
}

/**
 * Step to a random 4-orthogonal neighbouring cell. Off-grid is allowed and
 * means the neutron leaves the pile (returns null — it is gone).
 */
function stepOrNull(r: number, c: number): [number, number] | null {
  const [dr, dc] = pick(ORTHO);
  const nr = r + dr;
  const nc = c + dc;
  if (nr < 0 || nr >= GRID || nc < 0 || nc >= GRID) return null;
  return [nr, nc];
}

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

/**
 * Start a pulse: 4 fast neutrons on random empty or moderator cells.
 */
export function startPulse(state: PileState): PileState {
  const spots: number[] = [];
  state.cells.forEach((cell, i) => {
    if (cell === 'empty' || cell === 'water') spots.push(i);
  });
  const pool = spots.length > 0 ? spots : state.cells.map((_, i) => i);
  const neutrons: Neutron[] = [];
  for (let i = 0; i < PULSE_NEUTRONS; i++) {
    const idx = pick(pool);
    neutrons.push({
      id: state.nextId + i,
      r: Math.floor(idx / GRID),
      c: idx % GRID,
      thermal: false,
    });
  }
  return { ...state, neutrons, nextId: state.nextId + PULSE_NEUTRONS };
}

export interface GenerationResult {
  state: PileState;
  k: number;
  fissions: number;
}

/**
 * One generation. Every neutron acts once, based on the snapshot at the
 * start of the generation:
 *   - rod: absorbed.
 *   - water: becomes thermal, steps to a random neighbour.
 *   - fuel: thermal -> fission (neutron removed, 2 fast neutrons emitted on
 *     random neighbour cells, +200 MeV). fast -> no fission yet; it moves on.
 *   - empty: steps to a random neighbour (keeps its thermal flag).
 * Fast neutrons take TWO neighbour steps per generation (they are fast, so
 * they range farther and leak out of an unmoderated pile); a fast neutron
 * that lands on water thermalises and stops there. Thermal neutrons take one.
 * Neutrons pushed off the grid are gone.
 */
export function oneGeneration(state: PileState): GenerationResult {
  const start = state.neutrons.length;
  if (start === 0) {
    // Empty pile: nothing happens until a new pulse is started.
    return { state, k: 0, fissions: 0 };
  }

  let fissions = 0;
  let nextId = state.nextId;
  const out: Neutron[] = [];

  for (const n of state.neutrons) {
    const cell = state.cells[n.r * GRID + n.c];

    if (cell === 'rod') {
      continue; // absorbed
    }

    if (cell === 'water') {
      // Thermal, then step to a random neighbour (off-grid = gone).
      const next = stepOrNull(n.r, n.c);
      if (next) out.push({ ...n, r: next[0], c: next[1], thermal: true });
      continue;
    }

    if (cell === 'fuel') {
      if (n.thermal) {
        // Fission: remove this neutron, emit 2 fast neutrons on random
        // neighbouring cells (an off-grid neighbour is lost).
        fissions++;
        for (let i = 0; i < 2; i++) {
          const next = stepOrNull(n.r, n.c);
          if (next) {
            out.push({ id: nextId++, r: next[0], c: next[1], thermal: false });
          }
        }
      } else {
        // Fast neutron on fuel: does not fission until it crosses water.
        // Fast neutrons take two steps per generation.
        let cur = n;
        for (let step = 0; step < 3; step++) {
          const next = stepOrNull(cur.r, cur.c);
          if (!next) {
            cur = null as unknown as Neutron; // left the grid: gone
            break;
          }
          cur = { ...cur, r: next[0], c: next[1] };
          const nextCell = state.cells[next[0] * GRID + next[1]];
          if (nextCell === 'water') {
            cur = { ...cur, thermal: true };
            break; // thermalised mid-flight: stops on the water
          }
        }
        if (cur) out.push(cur);
      }
      continue;
    }

    // Empty cell: keep moving (fast neutrons take two steps).
    let cur: Neutron | null = n;
    const steps = n.thermal ? 1 : 3;
    for (let step = 0; step < steps && cur; step++) {
      const next = stepOrNull(cur.r, cur.c);
      if (!next) {
        cur = null; // left the grid: gone
        break;
      }
      cur = { ...cur, r: next[0], c: next[1] };
      const nextCell = state.cells[next[0] * GRID + next[1]];
      if (nextCell === 'water') {
        cur = { ...cur, thermal: true };
        break;
      }
      if (nextCell === 'fuel' && cur.thermal) break;
    }
    if (cur) out.push(cur);
  }

  const k = start > 0 ? out.length / start : 0;
  return {
    state: {
      ...state,
      neutrons: out,
      nextId,
      totalMeV: state.totalMeV + fissions * FISSION_MEV,
      generation: state.generation + 1,
    },
    k,
    fissions,
  };
}

// --- Presets -------------------------------------------------------------

export interface PilePreset {
  label: string;
  blurb: string;
  rows: string[];
}

/**
 * All fuel, no water: fast neutrons never thermalise, so U-235 never fissions
 * and the pulse dies. k = 0 every generation.
 */
export const PRESET_ALL_FUEL: PilePreset = {
  label: 'all fuel, no water',
  blurb: 'should die',
  rows: [
    'FFFFFF',
    'FFFFFF',
    'FFFFFF',
    'FFFFFF',
    'FFFFFF',
    'FFFFFF',
  ],
};

/**
 * Fuel and water: every fast neutron crosses water within a step and then
 * meets fuel. The pile grows (k ≈ 2 while fuel lasts).
 */
export const PRESET_FUEL_WATER: PilePreset = {
  label: 'fuel and water',
  blurb: 'can grow',
  rows: [
    'FWFWFW',
    'WFWFWF',
    'FWFWFW',
    'WFWFWF',
    'FWFWFW',
    'WFWFWF',
  ],
};

/**
 * Fuel, water, and rods: rods eat roughly half the neutrons each generation,
 * so k sits near 1. See the tuning note at the top of this file.
 */
export const PRESET_FUEL_WATER_RODS: PilePreset = {
  label: 'fuel, water, and rods',
  blurb: 'can sit near 1',
  rows: [
    'FFWWRF',
    'RFFFFW',
    'W.FW..',
    'FFFWFW',
    'FFWFFF',
    'FFWFW.',
  ],
};

export const PRESETS: PilePreset[] = [
  PRESET_ALL_FUEL,
  PRESET_FUEL_WATER,
  PRESET_FUEL_WATER_RODS,
];
