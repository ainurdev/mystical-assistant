/**
 * What one part's unsettled change means to another: a login turned off or on there (#83), an answer to a chat's usage
 * limit (#132), and a new Butler or a chat's role (#118). No React, and it asks no desktop anything.
 *
 * Only what the other's review rests on is held. While nobody knows whether a login is off, nobody can say what a chat goes
 * on with after its reset, or which login a new Butler gets. Keeping a chat stopped rests on none of it: the limits' client
 * lets that through whatever `limit` says. Nor does the way back from a Butler, which starts nothing. The desktop-wide wait
 * of Agent Tools isn't here: it is about settings of its own, and is kept with them (tools/tools.ts).
 *
 * A login's change can still arrive for as long as a desktop takes a signed request, also after the app was closed or the
 * person settled it on its page. `keepArrivals` notes that among #74's stored holds, under a key that is no chat's: so it has
 * their window, their storage and their end with the pairing, and holds no chat's messages. Which login it was isn't stored.
 * Once the window is over nothing of it can arrive, and every change is read and reviewed anew as always.
 *
 * shortcut: a profile's edit that isn't over holds a login's change too, since a hold of the whole desktop covers every key.
 */
import type { Role } from "../../../shared/butlerSetup/index.ts";
import type { KeptGuard } from "../../../shared/profiles/index.ts";
import type { Act, Arrivals } from "../../../shared/providers/index.ts";

export interface WaitsOptions {
  /** #74's `holds.blocked`. */
  held: (nodeId: string, chatId: string) => unknown;
  /** `controls.blocked`. */
  blocked: (nodeId: string, chatId?: string) => string | null;
  /** `providers.act`. */
  act: (nodeId: string) => Act | null;
  /** `keepArrivals(holds).may`. */
  arriving: (nodeId: string) => boolean;
  /** An answer to that chat's limit that may still arrive. */
  answering: (nodeId: string, chatId: string) => unknown;
}
export interface Waits {
  /** For the limits' `held`. */
  limit(nodeId: string, chatId: string): unknown;
  /** For the Butler setups' `blocked`. Without a chat: a new one. */
  role(nodeId: string, chatId?: string, to?: Role): string | null;
}

/** No chat has this id: theirs are letters, digits, - and _. */
const LOGINS = ":logins";
export function keepArrivals(holds: Pick<KeptGuard, "start" | "end" | "saved" | "blocked">): Arrivals {
  const at = (nodeId: string) => ({ nodeId, chatId: LOGINS });
  return {
    async start(nodeId) { holds.start(at(nodeId)); try { await holds.saved(); } catch (e) { holds.end({ ...at(nodeId), outcome: "unchanged" }); throw e; } },
    end(nodeId, unsure) { holds.end({ ...at(nodeId), outcome: unsure ? "unsure" : "unchanged" }); },
    // "look" is for a chat's own question: the window is over, and there is none to ask here.
    may: (nodeId) => holds.blocked(nodeId, LOGINS)?.state === "wait",
  };
}

export function createWaits({ held, blocked, act, arriving, answering }: WaitsOptions): Waits {
  const switching = (nodeId: string): boolean => { const phase = act(nodeId)?.phase; return phase === "sending" || phase === "unsure" || arriving(nodeId); };
  return {
    limit: (nodeId, chatId) => held(nodeId, chatId) ?? (switching(nodeId) || null),
    role(nodeId, chatId, to) {
      const why = blocked(nodeId, chatId);
      if (why !== null) return why;
      if (chatId === undefined) return switching(nodeId) ? "It isn't known yet whether a login there is off or on, so nobody can say which one a new Butler gets. Look at your last change under Providers and accounts, or wait a few minutes if none is shown there." : null;
      return to === "butler" && answering(nodeId, chatId) ? "An answer to this chat's usage limit may still arrive there, and could stop it as a Butler. Wait a few minutes, then look again." : null;
    },
  };
}
