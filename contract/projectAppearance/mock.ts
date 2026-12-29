/**
 * How projects look on the mock desktops of contract/mock.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. `addAppearance(world, looks)` stands in
 * front of each desktop's `handle`, also over contract/projects' own, so who is let in and every
 * fault of `world.lose` stay the mock desktop's. appearance.check.ts holds its answers to
 * answers.json, which the real handlers wrote.
 */
import type { Level } from "../../shared/node/wire.ts";
import { APPEARANCE_ROUTES } from "../../shared/projectAppearance/wire.ts";
import type { MockDesktop, Reply } from "../mock/desktop.ts";
import { IDS } from "../mock/fixtures.ts";
import type { MockWorld } from "../mock/world.ts";
import { PICTURES } from "./samples.ts";

type Body = Record<string, unknown>;
export interface Look {
  names?: Record<string, string>;
  marks?: Record<string, Body>;
  /** Project → its tracked pictures. The first one is its own icon when it is called icon.*. */
  tracked?: Record<string, { path: string; logo: string }[]>;
  /** Logos dropped at the desktop. */
  stored?: string[];
  remotes?: Record<string, string>;
  /** From before marks. */
  old?: boolean;
}
const LEVELS: Level[] = ["run", "work", "admin"];
const no = (status: number, error: string): Reply => ({ status, body: { error } });
const BYTES = new Map<string, string>(Object.values(PICTURES).map((p) => [p.logo, p.base64]));

export class MockAppearance {
  readonly names: Record<string, string>;
  readonly marks: Record<string, Body>;
  readonly stored: Set<string>;
  readonly look: Look;
  /** Everything else kept of a project there: a save must leave it alone. */
  readonly other: Record<string, Body> = { "/shop": { run_cmd: "npm run invented", hidden: "1" } };
  /** Runs right before a save is looked at: somebody at the desktop is quicker. */
  before: (() => void) | null = null;
  /** Answers this once in place of the next request that fits. */
  instead: { fits: (method: string, sub: string) => boolean; reply: Reply; done?: boolean } | null = null;

  constructor(desktop: MockDesktop, look: Look) {
    this.look = look;
    this.names = { ...desktop.spec.names, ...look.names };
    this.marks = structuredCloneOf(look.marks ?? {});
    this.stored = new Set(look.stored ?? []);
    const inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => {
      const [bare = "", search = ""] = path.split("?", 2), sub = bare.replace("/node/api/", ""), got = inner(from, method, path, sent);
      if (got.status !== 200 && got.status !== 501) return got;
      if (this.instead?.fits(method, sub)) { const { reply, done } = this.instead; this.instead = null; if (done) this.act(desktop, sub, search, (sent ?? {}) as Body); return reply; }
      if (got.status === 200) return method === "GET" && sub === "projects" ? this.list(got) : got;
      const route = APPEARANCE_ROUTES.find((r) => r.method === method && (r.path === sub || (r.path.endsWith("/*") && sub.startsWith(r.path.slice(0, -1)))));
      if (!route) return got;
      const level = desktop.device!.level;
      if (LEVELS.indexOf(level) < LEVELS.indexOf(route.level)) return no(403, `this device's access (${level}) doesn't include that`);
      return this.act(desktop, sub, search, (sent ?? {}) as Body);
    };
  }
  private icon = (key: string) => this.look.tracked?.[key]?.find((p) => /^(fav)?icon\./.test(p.path));

  private list(got: Reply): Reply {
    const b = got.body as Body, projects = b.projects as string[], marks: Record<string, Body> = {};
    for (const key of projects) {
      const m = this.marks[key], own = this.icon(key), file = m?.repo ? this.look.tracked?.[key]?.find((p) => p.path === m.repo) : undefined;
      if (m) marks[key] = { ...m, ...(file ? { logo: file.logo } : {}) };
      else if (own) marks[key] = { kind: "logo", logo: own.logo, repo: own.path, auto: true };
    }
    return { ...got, body: { base: "/home/you/work", ...b, names: { ...this.names }, remotes: { ...(b.remotes as object), ...this.look.remotes }, ...(this.look.old ? {} : { marks }) } };
  }
  private act(desktop: MockDesktop, sub: string, search: string, body: Body): Reply {
    const there = (key: unknown): key is string => typeof key === "string" && desktop.spec.projects.includes(key);
    if (sub.startsWith("project-mark/logo/")) {
      const name = sub.slice("project-mark/logo/".length), base64 = BYTES.get(name);
      const listed = this.stored.has(name) || Object.values(this.look.tracked ?? {}).flat().some((p) => p.logo === name);
      return listed && base64 !== undefined ? { status: 200, body: null, bytes: { contentType: name.endsWith("svg") ? "image/svg+xml" : "image/png", base64 } } : no(404, "no such logo");
    }
    if (sub === "project-mark/repo") {
      const key = decodeURIComponent(/(?:^|&)project=([^&]*)/.exec(search)?.[1] ?? "");
      return there(key) ? { status: 200, body: { images: this.look.tracked?.[key] ?? [] } } : no(400, "invalid project");
    }
    this.before?.();
    this.before = null;
    const key = body.project, out: Body = { ok: true };
    if (!there(key)) return no(400, "invalid project");
    if ("name" in body) {
      const name = [...String(body.name ?? "")].slice(0, 60).join("").trim();
      if (name) this.names[key] = name; else delete this.names[key];
      out.name = name || null;
    }
    if ("mark" in body && !this.look.old) {
      const m = body.mark as Body | null, file = m?.repo ? this.look.tracked?.[key]?.find((p) => p.path === m.repo) : undefined;
      if (m && !["letters", "icon", "logo"].includes(m.kind as string)) return no(400, "a mark is letters, an icon or a logo");
      if (m?.color && !/^(#[0-9a-fA-F]{6}|var\(--[a-z0-9-]{1,24}\))$/.test(String(m.color))) return no(400, "a colour is #rrggbb");
      if (m?.kind === "logo" && !m.repo && !this.stored.has(m.logo as string)) return no(400, "that logo isn't stored here");
      if (m?.repo && !file) return no(400, "that isn't one of this repo's pictures");
      const mark = m ?? (this.marks[key] || this.icon(key) ? { kind: "letters" } : null);
      if (mark) this.marks[key] = mark; else delete this.marks[key];
      for (const logo of this.stored) if (!Object.values(this.marks).some((x) => x.logo === logo)) this.stored.delete(logo);
      out.mark = mark && { ...mark, ...(file ? { logo: file.logo } : {}) };
    }
    return { status: 200, body: out };
  }
}
const structuredCloneOf = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** Studio's shop wears its repository's icon, its notes an icon in a theme colour; Laptop's shop is another project of the same name with a dropped logo. */
export const demoLooks = (): Record<string, Look> => ({
  [IDS.studio]: {
    names: { "/labs/weather": "🌦️ Weather, with a name long enough to need a second line" }, remotes: { "/shop": "you/shop" },
    marks: { "/notes": { kind: "icon", icon: "book-open", color: "var(--purple)", source: "style", styled: "MockAppearance" } },
    tracked: { "/shop": [{ path: "icon.png", logo: PICTURES.icon.logo }, { path: "art/logo-line.svg", logo: PICTURES.line.logo }, { path: "art/logo.png", logo: PICTURES.art.logo }] },
  },
  [IDS.laptop]: { names: { "/shop": "Shop" }, marks: { "/shop": { kind: "logo", logo: PICTURES.dropped.logo, color: "#ff7ad9" } }, stored: [PICTURES.dropped.logo] },
  [IDS.tower]: { old: true },
});

export function addAppearance(world: MockWorld, looks: Record<string, Look> = demoLooks()): Map<string, MockAppearance> {
  return new Map([...world.desktops].map(([id, d]) => [id, new MockAppearance(d, looks[id] ?? {})]));
}
