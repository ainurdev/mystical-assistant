/**
 * What the app knows of each desktop's accounts, and the one change that may be open there.
 *
 * One for the app, made outside every screen, in memory only: nothing of this is written to the
 * phone. Everything is kept under its desktop's id, so two logins of the same name on two desktops
 * never mix. It goes when the desktop is unpaired, and as soon as it says this phone may not see it.
 * An answer that was overtaken, or that belongs to an ended pairing, is dropped.
 *
 * `deny` shuts it from outside: another part of the app heard first that this phone may not see that
 * desktop now. Then no answer from before brings anything back, and only a person's press reads again.
 *
 * One change at a time per desktop: what a review says of one login rests on the others. One that got no answer can still
 * arrive there for some minutes, also after the app was closed or the person settled it here. `Arrivals` keeps that.
 */
import type { NodeLink } from "../node/index.ts";
import { createProvidersClient, type Board, type Change, type Done, type Fate, type Plan, type ProvidersClient, type ProvidersProblem, type ProvidersResult, type Yes } from "./client.ts";

export interface Shown {
  board: Board | null;
  /** When `board` was read, ms. */
  at: number;
  /** Why the last read failed. With a board: that one is as it was last known, and nothing can be changed. */
  problem: ProvidersProblem | null;
  loading: boolean;
  /** A person agreed to the read of the accounts there. Until the page or the app is left. */
  allowed: boolean;
}
export type Act =
  | { phase: "sending"; plan: Plan }
  | { phase: "done"; plan: Plan; done: Done }
  | { phase: "failed"; plan: Plan; problem: ProvidersProblem }
  /** Sent, and no answer. `fate`: what the last look found; `trouble`: why it found nothing. */
  | { phase: "unsure"; plan: Plan; looking: boolean; fate: Fate | null; trouble: ProvidersProblem | null };

export interface ProvidersBook {
  subscribe(f: () => void): () => void;
  /** Goes up with every change. */
  version(): number;
  get(nodeId: string): Shown;
  /** A person agreed to the read, having seen what it can save (words.ts FIRST_READ). It reads nothing itself. */
  allow(nodeId: string): void;
  /** Reads it all again. Before `allow` it only asks who answers and this phone's access, and says "ask". */
  open(nodeId: string): Promise<void>;
  /** "conflict" while an earlier change on that desktop has no answer. */
  prepare(nodeId: string, change: Change): Promise<ProvidersResult<Plan>>;
  /** Null, with nothing sent: an earlier change is still open, or since the review was made the app was left or this desktop shut the phone out. */
  send(plan: Plan, yes: Yes): Promise<Act> | null;
  act(nodeId: string): Act | null;
  look(nodeId: string): Promise<void>;
  /** The person has seen how it ended, or takes an unknown end for what it is. */
  settle(nodeId: string): void;
  /**
   * The app went to the background, or its page was closed. No review from before counts any more, and what wasn't sent
   * yet isn't. The accounts go too, and with them the yes to reading them: a person asks for them again.
   */
  leave(): void;
  /**
   * Another part of the app heard that this phone may not see that desktop now: it was removed, its access was lowered,
   * or another machine answers. The accounts go, with every review, the yes to reading them and every answer still on
   * its way. A change that was sent stays known, as one without an answer.
   */
  deny(nodeId: string, problem: ProvidersProblem): void;
  /** The desktop was unpaired, or paired anew. */
  forget(nodeId: string): void;
  forgetAll(): void;
}

/** That a change may still arrive at a desktop, kept where it outlives this run of the app. It is told no login and no name. */
export interface Arrivals {
  /** Before anything leaves. Resolves once it is stored, and rejects when it couldn't be: then nothing is sent. */
  start(nodeId: string): Promise<void>;
  /** `unsure`: it may have left, and no answer came. */
  end(nodeId: string, unsure: boolean): void;
  may(nodeId: string): boolean;
}

interface Entry extends Omit<Shown, "allowed"> { client: ProvidersClient; turn: number; act: Act | null; /** Goes up when it shuts this phone out. */ shut: number }
const NOTHING: Shown = { board: null, at: 0, problem: null, loading: false, allowed: false };
/** After these, what was read before isn't this phone's to show. */
const LOCKED: ReadonlySet<ProvidersProblem["kind"]> = new Set(["access", "refused", "not_paired", "wrong_machine"]);

export function createProvidersBook(link: NodeLink, now: () => number = Date.now, arrivals?: Arrivals): ProvidersBook {
  const all = new Map<string, Entry>(), subs = new Set<() => void>(), madeIn = new WeakMap<Plan, string>();
  let version = 0, visit = 0;
  const told = (): void => { version++; for (const f of [...subs]) f(); };
  function of(id: string): Entry {
    let e = all.get(id);
    if (!e) all.set(id, e = { board: null, at: 0, problem: null, loading: false, client: createProvidersClient(link, id), turn: 0, act: null, shut: 0 });
    return e;
  }
  const stamp = (e: Entry): string => `${visit}.${e.shut}`;
  /** A refusal met on the way of a change says the same as one met by reading. */
  function heard(e: Entry, p: ProvidersProblem): void { if (LOCKED.has(p.kind)) lock(e, p); }
  function lock(e: Entry, p: ProvidersProblem): void { e.turn++; e.shut++; e.client.allow(false); Object.assign(e, { board: null, problem: p, loading: false }); }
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
  /** The one request, with word of it kept from before it leaves until nothing of it can arrive any more. */
  async function sent(id: string, e: Entry, plan: Plan, yes: Yes, still: () => boolean): Promise<ProvidersResult<Done>> {
    try { await arrivals?.start(id); } catch { return { ok: false, problem: { kind: "invalid", message: "This phone couldn't store that a change is on its way, so nothing was sent." } }; }
    const r = await e.client.commit(plan, yes, still);
    // Unpaired meanwhile, its note went with the pairing, and a newer one isn't this change's to end.
    if (all.get(id) === e) arrivals?.end(id, !r.ok && r.problem.kind === "uncertain");
    return r;
  }
  const busy = (e: Entry): boolean => e.act?.phase === "sending" || e.act?.phase === "unsure";

  return {
    subscribe(f) { subs.add(f); return () => { subs.delete(f); }; },
    version: () => version,
    get(id) { const e = all.get(id); return e ? { board: e.board, at: e.at, problem: e.problem, loading: e.loading, allowed: e.client.allowed() } : NOTHING; },
    allow(id) { of(id).client.allow(true); told(); },
    open,
    async prepare(id, change) {
      const e = of(id), mine = stamp(e), { shut } = e;
      if (busy(e)) return { ok: false, problem: { kind: "conflict", message: "an earlier change there has no answer yet" } };
      if (arrivals?.may(id)) return { ok: false, problem: { kind: "conflict", message: "an earlier change there may still arrive. Wait a few minutes, then look again" } };
      const got = await e.client.prepare(change);
      if (all.get(id) !== e) return { ok: false, problem: { kind: "not_paired", message: "this phone isn't paired with that desktop any more" } };
      // Shut meanwhile: that is why, and nothing is read again by itself.
      if (shut !== e.shut) return { ok: false, problem: e.problem ?? { kind: "access", message: "this phone was shut out meanwhile" } };
      if (got.ok) madeIn.set(got.value, mine);
      else { heard(e, got.problem); if (got.problem.kind === "changed") e.problem = got.problem; told(); }
      return got;
    },
    send(plan, yes) {
      const id = plan.nodeId, e = all.get(id), mine = e && stamp(e);
      if (!e || busy(e) || arrivals?.may(id) || madeIn.get(plan) !== mine) return null;
      const set = (a: Act): Act => { if (all.get(id) === e && e.act?.plan === plan) { e.act = a; told(); } return a; };
      const { shut } = e;
      e.act = { phase: "sending", plan };
      told();
      return sent(id, e, plan, yes, () => stamp(e) === mine && all.get(id) === e).then((r) => {
        // It came after this phone was shut out: that it was sent is all that is still known.
        if (shut !== e.shut) return set(r.ok || r.problem.kind === "uncertain" ? { phase: "unsure", plan, looking: false, fate: null, trouble: null } : { phase: "failed", plan, problem: e.problem ?? r.problem });
        if (r.ok) {
          // A read that began before the write may still bring the old state: it is overtaken here.
          e.turn++; e.loading = false;
          if (r.value.board) Object.assign(e, { board: r.value.board, at: now(), problem: null });
          else if (r.value.trouble) { e.problem = r.value.trouble; heard(e, r.value.trouble); }
          return set({ phase: "done", plan, done: r.value });
        }
        heard(e, r.problem);
        // What is shown is old now. Reading it again is a person's to ask for.
        if (r.problem.kind === "changed" || r.problem.kind === "uncertain") e.problem = r.problem;
        const a = set(r.problem.kind === "uncertain" ? { phase: "unsure", plan, looking: false, fate: null, trouble: null } : { phase: "failed", plan, problem: r.problem });
        return a;
      });
    },
    act: (id) => all.get(id)?.act ?? null,
    async look(id) {
      const e = all.get(id), a = e?.act;
      if (!e || a?.phase !== "unsure" || a.looking) return;
      const mine: Act = { ...a, looking: true };
      e.act = mine; told();
      const got = await e.client.look(a.plan);
      if (all.get(id) !== e || e.act !== mine) return;
      e.act = { ...a, fate: got.ok ? got.value.fate : null, trouble: got.ok ? null : got.problem };
      if (!got.ok) heard(e, got.problem);
      else { e.turn++; Object.assign(e, { board: got.value.board, at: now(), problem: null, loading: false }); }
      told();
    },
    settle(id) { const e = all.get(id); if (e?.act && e.act.phase !== "sending") { e.act = null; told(); } },
    deny(id, problem) {
      const e = all.get(id);
      if (!e) return;
      lock(e, problem);
      if (e.act?.phase === "done" || e.act?.phase === "failed") e.act = null;
      else if (e.act?.phase === "unsure") e.act = { ...e.act, looking: false, fate: null, trouble: null };
      told();
    },
    leave() {
      visit++;
      for (const e of all.values()) {
        e.turn++; e.client.allow(false);
        Object.assign(e, { board: null, loading: false, problem: e.problem && LOCKED.has(e.problem.kind) ? e.problem : { kind: "ask", message: "the page was left" } });
      }
      told();
    },
    forget(id) { drop(id); told(); },
    forgetAll() { for (const id of [...all.keys()]) drop(id); told(); },
  };
}
