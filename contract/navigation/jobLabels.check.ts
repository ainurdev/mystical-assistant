/* A job's chat in the Browser, Computer and Designs tabs of the app itself (app.ts says what is real in here): what is drawn
   and read out, and what is left of it once this phone may read less. Every name is invented, and nothing runs. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { addBrowsers } from "../browserView/mock.ts";
import { addComputers } from "../computerStatus/mock.ts";
import { addBoards, BOARD_CHATS, withBoards } from "../designBoards/mock.ts";
import { demoDesktops, IDS } from "../mock/index.ts";
import type { MockChat } from "../mock/desktop.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const S = IDS.studio, L = IDS.laptop, JOB = BOARD_CHATS.maker, NAME = "Invented lighthouse job", PROMPT = "INVENTED PROMPT words", TWIN = "Laptop lamp chat";
const PRIVATE = /lighthouse|INVENTED PROMPT/, SPOT = `listed under Rivendell jobs (this phone calls it “${NAME}”; its name there may differ)`;
const wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });

async function setup(t: TestContext, hide = false) {
  const world = twinWorld(), chats = (id: string) => world.desktop(id)["chats"] as Map<string, MockChat>;
  for (const c of withBoards(demoDesktops()).find((d) => d.id === S)!.chats) if (Object.values(BOARD_CHATS).includes(c.chat.id as never)) chats(S).set(c.chat.id, structuredClone(c) as unknown as MockChat);
  chats(L).set(JOB, structuredClone(chats(S).get(JOB)!));
  Object.assign(chats(S).get(JOB)!.chat, { title: PROMPT, origin: "rivendell:team", device: null, team: null, job: { kind: "review", title: NAME, request: "r1", instance: "11111111", outcome: "completed" } });
  Object.assign(chats(L).get(JOB)!.chat, { title: TWIN });
  for (const id of [S, L]) world.desktop(id).experimental = true;
  addBrowsers(world); addComputers(world).get(S)!.allow(JOB, ["Pretend Notes"]); addBoards(world);
  if (hide) { const link = world.link as { request: (r: { nodeId: string; path: string }) => Promise<any> }, ask = link.request.bind(link);
    link.request = async (r) => { const got = await ask(r); return r.nodeId === S && /\/sessions(\?|$)/.test(r.path) && Array.isArray(got.body?.sessions) ? { ...got, body: { ...got.body, sessions: got.body.sessions.filter((c: { id: string }) => c.id !== JOB) } } : got; }; }
  const x = createAppHarness(world); t.after(() => x.end());
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.until(() => x.has(/^Talk about the checkout/) && x.has(new RegExp(`^${TWIN}`)), "the lists");
  const out = () => [...x.texts(), ...x.nodes().flatMap((n) => [n.props["accessibilityLabel"], n.props["accessibilityHint"], n.props["accessibilityValue"]]), ...x.said].filter(Boolean).map((s) => (typeof s === "string" ? s : JSON.stringify(s)));
  const chat = async (name: RegExp) => { await x.tap(name); await x.until(() => !!x.field("composer"), "the chat"); };
  const tab = async (name: string) => { if (x.has("About this chat")) await x.tap("About this chat"); await x.until(() => x.has(name), name); await x.tap(name); await wait(50); await x.settle(); };
  const job = async () => { await x.tap(/^Plugins/); await x.until(() => x.has(new RegExp(`^${NAME}`)), "the job"); await chat(new RegExp(`^${NAME}`)); };
  return { ...x, out, chat, tab, job, runs: () => world.traffic.filter((r) => r.path.endsWith("/run")).length };
}

test("the three tabs draw and read out the job's safe name, and no step tells a person to look for it as a title", async (t) => {
  const x = await setup(t); await x.job();
  for (const name of ["Browser", "Computer", "Designs"]) {
    await x.tab(name); await x.until(() => x.sees(new RegExp(`“${NAME}”`)), name);
    assert.deepEqual(x.out().filter((s) => /open (the chat )?“Invented/.test(s)), [], name);
    if (name !== "Designs") assert.ok(x.out().some((s) => s.includes(SPOT)), `${name}: ${x.texts().slice(-20).join(" | ")}`);
  }
  assert.ok(x.has(/^Checkout ideas, .*made in this chat/));
  // Everything of these tabs. The transcript and its header under them are another part's.
  assert.equal(x.out().filter((s) => s.includes(PROMPT)).length, 0);
});

for (const level of ["work", "run"] as const) test(`lowered to ${level} in the middle of a review: it goes with its names, and its kept press sends nothing`, async (t) => {
  const x = await setup(t); await x.job(); await x.tab("Designs");
  await x.until(() => x.has(/^Checkout ideas, /), "the boards"); await x.tap(/^Checkout ideas, /); await x.until(() => !!(x.has("Send feedback") && x.grab("Send feedback")), "the board"); await x.tap("Send feedback");
  const note = x.nodes().findLast((n) => typeof n.props["onChangeText"] === "function")!; (note.props["onChangeText"] as (s: string) => void)("Bigger buttons"); await x.settle();
  await x.tap("Review the message"); await x.until(() => x.has("Send and start a turn"), "the review");
  assert.ok(x.sees(NAME)); assert.ok(x.sees("Checkout ideas"));
  const kept = x.grab("Send and start a turn")!, before = x.writes().length;
  x.world.desktop(S).setLevel(level); await x.refresh(); await wait(50); await x.settle();
  kept(); await wait(100); await x.settle();
  assert.deepEqual([x.has("Send and start a turn"), x.has("Review the message"), x.runs(), x.writes().length - before], [false, false, 0, 0]);
  assert.equal(x.out().filter((s) => /INVENTED PROMPT/.test(s)).length, 0); assert.equal([...x.kept].filter((e) => /INVENTED PROMPT/.test(JSON.stringify(e)) || (/boards/.test(e[0]) && PRIVATE.test(e[1]))).length, 0);
  // At Work the chat is still this phone's to read, and its safe name with it.
  if (level === "work") return;
  // The heading of the chat's own frame is another part's (#145). Nothing but that one may still have the safe name, and it goes with the chat.
  const heads = x.nodes().filter((n) => n.props["accessibilityRole"] === "header" && x.words(n) === NAME).length, left = x.texts().filter((s) => PRIVATE.test(s));
  assert.ok(heads <= 1); assert.equal(left.length, heads, left.join(" | ")); assert.deepEqual(x.nodes().filter((n) => PRIVATE.test(JSON.stringify([n.props["accessibilityHint"], n.props["accessibilityValue"]]))), []);
  if (x.has("Back to the chat")) await x.tap("Back to the chat");
  await x.tap(/^Back to the sidebar/); await wait(500); await x.settle(); assert.equal(x.has(new RegExp(NAME)), false);
});

test("the same id on another desktop keeps its own name after the job's desktop lowered this phone", async (t) => {
  const x = await setup(t); x.world.desktop(S).setLevel("run"); await x.refresh();
  await x.chat(new RegExp(`^${TWIN}`)); await x.tab("Browser"); await x.until(() => x.sees(`“${TWIN}”`), "its own name");
  assert.ok(x.out().some((s) => s.includes(`open the chat “${TWIN}”`))); assert.deepEqual(x.out().filter((s) => PRIVATE.test(s)), []);
});

test("another chat's list says who made a board by the safe name, or by none where the maker's row isn't known", async (t) => {
  for (const hide of [false, true]) {
    const x = await setup(t, hide); await x.chat(/^Talk about the checkout/); await x.tab("Designs"); await x.until(() => x.has(/^Checkout ideas, /), "the boards");
    assert.ok(x.has(hide ? /^Checkout ideas, .*made in another chat$/ : new RegExp(`^Checkout ideas, .*made in “${NAME}”$`)), x.out().filter((s) => /^Checkout/.test(s)).join(" | "));
    assert.ok(x.sees(/goes to “Talk about the checkout”/)); assert.equal(x.out().filter((s) => s.includes(PROMPT)).length, 0);
  }
});
