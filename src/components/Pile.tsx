'use client';

// Pile mode: a schematic classroom pile, not a reactor design tool.
// 6x6 grid; every neutron acts once per generation; rules are local and
// visible. Physics lives in src/lib/pileLogic.ts (tuning note at the top).

import { useCallback, useState } from 'react';
import {
  GRID,
  PRESETS,
  emptyState,
  layoutToCells,
  oneGeneration,
  startPulse,
} from '../lib/pileLogic.ts';
import type { CellType, PileState, PilePreset } from '../lib/pileLogic.ts';

type Tool = 'erase' | 'fuel' | 'water' | 'rod';

const TOOLS: Array<{ id: Tool; label: string }> = [
  { id: 'erase', label: 'empty' },
  { id: 'fuel', label: 'U-235 fuel' },
  { id: 'water', label: 'water moderator' },
  { id: 'rod', label: 'control rod' },
];

const CELL_GLYPH: Record<CellType, string> = {
  empty: '',
  fuel: 'U',
  water: '~',
  rod: '█',
};

export default function Pile() {
  const [state, setState] = useState<PileState>(() => {
    const s = emptyState();
    return { ...s, cells: layoutToCells(PRESETS[2].rows) };
  });
  const [tool, setTool] = useState<Tool>('fuel');
  const [kHistory, setKHistory] = useState<number[]>([]);
  const [banner, setBanner] = useState(false);

  const applyPreset = (preset: PilePreset) => {
    const s = emptyState();
    setState({ ...s, cells: layoutToCells(preset.rows) });
    setKHistory([]);
    setBanner(false);
  };

  const startPulseNow = useCallback(() => {
    setState((s) => startPulse(s));
    setKHistory([]);
    setBanner(false);
  }, []);

  const runGeneration = useCallback(() => {
    setState((s) => {
      const res = oneGeneration(s);
      setKHistory((h) => [...h, res.k].slice(-8));
      setBanner(res.k > 1.5);
      return res.state;
    });
  }, []);

  const paintCell = (idx: number) => {
    setState((s) => {
      const cells = [...s.cells];
      cells[idx] = tool === 'erase' ? 'empty' : tool;
      return { ...s, cells };
    });
  };

  const lastK = kHistory.length > 0 ? kHistory[kHistory.length - 1] : null;

  return (
    <section className="pile">
      <p className="skew-label">schematic classroom pile — not a reactor design tool</p>

      <div className="pile-grid-wrap">
        <div>
          <div className="pile-grid" role="grid" aria-label="6 by 6 pile grid">
            {state.cells.map((cell, i) => {
              const here = state.neutrons.filter((n) => n.r * GRID + n.c === i);
              return (
                <button
                  key={i}
                  type="button"
                  role="gridcell"
                  className={`cell cell-${cell}`}
                  onClick={() => paintCell(i)}
                  aria-label={`row ${Math.floor(i / GRID) + 1} column ${(i % GRID) + 1}: ${cell}${
                    here.length ? `, ${here.length} neutron${here.length > 1 ? 's' : ''}` : ''
                  }`}
                >
                  <span className="cell-glyph">{CELL_GLYPH[cell]}</span>
                  {here.length > 0 && (
                    <span
                      className={`neutron-dots n-${here[0].thermal ? 'thermal' : 'fast'}`}
                      title={here[0].thermal ? 'thermal' : 'fast'}
                    >
                      {here.length > 1 ? here.length : '•'}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <p className="legend">
            <span className="legend-item"><span className="dot dot-thermal" /> thermal neutron</span>
            <span className="legend-item"><span className="dot dot-fast" /> fast neutron</span>
            <span className="legend-item"><span className="glyph-sample">U</span> fuel</span>
            <span className="legend-item"><span className="glyph-sample">~</span> water</span>
            <span className="legend-item"><span className="glyph-sample">█</span> rod</span>
          </p>
        </div>

        <div className="pile-side">
          <div className="control">
            <span className="control-title">tools</span>
            <div className="chip-row">
              {TOOLS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`chip${tool === t.id ? ' chip-active' : ''}`}
                  onClick={() => setTool(t.id)}
                  aria-pressed={tool === t.id}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="pile-actions">
            <button type="button" className="btn btn-primary" onClick={runGeneration}>
              one generation
            </button>
            <button type="button" className="btn" onClick={startPulseNow}>
              start pulse (4 neutrons)
            </button>
          </div>

          <div className="panel">
            <h3 className="panel-title">k for the last generations</h3>
            {lastK !== null && (
              <p className="k-now">
                k = <strong>{lastK.toFixed(2)}</strong>
              </p>
            )}
            <div className="k-history">
              {kHistory.length === 0 && <span className="muted">no generations yet</span>}
              {kHistory.map((k, i) => (
                <span key={i} className={`k-chip${k > 1.5 ? ' k-hot' : k < 1 ? ' k-cold' : ''}`}>
                  {k.toFixed(2)}
                </span>
              ))}
            </div>
            <p className="split-line">session total: {Math.round(state.totalMeV)} MeV</p>
          </div>

          {banner && (
            <p className="runaway-banner" role="alert">
              Put rods in. This is a pile running away, not a weapon.
            </p>
          )}

          <div className="panel">
            <h3 className="panel-title">presets</h3>
            {PRESETS.map((p) => (
              <button key={p.label} type="button" className="btn btn-preset" onClick={() => applyPreset(p)}>
                {p.label} <span className="preset-blurb">({p.blurb})</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      <p className="pile-copy">
        k &lt; 1 dies out. k = 1 is steady. k &gt; 1 runs away. Rods eat neutrons. Water slows them
        so U-235 can fission.
      </p>
    </section>
  );
}
