// Throwaway acceptance + tuning harness (excluded from tsconfig).
import { bindingBalance, massLedger, resolveShot } from '../src/data/reactions.ts';
import { NUCLIDES, TRAY_ORDER, massU } from '../src/data/nuclei.ts';
import { advance, simParamsFor, speedFor } from '../src/lib/coulombSim.ts';
import type { NuclideId } from '../src/data/nuclei.ts';
import { BALL, atRest, collide, pxPerUnit } from '../src/lib/collide.ts';
import { OFF_PLATE, outgoing, rangeMm, readPlate } from '../src/lib/cloudTracks.ts';
import { FISSION, FUSION, joined, roll, volume, volumeOf } from '../src/lib/drops.ts';
import { judge, outcomeOf } from '../src/lib/predict.ts';
import type { Prediction } from '../src/lib/predict.ts';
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

// 10. Fission fragments conserve nucleons (light + heavy + emitted n = compound A).
for (const [heavy, ke] of [['U235', 0.025], ['U235', 2], ['U238', 2]] as const) {
  for (let i = 0; i < 30; i++) {
    const r = resolveShot(heavy, 'n', ke);
    const outA = r.products.reduce(
      (s, p) => s + (p.id ? NUCLIDES[p.id].A * p.count : (p.schematicA ?? 0) * p.count),
      0
    );
    const inA = NUCLIDES[heavy].A + 1;
    if (outA !== inA) {
      check(`fission A conservation n+${heavy}`, false, `A ${inA}->${outA}`);
      break;
    }
  }
}
check('fission A conservation ok', true);

// 11. Q = nucleons × rise in nucleon-weighted average B/A, for every table reaction.
for (const [t, p] of [['T', 'D'], ['D', 'D'], ['He3', 'D'], ['B11', 'p']] as const) {
  for (let i = 0; i < 10; i++) {
    const r = resolveShot(t, p, 10);
    const b = bindingBalance(r);
    const viaBa = b ? b.nucleons * (b.baAfter - b.baBefore) : NaN;
    if (!b || Math.abs(viaBa - (r.q ?? NaN)) > 1e-9 || Math.abs((r.qPerNucleon ?? 0) - (b.baAfter - b.baBefore)) > 1e-9) {
      check(`binding balance ${p}+${t}`, false, `q=${r.q} viaBa=${viaBa}`);
      break;
    }
  }
}
check('binding balance identity ok', true);
check('binding balance skips fission', bindingBalance(resolveShot('U235', 'n', 0.02)) === null);

// 12. Predictions: outcome follows the verdict line; grading separates
//     "touch" (barrier) from "release" (Q).
const grade = (pred: Prediction, t: never, p: never, ke: number) => judge(pred, resolveShot(t, p, ke)).grade;
const T = (id: string) => id as never;
check('predict D+T 5 MeV out = right', grade('out', T('T'), T('D'), 5) === 'right');
check('predict D+T 5 MeV in = wrong', grade('in', T('T'), T('D'), 5) === 'wrong');
check('predict D+T 0.01 MeV none = right (barrier)', grade('none', T('T'), T('D'), 0.01) === 'right');
check('predict D+T 0.01 MeV out = partly (right pair, too slow)', grade('out', T('T'), T('D'), 0.01) === 'partly');
check('predict He4+Fe56 5 MeV in = right', grade('in', T('Fe56'), T('He4'), 5) === 'right');
check('predict He4+Fe56 5 MeV out = wrong', grade('out', T('Fe56'), T('He4'), 5) === 'wrong');
check('predict He4+Fe56 5 MeV none = partly', grade('none', T('Fe56'), T('He4'), 5) === 'partly');
check('predict He4+Fe56 0.5 MeV in = partly (barrier)', grade('in', T('Fe56'), T('He4'), 0.5) === 'partly');
check('predict He4+He4 5 MeV in = right', grade('in', T('He4'), T('He4'), 5) === 'right');
check('predict slow n+U238 none = right', grade('none', T('U238'), T('n'), 0.02) === 'right');
check('predict slow n+U238 out = wrong', grade('out', T('U238'), T('n'), 0.02) === 'wrong');
check('predict slow n+U235 out = right', grade('out', T('U235'), T('n'), 0.02) === 'right');
check('predict n+C12 none = right', grade('none', T('C12'), T('n'), 1) === 'right');
check(
  'outcome matches verdict line for every pair',
  (Object.keys(NUCLIDES) as Array<keyof typeof NUCLIDES>).every((a) =>
    (Object.keys(NUCLIDES) as Array<keyof typeof NUCLIDES>).every((b) =>
      [0.01, 0.5, 5, 20].every((ke) => {
        const r = resolveShot(a, b, ke);
        const o = outcomeOf(r);
        return r.line === 'toward' ? o === 'out' : r.line === 'away' ? o === 'in' : o === 'none';
      })
    )
  )
);
check(
  'every judgement has an explanation',
  (Object.keys(NUCLIDES) as Array<keyof typeof NUCLIDES>).every((a) =>
    (['out', 'in', 'none'] as Prediction[]).every((pr) =>
      [0.01, 5, 20].every((ke) => judge(pr, resolveShot(a, 'D', ke)).why.length > 20)
    )
  )
);

// 13. Masses built from the BE table match the published atomic masses.
for (const [id, u] of [
  ['n', 1.008665], ['p', 1.007825], ['D', 2.014102], ['T', 3.016049], ['He3', 3.016029],
  ['He4', 4.002602], ['B11', 11.009305], ['C12', 12], ['Fe56', 55.934936], ['Ni62', 61.928345],
  ['U235', 235.04393], ['U238', 238.050788],
] as const) {
  const m = massU(NUCLIDES[id]);
  check(`mass of ${id}`, Math.abs(m - u) / u < 1e-5, `${m.toFixed(6)} vs ${u}`);
}

// 14. Missing mass: products weigh exactly Q/c² less than the reactants.
for (const [t, p] of [['T', 'D'], ['D', 'D'], ['He3', 'D'], ['B11', 'p']] as const) {
  const r = resolveShot(t, p, 10);
  const led = massLedger(r);
  const after = r.products.reduce((s, x) => s + massU(NUCLIDES[x.id as 'D']) * x.count, 0);
  check(`missing mass ${p}+${t}`, !!led && Math.abs(led.beforeU - after - led.lostU) < 1e-9);
}
const share = (t: string, p: string, ke: number) => (massLedger(resolveShot(t as never, p as never, ke))?.fraction ?? NaN) * 100;
check('D+T loses 0.375% of its mass', Math.abs(share('T', 'D', 5) - 0.3754) < 0.001, `${share('T', 'D', 5)}`);
check('fission loses 0.091% of its mass', Math.abs(share('U235', 'n', 0.02) - 0.091) < 0.001, `${share('U235', 'n', 0.02)}`);
check('He4+He4 gains mass', share('He4', 'He4', 5) < 0);
check('no ledger without a scored Q', massLedger(resolveShot('C12', 'n', 1)) === null && massLedger(cap) === null);

// 15. Cloud chamber tracks.
const DOWN = { x: 0.6, y: -0.8 };
const BACK = { x: -0.6, y: 0.8 };
let worstP = 0;
let worstE = 0;
for (const [t, p] of [['T', 'D'], ['D', 'D'], ['He3', 'D'], ['B11', 'p'], ['He4', 'He4']] as const) {
  for (let i = 0; i < 40; i++) {
    const r = resolveShot(t, p, 5);
    const out = outgoing(r, DOWN, BACK, Math.random);
    const pin = Math.sqrt(2 * NUCLIDES[p].A * 5);
    const px = out.reduce((s, o) => s + o.A * (o.v ?? 0) * o.dir.x, 0);
    const py = out.reduce((s, o) => s + o.A * (o.v ?? 0) * o.dir.y, 0);
    const e = out.reduce((s, o) => s + 0.5 * o.A * (o.v ?? 0) ** 2, 0);
    worstP = Math.max(worstP, Math.hypot(px - pin * DOWN.x, py - pin * DOWN.y));
    worstE = Math.max(worstE, Math.abs(e - 5 - (r.kind === 'be8' ? 0 : (r.q ?? 0))));
  }
}
check('tracks conserve momentum', worstP < 1e-9, `${worstP}`);
check('tracks carry KE + Q', worstE < 1e-9, `${worstE}`);
check(
  'neutrons are never charged tracks, fission counts match',
  Array.from({ length: 30 }, () => resolveShot('U235', 'n', 0.02)).every((r) => {
    const out = outgoing(r, DOWN, BACK, Math.random);
    return out.filter((o) => o.charged).length === 2 && out.filter((o) => !o.charged).length === r.fissionNeutrons;
  })
);
check('capture leaves a blank plate', outgoing(cap, DOWN, BACK, Math.random).length === 0);
check('ranges: 3.5 MeV He4 is cm, 14.7 MeV p is m', rangeMm(3.5, 4, 2) > 8 && rangeMm(3.5, 4, 2) < 35 && rangeMm(14.7, 1, 1) > 1500);
const kicked = outgoing(resolveShot('p', 'n', 5), DOWN, BACK, Math.random)[0];
check('a neutron head-on into hydrogen knocks out a visible proton', kicked.charged && kicked.length > 60 && Math.abs(0.5 * kicked.v! ** 2 - 5) < 1e-9);
const slowBounce = outgoing(resolveShot('C12', 'n', 0.02), DOWN, BACK, Math.random);
check('a slow neutron on carbon leaves nothing', slowBounce.every((o) => o.length === 0));
check('unseen neutron runs off the plate', outgoing(resolveShot('T', 'D', 5), DOWN, BACK, Math.random)[1].length === OFF_PLATE);
check(
  'every shot can be read',
  (Object.keys(NUCLIDES) as Array<keyof typeof NUCLIDES>).every((a) =>
    (Object.keys(NUCLIDES) as Array<keyof typeof NUCLIDES>).every((b) =>
      [0.01, 5, 20].every((ke) => {
        const r = resolveShot(a, b, ke);
        const line = readPlate(r, b, outgoing(r, DOWN, BACK, Math.random));
        return line.length > 15 && !line.includes('undefined');
      })
    )
  )
);

// 16. Liquid drops: volume and nucleons are kept, and the hill decides.
const STEPS = Array.from({ length: 101 }, (_, i) => i / 100);
for (const [name, story, A, counts] of [
  ['fusion', FUSION, 5, [2, 1, 2]],
  ['fission', FISSION, 234, [1, 2]],
] as const) {
  let worst = 0;
  const seen: number[] = [];
  let sane = true;
  for (const half of [5, 7.3, 14, 20]) {
    if (name === 'fission' && half < 14) continue;
    for (const t of STEPS) {
      const m = story.at(t, half);
      const v = volume(m.drops.map((d) => d.body));
      worst = Math.max(worst, Math.abs(v / volumeOf(A) - 1));
      if (half === 20 || (name === 'fusion' && half === 7.3)) seen.push(m.drops.length);
      if (m.nucleons.some((n) => !Number.isFinite(n.x + n.y))) sane = false;
    }
  }
  const order = seen.filter((n, i) => i === 0 || n !== seen[i - 1]);
  check(`${name} drop keeps its volume`, worst < 0.005, `worst ${(worst * 100).toFixed(3)}%`);
  check(`${name} drop count goes ${counts.join('→')}`, order.length >= counts.length && counts.every((c, i) => order[i] === c), order.join(','));
  check(`${name} nucleons stay finite`, sane);
  const settle = (t: number) => {
    let r = { t, v: 0 };
    let secs = 0;
    while (secs < 12 && r.t > 0 && r.t < 1) {
      r = roll(r, story.hill, 1 / 60);
      secs += 1 / 60;
    }
    return { end: r.t, secs };
  };
  const back = settle(story.top - 0.04);
  const on = settle(story.top + 0.04);
  check(`${name} let go before the top goes back`, back.end === 0 && back.secs < 5, JSON.stringify(back));
  check(`${name} let go past the top runs on`, on.end === 1 && on.secs < 5, JSON.stringify(on));
}
const fiss = FISSION.at(1, 20).nucleons;
const fus = FUSION.at(1, 7.3).nucleons;
check('fission drop holds 92 p + 144 n', fiss.length === 236 && fiss.filter((n) => n.proton).length === 92);
check('fusion drop holds 2 p + 3 n', fus.length === 5 && fus.filter((n) => n.proton).length === 2);
const alone = joined(94, 140, 30, 1.7);
check('split drops have the right sizes', Math.abs(volume([alone[0]]) / volumeOf(94) - 1) < 0.01);

// --- 17. every Bench collision as drops ------------------------------------------
{
  const pairs: Array<[NuclideId, NuclideId, number]> = [
    ['D', 'T', 5],
    ['T', 'D', 0.1],
    ['D', 'D', 5],
    ['D', 'He3', 5],
    ['p', 'B11', 5],
    ['He4', 'He4', 5],
    ['He4', 'He4', 0.4],
    ['n', 'U235', 0.02],
    ['n', 'U238', 5],
    ['n', 'U238', 0.02],
  ];
  const kinds = new Set<string>();
  for (const [shot, target, ke] of pairs) {
    let bad = '';
    let drift = 0;
    let leap = 0;
    for (let trial = 0; trial < 3; trial++) {
      const res = resolveShot(target, shot, ke);
      kinds.add(res.kind);
      const inward = -Math.PI / 2 + (trial - 1) * 0.5;
      const dir = { x: Math.cos(inward), y: Math.sin(inward) };
      const out = outgoing(res, dir, { x: -dir.x, y: -dir.y }, Math.random);
      const px = pxPerUnit(shot, target);
      const c = collide(shot, target, res.kind, out, inward, px);
      const A = NUCLIDES[shot].A + NUCLIDES[target].A;
      const Z = NUCLIDES[shot].Z + NUCLIDES[target].Z;
      let last: { x: number; y: number }[] = [];
      const dt = 1 / 60;
      for (let t = 0; t <= c.end; t += dt) {
        const m = c.at(t);
        if (m.nucleons.length !== A || m.nucleons.filter((n) => n.proton).length !== Z) bad ||= `count at ${t.toFixed(2)}`;
        if (m.nucleons.some((n) => !Number.isFinite(n.x + n.y + n.depth))) bad ||= `nan at ${t.toFixed(2)}`;
        if (m.nucleons.some((n) => n.home !== undefined && !m.drops[n.home])) bad ||= `home at ${t.toFixed(2)}`;
        // a bare nucleon has no skin: count it as one nucleon, not as a drop
        const skins = m.drops.filter((d) => d.skin > 0);
        const held = volume(skins.map((d) => d.body)) / volumeOf(1);
        const free = m.nucleons.filter((n) => n.home === undefined || m.drops[n.home].skin === 0).length;
        drift = Math.max(drift, Math.abs(held + free - A) / A);
        // no ball may jump between frames; the list is re-sorted once, on merging
        const sorted = t - dt >= 0.42 || t < 0.42;
        if (last.length && sorted) {
          m.nucleons.forEach((n, i) => (leap = Math.max(leap, Math.hypot(n.x - last[i].x, n.y - last[i].y) * px)));
        }
        last = m.nucleons;
      }
      const end = c.at(c.end - 0.01);
      if (res.kind !== 'capture' && end.drops.length !== out.length) bad ||= `${end.drops.length} drops for ${out.length} products`;
      out.forEach((o, i) => {
        const d = c.reach(i, c.end);
        if (o.charged && o.length > 0 && o.length < OFF_PLATE && d < o.length - 1) bad ||= `track ${i} stops short`;
      });
    }
    check(`${shot} on ${target} at ${ke} MeV keeps every nucleon`, bad === '', bad);
    check(`${shot} on ${target} at ${ke} MeV keeps its volume`, drift < 0.012, `worst ${(drift * 100).toFixed(2)}%`);
    check(`${shot} on ${target} at ${ke} MeV has no jumps`, leap < 16, `worst ${leap.toFixed(1)} px in a frame`);
  }
  check('drops cover reaction, fission, capture and Be-8', ['reaction', 'fission', 'capture', 'be8'].every((k) => kinds.has(k)), [...kinds].join());
  // the barrier has to be seen to turn a shot, one frame at a time
  const fly = (shot: NuclideId, target: NuclideId, ke: number, vx: number, vy: number) => {
    const b = { x: 0, y: 310, vx: vx * speedFor(ke), vy: vy * speedFor(ke) };
    const sim = simParamsFor(target, shot)!;
    for (let i = 0; i < 400; i++) {
      const r = advance(b, sim, 0, 0, 1 / 60);
      if (r.contact) return 'contact';
      if (r.turned) return 'turned';
      if (Math.hypot(b.x, b.y) > 900) return 'gone';
    }
    return 'stuck';
  };
  check('He4 on U238 at 2 MeV is turned back', fly('He4', 'U238', 2, 0, -1) === 'turned', fly('He4', 'U238', 2, 0, -1));
  check('D on T at 5 MeV gets in', fly('D', 'T', 5, 0, -1) === 'contact');
  check('a shot fired away from the target is not "turned"', fly('He4', 'U238', 2, 0, 1) === 'gone', fly('He4', 'U238', 2, 0, 1));
  for (const id of TRAY_ORDER) {
    const m = atRest(id);
    if (NUCLIDES[id].A > 10) {
      const p = m.nucleons.filter((n) => n.proton);
      const off = Math.abs(p.reduce((sum, n) => sum + n.x, 0) / p.length) / Math.cbrt(NUCLIDES[id].A);
      check(`${id} protons are spread evenly`, off < 0.15, off.toFixed(2));
    }
    const { A, Z } = NUCLIDES[id];
    const R = Math.cbrt(A);
    const inside = m.nucleons.every((n) => Math.hypot(n.x, n.y) + (A > 1 ? BALL : 0) <= R + 0.02);
    check(`${id} drop holds Z = ${Z}, A = ${A}`, m.nucleons.length === A && m.nucleons.filter((n) => n.proton).length === Z && inside);
  }
}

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
