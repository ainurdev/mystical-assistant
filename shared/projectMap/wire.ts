/**
 * The desktop's routes behind a project's code map, as bridge/graphmap.py and
 * bridge/dashboard/server.py answer them at 89bc66d1. All need "admin" (node_peer.py ALLOW).
 *
 * `project` names one folder, exactly. One that isn't there or isn't allowed is a 400: there is no
 * fall back to an active project here, as there is for dev servers. But no answer says which folder
 * it is about: what ties an answer to a folder is the key in the request it answers (client.ts).
 */
export interface MapStateWire {
  /** Both switches are on and graphify is there. */
  available: boolean;
  /** This project's own switch. A worktree answers for its repository. */
  repo_on: boolean;
  exists: boolean;
  built_commit: string | null;
  /** graph.json's time, epoch seconds. */
  built_at: number | null;
  head: string | null;
  /** Two known commits that differ, and no more: never edits that aren't committed. */
  stale: boolean;
  /** One runs in this bridge. A build in a terminal isn't seen. */
  building: boolean;
}
/** Is graphify on that machine. */
export interface MapToolWire { installed: boolean; state?: "running" | "error"; error?: string }

/**
 * All this app asks, and all of it reads. Left out on purpose: `graph/update` (a build), a POST to
 * `graph/install` (a download), and `graph/explain`, which runs graphify there and leaves a file.
 */
export const MAP_ROUTES = {
  state: "graph/state",
  tool: "graph/install",
  /** The page the dashboard shows in a frame. Read as text for its data, never run or drawn. */
  page: "graph/html",
} as const;

const text = (v: unknown): boolean => v === null || typeof v === "string";
export function isState(b: Record<string, unknown>): boolean {
  return (["available", "repo_on", "exists", "stale", "building"] as const).every((k) => typeof b[k] === "boolean")
    && text(b.built_commit) && text(b.head) && (b.built_at === null || typeof b.built_at === "number");
}
