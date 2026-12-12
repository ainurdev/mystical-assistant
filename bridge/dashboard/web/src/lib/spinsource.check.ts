// Run: node bridge/dashboard/web/src/lib/spinsource.check.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { followed, tray } from "./spinsource.ts";

const kid = (id: string, lifecycle: unknown = null) => ({ id, spun_from: { session: "S" }, lifecycle });

test("a tray shows the busy spin-offs and folds the idle ones, the project's past the cap included", () => {
  const listed = [kid("a"), kid("b")];
  const project = [kid("a"), { id: "x" }, kid("b"), kid("c"), kid("d", "archived"), { id: "y", spun_from: { session: "T" } }];
  const t = tray(listed, project, "S", (s) => s.id !== "b");
  assert.deepEqual(t.shown.map((s) => s.id), ["b"]);
  assert.deepEqual(t.idle.map((s) => s.id), ["a", "c"]);      // c sits past the cap; d is closed; y is another source's
});

test("a follow turn's prompt names the spin-offs it covers, by whole id", () => {
  const p = "[mystical] 2 spin-offs from this chat stopped:\n\n"
    + "1. “#71: call window buttons” in nra: done\n   session 0b1c2d3eaaaabbbbcccc1234567890ab · branch x in its own worktree, /w\n\n"
    + "2. “Voucher lost on return” in shop: needs you. It asks: which one?\n   session 9f8e7d6c-1111-2222-3333-444455556666 · no PR\n\n"
    + "Check each against what it was for";
  assert.deepEqual(followed(p), [
    { id: "0b1c2d3eaaaabbbbcccc1234567890ab", label: "#71" },
    { id: "9f8e7d6c-1111-2222-3333-444455556666", label: "Voucher lost on return" },
  ]);
});

test("a prompt from before whole ids names nobody it can open", () => {
  assert.deepEqual(followed("1. “x” in p: done\n   session 0b1c2d3e · no PR"), []);
});
