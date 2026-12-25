/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/limits.check.ts
   A chat at a usage limit over the app's own link, with #70's folder check, #74's holds and one storage, as App.tsx joins
   them: what is asked and when, what a lockout voids, and that no answer leaves twice. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { addAutoCompact } from "../../../contract/autoCompact/mock.ts";
import { sameFigures } from "../../../contract/autoCompact/withUsage.ts";
import { addLimits, LIMIT_CHATS, limitChats, stopLimitChats } from "../../../contract/limitRecovery/mock.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, manualClock } from "../../../contract/mock/index.ts";
import { addReceived, DEVICE_RUN, TEAM_CHAT } from "../../../contract/mock/received.ts";
import { addProfiles } from "../../../contract/profiles/mock.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { addUsage } from "../../../contract/usage/mock.ts";
import { answersKey, MAY_ARRIVE_MS, OWN_LIMIT, reviewWords, saidLimit, type Act, type LimitResult, type Outcome, type Review } from "../../../shared/limitRecovery/index.ts";
import { createMystical, withholdReceived, type NodeLink } from "../../../shared/node/index.ts";
import { openHolds } from "../../../shared/profiles/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { endingContext, sayEnding } from "../../../shared/turnOutcomes/index.ts";
import { createUsageBook } from "../../../shared/usage/index.ts";
import { createAutoCompact } from "../autoCompact/autoCompact.ts";
import { createPhoneControls } from "../controls/phone.ts";
import { queueTargetFrom } from "../controls/queue.ts";
import { createDesktops } from "../data/desktops.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { createLimits, limitNews } from "../limitRecovery/limits.ts";
import { followAccess, whileLetIn } from "./figures.ts";

const S = IDS.studio, L = IDS.laptop, C = LIMIT_CHATS.asks, TREE = "/home/you/work/.worktrees/shop/wt-checkout", YES = { confirmed: true } as const;
const WAIT: Act = { do: "wait" }, STAY: Act = { do: "stay" }, NEXT: Act = { do: "next", policy: "wait" }, ACTS: readonly Act[] = [WAIT, STAY, NEXT];
const val = (r: LimitResult<Review>): Review => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const said = (r: LimitResult<unknown>) => (r.ok ? "ok" : r.problem.kind);
const end = (o: Outcome) => (o.state === "refused" ? o.problem.kind : o.state);
const breathe = async () => { for (let i = 0; i < 80; i++) await new Promise((r) => setImmediate(r)); };

function memory(had = new Map<string, string>()) {
  const s = { had, down: false, blind: false, slow: null as Promise<void> | null,
    getItem: async (k: string) => { if (s.blind) throw new Error("storage"); return had.get(k) ?? null; },
    setItem: async (k: string, v: string) => { if (k.startsWith("mystical.limits")) { if (s.slow) await s.slow; if (s.down) throw new Error("storage"); } had.set(k, v); },
    removeItem: async (k: string) => void had.delete(k), getAllKeys: async () => [...had.keys()] };
  return s;
}

async function setup() {
  const clock = manualClock(), nowS = clock.now() / 1000, specs = demoDesktops(), studio = specs.find((d) => d.id === S)!, laptop = specs.find((d) => d.id === L)!;
  studio.chats.push(...limitChats(nowS)); addReceived(studio);
  laptop.chats[0]!.chat.id = C;               // the same id on two desktops
  const world = createMockWorld(specs, { clock, latencyMs: 0 }), places = demoProjects();
  for (const n of ["studio", "laptop"] as const) { const { grant, code } = DEMO_PAIRING[n]; world.desktop(IDS[n]).openCode(grant, code, true); world.pairNow(IDS[n], grant); }
  world.desktop(L).setLevel("admin");
  (places[S]!.cwd ??= {})[C] = TREE;
  const projects = addProjects(world, places);
  addProfiles(world);
  const stops = addLimits(world), there = stops.get(S)!;
  stopLimitChats(stops, nowS);
  const usage = addUsage(world, { now: clock.now });
  sameFigures(world, usage, addAutoCompact(world));
  const sent: string[] = [];
  let gate: { path: string; open: Promise<void> } | null = null;
  const wire: NodeLink = { ...world.link, async request(r) { sent.push(`${r.nodeId === S ? "" : "other "}${r.method} ${r.path.replace("/node/api/", "").replace(C, "CHAT")}`); const got = await world.link.request(r); if (gate && r.path.includes(gate.path)) await gate.open; return got; } };
  const hold = (path: string) => { let go = () => {}; gate = { path, open: new Promise((ok) => { go = () => { gate = null; ok(); }; }) }; return go; };
  const storage = memory();
  /** The app as App.tsx has it. Twice over the same storage is the app closed and opened again. */
  const start = async () => {
    const placed = withholdReceived(quietLink(wire)), pins = pinWorktrees(placed, storage), link = ruleless(pins.link), base = createMystical({ link, pairing: world.pairing });
    const holds = openHolds({ storage, now: clock.now, machines: async () => [S, L] });
    const controls = createPhoneControls({ app: base, holds, queueTarget: queueTargetFrom(pins), lists: placed.rows, now: clock.now });
    const desktops = createDesktops(controls.app, storage, { link, clock: { now: clock.now, sleep: () => new Promise<void>(() => {}) } });
    const book = createUsageBook(whileLetIn(link, (id) => access.locked(id)), clock.now);
    const access = followAccess(desktops, { lost(id) { book.forget(id); compact.leave(id); limits.shut(id); }, level(id, now) { book.saw(id, now); if (now !== "admin") compact.leave(id); limits.saw(id, now); } });
    const compact = createAutoCompact({ link: whileLetIn(link, access.barred), blocked: controls.blocked });
    const limits = createLimits({ link, locked: access.locked, barred: access.barred, folder: pins.mayRun, held: holds.blocked, store: storage, now: clock.now });
    await holds.ready; await desktops.refresh();
    return { pins, holds, controls, desktops, book, access, compact, limits };
  };
  const app = await start();
  const posts = () => sent.filter((x) => /^(other )?POST (notices|.*\/policy)$/.test(x));
  /** An open chat, as WithLimit has it. */
  const news = async (id: string) => { const s = await app.desktops.sessions.session(S, id); await breathe(); return { s, now: s.getSnapshot(), ...limitNews(s.getSnapshot(), { limited: app.desktops.limited({ machine: S, id }), paging: false, seq: 0 }) }; };
  return { ...app, start, clock, nowS, world, desk: world.desktop(S), projects, stops, there, storage, sent, posts, hold, news, usage };
}
type Kit = Awaited<ReturnType<typeof setup>>;
const SHUT: [string, (k: Kit) => unknown, (k: Kit) => unknown][] = [
  ["lowered", (k) => k.desk.setLevel("work"), (k) => k.desk.setLevel("admin")], ["removed", (k) => k.desk.removeDevice(), (k) => k.world.pairNow(S, DEMO_PAIRING.studio.grant)],
  ["another machine", (k) => k.world.impostors.add(S), (k) => k.world.impostors.delete(S)],
];

test("a chat at a limit is asked about once, and its row and page share the reading; a chat without one costs nothing", async () => {
  const k = await setup(), at = await k.news(C), chat = k.limits.chat(S, C);
  assert.deepEqual([at.worth, at.now.limit], [true, "row"]);
  k.sent.length = 0;
  chat.follow(at.key, at.said); chat.follow(at.key, at.said); await breathe();
  assert.equal(chat.get().reading?.state.k, "waiting");
  assert.deepEqual([k.sent.filter((x) => x === "GET running").length, k.posts()], [1, []], "drawn again, it isn't asked again");
  chat.close(); k.sent.length = 0;
  chat.look(); chat.follow(`${at.key}/page`); await breathe();
  assert.equal(k.sent.filter((x) => x === "GET running").length, 1, "the tap that opens the page reads once");
  const calm = await k.news(IDS.longChat);
  assert.deepEqual([calm.worth, calm.key], [false, null]);
  assert.equal(k.usage.get(S)!.providerReads.length, 0, "no provider was asked");
});

test("Codex, and a chat a device made: known from the row, and neither gets an answer that does nothing", async () => {
  const k = await setup(), c = k.limits.at(S);
  for (const id of [LIMIT_CHATS.codex, LIMIT_CHATS.phone]) {
    assert.equal((await k.news(id)).worth, true, id);
    for (const act of ACTS) { const got: string = said(await c.review(id, act)); assert.equal(got, "unsafe", `${id} ${act.do}`); }
  }
  assert.deepEqual(k.posts(), []);
});

test("a teammate's chat, a hosted run and one nobody can place are never asked about", async () => {
  const k = await setup();
  for (const id of [TEAM_CHAT, DEVICE_RUN]) {
    k.there.stop(id, { slot: 1, since: k.nowS, at: k.nowS + 60 }); await k.desktops.refresh();
    const at = await k.news(id);
    assert.deepEqual([at.now.limit, at.worth, at.key, k.desktops.limited({ machine: S, id })], [null, false, null, false]);
    assert.equal(limitNews(at.now, { limited: true, paging: true, seq: 0 }).key, null, "not by an open page either");
  }
});

test("at run the phone's own turn tells it by its form, and no word of the error is passed on", () => {
  const words = "You've hit your session limit · resets 4pm (UTC) PRIVATE";
  assert.equal(saidLimit([{ type: "result", result: words, is_error: true }]), true);
  assert.equal(saidLimit([{ type: "error", message: words }, { type: "result", result: "Done", is_error: false }]), false);
  assert.equal(saidLimit([{ type: "result", result: "I wrote: usage limit reached", is_error: false }]), false);
  const at = { access: "drive", received: null, limit: "words", turn: { id: "t", state: "ended" } } as unknown as Parameters<typeof limitNews>[0];
  assert.equal(limitNews(at, { limited: false, paging: false, seq: 0 }).said, OWN_LIMIT);
});

test("with the row there the turn's own end gives no advice, and without it as before (#104)", async () => {
  const k = await setup(), { now } = await k.news(C), row = now.rows.at(-1)!;
  assert.ok(row.k === "end" && row.ending.cause === "limit");
  assert.equal(sayEnding(row.ending, endingContext(now, "Studio", true)).next, null);
  assert.ok(sayEnding(row.ending, endingContext(now, "Studio")).next);
});

test("Wait goes out once, held to the chat's own worktree; a second tap and the same id on Laptop do nothing", async () => {
  const k = await setup(), c = k.limits.at(S), v = val(await c.review(C, WAIT));
  assert.deepEqual([v.folder?.folder, v.folder?.basis], [TREE, "fresh"]);
  assert.match(JSON.stringify(reviewWords(v, { desktop: "Studio", now: k.clock.now(), clock: String })), /newer limit just then/);
  assert.equal(end(await k.limits.at(L).apply(v, YES)), "invalid");
  const both = await Promise.all([c.apply(v, YES), c.apply(v, YES)]);
  assert.deepEqual([both.map(end).sort(), k.posts(), k.there.taken], [["done", "invalid"], ["POST notices"], [`wait ${C}`]]);
  assert.deepEqual(k.stops.get(L)!.taken, []);
  assert.equal(k.storage.had.get(answersKey(S)), "{}");
});

test("a folder that is gone or moved bars Wait and leaves Keep stopped; one that goes after the review makes it stale", async () => {
  const gone = async (k: Kit) => { const r = k.projects.get(S)!.repos.get("/shop")!; r.trees = r.trees.filter((t) => t.path !== TREE); };
  const k = await setup(), c = k.limits.at(S), v = val(await c.review(C, WAIT));
  await gone(k);
  assert.equal(end(await c.apply(v, YES)), "stale");
  assert.equal(said(await c.review(C, WAIT)), "unsafe");
  assert.deepEqual(k.posts(), []);
  const stay = val(await c.review(C, STAY));
  assert.deepEqual([stay.folder, stay.moving], [null, false]);
  assert.equal(end(await c.apply(stay, YES)), "done");
  const m = await setup();
  val(await m.limits.at(S).review(C, WAIT));
  m.projects.get(S)!.moveChat(C, "/home/you/work/shop");
  assert.equal(said(await m.limits.at(S).review(C, WAIT)), "unsafe", "#70 knew another folder");
});

test("#74's own hold bars Wait and the setting, before the review and between it and the yes; Keep stopped says so and works", async () => {
  for (const act of [WAIT, NEXT]) {
    const k = await setup(), c = k.limits.at(S), v = val(await c.review(C, act));
    k.holds.start({ nodeId: S, chatId: C });
    assert.equal(end(await c.apply(v, YES)), "stale", act.do);
    assert.equal(said(await c.review(C, act)), "unsafe");
    const stay = val(await c.review(C, STAY));
    assert.equal(stay.moving, true);
    assert.match(JSON.stringify(reviewWords(stay, { desktop: "Studio", now: 0, clock: String })), /doesn't undo a change of login/);
    assert.equal(end(await c.apply(stay, YES)), "done");
    assert.deepEqual(k.there.taken, [`stay ${C}`]);
    k.holds.end({ nodeId: S, chatId: C, outcome: "unchanged" });
  }
  // One that begins while the last read is under way.
  const k = await setup(), c = k.limits.at(S), v = val(await c.review(C, NEXT)), go = k.hold("queue?"), going = c.apply(v, YES);
  await breathe(); k.holds.start({ nodeId: S, chatId: C }); go();
  assert.deepEqual([end(await going), k.posts()], ["stale", []]);
});

test("nothing leaves before it is stored that it does, and not at all when it can't be", async () => {
  const k = await setup(), c = k.limits.at(S), first = val(await c.review(C, WAIT));
  k.storage.down = true;
  assert.deepEqual([end(await c.apply(first, YES)), k.posts()], ["unsafe", []]);
  k.storage.down = false;
  const v = val(await c.review(C, WAIT));
  let go = () => {};
  k.storage.slow = new Promise((ok) => { go = ok; });
  k.sent.length = 0;
  const going = c.apply(v, YES); await breathe();
  assert.deepEqual(k.sent, [], "not even the last read");
  let kept = "";
  k.there.meanwhile = () => { kept = k.storage.had.get(answersKey(S))!; };
  k.storage.slow = null; go();
  assert.equal(end(await going), "done");
  assert.deepEqual(Object.keys(JSON.parse(kept) as object), [C]);
  assert.doesNotMatch(kept, /apples|shop|Account/, "ids and times only");
});

test("a lost reply holds that chat for four minutes though the state is there, over a restart too, and is never sent again", async () => {
  const k = await setup(), c = k.limits.at(S), v = val(await c.review(C, WAIT));
  k.world.lose("reply", (r) => r.path.endsWith("/notices"));
  const got = await c.apply(v, YES);
  assert.ok(got.state === "done" && !got.heard);
  assert.equal(said(await c.review(C, STAY)), "pending");
  const again = (await k.start()).limits.at(S);
  assert.equal(said(await again.review(C, STAY)), "pending");
  assert.equal(said(await again.review(LIMIT_CHATS.waits, STAY)), "ok", "another chat goes on");
  k.clock.step(MAY_ARRIVE_MS + 1);
  assert.equal(said(await again.review(C, STAY)), "ok");
  assert.deepEqual(k.posts(), ["POST notices"]);
});

test("closed while one was on its way: the whole wait from that start, once; unreadable storage holds the whole desktop", async () => {
  const k = await setup(), c = k.limits.at(S), v = val(await c.review(C, WAIT)), go = k.hold("notices");
  void c.apply(v, YES); await breathe();
  assert.match(k.storage.had.get(answersKey(S))!, /"going":true/);
  k.clock.step(MAY_ARRIVE_MS * 3);
  const one = (await k.start()).limits.at(S);
  assert.equal(said(await one.review(C, STAY)), "pending");
  k.clock.step(MAY_ARRIVE_MS + 1);
  assert.equal(said(await (await k.start()).limits.at(S).review(C, STAY)), "ok", "a second start doesn't begin it again");
  assert.equal(k.posts().length, 1);
  go();
  const u = await setup();
  u.storage.had.set(answersKey(S), "{oops");
  const blind = u.limits.at(S);
  for (const id of [C, LIMIT_CHATS.waits]) assert.equal(said(await blind.review(id, STAY)), "pending");
  u.clock.step(MAY_ARRIVE_MS + 1);
  assert.equal(said(await blind.review(C, STAY)), "ok");
});

test("shut out or lowered: nothing on the wire by itself, silence opens nothing, and once back only a tap reads", async () => {
  for (const [how, shut, open] of SHUT) {
    const k = await setup(), c = k.limits.at(S), chat = k.limits.chat(S, C), at = await k.news(C);
    at.s.suspend().catch(() => {});                 // the chat's own watch isn't what is counted here
    chat.follow(at.key); await breathe();
    const old = val(await c.review(C, WAIT)), yes = val(await c.review(C, WAIT));
    // A look and a yes under way when the lists hear of it.
    const go = k.hold("queue?"); chat.look(); const late = c.apply(yes, YES); await breathe();
    shut(k); await k.desktops.refresh(); go();
    assert.equal(end(await late), "left", how); await breathe();
    assert.deepEqual([chat.get().reading, chat.get().stopped, chat.get().loading], [null, true, false], how);
    const tries = async () => { k.sent.length = 0; chat.follow(`${Math.random()}`); chat.back(); await breathe(); return [...k.sent]; };
    assert.deepEqual(await tries(), [], how);
    if (how !== "lowered") { k.sent.length = 0; chat.look(); assert.equal(said(await c.review(C, STAY)) === "ok", false); await breathe(); assert.deepEqual(k.sent, [], `${how}: a tap is held too`); }
    k.world.down.add("lan"); await k.desktops.refresh();
    assert.deepEqual([!!k.access.barred(S), await tries()], [true, []], `${how}, then silent`);
    k.world.down.delete("lan"); open(k); await k.desktops.refresh();
    assert.equal(k.access.barred(S), null);
    assert.deepEqual([await tries(), chat.get().stopped], [[], true], `${how}: back, and nothing is asked before a person does`);
    assert.equal(end(await c.apply(old, YES)), "left", "a stale button");
    assert.deepEqual(k.sent, [], "it isn't even looked at");
    chat.look(); await breathe();
    assert.deepEqual([chat.get().stopped, chat.get().reading?.state.k], [false, "waiting"], "a tap");
    assert.deepEqual(k.posts(), [], how);
  }
});

test("a folder check under way asks no more once this phone is shut out", async () => {
  const k = await setup(), c = k.limits.at(S), go = k.hold("sessions/"), going = k.pins.mayRun(S, C, () => !k.access.locked(S));
  await breathe(); k.world.impostors.add(S); await k.desktops.refresh(); k.sent.length = 0; go();
  const got = await going;
  assert.deepEqual([got.ok, k.sent], [false, []]);
  assert.equal(said(await c.review(C, WAIT)) === "ok", false);
});

test("plain silence isn't a lockout: the last reading stays, it is read again by itself, and no yes gets through", async () => {
  const k = await setup(), c = k.limits.at(S), chat = k.limits.chat(S, C), v = val(await c.review(C, WAIT));
  chat.follow("a"); await breathe();
  k.world.down.add("lan"); await k.desktops.refresh(); chat.back(); await breathe();
  assert.deepEqual([chat.get().stopped, chat.get().problem?.kind, chat.get().reading?.state.k, k.desktops.limited({ machine: S, id: C })], [false, "unreachable", "waiting", true]);
  assert.equal(end(await c.apply(v, YES)), "unreachable");
  k.world.down.delete("lan"); await k.desktops.refresh(); chat.back(); await breathe();
  assert.deepEqual([chat.get().problem, k.posts()], [null, []]);
});

test("the app leaves the screen: a late look is for nobody, and a review from before isn't taken", async () => {
  const k = await setup(), c = k.limits.at(S), chat = k.limits.chat(S, C), v = val(await c.review(C, STAY)), go = k.hold("queue?");
  chat.follow("a"); await breathe();
  chat.away(); c.leave(); go(); await breathe();
  assert.deepEqual([chat.get().reading, chat.get().loading], [null, false]);
  assert.deepEqual([end(await c.apply(v, YES)), k.posts()], ["left", []]);
  chat.back(); await breathe();
  assert.equal(chat.get().reading?.state.k, "waiting");
});

test("a lost write over a lockout stays in doubt after it, and isn't sent again", async () => {
  for (const [how, shut, open] of SHUT.filter(([x]) => x !== "removed")) {
    const k = await setup(), c = k.limits.at(S), v = val(await c.review(C, STAY));
    k.world.lose("reply", (r) => r.path.endsWith("/notices")); await c.apply(v, YES);
    shut(k); await k.desktops.refresh(); open(k); await k.desktops.refresh();
    assert.deepEqual([!!c.pending(C), said(await c.review(C, STAY)), k.posts().length], [true, "pending", 1], how);
  }
});

test("unpaired: the stored note is emptied, also when nothing was opened, and a late reply can't touch the next pairing's", async () => {
  const k = await setup(), old = k.limits.at(S), v = val(await old.review(C, WAIT)), go = k.hold("notices"), going = old.apply(v, YES);
  await breathe();
  k.limits.forget(S); await breathe();
  assert.equal(k.storage.had.get(answersKey(S)), "{}");
  const next = k.limits.at(S), w = val(await next.review(LIMIT_CHATS.waits, STAY));
  assert.notEqual(next, old);
  k.world.lose("reply", (r) => r.path.endsWith("/notices")); await next.apply(w, YES);
  const kept = k.storage.had.get(answersKey(S))!;
  go(); await going; await breathe();
  assert.deepEqual([k.storage.had.get(answersKey(S)), Object.keys(JSON.parse(kept) as object)], [kept, [LIMIT_CHATS.waits]]);
  assert.equal(end(await old.apply(v, YES)) === "done", false);
  const u = await setup(); u.storage.had.set(answersKey(L), JSON.stringify({ [C]: { until: 1, going: true } }));
  u.limits.forget(L); await breathe();
  assert.equal(u.storage.had.get(answersKey(L)), "{}");
});

test("the hold after a restart stands until its last second whatever is read there, and unreadable storage of one desktop holds no other", async () => {
  for (const lost of [true, false]) {        // the reply was lost, or the app was closed with the answer on its way
    const k = await setup(), c = k.limits.at(S), v = val(await c.review(C, WAIT)), go = lost ? () => {} : k.hold("notices");
    if (lost) { k.world.lose("reply", (r) => r.path.endsWith("/notices")); await c.apply(v, YES); } else { void c.apply(v, YES); await breathe(); }
    const again = (await k.start()).limits.at(S), read = await again.read(C);
    assert.ok(read.ok && read.value.state.k === "waiting" && !read.value.state.offers.length, "it stands there as it was asked for");
    k.clock.step(MAY_ARRIVE_MS - 1000);
    assert.equal(said(await again.review(C, STAY)), "pending", `lost ${lost}`);
    k.clock.step(1001);
    assert.deepEqual([said(await again.review(C, STAY)), k.posts().length], ["ok", 1]);
    go();
  }
  for (const broken of ["words", "throws"]) {
    const k = await setup(), get = k.storage.getItem;
    k.stops.get(L)!.stop(C, { slot: 1, since: k.nowS, at: k.nowS + 3600 });
    if (broken === "words") k.storage.had.set(answersKey(S), "{oops"); else k.storage.getItem = async (key) => { if (key === answersKey(S)) throw new Error("storage"); return get(key); };
    assert.deepEqual([said(await k.limits.at(S).review(C, STAY)), said(await k.limits.at(S).review(LIMIT_CHATS.waits, STAY)), said(await k.limits.at(L).review(C, STAY))], ["pending", "pending", "ok"], broken);
  }
});
