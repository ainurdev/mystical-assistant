// A pane hidden with display:none (a tab of a split pane that isn't the one
// showing, an item tab behind the chat) stays mounted, so its editor, its
// terminal and its unsaved edits survive the switch. Its scroll offsets do not:
// a box with no layout reads 0, and shown again it starts at the top. So every
// scroller inside the pane is remembered as you scroll it (a capturing
// listener: scroll events don't bubble), and put back before the paint that
// shows the pane again.
//
// Why not visibility:hidden or content-visibility: a hidden pane would keep its
// layout, and an editor or a terminal in it would keep measuring for nothing.
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

export function useKeepScroll(ref: RefObject<HTMLElement | null>, shown: boolean) {
  const at = useRef(new Map<Element, [number, number]>());
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const on = (e: Event) => {
      const t = e.target;
      // Not while hidden: what a box with no layout reports is not where you were.
      if (!(t instanceof Element) || box.hidden || !box.offsetParent) return;
      at.current.set(t, [t.scrollTop, t.scrollLeft]);
    };
    box.addEventListener("scroll", on, { capture: true, passive: true });
    return () => box.removeEventListener("scroll", on, { capture: true });
  }, [ref]);
  useLayoutEffect(() => {
    if (!shown) return;
    for (const [t, [y, x]] of at.current) {
      if (!t.isConnected) { at.current.delete(t); continue; }
      if (t.scrollTop !== y) t.scrollTop = y;
      if (t.scrollLeft !== x) t.scrollLeft = x;
    }
  }, [shown]);
}
