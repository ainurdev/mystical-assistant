/**
 * What this phone may do with one Butler, from what the desktop said and nothing else.
 *
 * Stricter than the desktop on purpose. Its board routes sit at "run" and most don't look
 * at whose Butler is asked for (handbook BUT-F2): any paired phone that knows an id would
 * be let through. That is a gap, not a right. So here a Butler is read only where this
 * phone may read the chat, and acted on only where it may drive it.
 */
import { madeHere, readOnly, type Chat, type Rights } from "../node/index.ts";

export interface ButlerAccess {
  /** Read the board, updates, recommendations, limits and Retro. */
  read: boolean;
  /** Also what quotes the chat or names files: follow-ups and overlaps. The desktop's own rule. */
  private: boolean;
  /** Everything that changes something. */
  act: boolean;
  /** Open its tasks' chats: they are the desktop's own, also under a Butler this phone made. */
  openTasks: boolean;
  /** Why it may not act, or null. */
  why: null | "level" | "other_machine";
}
export const NO_ACCESS: ButlerAccess = { read: false, private: false, act: false, openTasks: false, why: "level" };

/** `chat` null: the desktop doesn't let this phone read it, and this phone doesn't remember making it. */
export function butlerAccess(chat: Pick<Chat, "origin" | "mirror"> | null, deviceId: string, r: Rights): ButlerAccess {
  if (!chat) return { ...NO_ACCESS, openTasks: r.readChats };
  const own = madeHere(chat, deviceId), why = readOnly(chat, deviceId, r);
  return { read: own || r.readChats, private: own || (r.driveDesktopChats && why === null), act: why === null, openTasks: r.readChats, why };
}
