/* Dragging a side column's seam (the sessions column's right edge, the panel's
 * left edge). The column follows the pointer live, written straight onto the
 * shell grid (--lbody / --rbody, and the track list while it would fold), so a
 * drag costs no re-render; under the column's floor it shows folded, past its
 * share of the window it stops (lib/shell sideWidth). On release the
 * result goes to `onDone`, which saves it in settings; a press that never moved
 * puts the grid back and saves nothing. */
import type { PointerEvent as RPointerEvent } from "react";
import { lbody, rbody, shellCols, sideWidth } from "./shell";

export function sideDrag(e: RPointerEvent<HTMLElement>, side: "left" | "right", o: {
  /** The column's current width, as drawn (folded: what it folds to). */
  width: number;
  /** Is the other side open (it keeps its track while this one moves). */
  other: boolean;
  onDone: (r: { fold: boolean; w: number }) => void;
}) {
  const grip = e.currentTarget;
  const grid = grip.closest<HTMLElement>(".hudgrid");
  if (e.button !== 0 || !grid) return;
  e.preventDefault();
  grip.setPointerCapture(e.pointerId);
  const x0 = e.clientX;
  const keep = grid.style.gridTemplateColumns;
  const cssVar = side === "left" ? "--lbody" : "--rbody";
  const keepVar = grid.style.getPropertyValue(cssVar);
  let r: { fold: boolean; w: number } | null = null;
  grid.dataset.resizing = "";
  const move = (ev: PointerEvent) => {
    const dx = ev.clientX - x0;
    if (r === null && Math.abs(dx) < 3) return;
    r = sideWidth(side, side === "left" ? o.width + dx : o.width - dx, window.innerWidth);
    grid.style.setProperty(cssVar, side === "left" ? lbody(r.w) : rbody(r.w));
    grid.style.gridTemplateColumns = side === "left" ? shellCols(o.other, !r.fold) : shellCols(!r.fold, o.other);
    if (r.fold) grid.dataset.folding = side; else delete grid.dataset.folding;
  };
  const end = () => {
    grip.removeEventListener("pointermove", move);
    grip.removeEventListener("lostpointercapture", end);
    delete grid.dataset.resizing;
    delete grid.dataset.folding;
    // Moved: leave the grid as the drag left it, which is what React draws from the saved
    // result (the same shellCols, the same width), so the release doesn't flash the old layout.
    if (r) return o.onDone(r);
    grid.style.gridTemplateColumns = keep;
    if (keepVar) grid.style.setProperty(cssVar, keepVar); else grid.style.removeProperty(cssVar);
  };
  grip.addEventListener("pointermove", move);
  grip.addEventListener("lostpointercapture", end);
}
