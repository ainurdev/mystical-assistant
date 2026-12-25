/**
 * node --test contract/rivendellJobs/rivendellJobs.check.ts
 *
 * answers.json is the independent side: real_answers.py got it from the bridge's own code. The
 * reader is played against it and the mock is held to it. The rest is behaviour, by an id each.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createDesktopClient, type Chats, type NodeLink, type Result, type Running } from "../../shared/node/index.ts";
import {
  acceptMeans, accessWords, boardOf, connectionName, createRivendellJobsClient, endsAccess, evidenceWords, gaps, kindName, latest, laneOf, meaning, plain, readRow, sameJob, stateWords, steps, titleOf, whyOf,
  type Board, type Job,
} from "../../shared/rivendellJobs/index.ts";
import { IDS, manualClock } from "../mock/index.ts";
import { createRivendellJobsDemo, JOBS } from "./mock.ts";

interface Said { name: string; level: string; method: string; path: string; status: number; body: any }
const { answers } = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[] };
const said = (name: string): Said => { const a = answers.find((x) => x.name === name); assert.ok(a, `no answer recorded for "${name}"`); return a; };
const val = <T>(r: Result<T>): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const kind = (r: Result<unknown>): string => (r.ok ? "ok" : r.problem.kind);

function demo(id: string = IDS.studio) {
  const clock = manualClock(), { world, jobs } = createRivendellJobsDemo({ clock, latencyMs: 0 });
  const c = createRivendellJobsClient(world.link, createDesktopClient(world.link, id));
  return { clock, world, c, there: jobs.get(id)!, desk: world.desktop(id), read: async (had?: Board | null) => val(await c.read(had)) };
}
const byChat = (b: Board, id: string): Job => { const j = b.jobs.find((x) => x.chatId === id); assert.ok(j, `no job in chat ${id}`); return j; };
const byRequest = (b: Board, r: string): Job => { const j = b.jobs.find((x) => x.request === r); assert.ok(j, `no job ${r}`); return j; };
const real = (queue: string, had: Board | null = null): Board =>
  boardOf({ nodeId: "n", level: "admin", queue: { rows: said(queue).body.queue }, chats: said("the chats at work").body as Chats, running: said("what is busy").body as Running }, had);

test("J01 the desktop's own rows: a turn, a teammate's, and one at work are three things", () => {
  const b = real("one runs, one waits its turn, one is a teammate's");
  assert.equal(b.unread, 0);
  assert.equal(byRequest(b, "i1").state, "queued");
  assert.equal(laneOf(byRequest(b, "i1")), "waits");
  assert.equal(byRequest(b, "r2").state, "offered");
  assert.equal(laneOf(byRequest(b, "r2")), "needs");
  // Its chat already has an end from an earlier request: what the queue says is now.
  assert.equal(byRequest(b, "r1").state, "between");
  for (const [state, want] of [["background", "running"], ["waiting", "running"], ["parked", "between"], ["something-newer", "between"]] as const) {
    const running = { awaiting: [], status: { [byRequest(b, "r1").chatId!]: { state } } } as unknown as Running;
    assert.equal(byRequest(boardOf({ nodeId: "n", level: "admin", queue: { rows: said("one runs, one waits its turn, one is a teammate's").body.queue }, chats: { sessions: [] }, running }, null), "r1").state, want, state);
  }
});

test("J02 the desktop's own endings: sent, failed, never arrived, and one that needs a person", () => {
  const b = real("an empty queue");
  assert.deepEqual(["r1", "i1", "n1", "d1", "h1"].map((r) => byRequest(b, r).state), ["sent", "person", "failed", "unreported", "open"]);
  assert.deepEqual(byRequest(b, "i1").why, { of: "person", rounds: 2 });
  assert.equal(laneOf(byRequest(b, "i1")), "look");
  assert.equal(laneOf(byRequest(b, "h1")), "needs", "no job any more, but its chat asks");
  assert.equal(byRequest(b, "h1").outside, true);
});

test("J03 after a yes, or when another bridge has it, the row is gone and nobody says why", () => {
  assert.deepEqual([said("the first yes").body, said("the second yes").body, said("a yes to one that another bridge has").body], [{ ok: true }, { ok: false }, { ok: true }]);
  const before = real("one runs, one waits its turn, one is a teammate's"), after = real("after the first yes: gone from the queue, and no run is listed", before);
  assert.equal(byRequest(after, "r2").state, "left");
  assert.match(meaning(byRequest(after, "r2"), "Studio")[0]!, /doesn't say which/);
  assert.equal(byRequest(real("after another bridge had it: nothing runs, and nothing says why", after), "r2").state, "left", "it stays not known");
});

test("J04 the mock answers as the desktop does", () => {
  const { desk, there, world } = demo(), at = { deviceId: desk.device!.id, route: "lan" as const }, ask = (p: string) => desk.handle(at, "GET", `/node/api/${p}`, undefined);
  const real2 = said("one runs, one waits its turn, one is a teammate's").body.queue as Record<string, unknown>[], mine = (ask("rivendell/queue").body as { queue: Record<string, unknown>[] }).queue;
  for (const status of ["held", "running"]) assert.deepEqual(Object.keys(mine.find((r) => r.status === status)!).sort(), Object.keys(real2.find((r) => r.status === status)!).sort());
  assert.equal(typeof (ask(`sessions/${JOBS.sent}`).body as any).session.job, typeof said("one job's chat").body.session.job);
  for (const level of ["run", "work"] as const) { desk.setLevel(level); assert.deepEqual(ask("rivendell/queue"), { status: said(`the queue at ${level}`).status, body: said(`the queue at ${level}`).body }); }
  desk.setLevel("admin"); there.installed = false;
  assert.deepEqual(ask("rivendell/queue"), { status: 404, body: said("the queue, without the plugin").body });
  assert.ok(world);
});

test("J05 the board of the demo, by lane, and what each may do", async () => {
  const { read } = demo(), b = await read(), of = (l: string) => b.jobs.filter((j) => laneOf(j) === l).map((j) => j.state);
  assert.deepEqual([of("needs").sort(), of("runs").sort(), of("waits"), of("look").sort()], [["offered", "question"], ["between", "running"], ["queued", "queued"], ["person", "unreported"]]);
  assert.equal(byChat(b, JOBS.first).earlier, true);
  assert.equal(byChat(b, JOBS.again).earlier, false);
  assert.equal(connectionName(b, byChat(b, JOBS.works)), "studio (333333)", "two connections have that name");
  assert.equal(connectionName(b, byChat(b, JOBS.sent)), "team");
  assert.match(accessWords(byRequest(b, "q2")), /every tool without asking.*locked instead/s);
  assert.match(accessWords(byChat(b, JOBS.outside)), /no tools/);
  assert.match(meaning(byRequest(b, "q2"), "Studio").join(" "), /starts by itself.*isn't waiting for permission/s);
  assert.equal(kindName("todolist", "recommendations"), "Recommendations");
  assert.ok(steps(byRequest(b, "q1"), "Studio")!.length && acceptMeans(byRequest(b, "q1"))[0]!.includes("accounts"));
  assert.equal(steps(byChat(b, JOBS.sent), "Studio"), null);
  assert.match(evidenceWords(byChat(b, JOBS.person))!, /doesn't load them/);
});

test("J06 nothing private leaves the reader: no link, no failure text, no batch", async () => {
  const text = JSON.stringify(await demo().read());
  for (const bad of ["http", "example.com", "secret-looking", "abc123", "/home/", "batch", "client wrote"]) assert.ok(!text.includes(bad), bad);
  const b = await demo().read();
  assert.deepEqual([titleOf(byChat(b, JOBS.outside)), titleOf(byChat(b, JOBS.failed))], ["Client health", "Newspaper · 2026-12-24"], "a title made from the prompt isn't used");
  assert.equal(plain("Fix https://example.com/a?token=b on www.example.com/x now"), "Fix [link] on [link] now");
  assert.equal(plain("a‮b\u0000\n  c"), "ab c");
  assert.equal([...plain("x".repeat(500))].length, 140);
  assert.deepEqual(whyOf("review", "Needs you: the checks of x still fail after 2 fix rounds."), { of: "other" }, "only an implementation has rounds");
});

test("J07 it only reads, asks nothing about connections, and has no way to answer", async () => {
  const { world, there, c, read } = demo(), b = await read();
  await c.check(byChat(b, JOBS.sent));
  assert.deepEqual([...new Set(world.traffic.map((r) => `${r.method} ${r.path.split("?")[0]}`))].sort(),
    ["GET /node/api/rivendell/queue", "GET /node/api/running", "GET /node/api/sessions", `GET /node/api/sessions/${JOBS.sent}`, "GET /node/info"].sort());
  assert.deepEqual([there.asked, Object.keys(c).sort()], [[], ["check", "nodeId", "read"]]);
});

test("J08 less access shows less, and says so; none shows nothing", async () => {
  const lap = demo(IDS.laptop), b = await lap.read();
  assert.deepEqual([b.queue, b.jobs.map((j) => j.state), b.jobs[0]!.chat], ["access", ["open"], null]);
  assert.match(gaps(b, "Laptop")[0]!, /needs full access/);
  assert.match(meaning(b.jobs[0]!, "Laptop")[0]!, /doesn't show whether it still runs/);
  assert.ok(!lap.world.traffic.some((r) => /rivendell|running/.test(r.path)), "not even asked");
  const s = demo(), had = await s.read();
  s.desk.setLevel("run");
  assert.equal(kind(await s.c.read(had)), "access");
  s.desk.setLevel("admin"); s.there.before("rivendell/queue", () => s.desk.setLevel("work"));
  const cut = await s.read(had);
  assert.deepEqual([cut.queue, cut.jobs.some((j) => j.state === "left")], ["access", false], "lowered in the middle: no queue isn't an empty one");
  s.desk.removeDevice();
  const gone = await s.c.read(had);
  assert.ok(!gone.ok && gone.problem.kind === "refused" && endsAccess(gone.problem));
});

test("J09 another machine, silence and an unpair in the middle are told apart, and nothing is sent again", async () => {
  const s = demo();
  s.world.impostors.add(IDS.studio);
  assert.equal(kind(await s.c.read()), "wrong_machine");
  s.world.impostors.clear(); s.world.down.add("lan");
  const off = await s.c.read();
  assert.ok(!off.ok && off.problem.kind === "unreachable" && !endsAccess(off.problem));
  s.world.down.clear();
  s.there.before("rivendell/queue", () => s.desk.removeDevice());
  assert.equal(kind(await s.c.read()), "refused");
  const t = demo(), queue = () => t.world.traffic.filter((r) => r.path.endsWith("rivendell/queue")).length;
  t.world.lose("reply", (r) => r.path.endsWith("rivendell/queue"));
  assert.equal(kind(await t.c.read()), "unreachable");
  assert.equal(queue(), 1);
});

test("J10 a job is followed from its place in line to its end", async () => {
  const { there, read } = demo(), id = "e".repeat(32), b0 = await read(), seen = byRequest(b0, "q2");
  const row = there.take("impl:q2"), b1 = await read(b0);
  assert.equal(sameJob(b1, seen)!.state, "left");
  there.begins(row, id, "Free delivery bar");
  const b2 = await read(b1);
  assert.deepEqual([sameJob(b2, seen)!.state, sameJob(b2, seen)!.chatId, b2.jobs.filter((j) => j.request === "q2").length], ["running", id, 1]);
  there.chatState(id, "permission");
  assert.equal(byChat(await read(b2), id).state, "approval");
  there.chatState(id, null);
  const b3 = await read(b2);
  assert.equal(byChat(b3, id).state, "between");
  assert.match(meaning(byChat(b3, id), "Studio").join(" "), /checks.*isn't finished/s);
  there.ends(id, "failed", "Needs you: the checks of https://example.com/pull/1 still fail after 1 fix round.\n\nlog");
  const end = sameJob(await read(b3), seen)!;
  assert.deepEqual([end.state, end.chatId], ["person", id]);
  assert.match(meaning(end, "Studio")[0]!, /1 round of fixes/);
  there.chatState(id, "working");
  assert.match(meaning(byChat(await read(), id), "Studio").at(-1)!, /doesn't change what Rivendell got/);
});

test("J11 the chat is looked at right before it opens", async () => {
  const { there, c, read, world } = demo(), b = await read(), j = byChat(b, JOBS.sent);
  assert.deepEqual(val(await c.check(j)), { nodeId: IDS.studio, chatId: JOBS.sent });
  there.reuse(JOBS.sent);
  assert.equal(kind(await c.check(j)), "conflict");
  there.removeChat(JOBS.sent);
  assert.equal(kind(await c.check(j)), "not_found");
  const n = world.traffic.length;
  assert.equal(kind(await c.check(byRequest(b, "q1"))), "not_found");
  assert.equal(world.traffic.length, n, "a job without a chat asks nothing");
});

test("J12 what can't be read is counted, and what isn't known is never called safe", async () => {
  const { there, read } = demo();
  const row = { instance_id: "11111111", instance: "team", key: "hologram:z1", kind: "hologram", request_id: "z1", slug: "x", label: "x", created_at: 1, status: "held", offered: false };
  there.odd = [row, { ...row, key: "review:z2", kind: "review", request_id: "z2", offered: undefined }, { ...row, key: "review:other" }, null, { ...row, key: "impl:z3", kind: "impl", request_id: "z3", status: "running" }];
  there.saved = true;
  const b = await read();
  assert.equal(b.unread, 3);
  assert.match(accessWords(byRequest(b, "z1")), /can't say what it may do/);
  assert.equal(kindName("hologram"), "A newer kind of job");
  assert.equal(kindName("constructor"), "A newer kind of job");
  assert.equal(byRequest(b, "z2").state, "waiting");
  assert.match(stateWords(byRequest(b, "z2")).text, /Not known/);
  assert.equal(gaps(b, "Studio").length, 2);
  there.installed = false;
  assert.deepEqual([(await read(b)).queue, (await read(b)).jobs.some((j) => j.state === "left")], ["missing", false]);
  assert.equal(readRow({ ...row, session_id: "../x", status: "running" }), null);
});

test("J13 the same request on two desktops, connections or kinds stays apart, and a third machine's isn't ours", async () => {
  const a = demo(), l = demo(IDS.laptop), b = await a.read(), other = await l.read(b);
  assert.ok(!other.jobs.some((j) => j.state === "left"), "another desktop's board isn't its past");
  const row = said("one runs, one waits its turn, one is a teammate's").body.queue[1];
  const two = boardOf({ nodeId: "n", level: "admin", queue: { rows: [row, { ...row, instance_id: "other000" }, { ...row, kind: "review", key: "review:i1" }] }, chats: { sessions: [] }, running: null }, null);
  assert.equal(new Set(two.jobs.map((j) => j.id)).size, 3);
  const far = { id: "f1", title: "t", project: "/x", origin: "mirror:n2", mirror: { node: "n2", origin: "rivendell:team" }, updated: 1, archived: 0 };
  const m = boardOf({ nodeId: "n", level: "work", queue: "access", chats: { sessions: [far] }, running: null }, null);
  assert.deepEqual([m.jobs.length, m.elsewhere], [0, 1]);
});

test("J14 an answer that isn't one is a problem, not an empty list", async () => {
  const { world } = demo(), bent: NodeLink = { ...world.link, request: async (r) => (r.path.endsWith("rivendell/queue") ? { status: 200, body: { queue: "none" } } : world.link.request(r)) };
  assert.equal(kind(await createRivendellJobsClient(bent, createDesktopClient(bent, IDS.studio)).read()), "desktop");
});

test("J15 a chat opens only on the same desktop, connection, kind and request", async () => {
  const { there, c, read, world } = demo(), b = await read(), j = byChat(b, JOBS.works), was = { instance: "33333333", kind: "changelog", request: "r2" };
  assert.equal(kind(await c.check(j)), "ok");
  // The other connection has the same name, so the chat's origin stays the same.
  for (const to of [{ instance: "22222222" }, { request: "r99" }, { kind: "news" }, { instance: undefined }]) {
    there.refile(JOBS.works, to);
    assert.equal(kind(await c.check(j)), "conflict", JSON.stringify(to));
    there.refile(JOBS.works, was);
  }
  const lap = demo(IDS.laptop), n = lap.world.traffic.length;
  assert.equal(kind(await lap.c.check(j)), "conflict");
  assert.equal(lap.world.traffic.length, n, "another desktop's job asks nothing");
  assert.equal(sameJob(await lap.read(), j), null);
  world.traffic.length = 0;
  await c.check(j);
  assert.deepEqual(world.traffic.map((r) => `${r.method} ${r.path}`), ["GET /node/info", `GET /node/api/sessions/${JOBS.works}?tail=1`]);
});

test("J16 a row whose chat is another connection's borrows nothing from it, and doesn't open it", async () => {
  const { there, c, read } = demo();
  there.refile(JOBS.works, { instance: "22222222" });
  const b = await read(), row = b.jobs.find((j) => j.connection.id === "33333333" && j.request === "r2")!, chat = b.jobs.find((j) => j.connection.id === "22222222" && j.request === "r2")!;
  assert.deepEqual([row.filed, row.origin, chat.state], [null, null, "open"]);
  assert.equal(kind(await c.check(row)), "conflict");
  // Older records have no connection id: two names stay two jobs.
  const old = (id: string, name: string) => ({ id, title: "x", project: "/", origin: `rivendell:${name}`, updated: 1, archived: 0, job: { kind: "review", request: "r1" } });
  const two = boardOf({ nodeId: "n", level: "work", queue: "access", chats: { sessions: [old("a", "team"), old("b", "studio")] } as unknown as Chats, running: null }, null);
  assert.ok(two.jobs.every((j) => !j.earlier));
});

test("J17 a later round goes on in the first one's chat, and that chat opens", async () => {
  const { there, c, read } = demo(), row = there.take("impl:q2");
  there.begins({ ...row, request_id: "r4" }, "f".repeat(32), "First round");
  there.odd = [{ instance_id: row.instance_id, instance: "team", key: "impl:r5b", kind: "impl", request_id: "r5b", slug: "x", label: "x", link: null, created_at: 1, status: "running", session_id: JOBS.person }];
  const j = byRequest(await read(), "r5b");
  assert.deepEqual([j.filed?.request, kind(await c.check(j))], ["r5", "ok"]);
});

test("J18 access that ends right before a press is found by the press, and a late reply counts for nothing", async () => {
  const s = demo(), j = byChat(await s.read(), JOBS.sent);
  s.desk.setLevel("run");
  const low = await s.c.check(j);
  assert.ok(!low.ok && low.problem.kind === "access" && endsAccess(low.problem));
  assert.ok(!s.world.traffic.some((r) => r.path.includes(JOBS.sent)), "the chat isn't even asked for");
  s.desk.setLevel("admin");
  s.there.before(`sessions/${JOBS.sent}`, () => s.desk.removeDevice());
  assert.equal(kind(await s.c.check(j)), "refused");

  const only = latest(), opened: string[] = [];
  const press = async (id: string, reply: Promise<void>) => { if (only.busy) return; const mine = only.begin(); await reply; if (only.finish(mine)) opened.push(id); };
  let go!: () => void;
  const slow = new Promise<void>((ok) => { go = ok; }), first = press("late", slow);
  await press("second tap", Promise.resolve());
  only.cancel();      // closed, in the background, another desktop, or the access ended
  await press("new", Promise.resolve());
  go(); await first;
  assert.deepEqual(opened, ["new"]);
});

test("J19 a list with something unreadable in it is a problem, not a stuck panel", async () => {
  const { world } = demo(), bent: NodeLink = { ...world.link, request: async (r) => (r.path.endsWith("/sessions") ? { status: 200, body: { sessions: [null] } } : world.link.request(r)) };
  assert.equal(kind(await createRivendellJobsClient(bent, createDesktopClient(bent, IDS.studio)).read()), "desktop");
});
