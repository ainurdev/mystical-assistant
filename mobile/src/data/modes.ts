/* What a new chat may do on its desktop without asking, in words, for the question before its
   first message (shell/confirm.ts).

   A desktop decides this itself: the project's profile, else its own setting for new chats, which
   is "bypassPermissions" unless its owner changed it (bridge at 89bc66d1: dashboard/server.py POST
   sessions, config.NEW_SESSION_PERMISSION_MODE). It says which in the chat it made. The phone
   only repeats that; it never assumes one and never sets one. */
import type { Chat } from "../../../shared/node/index.ts";

export interface Mode { known: boolean; line: string; }

/** Claude Code's modes. An agent of another make may use the same word for something else. */
const CLAUDE: Record<string, [name: string, what: string]> = {
  default: ["Ask first", "It asks before it runs commands or edits files."],
  acceptEdits: ["Accept edits", "It edits files without asking, and asks before other commands."],
  plan: ["Plan", "It plans and doesn't edit files."],
  auto: ["Auto", "It decides by itself which actions to ask you about."],
  dontAsk: ["Don't ask", "It never asks. What isn't allowed there beforehand is refused."],
  bypassPermissions: ["Bypass", "It runs commands and edits files there without asking you."],
};

export function modeOf(chat: Pick<Chat, "agent" | "permission_mode">, machine: string): Mode {
  const id = chat.permission_mode, claude = chat.agent === "claude" && id ? CLAUDE[id] : undefined;
  if (claude) return { known: true, line: `Permissions: ${claude[0]}. ${claude[1]}` };
  return { known: false, line: id
    ? `Permissions: "${id}"${chat.agent ? ` (${chat.agent})` : ""}. This app doesn't know what that allows, so it may run commands without asking you.`
    : `Permissions: not known. ${machine} didn't say, so it may run commands without asking you.` };
}
