/* Splits inside a Main-area tab: a tab can hold several things at once (chats,
 * files, boards, views: anything with a tab id, lib/itemtabs), laid out the way
 * VS Code lays out editor groups. A tab's layout is a tree: a leaf is one
 * pane, a split lays its children side by side ("row") or stacked ("col") with
 * a share of the space each (sizes, summing to 1).
 *
 * A leaf can be folded: down to its title bar, its share lent to its
 * neighbours; unfolding takes back half of the neighbour it gave it to.
 *
 * A drop on a pane splits it on the side nearest the pointer (dropSide): the
 * drop preview and the drop itself both read it, so what you see is what you
 * get. Pure, for splits.check.ts; App and SplitView hold the state.
 *
 * A pane can hold tabs of its own, like a VS Code editor group: `tabs` is everything it
 * holds, `id` the one it shows. Layout, focus and the panes on screen go by `id`; what a
 * tab holds (`leaves`) counts every tab, so a file in the background of a pane is still
 * open, still found (hostOf) and still pruned. Closing a pane's tab shows its neighbour;
 * the last one closes the pane. A pane with no `tabs` holds just its `id`, as before.
 *
 * `dock` marks the pane a kind of thing opens in (openDocked), whichever pane you're in:
 *  - "files": the first file opened in a tab splits it on the right, the next are its tabs.
 *  - "terminals": the first terminal splits the whole tab along the bottom, the next are its
 *    tabs. A files pane opened after it goes right of everything above it, so the terminals
 *    stay under both, while they're still where they opened; moved, they're left alone.
 * Everything can still be dragged anywhere: a dock is only where the next one lands. */

export type Dock = "files" | "terminals";
export type Leaf = { t: "leaf"; id: string; folded?: boolean; tabs?: string[]; dock?: Dock };
/** The terminals pane's share of the height when it opens. */
export const TERM_SHARE = 0.35;
export type Split = { t: "split"; dir: "row" | "col"; kids: Node[]; sizes: number[] };
export type Node = Leaf | Split;
export type Side = "left" | "right" | "top" | "bottom";

/** The smallest share a pane can be resized down to. */
export const MIN_SHARE = 0.08;

export const leaf = (id: string): Leaf => ({ t: "leaf", id });

/** What a pane holds: its tabs, or just the one thing it shows. */
export const tabsOf = (l: Leaf): string[] => (l.tabs?.length ? l.tabs : [l.id]);
const holds = (n: Node, id: string) => n.t === "leaf" && tabsOf(n).includes(id);

/** Everything a tree holds, in reading order: every pane's tabs, the ones behind included. */
export function leaves(n: Node | null | undefined): string[] {
  if (!n) return [];
  return n.t === "leaf" ? tabsOf(n) : n.kids.flatMap(leaves);
}

/** What the panes show, one id each, in reading order. */
export function shown(n: Node | null | undefined): string[] {
  if (!n) return [];
  return n.t === "leaf" ? [n.id] : n.kids.flatMap(shown);
}

/** The pane holding `id`. */
export function paneOf(n: Node | null | undefined, id: string): Leaf | null {
  if (!n) return null;
  if (n.t === "leaf") return holds(n, id) ? n : null;
  for (const k of n.kids) { const r = paneOf(k, id); if (r) return r; }
  return null;
}

/** Every pane, in reading order. */
const panesOf = (n: Node): Leaf[] => (n.t === "leaf" ? [n] : n.kids.flatMap(panesOf));

/** The tree with the pane holding `id` changed by `f`. */
function onPane(root: Node, id: string, f: (l: Leaf) => Leaf): Node {
  const walk = (n: Node): Node => (n.t === "leaf" ? (holds(n, id) ? f(n) : n) : { ...n, kids: n.kids.map(walk) });
  return walk(root);
}

/** A pane with these tabs, showing `id`: no `tabs` when it holds one thing and isn't the files pane. */
function withTabs(l: Leaf, tabs: string[], id: string): Leaf {
  const { tabs: _t, ...rest } = l;
  void _t;
  return tabs.length > 1 || l.dock ? { ...rest, id, tabs } : { ...rest, id };
}

/** Show `id` in the pane that holds it (a tab behind brought forward). */
export function activate(root: Node, id: string): Node {
  return onPane(root, id, (l) => (l.id === id ? l : { ...l, id }));
}

/** Add `id` as a tab of the pane holding `target`, after the one it shows, and show it. */
export function addTab(root: Node, target: string, id: string): Node {
  const base = has(root, id) && !holds(paneOf(root, target) ?? leaf(""), id) ? remove(root, id) ?? root : root;
  return onPane(base, target, (l) => {
    const t = tabsOf(l);
    if (t.includes(id)) return { ...l, id };
    const at = t.indexOf(l.id) + 1;
    return withTabs(l, [...t.slice(0, at), id, ...t.slice(at)], id);
  });
}

/** A col split with its last child given share `s` of the height, the others scaled into the rest. */
function bottomShare(n: Node, s: number): Node {
  if (n.t !== "split" || n.dir !== "col") return n;
  const rest = n.sizes.slice(0, -1), sum = rest.reduce((a, b) => a + b, 0) || 1;
  return { ...n, sizes: [...rest.map((x) => (x / sum) * (1 - s)), s] };
}

/** Open `id` in its dock (the files or the terminals pane): a tab there when the tree has
 *  one, else a new pane, files on the right of everything (above the terminals pane, while
 *  it's at the bottom where it opened), terminals along the bottom of everything. Already in
 *  the tree: shown where it is. */
export function openDocked(root: Node | null, id: string, dock: Dock = "files"): Node {
  const fresh: Leaf = { t: "leaf", id, tabs: [id], dock };
  if (!root) return fresh;
  if (has(root, id)) return activate(root, id);
  const there = panesOf(root).find((l) => l.dock === dock);
  if (there) return addTab(root, there.id, id);
  if (dock === "terminals") return bottomShare(splitAt(root, "", fresh, "bottom"), TERM_SHARE);
  const term = root.t === "split" && root.dir === "col" ? root.kids[root.kids.length - 1] : null;
  if (root.t === "split" && term?.t === "leaf" && term.dock === "terminals") {
    const above = root.kids.length === 2 ? root.kids[0] : tidy({ ...root, kids: root.kids.slice(0, -1), sizes: norm(root.sizes.slice(0, -1)) });
    const s = root.sizes[root.sizes.length - 1];
    return tidy({ t: "split", dir: "col", kids: [splitAt(above, "", fresh, "right"), term], sizes: [1 - s, s] });
  }
  return splitAt(root, "", fresh, "right");
}

/** Drop `id` into the tabs of the pane holding `target`, before its tab at `index` (past the
 *  end: last), and show it there: a tab reordered in its own pane, or a tab or pane from
 *  elsewhere in the tree joining this one. */
export function moveTab(root: Node, id: string, target: string, index: number): Node {
  const dest = paneOf(root, target);
  if (!dest) return root;
  const put = (l: Leaf, from: number) => {
    const t = tabsOf(l).filter((x) => x !== id);
    const at = Math.max(0, Math.min(t.length, from >= 0 && index > from ? index - 1 : index));
    return withTabs(l, [...t.slice(0, at), id, ...t.slice(at)], id);
  };
  if (holds(dest, id)) return onPane(root, target, (l) => put(l, tabsOf(l).indexOf(id)));
  const rest = has(root, id) ? remove(root, id) : root;
  return rest ? onPane(rest, target, (l) => put(l, -1)) : root;
}

/** Which tab a pane shows once `id` closes in it: the next one, else the one before. null: `id`
 *  was the pane's only tab, or isn't the one it shows. */
export function afterClose(root: Node | null, id: string): string | null {
  const l = paneOf(root, id);
  if (!l || l.id !== id) return null;
  const t = tabsOf(l);
  if (t.length < 2) return null;
  const i = t.indexOf(id);
  return t[i + 1] ?? t[i - 1] ?? null;
}

export const has = (n: Node | null | undefined, id: string) => leaves(n).includes(id);

const norm = (sizes: number[]) => {
  const sum = sizes.reduce((a, b) => a + b, 0) || 1;
  return sizes.map((s) => s / sum);
};

/** A split with one child is that child; a child split the same way as its parent joins it. */
function tidy(n: Node): Node {
  if (n.t === "leaf") return n;
  const kids: Node[] = [], sizes: number[] = [];
  n.kids.forEach((k, i) => {
    const c = tidy(k);
    if (c.t === "split" && c.dir === n.dir) c.kids.forEach((g, j) => { kids.push(g); sizes.push(c.sizes[j] * n.sizes[i]); });
    else { kids.push(c); sizes.push(n.sizes[i]); }
  });
  if (kids.length === 1) return kids[0];
  return { t: "split", dir: n.dir, kids, sizes: norm(sizes) };
}

/** Put `id` (or a whole tree: a tab that was itself split) beside `target` on `side`,
 *  halving the target's space. A tree without the target gets it beside the whole. */
export function splitAt(root: Node | null, target: string, id: string | Node, side: Side): Node {
  const add = typeof id === "string" ? leaf(id) : id;
  const dir = side === "left" || side === "right" ? "row" : "col";
  const before = side === "left" || side === "top";
  if (!root) return add;
  const place = (n: Node): Node => {
    if (n.t === "leaf") {
      if (!holds(n, target)) return n;
      return { t: "split", dir, kids: before ? [add, n] : [n, add], sizes: [0.5, 0.5] };
    }
    const i = n.kids.findIndex((k) => holds(k, target));
    if (i >= 0 && n.dir === dir) {
      const kids = [...n.kids], sizes = [...n.sizes];
      const half = sizes[i] / 2;
      sizes[i] = half;
      kids.splice(before ? i : i + 1, 0, add);
      sizes.splice(before ? i : i + 1, 0, half);
      return { ...n, kids, sizes };
    }
    return { ...n, kids: n.kids.map(place) };
  };
  if (!has(root, target)) return tidy({ t: "split", dir, kids: before ? [add, root] : [root, add], sizes: [0.5, 0.5] });
  return tidy(place(root));
}

/** The tree without `id`; its space goes to its neighbours. null when nothing is left. */
export function remove(root: Node | null, id: string): Node | null {
  if (!root) return null;
  const cut = (n: Node): Node | null => {
    if (n.t === "leaf") {
      if (!holds(n, id)) return n;
      const t = tabsOf(n).filter((x) => x !== id);
      if (!t.length) return null;
      const i = tabsOf(n).indexOf(id);
      return withTabs(n, t, n.id !== id ? n.id : t[Math.min(i, t.length - 1)]);
    }
    const kids: Node[] = [], sizes: number[] = [];
    n.kids.forEach((k, i) => { const c = cut(k); if (c) { kids.push(c); sizes.push(n.sizes[i]); } });
    if (!kids.length) return null;
    return { ...n, kids, sizes: norm(sizes) };
  };
  const r = cut(root);
  return r ? tidy(r) : null;
}

/** Drag a pane to another side of another pane. Onto itself, or with nowhere else to go, nothing moves. */
export function move(root: Node, id: string, target: string, side: Side): Node {
  if (id === target || !has(root, id) || !has(root, target)) return root;
  const rest = remove(root, id);
  return rest ? splitAt(rest, target, id, side) : root;
}

/** Swap what a pane shows for another id (a tab opened in that pane), keeping the layout. */
export function replace(root: Node, id: string, next: string): Node {
  if (id === next) return root;
  const r = has(root, next) ? remove(root, next) ?? leaf(next) : root;
  const swap = (n: Node): Node => (n.t === "leaf" ? (holds(n, id) ? withTabs(n, tabsOf(n).map((x) => (x === id ? next : x)), n.id === id ? next : n.id) : n)
    : { ...n, kids: n.kids.map(swap) });
  return swap(r);
}

/** The split at a path of child indexes from the root. */
function at(root: Node, path: number[]): Node | null {
  let n: Node = root;
  for (const i of path) { if (n.t !== "split" || !n.kids[i]) return null; n = n.kids[i]; }
  return n;
}

function setAt(root: Node, path: number[], f: (n: Node) => Node): Node {
  if (!path.length) return f(root);
  if (root.t !== "split") return root;
  const [i, ...rest] = path;
  return { ...root, kids: root.kids.map((k, j) => (j === i ? setAt(k, rest, f) : k)) };
}

/** Drag the bar between children `i` and `i + 1` of the split at `path` by `delta` (a share of that split). */
export function resize(root: Node, path: number[], i: number, delta: number): Node {
  const s = at(root, path);
  if (!s || s.t !== "split" || i < 0 || i + 1 >= s.kids.length) return root;
  return setAt(root, path, (n) => {
    const sp = n as Split;
    const sizes = [...sp.sizes];
    const pair = sizes[i] + sizes[i + 1];
    const a = Math.max(MIN_SHARE, Math.min(pair - MIN_SHARE, sizes[i] + delta));
    sizes[i] = a; sizes[i + 1] = pair - a;
    return { ...sp, sizes };
  });
}

/** Where a leaf is: the path to its parent split and its index there. */
export function pathOf(root: Node, id: string): { path: number[]; i: number } | null {
  const walk = (n: Node, path: number[]): { path: number[]; i: number } | null => {
    if (n.t !== "split") return null;
    for (let i = 0; i < n.kids.length; i++) {
      const k = n.kids[i];
      if (holds(k, id)) return { path, i };
      const r = walk(k, [...path, i]);
      if (r) return r;
    }
    return null;
  };
  return walk(root, []);
}

/** Fold a pane to its title bar, or unfold it to half of the neighbour that held its space. A lone pane doesn't fold. */
export function toggleFold(root: Node, id: string): Node {
  const where = pathOf(root, id);
  if (!where) return root;
  return setAt(root, where.path, (n) => {
    const sp = n as Split;
    const kids = [...sp.kids], sizes = [...sp.sizes];
    const me = kids[where.i] as Leaf;
    // The neighbour that takes (or gives back) the space: the next open one, else the previous.
    const open = (j: number) => j >= 0 && j < kids.length && j !== where.i && !(kids[j].t === "leaf" && (kids[j] as Leaf).folded);
    const nb = [where.i + 1, where.i - 1, ...kids.map((_, j) => j)].find(open);
    if (!me.folded) {
      if (nb === undefined) return sp;   // everything else is folded: something has to stay open
      sizes[nb] += sizes[where.i];
      sizes[where.i] = 0;
      kids[where.i] = { ...me, folded: true };
    } else {
      const j = nb ?? where.i;
      const half = j === where.i ? sizes[j] : sizes[j] / 2;
      if (j !== where.i) sizes[j] = half;
      sizes[where.i] = j === where.i ? Math.max(sizes[where.i], 0.5) : half;
      const { folded: _f, ...rest } = me;
      void _f;
      kids[where.i] = rest;
    }
    return { ...sp, kids, sizes: norm(sizes) };
  });
}

/** Which side of a pane the pointer is nearest: the drop splits there. */
export function dropSide(w: number, h: number, x: number, y: number): Side {
  const d = { left: x / w, right: 1 - x / w, top: y / h, bottom: 1 - y / h };
  return (Object.keys(d) as Side[]).reduce((a, b) => (d[b] < d[a] ? b : a));
}

/** The part of a pane a drop on `side` would take, as fractions of it, for the live preview. */
export function previewRect(side: Side): { left: number; top: number; width: number; height: number } {
  return side === "left" ? { left: 0, top: 0, width: 0.5, height: 1 }
    : side === "right" ? { left: 0.5, top: 0, width: 0.5, height: 1 }
    : side === "top" ? { left: 0, top: 0, width: 1, height: 0.5 }
    : { left: 0, top: 0.5, width: 1, height: 0.5 };
}

/** A tree read back from storage, or null when it isn't one (an old or broken record). */
export function parseTree(v: unknown, depth = 0): Node | null {
  if (!v || typeof v !== "object" || depth > 12) return null;
  const o = v as Record<string, unknown>;
  if (o.t === "leaf") {
    if (typeof o.id !== "string" || !o.id) return null;
    const l: Leaf = { t: "leaf", id: o.id, ...(o.folded ? { folded: true } : {}), ...(o.dock === "files" || o.dock === "terminals" ? { dock: o.dock } : {}) };
    const tabs = Array.isArray(o.tabs) ? [...new Set(o.tabs.filter((x): x is string => typeof x === "string" && !!x))] : [];
    return withTabs(l, tabs.includes(o.id) ? tabs : [...tabs, o.id], o.id);
  }
  if (o.t !== "split" || (o.dir !== "row" && o.dir !== "col") || !Array.isArray(o.kids) || !Array.isArray(o.sizes)) return null;
  const kids = o.kids.map((k) => parseTree(k, depth + 1));
  if (kids.length < 2 || kids.some((k) => !k) || o.sizes.length !== kids.length || !o.sizes.every((s) => typeof s === "number" && s >= 0)) return null;
  return tidy({ t: "split", dir: o.dir, kids: kids as Node[], sizes: norm(o.sizes as number[]) });
}

/** What a tab holding several panes says in the strip.
 *  - One chat and things of its own (its board, a file, its helpers): that chat, "+ N more" in place of the model.
 *  - Several chats: "N chats", the projects' logos (up to two, when they differ).
 *  - No chat: the first thing's name, "+ N more".
 *  A helper beside its own session counts as one of that session's things, not as a chat. */
export type Kinded = { id: string; chat: boolean; project?: string; parent?: string | null };
export function tabSummary(panes: Kinded[]): { lead: string; title: "lead" | "chats"; more: number; chats: number; projects: string[] } {
  const chats = panes.filter((p) => p.chat && !(p.parent && panes.some((q) => q.id === p.parent)));
  const lead = (chats[0] ?? panes[0])?.id ?? "";
  const projects = [...new Set(chats.map((c) => c.project).filter((p): p is string => !!p))].slice(0, 2);
  return chats.length > 1
    ? { lead, title: "chats", more: panes.length - chats.length, chats: chats.length, projects }
    : { lead, title: "lead", more: panes.length - 1, chats: chats.length, projects };
}

// ---- splits on the strip: a tab's `split` (lib/maintabs Tab) ----

type T = { session: string; pinned: boolean; split?: unknown };

/** A tab's layout: its split, or the one thing it shows. */
export const treeOf = (t: T): Node => parseTree(t.split) ?? leaf(t.session);

/** The tab showing `id`: its own tab, or the tab whose split holds it. */
export function hostOf<X extends T>(tabs: X[], id: string | null | undefined): X | undefined {
  if (!id) return undefined;
  return tabs.find((t) => t.session === id) ?? tabs.find((t) => t.split && has(parseTree(t.split), id));
}

/** A tab with a new layout. One pane left: a plain tab again. The pane it was
 *  named for gone: it takes the name of its first pane (a tab is its `session`). */
function withTree<X extends T>(t: X, tree: Node | null): X | null {
  if (!tree) return null;
  const ids = leaves(tree);
  const session = ids.includes(t.session) ? t.session : ids[0];
  const { split: _s, ...rest } = t;
  void _s;
  return (lone(tree) ? { ...rest, session } : { ...rest, session, split: tree }) as X;
}

/** A tree that is one pane holding one thing: a plain tab. A lone pane with tabs stays a split. */
const lone = (n: Node) => n.t === "leaf" && tabsOf(n).length < 2;

/** Drop tab `dragged` (and everything it holds) into tab `host`, beside pane `target` on `side`. */
export function splitTab<X extends T>(tabs: X[], host: string, target: string, dragged: string, side: Side): X[] {
  const h = tabs.find((t) => t.session === host), d = tabs.find((t) => t.session === dragged);
  if (!h || !d || host === dragged) return tabs;
  const tree = splitAt(treeOf(h), target, treeOf(d), side);
  const next = withTree(h, tree)!;
  return tabs.filter((t) => t.session !== dragged).map((t) => (t.session === host ? next : t));
}

/** Put item or session `id`, not yet in any tab, into `host` beside `target` (FILES' "open to the side"). */
export function addPane<X extends T>(tabs: X[], host: string, target: string, id: string, side: Side): X[] {
  const h = tabs.find((t) => t.session === host);
  if (!h) return tabs;
  if (has(treeOf(h), id)) return tabs;
  const rest = tabs.filter((t) => t.session !== id);
  return rest.map((t) => (t.session === host ? withTree(h, splitAt(treeOf(h), target, id, side))! : t));
}

/** The tab with a layout changed in place (a resize, a fold, a pane moved). */
export const setTree = <X extends T>(tabs: X[], host: string, f: (n: Node) => Node): X[] =>
  tabs.map((t) => (t.session === host ? withTree(t, f(treeOf(t))) ?? t : t));

/** Close one pane of a tab; the last one closes the tab. */
export function closePane<X extends T>(tabs: X[], host: string, id: string): X[] {
  const h = tabs.find((t) => t.session === host);
  if (!h) return tabs;
  const next = withTree(h, remove(treeOf(h), id));
  return next ? tabs.map((t) => (t === h ? next : t)) : tabs.filter((t) => t !== h);
}

/** Take a pane out of its tab into a tab of its own, placed before `before` (null: right after its old tab). */
export function detachPane<X extends T>(tabs: X[], host: string, id: string, before: string | null): X[] {
  const h = tabs.find((t) => t.session === host);
  if (!h || !h.split || !has(parseTree(h.split), id)) return tabs;
  const rest = closePane(tabs, host, id);
  const own = { session: id, pinned: false } as X;
  const k = before === null ? -1 : rest.findIndex((t) => t.session === before);
  const left = leaves(remove(treeOf(h), id));
  const at = k >= 0 ? Math.max(k, rest.filter((t) => t.pinned).length) : rest.findIndex((t) => left.includes(t.session)) + 1;
  return [...rest.slice(0, at), own, ...rest.slice(at)];
}

/** A pane dragged in from anywhere (a session or helper from the sidebar, an item already in a
 *  split): `id` lands in tab `host` beside `target` on `side`, and leaves wherever it was, so a
 *  session never has two places. Its own tab closes; a split it sat in closes the gap. Within
 *  `host` itself it just moves. */
export function placePane<X extends T>(tabs: X[], host: string, target: string, id: string, side: Side): X[] {
  if (id === target) return tabs;
  const h = tabs.find((t) => t.session === host);
  if (!h) return tabs;
  if (has(treeOf(h), id)) return setTree(tabs, host, (n) => move(n, id, target, side));
  const from = hostOf(tabs, id);
  const out = !from ? tabs : leaves(treeOf(from)).length > 1 ? closePane(tabs, from.session, id) : tabs.filter((t) => t !== from);
  return addPane(out, host, target, id, side);
}

/** Tab `dragged` (and everything it holds) dropped on a title bar of tab `host`: its panes join
 *  the tabs of the pane holding `target`, in their order, before its tab at `index`. */
export function tabInto<X extends T>(tabs: X[], host: string, target: string, dragged: string, index: number): X[] {
  const h = tabs.find((t) => t.session === host), d = tabs.find((t) => t.session === dragged);
  if (!h || !d || host === dragged || !has(treeOf(h), target)) return tabs;
  const tree = leaves(treeOf(d)).reduce((n, id, k) => moveTab(n, id, target, index + k), treeOf(h));
  const next = withTree(h, tree)!;
  return tabs.filter((t) => t.session !== dragged).map((t) => (t.session === host ? next : t));
}

/** placePane's twin for a title bar: `id`, from anywhere (a sidebar row, a file, another tab's
 *  split), becomes a tab of the pane holding `target` in tab `host`, before its tab at `index`,
 *  and leaves wherever it was. Already in `host`: moved there (reordered, in its own pane). */
export function placeTab<X extends T>(tabs: X[], host: string, target: string, id: string, index: number): X[] {
  const h = tabs.find((t) => t.session === host);
  if (!h || !has(treeOf(h), target)) return tabs;
  if (has(treeOf(h), id)) return setTree(tabs, host, (n) => moveTab(n, id, target, index));
  const from = hostOf(tabs, id);
  const out = !from ? tabs : leaves(treeOf(from)).length > 1 ? closePane(tabs, from.session, id) : tabs.filter((t) => t !== from);
  return setTree(out, host, (n) => moveTab(n, id, target, index));
}

/** What's dragged into a split: a session, or a helper (`parent`: its session). */
export type Dragged = { id: string; parent?: string | null; parentTitle?: string };
/** May `d` join tab `host`? A session anywhere. A helper only in its session's tab (the tab
 *  holding its session); anywhere else the answer says where it can go. */
export function joinable<X extends T>(tabs: X[], host: string, d: Dragged): { ok: true } | { ok: false; why: string } {
  if (!d.parent || hostOf(tabs, d.parent)?.session === host) return { ok: true };
  return { ok: false, why: `Only in ${d.parentTitle || "its session"}'s tab` };
}

/** A tab with its gone panes taken out (lib/maintabs prune, putBack). `live` says which ids are
 *  still there; `canName` which may name a tab (a helper sits in its session's split but never
 *  names a tab). The pane it was named for gone, the first that can takes the name; none: null. */
export function pruneTab<X extends T>(t: X, live: (id: string) => boolean, canName: (id: string) => boolean = live): X | null {
  const tree = parseTree(t.split);
  if (!tree) return live(t.session) ? t : null;
  const gone = leaves(tree).filter((id) => !live(id));
  if (!gone.length) return t;
  let n: Node | null = tree;
  for (const id of gone) n = remove(n, id);
  if (!n) return null;
  const left = leaves(n);
  const session = left.includes(t.session) && canName(t.session) ? t.session : left.find(canName);
  if (!session) return null;
  const { split: _s, ...rest } = t;
  void _s;
  return (lone(n) ? { ...rest, session } : { ...rest, session, split: n }) as X;
}

// ---- where everything goes on screen ----

/** A pane's title bar, in px: 26 at the default 12px font, growing with a bigger one so its
 *  line of type fits (App sets it as --sp-title-h for index.css, and lays the panes out by it). */
export const titleHeight = (fontPx: number): number => Math.max(26, Math.round((26 * fontPx) / 12));

export type Rect = { x: number; y: number; w: number; h: number };
/** A pane's box: its title bar along the top (or, folded in a row, the whole of a thin column). */
export type PaneAt = Rect & { id: string; folded: boolean; dir: "row" | "col" | null; tabs: string[]; dock: boolean };
/** The bar between children i and i+1 of the split at `path`: drag it to resize. `len`: that split's length along its axis. */
export type BarAt = Rect & { path: number[]; i: number; dir: "row" | "col"; len: number };

/** Lay a tree out in a w×h box. A folded pane keeps `title` px along its split's axis;
 *  bars of `bar` px sit between siblings; the open ones share the rest by their sizes. */
export function layout(root: Node, w: number, h: number, title: number, bar: number): { panes: PaneAt[]; bars: BarAt[] } {
  const panes: PaneAt[] = [], bars: BarAt[] = [];
  const walk = (n: Node, r: Rect, path: number[], dir: "row" | "col" | null) => {
    if (n.t === "leaf") { panes.push({ ...r, id: n.id, folded: !!n.folded, dir, tabs: tabsOf(n), dock: !!n.dock }); return; }
    const row = n.dir === "row";
    const L = row ? r.w : r.h;
    const folded = n.kids.map((k) => k.t === "leaf" && !!k.folded);
    const fixed = folded.filter(Boolean).length * title + (n.kids.length - 1) * bar;
    const openShare = n.sizes.reduce((a, s, i) => a + (folded[i] ? 0 : s), 0) || 1;
    const free = Math.max(0, L - fixed);
    let at = row ? r.x : r.y;
    n.kids.forEach((k, i) => {
      const len = folded[i] ? title : (free * n.sizes[i]) / openShare;
      const kr = row ? { x: at, y: r.y, w: len, h: r.h } : { x: r.x, y: at, w: r.w, h: len };
      walk(k, kr, [...path, i], n.dir);
      at += len;
      if (i < n.kids.length - 1) {
        bars.push(row ? { x: at, y: r.y, w: bar, h: r.h, path, i, dir: n.dir, len: free }
          : { x: r.x, y: at, w: r.w, h: bar, path, i, dir: n.dir, len: free });
        at += bar;
      }
    });
  };
  walk(root, { x: 0, y: 0, w, h }, [], null);
  return { panes, bars };
}

/** What a drop at (x, y) in the stage would do: split pane `id` on `side`, drawn as `preview`.
 *  `skip`: the pane being dragged (it can't split itself). */
export function hit(panes: PaneAt[], x: number, y: number, skip?: string): { id: string; side: Side; preview: Rect } | null {
  const p = panes.find((q) => x >= q.x && x < q.x + q.w && y >= q.y && y < q.y + q.h);
  if (!p || p.id === skip) return null;
  const side = dropSide(p.w, p.h, x - p.x, y - p.y);
  const f = previewRect(side);
  return { id: p.id, side, preview: { x: p.x + f.left * p.w, y: p.y + f.top * p.h, w: f.width * p.w, h: f.height * p.h } };
}

/** Share the two panes either side of a bar evenly again (a double-click on it). */
export function evenPair(root: Node, path: number[], i: number): Node {
  const s = at(root, path);
  if (!s || s.t !== "split" || i + 1 >= s.sizes.length) return root;
  return resize(root, path, i, (s.sizes[i] + s.sizes[i + 1]) / 2 - s.sizes[i]);
}
