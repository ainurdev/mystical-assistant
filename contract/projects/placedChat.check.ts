/**
 * node --test contract/projects/placedChat.check.ts
 *
 * What an open chat offers and says, by where it works: the real chat engine over the mock desktop,
 * whose rows get the `node`, `mirror` and `origin` that real_placed.py recorded from the real one.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { controlRights } from "../../shared/node/controls.ts";
import { elsewhere } from "../../mobile/src/controls/words.ts";
import { createMystical } from "../../shared/node/index.ts";
import { createSessions, placeWords, type Snapshot } from "../../shared/sessions/index.ts";
import { createDemoWorld, IDS } from "../mock/index.ts";
import { placeOn } from "./sendMock.ts";

type Obj = Record<string, any>;
const { desktop: D, other: OTHER, cases } = JSON.parse(readFileSync(new URL("./placed.json", import.meta.url), "utf8")) as { desktop: string; other: string; cases: Record<string, { list: Obj | null; page: { body: Obj } }> };
const S = IDS.studio, NAME = "Studio";
const wait = (ms = 5) => new Promise((ok) => setTimeout(ok, ms));
const pick = (row: Obj): Obj => ({ node: row.node, mirror: row.mirror, origin: row.origin });

/** The demo's short chat, placed as `row` (a page's row) says. `place` moves it later. */
async function open(t: TestContext, row: Obj | null, level: "admin" | "work" = "admin") {
  const world = createDemoWorld({ latencyMs: 0 }), real = world.link.request.bind(world.link), set = { row };
  world.link.request = async (r) => {
    const got = await real(r), one = (got.body as Obj | null)?.session as Obj | undefined;
    if (one?.id === IDS.shortChat && set.row) for (const [k, v] of Object.entries(pick(set.row))) if (v === undefined) delete one[k]; else one[k] = v;
    return got;
  };
  if (level !== "admin") world.desktop(S).setLevel(level);
  const kept = new Map<string, string>(), app = createMystical(world);
  const sessions = createSessions({ app, storage: { getItem: async (k) => kept.get(k) ?? null, setItem: async (k, v) => void kept.set(k, v), removeItem: async (k) => void kept.delete(k), getAllKeys: async () => [...kept.keys()] } });
  const s = await sessions.session(S, IDS.shortChat), now = () => s.getSnapshot();
  t.after(() => s.close());
  const until = async (ok: () => boolean, what: string) => { for (let i = 0; i < 400 && !ok(); i++) await wait(); assert.ok(ok(), what); };
  await until(() => now().link === "online" && now().access !== "unknown", "the chat");
  const left = () => world.traffic.filter((r) => r.method === "POST" && /\/(run|send|enqueue|steer)$/.test(r.path)).map((r) => r.path.split("/").at(-1));
  /** As ComposerControls and Limits decide whether to show the queue. */
  const shown = (x: Snapshot = now()) => !!x.chat && !!x.desktop && controlRights(x.desktop.rights.level).queue && !x.noQueue && !elsewhere(x.chat);
  return { world, s, now, until, left, shown, place: async (to: Obj) => { set.row = to; await s.open(); await until(() => now().link === "online" && now().chat?.node === to.node, "read again"); } };
}
const page = (name: string): Obj => cases[name]!.page.body.session;

test("P01 the queue is offered in a chat of the desktop's own, and nowhere it isn't sure whose prompt it takes", async (t) => {
  const rows: [string, Obj, Snapshot["noQueue"]][] = [
    ["on the desktop", page("on the desktop"), null], // a worktree's too: its folder is the link's to refuse (T08)
    ["in a worktree", page("a folder inside a worktree"), null],
    ["came back", page("came back"), "returned"],
    ["came back, by its own id", { ...page("came back"), node: JSON.stringify({ id: S }) }, "returned"],
    ["away", page("on the other machine"), "other_machine"],
    ["away, a Butler's task", page("on the other machine, a Butler's task"), "other_machine"],
    ["a copy", page("a copy of the other machine's"), "other_machine"],
    ["a list's id", { origin: "dashboard", node: OTHER }, "other_machine"],
    ...["{", "[]", "null", "7", "laptop", "{}", '{"id":7}', 7, 0, false, true, {}, []].map((node): [string, Obj, Snapshot["noQueue"]] => [`malformed ${JSON.stringify(node)}`, { origin: "dashboard", node }, "unclear"]),
  ];
  for (const [name, row, want] of rows) {
    const k = await open(t, row);
    assert.equal(k.now().noQueue, want, name);
    assert.equal(k.shown(), want === null, name);
    if (want === null) continue;
    k.s.setDraft("Later");
    assert.equal(await k.s.queue(async () => assert.fail(`${name}: asked to queue`)), false, name);
    assert.deepEqual([k.now().draft.text, k.left()], ["Later", []], name);
    if (k.now().access === "drive") assert.match(k.now().notice?.text ?? "", { returned: /worked on another machine before/, other_machine: /runs on another machine/, unclear: /doesn't say clearly/ }[want as "unclear"], name);
  }
});

test("P02 a chat that moves while the phone looks is judged by its new place, and access that is gone opens nothing", async (t) => {
  const k = await open(t, page("on the desktop"));
  for (const [to, want] of [["on the other machine", "other_machine"], ["came back", "returned"]] as const) {
    await k.place(page(to));
    assert.equal(k.now().noQueue, want);
  }
  const less = await open(t, page("on the desktop"), "work");
  assert.deepEqual([less.now().access, less.now().noQueue, less.shown()], ["read", "level", false]);
  const far = await open(t, page("on the other machine"), "work");
  assert.deepEqual([far.now().access, far.now().noQueue], ["read", "other_machine"]);
  const lost = await open(t, page("came back"));
  lost.world.desktop(S).setLevel("run");
  await lost.s.open();
  await lost.until(() => lost.now().access === "none", "nothing to read any more");
  assert.deepEqual([lost.shown(), await lost.s.queue(async () => assert.fail("asked to queue"))], [false, false]);
  assert.equal(placeWords(lost.now().chat, S, NAME).on, "Not known here");
  lost.world.desktop(S).removeDevice();
  await lost.s.open();
  await lost.until(() => lost.now().link !== "online", "unpaired");
  assert.deepEqual([lost.shown(), lost.left()], [false, []]);
});

test("P03 words for the turn of a task on another machine go into that turn, once, and into no queue", async (t) => {
  const k = await open(t, page("on the desktop"));
  k.s.setDraft("long");
  await k.until(() => !!placeOn(k.s), "where it runs");
  assert.equal(await k.s.send({ place: placeOn(k.s) }), true);
  await k.until(() => k.now().turn.state === "live", "it works");
  await k.place(page("on the other machine, a Butler's task"));
  await k.until(() => k.now().turn.state === "live", "it still works");
  k.s.setDraft("Also this");
  assert.equal(await k.s.queue(async () => assert.fail("asked to queue")), false);
  assert.equal(await k.s.add(), true);
  assert.deepEqual(k.left(), ["send", "steer"]);
});

test("P04 the Session tab says where it works, by a list's row and by a page's", () => {
  const on = (row: Obj, id = D) => placeWords(row as Snapshot["chat"], id, NAME);
  for (const name of ["on the desktop", "came back", "a folder inside a worktree", "a project outside"]) for (const row of [cases[name]!.list!, page(name)]) {
    assert.deepEqual([on(row).on, on(row).may], [NAME, null], name);
    assert.match(on(row).works, /works on Studio with that computer's rights/, name);
  }
  for (const name of ["on the other machine", "on the other machine, a Butler's task", "on the other machine, in a folder of its own", "on the other machine, at work"]) for (const row of [cases[name]!.list!, page(name)]) {
    assert.equal(on(row).on, "Another machine, through Studio", name);
    assert.match(on(row).works, /^The agent works on another machine/, name);
    assert.doesNotMatch(on(row).may!, /write in it/, name);
  }
  const copy = cases["a copy of the other machine's"]!;
  for (const row of [copy.list!, copy.page.body.session]) assert.equal(on(row).on, "Another machine. Studio has a copy");
  for (const node of ["{", "{}", "laptop", 0, 7, []]) { const x = on({ node }); assert.match(x.on, /^Not clear/); assert.doesNotMatch(x.works, /Studio/); }
  assert.equal(on({ id: "x" }).on, "Not known here", "its own chat at run: no row says where");
  assert.equal(placeWords(null, D, NAME).on, "Not known here");
  // The tab says these words and has no rule of its own.
  const tab = readFileSync(new URL("../../mobile/src/sessions/SessionDetail.tsx", import.meta.url), "utf8");
  assert.match(tab, /placeWords\(now\.chat, nodeId, name, now\.place\?\.state === "known"\)/);
  assert.doesNotMatch(tab, /chat\??\.node/);
});
