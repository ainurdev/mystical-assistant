// The Butler board's arithmetic (components/ButlerBoard; bridge/butler.py). Pure, for its check.
//
// A task has two words for how it stands: `state`, the Butler's record (waiting -> queued ->
// running -> done | failed | cancelled), and `live`, what its session does now. The board groups
// by what is yours to do first: a card waits on you, then the work moving, then the work that
// hasn't started, then what is over. `live: "waiting"` means two things: a task that starts after
// another (state waiting) and a running one waiting on its checks, CI, a PR or a timer; `state` tells them apart.
import type { ButlerDesign, ButlerLive, ButlerLock, ButlerLocks, ButlerPlan, ButlerSlot, ButlerStepStatus, ButlerTask } from "../api.ts";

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
  // `quiet` here is the bridge's (its events were left out): it holds until the turn has some, or runs again.
  if (!turn.events.some((e) => wordsOf(e).includes(MARKER)))
    return turn.quiet && (turn.events.length || turn.status !== "done") ? { ...turn, quiet: false } : turn;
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

/** A task's designs that open here, newest first, and the machine that has them when none does. One on
 *  another machine opens when the bridge says how to reach it there (`node`, bridge/butler_designs.py). */
export function designsOf(t: Pick<ButlerTask, "designs">): { here: ButlerDesign[]; away: string } {
  const all = t.designs ?? [];
  const here = all.filter((d) => !d.away || (d.node && d.there));
  return { here, away: here.length ? "" : all[0]?.away ?? "" };
}
/** A design in the row's menu: its title, its pages when there are several, and its machine when not this one. */
export const designLabel = (d: ButlerDesign): string => [d.title, d.pages > 1 ? `${d.pages} pages` : "", d.away ? `on ${d.away}` : ""].filter(Boolean).join(" · ");
