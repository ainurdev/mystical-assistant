/**
 * A picture pasted into a chat, from the press until it is attached or stands in that chat's message (shared/gallery's
 * paste.ts has the desktop's side). No React and no clipboard of its own: `clipboard` is the phone's, given by parts.ts.
 *
 *  - The clipboard is read on a press, and at no other time.
 *  - Desktop and chat are fixed at the press. Whatever is open when an answer lands, the picture is that chat's: its
 *    address waits here until that chat's own message box is there and free, and is never put into another.
 *  - What the desktop didn't say is asked: "Attach it" or "Leave it out". Nothing is attached before that.
 *  - It never sends, and nothing is tried again without a press.
 *  - `forget`, with every pairing and every loss of access, drops all of it, also what is still on its way.
 * One at a time in each chat, in memory only.
 */
import { createPastes, sayMode, sayPaste, withLocal, type LocalPicture, type Pastes, type PasteWhy, type Picture, type Place } from "../../../shared/gallery/index.ts";
import type { NodeLink } from "../../../shared/node/index.ts";
import type { ChatSession } from "../../../shared/sessions/index.ts";
import { createStore, type Store } from "../controls/store.ts";
import type { Trays } from "../controls/tray.ts";

/** The phone's clipboard. `picture` is plain base64 behind `read`; null when it holds none. It may be asked for only on a press.
 *  It rejects with a `code` where the person can be told why: see TROUBLE. */
export interface PictureClipboard { picture(): Promise<Omit<LocalPicture, "id"> | null> }

export interface Pasting {
  id: string;
  /** Null until the clipboard was read. */
  picture: LocalPicture | null;
  step: "reading" | "choose" | "saving" | "landed" | "failed";
  /** What there is to know, in words. */
  say: string;
  again?: boolean; attach?: boolean;
}
type Live = Pasting & { at: Place; project: string; desktop: string; base64: string; markdown: string; redo: () => void };

export interface PasteDesk {
  /** The phone has a clipboard this app can read. */
  can: boolean;
  of(nodeId: string, chatId: string): Store<Pasting | null>;
  /** Whether one is on its way into that chat's message, so that nothing may be sent yet. */
  waits(nodeId: string, chatId: string): Store<boolean>;
  /** `project`: the chat's, since an address means nothing in another one. */
  /** `from`: what a Paste in that chat's message box held. Without it the clipboard is read. */
  start(at: Place, project: string, desktop: string, from?: PictureClipboard): Promise<void>;
  attach(at: Place): Promise<void>;
  again(at: Place): void;
  leave(at: Place): void;
  /** Puts what landed into that chat's own message, at `caret` or after what is selected. Where the caret goes then, or null: not now. */
  land(s: Pick<ChatSession, "nodeId" | "chatId" | "getSnapshot" | "setDraft">, caret: Caret | null): number | null;
  /** The list with this phone's own copies where it still has them. */
  local(at: Place, pictures: readonly Picture[]): readonly Picture[];
  forget(nodeId: string | null): void;
}
export interface Caret { start: number; end: number }

const TROUBLE = new Map<unknown, string>([
  ["kind", "Only PNG, JPEG, GIF and WebP pictures can be pasted. This one is of another kind, or damaged."],
  ["too_big", "The picture on the clipboard is over 10 MB, so it can't be sent."],
  ["changed", "Something else was copied while the picture was being read, so nothing was taken. Paste it again."],
  ["denied", "This phone didn't let the app read the picture on its clipboard."],
]);

/** Why nothing leaves meanwhile, or null. One that failed holds nothing: the person has read that. */
export const holdsSend = (p: Pasting | null): boolean => !!p && p.step !== "failed";
/** After these, attaching would only put off the same no. */
const NO_WAY: ReadonlySet<PasteWhy> = new Set<PasteWhy>(["refused", "removed", "forgotten", "wrong_machine", "not_paired", "address"]);

/** At the caret, apart from the words beside it. A caret from other words, or inside an emoji, is put right. */
export function putAt(text: string, caret: Caret | null, what: string): { text: string; caret: number } {
  const fit = (n: number) => { const i = Math.max(0, Math.min(text.length, n)); return /[\ud800-\udbff]/.test(text[i - 1] ?? "") && /[\udc00-\udfff]/.test(text[i] ?? "") ? i - 1 : i; };
  const from = fit(caret ? Math.min(caret.start, caret.end) : text.length), to = fit(caret ? Math.max(caret.start, caret.end) : text.length);
  const before = text.slice(0, from), after = text.slice(to), put = `${before && !/\s$/.test(before) ? " " : ""}${what}${after && !/^\s/.test(after) ? " " : ""}`;
  return { text: before + put + after, caret: from + put.length };
}

export function createPasteDesk({ link, trays, clipboard }: { link: Pick<NodeLink, "request">; trays: Trays; clipboard?: PictureClipboard }): PasteDesk {
  const pastes: Pastes = createPastes({ link }), all = new Map<string, { nodeId: string; store: Store<Pasting | null> & { set(p: Pasting | null): void }; live: Live | null }>();
  let made = 0;
  const at = ({ nodeId, chatId }: Place) => {
    const key = `${nodeId}\n${chatId}`;
    let x = all.get(key);
    if (!x) all.set(key, x = { nodeId, store: createStore<Pasting | null>(null), live: null });
    return x;
  };
  /** Another step of the very one that is there. False: it was left out or forgotten meanwhile. */
  function go(p: Live, step: Pasting["step"], say = "", more: Partial<Live> = {}): boolean {
    const x = at(p.at);
    if (x.live !== p) return false;
    Object.assign(p, { again: undefined, attach: undefined }, more, { step, say });
    x.store.set({ id: p.id, picture: p.picture, step, say, again: p.again, attach: p.attach });
    return true;
  }
  const end = (p: Live) => { const x = at(p.at); if (x.live === p) { x.live = null; x.store.set(null); } };

  async function ask(p: Live): Promise<void> {
    if (!go(p, "reading", `Asking ${p.desktop} how it sends pictures…`)) return;
    const said = await pastes.mode(p.at.nodeId);
    if (at(p.at).live !== p) return;
    if (said.mode === "inline") return save(p);
    if (said.mode !== null) return attach(p);
    if (!NO_WAY.has(said.why)) return void go(p, "choose", sayMode(said.why, p.desktop), { attach: true });
    p.redo = () => void ask(p);
    go(p, "failed", sayPaste(said.why, p.desktop).text, { again: sayPaste(said.why, p.desktop).again });
  }
  async function save(p: Live): Promise<void> {
    if (!go(p, "saving", `Saving it in the project on ${p.desktop}…`)) return;
    const got = await pastes.inline(p.at, p.picture!);
    if (got.ok) return void go(p, "landed", "Waits to go into this message.", { markdown: got.markdown });
    const { text, again, attach: may } = sayPaste(got.why, p.desktop);
    p.redo = () => void save(p);
    go(p, "failed", text, { again, attach: may });
  }
  async function attach(p: Live): Promise<void> {
    const { nodeId, chatId } = p.at;
    // add() drops a file without a word while the tray is busy.
    if (trays.of(nodeId, chatId).get().busy) return void go(p, "failed", "Other files are being read or sent. Attach it when that is over.", { attach: true });
    if (!go(p, "saving", "Attaching it…")) return;
    const { name, mime } = p.picture!, { base64 } = p;
    await trays.add(nodeId, chatId, [{ name, mime, size: null, uri: `data:${mime};base64,${base64}`, read: async () => base64 }]);
    end(p); // in the tray, or the tray says why not
  }

  return {
    can: !!clipboard,
    of: (nodeId, chatId) => at({ nodeId, chatId }).store,
    waits(nodeId, chatId) { const { store } = at({ nodeId, chatId }); return { get: () => holdsSend(store.get()), subscribe: store.subscribe }; },
    async start(place, project, desktop, from = clipboard) {
      const x = at(place);
      if (!from || (x.live && x.live.step !== "failed")) return;
      const p: Live = { id: `paste${++made}`, picture: null, step: "reading", say: "", at: { ...place }, project, desktop, base64: "", markdown: "", redo: () => {} };
      x.live = p;
      go(p, "reading", "Reading this phone's clipboard…");
      let got: Omit<LocalPicture, "id"> | null = null, broken = "";
      // Only its code is looked at: the system's own words can hold a path.
      try { got = await from.picture(); } catch (e) { broken = TROUBLE.get((e as { code?: unknown } | null)?.code) ?? "This phone couldn't read its clipboard."; }
      if (x.live !== p) return;
      const base64 = got?.read()?.replace(/\s+/g, "") ?? "";
      if (!got || !base64) return void go(p, "failed", broken || "There is no picture on this phone's clipboard.");
      p.base64 = base64;
      p.picture = { id: p.id, name: got.name, mime: got.mime, read: () => (x.live === p ? base64 : null) };
      await ask(p);
    },
    async attach(place) { const p = at(place).live; if (p?.attach && (p.step === "choose" || p.step === "failed")) await attach(p); },
    again(place) { const p = at(place).live; if (p?.step === "failed" && p.again) p.redo(); },
    leave(place) { const p = at(place).live; if (p) end(p); },
    land(s, caret) {
      const p = at(s).live, now = s.getSnapshot();
      if (p?.step !== "landed") return null;
      // Words in doubt keep their warning: adding to them would make them look like new ones.
      if (now.access !== "drive" || now.received || now.busy !== null || now.held || now.draft.unsure || now.project === null) return null;
      if (now.project !== p.project) { go(p, "failed", "This chat moved to another project, where the picture isn't. It wasn't put into the message.", { attach: true }); return null; }
      // After a selection and never over it: it may have been made while the picture was on its way.
      const put = putAt(now.draft.text, caret && { start: Math.max(caret.start, caret.end), end: Math.max(caret.start, caret.end) }, p.markdown);
      s.setDraft(put.text);
      if (s.getSnapshot().draft.text !== put.text) return null;
      end(p);
      return put.caret;
    },
    local: (place, pictures) => {
      const own = withLocal(pictures, (address) => pastes.find(place, address));
      return own.some((p, i) => p !== pictures[i]) ? own : pictures;
    },
    forget(nodeId) {
      pastes.forget(nodeId);
      for (const x of all.values()) if (x.live && (nodeId === null || x.nodeId === nodeId)) { x.live = null; x.store.set(null); }
    },
  };
}
