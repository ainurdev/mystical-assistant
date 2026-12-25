/** The desktop's warning about Codex and Mystical's hooks, from its event to the chat's rows. All chats are invented. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createMockWorld, demoDesktops, IDS } from "../../contract/mock/index.ts";
import { createMystical, type RunEvent } from "../node/index.ts";
import { HOOKS_TEXT, HOOKS_TITLE } from "./hooks.ts";
import { foldTurn, joinLive, keepSame, type Row } from "./fold.ts";
import { createSessions } from "./index.ts";

// The desktop's own source, so another wording there fails here and doesn't just go unseen.
const source = readFileSync(new URL("../../bridge/runner.py", import.meta.url), "utf8");
const call = /ensure_trust\([\s\S]*?job\.add\((\{[\s\S]*?\})\)/.exec(source)![1]!;
const text = [.../"text": ((?:"[^"\n]*"\s*)+)/.exec(call)![1]!.matchAll(/"([^"\n]*)"/g)].map((m) => m[1]).join("");
const warning = { type: "log", src: "codex", text } as RunEvent;
const step = { type: "tool", id: "a", name: "Bash", summary: "npm test" } as RunEvent, done = { type: "tool_done", id: "a" } as RunEvent, said = { type: "text", text: "All passed." } as RunEvent;
const turn = { id: "t", prompt: "Go", started: 0, sent_by: null, runtime: "acp:codex" };
const kinds = (rows: readonly Row[]) => rows.map((r) => `${r.k} ${r.key}`);
const warned = (rows: readonly Row[]) => rows.filter((r) => r.k === "warning");

test("the exact warning has a row of its own, in its place, in this app's words", () => {
  assert.match(call, /"src": "codex"/);
  const rows = foldTurn(turn, [warning, step, done, said], { live: false });
  assert.deepEqual(kinds(rows), ["prompt t:p", "warning t:0", "work t:1", "text t:3"]);
  assert.deepEqual(warned(rows), [{ k: "warning", key: "t:0", turn: "t", title: HOOKS_TITLE, text: HOOKS_TEXT }]);
  // Who said it and what it means for this turn. Not that anything was stopped, and no Git level.
  assert.equal(`${HOOKS_TITLE}. ${HOOKS_TEXT}`, "Desktop warning: Codex didn't trust Mystical's hooks. The desktop reported that Mystical's live Git permission check and rule checks were unavailable for this turn.");
  for (const runtime of ["node:attic", undefined]) assert.equal(warned(foldTurn({ ...turn, runtime }, [warning], { live: true })).length, 1);
});

test("live, reloaded and after a restart it is there once, as the same row", () => {
  const all = [warning, step, done, said], live = foldTurn(turn, joinLive([], all.slice(0, 2)), { live: true });
  assert.deepEqual(kinds(live), ["prompt t:p", "warning t:0", "work t:1"]);
  const over = keepSame(live, foldTurn(turn, joinLive(all, all), { live: false }));
  assert.equal(over[1], live[1], "not drawn again");
  assert.equal(warned(over).length, 1);
  const again = foldTurn(turn, joinLive([warning, step], [warning, said]), { live: false });
  assert.deepEqual(kinds(again), ["prompt t:p", "warning t:0", "work t:1", "text t:3"]);
});

test("another source, agent, wording or kind of event stays what it was, and silence says nothing", () => {
  const near = [{ src: "hook" }, { src: "stderr" }, { src: "acp" }, { src: "Codex" }, { src: undefined }, { label: "Codex" }, { error: true }, { text: `${text} ` }, { text: `${text}\nPRIVATE` },
    { text: text.slice(0, -1) }, { text: `> ${text}` }, { text: text.toLowerCase() }, { text: "Codex compacted its context" }].map((x) => ({ ...warning, ...x }) as RunEvent);
  for (const e of near) {
    const rows = foldTurn(turn, [e], { live: false });
    assert.deepEqual(kinds(rows), ["prompt t:p", "work t:0"], JSON.stringify(e));
    const work = rows[1]!;
    assert.ok(work.k === "work" && work.steps[0]!.text === (e as { text: string }).text);
  }
  for (const runtime of [null, "claude", "claude:1", "acp:kimi", "acp:codex2"]) assert.deepEqual(kinds(foldTurn({ ...turn, runtime }, [warning], { live: false })), ["prompt t:p", "work t:0"], `${runtime}`);
  const spoken = [{ type: "text", text }, { type: "thinking", text }, { type: "steer", text }, { type: "tool", id: "x", name: "Bash", summary: text }, { type: "tool_done", id: "x", output: text }, { type: "result", result: text }] as RunEvent[];
  assert.equal(warned(foldTurn({ ...turn, prompt: text }, spoken, { live: false })).length, 0);
  assert.doesNotMatch(JSON.stringify(foldTurn(turn, [step, done, said], { live: false })), /hook|trust|rules/i);
});

test("in an opened chat it stands in its own turn, and goes with the access to it", async () => {
  let t = Date.UTC(2026, 11, 25, 9), waiting: { at: number; go(): void }[] = [];
  const clock = { now: () => t, sleep: (ms: number) => new Promise<void>((go) => { waiting.push({ at: t + ms, go }); }) };
  const breathe = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
  const pass = async (ms: number) => {
    await breathe();
    for (const end = t + ms; t < end;) { t = Math.min(end, t + 500); const due = waiting.filter((w) => w.at <= t); waiting = waiting.filter((w) => w.at > t); for (const w of due) w.go(); await breathe(); }
  };
  const specs = demoDesktops(), chat = specs.find((d) => d.id === IDS.studio)!.chats.find((c) => c.chat.id === IDS.shortChat)!, base = chat.turns.at(-1)!, ids = ["1", "2"].map((n) => n.repeat(32));
  chat.turns = ids.map((id, seq) => ({ ...base, id, seq, prompt: `Turn ${seq + 1}`, status: "done", outcome: null, runtime: "acp:codex" }));
  chat.events = [said, warning, step, done, said].map((e, seq) => ({ ...e, seq, turn_id: ids[seq ? 1 : 0]!, at: base.started }));
  const world = createMockWorld(specs, { clock, latencyMs: 0 }), data = new Map<string, string>();
  world.pairNow(IDS.studio, { kind: "mine", level: "work", network: "both" } as never);
  const sessions = createSessions({ app: createMystical(world), clock, newKey: () => "draft-0001",
    storage: { getItem: async (k) => data.get(k) ?? null, setItem: async (k, v) => { data.set(k, v); }, removeItem: async (k) => { data.delete(k); }, getAllKeys: async () => [...data.keys()] } });
  const s = await sessions.session(IDS.studio, IDS.shortChat);
  await pass(1000);
  const first = warned(s.getSnapshot().rows);
  assert.deepEqual(first.map((r) => r.key), [`${ids[1]}:0`]);
  await s.open();
  await pass(1000);
  assert.equal(warned(s.getSnapshot().rows)[0], first[0], "read again, it is the same row");
  assert.doesNotMatch([...data.values()].join(), /hooks/, "nothing of it is kept on the phone");
  world.pairNow(IDS.studio, { kind: "mine", level: "run", network: "both" } as never);
  void s.open();
  await pass(9000);
  assert.equal(s.getSnapshot().rows.length, 0);
});
