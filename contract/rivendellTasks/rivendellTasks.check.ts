/**
 * node --test contract/rivendellTasks/rivendellTasks.check.ts
 *
 * answers.json is the independent side: the real handlers of 89bc66d1 wrote it. The mock is played against
 * it, the readers read it, and the rest is behaviour against the mock.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import { branchLine, branchOf, createTasks, createTasksClient, detailOf, dueLine, groupsOf, listOf, orderOf, LIST_PRESS, refOf, sayTasksProblem, wideLine, workWords, type BoardTask, type Draft, type ListPress, type TasksDesk, type WorkReview } from "../../shared/rivendellTasks/index.ts";
import { createDesktopClient, type LinkRequest } from "../../shared/node/index.ts";
import { IDS, manualClock } from "../mock/index.ts";
import { createTasksDemo, TASK_BRANCH, TASK_CHATS } from "./mock.ts";

type Body = Record<string, any>;
interface Entry { name: string; level: "run" | "work" | "admin"; path: string; asked: string[]; status: number; body: Body }
const LOG = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as Entry[];
const entry = (name: string): Entry => { const e = LOG.find((x) => x.name === name); assert.ok(e, name); return e; };
const said = (name: string): Body => entry(name).body;
const BANK = /BANK-1|bank/i;

test("the mock answers what the real handlers answered, request for request", () => {
  const { world, tasks } = createTasksDemo({ clock: manualClock() }), d = world.desktop(IDS.studio), m = tasks.get(IDS.studio)!, from = { deviceId: d.device!.id, route: "lan" as const };
  const bare = (x: Body) => { const { instance_id: _i, session_id: _s, stale: _t, run: _r, project_dir: _p, ...rest } = x; return rest; };
  const wide = said("the list where nothing is linked"), of = (p: string, board: string) => ({ projects: wide.projects.filter((x: Body) => x.id === p).map(bare), tasks: wide.tasks.filter((x: Body) => x.projectName === board).map(bare) });
  m.boards = { "sample/shop": of("p-shop", "Shop board"), "other/bank": of("p-bank", "Bank board") };
  m.details = { "t-12": said("a task"), "t-13": said("a task with its spec in this repository"), "t-14": said("a task with its spec elsewhere") };
  m.ran.clear(); m.work.add("main");
  d.spec.projects.push("/plain"); m.repos.set("/plain", null);
  // The mock names what was asked in its own short way.
  const short = (s: string) => s.replace("/plugin/tasks?repository=", "tasks ").replace("/plugin/projects", "projects").replace(/^\/mcp .*"(?:taskId|projectId)": "([^"]+)".*"get_(task|todolist)".*$/, "$2 $1");
  const plain = (x: unknown) => JSON.parse(JSON.stringify(x, (k, v) => (["since", "merged"].includes(k) ? undefined : v)));
  for (const e of LOG) {
    m.installed = !/integration off/.test(e.name); m.connected = !/no connection on/.test(e.name);
    m.trouble = /token refused/.test(e.name) ? "token_rejected" : /last known|Rivendell away/.test(e.name) ? "unreachable" : null;
    if (e.name === "the list, with Rivendell away") (m as unknown as { last: Map<string, unknown> }).last.clear();
    m.club = /two connections|other connection/.test(e.name) ? { board: { projects: [{ id: "p-club", name: "Book club", url: "https://rivendell.example/projects/p-club" }], tasks: said("the list of two connections").tasks.filter((x: Body) => x.instance_id === "c-club").map(bare) }, details: { "t-12": said("a task of the other connection") } } : null;
    if (/link went away/.test(e.name)) m.boards["sample/shop"] = { projects: [], tasks: [] };
    d.setLevel(e.level);
    m.asked.length = 0;
    const got = d.handle(from, "GET", e.path, undefined);
    if (e.path.includes("sessions/") && got.status === 200) { const s = (got.body as Body).session; assert.deepEqual([s.id, s.title, s.project, s.cwd], [e.body.session.id, e.body.session.title, e.body.session.project, e.body.session.cwd]); continue; }
    assert.deepEqual([e.name, got.status, plain(got.body)], [e.name, e.status, plain(e.body)]);
    if (/^the (list|task|branch)/.test(e.name) || !m.trouble) {
      const asks = e.asked.map(short), mine = [...m.asked];
      // The desktop remembers the wide list of projects for a minute.
      assert.deepEqual([e.name, mine.filter((x) => x !== "projects")], [e.name, asks.filter((x) => x !== "projects")]);
    }
  }
  assert.deepEqual(m.writes, []);
});

test("the real desktop reads other projects when none links the repository, and the reader keeps nothing of it", () => {
  assert.ok(entry("the list where nothing is linked").asked.some((a) => a.includes("other/bank")));
  assert.ok(!LOG.filter((e) => e.path.includes("taskstate")).some((e) => e.asked.some((a) => a.includes("other/bank") || a === "/plugin/projects")));
  assert.deepEqual(listOf(said("the list where nothing is linked")), { ok: false, why: "unlinked" });
  assert.deepEqual(listOf(said("the list without a remote")), { ok: false, why: "no_remote" });
  // The same repository, once its link is gone: a second read of a list that was fine reaches everywhere too. The branch's doesn't.
  assert.ok(entry("the list after its link went away").asked.some((a) => a.includes("other/bank")) && BANK.test(JSON.stringify(said("the list after its link went away"))));
  assert.deepEqual([listOf(said("the list after its link went away")), entry("the branch's task after the link went away").asked, said("the branch's task after the link went away")], [{ ok: false, why: "unlinked" }, [], { task: null }]);
  // Also if the mark were missing or of another kind.
  const { everywhere: _, ...unmarked } = said("the list where nothing is linked");
  assert.deepEqual([listOf(unmarked), listOf({ ...unmarked, tasks: [], everywhere: "yes" })], [{ ok: false, why: "unlinked" }, { ok: false, why: "unlinked" }]);
});

test("the readers take the real answers, and leave out what can't be shown honestly", () => {
  const l = listOf(said("the list"));
  assert.ok(l?.ok);
  assert.deepEqual([l.list.repos, l.list.projects.map((p) => p.name), l.list.connections, l.list.left], [["sample/shop"], ["Sample shop"], [{ id: "c-work", name: "Work", trouble: null }], 0]);
  assert.deepEqual(l.list.tasks.map((t) => [refOf(t), t.key, t.board, t.column, t.mine, t.request?.status ?? null]), [["c-work|t-12", "SHOP-12", "Shop board", "In progress", true, null], ["c-work|t-13", "SHOP-13", "Shop board", "Backlog", true, null], ["c-work|t-14", null, "Shop board", null, false, "done"]]);
  assert.deepEqual(listOf(said("the list with no connection on")), { ok: false, why: "off" });
  assert.deepEqual([listOf(said("the list, with Rivendell away")), listOf(said("the list, with the token refused"))].map((x) => x && !x.ok && x.why === "failed" && x.connections[0]!.trouble), ["unreachable", "token"]);
  const known = listOf(said("the list, last known"));
  assert.ok(known?.ok && known.list.tasks.every((t) => t.stale) && known.list.connections[0]!.trouble === "unreachable");
  const row = said("the list").tasks[0], odd = listOf({ ...said("the list"), tasks: [row, row, 7, { ...row, id: "../x" }, { ...row, id: "t-1", instance_id: "c-other" }, { ...row, id: "t-2", name: "‮ab\u0007c\n d", key: "see here", url: "javascript:x", htmlUrl: "https://a@b.example/x" }] });
  assert.ok(odd?.ok);
  assert.deepEqual([odd.list.left, odd.list.tasks[1]!.name, odd.list.tasks[1]!.key, odd.list.tasks[1]!.url, odd.list.tasks[1]!.boardUrl], [4, "abc d", null, null, null]);
  assert.equal(listOf({ tasks: "many" }), null);
  assert.deepEqual([branchOf(said("the branch's task"))?.task?.key, branchOf(said("the task of a branch without one"))?.task?.state, branchOf(said("the branch's task where nothing is linked")), branchOf({ task: { state: "odd" } })], ["SHOP-12", "none", { task: null }, null]);
  assert.deepEqual(orderOf(said("the todolist")), ["t-13"]);
  const words = { number: 7, url: "https://github.com/other/bank/issues/7", title: "T", state: "OPEN", body: "B" };
  assert.deepEqual(detailOf({ description: null, spec: words }, ["sample/shop"])!.spec, { ref: "other/bank#7", url: words.url, elsewhere: true, title: null, state: null, opening: null });
  assert.equal(detailOf({ description: null, spec: words }, ["Other/Bank"])!.spec!.opening, "B");
  assert.deepEqual([dueLine("20261224", new Date(2026, 11, 25, 23)), dueLine("2026-12-25T23:30:00Z", new Date(2026, 11, 25, 1)), dueLine(null, new Date())], ["1 day late", "Due today", null]);
});

test("the words are the desktop's own", () => {
  const src = readFileSync(new URL("../../bridge/dashboard/web/src/lib/rivendelltasks.ts", import.meta.url), "utf8"), at = src.indexOf("export function workPrompt"), body = src.slice(at, src.indexOf("\n}\n", at) + 3).replace("export ", "");
  const desktop = new Function(`${stripTypeScriptTypes(body)}; return workPrompt;`)() as (t: Body, d: Body | null) => string;
  const l = listOf(said("the list"));
  assert.ok(l?.ok);
  for (const [i, name] of ["a task", "a task with its spec in this repository", "a task with its spec elsewhere"].entries()) {
    const raw = said("the list").tasks[i] as Body, t: BoardTask = l.list.tasks[i]!;
    assert.equal(workWords(t, null), desktop(raw, null));
    for (const d of [said(name), { ...said(name), spec: null, description: "é".repeat(1600) }]) assert.equal(workWords(t, detailOf(d, l.list.repos)), desktop(raw, d));
  }
});

// ── Behaviour ────────────────────────────────────────────────────────────────

const asksRivendell = (rs: readonly LinkRequest[]) => rs.filter((r) => r.path.startsWith("/node/api/rivendell"));
function demo(chat: string = TASK_CHATS.main) {
  const { world, tasks } = createTasksDemo({ clock: manualClock() }), book = createTasks({ link: world.link, desktop: (id) => createDesktopClient(world.link, id) });
  return { world, book, d: world.desktop(IDS.studio), rv: tasks.get(IDS.studio)!, desk: book.open(IDS.studio, chat) };
}
async function listing(desk: TasksDesk) { await desk.find(); await desk.agree(desk.get().place!); }
async function reviewing(desk: TasksDesk, whole = true): Promise<WorkReview> {
  await listing(desk);
  desk.openTask("c-work|t-12");
  if (whole) await desk.readDetail();
  assert.deepEqual(await desk.review(), { ok: true, value: true });
  return desk.get().review!;
}
const never: Draft = () => assert.fail("words were handed over");
async function pokeAll(desk: TasksDesk, old?: { place?: WorkReview["place"]; review?: WorkReview }) {
  await desk.checkBranch(); await desk.refresh(); await desk.readOrder(); desk.openTask("c-work|t-12"); await desk.readDetail(); await desk.review();
  if (old?.place) await desk.agree(old.place);
  if (old?.review) await desk.confirm(old.review, never);
}

test("nothing is asked before a press, and no list before a yes to the place on screen", async () => {
  const { world, book, desk, rv } = demo();
  await pokeAll(desk);
  book.suspend(); book.saw(IDS.studio, "admin");
  assert.equal(world.traffic.length, 0);
  await desk.find();
  const place = desk.get().place!;
  assert.deepEqual([place.desktop, place.project, place.folder, place.chatBranch, rv.asked, asksRivendell(world.traffic)], ["Studio", "/shop", "/home/you/work/shop", "main", [], []]);
  assert.match(wideLine(place, "first"), /every project/);
  await desk.refresh(); await desk.readOrder(); await desk.agree({ ...place });
  assert.deepEqual(asksRivendell(world.traffic), []);
  await desk.agree(place);
  assert.deepEqual([rv.asked, desk.get().listed?.tasks.length, desk.get().fresh], [["tasks sample/shop"], 8, true]);
  assert.ok(world.traffic.every((r) => r.method === "GET"));
  assert.deepEqual(groupsOf(desk.get().listed!.tasks).map((g) => [g.id, g.tasks.map((t) => t.id)]), [["needs", ["t-18"]], ["moving", ["t-12", "t-17"]], ["yours", ["t-13", "t-16"]], ["team", ["t-19"]], ["done", ["t-14"]], ["later", ["t-20"]]]);
  rv.order.items.push({ id: "i3", title: "Elsewhere", links: [{ type: "TASK", id: "t-90" }] });      // no task of this list: not kept
  await desk.readOrder();
  assert.deepEqual([desk.get().order, groupsOf(desk.get().listed!.tasks, desk.get().order!, "voucher").map((g) => g.tasks.length)], [["c-work|t-13"], [1]]);
});

test("the branch's task stays inside this repository, also where no board links it", async () => {
  const w = demo(TASK_CHATS.worktree);
  await w.desk.find(); await w.desk.checkBranch();
  assert.deepEqual([w.desk.get().branch?.key, w.desk.get().place!.chatBranch, w.rv.asked], ["SHOP-12", TASK_BRANCH, ["tasks sample/shop"]]);
  assert.match(branchLine(w.desk.get().branch!, w.desk.get().place!), /goes with the key SHOP-12\. The first task with that key that Studio remembers/);
  const u = demo(TASK_CHATS.unlinked);
  await u.desk.find(); await u.desk.checkBranch();
  assert.deepEqual([u.desk.get().branch, u.rv.asked, u.desk.get().agreed], [null, ["tasks sample/notes"], false]);
});

test("an answer about every project is thrown away, and takes the yes with it", async () => {
  const { desk, rv, world } = demo(TASK_CHATS.unlinked);
  const seen: string[] = [];
  desk.subscribe(() => seen.push(JSON.stringify(desk.get())));
  await listing(desk);
  const v = desk.get(), p = v.problem!;
  assert.deepEqual([p.kind === "no_list" && p.why, v.agreed, v.listed, rv.asked.includes("tasks other/bank")], ["unlinked", false, null, true]);
  assert.ok(!seen.some((s) => BANK.test(s)) && !BANK.test(sayTasksProblem(p, "Studio")));
  const n = asksRivendell(world.traffic).length;
  await desk.refresh(); await desk.readOrder(); desk.openTask("c-work|t-90"); await desk.review();
  assert.deepEqual([asksRivendell(world.traffic).length, desk.get().open], [n, null]);
  // The link goes away while a task of it is open.
  const x = demo();
  await reviewing(x.desk);
  delete x.rv.boards["sample/shop"];
  const got = await x.desk.confirm(x.desk.get().review!, never);
  assert.ok(!got.ok && got.problem.kind === "no_list");
  assert.deepEqual([x.desk.get().listed, x.desk.get().open, x.desk.get().review, x.desk.get().agreed], [null, null, null, false]);
});

test("each press that can reach every project says so first, and lets one such read through", async () => {
  const screens = ["RivendellTasks", "TaskPage"].map((n) => readFileSync(new URL(`../../mobile/src/rivendellTasks/${n}.tsx`, import.meta.url), "utf8")).join("\n");
  const lists = (x: ReturnType<typeof demo>) => x.world.traffic.filter((r) => r.path.startsWith("/node/api/rivendell/tasks?")).length;
  const presses: [ListPress, string, (x: ReturnType<typeof demo>, r: WorkReview | null) => Promise<unknown>, number][] = [
    ["first", "desk.agree(place)", (x) => x.desk.agree(x.desk.get().place!), 0], ["again", "desk.refresh()", (x) => x.desk.refresh(), 1],
    ["work", "desk.review()", (x) => x.desk.review(), 1], ["put", "go()", (x, r) => x.desk.confirm(r!, never), 2]];
  for (const [name, call, press, before] of presses) {
    // On the screen the words stand right above the one button that makes this read.
    const told = screens.split("<Told ").slice(1).map((p) => p.slice(0, p.indexOf("/>"))).filter((p) => p.includes(call));
    assert.deepEqual([name, told.length, told[0]?.includes(`", "${name}")`) || told[0]?.includes(`, "${name}")`), told[0]?.includes(`LIST_PRESS.${name}`), screens.split(call).length - 1], [name, 1, true, true, 1]);
    for (const when of ["before", "while"] as const) {
      const x = demo(), seen: string[] = [], gone = () => { delete x.rv.boards["sample/shop"]; };
      x.desk.subscribe(() => seen.push(JSON.stringify(x.desk.get())));
      await x.desk.find();
      let r: WorkReview | null = null;
      if (name !== "first") { await x.desk.agree(x.desk.get().place!); x.desk.openTask("c-work|t-12"); }
      if (name === "put") { await x.desk.readDetail(); await x.desk.review(); r = x.desk.get().review; }
      const place = x.desk.get().place!, words = wideLine(place, name);
      assert.ok(words.includes(`“${LIST_PRESS[name]}”`) && /at that moment, Studio fetches the open tasks of every project .* sends them to this phone/.test(words));
      assert.deepEqual([name, when, lists(x), x.rv.asked.some((a) => BANK.test(a))], [name, when, before, false]);
      if (when === "before") gone(); else x.rv.before("rivendell/tasks", gone);
      await press(x, r);
      const v = x.desk.get();
      assert.deepEqual([name, when, lists(x), x.rv.asked.includes("tasks other/bank")], [name, when, before + 1, true]);
      assert.deepEqual([v.agreed, v.listed, v.open, v.review, v.order, v.drafted, v.busy], [false, null, null, null, null, false, null]);
      assert.ok(!seen.some((s) => BANK.test(s)) && !BANK.test(JSON.stringify(v)));
      await pokeAll(x.desk, r ? { review: r } : undefined);                    // nothing left over lets a second one through
      assert.deepEqual([name, when, lists(x)], [name, when, before + 1]);
    }
  }
});

test("one id and key on two connections are two tasks, all the way to the words", async () => {
  const x = demo(TASK_CHATS.worktree), two = said("the list of two connections");
  assert.deepEqual(two.tasks.filter((t: Body) => t.key === "SHOP-12").map((t: Body) => [t.instance_id, t.id]), [["c-work", "t-12"], ["c-club", "t-12"]]);
  assert.equal(said("the branch's task, with two connections").task.title, "Let a basket hold ten things");      // the desktop names the first
  x.rv.club = { board: { projects: [{ id: "p-club", name: "Book club" }], tasks: [{ id: "t-12", key: "SHOP-12", name: "Buy more chairs", projectName: "Club board", assignees: [], implementation: null }] }, details: { "t-12": said("a task of the other connection") } };
  await listing(x.desk); await x.desk.checkBranch();
  const says = branchLine(x.desk.get().branch!, x.desk.get().place!, x.desk.get().listed);
  assert.match(says, /2 tasks in this list have it, so it doesn't say which: .*Shop board \(connection Work\); .*“Buy more chairs”, on Club board \(connection Club\)/);
  assert.match(branchLine(x.desk.get().branch!, x.desk.get().place!), /Another connection or board can use the same key/);
  x.desk.openTask("c-club|t-12"); await x.desk.readDetail(); await x.desk.review();
  const r = x.desk.get().review!;
  assert.deepEqual([r.task.name, r.connection, r.projects, r.repos, r.detail?.description, r.text.includes("basket")], ["Buy more chairs", "Club", ["Book club"], ["sample/shop"], "Six of them.", false]);
  x.rv.club = null;                                                            // its twin on the other connection doesn't stand in for it
  assert.ok(!(await x.desk.confirm(r, never)).ok);
  assert.equal(x.desk.get().review, null);
});

test("two connections with one name are told apart, everywhere a connection is named", () => {
  const raw = said("the list of two connections"), named = (id: string, name: string): Body => ({ ...raw, links: raw.links.map((l: Body) => ({ ...l, instance: name, instance_id: l.instance_id === "c-club" ? id : l.instance_id })),
    projects: raw.projects.map((p: Body) => ({ ...p, instance_id: p.instance_id === "c-club" ? id : p.instance_id })), tasks: raw.tasks.map((t: Body) => ({ ...t, instance_id: t.instance_id === "c-club" ? id : t.instance_id })) });
  const names = (b: Body) => { const l = listOf(b); assert.ok(l?.ok); return l.list.connections.map((c) => c.name); };
  assert.deepEqual([names(raw), names(named("c-club", "Work")), names(named("c-work2", "Work"))], [["Work", "Club"], ["Work (c-work)", "Work (c-club)"], ["Work (c-work)", "Work (c-work2)"]]);
  const l = listOf(named("c-club", "Work"));
  assert.ok(l?.ok);
  assert.match(branchLine(branchOf(said("the branch's task"))!.task, { desktop: "Studio", chatBranch: TASK_BRANCH } as WorkReview["place"], l.list), /connection Work \(c-work\)\).*connection Work \(c-club\)\)/);
  const failed = listOf({ ...named("c-club", "Work"), projects: [], tasks: [], errors: ["c-work", "c-club"].map((instance_id) => ({ instance_id, instance: "Work", error: "unreachable" })) });
  assert.ok(failed && !failed.ok && failed.why === "failed");
  assert.deepEqual(failed.connections.map((c) => c.name), ["Work (c-work)", "Work (c-club)"]);
});

test("reviewed words are handed over once, after all of it was read again", async () => {
  const { desk, rv, world } = demo(), r = await reviewing(desk), put: string[] = [];
  assert.deepEqual([r.agent, r.mode, r.free, r.task.key, r.place.chat], ["claude", "auto", "no", "SHOP-12", "Plan the basket"]);
  assert.match(r.text, /^Rivendell task: Let a basket hold ten things\n.*Put SHOP-12 in the branch name.*A basket stops at nine/s);
  const before = rv.asked.length, draft: Draft = (d) => { put.push(`${d.nodeId === IDS.studio} ${d.chatId === TASK_CHATS.main} ${d.text === r.text}`); return "placed"; };
  const both = await Promise.all([desk.confirm(r, draft), desk.confirm(r, draft)]);
  assert.deepEqual([both.map((x) => x.ok), put, desk.get().drafted, desk.get().review, rv.asked.slice(before)], [[true, false], ["true true true"], true, null, ["tasks sample/shop", "task t-12"]]);
  assert.ok(!(await desk.confirm(r, never)).ok);
  // The one POST is the app's own read of the chat's mode: a chat id and nothing to save.
  assert.deepEqual([...new Set(world.traffic.filter((q) => q.method !== "GET").map((q) => `${q.path} ${JSON.stringify(q.body)}`))], [`/node/api/session/settings {"session_id":"${TASK_CHATS.main}"}`]);
  assert.deepEqual(rv.writes, []);
  // The chat's row comes with this project's chats, not with everybody's.
  assert.deepEqual([...new Set(world.traffic.map((q) => q.path).filter((p) => /\/sessions(\?|$)/.test(p)))], ["/node/api/sessions?project=%2Fshop"]);
});

test("a message box that isn't free, or a changed task, chat or mode, hands over nothing", async () => {
  for (const [answer, what] of [["occupied", /isn't free/], ["failed", /couldn't be put/]] as const) {
    const { desk } = demo(), r = await reviewing(desk), got = await desk.confirm(r, () => answer);
    assert.ok(!got.ok && what.test(sayTasksProblem(got.problem, "Studio")) && desk.get().review === r && !desk.get().drafted);
  }
  const thrown = demo(), tr = await reviewing(thrown.desk);
  assert.ok(!(await thrown.desk.confirm(tr, () => { throw new Error("x"); })).ok && thrown.desk.get().busy === null);
  type X = ReturnType<typeof demo>;
  const changes: [string, (x: X) => void][] = [
    ["title", (x) => { x.rv.task("t-12").name = "Something else"; }], ["description", (x) => { x.rv.details["t-12"]!.description = "Other words"; }], ["key", (x) => { x.rv.task("t-12").key = "SHOP-99"; }],
    ["an agent took it", (x) => { x.rv.task("t-12").implementation = { id: "r", status: "PENDING" }; }], ["gone", (x) => { x.rv.boards["sample/shop"]!.tasks.shift(); }], ["last known", (x) => { x.rv.trouble = "unreachable"; }],
    ["repository", (x) => { x.rv.boards["sample/other"] = x.rv.boards["sample/shop"]!; x.rv.repos.set("/shop", "sample/other"); }], ["Rivendell project", (x) => { x.rv.boards["sample/shop"]!.projects[0]!.name = "Another shop"; }],
    ["mode not told", (x) => x.world.lose("reply", (q) => q.path.endsWith("session/settings"))],
    ["mode", (x) => { assert.equal(x.d.handle({ deviceId: x.d.device!.id, route: "lan" }, "POST", "/node/api/session/settings", { session_id: TASK_CHATS.main, permission_mode: "bypassPermissions" }).status, 200); }], ["folder", (x) => { x.rv.cwd.set(TASK_CHATS.main, x.rv.cwd.get(TASK_CHATS.worktree)!); }],
    ["access", (x) => x.d.setLevel("work")], ["removed", (x) => x.d.removeDevice()], ["another machine", (x) => { x.world.impostors.add(IDS.studio); }], ["integration off", (x) => { x.rv.installed = false; }]];
  for (const [name, act] of changes) {
    const x = demo(), r = await reviewing(x.desk);
    act(x);
    const got = await x.desk.confirm(r, never);
    assert.ok(!got.ok, name);
    assert.ok(x.desk.get().review !== r && !x.desk.get().drafted, name);
    if (["access", "removed", "another machine", "folder"].includes(name)) assert.deepEqual([name, x.desk.get().listed, x.desk.get().open, x.desk.get().place], [name, null, null, null]);
  }
});

test("leaving, unpairing or closing ends a visit: no more requests, no late answer, no words", async () => {
  type X = ReturnType<typeof demo>;
  const ends: [string, (x: X) => void][] = [["app left", (x) => x.book.suspend()], ["level not known", (x) => x.book.saw(IDS.studio, null)], ["less access", (x) => x.book.saw(IDS.studio, "work")], ["unpaired", (x) => x.book.forget(IDS.studio)], ["all unpaired", (x) => x.book.forget(null)], ["no", (x) => x.desk.decline()], ["closed", (x) => x.desk.close()]];
  for (const [name, act] of ends) {
    const x = demo(), review = await reviewing(x.desk), place = x.desk.get().place!;
    act(x);
    const n = x.world.traffic.length, v = x.desk.get();
    assert.deepEqual([name, v.place, v.listed, v.open, v.review, v.agreed], [name, null, null, null, null, false]);
    await pokeAll(x.desk, { place, review });
    assert.equal(x.world.traffic.length, n, name);
    // Halfway: while the list is read again for the hand-over.
    const y = demo(), r = await reviewing(y.desk);
    let sent = 0;
    y.rv.before("rivendell/task", () => { act(y); sent = y.world.traffic.length; });
    const got = await y.desk.confirm(r, never);
    assert.ok(!got.ok && y.desk.get().listed === null, name);
    assert.ok(asksRivendell(y.world.traffic.slice(sent)).length === 0, name);
  }
  // Another chat is opened while the words of this one are checked.
  const s = demo(), sr = await reviewing(s.desk);
  let other: TasksDesk | null = null;
  s.rv.before("rivendell/task", () => { s.desk.close(); other = s.book.open(IDS.studio, TASK_CHATS.worktree); });
  assert.ok(!(await s.desk.confirm(sr, never)).ok);
  const o = other as TasksDesk | null, asked = s.world.traffic.length;
  assert.ok(!(await o!.confirm(sr, never)).ok);
  assert.deepEqual([o!.get().chatId, o!.get().place, o!.get().listed, o!.get().review, s.world.traffic.length], [TASK_CHATS.worktree, null, null, null, asked]);
  // Another task is opened while the first is on its way.
  const z = demo();
  await listing(z.desk);
  z.desk.openTask("c-work|t-12");
  const slow = z.desk.readDetail();
  z.desk.closeTask(); z.desk.openTask("c-work|t-13");
  await slow;
  assert.deepEqual([z.desk.get().open?.task.id, z.desk.get().open?.detail, z.desk.get().busy], ["t-13", null, null]);
});

test("silence keeps the last read and says so; where the checkout can't be told, nothing is asked", async () => {
  const { desk, world } = demo();
  await listing(desk);
  world.lose("reply", (r) => r.path.includes("rivendell/tasks"));
  await desk.refresh();
  assert.deepEqual([desk.get().listed?.tasks.length, desk.get().fresh, desk.get().problem !== null], [8, false, true]);
  await desk.refresh();
  assert.deepEqual([desk.get().fresh, desk.get().problem], [true, null]);
  const x = demo();
  x.rv.cwd.set(TASK_CHATS.main, "/home/you/work/elsewhere");
  await listing(x.desk);
  assert.deepEqual([x.desk.get().problem?.kind, asksRivendell(x.world.traffic)], ["place", []]);
  // An answer from an id nobody listed can't be asked for: ids come only from the list, one request each.
  const seen: LinkRequest[] = [], c = createTasksClient({ request: async (r) => { seen.push(r); return { status: 502, body: { error: "gone quiet" } }; } }, IDS.studio, () => true);
  assert.ok(!(await c.detail({ connectionId: "c&x=1", id: "t/1" }, [])).ok);
  assert.deepEqual(seen.map((r) => r.path), ["/node/api/rivendell/task?instance_id=c%26x%3D1&task_id=t%2F1"]);
});
