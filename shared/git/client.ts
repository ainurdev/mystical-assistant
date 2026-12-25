/**
 * Git and pull requests of one desktop, over the same `NodeLink` as shared/node.
 *
 * Which folder an action touches is the danger here. The desktop's own way of naming one, a
 * project and a branch, falls back to the project's main checkout when that branch has no
 * worktree any more, and says ok (server.py _worktree_cwd). So nothing here names a branch to
 * mean a folder. A `Place` carries its folder's own key, and that key goes out as `project`: the
 * desktop then works in exactly that folder, or answers that it isn't there.
 *
 * The folder is all a desktop at 89bc66d1 holds a write to. Not the branch, the commit, or what is
 * staged by then: contract/git/effects.json has what comes of that. So the ordinary write routes
 * aren't in here at all. Every write goes over the checked one of proposed.ts, which no desktop has
 * yet, and without it `review` answers `unbound` and nothing leaves the phone.
 *
 * A write takes two calls. `review` checks it against the state the person has on screen and
 * sends no write; `act` takes that review once, looks again so that a change is told early, notes
 * the write (memory.ts), and sends it with the mark of what was seen. The desktop decides. There
 * is no way to send one without the other, and nothing is sent twice. After a lost answer the
 * folder takes no further write until `settle` has looked, in the next run of the app too. "git
 * timed out" is a lost answer as well, whatever its status.
 *
 * Left: reading, asking the remote what is new, and a drafted message.
 */
import { problemOf, type ErrorBody, type Method, type NodeLink, type Problem, type RefusalWhy } from "../node/index.ts";
import { isDiffOf, partOf } from "./diff.ts";
import { createGitMemory, type GitMemory, type OpenWrite } from "./memory.ts";
import type { CheckedDone, CheckedMark, CheckedWrite, ProposedChecked } from "./proposed.ts";
import type { AgentLevelWire, BranchWire, CommitInfoWire, DoneWire, FileWire, GraphWire, IncomingWire, InspectWire, IssuesWire, LedgerWire, PrWire, ReceiptWire, StatusWire, TreeWire } from "./wire.ts";

// ── What a screen gets ───────────────────────────────────────────────────────

/** One working copy, on one desktop, of one project. */
export interface Place {
  nodeId: string;
  /** The project's key, as the sidebar and shared/projects have it. */
  project: string;
  path: string;
  /** This folder's own key there. What every request names. */
  key: string;
  /** Null: on no branch. */
  branch: string | null;
  /** The first ten characters of its newest commit. */
  head: string;
  main: boolean;
}

export type GitProblem =
  | Problem
  /** That desktop doesn't have this route. */
  | { kind: "unavailable"; message: string }
  /** Someone switched it off there. */
  | { kind: "off"; message: string }
  /** No git repository, or git couldn't read one. */
  | { kind: "norepo"; message: string }
  /** What was on screen isn't what is there now. Nothing was sent. `now`: the same folder, on what it is on now. */
  | { kind: "stale"; message: string; now?: Place }
  /** Not offered as things stand. Nothing was sent. */
  | { kind: "held"; message: string; files?: string[] }
  /** That desktop can't hold this write to what was looked at. Nothing was sent, and nothing else will be tried. */
  | { kind: "unbound"; message: string; doing: Doing["do"] }
  /** The desktop tried a merge without starting it. Nothing changed. */
  | { kind: "clash"; message: string; files: string[] }
  /** Git or GitHub said no, in its words. Part of it may have been done: read again. */
  | { kind: "declined"; message: string };
export type GitResult<T> = { ok: true; value: T } | { ok: false; problem: GitProblem };

/** One changed file, or one move. */
export interface FileRow {
  path: string;
  /** M, A, D, R, U, or "?" for a new file. */
  status: string;
  add: number; del: number;
  /** It has a part the next commit takes. */
  staged: boolean;
  /** It has a part the next commit leaves out. Both: partly staged. */
  unstaged: boolean;
  isNew: boolean;
  conflict: boolean;
  /** A folder with a repository of its own. */
  nested: boolean;
  /** Where a moved file was. */
  from?: string;
  /** As the desktop sent it: what a change is compared with. */
  wire: FileWire;
}
export const partly = (f: FileRow): boolean => f.staged && f.unstaged;

export interface GitState {
  place: Place;
  /** The desktop's own mark of all this, for a checked write. Null: that desktop has none. */
  mark: string | null;
  files: FileRow[];
  upstream: string;
  ahead: number; behind: number;
  /** Without an upstream: commits on no remote, or null without an `origin`. */
  unpublished: number | null;
  /** When that desktop last asked its remote, epoch seconds. Ahead and behind are as old as this. */
  fetchedAt: number | null;
  /** Null on a desktop that can't say. */
  ledger: LedgerWire | null;
  incoming: IncomingWire | null;
  /** Every path git listed, both ends of a move too. */
  paths: string[];
}

export type Doing =
  | { do: "stage" | "unstage"; files: FileRow[] }
  /** One file, or one move. Can't be undone. */
  | { do: "discard"; file: FileRow }
  /** "staged": the staged parts and nothing else. "all": every file listed, only while nothing is staged. */
  | { do: "commit"; what: "staged" | "all"; message: string }
  /** A model writes a message from the files' diff. Sends code to a provider. */
  | { do: "draft" }
  | { do: "push" }
  /** Fast-forward only. */
  | { do: "pull" }
  /** The upstream merged in, when both sides moved. */
  | { do: "merge" }
  /** The base branch merged in. */
  | { do: "update" }
  | { do: "undo" }
  /** Pushes the branch, then opens the pull request. */
  | { do: "pr"; title: string; body: string };

/** What would happen, checked against one state. `act` takes it once. */
export interface Review {
  readonly place: Place;
  readonly doing: Doing;
  readonly state: GitState;
  /** The paths that go out, where paths do. */
  readonly paths: string[];
  /** discard: the patch that would be lost. draft: the text as it would go out now. */
  readonly diff?: string;
  /** undo: the commit that would be taken back. */
  readonly commit?: CommitInfoWire;
}
/** `said`: git's own words. `message`: the drafted one. `pr`: what GitHub made. */
export interface Done { said: string; message?: string; pr?: { url: string; number: number | null } }
/** After a lost answer. "not_seen" isn't "failed": it may still be running there. */
export interface Settled { outcome: "done" | "not_seen" | "unknown"; write: OpenWrite; state: GitState }

export interface HistoryRow extends GraphWire { /** Reached from this checkout's newest commit. */ here: boolean }
export interface PullRequest { pr: PrWire | null; /** When the desktop asked GitHub, epoch seconds. */ checked: number }

export interface GitClient {
  readonly nodeId: string;
  readonly memory: GitMemory;
  /** Whether writes were handed in at all (proposed.ts). False in the app: no desktop has them. */
  readonly writes: boolean;
  /** Every checkout of a project that this phone may work in. */
  places(project: string): Promise<GitResult<Place[]>>;
  /**
   * The checkout a chat works in, or a stated folder is. The desktop's own word where this phone
   * may ask for it, else `folder` (see `folderOf`), and only when that is exactly a checkout.
   * Never the main one instead.
   */
  locate(at: { project: string; chatId?: string; folder: string | null }): Promise<GitResult<Place>>;
  read(place: Place): Promise<GitResult<GitState>>;
  /** One file against the last commit. The desktop doesn't tell its staged part from the rest: see `partly`. */
  diff(place: Place, file: FileRow): Promise<GitResult<string>>;
  history(place: Place, limit?: number): Promise<GitResult<HistoryRow[]>>;
  commit(place: Place, sha: string): Promise<GitResult<CommitInfoWire>>;
  commitDiff(place: Place, sha: string, path: string): Promise<GitResult<string>>;
  branches(project: string): Promise<GitResult<{ base: string; branches: BranchWire[] }>>;
  /** What the agent did last in this chat, as far as git's own output proves it. Null: nothing proven. */
  receipt(chatId: string): Promise<GitResult<ReceiptWire | null>>;
  /** What the agent may do there. Needs admin. */
  agentLevel(at: { project: string; chatId?: string }): Promise<GitResult<AgentLevelWire>>;
  /** Asks GitHub, with that desktop's login. It may also send the desktop's own notice about red checks. Only on a person's press. */
  pullRequest(place: Place): Promise<GitResult<PullRequest>>;
  /** Asks GitHub. Only on a person's press. */
  issues(project: string): Promise<GitResult<IssuesWire>>;
  /** Asks the remote what is new. Changes no file and no branch. Only on a person's press. */
  /** Noted like a write: without an answer it isn't asked again here until `settle` has looked. `seen`: the `fetchedAt` on screen. */
  fetch(place: Place, seen: number | null): Promise<GitResult<Done>>;

  /** Whether this can be done to what is on screen, and all a person should see first. Sends no write. */
  review(state: GitState, doing: Doing): Promise<GitResult<Review>>;
  /** Looks again, then sends it, once. "uncertain": call `settle` before anything else. */
  act(review: Review, sure: { confirmed: true }): Promise<GitResult<Done>>;
  /** The write in this folder whose answer was lost, until `settle` has looked. Over a restart too, once anything was read. */
  open(place: Place): OpenWrite | null;
  /** Looks what became of it. Only reads. */
  settle(place: Place): Promise<GitResult<Settled>>;
}

export const PATHS_MAX = 500, MESSAGE_MAX = 2000, TITLE_MAX = 256, BODY_MAX = 65536;

/** The folder a chat's row says it works in. Null when it isn't known, or is on another machine. */
export function folderOf(chat: { cwd?: string | null; work_cwd?: string | null; node?: string | null; mirror?: unknown; origin?: string | null; missing?: boolean }): string | null {
  if (chat.node || chat.mirror || (chat.origin ?? "").startsWith("mirror:") || chat.missing) return null;
  return chat.work_cwd || chat.cwd || null;
}

// ── The client ───────────────────────────────────────────────────────────────

type Body = Record<string, unknown>;
/** Git reads these as a pattern, and the desktop doesn't say otherwise: "[id].ts" is also "i.ts". */
const isPattern = (path: string): boolean => /[*?[\\]/.test(path) || path.startsWith(":");
/** What the desktop cuts a draft's text at, and how many files are looked at for it. */
const DRAFT_CHARS = 8000, DRAFT_FILES = 40;
const isObject = (x: unknown): x is Body => typeof x === "object" && x !== null && !Array.isArray(x);
const yes = <T>(value: T): { ok: true; value: T } => ({ ok: true, value });
const no = (problem: GitProblem): { ok: false; problem: GitProblem } => ({ ok: false, problem });
const held = (message: string, files?: string[]) => no({ kind: "held", message, ...(files ? { files } : {}) });
const stale = (message: string, now?: Place) => no({ kind: "stale", message, ...(now ? { now } : {}) });
const isSha = (s: string): boolean => /^[0-9a-f]{7,40}$/.test(s);
const sameCommit = (a: string, b: string): boolean => a.length >= 7 && b.length >= 7 && (a.startsWith(b) || b.startsWith(a));
/** As git's %s has it: the first paragraph on one line. */
const subjectOf = (message: string): string => message.trim().split(/\n\s*\n/)[0]!.split("\n").map((l) => l.trim()).join(" ");
/** The desktop stopped waiting for git or gh and killed it. What was done by then, nobody knows. */
const lost = (output: string): boolean => /\btimed out\s*$/.test(output);

/** As shared/node/client.ts reads a refusal, with the words these routes use. */
function refusal(status: number, body: unknown, write: boolean): GitProblem {
  const b = (isObject(body) ? body : {}) as ErrorBody, message = b.error || `HTTP ${status}`;
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? ("signature" satisfies RefusalWhy), message };
  if (status === 403) return message.includes("switched off") ? { kind: "off", message } : { kind: "access", message };
  if (status === 404) return message === "not found" ? { kind: "unavailable", message: "this desktop doesn't have that" } : { kind: "not_found", message };
  if (status === 409) return { kind: "conflict", message };
  if (status === 400 && message.startsWith("invalid project")) return { kind: "stale", message: "That folder isn't there any more." };
  if (status === 502 && message === "could not generate message") return { kind: "declined", message };
  if (status >= 400 && status < 500) return { kind: "invalid", message };
  return { kind: write ? "uncertain" : "desktop", message };
}

/** Rows as a person counts them: a move nobody staged is one, though git lists its two ends. */
function rowsOf(files: FileWire[]): FileRow[] {
  const at = new Map(files.map((f) => [f.path, f]));
  return files.filter((f) => !(f.new_path && f.x === "." && at.get(f.new_path)?.old_path === f.path)).map((f) => {
    const isNew = f.x === "?", conflict = f.status === "U";
    return { path: f.path, status: f.status, add: f.add, del: f.del, isNew, conflict, nested: f.path.endsWith("/"),
      staged: !isNew && !conflict && f.x !== ".", unstaged: isNew || f.y !== ".", ...(f.old_path ? { from: f.old_path } : {}), wire: f };
  });
}
/** Both ends of a move where both are part of it, or half of it stays behind (dashboard lib/gitmoves.ts). */
function pathsFor(f: FileRow, op: "stage" | "unstage" | "discard"): string[] {
  const loose = f.wire.y === "?" || f.wire.y === "R";
  return f.from && (op === "unstage" ? f.wire.x === "R" : loose) ? [f.from, f.path] : [f.path];
}
const rowMark = (f: FileRow) => [f.wire.path, f.wire.x, f.wire.y, f.wire.add, f.wire.del, f.from ?? ""];
/** What a drafted message or a commit is about: the staged files, or all while none is. */
export const inNextCommit = (s: GitState): FileRow[] => { const some = s.files.filter((f) => f.staged); return some.length ? some : s.files; };

/** Everything a write depends on. Another value a moment later, and it isn't what the person agreed to. */
function mark(s: GitState, d: Doing): string {
  const { place: p } = s, base = [p.path, p.branch, p.head, d.do === "draft" ? "" : s.mark], remote = [s.upstream, s.ahead, s.behind, s.unpublished];
  const rows = (names: string[]) => names.map((n) => { const f = s.files.find((x) => x.path === n); return f ? rowMark(f) : n; });
  switch (d.do) {
    case "stage": case "unstage": return JSON.stringify([base, rows(d.files.map((f) => f.path))]);
    case "discard": return JSON.stringify([base, rows([d.file.path])]);
    case "commit": return JSON.stringify([base, s.files.some((f) => f.staged), (d.what === "all" ? s.files : s.files.filter((f) => f.staged)).map(rowMark), s.files.some((f) => f.conflict)]);
    case "draft": return JSON.stringify([base, inNextCommit(s).map(rowMark)]);
    case "push": case "undo": return JSON.stringify([base, remote]);
    case "pull": case "merge": return JSON.stringify([base, remote, s.incoming?.commits.map((c) => c.sha), s.incoming?.clash]);
    case "update": return JSON.stringify([base, remote, s.ledger?.ref, s.ledger?.behind]);
    case "pr": return JSON.stringify([base, remote, s.ledger?.ref, s.ledger?.ahead]);
  }
}

/** Why this isn't offered on this state, or null. */
function against(s: GitState, d: Doing): GitProblem | null {
  const why = (message: string, files?: string[]): GitProblem => ({ kind: "held", message, ...(files ? { files } : {}) });
  const { branch } = s.place, isDraft = d.do === "draft";
  if (d.do === "stage" || d.do === "unstage" || d.do === "discard") {
    const files = d.do === "discard" ? [d.file] : d.files;
    if (!files.length) return why("Pick a file first.");
    if (files.some((f) => !s.files.includes(f))) return { kind: "stale", message: "Those files were read earlier. Look again first." };
    const clash = files.filter((f) => f.conflict), inner = files.filter((f) => f.nested);
    if (clash.length) return why("A merge left a conflict there. Settle it on the desktop, or ask the agent.", clash.map((f) => f.path));
    if (inner.length) return why("That folder has a repository of its own. Handle it on the desktop.", inner.map((f) => f.path));
    if (files.some((f) => (d.do === "unstage" ? !f.staged : !f.unstaged))) return why(d.do === "unstage" ? "That isn't staged." : "That has no unstaged change.");
    if (files.flatMap((f) => pathsFor(f, d.do)).length > PATHS_MAX) return why(`The desktop takes ${PATHS_MAX} paths at a time and drops the rest. Pick fewer.`);
    return null;
  }
  if (d.do === "commit" || isDraft) {
    const staged = s.files.some((f) => f.staged), all = isDraft ? !staged : d.what === "all";
    if (!s.files.length) return why("There is nothing to commit.");
    if (!isDraft) {
      if (!branch) return why("This checkout is on no branch, so a commit could get lost. Switch to a branch on the desktop.");
      const clash = s.files.filter((f) => f.conflict);
      if (clash.length) return why("A merge left conflicts here. Settle them on the desktop, or ask the agent.", clash.map((f) => f.path));
      if (all && staged) return why("Some files are staged. Commit those, or unstage them first.");
      if (!all && !staged) return why("Nothing is staged.");
      if (!d.message.trim()) return why("Write a commit message.");
      if (d.message.trim().length > MESSAGE_MAX) return why(`The desktop cuts a message at ${MESSAGE_MAX} characters. Make it shorter.`);
    }
    if (isDraft) {
      const odd = inNextCommit(s).filter((f) => isPattern(f.path) || (f.from && isPattern(f.from)));
      if (odd.length) return why("Git takes these names for patterns, so other files could be sent along. Write the message yourself.", odd.map((f) => f.path));
    }
    if (all) {
      const inner = s.files.filter((f) => f.nested);
      if (inner.length) return why("A folder here has a repository of its own. Stage the files you want instead.", inner.map((f) => f.path));
      if (s.paths.length > PATHS_MAX) return why(`${s.paths.length} files changed, and the desktop takes ${PATHS_MAX} at a time. Stage the ones you want, or commit on the desktop.`);
    }
    return null;
  }
  if (!branch) return why("This checkout is on no branch.");
  const { ledger, incoming } = s;
  switch (d.do) {
    case "push":
      if (!s.upstream && s.unpublished === null) return why("This repository has no remote called origin.");
      if (s.behind) return why(`${s.upstream} has ${s.behind} that this checkout doesn't. Bring those in first.`);
      return s.upstream && !s.ahead ? why("Everything is pushed.") : null;
    case "pull":
      if (!s.behind) return why("Nothing new was seen on the remote.");
      return s.ahead ? why("Both sides have new commits. Merge them instead.") : null;
    case "merge":
      if (!s.behind || !s.ahead) return why("There is nothing to merge.");
      if (!incoming || !incoming.clash) return why("The desktop couldn't test this merge, so it isn't offered here.");
      return incoming.clash.length ? { kind: "clash", message: "These files would clash. Nothing was changed.", files: incoming.clash } : null;
    case "update":
      return !ledger?.ref || !ledger.behind ? why("The base branch has nothing new.") : null;
    case "undo":
      if (!s.upstream && s.unpublished === null) return why("Without a remote called origin, this phone can't tell whether that commit was sent anywhere.");
      return !(s.upstream ? s.ahead : s.unpublished) ? why("The newest commit is on a remote already, so it stays.") : null;
    case "pr":
      if (!ledger?.ref) return why("As far as the desktop knows, this branch goes into no other one. Its target is set there.");
      if (!ledger.ref.startsWith("origin/")) return why(`${ledger.base} isn't on origin, so a pull request can't go into it.`);
      if (!ledger.ahead) return why(`Everything here is in ${ledger.base} already.`);
      if (s.behind) return why(`${s.upstream} has ${s.behind} that this checkout doesn't. Bring those in first.`);
      if (!d.title.trim()) return why("Give the pull request a title.");
      if (d.title.trim().length > TITLE_MAX) return why(`Use at most ${TITLE_MAX} characters for the title.`);
      return d.body.length > BODY_MAX ? why("That description is too long.") : null;
  }
}

/**
 * `memory`: one for the app, shared by the clients of all desktops, over its storage.
 * `proposed`: see proposed.ts. Leave it out in the app.
 */
export function createGitClient(link: NodeLink, nodeId: string, { memory = createGitMemory(), proposed }: { memory?: GitMemory; proposed?: ProposedChecked } = {}): GitClient {
  /** Reviews `act` may still take. */
  const fresh = new WeakSet<Review>();
  let sent = 0;

  async function ask<T>(method: Method, sub: string, query: Record<string, string>, check: (b: Body) => boolean, body?: unknown): Promise<GitResult<T>> {
    const write = method === "POST";
    let path = `/node/api/${sub}`, got;
    try {
      const q = Object.entries(query).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
      if (q) path += `?${q}`;
    } catch {
      return no({ kind: "invalid", message: "That name can't be sent." });      // half an emoji: a file name that isn't text
    }
    try {
      got = await link.request({ nodeId, method, path, ...(body === undefined ? {} : { body }) });
    } catch (e) {
      return no(problemOf(e, write));
    }
    if (got.status !== 200) {
      const p = refusal(got.status, got.body, write);
      // Seeing the agent's level is admin's, so a no there says nothing about the rest.
      if ((p.kind === "access" && sub !== "git-level") || (p.kind === "refused" && p.why === "unpaired")) memory.dropAccess(nodeId);
      return no(p);
    }
    if (!isObject(got.body) || !check(got.body)) return no({ kind: write ? "uncertain" : "desktop", message: "an answer this app can't read" });
    return yes(got.body as T);
  }
  const get = <T>(sub: string, query: Record<string, string>, check: (b: Body) => boolean) => ask<T>("GET", sub, query, check);
  const mine = (p: Place): GitProblem | null => (p.nodeId === nodeId ? null : { kind: "invalid", message: "That checkout is on another desktop." });

  async function places(project: string): Promise<GitResult<Place[]>> {
    const got = await get<{ worktrees: TreeWire[] }>("git/worktrees", { project }, (b) => Array.isArray(b.worktrees));
    if (!got.ok) return got;
    // Git failing there is an empty list as well.
    if (!got.value.worktrees.length) return no({ kind: "norepo", message: "No git repository was found in this project." });
    return yes(got.value.worktrees.filter((w) => w.rel !== null).map((w) => ({ nodeId, project, path: w.path, key: w.rel!, branch: w.detached || !w.branch ? null : w.branch, head: w.head, main: w.is_main })));
  }

  /** This folder as it is now, or why it isn't the one that was seen. */
  async function again(p: Place): Promise<GitResult<Place>> {
    const off = mine(p);
    if (off) return no(off);
    const all = await places(p.project);
    if (!all.ok) return all;
    const now = all.value.find((x) => x.path === p.path && x.key === p.key);
    if (!now) return stale("That checkout isn't there any more. Nothing else was opened in its place.");
    return now.branch === p.branch ? yes(now) : stale(`This folder is on ${now.branch ?? "no branch"} now, not on ${p.branch ?? "no branch"}.`, now);
  }

  async function read(p: Place): Promise<GitResult<GitState>> {
    const q = { project: p.key };
    // Before all else: what is read after it is as new or newer, so a change in between makes the write fail, never pass.
    let mark: string | null = null;
    if (proposed) {
      const got = await get<CheckedMark>(proposed.route, q, (b) => typeof b.mark === "string" && !!b.mark && typeof b.branch === "string" && typeof b.head === "string");
      if (got.ok) mark = got.value.mark;
      else if (got.problem.kind !== "unavailable" && got.problem.kind !== "stale") return got;      // gone: `again` says it better
    }
    await memory.ready();
    const [here, status, book] = await Promise.all([
      again(p),
      get<StatusWire>("git", q, (b) => typeof b.branch === "string" && Array.isArray(b.files) && typeof b.ahead === "number" && typeof b.behind === "number"),
      get<LedgerWire>("git/ledger", q, (b) => typeof b.ref === "string" && Array.isArray(b.local) && Array.isArray(b.shipped)),
    ]);
    if (!here.ok) return here;
    if (!status.ok) return status;
    if (!book.ok && book.problem.kind !== "unavailable") return book;
    const s = status.value;
    if (!s.is_repo) return no({ kind: "norepo", message: "Git doesn't know this folder." });
    // A state git couldn't read names no branch and looks clean.
    if (s.branch !== (here.value.branch ?? "(detached)")) return s.branch ? stale(`This folder is on ${s.branch} now. Look again.`) : no({ kind: "desktop", message: "git couldn't read this checkout" });
    let incoming: IncomingWire | null = null;
    if (s.behind) {
      const got = await get<IncomingWire>("git/incoming", q, (b) => Array.isArray(b.commits));
      if (got.ok) incoming = got.value;
      else if (got.problem.kind !== "unavailable") return got;
    }
    return yes({ place: here.value, mark, files: rowsOf(s.files), upstream: s.upstream, ahead: s.ahead, behind: s.behind, unpublished: s.unpublished ?? null,
      fetchedAt: s.fetched_at ?? null, ledger: book.ok ? book.value : null, incoming, paths: [...new Set(s.files.flatMap((f) => (f.old_path ? [f.path, f.old_path] : [f.path])))] });
  }

  const diffAt = async (p: Place, sub: string, query: Record<string, string>): Promise<GitResult<string>> => {
    const got = await get<{ diff: string }>(sub, { project: p.key, ...query }, (b) => typeof b.diff === "string");
    return got.ok ? yes(got.value.diff) : got;
  };
  const info = (p: Place, sha: string) => get<CommitInfoWire>("git/show", { project: p.key, sha, info: "1" }, (b) => b.ok === true && typeof b.sha === "string" && Array.isArray(b.parents) && Array.isArray(b.files));

  async function pullRequest(p: Place): Promise<GitResult<PullRequest>> {
    const off = mine(p);
    if (off) return no(off);
    if (!p.branch) return held("This checkout is on no branch, so it has no pull request.");
    // By the project's key: the desktop's cache and its own notices go by project and branch, and this route opens no folder.
    const got = await get<PullRequest>("github/pr/status", { project: p.project, branch: p.branch, force: "1" }, (b) => b.pr === null || (isObject(b.pr) && typeof b.pr.number === "number" && Array.isArray(b.pr.checks)));
    if (!got.ok) return got;
    const { pr, checked } = got.value;
    return pr && pr.head !== p.branch ? no({ kind: "desktop", message: "GitHub answered about another branch" }) : yes({ pr, checked });
  }

  /** What a review needs beyond the state, read for `review` and again for `act`. */
  async function closer(s: GitState, d: Doing): Promise<GitResult<{ diff?: string; commit?: CommitInfoWire }>> {
    if (d.do === "draft") {
      // The desktop puts these together the same way. A link would send the file behind it.
      let text = "", looked = 0;
      for (const f of inNextCommit(s)) {
        if (text.length >= DRAFT_CHARS) break;
        if (++looked > DRAFT_FILES) return held("Too many files to look through before they are sent. Stage fewer, or write the message yourself.");
        const got = await diffAt(s.place, "git/diff", { path: f.path });
        if (!got.ok) return got;
        if (got.value && !isDiffOf(got.value, f.path)) return held("The desktop would send another file along with this one. It may be a link. Write the message yourself.", [f.path]);
        text += got.value;
      }
      return text.trim() ? yes({ diff: text.slice(0, DRAFT_CHARS) }) : held("There is no text in these changes to describe.");
    }
    if (d.do === "discard") {
      const got = await diffAt(s.place, "git/diff", { path: d.file.path });
      if (!got.ok) return got;
      return isDiffOf(got.value, d.file.path) ? yes({ diff: got.value })
        : held("The desktop didn't show the change in exactly this file. It may be a link to another one, so it isn't thrown away from here.");
    }
    if (d.do === "undo") {
      const got = await info(s.place, s.place.head);
      if (!got.ok) return got;
      const c = got.value, local = new Set([s.place.branch, ...(s.ledger?.branches ?? [])]);
      if (!sameCommit(c.sha, s.place.head)) return stale("There is a newer commit now. Look again.");
      if (c.parents.length !== 1) return held("Only a plain commit can be taken back, not a merge or the first one.");
      // The desktop compares with the upstream only. A commit sent to another branch there still carries its name.
      const there = c.refs.map((r) => r.replace(/^HEAD -> /, "")).find((r) => r !== "HEAD" && !r.startsWith("tag: ") && !local.has(r));
      return there ? held(`That commit is on ${there} already, so it stays.`) : yes({ commit: c });
    }
    if (d.do === "pr") {
      const got = await pullRequest(s.place);
      if (!got.ok) return got;
      if (got.value.pr?.state === "OPEN") return held(`Pull request #${got.value.pr.number} is open for this branch already.`);
    }
    return yes({});
  }

  const failed = (output: string): GitProblem => (lost(output) ? { kind: "uncertain", message: output } : { kind: "declined", message: output });

  /** A message to look at. Nothing is written there, so there is nothing to note or to settle. */
  async function draft(r: Review): Promise<GitResult<Done>> {
    const got = await ask<{ message: string }>("POST", "git/commit-message", {}, (b) => typeof b.message === "string", { project: r.place.key, paths: r.paths });
    return got.ok ? yes({ said: "", message: got.value.message }) : got;
  }
  const newId = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${++sent}`;
  const notable = async (): Promise<GitProblem | null> => (await memory.ready() ? null : { kind: "held", message: "This phone can't read its notes about earlier steps, so it sends none." });
  const busy = (p: Place): GitProblem | null => (memory.taken(p) ? { kind: "held", message: memory.open(p) ? "An earlier step here got no answer. Look what became of it first." : "Another step is still running in this checkout." } : null);
  const unnoted = (p: Place) => held(memory.taken(p) ? "Another step is still open in this checkout." : "This phone can't note down what it sends, so after a lost answer it couldn't tell. Nothing was sent.");
  async function checked(r: Review, route: string): Promise<GitResult<Done>> {
    const { doing: d, place: p, state: s } = r, id = newId();
    if (d.do === "draft") return no({ kind: "invalid", message: "A draft isn't a write." });
    const body: CheckedWrite = { id, mark: s.mark!, project: p.key, path: p.path, branch: p.branch ?? "", head: p.head, do: d.do,
      ...(r.paths.length ? { paths: r.paths } : {}), ...(d.do === "commit" ? { what: d.what, message: d.message.trim() } : {}),
      ...(d.do === "update" || d.do === "pr" ? { base: s.ledger!.base } : {}), ...(d.do === "pr" ? { title: d.title.trim(), body: d.body } : {}) };
    const w: OpenWrite = { id, place: p, do: d.do, at: Date.now(), paths: d.do === "stage" || d.do === "unstage" || d.do === "discard" ? r.paths : [],
      ...(d.do === "commit" ? { subject: subjectOf(d.message) } : {}), ...(d.do === "undo" ? { parent: r.commit!.parents[0]! } : {}) };
    if (!(await memory.note(w))) return unnoted(p);
    const got = await ask<CheckedDone>("POST", route, {}, (b) => b.checked === true && b.id === id && typeof b.ok === "boolean" && typeof b.output === "string", body);
    if (!got.ok) {
      if (got.problem.kind === "uncertain") memory.lose(w); else memory.strike(w);
      return got.problem.kind === "conflict" ? stale("Something changed there since you looked, and the desktop did nothing. Look again first.") : got;
    }
    const { ok, output, clash, url, number } = got.value;
    if (!ok && lost(output)) { memory.lose(w); return no(failed(output)); }
    memory.strike(w);
    if (ok) return yes({ said: output, ...(d.do === "pr" ? { pr: { url: url ?? "", number: number ?? null } } : {}) });
    return no(clash?.length ? { kind: "clash", message: "These files would clash. Nothing was changed.", files: clash } : failed(output));
  }
  const pathsOf = (s: GitState, d: Doing): string[] =>
    d.do === "stage" || d.do === "unstage" ? [...new Set(d.files.flatMap((f) => pathsFor(f, d.do)))]
      : d.do === "discard" ? pathsFor(d.file, "discard")
        : d.do === "commit" ? (d.what === "all" ? s.paths : s.files.filter((f) => f.staged).map((f) => f.path))
          : d.do === "draft" ? inNextCommit(s).map((f) => f.path) : [];

  return {
    nodeId, places, read, pullRequest, memory, writes: !!proposed,
    async locate({ project, chatId, folder }) {
      const all = await places(project);
      if (!all.ok) return all;
      if (chatId) {
        const got = await get<InspectWire>("git/inspect", { session: chatId, summary: "1" }, (b) => b.tree === undefined || typeof b.tree === "string");
        if (got.ok) {
          if (got.value.tree === undefined) return no({ kind: "norepo", message: "This chat works in a folder with no git repository." });
          const at = all.value.find((p) => p.key === got.value.tree);
          return at ? yes(at) : stale("This chat works in a checkout of another project.");
        }
        // It knows the chat, and its folder is gone or on another machine. What the row says is no better.
        if (got.problem.kind === "conflict") return stale(got.problem.message);
        // Below admin it answers only for chats this phone made.
        if (got.problem.kind !== "not_found" && got.problem.kind !== "unavailable") return got;
      }
      if (folder === null) return stale("The desktop didn't say which folder this chat works in.");
      const at = all.value.find((p) => p.path === folder);
      return at ? yes(at) : stale(`${folder} isn't a checkout of this project now. Nothing else was opened in its place.`);
    },
    async diff(place, file) {
      const off = mine(place);
      if (off) return no(off);
      const got = await diffAt(place, "git/diff", { path: file.path });
      return got.ok ? yes(partOf(got.value, file.path)) : got;
    },
    async history(place, limit = 60) {
      const off = mine(place);
      if (off) return no(off);
      const got = await get<{ commits: GraphWire[] }>("git/log", { project: place.key, limit: String(limit) }, (b) => Array.isArray(b.commits));
      if (!got.ok) return got;
      const here = new Set<string>();
      // Newest first, so a commit's children come before it.
      for (const c of got.value.commits) if (sameCommit(c.sha, place.head) || here.has(c.sha)) { here.add(c.sha); for (const p of c.parents) here.add(p); }
      return yes(got.value.commits.map((c) => ({ ...c, here: here.has(c.sha) })));
    },
    async commit(place, sha) {
      const off = mine(place);
      return off ? no(off) : isSha(sha) ? info(place, sha) : no({ kind: "invalid", message: "That isn't a commit." });
    },
    async commitDiff(place, sha, path) {
      const off = mine(place);
      return off ? no(off) : isSha(sha) ? diffAt(place, "git/show", { sha, path }) : no({ kind: "invalid", message: "That isn't a commit." });
    },
    branches: (project) => get("git/branchstatus", { project }, (b) => Array.isArray(b.branches) && typeof b.base === "string"),
    async receipt(chatId) {
      const got = await get<{ receipt: ReceiptWire | null }>("git/inspect", { session: chatId, receipt: "1" }, (b) => b.receipt === null || isObject(b.receipt));
      return got.ok ? yes(got.value.receipt) : got;
    },
    agentLevel: ({ project, chatId }) => get("git-level", { project, ...(chatId ? { session: chatId } : {}) }, (b) => ["off", "ask", "commit", "push"].includes(b.level as string)),
    issues: (project) => get("github/issues", { project }, (b) => Array.isArray(b.issues) && typeof b.has_remote === "boolean"),
    async fetch(place, seen) {
      const off = mine(place) ?? (await notable()) ?? busy(place);
      if (off) return no(off);
      const w: OpenWrite = { id: newId(), place, do: "fetch", at: Date.now(), paths: [], fetched: seen };
      if (!(await memory.note(w))) return unnoted(place);
      const got = await ask<DoneWire>("POST", "git/fetch", {}, (b) => typeof b.ok === "boolean" && typeof b.output === "string", { project: place.key });
      const r: GitResult<Done> = !got.ok ? got : got.value.ok ? yes({ said: got.value.output }) : no(failed(got.value.output));
      if (!r.ok && r.problem.kind === "uncertain") memory.lose(w); else memory.strike(w);
      return r;
    },

    async review(state, doing) {
      const p = state.place, write = doing.do !== "draft";
      const off = mine(p) ?? (write && state.mark === null ? { kind: "unbound" as const, doing: doing.do, message: "This desktop can't hold a change to what you looked at." } : null)
        ?? (write ? (await notable()) ?? busy(p) : null)
        ?? against(state, doing);
      if (off) return no(off);
      const more = await closer(state, doing);
      if (!more.ok) return more;
      const r: Review = { place: state.place, doing, state, paths: pathsOf(state, doing), ...more.value };
      fresh.add(r);
      return yes(r);
    },
    async act(review, sure) {
      const { place, doing, state } = review;
      if (sure?.confirmed !== true) return no({ kind: "invalid", message: "This needs a person's yes." });
      if (!fresh.delete(review)) return stale("That was sent or looked at before. Look again first.");
      const now = await read(place);
      if (!now.ok) return now;
      if (mark(now.value, doing) !== mark(state, doing)) return stale("Something changed there since you looked. Nothing was done. Look again first.");
      if (doing.do === "draft" || doing.do === "discard") {      // the lines can change while their count doesn't
        const more = await closer(now.value, doing);
        if (!more.ok) return more;
        if (more.value.diff !== review.diff) return stale("Those files changed since you looked. Nothing was done. Look again first.");
      }
      if (doing.do === "draft") return draft(review);
      return proposed && state.mark !== null ? checked(review, proposed.route) : no({ kind: "unbound", doing: doing.do, message: "This desktop can't hold a change to what you looked at." });
    },
    open: (place) => (place.nodeId === nodeId ? memory.open(place) : null),
    async settle(place) {
      await memory.ready();
      const w = place.nodeId === nodeId ? memory.open(place) : null;
      if (!w) return no({ kind: "invalid", message: "Nothing is open here." });
      const now = await read(w.place);
      if (!now.ok) {
        if (now.problem.kind === "stale") memory.strike(w);     // another branch, or no folder: it can't be told any more
        return now;
      }
      const s = now.value, was = w.place.head, moved = s.place.head !== was;
      let outcome: Settled["outcome"] = "not_seen";
      if (w.do === "fetch") {
        // Never "done": the time is one for all worktrees, git moves it for a fetch that then fails, and the dashboard fetches by itself.
        if (s.fetchedAt !== null && s.fetchedAt !== (w.fetched ?? null)) outcome = "unknown";
      } else if (w.do === "commit" && moved) {
        const c = await info(s.place, s.place.head);
        if (!c.ok) return c;
        outcome = c.value.subject === w.subject && c.value.parents.some((p) => sameCommit(p, was)) ? "done" : "unknown";
      } else if (w.do === "undo" && moved) outcome = w.parent && sameCommit(w.parent, s.place.head) ? "done" : "unknown";
      else if (w.do === "push") outcome = moved ? "unknown" : s.upstream && !s.ahead ? "done" : "not_seen";
      else if (w.do === "pull" || w.do === "merge") outcome = moved ? (s.behind ? "unknown" : "done") : "not_seen";
      else if (w.do === "update") outcome = moved ? (s.ledger && !s.ledger.behind ? "done" : "unknown") : "not_seen";
      else if (w.do === "pr") {
        const got = await pullRequest(s.place);
        if (!got.ok) return got;
        if (got.value.pr?.state === "OPEN") outcome = "done";
      } else if (w.do === "stage" || w.do === "unstage" || w.do === "discard") {
        const names = new Set(w.paths);
        if (!s.files.some((f) => names.has(f.path) && (w.do === "unstage" ? f.staged : f.unstaged))) outcome = "done";
      }
      memory.strike(w);
      return yes({ outcome, write: w, state: s });
    },
  };
}
