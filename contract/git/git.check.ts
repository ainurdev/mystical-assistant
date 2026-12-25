/**
 * node --test contract/git/git.check.ts
 *
 * answers.json and effects.json are the independent side: contract/git/real_answers.py and
 * real_effects.py got them from the real handlers and the real git.py. The client is played against it, and the mock is held to its statuses, words and
 * fields. The rest is behaviour, by an id each (G01…) for the report.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { askAgentDraft, createGitClient, createGitMemory, diffLines, folderOf, GIT_ROUTES, inNextCommit, isDiffOf, OPEN_KEY, partOf, sayFinish, sayGitProblem, sayPr, sayReview, standing, webUrl,
  type Doing, type GitClient, type GitResult, type GitState, type Place, type Review } from "../../shared/git/index.ts";
import type { LinkRequest, NodeLink } from "../../shared/node/index.ts";
import { IDS, manualClock } from "../mock/index.ts";
import { checkoutOf, createGitDemo, fileOf, mockStore, PROPOSED, type MockCheckout } from "./mock.ts";

interface Said { name: string; level: string; method: "GET" | "POST"; path: string; sent?: any; status: number; body: Record<string, any>; ran?: { in: string }[] }
const { answers } = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[] };
const effects = JSON.parse(readFileSync(new URL("./effects.json", import.meta.url), "utf8")).cases as Record<string, { did: Record<string, any> }>;
const said = (name: string): Said => { const a = answers.find((x) => x.name === name); assert.ok(a, `no answer recorded for "${name}"`); return a; };
const val = <T>(r: GitResult<T>): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const kind = (r: GitResult<unknown>): string => (r.ok ? "ok" : r.problem.kind);
const YES = { confirmed: true } as const, WT = "/home/you/work/.worktrees/shop/fix-rounding";
const same = (a: Said, r: LinkRequest) => a.method === r.method && a.path === r.path;

/** A desktop that gives the recorded reads, and to a write the answer named. `patch` changes a read's fields. */
function played(write = "", patch: Record<string, object> = {}): { d: GitClient; posts: LinkRequest[] } {
  const posts: LinkRequest[] = [];
  const link: NodeLink = { async request(r) {
    if (r.method === "POST") { posts.push(r); const a = said(write); return { status: a.status, body: a.body }; }
    const a = answers.find((x) => same(x, r) && x.status === 200);
    assert.ok(a, `the real desktop was never asked ${r.path}`);
    return { status: 200, body: { ...a.body, ...patch[a.name] } };
  } };
  return { d: createGitClient(link, "a".repeat(32), { memory: createGitMemory(mockStore()) }), posts };
}
/** With the proposed checked write, on both sides. `real`: as every desktop is, and the app too. */
function demo({ real, ...o }: Parameters<typeof createGitDemo>[0] & { real?: boolean } = {}) {
  const { world, git } = createGitDemo({ clock: manualClock(), latencyMs: 0, checked: !real, ...o }), store = mockStore();
  const client = (id: string) => createGitClient(world.link, id, { memory: createGitMemory(store), ...(real ? {} : { proposed: PROPOSED }) });
  const at = (id: string) => ({ d: client(id), there: git.get(id)!, desk: world.desktop(id) });
  return { world, store, client, at, studio: at(IDS.studio), laptop: at(IDS.laptop), posts: () => world.traffic.filter((r) => r.method === "POST").map((r) => { const b = r.body as { do?: string }; return b.do ?? r.path.replace("/node/api/", ""); }) };
}
const placeOn = async (d: GitClient, branch: string | null, project = "/shop"): Promise<Place> => val(await d.places(project)).find((p) => p.branch === branch)!;
const stateOn = async (d: GitClient, branch: string | null, project = "/shop"): Promise<GitState> => val(await d.read(await placeOn(d, branch, project)));
const row = (s: GitState, path: string) => s.files.find((f) => f.path === path)!;
const go = async (d: GitClient, s: GitState, doing: Doing) => d.act(val(await d.review(s, doing)), YES);

// ── Against the bridge's own answers ─────────────────────────────────────────

test("G01 the client reads what the bridge answers", async () => {
  const { d } = played(), places = val(await d.places("/shop"));
  assert.deepEqual(places.map((p) => [p.key, p.path, p.branch, p.main]), [["/shop", "/home/you/work/shop", "main", true], ["/.worktrees/shop/fix-rounding", WT, "fix/rounding", false]]);
  const s = val(await d.read(places[1]!));
  assert.deepEqual([s.ahead, s.behind, s.upstream, s.incoming?.clash, s.ledger?.ref], [1, 2, "origin/fix/rounding", ["src/round.ts"], "origin/main"]);
  assert.deepEqual([row(s, "src/round.ts").staged, row(s, "src/round.ts").unstaged], [true, true], "partly staged");
  assert.ok(isDiffOf(val(await d.diff(s.place, row(s, "src/round.ts"))), "src/round.ts"));
  assert.equal(val(await d.history(s.place))[0]!.here, true);
  assert.equal(val(await d.branches("/shop")).base, "main");
  assert.equal(val(await d.issues("/shop")).issues[0]!.number, 7);
  assert.equal(val(await d.agentLevel({ project: "/shop" })).level, "ask");
  const at = val(await d.locate({ project: "/shop", chatId: "2".padStart(32, "0"), folder: null }));
  assert.equal(at.path, WT, "the desktop's word on where a chat works");
});

const ALL = (s: GitState): Doing[] => [
  { do: "stage", files: s.files.filter((f) => f.unstaged && !f.staged) }, { do: "unstage", files: s.files.filter((f) => f.staged) }, { do: "discard", file: s.files[0]! },
  { do: "commit", what: "staged", message: "x" }, { do: "commit", what: "all", message: "x" }, { do: "push" }, { do: "pull" }, { do: "merge" }, { do: "update" }, { do: "undo" }, { do: "pr", title: "x", body: "" },
];

test("G02 on a desktop as it is, no write is offered, whatever the state, and none is sent", async () => {
  const p = played(), s = val(await p.d.read(val(await p.d.places("/shop"))[1]!));
  assert.deepEqual([p.d.writes, s.mark], [false, null]);
  for (const doing of ALL(s)) assert.equal(kind(await p.d.review(s, doing)), "unbound", doing.do);
  assert.deepEqual(p.posts, []);
  // Handed in, but the desktop hasn't got it: no way around.
  const { studio, posts } = demo();
  studio.there.checked = false;
  for (const branch of ["fix/rounding", "wt/checkout", "wt/both-moved", "feat/gift-cards"]) { const x = await stateOn(studio.d, branch); assert.equal(x.mark, null); for (const doing of ALL(x)) assert.equal(kind(await studio.d.review(x, doing)), "unbound"); }
  // Gone between the review and the yes.
  studio.there.checked = true;
  const r = val(await studio.d.review(await stateOn(studio.d, "fix/rounding"), { do: "push" }));
  studio.there.checked = false;
  assert.notEqual(kind(await studio.d.act(r, YES)), "ok");
  assert.deepEqual([posts(), studio.there.ran], [[], []]);
});

test("G03 why: the real desktop does it to whatever is there by then", () => {
  const did = (n: string) => effects[n]!.did;
  assert.deepEqual(did("commit staged, index emptied").committed, ["a.txt", "b.txt", "secret.env"], "one file was reviewed");
  assert.equal(did("commit staged, other branch").main, "for work");
  assert.equal(did("push, other branch")["origin/main"], "not for anyone");
  assert.equal(did("pull request, one more commit")["origin/work"], "never seen");
  assert.equal(did("discard, edited after").folder, "one\n", "the unseen work is gone");
  assert.deepEqual([did("stage, other branch").on, did("stage, edited after").staged, did("unstage, staged again after").folder], ["main", "never seen\n", "one\n"]);
  assert.deepEqual([did("stage, a name with brackets").staged, did("stage, a link").staged], [["[id].txt", "i.txt"], ["b.txt"]]);
  for (const n of ["pull, other branch", "merge, other branch", "base merged in, other branch", "undo, one more commit"]) assert.equal(did(n).ok, true, n);
  assert.equal(did("fetch")["folder, index and branches as before"], true);
  // And the route reads nothing that would say what was reviewed, nor the agent's level.
  for (const n of ["a commit that says what it was reviewed on", "a push that says what it was reviewed on", "a commit while the agent's level is off", "a push while the agent's level is off"]) assert.deepEqual([said(n).status, said(n).body.ok, said(n).ran!.length], [200, true, 1], n);
  assert.deepEqual([said("the proposed checked write").status, said("a proposed checked write").status], [404, 404]);
});

test("G04 a link's diff names another file, so its discard isn't offered", async () => {
  assert.equal(isDiffOf(said("a link's diff").body.diff, "link.ts"), false);
  assert.deepEqual(said("discard a link").sent.paths, ["link.ts"], "the real one was asked about the link");
  const { studio, posts } = demo(), s = await stateOn(studio.d, "fix/rounding"), f = studio.there.at("/shop", "fix/rounding").files.find((x) => x.path === "src/round.ts")!;
  f.diff = f.diff.replaceAll("src/round.ts", "src/other.ts");
  assert.equal(kind(await studio.d.review(s, { do: "discard", file: row(s, "src/round.ts") })), "held");
  assert.equal(kind(await studio.d.review(s, { do: "draft" })), "held", "nor is the file behind it sent to a model");
  assert.deepEqual(posts(), []);
});

test("G05 the danger is real: by project and branch a push lands in main, by the folder's key it is refused", () => {
  assert.equal(said("a push by project and branch, its worktree gone").ran![0]!.in, "/home/you/work/shop");
  const own = said("a push by the folder's own key, the folder gone");
  assert.deepEqual([own.status, own.ran ?? []], [400, []]);
});

test("G06 the mock answers with the bridge's statuses, words and fields", () => {
  const shape = (x: unknown): unknown => Array.isArray(x) ? "list" : x && typeof x === "object" ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, typeof (x as any)[k]])) : typeof x;
  const { studio: { desk, there } } = demo(), from = { deviceId: desk.device!.id, route: "lan" as const };
  const wt = there.at("/shop", "fix/rounding");
  for (const a of answers) {
    // What the recording had to arrange, or a chat only it has. G07, G11 and G15 cover these.
    if (/chat|agent did|gone|took too long|hook|refused|switched off|clash|merged in|undo$|a pull request|the pull request|link|nobody has|a commit that isn't|checked write/.test(a.name)) continue;
    desk.setLevel(a.level as "work");
    const got = desk.handle(from, a.method, a.path.replace("b2b2b2b2b2", wt.commits[0]!.sha.slice(0, 10)), a.sent);
    assert.equal(got.status, a.status, a.name);
    if (a.status !== 200) { assert.deepEqual(got.body, a.body, a.name); continue; }
    const mine = shape(got.body) as Record<string, string>;
    for (const [k, v] of Object.entries(shape(a.body) as Record<string, string>)) if (a.body[k] !== null) assert.equal(mine[k], v, `${a.name}: ${k}`);
  }
});

test("G07 what the desktop lets through by level", async () => {
  const { studio, posts } = demo();
  for (const level of ["run", "work", "admin"] as const) {
    studio.desk.setLevel(level);
    assert.equal(kind(await studio.d.places("/shop")), level === "run" ? "access" : "ok");
    assert.equal(kind(await studio.d.agentLevel({ project: "/shop" })), level === "admin" ? "ok" : "access");
  }
  assert.deepEqual(posts(), []);
  assert.ok(GIT_ROUTES.every((r) => r.level !== "run"));
});

// ── Exactly this folder ──────────────────────────────────────────────────────

test("G08 a removed worktree is never swapped for the main checkout", async () => {
  const { studio, posts } = demo(), s = await stateOn(studio.d, "fix/rounding");
  const r = val(await studio.d.review(s, { do: "commit", what: "staged", message: "x" }));
  studio.there.removeThere("/shop", "fix/rounding");
  assert.equal(kind(await studio.d.act(r, YES)), "stale");
  assert.equal(kind(await studio.d.read(s.place)), "stale");
  assert.equal(kind(await studio.d.locate({ project: "/shop", folder: s.place.path })), "stale");
  assert.equal(kind(await studio.d.locate({ project: "/shop", folder: null })), "stale", "an unknown folder isn't main");
  assert.deepEqual(posts(), []);
});

test("G09 removed between the last look and the write: refused there, and nothing runs", async () => {
  const { studio, posts } = demo(), s = await stateOn(studio.d, "fix/rounding");
  const r = val(await studio.d.review(s, { do: "push" }));
  studio.there.race(() => studio.there.removeThere("/shop", "fix/rounding"));
  assert.equal(kind(await studio.d.act(r, YES)), "stale");
  assert.deepEqual([posts(), studio.there.ran], [["push"], []]);
});

test("G10 a folder switched to another branch, or another commit, stops the write", async () => {
  for (const change of [(t: MockCheckout) => { t.branch = "other"; }, (t: MockCheckout) => { t.commits.unshift({ ...t.commits[0]!, sha: "d".repeat(40) }); t.ahead++; }]) {
    const { studio, posts } = demo(), s = await stateOn(studio.d, "fix/rounding"), r = val(await studio.d.review(s, { do: "push" }));
    change(studio.there.at("/shop", "fix/rounding"));
    const got = await studio.d.act(r, YES);
    assert.equal(kind(got), "stale");
    assert.deepEqual(posts(), []);
  }
  const { studio } = demo(), p = await placeOn(studio.d, "fix/rounding");
  studio.there.at("/shop", "fix/rounding").branch = "other";
  const now = await studio.d.read(p);
  assert.ok(!now.ok && now.problem.kind === "stale" && now.problem.now?.branch === "other", "what it is on now is offered, not opened");
});

test("G11 a chat's folder comes from the desktop, else from its row, else not at all", async () => {
  const { studio } = demo(), longChat = IDS.longChat;
  assert.equal(val(await studio.d.locate({ project: "/shop", chatId: longChat, folder: "/home/you/work/shop" })).branch, "fix/rounding", "the desktop's word wins");
  studio.there.removeThere("/shop", "fix/rounding");
  assert.equal(kind(await studio.d.locate({ project: "/shop", chatId: longChat, folder: "/home/you/work/shop" })), "stale", "its folder is gone, and the row's isn't used");
  assert.equal(val(await studio.d.locate({ project: "/shop", chatId: IDS.shortChat, folder: "/home/you/work/shop" })).main, true, "a chat it says nothing about");
  assert.equal(folderOf({ cwd: "/a", work_cwd: "/b" }), "/b");
  assert.deepEqual([folderOf({ cwd: "/a", node: "x" }), folderOf({ cwd: "/a", missing: true }), folderOf({ cwd: "/a", origin: "mirror:x" }), folderOf({})], [null, null, null, null]);
});

test("G12 two desktops with the same project and branch stay apart", async () => {
  const { studio, laptop } = demo(), a = await stateOn(studio.d, "fix/rounding"), b = await stateOn(laptop.d, "fix/rounding");
  assert.notEqual(a.place.head, b.place.head);
  assert.equal(kind(await laptop.d.read(a.place)), "invalid");
  assert.equal(kind(await laptop.d.review(a, { do: "push" })), "invalid");
  val(await go(laptop.d, b, { do: "push" }));
  assert.deepEqual([studio.there.ran.length, laptop.there.ran.map((r) => r.what)], [0, ["push"]]);
});

// ── One yes, one write ───────────────────────────────────────────────────────

test("G13 nothing is written without a yes, and one yes writes once", async () => {
  const { studio, posts } = demo(), s = await stateOn(studio.d, "fix/rounding"), r = val(await studio.d.review(s, { do: "push" }));
  assert.equal(kind(await studio.d.act(r, {} as never)), "invalid");
  assert.equal(kind(await studio.d.act({ ...r } as Review, YES)), "stale", "a made-up review");
  const [one, two] = await Promise.all([studio.d.act(r, YES), studio.d.act(r, YES)]);
  assert.deepEqual([kind(one), kind(two)], ["ok", "stale"]);
  assert.deepEqual(posts(), ["push"]);
});

test("G14 a lost answer stops the folder until someone looks, and is never sent again", async () => {
  for (const [lose, outcome] of [["reply", "done"], ["request", "not_seen"]] as const) for (const doing of [{ do: "push" }, { do: "undo" }, { do: "commit", what: "staged", message: "fix: one\nline\n\nbody" }] as Doing[]) {
    const { world, studio, posts } = demo(), s = await stateOn(studio.d, "fix/rounding");
    world.lose(lose);
    assert.equal(kind(await go(studio.d, s, doing)), "uncertain");
    assert.equal(kind(await studio.d.review(s, { do: "push" })), "held");
    world.down.add("lan");
    assert.equal(kind(await studio.d.settle(s.place)), "unreachable");
    assert.ok(studio.d.open(s.place), "not being able to look settles nothing");
    world.down.clear();
    assert.equal(val(await studio.d.settle(s.place)).outcome, outcome, `${doing.do}, ${lose}`);
    assert.equal(studio.d.open(s.place), null);
    assert.equal(posts().length, 1);
  }
});

test("G15 \"git timed out\" is a lost answer, and another commit there isn't taken for ours", async () => {
  const { studio } = demo(), s = await stateOn(studio.d, "fix/rounding");
  studio.there.refuse("git timed out");
  assert.equal(kind(await go(studio.d, s, { do: "commit", what: "staged", message: "mine" })), "uncertain");
  const t = studio.there.at("/shop", "fix/rounding");
  t.commits.unshift({ ...t.commits[0]!, sha: "e".repeat(40), subject: "someone else's" }); t.ahead++;
  assert.equal(val(await studio.d.settle(s.place)).outcome, "unknown");
  studio.there.refuse("the hook said no");
  assert.equal(kind(await go(studio.d, await stateOn(studio.d, "fix/rounding"), { do: "commit", what: "staged", message: "mine" })), "declined");
});

// ── Staged and unstaged ──────────────────────────────────────────────────────

test("G16 a commit of what is staged leaves the rest, and says so", async () => {
  const { studio, world } = demo(), s = await stateOn(studio.d, "fix/rounding");
  const r = val(await studio.d.review(s, { do: "commit", what: "staged", message: "fix: round once" })), words = sayReview(r, "Studio").cares.join(" ");
  assert.match(words, /Only the staged part of src\/round\.ts/);
  assert.match(words, /stay/);
  val(await studio.d.act(r, YES));
  const sent = world.traffic.find((x) => x.method === "POST")!.body as { what: string; paths: string[] };
  assert.deepEqual([sent.what, sent.paths], ["staged", ["src/basket.ts", "src/round.ts"]]);
  const after = await stateOn(studio.d, "fix/rounding");
  assert.deepEqual([row(after, "src/round.ts").staged, row(after, "src/round.ts").unstaged, row(after, "notes.txt").isNew, after.ahead], [false, true, true, 2]);
  assert.equal(kind(await studio.d.review(s, { do: "commit", what: "all", message: "x" })), "held", "not everything while something is staged");
});

test("G17 everything unstaged there meanwhile: the commit stops, or it would take all of it", async () => {
  const { studio, posts } = demo(), s = await stateOn(studio.d, "fix/rounding"), r = val(await studio.d.review(s, { do: "commit", what: "staged", message: "x" }));
  for (const f of studio.there.at("/shop", "fix/rounding").files) if (f.x === "M") Object.assign(f, { x: ".", y: "M" });
  assert.equal(kind(await studio.d.act(r, YES)), "stale");
  assert.deepEqual(posts(), []);
});

test("G18 a move is one row and takes both its ends", async () => {
  const { studio, world } = demo(), s = await stateOn(studio.d, "fix/rounding"), f = row(s, "src/rules/cents.ts");
  assert.deepEqual([f.from, row(s, "src/cents.ts")], ["src/cents.ts", undefined]);
  val(await go(studio.d, s, { do: "stage", files: [f] }));
  assert.deepEqual((world.traffic.find((r) => r.method === "POST")!.body as { paths: string[] }).paths, ["src/cents.ts", "src/rules/cents.ts"]);
  assert.equal(row(await stateOn(studio.d, "fix/rounding"), "src/rules/cents.ts").staged, true);
});

test("G19 a discard names the loss, and stops when the lines changed under it", async () => {
  const { studio, posts } = demo(), s = await stateOn(studio.d, "fix/rounding"), r = val(await studio.d.review(s, { do: "discard", file: row(s, "src/round.ts") }));
  assert.match(sayReview(r, "Studio").cares.join(" "), /can't be undone/);
  const f = studio.there.at("/shop", "fix/rounding").files.find((x) => x.path === "src/round.ts")!;
  f.diff = f.diff.replace("rule(1)", "rule(9)");      // the same count of lines
  assert.equal(kind(await studio.d.act(r, YES)), "stale");
  assert.deepEqual(posts(), []);
});

test("G20 what can't be done safely from here isn't offered", async () => {
  const { studio, posts } = demo(), t = studio.there.at("/shop", "feat/gift-cards");
  const why = async (doing: (s: GitState) => Doing) => kind(await studio.d.review(await stateOn(studio.d, t.branch || null), doing(await stateOn(studio.d, t.branch || null))));
  const all: Doing = { do: "commit", what: "all", message: "x" };
  t.files = Array.from({ length: 501 }, (_, i) => fileOf(`src/${i}.ts`, "??", 1, 0));
  assert.equal(await why(() => all), "held", "the desktop would drop the 501st");
  t.files = [fileOf("src/a.ts", "UU", 1, 1, { status: "U" })];
  assert.equal(await why(() => all), "held", "a conflict");
  t.files = [fileOf("vendor/kit/", "??", 0, 0)];
  assert.equal(await why(() => all), "held", "a repository inside");
  t.files = [fileOf("src/a.ts", ".M", 1, 1)]; t.branch = "";
  assert.equal(await why(() => all), "held", "a commit on no branch");
  assert.equal(await why(() => ({ do: "push" })), "held");
  assert.equal(kind(await studio.d.review(await stateOn(studio.d, "main", "/notes"), { do: "push" })), "held", "no origin");
  assert.equal(kind(await studio.d.review(await stateOn(studio.d, "wt/checkout"), { do: "pr", title: "Again", body: "" })), "held", "one is open");
  assert.deepEqual(posts(), []);
});

test("G21 stale rows aren't acted on", async () => {
  const { studio } = demo(), old = await stateOn(studio.d, "fix/rounding"), now = await stateOn(studio.d, "fix/rounding");
  assert.equal(kind(await studio.d.review(now, { do: "stage", files: [row(old, "notes.txt")] })), "stale");
});

// ── Remotes, pull requests, a model ──────────────────────────────────────────

test("G22 both sides moved: no pull, a merge only when tested clean, no push over it", async () => {
  const { studio, posts } = demo(), clean = await stateOn(studio.d, "wt/both-moved"), clash = await stateOn(studio.d, "wt/clash");
  assert.equal(kind(await studio.d.review(clean, { do: "pull" })), "held");
  assert.equal(kind(await studio.d.review(clean, { do: "push" })), "held");
  assert.equal(kind(await studio.d.review(clash, { do: "merge" })), "clash");
  studio.there.at("/shop", "wt/clash").clash = null;
  assert.equal(kind(await studio.d.review(await stateOn(studio.d, "wt/clash"), { do: "merge" })), "held", "untested");
  val(await go(studio.d, clean, { do: "merge" }));
  assert.deepEqual(posts(), ["merge"]);
  assert.equal((await stateOn(studio.d, "wt/both-moved")).behind, 0);
});

test("G23 a push the remote refuses is a no, and nothing is forced or fetched after it", async () => {
  const { studio, posts } = demo(), s = await stateOn(studio.d, "fix/rounding");
  studio.there.at("/shop", "fix/rounding").waiting = [{ sha: "f0f0f0f", subject: "Theirs", ts: 1 }];
  assert.equal(kind(await go(studio.d, s, { do: "push" })), "declined");
  assert.deepEqual(posts(), ["push"]);
  val(await studio.d.fetch(s.place, s.fetchedAt));
  assert.match(standing({ ...(await stateOn(studio.d, "fix/rounding")), files: [] }), /both moved/);
});

test("G24 a pull request: pushed first, into the desktop's base, and a refusal says it may be half done", async () => {
  const { studio, world } = demo(), s = await stateOn(studio.d, "feat/gift-cards"), pr: Doing = { do: "pr", title: "Gift cards", body: "" };
  const r = val(await studio.d.review(s, pr));
  assert.match(sayReview(r, "Studio").cares.join(" "), /has been pushed all the same/);
  assert.equal(val(await studio.d.act(r, YES)).pr!.number, 13);
  const { id, mark, ...sent } = world.traffic.find((x) => x.method === "POST")!.body as Record<string, unknown>;
  assert.ok(id && mark);
  assert.deepEqual(sent, { project: s.place.key, path: s.place.path, branch: "feat/gift-cards", head: s.place.head, do: "pr", base: "main", title: "Gift cards", body: "" });
  assert.equal(val(await studio.d.pullRequest(s.place)).pr!.status, "running");
  assert.deepEqual([webUrl("https://github.com/a/b/pull/1"), webUrl("javascript:alert(1)"), webUrl("https://github.com.evil.example/a/b")], ["https://github.com/a/b/pull/1", null, null]);
  assert.equal(sayPr(val(await studio.d.pullRequest(await placeOn(studio.d, "wt/checkout"))).pr!).tone, "bad");
});

test("G25 GitHub, the remote and a model are asked only when told to", async () => {
  const { studio, world } = demo(), s = await stateOn(studio.d, "fix/rounding");
  val(await studio.d.locate({ project: "/shop", chatId: IDS.longChat, folder: null }));
  val(await studio.d.history(s.place)); val(await studio.d.branches("/shop")); val(await studio.d.diff(s.place, s.files[0]!));
  val(await go(studio.d, s, { do: "commit", what: "staged", message: "x" }));
  assert.ok(!world.traffic.some((r) => /github|commit-message|fetch/.test(r.path)));
});

test("G26 the draft warns that unstaged edits of a partly staged file go too, and sends only the next commit's files", async () => {
  const { studio, world } = demo(), s = await stateOn(studio.d, "fix/rounding"), r = val(await studio.d.review(s, { do: "draft" }));
  assert.match(sayReview(r, "Studio").cares.join(" "), /src\/round\.ts is only partly staged\. The unstaged edits are sent too/);
  assert.equal(val(await studio.d.act(r, YES)).message, "fix(basket): round the total once");
  assert.deepEqual((world.traffic.find((x) => x.method === "POST")!.body as { paths: string[] }).paths, inNextCommit(s).map((f) => f.path));
  studio.there.drafts = false;
  assert.equal(kind(await go(studio.d, s, { do: "draft" })), "off");
});

test("G27 an older desktop, one that is off, and a state git can't read", async () => {
  const { studio, world } = demo(), p = await placeOn(studio.d, "fix/rounding");
  studio.desk.lacks.add("git/ledger");
  assert.equal(val(await studio.d.read(p)).ledger, null);
  assert.equal(kind(await studio.d.review(val(await studio.d.read(p)), { do: "pr", title: "x", body: "" })), "held");
  studio.there.at("/shop", "fix/rounding").broken = true;
  assert.equal(kind(await studio.d.read(p)), "desktop", "not a clean checkout");
  world.down.add("lan");
  assert.equal(kind(await studio.d.read(p)), "unreachable");
  world.down.clear();
  studio.desk.lacks.add("git");
  assert.equal(kind(await studio.d.places("/shop")), "unavailable");
});

test("G28 a diff as lines", () => {
  assert.deepEqual(diffLines("diff --git a/x b/x\nnew file mode 100644\n--- /dev/null\n+++ b/x\n@@ -0,0 +1 @@\n+--- not a header\n\\ No newline at end of file\n").map((l) => l.kind), ["note", "hunk", "add", "note"]);
  assert.ok(isDiffOf('diff --git "a/caf\\303\\251.txt" "b/caf\\303\\251.txt"\n', "café.txt"));
  assert.equal(checkoutOf("/x", "").upstream, "");
});

// ── The desktop decides at the moment of the write ───────────────────────────

test("G30 what changes at the write itself: refused, nothing done, for every kind of step", async () => {
  const cases: [string, (s: GitState) => Doing, (t: MockCheckout) => void][] = [
    ["fix/rounding", () => ({ do: "commit", what: "staged", message: "x" }), (t) => { for (const f of t.files) if (f.x !== "?") Object.assign(f, { x: ".", y: "M" }); }],
    ["fix/rounding", () => ({ do: "commit", what: "staged", message: "x" }), (t) => { t.files.find((f) => f.path === "notes.txt")!.x = "A"; }],
    ["fix/rounding", () => ({ do: "commit", what: "staged", message: "x" }), (t) => { t.branch = "main2"; }],
    ["fix/rounding", (s) => ({ do: "stage", files: [row(s, "notes.txt")] }), (t) => { const f = t.files.find((x) => x.path === "notes.txt")!; f.diff += "+more\n"; }],
    ["fix/rounding", (s) => ({ do: "unstage", files: [row(s, "src/basket.ts")] }), (t) => { t.branch = "main2"; }],
    ["fix/rounding", (s) => ({ do: "discard", file: row(s, "src/round.ts") }), (t) => { const f = t.files.find((x) => x.path === "src/round.ts")!; f.diff = f.diff.replace("rule(1)", "rule(9)"); }],
    ["fix/rounding", () => ({ do: "push" }), (t) => { t.commits.unshift({ ...t.commits[0]!, sha: "d".repeat(40) }); }],
    ["fix/rounding", () => ({ do: "undo" }), (t) => { t.commits.unshift({ ...t.commits[0]!, sha: "d".repeat(40) }); }],
    ["feat/gift-cards", () => ({ do: "pr", title: "x", body: "" }), (t) => { t.commits.unshift({ ...t.commits[0]!, sha: "d".repeat(40) }); }],
    ["wt/both-moved", () => ({ do: "merge" }), (t) => { t.incoming.push({ sha: "f1f1f1f", subject: "More", ts: 1 }); }],
    ["wt/checkout", () => ({ do: "update" }), (t) => { t.baseBehind++; }],
  ];
  for (const [branch, doing, change] of cases) {
    const { studio, posts, store } = demo(), s = await stateOn(studio.d, branch), d = doing(s), r = val(await studio.d.review(s, d)), t = studio.there.at("/shop", branch);
    studio.there.race(() => change(t));
    assert.equal(kind(await studio.d.act(r, YES)), "stale", d.do);
    assert.deepEqual([posts(), studio.there.ran, store.rows.get(OPEN_KEY)], [[d.do], [], "[]"], `${d.do}: asked once, nothing ran, nothing tried another way`);
  }
});

test("G31 one checked commit goes through, and takes what was reviewed", async () => {
  const { studio, posts, store } = demo(), s = await stateOn(studio.d, "fix/rounding");
  val(await go(studio.d, s, { do: "commit", what: "staged", message: "fix: round once" }));
  const t = studio.there.at("/shop", "fix/rounding");
  assert.deepEqual([posts(), t.commits[0]!.subject, t.commits[0]!.files.map((f) => f.name)], [["commit"], "fix: round once", ["src/basket.ts", "src/round.ts"]]);
  assert.equal(store.rows.get(OPEN_KEY), "[]");
});

test("G32 a lost answer over a restart: still shut, nothing sent by itself, until a person looks", async () => {
  const { world, studio, client, posts } = demo(), s = await stateOn(studio.d, "fix/rounding");
  world.lose("reply");
  assert.equal(kind(await go(studio.d, s, { do: "push" })), "uncertain");
  const later = client(IDS.studio), now = val(await later.read(s.place));
  assert.equal(later.open(s.place)?.do, "push");
  for (const doing of ALL(now)) assert.equal(kind(await later.review(now, doing)), "held");
  val(await later.locate({ project: "/shop", chatId: IDS.longChat, folder: null })); val(await later.history(s.place));
  assert.deepEqual(posts(), ["push"], "reading on sends nothing");
  assert.equal(val(await later.settle(s.place)).outcome, "done");
  assert.equal(client(IDS.studio).open(s.place), null);
  assert.deepEqual(posts(), ["push"]);
});

test("G33 killed while the write was on its way: noted before it left", async () => {
  const { world, studio, client, store } = demo(), s = await stateOn(studio.d, "fix/rounding"), r = val(await studio.d.review(s, { do: "push" }));
  let noted = "";
  const real = world.link.request;
  world.link.request = (q) => { if (q.method === "POST") { noted = store.rows.get(OPEN_KEY) ?? ""; return new Promise(() => { /* the app is gone */ }); } return real(q); };
  void studio.d.act(r, YES);
  while (!noted) await new Promise((x) => setTimeout(x, 1));
  world.link.request = real;
  const later = client(IDS.studio), now = val(await later.read(s.place));
  assert.equal(kind(await later.review(now, { do: "push" })), "held");
  assert.equal(val(await later.settle(s.place)).outcome, "not_seen");
});

test("G34 without notes nothing is written: no storage, one that fails, one that can't be read", async () => {
  for (const how of ["none", "fails", "unreadable"]) {
    const { world, posts } = demo(), store = mockStore();
    if (how === "unreadable") store.rows.set(OPEN_KEY, "{");
    const d = createGitClient(world.link, IDS.studio, { memory: createGitMemory(how === "none" ? undefined : store), proposed: PROPOSED }), s = await stateOn(d, "fix/rounding"), r = await d.review(s, { do: "push" });
    store.broken = how === "fails";
    assert.equal(kind(r.ok ? await d.act(r.value, YES) : r), "held", how);
    assert.deepEqual(posts(), [], how);
  }
});

test("G35 words outlast a screen, and go with the access or the desktop", async () => {
  const { studio, laptop, client } = demo(), p = await placeOn(studio.d, "fix/rounding"), other = await placeOn(studio.d, "wt/checkout"), m = studio.d.memory;
  m.write(p, { message: "half a thought" }); laptop.d.memory.write(await placeOn(laptop.d, "fix/rounding"), { message: "theirs" });
  assert.deepEqual([m.draft(p).message, m.draft(other).message, m.draft({ ...p, branch: "x" }).message], ["half a thought", "", ""]);
  assert.equal(client(IDS.studio).memory.draft(p).message, "", "not on disk");
  studio.desk.setLevel("work");
  assert.equal(kind(await studio.d.agentLevel({ project: "/shop" })), "access");
  assert.equal(m.draft(p).message, "half a thought", "a no to an admin's question is no loss");
  const since = m.epoch(IDS.studio);
  studio.desk.setLevel("run");
  assert.equal(kind(await studio.d.places("/shop")), "access");
  m.write(p, { message: "came late" }, since);
  assert.equal(m.draft(p).message, "");
  m.write(p, { message: "again" }); await m.forget(IDS.studio);
  assert.equal(m.draft(p).message, "");
});

test("G36 forgetting a desktop drops its open write, and one still on its way doesn't come back", async () => {
  const { world, studio, store } = demo(), s = await stateOn(studio.d, "fix/rounding");
  world.lose("reply");
  assert.equal(kind(await go(studio.d, s, { do: "commit", what: "staged", message: "secret words" })), "uncertain");
  assert.match(store.rows.get(OPEN_KEY)!, /secret words/);
  studio.d.memory.dropAccess(IDS.studio); await studio.d.memory.ready(); await new Promise((r) => setTimeout(r, 1));
  assert.ok(!store.rows.get(OPEN_KEY)!.includes("secret words") && studio.d.open(s.place), "the note stays, its words don't");
  await studio.d.memory.forget(IDS.studio);
  assert.deepEqual([store.rows.get(OPEN_KEY), studio.d.open(s.place)], ["[]", null]);
});

test("G37 on a desktop as it is: reading, asking the remote and a draft still work, and what is left is said", async () => {
  const { studio, posts } = demo({ real: true }), s = await stateOn(studio.d, "fix/rounding");
  val(await studio.d.fetch(s.place, s.fetchedAt));
  assert.equal(val(await go(studio.d, s, { do: "draft" })).message, "fix(basket): round the total once");
  assert.deepEqual(posts(), ["git/fetch", "git/commit-message"]);
  const says = sayFinish(s, "Studio").lines.join(" ");
  assert.ok(says.includes(s.place.path) && says.includes("commit the 2 staged files, then push"));
  const ask = askAgentDraft(s, { do: "commit", message: "fix: round once" });
  for (const w of [s.place.path, "fix/rounding", s.place.head, "- src/round.ts (only its staged part)", "Don't push."]) assert.ok(ask.includes(w), w);
});

test("G38 a name git reads as a pattern: its own diff is shown, and no model gets the others", async () => {
  const two = "diff --git a/[id].ts b/[id].ts\n--- a/[id].ts\n+++ b/[id].ts\n@@ -1 +1 @@\n-a\n+diff --git a/x b/x\ndiff --git a/i.ts b/i.ts\n--- a/i.ts\n+++ b/i.ts\n@@ -1 +1 @@\n-a\n+secret\n";
  assert.deepEqual([isDiffOf(two, "[id].ts"), partOf(two, "[id].ts").includes("secret"), effects["the diff of a name with brackets"]!.did.files], [false, false, 2]);
  const { studio, posts } = demo({ real: true }), t = studio.there.at("/shop", "fix/rounding");
  t.files = [fileOf("src/[id].ts", ".M", 1, 1)];
  assert.equal(kind(await studio.d.review(await stateOn(studio.d, "fix/rounding"), { do: "draft" })), "held");
  assert.deepEqual(posts(), []);
});

test("G39 no route that writes unchecked is anywhere in what ships", () => {
  for (const dir of ["../../shared/git/", "../../mobile/src/git/"]) for (const f of readdirSync(new URL(dir, import.meta.url))) {
    const code = readFileSync(new URL(dir + f, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "");
    assert.doesNotMatch(code, /git\/(op|commit(?!-message)|push|pull|merge|update-base|undo|checked|checkout)|github\/pr(?!\/status)|PROPOSED/, f);
  }
  assert.deepEqual(GIT_ROUTES.filter((r) => r.method === "POST").map((r) => r.path), ["git/commit-message", "git/fetch"]);
});

test("G29 nothing that ships imports the mocks", () => {
  for (const dir of ["../../shared/git/", "../../mobile/src/git/"]) for (const f of readdirSync(new URL(dir, import.meta.url))) {
    assert.ok(!/contract|mock/i.test(readFileSync(new URL(dir + f, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "")), f);
  }
});
