'use client';

import { useState } from 'react';
import Bench from '../src/components/Bench.tsx';
import Plasma from '../src/components/Plasma.tsx';
import Pile from '../src/components/Pile.tsx';

type Tab = 'bench' | 'plasma' | 'pile';

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'bench', label: 'Bench' },
  { id: 'plasma', label: 'Plasma' },
  { id: 'pile', label: 'Pile' },
];

export default function Home() {
  const [tab, setTab] = useState<Tab>('bench');

  return (
    <div className="page">
      <header className="topbar">
        <div className="wordmark-block">
          <span className="wordmark">Ironward</span>
          <span className="tagline">Energy is released when nuclei move toward iron.</span>
        </div>
        <nav className="tabs" aria-label="modes">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`tab${tab === t.id ? ' tab-active' : ''}`}
              onClick={() => setTab(t.id)}
              aria-pressed={tab === t.id}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="main">
        {tab === 'bench' && <Bench />}
        {tab === 'plasma' && <Plasma />}
        {tab === 'pile' && <Pile />}
      </main>

      <footer className="footer">
        <p>
          Classroom model. Q-values for the light reactions come from the binding-energy table.
          Fission is a fixed 200 MeV schematic. The plasma page is a shape-of-the-lesson sketch,
          not an engineering code.
        </p>
      </footer>
    </div>
  );
}
