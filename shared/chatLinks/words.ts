/** What the link's page says. Never the link's own text or id, nor a chat's title or project. */
import type { Refused } from "./inbox.ts";
import type { ChatLink } from "./link.ts";
import type { NoMatch } from "./look.ts";

export const TITLE: Record<ChatLink["kind"], string> = { app: "Mystical is open", unreadable: "This link doesn't work here", chat: "Open a chat from a link?" };
export const APP = "A link opened the app. That is all it does: nothing was read, changed or sent.";
export const UNREADABLE = ["It isn't a link to the app or to one chat, so nothing was opened.", "Find the chat in the sidebar, or open the link on the desktop the chat is on."];
export const ASK = "The link names a chat, but not the desktop it's on. Anyone can make such a link, so go on only if you expected it.";
export const NO_DESKTOP = "No desktop is paired with this phone. Pair the one the chat is on first, then press the link again.";
export const MORE = "Another link came while this page was open and was left out. To use it, close this page and press it again.";
export const CHANGED = "That changed just now, so nothing was opened. Look at it again.";
export const REFUSED: Record<Refused, string> = {
  held: "A link came while something was open here, so it wasn't opened. Finish or close that, then press the link again.",
  down: "A link came while its page couldn't be shown, so it wasn't kept. Press the link again.",
  start: "A link that starts the app isn't opened by itself. If you just pressed one, press it again.",
};
export const found = (desktop: string): string => `This phone's list of ${desktop} has that chat.`;
export const opens = "Opening it shows it here, with its title. Nothing is sent to it, and your drafts and files stay with their chats.";

export function sayNoMatch(why: NoMatch, desktop: string): string {
  switch (why) {
    case "unpaired": return "That desktop isn't paired with this phone any more.";
    case "removed": return `${desktop} removed this phone. Pair it again, then press the link again.`;
    case "silent": return `${desktop} doesn't answer now, so nothing can be opened. This page changes when it answers.`;
    case "old": return `${desktop} hasn't answered for a minute, so its list may be old. This page changes when it answers.`;
    case "no": return `This phone can't open that chat on ${desktop} from a link. It may be on another desktop, archived, or one this phone doesn't open. If you think it is on ${desktop}, open the link there.`;
  }
}
