/* An open chat whose desktop went quiet and came back. The lists are read every ten seconds, as App.tsx does, and tell the chats of
   their access as it does; the chat's own two tries are long over by then. The clock moves only when told. All of it is invented. */
import assert from "node:assert/strict";
import { test } from "node:test";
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
  let since = 0, polls = true;
  const pass = async (ms: number) => { await breathe(); for (let left = ms; left > 0; left -= 500) { await clock.step(500); if (polls && (since += 500) >= 10_000) { since = 0; void desktops.refresh(); await breathe(); } } };
  await desktops.refresh();
  const open = async (chat: string = C, id: string = S) => { const s = await sessions.session(id, chat); await pass(500); return s; };
  const quiet = () => { world.down.add("lan"); world.down.add("tailscale"); };
  /** Reads of the chat itself, not of any list. */
  const reads = (chat: string = C, id: string = S) => world.traffic.filter((r) => r.nodeId === id && r.path.includes(`sessions/${chat}`)).length;
  const posts = (end: string) => world.traffic.filter((r) => r.method === "POST" && r.path.endsWith(end)).length;
  return { world, desktops, sessions, chats, open, pass, quiet, reads, posts, on, polls(x: boolean) { polls = x; }, state: (id: string = S) => desktops.data().machines.find((m) => m.id === id)!.state,
    /** Past the chat's own tries, and as long after that as it is told. */
    async outage(ms = 60_000) { quiet(); await pass(ms); }, back: () => world.down.clear() };
}
const see = (s: ChatSession) => s.getSnapshot();

for (const butler of [true, false]) test(`a long outage, and ${butler ? "a Butler" : "an ordinary chat"} is back with its desktop's list, read once, its draft as it was`, async () => {
  const k = await setup({ butler }), s = await k.open(); s.setDraft("my own words");
  await k.outage(600_000); assert.deepEqual([see(s).link, k.state()], ["offline", "offline"]); assert.ok(see(s).rows.length, "silence takes nothing away");
  k.back(); const n = k.reads(); await k.pass(10_000);
  assert.deepEqual([k.state(), see(s).link, see(s).problem, k.reads() - n, see(s).draft.text, k.posts("/run")], ["online", "online", null, 1, "my own words", 0]);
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
  s.setDraft("question"); const sent = s.send(); await k.pass(3_000); assert.equal(await sent, true);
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
    k.on.also = async (r, go) => { if (r.path.endsWith("api/run")) { runs++; if (arrived) await go(); k.quiet(); throw Object.assign(new Error("the connection dropped"), { code: "no_reply" }); } return go(); };
    s.setDraft("say hello"); void s.send(); await k.pass(60_000);
    assert.deepEqual([see(s).link, see(s).draft.text, !!see(s).draft.unsure, see(s).busy], ["offline", "say hello", true, null]);
    k.back(); await k.pass(40_000);
    assert.deepEqual([see(s).link, runs, see(s).draft.text, !!see(s).draft.unsure, k.world.desktop(S).turnsOf(C).filter((t) => t.prompt === "say hello").length], arrived ? ["online", 1, "", false, 1] : ["online", 1, "say hello", true, 0]);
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
  k.on.also = async (r, on) => { if (r.path.endsWith("api/run")) runs++; if (hold && r.path.endsWith("session/settings")) { hold = false; await held; } return on(); };
  s.setDraft("say hello"); const sent = s.send({ shown: see(s).mode.key }); await k.pass(500); assert.equal(see(s).busy, "send");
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
    assert.equal(k.posts("/run"), 0); await k.sessions.suspend();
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
    await k.pass(20_000); void s.send({ shown: see(s).mode.key }); await k.pass(60_000); assert.equal(see(s).link, "offline");
    k.on.also = null; await k.pass(10_500);
    /** What ChatBody.tsx's Send goes by, beside the files that wait. */
    const free = () => { const x = see(s); return [x.link, x.access, x.busy, x.turn.state === "unclear", !!x.draft.unsure, x.draft.text]; };
    assert.deepEqual(free(), ["online", "drive", null, false, false, "my own words"]);
    const sent = s.send({ shown: see(s).mode.key }); await k.pass(1_000); assert.deepEqual([await sent, k.posts("api/run"), see(s).draft.text], [true, 1, ""]);
    await k.pass(20_000); k.on.also = async (r, go) => { if (r.nodeId === S) throw Object.assign(new Error(RAW), code ? { code } : {}); return go(); };
    await k.pass(30_000); desk.sendThere(C, "question"); await k.pass(60_000); k.on.also = null;
    // At the very look at which the list first says that it waits, the chat has the card.
    for (let i = 0; i < 40 && k.desktops.data().chats.find((c) => c.machine === S && c.id === C)?.lane !== "ask"; i++) await k.pass(500);
    assert.deepEqual([see(s).link, see(s).cards.map((c) => c.ref.card.kind), see(s).busy], ["online", ["question"], null], String(code));
    off(); await k.sessions.suspend();
  }
  assert.ok(said.some((x) => /Can't reach Studio/.test(x))); assert.deepEqual(said.filter((x) => /NodeLink|Caused by|java|reject/i.test(x)), []);
});
