'use client';

// Portrait observation chamber: launcher at the bottom, target in a trap at
// the top, element pickers in the bottom corners. Charged shots fly under a
// real Coulomb repulsion (see src/lib/coulombSim.ts), so slow shots curve away
// and fast shots climb the barrier and slow down. Nuclei are liquid drops, and
// a hit plays out as one (src/lib/collide.ts). The rules engine is src/data/reactions.ts,
// unchanged; the canvas is never the only way to fire.

import { useCallback, useEffect, useRef, useState } from 'react';
import { NUCLIDES, TRAY_ORDER, ba } from '../data/nuclei.ts';
import type { NuclideId } from '../data/nuclei.ts';
import { barrierFor, bindingBalance, markersFor, massLedger, resolveShot } from '../data/reactions.ts';
import type { ResultKind, ShotResult } from '../data/reactions.ts';
import BAChart from './BAChart.tsx';
import CloudPlate from './CloudPlate.tsx';
import MassPanel from './MassPanel.tsx';
import type { ChartArrow, ChartMarker } from './BAChart.tsx';
import { BALL, FM, atRest, collide, layoutOf, pxPerUnit, touchPx, travelled } from '../lib/collide.ts';
import type { Collision } from '../lib/collide.ts';
import { drawMoment } from '../lib/dropArt.ts';
import type { Moment } from '../lib/drops.ts';
import { advance, previewPath, simParamsFor, speedFor } from '../lib/coulombSim.ts';
import type { SimParams } from '../lib/coulombSim.ts';
import { outgoing, readPlate, trackWeight } from '../lib/cloudTracks.ts';
import type { Outgoing } from '../lib/cloudTracks.ts';
import { drawTrack, extend, newTrack } from '../lib/vapour.ts';
import type { PlateShot, Track } from '../lib/vapour.ts';
import { EMPTY_TALLY, PREDICTION_LABEL, addToTally, judge } from '../lib/predict.ts';
import type { Judgement, Prediction, PredictTally } from '../lib/predict.ts';

const W = 560;
const H = 760;
/** Contours of the Coulomb repulsion, as multiples of the contact distance. */
const FIELD_LEVELS = [1.3, 1.7, 2.3, 3.2, 4.6];
// projectile rests mid-screen so there is room to drag back in any direction
const ANCHOR = { x: 280, y: 500 };
// low enough that fission's fragments stay in the chamber whichever way they go
const TARGET = { x: 280, y: 190 };
/** Where the energy of a shot is written. */
const YIELD_Y = TARGET.y + 232;
const PULL_PER_MEV = 15;
const MAX_KE = 20;

/** Mist banks: centre as a share of the chamber, radius, drift rate. */
const MIST = [
  [0.25, 0.3, 300, 0.11],
  [0.8, 0.5, 260, 0.08],
  [0.4, 0.85, 340, 0.06],
];

const WARM = ['#ff8fc0', '#ff2e8f', '#ff1e4f', '#ffe1f0'];
const GRAY = ['#b9c0dc', '#7d84a8', '#e6e9f5'];

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
}

interface Ring {
  x: number;
  y: number;
  r: number;
  vr: number;
  life: number;
  max: number;
  color: string;
  width: number;
}

interface FloatTxt {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  max: number;
  size: number;
}

/** A nuclide's skin ringing after a knock: how hard, how long ago, along which axis. */
interface Ringing {
  size: number;
  age: number;
  angle: number;
}

/** The shot has joined its target and is playing out as drops. */
interface Playing {
  drops: Collision;
  t: number;
  px: number;
  result: ShotResult;
  told: boolean;
}

/** A struck nucleus on its way along its own track. */
interface Recoil {
  id: NuclideId;
  out: Outgoing;
  t: number;
  px: number;
}

/** The shot being recorded, from launch until it goes on the plate. */
interface Recording {
  projId: NuclideId;
  targetId: NuclideId;
  result: ShotResult | null;
  out: Outgoing[];
  tracks: Track[];
}

interface Scene {
  phase: 'idle' | 'aiming' | 'flying' | 'resolving';
  proj: { x: number; y: number; vx: number; vy: number; ke: number; id: NuclideId; closing?: boolean } | null;
  params: SimParams | null;
  launchKe: number;
  /** Unit direction the shot was fired in. */
  aim: { x: number; y: number };
  scatterDone: boolean;
  shot: Recording | null;
  /** The last finished shot, fading into the plate behind it. */
  settling: { tracks: Track[]; t: number } | null;
  playing: Playing | null;
  recoil: Recoil | null;
  /** 0 while the target is spent, back to 1 as the next one is loaded. */
  targetFade: number;
  targetRing: Ringing;
  projRing: Ringing;
  sparks: Spark[];
  rings: Ring[];
  texts: FloatTxt[];
  shake: number;
  flash: { x: number; y: number; a: number; color: string } | null;
  missT: number;
  missText: string;
  /** Predict mode is on and no prediction is locked in: the slingshot waits. */
  needsPrediction: boolean;
  targetId: NuclideId;
  projId: NuclideId;
  pullX: number;
  pullY: number;
  time: number;
}

/** Results in which the shot and the target become one drop. */
const JOINS: ResultKind[] = ['reaction', 'fission', 'be8', 'capture'];

const recoilPx = (q: Recoil) => travelled(q.out, 0, q.t, q.out.v ?? 0, q.px) * q.px;

/** How far a track grows per second once its particle is out of our hands. */
const TRACK_SPEED = 900;
/** Finished tracks stay in the chamber this faintly. */
const PLATE_ALPHA = 0.26;

// The plate outlives the Bench, so a trip to Plasma or Pile does not wipe it.
let sessionPlate: PlateShot[] = [];

/** Start the tracks of everything leaving (x, y). They grow as their drops move. */
function release(s: Scene, x: number, y: number, out: Outgoing[]) {
  if (!s.shot) return;
  s.shot.out = out;
  for (const o of out) {
    const t = newTrack(o.label, o.charged, o.weight, x, y);
    if (o.length > 0) extend(t, x + o.dir.x * o.length, y + o.dir.y * o.length);
    s.shot.tracks.push(t);
  }
}

/** How far a ringing skin is out of shape right now. */
const swingOf = (q: Ringing) => q.size * Math.exp(-2.6 * q.age) * Math.cos(15 * q.age);

function freshScene(): Scene {
  return {
    phase: 'idle',
    proj: null,
    params: null,
    launchKe: 0,
    aim: { x: 0, y: -1 },
    scatterDone: false,
    shot: null,
    settling: null,
    playing: null,
    recoil: null,
    targetFade: 1,
    targetRing: { size: 0, age: 9, angle: 0 },
    projRing: { size: 0, age: 9, angle: 0 },
    sparks: [],
    rings: [],
    texts: [],
    shake: 0,
    flash: null,
    missT: 0,
    missText: '',
    needsPrediction: true,
    targetId: 'T',
    projId: 'D',
    pullX: ANCHOR.x,
    pullY: ANCHOR.y,
    time: 0,
  };
}

export default function Bench() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneRef = useRef<Scene>(freshScene());
  const selRef = useRef<{ target: NuclideId; projectile: NuclideId }>({
    target: 'T',
    projectile: 'D',
  });
  const [target, setTarget] = useState<NuclideId>('T');
  const [projectile, setProjectile] = useState<NuclideId>('D');
  const [pullKe, setPullKe] = useState(0);
  const [aiming, setAiming] = useState(false);
  const [result, setResult] = useState<ShotResult | null>(null);
  const [totals, setTotals] = useState({ released: 0, absorbed: 0, shots: 0 });
  const [fireKe, setFireKe] = useState(5);
  const [plate, setPlate] = useState<PlateShot[]>(sessionPlate);
  /** A shot is under way: the pair must not change until it is on the plate. */
  const [busy, setBusy] = useState(false);
  const [picker, setPicker] = useState<'none' | 'proj' | 'target'>('none');

  // --- predict before you shoot ---------------------------------------------
  const [predictOn, setPredictOn] = useState(true);
  const [prediction, setPrediction] = useState<Prediction | null>(null);
  const [judgement, setJudgement] = useState<Judgement | null>(null);
  const [tally, setTally] = useState<PredictTally>(EMPTY_TALLY);
  const [nudge, setNudge] = useState(0);
  // refs mirror the state for the pointer handlers and the animation loop
  const predictRef = useRef<{ on: boolean; choice: Prediction | null }>({ on: true, choice: null });
  /** The prediction locked in when the current shot was launched. */
  const pendingRef = useRef<Prediction | null>(null);

  const choosePrediction = (p: Prediction | null) => {
    predictRef.current.choice = p;
    setPrediction(p);
  };
  const mustPredict = predictOn && prediction === null;

  useEffect(() => {
    predictRef.current.on = predictOn;
    sceneRef.current.needsPrediction = mustPredict;
  }, [predictOn, mustPredict]);

  const selectTarget = (id: NuclideId) => {
    selRef.current.target = id;
    setTarget(id);
    choosePrediction(null); // a prediction belongs to one pair
  };
  const selectProjectile = (id: NuclideId) => {
    selRef.current.projectile = id;
    setProjectile(id);
    choosePrediction(null);
  };

  const applyResult = useCallback((res: ShotResult) => {
    setResult(res);
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (pending) {
      const j = judge(pending, res);
      setJudgement(j);
      setTally((t) => addToTally(t, j));
      // every shot gets a fresh prediction
      predictRef.current.choice = null;
      setPrediction(null);
    } else {
      setJudgement(null);
    }
    if (res.scored && res.q !== null) {
      setTotals((t) => ({
        ...t,
        released: t.released + (res.q! > 0 ? res.q! : 0),
        absorbed: t.absorbed + (res.q! < 0 ? -res.q! : 0),
      }));
    }
  }, []);

  const launch = useCallback((ke: number, dirX: number, dirY: number) => {
    const scene = sceneRef.current;
    if (scene.phase === 'flying' || scene.phase === 'resolving') return;
    if (selRef.current.target.startsWith('U')) {
      // pack the fragments now, not in the middle of the collision
      for (const A of [93, 94, 96, 97]) layoutOf(A, 38);
      layoutOf(140, 54);
    }
    const speed = speedFor(ke);
    scene.proj = {
      x: ANCHOR.x,
      y: ANCHOR.y,
      vx: dirX * speed,
      vy: dirY * speed,
      ke,
      id: selRef.current.projectile,
    };
    scene.params = simParamsFor(selRef.current.target, selRef.current.projectile);
    scene.launchKe = ke;
    scene.aim = { x: dirX, y: dirY };
    scene.scatterDone = false;
    pendingRef.current = predictRef.current.on ? predictRef.current.choice : null;
    const shell = NUCLIDES[selRef.current.projectile];
    scene.shot = {
      projId: selRef.current.projectile,
      targetId: selRef.current.target,
      result: null,
      out: [],
      tracks: [
        newTrack(shell.symbol, shell.Z > 0, trackWeight(ke, shell.A, shell.Z), ANCHOR.x, ANCHOR.y),
      ],
    };
    scene.settling = null;
    scene.phase = 'flying';
    setBusy(true);
    setPicker('none');
    // small launch ring
    scene.rings.push({
      x: ANCHOR.x,
      y: ANCHOR.y,
      r: 10,
      vr: 90,
      life: 0.4,
      max: 0.4,
      color: 'rgba(92, 232, 255, 0.7)',
      width: 2,
    });
    setTotals((t) => ({ ...t, shots: t.shots + 1 }));
  }, []);

  const fireAtKe = useCallback(
    (ke: number) => {
      // aim at the target with a touch of jitter so the Coulomb curve shows
      const jx = (Math.random() - 0.5) * 14;
      const jy = (Math.random() - 0.5) * 10;
      const dx = TARGET.x + jx - ANCHOR.x;
      const dy = TARGET.y + jy - ANCHOR.y;
      const len = Math.hypot(dx, dy) || 1;
      launch(ke, dx / len, dy / len);
    },
    [launch]
  );

  // --- pointer handling (slingshot) -----------------------------------------
  const toCanvas = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) * W) / rect.width,
      y: ((e.clientY - rect.top) * H) / rect.height,
    };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const scene = sceneRef.current;
    if (scene.phase !== 'idle') return;
    const pos = toCanvas(e);
    if (Math.hypot(pos.x - ANCHOR.x, pos.y - ANCHOR.y) > 160) return;
    if (predictRef.current.on && predictRef.current.choice === null) {
      setNudge((n) => n + 1); // point at the prediction buttons instead
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    scene.phase = 'aiming';
    scene.projRing = { size: 0.08, age: 0, angle: Math.PI / 2 };
    scene.pullX = pos.x;
    scene.pullY = pos.y;
    setAiming(true);
    setPullKe(0);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const scene = sceneRef.current;
    if (scene.phase !== 'aiming') return;
    const pos = toCanvas(e);
    scene.pullX = pos.x;
    scene.pullY = pos.y;
    const pull = Math.hypot(pos.x - ANCHOR.x, pos.y - ANCHOR.y);
    setPullKe(Math.min(MAX_KE, pull / PULL_PER_MEV));
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const scene = sceneRef.current;
    if (scene.phase !== 'aiming') return;
    const pos = toCanvas(e);
    const pull = Math.hypot(pos.x - ANCHOR.x, pos.y - ANCHOR.y);
    setAiming(false);
    setPullKe(0);
    scene.phase = 'idle';
    const ke = Math.min(MAX_KE, pull / PULL_PER_MEV);
    if (ke < 0.05) return;
    let dx = ANCHOR.x - pos.x;
    let dy = ANCHOR.y - pos.y;
    const len = Math.hypot(dx, dy) || 1;
    launch(ke, dx / len, dy / len);
  };

  // --- effects helpers --------------------------------------------------------
  function burst(s: Scene, x: number, y: number, count: number, palette: string[], speed: number, life = 0.9, size = 2.6) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const sp = speed * (0.35 + Math.random() * 0.9);
      s.sparks.push({
        x,
        y,
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp,
        life: life * (0.6 + Math.random() * 0.7),
        max: life,
        size: size * (0.5 + Math.random()),
        color: palette[Math.floor(Math.random() * palette.length)],
      });
    }
  }

  function ring(s: Scene, x: number, y: number, color: string, vr: number, width: number, life = 0.7) {
    s.rings.push({ x, y, r: 6, vr, life, max: life, color, width });
  }

  function floatText(s: Scene, x: number, y: number, text: string, color: string, size = 26) {
    s.texts.push({ x, y, text, color, life: 1.5, max: 1.5, size });
  }

  // --- the loop ----------------------------------------------------------------
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    // draw at the screen's own resolution so the balls stay sharp
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
    // finished tracks, laid down once each
    const baked = document.createElement('canvas');
    baked.width = W * dpr;
    baked.height = H * dpr;
    const bakedCtx = baked.getContext('2d');
    bakedCtx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    let bakedShots: PlateShot[] = [];
    const bake = () => {
      if (!bakedCtx || bakedShots === sessionPlate) return;
      if (sessionPlate.length < bakedShots.length) bakedCtx.clearRect(0, 0, W, H);
      const from = sessionPlate.length < bakedShots.length ? 0 : bakedShots.length;
      for (const shot of sessionPlate.slice(from)) {
        for (const t of shot.tracks) drawTrack(bakedCtx, t, 1, true);
      }
      bakedShots = sessionPlate;
    };
    // a narrow screen shrinks the whole chamber, so its lettering grows to match
    let labelPx = 15;
    const fit = new ResizeObserver(() => {
      labelPx = Math.max(15, Math.min(24, (13 * W) / (canvas.clientWidth || W)));
    });
    fit.observe(canvas);
    let raf = 0;
    let last = performance.now();

    const frame = (now: number) => {
      const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
      last = now;
      const s = sceneRef.current;
      s.time += dt;

      // ---------- update ----------
      if (s.missT > 0) s.missT -= dt;
      s.shake = Math.max(0, s.shake - 22 * dt);
      if (calm.matches) {
        s.shake = 0;
        s.flash = null;
      }
      if (s.flash) {
        s.flash.a -= 3.2 * dt;
        if (s.flash.a <= 0) s.flash = null;
      }

      if (s.phase === 'flying' && s.proj) {
        const touch = touchPx(s.targetId, s.proj.id);
        const tx = TARGET.x;
        const ty = TARGET.y;
        const ownTrack = s.shot?.tracks[0];
        const mark = (x: number, y: number) => {
          if (ownTrack && Math.hypot(x - ownTrack.end.x, y - ownTrack.end.y) > 6) extend(ownTrack, x, y);
        };

        let contact = false;
        let turned = false;
        if (s.params) {
          const res = advance(s.proj, s.params, tx, ty, dt, mark);
          contact = res.contact;
          turned = res.turned;
        } else {
          // neutron: straight flight
          s.proj.x += s.proj.vx * dt;
          s.proj.y += s.proj.vy * dt;
          mark(s.proj.x, s.proj.y);
          contact = Math.hypot(s.proj.x - tx, s.proj.y - ty) <= touch;
        }

        if (contact && !s.scatterDone) {
          const res = resolveShot(s.targetId, s.projId, s.launchKe);
          const cx = s.proj.x;
          const cy = s.proj.y;
          if (s.shot) {
            const v = Math.hypot(s.proj.vx, s.proj.vy) || 1;
            const gap = Math.hypot(cx - tx, cy - ty) || 1;
            s.shot.result = res;
            // a rearrangement happens where they meet; the shot's track runs on to there
            const met = JOINS.includes(res.kind);
            if (ownTrack) extend(ownTrack, met ? tx : cx, met ? ty : cy);
            const out = outgoing(
              res,
              { x: s.proj.vx / v, y: s.proj.vy / v },
              { x: (cx - tx) / gap, y: (cy - ty) / gap },
              Math.random
            );
            release(s, tx, ty, out);
          }
          const px = pxPerUnit(s.targetId, s.projId);
          const inward = Math.atan2(ty - cy, tx - cx);

          if (JOINS.includes(res.kind)) {
            const drops = collide(s.projId, s.targetId, res.kind, s.shot?.out ?? [], inward, px);
            // with reduced motion, go straight to how it ends
            const from = calm.matches ? Math.max(0, drops.end - 1.6) : 0;
            s.playing = { drops, t: from, px, result: res, told: false };
            s.phase = 'resolving';
            s.proj = null;
            s.targetFade = 0;
          } else {
            // scatter-family: deflect the projectile off the target
            applyResult(res);
            s.targetRing = { size: -0.14, age: 0, angle: inward };
            s.projRing = { size: -0.14, age: 0, angle: inward };
            const [hit] = s.shot?.out ?? [];
            if (hit && hit.length > 0) {
              s.recoil = { id: s.targetId, out: hit, t: 0, px };
              s.targetFade = 0;
            }
            burst(s, cx, cy, 12, GRAY, 170, 0.6, 2);
            ring(s, cx, cy, 'rgba(185, 192, 220, 0.55)', 120, 2, 0.5);
            const dx = cx - tx;
            const dy = cy - ty;
            const d = Math.hypot(dx, dy) || 1;
            const nx = dx / d;
            const ny = dy / d;
            const dot = s.proj.vx * nx + s.proj.vy * ny;
            const jit = (Math.random() - 0.5) * 0.5;
            const cos = Math.cos(jit);
            const sin = Math.sin(jit);
            let rx = s.proj.vx - 2 * dot * nx;
            let ry = s.proj.vy - 2 * dot * ny;
            const rx2 = rx * cos - ry * sin;
            const ry2 = rx * sin + ry * cos;
            s.proj.vx = rx2 * 0.85;
            s.proj.vy = ry2 * 0.85;
            // push it clear of contact so it does not re-trigger
            s.proj.x = tx + nx * (touch + 3);
            s.proj.y = ty + ny * (touch + 3);
            s.scatterDone = true;
            if (res.kind === 'past-iron' || res.kind === 'costs-more') {
              floatText(s, tx, YIELD_Y, 'no yield', '#9aa2c4', 18);
            }
          }
        } else if (turned && !s.scatterDone) {
          s.scatterDone = true;
          const keBar = 0.15 * barrierFor(s.targetId, s.projId);
          // sent back, not just nudged aside on its way past
          const back = s.proj.vx * s.aim.x + s.proj.vy * s.aim.y < 0.5 * Math.hypot(s.proj.vx, s.proj.vy);
          if (s.launchKe < keBar && back) {
            // turned back by the barrier before ever touching: Rutherford
            const res = resolveShot(s.targetId, s.projId, s.launchKe);
            applyResult(res);
            if (s.proj) {
              floatText(s, s.proj.x, s.proj.y - 26, 'turned by the barrier', '#9fd8ff', 16);
            }
          } else {
            // fast fly-by: curved away, never touched — no score
            s.missT = 1.6;
            s.missText = 'Curved away by the Coulomb force — no contact, no score.';
          }
        } else if (s.proj && (s.proj.x < -60 || s.proj.x > W + 60 || s.proj.y < -60 || s.proj.y > H + 60)) {
          s.proj = null;
          s.phase = 'idle';
          if (!s.scatterDone) {
            s.missT = 1.6;
            s.missText = 'Missed the target — no score.';
          }
        }
      } else if (s.phase === 'resolving' && s.playing) {
        const q = s.playing;
        q.t += dt;
        if (!q.told && q.t >= q.drops.release) {
          // the products part here, so this is where the energy comes out
          q.told = true;
          applyResult(q.result);
          const { kind, q: MeV } = q.result;
          if (kind === 'reaction' || kind === 'fission') {
            s.flash = { x: TARGET.x, y: TARGET.y, a: 0.8, color: '#ffd8ec' };
            s.shake = kind === 'fission' ? 8 : 5;
            burst(s, TARGET.x, TARGET.y, 22, WARM, 300, 0.9, 2.6);
            ring(s, TARGET.x, TARGET.y, 'rgba(255, 46, 143, 0.85)', 340, 3, 0.8);
            if (MeV !== null) {
              const text = `+${MeV >= 100 ? Math.round(MeV) : MeV.toFixed(1)} MeV`;
              floatText(s, TARGET.x, YIELD_Y, text, '#ff9ec8', 36);
            }
          } else if (kind === 'be8') {
            floatText(s, TARGET.x, YIELD_Y, '−0.09 MeV', '#9fd8ff', 30);
          } else {
            floatText(s, TARGET.x, YIELD_Y, 'captured', '#9fd8ff', 22);
          }
        }
        if (q.t >= q.drops.end) {
          s.playing = null;
          s.phase = 'idle';
        }
      }
      if (s.recoil) {
        s.recoil.t += dt;
        // the shot is off the plate and the struck nucleus has stopped
        if (s.phase !== 'flying' && s.recoil.t > 1.4) s.recoil = null;
      }
      if (!s.playing && !s.recoil && s.targetFade < 1) {
        s.targetFade = calm.matches ? 1 : Math.min(1, s.targetFade + dt / 0.4);
      }
      s.targetRing.age += dt;
      s.projRing.age += dt;

      // tracks go on condensing after their particle has passed
      if (s.shot) {
        s.shot.tracks.forEach((t, i) => {
          if (calm.matches) t.reach = Infinity;
          else if (i === 0 && s.proj) t.reach = t.length;
          else if (i > 0 && s.playing) t.reach = s.playing.drops.reach(i - 1, s.playing.t);
          else if (i > 0 && s.recoil) t.reach = recoilPx(s.recoil);
          else t.reach += TRACK_SPEED * dt;
        });
        // the shot is over: its tracks go on the plate and stay there
        if (s.phase === 'idle') {
          const { projId, targetId, result: res, out, tracks } = s.shot;
          sessionPlate = [
            ...sessionPlate,
            {
              n: (sessionPlate[sessionPlate.length - 1]?.n ?? 0) + 1,
              title: res && res.scored ? res.channelName : `${NUCLIDES[projId].symbol} onto ${NUCLIDES[targetId].symbol}`,
              reading: readPlate(res, projId, out),
              tracks,
            },
          ];
          setPlate(sessionPlate);
          setBusy(false);
          s.settling = { tracks, t: 0 };
          s.shot = null;
        }
      }
      if (s.settling) {
        s.settling.t += dt;
        for (const t of s.settling.tracks) t.reach += TRACK_SPEED * dt;
        if (s.settling.t > 1.6) s.settling = null;
      }

      // sparks / rings / texts
      for (const sp of s.sparks) {
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        sp.vx *= 1 - 1.6 * dt;
        sp.vy *= 1 - 1.6 * dt;
        sp.life -= dt;
      }
      s.sparks = s.sparks.filter((sp) => sp.life > 0);
      for (const r of s.rings) {
        r.r += r.vr * dt;
        r.life -= dt;
      }
      s.rings = s.rings.filter((r) => r.life > 0);
      for (const t of s.texts) {
        t.y -= 24 * dt;
        t.life -= dt;
      }
      s.texts = s.texts.filter((t) => t.life > 0);

      // ---------- draw ----------
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.save();
      if (s.shake > 0) {
        ctx.translate((Math.random() - 0.5) * s.shake, (Math.random() - 0.5) * s.shake);
      }

      // background
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#0b0320');
      bg.addColorStop(1, '#170739');
      ctx.fillStyle = bg;
      ctx.fillRect(-20, -20, W + 40, H + 40);

      // alcohol vapour drifting through the chamber
      const drift = calm.matches ? 0 : s.time;
      for (const [fx, fy, r, rate] of MIST) {
        const mx = W * fx + Math.sin(drift * rate) * 46;
        const my = H * fy + Math.cos(drift * rate * 0.8) * 26;
        const mist = ctx.createRadialGradient(mx, my, 10, mx, my, r);
        mist.addColorStop(0, 'rgba(196, 184, 236, 0.1)');
        mist.addColorStop(1, 'rgba(196, 184, 236, 0)');
        ctx.fillStyle = mist;
        ctx.fillRect(-20, -20, W + 40, H + 40);
      }

      // every earlier shot of the session
      bake();
      if (bakedShots.length) {
        ctx.globalAlpha = PLATE_ALPHA;
        ctx.drawImage(baked, 0, 0, W, H);
        ctx.globalAlpha = 1;
      }

      // the target's Coulomb repulsion: contours close up where it pushes
      // hardest. A neutron feels none of it, so for a neutron shot they vanish.
      const field = simParamsFor(s.targetId, s.projId);
      if (field) {
        const B = barrierFor(s.targetId, s.projId);
        // it goes with the target: no nucleus in the trap, no push
        const push = Math.min(1, 0.35 + 0.28 * Math.log10(1 + 10 * B)) * s.targetFade;
        const haze = ctx.createRadialGradient(TARGET.x, TARGET.y, field.rc * 0.6, TARGET.x, TARGET.y, field.rc * 3.4);
        haze.addColorStop(0, `rgba(51, 230, 240, ${0.24 * push})`);
        haze.addColorStop(1, 'rgba(51, 230, 240, 0)');
        ctx.fillStyle = haze;
        ctx.fillRect(0, 0, W, H);
        FIELD_LEVELS.forEach((level, k) => {
          const breathe = calm.matches ? 0 : Math.sin(s.time * 1.6 - k * 0.8) * 2;
          ctx.strokeStyle = `rgba(51, 230, 240, ${(0.62 * push) / (1 + k * 0.75)})`;
          ctx.lineWidth = 2 - k * 0.25;
          ctx.beginPath();
          ctx.arc(TARGET.x, TARGET.y, field.rc * level + breathe, 0, Math.PI * 2);
          ctx.stroke();
        });
      }

      // vapour tracks of this shot, then its fade into the plate
      for (const t of s.shot?.tracks ?? []) drawTrack(ctx, t, 1);
      if (s.settling) {
        const left = Math.max(0, 1 - s.settling.t / 1.6);
        for (const t of s.settling.tracks) drawTrack(ctx, t, left);
      }

      const px = pxPerUnit(s.targetId, s.projId);
      const clock = calm.matches ? null : s.time;
      const still = (q: Ringing) => (calm.matches ? 0 : swingOf(q));
      const nucleus = (m: Moment, x: number, y: number, swing: number, scale: number, alpha = 1) => {
        ctx.save();
        ctx.translate(x, y);
        drawMoment(ctx, m, scale, {
          swing,
          clock,
          ball: BALL,
          alpha,
          labelPx,
          bounds: { x: W / 2, top: -y, bottom: H - y - 12 },
        });
        ctx.restore();
      };

      // the target in its trap
      if (s.targetFade > 0) {
        const m = atRest(s.targetId, s.targetRing.angle, NUCLIDES[s.targetId].symbol);
        nucleus(m, TARGET.x, TARGET.y, still(s.targetRing), px, s.targetFade);
      }

      // the target after a bounce, moving off along its own track
      if (s.recoil) {
        const { id, out } = s.recoil;
        const d = recoilPx(s.recoil);
        const left = s.phase === 'flying' ? 1 : Math.min(1, (1.4 - s.recoil.t) / 0.3);
        nucleus(
          atRest(id, s.targetRing.angle, NUCLIDES[id].symbol),
          TARGET.x + out.dir.x * d,
          TARGET.y + out.dir.y * d,
          still(s.targetRing),
          s.recoil.px,
          Math.max(0, left)
        );
      }

      // the shot and the target as one drop, and what comes of it
      if (s.playing) {
        const { drops, t } = s.playing;
        const m = drops.at(t);
        if (m.glow > 0) {
          const g = ctx.createRadialGradient(TARGET.x, TARGET.y, 6, TARGET.x, TARGET.y, 250);
          g.addColorStop(0, `rgba(255, 46, 143, ${0.6 * m.glow})`);
          g.addColorStop(1, 'rgba(255, 46, 143, 0)');
          ctx.fillStyle = g;
          ctx.fillRect(-20, -20, W + 40, H + 40);
        }
        const jolt = drops.jolts.filter(([at]) => at <= t).pop();
        const swing = jolt && !calm.matches ? swingOf({ size: jolt[1], age: t - jolt[0], angle: 0 }) : 0;
        nucleus(m, TARGET.x, TARGET.y, swing, s.playing.px, Math.min(1, Math.max(0, drops.end - t) / 0.35));
      }

      // projectile
      if (s.proj) {
        nucleus(atRest(s.proj.id, s.projRing.angle), s.proj.x, s.proj.y, still(s.projRing), px);
      }

      // scale bar: light pairs are shown closer up than heavy ones
      const bar = (5 / FM) * px;
      ctx.strokeStyle = 'rgba(216, 204, 244, 0.75)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(22, 20);
      ctx.lineTo(22, 30);
      ctx.moveTo(22, 25);
      ctx.lineTo(22 + bar, 25);
      ctx.moveTo(22 + bar, 20);
      ctx.lineTo(22 + bar, 30);
      ctx.stroke();
      ctx.fillStyle = 'rgba(216, 204, 244, 0.9)';
      ctx.font = `600 ${labelPx + 1}px "Source Sans 3", sans-serif`;
      ctx.textAlign = 'left';
      ctx.fillText('5 fm', 22, 34 + labelPx);

      // launch pad: no slingshot — drag the drop itself, release to fire
      const pulling = s.phase === 'aiming';
      if (s.phase === 'idle' || pulling) {
        const pos = pulling ? { x: s.pullX, y: s.pullY } : { x: ANCHOR.x, y: ANCHOR.y };
        if (!pulling) {
          ctx.setLineDash([7, 7]);
          ctx.strokeStyle = 'rgba(157, 107, 255, 0.4)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(ANCHOR.x, ANCHOR.y, 62, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        nucleus(atRest(s.projId, s.projRing.angle), pos.x, pos.y, still(s.projRing), px);
        if (!pulling) {
          ctx.fillStyle = s.needsPrediction ? 'rgba(255, 207, 138, 0.9)' : 'rgba(216, 204, 244, 0.62)';
          ctx.font = '600 16px "Source Sans 3", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(
            s.needsPrediction
              ? 'make your prediction, then fire'
              : 'drag the drop back, release to fire',
            ANCHOR.x,
            ANCHOR.y + 94
          );
        }
      }

      // aim preview: curved dotted path under Coulomb force
      if (pulling) {
        const ke = Math.min(MAX_KE, Math.hypot(s.pullX - ANCHOR.x, s.pullY - ANCHOR.y) / PULL_PER_MEV);
        let dx = ANCHOR.x - s.pullX;
        let dy = ANCHOR.y - s.pullY;
        const len = Math.hypot(dx, dy) || 1;
        dx /= len;
        dy /= len;
        const sp = speedFor(ke);
        const params = simParamsFor(s.targetId, s.projId);
        const pts = previewPath(ANCHOR.x, ANCHOR.y, dx * sp, dy * sp, params, TARGET.x, TARGET.y, { w: W, h: H });
        ctx.fillStyle = 'rgba(255, 90, 158, 0.85)';
        for (let i = 0; i < pts.length; i++) {
          ctx.globalAlpha = 0.65 * (1 - i / pts.length) + 0.1;
          ctx.beginPath();
          ctx.arc(pts[i].x, pts[i].y, 2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }

      // sparks
      for (const sp of s.sparks) {
        ctx.globalAlpha = Math.max(0, sp.life / sp.max);
        ctx.fillStyle = sp.color;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, sp.size * (sp.life / sp.max) + 0.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // shockwave rings
      for (const r of s.rings) {
        ctx.globalAlpha = Math.max(0, r.life / r.max);
        ctx.strokeStyle = r.color;
        ctx.lineWidth = r.width;
        ctx.beginPath();
        ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // floating text
      for (const t of s.texts) {
        ctx.globalAlpha = Math.min(1, (t.life / t.max) * 2);
        ctx.fillStyle = t.color;
        ctx.font = `700 ${t.size}px "Source Sans 3", sans-serif`;
        ctx.textAlign = 'center';
        // a dark edge keeps the words readable over a track
        ctx.strokeStyle = '#130a2c';
        ctx.lineWidth = 6;
        ctx.lineJoin = 'round';
        ctx.strokeText(t.text, t.x, t.y);
        ctx.fillText(t.text, t.x, t.y);
      }
      ctx.globalAlpha = 1;

      // flash overlay
      if (s.flash) {
        const fg = ctx.createRadialGradient(s.flash.x, s.flash.y, 8, s.flash.x, s.flash.y, 340);
        fg.addColorStop(0, s.flash.color);
        fg.addColorStop(1, 'rgba(255, 46, 143, 0)');
        ctx.globalAlpha = Math.max(0, s.flash.a) * 0.55;
        ctx.fillStyle = fg;
        ctx.fillRect(0, 0, W, H);
        ctx.globalAlpha = 1;
      }

      // miss note
      if (s.missT > 0) {
        ctx.fillStyle = 'rgba(216, 204, 244, 0.95)';
        ctx.font = '600 18px "Source Sans 3", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(s.missText, W / 2, 78);
      }

      ctx.restore();
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      fit.disconnect();
    };
  }, [applyResult]);

  // keep scene ids in sync with selection
  useEffect(() => {
    sceneRef.current.targetId = target;
    sceneRef.current.projId = projectile;
  }, [target, projectile]);

  // --- presets ----------------------------------------------------------------
  const presets: Array<{ label: string; target: NuclideId; projectile: NuclideId; ke: number }> = [
    { label: 'D → T at 5 MeV', target: 'T', projectile: 'D', ke: 5 },
    { label: 'slow n → U-235', target: 'U235', projectile: 'n', ke: 0.02 },
    { label: 'slow n → U-238', target: 'U238', projectile: 'n', ke: 0.02 },
    { label: 'He4 → Fe-56', target: 'Fe56', projectile: 'He4', ke: 5 },
  ];

  const applyPreset = (p: (typeof presets)[number]) => {
    selectTarget(p.target);
    selectProjectile(p.projectile);
    setFireKe(p.ke);
    selRef.current.target = p.target;
    selRef.current.projectile = p.projectile;
    sceneRef.current.targetId = p.target;
    sceneRef.current.projId = p.projectile;
    // In predict mode a preset only sets the shot up; the student predicts, then fires.
    if (!predictOn) fireAtKe(p.ke);
  };

  // --- meter -------------------------------------------------------------------
  // while dragging, the pull; otherwise the energy the Fire button will use
  const shownKe = aiming ? pullKe : fireKe;
  const bothCharged = NUCLIDES[target].Z > 0 && NUCLIDES[projectile].Z > 0;
  const barrier = bothCharged ? barrierFor(target, projectile) : 0;
  const meterPct = (v: number) => Math.max(0, Math.min(100, (v / MAX_KE) * 100));

  // --- panel data ---------------------------------------------------------------
  const balance = result ? bindingBalance(result) : null;
  const ledger = result ? massLedger(result) : null;
  const markerData = result
    ? (() => {
        const { reactantMarkers, productMarkers } = markersFor(result);
        const arrows: ChartArrow[] = [];
        if (result.kind === 'fission') {
          // heavy nucleus up toward each schematic fragment
          const heavy = result.reactants.find((id) => NUCLIDES[id].A > 200) ?? 'U235';
          for (const p of result.products) {
            if (!p.schematic) continue;
            arrows.push({
              fromA: NUCLIDES[heavy].A,
              fromBa: ba(NUCLIDES[heavy]),
              toA: p.schematicA ?? 0,
              toBa: p.schematicBa ?? 8.5,
            });
          }
        } else if (balance) {
          // Nucleon-weighted average B/A before → after. Its rise times the
          // number of nucleons is exactly Q (A is conserved).
          const fromA =
            reactantMarkers.reduce((s, m) => s + m.a, 0) / reactantMarkers.length;
          const toA = productMarkers.reduce((s, m) => s + m.a, 0) / productMarkers.length;
          arrows.push({ fromA, fromBa: balance.baBefore, toA, toBa: balance.baAfter });
        }
        return { markers: [...reactantMarkers, ...productMarkers] as ChartMarker[], arrows };
      })()
    : null;

  return (
    <section className="bench">
      <div className="bench-grid">
        <div className="bench-main">
          <div className="chamber-frame">
            <span className="chamber-label">Nuclei to scale, distances not</span>
            <canvas
              ref={canvasRef}
              width={W}
              height={H}
              className="bench-canvas bench-canvas-dark"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              aria-label="Vertical slingshot cloud chamber. Drag the projectile back and release to fire, choose nuclei with the corner pickers, or use the presets and the fire button. Charged shots curve under Coulomb repulsion."
            />

            {/* nucleus picker: projectile, bottom-left corner */}
            <div className="chamber-picker chamber-picker-left">
              <button
                type="button"
                className="picker-toggle"
                disabled={busy}
                onClick={() => setPicker(picker === 'proj' ? 'none' : 'proj')}
                aria-expanded={picker === 'proj'}
              >
                <span className="picker-role">projectile</span>
                <span className="picker-sym">{NUCLIDES[projectile].symbol}</span>
              </button>
              {picker === 'proj' && (
                <div className="picker-grid">
                  {TRAY_ORDER.map((id) => (
                    <button
                      key={`pk-p-${id}`}
                      type="button"
                      className={`picker-chip${projectile === id ? ' picker-chip-active' : ''}`}
                      aria-pressed={projectile === id}
                      onClick={() => {
                        selectProjectile(id);
                        setPicker('none');
                      }}
                    >
                      {NUCLIDES[id].symbol}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* nucleus picker: target, bottom-right corner */}
            <div className="chamber-picker chamber-picker-right">
              <button
                type="button"
                className="picker-toggle"
                disabled={busy}
                onClick={() => setPicker(picker === 'target' ? 'none' : 'target')}
                aria-expanded={picker === 'target'}
              >
                <span className="picker-role">target</span>
                <span className="picker-sym">{NUCLIDES[target].symbol}</span>
              </button>
              {picker === 'target' && (
                <div className="picker-grid">
                  {TRAY_ORDER.map((id) => (
                    <button
                      key={`pk-t-${id}`}
                      type="button"
                      className={`picker-chip${target === id ? ' picker-chip-active' : ''}`}
                      aria-pressed={target === id}
                      onClick={() => {
                        selectTarget(id);
                        setPicker('none');
                      }}
                    >
                      {NUCLIDES[id].symbol}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        <aside className="bench-side">
          <div className="panel shot-panel">
            <div className="meter-block">
              <div className="meter-head">
                <span className="meter-title">Shot energy</span>
                <span className="meter-value">{shownKe < 0.1 ? shownKe.toFixed(2) : shownKe.toFixed(1)} MeV</span>
              </div>
              <div className="meter" role="img" aria-label={`Shot kinetic energy ${shownKe.toFixed(2)} of 20 MeV`}>
                <div className="meter-fill" style={{ width: `${meterPct(shownKe)}%` }} />
                {bothCharged && barrier <= MAX_KE && (
                  <div
                    className="meter-tick"
                    style={{ left: `${meterPct(barrier)}%` }}
                    title={`Coulomb barrier ≈ ${barrier.toFixed(1)} MeV`}
                  />
                )}
              </div>
              <p className="meter-note">
                {bothCharged
                  ? `Coulomb barrier for ${NUCLIDES[projectile].symbol} on ${NUCLIDES[target].symbol} ≈ ${barrier.toFixed(1)} MeV. Pull past it or the shot is turned back.`
                  : 'A neutron feels no Coulomb barrier — its energy only chooses the channel.'}
              </p>
              <p className="margin-note">The rings around the target show its Coulomb push. Ions feel it. Neutrons do not, so
                for them the rings disappear.</p>
            </div>

            <div
              key={nudge}
              className={`predict-block${nudge > 0 && mustPredict ? ' predict-nudge' : ''}`}
              role="group"
              aria-labelledby="predict-title"
            >
              <div className="predict-head">
                <span id="predict-title" className="meter-title">
                  Predict {NUCLIDES[projectile].symbol} → {NUCLIDES[target].symbol}
                </span>
                <label className="predict-toggle">
                  <input
                    type="checkbox"
                    checked={predictOn}
                    onChange={(e) => {
                      setPredictOn(e.target.checked);
                      if (!e.target.checked) choosePrediction(null);
                    }}
                  />
                  predict before each shot
                </label>
              </div>
              {predictOn && (
                <>
                  <div className="chip-row">
                    {(['out', 'in', 'none'] as Prediction[]).map((p) => (
                      <button
                        key={p}
                        type="button"
                        className={`chip predict-chip predict-${p}${prediction === p ? ' chip-active' : ''}`}
                        aria-pressed={prediction === p}
                        onClick={() => choosePrediction(prediction === p ? null : p)}
                      >
                        {p === 'out' ? 'Energy out (Q > 0)' : p === 'in' ? 'Energy in (Q < 0)' : 'No reaction'}
                      </button>
                    ))}
                  </div>
                  <p className="predict-hint">
                    {prediction
                      ? `Locked in: ${PREDICTION_LABEL[prediction]}. Now fire.`
                      : 'Before you fire: will this shot let energy out, need energy put in, or not react at all?'}
                  </p>
                </>
              )}
            </div>

            <div className="fire-row">
              <label className="fire-label" htmlFor="fire-ke">
                Fire at
              </label>
              <input
                id="fire-ke"
                type="number"
                min={0}
                max={20}
                step={0.5}
                value={fireKe}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (!Number.isNaN(v)) setFireKe(Math.max(0, Math.min(20, v)));
                }}
              />
              <span className="fire-unit">MeV</span>
              <button
                type="button"
                className="btn"
                onClick={() => fireAtKe(fireKe)}
                disabled={mustPredict || busy}
                title={busy ? 'Wait for this shot to finish' : mustPredict ? 'Make a prediction first' : undefined}
              >
                {busy ? 'Shot under way' : 'Fire at this KE'}
              </button>
            </div>

            <div className="preset-row">
              <span className="row-label">{predictOn ? 'Set up' : 'Try these'}</span>
              {presets.map((p) => (
                <button key={p.label} type="button" className="btn btn-preset" disabled={busy} onClick={() => applyPreset(p)}>
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <MassPanel fraction={ledger?.fraction ?? null} shotKey={result}>
            <h3 className="panel-title">Last shot</h3>
            {!result && (
              <p className="muted">
                Pick a target, pick a projectile, pull back and release — or fire a preset. Watch
                the shot bend: that bend is the Coulomb barrier.
              </p>
            )}
            {result && (
              <div className="result" aria-live="polite">
                {judgement && (
                  <div className={`judgement judgement-${judgement.grade}`}>
                    <p className="judgement-head">
                      <span className="judgement-badge">
                        {judgement.grade === 'right' ? '✓' : judgement.grade === 'partly' ? '½' : '✗'}
                      </span>
                      {judgement.headline}
                    </p>
                    <p className="judgement-vs">
                      You predicted <strong>{PREDICTION_LABEL[judgement.prediction]}</strong>.
                      Result: <strong>{PREDICTION_LABEL[judgement.outcome]}</strong>.
                    </p>
                    <p className="judgement-why">{judgement.why}</p>
                  </div>
                )}
                <p className="channel-name">{result.channelName}</p>
                <div className={`q-display${result.q !== null && result.q < 0 ? ' q-neg' : ''}`}>
                  {result.q !== null ? (
                    <>
                      <span className="q-num">
                        {result.q >= 0 && <span className="q-plus">+</span>}
                        {Math.abs(result.q) >= 100
                          ? Math.round(result.q)
                          : result.q.toFixed(Math.abs(result.q) < 10 ? 2 : 1)}
                      </span>
                      <span className="q-unit">MeV</span>
                    </>
                  ) : (
                    <span className="q-none">no yield</span>
                  )}
                </div>
                {result.q !== null && result.q < 0 && (
                  <p className="q-neg-label">energy in, not out</p>
                )}
                {ledger && ledger.fraction > 0 && (
                  <p className="mass-line">
                    {ledger.beforeU.toFixed(4)} u went in and {(ledger.beforeU - ledger.lostU).toFixed(4)} u
                    came out. The missing {ledger.lostU.toFixed(4)} u, {(ledger.fraction * 100).toFixed(2)}% of
                    the mass, is this energy: E = mc². The corner missing from this panel is that share of
                    its area.
                  </p>
                )}
                {ledger && ledger.fraction < 0 && (
                  <p className="mass-line">
                    Be-8 is {Math.abs(ledger.lostU).toFixed(4)} u heavier than two He4, too little to draw on
                    this panel. The extra mass came from the shot&apos;s energy.
                  </p>
                )}
                {result.qPerNucleon !== null && result.scored && (
                  <p className="q-per-nucleon">
                    Q per nucleon: {result.qPerNucleon >= 0 ? '+' : '−'}
                    {Math.abs(result.qPerNucleon).toFixed(2)} MeV
                  </p>
                )}
                {balance && result.q !== null && (
                  <p className="binding-line">
                    Average binding per nucleon {balance.baBefore.toFixed(2)} →{' '}
                    {balance.baAfter.toFixed(2)} MeV. A rise of{' '}
                    {(balance.baAfter - balance.baBefore).toFixed(2)} MeV × {balance.nucleons}{' '}
                    nucleons = {result.q >= 0 ? '+' : '−'}
                    {Math.abs(result.q).toFixed(2)} MeV = Q.
                  </p>
                )}
                {result.split && (
                  <p className="split-line">
                    {result.split.map((s) => `${s.label} ${s.MeV} MeV`).join(' · ')}
                  </p>
                )}
                {result.fissionNeutrons && (
                  <p className="split-line">
                    {result.fissionNeutrons} neutrons emitted — schematic fragments, not real
                    nuclide IDs.
                  </p>
                )}
                <p className="note-line">{result.note}</p>
                <p
                  className={`verdict ${
                    result.line === 'toward'
                      ? 'verdict-toward'
                      : result.line === 'away'
                        ? 'verdict-away'
                        : 'verdict-scatter'
                  }`}
                >
                  {result.line === 'toward'
                    ? 'Toward iron — energy out.'
                    : result.line === 'away'
                      ? 'Away from iron — energy in.'
                      : 'Scatter — no rearrangement.'}
                </p>
                {markerData && (
                  <BAChart mini markers={markerData.markers} arrows={markerData.arrows} />
                )}
                {(result.kind === 'fission' ||
                  (result.scored &&
                    result.reactants.includes('D') &&
                    result.reactants.includes('T'))) && (
                  <div className="compare-note">
                    <p>
                      Per event, fission (~200 MeV) dwarfs D+T (17.6 MeV). Per nucleon it is the
                      other way round: D+T ~3.5 MeV, fission ~0.85 MeV.
                    </p>
                    <p>The missing corner shows it: D+T turns 0.38% of its mass into energy, fission 0.09%.</p>
                    <p>D+T releases less energy per event than fission, and more energy per kilogram.</p>
                  </div>
                )}
              </div>
            )}
          </MassPanel>

          <div className="panel">
            <h3 className="panel-title">Running totals</h3>
            <dl className="totals">
              <div>
                <dt>Energy released</dt>
                <dd>{Math.round(totals.released)} MeV</dd>
              </div>
              <div>
                <dt>Energy absorbed</dt>
                <dd>{totals.absorbed.toFixed(1)} MeV</dd>
              </div>
              <div>
                <dt>Shots</dt>
                <dd>{totals.shots}</dd>
              </div>
              {tally.made > 0 && (
                <>
                  <div>
                    <dt>Predictions right</dt>
                    <dd>
                      {tally.right} / {tally.made}
                      {tally.partly > 0 && <span className="muted"> (+{tally.partly} half)</span>}
                    </dd>
                  </div>
                  <div>
                    <dt>Streak</dt>
                    <dd>
                      {tally.streak}
                      <span className="muted"> (best {tally.best})</span>
                    </dd>
                  </div>
                </>
              )}
            </dl>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setTotals({ released: 0, absorbed: 0, shots: 0 });
                setResult(null);
                setJudgement(null);
                setTally(EMPTY_TALLY);
              }}
            >
              Reset
            </button>
          </div>

          <p className="margin-note">
            Yield is how much total binding energy increased. The nucleus with the highest B/A is
            the most stable, not the hardest hitter.
          </p>
        </aside>
      </div>

      <CloudPlate
        shots={plate}
        width={W}
        height={H}
        onClear={() => {
          sessionPlate = [];
          setPlate(sessionPlate);
        }}
      />

      <div className="bench-chart">
        <h3 className="panel-title">The binding-energy curve</h3>
        <BAChart />
        <p className="chart-caption">
          Sketch of the binding-energy curve. Dots use the table. Ni-62 is the actual maximum;
          Fe-56 is the iron peak students should aim at. The A axis is stretched at the light end so
          the small nuclei can be told apart.
        </p>
      </div>
    </section>
  );
}
