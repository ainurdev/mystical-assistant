/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/runs.check.ts
   Device runs in the app's own chats, lists, search and queue, over its own link: what a teammate's run holds and what a
   run wrote back is in nothing that can be drawn, and nothing is asked of a run's chat or of the devices route. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { addDeviceRuns, PRIVATE, returnedPrompt, RUNS } from "../../../contract/deviceRuns/mock.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, manualClock } from "../../../contract/mock/index.ts";
import { sentRuns, withoutReport, type Contact } from "../../../shared/deviceRuns/index.ts";
import { createMystical, withholdReceived } from "../../../shared/node/index.ts";
import { createSessions } from "../../../shared/sessions/index.ts";
import { createPhoneControls } from "../controls/phone.ts";
import { readMessage } from "../controls/search.ts";
import { createDesktops } from "../data/desktops.ts";
import { quietLink } from "../data/quiet.ts";

const S = IDS.studio, L = IDS.laptop, HOSTED = [RUNS.going, RUNS.done, RUNS.failed, RUNS.stopped, RUNS.cancelled];
const breathe = async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r)); };
async function setup() {
  const clock = manualClock(), world = createMockWorld(demoDesktops(), { clock, latencyMs: 0 }), runs = addDeviceRuns(world, clock);
  for (const n of ["studio", "laptop"] as const) { const { grant, code } = DEMO_PAIRING[n]; world.desktop(IDS[n]).openCode(grant, code, true); world.pairNow(IDS[n], grant); }
  const had = new Map<string, string>(), storage = { getItem: async (k: string) => had.get(k) ?? null, setItem: async (k: string, v: string) => void had.set(k, v), removeItem: async (k: string) => void had.delete(k), getAllKeys: async () => [...had.keys()] };
  const placed = withholdReceived(quietLink(world.link)), controls = createPhoneControls({ app: createMystical({ link: placed, pairing: world.pairing }), queueTarget: () => ({ state: "exact" }), now: clock.now, lists: placed.rows }), { app } = controls;
  await app.desktop(S).connect(); await app.desktop(L).connect();
  /** The other one's sleep takes no time, so a chat that is watched would never let go. */
  const still = { now: clock.now, sleep: () => new Promise<void>(() => {}) };
  return { clock, still, world, runs, had, placed, storage, controls, app, opened: () => [...runs.values()].flatMap((r) => r.opened) };
}

test("the list, before and after it is read: a run is named by its kind, opens nothing and asks for nothing", async () => {
  for (const loaded of [true, false]) {
    const k = await setup(), sessions = createSessions({ app: k.app, storage: k.storage, clock: k.still });
    if (loaded) for (const n of [S, L]) {
      const l = await sessions.chats(n);
      assert.ok(l.ok);
      const mine = l.value.chats.filter((c) => [...HOSTED, RUNS.copy].includes(c.id as never));
      assert.equal(mine.length, n === S ? 5 : 2);
      assert.deepEqual([...new Set(mine.map((c) => c.title))], [n === S ? "A teammate's device run · shop #81" : "A teammate's run"], "only full access learns which");
      assert.ok(mine.every((c) => c.readOnly === "received" && c.project === "" && !("branch" in c)));
      assert.equal(l.value.busy?.has(RUNS.going) ?? null, n === S || null, "at work it isn't told");
      assert.doesNotMatch(JSON.stringify(l.value), new RegExp(PRIVATE));
    }
    for (const [n, id] of [...HOSTED.map((x) => [S, x]), [L, RUNS.copy], [L, RUNS.done]] as [string, string][]) {
      const s = await sessions.session(n, id);
      await breathe();
      const now = s.getSnapshot();
      assert.deepEqual([now.received, now.rows, now.runs, await s.send()], ["device_run", [], null, false]);
      assert.doesNotMatch(JSON.stringify(now), new RegExp(`${PRIVATE}|SAMPLE_ENV`));
    }
    assert.doesNotMatch(JSON.stringify([S, L].map(k.placed.rows)), new RegExp(PRIVATE));
    assert.deepEqual(k.opened(), []);
    await sessions.suspend();
  }
});

test("a chat that asked for runs stays writable, and shows neither what it asked nor what came back", async () => {
  const k = await setup(), sessions = createSessions({ app: k.app, storage: k.storage, clock: k.still }), s = await sessions.session(S, RUNS.asked);
  await breathe();
  const now = s.getSnapshot(), drawn = JSON.stringify({ ...now, runs: null });
  assert.equal(now.access, "drive");
  assert.doesNotMatch(drawn, new RegExp(`${PRIVATE}|API_KEY`));
  assert.match(drawn, /Asked for a test on a shared Mac/);
  assert.match(drawn, /Allowed: a test on a shared Mac/);
  assert.match(drawn, /A device run this chat sent came back/);
  const all = sentRuns({ nodeId: S, chatId: RUNS.asked }, now.runs!.turns, { partial: now.runs!.partial });
  assert.deepEqual(all.marks.map((m) => m.k), ["returned", "cancel", "asked", "asked", "returned", "asked"]);
  assert.doesNotMatch(JSON.stringify(all), new RegExp(PRIVATE), "what the page over the chat is made of");
  assert.equal(now.readAt, k.clock.now() / 1000);
  const plain = await sessions.session(S, IDS.shortChat);
  await breathe();
  assert.equal(plain.getSnapshot().runs, null);
  assert.doesNotMatch(JSON.stringify([...k.had]), new RegExp(PRIVATE));
  await sessions.suspend();
});

test("found words of a report or a run are in no list and no found message, and the prompt isn't yours", async () => {
  const k = await setup(), data = { machines: [{ id: S, name: "Studio", state: "online" as const, workspaces: [] }, { id: L, name: "Laptop", state: "online" as const, workspaces: [] }], chats: [], projects: [] }, t = k.controls.transcripts;
  for (const words of [PRIVATE, "API_KEY", "The device run you sent"]) {
    await t.search(words, { machine: null, workspace: null }, data);
    assert.doesNotMatch(JSON.stringify(t.get()!.hits), new RegExp(`${PRIVATE}|API_KEY`), words);
    assert.ok(t.get()!.hits.every((h) => h.id === RUNS.asked), words);
  }
  const d = k.app.desktop(S), page = await d.chat(RUNS.asked);
  assert.ok(page.ok);
  const back = page.value.turns.find((x) => x.sent_by === "mystical:device")!, at = { nodeId: S, project: "/", chatId: RUNS.asked, turnId: back.id }, last = page.value.events.filter((e) => e.turn_id === back.id).at(-1)!;
  for (const seq of [null, last.seq]) {
    const f = await readMessage(d, { ...at, seq });
    assert.ok(f.ok);
    assert.equal(f.value.byMystical, true);
    assert.doesNotMatch(JSON.stringify(f), new RegExp(PRIVATE));
  }
  assert.deepEqual(k.opened(), []);
});

test("a hit in a chat no row places says only that, and can't be opened", async () => {
  const k = await setup(), blind = createPhoneControls({ app: k.app, queueTarget: () => ({ state: "exact" }), now: k.clock.now });
  await blind.transcripts.search("reading list", { machine: S, workspace: null }, { machines: [{ id: S, name: "Studio", state: "online", workspaces: [] }], chats: [], projects: [] });
  const hits = blind.transcripts.get()!.hits;
  assert.ok(hits.length);
  assert.ok(hits.every((h) => h.opens === false && !/reading list/i.test(h.title + h.snippet) && h.project === "" && h.turn === undefined));
});

test("a report that waits in the queue is drawn without its words, and acted on as it came", async () => {
  const k = await setup();
  k.world.desktop(S).queueThere(RUNS.asked, returnedPrompt("The device run you sent finished on `Mac mini`: Done."), true);
  const list = await k.app.desktop(S).controls.queue({ id: RUNS.asked, project: "/" } as never);
  assert.ok(list.ok);
  const row = { ...list.value.items.at(-1)!, status: "queued" as const, surface: "rivendell" }, was = JSON.stringify(row);
  assert.doesNotMatch(JSON.stringify(withoutReport(row)), new RegExp(PRIVATE));
  assert.equal(JSON.stringify(row), was);
  assert.equal(sentRuns({ nodeId: S, chatId: RUNS.asked }, [], { queue: [row] }).marks[0]!.k, "returned");
});

test("what is said of a run goes by its own desktop's last answer: lowered, silent, cleared", async () => {
  const k = await setup(), desks = createDesktops(k.app, k.storage, { link: k.placed, clock: k.clock }), at = { machine: S, id: RUNS.going };
  await desks.refresh();
  let c: Contact = desks.contact(S);
  assert.deepEqual([c.desktop?.rights.level, c.problem, c.readAt, desks.busy(at), desks.busy({ ...at, id: RUNS.done })], ["admin", null, k.clock.now() / 1000, true, false]);
  k.world.down.add("lan");
  await desks.refresh();
  c = desks.contact(S);
  assert.deepEqual([c.desktop?.rights.level, c.problem?.kind, desks.busy(at)], ["admin", "unreachable", null], "kept with its age");
  k.world.down.delete("lan");
  k.world.desktop(S).setLevel("work");
  await desks.refresh();
  assert.deepEqual([desks.contact(S).desktop?.rights.level, desks.contact(S).problem], ["work", null]);
  k.world.desktop(S).removeDevice();
  await desks.refresh();
  assert.equal(desks.contact(S).desktop, null);
  void desks.clear(S);
  assert.deepEqual([desks.contact(S).readAt, desks.busy(at)], [null, null]);
  assert.deepEqual(k.opened(), []);
});
