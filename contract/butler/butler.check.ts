/**
 * node --test contract/butler/butler.check.ts — the phone's Butler against the mock desktop:
 * who may see and do what, cards that went stale, and replies that got lost.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createMystical, rights, type Card, type LinkRequest } from "../../shared/node/index.ts";
import { butlerAccess, createButlerClient, createButlerDesk, createButlers, butlerOf, butlersIn, findButlers, gated, groupOf, lineOf, LOOK_WORD, lookOf, itemWord, lacks, nameOf, noWords, outcomeOf, pictureWords, placeOf, receiptWords, readOnlyWord, sayTrouble, sendWords, submittedWords, taskChat, tellWord, UNSUPPORTED, type ButlerDesk, type Draft, type Task } from "../../shared/butler/index.ts";
import { IDS, manualClock } from "../mock/index.ts";
import { addAttempts } from "./attempts.ts";
import { BUTLER_IDS, createButlerDemo, ELSEWHERE, type ButlerDemoOptions } from "./index.ts";

const DEVICE = "f0".repeat(16);
async function setup(o: ButlerDemoOptions & { on?: "studio" | "laptop" | "attic"; madeHere?: boolean; chat?: string; /** A desktop whose board names no attempts. */ older?: boolean } = {}) {
  const clock = manualClock(), demo = createButlerDemo({ clock, latencyMs: 0, ...o }), on = o.on ?? "studio", nodeId = IDS[on];
  clock.step(5000);
  const attempts = o.older ? null : addAttempts(demo.world, nodeId);
  const app = createMystical(demo.world), desktop = app.desktop(nodeId), butler = createButlerClient(demo.world.link, nodeId);
  const desk = createButlerDesk({ desktop, butler, deviceId: DEVICE, clock, chatId: o.chat ?? (on === "laptop" ? BUTLER_IDS.laptopButler : BUTLER_IDS.butler), madeHere: () => !!o.madeHere });
  const posts = () => demo.world.traffic.filter((r) => r.method === "POST");
  return { ...demo, clock, desktop, butler, desk, posts, again: (seq: number) => attempts!.again(demo.studio.task(seq).id), woken: (seq: number) => attempts!.woken(demo.studio.task(seq).id), now: () => desk.getSnapshot(), task: (seq: number): Task => desk.getSnapshot().board!.tasks.find((t) => t.seq === seq)! };
}
const said = (d: ButlerDesk) => d.getSnapshot().notice?.text ?? "";
const to = (path: string) => (r: LinkRequest) => r.path.startsWith(`/node/api/${path}`);
const respond = (r: LinkRequest) => r.path.endsWith("/respond");

test("a managed desktop: its pins, board and every part", async () => {
  const s = await setup();
  const found = await findButlers(s.desktop, s.butler);
  assert.deepEqual(found.state === "listed" && found.pins.map((p) => [p.name, p.needs, p.state]), [["Harbor release", 2, "ask"]]);
  await s.desk.open();
  assert.equal(s.now().link, "online");
  assert.deepEqual(s.now().board!.tasks.map(groupOf), ["needs", "needs", "progress", "waiting", "finished", "finished"]);
  for (const p of ["updates", "recs", "followups", "overlap", "retro"] as const) { await s.desk.load(p); assert.ok(s.now()[p].value, p); assert.equal(s.now()[p].problem, null); }
  assert.equal(s.posts().length, 0);
});

test("read only at work: the board, but no list, no private parts and no write", async () => {
  const s = await setup({ on: "laptop" });
  assert.equal((await findButlers(s.desktop, s.butler)).state, "not_granted");
  await s.desk.open();
  assert.deepEqual(s.now().access, { read: true, private: false, act: false, pin: false, answer: false, openTasks: true, why: "level" });
  await s.desk.load("followups"); await s.desk.load("overlap");
  await s.desk.openCard(s.task(1), s.task(1).cards[0]!);
  assert.equal(await s.desk.setTask(s.task(1), "cancelled"), false);
  assert.equal(await s.desk.setPinned(false), false);
  assert.equal(s.now().card, null);
  assert.ok(!s.world.traffic.some((r) => /followups|overlap|butlers|\/run\//.test(r.path)));
  assert.equal(s.posts().length, 0);
});

test("run: a Butler this phone made can be driven, another's id isn't even asked for", async () => {
  const own = await setup({ on: "laptop", ownLaptopButler: true, madeHere: true });
  own.world.desktop(IDS.laptop).setLevel("run");
  await own.desk.open();
  assert.deepEqual(own.now().access, { read: true, private: true, act: true, pin: true, answer: false, openTasks: false, why: null });
  assert.equal(await own.desk.setTask(own.task(1), "done"), true);
  // Its task's chat is the desktop's own, so their requests aren't this phone's to answer.
  const more = await setup({ on: "laptop", ownLaptopButler: true, madeHere: true });
  more.world.desktop(IDS.laptop).setLevel("run");
  await more.desk.open();
  await more.desk.openCard(more.task(1), more.task(1).cards[0]!);
  assert.equal(more.now().card, null);
  assert.ok(!more.world.traffic.some(to("run/")));
  // What the phone remembers is only a reason to ask: the desktop says it isn't so.
  const wrong = await setup({ on: "laptop", madeHere: true });
  wrong.world.desktop(IDS.laptop).setLevel("run");
  await wrong.desk.open();
  assert.equal(wrong.now().board, null);
  assert.deepEqual(wrong.world.traffic.filter(to("butler")).map((r) => r.path.split("?")[0]), ["/node/api/butler/followups"]);

  const other = await setup({ on: "laptop" });
  other.world.desktop(IDS.laptop).setLevel("run");
  await other.desk.open();
  assert.equal(other.now().board, null);
  assert.ok(!other.world.traffic.some(to("butler")));
});

test("Experimental off, an older desktop, and a chat that is no Butler are told apart", async () => {
  const off = await setup();
  off.world.desktop(IDS.studio).experimental = false;
  await off.desk.open();
  assert.match(sayTrouble(off.now().problem!, "Studio"), /switched off on Studio/);
  const old = await setup();
  old.world.desktop(IDS.studio).lacks.add("butler");
  await old.desk.open();
  assert.match(sayTrouble(old.now().problem!, "Studio"), /too old/);
  const plain = await setup({ chat: IDS.shortChat });
  await plain.desk.open();
  assert.equal(plain.now().problem?.kind === "unavailable" && plain.now().problem!.message, "This chat isn't a Butler.");
});

test("an approval goes to its own turn, once, and the next request is another card", async () => {
  const s = await setup();
  await s.desk.open();
  const t = s.task(1), job = t.cards[0]!.job_id;
  await s.desk.openCard(t, t.cards[0]!);
  const { key } = s.now().card!;
  const [a, b] = await Promise.all([s.desk.answerPermission(key, "allow"), s.desk.answerPermission(key, "allow")]); // a double tap
  assert.deepEqual([a, b], [true, false]);
  assert.deepEqual(s.posts().map((r) => [r.path, (r.body as { behavior: string }).behavior]), [[`/node/api/run/${job}/respond`, "allow"]]);
  s.clock.step(5000);
  await s.desk.open();
  assert.equal(s.task(1).cards[0]!.request_id, "req-2");
  assert.equal(await s.desk.answerPermission(key, "allow"), false);
  assert.equal(s.posts().length, 1);
});

test("a question is answered with its options", async () => {
  const s = await setup();
  await s.desk.open();
  await s.desk.openCard(s.task(2), s.task(2).cards[0]!);
  const q = s.now().card!.ref.card.questions![0]!;
  assert.equal(await s.desk.answerQuestion(s.now().card!.key, [{ header: q.header, labels: [q.options[0]!.label] }]), true);
  assert.deepEqual((s.posts()[0]!.body as { answers: unknown }).answers, [{ header: "Basket", labels: ["A short hint"] }]);
});

test("the same request id on a newer turn is not the card that was read", async () => {
  const s = await setup();
  await s.desk.open();
  await s.desk.openCard(s.task(1), s.task(1).cards[0]!);
  const d = s.world.desktop(IDS.studio);
  d.answerThere(BUTLER_IDS.publish, "deny"); s.clock.step(5000);
  d.answerThere(BUTLER_IDS.publish, "deny"); s.clock.step(5000);
  assert.ok(s.studio.start(1, "approve something else")); s.clock.step(5000);
  assert.equal(await s.desk.answerPermission(s.now().card!.key, "allow"), false);
  assert.equal(s.task(1).cards[0]!.request_id, "req-1");
  assert.equal(s.posts().length, 0);
  assert.match(said(s.desk), /no longer open/);
  assert.equal(s.now().card, null);
});

test("a task started again is another attempt, and another mode is another decision", async () => {
  const s = await setup();
  await s.desk.open();
  const old = s.task(1);
  await s.desk.openCard(old, old.cards[0]!);
  s.studio.change(1, { session: BUTLER_IDS.basket }); // its new attempt runs in another chat, and asks "req-1" too
  assert.equal(await s.desk.answerPermission(s.now().card!.key, "allow"), false);
  assert.match(said(s.desk), /started again since/);
  s.again(1);
  assert.equal(await s.desk.setTask(old, "cancelled"), false);
  assert.match(said(s.desk), /set to work again since you read it/);
  // The board can be behind: the card it lists isn't the chat's newest turn any more.
  await s.desk.openCard(old, { ...old.cards[0]!, job_id: "0".repeat(32) });
  assert.equal(s.now().card, null);

  const m = await setup();
  await m.desk.open();
  await m.desk.openCard(m.task(1), m.task(1).cards[0]!);
  assert.ok((await m.desktop.controls.choose(BUTLER_IDS.publish, { permissionMode: "plan" })).ok);
  assert.equal(await m.desk.answerPermission(m.now().card!.key, "allow"), false);
  assert.match(said(m.desk), /another permission mode/);
  await m.desk.load("recs");
  const rec = m.now().recs.value!.cards[0]!.rows[0]!;
  assert.ok((await m.desktop.controls.choose(BUTLER_IDS.butler, { permissionMode: "bypassPermissions", confirmed: true })).ok);
  assert.equal(await m.desk.startRecs([rec]), false);
  assert.match(said(m.desk), /permission mode changed/);
  assert.equal(m.posts().filter((r) => !/session\/settings/.test(r.path)).length, 0);
});

test("a row says how a task stands once", async () => {
  const s = await setup(); await s.desk.open();
  for (const t of s.now().board!.tasks) {
    const words = `${LOOK_WORD[lookOf(t)]}. ${lineOf(t)}`.toLowerCase().split(/[.…] ?/).filter(Boolean);
    assert.equal(new Set(words).size, words.length, words.join(" | "));
  }
});

test("the board's card keeps the rules of the chat's own: what can't be allowed there leaves nothing here", async () => {
  const open = async (over: Partial<Card>) => {
    const s = await setup(), d = s.world.desktop(IDS.studio), plain = d.handle;
    // The desktop itself says so, on the board and on the turn alike.
    d.handle = (...a) => { const r = plain(...a), b = r.body as { pending?: Card[] }; return b?.pending?.length ? { ...r, body: { ...b, pending: b.pending.map((c) => ({ ...c, ...over })) } } : r; };
    await s.desk.open();
    const t = s.task(1), run = await s.desktop.run(t.cards[0]!.job_id, 1e9);
    assert.ok(run.ok);
    await s.desk.openCard(t, { ...t.cards[0]!, ...run.value.pending[0]! });
    assert.ok(s.now().card);
    return s;
  };
  for (const [over, why] of [
    [{ cmd: { text: "npm te", digest: "d", complete: false } }, /Only part of this command/], [{ tool_name: "delegate", input: { tasks: [] } }, /starts helpers/],
    [{ tool_name: "Bash", input: {}, summary: "", detail: "" }, /doesn't say/], [{ tool_name: "mcp__shop__authenticate" }, /Signing in/],
  ] as [Partial<Card>, RegExp][]) {
    const s = await open(over);
    assert.equal(await s.desk.answerPermission(s.now().card!.key, "allow"), false);
    assert.match(said(s.desk), why);
    assert.equal(s.posts().length, 0);
    assert.equal(await s.desk.answerPermission(s.now().card!.key, "deny"), true, "a Deny always goes");
    assert.equal(s.posts().length, 1);
  }
  const s = await open({});
  assert.equal(await s.desk.answerPermission(s.now().card!.key, "deny", `use sk-${"a1".repeat(12)}`), false);
  assert.match(said(s.desk), /looks like a key/);
  assert.equal(s.posts().length, 0);
});

test("a teammate's chat has no board here, whatever its row says", () => {
  for (const level of ["admin", "work", "run"] as const) assert.equal(butlerAccess({ origin: "team:kim" }, DEVICE, rights({ level })).read, false);
});

test("what this phone may no longer see goes from memory, and nothing is shown before it is proven again", async () => {
  const s = await setup();
  await s.desk.open();
  for (const p of ["updates", "followups", "overlap"] as const) await s.desk.load(p);
  await s.desk.openCard(s.task(1), s.task(1).cards[0]!);
  s.world.desktop(IDS.studio).setLevel("work");
  await s.desk.load("updates");
  assert.deepEqual([!!s.now().board, s.now().board!.followups, s.now().followups.value, s.now().overlap.value, s.now().card, !!s.now().updates.value], [true, null, undefined, undefined, null, true]);
  const asked = s.world.traffic.length;
  s.world.desktop(IDS.studio).setLevel("run");
  await s.desk.load("updates");
  assert.deepEqual([s.now().board, s.now().updates.value, s.now().problem?.kind], [null, undefined, "access"]);
  assert.deepEqual(s.world.traffic.slice(asked).map((r) => r.path), ["/node/info"]);
  s.world.desktop(IDS.studio).setLevel("admin");
  await s.desk.open();
  assert.ok(s.now().board);
  s.desk.suspend();
  assert.deepEqual([s.now().board, s.now().access.read, s.now().link], [null, false, "away"]);
  const back = s.desk.open();
  assert.equal(s.now().board, null);
  await back;
  s.world.desktop(IDS.studio).experimental = false;
  assert.equal(await s.desk.setTask(s.task(3), "done"), false);
  assert.deepEqual([s.now().board, s.posts().length], [null, 0]);
});

test("every Butler in the list is found at work, a former one is only read, and an unpin is only that", async () => {
  const s = await setup();
  s.studio.seed.pinned = false;
  const list = await s.desktop.chats();
  assert.ok(list.ok);
  assert.deepEqual(butlersIn(list.value.sessions).map((b) => b.id), [BUTLER_IDS.butler]);
  assert.deepEqual(butlerOf(list.value.sessions.find((c) => c.id === BUTLER_IDS.publish)!), { chatId: BUTLER_IDS.butler, seq: 1 });
  s.studio.seed.pinned = true;
  await s.desk.open();
  const tasks = JSON.stringify(s.now().board!.tasks);
  s.world.lose("reply", to("butler/pin"));
  assert.equal(await s.desk.setPinned(false), false);
  assert.match(said(s.desk), /isn't known.*isn't pinned now/);
  assert.equal(JSON.stringify(s.now().board!.tasks), tasks);
  assert.deepEqual(s.posts().map((r) => [r.path, r.body]), [["/node/api/butler/pin", { session_id: BUTLER_IDS.butler, on: false }]]);
  s.studio.steppedDown = true;
  await s.desk.open();
  assert.deepEqual([!!s.now().board, s.now().access.act], [true, false]);
  assert.equal(await s.desk.setTask(s.task(3), "done"), false);
});

test("a lost answer is looked up, never sent again", async () => {
  for (const what of ["reply", "request"] as const) {
    const s = await setup();
    await s.desk.open();
    await s.desk.openCard(s.task(1), s.task(1).cards[0]!);
    s.world.lose(what, respond);
    assert.equal(await s.desk.answerPermission(s.now().card!.key, "allow"), false);
    assert.equal(s.posts().length, 1);
    assert.match(said(s.desk), what === "reply" ? /isn't known.*shows that it was answered/ : /isn't known.*still lists it as waiting.*may yet arrive/);
    assert.equal(s.now().card, null);
    await s.desk.openCard(s.task(1), s.task(1).cards[0] ?? { request_id: "req-1", kind: "permission", job_id: "0".repeat(32) });
    assert.equal(!!s.now().card, what === "request");
    assert.equal(s.posts().length, 1);
  }
});

test("a switch to Bypass settles the open card, before the tap or while it travels", async () => {
  const bypass = { permissionMode: "bypassPermissions", confirmed: true };
  const s = await setup();
  await s.desk.open();
  await s.desk.openCard(s.task(1), s.task(1).cards[0]!);
  assert.ok((await s.desktop.controls.choose(BUTLER_IDS.publish, bypass)).ok);
  s.clock.step(400); // the agent takes the switch a moment after the desktop said ok
  assert.equal(await s.desk.answerPermission(s.now().card!.key, "deny"), false);
  assert.equal(s.posts().filter(respond).length, 0);
  assert.equal(s.now().card, null);

  const r = await setup();
  await r.desk.open();
  await r.desk.openCard(r.task(1), r.task(1).cards[0]!);
  const plain = r.world.link.request.bind(r.world.link);
  r.world.link.request = async (q) => {
    if (respond(q)) { await plain({ nodeId: q.nodeId, method: "POST", path: "/node/api/session/settings", body: { session_id: BUTLER_IDS.publish, permission_mode: "bypassPermissions", pick: "permission_mode" } }); r.clock.step(400); }
    return plain(q);
  };
  assert.equal(await r.desk.answerPermission(r.now().card!.key, "deny"), false);
  assert.match(said(r.desk), /^Studio didn't confirm this.*isn't known whether it counted.*was answered. It doesn't say by whom/);
  assert.equal(r.posts().filter(respond).length, 1);
});

test("a changed task isn't acted on, and a lost change is read back", async () => {
  const s = await setup();
  await s.desk.open();
  const seen = s.task(3);
  s.clock.step(1000);
  s.studio.change(3, { title: "Read the new notes" });
  assert.equal(await s.desk.setTask(seen, "cancelled"), false);
  assert.equal(s.posts().length, 0);
  assert.match(said(s.desk), /nothing was sent/);
  s.world.lose("reply", to("butler/attempt"));
  assert.equal(await s.desk.setTask(s.task(3), "cancelled"), false);
  assert.match(said(s.desk), /isn't known.*shows #3 as cancelled/);
  assert.equal(s.posts().length, 1);
  assert.equal(await s.desk.setTask(s.task(6), "queued"), true);
  assert.equal(s.task(6).state, "queued");
});

test("access taken away between the read and the tap", async () => {
  const s = await setup();
  await s.desk.open();
  await s.desk.openCard(s.task(1), s.task(1).cards[0]!);
  s.world.desktop(IDS.studio).setLevel("work");
  assert.equal(await s.desk.answerPermission(s.now().card!.key, "allow"), false);
  assert.equal(s.now().access.act, false);
  s.world.impostors.add(IDS.studio);
  await s.desk.open();
  assert.equal(s.now().problem?.kind, "wrong_machine");
  assert.equal(s.posts().length, 0);
});

test("leaving the app drops the card and what hadn't left, and says what may have", async () => {
  const early = await setup();
  await early.desk.open();
  await early.desk.openCard(early.task(1), early.task(1).cards[0]!);
  const { key } = early.now().card!, tap = early.desk.answerPermission(key, "allow");
  early.desk.suspend();
  assert.equal(await tap, false);
  assert.equal(early.posts().length, 0);
  await early.desk.open();
  assert.match(said(early.desk), /Nothing was sent/);
  assert.equal(early.now().card, null);
  assert.equal(await early.desk.answerPermission(key, "allow"), false);

  const late = await setup();
  await late.desk.open();
  // Suspended at the very moment the write is on the wire.
  const plain = late.world.link.request.bind(late.world.link);
  late.world.link.request = async (r) => { const got = plain(r); if (r.method === "POST") late.desk.suspend(); return got; };
  assert.equal(await late.desk.setTask(late.task(3), "done"), false);
  await late.desk.open();
  assert.match(said(late.desk), /isn't known whether it arrived/);
  assert.equal(late.task(3).state, "done");
  assert.equal(late.posts().length, 1);
});

test("a desktop that went quiet is read again by itself, and nothing is sent", async () => {
  const s = await setup();
  let tick = () => {};
  const clock = { now: s.clock.now, sleep: () => new Promise<void>((done) => { tick = done; }) };
  const desk = createButlerDesk({ desktop: s.desktop, butler: s.butler, deviceId: DEVICE, clock, chatId: BUTLER_IDS.butler });
  const step = async () => { s.clock.step(4000); tick(); await new Promise((done) => setTimeout(done, 5)); };
  await desk.open();
  const stop = desk.watch(4000);
  s.world.down.add("lan");
  await step();
  assert.deepEqual([desk.getSnapshot().link, desk.getSnapshot().problem?.kind, !!desk.getSnapshot().board], ["offline", "unreachable", true]);
  s.world.down.delete("lan");
  await step();
  assert.equal(desk.getSnapshot().link, "online");
  stop();
  const asked = s.world.traffic.length;
  await step();
  assert.equal(s.world.traffic.length, asked);
  assert.equal(s.posts().length, 0);
});

test("recommendations, follow-ups, updates and Retro: once, and only as they were seen", async () => {
  const s = await setup();
  await s.desk.open();
  await Promise.all((["recs", "followups", "updates", "retro"] as const).map((p) => s.desk.load(p)));
  const [hours, links] = s.now().recs.value!.cards[0]!.rows;
  assert.equal(await s.desk.noteRec(hours!, "Also on Sundays"), true);
  assert.equal(await s.desk.startRecs([hours!]), false, "the note changed it since");
  s.world.lose("reply", to("butler/recs/start"));
  assert.equal(await s.desk.startRecs([links!]), false);
  assert.equal(s.now().recs.value!.cards[0]!.rows[1]!.state, "started");
  assert.equal(s.now().board!.tasks.length, 7);

  const f = s.now().followups.value!.items[0]!;
  assert.equal(await s.desk.resolveFollowUp(f, "Installed it"), true);
  assert.equal(await s.desk.deferFollowUp(f, null), false);
  const u = s.now().updates.value!.items[0]!;
  assert.equal(await s.desk.saveFollowUp(u, "Keep the winter page", "agent"), true);
  assert.equal(await s.desk.markRead([u]), true);
  assert.equal(s.now().updates.value!.items[0]!.read, true);

  const [winter, , card] = s.now().retro.value!.items;
  assert.equal(await s.desk.draftRetro(card!, { state: "answered", picks: [], none: false, reply: "yes" }), false, "a live request is no draft");
  assert.equal(await s.desk.draftRetro(winter!, { state: "answered", picks: [0], none: false, reply: "" }), true);
  assert.equal(await s.desk.draftRetro(winter!, { state: "answered", picks: [1], none: false, reply: "" }), false);
  assert.equal(s.posts().filter((r) => /tell|clear|respond|submit|dismiss|locks/.test(r.path)).length, 0);
});

test("a Butler on another machine: before its first turn, and after, in the mock as in the desktop", async () => {
  const s = await setup();
  s.studio.far = "new";
  await s.desk.open();
  assert.deepEqual([s.now().board!.butler.unstarted, s.now().board!.butler.former, s.now().access.act], [true, false, true]);
  s.studio.far = "a1".repeat(16);
  assert.equal(await s.desk.setPinned(false), true);
  assert.deepEqual([s.now().problem, s.now().elsewhere, s.now().board!.tasks.length], [null, true, 6]);
});

const WORDS: Draft = { say: "Use the staging bucket instead", picks: [] };
/** Task #1's approval on screen, with a reason typed on it. */
async function typed() {
  const s = await setup(), openIt = () => s.desk.openCard(s.task(1), s.task(1).cards[0]!), key = () => s.now().card!.key;
  await s.desk.open();
  await openIt();
  assert.equal(s.desk.draftOf(key()), null);
  s.desk.keepDraft(key(), WORDS);
  return { ...s, openIt, key, answers: () => s.posts().filter(respond) };
}

test("a typed reason is there again after an answer that got lost, for that same request, and nothing leaves by itself", async () => {
  const s = await typed(), first = s.key();
  s.world.lose("request", respond);
  assert.equal(await s.desk.answerPermission(first, "deny", WORDS.say), false);
  assert.equal(s.now().card, null, "the buttons are spent");
  assert.equal(s.desk.draftOf(first), null, "and no card on screen has them");
  await s.openIt();
  assert.notEqual(s.key(), first);
  assert.deepEqual(s.desk.draftOf(s.key()), WORDS);
  assert.match(s.now().card!.note ?? "", /may still arrive/);
  s.desk.keepDraft(first, { say: "from a card that is gone", picks: [] });
  assert.deepEqual(s.desk.draftOf(s.key()), WORDS);
  assert.equal(s.answers().length, 1);
  // The person's own second tap, and with it the words are done.
  assert.equal(await s.desk.answerPermission(s.key(), "deny", WORDS.say), true);
  assert.equal(s.answers().length, 2);
  s.clock.step(5000);
  await s.desk.open();
  await s.openIt();
  assert.deepEqual([s.desk.draftOf(s.key()), s.now().card!.note], [null, undefined], "the next request starts empty");
});

test("typed words outlive a refusal before anything left, and a connection that broke", async () => {
  const s = await typed();
  assert.ok((await s.desktop.controls.choose(BUTLER_IDS.publish, { permissionMode: "plan" })).ok);
  s.clock.step(400);
  assert.equal(await s.desk.answerPermission(s.key(), "deny", WORDS.say), false);
  assert.match(said(s.desk), /another permission mode.*nothing was sent/);
  await s.openIt();
  assert.deepEqual([s.desk.draftOf(s.key()), s.now().card!.note, s.answers().length], [WORDS, undefined, 0]);

  const down = await typed();
  down.world.down.add("lan");
  assert.equal(await down.desk.answerPermission(down.key(), "deny", WORDS.say), false);
  assert.match(said(down.desk), /Nothing was sent/);
  await down.desk.open();
  assert.deepEqual([down.now().link, down.now().card], ["offline", null]);
  down.world.down.delete("lan");
  await down.desk.open();
  await down.openIt();
  assert.deepEqual([down.desk.draftOf(down.key()), down.answers().length], [WORDS, 0]);
});

test("typed words go with everything that isn't that same request any more", async () => {
  const gone: [string, (s: Awaited<ReturnType<typeof typed>>) => Promise<unknown>][] = [
    ["put away", async (s) => { s.desk.closeCard(); }],
    ["left the app", async (s) => { s.desk.suspend(); await s.desk.open(); }],
    ["access lowered and raised", async (s) => {
      s.world.desktop(IDS.studio).setLevel("work"); await s.desk.open();
      assert.deepEqual([s.now().access.answer, s.desk.draftOf("card-1")], [false, null]);
      s.world.desktop(IDS.studio).setLevel("admin"); await s.desk.open();
    }],
    ["another machine at the address", async (s) => {
      s.world.impostors.add(IDS.studio); await s.desk.open(); assert.equal(s.now().problem?.kind, "wrong_machine");
      s.world.impostors.delete(IDS.studio); await s.desk.open();
    }],
    ["answered there, and the same id came back on a newer turn", async (s) => {
      const d = s.world.desktop(IDS.studio), id = s.now().card!.ref.card.request_id;
      d.answerThere(BUTLER_IDS.publish, "deny"); s.clock.step(5000);
      d.answerThere(BUTLER_IDS.publish, "deny"); s.clock.step(5000);
      assert.ok(s.studio.start(1, "approve something else")); s.clock.step(5000);
      await s.desk.open();
      assert.equal(s.task(1).cards[0]!.request_id, id);
    }],
  ];
  for (const [what, act] of gone) {
    const s = await typed();
    await act(s);
    await s.openIt();
    assert.deepEqual([s.desk.draftOf(s.key()), s.answers().length], [null, 0], what);
  }
});

test("a changed request under the same id and turn doesn't get the words of the one before", async () => {
  const s = await typed(), plain = s.world.link.request.bind(s.world.link);
  // Its folder isn't on the board, so only the turn's own card tells the two apart.
  s.world.link.request = async (q) => {
    const got = await plain(q), b = got.body as { pending?: Record<string, unknown>[] } | null;
    return b && Array.isArray(b.pending) ? { ...got, body: { ...b, pending: b.pending.map((c) => ({ ...c, input: { command: "rm -r elsewhere" } })) } } : got;
  };
  assert.equal(await s.desk.answerPermission(s.key(), "deny", WORDS.say), false);
  assert.match(said(s.desk), /request changed, so nothing was sent/);
  await s.openIt();
  assert.deepEqual([s.desk.draftOf(s.key()), s.answers().length], [null, 0]);
  s.world.link.request = plain;
  await s.openIt();
  assert.equal(s.desk.draftOf(s.key()), null, "nor when the first one comes back");
});

test("what was picked and typed on a question is there again after a lost answer, unsent", async () => {
  const s = await setup();
  await s.desk.open();
  const openIt = () => s.desk.openCard(s.task(2), s.task(2).cards[0]!);
  await openIt();
  const q = s.now().card!.ref.card.questions![0]!, draft: Draft = { say: "", picks: [{ labels: [q.options[0]!.label], notes: "but shorter" }] };
  s.desk.keepDraft(s.now().card!.key, draft);
  s.world.lose("request", respond);
  assert.equal(await s.desk.answerQuestion(s.now().card!.key, [{ header: q.header, ...draft.picks[0]! }]), false);
  await openIt();
  assert.deepEqual(s.desk.draftOf(s.now().card!.key), draft);
  await s.desk.openCard(s.task(1), s.task(1).cards[0]!);
  assert.equal(s.desk.draftOf(s.now().card!.key), null, "another task's card has none of it");
  assert.equal(s.posts().filter(respond).length, 1);
});

test("a task's chat is only offered where it is one: here, or as a confirmed copy", async () => {
  const s = await setup(), id = BUTLER_IDS.publish, copy = { id, origin: `mirror:${ELSEWHERE}`, mirror: { node: ELSEWHERE, origin: "dashboard" }, device: null, team: null };
  await s.desk.open();
  assert.equal(taskChat(s.now(), id), "own", "an ordinary Butler's needs no word from the list");
  s.studio.far = "a1".repeat(16);
  await s.desk.open();
  assert.deepEqual([s.now().elsewhere, s.now().runsOn], [true, ELSEWHERE]);
  assert.equal(taskChat(s.now(), id, copy), "copy");
  for (const [what, row] of [["not listed", null], ["not asked for", undefined], ["a chat of this desktop with that id", { id, origin: "dashboard" }], ["another chat's row", { ...copy, id: "x" }],
    ["a copy from a third machine", { ...copy, origin: `mirror:${"77".repeat(16)}`, mirror: { node: "77".repeat(16), origin: "dashboard" } }], ["only half of its marks", { id, origin: copy.origin }], ["marks that disagree", { ...copy, mirror: { node: "77".repeat(16), origin: "dashboard" } }], ["a copy of a teammate's", { ...copy, mirror: { node: ELSEWHERE, origin: "team:x" } }]] as const)
    assert.equal(taskChat(s.now(), id, row), null, what);
  assert.equal(taskChat({ ...s.now(), runsOn: null }, id, copy), null, "its machine isn't known");
});

test("why it can't be done here isn't called missing access unless it is", async () => {
  assert.doesNotMatch(UNSUPPORTED.answerTask, /access/);
  const word = async (level: "work" | "admin", steppedDown = false, far: string | null = null) => {
    const s = await setup();
    s.world.desktop(IDS.studio).setLevel(level); s.studio.steppedDown = steppedDown; s.studio.far = far;
    await s.desk.open();
    return readOnlyWord(s.now(), "Studio");
  };
  assert.match(await word("work"), /raise its access on Studio/);
  assert.match(await word("admin", true), /isn't a Butler any more/);
});

test("a task without a machine of its own runs where its Butler does, which isn't the desktop that passed the board on", async () => {
  const s = await setup();
  s.studio.task(3).node_name = "Attic";
  await s.desk.open();
  const where = () => [1, 3].map((n) => placeOf(s.now(), s.task(n).node_name, "Studio"));
  assert.deepEqual(where(), ["Studio", "Attic"]);
  s.studio.far = "a1".repeat(16);
  await s.desk.open();
  assert.equal(s.task(1).node_name, "", "as the desktop sends it");
  assert.deepEqual(where(), ["the Butler's own machine", "Attic"]);
});

/** The demo's Retro on screen, with its first choice kept from the phone. */
async function reviewed() {
  const s = await setup();
  await s.desk.open();
  await s.desk.load("retro");
  const seen = () => s.now().retro.value!;
  assert.equal(await s.desk.draftRetro(seen().items[0]!, { state: "answered", picks: [0], none: false, reply: "" }), true);
  return { ...s, seen, ends: () => s.posts().filter((r) => /retro\/(send|drop|submit|dismiss)$|respond$/.test(r.path)).map((r) => r.body as Record<string, unknown>) };
}

test("Retro: only the tap on it sends it, with its three names and nothing else", async () => {
  const s = await reviewed(), name = nameOf(s.seen())!;
  assert.equal(await s.desk.sendRetro({ ...s.seen(), items: s.seen().items.slice(1) }), false, "not what is on screen");
  assert.deepEqual(s.ends(), []);
  assert.match(sendWords(s.seen(), "Studio", "default"), /1 answer, 0 marked done or seen, 0 set aside, 2 left open.*can't be taken back/);
  assert.match(sendWords(s.seen(), "Studio", null), /may run commands on Studio without asking/);
  assert.equal(await s.desk.sendRetro(s.seen()), false, "taken in, which is no word of the Butler having it");
  assert.deepEqual(s.ends(), [{ session_id: BUTLER_IDS.butler, ...name }]);
  assert.deepEqual([said(s.desk), s.now().notice!.tone, nameOf(s.seen())], ["Your answers in Retro 3 are saved on Studio. Whether the message reached the Butler isn't said. Look in its chat.", "plain", null]);
  assert.equal(s.task(1).cards.length, 1, "the request in it still waits");
});

test("Retro: a send that never got there may be tapped again, and one cut off by leaving says so", async () => {
  const s = await reviewed();
  s.world.lose("request", to("butler/retro/send"));
  assert.equal(await s.desk.sendRetro(s.seen()), false);
  assert.match(said(s.desk), /isn't known.*still open, as you read it. The first try may yet arrive/);
  assert.equal(s.ends().length, 1, "nothing goes again by itself");
  await s.desk.sendRetro(s.seen());
  assert.match(said(s.desk), /^Your answers in Retro 3 are saved on Studio/);
  assert.equal(s.ends().length, 2);

  const left = await reviewed(), plain = left.world.link.request.bind(left.world.link);
  left.world.link.request = async (r) => { const got = plain(r); if (r.path.endsWith("retro/send")) left.desk.suspend(); return got; };
  assert.equal(await left.desk.sendRetro(left.seen()), false);
  assert.equal(left.now().retro.value, undefined);
  await left.desk.open();
  assert.match(said(left.desk), /isn't known whether it arrived/);

  const other = await reviewed(), seen = other.seen();
  other.world.impostors.add(IDS.studio);
  assert.equal(await other.desk.sendRetro(seen), false);
  assert.deepEqual([other.ends(), other.now().retro.value], [[], undefined]);
});

test("Retro: an answer that changed on the desktop while another was kept is said", async () => {
  const s = await setup();
  await s.desk.open();
  await s.desk.load("retro");
  const plain = s.world.link.request.bind(s.world.link);
  s.world.link.request = async (r) => { const got = await plain(r); if (r.path.endsWith("retro/item")) Object.assign(s.studio.seed.retro.items[1]!, { reply: "Harbor walks", state: "answered" }); return got; };
  assert.equal(await s.desk.draftRetro(s.now().retro.value!.items[0]!, { later: "next" }), true);
  assert.match(said(s.desk), /changed on the desktop while your answer was kept.*look through it/);
});

test("Retro: pictures are named where they are, and ones that can't be counted send nothing", async () => {
  const s = await reviewed(), items = s.studio.seed.retro.items, words = () => sendWords(s.seen(), "Studio", "default");
  assert.doesNotMatch(words(), /picture/);
  assert.equal(pictureWords(s.seen().items[1]!, true), null);
  items[1]!.images = ["/invented/1-a.png"];
  assert.equal(await s.desk.sendRetro(s.seen()), false, "added since it was read");
  assert.ok(words().includes(`1 picture added on the desktop goes along too: 1 on “${items[1]!.title}” (left open). It can only be seen there`), words());
  assert.doesNotMatch(pictureWords(items[1]!, false)!, /go(es)? along/, "over: nothing goes any more");
  for (const images of [undefined, "x", [""], [7]]) {
    items[1]!.images = images as string[];
    await s.desk.load("retro");
    assert.equal(await s.desk.sendRetro(s.seen()), false);
    assert.match(said(s.desk), /can't tell which pictures/);
  }
  assert.deepEqual(s.ends(), []);
  assert.equal(await s.desk.dropRetro(s.seen()), true, "dropping sends none of them");
});

test("Retro: what the desktop says of the pictures has to add up before a send, and what it says went after one", async () => {
  const s = await reviewed(), items = s.studio.seed.retro.items, plain = s.world.link.request.bind(s.world.link);
  items[1]!.images = ["/invented/1-a.png", "/invented/2-b.png"];
  type Body = { retro: Record<string, unknown>; items: Record<string, unknown>[] };
  let twist: ((b: Body) => void) | null = null;
  s.world.link.request = async (r) => { const got = await plain(r); if (r.path.includes("butler/retro?") && twist) { const body = structuredClone(got.body) as Body; twist(body); return { ...got, body }; } return got; };
  const p = { count: 2, limit: 8, ready: true };
  for (const [k, t] of ([(b) => { b.retro.pictures = null; }, (b) => { b.retro.pictures = { ...p, count: 1 }; }, (b) => { b.retro.pictures = { ...p, limit: 0 }; }, (b) => { b.retro.pictures = { ...p, ready: false }; }, (b) => { b.retro.pictures = { ...p, limit: 1 }; },
    (b) => { delete b.items[1]!.pictures; }, (b) => { b.items[1]!.pictures = ["ready"]; }, (b) => { b.items[1]!.pictures = ["ready", "fine"]; }, (b) => { b.items[1]!.pictures = ["ready", "gone"]; }, (b) => { b.items[0]!.pictures = ["ready"]; }] as ((b: Body) => void)[]).entries()) {
    twist = t;
    await s.desk.load("retro");
    assert.equal(await s.desk.sendRetro(s.seen()), false);
    assert.match(said(s.desk), /^Nothing was sent. What the desktop says about the pictures in it doesn't add up/, `case ${k}`);
  }
  assert.deepEqual(s.ends(), []);
  twist = null;
  await s.desk.load("retro");
  const v = s.seen(), id = v.items[1]!.id, whole = { saved: 2, sent: 2, items: { [id]: 2 } }, r = { again: false, told: true, missed: [], outcome: "sent", pictures: whole }, bare = { ...v, items: v.items.map((i) => ({ ...i, images: [], pictures: undefined })) };
  assert.deepEqual([outcomeOf(v, r), lacks(v, r)], ["taken", false]);
  assert.equal(outcomeOf(v, { ...r, told: false, outcome: "uncertain", pictures: { ...whole, sent: null } }), "unsure");
  const part = { ...r, outcome: "incomplete", pictures: { saved: 2, sent: 1, items: { [id]: 1 } } };
  assert.deepEqual([outcomeOf(v, part), lacks(v, part)], ["taken", true]);
  assert.match(receiptWords(v, part, "Studio"), /1 of 2 pictures are in that message. Missing from: “What should the guide be called\?”/);
  for (const odd of [{ ...part, outcome: "sent" }, { ...r, outcome: "incomplete" }, { ...r, outcome: "fine" }, { ...r, outcome: null }, { ...r, told: false }, { ...r, pictures: null }, { ...r, pictures: undefined }, { ...r, outcome: null, pictures: undefined }, { ...r, missed: [id] },
    { ...r, pictures: { ...whole, sent: null } }, { ...r, pictures: { ...whole, saved: 3 } }, { ...r, pictures: { ...whole, items: {} } }, { ...r, pictures: { ...whole, items: { other: 2 } } }, { ...r, pictures: { ...whole, items: { [id]: 3 } } }, { ...r, outcome: "uncertain" }, { ...r, told: false, outcome: "waiting" }, { ...r, told: false, outcome: "not_sent" }]) {
    assert.equal(outcomeOf(v, odd), "mismatch", JSON.stringify(odd));
    assert.match(receiptWords(v, odd, "Studio"), /doesn't match what you read.*isn't known what the Butler got/);
  }
  assert.deepEqual([outcomeOf(bare, { ...r, outcome: null, pictures: undefined }), outcomeOf(bare, r)], ["taken", "mismatch"]);
  // A receipt that contradicts what was read, through the whole way.
  s.world.link.request = async (q) => { const got = await plain(q); return q.path.endsWith("retro/send") ? { ...got, body: { ...(got.body as object), pictures: { ...whole, sent: 1 } } } : got; };
  assert.equal(await s.desk.sendRetro(s.seen()), false);
  assert.deepEqual([s.now().notice!.tone, s.ends().length], ["warn", 1]);
  assert.match(said(s.desk), /doesn't match what you read/);
});

test("Retro: every refusal and receipt says no more than is known", async () => {
  const v = (await reviewed()).seen(), id = v.items[2]!.id, no = (c: Parameters<typeof noWords>[0], did: "sent" | "dropped" = "sent") => noWords(c, v, [id], did, "Studio");
  for (const c of ["changed", "cards", "undecided", "nothing", "dismissed", "far", "pictures", "picture_limit"] as const) assert.match(no(c), /^Nothing was sent\./, c);
  assert.match(no("cards"), /“Task #1 waits for your OK”/);
  assert.match(no("submitted"), /submitted already, with other answers/);
  assert.doesNotMatch(no("sending") + no("unfinished") + no("unknown"), /Nothing was/);
  assert.match(no("unfinished"), /may have gone out.*isn't sent again/);
  assert.match(no("unknown", "dropped"), /isn't known whether the Retro was dropped/);
  assert.match(receiptWords(v, { again: true, told: true, missed: [id], outcome: null }, "Studio"), /Your answer to 1 request didn't go through: “Task #1 waits for your OK”. Whether it still waits is on the task.*nothing went twice/);
});

test("Retro: an answer that may have arrived is told apart from one that didn't, and a list that doesn't add up proves nothing", async () => {
  const s = await reviewed(), v0 = s.seen(), ask = v0.items[2]!, other = { ...ask, id: "ask-2", title: "May it publish?" }, v = { ...v0, items: [...v0.items, other] }, plain = v0.items[0]!.id;
  const r = { again: false, told: true, missed: [ask.id], unsure: [ask.id], outcome: null }, say = (x: object) => receiptWords(v, { ...r, ...x }, "Studio");
  assert.deepEqual([outcomeOf(v, r), lacks(v, r)], ["taken", true]);
  assert.match(say({}), /Your answer to 1 request may have arrived, or not: “Task #1 waits for your OK”. Look at the task before you answer again. Nothing is sent again by itself/);
  assert.doesNotMatch(say({}), /didn't go through|May it publish/);
  // One of each, by its own name, in any order.
  assert.match(say({ missed: [other.id, ask.id] }), /Your answer to 1 request didn't go through: “May it publish\?”\. Whether it still waits is on the task. Your answer to 1 request may have arrived, or not: “Task #1 waits for your OK”/);
  assert.match(say({ missed: [ask.id, other.id], unsure: [other.id, ask.id] }), /Your answers to 2 requests may have arrived/);
  assert.match(say({ again: true }), /may have arrived.*nothing went twice/);
  // Nothing unsure, or a desktop that doesn't say: as before.
  for (const unsure of [[], undefined]) { assert.ok(lacks(v, { ...r, unsure })); assert.match(say({ unsure }), /1 request didn't go through: “Task #1/); assert.doesNotMatch(say({ unsure }), /already|answered/); assert.doesNotMatch(say({ unsure }), /may have arrived/); }
  assert.ok(!lacks(v, { ...r, missed: [], unsure: [] }));
  // The message isn't sure either: both are said.
  assert.equal(outcomeOf(v, { ...r, told: false }), "unsure"); assert.match(say({ told: false }), /isn't known whether the message reached the Butler.*may have arrived, or not: “Task #1/);
  for (const odd of [{ unsure: null }, { missed: [] }, { unsure: [other.id] }, { unsure: [ask.id, ask.id] }, { missed: [ask.id, ask.id] }, { missed: ["gone"], unsure: [] }, { missed: [plain], unsure: [] }]) {
    assert.equal(outcomeOf(v, { ...r, ...odd }), "mismatch", JSON.stringify(odd));
    assert.match(say(odd), /isn't known what the Butler got, or whether a task got your answer. Look in its chat and at the tasks. Nothing is sent again/); assert.doesNotMatch(say(odd), /gone|“/);
  }
});

test("Retro: the receipt's unsure list as it comes, one that can't be read, and one send whatever it says", async () => {
  for (const [list, words] of [[undefined, null], [[], null], ["x", /isn't known what the Butler got/], [[1], /isn't known what the Butler got/], [["elsewhere"], /isn't known what the Butler got/]] as const) {
    const s = await reviewed(), real = s.world.link.request.bind(s.world.link);
    s.world.link.request = async (q) => { const got = await real(q); return q.path.endsWith("retro/send") && list !== undefined ? { ...got, body: { ...(got.body as object), unsure: list } } : got; };
    s.studio.delivery = { state: "delivered", why: "" };
    const seen = s.seen(), ok = await s.desk.sendRetro(seen);
    assert.equal(ok, words === null, JSON.stringify(list));
    if (words) { assert.match(said(s.desk), words); assert.equal(s.now().notice!.tone, "warn"); }
    assert.equal(await s.desk.sendRetro(seen), false);
    assert.equal(s.ends().length, 1);
  }
});

test("Retro, delivery: only one that adds up and says delivered counts, and what can't be read is said as not known", async () => {
  const mock = (s: Awaited<ReturnType<typeof reviewed>>, d: unknown) => { s.studio.delivery = d; };
  for (const [d, ok, tone, word, words] of [
    [{ state: "waiting", why: "" }, false, "plain", "waiting to go to the Butler", /waits in its queue and hasn't gone yet/],
    [{ state: "starting", why: "" }, false, "plain", "on its way to the Butler", /has started. Whether the message got there isn't known yet/],
    [{ state: "delivered", why: "" }, true, "plain", "handed to the Butler", /reports that the message was handed to the Butler. That doesn't say that it has read it/],
    [{ state: "failed", why: "Not sent: the\u202e folder\nis gone." }, false, "warn", "saved, but not sent", /won't by itself. Not sent: the folder is gone\./],
    [{ state: "failed", why: "" }, false, "warn", "saved, but not sent", /doesn't say why/],
    [{ state: "unsure", why: "x" }, false, "warn", "saved, not known to have arrived", /isn't known whether the message reached the Butler/],
    ...[null, "delivered", [], { state: "read", why: "" }, { state: "delivered" }, { why: "" }].map((x) => [x, false, "warn", "saved, not known to have arrived", /isn't known whether the message reached the Butler/] as const),
  ] as const) {
    const s = await reviewed();
    mock(s, d);
    assert.equal(await s.desk.sendRetro(s.seen()), ok, JSON.stringify(d));
    assert.match(said(s.desk), words); assert.match(said(s.desk), /^Your answers in Retro 3 are saved on Studio/);
    assert.deepEqual([s.now().notice!.tone, submittedWords(s.seen())!.word, s.ends().length], [tone, word, 1], JSON.stringify(d));
    assert.match(submittedWords(s.seen())!.text, words);
  }
  const s = await reviewed(), v = s.seen(), r = { again: false, told: true, missed: [], outcome: "sent", pictures: { saved: 0, sent: 0, items: {} } }, off = { ...r, told: false };
  const at = (state: "waiting" | "failed" | "starting" | "delivered" | "unsure") => ({ delivery: { state, why: "" } });
  assert.deepEqual([{ ...off, outcome: "waiting", ...at("waiting") }, { ...off, outcome: "not_sent", ...at("failed") }, { ...r, ...at("starting") }, { ...r, ...at("unsure") },
    { ...off, outcome: "uncertain", pictures: { ...r.pictures, sent: null }, ...at("starting") }].map((x) => outcomeOf(v, x)), ["waiting", "failed", "starting", "unsure", "starting"], "what was stored of `told` is overruled");
  for (const odd of [{ ...r, ...at("waiting") }, { ...off, outcome: "sent", ...at("waiting") }, { ...off, outcome: "waiting", ...at("failed") }, { ...off, outcome: "waiting", ...at("delivered") }, { ...r, outcome: "fine", ...at("delivered") }, { ...r, outcome: null, pictures: undefined, ...at("delivered") }]) assert.equal(outcomeOf(v, odd), "mismatch", JSON.stringify(odd));
  // A card that got no answer from this is still one when the message is there, and is no success.
  assert.ok(lacks(v, { ...r, outcome: "incomplete", missed: [v.items[2]!.id], ...at("delivered") }));
});

test("Retro, delivery: it is followed by the sent Retro's own id with reads alone, a late older read changes nothing, and what is left out proves nothing", async () => {
  const s = await reviewed(), id = s.seen().retro!.id, reads: string[] = [], plain = s.world.link.request.bind(s.world.link);
  let tick = () => {}, held: (() => void) | null = null, hold = false;
  s.world.link.request = async (r) => { const got = await plain(r); if (r.path.includes("butler/retro?")) { reads.push(r.path); if (hold) { hold = false; await new Promise<void>((done) => { held = done; }); } } return got; };
  const desk = createButlerDesk({ desktop: s.desktop, butler: s.butler, deviceId: DEVICE, clock: { now: s.clock.now, sleep: () => new Promise<void>((done) => { tick = done; }) }, chatId: BUTLER_IDS.butler });
  const step = async () => { s.clock.step(4000); tick(); await new Promise((done) => setTimeout(done, 10)); }, now = () => desk.getSnapshot(), word = () => submittedWords(now().retro.value!)!.word;
  const set = (state: string, why = "") => { s.studio.delivery = { state, why }; };
  await desk.open(); await desk.load("retro");
  set("waiting");
  assert.equal(await desk.sendRetro(now().retro.value!), false);
  const stop = desk.watch(4000);
  set("starting"); await step();
  assert.equal(word(), "on its way to the Butler"); assert.match(said(desk), /has started/);
  assert.ok(reads.at(-1)!.endsWith(`&retro=${id}`), reads.at(-1));
  // Read while it was starting, and back only after a newer read said that it failed.
  hold = true;
  const late = desk.load("retro");
  await new Promise((done) => setTimeout(done, 5));
  set("failed", "Not sent: another folder now."); await step();
  assert.equal(word(), "saved, but not sent");
  held!(); await late;
  assert.deepEqual([word(), now().retro.loading, now().notice!.tone], ["saved, but not sent", false, "warn"]);
  assert.match(said(desk), /another folder now/);
  // Sent anew at the desktop, while the next Retro is open there: the page has the new one, the notice still tells of this one.
  set("waiting");
  await s.butler.startRetro(BUTLER_IDS.butler, "open");
  await desk.load("retro");
  assert.notEqual(now().retro.value!.retro!.id, id); assert.match(said(desk), /another folder now/, "the next one says nothing of this one");
  await step();
  assert.match(said(desk), /^Your answers in Retro 3.*waits in its queue/); assert.notEqual(now().retro.value!.retro!.id, id);
  // It stops saying: what it said last isn't kept as the truth.
  s.studio.delivery = undefined; await step();
  assert.match(said(desk), /Whether the message reached the Butler isn't said/);
  set("delivered"); await step();
  assert.match(said(desk), /was handed to the Butler. That doesn't say that it has read it/);
  const n = reads.length; await step();
  assert.equal(reads.length, n, "nothing more to wait for");
  assert.equal(s.posts().filter((p) => p.path.endsWith("retro/send")).length, 1);
  // Closed by the person: it doesn't come back.
  desk.dismissNotice(); set("failed"); await step();
  assert.equal(now().notice, null);
  stop();
});

test("Retro, delivery: refused for its place keeps every draft, and an over Retro's items aren't drafts", async () => {
  const s = await reviewed(), v = s.seen(), before = JSON.stringify(v.items), plain = s.world.link.request.bind(s.world.link), day = () => "Monday";
  s.world.link.request = async (r) => (r.path.endsWith("retro/send") ? { status: 409, body: { error: "Nothing was sent: the folder the Butler works in is gone.", code: "place" } } : plain(r));
  assert.equal(await s.desk.sendRetro(v), false);
  assert.equal(said(s.desk), "Nothing was sent. Studio says: the folder the Butler works in is gone. Your answers stay drafts. It is still open.");
  assert.deepEqual([JSON.stringify(s.seen().items), s.seen().retro!.state, nameOf(s.seen())], [before, "ready", nameOf(v)]);
  assert.match(noWords("place", v, [], "sent", "Studio"), /^Nothing was sent. Studio can't make sure where the Butler works. Your answers stay drafts/);
  const as = (state: "ready" | "submitted" | "dismissed", i = v.items[0]!) => itemWord(i, { ...v, retro: { ...v.retro!, state } }, day);
  assert.deepEqual([as("ready"), as("submitted"), as("dismissed"), as("submitted", v.items[1]!)], ["Answer kept as a draft", "Answered in this Retro", "Answer not sent", null]);
  assert.equal(as("submitted", { ...v.items[2]!, state: "answered" }), "Answered in this Retro. Its task shows what came of that");
});

/** A desk whose polls are the test's own steps. `hold`: the next answer to such a read is kept until `go` is called. */
async function stepped(s: Pick<Awaited<ReturnType<typeof setup>>, "world" | "desktop" | "butler" | "clock" | "studio">) {
  let tick = () => {}, held: { path: RegExp; got?: () => void } | null = null;
  const plain = s.world.link.request.bind(s.world.link), pause = () => new Promise((done) => setTimeout(done, 10));
  s.world.link.request = async (r) => { const got = await plain(r), h = held; if (h && !h.got && r.method === "GET" && h.path.test(r.path)) await new Promise<void>((done) => { h.got = done; }); return got; };
  const desk = createButlerDesk({ desktop: s.desktop, butler: s.butler, deviceId: DEVICE, clock: { now: s.clock.now, sleep: () => new Promise<void>((done) => { tick = done; }) }, chatId: BUTLER_IDS.butler });
  await desk.open(); await desk.load("retro");
  const stop = desk.watch(4000), now = () => desk.getSnapshot(), retro = () => now().retro.value!;
  return { desk, now, retro, stop, pause, id: retro().retro!.id, set: (state: string, why = "") => { s.studio.delivery = { state, why }; },
    step: async () => { s.clock.step(4000); tick(); await pause(); },
    hold(path: RegExp) { const h: { path: RegExp; got?: () => void } = { path }; held = h; return () => { held = null; h.got!(); }; },
    /** The words under the Retro's name are the ones in the notice. */
    agree(word: string) { const w = submittedWords(retro())!; assert.equal(w.word, word); assert.ok(said(desk).includes(w.text), said(desk)); assert.match(said(desk), /^No answer came back. It isn't known whether this arrived: sending Retro 3\. /); assert.equal(now().notice!.tone, "warn"); },
    lose: async (what: "reply" | "request" = "reply") => { s.world.lose(what, to("butler/retro/send")); assert.equal(await desk.sendRetro(retro()), false); } };
}

test("Retro, lost: the notice goes on with the Retro, to handed over or a late failure, and an older read that comes late moves neither", async () => {
  for (const [state, why, word] of [["delivered", "", "handed to the Butler"], ["failed", "Not sent: another folder now.", "saved, but not sent"], ["unsure", "", "saved, not known to have arrived"]] as const) {
    const s = await reviewed(), k = await stepped(s);
    k.set("starting");
    await k.lose(); k.agree("on its way to the Butler");
    const go = k.hold(/butler\/retro\?/), late = k.desk.load("retro");
    await k.pause();
    k.set(state, why); await k.step(); k.agree(word);
    go(); await late; k.agree(word); assert.doesNotMatch(said(k.desk), /has started/);
    // Sent anew at the desktop after it failed: still the same Retro, and still followed.
    if (state === "failed") { k.set("waiting"); await k.step(); k.agree("waiting to go to the Butler"); }
    assert.equal(s.ends().length, 1); k.stop();
  }
});

test("Retro, lost: a newer read that is there before the board is, counts for both", async () => {
  const s = await reviewed(), k = await stepped(s);
  k.set("starting");
  s.world.lose("reply", to("butler/retro/send"));
  const plain = s.world.link.request.bind(s.world.link);
  let go = () => {};
  s.world.link.request = async (r) => { if (r.path.endsWith("retro/send")) go = k.hold(/butler\?/); return plain(r); };
  const tap = k.desk.sendRetro(k.retro());
  await k.pause(); await k.pause(); assert.equal(s.ends().length, 1); assert.equal(submittedWords(k.retro())!.word, "on its way to the Butler");
  k.set("delivered"); await k.desk.load("retro");
  go(); assert.equal(await tap, false);
  k.agree("handed to the Butler"); assert.equal(s.ends().length, 1); k.stop();
});

test("Retro, lost: a next Retro on the page says nothing of it, and what isn't said any more isn't kept", async () => {
  const s = await reviewed(), k = await stepped(s);
  k.set("starting"); await k.lose();
  await s.butler.startRetro(BUTLER_IDS.butler, "open"); await k.desk.load("retro");
  assert.notEqual(k.retro().retro!.id, k.id); assert.match(said(k.desk), /sending Retro 3.*has started/);
  k.set("delivered"); await k.step();
  assert.notEqual(k.retro().retro!.id, k.id); assert.match(said(k.desk), /sending Retro 3.*was handed to the Butler/);
  k.stop();
  const o = await reviewed(), j = await stepped(o);
  j.set("starting"); await j.lose();
  o.studio.delivery = undefined; await j.step(); j.agree("submitted"); assert.match(said(j.desk), /isn't said/);
  j.desk.dismissNotice(); j.set("delivered"); await j.step();
  assert.equal(j.now().notice, null, "closed by the person"); j.stop();
});

test("Retro, lost: still open, it is followed once it shows as submitted, and one that couldn't be read is once it can", async () => {
  const s = await reviewed(), k = await stepped(s), name = nameOf(k.retro())!;
  await k.lose("request");
  assert.match(said(k.desk), /still open, as you read it. The first try may yet arrive/);
  k.set("starting"); assert.ok((await s.butler.sendRetro(BUTLER_IDS.butler, name)).ok, "the first try, late");
  await k.desk.load("retro"); k.agree("on its way to the Butler"); assert.doesNotMatch(said(k.desk), /still open/);
  k.set("delivered"); await k.step(); k.agree("handed to the Butler"); k.stop();

  const o = await reviewed(), j = await stepped(o), plain = o.world.link.request.bind(o.world.link);
  let shut = false;
  o.world.link.request = async (r) => { if (r.path.endsWith("retro/send")) shut = true; return shut && r.path.includes("butler/retro?") ? { status: 500, body: { error: "x" } } : plain(r); };
  j.set("starting"); await j.lose();
  assert.match(said(j.desk), /How it stands couldn't be read now\.$/);
  shut = false; j.set("delivered"); await j.step(); j.agree("handed to the Butler"); assert.doesNotMatch(said(j.desk), /couldn't be read/);
  assert.equal(o.ends().length, 1); j.stop();
});

test("Retro, lost: a lower role is told as much on both, and with the access all that was read goes, but not that it isn't known", async () => {
  const s = await reviewed(), k = await stepped(s);
  k.set("failed", "Not sent: the folder harbor-secret is gone."); await k.lose(); k.agree("saved, but not sent"); assert.match(said(k.desk), /harbor-secret/);
  s.world.desktop(IDS.studio).setLevel("work"); await k.step();
  k.agree("submitted"); assert.doesNotMatch(JSON.stringify(k.now()), /harbor-secret/);
  s.world.desktop(IDS.studio).setLevel("admin"); k.set("failed", "Not sent: the folder harbor-secret is gone."); await k.desk.load("retro"); k.agree("saved, but not sent");
  s.world.desktop(IDS.studio).setLevel("run"); await k.step();
  assert.deepEqual([k.now().retro.value, said(k.desk)], [undefined, "No answer came back. It isn't known whether this arrived: sending Retro 3."]);
  assert.equal(s.ends().length, 1); k.stop();
  // It goes while the phone looks how the Retro stands, whose own read still came through.
  for (const lost of [true, false]) {
    const o = await reviewed(), j = await stepped(o), plain = o.world.link.request.bind(o.world.link);
    let sent = 0;
    j.set("failed", "Not sent: the folder harbor-secret is gone.");
    o.world.link.request = async (r) => { if (r.path.endsWith("retro/send")) { sent++; const got = await plain(r); return lost ? { status: 500, body: { error: "x" } } : got; } if (sent && r.path.includes("butler?")) { await j.pause(); return { status: 404, body: { error: "not found" } }; } return plain(r); };
    assert.equal(await j.desk.sendRetro(j.retro()), false);
    assert.deepEqual([j.now().retro.value, j.now().notice!.tone, sent], [undefined, "warn", 1]);
    assert.match(said(j.desk), lost ? /^No answer came back.*How it stands couldn't be read now\.$/ : /took it: sending Retro 3. This phone can't read/); assert.doesNotMatch(JSON.stringify(j.now()), /harbor-secret/); j.stop();
  }
});

test("Retro, lost: pictures it may have left out are still said, and so is what a receipt missed, however far the message got", async () => {
  const s = await reviewed();
  s.studio.seed.retro.items[1]!.images = ["/invented/1-a.png", "/invented/1-b.png"];
  const k = await stepped(s), left = /Whether all 2 pictures in it went along isn't said\./;
  k.set("starting"); await k.lose(); k.agree("on its way to the Butler"); assert.match(said(k.desk), left);
  k.set("delivered"); await k.step(); k.agree("handed to the Butler"); assert.match(said(k.desk), left); k.stop();

  const o = await reviewed(), j = await stepped(o), plain = o.world.link.request.bind(o.world.link), ask = j.retro().items[2]!;
  o.world.link.request = async (r) => { const got = await plain(r); return r.path.endsWith("retro/send") ? { ...got, body: { ...(got.body as object), missed: [ask.id], unsure: [ask.id], outcome: "incomplete" } } : got; };
  j.set("starting"); assert.equal(await j.desk.sendRetro(j.retro()), false);
  const maybe = /may have arrived, or not: “Task #1 waits for your OK”/;
  assert.match(said(j.desk), /has started/); assert.match(said(j.desk), maybe);
  j.set("delivered"); await j.step();
  assert.match(said(j.desk), /was handed to the Butler/); assert.match(said(j.desk), maybe); assert.equal(j.now().notice!.tone, "warn"); assert.doesNotMatch(said(j.desk), /has started/); j.stop();
});

test("Retro, lost: one refused because it had gone from elsewhere is followed too", async () => {
  const s = await reviewed(), k = await stepped(s), name = nameOf(k.retro())!, plain = s.world.link.request.bind(s.world.link);
  k.set("starting");
  s.world.link.request = async (r) => { if (r.path.endsWith("retro/send")) { await plain({ ...r, body: { session_id: BUTLER_IDS.butler, ...name } }); return { status: 409, body: { error: "already submitted", code: "submitted" } }; } return plain(r); };
  assert.equal(await k.desk.sendRetro(k.retro()), false);
  assert.match(said(k.desk), /had been submitted already, with other answers.*has started/);
  k.set("delivered"); await k.step();
  assert.match(said(k.desk), /had been submitted already, with other answers.*was handed to the Butler/); assert.doesNotMatch(said(k.desk), /has started/); k.stop();
});

const acts = (s: Awaited<ReturnType<typeof setup>>) => s.posts().filter((r) => /butler\/(attempt|task)$/.test(r.path)).map((r) => [r.path.replace("/node/api/", ""), r.body]);

test("Attempt: a tap names the one that was on screen, and one started since is left alone however alike it looks", async () => {
  for (const to of ["cancelled", "done", "queued"] as const) {
    const s = await setup(), seq = to === "queued" ? 6 : 4;
    await s.desk.open();
    const seen = s.task(seq), body = { session_id: BUTLER_IDS.butler, task: seen.id, attempt: seen.attempt, state: to };
    assert.ok(seen.attempt); if (to !== "queued") assert.equal(seen.session, null);
    s.again(seq);
    await s.desk.open();
    const next = s.task(seq);
    assert.deepEqual({ ...next, attempt: seen.attempt }, seen, "nothing else tells them apart");
    assert.equal(await s.desk.setTask(seen, to), false);
    assert.match(said(s.desk), /^#\d was set to work again since you read it, so nothing was sent\. Check the task again\.$/);
    assert.deepEqual(acts(s), []);
    // Started again after the phone's last look: the desktop says so, and it isn't tried on the new one.
    const t = await setup(), was = (await t.desk.open(), t.task(seq)), plain = t.world.link.request.bind(t.world.link);
    t.world.link.request = async (r) => { if (r.path.endsWith("butler/attempt")) t.again(seq); return plain(r); };
    assert.equal(await t.desk.setTask(was, to), false);
    assert.match(said(t.desk), /^Nothing was changed: it isn't what you saw any more.*was set to work again since you read it, and the board shows it as \w+ now\..*Check the task again\.$/); assert.doesNotMatch(said(t.desk), /yet arrive|isn't known/);
    assert.deepEqual(acts(t), [["butler/attempt", { ...body, attempt: was.attempt }]]);
    assert.deepEqual([t.task(seq).state, t.task(seq).attempt !== was.attempt], [was.state, true]);
  }
});

test("Attempt: a board that names none, or not as text, has nothing done to its tasks and keeps the rest", async () => {
  const s = await setup({ older: true });
  await s.desk.open();
  assert.equal(s.task(3).attempt, "");
  for (const [seq, to] of [[3, "cancelled"], [3, "done"], [6, "queued"]] as const) { assert.equal(await s.desk.setTask(s.task(seq), to), false); assert.equal(said(s.desk), `Nothing was sent. ${UNSUPPORTED.attempt}`); }
  assert.deepEqual(acts(s), []);
  assert.equal(await s.desk.setPinned(false), true, "other controls stay");
  const o = await setup(), plain = o.world.link.request.bind(o.world.link);
  await o.desk.open();
  const seen = o.task(3);
  for (const attempt of [undefined, null, 7, "", {}, ["x"]]) {
    // Gone from the board between the tap's read and the one before.
    o.world.link.request = async (r) => { const got = await plain(r); if (!r.path.includes("api/butler?")) return got; const b = structuredClone(got.body) as { tasks: Record<string, unknown>[] }; for (const t of b.tasks) t["attempt"] = attempt; return { ...got, body: b }; };
    assert.equal(await o.desk.setTask(seen, "cancelled"), false); assert.match(said(o.desk), /doesn't say which attempt/);
    assert.equal(o.task(3).attempt, "", JSON.stringify(attempt));
    assert.equal((await o.butler.setTask(BUTLER_IDS.butler, seen.id, attempt as string, "cancelled")).ok, false, JSON.stringify(attempt));
    o.world.link.request = plain; await o.desk.open();
  }
  assert.deepEqual(acts(o).filter(([, b]) => typeof (b as { attempt: unknown }).attempt !== "string" || !(b as { attempt: string }).attempt), []);
});

test("Attempt: the same one may begin under a cancel, and anything else that moved is said as what it is", async () => {
  const s = await setup();
  await s.desk.open();
  const seen = s.task(4);
  s.studio.change(4, { state: "running" });
  assert.equal(await s.desk.setTask(seen, "done"), false);
  assert.match(said(s.desk), /^#4 is still the same attempt, but it went on since you read it, so nothing was sent/);
  assert.equal(await s.desk.setTask(seen, "cancelled"), true, said(s.desk));
  assert.equal(said(s.desk), "#4 cancelled.");
  assert.equal(await s.desk.setTask(seen, "cancelled"), false);
  assert.equal(said(s.desk), "#4 is cancelled now, so nothing was sent.");
  assert.equal(await s.desk.setTask(seen, "done"), false, "a late one could let go what waits for it");
  const old = s.task(6), first = old.attempt;
  assert.deepEqual(await Promise.all([s.desk.setTask(old, "queued"), s.desk.setTask(old, "queued")]), [true, false]);
  assert.equal(said(s.desk), "#6 queued to run again."); assert.notEqual(s.task(6).attempt, first);
  assert.equal(await s.desk.setTask(old, "queued"), false);
  assert.equal(acts(s).length, 2);
});

test("Attempt: each answer says whether something was changed, once, and never by the older route", async () => {
  type Say = { status: number; body: unknown };
  const cases: [Say, RegExp, boolean?][] = [
    [{ status: 409, body: { error: "Task #3 is done now", stale: true } }, /^Nothing was changed/], [{ status: 409, body: { error: "no" } }, /^Nothing was changed/], [{ status: 409, body: null }, /^Nothing was changed/],
    [{ status: 401, body: { error: "bad signature", node: "Attic" } }, /^Not done\. The Butler's own machine turned this desktop down/], [{ status: 495, body: { error: "another certificate", node: "Attic" } }, /^Not done\. The Butler's own machine turned this desktop down/],
    [{ status: 404, body: { error: "No such route.", node: "Attic" } }, /^Not done\. The Butler's own machine needs a newer Mystical/], [{ status: 404, body: { error: "No such route." } }, /^Not done\. Mystical on Studio is too old for this/],
    [{ status: 400, body: { error: "This chat isn't a Butler." } }, /^Not done\. This chat isn't a Butler/], [{ status: 495, body: { error: "odd" } }, /^Not done\. odd/], [{ status: 429, body: { error: "slow down" } }, /^Not done\. slow down/],
    ...[500, 502, 503, 504].map((status): [Say, RegExp, boolean] => [{ status, body: { error: "x", unknown: true, offline: true, node: "Attic" } }, /isn't known whether this arrived.*still shows #3 as running. The first try may yet arrive/, true]),
    [{ status: 200, body: { odd: 1 } }, /isn't known whether this arrived/, true],
  ];
  for (const [answer, words, open] of cases) {
    const s = await setup(), plain = s.world.link.request.bind(s.world.link), sent: LinkRequest[] = [];
    await s.desk.open();
    s.world.link.request = async (r) => { if (r.method === "POST") { sent.push(r); return answer; } return plain(r); };
    const label = JSON.stringify(answer);
    assert.equal(await s.desk.setTask(s.task(3), "cancelled"), false, label);
    assert.match(said(s.desk), words, label); if (!open) assert.doesNotMatch(said(s.desk), /yet arrive|isn't known/, label);
    assert.deepEqual(sent.map((r) => r.path), ["/node/api/butler/attempt"], label);
    assert.deepEqual([s.now().link, s.task(3).state, s.now().access.act, s.now().notice!.tone], ["online", "running", true, "warn"], label);
  }
  // Lost on the way back, and somebody ran it again before the phone looked.
  const s = await setup();
  await s.desk.open();
  const plain = s.world.link.request.bind(s.world.link);
  s.world.link.request = async (r) => { if (!r.path.endsWith("butler/attempt")) return plain(r); await plain(r); s.studio.change(3, { state: "queued", session: null }); s.again(3); throw Object.assign(new Error("lost"), { code: "no_reply" }); };
  assert.equal(await s.desk.setTask(s.task(3), "cancelled"), false);
  assert.match(said(s.desk), /isn't known whether this arrived.*#3 was set to work again since you read it, and the board shows it as queued now\. What you tapped was only for how it stood before\. Check the task again\.$/); assert.doesNotMatch(said(s.desk), /yet arrive/);
  assert.equal(acts(s).length, 1);
});

test("Attempt: access that goes, or the app that leaves, while the start gate holds a Run again: nothing leaves", async () => {
  for (const how of ["left", "gate"] as const) {
    const s = await setup();
    let go = () => {}, held = () => {};
    const waits = new Promise<void>((ok) => { held = ok; });
    const client = gated(s.butler, async (_n, _c, act) => { held(); await new Promise<void>((ok) => { go = ok; }); return how === "gate" ? { held: "An automation runs in there." } : { did: await act() }; });
    const desk = createButlerDesk({ desktop: s.desktop, butler: client, deviceId: DEVICE, clock: s.clock, chatId: BUTLER_IDS.butler });
    await desk.open();
    const tap = desk.setTask(desk.getSnapshot().board!.tasks.find((t) => t.seq === 6)!, "queued");
    await waits;
    if (how === "left") desk.suspend();
    go();
    assert.equal(await tap, false);
    assert.deepEqual(acts(s), [], how);
    if (how === "gate") assert.match(said(desk), /^Not done\. An automation runs in there/);
  }
});

test("a task without a chat isn't said to have one to open", async () => {
  const s = await setup(); await s.desk.open();
  const waits = s.now().board!.tasks.find((t) => !t.session)!;
  assert.equal(tellWord(waits), "This task has no chat to message yet. It gets one once it starts.");
  assert.equal(tellWord(s.task(1)), UNSUPPORTED.tell);
});

test("a task woken by a message after its end: the tap for how it stood does nothing, no words claim a restart, and a fresh one acts once", async () => {
  for (const at of ["before", "as it leaves", "answer lost"] as const) {
    const s = await setup(), wake = () => { s.studio.change(6, { state: "running", session: BUTLER_IDS.images }); s.woken(6); };
    await s.desk.open();
    const seen = s.task(6), real = s.world.link.request.bind(s.world.link);
    assert.equal(seen.state, "failed");
    if (at === "before") wake();
    else s.world.link.request = async (r) => {
      if (!r.path.endsWith("butler/attempt")) return real(r);
      s.world.link.request = real;
      if (at === "as it leaves") { wake(); return real(r); }
      await real(r); wake(); throw Object.assign(new Error("lost"), { code: "no_reply" });
    };
    assert.equal(await s.desk.setTask(seen, "queued"), false);
    const words = said(s.desk), now = s.task(6), sent = acts(s).length;
    assert.match(words, { before: /^#6 was set to work again since you read it, so nothing was sent\. Check the task again\.$/, "as it leaves": /^Nothing was changed.*#6 was set to work again since you read it, and the board shows it as running now\. It doesn't say from where\. Check the task again\.$/,
      "answer lost": /isn't known whether this arrived.*#6 was set to work again since you read it, and the board shows it as running now\. It doesn't say from where\. Check the task again\.$/ }[at], at);
    assert.doesNotMatch(words, /new attempt|started again/); if (at === "answer lost") assert.doesNotMatch(words, /othing was (changed|sent|done)/);
    assert.deepEqual([now.state, /^[^.]+\.[^.]+$/.test(now.attempt!), now.session, sent], ["running", true, seen.session, at === "before" ? 0 : 1], at);
    // The name with a dot in it goes back just as it came.
    assert.equal(await s.desk.setTask(now, "cancelled"), true, said(s.desk));
    assert.deepEqual([(acts(s).at(-1) as [string, { attempt: string }])[1].attempt, acts(s).length, s.task(6).state], [now.attempt, sent + 1, "cancelled"], at);
  }
});

/** Another desk on that Butler, its board, Retro and recommendations read, with an older desktop's board: it names no attempts. */
async function shown() {
  const s = await setup({ older: true }), k = await stepped(s);
  await k.desk.load("recs");
  const left = () => { const n = k.now(); return [!!n.board, !!n.retro.value, !!n.recs.value, n.access.read, n.access.act]; };
  return { s, k, left, d: s.world.desktop(IDS.studio) };
}
const offline = (w: Awaited<ReturnType<typeof setup>>["world"]) => { w.down.add("lan"); w.down.add("tailscale"); w.down.add("cloudflare"); };
const ALL = [true, true, true, true, true], NONE = [false, false, false, false, false];

test("Access lost: board and Retro go at once and no late answer brings them back, while silence and a lower right keep what is still allowed", async () => {
  for (const [how, lose, kind, stays] of [
    ["run", (x) => x.d.setLevel("run"), "access", NONE], ["another machine", (x) => x.s.world.impostors.add(IDS.studio), "wrong_machine", NONE],
    ["offline", (x) => offline(x.s.world), "unreachable", ALL], ["work", (x) => x.d.setLevel("work"), undefined, [true, true, true, true, false]],
  ] as [string, (x: Awaited<ReturnType<typeof shown>>) => void, string | undefined, boolean[]][]) for (const late of ["butler\\?", "butler/retro\\?", "butler/recs\\?"]) {
    const x = await shown(), go = x.k.hold(new RegExp(late)), on = late === "butler\\?" ? x.k.step() : x.k.desk.load(late.includes("retro") ? "retro" : "recs");
    await x.k.pause(); lose(x);
    await x.k.desk.load("updates");
    assert.deepEqual([x.left(), x.k.now().problem?.kind], [stays, kind], `${how}, ${late}`);
    go(); await on; await x.k.pause();
    assert.deepEqual(x.left(), stays, `${how}, ${late}, after the late answer`);
    if (stays === NONE) assert.deepEqual([x.k.now().problem?.kind, x.k.now().link], [kind, "offline"], how);
    assert.equal(x.s.posts().length, 0); x.k.stop();
  }
});

test("Access lost: a part that is turned down has the rest asked anew, and an ended pairing takes all of it", async () => {
  for (const [status, body, level, rest, kind] of [[403, { error: "not allowed" }, "run", NONE, "access"], [401, { error: "x", why: "unpaired" }, "admin", NONE, "refused"], [403, { error: "not allowed" }, "admin", [true, true, false, true, true], undefined], [500, { error: "busy" }, "admin", ALL, undefined]] as const) {
    const x = await shown(), plain = x.s.world.link.request.bind(x.s.world.link);
    x.s.world.link.request = async (r) => { if (!r.path.includes("butler/recs?")) return plain(r); x.d.setLevel(level); return { status, body }; };
    await x.k.desk.load("recs");
    assert.deepEqual([x.left(), x.k.now().problem?.kind], [rest, kind], `${status} ${level}`); x.k.stop();
  }
});

test("Access lost: a tap this desktop can't take still finds out, sends nothing, and says why it can't when all is well", async () => {
  for (const [how, lose, stays, words] of [["run", (x) => x.d.setLevel("run"), NONE, /^Nothing was sent\./], ["switched off", (x) => { x.d.experimental = false; }, NONE, /^Nothing was sent\..*switched off/], ["fine", () => {}, ALL, /doesn't say which attempt/], ["offline", (x) => offline(x.s.world), ALL, /doesn't say which attempt/]] as [string, (x: Awaited<ReturnType<typeof shown>>) => void, boolean[], RegExp][]) {
    const x = await shown(), t = x.k.now().board!.tasks.find((y) => y.seq === 3)!; lose(x);
    assert.equal(await x.k.desk.setTask(t, "cancelled"), false);
    assert.deepEqual([x.left(), x.k.now().busy, x.s.posts().length], [stays, null, 0], how); assert.match(said(x.k.desk), words, how); x.k.stop();
  }
});

test("Access lost: a desktop that is removed or paired anew leaves nothing to a late answer, and the new pairing starts from its own reads", async () => {
  const s = await setup(), plain = s.world.link.request.bind(s.world.link), butlers = createButlers({ app: createMystical(s.world), link: s.world.link, clock: s.clock });
  const desk = await butlers.desk(IDS.studio, BUTLER_IDS.butler); await desk.open(); await desk.load("retro");
  assert.ok(desk.getSnapshot().board && desk.getSnapshot().retro.value);
  let go = () => {}; const gate = new Promise<void>((done) => { go = done; });
  s.world.link.request = async (r) => { const got = await plain(r); await gate; return got; };
  const late = [desk.load("retro"), desk.setTask(desk.getSnapshot().board!.tasks.find((t) => t.seq === 3)!, "done")];
  const gone = () => { const n = desk.getSnapshot(); return [n.board, n.retro.value, n.card, n.access.read, n.access.act]; }, nothing = [null, undefined, null, false, false];
  butlers.forget(IDS.studio); assert.deepEqual(gone(), nothing, "at once");
  s.world.link.request = plain; go(); await Promise.all(late);
  assert.deepEqual([gone(), s.posts().length], [nothing, 0]);
  const next = await butlers.desk(IDS.studio, BUTLER_IDS.butler); await next.open();
  assert.notEqual(next, desk); assert.ok(next.getSnapshot().board); assert.deepEqual(gone(), nothing);
});
