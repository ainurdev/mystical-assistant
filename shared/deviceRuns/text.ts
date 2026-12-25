/** Another machine's words and ids, made fit to show. What doesn't fit its form is left out, not repaired. */
export type Fields = Record<string, unknown>;
export const fields = (v: unknown): Fields => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Fields) : {});
export const str = (v: unknown): string => (typeof v === "string" ? v : "");
export const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Control characters, line breaks, and what is invisible or turns the reading order round. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const MOST = 60;
/**
 * A name somebody else chose, for a person or a Mac: one line, 60 characters. Null when it is empty,
 * or holds an address or something shaped like a key: nobody's name needs either.
 */
export function nameOf(v: unknown): string | null {
  const s = str(v).replace(HIDDEN, " ").replace(/\s+/g, " ").trim();
  if (!s || /:\/\/|\bwww\.|@|=|\bsk-|[A-Za-z0-9]{24,}/i.test(s)) return null;
  const all = [...s];
  return all.length > MOST ? `${all.slice(0, MOST - 1).join("")}…` : s;
}
export const match = (v: unknown, form: RegExp): string | null => { const s = str(v); return form.test(s) ? s : null; };
