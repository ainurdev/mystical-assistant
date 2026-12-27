/**
 * node --test contract/designBoards/boards.check.ts
 *
 * answers.json is the independent side: the real handlers wrote it, and setup.json has the files that were
 * written before some of its requests. The mock is played against both,
 * the reader reads it, and the rest is behaviour against the mock.
 */
import { addSendTargets } from "../projects/sendMock.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createBoards, draw, feedbackGate, UNSURE_KEY, feedbackText, pathOf, readDesignEvent, readOf, readTaskDesigns, twinsOf,
  type BoardDesk, type BoardResult, type Boards, type BoardsOptions, type SendGuard, type UnsureStore, type Comment, type Drawn } from "../../shared/designBoards/index.ts";
import { MAX_STEPS } from "../../shared/designBoards/html.ts";
import { MAX_LOOKS } from "../../shared/designBoards/css.ts";
import { createDesktopClient, type LinkRequest } from "../../shared/node/index.ts";
import { IDS, manualClock } from "../mock/index.ts";
import { BOARD_CHATS, BOARDS, createBoardsDemo, designEvent, DOT, TASK_DESIGNS } from "./mock.ts";

type Body = Record<string, any>;
interface Entry { name: string; level: "run" | "work" | "admin"; method: "GET" | "POST"; path: string; sent: Body; status: number; body: Body }
/** A file as it was written, or removed (null), right before the request of that name. */
interface Setup { before: string; write: string; html: string | null }
const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, import.meta.url), "utf8")) as T;
const LOG = read<Entry[]>("./answers.json"), SETUP = read<Setup[]>("./setup.json");
const said = (name: string): Body => { const e = LOG.find((x) => x.name === name); assert.ok(e, name); return e.body; };

test("the mock answers what the real handlers answered, request for request", () => {
  const { world, boards } = createBoardsDemo({ clock: manualClock() }), d = world.desktop(IDS.studio), b = boards.get(IDS.studio)!, from = { deviceId: d.device!.id, route: "lan" as const };
  b.boards.set("/shop", [{ id: BOARDS.shop, title: "Checkout ideas", updated: 0, session: BOARD_CHATS.maker, pages: said("a board").pages }]);
  b.bare.add(BOARD_CHATS.notes);
  // Their own: a digest, and when.
  const plain = (x: Body): Body => JSON.parse(JSON.stringify(x, (k, v) => (k === "hash" ? typeof v : k === "at" ? (v === 5 ? 5 : "now") : k === "updated" ? "then" : v))) as Body;
  let have = "", first = true;
  let written = 0;
  for (const e of LOG) {
    for (const w of SETUP.filter((x) => x.before === e.name)) { written++; if (w.html === null) delete b.files[w.write]; else b.write(w.write, w.html); }
    // show_design itself reads each page once, so the first versions are there before anybody looks.
    if (first) { first = false; for (const page of ["Basket", "Pay now", "Pay, now!"]) d.handle(from, "POST", "/node/api/chat/design", { session_id: BOARD_CHATS.maker, board: BOARDS.shop, page }); }
    d.setLevel(e.level);
    d.experimental = !/Experimental off/.test(e.name);
    const got = d.handle(from, e.method, e.path, e.sent.have ? { ...e.sent, have } : e.sent);
    if (e.name === "a page") have = (got.body as Body).hash;
    assert.deepEqual([e.name, got.status, plain(got.body as Body)], [e.name, e.status, plain(e.body)]);
  }
  assert.equal(written, SETUP.length);
});

test("the recording holds requests only, as they were asked, and what was set up stands beside it", () => {
  const keys = ["body", "level", "method", "name", "path", "sent", "status"], count = (of: string[]) => Object.fromEntries([...new Set(of)].sort().map((x) => [x, of.filter((y) => y === x).length]));
  for (const e of LOG) assert.deepEqual(Object.keys(e).sort(), keys, e.name);
  assert.equal(new Set(LOG.map((e) => e.name)).size, LOG.length);
  assert.deepEqual(count(LOG.map((e) => `${e.method} ${e.path}`)), { "POST /node/api/chat/design": 18, "POST /node/api/chat/design-boards": 7, "POST /node/api/chat/design-comments": 12, "POST /node/api/chat/design-version": 8 });
  assert.deepEqual(SETUP.map((x) => [x.before, x.write, x.html === null]), [
    ["the boards at run", "designs/basket.html", false], ["the boards at run", "designs/pay.html", false], ["the boards at run", "designs/gone.html", false], ["the boards at run", "designs/gone.html", true],
    ["the page after a change", "designs/basket.html", false]]);
});

test("the reader takes the real answers, and drops what doesn't fit", () => {
  const r = readOf(said("a board"))!;
  assert.deepEqual([r.page, r.html, r.board.maker, r.board.pages.at(-1)!.url], ["Basket", "<h1>basket one</h1>", BOARD_CHATS.maker, "http://localhost:5173/basket"]);
  assert.deepEqual(twinsOf(r.board, "Pay now"), { names: ["Pay, now!"], oneFile: false });
  assert.equal(readOf({ ...said("a board"), id: "../x" }), null);
  assert.equal(readOf({ ...said("a board"), comments: "many" }), null);
  assert.equal(readDesignEvent(designEvent("browser-ddddddd1", "Browser", ["Page"]))!.browser, true);
  assert.equal(readDesignEvent({ type: "design", board: "a/b" }), null);
  assert.deepEqual(readTaskDesigns(TASK_DESIGNS).map((t) => [t.chat === BOARD_CHATS.maker, t.away]), [[true, null], [false, null], [false, "Laptop"]]);
});

// ── The drawing ──────────────────────────────────────────────────────────────

const flat = (kids: Drawn[]): Drawn[] => kids.flatMap((k) => [k, ...(k.k === "box" ? flat(k.kids) : [])]);
const wordsOf = (kids: Drawn[]) => flat(kids).flatMap((k) => (k.k === "text" ? k.spans.map((s) => s.text) : [])).join(" ");
const SCREEN = { width: 390, height: 800, dark: false };
const file = (name: string): string => createBoardsDemo().boards.get(IDS.studio)!.files[name]!;

test("a page is drawn without any of its scripts, addresses or files", () => {
  const d = draw(file("designs/hostile.html"), SCREEN), all = JSON.stringify(d, (k, v) => (k === "el" ? undefined : v));
  assert.doesNotMatch(all, /evil|passwd|steal|secret|javascript|https?:|file:/);
  assert.match(wordsOf(d.kids), /Outside things.*Only this is.*text/s);
  assert.ok(d.notes.includes("scripts") && d.notes.includes("pictures"));
  // A picture is drawn only with the reader of its first bytes, and only from inside the page.
  const pay = file(".mystical/designs/checkout-ideas/payment.html"), as = (mime: string, side: number) => draw(pay, SCREEN, { head: () => ({ mime, width: side, height: side }) });
  assert.deepEqual(draw(pay, SCREEN).notes, ["pictures"]);
  assert.deepEqual(flat(as("image/png", 2).kids).flatMap((k) => (k.k === "picture" ? [k.uri] : [])), [`data:image/png;base64,${DOT}`]);
  assert.ok(as("image/svg+xml", 2).notes.includes("pictures"));
  assert.ok(as("image/png", 90_000).notes.includes("pictures"));
});

test("the drawing follows the page's styles, width and theme, and names elements as the desktop does", () => {
  const html = file("designs/basket.html"), light = draw(html, SCREEN), dark = draw(html, SCREEN, { theme: "dark" });
  assert.deepEqual([light.background, dark.background], ["rgba(251,250,247,1)", "rgba(22,24,28,1)"]);
  const rows = (width: number) => flat(draw(html, { ...SCREEN, width }).kids).filter((k) => k.k === "box" && k.style.flexGrow === 2).length;
  assert.deepEqual([rows(390), rows(1280)], [0, 1]);
  const pay = flat(light.kids).find((k) => k.k === "box" && k.control === "button")!;
  assert.deepEqual([pay.style.backgroundColor, pay.style.alignSelf], ["rgba(11,110,79,1)", "flex-start"]);
  assert.match(pathOf(flat(light.kids).find((k) => k.el.id === "lamp")!.el), /#lamp$/);
});

test("odd and huge pages end quickly and within their limits", () => {
  const t = performance.now();
  for (const html of ["", "<", "<!--", "<div ".repeat(50_000), "<div>".repeat(200_000), "<b><i>".repeat(30_000),
    `<style>${"a b c d>e{color:red}".repeat(50_000)}</style>${"<a><b><c><d><e>x".repeat(2000)}`,
    `<style>:root{${Array.from({ length: 200 }, (_, i) => `--v${i}:var(--v${i + 1}) var(--v${i + 1})`).join(";")}}p{color:var(--v0);width:${"calc(".repeat(5000)}</style><p>x`,
    `<p style="font-size:${"9".repeat(500)}px;padding:-1e999px;width:NaN">x`, "&#x110000;&#0;&bogus;".repeat(20_000)]) {
    const all = flat(draw(html, SCREEN).kids);
    assert.ok(all.length <= 6000);
    for (const k of all) for (const v of Object.values(k.style)) assert.ok(typeof v !== "number" || Number.isFinite(v));
  }
  assert.ok(performance.now() - t < 6000, `took ${performance.now() - t} ms`);
});

test("two megabytes cost a fixed amount of work, whatever is in them", () => {
  const MB2 = 2_000_000, fill = (one: string, most = MB2) => one.repeat(Math.floor(most / one.length)), many = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i)).join("");
  const pages: Record<string, string> = {
    "elements": fill("<p>x</p>"), "attributes": `<p ${fill("a=1 ")}>x`, "text": fill("word "), "one long tag": `<p title="${fill("x")}">x`, "open signs": fill("<"), "comments": fill("<!--"), "entities": fill("&amp;"),
    "rules on elements": `<style>${fill("p,b,i{color:red}", 390_000)}</style>${fill("<p><b><i>x</i></b></p>")}`,
    "steps of a selector": `<style>${fill("div div div div div p{color:red}", 390_000)}</style>${"<div>".repeat(150)}${fill("<p>x</p>")}`,
    "values that double": `<style>:root{${many(60, (i) => `--v${i}:var(--v${i + 1}) var(--v${i + 1});`)}}p{${fill("color:var(--v0);", 300_000)}}</style>${fill("<p>x</p>")}`,
    "values that double into nothing": `<style>:root{${many(60, (i) => `--v${i}:var(--no,var(--v${i + 1})) var(--no,var(--v${i + 1}));`)}}p{color:var(--v0)}</style>${fill("<p>x</p>")}`,
    "names on every element": `<style>:root{${many(1500, (i) => `--n${i}:1;`)}}p{--x:1}</style>${fill("<p>x</p>")}`,
    "one long value": `<style>p{width:${fill("calc(1px + ", 390_000)}}</style>${fill("<p>x</p>")}`,
    "grids": `<style>div{display:grid;grid-template-columns:repeat(99999,1fr)}</style>${fill("<div><p>x</p></div>")}`,
    "styles of its own": fill(`<p style="${"color:red;".repeat(50)}">x</p>`),
  };
  for (const [what, html] of Object.entries(pages)) {
    const t = performance.now(), d = draw(html, SCREEN), took = performance.now() - t;
    // One rule or value may carry it over the line, not more.
    assert.ok(d.work <= MAX_STEPS + MAX_LOOKS * 1.1, `${what}: ${d.work}`);
    assert.ok(took < 3000, `${what}: ${took} ms`);
    if (process.env.SHOW) console.log(`${what}: ${d.work} steps, ${Math.round(took)} ms, ${flat(d.kids).length} parts`);
  }
});

// ── The book ─────────────────────────────────────────────────────────────────

const val = <T>(r: BoardResult<T>): T => { assert.ok(r.ok, r.ok ? "" : JSON.stringify(r.problem)); return r.value; };
const why = (r: BoardResult<unknown>) => (r.ok ? "ok" : `${r.problem.kind}${"why" in r.problem ? ` ${r.problem.why}` : ""}`);
const EMPTY = { files: [], busy: null, doubt: null };
const FREE: SendGuard = { blocked: () => null, tray: () => EMPTY };
/** AsyncStorage's two, in memory. */
const disk = (text: string | null = null): UnsureStore & { text: string | null } => ({ text, async getItem(k) { assert.equal(k, UNSURE_KEY); return this.text; }, async setItem(_k, v) { this.text = v; } });
async function open(chat: string = BOARD_CHATS.maker, board: string = BOARDS.shop, more: Partial<BoardsOptions> = {}) {
  const clock = manualClock(), { world, boards } = createBoardsDemo({ clock, latencyMs: 0 }), sent = () => world.traffic.filter((r) => /\/(run|send|respond|steer)$/.test(r.path));
  let n = 0;
  addSendTargets(world);
  const gate = feedbackGate(world.link);
  const book: Boards = createBoards({ link: gate.link, gate, guard: FREE, keep: disk(), desktop: (nodeId) => createDesktopClient(gate.link, nodeId), newId: () => `phone-key-${++n}`, now: () => clock.now(), ...more });
  const desk: BoardDesk = book.open(IDS.studio, chat, board);
  await desk.refresh();
  const comment = async (text: string, page = "Basket"): Promise<Comment> => {
    const id = book.newId();
    val(await desk.save({ id, page, hash: null, at: { selector: "#lamp", about: 'div "Desk lamp"' }, text }));
    return desk.get().comments.find((c) => c.id === id)!;
  };
  return { clock, world, d: world.desktop(IDS.studio), mock: boards.get(IDS.studio)!, book, desk, sent, comment };
}
type Open = Awaited<ReturnType<typeof open>>;
const isPath = (end: string) => (r: LinkRequest) => r.path.endsWith(end);

test("boards of the project, versions, and pages that share them", async () => {
  const { book, desk, mock, world } = await open();
  await book.refresh(IDS.studio, BOARD_CHATS.other);
  assert.deepEqual(book.list(IDS.studio, BOARD_CHATS.other).boards!.map((b) => [b.id, b.makerTitle]), [[BOARDS.shop, "Design the checkout"], [BOARDS.odd, null]]);
  mock.nextBasket();
  await desk.refresh(true);
  assert.deepEqual([desk.get().now!.version, desk.get().now!.versions], [2, [1, 2]]);
  const held = desk.get().now!.html;
  await desk.refresh(true);
  assert.equal(desk.get().now!.html, held);
  assert.equal((world.traffic.at(-1)!.body as Body).have.length, 16);
  await desk.look(1);
  assert.match(desk.get().old!.html!, /€51\.50/);
  await desk.look(9);
  assert.deepEqual([desk.get().old, desk.get().problem!.kind], [null, "gone"]);
  // Two pages with one key: read when opened, never by the clock.
  await desk.goTo("Payment");
  const asked = world.traffic.length;
  await desk.refresh(true);
  assert.deepEqual([world.traffic.length, desk.get().twins], [asked, { names: ["Payment!"], oneFile: true }]);
  await desk.goTo("The running shop");
  assert.deepEqual([desk.get().now!.url, desk.get().now!.html], ["http://localhost:5173/basket", null]);
});

test("a comment is kept once, also when its reply is lost, and never over somebody else's words", async () => {
  const { desk, world, mock, comment } = await open(), rows = mock.rows("/shop", BOARDS.shop);
  const draft = { id: "p-1", page: "Basket", hash: desk.get().now!.hash, at: null, text: "Larger total" };
  world.lose("reply", isPath("design-comments"));
  assert.equal(why(await desk.save(draft)), "ok");
  world.lose("request", isPath("design-comments"));
  assert.equal(why(await desk.save({ ...draft, id: "p-2" })), "uncertain");
  assert.equal(why(await desk.save({ ...draft, id: "p-2" })), "ok");
  assert.deepEqual([mock.writes, desk.get().comments.length], [["put p-1", "put p-2"], 2]);
  // The page moved on under the draft.
  mock.nextBasket();
  assert.equal(why(await desk.save({ ...draft, id: "p-3" })), "not_done changed");
  const c = await comment("Mine"), row = rows.find((r) => r.id === c.id)!;
  row.text = "Changed at the desk";
  assert.deepEqual([why(await desk.save({ id: c.id, page: c.page, hash: null, at: null, text: "Over it", was: c })), why(await desk.drop(c))], ["not_done changed", "not_done changed"]);
  assert.equal(row.text, "Changed at the desk");
  // An edit keeps what this app doesn't know.
  rows.push({ id: "d1", kind: "draw", page: "Basket", text: "", x: 3, y: 4, status: "sent", selector: "", about: "", path: "", at: 5, points: [[1, 2]] });
  await desk.refresh();
  const drawn = desk.get().comments.find((x) => x.id === "d1")!;
  assert.equal(why(await desk.save({ id: "d1", page: "Basket", hash: null, at: null, text: "Here", was: drawn })), "ok");
  assert.deepEqual(rows.find((r) => r.id === "d1"), { ...drawn.raw, text: "Here", status: "open" });
});

test("feedback: reviewed, sent once as a new turn, then marked", async () => {
  const { desk, d, mock, comment, sent } = await open(BOARD_CHATS.other), c = await comment("Make it brighter");
  const r = val(await desk.review([c.id], "Two things"));
  assert.equal(sent().length, 0);
  assert.deepEqual([r.way.k, r.otherMaker, r.target.title, r.target.desktop, r.target.free, r.pages],
    ["turn", true, "Talk about the checkout", "Studio", false, [{ name: "Basket", version: 1, twins: [], sameFile: [] }]]);
  assert.equal(r.text, `Design feedback on "Checkout ideas" (board checkout-ideas). Edit the page files and I'll see it live.\nTwo things\n\nPage "Basket" (designs/basket.html, version 1 when this was sent):\n1. On div "Desk lamp" [#lamp]: Make it brighter\n\n(Feedback reference ${r.ref})`);
  const both = await Promise.all([desk.confirm(r), desk.confirm(r)]);
  assert.deepEqual(both.map(why), ["ok", "not_done busy"]);
  assert.deepEqual([desk.get().outcome, sent().length, d.turnsOf(BOARD_CHATS.other).at(-1)!.prompt, mock.writes.at(-1), desk.get().comments[0]!.marked],
    [{ k: "taken", how: "started", title: "Talk about the checkout", marks: "done", ran: null }, 1, r.text, `sent ${c.id}`, true]);
  assert.equal(why(await desk.confirm(r)), "not_done changed");
  assert.equal(sent().length, 1);
});

test("anything that changes during a review stops it, and says what", async () => {
  const cases: [string, (o: Open) => void][] = [
    ["a page", (o) => o.mock.nextBasket()],
    ["a comment", (o) => { o.mock.rows("/shop", BOARDS.shop)[0]!.text = "Something else"; }],
    ["what the chat is doing", (o) => { o.d.sendThere(BOARD_CHATS.maker, "long"); }],
    ["the board", (o) => { o.mock.boards.get("/shop")![0]!.title = "Another"; }],
    ["a page", (o) => { o.mock.boards.get("/shop")![0]!.pages[0]!.file = "designs/list.html"; }],
  ];
  for (const [what, change] of cases) {
    const o = await open(), c = await o.comment("Brighter"), r = val(await o.desk.review([c.id], ""));
    change(o);
    assert.equal(why(await o.desk.confirm(r)), "not_done changed", what);
    assert.ok(o.desk.get().review!.changed.includes(what), what);
    assert.equal(o.sent().length, 0);
    // The new review is one a person can confirm.
    assert.equal(why(await o.desk.confirm(o.desk.get().review!)), "ok", what);
    assert.equal(o.sent().length, 1);
  }
  const o = await open(), c = await o.comment("Brighter"), r = val(await o.desk.review([c.id], ""));
  const set = await createDesktopClient(o.world.link, IDS.studio).controls.choose(BOARD_CHATS.maker, { permissionMode: "bypassPermissions", confirmed: true });
  assert.ok(set.ok);
  assert.equal(why(await o.desk.confirm(r)), "not_done changed");
  assert.equal(o.desk.get().review!.target.free, true);
  // The one comment is gone: there is nothing to say.
  o.mock.comments.clear();
  assert.equal(why(await o.desk.confirm(o.desk.get().review!)), "not_done changed");
  assert.deepEqual([o.desk.get().review, o.sent().length], [null, 0]);
});

test("into a running turn, and as the answer to a waiting question", async () => {
  const a = await open(), c = await a.comment("Brighter");
  a.d.sendThere(BOARD_CHATS.maker, "long");
  const r = val(await a.desk.review([c.id], ""));
  assert.equal(r.way.k, "steer");
  assert.equal(val(await a.desk.confirm(r)).k, "taken");
  assert.deepEqual(a.sent().map((x) => x.path.split("/").at(-1)), ["steer"]);
  const b = await open(), q = await b.comment("Brighter");
  b.d.sendThere(BOARD_CHATS.maker, "question");
  b.clock.step(5000);
  const w = val(await b.desk.review([q.id], ""));
  assert.equal(w.way.k, "answer");
  // Somebody answers at the desk first.
  b.d.answerThere(BOARD_CHATS.maker, "allow");
  assert.equal(why(await b.desk.confirm(w)), "not_done changed");
  assert.deepEqual([b.sent().length, b.desk.get().review!.way.k], [0, "steer"]);
  const e = await open(), f = await e.comment("Brighter");
  e.d.sendThere(BOARD_CHATS.maker, "question");
  e.clock.step(5000);
  const last = val(await e.desk.review([f.id], ""));
  e.world.lose("reply", isPath("/respond"));
  assert.deepEqual([val(await e.desk.confirm(last)).k, e.sent().length], ["found", 1]);
});

test("a lost reply is looked up and never sent again by itself", async () => {
  for (const [script, end] of [["", "/send"], ["long", "/steer"]] as const) for (const lost of ["reply", "request"] as const) {
    const o = await open(), c = await o.comment("Brighter");
    if (script) o.d.sendThere(BOARD_CHATS.maker, script);
    const r = val(await o.desk.review([c.id], ""));
    o.world.lose(lost, isPath(end));
    let got = val(await o.desk.confirm(r));
    // A new turn counts once it has worked: one that was refused at the last moment is on record too.
    if (!script && lost === "reply") { assert.deepEqual([got.k, o.desk.get().comments[0]!.marked], ["unsure", false]); o.clock.step(60_000); await o.desk.check(); got = o.desk.get().outcome!; }
    assert.deepEqual([got.k, o.sent().length, o.desk.get().comments[0]!.marked], lost === "reply" ? ["found", 1, true] : ["unsure", 1, false], `${end} ${lost}`);
    if (lost === "reply") continue;
    await o.desk.check();
    assert.deepEqual([o.desk.get().outcome!.k, o.sent().length], ["unsure", 1]);
    // Still said when the board is opened anew, and sending again takes its own word.
    o.desk.close();
    const again = o.book.open(IDS.studio, BOARD_CHATS.maker, BOARDS.shop);
    assert.equal(again.get().outcome!.k, "unsure");
    await again.refresh();
    if (script) { // into the turn that ran: the same comment waits for a person's word, and that sends nothing. An edited one is another one.
      assert.equal(why(await again.review([c.id], "")), "not_done doubt");
      const other = val(await again.save({ id: "other", page: c.page, hash: again.get().now!.hash, at: null, text: "Darker" })) && again.get().comments.find((x) => x.text === "Darker")!;
      assert.equal(val(await again.review([other.id], "")).again, true); again.closeReview();
      again.dismiss(); assert.deepEqual([again.get().outcome, again.get().comments.some((x) => x.marked), o.sent().length], [null, false, 1]);
      const next = val(await again.review([c.id], "")); assert.equal(next.again, false); assert.equal(val(await again.confirm(next)).k, "taken"); assert.equal(o.sent().length, 2);
      continue;
    }
    const second = val(await again.review([c.id], ""));
    assert.deepEqual([second.again, why(await again.confirm(second))], [true, "not_done changed"]);
    assert.equal(o.sent().length, 1);
    assert.equal(val(await again.confirm(second, { again: true })).k, "taken");
    assert.equal(o.sent().length, 2);
  }
});

test("the desktop asks whether it belongs in the chat: nothing started, and a word of its own sends it", async () => {
  const o = await open(), c = await o.comment("Brighter"), real = o.d.handle.bind(o.d);
  // The mock holds a prompt that begins with "held", and this one begins with the board.
  o.d.handle = (from, m, p, b) => (p.endsWith("/api/send") && !(b as Body).force ? { status: 200, body: { suggest_new: true, reason: "Another subject.", suggested_title: "x" } } : real(from, m, p, b));
  const r = val(await o.desk.review([c.id], ""));
  assert.equal(why(await o.desk.confirm(r)), "not_done changed");
  const held = o.desk.get().review!;
  assert.deepEqual([held.held, why(await o.desk.confirm(held))], ["Another subject.", "not_done changed"]);
  assert.equal(val(await o.desk.confirm(held, { force: true })).k, "taken");
  assert.equal(o.d.turnsOf(BOARD_CHATS.maker).at(-1)!.prompt, r.text);
});

test("lost access, another machine, unpairing and leaving: nothing stays and nothing is sent", async () => {
  const cases: [string, string, (o: Open) => void][] = [
    ["level", "access", (o) => o.d.setLevel("work")], ["Experimental", "unavailable off", (o) => { o.d.experimental = false; }],
    ["unpaired there", "refused unpaired", (o) => o.d.removeDevice()], ["another machine", "wrong_machine", (o) => { o.world.impostors.add(IDS.studio); }]];
  for (const [what, want, change] of cases) {
    const o = await open(), c = await o.comment("Brighter"), r = val(await o.desk.review([c.id], ""));
    await o.book.refresh(IDS.studio, BOARD_CHATS.maker);
    change(o);
    assert.equal(why(await o.desk.confirm(r)), want, what);
    const v = o.desk.get();
    assert.deepEqual([v.board, v.now, v.comments, v.review, o.book.list(IDS.studio, BOARD_CHATS.maker).boards, o.sent().length], [null, null, [], null, null, 0], what);
  }
  const silent = await open();
  silent.world.down.add("lan").add("tailscale");
  await silent.desk.refresh();
  assert.deepEqual([silent.desk.get().board!.title, silent.desk.get().fresh, silent.desk.get().problem!.kind], ["Checkout ideas", false, "unreachable"]);
  // The app leaves the front, or the pairing ends, between the tap and the message.
  for (const leave of [(b: Boards) => b.suspend(), (b: Boards) => b.forget(IDS.studio), (b: Boards) => b.saw(IDS.studio, "run")]) {
    const o = await open(), c = await o.comment("Brighter"), r = val(await o.desk.review([c.id], "")), going = o.desk.confirm(r);
    leave(o.book);
    assert.equal(why(await going), "not_done left");
    assert.deepEqual([o.desk.get().review, o.sent().length], [null, 0]);
  }
  // An answer that was on its way when the pairing ended writes nothing back.
  const late = await open(), going = late.desk.refresh();
  late.book.forget(null);
  await going;
  assert.equal(late.desk.get().board, null);
});

test("each kind of comment reads as the desktop writes it", () => {
  const board = { id: "a", title: "T", updated: 0, maker: null, pages: [{ name: "P", direction: "", file: "p.html", url: null }] };
  const c = (more: Partial<Comment>): Comment => ({ id: "x", kind: "comment", page: "P", text: "", marked: false, selector: "", about: "", path: "", x: 0, y: 0, at: 0, styles: {}, changes: [], raw: {}, ...more });
  assert.match(feedbackText(board, [c({ kind: "tweak", about: "p", changes: [{ prop: "color", from: "", to: "red" }] }), c({ kind: "draw", x: 4, y: 5 }), c({ text: "All of it" })], "", new Map(), "ref-0001"),
    /1\. Apply these exact values to p: color: unset → red\n2\. I drew around at 4,5 .*\n3\. On the whole page: All of it\n\n\(Feedback reference ref-0001\)$/);
});

// ── Which message arrived, and which comments were in it ─────────────────────

/** Between this phone and a desktop: `f` may answer itself, or do something before or after the real answer. */
const between = (o: Open, f: (path: string, body: Body, real: () => { status: number; body: object }) => { status: number; body: object }) => {
  const real = o.d.handle.bind(o.d);
  o.d.handle = (from, m, p, b) => f(p, b as Body, () => real(from, m, p, b) as { status: number; body: object }) as ReturnType<typeof real>;
};
const turn = (o: Open, prompt: string, sent_by: string | null) => { const id = o.d.sendThere(BOARD_CHATS.maker, prompt); assert.ok(id); (o.d.turnsOf(BOARD_CHATS.maker).at(-1) as Body).sent_by = sent_by; };

test("what the real desktop keeps of a message: its words, and who said them only when it wasn't a phone", () => {
  const all = JSON.parse(readFileSync(new URL("./sends.json", import.meta.url), "utf8")) as Body[], chat = all.at(-1)!, W = "Same words\n(Feedback reference ref-0001)";
  assert.deepEqual(all.slice(0, -1).map((x) => x.status), [200, 409, 200, 200, 404, 200]);
  // The chat was at bypassPermissions. The turn that named its mode ran in that one, and the chat kept its own.
  assert.deepEqual([chat.turns.map((t: Body) => [t.prompt, t.sent_by, t.permission_mode]), chat["the chat's own mode"]], [[[W, null, "acceptEdits"], [W, "dashboard", "bypassPermissions"]], "bypassPermissions"]);
  assert.deepEqual(chat.steers, [{ text: "Same words", sent_by: "(not there)" }, { text: "Same words", sent_by: "dashboard" }]);
});

test("the same words from another sender, or of an older turn, are not this message", async () => {
  const cases: [string, (o: Open, text: string, ref: string) => void, "found" | "unsure"][] = [
    ["nothing there", () => {}, "unsure"],
    ["the dashboard's, to the letter", (o, text) => turn(o, text, "dashboard"), "unsure"],
    ["another phone's, with the reference of its own", (o, text, ref) => turn(o, text.replace(ref, "ref-other"), null), "unsure"],
    ["the same without its reference", (o, text) => turn(o, text.split("\n\n(Feedback")[0]!, null), "unsure"],
    ["a follow-up that names it", (o, text) => turn(o, `What came of this?\n${text}\nThanks`, null), "unsure"],
    ["this one", (o, text) => turn(o, text, null), "found"]];
  for (const [what, put, want] of cases) {
    const o = await open(), c = await o.comment("Brighter"), r = val(await o.desk.review([c.id], ""));
    let text = "";
    between(o, (p, b, real) => { if (!p.endsWith("/api/send")) return real(); text = b.prompt; put(o, text, r.ref); return { status: 502, body: { error: "no answer" } }; });
    assert.equal(val(await o.desk.confirm(r)).k, "unsure", what); o.clock.step(60_000); await o.desk.check();
    assert.deepEqual([text === r.text, o.desk.get().outcome!.k, o.sent().length, o.desk.get().comments[0]!.marked, o.mock.writes.some((w) => w.startsWith("sent"))], [true, want, 1, want === "found", want === "found"], what);
    await o.desk.check();
    assert.equal(o.sent().length, 1, what);
  }
  // An older turn: the same review made again says the same, but for its reference.
  const o = await open(), c = await o.comment("Brighter"), one = val(await o.desk.review([c.id], ""));
  assert.equal(val(await o.desk.confirm(one)).k, "taken");
  o.clock.step(60_000);
  await o.desk.refresh();
  const two = val(await o.desk.review([c.id], ""));
  assert.deepEqual([one.ref === two.ref, two.text.replace(two.ref, one.ref) === one.text], [false, true]);
  o.world.lose("request", isPath("/send"));
  assert.equal(val(await o.desk.confirm(two)).k, "unsure");
});

test("a word of the desktop about another chat, a mode that isn't the reviewed one, and files in the composer", async () => {
  const o = await open(), c = await o.comment("Brighter"), r = val(await o.desk.review([c.id], ""));
  between(o, (p, _b, real) => { const got = real(); return p.endsWith("/api/send") ? { ...got, body: { ...got.body, session_id: BOARD_CHATS.other } } : got; });
  assert.deepEqual([val(await o.desk.confirm(r)).k, o.mock.writes.some((w) => w.startsWith("sent")), o.sent().length], ["unsure", false, 1], "an answer about another chat says nothing of this one");
  const m = await open(), n = await m.comment("Brighter"), s = val(await m.desk.review([n.id], ""));
  between(m, (p, _b, real) => { const got = real(); if (p.endsWith("/api/send")) (m.d.turnsOf(BOARD_CHATS.maker).at(-1) as Body).permission_mode = "bypassPermissions"; return got; });
  assert.equal((val(await m.desk.confirm(s)) as Body).ran, "bypassPermissions");
  let files: readonly unknown[] = [];
  const f = await open(undefined, undefined, { guard: { ...FREE, tray: () => ({ ...EMPTY, files }) } }), g = await f.comment("Brighter"), q = val(await f.desk.review([g.id], ""));
  files = ["a"];
  assert.deepEqual([why(await f.desk.confirm(q)), why(await f.desk.review([g.id], "")), f.sent().length], ["not_done files", "not_done files", 0]);
});

test("the folder or the branch moves, or the folder is gone: nothing is sent", async () => {
  for (const [more, want] of [[{ branch: "other" }, "changed"], [{ cwd: "/elsewhere" }, "changed"], [{ missing: true }, "folder"]] as const) {
    const o = await open(), c = await o.comment("Brighter"), r = val(await o.desk.review([c.id], ""));
    between(o, (p, _b, real) => { const got = real(), b = got.body as Body; return /\/api\/sessions(\?|$)/.test(p) ? { ...got, body: { ...b, sessions: b.sessions.map((x: Body) => (x.id === BOARD_CHATS.maker ? { ...x, ...more } : x)) } } : got; });
    assert.deepEqual([why(await o.desk.confirm(r)), o.sent().length], [`not_done ${want}`, 0]);
    if (want === "changed") assert.deepEqual(o.desk.get().review!.changed, ["the folder or branch it works in"]);
  }
});

test("only the comments that were sent, as they were sent, are marked", async () => {
  const run = async (at: "sent" | "marking", change: (rows: Body[], id: string) => void) => {
    const o = await open(), c = await o.comment("Brighter"), rows = o.mock.rows("/shop", BOARDS.shop), r = val(await o.desk.review([c.id], ""));
    between(o, (p, b, real) => {
      if (at === "marking" && p.endsWith("design-comments") && b.sent) change(rows, c.id);
      const got = real();
      if (at === "sent" && p.endsWith("/api/send")) change(rows, c.id);
      return got;
    });
    const got = val(await o.desk.confirm(r)) as Body;
    return [got.k, got.marks, rows.map((x) => x.status).join(" "), o.sent().length];
  };
  const extra = (id: string): Body => ({ id, kind: "comment", page: "Basket", text: "Added at the desk", x: 0, y: 0, status: "open", selector: "", about: "", path: "", at: 9 });
  assert.deepEqual(await run("sent", (rows) => { rows.push(extra("d-new")); }), ["taken", "done", "sent open", 1], "one added after the review");
  assert.deepEqual(await run("sent", (rows) => { rows[0]!.text = "Darker"; }), ["taken", "some", "open", 1], "edited after the review");
  assert.deepEqual(await run("sent", (rows) => { rows[0]!.points = [[1, 2]]; }), ["taken", "some", "open", 1], "changed in a part this app doesn't show");
  assert.deepEqual(await run("sent", (rows, id) => { rows.push(extra(id)); }), ["taken", "some", "open open", 1], "another under the same id");
  assert.deepEqual(await run("sent", (rows, id) => { rows.splice(0, 1, extra(id)); }), ["taken", "some", "open", 1], "another in its place");
  // The route takes no expected words. This one can't be kept out, so it is said.
  assert.deepEqual(await run("marking", (rows) => { rows[0]!.text = "Darker"; }), ["taken", "swept", "sent", 1], "edited while the mark was on its way");
  for (const lost of ["reply", "request"] as const) {
    const o = await open(), c = await o.comment("Brighter"), r = val(await o.desk.review([c.id], ""));
    o.world.lose(lost, isPath("design-comments"));
    assert.deepEqual([(val(await o.desk.confirm(r)) as Body).marks, o.sent().length], ["failed", 1], `the mark's ${lost} was lost`);
  }
  const gone = await open(), a = await gone.comment("One"), b = await gone.comment("Two");
  gone.mock.rows("/shop", BOARDS.shop).pop();
  assert.equal(why(await gone.desk.review([a.id, b.id], "")), "not_done changed", "a chosen one is gone");
});

test("another board or page never stands in for the one that was shown", async () => {
  const o = await open(), pages = o.mock.boards.get("/shop")![0]!.pages;
  const c = await o.comment("Brighter", "Payment"), r = val(await o.desk.review([c.id], ""));
  assert.deepEqual(r.pages, [{ name: "Payment", version: null, twins: ["Payment!"], sameFile: ["Payment!"] }]);
  assert.match(r.text, /Page "Payment" \(\.mystical\/designs\/checkout-ideas\/payment\.html\):/);
  await o.desk.goTo("Payment");
  pages.splice(1, 1);
  await o.desk.refresh();
  assert.deepEqual([o.desk.get().gonePage, o.desk.get().page === "Payment"], ["Payment", false]);
  assert.deepEqual([why(await o.desk.confirm(r)), o.sent().length], ["not_done changed", 0]);
  // An answer about another page than the one asked for is no answer.
  const x = await open();
  between(x, (p, b, real) => { const got = real(); return p.endsWith("chat/design") && b.page ? { ...got, body: { ...got.body, page: "Payment" } } : got; });
  await x.desk.goTo("The running shop");
  assert.deepEqual([x.desk.get().now, x.desk.get().problem !== null], [null, true]);
  // Another chat makes a board of the same name: it is the same board there, and the review stops.
  const y = await open(), d = await y.comment("Brighter"), s = val(await y.desk.review([d.id], ""));
  y.mock.boards.get("/shop")![0]!.session = BOARD_CHATS.other;
  assert.deepEqual([why(await y.desk.confirm(s)), y.desk.get().review!.changed, y.desk.get().review!.otherMaker, y.sent().length], ["not_done changed", ["the board"], true, 0]);
});

const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((go) => setTimeout(go, 0)); };
const anew = (o: Open, keep: UnsureStore) => { const gate = feedbackGate(o.world.link); return createBoards({ link: gate.link, gate, guard: FREE, keep, desktop: (id) => createDesktopClient(gate.link, id), now: () => o.clock.now() }); };

test("the warning outlives the app, and holds nothing of the feedback", async () => {
  for (const lost of ["reply", "request"] as const) {
    const keep = disk(), o = await open(undefined, undefined, { keep }), c = await o.comment("Private words"), r = val(await o.desk.review([c.id], "A private note"));
    let atSend: string | null = null, dead = true;
    between(o, (p, _b, real) => { if (dead && p.endsWith("/api/send")) { atSend = keep.text; if (lost === "reply") real(); return { status: 502, body: { error: "x" } }; } return dead && atSend && /\/api\/sessions\//.test(p) ? { status: 502, body: { error: "x" } } : real(); });
    assert.equal(val(await o.desk.confirm(r)).k, "unsure");
    const row = { nodeId: IDS.studio, chatId: BOARD_CHATS.maker, at: o.clock.now(), ref: r.ref }, note = JSON.stringify({ v: 1, rows: [row] });
    assert.deepEqual([atSend, keep.text], [note, note]);
    // The app was killed. A new one, and the desktop answers again.
    dead = false;
    const next = anew(o, keep), desk = next.open(IDS.studio, BOARD_CHATS.maker, BOARDS.odd);
    await settle();
    assert.deepEqual(desk.get().outcome, { k: "unsure", title: "", at: row.at });
    assert.deepEqual([why(await desk.review([], "Again")), desk.get().outcome!.k], ["not_done doubt", "unsure"]); // nothing here says what was in it
    o.clock.step(60_000);
    await desk.check();
    await settle();
    if (lost === "reply") assert.deepEqual([desk.get().outcome, JSON.parse(keep.text!).rows, o.sent().length, o.desk.get().comments[0]!.marked], [{ k: "found", title: "", marks: "unknown" }, [], 1, false]);
    else {
      assert.deepEqual([desk.get().outcome!.k, keep.text], ["unsure", note]);
      desk.dismiss();
      await settle();
      assert.deepEqual([desk.get().outcome, JSON.parse(keep.text!).rows], [null, []]);
    }
  }
});

test("feedback for a running turn that nobody can vouch for outlives lost access as a warning alone, for its own chat, until a person looked", async () => {
  const o = await open(), c = await o.comment("Brighter"); o.d.sendThere(BOARD_CHATS.maker, "long");
  const r = val(await o.desk.review([c.id], "")); o.world.lose("request", isPath("/steer")); assert.equal(val(await o.desk.confirm(r)).k, "unsure");
  o.book.saw(IDS.studio, "run"); await o.desk.refresh();
  assert.deepEqual([o.desk.get().outcome!.k, why(await o.desk.review([c.id], "")), why(await o.desk.review([], "Other words")), o.sent().length], ["unsure", "not_done doubt", "not_done doubt", 1]);
  const beside = o.book.open(IDS.studio, BOARD_CHATS.other, BOARDS.shop); await beside.refresh(); assert.notEqual(why(await beside.review([], "Hello") as never), "not_done doubt");
  o.desk.dismiss(); assert.deepEqual([o.desk.get().outcome, o.sent().length], [null, 1]); assert.equal(val(await o.desk.review([c.id], "")).again, false);
});

test("a first use sends, and a note that can't be read stops everything and says so", async () => {
  const first = await open(), c1 = await first.comment("Brighter");
  assert.equal(val(await first.desk.confirm(val(await first.desk.review([c1.id], "")))).k, "taken");
  const good = { nodeId: IDS.studio, chatId: BOARD_CHATS.maker, at: 1, ref: "ref-00000001" };
  const bad: [string, UnsureStore & { text?: string | null }][] = [
    ["a failed read", { getItem: async () => { throw new Error("locked"); }, setItem: async () => {} }],
    ["no answer at all", { getItem: async () => undefined as unknown as null, setItem: async () => {} }],
    ["half a file", disk('{"v":1,"rows":[')], ["the word null", disk("null")], ["another version", disk('{"v":2,"rows":[]}')],
    ["one odd row among good ones", disk(JSON.stringify({ v: 1, rows: [good, { ...good, chatId: 5 }] }))]];
  for (const [what, keep] of bad) {
    const was = keep.text, o = await open(undefined, undefined, { keep }), c = await o.comment("Brighter");
    await settle();
    assert.deepEqual([o.desk.get().outcome, why(await o.desk.review([c.id], "")), o.sent().length, keep.text], [{ k: "unread" }, "not_done store", 0, was], what);
  }
  // The read works again when a person looks: its rows are there, and nothing was written over them.
  let fails = true;
  const back = disk(JSON.stringify({ v: 1, rows: [good] })), text = back.text, o = await open(undefined, undefined, { keep: { getItem: async (k) => { if (fails) throw new Error("locked"); return back.getItem(k); }, setItem: (k, v) => back.setItem(k, v) } });
  await settle();
  fails = false;
  o.desk.dismiss();
  await settle();
  assert.deepEqual([o.desk.get().outcome!.k, back.text], ["unsure", text]);
  // Broken for good: only that word begins a new note.
  const half = disk("{"), p = await open(undefined, undefined, { keep: half });
  p.desk.dismiss();
  await settle();
  assert.deepEqual([p.desk.get().outcome, half.text], [null, '{"v":1,"rows":[]}']);
  // What can't be stored, or isn't there when read back, isn't sent.
  for (const keep of [{ getItem: async () => null, setItem: async () => { throw new Error("full"); } }, { getItem: async () => null, setItem: async () => {} }]) {
    const f = await open(undefined, undefined, { keep }), c = await f.comment("Brighter"), r = val(await f.desk.review([c.id], ""));
    assert.deepEqual([why(await f.desk.confirm(r)), f.sent().length], ["not_done store", 0]);
  }
});

test("an unpaired desktop's notes go, and no late write brings them back", async () => {
  const at = (nodeId: string, ref: string) => ({ nodeId, chatId: BOARD_CHATS.maker, at: 1, ref }), nodes = (d: { text: string | null }) => JSON.parse(d.text!).rows.map((x: Body) => x.nodeId);
  const kept = disk(JSON.stringify({ v: 1, rows: [at(IDS.studio, "ref-00000001"), at(IDS.laptop, "ref-00000002")] }));
  anew(await open(), kept).forget(IDS.studio);       // while they are still being read
  await settle();
  assert.deepEqual(nodes(kept), [IDS.laptop]);
  // Unpaired while the note is being written, before the message leaves; and while the message is out.
  for (const when of ["writing", "sending"]) {
    const keep = disk(), write = keep.setItem.bind(keep);
    let go = () => {}, waits = when === "writing";
    keep.setItem = async (k, v) => { if (waits) { waits = false; await new Promise<void>((r) => { go = r; }); } await write(k, v); };
    const o = await open(undefined, undefined, { keep }), c = await o.comment("Brighter"), r = val(await o.desk.review([c.id], ""));
    if (when === "sending") between(o, (p, _b, real) => { if (!p.endsWith("/api/send")) return real(); o.book.forget(IDS.studio); return { status: 502, body: { error: "x" } }; });
    const going = o.desk.confirm(r);
    if (when === "writing") { await settle(); o.book.forget(IDS.studio); go(); }
    await going;
    await settle();
    assert.deepEqual([nodes(keep), o.sent().length], [[], when === "writing" ? 0 : 1], when);
  }
  const lost = disk("{"), all = anew(await open(), lost);
  all.forget(null);
  await settle();
  assert.equal(lost.text, '{"v":1,"rows":[]}');
});

/** A stand-in for #62's controls: `blocked` and the trays, as a person or a hold may change them at any time. */
const fakeControls = () => { const s = { blocked: null as unknown, tray: EMPTY as unknown }; return { s, guard: { blocked: () => { if (s.blocked === "throw") throw new Error("not ready"); return s.blocked as string | null; }, tray: () => s.tray as ReturnType<SendGuard["tray"]> } }; };
const REFUSE: [string, Partial<{ blocked: unknown; tray: unknown }>, string][] = [
  ["held", { blocked: "Another change there isn't over yet." }, "held"], ["a hold it can't tell", { blocked: undefined }, "guard"], ["a hold that throws", { blocked: "throw" }, "guard"], ["a promise", { blocked: Promise.resolve(null) }, "guard"],
  ["a file", { tray: { ...EMPTY, files: [{}] } }, "files"], ["files on their way", { tray: { ...EMPTY, busy: "send" } }, "files"], ["files that may have arrived", { tray: { ...EMPTY, doubt: "words" } }, "files"],
  ["no tray", { tray: undefined }, "guard"], ["half a tray", { tray: { files: [] } }, "guard"]];

test("every way out is guarded: at the review, after its reads, after the note, and as the message leaves", async () => {
  for (const [way, script, end] of [["turn", "", "/send"], ["steer", "long", "/steer"], ["answer", "question", "/respond"]] as const) for (const [what, state, want] of REFUSE) for (const when of ["review", "reads", "note", "wire"]) {
    const f = fakeControls(), keep = disk(), write = keep.setItem.bind(keep), turn_ = () => Object.assign(f.s, state);
    let armed = false, calls = 0;
    keep.setItem = async (k, v) => { await write(k, v); if (armed && when === "note") turn_(); };
    const clock = manualClock();
    const { world, boards } = createBoardsDemo({ clock, latencyMs: 0 }), gate = (addSendTargets(world), feedbackGate(world.link)), d = world.desktop(IDS.studio);
    // As #62's link that keeps chats in their folders: it reads once more before the message goes on.
    const slow = { ...gate.link, request: async (q: LinkRequest) => { if (armed && q.path.endsWith("/chat/design") && when === "reads") turn_(); if (q.path.endsWith(end)) { calls++; await settle(); if (when === "wire") turn_(); } return gate.link.request(q); } };
    const book = createBoards({ link: slow, gate, guard: f.guard, keep, desktop: (id) => createDesktopClient(slow, id), now: () => clock.now() }), desk = book.open(IDS.studio, BOARD_CHATS.maker, BOARDS.shop);
    if (script) { d.sendThere(BOARD_CHATS.maker, script); clock.step(5000); }
    const had = d.turnsOf(BOARD_CHATS.maker).length, name = `${way}, ${what}, ${when}`;
    if (when === "review") { turn_(); assert.equal(why(await desk.review([], "Note")), `not_done ${want}`, name); }
    else {
      const r = val(await desk.review([], "Note"));
      assert.equal(r.way.k, way, name);
      armed = true;
      assert.equal(why(await desk.confirm(r)), `not_done ${want}`, name);
      // Stopped means stopped: no other route is tried, no warning stays, and the same review sends nothing later.
      Object.assign(f.s, { blocked: null, tray: EMPTY });
      assert.equal(why(await desk.confirm(r)).startsWith("not_done"), true, name);
    }
    await settle();
    assert.deepEqual([world.traffic.filter((q) => /\/(run|send|steer|respond|enqueue)$/.test(q.path)).length, calls, d.turnsOf(BOARD_CHATS.maker).length, desk.get().outcome, JSON.parse(keep.text ?? '{"rows":[]}').rows], [0, when === "wire" ? 1 : 0, had, null, []], name);
    assert.ok(boards);
  }
});

test("the gate lets one message through once, as it was reviewed, and leaves all others alone", async () => {
  const out: Body[] = [], gate = feedbackGate({ request: async (q) => { out.push(q as Body); return { status: 200, body: {} }; } });
  const text = "Words\n\n(Feedback reference ref-0001)", base = { session_id: "c", prompt: text, pick_once: true, permission_mode: "default", target: { v: 1, stamp: "s" }, only_if: { v: 1, turn: "t", at: "a", runs: "r" } };
  const hand = (more: Body = {}) => { const slip = { nodeId: "n", chatId: "c", ref: "ref-0001", text, way: { k: "turn", mode: "default", target: { v: 1, stamp: "s" }, onlyIf: { v: 1, turn: "t", at: "a", runs: "r" } }, may: () => null, used: false, off: null, ...more } as Parameters<typeof gate.hand>[0]; gate.hand(slip); return slip; };
  const post = async (path: string, body: Body, nodeId = "n") => (await gate.link.request({ nodeId, method: "POST", path: `/node/api/${path}`, body })).status;
  for (const [what, path, body, node] of [["a file", "send", { ...base, images: ["data:"] }], ["another chat", "send", { ...base, session_id: "d" }], ["another desktop", "send", base, "m"], ["other words", "send", { ...base, prompt: `More\n${text}` }],
    ["a profile", "send", { ...base, profile_id: "p" }], ["a mode of its own", "send", { ...base, permission_mode: "bypassPermissions" }], ["without pick_once", "send", { ...base, pick_once: undefined }], ["another folder", "send", { ...base, cwd: "/g" }], ["another place", "send", { ...base, target: { v: 1, stamp: "t" } }], ["another turn", "send", { ...base, only_if: { ...base.only_if, turn: "u" } }], ["nothing it depends on", "send", { ...base, only_if: undefined }], ["no mode", "send", { ...base, permission_mode: undefined }], ["no place", "run", { ...base, target: undefined }], ["the route no place holds", "run", base],
    ["another route", "run/aaaaaaaa/steer", { text }], ["the queue", "queue/enqueue", { session_id: "c", text }]] as [string, string, Body, string?][]) {
    hand();
    assert.deepEqual([await post(path, body, node), out.length], [410, 0], what);
  }
  const slip = hand();
  assert.deepEqual([await post("send", base), await post("send", base), slip.used, out.length, out[0]!.body.permission_mode], [200, 410, true, 1, "default"]);
  hand({ way: { k: "answer", jobId: "j", requestId: "q" } });
  assert.deepEqual([await post("run/j/respond", { request_id: "other", answers: [{ notes: text }] }), await post("run/j/respond", { request_id: "q", answers: [{ notes: text }] })], [410, 200]);
  // Answers, denials and messages of the app's own, with files too, go as they came.
  out.length = 0;
  const own: [string, Body][] = [["run", { session_id: "c", prompt: "Mine", images: ["data:"] }], ["run/j/respond", { request_id: "q", behavior: "deny", message: "No" }], ["run/j/respond", { request_id: "q", answers: [{ labels: ["Yes"] }], images: ["data:"] }], ["run/j/steer", { text: "Mine" }], ["queue/enqueue", { text: "Mine" }], ["run", { prompt: "An old one\n(Feedback reference ref-9999)" }]];
  for (const [path, body] of own) assert.equal(await post(path, body), 200);
  assert.deepEqual(out.map((q) => q.body), own.map(([, b]) => b));
});

test("no message runs in a mode nobody reviewed", async () => {
  // The reviewed mode goes along, for this turn alone. The desktop refuses it when the chat is in another by then (sendPlace.check.ts, P27).
  const o = await open(), c = await o.comment("Brighter"), r = val(await o.desk.review([c.id], ""));
  let mode = "";
  between(o, (p, b, real) => { if (p.endsWith("/api/send")) mode = `${b.permission_mode} ${b.pick_once}`; return real(); });
  assert.deepEqual([(val(await o.desk.confirm(r)) as Body).ran, mode], [null, `${r.target.mode} true`]);
  // Not known: the running turn began in another one or in Plan, or the desktop names none.
  const turnIn = (mode: string | undefined, chat = "auto") => async () => {
    const x = await open();
    x.d.sendThere(BOARD_CHATS.maker, "long");
    between(x, (p, _b, real) => { const got = real(), b = got.body as Body; return /\/api\/sessions\/[^/]+$/.test(p) && b.turns ? { ...got, body: { ...b, turns: b.turns.map((t: Body) => ({ ...t, permission_mode: mode })) } } : p.endsWith("session/settings") ? { ...got, body: { ...b, permission_mode: chat } } : got; });
    return x;
  };
  for (const [what, make] of [["began in another", turnIn("bypassPermissions")], ["says nothing", turnIn(undefined)], ["Plan", turnIn("plan", "plan")]] as const) {
    const x = await make();
    assert.deepEqual([why(await x.desk.review([], "Note")), x.sent().length], ["not_done mode", 0], what);
  }
  const none = await open();
  between(none, (p, _b, real) => { const got = real(); return p.endsWith("session/settings") ? { ...got, body: { ...got.body, permission_mode: null } } : got; });
  assert.equal(why(await none.desk.review([], "Note")), "not_done mode");
  // The login: compared up to the last read, and said to be unknown where the desktop doesn't name it.
  const a = await open(), s = val(await a.desk.review([], "Note"));
  assert.equal(s.target.account, "");
  const list = (account: string | undefined) => between(a, (p, _b, real) => { const got = real(), b = got.body as Body; return /\/api\/sessions(\?|$)/.test(p) ? { ...got, body: { ...b, sessions: b.sessions.map((x: Body) => ({ ...x, account })) } } : got; });
  list("work");
  assert.deepEqual([why(await a.desk.confirm(s)), a.desk.get().review!.changed, a.sent().length], ["not_done changed", ["the agent, account, profile, model or permission mode"], 0]);
});

test("a client that doesn't go through the gate sends nothing", async () => {
  const { world } = createBoardsDemo({ clock: manualClock(), latencyMs: 0 }), gate = feedbackGate(world.link);
  const book = createBoards({ link: gate.link, gate, guard: FREE, keep: disk(), desktop: (id) => createDesktopClient(world.link, id) }), desk = book.open(IDS.studio, BOARD_CHATS.maker, BOARDS.shop);
  assert.equal(why(await desk.review([], "Note")), "not_done guard");
});
