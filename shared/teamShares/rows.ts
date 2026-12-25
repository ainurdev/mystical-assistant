/** A received chat as rows of a long list. Text only: what looks like a link or Markdown stays as it was written. */
import type { Copy, Part } from "./wire.ts";

export type CopyRow = { key: string } & (
  | { k: "turn"; n: number; of: number; at: number | null; turn: number }
  | { k: "asked" | "said" | "added"; text: string; more: boolean }
  | { k: "note"; text: string; bad: boolean }
  | { k: "steps"; steps: Extract<Part, { k: "step" }>[] }
  | { k: "left"; turn: number });

/** A very long text in pieces, at a line's end where there is one: one block of it would be slow to lay out. */
export function pieces(text: string, cap = 3000): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > cap) {
    const at = rest.lastIndexOf("\n", cap), cut = at > cap / 2 ? at : /[\ud800-\udbff]/.test(rest[cap - 1]!) ? cap - 1 : cap;
    out.push(rest.slice(0, cut));
    rest = rest.slice(at > cap / 2 ? cut + 1 : cut);
  }
  return [...out, rest];
}

/** Only the turns whose answers were read. The others are behind "read earlier". */
export function rowsOf(c: Copy): CopyRow[] {
  const rows: CopyRow[] = [];
  c.turns.forEach((t, i) => {
    if (!t.parts) return;
    const put = (k: "asked" | "said" | "added", text: string, key: string) => pieces(text).forEach((x, j) => rows.push({ key: `${key}/${j}`, k, text: x, more: j > 0 }));
    rows.push({ key: t.id, k: "turn", n: i + 1, of: c.turns.length, at: t.at, turn: i });
    put("asked", t.prompt || "(no words)", `${t.id}/p`);
    t.parts.forEach((p, j) => {
      const key = `${t.id}/${j}`, last = rows.at(-1);
      if (p.k === "step") { if (last?.k === "steps") last.steps.push(p); else rows.push({ key, k: "steps", steps: [p] }); }
      else if (p.k === "note") rows.push({ key, k: "note", text: p.text, bad: p.bad === true });
      else put(p.k, p.text, key);
    });
    if (t.unfinished || Object.values(t.hidden).some(Boolean)) rows.push({ key: `${t.id}/left`, k: "left", turn: i });
  });
  return rows;
}
