// Asking a turn to show one of its events. The turn may not be mounted yet (the
// transcript is virtualized, and a search can land on a turn still being paged in), so
// the request waits here until its RunStream takes it, opens whatever folds hold the row
// and clears it.
import { useSyncExternalStore } from "react";

type Ask = { turn: string; seq: number };
let ask: Ask | null = null;
const subs = new Set<() => void>();

/** A prompt jump also supersedes any event still waiting on an older page. */
export function requestReveal(turn: string, seq?: number | null): string | undefined {
  ask = seq == null ? null : { turn, seq };
  subs.forEach((f) => f());
  return seq == null ? undefined : revealKey(0, seq);
}

export function clearReveal(a: Ask): void {
  if (ask !== a) return;
  ask = null;
  subs.forEach((f) => f());
}

function subscribe(f: () => void) {
  subs.add(f);
  return () => { subs.delete(f); };
}

/** The waiting ask for this turn, or null. */
export function useRevealAsk(turn: string): Ask | null {
  return useSyncExternalStore(subscribe, () => (ask?.turn === turn ? ask : null));
}

/** The anchor a revealed row wears (lib/checkpoints ckId's key). */
export const revealKey = (i: number, seq?: number) => (seq != null ? `s${seq}` : `ev${i}`);

/** The words a search sent you to, up until something replaces them: another search hit,
 *  any other jump, another chat, a changed query, Escape. Unlike an ask it stays, so a row
 *  scrolled out of the virtualized list and back opens and lights again. `seq` null is the
 *  turn's own prompt; `n` tells the same hit picked twice apart. */
export type Find = { session: string; turn: string; seq: number | null; q: string; n: number };
let find: Find | null = null;
let finds = 0;

export function setFind(f: Omit<Find, "n">): Find {
  ask = null;
  find = { ...f, n: ++finds };
  subs.forEach((s) => s());
  return find;
}

export function clearFind(): void {
  if (!find) return;
  find = null;
  subs.forEach((f) => f());
}

export const getFind = (): Find | null => find;
export const onFind = subscribe;

/** The find that names this turn's prompt, or one of its events; null otherwise. */
export function useFind(turn: string, what: "prompt" | "event"): Find | null {
  return useSyncExternalStore(subscribe, () => (find?.turn === turn && (find.seq == null) === (what === "prompt") ? find : null));
}

/** A message in any chat, opened at its place. App takes it: the chat may not be on screen yet. */
export function openPassage(session: string, turn: string, seq: number | null): void {
  window.dispatchEvent(new CustomEvent("hud:open-passage", { detail: { session, turn, seq } }));
}
