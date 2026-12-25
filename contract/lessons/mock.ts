/**
 * What the lessons panel asks, for the mock desktops of contract/mock: the LESSONS switch and a chat's brief. It has no lesson.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. `addLessons(world)` stands in front of each desktop's
 * `handle`, so who is let in and every fault of `world.lose` stay the mock desktop's own. Add it last: where another
 * mock answers `aifeatures` or `session/brief`, its answer stands, and only what lessons need is filled in.
 * lessons.check.ts holds it to answers.json, which the real handlers wrote.
 */
import type { MockDesktop, Reply } from "../mock/desktop.ts";
import { createDemoWorld, IDS, type DemoName } from "../mock/fixtures.ts";
import type { MockWorld, MockWorldOptions } from "../mock/world.ts";

type Body = Record<string, unknown>;
const ok = (body: object): Reply => ({ status: 200, body }), no = (status: number, error: string): Reply => ({ status, body: { error } });

export class MockLessons {
  /** LESSONS there, unless another mock (contract/settings) has the switches: then its own counts. */
  on: boolean;
  /** Chats in a worktree, by its name. */
  readonly worktrees = new Map<string, string>();

  constructor(desktop: MockDesktop, on: boolean) {
    this.on = on;
    const inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => {
      const got = inner(from, method, path, sent), [bare = "", search = ""] = path.split("?", 2), sub = bare.replace("/node/api/", "");
      if (method !== "GET" || (sub !== "aifeatures" && sub !== "session/brief") || (got.status !== 501 && got.status !== 200)) return got;
      const level = desktop.device!.level;
      if (level !== "admin") return no(403, `this device's access (${level}) doesn't include that`);
      if (desktop.lacks.has(sub)) return no(404, "not found");
      if (sub === "aifeatures") {
        if (got.status === 200 && (got.body as { features: Body[] }).features.some((f) => f.key === "learn")) return got;
        return ok({ features: [{ key: "learn", enabled: this.on, label: "LESSONS", cost: "1 haiku call per finished turn" }] });
      }
      const id = search.replace(/^session=/, ""), chat = desktop["chats"].get(id)?.chat, wt = this.worktrees.get(id);
      if (got.status !== 200 && !chat) return no(404, "not found");
      const row = got.status === 200 ? (got.body as { session: Body }).session : { ...chat };
      return ok({ session: { work_cwd: null, worktree: "", ...row, ...(wt ? { worktree: wt } : {}) } });
    };
  }
}

/** On at Studio and Laptop, off elsewhere, as it ships. */
export function addLessons(world: MockWorld): ReadonlyMap<string, MockLessons> {
  return new Map([...world.desktops].map(([id, d]) => [id, new MockLessons(d, id === IDS.studio || id === IDS.laptop)]));
}
export function createLessonsDemo(o: MockWorldOptions & { paired?: DemoName[] } = {}): { world: MockWorld; lessons: ReadonlyMap<string, MockLessons> } {
  const world = createDemoWorld(o);
  return { world, lessons: addLessons(world) };
}
