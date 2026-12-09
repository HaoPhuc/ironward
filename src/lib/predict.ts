// Ironward — predict-before-you-shoot.
//
// The student commits to one of three answers before firing, and the result
// is judged against the same toward / away / scatter verdict the Bench panel
// already shows. The feedback separates the two things students mix up:
// whether the nuclei TOUCH (shot energy vs the Coulomb barrier) and what the
// reaction RELEASES (Q, set by the binding energies of the nuclei).
// Pure functions only; no React.

import { NUCLIDES } from '../data/nuclei.ts';
import type { NuclideId } from '../data/nuclei.ts';
import { resolveShot } from '../data/reactions.ts';
import type { LineKind, ShotResult } from '../data/reactions.ts';

export type Prediction = 'out' | 'in' | 'none';

export const PREDICTION_LABEL: Record<Prediction, string> = {
  out: 'energy out',
  in: 'energy in',
  none: 'no reaction',
};

export type Grade = 'right' | 'partly' | 'wrong';

export interface Judgement {
  prediction: Prediction;
  outcome: Prediction;
  grade: Grade;
  headline: string;
  why: string;
}

/** The answer a shot result stands for. Same rule as the panel's verdict line. */
export function outcomeOf(result: ShotResult): Prediction {
  return lineToPrediction(result.line);
}

function lineToPrediction(line: LineKind): Prediction {
  if (line === 'toward') return 'out';
  if (line === 'away') return 'in';
  return 'none';
}

/** Above every barrier threshold in the lab (0.15·B is at most ~1.7 MeV). */
const OVER_ANY_BARRIER_KE = 20;

/**
 * What this pair would do if the nuclei touched. Only used for a shot the
 * barrier turned back, to tell "wrong idea" from "right idea, too slow".
 */
export function ifTheyTouch(target: NuclideId, projectile: NuclideId): Prediction {
  return lineToPrediction(resolveShot(target, projectile, OVER_ANY_BARRIER_KE).line);
}

function sym(id: NuclideId): string {
  return NUCLIDES[id].symbol;
}

function pairName(result: ShotResult): string {
  const [t, p] = result.reactants;
  return `${sym(p)} + ${sym(t)}`;
}

/** Why energy came out, in words a student can check against the curve. */
function whyOut(result: ShotResult): string {
  if (result.kind === 'fission') {
    return 'Uranium sits far past the iron peak. Splitting it makes two fragments closer to iron, which are more tightly bound, and that gain in binding energy comes out as Q.';
  }
  return 'The products are more tightly bound per nucleon than what went in, so the reaction moved toward iron and the gain in binding energy came out as Q.';
}

/** Why energy would have to go in. */
function whyIn(result: ShotResult): string {
  if (result.kind === 'be8') {
    return 'He-4 is unusually tightly bound. Be-8 is slightly less bound than two alphas, so making it costs energy, and it falls straight back apart.';
  }
  if (result.kind === 'past-iron') {
    return 'Iron is the peak of the curve. Fusing onto it builds something less tightly bound per nucleon, so the reaction would absorb energy instead of releasing it.';
  }
  return 'The products would be less tightly bound than what went in, so this reaction moves away from iron and needs energy put in.';
}

/** Why nothing reacted. */
function whyNone(result: ShotResult): string {
  switch (result.kind) {
    case 'rutherford':
      return 'Two positive nuclei repel. This shot was too slow to climb the Coulomb barrier, so it was turned away before the nuclei touched.';
    case 'capture':
      return 'U-238 swallows a slow neutron but does not split, so there is no fission yield. Only U-235 (in this lab) splits with slow neutrons.';
    default:
      return `${pairName(result)} has no reaction channel in this lab, so the two just bounce: no rearrangement, no energy in or out.`;
  }
}

/**
 * Judge a prediction against a shot result. "Partly" is for answers that got
 * the physics of the pair right but not what this particular shot did.
 */
export function judge(prediction: Prediction, result: ShotResult): Judgement {
  const outcome = outcomeOf(result);
  const base = { prediction, outcome };

  if (prediction === outcome) {
    const why = outcome === 'out' ? whyOut(result) : outcome === 'in' ? whyIn(result) : whyNone(result);
    return { ...base, grade: 'right', headline: 'You called it.', why };
  }

  // The barrier turned the shot back, but the student read the pair correctly.
  if (result.kind === 'rutherford') {
    const [t, p] = result.reactants;
    const potential = ifTheyTouch(t, p);
    if (prediction === potential) {
      const direction = potential === 'out' ? 'release' : 'absorb';
      return {
        ...base,
        grade: 'partly',
        headline: 'Right idea, too slow.',
        why: `${pairName(result)} does ${direction} energy, but only once the nuclei touch. This shot was below the Coulomb barrier and got turned back. Shot energy gets you over the barrier; the nuclei set Q. Pull harder and try again.`,
      };
    }
    return { ...base, grade: 'wrong', headline: 'Not this time.', why: whyNone(result) };
  }

  // Nothing was made, and the reason is that it would cost energy.
  if (prediction === 'none' && outcome === 'in' && !result.scored) {
    return {
      ...base,
      grade: 'partly',
      headline: 'Half right.',
      why: `Nothing was made, but not because they missed: the reason is energy. ${whyIn(result)}`,
    };
  }

  if (outcome === 'out') {
    const why =
      prediction === 'in'
        ? `${whyOut(result)} Q is not the energy you spent firing the shot; that only brought the nuclei together.`
        : result.reactants.some((id) => NUCLIDES[id].Z === 0)
          ? `A neutron has no charge, so no barrier stopped it. It reached the nucleus and reacted. ${whyOut(result)}`
          : `This shot got over the Coulomb barrier, and once these nuclei touch they react. ${whyOut(result)}`;
    return { ...base, grade: 'wrong', headline: 'Not this time.', why };
  }

  if (outcome === 'in') {
    const why =
      result.kind === 'past-iron'
        ? `Fusion only releases energy up to iron. ${whyIn(result)}`
        : result.kind === 'be8'
          ? `Fusing light nuclei usually releases energy, but not this pair. ${whyIn(result)}`
          : whyIn(result);
    return { ...base, grade: 'wrong', headline: 'Not this time.', why };
  }

  // outcome === 'none' (scatter or capture)
  const why =
    result.kind === 'capture' && prediction === 'out'
      ? 'U-238 does not fission with a slow neutron; it captures it. That is why a thermal pile needs U-235.'
      : whyNone(result);
  return { ...base, grade: 'wrong', headline: 'Not this time.', why };
}

export interface PredictTally {
  made: number;
  right: number;
  partly: number;
  streak: number;
  best: number;
}

export const EMPTY_TALLY: PredictTally = { made: 0, right: 0, partly: 0, streak: 0, best: 0 };

/** Add one judgement. The streak counts fully right answers in a row. */
export function addToTally(t: PredictTally, j: Judgement): PredictTally {
  const right = j.grade === 'right';
  const streak = right ? t.streak + 1 : 0;
  return {
    made: t.made + 1,
    right: t.right + (right ? 1 : 0),
    partly: t.partly + (j.grade === 'partly' ? 1 : 0),
    streak,
    best: Math.max(t.best, streak),
  };
}
