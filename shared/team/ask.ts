/** What a person asks for, always with the thing as they saw it, and the plan that is made of it. */
import type { ControlProblem, Level } from "../node/index.ts";
import type { AgentRow, ChatBrief, GitSays, HelpersRule, Message, TeamConfig } from "./wire.ts";

export type TeamProblem =
  | ControlProblem
  /** The desktop's Experimental switch is off, and helpers with it. */
  | { kind: "off"; message: string }
  /** The app holds this chat: a flow, a profile or a mode there is unsettled. Nothing was sent. */
  | { kind: "blocked"; message: string }
  /** It isn't what the person saw any more. Nothing was sent. */
  | { kind: "changed"; message: string };
export type TeamResult<T> = { ok: true; value: T } | { ok: false; problem: TeamProblem };

/** The chat it is seen from. A helper's own id opens the team it is in. */
export interface At { chatId: string }

export interface Board {
  nodeId: string; desktop: string; level: Level;
  /** The chat whose team this is. */
  chatId: string;
  /** Null at "work": the desktop doesn't tell. */
  chat: ChatBrief | null;
  /** "look": this phone's access shows the agents and nothing else. "off": the Experimental switch. */
  team: { state: "on"; config: TeamConfig; messages: Message[] } | { state: "off" } | { state: "look" };
  main: AgentRow | null;
  rows: AgentRow[];
  /**
   * Its turns run on another machine, or it is only a copy of a chat there. `told` false: that machine
   * gave no agents, and the desktop doesn't say whether there are none or it wasn't reached.
   */
  away: { how: "node" | "copy"; told: boolean } | null;
  /** What runs, by session: the turn to stop. Null: couldn't be read. */
  jobs: Record<string, string> | null;
}
/** What happened to one of Claude's own agents, so far. */
export interface Activity { status: string; brief: string; lines: { kind: "say" | "tool" | "error"; text: string }[]; cursor: number }
/** What a chat's helpers get, read where it is kept. Null: not told. */
export interface Rules { board: Board; git: GitSays | null; projectGit: GitSays | null; /** The project's helper profile; "" when there is none. */ helperProfile: string | null; names: Record<string, string> }

export interface One { id: string; name: string }
export type LimitChange =
  | { key: "helpers"; from: HelpersRule; to: HelpersRule }
  | { key: "max_agents" | "max_hops" | "per_account"; from: number; to: number };

export type Ask =
  | { do: "message"; to: One; text: string }
  /** `seen`: everyone it goes to, main too. */
  | { do: "message-all"; seen: readonly One[]; text: string }
  | { do: "hold" }
  /** `seen`: the held messages that go out. */
  | { do: "release"; seen: readonly Message[] }
  | { do: "edit"; seen: Message; text: string }
  | { do: "drop"; seen: Message }
  /** `job`: the turn that was running. A later one isn't stopped by it. */
  | { do: "stop"; who: One; job: string }
  | { do: "stop-all" }
  | { do: "limit"; change: LimitChange };

/** An agent that works because of this. */
export interface Runs {
  id: string; name: string;
  /** "turn": a new one starts. "into": it lands in the one that runs. */
  when: "turn" | "into";
  agent: string; account: string | null;
  /** What it may do without asking. Null: the desktop doesn't say. */
  mode: string | null;
  /** Commits and pushes, which the mode doesn't decide. Null: not told, as for one on another machine: that one's setting holds. */
  git: GitSays | null;
  /** Its turns run on another machine. */
  away: boolean;
  /** Where a turn of it starts, on this desktop: the folder stored with its chat, and not the one its commands went to since. Null: not told, or on another machine. */
  folder: string | null;
  /** Where its commands last ran, when that is another one. A turn starts there only once `folder` is gone. */
  last: string | null;
  /** Claude's own tools by name, and every other rule only counted: its words can be a command, a path or a key. Null: not told. */
  toolsOff: readonly string[] | null;
  /** Another number when any of those rules changed. Says nothing about them. */
  toolsMark: number | null;
}
/** Words that an agent gets because of this, whole, so nothing starts that nobody could read. */
export interface Prompt { head: string; text: string }
export interface Plan {
  readonly at: At; readonly ask: Ask;
  readonly nodeId: string; readonly desktop: string;
  readonly chatId: string; readonly title: string | null;
  /** What it acts on. Two plans with one target wait for each other. */
  readonly target: string;
  readonly runs: readonly Runs[];
  /** What goes out, or can start by itself after it, besides the person's own words. */
  readonly prompts: readonly Prompt[];
  /** Facts of this very case a person has to read first. */
  readonly cares: readonly string[];
  /** An agent may work without asking, or nobody can say: that takes a yes of its own. */
  readonly needsFree: boolean;
  readonly seal: string;
}
export interface Yes { confirmed: true; free?: boolean }
export interface Done { notes: string[]; /** Taken, and then given to nobody. */ lost?: true }
/** What a look found after a lost answer. Even "looks_done" may be somebody else's doing. */
export type Fate = { state: "looks_done"; note?: string } | /** It is there, and nobody got it. */ { state: "lost"; note: string } | { state: "not_seen" } | { state: "unknown"; message: string };
/**
 * Whether the app holds a chat: a reason in words, or null. The same shape as modes.blocked of the
 * session controls, so the app gives one function that asks its flow, profile and mode holds. It has to
 * answer at once, since it is asked again right before the one request.
 */
export type StartGuard = (nodeId: string, chatId: string) => string | null;
/**
 * Whether what the main chat gets, or lets start, works in the folder that chat is known to be in: why not, or null.
 * `queued`: a turn of its own starts. That desktop starts it through its queue, which names no folder.
 */
export type FolderCheck = (chatId: string, queued: boolean) => Promise<string | null>;
/** Round the one request, with the chats it makes work: what may not change meanwhile waits for it. It has to call `act` at once. */
export type Carry = <T>(chatIds: readonly string[], act: () => Promise<T>) => Promise<T>;
