/* Features that were made apart, used together in the app itself: a link, a fault or a kept press while the
   pages of usage limits, Git access, compacting, the app check, the gallery or Next steps are up.
   app.ts says what is real in here. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { linkWords as say, SETTLE_MS } from "../../shared/chatLinks/index.ts";
import { addGallery } from "../gallery/mock.ts";
import { samplePng } from "../gallery/samples.ts";
import { addLimits } from "../limitRecovery/mock.ts";
import { IDS } from "../mock/index.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const S = IDS.studio, C = IDS.shortChat, TWIN = `mystical://session/${C}`, QUESTION = say.TITLE.chat, FAULT = "This page couldn't be shown", CHAT_FAULT = "This chat couldn't be shown";
const wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });

async function setup(t: TestContext) {
  const world = twinWorld(), gallery = addGallery(world).get(S)!, limits = addLimits(world).get(S)!;
  const x = createAppHarness(world, { clipboard: { picture: async () => ({ name: "pasted.png", mime: "image/png", read: () => samplePng(64, 40, 7) }) } });
  t.after(() => x.end());
  const list = async () => { await x.until(() => x.has(/^Tidy the reading list/) && x.has(/^Try the new checkout/), "the lists"); };
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await list();
  const chat = async (name = "Tidy the reading list") => { await x.tap(new RegExp(`^${name}`)); await x.until(() => x.has(/Change how it runs/), "the chat"); };
  /** A link comes, opens nothing, and says so. */
  const out = async (what: string) => {
    await x.hear(TWIN);
    assert.equal(x.sees(QUESTION), false, what); assert.ok(x.sees(say.REFUSED.held), `${what}: ${x.texts().slice(-6).join(" | ")}`);
    await x.tap(/^Dismiss this note/);
  };
  const calm = () => wait(1000 + SETTLE_MS);
  return { ...x, gallery, limits, list, chat, out, calm, draft: () => x.field("composer")?.props["value"] };
}

test("every newer page over the app keeps links and the palette out, fails alone, and closing it is the way out", async (t) => {
  const x = await setup(t);
  await x.chat(); await x.type("composer", "my words");
  await x.tap("Actions and models"); await x.until(() => !!(x.has(/^Use Sonnet/) && x.grab(/^Use Sonnet/)), "the models");
  const early = x.grab(/^Use Sonnet/)!;
  await x.tap("Close"); await x.tap("About this chat");
  const writes = x.writes().length;
  const PAGES: [string, RegExp][] = [["Git access", /^May agents commit and push/], ["the compact point", /^When does this chat compact/], ["the usage limit", /^What happens at a usage limit/]];
  for (const [what, door] of PAGES) {
    await x.until(() => x.has(door), what); await x.tap(door); await x.out(what);
    early(); await x.settle(); assert.equal(x.has(/^Sonnet/), false, `${what}: a kept press`);
    await x.tap("Close"); await wait(SETTLE_MS + 50);
    // Its window itself can't be drawn, so nothing inside it holds: the app does.
    x.is.broken = (name) => name === "Modal"; await x.tap(door);
    assert.ok(x.sees(FAULT), `${what}: ${x.texts().slice(-6).join(" | ")}`); await x.out(`${what}, failed`);
    await x.tap("Try again", 2); assert.ok(x.sees(`${FAULT}, again`)); await x.out(`${what}, failed again`);
    early(); await x.settle(); assert.equal(x.has(/^Sonnet/), false);
    x.is.broken = null; await x.tap("Close"); assert.equal(x.sees(`${FAULT}, again`), false);
    await wait(SETTLE_MS + 50); assert.equal(x.sees(QUESTION), false, "none comes later");
  }
  await x.tap("Back to the chat"); await x.hear(TWIN); assert.ok(x.sees(QUESTION), "a new press"); await x.tap("Don't open");
  assert.equal(x.draft(), "my words"); assert.equal(x.writes().length, writes); assert.equal(x.picks().length, 0);
});

test("the app check and release notes, opened from Settings, fail alone over it", async (t) => {
  const x = await setup(t);
  for (const door of [/^Check the app/, /^What changed on Studio/]) {
    await x.tap("Settings");
    await x.until(() => x.has(door), String(door));
    x.is.broken = (name, p) => name === "Modal" && p["transparent"] !== true; await x.tap(door);
    assert.ok(x.sees(FAULT), String(door)); await x.out(String(door));
    x.is.broken = null; await x.tap("Close");
    assert.ok(!x.sees(FAULT) && x.has(door), "Settings stands behind it");
    await x.tap("Close"); await x.settle();
  }
  assert.equal(x.writes().length, 0);
});

test("a link while a picture is open, and a picture or a card that can't be drawn: the words stay, and nothing is sent", async (t) => {
  const x = await setup(t);
  await x.chat(); await x.type("composer", "my words");
  const pic = () => x.nodes().findLast((n) => n.props["accessibilityHint"] === "Opens it full screen" && !n.props["disabled"]);
  await x.until(() => !!pic(), "a picture");
  const writes = x.writes().length, open = async () => { (pic()!.props["onPress"] as () => void)(); await x.settle(); };
  await open(); assert.ok(x.has("Zoom in") || x.has("Next picture"), "the gallery");
  await x.out("the gallery"); assert.ok(x.has("Next picture"), "it stays as it was");
  await x.tap("Close"); await wait(SETTLE_MS + 50);
  // The viewer is drawn by the chat, so its fault is the chat's.
  x.is.broken = (name) => name === "Modal"; await open();
  await x.until(() => x.sees(CHAT_FAULT), "the chat's stand-in"); await x.out("a picture that failed");
  x.is.broken = null; await x.tap("Try again"); await x.until(() => x.draft() === "my words", "the words");
  assert.equal(x.has("Next picture"), false, "the picture doesn't open by itself");
  // A card that waits and can't be drawn, with a picture open over it.
  await x.type("composer", "approve"); await x.tap(/^Send to/); await x.until(() => x.has("Allow once"), "the card");
  const sent = x.writes().length; assert.equal(sent, writes + 1);
  await x.type("composer", "more words"); await x.until(() => !!pic(), "a picture"); await open();
  x.is.broken = (_, p) => p["accessibilityLabel"] === "Allow once"; await x.draw(); await x.type("composer", "more words.");
  await x.out("a picture over a card"); await x.tap("Close"); await wait(SETTLE_MS + 50);
  await x.until(() => x.sees(/^A card that needs you couldn't be shown/), "the card's stand-in"); await x.out("the card's stand-in");
  x.is.broken = null; await x.tap("Try again"); await x.until(() => x.has("Allow once"), "the card again");
  assert.equal(x.draft(), "more words."); assert.equal(x.writes().length, sent, "nothing was answered");
});

test("a pasted picture goes to the chat it was pasted in, also when a link leads to its twin meanwhile", async (t) => {
  const x = await setup(t);
  await x.chat(); await x.tap("Attach"); await x.tap(/The picture on the clipboard/); await x.calm();
  await x.hear(TWIN); assert.ok(x.sees(QUESTION));
  await x.tap(/^Laptop/); await x.tap("Open on Laptop", 2); await x.until(() => !!x.field("composer"), "the twin"); await x.settle();
  assert.equal(x.controls.trays.of(IDS.laptop, C).get().files.length, 0);
  assert.equal(x.controls.trays.of(S, C).get().files.length, 1);
  assert.ok(x.writes().every((r) => r.nodeId === S && !/\/run$/.test(r.path)), "only the look at its own desktop");
});

test("a chat at a usage limit, and a change of login that may still arrive: a model row kept from before picks nothing", async (t) => {
  const x = await setup(t);
  await x.chat(); await x.tap(/Change how it runs/); await x.until(() => x.has(/^Model/) && !!x.grab(/^Model/), "how it runs"); await x.tap(/^Model/);
  await x.until(() => x.has(/^Opus/) && !!x.grab(/^Opus/), "the Model step");
  const kept = [/^Opus/, /^Sonnet/, /^Haiku/].map((l) => x.grab(l)).filter((f) => f !== null), now = Date.now() / 1000;
  await x.tap("Close");
  x.limits.stop(C, { slot: 1, since: now, at: now + 9000, offer: [{ slot: 2, label: "Second login" }] }); x.controls.moved({ nodeId: S, chatId: C }); await x.refresh().catch(() => {});
  await x.tap("About this chat"); await x.tap(/^What happens at a usage limit/);
  for (const f of kept) { f(); f(); }
  await x.settle(); await x.out("the limit's page");
  await x.until(() => x.has(/^Review waiting for the reset/), "what can be answered");
  await x.until(() => !!x.grab(/^Review waiting for the reset/), "its button awake"); await x.tap(/^Review waiting for the reset/, 2); await x.settle();
  assert.ok(x.has(/^Review waiting for the reset/), "the change that isn't settled holds the answer too: no review comes up");
  assert.deepEqual([x.picks().length, x.limits.taken.length], [0, 0]);
});

test("a suggestion's words in New chat outlive a link and a fault, and a second one never replaces them", async (t) => {
  const x = await setup(t);
  await x.chat("Split the basket rules"); await x.tap("About this chat"); await x.tap(/^Project/); await x.until(() => x.has(/^Next steps/), "the project");
  const words = () => x.nodes().findLast((n) => n.type === "TextInput" && n.props["testID"] !== "composer" && typeof n.props["value"] === "string" && /^Round gift/.test(n.props["value"] as string))?.props["value"];
  const step = async () => {
    await x.tap(/^Next steps/); await x.until(() => x.has(/^Round gift cards/) && !!x.grab(/^Round gift cards/), "the steps"); await x.tap(/^Round gift cards/); await x.until(() => x.has("Put in New chat"), "the review"); await x.out("the review"); await x.tap("Put in New chat");
  };
  await step(); await x.until(() => !!words(), "the words in New chat");
  const kept = words(); await x.out("New chat");
  x.is.broken = (_, p) => p["accessibilityLabel"] === "Message"; await x.draw(); await x.until(() => x.sees("The Start button couldn't be shown"), "its stand-in"); await x.out("New chat's message, failed");
  x.is.broken = null; await x.tap("Try again"); await x.until(() => !!words(), "the words again"); assert.equal(words(), kept);
  await x.tap("Close"); await x.calm(); await x.hear(TWIN); assert.ok(x.sees(QUESTION), x.texts().slice(-30).join(" | ")); await x.tap("Don't open"); await x.calm();
  await step(); await x.until(() => x.sees(/^New chat still holds words you wrote/), "the refusal");
  assert.equal(x.writes().filter((r) => !/\/next$/.test(r.path)).length, 0);
});
