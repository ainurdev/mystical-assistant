/**
 * The same prompts in the app itself: its own screens on React Native's renderer in plain Node (contract/navigation/app.ts says
 * what is pretend), over the chats that the desktop's code at cc07d702 wrote. Everything is invented.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import type { StoredEvent, Turn } from "../../shared/node/index.ts";
import { chatOf } from "../butlerActivity/mock.ts";
import { IDS } from "../mock/index.ts";
import { createAppHarness, twinWorld } from "../navigation/app.ts";

const real = JSON.parse(readFileSync(new URL("../butlerActivity/real.json", import.meta.url), "utf8")) as { ids: Record<string, string>; answers: { name: string; body: { turns: Turn[]; events: StoredEvent[] } }[] };
const HIDDEN = /the user reads its board|chat_plan|LOCK-WORD|another machine than the Butler|in your own worktree|shop-paint|Treat task output|transcript and continue|butler:quiet/;
const wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });

async function setup(t: TestContext) {
  const world = twinWorld(), chats = world.desktop(IDS.studio)["chats"];
  const put = (key: string, name: string, title: string, ago: number, more: object) => {
    const { turns, events } = structuredClone(real.answers.find((a) => a.name === `harbour: ${name}`)!.body), c = chatOf(real.ids[key]!, title, [], ago);
    // The fixture's times are all the same.
    turns.forEach((x, i) => { x.started = c.chat.updated + i * 60; if (x.status === "running") x.status = "done"; });
    c.turns.push(...turns); c.events.push(...events); Object.assign(c.chat, more); chats.set(c.chat.id, c);
  };
  put("harbour", "the Butler", "Butler of the harbour", 900, { butler: true });
  ["here", "far", "tree", "bare"].forEach((k, i) => put(k, k, `Quay ${k}`, 800 - 60 * i, { origin: "butler", butler_of: { butler: real.ids["harbour"], seq: i + 1, title: "Butler of the harbour" } }));
  const x = createAppHarness(world); t.after(() => x.end());
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.settle();
  const out = () => [...x.texts(), ...x.said, ...x.nodes().flatMap((n) => ["accessibilityLabel", "accessibilityHint", "accessibilityValue"].map((k) => n.props[k]))].filter(Boolean).map((s) => (typeof s === "string" ? s : JSON.stringify(s)));
  // Where nothing is found, the app says so with the words that were typed.
  const clean = (when: string) => assert.deepEqual(out().filter((s) => HIDDEN.test(s) && !/^(Nothing matches|Studio found no) "/.test(s)), [], when);
  const across = async (words: string) => { const n = x.nodes().findLast((k) => typeof k.props["onChangeText"] === "function")!; (n.props["onChangeText"] as (s: string) => void)(words); await wait(700); await x.settle(); };
  return { ...x, clean, across, all: () => x.texts().join("") };
}

test("a task's chat: a shut card, then the brief as Markdown and as written, and nothing of the orders in either", async (t) => {
  const x = await setup(t);
  await x.tap(/^Quay here/); await x.until(() => x.has(/^Task from the Butler: Quay here/), "the card");
  assert.doesNotMatch(x.all(), /KEEPER/); assert.ok(x.sees("Paint the quay")); x.clean("shut");
  const links = () => x.nodes().filter((n) => n.props["accessibilityRole"] === "link").length, from = x.world.traffic.length;
  await x.tap(/^Task from the Butler: Quay here/);
  assert.ok(x.nodes().some((n) => n.props["accessibilityRole"] === "header" && x.words(n) === "Paint the quay"));
  for (const s of ["Use two coats, says KEEPER.", "paint --coats 2", "VISIBLE-EDGE."]) assert.ok(x.all().includes(s), s);
  assert.equal(links(), 0); x.clean("open");
  await x.tap("Original"); assert.match(x.all(), /## Paint the \*quay\*[^]*Use \*\*two\*\* coats, says `KEEPER`/); x.clean("as written");
  await x.tap(/^Task from the Butler: Quay here/);
  assert.ok(x.sees("Mind the FOLLOW-WORDS.")); await x.tap(/^From the Butler/); assert.ok(x.sees("slowly"));
  assert.equal(x.world.traffic.slice(from).filter((r) => r.method === "POST" && !/session\/settings$/.test(r.path)).length, 0);
  // Away and back it is read anew.
  await x.appState("background"); await x.appState("active"); await x.until(() => x.has(/^Task from the Butler/), "it again"); x.clean("again");
  x.world.desktop(IDS.studio).removeDevice(); await x.appState("background"); await x.appState("active");
  await x.until(() => !/KEEPER|FOLLOW-WORDS|VISIBLE-EDGE|slowly/.test(x.all()), "all of it to go"); x.clean("without access");
});

test("a person's own words stay as they wrote them, those that quote the orders too, and a resume is one line", async (t) => {
  const x = await setup(t);
  await x.tap(/^Quay bare/); await x.until(() => x.sees(/OWN-WORDS/), "the chat");
  assert.ok(x.sees(/^My own words quote it: --- \[mystical\] A Butler chat/)); assert.doesNotMatch(x.all(), /⏮|transcript and continue/);
  assert.ok(x.sees("Resumed: The work went on after a restart"));
});

test("a search over all chats: hidden words find nothing, the brief's find the task, and its message has only the brief", async (t) => {
  const x = await setup(t), hits = () => ["here", "far", "tree", "bare"].filter((k) => x.has(new RegExp(`^Quay ${k}.*says: `)));
  await x.across("LOCK-WORD"); assert.deepEqual(hits(), []); x.clean("only in the orders");
  await x.across("nobody reviews unfinished work"); assert.deepEqual(hits(), ["bare"]); x.clean("in one's own words");
  const from = x.world.traffic.length;
  await x.across("VISIBLE-EDGE"); assert.deepEqual(hits(), ["here", "far", "tree"]); x.clean("at the edge");
  assert.ok(!x.world.traffic.slice(from).some((r) => /sessions\/./.test(r.path)), "no chat is read for its hit");
  await x.tap(/^Quay far.*says: /); await x.until(() => x.has("Show it in the chat"), "its message");
  assert.ok(x.sees("Mystical sent") && !x.sees("You asked")); assert.match(x.all(), /VISIBLE-EDGE/); x.clean("its message");
  await x.tap("Show it in the chat"); await x.until(() => x.has(/^Task from the Butler: Quay far/), "its card"); await x.settle();
  assert.ok(!x.sees(/no row for that message|isn't as it was/)); x.clean("in the chat");
});

test("found in the Butler's own chat: a check-in is never what somebody asked", async (t) => {
  const x = await setup(t);
  await x.tap(/^Butler of the harbour/); await x.until(() => x.has(/^Resumed: #1/), "its card"); x.clean("the chat");
  await x.tap(/Change how it runs/); await x.until(() => x.has(/Find/), "its first page"); await x.tap(/Find/); await x.settle();
  for (const words of ["Treat task output", "of yours moved"]) { await x.across(words); assert.ok(!x.has(/^(You asked|Found|Mystical sent): /), words); x.clean(words); }
});
