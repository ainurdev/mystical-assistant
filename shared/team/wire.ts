/**
 * What a desktop says and takes about a chat's agents, read from the source at 89bc66d1
 * (bridge/multi_api.py, channel.py, agent_tree.py, agents.py, agent_team.py). contract/team/answers.json
 * holds real answers of those handlers. Fields nobody uses here are left out, not renamed.
 *
 * Three kinds of agent look alike in a list and aren't:
 *   member     a Mystical helper. A session of its own: it can be messaged, stopped and opened.
 *   subagent   Claude's own. It lives inside one turn. No route messages or stops it.
 *   opaque     another provider's own. The desktop knows that it exists, and nothing more.
 */
import type { Level } from "../node/index.ts";

export interface AgentRow {
  /** Its own on one desktop. Two desktops can have the same. */
  key: string;
  /** "main", "member", "subagent", "opaque", or a word a newer desktop made up. */
  kind: string;
  name: string;
  provider?: string;
  account?: string | null;
  model?: string | null;
  /** running, idle, done, failed, stopped, merged, discarded, unknown. */
  status: string;
  /** A card of its own waits for an answer. */
  needs: boolean;
  /** False: nothing more of it can be read. */
  detail: boolean;
  /** A helper's or main's own session. For a sub-agent, the session it works in. Null: on another machine. */
  session_id?: string | null;
  agent_id?: string;
  workflow?: string | null;
  started?: number | null;
  updated?: number | null;
  /** Who started it, by name. */
  owner?: string;
  /** A writer, with its own copy of the code. */
  write?: boolean;
  brief?: string;
  conflict?: boolean;
  merged?: boolean;
  has_copy?: boolean;
  /** The last thing it said or did. */
  activity?: string;
}

export type HelpersRule = "off" | "ask" | "auto";
export interface Limits { helpers: HelpersRule; max_agents: number; max_hops: number; per_account: number }
/** A chat's own picks over that desktop's defaults, as they hold now. */
export interface TeamConfig extends Limits { held: boolean }
export const RANGES = { max_agents: [1, 20], max_hops: [1, 200], per_account: [1, 20] } as const;

export interface Message {
  id: string;
  /** "main", "you", or a helper's name. */
  sender: string;
  /** The same, or "all". */
  recipient: string;
  /** brief, message, result, human. */
  kind: string;
  body: string;
  /** queued, held, delivered, dropped. */
  state: string;
  at: number;
  /** On a helper's task: the machine it was started on, when that isn't this desktop. */
  meta?: { node?: string | null };
}
/** GET channel. For a helper's id it answers about the chat that helper is in. The newest 200 messages, oldest first. */
export interface Channel { config: TeamConfig; messages: Message[]; chat: string; main: AgentRow; rows: AgentRow[] }
export const MESSAGES_SHOWN = 200;

/** The part of GET session/brief that this uses. */
export interface ChatBrief {
  id: string;
  title: string | null;
  project: string;
  agent: string;
  account?: string;
  model?: string | null;
  permission_mode?: string | null;
  profile_id?: string | null;
  origin?: string | null;
  /** The machine its turns run on, when that isn't this desktop. */
  node?: string | null;
  mirror?: unknown;
  parent_session?: string | null;
  /** Its folder on that desktop, and the one its shell went to since: helpers start from the second while it exists. */
  cwd?: string | null;
  work_cwd?: string | null;
  /** What is switched off for its next turn, wherever that was set. */
  disabled_tools?: string[] | null;
  /** Added here (client.ts readBrief), and the line above is then labels (toolLabels) and no rules. */
  tools_mark?: number | null;
  /** The settings picked by hand in this chat. */
  overrides?: string[];
}
export const folderOf = (c: Pick<ChatBrief, "cwd" | "work_cwd">): string | null => c.work_cwd || c.cwd || null;
export interface GitSays { level: string; source: string }

/** GET agents: Claude's own, also with the Experimental switch off. */
export interface ClaudeAgent { agent_id: string; description?: string; agent_type?: string; status?: string; model?: string | null; started_at?: number; updated_at?: number }
export interface ClaudeAgents { agents: ClaudeAgent[]; workflows: { run_id: string; agents: ClaudeAgent[] }[] }
/** GET team: the same ones, with what each does now. */
export interface ClaudeTeam { agents: { id: string; name: string; parent?: string | null; now?: string; tools?: number }[]; names?: Record<string, string> }

/** Every route used here, and the least access it takes. The checks hold it against the real port. */
export const TEAM_ROUTES: readonly { method: "GET" | "POST"; path: string; level: Level }[] = [
  { method: "GET", path: "tree", level: "work" },
  { method: "GET", path: "agents", level: "work" },
  { method: "GET", path: "agents/activity", level: "work" },
  ...["channel", "session/brief", "git-level", "project/helper", "team"].map((path) => ({ method: "GET" as const, path, level: "admin" as const })),
  ...["channel/send", "channel/hold", "channel/edit", "channel/stop", "chat/config"].map((path) => ({ method: "POST" as const, path, level: "admin" as const })),
];
/**
 * Left to the desktop on purpose. `channel/merge` takes a chat and a helper's NAME, makes the patch at
 * that moment, takes no hash or expected state, and answers 200 to its own refusals. So nobody can
 * say from here that what gets merged, thrown away or undone is what was looked at.
 */
export const DESKTOP_ONLY = ["channel/merge"] as const;
