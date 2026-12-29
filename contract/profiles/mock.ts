/**
 * Agent profiles and moving a chat to another agent, for the mock desktops of contract/mock.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. `addProfiles(world)` stands in front of
 * each desktop's `handle`, so nothing in contract/mock changes, and another domain's mock can
 * stand in front of this one. Who is let in and every fault of `world.lose` stay the mock
 * desktop's own. The rules are profiles.py's and handoff.py's, in their order and words;
 * profiles.check.ts holds them to answers.json, which the real handlers wrote.
 */
import { CLAUDE_EFFORTS, CLAUDE_MODES, type Level } from "../../shared/node/index.ts";
import type { AgentProfile } from "../../shared/profiles/index.ts";
import type { MockDesktop, Reply } from "../mock/desktop.ts";
import { DEMO_PAIRING, demoDesktops, IDS, type DemoName } from "../mock/fixtures.ts";
import { createMockWorld, type MockWorld, type MockWorldOptions } from "../mock/world.ts";

type Body = Record<string, unknown>;
const LEVELS: Level[] = ["run", "work", "admin"];
const LABEL: Record<string, string> = { claude: "Claude", codex: "Codex" };
/** The routes this file answers, all of them the desktop's own. */
export const PROFILE_ROUTES = [
  { method: "GET", path: "profiles", level: "run" },
  { method: "POST", path: "profiles", level: "admin" },
  { method: "POST", path: "project/profile", level: "admin" },
  { method: "GET", path: "session/brief", level: "admin" },
  { method: "GET", path: "session/handoff", level: "admin" },
  { method: "POST", path: "session/profile", level: "admin" },
] as const;

const ok = (body: unknown): Reply => ({ status: 200, body });
const no = (status: number, error: string): Reply => ({ status, body: { error } });
const text = (v: unknown): string => String(v ?? "").trim();

export class MockProfiles {
  readonly desktop: MockDesktop;
  /** The default somebody picked. Null: its first Claude profile. */
  picked: string | null = null;
  /** Claude logins it can run on, besides the default one. */
  logins = ["2"];
  /** Runs right before a write is acted on: somebody at the desktop changes something at that very moment. */
  atWrite: (() => void) | null = null;
  /** Chats that are another chat's helpers. */
  readonly helpers = new Set<string>();
  /** Chats whose page shows a history that the store doesn't have. */
  readonly unkept = new Set<string>();
  /** What the next turn of a chat is told, as the store would keep it. */
  readonly handoffs = new Map<string, { from: string; to: string; scope: string }>();
  /** Chat → agent → how many of its turns that agent's own session has seen. */
  private readonly sessions = new Map<string, Map<string, number>>();
  private made = 0;

  constructor(desktop: MockDesktop) {
    this.desktop = desktop;
    desktop.spec.profiles = [...(desktop.spec.profiles ?? [])];
    desktop.spec.projectDefaults = { ...desktop.spec.projectDefaults };
    const inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => {
      const [bare = "", search = ""] = path.split("?", 2), sub = bare.replace("/node/api/", ""), body = (sent ?? {}) as Body;
      const route = PROFILE_ROUTES.find((r) => r.method === method && r.path === sub);
      if (!route) return method === "POST" && (sub === "sessions" || sub === "run") ? this.withDefault(text(body.project), () => inner(from, method, path, sent)) : inner(from, method, path, sent);
      // Whoever isn't let in hears that first, whatever they asked for.
      const gate = inner(from, "GET", "/node/info", undefined), level = desktop.device?.level;
      if (gate.status !== 200 || !level) return gate;
      if (LEVELS.indexOf(level) < LEVELS.indexOf(route.level)) return no(403, `this device's access (${level}) doesn't include that`);
      if (desktop.lacks.has(sub) || desktop.lacks.has(sub.split("/")[0]!)) return no(404, "not found");
      const q = (k: string) => decodeURIComponent(search.split("&").find((p) => p.startsWith(`${k}=`))?.slice(k.length + 1) ?? "");
      if (method === "GET") return sub === "profiles" ? ok(this.list()) : sub === "session/brief" ? this.brief(q("session")) : this.look(q("session"), q("profile"));
      const act = this.atWrite;
      this.atWrite = null;
      act?.();
      if (sub === "project/profile") return this.project(text(body.project), text(body.profile_id));
      if (sub === "session/profile") return this.bind(text(body.session_id), text(body.profile_id), text(body.scope) || "whole") ?? inner(from, method, path, sent);
      return this.write(body);
    };
  }

  // ── At the desktop ─────────────────────────────────────────────────────────

  get profiles(): AgentProfile[] { return this.desktop.spec.profiles!; }
  get(id: string | null | undefined): AgentProfile | undefined { return this.profiles.find((p) => p.id === id); }
  /** Somebody there edits one. */
  edit(id: string, fields: Partial<AgentProfile>): void { this.desktop.spec.profiles = this.profiles.map((p) => (p.id === id ? { ...p, ...fields } : p)); }
  get default(): string | null { return this.get(this.picked)?.id ?? this.profiles.find((p) => p.agent === "claude" && (!p.account || this.logins.includes(p.account)))?.id ?? null; }

  // ── The routes ─────────────────────────────────────────────────────────────

  private chat(id: string) { return this.desktop["chats"].get(id); }
  private withDefault(project: string, act: () => Reply): Reply {
    const all = this.desktop.spec.projectDefaults!, own = all[project], d = this.default;
    if (this.get(own) || !d) return act();
    all[project] = d;
    try { return act(); } finally { if (own === undefined) delete all[project]; else all[project] = own; }
  }
  private list() {
    return { profiles: this.profiles, default: this.default, project_defaults: Object.fromEntries(Object.entries(this.desktop.spec.projectDefaults!).filter(([, id]) => this.get(id))),
      providers: Object.entries(LABEL).map(([id, label]) => ({ id, label })) };
  }
  private clean(f: Body, keep?: string): AgentProfile | string {
    const name = text(f.name), agent = text(f.agent) || "claude", account = text(f.account), model = text(f.model), mode = text(f.mode), effort = text(f.effort);
    if (!name || [...name].length > 32) return "name must be 1-32 characters";
    if (this.profiles.some((p) => p.name === name && p.id !== keep)) return `a profile named '${name}' already exists`;
    if (!Object.hasOwn(LABEL, agent)) return `unknown agent '${agent}'`;
    if (agent === "claude") {
      if (account && !this.logins.includes(account)) return `no usable Claude account in slot '${account}'`;
      if (mode && !CLAUDE_MODES.some((m) => m.id === mode)) return `unknown permission mode '${mode}'`;
      if (effort && !CLAUDE_EFFORTS.some((e) => e.id === effort)) return `unknown effort '${effort}'`;
    } else if (account) return `no ${agent} account '${account}'`;
    else if (/claude|opus|sonnet|haiku|fable/i.test(model)) return "Claude models run in a Claude profile";
    return { id: keep ?? `p_${(++this.made).toString(16).padStart(8, "0")}`, name, agent, account, model, mode, effort, style: agent === "claude" ? text(f.style) : "", tools: (f.tools as string[] | null | undefined) ?? null };
  }
  private write(b: Body): Reply {
    const id = text(b.id), was = this.get(id), { spec } = this.desktop;
    if (b.action === "create") {
      const p = this.clean(b);
      if (typeof p === "string") return no(400, p);
      spec.profiles = [...this.profiles, p];
      return ok({ ok: true, profile: p });
    }
    if (b.action === "default") {
      if (id && !was) return no(404, "no such profile");
      this.picked = id || null;
      return ok({ ok: true, default: this.default });
    }
    if (b.action !== "update" && b.action !== "delete") return no(400, "action must be create, update, delete or default");
    if (!was) return no(404, "no such profile");
    const on = [...this.desktop["chats"].values()].filter((c) => c.chat.profile_id === id);
    if (b.action === "update") {
      const merged = { ...was, ...b };
      if ((text(merged.agent) || "claude") !== was.agent) return no(400, "A profile's agent can't change; make a new profile");
      if (was.agent !== "claude" && text(merged.account) !== was.account && on.some((c) => c.turns.length)) return no(400, "Sessions on this profile already ran under its account; make a new profile for the other account");
      const p = this.clean(merged, id);
      if (typeof p === "string") return no(400, p);
      this.edit(id, p);
      return ok({ ok: true, profile: p });
    }
    // store.unbind_profile: a Claude chat keeps what it was given. Another agent's goes to Claude with nothing, and nobody tells Claude.
    for (const { chat } of on) {
      const keep = was.agent === "claude";
      Object.assign(chat, { profile_id: null, model: keep ? chat.model || was.model || null : null, permission_mode: keep ? chat.permission_mode || was.mode || null : null, effort: keep ? chat.effort || was.effort || null : null });
    }
    spec.profiles = this.profiles.filter((p) => p.id !== id);
    spec.projectDefaults = Object.fromEntries(Object.entries(spec.projectDefaults!).filter(([, v]) => v !== id));
    return ok({ ok: true });
  }
  /** The real one takes any word for a project. */
  private project(project: string, id: string): Reply {
    if (id && !this.get(id)) return no(400, "no such profile");
    if (id) this.desktop.spec.projectDefaults![project] = id; else delete this.desktop.spec.projectDefaults![project];
    return ok({ ok: true, project_defaults: this.list().project_defaults });
  }

  private row(id: string) {
    const c = this.chat(id)!;
    return { ...this.desktop["brief"](c.chat), ...(this.desktop.experimental ? { parent_session: this.helpers.has(id) ? "a chat" : null } : {}) };
  }
  private brief(id: string): Reply { return this.chat(id) ? ok({ session: this.row(id) }) : no(404, "not found"); }
  private look(id: string, pid: string): Reply {
    if (!this.desktop.experimental) return no(409, "The experimental features are off. Turn them on in Settings.");
    const c = this.chat(id), p = this.get(pid);
    if (!c) return no(404, "not found");
    if (pid && !p) return no(404, "no such profile");
    const now = this.row(id), to = p?.agent ?? "claude", seen = this.sessions.get(id)?.get(to), turns = this.unkept.has(id) ? [] : c.turns.slice(seen ?? 0);
    const ids = new Set(turns.map((t) => t.id)), words = turns.map((t) => t.prompt).join("").length + c.events.filter((e) => ids.has(e.turn_id) && e.type === "result").map((e) => String((e as { result?: unknown }).result ?? "")).join("").length;
    const tokens = Math.floor(words / 4), budget = 140000;
    return ok({ needs_dialog: (to !== now.agent || (to !== "claude" && (p?.account ?? "") !== now.account)) && c.turns.length > 0, from: LABEL[now.agent!], to: LABEL[to], resumes: seen !== undefined,
      turns: turns.length, tokens, with_tools: tokens, budget, fits: tokens <= budget, recent: Math.min(5, turns.length), refusal: this.refusal(c.chat.origin) });
  }
  private refusal(origin: string | null | undefined): string | null { return (origin ?? "").startsWith("rivendell") ? "A Rivendell job stays on its own agent." : null; }

  /** Only a chat that ran, with Experimental on, is moved here. The rest is the mock desktop's own answer (null). */
  private bind(id: string, pid: string, scope: string): Reply | null {
    const c = this.chat(id), p = this.get(pid);
    if (!c || (pid && !p) || pid === (c.chat.profile_id ?? "") || !this.desktop.experimental || !(c.turns.length || c.chat.origin === "vscode")) return null;
    const from = this.row(id).agent!, to = p?.agent ?? "claude";
    if (from === to) return null;
    const why = this.refusal(c.chat.origin) ?? (this.helpers.has(id) ? "A helper stays on the provider it was started on." : this.desktop["live"](id) ? "A turn is running. Change this after it finishes." : null);
    if (why) return no(409, why);
    const own = this.sessions.get(id) ?? new Map<string, number>();
    this.sessions.set(id, own.set(from, c.turns.length));
    this.handoffs.set(id, { from, to, scope: scope === "recent" ? "recent" : "whole" });
    Object.assign(c.chat, { profile_id: p?.id ?? null, agent: to, model: null, permission_mode: null, effort: null });
    return ok({ ok: true, profile_id: pid || null, session: this.row(id) });
  }
}

export function addProfiles(world: MockWorld): Map<string, MockProfiles> {
  return new Map([...world.desktops].map(([id, d]) => [id, new MockProfiles(d)]));
}

/** Studio (admin), Laptop (work) and Attic server (a guest), as contract/mock has them. `twins`: Old tower is paired too, at admin, and also called Studio, with a profile of the same id and name. */
export function createProfilesDemo(o: MockWorldOptions & { twins?: boolean } = {}): { world: MockWorld; profiles: Map<string, MockProfiles> } {
  const specs = demoDesktops(), studio = specs.find((d) => d.id === IDS.studio)!, tower = specs.find((d) => d.id === IDS.tower)!;
  studio.chats.find((c) => c.chat.id === IDS.shortChat)!.chat.profile_id = "p_careful";
  studio.chats.find((c) => c.chat.id === IDS.shortChat)!.chat.permission_mode = null;
  if (o.twins) { tower.name = studio.name; tower.profiles = [{ ...studio.profiles![0]! }]; }
  const world = createMockWorld(specs, { latencyMs: 80, ...o });
  for (const n of ["studio", "laptop", "attic", ...(o.twins ? ["tower"] : [])] as DemoName[]) world.pairNow(IDS[n], DEMO_PAIRING[n].grant);
  return { world, profiles: addProfiles(world) };
}
