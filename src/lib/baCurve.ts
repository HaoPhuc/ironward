// Ironward — the illustrative B/A sketch curve used by the chart.
//
// Control points chosen to match the lesson sketch: steep rise from A=1 to
// A=4 to A=12, slow climb to the peak near A=56–62 at ~8.8 MeV, then a slow
// fall to ~7.6 at A=235. Real nuclides are plotted as dots from the table;
// the curve itself is a sketch, not evaluated data.

const CONTROL: Array<[number, number]> = [
  [1, 0],
  [2, 1.11],
  [3, 2.5],
  [4, 7.07],
  [12, 7.68],
  [16, 7.98],
  [28, 8.45],
  [40, 8.6],
  [50, 8.72],
  [58, 8.79],
  [62, 8.8],
  [75, 8.75],
  [90, 8.7],
  [110, 8.6],
  [130, 8.5],
  [160, 8.4],
  [190, 8.25],
  [215, 7.95],
  [235, 7.6],
  [240, 7.55],
];

/**
 * Fritsch–Carlson monotone cubic interpolation through the control points.
 */
function buildInterpolator(xs: number[], ys: number[]) {
  const n = xs.length;
  const dx: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(xs[i + 1] - xs[i]);
    slope.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  }
  const m: number[] = new Array(n);
  m[0] = slope[0];
  m[n - 1] = slope[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (slope[i - 1] * slope[i] <= 0) {
      m[i] = 0;
    } else {
      const w1 = 2 * dx[i] + dx[i - 1];
      const w2 = dx[i] + 2 * dx[i - 1];
      m[i] = (w1 + w2) / (w1 / slope[i - 1] + w2 / slope[i]);
    }
  }
  return (x: number): number => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (i < n - 2 && x > xs[i + 1]) i++;
    const t = (x - xs[i]) / dx[i];
    const h00 = (1 + 2 * t) * (1 - t) * (1 - t);
    const h10 = t * (1 - t) * (1 - t);
    const h01 = t * t * (3 - 2 * t);
    const h11 = t * t * (t - 1);
    return h00 * ys[i] + h10 * dx[i] * m[i] + h01 * ys[i + 1] + h11 * dx[i] * m[i + 1];
  };
}

const interp = buildInterpolator(
  CONTROL.map((p) => p[0]),
  CONTROL.map((p) => p[1])
);

/** Sketch B/A (MeV per nucleon) at mass number A, for the chart only. */
export function baSketch(A: number): number {
  return interp(A);
}

/** Sampled points of the sketch curve, A = 1..240. */
export function baCurveSamples(): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  for (let A = 1; A <= 240; A++) pts.push([A, baSketch(A)]);
  return pts;
}
