/**
 * node --test contract/projects/projects.check.ts
 *
 * answers.json is the independent side: contract/projects/real_answers.py got it from the real
 * handlers. The client is played against it, and the mock is held to its statuses, words and
 * fields. The rest is behaviour, by an id each (P01…) for the report.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { createMystical, type LinkRequest, type NodeLink } from "../../shared/node/index.ts";
import { badBranch, branchFor, createProjectsClient, PINS_KEY, pinWorktrees, placeChat, PROJECT_ROUTES, projectRights, sayProjectProblem, workspaceOf,
  type Checkout, type ProjectResult, type ProjectsClient, type WorkspacesWire } from "../../shared/projects/index.ts";
import { IDS, manualClock } from "../mock/index.ts";
import { createPlaces, placeStart } from "../../mobile/src/projects/places.ts";
import { sidebarMachine, sidebarProjects } from "../../mobile/src/projects/lists.ts";
import { createProjectsDemo } from "./mock.ts";

interface Said { name: string; level: string; method: "GET" | "POST"; path: string; sent?: unknown; status: number; body: Record<string, any> }
const { answers } = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[] };
const said = (name: string): Said => { const a = answers.find((x) => x.name === name); assert.ok(a, `no answer recorded for "${name}"`); return a; };

const val = <T>(r: ProjectResult<T>): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const kind = (r: { ok: boolean; problem?: { kind: string } }) => (r.ok ? "ok" : r.problem!.kind);
const YES = { confirmed: true } as const;
const TREES = "/home/you/work/.worktrees/shop";

/** A desktop that gives recorded answers in turn, and must be asked exactly what the real one was. */
function played(...names: string[]): { d: ProjectsClient; done(): void } {
  const left = names.map(said), wrong: unknown[] = [];
  const link: NodeLink = { async request(r) {
    const i = left.findIndex((a) => a.method === r.method && a.path === r.path);
    const a = left.splice(i, 1)[0];
    try { assert.ok(i >= 0 && a, `unexpected ${r.method} ${r.path}`); assert.deepEqual(r.body, a.sent, a.name); } catch (e) { wrong.push(e); }
    return { status: a?.status ?? 500, body: a?.body ?? null };
  } };
  return { d: createProjectsClient(link, "a".repeat(32), () => 0), done() { if (wrong.length) throw wrong[0]; assert.deepEqual(left.map((a) => a.name), [], "asked for all of it"); } };
}
function demo(o: Parameters<typeof createProjectsDemo>[0] = {}) {
  const { world, projects } = createProjectsDemo({ clock: manualClock(), latencyMs: 0, ...o });
  const pins = pinWorktrees(world.link), app = createMystical({ link: pins.link, pairing: world.pairing });
  const at = (id: string) => ({ d: createProjectsClient(pins.link, id), there: projects.get(id)!, desk: world.desktop(id) });
  const posts = () => world.traffic.filter((r) => r.method === "POST").map((r) => r.path.replace("/node/api/", ""));
  return { world, app, pins, at, posts, studio: at(IDS.studio), laptop: at(IDS.laptop) };
}
const on = async (d: ProjectsClient, branch: string | null, project = "/shop"): Promise<Checkout> => val(await d.checkouts(project)).checkouts.find((c) => c.branch === branch)!;

// ── Against the bridge's own answers ─────────────────────────────────────────

test("P01 the client asks what the bridge takes, and reads what it answers", async () => {
  let p = played("the projects");
  assert.deepEqual(val(await p.d.projects()).projects.map((x) => [x.key, x.kind, x.path]), [["/shop", "repo", "/home/you/work/shop"]]); p.done();
  p = played("a folder");
  assert.deepEqual(val(await p.d.browse("/labs")), { nodeId: p.d.nodeId, key: "/labs", up: "/", folders: [{ key: "/labs/drafts", name: "drafts", project: false }] }); p.done();
  p = played("a folder that isn't there");
  assert.equal(kind(await p.d.browse("/nowhere")), "not_found", "not the projects folder in its place"); p.done();
  p = played("the worktrees", "the branches", "a new worktree");
  const made = val(await p.d.createWorktree({ project: "/shop", branch: "wt/tidy", create: true, from: "main" })).checkout; p.done();
  assert.equal(made.path, `${TREES}/wt-tidy`);
  p = played("a chat in a worktree");
  assert.equal(val(await p.d.createChatIn("/shop", { ...made, nodeId: p.d.nodeId })).cwd, made.path); p.done();
  p = played("a chat in the main checkout");
  assert.equal(val(await p.d.createChatIn("/shop", null)).cwd, "/home/you/work/shop"); p.done();
  p = played("a clone that fails");
  assert.equal(kind(await p.d.createProject({ kind: "clone", url: "https://git.example.com/sample/none.git" })), "declined", "git ended: this 502 is an answer"); p.done();
  p = played("a folder that is no repository");
  const plan = val(await p.d.createProject({ kind: "folder", path: "labs/drafts" })); p.done();
  assert.ok(plan.state === "confirm");
  p = played("the same folder, agreed to");
  assert.equal(val(await p.d.createProject({ kind: "folder", path: "labs/drafts" }, plan.notices)).state, "made"); p.done();
  p = played("the workspaces, two of them");
  const set = val(await p.d.workspaces()); p.done();
  assert.deepEqual([set.opensOn, set.workspaces.map((w) => w.name)], ["w-sample01", ["Default", "Client work"]]);
});

test("P02 the levels are the port's own, and drawing follows them", () => {
  for (const r of PROJECT_ROUTES) {
    const got = answers.filter((a) => a.method === r.method && a.path.split("?")[0] === `/node/api/${r.path}`), rank = ["run", "work", "admin"];
    assert.ok(got.some((a) => a.level === r.level && a.status === 200), `${r.path} works at ${r.level}`);
    if (r.level !== "run" && got.some((a) => a.status === 403 && /access/.test(a.body.error))) assert.ok(got.every((a) => /access/.test(a.body.error ?? "") === rank.indexOf(a.level) < rank.indexOf(r.level)), r.path);
  }
  assert.deepEqual((["run", "work", "admin"] as const).map((l) => Object.values(projectRights(l))), [[false, false, false], [true, true, false], [true, true, true]]);
});

test("P03 the mock gives the real handlers' statuses, words and fields", async () => {
  const { world, studio } = demo(), { desk, there } = studio;
  // The recorded story again, on a mock desktop set up as that one was.
  const fields = (x: unknown): unknown => (Array.isArray(x) ? (x.length ? [fields(x[0])] : []) : x && typeof x === "object" ? Object.keys(x).sort() : typeof x);
  there.repos.set("/shop", { trees: [{ path: "/home/you/work/shop", branch: "main", head: "11d6f0cb71", files: [] }], branches: ["main", "fix/rounding"], merged: ["fix/rounding"], base: "main" });
  desk.spec.projects.splice(0, 9, "/shop");
  there.set.workspaces.splice(1); there.set.assign = {}; there.set.last = "default";
  const ours = new Map<string, string>();
  for (const a of answers) {
    if (a.name === "a route nobody has") continue;   // the mock says 501 there, on purpose: contract/mock/desktop.ts
    if (/git couldn't read|a turn works in|naming its folder|names its folder|whose folder is gone|agreed to$/.test(a.name) && a.name !== "the same folder, agreed to") continue;
    if (a.name === "a changed worktree") there.tree("/shop", "fix/rounding").files.push("notes.txt");
    desk.setLevel(a.level as "run");
    const got = await world.link.request({ nodeId: IDS.studio, method: a.method, path: a.path, body: a.sent });
    const b = got.body as Record<string, any>;
    if (a.path.startsWith("/node/api/projects?") || a.name === "the projects") { assert.equal(b.rel === a.body.rel, true, a.name); assert.deepEqual(Object.keys(a.body).filter((k) => !(k in b)), [], a.name); continue; }
    assert.equal(got.status, a.status, `${a.name}: ${JSON.stringify(b)}`);
    if (a.body.error && !a.body.error.includes("(git's words)")) assert.equal(b.error, a.body.error, a.name);
    if ("ok" in a.body) assert.deepEqual([b.ok, b.path], [a.body.ok, a.body.path], a.name);
    if (a.body.output !== undefined && !/HEAD is now/.test(a.body.output)) assert.equal(b.output, a.body.output, a.name);
    if (b.session) { ours.set(a.name, b.session.id); assert.equal(b.session.cwd, a.body.session.cwd, a.name); }
    if (a.body.worktrees || a.body.confirm || a.body.project || "is_repo" in a.body) {
      for (const k of Object.keys(b)) assert.deepEqual(fields(b[k]), fields(a.body[k]), `${a.name}: ${k}`);
    }
    if (a.body.workspaces) assert.deepEqual([b.workspaces, b.assign, b.last], [a.body.workspaces, a.body.assign, a.body.last], a.name);
  }
  assert.equal(ours.size, 2);
});

// ── Which desktop, which project, which folder ───────────────────────────────

test("P04 one name on two desktops: nothing of one is used on the other", async () => {
  const { studio, laptop, posts } = demo();
  const a = await on(studio.d, "wt/checkout"), b = await on(laptop.d, "wt/checkout");
  assert.equal(a.path, b.path, "even the folder has the same name");
  assert.notEqual(a.nodeId, b.nodeId);
  assert.equal(kind(await laptop.d.createChatIn("/shop", a)), "invalid");
  assert.equal(kind(await laptop.d.reviewRemoval(a)), "invalid");
  assert.equal(kind(await placeChat(laptop.d, "/shop", { k: "checkout", checkout: a })), "invalid");
  assert.equal(kind(await studio.d.createChatIn("/notes", a)), "invalid", "nor in another project");
  const set = val(await studio.d.workspaces());
  assert.equal(kind(await laptop.d.openDesktopOn(set.workspaces[1]!, YES)), "invalid");
  assert.deepEqual(posts(), [], "and nothing was sent to find out");
});

test("P05 each level gets what it covers, and a refusal says so", async () => {
  const { studio } = demo(), { d, desk } = studio;
  desk.setLevel("run");
  assert.equal(kind(await d.projects()), "ok");
  assert.equal(kind(await d.browse("/labs")), "ok");
  for (const r of [await d.checkouts("/shop"), await d.createProject({ kind: "new", name: "x" }), await d.workspaces(), await placeChat(d, "/shop", { k: "new", text: "x" })]) assert.equal(kind(r), "access");
  assert.equal(kind(await placeChat(d, "/shop", { k: "main" })), "ok", "a chat in the main checkout needs no more than run");
  desk.setLevel("work");
  assert.equal(kind(await d.checkouts("/shop")), "ok");
  assert.equal(kind(await d.workspaces()), "access");
  desk.lacks.add("git");
  assert.equal(kind(await d.checkouts("/shop")), "unavailable", "an older desktop is not a missing project");
});

// ── Worktrees ────────────────────────────────────────────────────────────────

test("P06 a branch that is open never passes for a new worktree", async () => {
  const { studio, posts, world } = demo(), { d, there } = studio;
  const make = (branch: string) => d.createWorktree({ project: "/shop", branch, create: true, from: "main" });
  assert.equal(kind(await make("main")), "stale");
  assert.equal(kind(await make("WT/checkout")), "stale", "one folder on a Mac");
  assert.equal(kind(await make("feat/gift-cards")), "conflict");
  assert.equal(kind(await d.createWorktree({ project: "/shop", branch: "x", create: true, from: "gone" })), "stale");
  assert.deepEqual(posts(), []);
  // Someone opens it between the list and the request: the desktop says ok, with their folder.
  const handle = studio.desk.handle;
  studio.desk.handle = (f, m, p, b) => { if (m === "POST") there.openThere("/shop", "wt/race"); return handle(f, m, p, b); };
  assert.equal(kind(await make("wt/race")), "stale");
  studio.desk.handle = handle;
  assert.equal(val(await d.createWorktree({ project: "/shop", branch: "feat/gift-cards", create: false })).checkout.path, `${TREES}/feat-gift-cards`);
  assert.equal(world.traffic.filter((r) => r.path.endsWith("git/worktree")).length, 2);
});

test("P07 only a worktree that is certainly clean can go, and the branch stays", async () => {
  const { studio, posts } = demo(), { d, there } = studio;
  const why = async (c: Checkout) => { const r = await d.reviewRemoval(c); return r.ok ? "ok" : r.problem.kind === "kept" ? r.problem.why : r.problem.kind; };
  assert.equal(await why(await on(d, "main")), "main");
  assert.equal(await why(await on(d, "fix/rounding")), "changed");
  assert.equal(await why(await on(d, null)), "detached");
  const c = await on(d, "wt/checkout"), t = there.tree("/shop", "wt/checkout");
  t.broken = true;
  assert.equal(await why(c), "unknown", "a state git couldn't read looks clean, and isn't taken for it");
  t.broken = false; t.outside = true;
  assert.equal(await why(c), "outside");
  t.outside = false;
  const review = val(await d.reviewRemoval(c));
  assert.deepEqual(review.chats.map((x) => x.title), ["Split the basket rules"]);
  assert.equal(kind(await d.removeWorktree(review, {} as typeof YES)), "invalid");
  assert.deepEqual(posts(), []);
  assert.deepEqual(val(await d.removeWorktree(review, YES)), { kept: null });
  assert.ok(val(await d.checkouts("/shop")).branches.includes("wt/checkout"));
  assert.equal(await why(c), "stale");
});

test("P08 what changed since the review stops the removal", async () => {
  const { studio, posts } = demo(), { d, there, desk } = studio;
  const c = await on(d, "wt/checkout"), t = there.tree("/shop", "wt/checkout"), review = val(await d.reviewRemoval(c));
  t.files.push("new.ts");
  assert.equal(kind(await d.removeWorktree(review, YES)), "kept");
  t.files.pop(); t.head = "3333333333";
  assert.equal(kind(await d.removeWorktree(review, YES)), "stale");
  t.head = c.head; t.branch = "other";
  assert.equal(kind(await d.removeWorktree(review, YES)), "stale");
  t.branch = "wt/checkout";
  assert.deepEqual(posts(), []);
  desk.sendThere(IDS.longChat, "long work");
  assert.equal(kind(await d.removeWorktree(review, YES)), "declined", "a turn works there: the desktop's own guard");
  assert.ok(there.tree("/shop", "wt/checkout"));
});

test("P09 a lost answer is said once and sent once", async () => {
  const { studio, world, posts } = demo(), { d } = studio;
  for (const what of ["reply", "request"] as const) {
    world.lose(what);
    assert.equal(kind(await d.createWorktree({ project: "/shop", branch: `wt/${what}`, create: true, from: "main" })), "uncertain");
  }
  assert.deepEqual(posts(), ["git/worktree", "git/worktree"]);
  const now = val(await d.checkouts("/shop")).branches;
  assert.deepEqual([now.includes("wt/reply"), now.includes("wt/request")], [true, false], "only a read tells the two apart");
  const review = val(await d.reviewRemoval(await on(d, "wt/checkout")));
  world.lose("reply");
  assert.equal(kind(await d.removeWorktree(review, YES)), "uncertain");
  world.lose("reply");
  assert.equal(kind(await d.createProject({ kind: "new", name: "Garden" })), "uncertain");
  studio.there.slowClone = true;
  assert.equal(kind(await d.createProject({ kind: "clone", url: "example/slow" })), "uncertain", "the clone goes on there");
  assert.equal(posts().length, 5);
  world.down.add("lan");
  const dials = world.dials.length;
  assert.equal(kind(await d.checkouts("/shop")), "unreachable");
  assert.ok(world.dials.slice(dials).every((x) => x.transport === "lan"), "and no other network is tried");
});

// ── A new chat's place ───────────────────────────────────────────────────────

test("P10 a new chat lands in the very checkout that was picked, or nowhere", async () => {
  const { studio, posts } = demo(), { d, there } = studio;
  const checkout = await on(d, "wt/checkout");
  const got = await placeChat(d, "/shop", { k: "checkout", checkout });
  assert.ok(got.ok);
  assert.deepEqual([got.chat.cwd, got.mode], [checkout.path, "bypassPermissions"]);
  there.tree("/shop", "wt/checkout").branch = "other";
  assert.equal(kind(await placeChat(d, "/shop", { k: "checkout", checkout })), "stale");
  there.removeThere("/shop", "other");
  assert.equal(kind(await placeChat(d, "/shop", { k: "checkout", checkout })), "stale");
  assert.deepEqual(posts(), ["sessions"]);
  assert.equal(kind(await d.createChatIn("/shop", checkout)), "not_found", "and the desktop itself refuses the folder");
});

test("P11 a new worktree for a chat: made once, and offered again when the chat failed", async () => {
  const { studio, world, posts } = demo(), { d } = studio;
  const text = "Fix the basket total";
  world.lose("request", (r) => r.path.endsWith("/sessions"));
  const got = await placeChat(d, "/shop", { k: "new", text });
  assert.ok(!got.ok && got.made);
  assert.deepEqual([got.problem.kind, got.made.branch], ["uncertain", "wt/fix-the-basket-total"]);
  const next = await placeChat(d, "/shop", { k: "checkout", checkout: got.made });
  assert.ok(next.ok && next.chat.cwd === got.made.path);
  assert.deepEqual(posts(), ["git/worktree", "sessions", "sessions"]);
  world.lose("reply");
  const lost = await placeChat(d, "/shop", { k: "new", text });
  assert.ok(!lost.ok && !lost.made && lost.problem.kind === "uncertain");
  assert.equal(posts().at(-1), "git/worktree", "no chat in a folder nobody confirmed");
});

test("P12 a chat put in another folder is told, not used", async () => {
  const d = createProjectsClient({ async request() { return { status: 200, body: { session: { id: "c1", project: "/shop", cwd: "/home/you/work/shop" } } }; } }, "n");
  const checkout: Checkout = { nodeId: "n", project: "/shop", path: `${TREES}/x`, branch: "x", head: "", main: false, merged: false, usable: true };
  assert.equal(kind(await d.createChatIn("/shop", checkout)), "stale");
});

test("P13 a prompt never slides into the main checkout once its worktree is gone", async () => {
  const send = async (pinned: boolean) => {
    const { world, app, studio } = demo();
    const plain = createMystical({ link: world.link, pairing: world.pairing }), { d, there } = studio;
    const placed = await placeChat(d, "/shop", { k: "checkout", checkout: await on(d, "wt/checkout") });
    assert.ok(placed.ok);
    const chat = { chatId: placed.chat.id, project: "/shop", prompt: "Go on" }, client = (pinned ? app : plain).desktop(IDS.studio);
    const first = await client.send({ ...chat, key: "draft-0001" });
    assert.ok(first.ok && first.value.state === "started");
    val(await client.stop(first.value.jobId) as ProjectResult<unknown>);
    await world.link.request({ nodeId: IDS.studio, method: "GET", path: "/node/info" });
    there.removeThere("/shop", "wt/checkout");
    await new Promise((r) => setTimeout(r, 0));
    studio.desk.restart();
    const second = await client.send({ ...chat, key: "draft-0002" });
    return [kind(second), there.ranIn.map((r) => r.folder)];
  };
  assert.deepEqual(await send(false), ["ok", [`${TREES}/wt-checkout`, "/home/you/work/shop"]], "what a desktop does by itself");
  assert.deepEqual(await send(true), ["invalid", [`${TREES}/wt-checkout`]]);
});

test("P14 pins are learned from lists, kept over a restart, and gone with the desktop", async () => {
  const kept = new Map<string, string>(), store = { getItem: async (k: string) => kept.get(k) ?? null, setItem: async (k: string, v: string) => { kept.set(k, v); } };
  const { world } = demo(), one = pinWorktrees(world.link, store), app = createMystical({ link: one.link, pairing: world.pairing });
  await app.desktop(IDS.studio).projects();
  await app.desktop(IDS.studio).chats();
  assert.equal(await one.folderOf(IDS.studio, IDS.longChat), `${TREES}/wt-checkout`);
  assert.equal(await one.folderOf(IDS.studio, IDS.shortChat), null, "the main checkout needs none");
  assert.equal(await one.folderOf(IDS.laptop, IDS.longChat), null);
  const two = pinWorktrees(world.link, store);
  assert.equal(await two.folderOf(IDS.studio, IDS.longChat), `${TREES}/wt-checkout`);
  await two.forget(IDS.studio);
  assert.equal(kept.get(PINS_KEY), "[]");
  const seen: LinkRequest[] = [], plain = pinWorktrees({ async request(r) { seen.push(r); return { status: 200, body: {} }; } });
  const body = { session_id: "x", prompt: "hi" };
  await plain.link.request({ nodeId: "n", method: "POST", path: "/node/api/run", body });
  assert.equal(seen[0]!.body, body, "an unknown chat's prompt goes as it is");
});

test("P19 Start keeps to what was picked, and says so when two picks disagree", async () => {
  const { studio, laptop, world, posts } = demo(), places = createPlaces(), ask = { project: "/shop", worktree: true, text: "Fix totals" };
  const c = await on(studio.d, "wt/checkout");
  places.pick(c);
  assert.equal(places.get(IDS.laptop, "/shop"), null, "the same project name on the other desktop has no pick");
  assert.equal((await placeStart(laptop.d, places, "Laptop", ask)).checkout?.branch, "wt/fix-totals");
  const before = posts().length;
  await assert.rejects(placeStart(studio.d, places, "Studio", { ...ask, worktree: false }), /You picked wt\/checkout and also "Main checkout"/);
  assert.equal(posts().length, before);
  studio.there.removeThere("/shop", "wt/checkout");
  await assert.rejects(placeStart(studio.d, places, "Studio", ask));
  assert.equal(posts().length, before, "gone: no chat anywhere");
  assert.equal(places.get(IDS.studio, "/shop"), c, "and the pick stays for the person to clear");
  places.pick(await on(studio.d, "main"));
  assert.equal((await placeStart(studio.d, places, "Studio", ask)).chat.cwd, "/home/you/work/shop", "main, because it was picked");
  assert.equal(places.get(IDS.studio, "/shop"), null, "a pick is for one chat");
  world.lose("request", (r) => r.path.endsWith("/sessions"));
  await assert.rejects(placeStart(studio.d, places, "Studio", ask), /The worktree wt\/fix-totals was made. Start again uses that one/);
  assert.equal((await placeStart(studio.d, places, "Studio", ask)).chat.cwd, `${TREES}/wt-fix-totals`);
  assert.equal(posts().filter((p) => p === "git/worktree").length, 2, "one on each desktop");
});

test("P20 the sidebar's lists keep each desktop's own, and leave out what is hidden", async () => {
  const { studio, laptop } = demo();
  const list = val(await studio.d.projects()), set = val(await studio.d.workspaces());
  assert.deepEqual(sidebarProjects(list, set).map((p) => [p.machine, p.id, p.workspace]), [[IDS.studio, "/shop", "w-client00"], [IDS.studio, "/notes", "default"], [IDS.studio, "/labs/weather", "default"]]);
  assert.equal(sidebarProjects(val(await laptop.d.projects()), set)[0]!.workspace, "default", "Studio's set says nothing about Laptop");
  assert.equal(sidebarProjects({ ...list, projects: list.projects.map((p) => ({ ...p, hidden: true })) }, set).length, 0);
  assert.deepEqual(sidebarMachine("run", null), { canWorktree: false, workspaces: [] });
});

test("P21 nothing the app ships imports contract/ or sample data", () => {
  for (const dir of ["../../shared/projects/", "../../mobile/src/projects/"]) {
    for (const f of readdirSync(new URL(dir, import.meta.url))) assert.doesNotMatch(readFileSync(new URL(dir + f, import.meta.url), "utf8"), /(from|import\()\s*["'][^"']*contract\//, f);
  }
});

// ── Workspaces and new projects ──────────────────────────────────────────────

test("P15 looking at workspaces changes nothing there; changing the desktop is its own act", async () => {
  const { studio, posts } = demo(), { d, there } = studio;
  const set = val(await d.workspaces());
  assert.deepEqual([workspaceOf(set.raw, "/shop"), workspaceOf(set.raw, "/notes"), workspaceOf({ ...set.raw, projects: { "/x": "hidden" } }, "/x")], ["w-client00", "default", null]);
  assert.deepEqual(posts(), []);
  assert.equal(val(await d.openDesktopOn(set.workspaces[0]!, YES)).opensOn, "default");
  assert.equal(kind(await d.openDesktopOn({ nodeId: IDS.studio, id: "w-gone0000", name: "x" }, YES)), "stale");
  const { made, all } = val(await d.createWorkspace("  Side   work ", set, YES));
  assert.deepEqual([made.name, all.workspaces.length], ["Side work", 3]);
  assert.equal(there.set.assign["/shop"], "w-client00", "what was placed stays placed");
});

test("P16 a workspace is never made from an old copy of the set", async () => {
  const { studio, posts } = demo(), { d, there } = studio;
  const seen = val(await d.workspaces());
  there.workspaceThere("w-there000", "Made there");
  assert.equal(kind(await d.createWorkspace("Mine", seen, YES)), "stale");
  const now = val(await d.workspaces());
  assert.equal(kind(await d.createWorkspace("made THERE", now, YES)), "conflict");
  assert.deepEqual(posts(), []);
  assert.equal(there.set.workspaces.length, 3);
});

test("P17 a new project: what needs a yes is shown before anything is done", async () => {
  const { studio } = demo(), { d, desk } = studio;
  const ask = { kind: "folder" as const, path: "/srv/site" };
  const plan = val(await d.createProject(ask));
  assert.ok(plan.state === "confirm");
  assert.deepEqual(plan.notices.map((n) => n.kind), ["outside", "init"]);
  assert.ok(!desk.spec.projects.some((p) => p.includes("site")));
  assert.equal(val(await d.createProject(ask, plan.notices)).state, "made");
  assert.equal(kind(await d.createProject({ kind: "new", name: "Shop" })), "conflict");
  assert.equal(kind(await d.createProject({ kind: "clone", url: "https://you:secret@git.example.com/a/b.git" })), "invalid");
});

test("P18 names and words", () => {
  assert.deepEqual(["feat/x", "", "-x", "a..b", "a b", "a/", "a.lock", "x/.y"].map((b) => badBranch(b) === null), [true, false, false, false, false, false, false, false]);
  assert.equal(branchFor("Fix the basket!", ["wt/Fix-the-basket", "wt/fix-the-basket-2"]), "wt/fix-the-basket-3");
  assert.equal(branchFor("سلام", []), "wt/session");
  assert.match(sayProjectProblem({ kind: "uncertain", message: "x" }, "Studio"), /may or may not.*Look at the list/);
  const raw: WorkspacesWire = { workspaces: [], assign: { "/a": "w-1" }, last: "default" };
  assert.equal(workspaceOf(raw, "/a"), "w-1");
});
