/**
 * A teammate's device run on a shared Mac (TEAM-09), from the row the app already has of its chat.
 *
 * Nothing is asked for here. The one route about sharing a Mac, `GET rivendell/devices`, isn't an
 * option: it answers with each connection's address and status text, and that text can carry the
 * connection's token (bridge/rivendell.py _set_status says so). Opening the run's chat isn't either:
 * its steps are the asker's code and can hold `.env` values (bridge/device_view.py).
 *
 * The row is `GET sessions`, whose `device` field the bridge writes itself. Its title is the first
 * line of what the asker wrote, so nothing is read from it.
 */
import type { Desktop, Problem } from "../node/index.ts";
import { fields, match, nameOf, num, str } from "./text.ts";

const ORIGIN = "device-run:";
export type HostedEnd = "done" | "failed" | "stopped" | "cancelled";
export interface HostedRun {
  /** The desktop that listed it. With `chatId` it names the run: another desktop can use the same id. */
  nodeId: string;
  chatId: string;
  /** Set when that desktop only copied the row from this other one, where the run is. Nothing else is known then. */
  copyOf: string | null;
  /** Rivendell's id for the run. */
  run: string | null;
  /** The Rivendell connection it came through, by its id: the row has no name for it, and two can share one. */
  connection: string | null;
  by: string | null;
  repo: string | null;
  pr: number | null;
  commit: string | null;
  task: string | null;
  /** Null: no end on record. "other": an end this app has no word for. */
  end: HostedEnd | "other" | null;
  /** Epoch seconds, by that desktop's clock. When it ended isn't in the row. */
  started: number | null;
}

/** Whether a row of the chat list is a teammate's run. Such a chat takes no message, and isn't opened. */
export const isHostedRun = (row: unknown): boolean => {
  const r = fields(row);
  return str(r.origin).startsWith(ORIGIN) || str(fields(r.mirror).origin).startsWith(ORIGIN);
};

export function readHosted(nodeId: string, row: unknown): HostedRun | null {
  const r = fields(row), chatId = match(r.id, /^[A-Za-z0-9_-]{1,64}$/);
  if (!chatId || !isHostedRun(r)) return null;
  const bare = { nodeId, chatId, copyOf: null, run: null, connection: null, by: null, repo: null, pr: null, commit: null, task: null, end: null, started: null };
  const mirror = fields(r.mirror);
  if (r.mirror || str(r.origin).startsWith("mirror:")) return { ...bare, copyOf: str(mirror.node) || str(r.origin).slice("mirror:".length) || "?" };
  const d = fields(r.device), ID = /^[A-Za-z0-9_-]{1,64}$/;
  const from = match(str(r.origin).slice(ORIGIN.length), ID), end = str(d.outcome);
  return {
    ...bare,
    run: match(d.request, ID),
    // Said twice on the row. If the two differ, neither is believed.
    connection: d.instance === undefined || d.instance === from ? from : null,
    by: nameOf(d.by),
    repo: match(d.repo, /^[A-Za-z0-9][\w.-]{0,99}\/[\w.-]{1,100}$/),
    pr: Number.isSafeInteger(d.pr) && (d.pr as number) > 0 ? (d.pr as number) : null,
    commit: match(d.sha, /^[0-9a-f]{7,64}$/)?.slice(0, 7) ?? null,
    task: match(fields(d.task).key, /^[A-Za-z][A-Za-z0-9]{0,9}-\d{1,9}$/),
    end: end === "done" || end === "failed" || end === "stopped" || end === "cancelled" ? end : end ? "other" : null,
    started: num(r.created),
  };
}

/** After these, what was read before isn't this phone's to show any more. */
export const endsAccess = (p: Problem): boolean => ["access", "refused", "not_paired", "wrong_machine", "address"].includes(p.kind);

/** How the app stands with that desktop. */
export interface Contact {
  /** What its last `connect()` said. Null: it hasn't answered since the app came back. */
  desktop: Desktop | null;
  problem: Problem | null;
  /** When the row was read, epoch seconds by this phone's clock. */
  readAt: number | null;
  /** That desktop answered with the list it had saved before its restart (`stale` of GET sessions). */
  saved?: boolean;
}
/**
 * Sharing a Mac is its owner's business, so it takes full access. A desktop lists these chats to a
 * phone at `work` too; that a row is there doesn't make it that phone's to read.
 */
export function mayShow(nodeId: string, c: Contact): "yes" | "not_known" | "no" {
  if (c.problem && endsAccess(c.problem)) return "no";
  if (!c.desktop) return "not_known";
  return c.desktop.info.id === nodeId && c.desktop.rights.level === "admin" ? "yes" : "no";
}

export type HostedState = "running" | "last_seen_running" | "no_end" | HostedEnd | "other" | "elsewhere";
/** Past this a row says how it was, not how it is. */
export const FRESH_S = 120;
export const isFresh = (c: Contact, now: number): boolean => !c.problem && !c.saved && c.readAt !== null && now - c.readAt <= FRESH_S;
/**
 * `busy`: whether that desktop's `running` lists the chat now, or null when that wasn't read. An end
 * on record wins: the chat of a run that ended can look busy again for another reason.
 */
export function hostedState(r: HostedRun, c: Contact, busy: boolean | null, now: number): HostedState {
  if (r.copyOf !== null) return "elsewhere";
  if (r.end) return r.end;
  if (!isFresh(c, now)) return "last_seen_running";
  return busy ? "running" : "no_end";
}
