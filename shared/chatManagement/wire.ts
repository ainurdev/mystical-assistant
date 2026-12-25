/**
 * What a desktop sends and takes for renaming a chat, putting it away and getting it back.
 *
 * Read from the source at 89bc66d1 (bridge/dashboard/server.py, store.py, butler.py, automations.py)
 * and held to the real handlers' answers by contract/chatManagement. Every object can carry more than
 * its type says. Nothing proposed is here.
 */
import type { Chat, Level } from "../node/index.ts";

/** Why a chat is out of the lists. It says nothing of a turn or a task: `lifecycle` null is a chat in the lists. */
export type Lifecycle = "done" | "abandoned" | "backlog";

/** What the rows of GET sessions carry on top of `Chat`. Only what decides here is named. */
export interface ManagedRow extends Chat {
  lifecycle?: string | null;
  /** The chat is a Butler. */
  butler?: unknown;
  /** The task this chat does for a Butler. */
  butler_of?: { butler?: string; title?: string } | null;
  /** The chat whose set of parts this one belongs to. */
  ticket_of?: unknown;
  /** The set of parts this chat holds together. */
  tickets?: { status?: string } | null;
  /** The chat this one was spun off from. That one hears when this one is done. */
  spun_from?: { session?: string } | string | null;
  /** A Rivendell job it works for. */
  job?: unknown;
  goal?: { state?: string } | null;
  /** How its newest turn ended, when that wasn't with an answer: "failed", or "interrupted" for a stop and a restart. */
  ended?: string | null;
  parent_session?: string | null;
}
/** A row of GET running's `status`. `on`: the chat it waits for. Its label and `then` hold a chat's own words, so nothing here shows them. */
export interface StatusRow { state: string; on?: string; source?: string }

/** The routes in here and the lowest level each needs: node_peer.py ALLOW, checked by contract/chatManagement. */
export const MANAGE_ROUTES: readonly { method: "GET" | "POST"; path: string; level: Level }[] = [
  { method: "GET", path: "sessions", level: "work" },
  { method: "GET", path: "sessions/<id>", level: "work" },
  { method: "GET", path: "history", level: "admin" },
  { method: "GET", path: "running", level: "admin" },
  { method: "GET", path: "queue", level: "admin" },
  { method: "GET", path: "automations", level: "admin" },
  { method: "GET", path: "butler", level: "admin" },
  { method: "POST", path: "sessions/<id>/retitle", level: "admin" },
  { method: "POST", path: "sessions/<id>/lifecycle", level: "admin" },
];
