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
  /** What an earlier run left isn't read, or couldn't be: everything is held, and nobody can say for what. */
  unread(): boolean;
  /** What holds that chat is about that very chat. False for a hold of its whole desktop, and while what was stored isn't read. */
  own(nodeId: string, chatId: string): boolean;
  /** Something may still arrive in a chat of that desktop, or for all of it. */
  arriving(nodeId: string): boolean;
  /** A person said yes to the agent, login and mode of a read begun at `readAt`. False: that read was too early. */
  agreed(nodeId: string, chatId: string, readAt: number): boolean;
  /** This phone made that chat there just now: nothing that was lost before can be about it alone. For the starts, never for a change of a whole desktop. */
  made(nodeId: string, chatId: string): void;
  /** Unpaired. */
  forget(nodeId: string): void;
}

/** The one kept on the phone: `openHolds`. */
export interface KeptGuard extends Holds {
  /** What an earlier run of the app left was read. Until then everything is held. */
  readonly ready: Promise<void>;
  /** Resolves once the last start or end is stored. Rejects when it couldn't be: then nothing may be changed. */
  saved(): Promise<void>;
}

/** `kept`: what `keep` was last given. The app may have been closed before an answer came, so a pending change is then an unsure one. */
export function createHolds(o: { now?: () => number; kept?: KeptHolds; keep?: (holds: KeptHolds) => void } = {}): Holds {
  const now = o.now ?? Date.now, all = new Map<string, Hold>();
  for (const [key, h] of Object.entries(o.kept ?? {})) all.set(key, h.pending ? { pending: 0, since: now() + MAY_ARRIVE_MS, look: true, seen: [] } : { ...h });
  // Stored as such, so that a second start doesn't begin the wait again.
  if (Object.values(o.kept ?? {}).some((h) => h.pending)) o.keep?.(Object.fromEntries(all));
  const keyOf = (at: { nodeId: string; chatId?: string }) => (at.chatId === undefined ? at.nodeId : `${at.nodeId}/${at.chatId}`);
  const put = (key: string, h: Hold) => { if (h.pending || h.look) all.set(key, h); else all.delete(key); o.keep?.(Object.fromEntries(all)); };
  const get = (key: string): Hold => all.get(key) ?? { pending: 0, since: 0, look: false, seen: [] };
  const over = (nodeId: string, chatId: string): Hold[] => {
    const desk = all.get(nodeId), chat = all.get(`${nodeId}/${chatId}`);
    // The phone's clock was put back: no wait is longer than this one.
    for (const h of [desk, chat]) if (h && h.since > now() + MAY_ARRIVE_MS) h.since = now() + MAY_ARRIVE_MS;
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
    unread: () => false,
    own: (nodeId, chatId) => all.has(`${nodeId}/${chatId}`),
    arriving: (nodeId) => [...all].some(([key, h]) => (key === nodeId || key.startsWith(`${nodeId}/`)) && (h.pending > 0 || Math.min(h.since, now() + MAY_ARRIVE_MS) > now())),
    agreed(nodeId, chatId, readAt) {
      const on = over(nodeId, chatId);
      if (on.some((h) => h.pending || readAt < h.since)) return false;
      const desk = all.get(nodeId), key = `${nodeId}/${chatId}`;
      if (desk && !desk.seen.includes(chatId)) put(nodeId, { ...desk, seen: [...desk.seen, chatId] });
      if (all.has(key)) put(key, { ...get(key), look: false });
      return true;
    },
    made(nodeId, chatId) { const desk = all.get(nodeId); if (desk && !desk.pending && !desk.seen.includes(chatId)) put(nodeId, { ...desk, seen: [...desk.seen, chatId] }); },
    forget(nodeId) { for (const key of [...all.keys()]) if (key === nodeId || key.startsWith(`${nodeId}/`)) all.delete(key); o.keep?.(Object.fromEntries(all)); },
  };
}

export const HOLDS_KEY = "mystical.holds.1";
/** Prompts that start work and whose answer never came (mobile/src/controls `begin`). Chat ids and times only, never their words. */
export const STARTS_KEY = "mystical.starts.1";
const isHold = (x: unknown): x is Hold => {
  const h = x as Partial<Hold> | null;
  return typeof h === "object" && h !== null && typeof h.pending === "number" && typeof h.since === "number" && typeof h.look === "boolean" && Array.isArray(h.seen) && h.seen.every((x) => typeof x === "string");
};
/**
 * The holds, stored on this phone, so that closing the app in the middle of a change doesn't open its chats.
 *
 * Nothing stored is an empty record. One that can't be read, or that isn't one, may have named a change that left just
 * before the app was closed. When that was isn't known, so everything there waits as after a lost answer: from now on for as
 * long as one can arrive, and then for a person's look. A record with some bad entries does so for their desktops only, as
 * long as all of those are known; otherwise every paired desktop does.
 *
 * Finding that out writes nothing, so what is stored stays as it is until something a person does is noted. That one is
 * written with these waits in it. Until then another start begins the wait again: it can't know that one was over.
 */
export function openHolds(o: { storage: { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<unknown> }; machines(): Promise<readonly string[]>; now?: () => number; key?: string }): KeptGuard {
  const now = o.now ?? Date.now, name = o.key ?? HOLDS_KEY;
  let is: Holds | null = null, writing: Promise<unknown> = Promise.resolve();
  const keep = (h: KeptHolds) => { const text = JSON.stringify(h); writing = writing.catch(() => {}).then(() => o.storage.setItem(name, text)); writing.catch(() => {}); };
  const ready = (async () => {
    let kept: KeptHolds = {}, lost = false;
    const wait = (ids: readonly string[]) => { lost = true; for (const id of ids) kept[id] = { pending: 0, since: now() + MAY_ARRIVE_MS, look: true, seen: [] }; };
    try {
      const got: unknown = JSON.parse(await o.storage.getItem(name) ?? "{}");
      if (typeof got !== "object" || got === null || Array.isArray(got)) throw new Error("unreadable");
      const all = Object.entries(got), bad = [...new Set(all.filter(([, h]) => !isHold(h)).map(([key]) => key.split("/")[0]!))];
      kept = Object.fromEntries(all.filter((x): x is [string, Hold] => isHold(x[1])));
      if (bad.length) { const known = await o.machines(); if (!bad.every((id) => known.includes(id))) throw new Error("unreadable"); wait(bad); }
    } catch { wait(await o.machines()); }
    is = createHolds({ now, kept, keep: (h) => { if (is || !lost) keep(h); } });
  })();
  ready.catch(() => {}); // nothing is known then, and everything stays held
  return {
    ready, saved: async () => { await writing; },
    start(at) { if (!is) throw new Error("too early"); is.start(at); },
    end(at) { is?.end(at); },
    blocked: (nodeId, chatId) => (is ? is.blocked(nodeId, chatId) : { state: "wait", until: null }),
    unread: () => !is,
    own: (nodeId, chatId) => !!is?.own(nodeId, chatId),
    arriving: (nodeId) => !is || is.arriving(nodeId),
    agreed: (nodeId, chatId, readAt) => !!is?.agreed(nodeId, chatId, readAt),
    made(nodeId, chatId) { is?.made(nodeId, chatId); },
    forget(nodeId) { if (is) is.forget(nodeId); else void ready.then(() => is?.forget(nodeId)); },
  };
}
