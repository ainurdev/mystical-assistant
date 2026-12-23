import assert from "node:assert/strict";
import { movePaths, pathDiff } from "./gitmoves.ts";

const row = { path: "b/x.ts", old_path: "a/x.ts", status: "?", add: 1, del: 0 };
const loose = { ...row, x: "?", y: "?" }, staged = { ...row, status: "R", x: "R", y: "." }, edited = { ...staged, y: "M" };
const both = ["a/x.ts", "b/x.ts"], one = ["b/x.ts"];
assert.deepEqual(movePaths(loose, "stage"), both);
assert.deepEqual(movePaths(loose, "discard"), both, "or the only copy is deleted");
assert.deepEqual(movePaths(staged, "unstage"), both);
assert.deepEqual(movePaths(edited, "stage"), one, "the rename is staged already");
assert.deepEqual(movePaths(edited, "discard"), one, "back to the index, still renamed");
assert.deepEqual(movePaths({ ...loose, old_path: undefined }, "discard"), one);

const join = (d: ReturnType<typeof pathDiff>) => [d.head + d.from + d.tail, d.head + d.to + d.tail];
for (const [a, b] of [["src/pages/materials/Bulk.tsx", "src/components/Matching/Bulk.tsx"], ["a.ts", "b.ts"],
  ["a.ts", "lib/a.ts"], ["lib/a.ts", "a.ts"], ["x/x/a.ts", "x/a.ts"], ["src/One.ts", "src/Two.ts"]])
  assert.deepEqual(join(pathDiff(a, b)), [a, b], `${a} -> ${b} loses nothing`);
assert.deepEqual(pathDiff("src/pages/Bulk.tsx", "src/ui/Bulk.tsx"), { head: "src/", from: "pages/", to: "ui/", tail: "Bulk.tsx" });
assert.deepEqual(pathDiff("src/One.ts", "src/Two.ts"), { head: "src/", from: "One.ts", to: "Two.ts", tail: "" });
