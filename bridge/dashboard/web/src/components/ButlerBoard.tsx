import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight, Check, ChevronDown, ChevronRight, ChevronUp, Circle, CircleAlert, CircleCheck, CircleMinus, CirclePause,
  CircleStop, CircleX, Clock, ConciergeBell, Gauge, GitBranch, GitPullRequest, Hourglass, LoaderCircle, Minus, Monitor, Palette, RotateCcw, Send, TriangleAlert,
} from "lucide-react";
import { api, type ButlerBoard as Board, type ButlerCard, type ButlerDesign, type ButlerLocks, type ButlerSlot, type ButlerStepStatus, type ButlerTask } from "../api";
import { code, main } from "../lib/queries";
import { PATHS_HINT } from "../lib/changedfiles";
import { parts, plural, sharedBy, type Checkout, type InspectTarget, type Part, type TaskGit } from "../lib/gitinspect";
import { openSession } from "../lib/devicerun";
import { fileWord, filesWord, OVERLAP_HINT, overlapsOf, partOf, uncheckedOf, withWhom, type MyOverlap, type OverlapSide } from "../lib/overlap";
import {
  checksWait, barOf, checksWord, designLabel, designsOf, foldKey, GROUPS, grouped, lockLine, lookOf, LOOK_WORD, needsCount, planWord, segments, slotLine, troubleOf, unconfirmed, unenforcedLine, unsureWord, type Group, type Look,
} from "../lib/butler";
import { openBoard } from "./DesignPane";
import { setBoardRoute } from "../lib/machine";
import { Menu } from "./project/bits";
import { ProjectTile } from "./ui/ProjectTile";
import { PermissionCard } from "./PermissionCard";
import { commandOf, isUnclear } from "../lib/shellview";
import { QuestionCard } from "./QuestionCard";
import { RetroCard, StartPanel } from "./RetroCard";
import { ButlerUpdates } from "./ButlerUpdates";
import { ButlerFollowups } from "./ButlerFollowups";
import { openPassage } from "../lib/reveal";
import "./butler.css";

/** A Butler chat's board (bridge/butler.py): every task it started, grouped by what is yours to do
 *  first, each with its plan as a segmented bar and its steps a click away, the cards its session
 *  waits on (answered here, straight to that session), and where its work went (branch, PR).
 *
 *  Modelled on the Spin-off card (SpinOffCard: what's starting, what waits, what's moving), but it
 *  stands above the prompt box, the place of the Parts card (TicketMapCard), not in the transcript:
 *  the chat header floats over the transcript's top, and a Butler's turns are short, so a card in
 *  them would scroll away under the next reply. Folded, it is one line with the counts and a badge
 *  for the cards waiting on you; the fold is remembered per Butler.
 *
 *  Read every 4 s while the chat is shown (main.butler): the dashboard has no stream for the
 *  board's pubsub topic. A read that fails keeps the last board: the Butler's machine away (503)
 *  says "offline" on it, a bridge from before the route (404) says to restart it (⟳). */
type Inspect = (target: InspectTarget) => void;

export function ButlerBoard({ session, onInspect }: { session: string; onInspect: Inspect }) {
  const read = main.butler({ session });
  const q = useQuery(read);
  const qc = useQueryClient();
  const set = (b: Board) => qc.setQueryData(read.queryKey, b);
  const [folded, setFolded] = useState(() => localStorage.getItem(foldKey(session)) === "1");
  useEffect(() => { setFolded(localStorage.getItem(foldKey(session)) === "1"); }, [session]);
  const fold = (on: boolean) => {
    setFolded(on);
    if (on) localStorage.setItem(foldKey(session), "1");
    else localStorage.removeItem(foldKey(session));
  };
  // The last error holds until a read succeeds. A refetch of a query with no data puts it back
  // to pending, error cleared, every poll: the card went for a moment and the column jumped.
  const errRef = useRef<(Error & { status?: number; data?: unknown }) | null>(null);
  if (q.error) errRef.current = q.error as Error & { status?: number; data?: unknown };
  else if (q.isSuccess) errRef.current = null;
  const err = errRef.current;
  const trouble = troubleOf(err);
  const where = ((err?.data ?? null) as { node?: string } | null)?.node;
  const board = q.data;
  // In the chat column the board marks it, so the transcript keeps its room under the header (butler.css).
  const ref = useRef<HTMLDivElement>(null);
  const shown = !!board?.butler || trouble === "restart";
  useLayoutEffect(() => {
    const col = ref.current?.parentElement;
    if (!shown || !col?.matches('[data-ctx-type="terminal"]')) return;
    col.dataset.bbcard = "";
    return () => { delete col.dataset.bbcard; };
  }, [shown]);

  if (trouble === "restart" && !board?.butler) return (
    <div ref={ref} className="bb" role="region" aria-label="Butler">
      <div className="bb-h"><ConciergeBell size={15} aria-hidden className="bb-ic" /><span className="caps bb-k">Butler</span>
        <span className="bb-note">{where
          ? <>This Butler runs on {where}, whose Mystical is from before Butlers: update {where} (⟳ on its dashboard).</>
          : <>The board needs a newer bridge: restart the bridge (⟳ on the rail).</>}</span></div>
    </div>
  );
  if (!board?.butler) return null;
  return <BoardView onInspect={onInspect} ref_={ref} session={session} board={board} offline={trouble === "offline"}
    error={trouble === "error" ? err?.message ?? "" : ""} folded={folded} onFold={fold} onBoard={set} />;
}

function BoardView({ onInspect, ref_, session, board, offline, error, folded, onFold, onBoard }: {
  onInspect: Inspect; ref_: React.RefObject<HTMLDivElement | null>; session: string; board: Board; offline: boolean; error: string;
  folded: boolean; onFold: (on: boolean) => void; onBoard: (b: Board) => void;
}) {
  const qc = useQueryClient();
  // An answer changes the board on the bridge, not in its reply: read it again.
  const onAnswered = () => void qc.invalidateQueries({ queryKey: main.butler({ session }).queryKey });
  const g = grouped(board.tasks);
  const needs = board.needs ?? needsCount(board.tasks);
  const [open, setOpen] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [err, setErr] = useState("");
  // The Retrospective (RetroCard) takes the body's place while it is open; "start" asks how far back first.
  const retro = board.retro?.id ? board.retro : null;
  const [mode, setMode] = useState<"board" | "retro" | "start" | "updates" | "followups">(retro ? "retro" : "board");
  const visible = (showDone ? board.tasks : [...g.needs, ...g.progress, ...g.waiting])
    .filter((t) => t.session).map((t) => t.seq).join(",");
  const git = useQuery({ ...code.taskGit({ session, visible: showDone ? undefined : visible }),
    enabled: !offline && !folded && mode === "board" && !!visible });
  // Tasks that changed the same files come with the same read, so a board that can't be read warns of nothing.
  const overlap = offline || git.isError ? undefined : git.data?.overlap;
  const [jump, setJump] = useState("");
  const reveal = (t: OverlapSide) => {
    if (g.finished.some((x) => x.id === t.id)) setShowDone(true);
    setOpen(t.id);
    setJump(t.id);
  };
  useEffect(() => {
    if (!jump) return;
    const row = ref_.current?.querySelector<HTMLElement>(`[data-task="${CSS.escape(jump)}"] .bb-row`);
    row?.closest(".bb-task")?.scrollIntoView({ block: "nearest" });
    row?.focus({ preventScroll: true });
    setJump("");
  }, [jump, ref_]);
  const [highlights, setHighlights] = useState(false);
  const [starting, setStarting] = useState(false);
  const seenRetro = useRef(retro?.id ?? "");
  useEffect(() => {
    if (retro?.id && retro.id !== seenRetro.current) { seenRetro.current = retro.id; if (mode !== "updates" && mode !== "followups") setMode("retro"); }
    if (!retro && mode === "retro") setMode("board");
  }, [retro, mode]);
  const startRetro = async (scope: "since-last" | "24h" | "open") => {
    setStarting(true);
    const ok = await act(() => api.retroStart(session, scope));
    setStarting(false);
    if (ok) { setMode("retro"); onAnswered(); void qc.invalidateQueries({ queryKey: main.retro({ session }).queryKey }); }
  };
  const act = async (run: () => Promise<Board | unknown>) => {
    setErr("");
    try {
      const b = await run();
      if (b && typeof b === "object" && "tasks" in b) onBoard(b as Board);
      return true;
    } catch (e) {
      setErr((e as Error).message);
      return false;
    }
  };
  const facts = [
    g.progress.length ? `${g.progress.length} in progress` : "",
    g.waiting.length ? `${g.waiting.length} waiting` : "",
    g.finished.length ? `${g.finished.length} finished` : "",
  ].filter(Boolean).join(" · ");
  const row = (t: ButlerTask) => (
    <TaskRow key={t.id} t={t} session={session} open={open === t.id} onToggle={() => setOpen((o) => (o === t.id ? null : t.id))}
      act={act} onInspect={onInspect} device={git.data?.node} overlaps={overlapsOf(overlap, t.id)} unsure={uncheckedOf(overlap, t.id)}
      onReveal={reveal} sharedOf={(id) => { const c = git.data?.tasks[id]; return c && !("error" in c) ? c.shared : undefined; }}
      git={t.session && (offline || git.isError) ? { error: offline ? "Offline" : git.error?.message || "Git unavailable" } : git.data?.tasks[t.id]} />
  );
  const groups = (ids: Group[]) => GROUPS.filter((x) => ids.includes(x.id)).map(({ id, word }) => {
    const list = g[id];
    if (!list.length) return null;
    const fin = id === "finished";
    return (
      <section key={id} className="bb-g" data-g={id} aria-label={word}>
        <div className="bb-gh">
          {fin ? (
            <button type="button" className="bb-gt" aria-expanded={showDone} onClick={() => setShowDone((x) => !x)}>
              {showDone ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />}
              <span className="caps">{word}</span><span className="bb-gn">{list.length}</span>
              {list.some(unconfirmed) ? <span className="bb-unsure">{unsureWord(list)}</span> : null}
            </button>
          ) : <span className="bb-gt"><span className="caps">{word}</span><span className="bb-gn">{list.length}</span></span>}
          {id === "waiting" && board.max_running ? <span className="bb-gx">{board.max_running} run at once</span> : null}
          {fin && (
            <button type="button" className="bb-act bb-clear" onClick={() => void act(() => api.butlerClear(session))}
              title="Take the finished tasks off the board">Clear</button>
          )}
        </div>
        {fin && !showDone ? null : list.map((t) => id === "needs" ? (
          <div key={t.id} className="bb-need">
            {row(t)}
            {t.cards.map((c) => <TaskCard key={c.request_id} t={t} c={c} session={session} onDone={onAnswered} />)}
          </div>
        ) : row(t))}
      </section>
    );
  });
  return (
    <div ref={ref_} className="bb" role="region" aria-label={`Butler: ${board.butler!.title}`} data-folded={folded || undefined}>
      <div className="bb-h">
        <ConciergeBell size={15} aria-hidden className="bb-ic" />
        <span className="caps bb-k">Butler</span>
        {needs > 0 && (
          <button type="button" className="bb-badge" title={`${needs} card${needs === 1 ? "" : "s"} waiting on you`}
            onClick={() => { onFold(false); setMode("board"); }}>{needs} need{needs === 1 ? "s" : ""} you</button>
        )}
        <span className="bb-facts">{facts || (board.tasks.length ? "" : board.health?.archived ? "no active tasks" : board.note || "no tasks yet: tell it what to do")}</span>
        {board.butler!.busy && <span className="bb-busy" title="The Butler is answering"><i aria-hidden />answering</span>}
        {offline && <span className="bb-off" title="Its machine doesn't answer: this is the last board it sent">offline</span>}
        <span className="bb-sp" />
        <button type="button" className="bb-act bb-checkouts" title="Inspect worktrees and branches" aria-label="Checkouts"
          onClick={() => onInspect({ session, picker: true })}><GitBranch size={13} /><span>Checkouts</span></button>
        {board.followups && <button type="button" className="bb-act bb-retro" aria-pressed={mode === "followups"}
          data-on={mode === "followups" || undefined} title="What you still owe, and what agents owe you"
          onClick={() => { onFold(false); setMode(mode === "followups" && !folded ? "board" : "followups"); }}>
          Follow-ups{board.followups.yours > 0 && <b>{board.followups.yours}</b>}
        </button>}
        {board.updates && <button type="button" className="bb-act bb-retro" aria-pressed={mode === "updates"}
          data-on={mode === "updates" || undefined} title="Task messages and reports · tasks with unread updates"
          onClick={() => { onFold(false); setHighlights(false); setMode(mode === "updates" && !folded ? "board" : "updates"); }}>
          Updates{board.updates.unread > 0 && <b>{board.updates.unread}</b>}
        </button>}
        <button type="button" className="bb-act bb-retro" data-on={mode === "retro" || mode === "start" || undefined}
          title={board.retro_off && !retro ? board.retro_off : retro ? `Retro #${retro.seq}: ${retro.handled ?? 0} of ${retro.total ?? 0} handled${retro.state === "building" ? " · reviewing conversations" : ""}` : "Review open decisions and follow-ups"}
          onClick={() => { onFold(false); setMode(mode === "retro" || mode === "start" ? "board" : retro ? "retro" : "start"); }}>
          <RotateCcw size={12} aria-hidden />Retro{retro?.state === "building" ? "…" : retro ? <> <b>{retro.handled ?? 0}/{retro.total ?? 0}</b></> : null}
        </button>
        {/* Its card at the top of the sessions list (components/hud/PinnedButlers). */}
        {board.butler!.pinned !== undefined && (
          <button type="button" className="bb-act bb-pinb" aria-pressed={board.butler!.pinned}
            title={board.butler!.pinned ? "Pinned to the top of the sessions list. Click to unpin." : "Pin this Butler to the top of the sessions list, under a short name of its own."}
            onClick={() => void act(() => api.butlerPin(session, !board.butler!.pinned))}>
            {board.butler!.pinned ? "Pinned" : "Pin"}
          </button>
        )}
        <button type="button" className="bb-fold" onClick={() => onFold(!folded)} aria-expanded={!folded}
          aria-label={folded ? "Show the Butler's board" : "Fold the Butler's board"} title={folded ? "Show" : "Fold"}>
          {folded ? <ChevronDown size={15} aria-hidden /> : <ChevronUp size={15} aria-hidden />}
        </button>
      </div>
      {!folded && mode === "updates" ? (
        <div className="bb-body"><ButlerUpdates key={session} session={session} highlights={highlights} canSave={!!board.followups} onOpen={openSession}
          onRead={onAnswered} onBack={() => setMode("board")} /></div>
      ) : !folded && mode === "followups" ? (
        <div className="bb-body"><ButlerFollowups key={session} session={session} onBack={() => setMode("board")} onChanged={onAnswered}
          onOpen={(sid, turn, seq) => (turn ? openPassage(sid, turn, seq ?? null) : openSession(sid))} /></div>
      ) : !folded && mode === "retro" && retro ? (
        <RetroCard session={session} onBoard={() => setMode("board")} />
      ) : !folded && mode === "start" ? (
        <div className="rt"><StartPanel busy={starting} err={err} off={board.retro_off} onStart={(sc) => void startRetro(sc)} onCancel={() => setMode("board")} /></div>
      ) : !folded && (
        <div className="bb-body" data-needs={g.needs.length ? "" : undefined}>
          {/* What waits on you comes first: under the health line and the finding, a long question
              lost its options and its Send below the body's edge (2026-12-23). */}
          {err || error ? <p className="bb-err" role="alert">{err || error}</p> : null}
          {groups(["needs"])}
          {!!board.followups?.yours && <button type="button" className="bu-highlight" onClick={() => setMode("followups")}>
            <b>{board.followups.yours === 1 ? "1 follow-up is yours" : `${board.followups.yours} follow-ups are yours`} ›</b>{board.followups.first}
          </button>}
          {board?.health && (board.health.archived > 0 || board.tasks.length > 0) && (
            <details className="bu-health">
              <summary>{board.tasks.length} / {board.health.capacity} on board · {board.health.archived} archived</summary>
              <p>{board.health.turns} turns
                {board.health.context != null && ` · ${board.health.context.toLocaleString()} context tokens`}
                {board.health.compactions > 0 && ` · ${board.health.compactions} observed compactions`}
              </p>
              <p>Older completed tasks move to the archive. Reports stay in Updates. Ask Butler to find or reopen a task.</p>
            </details>
          )}
          {board.updates?.highlight && <button type="button" className="bu-highlight"
            onClick={() => { setHighlights(true); setMode("updates"); }}>
            <b>Unread finding ›</b>{board.updates.highlight}
          </button>}
          {board.retro?.due?.length ? (
            <p className="bb-due" title={board.retro.due.map((d) => d.title).join("\n")}>
              ◷ {board.retro.due.length} you set aside {board.retro.due.length === 1 ? "is" : "are"} due: {board.retro.due.length === 1 ? `“${board.retro.due[0].title}”` : ""} it comes back in your next retro.
            </p>
          ) : null}
          {board.tasks.length === 0 && !board.health?.archived && (
            <p className="bb-empty">{board.note || "Tell the Butler a bug, a feature or a chore: each one runs as a task in a session of its own, listed here."}</p>
          )}
          {board.locks ? <Limits at={board.locks} tasks={board.tasks} /> : null}
          {groups(["progress", "waiting", "finished"])}
        </div>
      )}
    </div>
  );
}

/** What the Butler limits (bridge/butler_locks.py): a line per name, its users and its queue a click away.
 *  Only with a limit set, and it comes with the board: nothing is read for it. */
function Limits({ at, tasks }: { at: ButlerLocks; tasks: ButlerTask[] }) {
  const now = Date.now() / 1000;
  const row = (s: ButlerSlot) => {
    const l = slotLine(s, now), chat = tasks.find((t) => t.id === s.task)?.session;
    return (
      <li key={`${l.word}${s.id}`} data-warn={l.warn || undefined}>
        <span className="bb-lk-w">{l.word}</span>
        {chat ? <button type="button" className="bb-link" onClick={() => openSession(chat)} title="Open its chat">{l.who}</button> : <span className="bb-lk-t">{l.who}</span>}
        <span className="bb-lk-m" title={s.why}>{l.more}</span>
      </li>
    );
  };
  return (
    <section className="bb-locks" aria-label="Limits">
      {at.locks.map((lk) => {
        const l = lockLine(lk), rows = [...lk.held, ...lk.lost, ...lk.waiting];
        return (
          <details key={lk.name} data-full={lk.used >= lk.limit || undefined}>
            <summary title={lk.note || `At most ${lk.limit} at once`}>
              <Gauge size={13} aria-hidden /><b>{lk.name}</b><span>{l.use}</span>
              {l.line ? <span className="bb-lk-q">{l.line}</span> : null}
              {l.warn ? <span className="bb-unsure">{l.warn}</span> : null}
              <ChevronDown size={13} aria-hidden className="bb-cv" />
            </summary>
            {rows.length ? <ul>{rows.map(row)}</ul> : <p>Free. Nobody uses it or waits.</p>}
          </details>
        );
      })}
      {at.unenforced.map((u) => <p key={u.node} className="bb-unsure">{unenforcedLine(u)}</p>)}
    </section>
  );
}

const GLYPH: Record<Look, ReactNode> = {
  needs: <CircleAlert size={15} aria-hidden />,
  working: <LoaderCircle size={15} aria-hidden className="bb-spin" />,
  waiting: <Hourglass size={14} aria-hidden />,
  queued: <Clock size={14} aria-hidden />,
  parked: <CirclePause size={15} aria-hidden />,
  stalled: <TriangleAlert size={14} aria-hidden />,
  stopped: <CircleStop size={15} aria-hidden />,
  done: <CircleCheck size={15} aria-hidden />,
  failed: <CircleX size={15} aria-hidden />,
  cancelled: <CircleMinus size={15} aria-hidden />,
};

const STEP_ICON: Record<ButlerStepStatus, ReactNode> = {
  in_progress: <LoaderCircle size={13} aria-hidden className="bb-spin" />,
  completed: <Check size={13} strokeWidth={2.6} aria-hidden />,
  skipped: <Minus size={13} strokeWidth={2.6} aria-hidden />,
  pending: <Circle size={11} aria-hidden />,
};
const STEP_WORD: Record<ButlerStepStatus, string> = { in_progress: "in progress", completed: "done", skipped: "skipped", pending: "to do" };

/** A task as one line (glyph, #n title, project and machine, its label), its bar under it, and on a
 *  click its steps, where its work is and what you can do with it. */
function TaskRow({ t, session, open, onToggle, act, git, onInspect, device, overlaps, unsure, onReveal, sharedOf }: {
  overlaps: MyOverlap[]; unsure: string; onReveal: (t: OverlapSide) => void; sharedOf: (task: string) => number[] | undefined;
  git?: TaskGit; onInspect: Inspect; device?: string;
  t: ButlerTask; session: string; open: boolean; onToggle: () => void;
  act: (run: () => Promise<unknown>) => Promise<boolean>;
}) {
  const look = lookOf(t);
  const wait = checksWait(t);
  const bar = barOf(t);
  const pw = planWord(t.plan);
  const g = git && !("error" in git) ? git : undefined;
  const items = g && parts(g);
  const inspect = (part: Part) => g && onInspect({ session, task: t.id, tree: g.tree, expected: g.branch,
    title: t.title, seq: t.seq, shared: g.shared, part });
  return (
    <div className="bb-task" data-task={t.id} data-look={look} data-unsure={unconfirmed(t) || undefined} data-open={open || undefined}>
      <div className="bb-line">
        <button type="button" className="bb-row" aria-expanded={open} onClick={onToggle}
          title={t.brief ? t.brief.slice(0, 400) : t.title}>
          <span className="bb-glyph" title={wait ? t.label : LOOK_WORD[look]} role="img" aria-label={wait ? t.label : LOOK_WORD[look]}>{GLYPH[look]}</span>
          <span className="bb-seq">#{t.seq}</span>
          <span className="bb-t">{t.title}</span>
          <span className="bb-chip" title={t.project}><ProjectTile project={t.project} /><span>{t.project_name}</span></span>
          {t.node_name ? <span className="bb-chip bb-node" title={`Runs on ${t.node_name}`}><Monitor size={11} aria-hidden /><span>{t.node_name}</span></span> : null}
          <span className="bb-lbl" title={wait ? `${t.label}: ${wait.commands.join(", ")}` : t.label}>{t.label}</span>
          {pw ? <span className="bb-pw">{pw}</span> : null}
          <ChevronDown size={13} aria-hidden className="bb-cv" />
        </button>
        {overlaps.length > 0 && <button type="button" className="bb-git bb-ovl" aria-expanded={open} onClick={onToggle}
          aria-label={`Task #${t.seq} may overlap ${overlaps.map((o) => `#${o.other.seq}`).join(", ")}`}
          title={overlaps.map((o) => `May overlap #${o.other.seq} ${o.other.title}: ${filesWord(o.pair.count)}`).join("\n")}>
          <TriangleAlert size={12} aria-hidden /><span>May overlap</span>{withWhom(overlaps)}
        </button>}
        <DesignButton t={t} />
        {g && items ? <button type="button" className="bb-git" data-part={items[0].part}
          title={`Inspect #${t.seq} · ${g.branch} · ${items.map((i) => i.label).join(" · ")}${g.shared ? " · Shared by " + sharedBy(g.shared) : ""}${g.dirty ? `\n${PATHS_HINT}` : ""}`}
          onClick={() => inspect(items[0].part)}>
          <GitBranch size={12} />{items[0].short}
          {items.length > 1 && <>
            <span className="bb-extra">· {items[1].short}{items.length > 2 && " +1"}</span>
            <span className="bb-more">+{items.length - 1}</span>
          </>}
        </button> : git && "error" in git ? <span className="bb-git" title={git.error}>Git unavailable</span> : null}
      </div>
      {bar === "plan" ? (
        <div className="bb-bar" role="progressbar" aria-label={`${t.title}: ${pw} steps`} aria-valuemin={0}
          aria-valuemax={t.plan!.total} aria-valuenow={t.plan!.done}>
          {segments(t.plan).map((s, i) => <i key={i} data-s={s.status} title={`${s.title}: ${STEP_WORD[s.status]}`} />)}
        </div>
      ) : bar === "busy" ? <div className="bb-bar bb-busybar" aria-hidden><i /></div> : null}
      {open && (overlaps.length > 0 || unsure) && <OverlapNote mine={overlaps} unsure={unsure} onReveal={onReveal}
        onInspect={(s, part) => onInspect({ session, task: s.id, tree: s.tree, expected: s.branch, title: s.title, seq: s.seq,
          shared: sharedOf(s.id), part })} />}
      {open && <Details t={t} session={session} act={act} git={g
        ? <CheckoutDetails session={session} t={t} g={g} inspect={inspect} device={g.node || device || t.node_name} />
        : git && "error" in git ? <div className="bb-dim">{git.error}</div> : null} />}
    </div>
  );
}

/** The files this task and another both changed, with the way to both: the other's row, and each one's
 *  checkout in the read-only inspector. Only what the bridge is sure of is said without a caveat. */
function OverlapNote({ mine, unsure, onReveal, onInspect }: {
  mine: MyOverlap[]; unsure: string; onReveal: (t: OverlapSide) => void; onInspect: (t: OverlapSide, part: Part) => void;
}) {
  const [all, setAll] = useState("");
  return (
    <div className="bb-ovn" data-quiet={mine.length ? undefined : ""} role="note" aria-label="Possible file overlap">
      {mine.map(({ other, pair }) => {
        const files = all === other.id ? pair.files : pair.files.slice(0, 4);
        return (
          <section key={other.id}>
            <div className="bb-ovh"><TriangleAlert size={13} aria-hidden /><span>May overlap</span>
              <button type="button" className="bb-link" onClick={() => onReveal(other)} title={`Go to task #${other.seq}`}>#{other.seq} {other.title}</button>
              <span className="bb-dim">{filesWord(pair.count)}</span></div>
            <ul>{files.map((f) => <li key={f.path + fileWord(f)}>{fileWord(f)}</li>)}</ul>
            {files.length < pair.count && (files.length < pair.files.length
              ? <button type="button" className="bb-link" onClick={() => setAll(other.id)}>{pair.count - files.length} more</button>
              : <span className="bb-dim">and {pair.count - files.length} more</span>)}
            {pair.notes.map((n) => <p key={n} className="bb-dim">{n}</p>)}
            <div className="bb-acts">{pair.tasks.map((s) => (
              <button key={s.id} type="button" className="bb-act" onClick={() => onInspect(s, partOf(pair, s.id))}
                title={`${s.branch} · ${s.tree}`}><GitBranch size={12} aria-hidden />Inspect #{s.seq}</button>
            ))}</div>
          </section>
        );
      })}
      {mine.length > 0 && <p className="bb-dim">{OVERLAP_HINT}</p>}
      {unsure && <p className="bb-dim">Overlap not fully checked. {unsure}</p>}
    </div>
  );
}

/** `node`: it opens from that machine, through the proxy the design view uses for any chat there. */
const openDesign = (d: ButlerDesign) => {
  setBoardRoute(d.session, d.board, d.node, d.there);
  openBoard(d.session, d.board, d.title);
};

/** The task's design, opened as its own chat's PREVIEW DESIGN opens it: a tab beside this Butler, whose
 *  comments go to the task. The newest is one click; the others are under the count. */
function DesignButton({ t }: { t: ButlerTask }) {
  const [menu, setMenu] = useState<DOMRect | null>(null);
  const { here, away } = designsOf(t);
  if (!here.length) return away
    ? <span className="bb-git bb-away" title={`This design is on ${away}: open it in Mystical there.`}><Palette size={12} aria-hidden /><span>Design on {away}</span></span> : null;
  const [top] = here;
  return (
    <span className="bb-design">
      <button type="button" className="bb-git" aria-label={`Preview design: ${top.title}, task #${t.seq}`} title={`Preview ${designLabel(top)}`}
        onClick={() => openDesign(top)}>
        <Palette size={12} aria-hidden /><span>Preview<i> design</i></span>
      </button>
      {here.length > 1 && <button type="button" className="bb-git" aria-haspopup="menu" aria-expanded={!!menu}
        aria-label={`All ${here.length} designs of task #${t.seq}`} title={`All ${here.length} designs`}
        onClick={(e) => setMenu(menu ? null : e.currentTarget.getBoundingClientRect())}>
        {here.length}<ChevronDown size={11} aria-hidden />
      </button>}
      {menu && <Menu at={menu} onClose={() => setMenu(null)}
        items={here.map((d) => ({ label: designLabel(d), run: () => openDesign(d) }))} />}
    </span>
  );
}

function CheckoutDetails({ session, t, g, inspect, device }: {
  session: string; t: ButlerTask; g: Checkout; inspect: (part: Part) => void; device?: string;
}) {
  const receipt = useQuery(code.receipt({ session, task: t.id, receipt: 1 })).data?.receipt;
  const items = parts(g);
  return (
    <div className="bb-checkout">
      <button type="button" className="bb-link bb-mono" onClick={() => inspect(items[0].part)}>
        <GitBranch size={13} />{g.branch}<ArrowUpRight size={12} />
      </button>
      <span>{device || "This device"} · {g.main ? "Main checkout" : "Worktree"} · {g.tree}</span>
      {g.shared && <span className="bb-share">Shared by {sharedBy(g.shared)} · Counts cover the whole checkout.</span>}
      <div>
        {items.map((i) => <button type="button" className="bb-git" key={i.part} data-part={i.part}
          onClick={() => inspect(i.part)}>{i.label}<ChevronRight size={11} /></button>)}
      </div>
      {receipt && <span title={new Date(receipt.ts * 1000).toLocaleString()}>
        {receipt.kind === "push" ? "Pushed " + plural(receipt.count, "commit") : "Committed " + plural(receipt.count, "file")}
        {receipt.sha && " · " + receipt.sha} · {new Date(receipt.ts * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
      </span>}
    </div>
  );
}

function Details({ t, session, act, git }: {
  git: ReactNode;
  t: ButlerTask; session: string; act: (run: () => Promise<unknown>) => Promise<boolean>;
}) {
  const [telling, setTelling] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState("");
  const over = t.state === "done" || t.state === "failed" || t.state === "cancelled";
  const run = async (what: string, fn: () => Promise<unknown>) => {
    setBusy(what);
    const ok = await act(fn);
    setBusy("");
    return ok;
  };
  const tell = async () => {
    const text = (telling ?? "").trim();
    if (!text) return;
    if (await run("tell", () => api.butlerTell(session, t.id, text))) { setTelling(null); setSaid("Sent to its session."); }
  };
  const checks = t.pr ? checksWord(t.pr.checks) : "";
  const wait = checksWait(t);
  return (
    <div className="bb-det">
      {wait ? (
        <p className="bb-wait">Waiting for {wait.commands.map((c, i) => <Fragment key={i}>{i ? ", " : ""}<code>{c}</code></Fragment>)}. Then: {wait.then}</p>
      ) : null}
      {unconfirmed(t) ? <p className="bb-wait bb-unsure">{t.label}</p> : null}
      {t.plan && t.plan.steps.length ? (
        <ol className="bb-steps" aria-label="Its steps">
          {t.plan.steps.map((s) => (
            <li key={s.id || s.title} data-s={s.status}>
              <span className="bb-si" title={STEP_WORD[s.status]}>{STEP_ICON[s.status]}</span>
              <span className="bb-st">{s.title}</span>
              {s.note ? <span className="bb-sn">{s.note}</span> : null}
              {s.substeps.length ? (
                <ol className="bb-steps bb-sub">
                  {s.substeps.map((x, i) => (
                    <li key={i} data-s={x.status}>
                      <span className="bb-si" title={STEP_WORD[x.status]}>{STEP_ICON[x.status]}</span>
                      <span className="bb-st">{x.title}</span>
                    </li>
                  ))}
                </ol>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
      {git}
      {(!git && (t.branch || t.ahead)) || t.pr ? (
        <div className="bb-facts2">
          {!git && t.branch ? (
            <span className="bb-mono" title={t.base ? `off ${t.base}` : undefined}>
              <GitBranch size={12} aria-hidden />{t.branch}
              {t.own_checkout ? <span className="bb-dim">own worktree</span> : t.own_checkout === false ? <span className="bb-warn">shared checkout</span> : null}
            </span>
          ) : null}
          {!git && t.ahead ? <span>{t.ahead} ahead of {t.base || "base"}</span> : null}
          {t.pr ? (
            <a className="bb-pr" href={t.pr.url} target="_blank" rel="noreferrer noopener"
              data-checks={t.pr.checks.failed ? "fail" : t.pr.checks.pending ? "run" : t.pr.checks.passed ? "ok" : undefined}>
              <GitPullRequest size={12} aria-hidden />#{t.pr.number}{t.pr.draft ? " draft" : ""}{t.pr.state !== "open" ? ` ${t.pr.state}` : ""}
              {checks ? ` · ${checks}` : ""}<ArrowUpRight size={11} aria-hidden />
            </a>
          ) : null}
        </div>
      ) : null}
      {t.line ? <p className="bb-line" title={t.line}>{t.line}</p> : null}
      {t.note && t.note !== t.label ? <p className="bb-line bb-dim">{t.note}</p> : null}
      <div className="bb-acts">
        {t.session ? (
          <button type="button" className="bb-act" onClick={() => openSession(t.session!)} title={t.session_title || "Its session"}>
            Open chat<ArrowUpRight size={12} aria-hidden />
          </button>
        ) : null}
        {!over && (
          <>
            <button type="button" className="bb-act" disabled={!!busy} onClick={() => void run("done", () => api.butlerTask(session, t.id, "done"))}>
              {busy === "done" ? "Marking…" : "Mark done"}
            </button>
            <button type="button" className="bb-act" data-danger="" disabled={!!busy} onClick={() => void run("cancel", () => api.butlerTask(session, t.id, "cancelled"))}>
              {busy === "cancel" ? "Cancelling…" : "Cancel"}
            </button>
            {t.session && telling === null ? (
              <button type="button" className="bb-act" onClick={() => { setTelling(""); setSaid(""); }}>Tell…</button>
            ) : null}
          </>
        )}
        {over && t.state !== "done" ? (
          <button type="button" className="bb-act" disabled={!!busy} onClick={() => void run("again", () => api.butlerTask(session, t.id, "queued"))}
            title="Queue it to run again">{busy === "again" ? "Queuing…" : "Run again"}</button>
        ) : null}
        {said ? <span className="bb-dim">{said}</span> : null}
      </div>
      {telling !== null && (
        <form className="bb-tell" onSubmit={(e) => { e.preventDefault(); void tell(); }}>
          <input autoFocus value={telling} onChange={(e) => setTelling(e.target.value)} placeholder={`Tell #${t.seq}'s session…`}
            aria-label={`Tell task #${t.seq}'s session`} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setTelling(null); } }} />
          <button type="submit" className="bb-act" data-pri="" disabled={!telling.trim() || busy === "tell"}><Send size={12} aria-hidden />Send</button>
        </form>
      )}
    </div>
  );
}

/** A card a task's session waits on, under a line naming that session (a link to it). Your answer goes
 *  to the session's own job through the Butler's route, the same answer its chat's card would send. */
function TaskCard({ t, c, session, onDone }: { t: ButlerTask; c: ButlerCard; session: string; onDone: () => void }) {
  const [err, setErr] = useState("");
  const [sent, setSent] = useState(false);
  const send = async (opts: Parameters<typeof api.butlerRespond>[3]) => {
    setErr("");
    try {
      await api.butlerRespond(session, t.id, c.request_id, opts);
      setSent(true);
      onDone();
      return true;
    } catch (e) {
      const st = (e as { status?: number }).status;
      setErr(st === 409 ? "Already answered: the board catches up in a moment." : (e as Error).message);
      return false;
    }
  };
  const mcp = !!c.tool_name?.startsWith("mcp__");
  const detail = c.input && (mcp || !c.summary) ? JSON.stringify(c.input, null, 2) : undefined;
  return (
    <div className="bb-card" data-kind={c.kind}>
      <div className="bb-ch">
        <span>Task #{t.seq} ·</span>
        {t.session ? (
          <button type="button" className="bb-link" onClick={() => openSession(t.session!)} title="Open its chat">
            {t.session_title || t.title}<ArrowUpRight size={12} aria-hidden />
          </button>
        ) : <span className="bb-t">{t.session_title || t.title}</span>}
        <span className="bb-cw">{c.kind === "question" ? "asks" : `wants ${c.tool_name || "a tool"}`}</span>
      </div>
      {/* Gone at once: until the next board read an answered card looked like it still waited. */}
      {sent ? <p className="bb-sent" role="status"><Check size={13} aria-hidden />Answer sent to its session.</p>
      : c.kind === "question" && c.questions?.length ? (
        <QuestionCard questions={c.questions} session={t.session} requestId={c.request_id} onSubmit={(answers) => send({ behavior: "allow", answers })} />
      ) : (
        <PermissionCard toolName={c.tool_name || "a tool"} summary={c.summary} detail={detail} target={c.target} command={commandOf(c)} unclear={isUnclear(c)}
          of={{ session: t.session, job: c.job_id, request: c.request_id }} board={c}
          onAllow={() => send({ behavior: "allow" })} onDeny={() => send({ behavior: "deny" })} />
      )}
      {err ? <p className="bb-err" role="alert">{err}</p> : null}
    </div>
  );
}
