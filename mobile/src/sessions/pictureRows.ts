/** Which pictures stand under which row of a chat. Pure. */
import type { Picture } from "../../../shared/gallery/index.ts";
import type { Row } from "../../../shared/sessions/index.ts";

export type ByRow = ReadonlyMap<string, readonly Picture[]>;
const NONE: ByRow = new Map();
const placeIn = (key: string): number => { const end = key.slice(key.lastIndexOf(":") + 1); return end === "p" ? -1 : parseInt(end, 10); };

/**
 * By a row's key. A step's go to its Work row, which puts each under its own step once it is open. One whose event has
 * no row of its own goes to the row before it in that turn, so none is left out in silence. `had`: the lists from
 * before, kept where they say the same, so that a new event draws only its own row again.
 */
export function picturesByRow(rows: readonly Row[], pictures: readonly Picture[], had: ByRow = NONE): ByRow {
  if (!pictures.length) return NONE;
  const own = new Map<string, string>(), turns = new Map<string, Row[]>(), out = new Map<string, Picture[]>();
  for (const r of rows) {
    own.set(r.key, r.key);
    if (r.k === "work") for (const s of r.steps) own.set(s.key, r.key);
    if (r.k !== "end") { const l = turns.get(r.turn); if (l) l.push(r); else turns.set(r.turn, [r]); }
  }
  for (const p of pictures) {
    const at = placeIn(p.at), of = turns.get(p.turn) ?? [], key = own.get(p.at) ?? (of.findLast((r) => placeIn(r.key) <= at) ?? of[0])?.key;
    if (key === undefined) continue; // a turn that says nothing here, such as a Butler's quiet check
    const l = out.get(key);
    if (l) l.push(p); else out.set(key, [p]);
  }
  return new Map([...out].map(([k, l]) => { const was = had.get(k); return [k, was?.length === l.length && was.every((p, i) => p === l[i]) ? was : l]; }));
}
