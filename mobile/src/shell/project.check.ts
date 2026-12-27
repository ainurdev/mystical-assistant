/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/project.check.ts
   What the Project tab and its neighbours got, over the app's own link and in its order: nothing of a project is left
   once its desktop turned the phone away, and one yes is one write. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS } from "../../../contract/mock/index.ts";
import { addAppearance } from "../../../contract/projectAppearance/mock.ts";
import { PICTURES } from "../../../contract/projectAppearance/samples.ts";
import { addBoards, BOARD_CHATS, BOARDS, withBoards } from "../../../contract/designBoards/mock.ts";
import { withButlers } from "../../../contract/butler/index.ts";
import { withButlerActivity } from "../../../contract/butlerActivity/mock.ts";
import { EVENT_CHATS, withEvents } from "../../../contract/eventRows/mock.ts";
import { namedChats } from "../../../contract/fileReferences/mock.ts";
import { addNextSteps } from "../../../contract/nextSteps/mock.ts";
import { withDocs } from "../../../contract/projectDocs/mock.ts";
import { withEndings } from "../../../contract/turnOutcomes/mock.ts";
import { addDesignSystems } from "../../../contract/designSystems/mock.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { addSendTargets } from "../../../contract/projects/sendMock.ts";
import { createBoards, feedbackGate, readDesignEvent } from "../../../shared/designBoards/index.ts";
import { createDesignSystemsClient } from "../../../shared/designSystems/index.ts";
import { createNextSteps } from "../../../shared/nextSteps/index.ts";
import { createMystical, withholdReceived, type DesktopClient } from "../../../shared/node/index.ts";
import { createAppearanceBook, createAppearanceEditor } from "../../../shared/projectAppearance/index.ts";
import { createProjectsClient, pinWorktrees } from "../../../shared/projects/index.ts";
import { createPhoneControls } from "../controls/phone.ts";
import { blocked } from "../nextSteps/newChat.ts";
import { wordsInto } from "../sidebar/nav.ts";
import { quietLink, ruleless } from "../data/quiet.ts";

/** Studio's maker chat as a copied state folder leaves it: the same id at Laptop, and another chat. */
const twinned = () => { const specs = withEvents(withBoards(demoDesktops())), l = specs.find((d) => d.id === IDS.laptop)!; l.chats.push({ ...l.chats[0]!, chat: { ...l.chats[0]!.chat, id: BOARD_CHATS.maker, title: "Laptop's own chat" } }); return specs; };
const S = IDS.studio, L = IDS.laptop, ICON = PICTURES.icon.logo;
const breathe = async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r)); };
const memory = () => { const had = new Map<string, string>(); return { async getItem(k: string) { return had.get(k) ?? null; }, async setItem(k: string, v: string) { had.set(k, v); }, async removeItem(k: string) { had.delete(k); }, async getAllKeys() { return [...had.keys()]; } }; };

function setup(specs = withBoards(demoDesktops())) {
  const world = createMockWorld(specs, { latencyMs: 0 });
  for (const name of ["studio", "laptop"] as const) { const { grant, code } = DEMO_PAIRING[name]; world.desktop(IDS[name]).openCode(grant, code, true); world.pairNow(IDS[name], grant); }
  world.desktop(L).setLevel("admin");
  addProjects(world, demoProjects()); addAppearance(world); addDesignSystems(world); const drawn = addBoards(world); addNextSteps(world); addSendTargets(world);
  const storage = memory(), gate = feedbackGate(quietLink(world.link)), placed = withholdReceived(gate.link), pins = pinWorktrees(placed, storage), marks = createAppearanceBook(pins.link), editor = createAppearanceEditor(marks), link = ruleless(marks.link);
  const base = createMystical({ link, pairing: world.pairing }), controls = createPhoneControls({ app: base, queueTarget: () => ({ state: "exact" }), lists: placed.rows }), { app } = controls;
  const boards = createBoards({ verifies: () => true, link, gate, desktop: (id) => app.desktop(id), keep: storage, guard: { blocked: (n, c) => controls.blocked(n, c), tray: (n, c) => controls.trays.of(n, c).get() } });
  const read = async (id: string) => { await app.desktop(id).connect(); await link.request({ nodeId: id, method: "GET", path: "/node/api/projects" }); };
  const posts = () => world.traffic.filter((r) => r.method === "POST").map((r) => r.path);
  return { world, marks, editor, link, app, controls, boards, drawn, storage, read, posts };
}

test("a project's mark goes with the access to it, and a save is one write after a yes", async () => {
  const k = setup(), show = async () => { await k.read(S); k.marks.want(S, ICON); await breathe(); return k.marks.picture(S, ICON).state; };
  await k.read(L);
  assert.equal(await show(), "ready");
  assert.notEqual(k.marks.mark(S, "/shop")?.logo, k.marks.mark(L, "/shop")?.logo, "one key on two desktops");
  const sheet = await k.editor.read(S, "/shop");
  assert.ok(sheet.ok);
  const review = k.editor.review(sheet.value, { what: "name", name: "Corner shop" });
  assert.ok(review && typeof review === "object");
  assert.deepEqual(k.posts(), [], "a review sends nothing");
  const ends = await Promise.all([k.editor.confirm(review, { confirmed: true }), k.editor.confirm(review, { confirmed: true })]);
  assert.deepEqual([ends.filter((e) => e.ok).length, k.posts()], [1, ["/node/api/project/settings"]], "two taps, one write");
  // Another machine answers: the app forgets, and what was reviewed before is no yes any more.
  const late = k.editor.review((ends.find((e) => e.ok) as { value: { sheet: typeof sheet.value } }).value.sheet, { what: "name", name: null });
  assert.ok(late && typeof late === "object");
  k.marks.forget(S);
  assert.equal(k.marks.mark(S, "/shop"), null);
  assert.equal((await k.editor.confirm(late, { confirmed: true })).ok, false);
  assert.equal(k.posts().length, 1);
  assert.equal(await show(), "ready");
  k.world.desktop(S).setLevel("work"); await k.read(S);
  assert.deepEqual(k.marks.picture(S, ICON), { state: "none", why: "level" });
  k.world.desktop(S).setLevel("admin");
  assert.equal(await show(), "ready");
  k.world.desktop(S).removeDevice(); await k.read(S);
  assert.deepEqual([k.marks.mark(S, "/shop"), k.marks.level(S)], [null, null]);
  assert.ok(k.marks.mark(L, "/shop"), "the other desktop's stays");
});

test("a design system is read for the open chat's own folder, and only a folder's link is taken off, once", async () => {
  const k = setup(), systems = createDesignSystemsClient(k.link, S), place = { chatId: IDS.longChat, project: "/shop", folder: "/home/you/work/.worktrees/shop/wt-checkout" };
  k.world.desktop(S).experimental = true;
  assert.equal((await systems.read({ ...place, folder: "/home/you/work/shop" })).ok, false, "a chat that works elsewhere by now");
  const got = await systems.read(place);
  assert.ok(got.ok, JSON.stringify(got));
  const [folder, web] = [false, true].map((x) => got.value.found.links.find((l) => l.source.startsWith("http") === x)!);
  assert.equal(systems.review(got.value, web!.id), null, "a web link is the desktop's");
  const review = systems.review(got.value, folder!.id)!, unlinks = () => k.posts().filter((p) => p.endsWith("design-system-unlink")).length;
  assert.equal(unlinks(), 0);
  const ends = await Promise.all([systems.unlink(review, { confirmed: true }), systems.unlink(review, { confirmed: true })]);
  assert.deepEqual([ends.filter((e) => e.ok).length, unlinks()], [1, 1]);
  k.world.desktop(S).setLevel("work");
  assert.equal((await systems.read(place)).ok, false);
});

test("feedback on a design leaves once through the app's own link, and not past a file, a hold or a lost access", async () => {
  const k = setup(), C = BOARD_CHATS.maker, runs = () => k.posts().filter((p) => /\/api\/(run|send)$/.test(p)).length, was = <T,>(r: { ok: true; value: T } | { ok: false; problem: object }): T => { assert.ok(r.ok, JSON.stringify(r)); return r.value; };
  k.world.desktop(S).experimental = true;
  const desk = k.boards.open(S, C, BOARDS.shop);
  await desk.refresh();
  assert.equal(desk.get().board?.title, "Checkout ideas", JSON.stringify(desk.get().problem));
  const first = was(await desk.review([], "Calmer, please"));
  // A file put into the chat's own message box since the review stops it, and stays there.
  await k.controls.trays.add(S, C, [{ name: "a.txt", mime: "text/plain", size: 2, read: async () => "aGk=" }]);
  assert.equal((await desk.confirm(first)).ok, false);
  assert.deepEqual([runs(), k.controls.trays.of(S, C).get().files.length], [0, 1]);
  k.controls.trays.clear(S, C);
  const held = was(await desk.review([], "Calmer, please"));
  k.controls.moved({ nodeId: S, chatId: C });
  assert.ok(k.controls.blocked(S, C));
  assert.equal((await desk.confirm(held)).ok, false);
  assert.equal(runs(), 0);

  const j = setup(), again = j.boards.open(S, C, BOARDS.shop), sent = () => j.posts().filter((p) => /\/api\/(run|send)$/.test(p)).length;
  j.world.desktop(S).experimental = true;
  await again.refresh();
  const review = was(await again.review([], "Calmer, please")), both = await Promise.all([again.confirm(review), again.confirm(review)]);
  assert.deepEqual([both.filter((r) => r.ok).length, sent(), again.get().outcome?.k], [1, 1, "taken"], JSON.stringify(both));
  assert.equal(j.world.desktop(S).turnsOf(C).at(-1)!.prompt, review.text);
  // Another machine at its address, or less access: what was read goes, and an old review sends nothing.
  await new Promise((r) => setTimeout(r, 0));
  const last = await again.review([], "Once more");
  j.boards.saw(S, null);
  assert.deepEqual([again.get().board, again.get().review], [null, null]);
  if (last.ok) assert.equal((await again.confirm(last.value)).ok, false);
  assert.equal(sent(), 1);
  for (const r of j.world.traffic) assert.match(r.path, /^\/node\//, "nothing a page names is asked for");
});

test("a suggestion is read by GET for its one project, and ends as words in an empty New chat on its own desktop", async () => {
  const k = setup(), [there, other] = [S, L].map((id) => createNextSteps(k.link, createProjectsClient(k.link, id))), from = k.world.traffic.length;
  const got = await there!.board("/shop");
  assert.ok(got.ok, JSON.stringify(got));
  const step = got.value.steps[1]!, seen = await there!.reviewStart(got.value, step);
  assert.ok(seen.ok, JSON.stringify(seen));
  const sure = await there!.confirmStart(seen.value);
  assert.ok(sure.ok);
  assert.deepEqual([sure.value.checkout.nodeId, sure.value.checkout.main, sure.value.words], [S, true, step.prompt.trim()]);
  assert.equal((await other!.reviewStart(got.value, step)).ok, false, "a list of another desktop");
  const asked = k.world.traffic.slice(from);
  assert.ok(asked.every((r) => r.method === "GET"), "a look and a dismissal are POSTs");
  for (const r of asked.filter((x) => /api\/next/.test(x.path))) assert.match(r.path, /^\/node\/api\/next\?project=%2Fshop&kind=next$/);

  const lists = { machines: [{ id: S, name: "Studio", state: "online", canStart: true }], projects: [{ machine: S, id: "/shop" }] };
  assert.equal(blocked(sure.value, lists, "admin", {}), null);
  for (const [l, level, kept] of [[lists, "admin", { text: "mine" }], [lists, "admin", { sending: true }], [lists, null, {}], [lists, "work", {}], [{ ...lists, projects: [{ machine: L, id: "/shop" }] }, "admin", {}], [{ ...lists, machines: [{ ...lists.machines[0]!, state: "offline" }] }, "admin", {}]] as const) assert.ok(blocked(sure.value, l, level, kept), JSON.stringify([level, kept]));
  assert.deepEqual([wordsInto("", false, "words"), wordsInto("mine", false, "words"), wordsInto("", true, "words"), wordsInto("mine", false)], ["words", "mine", "", "mine"]);
});

test("a design's card opens the board of its own desktop and chat, beside the older samples and a chat of the same id elsewhere", async () => {
  const k = setup(twinned());
  for (const id of [S, L]) k.world.desktop(id).experimental = true;
  const page = async (d: DesktopClient, id: string) => { const got = await d.chat(id); assert.ok(got.ok, JSON.stringify(got)); return got.value; };
  const studio = k.app.desktop(S), maker = await page(studio, BOARD_CHATS.maker), card = readDesignEvent(maker.events.find((e) => e.type === "design"))!;
  assert.deepEqual([maker.session.title, card.board, card.title], ["Design the checkout", BOARDS.shop, "Checkout ideas"]);
  const here = k.boards.open(S, BOARD_CHATS.maker, card.board), elsewhere = k.boards.open(L, BOARD_CHATS.maker, card.board);
  await here.refresh(); await elsewhere.refresh();
  const { nodeId, chatId, board } = here.get();
  assert.deepEqual([nodeId, chatId, board?.id, board?.title, board?.maker], [S, BOARD_CHATS.maker, BOARDS.shop, "Checkout ideas", BOARD_CHATS.maker]);
  const older = await page(studio, EVENT_CHATS.every);
  assert.ok(older.events.some((e) => e.type === "design") && older.session.title !== maker.session.title, "the older sample is there, under its own id");
  assert.equal((await page(k.app.desktop(L), BOARD_CHATS.maker)).session.title, "Laptop's own chat", "one id on two desktops is two chats");
  // What was read for one desktop goes without the other's.
  k.boards.saw(L, null);
  assert.equal(here.get().board?.title, "Checkout ideas");
});

test("the sample chats of every part have ids of their own", () => {
  const specs = withDocs(withEndings(withButlerActivity(withEvents(withBoards(demoDesktops())))));
  withButlers(specs);
  specs.find((d) => d.id === S)!.chats.push(...namedChats(1_798_185_600));
  const ids = specs.flatMap((d) => d.chats.map((c) => `${d.id}/${c.chat.id}`));
  assert.equal(new Set(ids).size, ids.length);
});

test("the app forgets a project's look with its desktop, and shows nothing of it to one that was turned away", () => {
  const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
  assert.match(app, /levels\.delete\(x\); turnedAway\.delete\(x\); marks\.forget\(x\)/);
  assert.match(app, /if \(!out\) turnedAway\.delete\(id\); else if \(!turnedAway\.has\(id\)\) \{ turnedAway\.add\(id\); marks\.forget\(id\); boards\.saw\(id, null\)/);
  assert.match(app, /placed\.forget\(id\);\s+boards\.forget\(id\)/);
  assert.match(app, /docs\.saw\(id, now\); boards\.saw\(id, now\)/);
  assert.match(app, /keep: storage, guard:/);
  assert.match(app, /levelNow = \(id: string\) => \(lets\(id\) \? desktops\.level\(id\) : null\)/);
  assert.match(app, /blocked\(r, desktops\.data\(\), levelNow\(machine\), start\)/);
  assert.match(app, /systems\.delete\(x\); suggestions\.delete\(x\)/);
  assert.match(app, /<ProjectTab at=\{at\} client=\{[^}]*\} level=\{levelNow\(at\.ref\.machine\)\}/);
  assert.match(app, /addEventListener\("memoryWarning", marks\.trim\)/);
});
