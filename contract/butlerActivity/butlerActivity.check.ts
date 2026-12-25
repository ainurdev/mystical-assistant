/** The Butler's cards in the chat's own fold and engine. It needs #89's rows and the edits of wiring.patch. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { checkIns, hush, isActivity, joinActivity, taskChats, withActivity, type ActivityRow, type Here } from "../../shared/butlerActivity/index.ts";
import { opens, readEvents, textOf } from "../../shared/eventRows/index.ts";
import { createMystical, type RunEvent } from "../../shared/node/index.ts";
import { foldTurn, joinLive } from "../../shared/sessions/fold.ts";
import { createSessions, type ChatSession, type Row } from "../../shared/sessions/index.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS } from "../mock/index.ts";
import { act, actBetween, BUTLER_CHATS as B, chatOf, FOLLOW, ODD, QUIET, result, text, TURNS, withButlerActivity } from "./mock.ts";

const turn = { id: "t", prompt: "Go", started: 0, sent_by: null };
const cardsOf = (rows: readonly Row[]): ActivityRow[] => rows.flatMap((r) => (r.k === "event" && isActivity(r.row) ? [r.row] : []));
const one = (action: string, more: object = {}) => cardsOf(foldTurn(turn, [act("x", action, more)], { live: false }))[0]!;

test("each record says how far it got, and no more", () => {
  const said = { said: "Words" };
  assert.deepEqual([one("queued", { ...said, after: 3 }), one("held", said), one("sent", said), one("resumed", { ...said, was: "failed" }), one("delivered", said), one("failed", { ...said, what: "message", error: "Archived." }),
    one("failed", { what: "reach" }), one("failed", { ...said, what: "start" }), one("failed", { what: "teleport" }), one("answered", { by: "butler" }), one("answered", { by: "you", qa: [{ q: "Which?", a: "This" }] }), one("teleported")].map((r) => [r.outcome, r.title.split(":")[0], r.word]),
  [["none", "Queued", undefined], ["none", "Message queued", undefined], ["none", "Messaged", undefined], ["none", "Resumed", undefined], ["ok", "Message", "Delivered"], ["refused", "Message", "Refused"],
    ["unknown", "Message", "Not confirmed"], ["failed", "Start", "Failed"], ["failed", "Something", "Failed"], ["unknown", "Question", "Answer not recorded"], ["ok", "Question", "Answered"], ["unknown", "Changed", "Not known"]]);
  assert.match(one("held", said).note!, /^Not delivered at that time/);
  assert.match(one("sent").note!, /What was said isn't recorded/);
  assert.ok(opens(one("sent", said)));
});

test("what was said is whole and inert, and nothing private is in any word of a card", () => {
  const rows = cardsOf(foldTurn(turn, TURNS[0]!.events, { live: false }));
  assert.match(textOf(rows[0]!, true), /Round once[^]*which totals moved[^]*\*\*#5\*\* has that\.$/);
  const odd = foldTurn(turn, ODD, { live: false });
  assert.equal(cardsOf(odd).length, ODD.length);
  assert.ok(!JSON.stringify(odd).includes("PRIVATE"), JSON.stringify(odd));
  assert.ok(!JSON.stringify(rows).includes("/shop"));
});

test("a record that comes twice is one card, and every other row keeps its key and its object", () => {
  const events = [text("A"), act("a", "sent", { said: "x" }), act("a", "sent", { said: "x" }), act("b", "sent", { said: "x" }), result("B")], read = readEvents("t", events, { live: false });
  assert.deepEqual(foldTurn(turn, events, { live: false }).map((r) => r.key), ["t:p", "t:0", "t:1", "t:3", "t:4"]);
  const none = [text("A")], plain = readEvents("t", none, { live: false });
  assert.equal(withActivity(plain, none), plain);
  assert.deepEqual(withActivity(read, events).get(2), { into: "t:1" });
});

test("a card that only the stored turn has doesn't double the turn, and the stored one's time counts", () => {
  const a = text("A"), b = text("B"), c = text("C"), card = { ...act("p1", "sent", { said: "x" }), at: 5 }, both = act("p2", "sent", { said: "y" });
  assert.deepEqual(joinActivity([a, card, b], [a, b, c], joinLive), [a, card, b, c]);
  assert.deepEqual(joinActivity([a, b, card], [a, b], joinLive), [a, b, card]);
  assert.deepEqual(joinActivity([a, { ...both, at: 9 }], [a, both, b], joinLive), [a, { ...both, at: 9 }, b]);
  assert.deepEqual(joinActivity([a, b], [a, b, c], joinLive), joinLive([a, b], [a, b, c]));
});

test("the marker goes only from check-ins, and only one that held nothing else is left out", () => {
  const of = (events: RunEvent[], status: "done" | "running" | "error" = "done", by = FOLLOW) => hush({ status, sent_by: by }, events);
  assert.equal(of([{ type: "tool", id: "1", name: "Read", summary: "x" }, text(QUIET), result(QUIET)]).quiet, true);
  for (const e of [act("a", "sent"), { type: "question", request_id: "q", questions: [] }, { type: "hologram" }, text("A finding"), { type: "error", message: "x" }] as RunEvent[]) assert.equal(of([e, result(QUIET)]).quiet, false, e.type);
  assert.equal(of([result(QUIET)], "running").quiet, false);
  assert.equal(of([result(QUIET)], "error").quiet, false);
  assert.equal(of([result(QUIET)], "done", "mystical:resume").quiet, false);
  assert.equal(of([text("Working")]).quiet, false);
  const left = of([text(`Found it.\n${QUIET}`), text(`It says "${QUIET}" there`), result(QUIET)]).events;
  assert.deepEqual(left.map((e) => (e as { text?: string; result?: string }).text ?? (e as { result?: string }).result), ["Found it.", `It says "${QUIET}" there`, ""]);
  const t = (id: string, sent_by: string | null, prompt = "") => ({ id, sent_by, prompt });
  assert.deepEqual([...checkIns([t("1", null, "⏮ on"), t("2", FOLLOW), t("3", "mystical:resume", "⏮ on"), t("4", null, "⏮ on"), t("5", "dashboard", "⏮ on"), t("6", null, "⏮ on")])], ["2", "3", "4"]);
});

// ── in the engine ────────────────────────────────────────────────────────────

const breathe = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
async function setup() {
  let t = Date.UTC(2026, 11, 25, 9), waiting: { at: number; go(): void }[] = [];
  const clock = { now: () => t, sleep: (ms: number) => new Promise<void>((go) => { waiting.push({ at: t + ms, go }); }) };
  const pass = async (ms: number) => {
    await breathe();
    for (const end = t + ms; t < end;) { t = Math.min(end, t + 500); const due = waiting.filter((w) => w.at <= t); waiting = waiting.filter((w) => w.at > t); for (const w of due) w.go(); await breathe(); }
  };
  const world = createMockWorld(withButlerActivity(demoDesktops()), { clock, latencyMs: 0 }), data = new Map<string, string>();
  for (const n of ["studio", "laptop"] as const) world.pairNow(IDS[n], DEMO_PAIRING[n].grant);
  const sessions = createSessions({ app: createMystical(world), clock, storage: { getItem: async (k) => data.get(k) ?? null, setItem: async (k, v) => void data.set(k, v), removeItem: async (k) => void data.delete(k), getAllKeys: async () => [...data.keys()] } });
  const open = async (id: string) => { const s = await sessions.session(IDS.studio, id); await pass(500); return s; };
  return { world, sessions, open, pass, data, now: () => t / 1000, studio: world.desktop(IDS.studio) };
}
const rowsOf = (s: ChatSession) => s.getSnapshot().rows;
const writes = (k: Awaited<ReturnType<typeof setup>>) => k.world.traffic.filter((r) => r.method === "POST" && !r.path.endsWith("session/settings")).length;

test("a card between turns comes in under the turn before, and moves nothing", async () => {
  const k = await setup(), s = await k.open(B.butler), before = rowsOf(s);
  assert.equal(cardsOf(before).length, 13);
  assert.ok(!JSON.stringify(before).includes(QUIET));
  assert.ok(!before.some((r) => r.k === "prompt" && r.text === "Task #4 works"));
  actBetween(k.studio, B.butler, k.now());
  await k.pass(16_000);
  const after = rowsOf(s);
  assert.deepEqual(after.slice(0, before.length).map((r) => r.key), before.map((r) => r.key));
  assert.equal(after.length, before.length + 1);
  assert.equal(cardsOf(after).at(-1)!.at, k.now() - 16);
  // Away and back, and a restart there: the same cards, once.
  await k.sessions.suspend();
  k.studio.restart();
  k.sessions.resume();
  await k.pass(20_000);
  assert.deepEqual(rowsOf(s).map((r) => r.key), after.map((r) => r.key));
  assert.equal(writes(k), 0);
  assert.ok(![...k.data.values()].join().includes("tax line"), "nothing of a card is stored");
});

test("a chat that opens on quiet check-ins only says there is more, and has it", async () => {
  const k = await setup(), s = await k.open(B.quiet);
  assert.deepEqual([rowsOf(s).length, s.getSnapshot().older], [0, "more"]);
  for (let i = 0; i < 3 && s.getSnapshot().older === "more"; i++) { const more = s.loadOlder(); await k.pass(500); await more; }
  assert.deepEqual(rowsOf(s).map((r) => r.k), ["prompt", "event", "text"]);
});

test("a late card of a turn that isn't read yet waits for it, and leaves no gap", async () => {
  const k = await setup(), c = chatOf(B.elsewhere, "Long", Array.from({ length: 30 }, (_, i) => ({ prompt: `Part ${i + 1}`, events: [result(`Answer ${i + 1}`)] })), 9000);
  k.studio["chats"].set(c.chat.id, c);
  const s = await k.open(B.elsewhere), before = rowsOf(s).map((r) => r.key);
  c.events.push({ ...act("late", "sent", { said: "Late" }), seq: c.events.length, turn_id: c.turns[2]!.id, at: k.now() });
  await k.pass(16_000);
  assert.deepEqual(rowsOf(s).map((r) => r.key), before);
  const more = s.loadOlder(); await k.pass(500); await more;
  assert.equal(cardsOf(rowsOf(s)).length, 1);
});

test("an agent's chat opens only where this phone may read, from that desktop's own list", async () => {
  const k = await setup(), s = await k.open(B.butler);
  const list = async () => { const out = []; for (const id of [IDS.studio, IDS.laptop]) { const got = k.sessions.chats(id); await k.pass(500); const l = await got; if (l.ok) out.push(...l.value.chats.map((c) => ({ machine: c.nodeId, id: c.id, project: c.project, title: c.title }))); } return out; };
  const all = await list(), may = (x: Here = s.getSnapshot(), l = all) => [...taskChats(x, l).keys()].sort();
  assert.deepEqual(may(), [B.rounding, B.receipt].sort());         // "elsewhere" is Laptop's
  assert.deepEqual(may({ ...s.getSnapshot(), link: "offline" }), []);
  assert.deepEqual(may(s.getSnapshot(), all.filter((c) => c.id !== B.receipt)), [B.rounding]);
  k.studio.setLevel("run");                                         // the old list is still there: it doesn't count
  await k.pass(30_000);
  assert.deepEqual(may(), []);
  void s.open(); await k.pass(1000);                                // the engine keeps what was read until the chat is read again
  assert.deepEqual([may(), cardsOf(rowsOf(s)).length], [[], 0]);
  k.studio.setLevel("admin"); void s.open(); await k.pass(1000);
  assert.equal(may().length, 2);
  k.studio.removeDevice(); void s.open(); await k.pass(1000);
  assert.deepEqual(may(), []);
  await k.sessions.forget(IDS.studio);
  assert.ok(![...k.data.values()].join().includes("Rounding"));
  assert.equal(writes(k), 0);
});

test("nothing that ships reaches the mock, the network, storage or a log", () => {
  for (const dir of ["../../shared/butlerActivity/", "../../mobile/src/butlerActivity/"]) for (const f of readdirSync(new URL(dir, import.meta.url))) {
    assert.doesNotMatch(readFileSync(new URL(dir + f, import.meta.url), "utf8"), /contract\/(?!butlerActivity\/README)|fetch\(|console\.|AsyncStorage|setInterval|Linking/, f);
  }
});
