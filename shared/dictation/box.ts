/* Spoken words in a message box that is a plain text, as the phone's is. The dashboard's editor
   carries ranges along by itself; here they are carried by what changed between two texts. The rules
   are those of its lib/cmdictation.ts, which says why:

   - each stretch goes at the end of the text, and nothing that was there is ever touched;
   - a partial is replaced as it grows, unless you edited it: then those words are yours, and only
     later ones are added behind them;
   - Cancel takes out this recording's settled words that nobody edited, and nothing else;
   - the edited version of a recording (clean-up) takes the place of the same, and can go back.

   Undo is the keyboard's own there. A phone has none to speak of, so there is no step to keep. */

import { spaced } from "./spacing.ts";

interface Range { from: number; to: number }
/** a..b became `len` characters. */
interface Change { a: number; b: number; len: number }
interface Stretch extends Range { i: number; whole: boolean }
interface Speaking extends Range {
  /** Words of this stretch that you edited and so own: later versions of it start after them. */
  skip: number;
  /** Words the partial on show stands for, `skip` included. */
  shown: number;
  /** The settled stretches nobody has edited. */
  heard: Stretch[];
  /** Stretches with words so far. */
  n: number;
}

/** The one change between two texts, as small as it can be. */
function between(was: string, is: string): Change {
  const most = Math.min(was.length, is.length);
  let head = 0, tail = 0;
  while (head < most && was[head] === is[head]) head++;
  while (tail < most - head && was[was.length - 1 - tail] === is[is.length - 1 - tail]) tail++;
  return { a: head, b: was.length - tail, len: is.length - tail - head };
}
/** Where `at` is after it. `side` 1 stays behind what was put exactly there, -1 before it. */
function carried(c: Change, at: number, side: 1 | -1): number {
  if (at < c.a || (at === c.a && (side < 0 || c.a < c.b))) return at;
  if (at >= c.b) return at + c.len - (c.b - c.a);
  return side < 0 ? c.a : c.a + c.len;
}
const inside = (c: Change, r: Range): boolean => (c.a === c.b ? c.a > r.from && c.a < r.to : c.a < r.to && c.b > r.from);
function carry<T extends Range>(c: Change, r: T): T {
  // Waiting for words, it stays behind what you type there; with words, what you type stays outside.
  const from = carried(c, r.from, 1);
  return { ...r, from, to: r.from === r.to ? from : Math.max(from, carried(c, r.to, -1)) };
}
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean);

export class SpokenBox {
  text: string;
  private d: Speaking | null = null;
  /** The stretches that read as edited now, each with its words as they were said. */
  private swaps: (Range & { was: string })[] = [];
  constructor(text = "") { this.text = text; }

  /** Where the words still being said stand, to draw them as provisional. */
  get partialAt(): Range | null { return this.d && this.d.from < this.d.to ? { from: this.d.from, to: this.d.to } : null; }

  /** The text is this now, by you or by anything else but a voice. */
  typed(text: string): void {
    if (text === this.text) return;
    const c = between(this.text, text), d = this.d;
    this.text = text;
    this.swaps = this.swaps.filter((r) => !inside(c, r)).map((r) => carry(c, r));
    if (!d) return;
    d.heard = d.heard.filter((r) => !inside(c, r)).map((r) => carry(c, r));
    if (d.from < d.to && inside(c, d)) { d.from = d.to = carried(c, d.to, 1); d.skip = d.shown; } else Object.assign(d, carry(c, { from: d.from, to: d.to }));
  }

  begin(): void {
    const at = this.text.length;
    this.d = { from: at, to: at, skip: 0, shown: 0, heard: [], n: 0 };
    this.swaps = [];
  }

  /** Put `full`, less the words you own, where the stretch is. */
  private put(full: string): { from: number; to: number; said: number } {
    const d = this.d!, all = words(full), t = this.text;
    const insert = spaced(d.skip ? all.slice(d.skip).join(" ") : full.trim(), t.slice(Math.max(0, d.from - 1), d.from), t.slice(d.to, d.to + 1));
    const c: Change = { a: d.from, b: d.to, len: insert.length };
    this.text = t.slice(0, d.from) + insert + t.slice(d.to);
    const move = <T extends Range>(r: T): T => (r.from >= c.b ? { ...r, from: r.from + c.len - (c.b - c.a), to: r.to + c.len - (c.b - c.a) } : r);
    d.heard = d.heard.map(move);
    return { from: d.from, to: d.from + insert.length, said: Math.max(d.skip, all.length) };
  }
  /** A stretch with no words yet starts at the end, wherever that is by now. */
  private place(): void { const d = this.d!; if (d.from === d.to && !d.skip) d.from = d.to = this.text.length; }

  partial(text: string): void {
    if (!this.d) return;
    this.place();
    const at = this.put(text);
    this.d.to = at.to;
    this.d.shown = at.said;
  }

  settle(text: string): void {
    const d = this.d;
    if (!d) return;
    this.place();      // one that is on show settles where it is
    const at = this.put(text);
    if (at.from < at.to) d.heard.push({ from: at.from, to: at.to, i: d.n, whole: !d.skip });
    d.from = d.to = at.to;
    d.skip = d.shown = 0;
    if (text.trim()) d.n++;
  }

  /** Over: what is on show stays, as ordinary text. */
  end(): void { this.d = null; }

  /** This recording's words go, except the ones you edited. */
  cancel(): void {
    const d = this.d;
    if (!d) return;
    if (d.from < d.to) this.partial("");
    for (const r of [...d.heard].sort((x, y) => y.from - x.from)) this.text = this.text.slice(0, r.from) + this.text.slice(r.to);
    this.d = null;
  }

  private swap(at: (Range & { text: string })[]): (Range & { was: string })[] {
    const now: (Range & { was: string })[] = [], was = this.text;
    let out = "", done = 0;
    for (const r of [...at].sort((x, y) => x.from - y.from)) {
      out += was.slice(done, r.from);
      const from = out.length;
      out += spaced(r.text.trim(), was.slice(Math.max(0, r.from - 1), r.from), was.slice(r.to, r.to + 1));
      now.push({ from, to: out.length, was: was.slice(r.from, r.to) });
      done = r.to;
    }
    this.text = out + was.slice(done);
    return now;
  }

  /** Over, with the edited version of each stretch (null keeps its words). "yours": you had changed every stretch there was a new version of. */
  clean(edited: (string | null)[]): "changed" | "same" | "yours" {
    const d = this.d;
    if (!d) return "same";
    this.d = null;
    const free = d.heard.filter((r) => r.whole && edited[r.i]);
    const at = free.map((r) => ({ from: r.from, to: r.to, text: edited[r.i]! })).filter((r) => this.text.slice(r.from, r.to).trim() !== r.text.trim());
    if (at.length) this.swaps = this.swap(at);
    return at.length ? "changed" : !free.length && edited.some(Boolean) ? "yours" : "same";
  }

  /** The words as they were said, back in place of the edited ones you haven't touched since. */
  original(): boolean {
    if (!this.swaps.length) return false;
    this.swap(this.swaps.map((r) => ({ from: r.from, to: r.to, text: r.was })));
    this.swaps = [];
    return true;
  }
}
