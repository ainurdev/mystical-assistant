/**
 * What has to outlast a screen: a write whose answer never came, and words not used yet.
 *
 * A write is noted in the phone's storage before it leaves, and struck out when its answer is
 * here. Whatever is still noted when the app starts got no answer, so its folder takes no write
 * until a person has looked. Nothing here sends anything, and nothing calls it to. When the note
 * can't be made, the write isn't sent; when the notes can't be read, none is.
 *
 * Drafts stay in memory only. Losing access to a desktop drops them, and forgetting it drops all.
 */
import type { Doing, Place } from "./client.ts";

/** Two of AsyncStorage's own. */
export interface GitStore { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> }
export const OPEN_KEY = "mystical.git.open";

/** A write that left. Enough to look for its trace, and no code. */
export interface OpenWrite {
  id: string; place: Place;
  /** "fetch" has no review: it changes no file and no branch, but all worktrees see what it brings. */
  do: Exclude<Doing["do"], "draft"> | "fetch";
  /** When it left, ms. */
  at: number;
  paths: string[];
  /** commit: its subject. */
  subject?: string;
  /** undo: the commit before it. */
  parent?: string;
  /** fetch: when the desktop had last asked the remote, as this phone saw it. */
  fetched?: number | null;
}
export interface Draft { message: string; title: string; body: string }

export interface GitMemory {
  /** Reads the notes, once. False: they can't be read, so nobody knows what is open. */
  ready(): Promise<boolean>;
  /** The write in this folder that got no answer. */
  open(place: Place): OpenWrite | null;
  /** Any write noted in this folder, one on its way too. */
  taken(place: Place): boolean;
  /** Notes it. False: it couldn't, or the folder is taken. Then don't send. */
  note(w: OpenWrite): Promise<boolean>;
  /** Its answer isn't coming. */
  lose(w: OpenWrite): void;
  /** Its answer came, or a person looked. */
  strike(w: OpenWrite): void;
  draft(place: Place): Draft;
  /** `since`: an `epoch` from before something slow. Nothing is written when access was lost after it. */
  write(place: Place, part: Partial<Draft>, since?: number): void;
  epoch(nodeId: string): number;
  /** This phone may not work there any more: its words go. The notes stay without theirs. */
  dropAccess(nodeId: string): void;
  /** That desktop was forgotten. */
  forget(nodeId: string): Promise<void>;
}

const NONE: Draft = { message: "", title: "", body: "" };
const at = (p: Place): string => `${p.nodeId}|${p.path}`, forDraft = (p: Place): string => `${at(p)}|${p.branch ?? ""}`;
const isOpen = (x: unknown): x is OpenWrite => {
  const w = x as Partial<OpenWrite> | null;
  return !!w && typeof w === "object" && typeof w.id === "string" && typeof w.do === "string" && Array.isArray(w.paths) && !!w.place && typeof w.place.nodeId === "string" && typeof w.place.path === "string";
};

/** One for the app, for all its desktops. Without a `store` nothing can be noted, so nothing is written. */
export function createGitMemory(store?: GitStore): GitMemory {
  const notes = new Map<string, { w: OpenWrite; lost: boolean }>(), drafts = new Map<string, Draft>(), epochs = new Map<string, number>();
  let reading: Promise<boolean> | null = null, saving: Promise<unknown> = Promise.resolve();
  const epoch = (id: string): number => epochs.get(id) ?? 0;

  /** One after another, or an older list could land last. */
  const save = (): Promise<boolean> => {
    const text = () => JSON.stringify([...notes.values()].map((n) => n.w));
    const done = saving.then(async () => { if (!store) return false; await store.setItem(OPEN_KEY, text()); return true; }).catch(() => false);
    saving = done;
    return done;
  };
  const ready = (): Promise<boolean> => (reading ??= (async () => {
    if (!store) return true;
    try {
      const kept: unknown = JSON.parse((await store.getItem(OPEN_KEY)) ?? "[]");
      if (!Array.isArray(kept) || !kept.every(isOpen)) return false;
      for (const w of kept) if (!notes.has(at(w.place))) notes.set(at(w.place), { w, lost: true });
      return true;
    } catch {
      return false;
    }
  })());
  const dropWords = (nodeId: string) => {
    epochs.set(nodeId, epoch(nodeId) + 1);
    for (const k of drafts.keys()) if (k.startsWith(`${nodeId}|`)) drafts.delete(k);
  };

  return {
    ready, epoch,
    open: (p) => { const n = notes.get(at(p)); return n?.lost ? n.w : null; },
    taken: (p) => notes.has(at(p)),
    async note(w) {
      const k = at(w.place);
      if (!(await ready()) || notes.has(k)) return false;
      const mine = { w, lost: false };
      notes.set(k, mine);
      if (await save() && notes.get(k) === mine) return true;
      if (notes.get(k) === mine) { notes.delete(k); void save(); }
      return false;
    },
    lose(w) { const n = notes.get(at(w.place)); if (n?.w.id === w.id) n.lost = true; },
    strike(w) { if (notes.get(at(w.place))?.w.id === w.id) { notes.delete(at(w.place)); void save(); } },
    draft: (p) => drafts.get(forDraft(p)) ?? NONE,
    write(p, part, since = epoch(p.nodeId)) {
      if (since !== epoch(p.nodeId)) return;
      const next = { ...(drafts.get(forDraft(p)) ?? NONE), ...part };
      if (next.message || next.title || next.body) drafts.set(forDraft(p), next); else drafts.delete(forDraft(p));
    },
    dropAccess(nodeId) {
      dropWords(nodeId);
      let any = false;
      for (const n of notes.values()) if (n.w.place.nodeId === nodeId && n.w.subject !== undefined) { const { subject: _, ...rest } = n.w; n.w = rest; any = true; }
      if (any) void save();
    },
    async forget(nodeId) {
      await ready();
      dropWords(nodeId);
      for (const [k, n] of notes) if (n.w.place.nodeId === nodeId) notes.delete(k);
      await save();
    },
  };
}
