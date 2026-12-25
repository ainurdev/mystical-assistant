/**
 * Helpers, Claude's own sub-agents and their messages for the mock desktops of contract/mock.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. `addTeam(world)` stands in front of each
 * desktop's `handle`, so contract/mock stays as it is and other mocks can stand there too: who is let
 * in, and every fault of `world.lose`, are the mock desktop's own. What another mock already answers
 * about a chat (its brief, its folder, its Git level) is kept, and what it leaves out, or what this
 * spec says of that very chat, is put in.
 *
 * No agent works. A helper is a row with a turn that ends after `turnMs` of the clock, or when a test
 * calls `finish`. What a message, a release or a stop reached is in `reached`, in order. Like the real
 * one, a helper's end is reported to main, and that starts a turn of main when it is idle.
 */
import type { Level } from "../../shared/node/index.ts";
import { MESSAGES_SHOWN, RANGES, TEAM_ROUTES, type AgentRow, type ClaudeAgent, type Limits, type Message, type TeamConfig } from "../../shared/team/wire.ts";
import { realClock, type Clock } from "../mock/clock.ts";
import type { MockDesktop, Reply } from "../mock/desktop.ts";
import { createDemoWorld, IDS, type DemoName } from "../mock/fixtures.ts";
import type { MockWorld, MockWorldOptions } from "../mock/world.ts";

type Body = Record<string, unknown>;
const ok = (body: object): Reply => ({ status: 200, body });
const no = (status: number, error: string): Reply => ({ status, body: { error } });
const OFF = no(409, "The experimental features are off. Turn them on in Settings.");
const LEVELS: Level[] = ["run", "work", "admin"];
const YOU = "⇄ From the user, sent to you directly:";

export interface HelperSpec { id: string; name: string; write?: boolean; brief: string; status?: string; activity?: string; needs?: boolean; mode?: string | null; provider?: string; agent?: string; account?: string; model?: string | null; has_copy?: boolean; conflict?: boolean; node?: string; git?: string; cwd?: string; toolsOff?: string[] }
export interface ClaudeSpec extends ClaudeAgent { workflow?: string; parent?: string; now?: string; steps?: string[] }
export interface TeamSpec {
  /** Its Experimental switch. Left out: as the desktop has it. */
  on?: boolean;
  defaults?: Limits;
  chats?: Record<string, { config?: Partial<TeamConfig>; helpers?: HelperSpec[]; claude?: ClaudeSpec[]; opaque?: { name: string; provider: string; status: string }[]; messages?: (Pick<Message, "sender" | "recipient" | "kind" | "body" | "state">)[]; /** Its turns run on this machine. `rows` null: that one doesn't answer. */ away?: { node: string; rows: AgentRow[] | null }; mode?: string; git?: string; toolsOff?: string[] }>;
  projectGit?: string;
  helperProfile?: string;
}
interface Helper extends HelperSpec { chat: string; status: string; job: string | null; /** Its newest turn's id, as its page has it. */ turn: string; at: number }
interface Team { config: TeamConfig; helpers: Helper[]; claude: ClaudeSpec[]; opaque: { name: string; provider: string; status: string }[]; messages: Message[]; away?: { node: string; rows: AgentRow[] | null }; mode?: string; git?: string; toolsOff?: string[] }

export class MockTeam {
  readonly desktop: MockDesktop;
  /** Whom a message, a release or a stop reached, and how: "turn" starts one, "steer" lands in one, "stop" asks. */
  readonly reached: { how: "turn" | "steer" | "stop"; who: string; text: string }[] = [];
  /** How long a helper's turn takes. */
  turnMs = 45_000;
  private readonly defaults: Limits;
  private readonly teams = new Map<string, Team>();
  private readonly spec: TeamSpec;
  private readonly inner: MockDesktop["handle"];
  private readonly clock: Clock;
  private readonly soon: { sub: string; act: () => void }[] = [];
  private from: Parameters<MockDesktop["handle"]>[0] = { deviceId: "", route: "lan" };
  private made = 0;

  constructor(desktop: MockDesktop, spec: TeamSpec, clock: Clock) {
    this.desktop = desktop; this.clock = clock; this.spec = JSON.parse(JSON.stringify(spec)) as TeamSpec;
    this.defaults = this.spec.defaults ?? { helpers: "ask", max_agents: 5, max_hops: 20, per_account: 3 };
    if (this.spec.on !== undefined) desktop.experimental = this.spec.on;
    for (const [id, t] of Object.entries(this.spec.chats ?? {})) {
      const team = this.team(id);
      Object.assign(team, { claude: t.claude ?? [], opaque: t.opaque ?? [], away: t.away, mode: t.mode, git: t.git, toolsOff: t.toolsOff });
      Object.assign(team.config, t.config);
      for (const h of t.helpers ?? []) this.addHelper(id, h);
      for (const m of t.messages ?? []) team.messages.push(this.message(m));
    }
    this.inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => this.handle(from, method, path, sent);
  }

  // ── At the desktop ─────────────────────────────────────────────────────────

  /** A race: `act` happens right before the next request for this route is answered. */
  before(sub: string, act: () => void): void { this.soon.push({ sub, act }); }
  addHelper(chat: string, h: HelperSpec): void {
    const turn = this.jobId();
    this.team(chat).helpers.push({ ...h, chat, status: h.status ?? "running", job: (h.status ?? "running") === "running" ? turn : null, turn, at: this.clock.now() });
  }
  config(chat: string): TeamConfig { return this.team(chat).config; }
  messages(chat: string): Message[] { return this.team(chat).messages; }
  helper(chat: string, name: string): HelperSpec & { status: string; job: string | null } { const h = this.team(chat).helpers.find((x) => x.name === name); if (!h) throw new Error(`no helper ${name}`); return h; }
  /** An agent writes to another: held while the chat is, and past its hops. */
  agentSays(chat: string, sender: string, recipient: string, body: string, kind = "message"): Message {
    const t = this.team(chat), last = t.messages.map((m) => m.sender).lastIndexOf("you"), hops = t.messages.slice(last + 1).filter((m) => m.kind === "message").length;
    // Said a moment ago already: dropped, as the real one does for agents and never for a person.
    const again = t.messages.slice(-50).some((m) => m.sender === sender && m.recipient === recipient && m.body === body && this.clock.now() / 1000 - m.at < 120);
    if (!again && kind === "message" && hops >= t.config.max_hops) t.config.held = true;
    return this.post(chat, { sender, recipient, kind, body, state: again ? "dropped" : t.config.held ? "held" : "queued" });
  }
  /** A helper's turn ends, and main hears of it. */
  finish(chat: string, name: string, how: "done" | "failed" | "stopped" = "done"): void {
    const h = this.helper(chat, name);
    h.status = how; h.job = null; h.needs = false; h.activity = "";
    this.agentSays(chat, name, "main", how === "stopped" ? `${name} was stopped by the user.` : how === "failed" ? `${name} failed: no reason given` : `${name} finished.`, "result");
    this.flush(chat);
  }
  /** An agent that takes nothing into its running turn: what is for it stays in line. */
  readonly deaf = new Set<string>();
  /** The next message somebody sends is dropped there. */
  dropNext = false;
  mainBusy(chat: string): boolean { return this.desktop.turnsOf(chat).at(-1)?.status === "running"; }

  // ── What it does with a message ────────────────────────────────────────────

  private jobId(): string { return `7ea3${(++this.made).toString(16).padStart(28, "0")}`; }
  private message(m: Pick<Message, "sender" | "recipient" | "kind" | "body" | "state">): Message { return { id: `7e55${(++this.made).toString(16).padStart(28, "0")}`, at: this.clock.now() / 1000, ...m }; }
  private team(chat: string): Team {
    let t = this.teams.get(chat);
    if (!t) this.teams.set(chat, t = { config: { ...this.defaults, held: false }, helpers: [], claude: [], opaque: [], messages: [] });
    return t;
  }
  private find(chat: string, name: string): Helper | "main" | null { const low = name.toLowerCase(); return low === "main" || low === "lead" ? "main" : this.team(chat).helpers.find((h) => h.name.toLowerCase() === low) ?? null; }
  private post(chat: string, m: Pick<Message, "sender" | "recipient" | "kind" | "body" | "state">): Message {
    const made = this.message(m), said = { ...made };
    this.team(chat).messages.push(made);
    if (made.state === "queued") this.deliver(chat, made);
    return said;             // as posted: the real answer says "queued" too
  }
  private deliver(chat: string, m: Message): void {
    const all: (Helper | "main" | null)[] = m.recipient === "all" ? ["main", ...this.team(chat).helpers] : [this.find(chat, m.recipient)];
    const text = m.sender === "you" ? `${YOU}\n\n${m.body}` : `⇄ ${m.sender} says.\n\n${m.body}`;
    let told = true;
    if (this.dropNext) { this.dropNext = false; m.state = "dropped"; return; }
    for (const to of all) {
      if (!to) { m.state = "dropped"; return; }
      if ((to === "main" ? "main" : to.name) === m.sender) continue;
      const busy = to === "main" ? this.mainBusy(chat) : !!to.job;
      if (busy && this.deaf.has(to === "main" ? "main" : to.name)) { told = false; continue; }
      this.reached.push({ how: busy ? "steer" : "turn", who: to === "main" ? "main" : to.name, text: m.body });
      if (busy) continue;
      if (to === "main") this.desktop.sendThere(chat, text);
      else Object.assign(to, { status: "running", job: to.turn = this.jobId(), at: this.clock.now(), activity: "Reading your message" });
    }
    if (told) m.state = "delivered";
  }
  /** What waits in line goes out when a turn ends, and not on hold (channel.flush). */
  private flush(chat: string): void { const t = this.team(chat); if (!t.config.held) for (const m of t.messages.filter((x) => x.state === "queued")) this.deliver(chat, m); }
  private stop(h: Helper): void { this.reached.push({ how: "stop", who: h.name, text: "" }); this.finish(h.chat, h.name, "stopped"); }
  private catchUp(): void { for (const t of this.teams.values()) for (const h of t.helpers) if (h.job && !h.needs && this.clock.now() - h.at >= this.turnMs) this.finish(h.chat, h.name); }

  // ── The routes ─────────────────────────────────────────────────────────────

  private helpers(): Helper[] { return [...this.teams.values()].flatMap((t) => t.helpers); }
  private handle(from: Parameters<MockDesktop["handle"]>[0], method: string, path: string, sent: unknown): Reply {
    const [bare = "", search = ""] = path.split("?", 2), sub = bare.replace("/node/api/", ""), body = (sent ?? {}) as Body;
    const q = (k: string) => decodeURIComponent(new RegExp(`(?:^|&)${k}=([^&]*)`).exec(search)?.[1] ?? "");
    this.from = from;
    const i = this.soon.findIndex((x) => x.sub === sub);
    if (i >= 0) this.soon.splice(i, 1)[0]!.act();
    this.catchUp();
    const got = this.inner(from, method, path, sent), [head, id = "", verb] = sub.split("/");
    // A helper's session is one the mock desktop never heard of.
    if (got.status === 404 && method === "GET" && head === "sessions") { const h = this.helpers().find((x) => x.id === id); return h ? ok(this.page(h)) : got; }
    if (got.status === 200 && method === "GET" && head === "sessions" && id && this.teams.get(id)?.away) return ok({ ...(got.body as Body), session: { ...((got.body as Body).session as Body), node: this.teams.get(id)!.away!.node } });
    if (got.status === 404 && head === "run" && id) { const h = this.helpers().find((x) => x.job === id); return h && this.desktop.device!.level === "admin" ? this.run(h, verb, body) : got; }
    if (got.status === 200 && method === "GET" && sub === "running") {
      const b = got.body as { jobs: Body[] };
      return ok({ ...b, jobs: [...b.jobs, ...this.helpers().filter((h) => h.job).map((h) => ({ session_id: h.id, job_id: h.job, project: null, title: h.name, started: h.at / 1000, activity: { state: "working", label: h.activity ?? "", tools: 0 } }))] });
    }
    const known = TEAM_ROUTES.find((r) => r.method === method && r.path === sub);
    if (!known) return got;
    if (sub === "session/brief" && got.status !== 501) return got.status === 404 ? this.brief(q("session")) : got.status === 200 ? this.brief(q("session"), (got.body as { session: Body }).session) : got;
    const git = sub === "git-level" && got.status === 200 ? this.gitOf(q("session")) : null;
    if (git) return ok({ ...(got.body as Body), ...git });
    if (got.status !== 501) return got;
    const level = this.desktop.device!.level;
    if (LEVELS.indexOf(level) < LEVELS.indexOf(known.level)) return no(403, `this device's access (${level}) doesn't include that`);
    if (this.desktop.lacks.has(head!)) return no(404, "No such route.");
    if (sub === "agents") return this.claude(q("session"));
    if (sub === "agents/activity") return this.activity(q("session"), q("agent"), q("workflow"), Number(q("cursor")) || 0);
    if (sub === "team") return this.now(q("session"));
    if (sub === "session/brief") return this.brief(q("session"));
    if (sub === "git-level") return ok(this.gitOf(q("session")) ?? { level: this.spec.projectGit ?? "ask", source: this.spec.projectGit ? "project" : "default" });
    if (!this.desktop.experimental) return OFF;
    if (sub === "project/helper") return ok({ profile_id: this.spec.helperProfile ?? "" });
    if (sub === "tree") return this.tree(q("session"), q("ids"));
    const sid = method === "GET" ? q("session") : String(body.session_id ?? ""), chat = this.helpers().find((h) => h.id === sid)?.chat ?? sid;
    if (!this.chat(chat)) return no(404, "not found");
    const t = this.team(chat);
    if (sub === "channel") return ok({ config: t.config, messages: t.messages.slice(-MESSAGES_SHOWN), chat, main: this.main(chat), rows: this.rows(chat) });
    if (sub === "channel/send") {
      const text = String(body.text ?? "").trim(), to = String(body.to || "main");
      if (!text) return no(400, "nothing to send");
      if (to !== "all" && !this.find(chat, to)) return no(404, `no agent called ${to}`);
      return ok({ ok: true, message: this.post(chat, { sender: "you", recipient: to, kind: "human", body: text, state: "queued" }) });
    }
    if (sub === "channel/hold") {
      t.config.held = body.held === true;
      if (!t.config.held) for (const m of t.messages.filter((x) => x.state === "held" || x.state === "queued")) this.deliver(chat, m);
      return ok({ ok: true, config: t.config });
    }
    if (sub === "channel/edit") {
      const m = t.messages.find((x) => x.id === body.id && x.state === "held");
      if (!m) return no(409, "only a held message can change");
      if (body.drop === true) m.state = "dropped"; else m.body = String(body.body ?? "").trim();
      return ok({ ok: true });
    }
    if (sub === "channel/stop") {
      const busy = t.helpers.filter((h) => h.job), main = this.mainBusy(chat);
      if (main) { this.reached.push({ how: "stop", who: "main", text: "" }); this.stopMain(chat); }
      for (const h of busy) this.stop(h);
      return ok({ ok: true, stopped: busy.length + (main ? 1 : 0) });
    }
    return this.limits(t, (body.config ?? {}) as Body);
  }
  private limits(t: Team, c: Body): Reply {
    const clean: Partial<Limits> = {};
    if ("helpers" in c) { if (!["off", "ask", "auto"].includes(String(c.helpers))) return no(400, "helpers must be off, ask or auto"); clean.helpers = c.helpers as Limits["helpers"]; }
    for (const [k, [lo, hi]] of Object.entries(RANGES)) if (k in c) { const n = Number(c[k]); if (!(n >= lo && n <= hi)) return no(400, `${k} must be ${lo}-${hi}`); clean[k as keyof typeof RANGES] = n; }
    Object.assign(t.config, clean);
    return ok({ ok: true, config: t.config });
  }
  /** Through the desktop's own route, so its turn ends as any stopped one does. */
  private stopMain(chat: string): void {
    const jobs = (this.inner(this.from, "GET", "/node/api/running", undefined).body as { jobs: { session_id: string; job_id: string }[] }).jobs;
    for (const j of jobs) if (j.session_id === chat) this.inner(this.from, "POST", `/node/api/run/${j.job_id}/interrupt`, {});
  }

  /** As the desktop lists it, with what its next turn runs in; an archived one or a copy as it is stored. */
  private chat(id: string): Body | null {
    if (!id) return null;
    const all = this.inner(this.from, "GET", "/node/api/sessions", undefined).body as { sessions?: Body[] }, one = all.sessions?.find((c) => c.id === id);
    return one ?? (this.desktop.spec.chats.find((c) => c.chat.id === id)?.chat as unknown as Body | undefined) ?? null;
  }
  private main(chat: string): AgentRow { const busy = this.mainBusy(chat); return { key: chat, kind: "main", name: "main", provider: "Claude", account: "", model: "opus", status: busy ? "running" : "idle", needs: false, detail: true, session_id: chat, started: null, updated: this.clock.now() / 1000, activity: busy ? "Reading the reports" : "" }; }
  private rows(chat: string): AgentRow[] {
    const t = this.team(chat), at = this.clock.now() / 1000;
    return [
      ...t.helpers.map((h): AgentRow => ({ key: h.id, kind: "member", name: h.name, provider: h.provider ?? "Claude", account: h.account ?? "", model: h.model ?? null, status: h.status, needs: !!h.needs, detail: true, session_id: h.id, started: h.at / 1000, updated: at, write: !!h.write, brief: h.brief.slice(0, 300), conflict: !!h.conflict, merged: h.status === "merged", has_copy: h.has_copy ?? (!!h.write && !["merged", "discarded"].includes(h.status)), activity: h.job ? h.activity ?? "" : "" })),
      ...t.claude.map((a): AgentRow => ({ key: `${chat}:${a.workflow ? `${a.workflow}::` : ""}${a.agent_id}`, kind: "subagent", name: a.description || a.agent_type || "subagent", provider: "Claude", model: a.model ?? null, status: a.status ?? "done", needs: false, detail: true, session_id: chat, agent_id: a.agent_id, workflow: a.workflow ?? null, started: at, updated: at, owner: "main", activity: "" })),
      ...t.opaque.map((o): AgentRow => ({ key: `${chat}:opaque:${o.name}`, kind: "opaque", name: o.name, provider: o.provider, status: o.status, needs: false, detail: false, started: at, updated: at, owner: "main", activity: "" })),
    ];
  }
  private tree(one: string, ids: string): Reply {
    if (one) return this.chat(one) ? ok({ rows: this.rows(one) }) : no(404, "not found");
    const trees: Record<string, AgentRow[]> = {};
    for (const id of ids.split(",")) {
      const there = (this.teams.get(id)?.away?.rows ?? []).map((r) => ({ ...r, key: `${id}:node:${r.key}`, ...(r.kind === "member" ? { detail: false, session_id: null } : {}) }));
      const rows = this.chat(id) ? [...this.rows(id), ...there] : [];
      if (rows.length) trees[id] = rows;
    }
    return ok({ trees });
  }
  private claude(id: string): Reply {
    if (!this.chat(id) && !this.helpers().some((h) => h.id === id)) return no(404, "not found");
    const all = this.teams.get(id)?.claude ?? [], plain = (a: ClaudeSpec): ClaudeAgent => ({ agent_id: a.agent_id, description: a.description ?? "", agent_type: a.agent_type ?? "agent", status: a.status ?? "done", model: a.model ?? null, started_at: 0, updated_at: 0 });
    const runs = [...new Set(all.flatMap((a) => a.workflow ?? []))];
    return ok({ running: all.filter((a) => a.status === "running").length, total: all.length, agents: all.filter((a) => !a.workflow).map(plain), workflows: runs.map((run_id) => ({ run_id, agents: all.filter((a) => a.workflow === run_id).map(plain) })) });
  }
  private now(id: string): Reply {
    const all = this.teams.get(id)?.claude ?? [];
    return ok({ agents: all.filter((a) => !a.workflow).map((a) => ({ id: a.agent_id, name: a.description, parent: a.parent ?? "main", now: a.status === "running" ? a.now ?? "" : "", tools: a.steps?.length ?? 0 })), messages: [], counts: {}, main: null, names: { ...Object.fromEntries(all.map((a) => [a.agent_id, a.description ?? ""])), main: "Main agent" } });
  }
  private activity(id: string, agent: string, run: string, cursor: number): Reply {
    const a = this.teams.get(id)?.claude.find((x) => x.agent_id === agent && (x.workflow ?? "") === run);
    if (!a) return ok({ turns: [], events: [], next_cursor: cursor, status: "done", description: "", agent_type: "" });
    const steps = a.steps ?? [];
    return ok({ turns: [{ id: agent, prompt: `${a.description}. Say what you find.` }], events: steps.slice(cursor).map((x, n) => (/^(Read|Grep|Bash) /.test(x) ? { type: "tool", name: x.split(" ")[0], summary: x.replace(/^\S+ /, ""), seq: cursor + n } : { type: "text", text: x, seq: cursor + n })), next_cursor: steps.length, status: a.status ?? "done", description: a.description ?? "", agent_type: a.agent_type ?? "agent" });
  }
  private gitOf(id: string): { level: string; source: string } | null { const own = this.teams.get(id)?.git ?? this.helpers().find((h) => h.id === id)?.git; return own ? { level: own, source: "chat" } : null; }
  private folder(h: Helper, c: Body): string { return h.cwd ?? (h.write ? `/home/you/work/.worktrees/${String(c.project).slice(1)}/helper-${h.name.toLowerCase()}` : String(c.cwd ?? `/home/you/work${String(c.project)}`)); }
  /** `said`: another mock's answer about this chat. */
  private brief(id: string, said: Body = {}): Reply {
    const h = this.helpers().find((x) => x.id === id), c = this.chat(h?.chat ?? id), t = this.teams.get(id);
    if (!c) return no(404, "not found");
    return ok({ session: h ? { id, title: h.name, project: c.project, agent: h.agent ?? "claude", account: h.account ?? "", model: h.model ?? null, permission_mode: h.mode === undefined ? (h.write ? "acceptEdits" : "plan") : h.mode, profile_id: null, origin: "helper", node: h.node ?? "", parent_session: h.chat, cwd: this.folder(h, c), work_cwd: null, disabled_tools: h.toolsOff ?? [], overrides: [] }
      : { ...said, id, title: c.title, project: c.project, agent: c.agent ?? "claude", account: c.account ?? "", model: c.model ?? null, permission_mode: t?.mode ?? c.permission_mode ?? this.desktop.fallbackMode, profile_id: c.profile_id ?? null, origin: c.origin, node: t?.away?.node ?? c.node ?? "", ...(c.mirror ? { mirror: c.mirror } : {}), parent_session: null,
        cwd: said.cwd ?? c.cwd ?? `/home/you/work${c.project}`, work_cwd: said.work_cwd ?? null, disabled_tools: t?.toolsOff ?? said.disabled_tools ?? [], overrides: [...((c.overrides as string[] | undefined) ?? []), ...(t?.toolsOff ? ["disabled_tools"] : [])] } });
  }
  private page(h: Helper): Body {
    const c = this.chat(h.chat)!, at = h.at / 1000, { turn } = h;
    return { session: { id: h.id, title: h.name, project: c.project, origin: "helper", node: null, cwd: this.folder(h, c), work_cwd: null, updated: at, archived: 0, parent_session: h.chat }, turns: [{ id: turn, seq: 0, prompt: h.brief, status: h.job ? "running" : "done", started: at, elapsed: null, cost: null }],
      events: h.activity ? [{ type: "text", text: h.activity, seq: 0, turn_id: turn, at }] : [], next_cursor: 1, now: this.clock.now() / 1000 };
  }
  /** The card a helper waits with. Its own, for one command: starting helpers is another kind (contract/cardDetails). */
  private card(h: Helper): Body { return { request_id: `card-${h.turn}`, kind: "permission", tool_name: "Bash", summary: "npm run docs", input: { command: "npm run docs" }, cmd: { complete: true, digest: "mock-docs" } }; }
  private run(h: Helper, verb: string | undefined, body: Body): Reply {
    if (verb === "interrupt") this.stop(h);
    else if (verb === "respond" && h.needs && body.request_id === this.card(h).request_id) Object.assign(h, { needs: false, at: this.clock.now(), activity: body.behavior === "deny" ? "Goes on without it" : "Bash npm run docs" });
    else if (verb) return no(409, "the mock's helpers take no answer or message here");
    return ok({ status: h.job ? "running" : "done", now: this.clock.now() / 1000, events: [], next_cursor: 0, pending: h.needs ? [this.card(h)] : [], boot: null, waiting: false, exited: !h.job, ...(verb === "respond" ? { noted: false } : {}) });
  }
}

const hex = (n: number): string => `7ea0${n.toString(16).padStart(28, "0")}`;
/** Studio's helpers, by session id. */
export const HELPERS = { tests: hex(1), reader: hex(2), prices: hex(3), docs: hex(4), tables: hex(5) };
/** What Studio has going on. */
export const STUDIO: TeamSpec = {
  on: true, projectGit: "ask",
  chats: {
    [IDS.longChat]: {
      git: "off", toolsOff: ["WebFetch"],
      helpers: [
        { id: HELPERS.tests, name: "Tests", write: true, brief: "Write a test for each basket rule, discounts first.", activity: "Bash npm test -- discounts", git: "ask" },
        { id: HELPERS.docs, name: "Docs", write: true, needs: true, brief: "Write down how to add a rule.", activity: "Asks to run a command", mode: "default", git: "ask" },
        { id: HELPERS.reader, name: "Reader", brief: "Read the old rules file and list what is never used.", status: "done", provider: "Codex", agent: "codex", account: "work", model: "demo-large", mode: "read-only", git: "ask" },
        { id: HELPERS.prices, name: "Prices", write: true, brief: "Move the price table out of the code.", status: "done", mode: "bypassPermissions", git: "push" },
      ],
      claude: [
        { agent_id: "agent-a1f3", description: "Find every use of applyDiscount", agent_type: "Explore", status: "running", model: "haiku", now: "Grep applyDiscount", steps: ["I'll look for the callers first.", "Grep applyDiscount src/", "Read src/basket/total.ts", "Two callers pass a price that is rounded already."] },
        { agent_id: "agent-b2c4", description: "Check the callers' tests", agent_type: "general-purpose", status: "running", parent: "agent-a1f3", now: "Read basket.test.ts", steps: ["Read basket.test.ts"] },
        { agent_id: "agent-c3d5", description: "List the rounding rules", agent_type: "Explore", status: "done", steps: ["There are three rules, and two disagree."] },
      ],
      messages: [
        { sender: "main", recipient: "Tests", kind: "brief", body: "Write a test for each basket rule, discounts first.", state: "delivered" },
        { sender: "main", recipient: "Reader", kind: "brief", body: "Read the old rules file and list what is never used.", state: "delivered" },
        { sender: "Reader", recipient: "main", kind: "result", body: "Four rules are never used: winter, staff, twoForOne and legacyTax.", state: "delivered" },
        { sender: "Tests", recipient: "main", kind: "message", body: "Is a discount of 100% allowed?", state: "delivered" },
        { sender: "you", recipient: "Tests", kind: "human", body: "Yes, 100% is allowed.", state: "delivered" },
      ],
    },
    [IDS.shortChat]: {
      config: { held: true, max_hops: 10 },
      helpers: [{ id: HELPERS.tables, name: "Tables", write: true, brief: "Set the authors in a table.", status: "done" }],
      messages: [
        { sender: "Tables", recipient: "main", kind: "message", body: "Two authors share a name. Shall I add the year?", state: "held" },
        { sender: "main", recipient: "Tables", kind: "message", body: "Yes, add the year behind the name.", state: "held" },
      ],
    },
    [IDS.editorChat]: { opaque: [{ name: "agent-0", provider: "Codex", status: "unknown" }] },
  },
};

/** Gives every desktop of a world these. `specs` by desktop id. */
export function addTeam(world: MockWorld, specs: Record<string, TeamSpec> = { [IDS.studio]: STUDIO }, clock: Clock = realClock): (nodeId: string) => MockTeam {
  const all = new Map([...world.desktops].map(([id, d]) => [id, new MockTeam(d, specs[id] ?? {}, clock)]));
  return (id) => { const m = all.get(id); if (!m) throw new Error(`no desktop ${id}`); return m; };
}
export function createTeamWorld(o: MockWorldOptions & { paired?: DemoName[]; specs?: Record<string, TeamSpec> } = {}): MockWorld & { team: (nodeId: string) => MockTeam } {
  const world = createDemoWorld(o);
  return Object.assign(world, { team: addTeam(world, o.specs, o.clock) });
}
