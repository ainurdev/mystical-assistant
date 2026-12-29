/* What the open chat's tabs and pages do once this phone has heard, from any part of the app, that its access there was lowered or is over.
   The open chat itself asks only about every 15 seconds, so none of this may wait for it. app.ts says what is real in here.
   A reply that is `held` was written by the desktop before the change and arrives after it. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { LinkRequest } from "../../shared/node/index.ts";
import { addBackground, demoBackground } from "../backgroundControls/mock.ts";
import { withButlers } from "../butler/index.ts";
import { addReports } from "../chatReports/mock.ts";
import { addBoards } from "../designBoards/mock.ts";
import { addGallery } from "../gallery/mock.ts";
import type { DesktopSpec, MockChat } from "../mock/desktop.ts";
import { DEMO_PAIRING, IDS } from "../mock/index.ts";
import { SCRIPTS } from "../mock/scripts.ts";
import { addDocs } from "../projectDocs/mock.ts";
import { addQueueRows } from "../projects/sendMock.ts";
import { addViews } from "../views/mock.ts";
import { SAMPLES } from "../views/samples.gen.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const S = IDS.studio, L = IDS.laptop, READING = IDS.shortChat;
const wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });
type Change = "work" | "run" | "removed" | "another machine" | "network";

async function setup(t: TestContext, o: { butler?: boolean; background?: boolean; mine?: boolean; queue?: boolean } = {}) {
  const world = twinWorld(), chats = (id: string) => world.desktop(id)["chats"] as Map<string, MockChat>, kept = SAMPLES.costs as unknown as Record<string, unknown>;
  for (const id of [S, L]) world.desktop(id).experimental = true;
  addGallery(world); addReports(world); addBoards(world); addDocs(world);
  const views = addViews(world);
  for (const [id, title] of [[S, "Studio's own costs"], [L, "Laptop's own costs"]] as const) views.get(id)!.files.set(chats(id).get(READING)!.chat.project, [{ id: "2026-12-25_08-00-00-costs", view: { ...kept, title }, from: READING }]);
  if (o.butler) { const specs = [S, L].map((id) => ({ id, chats: [] as MockChat[] })), live = withButlers(specs as unknown as DesktopSpec[]); for (const d of specs) for (const c of d.chats) chats(d.id).set(c.chat.id, c); live(world); }
  if (o.background) demoBackground(addBackground(world));
  if (o.mine) chats(S).get(READING)!.chat.origin = `node:${world.desktop(S).device!.id}`;
  const held: { of: RegExp | null; go: (() => void)[] } = { of: null, go: [] }, real = world.link.request.bind(world.link);
  Object.assign(world.link, { request: async (r: LinkRequest) => { const got = await real(r); if (r.nodeId === S && held.of?.test(`${r.method} ${r.path}`)) await new Promise<void>((ok) => { held.go.push(ok); }); return got; } });
  if (o.queue) addQueueRows(world);
  const x = createAppHarness(world); t.after(() => x.end());
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.until(() => x.has(/^Tidy the reading list/), "the lists");
  const chat = async (name: RegExp) => { await x.tap(name); await x.until(() => x.has("About this chat"), "the chat"); await wait(30); await x.settle(); };
  const tab = async (name: string) => { await x.tap("About this chat"); await x.until(() => x.has(name), "the tabs"); await x.tap(name); await wait(50); await x.settle(); };
  const change = async (to: Change) => {
    const d = world.desktop(S);
    if (to === "removed") d.removeDevice(); else if (to === "another machine") world.impostors.add(S); else if (to === "network") d.setNetwork("off" as never); else d.setLevel(to);
    await x.refresh(); await wait(50); await x.settle();
  };
  const release = async () => { held.of = null; for (const go of held.go.splice(0)) go(); await wait(50); await x.settle(); };
  /** All that is on screen or spoken. */
  const says = (what: RegExp) => x.nodes().some((n) => [n.props["accessibilityLabel"], n.props["accessibilityHint"], n.props["text"]].some((s) => typeof s === "string" && what.test(s)));
  const asked = (what: RegExp) => world.traffic.filter((r) => r.nodeId === S && what.test(r.path)).length;
  return { ...x, views, chat, tab, change, held, release, says, asked };
}

for (const to of ["work", "run", "removed", "another machine"] as const) test(`Views: lists still on their way when access is ${to} are never shown, and full access shows them again`, async (t) => {
  const x = await setup(t); await x.chat(/^Tidy the reading list, .*Studio/); x.held.of = /saved-views/; await x.tab("Views"); await x.until(() => x.held.go.length > 0, "the lists on their way");
  await x.change(to); await x.release();
  assert.equal(x.says(/Studio's own costs/), false, x.texts().slice(-12).join(" | "));
  if (to !== "work") return;
  await x.change("admin" as never); await x.tap("Back to the chat"); await x.tab("Views"); await x.until(() => x.says(/Studio's own costs/), "the lists at full access");
});

test("Views: a reply from before an unpairing isn't shown after pairing Studio again", async (t) => {
  const x = await setup(t); await x.chat(/^Tidy the reading list, .*Studio/); x.held.of = /saved-views/; await x.tab("Views"); await x.until(() => x.held.go.length > 0, "the lists on their way");
  await x.change("removed"); x.held.of = null; for (const files of x.views.get(S)!.files.values()) for (const f of files) f.view["title"] = "Costs since then";
  x.world.pairNow(S, DEMO_PAIRING.studio.grant); await x.refresh(); await wait(50); await x.settle(); await x.release();
  assert.equal(x.says(/Studio's own costs/), false, x.texts().slice(-12).join(" | "));
});

test("Views: a lowered Studio leaves the chat of the same id on Laptop as it is", async (t) => {
  const x = await setup(t); await x.chat(/^Try the new checkout/); await x.tab("Views"); await x.until(() => x.says(/Laptop's own costs/), "its views");
  await x.change("work"); assert.ok(x.says(/Laptop's own costs/)); assert.equal(x.says(/Studio's own costs/), false);
});

for (const to of ["work", "run", "removed", "another machine", "network"] as const) test(`Docs: ${to} puts them away at once, and a kept press asks nothing`, async (t) => {
  const x = await setup(t); await x.chat(/^Tidy the reading list, .*Studio/); await x.tab("Docs"); await x.tap(/^See where Studio/); await x.until(() => x.has(/^I trust this project/), "the place"); await x.tap(/^I trust this project/); await x.until(() => x.has("Put these docs away"), "the docs");
  const presses = x.nodes().filter((n) => typeof n.props["onPress"] === "function" && /docs|document|\.md/i.test(String(n.props["accessibilityLabel"]))).map((n) => n.props["onPress"] as () => void);
  await x.change(to);
  assert.equal(x.says(/^These docs come from|^Main checkout, on|^Put these docs away$/), false, x.texts().slice(-12).join(" | "));
  const before = x.world.traffic.length; assert.ok(presses.length); for (const f of presses) f(); await wait(50); await x.settle();
  assert.equal(x.world.traffic.slice(before).filter((r) => /doc|wiki/i.test(r.path)).length, 0);
});

for (const to of ["work", "another machine"] as const) test(`a report's file of today: ${to} closes it, and a kept press or a late answer shows nothing`, async (t) => {
  const x = await setup(t); await x.chat(/^Reports, kept and not/); await x.until(() => x.has(/No copy, and changed since/), "the reports"); await x.tap(/No copy, and changed since/); await x.until(() => x.has("Look for today's file"), "the way to it");
  const look = x.grab("Look for today's file")!; await x.tap("Look for today's file"); await x.until(() => x.has(/^Read /), "the choice");
  const read = x.grab(/^Read /)!; await x.tap(/^Read /); await x.until(() => x.says(/Added since the report/), "the file");
  await x.change(to); assert.equal(x.says(/Added since the report/), false);
  const before = x.asked(/chat-report|session\/brief/); look(); read(); await wait(50); await x.settle();
  assert.equal(x.asked(/chat-report|session\/brief/), before); assert.equal(x.says(/Added since the report/), false); assert.equal(x.has("Look for today's file"), false);
});

for (const to of ["work", "another machine"] as const) test(`pictures: ${to} closes the open one, and a kept press fetches none`, async (t) => {
  const x = await setup(t); await x.chat(/^Tidy the reading list, .*Studio/); await x.until(() => x.has(/opens|picture|sketch|Figure|list-wide/i), "the pictures");
  const all = x.nodes().filter((n) => n.props["accessibilityHint"] === "Opens it full screen"); assert.ok(all.length); const press = all[0]!.props["onPress"] as () => void;
  press(); await x.until(() => x.has("Zoom in"), "the viewer"); await x.change(to); assert.equal(x.has("Zoom in"), false, "the viewer goes");
  const fetched = () => x.world.traffic.filter((r) => /attachment|chat-images/.test(r.path)).length, before = fetched(); press(); await wait(50); await x.settle();
  assert.equal(fetched(), before);
});

for (const to of ["work", "run"] as const) test(`a chat this phone made keeps its own pictures at ${to}`, async (t) => {
  const x = await setup(t, { mine: true }); await x.chat(/^Tidy the reading list, .*Studio/); const before = x.asked(/attachment/); await x.change(to); await wait(100); await x.settle();
  await x.until(() => x.nodes().some((n) => n.props["accessibilityHint"] === "Opens it full screen"), "its pictures");
  if (to === "run") return; // its history isn't there at "run", and of its newest turn only what the desktop gives
  (x.nodes().find((n) => n.props["accessibilityHint"] === "Opens it full screen")!.props["onPress"] as () => void)(); await x.until(() => x.has("Zoom in") && x.asked(/attachment/) > before, "the picture, asked for anew");
});

for (const to of ["work", "another machine"] as const) test(`a Butler's follow-ups: ${to} takes them away at once, and a late answer doesn't bring them back`, async (t) => {
  const x = await setup(t, { butler: true }); await x.chat(/Harbor release/); await x.tab("Butler"); await x.tap(/^Follow-ups/); await x.until(() => x.says(/Install the image converter/), "the follow-ups");
  x.held.of = /butler\/followups/; await x.tap("Back from Follow-ups"); await x.tap(/^Follow-ups/); await x.until(() => x.held.go.length > 0, "another look on its way");
  await x.change(to); assert.equal(x.says(/Install the image converter/), false);
  await x.release(); assert.equal(x.says(/Install the image converter/), false);
  if (to === "work") await x.until(() => x.says(/Publish the spring page/), "the board, which this access may still read");
  else assert.equal(x.says(/^Working. Run the tests/), false);
});

test("a background command's page goes when its chat may no longer be steered, and a kept press sends nothing", async (t) => {
  const x = await setup(t, { background: true }); await x.chat(/^Tidy the reading list, .*Studio/); await x.until(() => x.has(/^Stop or change/), "the command"); await x.tap(/^Stop or change/); await x.until(() => x.has("Review stopping it") && !!x.grab("Review stopping it"), "its page");
  const press = x.grab("Review stopping it")!; await x.change("work"); assert.equal(x.has("Review stopping it"), false); assert.equal(x.has(/^Stop or change/), false);
  const before = x.writes().length; press(); await wait(50); await x.settle(); assert.equal(x.writes().length, before); assert.equal(x.says(/Review stopping it/), false);
});

const DRAFT = "invented words, kept here";
/** Only this carries a person's words, or changes how a chat runs. */
const leaves = (x: Awaited<ReturnType<typeof setup>>) => x.writes().length + x.picks().length;
async function written(t: TestContext, o: { mine?: boolean; queue?: boolean } = {}) {
  const x = await setup(t, o); await x.chat(/^Tidy the reading list, .*Studio/); await x.type("composer", DRAFT); await x.until(() => !!x.grab(/^Send to Studio/), "Send");
  return { ...x, send: x.grab(/^Send to Studio/)!, draft: () => x.field("composer")?.props["text"] ?? x.field("composer")?.props["value"] };
}

for (const to of ["work", "run", "removed", "another machine", "network"] as const) test(`the message box: ${to} ends Send at once, a kept press asks nothing, and the draft waits for full access`, async (t) => {
  const x = await written(t), before = leaves(x); await x.change(to);
  assert.ok(!x.has(/^Send to Studio/) || !x.grab(/^Send to Studio/), "Send can't be pressed");
  const at = x.asked(/./); x.send(); await wait(50); await x.settle();
  assert.deepEqual([x.asked(/./) - at, leaves(x) - before], [0, 0]);
  if (to !== "work" && to !== "another machine") return; // the others need a new pairing or a yes on the desktop
  if (to === "work") x.world.desktop(S).setLevel("admin"); else x.world.impostors.delete(S);
  await x.refresh(); await wait(50); await x.settle();
  if (to === "another machine") { await x.until(() => !!x.grab(/^Send to Studio/), "Send again"); assert.equal(x.draft(), DRAFT); }
  assert.equal(leaves(x), before);
});

for (const to of ["work", "run", "removed", "another machine"] as const) test(`the message box: a Send whose last look is still on its way when access is ${to} never leaves`, async (t) => {
  const x = await written(t), before = leaves(x); x.held.of = /session\/settings/; x.send(); await x.until(() => x.held.go.length > 0, "the last look");
  await x.change(to); await x.release(); await wait(100); await x.settle();
  assert.equal(leaves(x), before, `left the phone: ${x.writes().slice(before).map((r) => `${r.path} ${Object.keys(r.body as object)}`).join(", ")}`); assert.equal(x.has(/^Sending to/), false);
});

test("the message box: a Send on its way is not sent by a new pairing", async (t) => {
  const x = await written(t), before = leaves(x); x.held.of = /session\/settings/; x.send(); await x.until(() => x.held.go.length > 0, "the last look");
  await x.change("removed"); x.held.of = null; x.world.pairNow(S, DEMO_PAIRING.studio.grant); await x.refresh(); await wait(50); await x.settle();
  await x.release(); await wait(100); await x.settle(); assert.equal(leaves(x), before);
});

for (const to of ["work", "another machine"] as const) test(`the message box: a Send tapped before ${to} doesn't leave once full access is back`, async (t) => {
  const x = await written(t), before = leaves(x); x.held.of = /session\/settings/; x.send(); await x.until(() => x.held.go.length > 0, "the last look");
  await x.change(to); x.held.of = null; if (to === "work") x.world.desktop(S).setLevel("admin"); else x.world.impostors.delete(S);
  await x.refresh(); await wait(50); await x.settle(); await x.release(); await wait(100); await x.settle(); assert.equal(leaves(x), before);
});

/** The link reads the chat's folder once more right before a message leaves, after all that the chat itself asked (shared/projects/pins.ts). */
const LAST = /sessions\/\w+\?tail=1$/;
for (const how of ["Work", "another machine", "a new pairing", "nothing"] as const) for (const what of ["Send", "Queue"] as const) test(`${what}: tapped before ${how}, with that last read still out: ${how === "nothing" ? "it leaves once" : "nothing leaves, starts or waits there, the words stay, and a new tap goes once"}`, async (t) => {
  const x = await written(t, { queue: true }), d = x.world.desktop(S), press = what === "Send" ? /^Send to Studio/ : /^Queue$/;
  if (what === "Queue") { await x.type("composer", "long"); await x.tap(/^Send to Studio/); await x.until(() => x.has(/^Add to the work/), "the live turn"); await x.type("composer", DRAFT); }
  const can = async () => { for (let i = 0; i < 60 && !(x.has(press) && x.grab(press)); i++) { await wait(50); await x.settle(); } assert.ok(x.grab(press), "it can be pressed"); };
  await can(); await wait(100); await x.settle();
  const turns = d.turnsOf(READING).length, rows = d.queue.snapshot(READING).items.length, was = x.world.traffic.length;
  const sent = () => x.world.traffic.slice(was).filter((r) => r.method === "POST" && /api\/(send|send\/queue|run|queue\/enqueue)$/.test(r.path)).length, there = () => [d.turnsOf(READING).length - turns, d.queue.snapshot(READING).items.length - rows];
  x.held.of = LAST; x.grab(press)!(); await x.until(() => x.held.go.length > 0, "the last read"); await wait(150); await x.settle(); assert.equal(sent(), 0, "it waits for that read");
  if (how !== "nothing") {
    await x.change(how === "Work" ? "work" : how === "another machine" ? how : "removed"); x.held.of = null;
    if (how === "Work") d.setLevel("admin"); else if (how === "another machine") x.world.impostors.delete(S); else x.world.pairNow(S, DEMO_PAIRING.studio.grant);
    await x.refresh(); await wait(50); await x.settle();
  }
  await x.release(); await wait(250); await x.settle(); const one = what === "Send" ? [1, 0] : [0, 1];
  if (how === "nothing") { await wait(200); assert.deepEqual([sent(), there()], [1, one]); return; }
  assert.deepEqual([sent(), there()], [0, [0, 0]], "the old tap");
  if (how === "Work") for (let i = 0; i < 2; i++) { await x.appState("background"); await x.appState("active"); await wait(100); await x.settle(); }
  if (x.draft() !== DRAFT) { assert.notEqual(how, "Work", "its words stay"); await x.until(() => !!x.field("composer"), "the box"); if (x.draft() !== DRAFT) await x.type("composer", DRAFT); }
  await can(); await x.tap(press); await wait(400); await x.settle(); assert.deepEqual([sent(), there()], [1, one], "a new tap");
});

test("the message box: at Work a refresh of the lists doesn't cut off a Send in this phone's own chat", async (t) => {
  const x = await written(t, { mine: true }), before = leaves(x); await x.change("work"); await x.until(() => !!x.grab(/^Send to Studio/), "Send");
  x.held.of = /session\/settings/; await x.tap(/^Send to Studio/); await x.until(() => x.held.go.length > 0, "the last look"); await x.refresh(); await wait(50); await x.settle(); await x.release();
  await x.until(() => leaves(x) > before, "the message"); assert.equal(leaves(x), before + 1);
});

test("the message box: a chat this phone made still sends at Work", async (t) => {
  const x = await written(t, { mine: true }), before = leaves(x); await x.change("work"); await x.until(() => !!x.grab(/^Send to Studio/), "Send");
  assert.equal(x.draft(), DRAFT); await x.tap(/^Send to Studio/); await x.until(() => leaves(x) > before, "the message"); assert.equal(leaves(x), before + 1);
});

for (const to of ["work", "another machine"] as const) test(`the message box: a kept choice of a model changes nothing after ${to}`, async (t) => {
  const x = await setup(t); await x.chat(/^Tidy the reading list, .*Studio/); await x.tap(/Change how it runs/); await x.until(() => x.has(/^Model/) && !!x.grab(/^Model/), "the settings"); await x.tap(/^Model/); await x.until(() => x.has(/^Sonnet/) && !!x.grab(/^Sonnet/), "the models");
  const pick = x.grab(/^Sonnet/)!, before = leaves(x); await x.change(to); pick(); await wait(100); await x.settle();
  assert.equal(leaves(x), before);
});

// ── What waits between the tap and the write ─────────────────────────────────

/** A card of Mystical's own: the turn is read a second time before its Allow leaves. */
SCRIPTS["ledger"] = { about: "One command of Mystical's own card", steps: () => [{ after: 200, ask: { request_id: "gw-00000000c0de", kind: "permission", tool_name: "Bash", summary: "npm test", input: { command: "npm test" }, cmd: { complete: true, digest: "mock-ledger" }, scopes: ["turn", "chat"] }, allow: [], deny: [] }, { after: 60_000, end: "done" }] };
const CROSSED = { // `held`: the read that the write waits for
  "add to the turn, at its last look": { prompt: "long", press: /^Add to the work on Studio/, held: /session\/settings/, writes: /\/steer$/ },
  "queued message, at its last look": { prompt: "long", press: /^Queue$/, held: /session\/settings/, writes: /send\/queue$/, queue: true },
  "queued message, at the read of its agent": { prompt: "long", press: /^Queue$/, held: /GET \/node\/api\/sessions(\?|$)/, writes: /send\/queue$/, queue: true },
  "queued message, at the last read of its folder": { prompt: "long", press: /^Queue$/, held: /sessions\/\w+\?tail=1$/, writes: /send\/queue$/, queue: true }, // the link's own, right before the write (shared/projects/pins.ts)
  "card answer, at its last look": { prompt: "approve", press: /^Allow once$/, held: /run\/\w+\?cursor=\d{1,3}(&|$)/, writes: /\/respond$/ },
  "card answer, at the second read": { prompt: "ledger", press: /^Allow once$/, held: /run\/\w+\?cursor=1000000000/, writes: /\/respond$/ },
};
for (const [what, c] of Object.entries(CROSSED)) for (const how of ["Work", "another machine", "a new pairing"] as const) test(`${what}: tapped before ${how}, it never leaves once full access is back, and a new tap still does`, async (t) => {
  const x = await written(t, { queue: "queue" in c }), sent = () => x.world.traffic.filter((r) => r.method === "POST" && c.writes.test(r.path)).length;
  await x.type("composer", c.prompt); await x.tap(/^Send to Studio/);
  const ready = async () => {
    if (c.prompt === "long") { if (!x.has(c.press)) await x.until(() => x.has(/^Add to the work/), "the live turn"); if (x.draft() !== DRAFT) await x.type("composer", DRAFT); }
    else { await x.until(() => x.has("Allow once"), "the card"); await x.readCard(); }
    for (let i = 0; i < 40 && !(x.has(c.press) && x.grab(c.press)); i++) { await wait(50); await x.settle(); }
    assert.ok(x.grab(c.press), "it can be pressed");
  };
  await wait(400); await x.settle(); await ready();
  x.held.of = c.held; x.grab(c.press)!(); for (let i = 0; i < 40 && !x.held.go.length; i++) { await wait(25); await x.settle(); }
  await wait(100); assert.ok(x.held.go.length, "it waits"); assert.equal(sent(), 0);
  const d = x.world.desktop(S); await x.change(how === "Work" ? "work" : how === "another machine" ? how : "removed"); x.held.of = null;
  if (how === "Work") d.setLevel("admin"); else if (how === "another machine") x.world.impostors.delete(S); else x.world.pairNow(S, DEMO_PAIRING.studio.grant);
  await x.refresh(); await wait(50); await x.settle(); await x.release(); await wait(200); await x.settle();
  assert.equal(sent(), 0, "the old tap");
  if (how === "Work") for (let i = 0; i < 2; i++) { await x.appState("background"); await x.appState("active"); await wait(100); await x.settle(); } // or it learns of the raise at its own next look
  await ready(); await x.tap(c.press); await wait(300); await x.settle(); assert.equal(sent(), 1, "the new tap");
});

test("a desktop whose queue can't hold a place offers no Queue and says so, and nothing is queued there", async (t) => {
  const x = await written(t); await x.type("composer", "long"); await x.tap(/^Send to Studio/); await x.until(() => x.has(/^Add to the work|^Stop the work/), "the live turn"); await x.type("composer", DRAFT); await x.until(() => x.says(/^No Queue here\./), "why not");
  assert.equal(x.has(/^Queue$/), false); assert.equal(x.asked(/queue\/enqueue|send\/queue/), 0); assert.equal(x.draft(), DRAFT);
});

for (const to of ["work", "another machine"] as const) test(`a Butler's change already sent when access is ${to}: said to be unknown, for the right reason, and not sent again`, async (t) => {
  const x = await setup(t, { butler: true }); await x.chat(/Harbor release/); await x.tab("Butler"); await x.until(() => x.says(/Publish the spring page/), "the board");
  await x.tap(/^Follow-ups/); await x.until(() => x.says(/Install the image converter/), "the follow-ups"); await x.tap("Later"); await x.until(() => x.has("Tomorrow") && !!x.grab("Tomorrow"), "the days");
  const before = x.writes().length; x.held.of = /^POST .*butler/; await x.tap("Tomorrow"); await x.until(() => x.held.go.length > 0, "its answer on the way");
  const told = () => x.says(/^This phone's access on Studio changed or was lost while this was on its way: .*It isn't known whether it arrived\. Look there before you do it again\.$/);
  await x.change(to); if (to === "work") await x.until(told, "the note"); else assert.ok(told(), x.texts().slice(-14).join(" | "));
  assert.equal(x.says(/left the screen|Nothing was sent/), false); await x.release(); await wait(100); await x.settle(); assert.ok(told());
  assert.equal(x.writes().length, before + 1);
});
