// Run: node bridge/dashboard/web/src/lib/butler.check.ts
// The Butler board's arithmetic: which group a task sits in, what its glyph and bar say, how a failed read reads.
import type { ButlerPlan, ButlerTask } from "../api.ts";
import { barOf, checksWord, grouped, groupOf, lookOf, needsCount, pct, planWord, segments, troubleOf, waitsOutside } from "./butler.ts";

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
};
const eq = (got: unknown, want: unknown, what: string) =>
  ok(JSON.stringify(got) === JSON.stringify(want), `${what} — got ${JSON.stringify(got)}`);

const task = (seq: number, over: Partial<ButlerTask> = {}): ButlerTask => ({
  id: `t${seq}`, seq, title: `task ${seq}`, brief: "", project: "/shop", project_name: "shop", node: "", node_name: "",
  flow: "fix", after: null, state: "running", live: "working", label: "", session: `s${seq}`, session_title: "", note: "",
  created: 1, started: 2, updated: 3, plan: null, cards: [], branch: "", base: "", ahead: null, own_checkout: null, pr: null, line: "",
  ...over,
});
const card = { request_id: "r1", kind: "permission" as const, tool_name: "Bash", job_id: "j1" };
const plan = (...st: ButlerPlan["steps"][number]["status"][]): ButlerPlan => ({
  done: st.filter((s) => s === "completed" || s === "skipped").length, total: st.length,
  steps: st.map((status, i) => ({ id: `p${i}`, title: `step ${i}`, status, note: "", substeps: [] })),
});

// --- groups ---------------------------------------------------------------------
eq(groupOf(task(1, { cards: [card] })), "needs", "a card puts a task in Needs you");
eq(groupOf(task(2, { live: "needs" })), "needs", "so does a session waiting on you with no card here");
eq(groupOf(task(3, { state: "waiting", live: "waiting", label: "starts after #1" })), "waiting", "a task that starts after another waits to start");
eq(groupOf(task(4, { state: "queued", live: "queued", session: null })), "waiting", "a queued one too");
eq(groupOf(task(5, { live: "waiting", label: "waiting on CI run 9" })), "progress", "a running task waiting on CI is in progress");
for (const live of ["parked", "stalled", "stopped", "starting"] as const)
  eq(groupOf(task(6, { live })), "progress", `a ${live} task is in progress`);
for (const state of ["done", "failed", "cancelled"] as const)
  eq(groupOf(task(7, { state, live: state, cards: [card] })), "finished", `a ${state} task is finished, a stale card or not`);

const g = grouped([task(9, { state: "done", live: "done" }), task(3, { cards: [card] }), task(1), task(2, { state: "queued", live: "queued" })]);
eq(Object.fromEntries(Object.entries(g).map(([k, v]) => [k, v.map((t) => t.seq)])),
  { needs: [3], progress: [1], waiting: [2], finished: [9] }, "every group, in seq order");
eq(needsCount([task(1, { cards: [card, { ...card, request_id: "r2" }] }), task(2)]), 2, "the badge counts cards, not tasks");

// --- waiting, two ways --------------------------------------------------------------
ok(waitsOutside(task(1, { live: "waiting" })) && !waitsOutside(task(2, { state: "waiting", live: "waiting" })),
  "waiting on CI is told from waiting on another task by state");
eq(lookOf(task(1, { live: "waiting" })), "waiting", "running and waiting: the wait glyph");
eq(lookOf(task(2, { state: "waiting", live: "waiting" })), "queued", "waiting to start: the not-started glyph");
eq(lookOf(task(3, { live: "working", cards: [card] })), "needs", "a card wins the glyph");

// --- the bar ------------------------------------------------------------------------
const p = plan("completed", "skipped", "in_progress", "pending");
eq(segments(p).map((s) => s.status), ["completed", "skipped", "in_progress", "pending"], "one segment per step, in order");
eq(pct(p), 50, "done and skipped steps count");
eq(pct(null), 0, "no plan, no percent");
eq(planWord(p), "2/4", "the plan in words");
eq(planWord(null), "", "none without one");
eq(barOf(task(1, { plan: p })), "plan", "a plan draws its segments");
eq(barOf(task(2)), "busy", "a working task with no plan gets the thin moving bar");
eq(barOf(task(3, { live: "stopped" })), "none", "a stopped one with no plan gets nothing");
eq(barOf(task(4, { state: "done", live: "done", plan: p })), "plan", "a finished one keeps its plan's bar");
eq(barOf(task(5, { plan: { done: 0, total: 0, steps: [] } })), "busy", "an empty plan is no plan");

eq(checksWord({ passed: 3, failed: 1, pending: 2 }), "1 failing", "a failing check wins");
eq(checksWord({ passed: 3, failed: 0, pending: 2 }), "2 running", "then a running one");
eq(checksWord({ passed: 3, failed: 0, pending: 0 }), "3 passed", "all passed");
eq(checksWord({ passed: 0, failed: 0, pending: 0 }), "", "no checks say nothing");

// --- a failed read -----------------------------------------------------------------
eq(troubleOf({ status: 404, message: "not found" }), "restart", "an old bridge has no route: restart it");
eq(troubleOf({ status: 404, message: "No such chat." }), "gone", "a chat that went is not a restart");
eq(troubleOf({ status: 409, message: "The experimental features are off. Turn them on in Settings." }), "off", "experimental off");
eq(troubleOf({ status: 503, message: "The Butler's machine doesn't answer: timeout", data: { offline: true } }), "offline", "its machine is away");
eq(troubleOf({ status: 500, message: "boom" }), "error", "anything else is said as it is");
eq(troubleOf(null), null, "no error, no trouble");

import { quietFollow } from "./butler.ts";
const quiet = { status: "done", sent_by: "mystical:butler-follow", events: [{ type: "result", result: "[butler:quiet]" }] };
ok(quietFollow(quiet), "a routine check-in is quiet");
ok(!quietFollow({ ...quiet, sent_by: "miniapp" }), "a user's turn is always visible");
for (const type of ["steer", "report", "figure", "data", "design", "question", "permission", "error", "text"]) {
  ok(!quietFollow({ ...quiet, events: [{ type, text: "A finding" }, ...quiet.events] }), type + " survives a quiet ending");
}
