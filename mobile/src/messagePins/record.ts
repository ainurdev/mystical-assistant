import { useMemo } from "react";
import type { Level, StoredEvent } from "../../../shared/node/index.ts";
import type { ChatRecord } from "../../../shared/messagePins/index.ts";

/** What this needs of an open chat: shared/sessions' ChatSession with `record()`, and its Snapshot, rows as they were drawn. */
export interface PinSession { record(): Pick<ChatRecord, "rows" | "turns" | "stored" | "list"> }
export interface PinSnapshot {
  nodeId: string; chatId: string; link: string; received: unknown; older: "none" | "more" | "loading"; rows: ChatRecord["rows"];
  chat: ChatRecord["chat"];
  desktop: { info: { name: string }; rights: { level: Level } } | null;
}
/** Null when the chat was drawn anew since `now`: these rows and those events don't belong together. The next snapshot does. */
export function recordOf(session: PinSession, now: PinSnapshot): ChatRecord | null {
  const { rows, turns, stored, list } = session.record();
  if (rows !== now.rows) return null;
  return { nodeId: now.nodeId, chatId: now.chatId, chat: now.chat, desktop: now.desktop?.info.name ?? "", level: now.desktop?.rights.level ?? null, online: now.link === "online",
    received: !!now.received, rows, turns, stored: stored as readonly StoredEvent[], older: now.older !== "none", list };
}
/** The same record until the chat changes: the session makes a new snapshot for each change. */
export const usePinRecord = (at: { session: PinSession; now: PinSnapshot } | { session: null }): ChatRecord | null => {
  const session = at.session, now = at.session ? at.now : null;
  return useMemo(() => (session && now ? recordOf(session, now) : null), [session, now]);
};
