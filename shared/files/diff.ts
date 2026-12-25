/** What changed between two texts, by line, for the look before a save. */
export interface DiffRow { k: " " | "-" | "+" | "…"; text: string }
export interface Diff { rows: DiffRow[]; added: number; removed: number }

const AROUND = 3;
/** Lines × lines worth comparing one by one. Above it a changed stretch shows whole: old, then new. */
const WORK_MAX = 1_000_000;

export function diffLines(before: string, after: string): Diff {
  const a = before.split("\n"), b = after.split("\n");
  let top = 0, end = 0;
  while (top < a.length && top < b.length && a[top] === b[top]) top++;
  while (end < a.length - top && end < b.length - top && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const x = a.slice(top, a.length - end), y = b.slice(top, b.length - end), mid: DiffRow[] = [];
  const cut = (k: "-" | "+", lines: string[]) => { for (const text of lines) mid.push({ k, text }); };
  if (x.length * y.length > WORK_MAX) { cut("-", x); cut("+", y); } else {
    const w = y.length + 1, len = new Uint16Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) len[i * w + j] = x[i] === y[j] ? len[(i + 1) * w + j + 1]! + 1 : Math.max(len[(i + 1) * w + j]!, len[i * w + j + 1]!);
    let i = 0, j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { mid.push({ k: " ", text: x[i]! }); i++; j++; }
      else if (i < x.length && (j >= y.length || len[(i + 1) * w + j]! >= len[i * w + j + 1]!)) mid.push({ k: "-", text: x[i++]! });
      else mid.push({ k: "+", text: y[j++]! });
    }
  }
  const same = (lines: string[]): DiffRow[] => lines.map((text) => ({ k: " ", text }));
  const all = [...same(a.slice(0, top)), ...mid, ...same(end ? a.slice(-end) : [])];
  const near = new Uint8Array(all.length);
  all.forEach((r, i) => { if (r.k !== " ") near.fill(1, Math.max(0, i - AROUND), i + AROUND + 1); });
  const rows: DiffRow[] = [];
  all.forEach((r, i) => { if (near[i]) rows.push(r); else if (rows.length ? rows.at(-1)!.k !== "…" : true) rows.push({ k: "…", text: "" }); });
  const count = (k: string) => mid.filter((r) => r.k === k).length;
  return { rows: count("+") + count("-") ? rows : [], added: count("+"), removed: count("-") };
}
