/**
 * Copying and moving chats for the mock desktops of contract/mock.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. `addCopyMove(world, projects)` stands in front of each desktop's
 * `handle`, after addProjects and addChatManagement, so who is let in and every fault of `world.lose` stay the mock
 * desktop's own. The routes are held to answers.json, which the real handlers wrote. Relocate is answered too, as the
 * real one does it, to show that the app never sends it.
 */
import type { Chat, Level } from "../../shared/node/index.ts";
import type { MockProjects } from "../projects/mock.ts";
import type { MockChat, MockDesktop, Reply } from "../mock/desktop.ts";
import { IDS } from "../mock/fixtures.ts";
import type { MockWorld } from "../mock/world.ts";

const LEVELS: Level[] = ["run", "work", "admin"], BASE = "/home/you/work";
const no = (status: number, error: string): Reply => ({ status, body: { error } });
/** A title in the demo that no real desktop has: finding it in a bundle shows that the mock is in it. */
export const DEMO_GONE = "Label the greenhouse shelves";
export const GONE_CHAT = "c0".padEnd(32, "7");
/** A project that isn't on the mock desktops any more. */
export const GONE_PROJECT = "/greenhouse";

export class MockCopyMove {
  readonly desktop: MockDesktop;
  readonly projects: MockProjects;
  /** By chat id: the chat's own Claude session, null for none. The rest have one. */
  readonly claude = new Map<string, string | null>();
  /** Laid over the stored row and the listed one. */
  readonly extra = new Map<string, Record<string, unknown>>();
  /** Runs once, right before the next copy or move is done: somebody else is faster. */
  beforeWrite: (() => void) | null = null;
  /** Git levels by chat id and by project key. Without one it is "ask". */
  readonly git = new Map<string, string>();
  private made = 0;

  constructor(desktop: MockDesktop, projects: MockProjects) {
    this.desktop = desktop;
    this.projects = projects;
    const inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => {
      const got = inner(from, method, path, sent), sub = path.split("?", 1)[0]!.replace("/node/api/", "");
      if (got.status === 200) return this.dress(got, sub, method);
      if (got.status === 501 && method === "GET" && sub === "git-level") return desktop.device!.level === "admin" ? this.gitLevel(path) : no(403, "this device's access doesn't include that");
      const m = got.status === 501 && method === "POST" ? /^sessions\/([A-Za-z0-9_-]+)\/(duplicate|move|relocate)$/.exec(sub) : null;
      if (!m) return got;                            // whoever isn't let in heard that already
      const level = desktop.device!.level;
      if (LEVELS.indexOf(level) < LEVELS.indexOf("admin")) return no(403, `this device's access (${level}) doesn't include that`);
      return this.write(m[1]!, m[2]!, (sent ?? {}) as Record<string, unknown>);
    };
  }

  /** The chat's own record there, to change as somebody at the desktop would. */
  chat(id: string): Chat { return this.record(id).chat; }
  chatsNow(): Chat[] { return [...this.chats.values()].map((c) => c.chat); }
  /** One more chat with another's turns, in a project whose folder is gone. */
  addGone(id: string, title: string): void {
    const from = this.desktop.spec.chats.find((c) => c.chat.id === IDS.shortChat) ?? this.desktop.spec.chats[0]!;
    this.chats.set(id, { chat: { ...from.chat, id, title, project: GONE_PROJECT, origin: "dashboard" }, turns: from.turns.map((t) => ({ ...t, id: `${id.slice(0, 8)}${t.id.slice(8)}`, prompt: `Look at ${BASE}${GONE_PROJECT}/shelves.txt` })), events: [] });
  }
  private get chats(): Map<string, MockChat> { return this.desktop["chats"]; }
  private record(id: string): MockChat { const c = this.chats.get(id); if (!c) throw new Error(`the mock has no chat ${id}`); return c; }
  private folder(c: Chat): string { return this.projects.folderOf(c.id, c.project); }

  private dress(got: Reply, sub: string, method: string): Reply {
    const b = got.body as Record<string, any>;
    const more = (r: Chat) => ({ missing: !this.desktop.spec.projects.includes(r.project) && !r.mirror, ...this.extra.get(r.id) });
    if (method !== "GET") return got;
    if (sub === "sessions") return { status: 200, body: { ...b, sessions: b.sessions.map((r: Chat) => ({ ...r, ...more(r) })) } };
    // The stored row: it has the agent's session, and doesn't say whether the folder is gone.
    if (/^sessions\/[^/]+$/.test(sub) && b.session) {
      const { missing: _m, ...rest } = this.extra.get(b.session.id) ?? {}, id = b.session.id as string;
      return { status: 200, body: { ...b, session: { ...b.session, claude_session_id: this.claude.has(id) ? this.claude.get(id) : `claude-${id}`, disabled_tools: null, chat_config: null, ...rest } } };
    }
    return got;
  }

  private gitLevel(path: string): Reply {
    const q = new Map((path.split("?")[1] ?? "").split("&").map((p) => { const [k = "", v = ""] = p.split("="); return [k, decodeURIComponent(v)] as const; })), c = this.chats.get(q.get("session") ?? "")?.chat, project = c?.project ?? q.get("project");
    const chat = (c && this.git.get(c.id)) ?? null, own = (project && this.git.get(project)) ?? null;
    return { status: 200, body: { level: chat ?? own ?? "ask", source: chat ? "chat" : own ? "project" : "default", levels: ["off", "ask", "commit", "push"], default: "ask", machine: null, project: own, chat, project_key: project } };
  }

  private answer(c: Chat): Reply {
    const row = this.desktop["brief"](c), cwd = this.folder(c);
    return { status: 200, body: { ok: true, session: { ...row, cwd, work_cwd: null, missing: !this.desktop.spec.projects.includes(c.project) } } };
  }

  private write(id: string, what: string, body: Record<string, unknown>): Reply {
    const first = this.beforeWrite;
    this.beforeWrite = null;
    first?.();
    const c = this.chats.get(id);
    if (!c) return no(404, "not found");
    if (/^(team:|device-run:)/.test(c.chat.origin ?? "")) return no(409, "a teammate's chat");
    const now = this.desktop["clock"].now() / 1000;
    if (what === "duplicate") {
      if (this.desktop["brief"](c.chat).agent !== "claude") return no(409, "A copy forks Claude's transcript; an agent's would start with no history; this session runs on another agent.");
      const copy = `d${(++this.made).toString(16)}`.padEnd(32, "0"), ids = new Map(c.turns.map((t, i) => [t.id, `${copy.slice(0, 24)}${i.toString(16).padStart(8, "0")}`]));
      this.chats.set(copy, { chat: { ...c.chat, id: copy, title: `${[...(c.chat.title || "session")].slice(0, 52).join("")} (copy)`, created: now, updated: now, archived: 0 },
        turns: c.turns.map((t) => ({ ...t, id: ids.get(t.id)! })), events: c.events.map((e) => ({ ...e, turn_id: ids.get(e.turn_id) ?? e.turn_id })) });
      this.claude.set(copy, null);
      this.projects.moveChat(copy, this.folder(c.chat));
      return this.answer(this.chat(copy));
    }
    const to = String(body.project ?? ""), known = this.desktop.spec.projects.includes(to);
    if (what === "move") {
      if (!known) return no(400, "That isn't one of your projects.");
      if (c.turns.some((t) => t.status === "running")) return no(409, "It has a turn running: move it when that ends.");
    } else if (!known) return no(400, "invalid project");
    const branch = String(body.branch ?? ""), tree = what === "relocate" ? this.projects.repos.get(to)?.trees.find((t) => t.branch === branch) : undefined;
    const old = this.folder(c.chat), dest = tree?.path ?? `${BASE}${to}`;          // no such worktree: the main one, and it says ok
    const swap = <T>(x: T): T => JSON.parse(JSON.stringify(x).split(old).join(dest)) as T;
    Object.assign(c, { turns: c.turns.map((t) => ({ ...t, prompt: t.prompt.split(old).join(dest) })), events: swap(c.events) });
    if (what === "move") c.chat.project = to;
    c.chat.updated = now;
    this.projects.moveChat(id, dest);
    return this.answer(c.chat);
  }
}

/** Puts copying and moving in front of every desktop of this world. Call it last. */
export const addCopyMove = (world: MockWorld, projects: ReadonlyMap<string, MockProjects>): ReadonlyMap<string, MockCopyMove> =>
  new Map([...world.desktops].map(([id, d]) => [id, new MockCopyMove(d, projects.get(id)!)]));

/** The same with a chat on Studio whose project folder is gone. */
export function demoCopyMove(world: MockWorld, projects: ReadonlyMap<string, MockProjects>): ReadonlyMap<string, MockCopyMove> {
  const all = addCopyMove(world, projects);
  all.get(IDS.studio)!.addGone(GONE_CHAT, DEMO_GONE);
  return all;
}
