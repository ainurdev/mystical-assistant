/**
 * What a waiting question leaves of the chat above it. Measured on an emulator (1080 by 2400, 2.625 to a point) with 3e4b6c90:
 * beside the card the list had 420 pixels, and from the sent message to the newest row it took 700.
 *
 * The app's own screens, drawn in plain Node (contract/navigation/app.ts), and their own sizes added up here as Yoga would:
 * columns, rows that wrap, paddings and lines. How wide a letter is, is a guess, so this shows what fits together and by how
 * much, not pixels. For the measured phone it only says how much less the card and the rows take than they did: that is taken
 * off what was measured. What the list has by itself it can't say, the desktop here isn't the one measured.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { IDS } from "../mock/index.ts";
import { SCRIPTS, type Step } from "../mock/scripts.ts";
import { createAppHarness, twinWorld } from "../navigation/app.ts";
import type { Node } from "../screenRecovery/fabric.ts";
import { flat, ruler, words } from "./ruler.ts";

const ONE = { header: "Jar", question: "Which jar should the plum jam go in?", multiSelect: false, options: [{ label: "The tall one", description: "Holds a litre" }, { label: "The round one", description: "Holds half" }] };
const LONG = { header: "Shelf", question: "The top shelf is dry but hard to reach, and the low one is damp in winter. Where should the jars with this year's plum jam stand until spring?", multiSelect: true,
  options: [{ label: "On the top shelf, behind the empty bottles", description: "Dry all year. You need the steps to get to them, and somebody has to move the bottles first." }, { label: "On the low shelf", description: "Easy to reach. The labels may come off when it is damp." }, { label: "In the kitchen", description: "Only for the open one", preview: "shelf: kitchen\njars: 1" }] };
const asks = (n: string, q: object): Step[] => [{ after: 50, emit: { type: "text", text: "Looking at the jars." } }, { after: 400, emit: { type: "tool", id: `t-${n}`, name: "AskUserQuestion", summary: "" } as never }, { after: 50, ask: { request_id: `gw-0000000${n}`, kind: "question", tool_name: "AskUserQuestion", questions: [q] } as never, allow: [], deny: [] }];
SCRIPTS["askone"] = { about: "A short question", steps: () => asks("a1", ONE) };
SCRIPTS["asklong"] = { about: "A long question", steps: () => asks("a2", LONG) };

/** The measured phone, in points. `list` and `need` were measured on it, `card` and `rows` are what this ruler gives for that same build. */
const PHONE = { width: 1080 / 2.625, height: 2400 / 2.625, scale: 1 }, WAS = { list: 420 / 2.625, need: 700 / 2.625, card: 343, rows: 262 };

async function setup(t: TestContext, at: typeof PHONE, script: string) {
  const x = createAppHarness(twinWorld()), { height, out } = ruler(at.scale);
  t.after(() => x.end());
  Object.assign(x.reactNative, { useWindowDimensions: () => ({ width: at.width, height: at.height, scale: 2.625, fontScale: at.scale }) });
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.until(() => x.has(/^Tidy the reading list/), "the lists");
  await x.tap(/^Tidy the reading list, .*Studio/); await x.until(() => !!x.field("composer"), "the chat");
  await x.type("composer", `${script} now`); await x.until(() => !!x.grab(/^Send to Studio/), "Send"); await x.tap(/^Send to Studio/);
  if (x.asked.length) { x.asked.at(-1)!.buttons.at(-1)!.onPress!(); await x.settle(); }
  const rows = () => x.field("transcript")!, card = () => x.nodes().findLast((n) => n.props["accessibilityLabel"] === "Needs you");
  await x.until(() => x.sees(`${script} now`) && x.has(/^Stop the work/) && !card(), "the turn at work");
  await x.until(() => !!card() && x.sees("Looking at the jars."), "the card"); await new Promise((ok) => { setTimeout(ok, 700); }); await x.settle();
  /** From the newest edge of the list up to the top of the sent message. */
  const need = () => { let sum = 16; for (const k of rows().kids) { const mine = words(k).includes(`${script} now`), s = out(k); sum += height(k, at.width - 28); if (mine) return sum; sum += s.y; } throw new Error("the message isn't there"); };
  return { ...x, card, need, height: (n: Node) => height(n, at.width - 20), all: () => words(card()!) };
}
type X = Awaited<ReturnType<typeof setup>>;
/** Whatever the size: all of it is there, once, uncut, and every choice is as tall as a finger needs. */
function whole(x: X, q: typeof ONE) {
  const card = x.card()!, own = (n: Node): Node[] => [n, ...n.kids.flatMap(own)], parts = own(card), choices = parts.filter((n) => ["radio", "checkbox"].includes(String(n.props["accessibilityRole"])));
  assert.equal(x.all().split(q.question).length - 1, 1, "the question, once in its card");
  assert.deepEqual(choices.map((n) => n.props["accessibilityLabel"]), q.options.map((o) => `${o.label}, ${o.description}`));
  for (const n of choices) { assert.ok(flat(n.props["style"])["minHeight"] >= 48); assert.ok(own(n).every((k) => k.props["numberOfLines"] === undefined), "no choice is cut"); }
  const said = parts.find((n) => n.type === "RCTText" && words(n) === q.question)!; assert.equal(said.props["numberOfLines"], undefined, "nor is the question");
  assert.ok(parts.some((n) => n.props["accessibilityLabel"] === `Your own words for: ${q.question}`)); assert.ok(x.has("Fold the card"));
  return { choices, body: parts.find((n) => n.props["testID"] === "card-text")! };
}

test("the measured phone: the sent message, the reply and the whole question are in view together", async (t) => {
  const x = await setup(t, PHONE, "askone"), list = WAS.list + WAS.card - x.height(x.card()!), need = WAS.need + x.need() - WAS.rows;
  t.diagnostic(`list ${Math.round(list)}, needed ${Math.round(need)}, card ${Math.round(x.height(x.card()!))} points`);
  assert.ok(need <= list, `no room: ${Math.round(need)} points in ${Math.round(list)}`);
  whole(x, ONE);
  assert.ok(x.sees("Looking at the jars.") && x.sees(`Asked: ${ONE.question}`), "the reply, and where it was asked, stay in the chat");
  assert.ok(x.height(x.card()!) < PHONE.height * 0.54, "nothing of the card has to be scrolled to");
  // Said by the card, and by nobody else.
  assert.equal(x.sees("Waiting for your answer"), false); assert.ok(x.all().startsWith("Question waiting, asked at "));
  await x.tap("Fold the card"); assert.equal(x.all(), `Question waiting: ${ONE.question}`); assert.equal(x.has(/^The tall one/), false); await x.tap("Show the whole card"); whole(x, ONE);
  await x.tap(/^The round one/); await x.until(() => !!x.grab("Send answer"), "Send answer");
});

for (const [name, at] of Object.entries({
  "compact": { width: 360, height: 740, scale: 1 }, "wide": { width: 720, height: 850, scale: 1 }, "large text": { ...PHONE, scale: 1.5 }, "compact, the largest text": { width: 360, height: 740, scale: 2 },
})) for (const [script, q] of [["askone", ONE], ["asklong", LONG]] as const) {
  test(`${name}, ${script === "askone" ? "short" : "long"}: nothing is cut or left out, and what is too long scrolls`, async (t) => {
    const x = await setup(t, at, script), { body, choices } = whole(x, q as typeof ONE), h = x.height(x.card()!), cap = at.height * Math.min(0.72, 0.54 * at.scale);
    t.diagnostic(`card ${Math.round(h)} of at most ${Math.round(cap)} points; from the message to the newest row ${Math.round(x.need())}`);
    assert.ok(h <= cap + 1); assert.equal(body.type, "ScrollView"); assert.ok(choices.every((n) => { for (let i = 0, s = [body]; i < s.length; i++) { if (s[i] === n) return true; s.push(...s[i]!.kids); } return false; }), "the choices scroll with it");
    if (script === "asklong") assert.ok(!words(x.card()!.kids[0]!).includes(q.question), "a long question isn't in the head, which stands still");
  });
}
