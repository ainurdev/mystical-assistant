// Run: node bridge/dashboard/web/src/lib/butler.check.ts
// The Butler board's arithmetic: which group a task sits in, what its glyph and bar say, how a failed read reads.
import type { ButlerDesign, ButlerLock, ButlerPlan, ButlerSlot, ButlerTask } from "../api.ts";
import { barOf, checksWait, checksWord, designLabel, designsOf, grouped, groupOf, lockLine, lookOf, needsCount, pct, planWord, segments, slotLine, unconfirmed, unenforcedLine, unsureWord, troubleOf, waitsOutside } from "./butler.ts";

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

import { hideQuiet, quietFollow, withoutMarker } from "./butler.ts";
const quiet = { status: "done", sent_by: "mystical:butler-follow", events: [{ type: "result", result: "[butler:quiet]" }] };
ok(quietFollow(quiet), "a routine check-in is quiet");
ok(!quietFollow({ ...quiet, sent_by: "miniapp" }), "a user's turn is always visible");
for (const type of ["steer", "report", "figure", "data", "design", "question", "permission", "error", "text"]) {
  ok(!quietFollow({ ...quiet, events: [{ type, text: "A finding" }, ...quiet.events] }), type + " survives a quiet ending");
}
for (const type of ["offer", "spinoffs", "recommendations", "secret_request", "delegation", "butler_activity"])
  ok(!quietFollow({ ...quiet, events: [{ type }, ...quiet.events] }), `a ${type} card keeps its turn, known here or not`);

// --- the marker inside a check-in that said something --------------------------------
const M = "[butler:quiet]", follow = "mystical:butler-follow";
type E = { type: string; text?: string; result?: string; seq?: number; is_error?: boolean };
const chat = (events: E[], over = {}): { id: string; prompt: string; sent_by: string; status: string; events: E[]; quiet?: boolean }[] => [{ id: "t", prompt: "[mystical] A task of yours moved", sent_by: follow, status: "done", events, ...over }];
const kinds = (events: E[], over = {}) => hideQuiet(chat(events, over))[0].events.map((e) => e.type + (e.text ?? e.result ?? "")).join("|");
const note = { type: "text", text: "I'll verify the cleanup report.", seq: 1 }, call = { type: "tool", seq: 2 };
eq(kinds([note, call, { type: "text", text: M, seq: 3 }, { type: "result", result: M, seq: 4 }]),
  "textI'll verify the cleanup report.|tool|quiet|quiet", "Claude and Codex: the marker as text and result, the progress line stays");
eq(kinds([note, { type: "result", result: M }]), "textI'll verify the cleanup report.|quiet", "as the result alone");
eq(kinds([note, { type: "text", text: M }, call, { type: "result", result: "" }]),
  "textI'll verify the cleanup report.|quiet|tool|quiet", "as text with an empty result: no empty Answer");
eq(kinds([{ type: "result", result: `Rollback plan saved.\n\n${M}` }]), "resultRollback plan saved.", "on the last line of a real answer: the answer stays");
eq(kinds([{ type: "result", result: "The real answer" }, { type: "result", result: M }]), "resultThe real answer|quiet", "a later quiet result leaves the earlier answer the last one");
eq(kinds([note, { type: "text", text: M }], { status: "running" }), "textI'll verify the cleanup report.|quiet", "live, before the turn ends");
eq(hideQuiet(chat([note, { type: "result", result: M, seq: 9 }]))[0].events[1].seq, 9, "its seq stays, for pins and paging");
ok(!hideQuiet(chat([note, { type: "result", result: M }]))[0].quiet, "a turn with progress stays on screen");
ok(!!hideQuiet(chat([call, { type: "text", text: M }, { type: "result", result: M }]))[0].quiet, "one with only the marker doesn't");
ok(!!hideQuiet(chat([{ type: "text", text: M }, call, { type: "result", result: "" }]))[0].quiet, "nor one whose result came empty");
for (const said of [`It ends in ${M} when routine.`, `> ${M}`, `\`${M}\``, `\`\`\`\n${M}\n\`\`\``])
  eq(withoutMarker(said), said, `quoted or mid-sentence it is text: ${JSON.stringify(said)}`);
const steer = [{ type: "steer", text: M }, { type: "result", result: M }];
eq(kinds(steer), `steer${M}|quiet`, "your own words are never touched");
const other = chat([{ type: "result", result: M }], { sent_by: "dashboard" });
ok(hideQuiet(other) === other, "nor an ordinary chat, down to the array");
const cut = [...chat([call], { status: "error" }), ...chat([{ type: "result", result: M }], { id: "u", prompt: "⏮ Claude Code carried on", sent_by: null })];
eq(hideQuiet(cut)[1].events[0].type, "quiet", "a check-in a restart cut and carried on is still one");
eq(hideQuiet([...cut.slice(0, 1), ...chat([{ type: "result", result: M }], { prompt: "hello", sent_by: null })])[1].events[0].type, "result", "your next prompt isn't");
const raw = chat([note, { type: "result", result: M }]);
ok(hideQuiet(raw)[0] === hideQuiet(raw)[0], "a poll with nothing new redraws nothing");
eq((raw[0].events[1] as E).result, M, "what the store sent is left as it was");

// --- its designs (bridge/butler_designs.py) -------------------------------------------
const design = (board: string, x: Partial<ButlerDesign> = {}): ButlerDesign => ({ board, session: "s1", title: board, pages: 1, at: 1, ...x });
eq(designsOf({}), { here: [], away: "" }, "no design, or an older bridge: no button");
eq(designsOf({ designs: [design("b"), design("a")] }).here.map((d) => d.board), ["b", "a"], "newest first, as sent");
eq(designsOf({ designs: [design("b", { away: "arda" })] }), { here: [], away: "arda" }, "on another machine: named, not offered");
eq(designsOf({ designs: [design("b", { away: "arda", node: "n1", there: "r1" })] }).here.map((d) => d.board), ["b"], "unless this one can open it there");
eq(designsOf({ designs: [design("b", { away: "arda", node: "n1" })] }).away, "arda", "which takes the chat's id there too");
eq(designsOf({ designs: [design("b", { away: "arda" }), design("a")] }).here.map((d) => d.board), ["a"], "one that opens here wins");
eq([designLabel(design("Home")), designLabel(design("Home", { pages: 3 }))], ["Home", "Home · 3 pages"], "pages are said when there are several");
eq(designLabel(design("Home", { pages: 3, away: "arda" })), "Home · 3 pages · on arda", "and its machine, when not this one");

// --- waiting for its own checks -----------------------------------------------------
const waits = task(1, { live: "waiting", label: "Waiting for checks", wait: { kind: "checks", checks: [{ id: "chk-1", command: "npm test" }, { id: "chk-2", command: "pytest" }], then: "report", since: 1 } });
eq(checksWait(waits), { commands: ["npm test", "pytest"], then: "report" }, "the checks it waits for, and what comes next");
ok(groupOf(waits) === "progress" && lookOf(waits) === "waiting", "it is under way, with the wait glyph");
eq(checksWait(task(2, { live: "waiting", label: "waiting on CI run 9" })), null, "a CI wait, or an older bridge, isn't one");
eq(checksWait({ ...waits, live: "working" }), null, "a task at work waits for nothing");

// --- a cancel another machine hasn't confirmed ---
const gone = task(9, { state: "cancelled", live: "cancelled", cancel: { state: "unreachable", line: "x" } });
ok(unconfirmed(gone) && !unconfirmed({ ...gone, cancel: { state: "confirmed", line: "" } }), "unconfirmed until that machine says yes");
ok(unsureWord([gone]) === "· cancel unconfirmed" && unsureWord([gone, gone]) === "· 2 cancels unconfirmed" && unsureWord([]) === "", "the folded group says it");
ok(!unconfirmed(task(9, { state: "cancelled", live: "cancelled" })), "a task that ran only here, or an older bridge, claims nothing");

// --- limits (bridge/butler_locks.py) ---
const slot = (seq: number | null, over: Partial<ButlerSlot> = {}): ButlerSlot => ({
  id: seq ?? 0, session: "s", seq, title: seq ? `task ${seq}` : "", kind: "check", label: "pytest", node_name: "", state: "held", since: 0, granted: 1000, ...over });
const lock = (over: Partial<ButlerLock> = {}): ButlerLock => ({ name: "tests", limit: 2, note: "", used: 2, over: 0, held: [slot(1), slot(2)], waiting: [], lost: [], ...over });
eq(lockLine(lock()), { use: "2 of 2 in use", line: "", warn: "" }, "a full limit, nobody waiting");
eq(lockLine(lock({ limit: 1, over: 1, held: [slot(1), slot(2, { unconfirmed: true })], waiting: [slot(3)], lost: [slot(4)] })),
  { use: "2 of 1 in use", line: "1 waiting", warn: "1 over the limit · 1 unconfirmed · 1 lost" }, "what isn't certain is on the line itself");
eq(slotLine(slot(1), 1000 + 61), { word: "In use", who: "#1 task 1", warn: false, more: "pytest · 1 min" }, "a holder");
eq(slotLine(slot(3, { state: "waiting", position: 1, since: 1000, node_name: "arda" }), 1010).word, "1 in line", "its place");
eq(slotLine(slot(3, { state: "waiting", position: null, asleep: true }), 1010).word, "Paused", "one that let its turn pass has no place");
eq(slotLine(slot(null), 1000).who, "The Butler", "the Butler's own check");
ok(slotLine(slot(4, { at: 900, why: "x" }), 1000).more.includes("may still run"), "a lost one never reads as over");
eq(unenforcedLine({ node: "n", name: "arda", why: "old", tasks: [3, 4] }), "Not enforced on arda for #3, #4: old", "and where it doesn't hold");
