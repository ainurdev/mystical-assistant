/* Chats whose title is the start of a message that Mystical wrote, where another chat's name is asked for: the chats a queued prompt can
   move to, the question before it does, and a Butler task's chat, opened or named by its designs. In the app itself (app.ts says what is
   real in here). All that is drawn, read out or stands in a field is looked at. Which chat it is goes by its id. Nothing runs. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { BUTLER_IDS, withButlers } from "../butler/index.ts";
import type { DesktopSpec, MockChat } from "../mock/desktop.ts";
import { IDS } from "../mock/index.ts";
import { addQueueRows } from "../projects/sendMock.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const S = IDS.studio, C = IDS.shortChat, LEAK = /\[mystical\]|Count the lamps|INVENTED PROMPT/, hid = (id: string) => `Chat, name not shown (id …${id.slice(-6)})`;
const RAW = "[mystical] A task of yours moved. #1 Count the lamps", ONE = `${"a".repeat(26)}000001`, TWO = `${"a".repeat(26)}000002`, JOB = `${"a".repeat(26)}000003`, NAMED = `${"a".repeat(26)}000004`;

function kit(t: TestContext) {
  const world = twinWorld(), chats = world.desktop(S)["chats"] as Map<string, MockChat>;
  const x = createAppHarness(world); t.after(() => x.end());
  const out = () => [...x.texts(), ...x.said, ...x.nodes().flatMap((n) => ["accessibilityLabel", "accessibilityHint", "accessibilityValue", "value", "defaultValue", "placeholder"].map((k) => n.props[k]))].filter(Boolean).map((s) => (typeof s === "string" ? s : JSON.stringify(s)));
  const clean = (when: string) => assert.deepEqual(out().filter((s) => LEAK.test(s)).map((s) => s.slice(0, 90)), [], when), says = (s: string) => out().some((o) => o.includes(s));
  const calm = async () => { await new Promise<void>((ok) => { setTimeout(ok, 60); }); await x.settle(); };
  return { ...x, world, chats, out, clean, says, calm };
}
const like = (s: string) => new RegExp(s.replace(/[()?[\]…]/g, "\\$&"));

test("Move to another chat: two chats without a name to show are told apart by their ids, one with a name keeps it, and the prompt goes to the one tapped", async (t) => {
  const x = kit(t), { chat, ...rest } = x.chats.get(C)!, desk = x.world.desktop(S);
  for (const [id, more] of [[ONE, { title: RAW }], [TWO, { title: "untitled", title_visible: false }], [JOB, { title: "INVENTED PROMPT words", origin: "rivendell:team", job: { kind: "review", title: "Lighthouse job", request: "r1", instance: "11111111", outcome: "completed" } }], [NAMED, { title: "The maps" }]] as const)
    x.chats.set(id, { ...rest, turns: [], events: [], chat: { ...chat, id, ...more } } as unknown as MockChat);
  addQueueRows(x.world); desk.sendThere(C, "long");
  const real = desk.handle.bind(desk); // the pretend line has no move of its own: it takes one, and says what is in it
  desk.handle = (from, method, path, sent) => (path === "/node/api/send/queue/move" ? real(from, "GET", `/node/api/send/queue?session_id=${C}`, undefined) : real(from, method, path, sent));
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.until(() => x.has(/^Tidy the reading list/), "the lists");
  await x.tap(/^Tidy the reading list, .*Studio/); await x.until(() => x.has(/^Stop the work/) && !!x.field("composer"), "its turn");
  await x.type("composer", "Then the maps"); await x.until(() => x.has("Queue") && !!x.grab("Queue"), "Queue"); await x.tap("Queue"); await x.until(() => x.has(/^Queue on Studio: 1 waiting/), "its queue"); const first = x.writes().length; await x.tap(/^Queue on Studio: 1 waiting/);
  await x.until(() => x.has(/^Number 1, Then the maps/), "what waits"); await x.tap(/^Number 1, Then the maps/); await x.until(() => x.has("Move to another chat…") && !!x.grab("Move to another chat…"), "Move");
  await x.tap("Move to another chat…"); await x.until(() => x.sees("To which chat?"), "the chats");
  x.clean("the chats"); for (const name of [hid(ONE), hid(TWO), "Lighthouse job", "The maps"]) assert.ok(x.has(like(name)), name);
  await x.tap(like(hid(TWO))); await x.until(() => x.says("Move it to"), "the question"); x.clean("the question"); assert.ok(x.says(`Move it to "${hid(TWO)}"?`));
  await x.until(() => x.has("Move it") && !!x.grab("Move it"), "where it would run"); assert.equal(x.writes().length, first, "a look sends nothing");
  await x.tap("Move it"); await x.until(() => x.writes().length > first, "it goes"); x.clean("moved");
  assert.deepEqual(x.writes().slice(first).map((r) => r.path), ["/node/api/send/queue/move"]); const sent = JSON.stringify(x.writes()[first]!.body); assert.ok(sent.includes(TWO) && !sent.includes(ONE) && !/not shown|untitled/.test(sent), sent);
});

for (const [what, listed, title, name] of [["with such a title, in this phone's list", true, RAW, hid(BUTLER_IDS.publish)], ["with such a title, not in it", false, RAW, "Publish the spring page"], ["with a name of its own", true, "Rooms by the harbor", "Rooms by the harbor"]] as const) test(`a task's chat ${what}: its designs and the chat opened from it call it ${name === title ? "that" : "something that may be shown"}, before and after it is read`, async (t) => {
  const x = kit(t), specs = [S, IDS.laptop].map((id) => ({ id, chats: [] as MockChat[] })), live = withButlers(specs as unknown as DesktopSpec[]), T = BUTLER_IDS.publish;
  x.world.desktop(S).experimental = true; for (const d of specs) for (const c of d.chats) (x.world.desktop(d.id)["chats"] as Map<string, MockChat>).set(c.chat.id, c);
  const { studio } = live(x.world); x.chats.get(T)!.chat.title = title;
  studio.seed.tasks[0]!.designs = [{ title: "Front page", pages: 2, board: "ab".repeat(16), session: T }];
  const real = x.world.link.request.bind(x.world.link), held: (() => void)[] = []; let hold = false;
  x.world.link.request = async (r) => {
    if (hold && r.path.includes(`sessions/${T}`)) await new Promise<void>((ok) => { held.push(ok); });
    const got = await real(r), b = got.body as { tasks?: { session: string; session_title: string }[]; sessions?: { id: string }[] } | null;
    for (const k of b?.tasks ?? []) if (k.session === T) k.session_title = title;       // the desktop's board says the chat's own title
    if (!listed && b?.sessions) b.sessions = b.sessions.filter((c) => c.id !== T);
    return got;
  };
  await x.draw(); await x.until(() => x.has(/^Butler Harbor release/), "the sidebar"); await x.tap(/^Butler Harbor release/); await x.until(() => x.has("About this chat"), "the chat"); await x.calm();
  await x.tap("About this chat"); await x.until(() => x.has("Butler"), "the tabs"); await x.tap("Butler"); await x.until(() => x.has(/^#1 Publish the spring page/), "the board"); await x.tap(/^#1 Publish the spring page/);
  await x.until(() => x.has("Open its chat") && x.sees("Designs"), "the task"); x.clean("the task and its designs"); assert.ok(x.says(`in “${name}”`), "its designs name it");
  hold = true; await x.tap("Open its chat"); await x.until(() => held.length > 0, "the chat, being read"); x.clean("before it is read");
  hold = false; for (const go of held) go(); await x.until(() => !!x.field("composer"), "the chat"); await x.calm(); x.clean("once it is read"); assert.ok(x.says(name), `its name: ${x.texts().slice(0, 6).join(" | ")}`);
  await x.tap("About this chat"); await x.until(() => x.has(/^Manage chat/), "the Session tab"); x.clean("the Session tab"); assert.equal(x.writes().length, 0);
});
