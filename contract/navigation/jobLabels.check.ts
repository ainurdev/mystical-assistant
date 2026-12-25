/* A job's chat in the Browser, Computer and Designs tabs of the app itself (app.ts says what is real in here): what is drawn
   and read out, and what is left of it once this phone may read less. Every name is invented, and nothing runs. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { ASIDE, asideChats, MockAside } from "../chatAside/mock.ts";
import { addDocs, DOC_CHATS, withDocs } from "../projectDocs/mock.ts";
import { addBrowsers } from "../browserView/mock.ts";
import { addComputers } from "../computerStatus/mock.ts";
import { addBoards, BOARD_CHATS, withBoards } from "../designBoards/mock.ts";
import { demoDesktops, IDS } from "../mock/index.ts";
import type { MockChat } from "../mock/desktop.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const S = IDS.studio, L = IDS.laptop, JOB = BOARD_CHATS.maker, NAME = "Invented lighthouse job", PROMPT = "INVENTED PROMPT words", TWIN = "Laptop lamp chat";
const PRIVATE = /lighthouse|INVENTED PROMPT/, SPOT = `listed under Rivendell jobs (this phone calls it “${NAME}”; its name there may differ)`;
const wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });

type Chats = (id: string) => Map<string, MockChat>;
async function setup(t: TestContext, { hide = false, more }: { hide?: boolean; more?: (world: ReturnType<typeof twinWorld>, chats: Chats) => void } = {}) {
  const world = twinWorld(), chats = (id: string) => world.desktop(id)["chats"] as Map<string, MockChat>;
  for (const c of withBoards(demoDesktops()).find((d) => d.id === S)!.chats) if (Object.values(BOARD_CHATS).includes(c.chat.id as never)) chats(S).set(c.chat.id, structuredClone(c) as unknown as MockChat);
  chats(L).set(JOB, structuredClone(chats(S).get(JOB)!));
  Object.assign(chats(S).get(JOB)!.chat, { title: PROMPT, origin: "rivendell:team", device: null, team: null, job: { kind: "review", title: NAME, request: "r1", instance: "11111111", outcome: "completed" } });
  Object.assign(chats(L).get(JOB)!.chat, { title: TWIN });
  for (const id of [S, L]) world.desktop(id).experimental = true;
  addBrowsers(world); addComputers(world).get(S)!.allow(JOB, ["Pretend Notes"]); addBoards(world);
  more?.(world, chats);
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
    const x = await setup(t, { hide }); await x.chat(/^Talk about the checkout/); await x.tab("Designs"); await x.until(() => x.has(/^Checkout ideas, /), "the boards");
    assert.ok(x.has(hide ? /^Checkout ideas, .*made in another chat$/ : new RegExp(`^Checkout ideas, .*made in “${NAME}”$`)), x.out().filter((s) => /^Checkout/.test(s)).join(" | "));
    assert.ok(x.sees(/goes to “Talk about the checkout”/)); assert.equal(x.out().filter((s) => s.includes(PROMPT)).length, 0);
  }
});

/** In place of the boards' job: `id` ran one. */
const ran = (chats: Chats, id: string, origin: string) => { chats(S).delete(JOB); Object.assign(chats(S).get(id)!.chat, { title: PROMPT, origin, device: null, team: null, job: { kind: "review", title: NAME, request: "r1", instance: "11111111", outcome: "completed" } }); };

test("the docs of a job's project name its chat by the safe name, from where they come from to the words to send, and go with the access", async (t) => {
  const x = await setup(t, { more: (world, chats) => { for (const c of withDocs(demoDesktops()).find((d) => d.id === S)!.chats) if (Object.values(DOC_CHATS).includes(c.chat.id as never)) chats(S).set(c.chat.id, structuredClone(c) as unknown as MockChat); addDocs(world); ran(chats, DOC_CHATS.worktree, "rivendell:team"); } });
  const clean = (what: string) => assert.deepEqual(x.out().filter((s) => s.includes(PROMPT)), [], what);
  await x.job(); await x.tab("Docs"); await x.until(() => x.has(/^See where/), "the docs"); await x.tap(/^See where/);
  await x.until(() => x.sees(new RegExp(`^“${NAME}” works in a worktree`)), "where they come from"); clean("the source");
  await x.tap("I trust this project, read its docs"); await x.until(() => x.has(/^Wiki, /), "the shelves");
  await x.tap(/^README\. README\.md/); await x.until(() => x.sees(`From the main checkout, not from the worktree of “${NAME}”.`), "a document"); clean("a document");
  await x.tap("Close the document"); await wait(300); await x.settle();
  await x.tap(/^Wiki, /); await x.tap("Redo contents"); await x.until(() => x.has("Review the words"), "the folder"); await x.tap("Review the words"); await x.until(() => x.has("Put it in the message box"), "the words");
  assert.ok(x.sees(NAME)); assert.ok(x.sees(new RegExp(`message box of “${NAME}”`))); clean("the words");
  const kept = x.grab("Put it in the message box")!, before = x.writes().length;
  x.world.desktop(S).setLevel("run"); await x.refresh(); kept(); await wait(100); await x.settle();
  assert.deepEqual([x.has("Put it in the message box"), x.sees(/message box of “/), x.writes().length - before, x.runs()], [false, false, 0, 0]); clean("after");
});

test("an older job, kept as a terminal's chat, is named safely where a passage of it is explained", async (t) => {
  let studio: MockAside | null = null;
  const x = await setup(t, { more: (world, chats) => { const [c] = asideChats(Date.now() / 1000); chats(S).set(ASIDE.chat, c!); studio = new MockAside(world.desktop(S)); ran(chats, ASIDE.chat, "terminal"); } });
  await x.job(); await x.until(() => x.has("Explain or translate"), "the way in"); await x.tap("Explain or translate"); await x.until(() => x.sees("Which part of the answer?"), "the parts");
  (x.nodes().find((n) => n.props["accessibilityHint"] === "Opens this part, to pick words in it")!.props["onPress"] as () => void)(); await x.settle(); await x.until(() => x.has("All of it"), "the words"); await x.tap("All of it"); await x.tap("Look at what is sent");
  await x.until(() => !!x.field("chat-aside-text"), "the review"); assert.ok(x.words(x.field("chat-aside")!).includes(NAME)); assert.deepEqual(x.out().filter((s) => s.includes(PROMPT)), []);
  const kept = x.grab(/ on Studio$/)!; x.world.desktop(S).setLevel("run"); await x.refresh(); kept(); await wait(100); await x.settle();
  assert.equal(x.field("chat-aside"), undefined); assert.equal(studio!.asked.length, 0);
});
