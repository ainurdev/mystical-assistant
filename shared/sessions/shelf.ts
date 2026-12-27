/**
 * What the phone itself keeps of a desktop's chats: unsent text, and the ids of the chats
 * it made there with each one's last turn. Nothing else is written down. A transcript is
 * read again, and a choice on a card is never kept, so a restored phone can't answer.
 *
 * The own-chat list is needed because a desktop refuses the chat list and all history to a
 * device at "run", even for the chats that device made. It is only a memory of ids: the
 * desktop still decides on every request, and an entry it contradicts is dropped.
 *
 * One stored value per pairing, named by this phone's id and the desktop's. So nothing
 * from one desktop, or from an earlier identity of this phone, can turn up under another,
 * and forgetting a desktop is one removal. After erase() a late write is ignored.
 */

/** Storage the app gives. The names are AsyncStorage's and expo-sqlite/kv-store's, so either fits as it is. */
export interface KeyValue {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  getAllKeys(): Promise<readonly string[]>;
}

/** A write that left and whose answer never came: what is needed to look for it. */
export interface Unsure {
  /** Epoch milliseconds. */
  at: number;
  /** The chat's turns before it was sent, so a new one stands out. */
  known: string[];
  /** It went with its key (C4). Absent when the app died before it knew. */
  keyed?: boolean;
  /** It was added to this running turn, which held `had` messages with the same words. */
  steer?: { turn: string; had: number };
  /** It was held to one place. A turn with its words is then no proof: anyone can have written them, and a turn is there before its machine has said yes. */
  held?: true;
  /** With `held`: that turn, once known. */
  job?: string;
  /** It went to the desktop's queue, where this engine can't look. With `held` its row may start on its own at any time, so these words never go again from here. */
  queue?: true;
}
export interface Draft {
  text: string;
  /** One key per wording: it stays while the text is unchanged (SendInput.key). */
  key: string;
  /** "May not have been sent." */
  unsure?: Unsure;
}
export interface OwnChat {
  id: string;
  project: string;
  title: string | null;
  /** The newest turn this phone knows, and what it was asked. */
  turn: string | null;
  prompt: string;
  /** Epoch seconds. */
  updated: number;
  /** Its permission mode when the desktop last said it. */
  mode?: string | null;
}
interface Kept { v: 1; own: OwnChat[]; drafts: Record<string, Draft> }

const ROOT = "mystical.sessions.1";
const MOST_CHATS = 300;
const shelfKey = (deviceId: string, nodeId: string): string => `${ROOT}/${deviceId}/${nodeId}`;

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isDraft = (x: unknown): x is Draft => isObject(x) && typeof x.text === "string" && typeof x.key === "string"
  && (x.unsure === undefined || (isObject(x.unsure) && Array.isArray(x.unsure.known)));
const isOwn = (x: unknown): x is OwnChat => isObject(x) && typeof x.id === "string" && typeof x.project === "string"
  && (x.turn === null || typeof x.turn === "string") && typeof x.prompt === "string" && typeof x.updated === "number";

function read(raw: string | null): Kept {
  const none: Kept = { v: 1, own: [], drafts: {} };
  if (!raw) return none;
  try {
    const x: unknown = JSON.parse(raw);
    if (!isObject(x) || x.v !== 1) return none;
    return {
      v: 1, own: Array.isArray(x.own) ? x.own.filter(isOwn) : [],
      drafts: isObject(x.drafts) ? Object.fromEntries(Object.entries(x.drafts).filter((e): e is [string, Draft] => isDraft(e[1]))) : {},
    };
  } catch {
    return none;
  }
}

export interface Shelf {
  own(chatId: string): OwnChat | null;
  ownChats(): OwnChat[];
  putOwn(chat: OwnChat): void;
  dropOwn(chatId: string): void;
  draft(chatId: string): Draft | null;
  /** Null, or an empty text, removes it. */
  putDraft(chatId: string, draft: Draft | null): void;
  /** Resolves when everything put so far is stored. Rejects when it couldn't be. */
  flush(): Promise<void>;
  erase(): Promise<void>;
}

export async function openShelf(storage: KeyValue, deviceId: string, nodeId: string): Promise<Shelf> {
  const key = shelfKey(deviceId, nodeId);
  const kept = read(await storage.getItem(key));
  let gone = false, dirty = false;
  let writing: Promise<void> = Promise.resolve();
  // Writes go one after another, and one that waits takes whatever is newest when its turn comes.
  const save = (): Promise<void> => {
    dirty = true;
    writing = writing.catch(() => {}).then(async () => {
      if (gone || !dirty) return;
      dirty = false;
      try {
        await storage.setItem(key, JSON.stringify(kept));
      } catch (e) {
        dirty = true;
        throw e;
      }
    });
    writing.catch(() => {}); // flush() reports it
    return writing;
  };
  return {
    own: (id) => kept.own.find((c) => c.id === id) ?? null,
    ownChats: () => [...kept.own],
    putOwn(chat) {
      const had = kept.own.find((c) => c.id === chat.id);
      if (had && JSON.stringify(had) === JSON.stringify(chat)) return;
      kept.own = [chat, ...kept.own.filter((c) => c.id !== chat.id)].sort((a, b) => b.updated - a.updated).slice(0, MOST_CHATS);
      void save();
    },
    dropOwn(id) {
      if (!kept.own.some((c) => c.id === id)) return;
      kept.own = kept.own.filter((c) => c.id !== id);
      void save();
    },
    draft: (id) => kept.drafts[id] ?? null,
    putDraft(id, draft) {
      if (draft && (draft.text || draft.unsure)) kept.drafts[id] = draft;
      else if (kept.drafts[id]) delete kept.drafts[id];
      else return;
      void save();
    },
    flush: () => (dirty ? save() : writing),
    async erase() {
      gone = true;
      kept.own = [];
      kept.drafts = {};
      await writing.catch(() => {});
      await storage.removeItem(key);
    },
  };
}

/** Removes what is stored for desktops no longer paired, and for an identity this phone no longer has. */
export async function pruneShelves(storage: KeyValue, deviceId: string, paired: readonly string[]): Promise<void> {
  const keep = new Set(paired.map((id) => shelfKey(deviceId, id)));
  for (const key of await storage.getAllKeys()) if (key.startsWith(`${ROOT}/`) && !keep.has(key)) await storage.removeItem(key);
}
