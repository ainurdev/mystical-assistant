/**
 * Git and GitHub for the mock desktops of contract/mock.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. No git runs, no repository is there and
 * nothing goes to a network: a checkout here is a list of made-up rows that the made-up writes
 * move around. `addGit(world)` stands in front of each desktop's `handle`, so who is let in, over
 * which network, and every fault of `world.lose` stay the mock desktop's own. It can go on top of
 * contract/projects/mock.ts: that one's list of worktrees then leads, and this one adds what is in
 * them. The ordinary write routes are here as the real ones are, with all they don't check, though
 * the client never calls them: that is how a check can show what it is kept from. `checked` turns
 * on the proposed one (shared/git/proposed.ts), which no desktop has. git.check.ts holds the statuses, words and fields to answers.json, which the bridge's own
 * handlers wrote, and the fallback to the main checkout is modelled because it is the danger.
 */
import type { Level } from "../../shared/node/index.ts";
import { GIT_ROUTES, type AgentLevel, type BranchWire, type CommitWire, type FileWire, type GraphWire, type GitStore, type IssuesWire, type PrWire, type ProposedChecked, type ReceiptWire, type TreeWire } from "../../shared/git/index.ts";
import type { MockDesktop, Reply } from "../mock/desktop.ts";
import { createDemoWorld, IDS, type DemoName } from "../mock/fixtures.ts";
import type { MockWorld, MockWorldOptions } from "../mock/world.ts";

const BASE = "/home/you/work", T0 = Date.UTC(2026, 11, 25, 8) / 1000;
const LEVELS: Level[] = ["run", "work", "admin"];
type Body = Record<string, unknown>;
/** What a client is handed to write at all. Only here: the app has none to hand in. */
export const PROPOSED: ProposedChecked = { route: "git/checked" };
/** The desktop's ordinary writes, which hold nothing to what was seen. */
const LOOSE = ["git/op", "git/commit", "git/push", "git/pull", "git/merge-upstream", "git/update-base", "git/undo-commit", "github/pr"];
const SUB: Record<string, string> = { stage: "git/op", unstage: "git/op", discard: "git/op", commit: "git/commit", push: "git/push", pull: "git/pull", merge: "git/merge-upstream", update: "git/update-base", undo: "git/undo-commit", pr: "github/pr" };
/** The phone's storage, which outlives a client. */
export function mockStore(): GitStore & { rows: Map<string, string>; broken: boolean } {
  const rows = new Map<string, string>();
  const it = { rows, broken: false, async getItem(k: string) { if (it.broken) throw new Error("storage"); return rows.get(k) ?? null; }, async setItem(k: string, v: string) { if (it.broken) throw new Error("storage"); rows.set(k, v); } };
  return it;
}

export interface MockFile extends FileWire { diff: string }
export interface MockCommit { sha: string; subject: string; body?: string; ts: number; files: { name: string; mark: string; add: number; del: number; diff: string }[] }
export interface MockCheckout {
  path: string;
  /** "" on no branch. */
  branch: string;
  files: MockFile[];
  /** Newest first. The last is one its base has too. */
  commits: MockCommit[];
  upstream: string;
  /** How many of `commits` the remote lacks. */
  ahead: number;
  /** What the remote has and this checkout lacks, as of the last fetch. */
  incoming: CommitWire[];
  /** What the next fetch finds. */
  waiting: CommitWire[];
  /** Files a merge of `incoming` would clash in. Null: this git can't try. */
  clash: string[] | null;
  /** The base's commits this one lacks. */
  baseBehind: number;
  /** Files a merge of the base would clash in. */
  baseClash: string[];
  /** Other names on the newest commit, as `git log` shows them. */
  refs: string[];
  pr: PrWire | null;
  /** Git can't read it: it looks clean, and names no branch. */
  broken: boolean;
}
export interface MockRepo { main: MockCheckout; trees: MockCheckout[]; base: string; origin: boolean; issues: IssuesWire["issues"]; /** `gh` is signed in there. */ gh: boolean; /** When it last asked the remote, seconds: one time for all worktrees. */ fetched: number | null }

const sha = (n: number) => (n * 0x9e3779b1 >>> 0).toString(16).padStart(8, "0").repeat(5);
const patch = (path: string, body: string[], head: string[] = []) => [`diff --git a/${path} b/${path}`, ...head, `--- a/${path}`, `+++ b/${path}`, ...body, ""].join("\n");
export const fileOf = (path: string, xy: string, add: number, del: number, more: Partial<MockFile> = {}): MockFile => ({ path, status: xy === "??" ? "?" : xy.replace(".", "")[0]!, add, del, x: xy[0]!, y: xy[1]!,
  diff: patch(path, ["@@ -1,3 +1,3 @@", " export const rules = [", ...Array.from({ length: Math.min(del, 40) }, (_, i) => `-  old(${i + 1}),`), ...Array.from({ length: Math.min(add, 40) }, (_, i) => `+  rule(${i + 1}),`), " ];"], xy === "??" ? ["new file mode 100644"] : []), ...more });
export const commitOf = (n: number, subject: string, files = [fileOf("src/basket.ts", "M.", 2, 1)]): MockCommit => ({ sha: sha(n), subject, ts: T0 - n * 60, files: files.map((f) => ({ name: f.path, mark: f.status, add: f.add, del: f.del, diff: f.diff })) });
export const checkoutOf = (path: string, branch: string, more: Partial<MockCheckout> = {}): MockCheckout =>
  ({ path, branch, files: [], commits: [commitOf(900, "Start")], upstream: branch ? `origin/${branch}` : "", ahead: 0, incoming: [], waiting: [], clash: [], baseBehind: 0, baseClash: [], refs: [], pr: null, broken: false, ...more });
export const treeOf = (project: string, branch: string, more: Partial<MockCheckout> = {}): MockCheckout =>
  checkoutOf(`${BASE}/.worktrees/${project.split("/").pop()}/${branch.replace(/[^A-Za-z0-9._-]+/g, "-")}`, branch, more);
export const repoOf = (project: string, trees: MockCheckout[] = [], more: Partial<MockRepo> = {}): MockRepo => ({ main: checkoutOf(`${BASE}${project}`, "main"), trees, base: "main", origin: true, issues: [], gh: true, fetched: T0 - 600, ...more });
export const prOf = (head: string, more: Partial<PrWire> = {}): PrWire => ({ number: 12, title: "Round totals once", url: "https://github.com/example/shop/pull/12", state: "OPEN", base: "main", head, sha: sha(1), draft: false, additions: 12, deletions: 4,
  conflicts: false, checks: [], passed: 0, failed: 0, running: 0, total: 0, decision: "", requested: [], reviews: [], review: null, status: "ready", ...more });

const ok = (body: unknown): Reply => ({ status: 200, body });
const no = (status: number, error: string): Reply => ({ status, body: { error } });
const done = (output = ""): Reply => ok({ ok: true, output });
const failed = (output: string, more: object = {}): Reply => ok({ ok: false, output, ...more });
const short = (c: MockCommit): CommitWire => ({ sha: c.sha.slice(0, 7), subject: c.subject, ts: c.ts });
const keyOf = (path: string) => path.slice(BASE.length);

export class MockGit {
  readonly desktop: MockDesktop;
  readonly repos: Map<string, MockRepo>;
  /** Every write that ran, and the folder it ran in: how a silent move to the main checkout shows. */
  readonly ran: { what: string; folder: string; paths?: string[] }[] = [];
  /** What the agent may do, by its narrowest scope. */
  level: AgentLevel = "ask";
  /** COMMIT MESSAGES in its AI settings. */
  drafts = true;
  /** This desktop has the proposed checked write. No real one does. */
  checked = false;
  /** Checked writes done, by their id: the same id again gets the same answer. */
  private readonly ids = new Map<string, Reply>();
  /** Chat id → the folder it works in. Without one the chat isn't known to git/inspect. */
  readonly works = new Map<string, string>();
  readonly receipts = new Map<string, ReceiptWire>();
  /** The next write answers this in place of doing it: git's own words, or "git timed out". */
  private refusals: { words: string; act: boolean }[] = [];
  private races: (() => void)[] = [];
  private made = 0;
  private readonly inner: (method: string, sub: string) => Reply;

  constructor(desktop: MockDesktop, repos: Record<string, MockRepo>) {
    this.desktop = desktop;
    this.repos = new Map(Object.entries(repos));
    const inner = desktop.handle.bind(desktop);
    let from: Parameters<MockDesktop["handle"]>[0] = { deviceId: "", route: "lan" };
    this.inner = (method, sub) => inner(from, method, `/node/api/${sub}`, undefined);
    desktop.handle = (who, method, path, sent) => {
      from = who;
      const got = inner(who, method, path, sent), [bare = "", search = ""] = path.split("?", 2), sub = bare.replace("/node/api/", "");
      const route = sub === PROPOSED.route ? (this.checked ? { level: "work" as Level } : null) : method === "POST" && LOOSE.includes(sub) ? { level: "work" as Level } : GIT_ROUTES.find((r) => r.method === method && r.path === sub);
      if (route === null) return LEVELS.indexOf(desktop.device!.level) < 1 ? no(403, `this device's access (${desktop.device!.level}) doesn't include that`) : no(404, "not found");
      if (!route || (got.status !== 501 && got.status !== 200 && got.status !== 400)) return got;
      const level = desktop.device!.level;
      if (LEVELS.indexOf(level) < LEVELS.indexOf(route.level)) return no(403, `this device's access (${level}) doesn't include that`);
      if (desktop.lacks.has(sub) || desktop.lacks.has(sub.split("/")[0]!)) return no(404, "not found");
      const q = new Map(search.split("&").filter(Boolean).map((p) => [p.slice(0, p.indexOf("=")), decodeURIComponent(p.slice(p.indexOf("=") + 1))] as const));
      const body = (sent ?? {}) as Body;
      return sub === PROPOSED.route ? (method === "GET" ? this.markOf(q.get("project")) : this.writeChecked(body)) : method === "GET" ? this.look(sub, q) : this.write(sub, body);
    };
  }

  // ── At the desktop ─────────────────────────────────────────────────────────

  at(project: string, branch: string): MockCheckout {
    const r = this.repos.get(project), t = r && [r.main, ...r.trees].find((x) => x.branch === branch);
    if (!t) throw new Error(`the mock has no checkout on ${branch}`);
    return t;
  }
  /** Somebody there removes a worktree. */
  removeThere(project: string, branch: string): void { const r = this.repos.get(project)!; r.trees = r.trees.filter((t) => t.branch !== branch); }
  /** The next write is refused, or ("git timed out") stops being waited for. `act`: it is done all the same. */
  refuse(words: string, act = false): void { this.refusals.push({ words, act }); }
  /** Right before the next write is looked at, somebody there does this. */
  race(act: () => void): void { this.races.push(act); }

  // ── The routes ─────────────────────────────────────────────────────────────

  /** The project's checkouts, main first; the list of contract/projects/mock.ts leads where it is there. */
  private trees(project: string): { tree: MockCheckout; wire: TreeWire }[] {
    const r = this.repos.get(project), listed = this.inner("GET", `git/worktrees?project=${encodeURIComponent(project)}`);
    const own = (t: MockCheckout, main: boolean): TreeWire => ({ path: t.path, branch: t.branch, head: t.commits[0]!.sha.slice(0, 10), detached: !t.branch, is_main: main, rel: keyOf(t.path) });
    if (listed.status !== 200) return r ? [r.main, ...r.trees].map((tree, i) => ({ tree, wire: own(tree, !i) })) : [];
    return (listed.body as { worktrees: TreeWire[] }).worktrees.map((w) => {
      let tree: MockCheckout | undefined = (r ? [r.main, ...r.trees] : []).find((t) => t.path === w.path);
      if (!tree) { tree = checkoutOf(w.path, w.branch); if (r) r.trees.push(tree); }
      return { tree, wire: { ...own(tree, w.is_main), rel: w.rel } };
    });
  }
  /** The bridge's _worktree_cwd: the folder named, or the branch's checkout, or else the folder named after all. */
  private folder(project: unknown, branch: unknown): { repo: MockRepo; tree: MockCheckout } | null {
    for (const [key, repo] of this.repos) {
      const all = this.trees(key), named = all.find((t) => t.wire.rel === project)?.tree;
      if (named) return { repo, tree: (branch ? all.find((t) => t.tree.branch === branch)?.tree : undefined) ?? named };
    }
    return null;
  }

  private look(sub: string, q: ReadonlyMap<string, string>): Reply {
    if (sub === "git-level") return ok({ level: this.level, source: "default", levels: ["off", "ask", "commit", "push"], default: "ask", machine: null, project: null, chat: null, project_key: q.get("project") ?? null });
    if (sub === "git/inspect") {
      const id = q.get("session") ?? "", folder = this.works.get(id);
      if (!folder || (this.desktop.device!.level !== "admin" && !this.madeHere(id))) return no(404, "No such chat.");
      const at = [...this.repos.keys()].flatMap((k) => this.trees(k)).find((t) => t.tree.path === folder);
      if (!at) return no(409, "Checkout unavailable. It may have moved or been removed.");
      if (q.has("receipt")) return ok({ receipt: this.receipts.get(id) ?? null });
      const t = at.tree;
      return ok({ tree: at.wire.rel, main: at.wire.is_main, branch: t.branch || "(detached)", dirty: t.files.length, upstream: t.upstream, behind: t.incoming.length, local: t.ahead, shipped: 0, base: "origin/main" });
    }
    const at = this.folder(q.get("project"), q.get("branch"));
    if (!at) return no(400, "invalid project");
    const { repo, tree: t } = at, path = q.get("path");
    switch (sub) {
      case "git/worktrees": return ok({ worktrees: this.trees(q.get("project")!).map((x) => x.wire), merged: [] });
      case "git": {
        const files = t.broken ? [] : t.files.map(({ diff: _, ...f }) => f);
        return ok({ is_repo: true, branch: t.broken ? "" : t.branch || "(detached)", upstream: t.upstream, ahead: t.upstream ? t.ahead : 0, behind: t.incoming.length, dirty: files.length, files, fetched_at: repo.fetched,
          ...(t.branch && !t.upstream ? { unpublished: repo.origin ? t.ahead : null } : {}) });
      }
      case "git/ledger": {
        const own = t.branch === repo.base, ref = own ? "" : `${repo.origin ? "origin/" : ""}${repo.base}`, mine = t.commits.length - 1;
        return ok({ base: ref ? repo.base : "", ref, ahead: ref ? mine : 0, behind: ref ? t.baseBehind : 0, shipped: ref && t.upstream ? t.commits.slice(t.ahead, mine).map(short) : [], shipped_n: ref && t.upstream ? mine - t.ahead : 0,
          local: t.upstream || ref ? t.commits.slice(0, t.upstream ? t.ahead : mine).map(short) : [], branches: this.branches(repo).filter((b) => b !== t.branch) });
      }
      case "git/incoming": return ok({ commits: t.incoming, clash: t.ahead && t.incoming.length ? t.clash : null });
      case "git/diff": return ok({ path, diff: t.files.find((f) => f.path === path || f.old_path === path)?.diff ?? "" });
      case "git/log": {
        const all = [t, ...[repo.main, ...repo.trees].filter((x) => x !== t)], rows = new Map<string, GraphWire>();
        for (const x of all) x.commits.forEach((c, i) => {
          const refs = i ? [] : [x === t ? `HEAD -> ${x.branch}` : x.branch, ...x.refs].filter(Boolean), had = rows.get(c.sha);
          if (had) had.refs.push(...refs);
          else rows.set(c.sha, { sha: c.sha, parents: x.commits[i + 1] ? [x.commits[i + 1]!.sha] : [], author: "Sample", ts: c.ts, refs, subject: c.subject });
        });
        return ok({ commits: [...rows.values()].sort((a, b) => b.ts - a.ts).slice(0, Number(q.get("limit") ?? 200)) });
      }
      case "git/show": {
        const id = q.get("sha") ?? "", i = t.commits.findIndex((c) => id && c.sha.startsWith(id)), c = t.commits[i] ?? repo.trees.flatMap((x) => x.commits).find((x) => id && x.sha.startsWith(id));
        if (path) return ok({ path, diff: c?.files.find((f) => f.name === path)?.diff ?? "" });
        if (!c) return ok({ ok: false });
        const parent = t.commits[i + 1], refs = i === 0 ? [`HEAD -> ${t.branch}`, ...t.refs] : [];
        return ok({ ok: true, sha: c.sha, parents: parent ? [parent.sha] : [], author: "Sample", email: "sample@example.com", ts: c.ts, committer: "Sample", cts: c.ts, refs, subject: c.subject, body: c.body ?? "",
          files: c.files.map(({ diff: _, ...f }) => f), add: c.files.reduce((n, f) => n + f.add, 0), del: c.files.reduce((n, f) => n + f.del, 0) });
      }
      case "git/branchstatus": {
        const rows: BranchWire[] = [repo.main, ...repo.trees].map((x) => ({ name: x.branch, at: x.commits[0]!.ts, subject: x.commits[0]!.subject, sha: x.commits[0]!.sha, target: x.branch === repo.base ? "" : repo.base, ahead: x.commits.length - 1, behind: x.baseBehind, merged: false,
          clash: x.baseClash, upstream: x.upstream, unpushed: x.upstream ? x.ahead : null, worktree: x.path, main: x === repo.main, dirty: x.files.length }));
        return ok({ base: repo.base, branches: rows, picks: {} });
      }
      case "github/pr/status": {
        const x = [repo.main, ...repo.trees].find((y) => y.branch === q.get("branch"));
        return ok({ pr: repo.gh && x?.branch !== repo.base ? x?.pr ?? null : null, pinged: [], checked: T0 });
      }
      default: return ok(!repo.origin ? { has_remote: false, slug: null, gh_ok: false, error: "", open_count: 0, closed_count: 0, issues: [] }
        : !repo.gh ? { has_remote: true, slug: "example/shop", gh_ok: false, error: "gh isn't signed in", open_count: 0, closed_count: 0, issues: [] }
          : { has_remote: true, slug: "example/shop", gh_ok: true, error: "", open_count: repo.issues.length, closed_count: 3, issues: repo.issues });
    }
  }
  private branches(r: MockRepo): string[] { return [r.main, ...r.trees].map((t) => t.branch).filter(Boolean); }
  private madeHere(id: string): boolean {
    const page = this.inner("GET", `sessions/${id}`).body as { session?: { origin?: string } };
    return page.session?.origin === `node:${this.desktop.device!.id}`;
  }

  private write(sub: string, body: Body): Reply {
    this.races.splice(0).forEach((act) => act());
    const at = this.folder(body.project, body.branch);
    if (!at) return no(400, "invalid project");
    if (sub === "git/commit" && !String(body.message ?? "").trim()) return no(400, "empty commit message");
    if (sub === "git/op" && !["stage", "unstage", "discard"].includes(String(body.op))) return no(400, "unknown op");
    if (sub === "git/commit-message") {
      if (!this.drafts) return no(403, "commit messages are switched off in the AI tab");
      this.ran.push({ what: "commit-message", folder: at.tree.path, paths: body.paths as string[] });
      return ok({ message: "fix(basket): round the total once" });
    }
    const stop = this.refusals.shift();
    if (stop && !stop.act) return failed(stop.words, sub === "github/pr" ? { url: "", number: null } : {});
    const got = this.effect(sub, body, at.repo, at.tree);
    return stop ? failed(stop.words, sub === "github/pr" ? { url: "", number: null } : {}) : got;
  }

  /** Everything a write can depend on, content too, as one short text. */
  private mark(t: MockCheckout): string {
    let h = 0x811c9dc5;
    for (const c of JSON.stringify([t.path, t.branch, t.commits[0]!.sha, t.files, t.upstream, t.ahead, t.incoming, t.baseBehind, t.pr?.number])) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
    return `m${h.toString(16).padStart(8, "0")}`;
  }
  private markOf(project: unknown): Reply {
    const at = this.folder(project, "");
    return at ? ok({ mark: this.mark(at.tree), branch: at.tree.branch, head: at.tree.commits[0]!.sha.slice(0, 10) }) : no(400, "invalid project");
  }
  /** Checks and does it in one step: nothing can come between, as in the proposal. */
  private writeChecked(b: Body): Reply {
    const had = this.ids.get(String(b.id));
    if (had) return had;
    this.races.splice(0).forEach((act) => act());
    const at = this.folder(b.project, ""), sub = SUB[String(b.do)];
    if (!at) return no(400, "invalid project");
    if (!sub) return no(400, "unknown op");
    const { repo, tree: t } = at;
    if (t.path !== b.path || t.branch !== b.branch || !t.commits[0]!.sha.startsWith(String(b.head)) || this.mark(t) !== b.mark) return no(409, "changed");
    const stop = this.refusals.shift(), pr = sub === "github/pr" ? { url: "", number: null } : {};
    const body: Body = { ...b, op: b.do, ...(b.do === "commit" && b.what === "staged" ? { paths: undefined } : {}) };
    const waiting = b.do === "pull" ? t.waiting.splice(0) : [];      // exactly the reviewed commits, no fetch first
    const got = stop && !stop.act ? failed(stop.words, pr) : this.effect(sub, body, repo, t);
    t.waiting.push(...waiting);
    const reply: Reply = { ...(stop?.act ? failed(stop.words, pr) : got) };
    reply.body = { ...(reply.body as Body), checked: true, id: b.id };
    if (reply.status === 200) this.ids.set(String(b.id), reply);
    return reply;
  }

  private effect(sub: string, body: Body, repo: MockRepo, t: MockCheckout): Reply {
    const paths = (body.paths as string[] | undefined)?.slice(0, 500);
    this.ran.push({ what: sub === "git/op" ? String(body.op) : sub.replace(/^git(hub)?\//, ""), folder: t.path, ...(paths ? { paths } : {}) });
    const add = (subject: string, files: MockFile[]) => { t.commits.unshift({ ...commitOf(0, subject.trim().split(/\n\s*\n/)[0]!.replace(/\s*\n\s*/g, " "), files), sha: sha(1000 + ++this.made), ts: T0 + this.made }); t.ahead++; t.refs = []; };
    const on = (f: MockFile) => !paths || paths.includes(f.path);
    switch (sub) {
      case "git/op":
        if (!paths?.length) return failed("no files selected");
        if (body.op === "stage") {
          const both = t.files.find((f) => f.x === "?" && f.old_path && paths.includes(f.path) && paths.includes(f.old_path));
          if (both) { t.files = t.files.filter((f) => f.path !== both.old_path); Object.assign(both, { x: "R", y: ".", status: "R" }); }
          for (const f of t.files) if (on(f) && f !== both) Object.assign(f, f.x === "?" ? { x: "A", y: ".", status: "A" } : { x: f.x === "." ? f.y : f.x, y: "." });
        } else if (body.op === "unstage") {
          for (const f of t.files) if (on(f)) Object.assign(f, f.x === "A" ? { x: "?", y: "?", status: "?" } : { y: f.x === "R" ? f.y : f.x, x: "." });
        } else t.files = t.files.filter((f) => { if (!on(f)) return true; if (f.x === "." || f.x === "?") return false; f.y = "."; return true; });
        return done();
      case "git/commit": {
        const staged = t.files.filter((f) => f.x !== "." && f.x !== "?"), went = paths ? t.files.filter(on) : staged.length ? staged : t.files;
        if (!went.length) return failed("nothing to commit, working tree clean");
        add(String(body.message), went);
        t.files = t.files.filter((f) => !went.includes(f) || (!paths && f.y !== "." && f.x !== "?" && staged.length)).map((f) => (went.includes(f) ? Object.assign(f, { x: "." }) : f));
        return done(`[${t.branch} ${t.commits[0]!.sha.slice(0, 7)}] ${t.commits[0]!.subject}\n ${went.length} files changed`);
      }
      case "git/push":
        if (t.incoming.length || t.waiting.length) return failed(` ! [rejected]        ${t.branch} -> ${t.branch} (fetch first)\nerror: failed to push some refs`);
        t.ahead = 0; t.upstream = t.upstream || `origin/${t.branch}`;
        return done("To github.com:example/shop.git");
      case "git/fetch": repo.fetched = T0 + ++this.made; t.incoming = [...t.waiting.splice(0), ...t.incoming]; return done();
      case "git/pull":
        t.incoming = [...t.waiting.splice(0), ...t.incoming];
        if (t.ahead) return failed("fatal: Not possible to fast-forward, aborting.");
        t.commits.unshift(...t.incoming.splice(0).map((c, i) => ({ ...commitOf(0, c.subject), sha: sha(2000 + i), ts: c.ts })));
        return done("Fast-forward");
      case "git/merge-upstream":
        if (t.clash?.length) return failed("Merging would clash, so nothing was changed.", { clash: t.clash });
        t.incoming = []; add(`Merge remote-tracking branch '${t.upstream}'`, []);
        return ok({ ok: true, output: "Merge made by the 'ort' strategy.", clash: [] });
      case "git/update-base":
        if (body.base !== repo.base) return no(400, "invalid project or base");
        if (t.baseClash.length) return failed("Merging would clash, so nothing was changed.", { clash: t.baseClash });
        t.baseBehind = 0; add(`Merge remote-tracking branch 'origin/${repo.base}'`, []);
        return ok({ ok: true, output: "Merge made by the 'ort' strategy.", clash: [] });
      case "git/undo-commit": {
        if (t.commits.length < 2) return failed("Only a plain commit with a parent can be undone here.");
        if (t.upstream && !t.ahead) return failed("That commit is already on origin, so it stays.");
        const c = t.commits.shift()!; t.ahead--;
        for (const f of c.files) { const has = t.files.find((x) => x.path === f.name); if (has) has.x = f.mark; else t.files.push(fileOf(f.name, `${f.mark}.`, f.add, f.del, { diff: f.diff })); }
        return done();
      }
      default: {      // github/pr: the push first, whatever GitHub says after it
        t.ahead = 0; t.upstream = t.upstream || `origin/${t.branch}`;
        if (!repo.gh) return failed("gh isn't signed in", { url: "", number: null });
        t.pr = prOf(t.branch, { title: String(body.title), number: 13, url: "https://github.com/example/shop/pull/13", base: String(body.base), status: "running", running: 1, total: 1, checks: [{ name: "test", workflow: "CI", state: "run", url: "", started: "", completed: "" }] });
        return ok({ ok: true, output: t.pr.url, url: t.pr.url, number: t.pr.number });
      }
    }
  }
}

/** Gives every desktop of a mock world its git. Call it once, after `addProjects` where that is used. */
export function addGit(world: MockWorld, specs: Record<string, Record<string, MockRepo>> = {}): ReadonlyMap<string, MockGit> {
  return new Map([...world.desktops].map(([id, d]) => [id, new MockGit(d, specs[id] ?? Object.fromEntries(d.spec.projects.map((p) => [p, repoOf(p)])))]));
}

/** Studio's /shop has one of everything; Laptop's has the same names and nothing in common with it. */
export function demoGit(): Record<string, Record<string, MockRepo>> {
  const moved = "src/rules/cents.ts", old = "src/cents.ts";
  const review = { by: "robin", at: "2026-12-25T07:40:00Z", body: "Round at the end, not per line.", comments: [{ path: "src/round.ts", line: 14, body: "This rounds twice." }] };
  const log = "FAIL src/round.test.ts\n  expected 10.05\n  received 10.04";
  return {
    [IDS.studio]: {
      "/shop": repoOf("/shop", [
        treeOf("/shop", "fix/rounding", { commits: [commitOf(1, "test: a basket with cents"), commitOf(900, "Start")], ahead: 1, files: [
          fileOf("src/basket.ts", "M.", 12, 3), fileOf("src/round.ts", "MM", 4, 1), fileOf("notes.txt", "??", 2, 0),
          fileOf(old, ".D", 0, 0, { new_path: moved }), fileOf(moved, "??", 1, 0, { old_path: old, diff: `diff --git a/${old} b/${moved}\nrename from ${old}\nrename to ${moved}\n--- a/${old}\n+++ b/${moved}\n@@ -1 +1,2 @@\n export const cents = 100;\n+export const half = 50;\n` }),
        ] }),
        treeOf("/shop", "wt/checkout", { commits: [commitOf(2, "feat: the checkout page"), commitOf(3, "feat: a form for the address"), commitOf(900, "Start")], ahead: 1, baseBehind: 2,
          pr: prOf("wt/checkout", { title: "Checkout page", status: "failing", failed: 1, passed: 1, total: 2, decision: "CHANGES_REQUESTED", review, reviews: [{ by: "robin", state: "CHANGES_REQUESTED", at: review.at }],
            checks: [{ name: "test", workflow: "CI", state: "fail", url: "https://github.com/example/shop/actions/runs/1/job/2", started: "2026-12-25T07:30:00Z", completed: "2026-12-25T07:31:00Z", log }, { name: "lint", workflow: "CI", state: "pass", url: "", started: "2026-12-25T07:30:00Z", completed: "2026-12-25T07:31:00Z" }] }) }),
        treeOf("/shop", "feat/gift-cards", { commits: [commitOf(4, "feat: gift cards"), commitOf(900, "Start")], ahead: 1, upstream: "" }),
        treeOf("/shop", "wt/both-moved", { commits: [commitOf(5, "feat: a longer receipt"), commitOf(900, "Start")], ahead: 1, incoming: [{ sha: "c3c3c3c", subject: "Tidy the readme", ts: T0 - 300 }] }),
        treeOf("/shop", "wt/clash", { commits: [commitOf(6, "feat: other totals"), commitOf(900, "Start")], ahead: 1, incoming: [{ sha: "c4c4c4c", subject: "Change the totals", ts: T0 - 200 }], clash: ["src/round.ts"] }),
      ], { issues: [{ number: 7, title: "Totals are off by a cent", url: "https://github.com/example/shop/issues/7", updated: "2026-12-24T08:00:00Z", body: "Buy three of anything.", labels: [{ name: "bug", color: "d73a4a" }] }] }),
      "/notes": repoOf("/notes", [], { origin: false, main: checkoutOf(`${BASE}/notes`, "main", { upstream: "" }) }),
      "/labs/weather": repoOf("/labs/weather", [], { main: checkoutOf(`${BASE}/labs/weather`, "main", { incoming: [{ sha: "c5c5c5c", subject: "Name the winds", ts: T0 - 100 }] }) }),
    },
    [IDS.laptop]: { "/shop": repoOf("/shop", [treeOf("/shop", "fix/rounding", { commits: [commitOf(50, "Another desktop's own commit"), commitOf(900, "Start")], ahead: 1 })]) },
  };
}

/** `createDemoWorld` with git. The same world, so its faults and switches work as they did. */
export function createGitDemo(o: MockWorldOptions & { paired?: DemoName[]; /** Studio and Laptop have the proposed checked write. */ checked?: boolean } = {}): { world: MockWorld; git: ReadonlyMap<string, MockGit> } {
  const world = createDemoWorld(o), specs = demoGit();
  for (const [id, d] of world.desktops) specs[id] ??= Object.fromEntries(d.spec.projects.map((p) => [p, repoOf(p)]));
  const git = addGit(world, specs), studio = git.get(IDS.studio)!;
  for (const g of git.values()) g.checked = o.checked ?? false;
  studio.works.set(IDS.longChat, studio.at("/shop", "fix/rounding").path);
  studio.receipts.set(IDS.longChat, { kind: "commit", count: 1, sha: commitOf(1, "").sha.slice(0, 7), ts: T0 - 60 });
  return { world, git };
}
