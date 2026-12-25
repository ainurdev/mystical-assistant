/**
 * node --test contract/projectDocs/projectDocs.check.ts
 *
 * answers.json is the independent side: the real handlers of 89bc66d1 wrote it. The mock is played
 * against it, the readers read it, and the rest is behaviour against the mock.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { createDocs, search, SHELVES, linkOf, listedOf, pageOf, passagesOf, placesOf, promptFor, quoteFor, sections, spansOf, textOf, folderWrong, trustLine, type Change, type Doc, type DocsDesk, type Draft, type Review } from "../../shared/projectDocs/index.ts";
import { createDocsClient } from "../../shared/projectDocs/client.ts";
import { createDesktopClient, type LinkRequest } from "../../shared/node/index.ts";
import { IDS, manualClock } from "../mock/index.ts";
import { createDocsDemo, DOC_CHATS, DOCS_TREE } from "./mock.ts";

type Body = Record<string, any>;
interface Entry { name?: string; level: "run" | "work" | "admin"; method: "GET" | "POST"; path: string; sent?: Body; status: number; body: Body; write?: string; text?: string; generated?: true }
const LOG = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as Entry[];
const said = (name: string): Body => { const e = LOG.find((x) => x.name === name); assert.ok(e, name); return e.body; };

test("the mock answers what the real handlers answered, request for request", () => {
  const { world, docs } = createDocsDemo({ clock: manualClock() }), d = world.desktop(IDS.studio), m = docs.get(IDS.studio)!, from = { deviceId: d.device!.id, route: "lan" as const }, S = 1797757200;
  const shelf = m.shelf();
  shelf.wiki = null; shelf.comments = [];
  shelf.files = { "README.md": { text: said("a document").text, at: S }, "docs/guides/setup.md": { text: "---\ntitle: Getting set up\n---\n\n# Ignored heading\n\nInstall **the** [tools](../tools.md) first.\nThen run it.\n", at: S },
    "docs/specs/2026-11-02-basket.md": { text: "# Basket rules\n\nDate: 2026-11-02\n\nA basket keeps ten things.\n", at: S }, "src/notes.md": { text: "stray\n", at: S }, ".mystical/private.md": { text: "# Not listed\n", at: S } };
  const ids = new Map<string, string>();
  const plain = (x: unknown): unknown => JSON.parse(JSON.stringify(x, (k, v) => (["at", "edited", "written_at", "commit", "merged", "origin", "node"].includes(k) ? undefined : k === "text" && String(v).length > 5000 ? `${String(v)[0]} x ${[...String(v)].length}` : v)));
  for (const e of LOG) {
    if (e.write) { if (e.write.endsWith("long.md")) m.writeThere("docs/long.md", "é".repeat(400 * 1024 + 5), said("the list with a new file").found[1].changed_at); else m.touchThere("src/basket.py"); continue; }
    if (e.generated) { shelf.wiki = { title: "Shop", folder: ".mystical/wiki", pages: said("the list with pages").generated.pages.map(({ written: _w, changed: _c, commit: _m, ...p }: Body) => ({ ...p, ...(p.id === "setup" ? {} : { text: said("a page").text }) })) }; continue; }
    if (/without git/.test(e.name!)) continue;      // the mock's projects all have git
    m.cwd.set(DOC_CHATS.main, /without a folder/.test(e.name!) ? "/home/you/work/gone" : "/home/you/work/shop");
    d.setLevel(e.level);
    d.experimental = !/Experimental off/.test(e.name!);
    const swap = (x: unknown) => JSON.parse(JSON.stringify(x), (_k, v) => ids.get(v as string) ?? v) as Body;
    const lost = /without a folder/.test(e.name!), sent = e.sent && swap({ ...e.sent, ...(lost ? { session_id: DOC_CHATS.main } : {}) });
    const got = d.handle(from, e.method, e.path, sent);
    if (got.status === 200 && e.body.comments) (e.body.comments as Body[]).forEach((c, i) => ids.set(c.id, (got.body as Body).comments[i]?.id));
    if (e.path.includes("sessions/") && got.status === 200) { const s = (got.body as Body).session; assert.deepEqual([s.id, s.title, s.project, s.cwd], [e.body.session.id, e.body.session.title, e.body.session.project, e.body.session.cwd]); continue; }
    assert.deepEqual([e.name, got.status, plain(got.body)], [e.name, e.status, plain(swap(e.body))]);
  }
});

test("the reader takes the real answers, and leaves out what can't be shown honestly", () => {
  const l = listedOf(said("the list with an old page"))!;
  assert.deepEqual(l.docs.map((d) => [d.shelf, d.name]), [["guides", "README"], ["other", "Long"], ["guides", "Getting set up"], ["specs", "Basket rules"], ["wiki", "How orders flow"], ["wiki", "Setup"]]);
  assert.deepEqual(l.wiki!.pages.map((p) => [p.written, p.changed]), [[true, ["src/basket.py"]], [false, []]]);
  const row = said("the list").found[0], odd = listedOf({ found: [row, { ...row, path: "../a.md" }, { ...row, path: "docs/a.txt" }, { ...row, path: "docs/\u202ea.md" }, 7], generated: { title: "x", folder: "docs/wiki", pages: [{ id: "Two words" }, { id: "fine" }] } })!;
  assert.deepEqual([odd.docs.map((d) => d.key), odd.left], [["path:README.md", "page:fine"], 5]);
  assert.equal(listedOf({ found: "many", generated: null }), null);
  assert.deepEqual(sections(listedOf(said("the list"))!.docs, "specs", 1798189200).map((s) => s.label), ["This week"]);
});

test("a document is words and boxes: links, pictures and HTML do nothing by themselves", () => {
  const { docs } = createDocsDemo(), files = docs.get(IDS.studio)!.shelf().files, p = pageOf(files["README.md"]!.text), kinds = p.blocks.map((b) => b.k);
  assert.deepEqual(kinds, ["h", "p", "p", "h", "li", "li", "li", "h", "table", "quote", "li", "li", "li", "code", "p", "p"]);
  const badges = p.blocks[2]!, table = p.blocks[8]!, html = p.blocks[14]!;
  assert.deepEqual(badges.k === "p" && badges.spans.filter((s) => s.text !== " "), [{ text: "Build passing", to: "https://example.com/build" }, { text: "The shop front", picture: "docs/front.png" }]);
  assert.ok(table.k === "table" && table.rows.length === 2 && table.rows[1]![1]!.some((s) => s.b && s.text === "never"));
  assert.match(html.k === "p" ? textOf(html.spans) : "", /^<details><summary>Older notes/);
  assert.deepEqual(spansOf("a_b_c *i* **b `c`** \\*no\\* 2 * 3"), [{ text: "a_b_c " }, { text: "i", i: true }, { text: " " }, { text: "b ", b: true }, { text: "c", code: true, b: true }, { text: " " }, { text: "*no" }, { text: "* 2 * 3" }]);
  const wiki = pageOf(docs.get(IDS.studio)!.shelf().wiki!.pages[0]!.text!);
  assert.deepEqual(wiki.blocks.map((b) => b.k), ["h", "p", "diagram", "view", "p"]);
  assert.deepEqual(wiki.blocks[3]!.k === "view" && wiki.blocks[3]!.lines, ["Rule: Different things, Limit: 10", "Rule: Pieces of one thing, Limit: 99"]);
  // Long and full of marks: still quick, and cut where it says so.
  const t = Date.now(), long = pageOf(`${"**[`*_".repeat(80_000)}\n\n${"- a\n\n".repeat(6000)}`);
  assert.ok(long.cut && Date.now() - t < 1500);
});

test("a link is told, never opened", () => {
  const l = listedOf(said("the list with pages"))!, readme = l.docs[0]!, setup = l.docs[2]!, page = l.docs.find((d) => d.page)!, blocks = pageOf("# A b\n\n## A b\n\ntext").blocks;
  const k = (to: string, from = setup) => { const x = linkOf(to, from, l.docs, blocks); return x.k === "doc" ? x.doc.key : x.k === "none" ? x.why : x.k === "file" ? x.path : x.k === "section" ? x.block : x.address; };
  assert.deepEqual([k("../../README.md#start"), k("/README.md"), k("#a-b-1"), k("#nope"), k("../../../x.md"), k("../../src/basket.py"), k("https://example.com/a"), k("javascript:x"), k("file:///a"), k("//a/b"), k("../../.mystical/private.md"), k("../../.env"), k("%zz.md"), k("setup.md", page)],
    ["path:README.md", "path:README.md", 1, "no_section", "leaves", "src/basket.py", "https://example.com/a", "javascript:x", "file:///a", "//a/b", "private", "private", "unreadable", "unwritten"]);
  assert.equal(k("README.md", readme), 0);
});

test("a comment's quote names one place, or there is none to give", () => {
  const { blocks } = pageOf("Run it.\n\nThen `wait`.\n\nRun it.\n\nAnd stop.\n\nSame.\n\nSame."), p = passagesOf(blocks);
  assert.deepEqual(blocks.map((_, i) => quoteFor(p, blocks, i)), ["Run it. Then wait. Run it. And stop. Same. Same.", "Then wait.", "Run it. And stop. Same. Same.", "And stop.", "Same. Same.", null]);
  for (const i of [0, 1, 2, 3, 4]) assert.deepEqual(placesOf(p, quoteFor(p, blocks, i)!), [i]);
  assert.equal(placesOf(p, "Run it.").length, 2);
  assert.deepEqual(placesOf(p, "Gone."), []);
});

// ── The desk ─────────────────────────────────────────────────────────────────

const posts = (t: readonly LinkRequest[], word: string) => t.filter((r) => r.method === "POST" && JSON.stringify(r.body ?? {}).includes(`"${word}":`)).length;
function demo(chat: string = DOC_CHATS.main) {
  const { world, docs } = createDocsDemo({ clock: manualClock() }), book = createDocs({ link: world.link, desktop: (id) => createDesktopClient(world.link, id) });
  return { world, d: world.desktop(IDS.studio), mock: docs.get(IDS.studio)!, book, desk: book.open(IDS.studio, chat) };
}
/** The two presses that begin a visit. */
async function visit(desk: DocsDesk) { await desk.find(); const s = desk.get().source; assert.ok(s, JSON.stringify(desk.get().problem)); await desk.agree(s); return s; }
const docsAsked = (t: readonly LinkRequest[]) => t.filter((r) => r.path.includes("/chat/doc")).length;
async function reading(desk: DocsDesk, key = "path:README.md") { if (!desk.get().agreed) await visit(desk); await desk.openDoc(key); assert.ok(desk.get().open?.text, JSON.stringify(desk.get().problem)); return desk.get().open!; }
const add = (desk: DocsDesk, text = "Which make?", n = 1): Change => ({ k: "add", doc: desk.get().open!.doc, text, quote: desk.quote(n)! });
const why = (r: { ok: boolean; problem?: unknown }) => { const p = (r as { problem?: Body }).problem; return p ? `${p.kind}${p.why ? `/${p.why}` : ""}` : "ok"; };

test("a chat in a worktree: the main checkout is named, and nothing is read before a yes", async () => {
  const { world, desk, mock } = demo(DOC_CHATS.worktree);
  await desk.find();
  const s = desk.get().source!;
  assert.deepEqual([s.folder, s.branch, s.chatFolder, s.chatBranch, s.apart, desk.get().agreed, desk.get().listed], ["/home/you/work/shop", "main", DOCS_TREE, "wt/checkout", true, false, null]);
  assert.ok(!world.traffic.some((r) => r.path.includes("/chat/doc")));
  await desk.agree(s);
  assert.equal(desk.get().listed!.docs.length, 11);
  // Another branch there: what was read is put away, and the new place is shown only when a person asks.
  mock.branch = "fix/rounding";
  const before = docsAsked(world.traffic);
  await desk.refresh();
  assert.deepEqual([desk.get().listed, desk.get().agreed, desk.get().source, docsAsked(world.traffic)], [null, false, null, before]);
  await desk.find();
  assert.deepEqual([desk.get().agreed, desk.get().source?.branch, docsAsked(world.traffic)], [false, "fix/rounding", before]);
});

/** All the panel or an app could call, by itself or with what it kept from before. */
async function pokeAll(desk: DocsDesk, old?: { source: Parameters<DocsDesk["agree"]>[0]; change?: Change; review?: Review }) {
  await desk.refresh(); await desk.openDoc("path:README.md"); await desk.check(); await desk.reviewAsk({ k: "update", ids: ["how-orders-flow"] });
  if (old) await desk.agree(old.source);
  if (old?.change) await desk.review(old.change);
  if (old?.review) await desk.confirm(old.review, () => assert.fail("words were handed over"));
}

test("no request at all before a person asks, and none to the docs before their yes", async () => {
  const clock = manualClock(), { world } = createDocsDemo({ clock }), book = createDocs({ link: world.link, desktop: (id) => createDesktopClient(world.link, id) });
  for (const chat of [DOC_CHATS.main, DOC_CHATS.worktree]) {
    const desk = book.open(IDS.studio, chat), begun = world.traffic.length;
    await pokeAll(desk);
    book.suspend(); book.saw(IDS.studio, "admin");
    clock.step(3_600_000);
    await pokeAll(desk);
    assert.equal(world.traffic.length, begun);
    await desk.find();
    const s = desk.get().source!;
    // Also in the main checkout itself: which desktop, project and folder, and then it waits.
    assert.deepEqual([s.desktop, s.project, s.folder, desk.get().agreed, desk.get().listed], ["Studio", "/shop", "/home/you/work/shop", false, null]);
    assert.match(trustLine(s), /project you trust.*Studio.*overwrite.*outside the project/s);
    const shown = world.traffic.length;
    await pokeAll(desk);
    await desk.agree({ ...s });                                  // one that only looks like it
    desk.decline();
    await pokeAll(desk, { source: s });                          // the one said no to
    assert.deepEqual([world.traffic.length, docsAsked(world.traffic), desk.get().source], [shown, 0, null]);
    desk.close();
  }
  // Who can't be let in or told apart is never asked for docs.
  for (const act of [(x: ReturnType<typeof demo>) => x.d.setLevel("work"), (x: ReturnType<typeof demo>) => { x.world.impostors.add(IDS.studio); }, (x: ReturnType<typeof demo>) => x.d.removeDevice(), (x: ReturnType<typeof demo>) => { x.mock.cwd.set(DOC_CHATS.main, "/elsewhere"); }]) {
    const x = demo();
    act(x);
    await x.desk.find();
    await pokeAll(x.desk);
    assert.deepEqual([x.desk.get().source, docsAsked(x.world.traffic)], [null, 0]);
    assert.ok(x.desk.get().problem);
  }
});

test("a visit ends with its reason, and nothing is asked until another begins", async () => {
  const ends: [string, (x: ReturnType<typeof demo>) => DocsDesk | void][] = [
    ["no", (x) => x.desk.decline()], ["app left", (x) => x.book.suspend()], ["level not known", (x) => x.book.saw(IDS.studio, null)], ["less access", (x) => x.book.saw(IDS.studio, "work")],
    ["unpaired", (x) => x.book.forget(IDS.studio)], ["all unpaired", (x) => x.book.forget(null)],
    ["panel closed", (x) => { x.desk.close(); }], ["panel back", (x) => { x.desk.close(); return x.book.open(IDS.studio, DOC_CHATS.main); }],
    ["another chat", (x) => { x.desk.close(); return x.book.open(IDS.studio, DOC_CHATS.worktree); }], ["another desktop", (x) => { x.desk.close(); return x.book.open(IDS.attic, DOC_CHATS.main); }]];
  for (const [name, act] of ends) {
    const x = demo();
    await reading(x.desk);
    const change = add(x.desk), source = x.desk.get().source!;
    await x.desk.review(change);
    const review = x.desk.get().review!, sent = x.world.traffic.length, desk = act(x) || x.desk, v = desk.get();
    assert.deepEqual([name, v.agreed, v.source, v.listed, v.open, v.review, v.comments.length], [name, false, null, null, null, null, 0]);
    await pokeAll(desk, { source, change, review });
    assert.deepEqual([name, x.world.traffic.length], [name, sent]);
  }
  // Coming back: the place is shown anew, and the yes from before doesn't count for it.
  const x = demo(), was = await visit(x.desk), n = docsAsked(x.world.traffic);
  x.book.suspend();
  assert.ok(x.desk.get().away);
  await x.desk.find();
  await x.desk.agree(was);
  assert.deepEqual([x.desk.get().agreed, docsAsked(x.world.traffic)], [false, n]);
  await x.desk.agree(x.desk.get().source!);
  assert.ok(x.desk.get().listed && !x.desk.get().away);
});

test("a visit that ends halfway sends nothing more, and an unanswered change stays unsure", async () => {
  // While the place is being looked for, and between that look and the list.
  for (const step of ["find", "agree"] as const) {
    const x = demo();
    if (step === "agree") await x.desk.find();
    const going = step === "find" ? x.desk.find() : x.desk.agree(x.desk.get().source!);
    x.book.suspend();
    const sent = x.world.traffic.length;
    await going;
    assert.deepEqual([step, x.world.traffic.length, docsAsked(x.world.traffic), x.desk.get().source, x.desk.get().listed], [step, sent, 0, null, null]);
  }
  const x = demo();
  await reading(x.desk);
  await x.desk.review(add(x.desk));
  let sent = 0;
  x.world.lose("reply", (r) => { if (!posts([r], "put")) return false; x.book.suspend(); sent = x.world.traffic.length; return true; });
  const got = await x.desk.confirm(x.desk.get().review!);
  assert.ok(got.ok && got.value.k === "unsure");
  assert.deepEqual([posts(x.world.traffic, "put"), x.world.traffic.length - sent <= 1, x.desk.get().outcome?.k, x.desk.get().comments.length], [1, true, "unsure", 0]);
  assert.equal(posts(x.world.traffic.slice(-1), "put"), 1);      // the change was the last thing to leave
  await visit(x.desk);
  await x.desk.check();
  assert.deepEqual([x.desk.get().outcome?.k, posts(x.world.traffic, "put")], ["done", 1]);
});

test("where the folder can't be told, nothing is read", async () => {
  const { world, desk, mock } = demo();
  for (const [cwd, kind] of [["/home/you/work/elsewhere", "source/unclear"], ["/home/you/work/shop/vendor", "source/unclear"]] as const) {
    mock.cwd.set(DOC_CHATS.main, cwd);
    await desk.find();
    assert.equal(why({ ok: false, problem: desk.get().problem }), kind);
  }
  assert.ok(!world.traffic.some((r) => r.path.includes("/chat/doc")));
  // The place changes while a document is on its way: its text isn't shown.
  mock.cwd.delete(DOC_CHATS.main);
  await visit(desk);
  mock.before("chat/doc-read", () => { mock.branch = "other"; });
  await desk.openDoc("path:README.md");
  assert.deepEqual([desk.get().open, desk.get().listed, desk.get().source, desk.get().agreed], [null, null, null, false]);
});

test("only documents of the list are asked for, by what they are", async () => {
  const { world, desk, mock } = demo();
  await reading(desk);
  await desk.openDoc("path:.mystical/private.md");
  await desk.openDoc("page:setup");
  assert.equal(world.traffic.filter((r) => r.path.endsWith("doc-read")).length, 1);
  mock.writeThere("README.md", "# New words\n");
  await desk.refresh();
  assert.ok(desk.get().open!.changed && desk.get().open!.blocks.length === 1);
  mock.removeThere("README.md");
  await desk.refresh();
  assert.deepEqual([desk.get().open, desk.get().problem?.kind], [null, "gone"]);
});

test("lost access, Experimental off, another machine and unpairing clear it; silence doesn't", async () => {
  const ways: [string, (x: ReturnType<typeof demo>) => void, string][] = [
    ["level", (x) => x.d.setLevel("work"), "access"], ["off", (x) => { x.d.experimental = false; }, "unavailable/off"],
    ["other machine", (x) => { x.world.impostors.add(IDS.studio); }, "wrong_machine"], ["removed", (x) => x.d.removeDevice(), "refused/unpaired"]];
  for (const [name, act, want] of ways) {
    const x = demo();
    await reading(x.desk);
    act(x);
    await x.desk.refresh();
    assert.deepEqual([name, x.desk.get().open, x.desk.get().listed, why({ ok: false, problem: x.desk.get().problem })], [name, null, null, want]);
  }
  const x = demo();
  await reading(x.desk);
  x.world.down.add("lan");
  await x.desk.refresh();
  assert.ok(x.desk.get().open?.text && !x.desk.get().fresh);
  x.world.down.clear();
  const late = x.desk.refresh();
  x.book.forget(IDS.studio);      // the answer still on its way is dropped
  await late;
  assert.deepEqual([x.desk.get().open, x.desk.get().listed], [null, null]);
});

test("a comment: one review, one request, on the paragraph that was chosen", async () => {
  const { world, desk, mock } = demo();
  await reading(desk);
  assert.equal(why(await desk.review(add(desk, "  "))), "not_done/words");
  assert.equal(why(await desk.review(add(desk))), "ok");
  assert.equal(posts(world.traffic, "put"), 0);
  const r = desk.get().review!, [one, two] = await Promise.all([desk.confirm(r), desk.confirm(r)]);
  assert.deepEqual([why(one), why(two), posts(world.traffic, "put")], ["ok", "not_done/busy", 1]);
  const c = mock.shelf().comments.at(-1)!;
  assert.deepEqual([c.doc, c.text, c.quote], ["path:README.md", "Which make?", "A small shop, made up for this mock. It has a basket, a till and very few rules."]);
  assert.equal(why(await desk.confirm(r)), "not_done/left");
  // Other words, then away with it.
  desk.dismiss();
  const was = () => desk.get().comments.find((x) => x.id === c.id)!;
  await desk.review({ k: "edit", doc: desk.get().open!.doc, was: was(), text: "GNU make?" });
  await desk.confirm(desk.get().review!);
  assert.equal(was().text, "GNU make?");
  await desk.review({ k: "drop", doc: desk.get().open!.doc, was: was() });
  mock.shelf().comments.at(-1)!.text = "Changed at the desk";
  assert.equal(why(await desk.confirm(desk.get().review!)), "not_done/changed");
  assert.equal(posts(world.traffic, "drop"), 0);
});

test("what changed before the confirm stops it", async () => {
  const acts: [string, (x: ReturnType<typeof demo>) => void, string][] = [
    ["document", (x) => x.mock.writeThere("README.md", "# Other\n"), "not_done/changed"], ["branch", (x) => { x.mock.branch = "other"; }, "source/moved"],
    ["gone", (x) => x.mock.removeThere("README.md"), "gone"], ["level", (x) => x.d.setLevel("run"), "access"], ["left the app", (x) => x.book.suspend(), "not_done/left"]];
  for (const [name, act, want] of acts) {
    const x = demo();
    await reading(x.desk);
    await x.desk.review(add(x.desk));
    const r = x.desk.get().review!;
    act(x);
    assert.deepEqual([name, why(await x.desk.confirm(r)), posts(x.world.traffic, "put")], [name, want, 0]);
    assert.equal(x.desk.get().review, null);
  }
});

test("a lost reply is looked up and never sent again", async () => {
  for (const what of ["reply", "request"] as const) {
    const { world, desk, book } = demo();
    await reading(desk);
    await desk.review(add(desk));
    world.lose(what, (r) => posts([r], "put") > 0);
    const got = await desk.confirm(desk.get().review!);
    assert.ok(got.ok);
    assert.deepEqual([what, got.value.k, posts(world.traffic, "put")], [what, what === "reply" ? "done" : "unsure", 1]);
    if (what === "reply") continue;
    await desk.check();
    assert.deepEqual([desk.get().outcome?.k, why(await desk.review(add(desk)))], ["unsure", "not_done/waiting"]);
    desk.close();                    // it outlives the screen
    const again = book.open(IDS.studio, DOC_CHATS.main);
    assert.equal(again.get().outcome?.k, "unsure");
    const sent = world.traffic.length;
    await again.check();             // and is looked for only inside a visit
    assert.equal(world.traffic.length, sent);
    again.dismiss();                 // a person lets it go, and may start over
    await reading(again);
    assert.equal(why(await again.review(add(again))), "ok");
    assert.equal(posts(world.traffic, "put"), 1);
  }
});

test("asking for pages hands over words and sends nothing", async () => {
  const x = demo(DOC_CHATS.worktree), { desk, world } = x;
  await visit(desk);
  assert.equal(why(await desk.reviewAsk({ k: "update", ids: ["the-till"] })), "not_done/changed");      // it isn't out of date
  await desk.reviewAsk({ k: "update", ids: ["how-orders-flow"] });
  const r = desk.get().review!;
  assert.ok(r.k === "ask" && r.free === "yes" === (r.mode === "bypassPermissions") && r.into === ".mystical/wiki" && r.source.apart);
  const put: string[] = [], draft = (as: "placed" | "occupied"): Draft => ({ text }) => { put.push(text); return as; };
  assert.equal(why(await desk.confirm(r, draft("occupied"))), "not_done/words");
  assert.equal(desk.get().review, r);
  assert.equal(why(await desk.confirm(r, draft("placed"))), "ok");
  assert.deepEqual([put[1], desk.get().outcome?.k], [promptFor({ k: "update", ids: ["how-orders-flow"] }), "drafted"]);
  assert.ok(!world.traffic.some((q) => /\/(run|steer|enqueue)(\/|$)/.test(q.path)));
  assert.deepEqual([folderWrong("docs/wiki"), !!folderWrong("../x"), !!folderWrong('a"b'), !!folderWrong(".git/x")], [null, true, true, true]);
});

test("the client says what each refusal means", async () => {
  const { world, d } = demo(), client = createDocsClient(world.link, IDS.studio, () => true);
  assert.equal(why(await client.list("nobody")), "unavailable/missing");
  assert.equal(why(await client.list("../x")), "invalid");
  d.lacks.add("docs");
  assert.equal(why(await client.list(DOC_CHATS.main)), "unavailable/missing");
});

test("a document has the name and shelf the dashboard gives it", async (t) => {
  const file = new URL("../../bridge/dashboard/web/src/lib/docshelf.ts", import.meta.url);
  if (!existsSync(file)) return t.skip("no dashboard beside this folder");
  type Theirs = { docsOf(f: unknown, p: unknown, folder: string): Doc[]; sections(d: Doc[], s: string, now: number): { label: string; docs: Doc[] }[]; search(d: Doc[], q: string): Doc[]; SHELVES: { id: Doc["shelf"]; label: string }[] };
  const theirs = await import(file.href) as Theirs, now = 1_766_000_000;
  const at = [now - 3600, now - 5 * 86400, now - 40 * 86400, null];
  const found = ["README.md", "CLAUDE.md", "CONTRIBUTING.md", "CHANGELOG.md", "docs/adr/0002-one-till.md", "docs/architecture/0003-x.md", "docs/specs/2026-11-02-basket.md", "docs/plans/refunds.md", "docs/releases/v1.2.md",
    "docs/guides/setup.md", "docs/misc/CODING_STANDARDS.md", "docs/x.markdown", "packages/till/README.md"].map((path, i) => ({ path, name: path.split("/").pop()!, folder: path.split("/").slice(0, -1).join("/"), title: i % 3 ? "" : `Title ${i}`, summary: i % 2 ? "About it" : "", changed_at: at[i % 4]! }));
  const pages = [{ id: "the-till", title: "The till", group: "Core", summary: "", sources: [], written: true, written_at: now, changed: [] }, { id: "setup", title: "Setup", group: "", summary: "", sources: [], written: false, written_at: null, changed: [] }];
  const mine = listedOf({ found, generated: { title: "Shop", folder: ".mystical/wiki", hidden: true, pages } })!.docs, other = theirs.docsOf(found, pages, ".mystical/wiki");
  const short = (d: Doc) => [d.key, d.shelf, d.name, d.group || "", d.at];
  assert.deepEqual(mine.map(short), other.map(short));
  assert.deepEqual(SHELVES.map((s) => [s.id, s.label]), theirs.SHELVES.map((s) => [s.id, s.label]));
  for (const { id } of SHELVES) assert.deepEqual(sections(mine, id, now).map((x) => [x.label, x.docs.map((d) => d.key)]), theirs.sections(other, id, now).map((x) => [x.label, x.docs.map((d) => d.key)]), id);
  for (const q of ["till", "setup guide", "2026", "nothing like it"]) assert.deepEqual(search(mine, q).map((d) => d.key), theirs.search(other, q).map((d) => d.key), q);
});
