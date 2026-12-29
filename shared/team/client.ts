/**
 * One desktop's teams, over shared/node: a chat's helpers, Claude's own sub-agents, and what they
 * say to each other.
 *
 * Every agent runs on the desktop. What changes something there goes in two steps. `prepare` reads
 * the desktop again, compares the thing with what the person saw, and says what would happen: which
 * agents would work, in which mode and Git level. `commit` takes that plan with a person's yes,
 * prepares it once more, and sends one request if nothing it was about has changed. A plan works
 * once. No answer is "uncertain", nothing is ever sent again by itself, and `find` only looks.
 *
 * A message is bound to a helper's session as well as its name, because the route knows names only:
 * one that was given away since, or that two share, is refused here. A message and a release start
 * agents, so both ask `guard`, when they are read and right before the request, and so does what lets
 * more helpers start. A hold always goes through, and so does a stop that starts nobody. A stop can start
 * somebody: that desktop reports a stopped helper to main, sends what waits in line, and runs the next prompt
 * of the stopped one's own queue. Those are read, checked and asked for like a message's, and where one may
 * not start, the stop isn't sent and says what to do first. Nothing is held or paused by itself. Where an idle agent's turn
 * would work in another folder than its own nothing goes: `folder` says so for the main chat and its folder,
 * and a writer whose copy is gone would go on in the project's own.
 *
 * `stopRoute` is for the app's ordinary Stops, in a chat's own page and its queue: whether that one may go
 * as it is, or belongs in the review here. It reads anew each time and never goes by what a page last showed.
 * What a stop sets off itself is kept apart from what that desktop does later without it: a helper that goes
 * on reports when it is done, also with no stop at all.
 *
 * Taken isn't delivered. The desktop answers a message before it knows, so the state is read after it,
 * and words that nobody got are said to be that.
 *
 * Not here, on purpose: merging, throwing away and undoing a helper's changes (wire.ts DESKTOP_ONLY),
 * answering a card (the app's own guarded cards do that), and that desktop's defaults, which would
 * change every chat there.
 */
import { problemOf, type DesktopClient, type ErrorBody, type Level, type Method, type NodeLink, type RefusalWhy, type RunEvent } from "../node/index.ts";
import type { Activity, Ask, At, Board, Carry, Done, Fate, FolderCheck, One, Plan, Prompt, Rules, Runs, StartGuard, TeamProblem, TeamResult, Yes } from "./ask.ts";
import { folderOf, MESSAGES_SHOWN, RANGES, type AgentRow, type Channel, type ChatBrief, type ClaudeAgent, type ClaudeAgents, type ClaudeTeam, type GitSays, type Message, type TeamConfig } from "./wire.ts";

export interface TeamClient {
  readonly nodeId: string;
  open(at: At): Promise<TeamResult<Board>>;
  /** One of Claude's own, up close. `had`: the last answer, to read on from. */
  activity(row: AgentRow, had: Activity | null): Promise<TeamResult<Activity>>;
  /** What a helper of this chat gets and doesn't get. */
  rules(at: At): Promise<TeamResult<Rules>>;
  prepare(at: At, ask: Ask): Promise<TeamResult<Plan>>;
  commit(plan: Plan, yes: Yes): Promise<TeamResult<Done>>;
  /**
   * Of an ordinary Stop of this chat's turn. "plain": no team has a part in it, or it starts nobody and nobody
   * is left to report. "review": it takes `prepare`, also where that can't be told. Only reads.
   */
  stopRoute(at: At): Promise<"plain" | "review">;
  /** Only reads. */
  find(plan: Plan): Promise<Fate>;
  /** Unpaired, or this phone's access changed: nothing leaves by this one any more, also not a yes that is being looked at again. */
  end(): void;
}

export const TEXT_MAX = 20_000;
const LINES_KEPT = 200;
const ENDED = "This phone's access there changed, or it was paired anew. Look again first.";
/** Modes with a limit this app can explain. Any other takes a yes of its own. */
const KNOWN_LIMITS: readonly (string | null)[] = ["plan", "default", "acceptEdits", "auto", "read-only", "ask"];
/** Names the route takes for something else than a helper called so (channel._target, multi_api.post). */
const TAKEN = ["main", "lead", "all"];

type Body = Record<string, unknown>;
const isObject = (x: unknown): x is Body => typeof x === "object" && x !== null && !Array.isArray(x);
const isId = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(s);
const no = (problem: TeamProblem): { ok: false; problem: TeamProblem } => ({ ok: false, problem });
const bad = (message: string) => no({ kind: "invalid", message });
const moved = (message: string) => no({ kind: "changed", message });
const ok = <T>(value: T): { ok: true; value: T } => ({ ok: true, value });
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/** As shared/node reads a refusal, plus the Experimental switch. */
function refusal(status: number, body: unknown, write: boolean): TeamProblem {
  const b = (isObject(body) ? body : {}) as ErrorBody, message = b.error || `HTTP ${status}`;
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? ("signature" satisfies RefusalWhy), message };
  if (status === 403) return { kind: "access", message };
  if (status === 409 && message.startsWith("The experimental features are off")) return { kind: "off", message };
  if (status === 404) return message === "No such route." ? { kind: "unavailable", why: "desktop", message: "this desktop doesn't have that" } : { kind: "not_found", message };
  if (status === 409) return { kind: "conflict", message };
  if (status >= 400 && status < 500) return { kind: "invalid", message };
  return { kind: write ? "uncertain" : "desktop", message };
}

const isRow = (r: unknown): boolean => isObject(r) && typeof r.key === "string" && typeof r.kind === "string" && typeof r.name === "string" && typeof r.status === "string";
const isRows = (x: unknown): x is AgentRow[] => Array.isArray(x) && x.every(isRow);
const isConfig = (c: unknown): boolean => isObject(c) && typeof c.helpers === "string" && typeof c.held === "boolean" && [c.max_agents, c.max_hops, c.per_account].every((n) => typeof n === "number");
const isMessage = (m: unknown): boolean => isObject(m) && [m.id, m.sender, m.recipient, m.body, m.state, m.kind].every((x) => typeof x === "string");
const isChannel = (b: Body): boolean => isConfig(b.config) && Array.isArray(b.messages) && b.messages.every(isMessage) && isId(b.chat) && isRow(b.main) && isRows(b.rows);
const isClaude = (b: Body): boolean => Array.isArray(b.agents) && Array.isArray(b.workflows);

export const heldOf = (m: readonly Message[]): Message[] => m.filter((x) => x.state === "held");
export const helpersOf = (rows: readonly AgentRow[]): AgentRow[] => rows.filter((r) => r.kind === "member");
/** Everyone `all` reaches: also a helper that is done, merged or thrown away. */
export const everyone = (chatId: string, rows: readonly AgentRow[]): One[] => [{ id: chatId, name: "main" }, ...helpersOf(rows).flatMap((r) => (r.session_id ? [{ id: r.session_id, name: r.name }] : []))];
/** Why a helper can't be messaged by its name, or null. */
export function nameBlock(name: string, rows: readonly AgentRow[]): string | null {
  const low = name.toLowerCase();
  if (TAKEN.includes(low)) return `The desktop takes "${name}" for somebody else, so a message can't be aimed at this helper. Write in its own chat.`;
  return helpersOf(rows).filter((r) => r.name.toLowerCase() === low).length > 1 ? `Two helpers are called "${name}", and the desktop would pick one. Write in its own chat.` : null;
}
/** Why nothing can be changed from this phone here, or null. */
export function controlBlock(b: Board): string | null {
  if (b.team.state === "off") return `Helpers are off on ${b.desktop}: they are part of its Experimental features.`;
  if (b.team.state === "look") return `This phone may look at chats on ${b.desktop}, and not steer their agents.`;
  if (b.away) return b.away.how === "copy" ? "This is a copy of a chat on another machine. Steer its agents there." : `This chat's turns run on another machine. ${b.desktop} shows what it hears, and its agents are steered there.`;
  return null;
}

/** The machine a helper was started on, read from its task. Undefined: its task isn't among the messages, so not known. Null: this desktop. */
export function machineOf(r: AgentRow, messages: readonly Message[]): string | null | undefined {
  const m = r.kind === "member" ? messages.find((x) => x.kind === "brief" && x.recipient === r.name) : undefined;
  return m && (m.meta?.node || null);
}
/** What there is to know before helpers may start without a card. */
export const autoCares = (desktop: string, folder: string | null): string[] => [
  `The main agent may then start helpers on ${desktop} without asking you, in this chat, until you change it back. They use up the logins of their profiles.`,
  `They start from ${folder ?? "this chat's folder"}. One that only reads works right in it. One that writes gets a copy of it on a new branch, with changes that aren't committed, and with copies of the ignored .env files at the top of the repository, secrets too.`,
  "They have the project's Git setting and their profile's tools, and not what you set for this chat alone.",
  "A helper on another machine still asks, unless you allowed its folder there in this chat before.",
];
/** What became of a message, as far as the desktop can say. "delivered" there means handed over, and never that it was read. */
export function deliveryWords(m: Pick<Message, "state" | "recipient"> | undefined, held: boolean): { text: string; lost?: true } {
  if (m?.state === "delivered") return { text: `It went into a running turn or an agent's queue. Nobody can say that it was read.` };
  if (m?.state === "dropped") return { text: "It was NOT delivered: the desktop dropped it. Your words are kept here.", lost: true };
  if (m?.state === "queued") return { text: `It isn't delivered yet: ${m.recipient === "all" ? "not every agent" : "the agent"} could take it. The desktop tries again when a turn in this chat ends${held ? ", and not while the messages are on hold" : ""}.${m.recipient === "all" ? " Those that have it already get it again then." : ""} Don't send it a second time.` };
  return { text: "Whether it was delivered isn't known. Look under Messages." };
}
/** Agents' messages since the person's last word, as the desktop counts them against the limit (channel._hops). */
const hopsOf = (m: readonly Message[]): number => m.slice(m.map((x) => x.sender).lastIndexOf("you") + 1).filter((x) => x.kind === "message").length;
/** Claude's own tools, and all that is ever named of a rule. The first six are what a desktop has a switch for (toolsets.BUILTINS). */
const TOOLS: ReadonlySet<string> = new Set(["Bash", "Edit", "Write", "WebSearch", "WebFetch", "Task", "Agent", "Read", "Grep", "Glob", "NotebookEdit", "TodoWrite", "BashOutput", "KillShell"]);
/**
 * What may be said of deny rules. A rule is anybody's text: it can be a command, a path or a key, also without
 * brackets, and a server's name can be a client's. So only a known tool is named, and the rest is counted.
 */
export function toolLabels(rules: readonly string[]): string[] {
  const named = new Set<string>();
  let servers = 0, others = 0;
  for (const r of new Set(rules)) {
    const m = /^([A-Za-z]+)(\([^]*\))?$/.exec(r);
    if (m && TOOLS.has(m[1]!)) named.add(m[2] ? `${m[1]} in part, by a rule` : m[1]!);
    else if (r.startsWith("mcp__")) servers++; else others++;
  }
  return [...named, ...(servers ? [`${count(servers, "rule")} for MCP servers`] : []), ...(others ? [`${count(others, "other rule")}`] : [])];
}
const isRules = (x: unknown): x is string[] => Array.isArray(x) && x.every((r) => typeof r === "string");
const SALT = Math.floor(Math.random() * 2 ** 32);
const markOf = (rules: readonly unknown[]): number => { let h = SALT; for (const c of JSON.stringify(rules)) h = Math.imul(h ^ c.codePointAt(0)!, 16777619) >>> 0; return h; };
/** One stored as text, in a chat's page, has an empty id once the chat came back. */
function runsAway(node: string | null | undefined): boolean {
  if (!node?.startsWith("{")) return !!node;
  try { return !!(JSON.parse(node) as { id?: string }).id; } catch { return true; }
}

const asRow = (chatId: string, a: ClaudeAgent, run: string | null): AgentRow => ({ key: `${chatId}:${run ? `${run}::` : ""}${a.agent_id}`, kind: "subagent", name: a.description || a.agent_type || "subagent", provider: "Claude", model: a.model ?? null, status: a.status ?? "unknown", needs: false, detail: true, session_id: chatId, agent_id: a.agent_id, workflow: run, started: a.started_at ?? null, updated: a.updated_at ?? null, owner: "main" });
const lineOf = (e: RunEvent): Activity["lines"] => {
  const x = e as Record<string, unknown>, text = (...v: unknown[]) => v.filter((y) => typeof y === "string" && y).join(" ").trim();
  const line = x.type === "text" ? { kind: "say" as const, text: text(x.text) } : x.type === "tool" ? { kind: "tool" as const, text: text(x.name, x.summary) } : x.type === "error" ? { kind: "error" as const, text: text(x.message) } : null;
  return line?.text ? [line] : [];
};

interface Parts {
  target: string; runs?: Runs[]; prompts?: Prompt[]; cares?: string[]; free?: boolean; seal: unknown;
  /** The chats the app may hold. */
  starts?: string[];
  /** Of a stop: each turn and prompt that can start after it. One that the person didn't see is a changed plan; one less isn't. */
  opens?: string[];
  /** Of a stop: what to do first, when one of `starts` is held. */
  first?: string;
  send(): Promise<TeamResult<Done>>;
  /** Whether what was asked shows there now. */
  landed(): Promise<TeamResult<boolean | { text: string; lost?: true }>>;
}
/** What every ask but one stop stands on. */
interface Ground { ch: Channel; chat: ChatBrief; desktop: string }

export function createTeamClient({ link, desktop, guard, folder = async () => null, carry = (_ids, act) => act() }: {
  /** One that leaves `disabled_tools` in: only the tools' names are kept of it. */
  link: NodeLink; desktop: DesktopClient;
  /** Asked before anything here makes an agent work. */
  guard: StartGuard;
  folder?: FolderCheck; carry?: Carry;
}): TeamClient {
  const nodeId = desktop.nodeId, inside = new WeakMap<Plan, Parts>(), used = new WeakSet<Plan>();
  /** Chats this saw with helpers: with the switch off that desktop doesn't say so any more. */
  const teams = new Set<string>();
  let over = false;

  async function call<T>(method: Method, sub: string, check: (b: Body) => boolean, body?: unknown): Promise<TeamResult<T>> {
    const write = method === "POST";
    let got;
    try {
      got = await link.request({ nodeId, method, path: `/node/api/${sub}`, ...(body === undefined ? {} : { body }) });
    } catch (e) {
      return no(problemOf(e, write));
    }
    if (got.status !== 200) return no(refusal(got.status, got.body, write));
    if (!isObject(got.body) || !check(got.body)) return no({ kind: write ? "uncertain" : "desktop", message: "an answer this app can't read" });
    return ok(got.body as T);
  }
  const get = <T>(sub: string, check: (b: Body) => boolean) => call<T>("GET", sub, check);
  async function readChannel(id: string): Promise<TeamResult<Channel>> {
    const got = await get<Channel>(`channel?session=${id}`, isChannel);
    if (got.ok && helpersOf(got.value.rows).length) teams.add(got.value.chat);
    return got;
  }
  async function readBrief(id: string): Promise<TeamResult<ChatBrief>> {
    const got = await get<{ session: ChatBrief }>(`session/brief?session=${id}`, (b) => isObject(b.session) && b.session.id === id && typeof b.session.agent === "string" && (b.session.disabled_tools == null || isRules(b.session.disabled_tools)));
    if (!got.ok) return got;
    const { disabled_tools: rules, ...rest } = got.value.session;
    return ok({ ...rest, disabled_tools: rules ? toolLabels(rules) : null, tools_mark: rules ? markOf(rules) : null });
  }
  async function readGit(where: string): Promise<GitSays | null> {
    const got = await get<GitSays>(`git-level?${where}`, (b) => typeof b.level === "string");
    return got.ok ? { level: got.value.level, source: String(got.value.source ?? "") } : null;
  }
  async function readJobs(): Promise<TeamResult<Record<string, string>>> {
    const got = await desktop.running();
    return got.ok ? ok(Object.fromEntries(got.value.jobs.map((j) => [j.session_id, j.job_id]))) : got;
  }
  async function enter(least: Level): Promise<TeamResult<{ level: Level; name: string }>> {
    const who = await desktop.connect();
    if (!who.ok) return who;
    const { level, name } = who.value.info;
    return level === "run" || (least === "admin" && level !== "admin") ? no({ kind: "access", message: `this phone's access there is "${level}"` }) : ok({ level, name });
  }

  /** Claude's own agents alone: all there is with the switch off. */
  async function claudeRows(id: string): Promise<TeamResult<AgentRow[]>> {
    const got = await get<ClaudeAgents>(`agents?session=${id}`, isClaude);
    return got.ok ? ok([...got.value.agents.map((a) => asRow(id, a, null)), ...got.value.workflows.flatMap((w) => (w.agents ?? []).map((a) => asRow(id, a, w.run_id)))]) : got;
  }
  /** Another machine's rows come only with this form of the route. None is also what an unreachable one gives. */
  async function awayRows(id: string): Promise<TeamResult<AgentRow[]>> {
    const got = await get<{ trees: Record<string, AgentRow[]> }>(`tree?ids=${id}`, (b) => isObject(b.trees) && Object.values(b.trees).every(isRows));
    if (!got.ok) return got;
    const rows = got.value.trees[id] ?? [];
    if (helpersOf(rows).length) teams.add(id);
    return ok(rows);
  }
  const awayOf = (c: Pick<ChatBrief, "node" | "mirror" | "origin">, rows: readonly AgentRow[]): Board["away"] =>
    c.mirror || (c.origin ?? "").startsWith("mirror:") ? { how: "copy", told: rows.length > 0 } : runsAway(c.node) ? { how: "node", told: rows.some((r) => r.key.includes(":node:")) } : null;

  async function open(at: At): Promise<TeamResult<Board>> {
    if (!isId(at.chatId)) return bad("not a chat id");
    const who = await enter("work");
    if (!who.ok) return who;
    const top = { nodeId, desktop: who.value.name, level: who.value.level };
    if (who.value.level === "work") {
      const [page, tree] = await Promise.all([desktop.chat(at.chatId, { tail: 1 }), awayRows(at.chatId)]);
      if (!page.ok) return page;
      if (!tree.ok && tree.problem.kind !== "off") return tree;
      const own = tree.ok ? tree : await claudeRows(at.chatId);
      if (!own.ok) return own;
      return ok({ ...top, chatId: at.chatId, chat: null, team: tree.ok ? { state: "look" } : { state: "off" }, main: null, rows: own.value, away: awayOf(page.value.session, own.value), jobs: null });
    }
    const got = await readChannel(at.chatId);
    if (!got.ok && got.problem.kind !== "off") return got;
    const chatId = got.ok ? got.value.chat : at.chatId;
    const [chat, jobs] = await Promise.all([readBrief(chatId), readJobs()]);
    if (!chat.ok) return chat;
    let rows = got.ok ? got.value.rows : [];
    if (!got.ok) {
      const own = await claudeRows(chatId);
      if (!own.ok) return own;
      rows = own.value;
    } else if (runsAway(chat.value.node)) {
      // What fails here leaves `told` false, which is what is known then.
      const there = await awayRows(chatId);
      if (there.ok && there.value.length) rows = there.value;
    }
    const names = rows.some((r) => r.kind === "subagent" && r.session_id === chatId && r.status === "running") ? await get<ClaudeTeam>(`team?session=${chatId}`, (b) => Array.isArray(b.agents)) : null;
    if (names?.ok) rows = rows.map((r) => {
      const t = r.kind === "subagent" && r.session_id === chatId ? names.value.agents.find((a) => a.id === r.agent_id) : undefined;
      return t ? { ...r, activity: t.now || r.activity, owner: (t.parent && names.value.names?.[t.parent] !== "Main agent" && names.value.names?.[t.parent]) || r.owner } : r;
    });
    return ok({ ...top, chatId, chat: chat.value, team: got.ok ? { state: "on", config: got.value.config, messages: got.value.messages } : { state: "off" }, main: got.ok ? got.value.main : null, rows, away: awayOf(chat.value, rows), jobs: jobs.ok ? jobs.value : null });
  }

  async function ground(at: At): Promise<TeamResult<Ground>> {
    const who = await enter("admin");
    if (!who.ok) return who;
    const ch = await readChannel(at.chatId);
    if (!ch.ok) return ch;
    const chat = await readBrief(ch.value.chat);
    if (!chat.ok) return chat;
    const { config, messages, rows } = ch.value;
    const why = controlBlock({ nodeId, desktop: who.value.name, level: "admin", chatId: chat.value.id, chat: chat.value, team: { state: "on", config, messages }, main: ch.value.main, rows, away: awayOf(chat.value, rows), jobs: null });
    return why ? no({ kind: "conflict", message: why }) : ok({ ch: ch.value, chat: chat.value, desktop: who.value.name });
  }
  /** Those who would work, each read where it is kept: a helper has a mode and a Git level of its own. */
  async function runsOf(to: readonly One[], g: Pick<Ground, "chat"> & { ch: Pick<Channel, "main" | "rows"> }, ended: ReadonlySet<string> = new Set()): Promise<TeamResult<Runs[]>> {
    const all = await Promise.all(to.map(async (o): Promise<TeamResult<Runs>> => {
      const [b, git] = await Promise.all([o.id === g.chat.id ? ok(g.chat) : readBrief(o.id), readGit(`session=${o.id}`)]), away = b.ok && runsAway(b.value.node);
      const row = o.id === g.chat.id ? g.ch.main : g.ch.rows.find((r) => r.session_id === o.id);
      return b.ok ? ok({ id: o.id, name: o.name, when: row?.status === "running" && !ended.has(o.id) ? "into" : "turn", agent: b.value.agent, account: b.value.account ?? null, mode: b.value.permission_mode ?? null, git: away ? null : git, away, folder: away ? null : b.value.cwd || null, last: away || !b.value.work_cwd || b.value.work_cwd === b.value.cwd ? null : b.value.work_cwd, toolsOff: b.value.disabled_tools ?? null, toolsMark: b.value.tools_mark ?? null }) : b;
    }));
    const out: Runs[] = [];
    for (const r of all) { if (!r.ok) return r; out.push(r.value); }
    const turns = out.filter((r) => r.when === "turn" && !r.away), rowOf = (r: Runs) => helpersOf(g.ch.rows).find((x) => x.session_id === r.id), lost = turns.filter((r) => { const x = rowOf(r); return x?.write && !x.has_copy; });
    if (lost.length) return bad(`The copy of the code of ${lost.map((r) => r.name).join(", ")} isn't there any more, so ${lost.length === 1 ? "its next turn" : "their next turns"} would work in the project's own folder.`);
    // A writer's own copy is looked at above. One that only reads has the folder it was started in, which can be gone by now.
    const main = out.find((r) => r.id === g.chat.id), readers = turns.filter((r) => rowOf(r) && !rowOf(r)!.write);
    const why = (await Promise.all([...(main ? [folder(main.id, main.when === "turn")] : []), ...readers.map((r) => folder(r.id, false))])).find((x) => x) ?? null;
    return why ? no({ kind: "blocked", message: why }) : ok(out);
  }
  const free = (runs: readonly Runs[]): boolean => runs.some((r) => !KNOWN_LIMITS.includes(r.mode) || r.mode === null || r.toolsOff === null);
  /** The desktop goes by names. One that leads to somebody else, or to one of two, is refused, also among many. */
  const unclear = (names: readonly string[], rows: readonly AgentRow[]): string | null => { for (const n of names) { const why = nameBlock(n, rows); if (why) return why; } return null; };
  const gone = (to: readonly One[], g: Ground): string[] => {
    const lost = helpersOf(g.ch.rows).filter((r) => to.some((o) => o.id === r.session_id) && r.write && !r.has_copy).map((r) => r.name);
    return lost.length ? [`The copy of the code of ${lost.join(", ")} isn't there any more, or is on another machine, so a turn may not get far.`] : [];
  };
  const POSTED = (b: Body): boolean => b.ok === true;
  async function post(sub: string, body: Body, check = POSTED): Promise<TeamResult<Done>> {
    const got = await call<Body>("POST", sub, check, body);
    return got.ok ? ok({ notes: [] }) : got;
  }
  /** What an agent's own queue holds: the desktop starts the next one by itself once a turn has ended, also a stopped one. */
  async function queued(who: readonly One[]): Promise<{ prompts: Prompt[]; dark: string[]; /** Whose next prompt runs once their turn is over, or may. */ next: One[]; paused: ReadonlySet<string> }> {
    const prompts: Prompt[] = [], dark: string[] = [], next: One[] = [], paused = new Set<string>();
    await Promise.all(who.map(async (o) => {
      const q = await desktop.controls.queue({ id: o.id, project: "" });
      if (!q.ok) { dark.push(o.name); next.push(o); return; }
      if (q.value.paused) return void paused.add(o.id);
      const waits = q.value.items.filter((i) => i.status === "queued");
      if (waits.length) next.push(o);
      prompts.push(...waits.map((i) => ({ head: `In ${o.name}'s queue`, text: i.text })));
    }));
    return { prompts, dark, next, paused };
  }
  /** What can work again after a stop, though nobody presses anything. */
  async function restarts(who: readonly One[], ch: Channel | null, chat: ChatBrief, desktop: string): Promise<TeamResult<{ prompts: Prompt[]; cares: string[]; runs: Runs[]; starts: string[]; opens: string[]; first: string }>> {
    const q = await queued(who), held = !!ch?.config.held, waits = held ? [] : (ch?.messages ?? []).filter((m) => m.state === "queued"), helper = who.some((o) => o.name !== "main");
    const prompts = [...q.prompts, ...waits.map((m) => ({ head: `Waits in line, ${m.sender} to ${m.recipient}`, text: m.body }))];
    // Without a channel helpers are off there: nothing is reported then, and only their own queues go on.
    const all = ch ? everyone(chat.id, ch.rows) : [...who], main = all.find((o) => o.id === chat.id), told = held || !ch ? [] : all.filter((o) => (o === main && helper) || waits.some((m) => reaches(m, o, chat.id)));
    const ended = new Set(who.map((o) => o.id)), idle = (o: One) => ended.has(o.id) || (o.id === chat.id ? ch!.main : ch!.rows.find((r) => r.session_id === o.id))?.status !== "running";
    // Without a stop these would do the same: they are told of, and aren't this stop's doing.
    const later = ch ? [ch.main, ...helpersOf(ch.rows)].filter((r) => r.kind === "member" && r.status === "running" && !ended.has(r.session_id ?? "")).map((r) => r.name) : [];
    const theirs = await queued(told.filter((o) => !ended.has(o.id))), still = (o: One) => q.paused.has(o.id) || theirs.paused.has(o.id);
    const words = told.filter((o) => !idle(o) || !still(o)), to = [...new Map([...q.next, ...words].map((o) => [o.id, o])).values()];
    const first = [
      ...(words.length ? ["Hold the messages first, under Messages. Then what would start waits until you release it."] : []),
      ...(q.next.length ? [`Pause the queue of ${q.next.map((o) => o.name).join(", ")} in ${q.next.length === 1 ? "its" : "their"} own chat first.`] : []),
      `Or stop on ${desktop}, after a look at the folder and the mode there.`,
    ].join(" ");
    const got = to.length ? await runsOf(to, { chat, ch: ch ?? { main: { status: "running" } as AgentRow, rows: [] } }, ended) : ok([]);
    if (!got.ok) return got.problem.kind === "blocked" || got.problem.kind === "invalid" ? no({ kind: "blocked", message: `Not stopped, because this can start work again. ${got.problem.message} ${first}` }) : got;
    const runs = got.value;
    return ok({ prompts, runs, starts: runs.map((r) => r.id), opens: [...runs.filter((r) => r.when === "turn"), ...prompts].map((x) => JSON.stringify(x)), first, cares: [
      ...(helper && ch ? [held ? "Messages are on hold, so the report of its end waits. A release sends it, and that can start main." : "A helper's end is reported to main. That goes into main's running turn, or starts main again. Hold the messages first if main has to stay quiet."] : []),
      ...(later.length ? [`Not part of this stop: ${later.join(", ")} ${later.length === 1 ? "goes" : "go"} on. ${held ? "Messages are on hold, so a report of theirs waits for a release." : "When one of them ends or writes, that desktop can start main by itself. Hold the messages first if main has to stay quiet."}`] : []),
      ...(ch && !held && ch.messages.length >= MESSAGES_SHOWN ? [`Only the newest ${MESSAGES_SHOWN} messages can be read from here. An older one that still waits in line would go out too. Hold the messages first to be sure.`] : []),
      ...(!ch && teams.has(chat.id) ? ["Helpers are off there now, so no message or report goes out when it ends. Its own queue goes on."] : []),
      ...(prompts.length ? [`${count(prompts.length, "prompt")} that ${prompts.length === 1 ? "waits" : "wait"} can start by ${prompts.length === 1 ? "itself" : "themselves"} once the turn has ended.`] : []),
      ...(q.dark.length ? [`The queue of ${q.dark.join(", ")} couldn't be read. A prompt in it would start next.`] : []),
    ] });
  }
  /** Whom the desktop gives a message, by name (channel._target). */
  const reaches = (m: Message, o: One, main: string): boolean => { const r = m.recipient.toLowerCase(); return r === "all" ? o.name !== m.sender : r === o.name.toLowerCase() || (o.id === main && r === "lead"); };
  const again = async <T>(chatId: string, f: (c: Channel) => T): Promise<TeamResult<T>> => { const c = await readChannel(chatId); return c.ok ? ok(f(c.value)) : c; };

  async function build(g: Ground, ask: Exclude<Ask, { do: "stop" }>): Promise<TeamResult<Parts>> {
    const { ch, chat } = g, id = chat.id, config: TeamConfig = ch.config, held = heldOf(ch.messages);
    switch (ask.do) {
      case "message": case "message-all": {
        const text = ask.text.trim(), all = ask.do === "message-all";
        if (!text) return bad("There is nothing to send.");
        if (text.length > TEXT_MAX) return bad(`That is too long: ${TEXT_MAX} characters at most.`);
        const now = everyone(id, ch.rows), to = all ? now : now.filter((o) => o.id === ask.to.id);
        if (all ? !same(now, ask.seen) : !to[0] || to[0].name !== ask.to.name) return moved(all ? "The team isn't the one you saw." : "That helper isn't there under this name any more.");
        const name = all ? "all" : to[0]!.name, block = all ? unclear(helpersOf(ch.rows).map((r) => r.name), ch.rows) ?? (now.length <= helpersOf(ch.rows).length ? "One of its helpers can't be told apart from here, and this would reach it too." : null) : name === "main" ? null : nameBlock(name, ch.rows);
        if (block) return bad(block);
        const runs = await runsOf(to, g);
        if (!runs.ok) return runs;
        const starts = runs.value.filter((r) => r.when === "turn").map((r) => r.name), old = new Set(ch.messages.map((m) => m.id));
        return ok({
          target: `${id} to ${all ? "all" : to[0]!.id}`, runs: runs.value, free: free(runs.value), starts: [...new Set([id, ...to.map((o) => o.id)])],
          cares: [
            ...(all && starts.length ? [`${starts.join(", ")} ${starts.length === 1 ? "isn't" : "aren't"} working now. Each gets a turn of its own and uses its login.`] : []),
            ...(config.held ? ["Agents' messages are on hold. Yours goes out all the same. If an agent can't take it at that moment, it waits until the release."] : []),
            ...gone(to, g),
          ],
          seal: [to, runs.value, config.held],
          async send() {
            const got = await call<{ message: Message }>("POST", "channel/send", (b) => b.ok === true && isObject(b.message) && typeof b.message.id === "string", { session_id: id, to: name, text });
            if (!got.ok) return got;
            // It answers "queued" whatever happens next (channel.post), so what happened is read once.
            const now = await readChannel(id), m = now.ok ? now.value.messages.find((x) => x.id === got.value.message.id) : undefined, w = deliveryWords(m, now.ok && now.value.config.held);
            return ok({ notes: [w.text], ...(w.lost ? { lost: true as const } : {}) });
          },
          landed: () => again(id, (c) => { const m = c.messages.find((x) => !old.has(x.id) && x.sender === "you" && x.recipient === name && x.body === text); return m ? deliveryWords(m, c.config.held) : false; }),
        });
      }
      case "hold":
        if (config.held) return moved("It is on hold already.");
        return ok({
          target: `${id} hold`, seal: config.held,
          cares: ["Turns that run go on until they end. What agents send each other after this waits, their reports too.", "It doesn't stop main from starting a new helper, what an agent has in its own queue, or what you send."],
          send: () => post("channel/hold", { session_id: id, held: true }, (b) => isObject(b.config) && b.config.held === true),
          landed: () => again(id, (c) => c.config.held),
        });
      case "release": {
        if (!config.held) return moved("It isn't on hold any more.");
        const key = (m: readonly Message[]) => m.map((x) => [x.id, x.recipient, x.body]);
        if (!same(key(held), key(ask.seen))) return moved("The held messages aren't the ones you saw.");
        // What was queued goes out with them (channel.flush).
        const waits = ch.messages.filter((m) => m.state === "held" || m.state === "queued");
        // An agent's message that was handed over shows that nothing older is held: a release lets all go. A task is kept as delivered also on hold.
        if (ch.messages.length >= MESSAGES_SHOWN && !ch.messages.some((m) => m.sender !== "you" && m.kind !== "brief" && m.state === "delivered")) return bad(`More may be held than the ${MESSAGES_SHOWN} messages this phone can read, and all would go. Release them on ${g.desktop}.`);
        const reach = (m: Message, o: One) => reaches(m, o, id);
        const all = everyone(id, ch.rows), to = all.filter((o) => waits.some((m) => reach(m, o))), lost = [...new Set(waits.filter((m) => !all.some((o) => reach(m, o))).map((m) => m.recipient))], hops = hopsOf(ch.messages);
        const block = unclear(to.filter((o) => o.id !== id).map((o) => o.name), ch.rows);
        if (block) return bad(block);
        const runs = await runsOf(to, g);
        if (!runs.ok) return runs;
        return ok({
          target: `${id} hold`, runs: runs.value, free: free(runs.value), starts: [...new Set([id, ...to.map((o) => o.id)])],
          prompts: waits.map((m) => ({ head: `${m.sender} to ${m.recipient}${m.kind === "result" ? ", a report" : ""}${m.state === "queued" ? ", waits in line" : ""}`, text: m.body })),
          cares: [
            held.length ? `${count(held.length, "held message")} ${held.length === 1 ? "goes" : "go"} out at once, and whatever an agent adds until then.` : "Nothing is held now. From then on messages go out at once.",
            ...(waits.length > held.length ? [`${count(waits.length - held.length, "message")} that waited in line ${waits.length - held.length === 1 ? "goes" : "go"} too.`] : []),
            ...(lost.length ? [`Nobody is called ${lost.join(", ")} now, so what is for them is dropped.`] : []),
            hops >= config.max_hops ? `The limit of ${count(config.max_hops, "message")} between agents is reached. What is held goes, and the next message an agent sends is held again, until you write to one of them.` : `After ${count(config.max_hops, "message")} between agents without a word from you, it holds again. ${hops} so far.`,
            ...gone(to, g),
          ],
          seal: [key(waits), runs.value, config.max_hops, hops >= config.max_hops],
          send: () => post("channel/hold", { session_id: id, held: false }, (b) => isObject(b.config) && b.config.held === false),
          landed: () => again(id, (c) => !c.config.held),
        });
      }
      case "edit": case "drop": {
        const m = held.find((x) => x.id === ask.seen.id), text = ask.do === "edit" ? ask.text.trim() : "";
        if (!m) return moved("That message isn't held any more. It may have gone out.");
        if (m.body !== ask.seen.body) return moved("Somebody changed that message since you saw it.");
        if (ask.do === "edit" && (!text || text.length > TEXT_MAX)) return bad(text ? `That is too long: ${TEXT_MAX} characters at most.` : "An empty message would still go out. Drop it instead.");
        return ok({
          target: `${id} message ${m.id}`, seal: [m.id, m.body, m.recipient],
          cares: [ask.do === "edit" ? `${m.recipient} reads your words as ${m.sender}'s. ${m.sender} isn't told.` : `${m.recipient} never gets it, and ${m.sender} isn't told. It can't be brought back.`],
          send: () => post("channel/edit", { session_id: id, id: m.id, ...(ask.do === "edit" ? { body: text } : { drop: true }) }),
          landed: () => again(id, (c) => c.messages.some((x) => x.id === m.id && (ask.do === "edit" ? x.body === text : x.state === "dropped"))),
        });
      }
      case "stop-all": {
        const [jobs, busy] = [await readJobs(), [ch.main, ...helpersOf(ch.rows)].filter((r) => r.status === "running")];
        const next = await restarts(busy.flatMap((r) => (r.session_id ? [{ id: r.session_id, name: r.name }] : [])), ch, chat, g.desktop);
        if (!next.ok) return next;
        const were = jobs.ok ? busy.flatMap((r) => jobs.value[r.session_id ?? ""] ?? []) : [];
        return ok({
          target: `${id} stop`, seal: "stop",       // everyone is everyone: who that is may change, and only whom it starts has to be known
          runs: next.value.runs, starts: next.value.starts, opens: next.value.opens, first: next.value.first,
          cares: [
            busy.length ? `Asked to stop: ${busy.map((r) => r.name).join(", ")}.` : "Nobody seems to work now. Whoever does by then is asked to stop.",
            ...next.value.cares,
          ],
          prompts: next.value.prompts,
          send: async () => {
            const got = await call<{ stopped: number }>("POST", "channel/stop", (b) => typeof b.stopped === "number", { session_id: id });
            return got.ok ? ok({ notes: [got.value.stopped ? `${count(got.value.stopped, "agent")} asked to stop. ${got.value.stopped === 1 ? "It has" : "They have"} stopped once the list says so.` : "Nobody was working."] }) : got;
          },
          landed: async () => { const now = await readJobs(); return now.ok ? ok(jobs.ok && !were.some((j) => Object.values(now.value).includes(j))) : now; },
        });
      }
      case "limit": {
        const c = ask.change, now = config[c.key];
        if (now !== c.from) return moved(`It is ${now} there now.`);
        if (c.key === "helpers" ? !["off", "ask", "auto"].includes(c.to) : !Number.isInteger(c.to) || c.to < RANGES[c.key][0] || c.to > RANGES[c.key][1]) return bad(c.key === "helpers" ? "Off, Ask or Auto." : `A whole number from ${RANGES[c.key][0]} to ${RANGES[c.key][1]}.`);
        if (c.to === c.from) return bad("That is what it is now.");
        const auto = c.key === "helpers" && c.to === "auto", more = c.key !== "helpers" && c.to > c.from;
        const off = auto || more ? await folder(id, false) : null;           // helpers start from that folder
        if (off) return no({ kind: "blocked", message: off });
        return ok({
          target: `${id} limit ${c.key}`, seal: [c.key, now, auto && folderOf(chat)], free: auto,
          // Not a start, but what lets the next one happen unasked, or more of them.
          starts: auto || more ? [id] : [],
          cares: [
            ...(auto ? autoCares(g.desktop, folderOf(chat)) : []),
            ...(c.key === "helpers" && c.to === "ask" ? ["No card comes when your last own prompt in this chat has a word such as “helper”, also to say no to one."] : []),
            ...(c.key === "helpers" && c.to === "off" ? ["No new helper starts in this chat, here or on another machine. Those there are go on, and can still be messaged: stop them yourself if you want that. An agent's own sub-agents aren't covered."] : []),
            ...(more ? ["More agents at work use up more of their logins."] : c.key !== "helpers" ? ["A lower limit stops nobody who works now."] : []),
            "It holds for this chat only.",
          ],
          send: () => post("chat/config", { session_id: id, config: { [c.key]: c.to } }, (b) => isObject(b.config) && b.config[c.key] === c.to),
          landed: () => again(id, (x) => x.config[c.key] === c.to),
        });
      }
    }
  }

  /** One turn, by its own id, so it works with the Experimental switch off too. */
  async function buildStop(ask: Extract<Ask, { do: "stop" }>, desktopName: string): Promise<TeamResult<Parts>> {
    if (!isId(ask.who.id) || !isId(ask.job)) return bad("not a turn id");
    const jobs = await readJobs();
    if (!jobs.ok) return jobs;
    const now = jobs.value[ask.who.id];
    if (now !== ask.job) return moved(now ? "Another turn runs there now." : "It has ended already.");
    const ch = await readChannel(ask.who.id);
    if (!ch.ok && ch.problem.kind !== "off") return ["desktop", "invalid", "uncertain"].includes(ch.problem.kind) ? no({ kind: "blocked", message: `Not stopped. It couldn't be read who starts after it, or whether messages are on hold. Try again, or stop it on ${desktopName}.` }) : ch;
    const chat = await readBrief(ch.ok ? ch.value.chat : ask.who.id);
    if (!chat.ok) return chat;
    // Main's turn on another machine ends there, with that machine's messages and queue, which nobody here can read.
    const there = ask.who.id === chat.value.id && awayOf(chat.value, []) ? await awayRows(chat.value.id) : null;
    if (there && ((there.ok && helpersOf(there.value).length) || (!there.ok && there.problem.kind !== "off"))) return no({ kind: "blocked", message: `Not stopped. This turn runs on another machine${there.ok ? " and has helpers there" : ""}, and ${desktopName} doesn't say what a stop would start on it. Stop it on that machine, after a look at its messages and its queue.` });
    const got = await restarts([ask.who], ch.ok ? ch.value : null, chat.value, desktopName);
    if (!got.ok) return got;
    const next = got.value;
    return ok({
      target: `${ask.who.id} stop`, seal: ask.job, prompts: next.prompts, runs: next.runs, starts: next.starts, opens: next.opens, first: next.first,
      cares: next.cares,
      send: async () => { const got = await desktop.stop(ask.job); return got.ok ? ok({ notes: [`${ask.who.name} was asked to stop. It has stopped once the list says so.`] }) : got; },
      landed: async () => { const j = await readJobs(); return j.ok ? ok(!Object.values(j.value).includes(ask.job)) : j; },
    });
  }

  const blockedBy = (p: Parts): string | null => { for (const c of p.starts ?? []) { const why = guard(nodeId, c); if (why) return p.first ? `Not stopped, because this can start work again. ${why} ${p.first}` : why; } return null; };
  async function prepare(at: At, ask: Ask): Promise<TeamResult<Plan>> {
    if (over) return moved(ENDED);
    if (!isId(at.chatId)) return bad("not a chat id");
    let parts: TeamResult<Parts>, name: string, chatId = at.chatId, title: string | null = null;
    if (ask.do === "stop") {
      const who = await enter("admin");
      if (!who.ok) return who.problem.kind === "access" ? no({ kind: "blocked", message: "Not stopped. This chat has helpers or messages that a stop can set off, and this phone's access there doesn't show them. Stop it on that desktop, or give this phone full access there first." }) : who;
      name = who.value.name;
      parts = await buildStop(ask, name);
    } else {
      const g = await ground(at);
      if (!g.ok) return g;
      ({ desktop: name, chat: { id: chatId, title } } = g.value);
      parts = await build(g.value, ask);
    }
    if (!parts.ok) return parts;
    const p = parts.value, why = blockedBy(p);
    if (why) return no({ kind: "blocked", message: why });
    const plan: Plan = Object.freeze({ at, ask, nodeId, desktop: name, chatId, title, target: p.target, runs: Object.freeze(p.runs ?? []), prompts: Object.freeze(p.prompts ?? []), cares: Object.freeze(p.cares ?? []), needsFree: !!p.free, seal: JSON.stringify([chatId, p.seal]) });
    inside.set(plan, p);
    return ok(plan);
  }

  async function stopRoute({ chatId: id }: At): Promise<"plain" | "review"> {
    if (over || !isId(id)) return "review";
    const who = await desktop.connect();
    if (!who.ok) return "review";
    const { level } = who.value.info, helpers = (r: TeamResult<AgentRow[]>) => (r.ok ? helpersOf(r.value) : []);
    // Neither access reads messages. At "run" that desktop doesn't tell of helpers either, which the line over Stop says.
    if (level === "run") return "plain";
    if (level === "work") {
      const rows = await awayRows(id);
      return !over && (rows.ok ? !helpers(rows).length : rows.problem.kind === "unavailable" || (rows.problem.kind === "off" && !teams.has(id))) ? "plain" : "review";
    }
    const [ch, chat] = await Promise.all([readChannel(id), readBrief(id)]);
    if (over) return "review";
    if (!ch.ok) return ch.problem.kind === "unavailable" || (ch.problem.kind === "off" && !teams.has(id)) ? "plain" : "review";
    if (!chat.ok || ch.value.chat !== id) return "review";
    const { config, messages, rows } = ch.value, mine = helpersOf(rows);
    if (awayOf(chat.value, rows)) { const there = await awayRows(id); if (over || !there.ok || helpers(there).length) return "review"; }
    if (!config.held && (messages.some((m) => m.state === "queued") || messages.length >= MESSAGES_SHOWN || mine.some((r) => r.status === "running"))) return "review";
    if (!mine.length) return "plain";                                    // an ordinary chat: its own queue is what its page warns of
    const q = await desktop.controls.queue({ id, project: "" });
    return !over && q.ok && (q.value.paused || !q.value.items.some((i) => i.status === "queued")) ? "plain" : "review";
  }

  return {
    nodeId, open, prepare, stopRoute,
    end() { over = true; },
    async activity(row, had) {
      if (row.kind !== "subagent" || !row.detail || !isId(row.session_id) || !isId(row.agent_id) || (row.workflow && !isId(row.workflow))) return bad("Nothing more can be read of this agent.");
      const got = await get<{ status?: string; turns?: { prompt?: string }[]; events: RunEvent[]; next_cursor: number }>(
        `agents/activity?session=${row.session_id}&agent=${row.agent_id}&cursor=${had?.cursor ?? 0}${row.workflow ? `&workflow=${row.workflow}` : ""}`, (b) => Array.isArray(b.events) && typeof b.next_cursor === "number");
      if (!got.ok) return got;
      const v = got.value;
      return ok({ status: v.status ?? "unknown", brief: v.turns?.[0]?.prompt || had?.brief || "", lines: [...(had?.lines ?? []), ...v.events.flatMap(lineOf)].slice(-LINES_KEPT), cursor: v.next_cursor });
    },
    async rules(at) {
      const b = await open(at);
      if (!b.ok) return b;
      if (!b.value.chat) return no({ kind: "access", message: "this phone's access there doesn't show it" });
      const project = encodeURIComponent(b.value.chat.project);
      const [git, projectGit, helper, all] = await Promise.all([readGit(`session=${b.value.chatId}`), readGit(`project=${project}`), get<{ profile_id: string }>(`project/helper?project=${project}`, (x) => typeof x.profile_id === "string"), desktop.controls.profiles()]);
      return ok({ board: b.value, git, projectGit, helperProfile: helper.ok ? helper.value.profile_id : null, names: all.ok ? Object.fromEntries(all.value.profiles.map((p) => [p.id, p.name])) : {} });
    },
    async commit(plan, yes) {
      if (plan.nodeId !== nodeId || !inside.has(plan)) return bad("This was made for another desktop.");
      if (used.has(plan)) return no({ kind: "conflict", message: "This was sent already. Look at what became of it." });
      if (yes.confirmed !== true || (plan.needsFree && yes.free !== true)) return bad("It needs your yes first.");
      used.add(plan);
      const now = await prepare(plan.at, plan.ask);
      if (!now.ok) return now;
      if (now.value.seal !== plan.seal || (now.value.needsFree && !plan.needsFree)) return moved("Something about it changed since you looked.");
      const p = inside.get(now.value)!, seen = inside.get(plan)!.opens ?? [], why = blockedBy(p);
      if (p.opens?.some((x) => !seen.includes(x))) return moved("What can start after this stop changed since you looked, so it wasn't sent. Look at it again.");
      if (why) return no({ kind: "blocked", message: why });
      if (over) return moved(ENDED);
      inside.set(plan, p);                                  // what was there right before it went, for `find`
      return carry(p.starts ?? [], p.send);
    },
    async find(plan) {
      const p = inside.get(plan);
      if (!p) return { state: "unknown", message: "This was made for another desktop." };
      const got = await p.landed();
      if (got.ok && typeof got.value === "object") return got.value.lost ? { state: "lost", note: got.value.text } : { state: "looks_done", note: got.value.text };
      return got.ok ? { state: got.value ? "looks_done" : "not_seen" } : { state: "unknown", message: got.problem.message };
    },
  };
}
