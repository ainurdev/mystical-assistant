/* What a list of changed files shows, for every Git list there is: the rail's
 * CHANGES, its commits, the graph's, and the read-only inspector's. Pure, for
 * changedfiles.check.ts; hud/ChangedFiles draws it.
 *
 * One row is one file. A move nobody staged reaches us as two (lib/gitmoves), and
 * is folded here into one under where the file is now. Only the half that moved is
 * folded: edits staged at the old path are still in the index under that path, so
 * STAGED keeps their row. The read-only lists have no halves, so there the one row
 * takes those edits' lines too; the diff it opens is HEAD's against the disk's. */
import type { CompareFile, GitFile } from "../api.ts";
import { movePaths, pathDiff } from "./gitmoves.ts";

export interface ChangeRow {
  /** Stable between polls; a path deleted in the index and untracked on disk is two rows. */
  key: string;
  path: string;
  /** Where it was, on a row that is a move. */
  old?: string;
  mark: string;
  add: number;
  del: number;
  /** Git's own row, for what a stage or discard sends. None in a commit. */
  file?: GitFile;
}

const cut = (p: string) => p.lastIndexOf("/");
export const baseName = (p: string) => p.slice(cut(p) + 1);
export const dirName = (p: string) => p.slice(0, Math.max(0, cut(p)));
const byText = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
const sorted = (rows: ChangeRow[]) => rows.sort((a, b) => byText(a.path, b.path));

/** A status's rows: one half of them, or every changed file once (the read-only lists).
 *  An older bridge sends no x/y, and everything reads as unstaged. */
export function statusRows(files: GitFile[], half?: "staged" | "unstaged"): ChangeRow[] {
  const row = (f: GitFile, mark: string, old?: string): ChangeRow =>
    ({ key: `${mark}:${f.path}`, path: f.path, old, mark, add: f.add, del: f.del, file: f });
  if (half === "staged")
    return sorted(files.filter((f) => (f.x ?? ".") !== "." && f.x !== "?").map((f) => row(f, f.x!, f.x === "R" ? f.old_path : undefined)));

  const came = new Map(files.filter((f) => f.status === "?" && f.old_path).map((f) => [f.path, f.old_path]));
  const left = files.filter((f) => f.new_path && came.get(f.new_path) === f.path);
  const rows = files.filter((f) => !left.includes(f) && (!half || (f.y ?? "M") !== ".")).map((f) => {
    if (came.has(f.path) && f.status === "?") {
      const r = row(f, "R", f.old_path);
      const src = half ? undefined : left.find((l) => l.new_path === f.path);
      return src ? { ...r, add: r.add + src.add, del: r.del + src.del } : r;
    }
    // Renamed in the index and edited since: the unstaged half is only the edit.
    return half ? row(f, f.y || f.status, f.y === "R" ? f.old_path : undefined) : row(f, f.status, f.old_path);
  });
  return sorted(rows);
}

export const compareRows = (files: CompareFile[]): ChangeRow[] =>
  sorted(files.map((f) => ({ key: `${f.mark}:${f.name}`, path: f.name, old: f.old_path, mark: f.mark, add: f.add, del: f.del })));

/** How many files changed: a moved one is one, though git's own count says two. */
export const fileCount = (files: GitFile[]) =>
  new Set([...statusRows(files, "staged"), ...statusRows(files, "unstaged")].map((r) => r.path)).size;

/** How many changed, and what to call them. Only a whole list can tell a move, so without one
 *  (the Butler board, branches: git's cheap count, never a scan per worktree) they are paths. */
export function changedCount(s: { dirty: number; files?: GitFile[] }): { n: number; noun: "file" | "changed path"; text: string } {
  const whole = !!s.files && s.files.length >= s.dirty;
  const n = whole ? fileCount(s.files!) : s.dirty, noun = whole ? "file" : "changed path";
  return { n, noun, text: `${n} ${noun}${n === 1 ? "" : "s"}` };
}
export const PATHS_HINT = "Git's own count: a moved file is two paths until it's staged";

/** What discarding or deleting this row asks first, both ends of a move named. */
export function discardAsk(r: ChangeRow): { text: string; ok: string } {
  return r.old
    ? { text: `Undo this move? ${r.old} comes back as it was and ${r.path} is deleted${r.add || r.del ? ", your edits with it" : ""}. This can't be undone.`, ok: "Undo move" }
    : r.mark === "?" ? { text: `Delete ${r.path}? It was never committed, so there is nothing to restore.`, ok: "Delete" }
    : { text: `Discard your changes to ${r.path}? This can't be undone.`, ok: "Discard" };
}
export const deleteAsk = (path: string, old?: string) =>
  `Delete ${path} from disk?${old ? ` It moved here from ${old}, which stays deleted too.` : ""}`;

/** Every path an action on these rows sends, both ends of a move included. */
export const opPaths = (rows: ChangeRow[], op: "stage" | "unstage" | "discard") =>
  [...new Set(rows.flatMap((r) => (r.file ? movePaths(r.file, op) : [r.path])))];

/** What a moved row says besides its name: the old name if that changed, and the folders if
 *  those did, cut to where they part. Folders that part at the root, or sit one in the
 *  other, keep a folder on both sides of the arrow. */
export function moveLabel(old: string, path: string): { name?: string; from?: string; to?: string } {
  const a = dirName(old), b = dirName(path);
  const name = baseName(old) === baseName(path) ? undefined : baseName(old);
  if (a === b) return { name };
  const d = pathDiff(a ? a + "/_" : "_", b ? b + "/_" : "_");
  let from = d.from.replace(/\/$/, ""), to = d.to.replace(/\/$/, "");
  if (!from || !to) {
    const shared = baseName(d.head.replace(/\/$/, ""));
    const under = (p: string) => (shared && p ? `${shared}/${p}` : p || shared || "(root)");
    [from, to] = [under(from), under(to)];
  }
  return { name, from, to };
}

const moved = (r: ChangeRow) => (r.mark === "C" ? "Copied" : dirName(r.old!) === dirName(r.path) ? "Renamed" : "Moved");
/** The row's tooltip: its full path, or both of a moved file's. */
export const rowTitle = (r: ChangeRow) => (r.old ? `${moved(r)}\nFrom: ${r.old}\nTo: ${r.path}` : r.path);

const WORD: Record<string, string> = { A: "added", "?": "untracked", D: "deleted", R: "moved", C: "copied", U: "in conflict", T: "type changed" };
/** The row read aloud, with nothing cut. */
export const rowLabel = (r: ChangeRow) =>
  `${baseName(r.path)}, ${r.old ? `${moved(r).toLowerCase()} from ${r.old} to ${r.path}` : `${WORD[r.mark] ?? "modified"}, ${r.path}`}, `
  + (r.old && !r.add && !r.del ? "no edits" : `${r.add} added, ${r.del} removed`);

export interface Folder { kind: "folder"; key: string; path: string; dirs: string[]; label: string; depth: number; open: boolean; count: number }
export type TreeItem = Folder | { kind: "file"; key: string; row: ChangeRow; depth: number };

interface Node { dirs: Map<string, Node>; files: ChangeRow[]; count: number }
const node = (): Node => ({ dirs: new Map(), files: [], count: 0 });

/** The rows by folder, folders first, as the lines on screen. A folder holding only one
 *  other folder shares its line (`client/src`), so depth isn't spent on them. `shut` names
 *  folders by path, and one stays shut when a new file splits its line or joins it. */
export function treeItems(rows: ChangeRow[], shut: ReadonlySet<string>): TreeItem[] {
  const root = node();
  for (const r of rows) {
    let at = root;
    for (const part of r.path.split("/").slice(0, -1)) {
      if (!at.dirs.has(part)) at.dirs.set(part, node());
      at = at.dirs.get(part)!;
      at.count++;
    }
    at.files.push(r);
  }
  const out: TreeItem[] = [];
  const walk = (n: Node, prefix: string, depth: number) => {
    for (const [first, child] of [...n.dirs].sort((a, b) => byText(a[0], b[0]))) {
      let at = child, label = first;
      const dirs = [prefix + first];
      while (!at.files.length && at.dirs.size === 1) {
        const [name, only] = [...at.dirs][0];
        label += "/" + name;
        dirs.push(prefix + label);
        at = only;
      }
      const path = prefix + label, open = !dirs.some((d) => shut.has(d));
      out.push({ kind: "folder", key: `d:${path}`, path, dirs, label, depth, open, count: at.count });
      if (open) walk(at, path + "/", depth + 1);
    }
    for (const row of [...n.files].sort((a, b) => byText(baseName(a.path), baseName(b.path))))
      out.push({ kind: "file", key: `f:${row.key}`, row, depth });
  };
  walk(root, "", 0);
  return out;
}

/** `shut` after a click on this folder's line. */
export function toggleFolder(shut: ReadonlySet<string>, f: Pick<Folder, "dirs" | "path" | "open">): Set<string> {
  const next = new Set(shut);
  if (f.open) next.add(f.path);
  else for (const d of f.dirs) next.delete(d);
  return next;
}
