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
