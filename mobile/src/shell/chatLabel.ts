/** What the Browser, Computer and Designs tabs call a chat. A chat's own title can be the first words of a job's prompt,
 *  so a job's chat gets the name the sidebar gives it (shared/rivendellJobs jobChat). Pure, and asks nothing: what can't
 *  be told from what the app holds gets no name. */
import { continuedName, heldTitle, receivedChat, plainTitle, titleOf, type Chat } from "../../../shared/node/index.ts";
import { jobChat } from "../../../shared/rivendellJobs/index.ts";
import type { OwnChat } from "../../../shared/teamShares/index.ts";
import type { Snapshot } from "../../../shared/sessions/index.ts";

export const NO_NAME = "this chat";

/** The open chat. `row`: its row in that desktop's list, which alone says what a copy is a copy of. `at.chat`: the sidebar's, named by that rule already. */
export function openLabel(now: Pick<Snapshot, "chat" | "title" | "received"> | null, row: Chat | null, at: { chat?: { title: string }; ref: { title?: string } }): string {
  const listed = at.chat?.title || NO_NAME;
  if (!now?.chat) return listed;
  /** The sidebar's rule for a title that is no name (shared/node/titles.ts). */
  const safe = (title: string | undefined) => plainTitle({ ...now.chat!, title: title ?? null, mirror: now.chat!.mirror ?? (row?.id === now.chat!.id ? row.mirror : undefined) });
  if (now.received) return safe(now.title) || listed;
  const mirror = now.chat.mirror ?? (row?.id === now.chat.id ? row.mirror : undefined), job = jobChat({ ...now.chat, mirror });
  if (job) return job.title;
  const went = continuedName(now.chat) ?? (row?.id === now.chat.id ? continuedName(row) : null);
  if (went) return went;
  if (!mirror && now.chat.origin?.startsWith("mirror:")) return listed;
  return safe(now.title) || at.chat?.title || safe(at.ref.title) || NO_NAME;
}

/** How to find a job's chat at its desktop, where it goes by its own title: this phone's name for it may not be there, and that isn't said. Undefined: its name is the same there. */
export function rowSpot(row: Chat | null, label: string): string | undefined {
  if (row && (continuedName(row) || (!receivedChat(row) && !jobChat(row) && heldTitle(row)))) return `this chat (this phone calls it “${label}”; its name there differs)`;
  return row && !receivedChat(row) && jobChat(row) && row.title?.trim() !== label ? jobSpot(label) : undefined;
}
const jobSpot = (label: string) => `this chat, listed under Rivendell jobs (this phone calls it “${label}”; its name there may differ)`;

/** The open chat's name, and with `spot` what to say in place of "the chat “name”" where a person has to find it at the desktop. */
export function openName(now: Parameters<typeof openLabel>[0], row: Chat | null, at: { chat?: { title: string; plugin?: string }; ref: { title?: string } }): { chat: string; spot?: string } {
  const chat = openLabel(now, row, at), mirror = now?.chat?.mirror ?? (row?.id === now?.chat?.id ? row?.mirror : undefined);
  const spot = chat === NO_NAME ? NO_NAME : now?.received ? undefined : (now?.chat && rowSpot({ ...now.chat, mirror }, chat)) ?? (at.chat?.plugin && chat === at.chat.title && chat !== now?.chat?.title?.trim() ? jobSpot(chat) : undefined);
  return { chat, ...(spot ? { spot } : {}) };
}

/** The open chat, as the look at what sharing would include needs it: by its id, under the name it has on this phone. */
export function shareOf(chat: Chat, row: Chat | null, at: { chat?: { title: string }; ref: { id: string; title?: string } }): OwnChat {
  const mirror = chat.mirror ?? (row?.id === chat.id ? row.mirror : undefined), job = !!jobChat({ ...chat, mirror }), continued = !job && (!!continuedName(chat) || (row?.id === chat.id && !!continuedName(row)));
  return { id: at.ref.id, title: openLabel({ chat, title: chat.title ?? "", received: null }, row, at), ...(job || continued ? { job: true } : {}), ...(continued ? { continued } : {}) };
}

/** The chat that made a board. `title`: what the board's desktop calls it, which doesn't say whose job it was. Null: no row of it, so nobody knows. */
export function makerLabel(row: Chat | null, title: string): string | null {
  if (!row) return null;
  return receivedChat(row) ? titleOf(row) ?? "" : jobChat(row)?.title ?? continuedName(row) ?? plainTitle({ ...row, title }) ?? "";
}
