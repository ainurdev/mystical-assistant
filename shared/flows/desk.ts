/**
 * What must outlive a screen: words typed, and what was sent and not answered yet.
 *
 * One for the app, made outside every screen, in memory only. A draft belongs to one desktop and
 * one thing there. While something was sent for a thing and nobody knows what became of it,
 * nothing else goes out for that one, until a person has looked and says so. Nothing here sends by
 * itself. `forget` drops all of one desktop, also an answer that comes in after it.
 */
import type { Done, Fate, FlowProblem, Plan, Yes } from "./ask.ts";
import type { FlowsClient } from "./client.ts";

export type Draft = Readonly<Record<string, string>>;
export type Act =
  | { phase: "sending"; plan: Plan }
  | { phase: "done"; plan: Plan; done: Done }
  | { phase: "failed"; plan: Plan; problem: FlowProblem }
  /** Sent, and no answer. `fate`: what the last look found. */
  | { phase: "unsure"; plan: Plan; looking: boolean; fate: Fate | null };

export interface Desk {
  subscribe(f: () => void): () => void;
  draft(nodeId: string, key: string): Draft | null;
  /** Null, or nothing but blanks, drops it. */
  putDraft(nodeId: string, key: string, d: Draft | null): void;
  act(nodeId: string, target: string): Act | null;
  /** Everything sent on this desktop that nobody has settled. */
  acts(nodeId: string): Act[];
  /** `draft`: the words it was made of. They go once it is there, unless more was typed since. Null when something is still open for the same thing. */
  send(client: FlowsClient, plan: Plan, yes: Yes, draft?: string): Promise<Act> | null;
  look(client: FlowsClient, target: string): Promise<void>;
  /** The person has seen how it ended, or takes an unknown end for what it is. */
  settle(nodeId: string, target: string): void;
  /** One was put away without anybody knowing whether it arrived. The next review for the same thing says so. */
  loose(nodeId: string, target: string): boolean;
  /** Drafts and unanswered ones, on one desktop or all: ask before they are lost. */
  count(nodeId?: string): number;
  /** The desktop was unpaired. */
  forget(nodeId: string): void;
}

export function createDesk(): Desk {
  const drafts = new Map<string, Draft>(), acts = new Map<string, Act>(), subs = new Set<() => void>(), open = new Map<string, true>(), from = new WeakMap<Plan, { key: string; was: Draft | undefined }>();
  const k = (nodeId: string, id: string): string => `${nodeId}\n${id}`;
  const told = (): void => { for (const f of [...subs]) f(); };
  const of = (m: ReadonlyMap<string, unknown>, nodeId?: string): string[] => [...m.keys()].filter((x) => nodeId === undefined || x.startsWith(`${nodeId}\n`));
  const written = (p: Plan): void => { const d = from.get(p); if (d && drafts.get(d.key) === d.was) drafts.delete(d.key); };
  return {
    subscribe(f) { subs.add(f); return () => { subs.delete(f); }; },
    draft: (n, id) => drafts.get(k(n, id)) ?? null,
    putDraft(n, id, d) { if (d && Object.values(d).some((x) => x.trim())) drafts.set(k(n, id), d); else drafts.delete(k(n, id)); told(); },
    act: (n, t) => acts.get(k(n, t)) ?? null,
    acts: (n) => of(acts, n).map((x) => acts.get(x)!),
    send(client, plan, yes, draft) {
      const at = k(plan.nodeId, plan.target), was = acts.get(at);
      if (client.nodeId !== plan.nodeId || was?.phase === "sending" || was?.phase === "unsure") return null;
      if (draft) from.set(plan, { key: k(plan.nodeId, draft), was: drafts.get(k(plan.nodeId, draft)) });
      // Unpaired since, or replaced: then it is nobody's any more.
      const set = (a: Act): Act => { if (acts.get(at)?.plan === plan) { if (a.phase === "done") { written(plan); open.delete(at); } acts.set(at, a); told(); } return a; };
      acts.set(at, { phase: "sending", plan });
      told();
      return client.commit(plan, yes).then((r) => set(r.ok ? { phase: "done", plan, done: r.value } : r.problem.kind === "uncertain" ? { phase: "unsure", plan, looking: false, fate: null } : { phase: "failed", plan, problem: r.problem }));
    },
    async look(client, target) {
      const at = k(client.nodeId, target), a = acts.get(at);
      if (a?.phase !== "unsure" || a.looking) return;
      const busy: Act = { ...a, looking: true };
      acts.set(at, busy); told();
      const fate = await client.find(a.plan);
      if (acts.get(at) !== busy) return;
      if (fate.state === "looks_done") written(a.plan);
      acts.set(at, { ...a, looking: false, fate }); told();
    },
    settle(n, t) {
      const at = k(n, t), a = acts.get(at);
      if (!a || a.phase === "sending") return;
      if (a.phase === "unsure" && a.fate?.state !== "looks_done") open.set(at, true);
      acts.delete(at); told();
    },
    loose: (n, t) => open.has(k(n, t)),
    count: (n) => of(drafts, n).length + of(acts, n).filter((x) => ["sending", "unsure"].includes(acts.get(x)!.phase)).length,
    forget(n) { for (const m of [drafts, acts, open]) for (const x of of(m, n)) m.delete(x); told(); },
  };
}
