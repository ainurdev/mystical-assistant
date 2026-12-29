/** When Usage and the compact page may ask a desktop anything, and when what was read of it goes. No React. */
import { endsAccess } from "../../../shared/deviceRuns/index.ts";
import type { Level, NodeLink, Problem } from "../../../shared/node/index.ts";
import type { Snapshot } from "../../../shared/sessions/index.ts";
import type { Desktops } from "../data/desktops";
import { troubleOf } from "../data/rows.ts";

export interface Access {
  /** A refusal, a removed phone or another machine at the address, until the lists were let in again. Silence after it doesn't end it; silence alone never begins it. */
  locked(id: string): Problem | null;
  /** The same, or an access known to be less than full. */
  barred(id: string): Problem | null;
}

/** What the lists learn of this phone's access counts here too, on screen or not. `lost` may come more than once for one lockout. */
export function followAccess(desktops: Pick<Desktops, "data" | "level" | "contact" | "subscribe">, on: { lost(id: string): void; level(id: string, level: Level): void }): Access {
  const levels = new Map<string, Level>(), locks = new Map<string, Problem>();
  const locked = (id: string): Problem | null => { const { problem } = desktops.contact(id); return problem && endsAccess(problem) ? problem : locks.get(id) ?? null; };
  desktops.subscribe(() => {
    const { machines } = desktops.data();
    for (const m of [levels, locks]) for (const id of [...m.keys()]) if (!machines.some((x) => x.id === id)) m.delete(id);
    for (const { id } of machines) {
      const level = desktops.level(id), { problem } = desktops.contact(id);
      if (!problem) locks.delete(id); else if (endsAccess(problem)) locks.set(id, problem);
      if (locks.has(id)) { levels.delete(id); on.lost(id); }
      // Only a change: a part may have learned of a newer one itself.
      else if (level && levels.get(id) !== level) { levels.set(id, level); on.level(id, level); }
    }
  });
  return { locked, barred(id) { const level = desktops.level(id); return locked(id) ?? (level && level !== "admin" ? { kind: "access", message: `this phone's access there is "${level}"` } : null); } };
}

/** The same connection, over which nothing leaves for a desktop that is shut, and no answer to a read comes in from one. A write that had left still tells how it ended. */
export function whileLetIn(link: NodeLink, shut: (id: string) => unknown): NodeLink {
  const off = () => Promise.reject(Object.assign(new Error("this phone isn't let in there now"), { code: "not_sent" }));
  return { async request(r) {
    if (shut(r.nodeId)) return off();
    const got = await link.request(r);
    return r.method === "GET" && shut(r.nodeId) ? off() : got;
  } };
}

/** Why no usage is shown for the open chat, or null. After mere silence the figures stay, as the last known. */
export function figuresShut(name: string, lock: Problem | null, now: Pick<Snapshot, "access" | "received"> | null): string | null {
  if (lock) return `${troubleOf(lock).trouble ?? `${name} doesn't let this phone in now`}. Nothing of ${name}'s usage is shown.`;
  if (!now || now.access === "unknown") return `${name} hasn't said yet what this phone may read here.`;
  if (now.received || now.access === "received") return "This chat isn't yours, so no usage is shown beside it.";
  return now.access === "none" ? `${name} doesn't show this phone that chat.` : null;
}
