/* What the effects hear from the rest of the app: a touch, and that something needs a plain screen.
   Outside React, so a touch draws nothing. */
import { useEffect, useSyncExternalStore } from "react";

const touches = new Set<() => void>(), watchers = new Set<() => void>();
const held = { fault: 0, page: 0, card: 0 };

export const touched = (): void => { for (const f of touches) f(); };
export function onTouched(f: () => void): () => void { touches.add(f); return () => { touches.delete(f); }; }

const watch = (f: () => void) => { watchers.add(f); return () => { watchers.delete(f); }; };
/** `covered`: a sheet lies over the chat, so its card isn't what is read. */
export const useHeldPlain = (covered: boolean): boolean => useSyncExternalStore(watch, () => held.fault > 0 || held.page > 0 || (held.card > 0 && !covered));

/** No effects while this is mounted. For what the shell can't know of: a screen that failed, a page over a sheet, a card that asks. */
export function Plain({ why }: { why: keyof typeof held }): null {
  useEffect(() => {
    const add = (n: number) => { held[why] += n; for (const f of watchers) f(); };
    add(1);
    return () => add(-1);
  }, [why]);
  return null;
}
