/**
 * Whether what a desktop told this phone may be shown, where a lost access has to stay lost. Pure.
 *
 * A machine's `trouble` goes away with the next silence, and that says nothing about access. So once anything here heard
 * that a desktop doesn't let this phone in, or that another machine answers for it, it stays shut until that desktop itself
 * answered again with full access, or as much as the panel needs. Even then nothing is read by itself: a person asks for it anew ("ask").
 */
import { endsAccess, type Contact } from "../../../shared/deviceRuns/index.ts";
import type { Level } from "../../../shared/node/index.ts";

const LEVELS: readonly Level[] = ["run", "work", "admin"];
export const covers = (has: Level, needs: Level): boolean => LEVELS.indexOf(has) >= LEVELS.indexOf(needs);
/** Off its list or lowered, against another machine, a network or a clock in the way. */
export const accessGone = ({ desktop, problem }: Contact, needs: Level = "admin"): boolean =>
  (!!desktop && !covers(desktop.rights.level, needs)) || problem?.kind === "access" || problem?.kind === "not_paired" || (problem?.kind === "refused" && problem.why === "unpaired");
const barredFor = (needs: Level) => (c: Contact): boolean => accessGone(c, needs) || (!!c.problem && endsAccess(c.problem));

export interface Latch {
  /** "new": that desktop hasn't said yet what this phone may do. Silence shuts nothing by itself. */
  state(nodeId: string): "open" | "new" | "shut" | "ask";
  /** A request heard it before the lists did. True when it wasn't shut before. */
  shut(nodeId: string): boolean;
  /** Call when anything about that desktop changed. True when that shut it. */
  saw(nodeId: string): boolean;
  /** A person asks for it again. False while it is still shut. */
  enter(nodeId: string): boolean;
  forget(nodeId: string): void;
  subscribe(f: () => void): () => void;
  version(): number;
}

/** `contact`: the same object until that desktop is heard of again. `needs`: less access than that is a lost one. */
export function createLatch(contact: (nodeId: string) => Contact, needs: Level = "admin"): Latch {
  const barred = barredFor(needs), at = new Map<string, Contact>(), subs = new Set<() => void>();
  let version = 0;
  const tell = () => { version++; for (const f of [...subs]) f(); };
  const shut = (id: string) => { const first = !at.has(id); at.set(id, contact(id)); if (first) tell(); return first; };
  const state: Latch["state"] = (id) => {
    const now = contact(id), was = at.get(id);
    if (barred(now)) return "shut";
    if (was) return now !== was && !now.problem && now.desktop ? "ask" : "shut";
    return now.desktop ? "open" : "new";
  };
  return {
    state, shut,
    saw: (id) => barred(contact(id)) && shut(id),
    enter(id) { if (state(id) !== "ask") return state(id) === "open"; at.delete(id); tell(); return true; },
    forget(id) { if (at.delete(id)) tell(); },
    subscribe(f) { subs.add(f); return () => { subs.delete(f); }; },
    version: () => version,
  };
}
