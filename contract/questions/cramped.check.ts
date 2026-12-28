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
SCRIPTS["allowcramped"] = { about: "A command", steps: () => [{ after: 400, ask: { request_id: "req-0000000000c2", kind: "permission", tool_name: "Bash", summary: "ls jars", input: { command: "ls jars" }, cmd: { complete: true, digest: "d" }, scopes: ["turn", "chat"] } as never, allow: [], deny: [] }] };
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
async function setup(t: TestContext, at: typeof NARROW & { keys?: number }, waiting = 0, script = "askcramped") {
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
  await x.type("composer", `${script} now`); await x.until(() => !!x.grab(/^Send to Studio/), "Send"); await x.tap(/^Send to Studio/);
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
  /** All parts in it, each with where it starts and how high it is. */
  const within = (n: Node, w: number, h: number) => {
    const all = new Map<Node, number>(), spots = new Map<Node, number>();
    const go = (k: Node, room: number, h: number, top: number) => { const s = flat(k.props["style"]); let y = top + (s["borderTopWidth"] ?? s["borderWidth"] ?? 0); if (k.type !== "ScrollView" && s["flexDirection"] !== "row") for (const [c, q] of share(k, room, h)) { all.set(c, q); spots.set(c, y); go(c, room, q, y); y += q; } };
    go(n, w, h, 0); return Object.assign(all, { spots });
  };
  const look = () => {
    const chat = x.field("chat")!, keys = flat(chat.props["style"])["paddingBottom"] ?? 0, h = column(), parts = share(chat, at.width, h), one = (f: (n: Node) => boolean) => [...parts].find(([k]) => holds(k, f));
    const mine = one((n) => n === card())!, box = one(id("composer")), inside = within(mine[0], at.width - 20, mine[1]), text = [...inside].find(([k]) => id("card-text")(k)), pen = box?.[0].kids.at(-1), low = pen && share(pen, at.width - 20, share(box![0], at.width, box![1]).get(pen)!);
    return { column: Math.round(h - keys), list: Math.round(one(id("transcript"))![1]), card: Math.round(mine[1]), text: Math.round(text?.[1] ?? 0), foot: Math.round([...inside].find(([k]) => id("card-foot")(k) || (k.type === "ScrollView" && !id("card-text")(k)))?.[1] ?? 0), box: Math.round(box?.[1] ?? 0), over: Math.round(box && pen ? Math.max(0, [...low!.values()].reduce((a, b) => a + b, 0) - share(box[0], at.width, box[1]).get(pen)!) : 0), textNode: text?.[0], out: Math.round(Math.max(0, ...[...inside].map(([k, q]) => inside.spots.get(k)! + q)) - mine[1]) };
  };
  const say = (what: string) => { const { textNode: _, ...n } = look(); t.diagnostic(`${what}: ${Object.entries(n).map(([k, v]) => `${k} ${v}`).join(", ")}`); };
  const keyboard = async (up: boolean) => { for (const f of [...ears[up ? "keyboardDidShow" : "keyboardDidHide"] ?? []]) f({ endCoordinates: { screenY: at.height - (at.keys ?? KEYS) } }); await x.settle(); };
  const focus = async (n: Node) => { (n.props["onFocus"] as () => void)(); await x.settle(); };
  // The phone tells how high the chat came out.
  (x.field("chat")!.props["onLayout"] as ((e: object) => void) | undefined)?.({ nativeEvent: { layout: { height: column() } } }); await x.settle();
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

/** Seen on an emulator with the build before: at 1080 by 1500 with a prompt waiting the card's scroller lay over the message field, and a drag that began in it opened the keyboard. */
const SHORT = { "1080 by 1500": { width: 1080 / 2.625, height: 1500 / 2.625, scale: 1 }, "2400 by 1080": { width: 2400 / 2.625, height: 1080 / 2.625, scale: 1, keys: 200 } };
for (const [name, at] of Object.entries(SHORT)) for (const waiting of [0, 1]) {
  test(`${name}, usual text, ${waiting} waiting: the card ends where the message box begins, and all of it can be scrolled to`, async (t) => {
    const x = await setup(t, at, waiting), told = words(x.field("message-options")!), clear = (what: string, least: number) => { x.say(what); const { text, out, over } = x.look(); assert.ok(out <= 0, `${what}: ${out} points of the card lie over the message box`); assert.equal(over, 0, `${what}: the box's own buttons`); assert.ok(text >= least, `${what}: ${text} points to scroll in`); };
    const least = at.width > 600 ? 88 : ROOM; // a choice is 55 high, the field 48
    const all = () => { const parts = x.all(x.card()!); for (const o of Q.options) assert.ok(parts.some((n) => n.props["accessibilityLabel"] === `${o.label}, ${o.description}`)); assert.ok(x.own() && parts.includes(x.own()!) && (x.has("Pick one to answer") || x.has("Send answer")) && x.has(/^Stop the work/)); };
    clear("open", least); all(); for (const s of ["Queue waits on Studio and starts only here", "on main", ...(waiting ? ["1 waiting", "After Stop, the next waiting prompt", "Pause the queue first"] : [])]) assert.ok(told.includes(s), s);
    await x.type("composer", "and label them\n".repeat(8)); clear("a long message", least);
    await x.tap("Fold the card"); x.say("folded"); assert.ok(x.look().list >= least, "the chat can be read"); assert.ok(x.look().out <= 0); await x.tap("Show the whole card"); clear("opened again", least);
    await x.focus(x.own()!); await x.keyboard(true); (x.own()!.props["onChangeText"] as (s: string) => void)("the blue one"); await x.settle();
    clear("own words", at.width > 600 ? 72 : ROOM); assert.ok(x.has("Fold the card")); assert.equal(flat(x.field("message-box")!.props["style"])["display"], "none");
    await x.keyboard(false); clear("after Back", least); await x.keyboard(true); assert.ok(x.has("Fold the card"), "tapped again"); clear("tapped again", at.width > 600 ? 72 : ROOM);
    await x.tap("Fold the card"); await x.keyboard(false); assert.equal(x.has("Fold the card"), false); await x.focus(x.field("composer")!); await x.keyboard(true); x.say("message");
    // On its side a keyboard leaves less than a folded card and the box need: the card is cut at its own edge, and the box is whole.
    if (at.width < 600) assert.ok(x.look().out <= 0, "the folded card stays off the box"); assert.equal(flat(x.card()!.props["style"])["overflow"], "hidden"); assert.equal(x.look().over, 0); assert.ok(x.look().box <= x.look().column, "Stop and Send are above the keyboard"); assert.ok(x.has(/^Stop the work/)); await x.keyboard(false); if (!x.has("Fold the card")) await x.tap("Show the whole card");
    assert.equal(x.own()!.props["value"], "the blue one"); assert.equal(x.field("composer")!.props["value"], "and label them\n".repeat(8)); all(); clear("at the end", least);
  });
  test(`${name}, usual text, ${waiting} waiting: an approval stays in its card, with room for what is asked and for its buttons`, async (t) => {
    const x = await setup(t, at, waiting, "allowcramped"); x.say("approval"); const { text, foot, out, over } = x.look();
    assert.ok(out <= 0, `${out} points of it lie over the message box`); assert.equal(over, 0); assert.ok(text >= 20 && foot >= 40, `${text} for the words, ${foot} for the buttons`); assert.ok(x.has("Deny") && x.has("Allow once") && x.has(/^Stop the work/));
  });
}

/** The heights the phone would tell the card of, and what it makes of them. */
async function told(x: X) {
  for (let i = 0; i < 2; i++) {
    const { text, textNode } = x.look(), tell = (n: Node, height: number) => (n.props["onLayout"] as (e: object) => void)({ nativeEvent: { layout: { x: 0, y: 0, width: 1, height } } });
    tell(textNode!, text); tell(textNode!.kids[0]!, x.height(textNode!.kids[0]!)); await x.settle();
  }
}
for (const [name, at] of Object.entries({ "narrow, the largest text": NARROW, "short, large text": { width: 1080 / 2.625, height: 1500 / 2.625, scale: 1.5 } })) for (const waiting of [0, 1]) for (const draft of ["", "and label them\n".repeat(8)])
  test(`${name}, ${waiting} waiting${draft ? ", a long message" : ""}: what would be allowed can be read, and only then allowed`, async (t) => {
    const x = await setup(t, at, waiting, "allowcramped"); if (draft) await x.type("composer", draft);
    await told(x); x.say("approval"); const { text, foot, out, over, textNode } = x.look(), need = x.height(textNode!.kids[0]!); t.diagnostic(`what is asked is ${Math.round(need)} high`);
    assert.ok(text >= Math.min(need, 21.6 * at.scale), `${text} points for what is asked`); assert.ok(foot >= 48, `${foot} for its buttons`); assert.ok(out <= 0, `${out} over the message box`); assert.equal(over, 0);
    assert.ok(words(textNode!).includes("ls jars")); assert.ok(x.has("Deny") && x.has("Allow for this turn") && x.has("Allow in this chat"));
    if (text < need - 2) assert.equal(x.grab("Allow once"), null, "not before all of it was in view");
    (textNode!.props["onScroll"] as (e: object) => void)({ nativeEvent: { contentOffset: { y: Math.max(0, need - text) } } }); await x.settle(); assert.ok(x.grab("Allow once"), "read to its end");
  });
