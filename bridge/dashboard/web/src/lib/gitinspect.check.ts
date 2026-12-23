import assert from "node:assert/strict";
import { inspectionParams, parts, sharedBy } from "./gitinspect.ts";

const g = { branch: "feat/import", tree: "/imports", main: false, base: "origin/main",
  upstream: "origin/feat/import", dirty: 2, local: 1, shipped: 3, behind: 0 };
assert.deepEqual(parts(g).map((x) => x.label), ["2 changed paths uncommitted", "1 commit to push", "3 commits on origin"]);
assert.equal(parts({ ...g, shared: [1, 4] })[0].short, "2 shared paths");
assert.equal(parts({ ...g, dirty: 0, upstream: "", shipped: 0 })[0].label, "1 commit vs origin/main");
assert.equal(parts({ ...g, dirty: 0, local: 0 })[0].part, "shipped");
assert.equal(parts({ ...g, dirty: 0, local: 0, shipped: 0 })[0].part, "recent");
assert.equal(sharedBy([1, 2, 3, 4, 5, 6, 7]), "#1, #2, #3, #4, #5 +2");
assert.deepEqual(inspectionParams({ session: "a", task: "t", tree: "/imports", expected: g.branch,
  seq: 4, title: "Keep private", part: "files", shared: [1, 4] }),
  { session: "a", task: "t", tree: "/imports", expected: g.branch, ref: undefined });
