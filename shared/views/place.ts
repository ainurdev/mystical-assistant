/**
 * Where a turn's views stand, as the desktop places them (RunStream.tsx): a running turn draws each
 * where it came. In a finished one, a view its answer names with [[view:v1]] stands there, and the
 * rest stay above the answer. A marker for a view that isn't there is left out; one in code stays,
 * because it is being talked about.
 */
import { splitViews, stripViews, viewsNamed } from "./gen/dataview.ts";

export { stripViews };
export type Part = { k: "text"; text: string } | { k: "view"; view: unknown };
const refOf = (e: unknown): string => { const r = (e as { ref?: unknown } | null)?.ref; return typeof r === "string" ? r : ""; };

/** A finished turn: `views` are its `data` events. `above` are drawn before the answer, in order. */
export function placeViews(answer: string, views: readonly unknown[]): { above: unknown[]; parts: Part[] } {
  const named = viewsNamed(answer), at = new Map(views.filter((v) => named.has(refOf(v))).map((v) => [refOf(v), v]));
  const parts = splitViews(answer).flatMap((p): Part[] =>
    (typeof p === "string" ? (p.trim() ? [{ k: "text", text: p }] : []) : at.has(p.ref) ? [{ k: "view", view: at.get(p.ref) }] : []));
  return { above: views.filter((v) => at.get(refOf(v)) !== v), parts };
}
