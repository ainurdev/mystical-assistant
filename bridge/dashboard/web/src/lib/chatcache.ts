/* The transcripts this window last had on screen, kept so a chat comes back
 * at once instead of after a read.
 *
 * Why: focusing the other chat of a split swaps two readers. The chat you
 * focus moves into the Main area's own transcript (App), and the one you left
 * becomes a ChatPane. Both used to start empty and read the bridge again, so
 * for about a second the focused pane showed the chat you had left (App holds
 * the old turns, dimmed, until the new ones land) and the other pane said
 * "Reading the chat…". With this cache, each reader starts from what the
 * other one had and its first read is a delta from that cursor.
 *
 * What a reader writes is everything it needs to go on from where the other
 * stopped: the turns, the cursor for the next delta read, and the tail cut
 * (`older`) for paging older turns in. A stale entry is safe: the next read
 * asks for every event after `cursor`, and mergeDelta dedups by seq.
 *
 * Why not the query cache: App's read keeps its cursor in the query's meta,
 * and ChatPane reads on its own clock for the same reason (see ChatPane's
 * docstring). Two observers of one key would share one cursor.
 *
 * shortcut: in memory only, the last CAP chats, this window's alone. A reload
 * reads from the bridge as before. */
import type { Turn } from "../chat";
import type { Rows } from "./leanread";

export type Older = { has: boolean; seq: number | null; from: string | null; loading: boolean };

export type CachedChat = {
  turns: Turn[];
  /** The next delta read's cursor (the transcript's next_cursor). */
  cursor: number;
  older: Older;
  /** The turn rows the next read's `rev` names (lib/leanread); null = it asks for all of them. */
  rows?: Rows | null;
  boot?: string | null;
  savers?: string[];
};

const CAP = 12;
const chats = new Map<string, CachedChat>();

export function keepChat(id: string, c: CachedChat): void {
  if (!id || !c.cursor) return;   // nothing read yet: a cursor of 0 means "read the tail"
  chats.delete(id);
  chats.set(id, { ...c, older: { ...c.older, loading: false } });
  while (chats.size > CAP) chats.delete(chats.keys().next().value as string);
}

export function cachedChat(id: string): CachedChat | undefined {
  return chats.get(id);
}

