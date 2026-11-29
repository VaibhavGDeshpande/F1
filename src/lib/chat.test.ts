import { test } from "node:test";
import assert from "node:assert/strict";
import { allow, cleanHistory, MAX_CHARS, MAX_TURNS } from "./chat.ts";

test("chat history: alternating turns ending on a question; bad shapes rejected", () => {
  const ok = { messages: [{ role: "user", content: " Who won? " }, { role: "assistant", content: "VER" }, { role: "user", content: "Gap?" }] };
  assert.deepEqual(cleanHistory(ok)?.map((t) => t.content), ["Who won?", "VER", "Gap?"]);
  assert.equal(cleanHistory({ messages: [{ role: "system", content: "x" }] }), null);
  assert.equal(cleanHistory({ messages: [{ role: "user", content: "a" }, { role: "user", content: "b" }] }), null);
  assert.equal(cleanHistory({ messages: [{ role: "user", content: "a" }, { role: "assistant", content: "b" }] }), null, "must end on a question");
  assert.equal(cleanHistory({ messages: [{ role: "user", content: "   " }] }), null);
  assert.equal(cleanHistory("nope"), null);
});

test("chat history: long chats keep the latest turns, long messages are cut", () => {
  const messages = Array.from({ length: 31 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: "x".repeat(5000) }));
  const h = cleanHistory({ messages })!;
  assert.ok(h.length <= MAX_TURNS && h[0].role === "user" && h.at(-1)!.role === "user");
  assert.equal(h[0].content.length, MAX_CHARS);
});

test("rate limit: 20 questions per 10 minutes per visitor", () => {
  const t0 = 1_000_000;
  for (let i = 0; i < 20; i++) assert.equal(allow("ip-a", t0 + i), true);
  assert.equal(allow("ip-a", t0 + 100), false);
  assert.equal(allow("ip-b", t0 + 100), true, "other visitors unaffected");
  assert.equal(allow("ip-a", t0 + 10 * 60_000 + 50), true, "window slides");
});
