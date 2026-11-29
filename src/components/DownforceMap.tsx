"use client";
import { useState } from "react";
import { CartesianGrid, LabelList, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from "recharts";
import { fmtLap } from "@/lib/analysis";
import type { DownforceRow } from "@/lib/session";
import { xTitle, yTitle } from "./Charts";

type Cls = "slow" | "medium" | "fast";
const LABEL: Record<Cls, string> = { slow: "Slow corners (<125 km/h)", medium: "Medium corners", fast: "Fast corners (>200 km/h)" };
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : 0; };

/** Team map: straight-line speed (drag) across, cornering grip up; plus the grip table per corner type. */
export function DownforceMap({ rows, corners }: { rows: DownforceRow[]; corners: Record<string, number> }) {
  const [cls, setCls] = useState<Cls>(corners.fast ? "fast" : "medium");
  const pts = rows.filter((r) => r[cls] != null).map((r) => ({ x: r.top, y: r[cls]!, name: r.team.split(" ")[0], r }));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1 text-xs">
        {(["fast", "medium", "slow"] as const).map((c) => (
          <button key={c} disabled={!corners[c]} className={`chip ${cls === c ? "chip-on" : ""} disabled:opacity-40`} onClick={() => setCls(c)}>
            {LABEL[c]} · {corners[c] ?? 0}
          </button>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <ResponsiveContainer width="100%" height={320}>
          <ScatterChart margin={{ top: 10, right: 40, bottom: 4, left: 0 }}>
            <CartesianGrid stroke="#1d1d1f" />
            <XAxis type="number" dataKey="x" domain={["dataMin - 3", "dataMax + 3"]} stroke="#555" fontSize={10} height={32}
              label={xTitle("Top speed on the lap (km/h) → less drag")} />
            <YAxis type="number" dataKey="y" domain={["dataMin - 1", 100]} stroke="#555" fontSize={10} width={56} tickFormatter={(v: number) => `${v}%`}
              label={yTitle(`Grip in ${cls} corners (↑ more)`)} />
            <ReferenceLine x={median(pts.map((p) => p.x))} stroke="#333" strokeDasharray="4 4" />
            <ReferenceLine y={median(pts.map((p) => p.y))} stroke="#333" strokeDasharray="4 4" />
            <Tooltip cursor={false} content={({ payload }) => {
              const p = payload?.[0]?.payload as (typeof pts)[number] | undefined;
              return p ? (
                <div className="rounded border border-neutral-700 bg-[#0b0b0d] px-2 py-1 text-[11px]">
                  <b style={{ color: p.r.colour }}>{p.r.team}</b> · {p.r.driver} {fmtLap(p.r.lap)}<br />
                  Grip in {cls} corners {p.y}% of the best · top speed {p.x} km/h
                </div>
              ) : null;
            }} />
            <Scatter data={pts} isAnimationActive={false}
              shape={(s: { cx?: number; cy?: number; payload?: (typeof pts)[number] }) => <circle cx={s.cx} cy={s.cy} r={6} fill={s.payload?.r.colour} stroke="#000" />}>
              <LabelList dataKey="name" position="right" fontSize={9} fill="#bbb" />
            </Scatter>
          </ScatterChart>
        </ResponsiveContainer>
        <table className="tbl text-xs">
          <thead><tr><th>Team</th><th className="text-right">Slow</th><th className="text-right">Medium</th><th className="text-right">Fast</th><th className="text-right">Top km/h</th></tr></thead>
          <tbody>
            {[...rows].sort((a, b) => (b[cls] ?? 0) - (a[cls] ?? 0)).map((r) => (
              <tr key={r.team}>
                <td><span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: r.colour }} />{r.team} <span className="muted">{r.driver}</span></td>
                {(["slow", "medium", "fast"] as const).map((c) => (
                  <td key={c} className={`text-right font-mono ${c === cls ? "text-white" : "text-neutral-400"}`}>{r[c] != null ? `${r[c]}%` : "—"}</td>
                ))}
                <td className="text-right font-mono">{r.top}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
