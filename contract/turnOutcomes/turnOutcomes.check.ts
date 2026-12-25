/** node --test contract/turnOutcomes/turnOutcomes.check.ts */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { RunEvent } from "../../shared/node/index.ts";
import { CODES, endingContext, endingOf, sayEnding, type Cause, type EndedTurn, type EndingContext, type TurnEnding } from "../../shared/turnOutcomes/index.ts";

interface Case { turn: EndedTurn & { outcome?: { code: string } }; events: RunEvent[] }
const real = (JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { cases: Record<string, Case> }).cases;
const X: EndingContext = { desktop: "Studio", online: true, writes: true, waits: false, paired: false, elsewhere: false, limitRow: false };
const over = { state: "over", row: "desktop" } as const;
const clean = (e: TurnEnding | null) => { const all = JSON.stringify([e, e && sayEnding(e, X)]); assert.doesNotMatch(all, /PRIVATE|kim|token|Traceback|claude exited|API Error/); return e; };
const row = (status: string, outcome?: unknown): EndedTurn => ({ id: "t", status: status as EndedTurn["status"], runtime: "claude:1", outcome });
const text: RunEvent = { type: "text", text: "I began." }, error: RunEvent = { type: "error", message: "PRIVATE" }, stop: RunEvent = { type: "stopped" };

test("a real desktop's rows: its reason is taken, and none of its words", () => {
  const seen = new Set<string>();
  for (const [name, { turn, events }] of Object.entries(real)) {
    const e = clean(endingOf(turn, events, over));
    if (turn.status === "done") { assert.equal(e?.cause, name === "stopped" ? "stopped" : undefined, name); continue; }
    assert.deepEqual([e?.cause, e?.basis], [turn.outcome?.code, "said"], name);
    seen.add(e!.cause);
  }
  assert.deepEqual([...seen].sort(), [...CODES].sort());
  assert.equal(endingOf(real["crashed, then stopped"]!.turn, real["crashed, then stopped"]!.events, over)?.stopped, true);
});

test("without the desktop's reason, as at \"run\" or on an older desktop: the same or less, never another one", () => {
  const vague: Record<string, Cause> = { interrupted: "unsaid", restarted: "unsaid", empty: "unsaid", silent: "unsaid", crashed: "unsaid", "crashed, then stopped": "unsaid", failed: "unsaid", delivered: "unsaid" };
  for (const [name, { turn, events }] of Object.entries(real)) {
    if (turn.status === "done") continue;
    const old = clean(endingOf({ ...turn, outcome: undefined }, events, over)), code = turn.outcome!.code;
    assert.equal(old?.cause, vague[name] ?? code, name);
    assert.notEqual(old?.basis, "said", name);
    const phone = clean(endingOf({ id: turn.id, status: "running" }, events, { state: "over", row: "phone" }));
    assert.equal(phone?.cause, name === "interrupted" ? "unseen" : vague[name] ?? code, name);
  }
  assert.equal(endingOf({ id: "t", status: "running" }, real.well!.events, { state: "over", row: "phone" }), null);
  assert.match(sayEnding(endingOf({ ...real.limit!.turn, outcome: null }, real.limit!.events, over)!, X).text, /may be something else/);
});

test("conflicting, unknown and malformed records", () => {
  const cause = (t: EndedTurn, events: unknown[] = [text, error]) => clean(endingOf(t, events as RunEvent[], over))?.cause;
  assert.equal(cause(row("error", { code: "melted", label: "PRIVATE" })), "newer");
  assert.equal(cause(row("error", { code: "toString" })), "newer");
  assert.equal(cause(row("done", { code: "crashed" })), "mixed");
  assert.equal(cause(row("paused")), "unseen");
  for (const bad of [null, "crashed", 7, [], ["crashed"], { code: 7 }, { code: null }, {}]) assert.equal(cause(row("error", bad)), "unsaid", JSON.stringify(bad));
  assert.equal(cause(row("error"), [null, 3, "x", [], { type: 4 }, { type: "result", result: { a: 1 }, is_error: "yes" }, { type: "error" }, { type: "background" }]), "unsaid");
  assert.equal(cause(row("error"), [stop]), "stopped");
  assert.equal(endingOf(row("running", { code: "crashed" }), [error], over), null, "its row is still to come");
  const agent = (a: unknown) => endingOf({ ...row("error", { code: "agent_login", agent: a }), runtime: "acp:kimi" }, [], over)!;
  assert.match(sayEnding(agent("PRIVATE"), X).text, /^Kimi has/);
  assert.match(sayEnding(agent("someone"), X).text, /^The agent has/);
});

test("work that goes on, and what was left open", () => {
  const bg: RunEvent = { type: "background", id: "b", state: "running", kind: "command", text: "PRIVATE", command: "PRIVATE" };
  const good: RunEvent = { type: "result", result: "Done.", cost: 0, elapsed: 1, is_error: false }, bad: RunEvent = { ...good, result: "", is_error: true };
  const linger = (...e: RunEvent[]) => clean(endingOf(row("running"), e, { state: "lingering", row: "desktop" }));
  assert.equal(linger(bg, good), null);
  assert.equal(linger(bad, bg, good), null, "a later answer takes the failure back");
  const e = linger(bg, bad)!, says = sayEnding(e, X);
  assert.ok(e.open && /still running/.test(says.text) && says.title === "Its answer failed" && says.next === null);
  assert.equal(endingOf(row("error"), [error], { state: "live", row: "desktop" }), null);
  const ask: RunEvent = { type: "question", request_id: "q", questions: [] }, left = clean(endingOf(row("error"), [bg, ask, error], over))!;
  assert.match(sayEnding(left, X).text, /question or approval.*A background command it started has no end on record/);
  const answered = endingOf(row("error"), [bg, ask, { type: "question_answered", request_id: "q", answers: [] }, { type: "background_done", id: "b", state: "completed", text: "" }, error], over)!;
  assert.deepEqual([answered.asked, answered.background], [false, 0]);
});

test("what to do next is said only where it can be done", () => {
  const of = (code: string, o: { next?: object; runtime?: string } = {}) => endingOf({ ...row("error", { code }), ...(o.runtime ? { runtime: o.runtime } : {}) }, [], { ...over, next: o.next ?? null })!;
  const next = (e: TurnEnding, x: Partial<EndingContext> = {}) => sayEnding(e, { ...X, ...x }).next;
  for (const c of CODES) assert.ok(next(of(c)), c);
  assert.match(next(of("crashed"))!, /^It may go on by itself\. If it doesn't: look/);
  assert.doesNotMatch(next(of("crashed"), { paired: true })!, /by itself/, "a desktop never carries on a chat made on a phone");
  assert.doesNotMatch(next(of("crashed", { runtime: "acp:codex" }))!, /by itself/);
  assert.doesNotMatch(next(of("stopped"))!, /by itself/);
  assert.equal(next(of("crashed"), { waits: true }), null, "a card comes first");
  assert.match(next(of("crashed"), { online: false })!, /isn't connected/);
  assert.equal(next(of("crashed"), { writes: false }), null);
  assert.match(next(of("auth"), { writes: false })!, /^Check it on Studio/);
  assert.match(next(of("auth"), { elsewhere: true })!, /the machine it runs on/);
  assert.deepEqual([next(of("limit"), { limitRow: true }), next(of("credits"), { limitRow: true })], [null, null], "#90's row has it");
  assert.ok(next(of("overloaded"), { limitRow: true }));
  for (const [then, after] of [[{ sent_by: "mystical:resume" }, "carried"], [{ prompt: "⏮ Go on" }, "carried"], [{ prompt: "⏮ Go on", sent_by: "you" }, "turn"], [{ prompt: "Thanks" }, "turn"]] as const) {
    const e = of("crashed", { next: then });
    assert.deepEqual([e.after, next(e)], [after, null]);
  }
  const x = (node: string | null, origin = "node:abc") => endingContext({ link: "online", access: "drive", cards: [], chat: { origin, node } }, "Studio");
  assert.deepEqual([x(null), x('{"id": ""}'), x('{"id": "z"}'), x("{")].map((c) => c.elsewhere), [false, false, true, true]);
  assert.ok(x(null).paired && !x(null, "dashboard").paired);
});
