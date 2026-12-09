// The shell grid's column tracks — one row, every column to the bottom edge.
// The strip caps the side columns from inside them (Strip.tsx). The tracks are defined once here; never re-type
// the numbers.
import type { CSSProperties } from "react";

/** The right panel's body width. RightPanel sizes the body from this too — it
 *  used to re-type the clamp, and drifted a track-width behind, leaving a dead
 *  column between the transcript and the panel's left border. `--rbody` is the
 *  width you dragged the panel's seam to (App sets it on .hudgrid); without one
 *  the layout's own clamp holds. */
export const rightBodyW = "var(--rbody, clamp(230px,20vw,340px))";

/** How far each side column can be dragged: down to `min` px (below it, it
 *  folds: the sessions column to its project rail, the panel shut), up to `max`
 *  of the window, so a wide column dragged on a big screen doesn't crush the
 *  Main area on a small one. The vw clamps below re-apply the ceiling when the
 *  window shrinks after the drag. */
export const SIDES = {
  left: { min: 220, max: 0.3, fold: 72 },
  right: { min: 230, max: 0.4 },
} as const;

/** The sessions column's body width as dragged (`--lbody`); without one the layout's own clamp holds. */
export const leftBodyW = "var(--lbody, clamp(260px,22vw,400px))";
export const lbody = (px: number) => `clamp(${SIDES.left.min}px, ${px}px, ${SIDES.left.max * 100}vw)`;

/** A dragged width as `--rbody`, inside the panel's floor and its share of the window. */
export const rbody = (px: number) => `clamp(${SIDES.right.min}px, ${px}px, ${SIDES.right.max * 100}vw)`;

/** A side column dragged to `px` in a window `win` wide: under its floor it folds,
 *  otherwise it holds between the floor and its share of the window. */
export function sideWidth(side: keyof typeof SIDES, px: number, win: number): { fold: boolean; w: number } {
  const s = SIDES[side];
  if (px < s.min) return { fold: true, w: s.min };
  return { fold: false, w: Math.round(Math.max(s.min, Math.min(px, win * s.max))) };
}

/** Folded, the sessions column is the project rail: 72px, so a tile has a
 *  16px margin each side and the Mac app's traffic lights (13 + 3×12 + 2×8 =
 *  65px, drawn in the cap above it) still fit across it. */
export function shellCols(rightOpen: boolean, leftOpen = true): string {
  // The rail is --rail-w (index.css): 48px at the default font, wider with a bigger base font.
  return `${leftOpen ? leftBodyW : `${SIDES.left.fold}px`} minmax(0,1fr) ${rightOpen ? `calc(${rightBodyW} + var(--rail-w))` : "var(--rail-w)"}`;
}

/** Wide screens: the chat stops growing and the surplus becomes even gutters.
 *  1120 at --fs:12 is the widest figure (--md-wide, 76em at t13 ≈ 988) plus the
 *  scroller's padding; it rides --fsu so a larger BASE FONT SIZE moves the cap
 *  with the text. Inline padding on the centre column, so the transcript, the
 *  composer and its rule all sit on one measure — and the header island, which
 *  is absolute against the same box, insets by the same amount. */
export const chatPad = "max(0px, calc((100% - var(--fsu) * 1120) / 2))";

/** Meta separator: a hairline separates meta, a border marks an action.
 *  22% accent, not the dark theme's old 14 — a 14% veil vanishes on the light
 *  grounds (the same reasoning index.css re-derives --border stronger there). */
export const hairline = (h: number): CSSProperties => ({
  width: 1, height: h, flex: "none",
  background: "color-mix(in srgb, var(--acc) 22%, transparent)",
});

/** Zone rule on a shell-grid track boundary — inset top and bottom so it reads
 *  as a rule between zones, not a full border. Put it in a position:relative
 *  zone whose left edge IS the boundary. */
export const zoneRule: CSSProperties = {
  position: "absolute", top: 7, bottom: 7, left: 0, width: 1,
  background: "color-mix(in srgb, var(--acc) 22%, transparent)",
};
