import Link from "next/link";
import { notFound } from "next/navigation";
import { DegScatter, LapLines } from "@/components/Charts";
import { TeamTag } from "@/components/Cards";
import { Img } from "@/components/Img";
import { TyreLegend } from "@/components/Legend";
import { StintChart } from "@/components/StintChart";
import { compoundSummary, fmtLap, neutralisedLaps, stintDegradation } from "@/lib/analysis";
import { cacheFor, compoundColour, openf1, SAFE_SESSION, teamColour, type Driver, type Lap, type Session, type Stint, type Weather } from "@/lib/openf1";
import { ThermalLab } from "@/components/ThermalLab";
import { downforceMap, isRace, positionsByLap, sessionData } from "@/lib/session";
import { Suspense } from "react";
import { DownforceMap } from "@/components/DownforceMap";
import { Learn } from "@/components/Learn";

export const revalidate = 60;

async function DownforceSection({ session, drivers, laps }: { session: Session; drivers: Driver[]; laps: Lap[] }) {
  const map = await downforceMap(session, drivers, laps).catch((e) => { console.error("downforce map", e); return null; });
  if (!map) return null;
  return (
    <section className="card space-y-3">
      <h2 className="h2">Downforce map</h2>
      <Learn look="teams top-left run lots of wing (grip in corners, slow on straights); bottom-right run little (fast on straights). Top-right is the efficient car everyone wants.">
        Each team&apos;s fastest lap, corner by corner. Every car takes a corner on about the same line, so the sideways grip it has is proportional to its
        speed squared: a car 5% slower at the apex has about 10% less grip there. <b>Fast corners</b> show aerodynamic downforce, <b>slow corners</b> mechanical
        grip and traction. 100% = the best car in every corner of that type. Fuel, tyres and how hard each driver pushed differ between laps, so practice
        sessions are rougher than qualifying.
      </Learn>
      <DownforceMap rows={map.rows} corners={map.corners} />
      {map.missing.length > 0 && <p className="muted text-xs">No usable telemetry for {map.missing.join(", ")}&apos;s fastest lap, so not shown.</p>}
    </section>
  );
}

async function ThermalSection({ session, drivers, laps, stints, order }: { session: Session; drivers: Driver[]; laps: Lap[]; stints: Stint[]; order: number[] }) {
  const weather = await openf1<Weather>("weather", { session_key: session.session_key }, cacheFor(session, 30)).catch(() => [] as Weather[]);
  const temps = weather.map((w) => w.track_temperature).filter((t) => t != null).sort((a, b) => a - b);
  const trackTemp = temps.length ? temps[Math.floor(temps.length / 2)] : null;
  // each driver's fastest timed lap, with the tyre it was on
  const options = order.flatMap((n) => {
    const d = drivers.find((x) => x.driver_number === n);
    const best = laps.filter((l) => l.driver_number === n && l.lap_duration && !l.is_pit_out_lap).sort((a, b) => a.lap_duration! - b.lap_duration!)[0];
    if (!d || !best) return [];
    const stint = stints.find((s) => s.driver_number === n && s.lap_start <= best.lap_number && best.lap_number <= s.lap_end);
    return [{ n, acronym: d.name_acronym, colour: teamColour(d), lap: best.lap_number, compound: stint?.compound ?? null }];
  });
  if (!options.length) return null;
  return (
    <section className="card space-y-3">
      <h2 className="h2">Thermal Lab</h2>
      <Learn look="watch the front brakes flash orange at the end of a long straight, then fade; and the outside tyres warm through a fast corner.">
        A replay of the driver&apos;s fastest lap. The <b>g-force circle</b> shows where the car is being pushed: sideways in corners (up to ~6 g in the
        fastest ones), down when braking (~5 g), up when accelerating. Those numbers come straight from the car&apos;s speed and GPS line. Teams keep their
        temperature sensors private, so the <b>tyre and brake colours</b> are a physics model: braking energy heats the discs, grip heats the tyres (the
        outside ones in a corner), and airflow cools both on the straights.
      </Learn>
      <ThermalLab sessionKey={session.session_key} options={options} trackTemp={trackTemp} />
    </section>
  );
}

export default async function SessionPage({ params }: { params: Promise<{ sessionKey: string }> }) {
  const { sessionKey } = await params;
  if (!SAFE_SESSION.test(sessionKey)) notFound();
  const data = await sessionData(sessionKey);
  if (!data) notFound();
  const { session, drivers, laps, stints, rc, pits, positions } = data;
  const race = isRace(session);
  const names = Object.fromEntries(drivers.map((d) => [d.driver_number, d.name_acronym]));

  // classification: race = final running order, others = fastest lap
  const best = new Map<number, number>();
  for (const l of laps) if (l.lap_duration && !(best.get(l.driver_number)! <= l.lap_duration)) best.set(l.driver_number, l.lap_duration);
  const finalPos = new Map<number, number>();
  for (const p of [...positions].sort((a, b) => Date.parse(a.date) - Date.parse(b.date))) finalPos.set(p.driver_number, p.position);
  const order = drivers
    .map((d) => d.driver_number)
    .sort((a, b) => (race ? (finalPos.get(a) ?? 99) - (finalPos.get(b) ?? 99) : (best.get(a) ?? 1e9) - (best.get(b) ?? 1e9)));
  const fastestLap = Math.min(...best.values());
  const lapCount = (n: number) => laps.filter((l) => l.driver_number === n).length;

  const degs = stintDegradation(laps, stints, neutralisedLaps(rc));
  const summary = compoundSummary(degs);
  const top = order.slice(0, 6);
  const series = top.map((n) => ({ key: String(n), label: names[n], colour: teamColour(drivers.find((d) => d.driver_number === n)) }));
  const lapRows = (() => {
    const rows = new Map<number, Record<string, number>>();
    for (const l of laps) {
      if (!top.includes(l.driver_number) || !l.lap_duration || l.lap_duration > fastestLap * 1.15) continue;
      const r = rows.get(l.lap_number) ?? { lap: l.lap_number };
      r[String(l.driver_number)] = l.lap_duration;
      rows.set(l.lap_number, r);
    }
    return [...rows.values()].sort((a, b) => a.lap - b.lap);
  })();
  const stops = pits.filter((p) => (p.stop_duration ?? p.pit_duration) != null).sort((a, b) => (a.stop_duration ?? a.pit_duration!) - (b.stop_duration ?? b.pit_duration!));

  return (
    <div className="space-y-6">
      <header>
        <Link href={`/weekend/${session.meeting_key}`} className="link text-sm">← {session.location} weekend</Link>
        <h1 className="h1">{session.location} {session.year} — {session.session_name}</h1>
        <nav aria-label="Jump to section" className="mt-3 flex flex-wrap gap-2">
          {[["thermal", "🔥 Thermal Lab"], ["downforce", "Downforce map"], ["deg", "Tyre degradation"], ["laps", "Lap times"], ...(race && positions.length ? [["positions", "Positions"]] : []), ...(stops.length ? [["stops", "Pit stops"]] : [])].map(([id, label]) => (
            <a key={id} href={`#${id}`} className="pill">{label}</a>
          ))}
          <Link href={`/pit-wall?sk=${session.session_key}&drivers=${order.slice(0, 2).map((n) => names[n]).join(",")}&fastest=1`} className="pill">Pit Wall →</Link>
        </nav>
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        <section className="card lg:col-span-1">
          <h2 className="h2">Classification</h2>
          <table className="tbl">
            <thead><tr><th>#</th><th>Driver</th><th>Best</th><th>{race ? "Laps" : "Gap"}</th></tr></thead>
            <tbody>
              {order.map((n, i) => {
                const d = drivers.find((x) => x.driver_number === n)!;
                const b = best.get(n);
                return (
                  <tr key={n}>
                    <td className="muted">{race ? finalPos.get(n) ?? "—" : i + 1}</td>
                    <td>
                      <span className="flex items-center gap-2">
                        <span className="inline-block h-4 w-1 rounded" style={{ background: teamColour(d) }} />
                        <Img src={d.headshot_url} alt="" className="h-6 w-6 rounded-full bg-neutral-800 object-cover" />
                        <b>{d.name_acronym}</b><TeamTag name={d.team_name} className="text-xs text-neutral-400" />
                      </span>
                    </td>
                    <td className={`font-mono ${b === fastestLap ? "text-purple-400" : ""}`}>{fmtLap(b)}</td>
                    <td className="font-mono muted">{race ? lapCount(n) : b ? (b === fastestLap ? "—" : `+${(b - fastestLap).toFixed(3)}`) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>

        <section className="card lg:col-span-2">
          <h2 className="h2">Tyre strategy</h2>
          <p className="muted mb-2 text-xs">Each bar is one set of tyres; a new bar starts after a pit stop. Hover for laps and tyre age.</p>
          <Learn className="mb-2" look="compare the drivers who finished ahead with those behind. Did they stop more or less often, or later?">A team chooses when to stop and on which tyre. Drivers gaining places often stopped at a different time from the cars around them.</Learn>
          <StintChart stints={stints} order={order} names={names} />
          <div className="mt-3"><TyreLegend /></div>
        </section>
      </div>

      {race && positions.length > 0 && (
        <section id="positions" className="card scroll-mt-24">
          <h2 className="h2">Positions by lap</h2>
          <Learn className="mb-2">A line moving up means the driver gained a place. Clusters of position changes at the same lap are usually pit stops or a safety car.</Learn>
          <LapLines data={positionsByLap(laps, positions)} reversed height={420}
            series={order.map((n) => ({ key: String(n), label: names[n], colour: teamColour(drivers.find((d) => d.driver_number === n)) }))} />
        </section>
      )}

      <section id="laps" className="card scroll-mt-24">
        <h2 className="h2">Lap times — top 6</h2>
        <LapLines data={lapRows} series={series} lapTimes />
      </section>

      <section id="deg" className="card scroll-mt-24 space-y-4">
        <div>
          <h2 className="h2">Tyre degradation</h2>
          <p className="muted text-xs">
            Seconds lost per lap of tyre age, from clean laps only (no out/in-laps, SC/VSC, or laps over 107% of the stint&apos;s best), with an
            estimated fuel-burn correction. Needs 5+ clean laps per stint, so practice numbers come from long runs. Estimates — fuel loads aren&apos;t public.
          </p>
        </div>
        {summary.length === 0 ? <p className="muted text-sm">No long runs in this session.</p> : (
          <>
            <div className="flex flex-wrap gap-3">
              {summary.map((s) => (
                <div key={s.compound} className="rounded-lg border border-neutral-800 px-4 py-2">
                  <div className="text-xs font-bold" style={{ color: compoundColour(s.compound) }}>{s.compound}</div>
                  <div className="font-mono text-lg">{s.deg >= 0 ? "+" : ""}{s.deg.toFixed(3)} s/lap</div>
                  <div className="muted text-xs">{s.stints} stints · {s.laps} laps · pace {fmtLap(s.pace)}</div>
                </div>
              ))}
            </div>
            <DegScatter stints={degs} names={names} />
            <details>
              <summary className="cursor-pointer text-sm">Per-stint table</summary>
              <table className="tbl mt-2">
                <thead><tr><th>Driver</th><th>Stint</th><th>Compound</th><th>Clean laps</th><th>Deg (s/lap)</th><th>Avg pace</th></tr></thead>
                <tbody>
                  {[...degs].sort((a, b) => a.slope - b.slope).map((d) => (
                    <tr key={`${d.driver_number}-${d.stint_number}`}>
                      <td>{names[d.driver_number]}</td><td>{d.stint_number}</td>
                      <td style={{ color: compoundColour(d.compound) }}>{d.compound}</td><td>{d.laps}</td>
                      <td className="font-mono">{d.slope.toFixed(3)}</td><td className="font-mono">{fmtLap(d.pace)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </>
        )}
      </section>

      <Link href={`/pit-wall?sk=${session.session_key}&drivers=${order.slice(0, 2).map((n) => names[n]).join(",")}&fastest=1`}
        className="card flex items-center justify-between hover:border-red-600">
        <span><b>Compare laps on the Pit Wall</b> <span className="muted text-sm">— speed, throttle, brake, gear and gap, replayed on the track map</span></span>
        <span className="text-red-500">→</span>
      </Link>

      <div id="downforce" className="scroll-mt-24"><Suspense fallback={<section className="card"><h2 className="h2">Downforce map</h2><p className="muted animate-pulse text-sm">Comparing every team&apos;s fastest lap corner by corner…</p></section>}>
        <DownforceSection session={session} drivers={drivers} laps={laps} />
      </Suspense></div>

      <div id="thermal" className="scroll-mt-24"><Suspense fallback={<section className="card"><h2 className="h2">Thermal Lab</h2><p className="muted animate-pulse text-sm">Loading…</p></section>}>
        <ThermalSection session={session} drivers={drivers} laps={laps} stints={stints} order={order} />
      </Suspense></div>

      {stops.length > 0 && (
        <section id="stops" className="card scroll-mt-24">
          <h2 className="h2">Pit stops (fastest first)</h2>
          <table className="tbl">
            <thead><tr><th>Driver</th><th>Lap</th><th>Stationary</th><th>Pit lane</th></tr></thead>
            <tbody>
              {stops.slice(0, 20).map((p) => (
                <tr key={`${p.driver_number}-${p.lap_number}`}>
                  <td>{names[p.driver_number]}</td><td>{p.lap_number}</td>
                  <td className="font-mono">{p.stop_duration != null ? `${p.stop_duration.toFixed(1)}s` : "—"}</td>
                  <td className="font-mono muted">{p.pit_duration != null ? `${p.pit_duration.toFixed(1)}s` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
