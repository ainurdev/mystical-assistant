/* The support summary in the app itself, drawn by React Native's own renderer in Node (contract/navigation/app.ts), over the
   pretend desktops. What is on screen must be what goes out. `Share` is a list here: no share menu opens. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { SETTLE_MS } from "../../mobile/src/appChecks/support.ts";
import { IDS } from "../mock/index.ts";
import { createAppHarness, twinWorld } from "../navigation/app.ts";

const LOOK = "Look at the summary", SEND = "Share this text", NOTHING = /Nothing was shared/;
const settled = () => new Promise((ok) => { setTimeout(ok, SETTLE_MS + 20); });

async function checksPage() {
  const world = twinWorld(), x = createAppHarness(world), sent: unknown[][] = [], is = { fails: false };
  x.reactNative["Share"] = { share: (...a: unknown[]) => { sent.push(a); return is.fails ? Promise.reject(new Error("invented")) : Promise.resolve({ action: "dismissedAction" }); } };
  await x.draw();
  await x.until(() => x.has("Settings"), "the sidebar"); await x.tap("Settings");
  await x.until(() => x.has(/^Check the app/), "the settings"); await x.tap(/^Check the app/);
  await x.until(() => x.has(/^Studio, Works$/) && x.has(/^Laptop, Works$/), "both desktops");
  const preview = () => { const t = x.texts(), from = t.findIndex((s) => s.startsWith("This is all that would be shared.")), to = t.findIndex((s) => s.startsWith("Share this text hands it to")); assert.ok(from >= 0 && to > from); return t.slice(from + 1, to).join("\n"); };
  const back = async () => { (x.nodes().findLast((n) => n.type === "Modal")!.props["onRequestClose"] as () => void)(); await x.settle(); };
  return { x, world, sent, is, preview, back };
}

test("the text on screen is the text that goes, on a second press of its own", async () => {
  const { x, world, sent, is, preview, back } = await checksPage(), asked = world.traffic.length;
  assert.ok(x.sees(/Check again asks the desktop you picked\.$/) && x.sees(/Looking at it asks no desktop and shares nothing\.$/));
  await x.tap(LOOK);
  const text = preview();
  assert.match(text, /^Mystical app, support summary\nApp version: \d+\.\d+\.\d+\nPhone: Android\n/);
  assert.match(text, /^Desktop 2, status: works$/m);
  for (const s of ["Studio", "Laptop", IDS.studio, IDS.laptop, "192.168", "100.", "http", ":4"]) assert.ok(!text.includes(s), s);
  assert.deepEqual(sent, [], "looking shares nothing");
  await back();
  assert.ok(x.has(LOOK), "Back is Cancel, and the page stays");
  await x.tap(LOOK); await x.tap("Cancel"); assert.ok(x.has(LOOK));

  await x.tap(LOOK); await settled(); await x.tap(SEND, 2);
  assert.deepEqual(sent, [[{ message: text }]], "one press, one share, and only the text");
  await x.until(() => x.sees("This app can't tell whether it was sent, or to whom."), "what became of it");
  is.fails = true;
  await x.tap(LOOK); await settled(); await x.tap(SEND);
  await x.until(() => x.sees("Your phone's share menu didn't work"), "the failure");
  assert.ok(!x.texts().some((t) => t.includes("invented")));
  assert.equal(world.traffic.length, asked, "no desktop was asked anything for it");
  await x.end();
});

test("changed access, leaving the app and closing the page each end a review", async () => {
  const { x, world, sent, back } = await checksPage();
  await x.tap(LOOK); await settled();
  const old = x.grab(SEND)!;
  world.desktop(IDS.laptop).setLevel("run");
  await x.tap("Cancel"); await x.tap(/^Laptop, /); await x.tap("Check again");
  old(); await x.settle();
  assert.deepEqual(sent, [], "a button of a closed review does nothing");
  await x.tap(LOOK); await settled();
  world.desktop(IDS.laptop).setLevel("work"); await x.refresh();
  await x.until(() => x.sees("The summary changed"), "the review to close by itself");
  assert.ok(x.sees(NOTHING) && !x.has(SEND));
  await x.tap(LOOK); await x.appState("background"); await x.appState("active");
  assert.ok(x.sees("The summary was closed") && !x.has(SEND));
  await x.tap(LOOK); await x.tap("Close");
  await x.tap(/^Check the app/);
  assert.ok(x.has(LOOK) && !x.has(SEND) && !x.sees(NOTHING), "opened anew it starts anew");
  await back();
  assert.ok(!x.has(LOOK) && x.has(/^Check the app/), "Back closes the page and leaves Settings");
  assert.deepEqual(sent, []);
  await x.end();
});
