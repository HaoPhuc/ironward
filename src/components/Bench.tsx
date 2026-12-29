'use client';

// Portrait observation chamber: launcher at the bottom, target in a trap at
// the top, element pickers in the bottom corners. Charged shots fly under a
// real Coulomb repulsion (see src/lib/coulombSim.ts), so slow shots curve away
// and fast shots climb the barrier and slow down. Successful hits play
// fusion / fission scenes. The rules engine is src/data/reactions.ts,
// unchanged; the canvas is never the only way to fire.

import { useCallback, useEffect, useRef, useState } from 'react';
import { NUCLIDES, TRAY_ORDER, ba } from '../data/nuclei.ts';
import type { NuclideId } from '../data/nuclei.ts';
import { barrierFor, bindingBalance, markersFor, massLedger, resolveShot } from '../data/reactions.ts';
import type { ShotResult } from '../data/reactions.ts';
import BAChart from './BAChart.tsx';
import CloudPlate from './CloudPlate.tsx';
import MassPanel from './MassPanel.tsx';
import type { ChartArrow, ChartMarker } from './BAChart.tsx';
import {
  artForFragment,
  artForNuclide,
  drawAtom,
  drawLooseNucleon,
} from '../lib/atomArt.ts';
import type { AtomArt } from '../lib/atomArt.ts';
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
// centre stage for the full-screen "new element" reveal
const STAGE = { x: 280, y: 320 };
const TARGET = { x: 280, y: 150 };
const PULL_PER_MEV = 15;
const MAX_KE = 20;

/** Mist banks: centre as a share of the chamber, radius, drift rate. */
const MIST = [
  [0.25, 0.3, 300, 0.11],
  [0.8, 0.5, 260, 0.08],
  [0.4, 0.85, 340, 0.06],
];

const WARM = ['#ff8fc0', '#ff2e8f', '#ff1e4f', '#ffe1f0'];
const COLD = ['#5ce8ff', '#8ff4ff', '#d8faff'];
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

interface ProductObj {
  x: number;
  y: number;
  vx: number;
  vy: number;
  art: AtomArt | null; // null → loose neutron
}

/** A neutron flying off. It leaves no track, so only the ball is drawn. */
interface Loose {
  x: number;
  y: number;
  vx: number;
  vy: number;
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
  proj: { x: number; y: number; vx: number; vy: number; ke: number; id: NuclideId } | null;
  params: SimParams | null;
  launchKe: number;
  scatterDone: boolean;
  shot: Recording | null;
  /** The last finished shot, fading into the plate behind it. */
  settling: { tracks: Track[]; t: number } | null;
  resolveT: number;
  targetFade: number;
  products: ProductObj[];
  sparks: Spark[];
  loose: Loose[];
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

/** How far a track grows per second once its particle is out of our hands. */
const TRACK_SPEED = 900;
/** Finished tracks stay in the chamber this faintly. */
const PLATE_ALPHA = 0.26;

// The plate outlives the Bench, so a trip to Plasma or Pile does not wipe it.
let sessionPlate: PlateShot[] = [];

/** Launch the tracks (and the loose neutrons) of everything leaving (x, y). */
function release(s: Scene, x: number, y: number, out: Outgoing[]) {
  if (!s.shot) return;
  s.shot.out = out;
  for (const o of out) {
    const t = newTrack(o.label, o.charged, o.weight, x, y);
    if (o.length > 0) extend(t, x + o.dir.x * o.length, y + o.dir.y * o.length);
    s.shot.tracks.push(t);
    if (!o.charged && s.shot.result?.scored) {
      s.loose.push({ x, y, vx: o.dir.x * 620, vy: o.dir.y * 620 });
    }
  }
}

function freshScene(): Scene {
  return {
    phase: 'idle',
    proj: null,
    params: null,
    launchKe: 0,
    scatterDone: false,
    shot: null,
    settling: null,
    resolveT: 0,
    targetFade: 1,
    products: [],
    sparks: [],
    loose: [],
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
    let raf = 0;
    let last = performance.now();

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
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
        const tArt = artForNuclide(s.targetId);
        const pArt = artForNuclide(s.proj.id);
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
          contact = Math.hypot(s.proj.x - tx, s.proj.y - ty) <= tArt.R + pArt.R;
        }

        if (contact && !s.scatterDone) {
          const res = resolveShot(s.targetId, s.projId, s.launchKe);
          applyResult(res);
          const cx = s.proj.x;
          const cy = s.proj.y;
          if (s.shot) {
            const v = Math.hypot(s.proj.vx, s.proj.vy) || 1;
            const gap = Math.hypot(cx - tx, cy - ty) || 1;
            s.shot.result = res;
            // a rearrangement happens where they meet; the shot's track runs on to there
            const met = res.kind === 'reaction' || res.kind === 'fission' || res.kind === 'be8' || res.kind === 'capture';
            if (ownTrack) extend(ownTrack, met ? tx : cx, met ? ty : cy);
            const out = outgoing(
              res,
              { x: s.proj.vx / v, y: s.proj.vy / v },
              { x: (cx - tx) / gap, y: (cy - ty) / gap },
              Math.random
            );
            release(s, tx, ty, out);
          }

          if (res.kind === 'fission') {
            s.phase = 'resolving';
            s.resolveT = 0;
            s.proj = null;
            s.flash = { x: STAGE.x, y: STAGE.y, a: 1, color: '#ffd8ec' };
            s.shake = 12;
            burst(s, tx, ty, 18, WARM, 300, 0.9, 3);
            burst(s, STAGE.x, STAGE.y, 34, WARM, 360, 1.2, 3.4);
            burst(s, STAGE.x, STAGE.y, 16, COLD, 260, 1, 2.4);
            ring(s, tx, ty, 'rgba(255, 46, 143, 0.9)', 300, 3.5, 0.7);
            ring(s, STAGE.x, STAGE.y, 'rgba(255, 90, 158, 0.95)', 380, 4.5, 0.9);
            ring(s, STAGE.x, STAGE.y, 'rgba(255, 190, 225, 0.5)', 520, 2.5, 1.2);
            // fragments take centre stage; neutrons fly off untracked
            s.products = [
              { x: STAGE.x - 120, y: STAGE.y, vx: -14, vy: 0, art: artForFragment('light') },
              { x: STAGE.x + 120, y: STAGE.y, vx: 14, vy: 0, art: artForFragment('heavy') },
            ];
            floatText(s, STAGE.x, STAGE.y + 128, 'fission!', '#ff9ec8', 22);
            floatText(s, STAGE.x, STAGE.y + 172, '+200 MeV', '#ff9ec8', 36);
          } else if (res.kind === 'reaction') {
            s.phase = 'resolving';
            s.resolveT = 0;
            s.proj = null;
            s.flash = { x: STAGE.x, y: STAGE.y, a: 0.95, color: '#ffd8ec' };
            s.shake = 8;
            burst(s, tx, ty, 16, WARM, 280, 0.8, 2.8);
            burst(s, STAGE.x, STAGE.y, 26, WARM, 320, 1, 3);
            burst(s, STAGE.x, STAGE.y, 10, COLD, 220, 0.8, 2.2);
            ring(s, STAGE.x, STAGE.y, 'rgba(255, 46, 143, 0.9)', 320, 4, 0.8);
            ring(s, STAGE.x, STAGE.y, 'rgba(255, 190, 225, 0.5)', 460, 2, 1);
            // the new element takes centre stage; neutrons fly off untracked
            const stageItems: ProductObj[] = [];
            for (const spec of res.products) {
              if (spec.id && spec.id !== 'n') {
                for (let i = 0; i < spec.count; i++) {
                  stageItems.push({ x: 0, y: 0, vx: 0, vy: 0, art: artForNuclide(spec.id) });
                }
              }
            }
            const nItems = stageItems.length;
            stageItems.forEach((p, i) => {
              p.x = STAGE.x + (nItems === 1 ? 0 : (i - (nItems - 1) / 2) * 130);
              p.y = STAGE.y;
              p.vx = (i - (nItems - 1) / 2) * 6;
            });
            s.products = stageItems;
            const name = res.products
              .map((p) =>
                p.id ? NUCLIDES[p.id].symbol : p.schematic === 'light' ? 'light frag.' : 'heavy frag.'
              )
              .join(' + ');
            floatText(s, STAGE.x, STAGE.y + 128, name, '#cfe3ff', 22);
            if (res.q !== null) {
              floatText(s, STAGE.x, STAGE.y + 172, `+${res.q.toFixed(1)} MeV`, '#ff9ec8', 36);
            }
          } else if (res.kind === 'be8') {
            s.phase = 'resolving';
            s.resolveT = 0;
            s.proj = null;
            s.flash = { x: STAGE.x, y: STAGE.y, a: 0.7, color: '#b7d9ff' };
            s.shake = 5;
            burst(s, STAGE.x, STAGE.y, 18, COLD, 240, 1, 2.6);
            ring(s, STAGE.x, STAGE.y, 'rgba(143, 200, 255, 0.85)', 260, 3.5, 0.9);
            const heArt = artForNuclide('He4');
            s.products = [
              { x: STAGE.x - 90, y: STAGE.y, vx: -20, vy: 0, art: heArt },
              { x: STAGE.x + 90, y: STAGE.y, vx: 20, vy: 0, art: heArt },
            ];
            floatText(s, STAGE.x, STAGE.y + 128, 'Be-8 falls apart', '#9fd8ff', 20);
            floatText(s, STAGE.x, STAGE.y + 172, '−0.09 MeV', '#9fd8ff', 30);
          } else if (res.kind === 'capture') {
            // neutron swallowed: soft pulse, no deflection
            ring(s, tx, ty, 'rgba(111, 211, 255, 0.8)', 130, 2.5, 0.7);
            burst(s, tx, ty, 8, COLD, 120, 0.6, 2);
            s.proj = null;
            s.phase = 'idle';
            floatText(s, tx, ty - 50, 'captured', '#9fd8ff', 18);
          } else {
            // scatter-family: deflect the projectile off the target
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
            s.proj.x = tx + nx * (tArt.R + pArt.R + 3);
            s.proj.y = ty + ny * (tArt.R + pArt.R + 3);
            s.scatterDone = true;
            if (res.kind === 'past-iron' || res.kind === 'costs-more') {
              floatText(s, tx, ty - 54, 'no yield', '#9aa2c4', 18);
            }
          }
        } else if (turned && !s.scatterDone) {
          s.scatterDone = true;
          const keBar = 0.15 * barrierFor(s.targetId, s.projId);
          if (s.launchKe < keBar) {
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
      } else if (s.phase === 'resolving') {
        s.resolveT += dt;
        // reactant fades out, then the trap reloads the target
        if (s.resolveT < 0.7) {
          s.targetFade = 1 - s.resolveT / 0.7;
        } else if (s.resolveT < 1.7) {
          s.targetFade = Math.min(1, (s.resolveT - 1.2) / 0.5);
        } else {
          s.targetFade = 1;
        }
        for (const p of s.products) {
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.vx *= 1 - 0.5 * dt;
          p.vy *= 1 - 0.5 * dt;
        }
        if (s.resolveT > 2.4) {
          s.phase = 'idle';
          s.products = [];
          s.targetFade = 1;
        }
      }

      // tracks go on condensing after their particle has passed
      if (s.shot) {
        s.shot.tracks.forEach((t, i) => {
          if (calm.matches) t.reach = Infinity;
          else if (i === 0 && s.proj) t.reach = t.length;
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
      for (const n of s.loose) {
        n.x += n.vx * dt;
        n.y += n.vy * dt;
      }
      s.loose = s.loose.filter((n) => n.x > -20 && n.x < W + 20 && n.y > -20 && n.y < H + 20);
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
        const push = Math.min(1, 0.35 + 0.28 * Math.log10(1 + 10 * B));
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

      // target atom (fades while reacting)
      const tArt = artForNuclide(s.targetId);
      const wob = s.phase === 'idle' ? Math.sin(s.time * 1.4) * 1.6 : 0;
      const hot = s.phase === 'resolving' && s.resolveT < 0.5 ? 1 - s.resolveT * 2 : 0;
      drawAtom(ctx, tArt, TARGET.x + wob, TARGET.y + Math.cos(s.time * 1.1) * 1.4, s.time, {
        alpha: s.targetFade,
        hot: Math.max(0, hot),
      });

      // products (centre-stage reveal, scaled up)
      const appear = s.phase === 'resolving' ? Math.min(1, s.resolveT * 2.2) : 1;
      const revealT = Math.min(1, s.resolveT / 0.45);
      const revealScale = 1.5 * (1 - Math.pow(1 - revealT, 3));
      for (const p of s.products) {
        if (p.art) {
          drawAtom(ctx, p.art, p.x, p.y, s.time, {
            alpha: appear,
            showLabel: true,
            scale: revealScale,
          });
        } else {
          drawLooseNucleon(ctx, p.x, p.y, s.time, { alpha: appear });
        }
      }

      // projectile
      if (s.proj) {
        const pArt = artForNuclide(s.proj.id);
        // in flight the marble carries kinetic energy: brighter aura, harder shake
        drawAtom(ctx, pArt, s.proj.x, s.proj.y, s.time, { showLabel: false, energy: 0.85 });
      }

      // launch pad: no slingshot — drag the marble itself, release to fire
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
        const pArt = artForNuclide(s.projId);
        drawAtom(ctx, pArt, pos.x, pos.y, s.time, { showLabel: false });
        if (!pulling) {
          ctx.fillStyle = s.needsPrediction ? 'rgba(255, 207, 138, 0.9)' : 'rgba(216, 204, 244, 0.62)';
          ctx.font = '600 16px "Source Sans 3", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(
            s.needsPrediction
              ? 'make your prediction, then fire'
              : 'drag the marble back · release to fire',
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

      for (const n of s.loose) drawLooseNucleon(ctx, n.x, n.y, s.time);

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
        ctx.fillText(s.missText, W / 2, 44);
      }

      ctx.restore();
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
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
            <span className="chamber-label">Schematic, not to scale</span>
            <canvas
              ref={canvasRef}
              width={W}
              height={H}
              className="bench-canvas bench-canvas-dark"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              aria-label="Vertical slingshot cloud chamber. Drag the projectile back and release to fire, choose marbles with the corner pickers, or use the presets and the fire button. Charged shots curve under Coulomb repulsion."
            />

            {/* marble picker — projectile, bottom-left corner */}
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

            {/* marble picker — target, bottom-right corner */}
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
