/**
 * What must outlive a screen: drafts, and what was sent and not answered yet.
 *
 * One for the app, made outside every screen, in memory. A draft belongs to one desktop and one
 * automation there, and is never offered to another. While something was sent for an automation
 * and nobody knows what became of it, nothing else goes out for that one, until a person has
 * looked and says so. Nothing here sends by itself.
 */
import type { AutomationsClient, AutoProblem, Done, Fate, Plan, Yes } from "./client.ts";
import { blank, type Draft } from "./draft.ts";
import type { Auto } from "./wire.ts";

export interface DraftEntry {
  draft: Draft;
  /** The automation as it was when writing began. Null: a new one. */
  base: Auto | null;
  /** The sentence a new one began with, and what the desktop couldn't read of it. */
  text: string; notes: string[];
}
export type Act =
  | { phase: "sending"; plan: Plan }
  | { phase: "done"; plan: Plan; done: Done }
  | { phase: "failed"; plan: Plan; problem: AutoProblem }
  /** Sent, and no answer. `fate`: what the last look found. */
  | { phase: "unsure"; plan: Plan; looking: boolean; fate: Fate | null };

export interface Desk {
  subscribe(f: () => void): () => void;
  /** Goes up with every change. */
  version(): number;
  draft(nodeId: string, id: string): DraftEntry | null;
  putDraft(nodeId: string, id: string, e: DraftEntry): void;
  dropDraft(nodeId: string, id: string): void;
  /** Ids with a draft on this desktop; "new" is one not made yet. */
  drafts(nodeId: string): string[];
  act(nodeId: string, target: string): Act | null;
  /** Everything sent on this desktop that nobody has settled. */
  acts(nodeId: string): Act[];
  /** Null when something is still open for the same target: that has to be settled first. */
  send(client: AutomationsClient, plan: Plan, yes: Yes): Promise<Act> | null;
  look(client: AutomationsClient, target: string): Promise<void>;
  /** The person has seen how it ended, or takes an unknown end for what it is. */
  settle(nodeId: string, target: string): void;
  /** Drafts and unanswered ones, on one desktop or all: ask before they are lost. */
  count(nodeId?: string): number;
  /** This phone may not see that desktop's automations now: drafts, which hold what was read there, and settled ones go.
   *  What was sent and isn't known stays, out of sight, so that it can't go out a second time once access is back. */
  withdraw(nodeId: string): void;
  /** The desktop was unpaired. */
  forget(nodeId: string): void;
}
export const isEmpty = (e: DraftEntry): boolean => e.base === null && !e.text.trim() && JSON.stringify({ ...e.draft, project: "", at: "" }) === JSON.stringify(blank(""));

export function createDesk(): Desk {
  const drafts = new Map<string, DraftEntry>(), acts = new Map<string, Act>(), subs = new Set<() => void>();
  let version = 0;
  const key = (nodeId: string, id: string): string => `${nodeId}\n${id}`;
  const told = (): void => { version++; for (const f of [...subs]) f(); };
  const of = (m: ReadonlyMap<string, unknown>, nodeId?: string): string[] => [...m.keys()].filter((k) => nodeId === undefined || k.startsWith(`${nodeId}\n`));
  const desk: Desk = {
    subscribe(f) { subs.add(f); return () => { subs.delete(f); }; },
    version: () => version,
    draft: (n, id) => drafts.get(key(n, id)) ?? null,
    putDraft(n, id, e) { drafts.set(key(n, id), e); told(); },
    dropDraft(n, id) { if (drafts.delete(key(n, id))) told(); },
    drafts: (n) => of(drafts, n).filter((k) => !isEmpty(drafts.get(k)!)).map((k) => k.slice(n.length + 1)),
    act: (n, t) => acts.get(key(n, t)) ?? null,
    acts: (n) => of(acts, n).map((k) => acts.get(k)!),
    send(client, plan, yes) {
      const k = key(plan.nodeId, plan.target), open = acts.get(k);
      if (open && (open.phase === "sending" || open.phase === "unsure")) return null;
      const set = (a: Act): Act => { if (acts.get(k)?.plan === plan) { acts.set(k, a); told(); } return a; };
      acts.set(k, { phase: "sending", plan });
      told();
      return client.commit(plan, yes).then((r) => {
        if (!r.ok) return set(r.problem.kind === "uncertain" ? { phase: "unsure", plan, looking: false, fate: null } : { phase: "failed", plan, problem: r.problem });
        dropWritten(plan);
        return set({ phase: "done", plan, done: r.value });
      });
    },
    async look(client, target) {
      const k = key(client.nodeId, target), a = acts.get(k);
      if (a?.phase !== "unsure" || a.looking) return;
      const busy: Act = { ...a, looking: true };
      acts.set(k, busy); told();
      const fate = await client.find(a.plan);
      if (acts.get(k) !== busy) return;
      if (fate.state === "looks_done") dropWritten(a.plan);
      acts.set(k, { ...a, looking: false, fate }); told();
    },
    settle(n, t) { const k = key(n, t); if (acts.get(k)?.phase !== "sending" && acts.delete(k)) told(); },
    count: (n) => of(drafts, n).filter((k) => !isEmpty(drafts.get(k)!)).length + of(acts, n).filter((k) => ["sending", "unsure"].includes(acts.get(k)!.phase)).length,
    withdraw(n) {
      const words = of(drafts, n), over = of(acts, n).filter((k) => !["sending", "unsure"].includes(acts.get(k)!.phase));
      for (const k of words) drafts.delete(k);
      for (const k of over) acts.delete(k);
      if (words.length || over.length) told();
    },
    forget(n) { for (const m of [drafts, acts]) for (const k of of(m, n)) m.delete(k); told(); },
  };
  /** The draft that is on the desktop now, unless more was typed since. */
  function dropWritten(p: Plan): void {
    if (p.ask.do !== "create" && p.ask.do !== "save") return;
    const k = key(p.nodeId, p.target), e = drafts.get(k);
    if (e && JSON.stringify(e.draft) === JSON.stringify(p.ask.draft)) drafts.delete(k);
  }
  return desk;
}
