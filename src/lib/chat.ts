// Input checks for /api/chat (pure, see chat.test.ts). The chat costs money per message, so the request is checked
// and capped before anything reaches the model.

export type ChatTurn = { role: "user" | "assistant"; content: string };

export const MAX_TURNS = 20, MAX_CHARS = 2000;

/** The last MAX_TURNS turns, alternating and ending on a user question; null if the body isn't a usable chat. */
export function cleanHistory(body: unknown): ChatTurn[] | null {
  const raw = (body as { messages?: unknown })?.messages;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 200) return null;
  const turns: ChatTurn[] = [];
  for (const m of raw) {
    const role = (m as ChatTurn)?.role, content = (m as ChatTurn)?.content;
    if ((role !== "user" && role !== "assistant") || typeof content !== "string") return null;
    const text = content.trim().slice(0, MAX_CHARS);
    if (!text) return null;
    if (turns.at(-1)?.role === role) return null;
    turns.push({ role, content: text });
  }
  const recent = turns.slice(-MAX_TURNS);
  while (recent[0]?.role === "assistant") recent.shift();
  return recent.at(-1)?.role === "user" ? recent : null;
}

// shortcut: per-process memory, so several server instances each allow this much; use a shared store if it's abused.
const g = globalThis as unknown as { __chatHits?: Map<string, number[]> };
const hits = (g.__chatHits ??= new Map<string, number[]>());

/** Sliding window: `limit` questions per `windowMs` per visitor. */
export function allow(key: string, now = Date.now(), limit = 20, windowMs = 10 * 60_000): boolean {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) return (hits.set(key, recent), false);
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) hits.delete(hits.keys().next().value!);
  return true;
}
