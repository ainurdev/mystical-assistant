/**
 * What this phone may do with one Butler, from what the desktop said and nothing else.
 *
 * Two questions:
 *  - Is it this Mystical user's chat? Every board route of the desktop checks that (multi_api _owned).
 *  - May this device have it? Its reads mostly don't ask (S14, BUT-F2), on purpose. Its writes do since #180
 *    (server.py _via_may_act): one of the owner's devices at admin, or the device that made the Butler. Work that
 *    goes on to another machine, the Butler's own turns or one task's, takes the first. Older desktops let
 *    any paired device act.
 * So the second one is asked here for everything, whatever desktop it is. That guards this app's own taps
 * and is no protection for the desktop. A 404 to a write that got past it is a refusal (desk.ts act).
 */
import { madeHere, readOnly, type Chat, type Rights } from "../node/index.ts";
import type { Rec, Task } from "./wire.ts";

export interface ButlerAccess {
  /** Read the board, updates, recommendations, limits and Retro. */
  read: boolean;
  /** Also what quotes the chat or names files: follow-ups and overlaps. The desktop's own rule. */
  private: boolean;
  /** Everything that changes something. */
  act: boolean;
  /** Pin or unpin it. That stays in the desktop's own row and sidebar, so full access has it on a copy too, once the desk knows the copy is a Butler's. */
  pin: boolean;
  /** Answer its tasks' requests. Their chats are the desktop's own, also under a Butler this phone made, so this takes more than `act`. */
  answer: boolean;
  /** Open its tasks' chats. The same holds, for reading. */
  openTasks: boolean;
  /** Why it may not act, or null. */
  why: null | "received" | "level" | "other_machine";
}
export const NO_ACCESS: ButlerAccess = { read: false, private: false, act: false, pin: false, answer: false, openTasks: false, why: "level" };

/** `chat`: as the desktop vouched for it. Null: it didn't, so nothing is assumed, whatever this phone remembers. */
export function butlerAccess(chat: Pick<Chat, "origin" | "mirror"> | null, deviceId: string, r: Rights): ButlerAccess {
  if (!chat) return { ...NO_ACCESS, openTasks: r.readChats };
  const own = madeHere(chat, deviceId), why = readOnly(chat, deviceId, r);
  if (why === "received") return { ...NO_ACCESS, openTasks: r.readChats, why }; // a teammate's chat, whatever its row says of a Butler
  return { read: own || r.readChats, private: own || (r.driveDesktopChats && why === null), act: why === null, pin: own || r.driveDesktopChats, answer: why === null && r.driveDesktopChats, openTasks: r.readChats, why };
}

/** The same for a Butler whose turns run on a third machine: the desktop passes work on only for a phone with full access, also when this phone made the Butler. */
export const actElsewhere = (a: ButlerAccess, r: Rights): ButlerAccess => (r.driveDesktopChats ? a : { ...a, act: false, pin: false, ...(a.act ? { why: "level" as const } : {}) });
/** Whether this phone may set that task to `to`. One on another machine takes full access, but for ending one that hasn't begun there. */
export const mayTask = (a: ButlerAccess, t: Pick<Task, "node" | "session">, to: "done" | "cancelled" | "queued"): boolean => a.act && (a.answer || !t.node || (to !== "queued" && !t.session));
/** Whether it may start that recommendation: a task on another machine takes full access. Dismissing and noting don't. */
export const mayStart = (a: ButlerAccess, r: Pick<Rec, "node_name">): boolean => a.act && (a.answer || !r.node_name);
