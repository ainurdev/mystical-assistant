// FILES' tree, read a level at a time (bridge/git.py list_dir).
//
// The whole tree was one read: on a 23k-path repo on a paired machine that is 1.9 MB of
// paths fetched, parsed, sorted and folded into rows on every chat switch, for a panel
// that shows a dozen folders, all closed. Now the panel reads the root's level, then
// the levels of the folders you left open (kept per project and branch in this
// browser), the outermost first: a folder's level is asked for once its parent's has
// come back and lists it. Nothing else is read until you open a folder.
//
// Why not one read per open set: each level is its own cached key, so opening a folder
// reads one level, and coming back to a project paints from the cache.
//
// A bridge older than list_dir ignores `dir` and answers with the whole tree: the
// panel then cuts every level out of that one answer (levelOf) and asks nothing more.
//
// Order at each level: folders before files, each by name (what pathsort.ts did over the
// whole list, which nothing holds any more).
export interface TreeRow {
  key: string;
  dir: boolean;
  depth: number;
  name: string;
  path: string;
}
export interface Level { dirs: string[]; leaves: string[] }
/** Loaded levels by folder path; "" is the repo root. */
export type Levels = ReadonlyMap<string, Level>;
/** A tree row, or the stand-in for an open folder whose level hasn't come back yet. */
export type LazyRow = TreeRow & { loading?: true };

const byName = (a: string, b: string) => a.localeCompare(b);
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

/** The rows as far as the tree is loaded: folders before files at each level, each by name. */
export function lazyRows(levels: Levels, open: ReadonlySet<string>): LazyRow[] {
  const rows: LazyRow[] = [];
  const walk = (dir: string, depth: number) => {
    const lvl = levels.get(dir);
    if (!lvl) return;
    for (const name of [...lvl.dirs].sort(byName)) {
      const path = join(dir, name);
      rows.push({ key: `d:${path}`, dir: true, depth, name, path });
      if (!open.has(path)) continue;
      if (levels.has(path)) walk(path, depth + 1);
      else rows.push({ key: `l:${path}`, dir: false, depth: depth + 1, name: "", path, loading: true });
    }
    for (const name of [...lvl.leaves].sort(byName)) {
      const path = join(dir, name);
      rows.push({ key: `f:${path}`, dir: false, depth, name, path });
    }
  };
  walk("", 0);
  return rows;
}

/** The folders whose levels the panel reads now: the root, and each open folder its loaded
 *  parent lists. A folder whose parent hasn't come back waits for it, so the tree fills
 *  in a level at a time. Loaded ones stay in the list: their reads are what keeps them. */
export function wantedLevels(levels: Levels, open: ReadonlySet<string>): string[] {
  const out = [""];
  const walk = (dir: string) => {
    const lvl = levels.get(dir);
    if (!lvl) return;
    for (const name of lvl.dirs) {
      const path = join(dir, name);
      if (!open.has(path)) continue;
      out.push(path);
      walk(path);
    }
  };
  walk("");
  return out;
}

/** One folder's level cut out of a whole path list (an older bridge's answer). */
export function levelOf(paths: readonly string[], dir: string): Level {
  const pre = dir ? `${dir}/` : "";
  const dirs = new Set<string>();
  const leaves: string[] = [];
  for (const p of paths) {
    if (pre && !p.startsWith(pre)) continue;
    const rest = p.slice(pre.length);
    const cut = rest.indexOf("/");
    if (cut < 0) leaves.push(rest);
    else dirs.add(rest.slice(0, cut));
  }
  return { dirs: [...dirs], leaves };
}

/** The folders above a path, outermost first: "a/b/c.ts" → ["a", "a/b"]. */
export function foldersAbove(path: string): string[] {
  const parts = path.split("/");
  const out: string[] = [];
  for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join("/"));
  return out;
}

/** Could `path` still be in the tree? No only when its folder's level is loaded and
 *  doesn't list it (an edit of a file deleted since); unread folders can't say. */
export function mayExist(levels: Levels, path: string): boolean {
  const cut = path.lastIndexOf("/");
  const lvl = levels.get(cut < 0 ? "" : path.slice(0, cut));
  return !lvl || lvl.leaves.includes(path.slice(cut + 1));
}

// The open folders, per project and branch, in this browser: a reload or a switch back
// reopens what you had open, which is what the panel reads first.
const OPEN_KEY = "hud-files-open";
const KEEP = 40;   // projects remembered; the oldest drop off

export function readOpen(tree: string): Set<string> {
  try {
    const all = JSON.parse(localStorage.getItem(OPEN_KEY) || "{}") as Record<string, string[]>;
    return new Set(all[tree] ?? []);
  } catch { return new Set(); }
}

export function writeOpen(tree: string, open: ReadonlySet<string>): void {
  try {
    const all = JSON.parse(localStorage.getItem(OPEN_KEY) || "{}") as Record<string, string[]>;
    delete all[tree];
    if (open.size) all[tree] = [...open];
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - KEEP))) delete all[k];
    localStorage.setItem(OPEN_KEY, JSON.stringify(all));
  } catch { /* private mode */ }
}
