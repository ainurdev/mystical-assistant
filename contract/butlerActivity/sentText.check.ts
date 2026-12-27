/**
 * The brief and the messages of a Butler as the app itself draws them: its own screens on React Native's renderer in plain
 * Node (contract/navigation/app.ts says what is pretend), over what the desktop's code at cc07d702 wrote (real.json).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { IDS } from "../mock/index.ts";
import type { RunEvent } from "../../shared/node/index.ts";
import { createAppHarness, twinWorld } from "../navigation/app.ts";
import { act, chatOf } from "./mock.ts";

const real = JSON.parse(readFileSync(new URL("./real.json", import.meta.url), "utf8")) as { ids: Record<string, string>; answers: { name: string; body: { events: (RunEvent & { session?: string })[] } }[] };
const EVENTS = real.answers.find((a) => a.name === "a long brief, ended: the chat")!.body.events, CHILD = EVENTS.find((e) => e.type === "butler_activity")!.session!;
const OWN = "Have the basket fixed. **Mine** stays as I wrote it.", NAME = "Butler with a long brief";

async function setup(t: TestContext, events: RunEvent[] = EVENTS) {
  const world = twinWorld(), chats = world.desktop(IDS.studio)["chats"], butler = chatOf(real.ids.long!, NAME, [{ prompt: OWN, events }], 500);
  const child = chatOf(CHILD, "Basket", [{ prompt: "Go", by: "mystical:butler", events: [{ type: "text", text: "On it." }] as RunEvent[] }], 400);
  Object.assign(child.chat, { origin: "butler", butler_of: { butler: real.ids.long!, seq: 1, title: "Basket" } });
  chats.set(butler.chat.id, butler); chats.set(child.chat.id, child);
  const x = createAppHarness(world);
  t.after(() => x.end());
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent");
  await x.until(() => x.has(new RegExp(`^${NAME}`)), "the list"); await x.tap(new RegExp(`^${NAME}`)); await x.until(() => x.has(/^Started: #1 Basket/), "the first card");
  return { ...x, all: () => x.texts().join(""), roles: (r: string) => x.nodes().filter((n) => n.props["accessibilityRole"] === r).map((n) => x.words(n)) };
}

test("shut, a card is its name and a first line; the steps beside it don't have the brief either", async (t) => {
  const x = await setup(t);
  assert.ok(x.sees("Rounding in the basket") && x.sees("Also the discount.") && x.sees(OWN));
  const work = () => x.nodes().filter((n) => typeof n.props["onPress"] === "function" && /^Work\b.*step/.test(x.words(n)));
  assert.equal(work().length, 4);
  for (let i = 0; i < 4; i++) { (work()[i]!.props["onPress"] as () => void)(); await x.settle(); }
  assert.match(x.all(), /mcp__mystical__butler_start/);
  assert.doesNotMatch(x.all(), /totals agree|BRIEF-|CLAUDE-WORDS|CODEX-WORDS|'brief'/);
});

test("opened, the brief is Markdown to read and nothing in it can be pressed", async (t) => {
  const x = await setup(t), before = x.world.traffic.length, could = x.nodes().filter((n) => typeof n.props["onPress"] === "function").length;
  await x.tap(/^Started: #1 Basket/);
  const all = x.all(), card = all.slice(all.indexOf("Brief"));
  assert.ok(x.roles("header").includes("Rounding in the basket") && x.roles("header").includes("What done means"), x.roles("header").join(" | "));
  for (const words of ["Round once, at the end.", "npm test -- basket   # BRIEF-CODE", "the notes (https://example.com/notes)", "press (javascript:alert(1))", "<script>alert(1)</script>", "[Picture: plan]", "also with two discounts", "BRIEF-END"]) assert.ok(card.includes(words), `${words} in ${card}`);
  assert.doesNotMatch(card.slice(0, card.indexOf("BRIEF-END")), /\*\*|##|```|p\.png/);
  assert.ok(x.sees("•") && x.sees("☑") && x.sees("1."));
  assert.deepEqual(x.roles("link"), []);
  // Two new buttons: the text as it was written, and the way to the agent's own chat.
  assert.ok(x.has("Open its chat") && x.has("Original"));
  assert.equal(x.nodes().filter((n) => typeof n.props["onPress"] === "function").length, could + 2);
  assert.equal(x.world.traffic.slice(before).filter((r) => r.method === "POST" && !r.path.endsWith("session/settings")).length, 0);
  assert.ok(x.sees(OWN), "a person's own words stay as written");
  const words = card.slice("Brief".length);
  await x.tap("Original");
  const was = (EVENTS.find((e) => e.type === "butler_activity") as unknown as { said: string }).said;
  // The very text, but for the picture, whose address no view has.
  assert.ok(x.sees(was.replace("![plan](https://example.com/p.png)", "[Picture: plan]")), x.all());
  assert.deepEqual(x.roles("link"), []);
  await x.tap("Formatted");
  assert.ok(x.all().includes(words));
  await x.tap("Open its chat"); await x.until(() => x.sees("On it."), "the agent's chat");
});

test("a very long brief comes in pieces, to its last word", async (t) => {
  const said = `${Array.from({ length: 400 }, (_, i) => `- point ${i + 1}`).join("\n")}\n\nLAST-WORD`, x = await setup(t, [act("long", "started", { n: 1, title: "Basket", said })]);
  await x.tap(/^Started: #1 Basket/);
  assert.ok(x.sees("point 1") && !x.sees("LAST-WORD"));
  for (let i = 0; i < 10 && x.has(/^Show more/); i++) await x.tap(/^Show more/);
  assert.ok(x.sees("LAST-WORD") && x.sees("point 400"));
});

test("when this phone may no longer read there, the opened brief goes too", async (t) => {
  const x = await setup(t);
  await x.tap(/^Started: #1 Basket/); assert.match(x.all(), /BRIEF-END/);
  x.world.desktop(IDS.studio).removeDevice();
  await x.appState("background"); await x.appState("active");
  await x.until(() => !/BRIEF-|totals agree/.test(x.all()), "the brief to go");
});

test("plain words have no Original beside them, and neither view has a key or a mark of a check-in", async (t) => {
  const x = await setup(t, [act("a", "started", { n: 1, title: "Basket", said: "Go on.\nThen stop." }), act("b", "sent", { n: 1, title: "Basket", said: "**Use** API_KEY=PRIVATE-1 now", prompt: "[mystical] PRIVATE-2", input: { text: "PRIVATE-3" } })]);
  await x.tap(/^Started: #1 Basket/);
  assert.ok(x.sees("Go on.\nThen stop.") && !x.has("Original"));
  await x.tap(/^Messaged: #1 Basket/); await x.tap("Original");
  assert.ok(x.sees(/^\*\*Use\*\* API_KEY=\[hidden\] now$/), x.all());
  assert.doesNotMatch(JSON.stringify([x.texts(), x.nodes().map((n) => [n.props["accessibilityLabel"], n.props["accessibilityHint"]]), x.said]), /PRIVATE|\[mystical\]/);
});
