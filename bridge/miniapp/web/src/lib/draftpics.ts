/* What a draft's pictures page through in the viewer: the attachment tray, then the
   ones in the text, less what it can't show (a .csv in the tray). By place, not by
   address, so pasting the same picture twice opens the copy you clicked. */

/** `items` in the order they're drawn, null for one the viewer can't show. Null when
 *  it's one of those that was clicked. */
export function pageable<T>(items: readonly (T | null)[], at: number): { all: T[]; at: number } | null {
  if (items[at] == null) return null;
  const can = (x: T | null): x is T => x !== null;
  return { all: items.filter(can), at: items.slice(0, at).filter(can).length };
}
