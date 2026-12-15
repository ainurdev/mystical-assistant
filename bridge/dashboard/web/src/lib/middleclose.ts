/**
 * Middle-click to close a tab, without the middle click pasting anywhere.
 *
 * On Linux (X11 and Wayland, Chromium, Firefox and WebKitGTK alike) a middle
 * click pastes the primary selection, and the paste is the *release's* default
 * action: it lands in the editable element under the pointer, or the focused
 * one, once the button comes up. A tab that closes on the middle click shifts
 * the layout, and the chat composer (often focused) can end up under the
 * pointer, so the user's last selection appeared in their draft.
 *
 * So every middle-closable tab spreads `middleClose(close)`:
 *  - mousedown, button 1: preventDefault. Stops autoscroll, and focus moving.
 *  - mouseup, button 1: preventDefault. This is the one that cancels the paste.
 *  - auxclick, button 1: the close itself. It fires after mouseup, so the layout
 *    only moves once the release has been dealt with. Closing on mousedown (what
 *    the editor's file tabs did) moved the layout under a release nobody stopped.
 *
 * And belt-and-braces, `guardPaste(window)` drops any `paste` event in the
 * PASTE_GUARD_MS after such a close, for an engine that still sends one. It
 * listens in the capture phase on the window, so it runs before React's root
 * listener and before the composer's own onPaste. An ordinary middle-click
 * paste inside the composer is untouched: no tab closed, no guard window.
 *
 * Why not a pointerdown/pointerup pair: the split frame already uses pointer
 * events for its drags (left button only); the mouse events are what the
 * browser's paste and autoscroll hang off.
 */

export const PASTE_GUARD_MS = 300;

/** The slice of a mouse event this needs, so the check can drive it with plain objects. */
export type MiddleEvent = { button: number; preventDefault(): void; stopPropagation(): void };

let closedAt = -Infinity;
let clock: () => number = () => performance.now();

/** Tests only: a fake clock, and forgetting the last close. */
export function _setClock(now: () => number) { clock = now; closedAt = -Infinity; }

const stopMiddle = (e: MiddleEvent) => { if (e.button === 1) e.preventDefault(); };

/** Handlers for a tab that a middle click closes. Spread them onto the element. */
export function middleClose(close: () => void) {
  return {
    onMouseDown: stopMiddle,
    onMouseUp: stopMiddle,
    onAuxClick: (e: MiddleEvent) => {
      if (e.button !== 1) return;
      e.preventDefault();
      e.stopPropagation();
      closedAt = clock();
      close();
    },
  };
}

/** True when a paste now would be the tail of a middle-click close. */
export function pasteIsStray(now = clock()): boolean {
  const since = now - closedAt;
  return since >= 0 && since < PASTE_GUARD_MS;
}

type PasteTarget = {
  addEventListener(type: "paste", fn: (e: Event) => void, opts: { capture: boolean }): void;
  removeEventListener(type: "paste", fn: (e: Event) => void, opts: { capture: boolean }): void;
};

/** Drops a paste that follows a middle-click close. Returns the uninstaller. */
export function guardPaste(target: PasteTarget): () => void {
  const fn = (e: Event) => {
    if (!pasteIsStray()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  target.addEventListener("paste", fn, { capture: true });
  return () => target.removeEventListener("paste", fn, { capture: true });
}
