/**
 * A Butler's chat as the desktop at cc07d702 really answers it (real.json, made by real_butler.py), read by the
 * phone's own client and engine, step by step as it would come in. What is compared is what the transcript draws.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { guardOf, isActivity, shownRows, taskChat, taskOf, type Seen } from "../../shared/butlerActivity/index.ts";
import { textOf } from "../../shared/eventRows/index.ts";
import { createMystical } from "../../shared/node/index.ts";
import { createSessions, type ChatSession, type Row } from "../../shared/sessions/index.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS } from "../mock/index.ts";

interface Answer { name: string; status: number; body: Record<string, unknown> }
const real = JSON.parse(readFileSync(new URL("./real.json", import.meta.url), "utf8")) as { ids: Record<"butler" | "one" | "two" | "long", string>; answers: Answer[] };
const said = (name: string): Answer["body"] => { const a = real.answers.find((x) => x.name === name); assert.equal(a?.status, 200, name); return structuredClone(a!.body); };
/** What of a check-in's prompt must never be read by a person: the desktop draws none of it (Transcript.tsx). */
const INTERNAL = /\[mystical\]|Treat task output|Original brief|Why now|butler_inspect|\[butler:quiet\]/;
const ONLINE: Seen = { state: "online", lists: "all" };

const breathe = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
/** `now`: what that desktop holds. A read from a cursor gets `news`, and any other the `whole`. */
async function phone(now: { whole: string; news?: string; turn?: string }, id = real.ids.butler) {
  let t = Date.UTC(2026, 11, 25, 9), waiting: { at: number; go(): void }[] = [];
  const clock = { now: () => t, sleep: (ms: number) => new Promise<void>((go) => { waiting.push({ at: t + ms, go }); }) };
  const pass = async (ms: number) => {
    await breathe();
    for (const end = t + ms; t < end;) { t = Math.min(end, t + 500); const due = waiting.filter((w) => w.at <= t); waiting = waiting.filter((w) => w.at > t); for (const w of due) w.go(); await breathe(); }
  };
  const world = createMockWorld(demoDesktops(), { clock, latencyMs: 0 }), data = new Map<string, string>(), plain = world.link.request.bind(world.link);
  world.pairNow(IDS.studio, DEMO_PAIRING.studio.grant);
  world.link.request = async (r) => {
    const path = r.path.replace("/node/api/", "");
    if (r.nodeId !== IDS.studio || r.method !== "GET") return plain(r);
    if (path.startsWith(`sessions/${id}`)) {
      const from = Number(/[?&]cursor=(\d+)/.exec(path)?.[1] ?? 0), body = said(from && now.news ? now.news : now.whole);
      // Read again from a later place, the same desktop has nothing more.
      if (from) body.events = (body.events as { seq: number }[]).filter((e) => e.seq >= from);
      return { status: 200, body };
    }
    if (path.startsWith("run/")) {
      if (!now.turn) return { status: 404, body: { error: "not found" } };
      const body = said(now.turn), from = Number(/[?&]cursor=(\d+)/.exec(path)?.[1] ?? 0);
      return { status: 200, body: { ...body, events: (body.events as unknown[]).slice(from) } };
    }
    if (path === "sessions" || path.startsWith("sessions?")) return { status: 200, body: said("a month later: the chats") };
    return plain(r);
  };
  const storage = { getItem: async (k: string) => data.get(k) ?? null, setItem: async (k: string, v: string) => void data.set(k, v), removeItem: async (k: string) => void data.delete(k), getAllKeys: async () => [...data.keys()] };
  const sessions = createSessions({ app: createMystical(world), clock, storage }), chat = await sessions.session(IDS.studio, id);
  await pass(1000);
  return { now, chat, pass, sessions, read: async () => { void chat.open(); await pass(1000); } };
}
/** The rows the transcript draws, as words. */
const drawn = (s: ChatSession): readonly Row[] => shownRows(s.getSnapshot().rows, guardOf(s).get());
const words = (s: ChatSession): string[] => drawn(s).map((r) => (r.k === "event" ? (isActivity(r.row) ? r.row.title : r.row.kind) : r.k === "prompt" || r.k === "text" || r.k === "added" ? r.text : r.k));
const whole = (s: ChatSession): string => JSON.stringify(drawn(s).map((r) => (r.k === "event" ? textOf(r.row, true) : r)));

const FIRST = ["Fix the rounding, then the receipt.", "Started: #1 Rounding in the basket", "Queued: #2 Receipt in two languages", "Messaged: #1 Rounding in the basket"];
const ENDED = [...FIRST, "Both are filed. #1 runs now."], WOKE = "Resumed: #1 Rounding in the basket";
const FOUND = ["Started: #2 Receipt in two languages", "Finding: two totals differ by five cents, and rolling back needs migration 7."];
const LAST = ["Message queued: #2 Receipt in two languages", "Message: #2 Receipt in two languages"];

test("from the first prompt to a delivery between turns: each thing once, in order, and no word of a check-in's prompt", async () => {
  const p = await phone({ whole: "live: the chat", turn: "live: the turn" }), s = p.chat;
  assert.equal(s.getSnapshot().turn.state, "live");
  assert.deepEqual(words(s), FIRST);
  const step = async (now: { whole: string; news?: string; turn?: string }, want: string[]) => {
    Object.assign(p.now, { news: undefined, turn: undefined }, now);
    await p.read();
    assert.equal(s.getSnapshot().link, "online");
    assert.deepEqual(words(s), want, now.news ?? now.whole);
    assert.doesNotMatch(whole(s), INTERNAL);
  };
  await step({ whole: "ended: the chat" }, ENDED);
  await step({ whole: "opened anew: the chat", news: "check-in runs: the chat", turn: "check-in runs: the turn" }, ENDED);
  assert.equal(s.getSnapshot().turn.state, "live");           // that it works is still said
  await step({ whole: "opened anew: the chat", news: "quiet: what is new" }, [...ENDED, WOKE]);
  await step({ whole: "opened anew: the chat", news: "finding: what is new" }, [...ENDED, WOKE, ...FOUND]);
  await step({ whole: "opened anew: the chat", news: "delivered: what is new" }, [...ENDED, WOKE, ...FOUND, ...LAST]);
  const keys = drawn(s).map((r) => r.key);
  // Away and back, and another phone that opens it only now: the same rows, by the same keys.
  await p.sessions.suspend(); p.sessions.resume(); await p.pass(2000);
  assert.deepEqual(drawn(s).map((r) => r.key), keys);
  const other = await phone({ whole: "opened anew: the chat" });
  assert.deepEqual([words(other.chat), drawn(other.chat).map((r) => r.key)], [words(s), keys]);
});

test("a person's own prompt stays, and so does all that a check-in told or did", async () => {
  const { chat: s } = await phone({ whole: "opened anew: the chat" }), rows = drawn(s);
  assert.deepEqual(rows.filter((r) => r.k === "prompt").map((r) => [r.text, r.person]), [[FIRST[0], true]]);
  assert.match(whole(s), /BRIEF-WORDS: run the basket tests/);      // the brief, on its card
  assert.match(whole(s), /rolling back needs migration 7/);
  // The rows that stay are the engine's own objects, or each event would draw all of them again.
  const all = new Set(s.getSnapshot().rows);
  assert.ok(rows.every((r) => all.has(r)));
});

test("a chat from before the cards has those that the desktop finds in its record", async () => {
  const { chat: s } = await phone({ whole: "from before the cards: the chat" });
  assert.deepEqual(words(s), [FIRST[0], "Both are filed. #1 runs now.", "Message: #1 Rounding in the basket", FOUND[0], FOUND[1], LAST[1]]);
  assert.doesNotMatch(whole(s), INTERNAL);
});

test("a card leads to its task's chat, one past the list's cutoff too where the app hands over `old_tasks`", async () => {
  const { chat: s } = await phone({ whole: "opened anew: the chat" }), list = said("a month later: the chats") as Record<"sessions" | "old_tasks", { id: string; project: string; title: string }[]>;
  const of = (rows: typeof list.sessions) => rows.map((c) => ({ machine: IDS.studio, id: c.id, project: c.project, title: c.title, task: taskOf(c) }));
  const to = (listed: ReturnType<typeof of>) => drawn(s).flatMap((r) => (r.k === "event" ? [taskChat(r.row, s.getSnapshot(), ONLINE, guardOf(s).get(), listed)?.id] : []));
  const { one, two } = real.ids;
  assert.deepEqual(to(of(list.sessions)), [undefined, undefined, undefined, undefined, two, two, two]);
  assert.deepEqual(to(of([...list.sessions, ...list.old_tasks])), [one, undefined, one, one, two, two, two]);
});

/** Words of the briefs and messages of the long one, from each of their parts. */
const SENT = /once\W|totals agree|BRIEF-|CLAUDE-WORDS|CODEX-WORDS/;
test("a long brief stands on its card and nowhere else: not in the step that sent it, live, ended or read again", async () => {
  const p = await phone({ whole: "a long brief, live: the chat", turn: "a long brief, live: the turn" }, real.ids.long), s = p.chat;
  const look = (state: string) => {
    const rows = drawn(s), cards = rows.flatMap((r) => (r.k === "event" && isActivity(r.row) ? [r.row] : [])), steps = rows.flatMap((r) => (r.k === "work" ? r.steps : []));
    assert.deepEqual(cards.map((c) => c.title), ["Started: #1 Basket", "Messaged: #1 Basket", "Messaged: #1 Basket"], state);
    assert.deepEqual(cards.map((c) => c.tease), ["Rounding in the basket", "Also the discount.", "Then"], state);
    assert.match(cards[0]!.parts![0]!.text, /^# Rounding in the \*basket\*\n[^]*BRIEF-CODE[^]*BRIEF-END$/);
    assert.deepEqual(steps.map((x) => x.name.replace("mcp__mystical__", "")), ["butler_start", "butler_tell", "butler_tell", "butler_status"], state);
    assert.doesNotMatch(JSON.stringify(rows.filter((r) => r.k !== "event")), SENT, state);
    assert.equal(steps[3]!.text, "which=running", "another tool of the Butler's keeps what it says");
    assert.deepEqual(rows.filter((r) => r.k === "prompt").map((r) => r.text), ["Have the basket fixed. **Mine** stays as I wrote it."]);
    return rows.map((r) => r.key);
  };
  const live = look("live");
  Object.assign(p.now, { whole: "a long brief, ended: the chat", turn: undefined });
  await p.read();
  assert.deepEqual(look("ended").slice(0, live.length), live);
  await p.sessions.suspend(); p.sessions.resume(); await p.pass(2000);
  const keys = look("back again");
  assert.deepEqual((await phone({ whole: "a long brief, ended: the chat" }, real.ids.long).then((o) => drawn(o.chat))).map((r) => r.key), keys);
});
