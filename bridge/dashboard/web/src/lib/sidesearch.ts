/** The sidebar's search box (components/hud/SessionsPanel): what a typed needle matches, and
 *  the suggestions under the box.
 *
 *  A chat matches by its title and branch, and by its project's name and path, so typing a
 *  project's name lists that project's chats. A project head matches by its name, its key
 *  (the rel, "@<node>/<path>" for another machine's) and its folder on disk (`pathOf`, the
 *  head's hover), so a project with no chat in it still turns up.
 *
 *  Suggestions rank the same way a launcher does: the name starting with the needle first,
 *  then a word of it starting with it ("app" finds "finance-app"), then anywhere in the name,
 *  then only in the path. Ties keep the order given. What the transcripts say is the bridge's
 *  (GET /local/chats-search, bridge/chat_search.search): asked only from TRANSCRIPT_MIN letters
 *  on, after typing rests, because a two-letter grep matches nearly every chat.
 *
 *  Pure, for the panel and its check. */

/** A row of GET /local/chats-search. `turn`, `kind` and `seq` say which message it is
 *  (seq null: the turn's prompt); a bridge from before them leaves all three out. */
export type SaidHit = { session_id: string; title: string; project: string; at: number; snippet: string;
  turn?: string; kind?: "prompt" | "text" | "result" | "steer"; seq?: number | null };

/** What picking a hit asks the chat to show, or null when the bridge didn't say where it is. */
export const hitTarget = (h: SaidHit, q: string): { turn: string; seq: number | null; q: string } | null =>
  h.turn ? { turn: h.turn, seq: h.seq ?? null, q } : null;

export const TRANSCRIPT_MIN = 3;
export const TRANSCRIPT_DEBOUNCE_MS = 250;

/** How well `q` (already lower-cased) fits: 0 best, -1 no match. */
export function fit(name: string, path: string, q: string): number {
  if (!q) return -1;
  const n = name.toLowerCase();
  if (n.startsWith(q)) return 0;
  const i = n.indexOf(q);
  if (i > 0 && /[\s/._\-@]/.test(n[i - 1])) return 1;
  if (i > 0) return 2;
  return path.toLowerCase().includes(q) ? 3 : -1;
}

/** The text a project matches on: its name, key and folder. */
export const projectHay = (name: string, rel: string, path?: string | null): string =>
  `${name}\n${rel}\n${path ?? ""}`.toLowerCase();

/** Whether a chat matches: title, branch, or its project's hay (projectHay). */
export function chatMatches(q: string, title: string | null | undefined, branch: string, projHay: string): boolean {
  if (!q) return true;
  return `${title ?? ""}\n${branch}`.toLowerCase().includes(q) || projHay.includes(q);
}

/** The best `max` of `items` for `q`, by fit over (name, path); order kept within a fit. */
export function rank<T>(items: readonly T[], q: string, name: (t: T) => string, path: (t: T) => string, max: number): T[] {
  const scored: { t: T; s: number; i: number }[] = [];
  items.forEach((t, i) => { const s = fit(name(t), path(t), q); if (s >= 0) scored.push({ t, s, i }); });
  return scored.sort((a, b) => a.s - b.s || a.i - b.i).slice(0, max).map((x) => x.t);
}

/** The next highlighted suggestion for an arrow key, wrapping; -1 (none) steps to the ends. */
export function stepPick(at: number, n: number, d: 1 | -1): number {
  if (n <= 0) return -1;
  if (at < 0) return d > 0 ? 0 : n - 1;
  return (at + d + n) % n;
}
