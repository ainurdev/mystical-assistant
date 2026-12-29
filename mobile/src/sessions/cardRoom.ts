/* How a question's card spends its height. It stands over the chat it belongs to, so what it takes is taken from the
   message and the reply it is about: on a phone a card of two short choices once left 160 points for them.

   Nothing here hides or cuts anything. A width is guessed from the letters, on the wide side, and only decides what may
   stand beside what: a wrong guess wraps a line, or puts a choice on a row of its own. */

/** A letter's share of its size: between the text faces and the monospaced ones. */
const LETTER = 0.56;
const long = (words: string, size: number, scale: number) => words.length * size * scale * LETTER;

/** Whether the screen, less the keyboard, is short for the size its text has. There the message box and a card can't both have
 *  all they want: the notes in the box scroll, and so does a question's answer button. Larger text needs more than its share:
 *  a line holds fewer words, so the same notes are more lines of it. */
export const cramped = (height: number, scale: number): boolean => height / Math.max(1, scale) < (scale > 1.15 ? 600 : 400);

/** A short question with everything on it, in points: its head, two choices beside each other, the field and its button. */
const WHOLE = 246;
/** The message box less its notes: one line to write, the row of Stop, Queue and Send, and what is around them. */
const LINE = 46, BARE = LINE + 6 + 48 + 4 + 2, UNDER = 8;
/** All the notes in the box, with a prompt waiting and a place of usual length. */
const NOTES = 242;
export interface ShortRoom {
  /** What the card can have at least. */
  card: number;
  /** The most of the notes beside Stop, and of the field. Both scroll. */
  notes: number; line: number;
  under: number;
}
/**
 * At usual text size: who has what where a card, the box and its notes don't fit under each other. `column` is the chat as it was
 * laid out, with the keyboard down. The card has its height first, but the notes keep a finger's height, unless a keyboard leaves
 * too little for that: then they are away until it goes, and Stop, Queue and Send stay. Null where all fit,
 * and at larger text, which has `cramped`.
 */
export function shortRoom(column: number, keys: number, bottom: number, scale: number): ShortRoom | null {
  if (!column || scale > 1.15 || column >= WHOLE + BARE + UNDER + NOTES) return null;
  const under = keys ? 0 : UNDER, left = column - keys - bottom - BARE - under, notes = keys && left < 48 ? 0 : Math.max(48, left - WHOLE);
  return { card: Math.max(0, left - notes), notes, line: LINE, under };
}
/** Too low for the choices to scroll over a button that stands still: then the button scrolls with them. */
export const low = (card: number | undefined): boolean => card !== undefined && card < 72 + 62 + 96;

/** Whether the question may stand in the card's head, which doesn't scroll: at most two lines of a phone's width. */
export const fitsHead = (question: string, width: number, scale: number): boolean =>
  scale <= 1.3 && !question.includes("\n") && long(question, 16, scale) <= 1.8 * (Math.min(width, 420) - 100);

/** What a choice has beside its words: its paddings, its edges, the mark and the gap after it. */
const ROUND = 24 + 2 + 20 + 12;
/**
 * The least width each of these choices wants: its name on one line, its description on two. Rows are filled by it, so
 * two short ones share a row where there is room, and long ones, or any with a preview, have their own.
 */
export function choiceWidth(options: readonly { label: string; description?: string; preview?: string }[], scale: number): number | "100%" {
  if (options.some((o) => o.preview)) return "100%";
  return Math.ceil(ROUND + Math.max(...options.map((o) => Math.max(long(o.label, 15, scale), long(o.description ?? "", 13, scale) / 1.8))));
}
