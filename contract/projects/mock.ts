/**
 * Projects, worktrees and workspaces for the mock desktops of contract/mock.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. `addProjects(world)` stands in front of
 * each desktop's `handle`, so nothing in contract/mock changes: who is let in, over which
 * network, and every fault of `world.lose` stay the mock desktop's own. A route it answers 501
 * to and this file knows is answered here, in the bridge's order and words; projects.check.ts
 * holds those to answers.json, which the real handlers wrote.
 */
import type { Level } from "../../shared/node/wire.ts";
import type { NodeLink } from "../../shared/node/index.ts";
import type { SafeRemove, WorkspacesWire } from "../../shared/projects/index.ts";
import { PROJECT_ROUTES } from "../../shared/projects/index.ts";
import type { MockDesktop, Reply } from "../mock/desktop.ts";
import { createDemoWorld, IDS, type DemoName } from "../mock/fixtures.ts";
import type { MockWorld, MockWorldOptions } from "../mock/world.ts";

const BASE = "/home/you/work";
const LEVELS: Level[] = ["run", "work", "admin"];
type Body = Record<string, unknown>;
/** Real, and never sent by the app: always forced. Here to show why, and that the link refuses it. */
const FORCED = { method: "POST", path: "git/worktree/remove", level: "work" } as const;
/** NOT a route of any desktop. What README.md P1 proposes, so the removal screens and their checks have something to run against. */
const PROPOSED = "proposed/worktree/remove";

export interface MockTree {
  path: string;
  /** "" for one on no branch. */
  branch: string;
  head: string;
  /** Files that aren't committed. */
  files: string[];
  /** Git can't read its state: the desktop then says 0 changes and names no branch. */
  broken?: boolean;
  /** Outside every folder the desktop lets a device work in. */
  outside?: boolean;
}
export interface MockRepo { trees: MockTree[]; branches: string[]; merged: string[]; base: string }
export interface ProjectsSpec {
  repos?: Record<string, MockRepo>;
  /** Folder key → the names of the folders in it. */
  folders?: Record<string, string[]>;
  workspaces?: { id: string; name: string }[];
  last?: string;
  assign?: Record<string, string>;
  /** Chat id → the folder it works in. The others work in their project's own. */
  cwd?: Record<string, string>;
  hidden?: string[];
  remotes?: Record<string, string>;
}

const ok = (body: unknown): Reply => ({ status: 200, body });
const no = (status: number, error: string): Reply => ({ status, body: { error } });
const HEAD = "11d6f0cb71";
export const treeOf = (project: string, branch: string, more: Partial<MockTree> = {}): MockTree =>
  ({ path: `${BASE}/.worktrees/${project.split("/").pop()}/${branch.replace(/[^A-Za-z0-9._-]+/g, "-")}`, branch, head: HEAD, files: [], ...more });
export const repoOf = (project: string, trees: MockTree[] = [], more: Partial<MockRepo> = {}): MockRepo =>
  ({ trees: [{ path: `${BASE}${project}`, branch: "main", head: HEAD, files: [] }, ...trees], branches: ["main", ...trees.map((t) => t.branch).filter(Boolean)], merged: [], base: "main", ...more });

export class MockProjects {
  readonly desktop: MockDesktop;
  readonly repos: Map<string, MockRepo>;
  readonly folders: Map<string, string[]>;
  readonly set: WorkspacesWire;
  /** The folder each turn ran in, in order: how a silent move to the main checkout shows. */
  readonly ranIn: { chatId: string; folder: string }[] = [];
  /** Runs right before the desktop acts on a removal: somebody saves a file at that very moment. */
  atRemoval: (() => void) | null = null;
  private readonly seen = new Set<string>();
  /** A clone the bridge is still busy with when the node port stops waiting: 502, and the project turns up later. */
  slowClone = false;
  private readonly cwd: Map<string, string>;
  private readonly spec: ProjectsSpec;

  constructor(desktop: MockDesktop, spec: ProjectsSpec) {
    this.desktop = desktop;
    this.spec = spec;
    this.repos = new Map(Object.entries(spec.repos ?? {}).map(([k, r]) => [k, { ...r, branches: [...r.branches], merged: [...r.merged], trees: r.trees.map((t) => ({ ...t, files: [...t.files] })) }]));
    this.folders = new Map(Object.entries(spec.folders ?? {}).map(([k, v]) => [k, [...v]]));
    this.cwd = new Map(Object.entries(spec.cwd ?? {}));
    this.set = { workspaces: (spec.workspaces ?? [{ id: "default", name: "Default" }]).map((w) => ({ ...w, image: null })), assign: { ...spec.assign }, last: spec.last ?? "default" };
    const inner = desktop.handle.bind(desktop);
    this.turns((id) => { this.seen.add(id); });
    desktop.handle = (from, method, path, sent) => {
      try { return this.reply(inner, from, method, path, sent); } finally { this.note(); }
    };
  }

  private turns(each: (id: string, chatId: string, project: string) => void): void {
    for (const c of [...this.desktop.spec.chats.map((x) => ({ id: x.chat.id, project: x.chat.project })), ...this.made]) for (const t of this.desktop.turnsOf(c.id)) each(t.id, c.id, c.project);
  }
  private readonly made: { id: string; project: string }[] = [];
  /** Each new turn, sent or from the queue, runs in its chat's folder, or in the main one when that is gone: runner.py _finalize_run_context. */
  note(): void {
    this.turns((id, chatId, project) => {
      if (this.seen.has(id)) return;
      this.seen.add(id);
      const folder = this.folderOf(chatId, project);
      this.ranIn.push({ chatId, folder: this.there(folder) ? folder : `${BASE}${project}` });
    });
  }

  private reply(inner: MockDesktop["handle"], from: Parameters<MockDesktop["handle"]>[0], method: Parameters<MockDesktop["handle"]>[1], path: string, sent: unknown): Reply {
      const desktop = this.desktop;
      const [bare = "", search = ""] = path.split("?", 2), sub = bare.replace("/node/api/", ""), body = (sent ?? {}) as Body;
      const q = (k: string) => { const m = search.split("&").find((p) => p.startsWith(`${k}=`)); return m ? decodeURIComponent(m.slice(k.length + 1)) : ""; };
      const early = desktop.device?.id === from.deviceId ? this.refuse(sub, method, body) : null;
      const got = early ? null : inner(from, method, path, sent);
      // Whoever isn't let in hears that first, whatever they asked for.
      if (early) { const gate = inner(from, "GET", "/node/info", undefined); return gate.status === 200 ? early : gate; }
      if (got!.status === 200) return this.dress(got!, sub, method, body, q);
      if (got!.status !== 501) return got!;
      const route = [...PROJECT_ROUTES, FORCED, { ...FORCED, path: PROPOSED }].find((r) => r.method === method && r.path === sub);
      if (!route) return got!;
      const level = desktop.device!.level;
      if (LEVELS.indexOf(level) < LEVELS.indexOf(route.level)) return no(403, `this device's access (${level}) doesn't include that`);
      if (desktop.lacks.has(sub.split("/")[0]!)) return no(404, "not found");
      return this.answer(sub, method, q, body);
  }

  // ── At the desktop ─────────────────────────────────────────────────────────

  tree(project: string, branch: string): MockTree {
    const t = this.repos.get(project)?.trees.find((x) => x.branch === branch);
    if (!t) throw new Error(`the mock has no worktree on ${branch}`);
    return t;
  }
  /** Someone there removes a worktree. */
  removeThere(project: string, branch: string): void { const r = this.repos.get(project)!; r.trees = r.trees.filter((t) => t.branch !== branch); }
  /** Someone there puts the chat in another folder. */
  moveChat(chatId: string, folder: string): void { this.cwd.set(chatId, folder); }
  /** Someone there opens one. */
  openThere(project: string, branch: string): MockTree { const r = this.repos.get(project)!, t = treeOf(project, branch); r.trees.push(t); if (!r.branches.includes(branch)) r.branches.push(branch); return t; }
  /** Someone there makes a workspace. */
  workspaceThere(id: string, name: string): void { this.set.workspaces.push({ id, name, image: null }); }
  folderOf(chatId: string, project: string): string { return this.cwd.get(chatId) ?? `${BASE}${project}`; }

  // ── The routes ─────────────────────────────────────────────────────────────

  private there(folder: string): boolean {
    return [...this.repos.values()].some((r) => r.trees.some((t) => t.path === folder && !t.outside)) || this.desktop.spec.projects.some((p) => `${BASE}${p}` === folder);
  }
  /** What the bridge refuses before it does anything the mock desktop models. */
  private refuse(sub: string, method: string, body: Body): Reply | null {
    const cwd = String(body.cwd ?? "");
    if (method !== "POST" || !cwd || this.there(cwd)) return null;
    if (sub === "run") return no(410, `its folder ${cwd} is gone there`);
    return sub === "sessions" && this.desktop.spec.projects.includes(String(body.project)) ? no(404, `no such folder there: ${cwd}`) : null;
  }
  /** What the mock desktop answered, with what only this file knows. */
  private dress(got: Reply, sub: string, method: string, body: Body, q: (k: string) => string): Reply {
    const b = got.body as Body;
    const row = (s: Body): Body => {
      const cwd = this.folderOf(String(s.id), String(s.project));
      const tree = [...this.repos.values()].flatMap((r) => r.trees).find((t) => t.path === cwd);
      return { ...s, cwd, work_cwd: null, branch: tree?.branch ?? "", workspace: this.workspaceFor(String(s.project)) };
    };
    if (sub === "projects") {
      const want = q("dir") || "/", dir = this.folders.has(want) ? want : "/", projects = this.desktop.spec.projects;
      return ok({ ...b, projects, hidden: this.spec.hidden ?? [], remotes: this.spec.remotes ?? {}, marks: {}, rel: dir, at_base: dir === "/", can_up: dir !== "/", base: BASE, home: "/home/you", chats: "/.mystical-chats", roots: [], self: null,
        dirs: this.folders.get(dir) ?? projects.filter((p) => p.lastIndexOf("/") === 0).map((p) => p.slice(1)) });
    }
    if (sub === "sessions" && method === "GET") return ok({ ...b, sessions: (b.sessions as Body[]).map(row) });
    if (sub.startsWith("sessions/") && b.session) return ok({ ...b, session: row(b.session as Body) });
    if (sub === "sessions") {
      const s = b.session as Body;
      this.made.push({ id: String(s.id), project: String(s.project) });
      if (body.cwd) this.cwd.set(String(s.id), String(body.cwd));
      return ok({ ...b, session: row(s) });
    }
    return got;
  }
  private workspaceFor(project: string): string { return this.set.assign[project] ?? "default"; }
  private listing(): WorkspacesWire & Body { return { ...this.set, workspaces: this.set.workspaces.map((w) => ({ ...w })), assign: { ...this.set.assign }, folders: [], snoozed: [], declined: false, display: "menu" }; }
  private busyIn(folder: string): boolean {
    return [...this.cwd].some(([id, at]) => (at === folder || at.startsWith(`${folder}/`)) && this.desktop.turnsOf(id).some((t) => t.status === "running"));
  }

  private answer(sub: string, method: string, q: (k: string) => string, body: Body): Reply {
    if (sub === PROPOSED) return this.removeSafely(body);
    if (sub.startsWith("git")) return this.git(sub, method === "GET" ? q("project") : String(body.project ?? ""), q, body);
    if (sub === "projects/create") return this.create(body);
    if (method === "GET") return ok({ ...this.listing(), projects: Object.fromEntries(this.desktop.spec.projects.map((p) => [p, this.workspaceFor(p)])) });
    const s = this.set;
    if (sub === "workspaces/prefs") {
      if (!s.workspaces.some((w) => w.id === body.last)) return no(400, "no such workspace");
      s.last = String(body.last);
      return ok(this.listing());
    }
    const next = body.workspaces as WorkspacesWire["workspaces"];
    if (next.some((w) => !w.name.trim())) return no(400, "every workspace needs a name");
    s.workspaces = next.map((w) => ({ ...w }));
    s.assign = Object.fromEntries(Object.entries(body.assign as Record<string, string>).filter(([, id]) => id !== "default" && next.some((w) => w.id === id)));
    return ok(this.listing());
  }

  private git(sub: string, project: string, q: (k: string) => string, body: Body): Reply {
    if (!this.desktop.spec.projects.includes(project)) return no(400, "invalid project");
    const r = this.repos.get(project);
    if (sub === "git/worktrees") {
      return ok({ merged: r?.merged ?? [], worktrees: (r?.trees ?? []).map((t, i) => ({ path: t.path, branch: t.branch, head: t.head, detached: !t.branch, is_main: i === 0, rel: t.outside ? null : t.path.slice(BASE.length) })) });
    }
    if (sub === "git/branches") return ok({ branches: r?.branches ?? [], current: r?.trees[0]?.branch ?? "", default: r?.base ?? "main" });
    if (sub === "git") {
      const t = r && (r.trees.find((x) => x.branch && x.branch === q("branch")) ?? r.trees[0]);
      const files = t && !t.broken ? t.files.map((path) => ({ path, status: "?", add: 1, del: 0, x: "?", y: "?" })) : [];
      return ok({ is_repo: !!t, branch: t && !t.broken ? t.branch : "", upstream: "", ahead: 0, behind: 0, dirty: files.length, files });
    }
    if (sub === "git/worktree") {
      const branch = String(body.branch ?? "").trim();
      if (!branch) return no(400, "invalid branch");
      const old = r?.trees.find((t) => t.branch === branch);
      if (old) return ok({ ok: true, path: old.path, rel: old.path.slice(BASE.length), branch, output: `branch already checked out at ${old.path}` });
      const has = r?.branches.includes(branch);
      if (!r || (body.create !== false) === !!has) {
        return ok({ ok: false, output: !r ? "this repo has no commits yet, so there is nothing to branch from. Commit once on the default branch, then try again." : has ? `Preparing worktree (new branch '${branch}')\nfatal: a branch named '${branch}' already exists` : `fatal: invalid reference: ${branch}` });
      }
      const t = this.openThere(project, branch);
      return ok({ ok: true, path: t.path, rel: t.path.slice(BASE.length), branch, output: `HEAD is now at ${HEAD.slice(0, 7)} start\nPreparing worktree (${has ? "checking out" : "new branch"} '${branch}')` });
    }
    this.atRemoval?.();
    const path = String(body.path ?? "");
    if (!path.startsWith(BASE)) return no(400, "invalid path");
    if (this.busyIn(path)) return ok({ ok: false, output: "A session is working in that worktree, so it stays." });
    const i = r?.trees.findIndex((t) => t.path === path) ?? -1;
    if (i <= 0) return ok({ ok: false, output: i ? `fatal: '${path}' is not a working tree` : `fatal: '${path}' is a main working tree`, kept: "" });
    r!.trees.splice(i, 1);           // whatever was in it: the real one is forced too
    return ok({ ok: true, output: "", kept: "" });
  }

  /** P1: looks and removes in one step, and never by force. */
  private removeSafely(body: Body): Reply {
    this.atRemoval?.();
    const r = this.repos.get(String(body.project)), i = r?.trees.findIndex((t) => t.path === body.path) ?? -1, t = r?.trees[i];
    const why = !t ? "It isn't there any more." : i === 0 || !t.branch || t.broken || t.outside ? "It can't be removed from a device." : this.busyIn(t.path) ? "A session is working in that worktree, so it stays."
      : t.branch !== body.branch || t.head !== body.head ? "It changed since you looked." : t.files.length ? "Files there aren't committed." : "";
    if (!why) r!.trees.splice(i, 1);
    return ok({ ok: !why, output: why, kept: "" });
  }

  private create(body: Body): Reply {
    const kind = String(body.kind ?? "new"), slug = (s: unknown) => String(s ?? "").trim().replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
    const add = (key: string, name: string): Reply => {
      const { projects } = this.desktop.spec;
      if (!projects.includes(key)) projects.push(key);
      if (kind !== "chat" && !this.repos.has(key)) this.repos.set(key, repoOf(key));
      return ok({ project: { rel: key, name }, notes: [] });
    };
    if (kind === "chat") {
      // Its name is kept: the folder's own is a slug of it.
      const key = `/.mystical-chats/${slug(body.name).toLowerCase()}`, { spec } = this.desktop;
      spec.names = { ...spec.names, [key]: String(body.name) };
      return add(key, String(body.name));
    }
    if (kind === "folder") {
      const path = String(body.path ?? ""), full = path.startsWith("/") ? path : `${BASE}/${path}`;
      if (full === "/") return no(403, "the filesystem root can't be a project");
      const outside = !full.startsWith(`${BASE}/`), key = outside ? `/../../..${full}` : full.slice(BASE.length);
      const confirm = [
        ...(outside ? [{ kind: "outside", text: `${full} is outside your projects folder (${BASE}). Mystical will be allowed to read, edit and run commands in this folder, and nowhere above it.` }] : []),
        ...(this.repos.has(key) ? [] : [{ kind: "init", text: `${full} is not a git repository. Mystical will run \`git init\` there and make an empty first commit. Your files are left as they are, untracked until you commit them.` }]),
      ];
      return confirm.length && body.confirmed !== true ? ok({ confirm, path: full }) : add(key, full.split("/").pop()!);
    }
    const url = String(body.url ?? "");
    if (kind === "clone" && !/^(https?:\/\/|ssh:\/\/|git@)\S+$|^[\w.-]+\/[\w.-]+$/.test(url)) return no(400, "that doesn't look like a git URL (https://…, git@host:owner/repo, or owner/repo for GitHub)");
    if (kind === "clone" && url.includes("none")) return no(502, "git clone failed: repository not found");
    const name = slug(kind === "clone" ? body.name || url.replace(/\.git$/, "").split(/[/:]/).pop() : String(body.name ?? "").toLowerCase());
    if (!name) return no(400, "invalid name");
    if (this.desktop.spec.projects.includes(`/${name}`)) return no(409, "already exists");
    const made = add(`/${name}`, name);
    return kind === "clone" && this.slowClone ? no(502, "this node's dashboard isn't answering: timed out") : made;
  }
}

/** The mock's own SafeRemove. No real desktop has it, and nothing in the app may pass it. */
export const mockSafeRemove = (link: NodeLink, nodeId: string): SafeRemove => async ({ checkout: c }) => {
  try {
    const got = await link.request({ nodeId, method: "POST", path: `/node/api/${PROPOSED}`, body: { project: c.project, path: c.path, branch: c.branch, head: c.head } });
    const b = got.body as { ok?: boolean; output?: string; error?: string };
    return b.ok ? { ok: true, value: { kept: null } } : { ok: false, problem: { kind: "declined", message: b.output ?? b.error ?? "" } };
  } catch {
    return { ok: false, problem: { kind: "uncertain", message: "no answer" } };
  }
};

/** Gives every desktop of a mock world its projects. Call it once, right after the world is made. */
export function addProjects(world: MockWorld, specs: Record<string, ProjectsSpec> = {}): ReadonlyMap<string, MockProjects> {
  return new Map([...world.desktops].map(([id, d]) => [id, new MockProjects(d, specs[id] ?? { repos: Object.fromEntries(d.spec.projects.map((p) => [p, repoOf(p)])) })]));
}

/** Invented projects for the demo desktops. Studio and Laptop both have "/shop" and "wt/checkout": two repositories that only share their names. */
export function demoProjects(): Record<string, ProjectsSpec> {
  return {
    [IDS.studio]: {
      repos: {
        "/shop": repoOf("/shop", [treeOf("/shop", "wt/checkout"), treeOf("/shop", "fix/rounding", { files: ["src/rules/round.ts", "notes.txt"] }), { ...treeOf("/shop", "old-tag"), branch: "" }],
          { branches: ["main", "wt/checkout", "fix/rounding", "feat/gift-cards"], merged: ["wt/checkout"] }),
        "/notes": repoOf("/notes"), "/labs/weather": repoOf("/labs/weather"),
      },
      folders: { "/": ["labs", "notes", "shop"], "/labs": ["drafts", "weather"], "/labs/drafts": [] },
      workspaces: [{ id: "default", name: "Default" }, { id: "w-client00", name: "Client work" }], assign: { "/shop": "w-client00" }, last: "w-client00",
      cwd: { [IDS.longChat]: treeOf("/shop", "wt/checkout").path }, remotes: { "/shop": "example/shop" },
    },
    [IDS.laptop]: { repos: { "/shop": repoOf("/shop", [treeOf("/shop", "wt/checkout", { head: "2222222222" })]) }, workspaces: [{ id: "default", name: "Default" }] },
  };
}

/** `createDemoWorld` with projects. The same world, so its faults and switches work as they did. */
export function createProjectsDemo(o: MockWorldOptions & { paired?: DemoName[] } = {}): { world: MockWorld; projects: ReadonlyMap<string, MockProjects> } {
  const world = createDemoWorld(o);
  const specs = demoProjects();
  for (const [id, d] of world.desktops) specs[id] ??= { repos: Object.fromEntries(d.spec.projects.map((p) => [p, repoOf(p)])) };
  return { world, projects: addProjects(world, specs) };
}
