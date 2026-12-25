/**
 * What a desktop sends and takes for the point at which one chat compacts by itself.
 *
 * Read from the source at 89bc66d1 (bridge/miniapp/server.py normalize_autocompact and _session_brief, dashboard/server.py,
 * multi_api.py `session/brief`, runner.py _base_cmd) and held to the real handlers' answers by contract/autoCompact.
 */
import type { Level } from "../node/index.ts";

/** Tokens, whole. The desktop refuses anything outside these two, and so does `claude --autocompact`. */
export const POINT_MIN = 100_000, POINT_MAX = 1_000_000;

/**
 * A number of tokens; "auto", which is handed to Claude as that word; or null, nothing set: the desktop hands Claude
 * nothing, so its version and its own settings there decide. Every new chat, a copy included, starts with null. The last two are not
 * the same, and neither says where Claude compacts. The row's `ctx_window` isn't that either: for these two it is the desktop's CONTEXT_WINDOW,
 * which only draws the context meter. So this part doesn't read it.
 */
export type Point = number | "auto" | null;

export const isPoint = (x: unknown): x is Point =>
  x === null || x === "auto" || (typeof x === "number" && Number.isInteger(x) && x >= POINT_MIN && x <= POINT_MAX);
/** Undefined for whatever this app can't read, a missing field included: that is never "not set". */
export function readPoint(x: unknown): Point | undefined {
  if (x === null || x === "auto") return x;
  const n = typeof x === "string" && /^[1-9]\d{5,6}$/.test(x) ? Number(x) : undefined;
  return isPoint(n) ? n : undefined;
}
export const wirePoint = (p: Point): string | null => (typeof p === "number" ? String(p) : p);

/** What the desktop's own three menus offer, together, and "nothing set". */
export const OFFERED: readonly Point[] = [null, "auto", 100_000, 150_000, 500_000, 1_000_000];

/** Every route in here and the level it needs: node_peer.py ALLOW, checked by contract/autoCompact. */
export const AUTO_COMPACT_ROUTES: readonly { method: "GET" | "POST"; path: string; level: Level }[] = [
  { method: "GET", path: "session/brief", level: "admin" },
  { method: "POST", path: "sessions/*/autocompact", level: "admin" },
];
