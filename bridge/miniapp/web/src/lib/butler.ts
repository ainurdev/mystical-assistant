/** The Butler board's pure half (bridge/butler.py): the task shapes the bridge sends, how they
 *  group on the phone, the strip's one line and a task's progress. The Mini App's components
 *  (components/ButlerBoard.tsx) only draw what these return, so the check covers the decisions.
 *
 *  Grouped by what you'd do about it, not by the bridge's state column: a running task with a
 *  card is NEEDS YOU whatever else it is, a running task waiting on CI is still IN PROGRESS
 *  (it holds a slot), and a task whose state is `waiting` has not started at all, so it sits
 *  with the queued ones under WAITING TO START. `live` says which: the same word, "waiting",
 *  means "on another task first" with state waiting and "on CI, a PR, a timer" with state running.
 *
 *  Why not mirror the dashboard's grouping file: the dashboard is being built in parallel and a
 *  phone shows one column, so the order here is the phone's own (needs first, finished last). */

export type TaskState = "waiting" | "queued" | "running" | "done" | "failed" | "cancelled";
export type TaskLive =
  | "waiting" | "queued" | "starting" | "working" | "needs" | "parked" | "stopped" | "stalled"
  | "done" | "failed" | "cancelled";
export type StepStatus = "pending" | "in_progress" | "completed" | "skipped";

export interface PlanStep {
  id: string;
  title: string;
  status: StepStatus;
  note?: string;
  substeps?: { title: string; status: StepStatus }[];
}
export interface TaskPlan { done: number; total: number; steps: PlanStep[] }

export interface TaskCard {
  request_id: string;
  kind: "question" | "permission";
  tool_name: string;
  summary?: string;
  target?: import("./api").SpawnTargetInfo;
  questions?: import("./api").Question[];
  input?: Record<string, unknown>;
  /** A command's card: its text whole and what's known of it (lib/shellview commandOf). */
  detail?: string;
  cmd?: import("./shellview").CommandMeta;
  explain?: import("./cmdexplain").Explain;
  unclear?: boolean;
  at?: number;
  job_id?: string;
}

export interface TaskPR {
  number: number;
  url: string;
  state?: string;
  draft?: boolean;
  checks?: { passed: number; failed: number; pending: number };
}

/** A board a task published with show_design (bridge/butler_designs.py), in the chat that holds it.
 *  `away`: it is on that machine, so it can't open here; with `node`, the dashboard can open it. */
export interface ButlerDesign { board: string; session: string; title: string; pages: number; at: number; away?: string; node?: string }

export interface ButlerTask {
  id: string;
  seq: number;
  title: string;
  brief?: string;
  project: string;
  project_name: string;
  node?: string | null;
  node_name: string;
  flow?: string | null;
  after?: string | null;
  state: TaskState;
  live: TaskLive;
  label: string;
  session: string | null;
  session_title: string;
  note?: string | null;
  created?: number;
  started?: number | null;
  updated?: number;
  plan: TaskPlan | null;
  cards: TaskCard[];
  branch: string;
  base: string;
  ahead: number | null;
  pr: TaskPR | null;
  line: string;
  own_checkout: boolean | null;
  /** Only while it waits for its own checks (`live` waiting; bridge/check_waits.py). */
  wait?: { kind: "checks"; checks: { id: string; command: string; since?: number; held_up?: "waiting" | "unreachable" | "room" }[]; then: string; since: number | null };
  /** Only on a cancelled task that ran on another machine: whether that one confirmed that its checks
   *  can't wake the task. `label` says it in words when it hasn't. */
  cancel?: { state: "confirmed" | "asking" | "unreachable" | "refused" | "older"; line: string };
  /** Newest first. Absent: it has none, or the bridge is from before them. */
  designs?: ButlerDesign[];
}

/** One use of a limited name, or a place in its line (bridge/butler_locks.py board()). No `seq`: the Butler's own. */
export interface ButlerSlot {
  id: number; session: string; task?: string | null; seq: number | null; title: string; kind: "manual" | "check"; label: string; node_name: string;
  /** offered: its turn came, its agent hasn't taken it yet. */
  state?: "held" | "offered" | "waiting"; since?: number; granted?: number | null;
  /** Its machine isn't answering: whether it still runs isn't known. */
  unconfirmed?: boolean;
  /** Its place in line; null while `asleep`, when it let its turn pass and is skipped until it asks again. */
  position?: number | null; asleep?: boolean;
  /** Only in `lost`: when its slot was given up, and why. */
  at?: number; why?: string;
}
export interface ButlerLock { name: string; limit: number; note: string; used: number; over: number; held: ButlerSlot[]; waiting: ButlerSlot[]; lost: ButlerSlot[] }
/** The limits in force. Absent with none set, and from a bridge older than this. */
export interface ButlerLocks { locks: ButlerLock[]; unenforced: { node: string; name: string; why: string; tasks: number[] }[] }

export interface ButlerBoard {
  locks?: ButlerLocks;
  health?: { turns: number; capacity: number; archived: number; context: number | null; compactions: number };
  updates?: { unread: number; highlight?: string };
  /** What is still owed (bridge/butler_followups.py). Absent from an older bridge. */
  followups?: import("./followups").FollowCounts;
  butler: { id: string; title: string; since?: number | null; by?: string | null; busy: boolean } | null;
  tasks: ButlerTask[];
  counts?: Record<string, number>;
  needs?: number;
  max_running?: number;
  note?: string;
  error?: string;
  /** The open Retrospective's progress (bridge/retro.py summary). */
  retro?: import("./retro").RetroSummary | null;
  /** Set when the Butler's machine runs a Mystical without the Retrospective: why Start is shut. */
  retro_off?: string;
}

export type GroupKey = "needs" | "progress" | "waiting" | "finished";
export const GROUP_LABEL: Record<GroupKey, string> = {
  needs: "Needs you", progress: "In progress", waiting: "Waiting to start", finished: "Finished",
};
const ORDER: GroupKey[] = ["needs", "progress", "waiting", "finished"];

/** Which group a task sits in. */
export function groupOf(t: Pick<ButlerTask, "state" | "live" | "cards">): GroupKey {
  if (t.state === "done" || t.state === "failed" || t.state === "cancelled") return "finished";
  if (t.cards.length || t.live === "needs") return "needs";
  if (t.state === "waiting" || t.state === "queued") return "waiting";
  return "progress";
}

/** The board in groups, each in a useful order: open ones by their number (the order you asked
 *  for them), finished ones newest first. Empty groups are left out. */
export function groupTasks<T extends ButlerTask>(tasks: readonly T[]): { key: GroupKey; tasks: T[] }[] {
  const by = new Map<GroupKey, T[]>();
  for (const t of tasks) {
    const k = groupOf(t);
    by.set(k, [...(by.get(k) ?? []), t]);
  }
  return ORDER.filter((k) => by.has(k)).map((k) => {
    const list = by.get(k) as T[];
    list.sort(k === "finished"
      ? (a, b) => (b.updated ?? 0) - (a.updated ?? 0) || b.seq - a.seq
      : (a, b) => a.seq - b.seq);
    return { key: k, tasks: list };
  });
}

/** The strip's line: "3 working · 1 needs you · 2 waiting", or what's left when nothing's open.
 *  `needs` counts tasks, not cards: one task with two cards is still one thing to go to. */
export function stripParts(tasks: readonly ButlerTask[]): { needs: number; working: number; waiting: number; finished: number } {
  let needs = 0, working = 0, waiting = 0, finished = 0;
  for (const t of tasks) {
    const g = groupOf(t);
    if (g === "needs") needs++;
    else if (g === "progress") working++;
    else if (g === "waiting") waiting++;
    else finished++;
  }
  return { needs, working, waiting, finished };
}

/** The strip's words in pieces, so the one that needs you can wear its colour. */
export function stripBits(tasks: readonly ButlerTask[]): { k: GroupKey | "none"; text: string }[] {
  if (!tasks.length) return [{ k: "none", text: "No tasks yet" }];
  const p = stripParts(tasks);
  const bits: { k: GroupKey | "none"; text: string }[] = [];
  if (p.working) bits.push({ k: "progress", text: `${p.working} working` });
  if (p.needs) bits.push({ k: "needs", text: `${p.needs} needs you` });
  if (p.waiting) bits.push({ k: "waiting", text: `${p.waiting} waiting` });
  return bits.length ? bits : [{ k: "finished", text: `${p.finished} finished` }];
}

export const stripText = (tasks: readonly ButlerTask[]): string => stripBits(tasks).map((b) => b.text).join(" · ");

/** A plan as segments, one per step, for the bar: done (completed or skipped), now (in_progress),
 *  todo. With no plan the bar shows nothing; a plan the bridge counted differently from its
 *  steps trusts the steps. */
export type Seg = "done" | "now" | "todo" | "skip";
export function segments(plan: TaskPlan | null | undefined): Seg[] {
  if (!plan || !plan.steps?.length) return [];
  return plan.steps.map((s) =>
    s.status === "completed" ? "done" : s.status === "skipped" ? "skip" : s.status === "in_progress" ? "now" : "todo");
}

/** "3/7", from the steps (completed and skipped both count, as the bridge's `done` does). */
export function progressText(plan: TaskPlan | null | undefined): string {
  const s = segments(plan);
  if (!s.length) return "";
  return `${s.filter((x) => x === "done" || x === "skip").length}/${s.length}`;
}

/** What a task that ended its turn only for its own checks waits for: "Waiting for `npm test`. Then:
 *  report." Null for any other wait, and from a bridge older than this. */
export function checksWait(t: Pick<ButlerTask, "live" | "wait">): { commands: string[]; then: string } | null {
  if (t.live !== "waiting" || t.wait?.kind !== "checks") return null;
  return { commands: t.wait.checks.map((c) => c.command), then: t.wait.then };
}

/** A cancelled task whose other machine hasn't confirmed: a check there may still wake it. */
export const unconfirmed = (t: Pick<ButlerTask, "state" | "cancel">): boolean =>
  t.state === "cancelled" && !!t.cancel && t.cancel.state !== "confirmed";
/** What the folded Finished group says of them: "· cancel unconfirmed", "· 2 cancels unconfirmed". */
export const unsureWord = (tasks: readonly ButlerTask[]): string => {
  const n = tasks.filter(unconfirmed).length;
  return n ? `· ${n > 1 ? `${n} cancels` : "cancel"} unconfirmed` : "";
};

/** A limit's one line on the board: how full it is, who waits, and what isn't certain about it. */
export function lockLine(l: ButlerLock): { use: string; line: string; warn: string } {
  const unsure = l.held.filter((s) => s.unconfirmed).length;
  return {
    use: `${l.used} of ${l.limit} in use`,
    line: l.waiting.length ? `${l.waiting.length} waiting` : "",
    warn: [l.over ? `${l.over} over the limit` : "", unsure ? `${unsure} unconfirmed` : "", l.lost.length ? `${l.lost.length} lost` : ""]
      .filter(Boolean).join(" · "),
  };
}

const ago = (since: number | null | undefined, now: number): string => {
  if (!since) return "";
  const m = Math.floor(Math.max(0, now - since) / 60);
  return m < 1 ? "under a minute" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

/** One user of a limited name, or one that waits: how it stands, whose it is, and the rest in small. `now` in seconds. */
export function slotLine(s: ButlerSlot, now: number): { word: string; who: string; more: string; warn: boolean } {
  const lost = s.at !== undefined;
  const word = lost ? "Lost" : s.state === "waiting" ? (s.asleep ? "Paused" : `${s.position ?? "?"} in line`)
    : s.state === "offered" ? "Offered" : "In use";
  const how = lost ? "its slot was given up, it may still run" : s.unconfirmed ? "that machine isn't answering, it may still run"
    : s.asleep ? "let its turn pass, skipped until it asks again" : "";
  return {
    word, who: s.seq ? `#${s.seq} ${s.title}` : s.title || "The Butler", warn: lost || !!s.unconfirmed,
    more: [s.label, s.node_name ? `on ${s.node_name}` : "", ago(lost ? s.at : s.state === "waiting" ? s.since : s.granted, now) + (lost ? " ago" : ""), how]
      .filter(Boolean).join(" · "),
  };
}

/** Where the limits don't hold now: "Not enforced on homelab for #3: …". */
export const unenforcedLine = (u: ButlerLocks["unenforced"][number]): string =>
  `Not enforced on ${u.name} for ${u.tasks.map((n) => `#${n}`).join(", ")}: ${u.why}`;

/** The task's PR, or its branch, in a few words: "PR #12 ✓", "PR #12 · 2 failing", "feat/x +3". */
export function prText(t: Pick<ButlerTask, "pr" | "branch" | "base" | "ahead">): string {
  if (t.pr) {
    const c = t.pr.checks;
    const tail = !c ? "" : c.failed ? ` · ${c.failed} failing` : c.pending ? " · checks running" : c.passed ? " ✓" : "";
    const st = t.pr.state && t.pr.state.toLowerCase() !== "open" ? ` ${t.pr.state.toLowerCase()}` : t.pr.draft ? " draft" : "";
    return `PR #${t.pr.number}${st}${tail}`;
  }
  if (!t.branch) return "";
  if (t.branch === t.base) return `on ${t.base}!`;
  return t.ahead ? `${t.branch} +${t.ahead}` : t.branch;
}

/** Can the board still move it: Mark done and Cancel are for open tasks, Tell for a running one
 *  with a session, Open chat for any task that has one. */
export const isOpen = (t: Pick<ButlerTask, "state">) => t.state === "waiting" || t.state === "queued" || t.state === "running";
export const canTell = (t: Pick<ButlerTask, "state" | "session">) => t.state === "running" && !!t.session;

/** Where the work is: the project, and the machine when it isn't this one. */
export function whereText(t: Pick<ButlerTask, "project_name" | "node_name">): string {
  return [t.project_name, t.node_name ? `@${t.node_name}` : ""].filter(Boolean).join(" ");
}

/** The Butler's quiet marker (bridge/butler_quiet.py): how a check-in ends when it has nothing for
 *  you. A word between the model and the bridge, so it never draws. */
const MARKER = "[butler:quiet]";
const HEAD = /^\s*\[butler:quiet\][ \t]*(?:\r?\n|$)/, TAIL = /(?:^|\n)[ \t]*\[butler:quiet\]\s*$/;

/** A check-in's words without a marker standing on the first or last line. Quoted or mid-sentence
 *  it is ordinary text. */
export function withoutMarker(text: string): string {
  if (!text.includes(MARKER)) return text;
  const out = text.replace(TAIL, "").replace(HEAD, "");
  return out === text ? text : out.trim();
}

type QuietEvent = { type: string; result?: string; text?: string; is_error?: boolean };
type QuietTurn = { sent_by?: string | null; prompt?: string; status: string; events: QuietEvent[]; quiet?: boolean };

/** What a check-in did rather than said. Anything not here is for you and keeps its turn on screen,
 *  a kind of card this list has never heard of included. */
const MACHINERY = new Set(["tool", "tool_done", "thinking", "log", "background", "background_done", "background_set",
  "permission_resolved", "question_answered", "secret_answered", "retry", "ratelimit", "resume", "rule", "computer_state",
  "browser_mode", "quiet"]);
const wordsOf = (e: QuietEvent) => (e.type === "text" ? e.text : e.type === "result" ? e.result : undefined) ?? "";

/** Hide only an automatic, successful check-in with no user interjection or other public output. The
 *  marker comes as the text, the result or both (Codex leaves the result empty after a late tool). */
export function quietFollow(turn: QuietTurn): boolean {
  return turn.sent_by === "mystical:butler-follow" && turn.status === "done"
    && turn.events.some((e) => wordsOf(e).includes(MARKER))
    && turn.events.every((e) => e.type === "text" || e.type === "result" ? !e.is_error && !withoutMarker(wordsOf(e)).trim()
      : MACHINERY.has(e.type));
}

/** A check-in's turn as it draws: each marker's event becomes a `quiet` one, which draws nothing and
 *  keeps its place and seq (steers are anchored by index, pins by seq). `quiet` on the turn: nothing
 *  else in it is for you. */
function hushed<T extends QuietTurn>(turn: T): T {
  if (!turn.events.some((e) => wordsOf(e).includes(MARKER))) return turn;
  let cut = false;
  const events = turn.events.map((e) => {
    const said = wordsOf(e), rest = withoutMarker(said);
    if (rest === said || e.is_error) return e;
    cut = true;
    if (rest) return { ...e, [e.type]: rest };
    const { text: _t, result: _r, ...kept } = e;
    return { ...kept, type: "quiet" };
  });
  if (!cut) return turn;
  // An empty result beside a marker would draw an empty Answer.
  return { ...turn, quiet: quietFollow(turn),
    events: events.map((e) => (e.type === "result" && !e.is_error && !e.result?.trim() ? { ...e, type: "quiet" } : e)) };
}

const hushedTurns = new WeakMap<object, QuietTurn>();

/** The chat's turns with the quiet marker out of its check-ins, and out of the turns that carried one
 *  on after a restart, a limit or an error (sent as a resume). What you read is this; the store and
 *  the caches keep the model's own words. Untouched turns keep their identity, and so does the array. */
export function hideQuiet<T extends QuietTurn>(turns: T[]): T[] {
  let on = false, changed = false;
  const out = turns.map((t) => {
    on = t.sent_by === "mystical:butler-follow"
      || (on && (!t.sent_by || t.sent_by === "mystical:resume") && !!t.prompt?.startsWith("⏮"));
    if (!on) return t;
    let h = hushedTurns.get(t) as T | undefined;
    if (!h) hushedTurns.set(t, h = hushed(t));
    if (h !== t) changed = true;
    return h;
  });
  return changed ? out : turns;
}

/** A task's designs that open here, newest first, and the machine that has them when none does. */
export function designsOf(t: Pick<ButlerTask, "designs">): { here: ButlerDesign[]; away: string } {
  const all = t.designs ?? [];
  const here = all.filter((d) => !d.away);
  return { here, away: here.length ? "" : all[0]?.away ?? "" };
}
/** A design in the row's menu: its title, and its pages when there are several. */
export const designLabel = (d: ButlerDesign): string => (d.pages > 1 ? `${d.title} · ${d.pages} pages` : d.title);
