/**
 * What a desktop really sends and takes on the routes a phone uses first.
 *
 * Read from the source at 75978168 (bridge/dashboard/server.py, runner.py, store.py) and
 * from the pairing work at 89bc66d1, which adds only `network` and `addresses` to
 * /node/info. Fields the first milestone doesn't use are left out, not renamed: every
 * object here can carry more than its type says. Nothing proposed is in this file; that
 * is proposed.ts.
 */
import type { HelperTarget } from "./helpers.ts";

export type Level = "run" | "work" | "admin";
/** What a desktop lets this device in over. "both" is lan and tailscale, never Cloudflare. */
export type Network = "off" | "lan" | "tailscale" | "both" | "cloudflare";

/** GET /node/info. `network` and `addresses` are absent from an older desktop. */
export interface NodeInfo {
  id: string;
  name: string;
  level: Level;
  network?: Network;
  addresses?: { lan?: string; tailscale?: string };
}

/** GET projects. A project's key is its path from the projects folder: "/shop". */
export interface Projects {
  projects: string[];
  names: Record<string, string>;
  hidden: string[];
  remotes: Record<string, string>;
}

/**
 * A row of GET sessions, and the answer to POST sessions. The `session` of a ChatPage is
 * the stored row instead: no `agent`, `asked`, `mirror`, `branch` or `missing`, and `node` null for
 * this desktop. Its `permission_mode` is null where a profile or the desktop's fallback decides,
 * so the mode to show is the list row's. Keep that row next to the page.
 */
export interface Chat {
  id: string;
  title: string | null;
  project: string;
  /** Who made it: "dashboard", "vscode", "node:<device id>", … */
  origin?: string | null;
  /** A list's row and a brief say both of every chat, null of an ordinary one. Read by shared/deviceRuns only. */
  device?: unknown;
  team?: unknown;
  /** Another machine's chat, only copied here. This desktop won't let a device drive it. */
  mirror?: { node: string; origin?: string | null; project?: string };
  /** The machine its turns run on, when that isn't this desktop. In a ChatPage it is the stored JSON text, whose `id` is "" for a chat that came back. */
  node?: string | null;
  created?: number;
  updated: number;
  asked?: number | null;
  archived: number;
  branch?: string;
  /** What newer desktops say beside the two (bridge/paired_titles.py at cf0b8565). False: Mystical wrote those words for an agent, so `title` is "untitled", and
   *  `branch`, which is always exact, isn't to be drawn or searched (titles.ts). Anything else, true too, brings nothing out. */
  title_visible?: boolean;
  branch_visible?: boolean;
  missing?: boolean;
  model?: string | null;
  permission_mode?: string | null;
  effort?: string | null;
  agent?: string;
  /** The agent's login it runs on, "" for the default. */
  account?: string;
  profile_id?: string | null;
  /** What was set by hand in this chat, over its profile. */
  overrides?: string[];
}

/**
 * GET sessions. `stale`: the saved list of the last run, while the real one is built. Ask again.
 * `old_tasks`: chats of Butlers' tasks unused for 30 days, whose Butler is still in `sessions` (_sessions_payload at
 * cc07d702). Left out when there are none. The desktop shows them under that Butler and in no other list.
 */
export interface Chats { sessions: Chat[]; old_tasks?: Chat[]; stale?: boolean }

export interface Turn {
  id: string;
  seq: number;
  prompt: string;
  status: "running" | "done" | "error";
  started: number;
  elapsed: number | null;
  cost: number | null;
  sent_by?: string | null;
  /** Why, for a prompt that Mystical sent by itself. */
  sent_why?: string | null;
  /** What ran it: null for Claude on its default login, "claude:1", "acp:codex". Left out by a row this phone made itself. */
  runtime?: string | null;
  /** Why it failed, with status "error" only. For endingOf() of shared/turnOutcomes: `detail` can be an exception's own text, so it is never shown. */
  outcome?: { code?: string; label?: string; detail?: string; agent?: string } | null;
  /** Paths on the desktop of the files sent with the prompt. Kept there about a week. */
  attachments?: string[];
  /** The outline, on a read with `tail` only. */
  sum?: { answer: string; tools: number; ended: number | null; marks: unknown[] };
}

export interface QuestionOption { label: string; description?: string; preview?: string }
export interface Question { question: string; header: string; options: QuestionOption[]; multiSelect?: boolean }
export interface QuestionAnswer { header: string; labels: string[]; notes?: string }
export type AllowScope = "turn" | "chat";
export interface CommandMeta { complete: boolean; digest: string; cwd?: string; reason?: string; ask?: string; masked?: boolean; argv?: boolean }

/** One entry of a job's `pending`: the only place a card to answer comes from. */
export interface Card {
  request_id: string;
  /** "permission", "question", "secret", or a word a newer desktop made up. */
  kind: string;
  tool_name?: string;
  summary?: string;
  detail?: string;
  /** Meaning of `complete: false`: the text shown isn't the whole command. Say so before an Allow. */
  cmd?: CommandMeta;
  unclear?: boolean;
  input?: Record<string, unknown>;
  /** Only on a spawn_on_node card. Read it with helperCard(), which checks it. */
  target?: HelperTarget;
  scopes?: AllowScope[];
  questions?: Question[];
  at?: number;
}

/**
 * The events the first milestone draws. There are 39 types; the rest arrive as
 * UnknownEvent and deserve a plain line, since dropping them hides work.
 */
export type KnownEvent =
  | { type: "text"; text: string }
  | { type: "thinking"; ms?: number; text?: string }
  | { type: "tool"; name: string; summary: string; id?: string; detail?: string; agent?: { type?: string; title?: string } }
  | { type: "tool_done"; id?: string; ms?: number; output?: string; is_error?: boolean; patch?: string[]; stat?: string; images?: string[] }
  | { type: "result"; result: string; cost: number; elapsed: number; is_error?: boolean }
  | { type: "error"; message: string }
  | { type: "stopped" }
  | { type: "steer"; text: string; images?: string[]; sent_by?: string }
  | { type: "log"; src: string; label?: string; text: string; error?: boolean }
  | { type: "permission"; request_id: string; tool_name: string; summary: string; detail?: string; cmd?: CommandMeta; unclear?: boolean; target?: HelperTarget; scopes?: AllowScope[] }
  | { type: "permission_resolved"; request_id: string; behavior: "allow" | "deny"; scope?: AllowScope; images?: string[] }
  | { type: "question"; request_id: string; questions: Question[] }
  | { type: "question_answered"; request_id: string; answers: QuestionAnswer[]; sent_by?: string; images?: string[] }
  | { type: "background"; id: string; state: "running"; kind: "command" | "monitor"; text: string; command: string }
  | { type: "background_done"; id: string; state: string; text: string }
  | { type: "retry"; attempt: number; max: number; delay_ms: number; error: string };
export interface UnknownEvent { type: string; [field: string]: unknown }
export type RunEvent = KnownEvent | UnknownEvent;
/** An event as the chat keeps it. `seq` counts the whole chat; a job's cursor counts another list. */
export type StoredEvent = RunEvent & { seq: number; turn_id: string; at: number };

const KNOWN = new Set(["text", "thinking", "tool", "tool_done", "result", "error", "stopped", "steer", "log", "permission",
  "permission_resolved", "question", "question_answered", "background", "background_done", "retry"]);
export const isKnown = (e: RunEvent): e is KnownEvent => KNOWN.has(e.type);

/** GET sessions/<id>. All turn rows every time; events from the cursor on, or the last turns with `tail`. */
/** GET butler?session=<chat>&cards=<seq>: what that Butler did, from that place on, 200 at most. `now`: the desktop's clock, epoch seconds. */
export interface BetweenCards { cards: { seq: number; turn: string; at: number; [field: string]: unknown }[]; now: number }

export interface ChatPage {
  session: Chat;
  turns: Turn[];
  events: StoredEvent[];
  next_cursor: number;
  now: number;
  boot?: string | null;
  has_older?: boolean;
  /** The `before` of the page of older turns. */
  oldest_seq?: number | null;
  tail_from?: string | null;
}

/** GET run/<job>, and the answer to respond, interrupt and steer. */
export interface Run {
  /** "done" can go back to "running": a background command can wake the agent. Only `exited` ends it. */
  status: "running" | "done" | "error";
  now: number;
  events: RunEvent[];
  next_cursor: number;
  pending: Card[];
  boot: string | null;
  waiting: boolean;
  exited: boolean;
  /** Only while not running. */
  result?: string | null;
  cost?: number | null;
  elapsed?: number | null;
}
export interface Answered extends Run { noted: boolean }

/** GET running (needs admin): what each busy chat is doing. */
export interface Running {
  jobs: { session_id: string; job_id: string; project: string | null; title: string | null; started: number;
    activity: { state: string; kind?: string; label: string; tools: number } }[];
  awaiting: { session_id: string; kind: "question" | "permission" }[];
  status: Record<string, { state: string; kind: string | null; source: string; label: string }>;
}

/** POST run. `held`: 200 with nothing started, because the prompt may belong in another chat. */
export type RunAnswer = { job_id: string; session_id: string } | { suggest_new: true; reason: string; suggested_title: string };

/** Why a signed request got 401. Only "unpaired" says the desktop removed this phone. */
export type RefusalWhy = "unpaired" | "network" | "clock" | "signature";
export interface ErrorBody { error?: string; why?: string; network?: Network }
