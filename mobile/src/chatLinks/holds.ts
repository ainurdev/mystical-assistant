/* The app's one list of what is open over it. Every component that draws a `Modal`, and every
   `Alert`, says so here (contract/chatLinks/README.md). It imports no screen, so any screen can use it. */
import { createContext, useContext, useLayoutEffect } from "react";
import { createHolds } from "../../../shared/chatLinks/holds.ts";

export const linkHolds = createHolds();
/** True round the link's own page, which must not count as something in its way. */
export const Unheld = createContext(false);

/** While `up` and mounted, no link opens a page. */
export function useHold(up: boolean): void {
  const own = useContext(Unheld);
  useLayoutEffect(() => (up && !own ? linkHolds.hold() : undefined), [up, own]);
}

/** Down from the moment this is loaded: a first drawing that fails must not leave a link behind either. */
let drawn = 0, gone: (() => void) | null = linkHolds.down();
/**
 * Once, in the app's own component: the one that a boundary round the whole app takes away and draws
 * anew (#105's `App`, not its `Root`). Links are let in only while it is drawn. Without this call none
 * ever is, which L10 finds.
 *
 * An effect, since a drawing that fails never gets that far and one that is taken away always cleans up.
 * Counted, since Android may draw the new screen before the old one is gone.
 */
export function useAppDrawn(): void {
  useLayoutEffect(() => {
    if (drawn++ === 0) { gone?.(); gone = null; }
    return () => { if (--drawn === 0) gone = linkHolds.down(); };
  }, []);
}

/** Beside it: the app is there and draws nothing yet, such as while its stored settings are read. A link let in then would wait for the first screen. */
export function useStarting(yet: boolean): void {
  useLayoutEffect(() => (yet ? linkHolds.down() : undefined), [yet]);
}
