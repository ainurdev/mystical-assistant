export interface ButlerUpdates {
  items: { id: number; seq: number; session: string; turn: string; task: number; at: number; title: string; kind: string;
    heading: string; body: string; path?: string | null; read: boolean }[];
  before?: number;
}

import type { RowOp } from "./lib/queuerow";
import type { RecordingFor, StartAnswer, Written } from "./lib/voicerec.ts";
import type { Origin, RecCards } from "./lib/recs.ts";
import type { DataEv } from "./lib/dataview";
import { viaNode, type FoundNode, type NodeRemote, type NodesInfo } from "./lib/nodes.ts";
import { routeFor } from "./lib/machine.ts";
import type { Tab, TabStrip } from "./lib/maintabs.ts";
import type { Profile, ProfileWrite } from "./lib/profiles";
import type { Flow, FlowOption, FlowSet, PastFlow } from "./lib/flowview";
import type { Caps, HelperConfig, MemberInfo } from "./lib/multi";
import type { BranchPr, BranchStatus } from "./lib/branchrows";
import { code, fetchFresh, main, posted, queryClient, readWith, urlOf } from "./lib/queries";

// The dashboard server hands out a per-process token in the URL the user opens
// (http://127.0.0.1:8790/?token=...). We keep it and send it on every
// state-changing request (X-Dash-Token) and on SSE streams (?token=). Cross-origin
// pages can't read it, which (with the server's Host allow-list) is the CSRF defense.
const params = new URLSearchParams(location.search);
export const TOKEN = params.get("token") ?? "";
// The server injects window.__DASH_AUTH_REQUIRED__ into index.html. It is false
// when the gate is disabled (DASH_TOKEN=""), so the dashboard opens with no
// ?token=. Absent (e.g. the vite dev server) → treat as not required.
export const AUTH_REQUIRED =
  (window as Window & { __DASH_AUTH_REQUIRED__?: boolean }).__DASH_AUTH_REQUIRED__ === true;

/** GET /local/sessions/<id>/meter (bridge/meter.py). Times are epoch seconds. */
export type MeterWho = "claude" | "tools" | "helpers" | "you" | "away";
export interface MeterItem { label: string; tokens: number; size?: number; reads?: number; turn: string | null }
export interface MeterHelper { id: string; what: string; start: number; end: number; running: boolean; tokens: number; requests: number; turn: string | null }
export interface Meter {
  series: [number, number][];                       // [when, window] per request
  segs: [number, number, MeterWho][];               // who was working, start to end
  time: Record<MeterWho, number>;                   // seconds
  window: { total: number; kinds: Record<string, number> };
  spent: { total: number; fresh: number; reread: number; kinds: Record<string, number> };
  biggest: { window: Record<string, MeterItem[]>; spent: Record<string, MeterItem[]> };
  helpers: MeterHelper[];
  turns: Record<string, { spent: number; requests: number; from: number; to: number; peak: number }>;
  compactions: [number, number | null][];
}

export interface Project {
  rel: string;
  name: string;
}
/** What NEW PROJECT makes: a fresh repo, a folder you name, a clone, or a chat with no code. */
export type NewProjectKind = "new" | "folder" | "clone" | "chat";
export interface NewProjectBody {
  kind: NewProjectKind;
  name?: string;      // new: the repo's folder; chat: its name
  path?: string;      // folder: the folder; clone: where the clone goes
  url?: string;       // clone
  prompt: string;
  confirmed: boolean; // the notices were shown and accepted
  node?: string;       // made on this paired machine, its chat running there
}
/** GET /local/paths (bridge/pathhints.py): NEW PROJECT's path field. `path` keeps the form typed (~/…, relative). */
export interface PathHint { name: string; path: string; git: boolean; branch: string }
/** The line under the field, from newproject's own plan. level: ok | warn | new (will be made) | err (refused). */
export interface PathStatus { exists: boolean; git: boolean; branch: string; inside: boolean; note: string; level: "ok" | "warn" | "new" | "err" | "" }
export interface PathList { dir: string; items: PathHint[]; status: PathStatus }
export interface PathSuggest { recent: PathHint[]; fresh: PathHint[] }
/** Something the bridge won't do without a yes: git init in your folder, or working outside the projects folder. */
export interface NewProjectNote { kind: "init" | "outside"; text: string }
// Why a session is out of the active list. null = still active.
export type Lifecycle = "done" | "abandoned" | "backlog";
// An objective the session keeps working on. The model owns the verdict (it calls
// UpdateGoal); the bridge re-prompts after each turn while state is "active".
export interface Goal {
  objective: string;
  /** Its short name: the model's, else the objective's head (bridge/goals.py
   *  title_of). Absent from a bridge older than this dashboard. */
  title?: string;
  state: "active" | "complete" | "blocked";
  iter: number;
  note?: string;
  since?: number;  // epoch s it was set; goals from before have none
  at?: number;     // epoch s it was met or blocked
  seen?: boolean;  // a met goal you have prompted past
}
/** What a Rivendell job was about, filed on its session (bridge/rivendell_jobs.py
 *  facts()). Only `kind` is near-certain; every other fact is there when Rivendell
 *  sent it. An older session read back from its prompt may have no kind at all. */
export interface RivendellJob {
  kind?: "review" | "impl" | "taskdesc" | "todolist" | "changelog" | "news" | "deck" | "video" | "meeting-notes" | "project-summary" | "meeting-brief" | "conflict" | "design-build" | "code-wiki" | "spec-draft" | "feedback-triage" | "client-health" | "feedback-translation" | "feedback-retest";
  instance?: string;          // the Rivendell connection it came from
  request?: string;           // its request id there
  step?: string;              // todolist: recommendations | todolist; video: transcribe | ask; meeting: text | recording
  title?: string;             // the PR title, the task, the project, the file, the meeting, the design
  repo?: string;              // owner/repo (review, implement, conflicts, design build)
  number?: number;            // the PR's number
  html_url?: string;          // the PR on GitHub
  url?: string;               // its page in Rivendell, when Rivendell sends one
  date?: string;              // a paper's edition date, YYYY-MM-DD
  starts?: string;            // a meeting brief's meeting, ISO start time
  language?: string;
  pr_id?: string; task_id?: string; project_id?: string;   // what RUN AGAIN files with
  outcome?: "completed" | "failed" | "unreported";        // how its result went
  error?: string;
  at?: number;                // when the outcome was stamped, epoch seconds
}

export interface SessionBrief {
  id: string;
  title: string | null;
  project: string;
  /** The workspace the bridge resolved for it, or "hidden" (bridge/workspaces.resolve);
   *  missing from an older bridge. */
  workspace?: string;
  // The paired node its next turn runs on ("" = this machine; bridge/node_run.py). Absent from an older bridge.
  node?: string;
  // While it runs on a node: its project's path there, and its own session there (the
  // right sidebar asks that machine, lib/machine). Absent from an older bridge.
  node_project?: string;
  node_session?: string;
  // Its profile on that node (the node's own id; "" = the node's default). Absent from an older bridge.
  node_profile?: string;
  // Another machine's chat listed here (bridge/node_mirror.py): that machine's id, the origin
  // the chat has there, and its project there (it lists the way that machine lists it).
  // Absent for this machine's own chats and from an older bridge.
  mirror?: { node: string; origin?: string | null; project?: string };
  // Its project's folder is gone (moved, renamed, deleted): it lists under the project's
  // name, marked, and MOVE TO PROJECT puts it in one of yours. Absent from an older bridge.
  missing?: boolean;
  created?: number; // epoch seconds the session was created (PLUGINS tab sorts by this)
  updated: number;
  asked?: number | null; // epoch seconds its last prompt went in; null before the first (RECENT sorts by it)
  archived: number;
  origin?: string | null; // where it started: vscode | dashboard | miniapp | bot | null
  cwd?: string | null; // run dir — a linked worktree differs from the project dir
  branch?: string; // the branch the session is working on (its worktree's, else its checkout's)
  work_cwd?: string | null; // set when the shell moved into a worktree — branch came from there
  worktree?: string; // the linked worktree it runs in ("" = the project checkout)
  fallback_policy?: string | null; // on usage limit: ask | auto | wait | null (default)
  ctx_tokens?: number | null; // window fill at the end of the last turn (null = unmeasured)
  ctx_window?: number; // what ctx_tokens is a fraction of: this session's
  // compact-at when it is a token count, else config.CONTEXT_WINDOW
  autocompact?: string | null; // compact at: "auto" | token count | null (claude's default)
  disabled_tools?: string[]; // claude deny rules — tools/MCP servers switched off here
  goal?: Goal | null;
  job?: RivendellJob | null; // a Rivendell job's kind and facts (bridge/rivendell_jobs.py); null = not one
  // Multi-agent chats (lib/multi), present only while Settings ▸ Experimental is on:
  // what its agent can do, its chat's limits, and whose helper it is.
  caps?: Caps;
  helpers?: HelperConfig;
  parent_session?: string | null;
  member?: MemberInfo | null;
  // A ticket or merge session names its super session (tickets.owners); that one carries its set's count.
  ticket_of?: string;
  tickets?: { done: number; total: number; status: string; yours?: string[] };
  // A spin-off names the chat whose card started it and the source keys it came with (bridge/spinoffs.py).
  spun_from?: { session: string; keys: string[]; title?: string } | null;
  // A Butler (bridge/butler.py): a chat that runs its work as tasks in sessions of their own.
  // `butler_of` names the Butler and the task a child session is. Absent from an older bridge.
  butler?: boolean;
  butler_name?: string; // Short name given to a pinned Butler, on this device.
  butler_dismissed?: boolean; // Out of its project title's shortcuts until you message it, on this device.
  butler_of?: { butler: string; title: string; task: string; seq: number } | null;
  lifecycle?: Lifecycle | null; // null = active; anything else is why it's hidden
  /** How its newest turn ended, until the next one (store.ending); absent from an older bridge. */
  ended?: "failed" | "interrupted" | null;
  // What the session's next run gets (bridge profiles.brief): a knob set by
  // hand in it, else its profile's, else the default. Loaded into the
  // composer. Absent from a bridge older than these fields.
  model?: string | null; // null = neither it nor its profile picked one yet
  permission_mode?: string; // its own, else its profile's, else the bridge default
  effort?: string | null; // null = none set (Auto)
  style?: string | null; // its Output style (bridge/outputstyles.py): its own, else its profile's; null = Not set
  takes_style?: boolean; // a chat you drive, whose turns take that style; a Part's, a helper's never do
  profile_id?: string | null; // the profile it is bound to (lib/profiles); null = none
  agent?: string; // who runs it: "claude" until agent profiles land
  account?: string; // its profile's Claude login slot; "" = the default login
  overrides?: string[]; // knobs set by hand in it, over its profile: model | permission_mode | effort | style | disabled_tools
  // The Claude login it is spending now, whose usage the meters show: the turn
  // in flight's (a fallback handover moves it off the profile's), else the one
  // its next turn takes. null = it runs on another agent. Absent from an older bridge.
  slot?: number | null;
  // A teammate's device run (lib/devicerun, bridge/device_view.py): who asked, for
  // what, and how it ended (outcome null while it runs). null = not one; absent
  // from an older bridge.
  device?: {
    request: string; instance: string; by: string;
    repo: string;          // "owner/name"
    sha: string;           // the full commit
    pr: number | null;
    task: { key: string; title: string } | null;
    outcome: "done" | "failed" | "stopped" | "cancelled" | null;   // stopped: by the owner; cancelled: by Rivendell, nothing went back
  } | null;
  // A session a teammate sent (lib/team, bridge/team.py): who, when, their note.
  // null = not one; absent from an older bridge.
  team?: {
    share: string; instance: string; kind: string;
    from: { id: string; name: string };
    note: string;
    sent: string;          // ISO
    meta: Record<string, unknown>;
    // The hop it was continued from, when that came with it (EARLIER IN THIS THREAD).
    earlier?: { from: { id: string; name: string }; turns: number; sent: string };
    unfinished?: string[];  // turns still running when they sent it
  } | null;
}

/** Which picker a settings POST was for: a running turn is switched only to
 *  that one (what the body names is saved either way; effort and style wait for the next turn). */
export type RunPick = "model" | "permission_mode" | "effort" | "style";

/** What POST /local/session/settings saved (and switched a running turn to). */
export interface RunSettings {
  ok: boolean;
  model: string | null;
  permission_mode: string;
  effort?: string | null;
  style?: string | null;
  overrides?: string[];
}

/** One Output style a STYLE picker offers (GET /local/styles, bridge/outputstyles.py):
 *  Claude Code's built-ins, yours (~/.claude/output-styles), the session folder's. */
export interface OutputStyle { id: string; label: string; description: string; source: "built-in" | "user" | "folder" }

/** Why a failed turn failed (bridge/outcomes.py) — derived server-side on every
 *  read, present only on a turn whose status is "error". */
export interface TurnOutcome {
  code: string;
  label: string;
  detail: string;
  agent?: string; // code "agent_login": the agent whose LOG IN fixes it
}

export interface StoreTurn {
  id: string;
  seq: number;
  prompt: string;
  attachments: string[];
  status: "running" | "done" | "error";
  outcome?: TurnOutcome | null;
  cost: number | null;
  elapsed: number | null;
  started: number;
  runtime?: string | null; // null = default Claude account; 'claude:<slot>' | 'acp:<agent>'
  sha?: string | null;     // commit HEAD was on when the turn started (checkpoint drift)
  // What the turn ran with. effort "auto" = no --effort went; null = the turn
  // predates the column, so unknown — never the session's current pick.
  model?: string | null;
  effort?: string | null;
  permission_mode?: string | null;
  // Who sent the prompt when you didn't type it (lib/sender): 'telegram',
  // 'miniapp', 'mystical:<kind>', and the sender's why. null = you, or older.
  sent_by?: string | null;
  sent_why?: string | null;
  // What the turn spent. All four null = never reported (unknown, not zero).
  tok_in?: number | null;
  tok_out?: number | null;
  tok_cache_w?: number | null;
  tok_cache_r?: number | null;
  // The turn's outline (transcript_page.summarize), on a tailed load only: the
  // TURNS tab draws a turn behind the tail cut from it. Absent on a poll.
  sum?: TurnSum;
  /** `prompt` is only its head: a check-in's, which no chat draws (api.chatPrompts has it whole). */
  prompt_cut?: 1;
}

export interface TurnSum {
  answer: string;              // the first line of its last answer, raw
  tools: number;
  ended: number | null;        // when its last event landed
  marks: ({ kind: "question"; id: string; label: string; pick: string | null; note: string | null }
    | { kind: "steer"; i: number; label: string })[];
}

export interface QuestionOption {
  label: string;
  description?: string;
  /** Markdown: its images are this option's pictures (lib/qpreview). */
  preview?: string;
}
export interface Question {
  question: string;
  header: string;
  options: QuestionOption[];
  multiSelect?: boolean;
  /** The bar above it, in simple words (bridge/qshort.py); absent when the session wrote none. */
  short?: { question: string; happened?: string; changes?: string };
  /** Computer use's access ask (bridge/computer.py): drawn as its own dock. */
  computer?: { apps: { name: string; tier: "full" | "look" }[]; why: string };
}
export interface AnswerSelection {
  header: string;
  labels: string[];
  notes?: string;   // free text when the prepared options don't fit
}
/** What a respond can carry: a question's selections, or a gateway card's value
 *  (request_secret). The value goes to the route and nowhere else. */
export type CardAnswer = AnswerSelection | { value: string };
/** An Allow that stands for the rest of the turn, or for the chat from now on. */
export type AllowScope = "turn" | "chat";
export const SCOPE_WORD: Record<AllowScope, string> = { turn: "Always allow in this turn", chat: "Always allow in this chat" };
/** Where a spawn_on_node call would start its helpers (bridge/node_helpers.py target). */
export interface SpawnTargetInfo { machine: string; path: string; how: "explicit" | "mapped" | "same"; label: string; why: string; use: string; tasks: string }
/** What a wider Allow says on a card: with a target it reaches that one folder, not the machine. */
export const scopeWord = (sc: AllowScope, target?: SpawnTargetInfo) => target && sc === "chat" ? "Always allow this folder in this chat" : SCOPE_WORD[sc];
export const scopeAnswer = (scope: AllowScope): CardAnswer[] => [{ header: "scope", labels: [scope] }];
/** One card a running job is blocked on (runner.py Job.pending). */
export interface PendingCard {
  request_id: string;
  kind: "permission" | "question" | "secret";
  tool_name?: string;
  summary?: string;       // permission: what the tool would do, cut short
  detail?: string;        // ... and all of it, with `cmd` when it's a command (lib/shellview)
  cmd?: import("./lib/shellview").CommandMeta;
  explain?: import("./lib/cmdexplain").Explain;   // what that command does, when it's explained
  unclear?: boolean;
  input?: Record<string, unknown>;
  questions?: Question[]; // question: the ask itself
}
export interface JobSnapshot {
  status: string;
  pending: PendingCard[];
}

export type RunEvent =
  | { type: "text"; text: string }
  // A pause where the model reasoned: `text` is the reasoning as recorded (Claude
  // Code keeps it on the stream and on disk, it just never prints it) and `ms` is
  // how long the pause ran. A block whose text was stripped, leaving a signature,
  // carries `ms` alone — and only when the pause was long enough to have been sat
  // through (bridge/transcript_jsonl.py THINK_MIN_MS).
  | { type: "thinking"; ms?: number; text?: string }
  // The working output either side of the conversation: a hook that injected
  // context, blocked a tool or crashed, and whatever the claude child wrote to
  // stderr (normally nothing — a dying MCP server, or --debug), or a control
  // request it refused (src "control": a mid-turn model/mode switch).
  | { type: "log"; src: "hook" | "stderr" | "control"; label?: string; text: string; error?: boolean }
  // `agent` is Task/Agent/Skill-only (bridge/transcript_jsonl.agent_meta) and
  // absent on turns recorded before it landed.
  // `detail` is the summary's field whole, present only when the summary's 120
  // chars cut it (transcript_jsonl.tool_detail): what a drawer shows and copies.
  | { type: "tool"; name: string; summary: string; id?: string; detail?: string;
      agent?: { type?: string; title?: string } }
  // `output`/`is_error` are Bash-only, `patch` edit-only (see
  // transcript_jsonl.tool_done); turns recorded before this landed carry no `id`.
  | {
      type: "tool_done";
      id?: string;
      ms?: number;
      output?: string;
      is_error?: boolean;
      patch?: string[];
      // How big the answer was ("512 lines", "14 tools · 32.1k tokens"), or the
      // first line of the error when the call failed — for the tools whose output
      // isn't stored, which is everything but Bash and edits.
      stat?: string;
      // Screenshots a tool returned, as upload-dir paths (see /local/attachment).
      images?: string[];
      // Each image's [width, height], read off the file when the event was stored
      // (store.append_event), so its box is held before it loads. Null: unreadable.
      sizes?: ([number, number] | null)[];
      // What a Record/Attach clip is evidence for: the model's note, the plan
      // it was recorded against, and the chapters the recorder timestamped.
      // Only on events that carry a file (runner._clip_meta).
      clip?: {
        notes?: string;
        todos?: { content: string; status: string }[];
        resolves?: number[];
        chapters?: { t: number; text: string }[];
      };
      // The pages a web tool actually reached (transcript_jsonl.web_sources).
      // Present instead of `stat` when the result was shaped as expected.
      sources?: { url: string; title?: string; code?: number }[];
    }
  // `is_error` landed later — turns recorded before it read as OK.
  | { type: "result"; result: string; cost: number; elapsed: number; is_error?: boolean }
  | { type: "error"; message: string }
  | { type: "stopped" }
  // A background command or monitor the agent left running (runner._note_background):
  // one event when it starts, and background_done when it ends. `state` there is the
  // CLI's status (completed, failed, killed, stopped) or ours: replaced (your next
  // message ended the wait), expired (the wait hit its cap).
  | { type: "background"; id: string; state: "running"; kind: "command" | "monitor"; text: string; command: string }
  | { type: "background_done"; id: string; state: string; text: string }
  // The card's checkbox (id + notify: prompt the agent if the wait runs out), or the
  // agent's own limit on the wait, in seconds (cap, no id).
  | { type: "background_set"; id?: string; notify?: boolean; cap?: number }
  // A line in a teammate's device run that isn't the run's own: "Mystical
  // restarted HH:MM · this run kept going" (bridge/device_view.py).
  | { type: "divider"; text: string }
  // Multi-agent chats: the chat moved to another provider, a helper started, a
  // helper's changes moved (bridge/handoff.py, bridge/channel.py).
  | { type: "switch"; from: string; to: string; turns?: number; whole?: boolean }
  | { type: "delegation"; session_id: string; name: string; brief?: string; agent?: string; profile?: string | null; write?: boolean }
  | { type: "merge"; name: string; state: string; session_id?: string }
  // What a Butler did to one of its agents, and what it said (bridge/butler_activity.py, BotNote).
  | import("./lib/butleract").BotAct
  // The chat's plan changed (bridge/chatplan.py, lib/planline).
  | import("./lib/planline").PlanEv
  // What the bridge's own tools record (bridge/gateway_tools.py, bridge/rules.py).
  // A figure is the agent showing you something, with a caption: `images` are upload-dir
  // paths, served by /local/attachment. `compare` is [before, after].
  | { type: "figure"; kind: "shown" | "compare"; images: string[]; sizes?: ([number, number] | null)[]; caption: string; ref?: string }
  // show_data: a sheet, chart, board or figures (lib/dataview.ts, bridge/data_views.py).
  | DataEv
  // show_design: a board the agent made (bridge/design_board.py), and its PREVIEW DESIGN button.
  | { type: "design"; board: string; title: string; pages: string[]; ref?: string }
  // open_site: the Mystical browser it opened (bridge/site_browser.py), and that card's buttons.
  | { type: "browser"; url: string; profile: string }
  /** An agent switched the chat's design browser (bridge/design_browser.py). */
  | { type: "browser_mode"; mode: "stream" | "native"; why?: string }
  // offer_review: a review the agent offers, with a button after its final answer (OfferCard).
  | { type: "offer"; kind: string; title: string; detail: string; rounds: number; prompt: string }
  // spin_off: the card of found work under the answer (SpinOffCard); its rows are read live (main.spinoffs).
  | { type: "spinoffs"; card: string }
  // butler_recommend: a Butler's recommended tasks (RecsCard), read live (main.recs).
  | { type: "recommendations"; card: string }
  // run_checks. A count the runner's output didn't show is null. `new`: failures not on
  // the project's known list; `known`: the ones that are. `log` is relative to the project.
  | { type: "checks"; command: string; ok: boolean; code: number; ms: number; passed: number | null;
      failed: number | null; skipped: number | null; new: string[]; known: string[]; log: string; tail: string;
      /** Files that changed while it ran: ten names at most, and how many in all. Absent on an older check. */
      changed?: string[]; changed_n?: number }
  // show_report: `path` is relative to the project, read with api.chatReport.
  | { type: "report"; path: string; title: string; summary: string; bytes: number }
  // request_secret, and whether it was given. Never the value, in either.
  | { type: "secret_request"; request_id: string; name: string; why: string }
  | { type: "secret_answered"; request_id: string; given: boolean }
  // A rule of yours acted on a tool call.
  | { type: "rule"; rule: string; decision: string; tool: string; why: string }
  // `images`: screenshots sent with the steer, as upload-dir paths (same as
  // tool_done's). Steers recorded before this landed carry none.
  | { type: "steer"; text: string; images?: string[] }
  // `detail`: what the card asks about in full — an MCP call's input (a tracker
  // comment is judged on its whole text, not on 120 chars of it), a Bash command
  // longer than the summary, an ExitPlanMode's plan.
  // `scopes`: how far an Allow may reach past this one call (bridge/gateway.py SCOPES;
  // the helpers card). The pick goes back as an answer headed `scope`.
  | { type: "permission"; request_id: string; tool_name: string; summary: string; detail?: string; target?: SpawnTargetInfo; cmd?: import("./lib/shellview").CommandMeta; unclear?: boolean; scopes?: AllowScope[] }
  | { type: "question"; request_id: string; questions: Question[] }
  | { type: "computer_state"; state: "driving" | "stopped"; apps?: string[]; by?: string; actions?: number }
  // `images`: what went with the answer from the box's tray, as upload-dir paths.
  | { type: "permission_resolved"; request_id: string; behavior: "allow" | "deny"; scope?: AllowScope; images?: string[] }
  | { type: "question_answered"; request_id: string; answers: AnswerSelection[]; images?: string[] }
  // The CLI retrying a request (system/api_retry), one per try. `error` is its
  // class: overloaded, rate_limit, server_error, http_529, connection…
  | { type: "retry"; attempt: number; max: number; delay_ms: number; error: string }
  // A refusal (rate_limit_event, status rejected). error_code credits_required is
  // the one no reset fixes; `buy` is whether the login can buy credits.
  | { type: "ratelimit"; status: "rejected"; error_code: string | null; resets_at: number | null; buy: boolean | null }
  // Claude Code declined to carry on the turn a bridge restart cut (recovery.CONTINUED).
  | { type: "resume"; declined: true }
  // Never sent: where a Butler's quiet marker was (lib/butler hideQuiet). Draws nothing.
  | { type: "quiet" };

/** A run event with the clock the store kept for it. `at` is epoch seconds and
 *  is absent on a live event, which has not been stored yet — a surface that
 *  shows a turn-relative time leaves the cell empty rather than guessing. */
export type TimedEvent = RunEvent & { at?: number; seq?: number };

export interface MessagePin {
  turn: string;
  seq: number | null;
  kind: "prompt" | "steer" | "text" | "result" | "question";
  text: string;
  at?: number | null;
  attachments: string[];
}

export type StoreEvent = TimedEvent & { seq: number; turn_id: string };

export interface Transcript {
  session: SessionBrief | null;
  turns: StoreTurn[];
  events: StoreEvent[];
  next_cursor: number;
  /** What the live turn is waiting on before its first token ("starting Claude",
   *  "checking configured MCP servers"). Absent once it speaks — this is a live
   *  status, never a recorded event. */
  boot?: string | null;
  // Present only when the request carried ?tail= (and the server is new enough
  // to window) — older turns exist beyond the first loaded one.
  /** A lean read's (lib/leanread): names the turn rows as they are now. Absent from an older bridge. */
  turns_rev?: string;
  /** Turns inside this page that say nothing (lib/butler quietFollow); their events are left out. */
  quiet?: string[];
  has_older?: boolean;
  /** Oldest loaded event seq — the `before` key for the next older page. */
  oldest_seq?: number | null;
  /** First turn whose events are loaded — where rendering should start. */
  tail_from?: string | null;
  /** The Savers trials this session drew the saver in (bridge/savers.py arms_for):
   *  its prompts' tag says so. Absent on a bridge older than Savers. */
  savers?: string[];
}

export interface ServerInfo {
  status: "running" | "exited" | "not started";
  cmd: string | null;
  dir: string | null;
  pid: number | null;
}
// One concurrent dev server, keyed by run directory. `url`/`port` are the
// localhost the framework actually bound (detected from its output).
export interface DevServerInfo {
  status: "running" | "exited" | "not started";
  cmd: string | null;
  dir: string | null;       // run dir, as a rel path
  pid: number | null;
  url: string | null;       // detected http://localhost:<port>
  port: number | null;
  project: string;          // canonical project rel (for grouping/label)
  branch: string;
  tail: string[];           // recent log lines (for status/errors)
}
// Identifies which run directory + branch a request targets.
export interface RunCtx {
  cwd?: string | null;      // absolute worktree dir (from a session)
  cwd_rel?: string | null;  // rel run dir (from the running-servers list)
  project?: string | null;  // canonical project rel; resolution fallback + label
  branch?: string | null;
}
export interface DashState {
  project: Project | null;
  server: ServerInfo;
  servers?: DevServerInfo[]; // all concurrent dev servers
  dev_port?: number; // legacy default dev-server port (config.PREVIEW_PORT)
  permission_mode?: string | null;
  models?: { id: string; label: string }[]; // live list from GET /v1/models (bridge/models.py)
}
export interface ProjectsListing {
  rel: string;
  at_base: boolean;
  can_up: boolean;
  dirs: string[];
  projects?: string[]; // git repos under BASE_PATH, org-folder nesting included
  hidden?: string[]; // rels the bridge remembers as HIDDEN (project_config.json)
  names?: Record<string, string>; // rel -> the display name you gave it
  remotes?: Record<string, string>; // rel -> owner/repo of origin, absent if not GitHub
  marks?: Record<string, ProjectMark>; // rel -> its mark; absent on a bridge older than marks
  self?: string; // the bridge's own checkout, when it sits under BASE_PATH
  roots?: string[]; // folders outside BASE_PATH you allowed (bridge/roots.py); absent on an older bridge
  chats?: string; // the rel chat projects live under
  base?: string; // the projects folder on disk (lib/projectpath); absent on an older bridge
  home?: string; // home on disk, what a "~/x" rel is under
}

/** What a project's tile shows and the colour it wears (bridge/projectmarks.py).
 *  No mark at all means the default: its initials on a hashed colour. */
export interface ProjectMark {
  kind: "letters" | "icon" | "logo";
  color?: string;             // "#rrggbb", or a theme ink like "var(--acc)"
  icon?: string;              // a lucide icon name
  logo?: string;              // "<sha256>.<ext>", served at projectLogoUrl()
  repo?: string;              // a picture in the repo itself, by its path: logo is then that file as it is now
  auto?: boolean;             // the repo's own icon, worn because nothing else is set; never stored
  plate?: "light" | "dark" | "none"; // a pinned background; absent = AUTO, plated only where it would vanish
  source?: "rivendell" | "pick" | "style"; // absent = yours: set here, never changes on its own; rivendell = the retired sync left it
  styled?: string;            // STYLE WITH AI chose it, and why (bridge/logostyle.py)
  pick?: { how: "frontend" | "brand" | "org"; from?: string }; // what PICK LOGOS found: its frontend's, a brand file, its org's picture
  // own: the project's own logo, not its client's; name is then the project's.
  rv?: { instance?: string; client?: string; name?: string; logo_id?: string | null; own?: boolean };
}

/** A sidebar workspace (bridge/workspaces.py). `image` is a stored picture's name. */
export interface Workspace { id: string; name: string; image: string | null }
/** Every workspace, DEFAULT first, and which one each sidebar group key is in;
 *  a key not in `assign` is DEFAULT's. `last`: the workspace picked last in any
 *  window, the one a new window opens on. `display`: the switch as one button
 *  and a menu, or a row of buttons. */
export type WorkspaceDisplay = "menu" | "row";
/** Every project in folder `path` (~-collapsed) lists in workspace `ws`, or nowhere
 *  when `ws` is "hidden" (bridge/workspaces.py). */
export interface FolderRule { path: string; ws: string }
/** `folders`, `projects` (the bridge's answer per discovered project) and `snoozed`
 *  are missing from an older bridge's answer. */
export interface WorkspaceSet {
  workspaces: Workspace[]; assign: Record<string, string>; folders?: FolderRule[];
  projects?: Record<string, string>; snoozed?: string[]; declined?: boolean; last: string; display: WorkspaceDisplay;
}
/** Where a workspace's picture is served; named by its hash, like a logo. */
/** A picture or logo named "@<node>:<name>" is another machine's (lib/surfaces setRemoteProjects,
 *  lib/workspaces' node sets): served from there through this bridge (node_api.image). */
const onNode = (name: string, route: string): string | null => {
  if (!name.startsWith("@")) return null;
  const i = name.indexOf(":");
  return i > 1 ? `/local/nodes/${encodeURIComponent(name.slice(1, i))}/image/${route}/${encodeURIComponent(name.slice(i + 1))}` : null;
};
export const workspaceImageUrl = (name: string) =>
  onNode(name, "workspaces/image") ?? `/local/workspaces/image/${encodeURIComponent(name)}`;

/** Where a stored logo is served. Its name is the bytes' hash, so it caches forever. */
export const projectLogoUrl = (name: string) =>
  onNode(name, "project-mark/logo") ?? `/local/project-mark/logo/${encodeURIComponent(name)}`;

/** PICK LOGOS (bridge/projectmarks.pick_all): what each project still on letters got, and which found nothing. */
export interface PickResult {
  picked: { rel: string; how: "frontend" | "brand" | "org"; from?: string }[];
  none: string[];
}

/** STYLE WITH AI (bridge/projectmarks.style_candidates): what each project could
 *  wear, numbered for the contact sheet the page draws. `sig` names this list. */
export interface StyleCandidate { id: string; logo: string; src: "now" | "frontend" | "repo"; path?: string; from?: string }
export interface StyleCandidates {
  projects: { rel: string; name: string; remote: string; about: string; wears: string; cands: StyleCandidate[] }[];
  yours: string[];
  sig: string;
}
/** One answer of a STYLE WITH AI run (bridge/logostyle.py), as worn. `how` is empty when it was already right. */
export interface StyleItem {
  rel: string; key: string; pick: string; why: string;
  how: ("logo" | "icon" | "background" | "colour")[];
  before: ProjectMark | null; after: ProjectMark | null; error?: string;
  undone?: boolean;           // Undo took it back (once the run is over)
}
export interface StyleRun {
  state: "idle" | "running" | "done" | "failed" | "stopped";
  id?: string; started?: number; ended?: number | null; total?: number;
  projects?: { rel: string; key: string; name: string; cands: StyleCandidate[] }[];
  yours?: string[]; items?: StyleItem[];
  current?: string;           // the answer's line still being written
  note?: string;              // what it passed over: a framework's default, another company's logo
  error?: string | null;
}
/** The bell's live row while a run is on (/local/running's `styling`). */
export interface StyleLive { id: string; total: number; decided: number; changed: number; started: number }

/** The pictures a repo tracks that are named for an icon, a logo or a brand, best first. */
export interface RepoImages {
  images: { path: string; logo: string }[];
}

export interface GitFile {
  path: string;
  status: string;
  add: number;
  del: number;
  // Porcelain's raw pair: `x` is the index (staged) state, `y` the working
  // tree's, "." meaning unchanged, "?" untracked. Absent on an old backend
  // that hasn't restarted yet — CHANGES then treats everything as unstaged.
  x?: string;
  y?: string;
  /** Where a moved file was; `path` is where it is now, and add/del are the edits since
   *  (lib/gitmoves). Absent: not moved, or an older bridge. */
  old_path?: string;
  /** On a deleted file only: the untracked file in this same list it became. */
  new_path?: string;
}
export interface GitStatus {
  is_repo: boolean;
  branch: string;
  // "origin/main" when the branch tracks a remote, "" when it only exists
  // locally. Absent on an old backend that hasn't restarted yet.
  upstream?: string;
  ahead: number;
  behind: number;
  dirty: number;
  files: GitFile[];
  // When any checkout of the repo last fetched (epoch s), null = never: how
  // fresh behind is.
  fetched_at?: number | null;
  // Only while upstream is "": commits a publish would send, null when there
  // is no origin to publish to.
  unpublished?: number | null;
}
/** The GIT tab's line under the working tree (bridge/git.py ledger()). base "" = no base to compare with. */
export interface LedgerCommit { sha: string; subject: string; ts: number }
export interface GitLedger {
  base: string; ref: string; ahead: number; behind: number;
  local: LedgerCommit[]; shipped: LedgerCommit[]; shipped_n: number;
  branches: string[];   // what the base menu offers
}
// One node of the commit graph — `parents` is what the lane layout walks.
export interface GitCommit {
  sha: string;
  parents: string[];
  author: string;
  ts: number;
  refs: string[]; // decorations: "HEAD -> main", "origin/main", "tag: v1.2"
  subject: string;
}
/** One commit told in full (bridge/git.py commit_info): the commit tab's header and files. */
export interface CommitInfo {
  ok: boolean;
  sha?: string; parents?: string[];
  author?: string; email?: string; ts?: number;
  committer?: string; cts?: number;
  refs?: string[]; subject?: string; body?: string;
  files?: CompareFile[]; add?: number; del?: number;
}
export interface GitBadge {
  branch: string;
  upstream?: string;
  ahead: number;
  behind: number;
  dirty: number;
  branches?: number; // local branch count (absent until the bridge restarts on an old backend)
  worktrees?: number; // linked worktrees, main checkout excluded
}

// A working-tree file loaded into the EDITOR tab. `content` is empty when the
// file is binary or over the size cap (the editor shows a placeholder instead).
export interface FileContent {
  ok: boolean;
  path?: string;
  content?: string;
  binary?: boolean;
  too_large?: boolean;
  size?: number;
  // Images, PDFs, video and audio come back as a data URL the browser renders
  // in place of the buffer, plus the mime that picks the element.
  media?: string;
  mime?: string;
  error?: string;
  // Indent rules for this path, resolved from .editorconfig with a per-language
  // fallback (bridge/fmt.py), plus whether a formatter is installed for it.
  indent?: string;
  tab_size?: number;
  trim_trailing_whitespace?: boolean;
  insert_final_newline?: boolean;
  formatter?: boolean;
}

// One search-in-files match from `git grep` (EDITOR palette `#` mode).
export interface GrepHit {
  path: string;
  line: number;
  text: string;
}
export type FileOp = "new" | "newdir" | "rename" | "delete";

/** One CI check on a PR (bridge/prstatus.py). Skipped checks are left out. */
export interface PrCheck {
  name: string;
  workflow: string;
  state: "pass" | "fail" | "run";
  url: string;        // the check's page on GitHub
  started: string;    // ISO; "" when unknown, and always for a commit status
  completed: string;  // ISO; "" while it runs
  log?: string;       // a failing Actions job: its failed step's last ~60 lines
}
export interface PrComment { path: string; line: number | null; body: string }
export type PrState = "running" | "failing" | "review" | "changes" | "ready" | "merged" | "closed" | "conflicts";
export interface PrInfo {
  number: number;
  title: string;
  url: string;
  state: "OPEN" | "MERGED" | "CLOSED";
  base: string;
  head: string;
  sha: string;
  additions: number;
  deletions: number;
  created: string;
  merged_at: string;
  checks: PrCheck[];
  passed: number;
  failed: number;
  running: number;
  total: number;
  decision: string;     // gh reviewDecision: APPROVED | CHANGES_REQUESTED | REVIEW_REQUIRED | ""
  requested: string[];  // reviewers asked who haven't answered
  reviews: { by: string; state: string; at: string }[];
  /** The review asking for changes, with its inline comments; null otherwise. */
  review: { by: string; at: string; body: string; comments: PrComment[] } | null;
  status: PrState;      // the chip's state (sheet C)
  draft: boolean;       // a draft PR: never READY, says DRAFT
  conflicts?: boolean;  // GitHub's mergeable = CONFLICTING; absent on an older bridge
}
/** The task tab (docs/superpowers/specs/rivendell-task-check.md): the branch's
 *  Rivendell task, beside the branch in the prompt box and in the GIT tab.
 *  linked: its key is in the branch, or a create or a card answer recorded one;
 *  skip: you said it isn't a task; none: work no task covers yet. */
export interface TaskState {
  state: "none" | "linked" | "skip";
  key: string | null;
  title: string | null;
  url: string | null;         // the task, else its board's project in Rivendell
  board: string | null;
  board_url: string | null;
  column?: string | null;     // a linked task's board column (Backlog: none); absent until the cache has it
}
export interface PrStatus {
  pr: PrInfo | null;    // null = no chip: no PR, no GitHub remote, gh missing or signed out
  pinged: string[];     // alerts the bridge has pinged (failing:<sha>, changes:<by>:<at>)
  checked: number;      // epoch s of the gh read behind this answer
}

export interface ProjectSettings {
  scripts: Record<string, string>;
  run_cmd: string | null;
  prod_url: string | null;
  design_project: string | null;
  /** The repo's own PROJECT MAP switch (SETTINGS ▸ Projects); absent on an older bridge. */
  map?: boolean;
  default_cmd: string;
  log_path: string;
}

// --- rivendell instances (PR-review plugin — bridge/rivendell_instances.py) ---
/** Live connection status of one instance's websocket worker. */
export interface RivendellStatus {
  state: "off" | "connecting" | "connected" | "error" | "auth_error";
  detail?: string;              // ws url when up, or the error/reason
  // "auth_error": the token was rejected; the worker is idle, not reconnecting,
  // until the token is changed (see bridge/rivendell.py).
  since?: number;               // epoch seconds of the last state change
  connected_since?: number | null;  // epoch seconds the current link came up
  last_event_at?: number | null;    // epoch seconds of the last request seen
  // The current break (bridge/rivendell.py Worker._set_status): when it began,
  // and when it was flagged — once per break, cleared when the link proves
  // itself. alert_at drives the castle's dot and the bell.
  down_since?: number | null;
  alert_at?: number | null;
  attempt?: number;                  // failed dials in a row
  retry_at?: number | null;          // epoch seconds of the next dial
  last_test?: RivendellTest | null;  // TEST LINK's last outcome
  features?: string[];   // what its hello said it understands (progress, result-details, ping)
}
export interface RivendellInstance {
  id: string;
  name: string;
  enable: boolean;
  api_url: string;
  ws_url: string;
  model: string;
  workdir: string;
  review_timeout: number;
  impl_timeout: number;
  origin: string;      // "rivendell:<name>" — its runs' session origin
  token: string;       // masked: "…" + last 4, or "set"/"" ; never sent back to keep
  share_device: boolean;    // Share this device: this Rivendell may send it device runs, once it is ready
  device_account: number | null;   // the Claude account (slot) teammates' runs on this device use; null: the default login
  status: RivendellStatus;  // live; merged in by the GET route, not stored
}
/** A create/edit payload. token blank on edit keeps the stored one, and so does
 *  an absent ws_url (the form has no field for it; the switch resends it). */
export interface RivendellInput {
  name: string;
  enable: boolean;
  api_url: string;
  token: string;
  ws_url?: string;
  model: string;
  workdir: string;
  review_timeout: number;
  impl_timeout: number;
  share_device?: boolean;   // left out keeps the stored choice (on for a new instance)
}
/** Settings › Plugins › DEVICE RUNS, one per instance (GET /local/rivendell/devices). */
export interface RivendellDevice {
  id: string;
  name: string;
  api_url: string;
  enable: boolean;
  status: RivendellStatus;
  share_device: boolean;
  device_account: number | null;   // the Claude account (slot) teammates' runs on this device use; null: the default login
  /** Where this device stands for this instance (bridge/device_share.py share_state). */
  share: {
    state: "NOT_MAC" | "OFF" | "XCODE_MISSING" | "NEEDS_SETUP" | "READY";
    checks: { key: string; label: string; ok: boolean }[];
    installed: boolean;   // anything of Set up's is here, whatever the state: what REMOVE is offered on
    outdated?: boolean;   // root's run helper isn't the one Mystical would install: SET UP is offered on a READY device, which stays shared (absent off macOS)
  };
  shared_on: { on: number; free: number } | null;   // Rivendell's shared devices, kept 30 s; null when it can't say
  running: boolean;   // a teammate's run is running on this device now
  running_session?: string | null;   // that run's read-only session; null while it starts (no view yet), absent from an older bridge
  setup_running: boolean;   // a Set up or Remove is going (from any tab), up to 15 minutes
  last_run: { at: number; by: string; task: string | null } | null;   // the newest run this device ran
}
/** Leave a field out to keep it. device_account null is the default login. */
export interface RivendellDeviceInput {
  id: string;
  share_device?: boolean;
  device_account?: number | null;
}
/** One request held PENDING in a worker's queue, awaiting accept/reject. The
 *  kinds match bridge/rivendell.py: a PR review, a task implementation, a project
 *  todolist, an AI task description, a changelog, a reader's daily newspaper, a slide deck draft, a drive video transcript, a meeting's notes, a project's summary, a meeting's brief, a PR's merge conflicts, or a design's build. */
export interface RivendellQueueItem {
  instance_id: string;     // which worker holds it
  instance: string;        // that instance's display name
  key: string;             // "<kind>:<request_id>" — the accept/reject handle
  kind: "review" | "impl" | "todolist" | "taskdesc" | "changelog" | "news" | "deck" | "video" | "meeting-notes" | "project-summary" | "meeting-brief" | "conflict" | "design-build" | "code-wiki" | "spec-draft" | "feedback-triage" | "client-health" | "feedback-translation" | "feedback-retest";
  request_id: string;
  slug: string | null;     // repo (review/impl/design-build), project (todolist/changelog/project-summary), task (taskdesc), reader (news), deck title (deck), meeting name (meeting-notes/meeting-brief), board name (spec-draft), client name (client-health) or project (feedback-translation/feedback-retest)
  /** A todolist's step: task recommendations first, then the todolist itself.
   *  Null when rivendell-api did not say (older API). */
  step?: "recommendations" | "todolist" | null;
  created_at: number;      // epoch seconds it was first seen
  status: "held" | "running";  // held for ACCEPT/REJECT, or a run in flight
  label: string | null;        // the batch's name, else the slug
  link: string | null;         // the batch's Rivendell page
  mode?: "queue" | "subagents" | null;
  /** A teammate's job Rivendell opened to every bridge: the worker never runs
   *  it on its own — it waits here for ACCEPT, and runs with this machine's accounts. */
  offered?: boolean;
  session_id?: string | null;  // running rows: the session here that runs it
}
/** One open task on the RIVENDELL tab (bridge/rivendell.py tasks()): in a
 *  Teamwork project linked to a Rivendell project that links this repo. */
export interface RivendellTask {
  id: string;
  key: string | null;        // e.g. NRA-61; a PR whose branch or title carries it links to the task
  name: string;
  htmlUrl: string | null;    // the task in Teamwork
  url: string | null;       // the task on its Rivendell board
  projectName: string;       // its Teamwork project
  column: string | null;     // its board column
  dueDate: string | null;
  priority: string | null;
  assignees: { id: string; name: string }[];
  mine: boolean;
  /** The task's newest implementation request, any status. */
  implementation: null | {
    id: string;
    status: "PENDING" | "IN_PROGRESS" | "COMPLETED" | "FAILED" | "CANCELLED";
    createdAt: string;
    completedAt: string | null;
  };
  instance_id: string;       // the connection it came from — IMPLEMENT goes back there
  session_id: string | null; // the session that ran (or runs) its request on this bridge
  stale?: boolean;           // its instance failed: the last good answer, shown dimmed
  run?: RivendellRun | null; // what this bridge knows about its run, when it ran here
  project_dir?: string | null; // everywhere view: its project's checkout here ("/ainurhq/x"), for WORK ON IT
}
/** TEST LINK's outcome (POST /local/rivendell/test). ok null = re-dialing a
 *  parked token; the chip shows how that went. */
export interface RivendellTest {
  ok: boolean | null;
  rtt_ms: number | null;
  detail: string;
  at: number;                // epoch seconds
  via?: "job";               // SEND TEST JOB (a ping job round trip), not TEST LINK
}
/** One connection's state on the RIVENDELL tab: its instance and its status. */
export type RivendellLink = RivendellStatus & { instance_id: string; instance: string };
/** A question a Rivendell run is held on (bridge/rivendell.py live_view). */
export interface RivendellAsk {
  job_id: string;            // answer with api.respond(job_id, …)
  request_id: string;
  at: number | null;         // when it started waiting
  question: string;
  header: string;            // the AnswerSelection header
  options: string[];
  simple: boolean;           // one single-choice question: its options can be buttons
}
/** What this bridge knows about the run behind a card (bridge/rivendell.py _run_view). */
export interface RivendellRun {
  live?: { line: string; steps: number; todos: { done: number; total: number } | null };
  ask?: RivendellAsk | null;
  result?: {
    wall_s: number;
    tokens: { in: number; out: number } | null;
    pr: { number: number; url: string; checks?: "pass" | "fail" | "pending" | null } | null;
    outcome: { code: string; label: string; detail: string } | null;
  } | null;
}
export interface RivendellTasks {
  slug: string | null;       // the remote(s) on a board ("a, b"), else origin; null = no GitHub remote, nothing asked
  instances: number | null;  // running connections asked
  projects: { id: string; name: string; url: string; instance_id: string }[];
  tasks: RivendellTask[];
  errors: {
    instance_id: string;
    instance: string;
    error: "token_rejected" | "not_deployed" | "refused" | "unreachable";
    detail: string;
  }[];
  links?: RivendellLink[];  // each connection's state, for the chip and banner
  everywhere?: boolean;      // no project links this checkout: every project's tasks (the tab keeps yours)
}
/** A card's peek (bridge/rivendell.py task_detail): the task in full, read off
 *  Rivendell's /mcp, and the GitHub issue its description defers to. */
export interface RivendellTaskDetail {
  description: string | null;
  tasklist: string | null;
  createdBy: string | null;
  createdAt: string | null;
  estimateMinutes: number | null;
  tags: { name: string; color: string | null }[];
  spec: null | {             // github.issue_spec; body is the issue's opening
    number: number; url: string; title: string | null; state: string | null; body: string | null;
  };
}
/** NEXT UP (bridge/rivendell.py todolist): the project's todolist, open items
 *  in Rivendell's order. A TASK link's id is a task id the tab lists. */
export interface RivendellTodolist {
  generatedAt: string | null;
  progress: { total: number; done: number } | null;
  items: {
    id: string;
    title: string;
    priority: string | null; // high | medium | low
    links: { type: string; id: string; label: string | null; url: string | null }[];
  }[];
}

export type ModelId = string; // full model id from the Models API, or a short CLI alias
export type EffortLevel = "low" | "medium" | "high" | "xhigh" | "max";

// One prompt in a session's prompt queue. `text` is the human
// instruction shown in the UI; the full composed prompt that runs stays server-side.
export interface QueueItem {
  id: string;
  status: "queued" | "running" | "done" | "failed";
  text: string;
  sel: { tag: string; label: string }[];
  width: number;
  surface: string;
  model: string | null;
  effort: string | null;
  permission_mode: string | null;
  job_id: string | null;
  result: string | null;
  error: string | null;
  cost: number | null;
  elapsed: number | null;
  created: number;
  started: number | null;
  // A Rivendell queue-mode batch's turn: what the row says, where it links,
  // and the "<instance>:<request>" its worker tracks it by. Null otherwise.
  // An automatic row's label is its one line.
  label: string | null;
  link: string | null;
  ref: string | null;
  // The bridge queued it for a Butler: shown, counted, and nobody's to change. `can` is what
  // the server takes for this row now. Read both through lib/queuerow's may(); a bridge from
  // before them sends neither.
  automatic?: boolean;
  can?: RowOp[];
  files?: number;   // pictures and files that go with it; an edit leaves them
}
// The whole per-session queue. `seq` is a revision counter (SSE dedup); the
// server publishes a fresh snapshot on every change.
export interface QueueSnapshot {
  session_id: string;
  seq: number;
  paused: boolean;
  items: QueueItem[];
}
export type QueueOp =
  | "remove" | "rewrite" | "reorder" | "bump" | "move"
  | "pause" | "resume" | "cancel" | "retry" | "clear-done"
  | "steer";   // folds text into the running turn; with item_id, a queued prompt (it leaves the queue)

// A machine's vitals (bridge/sysinfo.py). null: not measured. No disk or temp from an older bridge.
export interface HostStats {
  available: boolean;
  host: string;
  cpu: number | null;
  mem_used: number;
  mem_total: number;
  mem_pct: number;
  disk_free?: number | null; // GB
  disk_total?: number | null;
  disk_pct?: number | null; // used
  temp?: number | null; // °C; null: no sensor
  net_up: number; // KB/s
  net_down: number; // KB/s
  load: number;
  procs: number;
  state: "NOMINAL" | "BUSY" | string;
}
export interface Weather {
  available: boolean;
  temp: number | null;
  cond: string;
  hi: number | null;
  lo: number | null;
  wind: string;
  hum: string;
  unit: "C" | "F";
  loc: string;
  // "07:12" in the place's own time; absent from an older bridge
  sunrise?: string | null;
  sunset?: string | null;
  tz?: string | null; // the place's IANA zone, the clock sunrise and sunset are on
}
/** A geocoder match the weather city picker offers (bridge/weather.search). */
export interface Place { name: string; lat: number; lon: number }
export interface Worktree {
  path: string;
  rel: string | null;
  branch: string;
  head: string;
  detached: boolean;
  is_main: boolean;
}
export interface CompareFile {
  name: string;
  mark: string; // A | M | D | R …
  add: number;
  del: number;
  old_path?: string; // R: where it was, as GitFile's
}
export interface CompareInfo {
  ok: boolean;
  commits: number;
  ahead: number;
  behind: number;
  files: CompareFile[];
  add: number;
  del: number;
}

export type AgentInfo = {
  agent_id: string;
  agent_type: string;
  description: string;
  tool_use_id: string;
  spawn_depth: number;
  status: "running" | "done";
  /** Its first and last record (bridge/agents._summary), not the file's clock. */
  started_at: number;
  updated_at: number;
  /** "opus" / "sonnet" / "haiku", null until its first reply. */
  model: string | null;
  tools: number;
};
export type WorkflowAgentInfo = {
  agent_id: string;
  agent_type: string;
  description: string;
  run_id: string;
  status: "running" | "done";
  started_at: number;
  updated_at: number;
  model: string | null;
  tools: number;
};
export type WorkflowInfo = {
  run_id: string;
  name: string;
  status: "running" | "done";
  agent_count: number;
  total_tokens: number;
  total_tool_calls: number;
  duration_ms: number;
  summary: string;
  agents: WorkflowAgentInfo[];
};
export type AgentsInfo = {
  running: number;
  total: number;
  agents: AgentInfo[];
  workflows: WorkflowInfo[];
};
/** One agent's run in the transcript's own shape (bridge/agents.agent_activity):
 *  its brief is the turn's prompt, so the modal draws it with RunStream. */
export type AgentActivity = {
  turns: StoreTurn[];
  events: StoreEvent[];
  next_cursor: number;
  status: "running" | "done";
  description: string;
  agent_type: string;
};

export type RunningSource = "bridge" | "vscode" | "cli" | "sdk" | string;
export interface RunningSession {
  session_id: string;
  pid: number;
  project: string;
  cwd: string;
  source: RunningSource;
  started: number | null; // epoch seconds
  last_active: number | null; // epoch seconds — file mtime, activity signal
  status: string | null;
  waiting_for: string | null;
  state?: SessionState; // "working" while its transcript is being written, else "idle"
}
export interface AwaitingSession {
  session_id: string;
  kind: "question" | "permission";
}
// working = transcript being written right now; live = native session recently
// active (alive but briefly paused); awaiting = blocked on you; checking = a
// prompt of yours is being checked against this session; parked = killed by a
// usage limit or API error and waiting to auto-resume; asking = the last turn
// finished by asking you something (the transcript's ASK card) — your move, but
// nothing is blocked; waiting = the last turn ended on WaitForSession and it
// wakes when the session `on` finishes (bridge/waits.py), or with kind "checks" when its
// own run_checks end (bridge/check_waits.py); background = the turn
// answered and Claude Code says idle, but background tasks still run in its
// process; credits = the last turn stopped on credits_required, which no reset
// fixes (bridge/limits.py block_credits); else idle.
export type SessionState =
  "working" | "awaiting" | "checking" | "parked" | "asking" | "waiting" | "live" | "background" | "credits" | "idle";
/** A task Claude Code still runs after the answer (background_tasks_changed). */
export interface BgTask {
  id: string;
  type: "shell" | "agent" | "task";
  desc: string;
  since: number;   // when the bridge first saw it, epoch s
}
// One unified per-session status, identical on every surface. Bridge sessions can
// be any state; native (VS Code/terminal) sessions are working/idle only.
export interface SessionStatus {
  state: SessionState;
  // question/permission on `awaiting`; limit/server on `parked`; the rest on `waiting`: its own
  // checks, a time (`at`), a PR's checks, a CI run, a port (bridge/timed_waits.py), a Butler's lock.
  kind: "question" | "permission" | "limit" | "server" | "checks" | "time" | "pr" | "run" | "port" | "lock" | null;
  source: "bridge" | "native";
  label: string | null;
  // `waiting` only: the session it waits on, what it will do then, since when (epoch s).
  // `since` on `working` is the turn's start, folded in by App from /running's jobs.
  // No `on`: the chat waits on its own helpers (bridge/channel.py), `agents` of them
  // mid-turn and `needs` of those stopped on a card for you.
  on?: string;
  agents?: number;
  needs?: number;
  then?: string;
  since?: number;
  // `at` on `waiting` is when its timer wakes it. The rest is
  // `parked` only (bridge/limits.py), with `since` = when it stopped: when it
  // resumes (epoch s), the login it waits on (null = the default one), and the
  // logins an ASK offered (null once answered). A bridge older than these sends
  // only the label.
  at?: number;
  slot?: number | null;
  offer?: { slot: number; label: string }[] | null;
  why?: string | null; // why it asks when Auto-switch could have moved it: only logins kept out of it have room
  // `background` only, with `since` = when the answer landed: the tasks still
  // running (shells too), and the most that ran at once.
  bg?: BgTask[];
  peak?: number;
  // `working` only: the CLI retrying a request (system/api_retry; `error` is its
  // class, `at` epoch s), and `resumed` while Claude Code carries on a turn a
  // bridge restart cut. A bridge older than these sends neither.
  retry?: { attempt: number; max: number; delay_ms: number; error: string; at: number } | null;
  resumed?: boolean;
  // `credits` only, with `at` and `slot`: whether that login can buy credits (null = unknown).
  buy?: boolean | null;
}
export interface JobActivity {
  state: "tool" | "awaiting" | "thinking";
  label: string;
  kind?: "question" | "permission";
  tools: number;
}
export interface RunningJob {
  session_id: string | null;
  job_id: string;
  project: string | null;
  title: string | null;
  started: number | null;
  activity: JobActivity;
}
export interface RunningInfo {
  external: RunningSession[];
  bridge_running: string[];
  jobs: RunningJob[]; // this chat's live bridge runs, with activity detail
  awaiting: AwaitingSession[]; // sessions blocked on your answer/approval
  status: Record<string, SessionStatus>; // unified per-session status (working/awaiting only)
  needs?: Need[]; // everything waiting on you (bridge/notices.py); absent on an older bridge
  styling?: StyleLive | null; // STYLE WITH AI while it runs
}

/** A Rivendell teammate (bridge/team.py, from GET /plugin/teammates). `online` is
 *  "their Mystical holds Rivendell's agent socket now"; `lastSeenAt` null is a
 *  teammate who never linked Mystical. */
export interface Teammate {
  id: string;
  name: string;
  avatarUrl: string | null;
  online: boolean;
  lastSeenAt: string | null;
  device: { id: string; name: string; online: boolean } | null;   // a Mac they share with you for device runs
}

export type ShareKind = "session" | "picture" | "file";

/** A share as Rivendell has it: one you sent, in YOU SENT. Times are ISO. */
export interface Share {
  id: string;
  kind: ShareKind;
  title: string;
  note: string | null;
  meta: Record<string, unknown>;
  from: { id: string; name: string };
  to: { id: string; name: string };
  sentAt: string;
  deliveredAt: string | null;
  openedAt: string | null;
  continuedAt: string | null;
  dismissedAt: string | null;
  expiresAt: string | null;
  // Waiting here for its session's turn to end (never reached Rivendell yet); `error`
  // when it was tried and failed.
  queued?: boolean;
  error?: string | null;
}

/** Something a teammate sent this bridge, as it keeps it (team.json): a session it
 *  made read only here (`session`), or a picture or file (`url` opens it). */
export interface Received {
  id: string;
  kind: ShareKind;
  title: string;
  note: string;
  from: { id: string; name: string };
  sent: string;
  meta: Record<string, unknown>;
  session: string | null;
  file: string | null;
  url: string | null;
  opened: boolean;
  continued: boolean;
  at: number;
  // A session in a thread you have (absent from an older bridge): "update" is a newer
  // version, "back" your own session sent back; `yours` is your session in it.
  relation?: "update" | "back" | null;
  version?: number;
  new_turns?: number | null;
  prev?: { state: "continued" | "opened" | null; at: number | null; version?: number | null } | null;
  yours?: { id: string; title: string } | null;
}

/** A share still coming in: downloading counts 0–90 by its bytes, filing it the rest. */
export interface Receiving {
  id: string;
  title: string;
  from: string;
  stage: "download" | "filing";
  pct: number;
}

export interface TeamOverview {
  roster: Teammate[];
  inbox: Received[];
  receiving?: Receiving[];   // absent from an older bridge
  outbox: Share[];
  error: string | null;     // why the roster couldn't be read (no link, Rivendell down)
}

export interface TeamPreview {
  title: string; project: string; repo: string | null; branch: string | null;
  turns: number; pictures: number; redacted: number;
  pictures_total?: number;  // more than `pictures` when the cap left some out
  thread?: string;     // ties its sends together (absent from an older bridge)
  running?: boolean;   // a turn is going in it now
  unfinished?: number; // turns of it that are running (they'd reach them unfinished)
  earlier?: { from: string; turns: number } | null;   // the session it was continued from goes with it
}

/** The hop a received session was continued from: whose turns, each prompt with its answer. */
export interface TeamEarlier {
  from: { id: string; name: string };
  title: string;
  sent: string;
  turns: { prompt: string; answer: string }[];
}

/** What CONTINUE HERE sets up: `project` null when the repository isn't cloned
 *  here (or a picture or file, which goes to the active project). */
export interface ContinuePlan {
  project: string | null;
  repo: string | null;
  branch: string | null;     // a new worktree branch for their code
  base: string | null;       // the commit to cut it from, when it is here
  title: string | null;      // a session's, for yours: it carries their session on
  session?: string | null;   // CONTINUE IN YOURS: your session it goes into
  from?: string;             // the sender's name (absent from an older bridge)
  clone?: string | null;     // not cloned: the folder CLONE & INSTALL would make (~/…), null when it can't
  code?: boolean;            // their uncommitted changes came with it, so installing runs their scripts too
  draft: string;
  attachments: { name: string; url: string }[];
}

/** One installer CLONE & INSTALL ran: `dir` "." or a folder one down, `why` its last line when it failed. */
export interface InstallStep { dir: string; cmd: string; ok: boolean; why: string | null }

export interface TeamSend {
  kind: ShareKind; to: string; note?: string;
  session?: string; pictures?: boolean; code?: boolean;     // a session
  when?: "end";                                              // after its running turn
  title?: string;                                            // a picture's
  path?: string;                                            // a picture, in the upload folder
  project?: string; branch?: string; file?: string;         // a file, relative to its project
}

/** One row of the bridge's notification feed (bridge/notices.py). `verb` is
 *  the copy ("FAILED", "REVIEWED"); `group` is its Settings ▸ NOTIFY row. */
export interface Notice {
  id: number;
  at: number; // epoch seconds
  kind: string;
  verb: string;
  group: string;
  tier: "needs" | "news" | "fyi";
  source: "session" | "rivendell" | "pr" | "bridge" | "team";
  subject: string; // a session id, rv:<instance>:<request>, rv-link:<instance>, pr:<slug>:<branch>
  title: string;
  body: string;
  meta: Record<string, unknown>;
  read: boolean;
}

/** Something waiting on you right now — live state, not a stored row. */
export interface Need {
  subject: string;
  kind: string; // approve | question | login | limit_choice | rv_offer
  verb: string;
  title: string;
  body: string;
  at: number | null;
  session_id: string | null;
  meta: Record<string, unknown>;
}

export interface NoticeRoute {
  pop: boolean;
  sound: "blip" | "chime" | "ping" | "knock" | "none";
  tg: "off" | "away" | "always";
}
export interface NoticePrefs {
  events: Record<string, NoticeRoute>;
  quiet: { on: boolean; from: string; to: string; needs: boolean };
  away_min: number;
}
export interface NoticePrefsPatch {
  events?: Record<string, Partial<NoticeRoute>>;
  quiet?: Partial<NoticePrefs["quiet"]>;
  away_min?: number;
}
export interface EnrichedSession {
  id: string;
  title: string | null;
  project: string;
  origin?: string | null; // where it started: vscode | dashboard | miniapp | bot | null
  created: number;
  updated: number;
  archived: number;
  lifecycle?: Lifecycle | null; // why it left the active list; null = still in it
  turn_count: number;
  total_elapsed: number; // seconds of wall clock across the session's turns
  total_tokens: number | null; // null = no turn reported usage (unknown, not free)
  last_activity: number;
  models: string[];
  // The session's run picks, as on a brief: a session opened from History is
  // seeded from this row (openFromHistory), and its composer loads them.
  model?: string | null;
  permission_mode?: string;
}
export interface UsageBucket {
  percent: number;
  resets_at: string | null;
  severity: string;
}
export interface AccountInfo {
  slot: number;
  email: string | null;
  alias: string | null;
  disabled: boolean;
  default: boolean;
  auto_switch?: boolean; // false = out of Auto-switch: a limit only ever offers this login to you (absent from an older bridge)
  order: number; // place in the Auto-switch order, 0 first (accounts.set_order); a limit takes the first with room
  left: number | null; // % of the tighter usage window unspent; null = meter unreadable
  resets_at: string | null; // when that window rolls and `left` goes back up
  five_hour: UsageBucket | null; // both windows, so a row can show the near reset
  seven_day: UsageBucket | null; //   as well as the cap that's actually binding
  limits?: UsageInfo["limits"]; // a model's own caps, for the MODEL menu (absent from an older bridge)
  runs_out_at?: string | null; // the 5-hour window at the last hour's pace, when that beats its refill
  logged_in: boolean; // false = the OAuth token is gone/expired; only a re-login fixes it
  plan: string | null; // "MAX 20x" / "TEAM 5x" / "PRO", off the login's own credentials
  // How fresh the meter is (bridge/usage.py), absent from an older bridge: when it
  // was last read (through the CLI, or a running turn's report), whether a turn
  // reported it in the last 3 min, and that turn's last word on the limit.
  read_at?: number | null;
  live?: boolean;
  status?: "allowed" | "allowed_warning" | "rejected" | null;
}
/** A vetted non-Claude agent the bridge can run over ACP (bridge/acp_agents.py
 *  PRESETS). There is no custom command: this list is the whole menu. */
export interface AcpPreset {
  id: string;
  label: string;
  cmd: string[];
  key_env: string | null; // set → it takes a pasted API key
  home_env: string | null; // set (and not key_required) → it takes a separate login
  key_required: boolean; // no machine login: an API key account is the only way in
  login: string | null; // the CLI's own sign-in command
  install: string;
  installed: boolean;
  can_login?: boolean; // its device-code sign-in runs from Settings (acpLogin); older bridges omit it
  /** A pinned npx package being fetched at boot: null = nothing to fetch. */
  fetch?: { state: "running" | "ok" | "error"; error?: string } | null;
  /** The modes Mystical defines for it (Codex: approval + sandbox pairs) and the one a chat
   *  with no pick runs; absent for an agent that advertises its own (bridge/providers.mode_rows). */
  modes?: AcpOption[];
  default_mode?: string | null;
}
/** An agent account. `key` arrives masked ("sk-…abcd"); the raw key never
 *  comes back from the bridge. */
export interface AcpAccount {
  id: string;
  agent: string;
  label: string;
  kind: "key" | "home";
  key?: string;
}
export interface AcpOption { value: string; name: string }
/** What an agent advertised for one account, as last seen by a turn or a TEST. */
export interface AcpOptions {
  model: AcpOption[]; mode: AcpOption[]; effort: AcpOption[];
  /** What a fresh session runs with, per knob, as a TEST last saw it. */
  defaults?: { model?: string; mode?: string; effort?: string };
  /** The login as the last TEST or turn found it; absent = never asked. */
  signed_in?: boolean;
  /** Each model's own efforts and default (Codex's model/list); absent = one list for all. */
  efforts?: Record<string, string[]>;
  effort_default?: Record<string, string>;
  /** The agent's own last rate-limit reading (Codex's account/rateLimits). */
  usage?: AgentUsage;
}
export interface AgentUsageWindow { percent: number; resets_at?: number | null; window_mins?: number | null }
export interface AgentUsage { at: number; plan?: string | null; five_hour?: AgentUsageWindow; seven_day?: AgentUsageWindow; limited?: string }
/** A sign-in the bridge runs through the agent's own CLI: it relays the URL and
 *  code the CLI prints, the user approves anywhere, then a TEST runs. */
export interface AcpLogin {
  state: "idle" | "starting" | "waiting" | "testing" | "ok" | "error" | "cancelled";
  url?: string | null;
  code?: string | null;
  error?: string;
  models?: number;
}
export interface AcpAgentsInfo {
  presets: AcpPreset[];
  accounts: AcpAccount[];
  options: Record<string, AcpOptions>; // "<agent>|<account id or ''>"
}
/** One captured call to the Anthropic API. Bodies are summarized rather than
 *  stored: a request body is the whole conversation, which is already in the
 *  transcript. Credentials never reach here. */
export interface InspectorEntry {
  seq: number;
  ts: number; // unix seconds
  method: string;
  path: string;
  status?: number; // 0 = never reached upstream
  ms?: number;
  ttfb_ms?: number | null;
  request_bytes?: number;
  response_bytes?: number;
  aborted?: boolean;
  request?: {
    model?: string;
    max_tokens?: number;
    stream?: boolean;
    messages?: number;
    tools?: number;
    system_chars?: number;
    thinking?: boolean;
  };
  sse?: {
    events: Record<string, number>;
    usage: Record<string, number> | null;
    stop_reason: string | null;
  };
  body?: string;
  error?: string;
}
export interface InspectorState {
  on: boolean;
  base_url: string | null;
  entries: InspectorEntry[];
}
/** Everything a session can switch off. `rule` is the string handed to
 *  `claude --disallowedTools`, and the key we store. */
/** Computer use for one chat (bridge/computer.py status()). */
export interface ComputerStatus {
  available: boolean;
  on: boolean;
  app: { online: boolean; screen?: boolean; accessibility?: boolean; signed?: string };
  driving: boolean;
  busy_with: string | null;
  actions: number;
  apps: string[];
}

export interface Toolsets {
  builtins: { rule: string; label: string; hint: string }[];
  servers: McpServer[];
  /** What a session that never opened this modal runs with. */
  default: string[];
}
/** One MCP server, as `claude mcp list` reports it. `target` is absent on a
 *  bridge older than the MCP panel — the client can be newer than the server. */
export interface McpServer {
  name: string;
  rule: string;
  ok: boolean;
  status: string;
  target?: string;
}
export interface McpInfo {
  servers: McpServer[];
  /** A sign-in waiting on the browser, if one is in flight. */
  pending: { name: string; url: string | null } | null;
  scopes: string[];
  transports: string[];
}
export interface AccountsInfo {
  accounts: AccountInfo[];
  default_policy: string;
  pending_login: { slot: number; url: string | null } | null;
}
/** One ticket in a set (bridge/tickets.py): `session` is its live turn state, "running" or how the last ended.
 *  `stalled`: its turn ended and nothing will start another, so it waits for Continue. `why`: what a fix is for.
 *  `yours`: its file says ready-for-human, so no session takes it; Go marks it done. */
export interface TicketRow {
  status: "queued" | "running" | "retry" | "done" | "fix" | "missing" | "yours";
  title: string; blocked_by: string[]; branch: string; session_id: string; session?: string;
  stalled?: boolean; why?: string;
}
/** `merge_stalled`: the merge session's turn ended without finishing, as a ticket's `stalled`. */
export interface TicketSet {
  folder: string; slug: string; parent_session: string; feature_branch: string; merged: number;
  status: "approve" | "building" | "merging" | "merged" | "stopped" | "fix"; error?: string;
  tickets: Record<string, TicketRow>; merge_session?: string; merge_stalled?: boolean;
}
/** One AI-powered extra, switched from the settings modal's AI tab. What runs on its
 *  own ships off. A sub-switch (`parent`: SKILL PATHS' four) is drawn and obeyed only
 *  while its parent is on; TICKETS among them ships off, the rest ship on. */
export interface AiFeature {
  key: string;
  label: string;
  hint: string;
  cost: string;
  tokens?: string; // what one unit burns, in + out — absent on a bridge older than the figure
  about: string; // the paragraph under the switch — what it does, what it adds
  enabled: boolean;
  parent?: string; // a sub-switch: the key it sits under, drawn and obeyed only while that one is on
}
/** Voice to text (bridge/dictation.py). The key itself never comes back, only that there is one. */
export interface DictationSettings {
  enabled: boolean; live: boolean; language: string; vocabulary: string[];
  /** null is no limit. */
  monthly_minutes: number | null; daily_minutes: number | null; max_seconds: number | null;
  leave_out_fillers: boolean; clean_up: boolean;
  /** Voice messages to the Telegram bot become prompts. Missing on a bridge from before it. */
  telegram?: boolean;
  auto_send: boolean; voice_questions: boolean; voice_permissions: boolean;
  push_to_talk: string | null;
}
export interface DictationSpent { seconds: number; held: number; cap_seconds: number | null; cost: number; warn: boolean }
export interface DictationState {
  settings: DictationSettings; defaults: DictationSettings; key_set: boolean; key_hint?: string;
  /** Other machines are paired: a chat on one may have a key where this machine has none. */
  nodes?: boolean;
  usage: { today: DictationSpent; month: DictationSpent; room_seconds: number; bound_by: string; blocked: "daily" | "monthly" | null };
  languages: { id: string; label: string }[];
  prices: { live: number; batch: number; keyterms: number; clean_up: number; as_of: string };
  rate: number; ceiling_seconds: number;
  vocabulary_max: { terms: number; term_chars: number; all_chars: number };
}
/** A paired machine, and what a chat on it records with (bridge/dictation_node.py others). */
export interface DictationNode { id: string; name: string; key: "own" | "off" | "none" | "no_access" | "old" | "away" }
export interface DictationAccount { used: number; limit: number; resets?: number | null; tier: string }

/** One Saver (bridge/savers.py): a switch of Claude Code's own that makes a turn
 *  cheaper. TRIAL puts it on every other new session and scores both halves on
 *  their first turn; `trial` is the latest one's result (null when none ran).
 *  Deltas are integer percents of the other half, negative = the saver's half
 *  lower; null while a half has nothing to compare. */
export interface Saver {
  key: string;
  label: string;
  hint: string;
  mode: "off" | "trial" | "on";
  target: number; // sessions a trial scores before it reports
  trial: {
    n: number; on: number; off: number;
    tokens: number | null; tools: number | null;
    errors_on: number; errors_off: number;
  } | null;
}
/** One bundled integration (bridge/integrations.py) and whether it is installed. A
 *  plugin that isn't installed has its routes answer 404, so the UI hides it
 *  instead of calling them. `summary` is "" while not installed. */
export interface Integration {
  id: string;
  label: string;
  blurb: string;
  needs: string;
  installed: boolean;
  summary: string;
}
/** Which of Rivendell's video tools the bridge finds. */
export interface VideoTools {
  ffmpeg: boolean;
  whisper: boolean;
  model: boolean;
}
/** Whether the bridge starts itself at login, from the two host-side files that
 *  arrange it (a systemd user unit and a .cmd in the Windows Startup folder).
 *  `supported: false` means this machine can't have them — `reason` says why, and
 *  the switches hide. `supervised` is the separate question of whether the bridge
 *  running *right now* is the unit's own: a hand-launched one still works, but
 *  nothing restarts it. */
export interface StartupState {
  supported: boolean;
  reason: string | null;
  login: boolean;
  window: boolean;
  supervised: boolean;
  browser: string | null; // e.g. "chrome.exe" — which one the window opens in
  // Absent on a bridge older than the profile selector — hide the row then.
  profiles?: { dir: string; name: string }[];
  profile?: string | null; // the launcher's pinned profile; null = auto-guess
}
/** Which machine answers the Telegram bot when more than one uses its token
 *  (bridge/tghold.py). `holding`: this one polls and sends. `standby`: another one
 *  does, and this one sends nothing to Telegram. `checked` false: its first look
 *  isn't done. `other` is when another machine was last seen polling the bot. */
export interface TelegramHold {
  role: "holding" | "standby" | "off";
  checked: boolean;
  shared: boolean;
  since: number;
  other: number | null;
  other_lately: boolean;
  handing: boolean;
  refused: boolean;
  webhook: boolean;
  name: string;
}
/** One environment setting, lifted out of .env so it has a switch here. The
 *  value shown is the effective one: a saved override, else what .env said, else
 *  the code default — `source` says which. A secret is returned masked. */
export interface EnvSetting {
  key: string;
  label: string;
  group: string;
  type: "bool" | "int" | "str" | "text" | "path" | "enum" | "csvint" | "secret";
  live: boolean; // false → persists now, takes effect on the next bridge start
  hint: string;
  about: string;
  value: string | number | boolean;
  source: "saved" | "env" | "default";
  default: string | number | boolean;
  choices?: string[];
  unit?: string;
  placeholder?: string;
}
export interface NextItem {
  id: string;
  title: string;
  why: string;
  effort: "small" | "medium" | "large";
  evidence: string;
  repo: string;
  branch: string;
  cwd: string; // where the session runs — a worktree differs from the project dir
  project: string; // BASE_PATH-relative project key the session groups under
  prompt: string; // composed server-side — never written by a model
}
export interface NextBoard {
  items: NextItem[];
  generated: number | null;
  repos: string[];
  refreshing: boolean;
  enabled: boolean; // false → the list is the plain heuristic order
}
export type NextKind = "next" | "review" | "research" | "polish";
/* Since local midnight, for this chat. `cost` is null when no turn in the
   window reported one — unknown, not $0.00 — and is priced at API list rate
   even on a subscription (9f612a4), so tokens are the honest number. */
export interface TodayInfo {
  turns: number;
  tokens: number;
  cost: number | null;
}

/** Something that shipped today (bridge/wins.py): a merge, a commit (or a
 *  turn's commits folded into one), a push, a PR opened, a test run that passed. */
export interface Win {
  ts: number;
  kind: "merge" | "commit" | "commits" | "push" | "pr" | "tests";
  text: string; // the branch, the subject, the PR number, the test count, or how many commits
  detail?: string | null; // "commits": the last one's subject
  project: string;
  session: string;
  turn: string;
  big: boolean;
}

/** HOME's spine: today since local midnight, newest win first. */
export interface TodayWins {
  since: number;
  now: number;
  wins: Win[];
  work: { project: string; start: number; end: number }[];
  away: { start: number; end: number }[];
  worked: number; // wall seconds
  yesterday?: { wins: number; worked: number }; // only before today's first win
}

/** One week, grouped per project — time and tokens, no dollars (9f612a4). */
export interface WeekProject {
  project: string;
  sessions: number;
  turns: number;
  elapsed: number; // wall seconds
  tokens: number | null; // all four counters summed; null = never reported
  models: string[];
  // Its worktrees (.worktrees/<repo>/<branch>), already counted in the numbers above.
  worktrees?: { project: string; branch: string; sessions: number; turns: number; elapsed: number }[];
}

export interface WeeklyReport {
  since: number;
  until: number;
  projects: WeekProject[];
  totals: {
    sessions: number;
    turns: number;
    elapsed: number;
    tokens: { in: number; out: number; cache_w: number; cache_r: number } | null;
  };
  days: { day: string; turns: number; elapsed: number }[];
  hours?: number[][]; // turns per weekday (Mon..Sun) x local hour; absent on an older bridge
  prev: { turns: number; elapsed: number; tokens: number | null };
  failures?: { code: string; label: string; n: number }[]; // failed turns by outcome, commonest first
}

export interface UsageInfo {
  available: boolean;
  five_hour?: UsageBucket | null;
  seven_day?: UsageBucket | null;
  limits?: {
    kind: string;
    group: string;
    percent: number;
    severity: string;
    resets_at: string | null;
    is_active: boolean;
    // weekly_scoped limits name the model whose own weekly cap they are
    scope?: { model?: { id: string | null; display_name: string | null } | null } | null;
  }[];
}

export type SkillScope = "project" | "system";
export type SkillCategory =
  | "development" | "design" | "writing" | "testing" | "workflow" | "other";
export interface InstalledSkill {
  id: string;
  name: string;
  description: string;
  scope: SkillScope;
  category: SkillCategory;
  from_catalog: boolean; // false → hand-written, so the UI never offers to delete it
}
export interface CatalogSkill {
  id: string;
  name: string;
  category: SkillCategory;
  description: string;
  repo: string | null; // "owner/name" — set when installing downloads it from GitHub
}
export interface SkillsInfo {
  project: InstalledSkill[];
  system: InstalledSkill[];
  catalog: CatalogSkill[];
}

// One `/name` the next prompt could start with — a skill, a custom command, a
// plugin's (`plugin:name`) or one bundled in the CLI. Offered by lib/slash.ts.
export interface SlashCommand {
  name: string;
  description: string;
  scope: "project" | "user" | "plugin" | "builtin";
}

// The one `/name` POST /local/route (bridge/route.py) offers for what is in the composer.
// `kind`: start = a command for the typed text, next = the step after a flow command
// ended. `arg` goes after the name, `fresh` means open it in a new session, `alts` are the other fits.
// Acted on by lib/route.ts.
export type Route = {
  name: string; desc: string; why: string; auto: boolean; arg: string; fresh: boolean;
  kind: "start" | "next";
  alts: { name: string; desc: string; why: string }[];
};

// Plugins are the catalog's bigger sibling: Claude Code installs and versions a
// whole bundle (multi-file skills, agents, MCP servers), so `claude plugin`
// owns all of this and the bridge only relays it.
export interface Marketplace { name: string; source: string; repo?: string }
export interface InstalledPlugin {
  id: string;          // "plugin@marketplace"
  version: string;
  scope: string;       // user | project | local
  enabled: boolean;
  mcp: string[];       // MCP servers it brings — they cost context, so we show them
}
export interface AvailablePlugin {
  id: string; name: string; description: string; marketplace: string;
}
export interface PluginsInfo {
  marketplaces: Marketplace[];
  installed: InstalledPlugin[];
  available: AvailablePlugin[];
}
export type PluginAction =
  | "market/add" | "market/remove" | "install" | "uninstall" | "update" | "enable";

/** A terminal route on this machine, or through the node proxy to a paired one's (bridge/node_api.py). */
const termRoute = (node: string, path: string) =>
  node ? `/local/nodes/${encodeURIComponent(node)}/api/${path.slice("/local/".length)}` : path;

export async function req<T>(
  path: string,
  opts: { method?: string; body?: unknown; read?: true } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    headers["X-Dash-Token"] = TOKEN;
  }
  // A project or chat on another machine: its files, git and docs come from there (lib/machine).
  const to = routeFor(path, opts.body);
  // Settings ▸ the node switcher: a settings route goes to that node (lib/nodes).
  const res = await fetch(viaNode(to.path), {
    method: opts.method ?? "GET",
    headers,
    body: to.body !== undefined ? JSON.stringify(to.body) : undefined,
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    let data: unknown;
    try {
      data = await res.json();
      const d = data as { error?: unknown } | null;
      if (d && typeof d.error === "string") msg = d.error;
    } catch {
      /* ignore */
    }
    // `status` and `data` ride along for a caller that reads a refusal's body (a 409's current strip, lib/maintabsstore).
    throw Object.assign(new Error(msg), { status: res.status, data });
  }
  const out = (await res.json()) as T;
  // `read`: a read the bridge answers on POST (lib/queries) changes nothing.
  if (opts.method !== undefined && opts.method !== "GET" && !opts.read) posted(path);
  return out;
}
readWith((url, body) => req(url, body ? { method: "POST", body, read: true } : {}));

/** Fired on window after a successful push from any dashboard button (the GIT
 *  tab, the git popover, FILES, OPEN PR). The PR chip re-reads on it rather
 *  than waiting for its next minute. */
export const PUSHED_EVENT = "hud:pushed";
const pushed = (project: string, branch?: string) => <T extends { ok: boolean }>(r: T): T => {
  if (r.ok) window.dispatchEvent(new CustomEvent(PUSHED_EVENT, { detail: { project, branch: branch ?? "" } }));
  return r;
};

/** GET /local/flows (bridge/flowsettings.py state): every flow setting, bridge-wide. */
/** ponytail_off: PONYTAIL is off and the step is its plugin's, so it won't run; "here": only in a here
 *  build (DESIGN's and BUILD's REVIEW, the council's after tickets merge). */
export interface FlowStep { step: string; fixed: boolean; on: boolean; ponytail_off: boolean | "here";
  /** A skill flow's line for the step, from its SKILL.md (bridge/skillflows.py). */ does?: string }
export interface FlowRunDefaults { model: string; mode: string; effort: string; trim: string; style: string }
export interface FlowSetting {
  id: string; on: boolean; next: boolean; tickets?: boolean; approve?: boolean;
  run: FlowRunDefaults; run_saved: boolean; steps: FlowStep[];
  /** A skill flow (bridge/skillflows.py): the skill it sends, its name, line and glyph from its SKILL.md. */
  skill?: string; label?: string; about?: string; icon?: string;
}
export interface FlowSettings {
  on: boolean; autopick: boolean; smartzone: boolean; guess: "auto" | "hand"; nokind: "claude" | "typed";
  presets: boolean; flows: FlowSetting[];
}
export type FlowChange =
  | { key: string; value: boolean | string }
  | { flow: string; key: string; value: boolean | string | Record<string, string>; step?: string }
  | { reset: string }
  | { presets: Record<string, Record<string, string>> };

export interface RunBody {
  prompt: string;
  images: string[];
  project?: string;
  session_id: string;
  model?: string;
  effort?: string;
  permission_mode?: string; // the picker's mode — the run saves it to the session; omit to keep the session's
  ponytail?: string; // per-run code-minimalism intensity (off/lite/full/ultra); omit for default
  style?: string; // a lit flow's Output style, this prompt only; the session's own is its STYLE pick
  force?: boolean; // skip the "unrelated to this session?" check (user already decided)
  pick_once?: boolean; // a kind's preset: this prompt only, the session's saved picks stay
  no_path?: boolean; // Esc took the auto-applied skill out of this prompt: the run is told there is no path
  flow?: string; // the flow this prompt starts; the bridge puts its first step in front (bridge/paths.py start_flow)
  by?: "you" | "guess"; // a tap or Tab, or the box's guess
  bold?: boolean; // BOLD lit with DESIGN: the flow's design step is a Bold run (refused with any other flow)
}

// /local/run either starts a job or holds the prompt because it looks unrelated to
// the session it would resume. Nothing is persisted when held — the prompt lives
// client-side until the user picks new-session / continue-anyway.
export type RunStarted = { job_id: string; session_id: string };
export interface RunHeld {
  suggest_new: true;
  reason: string;
  suggested_title: string | null;
}

export interface ShellSnapshot {
  status: "idle" | "running" | "done" | "error" | "killed";
  cmd: string | null;
  running: boolean;
  dir: string | null;
  code: number | null;
  lines: { seq: number; line: string }[];
  cursor: number;
}

export interface TermInfo {
  id: string;
  project: string;
  cwd_rel: string;
  cols: number;
  rows: number;
  created: number;
  alive: boolean;
  venv?: string; // project virtualenv dir this shell starts activated in, if any
  // TERMINALS (bridge/terminals.py info): absent from a bridge older than the panel.
  branch?: string;
  home?: boolean;   // opened in the home folder, not a project's
  cwd?: string;     // where it started
  where?: string;   // where its shell is now, ~ for the home folder
  title?: string;   // what runs in it now (its foreground program), else the shell
  shell?: string;
  attached?: number; // windows showing it now
  by?: string;      // the paired device that opened it; "" for this machine's own
}
/** A terminal list, from this machine or a paired one: v 2 once it has TERMINALS. */
export type TermList = { terminals: TermInfo[]; v?: number };

// graphify knowledge-graph state for a project (Task 8's /local/graph/* endpoints).
export interface GraphState {
  available: boolean;
  exists: boolean;
  built_commit: string | null;
  built_at: number | null; // epoch seconds — graph.json's mtime ("last updated")
  head: string | null;
  stale: boolean;
  building: boolean;
  repo_on?: boolean; // this repo's own switch (SETTINGS ▸ Projects ▸ Project map); absent on an older bridge
}

// graphify itself on the bridge machine, and the install a PROJECT MAP switch offers while it is missing.
export interface GraphInstall {
  installed: boolean;
  state?: "running" | "error"; // absent: no install running, and the last one (if any) worked
  error?: string;
}

// One lesson written after a turn, listed by the LEARN tab. Body is fetched
// separately — a repo can hold hundreds, and the list only needs their titles.
export interface Lesson {
  file: string; // 0007-a-slug.md, also its identity in the read endpoint
  title: string;
  concept: string; // one of learn.CONCEPTS; "" for lessons written before them
  topic: string; // free 2-4 word grouping inside the concept; "" before topics
  at: number; // epoch seconds
  project?: string; // only in the ALL scope, where a lesson can be from any repo
}

// The platform's own checkout vs its upstream — powers the header sync button,
// both directions: behind/commits is theirs, ahead/dirty/files/outgoing is ours.
export interface UpdateInfo {
  repo: boolean;
  path: string; // the bridge's own checkout — named in the "fix with Claude" prompt
  // That checkout as a project rel: where the fix's session runs. "" outside
  // BASE_PATH; absent on a bridge older than this bundle (both: inject instead).
  project?: string;
  branch: string;
  behind: number;
  ahead: number;
  dirty: number;
  commits: { sha: string; subject: string }[];
  outgoing?: { sha: string; subject: string }[]; // unpushed, newest first; absent on an older bridge
  files: GitFile[];   // the first 50
  // What the commits upstream bring, once bridge/whatsnew.py has written it: null
  // while it is being written (or nothing waits); absent on a bridge older than this.
  coming?: Notice | null;
}

// The rail's ⟳ (bridge/selfupdate.py live()): what's on disk but not running. Each web
// app is compared with the tree it was built from, the bridge with the tree it launched
// with. The route is absent on a bridge older than this bundle; then ⟳ just doesn't show.
export interface LiveCommit { sha: string; at: number; subject: string }
export interface LivePart {
  key: "miniapp" | "dashboard" | "bridge";
  name: string;
  act: "rebuild" | "restart";
  since: number;          // when the app was built, or the bridge launched (epoch s; 0 = unknown)
  commits: LiveCommit[];  // landed since then, newest first
  dirty: number;          // of the changed files, how many are uncommitted
  files: number;          // changed files in all
  unknown?: boolean;      // no build stamp (built before builds stamped), or one git no longer knows
}
export interface LiveTurn { id: string; title: string; started: number }
export interface LiveInfo {
  repo: boolean;
  path?: string;          // the checkout: named in FIX WITH CLAUDE's prompt
  project?: string;       // that checkout as a project rel, where the fix's session runs
  branch?: string;
  running?: string;       // short sha the bridge launched from
  disk?: string;          // short sha of the checkout's HEAD
  parts: LivePart[];
  commits: number;        // distinct commits across the parts (one can touch two)
  turns: LiveTurn[];      // what a restart would stop
  // AFTER N TURNS is armed: the turns it still waits on; restarting once they're done and it's going
  queued: { turns: LiveTurn[]; restarting?: boolean } | null;
  error: { name: string; output: string } | null;  // what the wait's build said when it failed
}

// --- MOVE: export / import this bridge (bridge/movejob.py) ---------------------
// One item of the EXPORT or IMPORT list. `ref` is what `skip` takes; the rest
// are the facts its chips draw, and on IMPORT, `do` is what it would do here.
export interface MoveItem {
  ref: string;
  label?: string;
  do?: string | null;       // clone · present · skip · add · merge · keep · behind · park · fail
  unpushed?: number; uncommitted?: boolean; untracked?: number; stashes?: number;
  worktrees?: number; config?: number; mystical?: number; remote?: boolean; files?: number;
  oauth?: boolean; marketplace?: boolean; enabled?: boolean; keys?: number; dir?: string;
  hook?: boolean; transcripts?: number; bytes?: number; local?: number;
  add?: number; kept?: number; behind?: number; off?: string[]; error?: string | null;
}
export type MoveSectionKey = "repos" | "mcp" | "plugins" | "claude" | "history" | "bridge";
export interface MoveSection { key: MoveSectionKey; items: MoveItem[] }
export interface MovePlan {
  host: string; base: string; out: string; loose: string[]; sections: MoveSection[];
}
export interface MoveFile { path: string; name: string; dir: string; bytes: number; mtime: number }
/** One thing in a project's .mystical/: a folder or a file, its disk use, its newest file. */
export interface StorageEntry { name: string; dir: boolean; bytes: number; mtime: number }
export interface StorageProject {
  project: string; bytes: number; running: number;   // running: its sessions with a turn in flight
  entries: StorageEntry[]; kept: StorageEntry[];     // kept: the bridge's own files, never deleted
  pictures: { bytes: number; count: number; mtime: number };
  worktrees: { bytes: number; count: number };
}
export interface StorageScan { projects: StorageProject[]; move_files: (MoveFile & { from: string })[]; bytes: number }
/** No `entries` = everything but what stays; [] = none of them. */
export interface StorageClear { project: string; entries?: string[]; pictures?: boolean; worktrees?: boolean }
export interface MoveFrom {
  host?: string; platform?: string; home?: string; base?: string; at?: number;
  mystical?: string; claude?: string;
}
export interface MoveRead {
  file: string; bytes: number; at: number; from: MoveFrom; only?: string[] | null;
  sections: MoveSection[];
}
export interface MoveStep { key: string; done: number; total: number; state: string }
export interface MoveNext {
  key: "restart" | "rivendell" | "mcp" | "parked" | "delete";
  text: string; items?: string[]; path?: string; bytes?: number;
}
export interface MoveJob {
  id: string; kind: "export" | "read" | "import"; title: string;
  status: "running" | "done" | "failed" | "cancelled";
  pct: number; elapsed: number; eta: number | null;
  bytes: number | null; total: number | null; rate: number | null;
  steps: MoveStep[]; now: string[]; log: string[]; error: string | null;
  started: number; ended: number | null;
  out?: string; file?: string; skip?: string[];
  result?: { path?: string; bytes?: number; park?: string; report?: Record<string, Record<string, unknown[]>> } | null;
  next?: MoveNext[];
}
/** Fired on window when the MOVE tab starts, ends or dismisses a job, so the
 *  dock polls now rather than on its next idle beat. */

export interface CouncilFinding {
  id: string;
  sev: "must" | "should" | "nit";
  file: string;
  line: number | null;
  title: string;
  by: string[];
  state: "open" | "fixed" | "answered";
  answer: string;
  blocking?: boolean;
  dismissed?: boolean;
  /** The concrete case that breaks, as the reviewer gave it. */
  why?: string;
  /** A refute read threw it out: what it checked. Out of blocking, fixes and advice. */
  refuted?: string;
  /** The round it stands at, in the brief's lists. */
  round?: number;
}
/** A reviewer in a run, keyed "<agent>:<account>" (bridge/council.py). "out" sat the
 *  round out, `error` saying why. A run saved before reviewers per account keys its
 *  seats "claude"/"codex", names none, and may hold off, sign-in or not-allowed. */
export interface CouncilSeat {
  state: "running" | "done" | "error" | "stopped" | "on" | "out" | "off" | "sign-in" | "not-allowed";
  score: number | null;
  summary: string;
  error: string;
  agent?: string;
  /** The account's name; "" for an agent's own machine login. */
  label?: string;
}
/** `ran`: who answered it, the keys a finding's `by` counts against (older bridges omit it). */
export interface CouncilRound { n: number; score: number | null; blocking: number; ran?: string[] }
export interface CouncilBrief {
  status: string;
  reason: string;
  round: number;
  max_rounds: number;
  bar: number;
  score: number | null;
  rounds: CouncilRound[];
  seats: Record<string, CouncilSeat>;
  stuck: { finding: CouncilFinding; rounds: number; answer: string } | null;
  /** The run as one list (council.py ledger): each finding once, at the round that
   *  last raised it (`round`), most urgent first. To fix: the last round's open ones. */
  to_fix: CouncilFinding[];
  fixed: CouncilFinding[];
  /** The session said no, or you sided with it (dismissed). */
  answered: CouncilFinding[];
  advice_sent: boolean;
  /** "severity": a pass is no P0/P1 (must) left, the score only shown; "score": the bar gates. */
  gate?: "severity" | "score";
  /** "refuting" while the seats try to refute the round's findings. */
  phase?: string;
  /** The verdict posted on the branch's PR as a GitHub review, or why it couldn't be. */
  posted?: { url?: string; event?: string; number: number; error?: string } | null;
  elapsed: number;
  material?: { commits: string[][]; files: number; add: number; del: number } | null;
}
export interface CouncilSettings {
  bar: number;
  max_rounds: number;
  stop_early: boolean;
  /** While a reviewer of another model family is on, ones of the author's sit out. */
  cross_family: boolean;
  /** Each finding must survive a refute read before it counts. */
  refute: boolean;
  /** Only P0/P1 (must) findings block; the bar no longer gates. */
  severity_gate: boolean;
  /** Post the verdict on the branch's open PR as a GitHub review. */
  post_review: boolean;
  /** Who reviews: "claude:<slot>", "<agent>:<account id>", "<agent>:" for its machine login. */
  reviewers: string[];
  /** The projects each outside agent may read; Claude logins read every one. */
  projects: Record<string, string[]>;
  /** Every account that could review, as the bridge answers; never sent back. */
  accounts?: CouncilAccount[];
}
/** One row of + Add a reviewer: `status` is why it can't sit now (ok false), else how it
 *  signs in; `signin`, that signing in fixes it. */
export interface CouncilAccount { key: string; agent: string; label: string; status: string; ok: boolean; signin: boolean }

/** A row of a Spin-off card as it stands (bridge/spinoffs.py view): what the agent offered, where it was
 *  placed, and what became of it. `project` is a rel, "" when nothing here matched; `clone` a GitHub URL
 *  offered for Clone & start; `repeat` the Task some work list already has for its source. */
export interface SpinRow {
  n: number; title: string; brief: string; flow: "fix" | "build" | "design";
  sources: { kind: string; ref: string; url: string }[]; after: number; project: string; clone: string;
  state: "open" | "started" | "waiting" | "parked" | "cloning" | "failed"; session: string; note: string;
  repeat: { project: string; task: string; session: string; title: string; at: number | null } | null;
  /** A started row's session as it stands (bridge/spinoff_follow.py facts); absent from an older bridge. */
  live?: SpinLive;
  /** Why it matters and where it came from (bridge/provenance.py); absent from an older bridge. */
  why?: string; origin?: Origin;
  /** A Butler's own project's row, started: the number of the task it became on its board. */
  butler_task?: number;
}
/** `own`: in a Butler's chat its own project's rel, whose rows start as its tasks; "" anywhere else. */
export interface SpinCards { cards: SpinCard[]; here: string; own?: string }
/** How a spin-off's session stands: `asks` what its open Ask asks, `line` its last message's last line. */
export interface SpinLive {
  state: "working" | "needs" | "parked" | "done" | "failed"; branch: string; base: string; ahead: number | null;
  own_checkout: boolean | null; line: string; asks: string;
  pr: { number: number; url: string; state: string; draft: boolean; checks: { passed: number; failed: number; pending: number } } | null;
}
/** `startable`: how many rows the phone's Start all would start (the bridge's one rule for it); `follow`,
 *  whether the chat hears when the card's spin-offs stop (absent from an older bridge). */
export interface SpinCard { id: string; rows: SpinRow[]; startable: number; follow?: boolean }

/** A Butler's board (GET /local/butler, bridge/butler.py view): its tasks, each as it stands now.
 *  `state` is the Butler's record of a task, `live` what its session is doing. `waiting` is both
 *  a task that starts after another (state waiting) and one waiting on CI, a PR or a timer (state
 *  running): tell them apart by `state` (lib/butler). */
export type ButlerState = "waiting" | "queued" | "running" | "done" | "failed" | "cancelled";
export type ButlerLive = "waiting" | "queued" | "starting" | "working" | "needs" | "parked" | "stopped" | "stalled"
  | "done" | "failed" | "cancelled";
export type ButlerStepStatus = "pending" | "in_progress" | "completed" | "skipped";
export interface ButlerStep {
  id: string; title: string; status: ButlerStepStatus; note: string;
  substeps: { title: string; status: ButlerStepStatus }[];
}
export interface ButlerPlan { done: number; total: number; steps: ButlerStep[] }
/** A pinned Butler's card in the sessions list (GET /local/butlers, bridge/butler.py pins). */
export interface ButlerPin {
  id: string; name: string; /** its own image, served at projectLogoUrl(); "" = the project's tile */ logo: string; title: string; project: string; busy: boolean; remote: boolean;
  /** the paired machine it runs on ("" = this one), and whether that machine went quiet */ node?: string; offline?: boolean;
  working: number; waiting: number; needs: number; segs: ("work" | "wait" | "ask")[]; line: string; state: "idle" | "work" | "ask";
}

/** A card a task's session is blocked on: the same entry its job's `pending` holds. */
export interface ButlerCard {
  request_id: string; kind: "question" | "permission"; tool_name?: string; summary?: string; target?: SpawnTargetInfo;
  questions?: Question[]; input?: Record<string, unknown>; at?: number; job_id: string;
  /** A command's card: its text whole and what's known of it (lib/shellview commandOf). */ detail?: string; cmd?: import("./lib/shellview").CommandMeta; explain?: import("./lib/cmdexplain").Explain; unclear?: boolean;
}
export interface ButlerPr { number: number; url: string; state: string; draft: boolean; checks: { passed: number; failed: number; pending: number } }
/** The checks a task said it only waits for (bridge/check_waits.py). `since`: epoch s. */
export interface ButlerWait { kind: "checks"; checks: { id: string; command: string; since?: number; held_up?: "waiting" | "unreachable" | "room" }[]; then: string; since: number | null }
/** A board a task published with show_design (bridge/butler_designs.py), in the chat that holds it.
 *  `away`: the machine it is on, when not this one; `node` and `there` (its chat's id on it) when it can be
 *  opened from here. `live`: every page is an address. */
export interface ButlerDesign { board: string; session: string; title: string; pages: number; at: number; away?: string; node?: string; there?: string; live?: boolean }
export interface ButlerTask {
  id: string; seq: number; title: string; brief: string; project: string; project_name: string;
  node: string; node_name: string; flow: string; after: string | null; state: ButlerState; live: ButlerLive;
  label: string; session: string | null; session_title: string; note: string;
  created: number; started: number | null; updated: number;
  plan: ButlerPlan | null; cards: ButlerCard[];
  branch: string; base: string; ahead: number | null; own_checkout: boolean | null; pr: ButlerPr | null; line: string;
  /** Only while it waits for its own checks (`live` waiting). */
  wait?: ButlerWait;
  /** Only on a cancelled task that ran on another machine: whether that one confirmed that its checks
   *  can't wake the task. `label` says it in words when it hasn't. */
  cancel?: { state: "confirmed" | "asking" | "unreachable" | "refused" | "older"; line: string };
  /** Newest first. Absent: it has none, or the bridge is from before them. */
  designs?: ButlerDesign[];
}
/** A Butler's Retrospective (bridge/retro.py): a catch-up you answer one item at a time. */
export type RetroSection = "back" | "wait" | "dec" | "q" | "miss" | "done";
export type RetroKind = "choice" | "multi" | "text" | "permission" | "ack" | "action";
export type RetroItemState = "open" | "answered" | "done" | "later";
export interface RetroPreset { label: string; description: string; recommended: boolean }
/** A source copied into the item: a turn's answer (`md` and its `views`) or a child's card. */
export interface RetroEmbed {
  from: string; md?: string; views?: DataEv[]; session?: string; turn?: string;
  card?: { kind?: string; tool_name?: string; summary?: string; questions?: Question[]; input?: Record<string, unknown>; detail?: string; cmd?: import("./lib/shellview").CommandMeta; unclear?: boolean };
}
export interface RetroItem {
  id: string; retro: string; ord: number; section: RetroSection; kind: RetroKind; title: string; body: string; why: string;
  ref: { task?: string; seq?: number; session?: string | null; request_id?: string; improvement?: boolean; promised?: boolean; turn?: string; turns?: string[] };
  presets: RetroPreset[]; embed: RetroEmbed | null; source: "fact" | "butler" | "review"; state: RetroItemState;
  picks: number[]; none: boolean; reply: string; images: string[]; later_until: string | null; decision: string | null; updated: number;
}
export interface RetroView {
  retro: { id: string; seq: number; since: number | null; scope: string; state: "building" | "ready" | "submitted" | "dismissed";
    can_stop?: boolean; lede: string; note: string; created: number; updated: number } | null;
  items: RetroItem[]; counts?: Record<string, { total: number; open: number }>; handled?: number; total?: number;
  sections?: { id: RetroSection; word: string }[];
}
/** The board's line for it: the open retro's progress, and Later items that are due. */
export interface RetroSummary {
  id?: string; seq?: number; state?: "building" | "ready"; total?: number; handled?: number;
  due?: { id: string; title: string; section: RetroSection }[];
}
export type RetroEdit = { item: string; state?: RetroItemState; picks?: number[]; none?: boolean; reply?: string;
  decision?: string; later_until?: number | "next"; add_image?: string; remove_image?: number };
/** One use of a limited name, or a place in its line (bridge/butler_locks.py board()). No `seq`: the Butler's own. */
export interface ButlerSlot {
  id: number; session: string; task?: string | null; seq: number | null; title: string; kind: "manual" | "check"; label: string; node_name: string;
  /** offered: its turn came, its agent hasn't taken it yet. */
  state?: "held" | "offered" | "waiting"; since?: number; granted?: number | null;
  /** Its machine isn't answering: whether it still runs isn't known. */
  unconfirmed?: boolean;
  /** Its place in line; null while `asleep`, when it let its turn pass and is skipped until it asks again. */
  position?: number | null; asleep?: boolean;
  /** Only in `lost`: when its slot was given up, and why. */
  at?: number; why?: string;
}
export interface ButlerLock { name: string; limit: number; note: string; used: number; over: number; held: ButlerSlot[]; waiting: ButlerSlot[]; lost: ButlerSlot[] }
/** The limits in force. Absent with none set, and from a bridge older than this. */
export interface ButlerLocks { locks: ButlerLock[]; unenforced: { node: string; name: string; why: string; tasks: number[] }[] }

export interface ButlerBoard {
  locks?: ButlerLocks;
  health?: { turns: number; capacity: number; archived: number; context: number | null; compactions: number };
  updates?: { unread: number; highlight?: string };
  /** What is still owed (bridge/butler_followups.py). Absent from an older bridge, and for a device that may not read the chat. */
  followups?: import("./lib/followups").FollowCounts;
  butler: { id: string; title: string; since: number | null; by: string | null; busy: boolean; pinned?: boolean; name?: string; logo?: string } | null;
  retro?: RetroSummary | null;
  /** Set when the Butler's machine runs a Mystical without the Retrospective: why Start is shut. */
  retro_off?: string;
  tasks: ButlerTask[];
  counts?: Record<string, number>;
  needs?: number;
  max_running?: number;
  /** Why the board is empty for now (a Butler on another machine before its first turn). */
  note?: string;
  /** Set when the chat isn't a Butler (butler is null then). */
  error?: string;
}

/** How long the composer's file and symbol lists answer from the cache (api.mentionFiles). */
const COMPLETIONS_FOR = 5 * 60_000;

export const api = {
  state: () => req<DashState>("/local/state"),
  applyUpdate: () =>
    req<{ ok: boolean; output: string; pulled?: boolean }>("/local/update", { method: "POST", body: {} }),
  publishUpdate: () =>
    req<{ ok: boolean; output: string; message: string }>(
      "/local/update/publish", { method: "POST", body: {} }),
  restart: () => req<{ ok: boolean }>("/local/restart", { method: "POST", body: {} }),
  liveBuild: (ui: string) =>
    req<{ ok: boolean; output: string; seconds: number }>("/local/live/build", { method: "POST", body: { ui } }),
  liveAfter: (cancel = false) => req<{ ok: boolean }>("/local/live/after", { method: "POST", body: { cancel } }),
  updateClaude: () => req<{ ok: boolean }>("/local/claude/update", { method: "POST", body: {} }),
  pinMessage: (session_id: string, turn: string, seq: number | null, pinned: boolean) =>
    req<{ ok: boolean }>("/local/message-pins", { method: "POST", body: { session_id, turn, seq, pinned } }),
  transcript: (id: string, cursor: number, opts?: { tail?: number; before?: number; upto?: string; lean?: 1; rev?: string }) =>
    queryClient.fetchQuery({ ...main.session({ id, cursor, ...opts, tail: opts?.tail || undefined, before: opts?.before || undefined }), staleTime: 0, gcTime: 0 }),
  // The rest of a lean read (lib/leanread): every turn's outline, or the prompts that came cut.
  chatOutline: (id: string) => req<{ sums?: Record<string, TurnSum> }>(urlOf("/local/sessions/:id", { id, part: "outline" }), { read: true }),
  chatPrompts: (id: string) => req<{ prompts?: Record<string, string> }>(urlOf("/local/sessions/:id", { id, part: "prompts" }), { read: true }),
  // A rehydrated turn's attachments are server paths, not blobs — load them back
  // through the upload dir so the transcript can render (and zoom) them.
  attachmentUrl: (path: string) =>
    `/local/attachment?path=${encodeURIComponent(path)}`,
  // `branch` instead of `cwd`: the bridge runs it in that branch's worktree.
  // `node`: run its turns on that paired node ("" = here), `node_project` its path there.
  // Without `node`, the project's "always run on" pick decides (bridge/node_api.py).
  // `butler`: the chat is made a Butler (bridge/butler.py), titled "Butler" unless `title` says otherwise.
  createSession: (project: string, cwd?: string, title?: string, branch?: string, node?: { node: string; node_project?: string },
                  butler?: boolean) =>
    req<{ session: SessionBrief }>("/local/sessions", {
      method: "POST",
      body: {
        project,
        ...(butler ? { butler: true } : {}),
        ...(cwd ? { cwd } : {}),
        ...(title ? { title } : {}),
        ...(branch ? { branch } : {}),
        ...(node ? { node: node.node, ...(node.node_project ? { node_project: node.node_project } : {}) } : {}),
      },
    }),
  // Settings ▸ Nodes (bridge/node_api.py): one action, the page's state back.
  nodesAction: (body: Record<string, unknown>) =>
    req<NodesInfo & { found?: FoundNode[]; paired?: NodeRemote; ok?: boolean; node?: string; note?: string }>("/local/nodes", { method: "POST", body }),
  // Where this chat's next turn runs: "" = here.
  setSessionNode: (session_id: string, node: string, node_project?: string) =>
    req<{ ok: boolean; node: string }>("/local/nodes", { method: "POST", body: { action: "session_node", session_id, node, ...(node_project ? { node_project } : {}) } }),
  // Copy a session's whole transcript into a new one. The copy forks its claude
  // session on first run, so continuing it never appends to the original.
  duplicateSession: (id: string) =>
    req<{ ok: boolean; session: SessionBrief }>(
      `/local/sessions/${encodeURIComponent(id)}/duplicate`, {
        method: "POST",
        body: {},
      }),
  // MOVE TO PROJECT: a session whose project folder is gone, into one of yours, its
  // folder and the paths in its transcript with it.
  moveSession: (id: string, project: string) =>
    req<{ ok: boolean; session: SessionBrief }>(
      `/local/sessions/${encodeURIComponent(id)}/move`, { method: "POST", body: { project } }),
  // Move a session to another project/worktree, rewriting the old path through
  // its transcript so the model never sees the move.
  relocateSession: (id: string, project: string, branch?: string) =>
    req<{ ok: boolean; cwd: string; rewritten: number; session: SessionBrief }>(
      `/local/sessions/${encodeURIComponent(id)}/relocate`, {
        method: "POST",
        body: { project, branch },
      }),
  // done | abandoned | backlog, or null to make it active again.
  setLifecycle: (id: string, lifecycle: Lifecycle | null) =>
    req<{ ok: boolean; lifecycle: Lifecycle | null }>(
      `/local/sessions/${encodeURIComponent(id)}/lifecycle`, {
        method: "POST",
        body: { lifecycle },
      }),
  // "No" to a question the last turn ended on: drops the session's ASK state
  // without spending a turn saying so.
  dismissAsk: (id: string) =>
    req<{ ok: boolean }>(`/local/sessions/${encodeURIComponent(id)}/dismiss-ask`, {
      method: "POST",
      body: {},
    }),
  archiveSession: (id: string) =>
    req<{ ok: boolean }>(`/local/sessions/${encodeURIComponent(id)}/archive`, {
      method: "POST",
      body: {},
    }),
  // Only a session nothing was ever put in: refused (409) for any other. For one made a moment ago
  // whose prompt never came (lib/eject).
  archiveUnused: (id: string) =>
    req<{ ok: boolean }>(`/local/sessions/${encodeURIComponent(id)}/archive-unused`, {
      method: "POST",
      body: {},
    }),
  setAutocompact: (id: string, autocompact: string | null) =>
    req<{ ok: boolean }>(`/local/sessions/${encodeURIComponent(id)}/autocompact`, {
      method: "POST",
      body: { autocompact },
    }),
  setPolicy: (id: string, policy: string | null) =>
    req<{ ok: boolean }>(`/local/sessions/${encodeURIComponent(id)}/policy`, {
      method: "POST",
      body: { policy },
    }),
  // A model/mode/effort/style pick for a session: saved, and applied to its running
  // turn. A blank effort is Auto, a blank style Not set.
  setRunSettings: (id: string, body: { model?: string; permission_mode?: string; effort?: string; style?: string; pick: RunPick }) =>
    req<RunSettings>("/local/session/settings", {
      method: "POST",
      body: { session_id: id, ...body },
    }),
  /** The Output styles to offer: the session folder's too, or with no session (a profile, a flow) Claude's and yours. */
  styles: (sessionId?: string) =>
    req<{ styles: OutputStyle[] }>(`/local/styles${sessionId ? `?session=${encodeURIComponent(sessionId)}` : ""}`),
  // A bridge older than profiles answers these with its catch-all 404 "not found".
  profiles: () => fetchFresh(main.profiles()),
  /** create · update · delete. A refused field comes back as the bridge's message. */
  profileWrite: (body: ProfileWrite) =>
    req<{ ok: boolean; profile?: Profile }>("/local/profiles", { method: "POST", body }),
  /** Bind the session to a profile ("" unbinds). A 409 means it already ran
   *  on another agent. */
  setSessionProfile: (id: string, profileId: string, scope?: "whole" | "recent") =>
    req<{ ok: boolean; profile_id: string | null; session: SessionBrief }>("/local/session/profile", {
      method: "POST",
      body: { session_id: id, profile_id: profileId, ...(scope ? { scope } : {}) },
    }),
  /** Which profile a provider pick binds (bridge profiles.for_provider; made when
   *  none is on it). Binds nothing: the PROFILE path does, dialog and all. */
  providerProfile: (agent: string, sessionId?: string, project?: string) =>
    req<{ ok: boolean; profile_id: string; profile: Profile }>("/local/provider/profile", {
      method: "POST",
      body: { agent, ...(sessionId ? { session_id: sessionId } : {}), ...(project ? { project } : {}) },
    }),
  /** The profile new sessions in a project are bound to ("" = none). */
  setProjectProfile: (project: string, profileId: string) =>
    req<{ ok: boolean; project_defaults: Record<string, string> }>("/local/project/profile", {
      method: "POST",
      body: { project, profile_id: profileId },
    }),
  // The bridge health-checks every MCP server here, so the first call is slow
  // (seconds) and the rest are served from its 5-minute cache.
  toolsets: () => req<Toolsets>("/local/toolsets"),
  computer: (id: string) => req<ComputerStatus>(`/local/sessions/${encodeURIComponent(id)}/computer`),
  setComputer: (id: string, body: { on: boolean } | { stop: true }) =>
    req<ComputerStatus>(`/local/sessions/${encodeURIComponent(id)}/computer`, { method: "POST", body }),
  setToolsetDefault: (disabled_tools: string[]) =>
    req<{ ok: boolean; default: string[] }>("/local/toolsets/default", {
      method: "POST",
      body: { disabled_tools },
    }),
  // Same health check behind it as toolsets(); refresh=true pays for a fresh
  // one (seconds), which is what the REFRESH button is for.
  mcp: (refresh = false) => req<McpInfo>(`/local/mcp${refresh ? "?refresh=1" : ""}`),
  /** add · remove · logout · login_begin · login_submit · login_cancel. Every
   *  one runs `claude mcp`, so a failure arrives as its own error text. */
  mcpAction: (action: string, name?: string, extra?: Record<string, unknown>) =>
    req<{ ok: boolean; error?: string | null; servers?: McpServer[]; url?: string }>(
      "/local/mcp", { method: "POST", body: { action, name, ...extra } }),
  inspectorAction: (action: "on" | "off" | "clear") =>
    req<{ ok: boolean; on: boolean }>("/local/inspector", {
      method: "POST",
      body: { action },
    }),
  setSessionTools: (id: string, rules: string[]) =>
    req<{ ok: boolean; disabled_tools: string[] }>(
      `/local/sessions/${encodeURIComponent(id)}/tools`, {
        method: "POST",
        body: { disabled_tools: rules },
      }),
  // The FLOW tab: the switch that holds or releases the session's auto-start.
  setFlowAuto: (id: string, on: boolean) =>
    req<{ ok: boolean }>("/local/flow/auto", { method: "POST", body: { session: id, on } }),
  // The prompt box's FLOW chip: a switch set for this session (null follows SETTINGS
  // again), every one reset, or the steps before `to` skipped ("" = the rest).
  setFlowOption: (id: string, key: FlowOption, on: boolean | null) =>
    req<{ ok: boolean; flow: Flow }>("/local/flow/settings", { method: "POST", body: { session: id, key, on } }),
  resetFlow: (id: string) =>
    req<{ ok: boolean; flow: Flow }>("/local/flow/settings", { method: "POST", body: { session: id, reset: true } }),
  flowSkipTo: (id: string, to: string) =>
    req<{ ok: boolean; flow: Flow }>("/local/flow/step", { method: "POST", body: { session: id, to } }),
  // Skip on a REVIEW in FLOW: the step is done as the work stands, and RETRO follows.
  skipReview: (id: string) => req<{ ok: boolean }>("/local/flow/review", { method: "POST", body: { session: id } }),
  // The goal sheet's buttons: Mark done, Keep going, Edit. A bridge older than
  // this route 404s (it would have read a bare {action} as a clearing /goal).
  goalAction: (id: string, action: "done" | "keep" | "edit", objective?: string) =>
    req<{ ok: boolean; goal: Goal | null }>(
      `/local/sessions/${encodeURIComponent(id)}/goal/act`, {
        method: "POST",
        body: { action, objective },
      }),
  // An empty objective clears the goal; the bridge owns the loop either way.
  setGoal: (id: string, objective: string) =>
    req<{ ok: boolean; goal: Goal | null }>(
      `/local/sessions/${encodeURIComponent(id)}/goal`, {
        method: "POST",
        body: { objective },
      }),
  /** `on` goes with auto_switch: keep the login in Auto-switch, or out of it. */
  accountAction: (action: "add" | "remove" | "disable" | "enable" | "auto_switch", slot?: number, on?: boolean) =>
    req<{ ok: boolean; slot?: number }>("/local/accounts", {
      method: "POST",
      body: { action, ...(slot === undefined ? {} : { slot }), ...(on === undefined ? {} : { on }) },
    }),
  /** The Auto-switch order, first choice first: every login's slot. */
  accountOrder: (slots: number[]) =>
    req<{ ok: boolean }>("/local/accounts", { method: "POST", body: { action: "order", slots } }),
  /** Start a sign-in. No slot: a fresh profile, so the ambient ~/.claude login is
   *  untouched. A slot: that account signs back in where it already lives — the
   *  fix for an expired session, which a new profile would not be. */
  loginBegin: (slot?: number) =>
    req<{ ok: boolean; slot: number; url: string }>("/local/accounts", {
      method: "POST",
      body: { action: "login_begin", ...(slot === undefined ? {} : { slot }) },
    }),
  loginSubmit: (slot: number, code: string) =>
    req<{ ok: boolean; slot: number; email: string | null }>("/local/accounts", {
      method: "POST",
      body: { action: "login_submit", slot, code },
    }),
  loginCancel: (slot: number) =>
    req<{ ok: boolean }>("/local/accounts", {
      method: "POST",
      body: { action: "login_cancel", slot },
    }),
  /** create → the account, masked; a home login also gets the command to run
   *  once in a terminal. The key travels in this body only, never a URL. */
  acpAccount: (body: { action: "create"; agent: string; label: string; kind: "key" | "home"; key?: string }
    | { action: "delete"; id: string }) =>
    req<{ ok: boolean; account?: AcpAccount; login_hint?: string }>("/local/acp/accounts", { method: "POST", body }),
  /** Starts the agent once (up to 120 s). A failed start is a 200 with ok:false
   *  and the reason, so read `ok`, not the status. */
  acpTest: (agent: string, account: string) =>
    req<{ ok: boolean; options?: AcpOptions; error?: string }>("/local/acp/test", {
      method: "POST", body: { agent, account },
    }),
  /** start → the login's state (call again for status; starting twice returns the
   *  running one). account "" is the machine login. */
  acpLogin: (action: "start" | "status" | "cancel", agent: string, account: string) =>
    req<AcpLogin>("/local/acp/login", { method: "POST", body: { action, agent, account } }),
  setAiFeature: (key: string, enabled: boolean) =>
    req<{ ok: boolean; features: AiFeature[] }>("/local/aifeatures", {
      method: "POST",
      body: { key, enabled },
    }),
  /** One change, `{reset: flow}` or `{presets}`; answers with every setting. */
  setFlows: (body: FlowChange) => req<FlowSettings>("/local/flows", { method: "POST", body }),
  /** `confirm`: the switches whose warning was accepted. */
  setDictation: (set: Partial<DictationSettings>, confirm: string[] = []) =>
    req<DictationState>("/local/dictation", { method: "POST", body: { set, confirm } }),
  setDictationKey: (key: string | null) => req<DictationState>("/local/dictation/key", { method: "POST", body: { key } }),
  testDictation: () => req<{ ok: true; account: DictationAccount | null }>("/local/dictation/test", { method: "POST", body: {} }),
  /** `clean`: the words may be tidied as the settings say. Without it every word comes as it was said. */
  dictationStart: ({ clean, edit, session }: RecordingFor) =>
    req<StartAnswer>("/local/dictation/start", { method: "POST", body: { clean, edit, session } }),
  dictationNodes: () => req<{ nodes: DictationNode[] }>("/local/dictation/nodes"),
  /** keepalive: also as the page goes away. */
  dictationFinish: async (id: string, seconds: number) => {
    const r = await fetch("/local/dictation/finish", { method: "POST", keepalive: true, body: JSON.stringify({ id, seconds }),
      headers: { "Content-Type": "application/json", "X-Dash-Token": TOKEN } });
    // 404: the bridge knows no such recording, so there is nothing left to report.
    if (!r.ok && r.status !== 404) throw new Error(`HTTP ${r.status}`);
  },
  /** A finished recording, PCM16 at 16 kHz, to be written out. */
  dictationTranscribe: async (id: string, pcm: Int16Array, clean: boolean, signal?: AbortSignal): Promise<Written> => {
    let r: Response;
    try {
      r = await fetch(`/local/dictation/transcribe?id=${encodeURIComponent(id)}${clean ? "&clean=1" : ""}`, { method: "POST", signal, body: pcm as Int16Array<ArrayBuffer>,
        headers: { "Content-Type": "application/octet-stream", "X-Dash-Token": TOKEN } });
    } catch {
      throw new Error("Couldn't reach Mystical on this computer.");
    }
    const d = (await r.json().catch(() => ({}))) as { text?: string; edited?: string | null; seconds?: number; error?: string; code?: string };
    if (!r.ok || typeof d.text !== "string") throw Object.assign(new Error(d.error || `HTTP ${r.status}`), { status: r.status, data: d });
    return { text: d.text, edited: d.edited };
  },
  setSaver: (key: string, mode: Saver["mode"]) =>
    req<{ ok: boolean; savers: Saver[] }>("/local/savers", {
      method: "POST",
      body: { key, mode },
    }),
  /** Removing Rivendell mid-run is a 409 whose message says so. */
  setIntegration: (id: string, action: "install" | "remove") =>
    req<{ ok: boolean; plugins: Integration[] }>("/local/integrations", {
      method: "POST",
      body: { id, action },
    }),
  /** `value: null` clears the override, falling back to what .env said. */
  setEnvSetting: (key: string, value: string | number | boolean | null) =>
    req<{ ok: boolean; settings: EnvSetting[] }>("/local/envsettings", {
      method: "POST",
      body: { key, value },
    }),
  /** This install's answer to "share anonymous usage?" — null = never asked. */
  usageSharing: () => req<{ share: boolean | null }>("/local/usage-sharing"),
  setUsageSharing: (share: boolean) =>
    req<{ share: boolean }>("/local/usage-sharing", { method: "POST", body: { share } }),
  /** Send the whole desired state each time — the server rewrites both files.
   *  `profile` pins the browser profile the window opens in; null = auto. */
  setStartup: (login: boolean, window: boolean, profile?: string | null) =>
    req<{ ok: boolean; startup: StartupState }>("/local/startup", {
      method: "POST",
      body: { login, window, profile: profile ?? null },
    }),
  /** Answer the bot here, or hand it to the machine standing by. */
  setTelegramHold: (action: "take" | "hand") =>
    req<TelegramHold>("/local/telegram/hold", { method: "POST", body: { do: action } }),
  /** Recompute in the background; poll nextBoard() until `refreshing` clears. */
  refreshNext: (opts?: { project?: string; kind?: NextKind }) =>
    req<NextBoard & { ok: boolean }>("/local/next", {
      method: "POST",
      body: { project: opts?.project, kind: opts?.kind ?? "next" },
    }),
  setDefaultPolicy: (policy: string) =>
    req<{ ok: boolean; policy: string }>("/local/policy/default", {
      method: "POST",
      body: { policy },
    }),
  run: (body: RunBody) =>
    req<RunStarted | RunHeld>("/local/run", { method: "POST", body }),
  // `message`: a Deny's reason, typed in the box under the docked card. `noted`
  // says the bridge passed it to the model (an older bridge drops it). `images`: the
  // box's tray (data URLs), sent with a question's answer or a Deny. Every answer
  // box lands here, so the bell (Notifications) drops that ask's toast now.
  respond: (
    jobId: string,
    body: { request_id: string; behavior?: "allow" | "deny"; answers?: CardAnswer[]; message?: string; images?: string[] },
  ) => req<{ noted?: boolean }>(`/local/run/${encodeURIComponent(jobId)}/respond`, { method: "POST", body }).then((r) => {
    window.dispatchEvent(new CustomEvent("hud:answered", { detail: { job: jobId, request: body.request_id } }));
    return r;
  }),
  // A report a show_report card points at.
  chatReport: (session: string, path: string) => fetchFresh(main.chatReport({ session, path })),
  interrupt: (jobId: string) =>
    req(`/local/run/${encodeURIComponent(jobId)}/interrupt`, { method: "POST", body: {} }),
  // A live job without its events (the cursor is past them all): the pending
  // cards, which a Mystical.app banner turns into buttons (lib/banner).
  job: (jobId: string) =>
    req<JobSnapshot>(`/local/run/${encodeURIComponent(jobId)}?cursor=1000000000`),
  server: (action: "start" | "stop", opts: { cmd?: string } & RunCtx = {}) =>
    req<{ message: string; server: DevServerInfo; servers: DevServerInfo[] }>(
      "/local/server", { method: "POST", body: { action, ...opts } }),
  // Path is historical — this only works out a project's run command now.
  detectRunCommand: (ctx: RunCtx) =>
    req<{ command: string; source: string; explanation: string }>(
      "/local/preview/detect", { method: "POST", body: { ...ctx } }),
  shell: (cursor: number) => req<ShellSnapshot>(`/local/shell?cursor=${cursor}`),
  shellRun: (command: string) =>
    req<{ ok: boolean; error?: string }>("/local/shell", { method: "POST", body: { command } }),
  shellKill: () => req<{ ok: boolean; error?: string }>("/local/shell/kill", { method: "POST", body: {} }),
  // --- interactive PTY terminals (multi-instance xterm.js) ---
  createTerminal: (project: string, cwdRel: string, cols: number, rows: number) =>
    req<{ id?: string; cwd_rel?: string; project?: string; venv?: string; error?: string }>("/local/terminals", {
      method: "POST",
      body: { project, cwd_rel: cwdRel, cols, rows },
    }),
  closeTerminal: (id: string) =>
    req<{ ok: boolean; error?: string }>(`/local/terminals/${encodeURIComponent(id)}/close`, {
      method: "POST",
      body: {},
    }),
  // TERMINALS (the rail): open one in a project's checkout (its branch's worktree) or the home
  // folder, on this machine or (node) a paired one, through its node port; end one.
  openTerminal: (node: string, where: { project: string; branch?: string } | { home: true }, cols = 100, rows = 30) =>
    req<{ id?: string; error?: string; project?: string; branch?: string; home?: boolean; cwd?: string; shell?: string; venv?: string }>(
      termRoute(node, "/local/terminals"), { method: "POST", body: { ...where, cols, rows } }),
  killTerminal: (node: string, id: string) =>
    req<{ ok: boolean; error?: string }>(termRoute(node, `/local/terminals/${encodeURIComponent(id)}/close`), {
      method: "POST",
      body: {},
    }),
  /** The socket a terminal pane reads (server.py _terminal_ws, bridge/term_stream.py): `node` relays
   *  it to that machine; replay=1 asks for what it printed so far, between two control frames. */
  termWsUrl: (id: string, node = "") =>
    `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/local/ws/terminal` +
    `?id=${encodeURIComponent(id)}&token=${encodeURIComponent(TOKEN)}&replay=1` +
    (node ? `&node=${encodeURIComponent(node)}` : ""),
  select: (dir: string) =>
    req<{ project: Project }>("/local/select", { method: "POST", body: { dir } }),
  noticesRead: (ids: number[] | "all") =>
    req<{ ok: boolean; n: number }>("/local/notices", {
      method: "POST", body: ids === "all" ? { op: "read", all: true } : { op: "read", ids } }),
  // The bell's LIMIT row: no slot = wait for the reset; a slot = continue on that login.
  noticeLimit: (session: string, slot?: number) =>
    req<{ ok: boolean }>("/local/notices", { method: "POST", body: { op: "limit", session, ...(slot === undefined ? {} : { slot }) } }),
  // The chat card's DON'T RESUME: drop a limit park, the session goes idle.
  unpark: (session: string) =>
    req<{ ok: boolean }>("/local/notices", { method: "POST", body: { op: "unpark", session } }),
  noticePrefs: (patch: NoticePrefsPatch) =>
    req<{ prefs: NoticePrefs }>("/local/notices", { method: "POST", body: { op: "prefs", patch } }),
  today: () => req<TodayInfo>("/local/today"),
  // branch → operate on that branch's worktree (else the project checkout)
  gitLog: (project: string, limit = 200, branch?: string) =>
    req<{ commits: GitCommit[] }>(
      `/local/git/log?project=${encodeURIComponent(project)}&limit=${limit}${branch ? `&branch=${encodeURIComponent(branch)}` : ""}`,
    ),
  logs: (n = 200) => req<{ lines: string[] }>(`/local/logs?n=${n}`),
  gitDiff: (project: string, path: string, base?: string, head?: string, branch?: string) =>
    req<{ path: string; diff: string }>(
      `/local/git/diff?project=${encodeURIComponent(project)}&path=${encodeURIComponent(path)}${
        base && head ? `&base=${encodeURIComponent(base)}&head=${encodeURIComponent(head)}` : ""
      }${branch ? `&branch=${encodeURIComponent(branch)}` : ""}`,
    ),
  // paths → partial commit of only those files; branch → its worktree
  gitCommit: (project: string, message: string, paths?: string[], branch?: string) =>
    req<{ ok: boolean; output: string }>("/local/git/commit", {
      method: "POST",
      body: { project, message, ...(paths ? { paths } : {}), ...(branch ? { branch } : {}) },
    }),
  // AI-generated commit message for the selected files (one-shot headless Claude)
  commitMessage: (project: string, branch: string, paths: string[]) =>
    req<{ message?: string; error?: string }>("/local/git/commit-message", {
      method: "POST",
      body: { project, branch, paths },
    }),
  // CHANGES panel — stage / unstage / discard working-tree paths.
  gitOp: (project: string, op: "stage" | "unstage" | "discard", paths: string[], branch?: string) =>
    req<{ ok: boolean; output: string }>("/local/git/op", {
      method: "POST",
      body: { project, op, paths, ...(branch ? { branch } : {}) },
    }),
  councilAct: (sid: string, action: string, key?: string) =>
    req<CouncilBrief>(`/local/council/${encodeURIComponent(sid)}`, { method: "POST", body: { action, key } }),
  saveCouncilSettings: (patch: Partial<CouncilSettings>) =>
    req<CouncilSettings>("/local/council/settings", { method: "POST", body: patch }),
  gitPush: (project: string, branch?: string) =>
    req<{ ok: boolean; output: string }>("/local/git/push", {
      method: "POST",
      body: { project, ...(branch ? { branch } : {}) },
    }).then(pushed(project, branch)),
  gitPull: (project: string, branch?: string) =>
    req<{ ok: boolean; output: string }>("/local/git/pull", {
      method: "POST",
      body: { project, ...(branch ? { branch } : {}) },
    }),
  gitFetch: (project: string, branch?: string) =>
    req<{ ok: boolean; output: string }>("/local/git/fetch", {
      method: "POST",
      body: { project, ...(branch ? { branch } : {}) },
    }),
  // Diverged: the upstream merged in as a merge commit, never a rebase. A clash
  // changes nothing and names its files.
  gitMergeUpstream: (project: string, branch?: string) =>
    req<{ ok: boolean; output: string; clash: string[] }>("/local/git/merge-upstream", {
      method: "POST",
      body: { project, ...(branch ? { branch } : {}) },
    }),
  // Update: the base merged into this branch (a clash changes nothing and names its files).
  gitUpdateBase: (project: string, base: string, branch?: string) =>
    req<{ ok: boolean; output: string; clash: string[] }>("/local/git/update-base", {
      method: "POST", body: { project, base, ...(branch ? { branch } : {}) },
    }),
  // The newest unpushed commit taken back, its changes kept staged.
  gitUndoCommit: (project: string, branch?: string) =>
    req<{ ok: boolean; output: string }>("/local/git/undo-commit", {
      method: "POST", body: { project, ...(branch ? { branch } : {}) },
    }),
  // --- EDITOR tab: browse / read / write any file in the branch's working tree ---
  /** What the composer completes from disk (bridge/complete.py). */
  completePaths: (project: string | null, prefix: string) =>
    fetchFresh(main.paths({ project: project ?? "", prefix })),
  // The composer's two lists, read once you type (Composer) and kept a few minutes: on a big
  // repo on a paired machine they are 2 MB and 0.6 MB, and every chat switch used to read both.
  completeSymbols: (project: string) => queryClient.fetchQuery({ ...main.symbols({ project }), staleTime: COMPLETIONS_FOR }),
  filesTree: (project: string, branch?: string) => fetchFresh(main.filesTree({ project, branch: branch || undefined })),
  // What git doesn't ignore, as Claude Code's own @ picker: ./ and ~/ paths still reach the rest.
  mentionFiles: (project: string) => queryClient.fetchQuery({ ...main.filesTree({ project, ignored: 0 }), staleTime: COMPLETIONS_FOR }),
  fileWrite: (project: string, path: string, content: string, branch?: string) =>
    req<{ ok: boolean; error?: string }>("/local/files/write", {
      method: "POST",
      body: { project, path, content, ...(branch ? { branch } : {}) },
    }),
  fileFormat: (project: string, path: string, content: string, branch?: string) =>
    req<{ ok: boolean; content?: string; tool?: string; error?: string }>("/local/files/format", {
      method: "POST",
      body: { project, path, content, ...(branch ? { branch } : {}) },
    }),
  /** Show an absolute path in the OS file manager (lib/revealfile). */
  revealFile: (path: string) =>
    req<{ ok: boolean }>("/local/files/reveal", { method: "POST", body: { path } }),
  /** Every session's prompts, newest first and deduped — what Ctrl+R searches. */
  promptHistory: () => fetchFresh(main.prompts()),
  /** Mint a read-only link to one session, or revoke every link it has. The
   *  page is served by the bridge itself — which binds loopback, so a link only
   *  opens elsewhere if you deliberately expose the port. */
  share: (sessionId: string, opts: { days?: number; revoke?: boolean } = {}) =>
    req<{ ok: boolean; token?: string; url?: string; expires?: number; revoked?: number }>(
      `/local/sessions/${encodeURIComponent(sessionId)}/share`,
      { method: "POST", body: opts },
    ),
  /** Rename one session, or (no title) have the model name it again. */
  retitle: (sessionId: string, title?: string) =>
    req<{ ok: boolean; generating?: boolean; session?: SessionBrief }>(
      `/local/sessions/${encodeURIComponent(sessionId)}/retitle`,
      { method: "POST", body: title ? { title } : {} },
    ),
  fileOp: (project: string, op: FileOp, path: string, to?: string, branch?: string) =>
    req<{ ok: boolean; path?: string; error?: string }>("/local/files/op", {
      method: "POST",
      body: { project, op, path, ...(to ? { to } : {}), ...(branch ? { branch } : {}) },
    }),
  projectSettings: (ctx: RunCtx) =>
    fetchFresh(main.projectSettings({ cwd: ctx.cwd || undefined, cwd_rel: ctx.cwd_rel || undefined, project: ctx.project || undefined, branch: ctx.branch || undefined })),
  setProjectSettings: (
    ctx: RunCtx,
    patch: { run_cmd?: string; prod_url?: string; design_project?: string; hidden?: boolean; name?: string;
             mark?: ProjectMark | null; logo_data?: string; map?: boolean },
  ) =>
    req<{
      ok: boolean;
      mark?: ProjectMark | null; // absent: a bridge older than marks ignored it
      run_cmd?: string | null;
      prod_url?: string | null;
      design_project?: string | null;
      hidden?: boolean;
      name?: string | null;
      map?: boolean;
    }>("/local/project/settings", {
      method: "POST",
      body: { ...ctx, ...patch },
    }),
  workspacePrefs: (body: { last?: string; display?: WorkspaceDisplay; snoozed?: string[]; declined?: boolean }) =>
    req<WorkspaceSet>("/local/workspaces/prefs", { method: "POST", body }),
  /** Every project with sessions, under its top folder (bridge/folderscan.discover):
   *  the Sort your folders card. An older bridge 404s: no card. */
  discoverFolders: <T,>() => req<T>("/local/workspaces/discover"),
  /** The whole set at once. `images`: {workspace id: base64} for pictures picked in this edit. */
  saveWorkspaces: (body: { workspaces: Workspace[]; assign: Record<string, string>; images?: Record<string, string>; folders?: FolderRule[] }) =>
    req<WorkspaceSet>("/local/workspaces", { method: "POST", body }),
  /** The Main area's whole Tab strip, on the version it was read at (bridge/tabs.py): a stale
   *  base throws with `status` 409 and the current strip as `data`. */
  saveTabs: (body: { base: number; tabs: Tab[] }) =>
    req<TabStrip & { ok: boolean }>("/local/tabs", { method: "POST", body }),
  pickLogos: (action: "pick" | "undo") =>
    req<PickResult & { undone?: number }>("/local/project-mark/pick", { method: "POST", body: { action } }),
  /** `account`: the login's slot; left out, the bridge's default login. */
  styleStart: (sheet: string, sig: string, hashes: Record<string, string>, account?: number) =>
    req<StyleRun>("/local/project-mark/style", { method: "POST", body: { action: "start", sheet, sig, hashes, account } }),
  styleStop: () => req<StyleRun>("/local/project-mark/style", { method: "POST", body: { action: "stop" } }),
  styleUndo: (project?: string) =>
    req<{ undone: number }>("/local/project-mark/style", { method: "POST", body: { action: "undo", ...(project ? { project } : {}) } }),
  designPrompt: (ctx: RunCtx, kind: "link" | "pull" | "push", name?: string) =>
    req<{ prompt?: string; error?: string }>(
      `/local/design/prompt?kind=${kind}&${ctxQuery(ctx)}${name ? `&name=${encodeURIComponent(name)}` : ""}`),
  // The chat header's PR chip. `force` (focus, a push) still has a 10s floor
  // in the bridge. `session` is only used for the Telegram ping's button.
  prStatus: (project: string, branch: string, session?: string, force = false) =>
    req<PrStatus>(
      `/local/github/pr/status?project=${encodeURIComponent(project)}&branch=${encodeURIComponent(branch)}${
        session ? `&session=${encodeURIComponent(session)}` : ""}${force ? "&force=1" : ""}`),
  taskSkip: (project: string, branch: string) =>
    req<{ task: TaskState | null }>("/local/rivendell/taskstate", { method: "POST", body: { project, branch, state: "skip" } }),
  // --- rivendell instances (PR-review plugin — bridge/rivendell_instances.py) ---
  addRivendell: (body: RivendellInput) =>
    req<{ ok: boolean; instance: RivendellInstance }>("/local/rivendell", {
      method: "POST", body: { op: "add", ...body },
    }),
  updateRivendell: (id: string, body: RivendellInput) =>
    req<{ ok: boolean; instance: RivendellInstance }>("/local/rivendell", {
      method: "POST", body: { op: "update", id, ...body },
    }),
  removeRivendell: (id: string) =>
    req<{ ok: boolean }>("/local/rivendell", { method: "POST", body: { op: "remove", id } }),
  acceptRivendell: (instance_id: string, key: string) =>
    req<{ ok: boolean }>("/local/rivendell/queue", { method: "POST", body: { op: "accept", instance_id, key } }),
  rejectRivendell: (instance_id: string, key: string) =>
    req<{ ok: boolean }>("/local/rivendell/queue", { method: "POST", body: { op: "reject", instance_id, key } }),
  // The RIVENDELL tab: IMPLEMENT on a repo's open task.
  rivendellImplement: (instance_id: string, task_id: string, note = "") =>
    req<{ ok: boolean; request: { id: string; status: string } }>("/local/rivendell/implement", {
      method: "POST", body: { instance_id, task_id, note },
    }),
  // A Butler (bridge/butler.py; ButlerBoard). Elevate and the task moves answer with the board.
  butlerElevate: (session_id: string) =>
    req<ButlerBoard>("/local/butler/elevate", { method: "POST", body: { session_id } }),
  butlerStepDown: (session_id: string) =>
    req<{ ok: boolean }>("/local/butler/step-down", { method: "POST", body: { session_id } }),
  /** Your answer to a task's card, straight to its session's job; 409 once it was answered. */
  butlerRespond: (session_id: string, task: string, request_id: string,
                  opts: { behavior?: "allow" | "deny"; answers?: CardAnswer[]; message?: string }) =>
    req<{ ok: boolean }>("/local/butler/respond", { method: "POST", body: {
      session_id, task, request_id, behavior: opts.behavior ?? "allow",
      ...(opts.answers ? { answers: opts.answers } : {}), ...(opts.message ? { message: opts.message } : {}) } }),
  butlerTask: (session_id: string, task: string, state: "done" | "failed" | "cancelled" | "queued", note?: string) =>
    req<ButlerBoard>("/local/butler/task", { method: "POST", body: { session_id, task, state, ...(note ? { note } : {}) } }),
  butlerTell: (session_id: string, task: string, text: string) =>
    req<{ ok: boolean; said?: string }>("/local/butler/tell", { method: "POST", body: { session_id, task, text } }),
  /** Removes the finished tasks from the board. */
  /** Pin a Butler to the top of the sessions list, name its card, or set its image ("" removes it). */
  butlerPin: (session_id: string, on: boolean, name?: string, logo_data?: string) =>
    req<ButlerBoard>("/local/butler/pin", { method: "POST", body: { session_id, on, ...(name === undefined ? {} : { name }), ...(logo_data === undefined ? {} : { logo_data }) } }),
  /** Take a Butler out of its project title's shortcuts, or put it back. Your next message to it does too. */
  butlerDismiss: (session_id: string, on: boolean) =>
    req<{ ok: boolean }>("/local/butler/dismiss", { method: "POST", body: { session_id, on } }),
  butlerUpdates: (session: string, mode: string, query: string, before: number) =>
    req<ButlerUpdates>(`/local/butler/updates?${new URLSearchParams({ session, mode, query, before: String(before) })}`),
  followups: (session: string, skip: number) =>
    req<import("./lib/followups").FollowUps>(`/local/butler/followups?${new URLSearchParams({ session, skip: String(skip) })}`),
  followup: (session_id: string, what: "defer" | "resolve" | "reopen", id: string, more: { until?: number | null; result?: string }) =>
    req<{ ok: boolean }>(`/local/butler/followup/${what}`, { method: "POST", body: { session_id, id, ...more } }),
  followupSave: (session_id: string, save: import("./lib/followups").FollowSave) =>
    req<{ ok: boolean; id: string; added: boolean }>("/local/butler/followup/save", { method: "POST", body: { session_id, ...save } }),
  butlerRead: (session_id: string, ids: number[]) =>
    req<{ ok: boolean }>("/local/butler/read", { method: "POST", body: { session_id, ids } }),
  /** Start recommended tasks: each becomes one task on the Butler's board, once however often it is sent. */
  recsStart: (session_id: string, ids: string[]) =>
    req<RecCards>("/local/butler/recs/start", { method: "POST", body: { session_id, ids } }),
  recsDismiss: (session_id: string, id: string, on: boolean) =>
    req<RecCards>("/local/butler/recs/dismiss", { method: "POST", body: { session_id, id, on } }),
  /** Your note on one, "" to clear it. `rev` is the note_rev it was typed over: 409 when that has moved on. */
  recsNote: (session_id: string, id: string, text: string, rev: number) =>
    req<RecCards>("/local/butler/recs/note", { method: "POST", body: { session_id, id, text, rev } }),
  butlerClear: (session_id: string) =>
    req<ButlerBoard>("/local/butler/clear", { method: "POST", body: { session_id } }),
  /** A Retrospective (bridge/retro.py): start one (or get the open one), save an item as you go, send or drop it. */
  retroStart: (session_id: string, scope: "since-last" | "24h" | "open") =>
    req<RetroView>("/local/butler/retro/start", { method: "POST", body: { session_id, scope } }),
  retroStop: (session_id: string, retro: string) =>
    req<RetroView>("/local/butler/retro/stop", { method: "POST", body: { session_id, retro } }),
  retroItem: (session_id: string, edit: RetroEdit) =>
    req<RetroItem>("/local/butler/retro/item", { method: "POST", body: { session_id, ...edit } }),
  retroSubmit: (session_id: string) =>
    req<{ ok: boolean; sent: string }>("/local/butler/retro/submit", { method: "POST", body: { session_id } }),
  retroDismiss: (session_id: string) =>
    req<{ ok: boolean }>("/local/butler/retro/dismiss", { method: "POST", body: { session_id } }),
  /** START or PARK the rows you ticked on a Spin-off card, each with the project and flow you left it on. */
  spinoffFollow: (session_id: string, card: string, on: boolean) =>
    req<SpinCards>("/local/spinoffs/follow", { method: "POST", body: { session_id, card, on } }),
  spinoffTap: (session_id: string, card: string, how: "start" | "park", rows: { n: number; project?: string; flow?: string }[]) =>
    req<SpinCards>(`/local/spinoffs/${how}`, { method: "POST", body: { session_id, card, rows } }),
  /** RUN AGAIN on a failed job's bar (bridge rivendell.rerun). A bridge from
   *  before the route 404s, which the bar reads as "restart the bridge". */
  rivendellAgain: (session_id: string) =>
    req<{ ok: boolean; request: { id?: string } }>("/local/rivendell/again", { method: "POST", body: { session_id } }),
  // TEST LINK: a ping/pong round trip on the live socket, or a re-dial of a
  // parked token (bridge/rivendell.py Worker.test_link). 409 when it's off.
  rivendellTest: (instance_id: string, job = false) =>
    req<RivendellTest>("/local/rivendell/test", { method: "POST", body: { instance_id, job } }),
  // DEVICE RUNS: Share this device, Set up / Remove (one Mac password prompt, up
  // to 15 minutes before it answers), and the Claude account for device runs.
  updateRivendellDevice: (body: RivendellDeviceInput) =>
    req<{ ok: boolean; instances: RivendellDevice[] }>("/local/rivendell/devices", { method: "POST", body }),
  rivendellDeviceSetup: (action: "setup" | "remove") =>
    req<{ ok: boolean; error: string | null; instances: RivendellDevice[] }>("/local/rivendell/devices/setup", {
      method: "POST", body: { action },
    }),
  // TEAM (bridge/team.py): the roster, what teammates sent here, what you sent. An
  // older bridge answers 404 "not found": the TEAM tab says to restart it.
  teamPreview: (session: string) =>
    req<TeamPreview>(`/local/rivendell/team/preview?session=${encodeURIComponent(session)}`),
  teamSend: (body: TeamSend) =>
    req<{ ok: boolean; share: Share }>("/local/rivendell/team/send", { method: "POST", body }),
  teamContinue: (id: string, opts?: { into?: "yours"; project?: string }) =>
    req<ContinuePlan>("/local/rivendell/team/continue", { method: "POST", body: { id, ...opts } }),
  // CONTINUE HERE: their session as yours in `project` (or the new worktree `cwd` their code went
  // into), its history on screen and the composer empty. NEW SESSION FROM IT is teamContinue's template.
  teamAdopt: (id: string, project: string, cwd?: string) =>
    req<{ ok: boolean; session: SessionBrief }>("/local/rivendell/team/adopt", {
      method: "POST", body: { id, project, ...(cwd ? { cwd } : {}) },
    }),
  teamEarlier: (id: string) =>
    req<TeamEarlier>(`/local/rivendell/team/earlier?id=${encodeURIComponent(id)}`),
  teamClone: (id: string) =>
    req<{ ok: boolean; project: string; path: string }>("/local/rivendell/team/clone", { method: "POST", body: { id } }),
  teamInstall: (id: string, cwd: string) =>
    req<{ ok: boolean; steps: InstallStep[] }>("/local/rivendell/team/install", { method: "POST", body: { id, cwd } }),
  teamUnpack: (id: string, cwd: string) =>
    req<{ ok: boolean; files: number }>("/local/rivendell/team/unpack", { method: "POST", body: { id, cwd } }),
  teamState: (id: string, state: "opened" | "continued" | "dismissed", session?: string) =>
    req<{ ok: boolean }>("/local/rivendell/team/state", { method: "POST", body: { id, state, ...(session ? { session } : {}) } }),
  // STOP RUN on the teammate's run going on this device (its session's id). 404
  // when it isn't the run going here, or from an older bridge that has no route.
  stopDeviceRun: (session: string) =>
    req<{ ok: boolean }>("/local/device-runs/stop", { method: "POST", body: { session } }),
  // --- host vitals + weather (WORKSPACE panel ambient widgets) ---
  setWeatherPlace: (p: Place) =>
    req<Weather & { error?: string }>("/local/weather/place", { method: "POST", body: p }),
  setWeatherUnit: (unit: string) =>
    req<Weather & { error?: string }>("/local/weather/unit", {
      method: "POST",
      body: { unit },
    }),
  // --- branches, worktrees, PRs (unified projects view + Analyze modal) ---
  branches: (project: string) => fetchFresh(code.branches({ project })),
  worktrees: (project: string) => fetchFresh(code.worktrees({ project })),
  compare: (project: string, base: string, head: string, dots?: 2 | 3) =>
    req<CompareInfo>(
      `/local/git/compare?project=${encodeURIComponent(project)}&base=${encodeURIComponent(base)}&head=${encodeURIComponent(head)}${
        dots === 2 ? "&dots=2" : ""
      }`,
    ),
  checkout: (project: string, ref: string) =>
    req<{ ok: boolean; output: string }>("/local/git/checkout", {
      method: "POST",
      body: { project, ref },
    }),
  deleteBranch: (project: string, name: string, force = false) =>
    req<{ ok: boolean; output: string }>("/local/git/branch/delete", {
      method: "POST",
      body: { project, name, force },
    }),
  merge: (project: string, branch: string, into?: string) =>
    req<{ ok: boolean; output: string }>("/local/git/merge", {
      method: "POST",
      body: { project, branch, into },
    }),
  worktreeAdd: (project: string, branch: string, parent?: string, create = true) =>
    req<{ ok: boolean; path: string; rel: string; branch: string; output: string }>(
      "/local/git/worktree",
      { method: "POST", body: { project, branch, parent, create } },
    ),
  // archive: the worktree's git-ignored scratch (.mystical, .superpowers) moves to the
  // repo's .mystical/archive first; `kept` says where. Refused while a turn runs in it.
  worktreeRemove: (project: string, path: string, branch?: string, delete_branch = false, archive = false) =>
    req<{ ok: boolean; output: string; kept?: string }>("/local/git/worktree/remove", {
      method: "POST",
      body: { project, path, branch, delete_branch, archive },
    }),
  // BRANCHES ⋯ Target ▸: the branch this one goes into ("" none, null back to the guess).
  setBranchTarget: (project: string, branch: string, target: string | null) =>
    req<{ targets: Record<string, string> }>("/local/git/branch/target", {
      method: "POST",
      body: { project, branch, target },
    }),
  createPr: (project: string, head: string, base: string, title: string, body?: string) =>
    req<{ ok: boolean; url: string; number: number | null; output: string }>(
      "/local/github/pr",
      { method: "POST", body: { project, head, base, title, body } },
    ).then(pushed(project, head)),
  /** NEW PROJECT (bridge/newproject.py). `confirm` back means nothing was done:
   *  show the notices and send again with `confirmed`. */
  createProject: (body: NewProjectBody) =>
    req<{ project?: Project; session?: SessionBrief; job_id?: string | null; notes?: string[]; confirm?: NewProjectNote[]; path?: string }>(
      "/local/projects/create",
      { method: "POST", body },
    ),
  /** Subfolders of what is typed, and what the create call would find there. */
  paths: (q: string, kind: "folder" | "clone") =>
    req<PathList>(`/local/paths?q=${encodeURIComponent(q)}&kind=${kind}`),
  /** An empty path field's offer: recent project folders, then repos with no session yet. */
  pathSuggest: () => req<PathSuggest>("/local/paths?mode=suggest"),
  /** A project's folder in this machine's file manager (OPEN ON COMPUTER). */
  openProject: (project: string) => req<{ ok: boolean }>("/local/projects/open", { method: "POST", body: { project } }),
  /** Stop allowing a folder outside the projects folder. Nothing on disk changes. */
  removeRoot: (project: string) => req<{ ok: boolean; roots: string[] }>("/local/roots/remove", { method: "POST", body: { project } }),
  // --- prompt queue (per session) ---
  queue: (sessionId: string) => fetchFresh(main.queue({ session: sessionId })),
  queueEnqueue: (body: {
    session_id: string; text: string; prompt: string; images?: string[];
    sel?: { tag: string; label: string }[]; width?: number; project?: string;
    effort?: string; surface?: string;
    model?: string; permission_mode?: string; style?: string; // only a kind's preset; a plain prompt runs on the session's
  }) => req<QueueSnapshot & { item_id: string }>(
    "/local/queue/enqueue", { method: "POST", body }),
  queueOp: (op: QueueOp, body: Record<string, unknown>) =>
    req<QueueSnapshot & { saved?: string }>(`/local/queue/${op}`, { method: "POST", body }),
  // A waiting session (bridge/waits.py): wake it now, or drop the wait.
  waitAction: (sessionId: string, action: "resume" | "cancel") =>
    req<{ ok: boolean }>(`/local/sessions/${encodeURIComponent(sessionId)}/wait`, { method: "POST", body: { action } }),
  // --- slash commands: what `/` offers in the composer (lib/slash.ts) ---
  // The /command that fits the composer's text, or null (also when SKILL ROUTER is off).
  route: (body: { project: string; cwd?: string; session?: string; text: string; prompts: string[]; last_status?: string; ctx_tokens?: number; first: boolean }) =>
    req<{ route: Route | null }>("/local/route", { method: "POST", body }),
  // --- skills (project + system SKILL.md dirs, and the built-in catalog) ---
  installSkill: (id: string, scope: SkillScope, project?: string | null) =>
    req<{ ok: boolean; error: string | null; project: InstalledSkill[]; system: InstalledSkill[] }>(
      "/local/skills/install", { method: "POST", body: { id, scope, project } }),
  // Re-installing IS the update — install overwrites what the catalog owns.
  checkSkillUpdates: (project?: string | null) =>
    req<{ outdated: { id: string; scope: SkillScope }[]; checked: number; unreachable: number }>(
      "/local/skills/check", { method: "POST", body: { project } }),
  removeSkill: (id: string, scope: SkillScope, project?: string | null) =>
    req<{ ok: boolean; error: string | null; project: InstalledSkill[]; system: InstalledSkill[] }>(
      "/local/skills/remove", { method: "POST", body: { id, scope, project } }),
  // --- plugins (marketplaces, via Claude Code's own `claude plugin`) ---
  // Every mutation answers with the fresh listing, so callers never refetch.
  pluginAct: (action: PluginAction, id: string, extra?: { scope?: string; enabled?: boolean }) =>
    req<{ ok: boolean; error: string | null } & PluginsInfo>(
      `/local/plugins/${action}`, { method: "POST", body: { id, ...extra } }),
  // --- MAP tab: graphify knowledge graph (graph.html) ---
  graphExplain: (project: string, q: string) =>
    req<{ text: string }>(
      `/local/graph/explain?project=${encodeURIComponent(project)}&q=${encodeURIComponent(q)}`,
    ),
  graphUpdate: (project: string) =>
    req<GraphState>("/local/graph/update", { method: "POST", body: { project } }),
  graphHtmlUrl: (project: string) =>
    `/local/graph/html?project=${encodeURIComponent(project)}`,
  installGraphify: () => req<GraphInstall>("/local/graph/install", { method: "POST", body: {} }),
  // --- LEARN tab: per-turn lessons in <repo>/.mystical/learn/ ---
  setLessonsForRepo: (project: string, on: boolean) =>
    req<{ repo_enabled: boolean }>("/local/learn/toggle", { method: "POST", body: { project, on } }),
  // --- MOVE ---
  moveExport: (out: string, skip: string[]) =>
    req<MoveJob>("/local/move/export", { method: "POST", body: { out, skip } }),
  moveStartRead: (path: string) => req<MoveJob>("/local/move/read", { method: "POST", body: { path } }),
  moveImport: (skip: string[]) => req<MoveJob>("/local/move/import", { method: "POST", body: { skip } }),
  moveCancel: () => req<{ ok: boolean }>("/local/move/cancel", { method: "POST", body: {} }),
  moveDismiss: (id: string) => req<{ ok: boolean }>("/local/move/dismiss", { method: "POST", body: { id } }),
  moveForget: () => req<{ ok: boolean }>("/local/move/forget", { method: "POST", body: {} }),
  moveDelete: (path: string) => req<{ ok: boolean }>("/local/move/delete", { method: "POST", body: { path } }),

  // --- SETTINGS ▸ System ▸ Storage (bridge/storage.py) ---
  /** Ticket sets, newest first (bridge/tickets.py summaries). */
  tickets: () => req<{ sets: TicketSet[] }>("/local/tickets"),
  retryTicket: (folder: string, n: string) =>
    req<{ text: string }>("/local/tickets/retry", { method: "POST", body: { folder, n } }),
  /** A ticket of yours is done: what waits on it starts. */
  goTicket: (folder: string, n: string) =>
    req<{ text: string }>("/local/tickets/go", { method: "POST", body: { folder, n } }),
  /** A stopped set builds again, once what stopped it is fixed. */
  buildTickets: (folder: string) =>
    req<{ text: string }>("/local/tickets/build", { method: "POST", body: { folder } }),
  /** A set waiting in `approve` (its flow's AUTO-START off) is approved and builds. */
  approveTickets: (folder: string) =>
    req<{ text: string }>("/local/tickets/approve", { method: "POST", body: { folder } }),
  /** Not now on a set waiting in `approve`: it stops, out of Needs you; Build makes it wait again. */
  declineTickets: (folder: string) =>
    req<{ text: string }>("/local/tickets/decline", { method: "POST", body: { folder } }),
  cleanupTickets: (folder: string) =>
    req<{ removed: string[]; skipped: string[] }>("/local/tickets/cleanup", { method: "POST", body: { folder } }),
  clearStorage: (clear: StorageClear[], move_files: string[] = []) =>
    req<{ freed: number; errors: string[] }>("/local/storage/clear", { method: "POST", body: { clear, move_files } }),
};

/** Query string for a run context (cwd/project/branch), omitting blanks. */
function ctxQuery(ctx: RunCtx): string {
  const p = new URLSearchParams();
  if (ctx.cwd) p.set("cwd", ctx.cwd);
  if (ctx.cwd_rel) p.set("cwd_rel", ctx.cwd_rel);
  if (ctx.project) p.set("project", ctx.project);
  if (ctx.branch) p.set("branch", ctx.branch);
  return p.toString();
}

/** Subscribe to the live dev-server log stream (SSE). One stream carries every
 *  concurrent server, so each line names the run dir it came from (null for the
 *  initial snapshot, which is the primary server's). Returns an unsubscribe fn. */
export function logStream(onLine: (line: string, dir: string | null) => void): () => void {
  const es = new EventSource(`/local/stream/logs?token=${encodeURIComponent(TOKEN)}`);
  es.onmessage = (e) => {
    try {
      const d = JSON.parse(e.data);
      if (typeof d.line === "string") onLine(d.line, typeof d.dir === "string" ? d.dir : null);
    } catch {
      /* ignore */
    }
  };
  return () => es.close();
}

/** Subscribe to a session's prompt queue (SSE). Each message is a full snapshot
 * (the server publishes one on every change). Returns an unsubscribe fn. */
export function queueStream(sessionId: string, onSnap: (snap: QueueSnapshot) => void): () => void {
  const es = new EventSource(
    `/local/stream/queue/${encodeURIComponent(sessionId)}?token=${encodeURIComponent(TOKEN)}`);
  es.onmessage = (e) => {
    try { onSnap(JSON.parse(e.data) as QueueSnapshot); } catch { /* ignore */ }
  };
  return () => es.close();
}

/** Subscribe to a session's run events (SSE), from `cursor`. Used by the progress
 * sidebar to render the running prompt's live tool-call stream (a turn's events
 * carry turn_id === its job_id). Returns an unsubscribe fn. */
export function sessionStream(
  sessionId: string, cursor: number, onEvent: (ev: StoreEvent) => void,
): () => void {
  const es = new EventSource(
    `/local/stream/session/${encodeURIComponent(sessionId)}?cursor=${cursor}&token=${encodeURIComponent(TOKEN)}`);
  es.onmessage = (e) => {
    try { onEvent(JSON.parse(e.data) as StoreEvent); } catch { /* ignore */ }
  };
  return () => es.close();
}
