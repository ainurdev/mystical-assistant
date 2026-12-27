import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import type { RunEvent } from "../../shared/node/index.ts";
import { keyAt, opens, readEvents, stepExtra, textOf, withoutRunCommands, type EventRow } from "../../shared/eventRows/index.ts";
import { BACKGROUND, ODD, RUNS, TURNS } from "./mock.ts";
import { FIELDS, SAMPLES as S } from "./samples.gen.ts";

const rows = (events: unknown[], live = false): EventRow[] => [...readEvents("t", events as RunEvent[], { live }).values()].flatMap((r) => ("row" in r ? [r.row] : []));
const only = (e: unknown, live = false): EventRow => { const [r, ...more] = rows([e], live); assert.ok(r && !more.length); return r; };
const says = (r: EventRow) => [r.outcome, r.word, r.title, r.note];

test("each kind the desktop makes has words of its own", () => {
  assert.deepEqual(says(only(S.plan)), ["none", undefined, "Made a plan: 5 steps", undefined]);
  const later = only(S.plan_later);
  assert.deepEqual([later.title, later.progress], ["Plan: 2 of 5 done", { done: 2, total: 5 }]);
  assert.deepEqual(later.items?.map((i) => i.text), ["Step 1 done: Read how the basket adds up", "Step 2 now reads: Round once, after the discount", "Started step 2: Round once, after the discount",
    "Step 3, 1 of 2 parts done: Test the edge cases", "Skipped step 4: Check the receipt", "Added step 5: Tell the shop", "Dropped a step: Write the note"]);
  assert.deepEqual(says(only(S.checks)), ["ok", "Passed", "Checks", "121 passed, 3 skipped, 42 s"]);
  assert.deepEqual(says(only(S.checks_failed)), ["failed", "Failed", "Checks", "118 passed, 2 failed, 3 skipped, 1 new failure, 42 s"]);
  assert.deepEqual(says(only(S.checks_known)), ["ok", "Passed", "Checks", "118 passed, 2 failed, 3 skipped, all 2 known before, 42 s"]);
  assert.deepEqual(says(only(S.checks_code)), ["failed", "Failed", "Checks", "Exit code 2, 42 s"]);
  assert.equal(only({ ...S.checks_code, code: 124, tail: "…\n(timed out)" }).word, "Timed out");
  assert.deepEqual(says(only(S.merge_conflict)).slice(0, 2), ["failed", "Clashes"]);
  assert.deepEqual([S.butler_started, S.butler_held, S.butler_answered, S.butler_failed].map((e) => { const r = only(e); return [r.outcome, r.word]; }), [["none", undefined], ["none", undefined], ["ok", "Answered"], ["failed", "Not delivered"]]);
  assert.deepEqual(says(only(S.rule_blocked)), ["refused", "Blocked", "Rule: Protect paths", "It didn't run, Edit"]);
  assert.equal(only(S.ratelimit).until, 1798200000);
  assert.deepEqual(says(only(S.browser)), ["none", undefined, "Opened a page in the Mystical browser", "shop.example"], "its site, and nothing of the rest of its address");
  assert.equal(only(S.report).items?.[0]?.text, "The whole report is on the desktop.");
  assert.deepEqual(only(S.report_kept).parts?.map((p) => p.label), ["Summary", "The report, as it was then"]);
  // Every type the source has a literal for is drawn as something this app knows.
  assert.deepEqual(rows(Object.values(S)).filter((r) => r.kind === "unknown" || r.kind === "partial"), []);
  assert.ok(Object.keys(FIELDS).length >= 25);
});

test("what ends later changes where it began, and no end is never a good one", () => {
  const all = [S.background, S.background_notify, S.secret, S.proposal, S.computer, { type: "text", text: "Meanwhile" }] as RunEvent[];
  const live = rows(all, true), over = rows(all);
  assert.deepEqual(live.map((r) => r.outcome), ["running", "waiting", "waiting", "running"]);
  assert.match(live[0]?.note ?? "", /hears of it/);
  assert.deepEqual(over.map((r) => [r.outcome, r.word]), [["unknown", "End not recorded"], ["unknown", "No answer recorded"], ["unknown", "No answer recorded"], ["none", undefined]]);
  const ended = [...all, S.background_failed, S.secret_given, { type: "permission_resolved", request_id: "req-plan", behavior: "deny" }, S.computer_stopped];
  assert.deepEqual(rows(ended, true).map((r) => [r.key, r.outcome]), [["t:0", "failed"], ["t:2", "ok"], ["t:3", "refused"], ["t:4", "stopped"], ["t:9", "stopped"]]);
  const read = readEvents("t", ended as RunEvent[], { live: true });
  assert.deepEqual([keyAt(read, "t", 6), keyAt(read, "t", 5), read.has(5)], ["t:0", "t:5", false]);
  assert.deepEqual([S.background_expired, { ...S.background_failed, state: "melted" }].map((e) => rows([S.background, e])[0]?.outcome), ["stopped", "unknown"]);
  // An answer that can't be read is neither a yes nor a no.
  assert.equal(rows([S.proposal, { type: "permission_resolved", request_id: "req-plan", behavior: "perhaps" }])[0]?.outcome, "unknown");
  // Tries in a row are one row, which says it goes on only while it is the last thing.
  const tries = [S.retry, { ...S.retry, attempt: 2 }];
  assert.deepEqual(says(rows(tries, true)[0]!), ["running", "Trying", "Asks again: the service is overloaded", "Try 2 of 10."]);
  assert.deepEqual(rows([...tries, { type: "text", text: "x" }], true).map(says), [["none", undefined, "Asked again 2 times: the service is overloaded", undefined]]);
});

test("streaming, page by page: keys stay, order stays, nothing gets lost or comes twice", () => {
  for (const { events } of TURNS) {
    let had: string[] = [];
    for (let n = 1; n <= events.length; n++) {
      const read = readEvents("t", events.slice(0, n), { live: true }), keys = [...read].flatMap(([i, r]) => ("row" in r ? [[i, r.row.key] as const] : []));
      assert.ok(keys.every(([i, k]) => k === `t:${i}`));
      assert.deepEqual(keys.map(([, k]) => k).slice(0, had.length), had);
      for (const r of read.values()) if ("into" in r) assert.ok(keys.some(([, k]) => k === r.into));
      had = keys.map(([, k]) => k);
    }
    assert.deepEqual(readEvents("t", events, { live: false }), readEvents("t", JSON.parse(JSON.stringify(events)) as RunEvent[], { live: false }), "a reload reads the same");
  }
});

test("private fields, addresses and markup never come through", () => {
  const all = JSON.stringify([...TURNS.flatMap((t) => rows(t.events)), ...rows(ODD)].map(({ event: _, ...r }) => r));
  for (const no of ["PRIVATE", "/home/", "abc123def456", "ticket=", "before.png", "tracker.example", "abcdef123456", "review loop you offered", "‮"]) assert.ok(!all.includes(no), no);
  const kept = only(S.report_kept).parts?.[1]?.text ?? "";
  assert.ok(kept.includes("[Picture: before]") && kept.includes("<script>alert(1)</script>"), "a picture is a word, markup is text");
  const shown = (tail: string) => only({ ...S.checks, tail }).parts?.at(-1)?.text;
  assert.equal(shown("\u001b[31mred\u001b[0m\r\nAuthorization: Bearer abcdefghijklmnop\nhttps://kim:hunter2@git.example/x\nDB_PASSWORD=hunter2 tokens: 1200"),
    "red\nAuthorization: Bearer [hidden]\nhttps://[hidden]@git.example/x\nDB_PASSWORD=[hidden] tokens: 1200");
  assert.equal(stepExtra({ type: "tool_done", sources: [{ url: "https://docs.example/a?key=1", title: "How it works" }, { url: "javascript:x" }, null] }), "Pages read:\nHow it works, docs.example");
  // The owner of a card gets the object itself, and only the owner.
  assert.equal(only(S.data).event, S.data);
  assert.equal(only(S.checks).event, undefined);
  // A field this app has no name for stays on it too: #88 reads `board`, and `session` where a desktop sends one.
  const design = { ...S.design, session: "e5".repeat(16), live: true, newer: 1 };
  assert.equal(only(design).event, design);
  assert.ok(!textOf(only(design), true).includes("e5e5"));
});

test("a Run keeps that it was asked, and loses its command, its output and any word of success", () => {
  const list = [S.design, ...RUNS] as RunEvent[], safe = withoutRunCommands(list), all = JSON.stringify(safe);
  assert.ok(!/PRIVATE|SHOP_PASS|lines|could not/.test(all), all);
  assert.equal(safe.length, list.length);
  assert.equal(safe[0], list[0], "what isn't a Run is the object that came");
  assert.equal(safe[2], list[2]);
  assert.deepEqual((safe as readonly Record<string, unknown>[]).filter((e) => e.type === "tool").map((e) => [e.id, e.name, e.summary]), [["run1", "mcp__verify__Run", "its details aren't shown here"], ["run2", "mcp__verify__Run", "its details aren't shown here"], ["run3", "mcp__verify__Run", "action=stop"]]);
  assert.equal(withoutRunCommands([S.plan, S.checks] as RunEvent[]).length, 2);
  // Nothing of another tool's is taken away, also beside a Run, and names that only look like it are left alone.
  const bash = { type: "tool_done", id: "b1", output: "kept", stat: "exit 0" }, near = { type: "tool", id: "n", name: "rerun_project_tests", summary: "kept" }, other = { type: "tool", id: "c", name: "mcp__mystical__call_tool", summary: "server=mystical, tool=server_logs" };
  const beside = [RUNS[2], { type: "tool", id: "b1", name: "Bash", summary: "ls" }, bash, near, other] as RunEvent[];
  withoutRunCommands(beside).slice(1).forEach((e, i) => assert.equal(e, beside[i + 1]));
  // An end without an id goes where the fold puts it, past a broken step, and a second end of the same step stays shut.
  const twice = withoutRunCommands([{ type: "tool", id: "r", name: "mcp__verify__Run", summary: "PRIVATE" }, { type: "tool", name: "Bash" }, { type: "tool_done", is_error: true, stat: "PRIVATE" }, { type: "tool_done", id: "r", output: "PRIVATE" }] as unknown as RunEvent[]);
  assert.ok(!JSON.stringify(twice).includes("PRIVATE"));
  // Ends without an id, a broken call, and an end whose start isn't in this list.
  const bare = withoutRunCommands([{ type: "tool", name: "mcp__verify__Run", summary: "PRIVATE" }, { type: "tool_done", output: "PRIVATE" }, { type: "tool", id: "b", name: "mcp__verify__Run", summary: 7, detail: "PRIVATE" }, null] as unknown as RunEvent[]);
  assert.ok(!JSON.stringify(bare).includes("PRIVATE"));
  const lost = only({ type: "tool_done", id: "gone", output: "PRIVATE", stat: "PRIVATE" });
  assert.ok(!JSON.stringify(lost).includes("PRIVATE") && !opens(lost) && !textOf(lost, true).includes("PRIVATE"));
});

test("a Butler's call that sends words keeps its name, its place and its end, and no other call loses any", () => {
  const call = (name: string, summary: string, more: object = {}) => ({ type: "tool", id: name + summary.length, name, summary, detail: "PRIVATE", ...more });
  const list = [call("mcp__mystical__butler_start", "tasks=[{'brief': 'PRIVATE"), { type: "tool_done", id: "mcp__mystical__butler_start25", ms: 4, is_error: true }, call("mcp__mystical__butler_tell", "task=1 · text=PRIVATE"),
    call("mcp__mystical__call_tool", "server=mystical, tool=butler_answer, arguments=PRIVATE"), { type: "permission", request_id: "r", tool_name: "mcp__mystical__butler_tell", summary: "task=1, text=PRIVATE", detail: "PRIVATE" }] as unknown as RunEvent[];
  const safe = withoutRunCommands(list, null) as unknown as Record<string, unknown>[];
  assert.ok(!JSON.stringify(safe).includes("PRIVATE"), JSON.stringify(safe));
  assert.deepEqual(safe.map((e) => [e.type, e.name ?? e.tool_name]), [["tool", "mcp__mystical__butler_start"], ["tool_done", undefined], ["tool", "mcp__mystical__butler_tell"], ["tool", "mcp__mystical__butler_answer"], ["permission", "mcp__mystical__butler_tell"]]);
  assert.equal(safe[1], list[1]);
  const kept = [call("mcp__mystical__butler_status", "which=running"), call("mcp__mystical__butler_task", "task=1, state=done"), call("mcp__other__butler_tell", "text=x"), call("butler_tell", "x"), call("Bash", "butler_tell x")] as unknown as RunEvent[];
  assert.equal(withoutRunCommands(kept, null), kept);
  assert.ok(!JSON.stringify(withoutRunCommands(list)).includes("PRIVATE"), "nor where the turn doesn't say what ran it");
});

test("work in the background says which, how it stands and how it ended, and none of its words", () => {
  const list = JSON.parse(JSON.stringify(BACKGROUND)) as RunEvent[], before = JSON.stringify(list);
  for (let n = 1; n <= list.length; n++) for (const live of [true, false]) for (const r of rows(list.slice(0, n), live)) {
    const { event: _, ...shown } = r;
    assert.ok(!/PRIVATE|SHOP_PASS|srv|no such/.test(JSON.stringify(shown) + textOf(r) + textOf(r, true)));
    assert.ok(!opens(r) && !r.items && !r.parts && !r.tease, "there is nothing to open");
  }
  assert.equal(JSON.stringify(list), before);
  const all = (live: boolean) => rows(list, live).map((r) => [r.key, r.title, r.word, r.note]);
  const same = [["t:0", "Background command 1", "Failed", undefined]], rest = [["t:3", "Waits up to 20 min for work in the background", undefined, undefined], ["t:5", "Work in the background", "Stopped", "The wait for it ran out."],
    ["t:6", "Background command 3", "End not recorded", "Its number was given to a newer one."], ["t:7", "Background command 4", "Finished", undefined]];
  assert.deepEqual(all(true), [...same, ["t:1", "Background monitor 2", "Running", undefined], ...rest]);
  assert.deepEqual(all(false), [...same, ["t:1", "Background monitor 2", "End not recorded", "The turn is over, and nothing says how this went."], ...rest]);
  assert.match(rows(list.slice(0, 3), true)[0]?.note ?? "", /hears of it/);
  // One without an id can't be ended, so it isn't left running when the turn is over.
  assert.deepEqual(says(only({ type: "background", text: "PRIVATE" })).slice(0, 3), ["unknown", "End not recorded", "Background command"]);
});

test("missing, odd and huge events are a row each and never an error", () => {
  const read = readEvents("t", [...ODD, null, 7, [], { type: 5 }, { type: "constructor" }, { type: "plan", steps: "x", first: true }] as RunEvent[], { live: false });
  assert.equal(read.size, ODD.length + 6);
  const r = rows(ODD), of = (kind: string) => r.filter((x) => x.kind === kind);
  assert.match(of("unknown")[0]?.title ?? "", /hologram/);
  assert.match(of("unknown")[0]?.note ?? "", /2 of them/);
  assert.deepEqual(of("checks").map((x) => [x.outcome, x.parts?.[0]?.cut]), [["unknown", true]]);
  assert.ok(of("plan").every((x) => !x.progress));
  assert.deepEqual(of("partial").map((x) => x.outcome), ["unknown", "unknown", "failed"]);
  assert.ok(of("report")[0]?.parts?.[1]?.cut);
  assert.deepEqual(readEvents("t", [], { live: true }).size, 0);
  // What a hostile text could make slow.
  const at = performance.now();
  for (const x of ["![", "![](", "[](", "sk-", "eyJ", "token", "-----BEGIN PRIVATE KEY-----", "\u001b]", "://a:", "a-"]) only({ ...S.report_kept, snapshot: x.repeat(256 * 1024 / x.length) });
  assert.ok(performance.now() - at < 4000);
});

test("a long history folds fast, and the words of a row can be searched", () => {
  const events = Array.from({ length: 400 }, () => TURNS.flatMap((t) => t.events)).flat(), at = performance.now();
  readEvents("t", events, { live: true });
  assert.ok(performance.now() - at < 1500, `${events.length} events`);
  const r = only(S.report_kept);
  assert.ok(opens(r) && !textOf(r).includes("Round once") && textOf(r, true).includes("Round once"));
});

test("nothing here reaches the mock, React, a platform or a network", () => {
  for (const [dir, may] of [["../../shared/eventRows/", /^\.\/[a-z]+\.ts$|^\.\.\/node\/index\.ts$|^\.\.\/backgroundControls\/command\.ts$/], ["../../mobile/src/eventRows/", /^react(-native(-svg)?)?$|^\.\/[A-Za-z]+$|^\.\.\/sidebar$|^\.\.\/\.\.\/\.\.\/shared\/(themes|(node|eventRows)\/index\.ts)$/]] as const) {
    const at = new URL(dir, import.meta.url);
    for (const f of readdirSync(at)) {
      const src = readFileSync(new URL(f, at), "utf8");
      for (const [, from] of src.matchAll(/ from "([^"]+)"/g)) assert.match(from ?? "", may, f);
      assert.doesNotMatch(src, /\bfetch\(|Linking|<Image|console\.|AsyncStorage|dangerously|eval\(/, f);
    }
  }
});
