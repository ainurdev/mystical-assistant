// Run: node --experimental-strip-types src/lib/tabpeek.check.ts  (from web/)
//
// A tab's hover card: the last prompt, then the last three things the session
// did on it, a streaming answer's newest words, and nothing from older turns.
import type { StoreEvent, StoreTurn } from "../api.ts";
import { clip, peekOf } from "./tabpeek.ts";

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
};
const eq = (got: unknown, want: unknown, what: string) =>
  ok(JSON.stringify(got) === JSON.stringify(want), `${what} — got ${JSON.stringify(got)}`);

const turn = (id: string, prompt: string, status: StoreTurn["status"] = "done") =>
  ({ id, seq: 0, prompt, attachments: [], status, cost: null, elapsed: null, started: 0 }) as StoreTurn;
let seq = 0;
const ev = (turn_id: string, e: object) => ({ ...e, seq: ++seq, turn_id }) as StoreEvent;

eq(peekOf(undefined), { prompt: null, lines: [], running: false }, "no transcript yet: an empty card");
eq(peekOf({ turns: [], events: [] }).prompt, null, "a session with no turns has no prompt");

{
  const p = peekOf({
    turns: [turn("a", "old ask"), turn("b", "fix the\n  login   redirect", "running")],
    events: [
      ev("a", { type: "text", text: "old answer" }),
      ev("b", { type: "text", text: "Looking at" }),
      ev("b", { type: "text", text: "the session code." }),
      ev("b", { type: "tool", name: "Read", summary: "auth/session.ts", id: "t1" }),
      ev("b", { type: "tool_done", id: "t1" }),
      ev("b", { type: "tool", name: "AskUserQuestion", summary: "which way?", id: "t2" }),
      ev("b", { type: "tool", name: "Edit", summary: "auth/session.ts", id: "t3" }),
    ],
  });
  eq(p.prompt, "fix the login redirect", "the prompt is the last turn's, on one line");
  ok(p.running, "a running turn says so");
  eq(p.lines, [
    { kind: "said", text: "Looking at the session code." },
    { kind: "tool", text: "Read auth/session.ts", done: true },
    { kind: "tool", text: "Edit auth/session.ts", done: false },
  ], "streamed text joins into one line; tools mark done; the ask's own row is left out; older turns don't show");
}

{
  const events = ["one", "two", "three", "four"].map((n, i) => ev("c", { type: "tool", name: "Bash", summary: n, id: `x${i}` }));
  eq(peekOf({ turns: [turn("c", "go")], events }).lines.map((l) => l.text), ["Bash two", "Bash three", "Bash four"], "only the last three things show");
}

{
  const long = "word ".repeat(80) + "END";
  const run = peekOf({ turns: [turn("d", "go", "running")], events: [ev("d", { type: "text", text: long })] });
  ok(run.lines[0].text.startsWith("…") && run.lines[0].text.endsWith("END"), "an answer being written shows its newest words");
  const done = peekOf({ turns: [turn("d", "go")], events: [ev("d", { type: "text", text: long })] });
  ok(done.lines[0].text.startsWith("word") && done.lines[0].text.endsWith("…"), "a finished answer shows its start");
  ok(clip(long).length <= 160 && clip(long, true).length <= 160, "a line stays within 160 characters");
}
