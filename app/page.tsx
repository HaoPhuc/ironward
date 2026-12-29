'use client';

// Ironward — one page, three modes. The look is the thing being taught: a
// fusion plasma is the page's field, its magenta core and cyan halo are the
// same two temperatures the game scores (energy out / energy in).

import { useEffect, useRef, useState } from 'react';
import Bench from '../src/components/Bench.tsx';
import Plasma from '../src/components/Plasma.tsx';
import Pile from '../src/components/Pile.tsx';

type Tab = 'bench' | 'plasma' | 'pile';

const MODES: Array<{ id: Tab; label: string; title: string; blurb: string }> = [
  {
    id: 'bench',
    label: 'Bench',
    title: 'The observation chamber',
    blurb:
      'Drag a nucleus back and let go. Charged shots bend away from the target — that bend is the Coulomb barrier. A hit prints its Q-value: positive means the collision paid energy out.',
  },
  {
    id: 'plasma',
    label: 'Plasma',
    title: 'Why the plasma has to be hot',
    blurb:
      'Reactivity, bremsstrahlung and confinement time weighed against each other. A shape-of-the-lesson sketch, not a tokamak design code.',
  },
  {
    id: 'pile',
    label: 'Pile',
    title: 'The pile',
    blurb:
      'A 6 × 6 schematic classroom pile — not a reactor design tool. Control rods eat neutrons, water slows them, thermal neutrons split U-235, and k says whether it dies out, sits steady or runs away.',
  },
];

// Fixed positions for the spark field in the hero, so the layout never shifts.
const SPARKS = [
  { x: 46, y: 14, s: 10, d: 0 },
  { x: 74, y: 8, s: 7, d: 1.4 },
  { x: 88, y: 34, s: 12, d: 2.6 },
  { x: 60, y: 44, s: 6, d: 0.8 },
  { x: 36, y: 66, s: 9, d: 3.4 },
  { x: 70, y: 72, s: 6, d: 2 },
  { x: 52, y: 84, s: 8, d: 4.1 },
  { x: 92, y: 62, s: 6, d: 1.1 },
  { x: 30, y: 30, s: 6, d: 2.2 },
  { x: 82, y: 88, s: 7, d: 0.4 },
  { x: 40, y: 47, s: 6, d: 3.8 },
  { x: 66, y: 26, s: 6, d: 4.6 },
  { x: 24, y: 78, s: 6, d: 1.8 },
  { x: 96, y: 16, s: 6, d: 3 },
];

export default function Home() {
  const [tab, setTab] = useState<Tab>('bench');
  const workRef = useRef<HTMLElement | null>(null);

  const active = MODES.find((m) => m.id === tab) ?? MODES[0];

  const pick = (id: Tab, scroll: boolean) => {
    setTab(id);
    if (scroll) {
      window.requestAnimationFrame(() => {
        workRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  };

  // Section entrances. The markup is visible without script; the effect only
  // arms the move once it knows it can finish it (never on reduced motion).
  useEffect(() => {
    const root = workRef.current;
    if (!root) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (!('IntersectionObserver' in window)) return;
    const targets = Array.from(root.querySelectorAll<HTMLElement>('[data-reveal]'));
    if (!targets.length) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add('is-visible');
          io.unobserve(entry.target);
        }
      },
      { rootMargin: '0px 0px -10% 0px', threshold: 0.06 }
    );
    for (const el of targets) {
      el.classList.add('is-armed');
      io.observe(el);
    }
    return () => io.disconnect();
  }, [tab]);

  return (
    <div className="console">
      <div className="field" aria-hidden="true">
        <span className="field-blob field-a" />
        <span className="field-blob field-b" />
        <span className="field-blob field-c" />
      </div>

      <header className="topbar">
        <a className="brand" href="#top">
          <span className="brand-dot" aria-hidden="true" />
          <span className="brand-name">Ironward</span>
        </a>
        <nav className="modes" aria-label="Modes">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`mode${tab === m.id ? ' mode-on' : ''}`}
              onClick={() => pick(m.id, false)}
              aria-pressed={tab === m.id}
            >
              {m.label}
            </button>
          ))}
        </nav>
      </header>

      <section className="hero" id="top">
        <div className="hero-copy">
          <h1 className="hero-title">Ironward</h1>
          <p className="hero-lede">
            Energy is released when nuclei move toward iron. Fire a nucleus at a target and see
            whether the collision pays energy out or takes it in.
          </p>
          <div className="hero-actions">
            <button type="button" className="btn btn-plasma" onClick={() => pick('bench', true)}>
              Open the chamber
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => pick('plasma', true)}>
              Why the plasma has to be hot
            </button>
          </div>
        </div>

        <div className="hero-plasma" aria-hidden="true">
          <div className="orb">
            <span className="orb-halo" />
            <span className="orb-teal" />
            <span className="orb-core" />
            <span className="orb-void" />
            <span className="orb-ember" />
            <span className="orb-bead" />
          </div>
          {SPARKS.map((s) => (
            <span
              key={`${s.x}-${s.y}`}
              className="spark"
              style={
                {
                  left: `${s.x}%`,
                  top: `${s.y}%`,
                  '--s': `${s.s}px`,
                  animationDelay: `${s.d}s`,
                } as React.CSSProperties
              }
            />
          ))}
        </div>
      </section>

      <main className="work" id="work" ref={workRef}>
        <div className="work-head" data-reveal>
          <h2 className="work-title">{active.title}</h2>
          <p className="work-blurb">{active.blurb}</p>
        </div>

        <div className="work-body">
          {tab === 'bench' && <Bench />}
          {tab === 'plasma' && <Plasma />}
          {tab === 'pile' && <Pile />}
        </div>
      </main>

      <footer className="footer">
        <p className="footer-word">Ironward</p>
        <div className="footer-end">
          <p>
            Classroom model. Q-values for the light reactions come from the binding-energy table.
            Fission is a fixed 200 MeV schematic. The plasma page is a shape-of-the-lesson sketch,
            not an engineering code.
          </p>
          <a className="footer-top" href="#top">
            Back to the top
          </a>
        </div>
      </footer>
    </div>
  );
}
