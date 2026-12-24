import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight, Check, ChevronDown, ChevronRight, Circle, CircleAlert, CircleCheck, CircleDashed, CircleMinus,
  CirclePause, CircleStop, CircleX, Clock, ConciergeBell, Gauge, GitBranch, GitPullRequest, LoaderCircle, Minus, Palette, RotateCcw, TriangleAlert, X,
} from "lucide-react";
import { api, ApiError, type AnswerSelection, type SessionBrief } from "../lib/api";
import {
  checksWait, GROUP_LABEL, canTell, designLabel, designsOf, groupTasks, isOpen, lockLine, prText, progressText, segments, slotLine, stripBits, stripParts, unconfirmed, unenforcedLine, unsureWord, whereText,
  type ButlerDesign, type ButlerLocks, type ButlerSlot, type ButlerTask, type PlanStep, type StepStatus, type TaskCard, type TaskLive,
} from "../lib/butler";
import { useChat } from "../lib/chat";
import { fileWord, filesWord, OVERLAP_HINT, overlapsOf, uncheckedOf, withWhom, type MyOverlap, type OverlapSide } from "../lib/overlap";
import { PermissionCard } from "./PermissionCard";
import { commandOf, isUnclear } from "../lib/shellview";
import { QuestionCard } from "./QuestionCard";
import { RetroSheet } from "./RetroSheet";
import { ButlerUpdates } from "./ButlerUpdates";
import { ButlerFollowups } from "./ButlerFollowups";

/* THE BUTLER on the phone (bridge/butler.py). A Butler chat runs its work as tasks, each in a
   child session of its own; this is the one place to see all of them: a strip under the header
   ("🛎 3 working · 1 needs you") that opens the board as a sheet. The board groups by what you'd
   do (lib/butler groupTasks), shows each task's plan as a segmented bar that opens into its steps,
   and puts the children's question and permission cards first, each naming the chat it belongs to.
   Your tap on a card goes to that child's job (butler/respond): no model sits between.

   Polled every 4s while the strip is on screen (react-query stops when the page is hidden). The
   Mini App has no push channel to reuse: the bridge's `butler:<id>` pubsub reaches the dashboard's
   stream, not this app. A failed poll keeps the last board and says why: the Butler's machine is
   offline (503), or this bridge predates the route (404) and wants a restart.

   Also here: the child's link back (ButlerOfLink) and the run menu's elevate row (ButlerMenuRow). */

const POLL_MS = 4000;
const boardKey = (session: string) => ["butler", session] as const;

type Trouble = "" | "offline" | "restart" | "off" | "other";
function troubleOf(e: unknown): Trouble {
  if (!e) return "";
  if (e instanceof ApiError) {
    if (e.status === 503) return "offline";
    if (e.status === 404) return "restart";
    if (e.status === 409) return "off";
  }
  return "other";
}
const TROUBLE: Record<Exclude<Trouble, "">, string> = {
  offline: "The Butler's machine is offline: this is the last board it sent.",
  restart: "A Mystical older than the Butler board: update the machine this Butler runs on (⟳ on its dashboard).",
  off: "The Butler needs EXPERIMENTAL on (Settings ▸ Experimental).",
  other: "Couldn't refresh the board.",
};

/** The board, its last error held until a read succeeds: a refetch of a query with no data goes
 *  back to pending with the error cleared, every poll, and the strip's line flickered. */
function useBoard(session: string) {
  const q = useQuery({
    queryKey: boardKey(session),
    queryFn: () => api.butler(session),
    refetchInterval: POLL_MS,
    retry: false,
  });
  const err = useRef<unknown>(null);
  if (q.error) err.current = q.error;
  else if (q.isSuccess) err.current = null;
  return { ...q, error: err.current };
}

/** Opens a chat whatever project it's in, the way the spin-off bar does. */
export function useOpenChat() {
  const { openSessionInProject, selectSession } = useChat();
  return (session: string, project?: string | null) => (project ? void openSessionInProject(project, session) : selectSession(session));
}

const GLYPH: Record<TaskLive, { icon: typeof Circle; tone: string; spin?: boolean; word: string }> = {
  working: { icon: LoaderCircle, tone: "var(--acc)", spin: true, word: "working" },
  starting: { icon: LoaderCircle, tone: "var(--txd)", spin: true, word: "starting" },
  needs: { icon: CircleAlert, tone: "var(--ask, var(--warn))", word: "needs you" },
  waiting: { icon: Clock, tone: "var(--purple, var(--txd))", word: "waiting" },
  queued: { icon: CircleDashed, tone: "var(--txl)", word: "queued" },
  parked: { icon: CirclePause, tone: "var(--info, var(--txd))", word: "parked" },
  stopped: { icon: CircleStop, tone: "var(--txm)", word: "turn ended" },
  stalled: { icon: TriangleAlert, tone: "var(--warn)", word: "stalled" },
  done: { icon: CircleCheck, tone: "var(--ok)", word: "done" },
  failed: { icon: CircleX, tone: "var(--err)", word: "failed" },
  cancelled: { icon: CircleMinus, tone: "var(--txl)", word: "cancelled" },
};

function Glyph({ live }: { live: TaskLive }) {
  const g = GLYPH[live] ?? GLYPH.queued;
  const I = g.icon;
  return <I size={15} className={`bt-glyph${g.spin ? " animate-spin" : ""}`} style={{ color: g.tone }} aria-label={g.word} />;
}

// ---------------------------------------------------------------------------
// The strip, and the sheet it opens
// ---------------------------------------------------------------------------

/** The strip under the header in a Butler chat. Always drawn (with a placeholder line before the
 *  first board arrives) so the transcript under it doesn't jump when the board lands. */
export function ButlerStrip({ session }: { session: string }) {
  const q = useBoard(session);
  const [open, setOpen] = useState(false);
  const trouble = troubleOf(q.error);
  const board = q.data;
  // A chat the bridge says isn't a Butler (just stepped down, or the brief is a beat behind).
  if (board && !board.butler && !board.tasks.length && !trouble) return null;
  const tasks = board?.tasks ?? [];
  const p = stripParts(tasks);
  const line = trouble ? TROUBLE[trouble] : "Reading the board…";
  return (
    <>
      <button type="button" className="bt-strip" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}
        data-needs={p.needs ? "" : undefined}>
        <ConciergeBell size={14} className="flex-none" aria-hidden />
        <span className="bt-strip-l">
          {board ? stripBits(tasks).map((b, i) => (
            <span key={b.k}>{i ? " · " : ""}{b.k === "needs" ? <b>{b.text}</b> : b.text}</span>
          )) : line}
        </span>
        {!!board?.followups?.yours && <span className="bt-cap" title="Follow-ups that are yours">{board.followups.yours} owed</span>}
        {!!board?.updates?.unread && <span className="bt-cap">{board.updates.unread} new</span>}
        {board?.retro?.id ? <span className="bt-cap" title="Your retro">↺ {board.retro.state === "building" ? "Reviewing…" : `${board.retro.handled ?? 0}/${board.retro.total ?? 0}`}</span> : null}
        {trouble === "offline" ? <span className="bt-off">offline</span> : null}
        {board?.butler?.busy ? <LoaderCircle size={12} className="flex-none animate-spin text-[var(--txl)]" aria-label="The Butler is answering" /> : null}
        <ChevronRight size={14} className="flex-none text-[var(--txl)]" aria-hidden />
      </button>
      {open && createPortal(<ButlerSheet session={session} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

function ButlerSheet({ session, onClose }: { session: string; onClose: () => void }) {
  const q = useBoard(session);
  const qc = useQueryClient();
  const open = useOpenChat();
  const { openAtTurn } = useChat();
  const [showDone, setShowDone] = useState(false);
  const [err, setErr] = useState("");
  const trouble = troubleOf(q.error);
  const board = q.data;
  const groups = groupTasks(board?.tasks ?? []);
  // It reads Git, so slower than the board and only while the sheet is up.
  const oq = useQuery({ queryKey: ["butler-overlap", session], queryFn: () => api.butlerOverlap(session),
    refetchInterval: 15_000, retry: false, enabled: !!board?.butler && !trouble });
  const overlap = trouble || oq.isError ? undefined : oq.data;
  const [jump, setJump] = useState("");
  const reveal = (t: OverlapSide) => {
    if (groups.some((g) => g.key === "finished" && g.tasks.some((x) => x.id === t.id))) setShowDone(true);
    setJump(t.id);
  };
  // The Retrospective (RetroSheet) takes the body's place; it opens on its own when one is open.
  const [retro, setRetro] = useState<boolean>(() => !!q.data?.retro?.id);
  const [highlights, setHighlights] = useState(false);
  const [updates, setUpdates] = useState(false);
  const [follow, setFollow] = useState(false);
  const seenRetro = useRef(q.data?.retro?.id ?? "");
  useEffect(() => {
    const id = board?.retro?.id ?? "";
    if (id && id !== seenRetro.current) { seenRetro.current = id; setRetro(true); }
  }, [board?.retro?.id]);
  const go = (sid: string, project?: string | null) => { open(sid, project); onClose(); };
  // A passage's chat, then its turn once that chat is the one open (lib/chat jumpToTurn pages it in).
  const goTo = (sid: string, turn?: string) => {
    const project = sid === session ? null : board?.tasks.find((t) => t.session === sid)?.project;
    if (turn) openAtTurn(sid, turn, project);
    else open(sid, project);
    onClose();
  };
  const clear = async () => {
    setErr("");
    try { qc.setQueryData(boardKey(session), await api.butlerClear(session)); }
    catch (e) { setErr((e as Error).message); }
  };
  return (
    <div className="bt-scrim" onClick={onClose}>
      <div className="bt-sheet" role="dialog" aria-label="Butler board" onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-center pb-0.5 pt-2"><span className="h-1 w-9 rounded-full bg-[var(--ac-22)]" /></div>
        <div className="bt-sheet-h">
          <ConciergeBell size={14} className="flex-none text-[var(--butler,var(--acc))]" aria-hidden />
          <span className="bt-cap">BUTLER</span>
          <span className="bt-sheet-t">{board?.butler?.title ?? ""}</span>
          {trouble === "offline" ? <span className="bt-off">offline</span> : null}
          {board?.max_running ? <span className="bt-cap bt-dim" title="Tasks that run at once">{stripParts(board.tasks).working}/{board.max_running}</span> : null}
          {board?.followups && <button type="button" className="dg-btn bt-retro" data-on={follow || undefined}
            aria-pressed={follow} onClick={() => { setRetro(false); setUpdates(false); setFollow(!follow); }}>
            Follow-ups{board.followups.yours > 0 && <b>{board.followups.yours}</b>}
          </button>}
          {board?.updates && <button type="button" className="dg-btn bt-retro" data-on={updates || undefined}
            aria-pressed={updates} onClick={() => { setRetro(false); setFollow(false); setHighlights(false); setUpdates(!updates); }}>
            Updates{board.updates.unread > 0 && <b>{board.updates.unread}</b>}
          </button>}
          {board?.butler ? (
            <button type="button" className="dg-btn bt-retro" data-on={(!updates && !follow && retro) || undefined} onClick={() => { setUpdates(false); setFollow(false); setRetro(updates || follow || !retro); }}
              aria-label={board.retro?.id ? `Retro: ${board.retro.handled ?? 0} of ${board.retro.total ?? 0} handled` : "Start a retro"}>
              <RotateCcw size={12} aria-hidden />Retro{board.retro?.state === "building" ? "…" : board.retro?.id ? <b>{board.retro.handled ?? 0}/{board.retro.total ?? 0}</b> : null}
            </button>
          ) : null}
          <button type="button" className="bt-x" onClick={onClose} aria-label="Close"><X size={16} aria-hidden /></button>
        </div>
        <div className="bt-body">
          {follow ? <ButlerFollowups key={session} session={session} onBack={() => setFollow(false)} onOpen={goTo}
            onChanged={() => void qc.invalidateQueries({ queryKey: boardKey(session) })} />
            : updates ? <ButlerUpdates key={session} session={session} highlights={highlights} canSave={!!board?.followups} onOpen={go} onBack={() => setUpdates(false)}
            onRead={() => void qc.invalidateQueries({ queryKey: boardKey(session) })} />
            : retro ? <RetroSheet session={session} off={board?.retro?.id ? undefined : board?.retro_off} onBoard={() => setRetro(false)} onOpenChat={(sid) => go(sid)} /> : <>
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
          {!!board?.followups?.yours && <button type="button" className="bu-highlight" onClick={() => setFollow(true)}>
            <b>{board.followups.yours === 1 ? "1 follow-up is yours" : `${board.followups.yours} follow-ups are yours`} ›</b>{board.followups.first}
          </button>}
          {board?.updates?.highlight && <button type="button" className="bu-highlight"
            onClick={() => { setHighlights(true); setUpdates(true); }}>
            <b>Unread finding ›</b>{board.updates.highlight}
          </button>}
          {board?.retro?.due?.length ? <p className="bt-due">◷ {board.retro.due.length} you set aside {board.retro.due.length === 1 ? "is" : "are"} due: back in your next retro.</p> : null}
          {trouble ? <p className="bt-trouble" role="status">{TROUBLE[trouble]}</p> : null}
          {board?.note ? <p className="bt-note">{board.note}</p> : null}
          {err ? <p className="bt-trouble" role="alert">{err}</p> : null}
          {!board && !trouble ? <p className="bt-empty">Reading the board…</p> : null}
          {board && !board.tasks.length && !board.health?.archived ? (
            <p className="bt-empty">No tasks yet. Tell the Butler what needs doing; it starts each piece of work in a chat of its own, and they show here.</p>
          ) : null}
          {board?.locks ? <Limits at={board.locks} tasks={board.tasks} onOpen={go} /> : null}
          {groups.map((g) => {
            const finished = g.key === "finished";
            return (
              <section key={g.key} className="bt-group" data-group={g.key}>
                <div className="bt-group-h">
                  {finished ? (
                    <button type="button" className="bt-fold" aria-expanded={showDone} onClick={() => setShowDone((v) => !v)}>
                      {showDone ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />}
                      {GROUP_LABEL[g.key]} <span>{g.tasks.length}</span>
                      {g.tasks.some(unconfirmed) ? <span className="bt-unsure">{unsureWord(g.tasks)}</span> : null}
                    </button>
                  ) : <span>{GROUP_LABEL[g.key]} <span>{g.tasks.length}</span></span>}
                  {finished ? <button type="button" className="dg-btn bt-clear" onClick={() => void clear()}>Clear</button> : null}
                </div>
                {!finished || showDone ? (
                  <ul className="bt-list">
                    {g.tasks.map((t) => <TaskRow key={t.id} butler={session} t={t} onOpen={go}
                      overlaps={overlapsOf(overlap, t.id)} unsure={uncheckedOf(overlap, t.id)} onReveal={reveal}
                      jump={jump === t.id} onJumped={() => setJump("")} />)}
                  </ul>
                ) : null}
              </section>
            );
          })}
          </>}
        </div>
      </div>
    </div>
  );
}

/** What the Butler limits (bridge/butler_locks.py): a line per name, its users and its queue a tap away.
 *  It comes with the board, and only with a limit set. */
function Limits({ at, tasks, onOpen }: { at: ButlerLocks; tasks: ButlerTask[]; onOpen: (sid: string, project?: string | null) => void }) {
  const now = Date.now() / 1000;
  const row = (s: ButlerSlot) => {
    const l = slotLine(s, now), t = tasks.find((x) => x.id === s.task);
    return (
      <li key={`${l.word}${s.id}`} data-warn={l.warn || undefined}>
        <span className="bt-lk-w">{l.word}</span>
        <span className="bt-lk-t">
          {t?.session ? <button type="button" onClick={() => onOpen(t.session as string, t.project)}>{l.who} <ArrowUpRight size={12} aria-hidden /></button> : l.who}
          <small>{l.more}</small>
        </span>
      </li>
    );
  };
  return (
    <section className="bt-locks" aria-label="Limits">
      {at.locks.map((lk) => {
        const l = lockLine(lk), rows = [...lk.held, ...lk.lost, ...lk.waiting];
        return (
          <details key={lk.name}>
            <summary>
              <Gauge size={13} aria-hidden /><b>{lk.name}</b><span>{l.use}</span>
              {l.line ? <span className="bt-lk-q">{l.line}</span> : null}
              {l.warn ? <span className="bt-lk-warn">{l.warn}</span> : null}
              <ChevronDown size={13} aria-hidden className="bt-lk-cv" />
            </summary>
            {lk.note ? <p>{lk.note}</p> : null}
            {rows.length ? <ul>{rows.map(row)}</ul> : <p>Free. Nobody uses it or waits.</p>}
          </details>
        );
      })}
      {at.unenforced.map((u) => <p key={u.node} className="bt-lk-warn">{unenforcedLine(u)}</p>)}
    </section>
  );
}

// ---------------------------------------------------------------------------
// One task
// ---------------------------------------------------------------------------

function Bar({ t }: { t: ButlerTask }) {
  const segs = segments(t.plan);
  if (!segs.length) return null;
  return (
    <span className="bt-bar" role="img" aria-label={`${progressText(t.plan)} steps done`}>
      <span className="bt-segs">{segs.map((s, i) => <i key={i} data-s={s} />)}</span>
      <span className="bt-frac">{progressText(t.plan)}</span>
    </span>
  );
}

function StepIcon({ status, size = 13 }: { status: StepStatus; size?: number }) {
  if (status === "in_progress") return <LoaderCircle size={size} className="animate-spin" style={{ color: "var(--acc)" }} aria-label="in progress" />;
  if (status === "completed") return <Check size={size} style={{ color: "var(--ok)" }} aria-label="done" />;
  if (status === "skipped") return <Minus size={size} style={{ color: "var(--txl)" }} aria-label="skipped" />;
  return <Circle size={size} strokeWidth={1.5} style={{ color: "var(--txl)" }} aria-label="to do" />;
}

function Steps({ steps }: { steps: PlanStep[] }) {
  return (
    <ol className="bt-steps">
      {steps.map((s, i) => (
        <li key={s.id || i} data-s={s.status}>
          <span className="bt-step"><StepIcon status={s.status} /><span>{s.title}</span></span>
          {s.note ? <small>{s.note}</small> : null}
          {s.substeps?.length ? (
            <ol className="bt-subs">
              {s.substeps.map((x, j) => (
                <li key={j} data-s={x.status}><span className="bt-step"><StepIcon status={x.status} size={11} /><span>{x.title}</span></span></li>
              ))}
            </ol>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

function TaskRow({ butler, t, onOpen, overlaps, unsure, onReveal, jump, onJumped }: {
  butler: string; t: ButlerTask; onOpen: (sid: string, project?: string | null) => void;
  overlaps: MyOverlap[]; unsure: string; onReveal: (t: OverlapSide) => void; jump: boolean; onJumped: () => void;
}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (!jump) return;
    setOpen(true);
    row.current?.scrollIntoView({ block: "start" });
    row.current?.querySelector<HTMLElement>(".bt-head")?.focus();
    onJumped();
  }, [jump, onJumped]);
  const [telling, setTelling] = useState(false);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const where = whereText(t);
  const pr = prText(t);
  const wait = checksWait(t);
  const move = async (state: "done" | "cancelled") => {
    setBusy(true);
    setErr("");
    try { qc.setQueryData(boardKey(butler), await api.butlerTask(butler, t.id, state)); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); setSure(false); }
  };
  return (
    <li ref={row} className="bt-task" data-live={t.live} data-unsure={unconfirmed(t) || undefined}>
      <button type="button" className="bt-head" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Glyph live={t.live} />
        <span className="bt-main">
          <span className="bt-title"><b>#{t.seq}</b> {t.title}</span>
          <span className="bt-meta">
            {where ? <span className="bt-chip">{where}</span> : null}
            {overlaps.length ? <span className="bt-chip bt-ovl"><TriangleAlert size={11} aria-hidden />May overlap {withWhom(overlaps)}</span> : null}
            {t.label ? <span className="bt-label">{t.label}</span> : null}
          </span>
          <Bar t={t} />
        </span>
        {open ? <ChevronDown size={14} className="bt-chev" aria-hidden /> : <ChevronRight size={14} className="bt-chev" aria-hidden />}
      </button>

      <TaskDesigns t={t} onOpen={onOpen} />

      {/* A card is never folded away: it's why the task is in NEEDS YOU. */}
      {t.cards.map((c) => <BoardCard key={c.request_id} butler={butler} t={t} c={c} onOpen={onOpen} />)}

      {open ? (
        <div className="bt-more">
          {wait ? (
            <p className="bt-line">Waiting for {wait.commands.map((c, i) => <Fragment key={i}>{i ? ", " : ""}<code>{c}</code></Fragment>)}. Then: {wait.then}</p>
          ) : null}
          {overlaps.length || unsure ? <OverlapNote mine={overlaps} unsure={unsure} onReveal={onReveal} /> : null}
          {t.plan?.steps.length ? <Steps steps={t.plan.steps} /> : <p className="bt-dim bt-small">{t.session ? "No plan yet." : "Not started yet."}</p>}
          {t.line ? <p className="bt-line">{t.line}</p> : null}
          {pr || t.branch ? (
            <div className="bt-git">
              {t.pr ? (
                <a className="bt-chip bt-pr" href={t.pr.url} target="_blank" rel="noreferrer" data-bad={t.pr.checks?.failed ? "" : undefined}>
                  <GitPullRequest size={11} aria-hidden />{pr}<ArrowUpRight size={11} aria-hidden />
                </a>
              ) : null}
              {t.branch && (t.pr || t.branch !== pr) ? (
                <span className="bt-chip" data-bad={t.branch === t.base ? "" : undefined}>
                  <GitBranch size={11} aria-hidden />{t.branch}{t.ahead ? ` +${t.ahead}` : ""}
                </span>
              ) : !t.pr && pr ? <span className="bt-chip" data-bad={t.branch === t.base ? "" : undefined}><GitBranch size={11} aria-hidden />{pr}</span> : null}
            </div>
          ) : null}
          {err ? <p className="bt-trouble" role="alert">{err}</p> : null}
          <div className="bt-acts">
            {t.session ? (
              <button type="button" className="dg-btn" onClick={() => onOpen(t.session as string, t.project)}>
                Open chat <ArrowUpRight size={12} aria-hidden />
              </button>
            ) : null}
            {canTell(t) ? <button type="button" className="dg-btn" aria-pressed={telling} onClick={() => setTelling((v) => !v)}>Tell…</button> : null}
            {isOpen(t) ? <button type="button" className="dg-btn" disabled={busy} onClick={() => void move("done")}>Mark done</button> : null}
            {isOpen(t) ? (
              <button type="button" className="dg-btn bt-danger" disabled={busy} onClick={() => (sure ? void move("cancelled") : setSure(true))}>
                {sure ? "Cancel it?" : "Cancel"}
              </button>
            ) : null}
          </div>
          {telling ? <Tell butler={butler} t={t} onDone={() => setTelling(false)} /> : null}
        </div>
      ) : null}
    </li>
  );
}

/** The files this task and another both changed, with a link to the other's row. The inspector is the
 *  dashboard's; here each task's chat is one tap further, on its row. */
function OverlapNote({ mine, unsure, onReveal }: { mine: MyOverlap[]; unsure: string; onReveal: (t: OverlapSide) => void }) {
  return (
    <div className="bt-ovn" data-quiet={mine.length ? undefined : ""} role="note" aria-label="Possible file overlap">
      {mine.map(({ other, pair }) => (
        <section key={other.id}>
          <button type="button" className="dg-btn" onClick={() => onReveal(other)}>
            <TriangleAlert size={13} aria-hidden /><span>May overlap #{other.seq} {other.title}</span><ChevronRight size={12} aria-hidden />
          </button>
          <ul>{pair.files.slice(0, 5).map((f) => <li key={f.path + fileWord(f)}>{fileWord(f)}</li>)}</ul>
          {pair.count > 5 ? <p>and {pair.count - 5} more of {filesWord(pair.count)}</p> : null}
          {pair.notes.map((n) => <p key={n}>{n}</p>)}
        </section>
      ))}
      {mine.length ? <p>{OVERLAP_HINT}</p> : null}
      {unsure ? <p>Overlap not fully checked. {unsure}</p> : null}
    </div>
  );
}

/** The task's design, under its row and never folded away. The phone's design view belongs to the open
 *  chat (your comments go to it), so this opens the task's chat with the design over it: Close leaves
 *  you there, with ButlerOfLink's way back. */
function TaskDesigns({ t, onOpen }: { t: ButlerTask; onOpen: (sid: string, project?: string | null) => void }) {
  const [all, setAll] = useState(false);
  const { here, away } = designsOf(t);
  const desk = t.designs?.some((d) => d.node);
  if (!here.length) return away ? <p className="bt-design bt-dim bt-small"><Palette size={12} aria-hidden /> Its design is on {away}: open it {desk ? "from the dashboard" : "in Mystical there"}.</p> : null;
  const show = (d: ButlerDesign) => {
    onOpen(d.session, t.project);
    window.dispatchEvent(new CustomEvent("mystical:design", { detail: { board: d.board } }));
  };
  return (
    <div className="bt-design bt-acts">
      <button type="button" className="dg-btn" aria-label={`Preview design: ${here[0].title}, task #${t.seq}`} onClick={() => show(here[0])}>
        <Palette size={13} aria-hidden />Preview design
      </button>
      {here.length > 1 ? (
        <button type="button" className="dg-btn" aria-expanded={all} onClick={() => setAll((v) => !v)}>
          All {here.length}{all ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />}
        </button>
      ) : null}
      {all ? here.map((d) => (
        <button key={`${d.session}:${d.board}`} type="button" className="dg-btn bt-design-one" onClick={() => show(d)}>{designLabel(d)}</button>
      )) : null}
    </div>
  );
}

function Tell({ butler, t, onDone }: { butler: string; t: ButlerTask; onDone: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const send = async () => {
    if (!text.trim()) return;
    setBusy(true);
    setErr("");
    try { await api.butlerTell(butler, t.id, text.trim()); onDone(); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <div className="bt-tell">
      <textarea rows={3} value={text} autoFocus onChange={(e) => setText(e.target.value)}
        placeholder={`Tell #${t.seq} something: it reaches its chat as a message`} />
      {err ? <p className="bt-trouble" role="alert">{err}</p> : null}
      <div className="bt-acts">
        <button type="button" className="dg-btn" onClick={onDone}>Never mind</button>
        <button type="button" className="dg-send" disabled={busy || !text.trim()} onClick={() => void send()}>Send</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// A child's card, on the board
// ---------------------------------------------------------------------------

async function answer(qc: QueryClient, butler: string, t: ButlerTask, c: TaskCard,
  body: { behavior?: "allow" | "deny"; answers?: AnswerSelection[] }): Promise<boolean> {
  try {
    await api.butlerRespond({ session_id: butler, task: t.id, request_id: c.request_id, ...body });
    void qc.invalidateQueries({ queryKey: boardKey(butler) });
    return true;
  } catch {
    // 409: answered elsewhere (its chat, the dashboard) or the turn ended. The next board says which.
    void qc.invalidateQueries({ queryKey: boardKey(butler) });
    return false;
  }
}

function BoardCard({ butler, t, c, onOpen }: {
  butler: string; t: ButlerTask; c: TaskCard; onOpen: (sid: string, project?: string | null) => void;
}) {
  const qc = useQueryClient();
  const detail = c.input && Object.keys(c.input).length ? JSON.stringify(c.input, null, 2) : undefined;
  return (
    <div className="bt-card">
      {t.session ? (
        <button type="button" className="bt-who" onClick={() => onOpen(t.session as string, t.project)}>
          Task #{t.seq} · {t.session_title || t.title} <ArrowUpRight size={12} aria-hidden />
        </button>
      ) : <span className="bt-who">Task #{t.seq} · {t.title}</span>}
      {c.kind === "question" && c.questions?.length ? (
        <QuestionCard questions={c.questions} requestId={c.request_id} active
          onSubmit={(answers) => answer(qc, butler, t, c, { answers })} />
      ) : (
        <PermissionCard toolName={c.tool_name} summary={c.summary} detail={c.kind === "permission" && !c.summary ? detail : undefined} target={c.target} active
          command={commandOf(c)} unclear={isUnclear(c)} of={{ session: t.session, job: c.job_id ?? "", request: c.request_id }} board={c}
          onAllow={() => answer(qc, butler, t, c, { behavior: "allow" })}
          onDeny={() => answer(qc, butler, t, c, { behavior: "deny" })} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// A task's chat links back, and the run menu's row
// ---------------------------------------------------------------------------

/** In a Butler's task: "Task #3 of <Butler> ↗", which opens the Butler. */
export function ButlerOfLink({ of }: { of: NonNullable<SessionBrief["butler_of"]> }) {
  const qc = useQueryClient();
  const open = useOpenChat();
  // The Butler's project, from the machine-wide list when it's there: the Butler may sit in another repo.
  const all = qc.getQueryData<{ sessions: SessionBrief[] }>(["sessions-all"]);
  const project = all?.sessions.find((s) => s.id === of.butler)?.project ?? null;
  return (
    <button type="button" className="ag-back bt-of" onClick={() => open(of.butler, project)}>
      <ConciergeBell size={14} className="flex-none" aria-hidden />
      <span>Task #{of.seq} of {of.title || "the Butler"}</span>
      <ArrowUpRight size={13} className="flex-none" aria-hidden />
    </button>
  );
}

/** BUTLER in the run settings: make this chat the Butler, or stop. Not offered in a helper or in a
 *  Butler's own task (the bridge refuses both: bridge/butler.py refusal). */
export function ButlerMenuRow({ brief }: { brief: SessionBrief }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [on, setOn] = useState<boolean | null>(null);
  const is = on ?? !!brief.butler;
  const flip = async () => {
    setBusy(true);
    setErr("");
    try {
      if (is) await api.butlerStepDown(brief.id);
      else qc.setQueryData(boardKey(brief.id), await api.butlerElevate(brief.id));
      setOn(!is);
      void qc.invalidateQueries({ queryKey: ["sessions"] });
      void qc.invalidateQueries({ queryKey: ["sessions-all"] });
    } catch (e) {
      setErr(e instanceof ApiError && e.status === 404 ? "This bridge is older than the Butler: restart it." : (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="px-1 pb-1.5">
      <div className="px-1 py-1 text-[10px] tracking-[1.5px] text-muted-foreground">BUTLER</div>
      <button type="button" className="bt-menu" disabled={busy} onClick={() => void flip()}>
        <ConciergeBell size={14} className="flex-none" aria-hidden />
        <span className="min-w-0 flex-1 text-left">
          {is ? "Stop being the Butler" : "Make this chat the Butler"}
          <small>{is ? "Its tasks keep running and stay on its board." : "It starts work in chats of its own and passes on their questions."}</small>
        </span>
      </button>
      {err ? <div className="mt-1 px-1 text-[11px]" style={{ color: "var(--err)" }}>{err}</div> : null}
    </div>
  );
}

/** The 🛎 a Butler chat wears in a list. */
export function ButlerMark(): ReactNode {
  return <span className="bt-mark" title="Butler" aria-label="Butler">🛎</span>;
}
