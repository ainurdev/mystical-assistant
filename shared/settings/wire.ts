/**
 * What a desktop sends and takes on the routes behind its everyday settings.
 *
 * Read from the source at 89bc66d1 (bridge/notices.py, aifeatures.py, savers.py, gitlevel.py,
 * experimental.py, dashboard/server.py) and held to the real handlers' answers by
 * contract/settings. Every object can carry more than its type says. Nothing proposed is here.
 */
import type { Level } from "../node/index.ts";

/** GET notices sends the whole bell along. client.ts drops the rows before anything keeps them. */
export interface NoticesWire { prefs: { quiet: Hours & { on: boolean }; away_min: number } }
/** The desktop's own wall clock, "22:00". `needs`: what waits for you comes through all the same. */
export interface Hours { from: string; to: string; needs: boolean }

export interface FeatureWire { key: string; enabled: boolean; label: string; cost?: string; parent?: string }

export type SaverMode = "off" | "trial" | "on";
/** Both halves of a trial, in percent of the other half's median. Null: nothing to compare yet. */
export interface TrialWire { n: number; tokens: number | null; tools: number | null; errors_on: number; errors_off: number }
export interface SaverWire { key: string; label: string; hint: string; mode: SaverMode; target: number; trial: TrialWire | null }

export type GitLevel = "off" | "ask" | "commit" | "push";
/** GET git-level without a chat or project: `level` is what holds where neither says anything. `machine` null: never picked. */
export interface GitWire { level: string; machine: string | null; default: string }

/** The routes in here and the level each needs: node_peer.py ALLOW, checked by contract/settings. */
export const SETTINGS_ROUTES: readonly { method: "GET" | "POST"; path: string; level: Level }[] = [
  { method: "GET", path: "notices", level: "admin" }, { method: "POST", path: "notices", level: "admin" },
  { method: "GET", path: "aifeatures", level: "admin" }, { method: "POST", path: "aifeatures", level: "admin" },
  { method: "GET", path: "savers", level: "admin" }, { method: "POST", path: "savers", level: "admin" },
  // Read only. Setting the machine's level is the desktop's: GIT_STAYS in words.ts.
  { method: "GET", path: "git-level", level: "admin" },
  { method: "GET", path: "experimental", level: "admin" },
];
