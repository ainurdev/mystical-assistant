/**
 * What a desktop sends on the routes behind the Files panel.
 *
 * Read from the source at 89bc66d1 (bridge/dashboard/server.py, git.py) and held to the real
 * handlers' answers by contract/files. Nothing proposed is in here; that is proposed.ts.
 *
 * Every route takes `project` and `branch`, and none refuses when `branch` has no worktree any
 * more: it goes on in the main checkout. Only files/tree says which folder it used (`root`).
 */
import type { Level } from "../node/index.ts";

/** GET git/worktrees?project=. Empty without git, and also when git failed. `rel` null: outside every folder a device may work in. */
export interface PlacesWire { worktrees: { path: string; branch: string; detached: boolean; is_main: boolean; rel: string | null }[] }
/** GET files/tree with `dir`, "/" for the top. A folder that isn't there answers as an empty one. */
export interface FolderWire { dirs: string[]; leaves: string[]; dir: string; ignored: string[]; root: string }
/** GET files/tree?ignored=0: every file git doesn't ignore. */
export interface NamesWire { files: string[]; root: string }
/** GET files/grep. At most 200 hits, 20 for each file, and it doesn't say when it stopped there. */
export interface HitsWire { hits: { path: string; line: number; text: string }[] }
/**
 * GET files/read. A refusal is a 200 with `ok: false`. `path` is the file that was read: another
 * one than was asked for when that is a link. Bytes that aren't UTF-8 arrive as U+FFFD.
 */
export type ReadWire =
  | { ok: false; error: string }
  | { ok: true; path: string; content: string; binary: boolean; too_large: boolean; size: number; mime?: string; media?: string };

export const HITS_MAX = 200;
/** What files/grep looks at of a query. */
export const QUERY_MAX = 200;

/** The routes in here and the lowest level each needs: node_peer.py ALLOW, checked by contract/files. */
export const FILE_ROUTES: readonly { method: "GET"; path: string; level: Level }[] = [
  { method: "GET", path: "git/worktrees", level: "work" },
  { method: "GET", path: "files/tree", level: "work" },
  { method: "GET", path: "files/read", level: "work" },
  { method: "GET", path: "files/grep", level: "work" },
];
