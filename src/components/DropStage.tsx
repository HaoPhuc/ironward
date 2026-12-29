'use client';

// One liquid-drop scene and the energy hill under it. The hill is the
// timeline: its ball and the drops are two handles on the same number, t.
// Let go of either and the ball rolls, back down or over the top. From the
// keyboard the ball stays where it is put.

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { FISSION, FUSION, height, roll, slopeAt, stageAt } from '../lib/drops.ts';
import type { Drop, Moment, Story } from '../lib/drops.ts';
import css from './DropStage.module.css';

interface Scene {
  story: Story;
  title: string;
  lead: string;
  /** Nucleons in the left and right drop, for turning a pull into distance. */
  left: number;
  right: number;
  /** Pulling apart (fission) or pushing together (fusion) moves t forward. */
  opens: boolean;
  /** Last t at which the drops can still be handled. */
  hold: number;
  /** Pixels per unit for a stage of this size. */
  unit: (w: number, h: number) => number;
  ball: number;
  /** Shape changes that set the drops ringing: t and how hard. */
  jolts: Array<[number, number]>;
  drop: string;
}

const SCENES: Record<'fusion' | 'fission', Scene> = {
  fusion: {
    story: FUSION,
    title: 'Fusion',
    lead: 'Two loose drops become one tight one.',
    left: 2,
    right: 3,
    opens: false,
    hold: 0.56,
    unit: (w, h) => Math.min(h / 6.9, w / 9.6),
    ball: 0.52,
    jolts: [
      [0.41, 0.12],
      [0.57, 0.2],
      [0.72, 0.14],
    ],
    drop: '17.6 MeV out',
  },
  fission: {
    story: FISSION,
    title: 'Fission',
    lead: 'One overfull drop becomes two tighter ones.',
    left: 94,
    right: 140,
    opens: true,
    hold: 0.67,
    unit: (w, h) => Math.min(h / 20.5, w / 28),
    ball: 0.66,
    jolts: [[0.685, 0.17]],
    drop: '200 MeV out, fixed',
  },
};

const HILL_H = 168;
/** Half the slider's thumb: the hill is inset by it so ball and thumb line up. */
const INSET = 16;
const INK = '#efeaff';
const PUSH = '#33e6f0';

let sprites: { proton: HTMLCanvasElement; neutron: HTMLCanvasElement } | null = null;

function ballSprite(light: string, mid: string, dark: string) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  if (g) {
    const f = g.createRadialGradient(24, 22, 2, 32, 32, 30);
    f.addColorStop(0, light);
    f.addColorStop(0.45, mid);
    f.addColorStop(1, dark);
    g.fillStyle = f;
    g.beginPath();
    g.arc(32, 32, 30, 0, Math.PI * 2);
    g.fill();
  }
  return c;
}

const getSprites = () =>
  (sprites ??= {
    proton: ballSprite('#ffd3e6', '#ff4d9c', '#8d1257'),
    neutron: ballSprite('#ffffff', '#a9b8e6', '#465089'),
  });

const middle = (d: Drop) => (d.body[0].z + d.body[d.body.length - 1].z) / 2;
const widest = (d: Drop) => d.body.reduce((m, s) => Math.max(m, s.r), 0);

function arrow(ctx: CanvasRenderingContext2D, x: number, y: number, len: number, color: string) {
  const d = Math.sign(len);
  if (Math.abs(len) < 9) return;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + len - d * 8, y);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + len, y);
  ctx.lineTo(x + len - d * 11, y - 6);
  ctx.lineTo(x + len - d * 11, y + 6);
  ctx.fill();
}

interface Live {
  t: number;
  v: number;
  mode: 'still' | 'held' | 'free' | 'script';
  script: { arrive: number; to: number; secs: number; done: number } | null;
  /** Ringing of the skins: size and age in seconds. */
  ring: number;
  age: number;
  grab: { x: number; side: -1 | 1 } | null;
  w: number;
  h: number;
  dirty: boolean;
}

export default function DropStage({ kind }: { kind: 'fusion' | 'fission' }) {
  const scene = SCENES[kind];
  const { story } = scene;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const live = useRef<Live>({
    t: 0,
    v: 0,
    mode: 'still',
    script: null,
    ring: 0,
    age: 0,
    grab: null,
    w: 900,
    h: 400,
    dirty: true,
  });
  const freezeRef = useRef(false);
  const [t, setT] = useState(0);
  const [arriving, setArriving] = useState(false);
  const [freeze, setFreeze] = useState(false);
  const [width, setWidth] = useState(900);
  const gid = useId();

  const jolt = (size: number) => {
    live.current.ring = size;
    live.current.age = 0;
  };

  const letGo = useCallback(() => {
    const s = live.current;
    s.grab = null;
    if (freezeRef.current || s.t <= 0 || s.t >= 1) {
      s.mode = 'still';
      return;
    }
    s.mode = 'free';
    // a nudge off the very top, so it never balances there
    s.v = s.t < story.top ? -0.08 : 0.08;
  }, [story]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
    const { proton, neutron } = getSprites();
    let raf = 0;
    let last = performance.now();
    let shown = -1;
    let moment: Moment | null = null;
    let clock = 0;
    let visible = true;

    const size = () => {
      const w = Math.max(240, canvas.clientWidth);
      const h = Math.round(Math.max(290, Math.min(430, w * 0.42)));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      live.current.w = w;
      live.current.h = h;
      live.current.dirty = true;
      setWidth(w);
    };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(canvas);
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
    });
    io.observe(canvas);

    const draw = (s: Live, m: Moment) => {
      const { w, h } = s;
      const u = scene.unit(w, h);
      const swing = calm.matches ? 0 : s.ring * Math.exp(-2.6 * s.age) * Math.cos(15 * s.age);
      ctx.fillStyle = '#0d0820';
      ctx.fillRect(0, 0, w, h);
      const mist = ctx.createRadialGradient(w / 2, h / 2, 20, w / 2, h / 2, w * 0.55);
      mist.addColorStop(0, 'rgba(190, 176, 232, 0.13)');
      mist.addColorStop(1, 'rgba(190, 176, 232, 0)');
      ctx.fillStyle = mist;
      ctx.fillRect(0, 0, w, h);
      if (m.glow > 0) {
        const g = ctx.createRadialGradient(w / 2, h / 2, 6, w / 2, h / 2, h * 0.62);
        g.addColorStop(0, `rgba(255, 46, 143, ${0.62 * m.glow})`);
        g.addColorStop(1, 'rgba(255, 46, 143, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      }

      ctx.save();
      ctx.translate(w / 2, h / 2);

      // outlines first: the nucleons are drawn between two coats of the skin
      const shapes = m.drops.map((d) => {
        const mid = middle(d);
        const amp = swing * (1.15 - 0.55 * d.taut);
        const sz = 1 + amp;
        const sr = 1 / Math.sqrt(1 + amp);
        const ripple = calm.matches ? 0 : 0.03 * (1 - d.taut);
        const path = new Path2D();
        const n = d.body.length - 1;
        const at = (i: number, side: number) => {
          const p = d.body[i];
          const wave = 1 + ripple * Math.sin((i / n) * 9 + clock * 2.6 + side);
          const z = (mid + (p.z - mid) * sz) * u;
          const y = side * p.r * sr * wave * u;
          return [z * Math.cos(d.angle) - y * Math.sin(d.angle), z * Math.sin(d.angle) + y * Math.cos(d.angle)] as const;
        };
        for (let i = 0; i <= n; i++) path.lineTo(...at(i, 1));
        for (let i = n - 1; i > 0; i--) path.lineTo(...at(i, -1));
        path.closePath();
        return {
          d,
          path,
          sz,
          sr,
          cx: mid * Math.cos(d.angle),
          cy: mid * Math.sin(d.angle),
          half: (d.body[n].z - d.body[0].z) / 2,
          r: widest(d),
        };
      });
      for (const { d, path } of shapes) {
        ctx.globalAlpha = d.skin;
        ctx.fillStyle = 'rgba(66, 40, 138, 0.62)';
        ctx.fill(path);
      }

      ctx.globalAlpha = 1;

      const size = scene.ball * u;
      const order = m.nucleons.map((_, k) => k).sort((a, b) => m.nucleons[a].depth - m.nucleons[b].depth);
      const paintBall = (k: number, home: (typeof shapes)[number] | undefined) => {
        const n = m.nucleons[k];
        let { x, y } = n;
        // ride along with the ringing of the drop that holds this one
        if (home) {
          const c = Math.cos(home.d.angle);
          const sn = Math.sin(home.d.angle);
          const z = ((x - home.cx) * c + (y - home.cy) * sn) * home.sz;
          const r = (-(x - home.cx) * sn + (y - home.cy) * c) * home.sr;
          x = home.cx + z * c - r * sn;
          y = home.cy + z * sn + r * c;
        }
        const near = (n.depth + 1) / 2;
        const r = size * (0.78 + 0.22 * near);
        ctx.globalAlpha = 0.3 + 0.65 * near;
        ctx.drawImage(n.proton ? proton : neutron, x * u - r, y * u - r, r * 2, r * 2);
      };
      const homes = m.nucleons.map((n) =>
        shapes.find((q) => Math.hypot(n.x - q.cx, n.y - q.cy) <= Math.max(q.half, q.r) * 1.02)
      );
      for (const shape of shapes) {
        ctx.save();
        // nothing pokes through the skin
        if (shape.d.skin === 1) ctx.clip(shape.path);
        for (const k of order) if (homes[k] === shape) paintBall(k, shape);
        ctx.restore();
      }
      for (const k of order) if (!homes[k]) paintBall(k, undefined);
      ctx.globalAlpha = 1;

      for (const { d, path, cx, cy, r } of shapes) {
        if (d.skin === 0) continue;
        ctx.save();
        ctx.globalAlpha = d.skin;
        ctx.clip(path);
        const R = r * u;
        const gloss = ctx.createRadialGradient(cx * u - R * 0.4, cy * u - R * 0.5, R * 0.1, cx * u, cy * u, R * 1.5);
        gloss.addColorStop(0, 'rgba(255, 255, 255, 0.2)');
        gloss.addColorStop(0.5, 'rgba(150, 120, 235, 0.08)');
        gloss.addColorStop(1, 'rgba(20, 6, 52, 0.55)');
        ctx.fillStyle = gloss;
        ctx.fill(path);
        // light caught inside the upper edge
        const lit = ctx.createLinearGradient(0, cy * u - R, 0, cy * u + R);
        lit.addColorStop(0, 'rgba(255, 255, 255, 0.5)');
        lit.addColorStop(0.45, 'rgba(255, 255, 255, 0.05)');
        lit.addColorStop(1, 'rgba(157, 107, 255, 0.35)');
        ctx.strokeStyle = lit;
        ctx.lineWidth = Math.max(7, R * 0.17);
        ctx.stroke(path);
        ctx.restore();
        // the skin itself: a tightly bound drop has a firmer one
        ctx.strokeStyle = `rgba(239, 234, 255, ${0.5 + 0.45 * d.taut})`;
        ctx.lineWidth = 1 + 1.8 * d.taut;
        ctx.globalAlpha = d.skin;
        ctx.stroke(path);
      }

      // the net push on each side, read off the slope of the hill
      if (s.t > 0.03 && s.t < scene.hold && !s.script?.arrive) {
        const pull = slopeAt(story.hill, s.t);
        const outward = scene.opens ? -pull : pull;
        const ends = m.drops.flatMap((d) => [d.body[0].z, d.body[d.body.length - 1].z]);
        const lo = Math.min(...ends) * u;
        const hi = Math.max(...ends) * u;
        // on a narrow stage the arrows shorten rather than run off the edge
        const space = Math.max(12, w / 2 - Math.max(-lo, hi) - 18);
        const len = Math.sign(outward) * Math.min(58, space, Math.abs(outward) * 30);
        const color = outward > 0 ? PUSH : INK;
        const room = 12 + (len < 0 ? -len : 0);
        arrow(ctx, lo - room, 0, -len, color);
        arrow(ctx, hi + room, 0, len, color);
      }

      ctx.globalAlpha = 1;
      ctx.textAlign = 'center';
      ctx.font = '600 15px "Source Sans 3", sans-serif';
      ctx.fillStyle = INK;
      const incoming = s.script && s.script.arrive > 0;
      for (const { d, cx, cy, r } of shapes) {
        const text = incoming ? 'U-235' : d.label;
        // a bare nucleon has no skin, so its name sits under the ball itself
        const under = scene.ball + (r - scene.ball) * d.skin;
        if (text) ctx.fillText(text, cx * u, Math.min(h / 2 - 10, (cy + under) * u + 24));
      }
      if (incoming && s.script) {
        const edge = -Math.cbrt(234) * u;
        const x = edge + 6 - (w / 2 + edge) * s.script.arrive;
        ctx.drawImage(neutron, x - size, -size, size * 2, size * 2);
        ctx.fillText('n', x, size + 18);
      }
      if (kind === 'fission' && s.t > 0.8) {
        for (const n of m.nucleons.slice(-2)) ctx.fillText('n', n.x * u + size + 9, n.y * u + 5);
      }
      ctx.restore();
    };

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      raf = requestAnimationFrame(frame);
      const s = live.current;
      const was = s.t;
      if (s.mode === 'free') {
        const next = roll(s, story.hill, dt);
        s.t = next.t;
        s.v = next.v;
        if (s.t <= 0 || s.t >= 1) {
          if (s.t <= 0) {
            s.ring = 0.1;
            s.age = 0;
          }
          s.mode = 'still';
        }
      } else if (s.mode === 'script' && s.script) {
        const p = s.script;
        if (p.arrive > 0) {
          p.arrive = Math.max(0, p.arrive - dt / 0.8);
          if (p.arrive === 0) {
            s.ring = 0.06;
            s.age = 0;
            setArriving(false);
          }
        } else {
          p.done = Math.min(1, p.done + dt / p.secs);
          s.t = p.to * p.done;
          if (p.done === 1) {
            s.script = null;
            s.mode = 'free';
            s.v = p.to < story.top ? 0 : 0.12;
          }
        }
        s.dirty = true;
      }
      for (const [at, hard] of scene.jolts) {
        if ((was - at) * (s.t - at) < 0) {
          s.ring = hard;
          s.age = 0;
        }
      }
      s.age += dt;
      clock += dt;
      if (s.t !== was) setT(s.t);
      if (!visible) return;
      if (!moment || s.t !== shown || s.dirty) {
        moment = story.at(s.t, s.w / 2 / scene.unit(s.w, s.h));
        shown = s.t;
      } else if (calm.matches) {
        return;
      }
      s.dirty = false;
      draw(s, moment);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
    };
  }, [scene, story, kind]);

  // --- handling the drops -------------------------------------------------------
  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const s = live.current;
    if (s.t > scene.hold || s.script?.arrive) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
    s.script = null;
    s.mode = 'held';
    s.v = 0;
    s.grab = { x: e.clientX, side: x < s.w / 2 ? -1 : 1 };
    jolt(0.05);
  };

  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const s = live.current;
    if (!s.grab) return;
    const dx = (e.clientX - s.grab.x) / scene.unit(s.w, s.h);
    s.grab.x = e.clientX;
    const all = scene.left + scene.right;
    // the centre of mass stays put, so the lighter side moves further
    const share = s.grab.side < 0 ? scene.right / all : scene.left / all;
    const half = s.w / 2 / scene.unit(s.w, s.h);
    // uphill, the drops give way less and less to the same pull
    const stiff = s.t < story.top ? 1 + 0.7 * Math.max(0, slopeAt(story.hill, s.t)) : 1;
    const want = story.apart(s.t, half) + (dx * s.grab.side) / share / stiff;
    let lo = 0;
    let hi = scene.hold;
    for (let i = 0; i < 18; i++) {
      const m = (lo + hi) / 2;
      if (story.apart(m, half) < want === scene.opens) lo = m;
      else hi = m;
    }
    s.t = (lo + hi) / 2 < 0.001 ? 0 : (lo + hi) / 2;
    setT(s.t);
    // past the top it no longer needs a hand
    if (s.t > story.top + 0.02 && !freezeRef.current) letGo();
  };

  const onUp = () => {
    if (live.current.grab) letGo();
  };

  // --- buttons and the hill -----------------------------------------------------
  const run = (to: number, secs: number, arrive = 0) => {
    const s = live.current;
    s.t = 0;
    s.v = 0;
    s.grab = null;
    s.mode = 'script';
    s.script = { arrive, to, secs, done: 0 };
    s.dirty = true;
    setArriving(arrive > 0);
    setT(0);
  };

  const put = (next: number, held: boolean) => {
    const s = live.current;
    s.script = null;
    setArriving(false);
    s.t = next;
    s.v = 0;
    s.mode = held ? 'held' : 'still';
    s.dirty = true;
    setT(next);
  };
  const onHill = useRef(false);

  const stage = stageAt(story, t);
  const plotX = (at: number) => INSET + at * (width - INSET * 2);
  const plotY = (u: number) => 26 + ((0.5 - u) / 1.6) * (HILL_H - 44);
  const line = Array.from({ length: 121 }, (_, i) => {
    const at = i / 120;
    return `${plotX(at).toFixed(1)},${plotY(height(story.hill, at)).toFixed(1)}`;
  }).join('L');
  const end = plotY(height(story.hill, 1));

  return (
    <section className={css.scene} aria-labelledby={`${gid}t`}>
      <div className={css.head}>
        <h2 id={`${gid}t`}>{scene.title}</h2>
        <p>{scene.lead}</p>
      </div>

      <div className={css.stage}>
        <canvas
          ref={canvasRef}
          className={t <= scene.hold ? css.grab : undefined}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          role="img"
          aria-label={`${scene.title} drawn as liquid drops. Now: ${stage.name}. The slider below moves it.`}
        />

        <div className={css.hill}>
          <svg viewBox={`0 0 ${width} ${HILL_H}`} aria-hidden="true">
            <defs>
              <linearGradient id={`${gid}g`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor="#9d6bff" stopOpacity="0.34" />
                <stop offset="1" stopColor="#9d6bff" stopOpacity="0.03" />
              </linearGradient>
            </defs>
            <path d={`M${line}L${plotX(1)},${HILL_H}L${plotX(0)},${HILL_H}Z`} fill={`url(#${gid}g)`} />
            <line className={css.level} x1={plotX(0)} x2={plotX(1)} y1={plotY(0)} y2={plotY(0)} />
            <path className={css.slope} d={`M${line}`} />
            <line className={css.out} x1={plotX(1) - 2} x2={plotX(1) - 2} y1={plotY(0)} y2={end - 7} />
            <polygon
              className={css.outHead}
              points={`${plotX(1) - 2},${end} ${plotX(1) - 8},${end - 11} ${plotX(1) + 4},${end - 11}`}
            />
            <text className={css.outText} x={plotX(1) - 14} y={plotY(0) - 30} textAnchor="end">
              {scene.drop}
            </text>
            <text className={css.note} x={plotX(0)} y={HILL_H - 12}>
              Energy, sketched, not to scale
            </text>
            <circle className={css.ball} cx={plotX(t)} cy={plotY(height(story.hill, t)) - 10} r="10" />
          </svg>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={t}
            aria-label={`${scene.title}, start to finish`}
            aria-valuetext={stage.name}
            onPointerDown={() => {
              onHill.current = true;
            }}
            onPointerUp={() => {
              onHill.current = false;
              if (live.current.mode === 'held') letGo();
            }}
            onPointerCancel={() => {
              onHill.current = false;
              if (live.current.mode === 'held') letGo();
            }}
            onChange={(e) => put(Number(e.target.value), onHill.current)}
          />
        </div>
      </div>

      <div className={css.foot}>
        <div className={css.say} aria-live="polite">
          <h3>{arriving ? 'A neutron arrives' : stage.name}</h3>
          <p>{arriving ? 'It has no charge, so nothing pushes it away. Even a slow one gets in.' : stage.say}</p>
        </div>
        <div className={css.controls}>
          {kind === 'fusion' ? (
            <>
              <button type="button" className="btn btn-primary" onClick={() => run(story.top + 0.03, 1.2)}>
                Push them together
              </button>
              <button type="button" className="btn" onClick={() => run(0.27, 0.9)}>
                Push too gently
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-primary" onClick={() => run(story.top + 0.03, 1.4, 1)}>
              Send in a neutron
            </button>
          )}
          <button type="button" className="btn" onClick={() => put(0, false)}>
            Start over
          </button>
          <label className={css.freeze}>
            <input
              type="checkbox"
              checked={freeze}
              onChange={(e) => {
                freezeRef.current = e.target.checked;
                setFreeze(e.target.checked);
              }}
            />
            stay where I let go
          </label>
        </div>
      </div>
    </section>
  );
}
