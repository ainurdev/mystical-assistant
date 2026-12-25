/**
 * What is open over the app that a link must not touch: a sheet, a page, a question.
 *
 * iPhone shows one modal of a screen at a time. React Native believes a refused one is up
 * (RCTModalHostViewComponentView sets `_isPresented` first), so a link's page that came over another,
 * or while one slides away, would be there and never seen. So nothing waits for its turn here: a
 * link that comes while something is held is refused, also for a moment after the last one closed.
 *
 * `down` is the same for an app that isn't drawn: not yet, or taken away by a fault. A link let in then
 * would show its page by itself at the next drawing. It covers nothing, so nothing slides away after it.
 */
export interface Holds {
  /** Something opened. Call what comes back when it is gone; twice is once. */
  hold(): () => void;
  /** The app isn't drawn. Call what comes back once it is. */
  down(): () => void;
  isDown(): boolean;
  held(): boolean;
  /** Told when something opens over a free screen. */
  onHeld(f: () => void): () => void;
}
/** Longer than either system takes to slide a page away. */
export const SETTLE_MS = 700;

export function createHolds(now: () => number = Date.now): Holds {
  let n = 0, downs = 0, freed = -Infinity;
  const subs = new Set<() => void>();
  const add = (down: boolean) => {
    let on = true;
    if (down) downs++;
    if (n++ === 0) for (const f of [...subs]) f();
    return () => { if (on) { on = false; n--; if (down) downs--; else freed = now(); } };
  };
  return {
    hold: () => add(false),
    down: () => add(true),
    isDown: () => downs > 0,
    held: () => n > 0 || Math.abs(now() - freed) < SETTLE_MS,
    onHeld(f) { subs.add(f); return () => { subs.delete(f); }; },
  };
}
