/* A mystical:// link in the app itself, drawn on React Native's renderer: app.ts says what is real in
   here. The system's own part, how a link reaches the app, isn't: `hear` stands in for it. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { linkWords as say, SETTLE_MS } from "../../shared/chatLinks/index.ts";
import { IDS } from "../mock/index.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const S = IDS.studio, link = (id: string) => `mystical://session/${id}`, TWIN = link(IDS.shortChat), ONLY = link(IDS.longChat), QUESTION = say.TITLE.chat;
const wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });
/** After a page closed: longer than both pauses in which nothing is taken. */
const calm = () => wait(1000 + SETTLE_MS);

async function setup(t: TestContext) {
  const x = createAppHarness(twinWorld(), { file: { name: "a.txt", mime: "text/plain", size: 2 } });
  t.after(() => x.end());
  const ready = async () => { await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.until(() => x.has(/^Tidy the reading list/) && x.has(/^Try the new checkout/), "the lists"); };
  const pick = async (name: string) => { await x.tap(new RegExp(`^${name}`)); };
  /** The link's page is up, and the line isn't. */
  const refused = (words: string, what: string) => { assert.equal(x.sees(QUESTION), false, what); assert.ok(x.sees(words), `${what}: ${x.texts().slice(-5).join(" | ")}`); };
  return { ...x, ready, pick, refused };
}

test("a link waits for the first screen, for a start and for every fault, and none comes later by itself", async (t) => {
  const x = await setup(t);
  assert.deepEqual([x.ears.length, x.did.initial], [1, 1], "heard outside every screen");
  await x.hear(TWIN);
  // Its settings can't be read yet: the app is there and draws nothing.
  const open = x.hold();
  await x.draw(); await x.hear(TWIN);
  assert.deepEqual(x.texts(), []);
  open(); await x.ready();
  x.refused(say.REFUSED.down, "from before the first screen");
  await x.tap(/^Dismiss this note/); await x.draw();
  assert.equal(x.sees(QUESTION), false);

  for (let i = 0; i < 3; i++) {
    x.is.broken = (name) => name === "StatusBar"; await x.draw();
    await x.until(() => x.sees(/^The app couldn't draw/), "the whole app down");
    await x.hear(TWIN); await x.tap("Try again", 2); await x.hear(ONLY); await x.tap("Try again");
    x.is.broken = null; await x.tap("Try again");
    await x.until(() => x.has("Recent"), "drawn again");
    x.refused(say.REFUSED.down, `after fault ${i}`);
  }
  await x.startLink(TWIN);
  assert.equal(x.sees(QUESTION), false, "the start link is an old one by now");
  await x.hear(TWIN);
  assert.ok(x.sees(QUESTION), "one new press");
  assert.deepEqual([x.ears.length, x.did.initial], [1, 1], "still one listener");
  assert.equal(x.writes().length, 0);
});

test("a cold start's own link opens no page, and the second press does", async (t) => {
  const x = await setup(t);
  await x.ready(); await x.startLink(TWIN);
  x.refused(say.REFUSED.start, "cold");
  await x.hear(TWIN); assert.ok(x.sees(QUESTION));
  assert.equal(x.sees(say.REFUSED.start), false);
});

test("a desktop is picked by hand, and exactly its chat of that id opens, once", async (t) => {
  const x = await setup(t);
  await x.ready();
  await x.hear(ONLY); await x.pick("Laptop");
  assert.ok(x.sees(say.sayNoMatch("no", "Laptop")), "Studio's chat isn't Laptop's");
  assert.equal(x.has(/^Open on/), false);
  await x.tap("Choose another desktop"); await x.tap("Don't open"); await calm();
  await x.hear(TWIN);
  assert.ok(!x.texts().slice(x.texts().indexOf(QUESTION)).some((l) => /Tidy|Try the new/.test(l)), "no title is said");
  const from = x.world.traffic.length;
  await x.pick("Laptop"); assert.ok(x.sees(say.found("Laptop")));
  assert.equal(x.world.traffic.length, from, "a link and a pick ask nobody");
  await x.tap("Open on Laptop", 2);
  await x.until(() => !!x.field("composer"), "the chat");
  const head = x.nodes().filter((n) => n.props["accessibilityRole"] === "header").map((n) => x.words(n));
  assert.ok(head.includes("Try the new checkout") && !head.includes("Tidy the reading list"), head.join(" | "));
  assert.equal(x.writes().length, 0);
});

test("malformed, foreign, doubled and other links change nothing, and none of their text is shown, said or kept", async (t) => {
  const x = await setup(t), MARK = "zqxlink";
  await x.ready();
  for (const bad of [`mystical://run/${MARK}`, `mystical://session/${MARK}/../x`, `mystical://open?s=${MARK}&s=b`, `mystical://session/%7A${MARK}`, `mystical://session/${MARK}#x`, `mystical://${"a".repeat(200)}${MARK}`]) {
    await x.hear(bad); assert.ok(x.sees(say.TITLE.unreadable), bad); await x.tap("Close"); await calm();
  }
  for (const other of [`https://example.com/${MARK}`, `exp://x/${MARK}`, ""]) { await x.hear(other); assert.equal(x.sees(say.TITLE.unreadable) || x.sees(QUESTION), false, other); }
  await x.hear(TWIN); await x.pick("Studio"); await x.hear(TWIN); await x.hear(`mystical://open?s=${IDS.shortChat}`);
  assert.equal(x.sees(say.MORE), false, "the same link again");
  await x.hear(link(MARK));
  assert.ok(x.sees(say.MORE) && x.has("Open on Studio"), "the pick stays, the other is left out");
  await x.tap("Don't open"); await x.hear(TWIN); assert.equal(x.sees(QUESTION), false, "one press handed over twice");
  const all = JSON.stringify([x.texts(), x.said, [...x.kept], x.logged, x.nodes().map((n) => n.props["accessibilityLabel"]), x.world.traffic]);
  assert.ok(!all.includes(MARK) && !all.includes("mystical://"));
});

test("access that is gone, a desktop that is silent and one that was forgotten: a kept press opens nothing", async (t) => {
  for (const what of ["lowered", "removed", "silent", "forgotten"] as const) {
    const x = await setup(t);
    await x.ready(); await x.hear(TWIN); await x.pick("Studio");
    const kept = x.grab("Open on Studio")!, desk = x.world.desktop(S);
    if (what === "lowered") desk.setLevel("run");
    if (what === "removed") desk.removeDevice();
    if (what === "silent") x.world.down.add("lan");
    if (what === "forgotten") {
      await x.tap("Don't open"); await calm();
      await x.tap("Settings"); await x.tap(/^Studio\. /); await x.tap("Forget Studio"); await x.tap("Forget it");
      await x.until(() => !x.has(/^Tidy the reading list/), "Studio gone");
    } else { await x.refresh(); await x.until(() => !x.has("Open on Studio"), what); }
    kept(); await x.settle();
    assert.equal(!!x.field("composer"), false, what);
    assert.equal(x.writes().filter((r) => /session|run$/.test(r.path)).length, 0, what);
    await x.end();
  }
});

test("a sheet, a page and a part that failed each keep a link out, and what was typed, staged and asked stays", async (t) => {
  const x = await setup(t);
  await x.ready(); await x.tap(/^Tidy the reading list/);
  await x.until(() => x.has(/Change how it runs/), "the chat");
  await x.type("composer", "approve"); await x.tap(/^Send to/);
  await x.until(() => x.has(/^Allow/), "a card");
  await x.type("composer", "my words");
  const writes = x.writes().length;
  const out = async (what: string) => { await x.hear(TWIN); x.refused(say.REFUSED.held, what); await x.tap(/^Dismiss this note/); };
  await x.tap("Attach"); await out("attach"); await x.tap("A file from this phone"); await x.until(() => x.sees(/a\.txt/), "the file"); if (x.has("Close")) await x.tap("Close");
  await x.tap(/Change how it runs/); await out("how it runs"); await x.tap("Close");
  await x.tap("About this chat"); await x.tap(/^Manage chat/); await out("a page"); await x.tap("Close");
  await wait(SETTLE_MS + 50);
  x.is.broken = (name) => name === "KeyboardAvoidingView"; await x.tap(/^Manage chat/);
  assert.ok(x.sees("This page couldn't be shown")); await out("a page that failed"); await x.tap("Try again"); await out("and failed again");
  await x.tap("Close"); await wait(SETTLE_MS + 50);
  x.is.broken = (_, p) => p["testID"] === "transcript"; await x.tap("Back to the chat"); await x.draw();
  await x.until(() => x.sees(/^This chat couldn't be shown/), "a chat that failed"); await out("a chat that failed");
  x.is.broken = null; await x.tap("Try again");
  await x.until(() => x.has(/^Allow/), "the card again"); await wait(SETTLE_MS + 50);
  assert.equal(x.sees(QUESTION), false, "nothing comes later");
  await x.hear(TWIN); assert.ok(x.sees(QUESTION), "a new press"); await x.tap("Don't open");
  assert.equal(x.field("composer")!.props["value"], "my words");
  assert.ok(x.sees(/a\.txt/) && x.has(/^Allow/));
  assert.equal(x.writes().length, writes, "nothing was sent or answered");
});

test("the link's own page fails, over and over: the app stays, the link goes, and only a new press asks again", async (t) => {
  const x = await setup(t);
  await x.ready();
  for (let i = 0; i < 3; i++) {
    x.is.broken = (_, p) => p["children"] === say.ASK;
    await x.hear(TWIN);
    x.refused(say.REFUSED.down, `try ${i}`); assert.ok(x.has("Settings")); assert.equal(x.has("Try again"), false);
    x.is.broken = null; await x.draw(); await calm();
    assert.equal(x.sees(QUESTION), false, "mending it brings nothing back");
  }
  await x.hear(TWIN); assert.ok(x.sees(QUESTION));
  await x.appState("background"); await x.appState("active");
  assert.equal(x.sees(QUESTION), false, "left, it is gone");
  assert.equal(x.writes().length, 0);
});

for (const [part, title, breaks] of [
  ["an entry", "This part couldn't be shown", (_: string, p: Record<string, unknown>) => p["children"] === "Sort the reading list by author"],
  ["a card that waits", "A card that needs you couldn't be shown", (_: string, p: Record<string, unknown>) => p["accessibilityLabel"] === "Allow once"],
] as const) test(`${part} that failed has its own Try again, so it keeps a link out, and none comes after it`, async (t) => {
  const x = await setup(t), chat = async () => { await x.tap(/^Tidy the reading list/); await x.until(() => x.has(/Change how it runs/), "the chat"); };
  const leave = async () => { await x.tap(/^Back to the sidebar/); await x.until(() => !x.field("composer"), "the sidebar"); };
  await x.ready(); await chat();
  await x.type("composer", "approve"); await x.tap(/^Send to/); await x.until(() => x.has("Allow once"), "the card");
  await x.type("composer", "my words"); await leave();
  const writes = x.writes().length;
  x.is.broken = breaks; await chat(); await x.until(() => x.sees(title), "its stand-in"); await wait(SETTLE_MS + 50);
  const out = async (what: string) => { await x.hear(TWIN); x.refused(say.REFUSED.held, what); assert.equal(x.sees(say.found("Studio")) || x.sees(say.found("Laptop")), false); await x.tap(/^Dismiss this note/); };
  await out("failed");
  await x.type("composer", "my words, and more");
  await x.tap("Try again", 2); assert.ok(x.sees(`${title}, again`)); await out("failed again");
  x.is.broken = null; await x.tap("Try again"); await x.until(() => !x.sees(`${title}, again`) && x.has("Allow once"), "drawn");
  await wait(SETTLE_MS + 50); assert.equal(x.sees(QUESTION), false, "nothing comes later");
  await x.hear(TWIN); assert.ok(x.sees(QUESTION), "a new press");
  if (part !== "an entry") {
    // It fails under a link's page that was there first: the page gives way and stays away.
    x.is.broken = breaks; await x.draw(); await x.until(() => x.sees(`${title}, again`), "failed under the page");
    x.refused(say.REFUSED.held, "it gives way"); await x.tap(/^Dismiss this note/);
    x.is.broken = null; await x.tap("Try again"); await x.until(() => x.has("Allow once"), "drawn"); await calm();
    assert.equal(x.sees(QUESTION), false, "and doesn't come back");
  } else { await x.tap("Don't open"); await calm(); }
  assert.equal(x.field("composer")!.props["value"], "my words, and more");
  assert.ok(x.has("Allow once")); assert.equal(x.writes().length, writes, "nothing was sent or answered");
  // One that stays broken holds only while its chat is on screen.
  await leave(); x.is.broken = breaks; await chat(); await x.until(() => x.sees(title), "failed"); await leave(); await calm();
  await x.hear(TWIN); assert.ok(x.sees(QUESTION), "a chat that was left keeps nothing out");
});
