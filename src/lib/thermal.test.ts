import { test } from "node:test";
import assert from "node:assert/strict";
import { peaks, thermalLap } from "./thermal.ts";

const lap = (len: number, f: (t: number) => { speed: number; brake: number; x: number; y: number }) => {
  const points = [], path = [];
  for (let t = 0; t <= len; t += 0.27) {
    const s = f(t);
    points.push({ t, speed: s.speed, throttle: s.brake ? 0 : 100, brake: s.brake });
    path.push({ t, x: s.x * 10, y: s.y * 10 }); // metres → OpenF1 decimetres
  }
  return { points, path, trackTemp: 40 };
};

test("lateral g = v²/r on a circle, positive turning left, loads the right-hand tyres", () => {
  const r = 100, v = 50; // 180 km/h on a 100 m radius: 2.55 g
  const frames = thermalLap(lap(30, (t) => ({ speed: v * 3.6, brake: 0, x: r * Math.cos((v * t) / r), y: r * Math.sin((v * t) / r) })));
  const mid = frames[Math.floor(frames.length / 2)];
  assert.ok(Math.abs(mid.gLat - 2.55) < 0.15, `gLat ${mid.gLat}`);
  assert.ok(Math.abs(mid.gLong) < 0.05);
  assert.ok(mid.tyre[1] > mid.tyre[0] + 5 && mid.tyre[3] > mid.tyre[2] + 5, `tyres ${mid.tyre}`);
});

test("braking: negative long g, discs heat up then cool on the straight, fronts hotter", () => {
  // 10 s at 300 km/h, brake to 100 km/h over 2 s (2.8 g), then accelerate back over 8 s; straight line
  const sp = (t: number) => (t < 10 ? 300 : t < 12 ? 300 - 100 * (t - 10) : Math.min(300, 100 + 25 * (t - 12)));
  let x = 0, last = 0;
  const frames = thermalLap(lap(30, (t) => { x += (sp(t) / 3.6) * (t - last); last = t; return { speed: sp(t), brake: t >= 10 && t < 12 ? 100 : 0, x, y: 0 }; }));
  const at = (t: number) => frames[Math.round(t / 0.1)];
  assert.ok(at(11).gLong < -2.3, `gLong ${at(11).gLong}`);
  assert.ok(Math.abs(at(11).gLat) < 0.05);
  assert.ok(at(12).disc[0] > at(9.8).disc[0] + 150, `disc ${at(9.8).disc[0]} → ${at(12).disc[0]}`);
  assert.ok(at(25).disc[0] < at(12).disc[0] - 100);
  assert.ok(at(12).disc[0] > at(12).disc[2]);
  const p = peaks(frames);
  assert.ok(p.brake > 2.3 && p.disc < 1400 && p.tyre > 40);
});

test("too little data → no frames", () => {
  assert.deepEqual(thermalLap({ points: [], path: [] }), []);
});
