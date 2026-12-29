/**
 * One chat, one row: the compact page and the Usage tab of the pretend desktops read the same figures, as on a real one.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. Call it last, after `addUsage` and `demoAutoCompact`. What Usage's sample
 * says of a chat is taken over once; from then on a point saved here, or a chat that went to another agent, is in both.
 */
import type { MockWorld } from "../mock/world.ts";
import type { MockUsage } from "../usage/mock.ts";
import type { MockAutoCompact } from "./mock.ts";

/** Only what the two are about. A list row says no more of itself than it did. */
const FIELDS = ["ctx_tokens", "ctx_window", "autocompact", "agent", "account", "slot", "node"] as const;

export function sameFigures(world: MockWorld, usage: ReadonlyMap<string, MockUsage>, compacts: ReadonlyMap<string, MockAutoCompact>): void {
  for (const [id, d] of world.desktops) {
    const c = compacts.get(id)!, inner = d.handle.bind(d);
    for (const [chat, { autocompact, ctx_window: _, ...rest }] of Object.entries(usage.get(id)!.spec.context ?? {})) {
      if (autocompact) c.points.set(chat, autocompact);
      c.extra.set(chat, { ...c.extra.get(chat), ...rest });
    }
    d.handle = (from, method, path, sent) => {
      const got = inner(from, method, path, sent), rows = (got.body as { sessions?: Record<string, unknown>[] } | null)?.sessions;
      if (method !== "GET" || path.split("?")[0] !== "/node/api/sessions" || got.status !== 200 || !rows) return got;
      return { ...got, body: { ...(got.body as object), sessions: rows.map((r) => {
        const all = c["row"](r as never, r);
        return { ...r, ...Object.fromEntries(FIELDS.flatMap((k) => (all[k] === undefined ? [] : [[k, all[k]]]))) };
      }) } };
    };
  }
}
