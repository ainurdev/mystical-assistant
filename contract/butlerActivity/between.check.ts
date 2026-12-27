/** What a Butler did on another machine: which chat there it is, what is asked for, and what is let go of. Both desktops are remote.ts's. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { BetweenView } from "../../shared/butlerActivity/index.ts";
import { textOf } from "../../shared/eventRows/index.ts";
import { createMystical, type RunEvent } from "../../shared/node/index.ts";
import { createSessions } from "../../shared/sessions/index.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS } from "../mock/index.ts";
import { createAppHarness, twinWorld } from "../navigation/app.ts";
import { act, result, text } from "./mock.ts";
import { card, R, remoteButler } from "./remote.ts";

const S = IDS.studio, L = IDS.laptop, SAID = [text("Shelves first."), result("Shelves first.")];
const breathe = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };

async function setup(t: TestContext, o: { events?: RunEvent[]; paired?: boolean; before?: (x: ReturnType<typeof remoteButler>) => void } = {}) {
  let at = 5_000_000, waiting: { at: number; go(): void }[] = [];
  const clock = { now: () => at, sleep: (ms: number) => new Promise<void>((go) => { waiting.push({ at: at + ms, go }); }) };
  const pass = async (ms: number) => {
    await breathe();
    for (const end = at + ms; at < end;) { at = Math.min(end, at + 500); const due = waiting.filter((w) => w.at <= at); waiting = waiting.filter((w) => w.at > at); for (const w of due) w.go(); await breathe(); }
  };
  const world = createMockWorld(demoDesktops(), { clock, latencyMs: 0 }), kept = new Map<string, string>();
  world.pairNow(S, DEMO_PAIRING.studio.grant);
  if (o.paired !== false) { world.pairNow(L, DEMO_PAIRING.laptop.grant); world.desktop(L).setLevel("admin"); }
  world.desktop(S).setLevel("admin");
  const x = remoteButler(world, o.events ?? SAID);
  o.before?.(x);
  const storage = { getItem: async (k: string) => kept.get(k) ?? null, setItem: async (k: string, v: string) => void kept.set(k, v), removeItem: async (k: string) => void kept.delete(k), getAllKeys: async () => [...kept.keys()] };
  const sessions = createSessions({ app: createMystical(world), clock, storage }), chat = await sessions.session(S, R.here), b = sessions.between.of(chat);
  await sessions.chats(S);
  const off = b.subscribe(() => {});
  t.after(() => { off(); return sessions.suspend(); });
  await pass(1000);
  const view = () => b.get(), rows = (v: BetweenView = b.get()) => (v.k === "cards" ? v.rows : []), titles = () => rows().map((r) => r.title);
  const asked = () => x.now.asked.filter((p) => p.startsWith("butler?")), list = async () => { await sessions.chats(S); await pass(500); };
  return { ...x, world, sessions, chat, b, off, view, rows, titles, asked, list, pass, kept };
}
const there = (x: ReturnType<typeof remoteButler>, ...cards: ReturnType<typeof card>[]) => { x.now.there[R.there]!.cards = cards; };
const may = (why: string, name: string | null = "Laptop") => ({ k: "may", why, name });

test("a Butler that runs on the chat's own desktop asks no other, also with a task elsewhere", async (t) => {
  const x = await setup(t, { events: [act("t1", "started", { n: 1, title: "On Laptop", said: "Go." }), ...SAID], before(x) { x.now.list = x.now.page = null; there(x, card(1)); } });
  await x.pass(40_000);
  assert.deepEqual([x.view(), x.now.asked], [{ k: "none" }, []]);
  assert.ok(x.chat.getSnapshot().rows.some((r) => r.k === "event"));
});

test("what the other machine has and this one hasn't: in its order, once, and with nothing private or leading anywhere", async (t) => {
  // Two are here: one by its id, in a turn, and those before the place Studio read to.
  const x = await setup(t, { events: [act("c5", "sent", { n: 7, title: "Shelf 5", said: "Words 5" }), ...SAID], before(x) { x.now.upto = 4; there(x, ...[1, 3, 4, 5, 6, 9].map((n) => card(n))); } });
  assert.deepEqual(x.titles(), ["Messaged: #7 Shelf 4", "Messaged: #7 Shelf 6", "Messaged: #7 Shelf 9"]);
  assert.equal(x.asked()[0], `butler?session=${R.there}&cards=4`);
  assert.doesNotMatch(JSON.stringify([x.view(), x.rows().map((r) => textOf(r, true)), [...x.kept]]), new RegExp(`PRIVATE|${R.there}|${L}`));
  assert.ok(x.rows().every((r) => r.chat === undefined));
  const first = x.view();
  await x.pass(45_000);
  assert.equal(x.view(), first, "the same again draws nothing anew");
  assert.ok(x.asked().slice(1).every((p) => p.endsWith("&cards=10")), "from behind the last one");
  assert.ok(x.asked().length <= 5);
  // Its own transcript has none of them: where they belong isn't known.
  assert.equal(x.chat.getSnapshot().rows.filter((r) => r.k === "event").length, 1);
  // Studio's dashboard was opened meanwhile: it has them now, by the same ids.
  x.now.upto = 10; await x.pass(20_000);
  assert.deepEqual(x.view(), { k: "none" });
  assert.ok(x.world.traffic.every((r) => r.method === "GET" || (r.nodeId === S && r.path.endsWith("session/settings"))) && !x.now.asked.some((p) => p.startsWith("sessions/")), "reads only, and never that chat's transcript");
});

test("not paired with that machine: it is said, and nobody is asked", async (t) => {
  const x = await setup(t, { paired: false, before: (x) => there(x, card(1)) });
  assert.deepEqual([x.view(), x.now.asked], [may("unpaired", null), []]);
});

test("less than full access there, or a refusal of the read itself: it is said, and no other way in is tried", async (t) => {
  const x = await setup(t, { before: (x) => there(x, card(1)) });
  assert.equal(x.titles().length, 1);
  for (const level of ["work", "run"] as const) { x.world.desktop(L).setLevel(level); await x.pass(16_000); assert.deepEqual(x.view(), may("access"), level); }
  x.world.desktop(L).setLevel("admin"); await x.pass(16_000);
  assert.equal(x.titles().length, 1);
  x.now.cards = () => ({ status: 403, body: { error: "no" } }); await x.pass(16_000);
  assert.deepEqual(x.view(), may("access"));
  x.now.cards = () => ({ status: 404, body: { error: "not found" } }); await x.pass(16_000);
  assert.deepEqual(x.view(), may("unsure"));
  x.now.cards = null; x.world.desktop(L).removeDevice(); await x.pass(16_000);
  assert.deepEqual(x.view(), may("unpaired"));
  assert.ok(!x.now.asked.some((p) => p.startsWith("sessions/")));
});

test("only one exact chat will do: a wrong one is answered with 200 as well", async (t) => {
  const x = await setup(t, { before(x) { there(x, card(1)); x.now.second = R.other; } });
  // Another Butler of the same name, made by the same desktop, stands beside it.
  assert.deepEqual(x.titles(), ["Messaged: #7 Shelf 1"]);
  const back = async (what: string) => { await x.pass(16_000); await x.list(); await x.pass(16_000); assert.deepEqual(x.titles(), ["Messaged: #7 Shelf 1"], what); };
  const no = async (what: string, name: string | null = null) => { await x.list(); await x.pass(16_000); assert.deepEqual(x.view(), may("unsure", name), what); };
  x.now.second = R.there; await no("two chats that name the same one");
  x.now.second = R.other; await back("one again");
  x.now.list = { node: L, chat: R.other }; await no("the list and the page don't agree");
  x.now.list = { node: L, chat: R.there }; await back("they agree");
  const at = x.now.there[R.there]!;
  at.origin = "node:" + "9".repeat(32); await no("made by another device", "Laptop");
  at.origin = "dashboard"; await no("made there", "Laptop");
  at.origin = `mirror:${S}`; await no("a copy", "Laptop");
  at.origin = `node:${S}`; at.butler = false; await no("no Butler", "Laptop");
  at.butler = true; await back("as it was");
  assert.doesNotMatch(JSON.stringify(x.view()), /OTHER-BUTLER/);
});

test("the chat runs in another one there now: what was read of the first goes, and its place too", async (t) => {
  const x = await setup(t, { before: (x) => there(x, card(1), card(8)) });
  assert.equal(x.titles().length, 2);
  x.now.there[R.other]!.cards = [card(2, { id: "n2", title: "New" })];
  x.now.list = x.now.page = { node: L, chat: R.other };
  await x.list(); assert.deepEqual(x.titles(), []);          // the first word of it is enough
  await x.pass(16_000);
  assert.deepEqual(x.titles(), ["Messaged: #7 New"]);
  assert.equal(x.asked().find((p) => p.includes(R.other)), `butler?session=${R.other}&cards=0`);
  assert.ok(!x.asked().slice(x.asked().findIndex((p) => p.includes(R.other))).some((p) => p.includes(R.there)), "and the first is asked no more");
});

test("an answer that comes late counts for nothing: after a change of access, a rest, an unpairing, or with the chat closed", async (t) => {
  for (const [what, change] of [["access", (x) => x.sessions.heardAccess(L, null, false)], ["the first desktop's", (x) => x.sessions.heardAccess(S, null, true)], ["a rest", (x) => { void x.sessions.suspend(); x.sessions.resume(); }],
    ["unpaired", (x) => x.sessions.removed(L, { kind: "refused", why: "unpaired", message: "" })], ["forgotten", (x) => void x.sessions.forget(L)], ["closed", (x) => x.off()]] as [string, (x: Awaited<ReturnType<typeof setup>>) => void][]) {
    let go = () => {};
    const x = await setup(t, { before(x) { there(x, card(1, { title: "LATE" })); x.now.cards = (real) => new Promise((ok) => { go = () => ok(real); }); } });
    assert.equal(x.asked().length, 1, what);
    const late = go; x.now.cards = () => ({ status: 403, body: { error: "no" } });
    change(x); late(); await x.pass(3000);
    assert.doesNotMatch(JSON.stringify(x.view()), /LATE/, what);
  }
});

test("a clock that is hours ahead: the order is that machine's own, and the time this phone's", async (t) => {
  const x = await setup(t, { before(x) { x.now.ahead = 20_000; there(x, card(1, { at: 1990 }), card(2, { at: 1500 }), card(3, { at: 9999 })); } });
  assert.deepEqual(x.titles().map((s) => s.slice(-1)), ["1", "2", "3"]);
  const [a, b, c] = x.rows().map((r) => r.at!);
  assert.ok(Math.abs(a! - 4990) < 2 && Math.abs(b! - 4500) < 2 && c! <= 5001, `${a} ${b} ${c}`);
});

test("pages end: a full one is followed, a bounded number at a time, and one that goes nowhere stops", async (t) => {
  const x = await setup(t, { before: (x) => there(x, ...Array.from({ length: 203 }, (_, i) => card(i + 1))) });
  assert.deepEqual(x.asked(), [0, 201].map((n) => `butler?session=${R.there}&cards=${n}`));
  assert.deepEqual([x.rows().length, (x.view() as { behind: boolean }).behind], [203, false]);
  const y = await setup(t, { before: (y) => there(y, ...Array.from({ length: 1300 }, (_, i) => card(i + 1))) });
  assert.deepEqual([y.asked().length, y.rows().length, (y.view() as { behind: boolean }).behind], [5, 400, true]);
  await y.pass(16_000);
  assert.deepEqual([y.asked().length, y.titles().at(-1), (y.view() as { behind: boolean }).behind], [7, "Messaged: #7 Shelf 1300", false]);
  const z = await setup(t, { before: (z) => { z.now.cards = () => ({ status: 200, body: { cards: Array.from({ length: 200 }, () => card(3)), now: 2000 } }); } });
  assert.deepEqual([z.asked().length, z.rows().length, (z.view() as { behind: boolean }).behind], [1, 1, true]);
});

test("silence keeps what was read and says there may be more; an older Mystical answers with its board", async (t) => {
  const x = await setup(t, { before: (x) => there(x, card(1)) });
  x.now.cards = () => { throw Object.assign(new Error("gone"), { code: "not_sent" }); }; await x.pass(16_000);
  assert.deepEqual([x.titles().length, (x.view() as { behind: boolean }).behind], [1, true]);
  const y = await setup(t, { before: (y) => { y.now.cards = () => { throw Object.assign(new Error("gone"), { code: "not_sent" }); }; } });
  assert.deepEqual(y.view(), may("offline"));
  y.now.cards = () => ({ status: 200, body: { butler: { id: R.there }, tasks: [] } }); await y.pass(16_000);
  assert.deepEqual(y.view(), may("unread"));
});

test("in the app: one shut line under the chat, cards that open to Markdown, no way to a chat, and an honest line without access", async (t) => {
  const world = twinWorld(), x = remoteButler(world, SAID, { second: "Another one" }), said = "# Fill *both*\n\n- left\n\n[press](javascript:alert(1))";
  there(x, card(1, { said }), card(2));
  const a = createAppHarness(world);
  t.after(() => a.end());
  await a.draw(); await a.until(() => a.has("Recent"), "the sidebar"); await a.tap("Recent");
  await a.until(() => a.has(/^Butler of the shelves/), "the list"); await a.tap(/^Butler of the shelves/); await a.until(() => a.has(/more from Laptop/), "the line");
  assert.ok(a.has("2 more from Laptop, what this Butler did there") && !a.sees("Fill both"));
  await a.tap(/more from Laptop/);
  assert.ok(a.sees(/Where each belongs in this chat isn't known/) && a.sees("Fill both"));
  await a.tap(/^Messaged: #7 Shelf 1/);
  assert.ok(a.has("Original") && a.sees("•") && !a.has("Open its chat"));
  assert.doesNotMatch(JSON.stringify([a.texts(), a.nodes().map((n) => [n.props["accessibilityLabel"], n.props["accessibilityHint"]]), a.said, [...a.kept]]), new RegExp(`PRIVATE|${R.there}`));
  assert.equal(a.writes().length, 0);
  world.desktop(L).setLevel("run"); await a.appState("background"); await a.appState("active");
  await a.until(() => a.sees("Newer activity may be on Laptop. This phone's access there doesn't show it.") && !a.sees("Fill both"), "the honest line");
});
