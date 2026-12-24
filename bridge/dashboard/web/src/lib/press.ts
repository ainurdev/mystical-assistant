import { useReducer, useRef } from "react";
import type { CommandOf } from "./shellview";

/** A card's whole name. Its request id alone isn't one: an agent counts its own (`cx-1`, `acp-0`),
 *  so two jobs hold the same id, and a row can go from one to the other while it stays drawn. */
export const cardKey = (c: CommandOf): string => JSON.stringify([c.session, c.job, c.request]);

/** One answer per card: `press` is true once, and stays spent until that card's own send fails.
 *  Held per card, so a late reply about one never frees, or blocks, another. `draw` redraws the buttons. */
export function pressGuard(draw: () => void) {
  const sent = new Set<string>();
  return {
    has: (c: CommandOf) => sent.has(cardKey(c)),
    press: (c: CommandOf) => {
      if (sent.has(cardKey(c))) return false;   // asked of the set, so a second press before the first has drawn is caught too
      sent.add(cardKey(c));
      draw();
      return true;
    },
    failed: (c: CommandOf) => { if (sent.delete(cardKey(c))) draw(); },
  };
}

/** `pressGuard` for a row that answers cards (hud/Notifications.tsx, hud/TicketMap.tsx). */
export function usePresses() {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const guard = useRef<ReturnType<typeof pressGuard> | null>(null);
  return (guard.current ??= pressGuard(draw));
}
