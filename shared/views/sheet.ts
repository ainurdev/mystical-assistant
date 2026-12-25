/** Any view as rows and columns: what its sheet shows, in which order, and what it adds up to. */
import { chartSheet, flatten, matches, sumOf, type Col, type DataEv, type Row } from "./gen/dataview.ts";
import { cellText, numeric } from "./words.ts";

export interface Sheet { columns: Col[]; rows: Row[]; totals: Record<string, number> }
export interface Sort { key: string; dir: 1 | -1 }
export interface Ask { sort: Sort | null; q: string }
export interface Shown extends Sheet { of: number; ask: Ask }

/** Boards, figures, diagrams and code as rows, the way the desktop exports them. */
export const sheetOf = (ev: DataEv): Sheet => (ev.view === "chart" ? chartSheet(ev) : flatten(ev));

let collator: Intl.Collator | undefined;
/** `sorted` of the desktop with one collator for the whole sort, which matters at 5,000 rows. Blanks stay last either way. */
export function order(rows: Row[], { key, dir }: Sort): Row[] {
  const text = (collator ??= new Intl.Collator(undefined, { numeric: true, sensitivity: "base" })), blank = (v: unknown) => v === null || v === undefined || v === "";
  return [...rows].sort((a, b) => {
    const x = a[key], y = b[key];
    if (blank(x) || blank(y)) return blank(x) && blank(y) ? 0 : blank(x) ? 1 : -1;
    return (typeof x === "number" && typeof y === "number" ? x - y : text.compare(String(x), String(y))) * dir;
  });
}
/** Ascending, descending, then back to how the agent had it. */
export const turn = (now: Sort | null, key: string): Sort | null => (now?.key !== key ? { key, dir: 1 } : now.dir === 1 ? { key, dir: -1 } : null);

/** Searched rows get their own sum; all of them keep the desktop's. */
export function show(s: Sheet, ask: Ask): Shown {
  const q = ask.q.trim(), kept = q ? s.rows.filter((r) => matches(r, s.columns, q)) : s.rows;
  return { columns: s.columns, rows: ask.sort ? order(kept, ask.sort) : kept, totals: q ? sumOf(kept, s.columns, s.totals) : s.totals, of: s.rows.length, ask };
}
export const totalOf = (s: Sheet, c: Col): string | null => (Object.hasOwn(s.totals, c.key) ? cellText(s.totals[c.key], c) : null);

/** How wide each column is, from its longest text in the first 200 rows. `letter` is the width of one character. */
export function widths(s: Shown, letter: number, most: number): number[] {
  return s.columns.map((c) => {
    const text = Math.max(c.label.length + 2, (totalOf(s, c) ?? "").length, ...s.rows.slice(0, 200).map((r) => cellText(r[c.key], c).length + (c.type === "progress" ? 6 : 0)));
    return Math.round(Math.min(numeric(c) ? Math.max(most, text * letter) : most, Math.max(5, text) * letter) + 20);
  });
}
/** A row for one stop of a screen reader, blanks left out. */
export const rowWords = (r: Row, columns: Col[]): string =>
  columns.flatMap((c) => { const t = cellText(r[c.key], c); return t ? [c.label ? `${c.label}: ${t}` : t] : []; }).join(", ") || "Empty row";
/** What is on screen of it, in words. */
export function shownWords(s: Shown): string {
  const by = s.ask.sort && s.columns.find((c) => c.key === s.ask.sort!.key), q = s.ask.q.trim();
  return [q ? `${s.rows.length.toLocaleString("en-US")} of ${s.of.toLocaleString("en-US")} rows` : `${s.of.toLocaleString("en-US")} ${s.of === 1 ? "row" : "rows"}`,
    by && `by ${by.label || "the first column"}, ${s.ask.sort!.dir === 1 ? "low to high" : "high to low"}`].filter(Boolean).join(", ");
}
