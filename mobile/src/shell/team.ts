/** What the Agents tab stands on beside an open chat: who may see it, what holds a start, and in which folder one would work. Pure. */
import type { Pins } from "../../../shared/projects/index.ts";
import type { Snapshot } from "../../../shared/sessions/index.ts";
import type { Ask, FolderCheck, StartGuard, TeamClient } from "../../../shared/team/index.ts";
import { folderWords } from "../controls/words.ts";
import type { AccessNow } from "./latest.ts";

/**
 * The first reason any of them has, asked in order and at once. A Flow's hold (#131) is one more of these:
 * give it here, beside the chat's own and the desktop's, and it holds every message, release and raised limit.
 */
export const anyHold = (...holds: StartGuard[]): StartGuard => (nodeId, chatId) => { for (const h of holds) { const why = h(nodeId, chatId); if (why) return why; } return null; };

/** By the chat's pinned folder. A turn that the desktop starts by itself goes through its queue, which names no folder. */
export const folderCheck = (pins: Pick<Pins, "mayRun" | "mayQueue">, nodeId: string): FolderCheck => async (chatId, queued) => {
  const t = await (queued ? pins.mayQueue : pins.mayRun)(nodeId, chatId);
  if (t.ok) return null;
  return t.why === "queue" ? "Main works in a worktree of its own, and this would start a turn of it that could work in the project's main folder. Write in the chat itself instead, or do it on that desktop."
    : `${folderWords(t.why)} Look at that in the chat first.`;
};

/**
 * A press on a chat's Stop, with the turn that was seen. It goes as it is (`plain`, which has to stop that very turn),
 * or to the review of the Agents tab when somebody could start after it, or when nobody can say. A helper's always does:
 * its end is reported to main.
 */
export async function pressStop(client: Pick<TeamClient, "stopRoute">, at: { chatId: string; job: string; helper: string | null }, plain: () => Promise<void> | void, review: (ask: Ask) => void): Promise<void> {
  if (at.helper === null && (await client.stopRoute({ chatId: at.chatId })) === "plain") return plain();
  review({ do: "stop", who: { id: at.chatId, name: at.helper ?? "main" }, job: at.job });
}

export type TeamPlace = { ok: true } | { ok: false; say: string };
/** `may`: by the lists' last word, which silence doesn't undo (data/desktops.ts). What isn't ok reads nothing. */
export function teamPlace(desktop: string, may: AccessNow, now: Pick<Snapshot, "access" | "received"> | null): TeamPlace {
  const no = (say: string): TeamPlace => ({ ok: false, say });
  if (may === "ended") return no(`${desktop} doesn't let this phone in now, so nothing of its agents is shown.`);
  if (may === "unknown" || !now || now.access === "unknown") return no(`${desktop} hasn't said yet what this phone may see here.`);
  if (may === "run") return no(`This phone's access on ${desktop} doesn't include its agents. To change that, raise it on ${desktop}, under Settings, Nodes.`);
  if (now.received || now.access === "received") return no("This chat isn't yours, so its agents aren't shown.");
  return now.access === "none" ? no(`${desktop} doesn't show this phone that chat.`) : { ok: true };
}
