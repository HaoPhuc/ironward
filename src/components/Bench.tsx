'use client';

// Bench mode: the main game. A slingshot on the left, a target pedestal on the
// right. Pull back, release, and the shot resolves by the rules in
// src/data/reactions.ts. The canvas is never the only way to fire: presets and
// a "Fire at this KE" button cover keyboard and touch-less use.

import { useCallback, useEffect, useRef, useState } from 'react';
import { NUCLIDES, TRAY_ORDER, ba } from '../data/nuclei.ts';
import type { NuclideId } from '../data/nuclei.ts';
import { barrierFor, markersFor, resolveShot } from '../data/reactions.ts';
import type { ShotResult } from '../data/reactions.ts';
import BAChart from './BAChart.tsx';
import type { ChartArrow, ChartMarker } from './BAChart.tsx';

const W = 960;
const H = 430;
const ANCHOR = { x: 175, y: 300 };
const PEDESTAL = { x: 775, y: 330 }; // top face of the pedestal block
const PULL_PER_MEV = 16; // px of pull per MeV, 0..20 MeV
const MAX_KE = 20;

function discR(A: number): number {
  return Math.min(26, 9 + 2.6 * Math.cbrt(A));
}

interface Flying {
  x: number;
  y: number;
  vx: number;
  vy: number;
  ke: number;
  id: NuclideId;
}

interface ProductDisc {
  x: number;
  y: number;
  r: number;
  label: string;
  hollow: boolean;
}

interface Scene {
  phase: 'idle' | 'aiming' | 'flying' | 'resolving';
  flying: Flying | null;
  pullX: number;
  pullY: number;
  resolveT: number;
  reactantsFade: number;
  products: ProductDisc[];
  result: ShotResult | null;
  missNoteT: number;
  targetId: NuclideId;
  projectileId: NuclideId;
}

function drawDisc(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  label: string,
  opts: { hollow?: boolean; alpha?: number; accent?: boolean } = {}
) {
  const alpha = opts.alpha ?? 1;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  if (opts.hollow) {
    ctx.lineWidth = 3;
    ctx.strokeStyle = opts.accent ? '#c4552a' : '#1c1915';
    ctx.stroke();
  } else {
    ctx.fillStyle = '#1c1915';
    ctx.fill();
    if (r >= 10) {
      ctx.fillStyle = '#f3efe6';
      ctx.font = `600 ${Math.max(11, Math.round(r * 0.62))}px "Source Sans 3", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, x, y + 1);
    }
  }
  ctx.restore();
}

export default function Bench() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneRef = useRef<Scene>({
    phase: 'idle',
    flying: null,
    pullX: ANCHOR.x,
    pullY: ANCHOR.y,
    resolveT: 0,
    reactantsFade: 1,
    products: [],
    result: null,
    missNoteT: 0,
    targetId: 'T',
    projectileId: 'D',
  });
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
  const [missNote, setMissNote] = useState('');
  const [fireKe, setFireKe] = useState(5);

  const selectTarget = (id: NuclideId) => {
    selRef.current.target = id;
    setTarget(id);
  };
  const selectProjectile = (id: NuclideId) => {
    selRef.current.projectile = id;
    setProjectile(id);
  };

  // --- resolving a hit ------------------------------------------------------
  const applyResult = useCallback((res: ShotResult) => {
    setResult(res);
    if (res.scored && res.q !== null) {
      setTotals((t) => ({
        ...t,
        released: t.released + (res.q! > 0 ? res.q! : 0),
        absorbed: t.absorbed + (res.q! < 0 ? -res.q! : 0),
      }));
    }
  }, []);

  const handleHit = useCallback(
    (ke: number) => {
      const { target: t, projectile: p } = selRef.current;
      const res = resolveShot(t, p, ke);
      const scene = sceneRef.current;
      scene.result = res;

      const scatterish =
        res.kind === 'rutherford' ||
        res.kind === 'no-reaction' ||
        res.kind === 'costs-more' ||
        res.kind === 'past-iron' ||
        res.kind === 'capture';

      if (scatterish) {
        // Deflect the projectile: it survives, nothing is produced.
        const f = scene.flying;
        if (f) {
          const turn = (Math.random() * 80 + 50) * (Math.PI / 180) * (Math.random() < 0.5 ? 1 : -1);
          const cos = Math.cos(turn);
          const sin = Math.sin(turn);
          scene.flying = {
            ...f,
            vx: f.vx * cos - f.vy * sin,
            vy: f.vx * sin + f.vy * cos,
          };
          scene.phase = 'flying';
        } else {
          scene.phase = 'idle';
        }
        applyResult(res);
        return;
      }

      // Reaction: fade reactants, lay out the products, count up the yield.
      const prods: ProductDisc[] = [];
      let slot = 0;
      for (const pSpec of res.products) {
        for (let i = 0; i < pSpec.count; i++) {
          const angle = -0.5 + slot * 0.55;
          const dist = 70 + 26 * Math.sin(slot * 1.7);
          const px = PEDESTAL.x + dist * Math.cos(angle);
          const py = PEDESTAL.y - 20 + dist * Math.sin(angle) * 0.7;
          if (pSpec.id) {
            const n = NUCLIDES[pSpec.id];
            prods.push({
              x: px,
              y: py,
              r: pSpec.id === 'n' ? 11 : discR(n.A),
              label: n.symbol,
              hollow: n.Z === 0,
            });
          } else {
            prods.push({
              x: px,
              y: py,
              r: pSpec.schematic === 'heavy' ? 27 : 21,
              label: pSpec.schematic === 'heavy' ? 'heavy frag.' : 'light frag.',
              hollow: false,
            });
          }
          slot++;
        }
      }
      scene.products = prods;
      scene.resolveT = 0;
      scene.reactantsFade = 1;
      scene.phase = 'resolving';
      scene.flying = null;
      applyResult(res);
    },
    [applyResult]
  );

  const launch = useCallback(
    (ke: number, dirX: number, dirY: number) => {
      const scene = sceneRef.current;
      if (scene.phase === 'flying' || scene.phase === 'resolving') return;
      const speed = 380 + 70 * ke;
      scene.flying = {
        x: ANCHOR.x,
        y: ANCHOR.y,
        vx: dirX * speed,
        vy: dirY * speed,
        ke,
        id: selRef.current.projectile,
      };
      scene.phase = 'flying';
      setTotals((t) => ({ ...t, shots: t.shots + 1 }));
    },
    []
  );

  const fireAtKe = useCallback(
    (ke: number) => {
      const dx = PEDESTAL.x - ANCHOR.x;
      const dy = PEDESTAL.y - ANCHOR.y;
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
    if (Math.hypot(pos.x - ANCHOR.x, pos.y - ANCHOR.y) > 120) return;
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
    // Fire opposite the pull, like a slingshot.
    let dx = ANCHOR.x - pos.x;
    let dy = ANCHOR.y - pos.y;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    launch(ke, dx, dy);
  };

  // --- animation loop --------------------------------------------------------
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    let last = performance.now();

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const scene = sceneRef.current;

      // advance
      if (scene.phase === 'flying' && scene.flying) {
        const f = scene.flying;
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        const tR = discR(NUCLIDES[scene.targetId].A);
        const pR = discR(NUCLIDES[f.id].A);
        const d = Math.hypot(f.x - PEDESTAL.x, f.y - (PEDESTAL.y - tR));
        if (d < tR + pR * 0.5) {
          handleHit(f.ke);
        } else if (f.x < -60 || f.x > W + 60 || f.y < -60 || f.y > H + 60) {
          scene.flying = null;
          scene.phase = 'idle';
          setMissNote('Missed the pedestal — no score.');
          scene.missNoteT = 1.6;
        }
      } else if (scene.phase === 'resolving') {
        scene.resolveT += dt;
        scene.reactantsFade = Math.max(0, 1 - scene.resolveT * 1.6);
        if (scene.resolveT > 2.2) {
          scene.phase = 'idle';
          scene.products = [];
          scene.reactantsFade = 1;
        }
      }
      if (scene.missNoteT > 0) scene.missNoteT -= dt;

      // ---- draw ----
      ctx.clearRect(0, 0, W, H);
      // notebook rules
      ctx.strokeStyle = '#d9d2c5';
      ctx.lineWidth = 1;
      for (let y = 36; y < H; y += 44) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
      }

      // pedestal
      ctx.fillStyle = '#e7e0d2';
      ctx.strokeStyle = '#1c1915';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.rect(PEDESTAL.x - 62, PEDESTAL.y, 124, H - PEDESTAL.y - 12);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(PEDESTAL.x - 48, PEDESTAL.y);
      ctx.lineTo(PEDESTAL.x - 48, H - 12);
      ctx.stroke();

      // target disc
      const tN = NUCLIDES[scene.targetId];
      const tR = discR(tN.A);
      drawDisc(ctx, PEDESTAL.x, PEDESTAL.y - tR, tR, tN.symbol, {
        alpha: scene.phase === 'resolving' ? scene.reactantsFade : 1,
      });
      ctx.fillStyle = '#6b6155';
      ctx.font = '13px "Source Sans 3", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('target', PEDESTAL.x, H - 20);

      // launch anchor + slingshot prongs
      const pN = NUCLIDES[scene.projectileId];
      const pR = discR(pN.A);
      const proj =
        scene.phase === 'aiming'
          ? { x: scene.pullX, y: scene.pullY }
          : { x: ANCHOR.x, y: ANCHOR.y };
      ctx.strokeStyle = '#8a7f6f';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(ANCHOR.x - 26, ANCHOR.y - 34);
      ctx.lineTo(proj.x, proj.y);
      ctx.moveTo(ANCHOR.x - 26, ANCHOR.y + 34);
      ctx.lineTo(proj.x, proj.y);
      ctx.stroke();
      // launch post
      ctx.strokeStyle = '#1c1915';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(ANCHOR.x - 26, ANCHOR.y - 40);
      ctx.lineTo(ANCHOR.x - 26, ANCHOR.y + 40);
      ctx.stroke();
      ctx.fillStyle = '#6b6155';
      ctx.font = '13px "Source Sans 3", sans-serif';
      ctx.fillText('projectile', ANCHOR.x, ANCHOR.y + 62);

      if (scene.phase !== 'resolving') {
        drawDisc(ctx, proj.x, proj.y, pR, pN.symbol, { hollow: pN.Z === 0 });
      }

      // aim line while dragging
      if (scene.phase === 'aiming') {
        ctx.setLineDash([6, 6]);
        ctx.strokeStyle = '#c4552a';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(ANCHOR.x, ANCHOR.y);
        const dx = ANCHOR.x - scene.pullX;
        const dy = ANCHOR.y - scene.pullY;
        const len = Math.hypot(dx, dy) || 1;
        ctx.lineTo(ANCHOR.x + (dx / len) * 240, ANCHOR.y + (dy / len) * 240);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // flying projectile
      if (scene.flying) {
        const f = scene.flying;
        drawDisc(ctx, f.x, f.y, pR, NUCLIDES[f.id].symbol, {
          hollow: NUCLIDES[f.id].Z === 0,
        });
      }

      // products
      if (scene.phase === 'resolving') {
        const appear = Math.min(1, scene.resolveT * 1.4);
        for (const p of scene.products) {
          drawDisc(ctx, p.x, p.y, p.r, p.label, {
            hollow: p.hollow,
            alpha: appear,
          });
        }
        // yield caption on canvas
        const res = scene.result;
        if (res && res.q !== null) {
          ctx.globalAlpha = appear;
          ctx.fillStyle = res.q >= 0 ? '#1c1915' : '#2456a8';
          ctx.font = '700 30px "Source Sans 3", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(
            `${res.q >= 0 ? '+' : ''}${res.q.toFixed(1)} MeV`,
            PEDESTAL.x,
            PEDESTAL.y - 90
          );
          ctx.globalAlpha = 1;
        }
      }

      if (scene.missNoteT > 0) {
        ctx.fillStyle = '#1c1915';
        ctx.font = '600 18px "Source Sans 3", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Missed the pedestal — no score.', W / 2, 46);
      }

      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [handleHit]);

  // keep scene ids in sync with selection
  useEffect(() => {
    sceneRef.current.targetId = target;
    sceneRef.current.projectileId = projectile;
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
    // let the selection land, then fire straight at the pedestal
    selRef.current.target = p.target;
    selRef.current.projectile = p.projectile;
    sceneRef.current.targetId = p.target;
    sceneRef.current.projectileId = p.projectile;
    fireAtKe(p.ke);
  };

  // --- meter -------------------------------------------------------------------
  const bothCharged = NUCLIDES[target].Z > 0 && NUCLIDES[projectile].Z > 0;
  const barrier = bothCharged ? barrierFor(target, projectile) : 0;
  const meterPct = (v: number) => Math.max(0, Math.min(100, (v / MAX_KE) * 100));

  // --- panel data ---------------------------------------------------------------
  const markerData = result
    ? (() => {
        const { reactantMarkers, productMarkers } = markersFor(result);
        const arrows: ChartArrow[] = [];
        if (result.kind === 'fission') {
          arrows.push({ fromA: 235, fromBa: ba(NUCLIDES.U235), toA: 95, toBa: 8.5 });
          arrows.push({ fromA: 235, fromBa: ba(NUCLIDES.U235), toA: 140, toBa: 8.5 });
        } else if (result.scored && productMarkers.length > 0) {
          const fromA =
            reactantMarkers.reduce((s, m) => s + m.a, 0) / reactantMarkers.length;
          const fromBa =
            reactantMarkers.reduce((s, m) => s + m.ba, 0) / reactantMarkers.length;
          const toA = productMarkers.reduce((s, m) => s + m.a, 0) / productMarkers.length;
          const toBa = productMarkers.reduce((s, m) => s + m.ba, 0) / productMarkers.length;
          arrows.push({ fromA, fromBa, toA, toBa });
        }
        return { markers: [...reactantMarkers, ...productMarkers] as ChartMarker[], arrows };
      })()
    : null;

  return (
    <section className="bench">
      <div className="bench-grid">
        <div className="bench-main">
          <canvas
            ref={canvasRef}
            width={W}
            height={H}
            className="bench-canvas"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            aria-label="Slingshot bench. Drag the projectile back and release to fire, or use the presets and the fire button."
          />

          <div className="meter-block">
            <div className="meter-head">
              <span className="meter-title">shot energy</span>
              <span className="meter-value">{pullKe.toFixed(1)} MeV</span>
            </div>
            <div className="meter" role="img" aria-label={`Shot kinetic energy ${pullKe.toFixed(1)} of 20 MeV`}>
              <div className="meter-fill" style={{ width: `${meterPct(pullKe)}%` }} />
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
            <p className="margin-note">Neutrons do not feel the Coulomb barrier. Ions do.</p>
          </div>

          <div className="fire-row">
            <label className="fire-label" htmlFor="fire-ke">
              fire at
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
            <button type="button" className="btn" onClick={() => fireAtKe(fireKe)}>
              Fire at this KE
            </button>
          </div>

          <div className="preset-row">
            <span className="row-label">try these:</span>
            {presets.map((p) => (
              <button key={p.label} type="button" className="btn btn-preset" onClick={() => applyPreset(p)}>
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <aside className="bench-side">
          <div className="panel">
            <h3 className="panel-title">last shot</h3>
            {!result && (
              <p className="muted">
                Pick a target, pick a projectile, pull back and release — or fire a preset.
              </p>
            )}
            {result && (
              <div className="result">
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
                {result.qPerNucleon !== null && result.scored && (
                  <p className="q-per-nucleon">
                    Q per nucleon: {result.qPerNucleon >= 0 ? '+' : '−'}
                    {Math.abs(result.qPerNucleon).toFixed(2)} MeV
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
                {result.scored && (
                  <div className="compare-note">
                    <p>
                      Per event, fission (~200 MeV) dwarfs D+T (17.6 MeV). Per nucleon it is the
                      other way round: D+T ~3.5 MeV, fission ~0.85 MeV.
                    </p>
                    <p>D+T releases less energy per event than fission, and more energy per kilogram.</p>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="panel">
            <h3 className="panel-title">running totals</h3>
            <dl className="totals">
              <div>
                <dt>energy released</dt>
                <dd>{Math.round(totals.released)} MeV</dd>
              </div>
              <div>
                <dt>energy absorbed</dt>
                <dd>{totals.absorbed.toFixed(1)} MeV</dd>
              </div>
              <div>
                <dt>shots</dt>
                <dd>{totals.shots}</dd>
              </div>
            </dl>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setTotals({ released: 0, absorbed: 0, shots: 0 });
                setResult(null);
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

      <div className="bench-chart">
        <BAChart />
        <figcaption className="chart-caption">
          Sketch of the binding-energy curve. Dots use the table. Ni-62 is the actual maximum;
          Fe-56 is the iron peak students should aim at.
        </figcaption>
      </div>

      <div className="tray-block">
        <h3 className="panel-title">tray — first pick sets the target, second sets the projectile</h3>
        <div className="tray">
          <div className="tray-row">
            <span className="row-label">target:</span>
            {TRAY_ORDER.map((id) => (
              <button
                key={`t-${id}`}
                type="button"
                className={`chip${target === id ? ' chip-active' : ''}`}
                onClick={() => selectTarget(id)}
                aria-pressed={target === id}
              >
                {NUCLIDES[id].symbol}
              </button>
            ))}
          </div>
          <div className="tray-row">
            <span className="row-label">projectile:</span>
            {TRAY_ORDER.map((id) => (
              <button
                key={`p-${id}`}
                type="button"
                className={`chip${projectile === id ? ' chip-active' : ''}`}
                onClick={() => selectProjectile(id)}
                aria-pressed={projectile === id}
              >
                {NUCLIDES[id].symbol}
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
