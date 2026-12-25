/**
 * node --test contract/backgroundControls/backgroundControls.check.ts
 *
 * answers.json is the independent side: real_answers.py got it from the real handlers and the real
 * runner.Job. The client is played against it and the mock is held to it. The rest is behaviour, by an id
 * each for the report.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { createDesktopClient, type LinkRequest, type NodeLink, type RunEvent } from "../../shared/node/index.ts";
import * as b from "../../shared/backgroundControls/index.ts";
import { createDemoWorld, IDS, manualClock } from "../mock/index.ts";
import { addBackground, GRACE_MS, STOP_MS, type MockCommand } from "./mock.ts";

interface Said { name: string; level: string; method: string; path: string; sent?: Record<string, unknown>; status: number; body: Record<string, unknown>; connections: number }
const kept = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[]; rests_on: Record<string, unknown> };
const said = (name: string): Said => { const a = kept.answers.find((x) => x.name === name); assert.ok(a, `no answer recorded for "${name}"`); return a; };
const YES = { confirmed: true } as const, S = IDS.studio, C = IDS.shortChat, STOP: b.Act = { do: "stop" }, ON: b.Act = { do: "notice", on: true }, OFF: b.Act = { do: "notice", on: false };
const val = <T>(r: b.BackgroundResult<T>): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const why = (r: b.BackgroundResult<unknown>) => (r.ok ? "ok" : r.problem.kind);
const end = (o: b.Outcome) => (o.state === "refused" ? o.problem.kind : o.state);
const T: b.At = { desktop: "Studio", now: 0, clock: (ms) => new Date(ms).toISOString().slice(11, 16) };
const BUILD: MockCommand = { id: "t1", text: "Build the shop", command: "invented-build --all" }, WATCH: MockCommand = { id: "t2", kind: "monitor", text: "Watch the log", command: "invented-watch" };

/** The phone's storage. `down`: it can't be written, or read. */
function memory(at: Record<string, string> = {}) {
  const s = { at, down: false, async getItem(k: string) { if (s.down) throw new Error("storage"); return s.at[k] ?? null; }, async setItem(k: string, v: string) { if (s.down) throw new Error("storage"); s.at[k] = v; } };
  return s;
}
const FRESH: b.FolderSeen = { ok: true, folder: null, branch: null, basis: "fresh" };
function demo(o: Partial<b.BackgroundOptions> = {}, commands: MockCommand[] = [BUILD, WATCH], turn: { answered?: boolean; capS?: number } = { answered: true }) {
  const clock = manualClock(), world = createDemoWorld({ clock, latencyMs: 0 }), all = addBackground(world), there = all.get(S)!, desk = world.desktop(S), store = memory();
  const job = there.start(C, commands, turn), had: b.BackgroundOptions = { deviceId: async () => (await world.pairing.self()).deviceId, own: async () => null, folder: async () => FRESH, held: () => null, store, now: clock.now, ...o };
  const make = (more: Partial<b.BackgroundOptions> = {}, link: NodeLink = world.link) => b.createBackgroundClient(link, createDesktopClient(link, S), { ...had, ...more });
  const events = () => desk["jobs"].get(job)!.events, at = { nodeId: S, project: "/notes", chatId: C };
  /** As the row makes it: from its key and its event. */
  const ref = (id = "t1", nth = 0): b.CommandRef => {
    const places = events().flatMap((e, i) => (e.type === "background" && (e as { id?: string }).id === id ? [i] : [])), i = places[nth]!;
    return b.refOf(at, { key: `${job}:${i}`, turn: job }, events()[i]!)!;
  };
  const sent = () => world.traffic.filter((r) => r.method === "POST" && r.path.endsWith("/respond")).map((r) => r.body);
  return { clock, world, all, there, desk, store, job, make, c: make(), events, ref, sent, at };
}
type Demo = ReturnType<typeof demo>;

/** A desktop that answers with what the real one said. The page of the chat is this file's own. */
function played(before: string, write: string, after = before) {
  const sent: LinkRequest[] = [], A = "a".repeat(32), run = /run\/([0-9a-f]+)/.exec(said(before).path)![1]!;
  const link: NodeLink = { async request(r) {
    sent.push(r);
    if (r.path === "/node/info") return { status: 200, body: { id: A, name: "Real", level: "admin" } };
    if (r.method === "POST") { const a = said(write); return { status: a.status, body: { now: 1, result: null, ...a.body } }; }
    if (r.path.includes("/run/")) return { status: 200, body: { now: 1, boot: null, result: null, cost: 0, elapsed: 1, session_id: "x", ...said(sent.some((x) => x.method === "POST") ? after : before).body } };
    if (r.path.includes("/queue")) return { status: 200, body: { session_id: "chat", seq: 0, paused: false, items: [] } };
    return { status: 200, body: { session: { id: "chat", title: "Build", project: "/shop", origin: "dashboard" }, turns: [{ id: run, seq: 0, prompt: "Build it", status: "done", started: 1 }], events: [], next_cursor: 0, now: 1 } };
  } };
  const e = (said(before).body.events as RunEvent[])[0]!, ref = b.refOf({ nodeId: A, project: "/shop", chatId: "chat" }, { key: `${run}:0`, turn: run }, e)!;
  return { sent, ref, posts: () => sent.filter((r) => r.method === "POST"), c: b.createBackgroundClient(link, createDesktopClient(link, A), { deviceId: async () => "d", own: async () => null, folder: async () => FRESH, held: () => null, store: memory() }) };
}

test("B01 what the real desktop says is read as it is, and each answer is the body it took", async () => {
  const one = played("read", "stop"), r = val(await one.c.read(one.ref));
  assert.deepEqual([b.commandName(r.command), r.command.state, r.command.kind, r.command.notice, r.others, r.turn, r.waitMin], ["Background command 1", "running", "command", false, 1, "waiting", 120]);
  for (const [act, write, after, state] of [[STOP, "stop", "read after the stop", "done"], [ON, "notice on", "notice on", "done"], [STOP, "stop after it ended", "read after the stop", "other"],
    [STOP, "stop, a second time before it ended", "read", "asked"], [STOP, "stop, and its program takes nothing", "read", "declined"]] as const) {
    const p = played("read", write, after);
    assert.equal(end(await p.c.apply(val(await p.c.review(p.ref, act)), YES)), state, write);
    assert.deepEqual(p.posts().map((x) => [x.path, x.body]), [["/node/api/run/00000000000000000000000000000001/respond", said(write).sent]], write);
  }
  const off = played("notice on", "notice off", "notice off");
  assert.equal(end(await off.c.apply(val(await off.c.review(off.ref, OFF)), YES)), "done");
  assert.deepEqual(off.posts()[0]!.body, said("notice off").sent);
});

test("B02 the mock answers as the real desktop did", async () => {
  const d = demo(), plain = (e: unknown) => (e as RunEvent[]).filter((x) => x.type.startsWith("background"));
  const ask = async (name: string) => {
    const a = said(name), path = a.path.replace(/run\/[0-9a-f]{32}/, `run/${name === "no such turn" ? "e".repeat(32) : d.job}`);
    d.desk.setLevel(a.level as "admin");
    const got = await d.world.link.request({ nodeId: S, method: a.method as "GET", path, ...(a.sent ? { body: a.sent } : {}) }), body = got.body as Record<string, unknown>;
    d.desk.setLevel("admin");
    assert.equal(got.status, a.status, name);
    if (a.status !== 200) { assert.deepEqual(body, a.body, name); return; }
    assert.deepEqual([body.status, body.waiting, body.exited, body.pending, body.noted, plain(body.events)], [a.body.status, a.body.waiting, a.body.exited, a.body.pending, a.body.noted, a.body.events], name);
  };
  for (const n of ["read", "notice on", "notice on again", "notice off", "stop", "stop, a second time before it ended", "an id it doesn't know"]) await ask(n);
  d.clock.step(STOP_MS);
  for (const n of ["read after the stop", "stop after it ended", "notice after it ended", "no request id", "read of the desktop's own chat at run", "stop in the desktop's own chat at run",
    "read of the desktop's own chat at work", "stop in the desktop's own chat at work", "no such turn"]) await ask(n);
});

test("B03 what the words rest on is so on the real desktop, and in the mock", async () => {
  const r = kept.rests_on, one = (k: string) => r[k] as Record<string, unknown>;
  assert.deepEqual(r["what a stop tells the agent's program"], [{ subtype: "stop_task", task_id: "t1" }]);
  assert.equal(r["what a notice tells the agent's program"], 0);
  assert.deepEqual(one("the wait runs out, notice off"), { ends: ["expired"], over: true, messages: 0 });
  assert.deepEqual(one("the wait runs out, notice on for one of two"), { ends: ["expired", "expired"], over: true, messages: 1, sent_by: "mystical:wait", surface: "background", has_the_command: true, mode_or_model_of_its_own: false });
  assert.deepEqual([one("it ended by itself, notice on").messages, one("a new prompt ends the wait").ends, r["a new prompt while the agent works"], r["a turn that waits holds its chat"]], [0, "replaced", false, true]);
  assert.deepEqual(r["the longest wait, in seconds"], [b.WAIT_S, b.WAIT_S, 60]);
  assert.ok(kept.answers.every((a) => a.connections === 0));
  for (const on of [false, true]) {
    const d = demo({}, [BUILD, WATCH], { answered: true, capS: 1200 }), before = d.desk.turnsOf(C).length;
    if (on) d.there.there(d.job, "t1", "on");
    d.clock.step(1_199_000);
    assert.equal(val(await d.c.read(d.ref())).turn, "waiting", "it still holds the chat");
    d.clock.step(2000);
    assert.equal(why(await d.c.read(d.ref())), "over");
    assert.deepEqual(d.events().slice(-2).map((e) => (e as { state?: string }).state), ["expired", "expired"], "both, also the one without the tick");
    assert.equal(d.desk.turnsOf(C).length - before, on ? 1 : 0, "a turn nobody typed, only with the tick");
  }
});

test("B04 nothing leaves without a yes to a review, and a review works once", async () => {
  const d = demo(), v = val(await d.c.review(d.ref(), STOP));
  assert.deepEqual(d.sent(), []);
  assert.equal(end(await d.c.apply({ ...v }, YES)), "invalid", "a copy is no review");
  assert.equal(end(await d.c.apply(v, {} as typeof YES)), "invalid");
  const two = await Promise.all([d.c.apply(v, YES), d.c.apply(v, YES)]);      // a double tap
  assert.deepEqual(two.map(end), ["asked", "invalid"]);
  assert.deepEqual([d.sent().length, d.there.taken], [1, ["stop t1"]]);
  assert.ok(d.c.asked(d.ref()));
  assert.match(b.stateLine(val(await d.c.read(d.ref())), true).title, /Asked to stop/);
  // Two reviews of one act, both agreed to at once: the second finds the first on its way.
  const e = demo(), r = [val(await e.c.review(e.ref(), ON)), val(await e.c.review(e.ref(), ON))] as const;
  assert.deepEqual((await Promise.all(r.map((x) => e.c.apply(x, YES)))).map(end), ["done", "pending"]);
  assert.equal(e.sent().length, 1);
});

test("B05 whatever changed after the review stops it", async () => {
  const change: [string, b.Act, (d: Demo) => void, string][] = [
    ["it ended", STOP, (d) => d.there.finish(d.job, "t1"), "stale"], ["the agent went on", STOP, (d) => d.there.finish(d.job, "t2"), "stale"], ["the notice was set there", STOP, (d) => d.there.there(d.job, "t1", "on"), "stale"],
    ["the notice was set there already", ON, (d) => d.there.there(d.job, "t1", "on"), "stale"], ["a prompt was queued", STOP, (d) => { d.desk.queueThere(C, "Next"); }, "stale"],
    ["its id went to a newer one", STOP, (d) => { d.there.finish(d.job, "t1"); d.there.start(C, [BUILD]); }, "stale"],
    ["somebody wrote in the chat", STOP, (d) => { void d.world.link.request({ nodeId: S, method: "POST", path: "/node/api/run", body: { session_id: C, project: "/notes", prompt: "Go on" } }); }, "over"],
    ["the desktop was restarted", STOP, (d) => d.desk.restart(), "over"], ["a new list", STOP, (d) => d.desk.newList(d.job), "stale"], ["the access was lowered", STOP, (d) => d.desk.setLevel("work"), "access"],
    ["the chat was moved", STOP, (d) => { d.desk["chats"].get(C)!.chat.project = "/shop"; }, "stale"], ["unpaired there", STOP, (d) => d.desk.removeDevice(), "refused"],
    ["another machine answers", STOP, (d) => { d.world.impostors.add(S); }, "wrong_machine"], ["the desktop is away", STOP, (d) => { d.world.down.add("lan"); d.world.down.add("tailscale"); }, "unreachable"],
  ];
  for (const [name, act, f, want] of change) {
    const d = demo(), v = val(await d.c.review(d.ref(), act));
    f(d);
    const taken = d.there.taken.length;
    assert.equal(end(await d.c.apply(v, YES)), want, name);
    assert.deepEqual([d.sent().length, d.there.taken.length - taken], [0, 0], `${name}: nothing sent`);
  }
});

test("B06 it ends right after the request: said as it is, and never as this phone's doing", async () => {
  const d = demo(), v = val(await d.c.review(d.ref(), STOP));
  d.there.meanwhile = () => d.there.finish(d.job, "t1");
  const o = await d.c.apply(v, YES);
  assert.equal(end(o), "other");
  assert.match(b.outcomeWords(o, STOP, T).body, /It finished\. Your answer changed nothing/);
  const s = demo(), w = val(await s.c.review(s.ref(), STOP));
  s.there.deaf = true;
  assert.equal(end(await s.c.apply(w, YES)), "declined");
});

test("B07 the target is exact: ids only, an id that came back, a restart, another desktop, a row of old", async () => {
  const d = demo();
  assert.equal(b.refOf(d.at, { key: `${d.job}:1`, turn: d.job }, { type: "tool", id: "t1" } as RunEvent), null);
  for (const key of [`${d.job}:`, `${d.job}:x`, `${d.job}:1:2`, "other:1", ""]) assert.equal(b.refOf(d.at, { key, turn: d.job }, { type: "background", id: "t1" } as RunEvent), null, key);
  for (const id of ["", "a b", "a:b", "x".repeat(129), 4, null]) assert.equal(b.refOf(d.at, { key: `${d.job}:1`, turn: d.job }, { type: "background", id } as unknown as RunEvent), null, String(id));
  // What a row says is never what finds it: another title or cleaned text gives the same target.
  const row = { key: d.ref().jobId + ":" + d.ref().place, turn: d.job };
  assert.deepEqual(b.refOf(d.at, { ...row, title: "Something else", note: "x" } as typeof row, d.events()[d.ref().place]!), d.ref());
  const old = d.ref();
  d.there.finish(d.job, "t1");
  d.there.start(C, [BUILD]);      // the same id and the same words, once more
  assert.equal(val(await d.c.read(old)).command.state, "ended");
  assert.equal(why(await d.c.review(old, STOP)), "unsafe", "the old row can't answer for the new one");
  assert.equal(val(await d.c.read(d.ref("t1", 1))).command.state, "running");
  // An id given again while the first is open.
  const e = demo(), first = e.ref();
  e.there.start(C, [{ ...BUILD, text: "Another" }]);
  assert.equal(val(await e.c.read(first)).command.state, "replaced");
  assert.equal(why(await e.c.review(first, STOP)), "unsafe");
  for (const bad of [{ ...e.ref("t2"), print: "0" }, { ...e.ref("t2"), taskId: "t1" }, { ...e.ref("t2"), place: 0 }]) assert.equal(why(await e.c.review(bad, STOP)), "unsafe");
  assert.equal(why(await e.c.review({ ...e.ref("t2"), nodeId: IDS.laptop }, STOP)), "invalid");
  assert.equal(why(await e.c.review({ ...e.ref("t2"), jobId: "../sessions" }, STOP)), "invalid");
  assert.equal(why(await e.c.review({ ...e.ref("t2"), project: "/shop" }, STOP)), "unsafe");
  assert.equal(why(await e.c.review({ ...e.ref("t2"), jobId: "e".repeat(32) }, STOP)), "over");
  assert.equal(why(await e.c.review({ ...e.ref("t2"), chatId: IDS.longChat, project: "/shop" }, STOP)), "over");
  assert.deepEqual([d.sent(), e.sent()], [[], []]);
});

test("B08 a lost reply is never sent again, and holds that command for as long as it can arrive", async () => {
  for (const what of ["reply", "request"] as const) {
    const d = demo(), v = val(await d.c.review(d.ref(), ON));
    d.world.lose(what);
    const o = await d.c.apply(v, YES), after = await d.c.read(d.ref());
    assert.equal(end(o), what === "reply" ? "done" : "unsure");
    if (o.state === "done") { assert.equal(o.heard, false); assert.match(b.outcomeWords(o, ON, T).body, /reply got lost.*wasn't sent again/); }
    assert.equal(val(after).command.notice, what === "reply");
    assert.equal(d.sent().length, 1);
    assert.equal(why(await d.c.review(d.ref(), what === "reply" ? OFF : ON)), "pending");
    assert.equal(why(await d.c.review(d.ref("t2"), ON)), "ok", "another command isn't held");
    assert.equal(why(await d.c.review(d.ref(), STOP)), "ok", "a stop isn't held up by it");
    // The app is opened again, and it still knows.
    const again = d.make();
    assert.equal(why(await again.review(d.ref(), OFF)), "pending");
    d.clock.step(b.MAY_ARRIVE_MS + 1);
    assert.notEqual(why(await again.review(d.ref(), ON)), "pending");
    assert.equal(d.sent().length, 1, "nothing goes by itself");
  }
  const s = demo(), v = val(await s.c.review(s.ref(), STOP));
  s.world.lose("reply");
  assert.equal(end(await s.c.apply(v, YES)), "unsure", "it hasn't ended yet, and nobody said that it was taken");
  assert.deepEqual([why(await s.c.review(s.ref(), STOP)), why(await s.c.review(s.ref(), ON))], ["pending", "pending"]);
});

test("B09 what is on its way is stored first, survives a kill, and a broken storage is a no", async () => {
  const d = demo(), v = val(await d.c.review(d.ref(), STOP)), key = b.storeKey(S), one = (x: Demo, a: object) => JSON.stringify({ [`${x.job}/${x.ref().place}/stop`]: a });
  let seen = "";
  d.there.meanwhile = () => { seen = d.store.at[key]!; };
  await d.c.apply(v, YES);
  assert.equal(seen, one(d, { until: d.clock.now() + b.MAY_ARRIVE_MS, going: true }), "a turn, a place and a time, no words");
  await new Promise((ok) => setImmediate(ok));
  assert.equal(d.store.at[key], "{}", "the reply cleared it");
  // Killed while it was on its way: the full time from the next start, once.
  const k = demo(), store = memory({ [key]: one(k, { until: 1, going: true }) });
  assert.equal(why(await k.make({ store }).review(k.ref(), STOP)), "pending");
  k.clock.step(b.MAY_ARRIVE_MS + 1);
  assert.equal(why(await k.make({ store }).review(k.ref(), STOP)), "ok");
  const e = demo(), w = val(await e.c.review(e.ref(), STOP));
  e.store.down = true;
  assert.equal(end(await e.c.apply(w, YES)), "unsafe");
  assert.deepEqual(e.sent(), []);
  for (const text of ["{", "[]", '{"a":1}', '{"a":{"until":"x","going":false}}']) { const x = demo({ store: memory({ [key]: text }) }); assert.equal(why(await x.c.review(x.ref(), STOP)), "pending", text); }
  // A clock put back can't stretch it.
  const f = demo(), far = f.make({ store: memory({ [key]: one(f, { until: 9e15, going: false }) }) });
  assert.equal(why(await far.review(f.ref(), STOP)), "pending");
  f.clock.step(b.MAY_ARRIVE_MS + 1);
  assert.equal(why(await far.review(f.ref(), STOP)), "ok");
});

test("B10 what can start a turn asks #70 and #74, and what can't doesn't", async () => {
  const bad: [string, Partial<b.BackgroundOptions>][] = [["the queue can't hold its worktree", { folder: async () => ({ ok: false, why: "queue" }) }], ["the folder is gone", { folder: async () => ({ ok: false, why: "gone" }) }],
    ["only a saved folder", { folder: async () => ({ ok: true, folder: null, branch: null, basis: "saved" }) }], ["it throws", { folder: async () => { throw new Error("x"); } }], ["an open change of login", { held: () => ({ until: 1 }) }],
    ["the holds can't be asked", { held: () => { throw new Error("x"); } }], ["no guard was handed in", { held: undefined as never, folder: undefined as never }]];
  for (const [name, o] of bad) {
    const d = demo(o);
    assert.equal(why(await d.c.review(d.ref(), ON)), "unsafe", name);
    d.desk.queueThere(C, "Next");
    assert.equal(why(await d.c.review(d.ref(), STOP)), "unsafe", `${name}: also while another command runs`);
    // Also the last one, with an empty queue, a paused one, and one that can't be read.
    for (const queue of ["empty", "paused", "waits", "unreadable"]) {
      const l = demo(o, [BUILD]);
      if (queue === "paused") l.desk.pauseQueue(C, true);
      if (queue === "paused" || queue === "waits") l.desk.queueThere(C, "Next");
      if (queue === "unreadable") l.desk.lacks.add("queue");
      const got = await l.c.review(l.ref(), STOP);
      assert.ok(!got.ok && got.problem.kind === "unsafe" && /Stop it on the desktop instead/.test(got.problem.message), `${name}, ${queue}`);
      assert.deepEqual(l.sent(), []);
    }
    d.there.there(d.job, "t1", "on");
    assert.equal(why(await d.c.review(d.ref(), OFF)), "ok", `${name}: taking the message away always works`);
    assert.deepEqual(d.sent(), []);
  }
  // A hold that comes between the review and the yes, or during the very last read.
  let holds = false;
  const d = demo({ held: () => holds }), v = val(await d.c.review(d.ref(), ON));
  holds = true;
  assert.equal(end(await d.c.apply(v, YES)), "stale");
  let asks = 0;
  const e = demo({ held: () => ++asks === 3 });
  assert.equal(end(await e.c.apply(val(await e.c.review(e.ref(), ON)), YES)), "stale");
  assert.deepEqual([asks, d.sent(), e.sent()], [3, [], []]);
  // The queue can't be read: the review says so, and an open change still bars it.
  const q = demo({}, [BUILD]); q.desk.lacks.add("queue");
  const w = val(await q.c.review(q.ref(), STOP));
  assert.equal(w.seen.queued, null);
  assert.match(b.reviewWords(w, T).cares.join(" "), /can't see whether a prompt waits/);
  assert.equal(why(await q.make({ held: () => ({}) }).review(q.ref(), STOP)), "unsafe");
});

test("B11 whose chat it is: the desktop's own only at full access, at run only this phone's newest turn, another machine's never", async () => {
  const d = demo();
  d.desk.setLevel("work");
  assert.equal(why(await d.c.read(d.ref())), "access");
  Object.assign(d.desk["chats"].get(C)!.chat, { origin: `node:${d.desk.device!.id}` });
  const w = val(await d.c.review(d.ref(), STOP));
  assert.equal(w.seen.queued, null, "work can't read a queue");
  d.desk.setLevel("run");
  assert.equal(end(await d.c.apply(w, YES)), "access");
  assert.equal(why(await d.c.read(d.ref())), "access", "and no record of it here");
  const own = d.make({ own: async () => ({ project: "/notes", turn: d.job }) }), r = val(await own.read(d.ref()));
  assert.deepEqual([r.title, r.blindToChat, r.command.state], ["", true, "running"]);
  assert.equal(why(await own.review(d.ref(), ON)), "unsafe");
  assert.match(own.cannot(ON, r)!, /which folder/);
  assert.match(own.cannot(STOP, r)!, /which folder.*Stop it on the desktop/);
  assert.equal(why(await own.review(d.ref(), STOP)), "unsafe");
  d.there.there(d.job, "t1", "on");
  assert.equal(end(await own.apply(val(await own.review(d.ref(), OFF)), YES)), "done");
  assert.equal(why(await d.make({ own: async () => ({ project: "/notes", turn: "f".repeat(32) }) }).read(d.ref())), "over");
  assert.equal(why(await d.make({ own: async () => ({ project: "/shop", turn: d.job }) }).read(d.ref())), "access");
  for (const more of [{ origin: `mirror:${"9".repeat(32)}` }, { node: "9".repeat(32) }]) {
    const m = demo();
    Object.assign(m.desk["chats"].get(C)!.chat, more);
    assert.equal(why(await m.c.read(m.ref())), "unsafe", JSON.stringify(more));
  }
});

test("B17 a stop: what changed between the review and the request", async () => {
  // The hold and the folder are looked at after the turn is read again, and the hold once more right before the request.
  const cases: [string, (at: { held: boolean; folder: b.FolderSeen }, d: Demo) => void, string][] = [
    ["a hold", (s) => { s.held = true; }, "stale"], ["the folder is gone", (s) => { s.folder = { ok: false, why: "gone" }; }, "stale"], ["the folder can't be read", (s) => { s.folder = { ok: false, why: "unverified" }; }, "stale"],
    ["a prompt was queued", (_s, d) => { d.desk.queueThere(C, "Next"); }, "stale"], ["the queue can't be read any more", (_s, d) => { d.desk.lacks.add("queue"); }, "stale"], ["the access was lowered", (_s, d) => d.desk.setLevel("run"), "access"],
    ["the desktop was restarted", (_s, d) => d.desk.restart(), "over"], ["nothing", () => {}, "asked"]];
  for (const [name, f, want] of cases) {
    const s = { held: false, folder: FRESH }, d: Demo = demo({ held: () => s.held, folder: async () => s.folder }, [BUILD]), v: b.Review = val(await d.c.review(d.ref(), STOP));
    f(s, d);
    assert.equal(end(await d.c.apply(v, YES)), want, name);
    assert.equal(d.sent().length, want === "asked" ? 1 : 0, name);
  }
  // It arrives while the last folder check is under way.
  let late = false, folders = 0;
  const h = demo({ held: () => late, folder: async () => { if (++folders === 2) late = true; return FRESH; } }, [BUILD]);
  assert.equal(end(await h.c.apply(val(await h.c.review(h.ref(), STOP)), YES)), "stale");
  assert.deepEqual([folders, h.sent()], [2, []]);
});

test("B19 the other command ends before this stop arrives: its folder and hold were looked at, or it never left", async () => {
  assert.deepEqual(kept.rests_on["the other one was stopped before this stop arrived"], { "taken all the same": true, "commands left": 0, "still waits": false });
  assert.deepEqual(kept.rests_on["the other one finished before this stop arrived"], { "taken all the same": true });
  const WORKTREE: Partial<b.BackgroundOptions> = { folder: async () => ({ ok: false, why: "queue" }) }, HELD: Partial<b.BackgroundOptions> = { held: () => ({}) };
  for (const how of ["stopped at the desktop", "finished"] as const) for (const [name, o] of [["checked", {}], ["worktree", WORKTREE], ["hold", HELD]] as const) {
    const d = demo(o); let folders = 0;
    // On its way: the last read said that t2 runs, and it ends before the request is there.
    const link: NodeLink = { ...d.world.link, async request(r) {
      if (r.method === "POST" && r.path.endsWith("/respond")) { if (how === "finished") d.there.finish(d.job, "t2"); else { d.there.there(d.job, "t2", "stop"); d.clock.step(STOP_MS + 1); } d.desk.queueThere(C, "Next"); }
      return d.world.link.request(r);
    } };
    const c = d.make({ folder: async (...a) => { folders++; return o === WORKTREE ? WORKTREE.folder!(...a) : FRESH; } }, link), before = d.desk.turnsOf(C).length, v = await c.review(d.ref(), STOP);
    if (name !== "checked") { assert.ok(!v.ok && v.problem.kind === "unsafe" && /Stop it on the desktop instead/.test(v.problem.message)); assert.deepEqual(d.sent(), []); continue; }
    assert.equal(val(v).seen.others, 1);
    assert.match(b.reviewWords(val(v), T).facts.map((x) => x[1]).join(" "), /one other command\. If nothing else runs any more when this stop arrives, the turn ends and the chat is free/);
    assert.match(b.reviewWords(val(v), T).cares.join(" "), /can start a turn by itself/);
    assert.equal(end(await c.apply(val(v), YES)), "asked");
    assert.deepEqual([folders, d.sent().length], [2, 1], "looked at for the review and once more before the request");
    if (how === "finished") continue;       // the agent is awake again, and its turn ends when it is done
    d.clock.step(STOP_MS + GRACE_MS + 1);
    assert.equal(why(await d.c.read(d.ref())), "over");
    assert.equal(d.desk.turnsOf(C).length, before + 1, "the chat got free and the prompt started, in the folder that was checked");
  }
  // Two phones, neither of which knows of the other, at the same moment.
  for (const o of [{}, WORKTREE]) {
    const d = demo(o), one = d.make({ store: memory() }), two = d.make({ store: memory() }), before = d.desk.turnsOf(C).length;
    const r: [b.BackgroundResult<b.Review>, b.BackgroundResult<b.Review>] = [await one.review(d.ref("t1"), STOP), await two.review(d.ref("t2"), STOP)];
    if (o === WORKTREE) { assert.deepEqual([r.map(why), d.sent()], [["unsafe", "unsafe"], []]); continue; }
    assert.deepEqual((await Promise.all([one.apply(val(r[0]), YES), two.apply(val(r[1]), YES)])).map(end), ["asked", "asked"]);
    d.desk.queueThere(C, "Next");
    d.clock.step(STOP_MS + GRACE_MS + 1);
    assert.equal(why(await d.c.read(d.ref())), "over");
    assert.equal(d.desk.turnsOf(C).length, before + 1);
  }
});

test("B18 what starts in a chat that gets free is so on the real desktop, and no read here would show it all", async () => {
  const r = kept.rests_on;
  assert.deepEqual(r["phone's own chat, queued at the desktop"], ["queued"]);
  assert.deepEqual(["run", "work", "admin"].map((l) => said(`queue of the phone's own chat at ${l}`).status), [403, 403, 200]);
  assert.deepEqual(r["the last command was stopped, a prompt waited"], { "before the turn ended": [], after: ["Next"], "no command left": true });
  assert.deepEqual(r["a chat gets free with an empty queue and a goal"], { "goes on": true, surface: "goal", sent_by: "mystical:goal", prompts: 1 });
  assert.deepEqual(r["the same id in two turns"], { told: [1, 0] });
  assert.deepEqual(r["the same id twice in one turn: what it names"], ["Newer"]);
  assert.equal(said("stop after a restart").status, 404);
  // Below full access the queue stays unread, and a stop of the last command still needs the folder.
  const d = demo({}, [BUILD]);
  Object.assign(d.desk["chats"].get(C)!.chat, { origin: `node:${d.desk.device!.id}` });
  d.desk.queueThere(C, "Next");
  d.desk.setLevel("work");
  assert.equal(val(await d.c.review(d.ref(), STOP)).seen.queued, null);
  assert.equal(why(await d.make({ folder: async () => ({ ok: false, why: "queue" }) }).review(d.ref(), STOP)), "unsafe");
  d.desk.setLevel("run");
  const own = d.make({ own: async () => ({ project: "/notes", turn: d.job }), folder: async () => ({ ok: false, why: "unverified" }) });
  assert.match(own.cannot(STOP, val(await own.read(d.ref())))!, /prompt could start.*Stop it on the desktop/);
  assert.equal(why(await own.review(d.ref(), STOP)), "unsafe");
  assert.deepEqual(d.sent(), []);
  // Without a storage at all nothing goes.
  const n = demo({ store: undefined as never });
  assert.equal(why(await n.c.review(n.ref(), STOP)), "pending");
  n.clock.step(b.MAY_ARRIVE_MS + 1);
  assert.equal(end(await n.c.apply(val(await n.c.review(n.ref(), STOP)), YES)), "unsafe");
  assert.deepEqual(n.sent(), []);
});

test("B12 leaving and unpairing drop what hasn't gone out", async () => {
  const d = demo(), v = val(await d.c.review(d.ref(), STOP));
  const going = d.c.apply(v, YES);
  d.c.leave();
  assert.equal(end(await going), "left");
  const asked = d.c.review(d.ref(), STOP);
  d.c.leave();
  assert.equal(why(await asked), "left");
  assert.deepEqual([d.sent(), d.c.pending(d.ref(), "stop")], [[], null]);
  const e = demo(), w = val(await e.c.review(e.ref(), ON));
  e.world.lose("request");
  await e.c.apply(w, YES);
  e.c.forget();
  await new Promise((ok) => setImmediate(ok));
  assert.equal(e.store.at[b.storeKey(S)], "{}");
  assert.equal(why(await e.c.review(e.ref(), STOP)), "left");
  assert.equal(e.sent().length, 1);
});

test("B13 no command, path, output or key is in anything a screen gets", async () => {
  const secret = { id: "t1", text: "curl -H 'Bearer PRIVATE' /home/you/x", command: "SHOP_KEY=PRIVATE invented-build /home/you/x" }, d = demo({}, [secret, WATCH]);
  const v = val(await d.c.review(d.ref(), STOP)), on = val(await d.c.review(d.ref(), ON)), o = await d.c.apply(v, YES);
  const all = JSON.stringify([v, on, o, d.ref(), b.stateLine(v.seen, false), b.byItself(v.seen), b.reviewWords(v, T), b.reviewWords(on, T), b.outcomeWords(o, STOP, T), d.store.at]);
  assert.ok(!/PRIVATE|curl|\/home|SHOP_KEY|invented/.test(all), all);
  assert.equal(b.commandName(v.seen.command), "Background command 1");
  // Plain words are no better: nothing about a command that somebody wrote is shown or read out.
  const plain = "PLAINMARK talk to Robin about the merger", e = demo({}, [{ id: "t1", text: plain, command: plain }, { id: "t2", kind: "monitor", text: plain, command: "x" }]);
  const seen: unknown[] = [];
  for (const act of [STOP, ON]) for (const id of ["t1", "t2"]) {
    const r = val(await e.c.review(e.ref(id), act));
    seen.push(r, b.commandName(r.seen.command), b.stateLine(r.seen, false), b.byItself(r.seen), b.reviewWords(r, T), b.manageLabel(plain), b.manageLabel(b.commandName(r.seen.command)));
    if (id === "t2") { const done = await e.c.apply(r, YES); seen.push(done, b.outcomeWords(done, act, T)); }
  }
  assert.ok(!/PLAINMARK|Robin|merger/.test(JSON.stringify([seen, e.store.at])));
  assert.match(JSON.stringify(e.events()), /PLAINMARK/, "the turn's own events are left as they came");
  assert.equal(b.manageLabel("Background monitor 2"), "Stop or change background monitor 2");
  for (const t of [undefined, "", plain, `Background command 2 ${plain}`, "Background command"]) assert.equal(b.manageLabel(t), "Stop or change this background command");
});

test("B14 a review says what it does, what it starts and what it can't see", async () => {
  const d = demo(), stop = b.reviewWords(val(await d.c.review(d.ref(), STOP)), T), on = b.reviewWords(val(await d.c.review(d.ref(), ON)), T);
  assert.match(JSON.stringify(stop), /Background command 1 of this turn.*Studio, project notes.*isn't woken.*one other command/);
  assert.match(on.cares.join(" "), /nothing finishes for 2 hours.*starts a new turn.*cost usage.*repeats the command/);
  assert.match(b.byItself(val(await d.c.read(d.ref()))).join(" "), /stops the command, whatever is set here.*A new message you send ends the wait/);
  d.there.there(d.job, "t1", "on");
  assert.match(JSON.stringify(b.reviewWords(val(await d.c.review(d.ref(), OFF)), T).facts), /still stops the command, and the agent isn't told/);
  const work = demo({}, [BUILD], { capS: 1200 }), r = val(await work.c.review(work.ref(), STOP));
  assert.deepEqual([r.seen.turn, r.seen.waitMin], ["working", 20]);
  assert.match(JSON.stringify(b.reviewWords(r, T)), /goes on with its turn/);
  const q = demo(); q.desk.queueThere(C, "Next");
  assert.match(b.reviewWords(val(await q.c.review(q.ref(), STOP)), T).cares.join(" "), /A prompt waits.*starts by itself/);
  const last = demo({}, [BUILD]);
  assert.match(b.reviewWords(val(await last.c.review(last.ref(), STOP)), T).cares.join(" "), /goal or flow.*can start a turn by itself/);
});

test("B15 a stopped last command frees the chat after a moment, and one that ends by itself wakes the agent", async () => {
  const d = demo({}, [BUILD]);
  await d.c.apply(val(await d.c.review(d.ref(), STOP)), YES);
  d.clock.step(STOP_MS + 1);
  const r = val(await d.c.read(d.ref()));
  assert.deepEqual([r.command.end, r.turn], ["stopped", "closing"]);
  d.clock.step(GRACE_MS);
  assert.equal(why(await d.c.read(d.ref())), "over");
  const e = demo({}, [BUILD]);
  e.there.finish(e.job, "t1");
  assert.equal(val(await e.c.read(e.ref())).turn, "working");
});

test("B16 it asks only what it needs, and no release file knows the mock", async () => {
  const d = demo();
  await d.c.apply(val(await d.c.review(d.ref(), STOP)), YES);
  await d.c.apply(val(await d.c.review(d.ref("t2"), ON)), YES);
  const seen = new Set(d.world.traffic.map((r) => `${r.method} ${r.path.split("?")[0]!.replace(/[0-9a-f]{32}/, "ID")}`));
  assert.deepEqual([...seen].sort(), ["GET /node/api/queue", "GET /node/api/run/ID", "GET /node/api/sessions/ID", "GET /node/info", "POST /node/api/run/ID/respond"]);
  assert.deepEqual(d.sent(), [{ request_id: "bg:t1", behavior: "deny" }, { request_id: "bg:t2", behavior: "allow", answers: [{ header: "notify", labels: ["on"] }] }]);
  const root = new URL("../../", import.meta.url);
  for (const dir of ["shared/backgroundControls/", "mobile/src/backgroundControls/"]) for (const f of readdirSync(new URL(dir, root))) {
    const text = readFileSync(new URL(dir + f, root), "utf8");
    for (const [, from] of text.matchAll(/ from "([^"]+)"/g)) assert.match(from!, /^\.\/|^\.\.\/node\/index\.ts$|^\.\.\/sidebar$|^\.\.\/chatLinks\/holds$|^\.\.\/\.\.\/\.\.\/shared\/(node|backgroundControls)\/index\.ts$|^react(-native(-safe-area-context)?)?$/, `${f}: ${from}`);
    assert.ok(!/console\.|Clipboard/.test(text), f);
  }
});
