/** NEW PROJECT's path field (components/hud/PathInput.tsx): the pure half.
 *
 *  The bridge lists and ranks (bridge/pathhints.py: prefix matches first, then
 *  the rest that contain the segment); this decides what the page draws from a
 *  list — the ghost after the caret, the matched part of a row, and what a key
 *  does. Kept apart so the key rules can be checked without a browser. */

export interface PathRow { name: string; path: string; git: boolean; branch: string }

/** The segment being typed: everything after the last "/". "~" alone lists home. */
export function lastSegment(value: string): string {
  if (value === "~") return "";
  return value.slice(value.lastIndexOf("/") + 1);
}

/** The dim text after the caret: the rest of the top row's path, when it starts
 *  with what is typed (case aside). Nothing for an empty field. */
export function ghostFor(value: string, top: PathRow | undefined): string {
  if (!value || !top) return "";
  if (top.path.length <= value.length) return "";
  return top.path.toLowerCase().startsWith(value.toLowerCase()) ? top.path.slice(value.length) : "";
}

/** Where `seg` sits in a row's path, to draw in the accent colour: within the
 *  row's own name (the last segment), never in the parent typed before it. */
export function matchRange(row: PathRow, seg: string): [number, number] | null {
  if (!seg) return null;
  const at = row.name.toLowerCase().indexOf(seg.toLowerCase());
  if (at < 0) return null;
  const off = row.path.length - row.name.length;
  return [off + at, off + at + seg.length];
}

/** What Tab writes: the row's path and a "/", so the next level lists at once. */
export const accepted = (row: PathRow): string => row.path.replace(/\/+$/, "") + "/";

/** The row a list opens on: the top one while typing (Enter and Tab take it),
 *  none for the suggestions on an empty field (Enter leaves them alone). */
export const firstHighlight = (value: string, count: number): number => (value && count ? 0 : -1);

/** ↑/↓ through `count` rows, wrapping; -1 (none) steps onto either end. */
export function moved(hi: number, delta: 1 | -1, count: number): number {
  if (!count) return -1;
  if (hi < 0) return delta > 0 ? 0 : count - 1;
  return (hi + delta + count) % count;
}

export type KeyAct = "accept" | "next" | "prev" | "pick" | "close" | "open" | null;

/** What a key does in the field. null: the key does what it always does (Tab
 *  leaves the field, Enter does nothing here, Backspace deletes, even right
 *  after a "/"). */
export function keyAct(
  key: string,
  st: { open: boolean; hi: number; count: number; ghost: string; shift?: boolean; mod?: boolean },
): KeyAct {
  if (st.mod) return null;
  switch (key) {
    case "Tab":
      return !st.shift && st.open && (st.hi >= 0 || !!st.ghost) ? "accept" : null;
    case "ArrowDown":
      return st.open ? (st.count ? "next" : null) : "open";
    case "ArrowUp":
      return st.open && st.count ? "prev" : null;
    case "Enter":
      return st.open && st.hi >= 0 && st.hi < st.count ? "pick" : null;
    case "Escape":
      return st.open ? "close" : null;
    default:
      return null;
  }
}

/** A row's dim right-hand side. */
export const rowMeta = (row: PathRow): string => (row.git ? (row.branch ? `git · ${row.branch}` : "git") : "no git");
