/**
 * What a desktop sends on its Git and GitHub routes, read from 89bc66d1 (bridge/dashboard/server.py,
 * git.py, git_inspect.py, github.py, prstatus.py). contract/git/answers.json holds real ones.
 * Fields nothing here reads are left out.
 */
import type { Level } from "../node/index.ts";

/** GET git/worktrees. `rel`: its key for a device, null outside the folders devices may use. `head`: ten characters. */
export interface TreeWire { path: string; branch: string; head: string; detached: boolean; is_main: boolean; rel: string | null }

/** One row of GET git. `x` is the index against HEAD, `y` the folder against the index; "." unchanged, "?" new. */
export interface FileWire { path: string; status: string; add: number; del: number; x: string; y: string; old_path?: string; new_path?: string }
/** GET git. A state git couldn't read has the shape of a clean one, with `branch` "". */
export interface StatusWire {
  is_repo: boolean; branch: string; upstream: string; ahead: number; behind: number; dirty: number; files: FileWire[];
  /** When it last fetched, epoch seconds. */
  fetched_at?: number | null;
  /** Only without an upstream: commits on no remote. Null: there is no `origin`. */
  unpublished?: number | null;
}
export interface CommitWire { sha: string; subject: string; ts: number }
/** GET git/ledger. `ref` is what `base` was compared as: "origin/main", or the local branch. */
export interface LedgerWire { base: string; ref: string; ahead: number; behind: number; local: CommitWire[]; shipped: CommitWire[]; shipped_n: number; branches: string[] }
/** GET git/incoming. `clash`: null when nothing diverged, and when git couldn't try. */
export interface IncomingWire { commits: CommitWire[]; clash: string[] | null }
/** A row of GET git/log: every branch's commits, newest first. */
export interface GraphWire { sha: string; parents: string[]; author: string; ts: number; refs: string[]; subject: string }
/** GET git/show with `info`. */
export interface CommitInfoWire {
  ok: true; sha: string; parents: string[]; author: string; email: string; ts: number; committer: string; cts: number; refs: string[];
  subject: string; body: string; files: { name: string; mark: string; add: number; del: number; old_path?: string }[]; add: number; del: number;
}
/** A row of GET git/branchstatus. `name` "" on no branch. `clash` null: not tried. */
export interface BranchWire {
  name: string; at: number; subject: string; sha: string; target: string; ahead: number; behind: number; merged: boolean;
  clash: string[] | null; upstream: string; unpushed: number | null; worktree: string | null; main: boolean; dirty: number | null;
}
/** What every Git write answers with a 200, done or not. */
export interface DoneWire { ok: boolean; output: string; clash?: string[] }
/** GET git/inspect with `summary`: where a chat's shell really is. {} where there is no repository. */
export interface InspectWire { tree?: string; branch?: string; main?: boolean }
/** GET git/inspect with `receipt`. */
export interface ReceiptWire { kind: "commit" | "push"; count: number; sha?: string; ts: number }

export interface CheckWire { name: string; workflow: string; state: "pass" | "fail" | "run"; url: string; started: string; completed: string; cancelled?: boolean; log?: string }
export type PrStatus = "merged" | "closed" | "conflicts" | "failing" | "changes" | "running" | "ready" | "review";
/** GET github/pr/status, its `pr`. */
export interface PrWire {
  number: number; title: string; url: string; state: "OPEN" | "MERGED" | "CLOSED"; base: string; head: string; sha: string; draft: boolean;
  additions: number; deletions: number; conflicts: boolean; checks: CheckWire[]; passed: number; failed: number; running: number; total: number;
  decision: string; requested: string[]; reviews: { by: string; state: string; at: string }[];
  /** Only while changes are asked for. */
  review: { by: string; at: string; body: string; comments: { path: string; line: number | null; body: string }[] } | null;
  status: PrStatus;
}
export interface PrMadeWire extends DoneWire { url: string; number: number | null }
export interface IssuesWire {
  has_remote: boolean; slug: string | null; gh_ok: boolean; error: string; open_count: number; closed_count: number;
  issues: { number: number; title: string; url: string; updated: string; body: string; labels: { name: string; color: string }[] }[];
}
/** GET git-level: what the agent may do. It never holds a person's own commit or push. */
export type AgentLevel = "off" | "ask" | "commit" | "push";
export interface AgentLevelWire { level: AgentLevel; source: "chat" | "project" | "machine" | "default" }

/** The routes this client uses and the level each needs. GET git-level isn't in the desktop's `work` list, so it is `admin`. */
export const GIT_ROUTES: { method: "GET" | "POST"; path: string; level: Level }[] = [
  ...["git", "git/worktrees", "git/ledger", "git/incoming", "git/diff", "git/log", "git/show", "git/branchstatus", "git/inspect", "github/pr/status", "github/issues"].map((path) => ({ method: "GET" as const, path, level: "work" as const })),
  ...["git/op", "git/commit", "git/commit-message", "git/push", "git/fetch", "git/pull", "git/merge-upstream", "git/update-base", "git/undo-commit", "github/pr"].map((path) => ({ method: "POST" as const, path, level: "work" as const })),
  { method: "GET", path: "git-level", level: "admin" },
];
/** Whether a phone at this level can use Git there at all. For drawing: the desktop decides again on every request. */
export const canUseGit = (level: Level): boolean => level !== "run";
