// Ironward — the only source of nuclear truth in this project.
// BE_MeV is TOTAL binding energy (not per nucleon). B/A = BE/A, except n and p are 0.

export type NuclideId =
  | 'n'
  | 'p'
  | 'D'
  | 'T'
  | 'He3'
  | 'He4'
  | 'B11'
  | 'C12'
  | 'Fe56'
  | 'Ni62'
  | 'U235'
  | 'U238';

export interface Nuclide {
  id: NuclideId;
  /** Display symbol; the neutron uses "n". */
  symbol: string;
  A: number;
  Z: number;
  BE_MeV: number;
}

export const NUCLIDES: Record<NuclideId, Nuclide> = {
  n: { id: 'n', symbol: 'n', A: 1, Z: 0, BE_MeV: 0 },
  p: { id: 'p', symbol: 'H', A: 1, Z: 1, BE_MeV: 0 },
  D: { id: 'D', symbol: 'D', A: 2, Z: 1, BE_MeV: 2.2246 },
  T: { id: 'T', symbol: 'T', A: 3, Z: 1, BE_MeV: 8.4818 },
  He3: { id: 'He3', symbol: 'He3', A: 3, Z: 2, BE_MeV: 7.718 },
  He4: { id: 'He4', symbol: 'He4', A: 4, Z: 2, BE_MeV: 28.2957 },
  B11: { id: 'B11', symbol: 'B11', A: 11, Z: 5, BE_MeV: 76.205 },
  C12: { id: 'C12', symbol: 'C12', A: 12, Z: 6, BE_MeV: 92.162 },
  Fe56: { id: 'Fe56', symbol: 'Fe56', A: 56, Z: 26, BE_MeV: 492.258 },
  Ni62: { id: 'Ni62', symbol: 'Ni62', A: 62, Z: 28, BE_MeV: 545.259 },
  U235: { id: 'U235', symbol: 'U235', A: 235, Z: 92, BE_MeV: 1783.86 },
  U238: { id: 'U238', symbol: 'U238', A: 238, Z: 92, BE_MeV: 1801.69 },
};

/** Tray order for the Bench. */
export const TRAY_ORDER: NuclideId[] = [
  'n',
  'D',
  'T',
  'He3',
  'He4',
  'p',
  'B11',
  'C12',
  'Fe56',
  'U235',
  'U238',
];

export function ba(nuclide: Nuclide): number {
  if (nuclide.id === 'n' || nuclide.id === 'p') return 0;
  return nuclide.BE_MeV / nuclide.A;
}

export function isCharged(nuclide: Nuclide): boolean {
  return nuclide.Z > 0;
}

/** Rest energies of the free building blocks, and of one atomic mass unit. */
const HYDROGEN_MEV = 938.783;
const NEUTRON_MEV = 939.5654;
const U_MEV = 931.4941;

/** Atomic mass in u: the free parts, minus the binding energy that left. */
export function massU(nuclide: Nuclide): number {
  const parts = nuclide.Z * HYDROGEN_MEV + (nuclide.A - nuclide.Z) * NEUTRON_MEV;
  return (parts - nuclide.BE_MeV) / U_MEV;
}

export function mevToU(MeV: number): number {
  return MeV / U_MEV;
}
