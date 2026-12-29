/** What a row says. Plain data with no function in it, so it can be compared and kept (fold.ts keepSame). */
import type { RunEvent } from "../node/index.ts";

/**
 * How the thing a row is about stands, as far as the desktop recorded it.
 * waiting: for a person's answer, and nothing else. refused: somebody or a rule said no, so it didn't happen.
 * failed: it was tried. stopped: ended before its end. unknown: no record says how it went, which is
 * never shown as done. none: there is nothing to go well or badly.
 */
export type Outcome = "none" | "waiting" | "running" | "ok" | "refused" | "failed" | "stopped" | "unknown";

/** Whose own screen or card can stand in for a row (see SlotKind in contract/eventRows/README.md). */
export type SlotKind = "data" | "design" | "figure" | "offer" | "spinoffs" | "recommendations" | "delegation" | "merge" | "limit" | "background";
export type EventKind = SlotKind | "plan" | "proposal" | "checks" | "report" | "rule" | "retry" | "resume" | "switch" | "divider"
  | "butler" | "browser" | "computer" | "secret" | "message" | "step" | "unknown" | "partial";

export interface Item { text: string; mark?: "done" | "now" | "bad" }
/** A longer text behind the row. `cut`: there was more than is kept here. */
export interface Part { label?: string; text: string; mono?: true; cut?: true }

export interface EventRow {
  /** `<turn>:<place in the turn>`, as every row of shared/sessions has. It stays while the turn grows. */
  key: string;
  turn: string;
  kind: EventKind;
  outcome: Outcome;
  title: string;
  /** The outcome in a word or two, always there when it isn't "none": a colour alone says nothing to many. */
  word?: string;
  note?: string;
  /** The first line of what is behind a shut row. */
  tease?: string;
  /** Short lines. A shut row shows the first few. */
  items?: Item[];
  parts?: Part[];
  progress?: { done: number; total: number };
  /** Epoch seconds at which a limit ends. */
  until?: number;
  /** Another chat on the same desktop. */
  chat?: string;
  /** A line between other rows, rather than a card. */
  quiet?: true;
  /** For the owner of `kind`: the very object that came, with every field it had, never a copy. Only on a
   *  SlotKind row, in memory, and not to be drawn, logged or stored: it can hold more than a row says. */
  event?: RunEvent;
}

const SLOTS: ReadonlySet<string> = new Set<SlotKind>(["data", "design", "figure", "offer", "spinoffs", "recommendations", "delegation", "merge", "limit", "background"]);
export const isSlot = (kind: EventKind): kind is SlotKind => SLOTS.has(kind);

/** How many of `items` a shut row shows. */
export const SHOWN = 3;
export const opens = (r: EventRow): boolean => !!r.parts?.length || (r.items?.length ?? 0) > SHOWN || !!r.chat;

/** All a row says, for a search in the chat and for a screen reader's label. `whole`: with what is behind it. */
export function textOf(r: EventRow, whole = false): string {
  return [r.title, r.word, r.note, whole ? "" : r.tease, ...(r.items ?? []).slice(0, whole ? undefined : SHOWN).map((i) => i.text),
    ...(whole ? (r.parts ?? []).map((p) => p.text) : [])].filter(Boolean).join(whole ? "\n" : ", ");
}
