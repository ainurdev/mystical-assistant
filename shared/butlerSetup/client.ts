/**
 * Making a Butler on one desktop: a new one, or a chat that is there, and back again.
 *
 * What the desktop does at 89bc66d1, and what this file does about it:
 *  - `POST sessions {butler: true}` makes an empty chat that is a Butler. No turn starts. A desktop
 *    from before the Butler ignores the word and makes an ordinary chat. The word and the board's
 *    route came with one commit (2fc84f7e), so the route is asked first, about no chat at all:
 *    without it, or with Experimental off, nothing is sent. The new chat's own row and its board
 *    are read after that, and one that isn't a Butler is said to be an ordinary chat;
 *  - `butler/elevate` and `butler/step-down` change one flag. They start no turn, name no version
 *    and ask nothing about the chat but whether it is a helper or a Butler's task. They are let
 *    through at "run", without asking whose chat it is (BUT-F2). So this app asks by itself, and
 *    offers both only at full access, which a guest never has;
 *  - stepping down erases the Butler's pin, name and picture, and stops a Retro that is being made.
 *    Its running tasks go on without anybody hearing of them, and queued ones may still start
 *    (BUT-F9). A former Butler made one again hears from its open tasks at once. So neither is done
 *    from here while a task is open or a Retro is being made: that stays on the desktop.
 *
 * A write leaves once, for one review a person said yes to. Right before it all of the review is
 * read again, and anything that differs stops it. When its answer is lost this only reads: "done"
 * where the desktop shows it, else "unsure". What changes between that last read and the write, a
 * few milliseconds, isn't seen, since neither route takes a version.
 */
import { plainTitle, problemOf, type Chat, type DesktopClient, type ErrorBody, type Method, type NodeLink, type Problem, type Profile, type RefusalWhy } from "../node/index.ts";
import { storedButler } from "../butler/pins.ts";
import { asRoleBoard, isId, isObject, type RoleBoard, type RoleRow } from "./wire.ts";
import { newNotes, roleNotes } from "./words.ts";

export type Role = "butler" | "chat";
export type BlockWhy =
  | "other_machine"  // a copy, one whose turns run elsewhere, or another device's chat
  | "teammate"       // sent by a teammate, or a teammate's run
  | "belongs"        // to a parent chat, a Butler, a job or a set of parts
  | "agent"          // one the desktop doesn't give a Butler's instructions
  | "tasks" | "retro" | "busy" | "queue" | "automation" | "phone"
  | "unconfirmed";   // it couldn't be read for certain
export interface Block { why: BlockWhy; message: string }
export type SetupProblem =
  | Problem
  /** Trying again won't help by itself: somebody has to do something at the desktop. */
  | { kind: "unavailable"; why: "desktop" | "experimental_off"; message: string }
  /** What was reviewed isn't what is there now. Nothing was sent. */
  | { kind: "stale"; message: string }
  /** This phone doesn't do it, for these reasons. Nothing was sent. */
  | { kind: "blocked"; blocks: Block[] };
export type SetupResult<T> = { ok: true; value: T } | { ok: false; problem: SetupProblem };

/** What its turns run on, and what its tasks take over from it. */
export interface RunsOn {
  agent: string;
  profile: { id: string; name: string } | null;
  /** "" for the agent's default login. */
  account: string;
  /** Null: the desktop decides and doesn't say beforehand. */
  mode: string | null;
}
export interface NewReview {
  nodeId: string; desktop: string;
  /** The project's key there, and its name. */
  project: string; projectName: string;
  runs: RunsOn;
  /** What this phone calls the Butlers this project has. Null: this phone may not read the list. */
  others: string[] | null;
  notes: string[];
}
export interface RoleReview {
  nodeId: string; desktop: string; chatId: string;
  to: Role;
  /** What this phone calls it (shared/node/titles.ts). Whether it was renamed since is told by its own title. */
  title: string; project: string; projectName: string;
  runs: RunsOn;
  notes: string[];
}

/** An empty chat that was just made. Its id means nothing without `nodeId`. */
export interface MadeChat { nodeId: string; chatId: string; title: string; project: string; chat: Chat }
export type NewOutcome =
  /** `heard` false: the answer was lost, and this one is new there. `seen` false: the desktop said so, but its board couldn't be read. `differs`: what it runs on isn't what was reviewed. */
  | { state: "made"; made: MadeChat; heard: boolean; seen: boolean; differs: boolean }
  /** A chat was made and it is no Butler. */
  | { state: "ordinary"; made: MadeChat }
  /** Nobody knows whether one was made, or still will be. It was not sent again. */
  | { state: "unsure" };
export type RoleOutcome =
  /** `now`: as read after it. Null: it couldn't be, or not of this chat for certain. `open`: tasks that are open on its board now. */
  | { state: "done"; heard: boolean; now: Role | null; open: number; answer?: OddAnswer }
  | { state: "unsure"; now: Role | null; answer?: OddAnswer };
/** An answer that did come and doesn't settle it: an error, or one that isn't clearly about this chat. Absent where it was heard, or none came. */
export type OddAnswer = "error" | "unclear";

/** What only this phone knows of a chat. */
export interface LocalChat {
  /** Something of this chat is on its way to the desktop. */
  sending: boolean;
  /** A message, answer or file whose reply was lost. */
  unsure: boolean;
}
export interface SetupOptions {
  link: NodeLink;
  desktop: DesktopClient;
  /** This phone's id there. */
  deviceId(): Promise<string>;
  local(chatId: string): Promise<LocalChat> | LocalChat;
  /** Why nothing may be started or changed there now, such as a profile that is being changed from this phone. */
  /** `to`: what that chat would become. */
  held?(chatId?: string, to?: Role): string | null;
  /** Epoch milliseconds. */
  now?(): number;
}
export interface ButlerSetup {
  readonly nodeId: string;
  /** Only reads. */
  reviewNew(project: string): Promise<SetupResult<NewReview>>;
  /** Sends once. A review is good for one call. `askedAt`: when the request left, epoch milliseconds. */
  create(review: NewReview, sure: { confirmed: true }): Promise<SetupResult<NewOutcome & { askedAt: number }>>;
  /** Only reads. Needs full access. Without `to` it is the other role than the chat has now. */
  reviewRole(chatId: string, to?: Role): Promise<SetupResult<RoleReview>>;
  /** Sends once. A review is good for one call. */
  change(review: RoleReview, sure: { confirmed: true }): Promise<SetupResult<RoleOutcome>>;
  /** The app left the screen: every review from before is stale. A request already out is still told about. */
  suspend(): void;
  /** The pairing ended: nothing is sent and no answer counts from here on. */
  close(): void;
}

/** The agents the desktop gives a Butler's instructions to in a way they keep (agent_caps "system_prompt"). It offers no other agent to become one. */
const ABLE = new Set(["claude", "codex"]);
/** A chat somebody talks in. Others are written by a job, an automation or something newer. */
const TALKED_IN = /^(?:dashboard|telegram|bot|miniapp|browser|vscode|terminal|work)$/;
/** Statuses of a chat with nothing going on or coming. Any other word, a new one too, counts as busy. */
const QUIET = new Set(["idle", "asking"]);

/** Past every event: a chat's row without its transcript. */
const NO_EVENTS = 1_000_000_000;
/** Whether a chat's own row says that its turns run on that desktop. `node` is JSON text there, with id "" for a chat that came back. */
function hereOnly({ node, mirror, origin }: RoleRow): boolean {
  if (mirror || origin?.startsWith("mirror:")) return false;
  if (!node) return true;
  try { return (JSON.parse(node) as { id?: unknown } | null)?.id === ""; } catch { return false; }
}

const no = (problem: SetupProblem): { ok: false; problem: SetupProblem } => ({ ok: false, problem });
const bad = (message: string) => no({ kind: "invalid", message });
const stale = (message: string) => no({ kind: "stale", message });
const blocked = (...blocks: Block[]) => no({ kind: "blocked", blocks });
const lastOf = (key: string): string => key.split("/").filter(Boolean).pop() ?? key;
const nameOf = (names: Record<string, string> | undefined, key: string): string => { const n: unknown = names?.[key]; return typeof n === "string" && n ? n : lastOf(key); };

function refusal(status: number, body: unknown, write: boolean): SetupProblem {
  const b = (isObject(body) ? body : {}) as ErrorBody, message = typeof b.error === "string" && b.error ? b.error : `HTTP ${status}`;
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? ("signature" satisfies RefusalWhy), message };
  if ((status === 400 || status === 409) && /experimental/i.test(message)) return { kind: "unavailable", why: "experimental_off", message };
  if (status === 403) return { kind: "access", message };
  if (status === 404) return { kind: "not_found", message };
  if (status === 409) return { kind: "conflict", message };
  if (status >= 400 && status < 500) return { kind: "invalid", message };
  return { kind: write ? "uncertain" : "desktop", message };
}

interface NewFacts { review: NewReview; mark: string; me: string; known: ReadonlySet<string> | null }
interface RoleFacts { review: RoleReview; mark: string }
interface Kept { era: number; mark: string }

export function createButlerSetup({ link, desktop, deviceId, local, held, now = Date.now }: SetupOptions): ButlerSetup {
  const { nodeId } = desktop, news = new WeakMap<NewReview, Kept>(), roles = new WeakMap<RoleReview, Kept>();
  /** Writes on their way, by project or chat, and projects whose last try nobody knows the end of. */
  const busy = new Set<string>(), doubt = new Set<string>();
  let era = 0, closed = false;
  const ended = () => stale("This phone's pairing with that desktop ended. Nothing more was sent.");

  /** `status`: the desktop did answer. `away`: with what another machine said, which it had passed this on to. */
  async function ask(method: Method, sub: string, body?: unknown): Promise<SetupResult<unknown> & { status?: number; away?: boolean }> {
    const write = method === "POST";
    try {
      const got = await link.request({ nodeId, method, path: `/node/api/${sub}`, ...(body === undefined ? {} : { body }) });
      return got.status === 200 ? { ok: true, value: got.body } : { ...no(refusal(got.status, got.body, write)), status: got.status, away: isObject(got.body) && (!!got.body.node || got.body.offline === true) };
    } catch (e) { return no(problemOf(e, write)); }
  }
  /** Whether that desktop knows Butlers and has them switched on. It names no chat, so it reads nothing of one. */
  async function able(): Promise<SetupResult<true>> {
    const got = await ask("GET", "butler?session=");
    if (got.ok) return asRoleBoard(got.value) ? { ok: true, value: true } : no({ kind: "desktop", message: "an answer this app can't read" });
    const p = got.problem;
    if (p.kind === "not_found" && /^no such chat/i.test(p.message)) return { ok: true, value: true };
    return p.kind === "not_found" || p.kind === "access" ? no({ kind: "unavailable", why: "desktop", message: p.message }) : got;
  }
  async function boardOf(chatId: string): Promise<SetupResult<RoleBoard>> {
    const got = await ask("GET", `butler?session=${chatId}`);
    if (!got.ok) return got;
    const board = asRoleBoard(got.value);
    return board && (board.state === "none" || board.id === chatId) ? { ok: true, value: board } : no({ kind: "desktop", message: "an answer this app can't read" });
  }

  /**
   * What this very chat is there after a change. For a chat whose turns were sent elsewhere since the look, the desktop
   * changes its own row and then asks that machine, so a change can stop halfway, and its board is that machine's.
   * A board counts only under this chat's id. An empty one names no chat: then the chat's own row, read after it, has
   * to say that it is an ordinary chat of this desktop. `moved`: what came back says that it isn't, or is another's.
   */
  async function standing(chatId: string): Promise<{ role: Role | null; open: number; moved: boolean }> {
    const got = await ask("GET", `butler?session=${chatId}`), board = got.ok ? asRoleBoard(got.value) : null, none = { role: null, open: 0 };
    if (!board) return { ...none, moved: !!got.away };
    if (board.state !== "none") return board.id !== chatId || board.state === "unstarted" ? { ...none, moved: true } : { role: board.state === "butler" ? "butler" : "chat", open: board.open, moved: false };
    const page = await desktop.chat(chatId, { tail: 1, cursor: NO_EVENTS });
    if (!page.ok) return { ...none, moved: false };
    const row = page.value.session as RoleRow & { butler?: unknown };
    if (row.id !== chatId || !hereOnly(row) || storedButler(row)) return { ...none, moved: true };
    return { role: row.butler === null ? "chat" : null, open: 0, moved: false };
  }

  // ── A new one ──────────────────────────────────────────────────────────────

  async function readNew(project: string): Promise<SetupResult<NewFacts>> {
    const who = await desktop.connect();
    if (closed) return ended();
    if (!who.ok) return who;
    const { info, rights } = who.value;
    const has = await able();
    if (closed) return ended();
    if (!has.ok) return has;
    const [me, projects, profiles, list] = await Promise.all([deviceId(), desktop.projects(), desktop.controls.profiles(), rights.readChats ? desktop.chats() : null]);
    if (closed) return ended();
    if (!projects.ok) return projects;
    if (!projects.value.projects.includes(project)) return no({ kind: "not_found", message: "That project isn't there any more." });
    if (list && !list.ok) return list;
    if (list?.value.stale) return no({ kind: "desktop", message: "The desktop is still building its list of chats. Try again in a moment." });
    if (!profiles.ok) return blocked({ why: "unconfirmed", message: "The desktop's agent profiles couldn't be read, so it isn't known which agent and login this Butler would run on." });
    const { profiles: all, project_defaults, default: fallback } = profiles.value, pid = project_defaults?.[project] ?? fallback;
    const p: Profile | null | undefined = pid === null ? null : all.find((x) => x.id === pid);
    if (p === undefined) return blocked({ why: "unconfirmed", message: "The desktop doesn't say which agent profile a new chat gets in this project. Make the Butler there." });
    const runs: RunsOn = { agent: p?.agent || "claude", account: p?.account || "", mode: p?.mode || null, profile: p && { id: p.id, name: p.name } };
    if (!ABLE.has(runs.agent)) return blocked(notAble(runs.agent));
    const why = held?.();
    if (why) return blocked({ why: "phone", message: why });
    const rows = (list?.value.sessions ?? null) as RoleRow[] | null;
    const butlers = rows?.filter((r) => r.project === project && r.butler === true && !r.archived) ?? null;
    const facts = { nodeId, desktop: info.name, project, projectName: nameOf(projects.value.names, project), runs, others: butlers?.map((r) => plainTitle(r) || "Untitled") ?? null };
    return { ok: true, value: { me, known: rows && new Set(rows.map((r) => r.id)), review: { ...facts, notes: newNotes({ ...facts, level: rights.level, doubt: doubt.has(project) }) },
      mark: JSON.stringify([info.name, rights.level, facts.projectName, runs, butlers?.map((r) => r.id).sort() ?? null]) } };
  }

  const mine = (x: unknown, project: string, me: string): x is RoleRow =>
    isObject(x) && isId(x.id) && x.project === project && x.origin === `node:${me}` && !x.archived;
  const asMade = (c: RoleRow): MadeChat => ({ nodeId, chatId: c.id, title: c.title || "Butler", project: c.project, chat: c });

  async function settle(c: RoleRow, heard: boolean, runs: RunsOn): Promise<NewOutcome> {
    if (c.butler !== true) return { state: "ordinary", made: asMade(c) };
    const board = await boardOf(c.id);
    // The row just said that it is a Butler. An empty board from a machine it hasn't begun on doesn't deny that.
    if (board.ok && board.value.state !== "butler" && board.value.state !== "unstarted") return { state: "ordinary", made: asMade(c) };
    const differs = (c.agent || "claude") !== runs.agent || (c.account || "") !== runs.account || (c.profile_id || null) !== (runs.profile?.id ?? null) || (runs.mode !== null && c.permission_mode !== runs.mode);
    return { state: "made", made: asMade(c), heard, seen: board.ok, differs };
  }
  /** After a lost answer: the one Butler this phone has there that wasn't there before. Two, or a list that isn't whole, tell nothing. */
  async function find(f: NewFacts): Promise<RoleRow | null> {
    if (!f.known) return null;
    const list = await desktop.chats();
    if (!list.ok || list.value.stale) return null;
    const fresh = (list.value.sessions as unknown[]).filter((c): c is RoleRow => mine(c, f.review.project, f.me) && c.butler === true && !f.known!.has(c.id));
    return fresh.length === 1 ? fresh[0]! : null;
  }

  // ── One that is there ──────────────────────────────────────────────────────

  /** Why this chat's role isn't this phone's to change, whatever the chat is doing. Its list row alone says it, so a teammate's chat is never opened to find out. */
  function notOurs(c: RoleRow, me: string): Block[] {
    const origin = c.origin ?? null, out: Block[] = [], block = (why: BlockWhy, message: string) => { out.push({ why, message }); };
    if (c.mirror || origin?.startsWith("mirror:")) block("other_machine", "This is a copy of a chat on another machine. Change it on that machine.");
    else if (c.team || c.device || /^(team|device-run)(:|$)/.test(origin ?? "")) block("teammate", "This chat is a teammate's. It can only be read here.");
    else if (c.parent_session || c.member || origin === "helper") block("belongs", "This chat is a helper of another chat. Only a chat of its own can be a Butler.");
    else if (c.butler_of || origin === "butler") block("belongs", "This chat does a task for a Butler, which manages it.");
    else if (c.ticket_of || c.tickets || /^ticket/.test(origin ?? "")) block("belongs", "This chat is part of work split over several chats. Look after it on the desktop.");
    else if (c.job || origin === "rivendell" || origin?.startsWith("rivendell:")) block("belongs", "This chat works for a job. Look after it on the desktop.");
    else if (origin?.startsWith("node:") && origin !== `node:${me}`) block("other_machine", "Another of your devices made this chat and may be showing it. Change it on that device or on the desktop.");
    // As in #102: the bot's own chats have no origin, and "bridge" is an editor's chat gone on with. Both rows say that they are no teammate's.
    else if (!(origin === `node:${me}` || (origin !== null && TALKED_IN.test(origin)) || ((origin === null || origin === "bridge") && c.origin !== undefined && c.device === null && c.team === null)))
      block("unconfirmed", "This phone can't tell what kind of chat this is. Change it on the desktop.");
    if (c.node) out.push(ELSEWHERE);
    if (c.archived) block("belongs", "This chat is archived. Reopen it first.");
    if (c.missing) block("belongs", "The folder of this chat's project is gone. Put that right on the desktop first.");
    return out;
  }

  async function readRole(chatId: string, wanted: Role | undefined): Promise<SetupResult<RoleFacts>> {
    const who = await desktop.connect();
    if (closed) return ended();
    if (!who.ok) return who;
    const { info } = who.value;
    if (info.level !== "admin") return no({ kind: "access", message: "changing a chat's role needs full access" });
    const has = await able();
    if (closed) return ended();
    if (!has.ok) return has;
    const [me, list] = await Promise.all([deviceId(), desktop.chats()]);
    if (closed) return ended();
    if (!list.ok) return list;
    if (list.value.stale) return no({ kind: "desktop", message: "The desktop is still building its list of chats. Try again in a moment." });
    const found = (list.value.sessions as RoleRow[]).filter((r) => r.id === chatId), c = found[0];
    if (!c || found.length > 1) return blocked({ why: "unconfirmed", message: "The desktop doesn't list this chat, so it can't be told what it is or what it is doing. Change it on the desktop." });
    const theirs = notOurs(c, me);
    if (theirs.length) return blocked(...theirs);

    const [board, running, queue, autos, names, phone] = await Promise.all([
      boardOf(chatId), desktop.running(), desktop.controls.queue(c), ask("GET", "automations"), desktop.projects(), (async () => local(chatId))().catch(() => null),
    ]);
    if (closed) return ended();
    if (!board.ok) return board;
    // The list was read a moment before: since then its turns were sent to another machine.
    if (board.value.state === "unstarted") return blocked(ELSEWHERE);
    const b = board.value, is: Role = b.state === "butler" ? "butler" : "chat", to = wanted ?? (is === "butler" ? "chat" : "butler");
    if (typeof c.butler !== "boolean" || c.butler !== (is === "butler")) return no({ kind: "desktop", message: "The desktop's list and this chat's board don't agree on whether it is a Butler. Look again in a moment." });
    if (to === is) return stale(is === "butler" ? "This chat is a Butler already." : "This chat isn't a Butler any more.");

    const out: Block[] = [], block = (why: BlockWhy, message: string) => { out.push({ why, message }); };
    const unread = (what: string) => block("unconfirmed", `${what} couldn't be read, so it isn't known what this change would touch.`);
    const runs: RunsOn = { agent: c.agent || "claude", account: c.account || "", mode: c.permission_mode ?? null, profile: c.profile_id ? { id: c.profile_id, name: "" } : null };
    if (to === "butler" && !ABLE.has(runs.agent)) out.push(notAble(runs.agent));
    if (b.state !== "none" && b.open) block("tasks", to === "chat"
      ? `${b.open === 1 ? "1 task is" : `${b.open} tasks are`} still open on its board. Nobody would hear from ${b.open === 1 ? "it" : "them"} any more, and a queued one could still start. Finish or cancel ${b.open === 1 ? "it" : "them"} first, or do this on the desktop.`
      : `Its old board has ${b.open === 1 ? "an open task" : `${b.open} open tasks`}. As a Butler again it would start to act on ${b.open === 1 ? "it" : "them"}. Do this on the desktop.`);
    if (b.state !== "none" && b.retro === "building") block("retro", "Its Retro is being made, and this would cut it short. Wait until it is ready.");
    if (c.goal && c.goal.state !== "complete") block("busy", "This chat has a goal that isn't reached yet, so it goes on by itself. Clear it on the desktop first.");

    if (!running.ok || !Array.isArray(running.value.awaiting)) unread("What the desktop is busy with");
    else {
      const { jobs, awaiting, status } = running.value, own = status[chatId];
      if (own?.state === "awaiting" || awaiting.some((a) => a.session_id === chatId)) block("busy", "The agent waits for your answer in this chat. Answer it first.");
      else if (own?.state === "live") block("busy", "This chat is open in an editor or a terminal. Close it there first.");
      else if ((own && !QUIET.has(own.state)) || jobs.some((j) => j.session_id === chatId) || (b.state !== "none" && b.busy)) block("busy", "The agent is working in this chat, or goes on by itself soon. The turn it is in would keep its old role. Wait until it is done.");
    }
    if (!queue.ok) unread("This chat's queue");
    else {
      const n = queue.value.items.filter((it) => it.status === "queued" || it.status === "running").length;
      if (n) block("queue", `${n === 1 ? "1 message waits" : `${n} messages wait`} in this chat's queue and would be answered in its new role. Send or remove ${n === 1 ? "it" : "them"} first.`);
    }
    const rows = autos.ok && isObject(autos.value) && Array.isArray(autos.value.automations) ? autos.value.automations : null;
    if (!rows || !rows.every(isObject)) unread("The desktop's automations");
    else if (rows.some((a) => a.session_id === chatId && (a.enabled || a.running))) block("automation", "An automation writes in this chat. Its prompts would be answered in the new role. Turn it off first.");
    const why = held?.(chatId, to);
    if (why) block("phone", why);
    if (!phone) block("phone", "This phone couldn't read what it keeps for this chat.");
    else if (phone.sending) block("phone", "This phone is still sending something to this chat.");
    else if (phone.unsure) block("phone", "A message or file from this phone may or may not have arrived in this chat. Settle that first.");
    if (out.length) return blocked(...out);

    const finished = b.state === "none" ? 0 : b.tasks, pin = b.state === "butler" ? { pinned: b.pinned, name: b.name } : { pinned: false, name: "" };
    const facts = { nodeId, desktop: info.name, chatId, to, title: plainTitle(c) || "Untitled", project: c.project, projectName: nameOf(names.ok ? names.value.names : {}, c.project), runs };
    return { ok: true, value: { review: { ...facts, notes: roleNotes({ ...facts, finished, ...pin, retroReady: b.state !== "none" && b.retro === "ready" }) },
      // `asked`: a turn that came and went since then is news too.
      mark: JSON.stringify([info.name, to, c.title || "Untitled", c.project, c.origin ?? null, runs, finished, pin, b.state !== "none" && b.retro, c.asked ?? null]) } };
  }

  /** What both writes share: one yes, one review, one at a time, and everything read again. */
  async function once<R extends NewReview | RoleReview, F extends { mark: string }, O>(kept: WeakMap<R, Kept>, review: R, key: string, sure: { confirmed: true }, again: () => Promise<SetupResult<F>>, write: (f: F) => Promise<SetupResult<O>>): Promise<SetupResult<O>> {
    if (sure?.confirmed !== true) return bad("this changes the desktop, so it needs a person's yes");
    if (closed) return ended();
    const was = kept.get(review);
    if (!was) return stale("This was answered already. Look again first.");
    kept.delete(review);                                     // before anything waits: a second tap finds nothing
    if (was.era !== era) return stale("The app was away since you looked. Look again first.");
    if (busy.has(key)) return no({ kind: "conflict", message: "Another change like this is on its way." });
    busy.add(key);
    try {
      const got = await again();
      if (closed) return ended();
      if (!got.ok) return got;
      if (was.era !== era) return stale("The app was away before this was sent. Nothing was sent. Look again first.");
      if (got.value.mark !== was.mark) return stale("Something changed since you looked. Nothing was sent. Look again first.");
      return await write(got.value);
    } finally { busy.delete(key); }
  }
  /** A review from before the app was away is stale from the start. */
  async function keep<R extends NewReview | RoleReview>(kept: WeakMap<R, Kept>, read: () => Promise<SetupResult<{ review: R; mark: string }>>): Promise<SetupResult<R>> {
    if (closed) return ended();
    const from = era, got = await read();
    if (closed) return ended();
    if (!got.ok) return got;
    if (from !== era) return stale("The app was away while this was read. Look again.");
    kept.set(got.value.review, { era, mark: got.value.mark });
    return { ok: true, value: got.value.review };
  }

  return {
    nodeId,
    reviewNew: (project) => keep(news, () => readNew(project)),
    create: (review, sure) => once(news, review, `new ${review.project}`, sure, () => readNew(review.project), async (f) => {
      const askedAt = now(), { project, runs } = review;
      const sent = await ask("POST", "sessions", { project, butler: true });
      if (closed) return ended();
      if (!sent.ok && sent.problem.kind !== "uncertain") return sent;
      const row = sent.ok && isObject(sent.value) ? sent.value.session : null, given = mine(row, project, f.me) ? row : null;
      const c = given ?? await find(f);
      if (closed) return ended();
      if (!c) { doubt.add(project); return { ok: true, value: { state: "unsure", askedAt } }; }
      const outcome = await settle(c, !!given, runs);
      if (closed) return ended();
      doubt.delete(project);
      return { ok: true, value: { ...outcome, askedAt } };
    }),
    async reviewRole(chatId, to) { return isId(chatId) ? keep(roles, () => readRole(chatId, to)) : bad("not a chat id"); },
    change: (review, sure) => once(roles, review, `role ${review.chatId}`, sure, () => readRole(review.chatId, review.to), async () => {
      const { chatId, to } = review;
      const sent = await ask("POST", to === "butler" ? "butler/elevate" : "butler/step-down", { session_id: chatId });
      if (closed) return ended();
      const refused = !sent.ok && sent.problem.kind !== "uncertain";
      // Never sent, or turned away at the door: nothing there was touched.
      if (refused && !sent.away && !["invalid", "conflict", "not_found"].includes(sent.problem.kind)) return sent;
      const said = sent.ok ? (to === "butler" ? asRoleBoard(sent.value) : isObject(sent.value) && sent.value.ok === true ? { state: "none" as const } : null) : null;
      const heard = !!said && (to === "chat" || (said.state === "butler" && said.id === chatId));
      const { role, open, moved } = await standing(chatId);
      if (closed) return ended();
      // In this app's words: the chat was fit a moment ago, so what the desktop minds is news.
      if (refused && !sent.away && role && role !== to) return sent.problem.kind === "invalid" || sent.problem.kind === "conflict" ? no({ kind: sent.problem.kind, message: "That desktop doesn't take this change for this chat. Nothing was changed." }) : sent;
      const answer = heard || (!sent.ok && sent.status === undefined) ? {} : { answer: sent.ok ? "unclear" as const : "error" as const };
      return { ok: true, value: (heard && !moved) || role === to ? { state: "done", heard, now: role, open, ...answer } : { state: "unsure", now: role, ...(heard ? { answer: "unclear" as const } : answer) } };
    }),
    suspend() { era++; },
    close() { closed = true; era++; },
  };
}

const ELSEWHERE: Block = { why: "other_machine", message: "This chat's turns run on another machine, so its role is kept in two places. Change it on the desktop." };
const notAble = (agent: string): Block => ({ why: "agent", message: `It would run on ${agent}, which can't keep a Butler's instructions. Pick a Claude or Codex profile first.` });
