/**
 * What may not be sent while a chat's agent, login or mode is being changed from here, or after it
 * may have been. Fed by the two pages' callbacks, asked by whatever sends prompts.
 *
 * A move holds its chat. An edit or a removal holds every chat of that desktop: a desktop doesn't
 * tell which chats are on a profile. A hold ends when nothing changed, or when a person said how to
 * go on after a read (`agreed`) that began once nothing could arrive any more.
 *
 * shortcut: it knows only what this phone changes. A prompt that waits on the desktop, or one from
 * another device, isn't held, nor one that had left before the change was confirmed.
 */
import { MAY_ARRIVE_MS } from "./client.ts";

type Outcome = "changed" | "unsure" | "unchanged";
/** `since`: a read counts only when it began at this moment or later. `seen`: chats agreed to since, of a whole desktop. */
interface Hold { pending: number; since: number; look: boolean; seen: string[] }
export type KeptHolds = Record<string, Hold>;

export interface Holds {
  /** For onMoving and onTouching. */
  start(at: { nodeId: string; chatId?: string }): void;
  /** For onMoved and onTouched, as they are. */
  end(at: { nodeId: string; chatId?: string; outcome: Outcome; modeSeen?: boolean }): void;
  /** Null: this doesn't stand in the way. "wait": nothing to ask yet, until `until` where that is known. "look": read the chat and ask. */
  blocked(nodeId: string, chatId: string): { state: "wait"; until: number | null } | { state: "look" } | null;
  /** A person said yes to the agent, login and mode of a read begun at `readAt`. False: that read was too early. */
  agreed(nodeId: string, chatId: string, readAt: number): boolean;
  /** Unpaired. */
  forget(nodeId: string): void;
}

/** `kept`: what `keep` was last given. The app may have been closed before an answer came, so a pending change is then an unsure one. */
export function createHolds(o: { now?: () => number; kept?: KeptHolds; keep?: (holds: KeptHolds) => void } = {}): Holds {
  const now = o.now ?? Date.now, all = new Map<string, Hold>();
  for (const [key, h] of Object.entries(o.kept ?? {})) all.set(key, h.pending ? { pending: 0, since: now() + MAY_ARRIVE_MS, look: true, seen: [] } : { ...h });
  const keyOf = (at: { nodeId: string; chatId?: string }) => (at.chatId === undefined ? at.nodeId : `${at.nodeId}/${at.chatId}`);
  const put = (key: string, h: Hold) => { if (h.pending || h.look) all.set(key, h); else all.delete(key); o.keep?.(Object.fromEntries(all)); };
  const get = (key: string): Hold => all.get(key) ?? { pending: 0, since: 0, look: false, seen: [] };
  const over = (nodeId: string, chatId: string): Hold[] => {
    const desk = all.get(nodeId), chat = all.get(`${nodeId}/${chatId}`);
    return [...(desk && (desk.pending || !desk.seen.includes(chatId)) ? [desk] : []), ...(chat ? [chat] : [])];
  };
  return {
    start(at) { const h = get(keyOf(at)); put(keyOf(at), { ...h, pending: h.pending + 1 }); },
    end(at) {
      const h = get(keyOf(at)), pending = Math.max(0, h.pending - 1);
      if (at.outcome === "unchanged") return put(keyOf(at), { ...h, pending });
      const since = Math.max(h.since, now() + (at.outcome === "unsure" ? MAY_ARRIVE_MS : 0));
      put(keyOf(at), { pending, since, look: h.look || at.outcome === "unsure" || !at.modeSeen, seen: [] });
    },
    blocked(nodeId, chatId) {
      const on = over(nodeId, chatId);
      if (!on.length) return null;
      if (on.some((h) => h.pending)) return { state: "wait", until: null };
      const until = Math.max(...on.map((h) => h.since));
      return until > now() ? { state: "wait", until } : { state: "look" };
    },
    agreed(nodeId, chatId, readAt) {
      const on = over(nodeId, chatId);
      if (on.some((h) => h.pending || readAt < h.since)) return false;
      const desk = all.get(nodeId), key = `${nodeId}/${chatId}`;
      if (desk && !desk.seen.includes(chatId)) put(nodeId, { ...desk, seen: [...desk.seen, chatId] });
      if (all.has(key)) put(key, { ...get(key), look: false });
      return true;
    },
    forget(nodeId) { for (const key of [...all.keys()]) if (key === nodeId || key.startsWith(`${nodeId}/`)) all.delete(key); o.keep?.(Object.fromEntries(all)); },
  };
}
