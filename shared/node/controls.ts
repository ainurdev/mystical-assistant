/**
 * A chat's other controls: the prompt queue, search, models and settings, files read back.
 *
 * Reached as `app.desktop(id).controls`. Every call goes to the one route a desktop has for
 * it, once. There is no second way to anything here: when a desktop lacks a route the
 * answer is "unavailable", and a device without the access gets "access", also for its own
 * chats. As of 89bc66d1 the queue, both searches, the history and `chooseProfile` need
 * `admin`; files, models and settings work at `run` in the phone's own chats, and so does
 * a profile sent along with a prompt (SendInput.profile). Reading is another matter: at
 * `work`, `chats` and `chat` in client.ts read every chat there, archived ones by their id.
 *
 * 200 isn't always yes. The desktop answers 200 with the queue as it is when a remove or a
 * reorder did nothing, so `done` is read off that queue. After an "uncertain" the thing to
 * do is `queue()`, or `checkQueued`; nothing here sends again by itself.
 *
 * Three routes are never asked, not even to leave the rest out: `acp/agents` answers with parts
 * of saved API keys and with command lines, `state` with the command lines and last output of dev
 * servers (and may make the desktop call Anthropic for its list of models), `accounts` with
 * sign-in links. So `choices` asks nothing: Claude's lists are here, another agent's aren't known.
 */
import { refuseFiles, toDataUrl, type Attachment } from "./attach.ts";
import type { Problem } from "./client.ts";
import { areCards, PAST_ALL, startsHelpers } from "./helpers.ts";
import type { LinkBytes, Method } from "./link.ts";
import type { Feature } from "./proposed.ts";
import { receivedChat, RECEIVED_REFUSAL } from "./received.ts";
import type { SendTarget } from "./target.ts";
import type { Chat, ChatPage, ErrorBody, Run } from "./wire.ts";

// ── What crosses the wire ────────────────────────────────────────────────────

export type RowOp = "steer" | "move" | "remove" | "rewrite" | "bump" | "reorder" | "cancel" | "retry";
/** A row of a chat's queue. The desktop sends more; these are the fields a phone draws. */
export interface QueueItem {
  id: string;
  /** "failed" also stands for one a person cancelled. */
  status: "queued" | "running" | "done" | "failed";
  text: string;
  surface: string;
  model: string | null;
  effort: string | null;
  permission_mode: string | null;
  /** The turn it became. */
  job_id: string | null;
  result: string | null;
  error: string | null;
  created: number;
  started: number | null;
  /** One line to show in place of `text`, when there is one. */
  label: string | null;
  /** How many files go with it. An edit leaves them. */
  files?: number;
  /** Mystical queued it for a Butler: to look at, not to change. */
  automatic?: boolean;
  /** What the desktop takes for this row now. Offer nothing else; absent means nothing. */
  can?: RowOp[];
  /** This reading of the row, on a desktop with `queue_rows`: whatever is done to the row names it. */
  rev?: string;
  /** There: whether this phone queued it. Any other is only read. */
  mine?: boolean;
}
export interface QueueSnapshot {
  session_id: string;
  /** Goes up with every change. */
  seq: number;
  /** Nothing starts by itself while true. Someone at the desktop paused it, or a restart did. */
  paused: boolean;
  items: QueueItem[];
  /** On a desktop with `queue_rows`: the turn at work in this chat, null for none. */
  turn?: string | null;
}

/** `origin`, `region`: with `visible: 1` beside the hits, from a desktop that looks only through what a person may read (bridge/chat_search.py). */
interface HitWire { session_id: string; title: string; project: string | null; at: number; snippet: string; turn?: string; kind?: HitKind; seq?: number | null; origin?: unknown; region?: unknown }
interface InChatWire { session_id?: unknown; turn: string; kind: HitKind; seq: number | null; snippet: string; at?: number; origin?: unknown; region?: unknown }
export type HitKind = "prompt" | "text" | "result" | "steer";
/** Who sent a message, by the desktop's record. "person" is somebody, not the one who reads it now. "unknown": nobody is on record. */
export type HitOrigin = "person" | "paired" | "butler" | "device" | "mystical" | "unknown";
/** `brief`: the hit is in a task's title or brief, and the orders behind it are cut off. */
export interface HitSource { origin: HitOrigin; region: "message" | "brief" }
const ORIGINS: readonly unknown[] = ["person", "paired", "butler", "device", "mystical", "unknown"] satisfies HitOrigin[];
/** What the desktop says of a sent message's words. Only where all of it goes together: one odd part, and nothing of it counts. But a device run's name takes away and never gives, so that one counts as it stands. */
function sourceOf(h: HitWire, visible: unknown): HitSource | null {
  const place = h.kind === "prompt" ? h.seq === null : h.kind === "steer" && Number.isInteger(h.seq);
  if (h.origin === "device") return { origin: "device", region: "message" };
  if (visible !== 1 || !place || !h.turn || !ORIGINS.includes(h.origin)) return null;
  return h.region === "message" || (h.region === "brief" && h.origin === "butler" && h.kind === "prompt") ? { origin: h.origin as HitOrigin, region: h.region } : null;
}

export interface Option { id: string; label: string }
/** `mode` "": the desktop's fallback mode, which no answer this app reads tells. */
export interface Profile { id: string; name: string; agent: string; account: string; model: string; mode: string; effort: string }
/** `default` is what a new chat gets in a project that `project_defaults` doesn't name. */
export interface Profiles { profiles: Profile[]; default?: string | null; project_defaults: Record<string, string>; providers?: { id: string; label: string }[] }
interface SettingsWire { model: string | null; permission_mode: string | null; effort: string | null; overrides: string[] }

// ── What a screen gets ───────────────────────────────────────────────────────

/** Why a desktop left a queued prompt alone. A newer desktop may say other words. */
export type QueueRefusal = "gone" | "changed" | "automatic" | "batch" | "system" | "composed" | "flow" | "paused" | "busy" | "unsaved" | (string & {});
export type ControlProblem =
  | Problem
  /** That desktop, or this build of the app, doesn't have it. Trying again won't help. */
  | { kind: "unavailable"; why: "desktop" | "experimental_off" | "app"; message: string }
  /** The desktop said no and nothing changed. `queue`: as it is now, when it sent that. */
  | { kind: "queue"; why: QueueRefusal; message: string; queue: QueueSnapshot | null };
export type ControlResult<T> = { ok: true; value: T } | { ok: false; problem: ControlProblem };

/** The chat as `chats` or `createChat` gave it. A queue call wants all of it, to keep off other machines' chats. */
export type QueueChat = Pick<Chat, "id" | "project" | "origin" | "mirror" | "node">;

/** One message, everywhere: this desktop, its project, the chat, the turn, and the event in it. */
export interface MessageRef {
  nodeId: string;
  project: string | null;
  chatId: string;
  turnId: string;
  /** The event's `seq` in the chat, as in ChatPage. Null: the turn's own prompt. It never changes. */
  seq: number | null;
}
export interface SearchHit {
  nodeId: string;
  chatId: string;
  project: string | null;
  /** The chat's title. */
  title: string | null;
  snippet: string;
  /** Epoch seconds. Null where the desktop doesn't say. */
  at: number | null;
  kind: HitKind | null;
  /** Null from a desktop that only names the chat: open that. */
  message: MessageRef | null;
  /** Of a message somebody sent. Left out where the desktop doesn't say it, or not in a way this phone knows. No leave to show anything by itself: shared/automaticPrompts sift. */
  source?: HitSource;
}

/** One string for a message, for a list key or a link. */
export const messageKey = (m: MessageRef): string => `${m.nodeId}/${m.chatId}/${m.turnId}/${m.seq ?? "prompt"}`;
/** What to ask `chat()` for so the page ends at this message. A prompt is in the turn rows, which every page has. */
export const pageAt = (m: MessageRef): { tail: number; before?: number } => (m.seq === null ? { tail: 1 } : { tail: 1, before: m.seq + 1 });

export interface Choices {
  /** Whose lists these are: "claude" or another agent. */
  agent: string;
  models: Option[];
  /** Empty: that agent has none, or hasn't said yet. */
  modes: Option[];
  efforts: Option[];
  /**
   * What a chat with no mode of its own, nor from its profile, runs in. Null: not known, and now
   * always, since only `state` tells it. Treat that as a mode that may ask nothing. Nor does any route
   * tell what a new chat starts in: read `permission_mode` of what createChat returned.
   */
  defaultMode: string | null;
}
export interface Settings {
  model: string | null;
  permissionMode: string | null;
  effort: string | null;
  /** Set by hand in this chat, over its profile. */
  overrides: string[];
  /** False: the desktop kept something else than what was asked. Show what it kept. */
  applied: boolean;
}
/** One at a time: a desktop switches a running turn only to the one thing that was picked. */
export type Pick1 =
  | { model: string }
  /** Null: back to the agent's own. */
  | { effort: string | null }
  /**
   * `confirmed` for a mode in ASKS_NOTHING. In a running Claude turn, Bypass also allows waiting
   * permission cards: once the agent has taken the switch, and except those Bypass itself would
   * ask about (an ask rule, a safety check, a plan). Questions stay. So read the turn again
   * before saying what happened to a card.
   *
   * That goes for a card that starts helpers too, on any machine. So for these modes the running
   * turn is read first, and nothing is picked while such a card waits. `turn`: that turn's id, null
   * when none runs. Without it the chat is read for it, which needs `work`: below that it is asked for.
   */
  | { permissionMode: string; confirmed?: boolean; turn?: string | null };

export interface QueueDone { done: boolean; queue: QueueSnapshot }

export interface SessionControls {
  /** Needs admin, for the phone's own chats too. */
  queue(chat: QueueChat): Promise<ControlResult<QueueSnapshot>>;
  /** Starts at once when the chat is free. The desktop knows no key here: a second call is a second prompt. */
  enqueue(chat: QueueChat, req: { text: string; files?: Attachment[] }): Promise<ControlResult<{ itemId: string; queue: QueueSnapshot }>>;
  /** `item` as the person read it: words that changed there since are refused with "changed". */
  editQueued(chat: QueueChat, item: QueueItem, text: string): Promise<ControlResult<QueueSnapshot>>;
  /** `before`: the waiting item it goes in front of. */
  reorderQueued(chat: QueueChat, item: QueueItem, before: QueueItem): Promise<ControlResult<{ done: boolean; queue: QueueSnapshot }>>;
  /** `done`: it isn't in the list now. That it never ran, the desktop doesn't say. */
  removeQueued(chat: QueueChat, item: QueueItem): Promise<ControlResult<{ done: boolean; queue: QueueSnapshot }>>;
  /** Now: into the running turn ("steered"), or as the next one when nothing runs ("started"). */
  steerQueued(chat: QueueChat, item: QueueItem): Promise<ControlResult<{ sent: "steered" | "started"; queue: QueueSnapshot }>>;

  /** Nothing more starts by itself until somebody resumes it, a Butler's automatic rows included: it stops hearing of its tasks. The turn that runs goes on, and `send` and `steer` still work. `done`: paused now. */
  pauseQueue(chat: QueueChat): Promise<ControlResult<QueueDone>>;
  /**
   * Takes the rows off the list that are over: done, failed and cancelled ones, for everybody. Their
   * turns stay in the chat. The desktop would take a Butler's automatic rows along, and those are only
   * to look at. So this reads the queue first, and with such a row in it, in any state, it writes
   * nothing: "queue", why "automatic", with the queue as read. removeQueued still takes the person's
   * own ended rows off one by one. `done`: none that is over is left.
   */
  clearFinished(chat: QueueChat): Promise<ControlResult<QueueDone>>;
  /** `done`: not paused now. The next waiting prompt starts at once when the chat is free. */
  resumeQueue(chat: QueueChat): Promise<ControlResult<QueueDone>>;
  /** First of those that wait. `done`: it is. */
  bumpQueued(chat: QueueChat, item: QueueItem): Promise<ControlResult<QueueDone>>;
  /** Stops the turn this prompt became; the next one starts when it has ended. `done`: it is off, or was over already. */
  cancelQueued(chat: QueueChat, item: QueueItem): Promise<ControlResult<QueueDone>>;
  /**
   * Runs an ended prompt once more, from its old place in the list. The desktop has thrown its
   * files away by then: one that had any is refused here without `withoutFiles`. `done`: it
   * waits or runs. After an "uncertain" look at the queue first, or it may run twice.
   */
  retryQueued(chat: QueueChat, item: QueueItem, opts?: { withoutFiles?: boolean }): Promise<ControlResult<QueueDone>>;
  /**
   * Into another chat's queue, where it starts at once when that one is free. Takes a chat, since
   * the desktop believes any id. `queue` is the one it left. After an "uncertain" look at both.
   */
  moveQueued(chat: QueueChat, item: QueueItem, to: QueueChat): Promise<ControlResult<QueueDone>>;
  /**
   * The line on a desktop that lists `queue_rows` (bridge/queue_manager.py at 5418e736, a candidate): this phone's own rows and no others,
   * each with its `rev`. "unavailable" from any other desktop, `queue_target` alone too, and nothing is asked there. No `queue/*` ever
   * stands in for one of these. Every one is sent once. After an "uncertain" nothing proves what became of it: no row, no words.
   */
  line(chat: QueueChat): Promise<ControlResult<QueueSnapshot>>;
  /** Waits for the place `target` names (sendTarget) and starts there or nowhere. `requestId`: new for each message, 16 to 64 of A-Za-z0-9_-. */
  lineAdd(chat: QueueChat, req: { text: string; target: SendTarget; requestId: string; files?: Attachment[]; /** LinkRequest.still */ still?: () => boolean }): Promise<ControlResult<{ itemId: string }>>;
  lineEdit(chat: QueueChat, item: QueueItem, text: string): Promise<ControlResult<null>>;
  lineRemove(chat: QueueChat, item: QueueItem): Promise<ControlResult<null>>;
  /** Only one that surely never reached an agent has `retry` in `can`. */
  lineRetry(chat: QueueChat, item: QueueItem): Promise<ControlResult<null>>;
  /** Starts it as a turn of its own, where none is up. It never goes into one. */
  lineStart(chat: QueueChat, item: QueueItem): Promise<ControlResult<null>>;
  /** `target`: that of the chat it goes to. */
  lineMove(chat: QueueChat, item: QueueItem, to: QueueChat, target: SendTarget): Promise<ControlResult<null>>;

  /** The newest hit of each chat. Needs admin and three letters. */
  searchChats(words: string, limit?: number): Promise<ControlResult<SearchHit[]>>;
  /** Every hit in one chat, prompts first. Needs admin, two letters, and Experimental on there. */
  searchChat(chat: Pick<Chat, "id" | "project" | "title">, words: string): Promise<ControlResult<SearchHit[]>>;
  /** Across projects, archived ones too when asked. Needs admin; `chats` needs only work. */
  history(opts?: { archived?: boolean }): Promise<ControlResult<Chat[]>>;

  /**
   * What this chat can be set to. It sends nothing, so an answer doesn't mean the desktop is there. For
   * an agent other than Claude, on any account, it is "unavailable" with "app". Claude's models are the
   * names every desktop takes; a chat can be on another one. Pass the row of `chats` or `createChat`: the chat in a ChatPage has no `agent`.
   */
  choices(chat: Pick<Chat, "agent"> & { account?: string }): Promise<ControlResult<Choices>>;
  profiles(): Promise<ControlResult<Profiles>>;
  /**
   * The chat on another profile from its next turn, or on none with null. Needs admin. The model,
   * mode and effort set by hand go, so show the ones in the chat this returns. A chat that has
   * run keeps its agent: "conflict". `confirmed` for a profile whose mode is in ASKS_NOTHING, for
   * one that names no mode, and for null: see profileNeedsWord.
   *
   * `unconfirmedMode`: it is done, and the chat may now run commands without asking though nobody
   * said yes to that, because the profile was changed since it was read. Ask now, or `choose` a mode.
   */
  chooseProfile(chat: QueueChat, profile: Pick<Profile, "id" | "mode"> | null, opts?: { confirmed?: boolean }): Promise<ControlResult<Chat> & { unconfirmedMode?: true }>;
  /**
   * What the chat's next turn runs in, now. Changes nothing, and works at `run` in the phone's own
   * chats, where `chats` doesn't. Ask after a `send` that said `refetchChat`. No profile's name in it.
   */
  settings(chatId: string): Promise<ControlResult<Settings>>;
  /** Saved on the chat for its next turns. A running Claude turn is also asked to take a model or mode, a moment later. */
  choose(chatId: string, pick: Pick1): Promise<ControlResult<Settings>>;

  /** A picture or video by its path in a turn's `attachments` or an event's `images`. "unavailable" until native has `bytes`. */
  file(path: string): Promise<ControlResult<{ mime: string; base64: string }>>;
}

/** The names every desktop takes for a Claude model, whatever its own list says: its MINIAPP_MODELS. */
export const CLAUDE_MODELS: readonly Option[] = [
  { id: "opus", label: "Opus" }, { id: "sonnet", label: "Sonnet" }, { id: "haiku", label: "Haiku" }, { id: "fable", label: "Fable" }];
/** Claude Code's own, which no route lists. */
export const CLAUDE_MODES: readonly Option[] = [
  { id: "default", label: "Ask first" }, { id: "acceptEdits", label: "Accept edits" }, { id: "plan", label: "Plan" },
  { id: "auto", label: "Auto" }, { id: "dontAsk", label: "Don't ask" }, { id: "bypassPermissions", label: "Bypass" }];
export const CLAUDE_EFFORTS: readonly Option[] = ["low", "medium", "high", "xhigh", "max"].map((id) => ({ id, label: id }));
/** Modes in which commands run without a card. */
export const ASKS_NOTHING: ReadonlySet<string> = new Set(["bypassPermissions", "full-access", "yolo"]);
export const SEARCH_MIN = 3;
export const FILE_READ_MAX = 16 * 1024 * 1024;

/** What each control needs, for drawing. The desktop decides again on every call. */
export function controlRights(level: string): { queue: boolean; search: boolean; history: boolean; files: boolean; settings: boolean; profile: boolean } {
  const admin = level === "admin";
  return { queue: admin, search: admin, history: admin, files: true, settings: true, profile: admin };
}

/**
 * Why a chat can't go on this profile (null: off its profile) without asking first, or null.
 * No mode named counts as one that may ask nothing: the desktop's fallback decides then, its
 * owner can set that to Bypass, and it may have changed since anybody read it.
 */
export const profileNeedsWord = (p: Pick<Profile, "mode"> | null, confirmed?: boolean): string | null =>
  confirmed === true || (p?.mode && !ASKS_NOTHING.has(p.mode)) ? null
    : p?.mode ? "commands run without asking on this profile: confirm it first"
      : "which mode this leaves the chat in is up to the desktop, and commands may run without asking: confirm it first";
/** Whether a chat in this mode has to be taken for one that asks nothing. */
export const maybeAsksNothing = (mode: string | null | undefined): boolean => !mode || ASKS_NOTHING.has(mode);

const isId = (s: string): boolean => /^[A-Za-z0-9_-]{1,64}$/.test(s);
const no = <P extends ControlProblem>(problem: P): { ok: false; problem: P } => ({ ok: false, problem });
const bad = (message: string) => no({ kind: "invalid", message });
/** encodeURIComponent throws on half an emoji. */
const word = (s: string): string => encodeURIComponent([...s].map((c) => (/^[\ud800-\udfff]$/.test(c) ? "\ufffd" : c)).join(""));
const isQueue = (b: Record<string, unknown>): boolean => Array.isArray(b.items) && typeof b.seq === "number" && typeof b.paused === "boolean";
const asQueue = ({ session_id, seq, paused, items }: QueueSnapshot): QueueSnapshot => ({ session_id, seq, paused, items });

/** Every row with an id of its own and its reading, for this very chat: with less, nobody can say which row a press is for. */
const isLine = (chatId: string) => (b: Record<string, unknown>): boolean => {
  if (!isQueue(b) || b.session_id !== chatId || !(b.turn === null || (typeof b.turn === "string" && b.turn))) return false;
  const rows = b.items as (Partial<QueueItem> | null)[];
  return rows.every((x) => !!x && typeof x.id === "string" && isId(x.id) && typeof x.rev === "string" && !!x.rev && typeof x.text === "string" && typeof x.status === "string" && Array.isArray(x.can)) && new Set(rows.map((x) => x!.id)).size === rows.length;
};
/** A no after which the prompt may have reached an agent all the same. */
const UNCLEAR: ReadonlySet<unknown> = new Set(["uncertain", "unclear", "interrupted", "ran"]);

const isSettings = (b: Record<string, unknown>): boolean => b.ok === true && "model" in b && "permission_mode" in b && "effort" in b;
const asSettings = (v: SettingsWire, applied: boolean): Settings =>
  ({ model: v.model, permissionMode: v.permission_mode, effort: v.effort, overrides: v.overrides ?? [], applied });

/** How controls reach the desktop: client.ts's one request, and native's bytes where it has them. */
export interface ControlWire {
  nodeId: string;
  /** `status` and `body` as they came for a refusal, so a route's own words can be read. */
  ask<T>(method: Method, sub: string, check: (b: Record<string, unknown>) => boolean, body?: unknown, still?: () => boolean):
    Promise<{ ok: true; value: T } | { ok: false; problem: Problem; status?: number; body?: unknown }>;
  /** Whether that desktop listed it. */
  has?(feature: Feature): boolean;
  bytes?(sub: string, maxBytes: number): Promise<{ ok: true; value: LinkBytes } | { ok: false; problem: Problem }>;
}

export function createControls(wire: ControlWire): SessionControls {
  /** 404 on a route that has no other use for it means the route isn't there. */
  async function ask<T>(method: Method, sub: string, check: (b: Record<string, unknown>) => boolean, body?: unknown, missing = "that desktop doesn't have this"): Promise<ControlResult<T>> {
    const got = await wire.ask<T>(method, sub, check, body);
    if (got.ok) return got;
    if (got.status === 404 && missing) return no({ kind: "unavailable", why: "desktop", message: missing });
    const b = (typeof got.body === "object" && got.body !== null ? got.body : {}) as ErrorBody & Record<string, unknown>;
    // "unsaved" is a 500 that says so itself: the words weren't written. Any other 5xx stays uncertain.
    if (sub.startsWith("queue/") && typeof b.why === "string" && (got.status === 409 || (got.status === 500 && b.why === "unsaved"))) {
      return no({ kind: "queue", why: b.why, message: b.error ?? b.why, queue: isQueue(b) ? asQueue(b as unknown as QueueSnapshot) : null });
    }
    return no(got.problem);
  }
  /** Why a mode that allows waiting cards can't be picked now: one of them starts helpers, or nobody can tell. */
  async function helpersWait(chatId: string, turn: string | null | undefined): Promise<{ ok: false; problem: ControlProblem } | null> {
    let id = turn;
    if (id === undefined) {
      const page = await ask<ChatPage>("GET", `sessions/${chatId}?cursor=${PAST_ALL}&tail=1`, (b) => Array.isArray(b.turns));
      if (!page.ok) return page.problem.kind === "access" ? bad("this phone can't read which turn runs here, and a card that starts helpers may wait in it: say which turn") : page;
      id = page.value.turns.at(-1)?.id ?? null; // also a finished one: what it left running can wake it, and ask
    }
    if (id === null) return null;
    if (!isId(id)) return bad("not a turn id");
    const run = await ask<Run>("GET", `run/${id}?cursor=${PAST_ALL}`, (b) => areCards(b.pending), undefined, "");
    // A 404 is a turn that is over there: no card of it waits.
    if (!run.ok) return run.problem.kind === "not_found" ? null : run;
    return run.value.pending.some(startsHelpers) ? bad("a card that starts helpers waits in this chat, and this mode could allow it: answer that first") : null;
  }
  /**
   * The queue's routes ask for admin and look no further: unlike POST run they'd take a prompt
   * for a third machine's chat that is only copied there. Not from this app.
   */
  const refuseChat = (c: QueueChat) => !isId(c.id) ? bad("not a chat id")
    : receivedChat(c) ? bad(RECEIVED_REFUSAL)
    : c.mirror || (c.origin ?? "").startsWith("mirror:") ? no({ kind: "access" as const, message: "that chat lives on another machine" }) : null;
  const refuseItem = (it: QueueItem, op: RowOp) => !isId(it.id) ? bad("not a queued prompt")
    : it.can === undefined ? no({ kind: "unavailable" as const, why: "desktop" as const, message: "that desktop doesn't say what its queue takes" })
    : it.can.includes(op) ? null
    : no({ kind: "queue" as const, why: it.automatic ? "automatic" : "gone", message: it.automatic ? "Mystical queued that one itself" : "that prompt doesn't take this now", queue: null });
  const op = <T>(name: string, chat: QueueChat, body: object, check = isQueue) =>
    ask<T>("POST", `queue/${name}`, check, { session_id: chat.id, ...body });
  /** An operation on one row, or on the queue, that answers with the queue whether it did something or not. */
  const move = async (name: string, chat: QueueChat, off: { ok: false; problem: ControlProblem } | null, body: object, done: (q: QueueSnapshot) => boolean): Promise<ControlResult<QueueDone>> => {
    if (off) return off;
    const got = await op<QueueSnapshot>(name, chat, body);
    return got.ok ? { ok: true, value: { done: done(got.value), queue: asQueue(got.value) } } : got;
  };
  const readQueue = async (chat: QueueChat): Promise<ControlResult<QueueSnapshot>> => {
    const got = refuseChat(chat) ?? await ask<QueueSnapshot>("GET", `queue?session=${chat.id}`, isQueue);
    return got.ok ? { ok: true, value: asQueue(got.value) } : got;
  };
  /** `send/queue` and what is under it. */
  async function row<T extends object>(method: Method, sub: string, chat: QueueChat, check: (b: Record<string, unknown>) => boolean, body?: object, still?: () => boolean): Promise<ControlResult<T>> {
    if (!wire.has?.("run_target") || !wire.has("queue_rows")) return no({ kind: "unavailable", why: "desktop", message: "that desktop can't hold a waiting prompt to one place" });
    const got = await wire.ask<T>(method, `send/queue${sub}`, (b) => isLine(chat.id)(b) && check(b), body && { session_id: chat.id, ...body }, still);
    if (got.ok) return got;
    const b = (typeof got.body === "object" && got.body !== null ? got.body : {}) as ErrorBody & { why?: unknown }, { status = 0, problem } = got;
    if (problem.kind === "refused" || problem.kind === "access" || status === 0) return no(problem);
    if (UNCLEAR.has(b.why)) return no({ kind: "uncertain", message: b.error ?? "it may have reached an agent" });
    if (typeof b.why === "string" && ((status >= 400 && status < 500) || (status === 500 && b.why === "unsaved"))) return no({ kind: "queue", why: b.why, message: b.error ?? b.why, queue: null });
    return no(problem);
  }
  const any = () => true;
  const change = async (name: string, op: RowOp, chat: QueueChat, item: QueueItem, body: object = {}, check: (b: Record<string, unknown>) => boolean = any): Promise<ControlResult<null>> => {
    const off = refuseChat(chat) ?? refuseItem(item, op) ?? (item.mine && item.rev ? null : bad("this phone didn't queue that one"));
    if (off) return off;
    const got = await row("POST", `/${name}`, chat, check, { item_id: item.id, rev: item.rev, ...body });
    return got.ok ? { ok: true, value: null } : got;
  };
  const statusOf = (q: QueueSnapshot, it: QueueItem) => q.items.find((x) => x.id === it.id)?.status;
  const hit = (h: HitWire, visible: unknown): SearchHit => {
    const source = sourceOf(h, visible);
    return {
      nodeId: wire.nodeId, chatId: h.session_id, project: h.project ?? null, title: h.title ?? null, snippet: h.snippet, at: h.at ?? null, kind: h.kind ?? null,
      message: h.turn ? { nodeId: wire.nodeId, project: h.project ?? null, chatId: h.session_id, turnId: h.turn, seq: h.seq ?? null } : null, ...(source ? { source } : {}),
    };
  };
  const letters = (s: string) => [...s].length;

  return {
    queue: readQueue,
    async enqueue(chat, { text, files = [] }) {
      const off = refuseChat(chat);
      if (off) return off;
      if (!text.trim()) return bad("a queued prompt needs words, files alone won't do");
      const body = { text: text.trim(), project: chat.project };
      const images = files.map(toDataUrl);
      const why = refuseFiles(images, { session_id: chat.id, ...body });
      if (why) return bad(why);
      const got = await op<QueueSnapshot & { item_id: string }>("enqueue", chat, { ...body, ...(images.length ? { images } : {}) }, (b) => isQueue(b) && typeof b.item_id === "string");
      return got.ok ? { ok: true, value: { itemId: got.value.item_id, queue: asQueue(got.value) } } : got;
    },
    async editQueued(chat, item, text) {
      const off = refuseChat(chat) ?? refuseItem(item, "rewrite");
      if (off) return off;
      if (!text.trim()) return bad("empty prompt");
      const got = await op<QueueSnapshot>("rewrite", chat, { item_id: item.id, text: text.trim(), was: item.text });
      return got.ok ? { ok: true, value: asQueue(got.value) } : got;
    },
    async reorderQueued(chat, item, before) {
      const off = refuseChat(chat) ?? refuseItem(item, "reorder") ?? (isId(before.id) && before.id !== item.id ? null : bad("not a place in the queue"));
      if (off) return off;
      const got = await op<QueueSnapshot>("reorder", chat, { from: item.id, to: before.id });
      if (!got.ok) return got;
      const at = got.value.items.findIndex((x) => x.id === item.id);
      return { ok: true, value: { done: at >= 0 && got.value.items[at + 1]?.id === before.id, queue: asQueue(got.value) } };
    },
    async removeQueued(chat, item) {
      const off = refuseChat(chat) ?? refuseItem(item, "remove");
      if (off) return off;
      const got = await op<QueueSnapshot>("remove", chat, { item_id: item.id });
      return got.ok ? { ok: true, value: { done: !got.value.items.some((x) => x.id === item.id), queue: asQueue(got.value) } } : got;
    },
    async steerQueued(chat, item) {
      const off = refuseChat(chat) ?? refuseItem(item, "steer");
      if (off) return off;
      const got = await op<QueueSnapshot & { sent: "steered" | "started" }>("steer", chat, { item_id: item.id }, (b) => isQueue(b) && (b.sent === "steered" || b.sent === "started"));
      if (got.ok) return { ok: true, value: { sent: got.value.sent, queue: asQueue(got.value) } };
      // Where the turn runs on a third machine, a lost reply from there comes back as these two words (RemoteJob.steer).
      if (chat.node && got.problem.kind === "queue" && (got.problem.why === "busy" || got.problem.why === "paused")) {
        return no({ kind: "uncertain", message: "the machine that runs this chat may have taken it" });
      }
      return got;
    },
    pauseQueue: (chat) => move("pause", chat, refuseChat(chat), {}, (q) => q.paused),
    async clearFinished(chat) {
      const got = await readQueue(chat);
      if (!got.ok) return got;
      // One that waits may be over by the time the write lands, so any counts, and so does a row that doesn't say what it is.
      if (got.value.items.some((x) => x.automatic !== false)) {
        return no({ kind: "queue", why: "automatic", message: "Mystical's own updates are in this list, and they stay. Remove yours one by one.", queue: got.value });
      }
      return move("clear-done", chat, null, {}, (q) => !q.items.some((x) => x.status === "done" || x.status === "failed"));
    },
    resumeQueue: (chat) => move("resume", chat, refuseChat(chat), {}, (q) => !q.paused),
    bumpQueued: (chat, item) => move("bump", chat, refuseChat(chat) ?? refuseItem(item, "bump"), { item_id: item.id },
      (q) => q.items.find((x) => x.status === "queued")?.id === item.id),
    cancelQueued: (chat, item) => move("cancel", chat, refuseChat(chat) ?? refuseItem(item, "cancel"), { item_id: item.id },
      (q) => !["running", "queued"].includes(statusOf(q, item) ?? "")),
    retryQueued: (chat, item, { withoutFiles = false } = {}) => move("retry", chat,
      refuseChat(chat) ?? refuseItem(item, "retry") ?? (item.files && !withoutFiles ? bad("its files are gone there: run it without them, or send it anew") : null),
      { item_id: item.id }, (q) => ["running", "queued"].includes(statusOf(q, item) ?? "")),
    moveQueued: (chat, item, to) => move("move", chat,
      refuseChat(chat) ?? refuseChat(to) ?? refuseItem(item, "move") ?? (to.id === chat.id ? bad("it is in that chat already") : null),
      { item_id: item.id, to: to.id }, (q) => statusOf(q, item) === undefined),

    async line(chat) {
      const got = refuseChat(chat) ?? await row<QueueSnapshot>("GET", `?session_id=${chat.id}`, chat, any);
      return got.ok ? { ok: true, value: { ...asQueue(got.value), turn: got.value.turn } } : got;
    },
    async lineAdd(chat, { text, target, requestId, files = [], still }) {
      const off = refuseChat(chat);
      if (off) return off;
      if (!text.trim()) return bad("a queued prompt needs words, files alone won't do");
      if (!/^[A-Za-z0-9_-]{16,64}$/.test(requestId)) return bad("a queued prompt needs an id of its own");
      const images = files.map(toDataUrl), body = { target, prompt: text.trim(), request_id: requestId }, why = refuseFiles(images, { session_id: chat.id, ...body });
      if (why) return bad(why);
      const got = await row<{ item_id: string }>("POST", "", chat, (b) => typeof b.item_id === "string" && !!b.item_id, { ...body, ...(images.length ? { images } : {}) }, still);
      return got.ok ? { ok: true, value: { itemId: got.value.item_id } } : got;
    },
    async lineEdit(chat, item, text) { return text.trim() ? change("rewrite", "rewrite", chat, item, { text: text.trim(), was: item.text }) : bad("empty prompt"); },
    lineRemove: (chat, item) => change("remove", "remove", chat, item),
    lineRetry: (chat, item) => change("retry", "retry", chat, item),
    lineStart: (chat, item) => change("steer", "steer", chat, item, { turn: null }, (b) => b.sent === "started"),
    async lineMove(chat, item, to, target) { return refuseChat(to) ?? (to.id === chat.id ? bad("it is in that chat already") : change("move", "move", chat, item, { to: to.id, target })); },

    async searchChats(words, limit = 12) {
      const q = words.trim();
      if (letters(q) < SEARCH_MIN) return bad(`at least ${SEARCH_MIN} letters`);
      const got = await ask<{ hits: HitWire[]; visible?: unknown }>("GET", `chats-search?q=${word(q)}&limit=${Math.max(1, Math.min(40, Math.trunc(limit) || 12))}`, (b) => Array.isArray(b.hits));
      return got.ok ? { ok: true, value: got.value.hits.map((h) => hit(h, got.value.visible)) } : got;
    },
    async searchChat(chat, words) {
      const q = words.trim();
      if (!isId(chat.id)) return bad("not a chat id");
      if (letters(q) < 2) return bad("at least 2 letters");
      const got = await ask<{ hits: InChatWire[]; visible?: unknown }>("GET", `chat-search?session=${chat.id}&q=${word(q)}`, (b) => Array.isArray(b.hits), undefined, "");
      if (!got.ok) {
        // Its only 409. A 404 is a chat that's gone or a desktop without the search: it doesn't say which.
        return got.problem.kind === "conflict" ? no({ kind: "unavailable", why: "experimental_off", message: got.problem.message }) : got;
      }
      return { ok: true, value: got.value.hits.map((h) => hit({ ...h, session_id: chat.id, project: chat.project, title: chat.title ?? "", at: h.at as number }, h.session_id === undefined || h.session_id === chat.id ? got.value.visible : null)) };
    },
    async history({ archived = false } = {}) {
      const got = await ask<{ sessions: Chat[] }>("GET", `history${archived ? "?archived=1" : ""}`, (b) => Array.isArray(b.sessions));
      return got.ok ? { ok: true, value: got.value.sessions } : got;
    },

    async choices(chat) {
      const agent = chat.agent;
      if (!agent) return bad("which agent this chat runs isn't known here");
      if (agent !== "claude") return no({ kind: "unavailable", why: "app", message: "this app doesn't read what another agent offers: the desktop tells it only together with parts of saved keys and command lines" });
      return { ok: true, value: { agent, models: CLAUDE_MODELS.map((m) => ({ ...m })), modes: [...CLAUDE_MODES], efforts: [...CLAUDE_EFFORTS], defaultMode: null } };
    },
    profiles: () => ask("GET", "profiles", (b) => Array.isArray(b.profiles)),
    async chooseProfile(chat, profile, { confirmed } = {}) {
      const why = profile && !isId(profile.id) ? "not a profile" : profileNeedsWord(profile, confirmed);
      const off = refuseChat(chat) ?? (why ? bad(why) : null)
        // It would want one of that other machine's profiles, and `profiles` lists only this one's.
        ?? (chat.node ? no({ kind: "unavailable" as const, why: "desktop" as const, message: "this chat runs on another machine: pick its profile there" }) : null);
      if (off) return off;
      // A 404 here is the chat, the profile or the route; its own words tell the first two apart.
      const got = await ask<{ session: Chat }>("POST", "session/profile", (b) => b.ok === true && typeof b.session === "object" && b.session !== null,
        { session_id: chat.id, profile_id: profile?.id ?? "" }, "");
      if (!got.ok) return got;
      const now = got.value.session;
      return { ok: true, value: now, ...(confirmed !== true && maybeAsksNothing(now.permission_mode) ? { unconfirmedMode: true as const } : {}) };
    },
    async settings(chatId) {
      if (!isId(chatId)) return bad("not a chat id");
      // The route saves the fields it is sent, so with none it only answers.
      const got = await ask<SettingsWire>("POST", "session/settings", isSettings, { session_id: chatId }, "");
      if (got.ok) return { ok: true, value: asSettings(got.value, true) };
      return got.problem.kind === "uncertain" ? no({ kind: "desktop", message: got.problem.message }) : got; // nothing was written: ask again freely
    },
    async choose(chatId, pick) {
      if (!isId(chatId)) return bad("not a chat id");
      const [field, value] = "model" in pick ? ["model", pick.model] as const
        : "effort" in pick ? ["effort", pick.effort ?? ""] as const : ["permission_mode", pick.permissionMode] as const;
      if (field !== "effort" && !value.trim()) return bad("nothing picked");
      if ("permissionMode" in pick && ASKS_NOTHING.has(pick.permissionMode) && pick.confirmed !== true) return bad("commands run without asking in this mode, and waiting cards may be allowed: confirm it first");
      if ("permissionMode" in pick && ASKS_NOTHING.has(pick.permissionMode)) {
        const stop = await helpersWait(chatId, pick.turn);
        if (stop) return stop;
      }
      const got = await ask<SettingsWire>("POST", "session/settings", isSettings,
        { session_id: chatId, [field]: value, pick: field }, "");
      if (!got.ok) return got;
      const v = got.value;
      // An effort it doesn't know is cleared there with a 200 (normalize_model_effort).
      return { ok: true, value: asSettings(v, value === "" || v[field] === value) };
    },

    async file(path) {
      if (!wire.bytes) return no({ kind: "unavailable", why: "app", message: "this build can't fetch files yet" });
      const got = await wire.bytes(`attachment?path=${word(path)}`, FILE_READ_MAX);
      if (!got.ok) return got;
      return "base64" in got.value && /^(image|video)\//.test(got.value.contentType) ? { ok: true, value: { mime: got.value.contentType, base64: got.value.base64 } }
        : no({ kind: "desktop", message: "an answer this app can't read" });
    },
  };
}

/**
 * What became of a queued prompt whose answer was lost, by reading only.
 * looks_queued: a row that wasn't there has the same words, whatever its state. not_seen: no
 * such row now. It can still arrive, or was sent and cleared away, so ask the person.
 */
export type QueuedFate = { state: "looks_queued"; item: QueueItem } | { state: "not_seen" } | { state: "unknown"; problem: ControlProblem };
export async function checkQueued(c: SessionControls, chat: QueueChat, text: string, knownItems: readonly string[]): Promise<QueuedFate> {
  const got = await c.queue(chat);
  if (!got.ok) return { state: "unknown", problem: got.problem };
  const item = got.value.items.find((x) => !knownItems.includes(x.id) && x.text.trim() === text.trim());
  return item ? { state: "looks_queued", item } : { state: "not_seen" };
}
