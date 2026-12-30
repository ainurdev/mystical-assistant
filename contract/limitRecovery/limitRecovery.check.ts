/**
 * node --test contract/limitRecovery/limitRecovery.check.ts
 *
 * answers.json is the independent side: real_answers.py got it from the real handlers. The client is
 * played against it and the mock is held to it. The rest is behaviour, by an id each for the report.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { createDesktopClient, type LinkRequest, type NodeLink } from "../../shared/node/index.ts";
import * as l from "../../shared/limitRecovery/index.ts";
import { createDemoWorld, IDS, manualClock } from "../mock/index.ts";
import { addLimits } from "./mock.ts";

interface Said { name: string; level: string; method: string; path: string; sent?: unknown; status: number; body: Record<string, unknown>; connections: number }
const kept = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[]; rests_on: Record<string, unknown> };
const said = (name: string): Said => { const a = kept.answers.find((x) => x.name === name); assert.ok(a, `no answer recorded for "${name}"`); return a; };
const YES = { confirmed: true } as const, A = "a".repeat(32), S = IDS.studio, C = IDS.shortChat;
const val = <T>(r: l.LimitResult<T>): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const why = (r: l.LimitResult<unknown>) => (r.ok ? "ok" : r.problem.kind);
const T: l.At = { desktop: "Studio", now: 0, clock: (ms) => new Date(ms).toISOString().slice(11, 16) };

/** The phone's storage. `down`: it can't be written, or read. */
function memory(at: Record<string, string> = {}) {
  const s = { at, down: false, async getItem(k: string) { if (s.down) throw new Error("storage"); return s.at[k] ?? null; }, async setItem(k: string, v: string) { if (s.down) throw new Error("storage"); s.at[k] = v; } };
  return s;
}
const FRESH: l.FolderSeen = { ok: true, folder: null, branch: null, basis: "fresh" };
const guards = (): l.LimitOptions => ({ folder: async () => FRESH, held: () => null, store: memory() });

/** A desktop that answers with what the real one said about one chat: before the write, and after it. */
function played(before: string, write?: string, after = before) {
  const sent: LinkRequest[] = [];
  const link: NodeLink = { async request(r) {
    sent.push(r);
    if (r.path === "/node/info") return { status: 200, body: { id: A, name: "Real", level: "admin" } };
    if (r.method === "POST") { const a = said(write!); return { status: a.status, body: a.body }; }
    const what = sent.some((x) => x.method === "POST") ? after : before, sub = r.path.replace("/node/api/", "").split("?")[0]!;
    const a = said(`${what}: ${sub === "running" ? "running" : sub === "queue" ? "queue" : sub === "sessions" ? "row" : "page"}`);
    return { status: 200, body: sub.startsWith("sessions/") ? { events: [], next_cursor: 0, now: Date.now() / 1000, ...a.body } : sub === "running" ? { jobs: [], awaiting: [], ...a.body } : a.body };
  } };
  return { sent, posts: () => sent.filter((r) => r.method === "POST"), c: l.createLimitClient(link, createDesktopClient(link, A), guards()) };
}
function demo(o: Partial<l.LimitOptions> = {}) {
  const clock = manualClock(), world = createDemoWorld({ clock, latencyMs: 0 }), limits = addLimits(world), there = limits.get(S)!, nowS = clock.now() / 1000;
  const c = l.createLimitClient(world.link, createDesktopClient(world.link, S), { ...guards(), now: clock.now, ...o });
  const stop = (more = {}) => there.stop(C, { slot: 2, since: nowS - 60, at: nowS + 3600, offer: [{ slot: 1, label: "Account 1 (54% left)" }], ...more });
  const posts = () => world.traffic.filter((r) => r.method === "POST").length;
  return { clock, world, there, limits, c, stop, posts, desk: world.desktop(S), t: { ...T, now: clock.now() } };
}

test("L01 what the real desktop says is read as it is, and its misleading sentence isn't believed", async () => {
  const r = val(await played("asked").c.read("chat_asked"));
  assert.deepEqual([r.state, r.next, r.agent, r.goesOn], [{ k: "waiting", at: 4102444800, since: 1000000, slot: 2, offers: [{ slot: 1, label: "Account 1 (54% left)" }], why: null }, "unset", "claude", { sure: true, slot: 2 }]);
  assert.match(l.nextLine(r.next, "Studio"), /can't see which/, "not drawn as Ask");
  const states = await Promise.all((["credits", "server error", "made on a phone", "after stay stopped"] as const).map(async (n) => {
    const id = ({ credits: "chat_credits", "server error": "chat_server", "made on a phone": "chat_own", "after stay stopped": "chat_asked" })[n];
    return val(await played(n).c.read(id)).state;
  }));
  assert.deepEqual(states.map((s) => s.k), ["credits", "retrying", "stopped", "stopped"]);
  // The desktop's own note there says that it resumes itself.
  assert.match(JSON.stringify(said("made on a phone: page").body), /resumes itself at the reset/);
  assert.equal((states[2] as { never: unknown }).never, "paired");
});

test("L02 the three answers are the real routes, sent once, and read back", async () => {
  for (const [act, write, after, body] of [
    [{ do: "wait" }, "wait", "after wait", { op: "limit", session: "chat_asked" }], [{ do: "stay" }, "stay stopped", "after stay stopped", { op: "unpark", session: "chat_asked" }],
    [{ do: "next", policy: "wait" }, "next wait", "after stay stopped", { policy: "wait" }]] as const) {
    const p = played("asked", write, after), end = await p.c.apply(val(await p.c.review("chat_asked", act)), YES);
    assert.equal(end.state, "done", act.do);
    assert.deepEqual(p.posts().map((r) => [r.path.replace(/chat_\w+/, "ID"), r.body]), [[said(write).path.replace(/[0-9a-f]{32}|chat_\w+/, "ID"), body]]);
  }
  const p = played("asked", "stay stopped again", "after stay stopped");
  assert.equal((await p.c.apply(val(await p.c.review("chat_asked", { do: "stay" })), YES)).state, "other", "it says itself that nothing waited any more");
});

test("L03 the mock answers as the real desktop did", async () => {
  const { world, there, desk } = demo();
  const ask = (name: string, id = C) => { const a = said(name); desk.setLevel(a.level as "admin"); const path = a.path.replace(/chat_asked|0{32}/, id); return world.link.request({ nodeId: S, method: a.method as "GET", path, ...(a.sent ? { body: { ...(a.sent as object), ...((a.sent as { session?: string }).session ? { session: id } : {}) } } : {}) }); };
  const status = async () => { desk.setLevel("admin"); return ((await world.link.request({ nodeId: S, method: "GET", path: "/node/api/running" })).body as { status: Record<string, unknown> }).status[C]; };
  const real = (name: string) => (said(name).body as { status: Record<string, unknown> }).status.chat_asked;
  there.stop(C, { slot: 2, since: 1000000, at: 4102444800, offer: [{ slot: 1, label: "Account 1 (54% left)" }] });
  assert.deepEqual(await status(), real("asked: running"));
  for (const name of ["wait at run", "wait at work", "next at work", "wait", "wait again", "next wait", "next, a word it doesn't know", "stay stopped", "stay stopped again"]) {
    const got = await ask(name);
    assert.deepEqual([got.status, got.body], [said(name).status, said(name).body], name);
    if (name === "wait") assert.deepEqual(await status(), real("after wait: running"));
  }
  assert.equal(await status(), undefined);
  const none = await ask("no such chat", "0".repeat(32));
  assert.deepEqual([none.status, none.body], [404, said("no such chat").body]);
});

test("L04 why no login is picked here, and what the words rest on", () => {
  const r = kept.rests_on as Record<string, { took?: boolean; started: { login: number; folder: string; refused: boolean }[]; login_after?: string; chat_still_waits_for_the_reset?: boolean }>;
  for (const [k, login] of [["run now on a login that is off", 3], ["run now on a login nobody has", 9], ["run now in a chat that doesn't wait any more", 1]] as const) {
    assert.deepEqual([r[k]!.took, r[k]!.started[0]!.login, r[k]!.started[0]!.refused], [true, login, false], k);
  }
  assert.equal(r["run now moves the chat for good"]!.login_after, "1 (default)");
  assert.equal(r["at the reset: its login was turned off meanwhile"]!.started[0]!.login, 3);
  assert.equal(r["at the reset: its profile names another login"]!.started[0]!.login, 2);
  assert.equal(r["at the reset: its worktree is gone"]!.started[0]!.folder, "/home/you/work/shop");
  assert.deepEqual(r["at the reset: it was told to stay stopped"]!.started, []);
  assert.deepEqual([r["a waiting prompt given another login"]!.started[0]!.login, r["a waiting prompt given another login"]!.login_after], [1, "1 (default)"]);
  for (const k of ["a waiting prompt says which login it was given", "staying stopped starts a waiting prompt", "a chat made on a phone waits for the reset", "a turn on another agent waits for the reset"]) assert.equal(kept.rests_on[k], false, k);
  assert.ok(kept.answers.every((a) => a.connections === 0), "nothing asked here makes the desktop reach out");
});

test("L05 nothing leaves without a yes to a review, and a review works once", async () => {
  const { c, stop, posts, there } = demo();
  stop();
  const v = val(await c.review(C, { do: "wait" }));
  assert.equal(posts(), 0);
  assert.equal((await c.apply({ ...v }, YES)).state, "refused", "a copy is no review");
  assert.equal((await c.apply(v, YES)).state, "done");
  assert.equal((await c.apply(v, YES)).state, "refused");
  assert.deepEqual([posts(), there.taken.length], [1, 1]);
});

test("L06 whatever changed after the review stops it: login, folder, a newer stop, the queue, the access", async () => {
  const change: [string, (d: ReturnType<typeof demo>, f: { now: l.FolderSeen }) => void][] = [
    ["another login offered", (d) => d.stop({ offer: [{ slot: 3, label: "Account 3" }] })], ["a newer stop", (d) => d.stop({ since: 1 })], ["it stopped on another login", (d) => d.stop({ slot: 3 })],
    ["the chat's profile", (d) => { Object.assign(d.desk["chats"].get(C)!.chat, { profile_id: "p_careful" }); }],
    ["its folder is gone", (_d, f) => { f.now = { ok: false, why: "gone" }; }], ["its branch", (_d, f) => { f.now = { ok: true, folder: null, branch: "other", basis: "fresh" }; }],
    ["a paused queue got a prompt", (d) => { d.desk.pauseQueue(C, true); d.desk.queueThere(C, "Next"); }], ["it went on by itself", (d) => d.there.reset(C)],
  ];
  for (const [name, f] of change) {
    const folder: { now: l.FolderSeen } = { now: { ok: true, folder: null, branch: null, basis: "fresh" } }, d = demo({ folder: async () => folder.now });
    d.stop();
    const v = val(await d.c.review(C, { do: "wait" }));
    f(d, folder);
    assert.equal((await d.c.apply(v, YES)).state, "stale", name);
    assert.equal(d.posts(), 0, name);
  }
  const d = demo(); d.stop();
  const v = val(await d.c.review(C, { do: "stay" }));
  d.desk.setLevel("work");
  const end = await d.c.apply(v, YES);
  assert.ok(end.state === "refused" && end.problem.kind === "access" && d.posts() === 0);
});

test("L07 a lost answer: looked at once, never sent again, and nothing else goes until it can't arrive", async () => {
  const store = memory(), d = demo({ store });
  const pend = async (c = d.c) => why(await c.review(C, { do: "stay" }));
  d.stop();
  d.world.lose("reply");
  const took = await d.c.apply(val(await d.c.review(C, { do: "wait" })), YES);
  assert.ok(took.state === "done" && !took.heard, "the look shows it done");
  assert.match(l.outcomeWords(took, "wait", d.t).body, /may still arrive within 4 minutes/);
  assert.equal(await pend(), "pending", "which is no proof that this request did it: somebody at the desktop can have");
  d.clock.step(l.MAY_ARRIVE_MS + 1);
  d.world.lose("request");      // this one never arrived
  assert.equal((await d.c.apply(val(await d.c.review(C, { do: "stay" })), YES)).state, "unsure");
  assert.equal(await pend(), "pending");
  const again = (s = store) => l.createLimitClient(d.world.link, createDesktopClient(d.world.link, S), { ...guards(), now: d.clock.now, store: s });
  assert.equal(await pend(again()), "pending", "also after the app was closed");
  assert.deepEqual([d.posts(), d.there.taken], [2, [`wait ${C}`]]);
  d.clock.step(l.MAY_ARRIVE_MS + 1);
  assert.deepEqual([await pend(), await pend(again())], ["ok", "ok"], "then a person can look and answer anew");
  assert.equal(d.posts(), 2);
});

test("L08 leaving, unpairing and another desktop hold back what hasn't gone out", async () => {
  for (const end of ["leave", "forget"] as const) {
    const d = demo(); d.stop();
    const v = val(await d.c.review(C, { do: "stay" })), going = d.c.apply(v, YES);
    d.c[end]();
    const got = await going;
    assert.ok(got.state === "refused" && got.problem.kind === "left" && d.posts() === 0, end);
  }
  const d = demo(); d.stop();
  const v = val(await d.c.review(C, { do: "stay" }));
  const laptop = l.createLimitClient(d.world.link, createDesktopClient(d.world.link, IDS.laptop), guards());
  assert.equal((await laptop.apply(v, YES)).state, "refused");
  d.world.impostors.add(S);
  const got = await d.c.apply(v, YES);
  assert.ok(got.state === "refused" && got.problem.kind === "wrong_machine" && l.shutOut(got.problem));
  d.world.impostors.clear(); d.desk.removeDevice();
  const gone = await d.c.read(C);
  assert.ok(!gone.ok && gone.problem.kind === "refused" && l.shutOut(gone.problem));
  assert.equal(d.posts(), 0);
});

test("L09 the chat moved on while the answer was under way: said, and nothing more is sent", async () => {
  const d = demo(); d.stop();
  const v = val(await d.c.review(C, { do: "wait" }));
  d.there.meanwhile = () => d.there.reset(C, "login");
  const end = await d.c.apply(v, YES);
  assert.ok(end.state === "other" && end.now.state.k === "busy" && end.now.carried?.how === "login");
  assert.equal(d.posts(), 1);
});

test("L10 other agents, phone chats, less access and copies get words and no buttons", async () => {
  const d = demo(), read = async () => val(await d.c.read(C));
  const none = (r: l.Reading) => assert.ok(d.c.cannot("wait", r) && d.c.cannot("stay", r));
  d.stop({ agent: "codex", waits: false });
  let r = await read(); none(r);
  assert.deepEqual(r.state, { k: "stopped", never: "agent" });
  assert.match(l.byItself(r, d.t)[0]!, /only with Claude/);
  d.desk["chats"].get(C)!.chat.origin = `node:${"f".repeat(32)}`;
  d.stop({ waits: false });
  r = await read(); none(r);
  assert.match(l.byItself(r, d.t)[0]!, /paired device made this chat.*never goes on.*Who sent the last prompt makes no difference/);
  assert.match(d.c.cannot("next", r) ?? "", /would change nothing/);
  assert.equal(why(await d.c.review(C, { do: "next", policy: "wait" })), "unsafe", "no setting that counts for nothing");
  d.desk["chats"].get(C)!.chat.origin = "dashboard";
  d.stop(); d.desk.setLevel("work");
  r = await read(); none(r);
  assert.equal(r.state.k, "unseen");
  assert.equal(d.world.traffic.filter((x) => /running|queue/.test(x.path) && x.path.includes("running")).length, 3, "not asked for what it may not see");
  d.desk.setLevel("run");
  assert.equal(why(await d.c.read(C)), "access");
  assert.equal(val(await d.c.read(C, "You've hit your session limit · resets 4pm (UTC)")).state.k, "stopped");
  assert.equal(l.isLimitText("API Error: 429 (not your usage limit)"), false);
  d.desk.setLevel("admin");
  d.there.stop(IDS.mirrorChat, { slot: 1, since: 1, at: 2 });
  none(val(await d.c.read(IDS.mirrorChat)));
  assert.equal(d.posts(), 0);
});

test("L11 what isn't sure stops Wait and leaves Keep stopped; Auto and an open move are never set from here", async () => {
  const bad = demo({ folder: async () => ({ ok: false, why: "gone" }) }); bad.stop();
  assert.deepEqual([why(await bad.c.review(C, { do: "wait" })), why(await bad.c.review(C, { do: "stay" }))], ["unsafe", "ok"]);
  const held = demo({ held: () => ({ state: "wait" }) }); held.stop();
  assert.deepEqual([why(await held.c.review(C, { do: "wait" })), why(await held.c.review(C, { do: "next", policy: "wait" })), why(await held.c.review(C, { do: "stay" }))], ["unsafe", "unsafe", "ok"]);
  const d = demo(); d.stop();
  Object.assign(d.desk["chats"].get(C)!.chat, { profile_id: "p_careful" });
  assert.deepEqual(val(await d.c.read(C)).goesOn, { sure: false, slot: 1, orSlot: 2 });
  const text = JSON.stringify(l.reviewWords(val(await d.c.review(C, { do: "wait" })), d.t));
  for (const x of [/else with Claude login 2/, /newer limit just then/, /goes on by itself then/]) assert.match(text, x);
});

test("L12 no route that carries secrets, starts a login or picks an account is ever asked", async () => {
  const d = demo(); d.stop();
  for (const act of [{ do: "next", policy: "ask" }, { do: "wait" }, { do: "stay" }] as const) assert.equal((await d.c.apply(val(await d.c.review(C, act)), YES)).state, "done");
  const paths = new Set(d.world.traffic.map((r) => `${r.method} ${r.path.replace("/node/api/", "").split("?")[0]!.replace(/[0-9a-f]{32}/, "ID")}`));
  assert.deepEqual([...paths].sort(), ["GET /node/info", "GET queue", "GET running", "GET sessions", "GET sessions/ID", "POST notices", "POST sessions/ID/policy"]);
  assert.ok(d.world.traffic.every((r) => !(r.body && "slot" in (r.body as object))));
  for (const dir of ["../../shared/limitRecovery/", "../../mobile/src/limitRecovery/"]) for (const f of readdirSync(new URL(dir, import.meta.url))) {
    const code = readFileSync(new URL(dir + f, import.meta.url), "utf8");
    assert.ok(!/from "[^"]*contract\//.test(code) && !/console\.|\bfetch\(/.test(code), f);
  }
});

test("L13 who made the chat decides whether it waits, not who sent the prompt; and what a late Wait writes", () => {
  const r = kept.rests_on;
  assert.deepEqual(r["made on the desktop, prompted from a phone"], { chat_origin: "dashboard", turn_sent_by: null, waits: true });
  assert.deepEqual(r["made from a phone, prompted on the desktop"], { chat_origin: "node", turn_sent_by: "dashboard", waits: false });
  assert.equal((r["a copy of a chat made from a phone"] as { waits: boolean }).waits, false);
  assert.equal(r["switched off there: a new limit"], false);
  assert.equal((r["switched off there: a chat that waits already"] as { started: unknown[] }).started.length, 1);
  assert.deepEqual(r["a late wait on a newer limit"], { answer: { ok: true }, changed_in_the_wait: ["offer", "why"], waits: true, started: 0, changed_in_the_chat: [], notices: 1 });
  assert.deepEqual(r["a late wait in a chat that was stopped"], { answer: { ok: true }, changed_in_the_wait: [], waits: false, started: 0, changed_in_the_chat: [], notices: 1 });
  for (const made of ["made on the desktop", "made from a phone"]) assert.deepEqual(r[`the limit's turn ends with a prompt in the queue: ${made}`], { started: 1 }, "so no words here say that nothing at all goes on");
});

test("L14 a guard that is missing, throws, isn't fresh or appears at the last moment is a no", async () => {
  const none = undefined as never;
  const bad: [string, Partial<l.LimitOptions>, string, string, string][] = [       // wait, next, stay
    ["no folder check", { folder: none }, "unsafe", "ok", "ok"], ["it throws", { folder: async () => { throw new Error("x"); } }, "unsafe", "ok", "ok"],
    ["only what was saved", { folder: async () => ({ ...FRESH, basis: "saved" }) as l.FolderSeen }, "unsafe", "ok", "ok"], ["another folder than the chat's", { folder: async () => ({ ...FRESH, folder: "/else" }) as l.FolderSeen }, "unsafe", "ok", "ok"],
    ["no holds", { held: none }, "unsafe", "unsafe", "ok"], ["they throw", { held: () => { throw new Error("x"); } }, "unsafe", "unsafe", "ok"],
  ];
  for (const [name, o, ...want] of bad) {
    const d = demo(o); d.stop();
    const got = [];
    for (const act of [{ do: "wait" }, { do: "next", policy: "wait" }, { do: "stay" }] as const) got.push(why(await d.c.review(C, act)));
    assert.deepEqual(got, want, name);
    assert.equal(d.posts(), 0);
  }
  // A move that begins while the last read is under way.
  let held = false, asked = 0;
  const d = demo({ held: () => held, folder: async () => { if (++asked === 2) held = true; return FRESH; } }); d.stop();
  assert.equal((await d.c.apply(val(await d.c.review(C, { do: "wait" })), YES)).state, "stale");
  assert.equal(d.posts(), 0);
  const v = val(await d.c.review(C, { do: "stay" }));
  assert.match(JSON.stringify(l.reviewWords(v, d.t)), /doesn't undo a change of login/);
});

test("L15 what is on its way is stored before it leaves; storage that fails holds everything", async () => {
  const store = memory(), key = l.answersKey(S), d = demo({ store }); d.stop();
  const v = val(await d.c.review(C, { do: "wait" }));
  store.down = true;
  assert.equal((await d.c.apply(v, YES)).state, "refused", "not stored, not sent");
  assert.equal(d.posts(), 0);
  store.down = false;
  let seen = "";
  d.there.meanwhile = () => { seen = store.at[key]!; };
  assert.equal((await d.c.apply(val(await d.c.review(C, { do: "wait" })), YES)).state, "done");
  assert.match(seen, /"going":true/, "stored when the desktop got it");
  assert.equal(store.at[key], "{}", "an answer that was heard leaves nothing");
  // The app was closed right there: the next start waits the whole time, once, for that chat only.
  const start = (s: ReturnType<typeof memory>) => l.createLimitClient(d.world.link, createDesktopClient(d.world.link, S), { ...guards(), now: d.clock.now, store: s });
  const crashed = memory({ [key]: seen });
  d.clock.step(l.MAY_ARRIVE_MS - 1000);
  assert.equal(why(await start(crashed).review(C, { do: "stay" })), "pending");
  assert.notEqual(why(await start(crashed).review(IDS.longChat, { do: "stay" })), "pending");
  d.clock.step(l.MAY_ARRIVE_MS + 1);
  assert.equal(why(await start(crashed).review(C, { do: "stay" })), "ok", "a second start doesn't begin it again");
  for (const s of [memory({ [key]: "{oops" }), memory({ [key]: JSON.stringify({ [C]: 1 }) }), Object.assign(memory(), { down: true })]) {
    const c = start(s);
    assert.equal(why(await c.review(C, { do: "stay" })), "pending", "unreadable: any chat may have one");
    d.clock.step(l.MAY_ARRIVE_MS + 1);
    assert.equal(why(await c.review(C, { do: "stay" })), "ok");
  }
  // The clock put back can't make it longer than the time itself.
  const far = start(memory({ [key]: JSON.stringify({ [C]: { until: d.clock.now() + 1e9, going: false } }) }));
  await far.read(C);
  assert.equal(far.pending(C)!.until, d.clock.now() + l.MAY_ARRIVE_MS);
  far.forget(); await Promise.resolve();
  assert.equal(far.pending(C), null);
});

test("L16 a newer limit between the last read and the arrival: said beforehand, and shown after a Wait", async () => {
  const d = demo(), nowS = d.clock.now() / 1000; d.stop();
  const newer = () => d.stop({ since: nowS, offer: [{ slot: 3, label: "Account 3" }] });
  const v = val(await d.c.review(C, { do: "wait" }));
  d.there.meanwhile = newer;
  const end = await d.c.apply(v, YES);
  assert.ok(end.state === "other" && end.now.state.k === "waiting" && end.now.state.since === nowS, "never told as done");
  const stay = val(await d.c.review(C, { do: "stay" }));
  assert.match(JSON.stringify(l.reviewWords(stay, d.t)), /newer limit just then, this ends that wait too/);
  newer(); d.stop({ since: nowS + 1 });
  assert.equal((await d.c.apply(stay, YES)).state, "stale", "one before the last read stops it");
  assert.equal(d.posts(), 1);
});

test("L17 a lost connection isn't called the servers' failure, and without a network no time to try is named", async () => {
  const d = demo(), words = async (lost?: "connection" | "offline") => {
    d.stop({ kind: "server", offer: null, lost });
    const r = val(await d.c.read(C)), row = l.rowOf(r, d.t)!;
    return { title: row.title, rest: [row.line, ...l.byItself(r, d.t)].join(" ") };
  };
  const servers = await words(), lost = await words("connection"), offline = await words("offline");
  assert.match(servers.title, /servers failed/);
  assert.match(lost.title, /lost its connection/);
  for (const x of [servers, lost]) assert.match(x.rest, /tries again by itself .*up to 6 times/);
  assert.match(offline.title, /no network/);
  assert.doesNotMatch(offline.rest, /\d/);
});
