/* Making Butlers, for the whole app: one ButlerSetup per desktop. No React, so
   contract/butlerSetup/butlerSetup.check.ts runs it against the mock.

   Make it once, next to `createDesktops`, from the same link and the same `sessions`:

     const butlerSetup = createButlerSetups({ app, link, sessions, files: (n, c) => controls.trays.of(n, c).get(),
       blocked: controls.blocked, born: async (n, chat, askedAt) => { controls.born(n, chat, askedAt); await sessions.remember(n, chat); } });

   `clear` goes with every unpairing and every new pairing (App.tsx `fresh`), before anything new is
   read there: an answer to the old pairing then counts for nothing.

   Shut out (`deny`, and `saw` for a level that was lowered), the engine from before is closed for good, as
   in tools/tools.ts: it asks nothing more, a read that was on its way is dropped and its reviews can't be
   said yes to. A change that had left is "not known", whatever the answer was. A new Butler may be made at
   any level, so a low level by itself shuts nothing: only one that went down does. */
import { createButlerSetup, type ButlerSetup, type LocalChat, type NewOutcome, type NewReview, type Role, type RoleOutcome, type RoleReview, type SetupResult } from "../../../shared/butlerSetup/index.ts";
import type { Chat, Level, Mystical, NodeLink, Problem } from "../../../shared/node/index.ts";
import type { Sessions, Snapshot } from "../../../shared/sessions/index.ts";
import type { Tray } from "../controls/tray.ts";

export interface SetupCut { readonly problem: Problem }
export interface ButlerSetups {
  /** The same one until that desktop is cleared, or shuts this phone out. */
  at(nodeId: string): ButlerSetup;
  /** `at(nodeId).create`, which also tells the app of the chat, whether or not a screen still waits for it. */
  create(review: NewReview): Promise<SetupResult<NewOutcome>>;
  /** `at(nodeId).change`, and "unsure" when this phone was shut out while it was on its way. */
  change(review: RoleReview): Promise<SetupResult<RoleOutcome>>;
  /** Heard elsewhere in the app: removed, or another machine at its address. "access" is left to `saw`: it is told of every desktop below full access. */
  deny(nodeId: string, problem: Problem): void;
  /** This phone's level there, as the lists read it. Null: not known now, which changes nothing. */
  saw(nodeId: string, level: Level | null): void;
  /** Why that desktop was shut last. The same object until the next time. */
  cut(nodeId: string): SetupCut | null;
  subscribe(f: () => void): () => void;
  /** The app left the screen: every review from before has to be looked at again. */
  suspend(): void;
  /** One desktop's, or all with null. */
  clear(nodeId: string | null): void;
}

/** What stands in the way on this phone: the chat as its screen has it, and the files staged beside it. */
export const localOf = (s: Pick<Snapshot, "busy" | "draft" | "cards">, t: Pick<Tray, "busy" | "doubt">): LocalChat => ({
  sending: s.busy !== null || t.busy !== null || s.cards.some((c) => c.state !== "open"),
  unsure: !!s.draft.unsure || t.doubt !== null,
});

const RANK: Record<Level, number> = { run: 0, work: 1, admin: 2 };

export function createButlerSetups({ app, link, sessions, files, blocked, born }: {
  app: Mystical; link: NodeLink; sessions: Pick<Sessions, "session" | "release">;
  /** The staged files of a chat (controls.trays). Only looked at. */
  files(nodeId: string, chatId: string): Pick<Tray, "busy" | "doubt">;
  /** `waits.role` of shell/waits.ts: controls.blocked, a login's change, or an answer to the chat's limit that isn't settled. */
  blocked(nodeId: string, chatId?: string, to?: Role): string | null;
  /** An empty chat was made there. The phone has to remember it: at "run" the desktop lists none. */
  born(nodeId: string, chat: Chat, askedAt: number): Promise<void> | void;
}): ButlerSetups {
  interface Engine { on: boolean; /** Changes that left. */ sent: number; setup: ButlerSetup }
  const all = new Map<string, Engine>(), cuts = new Map<string, SetupCut>(), seen = new Map<string, Level>(), subs = new Set<() => void>();
  const failed = (code: string) => Object.assign(new Error("this phone may not ask that desktop now"), { code });
  const engine = (nodeId: string): Engine => {
    let e = all.get(nodeId);
    if (e) return e;
    const made = e = { on: true, sent: 0 } as Engine;
    const gated: NodeLink = { async request(r) {
      if (!made.on) throw failed("not_sent");
      if (r.method !== "GET") made.sent++;
      const got = await link.request(r);
      if (!made.on) throw failed("no_reply");
      return got;
    } };
    e.setup = createButlerSetup({
      link: gated, desktop: app.desktop(nodeId), deviceId: async () => (await app.device()).deviceId, held: (chatId, to) => blocked(nodeId, chatId, to),
      async local(chatId) {
        const chat = await sessions.session(nodeId, chatId);
        try { return localOf(chat.getSnapshot(), files(nodeId, chatId)); } finally { sessions.release(chat); }
      },
    });
    all.set(nodeId, e);
    return e;
  };
  const at = (nodeId: string): ButlerSetup => engine(nodeId).setup;
  const end = (nodeId: string) => { const e = all.get(nodeId); all.delete(nodeId); if (e) { e.on = false; e.setup.close(); } };
  const told = () => { for (const f of [...subs]) f(); };
  const shut = (nodeId: string, problem: Problem) => { end(nodeId); cuts.set(nodeId, { problem }); told(); };
  /** One change on that desktop's engine. Shut meanwhile, all that is known is whether it left. */
  async function once<O>(nodeId: string, go: (s: ButlerSetup) => Promise<SetupResult<O>>, unsure: O): Promise<SetupResult<O>> {
    const e = engine(nodeId), before = e.sent, got = await go(e.setup);
    if (e.on) return got;
    return e.sent > before ? { ok: true, value: unsure } : { ok: false, problem: cuts.get(nodeId)?.problem ?? { kind: "not_paired", message: "this phone isn't paired with that desktop any more" } };
  }
  return {
    at,
    async create(review) {
      const got = await once<NewOutcome & { askedAt: number }>(review.nodeId, (s) => s.create(review, { confirmed: true }), { state: "unsure", askedAt: 0 });
      if (!got.ok || got.value.state === "unsure") return got;
      // The chat is there whatever the phone's storage does. Without it only this phone's own list lacks it.
      try { await born(review.nodeId, got.value.made.chat, got.value.askedAt); } catch { /* told by the list, from "work" up */ }
      return got;
    },
    change: (review) => once<RoleOutcome>(review.nodeId, (s) => s.change(review, { confirmed: true }), { state: "unsure", now: null }),
    deny(nodeId, problem) { if (problem.kind !== "access") shut(nodeId, problem); },
    saw(nodeId, level) {
      if (level === null) return;
      const was = seen.get(nodeId);
      seen.set(nodeId, level);
      if (was && RANK[level] < RANK[was]) shut(nodeId, { kind: "access", message: `this phone's access there is "${level}" now` });
    },
    cut: (nodeId) => cuts.get(nodeId) ?? null,
    subscribe(f) { subs.add(f); return () => { subs.delete(f); }; },
    suspend() { all.forEach((e) => e.setup.suspend()); },
    clear(nodeId) {
      for (const id of new Set([...all.keys(), ...cuts.keys(), ...seen.keys()])) if (nodeId === null || id === nodeId) { cuts.delete(id); seen.delete(id); end(id); }
      told();
    },
  };
}
