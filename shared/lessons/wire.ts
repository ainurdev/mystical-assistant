/** Reading what a desktop answers again on the phone. */
export const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
/** Controls, and marks that turn the reading order round: they can make a name read as another one. */
const UNSEEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\ufeff]/g, TURNS = /[\u202a-\u202e\u2066-\u2069]/g;
export const plain = (s: string): string => s.replace(/\r\n?/g, "\n").replace(UNSEEN, "").replace(TURNS, (c) => `[U+${c.charCodeAt(0).toString(16).toUpperCase()}]`);
/** One line of at most `most` characters. */
export function line(x: unknown, most: number): string {
  const s = typeof x === "string" ? plain(x.slice(0, most * 4)).replace(/\s+/g, " ").trim() : "";
  return s.length > most ? `${s.slice(0, most - 1).replace(/[\ud800-\udbff]$/, "")}…` : s;
}
/** It can be sent, and reads as what it is. */
const honest = (s: string, most: number) => s.length <= most && s === plain(s) && s === s.trim() && !/[\n\t]|\p{Cs}/u.test(s);
/** A project as the desktop names it: its folder, from the projects folder on. */
export const isProject = (x: unknown): x is string => typeof x === "string" && x.startsWith("/") && honest(x, 1000);
