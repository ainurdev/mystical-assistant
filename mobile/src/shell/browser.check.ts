/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/browser.check.ts
   A chat's shared browser over the app's own link and from the chats the app really opened. Invented tabs, no browser. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { addBrowsers } from "../../../contract/browserView/mock.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS } from "../../../contract/mock/index.ts";
import { addReceived, TEAM_CHAT } from "../../../contract/mock/received.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { cantLook, createBrowserLooks } from "../../../shared/browserView/index.ts";
import { feedbackGate } from "../../../shared/designBoards/index.ts";
import { createMystical, withholdReceived } from "../../../shared/node/index.ts";
import { createAppearanceBook } from "../../../shared/projectAppearance/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { createSessions } from "../../../shared/sessions/index.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { browserTarget } from "./browser.ts";

const S = IDS.studio, L = IDS.laptop, BASKET = IDS.longChat, READING = IDS.shortChat;
const memory = () => { const had = new Map<string, string>(); return { async getItem(k: string) { return had.get(k) ?? null; }, async setItem(k: string, v: string) { had.set(k, v); }, async removeItem(k: string) { had.delete(k); }, async getAllKeys() { return [...had.keys()]; } }; };
const until = async (f: () => boolean, what: string) => { for (let i = 0; i < 400; i++) { if (f()) return; await new Promise((r) => { setTimeout(r, 1); }); } assert.fail(what); };
function setup() {
  const specs = demoDesktops(), studio = specs.find((d) => d.id === S)!, laptop = specs.find((d) => d.id === L)!;
  addReceived(studio);
  const twin = studio.chats.find((c) => c.chat.id === BASKET)!;
  laptop.chats.push({ ...twin, chat: { ...twin.chat, title: "Laptop's own" } });           // one id on two desktops
  const world = createMockWorld(specs, { latencyMs: 0 });
  for (const name of ["studio", "laptop"] as const) { const { grant, code } = DEMO_PAIRING[name]; world.desktop(IDS[name]).openCode(grant, code, true); world.pairNow(IDS[name], grant); }
  world.desktop(L).setLevel("admin");
  for (const id of [S, L]) world.desktop(id).experimental = true;
  addProjects(world, demoProjects());
  const browsers = addBrowsers(world), storage = memory(), placed = withholdReceived(feedbackGate(quietLink(world.link)).link);
  const link = ruleless(createAppearanceBook(pinWorktrees(placed, storage).link).link), sessions = createSessions({ app: createMystical({ link, pairing: world.pairing }), storage }), looks = createBrowserLooks(link);
  const open = async (nodeId: string, chatId: string) => { const s = await sessions.session(nodeId, chatId); await until(() => s.getSnapshot().link === "online", "opens"); return s; };
  const asked = () => world.traffic.filter((r) => r.path.endsWith("design-browser"));
  return { world, browsers, link, looks, open, asked };
}
const CHATS = [{ machine: S, id: BASKET, title: "The basket rules" }, { machine: L, id: BASKET, title: "Laptop's own" }, { machine: S, id: READING, title: "The reading list" }];

test("one press asks for the state of the open chat's browser, and nothing else ever leaves", async () => {
  const k = setup(), s = await k.open(S, BASKET), t = browserTarget(s.getSnapshot(), true, CHATS)!;
  assert.deepEqual([t.tabsOf, t.level, t.elsewhere], [{ k: "own" }, "admin", false]);
  k.looks.aim(t);
  assert.equal(k.asked().length, 0, "opening asks nothing");
  await Promise.all([k.looks.look(), k.looks.look()]);
  assert.deepEqual(k.asked().map((r) => [r.nodeId, r.body]), [[S, { session_id: BASKET, op: "state" }]]);
  const { seen } = k.looks.get();
  assert.equal(seen!.tabs.length, 2);
  assert.ok(!JSON.stringify(seen).includes("pretend-private"));
  // The same chat id on the other desktop is another browser, and starts with nothing.
  const other = await k.open(L, BASKET), o = browserTarget(other.getSnapshot(), true, CHATS)!;
  assert.equal(k.looks.about(o), false);
  k.looks.aim(o);
  assert.equal(k.looks.get().seen, null);
  await k.looks.look();
  assert.equal(k.asked().at(-1)!.nodeId, L);
  for (const b of k.browsers.values()) assert.deepEqual(b.effects, []);
  await s.close(); await other.close();
});

test("a helper's tabs are asked of a parent the app lists, and of nobody else", async () => {
  const k = setup();
  k.browsers.get(S)!.helpers.set(READING, BASKET);
  const s = await k.open(S, READING), now = s.getSnapshot(), known = browserTarget(now, true, CHATS)!;
  assert.deepEqual(known.tabsOf, { k: "parent", id: BASKET, title: "The basket rules" });
  // A parent only the other desktop has, or that isn't listed, isn't known.
  const lost = browserTarget(now, true, CHATS.filter((c) => c.machine === L))!;
  assert.equal(lost.tabsOf.k, "unknown");
  assert.ok(cantLook(lost));
  k.looks.aim(lost); await k.looks.look();
  assert.equal(k.asked().length, 0);
  // A list's row alone doesn't say whether it is one.
  const { parent_session: _, ...row } = now.chat as unknown as Record<string, unknown>;
  assert.equal(browserTarget({ ...now, chat: row as unknown as typeof now.chat }, true, CHATS)!.tabsOf.k, "unknown");
  k.looks.aim(known); await k.looks.look();
  assert.deepEqual(k.asked().map((r) => (r.body as { session_id: string }).session_id), [BASKET]);
  await s.close();
});

test("a teammate's chat, a lost access and a late answer show nothing", async () => {
  const k = setup(), s = await k.open(S, BASKET), now = s.getSnapshot(), t = browserTarget(now, true, CHATS)!;
  assert.equal(browserTarget(now, false, CHATS), null, "refused, or another machine answers");
  assert.equal(browserTarget({ ...now, received: "team" }, true, CHATS), null);
  assert.equal(browserTarget({ ...now, access: "none" }, true, CHATS), null);
  assert.equal(browserTarget(null, true, CHATS), null);
  assert.ok(cantLook(browserTarget({ ...now, access: "mirror" }, true, CHATS)!));
  // The link's own lock, should anything ever ask.
  k.looks.aim({ ...t, chatId: TEAM_CHAT }); await k.looks.look();
  assert.deepEqual([k.looks.get().seen, k.asked().length], [null, 0]);
  // A turn that starts is another target.
  assert.notDeepEqual(browserTarget({ ...now, turn: { ...now.turn, id: "x", state: "live" } }, true, CHATS), t);
  for (const go of [() => k.looks.forget(S), () => k.looks.forget(null), () => k.looks.leave(), () => k.looks.aim(null)]) {
    k.looks.aim(null); k.looks.aim(t);
    const late = k.looks.look();
    go(); await late;
    assert.equal(k.looks.get().seen, null);
  }
  k.looks.aim(null); k.looks.aim(t); k.world.impostors.add(S); await k.looks.look();
  assert.equal(k.looks.get().problem?.kind, "wrong_machine");
  k.world.impostors.delete(S); k.world.down.add("lan"); await k.looks.look();
  assert.deepEqual([k.looks.get().seen, k.looks.get().problem?.kind], [null, "unreachable"]);
  await s.close();
});

test("the tab explains before its button, holds the shield, and both ways to it carry no address", () => {
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8"), app = read("./App.tsx"), tab = read("./BrowserTab.tsx"), panel = read("../browserView/SharedBrowser.tsx");
  assert.match(tab, /shield=\{shield\}/);
  assert.ok(panel.indexOf("!is.problem && about") < panel.indexOf("Look at the tabs") && panel.includes("<Say>{PRIVATE}</Say>"));
  assert.match(app, /onBrowser=\{\(\) => nav\.openDetail\(BROWSER_TAB\.key\)\}/);
  assert.match(app, /onOpen=\{\(\) => nav\.openDetail\(BROWSER_TAB\.key\)\}/);
  assert.match(app, /views\.forget\(id\); looks\.forget\(id\); \}/);
  assert.match(app, /else views\.forget\(id\);\s+looks\.forget\(id\);/);
  assert.match(app, /createBrowserLooks\(link\)/);
  for (const f of [tab, panel]) assert.doesNotMatch(f, /WebView|Linking|openURL|<Image/);
  assert.match(read("../eventRows/EventRowView.tsx"), /under\?\.\(p\.row\)/);
});
