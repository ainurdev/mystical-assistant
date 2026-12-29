/**
 * What a desktop sends on the routes behind flows, parts, the council, goals, plans, the work
 * list and spin-offs. Read from the source at 89bc66d1 (bridge/paths.py, flowsettings.py,
 * tickets.py, council.py, goals.py, worklist.py, chatplan.py, workrefine.py, spinoffs.py) and
 * held to its real answers by contract/flows/answers.json. Fields no screen uses are left out.
 *
 * Four lists look alike and aren't: a flow's steps belong to a chat, parts belong to a flow, a
 * plan is what one agent means to do, and the work list belongs to the project.
 */

/** Every route here needs `admin`. Only `POST run` is open to less, and this folder never calls it itself. */
export const FLOW_ROUTES: readonly { method: "GET" | "POST"; path: string }[] = [
  ...["session/brief", "sessions/<id>", "running", "git-level", "experimental", "flow", "flows", "council/<id>", "worklist", "spinoffs", "profiles"].map((path) => ({ method: "GET" as const, path })),
  ...["flow/step", "flow/auto", "flow/review", "flows", "tickets/decline", "council/<id>",
    "sessions/<id>/goal", "sessions/<id>/goal/act", "worklist/add", "worklist/update", "worklist/remove", "worklist/reorder", "worklist/start",
    "worklist/refine/send", "worklist/refine/accept", "worklist/plan/whole", "worklist/plan/ask", "worklist/plan/sooner", "worklist/plan/skip", "worklist/plan/task",
    "spinoffs/start", "spinoffs/park", "spinoffs/follow", "route"].map((path) => ({ method: "POST" as const, path })),
];

export type StepWho = "you" | "auto";
/** [step, its skill, who it waits for]. */
export type StepRow = [step: string, skill: string | null, who: StepWho];
/** GET flow, `flow`. `path` is a flow's id, with "-here" for one that builds in one chat, or "one" for a single skill. */
export interface Flow {
  path: string;
  /** Who picked it: "you", "guess" (the desktop's box, as somebody typed) or "claude". A newer desktop may say more. */
  by: string;
  why: string;
  /** Seconds since the epoch. Two flows of one chat never share it, so it tells this one from its replacement. */
  at: number;
  end: number | null;
  skill: string | null;
  done: string[];
  skipped: string[];
  /** The step that comes. `started` false: it waits, for you or for the turn to end. */
  next: { station: string; turn_id: string; started: boolean } | null;
  /** NEXT as this chat has it: its steps start by themselves. */
  auto: boolean;
  branch: string | null;
  base: string | null;
  /** The design step makes a Bold run. */
  bold: boolean;
  stations: StepRow[];
}
export type PartStatus = "queued" | "running" | "done" | "fix" | "missing" | "yours" | "retry" | (string & {});
export interface PartRow { status: PartStatus; title: string; blocked_by: string[]; branch: string; session_id: string; why?: string }
export type SetStatus = "approve" | "building" | "merging" | "merged" | "fix" | "stopped" | (string & {});
/** GET flow, `set`: the parts of this chat's newest set, by their number. */
export interface PartSet {
  slug: string;
  folder: string;
  flow_at: number | null;
  status: SetStatus;
  error?: string;
  feature_branch: string;
  tickets: Record<string, PartRow>;
  merge_session: string;
  review?: { status: string; reason: string; round: number; max_rounds: number };
}
export interface FlowAnswer { flow: Flow | null; past: { path: string; at: number; end?: number | null }[]; set: PartSet | null; /** The design pack is on for this chat, so DESIGN can be Bold. */ pack: boolean }

export interface FlowRun { model: string; /** "" is the chat's own. */ mode: string; effort: string; trim: string; style: string }
export interface FlowSetting {
  id: string;
  on: boolean;
  /** The next step starts by itself. */
  next: boolean;
  /** Only on flows that build in parts: whether they do, and whether the parts wait for a yes. */
  tickets?: boolean;
  approve?: boolean;
  run: FlowRun;
  steps: { step: string; fixed: boolean; on: boolean; ponytail_off: boolean | "here"; does?: string }[];
  /** Only on a flow a skill declares: it runs as one prompt, and no step is recorded. */
  skill?: string; label?: string; about?: string;
}
/** GET flows. They hold for every chat on that desktop. */
export interface FlowSettings { on: boolean; autopick: boolean; smartzone: boolean; guess: "auto" | "hand"; nokind: "claude" | "typed"; flows: FlowSetting[] }

export interface Finding { id: string; sev: "must" | "should" | "nit"; file: string; line: number | null; title: string; why: string; by: string[]; state: string; answer: string; round: number; blocking: boolean }
/** `state` "out": it sits this one out, and `error` says why. */
export interface Seat { state: string; label?: string; agent?: string; score: number | null; error: string }
/** GET council/<chat>. */
export interface Council {
  status: "idle" | "reviewing" | "fixing" | "passed" | "stopped" | (string & {});
  reason: string; round: number; max_rounds: number; bar: number; score: number | null; gate: "severity" | "score";
  rounds: { n: number; score: number; blocking: number }[];
  seats: Record<string, Seat>;
  to_fix: Finding[]; fixed: Finding[]; answered: Finding[];
  advice_sent: boolean;
  /** Only when asked in full: what would be read. Null is nothing. Left out: git couldn't say. */
  material?: { commits: number; files: number; add: number; del: number } | null;
}

/** In a chat's brief. */
export interface Goal { objective: string; title: string; state: "active" | "complete" | "blocked" | (string & {}); iter: number; since: number; note?: string }
/** goals.MAX_ITER there. No route tells it. */
export const GOAL_TURNS = 10;
export const GOAL_MAX = 2000;

export type PlanStatus = "pending" | "in_progress" | "completed" | "skipped";
export interface PlanStep { id: string; title: string; status: PlanStatus; detail?: string; note?: string; substeps?: { title: string; status: PlanStatus }[]; started_at?: number | null; done_at?: number | null }
export interface ChatPlan { steps: PlanStep[]; /** Your changes the agent hasn't written into its plan yet. */ pending: { at: number; step: string; summary: string }[]; updated?: number | null }

export type TaskKind = "build" | "fix" | "design";
export const TASK_KINDS: readonly TaskKind[] = ["build", "fix", "design"];
/** `doing` and `review` are the flow's own; nobody sets them by hand. */
export type TaskState = "todo" | "doing" | "review" | "blocked" | "done" | "dropped" | (string & {});
export interface RefineMessage { role: "user" | "agent" | "error"; text: string; options?: string[]; proposal?: { title: string; detail: string }; used?: boolean }
export interface Task {
  id: string; title: string; detail: string; note: string;
  source: { kind: string; ref: string; url: string } | null;
  depends_on: string[];
  state: TaskState;
  group: "needs" | "building" | "next" | "done";
  kind?: TaskKind;
  /** Start was pressed and it waits for another task: it starts by itself. */
  armed?: boolean;
  session_id?: string; branch?: string;
  /** What its flow does now, in the desktop's words. */
  now?: string;
  parts?: { n: string; title: string; status: PartStatus; session_id: string }[];
  /** A task of another project's list it waits for. */
  after?: { root: string; id: string };
  /** Tasks on other projects' lists that wait for this one. Their lists can't be read from here. */
  then?: { root: string; id: string }[];
  /** Set when a spin-off card filed it. */
  from?: { session: string };
  added_in?: string;
  refining: boolean;
  refine?: { messages: RefineMessage[] };
}
/** GET worklist. */
export interface WorkList { items: Task[]; project: string; root: string; plan?: ChatPlan | null }
export const TITLE_MAX = 200, DETAIL_MAX = 8000, SAY_MAX = 4000;

export interface SpinRow {
  n: number; title: string; why: string; brief: string; flow: TaskKind;
  /** The row it comes after, by number. 0 is none. */
  after: number;
  /** Its project's key there, or "" when none was found. */
  project: string;
  /** A repository that isn't on that desktop yet. */
  clone: string;
  state: "open" | "started" | "waiting" | "parked" | "failed" | "cloning" | (string & {});
  session: string; note: string;
  /** The same thing is on a work list already. */
  repeat: { project: string; task: string; session: string; title: string } | null;
  live?: { state: string; branch: string; line: string; asks: string };
}
export interface SpinCard { id: string; rows: SpinRow[]; follow: boolean }
export interface SpinOffs { cards: SpinCard[]; here: string; /** The chat is a Butler's: its own project's rows go on its board. */ own: string }

export type GitLevel = "off" | "ask" | "commit" | "push";
/** Whether an agent may commit and push. It is apart from the mode and holds in every mode, Bypass too. */
export interface GitSays { level: GitLevel | (string & {}); source: string }

/** GET session/brief: the chat with what its next turn really runs in. */
export interface ChatBrief {
  id: string; title: string | null; project: string;
  /** The machine its turns run on, "" for this desktop. */
  node: string;
  mirror?: { node: string };
  agent: string;
  /** The profile it follows, and the login it uses, "" for the desktop's own. */
  profile_id?: string | null; account?: string;
  permission_mode: string | null; model: string | null; effort: string | null;
  branch: string; worktree: string | null;
  goal: Goal | null;
  archived: number;
}
/** The event an agent's offer_review leaves in its turn. The prompt is the desktop's own text. */
export interface Offer { turnId: string; seq: number; kind: string; title: string; detail: string; rounds: number; prompt: string }
