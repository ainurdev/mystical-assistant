/** Pins over the app's own open chat: createSessions, its rows and its record(). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createMockWorld, demoDesktops, IDS } from "../mock/index.ts";
import { addReceived, TEAM_CHAT } from "../mock/received.ts";
import { addSendTargets } from "../projects/sendMock.ts";
import { createMystical, withholdReceived } from "../../shared/node/index.ts";
import { closedFor, createPinBoards, placeOf, rowPin } from "../../shared/messagePins/index.ts";
import { createSessions, type ChatSession } from "../../shared/sessions/index.ts";
import { addPins, PIN_CHATS, turnOf, withPins } from "./mock.ts";

async function setup() {
  let t = Date.UTC(2026, 11, 25, 9), waiting: { at: number; go(): void }[] = [];
  const breathe = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
  const clock = { now: () => t, sleep: (ms: number) => new Promise<void>((go) => { waiting.push({ at: t + ms, go }); }) };
  const pass = async (ms: number) => {
    await breathe();
    for (const end = t + ms; t < end;) { t += 500; const due = waiting.filter((w) => w.at <= t); waiting = waiting.filter((w) => w.at > t); for (const w of due) w.go(); await breathe(); }
  };
  const specs = withPins(demoDesktops());
  addReceived(specs.find((d) => d.id === IDS.studio)!);
  const world = createMockWorld(specs, { clock, latencyMs: 0 }), pins = addPins(world).get(IDS.studio)!; addSendTargets(world);
  world.pairNow(IDS.studio, { kind: "mine", level: "admin", network: "both" } as never);
  const link = withholdReceived(world.link), app = createMystical({ link, pairing: world.pairing }), kept = new Map<string, string>();
  const storage = { getItem: async (k: string) => kept.get(k) ?? null, setItem: async (k: string, v: string) => { kept.set(k, v); }, removeItem: async (k: string) => { kept.delete(k); }, getAllKeys: async () => [...kept.keys()] };
  let n = 0;
  const sessions = createSessions({ app, storage, clock, newKey: () => `draft-${String(++n).padStart(4, "0")}` }), boards = createPinBoards({ link, desktop: (id) => app.desktop(id) });
  const open = async (id: string) => { const s = await sessions.session(IDS.studio, id); await pass(500); return s; };
  /** As mobile/src/messagePins/record.ts puts it together. */
  const record = (s: ChatSession) => {
    const now = s.getSnapshot();
    assert.equal(s.record().rows, now.rows, "the events are those of the rows on the screen");
    return { ...s.record(), nodeId: now.nodeId, chatId: now.chatId, chat: now.chat, desktop: "Studio", level: now.desktop?.rights.level ?? null, online: now.link === "online", received: !!now.received, older: now.older !== "none" };
  };
  const board = async (s: ChatSession) => { const b = boards.hold(IDS.studio, s.getSnapshot().chatId); b.show(record(s)); await b.read(); return b; };
  return { world, pins, pass, open, record, board, kept };
}

test("each row the app shows leads to its own event and back, and none of an unproven turn does", async () => {
  const k = await setup(), s = await k.open(PIN_CHATS.mixed), r = k.record(s), rows = s.getSnapshot().rows, b = await k.board(s);
  const can = rows.flatMap((row) => { const p = rowPin(r, row); return p?.ok ? [{ row, ref: p.ref }] : []; });
  assert.deepEqual([...new Set(can.filter((x) => x.ref.kind === "text").map((x) => x.ref.turn))], [1, 2, 3, 8].map((n) => turnOf(1, n)));
  assert.deepEqual([...new Set(can.map((x) => x.ref.kind))].sort(), ["prompt", "question", "steer", "text"]);
  assert.ok(!can.some((x) => x.ref.kind === "prompt" && x.ref.turn === turnOf(1, 8)), "a report's prompt");
  for (const { row, ref } of can) {
    const e = r.stored.find((x) => x.seq === ref.seq) as { text?: string } | undefined;
    if (row.k === "text" || row.k === "added") assert.equal(e?.text, row.text);
    k.pins.set(PIN_CHATS.mixed, ref.turn, ref.seq, true);
  }
  await b.read();
  assert.equal(b.get().pins.length, can.length);
  assert.deepEqual(b.get().pins.map((p) => placeOf(r, p)).reverse(), can.map((x) => ({ at: "here", row: x.row.key })));
  assert.doesNotMatch(JSON.stringify([...k.kept]), /PRIVATE-PIN/, "nothing of it is kept on the phone");
});

test("a turn that runs, the same turn once it is over, and an editor's own turn beside it", async () => {
  const k = await setup(), s = await k.open(PIN_CHATS.adopted), b = await k.board(s);
  s.setDraft("long one");
  const { place } = s.getSnapshot(), sent = s.send({ place: place?.state === "known" ? place.key : null });
  await k.pass(3000);
  assert.equal(await sent, true);
  const id = s.getSnapshot().turn.id!, of = () => { const r = k.record(s); return s.getSnapshot().rows.filter((x) => x.turn === id && x.k === "text").map((x) => rowPin(r, x)); };
  assert.equal(s.getSnapshot().turn.state, "live");
  assert.ok(of().every((p) => p && !p.ok && p.why === "open"));
  await k.pass(120_000);
  assert.equal(s.getSnapshot().turn.state, "ended");
  const r = k.record(s), over = of().filter((p) => p?.ok);
  assert.ok(over.length, JSON.stringify(of()));
  for (const p of over) if (p?.ok) assert.equal(r.stored.find((e) => e.seq === p.ref.seq)?.turn_id, id);
  // A row pressed while it ran is looked at anew: it stands for exactly what the desktop then pins.
  const row = s.getSnapshot().rows.find((x) => x.turn === id && x.k === "text")!, now = rowPin(r, row);
  assert.ok(now?.ok && row.k === "text");
  b.show(r);
  const look = await b.review({ row, ref: now.ref, pinned: true });
  assert.ok(look.ok, JSON.stringify(look));
  assert.ok((await b.confirm(look.value, { confirmed: true })).ok);
  const kept = k.pins.saved.at(-1)!;
  assert.equal((k.pins.chat(PIN_CHATS.adopted)!.events.find((e) => e.seq === kept.seq) as { text?: string }).text, row.text);
  const old = s.getSnapshot().rows.filter((x) => x.turn.includes("-")).map((x) => rowPin(r, x)).filter(Boolean);
  assert.ok(old.length && old.every((p) => p && !p.ok && p.why === "numbered"));
});

test("a card that joined an early turn late doesn't pass that turn off as read", async () => {
  const k = await setup(), c = k.pins.chat(PIN_CHATS.long)!, first = turnOf(2, 1), last = c.events.at(-1)!;
  k.pins.set(PIN_CHATS.long, first, 0, true);
  const s = await k.open(PIN_CHATS.long);
  // It comes with the news after the page that is open, and so before its turn does.
  c.events.push({ type: "butler_activity", id: "late", action: "done", n: 1, title: "PRIVATE-PIN", session: null, seq: last.seq + 1, turn_id: first, at: last.at } as never);
  void s.open();
  await k.pass(1000);
  const r = k.record(s), b = await k.board(s), pin = b.get().pins[0]!;
  assert.ok(r.older);
  assert.ok(!r.stored.some((e) => e.turn_id === first), "the events that rows were made of, and no others");
  assert.equal(placeOf(r, pin).at, "older");
  for (let taps = 0; placeOf(k.record(s), pin).at === "older"; taps++) { assert.ok(taps < 4); await s.loadOlder(); await k.pass(500); }
  assert.deepEqual(placeOf(k.record(s), pin), { at: "here", row: `${first}:0` });
  assert.ok(k.record(s).stored.some((e) => e.turn_id === first && e.type === "butler_activity"));
});

test("a pin before what was read: one page for each tap, and then its row", async () => {
  const k = await setup(), s = await k.open(PIN_CHATS.long), first = turnOf(2, 1);
  k.pins.set(PIN_CHATS.long, first, 0, true);
  const b = await k.board(s), pin = b.get().pins[0]!, place = () => placeOf(k.record(s), pin), pages = () => k.world.traffic.filter((q) => /\/sessions\/.*before=/.test(q.path)).length;
  assert.equal(place().at, "older");
  const n = pages();
  await k.pass(5000);
  assert.equal(pages(), n, "nothing is read by itself");
  assert.ok(!(await b.review({ pin, pinned: false })).ok);
  for (let taps = 0; place().at === "older"; taps++) { assert.ok(taps < 4); await s.loadOlder(); await k.pass(500); }
  assert.deepEqual(place(), { at: "here", row: `${first}:0` });
  b.show(k.record(s));
  assert.ok((await b.review({ pin, pinned: false })).ok);
});

test("a Telegram chat has pins, a teammate's has none and none are asked for", async () => {
  const k = await setup(), t = await k.open(PIN_CHATS.telegram);
  assert.equal(closedFor(k.record(t)), null);
  const s = await k.open(TEAM_CHAT), b = await k.board(s);
  assert.equal(closedFor(k.record(s)), "received");
  assert.deepEqual([k.record(s).turns.length, k.record(s).stored.length, b.get().state], [0, 0, "none"]);
  assert.ok(!k.world.traffic.some((q) => q.path.includes("message-pins")));
});
