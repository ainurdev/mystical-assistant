/**
 * Which of a Butler's task chats this phone can open, and as what.
 *
 * A Butler on this desktop has its tasks' chats here. One that runs on another machine, or is a copy
 * of one there, has them there: what this desktop has under such an id is a copy, or nothing, or some
 * other chat. So the desktop's own list has to say that it is a copy of a chat of that machine, in full
 * (chatKind), and not of a teammate's (receivedChat).
 */
import { chatKind } from "../deviceRuns/guard.ts";
import { receivedChat, type Chat } from "../node/index.ts";
import { UNSUPPORTED } from "./client.ts";
import type { DeskSnapshot } from "./desk.ts";
import type { Task } from "./wire.ts";

/** own: the task's chat. copy: another machine's, only read here, and maybe behind. null: this phone doesn't know of one. */
export type TaskChat = "own" | "copy" | null;

/** Whether its tasks' chats are on another machine than this desktop. */
export const tasksAway = (s: Pick<DeskSnapshot, "elsewhere" | "access">): boolean => s.elsewhere || s.access.why === "other_machine";

const COPY = "mirror:";
/** `row`: the desktop's list row of that very id, as last read. Left out or null, there is none. */
export function taskChat(s: Pick<DeskSnapshot, "elsewhere" | "access" | "runsOn">, id: string, row?: Pick<Chat, "id" | "origin" | "mirror"> | null): TaskChat {
  if (!tasksAway(s)) return "own";
  const from = row?.id === id && chatKind(row) === "ordinary" && !receivedChat(row) && row.origin?.startsWith(COPY) ? row.origin.slice(COPY.length) : "";
  return from && from === s.runsOn && row?.mirror?.node === from ? "copy" : null;
}
/**
 * Where a task runs, or would. `named`: the machine the board gives it. Without one it is the Butler's own
 * machine, and a board that was passed on says that of a machine this phone has no name for: never of the
 * desktop that passed it on.
 */
export const placeOf = (s: Pick<DeskSnapshot, "elsewhere" | "access">, named: string, desktop: string): string => named || (tasksAway(s) ? "the Butler's own machine" : desktop);
export const NO_CHAT_HERE = "Its chat is on another machine, and this phone knows of no copy here. Open it there.";
/** Why the board has no box to write to a task, for one that isn't over. */
export const tellWord = (t: Pick<Task, "session">): string => (t.session ? UNSUPPORTED.tell : UNSUPPORTED.tellLater);
export const COPY_HERE = "This is a copy of another machine's chat. It is read only here and can be behind.";

/** For work on a machine beyond the desktop, which a phone with less than full access can't start or stop. */
export const furtherWord = (where: string, desktop: string): string => `This runs on ${where}. To start or stop it from this phone, raise the phone's access on ${desktop}, under Settings, Nodes.`;

/** Above a board with no buttons: why, as far as this phone was told. */
export function readOnlyWord(s: Pick<DeskSnapshot, "access" | "board">, desktop: string): string {
  if (s.board?.butler.former) return "Read only. This chat isn't a Butler any more. These are its old tasks.";
  switch (s.access.why) {
    case "received": return "Read only. This is a teammate's chat.";
    case "other_machine": return "Read only. This Butler belongs to another machine.";
    case "level": return `Read only. To act from this phone, raise its access on ${desktop}, under Settings, Nodes.`;
    default: return "Read only. This phone couldn't confirm that this chat is a Butler now.";
  }
}
