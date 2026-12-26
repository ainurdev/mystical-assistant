/* The Browser tab in the app itself (app.ts says what is real in here), by the requests that leave the phone. Its one route,
   POST chat/design-browser, reads with op "state" and acts with any other (89bc66d1, bridge/design_browser.py `route`). So what
   counts is the whole request: when it goes, to which desktop, about whose chat, and that it is that one op and nothing beside it.
   Last, what no page of a project asks for: the reads that reach past it. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { addBrowsers, isStateRead } from "../browserView/mock.ts";
import type { MockChat } from "../mock/desktop.ts";
import { IDS } from "../mock/index.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const S = IDS.studio, L = IDS.laptop, BASKET = IDS.longChat, READING = IDS.shortChat, ROUTE = "/node/api/chat/design-browser", LOOK = "Look at the tabs";
const wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });

async function setup(t: TestContext) {
  const world = twinWorld(), chats = (id: string) => world.desktop(id)["chats"] as Map<string, MockChat>;
  // The same chat id on both desktops, as after a copied state folder.
  chats(L).set(BASKET, structuredClone(chats(S).get(BASKET)!)); Object.assign(chats(L).get(BASKET)!.chat, { title: "Laptop's own rules" });
  for (const id of [S, L]) world.desktop(id).experimental = true;
  const browsers = addBrowsers(world), x = createAppHarness(world); t.after(() => x.end());
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.until(() => x.has(/^Split the basket rules/) && x.has(/^Laptop's own rules/), "the lists");
  const chat = async (name: RegExp) => { while (x.has(/^Back to the/)) await x.tap(/^Back to the/); await x.tap(name); await x.until(() => x.has("About this chat"), "the chat"); await wait(30); };
  const tab = async () => { await x.tap("About this chat"); await x.until(() => x.has("Browser"), "the tabs"); await x.tap("Browser"); await wait(50); await x.settle(); };
  /** Every request of that route, whole. */
  const asked = () => world.traffic.filter((r) => r.path.startsWith(ROUTE)).map((r) => [r.nodeId, r.method, r.path, r.body]);
  /** All that isn't a GET, but for a chat's settings, which are read with a POST too. */
  const posts = () => x.writes().filter((r) => !r.path.startsWith(ROUTE));
  const acted = () => [...browsers.values()].flatMap((b) => b.effects);
  return { ...x, chat, tab, asked, posts, acted, browsers };
}
const read = (node: string, id: string) => [node, "POST", ROUTE, { session_id: id, op: "state" }];

test("nothing is asked before the press; the press asks the open chat's desktop for the state, once, and nothing else is sent", async (t) => {
  const x = await setup(t); await x.chat(/^Split the basket rules/); await x.tab(); await x.until(() => x.has(LOOK), "the button"); await x.refresh(); await wait(50);
  assert.deepEqual(x.asked(), [], "opening the chat, its tab and a new look at the lists");
  await x.tap(LOOK, 2); await x.until(() => x.sees("Pretend shop: your basket"), "its tabs");
  assert.deepEqual(x.asked(), [read(S, BASKET)]); assert.deepEqual([x.posts(), x.acted()], [[], []]);
  await x.appState("background"); await x.appState("active"); await wait(50); assert.equal(x.asked().length, 1, "coming back asks nothing"); assert.ok(!x.sees("Pretend shop: your basket"));
  await x.chat(/^Laptop's own rules/); await x.tab(); await x.until(() => x.has(LOOK), "the other desktop's button"); assert.equal(x.asked().length, 1);
  await x.tap(LOOK); await x.until(() => x.asked().length === 2, "its own"); assert.deepEqual(x.asked()[1], read(L, BASKET)); assert.deepEqual([x.posts(), x.acted()], [[], []]);
});

test("a helper's press asks about the chat that started it, and says so first", async (t) => {
  const x = await setup(t); x.browsers.get(S)!.helpers.set(READING, BASKET);
  await x.chat(/^Tidy the reading list/); await x.tab(); await x.until(() => x.has(LOOK), "the button"); assert.ok(x.texts().some((s) => /^Those of “Split the basket rules”/.test(s))); assert.deepEqual(x.asked(), []);
  await x.tap(LOOK); await x.until(() => x.sees("Pretend shop: your basket"), "its parent's tabs"); assert.deepEqual(x.asked(), [read(S, BASKET)]); assert.deepEqual([x.posts(), x.acted()], [[], []]);
});

for (const level of ["work", "run", "removed"] as const) test(`${level === "removed" ? level : `lowered to ${level}`}: no press is left, a kept one asks nothing, and what was seen is gone`, async (t) => {
  const x = await setup(t); await x.chat(/^Split the basket rules/); await x.tab(); await x.until(() => x.has(LOOK), "the button"); await x.tap(LOOK); await x.until(() => x.sees("Pretend shop: your basket"), "its tabs");
  const kept = x.grab("Look again")!, before = x.asked().length;
  if (level === "removed") x.world.desktop(S).removeDevice(); else x.world.desktop(S).setLevel(level);
  await x.refresh(); await wait(50); await x.settle();
  await x.until(() => !x.sees("Pretend shop: your basket") && !x.has(LOOK) && !x.has("Look again"), "the tabs and the press gone"); kept(); await wait(50); await x.settle();
  assert.equal(x.asked().length, before); assert.ok(!x.sees("Pretend shop: your basket")); assert.deepEqual([x.posts(), x.acted()], [[], []]);
});

test("the mock's list of writes leaves out this read alone, never the route", () => {
  const is = (body: unknown, method = "POST", path = ROUTE) => isStateRead({ method, path, body });
  assert.ok(is({ session_id: BASKET, op: "state" }));
  for (const op of ["mode", "clear", "frame", "input", "State", "", undefined]) assert.equal(is({ session_id: BASKET, op }), false, String(op));
  assert.deepEqual([is({ op: "state" }), is({ session_id: BASKET }), is({ session_id: BASKET, op: "state", mode: "native" }), is(undefined), is({ session_id: BASKET, op: "state" }, "GET"), is({ session_id: BASKET, op: "state" }, "POST", `${ROUTE}/x`)], [false, false, false, false, false, false]);
});

test("a project's page, Back, the other desktop's and a switch of the scope never ask for .mystical or a desktop's storage, at full access with Experimental on", async (t) => {
  const x = await setup(t), wide = () => x.world.traffic.filter((r) => /mystical-dir|\/storage\b/.test(r.path)).map((r) => `${r.method} ${r.path}`), reads = () => x.world.traffic.length;
  for (const name of [/^Split the basket rules/, /^Laptop's own rules/]) {
    const before = reads(); await x.chat(name); await x.tap("About this chat"); await x.until(() => x.has("Project"), "the tabs"); await x.tap("Project"); await wait(100); await x.settle();
    assert.ok(reads() > before, "the pages were read, so this proves something"); assert.deepEqual(wide(), []);
    while (x.has(/^Back to the/)) await x.tap(/^Back to the/); await wait(50); await x.settle(); assert.deepEqual(wide(), []);
  }
  for (const scope of [/^Studio$/, /^Laptop$/, /^All desktops$/]) { if (x.has(scope)) await x.tap(scope); await x.refresh(); }
  await x.tap("Projects"); await x.refresh(); await wait(50); await x.settle(); assert.deepEqual(wide(), []);
});
