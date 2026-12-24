// Run: node --experimental-strip-types --no-warnings src/lib/butler.check.ts
import { checksWait, designLabel, designsOf, groupOf, groupTasks, lockLine, prText, progressText, segments, slotLine, unconfirmed, unenforcedLine, unsureWord, stripText, whereText, canTell, isOpen, type ButlerDesign, type ButlerLock, type ButlerSlot, type ButlerTask } from "./butler.ts";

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

const eq = (got: unknown, want: unknown, what: string) =>
  ok(JSON.stringify(got) === JSON.stringify(want), `${what} — got ${JSON.stringify(got)}`);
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
eq(designsOf({ designs: [design("b", { away: "arda", node: "n1" })] }).here, [], "even one the dashboard can open: the phone has no way there");
eq(designsOf({ designs: [design("b", { away: "arda" }), design("a")] }).here.map((d) => d.board), ["a"], "one that opens here wins");
eq([designLabel(design("Home")), designLabel(design("Home", { pages: 3 }))], ["Home", "Home · 3 pages"], "pages are said when there are several");

// ---- waiting for its own checks
const waits = task({ live: "waiting", label: "Waiting for checks", wait: { kind: "checks", checks: [{ id: "chk-1", command: "npm test" }, { id: "chk-2", command: "pytest" }], then: "report", since: 1 } });
ok(checksWait(waits)?.commands.join() === "npm test,pytest" && checksWait(waits)?.then === "report", "the checks it waits for, and what comes next");
ok(groupOf(waits) === "progress", "waiting for its checks is still in progress");
ok(checksWait(task({ live: "waiting" })) === null, "a CI wait, or an older bridge, isn't one");

// --- a cancel another machine hasn't confirmed ---
const gone = task({ state: "cancelled", live: "cancelled", cancel: { state: "unreachable", line: "x" } });
ok(unconfirmed(gone) && !unconfirmed({ ...gone, cancel: { state: "confirmed", line: "" } }), "unconfirmed until that machine says yes");
ok(unsureWord([gone]) === "· cancel unconfirmed" && unsureWord([gone, gone]) === "· 2 cancels unconfirmed" && unsureWord([]) === "", "the folded group says it");
ok(!unconfirmed(task({ state: "cancelled", live: "cancelled" })), "a task that ran only here, or an older bridge, claims nothing");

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
