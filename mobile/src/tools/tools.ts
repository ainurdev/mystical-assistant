/* Agent Tools for the whole app: one client per desktop, the note of what may still arrive there, and
   what ends when this phone is shut out. No React, so src/shell/agentTools.check.ts runs it on the mock.
   Make it once, outside render.

   The note is one time for each desktop, in the phone's ordinary storage, and nothing else: no server,
   tool or rule. It is saved before a change leaves, else nothing is sent. While the engine
   lives it knows which setting has no answer and holds that one alone: other settings there can still be
   changed, and none of them drops the time. The note stays through a restart, an unpairing and a lockout.
   After those only the time is known and not the setting, so until it has passed no change of Agent Tools
   goes to that desktop. One that can't be read counts as the longest there can be.

   Shut out (`deny`), the engine from before is closed for good: it asks nothing more, a read that was on
   its way is dropped, and none of its reviews can be said yes to. A change that had left stays "not known".
   The next press starts a new engine, which takes the note over, so what is unanswered still holds every
   change there. `at` stays the same object through all of it, or a page would read anew by itself. */
import type { DesktopClient, NodeLink } from "../../../shared/node/index.ts";
import { createToolsClient, MAY_ARRIVE_MS, type Review, type ToolsClient, type ToolsProblem, type ToolsResult } from "../../../shared/tools/index.ts";

export interface ToolsCut { readonly problem: ToolsProblem }
export interface AgentTools {
  /** The same one until that desktop is cleared. */
  at(nodeId: string): ToolsClient;
  /** Heard elsewhere in the app: removed, less access, or another machine at its address. */
  deny(nodeId: string, problem: ToolsProblem): void;
  /** The last `deny` there. The same object until the next one. */
  cut(nodeId: string): ToolsCut | null;
  subscribe(f: () => void): () => void;
  /** One desktop's, or all with null: unpaired, or paired anew. The note stays; it runs out by itself. */
  clear(nodeId: string | null): void;
}
export interface LockStore { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void>; removeItem(key: string): Promise<void> }
interface Engine { on: boolean; client: Promise<ToolsClient> }

export const lockKey = (nodeId: string): string => `mystical.tools-lock.${nodeId}`;
const failed = (code: string) => Object.assign(new Error("this phone may not ask that desktop now"), { code });
const ENDED: ToolsProblem = { kind: "not_paired", message: "this phone isn't paired with that desktop any more" };

/** `link` is the app's guarded one, and `desktop` gives the app's one client for it. */
export function createAgentTools({ link, desktop, storage, now = Date.now }: { link: NodeLink; desktop: (nodeId: string) => DesktopClient; storage: LockStore; now?: () => number }): AgentTools {
  const faces = new Map<string, { client: ToolsClient; end: () => void }>(), cuts = new Map<string, ToolsCut>(), subs = new Set<() => void>();
  /** Reads and writes of a desktop's note, one after the other. */
  const notes = new Map<string, Promise<unknown>>();
  function inTurn<T>(id: string, act: () => Promise<T>): Promise<T> {
    const next = (notes.get(id) ?? Promise.resolve()).catch(() => {}).then(act);
    notes.set(id, next.catch(() => {}));
    return next;
  }
  async function noted(id: string): Promise<number | null> {
    try {
      const had = await storage.getItem(lockKey(id));
      if (had === null) return null;
      if (/^\d{1,16}$/.test(had)) return Number(had);
    } catch { /* as one that makes no sense */ }
    return now() + MAY_ARRIVE_MS;
  }
  const note = (id: string, e: Engine, until: number | null) => inTurn(id, async () => {
    // Shut, it may only make the wait longer: another engine has the note by now.
    if (!e.on && (until === null || until <= (await noted(id) ?? 0))) return;
    if (until === null) await storage.removeItem(lockKey(id)); else await storage.setItem(lockKey(id), String(until));
  });

  function start(id: string): Engine {
    const e = { on: true } as Engine, app = desktop(id), off = { ok: false as const, problem: { kind: "not_paired" as const, message: ENDED.message } };
    const gated: NodeLink = { async request(r) {
      if (!e.on) throw failed("not_sent");
      const got = await link.request(r);
      // The answer to a change says whether it was taken, and settles its wait. What was read is dropped.
      if (!e.on && r.method === "GET") throw failed("no_reply");
      return got;
    } };
    const known: DesktopClient = { ...app, connect: async () => (e.on ? app.connect() : off), projects: async () => (e.on ? app.projects() : off) };
    e.client = inTurn(id, () => noted(id)).then((notBefore) => createToolsClient(gated, known, { now, notBefore, onLock: (until) => note(id, e, until) }));
    return e;
  }

  function face(id: string): { client: ToolsClient; end: () => void } {
    let engine: Engine | null = null;
    const madeBy = new WeakMap<Review, Engine>(), live = () => (engine ??= start(id)), why = (): ToolsProblem => (faces.get(id) === mine ? cuts.get(id)?.problem ?? ENDED : ENDED);
    async function read<T>(ask: (c: ToolsClient) => Promise<ToolsResult<T>>): Promise<ToolsResult<T> & { by?: Engine }> {
      if (faces.get(id) !== mine) return { ok: false, problem: ENDED };
      const e = live(), got = await ask(await e.client);
      return e.on ? { ...got, by: e } : { ok: false, problem: why() };
    }
    const mine = {
      end() { if (engine) engine.on = false; engine = null; },
      client: {
        nodeId: id,
        look: (place) => read((c) => c.look(place)),
        skills: () => read((c) => c.skills()),
        async review(place, change) {
          const got = await read((c) => c.review(place, change));
          if (got.ok && got.by) madeBy.set(got.value, got.by);
          return got;
        },
        async apply(r, sure) {
          const e = madeBy.get(r);
          if (!e?.on || faces.get(id) !== mine) return { state: "refused", problem: { kind: "declined", message: "This was looked at before this phone was shut out there. Look at it again first." } };
          const o = await (await e.client).apply(r, sure);
          if (e.on) return o;
          return o.state === "refused" || o.state === "stale" ? { state: "refused", problem: why() } : { state: "unsure", now: null, until: o.until, problem: why() };
        },
      } satisfies ToolsClient,
    };
    return mine;
  }
  const told = () => { for (const f of [...subs]) f(); };

  return {
    at(id) { let f = faces.get(id); if (!f) faces.set(id, f = face(id)); return f.client; },
    deny(id, problem) { faces.get(id)?.end(); cuts.set(id, { problem }); told(); },
    cut: (id) => cuts.get(id) ?? null,
    subscribe(f) { subs.add(f); return () => { subs.delete(f); }; },
    clear(id) {
      for (const x of new Set([...faces.keys(), ...cuts.keys()])) if (id === null || x === id) { const f = faces.get(x); faces.delete(x); cuts.delete(x); f?.end(); }
      told();
    },
  };
}
