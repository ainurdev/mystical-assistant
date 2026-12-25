/**
 * What agents can use, for the mock desktops of contract/mock.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. `addTools(world)` stands in front of each
 * desktop's `handle`, so nothing in contract/mock changes, and another domain's mock can stand in
 * front of this one or behind it. Who is let in and every fault of `world.lose` stay the mock
 * desktop's own. The rules are those of mcp_share.py, tool_policy.py, rules.py and skill_share.py at
 * 89bc66d1, read there and written again here: no real handler answered for this file, and
 * tools.check.ts only holds some of its names to that source.
 *
 * It answers only what the phone may ask. `trapped` lists every request for a route that can send a
 * command, an address or a token, or start something: a check that sees one there has failed. Such a
 * request goes on to the mock behind, as another part of the app may have it. Every server and skill is made up.
 */
import type { Level as Access } from "../../shared/node/index.ts";
import type { Level } from "../../shared/tools/index.ts";
import type { MockDesktop, Reply } from "../mock/desktop.ts";
import { DEMO_PAIRING, demoDesktops, IDS, type DemoName } from "../mock/fixtures.ts";
import { createMockWorld, type MockWorld, type MockWorldOptions } from "../mock/world.ts";

type Body = Record<string, unknown>;
type Picks = Map<string, boolean>;
type RulePick = { on: boolean; fields: Body };
export interface MockServer {
  name: string; home: string; remote?: boolean; known?: boolean; holdsKey?: boolean; loggedIn?: boolean;
  /** Only in this project's own files. */
  project?: string;
  tools?: { name: string; sensitive: boolean }[];
}
export interface MockSkill { name: string; scope: "user" | "project"; project?: string; home?: "claude" | "agents"; claudeOnly?: boolean; conflict?: boolean }

/** The routes this file answers, all of them the desktop's own. All want "admin". */
export const TOOL_ROUTES = [
  ["GET", "mcp-share"], ["POST", "mcp-share"], ["GET", "skill-share"], ["POST", "skill-share"], ["GET", "rules"], ["POST", "rules"], ["POST", "tool-policy"], ["GET", "skills"], ["GET", "chat-search"],
] as const;
/** Why each is out is in shared/tools/client.ts. `sessions` and `session/` are the app's own elsewhere, and still not for these pages. */
export const NOT_FOR_A_PHONE = /^(plugins|agent-tools|mcp|toolsets|hooks|sessions?)($|\/)|^(rules|mcp-share|tool-policy|skills)\//;
const EXPERIMENTAL = ["tool-policy", "rules", "mcp-share", "skill-share", "chat-search"];

export const AGENTS = ["claude", "kimi", "codex"];
const ALL = AGENTS;
/** Seven of the nine. `about` is shortened here. */
export const RULES = [
  { id: "destructive", group: "Safety", name: "Stop destructive commands", about: "Blocks commands that throw work away, with the reason sent to the agent.", on: false, agents: ALL, fields: { mode: "block" } },
  { id: "protect_paths", group: "Safety", name: "Protect paths", about: "Edits and shell commands touching these paths are blocked.", on: false, agents: ALL, fields: { paths: [".env", "*.pem", "migrations/"] } },
  { id: "mask_secrets", group: "Safety", name: "Hide secrets in tool output", about: "Keys and tokens in what a tool returned are blanked before the model reads them.", on: false, agents: ["claude"], fields: {} },
  { id: "test_before_done", group: "Quality", name: "Don't finish untested", about: "If code changed this turn and nothing ran the tests, the agent is told once to run them or say why not.", on: false, agents: ALL, fields: {} },
  { id: "format_on_edit", group: "Quality", name: "Format after edits", about: "Runs the project's formatter on a file after an agent edits it, when the project sets one up.", on: false, agents: ALL, fields: {} },
  { id: "subagent_tracking", group: "Visibility", name: "Live subagent status", about: "Subagents' start and stop reach the sidebar as they happen.", on: true, agents: ALL, fields: {} },
  { id: "ping_on_failure", group: "Visibility", name: "Ping me on repeated failures", about: "Sends a notification when a tool has failed this many times in a row.", on: false, agents: ALL, fields: { times: 5 } },
] as const;

const ok = (body: unknown): Reply => ({ status: 200, body });
const no = (status: number, error: string): Reply => ({ status, body: { error } });
const text = (v: unknown): string => String(v ?? "");

export class MockTools {
  readonly desktop: MockDesktop;
  agents = [...AGENTS];
  servers: MockServer[] = [];
  skills: MockSkill[] = [];
  /** By scope: "machine", "project /shop", "chat <id>". */
  readonly picks = new Map<string, Picks>();
  readonly rulePicks = new Map<string, Map<string, RulePick>>();
  /** mcp-share.json, from before there were levels: "server agent". */
  readonly older: Picks = new Map();
  /** "server tool" that somebody allowed. */
  readonly allowed: Picks = new Map();
  readonly shared: Picks = new Map();
  /** Runs right before a write is acted on: somebody at the desktop changes something at that very moment. */
  atWrite: (() => void) | null = null;
  readonly trapped: string[] = [];

  constructor(desktop: MockDesktop) {
    this.desktop = desktop;
    const inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => {
      const [bare = "", search = ""] = path.split("?", 2), sub = bare.replace("/node/api/", ""), body = (sent ?? {}) as Body;
      if (NOT_FOR_A_PHONE.test(sub)) this.trapped.push(`${method} ${sub}`);
      if (!TOOL_ROUTES.some(([m, r]) => m === method && r === sub)) return inner(from, method, path, sent);
      // Words to look for are the search's own (#66), which the desktop behind this answers.
      if (sub === "chat-search" && /(?:^|&)q=[^&]/.test(search)) return inner(from, method, path, sent);
      // Whoever isn't let in hears that first, whatever they asked for.
      const gate = inner(from, "GET", "/node/info", undefined), level: Access | undefined = desktop.device?.level;
      if (gate.status !== 200 || !level) return gate;
      if (level !== "admin") return no(403, `this device's access (${level}) doesn't include that`);
      if (desktop.lacks.has(sub) || desktop.lacks.has(sub.split("/")[0]!)) return no(404, "not found");
      if (EXPERIMENTAL.includes(sub) && !desktop.experimental) return no(409, "The experimental features are off. Turn them on in Settings.");
      const q = (k: string) => decodeURIComponent(search.split("&").find((p) => p.startsWith(`${k}=`))?.slice(k.length + 1) ?? "");
      if (method === "GET") return this.read(sub, q("project"), q("session"));
      const act = this.atWrite;
      this.atWrite = null;
      act?.();
      return this.write(sub, body);
    };
  }

  // ── At the desktop ─────────────────────────────────────────────────────────

  private in<T>(all: Map<string, Map<string, T>>, level: Level, at = ""): Map<string, T> {
    const key = level === "machine" ? level : `${level} ${at}`, have = all.get(key) ?? new Map<string, T>();
    all.set(key, have);
    return have;
  }
  /** Somebody picks. `at` is the project's key or the chat's id. */
  pick(level: Level, at: string, section: string, name: string, agent: string, on: boolean | null): void {
    const p = this.in(this.picks, level, at), k = `${section}:${name}:${agent}`;
    if (on === null) p.delete(k); else p.set(k, on);
  }
  rule(level: Level, at: string, id: string, on: boolean | null, fields: Body = {}): void {
    const p = this.in(this.rulePicks, level, at);
    if (on === null) p.delete(id); else p.set(id, { on, fields });
  }

  // ── What it answers ────────────────────────────────────────────────────────

  private chat(id: string) { return this.desktop["chats"].get(id)?.chat; }
  private levels(project: string, chat: string): [Level, string][] {
    return [...(chat ? [["chat", chat] as [Level, string]] : []), ...(project ? [["project", project] as [Level, string]] : []), ["machine", ""]];
  }
  private lookup(k: string, project: string, chat: string): [boolean, Level] | null {
    for (const [level, at] of this.levels(project, chat)) {
      const on = this.in(this.picks, level, at).get(k);
      if (on !== undefined) return [on, level];
    }
    return null;
  }
  private rules(project: string, chat: string) {
    return RULES.map((r) => {
      for (const [level, at] of this.levels(project, chat)) {
        const p = this.in(this.rulePicks, level, at).get(r.id);
        if (p) return { ...r, on: p.on, level, fields: { ...r.fields, ...p.fields } };
      }
      return { ...r, level: null };
    });
  }
  private skillOn(s: MockSkill): boolean { return this.shared.get(`${s.scope}:${s.name}`) ?? !s.claudeOnly; }
  /** As it stands for the whole desktop, without a project's own servers: no folder was given. */
  private sharing(): Body {
    return { agents: this.agents, servers: this.servers.filter((s) => !s.project).map((s) => {
      const login = !!s.remote && !s.holdsKey && !s.known && !s.loggedIn;
      return { name: s.name, home: s.home, transport: s.remote ? "http" : "stdio", known: !!s.known, holds_key: !!s.holdsKey, needs_login: login, logged_in: !!s.loggedIn,
        agents: Object.fromEntries(this.agents.filter((a) => a !== s.home).map((a) => [a, this.lookup(`mcp:${s.name}:${a}`, "", "")?.[0] ?? this.older.get(`${s.name} ${a}`) ?? !!s.known])),
        tools: s.tools?.map((t) => ({ ...t, on: !t.sensitive || !!this.allowed.get(`${s.name} ${t.name}`) })) ?? null };
    }) };
  }
  private skillRows(): Body[] {
    return this.skills.filter((s) => s.scope === "user").map((s) => ({ key: `${s.scope}:${s.name}`, name: s.name, scope: s.scope, home: s.home ?? "claude", claude_only: !!s.claudeOnly, conflict: !!s.conflict, on: this.skillOn(s) }));
  }
  private read(sub: string, project: string, session: string): Reply {
    const chat = this.chat(session);
    if (sub === "chat-search") return chat ? ok({ hits: [] }) : no(404, "not found");
    if (sub === "mcp-share") return ok(this.sharing());
    if (sub === "skill-share") return ok({ skills: this.skillRows() });
    // A chat it doesn't have reads as no chat at all.
    if (sub === "rules") return ok({ rules: this.rules(project || chat?.project || "", chat ? session : "") });
    return ok({ project: [], catalog: [], system: this.skills.filter((s) => (s.home ?? "claude") === "claude" && s.scope === "user").map((s) => ({ id: s.name, name: s.name, description: `What ${s.name} does`, scope: "system" })) });
  }
  private write(sub: string, b: Body): Reply {
    const on = b.on === null || b.on === undefined ? null : b.on === true, level = (text(b.level) || "machine") as Level, chat = this.chat(text(b.session_id)), project = text(b.project) || chat?.project || "";
    if (sub === "tool-policy" || sub === "rules") {
      if (sub === "rules" && !RULES.some((r) => r.id === b.id)) return no(400, "No such rule.");
      if (level === "chat" && !chat) return no(400, "That needs a chat.");
      if (level === "project" && !project) return no(400, "That needs a project.");
      const at = level === "chat" ? chat!.id : project;
      if (sub === "tool-policy") { this.pick(level, at, text(b.section), text(b.name), text(b.agent), on); return ok({ ok: true }); }
      this.rule(level, at, text(b.id), on, (b.fields as Body | undefined) ?? {});
      return ok({ ok: true, rules: this.rules(project, chat?.id ?? "") });
    }
    if (sub === "mcp-share") {
      // Without a folder it only finds the servers that aren't a project's own.
      if (!this.servers.some((s) => s.name === b.name && !s.project)) return no(404, "no such server");
      if ("tool" in b) this.allowed.set(`${text(b.name)} ${text(b.tool)}`, on === true); else this.older.set(`${text(b.name)} ${text(b.agent)}`, on === true);
      return ok({ ok: true });
    }
    this.shared.set(text(b.key), on === true); return ok({ ok: true, skills: this.skillRows() });
  }
}

export function addTools(world: MockWorld): Map<string, MockTools> {
  return new Map([...world.desktops].map(([id, d]) => [id, new MockTools(d)]));
}

/** Invented things to share, one for each way a row can look. */
export function furnish(t: MockTools): void {
  t.servers = [
    { name: "browser", home: "claude", known: true, tools: [{ name: "open_page", sensitive: false }, { name: "read_page", sensitive: false }] },
    { name: "notes", home: "claude" },
    { name: "memory", home: "kimi", tools: [{ name: "recall", sensitive: false }, { name: "delete_memory", sensitive: true }] },
    { name: "tickets", home: "claude", remote: true, tools: [{ name: "list_tickets", sensitive: false }, { name: "deploy_fix", sensitive: true }] },
    { name: "shop-db", home: "claude", holdsKey: true, project: "/shop", tools: [{ name: "get_secret", sensitive: true }] },
  ];
  t.skills = [{ name: "release-notes", scope: "user" }, { name: "deep-review", scope: "user", claudeOnly: true }, { name: "tidy", scope: "user", conflict: true }, { name: "checkout", scope: "project", project: "/shop" }];
}

/**
 * Studio (admin, Experimental on), Laptop (work) and Attic server (a guest). `twins`: Old tower
 * is paired too, at admin, also called Studio, with servers and a project of the same names.
 */
export function createToolsDemo(o: MockWorldOptions & { twins?: boolean } = {}): { world: MockWorld; tools: Map<string, MockTools> } {
  const specs = demoDesktops(), studio = specs.find((d) => d.id === IDS.studio)!, tower = specs.find((d) => d.id === IDS.tower)!;
  studio.experimental = true;
  if (o.twins) { tower.name = studio.name; tower.experimental = true; tower.projects = [...tower.projects, "/shop"]; }
  const world = createMockWorld(specs, { latencyMs: 80, ...o });
  for (const n of ["studio", "laptop", "attic", ...(o.twins ? ["tower"] : [])] as DemoName[]) world.pairNow(IDS[n], n === "tower" ? { ...DEMO_PAIRING[n].grant, level: "admin", kind: "mine" } : DEMO_PAIRING[n].grant);
  const tools = addTools(world);
  for (const t of tools.values()) furnish(t);
  return { world, tools };
}
