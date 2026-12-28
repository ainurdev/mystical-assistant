/* A chat with no messages on the screen, in the app itself (app.ts says what is real in here). A desktop lists another
   machine's chats before it has any of their messages: it copies those when somebody opens the chat on it, and a phone's
   read asks that machine nothing (bridge/dashboard/server.py and node_mirror.py at de4a6ea2). What it answers is then the
   same as for a copy that is really empty, so of a copy nobody may say that nothing was said. All of it is invented. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { RunEvent } from "../../shared/node/index.ts";
import { FOLLOW, QUIET } from "../butlerActivity/mock.ts";
import { pinChat } from "../messagePins/mock.ts";
import { IDS } from "../mock/index.ts";
import type { MockChat } from "../mock/desktop.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const S = IDS.studio, THIRD = "9".repeat(32), COPY = "Copied plum list", PLAIN = "Local plum list";
const EMPTY = "Nothing said here yet.", SHUT = "Nothing of this chat is shown here.", READ_ONLY = /^Read only\. This is a copy of another machine's chat/;
const UNSURE = "No messages to show. This is Studio's copy of a chat on another machine, and it may not have everything that was said there.";
const wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });
const said = (word: string) => [{ prompt: `${word} please`, events: [{ type: "text", text: `${word} is done.` }, { type: "result", result: `${word} is done.`, cost: 0, elapsed: 3, is_error: false }] as RunEvent[] }];
type Turns = Parameters<typeof pinChat>[2];

/** As a list and a page have a copy: `mirror` is only in the list. */
const copyOf = (n: number, title: string, turns: Turns): MockChat => { const c = pinChat(n, title, turns, `mirror:${THIRD}`); c.chat.mirror = { node: THIRD, origin: "dashboard", project: "/shop" }; return c; };

async function setup(t: TestContext, ...all: MockChat[]) {
  const world = twinWorld(), desk = world.desktop(S), chats = desk["chats"] as Map<string, MockChat>;
  for (const c of all) chats.set(c.chat.id, c);
  const x = createAppHarness(world); t.after(() => x.end());
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.until(() => all.every((c) => x.has(new RegExp(`^${c.chat.title}`))), "the lists");
  const open = async (title: string) => { await x.tap(new RegExp(`^${title}`)); await wait(150); await x.settle(); };
  const back = async () => { await x.tap(/^Back to the sidebar/); await wait(50); await x.settle(); };
  /** The one line in place of messages, and what stands under it. */
  const state = () => ({ line: [EMPTY, UNSURE, SHUT].filter((s) => x.sees(s)), readOnly: x.sees(READ_ONLY), composer: !!x.field("composer") });
  const pages = (c: MockChat) => world.traffic.filter((r) => r.path.includes(`sessions/${c.chat.id}`)).length;
  return { ...x, desk, open, back, state, pages };
}
/** What the desktop has after it opened the chat itself. */
const fill = (c: MockChat, from: MockChat) => { c.turns.push(...from.turns); c.events.push(...from.events); };

test("a copy its desktop has no messages of isn't called empty, and its messages come by the chat's own look once the desktop has them", async (t) => {
  const copy = copyOf(9, COPY, []), x = await setup(t, copy); await x.open(COPY);
  assert.deepEqual(x.state(), { line: [UNSURE], readOnly: true, composer: false });
  fill(copy, copyOf(9, COPY, said("Plum"))); const n = x.pages(copy);
  for (let i = 0; i < 68 && !x.sees("Plum is done."); i++) { await wait(250); await x.settle(); }
  assert.deepEqual([x.sees("Plum please"), x.sees("Plum is done."), x.state(), x.pages(copy) - n], [true, true, { line: [], readOnly: true, composer: false }, 1], "one look, the one it always takes");
  assert.equal(x.writes().length, 0);
});

test("a copy with its messages opens on them, and one that is really empty can't be told from one that wasn't copied yet", async (t) => {
  const full = copyOf(9, COPY, said("Plum")), none = copyOf(10, "Copied pear list", []), x = await setup(t, full, none);
  await x.open(COPY); assert.deepEqual([x.sees("Plum is done."), x.state()], [true, { line: [], readOnly: true, composer: false }]); await x.back();
  await x.open("Copied pear list"); assert.deepEqual(x.state(), { line: [UNSURE], readOnly: true, composer: false }); assert.equal(x.writes().length, 0);
});

test("the desktop's own chat that was read and is empty says so, also where its turns run on another machine, and keeps its draft", async (t) => {
  const plain = pinChat(9, PLAIN, []), away = pinChat(10, "Faraway plum list", []), full = pinChat(11, "Faraway pear list", said("Pear")), copy = copyOf(12, COPY, []);
  for (const c of [away, full]) c.chat.node = THIRD;
  const x = await setup(t, plain, away, full, copy);
  await x.open(PLAIN); assert.deepEqual(x.state(), { line: [EMPTY], readOnly: false, composer: true }); await x.type("composer", "my own words"); await x.back();
  await x.open("Faraway plum list"); assert.deepEqual([x.state().line, x.state().readOnly], [[EMPTY], false]); await x.back();
  await x.open("Faraway pear list"); assert.deepEqual([x.sees("Pear is done."), x.state().line], [true, []]); await x.back();
  await x.open(COPY); await x.back(); await x.open(PLAIN); assert.equal(x.field("composer")!.props["value"], "my own words"); assert.equal(x.writes().length, 0);
});

test("access and failures keep their own words over a copy, and less access that still reads it tells no more", async (t) => {
  const copy = copyOf(9, COPY, []), x = await setup(t, copy);
  x.desk.setLevel("work"); await x.refresh(); await x.open(COPY); assert.deepEqual(x.state(), { line: [UNSURE], readOnly: true, composer: false });
  x.world.down.add("lan"); x.world.down.add("tailscale"); await x.back(); await x.open(COPY); await wait(300); await x.settle();
  assert.deepEqual([x.state().line, x.sees(/^(Reading this chat from Studio…|This phone has no copy of this chat, and Studio isn't connected\.)$/)], [[], true]);
  x.world.down.clear(); await x.back(); await x.refresh(); await x.open(COPY); assert.deepEqual(x.state().line, [UNSURE]);
  x.desk.setLevel("run"); await x.refresh(); await wait(100); await x.settle(); assert.deepEqual([x.state().line, x.sees(/another machine|Copied plum/)], [[SHUT], false]); assert.equal(x.writes().length, 0);
});

test("a copied Butler's quiet check-in stays out of sight, and no word hints at it", async (t) => {
  const copy = copyOf(9, COPY, [{ prompt: "PRIVATE brief", sent_by: FOLLOW, events: [{ type: "text", text: QUIET }, { type: "result", result: QUIET, cost: 0, elapsed: 3, is_error: false }] as RunEvent[] }] as Turns), x = await setup(t, copy);
  await x.open(COPY); assert.deepEqual(x.state(), { line: [UNSURE], readOnly: true, composer: false });
  assert.doesNotMatch(JSON.stringify([x.texts(), x.nodes().map((n) => [n.props["accessibilityLabel"], n.props["accessibilityHint"]]), x.said]), /PRIVATE|butler:quiet|check-in/i);
});
