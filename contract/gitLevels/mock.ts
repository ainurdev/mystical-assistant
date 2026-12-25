/**
 * The Git levels of chats and projects for the mock desktops of contract/mock.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. The app only reads; the writes are here to show what one would do. `addGitLevels(world)` stands in front of each desktop's `handle`,
 * so who is let in and every fault of `world.lose` stay the mock desktop's own. With addSettings (#79)
 * the desktop's own level is that part's: it is read there and never kept twice. #73's mock answers every read of a level
 * by itself, so with that one here too, call this last and hand it what addSettings gave. gitLevels.check.ts holds these answers to
 * answers.json, which the real handlers wrote, the ones the app has to avoid included.
 */
import type { Chat, Level } from "../../shared/node/wire.ts";
import type { GitLevel } from "../../shared/gitLevels/wire.ts";
import type { MockChat, MockDesktop, Reply } from "../mock/desktop.ts";
import { IDS } from "../mock/fixtures.ts";
import type { MockWorld } from "../mock/world.ts";

const LEVELS: readonly Level[] = ["run", "work", "admin"], GIT: readonly string[] = ["off", "ask", "commit", "push"];
const no = (status: number, error: string): Reply => ({ status, body: { error } });
type Row = Record<string, unknown>;

/** #79's MockSettings, as far as it goes here. */
export interface DesktopLevel { git: GitLevel | null }

export class MockGitLevels {
  readonly desktop: MockDesktop;
  /** Only without #79's settings in front: then those keep it. */
  machine: GitLevel | null = null;
  readonly projects = new Map<string, GitLevel>();
  readonly chats = new Map<string, GitLevel>();
  /** Laid over a chat's row: `butler`, `node`, `origin`, `agent`, … */
  readonly extra = new Map<string, Row>();
  /** A Butler's id to its tasks' chats. */
  readonly tasks = new Map<string, string[]>();
  /** Runs once, right before the next write is done: somebody else is faster. */
  beforeWrite: (() => void) | null = null;
  /** Laid over the next answers: a newer or broken desktop. */
  over: Row | null = null;
  private readonly inner: MockDesktop["handle"];
  private readonly settings: DesktopLevel | undefined;

  constructor(desktop: MockDesktop, settings?: DesktopLevel) {
    this.desktop = desktop;
    this.settings = settings;
    this.inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => {
      const [bare = "", search = ""] = path.split("?", 2), sub = bare.replace("/node/api/", ""), body = (sent ?? {}) as Row;
      const mine = sub === "git-level" ? (method === "POST" ? body.scope !== "machine" : !!settings || /(?:^|&)(?:session|project)=/.test(search)) : method === "GET" && sub === "session/brief";
      if (!mine) return this.inner(from, method, path, sent);
      const door = this.inner(from, "GET", "/node/info", undefined);
      if (door.status !== 200) return door;
      const { level, kind, id: phone } = desktop.device!, need: Level = method === "POST" ? "run" : "admin";
      if (LEVELS.indexOf(level) < LEVELS.indexOf(need)) return no(403, `this device's access (${level}) doesn't include that`);
      if (desktop.lacks.has(sub)) return no(404, "not found");
      const q = new Map(search.split("&").map((p) => { const [k = "", v = ""] = p.split("="); return [k, decodeURIComponent(v)] as const; }));
      if (sub === "session/brief") {
        const c = this.rows.get(q.get("session") ?? "")?.chat;
        if (!c) return no(404, "not found");
        // Another part's answer, when there is one, and what the real row says besides.
        const theirs = this.inner(from, method, path, sent), row = theirs.status === 200 ? (theirs.body as { session: Row }).session : { ...this.desktop["brief"](c) };
        return { status: 200, body: { session: { device: null, team: null, ...row, butler: this.isButler(from, c.id), node: row.node ?? "", ...this.extra.get(c.id) } } };
      }
      const asked = String(method === "POST" ? body.session ?? "" : q.get("session") ?? ""), project = method === "POST" ? body.project : q.get("project");
      if (method === "POST") {
        const key = String(body.key ?? ""), own = this.rows.get(key)?.chat;
        if (!(kind === "mine" && level === "admin") && !(body.scope === "chat" && own?.origin === `node:${phone}`)) return no(403, "only a chat-scope level for a session this device runs");
        const first = this.beforeWrite;
        this.beforeWrite = null;
        first?.();
        if (body.scope !== "chat" && body.scope !== "project") return no(400, "scope must be one of machine, project, chat");
        if (body.level !== null && !GIT.includes(String(body.level))) return no(400, "level must be one of off, ask, commit, push");
        if (!key) return no(400, `a ${body.scope} level needs its key`);
        // As there: whether that chat or project exists isn't asked, and whether it is a Butler only now.
        for (const k of [key, ...(body.scope === "chat" && this.isButler(from, key) ? this.tasks.get(key) ?? [] : [])]) {
          const at = body.scope === "chat" ? this.chats : this.projects;
          if (body.level === null) at.delete(k); else at.set(k, body.level as GitLevel);
        }
      }
      return { status: 200, body: { ...this.state(from, asked, typeof project === "string" ? project : null), ...this.over } };
    };
  }

  /** Said here, or by a part that has Butlers of its own (#71, #118). */
  private isButler(from: Parameters<MockDesktop["handle"]>[0], id: string): boolean {
    const b = this.inner(from, "GET", `/node/api/butler?session=${id}`, undefined).body as { butler?: { since: number | null } | null };
    return this.extra.get(id)?.butler === true || typeof b.butler?.since === "number";
  }
  private get rows(): Map<string, MockChat> { return this.desktop["chats"]; }
  private state(from: Parameters<MockDesktop["handle"]>[0], session: string, asked: string | null): Row {
    const c = this.rows.get(session)?.chat, key = c?.project ?? asked;
    const theirs = this.settings ? null : this.desktop.handle(from, "GET", "/node/api/git-level", undefined);
    const machine = this.settings ? this.settings.git : theirs?.status === 200 ? (theirs.body as { machine: GitLevel | null }).machine : this.machine;
    const chat = (c && this.chats.get(c.id)) ?? null, project = (key && this.projects.get(key)) || null;
    return { level: chat ?? project ?? machine ?? "ask", source: chat ? "chat" : project ? "project" : machine ? "machine" : "default", levels: GIT, default: "ask", machine, project, chat, project_key: key };
  }
  /** One more chat, with another's turns. */
  add(id: string, title: string, more: Partial<Chat> & Row = {}): void {
    const from = this.desktop.spec.chats[0]!, { butler, agent, ...chat } = more;
    if (this.rows.has(id)) throw new Error(`two sample chats are called ${id}`);
    this.rows.set(id, { chat: { ...from.chat, id, title, ...chat }, turns: [], events: [] });
    this.extra.set(id, { ...(butler === undefined ? {} : { butler }), ...(agent === undefined ? {} : { agent }) });
  }
}

/** Puts the levels in front of every desktop of this world. */
export const addGitLevels = (world: MockWorld, settings?: ReadonlyMap<string, DesktopLevel>): ReadonlyMap<string, MockGitLevels> =>
  new Map([...world.desktops].map(([id, d]) => [id, new MockGitLevels(d, settings?.get(id))]));

export const GIT_CHATS = { butler: "61".padEnd(32, "1"), task: "61".padEnd(32, "2"), away: "61".padEnd(32, "3"), kimi: "61".padEnd(32, "4") } as const;
/** A title in the demo that no real desktop has: finding it in a bundle shows that the mock is in it. */
export const DEMO_SEEDS = "Count the seed packets";

/** For the emulator, on Studio: a project set to never, a Butler with a task, a chat that runs elsewhere, one on another agent. */
export function demoGitLevels(world: MockWorld, settings?: ReadonlyMap<string, DesktopLevel>): ReadonlyMap<string, MockGitLevels> {
  const all = addGitLevels(world, settings), s = all.get(IDS.studio)!;
  s.projects.set("/notes", "off");
  s.add(GIT_CHATS.butler, "Butler for the seed shop", { butler: true });
  s.add(GIT_CHATS.task, DEMO_SEEDS, { origin: "butler" });
  s.add(GIT_CHATS.away, "Label the seed drawers", { node: "9".repeat(32) });
  s.add(GIT_CHATS.kimi, "Weigh the seed bags", { agent: "kimi" });
  s.tasks.set(GIT_CHATS.butler, [GIT_CHATS.task]);
  return all;
}
