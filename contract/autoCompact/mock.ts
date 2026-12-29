/**
 * Where the chats of contract/mock's desktops compact by themselves.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. `addAutoCompact(world)` stands in front of each desktop's `handle`, so
 * who is let in and every fault of `world.lose` stay the mock desktop's own. It works in any order with the other parts' mocks:
 * a `session/brief` another part answers is kept, with this part's fields laid over it. autoCompact.check.ts holds these
 * answers to answers.json, which the real handlers wrote, the ones the app has to avoid included.
 */
import type { Chat, Level } from "../../shared/node/wire.ts";
import type { MockChat, MockDesktop, Reply } from "../mock/desktop.ts";
import { IDS } from "../mock/fixtures.ts";
import type { MockWorld } from "../mock/world.ts";

const LEVELS: readonly Level[] = ["run", "work", "admin"];
const no = (status: number, error: string): Reply => ({ status, body: { error } });
type Row = Record<string, unknown>;

export class MockAutoCompact {
  readonly desktop: MockDesktop;
  /** A chat's own point as the desktop keeps it: digits or "auto". One that isn't here has none. */
  readonly points = new Map<string, string>();
  /** Laid over a chat's row: `ctx_tokens`, `slot`, `node`, `origin`, `agent`, … Undefined takes a field away. */
  readonly extra = new Map<string, Row>();
  /** Runs once, right before the next write is done: somebody else is faster. */
  beforeWrite: (() => void) | null = null;
  /** Laid over the next write's answers: a newer or broken desktop. */
  over: Row | null = null;
  private readonly inner: MockDesktop["handle"];

  constructor(desktop: MockDesktop) {
    this.desktop = desktop;
    this.inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => {
      const [bare = "", search = ""] = path.split("?", 2), sub = bare.replace("/node/api/", ""), write = method === "POST" ? /^sessions\/([^/]+)\/autocompact$/.exec(sub) : null;
      if (!write && !(method === "GET" && sub === "session/brief")) return this.inner(from, method, path, sent);
      const door = this.inner(from, "GET", "/node/info", undefined);
      if (door.status !== 200) return door;
      const { level } = desktop.device!;
      if (LEVELS.indexOf(level) < LEVELS.indexOf("admin")) return no(403, `this device's access (${level}) doesn't include that`);
      if (desktop.lacks.has(write ? "autocompact" : sub)) return no(404, "not found");
      const id = write ? write[1]! : decodeURIComponent(/(?:^|&)session=([^&]*)/.exec(search)?.[1] ?? ""), c = this.rows.get(id)?.chat;
      // A helper's chat is in no list here: the team's mock has its row.
      if (!c) { const theirs = write ? null : this.inner(from, method, path, sent); return theirs?.status === 200 ? theirs : no(404, "not found"); }
      if (!write) {
        const theirs = this.inner(from, method, path, sent), row = theirs.status === 200 ? (theirs.body as { session: Row }).session : null;
        return { status: 200, body: { session: this.row(c, row) } };
      }
      const first = this.beforeWrite;
      this.beforeWrite = null;
      first?.();
      if (this.row(c, null).agent !== "claude") return no(409, "Compaction is Claude's; this session runs on another agent.");
      // normalize_autocompact, "150k" and "" included.
      let v = (sent as Row | undefined)?.autocompact ?? null;
      if (v !== null) {
        v = String(v).trim().toLowerCase();
        if (/^\d+k$/.test(v as string)) v = String(Number((v as string).slice(0, -1)) * 1000);
        if (v === "") v = null;
        else if (v !== "auto") {
          if (!/^\d+$/.test(v as string) || Number(v) < 100_000 || Number(v) > 1_000_000) return no(400, "autocompact must be 'auto' or 100000-1000000");
          v = String(Number(v));
        }
      }
      // As there: a copy's, or that of a chat whose turns run elsewhere, is taken all the same.
      if (v === null) this.points.delete(id); else this.points.set(id, v as string);
      return { status: 200, body: { ok: true, autocompact: v, ...this.over } };
    };
  }

  private get rows(): Map<string, MockChat> { return this.desktop["chats"]; }
  private row(c: Chat, theirs: Row | null): Row {
    const base: Row = theirs ?? { ...this.desktop["brief"](c) }, agent = this.extra.get(c.id)?.agent ?? base.agent, at = this.points.get(c.id) ?? null;
    const row: Row = { fallback_policy: null, device: null, team: null, butler: false, ctx_tokens: null, slot: agent === "claude" ? Number(base.account || 1) : null, ...base, node: base.node ?? "", autocompact: at, ctx_window: at && at !== "auto" ? Number(at) : 1_000_000, ...this.extra.get(c.id) };
    for (const [k, v] of Object.entries(row)) if (v === undefined) delete row[k];
    return row;
  }
  /** One more chat, without turns. */
  add(id: string, title: string, more: Row = {}): void {
    const from = this.desktop.spec.chats[0]!;
    this.rows.set(id, { chat: { ...from.chat, id, title, origin: "dashboard" }, turns: [], events: [] });
    this.extra.set(id, more);
  }
}

/** Puts the setting in front of every desktop of this world. */
export const addAutoCompact = (world: MockWorld): ReadonlyMap<string, MockAutoCompact> =>
  new Map([...world.desktops].map(([id, d]) => [id, new MockAutoCompact(d)]));

export const COMPACT_CHATS = { full: "c0".padEnd(32, "1"), away: "c0".padEnd(32, "2"), codex: "c0".padEnd(32, "3") } as const;
/** A title in the demo that no real desktop has: finding it in a bundle shows that the mock is in it. */
export const DEMO_FULL = "Sort the button drawer";

/** For the emulator, on Studio: a long chat at a point of its own, one that runs elsewhere, one on another agent. */
export function demoAutoCompact(world: MockWorld): ReadonlyMap<string, MockAutoCompact> {
  const all = addAutoCompact(world), s = all.get(IDS.studio)!;
  s.add(COMPACT_CHATS.full, DEMO_FULL, { ctx_tokens: 131_000, account: "2", slot: 2, fallback_policy: "auto" });
  s.points.set(COMPACT_CHATS.full, "200000");
  s.add(COMPACT_CHATS.away, "Wind the spare bobbins", { node: "9".repeat(32) });
  s.add(COMPACT_CHATS.codex, "Count the spare needles", { agent: "codex", slot: null });
  s.extra.set(IDS.shortChat, { ctx_tokens: 48_200 });
  return all;
}
