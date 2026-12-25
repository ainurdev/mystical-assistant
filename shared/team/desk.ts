/**
 * What must outlive a screen: words typed, and what was sent and not answered yet.
 *
 * One for the app, made outside every screen, in memory only. A draft belongs to one desktop and
 * one thing there. While something was sent for a thing and nobody knows what became of it,
 * nothing else goes out for that one, until a person has looked and says so. A stop and a hold do:
 * they start nobody, and must work when the answer to a release was lost. Nothing here sends by itself. `forget` drops all of one desktop, also an answer that comes in after it.
 */
import type { Done, Fate, TeamProblem, Plan, Yes } from "./ask.ts";
import type { TeamClient } from "./client.ts";

export type Draft = Readonly<Record<string, string>>;
export type Act =
  | { phase: "sending"; plan: Plan }
  | { phase: "done"; plan: Plan; done: Done }
  | { phase: "failed"; plan: Plan; problem: TeamProblem }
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
  /** `draft`: the words it was made of. They go once it is there, unless more was typed since. Null when something is still open for the same thing, unless this is a stop or a hold. */
  send(client: TeamClient, plan: Plan, yes: Yes, draft?: string): Promise<Act> | null;
  look(client: TeamClient, target: string): Promise<void>;
  /** The person has seen how it ended, or takes an unknown end for what it is. */
  settle(nodeId: string, target: string): void;
  /** Something for this was sent, and the person put it away with nobody knowing what became of it. */
  loose(nodeId: string, target: string): boolean;
  /** Drafts and unanswered ones, on one desktop or all: ask before they are lost. */
  count(nodeId?: string): number;
  /** The person left that chat, or this phone's access there changed. Words and answers go, and one that comes later is thrown away. That something may have been sent stays known (`loose`), without its words. */
  leave(nodeId: string): void;
  /** The desktop was unpaired. */
  forget(nodeId: string): void;
}

const SAFE: readonly string[] = ["stop", "stop-all", "hold"];

export function createDesk(): Desk {
  const drafts = new Map<string, Draft>(), acts = new Map<string, Act>(), loose = new Map<string, true>(), subs = new Set<() => void>(), from = new WeakMap<Plan, { key: string; was: Draft | undefined }>();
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
      const at = k(plan.nodeId, plan.target), open = acts.get(at);
      if (client.nodeId !== plan.nodeId || open?.phase === "sending" || (open?.phase === "unsure" && !SAFE.includes(plan.ask.do))) return null;
      if (open?.phase === "unsure") loose.set(at, true);
      if (draft) from.set(plan, { key: k(plan.nodeId, draft), was: drafts.get(k(plan.nodeId, draft)) });
      // Unpaired since, or replaced: then it is nobody's any more.
      const set = (a: Act): Act => { if (acts.get(at)?.plan === plan) { if (a.phase === "done") { if (!SAFE.includes(plan.ask.do)) loose.delete(at); if (!a.done.lost) written(plan); } acts.set(at, a); told(); } return a; };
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
      if (a.phase === "unsure" && a.fate?.state !== "looks_done" && a.fate?.state !== "lost") loose.set(at, true);
      acts.delete(at); told();
    },
    loose: (n, t) => loose.has(k(n, t)),
    count: (n) => of(drafts, n).length + of(acts, n).filter((x) => ["sending", "unsure"].includes(acts.get(x)!.phase)).length,
    leave(n) { for (const x of of(acts, n)) { if (["sending", "unsure"].includes(acts.get(x)!.phase)) loose.set(x, true); acts.delete(x); } for (const x of of(drafts, n)) drafts.delete(x); told(); },
    forget(n) { for (const m of [drafts, acts, loose]) for (const x of of(m, n)) m.delete(x); told(); },
  };
}
