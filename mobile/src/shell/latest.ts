/**
 * What this phone may do in an open chat by the latest word of its desktop. Pure.
 *
 * Two places read a desktop's access: the lists, about every ten seconds, and the open chat, when it opens, follows a turn,
 * or looks again while idle, about every fifteen. Neither does in the background, and the chat not while it is offline, so
 * either picture can be the older one. Whatever offers something over an open chat takes
 * the lower of the two, and nothing at all once the desktop refused this phone or another machine answered for it.
 */
import { endsAccess, type Contact } from "../../../shared/deviceRuns/index.ts";
import type { Level } from "../../../shared/node/index.ts";
import type { Snapshot } from "../../../shared/sessions/index.ts";

/** ended: refused, off its list, or another machine at its address. unknown: the lists haven't read it. */
export type AccessNow = Level | "ended" | "unknown";
/** createDesktops() fits as it is. */
export interface Listed { contact(nodeId: string): Pick<Contact, "problem">; level(nodeId: string): Level | null; data(): { machines: readonly { id: string }[] } }

export function accessAt(lists: Listed, nodeId: string): AccessNow {
  const { problem } = lists.contact(nodeId);
  if (problem && endsAccess(problem)) return "ended";
  return lists.data().machines.some((m) => m.id === nodeId) ? lists.level(nodeId) ?? "unknown" : "ended";
}

const ORDER: readonly Level[] = ["run", "work", "admin"];
/** `there`: as the open chat has it. Null: nothing may be offered. */
export function levelNow(lists: Listed, nodeId: string, there: Level | null | undefined): Level | null {
  const now = accessAt(lists, nodeId);
  if (now === "ended" || !there) return null;
  return now !== "unknown" && ORDER.indexOf(now) < ORDER.indexOf(there) ? now : there;
}

/** What this phone may do with the open chat itself. Below full access it drives only the chats it made. */
export function accessNow(lists: Listed, now: Pick<Snapshot, "nodeId" | "access" | "madeHere"> & { desktop: { rights: { level: Level } } | null }): Snapshot["access"] {
  if (accessAt(lists, now.nodeId) === "ended") return "none";
  const there = now.desktop?.rights.level, level = levelNow(lists, now.nodeId, there);
  return level !== there && level !== null && now.access === "drive" && !now.madeHere ? "read" : now.access;
}

/** The same in the record its pins rest on. Without a level nothing of them is shown, looked at or changed. */
export function pinsAsOfNow<T extends { nodeId: string; level: Level | null }>(lists: Listed, record: T): T {
  const level = levelNow(lists, record.nodeId, record.level);
  return level === record.level ? record : { ...record, level };
}

/** The open chat's snapshot with that access in it. Without a desktop, when it has none or fell to "run", where this phone may read only chats of its own. */
export function asOfNow<T extends { nodeId: string; desktop: { rights: { level: Level } } | null }>(lists: Listed, now: T): T {
  const at = now.desktop, level = levelNow(lists, now.nodeId, at?.rights.level);
  if (!at || level === at.rights.level) return now;
  return { ...now, desktop: level && level !== "run" ? { ...at, rights: { ...at.rights, level } } : null };
}
