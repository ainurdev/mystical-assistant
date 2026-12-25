/** node --test contract/butlerSetup/together.check.ts: a chat's role beside #87's rename and archive, and #97's cards, on one mock desktop. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createMystical } from "../../shared/node/index.ts";
import { taskOf } from "../../shared/butlerActivity/index.ts";
import { createButlerSetup, type SetupResult } from "../../shared/butlerSetup/index.ts";
import { createChatManager, type ChatAction, type ManageResult } from "../../shared/chatManagement/index.ts";
import { BUTLER_CHATS, withButlerActivity } from "../butlerActivity/mock.ts";
import { addChatManagement } from "../chatManagement/mock.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, manualClock } from "../mock/index.ts";
import { addButlerSetup } from "./mock.ts";

const ME = "f0".repeat(16), YES = { confirmed: true } as const, CHAT = IDS.shortChat, HIDE: ChatAction = { do: "hide", as: "done" };
function setup() {
  const world = createMockWorld(withButlerActivity(demoDesktops()), { clock: manualClock(), latencyMs: 0 });
  world.pairNow(IDS.studio, DEMO_PAIRING.studio.grant);
  const theirs = addChatManagement(world).get(IDS.studio)!, mock = addButlerSetup(world).get(IDS.studio)!;
  const desktop = createMystical(world).desktop(IDS.studio), same = { link: world.link, desktop, deviceId: async () => ME };
  const s = createButlerSetup({ ...same, local: () => ({ sending: false, unsure: false }) }), m = createChatManager({ ...same, local: () => ({ sending: false, unsure: false, draft: false }) });
  return { world, theirs, mock, desktop, s, m, posts: () => world.traffic.filter((r) => r.method === "POST").map((r) => r.path.slice(10)) };
}
const good = <T>(r: SetupResult<T> | ManageResult<T>): T => { assert.ok(r.ok, JSON.stringify(r)); return r.value; };
const whys = (r: SetupResult<unknown> | ManageResult<unknown>): string[] => (r.ok ? ["ok"] : r.problem.kind === "blocked" ? r.problem.blocks.map((b) => b.why) : [r.problem.kind]);

test("#87: a chat that became a Butler since its archive was looked at stays, and one archived or renamed since the role was looked at keeps its role", async () => {
  const x = setup(), hide = good(await x.m.review(CHAT, HIDE)), up = good(await x.s.reviewRole(CHAT));
  assert.equal(good(await x.s.change(up, YES)).state, "done");
  assert.ok(!(await x.m.confirm(hide, YES)).ok);
  assert.ok(whys(await x.m.review(CHAT, HIDE)).includes("belongs"));
  assert.deepEqual(x.posts(), ["butler/elevate"]);

  const y = setup(), role = good(await y.s.reviewRole(CHAT)), again = good(await y.s.reviewRole(CHAT));
  assert.equal(good(await y.m.confirm(good(await y.m.review(CHAT, { do: "rename", title: "Reading, sorted" })), YES)).state, "done");
  assert.deepEqual(whys(await y.s.change(role, YES)), ["stale"]);
  assert.equal(good(await y.m.confirm(good(await y.m.review(CHAT, HIDE)), YES)).state, "done");
  assert.ok(!(await y.s.change(again, YES)).ok && !(await y.s.reviewRole(CHAT)).ok);
  assert.ok(!y.mock.isButler(CHAT) && !y.posts().some((p) => p.startsWith("butler/")));
});

test("#87: what its part of the desktop knows, an automation or an open board, stops a role change too", async () => {
  const x = setup();
  x.theirs.automations = [{ id: "a", name: "Sample", enabled: true, running: false, chat: "same", session_id: CHAT }];
  assert.deepEqual(whys(await x.s.reviewRole(CHAT)), ["automation"]);
  x.theirs.automations = []; x.mock.elevateThere(CHAT); x.theirs.boards.set(CHAT, [{ id: "1", session: IDS.longChat, state: "running" }]);
  assert.deepEqual(whys(await x.s.reviewRole(CHAT)), ["tasks"]);
  assert.deepEqual(x.posts(), []);
});

test("#97: a role change leaves the cards and whose task each chat is, and a task's chat is refused", async () => {
  const x = setup(), { butler, rounding } = BUTLER_CHATS;
  x.mock.elevateThere(butler);
  const read = async () => {
    const list = await x.desktop.chats(), page = x.world.desktop(IDS.studio).handle({ deviceId: ME, route: "lan" }, "GET", `/node/api/sessions/${butler}?tail=50`, undefined).body as { events: unknown[] };
    assert.ok(list.ok);
    return { tasks: list.value.sessions.map((c) => [c.id, taskOf(c)]).filter(([, t]) => t), cards: page.events.filter((e) => (e as { type: string }).type === "butler_activity") };
  };
  const was = await read();
  assert.ok(was.tasks.length === 2 && was.cards.length > 5);
  assert.deepEqual(whys(await x.s.reviewRole(rounding)), ["belongs"]);
  assert.equal(good(await x.s.change(good(await x.s.reviewRole(butler, "chat")), YES)).state, "done");
  assert.deepEqual(await read(), was);
  assert.equal(good(await x.s.change(good(await x.s.reviewRole(butler, "butler")), YES)).state, "done");
  assert.deepEqual(await read(), was);
  assert.deepEqual(x.posts(), ["butler/step-down", "butler/elevate"]);
});
