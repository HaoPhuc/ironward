'use client';

// A picture of the sliders, not a simulation. Hotter plasma moves faster and
// glows whiter, denser plasma is squeezed smaller, short confinement lets more
// particles reach the wall, and fusion flashes follow the same reactivity
// shape the power balance uses.

import { useEffect, useRef } from 'react';

export interface VesselState {
  /** keV */
  T: number;
  /** per m³ */
  n: number;
  /** s */
  tau: number;
  /** reactivity shape, 0..1 */
  R: number;
  /** does this fuel's main reaction throw a neutron? */
  neutrons: boolean;
}

interface Particle {
  a: number;
  r: number;
  w: number;
  leak: number;
  hot: boolean;
}

interface Flash {
  x: number;
  y: number;
  life: number;
  dir: number;
}

const HEIGHT = 230;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export default function PlasmaVessel(props: VesselState) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const live = useRef<VesselState>(props);

  useEffect(() => {
    live.current = props;
  }, [props]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    let W = 600;
    const fit = () => {
      W = Math.max(240, canvas.clientWidth);
      canvas.width = W * dpr;
      canvas.height = HEIGHT * dpr;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(canvas);

    const parts: Particle[] = Array.from({ length: 150 }, (_, i) => ({
      a: Math.random() * Math.PI * 2,
      r: Math.sqrt(Math.random()),
      w: 0.6 + Math.random() * 0.8,
      leak: 0,
      hot: i % 2 === 0,
    }));
    let flashes: Flash[] = [];
    let raf = 0;
    let last = performance.now();
    let time = 0;

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000) * (calm.matches ? 0.15 : 1);
      last = now;
      time += dt;
      const { T, n, tau, R, neutrons } = live.current;
      const heat = clamp01(Math.log10(T) / 2); // 1 → 100 keV
      const dense = clamp01((Math.log10(n) - 19) / 13); // 1e19 → 1e32
      const held = clamp01((Math.log10(tau) + 10) / 10.7); // 1e-10 → 5 s

      const cx = W / 2;
      const cy = HEIGHT / 2;
      const vx = Math.min(W * 0.44, 300);
      const vy = HEIGHT * 0.41;
      // squeezing: the same fuel in an ever smaller ball
      const rx = vx * (0.86 - 0.68 * dense);
      const ry = vy * (0.84 - 0.54 * dense);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, W, HEIGHT);

      // vessel wall
      ctx.beginPath();
      ctx.ellipse(cx, cy, vx, vy, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(6, 2, 18, 0.75)';
      ctx.fill();
      ctx.lineWidth = 7;
      ctx.strokeStyle = 'rgba(126, 132, 168, 0.3)';
      ctx.stroke();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(206, 190, 255, 0.55)';
      ctx.stroke();

      // the glow: violet when cold, magenta when hot, white at the heart
      ctx.globalCompositeOperation = 'lighter';
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(rx * 1.16, ry * 1.16);
      const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      const red = Math.round(120 + 135 * heat);
      const green = Math.round(60 + 40 * heat);
      const blue = Math.round(255 - 95 * heat);
      const lum = 0.22 + 0.5 * heat;
      glow.addColorStop(0, `rgba(255, ${Math.round(150 + 100 * heat)}, 255, ${lum * (0.5 + 0.5 * heat)})`);
      glow.addColorStop(0.35, `rgba(${red}, ${green}, ${blue}, ${lum * 0.75})`);
      glow.addColorStop(1, `rgba(${red}, ${green}, ${blue}, 0)`);
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // particles circling the axis; leakers drift out to the wall
      const spin = 0.35 + 3.4 * Math.sqrt(T / 100);
      const leakRate = 0.02 + 0.5 * (1 - held);
      for (const p of parts) {
        p.a += spin * p.w * dt * (1.3 - 0.5 * p.r);
        if (p.leak === 0 && Math.random() < leakRate * dt) p.leak = 0.001;
        if (p.leak > 0) {
          p.leak += dt * (0.5 + 0.8 * heat);
          if (p.leak >= 1) {
            p.leak = 0;
            p.r = Math.sqrt(Math.random()) * 0.6;
          }
        }
        const wob = 0.03 * Math.sin(time * 5 * p.w + p.a * 3);
        const inX = Math.cos(p.a) * (p.r + wob) * rx;
        const inY = Math.sin(p.a) * (p.r + wob) * ry;
        const x = cx + inX + (Math.cos(p.a) * vx - inX) * p.leak;
        const y = cy + inY + (Math.sin(p.a) * vy - inY) * p.leak;
        ctx.globalAlpha = p.leak > 0 ? 0.75 * (1 - p.leak * 0.6) : 0.85;
        ctx.fillStyle = p.leak > 0 ? '#9aa2c4' : p.hot ? '#ff9ac6' : '#a9d9ff';
        ctx.beginPath();
        ctx.arc(x, y, 1.9 - 0.5 * dense, 0, Math.PI * 2);
        ctx.fill();
      }

      // fusion events, with the neutron leaving straight through the wall
      if (Math.random() < R * 9 * dt) {
        const a = Math.random() * Math.PI * 2;
        const r = Math.random() * 0.6;
        flashes.push({
          x: cx + Math.cos(a) * r * rx,
          y: cy + Math.sin(a) * r * ry,
          life: 1,
          dir: Math.random() * Math.PI * 2,
        });
      }
      for (const f of flashes) {
        f.life -= dt * 1.3;
        const t = 1 - f.life;
        ctx.globalAlpha = Math.max(0, f.life) ** 2;
        const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, 9 + 16 * t);
        g.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
        g.addColorStop(0.3, 'rgba(255, 179, 92, 0.6)');
        g.addColorStop(1, 'rgba(255, 46, 143, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(f.x, f.y, 9 + 16 * t, 0, Math.PI * 2);
        ctx.fill();
        if (neutrons) {
          const d = 420 * t;
          ctx.globalAlpha = Math.max(0, f.life);
          ctx.strokeStyle = '#5ce8ff';
          ctx.lineWidth = 1.8;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(f.x + Math.cos(f.dir) * Math.max(0, d - 26), f.y + Math.sin(f.dir) * Math.max(0, d - 26));
          ctx.lineTo(f.x + Math.cos(f.dir) * d, f.y + Math.sin(f.dir) * d);
          ctx.stroke();
        }
      }
      flashes = flashes.filter((f) => f.life > 0);

      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  return (
    <figure className="vessel">
      <canvas
        ref={canvasRef}
        className="vessel-canvas"
        style={{ height: HEIGHT }}
        role="img"
        aria-label="Sketch of the plasma. Particles move faster as temperature rises, crowd together as density rises, and reach the wall sooner when confinement is short. Flashes are fusion events."
      />
      <figcaption>
        Sketch of your settings. Faster means hotter, tighter means denser, grey ones are leaking to
        the wall. Each flash is a fusion{props.neutrons ? ', and the blue streak is its neutron leaving' : ''}.
      </figcaption>
    </figure>
  );
}
