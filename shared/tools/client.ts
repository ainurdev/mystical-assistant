/**
 * What the agents of a paired desktop can reach, looked at and changed from the phone.
 *
 * ONLY ROUTES WHOSE WHOLE ANSWER IS FIT FOR A PHONE. What a desktop sends has left it, whatever a
 * screen then hides. So `SAFE` lists every request this file may make, and `ask` stops any other
 * before it reaches the link. Traced at 89bc66d1, errors included:
 *  - `plugins` and every `plugins/*` answer with the marketplaces as Claude's command prints them,
 *    and an address there can hold a token. A switch answers with that list too, also when it failed.
 *  - `agent-tools` answers with the deny patterns, which are pieces of command lines. It is the only
 *    route that tells a pick of a project or a chat, and how Claude's and Mystical's tools stand.
 *  - `mcp`, `toolsets`, `hooks` and `rules/log` hold commands or addresses.
 *  - `session/brief`, `sessions` and `agent-tools?session=` can end in `claude mcp list`, which
 *    starts or contacts every MCP server Claude has. `mcp-share/tools` starts one.
 * Plugins, tool availability and sharing for one project or chat therefore stay on the desktop.
 * What is left reads files there: nothing here starts Claude or an MCP server, neither on opening
 * a page nor in a review, a write or the read after it.
 *
 * A change goes in three steps. `review` reads the desktop and says what is there now and what
 * would be. A person says yes to exactly that. `apply` reads it all again, who we are there
 * included, and sends one request only when nothing differs ("stale" otherwise). Then it reads
 * back, and says "done" only of what that read showed. No write is sent twice.
 *
 * After a lost reply the same setting takes no other change for MAY_ARRIVE_MS. Only time ends that,
 * not a look that shows the change: somebody else may have made it, with ours still on its way.
 *
 * Which desktop: a client is one desktop's, and a review carries its `nodeId`. Nothing is kept
 * between calls but those waits, so there is nothing here to clear when a desktop is unpaired;
 * the screens drop what they show on `dropsView`.
 *
 * The desktop checks the level on every write, and nothing else that was reviewed. What changes
 * between the second read and the write isn't stopped, so only writes leave that can't undo
 * something nobody looked at. A share, a held tool and a skill are one key each. A rule has no such
 * write (rules.py set_rule): its whole row is replaced or dropped, paths and all, and for a chat the
 * whole `chat_config` is put back as it was read, with its denials and deny patterns. See `ruleStays`.
 *
 * A yes to a server is a yes to its NAME, for good (TOOL-F10): a project's `.mcp.json` can bring
 * another server of that name today, and any definition can change tomorrow. What a review shows is
 * how it is now outside projects, never what was allowed. So sharing wants that said yes to by name
 * (`Sure`), and a held back tool can't be allowed from here at all: no safe route tells who would
 * get it, or which servers of that name there are. Saying no needs neither.
 */
import { problemOf, type ControlProblem, type DesktopClient, type ErrorBody, type Method, type NodeLink } from "../node/index.ts";
import { RULE_STAYS } from "./words.ts";
import { isObject, isRules, isServers, isShareable, isSkills, line, readRules, readServers, readShareable, readSkills, type Agent, type InstalledSkill, type Level, type Rule, type Server, type ServerTool, type Skill } from "./wire.ts";

export type ToolsProblem =
  | ControlProblem
  /** The desktop said no, or surely would. Nothing changed. */
  | { kind: "declined"; message: string }
  /** An earlier change may still arrive there, until `until`. `every`: it isn't known of which setting, as the app restarted since. */
  | { kind: "waiting"; message: string; until: number; every: boolean };
export type ToolsResult<T> = { ok: true; value: T } | { ok: false; problem: ToolsProblem };

/**
 * The chat a page was opened from, as the app's own list has it: no safe route tells these.
 * `elsewhere`: it is another machine's, or runs on one (its row has `mirror` or `node`).
 */
export interface ChatRef { id: string; title: string; project: string; elsewhere: boolean }
/** Where a rule is picked. The nearest one wins: chat, then project, then machine. */
export type Place = { level: "machine" } | { level: "project"; project: string } | { level: "chat"; chat: ChatRef };
export type PlaceView =
  | { level: "machine" }
  | { level: "project"; project: string; name: string }
  | { level: "chat"; chatId: string; title: string; project: string; name: string };

export interface ToolsView {
  nodeId: string; place: PlaceView; projects: { key: string; name: string }[]; agents: Agent[];
  /** How sharing stands for the whole desktop, at every place: how a project or a chat differs isn't known here. */
  servers: Server[];
  /** Your own ones. A project's are only on the desktop. */
  skills: Skill[];
  /** As they stand at `place`. */
  rules: Rule[];
}

export type Change =
  /** A server with one agent, for the whole desktop. */
  | { do: "share"; server: string; agent: string; on: boolean }
  /** A tool the desktop holds back for its name, for every agent, project and chat at once. Only `on` false: allowing one is refused. */
  | { do: "held"; server: string; tool: string; on: boolean }
  /** Your own skill, for the whole desktop. */
  | { do: "skill"; key: string; on: boolean }
  /** At the desktop or a project, and only what `ruleStays` lets through. `on` null: the project stops saying anything, and the desktop's choice counts. */
  | { do: "rule"; id: string; on: boolean | null; mode?: "block" | "ask" };
export type RuleChange = Extract<Change, { do: "rule" }>;

/** `anyServerNamed`: to share a server, its name, once a person said yes to every server that has it, now and later. */
export interface Sure { confirmed: true; anyServerNamed?: string }
/** Whether a change needs `anyServerNamed`. */
export const needsName = (c: Change): c is Extract<Change, { do: "share" }> => c.do === "share" && c.on;

/** `by` undefined: no safe route tells who decided. Null: nobody did. */
export interface Standing { on: boolean; by?: Level | null; mode?: string }
export interface Review {
  nodeId: string;
  /** What was asked for, and where. All but a rule is the machine's. */
  asked: Place; place: PlaceView; change: Change;
  now: Standing;
  then: Standing;
  /** Everyone it changes something for. */
  agents: Agent[];
  /** What it is about; one of them. */
  server?: Server; held?: ServerTool; skill?: Skill; rule?: Rule;
}

export type Outcome<T> =
  /** Read there after the change. `until`: its answer was lost, this is how it stands now, and the setting is locked until then. */
  | { state: "done"; now: T; until: number | null }
  /** It stands otherwise than was asked. `swapped`: another server, or other agents, than were reviewed. */
  | { state: "other"; now: T; until: number | null; swapped: boolean }
  /** Not known. With `until` it may yet arrive. `now` is how it stood on the last look, if there was one, and `problem` why there was none. */
  | { state: "unsure"; now: T | null; until: number | null; problem?: ToolsProblem }
  /** The second look showed something else than the review. Nothing was sent. */
  | { state: "stale" }
  | { state: "refused"; problem: ToolsProblem };

export interface ToolsClient {
  readonly nodeId: string;
  /** Needs admin and Experimental there. */
  look(place: Place): Promise<ToolsResult<ToolsView>>;
  /** Claude's own skills, by name. Works with Experimental off. */
  skills(): Promise<ToolsResult<InstalledSkill[]>>;
  review(place: Place, change: Change): Promise<ToolsResult<Review>>;
  apply(review: Review, sure: Sure): Promise<Outcome<ToolsView>>;
}
export interface ToolsOptions {
  /** For tests. */
  now?: () => number;
  /** What `onLock` last gave for this desktop, after a restart of the app. Until then no change is sent there. */
  notBefore?: number | null;
  /**
   * Keep this number with the desktop's id, and nothing else: until when a change of ours may still
   * arrive there. Null: none can. It is called before a write leaves, and the write waits for it. If
   * it fails then, nothing is sent.
   */
  onLock?: (until: number | null) => void | Promise<void>;
}

/** Every request this client makes, besides who we are there and the list of projects, which are the app's own. */
export const SAFE: readonly RegExp[] = [
  /^GET (mcp-share|skill-share|skills)$/, /^GET rules(\?(project|session)=[^&=?#/]+)?$/,
  // An empty search finds nothing. It is asked for its 404: the one light way to hear that a chat is gone.
  /^GET chat-search\?session=[A-Za-z0-9_-]{1,64}&q=$/,
  /^POST (tool-policy|mcp-share|skill-share|rules)$/,
];

/** After a lost reply: a desktop takes a signed request within 120 s of its time, on either side of its own clock (node_trust.SIG_WINDOW_S). */
export const MAY_ARRIVE_MS = 240_000;
/** What was read there may not stay on screen: unpaired, less access, or it isn't that desktop. */
export const dropsView = (p: ToolsProblem): boolean => ["access", "refused", "not_paired", "wrong_machine"].includes(p.kind);

/**
 * Why a rule can't be written from here, or null. Without `rule` it is what the change alone tells,
 * so that one is refused before anything is asked. What is left can lose nothing: a row with no
 * settings is its switch only, and "on, and block" is all of a row that has a mode, and its strictest.
 */
export function ruleStays(level: Level, c: RuleChange, rule?: Rule): keyof typeof RULE_STAYS | null {
  if (level === "chat") return "chat";
  if (c.id === "protect_paths" || c.id === "ping_on_failure" || rule?.keys.some((k) => k !== "mode")) return "fields";
  if ((c.id === "destructive" || rule?.keys.length) && !(c.on === true && c.mode === "block")) return "mode";
  return c.on === null && level === "machine" ? "clear" : null;
}

type Body = Record<string, unknown>;
const no = (problem: ToolsProblem): { ok: false; problem: ToolsProblem } => ({ ok: false, problem });
const bad = (message: string) => no({ kind: "invalid", message });
const declined = (message: string) => no({ kind: "declined", message });
const gone = (message: string) => no({ kind: "not_found", message });
const isId = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(s);
/** encodeURIComponent throws on half an emoji. */
const word = (s: string): string => encodeURIComponent([...s].map((c) => (/^[\ud800-\udfff]$/.test(c) ? "�" : c)).join(""));
const print = (x: unknown): string => JSON.stringify(x, (_k, v: unknown) => (isObject(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

const ruled = (r: Rule): Standing => ({ on: r.on, by: r.by, ...(r.fields.mode === undefined ? {} : { mode: r.fields.mode }) });
/** The agents on the other side of a skill's own: all others for one of Claude's, Claude for one of theirs. */
const skillFor = (v: ToolsView, s: Skill): Agent[] => v.agents.filter((a) => (s.home === "claude") !== (a.id === "claude"));
const sharedWith = (v: ToolsView, s: Server): Agent[] => v.agents.filter((a) => s.shared[a.id]);
/** Which server a name stands for, as far as the desktop tells. */
const same = (a: Server | undefined, b: Server | undefined): boolean => !!a && !!b && a.home === b.home && a.remote === b.remote && a.recognised === b.recognised && a.holdsKey === b.holdsKey;

/** `desktop` is the app's one client for it, and `link` the link that one was made with. */
export function createToolsClient(link: NodeLink, desktop: DesktopClient, { now = Date.now, notBefore, onLock }: ToolsOptions = {}): ToolsClient {
  const { nodeId } = desktop;
  /** What may still arrive, by setting. shortcut: in this client's memory. A restart keeps only `notBefore`, for all of them at once. */
  const waits = new Map<string, number>();
  // Nothing was signed after the app went away, so a wait counted from now is always long enough, also when the clock was set back.
  const before = Math.min(notBefore ?? 0, now() + MAY_ARRIVE_MS);
  let flying = 0, kept: Promise<void> = Promise.resolve();
  /** Tells the app until when, one after the other. While a write is out, longer: how long its answer takes isn't known, and the app may die before it. */
  function keep(): Promise<void> {
    kept = kept.catch(() => {}).then(() => {
      const until = Math.max(before, flying ? now() + 2 * MAY_ARRIVE_MS : 0, ...waits.values());
      return onLock?.(until > now() ? until : null);
    });
    return kept;
  }

  async function ask<T>(method: Method, sub: string, check: (b: Body) => boolean, read: (b: Body) => T, body?: Body): Promise<ToolsResult<T>> {
    const write = method === "POST";
    if (!SAFE.some((r) => r.test(`${method} ${sub}`))) return bad("this phone doesn't ask a desktop for that");
    let got;
    try {
      got = await link.request({ nodeId, method, path: `/node/api/${sub}`, ...(body ? { body } : {}) });
    } catch (e) {
      return no(problemOf(e, write));
    }
    const b = isObject(got.body) ? got.body : {}, s = got.status;
    // A failure's text is whatever went wrong inside the desktop, so it isn't kept.
    if (s >= 500) return no({ kind: write ? "uncertain" : "desktop", message: `HTTP ${s}` });
    if (s === 200) return check(b) ? { ok: true, value: read(b) } : no({ kind: write ? "uncertain" : "desktop", message: "an answer this app can't read" });
    const message = line((b as ErrorBody).error, 300) || `HTTP ${s}`;
    if (s === 401) return no({ kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? "signature", message });
    if (s === 403) return no({ kind: "access", message });
    if (s === 404) return message === "not found" && !sub.startsWith("chat-search") ? no({ kind: "unavailable", why: "desktop", message }) : gone(message);
    // The one 409 these routes have.
    if (s === 409) return no({ kind: "unavailable", why: "experimental_off", message });
    return declined(message);
  }
  const rulesAt = (query: string) => ask("GET", `rules${query}`, isRules, readRules);

  /** Who we are there, now. A level can be lowered while a screen is open. */
  async function admin(): Promise<ToolsResult<null>> {
    const me = await desktop.connect();
    if (!me.ok) return me;
    return me.value.rights.level === "admin" ? { ok: true, value: null } : no({ kind: "access", message: "agent tools need full access" });
  }

  async function look(place: Place): Promise<ToolsResult<ToolsView>> {
    if (place.level === "chat" && !isId(place.chat.id)) return bad("not a chat id");
    if (place.level === "chat" && place.chat.elsewhere) return declined("This chat runs on another machine, and what is picked here doesn't go along. Change it on that machine.");
    const me = await admin();
    if (!me.ok) return me;
    const got = await desktop.projects();
    if (!got.ok) return got;
    const projects = got.value.projects.map((key) => ({ key, name: line(got.value.names?.[key], 80) || line(key.replace(/^\//, ""), 80) }));
    const nameOf = (key: string) => projects.find((p) => p.key === key)?.name ?? line(key.replace(/^\//, ""), 80);
    let at: PlaceView = { level: "machine" }, query = "";
    if (place.level === "project") {
      if (!projects.some((p) => p.key === place.project)) return gone("That project isn't there any more.");
      at = { level: "project", project: place.project, name: nameOf(place.project) };
      query = `?project=${word(place.project)}`;
    }
    if (place.level === "chat") {
      const { id, title, project } = place.chat;
      // For a chat it doesn't have, `rules` answers with the machine's and no error. So that is asked first.
      const there = await ask("GET", `chat-search?session=${id}&q=`, (b) => Array.isArray(b.hits), () => null);
      if (!there.ok) return there.problem.kind === "not_found" ? gone("That chat isn't there any more.") : there;
      at = { level: "chat", chatId: id, title: line(title, 120) || "Untitled", project, name: nameOf(project) };
      query = `?session=${id}`;
    }
    const [servers, skills, rules] = await Promise.all([ask("GET", "mcp-share", isServers, readServers), ask("GET", "skill-share", isShareable, readShareable), rulesAt(query)]);
    if (!servers.ok) return servers;
    if (!skills.ok) return skills;
    if (!rules.ok) return rules;
    return { ok: true, value: { nodeId, place: at, projects, agents: servers.value.agents, servers: servers.value.servers, skills: skills.value, rules: rules.value } };
  }

  /** What decides once a project says nothing. */
  async function wider(id: string): Promise<ToolsResult<Standing>> {
    const got = await rulesAt("");
    if (!got.ok) return got;
    const rule = got.value.find((r) => r.id === id);
    return rule ? { ok: true, value: ruled(rule) } : gone("That rule isn't there any more.");
  }

  /** The place a change is really made at. */
  const placeOf = (place: Place, c: Change): Place => (c.do === "rule" ? place : { level: "machine" });
  const settingOf = (r: Pick<Review, "asked" | "change">): string => {
    const c = r.change, p = r.asked;
    return print(c.do === "share" ? [c.do, c.server, c.agent] : c.do === "held" ? [c.do, c.server, c.tool] : c.do === "skill" ? [c.do, c.key]
      : [c.do, p.level === "project" ? p.project : "", c.id]);
  };
  function waiting(key: string): { ok: false; problem: ToolsProblem } | null {
    const own = waits.get(key) ?? 0, until = Math.max(own, before);
    if (until > now()) return no({ kind: "waiting", message: "an earlier change may still arrive", until, every: before > own });
    waits.delete(key);
    return null;
  }

  async function review(asked: Place, change: Change): Promise<ToolsResult<Review>> {
    if (!["share", "held", "skill", "rule"].includes(change.do) || !(typeof change.on === "boolean" || (change.do === "rule" && change.on === null))) return bad("this phone can't change that");
    if (change.do === "held" && change.on) return declined("Allowing a tool that is held back stays on the desktop. It counts for every server with that name and every agent that gets one, in any project, now and later, and this phone can't list them.");
    const stays = change.do === "rule" ? ruleStays(asked.level, change) : null;
    if (stays) return declined(RULE_STAYS[stays].why);
    const wait = waiting(settingOf({ asked, change }));
    if (wait) return wait;
    const got = await look(placeOf(asked, change));
    if (!got.ok) return got;
    const v = got.value, base = { nodeId, asked, place: v.place, change }, level = v.place.level;
    if (change.do === "share") {
      const server = v.servers.find((s) => s.name === change.server), agent = v.agents.find((a) => a.id === change.agent);
      if (!server || !agent) return gone("That isn't there any more.");
      if (server.home === agent.id) return declined(`It is set up in ${agent.label} itself, and Mystical doesn't switch it there.`);
      const on = server.shared[agent.id];
      if (on === undefined) return declined("This app doesn't know how this stands there. Look on the desktop.");
      if (on === change.on) return bad("It is set like this already.");
      return { ok: true, value: { ...base, now: { on }, then: { on: change.on, by: "machine" }, agents: [agent], server } };
    }
    if (change.do === "held") {
      const server = v.servers.find((s) => s.name === change.server), held = server?.tools?.find((t) => t.name === change.tool);
      if (!server || !held?.sensitive) return gone("The desktop doesn't list that tool now.");
      if (held.on === change.on) return bad("It is set like this already.");
      return { ok: true, value: { ...base, now: { on: held.on }, then: { on: change.on }, agents: sharedWith(v, server), server, held } };
    }
    if (change.do === "skill") {
      const skill = v.skills.find((s) => s.key === change.key);
      if (!skill) return gone("That skill isn't there any more.");
      if (skill.conflict) return declined("Another skill already has that name on the other side, so this one can't be shared. Rename one of them on the desktop.");
      if (skill.on === change.on) return bad("It is set like this already.");
      return { ok: true, value: { ...base, now: { on: skill.on }, then: { on: change.on }, agents: skillFor(v, skill), skill } };
    }
    const rule = v.rules.find((r) => r.id === change.id);
    if (!rule) return gone("That rule isn't there any more.");
    if (change.mode && rule.fields.mode === undefined) return bad("this rule has no such setting");
    const has = ruleStays(level, change, rule);
    if (has) return declined(RULE_STAYS[has].why);
    const asIs = rule.by === level && rule.on === change.on && (change.mode === undefined || change.mode === rule.fields.mode);
    if (asIs || (change.on === null && rule.by !== level)) return bad(change.on === null ? "Nothing is picked here." : "It is set like this already.");
    const after = change.on === null ? await wider(change.id) : { ok: true as const, value: { on: change.on, by: level, ...(change.mode ? { mode: change.mode } : {}) } };
    if (!after.ok) return after;
    return { ok: true, value: { ...base, now: ruled(rule), then: after.value, agents: v.agents.filter((a) => rule.agents.includes(a.id)), rule } };
  }

  /** What a yes was said to. The list of tools a server was last seen with moves by itself. */
  const seen = (r: Review): string => print({ ...r, server: r.server && { ...r.server, tools: null } });

  function request(r: Review): [string, Body] {
    const c = r.change, p = r.place;
    if (c.do === "share") return ["tool-policy", { level: "machine", section: "mcp", name: c.server, agent: c.agent, on: c.on }];
    if (c.do === "held") return ["mcp-share", { name: c.server, tool: c.tool, on: c.on }];
    if (c.do === "skill") return ["skill-share", { key: c.key, on: c.on }];
    // This is the whole row afterwards: `ruleStays` let it through because nothing else is in it.
    return ["rules", { level: p.level, ...(p.level === "project" ? { project: p.project } : {}), id: c.id, on: c.on, ...(c.mode ? { fields: { mode: c.mode } } : {}) }];
  }

  /** Whether the desktop stands as was asked, whether it stands as it did before, and whether it is about something else now. */
  function compare(r: Review, v: ToolsView): { there: boolean; still: boolean; swapped: boolean } {
    const c = r.change;
    if (c.do === "rule") {
      const x = v.rules.find((y) => y.id === c.id);
      // Cleared counts only with what was said to come next: that can have changed there too.
      return { there: !!x && print(ruled(x)) === print(r.then) && print(x.keys) === print(r.rule!.keys), still: !!x && print(x) === print(r.rule), swapped: false };
    }
    const server = r.server && v.servers.find((s) => s.name === r.server!.name), skill = r.skill && v.skills.find((s) => s.key === r.skill!.key);
    const on = c.do === "share" ? server?.shared[c.agent] : c.do === "held" ? server?.tools?.find((t) => t.name === c.tool)?.on : skill?.on;
    const who = c.do === "held" ? (server ? sharedWith(v, server) : []) : c.do === "skill" ? (skill ? skillFor(v, skill) : []) : r.agents;
    const swapped = (r.server ? !!server && !same(server, r.server) : false) || (on === true && print(who) !== print(r.agents));
    return { there: on === c.on && !swapped, still: on === r.now.on && !swapped, swapped };
  }

  async function apply(r: Review, sure: Sure): Promise<Outcome<ToolsView>> {
    if (r.nodeId !== nodeId) return { state: "refused", problem: { kind: "invalid", message: "That was reviewed on another desktop." } };
    if (sure?.confirmed !== true) return { state: "refused", problem: { kind: "invalid", message: "Nobody said yes to this yet." } };
    if (needsName(r.change) && sure.anyServerNamed !== r.change.server) return { state: "refused", problem: { kind: "invalid", message: "Nobody said yes to every server with that name yet." } };
    const again = await review(r.asked, r.change);
    if (!again.ok) {
      const p = again.problem;
      return p.kind === "not_found" || (p.kind === "invalid" && /already|picked here/.test(p.message)) ? { state: "stale" } : { state: "refused", problem: p };
    }
    if (seen(again.value) !== seen(r)) return { state: "stale" };
    const key = settingOf(r), [route, body] = request(r);
    // Taken before the write leaves, so a second yes to the same setting can't slip in beside it.
    const wait = waiting(key);
    if (wait) return { state: "refused", problem: wait.problem };
    waits.set(key, now() + MAY_ARRIVE_MS);
    flying++;
    try { await keep(); } catch {
      flying--; waits.delete(key);
      return { state: "refused", problem: { kind: "declined", message: "This phone couldn't note that a change is on its way, so nothing was sent." } };
    }
    const sent = await ask("POST", route, (b) => b.ok === true, () => null, body);
    const until = sent.ok || sent.problem.kind !== "uncertain" ? null : now() + MAY_ARRIVE_MS;
    flying--;
    if (until === null) waits.delete(key); else waits.set(key, until);
    // If this one fails, the longer time from before stays noted, which is safe.
    await keep().catch(() => {});
    if (!sent.ok && until === null) return { state: "refused", problem: sent.problem };
    const read = await look(placeOf(r.asked, r.change));
    if (!read.ok) return { state: "unsure", now: null, until, problem: read.problem };
    const { there, still, swapped } = compare(r, read.value);
    if (there) return { state: "done", now: read.value, until };
    return until !== null && still ? { state: "unsure", now: read.value, until } : { state: "other", now: read.value, until, swapped };
  }

  return {
    nodeId, look, review, apply,
    async skills() {
      const me = await admin();
      return me.ok ? ask("GET", "skills", isSkills, readSkills) : me;
    },
  };
}
