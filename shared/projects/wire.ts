/**
 * What a desktop sends and takes on the routes behind projects, worktrees and workspaces.
 *
 * Read from the source at 89bc66d1 (bridge/dashboard/server.py, git.py, newproject.py,
 * workspaces.py) and held to the real handlers' answers by contract/projects. Only fields a
 * phone uses are named; every object can carry more. Nothing proposed is in here.
 */
import type { Chat, Level } from "../node/index.ts";

/** GET projects?dir=<key>. `dir` changes `rel` and `dirs` only; one that isn't there answers as "/". */
export interface ProjectsWire {
  rel: string;
  dirs: string[];
  projects: string[];
  names: Record<string, string>;
  hidden: string[];
  /** GitHub "owner/repo", for the projects that have one. */
  remotes: Record<string, string>;
  marks?: Record<string, { color?: string }>;
  /** The key of the folder that chats without code live in. */
  chats?: string;
  /** The projects folder on that machine. */
  base: string;
}

/** GET git/worktrees?project=. `rel` null: outside every folder that desktop lets a device work in. */
export interface WorktreesWire {
  worktrees: { path: string; branch: string; head: string; detached: boolean; is_main: boolean; rel: string | null }[];
  /** Branches whose commits the default branch already has. */
  merged: string[];
}
/** GET git/branches?project=. Local branches, the main checkout's first. */
export interface BranchesWire { branches: string[]; current: string; default: string }
/**
 * GET git?project=&branch=. Two traps, both a 200: with no worktree on `branch` it is the
 * main checkout's state, and when git failed it is `dirty: 0` with an empty `branch`.
 */
export interface StateWire { is_repo: boolean; branch: string; dirty: number; files: { path: string; status: string }[] }
/** POST git/worktree. `ok` with the path of a checkout that was there before, when one has that branch: the main one too. */
export interface WorktreeMadeWire { ok: boolean; output: string; path?: string; rel?: string; branch?: string }
/** A row of GET sessions and the answer of POST sessions, with where the chat works. */
export type PlacedChat = Chat & { cwd?: string | null; work_cwd?: string | null };

export interface Notice { kind: "outside" | "init" | (string & {}); text: string }
/** POST projects/create. `confirm`: nothing was done yet. */
export type CreatedWire = { project: { rel: string; name: string }; notes: string[] } | { confirm: Notice[]; path: string };

/** GET workspaces, and the answer of both POSTs (those leave `projects` out). */
export interface WorkspacesWire {
  workspaces: { id: string; name: string; image: string | null }[];
  /** Placed by hand: project key → workspace. Folder rules and Default place the rest. */
  assign: Record<string, string>;
  /** The one its next window opens on. A window that is open stays where it is. */
  last: string;
  /** The desktop's own answer, for projects that have chats. "hidden" lists nowhere. */
  projects?: Record<string, string>;
}

/** A project's own folder. The key of one outside the projects folder climbs out of it: "/../dotfiles". */
export const pathOf = (base: string, key: string): string =>
  key.split("/").reduce((at, s) => (s === ".." ? at.slice(0, at.lastIndexOf("/")) : s ? `${at}/${s}` : at), base);

/** The routes in here and the lowest level each needs: node_peer.py ALLOW, checked by contract/projects. */
export const PROJECT_ROUTES: readonly { method: "GET" | "POST"; path: string; level: Level }[] = [
  { method: "GET", path: "projects", level: "run" },
  { method: "POST", path: "sessions", level: "run" },
  { method: "GET", path: "sessions", level: "work" },
  { method: "GET", path: "git/worktrees", level: "work" },
  { method: "GET", path: "git/branches", level: "work" },
  { method: "GET", path: "git", level: "work" },
  { method: "POST", path: "git/worktree", level: "work" },
  { method: "POST", path: "projects/create", level: "work" },
  { method: "GET", path: "workspaces", level: "admin" },
  { method: "POST", path: "workspaces", level: "admin" },
  { method: "POST", path: "workspaces/prefs", level: "admin" },
];

/** What each control needs, for drawing. The desktop decides again on every request. */
export function projectRights(level: Level): { worktrees: boolean; createProject: boolean; workspaces: boolean } {
  const work = level !== "run";
  return { worktrees: work, createProject: work, workspaces: level === "admin" };
}
