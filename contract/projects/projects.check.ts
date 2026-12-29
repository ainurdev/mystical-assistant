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
import { badBranch, branchFor, createProjectsClient, PINS_KEY, pinWorktrees, placeChat, queueStartsIn, PROJECT_ROUTES, projectRights, sayProjectProblem, workspaceOf,
  type Checkout, type PinStore, type ProjectResult, type ProjectsClient, type WorkspacesWire } from "../../shared/projects/index.ts";
import { IDS, manualClock } from "../mock/index.ts";
import { createPlaces, placeStart } from "../../mobile/src/projects/places.ts";
import { sidebarMachine, sidebarProjects } from "../../mobile/src/projects/lists.ts";
import { createProjectsDemo, mockSafeRemove } from "./mock.ts";

interface Said { name: string; level: string; method: "GET" | "POST"; path: string; sent?: unknown; status: number; body: Record<string, any> }
const { answers, ran } = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[]; ran: Record<string, string[]> };
const said = (name: string): Said => { const a = answers.find((x) => x.name === name); assert.ok(a, `no answer recorded for "${name}"`); return a; };

const val = <T>(r: ProjectResult<T>): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const kind = (r: { ok: boolean; problem?: { kind: string } }) => (r.ok ? "ok" : r.problem!.kind);
const YES = { confirmed: true } as const;
const TREES = "/home/you/work/.worktrees/shop";
const TALK = "/.mystical-chats/general-chat";

/** A desktop that gives recorded answers in turn, and must be asked exactly what the real one was. */
function played(...names: string[]): { d: ProjectsClient; done(): void } {
  const left = names.map(said), wrong: unknown[] = [];
  const link: NodeLink = { async request(r) {
    const i = left.findIndex((a) => a.method === r.method && a.path === r.path);
    const a = left.splice(i, 1)[0];
    try { assert.ok(i >= 0 && a, `unexpected ${r.method} ${r.path}`); assert.deepEqual(r.body, a.sent, a.name); } catch (e) { wrong.push(e); }
    return { status: a?.status ?? 500, body: a?.body ?? null };
  } };
  return { d: createProjectsClient(link, "a".repeat(32), { random: () => 0 }), done() { if (wrong.length) throw wrong[0]; assert.deepEqual(left.map((a) => a.name), [], "asked for all of it"); } };
}
function demo(o: Parameters<typeof createProjectsDemo>[0] = {}) {
  const { world, projects } = createProjectsDemo({ clock: manualClock(), latencyMs: 0, ...o });
  const pins = pinWorktrees(world.link), app = createMystical({ link: pins.link, pairing: world.pairing });
  const at = (id: string) => ({ d: createProjectsClient(pins.link, id), s: createProjectsClient(pins.link, id, { safeRemove: mockSafeRemove(pins.link, id) }), there: projects.get(id)!, desk: world.desktop(id) });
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
  const ours = new Map<string, string>(), ids = new Map<string, string>();       // `ids`: the chat of a recorded id, on the mock
  for (const a of answers) {
    if (a.name === "a route nobody has") continue;   // the mock says 501 there, on purpose: contract/mock/desktop.ts
    if (/git couldn't read|a turn works in|naming its folder|names its folder|whose folder is gone|agreed to$/.test(a.name) && a.name !== "the same folder, agreed to") continue;
    if (a.name === "a changed worktree") there.tree("/shop", "fix/rounding").files.push("notes.txt");
    if (a.name === "the projects, with places to talk") desk.spec.projects.push(TALK);      // the bridge makes it when it starts
    desk.setLevel(a.level as "run");
    const own = (s: string) => s.replace(/[0-9a-f]{32}/g, (id) => ids.get(id) ?? id);
    const got = await world.link.request({ nodeId: IDS.studio, method: a.method, path: own(a.path), body: a.sent && JSON.parse(own(JSON.stringify(a.sent))) });
    const b = got.body as Record<string, any>;
    if (a.path.startsWith("/node/api/projects?") || a.path === "/node/api/projects") { assert.equal(b.rel === a.body.rel, true, a.name); assert.deepEqual(Object.keys(a.body).filter((k) => !(k in b)), [], a.name); continue; }
    assert.equal(got.status, a.status, `${a.name}: ${JSON.stringify(b)}`);
    if (a.body.error && !a.body.error.includes("(git's words)")) assert.equal(b.error, a.body.error, a.name);
    if ("ok" in a.body) assert.deepEqual([b.ok, b.path], [a.body.ok, a.body.path], a.name);
    if (a.body.output !== undefined && !/HEAD is now/.test(a.body.output)) assert.equal(b.output, a.body.output, a.name);
    if (b.session) { ours.set(a.name, b.session.id); ids.set(a.body.session.id, b.session.id); assert.equal(b.session.cwd, a.body.session.cwd, a.name); }
    if (a.body.worktrees || a.body.confirm || a.body.project || "is_repo" in a.body) {
      for (const k of Object.keys(b)) assert.deepEqual(fields(b[k]), fields(a.body[k]), `${a.name}: ${k}`);
    }
    if (a.body.workspaces) assert.deepEqual([b.workspaces, b.assign, b.last], [a.body.workspaces, a.body.assign, a.body.last], a.name);
  }
  assert.equal(ours.size, 4);
});

test("P34 a place to talk is told by where that desktop keeps them, and a chat starts in it without a word of git", async () => {
  let p = played("the projects, with places to talk");
  const list = val(await p.d.projects()); p.done();
  assert.deepEqual(list.projects.map((x) => [x.key, x.name, x.kind]), [["/garden", "garden", "repo"], ["/general-chat", "general-chat", "repo"], ["/labs/drafts", "drafts", "repo"], ["/shop", "shop", "repo"],
    [TALK, "General chat", "chat"], ["/.mystical-chats/reading", "Reading", "chat"]]);
  assert.deepEqual(sidebarProjects(list, null).filter((x) => x.talk).map((x) => x.id), [TALK, "/.mystical-chats/reading"], "not the repository of that name");
  p = played("a chat in a place to talk");
  const made = await placeChat(p.d, TALK, { k: "main" }); p.done();
  assert.ok(made.ok); assert.deepEqual([made.chat.cwd, made.checkout], [`/home/you/work${TALK}`, null]);
  // Asked for a worktree all the same, this is the line that stopped it on the phone. It still refuses, and makes no chat.
  p = played("the worktrees of a place to talk", "the branches of a place to talk", "the worktrees of a place to talk", "the branches of a place to talk");
  const no = await placeChat(p.d, TALK, { k: "new", text: "Say hello" }); p.done();
  assert.ok(!no.ok && /has no git repository/.test(no.problem.message));
  p = played("a chat in a place to talk that isn't there");
  assert.equal(kind(await placeChat(p.d, "/.mystical-chats/nowhere", { k: "main" })), "not_found"); p.done();
  p = played("a chat outside the projects folder");
  assert.equal(kind(await placeChat(p.d, "/.mystical-chats/../../..", { k: "main" })), "not_found"); p.done();
  // A name that only starts the same is no place to talk, and a desktop that doesn't say where they are has none.
  const told = async (chats?: string) => { const link: NodeLink = { request: async () => ({ status: 200, body: { rel: "/", dirs: [], base: "/w", chats, projects: ["/.mystical-chats-old/x", "/general-chat", TALK] } }) }; return val(await createProjectsClient(link, "a".repeat(32)).projects()).projects.map((x) => x.kind); };
  assert.deepEqual([await told("/.mystical-chats"), await told()], [["repo", "repo", "chat"], ["repo", "repo", "repo"]]);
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
  const { studio, posts } = demo(), { d, s: safe, there } = studio;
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
  assert.equal(kind(await safe.removeWorktree(review, {} as typeof YES)), "invalid");
  assert.deepEqual(posts(), []);
  assert.deepEqual(val(await safe.removeWorktree(review, YES)), { kept: null });
  assert.ok(val(await d.checkouts("/shop")).branches.includes("wt/checkout"));
  assert.equal(await why(c), "stale");
});

test("P08 what changed since the review stops the removal", async () => {
  const { studio, posts } = demo(), { d, s: safe, there, desk } = studio;
  const c = await on(d, "wt/checkout"), t = there.tree("/shop", "wt/checkout"), review = val(await d.reviewRemoval(c));
  t.files.push("new.ts");
  assert.equal(kind(await safe.removeWorktree(review, YES)), "kept");
  t.files.pop(); t.head = "3333333333";
  assert.equal(kind(await safe.removeWorktree(review, YES)), "stale");
  t.head = c.head; t.branch = "other";
  assert.equal(kind(await safe.removeWorktree(review, YES)), "stale");
  t.branch = "wt/checkout";
  assert.deepEqual(posts(), []);
  desk.sendThere(IDS.longChat, "long work");
  assert.equal(kind(await safe.removeWorktree(review, YES)), "declined", "a turn works there: the desktop's own guard");
  assert.ok(there.tree("/shop", "wt/checkout"));
});

test("P09 a lost answer is said once and sent once", async () => {
  const { studio, world, posts } = demo(), { d, s: safe } = studio;
  for (const what of ["reply", "request"] as const) {
    world.lose(what);
    assert.equal(kind(await d.createWorktree({ project: "/shop", branch: `wt/${what}`, create: true, from: "main" })), "uncertain");
  }
  assert.deepEqual(posts(), ["git/worktree", "git/worktree"]);
  const now = val(await d.checkouts("/shop")).branches;
  assert.deepEqual([now.includes("wt/reply"), now.includes("wt/request")], [true, false], "only a read tells the two apart");
  const review = val(await d.reviewRemoval(await on(d, "wt/checkout")));
  world.lose("reply");
  assert.equal(kind(await safe.removeWorktree(review, YES)), "uncertain");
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
  assert.equal((await one.known(IDS.studio, IDS.longChat))?.folder, `${TREES}/wt-checkout`);
  assert.equal((await one.known(IDS.studio, IDS.shortChat))?.main, true);
  assert.equal(await one.known(IDS.laptop, IDS.longChat), null);
  const two = pinWorktrees(world.link, store);
  assert.equal((await two.known(IDS.studio, IDS.longChat))?.folder, `${TREES}/wt-checkout`);
  await two.forget(IDS.studio);
  assert.equal(kept.get(PINS_KEY), "[]");
});

/** Studio with a chat in wt/checkout that this phone made, and ways to write to any chat there. */
async function inTree(store?: PinStore, clock = manualClock()) {
  const it = demo({ clock }), { world, studio } = it, pins = pinWorktrees(world.link, store), d = createProjectsClient(pins.link, IDS.studio);
  const placed = await placeChat(d, "/shop", { k: "checkout", checkout: await on(d, "wt/checkout") });
  assert.ok(placed.ok);
  const left = () => it.posts().slice(1);          // all but making that chat
  const with_ = (p = pins) => ({
    send: (chatId = placed.chat.id, key = "draft-0001") => createMystical({ link: p.link, pairing: world.pairing }).desktop(IDS.studio).send({ chatId, project: "/shop", prompt: "Go on", key }),
    post: (path: string, body: Record<string, unknown>) => p.link.request({ nodeId: IDS.studio, method: "POST", path: `/node/api/${path}`, body }),
  });
  return { world, pins, id: placed.chat.id, left, with_, ...with_(), there: studio.there, desk: studio.desk, d };
}
const why = (t: { ok: boolean; why?: string }) => (t.ok ? "ok" : t.why);
const MAIN = "/home/you/work/shop";

test("P22 the app never sends the forced removal, whoever asks", async () => {
  const { studio, pins, posts } = demo(), { d } = studio;
  const review = val(await d.reviewRemoval(await on(d, "wt/checkout"))), got = await d.removeWorktree(review, YES);
  assert.equal(d.canRemove, false);
  assert.ok(!got.ok && got.problem.kind === "kept" && got.problem.why === "forced");
  assert.match(sayProjectProblem(got.problem, "Studio"), /only remove a worktree by force/);
  const raw = await pins.link.request({ nodeId: IDS.studio, method: "POST", path: "/node/api/git/worktree/remove", body: { project: "/shop", path: review.checkout.path } });
  assert.equal(raw.status, 409);
  assert.deepEqual(posts(), []);
  assert.ok(studio.there.tree("/shop", "wt/checkout"));
});

test("P23 a file saved at the last moment: lost by force, kept by a removal that looks for itself", async () => {
  const save = (there: ReturnType<typeof demo>["studio"]["there"]) => { there.atRemoval = () => { there.tree("/shop", "wt/checkout").files.push("late.ts"); }; };
  const a = demo(), c = await on(a.studio.d, "wt/checkout");
  save(a.studio.there);
  const forced = await a.world.link.request({ nodeId: IDS.studio, method: "POST", path: "/node/api/git/worktree/remove", body: { project: "/shop", path: c.path } });
  assert.equal((forced.body as { ok: boolean }).ok, true, "gone with late.ts in it");
  const b = demo(), { s: safe, there } = b.studio, review = val(await safe.reviewRemoval(await on(safe, "wt/checkout")));
  save(there);
  assert.equal(kind(await safe.removeWorktree(review, YES)), "declined");
  assert.deepEqual(there.tree("/shop", "wt/checkout").files, ["late.ts"]);
});

test("P24 a worktree that is gone, replaced, on another branch or not the chat's any more gets no prompt", async () => {
  const cases: [string, (x: Awaited<ReturnType<typeof inTree>>) => void][] = [
    ["gone", (x) => x.there.removeThere("/shop", "wt/checkout")],
    // The folder is there, and git doesn't know it as a worktree: the desktop's own 410 check would pass it.
    ["gone", (x) => { x.there.removeThere("/shop", "wt/checkout"); x.desk.spec.projects.push("/.worktrees/shop/wt-checkout"); }],
    ["branch", (x) => { x.there.tree("/shop", "wt/checkout").branch = "other"; }],
    ["branch", (x) => { x.there.tree("/shop", "wt/checkout").branch = ""; }],
    ["moved", (x) => x.there.moveChat(x.id, MAIN)],
    ["outside", (x) => { x.there.tree("/shop", "wt/checkout").outside = true; }],
  ];
  for (const [want, change] of cases) {
    const x = await inTree();
    change(x);
    assert.equal(why(await x.pins.mayRun(IDS.studio, x.id)), want);
    const got = await x.send();
    assert.ok(!got.ok && got.problem.kind === "invalid", `${want}: a refusal, so the words stay a draft`);
    assert.deepEqual([x.left(), x.there.ranIn], [[], []], want);
  }
});

test("P25 going on elsewhere takes a person who saw where, and is checked once more", async () => {
  const x = await inTree(), t = x.there.tree("/shop", "wt/checkout");
  t.branch = "other";
  const held = await x.pins.mayRun(IDS.studio, x.id);
  assert.ok(!held.ok && held.now);
  assert.equal(kind(await x.send()), "invalid", "asking changes nothing");
  t.branch = "third";
  assert.equal(why(await x.pins.accept(IDS.studio, x.id, held.now)), "branch", "changed again since it was shown");
  t.branch = "other";
  assert.equal(why(await x.pins.accept(IDS.studio, x.id, held.now)), "ok");
  assert.equal(kind(await x.send()), "ok");
  assert.deepEqual(x.there.ranIn.map((r) => r.folder), [`${TREES}/wt-checkout`]);
  const y = await inTree();
  y.there.moveChat(y.id, MAIN);
  const moved = await y.pins.mayRun(IDS.studio, y.id);
  assert.ok(!moved.ok && moved.now?.folder === MAIN);
  assert.equal(why(await y.pins.accept(IDS.studio, y.id, moved.now)), "ok");
  assert.equal(kind(await y.send()), "ok");
  // A main checkout chat somebody put in a worktree: the next list tells, and the next prompt waits for a person.
  const z = await inTree(), app = createMystical({ link: z.pins.link, pairing: z.world.pairing }).desktop(IDS.studio);
  await app.projects();
  await app.chats();
  assert.equal((await z.pins.known(IDS.studio, IDS.shortChat))?.main, true);
  z.there.moveChat(IDS.shortChat, `${TREES}/wt-checkout`);
  await app.chats();
  assert.equal(why(await z.pins.mayRun(IDS.studio, IDS.shortChat)), "moved");
});

test("P26 a lost pin is looked up before the prompt leaves, or the prompt stays", async () => {
  const broken: PinStore = { getItem: async () => { throw new Error("storage"); }, setItem: async () => { throw new Error("storage"); } };
  const garbled: PinStore = { getItem: async () => "{not json", setItem: async () => {} };
  for (const [what, store] of [["restart", undefined], ["storage error", broken], ["unreadable", garbled]] as const) {
    const x = await inTree(store), fresh = pinWorktrees(x.world.link, store);
    assert.equal(await fresh.known(IDS.studio, x.id), null, what);
    assert.equal(kind(await x.with_(fresh).send()), "ok", what);
    assert.deepEqual(x.there.ranIn.map((r) => r.folder), [`${TREES}/wt-checkout`], what);
    assert.equal((await fresh.known(IDS.studio, x.id))?.branch, "wt/checkout");
    const y = await inTree(store);
    y.there.removeThere("/shop", "wt/checkout");
    assert.equal(kind(await y.with_(pinWorktrees(y.world.link, store)).send()), "invalid", what);
    assert.deepEqual([y.left(), y.there.ranIn], [[], []], what);
  }
  const x = await inTree();
  await x.pins.forget(IDS.studio);
  x.there.removeThere("/shop", "wt/checkout");
  assert.equal(why(await x.pins.mayRun(IDS.studio, x.id)), "gone", "paired again: looked up anew");
});

test("P27 a phone at run can't look a folder up, so only a chat known to be in the main checkout goes on", async () => {
  const x = await inTree();
  x.desk.setLevel("run");
  assert.equal(why(await x.pins.mayRun(IDS.studio, x.id)), "unverified");
  assert.equal(kind(await x.send()), "invalid");
  assert.deepEqual(x.left(), []);
  const own = val(await createMystical({ link: x.pins.link, pairing: x.world.pairing }).desktop(IDS.studio).createChat({ project: "/shop" }) as ProjectResult<{ id: string }>);
  assert.equal(kind(await x.send(own.id)), "ok");
  await x.pins.forget(IDS.studio);
  assert.equal(kind(await x.send(own.id, "draft-0002")), "invalid", "its pin lost, nobody can say");
  assert.deepEqual(x.left(), ["sessions", "run"]);
});

test("P34 a saved main pin is checked after a relaunch: a chat moved since gets no prompt until a person agrees", async () => {
  for (const level of ["work", "admin"] as const) {
    const kept = new Map<string, string>(), store: PinStore = { getItem: async (k) => kept.get(k) ?? null, setItem: async (k, v) => { kept.set(k, v); } };
    const x = await inTree(store), at = (p: typeof x.pins) => createMystical({ link: p.link, pairing: x.world.pairing }).desktop(IDS.studio);
    x.desk.setLevel(level);
    const own = val(await at(x.pins).createChat({ project: "/shop" }) as ProjectResult<{ id: string }>).id;
    const same = pinWorktrees(x.world.link, store);
    assert.equal((await same.known(IDS.studio, own))?.main, true, "saved, and not yet looked at");
    assert.deepEqual(await same.mayRun(IDS.studio, own), { ok: true, folder: null, branch: null, basis: "fresh" });
    x.there.moveChat(own, `${TREES}/wt-checkout`);
    const later = pinWorktrees(x.world.link, store), before = x.left().length;
    assert.equal((await later.known(IDS.studio, own))?.main, true, "the saved pin is wrong now");
    const got = await x.with_(later).send(own);
    assert.ok(!got.ok && got.problem.kind === "invalid" && /works in another folder now/.test(got.problem.message));
    assert.deepEqual([x.left().length, x.there.ranIn], [before, []], "nothing left the phone");
    const held = await later.mayRun(IDS.studio, own);
    assert.ok(!held.ok && held.why === "moved" && held.now);
    x.desk.setLevel("run");
    assert.equal(why(await later.mayRun(IDS.studio, own)), "unverified", "seen elsewhere once, the old place isn't good at run either");
    x.desk.setLevel(level);
    const yes = await later.accept(IDS.studio, own, held.now);
    assert.ok(yes.ok && yes.basis === "fresh");
    assert.equal(kind(await x.with_(later).send(own)), "ok");
    assert.deepEqual(x.there.ranIn.map((r) => r.folder), [`${TREES}/wt-checkout`]);
  }
});

test("P35 at run a saved main pin still sends, and says it is only saved", async () => {
  const kept = new Map<string, string>(), store: PinStore = { getItem: async (k) => kept.get(k) ?? null, setItem: async (k, v) => { kept.set(k, v); } };
  const x = await inTree(store);
  x.desk.setLevel("run");
  const own = val(await createMystical({ link: x.pins.link, pairing: x.world.pairing }).desktop(IDS.studio).createChat({ project: "/shop" }) as ProjectResult<{ id: string }>).id;
  const later = pinWorktrees(x.world.link, store);
  assert.deepEqual(await later.mayRun(IDS.studio, own), { ok: true, folder: null, branch: null, basis: "saved" });
  assert.equal(kind(await x.with_(later).send(own)), "ok");
  assert.deepEqual(x.there.ranIn.map((r) => r.folder), [MAIN]);
  assert.equal(why(await later.mayQueue(IDS.studio, own)), "unverified", "a saved place is never enough for the queue");
  x.desk.setLevel("work");
  const now = await later.mayRun(IDS.studio, own);
  assert.ok(now.ok && now.basis === "fresh");
  const lost = pinWorktrees(x.world.link);
  x.desk.setLevel("run");
  const none = await lost.mayRun(IDS.studio, own);
  assert.ok(!none.ok && none.why === "unverified" && /A new chat in the main checkout/.test(none.message) && !/access/.test(none.message));
});

test("P36 only \"you may not look\" leaves a saved main pin standing: no answer or another refusal doesn't", async () => {
  const x = await inTree();
  const own = val(await createMystical({ link: x.pins.link, pairing: x.world.pairing }).desktop(IDS.studio).createChat({ project: "/shop" }) as ProjectResult<{ id: string }>).id, before = x.left().length;
  for (const how of ["reply", "request"] as const) {
    x.world.lose(how, (r) => r.path.includes("/sessions/"));
    const got = await x.send(own);
    assert.ok(!got.ok && got.problem.kind === "unreachable", kind(got));
  }
  x.world.lose("reply", (r) => r.path.includes("/sessions/"));
  assert.equal(why(await x.pins.mayRun(IDS.studio, own)), "unverified");
  const handle = x.desk.handle;
  for (const status of [404, 500]) {
    x.desk.handle = (f, m, p, b) => (p.includes("/sessions/") ? { status, body: { error: "no" } } : handle(f, m, p, b));
    assert.equal(kind(await x.send(own)), "invalid", String(status));
  }
  x.desk.handle = handle;
  assert.deepEqual([x.left().length, x.there.ranIn], [before, []]);
  assert.equal(kind(await x.send(own)), "ok");
});

test("P28 an answer lost while checking: not sent, asked once, and never uncertain", async () => {
  for (const part of ["/sessions/", "git/worktrees"]) for (const how of ["reply", "request"] as const) {
    const x = await inTree(), before = x.world.traffic.length;
    x.world.lose(how, (r) => r.path.includes(part));
    const got = await x.send();
    assert.ok(!got.ok && got.problem.kind === "unreachable", `${part} ${how}: ${kind(got)}`);
    assert.deepEqual(x.left(), []);
    assert.ok(x.world.traffic.slice(before).filter((r) => r.path.includes(part)).length <= 1, "no second try");
    assert.equal(kind(await x.send()), "ok", "and the person's own next try goes");
  }
});

test("P29 the queue starts nothing for a worktree, a lost one, or a chat nobody can place", async () => {
  const starts = (id: string): [string, Record<string, unknown>][] => [
    ["enqueue", { session_id: id, project: "/shop", text: "Later" }], ["resume", { session_id: id }], ["retry", { session_id: id, item_id: "q1" }],
    ["steer", { session_id: id, item_id: "q1" }], ["move", { session_id: IDS.shortChat, item_id: "q1", to: id }], ["something-new", { session_id: id }]];
  for (const state of ["worktree", "gone", "unknown"]) {
    const x = await inTree();
    if (state === "gone") x.there.removeThere("/shop", "wt/checkout");
    const id = state === "unknown" ? "nobody" : x.id;
    for (const [op, body] of starts(id)) {
      const got = await x.post(`queue/${op}`, body), said = got.body as { why: string; error: string };
      assert.deepEqual([got.status, said.why], [409, { worktree: "folder_queue", gone: "folder_gone", unknown: "folder_unverified" }[state]], `${state} ${op}`);
      assert.match(said.error, /Nothing was|nothing was/);
    }
    assert.deepEqual([x.left(), x.there.ranIn], [[], []], state);
  }
});

test("P30 a queue that can't hold a place starts nothing in the main checkout either, and what starts nothing always passes", async () => {
  const x = await inTree(), queue = (op: string, body: Record<string, unknown>) => x.post(`queue/${op}`, body);
  for (const [op, more] of [["enqueue", { project: "/shop", text: "Later" }], ["resume", {}], ["retry", { item_id: "q1" }], ["steer", { item_id: "q1" }], ["move", { item_id: "q1", to: IDS.shortChat }], ["rewrite", { item_id: "q1", text: "New" }]] as const) {
    const got = await queue(op, { session_id: op === "move" ? x.id : IDS.shortChat, ...more }); assert.deepEqual([got.status, (got.body as { why: string }).why], [409, "queue_old"], op);
  }
  assert.deepEqual(x.left(), [], "a move is judged by where it goes");
  x.there.removeThere("/shop", "wt/checkout");
  const quiet = ["remove", "bump", "reorder", "pause", "cancel", "clear-done"], before = x.left().length;
  for (const op of quiet) { await queue(op, { session_id: x.id, item_id: "q1" }); assert.equal(queueStartsIn(op, { session_id: x.id }), null); }
  await queue("steer", { session_id: x.id, text: "into the turn that runs" });
  assert.equal(x.left().length, before + quiet.length + 1);
  assert.equal((await x.pins.link.request({ nodeId: IDS.studio, method: "GET", path: `/node/api/queue?session=${x.id}` })).status, 200);
  assert.deepEqual([queueStartsIn("move", { session_id: "a", to: "b" }), queueStartsIn("enqueue", { session_id: "a" }), queueStartsIn("steer", { session_id: "a", text: "x" })], ["b", "a", null]);
  // Somebody there puts the main checkout's chat elsewhere: the queue is asked about each time.
  x.there.moveChat(IDS.shortChat, `${TREES}/fix-rounding`);
  assert.equal(((await queue("enqueue", { session_id: IDS.shortChat, project: "/shop", text: "Later" })).body as { why: string }).why, "folder_moved");
});

test("P31 what already waits is not protected: Stop passes, and the next one starts by itself", async () => {
  const clock = manualClock(), x = await inTree(undefined, clock), first = await x.send();
  assert.ok(first.ok && first.value.state === "started");
  x.desk.queueThere(x.id, "Queued earlier");
  x.there.removeThere("/shop", "wt/checkout");
  const app = createMystical({ link: x.pins.link, pairing: x.world.pairing }).desktop(IDS.studio);
  assert.equal(kind(await app.stop(first.value.jobId) as ProjectResult<unknown>), "ok", "Stop is never held back");
  clock.step(60_000);
  await app.chats();
  assert.deepEqual(x.there.ranIn.map((r) => r.folder), [`${TREES}/wt-checkout`, MAIN], "the desktop's own doing, in the main checkout");
  assert.equal(x.left().filter((p) => p === "run" || p.startsWith("queue/")).length, 1, "and the phone sent nothing for it");
});

test("P32 the wrapped link keeps the rest of the link, and the rest of the prompt", async () => {
  const seen: LinkRequest[] = [];
  class Native {
    #n = 7;
    async request(r: LinkRequest) { seen.push(r); return { status: 200, body: r.path.includes("sessions/") ? { session: { id: "c", project: "/shop", cwd: `${TREES}/x` } } : r.path.endsWith("/projects") ? { base: "/home/you/work", projects: ["/shop"] }
      : { worktrees: [{ path: `${TREES}/x`, branch: "x", head: "1", detached: false, is_main: false, rel: "/x" }] } }; }
    async bytes() { return { status: 200, type: "image/png", base64: String(this.#n) }; }
    later() { return this.#n; }
  }
  const raw = Object.freeze(new Native()), link = pinWorktrees(raw as unknown as NodeLink).link as unknown as Native;
  assert.equal((await link.bytes()).base64, "7");
  assert.equal(link.later(), 7);
  assert.ok("bytes" in link);
  assert.ok(!("bytes" in pinWorktrees({ request: (r) => raw.request(r) }).link), "and none where native has none");
  const body = Object.freeze({ session_id: "c", project: "/shop", prompt: "hi", pick_once: true, key: "draft-0001", force: true, images: ["x"] });
  await link.request({ nodeId: "n", method: "POST", path: "/node/api/run", body });
  assert.deepEqual(seen.at(-1)!.body, { ...body, cwd: `${TREES}/x` });
  assert.equal(seen.filter((r) => r.method === "POST").length, 1);
});

test("P33 why: where the real desktop ran them", () => {
  const main = ["the main checkout"], own = ["its own folder"];
  assert.deepEqual(ran, {
    "a prompt that names its folder": own,
    "a prompt that names its folder, removed during the relevance check": main,      // the gap that stays
    "a prompt that names its folder, gone before": [],
    "a prompt that names its old folder, the chat moved to the main one": main,
    "a prompt that names its folder, on another branch now": own,
    "a prompt that names its folder, a plain folder now": own,
    "queue/enqueue, the folder gone": main, "queue/retry, the folder gone": main,
    "queue/resume, queued while the folder was there": main,
    "a restart, queued while the folder was there": main,
    "queue/move to a chat whose folder is gone": main, "queue/enqueue in the main checkout": main,
  });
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
