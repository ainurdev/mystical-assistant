/* node --import ./shared/themes/extless.mjs --test mobile/src/controls/agent.check.ts
   A chat never changes its agent or login from the controls, and after the review moved one
   everything known of it is asked anew. Over the real client of shared/profiles: needs that and
   contract/profiles beside what controls.check.ts needs. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { IDS, manualClock } from "../../../contract/mock/index.ts";
import { createProfilesDemo } from "../../../contract/profiles/mock.ts";
import { createMystical, type Chat, type Profile } from "../../../shared/node/index.ts";
import { createProfilesClient } from "../../../shared/profiles/index.ts";
import { agentChange, whoRuns } from "./agent.ts";
import { needsWord, riskOf } from "./options.ts";
import { createPhoneControls } from "./phone.ts";

const S = IDS.studio, C = IDS.shortChat;
async function setup() {
  const clock = manualClock(), { world, profiles } = createProfilesDemo({ clock, latencyMs: 0 }), app = createMystical(world);
  const controls = createPhoneControls({ app, queueTarget: () => ({ state: "exact" }) }), d = controls.app.desktop(S), there = profiles.get(S)!, desk = world.desktop(S);
  await d.connect();
  const review = createProfilesClient(world.link, app.desktop(S));
  const posts = (path: string) => world.traffic.filter((r) => r.method === "POST" && r.path.includes(path)).length;
  const row = async (id: string): Promise<Chat> => { const got = await d.chats(); assert.ok(got.ok); return got.value.sessions.find((c) => c.id === id)!; };
  /** Somebody at the desktop put it there. */
  const put = (id: string, profile: string | null) => { Object.assign(desk["chats"].get(id)!.chat, { profile_id: profile, permission_mode: null }); };
  const pick = async (id: string, to: string | null) => {
    const chat = await row(id), page = await d.chat(id, { tail: 1 }), profile: Profile | null = to ? there.get(to)! : null, p = { profile };
    assert.ok(page.ok);
    const shown = riskOf({ turn: { id: page.value.turns.at(-1)?.id ?? null, state: "ended" }, cards: [] } as never);
    return controls.pick(S, chat, { desktop: "Studio", pick: p, was: { model: null, mode: null, effort: null, profile: chat.profile_id ?? null }, ...(needsWord(p) ? { shown } : {}) });
  };
  const send = (id: string, key: string, more: object = {}) => d.send({ chatId: id, project: "/notes", prompt: "Hello", key, ...more });
  const move = async (id: string, to: string) => {
    const m = await review.reviewMove(id, to);
    assert.ok(m.ok);
    const got = await review.move(m.value, "whole", { confirmed: true });
    assert.ok(got.state !== "refused" && got.state !== "stale");
    controls.moved({ nodeId: S, chatId: id, chat: got.now, modeSeen: got.state === "done" });
    return got;
  };
  const settle = () => new Promise((ok) => setTimeout(ok, 20));
  return { clock, world, app, controls, d, there, desk, review, posts, row, put, pick, send, move, settle };
}

test("who runs a chat: only what the chat and its profile both say", () => {
  const p = (id: string, agent: string, account = "") => ({ id, name: id, agent, account, model: "", mode: "default", effort: "" });
  const all = [p("a", "claude"), p("b", "claude", "2"), p("x", "codex"), p("y", "codex", "work")], [a, b, x, y] = all;
  const claude = whoRuns({ agent: "claude", account: "", profile_id: null }, all), codex = whoRuns({ agent: "codex", account: "", profile_id: "x" }, all);
  assert.deepEqual([null, a!, b!, x!, y!].map((to) => agentChange(claude, to)), ["same", "same", "same", "other", "other"], "Claude's logins share their sessions");
  assert.deepEqual([null, a!, b!, x!, y!].map((to) => agentChange(codex, to)), ["other", "other", "other", "same", "other"], "None is Claude");
  assert.equal(agentChange(codex, { ...x!, account: undefined } as never), "unknown");
  assert.equal(agentChange(null, a!), "unknown");
  for (const row of [null, { agent: undefined, profile_id: null }, { agent: "claude" }, { agent: "codex", account: "", profile_id: null }, { agent: "codex", profile_id: "x" }, { agent: "codex", account: "", profile_id: "y" }, { agent: "claude", account: "", profile_id: "x" }, { agent: "claude", account: "", profile_id: "gone" }]) {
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
  assert.equal((await controls.pick(S, chat, { desktop: "Studio", pick: { profile: careful }, was })).state, "review");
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
    assert.equal((await controls.pick(S, chat, { desktop: "Studio", pick: { profile: there.get("p_careful")! }, was })).state, "refused");
    assert.ok(!(await send(C, "draft-0002", { profile: careful })).ok);
  }
  d.controls.history = history;
  assert.deepEqual([posts("session/profile"), posts("run")], [0, 0]);
  // Moved in the very moment of the write: no compare there, so it is asked about after.
  const raw = app.desktop(S).controls, choose = raw.chooseProfile;
  raw.chooseProfile = async (...a) => { const got = await choose(...a); put(C, "p_codex"); return got; };
  const late = await controls.pick(S, chat, { desktop: "Studio", pick: { profile: careful }, was });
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
  await controls.modes.accept(S, C, "ask");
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
  controls.moved({ nodeId: S, chatId: C, chat: null, modeSeen: false });
  await settle();
  assert.deepEqual([m.get().ask?.state, m.get().ask?.who, m.get().known?.mode], ["unread", null, "ask"], "the mode alone isn't enough");
  await controls.modes.accept(S, C, "ask");
  assert.ok(!(await send(C, "draft-0001")).ok);
  d.controls.history = history;
  await controls.modes.read(S, C);
  assert.equal(m.get().ask?.state, "read");
  put(C, "p_careful");
  there.edit("p_careful", { mode: "ask" }); // the same word, another agent
  await controls.modes.accept(S, C, "ask");
  assert.deepEqual([m.get().ask?.why, m.get().ask?.who?.agent], ["The agent changed again.", "claude"]);
  assert.ok(!(await send(C, "draft-0001")).ok);
  assert.equal(got.state, "done");
  assert.deepEqual([posts("session/profile"), posts("run")], [1, 0], "and nothing was sent twice");
});

test("a chat the lists leave out: what the move read back is enough, without that it stays closed", async () => {
  const { controls, d, move, settle } = await setup(), m = controls.modes.of(S, C), { history } = d.controls;
  d.controls.history = async (o) => { const got = await history(o); return got.ok ? { ok: true, value: got.value.filter((c) => c.id !== C) } : got; };
  await move(C, "p_codex");
  await settle();
  assert.deepEqual([m.get().ask?.state, m.get().ask?.who?.agent], ["read", "codex"]);
  controls.moved({ nodeId: S, chatId: C });
  await settle();
  assert.equal(m.get().ask?.state, "unread");
});
