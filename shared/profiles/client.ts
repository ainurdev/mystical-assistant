/**
 * A desktop's agent profiles, managed from the phone, and a chat moved to another agent.
 *
 * Every change goes in three steps. `review` reads what is there and says what the change would
 * do, and to whom. A person says yes to exactly that. `apply` reads it all again, sends the one
 * request only when nothing moved in between ("stale" otherwise), and then reads what the desktop
 * has now. Success is only ever said of what that last read showed. No write is sent twice: after
 * a lost reply the answer is what was read, or "unsure", and the next step is a person's.
 *
 * What the write itself looks at (89bc66d1) is little: the level, that the profile exists, a name
 * that is taken, a login of another agent's profile that ran; for a move also the experimental
 * switch, a running turn, a helper and a job. Not the profile's mode or login as reviewed, the
 * default, the chat's own settings, or what waits. So "stale" covers what the second read shows.
 * What changes between that read and the write goes through or is overwritten, and the last read
 * then says "other", but only where it still shows.
 *
 * And a review never sees every chat on a profile: the desktop lists no helpers and nothing unused
 * for 30 days, and an edit or a removal reaches those too. So `chats` is "at least these", and
 * what can't be bounded isn't offered: "unsafe".
 *
 * What the desktop does (bridge/profiles.py, handoff.py at 89bc66d1; contract/profiles holds its
 * recorded answers) and this file has to say beforehand, because no answer does:
 *  - with no default there, the first Claude profile becomes the default of every project;
 *  - removing another agent's profile puts all its chats on Claude, which has not read them and
 *    isn't told, and drops their settings. Refused here, always;
 *  - a chat from VS Code or a terminal moves with nothing of its history, and the desktop's own
 *    look says "0 turns". Carried on in Mystical it gets Bypass, and its earlier turns only when
 *    their file is still there, which no route tells. Its move is refused here, before and after;
 *  - a chat goes to another Claude login at once, also while a turn runs, and with the experimental
 *    switch off. It keeps its session, so all of it goes to Anthropic under that other account;
 *  - a profile on a chat replaces the mode, model and effort set there by hand.
 *
 * Ids mean nothing without their desktop: two may both have "p_careful". A review carries its
 * `nodeId`, and another desktop's client refuses it unsent.
 */
import { problemOf, receivedChat, type Chat, type Choices, type ControlProblem, type DesktopClient, type ErrorBody, type Method, type NodeLink, type Option, type Profile, type QueueChat, type Rights } from "../node/index.ts";
import { modeView, type ModeView } from "./modes.ts";

export const NAME_MAX = 32;

/** As the desktop keeps it. `style` and `tools` (deny rules) are shown and never changed from here. */
export interface AgentProfile extends Profile { style?: string; tools?: string[] | null }
export type Fields = Pick<AgentProfile, "name" | "account" | "model" | "mode" | "effort">;

export type ProfileProblem =
  | ControlProblem
  /** The desktop said no, in its words, or it surely would. Nothing changed. */
  | { kind: "declined"; message: string }
  /** The desktop would do it. This phone doesn't, because it can't tell what would be lost, or where it would go. */
  | { kind: "unsafe"; message: string };
export type ProfileResult<T> = { ok: true; value: T } | { ok: false; problem: ProfileProblem };

export interface ProfileList {
  nodeId: string;
  rights: Rights;
  profiles: AgentProfile[];
  /** What new chats get where a project has none of its own. Null: no profile. Undefined: that desktop doesn't say. */
  default: string | null | undefined;
  /** Project key → profile id. */
  projectDefaults: Record<string, string>;
  projects: { key: string; name: string }[];
  /** The agents it can run. */
  agents: Option[];
}

export type Change =
  | { do: "create"; agent: string; fields: Fields }
  /** `was`: the record the form was opened on. Only what differs is sent. */
  | { do: "edit"; was: AgentProfile; fields: Fields }
  | { do: "remove"; was: AgentProfile }
  /** For every project without one of its own. */
  | { do: "default"; to: AgentProfile }
  /** Null: the project follows the desktop's default again. */
  | { do: "project"; project: string; to: AgentProfile | null };

export interface TouchedChat {
  id: string; title: string; project: string; archived: boolean;
  now: ModeView; then: ModeView;
  /** Set by hand in that chat, so a profile's edit doesn't reach it. */
  own: ("model" | "permission_mode" | "effort")[];
}
/** Prompts that wait. `named` bring a mode or model of their own. */
export interface Waiting { prompts: number; named: number }
export interface NewChats { profile: AgentProfile | null; mode: ModeView }

export interface Review {
  nodeId: string;
  change: Change;
  list: ProfileList;
  after: AgentProfile | null;
  /** The mode the profile gives, before and after. Null where there is no such profile. */
  mode: { now: ModeView | null; then: ModeView | null };
  /** At least these are on the profile: the desktop lists no helpers and none unused for 30 days. Never all of them. */
  chats: TouchedChat[];
  /** In those of `chats` whose mode comes from the profile. Null: it couldn't be counted. */
  waiting: Waiting | null;
  /** What new chats start on in the projects this touches, when that changes. `then` null: the desktop picks another one. */
  newChats: { projects: string[]; now: NewChats; then: NewChats | null } | null;
  /** It becomes the default though nobody picked it. "maybe": that desktop doesn't tell what its default is. */
  becomesDefault: boolean | "maybe";
}

export interface AgentMove {
  nodeId: string;
  chat: Chat;
  /** Null: no profile, so Claude's default login. Only from another Claude login: it then keeps its model, mode and effort. */
  to: AgentProfile | null;
  from: string; into: string;
  /** Set when the agent stays and only its login changes. For Claude `history` is then null: it keeps its session. */
  login: { from: string; into: string } | null;
  mode: { now: ModeView; then: ModeView };
  /** What was set by hand there and goes. */
  lost: string[];
  waiting: Waiting;
  /** It has said or done something, so there is a history that goes along. */
  ran: boolean;
  /** What is handed over as text. Null: nothing is, because it never ran or keeps its own session. */
  history: { turns: number; tokens: number; budget: number; fits: boolean; recent: number; resumes: boolean } | null;
}

export type Outcome<T> =
  /** Read there after the change. `heard` false: the desktop's answer was lost, and this is how it looks now. */
  | { state: "done"; now: T; heard: boolean }
  /** It has something else now than what was asked. */
  | { state: "other"; now: T; heard: boolean }
  /** Not known. `now` is how it looks, when that could be read, and the change may yet arrive. `heard`: the desktop did say yes. */
  | { state: "unsure"; now: T | null; heard: boolean }
  /** The second read shows something else than the review. Nothing was sent: review again. */
  | { state: "stale" }
  /** Nothing was changed. */
  | { state: "refused"; problem: ProfileProblem };

/** For whoever sends prompts: "unsure" keeps them back, and "changed" doesn't say to what. */
export const outcomeOf = (o: Outcome<unknown>): "changed" | "unsure" | "unchanged" =>
  o.state === "done" || o.state === "other" ? "changed" : o.state === "unsure" ? "unsure" : "unchanged";

export interface ProfilesClient {
  readonly nodeId: string;
  /** What an agent can be set to: #68's own read, works at `run`. */
  choices(agent: string, account: string): Promise<ProfileResult<Choices>>;
  /** Works at `run`. Everything below needs admin, and says "access" unsent without it. */
  list(): Promise<ProfileResult<ProfileList>>;
  /** One chat as the desktop has it now: its agent, login, profile and mode, also when no list shows it. */
  chat(chatId: string): Promise<ProfileResult<Chat>>;
  review(change: Change): Promise<ProfileResult<Review>>;
  /** Exactly the review a person saw and said yes to. */
  apply(review: Review, sure: { confirmed: true }): Promise<Outcome<ProfileList>>;
  /** The profiles this chat would change agent or login with, a Claude login included. The others are the composer's (#69). */
  targets(chatId: string): Promise<ProfileResult<{ chat: Chat; list: ProfileList; to: AgentProfile[]; none: boolean }>>;
  /** Null: to no profile, where `targets` says `none`. */
  reviewMove(chatId: string, profileId: string | null): Promise<ProfileResult<AgentMove>>;
  /** `scope`: how much of the chat the new agent is told, where it has a history. */
  move(review: AgentMove, scope: "whole" | "recent", sure: { confirmed: true }): Promise<Outcome<Chat>>;
}

interface HandoffWire { needs_dialog: boolean; resumes: boolean; turns: number; tokens: number; budget: number; fits: boolean; recent: number; refusal: string | null }
type Body = Record<string, unknown>;

const no = <P extends ProfileProblem>(problem: P): { ok: false; problem: P } => ({ ok: false, problem });
const bad = (message: string) => no({ kind: "invalid", message });
const declined = (message: string) => no({ kind: "declined", message });
/** The desktop's own mode stands in, and no answer this app reads tells it (shared/node/controls.ts). A yes can't cover what may be anything by then. */
const nameless = (name: string): string => `"${name}" names no mode. The desktop then decides, and this phone can't read which mode that is now, nor whether it changes. It can be one that asks nothing. Give the profile a mode first.`;
const unsafe = (message: string) => no({ kind: "unsafe", message });
/**
 * After "unsure" the change may still arrive for this long: a desktop takes a signed request
 * within 120 s of its time, on either side of its own clock (node_trust.SIG_WINDOW_S).
 */
export const MAY_ARRIVE_MS = 240_000;
/** Another agent's can't be: its chats, listed or not, would go to Claude without their history. */
export const removable = (p: Pick<AgentProfile, "agent">): boolean => p.agent === "claude";
const isObject = (x: unknown): x is Body => typeof x === "object" && x !== null && !Array.isArray(x);
const isId = (s: string): boolean => /^[A-Za-z0-9_-]{1,64}$/.test(s);
/** Key order doesn't matter, and an absent field is an unset one. */
const print = (x: unknown): string => JSON.stringify(x, (_k, v: unknown) => (isObject(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v === undefined ? null : v));
const norm = (p: AgentProfile): AgentProfile => ({ id: p.id, name: p.name, agent: p.agent || "claude", account: p.account ?? "", model: p.model ?? "", mode: p.mode ?? "", effort: p.effort ?? "", style: p.style ?? "", tools: p.tools ?? null });
const same = (a: AgentProfile | null | undefined, b: AgentProfile | null | undefined): boolean => (a && b ? print(norm(a)) === print(norm(b)) : !a && !b);
const FIELDS = ["name", "account", "model", "mode", "effort"] as const;
const byId = (l: ProfileList, id: string | null | undefined): AgentProfile | null => l.profiles.find((p) => p.id === id) ?? null;
/** Slot 1 is the login Claude has there anyway, which a profile names with nothing. */
const loginOf = (agent: string, account: string | null | undefined): string => (agent === "claude" && account === "1" ? "" : account ?? "");
/** All a desktop tells of a login without starting its agent: which one, not whose. */
export const loginName = (agent: string, account: string): string => (!loginOf(agent, account) ? "The default login" : agent === "claude" ? `Login ${account}` : account);
export const agentName = (l: ProfileList, id: string): string => l.agents.find((a) => a.id === id)?.label ?? (id === "claude" ? "Claude" : id === "codex" ? "Codex" : id);

/** Why this name won't do, or null. */
export function badName(name: string, list: ProfileList, except?: string): string | null {
  const n = [...name.trim()].length;
  if (!n) return "Give it a name.";
  if (n > NAME_MAX) return `At most ${NAME_MAX} characters.`;
  return list.profiles.some((p) => p.name === name.trim() && p.id !== except) ? "There is a profile with this name already." : null;
}

/** `desktop` is the app's one client for it, and `link` the same link that one was made with. */
export function createProfilesClient(link: NodeLink, desktop: DesktopClient): ProfilesClient {
  const { nodeId, controls } = desktop;

  async function ask<T>(method: Method, sub: string, check: (b: Body) => boolean, body?: Body): Promise<ProfileResult<T>> {
    const write = method === "POST";
    let got;
    try {
      got = await link.request({ nodeId, method, path: `/node/api/${sub}`, ...(body ? { body } : {}) });
    } catch (e) {
      return no(problemOf(e, write));
    }
    const b = isObject(got.body) ? got.body : {}, message = (b as ErrorBody).error || `HTTP ${got.status}`, s = got.status;
    if (s === 200) return check(b) ? { ok: true, value: b as T } : no({ kind: write ? "uncertain" : "desktop", message: "an answer this app can't read" });
    if (s === 401) return no({ kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? "signature", message });
    if (s === 403) return no({ kind: "access", message });
    // The desktop's words for a path it doesn't have, and for a chat it doesn't have. Only session/* means the second.
    if (s === 404) return message === "not found" && !sub.startsWith("session/") ? no({ kind: "unavailable", why: "desktop", message }) : no({ kind: "not_found", message });
    if (s >= 500) return no({ kind: write ? "uncertain" : "desktop", message });
    return s === 409 || s === 400 ? declined(message) : bad(message);
  }

  async function list(): Promise<ProfileResult<ProfileList>> {
    // Who we are there, now: a level can be lowered while a screen is open.
    const [me, got, places] = await Promise.all([desktop.connect(), controls.profiles(), desktop.projects()]);
    if (!me.ok) return me;
    if (!got.ok) return got;
    if (!places.ok) return places;
    const { profiles, project_defaults, providers } = got.value;
    return { ok: true, value: {
      nodeId, rights: me.value.rights, profiles: profiles.map(norm), default: got.value.default, projectDefaults: project_defaults ?? {},
      projects: places.value.projects.map((key) => ({ key, name: places.value.names[key] ?? key.replace(/^\//, "") })),
      agents: providers ?? [{ id: "claude", label: "Claude" }] } };
  }
  async function manage(): Promise<ProfileResult<ProfileList>> {
    const got = await list();
    return got.ok && got.value.rights.level !== "admin" ? no({ kind: "access", message: "changing profiles needs full access" }) : got;
  }

  /** What a chat on this profile runs in, or one that lost its own. Each agent is asked about once per review. */
  function modes(): (p: Pick<AgentProfile, "agent" | "account" | "mode"> | null) => Promise<ModeView> {
    const asked = new Map<string, ReturnType<typeof controls.choices>>();
    return async (p) => {
      const agent = p?.agent ?? "claude", account = p?.account ?? "", key = `${agent}|${agent === "claude" ? "" : account}`;
      if (!asked.has(key)) asked.set(key, controls.choices({ agent, account }));
      const got = await asked.get(key)!, id = p?.mode || (got.ok ? got.value.defaultMode : null);
      return modeView(agent, id, !!p?.mode, got.ok ? got.value.modes.find((m) => m.id === id)?.label : undefined);
    };
  }
  /** A new chat without a profile starts in a setting no route tells, and that is Bypass unless its owner changed it. */
  const UNTOLD = modeView("claude", null, false);

  /** What waits in these chats. One that can't be read makes the number unknown. */
  async function waitingIn(chats: readonly QueueChat[]): Promise<Waiting | null> {
    if (chats.length > 12) return null;
    const got = await Promise.all(chats.map((c) => controls.queue(c)));
    const sum: Waiting = { prompts: 0, named: 0 };
    for (const q of got) {
      if (!q.ok) return null;
      for (const it of q.value.items) if (it.status === "queued") { sum.prompts++; if (it.permission_mode || it.model) sum.named++; }
    }
    return sum;
  }

  function planned(change: Change, l: ProfileList): ProfileResult<AgentProfile | null> {
    const was = "was" in change ? change.was : "to" in change ? change.to : null;
    if (was) {
      const there = byId(l, was.id);
      if (!there) return no({ kind: "not_found", message: "That profile isn't there any more." });
      if (!same(there, was)) return no({ kind: "conflict", message: "That profile was changed there. Look at it again first." });
    }
    if (change.do === "project" && !l.projects.some((p) => p.key === change.project)) return no({ kind: "not_found", message: "That project isn't there any more." });
    if (change.do === "remove") {
      if (removable(change.was)) return l.default === change.was.id ? unsafe("New chats start on it, and the desktop would pick another start by itself: this phone can't say which, nor in which mode. Make another profile the default first.") : { ok: true, value: null };
      return unsafe(`Every chat on this profile would go on with Claude, which hasn't read what ${agentName(l, change.was.agent)} did there and isn't told, and would lose its mode, model and effort. The desktop doesn't list all of those chats, so this phone can't say which they are.`);
    }
    if (change.do === "default" && l.default === change.to.id) return bad("New chats there start on this one already.");
    if (change.do === "project" && (byId(l, l.projectDefaults[change.project])?.id ?? null) === (change.to?.id ?? null)) return bad("That project is set like this already.");
    if (change.do !== "create" && change.do !== "edit") return change.to && !change.to.mode ? unsafe(nameless(change.to.name)) : { ok: true, value: change.to };
    if (!change.fields.mode && (change.do === "create" || change.was.mode)) return unsafe("Choose a mode for it. Without one the desktop decides, and this phone can't read which mode that is now, nor whether it changes. It can be one that asks nothing.");
    const fields: Fields = { ...change.fields, name: change.fields.name.trim() }, why = badName(fields.name, l, was?.id);
    if (why) return bad(why);
    if (change.do === "edit") {
      const after = { ...change.was, ...fields };
      return same(after, change.was) ? bad("Nothing was changed.") : { ok: true, value: after };
    }
    return l.agents.some((a) => a.id === change.agent) ? { ok: true, value: norm({ id: "", agent: change.agent, ...fields }) } : bad("That desktop can't run this agent.");
  }

  async function look(change: Change): Promise<ProfileResult<Review>> {
    const got = await manage();
    if (!got.ok) return got;
    const l = got.value, plan = planned(change, l);
    if (!plan.ok) return plan;
    const after = plan.value, before = "was" in change ? change.was : null, modeOf = modes();
    const start = async (p: AgentProfile | null): Promise<NewChats> => ({ profile: p, mode: p ? await modeOf(p) : UNTOLD });

    // The default moves by picking it, by removing it, and by making the first one there is.
    const first = change.do === "create" && change.agent === "claude";
    const becomesDefault = !first ? false : l.default === undefined ? "maybe" : l.default === null;
    const followers = l.projects.filter((p) => !byId(l, l.projectDefaults[p.key])).map((p) => p.key).sort(), theDefault = byId(l, l.default);
    let moved: { projects: string[]; now: AgentProfile | null; then: AgentProfile | null; picks?: boolean } | null = null;
    if (change.do === "default") moved = { projects: followers, now: theDefault, then: change.to };
    if (becomesDefault) moved = { projects: followers, now: theDefault, then: after };
    if (change.do === "project") {
      moved = { projects: [change.project], now: byId(l, l.projectDefaults[change.project]) ?? theDefault, then: change.to ?? theDefault };
    }
    if (change.do === "remove") {
      const own = l.projects.filter((p) => l.projectDefaults[p.key] === change.was.id).map((p) => p.key), was = l.default === change.was.id;
      if (own.length || was) moved = { projects: was ? [...followers, ...own].sort() : own, now: change.was, then: theDefault, picks: was };
    }

    let chats: TouchedChat[] = [], waiting: Waiting | null = { prompts: 0, named: 0 };
    const [now, then] = await Promise.all([before ? modeOf(before) : null, after ? modeOf(after) : null]);
    if (before) {
      const rows = await controls.history({ archived: true });
      if (!rows.ok) return rows;
      const on = rows.value.filter((c) => c.profile_id === before.id);
      // A chat keeps the model, mode and effort its removed profile gave.
      chats = on.map((c) => {
        const own = (c.overrides ?? []).filter((k): k is TouchedChat["own"][number] => k === "model" || k === "permission_mode" || k === "effort");
        const its = modeView(before.agent, c.permission_mode, own.includes("permission_mode") || !!before.mode);
        return { id: c.id, title: c.title || "Untitled", project: c.project, archived: !!c.archived, own, now: its, then: own.includes("permission_mode") || !then ? its : then };
      });
      const reached = new Set(chats.filter((c) => !c.own.includes("permission_mode")).map((c) => c.id));
      waiting = await waitingIn(on.filter((c) => reached.has(c.id) && !c.archived && !receivedChat(c) && !(c.origin ?? "").startsWith("mirror:")));
    }
    // Back to a default that names no mode, or to none at all: the same.
    if (moved && !moved.picks && !moved.then?.mode) return unsafe(moved.then ? nameless(moved.then.name) : "New chats would start without a profile, in a mode only the desktop knows. It can be one that asks nothing. Pick a profile with a mode.");
    const newChats = moved && { projects: moved.projects, now: await start(moved.now), then: moved.picks ? null : await start(moved.then) };
    return { ok: true, value: { nodeId, change, list: l, after, mode: { now, then }, chats, waiting, newChats, becomesDefault } };
  }

  const elsewhere = { kind: "invalid", message: "That was reviewed on another desktop." } as const;
  const unsaid = { kind: "invalid", message: "Nobody said yes to this yet." } as const;
  /** Refusals after which nothing can have changed there. */
  const maybe = (p: ProfileProblem) => p.kind === "uncertain";

  /** What a yes was said to. A title and the order of a list move by themselves. */
  const seen = ({ list: l, chats, ...rest }: Review): string =>
    print({ ...rest, list: [l.profiles, l.default, l.projectDefaults], chats: chats.map(({ title: _t, ...c }) => c).sort((a, b) => (a.id < b.id ? -1 : 1)) });

  async function apply(r: Review, sure: { confirmed: true }): Promise<Outcome<ProfileList>> {
    if (r.nodeId !== nodeId) return { state: "refused", problem: elsewhere };
    if (sure?.confirmed !== true) return { state: "refused", problem: unsaid };
    const again = await look(r.change);
    if (!again.ok) return again.problem.kind === "conflict" || again.problem.kind === "not_found" ? { state: "stale" } : { state: "refused", problem: again.problem };
    if (seen(again.value) !== seen(r)) return { state: "stale" };

    const c = r.change, sent = c.do === "project"
      ? await ask<Body>("POST", "project/profile", (b) => b.ok === true && isObject(b.project_defaults), { project: c.project, profile_id: c.to?.id ?? "" })
      : await ask<Body>("POST", "profiles", (b) => b.ok === true,
        c.do === "create" ? { action: "create", agent: c.agent, ...c.fields, name: c.fields.name.trim() }
          : c.do === "edit" ? { action: "update", id: c.was.id, ...Object.fromEntries(FIELDS.filter((f) => r.after![f] !== c.was[f]).map((f) => [f, r.after![f]])) }
            : { action: c.do === "remove" ? "delete" : "default", id: c.do === "remove" ? c.was.id : c.to.id });
    if (!sent.ok && !maybe(sent.problem)) return { state: "refused", problem: sent.problem };

    const read = await list(), heard = sent.ok;
    if (!read.ok) return { state: "unsure", now: null, heard };
    const l = read.value, known = new Set(r.list.profiles.map((p) => p.id));
    // A name is there once, so a profile that has it and wasn't there before is this one, or its double.
    const made = c.do === "create" ? l.profiles.find((p) => !known.has(p.id) && p.name === r.after!.name) : undefined;
    const there = c.do === "create" ? !!made && same({ ...made, id: "" }, r.after)
      : c.do === "edit" ? same(byId(l, c.was.id), r.after)
        : c.do === "remove" ? !byId(l, c.was.id)
          : c.do === "default" ? l.default === c.to.id : (l.projectDefaults[c.project] ?? null) === (c.to?.id ?? null);
    if (there) return { state: "done", now: l, heard };
    // After a lost reply, the old state only says that it hasn't arrived yet.
    const still = c.do === "create" ? !made : c.do === "edit" ? same(byId(l, c.was.id), c.was) : c.do === "remove" ? true
      : c.do === "default" ? l.default === r.list.default : (l.projectDefaults[c.project] ?? null) === (r.list.projectDefaults[c.project] ?? null);
    return !heard && still ? { state: "unsure", now: l, heard } : { state: "other", now: l, heard };
  }

  // ── A chat to another agent ────────────────────────────────────────────────

  const brief = async (chatId: string): Promise<ProfileResult<Chat>> => {
    if (!isId(chatId)) return bad("not a chat id");
    const got = await ask<{ session: Chat }>("GET", `session/brief?session=${chatId}`, (b) => isObject(b.session) && b.session.id === chatId);
    return got.ok ? { ok: true, value: got.value.session } : got;
  };
  const moves = (c: Chat, p: AgentProfile): boolean => p.agent !== (c.agent ?? "claude") || loginOf(p.agent, p.account) !== loginOf(p.agent, c.account);

  async function targets(chatId: string): ReturnType<ProfilesClient["targets"]> {
    const l = await manage();
    if (!l.ok) return l;
    const got = await brief(chatId);
    if (!got.ok) return got;
    const chat = got.value, origin = chat.origin ?? "";
    if (receivedChat(chat)) return declined("This chat is a teammate's and read only here, so its agent can't be changed.");
    if (chat.mirror || origin.startsWith("mirror:") || chat.node) return no({ kind: "unavailable", why: "desktop", message: "This chat runs on another machine. Its agent is changed there." });
    if ((chat as { parent_session?: string | null }).parent_session) return declined("A helper stays on the agent it was started on.");
    return { ok: true, value: { chat, list: l.value, to: l.value.profiles.filter((p) => moves(chat, p)),
      none: (chat.agent ?? "claude") === "claude" && loginOf("claude", chat.account) !== loginOf("claude", "") } };
  }

  async function reviewMove(chatId: string, profileId: string | null): Promise<ProfileResult<AgentMove>> {
    const got = await targets(chatId);
    if (!got.ok) return got;
    const { chat, list: l, to: offered, none } = got.value, to = byId(l, profileId);
    if (profileId === null && (chat.agent ?? "claude") !== "claude") return bad("Without a profile Claude runs a chat. To move this one there, choose a profile of Claude.");
    if (!to && profileId !== null) return no({ kind: "not_found", message: "That profile isn't there any more." });
    if (to && !to.mode) return unsafe(nameless(to.name));
    if (to ? !offered.includes(to) : !none) return no({ kind: "conflict", message: "This chat runs on that agent and login already." });
    const into = to?.agent ?? "claude", login = to?.account ?? "", same = into === (chat.agent ?? "claude"), keeps = same && into === "claude";
    // "bridge": such a chat once it was carried on. What came along of it then, no route tells.
    if (["vscode", "terminal", "bridge"].includes(chat.origin ?? "")) {
      // On another Claude login it keeps its history. But its first message here gives it a mode of the desktop's own, over the profile's.
      if (!keeps) return unsafe("This chat began outside Mystical, and this phone can't tell how much of it the other agent would be told. Its history could be lost without a word. Start a new chat for the other agent.");
      if (chat.origin !== "bridge") return unsafe("This chat began outside Mystical. Its first message here can give it another mode than its profile has, one that asks nothing, so this phone can't say what it would run in.");
    }
    const [page, live] = await Promise.all([desktop.chat(chatId, { tail: 1 }), desktop.running()]);
    if (!page.ok) return page;
    if (!live.ok) return live;
    if (live.value.jobs.some((j) => j.session_id === chatId)) return declined("A turn is running in this chat. Wait until it has ended, or stop it first.");
    let history: AgentMove["history"] = null;
    const ran = page.value.turns.length > 0 || !!chat.asked;
    if (keeps || !to) { /* the same session: nothing is handed over, and no switch or look is needed */ }
    else if (page.value.turns.length) {
      const h = await ask<HandoffWire>("GET", `session/handoff?session=${chatId}&profile=${to.id}`, (b) => typeof b.turns === "number" && typeof b.tokens === "number" && typeof b.fits === "boolean");
      if (!h.ok) {
        // Its only 409: the switch that lets a chat that ran go to another agent is off there.
        return h.problem.kind === "declined" ? no({ kind: "unavailable", why: "experimental_off", message: h.problem.message }) : h;
      }
      const { refusal, turns, tokens, budget, fits, recent, resumes } = h.value;
      if (refusal) return declined(refusal);
      if (!turns && !resumes) return unsafe("This chat has a history, but the desktop has none of it to hand over. The other agent would start without it. Start a new chat for it.");
      history = { turns, tokens, budget, fits, recent, resumes };
    } else if (chat.asked) return unsafe("This chat has run, but its history can't be read now, so this phone can't tell what the other agent would be told.");
    const waits = await waitingIn([chat]);
    // They would leave for the other agent by themselves.
    if (!waits) return unsafe("This phone can't read what waits in this chat's queue. It would go to the other agent by itself.");
    if (waits.named && !same) return unsafe(`${waits.named === 1 ? "A prompt" : `${waits.named} prompts`} in this chat's queue ${waits.named === 1 ? "names" : "name"} a mode or model of the agent it runs on now. What the other agent makes of that isn't known. Send or remove ${waits.named === 1 ? "it" : "them"} first.`);
    const said = await controls.choices({ agent: chat.agent ?? "claude", account: chat.account ?? "" });
    const own = chat.overrides ?? [];
    const now = modeView(chat.agent ?? "claude", chat.permission_mode, own.includes("permission_mode") || !!byId(l, chat.profile_id)?.mode || (!chat.profile_id && !!chat.permission_mode),
      said.ok ? said.value.modes.find((m) => m.id === chat.permission_mode)?.label : undefined);
    const lost = !to ? [] : chat.profile_id ? own.filter((k) => ["model", "permission_mode", "effort", "style", "disabled_tools"].includes(k))
      : (["model", "permission_mode", "effort"] as const).filter((k) => chat[k]);
    return { ok: true, value: { nodeId, chat, to, from: agentName(l, chat.agent ?? "claude"), into: agentName(l, into), login: same ? { from: loginName(into, chat.account ?? ""), into: loginName(into, login) } : null, ran, mode: { now, then: to ? await modes()(to) : now }, lost, waiting: waits, history } };
  }

  async function move(r: AgentMove, scope: "whole" | "recent", sure: { confirmed: true }): Promise<Outcome<Chat>> {
    if (r.nodeId !== nodeId) return { state: "refused", problem: elsewhere };
    if (sure?.confirmed !== true) return { state: "refused", problem: unsaid };
    const again = await reviewMove(r.chat.id, r.to?.id ?? null);
    if (!again.ok) return again.problem.kind === "conflict" || again.problem.kind === "not_found" ? { state: "stale" } : { state: "refused", problem: again.problem };
    // The rest of the row (times, counts) moves by itself.
    const told = ({ chat, ...rest }: AgentMove) => print({ ...rest, chat: [chat.id, chat.project, chat.agent, chat.account, chat.profile_id, chat.permission_mode, chat.model, chat.effort, chat.overrides] });
    if (told(again.value) !== told(r)) return { state: "stale" };

    // With no history #68's own call does it. `scope` is what that one doesn't have.
    const sent: ProfileResult<unknown> = r.history && r.to
      ? await ask("POST", "session/profile", (b) => b.ok === true && isObject(b.session), { session_id: r.chat.id, profile_id: r.to.id, scope })
      : await controls.chooseProfile(r.chat, r.to, { confirmed: true });
    if (!sent.ok && !maybe(sent.problem)) return { state: "refused", problem: sent.problem.kind === "conflict" ? { kind: "declined", message: sent.problem.message } : sent.problem };
    const read = await brief(r.chat.id), heard = sent.ok;
    if (!read.ok) return { state: "unsure", now: null, heard };
    const now = read.value;
    // The login too: the same agent under another one is somebody else's account.
    const to = { id: r.to?.id ?? null, agent: r.to?.agent ?? "claude", account: r.to?.account ?? "", model: r.to ? r.to.model : r.chat.model ?? "" };
    if ((now.profile_id ?? null) === to.id && now.agent === to.agent && (now.account ?? "") === to.account && (now.model ?? "") === to.model && (now.permission_mode ?? null) === r.mode.then.id) return { state: "done", now, heard };
    return !heard && now.profile_id === r.chat.profile_id && now.agent === r.chat.agent ? { state: "unsure", now, heard } : { state: "other", now, heard };
  }

  return { nodeId, choices: (agent, account) => controls.choices({ agent, account }), list, chat: brief, review: look, apply, targets, reviewMove, move };
}
