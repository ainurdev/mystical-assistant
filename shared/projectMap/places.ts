/**
 * The folders a map can be of. Each checkout has its own `graphify-out/`: the dashboard only ever
 * shows the project's own folder, but the desktop also maps a worktree after a turn in it
 * (runner.py _graph_refresh_after_turn), and its routes answer for that one by its own key.
 *
 * The lists come from shared/projects (#70): its `ProjectsClient` is a `PlaceSource` as it is.
 */
export interface SourceProblem { kind: string; message: string; why?: string }
type Got<T> = { ok: true; value: T } | { ok: false; problem: SourceProblem };
export interface CheckoutLike { nodeId: string; project: string; path: string; branch: string | null; head: string; main: boolean; usable: boolean }
export interface CheckoutsLike { nodeId: string; project: string; repo: boolean; checkouts: readonly CheckoutLike[] }
export interface PlaceSource {
  readonly nodeId: string;
  projects(): Promise<Got<{ nodeId: string; base: string; projects: readonly { key: string; path: string }[] }>>;
  checkouts(project: string): Promise<Got<CheckoutsLike>>;
}

/** One folder on one desktop. `nodeId`, `project` and `path` name it, and `key` is that path as the routes take it. A commit names no folder: two checkouts can be at the same one. */
export interface MapPlace {
  nodeId: string; project: string; path: string;
  /** What the map routes take for exactly this folder. */
  key: string;
  /** "main": the repository's main checkout. "tree": a worktree. "folder": no checkout of its own. */
  kind: "main" | "tree" | "folder";
  /** The folder the dashboard's own Map tab shows. */
  own: boolean;
  branch: string | null;
  /** Null: no commit is known for it. */
  head: string | null;
  /** Whether that desktop lets a device work there. Without it the routes say 400. */
  usable: boolean;
}

/** A folder's key: its path from the projects folder, as browser.rel writes it. */
export function keyOf(base: string, path: string): string {
  const from = base.split("/").filter(Boolean), to = path.split("/").filter(Boolean);
  let same = 0;
  while (same < from.length && same < to.length && from[same] === to[same]) same++;
  return `/${[...from.slice(same).map(() => ".."), ...to.slice(same)].join("/")}`;
}

/** The project's own folder first, then its other checkouts. Null when it isn't among the desktop's projects. */
export function placesOf(nodeId: string, project: string, base: string, path: string, got: CheckoutsLike): MapPlace[] {
  const own = got.checkouts.find((c) => c.path === path);
  const place = (c: CheckoutLike): MapPlace => ({
    nodeId, project, path: c.path, key: c === own ? project : keyOf(base, c.path), kind: c.main ? "main" : "tree", own: c === own,
    branch: c.branch, head: c.head || null, usable: c.usable,
  });
  const first: MapPlace = own ? place(own) : { nodeId, project, path, key: project, kind: "folder", own: true, branch: null, head: null, usable: true };
  return [first, ...got.checkouts.filter((c) => c !== own).map(place)];
}

/** The same folder, still on the same branch. Without a word about commits. */
export const samePlace = (a: MapPlace, b: MapPlace): boolean =>
  a.nodeId === b.nodeId && a.project === b.project && a.path === b.path && a.key === b.key && a.kind === b.kind && a.own === b.own && a.branch === b.branch && a.usable === b.usable;

/** Commits as two tools cut them, compared as the desktop does. */
export const sameCommit = (a: string, b: string): boolean => a.startsWith(b) || b.startsWith(a);

const inside = (path: string, at: string): boolean => at === path || at.startsWith(`${path}/`);
/** The checkout a chat's folder is in. A worktree inside the main checkout is its own. */
export function placeOf(places: readonly MapPlace[], folder: string | null): MapPlace | null {
  let home: MapPlace | null = null;
  if (folder !== null) for (const p of places) if (inside(p.path, folder) && (!home || p.path.length > home.path.length)) home = p;
  return home;
}
