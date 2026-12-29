/** What the screens say. Short, and only what is known. */
import { removedThere } from "../node/index.ts";
import type { DocsProblem, Source } from "./client.ts";
import type { AskReview, Change, Outcome } from "./book.ts";
import type { LinkTo } from "./read.ts";
import type { Doc } from "./shelf.ts";

const on = (branch: string | null) => (branch ? `on ${branch}` : "on no branch");
export const sourceLine = (s: Source): string => `${s.desktop}, main checkout, ${on(s.branch)}`;
/** `chat`: what the app calls it. The source has its title as the desktop keeps it, to compare and not to show: a job's can be its prompt. */
export const apartLine = (s: Source, chat: string): string => `“${chat}” works in a worktree ${on(s.chatBranch)}. ${s.desktop} reads docs from the main checkout, ${on(s.branch)}, and not from there. Documents changed in the worktree don't show here until they are merged.`;
/** Before the first listing of a visit. The phone can't tell whether a project is trusted, only a person can. */
export const trustLine = (s: Source): string => `Only do this for a project you trust. To list docs, ${s.desktop} looks through the project itself. If somebody else made it, that can overwrite your files on ${s.desktop} or show files from outside the project.`;
export const NOT_ASKED = "Nothing has been asked yet. First see which project and folder the docs come from. No document is read for that.";
export const UNCHECKED = "Found in the project. Nobody has checked it against the code, so it might not be accurate.";
export const CUT = "This is only the first part of a long document. Open it on the desktop for the rest.";
export const oldLine = (d: Doc): string | null => {
  const n = d.page?.written ? d.page.changed.length : 0;
  return n ? `${n >= 10 ? "At least 10" : n} ${n === 1 ? "file" : "files"} this page is about changed since it was written: ${d.page!.changed.slice(0, 4).join(", ")}${n > 4 ? ", and more" : ""}.` : null;
};

export function sayDocsProblem(p: DocsProblem, desktop: string): string {
  switch (p.kind) {
    case "unreachable": return `Can't reach ${desktop}.`;
    case "uncertain": return `${desktop} didn't answer, so it may or may not be done.`;
    case "wrong_machine": return `Another machine answers at ${desktop}'s address. Nothing is read from it.`;
    case "address": return `${desktop}'s saved address needs a look. Open its connection.`;
    case "refused": return removedThere(p) ? `${desktop} removed this phone. Pair it again to go on.` : p.why === "clock" ? `This phone's clock and ${desktop}'s are too far apart.` : p.why === "network" ? `${desktop} doesn't let this phone in over this network.` : `${desktop} didn't accept this phone.`;
    case "not_paired": return `This phone isn't paired with ${desktop}.`;
    case "access": return `Docs need full access. This phone has less on ${desktop}. Change it there in Settings, Nodes.`;
    case "unavailable": return p.why === "off" ? `Docs are an experimental feature, and those are off on ${desktop}. Turn them on there in Settings, Experimental.`
      : p.why === "folder" ? `This chat's project folder isn't on ${desktop} any more.` : `${desktop} doesn't have this chat, or its Mystical is too old for docs.`;
    case "gone": return "That document isn't there any more, or hasn't been written yet.";
    case "source": return p.why === "elsewhere" ? `This chat runs on another machine, and ${desktop} can't pass a phone on to it. Pair this phone with that machine, or read the docs on ${desktop}.`
      : p.why === "moved" ? `The docs come from another place now: ${p.message}. What was read before is put away.` : `This phone can't tell which folder on ${desktop} the docs would come from: ${p.message}. So none are read.`;
    case "not_done": return p.why === "left" ? "Nothing was sent: this was closed first." : p.why === "busy" ? `Something else is under way on ${desktop}. Try again in a moment.`
      : p.why === "waiting" ? "An earlier change got no reply. Look for that one first." : p.message;
    default: return `${desktop} said no: ${p.message}`;
  }
}

/** To do it at the desktop, in order. `spot`: how to say which chat to look for, where its name alone may not be found there. */
export const desktopSteps = (desktop: string, chat: string, doc?: string, spot = `the chat “${chat}”`): string[] => [
  `On ${desktop}, open ${spot}.`, "Open the Project panel, then Docs.", ...(doc ? [`Open “${doc}”.`] : [])];

export const changeTitle = (c: Change): string => (c.k === "add" ? "Add this comment?" : c.k === "edit" ? "Change this comment?" : "Remove this comment?");
export const changeEffect = (c: Change, s: Source): string =>
  `${c.k === "add" ? "It is saved" : c.k === "edit" ? "The new words are saved" : "It is removed for good"} on ${s.desktop}, in ${s.folder}/.mystical, which Git leaves out. No agent and no teammate hears of it.`;
export const askTitle = (r: AskReview): string => (r.ask.k === "contents" ? "Ask for a table of contents?" : `Ask to ${r.ask.k === "write" ? "write" : "update"} ${r.ask.ids.length} ${r.ask.ids.length === 1 ? "page" : "pages"}?`);
export function askEffect(r: AskReview, chat: string): string[] {
  const { source: s, into } = r;
  return [
    `These words are put in the message box of “${chat}”. Nothing is sent until you send it there, and that starts a turn.`,
    r.ask.k === "contents" ? `The agent then reads the project and writes a table of contents to ${s.folder}/${into}. It replaces one that is there; pages already written stay if their name stays.` : `The agent then writes the pages to ${s.folder}/${into}, over what they say now.`,
    ...(into.startsWith(".mystical/") ? ["That folder never goes to Git."] : ["That folder is part of the project, so the files show up as changes to commit."]),
    ...(s.apart ? [`That is the main checkout, ${on(s.branch)}, and not the chat's own worktree.`] : []),
  ];
}
export const outcomeLine = (o: Outcome, desktop: string): string =>
  o.k === "drafted" ? "It is in the chat's message box. Send it there when you're ready."
    : o.k === "unsure" ? `${desktop} didn't confirm it, and a look didn't show it. It may still arrive, so it isn't sent again.`
      : `${o.found ? "The reply was lost, but it is there: " : ""}${o.what === "add" ? "comment added." : o.what === "edit" ? "comment changed." : "comment removed."}`.replace(/^c/, "C");

export function sayLink(l: LinkTo): string {
  switch (l.k) {
    case "outside": return "This leads out of the project. The phone doesn't open it.";
    case "file": return "This is a file of the project, not one of its documents.";
    case "none": return l.why === "leaves" ? "This leads to somewhere outside the project." : l.why === "private" ? "This is a hidden or private file. It isn't opened from a document."
      : l.why === "unwritten" ? "That page hasn't been written yet." : l.why === "no_section" ? "There is no section with that name here." : "This link can't be read.";
    default: return "";
  }
}
