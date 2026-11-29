import { test } from "node:test";
import assert from "node:assert/strict";
import { youTubeId } from "./youtube.ts";

test("youTubeId: every common link shape, junk rejected", () => {
  const id = "dQw4w9WgXcQ";
  for (const u of [
    `https://www.youtube.com/watch?v=${id}`,
    `https://youtube.com/watch?feature=share&v=${id}&t=83s`,
    `https://m.youtube.com/watch?v=${id}`,
    `https://youtu.be/${id}?t=12`,
    `youtu.be/${id}`,
    `https://www.youtube.com/shorts/${id}`,
    `https://www.youtube-nocookie.com/embed/${id}`,
    `https://www.youtube.com/live/${id}?si=abc`,
  ]) assert.equal(youTubeId(u), id, u);
  for (const u of [
    "https://example.com/watch?v=dQw4w9WgXcQ",
    "https://www.youtube.com/watch?v=short",
    `https://www.youtube.com/watch?v=${id}EXTRA`,
    "https://www.youtube.com/@F1",
    "",
  ]) assert.equal(youTubeId(u), null, u);
});
