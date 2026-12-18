// The Butler board's arithmetic (components/ButlerBoard; bridge/butler.py). Pure, for its check.
//
// A task has two words for how it stands: `state`, the Butler's record (waiting -> queued ->
// running -> done | failed | cancelled), and `live`, what its session does now. The board groups
// by what is yours to do first: a card waits on you, then the work moving, then the work that
// hasn't started, then what is over. `live: "waiting"` means two things: a task that starts after
// another (state waiting) and a running one waiting on CI, a PR or a timer; `state` tells them apart.
import type { ButlerLive, ButlerPlan, ButlerStepStatus, ButlerTask } from "../api.ts";

export type Group = "needs" | "progress" | "waiting" | "finished";
export const GROUPS: { id: Group; word: string }[] = [
  { id: "needs", word: "Needs you" },
  { id: "progress", word: "In progress" },
  { id: "waiting", word: "Waiting to start" },
  { id: "finished", word: "Finished" },
];

const OVER = new Set(["done", "failed", "cancelled"]);

/** Over: done, failed or cancelled. Only the Butler or you put a task there. */
export const finished = (t: ButlerTask): boolean => OVER.has(t.state);

/** Which group a task sits in. A card puts it in Needs you whatever else it does; so does a session
 *  waiting on you with no card the board can show (a credits ask, an Ask in prose). */
export function groupOf(t: ButlerTask): Group {
  if (finished(t)) return "finished";
  if (t.cards.length || t.live === "needs") return "needs";
  if (t.state === "waiting" || t.state === "queued") return "waiting";
  return "progress";
}

/** The board's tasks by group, each in its order (#1 first); every group present, empty or not. */
export function grouped(tasks: readonly ButlerTask[]): Record<Group, ButlerTask[]> {
  const out: Record<Group, ButlerTask[]> = { needs: [], progress: [], waiting: [], finished: [] };
  for (const t of [...tasks].sort((a, b) => a.seq - b.seq)) out[groupOf(t)].push(t);
  return out;
}

/** The cards waiting on you, across the board: what the header's badge counts. */
export const needsCount = (tasks: readonly ButlerTask[]): number => tasks.reduce((n, t) => n + t.cards.length, 0);

/** A running task waiting on something outside it (CI, a PR, a timer, another session), not on a task
 *  of the board's: it is under way, so it sits in In progress. */
export const waitsOutside = (t: ButlerTask): boolean => t.state === "running" && t.live === "waiting";

/** One word for the glyph and colour a task's row wears. */
export type Look = "needs" | "working" | "waiting" | "queued" | "parked" | "stalled" | "stopped" | "done" | "failed" | "cancelled";
export function lookOf(t: ButlerTask): Look {
  if (t.cards.length) return "needs";
  const m: Record<ButlerLive, Look> = {
    waiting: t.state === "running" ? "waiting" : "queued", queued: "queued", starting: "working", working: "working",
    needs: "needs", parked: "parked", stopped: "stopped", stalled: "stalled", done: "done", failed: "failed", cancelled: "cancelled",
  };
  return m[t.live] ?? "working";
}

/** What the glyph says, for its title and a screen reader. */
export const LOOK_WORD: Record<Look, string> = {
  needs: "needs you", working: "working", waiting: "waiting", queued: "not started", parked: "parked on a usage limit",
  stalled: "stalled", stopped: "turn ended", done: "done", failed: "failed", cancelled: "cancelled",
};

/** A plan's progress bar: one segment per step, in order. `pct` counts done and skipped steps. */
export function segments(plan: ButlerPlan | null): { status: ButlerStepStatus; title: string }[] {
  return (plan?.steps ?? []).map((s) => ({ status: s.status, title: s.title }));
}
export function pct(plan: ButlerPlan | null): number {
  if (!plan || !plan.total) return 0;
  return Math.round((100 * Math.min(plan.done, plan.total)) / plan.total);
}

/** The bar a row shows: the plan's segments when it has one, a thin moving bar while its session works
 *  with no plan, nothing otherwise. A finished task keeps its plan's bar, still. */
export function barOf(t: ButlerTask): "plan" | "busy" | "none" {
  if (t.plan && t.plan.total) return "plan";
  return !finished(t) && (t.live === "working" || t.live === "starting") ? "busy" : "none";
}

/** "3/5" for a plan, "" with none. */
export const planWord = (plan: ButlerPlan | null): string => (plan && plan.total ? `${plan.done}/${plan.total}` : "");

/** A PR's checks in a word: failed wins, then pending, then passed; "" with none. */
export function checksWord(c: { passed: number; failed: number; pending: number }): string {
  if (c.failed) return `${c.failed} failing`;
  if (c.pending) return `${c.pending} running`;
  return c.passed ? `${c.passed} passed` : "";
}

/** What a failed board read means, by its status and words: a bridge from before the Butler (404 that
 *  isn't "No such chat."), experimental turned off (409), the Butler's machine not answering (503),
 *  or something else said as it is. */
export type Trouble = "restart" | "off" | "offline" | "gone" | "error";
export function troubleOf(e: { status?: number; message?: string; data?: unknown } | null | undefined): Trouble | null {
  if (!e) return null;
  const msg = e.message ?? "";
  const data = (e.data ?? null) as { offline?: boolean } | null;
  if (e.status === 503 || data?.offline) return "offline";
  if (e.status === 404) return /no such chat/i.test(msg) ? "gone" : "restart";
  if (e.status === 409 && /experimental/i.test(msg)) return "off";
  if (!e.status && /^(HTTP 404|not found)$/i.test(msg)) return "restart";
  return "error";
}

/** The board's collapsed state is remembered per Butler. */
export const foldKey = (butler: string): string => `butler-fold:${butler}`;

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
