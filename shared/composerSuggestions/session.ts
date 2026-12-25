/**
 * The list over one composer: what a press asked for, and whether its answer still belongs to what is typed.
 * No React and no clock, so the rules below run in a check.
 *
 *  - An answer counts only for the message, caret and gate it was asked at. While it is under way any
 *    letter drops it. Once it is there the same word may go on, which only makes the list shorter.
 *  - A suggestion goes in only when the field, the draft and the gate are, at that moment, what the list was made
 *    from. It goes in through the draft's own setter, as typing does, and nothing here sends, queues or opens.
 */
import type { FieldBox } from "./field.ts";
import { gateOf, type ChatView, type Gate } from "./gate.ts";
import type { Ask, ComposerSuggestions, Found, Why } from "./look.ts";
import type { Option } from "./options.ts";
import { insertAt, readSpot, sameSpot, type Spot } from "./spot.ts";

/** shared/sessions' ChatSession fits as it is. */
export interface DraftOwner { getSnapshot(): ChatView; setDraft(text: string): void }

/** One press on a "look", from its start to its answer. */
export type Look = { readonly key: string; readonly spot: Spot; readonly ask: Ask } & (
  | { readonly state: "looking" }
  | { readonly state: "found"; readonly found: Found }
  | { readonly state: "why"; readonly why: Why });

export interface Suggester {
  get(): Look | null;
  subscribe(changed: () => void): () => void;
  look(gate: Gate, spot: Spot, ask: Ask): Promise<void>;
  /** With every change of what is typed or of the gate. Drops what doesn't belong to it any more. */
  now(gate: Gate | null, spot: Spot | null): void;
  /** Its text, or null when something changed and nothing was done. */
  take(gate: Gate, spot: Spot, option: Option): { text: string; caret: number } | null;
  /** Closed by hand, or the app left the screen. */
  drop(): void;
}

/** Whether a look is still this word's. */
export const belongs = (l: Look, gate: Gate | null, spot: Spot | null): boolean => !!gate && !!spot && l.key === gate.key && sameSpot(l.spot, spot, l.state !== "looking");

export function createSuggester(o: { engine: Pick<ComposerSuggestions, "look">; chat: DraftOwner; box: Pick<FieldBox, "get" | "put"> }): Suggester {
  const heard = new Set<() => void>();
  let have: Look | null = null, turn = 0;
  const set = (next: Look | null) => { if (next === have) return; have = next; for (const h of [...heard]) h(); };
  const drop = () => { turn++; set(null); };
  /** What is typed at this moment, by the field and the draft both. */
  const live = (): { gate: Gate | null; spot: Spot | null } => {
    const view = o.chat.getSnapshot(), box = o.box.get();
    return { gate: gateOf(view), spot: box && box.text === view.draft.text ? readSpot(box) : null };
  };
  return {
    get: () => have,
    subscribe(changed) { heard.add(changed); return () => { heard.delete(changed); }; },
    async look(gate, spot, ask) {
      const at = live(), mine = ++turn, base = { key: gate.key, spot, ask };
      if (at.gate?.key !== gate.key || !at.spot || !sameSpot(spot, at.spot)) return set(null);
      set({ ...base, state: "looking" });
      const got = await o.engine.look(gate, ask, spot.word);
      if (mine !== turn) return;
      const then = live();
      if (then.gate?.key !== gate.key || !then.spot || !sameSpot(spot, then.spot)) return drop();
      set(got.ok ? { ...base, state: "found", found: got.value } : { ...base, state: "why", why: got.why });
    },
    now(gate, spot) { if (have && !belongs(have, gate, spot)) drop(); },
    take(gate, spot, option) {
      const at = live();
      if (at.gate?.key !== gate.key || !at.spot || !sameSpot(spot, at.spot)) return null;
      const next = insertAt(spot, option.put);
      o.chat.setDraft(next.text);
      if (o.chat.getSnapshot().draft.text !== next.text) return null;   // the session refused: a write began just now
      o.box.put(next.text, next.caret);
      drop();
      return next;
    },
    drop,
  };
}
