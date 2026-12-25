/**
 * Only the newest of several answers counts, and none after `cancel`. The panel's readings and its
 * way into a chat both go through this, so a late reply can't draw a job or open a chat.
 */
export interface Latest {
  readonly busy: boolean;
  /** A new question. What was asked before no longer counts. */
  begin(): number;
  /** Its answer came: whether it still counts. */
  finish(turn: number): boolean;
  cancel(): void;
}
export function latest(): Latest {
  let turn = 0, busy = false;
  return {
    get busy() { return busy; },
    begin() { busy = true; return ++turn; },
    finish(t) { if (t !== turn || !busy) return false; busy = false; return true; },
    cancel() { turn++; busy = false; },
  };
}
