"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { DISC_WINDOW, DT, peaks, thermalLap, WINDOW, type Frame } from "@/lib/thermal";

export type ThermalOption = { n: number; acronym: string; colour: string; lap: number; compound: string | null };
type Tel = { points: { t: number; speed: number; throttle: number; brake: number }[]; path: { x: number; y: number; t: number }[] };
type RGB = [number, number, number];

const WHEELS = ["FL", "FR", "RL", "RR"];
const BLUE: RGB = [59, 130, 246], GREEN: RGB = [34, 197, 94], YELLOW: RGB = [234, 179, 8], RED: RGB = [239, 68, 68];

/** Temperature → colour between fixed stops. */
function ramp(T: number, stops: [number, RGB][]): RGB {
  if (T <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [t1, c1] = stops[i], [t0, c0] = stops[i - 1];
    if (T <= t1) { const f = (T - t0) / (t1 - t0); return c0.map((c, k) => c + (c1[k] - c) * f) as RGB; }
  }
  return stops.at(-1)![1];
}
const tyreRgb = (T: number, [lo, hi]: [number, number]) => ramp(T, [[lo - 35, BLUE], [lo, GREEN], [hi, YELLOW], [hi + 25, RED]]);
const discRgb = (T: number) => ramp(T, [[200, [63, 63, 70]], [400, [127, 29, 29]], [700, [249, 115, 22]], [1000, [253, 230, 138]]]);
const css = (c: RGB) => `rgb(${c.map(Math.round).join(",")})`;

/** Schematic F1 car in three.js: tyres and brake discs recoloured from the current frame, body rolls and pitches with g. */
function Car3D({ frame, window: win, height = 320 }: { frame: Frame | undefined; window: [number, number]; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const frameRef = useRef(frame), winRef = useRef(win);
  frameRef.current = frame; winRef.current = win;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let stop = () => {}, cancelled = false;
    (async () => {
      const THREE = await import("three");
      const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js");
      if (cancelled) return;
      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setSize(el.clientWidth, el.clientHeight);
      el.appendChild(renderer.domElement);
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(35, el.clientWidth / el.clientHeight, 0.1, 100);
      camera.position.set(3.9, 2.9, 4.6);
      scene.add(new THREE.AmbientLight(0xffffff, 0.6));
      const sun = new THREE.DirectionalLight(0xffffff, 1.3);
      sun.position.set(4, 10, 5);
      scene.add(sun);
      const grid = new THREE.GridHelper(12, 24, 0x27272a, 0x18181b);
      scene.add(grid);

      // car faces +x; its left is -z. Sizes roughly in metres.
      const geos: { dispose(): void }[] = [], mats: { dispose(): void }[] = [];
      const body = new THREE.Group();
      scene.add(body);
      const paint = new THREE.MeshStandardMaterial({ color: 0x52525b, roughness: 0.5, metalness: 0.3 });
      const carbon = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.7 });
      mats.push(paint, carbon);
      const box = (w: number, h: number, d: number, x: number, y: number, z: number, m = paint) => {
        const g = new THREE.BoxGeometry(w, h, d); geos.push(g);
        const mesh = new THREE.Mesh(g, m); mesh.position.set(x, y, z); body.add(mesh); return mesh;
      };
      box(4.8, 0.05, 1.5, -0.1, 0.1, 0, carbon); // floor
      box(3.0, 0.42, 0.66, 0.1, 0.38, 0); // monocoque
      box(1.5, 0.36, 0.42, -0.25, 0.32, -0.52); box(1.5, 0.36, 0.42, -0.25, 0.32, 0.52); // sidepods
      box(1.5, 0.45, 0.36, -1.0, 0.72, 0); // engine cover
      box(0.5, 0.04, 1.9, 2.75, 0.1, 0, carbon); // front wing
      box(0.38, 0.05, 1.0, -2.3, 0.95, 0, carbon); // rear wing
      box(0.05, 0.6, 0.05, -2.2, 0.65, -0.3, carbon); box(0.05, 0.6, 0.05, -2.2, 0.65, 0.3, carbon);
      const noseGeo = new THREE.CylinderGeometry(0.07, 0.28, 1.4, 12); geos.push(noseGeo);
      const nose = new THREE.Mesh(noseGeo, paint); nose.rotation.z = -Math.PI / 2; nose.position.set(2.2, 0.32, 0); body.add(nose);

      // wheels sit outside the body group, so only the body rolls and pitches
      const tyreGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.38, 28), discGeo = new THREE.CylinderGeometry(0.21, 0.21, 0.05, 24);
      geos.push(tyreGeo, discGeo);
      const tyreMats = WHEELS.map(() => new THREE.MeshStandardMaterial({ roughness: 0.8 }));
      const discMats = WHEELS.map(() => new THREE.MeshStandardMaterial({ roughness: 0.4, metalness: 0.2 }));
      mats.push(...tyreMats, ...discMats);
      WHEELS.forEach((_, w) => {
        const x = w < 2 ? 1.75 : -1.6, side = w % 2 === 0 ? -1 : 1;
        const tyre = new THREE.Mesh(tyreGeo, tyreMats[w]); tyre.rotation.x = Math.PI / 2; tyre.position.set(x, 0.36, side * 0.85);
        const disc = new THREE.Mesh(discGeo, discMats[w]); disc.rotation.x = Math.PI / 2; disc.position.set(x, 0.36, side * 0.63);
        scene.add(tyre, disc);
      });

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true; controls.enablePan = false;
      controls.minDistance = 4; controls.maxDistance = 16; controls.maxPolarAngle = Math.PI * 0.48;
      controls.target.set(0, 0.3, 0);

      let raf = 0;
      const loop = () => {
        const f = frameRef.current;
        if (f) {
          f.tyre.forEach((T, w) => tyreMats[w].color.setRGB(...(tyreRgb(T, winRef.current).map((c) => c / 255) as RGB), THREE.SRGBColorSpace));
          f.disc.forEach((T, w) => {
            const c = discRgb(T).map((v) => v / 255) as RGB;
            discMats[w].color.setRGB(...c, THREE.SRGBColorSpace);
            discMats[w].emissive.setRGB(...c, THREE.SRGBColorSpace);
            discMats[w].emissiveIntensity = Math.max(0, (T - 300) / 600);
          });
          body.rotation.x = f.gLat * 0.012; // roll towards the outside of the corner
          body.rotation.z = f.gLong * 0.01; // nose dives under braking
        }
        controls.update();
        renderer.render(scene, camera);
        raf = requestAnimationFrame(loop);
      };
      loop();
      const ro = new ResizeObserver(() => {
        renderer.setSize(el.clientWidth, el.clientHeight);
        camera.aspect = el.clientWidth / el.clientHeight;
        camera.updateProjectionMatrix();
      });
      ro.observe(el);
      stop = () => {
        cancelAnimationFrame(raf); ro.disconnect(); controls.dispose();
        geos.forEach((g) => g.dispose()); mats.forEach((m) => m.dispose()); grid.dispose();
        renderer.dispose(); renderer.domElement.remove();
      };
    })();
    return () => { cancelled = true; stop(); };
  }, []);

  return <div ref={ref} style={{ height }} className="w-full cursor-grab active:cursor-grabbing" role="img" aria-label="3D car coloured by modelled tyre and brake temperature" />;
}

/** g-g diagram: where the car's acceleration points, with a short trail. */
function GCircle({ frames, i }: { frames: Frame[]; i: number }) {
  const R = 72, c = 85, k = R / 6; // 6 g at the outer ring
  const at = (f: Frame) => [c - f.gLat * k, c - f.gLong * k]; // left turn plots left, acceleration up, braking down
  const trail = frames.slice(Math.max(0, i - 15), i + 1).map(at);
  const f = frames[i], [x, y] = f ? at(f) : [c, c];
  return (
    <svg viewBox="0 0 170 170" className="h-44 w-44 shrink-0" role="img" aria-label={f ? `Lateral ${Math.abs(f.gLat).toFixed(1)} g, longitudinal ${f.gLong.toFixed(1)} g` : "g-force"}>
      {[2, 4, 6].map((g) => <circle key={g} cx={c} cy={c} r={g * k} fill="none" stroke="#3f3f46" strokeDasharray={g === 6 ? undefined : "2 3"} />)}
      <line x1={c - R} y1={c} x2={c + R} y2={c} stroke="#27272a" /><line x1={c} y1={c - R} x2={c} y2={c + R} stroke="#27272a" />
      {[2, 4, 6].map((g) => <text key={g} x={c + 2} y={c - g * k + 9} fontSize="7" fill="#71717a">{g}g</text>)}
      <text x={c} y="9" textAnchor="middle" fontSize="8" fill="#a1a1aa">ACCEL</text>
      <text x={c} y="168" textAnchor="middle" fontSize="8" fill="#a1a1aa">BRAKE</text>
      <text x="2" y={c + 3} fontSize="8" fill="#a1a1aa">L</text><text x="162" y={c + 3} fontSize="8" fill="#a1a1aa">R</text>
      <polyline points={trail.map((p) => p.join(",")).join(" ")} fill="none" stroke="#ef4444" strokeOpacity="0.5" strokeWidth="2" />
      <circle cx={x} cy={y} r="5" fill="#ef4444" stroke="#fff" strokeWidth="1.5" />
    </svg>
  );
}

function MiniMap({ frames, i, colour }: { frames: Frame[]; i: number; colour: string }) {
  const d = useMemo(() => {
    const xs = frames.map((f) => f.x), ys = frames.map((f) => f.y);
    const minX = Math.min(...xs), maxY = Math.max(...ys), size = Math.max(Math.max(...xs) - minX, maxY - Math.min(...ys)) || 1, pad = size * 0.06;
    const sx = (x: number) => ((x - minX + pad) / (size + 2 * pad)) * 160, sy = (y: number) => ((maxY - y + pad) / (size + 2 * pad)) * 160;
    return { sx, sy, line: frames.filter((_, k) => k % 3 === 0).map((f, k) => `${k ? "L" : "M"}${sx(f.x).toFixed(1)},${sy(f.y).toFixed(1)}`).join("") };
  }, [frames]);
  const f = frames[i];
  return (
    <svg viewBox="0 0 160 160" className="h-44 w-44 shrink-0" role="img" aria-label="Track map with the car's position">
      <path d={d.line} fill="none" stroke="#52525b" strokeWidth="3" strokeLinejoin="round" />
      {f && <circle cx={d.sx(f.x)} cy={d.sy(f.y)} r="5" fill={colour} stroke="#fff" strokeWidth="1.5" />}
    </svg>
  );
}

const Stat = ({ label, value, colour }: { label: string; value: string; colour?: string }) => (
  <div className="rounded-lg border border-neutral-800 px-3 py-1.5">
    <div className="muted text-[10px] uppercase tracking-wide">{label}</div>
    <div className="font-mono text-sm" style={{ color: colour }}>{value}</div>
  </div>
);

/** Lap replay with g-forces from telemetry and modelled tyre / brake temperatures on a 3D car. */
export function ThermalLab({ sessionKey, options, trackTemp }: { sessionKey: number; options: ThermalOption[]; trackTemp: number | null }) {
  const [n, setN] = useState(options[0]?.n);
  const opt = options.find((o) => o.n === n) ?? options[0];
  const [tel, setTel] = useState<Tel | "error" | null>(null);
  const [i, setI] = useState(0), [playing, setPlaying] = useState(false), [rate, setRate] = useState(1);
  const iRef = useRef(0);
  iRef.current = i;

  useEffect(() => {
    if (!opt) return;
    let stale = false;
    setTel(null); setI(0); setPlaying(false);
    fetch(`/api/telemetry?session_key=${sessionKey}&driver=${opt.n}&lap=${opt.lap}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j) => !stale && setTel({ points: j.points, path: j.path }))
      .catch(() => !stale && setTel("error"));
    return () => { stale = true; };
  }, [sessionKey, opt?.n, opt?.lap]); // eslint-disable-line react-hooks/exhaustive-deps

  const frames = useMemo(() => (tel && tel !== "error" ? thermalLap({ ...tel, trackTemp: trackTemp ?? undefined }) : []), [tel, trackTemp]);
  const peak = useMemo(() => peaks(frames), [frames]);

  useEffect(() => {
    if (!playing || !frames.length) return;
    let raf = 0, last = performance.now(), pos = iRef.current * DT;
    const tick = (now: number) => {
      pos += ((now - last) / 1000) * rate; last = now;
      if (pos / DT >= frames.length) pos = 0; // loop the lap
      setI(Math.floor(pos / DT));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, frames, rate]);

  if (!opt) return null;
  const compound = opt.compound?.toUpperCase() ?? "";
  const win = WINDOW[compound] ?? WINDOW.MEDIUM;
  const f = frames[Math.min(i, frames.length - 1)];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <select className="rounded bg-neutral-900 px-2 py-1 font-mono" value={opt.n} aria-label="Driver" onChange={(e) => setN(Number(e.target.value))}>
          {options.map((o) => <option key={o.n} value={o.n}>{o.acronym} — lap {o.lap}</option>)}
        </select>
        <button onClick={() => setPlaying((p) => !p)} disabled={!frames.length} aria-label={playing ? "Pause" : "Play"}
          className="grid h-8 w-8 place-items-center rounded-lg border border-neutral-700 hover:bg-neutral-800 disabled:opacity-40">
          {playing ? <Pause size={14} /> : <Play size={14} />}
        </button>
        <select className="rounded bg-neutral-900 px-2 py-1 font-mono" value={rate} aria-label="Playback speed" onChange={(e) => setRate(Number(e.target.value))}>
          {[0.5, 1, 2, 4].map((r) => <option key={r} value={r}>{r}×</option>)}
        </select>
        <input type="range" min={0} max={Math.max(0, frames.length - 1)} value={Math.min(i, Math.max(0, frames.length - 1))} disabled={!frames.length}
          onChange={(e) => setI(Number(e.target.value))} aria-label="Position in lap" className="min-w-40 flex-1 accent-red-600" />
        <span className="font-mono text-xs muted">{f ? `${f.t.toFixed(1)}s` : "—"}</span>
      </div>

      {tel === null && <p className="muted animate-pulse text-sm">Loading telemetry…</p>}
      {(tel === "error" || (tel && !frames.length)) && <p className="muted text-sm">No usable telemetry for this lap.</p>}

      {frames.length > 0 && (
        <>
          <div className="relative rounded-xl border border-neutral-800 bg-neutral-950">
            <Car3D frame={f} window={win} />
            {/* readouts in the corners, matching the car's corners from the default camera */}
            {WHEELS.map((w, k) => (
              <div key={w} className={`pointer-events-none absolute rounded-lg bg-neutral-900/85 px-2 py-1 font-mono text-xs ${["right-2 top-2", "right-2 bottom-2", "left-2 top-2", "left-2 bottom-2"][k]}`}>
                <b className="text-neutral-300">{w}</b>{" "}
                <span style={{ color: css(tyreRgb(f.tyre[k], win)) }}>{f.tyre[k].toFixed(0)}°</span>{" "}
                <span className="muted">brake</span> <span style={{ color: css(discRgb(f.disc[k])) }}>{f.disc[k].toFixed(0)}°</span>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <GCircle frames={frames} i={i} />
            <MiniMap frames={frames} i={i} colour={opt.colour} />
            <div className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-3">
              <Stat label="Speed" value={`${f.speed.toFixed(0)} km/h`} />
              <Stat label="Pedals" value={f.brake ? "BRAKE" : `throttle ${f.throttle.toFixed(0)}%`} colour={f.brake ? "#ef4444" : "#22c55e"} />
              <Stat label="Lateral g" value={`${Math.abs(f.gLat).toFixed(1)} ${f.gLat > 0.3 ? "L" : f.gLat < -0.3 ? "R" : ""}`} />
              <Stat label="Long. g" value={f.gLong.toFixed(1)} colour={f.gLong < -1 ? "#ef4444" : undefined} />
              <Stat label="Peak cornering" value={`${peak.lat.toFixed(1)} g`} />
              <Stat label="Peak braking" value={`${peak.brake.toFixed(1)} g`} />
              <Stat label="Hottest brake" value={`${peak.disc.toFixed(0)}°C`} colour={css(discRgb(peak.disc))} />
              <Stat label="Hottest tyre" value={`${peak.tyre.toFixed(0)}°C`} colour={css(tyreRgb(peak.tyre, win))} />
              <Stat label={`${compound || "Tyre"} window`} value={`${win[0]}–${win[1]}°C`} />
            </div>
          </div>
          <p className="muted text-xs">
            Tyres: <span style={{ color: css(BLUE) }}>cold</span> → <span style={{ color: css(GREEN) }}>in window</span> → <span style={{ color: css(YELLOW) }}>top of window</span> → <span style={{ color: css(RED) }}>overheating</span>.
            Brakes work best at {DISC_WINDOW[0]}–{DISC_WINDOW[1]}°C. G-forces come from the real speed and GPS line; temperatures are a physics model driven
            by them{trackTemp != null ? ` and the ${trackTemp.toFixed(0)}°C track` : ""}, not team sensor data (teams don&apos;t publish it).
          </p>
        </>
      )}
    </div>
  );
}
