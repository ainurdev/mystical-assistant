/**
 * The full-screen picture under a finger or two. The desktop's lib/imgzoom.ts, with its limits: the
 * point between the fingers stays where it is, and a picture can't be dragged out of sight.
 *
 * A view is translate(x, y) scale(s), from the middle of the stage; s is 1 where the whole picture
 * fits. Points are measured from that middle too.
 */
export interface View { s: number; x: number; y: number }
export interface Point { x: number; y: number }
/** The room there is, and the picture's size in it at fit. */
export interface Stage { w: number; h: number; iw: number; ih: number }

export const FIT: View = { s: 1, x: 0, y: 0 };
export const MAX_SCALE = 8;
/** What a tap goes to, and back from. */
export const TAP_SCALE = 2.5;
/** How far a finger may wander and still have tapped. */
const SLOP = 8;

const scaleIn = (s: number) => Math.min(MAX_SCALE, Math.max(1, s));

/** At most one of the picture's pixels to one of the screen's: anything past that is a zoom somebody asked for. */
export const fitScale = (w: number, h: number, iw: number, ih: number): number => Math.min(1, w / iw, h / ih);

export function zoomAt(v: View, p: Point, factor: number): View {
  const s = scaleIn(v.s * factor), k = s / v.s;
  return { s, x: p.x - (p.x - v.x) * k, y: p.y - (p.y - v.y) * k };
}
export function clampPan(v: View, g: Stage): View {
  const to = (n: number, span: number, box: number) => { const m = Math.max(0, (span * v.s - box) / 2); return Math.min(m, Math.max(-m, n)) || 0; };
  return { s: v.s, x: to(v.x, g.iw, g.w), y: to(v.y, g.ih, g.h) };
}
export const toggleAt = (v: View, p: Point, g: Stage): View => (v.s > 1 ? FIT : clampPan(zoomAt(FIT, p, TAP_SCALE), g));
/** The same by button, for whoever can't pinch: zoom about the middle, or move by part of the stage. */
export const nudge = (v: View, by: { zoom?: number; x?: number; y?: number }, g: Stage): View =>
  clampPan(by.zoom ? zoomAt(v, { x: 0, y: 0 }, by.zoom) : { s: v.s, x: v.x + (by.x ?? 0) * g.w, y: v.y + (by.y ?? 0) * g.h }, g);

/** One touch, from the first finger down to the last one up. */
export interface Touch {
  view: View;
  /** Dragged sideways at fit: the way to the next picture. */
  slide: number;
  last: readonly Point[];
  start: Point;
  moved: boolean;
  pinched: boolean;
}
const mid = (p: readonly Point[]): Point => ({ x: (p[0]!.x + (p[1] ?? p[0]!).x) / 2, y: (p[0]!.y + (p[1] ?? p[0]!).y) / 2 });
const gap = (p: readonly Point[]): number => (p.length > 1 ? Math.hypot(p[0]!.x - p[1]!.x, p[0]!.y - p[1]!.y) : 0);

export const touch = (view: View, fingers: readonly Point[]): Touch =>
  ({ view, slide: 0, last: fingers.slice(0, 2), start: fingers[0] ?? { x: 0, y: 0 }, moved: false, pinched: fingers.length > 1 });

export function moveTouch(t: Touch, fingers: readonly Point[], g: Stage): Touch {
  const now = fingers.slice(0, 2);
  if (!now.length) return t;
  // A finger came or went: go on from here, or the picture would jump to it.
  if (now.length !== t.last.length) return { ...t, last: now, slide: 0, pinched: true, moved: true };
  const a = mid(t.last), b = mid(now), was = gap(t.last), is = gap(now);
  const moved = t.moved || Math.hypot(b.x - t.start.x, b.y - t.start.y) > SLOP;
  if (now.length > 1) {
    const zoomed = was > 0 && is > 0 ? zoomAt(t.view, a, is / was) : t.view;
    return { ...t, last: now, moved: true, pinched: true, slide: 0, view: clampPan({ ...zoomed, x: zoomed.x + b.x - a.x, y: zoomed.y + b.y - a.y }, g) };
  }
  if (t.view.s > 1) return { ...t, last: now, moved, view: clampPan({ ...t.view, x: t.view.x + b.x - a.x, y: t.view.y + b.y - a.y }, g) };
  return { ...t, last: now, moved, slide: t.pinched || !moved ? 0 : b.x - t.start.x };
}

/** What the touch was: a tap, a step to the next (1) or the one before (-1), or neither. `speed`: px per ms, to the right positive. */
export function endTouch(t: Touch, g: Stage, speed = 0): "tap" | 1 | -1 | null {
  if (!t.moved && !t.pinched) return "tap";
  if (t.pinched || t.view.s > 1) return null;
  const far = Math.abs(t.slide) > Math.min(120, g.w * 0.25), flick = Math.abs(t.slide) > 24 && Math.abs(speed) > 0.4 && Math.sign(speed) === Math.sign(t.slide);
  return far || flick ? (t.slide < 0 ? 1 : -1) : null;
}
