/** Pins behind the filters of #89, #102, #104 and #107, in the app's own chat. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createMockWorld, demoDesktops, IDS } from "../mock/index.ts";
import { addReceived, DEVICE_RUN, TEAM_CHAT } from "../mock/received.ts";
import { createMystical, withholdReceived } from "../../shared/node/index.ts";
import { chatKind } from "../../shared/deviceRuns/index.ts";
import { closedFor, createPinBoards, placeOf, rowPin, type ChatRecord } from "../../shared/messagePins/index.ts";
import { createSessions } from "../../shared/sessions/index.ts";
import { addPins, pinChat, turnOf, withPins } from "./mock.ts";

const REPORT = "The device run you sent finished. PRIVATE-REPORT", text = (t: string) => ({ type: "text", text: t }), result = (t: string, is_error = false) => ({ type: "result", result: t, cost: 0, elapsed: 1, is_error });
const BUSY = [
  { prompt: REPORT, sent_by: "mystical:device", events: [text("I read it."), result("I read it.")] },
  { prompt: "Work on it", events: [{ type: "tool", id: "r", name: "mcp__verify__Run", summary: "PRIVATE-RUN" }, { type: "tool_done", id: "r", is_error: false }, { type: "permission", request_id: "p1", kind: "tool", tool_name: "mcp__verify__RunOnDevice", summary: "PRIVATE-ASK" },
    { type: "permission_resolved", request_id: "p1", decision: "allow" }, { type: "steer", sent_by: "mystical:device", text: REPORT }, { type: "steer", text: "Mind the lids" }, text("Same words."), { type: "tool", id: "t", name: "Bash", summary: "ls" }, { type: "tool_done", id: "t" }, text("Same words."), result("Same words.")] },
  { prompt: "It fails", status: "error", outcome: { code: "delivered", label: "PRIVATE", detail: "PRIVATE" }, events: [text("I looked first."), text("Kiln PRIVATE broke"), result("Kiln PRIVATE broke", true), { type: "error", message: "PRIVATE" }] },
  { prompt: "Done and failed", outcome: { code: "crashed" }, events: [text("It holds."), result("It holds.")] },
];
async function setup() {
  const specs = withPins(demoDesktops()), clock = { now: () => Date.UTC(2026, 11, 25, 9), sleep: () => new Promise<void>(() => {}) }, busy = pinChat(5, "Behind filters", BUSY as never);
  addReceived(specs.find((d) => d.id === IDS.studio)!);
  for (const id of [IDS.studio, IDS.laptop]) specs.find((d) => d.id === id)!.chats.push(structuredClone(busy));
  const world = createMockWorld(specs, { clock, latencyMs: 0 }), pins = addPins(world);
  for (const id of [IDS.studio, IDS.laptop]) world.pairNow(id, { kind: "mine", level: "admin", network: id === IDS.studio ? "both" : "tailscale" } as never);
  const link = withholdReceived(world.link), app = createMystical({ link, pairing: world.pairing }), kept = new Map<string, string>();
  const storage = { getItem: async (k: string) => kept.get(k) ?? null, setItem: async (k: string, v: string) => { kept.set(k, v); }, removeItem: async (k: string) => { kept.delete(k); }, getAllKeys: async () => [...kept.keys()] };
  const sessions = createSessions({ app, storage, clock, newKey: () => "draft-0001" }), boards = createPinBoards({ link, desktop: (id) => app.desktop(id) });
  const open = async (chat: string, node: string = IDS.studio) => {
    const s = await sessions.session(node, chat);
    for (let i = 0; i < 200 && s.getSnapshot().link !== "online"; i++) await new Promise((ok) => setImmediate(ok));
    const now = s.getSnapshot(), r: ChatRecord = { ...s.record(), nodeId: now.nodeId, chatId: now.chatId, chat: now.chat, desktop: "Studio", level: now.desktop?.rights.level ?? null, online: now.link === "online", received: !!now.received, older: now.older !== "none" };
    assert.equal(r.rows, now.rows);
    const b = boards.hold(node, chat);
    b.show(r);
    await b.read();
    return { s, r, b, rows: now.rows };
  };
  return { world, pins, open, chat: busy.chat.id, posts: () => world.traffic.filter((q) => q.method === "POST" && q.path.endsWith("message-pins")).length };
}

test("only what the filters let through can be pinned, as itself, and what they hold back is in no pin, look or word", async () => {
  const k = await setup(), { r, b, rows } = await k.open(k.chat), T = (n: number) => turnOf(5, n);
  const can = rows.flatMap((row) => { const p = rowPin(r, row); return p?.ok ? [{ row, ref: p.ref }] : []; });
  assert.deepEqual(can.map((x) => [BUSY.findIndex((_, i) => T(i + 1) === x.ref.turn) + 1, x.ref.kind, x.ref.seq]), [[1, "text", 0], [2, "prompt", null], [2, "steer", 7], [2, "text", 8], [2, "text", 11], [3, "prompt", null], [4, "prompt", null]]);
  for (const { row, ref } of can) {
    if (row.k === "text") assert.equal(row.answer, true, "the same answers as #107");
    const look = await b.review({ row, ref, pinned: true });
    assert.ok(look.ok, JSON.stringify(look));
    assert.doesNotMatch(JSON.stringify([look, b.get()]), /PRIVATE|words|lids/);
    assert.ok((await b.confirm(look.value, { confirmed: true })).ok);
    assert.deepEqual([k.pins.get(IDS.studio)!.saved.at(-1)!.turn, k.pins.get(IDS.studio)!.saved.at(-1)!.seq], [ref.turn, ref.seq]);
  }
  assert.equal(k.posts(), can.length, "one request each");
  assert.equal(k.pins.get(IDS.laptop)!.saved.length, 0, "the chat with the same ids on Laptop");
  // Everything the desktop would pin: each leads to its own row, or nowhere, and only the first kind can be removed here.
  const there = k.pins.get(IDS.studio)!, n = k.posts();
  for (const t of r.turns) for (const seq of [null, ...r.stored.filter((e) => e.turn_id === t.id).map((e) => e.seq)]) there.set(k.chat, t.id, seq, true);
  await b.read();
  assert.doesNotMatch(JSON.stringify(b.get()), /PRIVATE/);
  const mine = new Map(can.map((x) => [`${x.ref.turn}:${x.ref.seq}`, x.row.key]));
  for (const pin of b.get().pins) {
    const place = placeOf(r, pin), got = await b.review({ pin, pinned: false });
    assert.equal(got.ok, place.at === "here", JSON.stringify([pin, place, got]));
    if (place.at === "here" && pin.kind !== "result") assert.equal(place.row, mine.get(`${pin.turn}:${pin.seq}`));
  }
  assert.equal(b.get().pins.filter((p) => placeOf(r, p).at === "here").length, can.length + 2, "and the results that say the same as a message");
  assert.equal(k.posts(), n);
});

test("a press meant for one desktop is no press on the other", async () => {
  const k = await setup(), a = await k.open(k.chat), z = await k.open(k.chat, IDS.laptop), row = a.rows.find((x) => x.k === "added" && x.text === "Mind the lids")!, p = rowPin(a.r, row);
  assert.ok(p?.ok);
  const look = await a.b.review({ row, ref: p.ref, pinned: true });
  assert.ok(look.ok);
  z.b.show(a.r);                                                      // the wrong desktop's record
  assert.equal(z.b.get().state, "ready");
  assert.deepEqual(await z.b.confirm(look.value, { confirmed: true }), { ok: false, problem: { kind: "stale" } });
  assert.equal(k.posts(), 0);
});

test("a teammate's chat and a hosted run have no rows, no events and no pins, and are asked for none", async () => {
  const k = await setup();
  for (const id of [TEAM_CHAT, DEVICE_RUN]) {
    const { r, b } = await k.open(id);
    assert.deepEqual([closedFor(r), r.rows.length, r.stored.length, r.turns.length, r.list(r.turns[0]?.id ?? "").length, b.get().state], ["received", 0, 0, 0, 0, "none"]);
  }
  assert.ok(!k.world.traffic.some((q) => q.path.includes("message-pins")));
});

test("which chats count as ordinary: the rule of #102 for a whole row", () => {
  for (const origin of ["dashboard", "bridge", null, undefined, "", "vscode", "terminal", "telegram", "bot", "node:1", "api:1", "hologram", "device-run:1", "ticket", "helper"]) for (const device of [undefined, null, {}]) for (const team of [undefined, null, {}]) for (const mirror of [undefined, { node: "9", origin: "dashboard" }]) {
    const row = Object.fromEntries(Object.entries({ id: "x", origin, device, team, mirror }).filter(([, v]) => v !== undefined));
    assert.equal(closedFor({ chat: row as never, chatId: "x", level: "admin", received: false }) === null, chatKind(row) === "ordinary", JSON.stringify(row));
  }

});
