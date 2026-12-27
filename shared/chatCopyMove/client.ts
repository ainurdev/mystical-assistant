/**
 * Copying one desktop's chat, and moving one to another project of that same desktop.
 *
 * Three things are easily taken for one another. What the desktop does at 89bc66d1, and what this file does about it:
 *
 *  COPY, `sessions/<id>/duplicate` (store.py duplicate). A new chat with the turns and events of the old one, which stays
 *  as it is. No turn starts. The copy has no agent history of its own yet, only a pointer to the original's (`fork_from`):
 *  its first turn resumes the original's transcript as that is by then, and forks off. So:
 *   - a chat that has no Claude session of its own (a copy nobody wrote in yet) would give a copy that shows everything and
 *     remembers nothing. The desktop makes it all the same; this app doesn't;
 *   - a turn that runs is copied as running, and nothing ever ends that row but a restart. The route doesn't look. Once
 *     somebody has written in such a copy it has a session of its own, and a restart then goes on with that turn by itself
 *     (recovery.py): so a copy like that is for archiving, and no way into it is offered;
 *   - goal, queue, waits and compaction aren't copied, nor are the chat's OWN LIMITS: its switched-off tools
 *     (`disabled_tools`), its deny patterns, rules and holds (`chat_config`) and its Git level. Nothing says so there, and
 *     the copy keeps the permission mode, so it can do what the original may not. A review can't make up for that, and
 *     setting them afterwards would be a second write that can fail. So a chat with such limits isn't copied from here.
 *     Only whether there are any is kept: their words can hold a command or a key (mobile/src/data/quiet.ts).
 *
 *  MOVE TO PROJECT, `sessions/<id>/move` (store.py relocate, with a project). The dashboard offers it only for a chat whose
 *  project folder is gone. The route doesn't check that, but it does refuse a running turn and a folder that is no project.
 *  It changes the chat's project and folder, and replaces the old folder's path in every stored prompt and event, as plain
 *  text. No file moves. The agent's own transcript isn't touched, and nothing puts the old paths back. It starts, sends and
 *  releases nothing. The chat's own limits stay, and the new project's take the place of the old one's.
 *  This phone's folder guard (#70) learns the new folder only when the desktop said yes and nothing unsent was written for
 *  the old one. In every other case it keeps the old folder, so the next message is held until a person agrees to the new.
 *
 *  RELOCATE, `sessions/<id>/relocate`: the same for another worktree. It asks nothing: it rewrites a chat in the middle of a
 *  turn, and when the worktree is gone it takes the project's own folder and says ok. No read from here can stand in front
 *  of either, so this app never sends it, and says how to do it on the desktop.
 *
 * What holds a chat back from a move is what holds it back from being archived: anything that would go on by itself. #87
 * reads all of that, so it is asked (`manager`), and only its reasons are used.
 *
 * A change leaves once, for one confirmed review that was read again right before. A lost answer is looked up, never sent
 * again. What this holds in memory goes with `close`; nothing is stored or logged.
 */
import { problemOf, type DesktopClient, type ErrorBody, type NodeLink, type RefusalWhy } from "../node/index.ts";
import { screenName } from "../chatManagement/index.ts";
import { sameName } from "./words.ts";
import type { BlockWhy, ChatManager, LocalChat, ManagedRow, ManageProblem, ManageResult } from "../chatManagement/index.ts";
import type { ProjectsClient } from "../projects/index.ts";

export type CopyMoveAction = { do: "copy" } | { do: "move"; /** A project's key on that desktop. */ to: string };
export type CopyMoveProblem =
  | Exclude<ManageProblem, { kind: "blocked" }>
  /** The chat stays as it is. Nothing was sent. */
  | { kind: "held"; reasons: string[] };
export type CopyMoveResult<T> = { ok: true; value: T } | { ok: false; problem: CopyMoveProblem };

/** Where a chat works, on the one desktop this is about. */
export interface Place { project: string; projectName: string; /** "" when that desktop didn't say. */ folder: string }
/** `title` is only to compare with; a screen shows `name` (chatManagement ManagedChat). */
export interface PlacedOne extends Place { nodeId: string; chatId: string; title: string; name: string; job: boolean; /** As in chatManagement. */ continued?: "share" | "times"; held?: boolean }
export interface Looked {
  desktop: string; chat: PlacedOne;
  /** This phone has the access for it. */
  canChange: boolean;
  /** Its project folder is gone there. */
  missing: boolean;
  /** A teammate's: to look at only, at every level. Nothing here is offered for it. */
  readOnly: string | null;
  /** Why not, or null when a review can be asked for. */
  noCopy: string | null; noMove: string | null;
}
/** What a person has to see before the yes. */
export interface CopyMoveReview {
  desktop: string; chat: PlacedOne; action: CopyMoveAction;
  /** Copy: the new chat's name. Move: its name, unchanged. */
  title: string;
  to: Place;
  /** What happens, and what to know. */
  notes: string[];
}
export type CopyMoveOutcome =
  /** `wrong`: not one to write in. "turn": one began at that very moment, and the copy has it as running. "limits": the original got a limit of its own by then. "unread": neither could be looked at. */
  | { state: "copied"; chat: PlacedOne; wrong: null | "turn" | "limits" | "unread" }
  /** `read`: the answer was lost, and the chat is there. `asReviewed` false: it went somewhere else. `ready`: this phone's folder guard knows the new folder. False: it holds every message until a person agrees to it. */
  | { state: "moved"; chat: PlacedOne; read: boolean; asReviewed: boolean; ready: boolean }
  /** Nobody knows. It was not sent again. `seen`: for a copy, a new chat of that name; for a move, the chat as it is now. */
  | { state: "unsure"; seen: PlacedOne | null };

export interface ChatMover {
  readonly nodeId: string;
  /** Needs work. */
  look(chatId: string): Promise<ManageResult<Looked>>;
  /** The projects a chat can move to. */
  targets(chatId: string): Promise<ManageResult<Place[]>>;
  /** Only reads. Needs admin. */
  review(chatId: string, action: CopyMoveAction): Promise<CopyMoveResult<CopyMoveReview>>;
  /** Sends once, for one review that a person said yes to. A review is good for one call. */
  confirm(review: CopyMoveReview, sure: { confirmed: true }): Promise<CopyMoveResult<CopyMoveOutcome>>;
  /** The app left the screen: every review from before is stale. */
  suspend(): void;
  /** The pairing ended: nothing is sent and no answer counts from here on. */
  close(): void;
}
export interface MoverOptions {
  link: NodeLink; desktop: DesktopClient; projects: Pick<ProjectsClient, "projects">;
  /** #87's for the same desktop, asked for anew each time. Only its review is used. */
  manager(): Pick<ChatManager, "review">;
  deviceId(): Promise<string>;
  local(chatId: string): Promise<HeldHere> | HeldHere;
  /** #70's folder guard for this desktop. Left out: no chat is moved. */
  guard?: FolderGuard;
}
/** What this phone holds for a chat. */
export interface HeldHere extends LocalChat {
  /** Unsent words, and how many files wait beside them. */
  words: boolean; files: number;
  /** A change of its agent, login or mode is under way, or waits for a person's yes (#74): nothing may be sent to it. */
  blocked: boolean;
}
export interface FolderGuard {
  /** The folder this phone last agreed to for this chat, or null. */
  known(chatId: string): Promise<string | null>;
  /** The person agreed to this folder. False when the chat isn't there. */
  accept(chatId: string, folder: string): Promise<boolean>;
  /** Looks where the chat is now and agrees to nothing. */
  look(chatId: string): Promise<void>;
}

type Obj = Record<string, unknown>;
/** The chat's stored row, and its row in the list. */
type Row = ManagedRow & { cwd?: string | null; work_cwd?: string | null; claude_session_id?: string | null };
const isObject = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const isId = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(s);
const no = <P>(problem: P): { ok: false; problem: P } => ({ ok: false, problem });
const stale = (message: string) => no({ kind: "stale" as const, message });
const bad = (message: string) => no({ kind: "invalid" as const, message });
const held = (reasons: string[]) => no({ kind: "held" as const, reasons });
const lastOf = (key: string): string => key.split("/").filter(Boolean).pop() ?? key;
/** As store.py duplicate names it. */
export const copyTitle = (title: string | null): string => `${[...(title || "session")].slice(0, 52).join("")} (copy)`;

/** States of a chat in which none of its turns runs. A new word counts as running. */
const OVER = new Set(["idle", "asking", "waiting", "parked", "credits"]);
const PAUSED = new Set(["waiting", "parked", "credits"]);

/**
 * A chat a teammate sent ("team:…") or a run of theirs on this desktop ("device-run:…"). It is read only for everybody, an admin
 * too, until somebody adopts it there. A copy or a move would be a way around that, and `relocate` doesn't even ask (real_answers.py).
 * Asked here of each row by itself, and not of `readOnly` in shared/node, whose answer is about this phone's access.
 */
const theirs = (...rows: (Pick<Row, "origin"> | null | undefined)[]): string | null => {
  const from = rows.map((r) => r?.origin ?? "");
  // Only what was sent can be continued there. A run of theirs can't.
  return from.some((o) => o.startsWith("device-run:")) ? "This is a run a teammate asked of that desktop. It is read only for everybody."
    : from.some((o) => o.startsWith("team:")) ? "A teammate sent this chat, and it is read only. To go on with it, continue it on the desktop first. That makes a chat of your own." : null;
};

const CHANGING = "This chat's agent, login or mode is being changed from this phone, or waits for your yes. Settle that beside its message field first.";
/** #87's reasons, for a move. Its own words are about archiving. */
const HOLDS: Record<BlockWhy, string> = {
  other_machine: "This chat, or its work, belongs to another machine, device or person. Move it there.",
  belongs: "This chat belongs to a Butler, a job, split work or another chat. Look after it on the desktop.",
  busy: "Something in this chat still runs, waits or has a goal to reach, and would go on in the new project. Finish or stop it first.",
  queue: "Messages wait in this chat's queue and would run in the new project. Remove them first.",
  dependent: "Another chat waits for this one, or was started from it and still works. Let that finish first.",
  automation: "An automation runs in this chat and would go on in the new project. Turn it off first.",
  phone: "This phone is still sending something to this chat, or doesn't know whether it arrived. Settle that first.",
  held: CHANGING,
  unconfirmed: "It couldn't be checked for certain that nothing in this chat goes on by itself. Look again later, or move it on the desktop.",
};

type Parsed = Obj | null | undefined;
/** JSON in a column. Null: empty. Undefined: not there, or not readable. */
const column = (row: Obj, key: string): Parsed | unknown[] => {
  if (!(key in row)) return undefined;
  const v = row[key];
  if (v === null || v === "") return null;
  try { const x: unknown = typeof v === "string" ? JSON.parse(v) : v; return isObject(x) || Array.isArray(x) ? x : undefined; } catch { return undefined; }
};
/** Its keys that limit nothing: how full the context was, and folders on other machines it was allowed. */
const NO_LIMIT = new Set(["_pack_top", "_pack_again", "_nodes_at", "_nodes_ok"]);
/** Whether a chat's own settings hold anything that keeps it from something. What isn't known here counts as that. */
function limits(config: Obj): boolean {
  return Object.entries(config).some(([k, v]) => {
    if (NO_LIMIT.has(k)) return false;
    if (k === "held") return v !== false;          // its agents' messages wait for a person
    if (!isObject(v)) return true;
    // A tool or a rule by name. A tool that is on, or a rule that is off, only makes the chat freer than its copy.
    if (k === "_policy") return Object.entries(v).some(([name, on]) => (name === "_patterns" ? !Array.isArray(on) || on.length > 0 : on !== true));
    if (k === "_rules") return Object.values(v).some((x) => !isObject(x) || x.on !== false);
    return true;
  });
}
const GIT = ["off", "ask", "commit", "push"];
/** `git-level`: the chat's own pick, and what holds without it. */
interface GitLevel { own: string | null; without: string }

const COPY_THERE = "To copy it, right-click it on the desktop and choose “Duplicate session”. Then set the same limits in the copy, before anything is written in it: “Tools & MCP…” in the same menu, the Git level beside the message field, and Settings, Agent Tools for the rest.";

function refusal(status: number, body: unknown): CopyMoveProblem {
  const b = (isObject(body) ? body : {}) as ErrorBody;
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? ("signature" satisfies RefusalWhy), message: "refused" };
  if (status === 403) return { kind: "access", message: "copying and moving chats needs full access" };
  if (status === 404) return { kind: "not_found", message: "that chat isn't there" };
  // In this app's words: a desktop's own can name what isn't for this page.
  if (status === 409) return { kind: "conflict", message: "The desktop refused it: a turn may have just started, or this kind of chat can't do that. Nothing was changed." };
  if (status >= 400 && status < 500) return { kind: "stale", message: "The desktop doesn't take that project any more. Nothing was changed. Look again first." };
  return { kind: "uncertain", message: `HTTP ${status}` };
}

interface Facts { review: CopyMoveReview; mark: string; /** Every chat listed before the request. */ known: ReadonlySet<string> }
interface Seen { name: string; level: string; row: Row; listed: Row | null; list: Row[]; turn: string; running: boolean; names: Record<string, string> }

export function createChatMover({ link, desktop, projects, manager, deviceId, local, guard }: MoverOptions): ChatMover {
  const { nodeId } = desktop;
  const kept = new WeakMap<CopyMoveReview, { era: number; mark: string }>(), sending = new Set<string>();
  let era = 0, closed = false;
  const ended = () => stale("This phone's pairing with that desktop ended. Nothing more was sent.");
  const placed = (r: Row, names: Record<string, string> = {}, listed: Row | null = null): PlacedOne => ({ nodeId, chatId: r.id, title: r.title || "Untitled", ...screenName(r, listed), project: r.project, projectName: names[r.project] || lastOf(r.project), folder: r.cwd || "" });

  /** The chat as that desktop has it now: its stored row, and its row in the list, which alone says whether its folder is gone. */
  async function see(chatId: string): Promise<ManageResult<Seen>> {
    if (closed) return ended();
    if (!isId(chatId)) return bad("not a chat id");
    const who = await desktop.connect();
    if (!who.ok) return who;
    const [page, list, named] = await Promise.all([desktop.chat(chatId, { tail: 1 }), desktop.chats(), desktop.projects()]);
    if (closed) return ended();
    if (!page.ok) return page;
    if (!list.ok) return list;
    const row = page.value.session as Row, rows = list.value.stale ? [] : (list.value.sessions as Row[]), last = page.value.turns.at(-1);
    if (row.id !== chatId) return no({ kind: "desktop", message: "it answered with another chat" });
    return { ok: true, value: { name: who.value.info.name, level: who.value.info.level, row, list: rows, listed: rows.find((r) => r.id === chatId) ?? null,
      turn: last ? `${last.id} ${last.status}` : "", running: page.value.turns.some((t) => t.status === "running"), names: named.ok ? named.value.names ?? {} : {} } };
  }

  /** Whose it is, for a copy. A move asks #87. */
  async function notOurs({ row, listed }: Seen): Promise<string | null> {
    const origin = row.origin ?? "";
    if (row.mirror || listed?.mirror || origin.startsWith("mirror:")) return "This is a copy of a chat on another machine. Copy it on that machine.";
    if (listed?.node) return "This chat's turns run on another machine. Copy it on the desktop.";
    if (origin.startsWith("node:") && origin !== `node:${await deviceId()}`) return "Another of your devices started this chat. Copy it on that device or on the desktop.";
    if (row.parent_session || row.butler || listed?.butler || origin === "butler" || listed?.butler_of || listed?.ticket_of || listed?.tickets || row.job || listed?.job) {
      return "This chat belongs to a Butler, a job, split work or another chat, and a copy wouldn't. Copy it on the desktop if you want that.";
    }
    return null;
  }
  async function noCopy(s: Seen): Promise<string | null> {
    const other = theirs(s.row, s.listed);
    if (other) return other;
    if (!s.listed) return UNLISTED;
    const whose = await notOurs(s);
    if (whose) return whose;
    if (s.listed.agent !== "claude") return s.listed.agent ? "Only a chat that runs on Claude can be copied. Another agent's copy would start with no history." : "That desktop doesn't say which agent this chat runs on, so it isn't copied.";
    if (/^(vscode|terminal)$/.test(s.row.origin ?? "")) return "This chat was started in an editor or a terminal and its messages aren't stored in Mystical yet. Go on with it here once, then copy it.";
    if (s.row.claude_session_id === undefined) return "That desktop doesn't say whether this chat has a history to copy.";
    if (!s.row.claude_session_id) return "Claude has no history of its own for this chat yet, so a copy would show the messages and remember none. If this is a copy itself, copy the original, or send a message here first.";
    return null;
  }
  const UNLISTED = "The desktop doesn't list this chat now. It leaves out archived chats and those of more than 30 days ago, and builds its list anew after a restart. Look again later, or do this on the desktop.";
  function noMove({ listed, row }: Seen): string | null {
    const other = theirs(row, listed);
    if (other) return other;
    if (!listed) return UNLISTED;
    if (row.archived) return "This chat is archived. Reopen it first.";
    // Never for a chat whose folder is there: the route would do it, and leave its work behind.
    if (listed.missing !== true) return "A desktop moves a chat to another project only when its own project folder is gone. This one's is there.";
    return null;
  }

  async function get(sub: string): Promise<Obj | null> {
    try {
      const got = await link.request({ nodeId, method: "GET", path: `/node/api/${sub}` });
      return got.status === 200 && isObject(got.body) ? got.body : null;
    } catch { return null; }
  }
  async function gitLevel(of: string): Promise<GitLevel | null> {
    const b = await get(`git-level?${of}`), pick = (k: string) => (b && (b[k] === null || GIT.includes(b[k] as string)) ? b[k] as string | null : undefined);
    const own = pick("chat"), project = pick("project"), machine = pick("machine"), usual = pick("default");
    return own === undefined || project === undefined || machine === undefined || !usual ? null : { own, without: project ?? machine ?? usual };
  }
  /** The limits that are this chat's own and that a copy of it wouldn't have, in words. Null: it can't be told. */
  async function ownLimits(chatId: string): Promise<string[] | null> {
    const [page, git] = await Promise.all([get(`sessions/${chatId}?tail=1`), gitLevel(`session=${chatId}`)]), row = page?.session;
    if (!git || !isObject(row) || row.id !== chatId) return null;
    const tools = column(row, "disabled_tools"), config = column(row, "chat_config");
    if (tools === undefined || (tools && !Array.isArray(tools)) || config === undefined || Array.isArray(config)) return null;
    return [
      ...(tools?.length ? ["tools that were switched off in it"] : []),
      ...(config && limits(config) ? ["limits or rules that were set for it"] : []),
      ...(git.own && GIT.indexOf(git.own) < GIT.indexOf(git.without) ? [`its Git level (${git.own.toUpperCase()}, and ${git.without.toUpperCase()} in the copy)`] : []),
    ];
  }

  async function places(): Promise<ManageResult<Place[]>> {
    const got = await projects.projects();
    if (closed) return ended();
    if (!got.ok) return got.problem.kind === "kept" || got.problem.kind === "declined" ? no({ kind: "desktop", message: "the projects couldn't be read" }) : no(got.problem);
    // The route takes only what is in the projects folder.
    return { ok: true, value: got.value.projects.filter((p) => p.kind !== "outside" && p.key.startsWith("/")).map((p) => ({ project: p.key, projectName: p.name, folder: p.path })) };
  }

  async function read(chatId: string, action: CopyMoveAction): Promise<CopyMoveResult<Facts>> {
    // Before the chat itself, which is then the newest thing read.
    const holds = action.do === "move" ? await manager().review(chatId, { do: "hide", as: "done" }) : null;
    const [got, mine] = await Promise.all([see(chatId), (async () => local(chatId))().catch(() => null)]);
    if (!got.ok) return got as CopyMoveResult<Facts>;
    const s = got.value, { name, row, listed, names } = s, chat = placed(row, names, listed), notes: string[] = [];
    if (s.level !== "admin") return no({ kind: "access", message: "copying and moving chats needs full access" });
    const never = action.do === "copy" ? await noCopy(s) : noMove(s);
    if (never) return held([never]);
    let to: Place = chat, title = chat.title;

    if (action.do === "copy") {
      const busy = await desktop.running(), reasons: string[] = [];
      if (!busy.ok || !Array.isArray(busy.value.awaiting)) return held(["It couldn't be read whether a turn runs in this chat. A copy made during a turn would show it as running for good."]);
      const state = (busy.value.status as Record<string, { state: string }>)[chatId]?.state;
      if (s.running || busy.value.jobs.some((j) => j.session_id === chatId) || busy.value.awaiting.some((a) => a.session_id === chatId) || (state && !OVER.has(state))) reasons.push("The agent is working in this chat or waits for your answer. A copy made now would show that turn as running for good. Wait until it is done, or stop it first.");
      if (!mine || mine.sending || mine.unsure) reasons.push(HOLDS.phone);
      if (mine?.blocked) reasons.push(CHANGING);
      const own = await ownLimits(chatId);
      if (!own) reasons.push(`It couldn't be read whether this chat has limits of its own, such as tools that are off. A copy would lose them. ${COPY_THERE}`);
      else if (own.length) reasons.push(`A copy would lose ${own.join(", and ")}, and could then do what this chat may not. ${COPY_THERE}`);
      if (reasons.length) return held(reasons);
      title = copyTitle(row.title);
      if (s.list.some((r) => r.title === title && r.project === row.project && r.id !== chatId)) notes.push(`There is a chat ${sameName({ chat, title })} in this project already. If an earlier copy seemed to fail, look at that one first.`);
      notes.push(
        "The original stays as it is. Nothing is sent, and no turn starts.",
        "The copy gets every message, step and result stored in this chat, from its first one on, also what isn't shown here.",
        "Your first message in the copy continues from everything the original has said by then, also what you add there after copying. From that message on the two go separate ways.",
        "Both chats work in the same folder and can change the same files.",
        "The copy keeps the model, profile and permission mode. The limits of the profile, the project and that desktop hold for it too. This chat has none of its own that it would lose.",
        "Not copied: the goal, the queue, waits, when to compact, and anything that was allowed or switched on for this chat only.",
        "If a turn starts in the original just as it is copied, this phone can't stop that. It looks afterwards and tells you.",
        "Files you sent aren't copied. The copy shows the original's, which the desktop clears after about a week.",
        "Unsent words and files on this phone stay with the original. None of them go to the copy.",
      );
      if (row.work_cwd) notes.push(`The original has gone on in ${row.work_cwd}. The copy starts in the folder above.`);
      if (state && PAUSED.has(state)) notes.push("The original waits for something and goes on by itself after that. The copy doesn't.");
      if (listed!.missing) notes.push("The project folder is gone, for the copy too. It has to be moved before you can write in it.");
    } else {
      if (!holds!.ok) {
        const p = holds!.problem;
        return p.kind === "blocked" ? held([...new Set(p.blocks.map((b) => HOLDS[b.why]))]) : no(p);
      }
      if (!mine || mine.sending || mine.unsure) return held([HOLDS.phone]);
      if (mine.blocked) return held([CHANGING]);
      // The guard holds a message by the folder it knows. When that isn't where the chat is now, an earlier move wasn't agreed to yet.
      const agreed = await guard?.known(chatId).catch(() => null);
      if (!agreed || agreed !== chat.folder) return held(["This phone hasn't agreed to the folder this chat is in now, maybe after an earlier move. Look at it in the chat's Project tab first."]);
      const all = await places();
      if (!all.ok) return all as CopyMoveResult<Facts>;
      const there = all.value.find((p) => p.project === action.to);
      if (!there) return stale("That project isn't there any more. Pick another one.");
      to = there;
      notes.push(
        "Only this chat moves. No file or folder is moved, copied or deleted, and its helper chats stay where they are.",
        "From its next message on it works in the new folder, which is the project's own and not a worktree. Moving sends nothing, uploads nothing and starts nothing.",
      );
      const waits = [...(mine.words ? ["an unsent message"] : []), ...(mine.files ? [mine.files === 1 ? "1 attached file" : `${mine.files} attached files`] : [])].join(" and ");
      notes.push(waits
        ? `This phone holds ${waits}, written for ${chat.folder}. That stays with the chat and isn't sent. Before you can send it, you agree to ${to.folder} in the chat's Project tab.`
        : `Nothing unsent waits here. By saying yes you also agree to ${to.folder} for your next messages. Each one is sent only when you press Send, and only if the chat is still there then.`);
      const [was, then] = await Promise.all([gitLevel(`session=${chatId}`), gitLevel(`project=${encodeURIComponent(to.project)}`)]);
      const before = was && (was.own ?? was.without), after = was && then && (was.own ?? then.without);
      notes.push(`Limits set for this chat itself stay. Those of its old project end, and those of ${to.projectName} hold instead: tools that are off, rules and the Git level. ${
        !before || !after ? "The Git levels couldn't be read." : before === after ? `The Git level stays ${after.toUpperCase()}.` : `The Git level goes from ${before.toUpperCase()} to ${after.toUpperCase()}.`}`);
      if (chat.folder) notes.push(`In all its stored messages ${chat.folder} becomes ${to.folder}. That is plain text: a longer name that begins the same, such as ${chat.folder}-old, changes too.`);
      notes.push(
        "This phone can't undo it, and the old paths can't be told apart afterwards.",
        "The agent's own record of the chat isn't rewritten, and it can't be checked from here that the agent finds it from the new folder. If it doesn't remember, tell it what it needs.",
        "Reports in the chat are looked up in the new project. A file of the same name there is another file.",
      );
      if (row.work_cwd) notes.push(`It had gone on in ${row.work_cwd}. It doesn't return there.`);
      if (/^(vscode|terminal)$/.test(row.origin ?? "")) notes.push("This chat comes from an editor or a terminal. Until its next message here, that desktop files it by the agent's own record, so look where it is before you write.");
    }
    if (closed) return ended();
    const review: CopyMoveReview = { desktop: name, chat, action, title, to, notes };
    return { ok: true, value: { review, known: new Set(s.list.map((r) => r.id)),
      mark: JSON.stringify([review, s.turn, row.origin, row.claude_session_id, row.work_cwd, row.model, row.profile_id, row.permission_mode]) } };
  }

  async function post(sub: string, body: Obj): Promise<CopyMoveResult<Row>> {
    let got;
    try { got = await link.request({ nodeId, method: "POST", path: `/node/api/${sub}`, body }); } catch (e) { return no(problemOf(e, true)); }
    if (got.status !== 200) return no(refusal(got.status, got.body));
    const b = isObject(got.body) ? got.body : {}, s = b.session;
    return b.ok === true && isObject(s) && isId(s.id) && typeof s.project === "string" ? { ok: true, value: s as unknown as Row } : no({ kind: "uncertain", message: "an answer this app can't read" });
  }
  /** One chat's row, and whether it shows a running turn. */
  async function row(chatId: string): Promise<{ row: Row; running: boolean } | null> {
    const p = await desktop.chat(chatId, { tail: 1 });
    return p.ok && p.value.session.id === chatId ? { row: p.value.session as Row, running: p.value.turns.some((t) => t.status === "running") } : null;
  }

  async function copy({ chat, title }: CopyMoveReview, known: ReadonlySet<string>): Promise<CopyMoveResult<CopyMoveOutcome>> {
    const names = { [chat.project]: chat.projectName }, sent = await post(`sessions/${chat.chatId}/duplicate`, {});
    if (closed) return ended();
    if (sent.ok && sent.value.id !== chat.chatId) {
      const [now, own] = await Promise.all([row(sent.value.id), ownLimits(chat.chatId)]);
      if (closed) return ended();
      return { ok: true, value: { state: "copied", chat: placed(now?.row ?? sent.value, names), wrong: now?.running ? "turn" : own?.length ? "limits" : !now || !own ? "unread" : null } };
    }
    if (!sent.ok && sent.problem.kind !== "uncertain") return sent;
    // A chat of that name that wasn't there before is most likely the copy. Somebody else can have made it.
    const list = await desktop.chats();
    if (closed) return ended();
    const found = list.ok && !list.value.stale ? (list.value.sessions as Row[]).find((r) => !known.has(r.id) && !theirs(r) && r.title === title && r.project === chat.project) : undefined;
    return { ok: true, value: { state: "unsure", seen: found ? placed(found, names) : null } };
  }

  async function move({ chat, to }: CopyMoveReview): Promise<CopyMoveResult<CopyMoveOutcome>> {
    const names = { [chat.project]: chat.projectName, [to.project]: to.projectName }, sent = await post(`sessions/${chat.chatId}/move`, { project: to.project });
    if (closed) return ended();
    if (!sent.ok && sent.problem.kind !== "uncertain") return sent;
    const read = await row(chat.chatId), now = read?.row ?? (sent.ok && sent.value.id === chat.chatId ? sent.value : null);
    if (closed) return ended();
    const seen = now && placed(now, names), asReviewed = !!seen && seen.project === to.project && seen.folder === to.folder;
    if (!seen || !(sent.ok || asReviewed)) return { ok: true, value: { state: "unsure", seen } };
    // Agreed to only for what the desktop itself said, and with nothing here that was written for the old place.
    const mine = await (async () => local(chat.chatId))().catch(() => null);
    if (closed) return ended();
    const clear = sent.ok && asReviewed && !theirs(now) && !!mine && !mine.words && !mine.files && !mine.sending && !mine.unsure;
    const ready = clear && !!guard && await guard.accept(chat.chatId, to.folder).catch(() => false);
    // So that what it knew of the old folder isn't good any more either.
    if (!ready) await guard?.look(chat.chatId).catch(() => {});
    if (closed) return ended();
    return { ok: true, value: { state: "moved", chat: seen, read: !sent.ok, asReviewed, ready } };
  }

  return {
    nodeId,
    async look(chatId) {
      const got = await see(chatId);
      if (!got.ok) return got;
      const s = got.value, copyNo = await noCopy(s);
      if (closed) return ended();
      return { ok: true, value: { desktop: s.name, chat: placed(s.row, s.names, s.listed), canChange: s.level === "admin", missing: s.listed?.missing === true, readOnly: theirs(s.row, s.listed), noCopy: copyNo, noMove: noMove(s) } };
    },
    async targets(chatId) {
      if (closed) return ended();
      const [got, all] = await Promise.all([see(chatId), places()]);
      if (!got.ok) return got;
      return all.ok ? { ok: true, value: all.value.filter((p) => p.project !== got.value.row.project) } : all;
    },
    async review(chatId, action) {
      if (closed) return ended();
      const from = era, got = await read(chatId, action);
      if (!got.ok) return got;
      if (from !== era) return stale("The app was away while this was read. Look again.");
      kept.set(got.value.review, { era, mark: got.value.mark });
      return { ok: true, value: got.value.review };
    },
    async confirm(review, sure) {
      if (sure?.confirmed !== true) return bad("this changes the desktop, so it needs a person's yes");
      if (closed) return ended();
      const was = kept.get(review), { chatId } = review.chat;
      if (!was) return stale("This was answered already. Look at the chat again.");
      kept.delete(review);                                   // before anything waits: a second tap finds nothing
      if (was.era !== era) return stale("The app was away since you looked. Look again first.");
      if (sending.has(chatId)) return no({ kind: "conflict", message: "Another change to this chat is on its way." });
      sending.add(chatId);
      try {
        const got = await read(chatId, review.action);
        if (!got.ok) return got;
        if (closed) return ended();
        if (was.era !== era) return stale("The app was away before this was sent. Look again first.");
        if (got.value.mark !== was.mark) return stale("Something about this chat changed since you looked. Nothing was sent. Look again first.");
        // From here on what was just read, not what a caller may have done to the review.
        return review.action.do === "copy" ? await copy(got.value.review, got.value.known) : await move(got.value.review);
      } finally {
        sending.delete(chatId);
      }
    },
    suspend() { era++; },
    close() { closed = true; era++; },
  };
}
