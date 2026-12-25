/**
 * When a screen that failed is drawn again, as plain steps.
 *
 * Only two things do that: a press, or another screen in its place. Never a timer, a new answer
 * from a desktop or a change of connection: what broke would break again, over and over. So one
 * press or one step elsewhere is at most one try, and there is no count of tries to get wrong.
 *
 * Drawing again is all it is. Nothing here knows of a message, a card or a stored value.
 */

/** What tells one screen from another. Always with the desktop: two of them can have the same chat id. */
export type Place = readonly (string | number | boolean | null | undefined)[];
/** A place as one value. JSON, so ["a", "b/c"] and ["a/b", "c"] stay apart, and a new array for the same place is no change. */
export const placeKey = (at: Place): string => JSON.stringify(at);

export interface Fault {
  key: string;
  /** Whether the screen is on show. One that is closed and opened again starts afresh. */
  open: boolean;
  down: boolean;
  /** Presses on "Try again" at this place. */
  tries: number;
}

export const fresh = (key: string, open = true): Fault => ({ key, open, down: false, tries: 0 });

/** With every render. The same object when nothing changed. */
export function follow(s: Fault, key: string, open = true): Fault {
  if (key !== s.key || (open && !s.open)) return fresh(key, open);
  return open === s.open ? s : { ...s, open };
}

/** A second tap before the screen is back changes nothing. */
export const again = (s: Fault): Fault => (s.down ? { ...s, down: false, tries: s.tries + 1 } : s);
