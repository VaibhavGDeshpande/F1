// Whole-field race charts for the Live canvas: gap to the leader per lap and the pit-stop list (pure, see race-board.test.ts).
import type { Lap, Pit, Stint } from "./openf1";

/** Each completed lap → every driver's gap to whoever finished that lap first (seconds). Laps finished after t are left out. */
export function gapsToLeader(laps: Lap[], t = Infinity): { lap: number; gaps: Record<number, number> }[] {
  const byLap = new Map<number, { n: number; end: number }[]>();
  for (const l of laps) {
    if (!l.date_start || !l.lap_duration) continue;
    const end = Date.parse(l.date_start) + l.lap_duration * 1000;
    if (end > t) continue;
    const row = byLap.get(l.lap_number) ?? [];
    row.push({ n: l.driver_number, end });
    byLap.set(l.lap_number, row);
  }
  return [...byLap].sort(([a], [b]) => a - b).map(([lap, row]) => {
    const first = Math.min(...row.map((r) => r.end));
    return { lap, gaps: Object.fromEntries(row.map((r) => [r.n, Math.round((r.end - first) / 10) / 100])) };
  });
}

export type AeroRow = { driver_number: number; top: number; i1: number | null; i2: number | null; best: number };

/**
 * Drag vs downforce per driver: fastest speed-trap reading (low drag) against best lap (downforce + everything else).
 * Out-laps and lap 1 are skipped; drivers without both numbers are left out.
 */
export function aeroEfficiency(laps: Lap[]): AeroRow[] {
  const by = new Map<number, AeroRow>();
  for (const l of laps) {
    if (l.is_pit_out_lap || l.lap_number <= 1 || !l.lap_duration) continue;
    const r = by.get(l.driver_number) ?? { driver_number: l.driver_number, top: 0, i1: null, i2: null, best: Infinity };
    r.top = Math.max(r.top, l.st_speed ?? 0);
    if (l.i1_speed) r.i1 = Math.max(r.i1 ?? 0, l.i1_speed);
    if (l.i2_speed) r.i2 = Math.max(r.i2 ?? 0, l.i2_speed);
    r.best = Math.min(r.best, l.lap_duration);
    by.set(l.driver_number, r);
  }
  return [...by.values()].filter((r) => r.top > 0 && Number.isFinite(r.best));
}

export type PitRow = { driver_number: number; lap: number; lane: number | null; stop: number | null; off: string | null; on: string | null; date: string };

/** Pit stops made by t, newest first; the k-th stop of a driver sits between his k-th and (k+1)-th stint. */
export function pitStops(pits: Pit[], stints: Stint[], t = Infinity): PitRow[] {
  const done = pits.filter((p) => Date.parse(p.date) <= t).sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  const count = new Map<number, number>();
  return done.map((p) => {
    const k = (count.get(p.driver_number) ?? 0) + 1;
    count.set(p.driver_number, k);
    const mine = stints.filter((s) => s.driver_number === p.driver_number).sort((a, b) => a.stint_number - b.stint_number);
    return {
      driver_number: p.driver_number, lap: p.lap_number, date: p.date,
      lane: p.pit_duration ?? null, stop: p.stop_duration ?? null,
      off: mine[k - 1]?.compound ?? null, on: mine[k]?.compound ?? null,
    };
  }).reverse();
}

export type TyreState = "ok" | "fading" | "cliff";

/**
 * Is the tyre falling off? Fit the stint's earlier laps (points = fuel-corrected lap times by tyre age), extend that trend,
 * and see how far the latest clean laps sit above it, as the median of 3 laps, so one lap lost in traffic (±0.5 s+ is
 * normal) can't raise the alarm. A real fall-off lasts until the stop while a fight passes, so it must show on the last
 * two checks (laps n-3..n-1 and n-2..n). `over` = latest seconds above trend; fading ≥ 0.3 s, cliff ≥ 0.8 s.
 */
export function tyreTrend(points: { age: number; time: number }[]): { over: number | null; state: TyreState } {
  if (points.length < 9) return { over: null, state: "ok" };
  const sorted = [...points].sort((a, b) => a.age - b.age), early = sorted.slice(0, -4);
  const mx = early.reduce((s, q) => s + q.age, 0) / early.length, my = early.reduce((s, q) => s + q.time, 0) / early.length;
  const den = early.reduce((s, q) => s + (q.age - mx) ** 2, 0);
  // a falling trend (track rubbering in, fuel estimate off) extended forward would make normal laps look slow
  const slope = Math.max(0, den ? early.reduce((s, q) => s + (q.age - mx) * (q.time - my), 0) / den : 0);
  const res = sorted.slice(-4).map((q) => q.time - (my + slope * (q.age - mx)));
  const mid = (xs: number[]) => [...xs].sort((a, b) => a - b)[1];
  const prev = mid(res.slice(0, 3)), now = mid(res.slice(1)), worst = Math.min(prev, now);
  return { over: Math.round(now * 100) / 100, state: worst >= 0.8 ? "cliff" : worst >= 0.3 ? "fading" : "ok" };
}

/** True if the driver ended most of these laps within `within` s of the car ahead (dirty air and fights: slow laps not tyres). */
export function inTraffic(gaps: { lap: number; gaps: Record<number, number> }[], driver: number, laps: number[], within = 1.2): boolean {
  const close = laps.filter((n) => {
    const g = gaps.find((r) => r.lap === n)?.gaps, me = g?.[driver];
    if (!g || me == null) return false;
    const ahead = Math.max(-Infinity, ...Object.values(g).filter((x) => x < me));
    return me - ahead <= within;
  });
  return close.length * 2 > laps.length;
}

/**
 * Laps on a fresh set needed to win back a pit stop. If the new set wears like the old one (same rate s/lap), the fresh
 * car is s × age faster every lap, so the stop pays back after pitLoss / (s × age) laps. null when the tyre isn't wearing.
 */
export function paybackLaps(slope: number, age: number, pitLoss: number): number | null {
  const gain = slope * age;
  return gain >= 0.05 ? Math.ceil(pitLoss / gain) : null;
}
