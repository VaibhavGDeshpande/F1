// Thermal Lab: g-forces worked out from real telemetry, brake and tyre temperatures MODELLED from them.
// OpenF1 has no temperature or accelerometer sensors, so the heat numbers are a simple physics model (tuned to
// typical published F1 ranges), not team data. Pure, no imports, so the unit test runs it under plain node.

export type ThermalIn = {
  points: { t: number; speed: number; throttle: number; brake: number }[]; // speed km/h, brake 0/100
  path: { x: number; y: number; t: number }[]; // OpenF1 location, decimetres
  trackTemp?: number; // °C
};
/** Wheels in order front-left, front-right, rear-left, rear-right. gLat > 0 = turning left. gLong < 0 = braking. */
export type Frame = {
  t: number; x: number; y: number; speed: number; throttle: number; brake: boolean;
  gLong: number; gLat: number; tyre: number[]; disc: number[];
};

export const DT = 0.1; // s per frame
const G = 9.81, MASS = 800; // kg, car + driver + about half the fuel
const DRAG = 0.6; // ½·ρ·CdA (kg/m), so drag force = DRAG·v²
const DISC_C = 900; // J/K, disc + pad heat capacity per corner (tuned so a big stop from 330 km/h peaks near 1000 °C)
// share of the friction braking per DISC: fronts do most; at the rear the MGU-K harvests much of it instead
const DISC_SHARE = [0.3, 0.3, 0.13, 0.13];
const TYRE_HEAT = 0.073, TYRE_COOL = 1 / 25; // tuned for ~100 °C surface average on a typical lap

/** Pirelli's working windows, approximate surface °C. */
export const WINDOW: Record<string, [number, number]> = {
  SOFT: [85, 110], MEDIUM: [95, 120], HARD: [105, 135], INTERMEDIATE: [60, 90], WET: [45, 75],
};
export const DISC_WINDOW: [number, number] = [350, 1000];

const lerp = (a: number, b: number, f: number) => a + (b - a) * f;
/** Linear interpolation of `get` over time-sorted samples, walking forward (callers ask in time order). */
function sampler<T extends { t: number }>(rows: T[]) {
  let j = 0;
  return (t: number, get: (r: T) => number) => {
    if (t <= rows[0].t) j = 0;
    while (j < rows.length - 2 && rows[j + 1].t <= t) j++;
    const a = rows[j], b = rows[Math.min(j + 1, rows.length - 1)];
    const f = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0;
    return lerp(get(a), get(b), f);
  };
}

const smooth = (v: number[], r: number) => v.map((_, i) => {
  let s = 0, n = 0;
  for (let k = Math.max(0, i - r); k <= Math.min(v.length - 1, i + r); k++) { s += v[k]; n++; }
  return s / n;
});
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Lap telemetry → frames every 0.1 s. Longitudinal g = rate of change of speed; lateral g = v²·curvature of the GPS line.
 * Temperatures: heat in from braking energy (discs) and from grip being used (tyres, outside wheels in a corner, fronts
 * under braking, rears under traction); heat out to airflow, faster = more cooling. The lap is run twice and the second
 * pass is kept, so it starts warm the way a flying lap does.
 */
export function thermalLap({ points, path, trackTemp = 35 }: ThermalIn): Frame[] {
  if (points.length < 10 || path.length < 10) return [];
  const end = Math.min(points.at(-1)!.t, path.at(-1)!.t), n = Math.floor(end / DT);
  if (n < 20) return [];
  const car = sampler(points), pos = sampler(path);
  const ts = Array.from({ length: n }, (_, i) => i * DT);
  const v = ts.map((t) => car(t, (p) => p.speed) / 3.6); // m/s
  const thr = ts.map((t) => car(t, (p) => p.throttle));
  const brk = ts.map((t) => car(t, (p) => p.brake) > 50);
  const xs = ts.map((t) => pos(t, (p) => p.x) / 10), ys = ts.map((t) => pos(t, (p) => p.y) / 10);

  // telemetry comes ~4x a second, so differentiate over ±0.4 s and smooth again
  const W = 4;
  const gLong = smooth(v.map((_, i) => {
    const a = Math.max(0, i - W), b = Math.min(n - 1, i + W);
    return clamp((v[b] - v[a]) / ((b - a) * DT) / G, -6.5, 3);
  }), 2);
  const gLat = smooth(v.map((vi, i) => {
    const a = Math.max(0, i - W), b = Math.min(n - 1, i + W);
    const h1 = Math.atan2(ys[i] - ys[a], xs[i] - xs[a]), h2 = Math.atan2(ys[b] - ys[i], xs[b] - xs[i]);
    const ds = Math.hypot(xs[i] - xs[a], ys[i] - ys[a]) + Math.hypot(xs[b] - xs[i], ys[b] - ys[i]);
    if (ds < 2) return 0; // nearly stationary: heading is noise
    const dh = Math.atan2(Math.sin(h2 - h1), Math.cos(h2 - h1));
    return clamp((vi * vi * (2 * dh / ds)) / G, -6.5, 6.5);
  }), 2);

  let tyre = [trackTemp + 40, trackTemp + 40, trackTemp + 40, trackTemp + 40], disc = [500, 500, 400, 400];
  let frames: Frame[] = [];
  for (let pass = 0; pass < 2; pass++) {
    frames = [];
    for (let i = 0; i < n; i++) {
      const vi = v[i], gl = gLong[i], gt = gLat[i];
      // discs: friction brake power = mass·v·(deceleration not already provided by drag)
      const decel = Math.max(0, -gl * G - (DRAG * vi * vi) / MASS);
      const power = brk[i] ? MASS * vi * decel : 0;
      const cool = 0.02 + 0.001 * vi; // per second, airflow through the ducts
      disc = disc.map((d, w) => d + DT * (power * DISC_SHARE[w] / DISC_C - cool * (d - trackTemp)));
      // tyres: lateral load on the outside wheels, braking on the fronts, traction on the rears
      const left = gt > 0 ? 0.15 : 0.35, right = gt > 0 ? 0.35 : 0.15; // turning left loads the right-hand tyres
      const lat = [left, right, left, right].map((s) => s * Math.abs(gt));
      const lon = gl < 0 ? [0.33, 0.33, 0.17, 0.17].map((s) => s * -gl) : [0.08, 0.08, 0.42, 0.42].map((s) => s * gl);
      tyre = tyre.map((T, w) => T + DT * (TYRE_HEAT * vi * (lat[w] + lon[w]) - TYRE_COOL * (0.4 + vi / 80) * (T - trackTemp)));
      frames.push({
        t: ts[i], x: xs[i], y: ys[i], speed: vi * 3.6, throttle: thr[i], brake: brk[i],
        gLong: gl, gLat: gt, tyre: [...tyre], disc: [...disc],
      });
    }
  }
  return frames;
}

/** Peak values for the lap: biggest cornering g, braking g, hottest disc and tyre. */
export function peaks(frames: Frame[]) {
  let lat = 0, brake = 0, disc = 0, tyre = 0;
  for (const f of frames) {
    lat = Math.max(lat, Math.abs(f.gLat)); brake = Math.max(brake, -f.gLong);
    disc = Math.max(disc, ...f.disc); tyre = Math.max(tyre, ...f.tyre);
  }
  return { lat, brake, disc, tyre };
}
