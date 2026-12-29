/* node --import ./shared/themes/extless.mjs --test mobile/src/controls/agent.check.ts
   A chat never changes its agent or login from the controls, and after the review moved one
   everything known of it is asked anew. Over the real client of shared/profiles: needs that and
   contract/profiles beside what controls.check.ts needs. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { IDS, manualClock } from "../../../contract/mock/index.ts";
import { createProfilesDemo } from "../../../contract/profiles/mock.ts";
import { createMystical, type Chat, type Profile } from "../../../shared/node/index.ts";
import { createProfilesClient, MAY_ARRIVE_MS, openHolds } from "../../../shared/profiles/index.ts";
import { agentChange, goesTo, sayLogin, whoRuns } from "./agent.ts";
import { needsWord, riskOf } from "./options.ts";
import { createPhoneControls } from "./phone.ts";

const S = IDS.studio, C = IDS.shortChat;
/** AsyncStorage, over one or more starts of the app. */
const memory = (had: Record<string, string> = {}) => ({ had, fails: false, async getItem(k: string) { return this.had[k] ?? null; }, async setItem(k: string, v: string) { if (this.fails) throw new Error("full"); this.had[k] = v; } });
async function setup(storage = memory(), before?: { clock: ReturnType<typeof manualClock>; world: ReturnType<typeof createProfilesDemo>["world"]; profiles: ReturnType<typeof createProfilesDemo>["profiles"] }) {
  const clock = before?.clock ?? manualClock(), { world, profiles } = before ?? createProfilesDemo({ clock, latencyMs: 0 }), app = createMystical(world);
  const holds = openHolds({ storage, now: clock.now, machines: async () => [S] });
  await holds.ready;
  const controls = createPhoneControls({ app, queueTarget: () => ({ state: "exact" }), holds, now: clock.now, chatThere: (_n, id) => review.chat(id) }), d = controls.app.desktop(S), there = profiles.get(S)!, desk = world.desktop(S);
  await d.connect();
  const review = createProfilesClient(world.link, app.desktop(S)), held = controls.holding(review);
  const posts = (path: string) => world.traffic.filter((r) => r.method === "POST" && r.path.includes(path)).length;
  const row = async (id: string): Promise<Chat> => { const got = await d.chats(); assert.ok(got.ok); return got.value.sessions.find((c) => c.id === id)!; };
  /** Somebody at the desktop put it there. */
  const put = (id: string, profile: string | null) => { Object.assign(desk["chats"].get(id)!.chat, { profile_id: profile, permission_mode: null }); };
  const pick = async (id: string, to: string | null) => {
    const chat = await row(id), page = await d.chat(id, { tail: 1 }), profile: Profile | null = to ? there.get(to)! : null, p = { profile };
    assert.ok(page.ok);
    const shown = riskOf({ turn: { id: page.value.turns.at(-1)?.id ?? null, state: "ended" }, cards: [] } as never);
    return controls.pick(S, chat, { still: () => true, desktop: "Studio", pick: p, was: { model: null, mode: null, effort: null, profile: chat.profile_id ?? null }, ...(needsWord(p) ? { shown } : {}) });
  };
  const send = (id: string, key: string, more: object = {}) => d.send({ chatId: id, project: "/notes", prompt: "Hello", key, ...more });
  const move = async (id: string, to: string) => {
    const m = await review.reviewMove(id, to);
    assert.ok(m.ok);
    const got = await review.move(m.value, "whole", { confirmed: true });
    assert.ok(got.state !== "refused" && got.state !== "stale");
    controls.moved({ nodeId: S, chatId: id, chat: got.now });
    return got;
  };
  const settle = () => new Promise((ok) => setTimeout(ok, 20));
  return { clock, world, profiles, storage, holds, held, app, controls, d, there, desk, review, posts, row, put, pick, send, move, settle };
}

test("who runs a chat: only what the chat and its profile both say", () => {
  const p = (id: string, agent: string, account = "") => ({ id, name: id, agent, account, model: "", mode: "default", effort: "" });
  const all = [p("a", "claude"), p("b", "claude", "2"), p("x", "codex"), p("y", "codex", "work")], [a, b, x, y] = all;
  const claude = whoRuns({ agent: "claude", account: "", profile_id: null }, all), codex = whoRuns({ agent: "codex", account: "", profile_id: "x" }, all);
  assert.deepEqual([null, a!, b!, x!, y!].map((to) => agentChange(claude, to)), ["same", "same", "login", "other", "other"]);
  assert.deepEqual([a!, null, { ...a!, account: "1" }].map((to) => agentChange(whoRuns({ agent: "claude", account: "2", profile_id: "b" }, all), to)), ["login", "login", "login"], "None is the default login");
  assert.equal(agentChange(claude, { ...a!, account: "1" }), "same", "the default by its other name");
  for (const account of ["x", "0", undefined]) assert.equal(agentChange(claude, { ...b!, account } as never), "unknown");
  assert.doesNotMatch(sayLogin(goesTo(y!)!), /work/);
  assert.deepEqual([null, a!, b!, x!, y!].map((to) => agentChange(codex, to)), ["other", "other", "other", "same", "other"], "None is Claude");
  assert.equal(agentChange(codex, { ...x!, account: undefined } as never), "unknown");
  assert.equal(agentChange(null, a!), "unknown");
  for (const row of [null, { agent: undefined, profile_id: null }, { agent: "claude" }, { agent: "codex", account: "", profile_id: null }, { agent: "codex", profile_id: "x" }, { agent: "codex", account: "", profile_id: "y" }, { agent: "claude", account: "", profile_id: "x" }, { agent: "claude", account: "", profile_id: "gone" }, { agent: "claude", account: "", profile_id: "b" }, { agent: "claude", profile_id: null }]) {
    assert.equal(whoRuns(row, all), null, JSON.stringify(row));
  }
  assert.equal(whoRuns({ agent: "claude", profile_id: null }, null), null);
});

test("None or a Claude profile in a chat on Codex sends nothing, with Experimental on or off, whatever its past", async () => {
  const { put, pick, posts, desk, d, there } = await setup();
  const fresh = await d.createChat({ project: "/notes" });
  assert.ok(fresh.ok);
  desk["chats"].get(IDS.editorChat)!.turns = []; // from VS Code, and nothing ran here yet
  for (const on of [true, false]) {
    desk.experimental = on;
    for (const id of [C, IDS.editorChat, fresh.value.id]) {
      put(id, "p_codex");
      for (const to of [null, "p_careful", "p_free"]) assert.equal((await pick(id, to)).state, "review");
      put(id, null);
      assert.equal((await pick(id, "p_codex")).state, "review");
    }
  }
  assert.deepEqual([posts("session/profile"), there.handoffs.size], [0, 0]);
  for (const id of [C, IDS.editorChat, fresh.value.id]) {
    for (const to of ["p_careful", null]) assert.equal((await pick(id, to)).state, "set", "the same agent's stay a plain pick");
  }
  assert.equal(posts("session/profile"), 6);
});

test("another login of the same agent goes to the review, another profile of that login doesn't", async () => {
  const { put, pick, posts, there, desk } = await setup(), codex = there.get("p_codex")!;
  desk.spec.profiles = [...there.profiles, { ...codex, id: "p_work", name: "Codex at work", account: "work" }, { ...codex, id: "p_plan", name: "Codex, careful", mode: "default" }];
  put(C, "p_codex");
  assert.equal((await pick(C, "p_work")).state, "review");
  assert.equal(posts("session/profile"), 0);
  assert.equal((await pick(C, "p_plan")).state, "set");
});

test("what the screen remembers doesn't count: the desktop is asked again, and no way around it", async () => {
  const { controls, put, posts, row, there, d, send, app } = await setup(), chat = await row(C), was = { model: null, mode: null, effort: null, profile: "p_careful" };
  assert.equal(chat.agent, "claude");
  put(C, "p_codex"); // since that list was read
  const careful = there.get("p_careful")!;
  assert.equal((await controls.pick(S, chat, { still: () => true, desktop: "Studio", pick: { profile: careful }, was })).state, "review");
  for (const to of [careful, null]) {
    const got = await d.controls.chooseProfile(chat, to, { confirmed: true });
    assert.ok(!got.ok && /Change agent/.test(got.problem.message));
  }
  const sent = await send(C, "draft-0001", { profile: careful });
  assert.ok(!sent.ok && /Change agent/.test(sent.problem.message));
  // An answer that leaves the agent out, or can't be read, is no evidence either.
  put(C, "p_careful");
  const { history } = d.controls;
  for (const rows of [(await history({ archived: true })), { ok: false, problem: { kind: "desktop", message: "no" } }] as Awaited<ReturnType<typeof history>>[]) {
    d.controls.history = async () => (rows.ok ? { ok: true, value: rows.value.map(({ agent, ...c }) => c) } : rows);
    assert.equal((await controls.pick(S, chat, { still: () => true, desktop: "Studio", pick: { profile: there.get("p_careful")! }, was })).state, "refused");
    assert.ok(!(await send(C, "draft-0002", { profile: careful })).ok);
  }
  d.controls.history = history;
  assert.deepEqual([posts("session/profile"), posts("run")], [0, 0]);
  // Moved in the very moment of the write: no compare there, so it is asked about after.
  const raw = app.desktop(S).controls, choose = raw.chooseProfile;
  raw.chooseProfile = async (...a) => { const got = await choose(...a); put(C, "p_codex"); return got; };
  const late = await controls.pick(S, chat, { still: () => true, desktop: "Studio", pick: { profile: careful }, was });
  assert.ok(late.state === "other" && /another agent/.test(late.ask!) && controls.modes.blocked(S, C));
});

test("after a move nothing leaves until agent and mode were read and agreed to, though the review saw the mode; Stop does", async () => {
  const { controls, clock, d, desk, row, move, send, settle, posts } = await setup(), m = controls.modes.of(S, C), rowOf = controls.rowOf(S, C);
  await row(C);
  await controls.trays.add(S, C, [{ name: "a.png", mime: "image/png", size: 6, read: async () => "iVBORw0K" }]);
  const old = d.chats(); // on its way while the chat moves
  assert.equal((await move(C, "p_codex")).state, "done");
  assert.deepEqual([rowOf.get(), m.get().known, m.get().ask?.state], [null, null, "reading"], "at once");
  assert.match(controls.modes.blocked(S, C)!, /another agent/);
  await old;
  await settle();
  assert.deepEqual([rowOf.get()?.agent, m.get().ask?.who?.agent, m.get().known?.mode, m.get().ask?.state], ["codex", "codex", "ask", "read"]);
  const chat = await row(C), sent = posts("run"), q = controls.queue(S, chat);
  desk.sendThere(C, "long");
  desk.pauseQueue(C, true); desk.queueThere(C, "Queued there");
  assert.ok(!(await send(C, "draft-0001")).ok);
  assert.equal((await controls.put({ nodeId: S, chat, text: "Later" })).state, "refused");
  await q.read();
  await q.resume();
  assert.deepEqual([posts("run"), posts("queue/"), controls.trays.of(S, C).get().files.length], [sent, 0, 1]);
  const live = await d.running();
  assert.ok(live.ok && (await d.stop(live.value.jobs.find((j) => j.session_id === C)!.job_id)).ok, "Stop goes");
  clock.step(60_000);
  await controls.modes.accept(S, C, "ask", m.get().ask?.who);
  assert.equal(controls.modes.blocked(S, C), null);
  assert.ok((await send(C, "draft-0001")).ok);
});

test("an uncertain move: not agreed to while the agent can't be read, nor when it changes under the yes", async () => {
  const { controls, world, d, there, review, settle, send, put, posts } = await setup(), m = controls.modes.of(S, C);
  const plan = await review.reviewMove(C, "p_codex");
  assert.ok(plan.ok);
  world.lose("reply", (r) => r.path.endsWith("session/profile"));
  const got = await review.move(plan.value, "whole", { confirmed: true }), { history } = d.controls;
  d.controls.history = async () => ({ ok: false, problem: { kind: "desktop", message: "no" } });
  controls.moved({ nodeId: S, chatId: C, chat: null });
  await settle();
  assert.deepEqual([m.get().ask?.state, m.get().ask?.who, m.get().known?.mode], ["unread", null, "ask"], "the mode alone isn't enough");
  await controls.modes.accept(S, C, "ask", m.get().ask?.who);
  assert.ok(!(await send(C, "draft-0001")).ok);
  d.controls.history = history;
  await controls.modes.read(S, C);
  assert.equal(m.get().ask?.state, "read");
  put(C, "p_careful");
  there.edit("p_careful", { mode: "ask" }); // the same word, another agent
  await controls.modes.accept(S, C, "ask", m.get().ask?.who);
  assert.deepEqual([m.get().ask?.why, m.get().ask?.who?.agent], ["The agent or login changed again.", "claude"]);
  assert.ok(!(await send(C, "draft-0001")).ok);
  assert.equal(got.state, "done");
  assert.deepEqual([posts("session/profile"), posts("run")], [1, 0], "and nothing was sent twice");
});

test("a chat the lists leave out is asked about by itself", async () => {
  const { controls, d, move, settle } = await setup(), m = controls.modes.of(S, C), { history } = d.controls;
  d.controls.history = async (o) => { const got = await history(o); return got.ok ? { ok: true, value: got.value.filter((c) => c.id !== C) } : got; };
  await move(C, "p_codex");
  await settle();
  assert.deepEqual([m.get().ask?.state, m.get().ask?.who?.agent], ["read", "codex"]);
});

test("another Claude login, None included, is a review and never a pick; None leaves the mode as it was", async () => {
  const { controls, d, desk, there, put, pick, posts, row, send, review, held, settle } = await setup(), careful = there.get("p_careful")!;
  desk.spec.profiles = [...there.profiles, { ...careful, id: "p_two", name: "Second", account: "2" }, { ...careful, id: "p_two_b", name: "Second, too", account: "2", mode: "acceptEdits" }, { ...careful, id: "p_one", name: "First by number", account: "1" }];
  assert.equal((await pick(C, "p_two")).state, "review");
  const chat = await row(C), way = await d.controls.chooseProfile(chat, there.get("p_two")!, { confirmed: true }), along = await send(C, "draft-0001", { profile: there.get("p_two")! });
  assert.ok(!way.ok && !along.ok && /Change agent/.test(way.problem.message));
  assert.deepEqual([posts("session/profile"), posts("run")], [0, 0]);
  put(C, "p_two");
  assert.equal((await pick(C, "p_two_b")).state, "set", "the same login stays one tap");
  for (const to of [null, "p_careful", "p_one"]) assert.equal((await pick(C, to)).state, "review");
  const none = await review.reviewMove(C, null);
  assert.ok(none.ok && none.value.to === null && none.value.login && none.value.mode.then.id === "acceptEdits");
  assert.equal((await held.move(none.value, "whole", { confirmed: true })).state, "done");
  await settle();
  assert.equal(controls.modes.blocked(S, C), null, "exactly what the review said, found so in a new read: not asked twice");
  assert.deepEqual([(await row(C)).account, (await row(C)).profile_id ?? null, (await row(C)).permission_mode], ["", null, "acceptEdits"]);
  assert.ok(!(await review.reviewMove(C, null)).ok, "it has none already");
  put(C, "p_codex");
  assert.ok(!(await review.reviewMove(C, null)).ok, "another agent's chat goes to a profile of Claude, not to none");
});

test("a yes to a mode isn't one for the same mode elsewhere", async () => {
  const { controls, desk, there, put, move, settle, send } = await setup(), m = controls.modes.of(S, C), careful = there.get("p_careful")!;
  desk.spec.profiles = [...there.profiles, { ...careful, id: "p_two", name: "Second", account: "2", mode: "ask" }, { ...careful, id: "p_ask", name: "Asks", mode: "ask" }];
  await move(C, "p_codex");
  await settle();
  const codex = m.get().ask!.who!;
  for (const [id, account] of [["p_two", "2"], ["p_ask", "1"]] as const) {
    put(C, id);
    await controls.modes.read(S, C); // the store moved on, the button on screen didn't
    assert.deepEqual([m.get().known?.mode, m.get().ask?.who?.account], ["ask", account]);
    await controls.modes.accept(S, C, "ask", codex);
    await controls.modes.accept(S, C, "ask");
    assert.ok(m.get().ask);
  }
  const first = m.get().ask!.who!;
  put(C, "p_two"); // only the login, right under the yes
  await controls.modes.accept(S, C, "ask", first);
  assert.deepEqual([m.get().ask?.why, m.get().ask?.who?.account], ["The agent or login changed again.", "2"]);
  assert.equal((await controls.pick(S, desk["chats"].get(C)!.chat, { still: () => true, desktop: "Studio", pick: { permissionMode: "plan" }, was: { model: null, mode: "ask", effort: null, profile: "p_two" } })).state, "set");
  assert.ok(m.get().ask && !(await send(C, "draft-0001")).ok, "nor does picking a mode answer who runs it");
  await controls.modes.accept(S, C, "plan", m.get().ask?.who);
  assert.ok((await send(C, "draft-0001")).ok);
});

test("a move under way holds its chat with no page open: refused or stale lets go, as reviewed goes on, anything else asks", async () => {
  const { controls, clock, desk, review, posts, row, send, settle, there, put } = await setup(), m = controls.modes.of(S, C), YES = { confirmed: true } as const;
  let go = () => {};
  const slow = controls.holding({ ...review, move: async (...a: Parameters<typeof review.move>) => { await new Promise<void>((ok) => { go = ok; }); return review.move(...a); } });
  desk.pauseQueue(C, true); desk.queueThere(C, "Waits");
  const plan = await slow.reviewMove(C, "p_codex"), chat = await row(C);
  assert.ok(plan.ok);
  assert.equal(controls.modes.blocked(S, C), null, "a review alone holds nothing, so leaving it needs no undoing");
  await controls.trays.add(S, C, [{ name: "a.png", mime: "image/png", size: 6, read: async () => "iVBORw0K" }]);
  const moving = slow.move(plan.value, "whole", YES);
  await settle();
  assert.ok(m.get().moving);
  const off = await send(C, "draft-0001");
  assert.ok(!off.ok && /being changed right now/.test(off.problem.message));
  assert.equal((await controls.put({ nodeId: S, chat, text: "Later" })).state, "refused");
  const q = controls.queue(S, chat);
  await q.read();
  await q.resume();
  const raw = await controls.app.desktop(S).controls.resumeQueue(chat);
  assert.ok(!raw.ok, "nor past the queue's own look");
  assert.equal((await controls.pick(S, chat, { still: () => true, desktop: "Studio", pick: { profile: there.get("p_careful")! }, was: { model: null, mode: null, effort: null, profile: "p_careful" } })).state, "refused");
  assert.equal((await slow.move(plan.value, "whole", YES)).state, "refused", "nor a second one");
  assert.deepEqual([posts("run"), posts("queue/"), posts("session/profile"), controls.trays.of(S, C).get().files.length], [0, 0, 0, 1]);
  assert.equal(controls.modes.blocked(S, IDS.longChat), null, "only this chat");
  go();
  assert.equal((await moving).state, "done");
  assert.ok(controls.modes.blocked(S, C), "from held to asked, with nothing between");
  await settle();
  assert.equal(controls.modes.blocked(S, C), null, "and then found as reviewed");
  for (const state of ["refused", "stale"] as const) {
    await controls.holding({ ...review, move: async () => ({ state, problem: { kind: "invalid", message: "" } }) as never }).move(plan.value, "whole", YES);
    assert.equal(controls.modes.blocked(S, C), null);
  }
  // Said to be done, but the new read finds the same mode under another agent.
  const late = controls.holding({ ...review, move: async () => { put(C, "p_careful"); there.edit("p_careful", { mode: "ask" }); return { state: "done", now: chat, heard: true } as never; } });
  await late.move(plan.value, "whole", YES);
  await settle();
  assert.deepEqual([m.get().ask?.state, m.get().ask?.who?.agent], ["read", "claude"]);
  await controls.modes.accept(S, C, "ask", m.get().ask?.who);
  for (const move of [async () => ({ state: "unsure", now: null, heard: false }) as never, async () => { throw new Error("gone"); }]) {
    await controls.holding({ ...review, move }).move(plan.value, "whole", YES).catch(() => {});
    await settle();
    assert.deepEqual([m.get().moving, m.get().ask?.state, m.get().until], [false, "unread", clock.now() + MAY_ARRIVE_MS]);
    await controls.modes.accept(S, C, "ask", m.get().ask?.who);
    clock.step(MAY_ARRIVE_MS);
    assert.match(controls.modes.blocked(S, C)!, /another agent/, "time alone opens nothing");
    controls.modes.sync(S, C);
    await controls.modes.read(S, C);
    await controls.modes.accept(S, C, "ask", m.get().ask?.who);
    assert.equal(controls.modes.blocked(S, C), null);
  }
  assert.equal(posts("session/profile"), 1);
});

test("a change waits for a message on its way, and never overtakes it", async () => {
  const { controls, app, review, posts, send, settle } = await setup(), raw = app.desktop(S), { send: run } = raw;
  const plan = await review.reviewMove(C, "p_codex");
  assert.ok(plan.ok);
  let go = () => {};
  raw.send = async (i) => { await new Promise<void>((ok) => { go = ok; }); return run(i); };
  const again = createPhoneControls({ app, queueTarget: () => ({ state: "exact" }) }), sent = again.app.desktop(S).send({ chatId: C, project: "/notes", prompt: "Hello", key: "draft-0009" });
  await settle();
  const got = await again.holding(review).move(plan.value, "whole", { confirmed: true });
  assert.ok(got.state === "refused" && /on its way/.test(got.problem.message));
  go();
  await sent;
  assert.equal(posts("session/profile"), 0);
  assert.equal(controls.modes.blocked(S, C), null);
  void send;
});

test("a profile edited holds and asks in every chat of that desktop, listed or not, and of no other; Stop goes meanwhile", async () => {
  const { controls, d, desk, held, there, settle } = await setup(), m = controls.modes.of(S, C);
  desk.sendThere(C, "long");
  const was = (await held.list()), one = was.ok && was.value.profiles.find((p) => p.id === "p_careful")!;
  assert.ok(one);
  const plan = await held.review({ do: "edit", was: one, fields: { ...one, account: "2" } });
  assert.ok(plan.ok && plan.value.chats.some((c) => c.id === C));
  const go = held.apply(plan.value, { confirmed: true });
  await Promise.resolve(); await Promise.resolve();
  const live = await d.running();
  assert.ok(controls.modes.blocked(S, "a-helper") && controls.blocked(S) && controls.modes.blocked(IDS.laptop, C) === null);
  assert.ok(live.ok && (await d.stop(live.value.jobs.find((j) => j.session_id === C)!.job_id)).ok);
  assert.equal((await go).state, "done");
  await settle();
  assert.deepEqual([there.get("p_careful")!.account, m.get().moving, m.get().ask?.who?.account], ["2", false, "2"]);
  assert.ok(controls.modes.blocked(S, "a-helper"), "one no list showed");
  assert.equal(controls.blocked(S), null, "a chat made from now on has it from the start");
  const made = await d.createChat({ project: "/notes" });
  assert.ok(made.ok && controls.modes.blocked(S, made.value.id) === null);
});

test("closed in the middle of a write: the next start waits, then asks, and what can't be stored isn't tried", async () => {
  const one = await setup(), YES = { confirmed: true } as const, plan = await one.review.reviewMove(C, "p_codex");
  assert.ok(plan.ok);
  void one.controls.holding({ ...one.review, move: () => new Promise<never>(() => {}) }).move(plan.value, "whole", YES);
  await one.settle();
  const two = await setup(memory({ ...one.storage.had }), one), m = two.controls.modes.of(S, C);
  assert.deepEqual([m.get().until, m.get().ask?.state], [one.clock.now() + MAY_ARRIVE_MS, "unread"]);
  assert.ok(!(await two.send(C, "draft-0001")).ok);
  one.clock.step(100_000);
  const three = await setup(memory({ ...two.storage.had }), one);
  assert.equal(three.controls.modes.of(S, C).get().until, m.get().until, "another start doesn't begin the wait again");
  one.clock.step(MAY_ARRIVE_MS);
  const four = await setup(memory({ ...three.storage.had }), one), n = four.controls.modes.of(S, C);
  assert.ok(!(await four.send(C, "draft-0001")).ok);
  await four.controls.modes.read(S, C);
  await four.controls.modes.accept(S, C, n.get().known!.mode!, n.get().ask?.who);
  assert.ok((await four.send(C, "draft-0001")).ok);
  // What was stored is unreadable: every chat there waits as after a lost answer, and is then asked about.
  const five = await setup(memory({ "mystical.holds.1": "{" }), one);
  for (const id of [C, IDS.longChat]) assert.match(five.controls.modes.blocked(S, id)!, /may still arrive/);
  one.clock.step(MAY_ARRIVE_MS);
  assert.match(five.controls.modes.blocked(S, C)!, /say how to go on/);
  // No room: nothing is written there, and nothing stays held.
  const six = await setup(memory(), one), was = six.posts("session/profile"), again = await six.review.reviewMove(IDS.longChat, "p_codex");
  six.storage.fails = true;
  if (again.ok) assert.equal((await six.held.move(again.value, "whole", YES)).state, "refused");
  assert.deepEqual([again.ok, six.posts("session/profile"), six.controls.modes.blocked(S, IDS.longChat)], [true, was, null]);
  // Unpaired in the middle: its answer says nothing about the next pairing.
  six.storage.fails = false;
  let go = () => {};
  const late = six.controls.holding({ ...six.review, move: () => new Promise((ok) => { go = () => ok({ state: "unsure", now: null, heard: false }); }) });
  const end = late.move(again.ok ? again.value : (null as never), "whole", YES);
  await six.settle();
  await six.controls.app.forget(S);
  go();
  await end;
  assert.equal(six.controls.modes.blocked(S, IDS.longChat), null);
});
