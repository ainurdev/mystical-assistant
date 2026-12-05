// Run: node --experimental-strip-types src/lib/commitdiff.check.ts  (from web/)
//
// A commit tab's file diff: git's headers go, every line knows its old and new number.
import { diffRows } from "./commitdiff.ts";

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
};
const eq = (got: unknown, want: unknown, what: string) =>
  ok(JSON.stringify(got) === JSON.stringify(want), `${what} — got ${JSON.stringify(got)}`);

const d = `diff --git a/a.txt b/a.txt
index 5626abf..f719efd 100644
--- a/a.txt
+++ b/a.txt
@@ -1,3 +1,3 @@ intro
 one
-two
+TWO
 three
\\ No newline at end of file
@@ -10,2 +10,3 @@
 ten
+ten and a half
 eleven
`;
const r = diffRows(d);
eq(r[0], { t: "hunk", text: "@@ -1,3 +1,3 @@ intro" }, "headers go, a hunk opens with its @@");
eq(r.slice(1, 5), [
  { t: "ctx", text: "one", old: 1, new: 1 },
  { t: "del", text: "two", old: 2 },
  { t: "add", text: "TWO", new: 2 },
  { t: "ctx", text: "three", old: 3, new: 3 },
], "each line carries its old and new number");
eq(r[5], { t: "note", text: "No newline at end of file" }, "git's notes are notes");
eq(r.slice(7), [
  { t: "ctx", text: "ten", old: 10, new: 10 },
  { t: "add", text: "ten and a half", new: 11 },
  { t: "ctx", text: "eleven", old: 11, new: 12 },
], "the next hunk starts where it says");
eq(diffRows("diff --git a/x.png b/x.png\nBinary files a/x.png and b/x.png differ\n"), [{ t: "note", text: "Binary file: no text to show." }], "a binary file says so");
eq(diffRows(""), [], "nothing is nothing");
ok(diffRows("diff --cc m.txt\n@@@ -1,1 -1,1 +1,2 @@@\n  a\n++b\n").every((x) => !("old" in x) && !("new" in x)), "a merge's combined diff isn't numbered");
