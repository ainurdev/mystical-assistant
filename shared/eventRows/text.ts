/**
 * Text out of an event, made safe to put on a screen: words only, whatever was in them.
 * Nothing here opens, fetches or runs anything, and nothing keeps or logs what it was given.
 */

/** Terminal colours, control characters, and the marks that turn a line of text around. */
const ESCAPES = /\u001b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\u0007\u001b\n]{0,2000}(?:\u0007|\u001b\\)?)/g;
const UNSEEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f‪-‮⁦-⁩﻿]/g;
const clean = (s: string): string => s.replace(ESCAPES, "").replace(/\r\n?/g, "\n").replace(UNSEEN, "");

const HIDDEN = "[hidden]";
const NAMED = /\b([\w-]{0,60}(?:token|secret|passw(?:or)?d|api[_-]?key|access[_-]?key|private[_-]?key|credentials?)[\w-]{0,40}["']?\s{0,3}([=:])\s{0,3})("[^"\n]{1,4000}"|'[^'\n]{1,4000}'|[^\s"',;&]{1,4000})/gi;
/** Keys and passwords as far as their form tells. A password written as a plain word isn't found. */
function mask(s: string): string {
  return s
    .replace(/-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----[^-]{0,20000}(?:-----END [A-Z ]{0,40}PRIVATE KEY-----)?/g, HIDDEN)
    .replace(/\b(?:sk|rk|pk)[-_][\w-]{16,400}|\bgh[pousr]_\w{16,400}|\bgithub_pat_\w{16,400}|\bglpat-[\w-]{16,400}|\bxox[a-z]-[\w-]{10,400}|\bA(?:KIA|SIA)[A-Z0-9]{16}\b|\bAIza[\w-]{30,60}|\beyJ[\w-]{8,4000}\.[\w-]{8,4000}(?:\.[\w-]{0,4000})?/g, HIDDEN)
    .replace(/\b(bearer|basic)\s{1,3}[\w.~+/=-]{12,4000}/gi, `$1 ${HIDDEN}`)
    .replace(/(:\/\/)[^\s/@:]{0,200}:[^\s/@]{1,200}@/g, `$1${HIDDEN}@`)
    // "Tokens: 1200" and "Password: required" are plain words: after a colon only what looks made up goes.
    .replace(NAMED, (all, name: string, by: string, v: string) => (by === "=" || (v.length > 7 && /\d/.test(v) && /[a-z]/i.test(v)) ? name + HIDDEN : all));
}

/** A picture in Markdown as a word. Its address is never read, and a picture inside the text itself can be a megabyte. */
const noPictures = (s: string): string =>
  s.replace(/!\[([^[\]\n]{0,300})\](?:\([^()\s]*(?:\s{1,9}"[^"\n]{0,300}")?\s{0,9}\)|\[[^[\]\n]{0,100}\])/g, (_, alt: string) => (alt.trim() ? `[Picture: ${alt.trim()}]` : "[Picture]"));

/** Cut without leaving half of a character behind. */
export const cutAt = (s: string, n: number): string => (s.length <= n ? s : s.slice(0, /[\ud800-\udbff]/.test(s[n - 1] ?? "") ? n - 1 : n));

/** The most of one text that is kept for reading. A stored report has up to 256 KB. */
export const MOST = 200_000;

/** One line, or "" for what is no text. */
export function line(v: unknown, most = 200): string {
  if (typeof v !== "string") return "";
  const s = mask(clean(cutAt(v, most * 8 + 400))).replace(/\s+/g, " ").trim();
  return s.length > most ? `${cutAt(s, most).trimEnd()}…` : s;
}

/** A text of many lines. `end`: of a long one its end is what counts, as with a command's output. */
export function body(v: unknown, end = false): { text: string; cut: boolean } {
  if (typeof v !== "string") return { text: "", cut: false };
  const cut = v.length > MOST, part = !cut ? v : end ? v.slice(-MOST).replace(/^[\udc00-\udfff]/, "") : cutAt(v, MOST);
  return { text: noPictures(mask(clean(part))).replace(/^\s*\n|\s+$/g, ""), cut };
}

/** The last part of a path, for its name only: the rest says how somebody's disk is laid out. */
export const fileName = (v: unknown): string => line(typeof v === "string" ? v.split(/[\\/]/).filter(Boolean).at(-1) : "", 80);

/** The machine in an address, and nothing after it: what follows can carry a key. */
export function hostOf(v: unknown): string {
  const m = typeof v === "string" ? /^https?:\/\/(?:[^\s/?#@]*@)?([^\s/?#@]{1,120})/i.exec(v.trim()) : null;
  return m ? line(m[1], 120) : "";
}

export const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
/** A count: whole, and not below nothing. */
export const count = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null);
export const lines = (v: unknown, most: number, each = 300): string[] =>
  (Array.isArray(v) ? v.slice(0, most).map((x) => line(x, each)).filter(Boolean) : []);
export const many = (n: number, one: string, more = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`;
export function lasted(ms: number | null): string {
  if (ms === null || ms < 1000) return "";
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ""}` : `${Math.floor(s / 3600)} h${Math.floor((s % 3600) / 60) ? ` ${Math.floor((s % 3600) / 60)} min` : ""}`;
}
export const size = (bytes: number | null): string =>
  (bytes === null ? "" : bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(1)} MB`);
