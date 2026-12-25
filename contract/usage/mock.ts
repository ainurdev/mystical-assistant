/**
 * Usage for the mock desktops of contract/mock.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. `addUsage(world)` stands in front of each
 * desktop's `handle`, so contract/mock stays as it is: who is let in and every fault of
 * `world.lose` are the mock desktop's own. It can stand with the other parts' (`addFiles`, …), in
 * any order. usage.check.ts holds these answers to answers.json, which the real handlers wrote.
 *
 * Every figure is invented and fixed. Only the moments move with `now`, so the week is this week.
 * `providerReads` lists every time a real desktop would have asked a provider: what a screen must
 * never cause by itself.
 */
import type { Level } from "../../shared/node/wire.ts";
import type { AccountWire, BreakdownWire, ContextWire, MeterWire, ReportWire, WindowWire } from "../../shared/usage/wire.ts";
import type { MockDesktop, Reply } from "../mock/desktop.ts";
import { createDemoWorld, IDS, type DemoName } from "../mock/fixtures.ts";
import type { MockWorld, MockWorldOptions } from "../mock/world.ts";

export interface UsageSpec {
  /** Chat id → its part of a list row. A chat left out was never measured. */
  context?: Record<string, Partial<ContextWire>>;
  /** Chat id → Claude Code's own log, read. Left out: `{}`. */
  meters?: Record<string, MeterWire>;
  /** Chat id → the turns the desktop kept. Left out: none. */
  kept?: Record<string, BreakdownWire>;
  /** Seconds since the epoch in, and 1 for the week before. */
  week?: (now: number, back: 0 | 1) => unknown;
  accounts?: (now: number) => AccountWire[];
}

const LEVELS: Level[] = ["run", "work", "admin"];
const ok = (body: object): Reply => ({ status: 200, body });
const no = (status: number, error: string): Reply => ({ status, body: { error } });
/** A reading is kept this long, then the next ask fetches another. */
const FRESH_S = 300;

export class MockUsage {
  spec: UsageSpec;
  /** One entry for each account a provider was asked about. */
  readonly providerReads: string[] = [];
  /** The desktop fails on these, by the route's last word: "report", "provider-usage", "meter". */
  readonly fails = new Set<string>();
  private readonly readAt = new Map<string, number>();

  constructor(desktop: MockDesktop, spec: UsageSpec, now: () => number) {
    this.spec = spec;
    const inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => {
      const got = inner(from, method, path, sent), [bare = "", search = ""] = path.split("?", 2), sub = bare.replace("/node/api/", "");
      if (method !== "GET") return got;
      if (sub === "sessions" && got.status === 200) {
        const b = got.body as { sessions: ContextWire[] };
        return ok({ ...b, sessions: b.sessions.map((r) => ({ ctx_tokens: null, ctx_window: 1_000_000, autocompact: null, slot: (r.agent ?? "claude") === "claude" ? Number(r.account || 1) : null, ...r, ...this.spec.context?.[r.id] })) });
      }
      if (got.status !== 501) return got;
      const of = /^sessions\/([^/]+)\/(meter|breakdown)$/.exec(sub), need: Level | null = of ? "work" : sub === "report" || sub === "provider-usage" ? "admin" : null;
      if (!need) return got;
      const level = desktop.device!.level, what = of?.[2] ?? sub, s = now() / 1000;
      if (LEVELS.indexOf(level) < LEVELS.indexOf(need)) return no(403, `this device's access (${level}) doesn't include that`);
      if (desktop.lacks.has(what)) return of ? inner(from, method, `/node/api/sessions/${of[1]}`, sent) : no(404, "not found");
      if (this.fails.has(what)) return no(502, "the dashboard didn't answer");
      if (of) {
        if (inner(from, method, `/node/api/sessions/${of[1]}`, sent).status !== 200) return no(404, "not found");
        return ok(what === "meter" ? this.spec.meters?.[of[1]!] ?? {} : this.spec.kept?.[of[1]!] ?? { wall: 0, waiting_s: 0, turns: 0, tokens: null });
      }
      if (sub === "report") return ok((this.spec.week ?? quietWeek)(s, /(^|&)back=1(&|$)/.test(search) ? 1 : 0) as object);
      return ok({ providers: (this.spec.accounts?.(s) ?? []).map((a) => this.account(a, s)) });
    };
  }

  /** Claude's first reading is waited for, the others' come behind the answer. */
  private account(a: AccountWire, now: number): AccountWire {
    if (a.signed_out) return a;
    const key = `${a.provider} ${a.account}`.trim(), had = this.readAt.get(key), old = had === undefined || now - had >= FRESH_S;
    if (old) { this.providerReads.push(key); this.readAt.set(key, now); }
    const claude = a.provider === "claude";
    if (had === undefined && !claude) return { ...a, available: false, windows: [], credits: null, blocked: false, reason: null, plan: null, resets_free: 0, read_at: null, error: null, reading: true };
    return { ...a, read_at: a.read_at === null ? null : had ?? now, ...(claude ? {} : { reading: old }) };
  }
}

// ── Invented figures ─────────────────────────────────────────────────────────

const DAY = 86_400, HOUR = 3600;
const iso = (s: number): string => new Date(s * 1000).toISOString();
/** The Monday the desktop's week began, `offset` seconds east of UTC. */
const monday = (now: number, offset: number): number => { const s = now + offset, d = Math.floor(s / DAY); return (d - ((d + 3) % 7)) * DAY - offset; };
const noTurns = { sessions: 0, turns: 0, elapsed: 0, tokens: null };

export function quietWeek(now: number, back: 0 | 1, offset = 0): ReportWire {
  const since = monday(now, offset) - back * 7 * DAY;
  return { since, until: since + 7 * DAY, projects: [], totals: noTurns, days: [], hours: Array.from({ length: 7 }, () => Array<number>(24).fill(0)), failures: [], prev: { turns: 0, elapsed: 0, tokens: null } };
}

/** A week worked up to now. `scale` makes one desktop's figures unlike another's. */
export function busyWeek(now: number, back: 0 | 1, o: { offset: number; scale: number; projects: string[] }): ReportWire {
  const w = quietWeek(now, back, o.offset), gone = back ? 7 * DAY : now - w.since, shape = [0, 0, 0, 0, 0, 0, 0, 1, 3, 6, 8, 5, 2, 4, 7, 9, 6, 3, 1, 0, 2, 2, 1, 0];
  const hours = w.hours!.map((r, d) => r.map((_, h) => ((d * 24 + h) * HOUR <= gone ? Math.round((shape[h]! * [1, 0.8, 1.2, 0.6, 1, 0.2, 0][d]!) * o.scale) : 0)));
  const days = hours.flatMap((r, d) => { const turns = r.reduce((a, n) => a + n, 0); return turns ? [{ day: iso(w.since + o.offset + d * DAY).slice(0, 10), turns, elapsed: turns * 410 }] : []; });
  const turns = days.reduce((a, d) => a + d.turns, 0), parts = [0.46, 0.27, 0.12, 0.08, 0.04, 0.02, 0.01].slice(0, o.projects.length), whole = parts.reduce((a, n) => a + n, 0);
  const tokens = { in: turns * 5_210, out: turns * 21_430, cache_w: turns * 160_900, cache_r: turns * 4_870_000 };
  return {
    ...w, hours, days,
    projects: parts.map((p, i) => ({ project: o.projects[i]!, sessions: Math.ceil(turns * p / whole / 9), turns: Math.round(turns * p / whole), elapsed: Math.round(turns * 410 * p / whole), tokens: i === 1 ? null : Math.round(turns * p / whole * 5_057_540) })),
    totals: { sessions: Math.ceil(turns / 9), turns, elapsed: turns * 410, tokens: turns ? tokens : null },
    failures: turns > 20 ? [{ code: "limit", label: "HIT A LIMIT", n: 4 }, { code: "delivered", label: "DELIVERED", n: 3 }, { code: "timeout", label: "TIMED OUT", n: 1 }] : [],
    prev: { turns: back ? 0 : 212, elapsed: back ? 0 : 212 * 398, tokens: null },
  };
}

const window = (id: string, name: string, percent: number, resets_at: string | null, severity = "normal"): WindowWire => ({ id, name, tag: id.toUpperCase(), percent, resets_at, severity });
export const account = (a: Partial<AccountWire> & Pick<AccountWire, "provider" | "label">): AccountWire =>
  ({ account: "", who: "machine login", available: true, windows: [], credits: null, blocked: false, reason: null, resets_free: 0, plan: null, read_at: 1, live: false, signed_out: false, error: null, ...a });

/** Two requests, one after a file was read, and a helper that is still at work. */
const LOG: MeterWire = {
  series: [[1, 41_200], [2, 162_400], [3, 58_000], [4, 412_600]],
  time: { claude: 5_160, tools: 1_935, helpers: 640, you: 2_410, away: 31_000 },
  window: { total: 412_600, kinds: { startup: 38_000, claude: 120_600, files: 201_000, commands: 53_000 } },
  spent: { total: 48_213_900, fresh: 1_904_200, reread: 43_109_700, kinds: { startup: 9_800_000, claude: 11_400_300, files: 15_213_600, commands: 6_100_000, helpers: 3_200_000, you: 1_300_000, web: 700_000, other: 500_000 } },
  helpers: [{ running: true, tokens: 2_100_000 }, { running: false, tokens: 1_100_000 }],
  compactions: [[2, 162_400]],
};

/**
 * Studio: everything, an account that is used up, one signed out, one nobody can read.
 * Laptop: its own, other figures for a login with the same number. Old tower: from before the week report.
 */
export function demoUsage(): Record<string, UsageSpec> {
  const many = ["/shop", "/notes", "/labs/weather", "/archive/a-project-with-a-rather-long-name-that-has-to-wrap", "/work/api", "/home/api", "/"];
  return {
    [IDS.studio]: {
      context: { [IDS.longChat]: { ctx_tokens: 412_600 }, [IDS.shortChat]: { ctx_tokens: 131_000, ctx_window: 150_000, autocompact: "150000" }, 
        // Both keep a point from before that no turn uses: on Codex now, and a copy of another machine's chat.
        [IDS.editorChat]: { agent: "codex", slot: null, account: "", ctx_tokens: 96_000, ctx_window: 100_000, autocompact: "100000" }, [IDS.mirrorChat]: { ctx_tokens: 180_000, ctx_window: 200_000, autocompact: "200000" } },
      meters: { [IDS.longChat]: LOG },
      kept: { [IDS.shortChat]: { wall: 1_260, waiting_s: 300, turns: 1, tokens: { in: 2_400, out: 9_100, cache_w: 44_000, cache_r: 510_000 } }, [IDS.editorChat]: { wall: 95, waiting_s: 0, turns: 1, tokens: null } },
      week: (now, back) => busyWeek(now, back, { offset: HOUR, scale: back ? 0.9 : 1, projects: many }),
      accounts: (now) => [
        account({ provider: "claude", label: "Claude", account: "1", who: "you@example.com", live: true, credits: { has: true, unlimited: false, balance: null, used: 1250, limit: 5000, currency: "USD" },
          windows: [window("five_hour", "5-hour session", 62, iso(now + 2.4 * HOUR)), window("seven_day", "week, all models", 31, iso(now + 3 * DAY)), window("week_fable", "week, Fable only", 94, iso(now + 3 * DAY), "critical")] }),
        account({ provider: "claude", label: "Claude", account: "2", who: "spare", signed_out: true, available: false, read_at: null }),
        account({ provider: "codex", label: "Codex", plan: "team", blocked: true, reason: "the workspace is out of credits (its owner can add more)", resets_free: 2,
          windows: [window("codex_primary", "5-hour window", 100, iso(now + 50 * 60), "exceeded")], credits: { has: false, unlimited: false, balance: "0", currency: null } }),
        account({ provider: "kimi", label: "Kimi", available: false, read_at: null, error: "Kimi Code's server didn't start" }),
      ],
    },
    [IDS.laptop]: {
      context: { [IDS.laptopChat]: { ctx_tokens: 960_000, autocompact: "auto" } },
      week: (now, back) => busyWeek(now, back, { offset: -5 * HOUR, scale: 0.2, projects: ["/shop"] }),
      accounts: () => [account({ provider: "claude", label: "Claude", account: "1", who: "laptop@example.com", windows: [window("seven_day", "week, all models", 7, null)] })],
    },
  };
}

/** Gives every desktop of a mock world its usage. Call it once. `now` in ms, as the world's clock. */
export function addUsage(world: MockWorld, o: { specs?: Record<string, UsageSpec>; now?: () => number } = {}): ReadonlyMap<string, MockUsage> {
  const specs = o.specs ?? demoUsage(), now = o.now ?? Date.now;
  world.desktops.get(IDS.tower)?.lacks.add("report").add("provider-usage").add("meter");
  return new Map([...world.desktops].map(([id, d]) => [id, new MockUsage(d, specs[id] ?? {}, now)]));
}

/** `createDemoWorld` with usage. */
export function createUsageDemo(o: MockWorldOptions & { paired?: DemoName[] } = {}): { world: MockWorld; usage: ReadonlyMap<string, MockUsage> } {
  const world = createDemoWorld(o), clock = o.clock;
  return { world, usage: addUsage(world, clock ? { now: () => clock.now() } : {}) };
}
