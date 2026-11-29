import Anthropic from "@anthropic-ai/sdk";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { type NextRequest } from "next/server";
import { z } from "zod";
import { bad } from "@/lib/api";
import { allow, cleanHistory } from "@/lib/chat";
import { latestStewardsDocs } from "@/lib/fia";
import { constructorStandings, driverStandings, lastRaceResults, seasonSchedule } from "@/lib/jolpica";
import { getNews } from "@/lib/news";

/**
 * POST /api/chat {messages: [{role, content}]} → newline-delimited JSON events:
 * {t:"text",v} answer text as it's written · {t:"tool",v} a lookup started · {t:"sources",v:[{title,url}]} · {t:"error",v}
 */

// Each tool returns a short text table: the model reads it, the visitor never sees it raw.
const safe = (f: () => Promise<string>) => f().catch((e) => `Lookup failed: ${e instanceof Error ? e.message : e}`);

const tools = [
  betaZodTool({
    name: "f1_standings",
    description: "Current (or a past season's) drivers' or constructors' championship standings: position, points, wins.",
    inputSchema: z.object({
      kind: z.enum(["drivers", "constructors"]),
      season: z.string().regex(/^(current|\d{4})$/).optional().describe('"current" (default) or a year like "2021"'),
    }),
    eager_input_streaming: true,
    run: ({ kind, season = "current" }) => safe(async () => kind === "drivers"
      ? (await driverStandings(season)).map((s) => `${s.positionText}. ${s.Driver.givenName} ${s.Driver.familyName} (${s.Constructors.map((c) => c.name).join("/")}) ${s.points} pts, ${s.wins} wins`).join("\n") || "No standings."
      : (await constructorStandings(season)).map((s) => `${s.positionText}. ${s.Constructor.name} ${s.points} pts, ${s.wins} wins`).join("\n") || "No standings."),
  }),
  betaZodTool({
    name: "f1_schedule",
    description: "A season's race calendar: round, Grand Prix, date, circuit and city. Races after today are upcoming.",
    inputSchema: z.object({ year: z.number().int().min(1950).max(2100).optional().describe("defaults to this year") }),
    eager_input_streaming: true,
    run: ({ year = new Date().getUTCFullYear() }) => safe(async () =>
      (await seasonSchedule(year)).map((r) => `R${r.round} ${r.raceName} — ${r.date} — ${r.Circuit.circuitName}, ${r.Circuit.Location.locality}`).join("\n") || "No races found."),
  }),
  betaZodTool({
    name: "f1_last_race",
    description: "Full classification of the most recent Grand Prix: finishing order, team, grid slot, status, points.",
    inputSchema: z.object({}),
    eager_input_streaming: true,
    run: () => safe(async () => {
      const r = await lastRaceResults();
      if (!r) return "No race results yet this season.";
      return `${r.season} ${r.raceName} (${r.date})\n` + (r.Results ?? []).map((x) =>
        `${x.positionText}. ${x.Driver.givenName} ${x.Driver.familyName} (${x.Constructor.name}) grid ${x.grid}, ${x.Time?.time ?? x.status}, ${x.points} pts`).join("\n");
    }),
  }),
  betaZodTool({
    name: "f1_news",
    description: "Latest F1 headlines from major outlets (title, outlet, date, short summary, link). Optional keyword filter, e.g. a driver or team.",
    inputSchema: z.object({ query: z.string().max(60).optional() }),
    eager_input_streaming: true,
    run: ({ query }) => safe(async () =>
      (await getNews({ q: query })).slice(0, 12).map((n) => `- ${n.title} (${n.source}, ${n.date ?? "undated"}): ${n.summary} <${n.link}>`).join("\n") || "No matching headlines."),
  }),
  betaZodTool({
    name: "fia_stewards",
    description: "Stewards' decisions and summons published by the FIA for the most recent event (penalties, investigations).",
    inputSchema: z.object({}),
    eager_input_streaming: true,
    run: () => safe(async () => {
      const s = await latestStewardsDocs();
      if (!s) return "No FIA documents found.";
      return `${s.event.name}\n` + (s.docs.map((d) => `- ${d.title} (published ${d.published})`).join("\n") || "No decisions or summons yet.");
    }),
  }),
];

const SYSTEM = `You are the pit-wall assistant on Slipstream, a Formula 1 analysis site. You answer questions about F1: races, results, standings, drivers, teams, cars and their technology, regulations, strategy and tyres, history, and the latest news.

- Your own knowledge stops at a training cutoff. For anything current (standings, results, calendar, news, penalties) call the tools; use web_search for current facts the tools don't cover. Never guess a current fact.
- If a question isn't about F1 or motorsport, say in one sentence that you only cover F1 and suggest an F1 question instead.
- Keep answers short: a few sentences or a short list of "- " items. Plain text; **bold** is fine; no headings or tables.
- When a fact comes from news or the web, name the outlet. Say so when you aren't sure.
- You can point visitors to the site's pages: /live (live timing), /pit-wall (lap and telemetry comparison), /race-sim (strategy simulator), /calendar, /standings, /drivers, /teams, /cars (3D cars and upgrades), /news, /paddock (stewards' decisions, penalties), /guide.`;

const enc = new TextEncoder();
const LABEL: Record<string, string> = {
  f1_standings: "Checking the standings", f1_schedule: "Checking the calendar", f1_last_race: "Getting the last race result",
  f1_news: "Reading the latest news", fia_stewards: "Checking FIA documents", web_search: "Searching the web",
};

export async function POST(req: NextRequest) {
  const history = cleanHistory(await req.json().catch(() => null));
  if (!history) return bad("need {messages: [...]} ending with a question");
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  if (!allow(ip)) return Response.json({ error: "Too many questions — try again in a few minutes." }, { status: 429 });

  const today = new Date().toISOString().slice(0, 10);
  const body = new ReadableStream({
    async start(ctrl) {
      const send = (t: string, v: unknown) => ctrl.enqueue(enc.encode(JSON.stringify({ t, v }) + "\n"));
      const sources = new Map<string, string>();
      try {
        const client = new Anthropic();
        let runner = client.beta.messages.toolRunner({
          model: "claude-opus-5-5",
          max_tokens: 16000, // cost cap for a public widget; answers are a few hundred tokens
          max_iterations: 8,
          output_config: { effort: "low" }, // chat: quick answers; lookups do the heavy lifting
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default", // if a request is declined, the API retries it on a fallback model
          cache_control: { type: "ephemeral" },
          system: `${SYSTEM}\n\nToday is ${today}.`,
          tools: [...tools, { type: "web_search_20260209", name: "web_search", max_uses: 3 }],
          messages: history,
          stream: true,
        }, { signal: req.signal });

        // the turn retried below is one whose tool input couldn't be parsed, or a dropped connection (not an API error)
        for (let attempt = 0; ; attempt++) {
          try {
            for await (const turn of runner) {
              for await (const ev of turn) {
                if (ev.type === "content_block_start" && (ev.content_block.type === "tool_use" || ev.content_block.type === "server_tool_use")) {
                  send("tool", LABEL[ev.content_block.name] ?? "Looking it up");
                } else if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") {
                  send("text", ev.delta.text);
                }
              }
              const msg = await turn.finalMessage();
              attempt = 0;
              for (const b of msg.content) {
                if (b.type !== "text") continue;
                for (const c of b.citations ?? []) if (c.type === "web_search_result_location") sources.set(c.url, c.title ?? c.url);
              }
              if (msg.stop_reason === "refusal") { send("text", "\n\nSorry, I can't help with that one."); break; }
              if (msg.stop_reason === "max_tokens" && msg.content.some((b) => b.type === "tool_use")) throw new Anthropic.AnthropicError("answer cut off");
              if (msg.content.some((b) => b.type === "tool_use") || msg.stop_reason === "pause_turn") send("text", "\n\n");
            }
            break;
          } catch (e) {
            if (e instanceof Anthropic.APIError || e instanceof Anthropic.AnthropicError || req.signal.aborted || attempt >= 2) throw e;
            runner = client.beta.messages.toolRunner({ ...runner.params }, { signal: req.signal });
          }
        }
        if (sources.size) send("sources", [...sources].slice(0, 6).map(([url, title]) => ({ url, title })));
      } catch (e) {
        if (!req.signal.aborted) {
          console.error("chat", e);
          send("error", e instanceof Anthropic.AuthenticationError || (!(e instanceof Anthropic.APIError) && !process.env.ANTHROPIC_API_KEY)
            ? "The chatbot isn't set up: add ANTHROPIC_API_KEY to .env.local and restart the server."
            : e instanceof Anthropic.RateLimitError ? "The assistant is busy right now — try again in a minute."
            : "Something went wrong answering that. Try again.");
        }
      } finally {
        try { ctrl.close(); } catch { /* client already gone */ }
      }
    },
  });
  return new Response(body, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
}
