/**
 * What a desktop sends for the Git level of one chat or one project.
 *
 * Read from the source at 89bc66d1 (bridge/gitlevel.py, dashboard/server.py, multi_api.py `session/brief`)
 * and held to the real handlers' answers by contract/gitLevels. Nothing proposed is here.
 */
import type { Level } from "../node/index.ts";

/** Each allows more than the one before it. */
export type GitLevel = "off" | "ask" | "commit" | "push";
export const GIT_LEVELS: readonly GitLevel[] = ["off", "ask", "commit", "push"];

/** GET git-level. The three scopes' own picks, null where none was made, and what comes out of them. */
export interface GitLevelWire {
  level: string; source: string;
  levels: string[]; default: string;
  machine: string | null; project: string | null; chat: string | null;
  project_key: string | null;
}
/** The routes in here, all of them reads, and the level each needs: node_peer.py ALLOW, checked by contract/gitLevels. */
export const GIT_LEVEL_ROUTES: readonly { method: "GET"; path: string; level: Level }[] = [
  { method: "GET", path: "git-level", level: "admin" },
  { method: "GET", path: "session/brief", level: "admin" },
  { method: "GET", path: "projects", level: "run" },
];
