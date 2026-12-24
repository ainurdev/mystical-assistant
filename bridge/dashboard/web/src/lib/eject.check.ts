// Run: node src/lib/eject.check.ts
import { eject, type EjectApi } from "./eject.ts";
import type { QueueRow } from "./queuerow.ts";

const ok = (cond: boolean, what: string) => { if (!cond) throw new Error(`FAIL: ${what}`); };
const http = (status: number, data?: unknown) => Object.assign(new Error(`HTTP ${status}`), { status, data });
const mine: QueueRow = { id: "m", text: "mine", automatic: false, can: ["move"] };

/** A bridge with prompt "m" queued in "a". `move` acts on the queues, then answers or throws. */
function world(move: (q: Record<string, QueueRow[]>) => void, row: QueueRow = mine) {
  const q: Record<string, QueueRow[]> = { a: [row] };
  const w = { made: 0, archived: [] as string[], down: false, q };
  const api: EjectApi = {
    rows: async (s) => { if (w.down) throw new TypeError("Failed to fetch"); return q[s] ?? []; },
    create: async () => { w.made++; q.b = []; return { id: "b" }; },
    move: async () => move(q),
    archiveUnused: async (s) => { if (q[s]?.length) throw http(409, { why: "used" }); w.archived.push(s); },
  };
  return { w, api };
}
const go = (q: Record<string, QueueRow[]>) => { q.b = q.a; q.a = []; };

{ const { w, api } = world(go);
  ok(await eject(api, "a", "m") === null && w.q.b.length === 1 && !w.archived.length, "a plain move"); }

for (const [what, err] of [["a lost reply", new TypeError("Failed to fetch")], ["a 500", http(500, { error: "x" })],
  ["a 502 page", http(502)], ["a reply that isn't JSON", new SyntaxError("Unexpected end")], ["a 409 without its reason", http(409)]] as const) {
  const { w, api } = world((q) => { go(q); throw err; });
  ok(await eject(api, "a", "m") === null && !w.archived.length && w.made === 1, `${what} after the move went through: it is found there, and stays`);
  const no = world(() => { throw err; });
  const said = await eject(no.api, "a", "m");
  ok(!!said?.includes("still queued here") && !no.w.archived.length, `${what}, nothing moved: said, and the session is left alone`);
}

{ const { w, api } = world((q) => { go(q); w.down = true; throw new TypeError("Failed to fetch"); });
  const said = await eject(api, "a", "m");
  ok(!!said?.includes("before you send it again") && !w.archived.length, "the bridge is gone: warned off a second send, nothing archived"); }

{ const { w, api } = world((q) => { q.a = []; throw http(409, { why: "gone" }); });
  ok(await eject(api, "a", "m") === "HTTP 409" && w.archived.join() === "b", "it started in between: the empty session goes, and the bridge's words are shown"); }

{ // A browser may resend a POST whose connection dropped: the second one is refused, the first one moved it.
  const { w, api } = world((q) => { go(q); throw http(409, { why: "gone" }); });
  await eject(api, "a", "m");
  ok(!w.archived.length && w.q.b.length === 1, "refused, but the session holds the prompt: it stays"); }

for (const row of [{ ...mine, automatic: true, can: [] }, { ...mine, can: ["cancel" as const] }]) {
  const { w, api } = world(go, row);
  ok(!!await eject(api, "a", "m") && w.made === 0, "a Butler update, or a prompt that started: no session is made");
}
{ const { w, api } = world(go); w.q.a = [];
  ok(!!await eject(api, "a", "m") && w.made === 0, "nor for one that left"); }
