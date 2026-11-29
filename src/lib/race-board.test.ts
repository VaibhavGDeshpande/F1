import { test } from "node:test";
import assert from "node:assert/strict";
import { aeroEfficiency, gapsToLeader, inTraffic, paybackLaps, pitStops, tyreTrend } from "./race-board.ts";
import type { Lap, Pit, Stint } from "./openf1.ts";

const T0 = Date.parse("2026-11-22T04:00:00Z");
const lap = (n: number, lapNo: number, startS: number, dur: number) =>
  ({ driver_number: n, lap_number: lapNo, date_start: new Date(T0 + startS * 1000).toISOString(), lap_duration: dur, is_pit_out_lap: false }) as Lap;

test("gap to leader per lap, and laps not finished by t are left out", () => {
  const laps = [lap(1, 1, 0, 90), lap(2, 1, 0.5, 91), lap(1, 2, 90, 90), lap(2, 2, 91.5, 89)];
  assert.deepEqual(gapsToLeader(laps), [{ lap: 1, gaps: { 1: 0, 2: 1.5 } }, { lap: 2, gaps: { 1: 0, 2: 0.5 } }]);
  assert.deepEqual(gapsToLeader(laps, T0 + 180_000), [{ lap: 1, gaps: { 1: 0, 2: 1.5 } }, { lap: 2, gaps: { 1: 0 } }]);
});

test("pit stops pair with the stints either side, newest first", () => {
  const stints = [
    { driver_number: 1, stint_number: 1, compound: "MEDIUM" }, { driver_number: 1, stint_number: 2, compound: "HARD" },
    { driver_number: 1, stint_number: 3, compound: "SOFT" },
  ] as Stint[];
  const pits = [
    { driver_number: 1, lap_number: 30, date: "2026-11-22T05:00:00Z", pit_duration: 21.2, stop_duration: 2.4 },
    { driver_number: 1, lap_number: 15, date: "2026-11-22T04:30:00Z", pit_duration: 22.0, stop_duration: null },
  ] as Pit[];
  const rows = pitStops(pits, stints);
  assert.deepEqual(rows.map((r) => [r.lap, r.off, r.on]), [[30, "HARD", "SOFT"], [15, "MEDIUM", "HARD"]]);
  assert.equal(pitStops(pits, stints, Date.parse("2026-11-22T04:45:00Z")).length, 1);
});

test("aero efficiency: best speed trap and best lap, skipping lap 1 and out-laps", () => {
  const l = (n: number, lapNo: number, dur: number, st: number, out = false) =>
    ({ driver_number: n, lap_number: lapNo, date_start: "2026-11-22T04:00:00Z", lap_duration: dur, st_speed: st, is_pit_out_lap: out }) as Lap;
  const rows = aeroEfficiency([l(1, 1, 80, 360), l(1, 2, 92, 340), l(1, 3, 91, 345), l(1, 4, 90, 370, true), l(2, 2, 93, 350)]);
  assert.deepEqual(rows.map((r) => [r.driver_number, r.top, r.best]), [[1, 345, 91], [2, 350, 93]]);
});

test("tyre trend: last 3 laps vs the stint's earlier trend; one slow lap is not a cliff", () => {
  const steady = Array.from({ length: 12 }, (_, i) => ({ age: i + 1, time: 90 + 0.05 * i }));
  // slow from lap 9 (index 8): the check one lap earlier must already see it too
  const late = (extra: (k: number) => number) => steady.map((p, i) => (i >= 8 ? { ...p, time: p.time + extra(i - 9) } : p));
  assert.equal(tyreTrend(steady.map((p, i) => (i >= 10 ? { ...p, time: p.time + 1.5 } : p))).state, "ok", "two slow laps: wait for a third");
  assert.deepEqual(tyreTrend(steady), { over: 0, state: "ok" });
  assert.equal(tyreTrend(late((k) => 0.8 + 0.4 * k)).state, "cliff");
  assert.equal(tyreTrend(late(() => 0.45)).state, "fading");
  assert.equal(tyreTrend(late((k) => (k === 1 ? 2.4 : 0))).state, "ok", "one lap stuck in traffic");
  assert.deepEqual(tyreTrend(steady.slice(0, 7)), { over: null, state: "ok" });
});

test("in traffic: within 1.2 s of the car ahead on most of the laps", () => {
  const gaps = [
    { lap: 10, gaps: { 1: 0, 2: 0.8, 3: 5 } },
    { lap: 11, gaps: { 1: 0, 2: 1.0, 3: 5.5 } },
    { lap: 12, gaps: { 1: 0, 2: 2.5, 3: 6 } },
  ];
  assert.equal(inTraffic(gaps, 2, [10, 11, 12]), true);
  assert.equal(inTraffic(gaps, 3, [10, 11, 12]), false);
  assert.equal(inTraffic(gaps, 1, [10, 11, 12]), false, "the leader has nobody ahead");
});

test("pit payback: pit loss / (wear × age), rounded up; no wear = never", () => {
  assert.equal(paybackLaps(0.08, 20, 22), 14); // 1.6 s/lap faster on fresh tyres
  assert.equal(paybackLaps(0.001, 5, 22), null);
});
