/**
 * The rows on screen as text for the phone's share sheet, and the review a person sees first.
 *
 * As with the week's text (shared/usage/share.ts): what is reviewed is the text itself, and that same
 * string is what `confirm` hands over. It is made again right then, and if the view, its rows, the
 * chat, the desktop or this phone's access are no longer what was reviewed, nothing is shared.
 *
 * Only what is on screen goes along: a search leaves the other rows out. Text that says where
 * something is on somebody's computer loses its folders, a link loses what stands after its "?", and
 * no cell can start a formula or add a column where the text is pasted. What is written as plain words stays:
 * PLAIN says so on the review, which shows all of the text.
 */
import type { Col, Row } from "./gen/dataview.ts";
import { shownWords, type Shown } from "./sheet.ts";

export type Format = "csv" | "tabs";
export interface ShareAsk {
  machine: { id: string; name: string; state?: string };
  /** This phone may still read what the rows came from. */
  readable: boolean;
  /** The chat and the view, so another one never stands in for the one reviewed. */
  from: string;
  title: string;
  shown: Shown;
  format: Format;
}
/** All that is handed over. The name says nothing about the view. */
export interface Payload { readonly text: string; readonly mime: "text/csv" | "text/plain"; readonly name: "view.csv" | "view.txt" }
export interface Review {
  readonly payload: Payload;
  readonly title: string;
  readonly desktop: string;
  /** "3 of 40 rows, by Cost, high to low, 6 columns". */
  readonly scope: string;
  /** What was changed or left out on the way, in words. */
  readonly notes: string[];
}
export type Closed = "changed" | "access" | "left" | "empty" | "big";

/** An intent on Android holds about a megabyte, two bytes for each character. */
export const MOST_SHARED = 200_000;

// A folder's name may have spaces in it when a separator follows and it has no dot: "/home/kim/My Project/a.ts".
const FOLDER = String.raw`(?:[^\s"'\x60,;:)\]}<>|/\\.]+(?: [^\s"'\x60,;:)\]}<>|/\\.]+){1,4}(?=[/\\])|[^\s"'\x60,;:)\]}<>|/\\]+)`;
// Any folder may be the first: "/work/kim/a.ts". So "/api/orders/5" is cut as well, which the review shows. After a ":" only an address goes on with "//".
const HOME = new RegExp(String.raw`(?<![\w./~-])(?<!:(?=//))(?:file://)?(?:/${FOLDER}(?:/+${FOLDER})+/?|~(?:[a-z_][\w.-]*)?(?:/+${FOLDER})+/?|[a-z]:(?:[/\\]+${FOLDER})+[/\\]?|\\\\${FOLDER}(?:[/\\]+${FOLDER})*[/\\]?)`, "gi");
// A person's own folder, whose name may have spaces: "C:\Users\Kim Jones", "/Users/kim j. jones/a.ts".
const USERS = String.raw`((?:file://)?(?:/(?:[Hh][Oo][Mm][Ee]|[Uu][Ss][Ee][Rr][Ss])|[A-Za-z]:[/\\]+(?:[Uu][Ss][Ee][Rr][Ss]|[Dd]ocuments and [Ss]ettings))[/\\]+)`, NAME = String.raw`[^\s/\\"'\x60,;:)\]}<>|]+`;
const INNER = new RegExp(String.raw`${USERS}${NAME}(?: ${NAME}){1,3}(?=[/\\])`, "gu");
// At its very end nothing tells a name from the words after it: more words with a capital go, and up to two of any kind where the cell or a clause ends.
const LAST = new RegExp(String.raw`${USERS}${NAME}(?:(?: \p{Lu}[\p{L}\p{M}\p{N}.'-]*){1,3}|(?: [\p{L}\p{M}\p{N}.'-]+){1,2}(?=\s*(?:$|[,;"'\x60)\]}|])))(?![^\s]*[/\\])`, "gu");
/** "/home/kim/shop/a.ts" reads "…/a.ts". A path inside a project stays: it is what the view is about. */
export const shortPaths = (s: string): string => s.replace(INNER, "$1_").replace(LAST, "…").replace(HOME, (p) => {
  const parts = p.replace(/^file:\/\//i, "").split(/[\\/]+/).filter(Boolean), last = parts.at(-1) ?? "";
  // "/home/kim" alone ends in a person's name.
  return /^(?:\/(?:home|users)\/[^/]+|[a-z]:[\\/]users[\\/][^\\/]+)$/i.test(p.replace(/^file:\/\//i, "").replace(/[\\/]+$/, "")) || !last || last === "~" ? "…" : `…/${last}`;
});
/** Every web address in it, also one inside a sentence, without a name, a password, or what follows "?" or "#". */
const bareLinks = (s: string): string => s.replace(/https?:\/\/[^\s"'<>]+/gi, (u) => u.replace(/^(https?:\/\/)[^/?#]*@/i, "$1").replace(/[?#].*$/s, ""));

// Also the wide forms, which a spreadsheet may read as the plain ones, and after marks nobody sees.
const FORMULA = /^[\s\u00ad\u200b-\u200d\u2060-\u2064\ufeff]*[=+\-@\uff1d\uff0b\uff0d\uff20]/;
// Where ";" separates, as in much of Europe, the rest of a cell starts a new one.
const INSIDE = /(;[\s"]*)(?=[=+\-@\uff1d\uff0b\uff0d\uff20])/g;

function table(shown: Shown, format: Format): { text: string; notes: string[] } {
  const did = { paths: 0, links: 0, formulas: 0 };
  const cell = (v: Row[string] | undefined, c?: Col): string => {
    if (v === null || v === undefined) return "";
    if (typeof v === "number") return String(v);
    let s = v;
    const bare = bareLinks(s), short = c?.type === "link" ? bare : shortPaths(bare);
    if (bare !== s) did.links++;
    if (short !== bare) did.paths++;
    s = short;
    s = s.replace(/[\t\r\n\u2028\u2029]+/g, " ");
    // Pasted with tabs, a cell that starts with a quote is unwrapped, or runs on into the next cells.
    const safe = (FORMULA.test(s) || (format === "tabs" && /^\s*"/.test(s)) ? `'${s}` : s).replace(INSIDE, "$1'");
    if (safe !== s) did.formulas++;
    return format === "csv" && /[",;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const sep = format === "csv" ? "," : "\t";
  const text = [shown.columns.map((c) => cell(c.label)).join(sep), ...shown.rows.map((r) => shown.columns.map((c) => cell(r[c.key], c)).join(sep))].join("\n");
  const cells = (n: number) => (n === 1 ? "1 cell" : `${n} cells`);
  return { text, notes: [
    ...(did.paths ? [`${cells(did.paths)} said where something is on a computer. Only the last part of it is kept.`] : []),
    ...(did.links ? [`${cells(did.links)} had a link. It lost what follows the address, which can hold a key.`] : []),
    ...(did.formulas ? [`${cells(did.formulas)} got a ' so a spreadsheet takes it as plain text.`] : []),
  ] };
}

export function reviewOf(ask: ShareAsk): Review {
  const { text, notes } = table(ask.shown, ask.format), q = ask.shown.ask.q.trim(), cols = ask.shown.columns.length;
  return {
    payload: ask.format === "csv" ? { text, mime: "text/csv", name: "view.csv" } : { text, mime: "text/plain", name: "view.txt" },
    title: ask.title, desktop: ask.machine.name, scope: `${shownWords(ask.shown)}, ${cols} ${cols === 1 ? "column" : "columns"}`,
    notes: [...(q ? [`Only rows with “${q}”. The others stay here.`] : []), ...(Object.keys(ask.shown.totals).length ? ["Totals aren't in it, as in the desktop's export."] : []), ...notes],
  };
}

export interface ViewShare {
  get(): { review: Review | null; closed: Closed | null };
  subscribe(changed: () => void): () => void;
  open(ask: ShareAsk): void;
  /** The screen shows something else now. Closes a review that no longer fits. */
  update(ask: ShareAsk): void;
  cancel(): void;
  /** The app is no longer in front, or the screen went. */
  left(): void;
  /** A person tapped Share under the review. False: it no longer held, and nothing was shared. */
  confirm(ask: ShareAsk): boolean;
}
/** `send` opens the system's sheet. It gets the reviewed payload and nothing else, once for each `confirm`. */
export function createViewShare(send: (payload: Payload) => void): ViewShare {
  let open: { ask: ShareAsk; review: Review } | null = null, seen: ReturnType<ViewShare["get"]> = { review: null, closed: null };
  const heard = new Set<() => void>();
  const set = (next: typeof open, closed: Closed | null) => { open = next; seen = { review: next?.review ?? null, closed }; heard.forEach((f) => f()); };
  const allowed = (a: ShareAsk) => a.readable && a.machine.state !== "removed";
  const same = (a: ShareAsk, b: ShareAsk) => a.machine.id === b.machine.id && a.from === b.from && a.format === b.format && a.title === b.title;
  function holds(ask: ShareAsk): boolean {
    if (!open) return false;
    if (!allowed(ask)) { set(null, "access"); return false; }
    const now = same(ask, open.ask) ? reviewOf(ask) : null;
    if (now && now.payload.text === open.review.payload.text && now.scope === open.review.scope) return true;
    set(null, "changed");
    return false;
  }
  return {
    get: () => seen,
    subscribe(f) { heard.add(f); return () => { heard.delete(f); }; },
    open(ask) {
      if (!allowed(ask)) return set(null, "access");
      if (!ask.shown.rows.length) return set(null, "empty");
      const review = reviewOf(ask);
      set(review.payload.text.length > MOST_SHARED ? null : { ask, review }, review.payload.text.length > MOST_SHARED ? "big" : null);
    },
    update(ask) {
      // Nothing it is made of changed: don't write out 5,000 rows again for each drawing.
      if (open && !(allowed(ask) && same(ask, open.ask) && ask.shown === open.ask.shown)) holds(ask);
    },
    cancel() { set(null, null); },
    left() { if (open) set(null, "left"); },
    confirm(ask) {
      if (!holds(ask)) return false;
      const { payload } = open!.review;
      set(null, null);
      send(payload);
      return true;
    },
  };
}
/** Above every review: no rule here knows what a word means. */
export const PLAIN = "This is plain text. It may still hold private details, such as names, figures, or a secret in a sentence. Read all of it first.";
export const CLOSED: Record<Closed, string> = {
  changed: "The rows changed, so the review was closed. Nothing was shared.",
  access: "This phone can't read that view now, so the review was closed. Nothing was shared.",
  left: "You left the app, so the review was closed. Nothing was shared.",
  empty: "There are no rows to share.",
  big: "That is too much for the share sheet. Search first, and share the rows you need.",
};
