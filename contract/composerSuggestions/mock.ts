/**
 * What a composer can be offered on a pretend desktop: commands, files and names in code.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. Everything here is invented.
 *
 * `MockSuggestions` stands in front of one desktop's `handle`. It answers the three routes nobody else has, in
 * the shape real_answers.py recorded, the desktop's fall back to the main checkout included. A chat's folder and
 * the worktrees are its own only where no other mock has them: with `addProjects` (#70) on the world first, they are
 * that one's.
 */
import type { MockDesktop, Reply } from "../mock/desktop.ts";
import type { Level } from "../../shared/node/wire.ts";

const BASE = "/home/you/work", LEVELS: Level[] = ["run", "work", "admin"];
export interface MockTree { path: string; branch: string; detached: boolean; is_main: boolean; rel: string | null; head: string }
export const treeAt = (project: string, branch: string, more: Partial<MockTree> = {}): MockTree => {
  const path = more.path ?? (more.is_main ? `${BASE}${project}` : `${BASE}/.worktrees/${project.slice(1)}/${branch.replace(/[^\w.-]+/g, "-")}`);
  return { path, branch, detached: !branch, is_main: false, rel: path.slice(BASE.length), head: "c0ffee1234", ...more };
};
export interface MockCheckout { files: string[]; ignored?: string[]; names?: { name: string; file: string }[] }

const FILES = [".github/checks.yml", "README.md", "docs/basket-rules.md", "src/basket.ts", "src/rules/round.ts", "src/rules/stock.ts", "src/ui/BasketRow.tsx", "tests/basket.ts"];
const NAMES = [{ name: "addItem", file: "src/basket.ts" }, { name: "BasketTotal", file: "src/basket.ts" }, { name: "roundHalf", file: "src/rules/round.ts" }, { name: "stockLeft", file: "src/rules/stock.ts" }];
export const COMMANDS = [
  { name: "ship-shop", description: "Check the shop and write its release notes", scope: "project" },
  { name: "tidy-up", description: "Tidy only what this chat changed", scope: "user" },
  { name: "sample-pack:review", description: "Read the change as somebody new to it", scope: "plugin" },
  { name: "compact", description: "Compact the conversation to reclaim context", scope: "builtin" },
  { name: "code-review", description: "Review the current diff for bugs and cleanups", scope: "builtin" },
  { name: "goal", description: "Keep this session working until <objective> is true", scope: "builtin" },
];

export class MockSuggestions {
  /** Project → its checkouts, where no other mock lists them. */
  readonly trees = new Map<string, MockTree[]>();
  /** Folder → what is in it. Any other folder has FILES, a worktree with its own file more. */
  readonly checkouts = new Map<string, MockCheckout>();
  /** Chat → fields over its row: `cwd`, `work_cwd`, `project`, … */
  readonly rows = new Map<string, Record<string, unknown>>();
  commands: unknown = COMMANDS;
  /** Once each, right before the nth request from now is answered. */
  readonly soon: { in: number; act: () => void }[] = [];

  constructor(desktop: MockDesktop) {
    const inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent): Reply => {
      for (const s of [...this.soon]) if (s.in-- <= 0) { this.soon.splice(this.soon.indexOf(s), 1); s.act(); }
      const got = inner(from, method, path, sent), [bare = "", search = ""] = path.split("?", 2), sub = bare.replace("/node/api/", "");
      const row = (got.body as { session?: Record<string, unknown> } | null)?.session;
      if (got.status === 200 && row && sub.startsWith("sessions/")) return { ...got, body: { ...(got.body as object), session: { cwd: `${BASE}${String(row.project)}`, work_cwd: null, ...row, ...this.rows.get(String(row.id)) } } };
      if (got.status !== 501 || method !== "GET") return got;
      const need: Level | undefined = ({ "git/worktrees": "work", "files/tree": "work", "complete/symbols": "work", commands: "admin" } as const)[sub], level = desktop.device!.level;
      if (!need) return got;
      if (LEVELS.indexOf(level) < LEVELS.indexOf(need)) return { status: 403, body: { error: `this device's access (${level}) doesn't include that` } };
      if (desktop.lacks.has(sub.split("/")[0]!)) return { status: 404, body: { error: "not found" } };
      const q = new Map(search.split("&").map((p) => { const [k = "", v = ""] = p.split("="); return [k, decodeURIComponent(v)] as const; })), project = q.get("project") ?? "";
      if (sub === "commands") return { status: 200, body: { commands: this.commands } };
      if (sub === "git/worktrees") return { status: 200, body: { worktrees: this.trees.get(project) ?? [treeAt(project, "main", { is_main: true })], merged: [] } };
      const listed = (inner(from, "GET", `/node/api/git/worktrees?project=${encodeURIComponent(project)}`, undefined).body as { worktrees?: { path: string; branch: string }[] } | null)?.worktrees ?? this.trees.get(project) ?? [];
      const branch = sub === "files/tree" ? q.get("branch") : "", root = (branch && listed.find((t) => t.branch === branch)?.path) || `${BASE}${project}`;   // as the desktop does, without a word
      const { files, ignored = [".env", "out/"], names = NAMES } = this.checkouts.get(root) ?? { files: root === `${BASE}${project}` ? FILES : [...FILES, "src/only-here.ts"] };
      if (sub === "complete/symbols") return { status: 200, body: { symbols: names } };
      if (!q.has("dir")) return { status: 200, body: { files: [...files].sort(), root } };
      const dir = q.get("dir")!.replace(/^\/+|\/+$/g, ""), under = [...files, ...ignored].filter((f) => !dir || f.startsWith(`${dir}/`)).map((f) => f.slice(dir ? dir.length + 1 : 0)).filter(Boolean);
      const dirs = new Set(under.filter((f) => f.includes("/")).map((f) => f.split("/")[0]!)), leaves = new Set(under.filter((f) => !f.includes("/")));
      return { status: 200, body: { dirs: [...dirs].sort(), leaves: [...leaves].sort(), dir, ignored, root } };
    };
  }
}
