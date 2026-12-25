/**
 * What a desktop sends and takes for terminals.
 *
 * Read from the source at 89bc66d1: bridge/terminals.py, term_stream.py, and _new_terminal in
 * bridge/dashboard/server.py. contract/terminals checks the names and numbers against that source.
 */
import type { Level } from "../node/index.ts";

/** One terminal of GET terminals. Only live ones are listed, and only those this phone may use. */
export interface TerminalWire {
  id: string;
  project: string;
  /** What it was asked for with. The folder may be on another branch by now. */
  branch: string;
  home: boolean;
  /** Where it was started. */
  cwd: string;
  cwd_rel: string;
  /** Where its shell is now, "~" for home. */
  where: string;
  /** What runs in it now, else its shell. Many are called "zsh". */
  title: string;
  shell: string;
  cols: number;
  rows: number;
  /** Seconds since the epoch. */
  created: number;
  alive: boolean;
  venv: string;
  /** Windows that show it now, on any machine. */
  attached: number;
  /** The device that opened it. Empty for this phone's own, and for the desktop's too. */
  by: string;
}
/** GET terminals. `v` is missing on a desktop from before the replay and home terminals. */
export interface TerminalsWire { terminals: TerminalWire[]; v?: number }
export const TERMINALS_V = 2;

/**
 * POST terminals. With `cwd_rel` the desktop takes that folder or answers 400. Without it, a branch
 * that has no worktree any more gets the project's MAIN checkout, with ok: so this app always
 * sends it. An empty one counts as none.
 */
export type CreateWire = { cols: number; rows: number } & ({ home: true } | { project: string; branch: string; cwd_rel: string });
/** Its answer. A refusal ("32 terminals are open…") is a 200 too. */
export type CreatedWire = { error: string } | { id: string; project: string; branch: string; home: boolean; cwd: string; cwd_rel: string; venv: string; shell: string };
/** POST terminals/<id>/close. False: no such terminal, or not this phone's. */
export type ClosedWire = { ok: true } | { ok: false; error: string };

/** GET git/worktrees?project=. `rel` null: outside every folder a device may work in. */
export interface CheckoutsWire { worktrees: { path: string; branch: string; detached: boolean; is_main: boolean; rel: string | null }[] }

/** The routes in here and the lowest level each needs: node_peer.py ALLOW. The stream needs work too. */
export const TERMINAL_ROUTES: readonly { method: "GET" | "POST"; path: string; level: Level }[] = [
  { method: "GET", path: "git/worktrees", level: "work" },
  { method: "GET", path: "terminals", level: "work" },
  { method: "POST", path: "terminals", level: "work" },
  { method: "POST", path: "terminals/<id>/close", level: "work" },
];

/** Close codes. The node port itself sends EXITED and GONE; the others are a hub's, for a browser. */
export const CLOSE = { exited: 4001, unreachable: 4002, refused: 4003, gone: 4004 } as const;
/** First byte of every message to the desktop. */
export const CHANNEL = { keys: 0x00, control: 0x01 } as const;
/** Output the desktop keeps for the next one to attach. */
export const REPLAY_BYTES = 256 * 1024;
export const MAX_TERMINALS = 32;
/** What the desktop clamps a size to. */
export const SIZE = { cols: [2, 1000], rows: [1, 500] } as const;
