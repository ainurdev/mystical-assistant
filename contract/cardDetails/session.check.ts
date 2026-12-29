/**
 * node --test contract/cardDetails/session.check.ts
 *
 * The same cards through the chat's own session and the mock desktop: what leaves, how often, and
 * what doesn't. It comes with the wiring, since it needs both.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { denyComputer, explanationOf } from "../../shared/cardDetails/index.ts";
import { createMystical } from "../../shared/node/index.ts";
import { createSessions, type ChatSession, type KeyValue } from "../../shared/sessions/index.ts";
import { createDemoWorld, IDS } from "../mock/index.ts";
import { asCard, CARDS, commandCard } from "./fixtures.ts";
import { addCardDetails } from "./mock.ts";

const breathe = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
function handClock() {
  let t = Date.UTC(2026, 11, 25, 9), waiting: { at: number; go(): void }[] = [];
  return {
    now: () => t,
    sleep: (ms: number) => new Promise<void>((go) => { waiting.push({ at: t + ms, go }); }),
    async pass(ms: number) {
      await breathe();
      for (const end = t + ms; t < end;) {
        t = Math.min(end, t + 500);
        const due = waiting.filter((w) => w.at <= t);
        waiting = waiting.filter((w) => w.at > t);
        for (const w of due) w.go();
        await breathe();
      }
    },
  };
}
async function asked(word: string) {
  const clock = handClock(), world = createDemoWorld({ clock, latencyMs: 0 }), extra = addCardDetails(world, clock), app = createMystical(world), kept = new Map<string, string>();
  const storage: KeyValue = { getItem: async (k) => kept.get(k) ?? null, setItem: async (k, v) => { kept.set(k, v); }, removeItem: async (k) => { kept.delete(k); }, getAllKeys: async () => [...kept.keys()] };
  let n = 0;
  const sessions = createSessions({ app, storage, clock, newKey: () => `draft-${String(++n).padStart(4, "0")}` }), s: ChatSession = await sessions.session(IDS.studio, IDS.shortChat);
  await clock.pass(500);
  s.setDraft(word);
  const { place } = s.getSnapshot(); void s.send({ place: place?.state === "known" ? place.key : null });
  await clock.pass(2000);
  const see = () => s.getSnapshot(), sent = () => world.traffic.filter((r) => r.path.endsWith("/respond")).map((r) => r.body as Record<string, unknown>);
  assert.equal(see().cards.length, 1, `${word}: a card waits`);
  return { clock, world, extra, s, see, sent, kept, card: () => see().cards[0]!, desk: world.desktop(IDS.studio), saved: () => JSON.stringify([...kept.values()]) };
}

test("an explanation arrives on the card that is there, and an answer needs none", async () => {
  const k = await asked("explain"), { key } = k.card();
  assert.equal(explanationOf(k.card().ref.card)?.state, "loading");
  let told = 0;
  k.s.subscribe(() => told++);
  await k.clock.pass(5000);
  assert.equal(explanationOf(k.card().ref.card)?.state, "ready");
  assert.ok(told > 0, "the screen heard of it with no other event");
  assert.equal(k.card().key, key, "the buttons didn't start over");
  const q = await asked("explain");
  q.extra.stuck = true;
  void q.s.answerPermission(q.card().key, "allow");
  await q.clock.pass(1000);
  assert.deepEqual(q.sent().map((b) => b.behavior), ["allow"]);
});

test("a reason leaves once with its Deny, is said to be unheard, and is never stored", async () => {
  const k = await asked("explain"), { key } = k.card();
  void k.s.answerPermission(key, "deny", undefined, "  Use the staging copy.  ");
  void k.s.answerPermission(key, "deny", undefined, "Use the staging copy.");
  await k.clock.pass(3000);
  assert.deepEqual(k.sent().map((b) => [b.behavior, b.message]), [["deny", "Use the staging copy."]]);
  assert.deepEqual(k.extra.words.map((w) => w.reached), [true]);
  assert.equal(k.see().notice, null);
  assert.ok(!k.saved().includes("staging copy"));
  const c = await asked("codex");
  await c.s.answerPermission(c.card().key, "deny", undefined, "Use the staging copy.");
  assert.equal(c.sent().length, 0);
  assert.match(c.see().notice!.text, /only yes or no/);
  void c.s.answerPermission(c.card().key, "deny");
  await c.clock.pass(1000);
  assert.deepEqual(c.sent().map((b) => [b.behavior, b.message]), [["deny", undefined]]);
  // A desktop that doesn't say "noted": the Deny stands, and its words may not.
  const u = await asked("explain"), inner = u.desk.handle.bind(u.desk);
  u.desk.handle = (...a) => { const got = inner(...a); return a[2].endsWith("/respond") ? { ...got, body: { ...(got.body as object), noted: false } } : got; };
  void u.s.answerPermission(u.card().key, "deny", undefined, "Not now.");
  await u.clock.pass(1000);
  assert.match(u.see().notice!.text, /didn't confirm/);
});

test("what can't be allowed here isn't, whatever the screen asks for", async () => {
  for (const word of ["part", "signin", "helpers", "key"]) {
    const k = await asked(word);
    await k.s.answerPermission(k.card().key, "allow");
    await k.s.answerPermission(k.card().key, "allow", "chat");
    assert.equal(k.sent().length, 0, word);
    assert.equal(k.see().cards.length, 1, `${word} still waits`);
    if (word === "key") continue;
    void k.s.answerPermission(k.card().key, "deny", undefined, "Not from here.");
    await k.clock.pass(1000);
    assert.deepEqual(k.sent().map((b) => [b.behavior, b.message]), [["deny", "Not from here."]], word);
  }
  const c = await asked("computer"), { card } = c.card().ref;
  await c.s.answerQuestion(c.card().key, [{ header: "Computer", labels: ["Allow apps"] }, { header: "Also", labels: [] }]);
  assert.equal(c.sent().length, 0);
  void c.s.answerQuestion(c.card().key, denyComputer(card)!);
  await c.clock.pass(1000);
  assert.deepEqual(c.sent().map((b) => b.answers), [[{ header: "Computer", labels: ["Deny"] }, { header: "Also", labels: [] }]]);
  const p = await asked("paste");
  await p.s.answerQuestion(p.card().key, [{ header: "Key", labels: [], notes: "hunter-made-up" }]);
  assert.equal(p.sent().length, 0);
  assert.ok(!p.saved().includes("hunter-made-up"));
});

test("another card under the same id gets neither the tap nor the explanation", async () => {
  for (const next of [commandCard("npm run publish-page", { meta: { explain: true } }), { ...CARDS.tidy, cmd: { ...CARDS.tidy.cmd!, cwd: "/home/you/other" } }]) {
    const k = await asked("explain");
    await k.clock.pass(5000);
    const { key } = k.card();
    k.extra.replace(IDS.studio, "mock-cmd", next);
    void k.s.answerPermission(key, "allow");
    await k.clock.pass(2000);
    assert.equal(k.sent().length, 0);
    assert.match(k.see().notice!.text, /changed or went away/);
    if (next.cmd!.digest !== CARDS.tidy.cmd!.digest) assert.equal(explanationOf(k.card().ref.card)?.state, "none", "the old words don't come along");
  }
});

test("a lost reply, lost access, unpairing and leaving: nothing goes twice or later", async () => {
  const k = await asked("explain");
  k.world.lose("request", (r) => r.path.endsWith("/respond"));
  void k.s.answerPermission(k.card().key, "deny", undefined, "Not now.");
  await k.clock.pass(20_000);
  assert.equal(k.sent().length, 1);
  assert.match(k.card().note!, /still waits/);
  for (const cut of [(x: typeof k) => x.desk.removeDevice(), (x: typeof k) => { x.world.down.add("lan"); }]) {
    const x = await asked("explain"), { key } = x.card();
    cut(x);
    void x.s.answerPermission(key, "allow");
    await x.clock.pass(10_000);
    assert.equal(x.sent().length, 0);
    assert.equal(x.see().cards.length, 0);
  }
  const a = await asked("explain"), { key } = a.card();
  await a.s.suspend();
  await a.s.answerPermission(key, "deny", undefined, "Not now.");
  void a.s.open();
  await a.clock.pass(3000);
  assert.equal(a.sent().length, 0);
  assert.notEqual(a.card().key, key, "back again, the buttons start over");
});

test("an entry that is no card doesn't end the app, and nothing of that list can be answered", async () => {
  const k = await asked("explain"), inner = k.desk.handle.bind(k.desk);
  k.desk.handle = (...a) => { const got = inner(...a), b = got.body as { pending?: unknown[] }; return Array.isArray(b?.pending) ? { ...got, body: { ...b, pending: [null, { kind: "permission" }, ...b.pending] } } : got; };
  await k.clock.pass(2000);
  // The client takes no list with something else in it (areCards), so no card stands there to be answered on a guess.
  assert.deepEqual(k.see().cards, []);
  assert.match(k.see().problem?.message ?? "", /can't read/);
  assert.equal(k.sent().length, 0);
});
