/** What the screens say: fixed words only. No word of a message, a path or a desktop's own error text gets in here. */
import type { Closed, Pin, PinKind, Place, Unfit } from "./identity.ts";
import type { PinProblem, PinReview } from "./board.ts";

const KINDS: Record<PinKind, string> = { prompt: "Prompt", steer: "Message added to the work", text: "Message from the agent", result: "Message from the agent", question: "Question from the agent" };
/** What a pin may be called. The agent's words are called a message only once they are read and proven. */
export function pinName(p: Pick<Pin, "kind">, place: Place): string {
  if (p.kind === "other") return "Pinned message";
  if (place.at === "unfit" && place.why === "report") return "Report of a device run";
  if (place.at === "unfit" && place.why === "unproven") return "Text that may be an error";
  return (p.kind !== "text" && p.kind !== "result") || place.at === "here" ? KINDS[p.kind] : "Text from a turn, not checked";
}

const UNFIT: Record<Unfit, (desktop: string) => string> = {
  numbered: (d) => `This turn was made in an editor or a terminal. ${d} counts its messages anew from that program's own file, so this phone can't be sure which one a pin means. Pin and unpin it on ${d}.`,
  twice: (d) => `This turn says the same thing more than once, so it isn't certain which one this is. Pin and unpin it on ${d}.`,
  open: () => "Its turn still runs, or its record isn't here yet. Try again when the turn is over.",
  unproven: (d) => `Nothing on record proves that this is the agent's message and not an error's words. Look at it, or unpin it, on ${d}.`,
  report: (d) => `A device run's report isn't shown on the phone. Look at it, or unpin it, on ${d}.`,
  older: () => "This phone hasn't read its turn yet. Read the earlier turns first, so that you can see which message it is.",
};
export const sayUnfit = (why: Unfit, desktop: string): string => UNFIT[why](desktop);

/** Where a pin's message is. Null when it is here, to go to. */
export function sayPlace(place: Place, desktop: string): string | null {
  switch (place.at) {
    case "here": return null;
    case "older": return `${place.turns === 1 ? "1 turn" : `${place.turns} turns`} before what this phone has read`;
    case "unseen": return `This phone has no row for it. Look at it on ${desktop}.`;
    case "gone": return "This chat no longer has that message.";
    case "unclear": return `What this pin points to isn't what this phone finds there. Look at it on ${desktop}.`;
    case "unread": return "This chat isn't read yet.";
    case "unfit": return sayUnfit(place.why, desktop);
  }
}

export const sayClosed = (why: Closed, desktop: string): string => ({
  unread: "This chat isn't read yet.",
  received: "A teammate's chat has no pins on the phone.",
  unplaced: `This phone doesn't know this kind of chat. Its pins are on ${desktop}.`,
  other_machine: `This is a copy of another machine's chat. ${desktop} doesn't let this phone see or change its pins. Use that machine.`,
  level: `Pins need full access on ${desktop}. Someone can change this phone's access there, under Settings, Nodes.`,
})[why];

/** Where a change shows. All of it is said before the yes. */
export function sayScope({ desktop, pinned }: Pick<PinReview, "desktop" | "pinned">): string[] {
  return [
    `${desktop} keeps one set of pins for this chat. The change shows on its dashboard and on each device with full access there.`,
    pinned ? "Only a reference is kept, no copy of the message. Copies of this chat don't get the pin." : "Only the pin goes. The message stays.",
    "If someone changes this pin at the same moment, the last change counts.",
  ];
}

/** Why it didn't happen. `sent` false for all but "uncertain", which confirm() turns into an outcome. */
export function sayPinProblem(p: PinProblem, desktop: string): string {
  switch (p.kind) {
    case "stale": return "This isn't as it was when you looked. Nothing was changed. Look at it again.";
    case "already": return p.pinned ? "It is pinned already. Nothing was sent." : "It isn't pinned any more. Nothing was sent.";
    case "busy": return "Another change is on its way. Wait for it.";
    case "closed": return sayClosed(p.why, desktop);
    case "unfit": return p.why === "gone" ? `${desktop} no longer has that message.` : p.why === "hidden" ? `This phone doesn't show that message, so it doesn't change its pin. Look at it on ${desktop}.` : p.why === "both" ? "These words are pinned twice, as a message and as the answer. Remove each in the list of pinned messages." : sayUnfit(p.why, desktop);
    case "unreachable": return `${desktop} didn't answer. Nothing was changed. This phone doesn't keep a pin to send later.`;
    case "uncertain": return `${desktop}'s answer was lost, so it isn't known whether this was done. It was not sent again.`;
    case "wrong_machine": return `Another machine answers at ${desktop}'s address. Nothing was sent to it.`;
    case "address": return `${desktop}'s address needs a look, under its connection.`;
    case "not_paired": return `This phone isn't paired with ${desktop}.`;
    case "refused": return p.why === "unpaired" ? `${desktop} removed this phone.` : p.why === "clock" ? `The clocks of this phone and ${desktop} are too far apart.` : `${desktop} doesn't let this phone in this way.`;
    case "access": return sayClosed("level", desktop);
    case "not_found": return `${desktop} has no pins for this chat. The message or the chat is gone, or ${desktop} is an older version.`;
    case "conflict": case "invalid": return `${desktop} didn't take this. Nothing was changed.`;
    case "desktop": return `${desktop} answered with something this app can't read.`;
  }
}
/** Whether asking once more, by a person, can tell something new. */
export const canAskAgain = (p: PinProblem): boolean => ["stale", "unreachable", "desktop", "busy", "conflict"].includes(p.kind) || (p.kind === "unfit" && p.why === "open");
