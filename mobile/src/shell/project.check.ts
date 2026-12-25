/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/project.check.ts
   What the Project tab and its neighbours got, over the app's own link and in its order: nothing of a project is left
   once its desktop turned the phone away, and one yes is one write. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS } from "../../../contract/mock/index.ts";
import { addAppearance } from "../../../contract/projectAppearance/mock.ts";
import { PICTURES } from "../../../contract/projectAppearance/samples.ts";
import { addDesignSystems } from "../../../contract/designSystems/mock.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { createDesignSystemsClient } from "../../../shared/designSystems/index.ts";
import { createMystical, withholdReceived } from "../../../shared/node/index.ts";
import { createAppearanceBook, createAppearanceEditor } from "../../../shared/projectAppearance/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { quietLink, ruleless } from "../data/quiet.ts";

const S = IDS.studio, L = IDS.laptop, ICON = PICTURES.icon.logo;
const breathe = async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r)); };
const memory = () => { const had = new Map<string, string>(); return { async getItem(k: string) { return had.get(k) ?? null; }, async setItem(k: string, v: string) { had.set(k, v); }, async removeItem(k: string) { had.delete(k); }, async getAllKeys() { return [...had.keys()]; } }; };

function setup() {
  const world = createMockWorld(demoDesktops(), { latencyMs: 0 });
  for (const name of ["studio", "laptop"] as const) { const { grant, code } = DEMO_PAIRING[name]; world.desktop(IDS[name]).openCode(grant, code, true); world.pairNow(IDS[name], grant); }
  world.desktop(L).setLevel("admin");
  addProjects(world, demoProjects()); addAppearance(world); addDesignSystems(world);
  const placed = withholdReceived(quietLink(world.link)), pins = pinWorktrees(placed, memory()), marks = createAppearanceBook(pins.link), editor = createAppearanceEditor(marks), link = ruleless(marks.link);
  const app = createMystical({ link, pairing: world.pairing });
  const read = async (id: string) => { await app.desktop(id).connect(); await link.request({ nodeId: id, method: "GET", path: "/node/api/projects" }); };
  const posts = () => world.traffic.filter((r) => r.method === "POST").map((r) => r.path);
  return { world, marks, editor, link, app, read, posts };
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

test("the app forgets a project's look with its desktop, and shows nothing of it to one that was turned away", () => {
  const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
  assert.match(app, /levels\.delete\(x\); shutOut\.delete\(x\); marks\.forget\(x\)/);
  assert.match(app, /if \(!out\) shutOut\.delete\(id\); else if \(!shutOut\.has\(id\)\) \{ shutOut\.add\(id\); marks\.forget\(id\)/);
  assert.match(app, /systems\.delete\(x\)/);
  assert.match(app, /<ProjectTab at=\{at\} client=\{[^}]*\} level=\{lets\(at\.ref\.machine\) \? desktops\.level\(at\.ref\.machine\) : null\}/);
  assert.match(app, /addEventListener\("memoryWarning", marks\.trim\)/);
});
