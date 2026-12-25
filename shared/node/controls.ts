/**
 * A chat's other controls: the prompt queue, search, models and settings, files read back.
 *
 * Reached as `app.desktop(id).controls`. Every call goes to the one route a desktop has for
 * it, once. There is no second way to anything here: when a desktop lacks a route the
 * answer is "unavailable", and a device without the access gets "access", also for its own
 * chats. As of 89bc66d1 the queue, both searches and the history need `admin`; files,
 * models and settings work at `run` in the phone's own chats.
 *
 * 200 isn't always yes. The desktop answers 200 with the queue as it is when a remove or a
 * reorder did nothing, so `done` is read off that queue. After an "uncertain" the thing to
 * do is `queue()`, or `checkQueued`; nothing here sends again by itself.
 */
import { refuseFiles, toDataUrl, type Attachment } from "./attach.ts";
import type { Problem } from "./client.ts";
import type { LinkBytes, Method } from "./link.ts";
import type { Chat, ErrorBody } from "./wire.ts";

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
}
export interface QueueSnapshot {
  session_id: string;
  /** Goes up with every change. */
  seq: number;
  /** Nothing starts by itself while true. Someone at the desktop paused it, or a restart did. */
  paused: boolean;
  items: QueueItem[];
}

interface HitWire { session_id: string; title: string; project: string | null; at: number; snippet: string; turn?: string; kind?: HitKind; seq?: number | null }
interface InChatWire { turn: string; kind: HitKind; seq: number | null; snippet: string; at?: number }
export type HitKind = "prompt" | "text" | "result" | "steer";

export interface Option { id: string; label: string }
interface StateWire { models: Option[]; permission_mode: string }
export interface Profile { id: string; name: string; agent: string; account: string; model: string; mode: string; effort: string }
export interface Profiles { profiles: Profile[]; default?: string | null; project_defaults: Record<string, string>; providers?: { id: string; label: string }[] }
interface AgentOption { value: string; name: string }
interface AgentsWire {
  presets: { id: string; label: string; modes?: AgentOption[]; default_mode?: string | null }[];
  /** By "<agent>|<account id>": what that agent last said it offers. */
  options: Record<string, { model: AgentOption[]; mode: AgentOption[]; effort: AgentOption[]; efforts?: Record<string, string[]> }>;
}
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
  /** What a chat with no mode of its own runs in. */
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
  /** `confirmed` for a mode in ASKS_NOTHING: such a pick also allows the cards that wait right now. */
  | { permissionMode: string; confirmed?: boolean };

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

  /** The newest hit of each chat. Needs admin and three letters. */
  searchChats(words: string, limit?: number): Promise<ControlResult<SearchHit[]>>;
  /** Every hit in one chat, prompts first. Needs admin, two letters, and Experimental on there. */
  searchChat(chat: Pick<Chat, "id" | "project" | "title">, words: string): Promise<ControlResult<SearchHit[]>>;
  /** Across projects, archived ones too when asked. Needs admin; `chats` needs only work. */
  history(opts?: { archived?: boolean }): Promise<ControlResult<Chat[]>>;

  /** What this chat can be set to. Pass the row of `chats` or `createChat`: the chat in a ChatPage has no `agent`. */
  choices(chat: Pick<Chat, "agent"> & { account?: string }): Promise<ControlResult<Choices>>;
  profiles(): Promise<ControlResult<Profiles>>;
  /** Saved on the chat for its next turns. A model or mode also reaches the turn that runs, a moment later. */
  choose(chatId: string, pick: Pick1): Promise<ControlResult<Settings>>;

  /** A picture or video by its path in a turn's `attachments` or an event's `images`. "unavailable" until native has `bytes`. */
  file(path: string): Promise<ControlResult<{ mime: string; base64: string }>>;
}

/** Claude Code's own, which no route lists. Other agents bring theirs. */
export const CLAUDE_MODES: readonly Option[] = [
  { id: "default", label: "Ask first" }, { id: "acceptEdits", label: "Accept edits" }, { id: "plan", label: "Plan" },
  { id: "auto", label: "Auto" }, { id: "dontAsk", label: "Don't ask" }, { id: "bypassPermissions", label: "Bypass" }];
export const CLAUDE_EFFORTS: readonly Option[] = ["low", "medium", "high", "xhigh", "max"].map((id) => ({ id, label: id }));
/** Modes in which commands run without a card. */
export const ASKS_NOTHING: ReadonlySet<string> = new Set(["bypassPermissions", "full-access", "yolo"]);
export const SEARCH_MIN = 3;
export const FILE_READ_MAX = 16 * 1024 * 1024;

/** What each control needs, for drawing. The desktop decides again on every call. */
export function controlRights(level: string): { queue: boolean; search: boolean; history: boolean; files: boolean; settings: boolean } {
  const admin = level === "admin";
  return { queue: admin, search: admin, history: admin, files: true, settings: true };
}

const isId = (s: string): boolean => /^[A-Za-z0-9_-]{1,64}$/.test(s);
const no = <P extends ControlProblem>(problem: P): { ok: false; problem: P } => ({ ok: false, problem });
const bad = (message: string) => no({ kind: "invalid", message });
/** encodeURIComponent throws on half an emoji. */
const word = (s: string): string => encodeURIComponent([...s].map((c) => (/^[\ud800-\udfff]$/.test(c) ? "\ufffd" : c)).join(""));
const isQueue = (b: Record<string, unknown>): boolean => Array.isArray(b.items) && typeof b.seq === "number" && typeof b.paused === "boolean";
const asQueue = ({ session_id, seq, paused, items }: QueueSnapshot): QueueSnapshot => ({ session_id, seq, paused, items });

/** How controls reach the desktop: client.ts's one request, and native's bytes where it has them. */
export interface ControlWire {
  nodeId: string;
  /** `status` and `body` as they came for a refusal, so a route's own words can be read. */
  ask<T>(method: Method, sub: string, check: (b: Record<string, unknown>) => boolean, body?: unknown):
    Promise<{ ok: true; value: T } | { ok: false; problem: Problem; status?: number; body?: unknown }>;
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
  /**
   * The queue's routes ask for admin and look no further: unlike POST run they'd take a prompt
   * for a third machine's chat that is only copied there. Not from this app.
   */
  const refuseChat = (c: QueueChat) => !isId(c.id) ? bad("not a chat id")
    : c.mirror || (c.origin ?? "").startsWith("mirror:") ? no({ kind: "access" as const, message: "that chat lives on another machine" }) : null;
  const refuseItem = (it: QueueItem, op: RowOp) => !isId(it.id) ? bad("not a queued prompt")
    : it.can === undefined ? no({ kind: "unavailable" as const, why: "desktop" as const, message: "that desktop doesn't say what its queue takes" })
    : it.can.includes(op) ? null
    : no({ kind: "queue" as const, why: it.automatic ? "automatic" : "gone", message: it.automatic ? "Mystical queued that one itself" : "that prompt doesn't take this now", queue: null });
  const op = <T>(name: string, chat: QueueChat, body: object, check = isQueue) =>
    ask<T>("POST", `queue/${name}`, check, { session_id: chat.id, ...body });
  const hit = (h: HitWire): SearchHit => ({
    nodeId: wire.nodeId, chatId: h.session_id, project: h.project ?? null, title: h.title ?? null, snippet: h.snippet, at: h.at ?? null, kind: h.kind ?? null,
    message: h.turn ? { nodeId: wire.nodeId, project: h.project ?? null, chatId: h.session_id, turnId: h.turn, seq: h.seq ?? null } : null,
  });
  const letters = (s: string) => [...s].length;

  return {
    async queue(chat) {
      const got = refuseChat(chat) ?? await ask<QueueSnapshot>("GET", `queue?session=${chat.id}`, isQueue);
      return got.ok ? { ok: true, value: asQueue(got.value) } : got;
    },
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

    async searchChats(words, limit = 12) {
      const q = words.trim();
      if (letters(q) < SEARCH_MIN) return bad(`at least ${SEARCH_MIN} letters`);
      const got = await ask<{ hits: HitWire[] }>("GET", `chats-search?q=${word(q)}&limit=${Math.max(1, Math.min(40, Math.trunc(limit) || 12))}`, (b) => Array.isArray(b.hits));
      return got.ok ? { ok: true, value: got.value.hits.map(hit) } : got;
    },
    async searchChat(chat, words) {
      const q = words.trim();
      if (!isId(chat.id)) return bad("not a chat id");
      if (letters(q) < 2) return bad("at least 2 letters");
      const got = await ask<{ hits: InChatWire[] }>("GET", `chat-search?session=${chat.id}&q=${word(q)}`, (b) => Array.isArray(b.hits), undefined, "");
      if (!got.ok) {
        // Its only 409. A 404 is a chat that's gone or a desktop without the search: it doesn't say which.
        return got.problem.kind === "conflict" ? no({ kind: "unavailable", why: "experimental_off", message: got.problem.message }) : got;
      }
      return { ok: true, value: got.value.hits.map((h) => hit({ ...h, session_id: chat.id, project: chat.project, title: chat.title ?? "", at: h.at as number })) };
    },
    async history({ archived = false } = {}) {
      const got = await ask<{ sessions: Chat[] }>("GET", `history${archived ? "?archived=1" : ""}`, (b) => Array.isArray(b.sessions));
      return got.ok ? { ok: true, value: got.value.sessions } : got;
    },

    async choices(chat) {
      const agent = chat.agent;
      if (!agent) return bad("which agent this chat runs isn't known here");
      if (agent === "claude") {
        const got = await ask<StateWire>("GET", "state", (b) => Array.isArray(b.models));
        return got.ok ? { ok: true, value: { agent, models: got.value.models, modes: [...CLAUDE_MODES], efforts: [...CLAUDE_EFFORTS], defaultMode: got.value.permission_mode ?? null } } : got;
      }
      const got = await ask<AgentsWire>("GET", "acp/agents", (b) => Array.isArray(b.presets) && typeof b.options === "object" && b.options !== null);
      if (!got.ok) return got;
      const has = got.value.presets.find((p) => p.id === agent);
      const said = got.value.options[`${agent}|${chat.account ?? ""}`];
      const list = (xs?: AgentOption[]) => (xs ?? []).map((x) => ({ id: x.value, label: x.name }));
      return { ok: true, value: { agent, models: list(said?.model), modes: list(has?.modes ?? said?.mode), efforts: list(said?.effort), defaultMode: has?.default_mode ?? null } };
    },
    profiles: () => ask("GET", "profiles", (b) => Array.isArray(b.profiles)),
    async choose(chatId, pick) {
      if (!isId(chatId)) return bad("not a chat id");
      const [field, value] = "model" in pick ? ["model", pick.model] as const
        : "effort" in pick ? ["effort", pick.effort ?? ""] as const : ["permission_mode", pick.permissionMode] as const;
      if (field !== "effort" && !value.trim()) return bad("nothing picked");
      if ("permissionMode" in pick && ASKS_NOTHING.has(pick.permissionMode) && pick.confirmed !== true) return bad("this mode allows everything, also what waits now: confirm it first");
      const got = await ask<SettingsWire>("POST", "session/settings", (b) => b.ok === true && "model" in b && "permission_mode" in b && "effort" in b,
        { session_id: chatId, [field]: value, pick: field }, "");
      if (!got.ok) return got;
      const v = got.value;
      // An effort it doesn't know is cleared there with a 200 (normalize_model_effort).
      return { ok: true, value: { model: v.model, permissionMode: v.permission_mode, effort: v.effort, overrides: v.overrides ?? [], applied: value === "" || v[field] === value } };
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
