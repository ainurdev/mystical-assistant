/**
 * Everyday settings for the mock desktops of contract/mock.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. `addSettings(world)` stands in front of
 * each desktop's `handle`, so contract/mock stays as it is: who is let in and every fault of
 * `world.lose` are the mock desktop's own. It can stand with the other parts' (`addUsage`, …). Add
 * it after `addAutomations`, which answers `notices` too: that one keeps the feed, the events and
 * quiet on or off, and this adds the hours and the minutes. settings.check.ts holds these answers to answers.json, which the real handlers wrote.
 *
 * Values are invented and live in memory. Nothing starts, whatever is switched on.
 */
import type { Level } from "../../shared/node/wire.ts";
import type { GitLevel, SaverMode, TrialWire } from "../../shared/settings/wire.ts";
import type { MockDesktop, Reply } from "../mock/desktop.ts";
import { createDemoWorld, IDS, type DemoName } from "../mock/fixtures.ts";
import type { MockWorld, MockWorldOptions } from "../mock/world.ts";

/** key, on from the start, label, cost, parent: as bridge/aifeatures.py has them. */
const FEATURES: [string, boolean, string, string, string?][] = [
  ["title", false, "AUTO TITLES", "1 haiku call per new session"], ["relevance", false, "NEW-SESSION GUARD", "1 haiku call per long prompt"],
  ["nextup", false, "NEXT-UP BOARD", "1 scout per question per changed repo"], ["translate", true, "TRANSLATE", "1 haiku call per press"],
  ["explain", true, "EXPLAIN THIS", "1 haiku call per press"], ["explaincmd", false, "EXPLAIN COMMANDS", "1 sonnet call per card, up to 3 with fallbacks"],
  ["refine", true, "REFINE A TASK", "1 sonnet call per message you send"], ["design_critic", true, "DESIGN CRITIC", "1 sonnet call per review"],
  ["preview", false, "RUN COMMAND", "1 haiku call per repo the heuristic can't read"], ["learn", false, "LESSONS", "1 haiku call per finished turn"],
  ["dream", false, "DREAMING", "1 haiku call per active repo per night"], ["ponytail", true, "PONYTAIL", "no extra call, a system prompt per run"],
  ["designpack", false, "DESIGN PACK", "no extra call, its skills' descriptions per run"], ["graph", true, "PROJECT MAP", "no extra call, a prompt pack per session"],
  ["rvtrack", true, "RIVENDELL TASKS", "no extra call; a note per run in a repo on a board, plus a tool call per piece of work"], ["commitmsg", true, "COMMIT MESSAGES", "1 haiku call per press"],
  ["autosetup", true, "AUTO SETUP", "1 haiku call per press the rules can't read"], ["logostyle", true, "STYLE WITH AI", "1 sonnet call per press"],
  ["changelog", true, "UPDATE NOTES", "1 haiku call per waiting update (hourly at most while more lands), 1 per restart whose commits it didn't cover, 1 an hour while a failed one waits"],
  ["router", false, "SKILL PATHS", "~300 tokens in every run's system prompt"], ["autopick", true, "AUTO PICKS", "no extra call", "router"], ["nextstep", true, "AUTO NEXT STEPS", "a normal turn per step", "router"],
  ["ticketruns", false, "PARTS", "one session per part", "router"], ["ticketapprove", false, "APPROVE BEFORE BUILD", "no extra call", "ticketruns"], ["mergereview", true, "REVIEW AFTER MERGE", "one council run per merged set", "ticketruns"],
  ["smartzone", true, "SMART ZONE", "no extra call", "router"], ["grillcards", false, "GRILL AS CARDS", "no extra call, one line in every run's system prompt"],
];
const SAVERS = [["subagent_effort", "Subagent effort", "subagents work at medium effort instead of the session's own"], ["trim_tests", "Trim test output", "a test run hands Claude its failures, not every passing line"]] as const;
const LEVELS: Level[] = ["run", "work", "admin"], GIT = ["off", "ask", "commit", "push"], HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const ok = (body: object): Reply => ({ status: 200, body });
const no = (status: number, error: string): Reply => ({ status, body: { error } });

export interface SettingsSpec {
  extras?: Record<string, boolean>;
  savers?: Record<string, SaverMode>; trials?: Record<string, TrialWire>;
  git?: GitLevel | null;
  quiet?: Partial<MockSettings["quiet"]>; away?: number;
}

export class MockSettings {
  quiet = { on: false, from: "22:00", to: "09:00", needs: true };
  away: number;
  readonly on: Map<string, boolean>;
  readonly savers: Map<string, SaverMode>;
  git: GitLevel | null;
  /** Switches a newer desktop has and this app doesn't know. */
  readonly newer: { key: string; label: string; cost: string; enabled: boolean }[] = [];
  /** The desktop fails on these, by the route's name. */
  readonly fails = new Set<string>();

  constructor(desktop: MockDesktop, spec: SettingsSpec) {
    Object.assign(this.quiet, spec.quiet);
    this.away = spec.away ?? 5;
    this.on = new Map(FEATURES.map(([k, first]) => [k, spec.extras?.[k] ?? first]));
    this.savers = new Map(SAVERS.map(([k]) => [k, spec.savers?.[k] ?? "off"]));
    this.git = spec.git ?? null;
    const inner = desktop.handle.bind(desktop);
    const answer = (sub: string, b: Record<string, unknown> | null): Reply | null => {
      switch (sub) {
        case "experimental": return b ? null : ok({ enabled: desktop.experimental, defaults: { helpers: "ask", max_agents: 5, max_hops: 20, per_account: 3 } });
        case "notices": {
          if (!b) return ok({ notices: [], prefs: this.prefs(), quiet: false, telegram: true });
          return this.merge(b) ? ok({ prefs: this.prefs() }) : null;
        }
        case "aifeatures": {
          const rows = () => [...FEATURES.map(([key, , label, cost, parent]) => ({ key, label, cost, ...(parent ? { parent } : {}), enabled: this.on.get(key)! })), ...this.newer];
          if (!b) return ok({ features: rows() });
          const key = String(b.key ?? "");
          if (!this.on.has(key)) return no(400, `unknown feature '${key}'`);
          this.on.set(key, b.enabled === undefined || b.enabled === null ? FEATURES.find(([k]) => k === key)![1] : !!b.enabled);
          return ok({ ok: true, features: rows() });
        }
        case "savers": {
          const rows = () => SAVERS.map(([key, label, hint]) => ({ key, label, hint, mode: this.savers.get(key)!, target: 20, trial: spec.trials?.[key] ?? null }));
          if (!b) return ok({ savers: rows() });
          const key = String(b.key ?? ""), mode = String(b.mode ?? "");
          if (!this.savers.has(key) || !["off", "trial", "on"].includes(mode)) return no(400, `unknown saver '${key}' or mode '${mode}'`);
          this.savers.set(key, mode as SaverMode);
          return ok({ ok: true, savers: rows() });
        }
        case "git-level": {
          if (b) {
            if (desktop.device?.kind !== "mine" || desktop.device.level !== "admin") return no(403, "only a chat-scope level for a session this device runs");
            if (b.scope !== "machine") return no(501, "the mock has the machine's level only");
            if (b.level !== null && !GIT.includes(String(b.level))) return no(400, "level must be one of off, ask, commit, push");
            this.git = b.level as GitLevel | null;
          }
          return ok({ level: this.git ?? "ask", source: this.git ? "machine" : "default", levels: GIT, default: "ask", machine: this.git, project: null, chat: null, project_key: null });
        }
        default: return null;
      }
    };
    desktop.handle = (from, method, path, sent) => {
      const got = inner(from, method, path, sent), sub = path.split("?", 1)[0]!.replace("/node/api/", "");
      if (sub === "notices" && got.status === 200) {
        const theirs = got.body as { prefs?: { quiet: { on: boolean } } };
        if (!theirs.prefs) return got;
        if (method === "POST") this.merge((sent ?? {}) as Record<string, unknown>);
        return ok({ ...theirs, prefs: { ...theirs.prefs, quiet: { ...this.quiet, on: theirs.prefs.quiet.on }, away_min: this.away } });
      }
      if (got.status !== 501 || !["experimental", "notices", "aifeatures", "savers", "git-level"].includes(sub)) return got;
      const level = desktop.device!.level, need: Level = method === "POST" && sub === "git-level" ? "run" : "admin";
      if (LEVELS.indexOf(level) < LEVELS.indexOf(need)) return no(403, `this device's access (${level}) doesn't include that`);
      if (desktop.lacks.has(sub)) return no(404, "not found");
      if (this.fails.has(sub)) return no(502, "this node's dashboard isn't answering");
      return answer(sub, method === "POST" ? (sent ?? {}) as Record<string, unknown> : null) ?? got;
    };
  }
  /** What it can't use it leaves as it was, and answers 200 (notices._merge). */
  private merge(b: Record<string, unknown>): boolean {
    const p = b.patch as { quiet?: Record<string, unknown>; away_min?: unknown } | undefined;
    if (b.op !== "prefs" || typeof p !== "object") return false;
    for (const k of ["from", "to"] as const) { const v = p.quiet?.[k]; if (typeof v === "string" && HHMM.test(v)) this.quiet[k] = v; }
    for (const k of ["on", "needs"] as const) { const v = p.quiet?.[k]; if (typeof v === "boolean") this.quiet[k] = v; }
    if (Number.isInteger(p.away_min) && Number(p.away_min) >= 1 && Number(p.away_min) <= 120) this.away = Number(p.away_min);
    return true;
  }
  private prefs(): object { return { events: {}, quiet: { ...this.quiet }, away_min: this.away }; }
}

export function demoSettings(): Record<string, SettingsSpec> {
  return {
    [IDS.studio]: { extras: { title: true, learn: true }, savers: { trim_tests: "trial" }, trials: { trim_tests: { n: 12, tokens: -18, tools: 0, errors_on: 1, errors_off: 1 } }, quiet: { on: true, from: "22:30", to: "07:30" } },
    [IDS.laptop]: { git: "commit", quiet: { needs: false }, away: 15 },
  };
}

/** Gives every desktop of a mock world its settings. Call it once. */
export function addSettings(world: MockWorld, specs: Record<string, SettingsSpec> = demoSettings()): ReadonlyMap<string, MockSettings> {
  // A desktop from before these routes.
  world.desktops.get(IDS.tower)?.lacks.add("savers").add("git-level");
  return new Map([...world.desktops].map(([id, d]) => [id, new MockSettings(d, specs[id] ?? {})]));
}

/** `createDemoWorld` with settings. */
export function createSettingsDemo(o: MockWorldOptions & { paired?: DemoName[] } = {}): { world: MockWorld; settings: ReadonlyMap<string, MockSettings> } {
  const world = createDemoWorld(o);
  return { world, settings: addSettings(world) };
}
