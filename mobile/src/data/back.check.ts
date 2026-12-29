/* An open chat whose desktop went quiet and came back. The lists are read every ten seconds, as App.tsx does, and tell the chats of
   their access as it does; the chat's own two tries are long over by then. The clock moves only when told. All of it is invented. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { addSendTargets, placeOn } from "../../../contract/projects/sendMock.ts";
import { IDS } from "../../../contract/mock/index.ts";
import type { MockChat } from "../../../contract/mock/desktop.ts";
import { createProjectsDemo } from "../../../contract/projects/mock.ts";
import { createMystical, type LinkRequest, type LinkResponse } from "../../../shared/node/index.ts";
import { sayProblem, type ChatSession } from "../../../shared/sessions/index.ts";
import { accessAt, type AccessNow } from "../shell/latest";
import { createDesktops } from "./desktops";

const S = IDS.studio, L = IDS.laptop, C = IDS.shortChat, LONG = IDS.longChat;
const breathe = async () => { for (let i = 0; i < 25; i++) await new Promise((ok) => setImmediate(ok)); };
function handClock() {
  let t = Date.UTC(2026, 11, 25, 9), waiting: { at: number; go(): void }[] = [];
  return {
    now: () => t, sleep: (ms: number) => new Promise<void>((go) => { waiting.push({ at: t + ms, go }); }),
    async step(ms: number) { t += ms; const due = waiting.filter((w) => w.at <= t); waiting = waiting.filter((w) => w.at > t); for (const w of due) w.go(); await breathe(); },
  };
}
/** `butler`: the short chat is one, as its desktop's row says. */
async function setup({ butler = false } = {}) {
  const clock = handClock(), { world } = createProjectsDemo({ paired: ["studio", "laptop"], latencyMs: 0, clock }), kept = new Map<string, string>(), chats = (id: string) => world.desktop(id)["chats"] as Map<string, MockChat>;
  addSendTargets(world);
  if (butler) Object.assign(chats(S).get(C)!.chat, { butler: 1 });
  chats(L).set(C, structuredClone(chats(S).get(C)!));             // the same id on another desktop
  const real = world.link.request.bind(world.link), on: { also: ((r: LinkRequest, go: () => Promise<LinkResponse>) => Promise<LinkResponse>) | null } = { also: null };
  world.link.request = (r) => (on.also ? on.also(r, () => real(r)) : real(r));
  const desktops = createDesktops(createMystical(world), { getItem: async (k) => kept.get(k) ?? null, setItem: async (k, v) => { kept.set(k, v); }, removeItem: async (k) => { kept.delete(k); }, getAllKeys: async () => [...kept.keys()] }, { link: world.link, clock });
  const reach = new Map<string, AccessNow>(), { sessions } = desktops;
  desktops.subscribe(() => { for (const { id } of desktops.data().machines) { // App.tsx: what the lists hear of this phone's access
    const may = accessAt(desktops, id), had = reach.get(id);
    if (had !== may) { reach.set(id, may); sessions.heardAccess(id, may === "ended" ? desktops.contact(id).problem : null, !!had && had !== "unknown" && may === "work", had === "work" && may === "admin"); }
  } });
  let since = 0, polls = true, ticks = 0;
  const pass = async (ms: number) => { await breathe(); for (let left = ms; left > 0; left -= 500) { await clock.step(500); if (polls && (since += 500) >= 10_000) { since = 0; ticks++; void desktops.refresh(); await breathe(); } } };
  await desktops.refresh();
  const open = async (chat: string = C, id: string = S) => { const s = await sessions.session(id, chat); await pass(500); return s; };
  const quiet = () => { world.down.add("lan"); world.down.add("tailscale"); };
  /** Reads of the chat itself, not of any list. */
  const reads = (chat: string = C, id: string = S) => world.traffic.filter((r) => r.nodeId === id && r.path.includes(`sessions/${chat}`)).length;
  const posts = (end: string) => world.traffic.filter((r) => r.method === "POST" && r.path.endsWith(end)).length;
  return { sleep: clock.sleep, world, desktops, sessions, chats, open, pass, quiet, reads, posts, on, polls(x: boolean) { polls = x; }, ticks: () => ticks, state: (id: string = S) => desktops.data().machines.find((m) => m.id === id)!.state,
    /** Past the chat's own tries, and as long after that as it is told. */
    async outage(ms = 60_000) { quiet(); await pass(ms); }, back: () => world.down.clear() };
}
const see = (s: ChatSession) => s.getSnapshot();

for (const butler of [true, false]) test(`a long outage, and ${butler ? "a Butler" : "an ordinary chat"} is back with its desktop's list, read once, its draft as it was`, async () => {
  const k = await setup({ butler }), s = await k.open(); s.setDraft("my own words");
  await k.outage(600_000); assert.deepEqual([see(s).link, k.state()], ["offline", "offline"]); assert.ok(see(s).rows.length, "silence takes nothing away");
  k.back(); const n = k.reads(); await k.pass(10_000);
  assert.deepEqual([k.state(), see(s).link, see(s).problem, k.reads() - n, see(s).draft.text, k.posts("/run") + k.posts("/send")], ["online", "online", null, 1, "my own words", 0]);
  await k.sessions.suspend();
});

test("a card that came while the desktop was away is shown once it is back, and the button from before is void", async () => {
  const k = await setup({ butler: true }), s = await k.open(), desk = k.world.desktop(S);
  desk.sendThere(C, "approve the plan"); await k.pass(20_000);
  const old = see(s).cards[0]!; assert.equal(old.ref.card.summary, "npm test");
  await k.outage(); assert.deepEqual([see(s).link, see(s).cards], ["offline", []]);
  assert.equal(desk.answerThere(C, "allow"), true); await k.pass(20_000);       // there, and the next one comes up
  k.back(); await k.pass(10_500);
  const { cards, link } = see(s); assert.deepEqual([link, cards.map((c) => [c.ref.card.summary, c.state])], ["online", [["npm run publish-page", "open"]]]);
  await s.answerPermission(old.key, "allow"); assert.match(see(s).notice!.text, /no longer there. Nothing was sent/); assert.equal(k.posts("/respond"), 0);
  void s.answerPermission(cards[0]!.key, "deny"); await k.pass(2_000); assert.equal(k.posts("/respond"), 1, "the one a person answers now");
  await k.sessions.suspend();
});

test("a question answered at the desktop during the outage doesn't come back, and no answer is replayed", async () => {
  const k = await setup(), s = await k.open(), desk = k.world.desktop(S);
  s.setDraft("question"); const sent = s.send({ place: placeOn(s) }); await k.pass(3_000); assert.equal(await sent, true);
  const [card] = see(s).cards; assert.equal(card?.ref.card.kind, "question");
  k.on.also = async (r, go) => { if (r.path.endsWith("/respond")) { k.quiet(); throw Object.assign(new Error("the connection dropped"), { code: "no_reply" }); } return go(); };
  void s.answerQuestion(card!.key, [{ header: "Basket", labels: ["Nothing"] }]); await k.pass(60_000); k.on.also = null;
  assert.deepEqual([see(s).link, see(s).cards, see(s).busy], ["offline", [], null]);
  assert.equal(desk.answerThere(C, "allow"), true); const before = k.world.traffic.length;
  k.back(); await k.pass(30_000);
  assert.deepEqual([see(s).link, see(s).cards, see(s).turn.state], ["online", [], "ended"]);
  assert.equal(k.world.traffic.slice(before).filter((r) => r.method === "POST" && !r.path.endsWith("session/settings")).length, 0);
  await k.sessions.suspend();
});

test("a message whose reply was lost is looked for when the desktop is back, and never sent again", async () => {
  for (const arrived of [true, false]) {
    const k = await setup(), s = await k.open(); let runs = 0;
    k.on.also = async (r, go) => { if (/api\/(run|send)$/.test(r.path)) { runs++; if (arrived) await go(); k.quiet(); throw Object.assign(new Error("the connection dropped"), { code: "no_reply" }); } return go(); };
    s.setDraft("say hello"); void s.send({ place: placeOn(s) }); await k.pass(60_000);
    assert.deepEqual([see(s).link, see(s).draft.text, !!see(s).draft.unsure, see(s).busy], ["offline", "say hello", true, null]);
    k.back(); await k.pass(40_000);
    assert.deepEqual([see(s).link, runs, see(s).draft.text, !!see(s).draft.unsure, k.world.desktop(S).turnsOf(C).filter((t) => t.prompt === "say hello").length], ["online", 1, "say hello", true, arrived ? 1 : 0]);
    assert.equal(/it can't be told whether it is yours/.test(see(s).notice?.text ?? ""), arrived, "the same words there have no id of ours");
    await k.sessions.suspend();
  }
});

test("a look that began before the chat gave up proves nothing: the next one opens it", async () => {
  const k = await setup(), s = await k.open(); let go!: () => void; const held = new Promise<void>((ok) => { go = ok; }); let hold = true;
  k.polls(false); k.on.also = async (r, on) => { const got = await on(); if (hold && r.nodeId === S && r.path === "/node/api/sessions") { hold = false; await held; } return got; };
  void k.desktops.refresh(); await k.pass(500); k.quiet(); void s.open(); await k.pass(8_000); assert.equal(see(s).link, "offline");
  k.back(); const n = k.reads(); go(); await k.pass(1_000); assert.deepEqual([see(s).link, k.reads() - n, k.state()], ["offline", 0, "online"]);
  await k.desktops.refresh(); await k.pass(500); assert.deepEqual([see(s).link, k.reads() - n], ["online", 1]);
  await k.sessions.suspend();
});

test("every chat a screen shows is read once, one of another desktop isn't, and looks after that leave them alone", async () => {
  const k = await setup(), a = await k.open(C), b = await k.open(LONG), twin = await k.open(C, L), gone = await k.open(IDS.editorChat);
  k.world.down.add("lan"); await k.pass(60_000);                // Studio's only
  assert.deepEqual([a, b, twin, gone].map((s) => see(s).link), ["offline", "offline", "online", "offline"]);
  k.sessions.release(gone); const { rows } = see(twin), n = [k.reads(C), k.reads(LONG), k.reads(IDS.editorChat)];
  k.polls(false); k.back(); await k.desktops.refresh(); await k.pass(500);
  assert.deepEqual([k.reads(C) - n[0]!, k.reads(LONG) - n[1]!, k.reads(IDS.editorChat) - n[2]!, see(a).link, see(b).link, see(twin).rows === rows], [1, 1, 0, "online", "online", true]);
  for (let i = 0; i < 5; i++) await k.desktops.refresh(); await k.pass(500); assert.deepEqual([k.reads(C) - n[0]!, k.reads(LONG) - n[1]!], [1, 1]);
  await k.sessions.suspend();
});

test("Try again just before the look: one read, not two", async () => {
  const k = await setup(), s = await k.open(); await k.outage(); k.polls(false); k.back(); const n = k.reads();
  k.desktops.retry(S); await k.pass(1_000); assert.deepEqual([see(s).link, k.reads() - n], ["online", 1]); await k.sessions.suspend();
});

test("a chat that alone can't be read is tried once for each return of its desktop, not at every look", async () => {
  const k = await setup(), s = await k.open(); let asked = 0;
  await k.outage(); k.back(); k.on.also = async (r, go) => { if (r.nodeId === S && r.path.includes(`sessions/${C}`)) { asked++; return { status: 500, body: { error: "the desktop failed" } }; } return go(); };
  await k.pass(120_000); assert.deepEqual([see(s).link, asked, k.state()], ["offline", 3, "online"], "opened once, with its own two tries");
  await k.outage(30_000); k.back(); await k.pass(60_000); assert.equal(asked, 6, "another outage, another return");
  k.on.also = null; await k.outage(30_000); k.back(); await k.pass(10_500); assert.equal(see(s).link, "online"); await k.sessions.suspend();
});

test("in the background nothing is opened, a look from before counts for nothing, and coming back opens it once", async () => {
  const k = await setup(), s = await k.open(); await k.outage(); k.polls(false); k.back(); let go!: () => void; const held = new Promise<void>((ok) => { go = ok; });
  k.on.also = async (r, on) => { const got = await on(); if (r.nodeId === S && r.path === "/node/api/sessions") await held; return got; };
  const n = k.reads(), look = k.desktops.refresh(); await k.pass(500); await k.sessions.suspend(); go(); await look; await k.pass(5_000);
  assert.deepEqual([see(s).link, k.reads() - n], ["away", 0]); k.on.also = null;
  k.sessions.resume(); void k.desktops.refresh(); await k.pass(1_000); assert.deepEqual([see(s).link, k.reads() - n], ["online", 1]); await k.sessions.suspend();
});

test("a chat in the middle of a write is left to it, and opened at a later look", async () => {
  const k = await setup(), s = await k.open(); let go!: () => void; const held = new Promise<void>((ok) => { go = ok; }); let hold = true, runs = 0;
  k.on.also = async (r, on) => { if (/api\/(run|send)$/.test(r.path)) runs++; if (hold && r.path.endsWith("session/settings")) { hold = false; await held; } return on(); };
  s.setDraft("say hello"); const sent = s.send({ place: placeOn(s), shown: see(s).mode.key }); await k.pass(500); assert.equal(see(s).busy, "send");
  k.quiet(); void s.open(); await k.pass(30_000); k.back(); await k.pass(20_000); assert.deepEqual([see(s).link, see(s).busy], ["offline", "send"]);
  go(); await k.pass(20_000); assert.deepEqual([await sent, runs, see(s).link, see(s).draft.text, see(s).draft.unsure], [false, 0, "online", "say hello", undefined], "a tap from before the outage sends nothing after it");
  await k.sessions.suspend();
});

test("what this phone may no longer do stays shut: off the list, at Run and back at Full, paired anew, a chat that is gone", async () => {
  for (const how of ["removed", "run", "anew", "gone"] as const) {
    const k = await setup(), s = await k.open(), desk = k.world.desktop(S), { level, network } = desk.device!; s.setDraft("my own words");
    await k.outage();
    if (how === "removed" || how === "anew") desk.removeDevice(); else if (how === "run") desk.setLevel("run"); else k.chats(S).delete(C);
    const n = k.reads(); k.back();
    if (how === "anew") { k.world.pairNow(S, { level, network } as Parameters<typeof k.world.pairNow>[1]); await k.desktops.clear(S); }
    await k.pass(30_000);
    assert.deepEqual([see(s).access === "none" || how === "anew", see(s).cards.length, k.reads() - n], [true, 0, how === "gone" ? 1 : 0], how);
    if (how === "run") { desk.setLevel("admin"); await k.pass(30_000); assert.deepEqual([see(s).access, see(s).rows.length, k.reads() - n], ["none", 0, 0], "opened again by a person, or not at all"); }
    assert.equal(k.posts("/run") + k.posts("/send"), 0); await k.sessions.suspend();
  }
});

test("another machine at the address, then the right one; and Work after Full: read once, as what it may do now", async () => {
  const k = await setup(), s = await k.open(); await k.outage(); k.world.impostors.add(S); k.back(); let n = k.reads(); await k.pass(30_000);
  assert.deepEqual([see(s).link, k.reads() - n], ["offline", 0]); k.world.impostors.clear(); await k.pass(10_500); assert.deepEqual([see(s).link, k.reads() - n], ["online", 1]);
  await k.outage(); k.world.desktop(S).setLevel("work"); k.polls(false); k.back(); n = k.reads(); await k.desktops.refresh(); await k.pass(500);
  assert.deepEqual([see(s).link, see(s).access, k.reads() - n], ["online", "read", 1]); await k.sessions.suspend();
});

test("the machine that answers is asked who it is before the chat is read, and an answer from before the app left is dropped", async () => {
  const k = await setup(), s = await k.open(), { rows } = see(s); await k.outage(); k.polls(false); k.back(); const n = k.world.traffic.length; let go!: () => void; const held = new Promise<void>((ok) => { go = ok; });
  k.on.also = async (r, on) => { const got = await on(); if (r.path.includes(`sessions/${C}`)) await held; return got; };
  k.world.desktop(S).sendThere(C, "approve"); await k.desktops.refresh(); await k.pass(500);
  const paths = k.world.traffic.slice(n).filter((r) => r.nodeId === S).map((r) => r.path), at = paths.findIndex((p) => p.includes(`sessions/${C}`));
  assert.ok(at > 0); assert.ok(paths.slice(0, at).filter((p) => p === "/node/info").length >= 2, "the lists' look, then the chat's own");
  await k.sessions.suspend(); go(); await k.pass(500); assert.deepEqual([see(s).link, see(s).rows === rows, see(s).cards], ["away", true, []]);
});

test("after the outage a message can be sent again by a tap, the card is on the screen with the list, and no words of the connection's own were shown", async () => {
  const RAW = "Call to function 'NodeLink.request' has been rejected.\n→ Caused by: java.net.SocketTimeoutException", said: string[] = [];
  for (const code of ["not_sent", "no_reply", undefined]) {
    const k = await setup({ butler: true }), s = await k.open(), desk = k.world.desktop(S);
    const words = () => { const { problem, notice } = see(s), at = k.desktops.data().machines.find((m) => m.id === S)!; said.push(problem ? sayProblem(problem, "Studio") : "", notice?.text ?? "", at.trouble ?? ""); }, off = s.subscribe(words);
    s.setDraft("my own words"); k.on.also = async (r, go) => { if (r.nodeId === S) throw Object.assign(new Error(RAW), code ? { code } : {}); return go(); };
    await k.pass(20_000); void s.send({ place: placeOn(s), shown: see(s).mode.key }); await k.pass(60_000); assert.equal(see(s).link, "offline");
    k.on.also = null; await k.pass(10_500);
    /** What ChatBody.tsx's Send goes by, beside the files that wait. */
    const free = () => { const x = see(s); return [x.link, x.access, x.busy, x.turn.state === "unclear", !!x.draft.unsure, x.draft.text]; };
    assert.deepEqual(free(), ["online", "drive", null, false, false, "my own words"]);
    const sent = s.send({ place: placeOn(s), shown: see(s).mode.key }); await k.pass(1_000); assert.deepEqual([await sent, k.posts("api/send"), see(s).draft.text], [true, 1, ""]);
    await k.pass(20_000); k.on.also = async (r, go) => { if (r.nodeId === S) throw Object.assign(new Error(RAW), code ? { code } : {}); return go(); };
    await k.pass(30_000); desk.sendThere(C, "question"); await k.pass(60_000); k.on.also = null;
    // At the very look at which the list first says that it waits, the chat has the card.
    for (let i = 0; i < 40 && k.desktops.data().chats.find((c) => c.machine === S && c.id === C)?.lane !== "ask"; i++) await k.pass(500);
    assert.deepEqual([see(s).link, see(s).cards.map((c) => c.ref.card.kind), see(s).busy], ["online", ["question"], null], String(code));
    off(); await k.sessions.suspend();
  }
  assert.ok(said.some((x) => /Can't reach Studio/.test(x))); assert.deepEqual(said.filter((x) => /NodeLink|Caused by|java|reject/i.test(x)), []);
});

// ── A look that hangs: native holds a read on a dead connection for 45 seconds ──

type Kit = Awaited<ReturnType<typeof setup>>;
/** App.tsx's reconnect(), as it is to be called: the chats start over, and the lists don't wait for a look from before. */
async function moved(k: Kit) { await k.sessions.suspend(); k.sessions.resume(); void k.desktops.refresh({ moved: true }); }
/** From here on what goes to Studio is held while `on`, 45 seconds each, and `most` is how many were at once. */
function hanging(k: Kit) {
  const h = { on: true, now: 0, most: 0, sent: 0 };
  k.on.also = async (r, go) => { if (!h.on || r.nodeId !== S) return go(); h.sent++; h.most = Math.max(h.most, ++h.now); await k.sleep(45_000); h.now--; throw Object.assign(new Error("raw words"), { code: "no_reply" }); };
  return h;
}

for (const how of ["Try again", "another network"] as const) test(`a look hangs and the desktop is back: ${how} reads it anew at once, and the old look's end changes nothing`, async () => {
  const k = await setup({ butler: true }), s = await k.open(); s.setDraft("my own words"); await k.outage(); k.polls(false);
  const h = hanging(k); k.back(); void k.desktops.refresh(); await k.pass(5_000); assert.deepEqual([k.state(), h.sent], ["offline", 1]); h.on = false;
  const n = k.reads(), other = k.world.traffic.filter((r) => r.nodeId === L).length;
  if (how === "Try again") k.desktops.retry(S); else await moved(k);
  await k.pass(1_000); assert.deepEqual([k.state(), see(s).link, k.reads() - n, see(s).draft.text, k.posts("api/send"), h.now], ["online", "online", 1, "my own words", 0, 1]);
  if (how === "Try again") assert.equal(k.world.traffic.filter((r) => r.nodeId === L).length, other, "only that desktop");
  const seen = k.desktops.data(), { rows } = see(s); await k.pass(45_000);
  assert.deepEqual([h.now, k.state(), see(s).link, k.desktops.data().chats === seen.chats, see(s).rows === rows], [0, "online", "online", true, true]); await k.sessions.suspend();
});

test("the timer still waits for a look that hangs, and many taps and networks make no more than two", async () => {
  const k = await setup(); await k.outage(); k.back(); const h = hanging(k);
  await k.pass(40_000); assert.deepEqual([h.sent, h.most], [1, 1], "the timer alone, as before");
  for (let i = 0; i < 20; i++) { k.desktops.retry(S); void k.desktops.refresh({ moved: true }); await k.pass(500); }
  assert.ok(h.most <= 2 && h.sent <= 4, `${h.most} at once, ${h.sent} in all`);
  h.on = false; await k.pass(60_000); assert.deepEqual([k.state(), h.now], ["online", 0]); await k.sessions.suspend();
});

test("taps while everything hangs open the chat again no more often than the lists are read, and a message isn't sent by any", async () => {
  const k = await setup(), s = await k.open(); s.setDraft("my own words"); await k.outage(); k.polls(false); k.back(); const h = hanging(k);
  for (let i = 0; i < 20; i++) { k.desktops.retry(S); await k.pass(500); } assert.ok(h.most <= 4, `${h.most} at once: two looks and two of the chat`);
  h.on = false; await k.pass(50_000); await k.desktops.refresh(); await k.pass(10_000); await k.desktops.refresh(); await k.pass(500);
  assert.deepEqual([k.state(), see(s).link, see(s).draft.text, k.posts("api/send")], ["online", "online", "my own words", 0]); await k.sessions.suspend();
});

/** Holds Studio's next answer to `path`, as it was given then, until let go. */
function holdOne(k: Kit, path: string) {
  let go!: () => void; const held = new Promise<void>((ok) => { go = ok; }); let first = true;
  k.on.also = async (r, on) => { const got = await on(); if (first && r.nodeId === S && r.path === path) { first = false; await held; } return got; }; return go;
}

test("an answer from before the access was lowered comes late: it gives nothing back, to the lists or to the chat", async () => {
  for (const level of ["work", "run"] as const) {
    const k = await setup(), s = await k.open(); k.polls(false); const go = holdOne(k, "/node/api/sessions");
    void k.desktops.refresh(); await k.pass(5_000); k.world.desktop(S).setLevel(level); k.desktops.retry(S); await k.pass(1_000);
    const what = () => [k.desktops.level(S), k.desktops.data().chats.filter((c) => c.machine === S).length, see(s).access, see(s).link, see(s).rows.length > 0]; const now = what(), n = k.reads();
    assert.deepEqual([now[0], now[2]], level === "work" ? ["work", "read"] : ["run", "none"]);
    go(); await k.pass(1_000); assert.deepEqual([what(), k.reads() - n], [now, 0], level); await k.sessions.suspend();
  }
});

test("a late run-level answer doesn't close a chat that was given full access since", async () => {
  const k = await setup(); k.world.desktop(S).setLevel("run"); await k.desktops.refresh(); k.polls(false); const go = holdOne(k, "/node/info");
  void k.desktops.refresh(); await k.pass(5_000); k.world.desktop(S).setLevel("admin"); k.desktops.retry(S); await k.pass(1_000);
  const s = await k.open(), { rows } = see(s); assert.ok(rows.length); go(); await k.pass(1_000);
  assert.deepEqual([k.desktops.level(S), see(s).rows === rows, see(s).access], ["admin", true, "drive"]); await k.sessions.suspend();
});

test("off the list, said to the look whose place was taken: heard at once, and the newer look, let in before that, brings nothing back", async () => {
  const k = await setup(), s = await k.open(); k.polls(false); let one!: () => void, two!: () => void, n = 0; const first = new Promise<void>((ok) => { one = ok; }), second = new Promise<void>((ok) => { two = ok; });
  k.on.also = async (r, on) => { if (r.nodeId !== S) return on(); if (r.path === "/node/info" && ++n === 1) { await first; return on(); } const got = await on(); if (r.path === "/node/api/projects") await second; return got; };
  void k.desktops.refresh(); await k.pass(5_000); void k.desktops.refresh({ moved: true }); await k.pass(500); assert.equal(n, 3, "both looks, and the list of chats of the second");
  k.world.desktop(S).removeDevice(); one(); await k.pass(500); const what = () => [k.state(), k.desktops.data().chats.filter((c) => c.machine === S).length, see(s).access, see(s).rows.length]; assert.deepEqual(what(), ["removed", 0, "none", 0]);
  two(); await k.pass(1_000); assert.deepEqual(what(), ["removed", 0, "none", 0]); await k.sessions.suspend();
});

test("paired anew while a look hangs: its end neither changes the new pairing nor lets a third look past the one under way", async () => {
  const k = await setup(), desk = k.world.desktop(S), { level, network } = desk.device!; k.polls(false); const go = holdOne(k, "/node/api/sessions");
  void k.desktops.refresh(); await k.pass(5_000); desk.removeDevice(); k.world.pairNow(S, { level, network } as Parameters<typeof k.world.pairNow>[1]); desk.setLevel("work"); await k.desktops.clear(S);
  let infos = 0, let2!: () => void; const wait = new Promise<void>((ok) => { let2 = ok; }), was = k.on.also!;
  k.on.also = async (r, on) => { if (r.nodeId === S && r.path === "/node/info") { infos++; await wait; } return was(r, on); };
  void k.desktops.refresh(); await k.pass(500); assert.equal(infos, 1); go(); await k.pass(500); void k.desktops.refresh(); await k.pass(500);
  assert.deepEqual([infos, k.desktops.level(S)], [1, null], "still the new pairing's first look"); let2(); await k.pass(500); assert.deepEqual([k.state(), k.desktops.level(S)], ["online", "work"]); await k.sessions.suspend();
});

// ── A desktop that is slow, and does answer ──

/** Its list of chats takes `ms` from now on, and nothing else does. Counts how often it was asked for. */
function slow(k: Kit, ms: number) {
  const h = { asked: 0 };
  k.on.also = async (r, go) => { if (r.nodeId === S && r.path === "/node/api/sessions") { h.asked++; await k.sleep(ms); } return go(); }; return h;
}
/** Until Studio's list is read, and how many seconds that took. */
async function until(k: Kit, each: (second: number) => void, most = 180) { let n = 0; while (n < most && k.state() !== "online") { each(n++); await k.pass(1_000); } return n; }

for (const ms of [6_000, 9_000, 14_000]) test(`queued prompts run back to back in an open chat, another tab reloads too, and a list that takes ${ms / 1000} s still arrives, with one read`, async () => {
  const k = await setup({ butler: true }), s = await k.open(), tab = await k.open(LONG), desk = k.world.desktop(S); await k.outage(); k.back(); const h = slow(k, ms), t0 = k.ticks(); let online = 0, needed = 0;
  // Counted at the moment it is back: the timer's next look can follow within the same second.
  const seen = k.desktops.subscribe(() => { if (!needed && k.state() === "online") needed = h.asked; });
  const off = [s, tab].map((x) => { let was = see(x).link, at = see(x).readAt; return x.subscribe(() => { const now = see(x); if (now.link === "online" && (was !== "online" || now.readAt !== at)) online++; was = now.link; at = now.readAt; }); });
  void s.open(); void tab.open();
  const took = await until(k, (n) => { desk.sendThere(C, "say hello"); if (n % 3 === 0) void tab.recheck(); });
  console.log(`SLOW ${ms / 1000}s: ${k.state()} after ${took}s, ${needed || h.asked} list reads, ${online} chat reads said online`);
  assert.deepEqual([k.state(), needed, see(s).link], ["online", 1, "online"]); assert.ok(took <= 10 + ms / 1000 + 1, `${took} s`); assert.ok(online > 4, "the chats did reload meanwhile");
  for (let n = 0; n < 60; n++) { desk.sendThere(C, "say hello"); await k.pass(1_000); assert.equal(k.state(), "online"); }
  assert.ok(h.asked <= 1 + k.ticks() - t0, `${h.asked}: the first, and no more than one for each tick of the timer`); assert.equal(k.posts("api/send"), 0); seen(); off.forEach((f) => f()); await k.sessions.suspend();
});

test("Try again tapped every other second on a slow desktop still gets to an answer, and a network that changes once does too", async () => {
  const k = await setup(), s = await k.open(); s.setDraft("my own words"); await k.outage(); k.back(); const h = slow(k, 14_000);
  const took = await until(k, (n) => { if (n % 2 === 0) k.desktops.retry(S); }); assert.ok(took <= 25 && h.asked <= 2, `${took} s, ${h.asked} reads`);
  await k.outage(); k.back(); h.asked = 0; const again = await until(k, (n) => { if (n === 12) void moved(k); }); assert.ok(again <= 12 + 15 && h.asked <= 2, `${again} s, ${h.asked} reads`);
  await k.pass(20_000); assert.deepEqual([see(s).link, see(s).draft.text, k.posts("api/send")], ["online", "my own words", 0]); await k.sessions.suspend();
});

test("a chat that gets through while a look hangs works at once, and leaves the look to its end", async () => {
  const k = await setup(), s = await k.open(); await k.outage(); k.polls(false); const h = hanging(k); k.back(); void k.desktops.refresh(); await k.pass(5_000); h.on = false;
  void s.open(); await k.pass(1_000); assert.deepEqual([see(s).link, k.state(), h.sent], ["online", "offline", 1]);
  await k.pass(45_000); void k.desktops.refresh(); await k.pass(500); assert.equal(k.state(), "online"); await k.sessions.suspend();
});
