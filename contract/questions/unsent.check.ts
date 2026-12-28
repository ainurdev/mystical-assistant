/**
 * What becomes of an answer that is ticked and typed but not sent, when the screen is drawn anew.
 *
 * Android rebuilds the app's window for a change of display or text size (they aren't among the changes the window takes by
 * itself). React Native then takes the whole tree away and draws it again, in the same running JavaScript. Here that is
 * `show(null)` and `draw()`: every component is new, what the app made outside them is not. That is not a new start of the
 * app, which keeps nothing of an answer. Whether a phone does the same is for the emulator.
 *
 * To rest and wake is another way: only the app's own AppState handlers run, "background" and then "active", and no component
 * is taken away by the check. The chat drops its cards and reads them anew, and a card read anew is a new component.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { DEMO_PAIRING, IDS } from "../mock/index.ts";
import { SCRIPTS } from "../mock/scripts.ts";
import { createAppHarness, twinWorld } from "../navigation/app.ts";
import type { Node } from "../screenRecovery/fabric.ts";

const JAR = { header: "Jar", question: "Which jar should the plum jam go in?", multiSelect: false, options: [{ label: "The tall one", description: "Holds a litre" }, { label: "The round one", description: "Holds half" }] };
SCRIPTS["askunsent"] = { about: "A short question", steps: () => [{ after: 200, ask: { request_id: "gw-0000000000d1", kind: "question", tool_name: "AskUserQuestion", questions: [JAR] } as never, allow: [], deny: [] }] };
const S = IDS.studio, wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });

async function setup(t: TestContext) {
  const world = twinWorld(), x = createAppHarness(world), size = { width: 411, height: 914, scale: 2.625, fontScale: 1 };
  t.after(() => x.end());
  Object.assign(x.reactNative, { useWindowDimensions: () => ({ ...size }) });
  const chat = async (of = /^Tidy the reading list, .*Studio/) => {
    await x.until(() => !!x.field("composer") || x.has("Recent") || x.has(of), "the app");
    if (!x.field("composer")) { if (!x.has(of)) await x.tap("Recent"); await x.until(() => x.has(of), "the lists"); await x.tap(of); }
    await x.until(() => !!x.field("composer"), "the chat");
  };
  const own = () => x.nodes().findLast((n) => n.props["accessibilityLabel"] === `Your own words for: ${JAR.question}`);
  const inCard = () => { const all = (n: Node): Node[] => [n, ...n.kids.flatMap(all)], card = x.nodes().findLast((n) => n.props["accessibilityLabel"] === "Needs you"); return card ? all(card) : []; };
  const answer = () => ({ words: own()?.props["value"], tick: inCard().filter((n) => n.props["accessibilityRole"] === "radio").map((n) => (n.props["accessibilityState"] as { checked?: boolean }).checked) });
  const calm = async (ms = 120) => { await wait(ms); await x.settle(); }, asked = () => x.until(() => !!own(), "the question, with its field");
  const write = async (s: string) => { (own()!.props["onChangeText"] as (s: string) => void)(s); await x.settle(); };
  await x.draw(); await chat();
  await x.type("composer", "askunsent"); await x.until(() => !!x.grab(/^Send to Studio/), "Send"); await x.tap(/^Send to Studio/);
  if (x.asked.length) { x.asked.at(-1)!.buttons.at(-1)!.onPress!(); await x.settle(); }
  await asked(); await calm(700);
  await x.type("composer", "and label them"); await x.tap(/^The round one/); await write("the blue one");
  return { ...x, size, chat, own, answer, calm, asked, write, posts: () => world.traffic.filter((r) => r.method === "POST" && /\/respond$/.test(r.path)),
    /** The window is built anew: the app rests, its tree goes, it is drawn again and wakes. */
    async rebuilt() { await x.appState("background"); await x.show(null); assert.equal(x.nodes().length, 0, "nothing of the tree is left"); await x.draw(); await x.appState("active"); await chat(); } };
}
type X = Awaited<ReturnType<typeof setup>>;
const MINE = { words: "the blue one", tick: [false, true] };

test("a new size of window or text that the app takes in place keeps the answer", async (t) => {
  const x = await setup(t); assert.deepEqual(x.answer(), MINE);
  Object.assign(x.size, { width: 320, height: 686, fontScale: 2 }); await x.draw(); await x.calm();
  assert.deepEqual(x.answer(), MINE); assert.equal(x.field("composer")!.props["value"], "and label them");
});
const WAYS = {
  async "the app rests and wakes"(x: X) { const box = x.field("composer"); await x.appState("background"); assert.ok(box && x.field("composer"), "the screen stays"); await x.appState("active"); },
  async "the window is built anew"(x: X) { await x.rebuilt(); },
};
// The words and the choice apart: each has to be lost before, and there after, by itself.
for (const [way, go] of Object.entries(WAYS)) for (const part of ["words", "tick"] as const) test(`${way}: the same question still has the ${part}`, async (t) => {
  const x = await setup(t); assert.deepEqual(x.answer(), MINE);
  await go(x); await x.asked(); await x.calm();
  assert.equal(x.field("composer")!.props["value"], "and label them", "the message"); assert.equal(x.posts().length, 0); assert.deepEqual(x.answer()[part], MINE[part]);
});
test("folded, and rebuilt twice: it is still there, sends nothing by itself, and one tap sends it once", async (t) => {
  const x = await setup(t);
  await x.tap("Fold the card"); await x.rebuilt(); await x.rebuilt(); await x.asked(); await x.calm(700);
  assert.deepEqual(x.answer(), MINE); assert.equal(x.posts().length, 0);
  assert.ok(![...x.kept.values()].some((v) => v.includes(MINE.words)), "nothing of it is stored");
  await x.until(() => !!x.grab("Send answer"), "Send answer"); await x.tap("Send answer"); await x.calm(300);
  assert.equal(x.posts().length, 1); assert.ok(JSON.stringify(x.posts()[0]!.body).includes(MINE.words));
  await x.rebuilt(); await x.calm(300); assert.equal(x.own(), undefined); assert.equal(x.posts().length, 1);
});
for (const how of ["lowered", "paired anew"] as const) test(`${how} and given back, with a new window in between: the question is blank`, async (t) => {
  const x = await setup(t), d = x.world.desktop(S), late = [x.own()!.props["onChangeText"] as (s: string) => void, x.grab(/^The tall one/)!], stale = async () => { late[0]!("from before"); late[1]!(""); await x.settle(); };
  if (how === "lowered") d.setLevel("work"); else d.removeDevice();
  await x.refresh(); await x.calm();
  if (how === "lowered") d.setLevel("admin"); else x.world.pairNow(S, DEMO_PAIRING.studio.grant);
  await x.refresh(); await x.calm(); await stale(); await x.rebuilt(); await x.refresh(); await x.calm(300);
  await x.asked(); await stale(); assert.deepEqual(x.answer(), { words: "", tick: [false, false] }); assert.equal(x.posts().length, 0);
});
