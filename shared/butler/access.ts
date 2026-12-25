/**
 * What this phone may do with one Butler, from what the desktop said and nothing else.
 *
 * Two questions, and the desktop's board routes ask only the first of a paired device:
 *  - Is it this Mystical user's chat? They check that (multi_api _owned).
 *  - May this device have it? Follow-ups, overlaps and between-turn cards check that
 *    (server.py _via_owns). The board, updates, recommendations, limits and Retro don't, nor do
 *    the writes but followup/* (S14, BUT-F2). Reading the board is shared with paired
 *    devices on purpose there; acting on it is the open question.
 * So the second one is asked here for everything: a Butler is read only where this phone
 * may read the chat, and acted on only where it may drive it. That guards this app's own
 * taps. It is no protection for the desktop, which has to ask by itself.
 */
import { madeHere, readOnly, type Chat, type Rights } from "../node/index.ts";

export interface ButlerAccess {
  /** Read the board, updates, recommendations, limits and Retro. */
  read: boolean;
  /** Also what quotes the chat or names files: follow-ups and overlaps. The desktop's own rule. */
  private: boolean;
  /** Everything that changes something. */
  act: boolean;
  /** Answer its tasks' requests. Their chats are the desktop's own, also under a Butler this phone made, so this takes more than `act`. */
  answer: boolean;
  /** Open its tasks' chats. The same holds, for reading. */
  openTasks: boolean;
  /** Why it may not act, or null. */
  why: null | "received" | "level" | "other_machine";
}
export const NO_ACCESS: ButlerAccess = { read: false, private: false, act: false, answer: false, openTasks: false, why: "level" };

/** `chat`: as the desktop vouched for it. Null: it didn't, so nothing is assumed, whatever this phone remembers. */
export function butlerAccess(chat: Pick<Chat, "origin" | "mirror"> | null, deviceId: string, r: Rights): ButlerAccess {
  if (!chat) return { ...NO_ACCESS, openTasks: r.readChats };
  const own = madeHere(chat, deviceId), why = readOnly(chat, deviceId, r);
  if (why === "received") return { ...NO_ACCESS, openTasks: r.readChats, why }; // a teammate's chat, whatever its row says of a Butler
  return { read: own || r.readChats, private: own || (r.driveDesktopChats && why === null), act: why === null, answer: why === null && r.driveDesktopChats, openTasks: r.readChats, why };
}
