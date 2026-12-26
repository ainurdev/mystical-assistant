/**
 * What a desktop sends on the routes that make a chat a Butler, or an ordinary chat again.
 *
 * Read from the source at 89bc66d1: bridge/dashboard/server.py (POST sessions), miniapp/server.py
 * (_session_brief), butler.py (refusal, elevate, step_down, get, view). Only what a decision here
 * rests on is named; every object can carry more.
 */
import { isStub } from "../butler/wire.ts";
import type { Chat } from "../node/index.ts";

/** A row of GET sessions, and the answer of POST sessions. The parts below "device" come only while Experimental is on. */
export interface RoleRow extends Chat {
  /** Absent from a desktop older than the Butler. */
  butler?: boolean;
  butler_of?: { butler?: string } | null;
  ticket_of?: unknown;
  tickets?: unknown;
  job?: unknown;
  goal?: { state?: string } | null;
  device?: unknown;
  team?: unknown;
  parent_session?: string | null;
  member?: unknown;
}

/** What GET butler says of one chat. */
export type RoleBoard =
  | { state: "none" }
  /**
   * `former`: an ordinary chat again, whose old board can still be read.
   * `unstarted`: its turns run on another machine and none has yet, so there is no board. The desktop says this of an
   * ordinary chat over there too: only the chat's own row tells whether it is a Butler.
   */
  | { state: "butler" | "former" | "unstarted"; id: string; pinned: boolean; name: string; busy: boolean;
      /** Tasks that wait, are queued or run. */
      open: number; tasks: number; retro: "building" | "ready" | null };

type Obj = Record<string, unknown>;
export const isObject = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
export const isId = (x: unknown): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(x);

const OVER: readonly unknown[] = ["done", "failed", "cancelled"];
const text = (x: unknown): string => (typeof x === "string" ? x : "");

/** Null: not an answer this app can read, so nothing may rest on it. A task in a state it doesn't know counts as open. */
export function asRoleBoard(b: unknown): RoleBoard | null {
  if (!isObject(b)) return null;
  if (b.butler === null) return { state: "none" };
  const { butler, tasks, retro } = b;
  if (!isObject(butler) || !isId(butler.id) || !Array.isArray(tasks) || !tasks.every(isObject)) return null;
  if (butler.since !== null && typeof butler.since !== "number") return null;
  if (retro != null && !(isObject(retro) && (retro.state === "building" || retro.state === "ready"))) return null;
  return { state: isStub(b) ? "unstarted" : butler.since === null ? "former" : "butler", id: butler.id, pinned: butler.pinned === true, name: text(butler.name), busy: butler.busy === true,
    open: tasks.filter((t) => !OVER.includes(t.state)).length, tasks: tasks.length, retro: isObject(retro) ? (retro.state as "building" | "ready") : null };
}
