import { pageOf, textOf, wordsOf, type Span } from "../projectDocs/read.ts";

/** The first line with words in it, without Markdown's marks. The start of the text is enough. */
export function firstWords(text: string): string {
  for (const b of pageOf(text.slice(0, 2000)).blocks) {
    // A paragraph keeps its lines, and one of them is enough.
    const words = wordsOf("spans" in b ? { ...b, spans: upToLine(b.spans) } : b.k === "code" ? { ...b, text: b.text.trim().split("\n")[0]! } : b);
    if (words) return words;
  }
  return "";
}
function upToLine(spans: readonly Span[]): Span[] {
  const out: Span[] = [];
  for (const s of spans) { const at = s.text.indexOf("\n"); if (at < 0) out.push(s); else { out.push({ ...s, text: s.text.slice(0, at) }); if (textOf(out).trim()) break; } }
  return out;
}
