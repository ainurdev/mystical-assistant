/**
 * Chat management for the mock desktops of contract/mock.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. `addChatManagement(world)` stands in front of
 * each desktop's `handle`, as addProjects does, so nothing in contract/mock changes: who is let in, over
 * which network, and every fault of `world.lose` stay the mock desktop's own. The routes it answers are
 * held to answers.json, which the real handlers wrote.
 */
import type { Chat, Level, RunEvent } from "../../shared/node/index.ts";
import type { ManagedRow, StatusRow } from "../../shared/chatManagement/index.ts";
import type { MockChat, MockDesktop, Reply } from "../mock/desktop.ts";
import { IDS } from "../mock/fixtures.ts";
import type { MockWorld } from "../mock/world.ts";

const LEVELS: Level[] = ["run", "work", "admin"], LIFECYCLES = ["done", "abandoned", "backlog"];
const no = (status: number, error: string): Reply => ({ status, body: { error } });

/** A title in the demo that no real desktop has: finding it in a bundle shows that the mock is in it. */
export const DEMO_ARCHIVED = "Sort the seed packets";

export class MockChatManagement {
  readonly desktop: MockDesktop;
  /** By chat id: what the real rows carry and the mock's don't. Laid over the row as it is sent. */
  readonly extra = new Map<string, Partial<ManagedRow>>();
  /** Laid over `running`'s status, with the words a real row has. */
  readonly status = new Map<string, StatusRow & { label?: string; then?: string }>();
  automations: { id: string; name: string; enabled: boolean; running: boolean; chat: "new" | "same"; session_id?: string }[] = [];
  /** By a Butler's chat id: its board. */
  readonly boards = new Map<string, { id: string; session: string; state: string }[]>();
  /** The list of the last run, while the real one is built. */
  staleList = false;
  /** Chats the list leaves out: helpers, and those of more than 30 days ago. */
  readonly unlisted = new Set<string>();
  /** Runs once, right before the next rename or lifecycle change is done: somebody else is faster. */
  beforeWrite: (() => void) | null = null;

  constructor(desktop: MockDesktop) {
    this.desktop = desktop;
    const inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => this.reply(inner, from, method, path, sent);
  }

  /** The chat's own record there, to change as somebody at the desktop would. */
  chat(id: string): Chat {
    const c = this.chats.get(id);
    if (!c) throw new Error(`the mock has no chat ${id}`);
    return c.chat;
  }
  /** Something the chat's last turn left behind. `at`: epoch seconds. */
  event(id: string, e: RunEvent, at: number): void {
    const c = this.chats.get(id)!;
    c.events.push({ ...e, seq: c.events.length, turn_id: c.turns.at(-1)!.id, at });
  }
  /** So many more turns, each with an answer, a second apart from `at` on. */
  turns(id: string, n: number, at: number): void {
    const c = this.chats.get(id)!, from = c.turns.at(-1)!;
    for (let i = 0; i < n; i++) {
      c.turns.push({ ...from, id: `${i}`.padStart(32, "e"), seq: from.seq + 1 + i, prompt: "Go on", started: at + i, elapsed: 0 });
      this.event(id, { type: "result", result: "All done." }, at + i);
    }
  }
  /** When its newest turn left its last event, and a way to move the start of it. */
  lastEnd(id: string): number { return this.chats.get(id)!.events.at(-1)!.at; }
  lastBegan(id: string, at: number): void { this.chats.get(id)!.turns.at(-1)!.started = at; }
  /** One more chat, with a copy of another's turns. */
  add(from: MockChat, { lifecycle, ...chat }: Partial<ManagedRow> & { id: string }): void {
    this.chats.set(chat.id, { chat: { ...from.chat, ...chat }, turns: from.turns.map((t) => ({ ...t })), events: [...from.events] });
    if (lifecycle) this.extra.set(chat.id, { lifecycle });
  }
  private get chats(): Map<string, MockChat> { return this.desktop["chats"]; }
  private dress<T extends { id: string }>(row: T): T { return { lifecycle: null, ...row, ...this.extra.get(row.id) }; }

  private reply(inner: MockDesktop["handle"], from: Parameters<MockDesktop["handle"]>[0], method: string, path: string, sent: unknown): Reply {
    const [bare = "", search = ""] = path.split("?", 2), sub = bare.replace("/node/api/", "");
    const got = inner(from, method, path, sent);
    if (got.status === 200) return this.around(got, sub);
    if (got.status !== 501) return got;              // whoever isn't let in heard that already
    const m = method === "POST" ? /^sessions\/([A-Za-z0-9_-]+)\/(retitle|lifecycle)$/.exec(sub) : null;
    if (!m && !(method === "GET" && (sub === "automations" || sub === "butler"))) return got;
    const level = this.desktop.device!.level;
    if (LEVELS.indexOf(level) < LEVELS.indexOf("admin")) return no(403, `this device's access (${level}) doesn't include that`);
    if (this.desktop.lacks.has(sub.split("/")[0]!)) return no(404, "not found");
    if (m) return this.write(m[1]!, m[2]!, (sent ?? {}) as Record<string, unknown>);
    if (!this.desktop.experimental) return no(409, "The experimental features are off. Turn them on in Settings.");
    if (sub === "automations") return { status: 200, body: { automations: this.automations, projects: this.desktop.spec.projects, modes: [], kinds: [], models: [], now: 0 } };
    const id = /(?:^|&)session=([^&]*)/.exec(search)?.[1] ?? "";
    if (!this.chats.has(id)) return no(404, "No such chat.");
    const tasks = this.boards.get(id);
    return { status: 200, body: tasks ? { butler: { id }, tasks } : { error: "This chat isn't a Butler.", butler: null, tasks: [] } };
  }

  private around(got: Reply, sub: string): Reply {
    const b = got.body as Record<string, any>;
    if (sub === "sessions" && Array.isArray(b.sessions)) return { status: 200, body: { ...b, sessions: b.sessions.filter((r: Chat) => !this.unlisted.has(r.id)).map((r: Chat) => this.dress(r)), ...(this.staleList ? { stale: true } : {}) } };
    if (sub === "history") return { status: 200, body: { ...b, sessions: b.sessions.map((r: Chat) => ({ ...r, lifecycle: this.extra.get(r.id)?.lifecycle ?? null })) } };
    if (/^sessions\/[^/]+$/.test(sub) && b.session) {
      const { lifecycle = null, butler = null, parent_session = null, spun_from = null } = this.extra.get(b.session.id) ?? {};
      // The stored row: JSON in a string, where the list has the object.
      return { status: 200, body: { ...b, session: { ...b.session, lifecycle, butler, parent_session, spun_from: spun_from && JSON.stringify(spun_from) } } };
    }
    if (sub === "running") return { status: 200, body: { ...b, status: { ...b.status, ...Object.fromEntries(this.status) } } };
    return got;
  }

  private write(id: string, what: string, body: Record<string, unknown>): Reply {
    const c = this.chats.get(id);
    if (!c) return no(404, "not found");
    const first = this.beforeWrite;
    this.beforeWrite = null;
    first?.();
    if (what === "lifecycle") {
      const to = (body.lifecycle as string) || null;
      if (to !== null && !LIFECYCLES.includes(to)) return no(400, "lifecycle must be one of ('done', 'abandoned', 'backlog')");
      this.extra.set(id, { ...this.extra.get(id), lifecycle: to });
      Object.assign(c.chat, { archived: to ? 1 : 0, updated: this.desktop["clock"].now() / 1000 });
      return { status: 200, body: { ok: true, lifecycle: to } };
    }
    if (/^(team:|device-run:)/.test(c.chat.origin ?? "")) return no(409, "a teammate's chat");
    const title = String(body.title ?? "").trim();
    // The real one hands an empty title to a model. This app never asks for that.
    if (!title) return no(501, "the mock doesn't title a chat by itself");
    c.chat.title = [...title].slice(0, 80).join("");
    return { status: 200, body: { ok: true, session: this.dress(this.desktop["brief"](c.chat)) } };
  }
}

/** Puts chat management in front of every desktop of this world. Call it after addProjects and addProfiles. */
export const addChatManagement = (world: MockWorld): ReadonlyMap<string, MockChatManagement> =>
  new Map([...world.desktops].map(([id, d]) => [id, new MockChatManagement(d)]));

/** The same with archived chats to look at: on Studio two that share name, project and day, on Laptop one more of that name. */
export function demoChatManagement(world: MockWorld): ReadonlyMap<string, MockChatManagement> {
  const all = addChatManagement(world);
  for (const n of ["studio", "laptop"] as const) {
    const m = all.get(IDS[n])!, from = world.desktop(IDS[n]).spec.chats[0]!, first = from.turns[0]!;
    const short: MockChat = { ...from, turns: [first], events: from.events.filter((e) => e.turn_id === first.id) };
    const add = (id: string, title: string, lifecycle: string) => m.add(short, { id: (n === "studio" ? "5" : "6").padEnd(31 - id.length, "0") + id, title, archived: 1, lifecycle, origin: "dashboard" });
    add("a1", DEMO_ARCHIVED, "done");
    if (n === "studio") { add("a2", DEMO_ARCHIVED, "done"); add("a3", "Another basket layout", "abandoned"); }
  }
  return all;
}
