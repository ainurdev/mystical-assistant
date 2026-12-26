/**
 * node --test contract/designBoards/critique.check.ts
 *
 * critique.json is the independent side: the real route, its memory and its job answered it, with the thread,
 * the browser and the model left out (real_answers.py). It also says how many runs had been started by then.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createBoards, critiqueAge, critiqueConfirm, critiqueFacts, critiqueLine, critiqueOf, critiqueOpen, critiqueTitle, CRITIQUE_NOTES, CRITIQUE_SENDING, feedbackGate, NO_LOOK, sayBoardProblem,
  type BoardDesk, type BoardResult, type Boards, type SendGuard } from "../../shared/designBoards/index.ts";
import { createDesktopClient, type LinkRequest } from "../../shared/node/index.ts";
import { IDS, manualClock } from "../mock/index.ts";
import { BOARD_CHATS, BOARDS, createBoardsDemo, CRITIQUE } from "./mock.ts";

type Body = Record<string, any>;
interface Entry { name: string; level: "run" | "work" | "admin"; path: string; sent: Body; status: number; body: Body; before: string | null; runs: number }
const LOG = JSON.parse(readFileSync(new URL("./critique.json", import.meta.url), "utf8")) as Entry[];
const SAID = { verdict: "Calm, but the total is hard to find.", fixes: [{ severity: "P1", heuristic: "Visibility of system status", where: "The total", fix: "Set it larger." }] };

test("the mock answers a critique as the real route did, and starts a run where that did", () => {
  const { world, boards } = createBoardsDemo({ clock: manualClock() }), d = world.desktop(IDS.studio), b = boards.get(IDS.studio)!, from = { deviceId: d.device!.id, route: "lan" as const };
  const plain = (x: Body): Body => JSON.parse(JSON.stringify(x, (k, v) => (k === "at" ? "then" : v))) as Body;
  const AT: Record<string, () => void> = { "finish": () => b.finish(SAID), "fail": () => b.finish({ failed: "The critic didn't give a usable answer." }), "restart": () => b.restart(), "change the page": () => b.nextBasket(),
    "critic off": () => { b.critic = false; }, "critic on": () => { b.critic = true; }, "Experimental off": () => { d.experimental = false; }, "Experimental on": () => { d.experimental = true; } };
  b.bare.add(BOARD_CHATS.notes);
  for (const e of LOG) {
    if (e.before) AT[e.before]!();
    d.setLevel(e.level);
    const got = d.handle(from, "POST", e.path, e.sent);
    assert.deepEqual([e.name, got.status, plain(got.body as Body), b.runs.length], [e.name, e.status, plain(e.body), e.runs]);
  }
});

test("what the desktop really does: only looking starts a run when nothing is kept, and an old answer stays after the page changed", () => {
  const at = (name: string) => { const i = LOG.findIndex((e) => e.name === name); assert.ok(i > 0, name); return { ...LOG[i]!, started: LOG[i]!.runs - LOG[i - 1]!.runs, answer: LOG[i]!.status === 200 ? critiqueOf(LOG[i]!.body) : null }; };
  for (const name of ["the first look starts one", "a look after a restart starts another", "a page that isn't there starts one"]) assert.deepEqual([at(name).sent.fresh, at(name).started, at(name).answer], [false, 1, { k: "running", began: true }], name);
  for (const name of ["a look while it runs", "a new one while it runs"]) assert.deepEqual([at(name).started, at(name).answer], [0, { k: "running", began: false }], name);
  const done = at("a look when it is done"), old = at("a look after the page changed gives the old one");
  assert.deepEqual([done.answer!.k, old.started, old.body], ["done", 0, done.body]);
  assert.deepEqual([at("the critic is off").answer!.k, at("the critic is off").started, at("a look after it failed").answer!.k], ["off", 0, "failed"]);
});

test("an answer is a few short lines of text, whatever is in it", () => {
  const many = critiqueOf({ state: "done", at: 5, verdict: "v".repeat(9000), facts: "SECRET FACTS", fixes: [3, null, { severity: "p1", where: "a‮\nb", fix: "f".repeat(9000), prompt: "SECRET" }, { severity: "P9", fix: { a: 1 }, where: "x" }, ...Array.from({ length: 50 }, () => ({ fix: "more" }))] })!;
  assert.ok(many.k === "done" && many.problems.length <= 8 && many.verdict.length <= 600);
  assert.deepEqual([many.problems[0]!.severity, many.problems[0]!.where, many.problems[0]!.fix.length, many.problems[1]], ["P1", "a b", 600, { severity: "", heuristic: "", where: "x", fix: "" }]);
  assert.doesNotMatch(JSON.stringify(many), /SECRET/);
  for (const odd of [{}, { state: "done" }, { state: "done", fixes: "x" }, { state: "soon" }]) assert.equal(critiqueOf(odd), null);
  assert.match(critiqueLine({ k: "done", verdict: "", problems: [], at: 5, asked: null, again: false }, "Studio"), /doesn't prove/);
});

// ── The steps ────────────────────────────────────────────────────────────────

const val = <T>(r: BoardResult<T>): T => { assert.ok(r.ok, r.ok ? "" : JSON.stringify(r.problem)); return r.value; };
const why = (r: BoardResult<unknown>) => (r.ok ? "ok" : `${r.problem.kind}${"why" in r.problem ? ` ${r.problem.why}` : ""}`);
const isCritique = (r: LinkRequest) => r.path.endsWith("/design-critique");
async function open(more: { guard?: SendGuard; chat?: string } = {}) {
  const clock = manualClock(), { world, boards } = createBoardsDemo({ clock, latencyMs: 0 }), gate = feedbackGate(world.link), chat = more.chat ?? BOARD_CHATS.maker;
  let n = 0;
  const book: Boards = createBoards({ link: gate.link, gate, guard: more.guard ?? { blocked: () => null, tray: () => ({ files: [], busy: null, doubt: null }) }, keep: { getItem: async () => null, setItem: async () => {} },
    desktop: (id) => createDesktopClient(gate.link, id), newId: () => `phone-key-${++n}`, now: () => clock.now() });
  const desk: BoardDesk = book.open(IDS.studio, chat, BOARDS.shop);
  await desk.refresh();
  return { clock, world, d: world.desktop(IDS.studio), mock: boards.get(IDS.studio)!, book, desk, asked: () => world.traffic.filter(isCritique) };
}
type Open = Awaited<ReturnType<typeof open>>;
const between = (o: Open, f: (path: string, real: () => { status: number; body: object }) => { status: number; body: object }) => {
  const real = o.d.handle.bind(o.d);
  o.d.handle = (from, m, p, b) => f(p, () => real(from, m, p, b) as { status: number; body: object }) as ReturnType<typeof real>;
};
const go = async (o: Open) => val(await o.desk.confirmCritique(val(await o.desk.reviewCritique())));

test("opening, waiting, looking again, coming back and reviewing ask for nothing", async () => {
  const o = await open();
  for (let i = 0; i < 20; i++) { o.clock.step(5000); await o.desk.refresh(true); }
  await o.desk.refresh(); await o.desk.goTo("Payment"); await o.desk.goTo("Basket"); await o.book.refresh(IDS.studio, BOARD_CHATS.maker);
  val(await o.desk.reviewCritique());
  o.book.suspend(); await o.desk.refresh();
  val(await o.desk.reviewCritique());
  o.desk.closeCritique();
  assert.deepEqual([o.asked().length, o.mock.runs.length, o.desk.get().critique, o.desk.get().critic], [0, 0, null, null]);
  // Also not while one runs, or after it is done.
  await go(o);
  for (let i = 0; i < 100; i++) { o.clock.step(5000); await o.desk.refresh(true); }
  o.mock.finish(); o.book.suspend(); await o.desk.refresh();
  assert.deepEqual([o.asked().length, o.desk.get().critique!.k], [1, "running"]);
});

test("each request is reviewed, goes out once, and says what it may cost", async () => {
  const o = await open(), r = val(await o.desk.reviewCritique()), words = JSON.stringify([critiqueFacts(r), CRITIQUE_NOTES]);
  assert.deepEqual([r.desktop, r.chat, r.project, r.board, r.page, r.version, r.kind], ["Studio", "Design the checkout", "/shop", "Checkout ideas", "Basket", 1, "first"]);
  for (const part of [/Studio/, /Basket, version 1/, /Claude Sonnet/, /50,000 tokens/, /default Claude login/, /goes to the model/, /scripts run/, /can be old/, /can't be stopped/]) assert.match(words, part);
  const twice = await Promise.all([o.desk.confirmCritique(r), o.desk.confirmCritique(r)]);
  assert.deepEqual(twice.map(why), ["ok", "not_done busy"]);
  assert.equal(why(await o.desk.confirmCritique(r)), "not_done changed");
  assert.deepEqual(o.asked().map((q) => q.body), [{ session_id: BOARD_CHATS.maker, board: BOARDS.shop, page: "Basket", fresh: false }]);
  assert.match(critiqueLine(o.desk.get().critique, "Studio"), /started a run/);
  // Still going, and then done. Both times a person asked, and no further run began.
  const look = val(await o.desk.reviewCritique());
  assert.deepEqual([look.kind, critiqueConfirm[look.kind]], ["read", "Look again, may start a paid run"]);
  assert.match(JSON.stringify(critiqueFacts(look)), /restarted there, the answer is gone, and this starts and uses another paid run/);
  val(await o.desk.confirmCritique(look));
  assert.match(critiqueLine(o.desk.get().critique, "Studio"), /still going/);
  o.mock.finish();
  await go(o);
  const c = o.desk.get().critique!, now = o.desk.get().now;
  assert.ok(c.k === "done" && c.problems.length === 2);
  assert.match(critiqueAge(c, now)!, /doesn't say which version.*was at version 1\. It reads the same now/);
  assert.equal(o.mock.runs.length, 1);
  o.mock.nextBasket(); await o.desk.refresh();
  assert.match(critiqueAge(o.desk.get().critique, o.desk.get().now)!, /It is another one now/);
  assert.equal(val(await o.desk.reviewCritique()).kind, "new");
  val(await o.desk.confirmCritique(o.desk.get().critic!));
  assert.deepEqual([o.asked().at(-1)!.body, o.mock.runs.length], [{ session_id: BOARD_CHATS.maker, board: BOARDS.shop, page: "Basket", fresh: true }, 2]);
  // It is shown, and goes nowhere else: no comment, no message, no other page.
  assert.deepEqual([o.desk.get().comments, o.mock.writes, o.world.traffic.filter((q) => /\/(run|steer|respond|enqueue|design-comments)$/.test(q.path)).length], [[], [], 0]);
  await o.desk.goTo("Payment");
  assert.equal(o.desk.get().critique, null);
});

test("an answer that was there before isn't called this phone's, and a restart is said to have cost another run", async () => {
  const o = await open(), at = { deviceId: o.d.device!.id, route: "lan" as const };
  o.d.handle(at, "POST", "/node/api/chat/design-critique", { session_id: BOARD_CHATS.maker, board: BOARDS.shop, page: "Basket", fresh: false });
  o.mock.finish(CRITIQUE); o.mock.nextBasket();
  await o.desk.refresh();
  await go(o);
  const c = o.desk.get().critique!;
  assert.ok(c.k === "done" && c.asked === null && o.mock.runs.length === 1);
  assert.doesNotMatch(critiqueAge(c, o.desk.get().now)!, /this phone asked/);
  const n = await open();
  await go(n);
  n.mock.restart();
  assert.equal(val(await n.desk.reviewCritique()).kind, "read");
  val(await n.desk.confirmCritique(n.desk.get().critic!));
  assert.match(critiqueLine(n.desk.get().critique, "Studio"), /no longer had the earlier answer, so it started another run/);
  n.mock.critic = false; n.mock.restart();
  await go(n);
  assert.match(critiqueLine(n.desk.get().critique, "Studio"), /^Nothing ran on Studio\. The design critic is off/);
  assert.match(NO_LOOK, /starts a paid run when the desktop has no answer/);
});

test("every review names the payer, the model's input, old answers and restarts, and every last button the cost", async () => {
  const all = (r: Parameters<typeof critiqueFacts>[0]) => JSON.stringify([critiqueFacts(r), CRITIQUE_NOTES]), seen: string[] = [];
  const must = (r: Parameters<typeof critiqueFacts>[0]) => {
    seen.push(r.kind);
    for (const part of [/Studio's default Claude login, not this chat's own/, /can't check which login or key that is, or whether it changed/, /API key/, /goes to the model too/, /answer can be old/, /restart of Mystical.*starts another paid run/, /reply to this phone was lost, or this app was restarted/, /can't be stopped/]) assert.match(all(r), part, r.kind);
    assert.match(critiqueConfirm[r.kind], /paid run/);
    assert.match(critiqueTitle[r.kind], /paid run/);
    assert.match(critiqueOpen[r.kind], /^Review before/);
  };
  const o = await open();
  // The desktop may name a login for the chat. It is compared, never shown as the one that pays.
  between(o, (p, real) => { const got = real(), b = got.body as Body; return b.sessions ? { ...got, body: { ...b, sessions: b.sessions.map((x: Body) => ({ ...x, account: "INVENTED login" })) } } : got; });
  must(val(await o.desk.reviewCritique()));
  assert.doesNotMatch(JSON.stringify([o.desk.get(), all(o.desk.get().critic!)]), /INVENTED/);
  val(await o.desk.confirmCritique(o.desk.get().critic!)); must(val(await o.desk.reviewCritique()));
  o.mock.finish(); val(await o.desk.confirmCritique(o.desk.get().critic!)); must(val(await o.desk.reviewCritique()));
  // After a lost reply, and in an app that was started again and remembers nothing.
  o.world.lose("reply", isCritique); val(await o.desk.confirmCritique(o.desk.get().critic!));
  o.desk.closeCritique(true); must(val(await o.desk.reviewCritique()));
  o.book.forget(null); await o.desk.refresh(); must(val(await o.desk.reviewCritique()));
  assert.deepEqual([seen, o.asked().length], [["first", "read", "new", "first", "first"], 3]);
  assert.ok(!o.world.traffic.some((q) => /\/accounts/.test(q.path)));      // it answers with whole addresses and can save a setting
  // The screen gives these words to Button, whose label is both what is seen and what is spoken.
  const src = (f: string) => readFileSync(new URL(`../../mobile/src/${f}`, import.meta.url), "utf8"), screen = src("designBoards/Critique.tsx"), button = src("sidebar/parts.tsx").split("export function Button(")[1]!.split("\n}\n")[0]!;
  assert.match(screen, /<Button label=\{sending \? CRITIQUE_SENDING : critiqueConfirm\[r\.kind\]\} primary disabled=\{v\.busy !== null\} onPress=\{\(\) => void ask\(\)\}/);
  assert.match(CRITIQUE_SENDING, /asking/);
  assert.equal(screen.split("confirmCritique(").length, 2);
  assert.ok(button.includes("<Tap label={label}") && button.includes(">{label}</Txt>"));
});

test("a page that isn't clearly one page of a file is never asked about", async () => {
  const o = await open();
  for (const [page, says] of [["Payment", /similar name/], ["The running shop", /at an address/]] as const) {
    await o.desk.goTo(page);
    const r = await o.desk.reviewCritique();
    assert.ok(!r.ok && why(r) === "not_done critique");
    assert.match(sayBoardProblem(r.problem, "Studio"), says);
  }
  await o.desk.goTo("Basket");
  delete o.mock.files["designs/basket.html"];
  assert.equal(why(await o.desk.reviewCritique()), "not_done critique");
  assert.equal(o.asked().length, 0);
});

test("anything that changes between the review and the press asks nothing", async () => {
  const row = (o: Open, more: Body) => between(o, (p, real) => { const got = real(), b = got.body as Body; return /\/api\/sessions(\?|$)/.test(p) ? { ...got, body: { ...b, sessions: b.sessions.map((x: Body) => (x.id === BOARD_CHATS.maker ? { ...x, ...more } : x)) } } : got; });
  const cases: [string, string, (o: Open) => void, string[]?][] = [
    ["the page", "not_done changed", (o) => o.mock.nextBasket(), ["the page"]],
    ["the board", "not_done changed", (o) => { o.mock.boards.get("/shop")![0]!.title = "Other ideas"; }, ["the board"]],
    ["the login", "not_done changed", (o) => row(o, { account: "work" }), ["the chat, its project or its own login"]],
    ["the page left the board", "desktop", (o) => { o.mock.boards.get("/shop")![0]!.pages.shift(); }],
    ["another machine runs it", "not_done critique", (o) => row(o, { node: '{"id":"x"}' })],
    ["level", "access", (o) => o.d.setLevel("work")], ["Experimental", "unavailable off", (o) => { o.d.experimental = false; }],
    ["unpaired there", "refused unpaired", (o) => o.d.removeDevice()], ["another desktop", "wrong_machine", (o) => { o.world.impostors.add(IDS.studio); }],
    ["the app left the front", "not_done changed", (o) => o.book.suspend()], ["the pairing ended", "not_done changed", (o) => o.book.forget(IDS.studio)], ["Back", "not_done changed", (o) => o.desk.closeCritique()]];
  for (const [what, want, change, changed] of cases) {
    const o = await open(), r = val(await o.desk.reviewCritique());
    change(o);
    const got = why(await o.desk.confirmCritique(r));
    if (what !== "the page left the board") assert.equal(got, want, what); else assert.notEqual(got, "ok", what);
    assert.deepEqual([o.asked().length, o.mock.runs.length], [0, 0], what);
    if (changed) assert.deepEqual(o.desk.get().critic!.changed, changed, what);
  }
  // In the middle of the confirm.
  for (const leave of [(o: Open) => o.book.suspend(), (o: Open) => o.book.forget(null), (o: Open) => o.book.saw(IDS.studio, "run"), (o: Open) => o.desk.closeCritique(), (o: Open) => o.desk.close()]) {
    const o = await open(), going = o.desk.confirmCritique(val(await o.desk.reviewCritique()));
    leave(o);
    assert.equal(why(await going), "not_done left");
    assert.equal(o.asked().length, 0);
  }
});

test("a hold stops it, a guard that can't answer stops it, and files in the composer don't", async () => {
  let held: any = null, files: unknown[] = [];
  const o = await open({ guard: { blocked: () => held, tray: () => ({ files, busy: null, doubt: null }) } }), r = val(await o.desk.reviewCritique());
  held = "This chat is moving.";
  const no = await o.desk.confirmCritique(r);
  assert.ok(!no.ok && sayBoardProblem(no.problem, "Studio") === "This chat is moving.");
  held = undefined;
  assert.equal(why(await o.desk.confirmCritique(r)), "not_done critique");
  assert.equal(o.asked().length, 0);
  held = null; files = ["a"];
  val(await o.desk.confirmCritique(r));
  assert.equal(o.asked().length, 1);
});

test("a lost reply is never repeated, and going on takes a word and a new review", async () => {
  for (const [lost, runs] of [["reply", 1], ["request", 0]] as const) {
    const o = await open(), r = val(await o.desk.reviewCritique());
    o.world.lose(lost, isCritique);
    val(await o.desk.confirmCritique(r));
    assert.deepEqual([o.desk.get().critique, o.asked().length, o.mock.runs.length], [{ k: "unsure" }, 1, runs]);
    assert.match(critiqueLine(o.desk.get().critique, "Studio"), /may have started.*could start another/);
    for (let i = 0; i < 20; i++) { o.clock.step(5000); await o.desk.refresh(true); }
    assert.equal(why(await o.desk.reviewCritique()), "not_done critique");
    o.desk.closeCritique();                       // leaving isn't that word
    o.desk.close();
    const back = o.book.open(IDS.studio, BOARD_CHATS.maker, BOARDS.shop);
    await back.refresh();
    assert.deepEqual([back.get().critique, o.asked().length], [{ k: "unsure" }, 1]);
    back.closeCritique(true);
    assert.deepEqual([back.get().critique, o.asked().length], [null, 1]);
    const again = val(await back.reviewCritique());
    assert.equal(again.kind, "first");            // never `fresh`: a run that did start is the answer
    val(await back.confirmCritique(again));
    assert.deepEqual([o.asked().length, o.mock.runs.length], [2, 1]);
  }
  // An answer that can't be read is a lost one. A clear no puts back what was known.
  const o = await open(), r = val(await o.desk.reviewCritique());
  between(o, (p, real) => (p.endsWith("/design-critique") ? { status: 200, body: { state: "soon" } } : real()));
  val(await o.desk.confirmCritique(r));
  assert.equal(o.desk.get().critique!.k, "unsure");
  const n = await open(), s = val(await n.desk.reviewCritique());
  between(n, (p, real) => (p.endsWith("/design-critique") ? { status: 400, body: { error: "No such board." } } : real()));
  assert.deepEqual([why(await n.desk.confirmCritique(s)), n.desk.get().critique], ["invalid", null]);
});

test("a reply that comes late goes to its own page, or nowhere once the pairing ended", async () => {
  const start = async () => {
    const o = await open(), r = val(await o.desk.reviewCritique());
    let let_ = () => {}, left = () => {};
    const gate = new Promise<void>((f) => { let_ = f; }), out = new Promise<void>((f) => { left = f; }), real = o.world.link.request.bind(o.world.link);
    o.world.link.request = async (q) => { const got = await real(q); if (isCritique(q)) { left(); await gate; } return got; };
    const going = o.desk.confirmCritique(r);
    await out;
    assert.equal(o.desk.get().critique!.k, "asking");
    return { ...o, let_, going };
  };
  const a = await start();
  a.desk.close();
  const back = a.book.open(IDS.studio, BOARD_CHATS.maker, BOARDS.shop);
  await back.refresh();
  assert.equal(why(await back.reviewCritique()), "not_done busy");
  a.let_(); await a.going;
  assert.deepEqual([back.get().critique!.k, a.asked().length], ["running", 1]);
  const other = a.book.open(IDS.studio, BOARD_CHATS.other, BOARDS.shop);
  await other.refresh();
  assert.equal(other.get().critique, null);
  const b = await start();
  b.book.forget(IDS.studio);
  b.let_(); await b.going;
  await b.desk.refresh();
  assert.deepEqual([b.desk.get().critique, b.asked().length], [null, 1]);
});

test("a job's chat goes by its job in the review, never by its prompt", async () => {
  const o = await open();
  between(o, (p, real) => { const got = real(), b = got.body as Body, as = (x: Body) => (x.id === BOARD_CHATS.maker ? { ...x, title: "INVENTED prompt words", origin: "rivendell" } : x); return b.sessions ? { ...got, body: { ...b, sessions: b.sessions.map(as) } } : b.session ? { ...got, body: { ...b, session: as(b.session) } } : got; });
  val(await o.desk.reviewCritique());
  assert.doesNotMatch(JSON.stringify([o.desk.get(), critiqueFacts(o.desk.get().critic!)]), /INVENTED/);
});
