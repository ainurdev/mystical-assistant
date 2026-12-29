/** The rows inside the chat's own fold. It needs wiring.patch, so it comes with it. */
import { refOf } from "../../shared/backgroundControls/index.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RunEvent } from "../../shared/node/index.ts";
import { asking } from "../../shared/sessions/card.ts";
import { foldTurn, joinLive, keepSame } from "../../shared/sessions/fold.ts";
import { textOf, withoutRunCommands } from "../../shared/eventRows/index.ts";
import { BACKGROUND, ODD, RUN_PROJECTS, RUNS, TURNS, UNNAMED } from "./mock.ts";
import { SAMPLES as S } from "./samples.gen.ts";

const turn = { id: "t", prompt: "Go", started: 0, sent_by: null };

test("the fold keeps its own rows, puts these between them, and nothing is a grey line any more", () => {
  const rows = foldTurn(turn, TURNS[0]!.events, { live: false });
  assert.deepEqual(rows.map((r) => (r.k === "event" ? r.row.kind : r.k)), ["prompt", "proposal", "plan", "text", "work", "plan", "checks", "checks", "checks", "report", "offer", "text"]);
  for (const t of TURNS) assert.ok(!JSON.stringify(foldTurn(turn, t.events, { live: false })).includes("Not shown on the phone yet"));
  const odd = foldTurn(turn, ODD as RunEvent[], { live: false });
  assert.equal(new Set(odd.map((r) => r.key)).size, odd.length);
});

test("a Run is a step that #91 can find, and its command is in no row, opened or shut", () => {
  for (const live of [true, false]) {
    const rows = foldTurn(turn, joinLive(RUNS.slice(0, 4), RUNS), { live });
    assert.ok(!/PRIVATE|SHOP_PASS|could not|3 lines/.test(JSON.stringify(rows)));
    const steps = rows.flatMap((r) => (r.k === "work" ? r.steps : []));
    assert.deepEqual(steps.map((s) => [s.key, s.name, s.text, s.state, s.stat]), [["t:2", "mcp__verify__Run", "its details aren't shown here", "done", "result not recorded"],
      ["t:4", "mcp__verify__Run", "its details aren't shown here", "failed", undefined], ["t:6", "mcp__verify__Run", "action=stop", "done", "result not recorded"]]);
    assert.ok(rows.some((r) => r.k === "note" && r.text === "Allowed: Start or stop the dev server, its details aren't shown here"));
  }
  // Cut off before its end: asked, and nothing more.
  assert.deepEqual(foldTurn(turn, RUNS.slice(2, 3), { live: false }).flatMap((r) => (r.k === "work" ? r.steps.map((s) => s.state) : [])), ["unknown"]);
});

const freeze = <T,>(v: T): T => { if (typeof v === "object" && v !== null) { Object.values(v).forEach(freeze); Object.freeze(v); } return v; };
/** All that a row can show, say, copy or be searched for: every string in it. */
const words = (v: unknown): string => JSON.stringify(v);

test("run_project of Codex, an ACP agent and call_tool loses its arguments too, and keeps its own name", () => {
  const events = freeze(JSON.parse(JSON.stringify([...RUNS, ...RUN_PROJECTS])) as RunEvent[]), before = JSON.stringify(events);
  for (let n = 1; n <= events.length; n++) for (const live of [true, false]) {      // each moment of a stream, and a reload of it
    const rows = foldTurn(turn, joinLive(events.slice(0, n >> 1), events.slice(0, n)), { live });
    assert.ok(!/PRIVATE|SHOP_PASS|\d lines/.test(words(rows)), `${n}`);
    // Each end alone, with its start in no list.
    for (const r of foldTurn(turn, [events[n - 1]!], { live })) if (r.k === "event") assert.ok(!/PRIVATE|SHOP_PASS/.test(textOf(r.row, true)));
  }
  assert.equal(JSON.stringify(events), before);
  const rows = foldTurn(turn, events, { live: false }), steps = rows.flatMap((r) => (r.k === "work" ? r.steps : [])).slice(3);
  assert.deepEqual(steps.map((s) => [s.name, s.text, s.state, s.stat, s.detail, s.output]), [
    ["mcp__mystical__run_project", "its details aren't shown here", "done", "result not recorded", undefined, undefined],
    ["mcp__mystical__run_project", "action=stop", "failed", undefined, undefined, undefined],
    ["mcp__mystical__run_project", "its details aren't shown here", "done", "result not recorded", undefined, undefined],
    ["mcp__mystical__call_tool", "its details aren't shown here", "done", "result not recorded", undefined, undefined]]);
  assert.ok(rows.some((r) => r.k === "note" && r.text === "Denied: Start or stop the dev server, its details aren't shown here"));
  // The card that waits for an answer doesn't go through here: it still says all of it.
  const card = freeze({ request_id: "live", kind: "permission", tool_name: "mcp__mystical__run_project", summary: "Allow it?", input: { params: { command: "PRIVATE-RUN serve" } } });
  assert.match(asking(card as unknown as Parameters<typeof asking>[0], "Studio").body, /PRIVATE-RUN serve/);
});

test("a call or an approval that the record doesn't name says so, with its outcome and nothing else of it", () => {
  const events = freeze(JSON.parse(JSON.stringify(UNNAMED)) as RunEvent[]), before = JSON.stringify(events), last = foldTurn(turn, events, { live: false });
  for (let n = 1; n <= events.length; n++) for (const live of [true, false]) {
    const rows = foldTurn(turn, events.slice(0, n), { live });
    assert.ok(!/PRIVATE|server_logs|arguments|\d lines/.test(words(rows)), `${n}`);
    // What came later moves nothing that was there.
    assert.deepEqual(rows.map((r) => r.key), last.map((r) => r.key).slice(0, rows.length));
  }
  assert.equal(JSON.stringify(events), before);
  const unclear = "the record doesn't say which tool, so its details aren't shown";
  assert.deepEqual(last.flatMap((r) => (r.k === "work" ? r.steps : [])).map((s) => [s.name, s.text, s.state, s.stat]), [
    ["mcp__mystical__call_tool", unclear, "failed", undefined], ["mcp__mystical__call_tool", unclear, "done", "result not recorded"], ["mcp__mystical__call_tool", unclear, "done", "result not recorded"],
    ["Tool without a name", unclear, "done", "result not recorded"], ["mcp__mystical__run_project", "its details aren't shown here", "failed", undefined]]);
  assert.deepEqual(last.flatMap((r) => (r.k === "note" ? [r.text] : [])), [`Allowed: A tool; ${unclear}`, `Denied: A tool; ${unclear}`, `Asked for approval: A tool; ${unclear}\nNo answer is recorded.`]);
});

test("a tool that has a name, and what the agent says, stay whole", () => {
  const events = freeze([
    { type: "tool", id: "a", name: "mcp__mystical__call_tool", summary: "server=mystical, tool=server_logs, arguments={'note': 'after run_project'}" }, { type: "tool_done", id: "a", stat: "40 lines" },
    { type: "tool", id: "b", name: "mcp__mystical__call_tool", summary: "server=linear · tool=list_issues" }, { type: "tool_done", id: "b", is_error: true, stat: "no such team" },
    { type: "tool", id: "c", name: "mcp__other__run_project", summary: "id=4" }, { type: "tool_done", id: "c", stat: "2 lines" },
    { type: "tool", id: "d", name: "Bash", summary: "npm test", detail: "npm test -- --all" }, { type: "tool", id: "f", name: "run_project", summary: "run_project" },
    // Beside a call that waits, an approval that names another open step is that step's.
    { type: "permission", request_id: "acp-3", tool_name: "Bash", summary: "npm test" }, { type: "permission_resolved", request_id: "acp-3", behavior: "allow" }, { type: "tool_done", id: "d", output: "all passed" }, { type: "tool_done", id: "f" },
    { type: "permission", request_id: "acp-4", tool_name: "Delete old.txt", summary: "old.txt" }, { type: "text", text: "I started it with run_project." },
  ] as RunEvent[]);
  const rows = foldTurn(turn, events, { live: true }), all = words(rows);
  for (const kept of ["tool=server_logs", "after run_project", "40 lines", "tool=list_issues", "no such team", "mcp__other__run_project", "id=4", "npm test -- --all", "all passed", "Allowed: npm test", "Asked for approval: old.txt", "I started it with run_project."]) assert.ok(all.includes(kept), kept);
  const safe = withoutRunCommands(events);
  assert.deepEqual(events.flatMap((e, i) => (safe[i] === e ? [] : [i])), [7, 11], "only the call itself was replaced");
});

test("work in the background: its words are in no row of the chat, and each row leads to its own event", () => {
  const events = freeze(JSON.parse(JSON.stringify([...BACKGROUND, { type: "tool", id: "b", name: "Bash", summary: "npm test" }])) as RunEvent[]);
  for (const live of [true, false]) {
    let led = 0;
    const rows = foldTurn(turn, joinLive(events.slice(0, 4), events), { live });
    assert.ok(!/PRIVATE|SHOP_PASS/.test(JSON.stringify(rows)));
    assert.ok(words(rows).includes("npm test"));
    const kept = rows.flatMap((r) => (r.k === "event" && /^Background/.test(r.row.title) ? [events[Number(r.key.split(":")[1])]] : []));
    assert.deepEqual(kept, [0, 1, 6, 7].map((i) => events[i]));
    // The row's owner gets which command it is, told by a print of its words, and leads to the very same one as the event does.
    for (const r of rows) if (r.k === "event" && r.row.event) {
      const at = { nodeId: "a", project: "/p", chatId: "c" }, ref = refOf(at, r.row, r.row.event);
      assert.deepEqual(ref, refOf(at, r.row, events[Number(r.key.split(":")[1])]!)); // null for a row that starts none
      if (ref) led++;
    }
    assert.ok(led >= 2);
  }
});

test("a design, a view and a picture reach their owner as the object that came, also after more has come", () => {
  const design = { ...S.design, session: "e5".repeat(16), seq: 4, turn_id: "t", at: 9 }, events: RunEvent[] = [S.data, design, S.figure];
  const given = (rows: ReturnType<typeof foldTurn>) => rows.flatMap((r) => (r.k === "event" ? [r.row.event] : []));
  const before = foldTurn(turn, joinLive(events, []), { live: true });
  given(before).forEach((e, i) => assert.equal(e, events[i]));
  // The live list has copies of its own. A card is a memo on its event, so the first one stays.
  const live = [...events.map((e) => JSON.parse(JSON.stringify(e)) as RunEvent), S.checks], after = keepSame(before, foldTurn(turn, joinLive(events, live), { live: true }));
  given(after).slice(0, 3).forEach((e, i) => assert.equal(e, events[i]));
  assert.equal(after.length, before.length + 1);
});
