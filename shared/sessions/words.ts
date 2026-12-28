/** What a problem means to the person holding the phone, in one or two plain sentences. */
import type { Problem, Received } from "../node/index.ts";
import { turnsOn } from "../projects/pins.ts";
import type { Snapshot } from "./session.ts";

export function sayProblem(p: Problem, desktop: string): string {
  switch (p.kind) {
    case "unreachable": return `Can't reach ${desktop}.`;
    case "uncertain": return "No answer came back, so it isn't known whether it was done.";
    case "wrong_machine": return `Another machine answered at ${desktop}'s address, so nothing was sent to it. Check the address.`;
    case "address": return `${desktop}'s address needs checking before this phone tries it again.`;
    case "not_paired": return `This phone is no longer paired with ${desktop}.`;
    case "not_found": return `${desktop} doesn't have it, or this phone may not see it.`;
    case "access": return `This phone's access on ${desktop} doesn't include that. It can be changed there, under Settings, Nodes.`;
    case "conflict": return "Something changed there first.";
    case "refused":
      switch (p.why) {
        case "unpaired": return `${desktop} removed this phone. Pair it again to go on.`;
        case "network": return `${desktop} no longer lets this phone in over this network.`;
        case "clock": return `The clocks of ${desktop} and this phone are more than two minutes apart. Set the right time, then try again.`;
        default: return `${desktop} didn't accept this phone's signature.`;
      }
    default: return `${p.message.charAt(0).toUpperCase()}${p.message.slice(1)}${p.message.endsWith(".") ? "" : "."}`;
  }
}

/** Where a chat has no rows to show. Only one that was read and has none may be called empty. Never another machine's: its desktop lists such a
 *  chat before it copied any message, asks for none on a phone's read, and answers the same as when there are none. */
export function emptyWords(now: Pick<Snapshot, "link" | "access" | "older" | "history">, desktop: string): string {
  if (now.link === "opening") return `Reading this chat from ${desktop}…`;
  if (now.access === "none") return "Nothing of this chat is shown here.";
  if (now.link !== "online") return `This phone has no copy of this chat, and ${desktop} isn't connected.`;
  if (now.older !== "none") return "The newest turns had nothing for you. There are earlier messages.";
  if (now.access === "mirror") return `No messages to show. This is ${desktop}'s copy of a chat on another machine, and it may not have everything that was said there.`;
  return now.history === "last_turn" ? "This phone hasn't seen anything said here." : "Nothing said here yet.";
}

/** `sends`: its desktop holds a message to that machine, so one can go. Where a chat's agent works, and what this phone can do in one that isn't refused as a whole. `may` null: as its access says. */
export function placeWords(chat: Snapshot["chat"], nodeId: string, desktop: string, sends = false): { on: string; works: string; may: string | null } {
  const there = "The agent works on another machine with that machine's rights, not on this phone.";
  // This phone's own chat at "run" has no row to read: that is no word that it runs on the desktop.
  if (!chat || chat.node === undefined && turnsOn(chat, nodeId) === "here") return { on: "Not known here", works: "The agent works with the rights of the computer it runs on, not on this phone.", may: null };
  switch (turnsOn(chat, nodeId)) {
    case "here": return { on: desktop, works: `The agent works on ${desktop} with that computer's rights, not on this phone.`, may: null };
    case "away": return { on: `Another machine, through ${desktop}`, works: sends ? `${there} For a message from this phone, that machine starts nothing by itself later. When a check, a goal or a wait ends, the chat may stay quiet until you write in it.` : there, may: sends ? "Read it, write to it, answer and stop it" : "Read it, add to its turn while it works, answer and stop it" };
    case "copy": return { on: `Another machine. ${desktop} has a copy`, works: there, may: null };
    default: return { on: `Not clear from what ${desktop} says`, works: "The agent works with the rights of the computer it runs on, not on this phone.", may: "Read it, add to its turn while it works, answer and stop it" };
  }
}

/** In place of a teammate's chat, which this app doesn't show. */
export function receivedWords(kind: Received, desktop: string): string {
  if (kind === "unplaced") return `${desktop} doesn't say what this chat is, so it stays closed here and nothing in it is shown. It may be a teammate's. Look at it on ${desktop}.`;
  return kind === "team" ? `A teammate sent this chat, so it is read only and nothing in it is shown here. Read it on ${desktop}. To work on it, use Continue here there: that makes a chat of your own.`
    : `This is a teammate's run on ${desktop}. It is read only, and it can hold their code and settings, so nothing in it is shown here. Read it on ${desktop}.`;
}
