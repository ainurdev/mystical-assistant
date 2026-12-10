// Run: node --experimental-strip-types src/lib/projectpane.check.ts  (from web/)
//
// The PROJECT pane: old rail ids land on their page, the tile names its counts, a plan of
// hundreds of steps and a long task list fold into a readable page, and the Docs searches.
import {
  hitsByDoc, marks, planGroups, planSummary, projectTile, railTarget, searchPaths, searchViews, taskCounts, taskGroups, toPage,
  type PlanStep, type TaskLike,
} from "./projectpane.ts";

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
};

ok(railTarget("work").tab === "project" && railTarget("work").page === "tasks", "WORK is PROJECT ▸ Project tasks now");
ok(railTarget("branches").page === "branches" && railTarget("views").page === "views", "BRANCH and VIEWS open their pages");
ok(railTarget("git").tab === "git" && railTarget("git").page === undefined, "a tab that stayed is itself");
ok(toPage("docs") === "docs" && toPage("bogus") === "" && toPage(3) === "", "a stored page that isn't one is the overview");

ok(projectTile(0, 0).badge === null && projectTile(0, 0).hint === undefined, "nothing needs you: a calm tile");
ok(projectTile(2, 1).badge === "3" && projectTile(2, 1).hint === "2 tasks need you · 1 branch ready to land", "the tooltip names each count");
ok(projectTile(1, 0).hint === "1 task needs you", "one task, said in the singular");

// ---- a plan of 142 steps
const st = (i: number, status: PlanStep["status"], phase?: string): PlanStep =>
  ({ id: `s${i}`, title: `Step ${i}${i === 50 ? " needle" : ""}`, status, ...(phase ? { phase } : {}), done_at: i });
const plan: PlanStep[] = [
  ...Array.from({ length: 37 }, (_, i) => st(i + 1, "completed")),
  st(38, "in_progress"),
  ...Array.from({ length: 104 }, (_, i) => st(i + 39, "pending", i < 41 ? "Build" : i < 63 ? "Tests" : "Polish")),
];
const sum = planSummary(plan);
ok(sum.done === 37 && sum.total === 142 && sum.cur?.id === "s38" && sum.next?.id === "s39" && sum.now === 1 && sum.todo === 104,
  "the summary: 37/142, on 38, next 39, 1 now 104 to do");

const open = planGroups(plan, "open", "");
ok(open.map((g) => g.key).join() === "now,next", "Open: NOW and UP NEXT only");
const next = open[1];
ok(next.count === 104 && next.rows.length === 6, "Up next: five steps, then one fold");
const fold = next.rows[5];
ok(fold.k === "fold" && fold.label === "99 more steps, by phase: Build (36) · Tests (22) · Polish (41)", "the fold says what it holds, by phase");
ok(next.rows[0].k === "step" && next.rows[0].n === 39, "a step keeps its number in the plan");
ok(planGroups(plan, "open", "", new Set(["next"]))[1].rows.length === 104, "an opened fold shows every step");

const all = planGroups(plan, "all", "");
const doneRow = all[2].rows[0];
ok(all[2].key === "done" && all[2].rows.length === 1 && doneRow.k === "fold" && doneRow.label === "Steps 1–37 · last: Step 37",
  "All: Done is one line, its span and the last one done");
const doneOnly = planGroups(plan, "done", "");
ok(doneOnly.length === 1 && doneOnly[0].rows.length === 37 && doneOnly[0].rows[0].k === "step" && doneOnly[0].rows[0].n === 37,
  "Done: newest first, unfolded under 40");
const found = planGroups(plan, "all", "needle");
ok(found.length === 1 && found[0].rows.length === 1, "a search shows the match alone, folded nowhere");
const flat = planGroups([st(1, "pending"), ...Array.from({ length: 9 }, (_, i) => st(i + 2, "pending"))], "open", "");
ok(flat[0].rows[5].k === "fold" && (flat[0].rows[5] as { label: string }).label === "5 more steps", "no phases: N more steps");

// ---- tasks
const task = (id: string, group: string, extra: Partial<TaskLike> = {}): TaskLike => ({ id, title: `Task ${id}`, detail: "", note: "", group, ...extra });
const items = [
  task("w1", "needs"), task("w2", "building"), task("w3", "building"), task("w4", "building"), task("w5", "building"), task("w6", "building"),
  ...Array.from({ length: 10 }, (_, i) => task(`n${i}`, "next", i < 2 ? { added_in: "chat1" } : {})),
  task("d1", "done", { done_at: 1 }), task("d2", "done", { done_at: 9, added_in: "chat1" }),
];
const groupOf = (i: TaskLike) => i.group;
const counts = taskCounts(items, groupOf, "chat1");
ok(counts.open === 16 && counts.needs === 1 && counts.building === 5 && counts.next === 10 && counts.done === 2 && counts.mine === 3, "the chips' counts");
const tg = taskGroups(items, groupOf, "open", "", "chat1");
ok(tg.map((g) => `${g.key}${g.rows.length}`).join() === "needs1,building5,next7,done1", "Open: long groups fold, Done is one line");
const bf = tg[1].rows[4];
ok(bf.k === "fold" && bf.label === "1 more building", "the fold names its group");
const df = tg[3].rows[0];
ok(df.k === "fold" && df.label === "2 done · last: Task d2", "Done folded: newest first");
const mine = taskGroups(items, groupOf, "mine", "", "chat1");
ok(mine.reduce((n, g) => n + g.count, 0) === 3 && mine.map((g) => g.key).join() === "next,done", "Mine: what this chat added, Done folded as under Open");
ok(taskGroups(items, groupOf, "mine", "", null).length === 0, "Mine with no chat: nothing");
ok(taskGroups(items, groupOf, "done", "", "chat1")[0].rows.length === 2, "Done: every done task");
ok(taskGroups(items, groupOf, "open", "n7", "chat1").flatMap((g) => g.rows).length === 1, "a search finds by id");

// ---- docs
const docs = [{ path: "docs/specs/right-rail.md", file: "right-rail.md", folder: "docs/specs" },
  { path: "README.md", file: "README.md", folder: "" }, { path: ".mystical/wiki/ops.md", file: "ops.md", folder: ".mystical/wiki" }];
ok(searchPaths(docs, "specs").length === 1 && searchPaths(docs, "md")[0].path === "README.md", "Paths: folder and file names, nearest first");
ok(searchPaths(docs, "") .length === 0, "Paths: no query, no list");
const hits = [{ path: "README.md", line: 9, text: "b" }, { path: "README.md", line: 2, text: "a" }, { path: "elsewhere.md", line: 1, text: "x" },
  { path: ".mystical/wiki/ops.md", line: 40, text: "restart" }];
const by = hitsByDoc(hits, docs);
ok(by.length === 2 && by[0].path === "README.md" && by[0].hits.map((h) => h.line).join() === "2,9", "Text: hits under their doc, lines in order");
ok(!by.some((g) => g.path === "elsewhere.md"), "a hit outside the docs is dropped");
ok(marks("Restart the bridge, restarts", "restart").join("|") === "|Restart| the bridge, |restart|s", "matches marked, case-blind");
ok(marks("a.b", ".").length === 3, "a query is literal, never a pattern");

// ---- views
const views = [{ view: { title: "Bundle size", caption: "Gzipped JS per route", view: "chart" } }, { view: { title: "Flow", view: "flow" } }];
ok(searchViews(views, "gzipped").length === 1 && searchViews(views, "").length === 2, "Views: name and description");
ok(searchViews(views, "", "flow").length === 1, "Views: the kind filter");
