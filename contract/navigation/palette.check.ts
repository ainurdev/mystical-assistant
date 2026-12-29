/* The palette in the app itself, up to the shared Model step, drawn on React Native's renderer: app.ts
   says what is real in here. A kept press is a finger that comes down on an earlier drawing. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { say } from "../../shared/actionPalette/index.ts";
import { linkWords } from "../../shared/chatLinks/index.ts";
import { IDS } from "../mock/index.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const S = IDS.studio, C = IDS.shortChat, TWIN = `mystical://session/${C}`, FAULT = "This page couldn't be shown";

async function setup(t: TestContext) {
  const x = createAppHarness(twinWorld(), { file: { name: "a.txt", mime: "text/plain", size: 2 } });
  t.after(() => x.end());
  await x.draw();
  await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent");
  await x.until(() => x.has(/^Tidy the reading list/) && x.has(/^Try the new checkout/), "the lists");
  const chat = async (name = "Tidy the reading list") => { await x.tap(new RegExp(`^${name}`)); await x.until(() => x.has(/Change how it runs/), "the chat"); };
  const actions = () => x.tap("Actions and models");
  /** The Model step with its rows awake, the way a hand gets there or by the palette. */
  const model = async (by: "hand" | "palette") => {
    if (by === "hand") {
      await x.tap(/Change how it runs/);
      await x.until(() => x.has(/^Model/) && !!x.grab(/^Model/), "its first page"); await x.tap(/^Model/);
    } else {
      await actions(); await x.until(() => x.has(/^Use Sonnet/) && !!x.grab(/^Use Sonnet/), "the models"); await x.tap(/^Use Sonnet/, 2);
    }
    await x.until(() => x.has(/^Sonnet/) && !!x.grab(/^Sonnet/), "the Model step");
  };
  const row = (id = S) => x.world.desktop(id)["chats"].get(C)!.chat;
  return { ...x, chat, actions, model, row, draft: () => x.field("composer")!.props["value"] };
}
type X = Awaited<ReturnType<typeof setup>>;
const WAYS = ["hand", "palette"] as const;

test("a sheet that opens takes the keyboard from the message under it, and one that closes leaves the keyboard alone", async (t) => {
  // Else Android brings it back with the app, over the sheet, and it types into the hidden message.
  const x = await setup(t);
  await x.chat(); await x.type("composer", "my words");
  for (const open of ["Actions and models", /^Settings\./]) { const n = x.did.dismissed; if (open !== "Actions and models") await x.actions(); await x.tap(open); assert.ok(x.did.dismissed > n); await x.tap("Close"); }
  await x.actions(); const n = x.did.dismissed; await x.tap("Close");
  assert.equal(x.did.dismissed, n); assert.equal(x.draft(), "my words");
});

test("Back closes the sheet on top, and the suggestions under it only once they are in front", async (t) => {
  const x = await setup(t), list = () => x.nodes().some((n) => n.props["testID"] === "suggestions");
  await x.chat(); await x.type("composer", "look basket");
  // Where the caret is, as the phone says after a letter: suggestions are for the word there.
  (x.field("composer")!.props["onSelectionChange"] as (e: object) => void)({ nativeEvent: { selection: { start: 11, end: 11 }, text: "look basket" } }); await x.settle();
  await x.until(list, "the suggestions");
  await x.actions(); await x.until(() => x.has(/^Use Sonnet/), "the actions");
  assert.equal(await x.back(), true); await x.until(() => !x.has(/^Use Sonnet/), "the sheet is gone"); assert.ok(list());
  assert.equal(await x.back(), true); await x.until(() => !list(), "the suggestions are gone"); assert.equal(x.draft(), "look basket");
});

test("a match, Enter and a row only lead somewhere: no write, no words kept, and a chat's words stay", async (t) => {
  const x = await setup(t);
  await x.chat(); await x.type("composer", "my words"); await x.actions();
  await x.until(() => x.has(/^Use Sonnet/), "the models");
  assert.equal(x.grab(/^Compact context/), null, "the box has words in it");
  const from = x.world.traffic.filter((r) => r.method === "POST").length;
  await x.type("action-words", "zqxwords sonnet"); assert.ok(x.sees(say.none));
  await x.type("action-words", "sonnet");
  const field = x.field("action-words")!; (field.props["onSubmitEditing"] as (() => void) | undefined)?.(); await x.settle();
  assert.ok(x.has(/^Use Sonnet/) && !x.has(/^Compact/));
  assert.equal(x.world.traffic.filter((r) => r.method === "POST").length, from);
  assert.ok(!JSON.stringify([[...x.kept], x.said, x.logged, x.world.traffic]).includes("zqxwords"));
  await x.tap("Close"); await x.settle();
  assert.equal(x.draft(), "my words");
  await x.type("composer", ""); await x.actions(); await x.until(() => !!x.grab(/^Compact context/), "Compact");
  await x.tap(/^Compact context/, 2);
  assert.equal(x.draft(), "/compact"); assert.equal(x.writes().length, 0);
});

test("the palette opens the Model step of this chat only, with the row marked, and picks nothing", async (t) => {
  const x = await setup(t);
  await x.chat(); await x.model("palette");
  assert.ok(x.has(/^Sonnet, You looked for this one/)); assert.equal(x.picks().length, 0);
  await x.tap("Close"); await x.settle();
  await x.model("hand"); assert.equal(x.has(/You looked for this one/), false, "by hand nothing is marked");
  assert.equal(x.picks().length, 0);
});

for (const by of WAYS) test(`by ${by}: a permitted model is written once for a double tap, on this desktop's chat`, async (t) => {
  const x = await setup(t), other = x.row(IDS.laptop).model;
  await x.chat(); await x.model(by);
  await x.tap(/^Sonnet/, 2); await x.until(() => x.picks().length > 0, "the write"); await x.settle();
  assert.equal(x.picks().length, 1);
  const body = x.picks()[0]!.body as Record<string, unknown>;
  assert.deepEqual([body["session_id"], body["model"], body["pick"]], [C, "sonnet", "model"]);
  await x.until(() => x.row().model === "sonnet", "kept there"); assert.equal(x.row(IDS.laptop).model, other);
});

/** What happens between a drawing and the finger that was meant for it. Each is known to this phone before the press. */
const CHANGES: [string, (x: X) => Promise<void>][] = [
  ["the access", async (x) => { x.world.desktop(S).setLevel("run"); await x.refresh(); }],
  ["the access, one step down", async (x) => { x.world.desktop(S).setLevel("work"); await x.refresh(); }],
  ["this phone's place on it", async (x) => { x.world.desktop(S).removeDevice(); await x.refresh(); }],
  ["the model, in the list only", async (x) => { x.row().model = "opus"; await x.refresh(); }],
  ["the login", async (x) => { x.row().profile_id = "p_second"; await x.refresh(); }],
  ["the agent", async (x) => { x.row().profile_id = "p_codex"; await x.refresh(); }],
  ["a hold began, for a change that may have arrived,", async (x) => { x.controls.moved({ nodeId: S, chatId: C }); assert.ok(x.controls.blocked(S, C)); }],
  ["a hold began, while its agent is being changed,", async (x) => {
    const never = x.controls.holding({ nodeId: S, move: () => new Promise(() => {}) } as never);
    void never.move({ chat: { id: C }, to: null, mode: { then: { id: null } } } as never, "whole", {} as never);
    await x.until(() => !!x.controls.blocked(S, C), "the hold");
  }],
  ["the sheet, closed", async (x) => { await x.tap("Close"); }],
  ["the sheet, closed and open again", async (x) => { await x.tap("Close"); await x.model("hand"); }],
  ["the chat, another desktop's twin", async (x) => { await x.tap("Close"); await x.tap(/^Back to the sidebar/); await x.chat("Try the new checkout"); }],
  ["the pairing", async (x) => { await x.tap("Close"); await x.tap(/^Back to the sidebar/); await x.tap("Settings"); await x.tap(/^Studio\. /); await x.tap("Forget Studio"); await x.tap("Forget it"); await x.until(() => !x.has(/^Tidy the reading list/), "Studio gone"); }],
];
for (const by of WAYS) for (const [what, change] of CHANGES) test(`by ${by}: ${what} changed, so a kept press writes nothing`, async (t) => {
  const x = await setup(t);
  await x.chat(); await x.model(by);
  const kept = [/^Opus/, /^Sonnet/, /^Haiku/].map((l) => x.grab(l)).filter((f) => f !== null);
  assert.ok(kept.length > 1);
  await change(x); await x.settle();
  for (const f of kept) { f(); f(); }
  await x.settle(); await x.settle();
  assert.equal(x.picks().length, 0, JSON.stringify(x.picks()));
});

test("the palette's own row, kept: after a changed list, access, chat or closing it leads nowhere", async (t) => {
  for (const [what, change] of CHANGES.filter(([w]) => !/chat|pairing|again/.test(w))) {
    const x = await setup(t);
    await x.chat(); await x.actions(); await x.until(() => !!(x.has(/^Use Sonnet/) && x.grab(/^Use Sonnet/)), "the models");
    const kept = x.grab(/^Use Sonnet/)!;
    await change(x); await x.settle(); kept(); kept(); await x.settle();
    // The model's own change leaves this row as it was: it still only opens the step.
    if (!/model/.test(what)) assert.equal(x.has(/^Sonnet/), false, what);
    assert.equal(x.picks().length, 0, what);
    await x.end();
  }
});

test("what only the desktop knows goes out once, is refused there, and nothing is tried again", async (t) => {
  const x = await setup(t);
  await x.chat(); await x.model("palette");
  const was = x.row().model, from = x.world.traffic.length;
  x.world.desktop(S).setLevel("run");
  await x.tap(/^Sonnet/, 2); await x.settle(); await x.settle(); await x.refresh(); await x.settle();
  const sent = x.picks().length;
  assert.ok(x.world.traffic.length > from && sent <= 1, `${sent} writes`);
  assert.equal(x.row().model, was, "the desktop kept its own");
  assert.ok(!x.has(/^Sonnet/) || x.grab(/^Sonnet/) === null, "and by now the phone knows"); assert.equal(x.picks().length, sent);
});

test("Next steps and the project's files only lead to this chat's own tabs, and a row kept from before a change leads nowhere", async (t) => {
  for (const [door, there] of [[/^Next steps\. /, /^Next steps/], [/^Files of this project\. /, null]] as const) {
    const x = await setup(t);
    await x.chat("Split the basket rules"); await x.type("composer", "my words"); await x.actions(); await x.until(() => !!(x.has(door) && x.grab(door)), "the row");
    await x.tap(door, 2); await x.settle(); assert.equal(x.field("action-palette"), undefined, "the palette made way");
    if (there) await x.until(() => x.has(there), "the project's own row");
    assert.equal(x.writes().length, 0); assert.equal(x.world.traffic.some((r) => /api\/next/.test(r.path)), false, "the suggestions wait for their own press");
    await x.tap("Back to the chat"); assert.equal(x.draft(), "my words");
    await x.end();
    for (const [what, change] of CHANGES.filter(([w]) => /place on it|sheet, closed$|twin/.test(w))) {
      const y = await setup(t);
      await y.chat(); await y.actions(); await y.until(() => !!(y.has(door) && y.grab(door)), "the row");
      const kept = y.grab(door)!; await change(y); await y.settle(); kept(); kept(); await y.settle();
      assert.equal(y.has("Back to the chat"), false, what); assert.equal(y.writes().length, 0, what);
      await y.end();
    }
  }
});

test("under a page or a link's own page the palette leads nowhere, and a link waits for the palette", async (t) => {
  const x = await setup(t);
  await x.chat(); await x.actions(); await x.until(() => !!(x.has(/^Use Sonnet/) && x.grab(/^Use Sonnet/)), "the models");
  await x.hear(TWIN);
  assert.ok(x.sees(linkWords.REFUSED.held) && x.has(/^Use Sonnet/), "the palette stays, with a line");
  const early = x.grab(/^Use Sonnet/)!;
  await x.tap("Close"); await new Promise((ok) => setTimeout(ok, 1800));
  assert.equal(x.sees(linkWords.TITLE.chat), false);
  await x.hear(TWIN); assert.ok(x.sees(linkWords.TITLE.chat));
  early(); await x.settle();
  assert.ok(x.sees(linkWords.TITLE.chat)); assert.equal(x.has(/^Sonnet/), false);
  await x.tap("Don't open");
  // Next steps over a chat's panel (#127), then a press kept from the palette under it.
  await x.tap("About this chat"); await x.tap(/^Project/); await x.tap(/^Next steps/);
  early(); await x.hear(TWIN);
  assert.equal(x.sees(linkWords.TITLE.chat), false); assert.equal(x.has(/^Sonnet/), false); assert.equal(x.picks().length, 0);
});

test("the palette and the Model step fail alone, and trying again picks nothing", async (t) => {
  const x = await setup(t);
  await x.chat(); await x.type("composer", "my words"); await x.actions();
  x.is.broken = (_, p) => p["testID"] === "action-words"; await x.type("action-words", "so").catch(() => {}); await x.draw();
  await x.until(() => x.sees(FAULT) || x.sees(/couldn't be shown/), "the palette down");
  await x.hear(TWIN); assert.equal(x.sees(linkWords.TITLE.chat), false);
  for (let i = 0; i < 3; i++) await x.tap("Try again", 2);
  x.is.broken = null; await x.tap("Try again");
  await x.until(() => x.has(/^Use Sonnet/), "the palette again");
  assert.equal(x.field("action-words")!.props["value"], "", "with an empty field");
  await x.tap("Close"); await x.settle();
  assert.equal(x.draft(), "my words"); assert.equal(x.writes().length, 0);
});
