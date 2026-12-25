/**
 * node --test contract/notices/notices.check.ts
 *
 * answers.json is the independent side: the bridge's own handlers wrote it (real_answers.py). The
 * rest is behaviour over the mock, by an id each (N01…) for the report.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import * as n from "../../shared/notices/index.ts";
import type { NodeLink } from "../../shared/node/index.ts";
import { DEMO_PAIRING, IDS, manualClock } from "../mock/index.ts";
import { createNoticesDemo, HIDDEN, HOSTED_CHAT, raw, TEAM_CHAT } from "./mock.ts";

interface Said { name: string; level: string; method: "GET" | "POST"; path: string; sent?: unknown; status: number; body: { notices?: unknown[]; ok?: boolean; n?: number; error?: string } }
const { answers, kinds } = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[]; kinds: Record<string, string> };
const said = (name: string): Said => { const a = answers.find((x) => x.name === name); assert.ok(a, name); return a; };
const YES = { confirmed: true } as const, S = IDS.studio, L = IDS.laptop;
const plan = (r: n.NoticeResult<n.Plan>): n.Plan => { assert.ok(r.ok, r.ok ? "" : r.problem.kind); return r.value; };
const why = (r: { ok: boolean; problem?: { kind: string } }) => (r.ok ? "ok" : r.problem!.kind);
const wayOf = (w: n.Way | { problem: n.NoticeProblem } | null) => (w === null ? null : "chat" in w ? "chat" : "why" in w ? w.why : w.problem.kind);

async function demo(read = true) {
  const clock = manualClock(), { world, bells } = createNoticesDemo({ clock, latencyMs: 0, paired: ["studio", "laptop"] });
  world.desktop(L).setLevel("admin");
  const book = n.createNoticesBook(world.link, clock.now), bell = bells.get(S)!;
  const posts = () => world.traffic.filter((r) => r.method === "POST");
  const row = (id: number, of: string = S) => { const x = book.get(of).feed?.rows.find((r) => r.id === id); assert.ok(x, `row ${id}`); return x; };
  if (read) await book.open(S);
  return { clock, world, book, bell, posts, row, bells };
}

test("N01 the real desktop's answers: levels, what a read changes, one shared mark, no way back", () => {
  // Each row says itself what was asked: the app's parity check counts reading and marking apart.
  assert.deepEqual([...new Set(answers.map((x) => x.path))], ["/node/api/notices"]);
  for (const x of answers) assert.equal(x.method, x.sent === undefined ? "GET" : "POST", x.name);
  assert.deepEqual([...new Set(answers.filter((x) => x.status === 200).map((x) => x.method))], ["GET", "POST"]);
  for (const x of ["read at run", "mark at run", "read at work", "mark at work"]) assert.equal(said(x).status, 403, x);
  assert.deepEqual(said("bell again").body, said("bell").body, "a read marks nothing");
  const feed = n.readFeed(said("bell").body)!, after = n.readFeed(said("bell after").body)!;
  assert.deepEqual(feed.rows.map((r) => [r.id, r.kind, n.sayAbout(r), r.read, r.chat, r.earlier]), [[4, "team_in", "A session", false, "chat-2", 0], [3, "done", "A chat", false, "chat-1", 1]]);
  assert.deepEqual(after.rows.map((r) => r.read), [true, true]); assert.equal(after.marks.get(1), false, "the older one stays as it was");
  assert.deepEqual([said("mark two"), said("mark the same again"), said("mark one that isn't there")].map((x) => x.body), [{ ok: true, n: 2 }, { ok: true, n: 0 }, { ok: true, n: 0 }]);
  // An empty or malformed list marks nothing, and what came later, was left out or is older stays as it was.
  assert.deepEqual([said("mark an empty list"), said("mark what isn't a number"), said("mark two old ones after an arrival")].map((x) => x.body), Array(3).fill({ ok: true, n: 0 })); assert.equal(said("mark a word for a list").status, 400);
  assert.deepEqual([...n.readFeed(said("bell at the end").body)!.marks], [[6, false], [5, false], [4, true], [3, true], [2, false], [1, false]]);
  assert.deepEqual([said("mark unread").status, said("mark nothing named").status], [400, 400]);
});

test("N02 the mock answers as the real one does", async () => {
  const { world, bell } = await demo(false);
  const ask = async (name: string) => { const { method, path, sent } = said(name); return world.link.request({ nodeId: S, method, path, ...(sent ? { body: sent } : {}) }); };
  const keys = (x: unknown) => Object.keys((x as { notices: object[] }).notices[0]!).sort();
  assert.deepEqual(keys((await ask("bell")).body), keys(said("bell").body));
  bell.rows = [3, 4].map((id) => raw(id, 1, "done", `c${id}`, "x"));
  for (const name of ["mark two", "mark the same again", "mark one that isn't there", "mark nothing named", "mark unread"]) {
    const got = await ask(name); assert.deepEqual([got.status, got.body], [said(name).status, said(name).body], name);
  }
  world.desktop(S).setLevel("work"); for (const name of ["read at work", "mark at work"]) assert.equal((await ask(name)).status, said(name).status, name);
});

test("N03 what is shown: grouped, without asks and updates, and never a body, a link or a raw kind", async () => {
  const { book, clock } = await demo(), { feed } = book.get(S), now = clock.now() / 1000;
  assert.deepEqual(feed!.rows.map((r) => [r.id, r.earlier, n.stateOf(r, now)]), [[20, 0, "new"], [18, 1, "new"], [17, 0, "new"], [16, 0, "new"], [15, 0, "new"], [12, 0, "read"], [11, 0, "new"]]);
  const words = feed!.rows.map((r) => [n.sayKind(r.kind), n.sayAbout(r), n.sayWhen(r.at, now), n.sayEarlier(r.earlier), ...(["none", "read_only", "gone", "unclear", "later"] as const).map((w) => n.sayWhere(r, w, "new", "Studio"))].join("|")).join("\n");
  assert.deepEqual(feed!.rows.map(n.sayAbout), ["A chat in shop, took 5 min", "A chat in shop", "A session", "PR review", "Pull request 12", "A chat in shop", "Mystical"]);
  for (const x of [HIDDEN, "basket", "Sam", "Round", "newer desktop", "example.com", "invented_kind", "meta", "undefined"]) assert.ok(!words.includes(x), x);
  for (const x of [HIDDEN, "basket", "Sam"]) assert.ok(!JSON.stringify(feed!.rows).includes(x), "nor is it kept");
  assert.deepEqual(book.count([S, L]), { unread: 6, fresh: true, known: true }); assert.deepEqual(book.count([L]), { unread: 0, fresh: true, known: false });
});

test("N04 records nobody can read, two with one number, no time, no mark, too old", () => {
  const now = 1_000_000_000, r = (id: number, more: object = {}) => ({ ...raw(id, now - 60, "done", `c${id}`, "t"), ...more });
  const f = n.readFeed({ notices: [null, 7, {}, r(0), r(1.5), r(2, { subject: "" }), r(3), r(3, { kind: "failed" }), r(4, { at: "x" }), r(5, { read: "no" }), r(6, { at: now - 8 * 86400 }), r(7, { at: now + 9999 }), r(8, { meta: { session_id: "other" } }), r(9, { subject: "../x", meta: null })] })!;
  assert.equal(f.skipped, 8);
  assert.deepEqual(f.rows.map((x) => [x.id, n.stateOf(x, now), x.chat]), [[9, "new", null], [8, "new", null], [7, "unknown", "c7"], [6, "expired", "c6"], [5, "unknown", "c5"], [4, "unknown", "c4"]]);
  for (const x of [null, [], {}, { notices: {} }]) assert.equal(n.readFeed(x), null);
  assert.equal(n.readFeed({ notices: Array.from({ length: 200 }, (_, i) => r(i + 1)) })!.full, true);
  const about = (kind: string, meta: object, source = "session") => n.sayAbout(n.readFeed({ notices: [r(1, { kind, source, meta })] })!.rows[0]!);
  for (const project of ["/a/two words", "/a/please fix my private thing", `/a/${"Q7".repeat(16)}`, "/a/ghp_abcdef123456", "/a/x\u202ey", 7, null, "/"]) assert.equal(about("done", { project }), "A chat", String(project));
  assert.equal(about("done", { project: "@lab/src/my-app", elapsed: 3700 }), "A chat in my-app, took 1 h 1 min"); assert.equal(about("rv_done", { job_kind: "curl x", project: "/shop" }, "rivendell"), "Rivendell"); assert.equal(about("pr_failing", { number: "12; x" }, "pr"), "Mystical");
  const alike = n.readFeed({ notices: [r(1), r(2), r(3, { kind: "failed" })] })!.rows; assert.deepEqual([...n.sameLooking(alike, now)], [[2, "1 of 2 like this"], [1, "2 of 2 like this"]]);
});

test("N05 a press opens only a chat the desktop lists at that moment, once, and not a read-only one", async () => {
  const { book, bell, row, world } = await demo();
  assert.deepEqual([20, 18, 17, 16, 15, 12].map((id) => wayOf(book.way(S, row(id)))), ["chat", "chat", "read_only", "read_only", "none", "gone"]);
  const got = await book.visit(S, row(20)); assert.ok(got && "chat" in got); assert.deepEqual(got.chat, { machine: S, id: IDS.longChat, project: "/shop" });
  // Its mirror's own origin counts, a second row with the id, a saved list, and a chat that went.
  bell.chats.push({ id: IDS.shortChat, project: "/shop" }); assert.equal(wayOf(await book.visit(S, row(18))), "unclear"); bell.chats.pop();
  bell.chats.push({ id: "m1", origin: "mirror:x", mirror: { node: "x", origin: "team:prod" } }); bell.rows.unshift(raw(30, bell.rows[0]!.at, "done", "m1", "t")); await book.open(S); assert.equal(wayOf(book.way(S, row(30))), "read_only");
  bell.stale = true; assert.equal(wayOf(await book.visit(S, row(20))), "later"); bell.stale = false;
  for (const c of [TEAM_CHAT, HOSTED_CHAT]) { bell.rows.unshift(raw(40, bell.rows[0]!.at, "done", c, "t")); await book.open(S); assert.equal(wayOf(await book.visit(S, row(40))), "read_only"); bell.rows.shift(); }
  assert.ok(world.traffic.every((r) => r.method === "GET" && /^\/node\/api\/(notices|sessions)$/.test(r.path)), "only those two reads: no team list, no broad state");
});

test("N06 two desktops with the same numbers and chat id stay apart", async () => {
  const { book, row } = await demo(); await book.open(L);
  assert.equal(row(20).kind, "done"); assert.equal(row(20, L).kind, "parked");
  assert.equal(wayOf(book.way(L, row(20, L))), "gone", "Studio has that chat, Laptop doesn't"); assert.equal(wayOf(await book.visit(L, row(20))), "later", "nor does one's notice open at the other");
});

test("N07 a second press, the background, an unpaired desktop and a new pairing: a late answer opens nothing", async () => {
  const { book, row, world } = await demo(), r = row(20), first = book.visit(S, r);
  assert.equal(await book.visit(S, r), null); assert.equal(wayOf(await first), "chat");
  const left = book.visit(S, r); book.rest(); assert.equal(await left, null); assert.equal(book.fresh(S), false); assert.equal(wayOf(book.way(S, r)), "later");
  const late = book.open(S); book.forget(S); await late; assert.equal(book.get(S).feed, null);
  await book.open(S); const old = book.visit(S, r); book.forget(S); await world.pairing.forget({ nodeId: S }); world.pairNow(S, DEMO_PAIRING.studio.grant); await book.open(S); assert.equal(await old, null);
});

test("N08 silence keeps the last copy, says so and offers nothing; an answer brings it back", async () => {
  const { book, row, world, clock } = await demo(); world.down.add("lan"); await book.open(S);
  assert.equal(book.get(S).problem!.kind, "unreachable"); assert.equal(book.get(S).feed!.rows.length, 7); assert.equal(wayOf(book.way(S, row(20))), "later"); assert.equal(book.count([S]).fresh, false);
  assert.equal(why(await book.review(S)), "unreachable");
  world.down.clear(); await book.open(S); assert.equal(book.fresh(S), true);
  clock.step(n.FRESH_MS); assert.equal(book.fresh(S), false, "and it grows old by itself");
  world.desktop(S).lacks.add("notices"); await book.open(S); assert.equal(book.get(S).problem!.kind, "unavailable");
});

test("N09 lost access takes the notices at once, whichever request hears it", async () => {
  for (const by of ["open", "visit", "review", "send"] as const) for (const lose of ["level", "removed"] as const) {
    const { book, row, world, posts } = await demo(), r = row(20), p = plan(await book.review(S)), d = world.desktop(S);
    if (lose === "level") d.setLevel("run"); else d.removeDevice();
    if (by === "send") await book.send(p, YES); else if (by === "visit") await book.visit(S, r); else await book[by](S);
    assert.deepEqual([book.get(S).feed, book.get(S).problem!.kind], [null, lose === "level" ? "access" : "refused"], `${by} ${lose}`); assert.equal(posts().length, 0);
  }
  // An answer from before the loss that comes in after another request heard of it brings nothing back.
  for (const by of ["visit", "send", "look"] as const) {
    const { world, posts, clock } = await demo(false), gates: (() => void)[] = []; let hold = false;
    const slow: NodeLink = { async request(q) { const got = await world.link.request(q); if (hold) await new Promise<void>((ok) => { gates.push(ok); }); return got; } }, b = n.createNoticesBook(slow, clock.now);
    await b.open(S); const r = b.get(S).feed!.rows[0]!, mine = plan(await b.review(S)); if (by === "look") { world.lose("reply"); await b.send(mine, YES); }
    hold = true; const late = by === "visit" ? b.visit(S, r) : by === "send" ? b.send(mine, YES)! : b.look(S); while (!gates.length) await new Promise((ok) => setImmediate(ok));
    hold = false; world.desktop(S).setLevel("run"); await b.open(S); assert.equal(b.get(S).problem!.kind, "access"); gates[0]!(); const got = await late;
    assert.deepEqual([b.get(S).feed, b.get(S).problem!.kind, b.count([S]).known, posts().length], [null, "access", false, by === "look" ? 1 : 0], by); if (by === "visit") assert.equal(got, null);
    const kept = JSON.stringify([b.get(S), b.act(S)]); for (const x of [HIDDEN, "shop", IDS.longChat, "kind\":\"done", "subject", "fact"]) assert.ok(!kept.includes(x), `${by}: ${x} stays`);
    b.forget(S); assert.deepEqual([b.get(S).feed, b.act(S)], [null, null]);
  }
  const { book, world } = await demo(); world.impostors.add(S); await book.open(S); assert.equal(book.get(S).feed, null);
});

test("N10 marking: reviewed, checked again, sent once with those numbers only", async () => {
  const { book, bell, posts, bells } = await demo(); assert.equal(posts().length, 0, "looking marked nothing");
  const p = plan(await book.review(S)); assert.deepEqual(p.rows.map((r) => r.id), [20, 18, 17, 16, 15, 11]);
  bell.rows.unshift(raw(50, bell.rows[0]!.at, "done", "new", "Came meanwhile")); bell.rows.find((x) => x.id === 14)!.read = false; bell.odd = [{ id: 98, read: false }];   // new, older under 18, unreadable
  const going = book.send(p, YES); assert.ok(going); assert.equal(book.send(p, YES), null); assert.equal(why(await book.review(S)), "conflict");
  assert.deepEqual(await going, { phase: "done", nodeId: S, ids: [20, 18, 17, 16, 15, 11], n: 6 }); assert.equal(book.send(p, YES), null);
  assert.deepEqual(posts().map((r) => [r.nodeId, r.path, r.body]), [[S, "/node/api/notices", { op: "read", ids: [20, 18, 17, 16, 15, 11] }]]);
  assert.deepEqual(bell.rows.filter((r) => !r.read).map((r) => r.id), [50, 19, 14, 13], "a new one, the ask, the older one and the update keep theirs"); assert.equal(bells.get(L)!.rows[0]!.read, false);
  // Only a list `review` made goes out: not an empty one, a copy, or one turned to another desktop. And it can't be changed.
  book.settle(S); const q = plan(await book.review(S)), sent = posts().length; await book.open(L);
  for (const x of [{ nodeId: S, rows: [] }, { ...q }, { ...q, nodeId: L }, { nodeId: S, rows: [{ ...q.rows[0]!, id: NaN }] }]) assert.equal(book.send(x, YES), null);
  assert.throws(() => (q.rows as n.Notice[]).push(q.rows[0]!)); assert.equal(book.send(q, {} as typeof YES), null); assert.equal(posts().length, sent);
});

test("N11 changed, left or unpaired between the yes and the request: nothing is sent", async () => {
  for (const what of ["read there", "another kind", "background", "unpaired"] as const) {
    const { book, bell, posts, world } = await demo(), p = plan(await book.review(S));
    if (what === "read there") bell.mark([18]); if (what === "another kind") bell.rows[0]!.kind = "failed";
    const going = book.send(p, YES)!; if (what === "background") book.rest(); if (what === "unpaired") { book.forget(S); await world.pairing.forget({ nodeId: S }); }
    const a = await going; assert.equal(a.phase === "failed" && a.problem.kind, ["background", "unpaired"].includes(what) ? "stopped" : "changed", what); assert.equal(posts().length, 0, what);
  }
  const { book, bell } = await demo(), p = plan(await book.review(S)); let reads = 0;
  bell.meanwhile = (m) => { if (m === "POST" && !reads++) bell.mark([20, 18]); };
  const a = await book.send(p, YES)!; assert.equal(a.phase === "done" && a.n, 4); assert.match(n.ending(a, "Studio").body, /4 of 6/);
});

test("N12 a lost answer is never sent again; a look says how it is, also of one a newer notice hides", async () => {
  for (const what of ["reply", "request"] as const) {
    const { book, bell, posts, world } = await demo(), p = plan(await book.review(S)); world.lose(what);
    assert.equal((await book.send(p, YES)!).phase, "unsure"); assert.equal(why(await book.review(S)), "conflict");
    bell.rows.unshift(raw(60, bell.rows[0]!.at, "done", IDS.longChat, "Newer")); await book.look(S);
    const a = book.act(S)!; assert.equal(a.phase === "unsure" && a.left, what === "reply" ? 0 : 6); assert.equal(posts().length, 1);
    book.settle(S); assert.equal(book.act(S), null); assert.equal(why(await book.review(S)), "ok"); assert.equal(posts().length, 1);
  }
  const { world, clock } = await demo(false), odd: NodeLink = { request: async (r) => (r.method === "POST" ? { status: 200, body: { ok: true } } : world.link.request(r)) }, book = n.createNoticesBook(odd, clock.now);
  assert.equal((await book.send(plan(await book.review(S)), YES)!).phase, "unsure", "an answer without a number isn't a yes");
});

test("N13 every kind the desktop has has words here, and nothing of contract/ or a store is in what ships", () => {
  const code = ["shared/notices", "mobile/src/notices"].flatMap((d) => readdirSync(new URL(`../../${d}/`, import.meta.url)).map((f) => readFileSync(new URL(`../../${d}/${f}`, import.meta.url), "utf8"))).join("\n");
  assert.doesNotMatch(code, /from "[^"]*contract|AsyncStorage|console\.|Linking|Clipboard|selectable|setItem|expo-notifications|all: true/);
  for (const [k, asks] of Object.entries(kinds)) assert.equal(n.sayKind(k) === n.sayKind("nothing"), asks === "needs" || asks === "update", k);
  assert.equal(n.sayKind("constructor"), n.sayKind("nothing"));
});
