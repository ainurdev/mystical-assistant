/** What the screens say: of a copy's name, and about the one move that stays on the desktop. Pure, so the checks read it too. */
import { nameHidden } from "../chatManagement/index.ts";
import type { CopyMoveReview } from "./client.ts";

type Titled = { chat: Pick<CopyMoveReview["chat"], "job" | "continued" | "held">; title: string };
/** A copy's name, before the yes. `title` holds all of the original's, which may be one that isn't shown here. */
export const newName = ({ chat, title }: Titled, desktop: string): string => (!nameHidden(chat) ? title
  : `The name this chat has on ${desktop}, with “(copy)” after it. ${chat.job ? `It can be the first words of ${chat.continued ? "a" : "the"} job's prompt` : "It reads like a message that Mystical wrote for an agent"}, so it isn't shown here.`);
/** "There is a chat …": one with the name that the copy gets. */
export const sameName = ({ chat, title }: Titled): string => (nameHidden(chat) ? "of the name this copy would get" : `called “${title}”`);

/** Moving a chat to another worktree: the dashboard's own menu (App.tsx, a chat's right-click menu, MORE), and why the phone doesn't do it. */
export const WORKTREE_MOVE = {
  steps: [
    "Wait until no turn runs in the chat, and commit what you want to keep. Uncommitted work stays in the old folder.",
    "On the desktop, right-click the chat in the sidebar and choose More.",
    "Choose “Relocate to” with the branch of the worktree, or “Move to a new worktree”.",
  ],
  why: "The desktop doesn't check there whether a turn is running. And if the worktree is gone by then, it puts the chat in the project's main folder without saying so. This phone can't rule out either at the last moment, so it doesn't send this.",
} as const;

/** A copy that was made and isn't one to write in, by why. */
export const WRONG_COPY = {
  turn: "A turn began in the original just as it was copied, and the copy has it as still running. Don't write in this copy: after a message there, a restart of that desktop could go on with that turn by itself. Archive it, and make a new one when the turn is done.",
  limits: "The original got limits of its own just as it was copied, and the copy may not have them. Don't write in this copy before you compared the two on the desktop, or archive it.",
  unread: "The copy was made, but it couldn't be checked whether a turn began or limits were set in the original meanwhile. Look at both on the desktop before you write in the copy.",
} as const;
