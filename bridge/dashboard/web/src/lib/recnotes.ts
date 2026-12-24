// What you are typing in a recommendation's note (components/RecsCard; the note itself is saved by
// bridge/butler_recs.py). A draft lives here and in localStorage, not in the card: the transcript unmounts
// rows you scroll past, and a reload must not lose it either. It ends when it is saved or cancelled.
//
// A save names the revision it was typed over. When the note moved on meanwhile (your phone, another tab)
// `clash` is true and you pick one; nothing is overwritten and nothing typed is dropped.
//
// Each draft is its own localStorage item, so two tabs never write over each other's other drafts.
// The dashboard's and the Mini App's copies are the same file.
import type { Rec, RecCards } from "./recs.ts";

export const NOTE_MAX = 5000;
/** `from` and `rev`: the saved note it was opened on. `sent`: a save whose answer hasn't come. */
export interface NoteDraft { text: string; from: string; rev: number; sent?: string }
type Noted = Pick<Rec, "id" | "title" | "note" | "note_rev">;

const PRE = "hud-rec-note:";
const kept = new Map<string, NoteDraft | null>();
const subs = new Set<() => void>();
const store = (): Storage | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };

export const noteKey = (session: string, id: string): string => `${session}:${id}`;
export function draftOf(key: string): NoteDraft | null {
  if (!kept.has(key)) {
    let d: NoteDraft | null = null;
    try {
      const x = JSON.parse(store()?.getItem(PRE + key) ?? "null") as NoteDraft | null;
      if (x && typeof x.text === "string" && typeof x.from === "string" && typeof x.rev === "number") d = x;
    } catch { /* not ours, or no storage: no draft */ }
    kept.set(key, d);
  }
  return kept.get(key) ?? null;
}
export function setDraft(key: string, d: NoteDraft | null): void {
  kept.set(key, d);
  try {
    if (d) store()?.setItem(PRE + key, JSON.stringify(d));
    else store()?.removeItem(PRE + key);
  } catch { /* full or blocked: it stays in memory */ }
  for (const f of subs) f();
}
export const onDrafts = (f: () => void): (() => void) => { subs.add(f); return () => { subs.delete(f); }; };

/** The note as the bridge keeps it. */
export const tidyNote = (t: string): string => t.replace(/\r\n?/g, "\n").replace(/\0/g, "").trim();
/** A bridge, or a paired machine, from before notes sends none: the card then offers none. */
export const takesNotes = (r: Partial<Noted>): boolean => typeof r.note === "string" && typeof r.note_rev === "number";
export const openDraft = (r: Noted): NoteDraft => ({ text: r.note, from: r.note, rev: r.note_rev });

/** The draft against the row as last read: one you haven't changed follows a newer note, and one whose
 *  save went through without its answer reaching us carries on from there. */
export function current(d: NoteDraft, r: Noted): NoteDraft {
  if (r.note_rev <= d.rev) return d;
  if (d.sent !== undefined && r.note === d.sent) return { text: d.text, from: r.note, rev: r.note_rev };
  return tidyNote(d.text) === d.from ? openDraft(r) : d;
}
export const changed = (d: NoteDraft, r: Noted): boolean => tidyNote(current(d, r).text) !== r.note;
/** Both you here and someone elsewhere changed it. */
export const clash = (d: NoteDraft, r: Noted): boolean => changed(d, r) && current(d, r).rev < r.note_rev;

/** Save what is typed for `rows`, one by one. `post` saves one and shows the answer on the card, so a draft
 *  ends only once its note is in view. Throws at the first that can't be saved, with its draft kept, so a
 *  Start that waits for this never leaves a note behind. */
export async function saveNotes(session: string, rows: readonly Rec[], post: (id: string, text: string, rev: number) => Promise<RecCards>): Promise<void> {
  for (const r of rows) {
    const key = noteKey(session, r.id);
    const was = draftOf(key);
    if (!was || !takesNotes(r)) continue;
    if (!changed(was, r)) { setDraft(key, null); continue; }
    const d = current(was, r), text = tidyNote(d.text);
    if (clash(was, r)) throw new Error(`The note on “${r.title}” was changed somewhere else too. Pick which one to keep first.`);
    if (text.length > NOTE_MAX) throw new Error(`The note on “${r.title}” is ${(text.length - NOTE_MAX).toLocaleString("en")} characters too long.`);
    setDraft(key, { ...d, sent: text });
    const got = await post(r.id, text, d.rev);
    const now = draftOf(key), saved = got.cards.flatMap((c) => c.rows).find((x) => x.id === r.id);
    // Typed on while it was saving: that is a new draft over what was just saved.
    if (now) setDraft(key, tidyNote(now.text) === text ? null : { text: now.text, from: text, rev: saved?.note_rev ?? d.rev + 1 });
  }
}
