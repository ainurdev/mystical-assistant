/**
 * The Git level of one chat, or of one project, on one desktop: whether agents may commit and push there. Only read.
 *
 * The nearest pick wins: the chat's, else its project's, else the desktop's, else "ask" (bridge/gitlevel.py resolve).
 * So a chat's own level also beats a desktop set to "off". The desktop's own level is shared/settings' (#79).
 *
 * Why nothing is changed from here. A yes on this phone is for one chat or one project. At 89bc66d1 no write, and no
 * taking away, can be held to that (contract/gitLevels/real_answers.py shows each of these on the real handlers):
 *  - a chat's: the desktop saves it, and only then looks whether the chat is a Butler. If it is, the level goes over what
 *    was set for each of its tasks, and taking it away takes theirs away (butler.py sync_levels). The route takes no
 *    version and no condition, and no kind of chat is sure never to be a Butler: a retried task's old chat may become one,
 *    and a helper too while it is set to run on another machine;
 *  - a project's: on this desktop it is only followed, and a chat's or task's own level stays. But each turn on another
 *    machine takes the level that holds here along, and that machine does the above with it, by what the chat is THERE and
 *    THEN, which can be days later. The desktop's list leaves out archived and old chats, so who that reaches can't be told.
 * Reading a chat's role first, or once more afterwards, narrows this and doesn't end it. So this file has no way to send
 * anything but a GET. A desktop whose route took "only this chat, and only while it is no Butler", and that didn't send a
 * level on as a chat's own pick, could be written to from here.
 *
 * What the desktop does that decides what is shown:
 *  - reading takes full access (`admin`), which only one of the owner's own devices can have;
 *  - it answers 200 for a chat or project that isn't there. So the chat's row or the project list is read first;
 *  - for a chat another machine holds, the desktop's own page asks that machine. A device's request isn't passed on: it
 *    would get this desktop's level for it, which holds for nothing. So that level is "unknown";
 *  - a file of levels it can't read looks like one with no levels in it.
 */
import { problemOf, type ErrorBody, type NodeLink, type Problem, type Projects, type RefusalWhy } from "../node/index.ts";
import { GIT_LEVELS, type GitLevel } from "./wire.ts";
import { WHY } from "./words.ts";

export type GitTarget = { scope: "chat"; chatId: string } | { scope: "project"; /** Its key on that desktop, "/shop". */ key: string };
export type GitFrom = "chat" | "project" | "machine" | "default";
export interface GitPicks { chat: GitLevel | null; project: GitLevel | null; machine: GitLevel | null; usual: GitLevel }
export interface InForce { level: GitLevel; from: GitFrom }

interface About { nodeId: string; desktop: string; target: GitTarget; name: string }
export interface GitKnown extends About {
  state: "known";
  /** The key of the project this is, or that the chat is in. */
  project: string | null;
  picks: GitPicks;
  now: InForce;
  /** The chat's agent. Null for a project, or when the desktop didn't say. */
  agent: string | null;
  /** The chat's turns run on another machine. */
  elsewhere: boolean;
  /** The chat is a Butler's task. */
  task: boolean;
  /** Why it is only shown here, and where it can be changed. */
  locked: string;
}
/** Nobody here can say what holds. Never a level in its place. */
export interface GitUnknown extends About { state: "unknown"; why: string }
export type GitSeen = GitKnown | GitUnknown;

export type GitLevelProblem =
  | Problem
  /** That desktop doesn't have this, or this app doesn't know what it means there. */
  | { kind: "unavailable"; message: string }
  /** Not from this phone. Nothing was asked or sent. */
  | { kind: "held"; message: string }
  /** It changed while it was read. */
  | { kind: "changed"; message: string };
export type GitLevelResult<T> = { ok: true; value: T } | { ok: false; problem: GitLevelProblem };

export interface GitLevelClient {
  readonly nodeId: string;
  see(target: GitTarget): Promise<GitLevelResult<GitSeen>>;
  /** Always "held", whatever it is given, and nothing is asked: see the top of this file. For a handler from when this could change a level. */
  review(target: GitTarget, to: GitLevel | null): Promise<{ ok: false; problem: GitLevelProblem }>;
  confirm(...old: unknown[]): Promise<{ ok: false; problem: GitLevelProblem }>;
  /** The pairing ended: no answer counts from here on. */
  close(): void;
}

type Obj = Record<string, unknown>;
const isObject = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const isId = (x: unknown): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(x);
const isLevel = (x: unknown): x is GitLevel => GIT_LEVELS.includes(x as GitLevel);
const no = (problem: GitLevelProblem): { ok: false; problem: GitLevelProblem } => ({ ok: false, problem });
const ok = <T>(value: T): { ok: true; value: T } => ({ ok: true, value });
/** The desktop's words go on one line of this phone's screen, and not without end. */
const said = (x: unknown): string => (typeof x === "string" ? [...x.replace(/\s+/g, " ").trim()].slice(0, 120).join("") : "");
const lastOf = (key: string): string => key.split("/").filter(Boolean).pop() ?? key;

export const inForce = (p: GitPicks): InForce =>
  p.chat ? { level: p.chat, from: "chat" } : p.project ? { level: p.project, from: "project" } : p.machine ? { level: p.machine, from: "machine" } : { level: p.usual, from: "default" };
/** Checked before each command. For any other agent only Git's own hooks hold, and those know "off" alone. */
export const isChecked = (agent: string | null): boolean => agent === "claude" || agent === "codex";
/** Null: an answer this app can't read, such as one with a level or an order of scopes it doesn't know. */
function readPicks(b: Obj): { picks: GitPicks; project: string | null } | null {
  const pick = (k: string) => b[k] === null || isLevel(b[k]), { levels, project_key: key } = b;
  if (!Array.isArray(levels) || levels.length !== GIT_LEVELS.length || !GIT_LEVELS.every((l, i) => levels[i] === l)) return null;
  if (!pick("chat") || !pick("project") || !pick("machine") || !isLevel(b.default) || !(key === null || typeof key === "string")) return null;
  const picks: GitPicks = { chat: b.chat as GitLevel | null, project: b.project as GitLevel | null, machine: b.machine as GitLevel | null, usual: b.default }, now = inForce(picks);
  return b.level === now.level && b.source === now.from ? { picks, project: key } : null;
}

/** Chat origins this desktop version writes, without a teammate's (`team:`, `device-run:`) and a copy's (`mirror:`). */
const ORDINARY = /^(?:dashboard|telegram|bot|miniapp|browser|vscode|terminal|automation|butler|helper|work|ticket|ticket-merge|preview-queue|rivendell|(?:rivendell|node|api):.+)$/;
/** Whose chat a row is. A row that doesn't say so plainly is nobody's to show. */
function placeOf(r: Obj): "ours" | keyof Pick<typeof WHY, "copy" | "teammate" | "unplaced"> {
  const origin = r.origin;
  if (r.mirror || (typeof origin === "string" && origin.startsWith("mirror:"))) return "copy";
  if (r.device || r.team || (typeof origin === "string" && /^(?:team|device-run):/.test(origin))) return "teammate";
  if (typeof origin === "string" && ORDINARY.test(origin)) return "ours";
  // An adopted editor chat, and the Telegram bot's own. Neither is believed unless the row denies the rest.
  return (origin === "bridge" || origin === null) && r.device === null && r.team === null ? "ours" : "unplaced";
}

function refusal(status: number, body: unknown): GitLevelProblem {
  const b = (isObject(body) ? body : {}) as ErrorBody, message = said(b.error) || `HTTP ${status}`;
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? ("signature" satisfies RefusalWhy), message };
  if (status === 403) return { kind: "access", message };
  if (status === 404) return { kind: "not_found", message };
  if (status === 409) return { kind: "conflict", message };
  if (status >= 400 && status < 500) return { kind: "invalid", message };
  return { kind: "desktop", message };
}

export function createGitLevelClient(link: NodeLink, nodeId: string, deviceId: () => Promise<string>): GitLevelClient {
  let closed = false;
  const ended = () => no({ kind: "not_paired", message: "this phone isn't paired with that desktop any more" });

  /** The only way out of this file, and it only reads. */
  async function get<T>(path: string, read: (b: Obj) => T | null): Promise<GitLevelResult<T>> {
    if (closed) return ended();
    let got;
    try {
      got = await link.request({ nodeId, method: "GET", path });
    } catch (e) {
      return no(problemOf(e, false));
    }
    if (closed) return ended();
    if (got.status !== 200) return no(refusal(got.status, got.body));
    const value = isObject(got.body) ? read(got.body) : null;
    return value === null ? no({ kind: "desktop", message: "an answer this app can't read" }) : ok(value);
  }

  async function see(target: GitTarget): Promise<GitLevelResult<GitSeen>> {
    if (target.scope === "chat" ? !isId(target.chatId) : !target.key || target.key.length > 512) return no({ kind: "invalid", message: "not a chat or a project" });
    const who = await get("/node/info", (b) => (typeof b.id === "string" && typeof b.name === "string" && typeof b.level === "string" ? { id: b.id, name: said(b.name), level: b.level } : null));
    if (!who.ok) return who;
    if (who.value.id !== nodeId) return no({ kind: "wrong_machine", message: "another desktop answered" });
    // Paired is not enough. `admin` is for the owner's own devices only (node_trust.py), and the desktop checks both.
    if (who.value.level !== "admin") return no({ kind: "access", message: `this phone's access there is "${who.value.level}"` });
    const about: About = { nodeId, desktop: who.value.name, target, name: "" };
    const unknown = (name: string, why: string) => ok<GitSeen>({ ...about, name, state: "unknown", why });

    let name: string, project: string | null, agent: string | null = null, elsewhere = false, task = false, locked: string = WHY.project, query: string;
    if (target.scope === "chat") {
      const got = await get(`/node/api/session/brief?session=${target.chatId}`, (b) => (isObject(b.session) ? b.session : null));
      if (!got.ok) return got;
      const r = got.value, place = placeOf(r);
      if (r.id !== target.chatId) return no({ kind: "desktop", message: "it answered with another chat" });
      // Its title is a teammate's words, or can't be placed: it isn't shown.
      if (place !== "ours") return unknown(place === "copy" ? said(r.title) || "Untitled" : place === "teammate" ? "A teammate's chat" : "A chat this phone can't place", WHY[place]);
      // Without these it can't be told whether this is a Butler, or where its turns run.
      if (typeof r.butler !== "boolean" || typeof r.node !== "string") return unknown(said(r.title) || "Untitled", WHY.unplaced);
      name = said(r.title) || "Untitled"; project = typeof r.project === "string" && r.project ? r.project : null; agent = typeof r.agent === "string" && r.agent ? r.agent : null;
      elsewhere = r.node !== ""; task = r.origin === "butler" || !!r.butler_of;
      const by = typeof r.origin === "string" && r.origin.startsWith("node:") ? r.origin.slice("node:".length) : null;
      locked = r.butler ? WHY.butler : by !== null && by !== await deviceId().catch(() => null) ? WHY.device : elsewhere ? WHY.elsewhere : task ? WHY.task : WHY.chat;
      query = `session=${target.chatId}`;
    } else {
      if (target.key.startsWith("@")) return unknown(lastOf(target.key), WHY.remoteProject);
      const got = await get("/node/api/projects", (b) => (Array.isArray(b.projects) ? { projects: b.projects as Projects["projects"], names: isObject(b.names) ? b.names : {} } : null));
      if (!got.ok) return got;
      if (!got.value.projects.includes(target.key)) return no({ kind: "not_found", message: "that project isn't there" });
      name = (Object.hasOwn(got.value.names, target.key) && said(got.value.names[target.key])) || lastOf(target.key); project = target.key;
      query = `project=${encodeURIComponent(target.key)}`;
    }
    const git = await get(`/node/api/git-level?${query}`, readPicks);
    if (!git.ok) return git.problem.kind === "not_found" ? no({ kind: "unavailable", message: "this desktop has no Git levels" }) : git;
    // It works the project out for itself. Another one means that the chat moved between the two reads.
    if (git.value.project !== project || (target.scope === "project" && git.value.picks.chat !== null)) return no({ kind: "changed", message: "The chat or project changed while it was read. Look again." });
    const { picks } = git.value;
    return ok<GitSeen>({ ...about, name, state: "known", project, picks, now: inForce(picks), agent, elsewhere, task, locked });
  }

  const held = async () => no({ kind: "held", message: WHY.never });
  return { nodeId, see, review: held, confirm: held, close() { closed = true; } };
}
