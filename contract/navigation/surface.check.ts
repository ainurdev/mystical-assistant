/* The pages and guards of #140 (agents, accounts, tools, team, Butlers) together with the recovery, links, palette and
   picture paste of #138, in the app itself. app.ts says what is real in here. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { linkWords as say, SETTLE_MS } from "../../shared/chatLinks/index.ts";
import { addButlerSetup } from "../butlerSetup/mock.ts";
import { MockSuggestions } from "../composerSuggestions/mock.ts";
import { addGallery } from "../gallery/mock.ts";
import { samplePng } from "../gallery/samples.ts";
import { IDS } from "../mock/index.ts";
import { addProviders } from "../providers/mock.ts";
import { addTeam } from "../team/mock.ts";
import { addShares } from "../teamShares/mock.ts";
import { addTools } from "../tools/mock.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const S = IDS.studio, C = IDS.shortChat, TWIN = `mystical://session/${C}`, QUESTION = say.TITLE.chat, FAULT = "This page couldn't be shown";
const wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });

async function setup(t: TestContext) {
  const world = twinWorld(), gallery = addGallery(world).get(S)!;
  addTools(world); addProviders(world); addShares(world); addButlerSetup(world); new MockSuggestions(world.desktop(S)); addTeam(world);
  let n = 0;
  const x = createAppHarness(world, { box: true, clipboard: { picture: async () => null } });
  t.after(() => x.end());
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.until(() => x.has(/^Tidy the reading list/) && x.has(/^Try the new checkout/), "the lists");
  const chat = async (name = "Tidy the reading list") => { await x.tap(new RegExp(`^${name}`)); await x.until(() => x.has(/Change how it runs/), "the chat"); };
  /** A link comes, opens nothing, and says so. */
  const out = async (what: string) => {
    await x.hear(TWIN);
    assert.equal(x.sees(QUESTION), false, what); assert.ok(x.sees(say.REFUSED.held), `${what}: ${x.texts().slice(-6).join(" | ")}`);
    await x.tap(/^Dismiss this note/);
  };
  /** A Paste in the message box, of a new picture. */
  const paste = async () => {
    const seed = ++n;
    (x.nodes().findLast((k) => k.type === "PasteBox")!.props["onPicture"] as (from: object) => void)({ picture: async () => ({ name: `pasted-${seed}.png`, mime: "image/png", read: () => samplePng(64, 40, seed) }) });
    await x.settle();
  };
  return { ...x, gallery, chat, out, paste, draft: () => String(x.field("composer")?.props["value"] ?? "") };
}
type X = Awaited<ReturnType<typeof setup>>;
/** Up, failed and tried again, a page keeps links and a press kept from the palette out. Its Close is the way out, and nothing comes later. */
async function page(x: X, what: string, door: RegExp, early?: () => void, first?: RegExp) {
  const open = async (broken = false) => {
    if (first) { await x.until(() => x.has(first), what); await x.tap(first); }
    await x.until(() => x.has(door), what);
    if (broken) x.is.broken = (name, p) => name === "Modal" && p["transparent"] !== true;
    await x.tap(door);
    // One page slides away before the next one comes.
    if (first) await wait(500);
    await x.settle();
  };
  const blocked = async (how: string) => { await x.out(`${what}${how}`); early?.(); await x.settle(); assert.equal(x.has(/^Sonnet/), false, `${what}${how}: a kept press`); };
  await open(); assert.equal(x.sees(new RegExp(`^${FAULT}`)), false, what); await blocked("");
  await x.tap("Close"); await wait(SETTLE_MS + 50);
  await open(true);
  assert.ok(x.sees(FAULT), `${what}: ${x.texts().slice(-6).join(" | ")}`); await blocked(", failed");
  await x.tap("Try again", 2); assert.ok(x.sees(`${FAULT}, again`), what); await blocked(", failed again");
  x.is.broken = null; await x.tap("Close"); assert.equal(x.sees(new RegExp(`^${FAULT}`)), false, what);
  await wait(SETTLE_MS + 50); assert.equal(x.sees(QUESTION), false, `${what}: none comes later`);
}

test("a chat's agent tools, Butler and sharing pages keep links and the palette out, fail alone, and ask no account", async (t) => {
  const x = await setup(t);
  await x.chat(); await x.type("composer", "my words");
  await x.tap("Actions and models"); await x.until(() => !!(x.has(/^Use Sonnet/) && x.grab(/^Use Sonnet/)), "the models");
  const early = x.grab(/^Use Sonnet/)!, writes = x.writes().length;
  await x.tap("Close"); await x.tap("About this chat");
  for (const [what, door] of [["agent tools", /^Agent Tools/], ["the Butler role", /^Make this chat a Butler/], ["sharing", /^What sharing would include/]] as const) await page(x, what, door, early);
  await x.tap("Back to the chat"); await x.hear(TWIN); assert.ok(x.sees(QUESTION), "every hold was let go"); await x.tap("Don't open");
  assert.deepEqual([x.draft(), x.writes().length, x.picks().length], ["my words", writes, 0]);
  assert.equal(x.world.traffic.some((r) => /api\/accounts/.test(r.path)), false);
});

test("a desktop's tools, plugins, accounts and team shares, opened from Settings, fail alone over it and read no account by themselves", async (t) => {
  const x = await setup(t);
  await x.tap("Settings");
  const studio = /^Studio, Notices/;
  await page(x, "team shares", /^Team shares on Studio/);
  for (const [what, door] of [["tools", /^Agent Tools/], ["plugins", /^Plugins/], ["accounts", /^Providers and accounts/]] as const) { await page(x, what, door, undefined, studio); assert.ok(x.has(studio), "Settings stands behind it"); }
  assert.equal(x.writes().length, 0);
  assert.equal(x.world.traffic.some((r) => /api\/(?:accounts|rivendell)/.test(r.path)), false, "only a press on the page asks");
});

test("pasted pictures and suggestions share one caret: each goes where the other left it, and nothing is sent", async (t) => {
  const x = await setup(t), addresses = () => [...x.draft().matchAll(/!\[[^\]]*\]\([^)]+\)/g)].map((m) => m[0]);
  x.gallery.mode = "inline";
  await x.chat(); await x.type("composer", "Look: ");
  await x.paste(); await x.until(() => addresses().length === 1, "the first picture");
  const [first] = addresses();
  // The field said nothing of the picture's words. The list still knows where the next letter went.
  await x.type("composer", `${x.draft()} and src/ba`);
  await x.until(() => x.field("suggestions") !== undefined, "the suggestions");
  await x.tap(/^Look (?:in|for)/); await x.until(() => x.has(/^File: .*basket\.ts/), "what the desktop has");
  await x.tap(/^File: .*basket\.ts/); await x.settle();
  const taken = x.draft();
  assert.ok(taken.startsWith(`Look: ${first} and `) && /src\/basket\.ts/.test(taken), taken);
  await x.paste(); await x.until(() => addresses().length === 2, "the second picture");
  assert.ok(x.draft().startsWith(taken.trimEnd()), "after the suggestion, not where the field last said the caret was");
  // A caret the person moved counts for both.
  (x.field("composer")!.props["onSelectionChange"] as (e: object) => void)({ nativeEvent: { selection: { start: 5, end: 5 } } }); await x.settle();
  await x.paste(); await x.until(() => addresses().length === 3, "the third picture");
  assert.ok(x.draft().startsWith("Look: ![") && x.draft().includes(first!), x.draft());
  assert.ok(x.writes().every((r) => r.nodeId === S && /chat-images/.test(r.path)), JSON.stringify(x.writes().map((r) => r.path)));
});

test("a Stop that has to be looked at first keeps links out, stops nothing by itself, and lets go when it is left", async (t) => {
  const x = await setup(t);
  // Its helpers are at work, so stopping it would leave them running or tell them something.
  await x.chat("Split the basket rules"); await x.type("composer", "approve"); await x.tap(/^Send to/);
  await x.until(() => x.has(/^Stop the work on/) && !!x.grab(/^Stop the work on/), "a running turn");
  const before = x.writes().length, stop = x.grab(/^Stop the work on/)!;
  stop(); stop(); await x.until(() => x.nodes().some((n) => n.type === "Modal"), "the review");
  await x.out("the review of a Stop"); assert.equal(x.writes().length, before, "nothing was stopped");
  await x.tap(/^(?:Close|Back)$/); await x.settle(); await wait(1000 + SETTLE_MS);
  await x.hear(TWIN); assert.ok(x.sees(QUESTION), x.texts().slice(-12).join(" | ")); await x.tap("Don't open");
  assert.equal(x.writes().length, before);
});

test("in the background everything is cut alike, also while the app itself can't be drawn", () => {
  const app = readFileSync(new URL("../../mobile/src/shell/App.tsx", import.meta.url), "utf8"), root = app.slice(app.indexOf("return function Root"));
  const cuts = [...app.matchAll(/if \(state === "background"\) (?:void )?([\w.]+)\??\.?\(/g)].map((m) => m[1]!.replace(/\?$/, ""));
  assert.ok(cuts.length >= 4 && cuts.includes("hangUp"), cuts.join());      // hangUp ends the reads and the connection in one
  for (const cut of cuts) assert.ok(root.includes(`${cut}(`) || root.includes(`${cut}?.(`), `${cut} isn't cut by Root`);
});
