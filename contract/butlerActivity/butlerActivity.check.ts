/** The Butler's cards in the chat's own fold and engine. It needs #89's rows and the edits of wiring.patch. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { checkIns, foldKey, guardOf, hush, isActivity, joinActivity, shownRows, taskChat, withActivity, type ActivityRow, type Here, type ListedChat, type Seen } from "../../shared/butlerActivity/index.ts";
import { opens, readEvents, textOf } from "../../shared/eventRows/index.ts";
import { createMystical, type RunEvent } from "../../shared/node/index.ts";
import { foldTurn, joinLive } from "../../shared/sessions/fold.ts";
import { createSessions, type ChatSession, type Row } from "../../shared/sessions/index.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS } from "../mock/index.ts";
import { SAMPLES } from "../eventRows/samples.gen.ts";
import { act, actBetween, BUTLER_CHATS as B, chatOf, FOLLOW, moved, ODD, QUIET, result, text, TURNS, withButlerActivity } from "./mock.ts";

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
  // A card has these fields and no other: not the event, a tool's input or output, a folder or the record's id.
  const may = ["at", "chat", "items", "key", "kind", "note", "outcome", "parts", "task", "tease", "title", "turn", "word"];
  for (const r of [...rows, ...cardsOf(odd)]) assert.deepEqual(Object.keys(r).filter((k) => !may.includes(k)), []);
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

test("a check-in's prompt goes by who sent it, never by its words, and a chat without one keeps its very rows", () => {
  const rows = [{ key: "a:p", k: "prompt", turn: "a" }, { key: "a:0", k: "text", turn: "a" }, { key: "b:p", k: "prompt", turn: "b" }, { key: "c:p", k: "prompt", turn: "c" }];
  let turns: { id: string; sent_by: string | null }[] = [{ id: "a", sent_by: "dashboard" }, { id: "b", sent_by: null }], now = { rows } as unknown as Here;
  const g = guardOf({ getSnapshot: () => now, subscribe: () => () => {}, record: () => ({ turns }) });
  assert.equal(shownRows(rows, g.get()), rows);
  // A new reading, asked for before anybody told the guard of it.
  turns = [{ id: "a", sent_by: FOLLOW }, { id: "b", sent_by: "mystical:resume" }, { id: "c", sent_by: "mystical:butler" }];
  assert.deepEqual(shownRows(rows, g.get()).map((r) => r.key), ["a:0", "b:p", "c:p"]);
  const gate = g.get();
  turns = [...turns];
  assert.equal(g.get(), gate);                                     // read again and the same: nothing is drawn anew
  turns = [];
  assert.equal(shownRows(rows, g.get()), rows);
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
  const storage = { getItem: async (k: string) => data.get(k) ?? null, setItem: async (k: string, v: string) => void data.set(k, v), removeItem: async (k: string) => void data.delete(k), getAllKeys: async () => [...data.keys()] }, sessions = createSessions({ app: createMystical(world), clock, storage });
  const open = async (id: string) => { const s = await sessions.session(IDS.studio, id); await pass(500); return s; };
  return { world, sessions, open, pass, data, clock, storage, now: () => t / 1000, studio: world.desktop(IDS.studio) };
}
const rowsOf = (s: ChatSession) => s.getSnapshot().rows;
const writes = (k: Awaited<ReturnType<typeof setup>>) => k.world.traffic.filter((r) => r.method === "POST" && !r.path.endsWith("session/settings")).length;

test("a card between turns comes in under the turn before, and moves nothing", async () => {
  const k = await setup(), s = await k.open(B.butler), before = rowsOf(s), drawn = shownRows(before, guardOf(s).get());
  assert.equal(cardsOf(before).length, 13);
  assert.ok(!JSON.stringify(drawn).includes(QUIET));
  assert.ok(!before.some((r) => r.k === "prompt" && r.text === moved("works")));
  assert.deepEqual(drawn.filter((r) => r.k === "prompt").map((r) => r.text), TURNS.filter((t) => !t.by).map((t) => t.prompt));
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

const ONLINE: Seen = { state: "online", lists: "all" };
test("a card leads only to this Butler's own task, on this desktop, by the desktop's own list", async () => {
  const k = await setup(), s = await k.open(B.butler), g = guardOf(s);
  const all: ListedChat[] = [];
  for (const id of [IDS.studio, IDS.laptop]) { const got = k.sessions.chats(id); await k.pass(500); const l = await got; if (l.ok) all.push(...l.value.chats.map((c) => ({ ...c, machine: c.nodeId }))); }
  g.tell(ONLINE);
  const to = (list = all, ...[seen = ONLINE, unread]: [Seen?, boolean?]) => [...new Set(cardsOf(rowsOf(s)).flatMap((r) => taskChat(r, s.getSnapshot(), unread ? undefined : seen, g.get(), list) ? [r.task] : []))];
  const but = (id: string, more: object) => all.map((c) => (c.id === id ? { ...c, ...more } : c));
  assert.deepEqual(to(), [4, 5]);                                   // #6 is Laptop's, under the same ids and number
  assert.deepEqual(to(but(B.receipt, { task: undefined })), [4]);   // only known to exist
  assert.deepEqual(to(but(B.receipt, { task: { butler: B.quiet, n: 5 } })), [4]);
  assert.deepEqual(to(but(B.receipt, { task: { butler: B.butler, n: 4 } })), [4]);
  assert.deepEqual(to(but(B.receipt, { machine: IDS.laptop })), [4]);
  assert.deepEqual(to([]), []);
  assert.deepEqual([to(all, { state: "offline", lists: "all" }), to(all, { state: "online" }), to(all, undefined, true)], [[], [], []]);
  // A copy of another machine's task, listed by this desktop under its id: that machine's word isn't this one's.
  Object.assign(k.studio["chats"].get(B.receipt)!.chat, { origin: `mirror:${"9".repeat(32)}`, mirror: { node: "9".repeat(32) } });
  const got = k.sessions.chats(IDS.studio); await k.pass(500); const l = await got;
  assert.deepEqual(to(l.ok ? l.value.chats.map((c) => ({ ...c, machine: c.nodeId })) : []), [4]);
});

test("the list hears first: the cards go at once, and neither an old answer nor the list alone brings them back", async () => {
  const k = await setup(), s = await k.open(B.butler), g = guardOf(s), shown = () => shownRows(rowsOf(s), g.get()), first = cardsOf(rowsOf(s))[0]!;
  g.tell(ONLINE);
  const words = shown().filter((r) => r.k !== "event"), key = foldKey({ key: first.key, k: "event", row: first }, g.get());
  // A reading that this desktop answered before the cut, still on its way.
  const send = k.world.link.request; let go = () => {}; const held = new Promise<void>((r) => { go = r; });
  k.world.link.request = async (r) => { const got = await send(r); if (/sessions\/b/.test(r.path)) await held; return got; };
  void s.open(); await k.pass(500);
  g.tell({ state: "online", lists: "own" });
  assert.equal(cardsOf(rowsOf(s)).length, 13);                     // #66 hasn't heard
  assert.deepEqual([cardsOf(shown()).length, g.get().hidden], [0, true]);
  assert.deepEqual(shown(), words);                                // the same rows, in order
  go(); await k.pass(1000);
  assert.equal(s.getSnapshot().link, "online");
  assert.deepEqual([cardsOf(rowsOf(s)).length, cardsOf(shown()).length], [13, 0]);
  // Granted again at once: what came in meanwhile was asked for before the cut, and doesn't count.
  g.tell({ state: "offline" }); g.tell(undefined);
  assert.equal(cardsOf(shown()).length, 0);
  g.tell(ONLINE);
  assert.equal(cardsOf(shown()).length, 0);
  g.tell({ state: "online", lists: "own" });
  k.world.link.request = send;
  k.studio.setLevel("run"); void s.open(); await k.pass(1000);
  assert.equal(cardsOf(shown()).length, 0);
  // Granted again, and read again.
  k.studio.setLevel("admin"); g.tell(ONLINE);
  assert.equal(cardsOf(shown()).length, 0);
  void s.open(); await k.pass(1000);
  assert.equal(cardsOf(shown()).length, 13);
  assert.notEqual(foldKey({ key: first.key, k: "event", row: first }, g.get()), key);   // shut again
});

test("the list alone, cut and granted again, doesn't show what was read before", async () => {
  const k = await setup(), s = await k.open(B.butler), g = guardOf(s);
  g.tell(null); g.tell(ONLINE);
  assert.equal(g.get().hidden, true);
  void s.open(); await k.pass(1000);
  assert.equal(g.get().hidden, false);
});

test("a reading that has only begun shows nothing: the rows on screen are still the old ones", () => {
  let now: Here = { nodeId: IDS.studio, chatId: B.butler, link: "online", access: "drive", problem: null, desktop: { rights: { readChats: true } as never }, rows: [{ key: "a", k: "event" }] }, tell = () => {};
  const g = guardOf({ getSnapshot: () => now, subscribe: (l) => { tell = l; return () => {}; } }), next = (more: Partial<Here>) => { now = { ...now, ...more }; tell(); return g.get(); };
  assert.equal(next({}).hidden, false);
  g.tell({ state: "online", lists: "own" });
  assert.deepEqual(next({ desktop: { rights: { readChats: false } as never } }), { hidden: true, era: 1 });
  assert.deepEqual(next({ rows: [] }), { hidden: false, era: 1 });
  assert.equal(next({ problem: { kind: "access", message: "" } as never }).era, 2);
  assert.equal(next({ problem: null, link: "retrying" }).hidden, true);
  assert.equal(next({ link: "online", desktop: { rights: { readChats: true } as never } }).hidden, true);
  assert.equal(next({ rows: [] }).hidden, true);                   // the list still says "own"
  g.tell(ONLINE);
  assert.equal(next({ desktop: { rights: { readChats: true } as never } }).hidden, true);
  assert.equal(next({ rows: [] }).hidden, false);
});

test("the chat hears first: unpaired there, the cards go, and stay gone through every try", async () => {
  const k = await setup(), s = await k.open(B.butler), g = guardOf(s);
  g.tell(ONLINE);
  const after: boolean[] = [];
  assert.deepEqual([g.get().hidden, cardsOf(rowsOf(s)).length], [false, 13]);
  k.studio.removeDevice();
  await k.pass(16_000);
  // Not only hidden: the chat itself lets go of all it had read.
  assert.deepEqual([g.get().hidden, rowsOf(s).length], [true, 0]);
  const off = s.subscribe(() => after.push(g.get().hidden && !rowsOf(s).length)); void s.open(); await k.pass(8000); off();
  assert.ok(after.length > 1 && after.every(Boolean));
  assert.equal(k.world.traffic.filter((r) => r.method === "POST" && !r.path.endsWith("session/settings")).length, 0);
});

test("no connection isn't a loss: the cards stay as last read, without a way on", async () => {
  const k = await setup(), s = await k.open(B.butler), g = guardOf(s);
  g.tell(ONLINE); k.world.down.add("lan"); void s.open(); await k.pass(10_000);
  assert.deepEqual([s.getSnapshot().link, g.get().hidden, cardsOf(shownRows(rowsOf(s), g.get())).length], ["offline", false, 13]);
  assert.equal(taskChat(cardsOf(rowsOf(s))[0]!, s.getSnapshot(), ONLINE, g.get(), [{ machine: IDS.studio, id: B.rounding, project: "/shop", title: "x", task: { butler: B.butler, n: 4 } }]), undefined);
});

test("a quiet ending keeps a card, a finding, a report and a reply, also after the app starts anew", async () => {
  const k = await setup(), end = [text(QUIET), result(QUIET)], ask = (name: string, events: RunEvent[]) => ({ prompt: name, by: FOLLOW, events: [...events, ...end] });
  const c = chatOf(B.elsewhere, "Kept", [ask("card", [act("k1", "sent", { said: "Go on." })]), ask("finding", [text("Finding: two totals differ.")]), ask("report", [SAMPLES.report]),
    ask("reply", [{ type: "steer", text: "Also look at the tax", sent_by: "dashboard" }]), ask("nothing", [{ type: "tool", id: "1", name: "Read", summary: "PRIVATE" }, { type: "tool_done", id: "1", output: "PRIVATE" }])], 900);
  k.studio["chats"].set(c.chat.id, c);
  const s = await k.open(B.elsewhere), rows = rowsOf(s);
  assert.deepEqual(rows.map((r) => (r.k === "event" ? r.row.kind : r.k === "prompt" || r.k === "text" || r.k === "added" ? r.text : r.k)),
    // The first of each is the check-in's own prompt: its row is there, and has none of its words.
    ["", "butler", "", "Finding: two totals differ.", "", "report", "", "Also look at the tax"]);
  const again = createSessions({ app: createMystical(k.world), clock: k.clock, storage: k.storage }), t = again.session(IDS.studio, B.elsewhere);
  await k.pass(1000);
  assert.deepEqual(rowsOf(await t), rows);
});

test("nothing that ships reaches the mock, the network, storage or a log", () => {
  for (const dir of ["../../shared/butlerActivity/", "../../mobile/src/butlerActivity/"]) for (const f of readdirSync(new URL(dir, import.meta.url))) {
    assert.doesNotMatch(readFileSync(new URL(dir + f, import.meta.url), "utf8"), /contract\/(?!butlerActivity\/README)|fetch\(|console\.|AsyncStorage|setInterval|Linking/, f);
  }
});
