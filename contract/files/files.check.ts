/**
 * node --test contract/files/files.check.ts
 *
 * answers.json is the independent side: contract/files/real_answers.py got it from the real
 * handlers. The client is played against it and the mock is held to it. The rest is behaviour,
 * by an id each (F01…) for the report.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { createEdits, createFilesClient, diffLines, EDIT_MAX, FILE_ROUTES, readOnly, sayFilesProblem, type Edit, type FilesClient, type FilesResult, type OpenPlace, type TextFile } from "../../shared/files/index.ts";
import type { LinkRequest, NodeLink } from "../../shared/node/index.ts";
import { createDemoWorld, IDS, manualClock } from "../mock/index.ts";
import { addFiles, createFilesDemo, placeAt } from "./mock.ts";

interface Said { name: string; level: string; method: "GET" | "POST"; path: string; sent?: unknown; status: number; body: Record<string, any> }
const { answers } = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[] };
const said = (name: string): Said => { const a = answers.find((x) => x.name === name); assert.ok(a, `no answer recorded for "${name}"`); return a; };

const val = <T>(r: FilesResult<T>): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const kind = (r: { ok: boolean; problem?: { kind: string } }) => (r.ok ? "ok" : r.problem!.kind);
const YES = { confirmed: true } as const;
const SHOP = "/home/you/work/shop", WT = "/home/you/work/.worktrees/shop/wt-checkout", TIDY = "/home/you/work/.worktrees/shop/wt-tidy", A = "a".repeat(32);

/** A desktop that answers by path with what the real one said, in turn where a path has several. */
function played(...names: string[]): { d: FilesClient; asked: LinkRequest[] } {
  const left = names.map(said), asked: LinkRequest[] = [];
  const link: NodeLink = { async request(r) {
    asked.push(r);
    if (r.path === "/node/info") return { status: 200, body: { id: A, name: "Real", level: "work" } };
    const all = left.filter((a) => a.path === r.path && a.method === r.method), a = all[0];
    if (all.length > 1) left.splice(left.indexOf(a!), 1);
    return { status: a?.status ?? 500, body: a?.body ?? { error: `not recorded: ${r.path}` } };
  } };
  return { d: createFilesClient(link, A), asked };
}
function demo(o: Parameters<typeof createFilesDemo>[0] = {}) {
  const { world, files } = createFilesDemo({ clock: manualClock(), latencyMs: 0, ...o });
  const at = (id: string) => ({ d: createFilesClient(world.link, id), there: files.get(id)!, desk: world.desktop(id) });
  const posts = () => world.traffic.filter((r) => r.method === "POST").map((r) => r.path);
  return { world, posts, studio: at(IDS.studio), laptop: at(IDS.laptop) };
}
const text = async (d: FilesClient, at: OpenPlace, path: string): Promise<TextFile> => { const f = val(await d.read(at.place, path)); assert.ok(f.kind === "text"); return f; };
const settle = async (e: Edit) => { for (let i = 0; i < 50 && (e.get().checking || e.get().phase === "saving"); i++) await new Promise((r) => setImmediate(r)); };

// ── Against the desktop's own answers ────────────────────────────────────────

test("F01 the client reads what the real desktop answers, and each kind of file for what it is", async () => {
  const { d } = played("the worktrees", "the main checkout", "a folder", "every file", "a search", ...answers.filter((a) => /files\/read.*branch=main/.test(a.path) && a.level === "work").map((a) => a.name));
  const at = val(await d.open("/shop", SHOP));
  assert.deepEqual([at.place, at.saves, at.level], [{ nodeId: A, project: "/shop", path: SHOP, branch: "main", main: true }, false, "work"]);
  assert.ok(at.top.files.includes("page.html") && at.ignored.includes(".env"));
  assert.deepEqual(val(await d.folder(at.place, "src")), { path: "src", folders: ["rules"], files: ["basket.ts"] });
  assert.ok(val(await d.names(at.place)).includes("src/rules/round.ts"));
  assert.deepEqual(val(await d.search(at.place, "reduce")), { hits: [{ path: "src/basket.ts", line: 2, text: "rows.reduce((a, b) => a + b, 0);" }], more: false });
  const why = async (p: string) => readOnly(await text(d, at, p));
  assert.equal(await why("src/basket.ts"), "desktop", "no desktop there is today can be saved to");
  assert.equal(await why("latin.txt"), "encoding"); assert.equal(await why("basket-link.ts"), "link");
  assert.equal((await text(d, at, "basket-link.ts")).target, "src/basket.ts");
  for (const p of ["page.html", "logo.svg"]) assert.equal(val(await d.read(at.place, p)).kind, "text", "shown as source, never drawn or run");
  const kinds = async (p: string) => { const r = await d.read(at.place, p); return r.ok ? r.value.kind : r.problem.kind; };
  assert.deepEqual([await kinds("dot.png"), await kinds("data.bin"), await kinds("limit.txt"), await kinds("large.txt")], ["image", "other", "text", "large"]);
  assert.deepEqual([await kinds("way-out.txt"), await kinds("source"), await kinds("nowhere.txt")], ["declined", "declined", "declined"]);
  for (const p of ["../../private.txt", ".git/HEAD", ".GIT/config", "/etc/hosts", "src//x", ""]) assert.equal(await kinds(p), "invalid", `${p} isn't asked for`);
});

test("F02 the levels are the port's own, and a folder without git lists nothing instead of guessing", async () => {
  for (const r of FILE_ROUTES) {
    const got = answers.filter((a) => a.path.split("?")[0] === `/node/api/${r.path}`);
    assert.ok(got.some((a) => a.level === "work" && a.status === 200), r.path);
    if (r.path !== "git/worktrees") assert.ok(got.some((a) => a.level === "run" && a.status === 403), `${r.path} is refused at run`);
  }
  assert.equal(kind(await played("the worktrees of a folder without git").d.open("/plain", "/home/you/work/plain")), "declined");
});

test("F03 the real desktop's silent move to the main checkout never reaches the screen", async () => {
  const gone = "a file of a worktree that is gone", wt = { nodeId: A, project: "/shop", path: TIDY, branch: "wt/tidy", main: false };
  assert.equal(said(gone).body.content, said("a file").body.content, "what the desktop does today: the other checkout's text, and ok");
  // Its list now, without the worktree: as after the removal in the recording.
  const list = structuredClone(said("the worktrees")); list.body.worktrees.pop();
  const asks = (first: Said): NodeLink => { let n = 0; return { async request(r) {
    if (r.path.includes("git/worktrees")) { const a = n++ ? list : first; return { status: 200, body: a.body }; }
    const a = answers.filter((x) => x.path === r.path).at(-1)!; return { status: a.status, body: a.body };
  } }; };
  assert.equal(kind(await createFilesClient(asks(list), A).read(wt, "src/basket.ts")), "moved", "gone before");
  assert.equal(kind(await createFilesClient(asks(said("the worktrees")), A).read(wt, "src/basket.ts")), "moved", "gone while it was read");
  assert.equal(kind(await createFilesClient(asks(said("the worktrees")), A).search(wt, "reduce")), "moved");
  assert.equal(kind(await createFilesClient(asks(said("the worktrees")), A).folder(wt, "src")), "moved", "a folder's answer names the wrong root");
});

test("F04 the mock answers as the real handlers did", async () => {
  const main = placeAt("/shop", "main", true), tidy = placeAt("/shop", "wt/tidy");
  const body = (n: string) => said(n).body, files = (n: string, wt = false) => Object.fromEntries((body(n).files as string[]).map((p) => [p, p === "src/basket.ts" ? body(wt ? "the same file in a worktree" : "a file").content : p === "basket-link.ts" ? { to: "src/basket.ts" } : p === "way-out.txt" ? { to: null } : p === "data.bin" ? { bytes: 3 } : p === "large.txt" ? { large: 1_000_001 } : p === "latin.txt" ? { bytes: 5 } : p === "page.html" ? body("a page").content : p === "source" ? { to: "src" } : "x"]));
  const fresh = createDemoWorld({ clock: manualClock(), latencyMs: 0 });
  fresh.desktop(IDS.studio).spec.projects.push("/plain");
  const there = addFiles(fresh, { [IDS.studio]: { ignored: [".env"], places: { "/shop": [main, tidy] }, files: { [main.path]: { ...files("every file"), ".env": "SAMPLE=1\n" }, [tidy.path]: files("every file", true) } } }).get(IDS.studio)!;
  there.deleteThere(tidy.path, "new.txt");      // not added, so the worktree never had it
  const fields = (x: unknown): unknown => (Array.isArray(x) ? "list" : x && typeof x === "object" ? Object.keys(x).sort() : typeof x);
  const skip = new Set(["the desktop", "today's write, for a worktree that is gone", "git's own file", "a picture", "a drawing", "a file in another encoding", "a file with Windows lines", "a file at the limit"]);
  for (const a of answers.filter((x) => !skip.has(x.name))) {
    if (a.name === "a file of a worktree that is gone") there.removePlace("/shop", "wt/tidy");
    if (a.name === "a file with brackets in its name") { there.writeThere(main.path, "names/[id].ts", a.body.content); there.writeThere(main.path, "names/i.ts", "// i\n"); }
    if (a.name === "the same, moved away") there.deleteThere(main.path, "names/[id].ts");
    fresh.desktop(IDS.studio).setLevel(a.level as "run" | "work");
    const got = await fresh.link.request({ nodeId: IDS.studio, method: a.method, path: a.path, ...(a.sent ? { body: a.sent } : {}) }), b = got.body as Record<string, any>;
    assert.equal(got.status, a.status, a.name);
    assert.deepEqual(fields(b), fields(a.body), a.name);
    for (const k of ["error", "root", "dir", "dirs", "leaves", "files", "content", "path", "too_large", "binary", "hits"]) if (k in a.body) assert.deepEqual(b[k], a.body[k], `${a.name}: ${k}`);
  }
});

// ── Places ───────────────────────────────────────────────────────────────────

test("F05 a place is one folder on one branch of one desktop, and nothing takes its spot", async () => {
  const { world, studio, laptop } = demo();
  const at = val(await studio.d.open("/shop", WT)), other = val(await laptop.d.open("/shop", WT));
  assert.match((await text(studio.d, at, "src/basket.ts")).text, /Studio, wt\/checkout/);
  assert.match((await text(laptop.d, other, "src/basket.ts")).text, /Laptop, wt\/checkout/, "the same names on another desktop");
  const n = world.traffic.length;
  assert.equal(kind(await laptop.d.read(at.place, "src/basket.ts")), "invalid"); assert.equal(world.traffic.length, n, "another desktop's place isn't asked for");
  for (const [folder, why] of [["/home/you/work/.worktrees/shop/nowhere", "moved"], [`${WT}/src`, "moved"], ["/home/you/work/.worktrees/shop/", "moved"], [placeAt("/shop", "").path, "moved"]] as const) assert.equal(kind(await studio.d.open("/shop", folder)), why, folder);
  assert.equal(kind(await studio.d.open("/shop", placeAt("/shop", "old-tag").path)), "declined", "on no branch: the desktop would answer from the main checkout");
  studio.there.switchBranch(WT, "wt/other");
  assert.equal(kind(await studio.d.read(at.place, "src/basket.ts")), "moved"); assert.equal(kind(await studio.d.folder(at.place, "src")), "moved"); assert.equal(kind(await studio.d.names(at.place)), "moved");
  const again = val(await studio.d.open("/shop", WT));
  assert.equal(again.place.branch, "wt/other", "only opening it anew takes the new branch");
  studio.there.before("files/read", () => studio.there.removePlace("/shop", "wt/other"));
  assert.equal(kind(await studio.d.read(again.place, "src/basket.ts")), "moved", "removed between the look and the read");
  studio.desk.setLevel("run");
  assert.equal(kind(await studio.d.open("/shop", SHOP)), "access");
  world.impostors.add(IDS.laptop);
  assert.equal(kind(await laptop.d.open("/shop", SHOP)), "wrong_machine");
});

// ── Saving ───────────────────────────────────────────────────────────────────

test("F06 without the desktop's own check nothing is ever written", async () => {
  const { posts, studio } = demo();
  const at = val(await studio.d.open("/shop", WT)), f = await text(studio.d, at, "src/basket.ts");
  assert.equal(readOnly(f), "desktop");
  assert.equal(kind(await studio.d.save(f, "x", YES)), "unavailable");
  assert.equal(kind(await studio.d.save({ ...f, version: "made up" }, "x", YES)), "unavailable", "the desktop doesn't list it");
  assert.deepEqual(posts(), []);
  const { d, asked } = played("the worktrees", "the safe save, on a desktop without it");
  assert.equal(kind(await d.save({ ...f, place: { ...f.place, nodeId: A }, version: "v" }, "x", YES)), "unavailable");
  assert.ok(asked.every((r) => r.method === "GET"));
});

test("F07 a save names desktop, project, folder, branch and version, once, and only after a yes", async () => {
  const { posts, studio } = demo({ saves: true });
  const at = val(await studio.d.open("/shop", WT)), f = await text(studio.d, at, "src/basket.ts");
  assert.equal(readOnly(f), null);
  assert.equal(kind(await studio.d.save(f, "x", undefined as never)), "invalid");
  for (const t of ["a\0b", "\uD800", "x".repeat(EDIT_MAX + 1)]) assert.equal(kind(await studio.d.save(f, t, YES)), "invalid");
  assert.deepEqual(posts(), []);
  const now = val(await studio.d.save(f, "// new 😀\n", YES));
  assert.deepEqual(studio.there.saved, [{ project: "/shop", root: WT, branch: "wt/checkout", path: "src/basket.ts", base: f.version, content: "// new 😀\n" }]);
  assert.match(studio.there.textThere(SHOP, "src/basket.ts")!, /main checkout/, "the main checkout's stays");
  assert.notEqual(now.version, f.version); assert.equal((await text(studio.d, at, "src/basket.ts")).version, now.version);
  assert.equal(kind(await studio.d.save(f, "// old\n", YES)), "changed"); assert.equal(posts().length, 2); assert.equal(studio.there.saved.length, 1);
  // Gone right before, and gone at the very moment it writes: the second one only the desktop can see.
  studio.there.before("files/save", () => studio.there.removePlace("/shop", "wt/checkout"));
  assert.equal(kind(await studio.d.save(now, "// late\n", YES)), "moved"); assert.equal(posts().length, 3);
  assert.equal(kind(await studio.d.save(now, "// late\n", YES)), "moved"); assert.equal(posts().length, 3, "not even sent");
  assert.equal(studio.there.saved.length, 1);
});

test("F08 a desktop whose answer names another file isn't believed", async () => {
  const { world, studio } = demo({ saves: true });
  const at = val(await studio.d.open("/shop", WT)), f = await text(studio.d, at, "src/basket.ts");
  const lie = (part: object): NodeLink => ({ async request(r) { const g = await world.link.request(r); return r.method === "POST" || r.path.includes("files/read") ? { ...g, body: { ...(g.body as object), ...part } } : g; } });
  assert.equal(kind(await createFilesClient(lie({ root: SHOP }), IDS.studio).save(f, "x", YES)), "uncertain");
  assert.equal(kind(await createFilesClient(lie({ root: SHOP }), IDS.studio).read(at.place, "README.md")), "moved");
});

// ── The words on the phone ───────────────────────────────────────────────────

const editing = async (o: { path?: string } = {}) => {
  const w = demo({ saves: true }), { d, there } = w.studio, edits = createEdits(), path = o.path ?? "src/basket.ts";
  const at = val(await d.open("/shop", WT)), file = await text(d, at, path), e = edits.open(d, "Studio", file);
  return { ...w, d, there, edits, at, file, path, e, disk: () => there.textThere(WT, path) };
};

test("F09 unsaved words outlive the screen, stay with their place, and go only when dropped", async () => {
  const { d, edits, e, file, at, posts } = await editing();
  assert.equal(e.dirty(), false);
  await e.save(YES); assert.deepEqual(posts(), [], "nothing changed, nothing to save");
  e.type("mine\n");
  assert.equal(edits.open(d, "Studio", file), e); assert.equal(edits.open(createFilesClient({ request: async () => { throw new Error("no"); } }, IDS.studio), "Studio", file).get().text, "mine\n");
  const main = val(await d.open("/shop", SHOP)), twin = edits.open(d, "Studio", await text(d, main, "src/basket.ts"));
  assert.notEqual(twin, e); assert.match(twin.get().text, /main checkout/, "the same path in another checkout is another file");
  assert.deepEqual(edits.unsaved(IDS.studio, "/shop"), [e]); assert.equal(edits.count(), 1);
  assert.equal(edits.find({ ...at.place, branch: "wt/other" }, "src/basket.ts"), null, "nor do they follow the folder to another branch");
  edits.drop(e); assert.equal(edits.count(), 0);
  edits.open(d, "Studio", file).type("again"); edits.forget(IDS.studio); assert.equal(edits.count(), 0);
});

test("F10 a newer file stops a save, and a person picks what stays", async () => {
  const { there, e, disk, d, at, edits } = await editing();
  e.type("mine\n"); there.writeThere(WT, "src/basket.ts", "agent's\n");
  await e.save(YES);
  assert.equal(e.get().phase, "conflict"); assert.equal(e.get().theirs?.text, "agent's\n"); assert.equal(e.get().text, "mine\n"); assert.equal(disk(), "agent's\n");
  await e.save(YES); assert.equal(there.saved.length, 0, "no save out of a conflict");
  e.keepMine(); assert.equal(e.get().phase, "editing"); assert.equal(disk(), "agent's\n", "still nothing written");
  there.writeThere(WT, "src/basket.ts", "agent's second\n");
  await e.save(YES); assert.equal(e.get().phase, "conflict", "yes to one version isn't yes to the next");
  e.keepMine(); await e.save(YES); assert.equal(disk(), "mine\n"); assert.equal(e.dirty(), false);
  e.type("more\n"); there.writeThere(WT, "src/basket.ts", "agent's third\n");
  edits.open(d, "Studio", await text(d, at, "src/basket.ts")); await settle(e);
  assert.equal(e.get().phase, "conflict", "seen when the file is opened again, before any save");
  e.takeTheirs(); assert.equal(e.get().text, "agent's third\n"); assert.equal(e.dirty(), false); assert.equal(there.saved.length, 1);
});

test("F11 a save without an answer is looked up, never sent again by itself", async () => {
  for (const lost of ["reply", "request"] as const) {
    const { world, e, there, posts, disk, edits } = await editing();
    e.type("mine\n"); world.lose(lost);
    await Promise.all([e.save(YES), e.save(YES)]);
    assert.equal(e.get().phase, "unsure"); assert.equal(posts().length, 1, "two taps, one save");
    e.type("other"); await e.save(YES); e.keepMine(); assert.equal(e.get().text, "mine\n"); assert.equal(posts().length, 1);
    assert.equal(edits.count(), 1, "still listed as unsaved");
    world.down.add("lan"); await e.check(); assert.equal(e.get().phase, "unsure", "not reached, not known"); world.down.clear();
    await e.check(); assert.equal(e.get().phase, "editing"); assert.equal(posts().length, 1);
    if (lost === "reply") { assert.equal(e.dirty(), false); assert.equal(disk(), "mine\n"); assert.equal(there.saved.length, 1); }
    else {
      assert.equal(e.dirty(), true); assert.match(e.get().said!.text, /isn't in the file/);
      const late = structuredClone(world.traffic.findLast((r) => r.method === "POST")!);
      await e.save(YES); assert.equal(disk(), "mine\n"); assert.equal(there.saved.length, 1);
      assert.equal((await world.link.request(late)).status, 409, "the first one, arriving late, does nothing");
    }
  }
  const { world, e, there } = await editing();
  e.type("mine\n"); world.lose("reply"); await e.save(YES); there.writeThere(WT, "src/basket.ts", "agent's\n");
  await e.check(); assert.equal(e.get().phase, "conflict", "it may have landed and been changed since: a person looks");
  assert.match(e.get().said!.text, /may have been done/); assert.doesNotMatch(e.get().said!.text, /Nothing was overwritten/);
});

test("F12 an edit whose checkout is gone keeps its words and goes nowhere", async () => {
  const { e, there, posts } = await editing();
  e.type("mine\n"); there.removePlace("/shop", "wt/checkout");
  await e.save(YES);
  assert.equal(e.get().phase, "stranded"); assert.equal(e.get().text, "mine\n"); assert.deepEqual(posts(), []);
  assert.match(there.textThere(SHOP, "src/basket.ts")!, /Studio, main checkout/);
  await e.save(YES); assert.deepEqual(posts(), []);
  const b = await editing(); b.e.type("mine\n"); b.there.deleteThere(WT, "src/basket.ts");
  await b.e.save(YES); assert.equal(b.e.get().phase, "stranded"); assert.equal(b.disk(), null, "a deleted file isn't made again");
});

test("F13 the text field changes nothing the person didn't", async () => {
  const { e, disk } = await editing({ path: "notes/windows.txt" });
  assert.equal(e.get().text, "one\ntwo\nthree\n"); assert.equal(e.dirty(), false);
  e.type("one\n2\nthree\n"); await e.save(YES); assert.equal(disk(), "one\r\n2\r\nthree\r\n");
  const { d, at, there } = await editing();
  there.writeThere(WT, "mixed.txt", "a\r\nb\n"); assert.equal(readOnly(await text(d, at, "mixed.txt")), "lines");
  there.writeThere(WT, "bom.txt", "﻿a\n");
  const b = createEdits().open(d, "Studio", await text(d, at, "bom.txt")); assert.equal(b.dirty(), false); b.type("b\n"); await b.save(YES); assert.equal(there.textThere(WT, "bom.txt"), "﻿b\n");
});

test("F14 the look before a save shows what changes", () => {
  const long = Array.from({ length: 50 }, (_, i) => `line ${i}`), next = [...long]; next[20] = "other"; next.splice(40, 1);
  const got = diffLines(long.join("\n"), next.join("\n"));
  assert.deepEqual([got.added, got.removed], [1, 2]); assert.ok(got.rows.length < 25); assert.deepEqual(got.rows.filter((r) => /[+-]/.test(r.k)).map((r) => r.k + r.text), ["-line 20", "+other", "-line 40"]);
  assert.deepEqual(diffLines("a\n", "a\n"), { rows: [], added: 0, removed: 0 });
  const big = diffLines(Array.from({ length: 3000 }, (_, i) => `a${i}`).join("\n"), Array.from({ length: 3000 }, (_, i) => `b${i}`).join("\n")); assert.equal(big.added, 3000);
});

// ── One exact file, for another panel ────────────────────────────────────────

test("F16 a file asked for by another panel is that one, in that checkout, of that desktop", async () => {
  const { world, studio, laptop } = demo(), path = "src/basket.ts";
  const at = val(await studio.d.open("/shop", WT)).place, far = val(await laptop.d.open("/shop", WT)).place, git = { ...at, key: "/.worktrees/shop/wt-checkout", head: "0123456789" };
  const f = val(await studio.d.exact({ place: git, path }, "/shop"));
  assert.ok(f.kind === "text" && /Studio, wt\/checkout/.test(f.text)); assert.deepEqual([f.place, f.confirmed], [at, false], "only the place, and no desktop today says where it read");
  const theirs = val(await laptop.d.exact({ place: far, path }, "/shop")); assert.ok(theirs.kind === "text" && /Laptop, wt\/checkout/.test(theirs.text));

  let n = world.traffic.length;
  for (const [place, p, project] of [[far, path, "/shop"], [at, path, "/notes"], [{ ...at, project: "/notes" }, path, "/shop"], [at, "../shop/src/basket.ts", "/shop"], [at, ".git/config", "/shop"], [at, "/etc/hosts", "/shop"], [at, "", "/shop"]] as const) {
    assert.equal(kind(await studio.d.exact({ place, path: p }, project)), "invalid", `${place.nodeId === at.nodeId} ${place.project} ${p}`);
  }
  assert.equal(world.traffic.length, n, "none of those is sent");

  for (const place of [{ ...at, branch: "main" }, { ...at, branch: null }, { ...at, path: SHOP }, { ...at, main: true }, { ...at, path: `${WT}/src` }]) assert.equal(kind(await studio.d.exact({ place, path }, "/shop")), "moved", JSON.stringify(place));
  n = world.traffic.length;
  studio.there.before("files/read", () => studio.there.removePlace("/shop", "wt/checkout"));
  assert.equal(kind(await studio.d.exact({ place: at, path }, "/shop")), "moved", "gone during the read: main's text came, and isn't shown");
  assert.ok(world.traffic.slice(n).some((r) => r.path.includes("files/read")));
  n = world.traffic.length;
  assert.equal(kind(await studio.d.exact({ place: at, path }, "/shop")), "moved"); assert.ok(!world.traffic.slice(n).some((r) => r.path.includes("files/read")), "gone before: no read at all");
  world.impostors.add(IDS.laptop); assert.equal(kind(await laptop.d.exact({ place: far, path }, "/shop")), "wrong_machine");
});

test("F17 a name is taken as it is, and a file that is gone, moved or a link isn't another one", async () => {
  const real = played("the worktrees", "a file with brackets in its name", "the same, moved away", "a link"), place = { nodeId: A, project: "/shop", path: SHOP, branch: "main", main: true };
  const odd = val(await real.d.exact({ place, path: "names/[id].ts" }, "/shop")); assert.ok(odd.kind === "text" && odd.text === "// [id]\n", "and not i.ts, which that would match as a pattern");
  assert.equal(kind(await real.d.exact({ place, path: "names/[id].ts" }, "/shop")), "declined", "moved: nothing near it is offered");
  const link = await real.d.exact({ place, path: "basket-link.ts" }, "/shop"); assert.ok(!link.ok && /is a link to src\/basket\.ts/.test(link.problem.message));

  const { studio } = demo(), at = val(await studio.d.open("/shop", WT)).place;
  for (const path of ["app/[shop]/[...rest]/page.tsx", "a b/100%25 & more?#x=1.ts", "naïve/\u202Eodd.ts"]) {
    studio.there.writeThere(WT, path, `// ${path}\n`); const f = val(await studio.d.exact({ place: at, path }, "/shop")); assert.ok(f.kind === "text" && f.path === path && f.text === `// ${path}\n`, path);
  }
  studio.there.deleteThere(WT, "src/basket.ts");
  assert.equal(kind(await studio.d.exact({ place: at, path: "src/basket.ts" }, "/shop")), "declined", "main still has one by that name");
});

test("F18 access that changed is found out, also halfway, and today's limits stay", async () => {
  const { studio, posts } = demo(), at = val(await studio.d.open("/shop", WT)).place, ask = (path: string) => studio.d.exact({ place: at, path }, "/shop");
  const kinds = async (p: string) => { const f = val(await ask(p)); return f.kind === "text" ? readOnly(f) : f.kind; };
  assert.deepEqual([await kinds("src/basket.ts"), await kinds("assets/tiles.png"), await kinds("data/export.csv"), await kinds("data/cache.bin")], ["desktop", "image", "large", "other"]);
  studio.there.before("files/read", () => studio.desk.setLevel("run")); assert.equal(kind(await ask("src/basket.ts")), "access");
  assert.equal(kind(await ask("src/basket.ts")), "access"); studio.desk.setLevel("work"); assert.equal(kind(await ask("src/basket.ts")), "ok");
  assert.deepEqual(posts(), []);
});

test("F19 a file asked for again finds its unsaved words, and a newer file is told", async () => {
  const { studio } = demo({ saves: true }), at = val(await studio.d.open("/shop", WT)).place, edits = createEdits(), target = { place: { ...at, key: "k" }, path: "src/basket.ts" };
  const ask = async () => { const f = val(await studio.d.exact(target, "/shop")); assert.ok(f.kind === "text" && f.confirmed); return f; };
  const e = edits.open(studio.d, "Studio", await ask()); e.type("mine\n");
  assert.equal(edits.find(target.place, target.path), e, "found by what git hands out");
  studio.there.writeThere(WT, target.path, "agent's\n");
  assert.equal(edits.open(studio.d, "Studio", await ask()), e); await settle(e);
  assert.deepEqual([e.get().phase, e.get().text, studio.there.saved.length], ["conflict", "mine\n", 0]);
});

test("F15 the app's own files know no mock, no old write route and no other way in", () => {
  const dirs = ["../../shared/files/", "../../mobile/src/files/"].map((d) => new URL(d, import.meta.url));
  for (const dir of dirs) for (const f of readdirSync(dir)) {
    const code = readFileSync(new URL(f, dir), "utf8"), bare = code.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "");
    assert.doesNotMatch(bare, /contract\/|\bfetch\(|XMLHttpRequest|WebView|Linking|openURL/, f);
    assert.doesNotMatch(bare, /files\/(write|op|format|reveal)/, f);
  }
  assert.match(sayFilesProblem({ kind: "uncertain", message: "" }, "Studio"), /may or may not/);
});
