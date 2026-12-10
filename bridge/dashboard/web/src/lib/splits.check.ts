// Run: node --experimental-strip-types src/lib/splits.check.ts  (from web/)
//
// Splits in a tab: where a drop goes, what closing leaves, resizing and folding.
import { hit, layout, addPane, placePane, placeTab, tabInto, tabsOf, paneOf, joinable, pruneTab, titleHeight, closePane, detachPane, hostOf, setTree, splitTab, treeOf, dropSide, leaves, move, parseTree, pathOf, remove, replace, resize, splitAt, tabSummary, toggleFold, type Node } from "./splits.ts";

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
};
const eq = (got: unknown, want: unknown, what: string) =>
  ok(JSON.stringify(got) === JSON.stringify(want), `${what} — got ${JSON.stringify(got)}`);
const shape = (n: Node | null): unknown => (!n ? null : n.t === "leaf" ? n.id + (n.folded ? "_" : "") : { [n.dir]: n.kids.map(shape), s: n.sizes.map((s) => Math.round(s * 100)) });

let t = splitAt(null, "a", "a", "right");
eq(shape(t), "a", "the first pane is the tree");
t = splitAt(t, "a", "b", "right");
eq(shape(t), { row: ["a", "b"], s: [50, 50] }, "a drop on the right splits it in two");
t = splitAt(t, "b", "c", "right");
eq(shape(t), { row: ["a", "b", "c"], s: [50, 25, 25] }, "the same way again joins the row, halving the pane dropped on");
t = splitAt(t, "b", "d", "bottom");
eq(shape(t), { row: ["a", { col: ["b", "d"], s: [50, 50] }, "c"], s: [50, 25, 25] }, "across: the pane becomes a stack");
t = splitAt(t, "a", "e", "left");
eq(leaves(t), ["e", "a", "b", "d", "c"], "left goes before");

eq(shape(remove(t, "d")), { row: ["e", "a", "b", "c"], s: [25, 25, 25, 25] }, "closing a stack's other half folds the stack back into its row");
eq(remove(splitAt(null, "x", "x", "left"), "x"), null, "closing the last pane leaves nothing");

const m = move(t, "c", "e", "top");
eq(leaves(m), ["c", "e", "a", "b", "d"], "a pane dragged onto another moves there");
eq(move(t, "c", "c", "left"), t, "onto itself: nothing moves");

eq(leaves(replace(t, "a", "z")), ["e", "z", "b", "d", "c"], "a pane can show something else in place");
eq(leaves(replace(t, "a", "c")), ["e", "c", "b", "d"], "and what it shows now leaves where it was");

let r: Node = splitAt(splitAt(null, "a", "a", "right"), "a", "b", "right");
r = resize(r, [], 0, 0.2);
eq(shape(r), { row: ["a", "b"], s: [70, 30] }, "dragging the bar moves the share between the two");
r = resize(r, [], 0, 0.9);
eq(shape(r), { row: ["a", "b"], s: [92, 8] }, "down to a floor");

let f: Node = splitAt(splitAt(splitAt(null, "a", "a", "right"), "a", "b", "bottom"), "b", "c", "bottom");
f = toggleFold(f, "a");
eq(shape(f), { col: ["a_", "b", "c"], s: [0, 75, 25] }, "folding gives its space to the next pane");
f = toggleFold(f, "a");
eq(shape(f), { col: ["a", "b", "c"], s: [38, 38, 25] }, "unfolding takes half of it back");
f = toggleFold(toggleFold(f, "b"), "c");
eq(shape(f), { col: ["a", "b_", "c_"], s: [100, 0, 0] }, "two folded, one open");
eq(shape(toggleFold(f, "a")), shape(f), "the last open pane stays open");
eq(toggleFold(splitAt(null, "a", "a", "left"), "a"), splitAt(null, "a", "a", "left"), "a lone pane doesn't fold");
eq(pathOf(t, "d"), { path: [2], i: 1 }, "a pane's place: its split and index");

eq(dropSide(100, 100, 5, 50), "left", "near the left edge: left");
eq(dropSide(100, 100, 60, 95), "bottom", "near the bottom: bottom");
eq(dropSide(400, 100, 300, 50), "right", "the nearest edge in proportion to the pane");

eq(shape(parseTree(JSON.parse(JSON.stringify(t)))), shape(t), "a tree survives storage");
eq(parseTree({ t: "split", dir: "row", kids: [{ t: "leaf", id: "a" }], sizes: [1] }), null, "a split of one isn't a split");
eq(parseTree({ t: "leaf" }), null, "a leaf needs an id");
eq(parseTree("x"), null, "junk is nothing");

eq(tabSummary([{ id: "s1", chat: true, project: "/p" }, { id: "design:x", chat: false }]),
  { lead: "s1", title: "lead", more: 1, chats: 1, projects: ["/p"] }, "a chat and its board: the chat, + 1 more");
eq(tabSummary([{ id: "s1", chat: true, project: "/p" }, { id: "s2", chat: true, project: "/q" }, { id: "file:x", chat: false }]),
  { lead: "s1", title: "chats", more: 1, chats: 2, projects: ["/p", "/q"] }, "two chats: 2 chats, both logos");
eq(tabSummary([{ id: "s1", chat: true, project: "/p" }, { id: "s2", chat: true, project: "/p" }]).projects, ["/p"], "one logo when they share a project");
eq(tabSummary([{ id: "file:a", chat: false }, { id: "file:b", chat: false }]).lead, "file:a", "no chat: the first thing leads");

// ---- on the strip ----
type Tb = { session: string; pinned: boolean; split?: unknown };
const T0: Tb[] = [{ session: "a", pinned: true }, { session: "b", pinned: false }, { session: "c", pinned: false }];
let st = splitTab(T0, "b", "b", "c", "right");
eq(st.map((t) => t.session), ["a", "b"], "a tab dropped into another leaves the strip");
eq(leaves(treeOf(st[1])), ["b", "c"], "and stands beside what it was dropped on");
eq(hostOf(st, "c")?.session, "b", "its pane's host is the tab it went into");
st = splitTab(st, "a", "a", "b", "bottom");
eq(st.map((t) => t.session + (t.pinned ? "*" : "")), ["a*"], "a split tab carries all it holds");
eq(shape(treeOf(st[0])), { col: ["a", { row: ["b", "c"], s: [50, 50] }], s: [50, 50] }, "as a whole, beside the target");
let cl = closePane(st, "a", "a");
eq(cl.map((t) => t.session), ["b"], "closing the pane a tab is named for: it takes its first pane's name");
eq(leaves(treeOf(cl[0])), ["b", "c"], "and keeps the rest");
cl = closePane(cl, "b", "c");
eq(cl, [{ session: "b", pinned: true }], "down to one pane: a plain tab");
eq(closePane([{ session: "x", pinned: false }], "x", "x"), [], "the last pane closes the tab");
const dt = detachPane(splitTab(T0, "b", "b", "c", "right"), "b", "c", null);
eq(dt.map((t) => t.session), ["a", "b", "c"], "a pane taken out stands right after its old tab");
eq(dt[1].split, undefined, "which is plain again");
eq(addPane(T0, "a", "a", "file:x", "right")[0].split !== undefined, true, "a file opened to the side joins the tab");
eq(setTree(splitTab(T0, "b", "b", "c", "right"), "b", (n) => resize(n, [], 0, 0.25))[1].split && shape(treeOf(setTree(splitTab(T0, "b", "b", "c", "right"), "b", (n) => resize(n, [], 0, 0.25))[1])), { row: ["b", "c"], s: [75, 25] }, "a resize stays with the tab");

// ---- layout ----
const lay = layout(splitAt(splitAt(null, "a", "a", "right"), "a", "b", "right"), 204, 100, 20, 4);
eq(lay.panes.map((p) => [p.id, p.x, p.w]), [["a", 0, 100], ["b", 104, 100]], "two side by side share the width less the bar");
eq(lay.bars.map((b) => [b.x, b.w, b.dir]), [[100, 4, "row"]], "with a bar between them");
const lf = layout(toggleFold(splitAt(splitAt(null, "a", "a", "bottom"), "a", "b", "bottom"), "a"), 100, 224, 20, 4);
eq(lf.panes.map((p) => [p.id, p.y, p.h, p.folded]), [["a", 0, 20, true], ["b", 24, 200, false]], "a folded pane is its title bar; the other takes the rest");
const hh = hit(lay.panes, 190, 50);
eq(hh && [hh.id, hh.side, hh.preview], ["b", "right", { x: 154, y: 0, w: 50, h: 100 }], "a drop near b's right edge previews b's right half");
eq(hit(lay.panes, 190, 50, "b"), null, "a pane can't be dropped on itself");

// ---- dragged in from the sidebar, or moved from another split (placePane, joinable) ----
{
  type Tb = { session: string; pinned: boolean; split?: unknown };
  const two = (a: string, b: string): Tb => ({ session: a, pinned: false, split: splitAt(splitAt(null, a, a, "right"), a, b, "right") });
  const strip = (ts: Tb[]) => ts.map((t) => (t.split ? `${t.session}[${leaves(treeOf(t)).join(",")}]` : t.session));
  let ts: Tb[] = [{ session: "s1", pinned: false }, { session: "s2", pinned: false }];
  ts = placePane(ts, "s1", "s1", "s2", "right");
  eq(strip(ts), ["s1[s1,s2]"], "a session with its own tab dropped into another: its tab goes, a split is made");
  ts = [two("s1", "file:a"), two("s3", "s4")];
  eq(strip(placePane(ts, "s1", "s1", "s4", "bottom")), ["s1[s1,s4,file:a]", "s3"], "a session out of another split: that split closes the gap");
  eq(strip(placePane(ts, "s3", "s4", "file:a", "left")), ["s1", "s3[s3,file:a,s4]"], "an item already in a split moves where it's dropped");
  eq(strip(placePane(ts, "s1", "file:a", "s1", "right")), ["s1[file:a,s1]", "s3[s3,s4]"], "within its own tab it only moves");
  eq(placePane(ts, "s1", "s1", "s1", "left"), ts, "onto itself: nothing changes");
  eq(strip(placePane(ts, "s1", "s1", "s9", "right")), ["s1[s1,s9,file:a]", "s3[s3,s4]"], "a session with no tab joins");
  ts = [two("s1", "file:a"), { session: "s2", pinned: false }];
  eq(joinable(ts, "s1", { id: "h1", parent: "s1", parentTitle: "Fix login" }), { ok: true }, "a helper joins its session's tab");
  eq(joinable(ts, "s2", { id: "h1", parent: "s1", parentTitle: "Fix login" }), { ok: false, why: "Only in Fix login's tab" }, "and no other, saying where it can go");
  eq(joinable([two("file:a", "s1")], "file:a", { id: "h1", parent: "s1" }), { ok: true }, "its session's tab, even one a file names");
  eq(joinable(ts, "s2", { id: "s5" }), { ok: true }, "a session joins anywhere");
}

// ---- dropped on a pane's title bar: a tab of that pane (placeTab, tabInto) ----
{
  type Tb = { session: string; pinned: boolean; split?: unknown };
  const two = (a: string, b: string): Tb => ({ session: a, pinned: false, split: splitAt(splitAt(null, a, a, "right"), a, b, "right") });
  const tabsIn = (t: Tb | undefined, id: string) => { const l = t && paneOf(treeOf(t), id); return l ? [l.id, tabsOf(l)] : null; };
  let ts: Tb[] = [two("s1", "file:a"), { session: "s2", pinned: false }, two("s3", "s4")];
  let r = placeTab(ts, "s1", "file:a", "file:b", 0);
  eq(tabsIn(r[0], "file:a"), ["file:b", ["file:b", "file:a"]], "an item from a sidebar joins the pane's tabs where it's dropped, and shows");
  r = placeTab(ts, "s1", "file:a", "s2", 1);
  eq([r.map((t) => t.session), tabsIn(r[0], "s2")], [["s1", "s3"], ["s2", ["file:a", "s2"]]], "a session with its own tab joins as a tab; its tab goes");
  r = placeTab(ts, "s1", "file:a", "s4", 1);
  eq([r[2]?.split, tabsIn(r[0], "s4")], [undefined, ["s4", ["file:a", "s4"]]], "out of another split: that split closes the gap");
  r = placeTab(ts, "s1", "file:a", "s1", 0);
  eq([leaves(treeOf(r[0])), tabsIn(r[0], "s1")], [["s1", "file:a"], ["s1", ["s1", "file:a"]]], "a pane of the same tab dropped on another's bar joins its tabs");
  ts = [{ session: "s1", pinned: false, split: setTree<Tb>([{ session: "s1", pinned: false }], "s1", (n) => splitAt(n, "s1", { t: "leaf", id: "x", tabs: ["x", "y", "z"] }, "right"))[0].split }];
  eq(tabsIn(placeTab(ts, "s1", "x", "z", 0)[0], "x"), ["z", ["z", "x", "y"]], "a tab dragged within its own bar reorders");
  eq(placeTab(ts, "s1", "nope", "q", 0), ts, "no such pane: nothing changes");
  ts = [two("s1", "file:a"), two("s5", "file:c")];
  r = tabInto(ts, "s1", "file:a", "s5", 1);
  eq([r.length, tabsIn(r[0], "file:a")], [1, ["file:c", ["file:a", "s5", "file:c"]]], "a whole strip tab dropped on a bar: all it holds joins, in order");
  eq(tabInto(ts, "s1", "file:a", "s1", 0), ts, "onto itself: nothing changes");
}

// ---- pruning a split (pruneTab), and how a helper is counted (tabSummary) ----
{
  const t = { session: "s1", pinned: true, split: splitAt(splitAt(splitAt(null, "s1", "s1", "right"), "s1", "file:a", "right"), "file:a", "h1", "bottom") };
  const live = (gone: string[]) => (id: string) => !gone.includes(id);
  const notHelper = (id: string) => id !== "h1";
  const p = pruneTab(t, live(["s1"]), notHelper);
  eq(p && [p.session, p.pinned, leaves(treeOf(p))], ["file:a", true, ["file:a", "h1"]], "the session a split is named for leaves: the tab stays, named by the next pane");
  eq(pruneTab(t, live(["s1", "file:a"]), notHelper), null, "only a helper left: it can't name a tab, so the tab goes");
  eq(pruneTab(t, live([]), notHelper), t, "nothing gone: the same tab");
  eq(pruneTab({ session: "s1", pinned: false }, live(["s1"])), null, "a plain tab goes with its session");
  const one = pruneTab(t, live(["s1", "h1"]), notHelper);
  eq(one && [one.session, one.split], ["file:a", undefined], "one pane left: a plain tab again");
}
eq(tabSummary([{ id: "s1", chat: true, project: "/p" }, { id: "h1", chat: true, project: "/p", parent: "s1" }, { id: "h2", chat: true, project: "/p", parent: "s1" }]),
  { lead: "s1", title: "lead", more: 2, chats: 1, projects: ["/p"] }, "a session and its helpers: the session's title, + 2 more");
eq(tabSummary([{ id: "s1", chat: true }, { id: "h9", chat: true, parent: "s7" }]).title, "chats", "a helper whose session isn't here is a chat of its own");
eq([titleHeight(10), titleHeight(12), titleHeight(16), titleHeight(20)], [26, 26, 35, 43], "a title bar is 26px at the default font and grows with a bigger one");
