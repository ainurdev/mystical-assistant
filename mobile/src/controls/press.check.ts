/* npm run check, in mobile/. A press on Model, Effort or Permissions counts for what was on screen,
   once, and never past what this phone knows. Drawn here as RunSheet.tsx draws it, without React:
   the sheet itself was tried on the emulator. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { IDS, manualClock } from "../../../contract/mock/index.ts";
import { createProfilesDemo } from "../../../contract/profiles/mock.ts";
import { createMystical, type Chat, type NodeLink } from "../../../shared/node/index.ts";
import { createSessions, type ChatSession } from "../../../shared/sessions/index.ts";
import { shownRun } from "./mode.ts";
import { createPhoneControls } from "./phone.ts";
import { createPress, standOf, type Ticket } from "./press.ts";

const S = IDS.studio, L = IDS.laptop, C = IDS.shortChat, HAIKU = "claude-haiku-5-5", OPUS = "claude-opus-5-5";
const until = async (ok: () => boolean) => { for (let i = 0; i < 400 && !ok(); i++) await new Promise((go) => setTimeout(go, 5)); assert.ok(ok()); };

async function setup() {
  const at = manualClock(), { world, profiles } = createProfilesDemo({ clock: at, latencyMs: 0 }), clock = { now: at.now, sleep: () => new Promise<void>((ok) => { setTimeout(ok, 1e6).unref(); }) };
  /** Holds an answer back until it is let go. */
  let gate: { path: string; open: Promise<void> } | null = null;
  const link: NodeLink = { ...world.link, async request(r) { const got = await world.link.request(r); if (gate && r.path.includes(gate.path)) await gate.open; return got; } };
  const hold = (path: string) => { let go = () => {}; gate = { path, open: new Promise((ok) => { go = () => { gate = null; ok(); }; }) }; return go; };
  const app = createMystical({ link, pairing: world.pairing }), controls = createPhoneControls({ app, queueTarget: () => ({ state: "exact" }), now: at.now }), kept = new Map<string, string>();
  const storage = { getItem: async (k: string) => kept.get(k) ?? null, setItem: async (k: string, v: string) => { kept.set(k, v); }, removeItem: async (k: string) => { kept.delete(k); }, getAllKeys: async () => [...kept.keys()] };
  const sessions = createSessions({ app: controls.app, storage: storage as never, clock });
  const opened = async (node: string) => { const s = await sessions.session(node, C); await until(() => s.getSnapshot().link === "online"); await controls.app.desktop(node).chats(); return s; };
  /** Only these change something: the same route without a pick reads. */
  const writes = () => world.traffic.filter((r) => r.method === "POST" && ((r.path.includes("session/settings") && "pick" in (r.body as object)) || r.path.includes("session/profile")));
  const chat = () => world.desktop(S)["chats"].get(C)!.chat as Chat;
  /** The one sheet, on whichever chat it is opened. */
  const press = createPress();
  function draw(s: ChatSession, open = true) {
    const node = s.getSnapshot().nodeId;
    const standNow = () => { const now = s.getSnapshot(); return standOf(now, controls.rowOf(node, C).get(), controls.modes.of(node, C).get(), controls.barred(node, now.chat), "Studio"); };
    const stand = standNow(), ticket: Ticket = { key: stand.key }, now = s.getSnapshot(), is = shownRun(now, controls.modes.of(node, C).get(), controls.rowOf(node, C).get());
    press.show(open && !stand.why ? ticket : null);
    return { why: stand.why, async model(model: string) {
      if (!now.chat || !press.take(ticket, standNow())) return "dead";
      return (await controls.pick(node, now.chat, { desktop: "Studio", pick: { model }, was: is, still: () => standNow().key === ticket.key })).state;
    } };
  }
  return { world, profiles, controls, opened, writes, chat, draw, hold, d: controls.app.desktop(S), desk: world.desktop(S) };
}

test("an allowed press writes once, with the chat, the model and its pick; a second tap in the same frame writes nothing", async () => {
  const { opened, draw, writes, chat } = await setup(), s = await opened(S), sheet = draw(s);
  assert.equal(sheet.why, null);
  assert.deepEqual(await Promise.all([sheet.model(HAIKU), sheet.model(HAIKU), sheet.model(OPUS)]), ["set", "dead", "dead"]);
  assert.equal(writes().length, 1);
  assert.deepEqual([(writes()[0]!.body as { session_id: string }).session_id, chat().model], [C, HAIKU]);
  assert.equal(await sheet.model(OPUS), "dead", "the drawing was used up");
  assert.equal(await draw(s).model(OPUS), "set");
  assert.equal(writes().length, 2);
});

test("a press kept from an earlier drawing is dead once this phone knows of another model, login, agent or access", async () => {
  for (const [what, change] of [
    ["model", (x) => { x.chat().model = OPUS; }],
    ["model, read by the open chat", (x) => { x.chat().model = OPUS; }],
    ["login", (x) => { x.chat().profile_id = "p_second"; }],
    ["agent", (x) => { x.chat().profile_id = "p_codex"; }],
    ["access", (x) => { x.desk.setLevel("run"); }],
  ] as [string, (x: Awaited<ReturnType<typeof setup>>) => void][]) {
    const x = await setup(), s = await x.opened(S), old = x.draw(s);
    change(x);
    // Any read tells it: the desktop's list, or its hello. The open chat hasn't heard yet.
    if (what === "access") await x.d.connect(); else if (what.includes("open chat")) await s.open(); else await x.d.chats();
    assert.equal(await old.model(HAIKU), "dead", what);
    assert.equal(x.writes().length, 0, what);
  }
});

test("lowered access that any read has heard of locks the row on screen, though the open chat still says it may", async () => {
  const { opened, draw, writes, desk, d } = await setup(), s = await opened(S);
  desk.setLevel("work");
  await d.connect();
  assert.equal(s.getSnapshot().access, "drive");
  const now = draw(s);
  assert.match(now.why!, /access on Studio doesn't include/);
  assert.equal(await now.model(HAIKU), "dead");
  desk.setLevel("admin");
  await d.connect();
  assert.equal(await draw(s).model(HAIKU), "set");
  assert.equal(writes().length, 1);
});

test("a press belongs to one opening of the sheet on one desktop's chat", async () => {
  const { opened, draw, writes, controls, world } = await setup(), s = await opened(S), old = draw(s);
  draw(s, false);
  assert.equal(await old.model(HAIKU), "dead", "shut");
  const again = draw(s);
  assert.equal(await old.model(HAIKU), "dead", "opened again, and all the same is on screen");
  // Laptop has a chat with the very same id, as after a copied state folder.
  const there = world.desktop(S)["chats"].get(C)!;
  world.desktop(L)["chats"].set(C, { ...there, chat: { ...there.chat } });
  world.desktop(L).setLevel("admin");
  await controls.app.desktop(L).connect();
  const other = draw(await opened(L));
  assert.equal(await again.model(HAIKU), "dead");
  assert.equal(writes().length, 0);
  assert.equal(await other.model(HAIKU), "set");
  assert.deepEqual(writes().map((r) => r.nodeId), [L]);
});

test("whoever calls pick: one at a time, not without access, not after unpairing, and not for a state that is gone", async () => {
  const x = await setup(), s = await x.opened(S), { controls, writes, desk, d } = x, chat = s.getSnapshot().chat!, was = { model: null, mode: "auto", effort: null, profile: null };
  const go = (still = () => true) => controls.pick(S, chat, { desktop: "Studio", pick: { model: HAIKU }, was, still });
  assert.equal((await go(() => false)).state, "moved");
  assert.equal(writes().length, 0);
  assert.deepEqual((await Promise.all([go(), go()])).map((r) => r.state), ["set", "refused"]);
  assert.equal(writes().length, 1);
  desk.setLevel("run");
  await d.connect();
  assert.equal((await go()).state, "refused");
  desk.setLevel("admin");
  await d.connect();
  controls.clear(S);
  const off = await go();
  assert.ok(off.state === "refused" && /isn't connected to this phone/.test(off.message));
  assert.equal(writes().length, 1);
});

test("what changes while a pick reads first stops it before its write", async () => {
  for (const what of ["access", "state", "unpaired"] as const) {
    const x = await setup(), s = await x.opened(S), chat = s.getSnapshot().chat!, careful = x.profiles.get(S)!.get("p_careful")!, let_go = x.hold("profiles");
    let still = true;
    const going = x.controls.pick(S, chat, { desktop: "Studio", pick: { profile: careful }, was: { model: null, mode: "auto", effort: null, profile: null }, still: () => still });
    await new Promise((ok) => setTimeout(ok, 20));
    if (what === "access") { x.desk.setLevel("work"); await x.d.connect(); }
    if (what === "state") still = false;
    if (what === "unpaired") x.controls.clear(S);
    let_go();
    assert.equal((await going).state, what === "state" ? "moved" : "refused", what);
    assert.equal(x.writes().length, 0, what);
  }
});

test("a change there that nobody told this phone yet can't stop a press, and the desktop has the last word on it", async () => {
  const { opened, draw, writes, desk, chat } = await setup(), s = await opened(S), old = draw(s);
  desk.setLevel("run");
  assert.equal(await old.model(HAIKU), "refused");
  assert.equal(writes().length, 1, "one write, not repeated");
  assert.notEqual(chat().model, HAIKU);
});
