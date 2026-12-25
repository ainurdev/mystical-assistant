/**
 * Next steps for the mock desktops of contract/mock.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. `addNextSteps(world)` stands in front of each
 * desktop's `handle`, so who is let in and every fault of `world.lose` stay the mock desktop's own.
 * Add it after `addProjects`. nextSteps.check.ts holds its answers to answers.json, which the real
 * handlers wrote. It answers POST too, as they do, so that a check can count what would have run: the phone
 * sends none. No agent runs: a look ends when `finish` says so. Every suggestion is invented.
 */
import type { MockDesktop, Reply } from "../mock/desktop.ts";
import { IDS } from "../mock/fixtures.ts";
import type { MockWorld } from "../mock/world.ts";

const BASE = "/home/you/work";
const ok = (body: object): Reply => ({ status: 200, body });
const no = (status: number, error: string): Reply => ({ status, body: { error } });

/** One item as bridge/nextup.py `_decorate` and `to_prompt` make it. */
export interface RawStep { title: string; why: string; effort: string; evidence: string; id: string; cwd: string; repo: string; branch: string; project: string; _active: number; prompt: string }
export function rawStep(project: string, n: number, title: string, why: string, evidence: string, more: Partial<RawStep> = {}): RawStep {
  return { title, why, effort: "medium", evidence, id: `5a3e00000000000${project.length}-next-${n}`, cwd: `${BASE}${project}`, repo: project.split("/").pop()!, branch: "main", project, _active: 0,
    prompt: [title, ...(why ? [`\nWhy this is next: ${why}`] : []), ...(evidence ? [`Where to look: ${evidence}`] : []), "\nStart by confirming this is still worth doing, then do it."].join("\n"), ...more };
}

export class MockNextSteps {
  on = true;
  /** By project: its slot in nextup.json. */
  readonly slots = new Map<string, { items: unknown[]; generated: number }>();
  readonly looking = new Set<string>();
  /** Agent runs that began, by project. "" would be every project at once. */
  readonly runs: string[] = [];
  /** A look that ends at once with nothing new, as when the project has no repository. */
  dud = false;

  constructor(desktop: MockDesktop) {
    const inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => {
      const got = inner(from, method, path, sent), [bare = "", search = ""] = path.split("?", 2), sub = bare.replace("/node/api/", ""), b = (sent ?? {}) as { project?: unknown; kind?: unknown };
      if (sub !== "next" || got.status !== 501) return got;
      const { level } = desktop.device!;
      if (level !== "admin") return no(403, `this device's access (${level}) doesn't include that`);
      if (desktop.lacks.has("next")) return no(404, "not found");
      const q = (k: string) => { const m = search.split("&").find((p) => p.startsWith(`${k}=`)); return m ? decodeURIComponent(m.slice(k.length + 1)) : ""; };
      const project = method === "GET" ? q("project") : String(b.project ?? ""), kind = (method === "GET" ? q("kind") : String(b.kind ?? "")) || "next";
      if (!["next", "review", "research", "polish"].includes(kind)) return no(400, `unknown kind: ${kind}`);
      if (method === "GET") return ok(this.answer(project));
      if (!this.looking.has(project)) { this.runs.push(project); if (!this.dud) this.looking.add(project); }
      return ok({ ok: true, ...this.answer(project) });
    };
  }
  private answer(project: string): object {
    // Without a project: every one there is, ranked together.
    const slot = this.slots.get(project), items = project ? slot?.items ?? [] : [...this.slots.values()].flatMap((s) => s.items);
    return { items, generated: slot?.generated ?? null, repos: items.length ? [project.split("/").pop()] : [], refreshing: this.looking.has(project), enabled: this.on };
  }
  /** The agent is done, or somebody at the desktop looked. */
  finish(project: string, items: unknown[], generated: number): void { this.looking.delete(project); this.slots.set(project, { items, generated }); }
}

/** `now` in seconds. Studio and Laptop have the same project key, and suggestions with the same ids. */
export function addNextSteps(world: MockWorld, now: number = Date.now() / 1000): ReadonlyMap<string, MockNextSteps> {
  const all = new Map([...world.desktops].map(([id, d]) => [id, new MockNextSteps(d)]));
  all.get(IDS.studio)?.finish("/shop", [
    rawStep("/shop", 0, "Land 2 uncommitted file(s)", "dirty worktree on main", "src/rules/round.ts, notes.txt", { effort: "small" }),
    rawStep("/shop", 1, "Round gift cards the same way", "The basket rounds down and gift cards round up.", "src/rules/gift.ts"),
    rawStep("/shop", 2, "<b>Invented issue</b> [open me](https://example.com/invented)", "open issue, never labelled", "#12", { effort: "large" }),
  ], now - 3 * 3600);
  all.get(IDS.studio)?.finish("/notes", [
    rawStep("/notes", 0, "/clear the invented list", "open issue", "#3"),
    rawStep("/notes", 1, "Invented step of another branch", "committed but not pushed", "feat/index", { branch: "feat/index" }),
    rawStep("/shop", 2, "Invented step of another folder", "open issue", "#4"),
  ], now - 40 * 3600);
  all.get(IDS.laptop)?.finish("/shop", [rawStep("/shop", 0, "Laptop's own invented step", "committed but not pushed", "main")], now - 600);
  return all;
}
