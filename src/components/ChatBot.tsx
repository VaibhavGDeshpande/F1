"use client";

import Link from "next/link";
import { Bot, RotateCcw, Send, X } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";

type Msg = { role: "user" | "assistant"; content: string; sources?: { url: string; title: string }[]; error?: boolean };

const KEY = "slipstream:chat";
const STARTERS = ["Who leads the championship?", "When is the next race?", "Latest F1 news", "Any penalties this weekend?"];

/** **bold**, links and site paths (/standings) in a line of the answer. */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|https?:\/\/[^\s)<>]+|(?<![\w/])\/(?:live|pit-wall|race-sim|calendar|standings|drivers|teams|cars|news|paddock|guide)\b)/g).map((p, i) => {
    if (p.startsWith("**") && p.endsWith("**")) return <b key={i}>{p.slice(2, -2)}</b>;
    if (/^https?:\/\//.test(p)) return <a key={i} href={p} target="_blank" rel="noreferrer" className="link break-all">{new URL(p).hostname.replace(/^www\./, "")}</a>;
    if (p.startsWith("/")) return <Link key={i} href={p} className="link">{p}</Link>;
    return <Fragment key={i}>{p}</Fragment>;
  });
}

function Answer({ text }: { text: string }) {
  return (
    <div className="space-y-1.5">
      {text.trim().split(/\n+/).map((line, i) =>
        /^\s*[-•*]\s/.test(line)
          ? <div key={i} className="flex gap-1.5 pl-1"><span className="text-red-500">•</span><span>{inline(line.replace(/^\s*[-•*]\s/, ""))}</span></div>
          : <p key={i}>{inline(line)}</p>)}
    </div>
  );
}

export function ChatBot() {
  const [open, setOpen] = useState(false);
  // read once at creation (an effect would race the save below); nothing renders msgs until the panel opens, so no hydration mismatch
  const [msgs, setMsgs] = useState<Msg[]>(() => {
    try { return JSON.parse(sessionStorage.getItem(KEY) ?? "[]"); } catch { return []; }
  });
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<string | null>(null); // what the assistant is doing right now
  const abort = useRef<AbortController | null>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try { sessionStorage.setItem(KEY, JSON.stringify(msgs.slice(-30))); } catch { /* storage blocked */ }
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [msgs, busy]);

  async function ask(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    // failed answers aren't sent back: the API expects alternating turns
    const history = [...msgs.filter((m) => !m.error), { role: "user" as const, content: q }]
      .filter((m, i, xs) => xs[i + 1]?.role !== m.role);
    setMsgs([...msgs, { role: "user", content: q }, { role: "assistant", content: "" }]);
    setDraft("");
    setBusy("Thinking");
    const ctrl = (abort.current = new AbortController());
    const patch = (f: (m: Msg) => Msg) => setMsgs((xs) => [...xs.slice(0, -1), f(xs.at(-1)!)]);
    try {
      const res = await fetch("/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: ctrl.signal,
        body: JSON.stringify({ messages: history.map(({ role, content }) => ({ role, content })) }),
      });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error ?? `Error ${res.status}`);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        const lines = buf.split("\n");
        buf = lines.pop()!;
        for (const line of lines.filter(Boolean)) {
          const ev = JSON.parse(line) as { t: string; v: unknown };
          if (ev.t === "text") { setBusy(null); patch((m) => ({ ...m, content: m.content + (ev.v as string) })); }
          else if (ev.t === "tool") setBusy(ev.v as string);
          else if (ev.t === "sources") patch((m) => ({ ...m, sources: ev.v as Msg["sources"] }));
          else if (ev.t === "error") patch((m) => ({ ...m, content: ev.v as string, error: true }));
        }
      }
      patch((m) => (m.content.trim() ? m : { ...m, content: "No answer came back. Try again.", error: true }));
    } catch (e) {
      if (!ctrl.signal.aborted) patch((m) => ({ ...m, content: e instanceof Error ? e.message : "Something went wrong.", error: true }));
      else patch((m) => (m.content.trim() ? m : { ...m, content: "Stopped.", error: true }));
    } finally {
      setBusy(null);
      abort.current = null;
    }
  }

  return (
    <>
      {!open && (
        <button onClick={() => setOpen(true)} aria-label="Ask the F1 assistant"
          className="fixed bottom-4 right-4 z-[90] flex items-center gap-2 rounded-full bg-red-600 px-4 py-3 text-sm font-semibold text-white shadow-2xl hover:bg-red-500">
          <Bot size={18} /> Ask F1
        </button>
      )}
      {open && (
        <section aria-label="F1 assistant"
          className="fixed bottom-4 right-4 z-[90] flex h-[min(36rem,calc(100dvh-2rem))] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-neutral-800 bg-neutral-950 shadow-2xl">
          <header className="flex items-center gap-2 border-b border-neutral-800 px-3 py-2">
            <Bot size={18} className="text-red-500" />
            <div className="flex-1 leading-tight">
              <div className="text-sm font-semibold">F1 assistant</div>
              <div className="muted text-[11px]">Live standings, calendar, news & stewards · AI can make mistakes</div>
            </div>
            {msgs.length > 0 && (
              <button onClick={() => { abort.current?.abort(); setMsgs([]); }} aria-label="New chat" title="New chat" className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white">
                <RotateCcw size={15} />
              </button>
            )}
            <button onClick={() => setOpen(false)} aria-label="Close assistant" className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white"><X size={16} /></button>
          </header>

          <div ref={list} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-sm" aria-live="polite">
            {msgs.length === 0 && (
              <div className="space-y-3">
                <p className="muted">Ask about races, results, drivers, teams, rules, strategy or the latest news.</p>
                <div className="flex flex-wrap gap-2">
                  {STARTERS.map((s) => <button key={s} onClick={() => ask(s)} className="chip text-left">{s}</button>)}
                </div>
              </div>
            )}
            {msgs.map((m, i) => m.role === "user" ? (
              <div key={i} className="ml-8 rounded-2xl rounded-br-sm bg-red-600/20 px-3 py-2 ring-1 ring-red-600/30">{m.content}</div>
            ) : (
              <div key={i} className={`mr-4 rounded-2xl rounded-bl-sm px-3 py-2 ring-1 ${m.error ? "bg-amber-500/10 text-amber-200 ring-amber-500/30" : "bg-neutral-900 ring-neutral-800"}`}>
                {m.content ? <Answer text={m.content} /> : <span className="muted animate-pulse">{busy ?? "Thinking"}…</span>}
                {m.content && busy && i === msgs.length - 1 && <div className="muted mt-1 animate-pulse text-xs">{busy}…</div>}
                {m.sources && m.sources.length > 0 && (
                  <div className="mt-2 border-t border-neutral-800 pt-1.5 text-xs">
                    <span className="muted">Sources: </span>
                    {m.sources.map((s, j) => <Fragment key={s.url}>{j > 0 && " · "}<a href={s.url} target="_blank" rel="noreferrer" className="link">{s.title}</a></Fragment>)}
                  </div>
                )}
              </div>
            ))}
          </div>

          <form onSubmit={(e) => { e.preventDefault(); ask(draft); }} className="flex items-end gap-2 border-t border-neutral-800 p-2">
            <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={1} maxLength={2000} placeholder="Ask anything F1…" aria-label="Your question"
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(draft); } }}
              className="max-h-28 min-h-9 flex-1 resize-none rounded-xl border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm outline-none focus:border-red-600" />
            {busy !== null
              ? <button type="button" onClick={() => abort.current?.abort()} className="rounded-xl border border-neutral-700 px-3 py-2 text-xs hover:border-red-600">Stop</button>
              : <button type="submit" disabled={!draft.trim()} aria-label="Send" className="rounded-xl bg-red-600 p-2.5 text-white hover:bg-red-500 disabled:opacity-40"><Send size={15} /></button>}
          </form>
        </section>
      )}
    </>
  );
}
