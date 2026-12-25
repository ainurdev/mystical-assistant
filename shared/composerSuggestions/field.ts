/**
 * The composer's field as the list sees it: its text and caret, told by the field's own events.
 *
 * It stands outside React's state on purpose. A caret that moves would otherwise draw the whole
 * composer once more for every letter; so only the list listens.
 */
import type { Box } from "./spot.ts";

export interface FieldBox {
  /** In onChangeText, before the draft is set. */
  typed(text: string): void;
  /** The field's onSelectionChange. */
  moved(e: { nativeEvent: { selection: { start: number; end: number } } }): void;
  /** A suggestion went in: this is the text and the caret now, before the field says so. */
  put(text: string, caret: number): void;
  /** The draft as it was drawn: by typing, or set elsewhere, such as emptied by a send. */
  drawn(text: string): void;
  get(): Box | null;
  subscribe(changed: () => void): () => void;
}

export function createBox(): FieldBox {
  /** `ahead`: typed, and not drawn yet. */
  let now: Box | null = null, ahead: string | null = null, shown = "";
  const heard = new Set<() => void>();
  const set = (next: Box | null) => { now = next; for (const h of [...heard]) h(); };
  return {
    typed(text) {
      // Both systems say the text first and the caret right after it. Until then it is worked out from what
      // stands behind it, and unknown when that changed too: an undo, a dictation, a correction further on.
      const tail = now && now.start === now.end ? now.text.slice(now.end) : null, caret = tail !== null && text.endsWith(tail) ? text.length - tail.length : -1;
      ahead = text;
      set(caret < 0 ? null : { text, start: caret, end: caret });
    },
    moved(e) {
      const { start, end } = e.nativeEvent.selection, text = ahead ?? shown;
      if (now?.text === text && now.start === start && now.end === end) return;
      set(end > text.length ? null : { text, start, end });
    },
    put(text, caret) { ahead = text; set({ text, start: caret, end: caret }); },
    drawn(text) { shown = text; if (ahead === text) ahead = null; },
    get: () => now,
    subscribe(changed) { heard.add(changed); return () => { heard.delete(changed); }; },
  };
}
