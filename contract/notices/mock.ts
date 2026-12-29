/**
 * The bell for the mock desktops of contract/mock.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. `addNotices(world)` stands in front of each
 * desktop's `handle`, so who is let in and every fault of `world.lose` stay the mock desktop's own.
 * Add it after `addAutomations` and `addSettings`: they answer `notices` too, and this changes only
 * the feed and the read marks in their answers. notices.check.ts holds it to answers.json, which
 * the real handlers wrote.
 *
 * Everything is invented. Each `title`, `body` and `meta` has words that no screen may ever show (HIDDEN).
 */
import type { Chat, Level } from "../../shared/node/wire.ts";
import { realClock, type Clock } from "../mock/clock.ts";
import type { MockDesktop, Reply } from "../mock/desktop.ts";
import { createDemoWorld, IDS, type DemoName } from "../mock/fixtures.ts";
import type { MockWorld, MockWorldOptions } from "../mock/world.ts";

export const HIDDEN = "curl --header invented-never-shown";
export const TEAM_CHAT = "7ea0".padEnd(32, "7"), HOSTED_CHAT = "de71".padEnd(32, "8");
export interface Raw { id: number; at: number; kind: string; verb: string; group: string; tier: string; source: string; subject: string; title: string; body: string; meta: Record<string, unknown>; read: boolean }

const LEVELS: Level[] = ["run", "work", "admin"];
const ok = (body: object): Reply => ({ status: 200, body });
const no = (status: number, error: string): Reply => ({ status, body: { error } });

/** One record as bridge/notices.py _row makes it. */
export function raw(id: number, at: number, kind: string, subject: string, title: string, more: Partial<Raw> = {}): Raw {
  const source = more.source ?? (kind.startsWith("rv_") ? "rivendell" : kind.startsWith("pr_") ? "pr" : kind === "team_in" ? "team" : "session");
  return { id, at, kind, verb: kind.toUpperCase(), group: kind, tier: "news", source, subject, title: `${HIDDEN} ${title}`, body: HIDDEN, read: false, ...more,
    meta: { link: `https://example.com/${HIDDEN}`, ...(source === "session" ? { session_id: subject, project: "/work/shop" } : {}), ...more.meta } };
}

export class MockNotices {
  rows: Raw[];
  /** Records as they come, for one the desktop would never write. */
  odd: unknown[] = [];
  /** Chats its list has that contract/mock doesn't. */
  chats: Partial<Chat>[] = [];
  /** The list of chats is the one its last run left. */
  stale = false;
  /** Who else reads: called before each answer. */
  meanwhile: ((method: string, sub: string) => void) | null = null;

  constructor(desktop: MockDesktop, rows: Raw[]) {
    this.rows = rows;
    const inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => {
      const got = inner(from, method, path, sent), sub = path.split("?", 1)[0]!.replace("/node/api/", ""), b = (sent ?? {}) as { op?: unknown; ids?: unknown; all?: unknown };
      if (sub === "notices" || sub === "sessions") this.meanwhile?.(method, sub);
      if (sub === "sessions" && method === "GET" && got.status === 200) {
        const list = got.body as { sessions: unknown[] };
        return ok({ ...list, sessions: [...list.sessions, ...this.chats], ...(this.stale ? { stale: true } : {}) });
      }
      if (sub !== "notices" || (got.status !== 501 && got.status !== 200 && !(got.status === 400 && b.op === "read"))) return got;
      if (LEVELS.indexOf(desktop.device!.level) < LEVELS.indexOf("admin")) return no(403, `this device's access (${desktop.device!.level}) doesn't include that`);
      if (desktop.lacks.has("notices")) return no(404, "not found");
      if (method === "GET") return ok({ prefs: { events: {}, quiet: { on: false, from: "22:00", to: "09:00", needs: true }, away_min: 5 }, quiet: false, telegram: false, ...(got.status === 200 ? got.body as object : {}), notices: [...this.odd, ...this.rows] });
      if (b.op === "read" && (b.all === true || Array.isArray(b.ids))) return ok({ ok: true, n: this.mark(b.all === true ? null : b.ids as unknown[]) });
      return got.status === 501 ? no(400, "op must be read (ids or all), prefs (patch), limit or unpark (session)") : got;
    };
  }
  /** Something happens there. Its number is one nobody had. */
  add(kind: string, chat: string, at = Date.now() / 1000): number { const id = Math.max(0, ...this.rows.map((r) => r.id)) + 1; this.rows.unshift(raw(id, at, kind, chat, HIDDEN)); return id; }
  /** Somebody at the desktop closes its bell, or this phone asks. How many changed. */
  mark(ids: readonly unknown[] | null): number {
    const hit = this.rows.filter((r) => !r.read && (ids === null || ids.includes(r.id)));
    for (const r of hit) r.read = true;
    return hit.length;
  }
}

/** A teammate's chat and a hosted run at Studio. */
export interface Theirs { team: string; hosted: string }
/** `now` in seconds. Studio's and Laptop's have the same numbers, and one the same chat id. */
export function demoNotices(now: number, { team, hosted }: Theirs = { team: TEAM_CHAT, hosted: HOSTED_CHAT }): Record<string, Raw[]> {
  const ago = (min: number) => now - min * 60;
  return {
    [IDS.studio]: [
      raw(20, ago(2), "done", IDS.longChat, "Split the basket rules", { meta: { elapsed: 312 } }),
      raw(19, ago(9), "approve", IDS.shortChat, HIDDEN, { tier: "needs" }),
      raw(18, ago(12), "failed", IDS.shortChat, "Tidy the reading list"),
      raw(17, ago(20), "team_in", "team:s1", "Sam sent you a session", { meta: { session_id: team, kind: "session" } }),
      raw(16, ago(31), "rv_done", "rv:prod:1", "Basket totals", { meta: { session_id: hosted, job_kind: "review" } }),
      raw(15, ago(44), "pr_failing", "pr:example/shop:main", "#12 · Round the totals", { meta: { number: 12 } }),
      raw(14, ago(60), "resumed", IDS.shortChat, "Tidy the reading list", { read: true }),
      raw(13, ago(70), "updated", "update:1", HIDDEN, { group: "updates", source: "bridge" }),
      raw(12, ago(1500), "done", IDS.archivedChat, "Compare the payment pages", { read: true }),
      raw(11, ago(1600), "invented_kind", "odd:1", "A kind from a newer desktop", { source: "bridge" }),
    ],
    [IDS.laptop]: [raw(20, ago(5), "parked", IDS.longChat, "Another machine's chat with the same id")],
    [IDS.tower]: [],
  };
}

/** `theirs`: such chats that another mock lists already. Left out, two of its own are added. */
export function addNotices(world: MockWorld, clock: Clock = realClock, theirs?: Theirs): ReadonlyMap<string, MockNotices> {
  const rows = demoNotices(clock.now() / 1000, theirs), all = new Map([...world.desktops].map(([id, d]) => [id, new MockNotices(d, rows[id] ?? [])]));
  const row = (id: string, title: string, origin: string): Partial<Chat> => ({ id, title, origin, project: "/shop", updated: 0, archived: 0 });
  if (!theirs) all.get(IDS.studio)?.chats.push(row(TEAM_CHAT, "A teammate's chat, sample", "team:prod"), row(HOSTED_CHAT, "A run for a teammate, sample", "device-run:prod"));
  return all;
}
export function createNoticesDemo(o: MockWorldOptions & { paired?: DemoName[] } = {}): { world: MockWorld; bells: ReadonlyMap<string, MockNotices> } {
  const world = createDemoWorld(o);
  return { world, bells: addNotices(world, o.clock) };
}
