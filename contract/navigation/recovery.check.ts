/* A fault in the app itself, drawn on React Native's renderer: what goes, what stays, and that nothing
   is sent by it. app.ts says what is real in here. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createAppHarness, twinWorld } from "./app.ts";

const DOWN = "The app couldn't draw its screen", CHAT = "This chat couldn't be shown";
async function setup(t: TestContext) {
  const x = createAppHarness(twinWorld(), { file: { name: "a.txt", mime: "text/plain", size: 2 } });
  t.after(() => x.end());
  await x.draw();
  await x.until(() => x.has("Recent"), "the sidebar");
  await x.tap("Recent");
  await x.until(() => x.has(/^Tidy the reading list/), "the list");
  const chat = async () => { await x.tap(/^Tidy the reading list/); await x.until(() => x.has(/Change how it runs/), "the chat"); };
  return { ...x, chat };
}
const text = (x: Awaited<ReturnType<typeof setup>>) => x.field("composer")?.props["value"];
const quiet = (x: Awaited<ReturnType<typeof setup>>) => { assert.ok(x.logged.length); assert.ok(x.logged.every((l) => l.how !== "uncaught" && !l.text.includes("invented fault")), JSON.stringify(x.logged)); };

test("a chat that can't be drawn goes alone: its words and its file are there again, and nothing was sent", async (t) => {
  const x = await setup(t);
  await x.chat();
  await x.type("composer", "words that stay");
  await x.tap(/^Attach/); await x.tap("A file from this phone");
  await x.until(() => x.sees(/a\.txt/), "the file");
  if (x.has("Close")) await x.tap("Close");
  const before = x.writes().length;
  x.is.broken = (_, p) => p["testID"] === "transcript";
  await x.draw();
  await x.until(() => x.sees(CHAT), "the fallback");
  assert.ok(x.has("Settings") && x.has(/^Back to the sidebar/), "the sidebar and the header stand");
  for (let i = 0; i < 4; i++) { await x.tap("Try again", 2); assert.ok(x.sees(`${CHAT}, again`)); }
  x.is.broken = null;
  await x.settle();
  assert.ok(x.sees(`${CHAT}, again`), "nothing moves by itself");
  await x.tap("Try again");
  await x.until(() => text(x) === "words that stay", "the draft");
  assert.ok(x.sees(/a\.txt/));
  assert.equal(x.writes().length, before);
  quiet(x);
});

test("a card that can't be drawn isn't answered, and then it is, once", async (t) => {
  const x = await setup(t);
  await x.chat();
  await x.type("composer", "approve");
  await x.tap(/^Send to/);
  await x.until(() => x.has(/^Allow/), "the card");
  const before = x.writes().length, { label } = { label: x.nodes().findLast((n) => /^Allow/.test(String(n.props["accessibilityLabel"])))!.props["accessibilityLabel"] as string };
  x.is.broken = (_, p) => p["accessibilityLabel"] === label;
  await x.draw();
  await x.until(() => x.sees("A card that needs you couldn't be shown"), "the card's fallback");
  assert.ok(x.field("transcript") && x.field("composer"), "the chat stands");
  await x.tap("Try again");
  assert.equal(x.writes().length, before, "a retry answers nothing");
  x.is.broken = null;
  await x.tap("Try again");
  await x.until(() => x.has(label), "the card again");
  // Drawn anew, a card takes a press only once it was read, and after its own pause.
  await x.readCard();
  await x.until(() => !!x.grab(label), "the card awake");
  await x.tap(label, 2);
  await x.until(() => x.writes().length > before, "the answer");
  await x.settle();
  assert.equal(x.writes().length, before + 1);
});

test("the whole app fails: its place, words and an unanswered question outlive it, and the standard look is only worn", async (t) => {
  const x = await setup(t);
  await x.chat();
  await x.type("composer", "still here");
  const before = x.writes().length, look = x.kept.get("look");
  x.is.broken = (name) => name === "StatusBar";
  await x.draw();
  await x.until(() => x.sees(DOWN), "the last fallback");
  assert.deepEqual([x.has("Go to the sidebar"), x.has("Try the standard look"), x.has("Settings")], [true, true, false]);
  await x.tap("Try the standard look");
  assert.ok(x.sees(`${DOWN}, again`));
  await x.appState("background"); await x.appState("active");
  assert.ok(x.sees(`${DOWN}, again`), "coming back isn't a try");
  x.is.broken = null;
  await x.tap("Try again");
  await x.until(() => text(x) === "still here", "the chat it was in");
  assert.equal(x.writes().length, before);
  assert.equal(x.kept.get("look"), look, "the stored pick is left alone");
  quiet(x);
});

test("a sheet, a panel's tab and a page over the app each fail alone, and closing one is the way out", async (t) => {
  const x = await setup(t);
  await x.tap("Settings");
  x.is.broken = (name, p) => name === "Pressable" && /^Follow the phone's day/.test(String(p["accessibilityLabel"]));
  await x.draw(); await x.tap("Close"); await x.settle(); await x.tap("Settings");
  await x.until(() => x.sees("This page couldn't be shown"), "the sheet's fallback");
  await x.tap("Close"); await x.settle();
  assert.ok(!x.sees("This page couldn't be shown"));
  x.is.broken = null;
  await x.chat();
  await x.tap("About this chat");
  await x.until(() => x.has(/^Manage chat/), "the panel");
  x.is.broken = (name) => name === "KeyboardAvoidingView";
  await x.tap(/^Manage chat/);
  await x.until(() => x.sees("This page couldn't be shown"), "the page's fallback");
  assert.ok(x.field("composer"), "all behind it stands");
  await x.tap("Close");
  assert.ok(!x.sees("This page couldn't be shown"));
  x.is.broken = null;
  await x.tap(/^Manage chat/);
  await x.until(() => x.has(/^Rename/), "opened again, it is drawn");
});

test("a new chat whose picks can't be drawn has no Start, and keeps its words", async (t) => {
  const x = await setup(t);
  await x.tap("New chat");
  const field = () => x.nodes().findLast((n) => n.type === "TextInput" && /message|do/i.test(String(n.props["accessibilityLabel"] ?? n.props["placeholder"])));
  (field()!.props["onChangeText"] as (s: string) => void)("a plan"); await x.settle();
  assert.ok(x.has(/^Start/));
  x.is.broken = (_, p) => p["accessibilityLabel"] === "Desktop";
  await x.draw();
  await x.until(() => x.sees("The new chat couldn't be shown"), "the fallback");
  assert.equal(x.has(/^Start/), false);
  x.is.broken = null;
  await x.tap("Try again");
  assert.ok(x.has(/^Start/));
  assert.equal(field()!.props["value"], "a plan");
  assert.equal(x.writes().length, 0);
});
