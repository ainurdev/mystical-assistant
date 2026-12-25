/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/background.check.ts
   #89's rows, #66's sessions, #70's folder check and #74's holds around the background controls, as App.tsx joins them. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { addBackground } from "../../../contract/backgroundControls/mock.ts";
import { IDS, manualClock } from "../../../contract/mock/index.ts";
import { createProjectsDemo } from "../../../contract/projects/mock.ts";
import { commandName, createBackgroundClient, manageLabel, refOf, reviewWords, type BackgroundResult, type CommandRef } from "../../../shared/backgroundControls/index.ts";
import { createMystical } from "../../../shared/node/index.ts";
import { openHolds } from "../../../shared/profiles/index.ts";
import { createProjectsClient, pinWorktrees } from "../../../shared/projects/index.ts";
import { createSessions } from "../../../shared/sessions/index.ts";

const S = IDS.studio, YES = { confirmed: true } as const, CMD = { id: "t1", text: "Build the shop", command: "invented-build --all" };
const val = <T>(r: BackgroundResult<T>): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const memory = (had: Record<string, string> = {}) => ({ had, async getItem(k: string) { return had[k] ?? null; }, async setItem(k: string, v: string) { had[k] = v; }, async removeItem(k: string) { delete had[k]; }, async getAllKeys() { return Object.keys(had); } });

async function setup() {
  const clock = manualClock(), { world } = createProjectsDemo({ clock, latencyMs: 0 }), there = addBackground(world).get(S)!, storage = memory();
  const pins = pinWorktrees(world.link, storage), app = createMystical({ link: pins.link, pairing: world.pairing }), holds = openHolds({ storage, now: clock.now, machines: async () => [S] });
  await holds.ready;
  const sessions = createSessions({ app, storage, clock: { now: clock.now, sleep: () => new Promise(() => {}) } });
  const c = createBackgroundClient(pins.link, app.desktop(S), { deviceId: async () => (await app.device()).deviceId, folder: pins.mayQueue, held: holds.blocked, store: storage, now: clock.now,
    own: async (nodeId, chatId) => { const s = await sessions.session(nodeId, chatId), now = s.getSnapshot(); sessions.release(s); return now.madeHere && now.project !== null ? { project: now.project, turn: now.turn.id } : null; } });
  const until = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(ok(), "it never came"); };
  /** The chat opened, and what its background row's slot gets. */
  const open = async (chatId: string) => {
    const s = await sessions.session(S, chatId);
    const rows = () => s.getSnapshot().rows.flatMap((r) => (r.k === "event" && r.row.kind === "background" ? [r.row] : []));
    await s.open();
    await until(() => rows().length > 0);
    const now = s.getSnapshot(), row = rows()[0]!;
    assert.ok(row.event, "#89 hands the event to the slot");
    return { now, row, rows, ref: refOf({ nodeId: S, project: now.project!, chatId }, row, row.event) as CommandRef };
  };
  const answers = () => world.traffic.filter((r) => r.method === "POST" && r.path.endsWith("/respond")).length;
  return { clock, world, desk: world.desktop(S), there, pins, app, holds, sessions, c, open, answers };
}

test("a row of the chat leads to its own command, through every wrapper of the app's link", async () => {
  const k = await setup();
  k.there.start(IDS.shortChat, [CMD], { answered: true });
  const { now, row, ref } = await k.open(IDS.shortChat);
  assert.deepEqual([now.access, now.turn.lingering, row.outcome, ref.taskId, ref.chatId], ["drive", true, "running", "t1", IDS.shortChat]);
  assert.equal((await k.c.apply(val(await k.c.review(ref, { do: "notice", on: true })), YES)).state, "done");
  assert.equal((await k.c.apply(val(await k.c.review(ref, { do: "stop" })), YES)).state, "asked");
  assert.deepEqual([k.there.taken, k.answers()], [["notice on t1", "stop t1"], 2]);
});

test("a Run's command left out of the rows moves no row: the place still names the command", async () => {
  const k = await setup(), job = k.there.start(IDS.shortChat, [{ ...CMD, id: "t0" }]), j = k.desk["jobs"].get(job)!;
  for (const e of [{ type: "tool", id: "r", name: "mcp__verify__Run", summary: "PRIVATE" }, { type: "tool_done", id: "r", output: "PRIVATE" }]) k.desk["emit"](j, e, k.clock.now() / 1000);
  k.there.start(IDS.shortChat, [CMD], { answered: true });
  const { rows, now } = await k.open(IDS.shortChat), last = rows().at(-1)!, ref = refOf({ nodeId: S, project: now.project!, chatId: IDS.shortChat }, last, last.event!)!;
  assert.equal(ref.taskId, "t1");
  assert.equal(val(await k.c.read(ref)).command.taskId, "t1");
});

test("the row, its button and the page say the same number and none of the agent's words, and a Bash step keeps its own", async () => {
  const k = await setup(), words = "PLAINMARK talk to Robin", T = { desktop: "Studio", now: 0, clock: String };
  const job = k.there.start(IDS.shortChat, [{ id: "t1", text: words, command: words }, { id: "t2", kind: "monitor", text: words, command: words }]), j = k.desk["jobs"].get(job)!;
  k.desk["emit"](j, { type: "tool", id: "b", name: "Bash", summary: "npm test" }, k.clock.now() / 1000);
  k.there.answered(job);
  const { rows, now } = await k.open(IDS.shortChat), had = rows();
  assert.deepEqual(had.map((r) => r.title), ["Background command 1", "Background monitor 2"]);
  for (const row of had) {
    const { event, ...shown } = row, r = val(await k.c.review(refOf({ nodeId: S, project: now.project!, chatId: IDS.shortChat }, row, event!)!, { do: "stop" }));
    assert.equal(commandName(r.seen.command), row.title);
    assert.equal(manageLabel(row.title), `Stop or change ${row.title.toLowerCase()}`);
    assert.doesNotMatch(JSON.stringify([shown, r, reviewWords(r, T)]), /PLAINMARK|Robin/);
    assert.doesNotMatch(JSON.stringify(event), /PLAINMARK|Robin/, "nor does the event that the slot gets");
  }
  assert.ok(now.rows.some((r) => r.k === "work" && r.steps.some((x) => x.name === "Bash" && x.text === "npm test")));
});

test("in a chat with its own worktree nothing is done that could start a turn: no message and no stop", async () => {
  const k = await setup(), p = createProjectsClient(k.pins.link, S);
  await k.app.desktop(S).connect();
  const trees = await p.checkouts("/shop");
  assert.ok(trees.ok);
  const made = await p.createChatIn("/shop", trees.value.checkouts.find((x) => x.branch === "wt/checkout")!);
  assert.ok(made.ok);
  const job = k.there.start(made.value.id, [CMD, { ...CMD, id: "t2" }], { answered: true });
  const { ref } = await k.open(made.value.id), on = await k.c.review(ref, { do: "notice", on: true });
  assert.ok(!on.ok && /worktree/.test(on.problem.message));
  assert.ok(!(await k.c.review(ref, { do: "stop" })).ok, "the other one can end before this stop arrives");
  k.there.there(job, "t2", "stop");
  k.clock.step(1000);
  const last = await k.c.review(ref, { do: "stop" });
  assert.ok(!last.ok && /worktree.*on the desktop/.test(last.problem.message));
  assert.equal(k.answers(), 0);
});

test("an open change of agent or login stands in the way of the message", async () => {
  const k = await setup();
  k.there.start(IDS.shortChat, [CMD], { answered: true });
  const { ref } = await k.open(IDS.shortChat), v = val(await k.c.review(ref, { do: "notice", on: true }));
  k.holds.start({ nodeId: S, chatId: IDS.shortChat });
  assert.equal((await k.c.apply(v, YES)).state, "stale");
  assert.equal(k.answers(), 0);
});

test("at run: the chat this phone made, by #66's own record of it", async () => {
  const k = await setup(), made = await k.app.desktop(S).createChat({ project: "/notes" });
  assert.ok(made.ok);
  const s = await k.sessions.session(S, made.value.id);
  await s.open();
  const job = k.there.start(made.value.id, [CMD, { ...CMD, id: "t2" }], { answered: true });
  const { ref } = await k.open(made.value.id);
  k.desk.setLevel("run");
  await s.open();
  const r = val(await k.c.read(ref));
  assert.equal(r.blindToChat, true);
  // This access shows no folder, so it can't be checked where a prompt would run.
  const stop = await k.c.review(ref, { do: "stop" });
  assert.ok(!stop.ok && stop.problem.kind === "unsafe");
  k.there.there(job, "t1", "on");
  assert.equal((await k.c.apply(val(await k.c.review(ref, { do: "notice", on: false })), YES)).state, "done");
  assert.equal(k.answers(), 1);
});
