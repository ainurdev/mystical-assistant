/** Which folder of which desktop the Files and Git tabs may show for the open chat, or why none. Pure. */
import { endsAccess, type Contact } from "../../../shared/deviceRuns/index.ts";
import { folderOf } from "../../../shared/git/index.ts";
import type { Chat, Level } from "../../../shared/node/index.ts";
import type { PlacedChat } from "../../../shared/projects/index.ts";
import type { Snapshot } from "../../../shared/sessions/index.ts";

export type Workplace = { ok: true; level: Level; /** As the desktop named it for this chat. Null: it hasn't. */ folder: string | null } | { ok: false; say: string };

/**
 * `row`: the chat's row in the desktop's list, which alone says that a chat is another machine's or that its folder is
 * gone. A refusal, another machine at its address, or a lowered access takes the tab away as soon as anything here
 * heard of it. Silence doesn't: what was read stays, and the next read says that nobody answers.
 */
export function workplace(desktop: string, contact: Contact, now: Pick<Snapshot, "access" | "received" | "chat"> | null, row: Chat | null): Workplace {
  const no = (say: string): Workplace => ({ ok: false, say });
  if (contact.problem && endsAccess(contact.problem)) return no(`${desktop} doesn't let this phone in now, so nothing of its files is shown.`);
  if (!contact.desktop || !now || now.access === "unknown") return no(`${desktop} hasn't said yet what this phone may read here.`);
  const { level } = contact.desktop.rights;
  if (level === "run") return no(`This phone's access on ${desktop} doesn't include its files. To change that, raise it on ${desktop}, under Settings, Nodes.`);
  if (now.received || now.access === "received") return no("This chat isn't yours, so its files aren't shown.");
  if (now.access === "mirror") return no("This is a copy of another machine's chat. Its files are on that machine.");
  if (now.access === "none" || !now.chat) return no(`${desktop} doesn't show this phone that chat.`);
  const chat = now.chat as PlacedChat, { mirror, missing } = row?.id === chat.id ? row : chat;
  return { ok: true, level, folder: folderOf({ ...chat, mirror: chat.mirror ?? mirror, missing: chat.missing ?? missing }) };
}
