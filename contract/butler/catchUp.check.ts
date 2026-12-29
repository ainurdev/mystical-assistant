/**
 * node --test contract/butler/catchUp.check.ts: what the tasks said while you were away, from the board of the app's own screens.
 * The desktop has it on top of its board (Unread finding, Updates, Follow-ups, Retro). Nothing here has a size: only the order is checked.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { IDS } from "../mock/index.ts";
import { openBoard } from "./screens.ts";

const WAYS = ["lan", "tailscale", "cloudflare"] as const;
async function setup(t: TestContext, seed?: (x: Awaited<ReturnType<typeof openBoard>>) => void) {
  const x = await openBoard(t);
  await x.until(() => x.has(/^Retro/), "the board");
  const wait = async (ok: () => boolean, what: string) => { for (let i = 0; i < 40 && !ok(); i++) await x.calm(300); assert.ok(ok(), what); };
  if (seed) { seed(x); await x.calm(4500); }
  /** What can be tapped in the board's list, from top to bottom. */
  const all = (k: ReturnType<typeof x.nodes>[number]): typeof k[] => [k, ...k.kids.flatMap(all)];
  const rows = () => all(x.nodes().find((n) => n.props["testID"] === "butler-list")!).filter((n) => typeof n.props["onPress"] === "function").map((n) => String(n.props["accessibilityLabel"]));
  const place = (label: RegExp) => { const i = rows().findIndex((r) => label.test(r)); assert.ok(i >= 0, `${label} is in ${rows().join(" | ")}`); return i; };
  const reads = () => x.world.traffic.filter((r) => /butler\/read$/.test(r.path)).length;
  return { ...x, wait, rows, place, reads };
}

test("what is new comes right after what needs you, before every other task, and each thing is there once", async (t) => {
  const x = await setup(t);
  const order = [/^#1 /, /^#2 /, /^Unread finding/, /^Updates/, /^Follow-ups/, /^Retro/, /^#3 /, /^#4 /, /^#5 /, /^#6 /, /^Recommended/, /^Limits/].map(x.place);
  assert.deepEqual(order, [...order].sort((a, b) => a - b), x.rows().join(" | "));
  for (const one of [/^Updates/, /^Follow-ups/, /^Retro/, /^Recommended/]) assert.equal(x.rows().filter((r) => one.test(r)).length, 1);
  assert.match(x.rows()[x.place(/^Unread finding/)]!, /#1 · Finding: the page has no way back/);
  assert.match(x.rows()[x.place(/^Follow-ups/)]!, /Install the image converter.*1 yours/);
});

test("the finding opens the unread ones, Updates opens them all again, and only a tap on the button marks them read", async (t) => {
  const x = await setup(t);
  await x.tap(/^Unread finding/); await x.wait(() => x.sees(/The image converter is missing/), "the findings");
  assert.ok(!x.sees("Twelve notes read"), "a plain note isn't a finding");
  await x.tap("Back from Updates"); await x.tap(/^Updates/); await x.wait(() => x.sees("Twelve notes read"), "all updates");
  // The board is read again, the app goes away and comes back, the connection goes and comes back.
  await x.calm(4500); await x.appState("background"); await x.appState("active"); await x.wait(() => x.sees("Twelve notes read"), "back in the app");
  for (const way of WAYS) x.world.down.add(way);
  await x.wait(() => x.nodes().some((n) => n.props["testID"] === "butler-offline"), "offline");
  await x.tap("Back from Updates"); await x.tap(/^Unread finding/);
  assert.ok(x.sees("Twelve notes read"), "what was read before stays, with nothing asked for");
  x.world.down.clear(); await x.wait(() => !x.nodes().some((n) => n.props["testID"] === "butler-offline"), "online");
  assert.equal(x.reads(), 0); assert.equal(x.studio.seed.updates.filter((u) => !u.read).length, 3);
  await x.tap("Back from Updates"); await x.tap(/^Unread finding/); await x.wait(() => x.has(/^Mark these 2 read/), "the two findings");
  await x.tap(/^Mark these 2 read/); await x.wait(() => x.sees("No unread findings."), "none left"); assert.ok(!x.sees(/caught up/i));
  assert.equal(x.reads(), 1);
  await x.tap("Back from Updates");
  await x.wait(() => !x.has(/^Unread finding/), "the board follows"); assert.match(x.rows()[x.place(/^Updates/)]!, /1 new/, "the plain note is still unread");
  await x.tap(/^Updates/); await x.wait(() => x.sees("Twelve notes read"), "all of them");
  await x.tap("Unread"); await x.wait(() => x.has(/^Mark these 1 read/), "only the note"); assert.ok(x.sees("Twelve notes read")); assert.equal(x.reads(), 1);
});

test("an empty list says only what was looked for, and only when it was read: not while offline, refused, or behind the board", async (t) => {
  const x = await setup(t, ({ studio }) => { studio.seed.updates = []; }), OLD = "Nothing was here when this was last read.", asks = () => x.world.traffic.filter((r) => r.path.includes("butler/updates")).length;
  await x.tap(/^Updates/); await x.wait(() => x.sees("No task has said anything yet."), "all");
  for (const [pick, says] of [["Unread", "No unread updates."], ["Reports and findings", "No reports or findings."], ["Unread findings", "No unread findings."]] as const) { await x.tap(pick); await x.wait(() => x.sees(says), says); }
  // Left open, it isn't read again by itself, and doesn't go on saying what the board knows to be over.
  const n = asks();
  x.studio.seed.updates.push({ id: 9, seq: 9, session: x.studio.task(1).session!, turn: "b9".repeat(16), task: 1, at: 1, title: "Publish the spring page", kind: "finding", heading: "Finding: a late one", body: "Invented.", read: false });
  await x.wait(() => x.sees(OLD), "the board has a newer one"); assert.ok(!x.sees("No unread findings.")); assert.equal(asks(), n, "nothing more is asked for");
  await x.tap("Unread findings"); await x.wait(() => x.sees("Finding: a late one"), "read again");
  x.studio.seed.updates = []; await x.tap("Unread findings"); await x.wait(() => x.sees("No unread findings."), "empty again");
  for (const way of WAYS) x.world.down.add(way);
  await x.wait(() => x.sees(OLD), "offline"); assert.ok(!x.sees("No unread findings."));
  x.world.down.clear(); await x.wait(() => x.sees("No unread findings."), "online");
  // The desktop answers with an error: the reason, and no word on what there is.
  const read = x.studio.read.bind(x.studio);
  x.studio.read = (sub, q) => (sub === "butler/updates" ? { status: 500, body: { error: "The invented desk is shut" } } : read(sub, q));
  await x.tap("Unread"); await x.wait(() => x.sees(/invented desk is shut/), "why"); assert.ok(!x.sees(/^No unread|caught up/));
  assert.equal(x.reads(), 0);
});

test("with nothing new there is no finding, and Updates says so", async (t) => {
  const x = await setup(t, ({ studio }) => { for (const u of studio.seed.updates) u.read = true; });
  assert.ok(!x.has(/^Unread finding/)); assert.match(x.rows()[x.place(/^Updates/)]!, /Nothing new/);
});

test("lower access: the news can be read and not marked, follow-ups say why they are missing, and at run nothing stays", async (t) => {
  const x = await setup(t);
  x.world.desktop(IDS.studio).setLevel("work"); await x.wait(() => x.sees(/^Read only/), "read only");
  assert.ok(!/image converter/.test(x.rows()[x.place(/^Follow-ups/)]!), "nothing of the Butler's chat is quoted");
  await x.tap(/^Unread finding/); await x.wait(() => x.sees(/The image converter is missing/), "the findings");
  assert.ok(!x.has(/^Mark these/)); assert.ok(!x.has("Save as follow-up"));
  await x.tap("Back from Updates"); await x.tap(/^Follow-ups/); assert.ok(x.sees(/doesn't include them/)); await x.tap("Back from Follow-ups");
  x.world.desktop(IDS.studio).setLevel("run"); await x.wait(() => !x.has(/^Unread finding/), "the board goes"); await x.calm(300);
  assert.ok(!x.texts().some((s) => /image converter|no way back/i.test(s))); assert.equal(x.reads(), 0);
});

test("a Butler that hasn't begun on its machine has no such list", async (t) => {
  const x = await setup(t, ({ studio }) => { studio.far = "new"; });
  for (const one of [/^Unread finding/, /^Updates/, /^Follow-ups/, /^Retro/]) assert.ok(!x.has(one), String(one));
});
