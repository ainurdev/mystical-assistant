/**
 * A question on a small screen with large text. On an emulator (840 by 1800, 2.625 to a point, text at 2) with 264dd875, the
 * card had about 53 pixels above the message box, and nothing of the question, the choices, the field or Send was on it.
 * What stands in the box while a turn runs, notes on Stop and on the queue, took the rest and didn't give way. The note on
 * the queue alone was 959 pixels high there, with nothing in the queue: the one here is as long.
 *
 * The app's own screens and their own sizes (./ruler.ts). The bars of the phone and its keyboard are assumed: 24 points above,
 * 24 below. The keys took 743 pixels. So these are heights reckoned for that phone, not seen on it.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { SCRIPTS } from "../mock/scripts.ts";
import { createAppHarness, twinWorld } from "../navigation/app.ts";
import type { Node } from "../screenRecovery/fabric.ts";
import { flat, ruler, words } from "./ruler.ts";

const Q = { header: "Jar", question: "Which jar should the plum jam go in?", multiSelect: false, options: [{ label: "The tall one", description: "Holds a litre" }, { label: "The round one", description: "Holds half" }] };
SCRIPTS["askcramped"] = { about: "A short question", steps: () => [{ after: 50, emit: { type: "text", text: "Looking at the jars." } }, { after: 400, ask: { request_id: "gw-0000000000c1", kind: "question", tool_name: "AskUserQuestion", questions: [Q] } as never, allow: [], deny: [] }] };
const BAR = 24, KEYS = (1800 - 1057) / 2.625, NARROW = { width: 320, height: 1800 / 2.625, scale: 2 };

type Ear = (e: { endCoordinates: { screenY: number } }) => void;
/** The queue as a desktop of today gives it, with `waiting` prompts in it. The one drawn here is older and has none. */
function queued(x: ReturnType<typeof createAppHarness>, waiting: number) {
  const real = x.controls.queue, made = new Map<unknown, unknown>();
  x.controls.queue = (node, chat) => {
    const q = real(node, chat);
    if (!made.has(q)) {
      const items = Array.from({ length: waiting }, (_, i) => ({ id: `q${i}`, text: "Label the jars", status: "queued" })), view = { ...q.get(), fits: true, unfit: null, held: null, problem: null, to: { key: "here", words: `Runs on Studio, in ${"a folder with a long name ".repeat(3)}on main` }, list: { items, paused: false } };
      made.set(q, { ...q, get: () => view });
    }
    return made.get(q) as typeof q;
  };
}
async function setup(t: TestContext, at: typeof NARROW, waiting = 0) {
  const x = createAppHarness(twinWorld()), { height, out, share } = ruler(at.scale), ears: Record<string, Set<Ear>> = {}, React = x.React as unknown as { createElement(t: string, p: object): unknown; useImperativeHandle(r: unknown, f: () => object, on: unknown[]): void };
  t.after(() => x.end());
  Object.assign(x.reactNative, {
    useWindowDimensions: () => ({ width: at.width, height: at.height, scale: 2.625, fontScale: at.scale }),
    Keyboard: { addListener: (k: string, f: Ear) => { (ears[k] ??= new Set()).add(f); return { remove: () => ears[k]!.delete(f) }; }, dismiss() {} },
    View: ({ ref, ...p }: Record<string, unknown>) => { React.useImperativeHandle(ref, () => ({ measureInWindow: (f: (...n: number[]) => void) => f(0, 0, at.width, at.height) }), []); return React.createElement("View", p); },
  });
  Object.assign(x.modules["react-native-safe-area-context"] as object, { useSafeAreaInsets: () => ({ top: BAR, right: 0, bottom: BAR, left: 0 }) });
  queued(x, waiting);
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.until(() => x.has(/^Tidy the reading list/), "the lists");
  await x.tap(/^Tidy the reading list, .*Studio/); await x.until(() => !!x.field("composer"), "the chat");
  await x.type("composer", "askcramped now"); await x.until(() => !!x.grab(/^Send to Studio/), "Send"); await x.tap(/^Send to Studio/);
  if (x.asked.length) { x.asked.at(-1)!.buttons.at(-1)!.onPress!(); await x.settle(); }
  const card = () => x.nodes().findLast((n) => n.props["accessibilityLabel"] === "Needs you");
  await x.until(() => !!card(), "the card"); await new Promise((ok) => { setTimeout(ok, 700); }); await x.settle();
  const holds = (n: Node, f: (n: Node) => boolean): boolean => f(n) || n.kids.some((k) => holds(k, f)), id = (s: string) => (n: Node) => n.props["testID"] === s;
  const all = (n: Node): Node[] => [n, ...n.kids.flatMap(all)];
  /** The column of the chat: the screen less its bars, and less what stands over the chat. */
  const column = () => {
    let used = BAR, n = x.nodes().find((k) => k.kids.length > 1 && k.kids.some((c) => holds(c, id("chat"))) && k.kids.some((c) => holds(c, (q) => q.props["accessibilityLabel"] === "About this chat") && !holds(c, id("chat"))))!;
    for (;;) { const next: Node = n.kids.find((c) => holds(c, id("chat")))!; for (const k of n.kids) if (k !== next && flat(k.props["style"])["position"] !== "absolute") used += height(k, at.width); if (id("chat")(next)) break; n = next; }
    return at.height - used;
  };
  const look = () => {
    const chat = x.field("chat")!, keys = flat(chat.props["style"])["paddingBottom"] ?? 0, h = column(), parts = share(chat, at.width, h), one = (f: (n: Node) => boolean) => [...parts].find(([k]) => holds(k, f));
    const mine = one((n) => n === card())!, box = one(id("composer")), inner = share(mine[0], at.width - 20, mine[1]), text = [...inner].find(([k]) => id("card-text")(k)), pen = box?.[0].kids.at(-1), low = pen && share(pen, at.width - 20, share(box![0], at.width, box![1]).get(pen)!);
    return { column: Math.round(h - keys), list: Math.round(one(id("transcript"))![1]), card: Math.round(mine[1]), text: Math.round(text?.[1] ?? 0), box: Math.round(box?.[1] ?? 0), over: Math.round(box && pen ? Math.max(0, [...low!.values()].reduce((a, b) => a + b, 0) - share(box[0], at.width, box[1]).get(pen)!) : 0), textNode: text?.[0] };
  };
  const say = (what: string) => { const { textNode: _, ...n } = look(); t.diagnostic(`${what}: ${Object.entries(n).map(([k, v]) => `${k} ${v}`).join(", ")}`); };
  const keyboard = async (up: boolean) => { for (const f of [...ears[up ? "keyboardDidShow" : "keyboardDidHide"] ?? []]) f({ endCoordinates: { screenY: at.height - KEYS } }); await x.settle(); };
  const focus = async (n: Node) => { (n.props["onFocus"] as () => void)(); await x.settle(); };
  return { ...x, card, look, say, keyboard, focus, all, own: () => x.nodes().findLast((n) => n.props["accessibilityLabel"] === `Your own words for: ${Q.question}`), height: (n: Node) => height(n, at.width - 46) };
}

/** Room for a choice to be read and pressed: two of the least a finger needs. */
const ROOM = 96;
type X = Awaited<ReturnType<typeof setup>>;
/** All of the card is in its head or scrolls, whole and as tall as before, and there is room to scroll it in. */
function reachable(x: X) {
  const { textNode, text } = x.look(), parts = x.all(textNode!), named = (l: string) => parts.find((n) => n.props["accessibilityLabel"] === l);
  assert.ok(text >= ROOM, `${text} points for the question`);
  assert.ok(words(x.card()!).includes(Q.question));
  for (const o of Q.options) { const n = named(`${o.label}, ${o.description}`)!; assert.ok(flat(n.props["style"])["minHeight"] >= 48); assert.ok(x.all(n).every((k) => k.props["numberOfLines"] === undefined)); }
  assert.ok(named(`Your own words for: ${Q.question}`) && (named("Pick one to answer") ?? named("Send answer")), "the field and Send scroll with it");
}

for (const [name, at] of Object.entries({ "narrow, the largest text": NARROW, "narrow, larger text": { ...NARROW, scale: 1.5 }, "a bit wider, the largest text": { width: 960 / 2.625, height: 2000 / 2.625, scale: 2 }, "usual, the largest text": { width: 1080 / 2.625, height: 2400 / 2.625, scale: 2 }, "short, large text": { width: 411, height: 560, scale: 1.5 } })) for (const waiting of [0, 1]) {
  const setting = `${name}, ${waiting} waiting`;
  test(`${setting}: the question can be read and answered, and folded away for the chat`, async (t) => {
    const x = await setup(t, at, waiting);
    x.say("open"); reachable(x); assert.equal(x.look().over, 0, "Stop, Queue and Send are on the screen");
    // What the box says is all still there, to scroll to.
    const notes = words(x.field("message-options")!);
    for (const s of ["Queue waits on Studio and starts only here", ...(waiting ? ["1 waiting", "After Stop, the next waiting prompt", "Pause the queue first"] : [])]) assert.ok(notes.includes(s), s);
    // The long note is there to its last word, first in what scrolls, and nothing cuts it.
    const note = x.field("queue-place")!, tall = x.height(note); t.diagnostic(`note ${Math.round(tall)}`);
    if (at === NARROW) assert.ok(Math.abs(tall - 959 / 2.625) < 40, `the note is ${Math.round(tall)} high, 365 was measured`);
    assert.equal(note.props["numberOfLines"], undefined); assert.ok(x.all(x.field("message-options")!).includes(note)); assert.equal(x.field("message-options")!.type, "ScrollView"); assert.ok(words(note).endsWith("on main"));
    await x.tap("Fold the card"); x.say("folded"); assert.ok(x.look().list >= ROOM, "the chat can be read"); await x.tap("Show the whole card");
    await x.tap(/^The round one/); await x.until(() => !!x.grab("Send answer"), "Send answer"); await x.tap("Send answer"); await x.until(() => !x.card(), "the answer sent");
  });
  test(`${setting}: with the keyboard up the field that is typed in has the room, and neither loses its words`, async (t) => {
    const x = await setup(t, at, waiting), box = () => flat(x.field("message-box")!.props["style"])["display"];
    await x.type("composer", "and label them");
    await x.focus(x.own()!); await x.keyboard(true);
    (x.own()!.props["onChangeText"] as (s: string) => void)("the blue one"); await x.settle();
    x.say("own words"); reachable(x); assert.equal(box(), "none");
    await x.keyboard(false); assert.equal(box(), "flex"); assert.equal(x.field("composer")!.props["value"], "and label them"); assert.equal(x.own()!.props["value"], "the blue one");
    await x.focus(x.field("composer")!); await x.keyboard(true); x.say("message");
    assert.equal(box(), "flex"); assert.equal(x.look().over, 0, "Send is on the screen"); if (at.height > 600) assert.ok(x.look().card >= 48, "the folded card can be pressed"); // on the short one the keys leave 165 points in all
    await x.keyboard(false); assert.equal(x.own()!.props["value"], "the blue one"); assert.equal(x.field("composer")!.props["value"], "and label them");
  });
}

test("the keyboard goes by Android's own back, comes back by a tap on the field that still has the focus, and the card is folded in between", async (t) => {
  const x = await setup(t, NARROW, 1), box = () => flat(x.field("message-box")!.props["style"])["display"], open = () => x.has("Fold the card");
  await x.type("composer", "and label them"); await x.focus(x.own()!); await x.keyboard(true);
  (x.own()!.props["onChangeText"] as (s: string) => void)("the blue one"); await x.settle();
  await x.keyboard(false); assert.deepEqual([box(), open()], ["flex", true], "Stop and the draft are back"); assert.ok(x.has(/^Stop the work/));
  await x.keyboard(true); assert.deepEqual([box(), open()], ["none", true], "no word of a focus came, and the field is still there"); assert.equal(x.own()!.props["value"], "the blue one");
  await x.tap("Fold the card"); assert.deepEqual([box(), open()], ["flex", false], "folded, the message box is back before the keyboard is gone");
  await x.keyboard(false); assert.deepEqual([box(), open()], ["flex", false], "and it stays folded"); assert.ok(x.look().list >= ROOM);
  await x.focus(x.field("composer")!); await x.keyboard(true); assert.deepEqual([box(), open()], ["flex", false]); await x.keyboard(false);
  if (!open()) await x.tap("Show the whole card");
  assert.equal(x.own()!.props["value"], "the blue one"); assert.equal(x.field("composer")!.props["value"], "and label them");
});

test("a phone with room is as it was: nothing scrolls that didn't, the answer's button stands still, and the message box stays", async (t) => {
  const x = await setup(t, { width: 1080 / 2.625, height: 2400 / 2.625, scale: 1 }, 1);
  const still = () => { assert.equal(flat(x.field("message-options")!.props["style"])["maxHeight"], undefined); assert.equal(flat(x.field("message-box")!.props["style"])["display"], "flex"); };
  x.say("open"); still(); assert.ok(x.nodes().some((n) => n.props["accessibilityLabel"] === "Pick one to answer") && !x.all(x.look().textNode!).some((n) => n.props["accessibilityLabel"] === "Pick one to answer"));
  await x.focus(x.own()!); await x.keyboard(true); still(); x.say("own words");
});
