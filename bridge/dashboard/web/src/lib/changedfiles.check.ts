import assert from "node:assert/strict";
import type { GitFile } from "../api.ts";
import { changedCount, compareRows, discardAsk, fileCount, moveLabel, opPaths, rowLabel, rowTitle, statusRows, toggleFolder, treeItems, type ChangeRow, type Folder } from "./changedfiles.ts";

const f = (path: string, xy: string, more: Partial<GitFile> = {}): GitFile =>
  ({ path, x: xy[0], y: xy[1], status: xy.replace(".", "")[0], add: 1, del: 1, ...more });
const show = (rows: ChangeRow[]) => rows.map((r) => `${r.mark} ${r.old ? r.old + " > " : ""}${r.path} +${r.add} -${r.del}`);

// A move nobody staged: one row under the new path, in the half that moved.
const loose = [f("a/x.ts", ".D", { new_path: "b/x.ts", add: 0, del: 0 }), f("b/x.ts", "??", { old_path: "a/x.ts", add: 2 })];
assert.deepEqual(show(statusRows(loose, "unstaged")), ["R a/x.ts > b/x.ts +2 -1"]);
assert.deepEqual(statusRows(loose, "staged"), []);
assert.deepEqual(show(statusRows(loose)), ["R a/x.ts > b/x.ts +2 -1"]);
assert.equal(fileCount(loose), 1);
for (const op of ["stage", "discard"] as const) assert.deepEqual(opPaths(statusRows(loose, "unstaged"), op), ["a/x.ts", "b/x.ts"]);

// Edits staged at the old path before it moved stay under STAGED, and unstaging them leaves the move alone.
const both = [f("a/x.ts", "MD", { new_path: "b/x.ts", add: 5, del: 3 }), loose[1]];
assert.deepEqual(show(statusRows(both, "staged")), ["M a/x.ts +5 -3"]);
assert.deepEqual(show(statusRows(both, "unstaged")), ["R a/x.ts > b/x.ts +2 -1"]);
assert.deepEqual(show(statusRows(both)), ["R a/x.ts > b/x.ts +7 -4"], "one row holds every line where there are no halves");
assert.deepEqual(opPaths(statusRows(both, "staged"), "unstage"), ["a/x.ts"]);
assert.equal(fileCount(both), 2, "two rows on screen");

// A staged rename edited since: the move is staged, the edit isn't.
const edited = [f("b/y.ts", "RM", { old_path: "a/y.ts" })];
assert.deepEqual(show(statusRows(edited, "staged")), ["R a/y.ts > b/y.ts +1 -1"]);
assert.deepEqual(show(statusRows(edited, "unstaged")), ["M b/y.ts +1 -1"]);
assert.deepEqual(opPaths(statusRows(edited, "staged"), "unstage"), ["a/y.ts", "b/y.ts"]);
assert.deepEqual(opPaths(statusRows(edited, "unstaged"), "discard"), ["b/y.ts"]);
assert.equal(fileCount(edited), 1);
// git add -N: git pairs it itself, in the unstaged half.
assert.deepEqual(show(statusRows([f("b/z.ts", ".R", { old_path: "a/z.ts" })], "unstaged")), ["R a/z.ts > b/z.ts +1 -1"]);

// Files where the whole list is there, paths where only git's count is (or a capped list).
assert.equal(changedCount({ dirty: 2, files: loose }).text, "1 file");
assert.equal(changedCount({ dirty: 2 }).text, "2 changed paths");
assert.equal(changedCount({ dirty: 80, files: loose }).text, "80 changed paths");
assert.equal(changedCount({ dirty: 1 }).text, "1 changed path");
assert.equal(discardAsk(statusRows(loose, "unstaged")[0]).ok, "Undo move");
assert.match(discardAsk(statusRows(loose, "unstaged")[0]).text, /a\/x\.ts comes back .* b\/x\.ts is deleted, your edits/);

// Half a pair (a list that was cut, or a bridge that names only one end) loses nothing.
assert.equal(statusRows([loose[0]]).length, 1);
assert.equal(statusRows([loose[0], { ...loose[1], old_path: undefined }]).length, 2);
// An older bridge: no x/y, all unstaged. Deleted in the index and untracked on disk: two rows, two keys.
const { x: _x, y: _y, ...bare } = f("old.ts", ".M");
assert.deepEqual([statusRows([bare], "staged").length, statusRows([bare], "unstaged").length], [0, 1]);
const twice = statusRows([f("same.ts", "D."), f("same.ts", "??")]);
assert.equal(new Set(twice.map((r) => r.key)).size, 2);
assert.deepEqual(show(compareRows([{ name: "b.ts", mark: "R", add: 0, del: 0, old_path: "a.ts" }])), ["R a.ts > b.ts +0 -0"]);

// What a move says: only what differs, and never nothing.
assert.deepEqual(moveLabel("src/One.ts", "src/Two.ts"), { name: "One.ts" });
assert.deepEqual(moveLabel("client/pages/materials/B.tsx", "client/ui/Bulk/B.tsx"), { name: undefined, from: "pages/materials", to: "ui/Bulk" });
assert.deepEqual(moveLabel("client/old/deep/a.ts", "client/new/deep/a.ts"), { name: undefined, from: "old", to: "new" }, "not deep → deep");
assert.deepEqual(moveLabel("a.ts", "lib/b.ts"), { name: "a.ts", from: "(root)", to: "lib" });
assert.deepEqual(moveLabel("src/a.ts", "src/lib/a.ts"), { name: undefined, from: "src", to: "src/lib" });
const [m] = statusRows(loose);
assert.equal(rowTitle(m), "Moved\nFrom: a/x.ts\nTo: b/x.ts");
assert.match(rowLabel(m), /moved from a\/x\.ts to b\/x\.ts, 2 added, 1 removed$/);
assert.match(rowLabel({ ...m, add: 0, del: 0 }), /no edits$/);

// The tree: real folders, a lone chain on one line, folders first, every file once.
const paths = ["README.md", "client/src/ui/Bulk/index.ts", "client/src/ui/Bulk/a10.ts", "client/src/ui/Bulk/a2.ts", "client/src/pages/index.ts", "server/api/v1/index.ts"];
const rows = statusRows(paths.map((p) => f(p, ".M")));
const draw = (shut: string[] = [], r = rows) => treeItems(r, new Set(shut)).map((i) =>
  " ".repeat(i.depth) + (i.kind === "folder" ? `${i.open ? "v" : ">"} ${i.label} ${i.count}` : i.row.path.split("/").pop()));
assert.deepEqual(draw(), ["v client/src 4", " v pages 1", "  index.ts", " v ui/Bulk 3", "  a2.ts", "  a10.ts", "  index.ts", "v server/api/v1 1", " index.ts", "README.md"]);
assert.deepEqual(draw(["client/src/ui/Bulk", "server"]), ["v client/src 4", " v pages 1", "  index.ts", " > ui/Bulk 3", "> server/api/v1 1", "README.md"]);
assert.equal(new Set(treeItems(rows, new Set()).map((i) => i.key)).size, treeItems(rows, new Set()).length);
assert.deepEqual(treeItems(statusRows(loose), new Set()).map((i) => i.key), ["d:b", "f:R:b/x.ts"], "a move sits where the file is now");

// A shut folder stays shut when a poll brings a file that splits its line, and opens in one click either way.
const more = statusRows([...paths, "client/package.json"].map((p) => f(p, ".M")));
assert.deepEqual(draw(["client/src"], more), ["v client 5", " > src 4", " package.json", "v server/api/v1 1", " index.ts", "README.md"]);
const folder = (shut: string[]) => treeItems(rows, new Set(shut))[0] as Folder;
assert.deepEqual([...toggleFolder(new Set(), folder([]))], ["client/src"]);
assert.deepEqual([...toggleFolder(new Set(["client", "client/src", "server"]), folder(["client", "client/src"]))], ["server"]);
