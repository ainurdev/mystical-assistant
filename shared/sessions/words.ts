/** What a problem means to the person holding the phone, in one or two plain sentences. */
import type { Problem, Received } from "../node/index.ts";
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

/** Where a chat has no rows to show. Only one that was read and has none may be called empty. */
export function emptyWords(now: Pick<Snapshot, "link" | "access" | "older" | "history">, desktop: string): string {
  if (now.link === "opening") return `Reading this chat from ${desktop}…`;
  if (now.access === "none") return "Nothing of this chat is shown here.";
  if (now.link !== "online") return `This phone has no copy of this chat, and ${desktop} isn't connected.`;
  if (now.older !== "none") return "The newest turns had nothing for you. There are earlier messages.";
  return now.history === "last_turn" ? "This phone hasn't seen anything said here." : "Nothing said here yet.";
}

/** In place of a teammate's chat, which this app doesn't show. */
export function receivedWords(kind: Received, desktop: string): string {
  if (kind === "unplaced") return `${desktop} doesn't say what this chat is, so it stays closed here and nothing in it is shown. It may be a teammate's. Look at it on ${desktop}.`;
  return kind === "team" ? `A teammate sent this chat, so it is read only and nothing in it is shown here. Read it on ${desktop}. To work on it, use Continue here there: that makes a chat of your own.`
    : `This is a teammate's run on ${desktop}. It is read only, and it can hold their code and settings, so nothing in it is shown here. Read it on ${desktop}.`;
}
