/**
 * Whether the open chat takes suggestions now, and what its desktop may be asked for them.
 *
 * Null wherever a message can't simply be typed on: a chat this phone only reads, a teammate's, one with a
 * card that waits, a write under way, and a message that may have been sent, waits for a yes or was held.
 * Another word there would make it another message, and lose what is known about the first.
 *
 * Also null for a chat that isn't known to be this desktop's own: a teammate's hosted run, a copy, an origin that is
 * new or not said. There not even the words on screen are offered.
 *
 * Commands need `admin`, files `work` (bridge/node_peer.py ALLOW at 89bc66d1). The desktop decides again.
 */
import type { Level } from "../node/index.ts";

/** What is read of shared/sessions' Snapshot, which fits as it is. */
export interface ChatView {
  readonly nodeId: string;
  readonly chatId: string;
  readonly link: string;
  readonly access: string;
  readonly received: unknown;
  readonly chat: { readonly project: string; readonly cwd?: unknown; readonly work_cwd?: unknown; readonly branch?: unknown; readonly mirror?: unknown; readonly origin?: unknown; readonly device?: unknown; readonly team?: unknown } | null;
  readonly desktop: { readonly rights: { readonly level: Level } } | null;
  readonly mode: { readonly who: { readonly agent: string } | null };
  readonly cards: readonly unknown[];
  readonly draft: { readonly text: string; readonly unsure?: unknown };
  readonly busy: unknown;
  readonly held: unknown;
}

export interface Gate {
  readonly nodeId: string;
  readonly chatId: string;
  readonly project: string;
  /** Null: the desktop named none. */
  readonly folder: string | null;
  readonly online: boolean;
  readonly level: Level;
  /** Null: not known, or not told at this access. "" and "claude" are Claude. */
  readonly agent: string | null;
  /** Another word when any of the above, or the branch, is another. */
  readonly key: string;
}

const word = (x: unknown): string | null => (typeof x === "string" && x ? x : null);

/** Who makes chats on a desktop itself, as #107 has it (store.create_session at 89bc66d1). */
const OWN = /^(?:dashboard|miniapp|telegram|bot|vscode|terminal|automation|butler|helper|work|ticket|ticket-merge|node:[\w-]+)$/;
/**
 * `device` and `team`: a hosted run's or a teammate's, whatever its origin says. "bridge", an editor's chat it took over, counts
 * only where the row itself says that it is neither: the rule of shared/deviceRuns/guard.ts. A null origin stays out here.
 */
export const ownChat = (c: { readonly origin?: unknown; readonly device?: unknown; readonly team?: unknown }): boolean =>
  !c.device && !c.team && typeof c.origin === "string" && (OWN.test(c.origin) || (c.origin === "bridge" && c.device === null && c.team === null));

export function gateOf(v: ChatView): Gate | null {
  if (v.access !== "drive" || v.received || !v.chat || !v.desktop || v.chat.mirror || !ownChat(v.chat) || v.cards.length || v.busy || v.held || v.draft.unsure || v.link === "away") return null;
  const { nodeId, chatId, chat } = v, folder = word(chat.cwd), { level } = v.desktop.rights, agent = v.mode.who?.agent ?? null, online = v.link === "online";
  return { nodeId, chatId, project: chat.project, folder, online, level, agent, key: JSON.stringify([nodeId, chatId, chat.project, folder, word(chat.work_cwd), word(chat.branch), online, level, agent]) };
}

export const onClaude = (g: Gate): boolean => g.agent === "" || g.agent === "claude";
