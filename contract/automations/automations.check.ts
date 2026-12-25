/**
 * node --test contract/automations/automations.check.ts
 *
 * answers.json is the independent side: real_answers.py got it from the real handlers. The client
 * is played against it and the mock is held to it. The rest is behaviour, by an id each (A01…)
 * for the report. No schedule, notification or agent of any kind runs in here.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import {
  AUTO_ROUTES, blank, createAutomationsClient, createDesk, epochOf, fromAuto, fromParsed, groupOf, followWords, lostRun, measure, momentWords, parseWords, rebase, review, sayProblem, startsAtOnce, stateWords, zoneName, zoneWords,
  type Ask, type Auto, type AutomationsClient, type AutoResult, type Draft, type MayQueue, type Plan, type Wait,
} from "../../shared/automations/index.ts";
import type { LinkRequest, NodeLink } from "../../shared/node/index.ts";
import { createDemoWorld, IDS, manualClock } from "../mock/index.ts";
import { addAutomations, createAutomationsDemo } from "./mock.ts";

interface Said { name: string; level: string; method: "GET" | "POST"; path: string; sent?: any; status: number; body: Record<string, any> }
const { answers } = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[] };
const said = (name: string): Said => { const a = answers.find((x) => x.name === name); assert.ok(a, `no answer recorded for "${name}"`); return a; };

const val = <T>(r: AutoResult<T>): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const kind = (r: { ok: boolean; problem?: { kind: string } }) => (r.ok ? "ok" : r.problem!.kind);
const YES = { confirmed: true } as const, A = "a".repeat(32), DAY = 86400;
const LOOK = "a00000000001", PUSH = "a00000000002", STOCK = "a00000000003", WIND = "a00000000004", LIST = "a00000000005";

function demo(o: Parameters<typeof createAutomationsDemo>[0] = {}) {
  const clock = manualClock(), { world, automations } = createAutomationsDemo({ clock, latencyMs: 0, ...o });
  const at = (id: string) => {
    const c = createAutomationsClient(world.link, id), there = automations.get(id)!;
    return { c, there, desk: world.desktop(id), seen: async (row: string): Promise<Auto> => val(await c.open()).listing.automations.find((a) => a.id === row)! };
  };
  /** What was sent that changes something: a preview doesn't. */
  const writes = () => world.traffic.filter((r) => r.method === "POST" && !r.path.endsWith("/preview")).map((r) => r.path.replace("/node/api/", ""));
  return { world, clock, writes, studio: at(IDS.studio), laptop: at(IDS.laptop) };
}
const plan = async (c: AutomationsClient, ask: Ask): Promise<Plan> => val(await c.prepare(ask));
const waitOf = async (c: AutomationsClient, chat: string): Promise<Wait> => val(await c.waits()).find((w) => w.chatId === chat)!;
const NEW: Draft = { ...blank("/shop"), name: "Evening look", prompt: "Say what changed today.", mode: "plan", start: "18:00" };

// ── Against the desktop's own answers ────────────────────────────────────────

test("A01 the client reads what the real desktop answers: list, clock, folder and what a save did", async () => {
  const asked: LinkRequest[] = [];
  const link = (list: string, save = "changes"): NodeLink => ({ async request(r) {
    asked.push(r);
    if (r.path === "/node/info") return { status: 200, body: { id: A, name: "Real", level: "admin" } };
    const sub = r.path.replace("/node/api/", ""), body = r.body as any;
    const a = sub === "automations" ? said(list) : sub === "projects" ? said("the projects") : sub.startsWith("git/worktrees") ? said("the checkouts")
      : sub === "automations/preview" ? answers.find((x) => x.path.endsWith("/preview") && x.status === 200 && JSON.stringify(x.sent.trigger) === JSON.stringify(body.trigger)) ?? said("the next times")
        : sub === "automations/save" ? said(save) : undefined;
    return { status: a?.status ?? 500, body: a?.body ?? { error: `not recorded: ${sub}` } };
  } });
  const c = createAutomationsClient(link("removing it again"), A), board = val(await c.open());
  assert.deepEqual(board.zone, { offset: 60, shifting: false }, "measured, against a desktop whose zone was Europe/Amsterdam");
  const row = board.listing.automations[0]!;
  const p = await plan(c, { do: "save", base: row, draft: { ...fromAuto(row), prompt: "Look at the shop, twice" } });
  assert.deepEqual(p.place, { kind: "main", path: "/home/you/work/shop", branch: "main" });
  assert.deepEqual(p.post.body, said("changes").sent, "the same body as the one the real handler took");
  const done = val(await c.commit(p, YES));
  assert.deepEqual([done.row!.prompt, done.notes], ["Look at the shop, twice", []]);
  assert.equal(asked.filter((r) => r.path.endsWith("/save")).length, 1);

  // The real desktop makes a new, running one when the one being edited is gone.
  const late = createAutomationsClient(link("removing it again", "changes to one that is gone"), A);
  const got = val(await late.commit(await plan(late, { do: "save", base: row, draft: { ...fromAuto(row), name: "Back again" } }), YES));
  assert.match(got.notes[0]!, /made a new one from your text\. That one is on/);
});

test("A02 every route needs the level the client says, and Experimental off is its own answer", async () => {
  for (const r of AUTO_ROUTES.filter((x) => x.level === "admin")) {
    const of = answers.filter((a) => a.method === r.method && a.path.replace("/node/api/", "").replace(/^sessions\/[^/]+\/wait$/, "sessions/<id>/wait") === r.path);
    for (const level of ["run", "work"]) assert.ok(of.some((a) => a.level === level && a.status === 403), `${r.method} ${r.path} at ${level}`);
    assert.ok(of.some((a) => a.level === "admin" && a.status === 200), `${r.method} ${r.path} at admin`);
  }
  const { studio, world } = demo();
  studio.desk.experimental = false;
  const got = await studio.c.open();
  assert.equal(kind(got), "off");
  assert.equal((await world.link.request({ nodeId: IDS.studio, method: "GET", path: "/node/api/automations" })).status, said("the list with Experimental off").status);
});

test("A03 the mock answers as the real one: the same status, words and fields for the same questions", async () => {
  const clock = manualClock(), world = createDemoWorld({ clock, latencyMs: 0 }), there = addAutomations(world, {}, clock).get(IDS.studio)!;
  const ids = new Map<string, string>(), skip = /^(a second run beside a lost one|removing it again|.*(goes on|chat is busy|its worktree|clocks'? change|where it runs).*)$/;
  const fields = (x: unknown) => Object.keys(x as object).filter((k) => !["error", "broken"].includes(k)).sort();
  let held = 0;
  for (const a of answers.filter((x) => x.level === "admin" && /\/automations(\/|$)/.test(x.path) && !/parse|script$|test$|Experimental/.test(x.path + x.name) && !skip.test(x.name))) {
    if (a.name === "a run nobody follows") there.forgetRuns();
    const real = a.sent?.id as string | undefined, sent = real ? { ...a.sent, id: ids.get(real) ?? real } : a.sent;
    const got = await world.link.request({ nodeId: IDS.studio, method: a.method, path: a.path, ...(a.sent ? { body: sent } : {}) }), b = got.body as Record<string, any>;
    assert.equal(got.status, a.status, `${a.name}: ${JSON.stringify(b).slice(0, 200)}`);
    if (a.status !== 200) { assert.equal(b.error, a.body.error, a.name); continue; }
    assert.deepEqual(fields(b), fields(a.body), a.name);
    if (a.path.endsWith("/preview")) assert.deepEqual(b.next, a.body.next, a.name);
    if (a.body.automation) {
      ids.set(a.body.automation.id, b.automation.id);
      for (const k of ["name", "prompt", "mode", "chat", "enabled", "trigger"]) assert.deepEqual(b.automation[k], a.body.automation[k], `${a.name}: ${k}`);
    }
    held++;
  }
  assert.ok(held >= 15, `${held} answers compared`);
});

// ── Which desktop, and who may ───────────────────────────────────────────────

test("A04 one name, project and id on two desktops stay apart, in the plan, its words and drafts", async () => {
  const { studio, laptop, writes, world } = demo({ everywhere: true });
  const [a, b] = [await studio.seen(LOOK), await laptop.seen(LOOK)];
  assert.deepEqual([a.name, a.project, a.id], [b.name, b.project, b.id]);
  const p = await plan(studio.c, { do: "run", seen: a });
  assert.equal(kind(await laptop.c.commit(p, YES)), "invalid", "a plan for Studio does nothing on Laptop");
  assert.deepEqual(writes(), []);
  const words = review(p, "Studio");
  assert.match(words.facts[0]!.value, /^Studio \(5d10aa\)$/); assert.equal(words.button, "Run it now on Studio");
  // Two desktops can call themselves the same. The mark is the id's.
  assert.notEqual(review({ ...p, nodeId: IDS.laptop }, "Studio").facts[0]!.value, words.facts[0]!.value);
  val(await studio.c.commit(p, YES));
  assert.deepEqual([studio.there.started.length, laptop.there.started.length], [1, 0]);
  assert.ok(world.traffic.filter((r) => r.path.endsWith("/run")).every((r) => r.nodeId === IDS.studio));
  const desk = createDesk();
  desk.putDraft(IDS.studio, LOOK, { draft: { ...fromAuto(a), name: "Mine" }, base: a, text: "", notes: [] });
  assert.equal(desk.draft(IDS.laptop, LOOK), null);
  // And within one desktop the plan counts the others of that name.
  val(await studio.c.commit(await plan(studio.c, { do: "create", draft: { ...NEW, name: "Morning look" }, on: false }), YES));
  assert.match(review(await plan(studio.c, { do: "pause", seen: a }), "Studio").cares.join(" "), /1 other automation on Studio has the same name/);
});

test("A05 with less than full access nothing past the desktop's name is asked, also when it is taken away midway", async () => {
  const { studio, laptop, world, writes } = demo();
  assert.equal(kind(await laptop.c.open()), "access");
  assert.deepEqual(world.traffic.map((r) => r.path), ["/node/info"]);
  const p = await plan(studio.c, { do: "run", seen: await studio.seen(LOOK) });
  studio.desk.setLevel("work");
  const got = await studio.c.commit(p, YES);
  assert.equal(kind(got), "access");
  assert.match(got.ok ? "" : sayProblem(got.problem, "Studio"), /need full access to Studio/);
  assert.deepEqual([writes(), studio.there.started], [[], []]);
});

// ── Time ─────────────────────────────────────────────────────────────────────

test("A06 times are the desktop's: measured, named by offset, and said beside the phone's own", async () => {
  const { studio, laptop } = demo({ everywhere: true });
  const [s, l] = [val(await studio.c.open()), val(await laptop.c.open())];
  assert.deepEqual([s.zone, l.zone], [{ offset: 60, shifting: false }, { offset: -300, shifting: false }]);
  const words = zoneWords("Laptop", l.listing.now, l.zone, 60);
  assert.match(words, /Laptop's own clock, UTC-5: 04:00 there now\. This phone is on UTC\+1\./);
  const next = (x: typeof s) => x.listing.automations.find((a) => a.id === LOOK)!;
  assert.equal(stateWords(next(l), l.listing.now, l.zone), "Next 09:00, in 5 h");
  assert.match(stateWords(next(s), s.listing.now, s.zone), /^Next Mon 09:00/, "Studio's 09:00 went by on a Friday, and it keeps weekdays");
  assert.equal(zoneName(210), "UTC+3:30");
  assert.equal(epochOf("2026-02-30T09:00", { offset: 0, shifting: false }), null);
  // The clocks go forward between the two measures: 60 now, 120 in nine days.
  const NOW = s.listing.now, moved = await measure(NOW, async (t) => {
    if (t.kind === "once") { const at = epochOf(t.at, { offset: 0, shifting: false })!; return at - (at > NOW + 5 * DAY ? 120 : 60) * 60; }
    return Math.floor((NOW + 3600) / 60) * 60;
  });
  assert.deepEqual(moved, { offset: 60, shifting: true });
  assert.match(zoneWords("Studio", NOW, moved, null), /Its clocks change within days/);
  assert.match(zoneWords("Studio", NOW, null, 60), /couldn't be read/);
});

test("A07 a new time that would start a run at once says so, and a time gone by isn't sent", async () => {
  const { studio, writes } = demo();
  const row = await studio.seen(LOOK), d = fromAuto(row);        // 10:00 there; its last run was at 22:00
  const early = await plan(studio.c, { do: "save", base: row, draft: { ...d, start: "09:30" } });
  assert.equal(early.atOnce, true);
  const w = review(early, "Studio");
  assert.match(w.cares[0]!, /Saving starts a run within seconds/); assert.match(w.button, /let it run/);
  assert.equal((await plan(studio.c, { do: "save", base: row, draft: { ...d, start: "11:00" } })).atOnce, false);
  assert.equal((await plan(studio.c, { do: "save", base: row, draft: { ...d, prompt: "Other words." } })).atOnce, false, "same times, nothing to make up");
  assert.equal(startsAtOnce({ kind: "daily", count: 1, start: "09:30", end: "09:30" }, {}, 0, null), "unknown");
  assert.equal(kind(await studio.c.prepare({ do: "create", draft: { ...NEW, kind: "once", at: "2026-12-25T09:59" }, on: true })), "invalid");
  assert.equal(kind(await studio.c.prepare({ do: "create", draft: { ...NEW, kind: "once", at: "2026-12-25T10:01" }, on: true })), "ok", "by the desktop's clock, not the phone's");
  assert.deepEqual(writes(), []);
});

test("A08 what looked safe when it was read and would start a run by the time of the yes isn't sent", async () => {
  const { studio, clock, writes } = demo();
  const row = await studio.seen(LOOK), p = await plan(studio.c, { do: "save", base: row, draft: { ...fromAuto(row), start: "10:05" } });
  assert.equal(p.atOnce, false);
  clock.step(10 * 60_000);
  assert.equal(kind(await studio.c.commit(p, YES)), "changed");
  assert.deepEqual(writes(), []);
});

// ── The folder ───────────────────────────────────────────────────────────────

test("A09 a worktree that is gone never becomes the main checkout from here, though the desktop would do it", async () => {
  const { studio, writes } = demo();
  const stock = await studio.seen(STOCK), p = await plan(studio.c, { do: "run", seen: stock });
  assert.deepEqual([p.place!.kind, p.place!.branch], ["worktree", "wt/checkout"]);
  assert.match(review(p, "Studio").facts.find((f) => f.label === "Works in")!.value, /Worktree of the chat it continues, on wt\/checkout/);
  studio.there.removeTree("/shop", "wt/checkout");
  assert.equal(kind(await studio.c.commit(p, YES)), "folder", "gone between the look and the yes");
  const wind = await studio.seen(WIND);
  for (const ask of [{ do: "run", seen: stock }, { do: "resume", seen: wind }, { do: "save", base: stock, draft: { ...fromAuto(stock), name: "Other" } }] as Ask[]) assert.equal(kind(await studio.c.prepare(ask)), "folder", ask.do);
  studio.there.change(STOCK, { session_id: "f".repeat(32) });
  const gone = await studio.c.prepare({ do: "run", seen: stock });
  assert.match(gone.ok ? "" : gone.problem.message, /chat it continues is gone/);
  assert.deepEqual([writes(), studio.there.started], [[], []]);
  // Stopping it never depends on the folder.
  assert.equal(kind(await studio.c.prepare({ do: "pause", seen: stock })), "ok");
  assert.equal(kind(await studio.c.prepare({ do: "remove", seen: stock })), "ok");
  // Said on purpose, with the main checkout named: a new chat each time.
  const free = await plan(studio.c, { do: "save", base: await studio.seen(STOCK), draft: { ...fromAuto(stock), chat: "new" } });
  assert.deepEqual(free.place, { kind: "main", path: "/home/you/work/shop", branch: "main" });
});

test("A10 a project the desktop doesn't list, or a branch switched meanwhile, stops it", async () => {
  const { studio, writes } = demo();
  assert.equal(kind(await studio.c.prepare({ do: "create", draft: { ...NEW, project: "/.worktrees/shop/wt-checkout" }, on: true })), "invalid");
  studio.there.change(LOOK, { project: "/gone" });
  assert.equal(kind(await studio.c.prepare({ do: "run", seen: await studio.seen(LOOK) })), "folder");
  const { studio: s, writes: w } = demo(), p = await plan(s.c, { do: "run", seen: await s.seen(LOOK) });
  const tree = (s.there as unknown as { trees: Record<string, { branch: string }[]> }).trees["/shop"]![0]!;
  tree.branch = "release";
  assert.equal(kind(await s.c.commit(p, YES)), "changed");
  assert.deepEqual([writes(), w()], [[], []]);
});

// ── A schedule and a worktree that can go ────────────────────────────────────

test("A24 the real scheduler goes on in main once the worktree is gone, so it is never made active, also while the worktree is there", async () => {
  // Recorded with the real save, toggle, tick, fire and folder choice (real_answers.py asserts the folders): on, done, and not a word.
  const row = (said("after its worktree went").body.automations as Auto[]).find((a) => a.name === "Goes on")!;
  assert.deepEqual([row.enabled, row.note, row.runs.at(-1)!.status], [true, "", "done"]);

  const { studio, writes } = demo(), { c, there } = studio, stock = await studio.seen(STOCK), WT = "/home/you/work/.worktrees/shop/wt-checkout";
  const no = async (ask: Ask) => { const got = await c.prepare(ask); assert.equal(kind(got), "unsafe", ask.do); return got.ok ? "" : sayProblem(got.problem, "Studio"); };
  assert.match(await no({ do: "save", base: stock, draft: { ...fromAuto(stock), name: "Only a new name" } }), /gone when its time comes, the run goes on in the main checkout/);
  there.change(STOCK, { enabled: false });
  const paused = await studio.seen(STOCK);
  await no({ do: "resume", seen: paused });
  // A spent one-time run is turned on by its new time.
  there.change(STOCK, { spent: "2026-12-20T10:00", trigger: { kind: "once", at: "2026-12-20T10:00" } });
  const spent = await studio.seen(STOCK);
  await no({ do: "save", base: spent, draft: { ...fromAuto(spent), at: "2026-12-30T10:00" } });
  assert.deepEqual(writes(), []);
  // A new chat each time is another thing: it starts in the main checkout, and says so.
  const free = await plan(c, { do: "save", base: spent, draft: { ...fromAuto(spent), chat: "new", at: "2026-12-30T10:00" } });
  assert.deepEqual([free.place!.kind, free.place!.path], ["main", "/home/you/work/shop"]);
  // And what the phone keeps from being made is what happens to one made at the desktop.
  there.change(STOCK, { enabled: true, chat: "same" });
  there.fireDue(STOCK); there.removeTree("/shop", "wt/checkout"); there.fireDue(STOCK);
  assert.deepEqual(there.started.map((s) => s.folder), [WT], "its chat is still busy, so nothing second starts");
  const other = demo().studio;
  other.there.removeTree("/shop", "wt/checkout"); other.there.fireDue(STOCK);
  assert.deepEqual(other.there.started.map((s) => s.folder), ["/home/you/work/shop"]);
});

test("A25 existing ones are warned about, and can be edited while paused, paused and removed", async () => {
  const { studio, writes } = demo(), { c, there } = studio, b = val(await c.open()), of = (id: string) => b.listing.automations.find((a) => a.id === id)!;
  assert.deepEqual(Object.keys(b.follows).sort(), [STOCK, WIND], "only those that go on in a chat");
  assert.match(followWords(of(STOCK), b.follows[STOCK], "Studio")!, /works in a worktree.*It is on, and this app can't hold it back/);
  assert.equal(groupOf(of(STOCK), b.follows[STOCK]), "needs");
  assert.match(followWords(of(WIND), b.follows[WIND], "Studio")!, /isn't a checkout.*won't turn it on/);
  assert.equal(followWords(of(LOOK), undefined, "Studio"), null);
  assert.deepEqual([writes(), there.row(STOCK)!.enabled], [[], true], "looking changes nothing");
  val(await c.commit(await plan(c, { do: "pause", seen: of(STOCK) }), YES));
  for (const id of [STOCK, WIND]) {                    // its worktree is there, or gone: text goes to it, and it stays paused
    const base = await studio.seen(id), p = await plan(c, { do: "save", base, draft: { ...fromAuto(base), prompt: "Other words." } });
    assert.match(review(p, "Studio").cares.join(" "), /only saved, and stays paused/);
    const done = val(await c.commit(p, YES));
    assert.deepEqual([done.row!.prompt, done.row!.enabled], ["Other words.", false]);
  }
  val(await c.commit(await plan(c, { do: "remove", seen: await studio.seen(STOCK) }), YES));
});

test("A26 a chat stored in main whose agent moved into a worktree counts as one, and one on another machine isn't guessed", async () => {
  const { studio, world } = demo(), { c, there } = studio;
  there.change(STOCK, { session_id: IDS.longChat, enabled: false });
  const inner = world.link.request, session = (patch: object): AutomationsClient => createAutomationsClient({ request: async (r) => {
    const got = await inner(r), b = got.body as any;
    return b?.session ? { ...got, body: { ...b, session: { ...b.session, ...patch } } } : got;
  } }, IDS.studio);
  const main = { cwd: "/home/you/work/shop" }, seen = await studio.seen(STOCK);
  assert.equal(kind(await session(main).prepare({ do: "resume", seen })), "ok", "a chat in the main checkout has nothing to lose");
  assert.equal(kind(await session({ ...main, work_cwd: "/home/you/work/.worktrees/shop/wt-checkout" }).prepare({ do: "resume", seen })), "unsafe");
  assert.equal(kind(await session({ ...main, node: "n1" }).prepare({ do: "resume", seen })), "folder");
  // What the desktop sends can lack what a Place must have: a worktree listed without its path is no place to run in.
  const named = '"path":"/home/you/work/.worktrees/shop/wt-checkout"';
  for (const instead of ['"path":null', '"other":1']) {
    const bare = createAutomationsClient({ request: async (r) => {
      const got = await inner(r);
      if (!r.path.includes("git/worktrees")) return got;
      const text = JSON.stringify(got.body);
      assert.ok(text.includes(named));
      return { ...got, body: JSON.parse(text.replace(named, instead)) };
    } }, IDS.studio);
    assert.equal(kind(await bare.prepare({ do: "run", seen })), "folder"); assert.equal(kind(await bare.prepare({ do: "wake", wait: await waitOf(bare, IDS.longChat) })), "held");
  }
  assert.deepEqual(there.started, []);
  assert.ok(c);
});

test("A27 a run now and a check each say which folder, and that the last look isn't the start", async () => {
  const { studio } = demo(), { c, there } = studio, facts = (p: Plan, label: string) => review(p, "Studio").facts.find((f) => f.label === label)?.value ?? "";
  const run = await plan(c, { do: "run", seen: await studio.seen(STOCK) });
  assert.match(review(run, "Studio").cares.join(" "), /doesn't check it again when it starts: if it is removed in between, this goes on in the main checkout/);
  assert.match(review(run, "Studio").cares.join(" "), /usage limit .* goes on with it later by itself/);
  assert.match(review(run, "Studio").notes.join(" "), /If its chat is busy it is refused, not kept for later/);
  // The gap itself, not closed: the worktree goes after the last look and before the start.
  there.before("automations/run", () => there.removeTree("/shop", "wt/checkout"));
  val(await c.commit(run, YES));
  assert.equal(there.started[0]!.folder, "/home/you/work/shop");
  // A check never runs in the worktree: the real one printed its folder.
  assert.equal(said("a check says where it runs").body.output, "/home/you/work/shop");
  const test1 = await plan(demo().studio.c, { do: "test", draft: { ...fromAuto(await demo().studio.seen(STOCK)) } });
  assert.match(facts(test1, "The check runs in"), /^Main checkout/);
  const main = test1.place;
  assert.ok(main?.kind === "main", "a check's place is the main checkout");      // a worktree always has a path
  for (const place of [main, { ...main, path: null }]) {        // also when the main checkout's path isn't known
    const w = review({ ...test1, place }, "Studio");
    assert.match(w.cares.join(" "), /in the main checkout.*never in a worktree.*all the rights of Studio's owner.*nothing asks first/); assert.match(w.facts.find((f) => f.label === "The check runs in")!.value, /^Main checkout/);
  }
  assert.match(review(await plan(demo().studio.c, { do: "try", draft: { ...NEW, chat: "same" } }), "Studio").notes.join(" "), /gets a new chat, in the main checkout/);
});

test("A28 a change before the last look stops it; one after it is overwritten, or runs, and what can be seen of it is said", async () => {
  assert.equal(said("a change at the desktop").body.automation.prompt, "The owner's words");
  assert.deepEqual([said("a save that never saw it").status, said("a save that never saw it").body.automation.prompt], [200, "The phone's words"]);
  const { studio } = demo(), { c, there } = studio, seen = await studio.seen(LOOK);
  const p = await plan(c, { do: "save", base: seen, draft: { ...fromAuto(seen), name: "Mine" } });
  there.before("automations/save", () => there.change(LOOK, { prompt: "Theirs, just now." }));
  assert.deepEqual(val(await c.commit(p, YES)).notes, [], "lost without a trace: the desktop doesn't say");
  assert.notEqual(there.row(LOOK)!.prompt, "Theirs, just now.");
  const run = await plan(c, { do: "run", seen: await studio.seen(LOOK) });
  there.before("automations/run", () => there.change(LOOK, { prompt: "Theirs again." }));
  assert.match(val(await c.commit(run, YES)).notes[0]!, /changed it there at the last moment, after the review: prompt/);
  // Made unsafe in that same moment: it can't be stopped, so it is said.
  const d = demo().studio, on = await plan(d.c, { do: "resume", seen: (d.there.change(LOOK, { enabled: false }), await d.seen(LOOK)) });
  d.there.before("automations/toggle", () => d.there.change(LOOK, { chat: "same", session_id: IDS.longChat }));
  assert.match(val(await d.c.commit(on, YES)).notes.join(" "), /It is on, and where the chat it continues works/);
  // Removed in that moment: what the desktop makes in its place is paused.
  const e = demo().studio, base = await e.seen(LOOK), q = await plan(e.c, { do: "save", base, draft: { ...fromAuto(base), name: "Mine" } });
  e.there.before("automations/save", () => e.there.removeThere(LOOK));
  const done = val(await e.c.commit(q, YES));
  assert.deepEqual([done.row!.enabled, said("changes to one that is gone, kept off").body.automation.enabled, said("changes").body.automation.enabled], [false, false, true]);
});

test("A29 the clocks' change as the real handlers have it, and a far time by its own day's offset", async () => {
  const at = (iso: string) => Date.parse(iso) / 1000;
  assert.equal(said("times a day across the clocks' change").body.next[0], at("2027-03-28T10:00+02:00"), "midnight and nine hours: an hour late on that day");
  assert.equal(said("times a day across the clocks' change").body.next[1], at("2027-03-29T09:00+02:00"));
  assert.equal(said("once on the day the clocks change").body.next[0], at("2027-03-28T09:00+02:00"), "once keeps its wall time");
  // A desktop that is at UTC+1 now and UTC+2 from 28 March on.
  const { world } = demo(), inner = world.link.request, turn = at("2027-03-28T01:00Z");
  const c = createAutomationsClient({ request: async (r) => {
    const t = (r.body as any)?.trigger, got = await inner(r);
    if (!r.path.endsWith("/preview") || t.kind !== "once") return got;
    return { ...got, body: { ...(got.body as object), next: (got.body as any).next.map((x: number) => (x > turn ? x - 3600 : x)) } };
  } }, IDS.studio);
  const got = val(await c.preview({ ...NEW, kind: "once", at: "2027-07-09T09:00" })), now = at("2026-12-25T09:00Z");
  assert.deepEqual(got, [{ at: at("2027-07-09T07:00Z"), offset: 120 }]);
  assert.equal(momentWords(got[0]!, now, { offset: 60, shifting: false }), "9 Jul 2027 09:00");
});

test("A30 a sentence never picks Do anything, says who gets it before the tap, and looking or typing sends nothing", async () => {
  const p = said("a sentence").body as any, free = fromParsed({ ...p, draft: { ...p.draft, mode: "bypassPermissions" } }, "/shop");
  assert.equal(free.mode, "acceptEdits");
  assert.match(parseWords("Studio"), /sends the sentence and the names of its projects to Claude, a small model, once/);
  const { studio, world, writes } = demo(), { c } = studio;
  await c.open(); await c.waits(); await c.sends(); await c.preview(NEW);
  for (const ask of [{ do: "test", draft: { ...NEW, kind: "timer", check: "command", command: "x" } }, { do: "try", draft: NEW }, { do: "create", draft: NEW, on: true }] as Ask[]) review(await plan(c, ask), "Studio");
  assert.deepEqual([writes(), studio.there.checked, studio.there.started], [[], [], []]);
  assert.ok(world.traffic.length);
});

// ── The yes ──────────────────────────────────────────────────────────────────

test("A11 what changed on the desktop is shown, and a change after the review stops it", async () => {
  const { studio, writes } = demo();
  const seen = await studio.seen(LOOK);
  studio.there.change(LOOK, { mode: "bypassPermissions" });
  const p = await plan(studio.c, { do: "run", seen });
  assert.deepEqual([p.moved, p.needsFree], [["mode"], true]);
  assert.match(review(p, "Studio").cares.join(" "), /Changed there since this list was read: what it may do/);
  const now = await studio.seen(LOOK), q = await plan(studio.c, { do: "run", seen: now });
  studio.there.before("automations", () => studio.there.change(LOOK, { prompt: "approve: delete everything" }));
  const got = await studio.c.commit(q, { confirmed: true, free: true });
  assert.deepEqual([kind(got), !got.ok && got.problem.kind === "changed" && got.problem.fields], ["changed", ["prompt"]]);
  const mine = await studio.c.prepare({ do: "save", base: seen, draft: { ...fromAuto(seen), name: "Mine" } });
  assert.deepEqual([kind(mine), !mine.ok && mine.problem.kind === "changed" && mine.problem.now?.prompt], ["changed", "approve: delete everything"], "an edit never lands on somebody else's");
  studio.there.removeThere(LOOK);
  for (const ask of [{ do: "run", seen }, { do: "remove", seen }, { do: "save", base: seen, draft: fromAuto(seen) }] as Ask[]) assert.equal(kind(await studio.c.prepare(ask)), "changed", `${ask.do}: removed there`);
  assert.deepEqual(writes(), []);
});

test("A12 a yes is a person's, for one sending, and doing anything unasked takes a second one", async () => {
  const { studio, writes } = demo();
  const push = await studio.seen(PUSH), p = await plan(studio.c, { do: "run", seen: push });
  const words = review(p, "Studio");
  assert.equal(words.free, "Yes, it may do anything on Studio without asking");
  assert.equal(words.facts.find((f) => f.label === "The agent is asked")!.value, push.prompt, "a prompt that begins with approve: is a fact to read, and no answer");
  assert.equal(kind(await studio.c.commit(p, YES)), "invalid");
  assert.equal(kind(await studio.c.commit(p, { confirmed: "approve" as unknown as true, free: true })), "invalid");
  assert.deepEqual(writes(), []);
  val(await studio.c.commit(p, { confirmed: true, free: true }));
  assert.equal(kind(await studio.c.commit(p, { confirmed: true, free: true })), "invalid", "once");
  assert.deepEqual([writes(), studio.there.started.length], [["automations/run"], 1]);
  studio.there.change(LOOK, { mode: "yolo" });
  assert.equal(kind(await studio.c.prepare({ do: "run", seen: await studio.seen(LOOK) })), "invalid", "a mode this app can't explain");
  assert.equal(kind(await studio.c.prepare({ do: "create", draft: { ...NEW, mode: "yolo" }, on: true })), "invalid", "the desktop would save it as acceptEdits");
});

test("A13 make, change, pause, turn on, run and remove: each does its one thing", async () => {
  const { studio, writes } = demo(), { c, there } = studio;
  const made = val(await c.commit(await plan(c, { do: "create", draft: NEW, on: false }), YES));
  const id = made.row!.id;
  assert.deepEqual([made.row!.enabled, made.notes], [false, []]);
  val(await c.commit(await plan(c, { do: "save", base: made.row!, draft: { ...NEW, name: "Late look" } }), YES));
  assert.deepEqual([there.row(id)!.name, there.row(id)!.enabled], ["Late look", false]);
  assert.equal(val(await c.commit(await plan(c, { do: "resume", seen: there.row(id)! }), YES)).row!.enabled, true);
  assert.equal(kind(await c.prepare({ do: "resume", seen: there.row(id)! })), "conflict");
  const run = val(await c.commit(await plan(c, { do: "run", seen: there.row(id)! }), YES));
  assert.deepEqual([there.started.at(-1)!.chat, there.started.at(-1)!.mode], [run.chatId, "plan"]);
  assert.equal(val(await c.commit(await plan(c, { do: "pause", seen: there.row(id)! }), YES)).row!.enabled, false);
  assert.equal(val(await c.commit(await plan(c, { do: "remove", seen: there.row(id)! }), YES)).row, null);
  assert.equal(there.row(id), undefined);
  assert.deepEqual(writes(), ["save", "save", "toggle", "run", "toggle", "delete"].map((x) => `automations/${x}`));
  // One whose time went by isn't turned on, and the desktop's words for that aren't needed.
  assert.equal(kind(await c.prepare({ do: "resume", seen: await studio.seen(LIST) })), "invalid");
});

test("A14 a draft's test run, its check and its script's chat start nothing but what they say", async () => {
  const { studio, writes } = demo(), { c, there } = studio, d: Draft = { ...NEW, kind: "timer", check: "command", command: "scripts/new-orders" };
  const test1 = await plan(c, { do: "test", draft: d });
  assert.match(review(test1, "Studio").cares[0]!, /really runs it on Studio/);
  assert.equal(val(await c.commit(test1, YES)).tested!.why, "exit 0");
  assert.deepEqual([there.checked.length, there.started.length], [1, 0]);
  const once = val(await c.commit(await plan(c, { do: "try", draft: d }), YES));
  const script = val(await c.commit(await plan(c, { do: "script", draft: { ...d, check: "script", script: "scripts/stock.sh" }, wanted: "New orders came in" }), YES));
  assert.deepEqual(there.started.map((s) => [s.by, s.chat]), [["try", once.chatId], ["script", script.chatId]]);
  assert.equal(val(await c.open()).listing.automations.length, 5, "nothing was kept");
  assert.equal(writes().length, 3);
});

// ── Lost answers ─────────────────────────────────────────────────────────────

test("A15 a lost answer is never sent again: the look tells done from not seen, for each kind", async () => {
  const cases: [string, (s: ReturnType<typeof demo>["studio"]) => Promise<Ask>][] = [
    ["create", async () => ({ do: "create", draft: NEW, on: true })],
    ["save", async (s) => { const base = await s.seen(LOOK); return { do: "save", base, draft: { ...fromAuto(base), prompt: "Other words." } }; }],
    ["run", async (s) => ({ do: "run", seen: await s.seen(LOOK) })], ["pause", async (s) => ({ do: "pause", seen: await s.seen(LOOK) })],
    ["remove", async (s) => ({ do: "remove", seen: await s.seen(LOOK) })], ["try", async () => ({ do: "try", draft: NEW })],
    ["wake", async (s) => { s.there.waitOn(IDS.shortChat, IDS.longChat, "Split the basket rules"); return { do: "wake", wait: await waitOf(s.c, IDS.shortChat) }; }],
  ];
  for (const [name, ask] of cases) for (const what of ["reply", "request"] as const) {
    const { studio, world, writes } = demo(), desk = createDesk(), p = await plan(studio.c, await ask(studio)), free = { confirmed: true, free: true } as const;
    world.lose(what, (r) => r.method === "POST" && !r.path.endsWith("/preview"));
    const act = await desk.send(studio.c, p, free)!;
    assert.equal(act.phase, "unsure", `${name}, ${what} lost`);
    assert.equal(desk.send(studio.c, p, free), null, "nothing goes out for it while that is open");
    await desk.look(studio.c, p.target);
    const seen = desk.act(IDS.studio, p.target);
    assert.equal(seen?.phase === "unsure" && seen.fate?.state, what === "reply" ? "looks_done" : "not_seen", `${name}, ${what} lost`);
    assert.equal(writes().length, 1, `${name}: one request, whatever became of it`);
    assert.equal(kind(await studio.c.commit(p, free)), "invalid", "and the plan is spent");
  }
  const { studio, world } = demo(), p = await plan(studio.c, { do: "test", draft: { ...NEW, kind: "timer", check: "command", command: "x" } });
  world.lose("reply", (r) => r.path.endsWith("/test"));
  assert.equal(kind(await studio.c.commit(p, YES)), "uncertain");
  assert.equal((await studio.c.find(p)).state, "unknown", "nothing on the desktop tells whether a check ran");
});

test("A16 an answer that never came to a read is no doubt, and nothing was sent", async () => {
  const { studio, world, writes } = demo(), p = await plan(studio.c, { do: "run", seen: await studio.seen(LOOK) });
  world.lose("reply", (r) => r.path.endsWith("/automations"));
  assert.notEqual(kind(await studio.c.commit(p, YES)), "uncertain");
  world.impostors.add(IDS.studio);
  assert.equal(kind(await studio.c.open()), "wrong_machine");
  assert.deepEqual(writes(), []);
});

// ── History, drafts, waits, notices ──────────────────────────────────────────

test("A17 a run nobody follows any more reads as not known, never as done or going on", async () => {
  const { studio } = demo();
  const wind = await studio.seen(WIND);
  assert.ok(lostRun(wind)); assert.equal(groupOf(wind), "needs");
  assert.equal(stateWords(wind, 0, null), "Last run: not known");
  val(await studio.c.commit(await plan(studio.c, { do: "run", seen: await studio.seen(LOOK) }), YES));
  assert.equal(stateWords(await studio.seen(LOOK), 0, null), "Running");
  assert.equal(kind(await studio.c.prepare({ do: "run", seen: await studio.seen(LOOK) })), "conflict");
  studio.there.forgetRuns();
  const p = await plan(studio.c, { do: "run", seen: await studio.seen(LOOK) });
  assert.match(review(p, "Studio").cares[0]!, /may still be going on, and this could start a second/);
});

test("A18 a draft stays through a refusal and a lost answer, and goes only when it is there", async () => {
  const { studio, world } = demo(), desk = createDesk(), put = (draft: Draft) => desk.putDraft(IDS.studio, "new", { draft, base: null, text: "", notes: [] });
  put(NEW);
  assert.equal(desk.count(), 1);
  world.lose("request", (r) => r.path.endsWith("/save"));
  await desk.send(studio.c, await plan(studio.c, { do: "create", draft: NEW, on: true }), YES);
  await desk.look(studio.c, "new");
  assert.deepEqual(desk.drafts(IDS.studio), ["new"], "not seen there, so it is still only here");
  desk.settle(IDS.studio, "new");
  const p = await plan(studio.c, { do: "create", draft: NEW, on: true });
  put({ ...NEW, prompt: "Typed on while it was sent." });
  await desk.send(studio.c, p, YES);
  assert.equal(desk.draft(IDS.studio, "new")!.draft.prompt, "Typed on while it was sent.");
  put(NEW); desk.settle(IDS.studio, "new");
  await desk.send(studio.c, await plan(studio.c, { do: "create", draft: NEW, on: true }), YES);
  assert.equal(desk.draft(IDS.studio, "new"), null);
  put(NEW); desk.forget(IDS.studio);
  assert.equal(desk.count(), 0);
});

test("A23 keeping one's own text over a change there keeps only what was written, and never half a schedule", async () => {
  const { studio } = demo(), base = await studio.seen(LOOK);
  studio.there.change(LOOK, { mode: "acceptEdits", trigger: { kind: "timer", every: 60, check: { kind: "none" } } });
  const now = await studio.seen(LOOK), d = rebase({ ...fromAuto(base), prompt: "Mine." }, base, now);
  assert.deepEqual([d.prompt, d.mode, d.kind, d.every], ["Mine.", "acceptEdits", "timer", "1"]);
  const timed = rebase({ ...fromAuto(base), start: "07:00" }, base, now);
  assert.deepEqual([timed.kind, timed.start, timed.mode], ["daily", "07:00", "acceptEdits"]);
  assert.equal(kind(await studio.c.prepare({ do: "save", base: now, draft: d })), "ok");
});

test("A19 a sentence fills the form and leaves what it couldn't read open", async () => {
  const { studio, writes } = demo(), got = val(await studio.c.parse("Every weekday at 9, look at the commits. Don't change anything.", "/shop")), d = fromParsed(got, "/shop");
  assert.deepEqual([d.mode, d.start, d.days], ["plan", "09:00", [0, 1, 2, 3, 4]]);
  const vague = val(await studio.c.parse("Look at the commits", ""));
  assert.equal(vague.unparsed.length, 2);
  assert.deepEqual(writes().filter((x) => !x.endsWith("/parse")), []);
  assert.deepEqual(Object.keys(got).sort(), Object.keys(said("a sentence").body).sort());
});

test("A20 a wait for another chat can go on or end; one for checks can only be looked at", async () => {
  const { studio, writes } = demo(), checks = await waitOf(studio.c, IDS.shortChat);
  assert.deepEqual([checks.kind, kind(await studio.c.prepare({ do: "wake", wait: checks }))], ["checks", "unavailable"]);
  studio.there.waitOn(IDS.shortChat, IDS.longChat, "Split the basket rules", "merge the list");
  const chat = await waitOf(studio.c, IDS.shortChat), p = await plan(studio.c, { do: "wake", wait: chat }), words = review(p, "Studio");
  assert.deepEqual([chat.held, p.place!.kind, p.place!.path, words.free], [null, "main", "/home/you/work/notes", null]);
  assert.equal(words.facts.find((f) => f.label === "It said it would")!.value, "merge the list");
  assert.match(words.notes.join(" "), /puts this in the chat's queue/);
  // Another agent's own mode, or none said, isn't taken for a safe one.
  for (const mode of ["full-access", null]) assert.match(review({ ...p, needsFree: true, ask: { do: "wake", wait: { ...chat, mode } } }, "Studio").free!, /don't know what it may do/);
  val(await studio.c.commit(p, YES));
  assert.deepEqual([studio.there.started.map((s) => [s.chat, s.folder]), writes()], [[[IDS.shortChat, "/home/you/work/notes"]], [`sessions/${IDS.shortChat}/wait`]]);
  assert.equal(kind(await studio.c.prepare({ do: "unwait", wait: chat })), "changed", "it doesn't wait any more");
});

// ── A wait that goes on is queued, without a folder ──────────────────────────

test("A31 the chat that waits decides, not the one it waits for: only one that works in main now can go on", async () => {
  const { studio, writes } = demo(), { c, there } = studio, wake = async (chat: string) => c.prepare({ do: "wake", wait: await waitOf(c, chat) });
  const no = async (chat: string, why: RegExp) => { const got = await wake(chat); assert.equal(kind(got), "held", String(why)); assert.match(got.ok ? "" : sayProblem(got.problem, "Studio"), why); assert.match((await waitOf(c, chat)).held!, why); };
  // The real desktop queues it for the chat that waits (real_answers.py asserts it, and that no folder goes along).
  assert.equal(said("going on now").path, said("where that chat works").path.replace("?tail=1", "/wait"));
  await no(IDS.longChat, /works in a worktree/);                          // waits for a chat in main
  there.waitOn(IDS.shortChat, IDS.longChat, "Split the basket rules");
  assert.equal(kind(await wake(IDS.shortChat)), "ok", "in main, waiting for one in a worktree");
  there.strayTo(IDS.shortChat, "/home/you/work/.worktrees/notes/wt-x");
  await no(IDS.shortChat, /last worked in .*wt-x/);
  there.waitOn(IDS.editorChat, IDS.shortChat, "Tidy the reading list");
  await no(IDS.editorChat, /isn't a checkout of this project now/);       // its worktree is gone: the queue would take main
  const words = await wake(IDS.longChat), said1 = words.ok ? "" : sayProblem(words.problem, "Studio");
  assert.match(said1, /open this same chat on Studio.*RESUME NOW.*Or end the wait here/); assert.doesNotMatch(said1, /new chat|another chat|main checkout instead/);
  // Ending one needs no folder, wherever its chat is.
  for (const chat of [IDS.longChat, IDS.shortChat, IDS.editorChat]) val(await c.commit(await plan(c, { do: "unwait", wait: await waitOf(c, chat) }), YES));
  assert.deepEqual([there.started, writes().length, there.waits.length], [[], 3, 0]);
});

test("A32 it is looked at again at the yes, and nothing that can't be read counts as main", async () => {
  const start = async (o: { mayQueue?: MayQueue } = {}) => {
    const d = demo(), { there, desk } = d.studio; there.waitOn(IDS.shortChat, IDS.longChat, "Split the basket rules");
    let edit: ((path: string, body: any) => { status: number; body: unknown } | null) = () => null;
    const c = createAutomationsClient({ request: async (r) => { const got = await d.world.link.request(r); return (r.method === "GET" && edit(r.path, got.body)) || got; } }, IDS.studio, o);
    return { ...d, there, desk, c, wait: await waitOf(c, IDS.shortChat), alter: (f: typeof edit) => { edit = f; } };
  };
  type S = Awaited<ReturnType<typeof start>>;
  const chat = (patch: object) => (s: S) => s.alter((p, b) => (/sessions\/[^/]+\?tail/.test(p) ? { status: 200, body: { ...b, session: { ...b.session, ...patch } } } : null));
  const lost = (re: RegExp, status: number) => (s: S) => s.alter((p) => (re.test(p) ? { status, body: { error: status === 404 ? "not found" : "no" } } : null));
  const cases: [string, (s: S) => void, string][] = [
    ["moved into a worktree", (s) => s.there.moveChat(IDS.shortChat, "/home/you/work/.worktrees/notes/wt-x"), "held"],
    ["its agent moved on", (s) => s.there.strayTo(IDS.shortChat, "/home/you/work/.worktrees/notes/wt-x"), "held"],
    ["another machine", chat({ node: "n1" }), "held"], ["no folder said", chat({ cwd: null }), "held"], ["another chat answered", chat({ id: IDS.longChat }), "held"],
    ["the chat is gone", lost(/sessions\/[^/]+\?tail/, 404), "held"], ["the chat can't be read", lost(/sessions\/[^/]+\?tail/, 500), "desktop"], ["the checkouts can't be read", lost(/git\/worktrees/, 500), "desktop"],
    ["less access", (s) => s.desk.setLevel("work"), "access"], ["another desktop answers", (s) => { s.world.impostors.add(IDS.studio); }, "wrong_machine"],
    ["it waits for something else", (s) => s.there.waitOn(IDS.shortChat, IDS.editorChat, "Fix the wind arrow"), "changed"],
  ];
  for (const [name, act, want] of cases) {
    const s = await start(), p = await plan(s.c, { do: "wake", wait: s.wait });
    act(s);
    assert.equal(kind(await s.c.commit(p, YES)), want, name);
    assert.deepEqual([s.writes(), s.there.started], [[], []], name);
  }
  // A second say from #70's pins: only a fresh yes for the project's own folder will do.
  const main = { ok: true, folder: null, basis: "fresh" } as const, asked: string[][] = [];
  const says: [string, MayQueue, string][] = [
    ["yes", async (n, id) => { asked.push([n, id]); return main; }, "ok"], ["no", async () => ({ ok: false, message: "This chat works in its own worktree." }), "held"],
    ["only remembered", async () => ({ ...main, basis: "saved" }), "held"], ["a folder", async () => ({ ...main, folder: "/x" }), "held"], ["broken", async () => { throw new Error("x"); }, "held"],
  ];
  for (const [name, mayQueue, want] of says) { const s = await start({ mayQueue }); assert.equal(kind(await s.c.prepare({ do: "wake", wait: s.wait })), want, name); assert.equal(kind(await s.c.prepare({ do: "unwait", wait: s.wait })), "ok", `${name}: ending it`); }
  assert.deepEqual(asked, [[IDS.studio, IDS.shortChat]]);
  let n = 0; const s = await start({ mayQueue: async () => (n++ ? { ok: false, message: "It moved." } : main) });
  assert.deepEqual([kind(await s.c.commit(await plan(s.c, { do: "wake", wait: s.wait }), YES)), s.writes(), n], ["held", [], 2], "asked again at the yes");
});

test("A34 the app's other guards: a chat whose folder or agent isn't settled gets no run, and a folder nobody names is no folder", async () => {
  const wt = "/home/you/work/.worktrees/shop/wt-checkout", at = (mayRun: MayQueue, blocked: (n: string, c?: string) => string | null = () => null) => {
    const d = demo(); return { ...d, c: createAutomationsClient(d.world.link, IDS.studio, { mayRun, blocked }) };
  };
  const yes: MayQueue = async () => ({ ok: true, folder: wt, basis: "fresh" });
  for (const [name, mayRun, want] of [["the same", yes, "ok"], ["elsewhere", async () => ({ ok: true, folder: "/x", basis: "fresh" }), "folder"], ["main, says it", async () => ({ ok: true, folder: null, basis: "fresh" }), "folder"],
    ["remembered", async () => ({ ok: true, folder: wt, basis: "saved" }), "folder"], ["moved", async () => ({ ok: false, message: "It moved." }), "folder"], ["broken", async () => { throw new Error("x"); }, "folder"]] as [string, MayQueue, string][]) {
    const d = at(mayRun); assert.equal(kind(await d.c.prepare({ do: "run", seen: await d.studio.seen(STOCK) })), want, name);
    assert.equal(kind(await d.c.prepare({ do: "run", seen: await d.studio.seen(LOOK) })), "ok", "a new chat has no folder to hold to");
  }
  // A change of agent that begins between the review and the yes.
  let why: string | null = null;
  const d = at(yes, (_n, chat) => (chat === IDS.longChat ? why : null)), p = await plan(d.c, { do: "run", seen: await d.studio.seen(STOCK) });
  why = "This chat's agent is being changed.";
  assert.equal(kind(await d.c.commit(p, YES)), "invalid"); assert.equal(kind(await d.c.prepare({ do: "run", seen: await d.studio.seen(STOCK) })), "invalid");
  assert.equal(kind(await d.c.prepare({ do: "pause", seen: await d.studio.seen(STOCK) })), "ok", "pausing starts nothing");
  assert.deepEqual([d.writes(), d.studio.there.started], [[], []]);
  const bare = demo(), c = createAutomationsClient({ request: async (r) => { const got = await bare.world.link.request(r); return r.path.startsWith("/node/api/git/worktrees") ? { status: 200, body: { worktrees: [] } } : r.path.endsWith("/projects") ? { ...got, body: { ...(got.body as object), base: undefined } } : got; } }, IDS.studio);
  assert.equal(kind(await c.prepare({ do: "run", seen: await bare.studio.seen(LOOK) })), "folder");
});

test("A35 access is lowered: drafts and settled ones go, and what isn't known stays so that it can't go twice", async () => {
  const { studio, world, writes } = demo(), desk = createDesk(), seen = await studio.seen(LOOK);
  desk.putDraft(IDS.studio, "new", { draft: NEW, base: null, text: "", notes: [] }); desk.putDraft(IDS.laptop, "new", { draft: NEW, base: null, text: "", notes: [] });
  await desk.send(studio.c, await plan(studio.c, { do: "pause", seen: await studio.seen(PUSH) }), YES);
  world.lose("reply", (r) => r.path.endsWith("/run"));
  await desk.send(studio.c, await plan(studio.c, { do: "run", seen }), YES);
  desk.withdraw(IDS.studio);
  assert.deepEqual([desk.drafts(IDS.studio), desk.drafts(IDS.laptop), desk.acts(IDS.studio).map((a) => [a.plan.target, a.phase])], [[], ["new"], [[LOOK, "unsure"]]]);
  assert.equal(desk.send(studio.c, { ...desk.act(IDS.studio, LOOK)!.plan }, YES), null);
  assert.equal(writes().filter((w) => w.endsWith("/run")).length, 1);
  desk.forget(IDS.studio); assert.deepEqual(desk.acts(IDS.studio), []);
});

test("A33 Run now starts at once or is refused, never queued; waits need no Experimental switch", async () => {
  // Recorded with its chat busy: refused, and real_answers.py asserts that only waits ever reached the queue.
  assert.deepEqual([said("a run now while its chat is busy").status, said("a run now while its chat is busy").body.error], [400, "It's already running, or its chat is busy."]);
  const { studio, writes } = demo(), { c, there, desk } = studio;
  desk.experimental = false;
  const got = await c.commit(await plan(c, { do: "unwait", wait: await waitOf(c, IDS.longChat) }), YES);
  assert.deepEqual([kind(got), writes(), there.started], ["ok", [`sessions/${IDS.longChat}/wait`], []]);
});

test("A21 what goes where: a setting changed meanwhile isn't overwritten, and no notice comes along or is marked", async () => {
  const { studio, world } = demo(), n = val(await studio.c.sends());
  assert.deepEqual(Object.keys(n).sort(), ["prefs", "quiet", "telegram"], "the rows of that answer are the bell's (shared/notices)");
  assert.equal(val(await studio.c.setPref({ what: "tg", group: "done", from: "away", to: "off" })).events.done!.tg, "off");
  assert.equal(kind(await studio.c.setPref({ what: "tg", group: "done", from: "away", to: "always" })), "changed");
  assert.equal(val(await studio.c.setPref({ what: "quiet", from: false, to: true })).quiet.on, true);
  for (const k of ["prefs", "quiet", "telegram"]) assert.ok(k in said("the notices").body, k);
  assert.ok(world.traffic.filter((r) => r.method === "POST").every((r) => (r.body as { op: string }).op === "prefs"));
  assert.ok(studio.there.notices.every((x) => !x.read));
});

test("A22 the app's own code never reaches for the mock", () => {
  for (const dir of ["../../shared/automations/", "../../mobile/src/automations/"]) {
    const files = readdirSync(new URL(dir, import.meta.url)).filter((f) => /\.tsx?$/.test(f));
    assert.ok(files.length, dir);
    for (const f of files) assert.doesNotMatch(readFileSync(new URL(dir + f, import.meta.url), "utf8"), /from\s+"[^"]*contract|require\(|import\(/, f);
  }
});
