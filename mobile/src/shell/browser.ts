/** Which shared browser the open chat's Browser tab is about, from what the app holds of that chat. Pure, and asks nothing. */
import { runsElsewhere, tabsOf, type BrowserTarget } from "../../../shared/browserView/index.ts";
import type { Snapshot } from "../../../shared/sessions/index.ts";

/**
 * Null: this phone may not read that chat, or doesn't know yet. `chats`: the ones the app lists. A helper's parent
 * counts only when it is one of them on the same desktop; until the chat's own page is read nobody knows whether it is one.
 */
export function browserTarget(now: Snapshot | null, lets: boolean, chats: readonly { machine: string; id: string; title: string }[]): BrowserTarget | null {
  if (!lets || !now?.chat || now.received || (now.access !== "drive" && now.access !== "read" && now.access !== "mirror")) return null;
  const { nodeId, chatId, chat, turn } = now;
  return {
    nodeId, chatId, project: chat.project, checkout: chat.branch ?? null, level: now.desktop?.rights.level ?? null,
    turn: turn.state === "live" || turn.state === "unclear" ? turn.id : null,
    elsewhere: now.access === "mirror" || runsElsewhere(chat),
    tabsOf: tabsOf(chat, (id) => chats.find((c) => c.machine === nodeId && c.id === id)?.title ?? null),
  };
}
