/* Whether the transcript follows its newest line, by the desktop's rule (dashboard lib/stick.ts and App.tsx): only a
   hand on the list, a card opened to be read or a jump to one message stops it, and the end, the button or Send starts
   it again. Without React, so follow.check.ts runs it over a model of the list.

   The list alone can't hold this. Its `autoscrollToTopThreshold` looks at where the list stands at that moment, in
   pixels on Android. Its glide to a new row passes through places beyond it, and an update that lands meanwhile stops
   the glide there: your own message moved the list, "Working…" came during the move, and from then on nothing was
   followed. So the threshold is all or nothing here, and this file says which.

   A glide of the list's own is no hand, though Android announces it as one: startFlingAnimator in ReactScrollView.kt
   says "momentum began" for it, as for a list that coasts on from a finger. Only what comes right after a lifted finger
   is that. Taken for a hand, the glide to the message you sent ended the following it was part of.

   The list is upside down: 0 is the newest line, and a row's `top` is its newest edge. The list keeps your place when
   something grows below what you read. A row in view grows upward, its title first, so that is made up for here. */

/** What `maintainVisibleContentPosition` gets. Not following, there is no threshold at all: near the end is still a place. */
export const keepsPlace = (follow: boolean): { minIndexForVisible: number; autoscrollToTopThreshold?: number } => (follow ? { minIndexForVisible: 0, autoscrollToTopThreshold: 1e9 } : { minIndexForVisible: 0 });

/** So near the end a move toward it means the end. The desktop's band. */
const NEAR = 80;
/** How long after a press a row that grows was opened by it. */
const PRESS_MS = 1000;

export interface Follow {
  get(): boolean;
  /** The list moved, whoever moved it. */
  scrolled(y: number): void;
  sized(view: number): void;
  filled(content: number): void;
  /** A finger moves the list. */
  held(): void;
  /** It let go. The list may coast on. */
  lifted(y: number): void;
  /** "Momentum began" and "ended", from the finger or from a glide of the list's own. */
  coasts(): void;
  rested(y: number): void;
  /** A press in this row, or in one that isn't known. */
  pressed(key?: string): void;
  /** A row that was drawn before has another height, at the same width. */
  grew(key: string, top: number, was: number, now: number): void;
  /** Send was pressed. From more than a `screen` up you stay with what you read, as on the desktop. */
  sent(screen: number): void;
  /** To the newest line, and on with it. */
  go(): void;
  /** One message was asked for: it stays in view, however near the end it stands, until a hand or `go`. */
  aimed(): void;
}

export function createFollow(o: { to(y: number, glide: boolean): void; changed(follow: boolean): void; /** Runs it once the list is laid out. */ later(run: () => void): void; now(): number }): Follow {
  let follow = true, y = 0, view = 0, content = Infinity, hand: "" | "held" | "lifted" | "coasts" = "", down = false, aim = false, owed = 0;
  let press: { key?: string; at: number } | null = null;
  const set = (to: boolean) => { if (to !== follow) { follow = to; o.changed(to); } };
  const settle = () => {
    const by = owed;
    owed = 0;
    if (hand || follow || !by) return;
    y = Math.max(0, Math.min(y + by, content - view));
    o.to(y, false);
    if (y <= 1 && !aim) set(true);
  };
  const go = () => { aim = false; hand = ""; owed = 0; set(true); o.to(0, true); };
  const still = () => { hand = ""; if (y <= 1) set(true); else if (down && y < NEAR) go(); };
  const moved = (to: number) => { if (to !== y) down = to < y; y = to; };
  return {
    get: () => follow,
    scrolled(to) {
      moved(to);
      if (y <= 1 && !hand && !aim && !owed) set(true);
    },
    sized(to) { view = to; },
    filled(to) { content = to; },
    held() { hand = "held"; aim = false; set(false); },
    // An iPhone says nothing more when the list doesn't coast on, and Android says at once that it does.
    lifted(to) { moved(to); hand = "lifted"; o.later(() => { if (hand === "lifted") still(); }); },
    coasts() { if (hand === "lifted") hand = "coasts"; },
    rested(to) { if (hand === "coasts") { moved(to); still(); } },
    pressed(key) { press = { key, at: o.now() }; },
    grew(key, top, was, now) {
      const opened = now > was && !!press && (press.key === undefined || press.key === key) && o.now() - press.at < PRESS_MS;
      if (opened) set(false);
      // What is all above the view moves nothing in it, and for what is all below the list makes up itself.
      if (follow || hand || top >= y + view || top + was <= y) return;
      if (!owed) o.later(settle);
      owed += now - was;
    },
    sent(screen) { if (follow || y <= screen) go(); },
    go,
    aimed() { aim = true; owed = 0; set(false); },
  };
}

type At = { nativeEvent: { contentOffset: { y: number } } };
/** What the list says of itself, as it says it on both phones. */
export const listEvents = (f: Follow) => ({
  onScrollBeginDrag: () => f.held(),
  onScrollEndDrag: (e: At) => f.lifted(e.nativeEvent.contentOffset.y),
  onMomentumScrollBegin: () => f.coasts(),
  onMomentumScrollEnd: (e: At) => f.rested(e.nativeEvent.contentOffset.y),
});
