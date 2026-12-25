/* Automatic compaction for the whole app: one client per desktop, so a lost answer is still known when its page is opened
   again. No React, so contract/autoCompact/autoCompact.check.ts runs it against the mock. Make it once, outside render. */
import type { NodeLink } from "../../../shared/node/index.ts";
import { createAutoCompactClient, type AutoCompactClient, type Blocked } from "../../../shared/autoCompact/index.ts";

export interface AutoCompact {
  /** The same one until that desktop is cleared. */
  at(nodeId: string): AutoCompactClient;
  /** This phone was shut out there, or lowered: no review from before counts. A lost answer stays in doubt. */
  leave(nodeId: string): void;
  /** One desktop's, or all with null: with every unpairing and every new pairing. */
  clear(nodeId: string | null): void;
}

/** `link` is the app's guarded one. `blocked` is its `controls.blocked`: while a change of a chat's agent or login from here is in doubt, nobody can say whose login a review names. */
export function createAutoCompact({ link, blocked }: { link: NodeLink; blocked: Blocked }): AutoCompact {
  const clients = new Map<string, AutoCompactClient>();
  return {
    at(nodeId) {
      let c = clients.get(nodeId);
      if (!c) clients.set(nodeId, c = createAutoCompactClient(link, nodeId, blocked));
      return c;
    },
    leave(nodeId) { clients.get(nodeId)?.leave(); },
    clear(nodeId) { for (const [id, c] of [...clients]) if (nodeId === null || id === nodeId) { c.close(); clients.delete(id); } },
  };
}
