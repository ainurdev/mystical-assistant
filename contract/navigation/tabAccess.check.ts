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
import { addDocs } from "../projectDocs/mock.ts";
import { addViews } from "../views/mock.ts";
import { SAMPLES } from "../views/samples.gen.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const S = IDS.studio, L = IDS.laptop, READING = IDS.shortChat;
const wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });
type Change = "work" | "run" | "removed" | "another machine" | "network";

async function setup(t: TestContext, o: { butler?: boolean; background?: boolean; mine?: boolean } = {}) {
  const world = twinWorld(), chats = (id: string) => world.desktop(id)["chats"] as Map<string, MockChat>, kept = SAMPLES.costs as unknown as Record<string, unknown>;
  for (const id of [S, L]) world.desktop(id).experimental = true;
  addGallery(world); addReports(world); addBoards(world); addDocs(world);
  const views = addViews(world);
  for (const [id, title] of [[S, "Studio's own costs"], [L, "Laptop's own costs"]] as const) views.get(id)!.files.set(chats(id).get(READING)!.chat.project, [{ id: "2026-12-25_08-00-00-costs", view: { ...kept, title }, from: READING }]);
  if (o.butler) { const specs = [S, L].map((id) => ({ id, chats: [] as MockChat[] })), live = withButlers(specs as unknown as DesktopSpec[]); for (const d of specs) for (const c of d.chats) chats(d.id).set(c.chat.id, c); live(world); }
  if (o.background) demoBackground(addBackground(world));
  if (o.mine) chats(S).get(READING)!.chat.origin = `node:${world.desktop(S).device!.id}`;
  const held: { of: RegExp | null; go: (() => void)[] } = { of: null, go: [] }, real = world.link.request.bind(world.link);
  Object.assign(world.link, { request: async (r: LinkRequest) => { const got = await real(r); if (r.nodeId === S && held.of?.test(r.path)) await new Promise<void>((ok) => { held.go.push(ok); }); return got; } });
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
