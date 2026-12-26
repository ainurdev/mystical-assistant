/**
 * Code maps for the mock desktops of contract/mock. DEVELOPMENT AND TESTS ONLY, as the rest of contract/.
 *
 * `addMaps(world, projects)` stands in front of each desktop's `handle`, so who is let in and every fault of a mock
 * world stay the desktop's own. Its checkouts are those of contract/projects, so a map's folder is one the app lists.
 * It has no build: `states` is set by hand, as if the desktop had made one. Anything but the three reads is noted in `others`.
 */
import type { MapStateWire } from "../../shared/projectMap/index.ts";
import { keyOf } from "../../shared/projectMap/index.ts";
import type { MockDesktop, Reply } from "../mock/desktop.ts";
import type { MockWorld } from "../mock/world.ts";
import type { MockProjects } from "../projects/mock.ts";
import { bigPage, OLD, samplePage, stateOf } from "./mock.ts";

const no = (status: number, error: string): Reply => ({ status, body: { error } });
export class MockProjectMaps {
  /** By folder: what is different there. Null: that folder has no map. */
  readonly states = new Map<string, Partial<MapStateWire> | null>();
  readonly pages = new Map<string, string>();
  readonly others: string[] = [];
  constructor(desktop: MockDesktop, projects: MockProjects) {
    const inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => {
      const got = inner(from, method, path, sent), [bare = "", search = ""] = path.split("?", 2), sub = bare.replace("/node/api/", "");
      if (got.status !== 501 || !sub.startsWith("graph/")) return got;
      const level = desktop.device!.level;
      if (level !== "admin") return no(403, `this device's access (${level}) doesn't include that`);
      if (desktop.lacks.has("graph")) return no(404, "not found");
      if (method !== "GET" || !["graph/state", "graph/install", "graph/html"].includes(sub)) { this.others.push(`${method} ${sub}`); return got; }
      if (sub === "graph/install") return { status: 200, body: { installed: true } };
      const key = decodeURIComponent(/(?:^|&)project=([^&]*)/.exec(search)?.[1] ?? "");
      for (const [project, repo] of projects.repos) {
        const own = repo.trees[0]!.path, base = own.slice(0, -project.length), tree = repo.trees.find((t, i) => !t.outside && (i ? keyOf(base, t.path) : project) === key);
        if (!tree) continue;
        const said = this.states.get(tree.path), more = said === undefined ? (tree.path === own ? { built_commit: OLD } : {}) : said;
        // Asked of the whole desktop: a mock of Git in front of this one has commits of its own, and a real desktop reads both off one folder.
        const git = desktop.handle(from, "GET", `/node/api/git/worktrees?project=${encodeURIComponent(project)}`, undefined).body as { worktrees?: { path: string; head: string }[] };
        const head = git.worktrees?.find((t) => t.path === tree.path)?.head ?? tree.head;
        const state = stateOf({ head: head.slice(0, 8), built_commit: head, ...(more ?? { exists: false, built_commit: null, built_at: null }) });
        if (sub === "graph/state") return { status: 200, body: state };
        if (!state.exists) return no(404, "not found");
        const page = this.pages.get(tree.path) ?? (tree.path === own ? bigPage() : samplePage());
        return { status: 200, body: null, bytes: { contentType: "text/html; charset=utf-8", base64: (globalThis as unknown as { btoa(s: string): string }).btoa(page) } };
      }
      return no(400, "invalid project");
    };
  }
}
export function addMaps(world: MockWorld, projects: ReadonlyMap<string, MockProjects>): ReadonlyMap<string, MockProjectMaps> {
  return new Map([...world.desktops].flatMap(([id, d]) => { const p = projects.get(id); return p ? [[id, new MockProjectMaps(d, p)] as const] : []; }));
}
