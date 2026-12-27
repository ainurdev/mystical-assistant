/* node --import ./shared/themes/extless.mjs --test mobile/src/controls/projects.check.ts
   The queue's guard over the real folder check of shared/projects. Needs that and
   contract/projects beside what controls.check.ts needs. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { IDS, manualClock } from "../../../contract/mock/index.ts";
import { createProjectsDemo } from "../../../contract/projects/mock.ts";
import { createMystical } from "../../../shared/node/index.ts";
import { createProjectsClient, pinWorktrees } from "../../../shared/projects/index.ts";
import { createPhoneControls } from "./phone.ts";
import { queueTargetFrom, type QueueGuard } from "./queue.ts";

const S = IDS.studio;
/** `open`: the guard says yes to all, so only the link under it is left to refuse. */
async function setup(open = false) {
  const clock = manualClock(), { world, projects } = createProjectsDemo({ clock, latencyMs: 0 });
  const pins = pinWorktrees(world.link), yes: QueueGuard = () => ({ state: "exact" });
  const controls = createPhoneControls({ app: createMystical({ link: pins.link, pairing: world.pairing }), queueTarget: open ? yes : queueTargetFrom(pins) });
  const d = controls.app.desktop(S), p = createProjectsClient(pins.link, S);
  await d.connect();
  const trees = await p.checkouts("/shop");
  assert.ok(trees.ok);
  const tree = trees.value.checkouts.find((c) => c.branch === "wt/checkout")!, made = await p.createChatIn("/shop", tree), plain = await d.createChat({ project: "/shop" });
  assert.ok(made.ok && plain.ok);
  const writes = (part = "queue/") => world.traffic.filter((r) => r.method === "POST" && r.path.includes(part)).length;
  return { clock, world, controls, d, desk: world.desktop(S), there: projects.get(S)!, chat: made.value, plain: plain.value, writes };
}

test("a desktop that can't hold a queued prompt to its place gets none, for the main checkout or a worktree, and the words stay", async () => {
  const { controls, d, chat, plain, writes } = await setup();
  assert.ok((await d.send({ chatId: plain.id, project: "/shop", prompt: "long", key: "draft-0001" })).ok);
  const old = await controls.put({ nodeId: S, chat: plain, text: "Later" });
  assert.ok(old.state === "refused" && /Update Mystical on /.test(old.message) && /stays here/.test(old.message));
  const got = await controls.put({ nodeId: S, chat, text: "Later" });
  assert.ok(got.state === "refused" && /worktree of its own/.test(got.message) && /stays here/.test(got.message));
  assert.equal(writes(), 0);
  assert.deepEqual(await controls.starting(S, plain.id, async () => "begun"), { did: "begun" }, "what uses no queue goes by its folder alone, as before");
});

test("what the link itself refuses is a plain no, never an unsure one, and names no path", async () => {
  const { controls, there, chat, writes } = await setup(true);
  for (const gone of [false, true]) {
    if (gone) there.removeThere("/shop", "wt/checkout");
    const got = await controls.put({ nodeId: S, chat, text: "Later" });
    assert.ok(got.state === "refused" && (gone ? /worktree is gone/ : /worktree of its own/).test(got.message));
    assert.doesNotMatch(got.message, /[/]home|[.]worktrees/);
  }
  assert.equal(writes(), 0);
});

test("an answer lost while the folder is checked: nothing was sent, so not unsure either", async () => {
  const { controls, world, plain, writes } = await setup(true);
  world.lose("reply", (r) => r.path.includes(`/sessions/${plain.id}`));
  assert.equal((await controls.put({ nodeId: S, chat: plain, text: "Later" })).state, "refused");
  assert.equal(writes(), 0);
});

test("with the worktree gone the turn still stops, and a paused queue is told to need the desktop", async () => {
  const { controls, clock, d, desk, there, chat, writes } = await setup();
  const sent = await d.send({ chatId: chat.id, project: "/shop", prompt: "long", key: "draft-0001" }), q = controls.queue(S, chat);
  assert.ok(sent.ok && sent.value.state === "started");
  desk.queueThere(chat.id, "Queued earlier");
  there.removeThere("/shop", "wt/checkout");
  await q.read();
  assert.equal(q.get().resumes, "no");
  await q.pause();
  assert.equal(q.get().list!.paused, true, "pausing passes");
  await q.resume();
  assert.match(q.get().note!.text, /Nothing was sent.*worktree is gone/);
  assert.equal(writes("queue/resume"), 0);
  assert.ok((await d.stop(sent.value.jobId)).ok);
  assert.equal(writes("/interrupt"), 1);
  clock.step(60_000);
  await q.read();
  assert.equal(q.get().list!.items.find((i) => i.text === "Queued earlier")!.status, "queued");
});
