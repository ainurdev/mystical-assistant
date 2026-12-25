/**
 * From a found message to its place in the open chat. It starts with a person's press and only there, reads what
 * the chat itself would read, and keeps nothing: one jump at a time, in memory, gone when it lands or is let go.
 *
 * What names the message is its desktop, chat, turn and `seq`, by the same rules as a pin's (identity.ts). The words
 * of the message that was looked at only take away: a row that says something else is refused, and equal words prove nothing.
 *
 * A phone may hold less than its desktop. So a turn it doesn't know is asked for once, and older turns are read page
 * by page, JUMP_PAGES for each press. After that a person says whether to go on. A prompt is in the list of turns and not in
 * the pages, so once pages were read that list is read anew too: the desktop may have dropped the turn since.
 */
import type { MessageRef } from "../node/index.ts";
import { closedFor, placeOf, rowOf, type ChatRecord, type Closed, type PinKind, type PinRef, type Unfit } from "./identity.ts";

export const JUMP_PAGES = 5;
export type JumpWhy = Closed | Unfit | "moved" | "changed" | "gone" | "unseen" | "unclear" | "stuck";
export type JumpStep =
  | { k: "looking" }
  /** Its row is in the chat now. */
  | { k: "here"; ref: Pick<PinRef, "turn" | "seq"> }
  /** `turns` more to read before it. Nothing goes on by itself. */
  | { k: "further"; turns: number }
  | { k: "no"; why: JumpWhy };
export interface Jump { readonly id: number; readonly message: MessageRef; /** What the message said when it was looked at. */ readonly said: string; readonly step: JumpStep }

export interface Jumps {
  get(): Jump | null;
  subscribe(changed: () => void): () => void;
  /** A new one takes the place of the last. */
  ask(message: MessageRef, said: string): void;
  /** Only while `jump` is still the one. */
  step(jump: Jump, step: JumpStep): void;
  /** That one, or whichever there is. */
  end(jump?: Jump): void;
}
export function createJumps(): Jumps {
  const listeners = new Set<() => void>();
  let now: Jump | null = null, id = 0;
  const set = (next: Jump | null) => { if (next === now) return; now = next; for (const l of [...listeners]) l(); };
  return {
    get: () => now,
    subscribe(l) { listeners.add(l); return () => { listeners.delete(l); }; },
    ask(message, said) { set({ id: ++id, message, said, step: { k: "looking" } }); },
    step(jump, step) { if (now?.id === jump.id) set({ ...now, step }); },
    end(jump) { if (!jump || now?.id === jump.id) set(null); },
  };
}

const KINDS: readonly string[] = ["text", "result", "steer"] satisfies PinKind[];
/** Where it is by what the phone has read. It asks for nothing. */
export function placeFound(r: ChatRecord, project: string | null, m: MessageRef, said: string): Exclude<JumpStep, { k: "looking" }> {
  const no = (why: JumpWhy): JumpStep & { k: "no" } => ({ k: "no", why });
  if (r.nodeId !== m.nodeId || r.chatId !== m.chatId || (m.project && project && m.project !== project)) return no("moved");
  const closed = closedFor(r);
  if (closed) return no(closed);
  const type = m.seq === null ? "prompt" : r.stored.find((e) => e.seq === m.seq)?.type ?? "text", ref = { turn: m.turnId, seq: m.seq };
  if (m.seq !== null && !KINDS.includes(type)) return no("unclear");
  const place = placeOf(r, { ...ref, kind: type as PinKind, at: null, files: 0 });
  switch (place.at) {
    case "here": return rowOf(r, ref)?.text?.trim() === said.trim() ? { k: "here", ref } : no("changed");
    case "older": return { k: "further", turns: place.turns };
    case "unfit": return no(place.why);
    case "unread": return no("gone"); // the chat is open, and has no turn at all
    default: return no(place.at);
  }
}

/** The open chat, asked anew at each step: its access can go while a page is on its way. */
export interface JumpChat {
  record(): ChatRecord | null;
  project(): string | null;
  /** ChatSession.open and loadOlder: the chat's own reads. */
  read(): Promise<void>;
  loadOlder(): Promise<void>;
  /** The chat is reading older turns already. */
  loading(): boolean;
  changed(): Promise<void>;
}
/** Null: `on` said that nobody waits for it any more. */
export async function findMessage(chat: JumpChat, m: MessageRef, said: string, on: () => boolean): Promise<JumpStep | null> {
  for (let pages = 0, asked = false; on();) {
    const r = chat.record();
    if (!r) return { k: "no", why: "unread" };
    const at = placeFound(r, chat.project(), m, said);
    if (at.k === "no" && at.why === "gone" && !asked && r.online) { asked = true; await chat.read(); continue; } // newer than what was read
    if (at.k === "here" && m.seq === null && pages && !asked && r.online) { asked = true; await chat.read(); continue; }
    if (at.k !== "further") return at;
    if (chat.loading()) { await chat.changed(); continue; }
    if (pages++ === JUMP_PAGES) return at;
    const had = r.stored.length;
    await chat.loadOlder();
    if (on() && !chat.loading() && chat.record()?.stored.length === had) return { k: "no", why: "stuck" };
  }
  return null;
}

const WHY: Record<JumpWhy, (desktop: string) => string> = {
  unread: () => "This phone can't read this chat now, so it can't go to that message.",
  received: () => "This is a teammate's chat. It is read on the desktop itself.",
  other_machine: (d) => `This is a copy of another machine's chat, so ${d} can't say where that message is. Look at it on that machine.`,
  level: (d) => `Going to a found message needs full access on ${d}.`,
  unplaced: (d) => `This phone doesn't know this kind of chat. Look at the message on ${d}.`,
  numbered: (d) => `This turn was made in an editor or a terminal, and ${d} counts its messages anew each time. This phone can't be sure which one was found. Look at it on ${d}.`,
  twice: (d) => `This turn says the same thing more than once, so it isn't certain which one was found. Look at it on ${d}.`,
  open: () => "That turn still runs, or its record isn't here yet. Try again when it is over.",
  unproven: (d) => `Nothing on record proves that this is the agent's message and not an error's words. Look at it on ${d}.`,
  report: (d) => `A device run's report isn't shown on the phone. Look at it on ${d}.`,
  older: () => "This phone hasn't read that turn yet.",
  moved: () => "The chat isn't where it was when this was found. Search again.",
  changed: () => "That message isn't as it was when you looked at it. Search again.",
  gone: () => "That message isn't in the chat any more.",
  unseen: (d) => `This phone has no row for that message. Look at it on ${d}.`,
  unclear: (d) => `What stands there now isn't what was found. Look at it on ${d}.`,
  stuck: (d) => `The earlier messages weren't read from ${d}, so that message isn't here yet.`,
};
const turns = (n: number) => (n === 1 ? "1 turn" : `${n} turns`);
export function sayJump(step: JumpStep, desktop: string): string {
  switch (step.k) {
    case "looking": case "here": return "Going to the found message…";
    case "further": return `It is ${turns(step.turns)} before what this phone has read.`;
    case "no": return WHY[step.why](desktop);
  }
}
/** Its row is there and couldn't be brought into view. */
export const LOST = "The found message is in the chat, but this phone couldn't scroll to it.";
/** Whether a press can tell something new without a new search. */
export const canJumpAgain = (step: JumpStep): boolean => step.k === "further" || (step.k === "no" && (step.why === "stuck" || step.why === "open"));
