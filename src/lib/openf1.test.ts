import { test } from "node:test";
import assert from "node:assert/strict";
import { liveNow, LIVE_STEP_MS, openf1 } from "./openf1.ts";

test("viewers polling within one step see the same live instant", () => {
  const base = 1_700_000_003_000; // a step boundary after the 3 s delay
  assert.equal(liveNow(base), liveNow(base + LIVE_STEP_MS - 1));
  assert.notEqual(liveNow(base), liveNow(base + LIVE_STEP_MS));
  assert.ok(liveNow(base + 1234) <= base + 1234 - 3000);
});

test("concurrent viewers of the same live window share one OpenF1 request", async () => {
  let calls = 0;
  globalThis.fetch = (async () => { calls++; return new Response("[]", { status: 200 }); }) as typeof fetch;
  const q = { session_key: 1, "date>": "2026-01-01T00:00:00.000Z", "date<=": new Date(liveNow()).toISOString() };
  await Promise.all([openf1("intervals", q, LIVE_STEP_MS / 1000), openf1("intervals", q, LIVE_STEP_MS / 1000)]);
  assert.equal(calls, 1);
});
