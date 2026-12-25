/**
 * What the app knows of each desktop's settings, and what was sent and not answered yet.
 *
 * One for the app, made outside every screen, in memory only: nothing of a desktop's settings is
 * written to this phone. Everything is kept under its desktop's id, so two of the same name never
 * mix. It goes when the desktop is unpaired, and as soon as it says this phone may not see it.
 * An answer that was overtaken, or that belongs to an ended pairing, is dropped.
 */
import type { NodeLink } from "../node/index.ts";
import { createSettingsClient, type Board, type Change, type Done, type Fate, type Plan, type SettingsClient, type SettingsProblem, type SettingsResult, type Yes } from "./client.ts";

export interface Shown {
  board: Board | null;
  /** When `board` was read, ms. */
  at: number;
  /** Why the last read failed. With a board: that one is as it was last known, and nothing can be changed. */
  problem: SettingsProblem | null;
  loading: boolean;
}
export type Act =
  | { phase: "sending"; plan: Plan }
  | { phase: "done"; plan: Plan; done: Done }
  | { phase: "failed"; plan: Plan; problem: SettingsProblem }
  /** Sent, and no answer. `fate`: what the last look found; `trouble`: why it found nothing. */
  | { phase: "unsure"; plan: Plan; looking: boolean; fate: Fate | null; trouble: SettingsProblem | null };

export interface SettingsBook {
  subscribe(f: () => void): () => void;
  /** Goes up with every change. */
  version(): number;
  get(nodeId: string): Shown;
  /** Reads it all again. */
  open(nodeId: string): Promise<void>;
  /** "conflict" while an earlier change of the same setting has no answer. */
  prepare(nodeId: string, change: Change): Promise<SettingsResult<Plan>>;
  /** Null when something is still open for the same setting: a person has to settle that first. */
  send(plan: Plan, yes: Yes): Promise<Act> | null;
  act(nodeId: string, target: string): Act | null;
  acts(nodeId: string): Act[];
  look(nodeId: string, target: string): Promise<void>;
  /** The person has seen how it ended, or takes an unknown end for what it is. */
  settle(nodeId: string, target: string): void;
  /**
   * Another part of the app heard that this phone may not see that desktop now: it was removed, its access was lowered,
   * or another machine answers. What was read goes, with every review and every answer still on its way, and only
   * a person's press reads it again. A change that was sent stays known, as one without an answer.
   */
  deny(nodeId: string, problem: SettingsProblem): void;
  /** The desktop was unpaired, or paired anew. */
  forget(nodeId: string): void;
  forgetAll(): void;
}

interface Entry extends Shown { client: SettingsClient; turn: number; acts: Map<string, Act>; /** How often `deny` shut it. */ shut: number }
const NOTHING: Shown = { board: null, at: 0, problem: null, loading: false };
/** After these, what was read before isn't this phone's to show. */
const LOCKED: ReadonlySet<SettingsProblem["kind"]> = new Set(["access", "refused", "not_paired", "wrong_machine"]);

export function createSettingsBook(link: NodeLink, now: () => number = Date.now): SettingsBook {
  const all = new Map<string, Entry>(), subs = new Set<() => void>();
  let version = 0;
  const told = (): void => { version++; for (const f of [...subs]) f(); };
  function of(id: string): Entry {
    let e = all.get(id);
    if (!e) all.set(id, e = { ...NOTHING, client: createSettingsClient(link, id), turn: 0, acts: new Map(), shut: 0 });
    return e;
  }
  /** A refusal met on the way of a change says the same as one met by reading. */
  function heard(e: Entry, p: SettingsProblem): void { if (LOCKED.has(p.kind)) lock(e, p); }
  function lock(e: Entry, p: SettingsProblem): void { e.turn++; e.client.revoke(); Object.assign(e, { board: null, problem: p, loading: false }); }
  async function open(id: string): Promise<void> {
    const e = of(id), mine = ++e.turn;
    e.loading = true; told();
    const got = await e.client.open();
    if (all.get(id) !== e || mine !== e.turn) return;
    if (got.ok) Object.assign(e, { board: got.value, at: now(), problem: null, loading: false });
    else { Object.assign(e, { problem: got.problem, loading: false }); heard(e, got.problem); }
    told();
  }
  const drop = (id: string): void => { const e = all.get(id); if (e) { e.client.close(); all.delete(id); } };
  const busy = (e: Entry, target: string): boolean => ["sending", "unsure"].includes(e.acts.get(target)?.phase ?? "");

  const book: SettingsBook = {
    subscribe(f) { subs.add(f); return () => { subs.delete(f); }; },
    version: () => version,
    get(id) { const e = all.get(id); return e ? { board: e.board, at: e.at, problem: e.problem, loading: e.loading } : NOTHING; },
    open,
    async prepare(id, change) {
      const e = of(id), target = "key" in change ? `${change.what}:${change.key}` : change.what;
      if (busy(e, target)) return { ok: false, problem: { kind: "conflict", message: "an earlier change of this has no answer yet" } };
      const { shut } = e, got = await e.client.prepare(change);
      if (all.get(id) !== e) return { ok: false, problem: { kind: "not_paired", message: "this phone isn't paired with that desktop any more" } };
      // Shut meanwhile: that is why, and nothing is read again by itself.
      if (shut !== e.shut) return { ok: false, problem: e.problem ?? { kind: "access", message: "this phone was shut out meanwhile" } };
      if (!got.ok) { heard(e, got.problem); told(); if (got.problem.kind === "changed") void open(id); }
      return got;
    },
    send(plan, yes) {
      const id = plan.nodeId, e = all.get(id);
      if (!e || busy(e, plan.target)) return null;
      const set = (a: Act): Act => { if (all.get(id) === e && e.acts.get(plan.target)?.plan === plan) { e.acts.set(plan.target, a); told(); } return a; };
      const { shut } = e;
      e.acts.set(plan.target, { phase: "sending", plan });
      told();
      return e.client.commit(plan, yes).then((r) => {
        // It came after this phone was shut out: that it was sent is all that is still known.
        if (r.ok && shut !== e.shut) return set({ phase: "unsure", plan, looking: false, fate: null, trouble: null });
        if (r.ok) {
          // A read that began before the write may still bring the old value: it is overtaken here.
          const { part, now: value } = r.value.value;
          e.turn++; e.loading = false;
          if (e.board) e.board = { ...e.board, parts: { ...e.board.parts, [part]: { ok: true, value } } };
          return set({ phase: "done", plan, done: r.value });
        }
        if (shut !== e.shut && r.problem.kind !== "uncertain") return set({ phase: "failed", plan, problem: e.problem ?? r.problem });
        heard(e, r.problem);
        const a = set(r.problem.kind === "uncertain" ? { phase: "unsure", plan, looking: false, fate: null, trouble: null } : { phase: "failed", plan, problem: r.problem });
        if (r.problem.kind === "changed" && all.get(id) === e) void open(id);
        return a;
      });
    },
    act: (id, t) => all.get(id)?.acts.get(t) ?? null,
    acts: (id) => [...(all.get(id)?.acts.values() ?? [])],
    async look(id, target) {
      const e = all.get(id), a = e?.acts.get(target);
      if (!e || a?.phase !== "unsure" || a.looking) return;
      const mine: Act = { ...a, looking: true };
      e.acts.set(target, mine); told();
      const got = await e.client.look(a.plan);
      if (all.get(id) !== e || e.acts.get(target) !== mine) return;
      e.acts.set(target, { ...a, fate: got.ok ? got.value : null, trouble: got.ok ? null : got.problem });
      if (!got.ok) heard(e, got.problem);
      told();
      if (got.ok) void open(id);
    },
    settle(id, t) { const e = all.get(id); if (e && e.acts.get(t)?.phase !== "sending" && e.acts.delete(t)) told(); },
    deny(id, problem) {
      const e = all.get(id);
      if (!e) return;
      e.shut++;
      lock(e, problem);
      for (const [t, a] of [...e.acts]) {
        if (a.phase === "done" || a.phase === "failed") e.acts.delete(t);
        else if (a.phase === "unsure") e.acts.set(t, { ...a, looking: false, fate: null, trouble: null });
      }
      told();
    },
    forget(id) { drop(id); told(); },
    forgetAll() { for (const id of [...all.keys()]) drop(id); told(); },
  };
  return book;
}
