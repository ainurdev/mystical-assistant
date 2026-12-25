/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/tools.check.ts
   What a person can do over an open chat, on the app's own link, lists and sessions, put together as App.tsx and
   ChatTools.tsx do: it stops with this phone's access, by whichever word comes first, and never crosses desktops. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { MockSuggestions } from "../../../contract/composerSuggestions/mock.ts";
import { addFiles, demoFiles } from "../../../contract/files/mock.ts";
import { addPins, PIN_CHATS, withPins } from "../../../contract/messagePins/mock.ts";
import { createMockWorld, demoDesktops, IDS, manualClock } from "../../../contract/mock/index.ts";
import { addReceived, DEVICE_RUN, TEAM_CHAT } from "../../../contract/mock/received.ts";
import { ENDING_CHATS, withEndings } from "../../../contract/turnOutcomes/mock.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { askFor, chatWords, createBox, createComposerSuggestions, createSuggester, gateOf as typingGate, optionsFrom, readSpot, type DraftOwner } from "../../../shared/composerSuggestions/index.ts";
import { closedFor, createPinBoards, rowPin } from "../../../shared/messagePins/index.ts";
import { createMystical, withholdReceived, type Level } from "../../../shared/node/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import type { ChatSession } from "../../../shared/sessions/index.ts";
import { createDesktops } from "../data/desktops.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { recordOf } from "../messagePins/record.ts";
import { accessAt, asOfNow, levelNow, pinsAsOfNow, type Listed } from "./latest.ts";

const S = IDS.studio, L = IDS.laptop, CHAT = IDS.longChat;
const breathe = async () => { for (let i = 0; i < 80; i++) await new Promise((r) => setImmediate(r)); };

async function setup() {
  const clock = manualClock(), specs = withPins(withEndings(demoDesktops()));
  addReceived(specs.find((d) => d.id === S)!);
  // The same chat id on both, as after a copied state folder.
  const theirs = specs.find((d) => d.id === L)!.chats[0]!;
  theirs.chat.id = CHAT;
  specs.find((d) => d.id === L)!.chats.push(structuredClone(specs.find((d) => d.id === S)!.chats.find((c) => c.chat.id === PIN_CHATS.mixed)!));
  const world = createMockWorld(specs, { clock, latencyMs: 0 });
  world.pairNow(S, { network: "both", level: "admin", kind: "mine" });
  world.pairNow(L, { network: "tailscale", level: "admin", kind: "mine" });
  const projects = addProjects(world, demoProjects());
  addFiles(world, demoFiles());
  for (const d of world.desktops.values()) new MockSuggestions(d);
  const pins = addPins(world);
  const had = new Map<string, string>(), storage = { getItem: async (k: string) => had.get(k) ?? null, setItem: async (k: string, v: string) => void had.set(k, v), removeItem: async (k: string) => void had.delete(k), getAllKeys: async () => [...had.keys()] };
  const link = ruleless(pinWorktrees(withholdReceived(quietLink(world.link)), storage).link), app = createMystical({ link, pairing: world.pairing });
  const desktops = createDesktops(app, storage, { link, clock: { now: clock.now, sleep: () => new Promise<void>(() => {}) } });
  await desktops.refresh();
  const open = async (node: string, id: string) => { const s = await desktops.sessions.session(node, id); await breathe(); return s; };
  const asked = (path: RegExp) => world.traffic.filter((r) => path.test(r.path)).map((r) => r.nodeId);
  return { world, projects, pins, link, app, desktops, open, asked, had };
}
type Phone = Awaited<ReturnType<typeof setup>>;

/** The message field over one chat, without React. */
function field(k: Phone, session: ChatSession) {
  const box = createBox(), engine = createComposerSuggestions({ link: k.link });
  const chat: DraftOwner = { getSnapshot: () => asOfNow(k.desktops, session.getSnapshot()), setDraft: session.setDraft }, suggester = createSuggester({ engine, chat, box });
  const type = (words: string, caret = words.length) => { session.setDraft(words); box.put(words, caret); };
  const now = () => { const at = box.get(); return { gate: typingGate(chat.getSnapshot()), spot: at && readSpot(at) }; };
  const look = async () => {
    const { gate, spot } = now(), ask = gate && spot && askFor(spot, gate);
    assert.ok(gate && spot && ask && typeof ask === "object", JSON.stringify([gate, spot, ask]));
    await suggester.look(gate, spot, ask);
    const got = suggester.get();
    return { gate, spot, options: got?.state === "found" ? optionsFrom(spot, [], got.found) : [] };
  };
  return { engine, suggester, type, now, look, draft: () => session.getSnapshot().draft.text };
}

test("the lower access counts, and none does once a desktop refused this phone or another machine answered", () => {
  const lists = (level: Level | null, kind?: string, listed = true): Listed => ({ contact: () => ({ problem: kind ? { kind, message: "" } as never : null }), level: () => level, data: () => ({ machines: listed ? [{ id: S }] : [] }) });
  assert.deepEqual((["admin", "work", "run", null] as const).map((l) => levelNow(lists(l), S, "admin")), ["admin", "work", "run", "admin"]);
  assert.equal(levelNow(lists("admin"), S, "work"), "work", "the open chat can be the newer one too");
  for (const kind of ["wrong_machine", "address", "refused", "not_paired", "access"]) assert.equal(levelNow(lists("admin", kind), S, "admin"), null, kind);
  assert.equal(levelNow(lists("admin", "unreachable"), S, "admin"), "admin", "silence takes nothing away");
  assert.deepEqual([levelNow(lists("admin", undefined, false), S, "admin"), levelNow(lists("admin"), S, null)], [null, null]);
});

/** The ways this phone's say in a desktop ends, as its lists hear of them. */
const LOST: [string, (k: Phone) => Promise<void>][] = [
  ["lowered to Work", (k) => { k.world.desktop(S).setLevel("work"); return k.desktops.refresh(); }],
  ["lowered to Run", (k) => { k.world.desktop(S).setLevel("run"); return k.desktops.refresh(); }],
  ["taken off its list", (k) => { k.world.desktop(S).removeDevice(); return k.desktops.refresh(); }],
  ["another machine answers", (k) => { k.world.impostors.add(S); return k.desktops.refresh(); }],
  ["forgotten here", (k) => k.desktops.clear(S)],
];

test("a suggestion goes into the draft of its own chat, at the caret, and nothing is sent", async () => {
  const k = await setup(), s = await k.open(S, CHAT), other = await k.open(L, CHAT), f = field(k, s);
  other.setDraft("on the laptop");
  f.type("Look at src/ba and stop", 14);
  const { gate, spot, options } = await f.look(), file = options.find((o) => o.put === "src/basket.ts");
  assert.ok(file, JSON.stringify(options));
  assert.deepEqual([...new Set(k.asked(/files\/tree/))], [S]);
  assert.equal(f.suggester.take(gate, spot, file)?.caret, 21);
  assert.deepEqual([f.draft(), other.getSnapshot().draft.text], ["Look at src/basket.ts and stop", "on the laptop"]);
  assert.equal(f.suggester.take(gate, spot, file), null, "a second press on the same row");
  assert.ok(!k.world.traffic.some((r) => r.method === "POST" && /api\/(run|queue)/.test(r.path)));
  await k.desktops.sessions.suspend();
});

test("a press on a list that is still drawn does nothing once access fell or the chat works elsewhere", async () => {
  const lost: [string, (k: Phone, s: ChatSession) => Promise<void> | void][] = [
    ...LOST,
    ["in another folder", (k, s) => { k.projects.get(S)!.moveChat(CHAT, "/home/you/work/shop"); return s.open(); }],
    ["typed on", (_k, s) => s.setDraft("src/bas")],
  ];
  for (const [name, act] of lost) {
    const k = await setup(), s = await k.open(S, CHAT), f = field(k, s);
    f.type("src/ba");
    const { gate, spot, options } = await f.look();
    assert.ok(options.length, name);
    await act(k, s);
    await breathe();
    const before = f.draft();
    assert.equal(f.suggester.take(gate, spot, options[0]!), null, name);
    assert.equal(f.draft(), before, name);
    await k.desktops.sessions.suspend();
  }
});

test("an answer that comes after access was lost isn't shown, and the draft stays as it is typed", async () => {
  const k = await setup(), s = await k.open(S, CHAT), f = field(k, s);
  f.type("src/ba");
  const { gate, spot } = f.now(), ask = spot && gate && askFor(spot, gate);
  assert.ok(gate && spot && ask && typeof ask === "object");
  const going = f.suggester.look(gate, spot, ask);
  f.engine.forget(S);                                   // App.tsx: the lists heard of another access
  await going;
  assert.notEqual(f.suggester.get()?.state, "found");
  const again = f.suggester.look(gate, spot, ask);
  f.type("src/ba and more");
  await again;
  assert.deepEqual([f.suggester.get(), f.draft()], [null, "src/ba and more"]);
  await k.desktops.sessions.suspend();
});

test("words of the chat come from rows that the real session marked: a person's and good answers, never a failed turn's", async () => {
  const k = await setup(), turns = k.world.desktop(S)["chats"].get(CHAT)!.turns, last = turns.at(-1)!;
  Object.assign(last, { prompt: "look at asked_here", sent_by: "dashboard" });
  Object.assign(turns.at(-2)!, { prompt: "a check said log_line", sent_by: "mystical:check" });
  Object.assign(turns.at(-3)!, { prompt: "nobody_says who" });
  const s = await k.open(S, CHAT), now = s.getSnapshot(), words = chatWords(now.rows, now.turn);
  assert.ok(words.includes("asked_here"));
  assert.ok(!words.includes("log_line") && !words.includes("nobody_says"), words.join());
  assert.ok(now.rows.some((r) => r.k === "text" && r.answer && r.sound));
  for (const id of [ENDING_CHATS.every, ENDING_CHATS.odd, ENDING_CHATS.signIn]) {
    const t = await k.open(S, id), at = t.getSnapshot();
    assert.ok(at.rows.length);
    assert.doesNotMatch(JSON.stringify([chatWords(at.rows, at.turn), at.rows.filter((r) => r.k === "text" && r.sound)]), /PRIVATE|token|\/home/, id);
  }
  await k.desktops.sessions.suspend();
});

test("a teammate's chat, a hosted run and a copy take no suggestion and give no word", async () => {
  const k = await setup();
  for (const id of [TEAM_CHAT, DEVICE_RUN, "4".padStart(32, "0")]) {
    const s = await k.open(S, id), now = asOfNow(k.desktops, s.getSnapshot());
    assert.equal(typingGate(now), null, id);
    if (now.received) assert.deepEqual(chatWords(now.rows, now.turn), []);
  }
  await k.desktops.sessions.suspend();
});

/** One chat's pins as WithPins has them, and the row "The shelf is sorted." */
async function pinning(k: Phone, node: string) {
  const s = await k.open(node, PIN_CHATS.mixed), boards = createPinBoards({ link: k.link, desktop: (id) => k.app.desktop(id) }), board = boards.hold(node, PIN_CHATS.mixed);
  const record = () => { const r = recordOf(s, s.getSnapshot()); assert.ok(r, "rows and events of one drawing"); return pinsAsOfNow(k.desktops, r); };
  /** What App.tsx and WithPins do when the lists change. */
  const heard = () => { if (accessAt(k.desktops, node) === "ended") boards.suspend(node); board.show(record()); };
  heard();
  await board.read();
  const row = record().rows.find((x) => x.k === "text" && x.text === "The shelf is sorted.")!, pin = rowPin(record(), row);
  assert.ok(pin?.ok);
  return { s, boards, board, record, heard, row, ref: pin.ref };
}
const pinWrites = (k: Phone) => k.world.traffic.filter((r) => r.method === "POST" && r.path.endsWith("message-pins")).map((r) => r.nodeId);

test("one yes pins one message on one desktop, a second press sends nothing, and the same ids elsewhere stay as they are", async () => {
  const k = await setup(), a = await pinning(k, S), z = await pinning(k, L), look = await a.board.review({ row: a.row, ref: a.ref, pinned: true });
  assert.ok(look.ok);
  assert.equal((await z.board.confirm(look.value, { confirmed: true })).ok, false, "a yes for Studio is none for Laptop");
  const both = await Promise.all([a.board.confirm(look.value, { confirmed: true }), a.board.confirm(look.value, { confirmed: true })]);
  assert.deepEqual(both.map((r) => r.ok), [true, false]);
  assert.deepEqual([pinWrites(k), k.pins.get(S)!.saved.length, k.pins.get(L)!.saved.length], [[S], 1, 0]);
  assert.deepEqual([a.board.get().pins.length, z.board.get().pins.length], [1, 0]);
  assert.doesNotMatch(JSON.stringify([a.board.get(), look, ...k.had]), /PRIVATE|shelf/i);
  await k.desktops.sessions.suspend();
});

test("a pin that was looked at isn't set once access fell, and its marks go", async () => {
  for (const [name, act] of LOST) {
    const k = await setup(), p = await pinning(k, S), look = await p.board.review({ row: p.row, ref: p.ref, pinned: true });
    assert.ok(look.ok, name);
    await act(k);
    p.heard();
    assert.ok(closedFor(p.record()), name);
    assert.equal(rowPin(p.record(), p.row), null, `${name}: no button`);
    assert.equal((await p.board.confirm(look.value, { confirmed: true })).ok, false, name);
    assert.deepEqual([pinWrites(k), k.pins.get(S)!.saved.length], [[], 0], name);
    await k.desktops.sessions.suspend();
  }
});

test("access that ends while the yes is looked at again stops it before the write", async () => {
  const k = await setup(), p = await pinning(k, S), look = await p.board.review({ row: p.row, ref: p.ref, pinned: true });
  assert.ok(look.ok);
  const going = p.board.confirm(look.value, { confirmed: true });
  p.boards.suspend(L);
  p.boards.suspend(S);
  assert.deepEqual(await going, { ok: false, problem: { kind: "stale" } });
  assert.deepEqual(pinWrites(k), []);
  await k.desktops.sessions.suspend();
});
