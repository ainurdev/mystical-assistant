/* Git levels of chats and projects for the whole app: one client per desktop. No React, so
   contract/gitLevels/gitLevels.check.ts runs it against the mock. Make it once, outside render. */
import type { NodeLink } from "../../../shared/node/index.ts";
import { createGitLevelClient, type GitLevelClient, type GitLevelProblem } from "../../../shared/gitLevels/index.ts";

export interface Cut { readonly problem: GitLevelProblem }
export interface GitLevels {
  /** The same one until that desktop is cleared. */
  at(nodeId: string): GitLevelClient;
  /** One desktop's, or all with null: with every unpairing and every new pairing. */
  clear(nodeId: string | null): void;
  /**
   * Another part of the app heard that this phone may not see that desktop now: it was removed, its access was
   * lowered, or another machine answers. No answer from before counts, and what is shown goes until a person asks again.
   */
  deny(nodeId: string, problem: GitLevelProblem): void;
  /** The last `deny` there. The same object until the next one, so a page can tell what it read before it. */
  cut(nodeId: string): Cut | null;
  subscribe(f: () => void): () => void;
}

/** `link` is the app's guarded one. `deviceId` is this phone's own (`(await app.device()).deviceId`). */
export function createGitLevels({ link, deviceId }: { link: NodeLink; deviceId: () => Promise<string> }): GitLevels {
  const clients = new Map<string, GitLevelClient>(), cuts = new Map<string, Cut>(), subs = new Set<() => void>();
  const drop = (id: string) => { clients.get(id)?.close(); clients.delete(id); };
  return {
    at(nodeId) {
      let c = clients.get(nodeId);
      if (!c) clients.set(nodeId, c = createGitLevelClient(link, nodeId, deviceId));
      return c;
    },
    clear(nodeId) {
      for (const id of [...clients.keys(), ...cuts.keys()]) if (nodeId === null || id === nodeId) { drop(id); cuts.delete(id); }
      for (const f of [...subs]) f();
    },
    deny(nodeId, problem) { drop(nodeId); cuts.set(nodeId, { problem }); for (const f of [...subs]) f(); },
    cut: (nodeId) => cuts.get(nodeId) ?? null,
    subscribe(f) { subs.add(f); return () => { subs.delete(f); }; },
  };
}
