/* A Butler that nobody named, whose title is the start of a message that Mystical wrote: its card, its board, making a chat one,
   and a new one beside it, in the app itself (app.ts says what is real in here). All that is drawn, read out or stands in a field
   is looked at. The title is the real desktop's, over invented tasks (contract/butlerRows/real.json). Nothing runs. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { BUTLER_IDS, withButlers } from "../butler/index.ts";
import { addButlerSetup } from "../butlerSetup/mock.ts";
import type { DesktopSpec, MockChat } from "../mock/desktop.ts";
import { IDS } from "../mock/index.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const { ids, steps } = JSON.parse(readFileSync(new URL("../butlerRows/real.json", import.meta.url), "utf8")) as { ids: Record<string, string>; steps: Record<string, Record<string, { body: { butlers: { id: string; title: string }[] } }>> };
const RAW = steps["named by a first message"]!.butlers!.body.butlers.find((b) => b.id === ids.pinned)!.title, LEAK = /\[mystical\]|yours moved|Count the/;
const S = IDS.studio, L = IDS.laptop, B = BUTLER_IDS.butler, C = IDS.shortChat, TWIN = "Laptop lamp chat", OWN = "Laptop's harbor", hid = (id: string) => `Chat, name not shown (id …${id.slice(-6)})`;
const wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });

async function setup(t: TestContext, { title = RAW, name = "" } = {}) {
  const world = twinWorld(), chats = (id: string) => world.desktop(id)["chats"] as Map<string, MockChat>, specs = [S, L].map((id) => ({ id, chats: [] as MockChat[] })), live = withButlers(specs as unknown as DesktopSpec[]);
  for (const d of specs) { world.desktop(d.id).experimental = true; for (const c of d.chats) chats(d.id).set(c.chat.id, c); }
  const { studio, laptop } = live(world), theirs = chats(L).get(laptop.seed.id)!;
  Object.assign(studio.seed, { title, name }); chats(S).get(B)!.chat.title = title;
  chats(L).delete(laptop.seed.id); laptop.seed.id = theirs.chat.id = B; chats(L).set(B, theirs);          // the same id there is another Butler
  Object.assign(laptop.seed, { title: OWN, name: "" }); theirs.chat.title = OWN;
  Object.assign(chats(S).get(C)!.chat, { title, origin: "dashboard", device: null, team: null, job: null }); chats(L).get(C)!.chat.title = TWIN;
  const setups = addButlerSetup(world, { boards: { [S]: [studio], [L]: [laptop] } });
  const x = createAppHarness(world); t.after(() => x.end());
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.until(() => x.has(new RegExp(`^${TWIN}`)), "the lists");
  const out = () => [...x.texts(), ...x.said, ...x.nodes().flatMap((n) => ["accessibilityLabel", "accessibilityHint", "accessibilityValue", "value", "defaultValue", "placeholder"].map((k) => n.props[k]))].filter(Boolean).map((s) => (typeof s === "string" ? s : JSON.stringify(s)));
  const clean = (when: string) => assert.deepEqual(out().filter((s) => LEAK.test(s)), [], when), says = (s: string) => out().some((o) => o.includes(s));
  const like = (row: string) => new RegExp(`^${row.replace(/[()?[\]]/g, "\\$&")}`);
  const board = async (row: string) => { await x.tap(like(`Butler ${row}`)); await x.until(() => x.has("About this chat"), "the chat"); await wait(30); await x.settle(); await x.tap("About this chat"); await x.until(() => x.has("Butler"), "the tabs"); await x.tap("Butler"); await x.until(() => x.has(/^(Unpin|Pin) this Butler/), "the board"); };
  const role = async (row: string) => { await x.tap(like(row)); await x.until(() => !!x.field("composer"), "the chat"); await x.tap("About this chat"); await x.until(() => x.has(/^Make this chat a Butler/), "the Session tab"); await x.tap(/^Make this chat a Butler/); await x.until(() => x.has("Make it a Butler"), "the look"); };
  /** What stands in for a name is no name: it leaves this phone in nothing, and is kept nowhere. */
  const kept = () => { for (const s of [...x.kept.values(), ...world.traffic.map((r) => `${r.path} ${JSON.stringify(r.body ?? "")}`)]) assert.doesNotMatch(s, /name not shown/); };
  return { ...x, chats, setups, studio, out, clean, says, like, board, role, kept };
}

test("its card and the head of its board say that its name isn't shown; the Butler of the same id on Laptop has its own", async (t) => {
  const x = await setup(t);
  assert.ok(x.has(x.like(`Butler ${hid(B)}, `)), "the card");
  await x.board(hid(B));
  assert.ok(x.sees(hid(B)), "the head"); x.clean("the board");
  await x.tap(/^Back to the chat/); await x.tap(/^Back to the sidebar/); await x.board(OWN);
  assert.ok(x.sees(OWN)); x.clean("Laptop's"); x.kept(); assert.equal(x.writes().length, 0);
});

test("its board goes with the access, and leaves no name behind", async (t) => {
  const x = await setup(t); await x.board(hid(B));
  x.world.desktop(S).removeDevice(); await x.refresh(); await wait(50); await x.settle();
  assert.equal(x.has(/^(Unpin|Pin) this Butler/), false); x.clean("unpaired"); x.kept();
});

for (const [what, title, name, shown] of [["a short name", RAW, "Stock", "Stock"], ["a title of its own", "Get the harbor release out", "", "Get the harbor release out"], ["a quote of such a message", "Why does it say “[mystical] A task”?", "", "Why does it say “[mystical] A task”?"]] as const) {
  test(`${what} is shown as it is`, async (t) => { const x = await setup(t, { title, name }); await x.board(shown); assert.ok(x.sees(shown)); });
}

test("made a Butler: the look and the result name it so, one yes goes out for that id alone, and Laptop's of the same id is as it was", async (t) => {
  const x = await setup(t); await x.role(hid(C));
  assert.ok(x.says(`${hid(C)}\nid …${C.slice(-6)}`)); x.clean("the look"); assert.equal(x.writes().length, 0);
  await x.tap("Make it a Butler", 2); await x.until(() => x.sees(`“${hid(C)}” is a Butler on Studio now.`), "the result"); x.clean("the result");
  assert.deepEqual(x.writes().map((r) => [r.nodeId, r.path, r.body]), [[S, "/node/api/butler/elevate", { session_id: C }]]); x.kept();
  assert.deepEqual([x.setups.get(S)!.isButler(C), x.setups.get(L)!.isButler(C), x.chats(S).get(C)!.chat.title], [true, false, RAW]);
});

test("a chat renamed at the desktop after the look stops the yes, also where this phone calls it the same", async (t) => {
  const x = await setup(t); await x.role(hid(C));
  x.chats(S).get(C)!.chat.title = RAW.replace("Count", "Sort");
  await x.tap("Make it a Butler"); await x.until(() => x.says("Something changed since you looked"), "stopped"); x.clean("stopped"); assert.equal(x.writes().length, 0);
});

test("a new Butler beside it: the note names it so, and nothing is sent by looking", async (t) => {
  const x = await setup(t); await x.tap("Projects"); await x.until(() => x.has(/^New chat in .*shop.* on Studio/i), "the project"); await x.tap(/^New chat in .*shop.* on Studio/i);
  await x.until(() => x.has("Make a Butler instead"), "the new chat"); await x.tap("Make a Butler instead"); await x.until(() => x.has("Make the Butler"), "the look");
  assert.ok(x.says(`a Butler already: “${hid(B)}”`)); x.clean("the look"); assert.equal(x.writes().length, 0); x.kept();
});
