import { useEffect, useState } from "react";
import { type HudSettings } from "../../lib/theme";
import { nyanEye, nyanGif, nyanLook, type NyanMode } from "../../lib/nyan";

/** The three states a turn can be left in, past WORKING, as the transcript acts
 *  them out where the working indicator sat (B · LOOKOUT, picked 2026-12-12;
 *  .mystical/design-drafts/state-anims):
 *
 *  - `monitoring`: answered, its background tasks still live (status `background`).
 *    A lookout: a beam sweeps the line, over the tasks it watches.
 *  - `failed`: the turn ended on an error. The lamp blinks SOS once, then holds red.
 *  - `interrupted`: a stop ended it. The light goes out.
 *
 *  Each animation theme (lib/indicator) plays its own version: STATUS as one line
 *  with a lamp, NYAN as the cat's scene (a lighthouse, a red beacon, the dark with
 *  only its eyes). Endings play once and rest on their last frame; monitoring
 *  loops gently; under reduced motion each rests at once (index.css). No music in
 *  any of them: the nyan track is the WORKING ride's.
 *
 *  Why a scene and not just the outcome badge: the badge says why, in words; this
 *  says *that*, at a glance, in the look you picked for the work itself. */
export type LookoutKind = "monitoring" | "failed" | "interrupted";

const clock = (s: number) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`);

export function LookoutScene({
  kind, hud, n = 0, tasks = [], since, detail, at,
}: {
  kind: LookoutKind;
  hud?: HudSettings;
  /** monitoring: how many background tasks, the names we know, and since when (epoch s). */
  n?: number;
  tasks?: string[];
  since?: number;
  /** failed: why, in a few words (the outcome's label). */
  detail?: string;
  /** endings: how far into the turn it ended, in seconds. */
  at?: number;
}) {
  // Monitoring counts up from the answer; the endings hold still.
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    if (kind !== "monitoring" || !since) return;
    const id = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(id);
  }, [kind, since]);
  const time = kind === "monitoring" ? (since ? clock(Math.max(0, Math.floor(now - since))) : "")
    : at != null ? `at ${clock(Math.round(at))}` : "";
  const what = kind === "monitoring"
    ? (tasks.length ? tasks.join(" · ") : `${n} background task${n === 1 ? "" : "s"}`)
    : kind === "failed" ? (detail || "the turn ended in an error")
    : "the turn was stopped here";
  const word = kind === "monitoring" ? `Watching ${n || ""}`.trim() : kind === "failed" ? "SOS · Failed" : "Lights out";
  // One sentence for a screen reader: the lamp, beam and cat are decoration.
  const said = kind === "monitoring" ? `Monitoring ${n} background task${n === 1 ? "" : "s"}`
    : kind === "failed" ? `Failed: ${what}` : "Stopped";

  if (hud?.indicator === "nyan") {
    return <NyanLookout kind={kind} mode={hud.nyan} n={n} tasks={tasks} time={time} said={said} detail={detail} />;
  }
  return (
    <div className="lookout-line" data-kind={kind} role="status" aria-label={said}>
      <span className="lk-lamp" aria-hidden>{kind === "interrupted" && <span className="lk-cord" />}</span>
      <span className="lk-word" aria-hidden>{word}</span>
      <span className="lk-what" aria-hidden title={what}>{what}</span>
      {time && <span className="lk-time" aria-hidden>{time}</span>}
    </div>
  );
}

/** The binoculars, in pixels: two barrels, blue lenses, a glint. */
function Binoculars({ w = 22 }: { w?: number }) {
  return (
    <svg width={w} height={w / 2} viewBox="0 0 14 7" shapeRendering="crispEdges" aria-hidden>
      <path fill="#141418" d="M1 0h4v1h1v5h-1v1H1v-1H0V1h1zM9 0h4v1h1v5h-1v1H9v-1H8V1h1zM6 2h2v2H6z" />
      <path fill="#3d6f8f" d="M1 1h4v5H1zM9 1h4v5H9z" />
      <path fill="#7fd4ff" d="M2 2h2v2H2zM10 2h2v2h-2z" />
    </svg>
  );
}

/** A small lighthouse for the cat to sit on. */
function Tower({ lamp }: { lamp: boolean }) {
  return (
    <svg className="lk-tower" viewBox="0 0 11 10" shapeRendering="crispEdges" aria-hidden>
      <path fill="#e8e8ee" d="M2 3h7v7H2z" />
      <path fill="#d9534f" d="M2 5h7v2H2z" />
      <path fill="#2b2b35" d="M1 2h9v1H1z" />
      {lamp && <path fill="#ffe9a6" d="M4 0h3v2H4z" />}
    </svg>
  );
}

function NyanLookout({ kind, mode, n, tasks, time, said, detail }: {
  kind: LookoutKind; mode: NyanMode; n: number; tasks: string[]; time: string; said: string; detail?: string;
}) {
  const look = nyanLook(mode);
  const [ex, ey] = nyanEye(mode);
  const cat = (h: number, cls = "") => (
    <span className={`lk-cat ${cls}`} style={{ height: h }}>
      <img src={nyanGif(mode)} alt="" style={{ height: h, imageRendering: "pixelated" }} />
      {kind === "monitoring" && <span className="lk-bino" style={{ left: `${ex * 100}%`, top: `${ey * 100}%` }}><Binoculars /></span>}
    </span>
  );
  const readout = kind === "monitoring" ? `WATCHING · ${n} TASK${n === 1 ? "" : "S"}`
    : kind === "failed" ? `SOS · ${(detail || "FAILED").toUpperCase()}` : "YOU STOPPED IT";
  return (
    <div className="lookout-stage" data-kind={kind} role="status" aria-label={said}
         style={{ ["--sky" as string]: look.sky }}>
      {kind === "monitoring" && (
        <>
          <Tower lamp />
          <span className="lk-perch">{cat(28)}</span>
          <span className="lk-cone" aria-hidden />
          {tasks.slice(0, 2).map((t, i) => (
            <span key={t + i} className="lk-lit" aria-hidden style={{ left: `${38 + i * 14}%`, top: i ? 28 : 8, animationDelay: `${-i * 0.6}s` }}>{t}</span>
          ))}
        </>
      )}
      {kind === "failed" && (
        <>
          <span className="lk-redcone" aria-hidden />
          <Tower lamp={false} />
          <span className="lk-beacon" aria-hidden />
          <span className="lk-perch lk-flail">{cat(26)}</span>
          <span className="lk-drop" aria-hidden><Binoculars w={16} /></span>
        </>
      )}
      {kind === "interrupted" && (
        <>
          <span className="lk-pull" aria-hidden />
          <span className="lk-click" aria-hidden>click.</span>
          <span className="lk-eyes" aria-hidden><i /><i /></span>
        </>
      )}
      <div className="lk-readout" aria-hidden>
        <span>{readout}</span>
        {time && <span className="s">{time}</span>}
      </div>
    </div>
  );
}
