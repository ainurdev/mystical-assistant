/**
 * Whether one chat id is in the list this phone already has of ONE desktop, which a person picked.
 *
 * It asks nobody and reads only that desktop's part. Another desktop that has the same id, as after
 * a copied state folder, isn't mentioned: the answer is about the picked one alone. Nothing is
 * matched by a title, a project or a place in the list, and none of them comes out of here to be
 * drawn: a title is somebody's words, and a link must not make the app read them out.
 */

/** The part of the app's lists this reads. The sidebar's `SidebarData` is one. */
export interface Lists {
  loading?: boolean;
  /** `seen`: when it last answered, in seconds. `lists` "own": only chats this phone started there. */
  machines: readonly { id: string; name: string; state: "online" | "connecting" | "offline" | "removed" | "unknown"; seen?: number; lists?: "all" | "own" }[];
  /** `project` "": a teammate's chat. `at`: when it was last asked something, in seconds. */
  chats: readonly { machine: string; id: string; project: string; at: number }[];
}
/** Whether that desktop's own row says this is an ordinary chat: #102's `chatAt(…).k === "ordinary"`. No row, or one that can't be placed, is a no. */
export type Place = (machine: string, chatId: string) => boolean;

/** `project` is for the way there, not to be shown. */
export interface Match { readonly machine: string; readonly desktop: string; readonly id: string; readonly project: string; readonly at: number }
/** old: that desktop hasn't answered for a while. no: not one a link may open, and which of the reasons isn't said, since each would tell something of a chat. */
export type NoMatch = "unpaired" | "removed" | "silent" | "old" | "no";
export type Found = { match: Match } | { why: NoMatch };

/** The app reads its lists every 10 seconds. After this, one says too little about now. */
export const FRESH_S = 60;

/** `now` in seconds. */
export function lookIn(lists: Lists, machine: string, chatId: string, now: number, place: Place): Found {
  const at = lists.machines.filter((m) => m.id === machine), m = at[0];
  if (!m) return { why: "unpaired" };
  if (m.state === "removed") return { why: "removed" };
  if (m.state !== "online") return { why: "silent" };
  if (m.seen === undefined || Math.abs(now - m.seen) > FRESH_S) return { why: "old" };
  const all = lists.chats.filter((c) => c.machine === machine && c.id === chatId), chat = all[0];
  // A list of only this phone's own chats comes without rows, and needs none: it made them.
  if (!chat?.project || all.length > 1 || at.length > 1 || !(m.lists === "own" || place(machine, chatId))) return { why: "no" };
  return { match: { machine, desktop: m.name, id: chat.id, project: chat.project, at: chat.at } };
}

/** The same chat in the same place. Not `at`: a chat that was used meanwhile is still the one that was meant. */
export const sameMatch = (a: Match, b: Match): boolean => a.machine === b.machine && a.desktop === b.desktop && a.id === b.id && a.project === b.project;
