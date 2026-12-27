/* npm run check, in mobile/. A Butler among the app's own parts: one row for it, the gate before
   anything it starts, and what goes with a desktop. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { COMPACT_CHATS } from "../../../contract/autoCompact/mock.ts";
import { addAttempts } from "../../../contract/butler/attempts.ts";
import { BUTLER_IDS, createButlerDemo } from "../../../contract/butler/index.ts";
import { BUTLER_CHATS } from "../../../contract/butlerActivity/mock.ts";
import { ASIDE } from "../../../contract/chatAside/mock.ts";
import { BOARD_CHATS } from "../../../contract/designBoards/mock.ts";
import { EVENT_CHATS } from "../../../contract/eventRows/mock.ts";
import { GIT_CHATS } from "../../../contract/gitLevels/mock.ts";
import { LIMIT_CHATS } from "../../../contract/limitRecovery/mock.ts";
import { PIN_CHATS } from "../../../contract/messagePins/mock.ts";
import { TASK_CHATS } from "../../../contract/rivendellTasks/mock.ts";
import { HELPERS } from "../../../contract/team/mock.ts";
import { IDS, manualClock } from "../../../contract/mock/index.ts";
import { createMystical } from "../../../shared/node/index.ts";
import { createButlers } from "../../../shared/butler/index.ts";
import { createPhoneControls } from "../controls/phone.ts";
import type { QueueTarget } from "../controls/queue.ts";
import { buildList, DEFAULT_PREFS, scopeOf } from "../sidebar/model.ts";
import type { SidebarData } from "../sidebar/types";

const S = IDS.studio, B = BUTLER_IDS.butler;
async function setup() {
  const clock = manualClock(), demo = createButlerDemo({ clock, latencyMs: 0, paired: ["studio", "laptop"] }), at = { target: { state: "exact" } as QueueTarget };
  clock.step(5000);
  addAttempts(demo.world, S);
  const controls = createPhoneControls({ app: createMystical(demo.world), queueTarget: () => at.target, now: clock.now });
  const butlers = createButlers({ app: controls.app, link: demo.world.link, starting: controls.starting, clock }), desk = await butlers.desk(S, B);
  await desk.open();
  await desk.load("recs");
  // session/settings without a pick only reads.
  const posts = () => demo.world.traffic.filter((r) => r.method === "POST" && !r.path.endsWith("session/settings")).map((r) => r.path.replace("/node/api/", ""));
  return { ...demo, clock, controls, butlers, desk, at, posts, now: () => desk.getSnapshot(), task: (seq: number) => desk.getSnapshot().board!.tasks.find((t) => t.seq === seq)! };
}

test("what holds the Butler's chat holds the work it would start, and never a Deny, a cancel or a note", async () => {
  const s = await setup(), rec = s.now().recs.value!.cards[0]!.rows[0]!;
  const starts = async () => [await s.desk.startRecs([rec]), await s.desk.setTask(s.task(6), "queued"), await s.desk.startRetro("open")];
  s.controls.moved({ nodeId: S, chatId: B });
  assert.deepEqual(await starts(), [false, false, false]);
  assert.deepEqual(s.posts(), []);
  assert.equal(await s.desk.setTask(s.task(3), "cancelled"), true);
  await s.desk.openCard(s.task(1), s.task(1).cards[0]!);
  assert.equal(await s.desk.answerPermission(s.now().card!.key, "deny"), true);
  assert.equal(s.posts().length, 2);
});

test("what holds the Butler's chat holds a Retro's message to it, and not dropping the Retro", async () => {
  const s = await setup(), seen = () => s.now().retro.value!;
  await s.desk.load("retro");
  assert.equal(await s.desk.draftRetro(seen().items[0]!, { state: "answered", picks: [0], none: false, reply: "" }), true);
  s.controls.moved({ nodeId: S, chatId: B });
  assert.equal(await s.desk.sendRetro(seen()), false);
  assert.match(s.now().notice!.text, /^Nothing was sent\./);
  assert.deepEqual(s.posts(), ["butler/retro/item"]);
  assert.equal(await s.desk.dropRetro(seen()), true);
  assert.deepEqual(s.posts(), ["butler/retro/item", "butler/retro/drop"]);
});

// The desktop gives each a folder by itself: contract/butler/real.check.ts has where they start.
test("the folder of the Butler's own chat holds back none of its starts, but still an automation's or a flow's", async () => {
  for (const state of ["worktree", "unknown"] as const) {
    const s = await setup(), rec = s.now().recs.value!.cards[0]!.rows[0]!;
    s.at.target = { state };
    s.studio.seed.retro = { retro: null, items: [] }; // one that is open keeps a second from starting
    assert.equal(await s.desk.startRecs([rec]), true, s.now().notice?.text);
    assert.equal(await s.desk.setTask(s.task(6), "queued"), true, s.now().notice?.text);
    assert.equal(await s.desk.startRetro("open"), true, s.now().notice?.text);
    assert.deepEqual(s.posts(), ["butler/recs/start", "butler/attempt", "butler/retro/start"]);
    const got = await s.controls.starting(S, B, async () => assert.fail("it isn't let through"));
    assert.ok("held" in got && /could run in another folder/.test(got.held));
  }
});

test("the same id on two desktops is two Butlers, and an unpaired one leaves nothing", async () => {
  const s = await setup(), other = await s.butlers.desk(IDS.laptop, B);
  await other.open();
  assert.equal(other.getSnapshot().board, null, "Studio's board isn't Laptop's");
  assert.ok(s.now().board);
  s.butlers.opened(S, BUTLER_IDS.publish, { chatId: B, seq: 1 });
  assert.equal(s.butlers.openedFrom(IDS.laptop, BUTLER_IDS.publish), null);
  s.butlers.forget(S);
  assert.equal(s.now().board, null);
  assert.equal(s.butlers.openedFrom(S, BUTLER_IDS.publish), null);
  assert.notEqual(await s.butlers.desk(S, B), s.desk);
});

test("a pinned Butler is one row, which says so when its own chat asks, and another desktop's chat of that id stays", () => {
  const chat = (machine: string, id: string, more = {}) => ({ machine, id, workspace: "default", project: "/shop", title: id, at: 1, ...more });
  const data = (lane?: "ask"): SidebarData => ({ machines: ["a", "b"].map((id) => ({ id, name: id, state: "online", workspaces: [{ id: "default", name: "Default" }] })), projects: [], loading: false,
    chats: [chat("a", "butler", lane ? { lane } : {}), chat("b", "butler"), chat("a", "other")],
    butlers: [1, 2].map(() => ({ machine: "a", id: "butler", workspace: "default", project: "/shop", name: "Harbor", line: "1 working", needs: 0, state: "work" })) });
  for (const tab of ["recent", "projects", "attention"] as const) {
    const items = (d: SidebarData) => buildList({ data: d, prefs: { ...DEFAULT_PREFS, tab, openLanes: ["idle", "unknown"] }, scope: scopeOf(d.machines, DEFAULT_PREFS), find: "" });
    const rows = items(data());
    assert.deepEqual(rows.flatMap((i) => (i.t === "butler" ? [i.pin.line] : i.t === "chat" ? [`${i.chat.machine}/${i.chat.id}`] : [])).sort(), ["1 working", "a/other", "b/butler"], tab);
    assert.deepEqual(items(data("ask")).flatMap((i) => (i.t === "butler" ? [[i.pin.state, i.pin.line]] : [])), [["ask", "Waits for your answer"]]);
  }
});

test("no two samples share an id, or one would stand for the other in the development build", () => {
  const all = [IDS, BUTLER_IDS, BUTLER_CHATS, EVENT_CHATS, BOARD_CHATS, GIT_CHATS, COMPACT_CHATS, LIMIT_CHATS, PIN_CHATS, TASK_CHATS, HELPERS, [ASIDE.chat]].flatMap((x) => Object.values(x).flat() as string[]);
  assert.deepEqual(all.filter((id, i) => all.indexOf(id) !== i), []);
});
