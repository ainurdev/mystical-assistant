/** What the screens say about boards. In one place, so nothing says more than is known. */
import { CLAUDE_MODES } from "../node/index.ts";
import type { Marks, Outcome, Review } from "./book.ts";
import type { BoardProblem } from "./client.ts";
import type { NoteKind } from "./draw.ts";

const WHY: Record<Extract<BoardProblem, { kind: "not_done" }>["why"], string> = {
  left: "Nothing was sent: the screen was closed, or the app left the front.",
  busy: "Something else is still on its way to this desktop. Wait for it to finish.",
  changed: "Nothing was sent: something changed meanwhile.",
  elsewhere: "This chat runs on another machine, and a phone can't pass through one desktop to the next. Pair this phone with that machine, or send the feedback on the desktop.",
  unclear: "It isn't clear what this chat is doing, so nothing was sent. Look again in a moment.",
  doubt: "Nothing was sent. This phone doesn't know whether earlier feedback reached this chat, and this may have been in it. Look in the chat. Once you have looked, stop the warning here, then review again.",
  too_long: "This is too long for one message. Choose fewer comments.",
  files: "Files wait in this chat's composer, and they would go along with this message. Send or remove them first.",
  store: "This phone couldn't store, or read, its note of messages whose reply was lost, so it sent nothing.",
  held: "Something in this chat has to be settled first. Open the chat. Nothing was sent.",
  guard: "This app couldn't check whether a message may leave for this chat, so nothing was sent. Send the feedback on the desktop.",
  mode: "It can't be told which permission mode this would run in, so nothing was sent. Wait for the running turn to end or pick the mode in the chat, then review again. Or send the feedback on the desktop.",
  folder: "The folder this chat works in is gone, and the desktop would run it somewhere else. Look at the chat on the desktop.",
  critique: "Nothing was asked.",
  place: "It isn't known where this chat runs, so nothing was sent.",
  unchecked: "This desktop can't check yet that what you reviewed is still so when the message starts a turn there. Nothing was sent. Send the feedback on the desktop.",
  full: "This board has 300 comments, which is as many as it keeps. Remove some first.",
};
export function sayBoardProblem(p: BoardProblem, desktop: string): string {
  switch (p.kind) {
    case "not_done": return (p.why === "changed" || p.why === "held" || p.why === "critique" || p.why === "place" || p.why === "unchecked") && p.message ? p.message : WHY[p.why];
    case "gone": return p.what === "version" ? "The desktop doesn't keep that version any more. It keeps the last 30." : `${desktop} has no such board. It may have been removed there.`;
    case "unavailable":
      if (!("why" in p)) return `${desktop} can't do this.`;
      return p.why === "off" ? `Experimental is off on ${desktop}. Turn it on there: Settings, System, Experimental.`
        : p.why === "folder" ? "This chat has no project folder, and boards belong to a project."
          : p.why === "missing" ? `${desktop} doesn't have this chat, or its Mystical is too old for boards.` : `${desktop} can't do this.`;
    case "access": return `Boards need full access, for reading too. Someone can give it to this phone on ${desktop}, in Settings, Nodes, under Paired devices.`;
    case "wrong_machine": return `Another machine answers at ${desktop}'s address. Nothing was sent to it.`;
    case "not_paired": return `This phone isn't paired with ${desktop} any more.`;
    case "refused": return p.why === "unpaired" ? `${desktop} removed this phone. Pair it again.`
      : p.why === "clock" ? `The clocks of this phone and ${desktop} are more than two minutes apart. Set them right.`
        : p.why === "network" ? `${desktop} lets this phone in only over another network.` : `${desktop} didn't accept this phone's signature.`;
    case "unreachable": return `${desktop} doesn't answer. Nothing was changed.`;
    case "address": return `Check ${desktop}'s address in its connection settings.`;
    case "uncertain": return `${desktop}'s reply was lost, so it isn't sure this was saved. Trying again can't save it twice.`;
    case "invalid": return p.message === "Write something first." ? p.message : `${desktop} didn't take this: ${p.message}`;
    case "conflict": return `Nothing was sent: the chat had just moved on. Review it again.`;
    default: return `${desktop} answered with an error. Nothing is known to have changed.`;
  }
}

/** Under a board's comments. */
export const DRAWINGS_HERE = "Drawing on a page and changing its values is done at the desktop. Those show up here, and can be sent from here. A drawing can go into a turn that runs, or answer its question, but it can't start a new turn.";
export const NOTES: Record<NoteKind, string> = {
  scripts: "This page has scripts. They don't run here, so what they build or move is missing.",
  cut: "This page is larger than the phone draws. The rest is on the desktop.",
  over: "Things placed over each other stand under each other here.",
  drawings: "Drawings and videos are shown as empty boxes.",
  pictures: "Some pictures aren't shown.",
  sheets: "Styles from other files or addresses aren't loaded.",
  empty: "Nothing on this page can be drawn on the phone. Open it on the desktop.",
};
export const LIKENESS = "A simplified drawing. Fonts, spacing and effects differ from the real page.";

/** How to get to the real page. The phone never opens it. */
/** `spot`: how to say which chat to look for, where its name alone may not be found there. */
export const desktopSteps = (desktop: string, chat: string, board: string, page?: string, spot = `the chat “${chat}”`): string[] =>
  [`On ${desktop}, open ${spot}.`, `Click Preview design on “${board}”.`, ...(page ? [`Choose the page “${page}”.`] : [])];

export const modeName = (mode: string | null): string => (mode === null ? "not known" : CLAUDE_MODES.find((m) => m.id === mode)?.label ?? mode);
/** What the permission mode means for this message. Null: it asks as it goes. */
export function modeWarning(r: Review): string | null {
  if (!r.target.free) return null;
  return r.way.k === "turn" ? "The agent runs commands without asking in this mode." : "The running turn runs commands without asking.";
}
export function wayLine(r: Review): string {
  if (r.way.k === "answer") return "The chat waits for an answer. This goes to it as the answer to its question, and no option is chosen.";
  if (r.way.k === "steer") return `The chat is working. This goes into the running turn${r.way.cards ? ", which waits for an approval first" : ""}.`;
  return "This starts a new turn in the chat, and the agent begins to work.";
}
/** What is held until a new turn starts, and what isn't. Null: this starts none. */
export function checkedLine(r: Review): string | null {
  if (r.way.k !== "turn") return null;
  const one = r.pages.length === 1;
  return `The agent works with the files as they are when it starts.${r.pages.length ? ` ${r.target.desktop} checks then that the HTML of ${one ? "the page" : "these pages"} is still what you reviewed. Pictures, styles and other files ${one ? "it uses" : "they use"} aren't checked, and can have changed.` : ""}`;
}
export const sendLabel = (r: Review): string => (r.held !== null ? "Send here anyway" : r.again ? "Send again anyway" : r.way.k === "answer" ? "Send as the answer" : r.way.k === "steer" ? "Add to the running turn" : "Send and start a turn");
export const changedLine = (r: Review): string | null => (r.changed.length ? `Nothing was sent. Since you looked, this changed: ${r.changed.join(", ")}. Read it again below.` : null);

export function outcomeLine(o: Outcome, desktop: string): string {
  if (o.k === "unread") return `This phone can't read its note of messages whose reply was lost, so one to any chat may have arrived without a warning here. Nothing is sent from boards until you say that you looked.`;
  const chat = o.k !== "astray" && o.title ? `“${o.title}”` : "this chat";
  if (o.k === "unsure") return `The reply to a feedback message was lost, and this phone doesn't know whether it reached ${chat}. Look in the chat before sending again.`;
  if (o.k === "astray") return `${desktop} started this in another chat than the one you chose. Look there now, and stop it if it is in the wrong place. No comment was marked as sent.`;
  const said = o.k === "found" ? `The reply was lost, but this very message is in ${chat}.`
    : o.how === "started" ? `${desktop} took it and started a turn in ${chat}.${o.ran ? ` It runs in the mode ${modeName(o.ran)}, which isn't what the review said.` : ""}` : o.how === "added" ? `${desktop} added it to the running turn of ${chat}.` : `${desktop} took it as the answer in ${chat}.`;
  return said + MARKS[o.marks];
}
const MARKS: Record<Marks, string> = {
  done: "",
  some: " Comments that changed meanwhile weren't marked as sent.",
  failed: " It isn't known whether its comments were marked as sent. They may still read as open.",
  swept: " A comment was changed on the desktop at the same moment. Its new words read as sent, but they weren't: open Comments and choose Change and reopen.",
  unknown: " This phone no longer knows which comments were in it, so it marked none as sent.",
};
/** "sent" is a client's mark, on the desktop also after a message that failed. */
export const MARKED = "Marked sent", MARKED_MEANS = "Marked sent says that somebody sent it from a phone or desktop. It doesn't prove that the agent got it.";
