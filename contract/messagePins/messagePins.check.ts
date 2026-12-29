/** Pins of one chat, over the mock desktops. session.check.ts, which comes with wiring.patch, runs them inside the app's own chats. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createMockWorld, demoDesktops, IDS } from "../mock/index.ts";
import type { MockDesktop } from "../mock/desktop.ts";
import { createMystical, type ChatPage, type LinkRequest, type NodeLink, type RunEvent } from "../../shared/node/index.ts";
import { closedFor, createPinBoards, isRowOf, keyOf, pinName, placeOf, readPins, rowOf, rowPin, sayPinProblem, sayPlace, sayScope, type ChatRecord, type Pin, type ShownRow } from "../../shared/messagePins/index.ts";
import { addPins, MIXED, PIN_CHATS, pinChat, PRIVATE, turnOf, withPins } from "./mock.ts";

const real = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8"));
const { mixed } = PIN_CHATS, T = (n: number) => turnOf(1, n);

async function setup(level: "run" | "work" | "admin" = "admin") {
  const specs = withPins(demoDesktops()), studio = specs.find((d) => d.id === IDS.studio)!;
  specs.find((d) => d.id === IDS.laptop)!.chats.push(structuredClone(studio.chats.find((c) => c.chat.id === mixed)!)); // the same ids on another desktop
  const world = createMockWorld(specs, { latencyMs: 0 }), pins = addPins(world), there = pins.get(IDS.studio)!;
  world.pairNow(IDS.studio, { kind: "mine", level, network: "both" } as never);
  world.pairNow(IDS.laptop, { kind: "mine", level: "admin", network: "tailscale" } as never);
  const hold: { at: ((r: LinkRequest) => boolean) | null; go: () => void } = { at: null, go: () => {} };
  const link: NodeLink = { async request(r) { const got = await world.link.request(r); if (hold.at?.(r)) { hold.at = null; await new Promise<void>((ok) => { hold.go = ok; }); } return got; } };
  const app = createMystical({ link, pairing: world.pairing }), boards = createPinBoards({ link, desktop: (id) => app.desktop(id) });
  /** What the open chat would hold: its last `tail` turns. */
  const record = async (node: string = IDS.studio, chat: string = mixed, tail = 50): Promise<ChatRecord> => {
    const got = await app.desktop(node).chat(chat, { tail });
    assert.ok(got.ok);
    const p: ChatPage = got.value, own = (t: string) => p.events.filter((e) => e.turn_id === t);
    const r = { nodeId: node, chatId: chat, chat: p.session, desktop: "Studio", level: "admin" as const, online: true, received: false, turns: p.turns, stored: p.events, older: !!p.has_older, list: own };
    return { ...r, rows: rowsOf(r) };
  };
  const posts = () => world.traffic.filter((r) => r.method === "POST");
  const open = async (rec: ChatRecord, node: string = IDS.studio) => { const b = boards.hold(node, rec.chatId); b.show(rec); await b.read(); return b; };
  return { world, there, pins, link, app, boards, record, posts, open, hold };
}
const says = (e: Record<string, any>): string => (e.type === "question" ? `Asked: ${e.questions.map((q: any) => q.question).join(" ")}\nNo answer is recorded.` : e.type === "result" ? e.result : e.text);
/** Rows as the chat's fold keys them, one for each event that has one. */
const rowsOf = (r: Pick<ChatRecord, "turns" | "list">): ShownRow[] => r.turns.flatMap((t) => {
  let said = "";
  return [{ k: "prompt", key: `${t.id}:p`, turn: t.id, text: t.prompt }, ...r.list(t.id).flatMap((e, i): ShownRow[] => {
    const x = e as Record<string, any>, k = e.type === "text" ? "text" : e.type === "steer" ? "added" : e.type === "question" ? "note" : e.type === "result" && x.result !== said ? "text" : "";
    if (e.type === "text") said = x.text;
    return k ? [{ k, key: `${t.id}:${i}`, turn: t.id, text: says(x) }] : [];
  })];
});
const SRC = pinChat(1, "", MIXED);
/** The row of an event of MIXED by its place in its turn, or of the prompt. */
function row(turn: string, i: number | "p", k = i === "p" ? "prompt" : "text"): ShownRow {
  const e = i === "p" ? null : SRC.events.filter((x) => x.turn_id === turn)[i];
  return { k, key: `${turn}:${i}`, turn, text: i === "p" ? SRC.turns.find((t) => t.id === turn)!.prompt : e ? says(e) : "" };
}
const own = (t: string) => SRC.events.filter((e) => e.turn_id === t);
const PLAIN: ChatRecord = { nodeId: IDS.studio, chatId: SRC.chat.id, chat: SRC.chat, desktop: "Studio", level: "admin", online: true, received: false, turns: SRC.turns, stored: SRC.events, older: false, list: own, rows: rowsOf({ turns: SRC.turns, list: own }) };
/** What a press on a row asks for: the row, and what it stood for when it was drawn. */
const change = (x: ShownRow, pinned: boolean) => { const p = rowPin(PLAIN, x); assert.ok(p?.ok); return { row: x, ref: p.ref, pinned }; };

test("the mock answers as the real handlers did", async () => {
  const world = createMockWorld(demoDesktops(), { latencyMs: 0 }), [, , , , d] = [0, 0, 0, 0, world.desktop(IDS.studio)] as [0, 0, 0, 0, MockDesktop], there = addPins(world).get(IDS.studio)!;
  world.pairNow(IDS.studio, { kind: "mine", level: "admin", network: "both" } as never);
  const texts: RunEvent[][] = [[{ type: "text", text: "Sorted." }, { type: "tool", name: "Bash", summary: "ls" }, { type: "result", result: "Sorted.", is_error: false } as never], [], []];
  const c = pinChat(9, "Real", [{ prompt: "Sort the shelf", events: texts[0]!, attachments: [`/srv/up/${"0".repeat(30)}b1/a.png`] }, { prompt: "Which jars?", events: MIXED[1]!.events.slice(0, 3) }, { prompt: "Fail as an old desktop kept it", events: [{ type: "text", text: "Broke." }, { type: "result", result: "Broke." } as never] }]);
  c.turns.forEach((t, i) => { const was = t.id; t.id = `${"0".repeat(30)}b${i + 1}`; for (const e of c.events) if (e.turn_id === was) e.turn_id = t.id; });
  c.chat.id = "CHAT";
  (d["chats"] as Map<string, unknown>).set("CHAT", c).set("COPY", { ...c, chat: { ...c.chat, id: "COPY", origin: `mirror:${"9".repeat(32)}` } });
  const ask = async (method: "GET" | "POST", path: string, body?: unknown) => { const g = await world.link.request({ nodeId: IDS.studio, method, path: `/node/api/${path}`, ...(body ? { body } : {}) }); return [g.status, g.body]; };
  for (const { status, body, chat, turn, seq, pinned } of real.answers.filter((a: any) => a.method === "POST")) assert.deepEqual(await ask("POST", "message-pins", { session_id: chat, turn, seq, pinned }), [status, body], `${chat} ${turn} ${seq} ${pinned}`);
  const [all, copy] = real.answers.filter((a: any) => a.method === "GET");
  const [code, list] = await ask("GET", "message-pins?session=CHAT");
  const bare = (rows: any[]) => rows.map((r) => ({ ...r, at: 0, attachments: r.attachments.map((a: string) => a.split("/").pop()) }));
  assert.deepEqual([code, bare(list as any[])], [all.status, bare(all.body)]);
  assert.deepEqual(await ask("GET", "message-pins?session=COPY"), [copy.status, copy.body]);
  const [, part] = await ask("GET", "sessions/CHAT?cursor=3&before=5&tail=200") as [number, ChatPage];
  assert.deepEqual([200, part.events.map((e) => [e.seq, e.turn_id, e.type]), part.next_cursor, part.turns.length], real.part);
  assert.deepEqual(real.levels, { run: [false, false], work: [false, false], admin: [true, true] });
  assert.notDeepEqual(real.editor[0][1][1], real.editor[1][1][1], "an editor's numbers move");
  assert.equal(there.saved.length, 5);
});

test("a row is its own event, and only what is proven can be pinned", async () => {
  const k = await setup(), r = await k.record(), of = (n: number, i: number | "p", kind?: string) => rowPin(r, row(T(n), i, kind));
  assert.deepEqual(of(1, "p"), { ok: true, ref: { turn: T(1), seq: null, kind: "prompt" }, also: [] });
  assert.deepEqual(of(1, 3), { ok: true, ref: { turn: T(1), seq: 3, kind: "text" }, also: [4] });
  assert.deepEqual(of(2, 0, "note"), { ok: true, ref: { turn: T(2), seq: 5, kind: "question" }, also: [] }, "seq counts the chat, the key its turn");
  assert.deepEqual(of(2, 2, "added"), { ok: true, ref: { turn: T(2), seq: 7, kind: "steer" }, also: [] });
  assert.equal(of(1, 1), null, "a tool");
  assert.equal(of(1, 99), null);
  assert.equal(of(1, 3, "work"), null, "a key alone isn't enough");
  for (const n of [4, 5, 6, 7, 10]) assert.deepEqual(of(n, 0), { ok: false, why: "unproven" }, `turn ${n}`);
  assert.deepEqual(of(8, "p"), { ok: false, why: "report" });
  assert.equal(of(9, 0), null, "a result alone is no message");
  // The running turn's own list has no seq: the words have to be the only ones.
  const bare: ChatRecord = { ...r, list: (t) => r.list(t).map(({ seq: _s, turn_id: _t, at: _a, ...e }: any) => e) };
  assert.deepEqual(rowPin(bare, row(T(1), 3)), of(1, 3));
  for (const i of [0, 3]) assert.deepEqual(rowPin(bare, row(T(3), i)), { ok: false, why: "twice" });
  assert.ok(of(3, 0)?.ok && of(3, 3)?.ok, "with their numbers the two are told apart");
  assert.deepEqual(rowPin({ ...r, stored: [] }, row(T(1), 3)), { ok: false, why: "open" });
  assert.deepEqual(rowPin({ ...r, chat: { ...r.chat!, origin: "vscode" } }, row(T(1), 3)), { ok: false, why: "numbered" });
  // Rows in another order, folded or filtered: the key is all that counts.
  assert.deepEqual(rowsOf(r).reverse().map((x) => rowPin(r, x)).reverse(), rowsOf(r).map((x) => rowPin(r, x)));
});

test("which chats have pins here", async () => {
  const k = await setup(), r = await k.record(), is = (chat: object, more: Partial<ChatRecord> = {}) => closedFor({ ...r, chat: { ...r.chat!, ...chat }, ...more });
  for (const origin of ["dashboard", "bridge", "vscode", "node:1", "api:x", "ticket", null]) assert.equal(is({ origin }), null, `${origin}`);
  // "bridge" and null count only on a row that says the rest itself: null is a word, missing is none.
  for (const origin of ["bridge", null]) for (const gap of ["device", "team"]) { const { [gap]: _, ...rest } = r.chat as any; assert.equal(closedFor({ ...r, chat: { ...rest, origin } }), "unplaced", `${origin} without ${gap}`); }
  assert.deepEqual([is({ origin: undefined }), is({ origin: "" }), is({ team: {} }), is({ mirror: { node: "9" } }), is({ origin: "mirror:9", mirror: { node: "9", origin: "bridge" }, device: {} })], Array(5).fill("unplaced"));
  assert.deepEqual(real.pages, { dashboard: { origin: "dashboard", device: null, team: null }, adopted: { origin: "bridge", device: null, team: null }, telegram: { origin: null, device: null, team: null }, run: { origin: "device-run:a0", device: true, team: null } });
  for (const origin of ["team:1", "device-run:1"]) { assert.equal(is({ origin }), "received"); assert.equal(is({ origin: "mirror:9", mirror: { node: "9", origin } }), "received"); }
  assert.deepEqual([is({}, { received: true }), is({ device: "{}" }), is({ origin: "mirror:9" }), is({ origin: "hologram" }), is({ id: "x" }), is({}, { level: "work" })], ["received", "unplaced", "other_machine", "unplaced", "unread", "level"]);
  for (const more of [{ received: true }, { level: "work" as const }, { chat: { ...r.chat!, origin: "device-run:1" } }]) {
    const b = k.boards.hold(IDS.studio, mixed), n = k.world.traffic.length;
    b.show({ ...r, ...more });
    await b.read();
    assert.equal((await b.review(change(row(T(1), 3), true))).ok, false);
    assert.equal(k.world.traffic.length, n, "nothing is asked");
    k.boards.release(b);
  }
});

test("the list: no words, and where each message stands", async () => {
  const k = await setup(), r = await k.record(), rows = rowsOf(r);
  const seqs: [number, number | null][] = [[1, null], [1, 4], [2, 5], [4, 15], [5, 17], [6, 19], [7, 21], [8, null], [9, 26], [10, 27]];
  for (const [n, seq] of seqs) assert.ok(k.there.set(mixed, T(n), seq, true), `${n}/${seq}`);
  const b = await k.open(r), now = b.get();
  assert.equal(now.state, "ready");
  assert.equal(now.pins.length, seqs.length);
  assert.doesNotMatch(JSON.stringify(now), /PRIVATE|shelf|jars|\/srv/i);
  const places = [...now.pins].reverse().map((p) => placeOf(r, p)), at = places.map((p) => (p.at === "unfit" ? p.why : p.at));
  assert.deepEqual(at, ["here", "here", "here", "unproven", "unproven", "unproven", "unproven", "report", "unproven", "unproven"]);
  assert.deepEqual(places[1], { at: "here", row: `${T(1)}:3` }, "a pinned answer is shown where the agent said it");
  now.pins.forEach((p) => assert.doesNotMatch(pinName(p, placeOf(r, p)) + sayPlace(placeOf(r, p), "Studio"), /answer$|PRIVATE/i));
  assert.equal([...now.pins].reverse()[0]!.files, 1);
  // Nothing that isn't proven can be acted on through the list either.
  for (const p of now.pins.filter((x) => placeOf(r, x).at === "unfit")) { const got = await b.review({ pin: p, pinned: false }); assert.ok(!got.ok && got.problem.kind === "unfit"); assert.doesNotMatch(sayPinProblem(got.problem, "Studio"), /PRIVATE/); }
  // Hidden rows, turns not read, messages that went, and numbers that mean something else.
  const pin = (turn: string, seq: number | null, kind: Pin["kind"]): Pin => ({ turn, seq, kind, at: 0, files: 0 });
  assert.deepEqual(placeOf({ ...r, rows: [] }, pin(T(1), 3, "text")), { at: "unseen" });
  const last = await k.record(IDS.studio, mixed, 2);
  assert.deepEqual(placeOf(last, pin(T(1), 3, "text")), { at: "older", turns: 8 });
  assert.equal(pinName(pin(T(1), 3, "text"), { at: "older", turns: 8 }), "Text from a turn, not checked");
  assert.deepEqual([placeOf(r, pin("c".repeat(32), 3, "text")).at, placeOf(r, pin(T(1), 3, "steer")).at, placeOf(r, pin(T(2), 3, "text")).at, placeOf(r, pin(T(1), 999, "text")).at, placeOf(r, pin(T(1), 3, "other")).at], ["gone", "unclear", "unclear", "gone", "unclear"]);
  assert.equal(placeOf({ ...r, turns: [...r.turns, r.turns[0]!] }, pin(T(1), 3, "text")).at, "unclear");
  assert.deepEqual(placeOf(r, pin("11111111-2222-3333", 0, "text")), { at: "unfit", why: "numbered" });
  assert.equal(k.posts().length, 0);
});

test("a row counts only for the message it says: moved, repeated, changed and hidden rows change nothing", async () => {
  const k = await setup(), r = await k.record(), b = await k.open(r), press = change(row(T(3), 0), true);
  /** The same chat after its list of turn 3 moved: its first message isn't in it any more. */
  const moved = (n: number): ChatRecord => { const list = (t: string) => (t === T(3) ? r.list(t).slice(n) : r.list(t)); return { ...r, list, rows: rowsOf({ turns: r.turns, list }) }; };
  // The place now holds the later message with the same words: its key and its words fit, and it is another one.
  b.show(moved(3));
  assert.ok(rowPin(moved(3), press.row)?.ok);
  const n = k.world.traffic.length;
  assert.deepEqual(await b.review(press), { ok: false, problem: { kind: "stale" } });
  // It holds a message with other words, or none.
  assert.equal(rowPin(r, { ...row(T(1), 0), text: "The shelf is sorted." }), null);
  assert.equal(rowPin(r, { ...row(T(1), 0), text: "" }), null);
  assert.equal(rowPin(r, { k: "text", key: `${T(1)}:0`, turn: T(1) }), null);
  assert.equal(rowPin(r, { ...row(T(2), 0, "note"), text: "Asked: Which lids?" }), null);
  // The marker goes by the message, not by the key.
  const first = { turn: T(3), seq: 10 };
  assert.equal(rowOf(r, first)?.key, `${T(3)}:0`);
  assert.equal(moved(3).rows.filter((x) => isRowOf(moved(3), x, first)).length, 0);
  assert.equal(rowOf({ ...r, rows: [...r.rows, row(T(3), 0)] }, first), null, "two rows claim it");
  // A pin whose message the chat doesn't show is the desktop's to remove, also when it went between the look and the yes.
  k.there.set(mixed, T(3), 10, true);
  assert.deepEqual(await b.review({ pin: { turn: T(3), seq: 10, kind: "text", at: r.stored[10]!.at!, files: 0 }, pinned: false }), { ok: false, problem: { kind: "unfit", why: "hidden" } });
  assert.equal(k.world.traffic.length, n, "none of it asked the desktop");
  b.show(r);
  await b.read();
  const pin = b.get().pins[0]!, look = await b.review({ pin, pinned: false });
  assert.ok(look.ok);
  b.show({ ...r, rows: r.rows.filter((x) => x.key !== `${T(3)}:0`) });
  const gone = await b.confirm(look.value, { confirmed: true });
  assert.ok(!gone.ok && gone.problem.kind === "unfit" && gone.problem.why === "hidden");
  // The desktop has other words there than this phone shows. The pin's time is the same.
  b.show(r);
  (k.there.chat(mixed)!.events[10] as unknown as { text: string }).text = "Not checked.";
  assert.deepEqual(await b.review({ pin, pinned: false }), { ok: false, problem: { kind: "stale" } });
  // Another desktop's copy of this chat, with the same ids, is never taken for it.
  b.show({ ...(await k.record(IDS.laptop)), level: "work" });
  assert.equal(b.get().state, "ready");
  assert.equal(k.posts().length, 0);
});

test("an answer that isn't one", async () => {
  const good = { turn: T(1), seq: 3, kind: "text", text: "x", at: 1, attachments: [] };
  for (const odd of [null, {}, "x", [null], [{ ...good, turn: 4 }], [{ ...good, seq: "3" }], [{ ...good, seq: -1 }], [{ ...good, seq: null }], [{ ...good, kind: "prompt" }], [good, good], [{ ...good, kind: 7 }]]) assert.equal(readPins(odd), null, JSON.stringify(odd));
  assert.deepEqual(readPins([{ ...good, kind: "hologram", at: "x", attachments: 3 }]), [{ turn: T(1), seq: 3, kind: "other", at: null, files: 0 }]);
  const k = await setup();
  k.there.odd = { error: PRIVATE };
  const b = await k.open(await k.record());
  assert.deepEqual([b.get().state, b.get().problem?.kind], ["none", "desktop"]);
});

test("pin and unpin: scope first, one request each, the exact message, and what is so already is left", async () => {
  const k = await setup(), r = await k.record(), b = await k.open(r);
  const got = await b.review(change(row(T(2), 2, "added"), true));
  assert.ok(got.ok);
  assert.deepEqual([got.value.desktop, got.value.turn, got.value.turns, got.value.pinned], ["Studio", 2, 10, true]);
  assert.match(sayScope(got.value).join(" "), /each device with full access/);
  assert.doesNotMatch(JSON.stringify(got.value), /lids/);
  assert.equal(k.posts().length, 0, "a look changes nothing");
  assert.deepEqual(await b.confirm(got.value, { confirmed: true }), { ok: true, value: { state: "done", read: false } });
  assert.deepEqual(k.posts().map((p) => [p.path, p.body]), [["/node/api/message-pins", { session_id: mixed, turn: T(2), seq: 7, pinned: true }]]);
  assert.deepEqual(b.get().pins.map(keyOf), [`${T(2)}:7`]);
  assert.deepEqual((await b.confirm(got.value, { confirmed: true })), { ok: false, problem: { kind: "stale" } }, "one yes, one time");
  assert.deepEqual(await b.review(change(row(T(2), 2, "added"), true)), { ok: false, problem: { kind: "already", pinned: true } });
  // The words are pinned as the result that repeats them: that pin is the one to go.
  k.there.set(mixed, T(1), 4, true);
  const off = await b.review(change(row(T(1), 3), false));
  assert.ok(off.ok && off.value.ref.seq === 4 && off.value.ref.kind === "result");
  assert.ok((await b.confirm(off.value, { confirmed: true })).ok);
  assert.deepEqual(k.there.saved.map((p) => p.seq), [7]);
  for (const s of [3, 4]) k.there.set(mixed, T(1), s, true);
  const both = await b.review(change(row(T(1), 3), false));
  assert.ok(!both.ok && both.problem.kind === "unfit" && both.problem.why === "both");
  await b.read();
  const one = await b.review({ pin: b.get().pins.find((p) => p.seq === 3)!, pinned: false });
  assert.ok(one.ok && one.value.ref.seq === 3, "from the list each can go");
  // The look itself is bounded: no read asks for all events.
  for (const q of k.world.traffic.filter((q) => /sessions\/a+/.test(q.path) || q.path.includes(`sessions/${mixed}`))) assert.match(q.path, /tail=|cursor=1000000000000$/, q.path);
  assert.equal(k.posts().length, 2);
});

test("what changed between the look and the yes stops it", async () => {
  const k = await setup(), r = await k.record(), b = await k.open(r), c = k.there.chat(mixed)!, ask = change(row(T(1), 3), true);
  const look = async () => { const g = await b.review(ask); assert.ok(g.ok); return g.value; };
  const stops = async (kind: string, change: () => void, back: () => void) => { const v = await look(); change(); const g = await b.confirm(v, { confirmed: true }); back(); assert.ok(!g.ok && g.problem.kind === kind, `${kind}: ${JSON.stringify(g)}`); };
  const e = c.events[3] as unknown as { text: string }, turn = c.turns[0]!;
  await stops("stale", () => { e.text = "Other words."; }, () => { e.text = "The shelf is sorted."; });
  await stops("unfit", () => { turn.status = "error"; }, () => { turn.status = "done"; });
  await stops("unfit", () => { Object.assign(turn, { outcome: { code: "crashed" } }); }, () => { Object.assign(turn, { outcome: null }); });
  await stops("unfit", () => { (c.events[4] as any).is_error = true; }, () => { (c.events[4] as any).is_error = false; });
  await stops("unfit", () => { c.turns.shift(); }, () => { c.turns.unshift(turn); });
  await stops("already", () => { k.there.set(mixed, T(1), 3, true); }, () => { k.there.set(mixed, T(1), 3, false); });
  await stops("stale", () => { b.suspend(); }, () => {});
  await stops("closed", () => { k.world.desktop(IDS.studio).setLevel("work"); }, () => { k.world.desktop(IDS.studio).setLevel("admin"); });
  assert.equal(k.posts().length, 0);
  assert.equal(b.get().state !== "none" || b.get().pins.length === 0, true);
});

test("a lost answer is never sent again, and is told as it is", async () => {
  const k = await setup(), b = await k.open(await k.record()), look = async (i: number, k_ = "added") => { const g = await b.review(change(row(T(2), i, k_), true)); assert.ok(g.ok); return g.value; };
  k.world.lose("reply");
  assert.deepEqual(await b.confirm(await look(2), { confirmed: true }), { ok: true, value: { state: "done", read: true } });
  assert.equal(b.get().doubt, null);
  k.world.lose("request");
  const v = await look(0, "note");
  assert.deepEqual(await b.confirm(v, { confirmed: true }), { ok: true, value: { state: "unsure" } });
  assert.deepEqual(b.get().doubt, { key: `${T(2)}:5`, pinned: true });
  await b.read();
  assert.ok(b.get().doubt, "not seen isn't not done");
  assert.equal(k.posts().length, 2);
  k.there.set(mixed, T(2), 5, true);
  await b.read();
  assert.equal(b.get().doubt, null);
  // Offline nothing is kept to send later.
  b.show({ ...(await k.record()), online: false });
  const n = k.world.traffic.length, off = await b.review(change(row(T(1), 3), true));
  assert.ok(!off.ok && off.problem.kind === "unreachable");
  assert.equal(k.world.traffic.length, n);
  assert.equal(b.get().state, "old");
});

test("late answers, lost access, unpairing, and the same ids on two desktops", async () => {
  const k = await setup(), r = await k.record(), b = await k.open(r), other = await k.open(await k.record(IDS.laptop), IDS.laptop);
  const g = await b.review(change(row(T(1), 3), true));
  assert.ok(g.ok);
  assert.ok(!(await other.confirm(g.value, { confirmed: true })).ok, "a look at one desktop is no yes for another");
  assert.ok((await b.confirm(g.value, { confirmed: true })).ok);
  await other.read();
  assert.deepEqual([b.get().pins.length, other.get().pins.length, k.pins.get(IDS.laptop)!.saved.length], [1, 0, 0]);
  const breathe = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };
  // An older list that comes after the app left isn't drawn.
  k.hold.at = (q) => q.path.includes("message-pins") && q.nodeId === IDS.studio;
  const late = b.read();
  await breathe();
  b.suspend();
  k.there.set(mixed, T(1), null, true);
  k.hold.go();
  await late;
  assert.deepEqual([b.get().state, b.get().pins.length], ["old", 1]);
  // Access that went takes the list along.
  await b.read();
  assert.equal(b.get().pins.length, 2);
  k.world.desktop(IDS.studio).setLevel("work");
  await b.read();
  assert.deepEqual([b.get().state, b.get().pins.length, b.get().problem?.kind], ["none", 0, "access"]);
  k.world.desktop(IDS.studio).setLevel("admin");
  await b.read();
  b.show({ ...r, chat: { ...r.chat!, origin: "device-run:1" } });
  assert.deepEqual([b.get().state, b.get().pins.length], ["none", 0]);
  // Unpaired while a change is out: it isn't told as done to the next pairing.
  b.show(r);
  await b.read();
  const v = await b.review(change(row(T(2), 2, "added"), true));
  assert.ok(v.ok, JSON.stringify(v));
  k.boards.forget(IDS.studio);
  assert.ok(!(await b.confirm(v.value, { confirmed: true })).ok);
  assert.equal(k.posts().length, 1);
  assert.notEqual(k.boards.hold(IDS.studio, mixed), b);
  assert.equal(other.get().state, "ready");
});

test("an older desktop without pins, and nothing here reaches a mock, React or storage", async () => {
  const k = await setup();
  k.world.desktop(IDS.studio).lacks.add("message-pins");
  const b = await k.open(await k.record());
  assert.match(sayPinProblem(b.get().problem!, "Studio"), /older version/);
  for (const f of ["identity", "board", "words", "index"]) {
    const src = readFileSync(new URL(`../../shared/messagePins/${f}.ts`, import.meta.url), "utf8");
    for (const [, from] of src.matchAll(/ from "([^"]+)"/g)) assert.match(from!, /^\.\/|^\.\.\/(node|automaticPrompts)\/index\.ts$/);
    assert.doesNotMatch(src, /console\.|setItem|\boutcome\??\.\w/);
  }
});
