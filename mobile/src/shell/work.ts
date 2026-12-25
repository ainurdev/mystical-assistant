/** Which folder of which desktop the tabs beside the open chat may show, or why none. Pure. */
import { endsAccess, type Contact } from "../../../shared/deviceRuns/index.ts";
import { runsElsewhere, type ComputerTarget } from "../../../shared/computerStatus/index.ts";
import type { ChatAt } from "../../../shared/devServers/index.ts";
import { folderOf } from "../../../shared/git/index.ts";
import { receivedChat, type Chat, type Level } from "../../../shared/node/index.ts";
import type { PlacedChat } from "../../../shared/projects/index.ts";
import type { Snapshot } from "../../../shared/sessions/index.ts";

export type Workplace = { ok: true; level: Level; /** As the desktop named it for this chat. Null: it hasn't. */ folder: string | null } | { ok: false; say: string };

export interface Need { /** In the words of a refusal. */ what: string; /** "run" is enough: the panel says itself what that leaves out. */ run?: boolean }

/** What an answer showed of the connection itself (appChecks/book.ts). After these nothing read there is this phone's to show. "access" isn't one: another route's 403 says nothing about the rest. */
export const shutOut = (link: "ok" | { kind: string } | undefined): boolean => !!link && link !== "ok" && ["refused", "not_paired", "wrong_machine", "address"].includes(link.kind);

/**
 * `row`: the chat's row in the desktop's list, which alone says that a chat is another machine's or that its folder is
 * gone. A refusal, another machine at its address, or a lowered access takes the tab away as soon as anything here
 * heard of it. Silence doesn't: what was read stays, and the next read says that nobody answers.
 */
export function workplace(desktop: string, contact: Contact, now: Pick<Snapshot, "access" | "received" | "chat"> | null, row: Chat | null, { what, run = false }: Need = { what: "files" }): Workplace {
  const no = (say: string): Workplace => ({ ok: false, say });
  if (contact.problem && endsAccess(contact.problem)) return no(`${desktop} doesn't let this phone in now, so nothing of its ${what} is shown.`);
  if (!contact.desktop || !now || now.access === "unknown") return no(`${desktop} hasn't said yet what this phone may read here.`);
  const { level } = contact.desktop.rights;
  if (level === "run" && !run) return no(`This phone's access on ${desktop} doesn't include its ${what}. To change that, raise it on ${desktop}, under Settings, Nodes.`);
  if (now.received || now.access === "received") return no(`This chat isn't yours, so its ${what} aren't shown.`);
  if (now.access === "mirror") return no(`This is a copy of another machine's chat. Its ${what} are on that machine.`);
  if (now.access === "none" || !now.chat) return no(`${desktop} doesn't show this phone that chat.`);
  const chat = now.chat as PlacedChat, { mirror, missing } = row?.id === chat.id ? row : chat;
  return { ok: true, level, folder: folderOf({ ...chat, mirror: chat.mirror ?? mirror, missing: chat.missing ?? missing }) };
}

/** Where a new terminal starts: the chat's own folder in its desktop's words, not the one its agent went on in. Null: not known, gone, or on another machine. */
export function terminalFolder(chat: Chat | null, row: Chat | null): string | null {
  if (!chat) return null;
  const mine = chat as PlacedChat, { mirror, missing, cwd } = (row?.id === chat.id ? row : chat) as PlacedChat;
  return folderOf({ ...mine, mirror: mine.mirror ?? mirror, missing: !!(mine.missing || missing) }) === null ? null : mine.cwd ?? cwd ?? null;
}

/** That desktop's chats and the folder each is kept in, from the lists the app has. One whose folder is gone or elsewhere has none. */
export const chatsAt = (nodeId: string, chats: readonly { machine: string; id: string; title: string }[], rowOf: (id: string) => Chat | null): ChatAt[] =>
  chats.filter((c) => c.machine === nodeId).map((c) => { const row = rowOf(c.id); return { machine: c.machine, id: c.id, title: c.title, cwd: row && receivedChat(row) === null ? terminalFolder(row, row) : null }; });

/** What the Computer tab may ask about. Null: this phone isn't let in there now. Until the chat's page is read nobody knows where it runs, and nothing is asked. */
export function computerTarget(nodeId: string, chatId: string, contact: Contact, now: Pick<Snapshot, "access" | "received" | "chat" | "turn"> | null, row: Chat | null): ComputerTarget | null {
  if (contact.problem && endsAccess(contact.problem)) return null;
  const chat = now?.chat ?? null, level = contact.desktop?.rights.level ?? null, mirror = chat?.mirror ?? (row?.id === chatId ? row.mirror : undefined);
  return { nodeId, chatId, level: chat || level === "run" ? level : null, turn: now?.turn.state === "live" ? now.turn.id : null,
    elsewhere: now?.access === "mirror" || (!!chat && runsElsewhere({ ...chat, mirror })), received: !!now?.received || now?.access === "received" || (!!chat && receivedChat(chat) !== null) };
}
