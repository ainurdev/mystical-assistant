/**
 * The chats you starred on this phone.
 *
 * A desktop has no route for a star: each of its browser windows keeps its own (lib/prefs.ts
 * useSessionStars), so there is nothing to read or write there. These are this phone's alone, and
 * the screens say so. A star is kept by desktop and chat, stays while the chat is hidden, and goes
 * with the pairing. Projects and Butlers have pins of their own, elsewhere.
 */
export const STARS_KEY = "mystical.chatstars.1";
/** The two of the app's own key and value store that this needs. */
export interface StarStore { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> }
export interface StarRef { nodeId: string; chatId: string }

export interface ChatStars {
  has(at: StarRef): boolean;
  /** Changes when a star does: for useSyncExternalStore. */
  version(): number;
  subscribe(changed: () => void): () => void;
  /** Read once by itself; this only tells when. */
  ready: Promise<void>;
  /** False: this phone's storage didn't take it, and nothing changed. */
  set(at: StarRef, on: boolean): Promise<boolean>;
  /** With every unpairing; null for all. False: it couldn't be erased from storage, so ask again. */
  forget(nodeId: string | null): Promise<boolean>;
}

const keyOf = (r: StarRef): string => `${r.nodeId}/${r.chatId}`;

export function createStars(storage: StarStore): ChatStars {
  let stars = new Set<string>(), version = 0, line: Promise<unknown>;
  const listeners = new Set<() => void>();
  const show = (next: Set<string>) => { stars = next; version++; listeners.forEach((f) => f()); };
  let readable = true;
  const load = async () => {
    try {
      const v: unknown = JSON.parse((await storage.getItem(STARS_KEY)) ?? "[]");
      readable = true;
      show(new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []));
    } catch (e) {
      readable = e instanceof SyntaxError;       // unreadable words are worth nothing; a storage that failed may still hold stars
    }
  };
  const ready = load();
  line = ready;
  /** One change at a time, each on top of the last one that was kept. */
  const change = (make: (now: Set<string>) => Set<string>): Promise<boolean> => {
    const mine = line.then(async () => {
      if (!readable) await load();
      if (!readable) return false;
      const next = make(new Set(stars));
      try { await storage.setItem(STARS_KEY, JSON.stringify([...next])); } catch { return false; }
      show(next);
      return true;
    });
    line = mine;
    return mine;
  };
  return {
    has: (at) => stars.has(keyOf(at)), version: () => version, ready,
    subscribe(f) { listeners.add(f); return () => { listeners.delete(f); }; },
    set: (at, on) => change((s) => { if (on) s.add(keyOf(at)); else s.delete(keyOf(at)); return s; }),
    forget: (nodeId) => change((s) => new Set(nodeId === null ? [] : [...s].filter((k) => !k.startsWith(`${nodeId}/`)))),
  };
}
