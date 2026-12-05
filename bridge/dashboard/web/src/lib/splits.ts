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
 * get. Pure, for splits.check.ts; App and SplitView hold the state. */

export type Leaf = { t: "leaf"; id: string; folded?: boolean };
export type Split = { t: "split"; dir: "row" | "col"; kids: Node[]; sizes: number[] };
export type Node = Leaf | Split;
export type Side = "left" | "right" | "top" | "bottom";

/** The smallest share a pane can be resized down to. */
export const MIN_SHARE = 0.08;

export const leaf = (id: string): Leaf => ({ t: "leaf", id });

/** Every pane's id, in reading order. */
export function leaves(n: Node | null | undefined): string[] {
  if (!n) return [];
  return n.t === "leaf" ? [n.id] : n.kids.flatMap(leaves);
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
      if (n.id !== target) return n;
      return { t: "split", dir, kids: before ? [add, n] : [n, add], sizes: [0.5, 0.5] };
    }
    const i = n.kids.findIndex((k) => k.t === "leaf" && k.id === target);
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
    if (n.t === "leaf") return n.id === id ? null : n;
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
  const swap = (n: Node): Node => (n.t === "leaf" ? (n.id === id ? { ...n, id: next } : n) : { ...n, kids: n.kids.map(swap) });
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
      if (k.t === "leaf" && k.id === id) return { path, i };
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
  if (o.t === "leaf") return typeof o.id === "string" && o.id ? { t: "leaf", id: o.id, ...(o.folded ? { folded: true } : {}) } : null;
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
  return (tree.t === "leaf" ? { ...rest, session } : { ...rest, session, split: tree }) as X;
}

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
  return (n.t === "leaf" ? { ...rest, session } : { ...rest, session, split: n }) as X;
}

// ---- where everything goes on screen ----

/** A pane's title bar, in px: 26 at the default 12px font, growing with a bigger one so its
 *  line of type fits (App sets it as --sp-title-h for index.css, and lays the panes out by it). */
export const titleHeight = (fontPx: number): number => Math.max(26, Math.round((26 * fontPx) / 12));

export type Rect = { x: number; y: number; w: number; h: number };
/** A pane's box: its title bar along the top (or, folded in a row, the whole of a thin column). */
export type PaneAt = Rect & { id: string; folded: boolean; dir: "row" | "col" | null };
/** The bar between children i and i+1 of the split at `path`: drag it to resize. `len`: that split's length along its axis. */
export type BarAt = Rect & { path: number[]; i: number; dir: "row" | "col"; len: number };

/** Lay a tree out in a w×h box. A folded pane keeps `title` px along its split's axis;
 *  bars of `bar` px sit between siblings; the open ones share the rest by their sizes. */
export function layout(root: Node, w: number, h: number, title: number, bar: number): { panes: PaneAt[]; bars: BarAt[] } {
  const panes: PaneAt[] = [], bars: BarAt[] = [];
  const walk = (n: Node, r: Rect, path: number[], dir: "row" | "col" | null) => {
    if (n.t === "leaf") { panes.push({ ...r, id: n.id, folded: !!n.folded, dir }); return; }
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
