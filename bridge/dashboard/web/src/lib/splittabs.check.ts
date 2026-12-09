// Run: node --experimental-strip-types src/lib/splittabs.check.ts  (from web/)
//
// Tabs inside a split's pane (lib/splits): what a pane holds and shows, the files pane that
// files open in, closing a pane's tab, and storage round trips.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  activate, addTab, afterClose, closePane, hostOf, layout, leaves, move, openDocked, paneOf, parseTree, pruneTab, remove, shown, splitAt, treeOf,
  type Node,
} from "./splits.ts";

const chat: Node = { t: "leaf", id: "s1" };

test("the first file splits on the right into a files pane; the next are its tabs", () => {
  let n = openDocked(chat, "file:a");
  assert.deepEqual(shown(n), ["s1", "file:a"]);
  assert.equal(n.t === "split" && n.dir, "row");
  n = openDocked(n, "file:b");
  assert.deepEqual(shown(n), ["s1", "file:b"]);
  assert.deepEqual(leaves(n), ["s1", "file:a", "file:b"]);
  assert.equal(paneOf(n, "file:a")?.dock, "files");
});

test("whichever pane you're in, files go to the same files pane", () => {
  let n = splitAt(chat, "s1", "s2", "bottom");           // two chats stacked
  n = openDocked(n, "file:a");
  n = openDocked(n, "file:b");
  const fp = paneOf(n, "file:a")!;
  assert.deepEqual(fp.tabs, ["file:a", "file:b"]);
  assert.ok(n.t === "split" && n.dir === "row", "the files pane sits right of everything");
});

test("a file already open is shown where it is, not opened twice", () => {
  let n = openDocked(openDocked(chat, "file:a"), "file:b");
  n = openDocked(n, "file:a");
  assert.deepEqual(leaves(n), ["s1", "file:a", "file:b"]);
  assert.deepEqual(shown(n), ["s1", "file:a"]);
});

test("closing a pane's tab shows its neighbour; its last tab closes the pane", () => {
  let n: Node | null = openDocked(openDocked(openDocked(chat, "file:a"), "file:b"), "file:c");
  n = activate(n, "file:b");
  assert.equal(afterClose(n, "file:b"), "file:c");
  n = remove(n, "file:b");
  assert.deepEqual(shown(n), ["s1", "file:c"]);
  n = remove(remove(n, "file:c"), "file:a");
  assert.deepEqual(n, chat);
  assert.equal(afterClose(chat, "s1"), null);
});

test("a tab behind isn't on screen, but the tab still holds it", () => {
  const n = openDocked(openDocked(chat, "file:a"), "file:b");
  const { panes } = layout(n, 1000, 600, 26, 4);
  assert.deepEqual(panes.map((p) => p.id), ["s1", "file:b"]);
  assert.deepEqual(panes[1].tabs, ["file:a", "file:b"]);
  assert.ok(panes[1].dock);
  const tabs = [{ session: "s1", pinned: false, split: n }];
  assert.equal(hostOf(tabs, "file:a")?.session, "s1");
});

test("dragging a tab out of a pane leaves the rest there", () => {
  let n = openDocked(openDocked(chat, "file:a"), "file:b");
  n = move(n, "file:b", "s1", "bottom");
  assert.deepEqual(shown(n).sort(), ["file:a", "file:b", "s1"]);
  assert.deepEqual(paneOf(n, "file:a")?.tabs, ["file:a"]);
});

test("addTab moves a pane from elsewhere in the tree into another pane's tabs", () => {
  let n = splitAt(chat, "s1", "file:x", "right");
  n = addTab(n, "s1", "file:x");
  assert.deepEqual(n, { t: "leaf", id: "file:x", tabs: ["s1", "file:x"] });
});

test("a lone pane with tabs stays a split; one thing left is a plain tab", () => {
  const tabs = [{ session: "s1", pinned: false, split: openDocked(openDocked(chat, "file:a"), "file:b") }];
  const left = closePane(tabs, "s1", "s1");
  assert.equal(left.length, 1);
  assert.ok(left[0].split, "the files pane with two tabs keeps its split");
  assert.equal(left[0].session, "file:a");
  const one = closePane(left, left[0].session, "file:a");
  assert.deepEqual(one, [{ session: "file:b", pinned: false }]);
});

test("storage: tabs and the files mark come back; junk in tabs is dropped", () => {
  const n = openDocked(openDocked(chat, "file:a"), "file:b");
  assert.deepEqual(parseTree(JSON.parse(JSON.stringify(n))), n);
  const odd = parseTree({ t: "leaf", id: "x", tabs: ["y", 3, "", "y"] });
  assert.deepEqual(odd, { t: "leaf", id: "x", tabs: ["y", "x"] });
  assert.deepEqual(parseTree({ t: "leaf", id: "x", tabs: ["x"] }), { t: "leaf", id: "x" });
  assert.deepEqual(treeOf({ session: "s1", pinned: false }), chat);
});

test("pruning a tab that's gone keeps the pane's others", () => {
  const n = openDocked(openDocked(openDocked(chat, "file:a"), "file:b"), "s9");
  const t = pruneTab({ session: "s1", pinned: false, split: n }, (id) => id !== "s9");
  assert.deepEqual(leaves(treeOf(t!)), ["s1", "file:a", "file:b"]);
});
