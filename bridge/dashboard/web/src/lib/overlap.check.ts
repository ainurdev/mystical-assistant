// Run: node bridge/dashboard/web/src/lib/overlap.check.ts
// Which rows a pair of overlapping tasks marks, and what each says.
import assert from "node:assert/strict";
import { fileWord, filesWord, overlapsOf, partOf, uncheckedOf, withWhom, type OverlapPair, type Overlaps } from "./overlap.ts";

const side = (seq: number) => ({ id: `t${seq}`, seq, title: `T${seq}`, state: "running", session: "", node_name: "", tree: "/x", branch: "b" });
const pair = (a: number, b: number): OverlapPair => ({ tasks: [side(a), side(b)], count: 1, same_checkout: false, notes: [],
  files: [{ path: "a.ts", sides: [{ path: "lib/a.ts", old: "a.ts", part: "local" }, { path: "a.ts", part: "files" }] }] });
const all: Overlaps = { pairs: [pair(1, 2), pair(1, 3)], unchecked: [{ id: "t4", seq: 4, why: "Gone." }] };

assert.deepEqual(overlapsOf(all, "t1").map((o) => o.other.seq), [2, 3]);
assert.deepEqual(overlapsOf(all, "t3").map((o) => o.other.seq), [1], "each side names the other");
assert.deepEqual(overlapsOf(undefined, "t1"), [], "an older bridge sends none");
assert.equal(withWhom(overlapsOf(all, "t1")), "#2 +1");
assert.equal(withWhom(overlapsOf(all, "t2")), "#1");
assert.equal(fileWord(all.pairs[0].files[0]), "a.ts → lib/a.ts", "a move shows both its paths");
assert.equal(partOf(all.pairs[0], "t1"), "local");
assert.equal(partOf(all.pairs[0], "t2"), "files");
assert.equal(uncheckedOf(all, "t4"), "Gone.");
assert.equal(uncheckedOf(all, "t1"), "");
assert.equal(filesWord(1) + filesWord(2), "1 shared file2 shared files");
