'use client';

// Plasma mode: a dashboard that answers "why can't you just keep flicking cold
// deuterons?" This is a shape-of-the-lesson sketch, NOT a tokamak design code:
// the reactivity curves only carry the shape of the lesson.

import { useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import PlasmaVessel from './PlasmaVessel.tsx';

type Fuel = 'DT' | 'DD' | 'DHe3' | 'pB11';

const FUELS: Array<{ id: Fuel; label: string }> = [
  { id: 'DT', label: 'D–T' },
  { id: 'DD', label: 'D–D' },
  { id: 'DHe3', label: 'D–He3' },
  { id: 'pB11', label: 'p–B11' },
];

// --- reactivity shape (0..1), labelled "shape only" in the UI ---------------
function reactivity(fuel: Fuel, T: number): number {
  const ramp = (t: number, lo: number, span: number, hi: number) =>
    hi * Math.pow(Math.max(0, Math.min(1, (t - lo) / span)), 1.5);
  switch (fuel) {
    case 'DT':
      // near 0 below 2 keV, rises fast, strong 8–30 keV
      return ramp(T, 2, 6, 1);
    case 'DD':
      // weak below 15 keV, modest by 40–80
      return ramp(T, 10, 30, 0.25);
    case 'DHe3':
      // weak below 25 keV, useful only at high T
      return ramp(T, 22, 38, 0.55);
    case 'pB11':
      // negligible below 60 keV
      return ramp(T, 60, 40, 0.45);
  }
}

const KEV_J = 1.602e-16; // J per keV
const C_FUS = 7.8e-35; // W·m³, DT-shaped proportionality (shape only)
const C_BREM = 5.35e-37; // W·m³/√keV

// 2 significant figures, no fake precision.
function sig2(x: number): string {
  if (x === 0) return '0';
  const exp = Math.floor(Math.log10(Math.abs(x)));
  const mant = x / Math.pow(10, exp);
  const m = mant.toFixed(1);
  if (exp >= -1 && exp <= 2) {
    return x.toPrecision(2);
  }
  const sup = String(exp).replace(/[-\d]/g, (ch) => (ch === '-' ? '⁻' : '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(ch)]));
  return `${m}×10${sup}`;
}

function logSliderToValue(pos: number, min: number, max: number): number {
  return min * Math.pow(max / min, pos);
}
function valueToLogSlider(v: number, min: number, max: number): number {
  return Math.log(v / min) / Math.log(max / min);
}

/** How far the lit part of a slider track runs. */
const fillTo = (pos: number) => ({ '--fill': `${pos * 100}%` }) as CSSProperties;

export default function Plasma() {
  const [fuel, setFuel] = useState<Fuel>('DT');
  const [tPos, setTPos] = useState(valueToLogSlider(15, 1, 100));
  const [nPos, setNPos] = useState(valueToLogSlider(1e20, 1e19, 1e32));
  const [tauPos, setTauPos] = useState(valueToLogSlider(2, 1e-10, 5));
  const [dirty, setDirty] = useState(false);
  const [heaterFrac, setHeaterFrac] = useState(0);

  const T = logSliderToValue(tPos, 1, 100); // keV
  const n = logSliderToValue(nPos, 1e19, 1e32); // per m^3
  const tau = logSliderToValue(tauPos, 1e-10, 5); // s
  const zeff = dirty ? 4 : 1.2;

  const calc = useMemo(() => {
    const R = reactivity(fuel, T);
    const pFus = C_FUS * R * n * n; // W/m^3
    const pBrem = C_BREM * n * n * Math.sqrt(T) * zeff * zeff; // W/m^3
    const pLeak = (3 * n * T * KEV_J) / tau; // W/m^3
    const loss = pBrem + pLeak;
    const heater = heaterFrac * loss;
    const qPlasma = pFus / Math.max(heater, 1e-30);
    const triple = n * tau * T; // keV·s/m^3
    return { R, pFus, pBrem, pLeak, loss, heater, qPlasma, triple };
  }, [fuel, T, n, tau, zeff, heaterFrac]);

  const selfSustaining = calc.pFus >= calc.loss;
  const inIgnitionBand = calc.triple >= 1e21;

  const conclusion = useMemo(() => {
    const fuelLabel = FUELS.find((f) => f.id === fuel)!.label;
    if (calc.R < 0.02) {
      return `At ${T.toFixed(0)} keV a ${fuelLabel} plasma barely reacts — the reactivity is near zero, so almost no fusion power comes out no matter how dense or confined it is.`;
    }
    if (selfSustaining) {
      return `At ${T.toFixed(0)} keV the ${fuelLabel} plasma makes ${sig2(calc.pFus)} W/m³ of fusion power against ${sig2(calc.loss)} W/m³ of losses, so the alpha heating can carry it and no heater is needed.`;
    }
    return `At ${T.toFixed(0)} keV the ${fuelLabel} plasma makes ${sig2(calc.pFus)} W/m³ of fusion power but loses ${sig2(calc.loss)} W/m³, so a heater is doing part of the work and Q_plasma stays below what the fuel alone delivers.`;
  }, [fuel, T, calc, selfSustaining]);

  const powers = [
    { label: 'Fusion', value: calc.pFus, cls: 'bar-fus' },
    { label: 'Bremsstrahlung', value: calc.pBrem, cls: 'bar-brem' },
    { label: 'Leak (transport)', value: calc.pLeak, cls: 'bar-leak' },
    { label: 'Heater', value: calc.heater, cls: 'bar-heat' },
  ];
  const maxP = Math.max(...powers.map((p) => p.value), 1e-30);

  return (
    <section className="plasma">
      <div className="plasma-grid">
        <div className="plasma-controls">
          <fieldset className="control">
            <legend>Fuel</legend>
            <div className="chip-row">
              {FUELS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`chip${fuel === f.id ? ' chip-active' : ''}`}
                  onClick={() => setFuel(f.id)}
                  aria-pressed={fuel === f.id}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </fieldset>

          <div className="control">
            <label htmlFor="t-slider">
              Temperature <strong>{T < 10 ? T.toFixed(1) : T.toFixed(0)} keV</strong>
            </label>
            <input
              id="t-slider"
              type="range"
              min={0}
              max={1}
              step={0.001}
              value={tPos}
              style={fillTo(tPos)}
              onChange={(e) => setTPos(Number(e.target.value))}
            />
          </div>

          <div className="control">
            <label htmlFor="n-slider">
              Density <strong>{sig2(n)} per m³</strong>
            </label>
            <input
              id="n-slider"
              type="range"
              min={0}
              max={1}
              step={0.001}
              value={nPos}
              style={fillTo(nPos)}
              onChange={(e) => setNPos(Number(e.target.value))}
            />
            <div className="slider-ends">
              <span>magnetic bottle</span>
              <span>pellet squeeze</span>
            </div>
          </div>

          <div className="control">
            <label htmlFor="tau-slider">
              Confinement time <strong>{sig2(tau)} s</strong>
            </label>
            <input
              id="tau-slider"
              type="range"
              min={0}
              max={1}
              step={0.001}
              value={tauPos}
              style={fillTo(tauPos)}
              onChange={(e) => setTauPos(Number(e.target.value))}
            />
          </div>

          <div className="control">
            <label htmlFor="impurity">Impurities</label>
            <button
              id="impurity"
              type="button"
              className={`chip${dirty ? ' chip-active' : ''}`}
              onClick={() => setDirty(!dirty)}
              aria-pressed={dirty}
            >
              {dirty ? 'dirty (Zeff = 4)' : 'clean (Zeff = 1.2)'}
            </button>
          </div>

          <div className="control">
            <label htmlFor="heater">
              Heater (up to the current losses) <strong>{sig2(calc.heater)} W/m³</strong>
            </label>
            <input
              id="heater"
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={heaterFrac}
              style={fillTo(heaterFrac)}
              onChange={(e) => setHeaterFrac(Number(e.target.value))}
            />
          </div>
        </div>

        <div className="plasma-board">
          <PlasmaVessel
            T={T}
            n={n}
            tau={tau}
            R={calc.R}
            neutrons={fuel === 'DT' || fuel === 'DD'}
          />
          <div className="panel">
            <h3 className="panel-title">Power balance (W/m³)</h3>
            <div className="bars">
              {powers.map((p) => (
                <div key={p.label} className="bar-row">
                  <span className="bar-label">{p.label}</span>
                  <div className="bar-track">
                    <div
                      className={`bar-fill ${p.cls}`}
                      style={{ width: `${Math.max(0.5, (p.value / maxP) * 100)}%` }}
                    />
                  </div>
                  <span className="bar-value">{sig2(p.value)}</span>
                </div>
              ))}
            </div>
            <div className="q-box">
              <span className="q-box-label">Q plasma = P fusion / heater</span>
              <span className="q-box-value">
                {calc.heater <= 1e-30 * 2 && calc.pFus > 0
                  ? '∞ — fusion alone covers the losses'
                  : sig2(calc.qPlasma)}
              </span>
            </div>
            <p className={selfSustaining ? 'status status-ok' : 'status'}>
              {selfSustaining
                ? 'Self-sustaining: fusion power ≥ losses.'
                : 'Not self-sustaining: losses beat fusion power.'}
            </p>
          </div>

          <div className="panel">
            <h3 className="panel-title">Triple product n·τ·T</h3>
            <p className="triple-value">
              {sig2(calc.triple)} keV·s/m³{' '}
              <span className={inIgnitionBand ? 'band-hit' : 'band-miss'}>
                {inIgnitionBand ? '· in the band' : '· below the band'}
              </span>
            </p>
            <div className="band-track" aria-hidden="true">
              <span
                className="band-marker"
                style={{
                  left: `${Math.max(0, Math.min(1, (Math.log10(calc.triple) - 18) / 6)) * 100}%`,
                }}
              />
            </div>
            <p className="band-label">10²¹ keV·s/m³: D–T ignition, order of magnitude only</p>
            {fuel === 'DT' && (
              <p className="note-line">
                About one fifth of the yield (the 3.5 MeV alpha) can stay in the plasma. The 14 MeV
                neutron escapes.
              </p>
            )}
            {dirty && fuel === 'pB11' && (
              <p className="note-line note-warn">
                Bremsstrahlung can eat the yield even when a single reaction&apos;s Q is positive.
              </p>
            )}
            <p className="note-line">
              Fusion reactors are not neutron chain reactions. The alpha heats the plasma. The
              neutron is exhaust, and a way to breed tritium.
            </p>
          </div>

          <div className="panel conclusion">
            <h3 className="panel-title">What the sliders say</h3>
            <p>{conclusion}</p>
          </div>
        </div>
      </div>
    </section>
  );
}
