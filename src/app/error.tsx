"use client";

import Link from "next/link";

// In production the server error's message is hidden, so the live-lockout hint is shown for every data error.
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  const msg = error instanceof Error ? error.message : "";
  const locked = /live f1 session in progress|authenticated/i.test(msg);
  return (
    <section className="card mx-auto max-w-xl space-y-3">
      <h1 className="h2">{locked ? "OpenF1 is locked during the live session" : "Couldn't load this page"}</h1>
      <p className="muted text-sm">
        {locked
          ? "While an F1 session is running, OpenF1 only answers paid accounts, even for past sessions. Everything comes back when the session ends."
          : "The F1 data source didn't answer. If a session is running right now, OpenF1 limits free access until it ends."}
      </p>
      <div className="flex gap-3 text-sm">
        <button onClick={retry} className="rounded border border-neutral-700 px-3 py-1 hover:border-red-600">Try again</button>
        <Link href="/" className="link self-center">Home</Link>
      </div>
    </section>
  );
}
