// Run: node bridge/dashboard/web/src/lib/spinfamily.check.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { families, siblings, sourceOf, spinCounts, type SpunRow } from "./spinfamily.ts";

const src: SpunRow = { id: "S", title: "AI dev workflow benchmark" };
const kid = (id: string, created: number, from = "S", extra: Partial<SpunRow> = {}): SpunRow =>
  ({ id, title: id, created, spun_from: { session: from }, ...extra });
const all = [src, kid("a", 1), { id: "plain", title: "Fix login" }, kid("b", 2), kid("c", 3, "S", { lifecycle: "archived" }),
  kid("z", 4, "GONE", { spun_from: { session: "GONE", title: "Release notes sweep" } })];

test("a source's spin-offs gather at the first one's place, other rows keep their order", () => {
  const f = families([all[1], all[2], all[3], all[5]], all);
  assert.deepEqual(f.map((x) => (x.k === "row" ? x.s.id : `${x.src.id}:${x.rows.map((r) => r.id).join("")}`)),
    ["S:ab", "plain", "GONE:z"]);
});

test("in the source's own project, its family sits right under the source's row", () => {
  const f = families([all[1], { id: "x", title: "other" }, src, all[3]], all);
  assert.deepEqual(f.map((x) => (x.k === "row" ? x.s.id : `fam:${x.rows.map((r) => r.id).join("")}`)), ["x", "S", "fam:ab"]);
});

test("each source counts its open spin-offs", () => {
  assert.deepEqual([...spinCounts(all)], [["S", 2], ["GONE", 1]]);
});

test("a source that's gone keeps the title it had, marked closed", () => {
  assert.deepEqual(sourceOf(all[5], all), { id: "GONE", title: "Release notes sweep", closed: true });
  assert.deepEqual(sourceOf(all[1], all), { id: "S", title: "AI dev workflow benchmark", closed: false });
  assert.equal(sourceOf(all[2], all), null);
  assert.equal(sourceOf(kid("q", 1, "GONE2"), all)?.title, "a closed chat");
});

test("siblings: open ones, oldest first; a put-away one still finds itself", () => {
  const s = siblings(all[3], all);
  assert.deepEqual(s.list.map((x) => x.id), ["a", "b"]);
  assert.equal(s.i, 1);
  assert.deepEqual(siblings(all[4], all).list.map((x) => x.id), ["a", "b", "c"]);
  assert.equal(siblings(all[2], all).i, -1);
});

test("the Mini App's mirror says the same", async () => {
  const { readFileSync } = await import("node:fs");
  const here = readFileSync(new URL("./spinfamily.ts", import.meta.url), "utf8");
  const mini = readFileSync(new URL("../../../../miniapp/web/src/lib/spinfamily.ts", import.meta.url), "utf8");
  assert.equal(mini.split("\n").slice(1).join("\n"), here);
});
