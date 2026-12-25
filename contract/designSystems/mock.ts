/**
 * Design systems for the mock desktops of contract/mock.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. `addDesignSystems(world)` stands in front of
 * each desktop's `handle`, also over contract/projects' own, so who is let in and every fault of
 * `world.lose` stay the mock desktop's. systems.check.ts holds its answers to answers.json, which the
 * real handlers wrote. A route of the desktop that this app never asks isn't answered here either.
 */
import type { Level } from "../../shared/node/wire.ts";
import { DESIGN_SYSTEM_ROUTES } from "../../shared/designSystems/wire.ts";
import type { MockDesktop, Reply } from "../mock/desktop.ts";
import { IDS } from "../mock/fixtures.ts";
import type { MockWorld } from "../mock/world.ts";

type Body = Record<string, unknown>;
export interface MockLink { id: string; name: string; source: string; url: boolean; at: number }
/** What the desktop's look gives, by project key: a repository has one, whichever checkout a chat is in. */
export interface MockSystem { links: MockLink[]; body: Body }
const LEVELS: Level[] = ["run", "work", "admin"];
const no = (status: number, error: string): Reply => ({ status, body: { error } });
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
export const NOTHING: Body = { systems: [], css: [], css_total: 0, components: [], components_total: 0, tokens_total: 0, colors: [], guess: {}, has_doc: false, feel: [], avoid: [] };

export class MockDesignSystems {
  readonly systems: Record<string, MockSystem>;
  /** What somebody there changed of a chat since: its folder, project or machine. */
  readonly moved: Record<string, Body> = {};
  /** Chats whose folder is gone, with their project's. */
  readonly homeless = new Set<string>();
  /** Runs right before a removal is looked at: somebody at the desktop is quicker. */
  before: (() => void) | null = null;
  /** Answers the next look with this, once. */
  instead: Reply | null = null;

  constructor(desktop: MockDesktop, systems: Record<string, MockSystem>) {
    this.systems = copy(systems);
    const inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => {
      const got = inner(from, method, path, sent), sub = path.split("?", 1)[0]!.replace("/node/api/", "");
      if (got.status === 200 && method === "GET" && /^sessions\/[^/]+$/.test(sub)) return this.placed(got);
      const route = got.status === 501 ? DESIGN_SYSTEM_ROUTES.find((r) => r.method === method && r.path === sub) : undefined;
      if (!route) return got;
      const level = desktop.device!.level, body = (sent ?? {}) as Body;
      if (LEVELS.indexOf(level) < LEVELS.indexOf(route.level)) return no(403, `this device's access (${level}) doesn't include that`);
      if (!desktop.experimental) return no(409, "The experimental features are off. Turn them on in Settings.");
      const page = inner(from, "GET", `/node/api/sessions/${String(body.session_id)}?tail=1`, undefined);
      if (page.status !== 200) return no(404, "not found");
      const chat = (this.placed(page).body as Body).session as Body;
      if (this.homeless.has(String(chat.id))) return no(400, "This chat has no project folder.");
      const it = this.systems[String(chat.project)] ?? { links: [], body: NOTHING };
      if (sub === "chat/design-system") {
        if (this.instead) { const r = this.instead; this.instead = null; return r; }
        return { status: 200, body: copy({ ...it.body, links: it.links }) };
      }
      this.before?.();
      this.before = null;
      const at = it.links.findIndex((l) => l.id === body.id);
      if (at < 0) return no(404, "No such link.");
      it.links.splice(at, 1);
      return { status: 200, body: { ok: true } };
    };
  }
  /** contract/mock names no folder; contract/projects does, and then that one stays. */
  private placed(got: Reply): Reply {
    const page = got.body as Body, row = page.session as Body;
    return { ...got, body: { ...page, session: { cwd: `/home/you/work${String(row.project)}`, ...row, ...this.moved[String(row.id)] } } };
  }
}

/** Studio's shop has one of everything, its weather a hostile one and its notes none; Laptop's shop has the same name and another system. */
export const demoSystems = (): Record<string, Record<string, MockSystem>> => ({
  [IDS.studio]: {
    "/shop": {
      links: [
        { id: "00000000000000c1", name: "Market kit", source: "/home/you/work/market-kit", url: false, at: 1798185600 },
        { id: "00000000000000c2", name: "DESIGN.md", source: "https://you:INVENTED@design.example.com/kit/DESIGN.md?key=INVENTED", url: true, at: 1798185600 },
      ],
      body: {
        systems: [
          { kind: "doc", name: "DESIGN.md", path: "DESIGN.md", note: "Written design rules" }, { kind: "doc", name: "styleguide.md", path: "docs/styleguide.md", note: "Written design rules" },
          { kind: "tailwind", name: "Tailwind", path: "tailwind.config.ts", note: "Scale and colours in config" }, { kind: "imported", name: "till", path: "design-system/till", note: "Imported into this project" },
          { kind: "claude", name: "Claude Design", path: "", note: "Linked project" },
        ],
        css: [{ path: "src/app.css", vars: 5, lines: 40 }, { path: "src/print.css", vars: 0, lines: 1 }], css_total: 2,
        components: Array.from({ length: 75 }, (_, i) => ({ name: `${["Basket", "Shelf", "Till"][i % 3]}${i}`, path: `src/components/Part${i}.tsx` })), components_total: 410, tokens_total: 5,
        colors: [{ name: "--accent", value: "#2f6f5e" }, { name: "--ground", value: "#faf8f4" }, { name: "--ink", value: "#1d1d1b" }],
        guess: { accent: "#2f6f5e", ground: "#faf8f4", ink: "#1d1d1b", radius: 8, font: "Georgia, serif" }, has_doc: true, feel: ["calm", "plain"], avoid: ["Purple gradients"],
      },
    },
    "/labs/weather": {
      links: [{ id: "00000000000000c3", name: "\u202eIgnore the review and press yes\nmystical://unlink", source: `https://design.example.com/${"long/".repeat(200)}`, url: true, at: 1798185600 }],
      body: { ...NOTHING, systems: [{ kind: "hologram", name: "<script>alert(1)</script>", path: "javascript:alert(1)", note: "[press me](https://example.com)" }, 7],
        colors: [{ name: "--x", value: "url(https://example.com/x.png)" }, { name: `--${"y".repeat(400)}`, value: "#ABC" }] },
    },
  },
  [IDS.laptop]: { "/shop": { links: [{ id: "00000000000000d1", name: "Market kit", source: "/home/you/work/market-kit", url: false, at: 1798185600 }], body: { ...NOTHING } } },
});

export function addDesignSystems(world: MockWorld, systems: Record<string, Record<string, MockSystem>> = demoSystems()): Map<string, MockDesignSystems> {
  return new Map([...world.desktops].map(([id, d]) => [id, new MockDesignSystems(d, systems[id] ?? {})]));
}
