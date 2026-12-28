/**
 * An answer that is ticked and typed on a question and not sent: whose it is, how long it is kept, and what ends it.
 * `anew` is what a rebuilt window does to a chat: its session is closed, and another is made by the same `Sessions`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createMockWorld, demoDesktops, DEMO_PAIRING, IDS } from "../../contract/mock/index.ts";
import { SCRIPTS } from "../../contract/mock/scripts.ts";
import { addSendTargets } from "../../contract/projects/sendMock.ts";
import { createMystical } from "../node/index.ts";
import { createSessions, type ChatSession } from "./index.ts";

const JAR = { header: "Jar", question: "Which jar?", multiSelect: false, options: [{ label: "The tall one" }, { label: "The round one" }] }, WORDS = "the blue one", MINE = [{ labels: ["The round one"], notes: WORDS }];
const ask = (request_id: string, allow: object[] = []) => ({ after: 200, ask: { request_id, kind: "question", tool_name: "AskUserQuestion", questions: [JAR] }, allow, deny: [] });
/** It asks for a key in words: there is no field for one, and what is ticked on it isn't kept either. */
SCRIPTS["asksecret"] = { about: "A question that asks for a key", steps: () => [{ after: 200, ask: { request_id: "gw-0000000000e9", kind: "question", tool_name: "AskUserQuestion", questions: [{ ...JAR, question: "Please paste your API key for the shop" }] }, allow: [], deny: [] }] as never };
SCRIPTS["asktwo"] = { about: "A question, and one that asks for a key", steps: () => [{ after: 200, ask: { request_id: "gw-0000000000ea", kind: "question", tool_name: "AskUserQuestion", questions: [JAR, { ...JAR, header: "Key", question: "Please paste your API key for the shop" }] }, allow: [], deny: [] }] as never };
/** Every turn asks it under the same id, and once more with another when it is answered. */
SCRIPTS["askjar"] = { about: "A question, twice", steps: () => [ask("gw-0000000000e1", [ask("gw-0000000000e2")])] as never };

async function setup() {
  let t = Date.UTC(2026, 11, 28, 9), due: { at: number; go(): void }[] = [];
  const breathe = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
  const clock = { now: () => t, sleep: (ms: number) => new Promise<void>((go) => { due.push({ at: t + ms, go }); }) };
  const pass = async (ms = 3000) => { await breathe(); for (const end = t + ms; t < end;) { t += 500; const now = due.filter((d) => d.at <= t); due = due.filter((d) => d.at > t); for (const d of now) d.go(); await breathe(); } };
  const specs = demoDesktops(), S = IDS.studio, L = IDS.laptop;
  specs.find((d) => d.id === L)!.chats[0]!.chat.id = IDS.shortChat; // the same id on another desktop
  const world = createMockWorld(specs, { clock, latencyMs: 0 }), stored = new Map<string, string>(), /** Every value that was ever handed to the phone's storage. */ written: string[] = [];
  for (const name of ["studio", "laptop"] as const) world.pairNow(IDS[name], DEMO_PAIRING[name].grant);
  world.desktop(L).setLevel("admin"); addSendTargets(world);
  const app = createMystical(world), storage = { getItem: async (k: string) => stored.get(k) ?? null, setItem: async (k: string, v: string) => { stored.set(k, v); written.push(k, v); }, removeItem: async (k: string) => { stored.delete(k); }, getAllKeys: async () => [...stored.keys()] };
  let n = 0;
  const make = () => createSessions({ app, storage, clock, newKey: () => `draft-${String(++n).padStart(4, "0")}` }), sessions = make();
  const open = async (node: string = S, chat: string = IDS.shortChat, by = sessions) => { const s = await by.session(node, chat); await pass(); return s; };
  const card = (s: ChatSession) => s.getSnapshot().cards[0];
  const asked = async (s: ChatSession, what = "askjar") => {
    s.setDraft(what); await pass(1000);
    const { mode, place } = s.getSnapshot(), sent = s.send({ force: true, shown: mode.key, place: place?.state === "known" ? place.key : null }); await pass(); await sent; await pass();
    assert.ok(card(s), `no question: ${s.getSnapshot().notice?.text}`);
  };
  const had = (s: ChatSession) => (card(s) ? s.answerOf(card(s)!.key) : "no card");
  const anew = async (s: ChatSession) => { sessions.release(s); await pass(1000); return open(s.nodeId, s.chatId); };
  const answers = () => world.traffic.filter((r) => r.method === "POST" && r.path.endsWith("/respond")).length;
  /** Asked, ticked and typed. */
  const typed = async () => { const s = await open(); await asked(s); s.keepAnswer(card(s)!.key, MINE); assert.deepEqual(had(s), MINE); return s; };
  return { world, studio: world.desktop(S), sessions, make, written, pass, open, asked, card, had, anew, typed, answers, S, L };
}

test("it is there after a rest and in a new window, without a write, and nothing of it is stored or sent", async () => {
  const k = await setup(); let s = await k.typed(); const key = k.card(s)!.key;
  await k.sessions.suspend(); await k.pass(); assert.equal(k.had(s), "no card"); assert.equal(s.answerOf(key), null); k.sessions.resume(); await k.pass();
  assert.notEqual(k.card(s)!.key, key); assert.deepEqual(k.had(s), MINE);
  s = await k.anew(s); assert.deepEqual(k.had(s), MINE);
  assert.equal(k.answers(), 0);
  // The message beside it is stored, as before. Of the answer nothing ever is, neither the words nor the choice, and no desktop hears of it.
  s.setDraft("and label them"); await k.sessions.suspend(); await k.pass(); k.sessions.resume(); await k.pass();
  assert.ok(k.written.some((v) => v.includes("and label them")), "the message is stored"); assert.equal(s.getSnapshot().draft.text, "and label them");
  const out = k.world.traffic.map((r) => `${r.path} ${JSON.stringify(r.body ?? null)}`);
  for (const mine of [WORDS, "The round one"]) { assert.ok(!k.written.some((v) => v.includes(mine)), `stored: ${mine}`); assert.ok(!out.some((v) => v.includes(mine)), `sent: ${mine}`); assert.ok(!JSON.stringify(s.getSnapshot().draft).includes(mine)); }
  assert.deepEqual(k.had(s), MINE);
  s.keepAnswer(k.card(s)!.key, [{ labels: [], notes: "" }]); s = await k.anew(s); assert.equal(k.had(s), null, "emptied by hand");
});
test("a new start of the app has nothing of it", async () => {
  const k = await setup(); const s = await k.typed(); k.sessions.release(s); await k.pass();
  assert.equal(k.had(await k.open(k.S, IDS.shortChat, k.make())), null);
});
test("a question that looks the same is another one: on another desktop under the same chat id, in another chat, and the next in this one", async () => {
  const k = await setup(); const s = await k.typed(), old = k.card(s)!.key;
  const twin = await k.open(k.L); await k.asked(twin); assert.equal(k.had(twin), null, "the other desktop");
  const other = await k.open(k.S, IDS.longChat); await k.asked(other); assert.equal(k.had(other), null, "the other chat");
  assert.deepEqual(k.had(s), MINE);
  assert.ok(k.studio.answerThere(IDS.shortChat, "allow")); await k.pass();
  assert.equal(k.card(s)!.ref.card.request_id, "gw-0000000000e2"); assert.equal(k.had(s), null, "answered at the desktop, and asked again");
  // A callback of the card that was there before writes nothing, on the new one or for later.
  s.keepAnswer(old, MINE); assert.equal(s.answerOf(old), null); assert.equal(k.had(s), null); assert.equal(k.had(await k.anew(s)), null);
});
test("the same id with another choice in it is another question", async () => {
  const k = await setup(); let s = await k.typed(); k.sessions.release(s); await k.pass(1000);
  const job = [...(k.studio["jobs"] as Map<string, { pending: { card: { questions: unknown } }[] }>).values()].find((j) => j.pending.length)!;
  job.pending[0]!.card.questions = [{ ...JAR, options: [{ label: "The tall one" }, { label: "The round one" }, { label: "None" }] }];
  s = await k.open(); assert.ok(k.card(s)); assert.equal(k.had(s), null);
});
test("sent, it is gone, and the answer left once; with the turn stopped it is gone too", async () => {
  const k = await setup(); let s = await k.typed();
  const go = s.answerQuestion(k.card(s)!.key, [{ header: "Jar", labels: ["The round one"], notes: WORDS }]); await k.pass(); await go; await k.pass();
  assert.equal(k.answers(), 1); assert.equal(k.card(s)!.ref.card.request_id, "gw-0000000000e2"); assert.equal(k.had(s), null);
  s.keepAnswer(k.card(s)!.key, MINE); const old = k.card(s)!.key;
  const end = s.stop(); await k.pass(6000); await end; assert.equal(k.had(s), "no card"); assert.equal(s.answerOf(old), null);
  await k.asked(s); assert.equal(k.had(s), null); s = await k.anew(s); assert.equal(k.had(s), null); assert.equal(k.answers(), 1);
});
for (const shown of [true, false]) test(`access that went doesn't bring it back when it is given again, with the chat ${shown ? "on screen" : "closed"}`, async () => {
  const why = { kind: "not_paired", message: "" } as never;
  for (const [what, end] of Object.entries({
    lowered: (k: Awaited<ReturnType<typeof setup>>) => k.sessions.heardAccess(k.S, null, true),
    "turned away": (k) => k.sessions.heardAccess(k.S, why, false),
    "taken off the list": (k) => k.sessions.removed(k.S, why),
    "paired anew": async (k) => { const over = k.sessions.forget(k.S); await k.pass(); await over; },
  } satisfies Record<string, (k: Awaited<ReturnType<typeof setup>>) => unknown>)) {
    const k = await setup(); let s = await k.typed(); const key = k.card(s)!.key;
    if (!shown) { k.sessions.release(s); await k.pass(1000); }
    await end(k); assert.equal(s.answerOf(key), null, what); s.keepAnswer(key, MINE);
    k.sessions.heardAccess(k.S, null, false, true); await k.pass(); s.keepAnswer(key, MINE);
    if (shown) k.sessions.release(s);
    s = await k.open(); await k.pass(); assert.notEqual(k.had(s), "no card", what); assert.equal(k.had(s), null, what); assert.equal(k.answers(), 0);
  }
});
test("another desktop's lost access leaves it, and words with a key in them aren't kept", async () => {
  const k = await setup(); let s = await k.typed();
  k.sessions.heardAccess(k.L, null, true); await k.pass(); assert.deepEqual(k.had(s), MINE);
  s.keepAnswer(k.card(s)!.key, [{ labels: ["The round one"], notes: `use sk-${"a1".repeat(12)}` }]); s = await k.anew(s);
  assert.deepEqual(k.had(s), [{ labels: ["The round one"], notes: "" }]);
});
test("a tap that was refused before anything left keeps it, and the next tap on the same question sends it once", async () => {
  const k = await setup(), s = await k.typed(), key = k.card(s)!.key, answer = [{ header: "Jar", labels: ["The round one"], notes: WORDS }];
  k.world.lose("request", (r) => r.method === "GET" && /\/run\//.test(r.path)); // its last look, and nothing after it
  const tap = s.answerQuestion(key, answer); await k.pass(9000); await tap; await k.pass(9000);
  assert.equal(k.answers(), 0); assert.match(s.getSnapshot().notice?.text ?? "", /^Nothing was sent/);
  assert.notEqual(k.card(s)!.key, key); assert.deepEqual(k.had(s), MINE);
  const again = s.answerQuestion(k.card(s)!.key, answer); await k.pass(); await again; await k.pass(); assert.equal(k.answers(), 1); assert.equal(k.had(s), null);
});
for (const lost of ["request", "reply"] as const) test(`an answer that left without a word back (${lost} lost) isn't put back or sent again`, async () => {
  const k = await setup(); let s = await k.typed(); const old = k.card(s)!.key;
  k.world.lose(lost, (r) => r.method === "POST" && r.path.endsWith("/respond"));
  const tap = s.answerQuestion(old, [{ header: "Jar", labels: ["The round one"], notes: WORDS }]); await k.pass(9000); await tap; await k.pass(9000);
  const tries = k.answers(); assert.ok(tries <= 1);
  s.keepAnswer(old, MINE); assert.equal(k.had(s), null, "chosen anew, or not at all");
  s = await k.anew(s); await k.pass(9000); assert.equal(k.had(s), null); assert.equal(k.answers(), tries);
});
test("a refusal the chat itself hears once, and that is over at its next read, ends it too; silence doesn't", async () => {
  for (const [code, stays] of [["wrong_machine", false], ["unreachable", true]] as const) {
    const k = await setup(), s = await k.typed(), real = k.world.link.request; let once = true;
    Object.assign(k.world.link, { request: async (r: { method: string; path: string }) => { if (once && r.method === "GET" && /\/run\//.test(r.path)) { once = false; throw Object.assign(new Error("once"), { code }); } return real.call(k.world.link, r as never); } });
    await k.pass(20_000); assert.equal(once, false); assert.notEqual(k.had(s), "no card", code); assert.deepEqual(k.had(s), stays ? MINE : null, code); assert.equal(k.answers(), 0);
  }
});
test("edits and a Send that come at any moment while a pairing is erased: nothing outlives it, and nothing leaves", async () => {
  const k = await setup(), s = await k.typed(), b = await k.open(k.S, IDS.longChat); await k.asked(b); const [ks, kb] = [k.card(s)!.key, k.card(b)!.key];
  const late = () => { for (const [x, key] of [[s, ks], [b, kb]] as const) { x.keepAnswer(key, [{ labels: ["The round one"], notes: "" }]); x.keepAnswer(key, [{ labels: [], notes: WORDS }]); x.keepAnswer(key, MINE); void x.answerQuestion(key, [{ header: "Jar", labels: ["The round one"], notes: WORDS }]); } };
  let done = false; const over = k.sessions.forget(k.S).then(() => { done = true; });
  late(); for (let i = 0; i < 40 && !done; i++) { await new Promise((r) => setImmediate(r)); late(); } await k.pass(); await over; late(); await k.pass();
  for (const chat of [IDS.shortChat, IDS.longChat]) { const again = await k.open(k.S, chat); assert.notEqual(k.had(again), "no card", chat); assert.equal(k.had(again), null, chat); }
  assert.equal(k.answers(), 0); assert.ok(!k.written.some((v) => v.includes(WORDS) || v.includes("The round one")));
});
for (const [what, script] of [["alone", "asksecret"], ["beside another question", "asktwo"]] as const) test(`a question that asks for a key, ${what}: neither its choices nor any words are kept`, async () => {
  const k = await setup(); let s = await k.open(); await k.asked(s, script); const none = { labels: [], notes: "" }, more = script === "asktwo" ? [{ labels: ["The tall one"], notes: "plum" }] : [];
  for (const [part, pick] of Object.entries({ choice: { labels: ["The round one"], notes: "" }, words: { labels: [], notes: "invented-pass-0000" }, both: { labels: ["The round one"], notes: "invented-pass-0000" } })) {
    s.keepAnswer(k.card(s)!.key, [...more, pick]); assert.equal(k.had(s), null, part); s = await k.anew(s); assert.equal(k.had(s), null, `${part}, in a new window`); s.keepAnswer(k.card(s)!.key, [...more.map(() => none), none]);
  }
  assert.equal(k.answers(), 0); assert.ok(!k.written.some((v) => v.includes("invented-pass-0000")));
});
