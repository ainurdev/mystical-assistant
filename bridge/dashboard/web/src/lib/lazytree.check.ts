// Run: node bridge/dashboard/web/src/lib/lazytree.check.ts
import assert from "node:assert/strict";
import { foldersAbove, lazyRows, levelOf, mayExist, wantedLevels, type Level } from "./lazytree.ts";

const all = ["README.md", "src/a.ts", "src/deep/b.ts", "src/deep/z/c.ts", "docs/x.md", ".github/ci.yml"];
const lv = (dir: string): Level => levelOf(all, dir);

// The cut an older bridge's whole-tree answer goes through.
assert.deepEqual(lv(""), { dirs: ["src", "docs", ".github"], leaves: ["README.md"] });
assert.deepEqual(lv("src/deep"), { dirs: ["z"], leaves: ["b.ts"] });
assert.deepEqual(lv("nope"), { dirs: [], leaves: [] });

// Nothing loaded: the root is the one read. Root loaded, src/deep open but src closed:
// still only the root, since an open folder under a closed one isn't on screen.
const open = new Set(["src", "src/deep"]);
assert.deepEqual(wantedLevels(new Map(), open), [""]);
assert.deepEqual(wantedLevels(new Map([["", lv("")]]), new Set(["src/deep"])), [""]);
// A level at a time: src once the root lists it, src/deep once src does.
assert.deepEqual(wantedLevels(new Map([["", lv("")]]), open), ["", "src"]);
assert.deepEqual(wantedLevels(new Map([["", lv("")], ["src", lv("src")]]), open), ["", "src", "src/deep"]);

// Rows: folders first, by name; an open folder still reading has one stand-in row.
const rows = lazyRows(new Map([["", lv("")], ["src", lv("src")]]), open);
assert.deepEqual(rows.map((r) => `${r.depth}${r.loading ? "…" : r.dir ? "d" : "f"} ${r.path}`), [
  "0d .github", "0d docs", "0d src", "1d src/deep", "2… src/deep", "1f src/a.ts", "0f README.md",
]);
const full = lazyRows(new Map([["", lv("")], ["src", lv("src")], ["src/deep", lv("src/deep")]]), open);
assert.ok(full.some((r) => r.path === "src/deep/b.ts" && r.depth === 2) && !full.some((r) => r.loading));

assert.deepEqual(foldersAbove("a/b/c.ts"), ["a", "a/b"]);
assert.deepEqual(foldersAbove("top.ts"), []);

const loaded = new Map([["", lv("")], ["src", lv("src")]]);
assert.ok(mayExist(loaded, "src/a.ts"));
assert.ok(!mayExist(loaded, "src/gone.ts"), "its folder is read and doesn't list it");
assert.ok(mayExist(loaded, "docs/x.md"), "docs isn't read, so it can't say");
