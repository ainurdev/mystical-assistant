/** Where a searched-for text stands in a drawn message (lib/findmark does the DOM half).
 *
 *  The search reads what was stored, markdown and all; the chat draws it formatted, so one
 *  match can run over several text nodes (bold, inline code, a highlighted token) and the
 *  words may not stand there as typed. Two passes: as typed, not over a block's edge, case
 *  and runs of whitespace aside; then, with nothing found, the markdown signs dropped from
 *  both sides, so "the `foo` flag" finds a drawn foo.
 *
 *  Pure, for its check. */

/** Between two blocks, in `parts`: no word runs over it. */
export const EDGE = "\u0000";
const SIGNS = /[*_~`#>|\\]/;

/** A match, as [part, offset] of its first character and past its last. */
export type Span = { from: [number, number]; to: [number, number] };

type Norm = { text: string; at: [number, number][] };

/** Lower-cased a character at a time, so every one keeps its place: "İ".toLowerCase() is two long. */
function norm(parts: readonly string[], loose: boolean): Norm {
  let text = "";
  const at: [number, number][] = [];
  parts.forEach((p, i) => {
    for (let j = 0; j < p.length; j++) {
      let c = p[j];
      if (loose && SIGNS.test(c)) continue;
      if (/\s/.test(c) || (loose && c === EDGE)) c = " ";
      if (c === " " && (text.endsWith(" ") || !text)) continue;
      const low = c.toLowerCase();
      text += low.length === 1 ? low : c;
      at.push([i, j]);
    }
  });
  return { text, at };
}

function pass(parts: readonly string[], q: string, loose: boolean, max: number): Span[] {
  const needle = norm([q], loose).text.trim();
  if (!needle) return [];
  const { text, at } = norm(parts, loose);
  const out: Span[] = [];
  for (let i = text.indexOf(needle); i >= 0 && out.length < max; i = text.indexOf(needle, i + needle.length)) {
    const end = at[i + needle.length - 1];
    out.push({ from: at[i], to: [end[0], end[1] + 1] });
  }
  return out;
}

export function findSpans(parts: readonly string[], q: string, max = 500): Span[] {
  const exact = pass(parts, q, false, max);
  return exact.length ? exact : pass(parts, q, true, max);
}
