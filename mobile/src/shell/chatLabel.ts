/** What the Browser, Computer and Designs tabs call a chat. A chat's own title can be the first words of a job's prompt,
 *  so a job's chat gets the name the sidebar gives it (shared/rivendellJobs jobChat). Pure, and asks nothing: what can't
 *  be told from what the app holds gets no name. */
import { receivedChat, titleOf, type Chat } from "../../../shared/node/index.ts";
import { jobChat } from "../../../shared/rivendellJobs/index.ts";
import type { Snapshot } from "../../../shared/sessions/index.ts";

export const NO_NAME = "this chat";

/** The open chat. `row`: its row in that desktop's list, which alone says what a copy is a copy of. `at.chat`: the sidebar's, named by that rule already. */
export function openLabel(now: Pick<Snapshot, "chat" | "title" | "received"> | null, row: Chat | null, at: { chat?: { title: string }; ref: { title?: string } }): string {
  const listed = at.chat?.title || NO_NAME;
  if (!now?.chat) return listed;
  if (now.received) return now.title || listed;
  const mirror = now.chat.mirror ?? (row?.id === now.chat.id ? row.mirror : undefined), job = jobChat({ ...now.chat, mirror });
  if (job) return job.title;
  if (!mirror && now.chat.origin?.startsWith("mirror:")) return listed;
  return now.title || at.chat?.title || at.ref.title || NO_NAME;
}

/** The chat that made a board. `title`: what the board's desktop calls it, which doesn't say whose job it was. Null: no row of it, so nobody knows. */
export function makerLabel(row: Chat | null, title: string): string | null {
  if (!row) return null;
  return receivedChat(row) ? titleOf(row) ?? "" : jobChat(row)?.title ?? title;
}
