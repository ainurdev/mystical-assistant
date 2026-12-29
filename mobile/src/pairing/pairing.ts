/* The pairing part of the app, made once above the screens like the lists' data. Give it the same
   `Mystical` the rest uses: over the native module, or in development over the mock. */
import type { Mystical, PairedNode } from "../../../shared/node/index.ts";
import { createConnections, type Connections } from "./connections.ts";
import { createPair, type Pair } from "./pair.ts";
import { createStore, type Store } from "./store.ts";

export interface PairingParts {
  app: Mystical;
  /** NodeLinkModule.forgetAll. The way out when secure storage can't be read any more. */
  forgetAll?: () => Promise<void>;
  /**
   * A fresh pairing, `again` when this phone held one for that desktop before. Either way drop
   * every chat, cache and job kept for `node.id` first, then read the lists: what was kept
   * belongs to another pairing.
   */
  onPaired: (node: PairedNode, again: boolean) => void;
  /** Its address changed; the pairing and what is kept of it stay. Read it again. */
  onMoved: (nodeId: string) => void;
  /** The person had this phone forget it: erase what is kept of it. Null: of every desktop. */
  onForgotten: (nodeId: string | null) => void;
}

/** "broken": secure storage holds pairings and can't open them. "failed": and erasing them failed. */
export type VaultState = "ok" | "broken" | "erasing" | "failed";

export interface Pairing {
  pair: Pair;
  connections: Connections;
  vault: Store<VaultState> & { check(): Promise<void>; eraseAll?: () => Promise<void> };
}

export function createPairing({ app, forgetAll, onPaired, onMoved, onForgotten }: PairingParts): Pairing {
  const connections = createConnections(app, { changed: onMoved, forgotten: onForgotten });
  const vault = createStore<VaultState>("ok");
  return {
    connections,
    pair: createPair(app, (node, again) => { connections.drop(node.id); onPaired(node, again); }),
    vault: {
      get: vault.get, subscribe: vault.subscribe,
      async check() {
        if (vault.get() === "erasing") return;
        const is = await app.machines().then(() => "ok" as const, () => "broken" as const);
        if (vault.get() !== "erasing") vault.set(is);
      },
      ...(forgetAll ? { async eraseAll() {
        if (vault.get() === "erasing") return;
        vault.set("erasing");
        try { await forgetAll(); } catch { return vault.set("failed"); }
        connections.drop();
        vault.set("ok");
        onForgotten(null);
      } } : {}),
    },
  };
}
