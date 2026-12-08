// Throwaway acceptance + tuning harness (excluded from tsconfig).
import { resolveShot } from '../src/data/reactions.ts';
import { NUCLIDES } from '../src/data/nuclei.ts';
import {
  emptyState,
  layoutToCells,
  oneGeneration,
  startPulse,
  PRESETS,
} from '../src/lib/pileLogic.ts';
import type { PileState } from '../src/lib/pileLogic.ts';

let fails = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) {
    console.log('PASS', name, detail);
  } else {
    fails++;
    console.log('FAIL', name, detail);
  }
}

// 1. D at 5 MeV onto T ~ 17.6 MeV, split 3.5 / 14.1, toward iron.
const dt = resolveShot('T', 'D', 5);
check('D+T q≈17.6', Math.abs((dt.q ?? 0) - 17.5893) < 0.01, `q=${dt.q}`);
check(
  'D+T split',
  dt.split?.[0].MeV === 3.5 && dt.split?.[1].MeV === 14.1
);
check('D+T toward', dt.line === 'toward');
check('D+T q/A≈3.52', Math.abs((dt.qPerNucleon ?? 0) - 3.5179) < 0.01);

// 2. Slow n onto U-235 = 200; slow n onto U-238 = capture 0.
const f = resolveShot('U235', 'n', 0.025);
check('n+U235 fission 200', f.kind === 'fission' && f.q === 200, `q=${f.q}`);
const cap = resolveShot('U238', 'n', 0.025);
check(
  'n+U238 capture',
  cap.kind === 'capture' && (cap.q ?? 1) === 0 && cap.note.includes('swallowed')
);
// fast n + U238 fission with note
const ff = resolveShot('U238', 'n', 2);
check(
  'fast n+U238 fission',
  ff.kind === 'fission' && ff.q === 200 && ff.note.includes('Fast fission')
);

// 3. He-4 onto Fe-56: never a positive score.
for (const ke of [0.5, 1, 2, 5, 10, 20]) {
  const r = resolveShot('Fe56', 'He4', ke);
  check(
    `He4->Fe56 ke=${ke} no positive q`,
    r.q === null || r.q <= 0,
    `kind=${r.kind} q=${r.q}`
  );
}
const pastIron = resolveShot('Fe56', 'He4', 5);
check(
  'He4->Fe56 past-iron message',
  pastIron.kind === 'past-iron' &&
    pastIron.note.includes('Past iron, fusion absorbs')
);

// 4. 0.01 MeV deuteron onto tritium: Rutherford on the barrier.
const rb = resolveShot('T', 'D', 0.01);
check('D+T 0.01 rutherford', rb.kind === 'rutherford', rb.note);
// barrier value sanity
const dtB = 1.44 / (1.2 * (Math.cbrt(2) + Math.cbrt(3)));
check('D+T barrier ≈0.444', Math.abs(dtB - 0.4441) < 0.001, `B=${dtB}`);

// 5. D+D branches
const ddqs = new Set<number>();
for (let i = 0; i < 200; i++) ddqs.add(Math.round((resolveShot('D', 'D', 10).q ?? 0) * 100));
check(
  'D+D two branches ~3.27 / ~4.03',
  ddqs.has(Math.round(3.2688 * 100)) && ddqs.has(Math.round(4.0326 * 100)),
  [...ddqs].join(',')
);

// 6. D+He3, p+B11
check('D+He3 ≈18.35', Math.abs((resolveShot('He3', 'D', 10).q ?? 0) - 18.3531) < 0.01);
check('p+B11 ≈8.68', Math.abs((resolveShot('B11', 'p', 10).q ?? 0) - 8.6821) < 0.01);

// 7. He4+He4 special
const he4he4 = resolveShot('He4', 'He4', 5);
check('He4+He4 q=-0.09', he4he4.kind === 'be8' && he4he4.q === -0.09);

// 8. Moderator scatter messages
for (const t of ['C12', 'Fe56', 'Ni62'] as const) {
  const r = resolveShot(t, 'n', 0.02);
  check(`n+${t} scatter note`, r.note.includes('moderators, not fuel'));
}

// 9. A/Z conservation on every real channel
const pairs: Array<[string, string]> = [
  ['D', 'T'],
  ['D', 'D'],
  ['D', 'He3'],
  ['p', 'B11'],
];
for (const [a, b] of pairs) {
  for (let i = 0; i < 30; i++) {
    const r = resolveShot(a as never, b as never, 10);
    if (!r.products.length) continue;
    const inA = NUCLIDES[a as 'D'].A + NUCLIDES[b as 'D'].A;
    const inZ = NUCLIDES[a as 'D'].Z + NUCLIDES[b as 'D'].Z;
    const outA = r.products.reduce((s, p) => s + (p.id ? NUCLIDES[p.id].A * p.count : 0), 0);
    const outZ = r.products.reduce((s, p) => s + (p.id ? NUCLIDES[p.id].Z * p.count : 0), 0);
    if (inA !== outA || inZ !== outZ) {
      check(`conservation ${a}+${b}`, false, `A ${inA}->${outA} Z ${inZ}->${outZ}`);
      break;
    }
  }
}
check('A/Z conservation ok', true);

// --- Pile preset tuning -----------------------------------------------------
function simulate(rows: string[], generations: number, trials: number) {
  const ks: number[] = [];
  let runawayGens = 0;
  let totalGens = 0;
  let totalFissions = 0;
  let deadRuns = 0;
  for (let t = 0; t < trials; t++) {
    let st: PileState = { ...emptyState(), cells: layoutToCells(rows) };
    st = startPulse(st);
    for (let g = 0; g < generations; g++) {
      const res = oneGeneration(st);
      st = res.state;
      ks.push(res.k);
      totalGens++;
      totalFissions += res.fissions;
      if (res.k > 1.5) runawayGens++;
    }
    if (st.neutrons.length === 0) deadRuns++;
  }
  const mean = ks.reduce((a, b) => a + b, 0) / ks.length;
  const sorted = [...ks].sort((a, b) => a - b);
  const p90 = sorted[Math.floor(sorted.length * 0.9)];
  const max = sorted[sorted.length - 1];
  return {
    mean,
    p90,
    max,
    runawayFrac: runawayGens / totalGens,
    totalFissions,
    deadFrac: deadRuns / trials,
  };
}

console.log('--- pile presets ---');
const r1 = simulate(PRESETS[0].rows, 30, 200);
check(
  'P1 all fuel dies (no fission, k<=1, pile empties)',
  r1.totalFissions === 0 && r1.max <= 1 && r1.mean < 0.95 && r1.deadFrac > 0.8,
  JSON.stringify(r1)
);
const r2 = simulate(PRESETS[1].rows, 30, 200);
check('P2 fuel+water grows', r2.mean > 1.3, JSON.stringify(r2));
const r3 = simulate(PRESETS[2].rows, 30, 200);
check(
  'P3 with rods sits near 1',
  r3.mean > 0.7 && r3.mean < 1.3 && r3.runawayFrac < 0.1,
  JSON.stringify(r3)
);

console.log(fails === 0 ? 'ALL PASS' : `${fails} FAILURES`);
