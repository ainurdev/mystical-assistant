/**
 * Provider accounts for the mock desktops of contract/mock.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. `addProviders(world)` stands in front of
 * each desktop's `handle`, so contract/mock stays as it is: who is let in and every fault of
 * `world.lose` are the mock desktop's own. It can stand with the other parts' (`addSettings`, …) in
 * any order. providers.check.ts holds these answers to answers.json, which the real handlers wrote.
 *
 * Accounts are invented and live in memory. GET accounts and GET acp/agents are not here on purpose:
 * the real ones carry a sign-in link and the ends of keys, and no screen may come to need them.
 */
import type { Level } from "../../shared/node/wire.ts";
import type { MockDesktop, Reply } from "../mock/desktop.ts";
import { createDemoWorld, IDS, type DemoName } from "../mock/fixtures.ts";
import type { MockWorld, MockWorldOptions } from "../mock/world.ts";

/** `why`: "" while it can work, else the desktop's own sentence, as bridge/council.py says it. */
export interface MockAccount { key: string; label: string; why: string; apiKey?: boolean; off?: boolean }
export interface ProvidersSpec { accounts: MockAccount[]; reviewers?: string[] }

const LEVELS: Level[] = ["run", "work", "admin"], OFF = "turned off in Accounts";
const no = (status: number, error: string): Reply => ({ status, body: { error } });

export class MockProviders {
  accounts: MockAccount[];
  reviewers: string[];
  /** It says yes and saves nothing, as when its disk is full. */
  forgets = false;
  /** The desktop fails on reads. */
  fails = false;
  /** Its reviewers were saved once. Until then the first read does it, as on a real desktop. */
  saved = false;
  /** Every change it took, in order. */
  readonly changes: { slot: number; on: boolean }[] = [];

  constructor(desktop: MockDesktop, spec: ProvidersSpec) {
    this.accounts = spec.accounts.map((a) => ({ ...a }));
    this.reviewers = [...(spec.reviewers ?? [])];
    const inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => {
      const got = inner(from, method, path, sent), sub = path.split("?", 1)[0]!.replace("/node/api/", "");
      const read = method === "GET" && sub === "council/settings", write = method === "POST" && sub === "accounts";
      if (got.status !== 501 || (!read && !write)) return got;
      const level = desktop.device!.level;
      if (LEVELS.indexOf(level) < LEVELS.indexOf("admin")) return no(403, `this device's access (${level}) doesn't include that`);
      if (desktop.lacks.has(sub.split("/")[0]!)) return no(404, "not found");
      if (this.fails) return no(502, "this node's dashboard isn't answering");
      if (read) this.saved = true;
      return read ? { status: 200, body: this.settings() } : this.change((sent ?? {}) as Record<string, unknown>);
    };
  }
  login(slot: number): MockAccount {
    const a = this.accounts.find((x) => x.key === `claude:${slot}`);
    if (!a) throw new Error(`no login ${slot}`);
    return a;
  }
  private settings(): object {
    return {
      bar: 9, max_rounds: 5, stop_early: true, reviewers: this.reviewers, projects: { codex: [] }, cross_family: true, refute: true, severity_gate: true, post_review: false,
      accounts: this.accounts.map((a) => {
        const why = a.off ? OFF : a.why;
        return { key: a.key, agent: a.key.split(":")[0], label: a.label, ok: !why, signin: why === "not signed in", status: why || (a.apiKey ? "API key" : "signed in") };
      }),
    };
  }
  private change(b: Record<string, unknown>): Reply {
    const { action, slot } = b;
    if (action !== "enable" && action !== "disable") return no(501, `the mock doesn't model accounts ${String(action)}`);
    if (typeof slot !== "number" || !Number.isInteger(slot)) return no(400, "slot must be a number");
    if (slot === 1) return no(400, "slot 1 is the ambient ~/.claude login");
    const a = this.accounts.find((x) => x.key === `claude:${slot}`);
    if (!a) return no(400, `no account in slot ${slot}`);
    this.changes.push({ slot, on: action === "enable" });
    if (!this.forgets) a.off = action === "disable";
    return { status: 200, body: { ok: true } };
  }
}

export function demoProviders(): Record<string, ProvidersSpec> {
  return {
    [IDS.studio]: {
      reviewers: ["claude:2", "codex:a_key"],
      accounts: [
        { key: "claude:1", label: "sam", why: "" }, { key: "claude:2", label: "work", why: "" },
        { key: "claude:3", label: "spare", why: "out of usage · back at Fri 14:30" }, { key: "claude:4", label: "old", why: "not signed in" },
        // No switch on a phone: a name that is an email, and two of one name.
        { key: "claude:5", label: "lee@home.invalid", why: "" }, { key: "claude:6", label: "team", why: "" }, { key: "claude:7", label: "Team", why: "" },
        { key: "codex:", label: "", why: "" }, { key: "codex:a_key", label: "build key", why: "", apiKey: true }, { key: "codex:a_home", label: "second", why: "not signed in" },
        { key: "opencode:", label: "", why: "not signed in" }, { key: "gemini:a_gem", label: "trial key", why: "not installed" },
        { key: "kimi:", label: "", why: "no read-only mode yet: run TEST on Kimi Code in Settings" },
      ],
    },
    // The same name as on Studio, and somebody else's login.
    [IDS.laptop]: { accounts: [{ key: "claude:1", label: "", why: "not signed in" }, { key: "claude:2", label: "work", why: "" }, { key: "claude:3", label: "account 3", why: "", off: true }] },
  };
}

/** Gives every desktop of a mock world its accounts. Call it once. */
export function addProviders(world: MockWorld, specs: Record<string, ProvidersSpec> = demoProviders()): ReadonlyMap<string, MockProviders> {
  world.desktops.get(IDS.tower)?.lacks.add("council");      // a desktop from before this route
  return new Map([...world.desktops].map(([id, d]) => [id, new MockProviders(d, specs[id] ?? { accounts: [{ key: "claude:1", label: "sam", why: "" }] })]));
}

/** `createDemoWorld` with provider accounts. */
export function createProvidersDemo(o: MockWorldOptions & { paired?: DemoName[] } = {}): { world: MockWorld; providers: ReadonlyMap<string, MockProviders> } {
  const world = createDemoWorld(o);
  return { world, providers: addProviders(world) };
}
