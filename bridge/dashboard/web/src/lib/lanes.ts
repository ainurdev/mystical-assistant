/* The lane rule: what state a session is in, as its sidebar row shows it and
   as its Tab's ring does. One rule both call (SessionsPanel's rows, lanes,
   dots and counts; TabStrip's ring and its hover words), so a tab can never
   say a session works while its row says it waits on you. Pure (no React), so
   `npm run check` runs it under node: lanes.check.ts.

   It was SessionsPanel's own until the Tab strip needed it (tickets
   main-area-tabs/04); the row itself draws exactly as before. */
import type { SessionBrief, SessionStatus } from "../api";

/** A prompt of yours that hasn't run yet, flagged on the session it belongs to:
 *  unsent text in the composer, a relevance check in flight, or a held card
 *  waiting on your answer. */
export type PromptFlag = "draft" | "checking" | "held";

/** The seven lanes ATTENTION sorts every session into. */
export type LaneKey = "ask" | "work" | "watch" | "wait" | "parked" | "done" | "idle";

/** How a session's newest turn ended, until its next turn (store.ending): its
 *  row wears a chip and an edge for it, whatever lane it rests in. */
export type Ending = "failed" | "interrupted";

export type StateView = { lane: LaneKey; c: string; fill: boolean; t: string; chip?: string; end?: Ending }; // chip: an ask's verb other than Answer

// Server state → lane, dot colour, filled?, tooltip. The dot's grammar: filled
// means the bridge holds a turn here — running, blocked on you, or parked until
// it can resume; a ring is passive. Ring colour still tells idle (dim) from
// live-elsewhere (info) — the lane collapses to five, the dot keeps the detail.
// Parked wears info, not warn: nothing on it is yours to answer.
export const SV: Record<string, StateView> = {
  working: { lane: "work", c: "var(--ok)", fill: true, t: "working now" },
  checking: { lane: "work", c: "var(--ok)", fill: true, t: "checking your prompt against this session" },
  awaiting: { lane: "ask", c: "var(--warn)", fill: true, t: "waiting on your answer" },
  asking: { lane: "ask", c: "var(--warn)", fill: true, t: "asking you a question" },
  live: { lane: "idle", c: "var(--info)", fill: false, t: "live in another window" },
  parked: { lane: "parked", c: "var(--info)", fill: true, t: "parked — resumes on its own" },
  waiting: { lane: "wait", c: "var(--purple)", fill: true, t: "waiting — wakes on its own" },
  // MONITORING: answered, with background tasks still running in its process.
  // Busy, not resting (Orca's monitoring, 2026-12-12 · B LOOKOUT): a prompt now
  // queues behind them, and what they print may need the agent. Its own lane.
  background: { lane: "watch", c: "var(--info)", fill: true, t: "monitoring — background tasks still running" },
  // Stopped on credits_required: no reset fixes it, so it is yours, not parked.
  credits: { lane: "ask", c: "var(--warn)", fill: true, t: "stopped — its login needs extra-usage credits", chip: "Credits" },
  idle: { lane: "idle", c: "var(--txl)", fill: false, t: "idle" },
};
export const SV_DONE: StateView = { lane: "done", c: "var(--acc)", fill: false, t: "finished a turn — not opened yet" };

/** The states the bridge holds a turn in: a session in one is at work now. */
export const BUSY_NOW = ["working", "awaiting", "asking", "checking", "parked", "waiting", "credits", "background"];

/** A state's word where there is room for one (the composer's wait pill). */
export const LANE_WORD: Record<LaneKey, string> = {
  ask: "needs you", work: "working", watch: "monitoring", wait: "waiting", parked: "parked", done: "idle", idle: "idle",
};

export function resolve(st: SessionStatus | undefined, isDone: boolean, flag?: PromptFlag, ended?: Ending | null): StateView {
  // DONE (finished, unopened) outranks idle/live, but never a state it's in
  // *now* — working, awaiting you, asking you, or having a prompt checked.
  const state = st?.state ?? "idle";
  const busy = BUSY_NOW.includes(state);
  let v = isDone && !busy ? SV_DONE : SV[state] ?? SV.idle;
  // The server knows when a parked turn comes back ("usage limit — resuming ~14:00").
  if (state === "parked" && st?.label) v = { ...v, t: st.label };
  if (state === "waiting" && st?.label) v = { ...v, t: st.then ? `${st.label} — then ${st.then}` : st.label };
  // A held card is a session that wants you, whatever its runner state says —
  // warn ring, not fill: nothing is running, a prompt of yours is parked on it.
  if (flag === "held" && (v.lane === "idle" || v.lane === "done"))
    v = { ...v, lane: "ask", c: "var(--warn)" };
  // A turn that failed or was stopped: the row rests where it would (DONE, IDLE),
  // with the ending as a chip and an edge until the next turn starts.
  if (ended && (v.lane === "idle" || v.lane === "done"))
    v = { ...v, end: ended, t: ended === "failed" ? `${v.t} — the last turn failed` : `${v.t} — the last turn was stopped` };
  return v;
}

/** What a super session's row counts of its tickets (its line-2 tag). */
export type TicketCount = { asks: number; done: number; total: number };

/** A session's state as its row shows it: its own (resolve), lifted by a
 *  super session's tickets. A super session works while any of its tickets
 *  does, and wants you when one asks, or while its set waits for Approve &
 *  build: that set has no ticket sessions yet. A ticket of yours has no
 *  session either, so it lifts the row by itself. `tk` is the row's count,
 *  undefined for a session that isn't a super session. */
export function rowView(
  s: SessionBrief, status: Map<string, SessionStatus>, done: Set<string>, flags: Map<string, PromptFlag>,
  kids?: SessionBrief[],
): { v: StateView; tk?: TicketCount } {
  let v = resolve(status.get(s.id), done.has(s.id), flags.get(s.id), s.ended);
  if (s.tickets?.status === "approve") {
    const n = s.tickets.total;
    if (v.lane !== "ask") v = { ...SV.asking, t: `${n} part${n === 1 ? " waits" : "s wait"} for your approval`, chip: "Approve" };
    return { v, tk: { asks: 0, done: s.tickets.done, total: n } };
  }
  const yours = s.tickets?.yours ?? [];
  if (yours.length && v.lane !== "ask")
    v = { ...SV.asking, t: `#${yours.join(" and #")} ${yours.length === 1 ? "is" : "are"} yours`, chip: "Go" };
  if (!kids?.length) return { v };
  const kv = kids.map((k) => resolve(status.get(k.id), false, flags.get(k.id)));
  const asks = kv.filter((x) => x.lane === "ask").length;
  // A Butler's tasks lift its row the same way: it rests by design, they do the work.
  const part = s.butler ? "task" : "part";
  if (asks && v.lane !== "ask") v = { ...SV.asking, t: `${asks} ${part}${asks === 1 ? "" : "s"} asking you` };
  else if (v.lane !== "ask" && v.lane !== "work") {
    const working = kv.filter((x) => x.lane === "work" || x.lane === "watch").length;
    // Waiting isn't working: a Butler whose tasks all wait on a timer, CI or a lock says that.
    const waiting = s.butler ? kv.filter((x) => x.lane === "wait").length : 0;
    if (working) v = { ...SV.working, t: s.butler ? `${working} task${working === 1 ? "" : "s"} working${waiting ? `, ${waiting} waiting` : ""}` : "its parts are working" };
    else if (waiting) v = { ...SV.waiting, t: `${waiting} task${waiting === 1 ? "" : "s"} waiting` };
  }
  if (s.butler) return { v };   // its board counts its tasks; the row carries no parts tag
  return { v, tk: { asks, done: s.tickets?.done ?? 0, total: s.tickets?.total ?? kids.length } };
}
