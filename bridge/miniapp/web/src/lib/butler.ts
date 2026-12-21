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
  questions?: import("./api").Question[];
  input?: Record<string, unknown>;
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
}

export interface ButlerBoard {
  health?: { turns: number; capacity: number; archived: number; context: number | null; compactions: number };
  updates?: { unread: number; highlight?: string };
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

/** Hide only an automatic, successful check-in with no user interjection or other public output. */
export function quietFollow(turn: {
  sent_by?: string | null; status: string; events: { type: string; result?: string; text?: string }[];
}): boolean {
  const marker = "[butler:quiet]";
  return turn.sent_by === "mystical:butler-follow" && turn.status === "done"
    && turn.events.some((e) => e.type === "result" && e.result?.trim() === marker)
    && turn.events.every((e) => e.type === "text" ? !e.text?.trim() || e.text.trim() === marker
      : e.type === "result" ? e.result?.trim() === marker
      : !["steer", "question", "permission", "report", "figure", "design", "data", "diff", "error"].includes(e.type));
}
