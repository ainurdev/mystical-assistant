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
import { withEvents } from "../../../contract/eventRows/mock.ts";
import { namedChats } from "../../../contract/fileReferences/mock.ts";
import { withDocs } from "../../../contract/projectDocs/mock.ts";
import { withEndings } from "../../../contract/turnOutcomes/mock.ts";
import { addDesignSystems } from "../../../contract/designSystems/mock.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { createBoards, feedbackGate } from "../../../shared/designBoards/index.ts";
import { createDesignSystemsClient } from "../../../shared/designSystems/index.ts";
import { createMystical, withholdReceived } from "../../../shared/node/index.ts";
import { createAppearanceBook, createAppearanceEditor } from "../../../shared/projectAppearance/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { createPhoneControls } from "../controls/phone.ts";
import { quietLink, ruleless } from "../data/quiet.ts";

const S = IDS.studio, L = IDS.laptop, ICON = PICTURES.icon.logo;
const breathe = async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r)); };
const memory = () => { const had = new Map<string, string>(); return { async getItem(k: string) { return had.get(k) ?? null; }, async setItem(k: string, v: string) { had.set(k, v); }, async removeItem(k: string) { had.delete(k); }, async getAllKeys() { return [...had.keys()]; } }; };

function setup() {
  const world = createMockWorld(withBoards(demoDesktops()), { latencyMs: 0 });
  for (const name of ["studio", "laptop"] as const) { const { grant, code } = DEMO_PAIRING[name]; world.desktop(IDS[name]).openCode(grant, code, true); world.pairNow(IDS[name], grant); }
  world.desktop(L).setLevel("admin");
  addProjects(world, demoProjects()); addAppearance(world); addDesignSystems(world); const drawn = addBoards(world);
  const storage = memory(), gate = feedbackGate(quietLink(world.link)), placed = withholdReceived(gate.link), pins = pinWorktrees(placed, storage), marks = createAppearanceBook(pins.link), editor = createAppearanceEditor(marks), link = ruleless(marks.link);
  const base = createMystical({ link, pairing: world.pairing }), controls = createPhoneControls({ app: base, queueTarget: () => ({ state: "exact" }), lists: placed.rows }), { app } = controls;
  const boards = createBoards({ link, gate, desktop: (id) => app.desktop(id), keep: storage, guard: { blocked: (n, c) => controls.blocked(n, c), tray: (n, c) => controls.trays.of(n, c).get() } });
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
  const k = setup(), C = BOARD_CHATS.maker, runs = () => k.posts().filter((p) => p.endsWith("/api/run")).length, was = <T,>(r: { ok: true; value: T } | { ok: false; problem: object }): T => { assert.ok(r.ok, JSON.stringify(r)); return r.value; };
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

  const j = setup(), again = j.boards.open(S, C, BOARDS.shop), sent = () => j.posts().filter((p) => p.endsWith("/api/run")).length;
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

test("the sample chats of every part have ids of their own", () => {
  const specs = withDocs(withEndings(withButlerActivity(withEvents(withBoards(demoDesktops())))));
  withButlers(specs);
  specs.find((d) => d.id === S)!.chats.push(...namedChats(1_798_185_600));
  const ids = specs.flatMap((d) => d.chats.map((c) => `${d.id}/${c.chat.id}`));
  assert.equal(new Set(ids).size, ids.length);
});

test("the app forgets a project's look with its desktop, and shows nothing of it to one that was turned away", () => {
  const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
  assert.match(app, /levels\.delete\(x\); shutOut\.delete\(x\); marks\.forget\(x\)/);
  assert.match(app, /if \(!out\) shutOut\.delete\(id\); else if \(!shutOut\.has\(id\)\) \{ shutOut\.add\(id\); marks\.forget\(id\); boards\.saw\(id, null\)/);
  assert.match(app, /placed\.forget\(id\);\s+boards\.forget\(id\)/);
  assert.match(app, /docs\.saw\(id, now\); boards\.saw\(id, now\)/);
  assert.match(app, /keep: storage, guard:/);
  assert.match(app, /systems\.delete\(x\)/);
  assert.match(app, /<ProjectTab at=\{at\} client=\{[^}]*\} level=\{lets\(at\.ref\.machine\) \? desktops\.level\(at\.ref\.machine\) : null\}/);
  assert.match(app, /addEventListener\("memoryWarning", marks\.trim\)/);
});
