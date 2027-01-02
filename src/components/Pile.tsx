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
import type { CellType, Neutron, PileState, PilePreset } from '../lib/pileLogic.ts';

type Tool = 'erase' | 'fuel' | 'water' | 'rod';

/** Generations kept in the k chart, and the k at the top of it. */
const K_SHOWN = 12;
const K_TOP = 2;

const TOOLS: Array<{ id: Tool; label: string }> = [
  { id: 'erase', label: 'Empty' },
  { id: 'fuel', label: 'U-235 fuel' },
  { id: 'water', label: 'Water moderator' },
  { id: 'rod', label: 'Control rod' },
];

/** Most neutrons drawn as separate balls in one cell; past that, a count. */
const MAX_DRAWN = 5;

/** A stable, scattered spot in the cell for each neutron. */
function spot(n: Neutron) {
  return { left: `${16 + ((n.id * 37) % 68)}%`, top: `${16 + ((n.id * 53) % 68)}%` };
}

function CellArt({ cell }: { cell: CellType }) {
  if (cell === 'fuel') return <span className="art art-fuel">U</span>;
  if (cell === 'water') {
    return (
      <svg className="art art-water" viewBox="0 0 48 48" aria-hidden="true">
        {[15, 24, 33].map((yy) => (
          <path key={yy} d={`M8 ${yy}q4-5 8 0t8 0 8 0 8 0`} />
        ))}
      </svg>
    );
  }
  if (cell === 'rod') return <span className="art art-rod" />;
  return null;
}

export default function Pile() {
  const [state, setState] = useState<PileState>(() => {
    const s = emptyState();
    return { ...s, cells: layoutToCells(PRESETS[2].rows) };
  });
  const [tool, setTool] = useState<Tool>('fuel');
  const [kHistory, setKHistory] = useState<number[]>([]);
  const [banner, setBanner] = useState(false);
  /** Cells that fissioned in the last generation; `gen` restarts the flash. */
  const [burst, setBurst] = useState<{ gen: number; cells: number[] }>({ gen: 0, cells: [] });

  const applyPreset = (preset: PilePreset) => {
    const s = emptyState();
    setState({ ...s, cells: layoutToCells(preset.rows) });
    setBurst({ gen: 0, cells: [] });
    setKHistory([]);
    setBanner(false);
  };

  const startPulseNow = useCallback(() => {
    setState((s) => startPulse(s));
    setKHistory([]);
    setBanner(false);
  }, []);

  const runGeneration = useCallback(() => {
    if (state.neutrons.length === 0) return;
    const split = state.neutrons
      .filter((n) => n.thermal && state.cells[n.r * GRID + n.c] === 'fuel')
      .map((n) => n.r * GRID + n.c);
    const res = oneGeneration(state);
    setState(res.state);
    setBurst({ gen: res.state.generation, cells: [...new Set(split)] });
    setKHistory((h) => [...h, res.k].slice(-K_SHOWN));
    setBanner(res.k > 1.5);
  }, [state]);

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
                  <CellArt cell={cell} />
                  {burst.cells.includes(i) && <span key={burst.gen} className="fission-flash" />}
                  {here.slice(0, MAX_DRAWN).map((n) => (
                    <span
                      key={n.id}
                      className={`dot neutron ${n.thermal ? 'dot-thermal' : 'dot-fast'}`}
                      style={spot(n)}
                    />
                  ))}
                  {here.length > MAX_DRAWN && <span className="neutron-count">{here.length}</span>}
                </button>
              );
            })}
          </div>
          <p className="legend">
            <span className="legend-item"><span className="dot dot-thermal" /> slow (thermal) neutron</span>
            <span className="legend-item"><span className="dot dot-fast" /> fast neutron</span>
            <span className="legend-item"><span className="swatch cell-fuel" /> fuel</span>
            <span className="legend-item"><span className="swatch cell-water" /> water</span>
            <span className="legend-item"><span className="swatch cell-rod" /> rod</span>
          </p>
        </div>

        <div className="pile-side">
          <div className="control">
            <span className="control-title">Paint cells with</span>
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
            <button type="button" className={`btn${state.neutrons.length > 0 ? ' btn-primary' : ''}`} onClick={runGeneration} disabled={state.neutrons.length === 0}>
              Run one generation
            </button>
            <button type="button" className={`btn${state.neutrons.length === 0 ? ' btn-primary' : ''}`} onClick={startPulseNow}>
              Start pulse (4 neutrons)
            </button>
          </div>

          <div className="panel">
            <h3 className="panel-title">Multiplication factor k</h3>
            {lastK !== null && (
              <p className="k-now">
                k = <strong>{lastK.toFixed(2)}</strong>
              </p>
            )}
            <div className="k-history">
              {kHistory.length === 0 && <span className="muted">Start a pulse, then run a generation.</span>}
              {kHistory.length > 0 && <span className="k-steady">k = 1</span>}
              {kHistory.map((k, i) => (
                <span key={i} className={`k-bar${k > 1.5 ? ' k-hot' : k < 1 ? ' k-cold' : ''}`}>
                  <i style={{ height: `${Math.max(2, Math.min(1, k / K_TOP) * 100)}px` }} />
                  <b>{k.toFixed(1)}</b>
                </span>
              ))}
            </div>
            <p className="split-line">Session total: {Math.round(state.totalMeV)} MeV</p>
          </div>

          {banner && (
            <p className="runaway-banner" role="alert">
              Put rods in. This is a pile running away, not a weapon.
            </p>
          )}

          <div className="panel">
            <h3 className="panel-title">Layouts to try</h3>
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
