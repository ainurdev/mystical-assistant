/**
 * The week as text for the phone's share sheet, and the review a person sees first.
 *
 * What is reviewed is the text itself, and that same string is what `confirm` hands over. The book
 * is asked again right then: if the desktop, the week, the figures, their age or this phone's
 * access are no longer what was reviewed, nothing is shared and the review closes.
 *
 * Names leave the phone here, so they are stricter than on screen. Every row has a number, which
 * tells two "api" apart without their folders, and a name shaped like a path or an address is left
 * out. No name can add a column or a line, or start a formula where the text is pasted.
 */
import type { UsageBook } from "./book.ts";
import { plain, type Week } from "./client.ts";
import { full, span, stamp, topProjects, weekName } from "./words.ts";

export interface ShareAsk {
  /** `state` as the app's machine has it. Anything but "online": the figures are the last known. */
  machine: { id: string; name: string; state?: string };
  which: "this" | "last";
  names?: Record<string, string>;
}
export interface Review {
  /** Exactly what is shared. */
  readonly text: string;
  readonly projects: number;
  readonly lastKnown: boolean;
}
export type Closed = "changed" | "access" | "left";
export interface WeekShare {
  get(): { review: Review | null; closed: Closed | null };
  subscribe(changed: () => void): () => void;
  /** Listens to the book while the tab is there. The way back closes a review that is open. */
  watch(): () => void;
  open(ask: ShareAsk): void;
  /** The screen shows something else now. Closes a review that no longer fits. */
  update(ask: ShareAsk): void;
  cancel(): void;
  /** The app is no longer in front. */
  left(): void;
  /** A person tapped Share under the review. False: it no longer held, and nothing was shared. */
  confirm(ask: ShareAsk): boolean;
}

/** A name that says where something is, or whose: "/home/you/x", "C:\x", "~x", "-home-you-x", "%2Fhome", "you@host". */
const TELLS = /[/\\\u2044\u2215\u29f8\u29f9]|^\s*~|^\s*[a-z]:|^\s*-[^-\s]+-|%2f|%5c|\S@\S/i;
/** One name on one line in one column, or null when it had better stay here. */
export function sharedName(x: string): string | null {
  const s = plain(x.normalize("NFKC"), 400).replace(/[\u00ad\u200c\u200d\u2060-\u2064]/g, "");
  if (TELLS.test(s)) return null;
  // Of ASCII only what a name needs. The rest separates columns, marks up or starts a formula.
  const kept = s.replace(/[\u0000-\u007f]/g, (c) => (/[A-Za-z0-9 ._&'()+-]/.test(c) ? c : " ")).replace(/\s+/g, " ").replace(/^[ ._&'()+-]+/, "").trim();
  return plain(kept, 60) || null;
}
const rowName = (key: string, given: Record<string, string>): string => {
  if (!key.split("/").some(Boolean)) return "No project";
  // Only what stands after the last slash: with nothing there, the folder above it is a path's, not a name.
  return sharedName((Object.hasOwn(given, key) && given[key]) || key.slice(key.lastIndexOf("/") + 1)) ?? "Unnamed project";
};

function textOf(w: Week, ask: ShareAsk, at: number | null, lastKnown: boolean): string {
  const n = (x: number | null, say = full) => (x === null ? "not known" : say(x)), read = at === null ? "" : `ead ${stamp(at)}`;
  return [`Week ${weekName(w)} on ${sharedName(ask.machine.name) ?? "a desktop"}`,
    lastKnown ? `LAST KNOWN${read && `, r${read}`}. It may have changed since.` : read && `R${read}`, "",
    "| Project | Agent time | Chats | Turns |", "|---|---:|---:|---:|",
    ...topProjects(w.projects, null).shown.map((p, i) => `| ${i + 1}. ${rowName(p.key, ask.names ?? {})} | ${n(p.seconds, span)} | ${n(p.chats)} | ${n(p.turns)} |`),
    `| Total | ${n(w.seconds, span)} | ${n(w.chats)} | ${n(w.turns)} |`].join("\n");
}

/** `send` opens the system's sheet. It gets the reviewed text and nothing else, once for each `confirm`. */
export function createWeekShare(book: UsageBook, send: (text: string) => void, now: () => number = Date.now): WeekShare {
  type Open = { ask: ShareAsk; week: Week; review: Review };
  let open: Open | null = null, seen: { review: Review | null; closed: Closed | null } = { review: null, closed: null };
  const heard = new Set<() => void>();
  const set = (next: Open | null, closed: Closed | null) => { open = next; seen = { review: next?.review ?? null, closed }; heard.forEach((f) => f()); };

  function make(ask: ShareAsk): Open | null {
    const u = book.get(ask.machine.id), slot = ask.which === "last" ? u.lastWeek : u.week, week = slot.value;
    if (u.level !== "admin" || !week || ask.machine.state === "removed") return null;
    const lastKnown = !slot.fresh || (ask.machine.state ?? "online") !== "online" || (ask.which === "this" && now() / 1000 >= week.until);
    return { ask, week, review: { text: textOf(week, ask, slot.at, lastKnown), projects: week.projects.length, lastKnown } };
  }
  /** Closes what no longer holds. */
  function holds(ask: ShareAsk): boolean {
    if (!open) return false;
    const next = make(ask);
    if (next && next.week === open.week && next.review.text === open.review.text && ask.machine.id === open.ask.machine.id && ask.which === open.ask.which) return true;
    set(null, next ? "changed" : "access");
    return false;
  }
  return {
    get: () => seen,
    subscribe(f) { heard.add(f); return () => { heard.delete(f); }; },
    watch() { const off = book.subscribe(() => { if (open) holds(open.ask); }); return () => { off(); if (open) set(null, null); }; },
    open(ask) { const next = make(ask); set(next, next ? null : "access"); },
    update(ask) { if (open) holds(ask); },
    cancel() { set(null, null); },
    left() { if (open) set(null, "left"); },
    confirm(ask) {
      if (!holds(ask)) return false;
      const { text } = open!.review;
      set(null, null);
      send(text);
      return true;
    },
  };
}
export const CLOSED: Record<Closed, string> = {
  changed: "The figures changed, so the review was closed. Nothing was shared.",
  access: "This phone can't see those figures now, so the review was closed. Nothing was shared.",
  left: "You left the app, so the review was closed. Nothing was shared.",
};
