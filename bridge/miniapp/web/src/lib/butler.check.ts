// Run: node --experimental-strip-types --no-warnings src/lib/butler.check.ts
import { groupOf, groupTasks, prText, progressText, segments, stripText, whereText, canTell, isOpen, type ButlerTask } from "./butler.ts";

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
};

let n = 0;
const task = (over: Partial<ButlerTask>): ButlerTask => ({
  id: `t${++n}`, seq: n, title: `task ${n}`, project: "/demo", project_name: "demo", node_name: "",
  state: "running", live: "working", label: "", session: `s${n}`, session_title: "", plan: null, cards: [],
  branch: "", base: "main", ahead: null, pr: null, line: "", own_checkout: null, ...over,
});
const card = { request_id: "r1", kind: "permission" as const, tool_name: "Bash" };

// ---- groups
ok(groupOf(task({ live: "working" })) === "progress", "a working task is in progress");
ok(groupOf(task({ live: "waiting" })) === "progress", "a running task waiting on CI still holds a slot: in progress");
ok(groupOf(task({ state: "waiting", live: "waiting", session: null })) === "waiting", "waiting on another task: not started");
ok(groupOf(task({ state: "queued", live: "queued", session: null })) === "waiting", "queued: not started");
ok(groupOf(task({ cards: [card] })) === "needs", "a card puts it under needs you");
ok(groupOf(task({ live: "needs" })) === "needs", "needs with no card (an asking turn end) is still yours");
ok(groupOf(task({ state: "done", live: "done", cards: [card] })) === "finished", "a finished task is finished, a stale card or not");
ok(groupOf(task({ state: "cancelled", live: "cancelled" })) === "finished", "cancelled is finished");

const g = groupTasks([
  task({ seq: 5, state: "done", live: "done", updated: 10 }),
  task({ seq: 4, state: "failed", live: "failed", updated: 20 }),
  task({ seq: 3, live: "working" }),
  task({ seq: 1, live: "working" }),
  task({ seq: 2, cards: [card] }),
  task({ seq: 6, state: "queued", live: "queued" }),
]);
ok(g.map((x) => x.key).join() === "needs,progress,waiting,finished", "needs first, finished last");
ok(g[1].tasks.map((t) => t.seq).join() === "1,3", "open tasks by number");
ok(g[3].tasks.map((t) => t.seq).join() === "4,5", "finished newest first");
ok(groupTasks([task({})]).length === 1, "empty groups are left out");

// ---- the strip
ok(stripText([]) === "No tasks yet", "no tasks");
ok(stripText([task({}), task({}), task({}), task({ cards: [card, { ...card, request_id: "r2" }] })]) === "3 working · 1 needs you",
  "counts tasks, not cards");
ok(stripText([task({ state: "done", live: "done" }), task({ state: "done", live: "done" })]) === "2 finished", "only finished ones");
ok(stripText([task({ state: "queued", live: "queued" })]) === "1 waiting", "only waiting ones");

// ---- progress
const plan = {
  done: 2, total: 4, steps: [
    { id: "1", title: "a", status: "completed" as const },
    { id: "2", title: "b", status: "skipped" as const },
    { id: "3", title: "c", status: "in_progress" as const },
    { id: "4", title: "d", status: "pending" as const },
  ],
};
ok(segments(plan).join() === "done,skip,now,todo", "one segment per step");
ok(segments(null).length === 0 && segments({ done: 0, total: 0, steps: [] }).length === 0, "no plan, no bar");
ok(progressText(plan) === "2/4", "skipped counts as done");
ok(progressText({ ...plan, done: 9, total: 9 }) === "2/4", "the steps win over a count that disagrees");
ok(progressText(null) === "", "no plan, no count");

// ---- PR and branch
ok(prText(task({ pr: { number: 12, url: "", checks: { passed: 3, failed: 0, pending: 0 } } })) === "PR #12 ✓", "green PR");
ok(prText(task({ pr: { number: 12, url: "", checks: { passed: 3, failed: 2, pending: 1 } } })) === "PR #12 · 2 failing", "failing wins");
ok(prText(task({ pr: { number: 12, url: "", checks: { passed: 0, failed: 0, pending: 1 } } })) === "PR #12 · checks running", "pending");
ok(prText(task({ pr: { number: 9, url: "", state: "MERGED" } })) === "PR #9 merged", "merged");
ok(prText(task({ pr: { number: 9, url: "", state: "OPEN", draft: true } })) === "PR #9 draft", "draft");
ok(prText(task({ branch: "feat/x", ahead: 3 })) === "feat/x +3", "branch and commits ahead");
ok(prText(task({ branch: "main", base: "main" })) === "on main!", "flagged on the default branch");
ok(prText(task({})) === "", "nothing yet");

// ---- small rules
ok(whereText(task({ node_name: "homelab" })) === "demo @homelab", "another machine is named");
ok(whereText(task({})) === "demo", "this machine isn't");
ok(isOpen(task({ state: "waiting" })) && !isOpen(task({ state: "done" })), "open states");
ok(canTell(task({})) && !canTell(task({ state: "queued", session: null })), "tell a running task with a session");

import { quietFollow } from "./butler.ts";
const quiet = { status: "done", sent_by: "mystical:butler-follow", events: [{ type: "result", result: "[butler:quiet]" }] };
ok(quietFollow(quiet), "a routine check-in is quiet");
ok(!quietFollow({ ...quiet, sent_by: "miniapp" }), "a user's turn is always visible");
for (const type of ["steer", "report", "figure", "data", "design", "question", "permission", "error", "text"]) {
  ok(!quietFollow({ ...quiet, events: [{ type, text: "A finding" }, ...quiet.events] }), type + " survives a quiet ending");
}
