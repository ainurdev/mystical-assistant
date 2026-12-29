/**
 * Rivendell tasks for the mock desktops of contract/mock. Everything in it is made up.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. `withTasks(specs)` gives Studio three chats, one in a
 * worktree and one in a project no board links, before a world is made. `addTasks(world)` then stands in
 * front of each desktop's `handle`: who is let in and every fault of `world.lose` stay the mock desktop's own.
 * Run it after contract/projects' `addProjects`, whose checkouts it then uses; alone it has its own.
 * It answers four reads. Any other Rivendell route is a 501 for the next mock, so it goes with `addRivendellJobs` (#99) in
 * either order. `writes` keeps everything but a GET, and has to stay empty.
 * rivendellTasks.check.ts holds these answers to answers.json, which the real handlers wrote.
 */
import type { DesktopSpec, MockDesktop, Reply } from "../mock/desktop.ts";
import { DEMO_PAIRING, demoDesktops, IDS, type DemoName } from "../mock/fixtures.ts";
import { createMockWorld, type MockWorld, type MockWorldOptions } from "../mock/world.ts";

type Body = Record<string, any>;
interface Tree { path: string; branch: string; head: string; detached: boolean; is_main: boolean; rel: string | null }
export interface MockBoard { projects: Body[]; tasks: Body[] }

const BASE = "/home/you/work", T0 = Date.UTC(2026, 11, 25, 8) / 1000, RV = "https://rivendell.example", id = (n: number) => `7a5c${n.toString(16)}`.padEnd(32, "0");
export const TASK_CHATS = { main: id(1), worktree: id(2), unlinked: id(3) } as const;
export const TASK_BRANCH = "feat/SHOP-12-basket";
const TREE = `${BASE}/.worktrees/shop/feat-SHOP-12-basket`;
const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

const task = (n: number, name: string, more: Body = {}, project = "p-shop"): Body => ({
  id: `t-${n}`, key: `SHOP-${n}`, name, htmlUrl: `https://board.example/tasks/${n}`, url: `${RV}/projects/${project}/board?task=${n}`, projectName: "Shop board",
  column: "Backlog", dueDate: null, priority: null, assignees: [], mine: false, implementation: null, ...more });
const run = (status: string): Body => ({ id: `r-${status}`, status, createdAt: "2026-12-24T09:00:00Z", completedAt: status === "IN_PROGRESS" ? null : "2026-12-24T10:00:00Z" });
const robin = [{ id: "u1", name: "Robin" }], sam = [{ id: "u2", name: "Sam" }];
const demoBoards = (): Record<string, MockBoard> => copy({
  "sample/shop": { projects: [{ id: "p-shop", name: "Sample shop", url: `${RV}/projects/p-shop` }], tasks: [
    task(12, "Let a basket hold ten things", { column: "In progress", dueDate: "20261224", priority: "high", mine: true, assignees: robin }),
    task(13, "Say when a voucher has run out", { mine: true, assignees: robin, dueDate: "20261229" }),
    task(16, "Print the opening hours on the receipt, and leave them out on days when the shop is closed", { mine: true, assignees: robin, projectName: "Till board" }),
    task(14, "Round the totals", { key: null, implementation: run("COMPLETED"), assignees: sam }),
    task(17, "Sort the shelves by season", { implementation: run("IN_PROGRESS"), assignees: sam }),
    task(18, "Count the returns", { implementation: run("FAILED"), mine: true, assignees: robin }),
    task(19, "Show prices in two currencies", { assignees: sam, priority: "low" }),
    task(20, "Gift cards ⏸️ (deferred to spring)", {})] },
  "other/bank": { projects: [{ id: "p-bank", name: "Somebody else's bank", url: `${RV}/projects/p-bank` }], tasks: [task(90, "A task of another project", { key: "BANK-1", projectName: "Bank board", mine: true }, "p-bank")] },
});
const detail = (description: string | null, more: Body = {}): Body => ({ description, tasklist: null, createdBy: null, createdAt: null, estimateMinutes: null, tags: [], spec: null, ...more });
const demoDetails = (): Record<string, Body> => copy({
  "t-12": detail("A basket stops at nine. Make it ten, and say so before the eleventh.\n\n- Ten different things\n- Of one thing, 99 pieces\n\nA customer wrote: “I had to pay twice.”", { tasklist: "Basket", createdBy: "Robin", estimateMinutes: 90, tags: [{ name: "till", color: "#aabbcc" }] }),
  "t-13": detail("The spec stays in https://github.com/sample/shop/issues/43", { tasklist: "Vouchers", spec: { number: 43, url: "https://github.com/sample/shop/issues/43", title: "Vouchers that ran out", state: "OPEN", body: "Say it at the basket, not at the till." } }),
  "t-14": detail("See https://github.com/other/bank/issues/7", { spec: { number: 7, url: "https://github.com/other/bank/issues/7", title: "An issue of another project", state: "OPEN", body: "Its words." } }),
});

export function withTasks(specs: DesktopSpec[]): DesktopSpec[] {
  const chat = (cid: string, title: string, project: string, branch: string): DesktopSpec["chats"][number] => ({ chat: { id: cid, title, project, origin: "dashboard", created: T0 - 900, updated: T0 - 600, asked: T0 - 900, archived: 0, branch, agent: "claude",
    account: "", profile_id: null, node: "", missing: false, model: null, permission_mode: "auto", effort: null }, turns: [], events: [] });
  specs.find((d) => d.id === IDS.studio)?.chats.push(chat(TASK_CHATS.main, "Plan the basket", "/shop", "main"), chat(TASK_CHATS.worktree, "Bigger baskets", "/shop", TASK_BRANCH), chat(TASK_CHATS.unlinked, "Sort the notes", "/notes", "main"));
  return specs;
}

const ok = (body: object): Reply => ({ status: 200, body: copy(body) }), no = (status: number, error: string, more: object = {}): Reply => ({ status, body: { error, ...more } });

export class MockRivendell {
  /** Settings, Integrations: the whole integration, and its one connection. */
  installed = true; connected = true;
  /** Rivendell doesn't answer, or refuses the token. */
  trouble: null | "unreachable" | "token_rejected" = null;
  /** Project → its GitHub repository. */
  readonly repos = new Map<string, string | null>([["/shop", "sample/shop"], ["/notes", "sample/notes"], ["/labs/weather", null]]);
  boards = demoBoards();
  details = demoDetails();
  order: Body = { generatedAt: "2026-12-20T09:00:00Z", progress: { total: 2, done: 0 }, items: [{ id: "i1", title: "Vouchers first", priority: "high", links: [{ type: "TASK", id: "t-13", label: "SHOP-13", url: null }] }, { id: "i2", title: "A crash at the till", priority: "low", links: [{ type: "SENTRY_ISSUE", id: "s1", label: "TILL-1", url: "https://errors.example/1" }] }] };
  /** Branches with work no task covers. */
  readonly work = new Set<string>();
  /** Task → the chat here that ran it. */
  readonly ran = new Map<string, string>([["t-14", IDS.longChat]]);
  /** Chat → the folder it works in, where it isn't the project's own. */
  readonly cwd = new Map<string, string>([[TASK_CHATS.worktree, TREE]]);
  /** The branch of /shop's worktree. */
  branch = TASK_BRANCH;
  /** A second connection, which uses the same ids and keys for tasks of its own. */
  club: { board: MockBoard; details: Record<string, Body> } | null = null;
  /** What this desktop asked Rivendell, in order. */
  readonly asked: string[] = [];
  /** Everything but a GET that reached one of Rivendell's routes. */
  readonly writes: string[] = [];
  private readonly last = new Map<string, MockBoard>();
  private readonly soon: { sub: string; act: () => void }[] = [];

  constructor(desktop: MockDesktop) {
    const inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => {
      const [bare = "", search = ""] = path.split("?", 2), sub = bare.replace("/node/api/", "");
      const got = inner(from, method, path, sent);
      if (method === "GET" && /^sessions\/[^/]+$/.test(sub) && got.status === 200) {
        const b = got.body as { session: Body };
        return ok({ ...b, session: { ...b.session, cwd: this.cwd.get(b.session.id) ?? b.session.cwd ?? `${BASE}${b.session.project}` } });
      }
      if (got.status !== 501 || !(sub === "git/worktrees" || sub.startsWith("rivendell"))) return got;
      const level = desktop.device!.level, refused = no(403, `this device's access (${level}) doesn't include that`);
      const q = (k: string) => decodeURIComponent(new RegExp(`(?:^|&)${k}=([^&]*)`).exec(search)?.[1] ?? "");
      if (sub === "git/worktrees") return level === "run" ? refused : desktop.spec.projects.includes(q("project")) ? ok({ worktrees: this.trees(q("project")), merged: [] }) : no(400, "invalid project");
      if (level !== "admin") return refused;
      if (method !== "GET") this.writes.push(`${method} ${sub}`);
      if (method !== "GET" || !["rivendell/tasks", "rivendell/taskstate", "rivendell/task", "rivendell/todolist"].includes(sub)) return got;
      const i = this.soon.findIndex((s) => s.sub === sub);
      if (i >= 0) this.soon.splice(i, 1)[0]!.act();
      if (!this.installed) return no(404, "not installed");
      if (sub === "rivendell/tasks" || sub === "rivendell/taskstate") {
        if (!desktop.spec.projects.includes(q("project"))) return no(400, "invalid project");
        return sub === "rivendell/tasks" ? ok(this.tasks(q("project"))) : ok({ task: this.state(q("project"), q("branch")) });
      }
      const club = q("instance_id") === "c-club" ? this.club : null;
      if (!this.connected || (q("instance_id") !== "c-work" && !club)) return no(400, "that Rivendell connection is off", { code: "no_instance" });
      if (this.trouble === "unreachable") return no(502, "unreachable: made-up silence", { code: "unreachable" });
      if (this.trouble) return no(400, "Rivendell refused the token", { code: "token_rejected" });
      if (sub === "rivendell/todolist") { this.asked.push(`todolist ${q("project_id")}`); return ok({ todolist: q("project_id") === "p-shop" ? this.order : null }); }
      this.asked.push(`task ${q("task_id")}`);
      const known = club ? club.details[q("task_id")] ?? null : this.details[q("task_id")] ?? (Object.values(this.boards).some((b) => b.tasks.some((t) => t.id === q("task_id"))) ? detail(null) : null);
      return known ? ok(known) : no(400, "Task not found.", { code: "refused" });
    };
  }

  /** Once, right after the next request to this route was let in and before it is answered. */
  before(sub: "rivendell/tasks" | "rivendell/task" | "rivendell/taskstate" | "rivendell/todolist", act: () => void): void { this.soon.push({ sub, act }); }
  task(taskId: string): Body { return this.boards["sample/shop"]!.tasks.find((t) => t.id === taskId)!; }

  private trees(project: string): Tree[] {
    const at = (path: string, branch: string, is_main: boolean): Tree => ({ path, branch, head: "0000000000", detached: false, is_main, rel: path.slice(BASE.length) });
    return [at(`${BASE}${project}`, "main", true), ...(project === "/shop" ? [at(TREE, this.branch, false)] : [])];
  }
  /** bridge/rivendell.py tasks(): one repository. */
  private ask(repo: string): Body {
    const link = { instance_id: "c-work", instance: "Work", state: this.trouble === "token_rejected" ? "auth_error" : "connected", detail: this.trouble === "token_rejected" ? "HTTP 401" : "", connected_since: null, last_event_at: null, down_since: null, alert_at: null, attempt: 0, retry_at: null, last_test: null, features: [] };
    const out: Body = { instances: this.connected ? 1 : 0, projects: [], tasks: [], errors: [], links: this.connected ? [link] : [] };
    if (!this.connected) return out;
    if (this.trouble !== "token_rejected") this.asked.push(`tasks ${repo}`);
    if (this.trouble) out.errors.push({ instance_id: "c-work", instance: "Work", error: this.trouble, detail: this.trouble === "unreachable" ? "unreachable: made-up silence" : "HTTP 401" });
    else this.last.set(repo, copy(this.boards[repo] ?? { projects: [], tasks: [] }));
    const b = this.last.get(repo);
    for (const p of b?.projects ?? []) out.projects.push({ ...p, instance_id: "c-work" });
    for (const t of b?.tasks ?? []) { const { asks, ...rest } = t; out.tasks.push({ ...rest, instance_id: "c-work", session_id: this.ran.get(t.id) ?? null, stale: this.trouble !== null, run: asks ? { live: { line: "waiting", steps: 3, todos: null }, ask: { job_id: "j", request_id: "q", at: T0, question: "?", header: "?", options: [], simple: false } } : null }); }
    if (this.club && repo === "sample/shop") {
      this.asked.push(`tasks ${repo}`);
      out.instances = 2; out.links.push({ ...link, instance_id: "c-club", instance: "Club" });
      for (const p of this.club.board.projects) out.projects.push({ ...p, instance_id: "c-club" });
      for (const t of this.club.board.tasks) out.tasks.push({ ...t, instance_id: "c-club", session_id: null, stale: false, run: null });
    }
    return out;
  }
  /** The route: a repository no project links gets the tasks of every project. */
  private tasks(project: string): Body {
    const repo = this.repos.get(project) ?? null, one = repo ? this.ask(repo) : null;
    if (one && !(one.instances && !one.projects.length && !one.errors.length)) return { slug: repo, ...one };
    this.asked.push("projects");
    const all = Object.keys(this.boards).map((r) => this.ask(r));
    return { slug: repo, everywhere: true, instances: this.connected ? 1 : 0, links: all[0]?.links ?? [], projects: all.flatMap((a) => a.projects), errors: all.flatMap((a) => a.errors),
      tasks: all.flatMap((a) => a.tasks.map((t: Body) => ({ ...t, project_dir: a.projects.some((p: Body) => p.id === "p-shop") ? "/shop" : null }))) };
  }
  private state(project: string, branch: string): Body | null {
    const repo = this.repos.get(project), b = repo ? this.last.get(repo) ?? (this.ask(repo), this.last.get(repo)) : undefined;
    if (!b?.projects.length || !this.connected) return null;
    const key = /[A-Z]+-\d+/.exec(branch)?.[0] ?? null, t = b.tasks.find((x) => x.key === key), home = b.projects[0]!.url, base = { key, title: null, url: home, board_url: home, board: "Shop board" };
    return key ? { ...base, state: "linked", title: t?.name ?? null, url: t?.url ?? home, column: t ? t.column ?? "Backlog" : null } : this.work.has(branch) ? { ...base, state: "none" } : null;
  }
}

export function addTasks(world: MockWorld): Map<string, MockRivendell> {
  return new Map([...world.desktops].map(([key, d]) => [key, new MockRivendell(d)]));
}
export function createTasksDemo(o: MockWorldOptions = {}): { world: MockWorld; tasks: Map<string, MockRivendell> } {
  const world = createMockWorld(withTasks(demoDesktops()), o);
  for (const name of Object.keys(DEMO_PAIRING) as DemoName[]) if (name !== "tower") world.pairNow(IDS[name], DEMO_PAIRING[name].grant);
  return { world, tasks: addTasks(world) };
}
