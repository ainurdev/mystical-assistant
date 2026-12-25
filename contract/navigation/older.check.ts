/* Scrolling back in a chat, in the app itself (app.ts says what is real in here), while this phone's access goes.
   The list is a pretend one: its end is reached by calling what the app gave it, so a real finger and a real screen
   reader are for an emulator. A page is held on its way back, after the desktop has answered. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createDesktops } from "../../mobile/src/data/desktops.ts";
import { createMystical, withholdReceived } from "../../shared/node/index.ts";
import { addPins, pinChat, turnOf } from "../messagePins/mock.ts";
import { DEMO_PAIRING, IDS, type MockWorld } from "../mock/index.ts";
import type { MockChat } from "../mock/desktop.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const S = IDS.studio, L = IDS.laptop, LATE = /Shelf (29|3\d|4[0-8]) /, MORE = "Earlier messages", PIN_MORE = "Read up to 20 earlier turns";
/** The late words themselves, since the whole of what is drawn is too long to read. */
const late = (s: string) => s.match(LATE)?.[0] ?? null;
const wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });
const shelves = (word: string) => Array.from({ length: 60 }, (_, i) => ({ prompt: `${word} ${i + 1} please`, events: [{ type: "text", text: `${word} ${i + 1} is done.` }, { type: "result", result: `${word} ${i + 1} is done.`, cost: 0, elapsed: 3, is_error: false }] as MockChat["events"] }));

/** The same chat id on both machines, sixty turns each: the newest twelve are read on opening, 29 to 48 are the next page. */
function shelfWorld() {
  const world = twinWorld(), put = (at: string, c: MockChat) => { (world.desktop(at)["chats"] as Map<string, MockChat>).set(c.chat.id, c); return c; };
  const chat = put(S, pinChat(2, "Sixty shelves", shelves("Shelf")));
  put(L, pinChat(2, "Laptop shelves", shelves("Jar")));
  const link = world.link as { request: (r: { path: string }) => Promise<unknown> }, ask = link.request.bind(link), held: (() => void)[] = [];
  return {
    world, chat, held, pins: addPins(world).get(S)!,
    hold(on: boolean) { link.request = on ? async (r) => { const got = await ask(r); if (/tail=20/.test(r.path)) await new Promise<void>((ok) => { held.push(ok); }); return got; } : ask; },
    /** Reads of either machine's chat with that id. */
    reads: () => world.traffic.filter((r) => r.path.includes(`sessions/${chat.chat.id}`)).length,
    pages: () => world.traffic.filter((r) => /tail=20/.test(r.path)).map((r) => r.nodeId),
  };
}
const pair = (world: MockWorld) => world.pairNow(S, DEMO_PAIRING.studio.grant);

async function setup(t: TestContext) {
  const k = shelfWorld(), x = createAppHarness(k.world);
  t.after(() => x.end());
  k.pins.set(k.chat.chat.id, turnOf(2, 1), 0, true);
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.until(() => x.has(/^Sixty shelves/), "the lists");
  const open = async () => { await x.tap(/^Sixty shelves/); await x.until(() => x.sees(/Shelf 60 is done/) && x.has(MORE), "the chat"); };
  await open();
  return {
    ...x, ...k, open,
    /** What the list calls when its far end comes near, as this drawing has it. */
    end: () => x.field("transcript")!.props["onEndReached"] as () => void,
    /** All that is drawn, read out, logged or kept. */
    out: () => JSON.stringify([x.texts(), x.nodes().map((n) => [n.props["accessibilityLabel"], n.props["accessibilityHint"], n.props["accessibilityValue"]]), x.said, x.logged, [...x.kept]]),
  };
}
type App = Awaited<ReturnType<typeof setup>>;

test("with access the next page comes by the scroll, by the button and from the pins, at work too", async (t) => {
  const x = await setup(t);
  x.world.desktop(S).setLevel("work"); await x.refresh();
  x.end()(); await x.until(() => x.sees(/Shelf 29 is done/), "the page of the scroll");
  assert.deepEqual(x.pages(), [S]);
  await x.tap(MORE); await x.until(() => x.sees(/Shelf 9 is done/), "the page of the button");
  assert.deepEqual([x.pages(), x.writes().length], [[S, S], 0]);
  const y = await setup(t);
  await y.tap("About this chat"); await y.until(() => y.has(PIN_MORE), "the pin"); await y.tap(PIN_MORE);
  await y.until(() => y.sees(/Shelf 29 is done/), "the page of the pins"); assert.deepEqual(y.pages(), [S]);
});

const GONE: [string, (x: App) => Promise<void>][] = [
  ["reads no chats now", async (x) => { x.world.desktop(S).setLevel("run"); await x.refresh(); }],
  ["removed there", async (x) => { x.world.desktop(S).removeDevice(); await x.refresh(); }],
  ["another machine at its address", async (x) => { x.world.impostors.add(S); await x.refresh(); }],
  ["a teammate's run after all", async (x) => { x.chat.chat.origin = "device-run:sample"; await x.refresh(); }],
  ["unpaired here", async (x) => { await x.tap(/^Back to the sidebar/); await x.tap("Settings"); await x.tap(/^Studio\. /); await x.tap("Forget Studio"); await x.tap("Forget it"); await x.until(() => !x.has(/^Sixty shelves/), "Studio gone"); }],
];
for (const [what, lose] of GONE) {
  test(`${what}: a page on its way isn't shown or read out, and a kept scroll or press asks for nothing`, async (t) => {
    const x = await setup(t), scroll = x.end(), press = x.grab(MORE)!;
    x.hold(true); scroll(); await x.until(() => x.held.length === 1, "a page on its way");
    await lose(x); const from = x.reads();
    x.held[0]!(); await wait(100); await x.settle();
    assert.equal(late(x.out()), null, "when it lands");
    x.hold(false); scroll(); press(); await wait(100); await x.settle();
    assert.equal(late(x.out()), null, "after a kept press");
    assert.deepEqual([x.pages(), x.reads() - from, x.writes().length], [[S], 0, 0]);
  });
}

test("access that comes back reads the same page again once the chat is opened anew, and a press kept from before an unpairing never does", async (t) => {
  const x = await setup(t);
  x.hold(true); x.end()(); await x.until(() => x.held.length === 1, "a page on its way");
  x.world.desktop(S).setLevel("run"); await x.refresh(); x.held[0]!(); await wait(100); await x.settle(); x.hold(false);
  // What was read went with the access, and only opening the chat again reads it.
  x.world.desktop(S).setLevel("admin"); await x.refresh(); await wait(100); await x.settle(); assert.ok(!x.sees(/Shelf \d+ is done/));
  await x.tap(/^Back to the sidebar/); await x.until(() => x.has(/^Sixty shelves/), "its row"); await x.open();
  x.end()(); await x.until(() => x.sees(/Shelf 29 is done/), "the page, asked for anew"); assert.equal(x.pages().length, 2);

  const y = await setup(t), kept = [y.end(), y.grab(MORE)!];
  await GONE.at(-1)![1](y); pair(y.world); await y.refresh(); await y.until(() => y.has(/^Sixty shelves/), "paired anew");
  for (const f of kept) f();
  await wait(100); await y.settle(); assert.deepEqual(y.pages(), []);
});

test("what the open chat holds: nothing late is merged or told, and an answer from before a new start isn't taken for the new one's", async () => {
  const setup = async () => {
    const k = shelfWorld(), kept = new Map<string, string>(), link = withholdReceived(k.world.link), app = createMystical({ link, pairing: k.world.pairing });
    const desktops = createDesktops(app, { getItem: async (n) => kept.get(n) ?? null, setItem: async (n, v) => void kept.set(n, v), removeItem: async (n) => void kept.delete(n), getAllKeys: async () => [...kept.keys()] }, { link });
    await desktops.refresh();
    const s = await desktops.sessions.session(S, k.chat.chat.id), until = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await wait(2); assert.ok(ok()); };
    await until(() => s.getSnapshot().older === "more" && s.getSnapshot().link === "online");
    k.hold(true);
    return { ...k, desktops, s, until, has: () => LATE.test(JSON.stringify([s.record().stored, s.getSnapshot().rows, [...kept]])) };
  };
  for (const lose of ["run", "unpaired"] as const) {
    const k = await setup(); let told = 0;
    const page = k.s.loadOlder(); await k.until(() => k.held.length === 1);
    if (lose === "run") { k.world.desktop(S).setLevel("run"); await k.desktops.refresh(); } else await k.desktops.clear(S);
    k.s.subscribe(() => { if (k.has()) told++; });
    k.held[0]!(); await page; assert.deepEqual([k.has(), told], [false, 0], lose);
    await k.s.loadOlder(); assert.equal(k.pages().length, 1, lose);
    await k.desktops.sessions.suspend();
  }
  // Lowered and raised again while the page was on its way, with the chat read from its end in between.
  const k = await setup(), first = k.s.loadOlder(); await k.until(() => k.held.length === 1);
  k.world.desktop(S).setLevel("run"); await k.desktops.refresh(); await k.s.open(); assert.equal(k.s.getSnapshot().rows.length, 0);
  k.world.desktop(S).setLevel("admin"); await k.desktops.refresh(); await k.s.open();
  const second = k.s.loadOlder(); await k.until(() => k.held.length === 2);
  k.held[0]!(); await first; assert.deepEqual([k.has(), k.s.getSnapshot().older], [false, "loading"], "the first page's answer");
  k.held[1]!(); await second; assert.deepEqual([k.has(), k.s.getSnapshot().older], [true, "more"], "its own");
  await k.desktops.sessions.suspend();
});
