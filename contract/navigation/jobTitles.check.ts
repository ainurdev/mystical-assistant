/* A job's chat on the pages that manage it and that count what sharing it would include, in the app itself (app.ts says what
   is real in here): its own title, which can be the prompt's first words, is neither drawn, read out nor put in a field.
   Every name is invented, and nothing runs or is sent to anyone. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { addChatManagement } from "../chatManagement/mock.ts";
import type { MockChat } from "../mock/desktop.ts";
import { IDS } from "../mock/index.ts";
import { addShares } from "../teamShares/mock.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const S = IDS.studio, L = IDS.laptop, C = IDS.shortChat, NAME = "Invented lighthouse job", PROMPT = "INVENTED PROMPT words", TWIN = "Laptop lamp chat", NEW = "Lamp room, tidied";
const JOB = { kind: "review", title: NAME, request: "r1", instance: "11111111", outcome: "completed" };
const wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });

async function setup(t: TestContext, { chat = {}, name = NAME }: { chat?: object; name?: string } = {}) {
  const world = twinWorld(), of = (id: string) => (world.desktop(id)["chats"] as Map<string, MockChat>).get(C)!.chat;
  Object.assign(of(S), { title: PROMPT, origin: "rivendell:team", device: null, team: null, job: JOB }, chat); Object.assign(of(L), { title: TWIN });
  for (const id of [S, L]) world.desktop(id).experimental = true;
  const manage = addChatManagement(world), shares = addShares(world), x = createAppHarness(world); t.after(() => x.end());
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.until(() => x.has(new RegExp(`^${TWIN}`)), "the lists");
  /** All that is drawn, read out, hinted at or stands in a field. */
  const out = () => [...x.texts(), ...x.said, ...x.nodes().flatMap((n) => ["accessibilityLabel", "accessibilityHint", "accessibilityValue", "value", "defaultValue", "placeholder"].map((k) => n.props[k]))].filter(Boolean).map((s) => (typeof s === "string" ? s : JSON.stringify(s)));
  const clean = (when: string) => assert.deepEqual(out().filter((s) => s.includes(PROMPT)), [], when);
  const field = () => x.nodes().findLast((n) => typeof n.props["onChangeText"] === "function" && /^(New name|Name)/.test(String(n.props["accessibilityLabel"])))!;
  const type = async (s: string) => { (field().props["onChangeText"] as (s: string) => void)(s); await x.settle(); };
  const session = async (row: RegExp) => { await x.tap(row); await x.until(() => !!x.field("composer"), "the chat"); await x.tap("About this chat"); await x.until(() => x.has(/^Manage chat/), "the Session tab"); };
  const job = async () => { await x.tap(/^Plugins/); await x.until(() => x.has(new RegExp(`^${name}`)), "the job"); await session(new RegExp(`^${name}`)); };
  const page = async (row: RegExp, there: () => boolean) => { await x.tap(row); await x.until(there, String(row)); };
  const toManage = () => page(/^Manage chat/, () => x.has("Rename")), toShare = () => page(/^What sharing would include/, () => x.has("Count what would go"));
  const review = async (s: string) => { await x.tap("Rename"); await type(s); await x.tap("Review"); await x.until(() => x.sees("Rename?"), "the review"); };
  return { ...x, of, manage: manage.get(S)!, shares: shares.get(S)!, out, clean, field, type, session, job, toManage, toShare, review };
}

for (const [what, chat, name] of [
  ["with a name", {}, NAME], ["without one", { job: { ...JOB, title: "" } }, "Review"], ["whose name holds an address", { job: { ...JOB, title: "See sample.example/path?item=fake" } }, "Review"], ["known only by where it came from", { job: null }, "Rivendell job"],
] as const) test(`a job's chat ${what}: neither page shows its own title, and Rename starts empty`, async (t) => {
  const x = await setup(t, { chat, name }); await x.job(); await x.toManage();
  assert.ok(x.sees(name)); x.clean("the menu");
  await x.tap("Rename"); assert.equal(x.field().props["value"], ""); assert.equal(x.grab("Review"), null, "nothing typed, nothing to look at"); x.clean("the field");
  assert.ok(x.out().some((s) => /can be the first words of the job's prompt, so it isn't shown here/.test(s)), "says why it is empty");
  await x.tap("Cancel"); await x.until(() => x.has("Rename"), "the menu"); await x.tap("Close");
  await x.toShare(); assert.ok(x.sees(name)); x.clean("before the count");
  await x.tap("Count what would go"); await x.until(() => x.has("Count again"), "the count"); assert.ok(x.sees(name)); x.clean("the count");
  assert.ok(x.out().some((s) => s.includes(`The title that goes is the one the chat has on Studio, not “${name}”`)));
  assert.deepEqual([x.writes().length, x.shares.writes.length], [0, 0]); assert.equal(x.of(S).title, PROMPT);
});

test("a new name for a job's chat goes out once, as typed, after a yes; Cancel, Back and blanks send nothing", async (t) => {
  const x = await setup(t); await x.job(); await x.toManage(); const none = (when: string) => assert.equal(x.writes().length, 0, when);
  await x.tap("Rename"); await x.type("   "); assert.equal(x.grab("Review"), null); await x.type(NEW); await x.tap("Cancel"); none("cancelled");
  await x.until(() => x.has("Rename"), "the menu"); await x.tap("Rename"); assert.equal(x.field().props["value"], "", "what was given up isn't kept"); await x.tap("Back"); none("back");
  await x.until(() => x.has("Rename"), "the menu"); await x.review(NEW); assert.ok(x.sees(NEW)); x.clean("the review"); await x.tap("Cancel"); none("the review, cancelled");
  await x.until(() => x.has("Rename"), "the menu"); await x.review(NEW); await x.tap("Rename", 2); await x.until(() => x.sees(new RegExp(`^Studio calls it “${NEW}” now\\. This phone goes on calling it “${NAME}”`)), "the result"); x.clean("the result");
  assert.deepEqual(x.writes().map((r) => [r.nodeId, r.path, r.body]), [[S, `/node/api/sessions/${C}/retitle`, { title: NEW }]]);
  assert.deepEqual([x.of(S).title, x.of(L).title], [NEW, TWIN], "the same id on another desktop is another chat");
});

test("a job's chat that got another title meanwhile isn't renamed, a lost answer names neither, and archiving shows the job's name", async (t) => {
  const x = await setup(t); await x.job(); await x.toManage(); await x.review(NEW);
  x.of(S).title = `${PROMPT}, again`; await x.tap("Rename"); await x.until(() => x.sees("Not changed"), "stale"); assert.equal(x.writes().length, 0); x.clean("stale");
  await x.tap("Back"); await x.until(() => x.has("Rename"), "the menu"); await x.review(NEW);
  x.world.lose("request"); await x.tap("Rename"); await x.until(() => x.has("Look at the chat again"), "not known"); x.clean("not known");
  assert.ok(x.out().some((s) => s.includes(`the chat “${NAME}” still had its old name there`))); assert.equal(x.of(S).title, `${PROMPT}, again`);
  await x.tap("Look at the chat again"); await x.until(() => x.has(/^Archive as done/), "the menu"); await x.tap(/^Archive as done/);
  await x.until(() => x.sees("Not changed") || x.sees("Archive as done?"), "what archiving would do"); x.clean("archiving");
});

test("Copy or move and the archived list, one step further, keep to the job's name too", async (t) => {
  const x = await setup(t); await x.job(); await x.toManage(); await x.tap(/^Copy or move/); await x.until(() => x.has(/^Copy this chat/), "its page"); assert.ok(x.sees(NAME)); x.clean("Copy or move"); await x.tap("Close");
  // A history's row doesn't carry the job, only where the chat came from.
  x.of(S).archived = 1; await x.tap("Back to the chat"); await x.tap(/^Back to the sidebar/); await x.tap("Settings"); await x.until(() => x.has(/^Archived chats/), "the settings"); await x.tap(/^Archived chats/);
  await x.until(() => x.has(/^Rivendell job/), "the archived job"); x.clean("the list"); await x.tap(/^Rivendell job/); await x.until(() => x.has("Rename"), "its page"); assert.ok(x.sees(NAME)); x.clean("its page"); assert.equal(x.writes().length, 0);
});

test("an ordinary chat, also one of the same id, has its own title on both pages and in the field", async (t) => {
  const x = await setup(t); await x.session(new RegExp(`^${TWIN}`)); await x.toManage(); assert.ok(x.sees(TWIN));
  await x.tap("Rename"); assert.equal(x.field().props["value"], TWIN); assert.equal(x.field().props["accessibilityLabel"], "Name"); assert.equal(x.grab("Review"), null, "its name already");
  await x.type(NEW); await x.tap("Review"); await x.until(() => x.sees("Rename?"), "the review"); assert.ok(x.sees("Name now")); await x.tap("Rename"); await x.until(() => x.sees(`It is called “${NEW}” now.`), "the result");
  assert.deepEqual([x.of(L).title, x.of(S).title, x.writes().length], [NEW, PROMPT, 1]); await x.tap("Close");
  await x.toShare(); await x.tap("Count what would go"); await x.until(() => x.has("Count again"), "the count"); assert.ok(x.sees(NEW)); assert.ok(!x.out().some((s) => /The title that goes is/.test(s)));
});

for (const level of ["work", "run", "removed"] as const) test(`${level === "removed" ? level : `lowered to ${level}`} with a page open: its kept presses send nothing, and no title comes out`, async (t) => {
  const lose = async (x: Awaited<ReturnType<typeof setup>>) => { if (level === "removed") x.world.desktop(S).removeDevice(); else x.world.desktop(S).setLevel(level); await x.refresh(); await wait(50); await x.settle(); };
  const x = await setup(t); await x.job(); await x.toManage(); await x.review(NEW);
  const yes = x.grab("Rename")!; await lose(x); x.clean("the review"); yes(); await wait(50); await x.settle(); yes(); await wait(50); await x.settle();
  assert.deepEqual([x.writes().length, x.of(S).title], [0, PROMPT]); x.clean("after the press");
  const y = await setup(t); await y.job(); await y.toShare(); await y.tap("Count what would go"); await y.until(() => y.has("Count again"), "the count");
  const again = y.grab("Count again")!; await lose(y); y.clean("the count"); const asked = y.shares.asked.length; again(); await wait(50); await y.settle();
  assert.deepEqual([y.writes().length, y.shares.writes.length, y.shares.asked.length - asked, y.has("Count again")], [0, 0, 0, false]); y.clean("after the press");
});
