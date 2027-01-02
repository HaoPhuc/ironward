'use client';

// The session's cloud chamber plate: every shot's track on one photograph.
// Picking a shot from the list brings its tracks forward. Neutrons are missing
// on purpose, as in a real chamber, until the reader asks to see them.

import { useEffect, useRef, useState } from 'react';
import { drawTrack, drawUnseen } from '../lib/vapour.ts';
import type { PlateShot, Track } from '../lib/vapour.ts';

interface CloudPlateProps {
  shots: PlateShot[];
  width: number;
  height: number;
  onClear: () => void;
}

const SCALE = 2;
const CAPTION = 44;

/** Registration crosses, as etched on the glass of a real chamber. */
function drawGround(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#0d0820';
  ctx.fillRect(0, 0, w, h);
  const mist = ctx.createRadialGradient(w / 2, h * 0.4, 40, w / 2, h * 0.4, h * 0.75);
  mist.addColorStop(0, 'rgba(190, 176, 232, 0.13)');
  mist.addColorStop(1, 'rgba(190, 176, 232, 0)');
  ctx.fillStyle = mist;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(239, 234, 255, 0.45)';
  ctx.lineWidth = 1;
  for (const x of [40, w - 40]) {
    for (const y of [40, h - 40]) {
      ctx.beginPath();
      ctx.moveTo(x - 8, y);
      ctx.lineTo(x + 8, y);
      ctx.moveTo(x, y - 8);
      ctx.lineTo(x, y + 8);
      ctx.stroke();
    }
  }
}

/** Where a track's name goes: just past its end, or inside the edge it left by. */
function labelSpot(t: Track, w: number, h: number) {
  const dx = t.end.x - t.from.x;
  const dy = t.end.y - t.from.y;
  const d = Math.hypot(dx, dy) || 1;
  const ux = dx / d;
  const uy = dy / d;
  let reach = d + 16;
  if (ux > 0) reach = Math.min(reach, (w - 34 - t.from.x) / ux);
  if (ux < 0) reach = Math.min(reach, (34 - t.from.x) / ux);
  if (uy > 0) reach = Math.min(reach, (h - 24 - t.from.y) / uy);
  if (uy < 0) reach = Math.min(reach, (24 - t.from.y) / uy);
  // a track that left the plate still runs under its label, so step aside
  const aside = reach < d + 16 ? (t.from.x + ux * reach > w / 2 ? -22 : 22) : 0;
  return {
    x: t.from.x + ux * reach + Math.abs(uy) * aside,
    y: t.from.y + uy * reach + 5 - Math.sign(ux * uy || 1) * Math.abs(ux) * aside,
  };
}

function paint(
  ctx: CanvasRenderingContext2D,
  shots: PlateShot[],
  picked: PlateShot | undefined,
  unseen: boolean,
  w: number,
  h: number
) {
  drawGround(ctx, w, h);
  for (const shot of shots) {
    const front = !picked || shot === picked;
    for (const t of shot.tracks) {
      drawTrack(ctx, t, front ? 1 : 0.16, true);
      if (unseen && front) drawUnseen(ctx, t, picked ? 0.9 : 0.5);
    }
  }
  if (!picked) return;
  ctx.font = '600 15px "Source Sans 3", sans-serif';
  ctx.textAlign = 'center';
  // the first track is the shot itself, already named in the list
  for (const t of picked.tracks.slice(1)) {
    if (t.length === 0 || (!t.charged && !unseen)) continue;
    const at = labelSpot(t, w, h);
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#0d0820';
    ctx.strokeText(t.label, at.x, at.y);
    ctx.fillStyle = t.charged ? '#efeaff' : '#33e6f0';
    ctx.fillText(t.label, at.x, at.y);
  }
}

export default function CloudPlate({ shots, width, height, onClear }: CloudPlateProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pickedN, setPickedN] = useState<number | null>(null);
  const [unseen, setUnseen] = useState(false);
  const picked = shots.find((s) => s.n === pickedN);

  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    paint(ctx, shots, picked, unseen, width, height);
  }, [shots, picked, unseen, width, height]);

  const save = () => {
    const sheet = document.createElement('canvas');
    sheet.width = width * SCALE;
    sheet.height = (height + CAPTION) * SCALE;
    const ctx = sheet.getContext('2d');
    if (!ctx) return;
    ctx.scale(SCALE, SCALE);
    ctx.fillStyle = '#0d0820';
    ctx.fillRect(0, 0, width, height + CAPTION);
    paint(ctx, shots, picked, unseen, width, height);
    ctx.fillStyle = '#efeaff';
    ctx.textAlign = 'left';
    ctx.font = '600 15px "Source Sans 3", sans-serif';
    const what = picked ? `shot ${picked.n}, ${picked.title}` : `${shots.length} ${shots.length === 1 ? 'shot' : 'shots'}`;
    ctx.fillText(`Ironward cloud chamber: ${what}`, 32, height + 8);
    ctx.font = '400 13px "Source Sans 3", sans-serif';
    ctx.fillText('Schematic. Track lengths are compressed. Neutrons leave no track.', 32, height + 27);
    sheet.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'ironward-plate.png';
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, 'image/png');
  };

  return (
    <section className="plate" aria-labelledby="plate-title">
      <figure className="plate-photo">
        <canvas
          ref={canvasRef}
          width={width * SCALE}
          height={height * SCALE}
          role="img"
          aria-label={`Cloud chamber plate with the tracks of ${shots.length} ${shots.length === 1 ? 'shot' : 'shots'}. The list describes each one.`}
        />
      </figure>

      <div className="plate-side">
        <h3 id="plate-title" className="plate-title">
          Your plate
        </h3>
        <p className="plate-lead">
          A cloud chamber shows droplets where a charged particle went. More charge or less speed
          makes a thicker track. Neutrons have no charge, so they leave nothing: look for what is
          missing.
        </p>

        {shots.length === 0 ? (
          <p className="plate-empty">Fire a shot and its track will stay here.</p>
        ) : (
          <>
            <ol className="plate-list">
              {[...shots].reverse().map((s) => (
                <li key={s.n}>
                  <button
                    type="button"
                    className={`plate-shot${s.n === pickedN ? ' plate-shot-on' : ''}`}
                    aria-pressed={s.n === pickedN}
                    onClick={() => setPickedN(s.n === pickedN ? null : s.n)}
                  >
                    <span className="plate-n">{s.n}</span>
                    <span>
                      <strong>{s.title}</strong>
                      <span className="plate-reading">{s.reading}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>

            <label className="predict-toggle plate-unseen">
              <input type="checkbox" checked={unseen} onChange={(e) => setUnseen(e.target.checked)} />
              show the neutrons the plate missed
            </label>

            <div className="plate-actions">
              <button type="button" className="btn" onClick={save}>
                Save as image
              </button>
              <button type="button" className="btn" onClick={() => window.print()}>
                Print
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setPickedN(null);
                  onClear();
                }}
              >
                Clear the plate
              </button>
            </div>
          </>
        )}

        <p className="chart-caption">
          Not to scale. Track lengths are compressed so short ones can be seen, and the bend near
          the target is its Coulomb push, drawn far larger than life. Fission tracks are schematic.
        </p>
      </div>
    </section>
  );
}
