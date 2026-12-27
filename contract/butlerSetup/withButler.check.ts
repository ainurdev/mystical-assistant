/** node --test contract/butlerSetup/withButler.check.ts: a role changed here, as #71's own board then shows it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createMystical } from "../../shared/node/index.ts";
import { createButlerClient, createButlerDesk } from "../../shared/butler/index.ts";
import { createButlerSetup } from "../../shared/butlerSetup/index.ts";
import { BUTLER_IDS, createButlerDemo } from "../butler/index.ts";
import { IDS, manualClock } from "../mock/index.ts";
import { addButlerSetup } from "./mock.ts";

const ME = "f0".repeat(16), YES = { confirmed: true } as const;
async function setup(on: "studio" | "laptop", chatId: string) {
  const clock = manualClock(), demo = createButlerDemo({ clock, latencyMs: 0 }), nodeId = IDS[on], { world } = demo;
  clock.step(5000);
  const mocks = addButlerSetup(world, { boards: { [IDS.studio]: [demo.studio], [IDS.laptop]: [demo.laptop] } });
  const desktop = createMystical(world).desktop(nodeId), butler = createButlerClient(world.link, nodeId);
  const desk = createButlerDesk({ desktop, butler, deviceId: ME, clock, chatId });
  const s = createButlerSetup({ link: world.link, desktop, deviceId: async () => ME, local: () => ({ sending: false, unsure: false }) });
  return { ...demo, mocks, desk, s, posts: () => world.traffic.filter((r) => r.method === "POST").map((r) => r.path.slice(10)) };
}
const whys = (r: Awaited<ReturnType<ReturnType<typeof createButlerSetup>["reviewRole"]>>) => (!r.ok && r.problem.kind === "blocked" ? r.problem.blocks.map((b) => b.why) : r.ok ? "ok" : r.problem.kind);

test("a Butler with work on its board stays one, and so does what is on it", async () => {
  const x = await setup("studio", BUTLER_IDS.butler);
  await x.desk.open();
  const before = JSON.stringify(x.desk.getSnapshot().board!.tasks.map((t) => [t.id, t.state]));
  assert.ok((whys(await x.s.reviewRole(BUTLER_IDS.butler)) as string[]).includes("tasks"));
  assert.deepEqual(whys(await x.s.reviewRole(BUTLER_IDS.publish)), ["belongs"], "one of its tasks");
  await x.desk.open();
  assert.equal(JSON.stringify(x.desk.getSnapshot().board!.tasks.map((t) => [t.id, t.state])), before);
  assert.deepEqual(x.posts(), []);
});

test("work access reads the board and isn't offered the change", async () => {
  const x = await setup("laptop", BUTLER_IDS.laptopButler);
  assert.equal(whys(await x.s.reviewRole(BUTLER_IDS.laptopButler)), "access");
  assert.deepEqual(x.posts(), []);
});

test("stepping down leaves the board to read only, and back again it acts", async () => {
  const x = await setup("studio", BUTLER_IDS.butler);
  for (const t of x.studio.seed.tasks) if (t.state !== "done" && t.state !== "failed") t.state = "cancelled";
  await x.desk.open();
  assert.equal(x.desk.getSnapshot().access.act, true);
  for (const [to, act] of [["chat", false], ["butler", true]] as const) {
    const r = await x.s.reviewRole(BUTLER_IDS.butler);
    assert.ok(r.ok && r.value.to === to, JSON.stringify(r));
    const got = await x.s.change(r.value, YES);
    assert.ok(got.ok && got.value.state === "done" && got.value.heard && got.value.now === to);
    await x.desk.open();
    const now = x.desk.getSnapshot();
    assert.deepEqual([now.access.act, !!now.board!.butler.former, now.board!.tasks.length], [act, !act, 6]);
  }
  assert.deepEqual(x.posts(), ["butler/step-down", "butler/elevate"]);
});

test("a new Butler opens on #71's board, empty", async () => {
  const x = await setup("studio", BUTLER_IDS.butler), r = await x.s.reviewNew("/shop");
  assert.ok(r.ok && r.value.others?.includes("Harbor release"));
  const got = await x.s.create(r.value, YES);
  assert.ok(got.ok && got.value.state === "made");
  const desk = createButlerDesk({ desktop: createMystical(x.world).desktop(IDS.studio), butler: createButlerClient(x.world.link, IDS.studio), deviceId: ME, clock: manualClock(), chatId: got.value.made.chatId, madeHere: () => true });
  await desk.open();
  assert.deepEqual([desk.getSnapshot().board?.tasks, desk.getSnapshot().access.act], [[], true]);
});

test("one that runs on another machine: not begun is no former Butler, and its role stays the desktop's to change", async () => {
  const x = await setup("studio", BUTLER_IDS.butler);
  for (const far of ["new", "a1".repeat(16)]) {
    x.studio.far = far;
    await x.desk.open();
    assert.deepEqual([x.desk.getSnapshot().board!.butler.former, x.desk.getSnapshot().access.act], [false, true]);
    assert.deepEqual(whys(await x.s.reviewRole(BUTLER_IDS.butler)), ["other_machine"]);
  }
  x.studio.far = "new"; x.studio.steppedDown = true;
  await x.desk.open();
  assert.deepEqual([x.desk.getSnapshot().board, x.desk.getSnapshot().access.act], [null, false]);
  assert.deepEqual(x.posts(), []);
});
