"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link2, Upload, X } from "lucide-react";
import { youTubeId } from "@/lib/youtube";

/** The few controls the sync needs, for either a <video> element or a YouTube player. `slack` = drift (s) tolerated while playing. */
type Player = { time(): number; seek(s: number): void; play(): void; pause(): void; rate(r: number): void; slack: number };
type Source = { kind: "video"; url: string } | { kind: "yt"; id: string };

const videoPlayer = (el: HTMLVideoElement): Player => ({
  time: () => el.currentTime,
  seek: (s) => { el.currentTime = s; },
  // browsers may block sound without a click on the video itself; fall back to muted
  play: () => { el.play().catch(() => { el.muted = true; el.play().catch(() => {}); }); },
  pause: () => el.pause(),
  rate: (r) => { el.playbackRate = r; },
  slack: 0.4,
});

/**
 * A driver's onboard clip, kept in step with the Pit Wall replay clock.
 * `offset` = the video time that matches replay time 0 (the start of the lap).
 */
export function LapVideo({ code, lap, colour, t, playing, speed }: {
  code: string; lap: number; colour: string; t: number; playing: boolean; speed: number;
}) {
  const [src, setSrc] = useState<Source | null>(null);
  const [player, setPlayer] = useState<Player | null>(null);
  const [url, setUrl] = useState("");
  const [offset, setOffset] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const videoRef = useCallback((el: HTMLVideoElement | null) => setPlayer(el && videoPlayer(el)), []);

  useEffect(() => () => { if (src?.kind === "video" && src.url.startsWith("blob:")) URL.revokeObjectURL(src.url); }, [src]);
  useEffect(() => setOffset(null), [lap]); // a different lap needs a new sync point

  // follow the play-head: seek only when it drifts, so normal playback stays smooth
  useEffect(() => {
    if (!player || offset == null) return;
    const want = Math.max(0, offset + t);
    if (Math.abs(player.time() - want) > (playing ? player.slack : 0.05)) player.seek(want);
  }, [t, offset, playing, player]);
  useEffect(() => {
    if (!player || offset == null) return;
    player.rate(speed);
    if (playing) player.play(); else player.pause();
  }, [playing, speed, offset, player]);

  const load = (s: Source) => { setErr(null); setOffset(null); setPlayer(null); setSrc(s); };
  const fromUrl = () => {
    const u = url.trim(), id = youTubeId(u);
    if (id) return load({ kind: "yt", id });
    if (/youtu\.?be/i.test(u)) return setErr("That YouTube link has no video in it. Copy the link from a video page or its Share button.");
    if (!/^https?:\/\/\S+$/i.test(u)) return setErr("Enter a YouTube link or a full http(s) link to a video file.");
    load({ kind: "video", url: u });
  };

  return (
    <div className="space-y-2 rounded-xl border border-neutral-800 bg-neutral-950 p-2" style={{ borderLeft: `3px solid ${colour}` }}>
      <div className="flex items-center gap-2 text-xs">
        <b className="font-mono" style={{ color: colour }}>{code}</b><span className="muted">lap {lap}</span>
        {src && <>
          <span className={`ml-auto rounded px-1.5 py-0.5 text-[10px] font-semibold ${offset == null ? "bg-amber-500/15 text-amber-300" : "bg-green-500/15 text-green-300"}`}>
            {offset == null ? "Not synced" : `Synced · lap starts at ${offset.toFixed(1)}s`}
          </span>
          <button aria-label="Remove video" className="text-neutral-400 hover:text-white" onClick={() => { setSrc(null); setPlayer(null); setOffset(null); setErr(null); }}><X size={14} /></button>
        </>}
      </div>

      {!src ? (
        <div className="space-y-2">
          <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-neutral-700 py-4 text-xs hover:border-neutral-500">
            <Upload size={14} />Choose a video file
            <input type="file" accept="video/*" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) load({ kind: "video", url: URL.createObjectURL(f) }); }} />
          </label>
          <div className="flex gap-1">
            <input value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && fromUrl()} placeholder="…or paste a YouTube or .mp4 link"
              aria-label={`${code} video link`} className="min-w-0 flex-1 rounded-lg border border-neutral-800 bg-neutral-900 px-2 py-1 text-xs outline-none focus:border-neutral-600" />
            <button className="pill" aria-label="Load video link" onClick={fromUrl}><Link2 size={12} /></button>
          </div>
        </div>
      ) : (
        <>
          {src.kind === "yt"
            ? <YouTubeBox key={src.id} id={src.id} onReady={setPlayer} onError={setErr} />
            : <video ref={videoRef} src={src.url} controls playsInline preload="auto" className="aspect-video w-full rounded-lg bg-black"
                onError={() => setErr("This video can't be played here (unsupported format, or the site blocks embedding).")} />}
          <div className="flex flex-wrap items-center gap-1">
            <button className="pill pill-on disabled:opacity-40" disabled={!player} onClick={() => player && setOffset(player.time() - t)}
              title="Match the video frame you're on to the play-head">Sync here</button>
            {offset != null && <>
              <button className="pill" onClick={() => setOffset((o) => o! - 0.1)} title="Show the video 0.1 s earlier">−0.1s</button>
              <button className="pill" onClick={() => setOffset((o) => o! + 0.1)} title="Show the video 0.1 s later">+0.1s</button>
            </>}
          </div>
          {offset == null && (
            <p className="muted text-[11px]">
              To sync, set the replay to 0:00.0 (or any corner). Scrub this video to the same moment, for example the car crossing the line, then press <b>Sync here</b>.
            </p>
          )}
          {src.kind === "yt" && speed > 2 && <p className="text-[11px] text-amber-300">YouTube plays at up to 2×, so at {speed}× the video jumps ahead to keep up.</p>}
        </>
      )}
      {err && <p className="text-[11px] text-red-300">{err}</p>}
    </div>
  );
}

// --- YouTube IFrame Player API (loaded once, on first use) ---
type YTPlayer = {
  getCurrentTime(): number; seekTo(s: number, allowSeekAhead: boolean): void; playVideo(): void; pauseVideo(): void;
  setPlaybackRate(r: number): void; getPlayerState(): number; mute(): void; destroy(): void;
};
type YTApi = { Player: new (el: HTMLElement, o: object) => YTPlayer };
type YTWindow = Window & { YT?: YTApi; onYouTubeIframeAPIReady?: () => void };
const YT_ERRORS: Record<number, string> = {
  2: "YouTube rejected the video id.", 5: "YouTube couldn't play this video in the browser.",
  100: "The video is private, removed or not found.", 101: "The video's owner doesn't allow it to be embedded.", 150: "The video's owner doesn't allow it to be embedded.",
};
let ytApi: Promise<YTApi> | null = null;
function loadYouTube(): Promise<YTApi> {
  ytApi ??= new Promise<YTApi>((resolve, reject) => {
    const w = window as YTWindow;
    if (w.YT?.Player) return resolve(w.YT);
    const prev = w.onYouTubeIframeAPIReady;
    w.onYouTubeIframeAPIReady = () => { prev?.(); resolve(w.YT!); };
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.onerror = () => { ytApi = null; s.remove(); reject(new Error("load failed")); };
    document.head.append(s);
  });
  return ytApi;
}

function YouTubeBox({ id, onReady, onError }: { id: string; onReady: (p: Player) => void; onError: (e: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let p: YTPlayer | null = null, dead = false;
    loadYouTube().then((YT) => {
      if (dead || !host.current) return;
      const el = document.createElement("div"); // YouTube swaps this for an iframe, so keep it out of React's tree
      host.current.append(el);
      let want = false; // whether we asked it to play, for the muted-autoplay fallback
      p = new YT.Player(el, {
        videoId: id, width: "100%", height: "100%", playerVars: { playsinline: 1, rel: 0 },
        events: {
          onReady: () => !dead && onReady({
            time: () => p!.getCurrentTime(),
            seek: (s) => p!.seekTo(s, true),
            play: () => {
              want = true; p!.playVideo();
              // browsers may block sound in the embed; if it didn't start (1 playing, 3 buffering), retry muted
              setTimeout(() => { if (!dead && want && ![1, 3].includes(p!.getPlayerState())) { p!.mute(); p!.playVideo(); } }, 700);
            },
            pause: () => { want = false; p!.pauseVideo(); },
            rate: (r) => p!.setPlaybackRate(Math.min(2, r)),
            slack: 0.75, // its clock is coarser and seeks cost more than a local <video>
          }),
          onError: (e: { data: number }) => !dead && onError(YT_ERRORS[e.data] ?? `YouTube error ${e.data}.`),
        },
      });
    }).catch(() => !dead && onError("Couldn't load the YouTube player. Check your connection or ad blocker."));
    return () => { dead = true; p?.destroy(); };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps -- callbacks are state setters
  return <div ref={host} className="aspect-video w-full overflow-hidden rounded-lg bg-black [&>iframe]:h-full [&>iframe]:w-full" />;
}
