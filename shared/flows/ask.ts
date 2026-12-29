/** What a person asks for, always with the thing as they saw it, and the plan that is made of it. */
import type { ControlProblem } from "../node/index.ts";
import type { ChatBrief, ChatPlan, Council, Flow, FlowAnswer, FlowSettings, GitSays, Goal, Offer, PartSet, SpinCard, SpinOffs, Task, TaskKind, WorkList } from "./wire.ts";

export type FlowProblem =
  | ControlProblem
  /** The desktop's Experimental switch is off, and this with it. */
  | { kind: "off"; message: string }
  /** It would start work that can't be read or listed from here, so it stays with the desktop. Nothing was sent, and no later try helps. */
  | { kind: "desktop_only"; message: string }
  /** It isn't what the person saw any more. Nothing was sent. */
  | { kind: "changed"; message: string };
export type FlowResult<T> = { ok: true; value: T } | { ok: false; problem: FlowProblem };

/** The chat everything is seen from. The work list is that of its project. */
export interface At { chatId: string }

/** What a chat's tab shows. Each part was read by itself, so one that fails hides no other. */
export interface Board {
  nodeId: string; desktop: string;
  chat: ChatBrief;
  /** A turn runs, or waits for an answer. Null: not known. */
  busy: boolean | null;
  experimental: boolean;
  flow: FlowResult<FlowAnswer>;
  settings: FlowResult<FlowSettings>;
  council: FlowResult<Council>;
  offer: FlowResult<Offer | null>;
  git: FlowResult<GitSays>;
  list: FlowResult<WorkList>;
  spin: FlowResult<SpinOffs>;
}

/** One switch, as it was and as it should be. The desktop keeps them for all its chats. */
export type SettingChange =
  | { key: "on" | "autopick" | "smartzone"; from: boolean; to: boolean }
  | { flow: string; key: "on" | "next" | "tickets" | "approve"; from: boolean; to: boolean }
  | { flow: string; key: "step"; step: string; from: boolean; to: boolean };

export type Ask =
  /** `by` is always "you" from here: this app guesses no flow. `preset`: with the flow's own model, mode and effort, for this prompt only. `replaces`: the unfinished flow the person saw. */
  | { do: "flow"; flow: string; prompt: string; bold: boolean; preset: boolean; replaces: Flow | null }
  /** The review an agent offered: an ordinary prompt in the same chat. */
  | { do: "offer"; seen: Offer }
  /** `to` "": pass over all that is left. */
  | { do: "step"; seen: Flow; to: string }
  | { do: "next"; seen: Flow; on: boolean }
  | { do: "pass-review"; seen: Flow }
  /** The only thing about parts that starts nothing, now or later. The rest is the desktop's: no route gives a phone their text. */
  | { do: "set"; act: "decline"; seen: PartSet }
  | { do: "council"; act: "run" | "stop" | "more" | "side" | "fix" | "advice"; seen: Council; /** The finding, for side and fix. */ key?: string }
  | { do: "goal"; act: "set"; seen: Goal | null; text: string }
  | { do: "goal"; act: "edit"; seen: Goal; text: string }
  | { do: "goal"; act: "clear" | "done" | "keep"; seen: Goal }
  | { do: "plan"; act: "whole"; seen: ChatPlan; text: string }
  | { do: "plan"; act: "ask"; seen: ChatPlan; step: string; text: string }
  | { do: "plan"; act: "sooner" | "skip" | "task"; seen: ChatPlan; step: string }
  | { do: "spin"; act: "start" | "park"; seen: SpinCard; rows: readonly number[] }
  | { do: "follow"; seen: SpinCard; on: boolean }
  | { do: "task-add"; title: string; detail: string }
  | { do: "task-edit"; seen: Task; title: string; detail: string; depends_on: readonly string[] }
  | { do: "task-state"; seen: Task; state: "todo" | "done" | "dropped" }
  | { do: "task-remove"; seen: Task }
  /** `order`: the ids that wait, as they should stand. */
  | { do: "task-move"; seen: Task; order: readonly string[] }
  | { do: "task-start"; seen: Task; kind: TaskKind }
  | { do: "refine"; seen: Task; text: string }
  | { do: "refine-use"; seen: Task; at: number }
  | { do: "setting"; change: SettingChange };

/** Whose name and login an agent works under. Its files, git identity and tools are always the desktop's own. */
export interface As {
  agent: string;
  /** The agent profile's name, or null for none. */
  profile: string | null;
  /** Which login, as the desktop calls it. "": its own. Null: not told. */
  account: string | null;
}
/** An agent that will work because of this. */
export interface Runs {
  where: "chat" | "new";
  /** How many chats, when that can be told. */
  count: number | null;
  /** What it may do without asking. Null: the desktop doesn't say beforehand. */
  mode: string | null;
  /** Null: not known. */
  as: As | null;
  /** On that desktop this flow builds its parts without asking, and nobody can read them here first. */
  unread?: true;
  /** Commits and pushes, which the mode doesn't decide. Null: not known. */
  git: GitSays | null;
  when: "now" | "after-turn" | "waits" | "maybe";
}
/** Another task that this lets go, because somebody pressed its Start before. */
export interface Wake { id: string; title: string; kind: string | null; /** It may, rather than will. */ maybe: boolean }

export interface Plan {
  readonly at: At; readonly ask: Ask;
  readonly nodeId: string; readonly desktop: string; readonly chat: ChatBrief;
  /** The project's folder name, for what is about its list. */
  readonly project: string;
  /** What it acts on. Two plans with one target wait for each other. */
  readonly target: string;
  readonly runs: Runs | null;
  readonly wakes: readonly Wake[];
  /** Facts of this very case a person has to read first. */
  readonly cares: readonly string[];
  /** An agent may work without asking, or nobody can say: that takes a yes of its own. */
  readonly needsFree: boolean;
  /** Only with a flow: what the desktop does when flows go off between its check and the start. */
  readonly fallback: Fallback | null;
  readonly seal: string;
}
/** No flow starts, the answer is the same, and these very words run once as an ordinary prompt. */
export interface Fallback {
  words: string;
  /** The mode of that one turn: the preset's, also in a chat that is stricter. */
  first: string;
  /** The chat's own, before and after. */
  later: string;
  /** That turn may do more than the chat lets it, or anything at all. A yes to the flow doesn't cover it: it takes `plain`. */
  elevated: boolean;
}
export interface Yes { confirmed: true; free?: boolean; /** To `fallback`, when it is elevated. */ plain?: boolean }
export interface Done {
  /** The chat to look at now. */
  chatId: string | null;
  /** What came out otherwise than asked. Show every one. */
  notes: string[];
}
/** What a look found after a lost answer. Even "looks_done" may be somebody else's doing. */
export type Fate = { state: "looks_done"; chatId: string | null; /** What came out otherwise than asked. */ notes?: string[] } | { state: "not_seen" } | { state: "unknown"; message: string };
