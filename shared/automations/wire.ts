/**
 * What a desktop sends and takes on the routes behind automations, waits and notices.
 *
 * Read from the source at 89bc66d1 (bridge/automations.py, autoparse.py, waits.py, notices.py,
 * dashboard/server.py, multi_api.py) and held to the real handlers' answers by
 * contract/automations. Every object can carry more than its type says. Nothing proposed is here.
 */
import type { Level } from "../node/index.ts";

export type Check = { kind: "none" } | { kind: "command"; command: string } | { kind: "script"; script: string };
/** Times are the desktop's local wall clock. `days`: 0 is Monday; left out means every day. */
export type Trigger =
  | { kind: "timer"; every: number; check: Check }
  | { kind: "daily"; count: number; start: string; end: string; days?: number[] }
  | { kind: "once"; at: string }
  | { kind: "path"; paths: string[] }
  | { kind: "telegram"; command: string };
export type Kind = Trigger["kind"];

/** `status` can stay "running" for good after a desktop's restart: only its memory knew (AUTO-F5). */
export interface RunRow { at: number; why: string; session_id: string; status: string; said?: string; tokens?: number; asked?: boolean }

export interface Auto {
  id: string; name: string; prompt: string;
  /** The project's key, "/shop". It runs in that folder: there is no field for a worktree. */
  project: string;
  mode: string; chat: "new" | "same"; trigger: Trigger; model?: string;
  enabled: boolean;
  /** The continuing chat, once `chat: "same"` has run. It stays when `project` or `chat` is changed. */
  session_id?: string;
  /** The time a one-time run has used up. */
  spent?: string;
  created?: number; last_check?: number; last_fire?: number;
  next_at: number | null; upcoming?: number[];
  running: boolean; waiting?: boolean;
  runs: RunRow[]; note: string;
}
/** GET automations, and the answer of toggle and delete. `now` is the desktop's clock, epoch seconds. */
export interface Listing { automations: Auto[]; projects: string[]; modes: string[]; kinds: string[]; models: string[]; now: number }
/**
 * POST automations/save. An `id` the desktop doesn't know makes a **new** automation, with a 200.
 * An unknown mode is saved as "acceptEdits" and an unknown chat as "new", also with a 200.
 */
export interface SaveBody { id?: string; name: string; prompt: string; project: string; mode: string; chat: "new" | "same"; model: string; trigger: Trigger; enabled?: boolean }
/** POST automations/test. It really runs the command, for at most 60 s. */
export interface Tested { go: boolean; output: string; why: string; broken?: boolean; error?: string }
/** POST automations/parse. Saves nothing. `by: "model"`: a small model was asked, once. */
export interface Parsed {
  draft: { name: string; prompt: string; project: string; mode: string; chat: "new" | "same"; model: string; trigger: Trigger | null };
  unparsed: string[]; found: string[]; by: "rules" | "model";
}

/** The status map's rows with state "waiting" (GET running). `on`: a chat waits for that one. `checks`: for its checks. `agents`: for its helpers. */
export interface WaitStatus { state: string; label: string; on?: string; then?: string; since?: number; checks?: unknown[]; agents?: number }

export type Route = "off" | "away" | "always";
export interface EventPrefs { pop: boolean; sound: string; tg: Route }
export interface Quiet { on: boolean; from: string; to: string; needs: boolean }
export interface Prefs { events: Record<string, EventPrefs>; quiet: Quiet; away_min: number }
export interface NoticeRow { id: number; at: number; kind: string; verb: string; group: string; tier: string; title: string; body: string; read: boolean; meta: { session_id?: string; project?: string } }
/** GET notices. `telegram` false: that desktop sends nothing to Telegram. `quiet`: quiet hours are on now. */
export interface Notices { notices: NoticeRow[]; prefs: Prefs; quiet: boolean; telegram: boolean }

/** The routes in here and the lowest level each needs: node_peer.py ALLOW, checked by contract/automations. */
export const AUTO_ROUTES: readonly { method: "GET" | "POST"; path: string; level: Level }[] = [
  { method: "GET", path: "automations", level: "admin" },
  ...["save", "toggle", "delete", "run", "test", "preview", "parse", "try", "script"].map((x) => ({ method: "POST", path: `automations/${x}`, level: "admin" }) as const),
  { method: "GET", path: "running", level: "admin" },
  { method: "POST", path: "sessions/<id>/wait", level: "admin" },
  { method: "GET", path: "notices", level: "admin" },
  { method: "POST", path: "notices", level: "admin" },
  { method: "GET", path: "projects", level: "run" },
  { method: "GET", path: "sessions", level: "work" },
  { method: "GET", path: "sessions/<id>", level: "work" },
  { method: "GET", path: "git/worktrees", level: "work" },
];
