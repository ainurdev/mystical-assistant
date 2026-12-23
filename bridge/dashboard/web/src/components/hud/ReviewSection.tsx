import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Play, RotateCw, Send, Settings, Square, SquareArrowOutUpRight } from "lucide-react";
import { api, type CouncilBrief, type CouncilFinding } from "../../api";
import { advicePrompt, answered, coinName, hero, live, reviewers, reviewLine, reviewSplit, who } from "../../lib/council";
import { openSettings } from "../../lib/opensettings";
import { councilRead, Mark } from "./CouncilPanel";
import { notify } from "./Notifications";

/* GIT ▸ Review (spec docs/superpowers/specs/right-rail-rework.md; mockup
   .mystical/drafts/sidebar-panes/2-git-review.html): the COUNCIL tab, folded
   into the GIT pane right under TO PUSH, because what it reviews is what you're
   about to push. The rail lost its COUNCIL tile; GIT's tile wears its tone.

   Not run: one line on what Review does, what it would read (N commits · N
   files) and Run review. After a run: the score out of 10 and the round, each
   reviewer's mark and score against the bar, then what's still to fix as
   Blocks (agreed must-fixes, which hold a pass and the push back) and Advice,
   each with Send, and Send all. The run's one next move sits with them: Stop
   while it goes, 2 more rounds once it stopped, Again once it passed.
   Everything else the full panel does (the round chart, the finding they keep
   raising and its two ways out, Fixed and Answered, push) is one press away:
   Full report ↗ opens CouncilPanel as a main-area tab (lib/itemtabs "council").
   ⚙ opens the reviewers' settings, as the panel's does.

   It reads the same query key as App's GIT tile and the full report
   (CouncilPanel councilRead), so one poll feeds all three. "Review" is the
   word the user sees; the code and the bridge keep "council". Styles under
   GIT ▸ REVIEW in index.css. */

const STALE = /^(HTTP 404|not found)$/i;     // a bridge from before the council
const SAY: Record<string, string> = {
  running: "The session is running. Try again when its turn ends.",
  busy: "The review is already running.",
  nothing: "Nothing to review: no commits or changes ahead of origin.",
  action: "The review has moved on, so that can't be done now.",
};
const SHOW = 4;   // findings per group before "N more in the full report"
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const at = (f: CouncilFinding) => (f.line == null ? f.file : `${f.file}:${f.line}`);

export function ReviewSection({ sid, busy, initial = null, onSend, onFull }: {
  sid: string;
  /** The session is running a turn: Run waits for it to end. */
  busy: boolean;
  /** App's last light read of this run, so the section draws before the first poll lands. */
  initial?: CouncilBrief | null;
  /** To this session's chat: findings as one advice prompt. */
  onSend?: (text: string) => void;
  /** Full report ↗: the run in full, as a main-area tab. */
  onFull: () => void;
}) {
  const [c, setC] = useState<CouncilBrief | null>(initial);
  const [doing, setDoing] = useState("");
  const [sent, setSent] = useState<Set<string>>(() => new Set());
  const on = !!c && live(c);
  // An answer without the material (an action's, a light poll's) keeps the one a full read brought.
  const land = (b: CouncilBrief) => setC((p) => ("material" in b || !p ? b : { ...b, material: p.material }));
  const q = useQuery(councilRead(sid, !on));
  useEffect(() => { if (q.data) land(q.data); }, [q.data]);
  const fail = q.error?.message ?? "";

  const act = async (action: string) => {
    setDoing(action);
    try { land(await api.councilAct(sid, action)); }
    catch (e) {
      const m = (e as Error).message;
      notify("error", STALE.test(m) ? "Restart the bridge to use Review." : SAY[m] ?? m);
    } finally { setDoing(""); }
  };

  const gear = (
    <button type="button" className="gp-ib" title="Review settings" aria-label="Review settings" onClick={() => openSettings("aimgmt")}>
      <Settings size={13} />
    </button>
  );
  const full = (
    <button type="button" className="gl-b q" onClick={onFull} title="The whole run, round by round, in a tab">
      Full report<SquareArrowOutUpRight size={11} strokeWidth={2.2} />
    </button>
  );
  const shell = (chip: ReactNode, body: ReactNode) => (
    <section className="rv" aria-label="Review">
      <div className="rv-h"><span className="rv-k caps">Review</span><span className="rv-sp" />{chip}{gear}</div>
      {body}
    </section>
  );
  if (STALE.test(fail)) return shell(null, <div className="rv-tip">Restart the bridge to use Review.</div>);
  if (!c) return shell(null, <div className="rv-tip">{fail ? `Couldn't read the review: ${fail}` : "Reading…"}</div>);

  const m = c.material;
  const dis = !!doing;
  const runHint = busy ? "Waits for this session's turn to end." : m === null ? SAY.nothing : "";

  if (c.status === "idle") {
    return shell(<span className="rv-chip">not run</span>, (<>
      <div className="rv-tip">
        {reviewLine(c)}
        {m && (m.commits.length > 0 || m.files > 0) ? <> Runs on <b title="Git's count of tracked paths: new files aren't in it">{plural(m.commits.length, "commit")} · {plural(m.files, "tracked path")}</b>.</> : m === null ? <> {SAY.nothing}</> : null}
      </div>
      <div className="rv-f">
        <button type="button" className="gs-btn pri" disabled={dis || !!runHint} title={runHint || undefined} onClick={() => void act("run")}>
          <Play size={12} fill="currentColor" />Run review
        </button>
        {full}
      </div>
    </>));
  }

  const h = hero(c);
  const ran = answered(c);
  const { blocks, advice } = reviewSplit(c);
  const sendOne = (f: CouncilFinding) => {
    onSend?.(advicePrompt([f], ran.length));
    setSent((s) => new Set(s).add(f.id));
  };
  // Passed: the bridge sends the advice and remembers it did (Send all, as the panel's).
  // Stopped: what's left, blocks first, as one prompt from here.
  const sendAll = () => {
    if (c.status === "passed") return void act("advice");
    onSend?.(advicePrompt([...blocks, ...advice], ran.length));
    setSent(new Set([...blocks, ...advice].map((f) => f.id)));
  };
  const allSent = c.status === "passed" ? c.advice_sent : [...blocks, ...advice].every((f) => sent.has(f.id));
  const canSend = !on && !!onSend;
  const chip = <span className={`rv-chip ${h.tone}`}>{on ? `round ${c.round}/${c.max_rounds}` : c.status === "passed" ? "passed" : "needs you"}</span>;
  const group = (tag: "blocks" | "advice", fs: CouncilFinding[]) => (<>
    {fs.slice(0, SHOW).map((f) => {
      const by = f.by.map((k) => coinName(who(k, c.seats[k]))).join(", ");
      return (
        <div key={f.id} className="rv-fd">
          <span className={`rv-m ${tag}`}>{tag === "blocks" ? "BLOCKS" : "ADVICE"}</span>
          <div className="rv-tx">
            <b title={f.title}>{f.title}</b>
            <small title={at(f)}>{by ? `${by} · ` : ""}{at(f)}</small>
          </div>
          {canSend && (
            <button type="button" className={`gl-b ${tag === "blocks" ? "ghost" : "q"}`} disabled={sent.has(f.id)} onClick={() => sendOne(f)}>
              {sent.has(f.id) ? "Sent" : "Send"}
            </button>
          )}
        </div>
      );
    })}
    {fs.length > SHOW && <button type="button" className="gl-c more" onClick={onFull}><span>{fs.length - SHOW} more in the full report</span></button>}
  </>);
  const move = on ? (
    <button type="button" className="gs-btn ghost" disabled={dis} onClick={() => void act("stop")}><Square size={11} />Stop</button>
  ) : c.status === "stopped" ? (
    <button type="button" className="gs-btn ask" disabled={dis || busy} title={busy ? "Waits for this session's turn to end." : undefined}
      onClick={() => void act("more")}><RotateCw size={12} />2 more rounds</button>
  ) : (
    <button type="button" className="gs-btn ghost" disabled={dis || !!runHint} title={runHint || undefined} onClick={() => void act("run")}>
      <RotateCw size={12} />Again
    </button>
  );

  return shell(<>
    <span className="rv-score">{c.score == null ? "–.–" : c.score.toFixed(1)}<em>/10</em></span>
    {chip}
  </>, (<>
    <div className="rv-who" role="list" aria-label="Reviewers">
      {reviewers(c).map(([k, s]) => {
        const w = who(k, s);
        const st = s.state === "running" ? "run" : s.state === "done" && s.score != null ? (s.score >= c.bar ? "ok" : "low") : "off";
        return (
          <span key={k} role="listitem" className={`rv-rv ${st}`} title={[s.summary || s.error].filter(Boolean).join("") || undefined}>
            <Mark agent={w.agent} />{coinName(w)}{s.score != null && s.state === "done" ? ` ${s.score.toFixed(1)}` : s.state === "running" ? " …" : ""}
          </span>
        );
      })}
      <span className="rv-bar">bar {c.bar.toFixed(1)}</span>
    </div>
    {on && <div className="rv-tip">{h.l1} · {h.l2}</div>}
    {group("blocks", blocks)}
    {group("advice", advice)}
    {!on && !blocks.length && !advice.length && <div className="rv-tip">{c.status === "passed" ? "Nothing left to fix." : h.l1}</div>}
    <div className="rv-f">
      {move}
      {canSend && (blocks.length > 0 || advice.length > 0) && (
        <button type="button" className="gs-btn dark" disabled={dis || allSent} onClick={sendAll}>
          <Send size={12} strokeWidth={2} />{allSent ? "Sent" : "Send all to the session"}
        </button>
      )}
      {full}
    </div>
  </>));
}
