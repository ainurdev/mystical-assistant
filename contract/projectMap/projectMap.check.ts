/**
 * node --test contract/projectMap/projectMap.check.ts
 *
 * M01 reads the bridge's own source in this repository and fails when what the app relies on stops
 * being true there. The rest runs over made-up data: nothing is built, installed or asked.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { createMapClient, createMapView, find, itemsOf, keyOf, LOOK_MS, placeOf, readMap, sayAccess, sayMapProblem, sayOff, sayRefresh, sayState, sayTold, type Look, type MapFile, type MapViewStore } from "../../shared/projectMap/index.ts";
import { BASE, bigPage, DESK, HEAD, MockMaps, OLD, pageOf, PROJECT, ROOT, samplePage, stateOf, T0, TREE, treeAt, TREE_KEY } from "./mock.ts";

const at = (path: string) => new URL(`../../${path}`, import.meta.url), src = (path: string) => readFileSync(at(path), "utf8");
const part = (text: string, from: string, to: string): string => { const a = text.indexOf(from); assert.ok(a >= 0, from); return text.slice(a, text.indexOf(to, a + from.length)); };
const must = <T>(r: { ok: true; value: T } | { ok: false; problem: { kind: string; message: string } }): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const kind = (r: { ok: boolean; problem?: { kind: string } }): string => (r.ok ? "ok" : r.problem!.kind);
const tick = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const WT = { path: TREE, branch: "wt/basket" };
const lookAt = async (m: MockMaps, pick: typeof WT | null = null): Promise<Look> => must(await createMapClient(m, m).look(PROJECT, pick));

test("M01 the desktop still works as this code says", () => {
  const web = src("bridge/dashboard/server.py"), map = src("bridge/graphmap.py"), peer = src("bridge/node_peer.py");
  for (const r of ["state", "html"]) {
    const block = part(web, `if path == "/local/graph/${r}":`, "\n        if path");
    assert.match(block, /_abs_project\(qs\.get\("project", \[None\]\)\[0\]\)/, r);
    assert.match(block, /if abs_p is None[^\n]*\n\s+return self\._json\(\{"error": "invalid project/); assert.doesNotMatch(block, /project_dir/);
  }
  const state = part(map, "def graph_state(", "\ndef ");
  for (const k of ["available", "repo_on", "exists", "built_commit", "built_at", "head", "stale", "building"]) assert.ok(state.includes(`"${k}":`), k);
  assert.doesNotMatch(state, /"(cwd|path|project)":/, "it names its folder now: hold answers to that");
  assert.match(src("bridge/runner.py"), /_graph_refresh_after_turn\(job\.chat_id, cwd\)/);
  // Why nothing is built from here: an inherited backend wins, and the state doesn't tell.
  assert.match(map, /"GRAPHIFY_BACKEND": os\.environ\.get\("GRAPHIFY_BACKEND"\) or "none"/); assert.doesNotMatch(state, /backend/i, "it tells its backend now: a build may be possible");
  assert.doesNotMatch(part(peer, "_RUN = [", "_NEVER ="), /graph/, "maps open below admin now");
  assert.match(src("bridge/dashboard/web/src/components/hud/FilesPanel.tsx"), /<MapTab project=\{project\} \/>/);
});

test("M02 the app's code asks these routes only, and runs, keeps and opens nothing", () => {
  for (const dir of ["shared/projectMap/", "mobile/src/projectMap/"]) for (const f of readdirSync(at(dir))) {
    const code = src(dir + f).replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*$/gm, "");
    assert.doesNotMatch(code, /https?:|\bfetch\(|Linking|WebView|AsyncStorage|SecureStore|console\.|contract\/|\beval\b|new Function|local\//, f);
    assert.doesNotMatch(code, /"POST"|graph\/(update|explain)/, f);
  }
});

test("M03 each checkout has its own key, and a chat its own checkout", async () => {
  assert.deepEqual([keyOf(BASE, `${BASE}/shop`), keyOf(BASE, TREE), keyOf(BASE, "/srv/x")], ["/shop", TREE_KEY, "/../../../srv/x"]);
  const m = new MockMaps(); m.trees.push(treeAt(`${ROOT}/.claude/worktrees/tax`, "wt/tax"));
  const { places } = await lookAt(m);
  assert.deepEqual(places.map((p) => [p.kind, p.own, p.key]).slice(0, 2), [["main", true, PROJECT], ["tree", false, TREE_KEY]]);
  assert.equal(placeOf(places, `${ROOT}/.claude/worktrees/tax/api`)?.branch, "wt/tax"); assert.equal(placeOf(places, `${ROOT}-old`), null);
  // A project that is itself a worktree is called one, and the main checkout is another place.
  const w = new MockMaps(); w.trees = [treeAt("/home/sam/main-shop", "main", { main: true }), treeAt(ROOT, "wt/side", { main: false })];
  assert.deepEqual((await lookAt(w)).places.map((p) => [p.kind, p.own]), [["tree", true], ["main", false]]);
});

const ONE = { id: "a", label: "a.ts", community: 1, community_name: "One", source_file: "a.ts", file_type: "code" };
test("M04 a page is read as data, whole or not at all", () => {
  const map = readMap(samplePage())!;
  assert.equal((globalThis as { mockPageRan?: boolean }).mockPageRan, undefined);
  assert.deepEqual([map.whole, map.items.size, map.parts.map((p) => `${p.name} ${p.items}`)], [true, 6, ["Basket 3", "Tax & rounding 2", "Checkout 1"]]);
  assert.deepEqual(map.links.get("src_basket_total")!.map((l) => [l.to, l.out, l.relation, l.sure]), [["src_basket_ts", false, "contains", true], ["src_tax_ratefor", true, "calls", true], ["src_checkout_page", false, "calls", false]]);
  assert.equal(itemsOf(map, "0")[0]!.name, "total()"); assert.deepEqual(find(map, "TAX.ts").map((i) => i.name).sort(), ["rateFor()", "tax.ts"]);
  const big = readMap(bigPage())!; assert.deepEqual([big.whole, big.parts[0]!.items], [false, 4100]);
  const odd = readMap(pageOf([{ ...ONE, label: "x\u202egnp.exe\n</script>\nconst RAW_EDGES = 1;" }], [], []))!;
  assert.doesNotMatch(odd.items.get("a")!.name, /[\u202e\n]/);
  // A name that had to be cleaned for the screen names no file to open.
  for (const [file, exact] of [["src/a.ts", true], ["src/a\u202eb.ts", false], [" src/a.ts", false]] as const) assert.equal(readMap(pageOf([{ ...ONE, source_file: file }], [], [{ cid: 1, label: "One", count: 1 }]))!.items.get("a")!.exact, exact);
  assert.match(src("mobile/src/projectMap/MapPages.tsx"), /item\.exact && isFile/);
  // Another form, whatever changed in it, is no map: nothing is guessed or left out.
  const link = { from: "a", to: "a", label: "calls", confidence: "EXTRACTED" }, row = { cid: 1, label: "One", count: 1 };
  assert.ok(readMap(pageOf([ONE], [link], [row])));
  const less = (o: object, k: string) => Object.fromEntries(Object.entries(o).filter(([x]) => x !== k));
  for (const k of Object.keys(ONE)) assert.equal(readMap(pageOf([less(ONE, k)], [], [row])), null, k);
  for (const k of Object.keys(link)) assert.equal(readMap(pageOf([ONE], [less(link, k)], [row])), null, k);
  for (const k of Object.keys(row)) assert.equal(readMap(pageOf([ONE], [], [less(row, k)])), null, k);
  const page = samplePage();
  for (const bad of ["", "<html>MAP</html>", page.replace("const LEGEND", "const GROUPS"), page.replace("RAW_EDGES = [", "RAW_EDGES = [oops("), `${page}\nconst RAW_NODES = [];`, pageOf([ONE, ONE], [], [row]), pageOf([ONE], [{ ...link, to: "gone" }], [row]), pageOf([ONE], [{ ...link, confidence: "LIKELY" }], [row]), pageOf([{ ...ONE, community: "1" }], [], [row])]) assert.equal(readMap(bad), null);
});

test("M05 two checkouts at one commit stay two folders, by path and key", async () => {
  const m = new MockMaps(), c = createMapClient(m, m), asked = (k: string) => m.sent.filter((x) => x.endsWith(`project=${encodeURIComponent(k)}`)).length;
  m.states[TREE_KEY] = stateOf();                                                       // same head, same map commit, same time
  const main = await lookAt(m), tree = await lookAt(m, WT);
  assert.deepEqual([main.state, main.place.head], [tree.state, tree.place.head]); assert.notEqual(main.place.path, tree.place.path);
  assert.deepEqual([asked(PROJECT), asked(TREE_KEY)], [1, 1]);
  assert.deepEqual([must(await c.open(main)).whole, must(await c.open(tree)).whole], [true, false]);          // each its own page
  assert.deepEqual(m.sent.filter((x) => x.includes("graph/html")).map((x) => decodeURIComponent(x.split("project=")[1]!)), [PROJECT, TREE_KEY]);
  // The commit can't tell one from the other. The path does: the worktree's map is never opened as the main one's, nor kept when it goes.
  const { v } = open(m); v.setOn(true); await tick(); v.open(); await tick(); assert.equal(v.get().map!.value.whole, true);
  v.pick(WT); await tick(); assert.equal(v.get().map, null); v.open(); await tick(); assert.deepEqual([v.get().map!.value.whole, v.get().map!.of.place.path], [false, TREE]);
  const n = asked(PROJECT); m.trees = m.trees.filter((t) => t.path !== TREE); v.look(); await tick();
  assert.deepEqual([v.get().map, v.get().look, v.get().problem?.kind, asked(PROJECT)], [null, null, "moved", n]);
});

test("M06 a look only reads, and never settles for another folder", async () => {
  const m = new MockMaps(), c = createMapClient(m, m), l = await lookAt(m, WT);
  assert.deepEqual([l.place.key, l.state.built_commit, m.sent], [TREE_KEY, OLD, [`GET /node/api/graph/state?project=${encodeURIComponent(TREE_KEY)}`]]);
  const before = m.sent.length;
  for (const p of [{ path: "/home/sam/worktrees/shop/gone", branch: "wt/basket" }, { path: TREE, branch: "wt/other" }]) assert.equal(kind(await c.look(PROJECT, p)), "moved");
  assert.equal(kind(await c.look(PROJECT, { path: "/srv/elsewhere/shop-old", branch: null })), "invalid"); assert.equal(kind(await c.look("/", null)), "not_found");
  assert.equal(m.sent.length, before);
  const odd = { nodeId: DESK, checkouts: (p: string) => m.checkouts(p), projects: async () => ({ ok: true as const, value: { nodeId: DESK, base: BASE, projects: [{ key: PROJECT, path: TREE }] } }) };
  assert.equal(kind(await createMapClient(m, odd).look(PROJECT, null)), "invalid");              // the key and the path name two folders
  m.states[PROJECT] = stateOf({ head: "99999999" }); assert.equal(kind(await c.look(PROJECT, null)), "moved");           // the two answers contradict each other
  delete m.states[PROJECT]; assert.equal(kind(await c.look(PROJECT, null)), "not_found");
  const mixed = { nodeId: DESK, projects: () => m.projects(), checkouts: () => new MockMaps("node-laptop").checkouts(PROJECT) };
  assert.equal(kind(await createMapClient(m, mixed).look(PROJECT, null)), "mismatch");
  const off = async (s: object, tool: MockMaps["tool"]) => { const x = new MockMaps(); x.states[PROJECT] = stateOf({ available: false, ...s }); x.tool = tool; const got = await lookAt(x); return got.off; };
  assert.deepEqual([await off({ repo_on: false }, { installed: true }), await off({}, { installed: true }), await off({}, { installed: false }), await off({}, { installed: false, state: "running" })], ["project", "switch", "missing", "installing"]);
});

test("M12 the panel begins at the chat's own checkout, and without one at nothing", async () => {
  const begin = async (folder: string | null, m = new MockMaps()) => { const v = createMapView({ client: createMapClient(m, m), project: PROJECT, first: { folder }, now: () => T0, later: () => () => {} }); v.setOn(true); for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise((r) => { setTimeout(r, 0); }); return { v, m, s: v.get() }; };
  const tree = await begin(`${TREE}/src`);
  assert.deepEqual([tree.s.look?.place.path, tree.s.pick, tree.m.sent], [TREE, { path: TREE, branch: "wt/basket" }, [`GET /node/api/graph/state?project=${encodeURIComponent(TREE_KEY)}`]]);
  // Another branch there, then no folder at all: never the main one instead.
  tree.m.trees = [treeAt(ROOT, "main"), treeAt(TREE, "wt/other")];
  tree.v.look(); await new Promise((r) => { setTimeout(r, 5); }); assert.deepEqual([tree.v.get().problem?.kind, tree.v.get().look], ["moved", null]);
  const gone = new MockMaps(); gone.trees = [treeAt(ROOT, "main")];
  for (const x of [await begin(TREE, gone), await begin(null), await begin("/home/sam/elsewhere")]) { assert.deepEqual([x.s.problem?.kind, x.s.look], ["moved", null]); assert.ok(!x.m.sent.some((p) => p.includes("graph/")), "nothing of another folder is asked for"); }
  tree.v.pick(null); await new Promise((r) => { setTimeout(r, 5); }); assert.equal(tree.v.get().look?.place.path, ROOT, "a press does choose it");
  const main = await begin(ROOT); assert.deepEqual([main.s.look?.place.path, main.s.pick], [ROOT, null]);
});

test("M07 a map counts only if its folder and state are the same after it", async () => {
  const m = new MockMaps(); m.states[TREE_KEY] = stateOf(); const c = createMapClient(m, m), l = await lookAt(m, WT), trees = m.trees;
  assert.equal(must(await c.open(l)).whole, false);
  // While the page is on its way: another map, another branch at the same commit, another commit, or no folder.
  for (const [change, want] of [
    [() => { m.states[TREE_KEY] = stateOf({ built_at: T0 + 5 }); }, "moved"], [() => { m.trees = trees.map((t) => (t.path === TREE ? { ...t, branch: "wt/other" } : t)); }, "moved"],
    [() => { m.trees = trees.map((t) => (t.path === TREE ? { ...t, head: OLD } : t)); }, "moved"], [() => { m.trees = trees.filter((t) => t.path !== TREE); }, "moved"], [() => { delete m.states[TREE_KEY]; }, "not_found"],
  ] as const) {
    m.after = (p) => { if (p.includes("html")) change(); };
    assert.equal(kind(await c.open(l)), want); m.after = null; m.trees = trees; m.states[TREE_KEY] = stateOf();
  }
  delete m.pages[TREE_KEY]; assert.equal(kind(await c.open(l)), "no_page"); m.pages[TREE_KEY] = "<html>"; assert.equal(kind(await c.open(l)), "unreadable");
  m.fault = { on: "graph/html", as: { status: 413, body: null } }; assert.equal(kind(await c.open(l)), "too_big");
  m.fault = { on: "graph/html", as: { status: 403, body: { error: "no" } } }; assert.equal(kind(await c.open(l)), "access");
  assert.equal(kind(await createMapClient(new MockMaps("node-laptop"), new MockMaps("node-laptop")).open(l)), "mismatch");
  assert.equal(kind(await createMapClient({ request: (r) => m.request(r) }, m).open(l)), "unavailable");
});

test("M08 a file is handed on only for the folder the map is of, as it is now", async () => {
  const run = async (change: (m: MockMaps, v: MapViewStore) => void | Promise<void>, pick: typeof WT | null = WT): Promise<[MapFile[], string | undefined]> => {
    const m = new MockMaps(); m.states[TREE_KEY] = stateOf(); m.pages[TREE_KEY] = samplePage();
    const { v } = open(m), got: MapFile[] = []; v.pick(pick); v.setOn(true); await tick(); v.open(); await tick(); assert.ok(v.get().map);
    await change(m, v); v.file("src/tax.ts", (f) => got.push(f)); await tick(); m.slow = false; m.flush(); await tick();
    return [got, (v.get().trouble ?? v.get().problem)?.kind];
  };
  assert.deepEqual(await run(() => {}), [[{ place: { nodeId: DESK, project: PROJECT, path: TREE, branch: "wt/basket", main: false }, path: "src/tax.ts" }], undefined]);
  assert.deepEqual((await run(() => {}, null))[0][0]?.place, { nodeId: DESK, project: PROJECT, path: ROOT, branch: "main", main: true });
  const tree = (t: object) => (m: MockMaps) => { m.trees = m.trees.map((x) => (x.path === TREE ? { ...x, ...t } : x)); };
  assert.deepEqual(await run(tree({ branch: "wt/other" })), [[], "moved"]); assert.deepEqual(await run(tree({ usable: false })), [[], "invalid"]);
  assert.deepEqual(await run((m) => { m.trees = m.trees.filter((t) => t.path !== TREE); }), [[], "moved"]);
  assert.deepEqual(await run((m) => { m.states[TREE_KEY] = stateOf({ built_at: T0 + 9 }); }), [[], "moved"]);
  assert.deepEqual(await run((m) => { m.fault = { on: "graph/state", as: "not_sent" }; }), [[], "unreachable"]);
  assert.deepEqual(await run((m) => { m.fault = { on: "graph/state", as: { status: 401, body: { error: "x", why: "unpaired" } } }; }), [[], "refused"]);
  assert.deepEqual((await run((_, v) => { v.setOn(false); }))[0], []);
  // Unpaired, or gone to the background, while the folder is looked at: the late answer opens nothing.
  for (const leave of [(v: MapViewStore) => v.forget(), (v: MapViewStore) => v.setOn(false), (v: MapViewStore) => { v.back(); }]) {
    const m = new MockMaps(), { v } = open(m), got: MapFile[] = []; v.setOn(true); await tick(); v.open(); await tick();
    m.slow = true; v.file("src/tax.ts", (f) => got.push(f)); await tick(); leave(v); m.slow = false; m.flush(); await tick(); assert.equal(got.length, 0);
  }
  // A project folder that is in no list of checkouts can be read, and hands nothing on.
  const m = new MockMaps(); m.trees = []; const { v } = open(m), got: MapFile[] = []; v.setOn(true); await tick(); assert.equal(v.get().look?.place.kind, "folder"); v.open(); await tick();
  v.file("src/tax.ts", (f) => got.push(f)); await tick(); assert.deepEqual([got.length, v.get().trouble?.kind], [0, "moved"]);
});

/** A view with a clock that only moves by hand. */
function open(m: MockMaps): { v: MapViewStore; later: () => Promise<void>; timers: () => number } {
  let due: (() => void)[] = [];
  const v = createMapView({ client: createMapClient(m, m), project: PROJECT, now: () => T0 + 60, later: (fn, ms) => { assert.equal(ms, LOOK_MS); due.push(fn); return () => { due = due.filter((x) => x !== fn); }; } });
  return { v, timers: () => due.length, later: async () => { const now = due; due = []; for (const fn of now) fn(); await tick(); } };
}

test("M09 going away drops late answers, silence keeps an old copy, a refusal keeps nothing", async () => {
  const m = new MockMaps(), { v, timers } = open(m);
  assert.equal(m.sent.length, 0); v.setOn(true); await tick(); assert.ok(v.get().look && !timers());
  m.slow = true; v.open(); await tick(); v.setOn(false); m.slow = false; m.flush(); await tick();
  assert.deepEqual([v.get().map, v.get().opening, v.get().trail.length], [null, false, 0]);
  v.setOn(true); await tick(); v.open(); await tick(); v.go({ k: "part", id: "0" }); v.go({ k: "item", id: "src_basket_total" }); assert.ok(v.back()); assert.deepEqual(v.get().trail.map((s) => s.k), ["parts", "part"]);
  m.fault = { on: "graph/state", as: "not_sent" }; v.look(); await tick(); assert.ok(v.get().map && v.get().look && v.get().problem?.kind === "unreachable");
  // Another checkout is another map. An answer for the one before doesn't land in it.
  m.slow = true; v.look(); await tick(); v.pick(WT); m.slow = false; m.flush(); await tick(); m.flush(); await tick();
  assert.deepEqual([v.get().look?.place.path, v.get().map, v.get().trail.length], [TREE, null, 0]);
  v.pick(null); await tick(); v.open(); await tick(); assert.ok(v.get().map);
  m.slow = true; v.look(); await tick(); v.forget(); m.slow = false; m.flush(); await tick(); assert.deepEqual([v.get().look, v.get().map], [null, null]);          // unpaired meanwhile
  v.look(); await tick(); v.open(); await tick(); assert.ok(v.get().map);
  m.fault = { on: "graph/state", as: { status: 401, body: { error: "x", why: "unpaired" } } }; v.look(); await tick();
  assert.deepEqual([v.get().look, v.get().map, v.get().trail.length, v.get().problem?.kind], [null, null, 0, "refused"]);
});

test("M10 a map the desktop makes is watched by reading, and its end told no better than known", async () => {
  for (const same of [false, true]) {
    const m = new MockMaps(), x = open(m); m.states[PROJECT] = stateOf({ building: true }); x.v.setOn(true); await tick(); assert.equal(x.timers(), 1);
    await x.later(); assert.equal(x.timers(), 1); x.v.setOn(false); assert.equal(x.timers(), 0); x.v.setOn(true); await tick();
    m.finish(PROJECT, same); await x.later(); assert.deepEqual([x.v.get().told?.k, x.timers()], [same ? "same" : "made", 0]);
    assert.ok(m.sent.every((r) => r.startsWith("GET ")));
  }
});

test("M11 the words say which folder and commit, send a build to the desktop, and claim no more", async () => {
  const m = new MockMaps(), l = await lookAt(m, WT), main = await lookAt(m), said = sayState(l, T0 + 60);
  assert.match(said.line, new RegExp(OLD.slice(0, 8))); assert.match(said.more, new RegExp(HEAD.slice(0, 8))); assert.match(said.more, /may be out of date.*aren't counted/);
  assert.equal(sayState({ ...l, state: stateOf({ built_commit: null }) }, T0).tone, "care");
  const how = (x: Look, old = false) => sayRefresh(x, old, "studio").lines.join("\n");
  for (const x of [l, main]) assert.match(how(x), /can't see whether it has one, where code would go then, or what that would cost/);
  assert.match(how(main), new RegExp(`press REFRESH.*${ROOT}\\.`)); assert.match(how(l), new RegExp(`not for this one.*${TREE}, run: GRAPHIFY_BACKEND=none graphify update \\.`)); assert.doesNotMatch(how(l), /press/);
  assert.doesNotMatch(how(l, true), new RegExp(TREE)); assert.match(how(l, true), /Look again before/);
  assert.match(sayTold({ k: "same", first: false }, "studio", T0).text, /doesn't say which/); assert.match(sayMapProblem({ kind: "unreadable", message: "" }, "studio"), /none of it is shown/);
  assert.match(sayOff("missing", "studio"), /Install it there/); assert.match(sayAccess("work", "studio"), /settings and accounts/); assert.match(sayMapProblem({ kind: "refused", why: "unpaired", message: "" }, "studio"), /removed this phone/);
});
