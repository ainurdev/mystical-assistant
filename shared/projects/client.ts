/**
 * One desktop's projects, worktrees and workspaces, over the same `NodeLink` as shared/node.
 *
 * A project key ("/shop") and a workspace id ("default") mean nothing without their desktop,
 * and two desktops may both have either. So every record carries `nodeId`, a checkout also its
 * project, and a call handed a record of another desktop or project refuses it unsent.
 *
 * A desktop swaps one checkout for another in places, and says ok. This file is what stands
 * in front of that:
 *  - asked for a worktree on a branch that is open, it answers with that checkout, also when
 *    it is the main one. So the list is read first, and an answer that names an old path is
 *    "stale" and not a new worktree;
 *  - removing is always forced there (git.py worktree_remove), and no read from here can stand
 *    in front of a file saved a moment later. So this app never sends that request: see SafeRemove;
 *  - the state of a branch with no worktree is the main checkout's, and a state git couldn't
 *    read looks clean. So a state counts only when it names the branch that was asked for.
 *
 * Every write leaves once, for one confirmed tap. "uncertain" means it may have been done:
 * read the list and let the person decide.
 */
import { problemOf, type ErrorBody, type Method, type NodeLink, type Problem, type RefusalWhy } from "../node/index.ts";
import { pathOf, type BranchesWire, type CreatedWire, type Notice, type PlacedChat, type ProjectsWire, type StateWire, type WorkspacesWire, type WorktreeMadeWire, type WorktreesWire } from "./wire.ts";

// ── What a screen gets ───────────────────────────────────────────────────────

/** Why a worktree is not removed. Nothing was sent for any of them. */
export type KeptWhy =
  | "main"      // the project's own folder
  | "detached"  // on no branch: its state can't be asked for, and its commits may be on no branch
  | "changed"   // files that aren't committed
  | "unknown"   // its state, or who works there, couldn't be read for certain
  | "outside"   // that desktop lets no device work there
  | "forced";   // that desktop can only remove by force
export type ProjectProblem =
  | Problem
  /** That desktop doesn't have this. Trying again won't help. */
  | { kind: "unavailable"; message: string }
  /** What was on screen isn't what is there now. Nothing was sent, or nothing new was made. Read again and look. */
  | { kind: "stale"; message: string }
  /** The worktree stays. `files`: the first few that hold it. */
  | { kind: "kept"; why: KeptWhy; message: string; files?: string[] }
  /** The desktop tried and said no, in its or git's words. It may have got part of the way: read again. */
  | { kind: "declined"; message: string };
export type ProjectResult<T> = { ok: true; value: T } | { ok: false; problem: ProjectProblem };

export interface ProjectInfo {
  nodeId: string;
  /** Its key on that desktop. */
  key: string;
  name: string;
  /** "chat": a folder to talk in, with no code. "outside": a folder outside the projects folder, allowed there by hand. */
  kind: "repo" | "chat" | "outside";
  /** The folder, as that desktop would write it. */
  path: string;
  /** GitHub "owner/repo". */
  remote?: string;
  /** "#rrggbb" or a theme's ink, "var(--acc)", when it has its own. */
  color?: string;
  /** Someone hid it at the desktop. */
  hidden: boolean;
}
export interface ProjectList { nodeId: string; base: string; projects: ProjectInfo[] }
export interface Folder { nodeId: string; key: string; up: string | null; folders: { key: string; name: string; project: boolean }[] }

/** One working copy, on one desktop, of one project. Its path is what names it: a branch can move to another. */
export interface Checkout {
  nodeId: string; project: string; path: string;
  /** Null: on no branch. */
  branch: string | null;
  head: string;
  /** The project's own folder. */
  main: boolean;
  /** Its commits are in the default branch. */
  merged: boolean;
  /** Whether a device may start a chat in it. */
  usable: boolean;
}
export interface Checkouts {
  nodeId: string; project: string;
  /** False: no git here, so no worktrees. */
  repo: boolean;
  /** The main one first. */
  checkouts: Checkout[];
  branches: string[];
  /** The main checkout's branch, "" for none. */
  current: string;
  base: string;
}
/** A worktree that could go when it was read, and the chats that work in it. */
export interface RemovalReview { checkout: Checkout; chats: { id: string; title: string | null }[] }
/**
 * One removal that looks and removes in a single step at the desktop: refused there when the
 * branch, the head or the files aren't as reviewed any more, and never forced. No desktop has
 * one at 89bc66d1, so the app passes none and nothing can be removed from it.
 * contract/projects/README.md, P1, says what it has to do. Checks pass the mock's.
 */
export type SafeRemove = (review: RemovalReview) => Promise<ProjectResult<{ kept: string | null }>>;
export interface ProjectsOptions { random?(): number; safeRemove?: SafeRemove }

export interface WorkspaceInfo { nodeId: string; id: string; name: string }
export interface Workspaces {
  nodeId: string;
  workspaces: WorkspaceInfo[];
  /** The one that desktop's next window opens on. What this phone shows is its own, and isn't here. */
  opensOn: string;
  /** As the desktop sent it: what a change is made from, and compared with. */
  raw: WorkspacesWire;
}

export type NewProject =
  /** A fresh repository in the projects folder. The desktop makes the folder's name from this one. */
  | { kind: "new"; name: string }
  /** A folder by its path there, or from the projects folder: "labs/drafts". Made when it isn't there. */
  | { kind: "folder"; path: string }
  | { kind: "clone"; url: string; name?: string }
  | { kind: "chat"; name: string };
export type Created =
  | { state: "made"; project: { nodeId: string; key: string; name: string }; notes: string[] }
  /** Nothing was done. Show every line, then call again with them. */
  | { state: "confirm"; notices: Notice[]; path: string };

export interface ProjectsClient {
  readonly nodeId: string;
  projects(): Promise<ProjectResult<ProjectList>>;
  /** Folders under the projects folder, by key; "/" is the projects folder. */
  browse(key: string): Promise<ProjectResult<Folder>>;
  /** Needs work. */
  checkouts(project: string): Promise<ProjectResult<Checkouts>>;
  /** Needs work. `create`: a new branch from `from`. Without it `branch` has to be there, open nowhere. */
  createWorktree(req: { project: string; branch: string } & ({ create: true; from: string } | { create: false })): Promise<ProjectResult<{ checkout: Checkout; said: string }>>;
  /** Needs work. Only reads. */
  reviewRemoval(checkout: Checkout): Promise<ProjectResult<RemovalReview>>;
  /** False on every desktop so far: `removeWorktree` then refuses, unsent. */
  readonly canRemove: boolean;
  /** Needs a SafeRemove, and a person who saw the path and the chats of this review. The branch stays. `kept`: where its scratch went. */
  removeWorktree(review: RemovalReview, sure: { confirmed: true }): Promise<ProjectResult<{ kept: string | null }>>;
  /** Needs work. `agreed`: the notices of an earlier answer, all of them shown. A clone can outlast the wait: then "uncertain". */
  createProject(req: NewProject, agreed?: readonly Notice[]): Promise<ProjectResult<Created>>;
  /** Needs admin. */
  workspaces(): Promise<ProjectResult<Workspaces>>;
  /** Needs admin. Changes that desktop: its next window opens there. Not needed to look at a workspace on the phone. */
  openDesktopOn(workspace: WorkspaceInfo, sure: { confirmed: true }): Promise<ProjectResult<Workspaces>>;
  /** Needs admin. `seen`: the set the person had before them. The desktop takes only a whole set, so one that changed since is "stale". */
  createWorkspace(name: string, seen: Workspaces, sure: { confirmed: true }): Promise<ProjectResult<{ made: WorkspaceInfo; all: Workspaces }>>;
  /**
   * An empty chat in exactly this checkout, or in the project's own folder with `checkout`
   * null. At `run` too. A checkout that is gone is refused, by the desktop itself, and a chat
   * that ends up anywhere else is "stale". No prompt is sent.
   */
  createChatIn(project: string, checkout: Checkout | null, title?: string): Promise<ProjectResult<PlacedChat>>;
}

export const WORKSPACE_NAME_MAX = 40;

// ── Rules a person's words are checked against ───────────────────────────────

/** Why a branch name won't do, or null. Narrower than git, so what passes here git takes. */
export function badBranch(name: string): string | null {
  if (!name) return "Give the branch a name.";
  if (name.length > 100) return "Use at most 100 characters.";
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(name)) return "Use letters, digits, dots, dashes, underscores and slashes, and start with a letter or digit.";
  if (/\.\.|\/\/|\/\.|\.lock(\/|$)|[/.]$/.test(name)) return "Git doesn't take a branch with that name.";
  return null;
}
/** Names that differ only in case are one folder on a Mac. */
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** A new branch for a chat, from its first words, as the dashboard names one (lib/issuebranch.ts). */
export function branchFor(text: string, taken: readonly string[]): string {
  const slug = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
  const base = `wt/${slug || "session"}`;
  let name = base;
  for (let n = 2; taken.some((t) => same(t, name)); n++) name = `${base}-${n}`;
  return name;
}

// ── The client ───────────────────────────────────────────────────────────────

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const no = (problem: ProjectProblem): { ok: false; problem: ProjectProblem } => ({ ok: false, problem });
const bad = (message: string) => no({ kind: "invalid", message });
const kept = (why: KeptWhy, message: string, files?: string[]) => no({ kind: "kept", why, message, ...(files ? { files } : {}) });
const lastOf = (key: string): string => key.split("/").filter(Boolean).pop() ?? key;
/** The first line of git's that says what is wrong, else all it said. */
const gitSaid = (output: string): string => /^(?:fatal|error): (.*)$/m.exec(output)?.[1] ?? (output.trim() || "It gave no reason.");

/** As shared/node/client.ts reads a refusal. A 5xx to a write is no answer: the node port says 502 when its dashboard went quiet. */
function refusal(status: number, body: unknown, write: boolean): ProjectProblem {
  const b = (isObject(body) ? body : {}) as ErrorBody, message = b.error || `HTTP ${status}`;
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? ("signature" satisfies RefusalWhy), message };
  if (status === 403) return { kind: "access", message };
  // The dashboard's own words for a route it hasn't got. Anything else it can't find has other words.
  if (status === 404) return message === "not found" ? { kind: "unavailable", message: "this desktop doesn't have that" } : { kind: "not_found", message };
  if (status === 409) return { kind: "conflict", message };
  if (status === 400 && message === "invalid project") return { kind: "not_found", message: "that project isn't there" };
  // The bridge's own 502, after git ended and its folder was cleared.
  if (status === 502 && message.startsWith("git clone failed:")) return { kind: "declined", message };
  if (status >= 400 && status < 500) return { kind: "invalid", message };
  return { kind: write ? "uncertain" : "desktop", message };
}

export function createProjectsClient(link: NodeLink, nodeId: string, { random = Math.random, safeRemove }: ProjectsOptions = {}): ProjectsClient {
  async function ask<T>(method: Method, sub: string, query: Record<string, string>, check: (b: Record<string, unknown>) => boolean, body?: unknown): Promise<ProjectResult<T>> {
    const write = method === "POST";
    let path = `/node/api/${sub}`, got;
    try {
      const q = Object.entries(query).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
      if (q) path += `?${q}`;
    } catch {
      return bad("that name can't be sent");      // half an emoji, or a file name that isn't text
    }
    try {
      got = await link.request({ nodeId, method, path, ...(body === undefined ? {} : { body }) });
    } catch (e) {
      return no(problemOf(e, write));
    }
    if (got.status !== 200) return no(refusal(got.status, got.body, write));
    if (!isObject(got.body) || !check(got.body)) return no({ kind: write ? "uncertain" : "desktop", message: "an answer this app can't read" });
    return { ok: true, value: got.body as T };
  }
  const isSet = (b: Record<string, unknown>) => Array.isArray(b.workspaces) && isObject(b.assign) && typeof b.last === "string";
  const asSet = (raw: WorkspacesWire): Workspaces => ({ nodeId, workspaces: raw.workspaces.map(({ id, name }) => ({ nodeId, id, name })), opensOn: raw.last, raw });
  const readWorkspaces = () => ask<WorkspacesWire>("GET", "workspaces", {}, isSet);
  const readProjects = (dir?: string) => ask<ProjectsWire>("GET", "projects", dir === undefined ? {} : { dir }, (b) => Array.isArray(b.projects) && Array.isArray(b.dirs) && typeof b.base === "string" && typeof b.rel === "string");
  /** Which part of a set a save replaces. */
  const saved = (w: WorkspacesWire) => JSON.stringify([w.workspaces.map((x) => [x.id, x.name, x.image]), Object.entries(w.assign).sort()]);

  async function checkouts(project: string): Promise<ProjectResult<Checkouts>> {
    const [trees, names] = await Promise.all([
      ask<WorktreesWire>("GET", "git/worktrees", { project }, (b) => Array.isArray(b.worktrees)),
      ask<BranchesWire>("GET", "git/branches", { project }, (b) => Array.isArray(b.branches) && typeof b.current === "string"),
    ]);
    if (!trees.ok) return trees;
    if (!names.ok) return names;
    const { worktrees, merged = [] } = trees.value, { branches, current } = names.value;
    // Git failing there reads as an empty list, and an empty list as "no git here".
    if (!worktrees.length && branches.length) return no({ kind: "desktop", message: "git couldn't list the worktrees there" });
    return { ok: true, value: { nodeId, project, repo: worktrees.length > 0, branches, current, base: names.value.default,
      checkouts: worktrees.map((w) => ({ nodeId, project, path: w.path, branch: w.detached || !w.branch ? null : w.branch, head: w.head, main: w.is_main, merged: !w.detached && merged.includes(w.branch), usable: w.rel !== null })) } };
  }

  /** This checkout as it is now, or why it isn't the one that was seen. */
  async function again(c: Checkout): Promise<ProjectResult<Checkout>> {
    if (c.nodeId !== nodeId) return bad("that worktree is on another desktop");
    const got = await checkouts(c.project);
    if (!got.ok) return got;
    const now = got.value.checkouts.find((x) => x.path === c.path);
    if (!now) return no({ kind: "stale", message: "That worktree isn't there any more." });
    if (now.branch !== c.branch) return no({ kind: "stale", message: `That folder is on ${now.branch ?? "no branch"} now, not on ${c.branch ?? "no branch"}.` });
    return { ok: true, value: now };
  }

  async function reviewRemoval(checkout: Checkout): Promise<ProjectResult<RemovalReview>> {
    const now = await again(checkout);
    if (!now.ok) return now;
    const c = now.value;
    if (c.main) return kept("main", "This is the project's own folder.");
    if (!c.usable) return kept("outside", "That desktop doesn't let this phone work in that folder.");
    if (!c.branch) return kept("detached", "It is on no branch, so its state can't be checked from here and its commits could be lost.");
    const [state, chats] = await Promise.all([
      ask<StateWire>("GET", "git", { project: c.project, branch: c.branch }, (b) => typeof b.branch === "string" && typeof b.dirty === "number" && Array.isArray(b.files)),
      ask<{ sessions: PlacedChat[]; stale?: boolean }>("GET", "sessions", { project: c.project }, (b) => Array.isArray(b.sessions)),
    ]);
    if (!state.ok) return state;
    if (!chats.ok) return chats;
    const s = state.value;
    if (!s.is_repo || s.branch !== c.branch) return kept("unknown", "Its state couldn't be read, so it stays.");
    if (s.dirty || s.files.length) return kept("changed", `${s.dirty === 1 ? "1 file isn't" : `${s.dirty} files aren't`} committed there. Removing it would lose that work.`, s.files.slice(0, 5).map((f) => f.path));
    if (chats.value.stale) return kept("unknown", "The desktop is still listing its chats, so it isn't known who works there. Try again in a moment.");
    const inside = (p?: string | null) => !!p && (p === c.path || p.startsWith(`${c.path}/`));
    return { ok: true, value: { checkout: c, chats: chats.value.sessions.filter((x) => inside(x.cwd) || inside(x.work_cwd)).map(({ id, title }) => ({ id, title })) } };
  }

  return {
    nodeId, checkouts, reviewRemoval, canRemove: !!safeRemove,
    async projects() {
      const got = await readProjects();
      if (!got.ok) return got;
      const p = got.value, talk = p.chats ? `${p.chats}/` : null;
      return { ok: true, value: { nodeId, base: p.base, projects: p.projects.map((key) => {
        const outside = key.startsWith("/.."), color = p.marks?.[key]?.color, remote = p.remotes?.[key];
        const path = pathOf(p.base, key);
        return { nodeId, key, name: p.names?.[key] || lastOf(key), kind: outside ? "outside" as const : talk && key.startsWith(talk) ? "chat" as const : "repo" as const, path,
          ...(remote ? { remote } : {}), ...(color && /^(#[0-9a-f]{6}|var\(--(acc|purple|ok|info|warn|err)\))$/i.test(color) ? { color } : {}), hidden: !!p.hidden?.includes(key) };
      }) } };
    },
    async browse(key) {
      if (!key.startsWith("/") || key.split("/").includes("..")) return bad("not a folder in the projects folder");
      const got = await readProjects(key);
      if (!got.ok) return got;
      const { rel, dirs, projects } = got.value;
      // A folder that is gone answers with the projects folder. That isn't what was asked for.
      if (rel !== key) return no({ kind: "not_found", message: "That folder isn't there any more." });
      const under = rel === "/" ? "" : rel;
      return { ok: true, value: { nodeId, key: rel, up: rel === "/" ? null : under.slice(0, under.lastIndexOf("/")) || "/",
        folders: dirs.map((name) => ({ key: `${under}/${name}`, name, project: projects.includes(`${under}/${name}`) })) } };
    },
    async createWorktree(req) {
      const { project, branch } = req;
      const why = badBranch(branch);
      if (req.create && why) return bad(why);
      const was = await checkouts(project);
      if (!was.ok) return was;
      const { repo, branches, checkouts: old } = was.value;
      if (!repo) return bad("This project has no git repository, so it has no worktrees.");
      const open = old.find((c) => c.branch && same(c.branch, branch));
      if (open) return no({ kind: "stale", message: `${open.branch} is open already, ${open.main ? "in the main checkout" : `in ${open.path}`}.` });
      if (req.create) {
        if (branches.some((b) => same(b, branch))) return no({ kind: "conflict", message: `There is a branch called ${branch} already.` });
        if (!branches.includes(req.from)) return no({ kind: "stale", message: req.from ? `The branch ${req.from} isn't there any more.` : "Pick a branch to start from." });
      } else if (!branches.includes(branch)) return no({ kind: "stale", message: `The branch ${branch} isn't there any more.` });
      const got = await ask<WorktreeMadeWire>("POST", "git/worktree", {}, (b) => typeof b.ok === "boolean" && (!b.ok || (typeof b.path === "string" && typeof b.branch === "string")),
        { project, branch, create: req.create, ...(req.create ? { parent: req.from } : {}) });
      if (!got.ok) return got;
      const { ok, path = "", rel, output = "" } = got.value;
      if (!ok) return no({ kind: "declined", message: gitSaid(output) });
      if (old.some((c) => c.path === path) || output.startsWith("branch already checked out")) {
        return no({ kind: "stale", message: `Somebody opened ${branch} in the meantime, in ${path}. Nothing new was made.` });
      }
      return { ok: true, value: { said: output, checkout: { nodeId, project, path, branch, head: "", main: false, merged: false, usable: typeof rel === "string" } } };
    },
    async removeWorktree(review, sure) {
      if (sure?.confirmed !== true) return bad("removing a worktree needs a person's yes");
      if (!safeRemove) return kept("forced", "That desktop can only remove a worktree by force, and a file saved there at the last moment would be lost. Remove it on that desktop.");
      const now = await reviewRemoval(review.checkout);
      if (!now.ok) return now;
      const ids = (r: RemovalReview) => r.chats.map((c) => c.id).sort().join();
      if (now.value.checkout.head !== review.checkout.head || ids(now.value) !== ids(review)) {
        return no({ kind: "stale", message: "Something changed in that worktree since you looked. It stays. Look again first." });
      }
      return safeRemove(now.value);
    },
    async createProject(req, agreed) {
      const need = req.kind === "folder" ? req.path : req.kind === "clone" ? req.url : req.name;
      if (!need.trim()) return bad(req.kind === "folder" ? "Pick a folder." : req.kind === "clone" ? "Give the repository's address." : "Give it a name.");
      if (req.kind === "clone" && /^[a-z+]+:\/\/[^/@]*:[^/@]*@/i.test(req.url.trim())) return bad("Leave the password out of the address. That desktop uses its own logins.");
      const body = Object.fromEntries(Object.entries(req).map(([k, v]) => [k, v?.trim()]).filter(([, v]) => v));
      const got = await ask<CreatedWire>("POST", "projects/create", {}, (b) => (Array.isArray(b.confirm) && b.confirm.length > 0) || (isObject(b.project) && typeof b.project.rel === "string"),
        { ...body, ...(agreed?.length ? { confirmed: true } : {}) });
      if (!got.ok) return got;
      const v = got.value;
      return { ok: true, value: "confirm" in v ? { state: "confirm", notices: v.confirm, path: v.path }
        : { state: "made", project: { nodeId, key: v.project.rel, name: v.project.name || lastOf(v.project.rel) }, notes: v.notes ?? [] } };
    },
    async workspaces() {
      const got = await readWorkspaces();
      return got.ok ? { ok: true, value: asSet(got.value) } : got;
    },
    async openDesktopOn(workspace, sure) {
      if (sure?.confirmed !== true) return bad("this changes the desktop, so it needs a person's yes");
      if (workspace.nodeId !== nodeId) return bad("that workspace is on another desktop");
      const got = await ask<WorkspacesWire>("POST", "workspaces/prefs", {}, isSet, { last: workspace.id });
      if (!got.ok) return got.problem.kind === "invalid" ? no({ kind: "stale", message: "That workspace isn't there any more." }) : got;
      return { ok: true, value: asSet(got.value) };
    },
    async createWorkspace(given, seen, sure) {
      const name = given.trim().replace(/\s+/g, " ");
      if (sure?.confirmed !== true) return bad("this changes the desktop, so it needs a person's yes");
      if (seen.nodeId !== nodeId) return bad("those workspaces are another desktop's");
      if (!name) return bad("Give the workspace a name.");
      if (name.length > WORKSPACE_NAME_MAX) return bad(`Use at most ${WORKSPACE_NAME_MAX} characters.`);
      const now = await readWorkspaces();
      if (!now.ok) return now;
      const { workspaces, assign } = now.value;
      // The desktop replaces the whole set. Made from an old copy, this would undo what someone did there since.
      if (saved(now.value) !== saved(seen.raw)) return no({ kind: "stale", message: "The workspaces changed on that desktop since you looked. Look at them again first." });
      if (workspaces.some((w) => same(w.name, name))) return no({ kind: "conflict", message: `There is a workspace called ${name} already.` });
      const id = `w-${Array.from({ length: 10 }, () => Math.floor(random() * 36).toString(36)).join("")}`;
      const got = await ask<WorkspacesWire>("POST", "workspaces", {}, isSet, { workspaces: [...workspaces.map((w) => ({ id: w.id, name: w.name, image: w.image })), { id, name, image: null }], assign });
      if (!got.ok) return got;
      const all = asSet(got.value), made = all.workspaces.find((w) => w.id === id);
      return made ? { ok: true, value: { made, all } } : no({ kind: "uncertain", message: "the desktop answered without the new workspace" });
    },
    async createChatIn(project, checkout, title) {
      if (checkout && (checkout.nodeId !== nodeId || checkout.project !== project)) return bad("that worktree belongs to another desktop or project");
      if (checkout && !checkout.usable) return bad("that desktop doesn't let this phone work in that folder");
      const cwd = checkout?.path;
      const got = await ask<{ session: PlacedChat }>("POST", "sessions", {}, (b) => isObject(b.session) && typeof b.session.id === "string", { project, ...(cwd ? { cwd } : {}), ...(title ? { title } : {}) });
      if (!got.ok) return got;
      const chat = got.value.session;
      if (cwd && chat.cwd !== cwd) return no({ kind: "stale", message: `The desktop put the new chat in ${chat.cwd || "another folder"} and not in ${cwd}. It is empty, and nothing was sent to it.` });
      return { ok: true, value: chat };
    },
  };
}

/** The workspace a project lists in: the desktop's answer, else where it was put by hand, else Default. Null: hidden there. */
export function workspaceOf(set: WorkspacesWire, project: string): string | null {
  const id = set.projects?.[project] ?? set.assign[project] ?? "default";
  return id === "hidden" ? null : id;
}
