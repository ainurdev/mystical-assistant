// Run: node bridge/dashboard/web/src/lib/butlertasks.check.ts
import type { SessionBrief } from "../api";
import { HERE, scopedSessions, ALL } from "./nodescope.ts";
import { asOrder, nestTasks, orderKey, pageOf, projectTree, sortTasks, taskHits, taskMatches, TASK_PAGE, type TaskRow } from "./butlertasks.ts";

const ids = (rows?: readonly TaskRow[]) => (rows ?? []).map((s) => s.id).join();
const row = (id: string, x: Partial<TaskRow> = {}): TaskRow => ({ id, title: id, project: "/shop", updated: 1, ...x });
const task = (id: string, butler: string, seq: number, x: Partial<TaskRow> = {}) => row(id, { butler_of: { butler, seq }, ...x });
const yes = () => true;

// ── grouping ────────────────────────────────────────────────────────────────
const rows = [
  row("B", { butler: true }), row("chat"), task("t1", "B", 1), task("t2", "B", 2, { project: "/other" }),
  task("lost", "gone", 1), row("ex"), task("t3", "ex", 1),
];
const kids = nestTasks(rows, yes, yes);
console.assert(kids.size === 1 && ids(kids.get("B")) === "t1,t2", "a Butler's tasks nest, another project's too");
const nested = new Set([...kids.values()].flat().map((s) => s.id));
console.assert(ids(rows.filter((s) => !nested.has(s.id))) === "B,chat,lost,ex,t3",
  "a task whose Butler is absent, or is no Butler any more, keeps its own row");
console.assert(nestTasks(rows, (s) => s.id !== "B", yes).size === 0, "a Butler out of scope or filtered out carries no list");
console.assert(ids(nestTasks(rows, yes, (s) => s.id !== "t1").get("B")) === "t2", "a row that may not nest stays put");
const deep = nestTasks([row("B", { butler: true }), task("B2", "B", 1, { butler: true }), task("t", "B2", 1)], yes, yes);
console.assert(ids(deep.get("B")) === "B2" && ids(deep.get("B2")) === "t", "a task that is a Butler carries its own tasks");
const loop = nestTasks([task("x", "y", 1, { butler: true }), task("y", "x", 1, { butler: true }), task("self", "self", 1, { butler: true }), task("z", "x", 2)], yes, yes);
console.assert(loop.size === 0, "a loop of Butlers hides nobody");

// ── the sidebar's search ────────────────────────────────────────────────────
console.assert(ids(taskHits(kids, (s) => s.id === "t2").get("B")) === "t2", "only the tasks that match");
console.assert(taskHits(kids, () => false).size === 0, "no match, no list");
const dh = taskHits(deep, (s) => s.id === "t");
console.assert(ids(dh.get("B")) === "B2" && ids(dh.get("B2")) === "t", "a match two deep brings its Butlers");

// ── PROJECTS' rows ──────────────────────────────────────────────────────────
const old = [task("aged", "B", 3), task("agedLost", "gone", 4)];
const plain = { owns: yes, nests: yes, found: yes, hit: null };
const tree = projectTree(rows, old, plain);
console.assert(ids(tree.rows) === "B,chat,lost,ex,t3" && ids(tree.kids.get("B")) === "t1,t2,aged",
  "an old task nests; one whose Butler isn't here never becomes a row");
console.assert(tree.hits === null && ids(rows) === "B,chat,t1,t2,lost,ex,t3", "the list every other tab reads keeps its tasks and gains no old one");
console.assert(ids(projectTree([...rows, old[0]], old, plain).kids.get("B")) === "t1,t2,aged", "an old task you opened is in both lists, and shows once");
const has = (q: string) => (s: TaskRow) => (s.title ?? "").includes(q);
const looked = projectTree(rows, old, { ...plain, found: has("aged"), hit: has("aged") });
console.assert(ids(looked.rows) === "B" && ids(looked.hits!.get("B")) === "aged", "a search finds a task on any page, and brings its Butler");
console.assert(ids(projectTree(rows, old, { ...plain, found: has("chat"), hit: has("chat") }).rows) === "chat", "and no Butler that has nothing to do with it");

// ── machines: a mirrored Butler keeps its tasks; out of scope, a task of ours keeps its row ──
const brief = (s: TaskRow, x: Partial<SessionBrief> = {}) => ({ archived: 0, ...s, ...x }) as SessionBrief;
const arda = { node: "arda", mirror: { node: "arda", origin: "butler", project: "/shop" }, origin: "mirror:arda" };
const both = [brief(row("RB", { butler: true }), { ...arda, mirror: { ...arda.mirror, origin: "dashboard" } }), brief(task("rt", "RB", 1), arda), brief(task("ours", "RB", 2))];
const at = (scope: string) => projectTree(scopedSessions(both, scope, () => null), [], plain);
console.assert(ids(at(ALL).rows) === "RB" && ids(at(ALL).kids.get("RB")) === "rt,ours", "every machine: under the mirrored Butler");
console.assert(at(ALL).kids.get("RB")![0].project === "@arda/shop", "a task keeps its machine's project key");
console.assert(ids(at(HERE).rows) === "ours" && at(HERE).kids.size === 0, "this machine only: the Butler is out, the task isn't");
console.assert(ids(at("arda").rows) === "RB" && ids(at("arda").kids.get("RB")) === "rt", "on the node: its own");

// ── the list's own search ───────────────────────────────────────────────────
const t12 = task("a", "B", 12, { title: "Fix the Checkout flow" });
console.assert(taskMatches("", t12, "") && taskMatches("  ", t12, ""), "nothing typed matches all");
console.assert(taskMatches("checkout fix", t12, ""), "words in any order");
console.assert(taskMatches("arda checkout", t12, "main\nshop\narda") && !taskMatches("arda nope", t12, "arda"), "every word has to be there");
console.assert(taskMatches("12", t12, "") && taskMatches("#12", t12, ""), "a task ID, with # or without");
console.assert(!taskMatches("1", t12, "") && !taskMatches("#1", t12, ""), "#1 is not #12");

// ── order ───────────────────────────────────────────────────────────────────
const list = [
  task("s10", "B", 10, { updated: 30, created: 1, project: "/p10" }), task("s2", "B", 2, { updated: 10, created: 3, project: "/p2" }),
  task("s1", "B", 1, { updated: 20, created: 2, project: "/P1" }),
];
const name = (s: TaskRow) => s.project.slice(1);
const by = (key: string, r = list) => ids(sortTasks(r, asOrder(key), name));
console.assert(by("task:asc") === "s1,s2,s10" && by("task:desc") === "s10,s2,s1", "task IDs are numbers, not text");
console.assert(by("changed:desc") === "s10,s1,s2" && by("changed:asc") === "s2,s1,s10", "last change, both ways");
console.assert(by("created:desc") === "s2,s1,s10" && by("created:asc") === "s10,s1,s2", "creation date, both ways");
console.assert(by("project:asc") === "s1,s2,s10" && by("project:desc") === "s10,s2,s1", "project name, any case, both ways");
console.assert(by("") === by("changed:desc") && by("junk:asc") === by("changed:desc"), "last changed first until you pick");
console.assert(orderKey(asOrder("task")) === "task:asc" && orderKey(asOrder("created:asc")) === "created:asc", "an order survives being stored");
const ties = ["c", "a", "b"].map((id) => task(id, "B", 5));
console.assert(by("task:asc", ties) === "a,b,c" && by("task:desc", [...ties].reverse()) === "a,b,c", "equal rows hold still");
const undated = [row("none", { updated: 99 }), ...list];
console.assert(by("created:asc", undated).endsWith("none") && by("created:desc", undated).endsWith("none"), "a row without the value goes last");
console.assert(ids(sortTasks(list, asOrder("changed"), name, (s) => (s.id === "s2" ? 99 : s.updated))) === "s2,s10,s1", "a held rank wins");

// ── pages ───────────────────────────────────────────────────────────────────
const many = Array.from({ length: 234 }, (_, i) => i);
const p = pageOf(many, 1);
console.assert(TASK_PAGE === 10 && p.rows[0] === 10 && p.from === 11 && p.to === 20 && p.pages === 24 && p.total === 234, "the second page");
console.assert(pageOf(many, 23).to === 234 && pageOf(many, 23).rows.length === 4, "a short last page");
console.assert(pageOf(many, 99).page === 23 && pageOf(many.slice(0, 5), 23).page === 0 && pageOf(many, -3).page === 0 && pageOf(many, NaN).page === 0, "a page out of range is the nearest one");
const none = pageOf([], 4);
console.assert(none.page === 0 && none.pages === 1 && none.from === 0 && none.to === 0, "an empty list");
console.assert(new Set(many.map((_, i) => i).flatMap((i) => (i < 24 ? pageOf(many, i).rows : []))).size === 234, "every row is on one page");
