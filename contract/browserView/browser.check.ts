/**
 * node --test contract/browserView/browser.check.ts
 *
 * answers.json and effects.json are the independent side: the bridge's own code wrote them
 * (real_answers.py). The mock is played against them, the reader reads them, the rest is behaviour.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { cantLook, createBrowserLooks, desktopSteps, explain, headline, placeOf, plainPlace, readState, runsElsewhere, sayProblem, scope, tabsOf, titleOf, type BrowserTarget } from "../../shared/browserView/index.ts";
import type { Level, LinkRequest, LinkResponse, NodeLink } from "../../shared/node/index.ts";
import { IDS } from "../mock/index.ts";
import { createBrowserDemo, nothing, type MockView } from "./mock.ts";

type Body = Record<string, unknown>;
interface Entry { name: string; level: Level; chat: "chat" | "helper" | "bare" | "lost"; status: number; body: Body }
const file = <T,>(name: string): T => JSON.parse(readFileSync(new URL(name, import.meta.url), "utf8")) as T;
const LOG = file<Entry[]>("./answers.json");
const said = (name: string): Body => { const e = LOG.find((x) => x.name === name); assert.ok(e, name); return e.body; };
const at = (more: Partial<BrowserTarget> = {}): BrowserTarget => ({ nodeId: IDS.studio, chatId: IDS.longChat, level: "admin", project: "/shop", checkout: "main", turn: null, elsewhere: false, tabsOf: { k: "own" }, ...more });
/** A link whose answers come when the test says so. */
function held() {
  const sent: LinkRequest[] = [], ends: ((r: LinkResponse) => void)[] = [];
  const link: NodeLink = { request: (r) => { sent.push(r); return new Promise((ok) => ends.push(ok)); } };
  return { link, sent, answer: (i: number, body: unknown = said("two tabs"), status = 200) => ends[i]!({ status, body }) };
}

test("the mock answers what the bridge's own code answered", () => {
  const { world, browsers } = createBrowserDemo(), d = world.desktop(IDS.studio), b = browsers.get(IDS.studio)!, from = { deviceId: d.device!.id, route: "lan" as const };
  const two = b.view(IDS.longChat), last = "http://localhost:5173/basket", none = nothing();
  const app = { url: "", title: "", canBack: false, canForward: false, loading: false };
  const views: Record<string, MockView> = {
    "never opened": none, "closed, with a last address": { ...none, lastUrl: last }, "native, and no app shows it": { ...none, mode: "native", lastUrl: last },
    "two tabs": two, "two tabs, asked for a helper": two, "two tabs, loading": { ...two, loading: true }, "native, no app, two streamed tabs": { ...two, mode: "native" }, "two tabs, none on screen": { ...two, active: -1, lastUrl: last },
    "native in an app that said nothing yet": { ...none, mode: "native", lastUrl: last, app }, "native in an app": { ...none, mode: "native", app: { ...app, url: "https://notes.example.com/today", title: "Pretend notes", canBack: true } },
    "the state after all that": { ...two, tabs: [{ id: "A1", url: "https://docs.example.com/", title: "One" }, { id: "A2", url: "https://two.example.com/", title: "Two" }] },
  };
  b.bare.add(IDS.shortChat);
  b.helpers.set(IDS.editorChat, IDS.longChat);
  const ids = { chat: IDS.longChat, helper: IDS.editorChat, bare: IDS.shortChat, lost: "9".repeat(32) };
  for (const e of LOG) {
    d.setLevel(e.level);
    d.experimental = e.name !== "Experimental off";
    if (e.status === 200) { assert.ok(views[e.name], e.name); b.views.set(IDS.longChat, views[e.name]!); }
    const got = d.handle(from, "POST", "/node/api/chat/design-browser", { session_id: ids[e.chat], op: "state" }), body = got.body as Body;
    if (body.profile) { assert.match(String(body.profile), /^p-[0-9a-f]{16}$/); body.profile = "p-0000000000000000"; }
    assert.deepEqual([e.name, got.status, body], [e.name, e.status, e.body]);
  }
});

test("why the phone asks for the state only: a picture starts a browser and loads a page", () => {
  const does = (name: string) => file<{ name: string; does: string[] }[]>("./effects.json").find((e) => e.name === name)!.does;
  assert.ok(does("a picture, with no browser running").includes("start Chromium"));
  assert.ok(does("a picture, with no browser running").includes("Page.navigate http://localhost:5173/basket"));
  assert.deepEqual(does("a picture, while a capture runs"), []);
  assert.ok(does("a picture, with a tab open and nobody watching").includes("Page.bringToFront"));
});

test("the reader tells the engines apart, and says when the desktop doesn't", () => {
  const read = (n: string) => { const s = readState(said(n)); assert.ok(s, n); return s; };
  const two = read("two tabs");
  assert.deepEqual([two.engine, two.tabs.map((t) => [t.title, plainPlace(t.place), t.onScreen])], ["streamed", [["Checkout guide", "docs.example.com/guides/checkout/", false], ["Pretend shop: your basket", "localhost:5173/basket", true]]]);
  assert.equal(read("two tabs, loading").loading, true);
  assert.deepEqual(read("two tabs, none on screen").tabs.map((t) => t.onScreen), [false, false]);
  assert.deepEqual([read("never opened").tabs, read("never opened").last], [[], null]);
  assert.equal(plainPlace(read("closed, with a last address").last!), "localhost:5173/basket");
  const stray = read("native, no app, two streamed tabs");
  assert.deepEqual([stray.engine, stray.wantsApp], ["streamed", true]);
  assert.match(explain(stray), /no app shows it/);
  assert.equal(read("native in an app").engine, "app");
  assert.equal(read("native in an app that said nothing yet").engine, "app");
  assert.equal(read("native, and no app shows it").engine, "unclear");
  assert.match(headline(read("never opened"), "Studio"), /Nothing is open on Studio/);
});

test("odd answers show nothing, and page text can't dress up", () => {
  const two = said("two tabs");
  for (const b of [null, [], {}, { ...two, mode: "other" }, { ...two, tabs: null }, { ...two, tabs: [1] }, { ...two, loading: "no" }, { ...two, tabs: [{ url: 1, title: "", active: true }] }]) assert.equal(readState(b), null);
  const many = readState({ ...two, tabs: Array.from({ length: 500 }, () => ({ id: "x", url: "https://a.example/", title: "\u202eevil\u0000\nname\u200b".padEnd(5000, "x"), active: false })) })!;
  assert.deepEqual([many.tabs.length, many.more, many.tabs[0]!.title.length], [30, 470, 200]);
  assert.match(many.tabs[0]!.title, /^evil name x+$/);
});

test("an address loses what can be private before anything holds it", () => {
  const p = (u: string) => plainPlace(placeOf(u));
  assert.equal(p("https://shop.example.com/"), "shop.example.com");
  assert.equal(p("https://me:secret@shop.example.com/a?key=secret#secret"), "shop.example.com/a");
  assert.equal(p(`https://shop.example.com/reset/${"secret".repeat(8)}/go`), "shop.example.com/reset/…/go");
  assert.equal(p("about:blank"), "An empty page");
  assert.equal(p("chrome-error://chromewebdata/"), "A page that didn't load");
  for (const u of ["data:text/html,secret", "file:///home/you/secret", "javascript:secret", "https://"]) assert.equal(p(u), "Not a web page");
  assert.ok(!JSON.stringify(readState(said("two tabs"))).includes("pretend-private"));
});

test("only a press asks, once, and only for the state", async () => {
  const { world, browsers } = createBrowserDemo(), looks = createBrowserLooks(world.link, () => 7);
  await looks.look();
  looks.aim(at());
  looks.leave();
  looks.aim(at({ turn: "t1" }));
  assert.equal(world.traffic.length, 0);
  await Promise.all([looks.look(), looks.look()]);
  assert.deepEqual(world.traffic, [{ nodeId: IDS.studio, method: "POST", path: "/node/api/chat/design-browser", body: { session_id: IDS.longChat, op: "state" } }]);
  assert.deepEqual([looks.get().seen?.tabs.length, looks.get().at], [2, 7]);
  browsers.get(IDS.studio)!.openThere(IDS.longChat, "https://new.example.com/", "Pretend new page");
  assert.equal(looks.get().seen?.tabs.length, 2);
  await looks.look();
  assert.equal(looks.get().seen?.tabs[2]!.onScreen, true);
  browsers.get(IDS.studio)!.stopThere(IDS.longChat);
  await looks.look();
  assert.equal(looks.get().seen?.tabs.length, 0);
  assert.deepEqual(browsers.get(IDS.studio)!.effects, []);
});

test("what was seen goes with its chat, folder, turn, access, pairing and the front", async () => {
  const { world } = createBrowserDemo(), looks = createBrowserLooks(world.link), seen = async () => { looks.aim(at()); await looks.look(); assert.ok(looks.get().seen); };
  for (const other of [{ turn: "t1" }, { level: "work" as const }, { level: null }, { checkout: "wt/other" }, { project: "/notes" }, { elsewhere: true }, { tabsOf: { k: "unknown" as const } }]) {
    await seen();
    looks.aim(at(other));
    assert.deepEqual([looks.get().seen, looks.get().gone], [null, "changed"], JSON.stringify(other));
  }
  for (const other of [{ chatId: IDS.shortChat }, { nodeId: IDS.laptop }]) {
    await seen();
    assert.equal(looks.about(at(other)), false);
    looks.aim(at(other));
    assert.deepEqual([looks.get().seen, looks.get().gone], [null, null]);
  }
  await seen(); looks.leave(); assert.deepEqual([looks.get().seen, looks.get().gone], [null, "left"]);
  await seen(); looks.aim(null); assert.equal(looks.get().seen, null);
  await seen(); looks.forget(IDS.laptop); assert.ok(looks.get().seen);
  looks.forget(IDS.studio); assert.deepEqual([looks.get().seen, looks.get().problem?.kind], [null, "not_paired"]);
});

test("an answer that comes after leaving, turning away or unpairing is dropped", async () => {
  for (const away of ["leave", "aim", "forget"] as const) {
    const h = held(), looks = createBrowserLooks(h.link);
    looks.aim(at());
    const first = looks.look();
    if (away === "leave") looks.leave(); else if (away === "aim") looks.aim(at({ chatId: IDS.shortChat })); else looks.forget(null);
    h.answer(0);
    await first;
    assert.deepEqual([looks.get().seen, looks.get().looking], [null, false], away);
  }
  // The answer to an older press doesn't stand in for the newer one's.
  const h = held(), looks = createBrowserLooks(h.link);
  looks.aim(at());
  const one = looks.look();
  looks.leave();
  const two = looks.look();
  h.answer(0);
  await one;
  assert.deepEqual([looks.get().seen, looks.get().looking], [null, true]);
  h.answer(1, said("never opened"));
  await two;
  assert.equal(looks.get().seen?.tabs.length, 0);
});

test("no access, no answer and odd desktops are told apart, and keep nothing", async () => {
  const { world, browsers } = createBrowserDemo(), looks = createBrowserLooks(world.link), d = world.desktop(IDS.studio);
  const ask = async (t = at()) => { looks.aim(t); await looks.look(); const p = looks.get().problem; assert.equal(looks.get().seen, null); return p && ("why" in p ? `${p.kind} ${p.why}` : p.kind); };
  for (const [t, why] of [[at({ level: "work" }), "level"], [at({ level: null }), "unknown"], [at({ elsewhere: true }), "elsewhere"], [at({ tabsOf: { k: "unknown" } }), "unclear"], [at({ chatId: "../x" }), "invalid"]] as const) {
    assert.equal(await ask(t), `not_asked ${why}`);
    assert.ok(cantLook(t));
  }
  assert.equal(world.traffic.length, 0);
  looks.aim(at()); await looks.look(); assert.ok(looks.get().seen);
  world.down.add("lan"); assert.equal(await ask(), "unreachable"); world.down.clear();
  world.lose("reply"); assert.equal(await ask(), "unreachable");
  world.impostors.add(IDS.studio); assert.equal(await ask(), "wrong_machine"); world.impostors.clear();
  d.experimental = false; assert.equal(await ask(), "unavailable off"); d.experimental = true;
  browsers.get(IDS.studio)!.bare.add(IDS.longChat); assert.equal(await ask(), "unavailable folder");
  assert.equal(await ask(at({ chatId: "9".repeat(32) })), "unavailable missing");
  d.setLevel("run"); assert.equal(await ask(), "access");
  d.removeDevice(); assert.equal(await ask(), "refused unpaired");
  assert.match(sayProblem({ kind: "unavailable", why: "off", message: "" }, "Studio"), /Experimental/);
});

test("whose tabs: a helper's are its parent's, and that is said and asked by name", async () => {
  // What a real page's row holds, from #68's own record.
  const page = readFileSync(new URL("../answers.json", import.meta.url), "utf8").split("\n").find((l) => l.includes('"a chat from its end"'))!;
  assert.match(page, /"parent_session": null/);
  const { world, browsers } = createBrowserDemo(), looks = createBrowserLooks(world.link), b = browsers.get(IDS.studio)!;
  b.helpers.set(IDS.shortChat, IDS.longChat);
  const row = async (id: string) => ((await world.link.request({ nodeId: IDS.studio, method: "GET", path: `/node/api/sessions/${id}?tail=1` })).body as { session: Body }).session;
  const title = (id: string) => (id === IDS.longChat ? "Basket rules" : null);
  assert.deepEqual(tabsOf(await row(IDS.longChat), title), { k: "own" });
  const of = tabsOf(await row(IDS.shortChat), title);
  assert.deepEqual(of, { k: "parent", id: IDS.longChat, title: "Basket rules" });
  for (const x of [{}, null, { parent_session: "a chat" }, { parent_session: IDS.towerChat }, { parent_session: "" }]) assert.deepEqual(tabsOf(x, title), { k: "unknown" });
  const t = at({ chatId: IDS.shortChat, tabsOf: of }), before = world.traffic.length;
  assert.match(scope(t, "Studio", "Look around", "shop").map((f) => f.join(": ")).join("\n"), /^Desktop: Studio\nChat: “Look around”, a helper\nWhose tabs: Those of “Basket rules”.*\nProject: shop, going by the chat\. The reply names neither/);
  assert.match(desktopSteps("Studio", "Look around", of)[0]!, /“Basket rules”/);
  assert.match(desktopSteps("Studio", "Look around", { k: "unknown" })[0]!, /If it is a helper/);
  looks.aim(t); await looks.look();
  assert.deepEqual([world.traffic.length - before, (world.traffic.at(-1)!.body as Body).session_id, looks.get().seen?.tabs.length], [1, IDS.longChat, 2]);
});

test("a title that is an address loses what an address loses, and the desktop's words aren't kept", async () => {
  const u = "https://shop.example.com/a?key=secret#secret";
  for (const t of ["shop.example.com/a?key=secret#secret", u, "shop.example.com"]) assert.equal(titleOf(t, u), "");
  assert.equal(titleOf("Back to https://me:secret@x.example/ now", u), "Back to … now");
  assert.equal(titleOf("Go x.example/reset?secret", u), "Go …");
  assert.equal(titleOf("me:secret@host and localhost:1/a?secret, yes/no?", u), "… and … yes/no?");
  assert.equal(titleOf("What? A/B test #4: Q&A, 50% off = good", u), "What? A/B test #4: Q&A, 50% off = good");
  assert.equal(plainPlace(placeOf("https://x.example/a;id=secret/b%3Fkey%3Dsecret/me@secret/c")), "x.example/…/…/…/c");
  const looks = createBrowserLooks({ request: async () => ({ status: 400, body: { error: `bad ${u}` } }) });
  looks.aim(at()); await looks.look();
  assert.ok(looks.get().problem && !JSON.stringify(looks.get()).includes("secret"));
  assert.doesNotMatch(sayProblem(looks.get().problem!, "Studio"), /secret/);
});

test("a chat of another machine isn't asked about here", () => {
  assert.equal(runsElsewhere({ origin: "dashboard", node: "" }), false);
  assert.equal(runsElsewhere({ node: '{"id": ""}' }), false);
  assert.equal(runsElsewhere({ node: '{"id": "abc"}' }), true);
  assert.equal(runsElsewhere({ node: "abc" }), true);
  assert.equal(runsElsewhere({ origin: "mirror:abc" }), true);
});

test("the screen says the scope before its button, not only after", () => {
  const code = readFileSync(new URL("../../mobile/src/browserView/SharedBrowser.tsx", import.meta.url), "utf8");
  const first = code.indexOf("!is.seen && !is.problem && about}");
  assert.ok(first > 0 && first < code.indexOf("{!off && <Button"));
});

test("the app's side opens, loads, stores and logs nothing, and has no development code", () => {
  const dirs = ["../../shared/browserView/", "../../mobile/src/browserView/"].map((d) => new URL(d, import.meta.url));
  for (const dir of dirs) for (const f of readdirSync(dir)) {
    const code = readFileSync(new URL(f, dir), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(code, /\b(WebView|Linking|openURL|fetch|XMLHttpRequest|WebSocket|Clipboard|AsyncStorage|console|eval|Image)\b|contract\/|data:/, f);
    for (const op of code.matchAll(/\bop: *"(\w+)"/g)) assert.equal(op[1], "state");
  }
  assert.match(desktopSteps("Studio", "Tidy the basket", { k: "own" })[1]!, /takes it back/);
});
