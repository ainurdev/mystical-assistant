/* Spoken words in the message box (lib/voicerec hears them, components/Voice drives).

   The words arrive twice: a partial, replaced as it grows, then the settled text of that stretch.
   Each stretch starts at the end of the text, behind what you typed or said before; nothing that
   was there is ever touched. The partial really is in the text, drawn as provisional, so what is on
   show is what a draft keeps if the page dies. Its place is a range carried along with every edit,
   so you can go on typing anywhere:

   - edit inside the partial and those words are yours. The rest of that stretch only adds the
     words that came after them.
   - type right behind it and what you typed stays behind it; the next stretch goes after that.

   Partials are kept out of undo; a settled stretch is one step of it. `heard` holds the settled
   stretches nobody has edited: those, and only those, are what Cancel takes back out. */

import { StateEffect, StateField, Transaction, type ChangeDesc, type EditorState, type TransactionSpec } from "@codemirror/state";
import { isolateHistory } from "@codemirror/commands";
import { Decoration, EditorView } from "@codemirror/view";
import { spaced } from "./spokenspace.ts";

type Range = { from: number; to: number };
export interface Dictation extends Range {
  /** Words of this stretch that you edited and so own: later versions of it start after them. */
  skip: number;
  /** Words the partial on show stands for, `skip` included. */
  shown: number;
  heard: Range[];
}


const set = StateEffect.define<Dictation | null>();

const inside = (ch: ChangeDesc, r: Range): boolean => {
  let hit = false;
  ch.iterChangedRanges((a, b) => { if (a === b ? a > r.from && a < r.to : a < r.to && b > r.from) hit = true; });
  return hit;
};
const carry = (ch: ChangeDesc, r: Range): Range => {
  // Waiting for words, it stays behind what you type there; with words, what you type stays outside.
  const from = ch.mapPos(r.from, 1);
  return { from, to: r.from === r.to ? from : Math.max(from, ch.mapPos(r.to, -1)) };
};

export const dictation = StateField.define<Dictation | null>({
  create: () => null,
  update(d, tr) {
    for (const e of tr.effects) if (e.is(set)) return e.value;
    if (!d || !tr.docChanged) return d;
    const heard = d.heard.filter((r) => !inside(tr.changes, r)).map((r) => carry(tr.changes, r));
    if (d.from < d.to && inside(tr.changes, d)) {
      const at = tr.changes.mapPos(d.to, 1);
      return { from: at, to: at, skip: d.shown, shown: d.shown, heard };
    }
    return { ...d, ...carry(tr.changes, d), heard };
  },
  provide: (f) => EditorView.decorations.from(f, (d) => (d && d.from < d.to
    ? Decoration.set(Decoration.mark({ class: "cm-heard" }).range(d.from, d.to)) : Decoration.none)),
});

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean);

/** A stretch with no words yet starts at the end, wherever that is by now. */
const placed = (state: EditorState, d: Dictation): Dictation =>
  (d.from === d.to && !d.skip ? { ...d, from: state.doc.length, to: state.doc.length } : d);

function put(state: EditorState, d: Dictation, full: string): { insert: string; n: number } {
  const all = words(full);
  const text = d.skip ? all.slice(d.skip).join(" ") : full.trim();
  const doc = state.doc;
  return { insert: spaced(text, doc.sliceString(Math.max(0, d.from - 1), d.from), doc.sliceString(d.to, d.to + 1)), n: Math.max(d.skip, all.length) };
}
/** The caret goes along with the words when it stood behind them, and stays yours otherwise. */
const caret = (state: EditorState, d: Range, len: number) => {
  const s = state.selection.main;
  return s.empty && s.head === d.to ? { selection: { anchor: d.from + len }, scrollIntoView: true } : {};
};

/** The words will go at the end, and the caret with them. */
export function begin(state: EditorState): TransactionSpec {
  const at = state.doc.length;
  return { selection: { anchor: at }, scrollIntoView: true, effects: set.of({ from: at, to: at, skip: 0, shown: 0, heard: [] }) };
}

/** The current stretch reads like this so far. */
export function partial(state: EditorState, text: string): TransactionSpec | null {
  const at = state.field(dictation);
  if (!at) return null;
  const d = placed(state, at);
  const { insert, n } = put(state, d, text);
  return {
    changes: { from: d.from, to: d.to, insert }, ...caret(state, d, insert.length),
    effects: set.of({ ...d, to: d.from + insert.length, shown: n, heard: moved(state, d, insert) }),
    annotations: [Transaction.addToHistory.of(false)],
  };
}
const moved = (state: EditorState, d: Dictation, insert: string): Range[] => {
  const ch = state.changes({ from: d.from, to: d.to, insert });
  return d.heard.map((r) => ({ from: ch.mapPos(r.from, r.from >= d.to ? 1 : -1), to: ch.mapPos(r.to, r.from >= d.to ? 1 : -1) }));
};

/** The stretch is settled as `text`. Run after partial("") so that undo never brings a partial back. */
function settled(state: EditorState, d: Dictation, insert: string): TransactionSpec {
  const to = d.from + insert.length;
  return {
    changes: { from: d.from, insert }, ...caret(state, d, insert.length),
    effects: set.of({ from: to, to, skip: 0, shown: 0, heard: [...moved(state, d, insert), ...(insert ? [{ from: d.from, to }] : [])] }),
    annotations: [isolateHistory.of("full")],
  };
}

type Dispatch = { readonly state: EditorState; dispatch(...specs: TransactionSpec[]): void };

export function settle(v: Dispatch, text: string): void {
  const d = v.state.field(dictation);
  if (!d) return;
  const clear = partial(v.state, "");
  if (clear && d.from < d.to) v.dispatch(clear);
  // Settled where it was on show; one that never showed goes at the end.
  const here = { ...v.state.field(dictation)!, skip: d.skip };
  const now = d.from < d.to ? here : placed(v.state, here);
  v.dispatch(settled(v.state, now, put(v.state, now, text).insert));
}

/** Over: what is on show stays, as ordinary text. */
export const end = (): TransactionSpec => ({ effects: set.of(null) });

/** Cancelled: this recording's words go, except the ones you edited; the rest of the draft stays. */
export function cancel(v: Dispatch): void {
  const d = v.state.field(dictation);
  if (!d) return;
  if (d.from < d.to) v.dispatch(partial(v.state, "")!);
  const gone = v.state.field(dictation)!.heard;
  v.dispatch({ changes: gone.map((r) => ({ from: r.from, to: r.to })), effects: set.of(null), annotations: [isolateHistory.of("full")] });
}
