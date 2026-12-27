// Run: node --experimental-strip-types src/lib/lanes.check.ts  (from web/)
//
// The lane rule the sidebar's rows and the Tabs' rings both call: every server
// state lands in its lane and colour, the done mark outranks only rest, a held
// card wants you, and a super session is lifted by its tickets.
import type { SessionBrief, SessionStatus } from "../api";
import { LANE_WORD, resolve, rowView, SV_DONE } from "./lanes.ts";

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
};
const st = (state: string, extra: Partial<SessionStatus> = {}) =>
  ({ state, kind: null, source: "bridge", label: null, ...extra }) as SessionStatus;

// --- each state, its lane and colour ------------------------------------------
const want: [string, string, string][] = [
  ["working", "work", "var(--ok)"], ["checking", "work", "var(--ok)"],
  ["awaiting", "ask", "var(--warn)"], ["asking", "ask", "var(--warn)"], ["credits", "ask", "var(--warn)"],
  ["waiting", "wait", "var(--purple)"], ["parked", "parked", "var(--info)"],
  ["live", "idle", "var(--info)"], ["background", "watch", "var(--info)"], ["idle", "idle", "var(--txl)"],
];
for (const [s, lane, c] of want) {
  const v = resolve(st(s), false);
  ok(v.lane === lane && v.c === c, `${s} is the ${lane} lane in ${c}`);
}
ok(resolve(undefined, false).lane === "idle", "no status is idle");
ok(resolve(st("nonsense"), false).lane === "idle", "a state the dashboard doesn't know is idle");

// --- the done mark --------------------------------------------------------------
ok(resolve(st("idle"), true) === SV_DONE, "finished and not opened is DONE, in the accent");
ok(resolve(undefined, true).c === "var(--acc)", "done with no status is still DONE");
ok(resolve(st("live"), true).lane === "done", "done outranks live elsewhere");
for (const s of ["working", "awaiting", "asking", "checking", "parked", "waiting", "credits", "background"])
  ok(resolve(st(s), true).lane !== "done", `done never hides a session that is ${s} now`);

// --- words ------------------------------------------------------------------------
ok(resolve(st("working"), false).t === "working now", "working's words");
ok(resolve(st("parked", { label: "usage limit — resuming ~14:00" }), false).t === "usage limit — resuming ~14:00", "a parked turn says when it comes back");
ok(resolve(st("waiting", { label: "waiting on Fix CI", then: "merge" }), false).t === "waiting on Fix CI — then merge", "a wait says on what, and then what");
ok(LANE_WORD.ask === "needs you" && LANE_WORD.work === "working", "a lane's one word");

// --- monitoring and endings (B · LOOKOUT) ---------------------------------------
ok(resolve(st("background"), false).fill && LANE_WORD.watch === "monitoring", "monitoring is busy: a filled dot, its own word");
const failed = resolve(st("idle"), false, undefined, "failed");
ok(failed.lane === "idle" && failed.end === "failed" && /failed/.test(failed.t), "a failed turn rests in IDLE wearing its ending");
ok(resolve(st("idle"), true, undefined, "interrupted").lane === "done" && resolve(st("idle"), true, undefined, "interrupted").end === "interrupted",
  "a stopped turn not opened yet is DONE, still marked stopped");
ok(resolve(st("working"), false, undefined, "failed").end === undefined, "a new turn at work drops the last one's ending");
ok(resolve(st("idle"), false, undefined, null).end === undefined, "no ending, no mark");
ok(rowView({ id: "x", title: "x", project: "p", ended: "failed" } as SessionBrief, new Map(), new Set(), new Map()).v.end === "failed",
  "a row reads its ending off the session");

// --- a held card ------------------------------------------------------------------
const held = resolve(st("idle"), true, "held");
ok(held.lane === "ask" && held.c === "var(--warn)" && !held.fill, "a held card wants you, as a ring, not a fill");
ok(resolve(st("working"), false, "held").lane === "work", "a held card doesn't cover a turn at work");
ok(resolve(st("idle"), false, "draft").lane === "idle", "a draft alone is no state");

// --- a super session ----------------------------------------------------------------
const brief = (id: string, extra: Partial<SessionBrief> = {}) => ({ id, title: id, project: "p", ...extra }) as SessionBrief;
const none = new Map<string, SessionStatus>();
const empty = new Set<string>();
const noFlags = new Map();
ok(rowView(brief("a"), none, empty, noFlags).tk === undefined, "a plain session has no ticket count");
const approve = rowView(brief("s", { tickets: { done: 0, total: 3, status: "approve" } }), none, empty, noFlags);
ok(approve.v.lane === "ask" && approve.v.chip === "Approve" && approve.tk?.total === 3, "a set waiting for Approve & build wants you");
const yours = rowView(brief("s", { tickets: { done: 1, total: 3, status: "building", yours: ["2"] } }), none, empty, noFlags);
ok(yours.v.lane === "ask" && yours.v.chip === "Go", "a ticket of yours lifts the row by itself");
const kids = [brief("k1"), brief("k2")];
const working = rowView(brief("s", { tickets: { done: 0, total: 2, status: "building" } }), new Map([["k2", st("working")]]), empty, noFlags, kids);
ok(working.v.lane === "work" && working.v.t === "its parts are working", "a super session works while a part does");
const asking = rowView(brief("s"), new Map([["k1", st("awaiting")], ["k2", st("working")]]), empty, noFlags, kids);
ok(asking.v.lane === "ask" && asking.tk?.asks === 1 && asking.tk.total === 2, "a part asking you outranks one working");
const doneKid = rowView(brief("s"), none, new Set(["k1"]), noFlags, kids);
ok(doneKid.v.lane === "idle", "a part's done mark doesn't light its super session");

// --- a Butler: it rests by design, its tasks do the work --------------------------------
const butlerWorks = rowView(brief("b", { butler: true }), new Map([["k1", st("working")], ["k2", st("working")]]), empty, noFlags, kids);
ok(butlerWorks.v.lane === "work" && butlerWorks.v.t === "2 tasks working" && butlerWorks.tk === undefined,
  "a Butler whose tasks work reads as working, with no parts tag");
const butlerAsks = rowView(brief("b", { butler: true }), new Map([["k1", st("awaiting")]]), empty, noFlags, kids);
ok(butlerAsks.v.lane === "ask" && butlerAsks.v.t === "1 task asking you", "a task asking you lifts its Butler to NEEDS YOU");
ok(rowView(brief("b", { butler: true }), none, empty, noFlags, kids).v.lane === "idle", "a Butler with idle tasks rests");
const butlerWaits = rowView(brief("b", { butler: true }), new Map([["k1", st("waiting")], ["k2", st("waiting")]]), empty, noFlags, kids);
ok(butlerWaits.v.lane === "wait" && butlerWaits.v.t === "2 tasks waiting", "a Butler whose tasks all wait says so, not that they work");
const butlerBoth = rowView(brief("b", { butler: true }), new Map([["k1", st("working")], ["k2", st("waiting")]]), empty, noFlags, kids);
ok(butlerBoth.v.lane === "work" && butlerBoth.v.t === "1 task working, 1 waiting", "one at work outranks one that waits; both are counted");
