/**
 * The kept views' routes at 89bc66d1, all under /node/api/ (bridge/multi_api.py, bridge/saved_views.py).
 * None is on the node port's lists for `run` and `work`, so each needs `admin`, and all but the last
 * answer 409 while Experimental is off. contract/views/answers.json holds real answers.
 *
 * Not used here: `saved-views/send`, which sends a file to the owner's Telegram, and
 * `POST view-prefs`, which changes how diffs open everywhere.
 */
export const VIEW_ROUTES = [
  { method: "GET", path: "saved-views", writes: false },
  /** A read, though it is a POST. */
  { method: "POST", path: "chat/views", writes: false },
  { method: "POST", path: "chat/view-save", writes: true },
  { method: "POST", path: "saved-views/delete", writes: true },
  { method: "GET", path: "view-prefs", writes: false },
] as const;
/** `session` and `chat` name where it was kept from; `chat` is null once that chat is gone. */
export interface KeptWire { id: string; view: Record<string, unknown>; session?: string; chat?: string | null }
export interface DrawnWire { seq: number; turn: string; at: number; view: Record<string, unknown>; saved: string }
export type DiffMode = "unified" | "split" | "code";
/** A project keeps this many. */
export const MAX_KEPT = 300;
