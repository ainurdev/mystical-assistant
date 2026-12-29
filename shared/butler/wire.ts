/**
 * What a desktop sends and takes on its Butler routes.
 *
 * Read from the source at 89bc66d1: bridge/butler.py (view, view_task, _cards, pins),
 * butler_updates.py, butler_recs.py, butler_followups.py, butler_overlap.py,
 * butler_locks.py and retro.py. Every object can carry more than its type says, and an
 * older desktop leaves parts out: `asBoard` fills those, so a screen needn't look twice.
 */
import type { Card } from "../node/index.ts";

export type TaskState = "waiting" | "queued" | "running" | "done" | "failed" | "cancelled";
/** What its chat does now. A newer desktop may say another word. */
export type TaskLive = "waiting" | "queued" | "starting" | "working" | "needs" | "parked" | "stopped" | "stalled" | "done" | "failed" | "cancelled" | (string & {});
export type StepStatus = "pending" | "in_progress" | "completed" | "skipped" | (string & {});
export interface Step { id: string; title: string; status: StepStatus; note: string; substeps: { title: string; status: StepStatus }[] }
export interface Plan { done: number; total: number; steps: Step[] }
export interface PullRequest { number: number; url: string; state: string; draft: boolean; checks: { passed: number; failed: number; pending: number } }
/** A card as the board has it: its input is cut, and it lacks `scopes`. Read it whole from its turn before anyone answers. */
export type BoardCard = Card & { job_id: string };

export interface Task {
  id: string;
  /** Its number on the board. It never changes. */
  seq: number;
  title: string;
  /** Cut at 400 characters. */
  brief: string;
  project: string;
  project_name: string;
  /** The machine it runs on, "" for the Butler's own. */
  node: string;
  node_name: string;
  after: string | null;
  state: TaskState;
  live: TaskLive;
  /** `live` in the desktop's words. */
  label: string;
  /**
   * Which attempt of the task this is: another one each time it is started again, and the same from being queued to its
   * end, whatever chat it gets. It can't be read: it is only compared, and sent back as it came. "" from a machine
   * that doesn't say, and then nothing here changes the task.
   */
  attempt: string;
  /** The chat of its current attempt. */
  session: string | null;
  session_title: string;
  note: string;
  created: number;
  started: number | null;
  updated: number;
  plan: Plan | null;
  cards: BoardCard[];
  branch: string;
  ahead: number | null;
  pr: PullRequest | null;
  /** The last line of its last message. */
  line: string;
  /** What it ended its turn to wait for, and what it does after. Only checks: any other wait has `label` alone. `held_up`: not begun yet. */
  wait: { checks: { id: string; command: string; held_up: string }[]; then: string } | null;
  /** Only on a cancelled task that ran on another machine. */
  cancel?: { state: "confirmed" | "asking" | "unreachable" | "refused" | "older"; line: string };
  /** Whole, as they came: shared/designBoards reads them (readTaskDesigns). `session` is the chat that made it. */
  designs?: { title: string; pages: number; away?: string; board?: string; session?: string }[];
}

export interface Slot {
  id: number; session: string | null; seq: number | null; title: string; label: string; node_name: string;
  state?: "held" | "offered" | "waiting"; since?: number; granted?: number | null;
  unconfirmed?: boolean; position?: number | null; asleep?: boolean; at?: number; why?: string;
}
export interface Limit { name: string; limit: number; note: string; used: number; over: number; held: Slot[]; waiting: Slot[]; lost: Slot[] }
export interface Limits { locks: Limit[]; unenforced: { node: string; name: string; why: string; tasks: number[] }[] }

export interface Board {
  /**
   * `former`: it is an ordinary chat again, and this is what its board was. Only to read.
   * `unstarted`: it runs on another machine, which has nothing of it before its first message. The desk (desk.ts)
   * lets it act only when the chat's row says too that it is a Butler.
   */
  butler: { id: string; title: string; name: string; busy: boolean; pinned: boolean; former: boolean; unstarted: boolean };
  tasks: Task[];
  max_running: number | null;
  updates: { unread: number; highlight?: string } | null;
  /** Null for a device that may not read the chat, and from an older desktop. */
  followups: { yours: number; agents: number; later: number; first?: string } | null;
  locks: Limits | null;
  retro: { id?: string; seq?: number; state?: "building" | "ready"; total?: number; handled?: number; /** Set aside in an earlier one, and their time has come. At most 20. They come without a Retro too. */
    due: { id: string; title: string }[] } | null;
  /** The Butler's machine is too old for a Retro: why. */
  retro_off: string | null;
  /** Finished tasks put away by themselves. */
  archived: number;
  /** Why the board is empty for now. */
  note: string;
}

/** GET butlers: a pinned Butler as its card in the desktop's sidebar. */
export interface Pin {
  id: string; name: string; title: string; project: string; busy: boolean; remote: boolean; offline: boolean;
  working: number; waiting: number; needs: number; line: string; state: "idle" | "work" | "ask";
}

export interface Update {
  /** Newest is highest. It never names another message. */
  id: number;
  seq: number; session: string; turn: string;
  /** The task's number. */
  task: number;
  at: number; title: string; kind: string; heading: string; body: string; path?: string | null; read: boolean;
}
export type UpdateMode = "" | "unread" | "highlights" | "reports";
export interface Updates { items: Update[]; before?: number }

export interface Rec {
  id: string; title: string; brief: string; why: string; flow: string; project: string; node_name: string; after: string;
  state: "open" | "started" | "dismissed";
  sources: { kind: string; ref: string; url: string }[];
  origin: { known: boolean; chat: string; chat_title: string; at: number | null;
    task: { seq: number; title: string; session: string } | null; finding: { kind: string; quote: string; at: number } | null } | null;
  /** Yours, for the agent that gets the task, and how often it was saved. */
  note: string; note_rev: number;
  task: { seq: number; title: string; state: string; session: string; note: string } | null;
}
export interface Recs { cards: { id: string; rows: Rec[] }[]; can_start: boolean }

export interface Passage { session: string | null; turn: string | null; seq: number | null; quote: string; at: number }
export interface FollowUp {
  id: string; kind: string; owes: "you" | "agent"; state: "open" | "later" | "resolved"; title: string; why: string;
  until: number | null; at: number; raised: number; result: string | null; /** Who resolved it: "agent" for an agent. */ by?: string; again: boolean; back: boolean; in_retro: boolean;
  task: { seq: number; title: string; session: string | null; archived: boolean } | null;
  asks: (Passage & { task: number | null; by: string })[];
  changed: { task: number; state: string; moved: boolean; updates: number; last: Passage | null }[];
  /** What was done with it, oldest first. */
  log?: { at: number; act: string; text: string | null; until: number | null }[];
}
/** Everything open or put off, and one page of the resolved: those after the first `skip`. `more`: the `skip` of the next page. */
export interface FollowUps { items: FollowUp[]; resolved: number; skip: number; more?: number }

export interface OverlapSide { id: string; seq: number; title: string; state: string; session: string; node_name: string; branch: string }
export interface Overlap {
  pairs: { tasks: [OverlapSide, OverlapSide]; count: number; same_checkout: boolean; notes: string[]; files: { path: string }[] }[];
  unchecked: { id: string; seq: number; why: string }[];
  error?: string;
}

export interface RetroItem {
  id: string; retro: string; section: string; kind: "choice" | "multi" | "text" | "permission" | "ack" | "action" | (string & {});
  title: string; body: string; why: string;
  /** `request_id`: it stands for a task's live card. */
  ref: { task?: string; seq?: number; session?: string | null; request_id?: string };
  presets: { label: string; description: string; recommended: boolean }[];
  state: "open" | "answered" | "done" | "later" | (string & {});
  picks: number[]; none: boolean; reply: string; updated: number;
  /** While it is set aside: a time as text, or "next" for the next Retro. */
  later_until?: string | null;
  /** Only on a request's item, from a desktop that takes butler/retro/send: whether a send could answer it now. */
  answerable?: boolean;
  /** Its task runs on yet another machine. */
  away?: boolean;
  /** Pictures added on the desktop: paths there. Never opened or asked for from here; they go along with a send. */
  images?: string[];
  /** While the Retro is open, one word for each of `images`, in their order: ready, gone, changed, unknown or big. */
  pictures?: string[];
}
export interface RetroView {
  retro: { id: string; seq: number; state: "building" | "ready" | "submitted" | "dismissed"; can_stop?: boolean; lede: string; note: string;
    /** The Butler's id where it runs, and one string for all of this Retro as it stands (retro.ts). `exact` only for a device that may send it. */
    butler?: string; exact?: string;
    /** From a desktop that sends every picture as it was added, or nothing: how many there are in all, how many it sends at once, and whether all can go now. */
    pictures?: { count: number; limit: number; ready: boolean };
    /** Once submitted from a paired device: how far its message got (retro.ts deliveryOf). Unread, as it comes. */
    delivery?: unknown } | null;
  items: RetroItem[]; handled?: number; total?: number; sections?: { id: string; word: string }[];
}
export type RetroScope = "since-last" | "24h" | "open";
export type RetroDraft = { state: "open" | "answered" | "done"; picks: number[]; none: boolean; reply: string } | { later: "next" | number };

// ── Reading them ─────────────────────────────────────────────────────────────

type Raw = Record<string, unknown>;
export const isObject = (x: unknown): x is Raw => typeof x === "object" && x !== null && !Array.isArray(x);
const list = (x: unknown): Raw[] => (Array.isArray(x) ? x.filter(isObject) : []);
const text = (x: unknown): string => (typeof x === "string" ? x : "");
const count = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) ? x : 0);

const STATES: readonly unknown[] = ["waiting", "queued", "running", "done", "failed", "cancelled"];

function asTask(r: Raw): Task | null {
  if (typeof r.id !== "string" || typeof r.seq !== "number" || !STATES.includes(r.state)) return null;
  const plan = isObject(r.plan) ? r.plan : null;
  return {
    ...(r as unknown as Task),
    title: text(r.title), brief: text(r.brief), project: text(r.project), project_name: text(r.project_name), node: text(r.node), node_name: text(r.node_name),
    attempt: text(r.attempt), live: text(r.live) || (r.state as string), label: text(r.label), session: text(r.session) || null, session_title: text(r.session_title), note: text(r.note),
    updated: count(r.updated), branch: text(r.branch), line: text(r.line), pr: isObject(r.pr) ? (r.pr as unknown as PullRequest) : null,
    plan: plan ? { done: count(plan.done), total: count(plan.total),
      steps: list(plan.steps).map((s) => ({ id: text(s.id), title: text(s.title), status: text(s.status) || "pending", note: text(s.note),
        substeps: list(s.substeps).map((x) => ({ title: text(x.title), status: text(x.status) || "pending" })) })) } : null,
    wait: isObject(r.wait) && r.wait.kind === "checks" && r.live === "waiting"
      ? { then: text(r.wait.then), checks: list(r.wait.checks).filter((c) => !!text(c.command)).map((c) => ({ id: text(c.id), command: text(c.command), held_up: text(c.held_up) })) } : null,
    // A card without its request or its turn can't be told from another, so it isn't one to offer.
    cards: list(r.cards).filter((c) => !!text(c.request_id) && !!text(c.job_id) && !!text(c.kind)) as unknown as BoardCard[],
  };
}

/**
 * What a desktop answers on every Butler read for a chat on another machine that hasn't had its first turn there
 * (butler._stub_board). It too has no `since`, but a real board, a former Butler's as well, counts every state.
 * An ordinary chat over there gets the same answer: only the chat's own row says that it is a Butler.
 */
export const isStub = (b: Raw): boolean => isObject(b.butler) && b.butler.since == null && isObject(b.counts) && !Object.keys(b.counts).length;
/** The board, or null when `b` isn't one. A row that can't be told from another is left out. */
export function asBoard(b: Raw): Board | null {
  if (!isObject(b.butler) || typeof b.butler.id !== "string" || !Array.isArray(b.tasks)) return null;
  const locks = isObject(b.locks) ? b.locks : null, health = isObject(b.health) ? b.health : {};
  return {
    butler: { id: b.butler.id, title: text(b.butler.title) || "Butler", name: text(b.butler.name), busy: b.butler.busy === true, pinned: b.butler.pinned === true, former: typeof b.butler.since !== "number" && !isStub(b), unstarted: isStub(b) },
    tasks: list(b.tasks).map(asTask).filter((t): t is Task => t !== null),
    max_running: typeof b.max_running === "number" ? b.max_running : null,
    updates: isObject(b.updates) ? { unread: count(b.updates.unread), ...(text(b.updates.highlight) ? { highlight: text(b.updates.highlight) } : {}) } : null,
    followups: isObject(b.followups) ? (b.followups as unknown as Board["followups"]) : null,
    locks: locks ? { unenforced: list(locks.unenforced) as unknown as Limits["unenforced"],
      locks: list(locks.locks).map((l) => ({ ...(l as unknown as Limit), held: list(l.held) as unknown as Slot[], waiting: list(l.waiting) as unknown as Slot[], lost: list(l.lost) as unknown as Slot[] })) } : null,
    retro: isObject(b.retro) ? { ...(b.retro as object), due: list(b.retro.due).filter((d) => !!text(d.id) && !!text(d.title)).map((d) => ({ id: text(d.id), title: text(d.title) })) } : null,
    retro_off: text(b.retro_off) || null, archived: count(health.archived), note: text(b.note),
  };
}
