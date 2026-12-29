/**
 * The board's words and arithmetic, the same as the desktop's (dashboard lib/butler.ts,
 * lib/followups.ts and lib/recs.ts at 89bc66d1). Pure. Change them there first.
 */
import type { Board, BoardCard, FollowUp, Limit, Limits, Overlap, Plan, Rec, Slot, Task } from "./wire.ts";

export type Group = "needs" | "progress" | "waiting" | "finished";
export const GROUPS: readonly { id: Group; word: string }[] = [
  { id: "needs", word: "Needs you" }, { id: "progress", word: "In progress" }, { id: "waiting", word: "Waiting to start" }, { id: "finished", word: "Finished" }];

export const finished = (t: Pick<Task, "state">): boolean => t.state === "done" || t.state === "failed" || t.state === "cancelled";
/** A card puts it in Needs you whatever else it does; so does a chat that waits on you with no card here. */
export function groupOf(t: Pick<Task, "state" | "live" | "cards">): Group {
  if (finished(t)) return "finished";
  if (t.cards.length || t.live === "needs") return "needs";
  return t.state === "waiting" || t.state === "queued" ? "waiting" : "progress";
}
export function grouped(tasks: readonly Task[]): Record<Group, Task[]> {
  const out: Record<Group, Task[]> = { needs: [], progress: [], waiting: [], finished: [] };
  for (const t of [...tasks].sort((a, b) => a.seq - b.seq)) out[groupOf(t)].push(t);
  return out;
}

export type Look = "needs" | "working" | "waiting" | "queued" | "parked" | "stalled" | "stopped" | "done" | "failed" | "cancelled";
export const LOOK_WORD: Record<Look, string> = {
  needs: "Needs you", working: "Working", waiting: "Waiting", queued: "Not started", parked: "Parked on a usage limit",
  stalled: "Stalled", stopped: "Turn ended", done: "Done", failed: "Failed", cancelled: "Cancelled" };
export function lookOf(t: Pick<Task, "state" | "live" | "cards">): Look {
  if (t.cards.length || t.live === "needs") return "needs";
  if (finished(t)) return t.state as Look;
  // `waiting` means two things: behind another task (state waiting), or on checks, CI or a timer.
  if (t.live === "waiting") return t.state === "running" ? "waiting" : "queued";
  return (["queued", "parked", "stalled", "stopped"] as const).find((w) => w === t.live) ?? "working";
}

/** A cancelled task whose other machine hasn't confirmed: something there may still wake it. */
export const unconfirmed = (t: Pick<Task, "state" | "cancel">): boolean => t.state === "cancelled" && !!t.cancel && t.cancel.state !== "confirmed";
export const planWord = (p: Plan | null): string => (p?.total ? `${Math.min(p.done, p.total)} of ${p.total} steps` : "");
export const stepNow = (p: Plan | null): string => p?.steps.find((s) => s.status === "in_progress")?.title ?? "";
/** The row's second line. A cancel nobody confirmed comes first. */
export const lineOf = (t: Task): string => (unconfirmed(t) ? t.cancel!.line : finished(t) ? t.note || t.line : stepNow(t.plan) || labelOf(t) || t.note || t.line);
/** The desktop's word for how it stands, unless ours or the waiting request already says it. */
export const labelOf = (t: Task): string => (lookOf(t) === "needs" || [t.state, t.live, LOOK_WORD[lookOf(t)].toLowerCase()].includes(t.label.toLowerCase().replace(/…$/, "")) ? "" : t.label);

export function checksWord(c: { passed: number; failed: number; pending: number }): string {
  return c.failed ? `${c.failed} failing` : c.pending ? `${c.pending} running` : c.passed ? `${c.passed} passed` : "";
}
/** What a card asks, in one line: for a row, never above a button. */
export const cardLine = (c: BoardCard): string =>
  c.kind === "question" ? c.questions?.[0]?.question ?? "Asks a question"
    : c.kind === "permission" ? `${c.unclear ? "Wants your OK for" : c.cmd ? "Wants to run" : "Wants to use"} ${c.summary || c.tool_name || "a tool"}`
      : c.summary || "Needs you on the desktop";

/** "3 tasks open, 1 needs you, 2 new updates". */
export function boardLine(b: Board): string {
  const g = grouped(b.tasks), open = g.needs.length + g.progress.length + g.waiting.length, new_ = b.updates?.unread ?? 0;
  return [open ? `${open} ${open === 1 ? "task" : "tasks"} open` : "No open tasks", g.needs.length ? `${g.needs.length} ${g.needs.length === 1 ? "needs" : "need"} you` : "",
    b.followups?.yours ? `${b.followups.yours} owed by you` : "", new_ ? `news from ${new_} ${new_ === 1 ? "task" : "tasks"}` : ""].filter(Boolean).join(", ");
}

const ago = (since: number | null | undefined, now: number): string => {
  if (!since) return "";
  const m = Math.floor(Math.max(0, now - since) / 60);
  return m < 1 ? "under a minute" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};
export function limitLine(l: Limit): { use: string; more: string; warn: string } {
  const unsure = l.held.filter((s) => s.unconfirmed).length;
  return { use: `${l.used} of ${l.limit} in use`, more: l.waiting.length ? `${l.waiting.length} waiting` : "",
    warn: [l.over ? `${l.over} over the limit` : "", unsure ? `${unsure} unconfirmed` : "", l.lost.length ? `${l.lost.length} lost` : ""].filter(Boolean).join(", ") };
}
/** `now` in seconds, by the desktop's clock as far as it is known. */
export function slotLine(s: Slot, now: number): { word: string; who: string; more: string; warn: boolean } {
  const lost = s.at !== undefined, waiting = s.state === "waiting";
  const how = lost ? "its slot was given up, it may still run" : s.unconfirmed ? "that machine isn't answering, it may still run"
    : s.asleep ? "let its turn pass, skipped until it asks again" : "";
  return {
    word: lost ? "Lost" : waiting ? (s.asleep ? "Paused" : `${s.position ?? "?"} in line`) : s.state === "offered" ? "Offered" : "In use",
    who: s.seq ? `#${s.seq} ${s.title}` : s.title || "The Butler", warn: lost || !!s.unconfirmed,
    more: [s.label, s.node_name ? `on ${s.node_name}` : "", ago(lost ? s.at : waiting ? s.since : s.granted, now) + (lost ? " ago" : ""), how].filter(Boolean).join(", "),
  };
}
export const unenforcedLine = (u: Limits["unenforced"][number]): string => `Not enforced on ${u.name} for ${u.tasks.map((n) => `#${n}`).join(", ")}: ${u.why}`;

const HELD: Record<string, string> = { waiting: "in line for a slot", unreachable: "its Butler's machine doesn't answer" };
/** What a task waits for, in the desktop's own terms. Null when it waits for nothing, or the desktop says no more than its label. */
export const waitOf = (t: Pick<Task, "state" | "wait">): { checks: string[]; then: string } | null =>
  (!t.wait?.checks.length || finished(t) ? null : { checks: t.wait.checks.map((c) => (c.held_up ? `${c.command} (not started, ${HELD[c.held_up] ?? c.held_up})` : c.command)), then: t.wait.then });

/** The overlaps one task is in: with whom, and how many files. */
export const overlapsOf = (o: Overlap | undefined, task: string) => (o?.pairs ?? []).flatMap((p) => {
  const mine = p.tasks.findIndex((s) => s.id === task), other = p.tasks[mine === 0 ? 1 : 0];
  return mine < 0 || !other ? [] : [{ other, count: p.count, files: p.files.map((f) => f.path), notes: p.notes }];
});

export const openRecs = (cards: readonly { rows: Rec[] }[]): Rec[] => cards.flatMap((c) => c.rows).filter((r) => r.state === "open");
export function startedWord(t: NonNullable<Rec["task"]>): string {
  const how: Record<string, string> = { waiting: ", waits for the one before", queued: ", starts when a slot frees", failed: ", which failed", cancelled: ", which was cancelled", done: ", done" };
  return `Task #${t.seq}${how[t.state] ?? ""}`;
}

/** What is new on a follow-up since it was asked. */
export function newsOf(f: FollowUp): string {
  if (f.again) return "Asked again since you resolved it";
  if (f.changed.length) {
    const said = f.changed.slice(0, 2).map((c) => {
      const word = c.moved ? ({ done: "finished", failed: "failed", cancelled: "was cancelled" } as Record<string, string>)[c.state] : "";
      const n = c.updates >= 100 ? "100+" : String(c.updates);
      return `#${c.task} ${[word, c.updates ? `${n} later update${c.updates === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ") || "changed"}`;
    });
    return said.join(". ") + (f.changed.length > 2 ? `. ${f.changed.length - 2} more` : "");
  }
  return f.back ? "Back from Later" : f.asks.some((a) => a.task) ? "Nothing new since" : "";
}
const DONE: Record<string, string> = { resolved: "Resolved", deferred: "Put off", reopened: "Opened again" };
/** What was done with a follow-up, newest first. Saving it is where it comes from, not something done with it. */
export function historyOf(f: FollowUp, day: (at: number) => string): { at: number; text: string }[] {
  const log = Array.isArray(f.log) ? f.log : []; // an older desktop sends none
  return log.filter((l) => l.act !== "saved").map((l) => ({ at: l.at, text: `${DONE[l.act] ?? l.act} ${day(l.at)}${l.text ? `: ${l.text}` : l.until ? `, until ${day(l.until)}` : ""}` })).reverse();
}
/** The items of earlier Retros whose time has come. A new Retro takes them up. */
export const dueLine = (due: readonly { title: string }[]): string =>
  (!due.length ? "" : `${due.length === 1 ? `“${due[0]!.title}”, which you set aside, is` : `${due.length >= 20 ? "20 or more" : due.length} things you set aside are`} due`);

/** Who said it, for the line under a follow-up's title. */
export function originOf(f: FollowUp): string {
  const task = f.task ? `#${f.task.seq}` : "";
  return ({ commitment: "You said you would", deferred: "You put this off", retro: "You set this aside in a Retro", promise: `${task || "The Butler"} promised this`,
    handoff: `${task || "The Butler"} left this to you`, saved: `You saved this from ${task || "the Butler"}` } as Record<string, string>)[f.kind] ?? (task ? `From ${task}` : "");
}
/** A saved message's key, as the desktop names it. */
export const sourceKey = (u: { turn: string; seq: number }): string => `${u.turn}:${u.seq}`;
/** The next 9:00 at least `days` days on, in this phone's time, as epoch seconds. */
export const morning = (days: number, now = new Date()): number => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 9).getTime() / 1000;
