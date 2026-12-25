/**
 * What a desktop at 89bc66d1 answers about usage, and what each question costs there.
 *
 * contract/usage/answers.json holds real answers, written by the bridge's own handlers. Fields the
 * phone doesn't use are left out. Everything is checked field by field in client.ts before a
 * screen sees it, so these types say what is expected, not what is trusted.
 */
import type { Level } from "../node/wire.ts";

/**
 * `asksProviders`: answering it can make the desktop ask Claude, Codex and Kimi, with the accounts
 * signed in there. bridge/usage.py starts `claude -p` for a get_usage, bridge/provider_usage.py a
 * `codex app-server` and a `kimi web`, for every account whose reading is over five minutes old.
 * There is no route that gives only what is kept, and `usage` and `accounts` do the same.
 * The others read the desktop's own database and log files.
 */
export const USAGE_ROUTES: readonly { path: string; level: Level; asksProviders: boolean }[] = [
  { path: "sessions", level: "work", asksProviders: false },
  { path: "sessions/{id}/meter", level: "work", asksProviders: false },
  { path: "sessions/{id}/breakdown", level: "work", asksProviders: false },
  { path: "report", level: "admin", asksProviders: false },
  { path: "provider-usage", level: "admin", asksProviders: true },
];

/** The part of a GET sessions row this is about. Only a list row has it all: the `session` of a ChatPage has no `ctx_window`. */
export interface ContextWire {
  id: string;
  /** How full the window was at the last request of the last turn. Null: not measured. */
  ctx_tokens?: number | null;
  /**
   * What the desktop's meter counts to, and nothing else: the chat's `autocompact` when that is a number, whether or not
   * a turn uses it (server.py _ctx_ceiling), else the desktop's CONTEXT_WINDOW, which is "Display only". Never the model's limit.
   */
  ctx_window?: number;
  /**
   * Digits, "auto", or null for nothing set. Only Claude's turns on that desktop are started with it (runner.py). The row keeps
   * it when the chat goes to another agent or machine.
   */
  autocompact?: string | null;
  agent?: string;
  account?: string;
  /** The Claude login this chat spends now. Null for another agent. */
  slot?: number | null;
  /** Where its turns run: "" is this desktop. */
  node?: string | null;
  project?: string; origin?: string | null; mirror?: object | null; device?: unknown; team?: unknown;
}

/** GET sessions/<id>/meter, from Claude Code's own log. `{}` when there is none: another agent, no turn yet, or the chat ran on another machine. */
export interface MeterWire {
  series: [number, number][];
  /** Seconds. A wait on a permission card counts as `tools`. */
  time: Record<string, number>;
  window: { total: number; kinds: Record<string, number> };
  /** `kinds` adds up to `total`, helpers included. `fresh` and `reread` leave the helpers out. */
  spent: { total: number; fresh: number; reread: number; kinds: Record<string, number> };
  helpers: { running: boolean; tokens: number }[];
  compactions: [number, number | null][];
}

export interface TokensWire { in: number; out: number; cache_w: number; cache_r: number }

/** GET sessions/<id>/breakdown, from the turns the desktop kept, for any agent. Zeros and `tokens: null` when it fails. */
export interface BreakdownWire { wall: number; waiting_s: number; turns: number; tokens: TokensWire | null }

/** GET report, and `?back=1` for the week before. Monday to Sunday, by the desktop's own clock. */
export interface ReportWire {
  since: number;
  until: number;
  projects: { project: string; sessions: number; turns: number; elapsed: number; tokens: number | null }[];
  /** `elapsed`: seconds of finished turns, added up over chats that ran at the same time. */
  totals: { sessions: number; turns: number; elapsed: number; tokens: TokensWire | null };
  /** Only days with a turn. */
  days: { day: string; turns: number; elapsed: number }[];
  /** Turns by weekday (Monday first) and hour. Not from an older desktop. */
  hours?: number[][];
  failures?: { code: string; label: string; n: number }[];
  prev: { turns: number; elapsed: number; tokens: number | null };
}

export interface WindowWire { id: string; name: string; tag: string; percent: number; resets_at: string | null; severity: string }
/** One account in GET provider-usage. `percent` is what is used. `read_at` is epoch seconds on the desktop's clock. */
export interface AccountWire {
  provider: string; label: string; account: string; who: string;
  available: boolean;
  windows: WindowWire[];
  credits: { has: boolean; unlimited: boolean; balance?: string | null; currency?: string | null; used?: number | null; limit?: number | null } | null;
  blocked: boolean; reason: string | null;
  resets_free: number; plan: string | null;
  read_at: number | null; live: boolean; signed_out: boolean; error: string | null;
  /** Codex and Kimi only: a newer reading is on its way. Claude's accounts don't say. */
  reading?: boolean;
}
