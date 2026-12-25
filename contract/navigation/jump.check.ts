/* From a found message to its place in the chat, in the app itself (app.ts says what is real in here). The list is a
   pretend one that knows heights only for what it has drawn, as the real one does, and writes down where it was sent. So this
   shows which row is asked for and when, and never that a phone's screen moved: that is for an emulator. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { addPins, MIXED, pinChat, turnOf } from "../messagePins/mock.ts";
import { IDS } from "../mock/index.ts";
import type { MockChat } from "../mock/desktop.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const S = IDS.studio, L = IDS.laptop, SHOW = "Show it in the chat", MARK = "The found message starts here";
const wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });
const shelves = (n: number, word = "Shelf") => Array.from({ length: n }, (_, i) => ({ prompt: `${word} ${i + 1} please`, events: [{ type: "text", text: `${word} ${i + 1} is done.` }, { type: "result", result: `${word} ${i + 1} is done.`, cost: 0, elapsed: 3, is_error: false }] as MockChat["events"] }));
interface Went { to: "row"; key: string } interface Near { to: "near" }

async function setup(t: TestContext, o: { stuck?: boolean } = {}) {
  const world = twinWorld(), chats = (id: string) => world.desktop(id)["chats"] as Map<string, MockChat>;
  const put = (at: string, c: MockChat) => { chats(at).set(c.chat.id, c); return c; };
  const mixed = put(S, pinChat(1, "Every kind", MIXED)), long = put(S, pinChat(2, "Sixty shelves", shelves(60))), far = put(S, pinChat(5, "Far shelves", shelves(130)));
  put(L, pinChat(2, "Laptop shelves", shelves(60, "Jar")));      // the same chat id and turn ids, on another machine
  addPins(world); world.desktop(L).experimental = true;          // without it a desktop doesn't look inside one chat
  const x = createAppHarness(world), went: (Went | Near)[] = [], React = x.React as any, h = React.createElement, View = x.reactNative["View"];
  const FlatList = ({ data, renderItem, keyExtractor, ListHeaderComponent, ListFooterComponent, onScrollToIndexFailed, ref, ...props }: any) => {
    const now = React.useRef(null), drawn = React.useRef(12);
    now.current = { data, onScrollToIndexFailed };
    React.useImperativeHandle(ref, () => ({
      scrollToOffset(e: { offset: number }) { if (props.testID !== "transcript") return; went.push({ to: "near" }); if (!o.stuck) drawn.current = Math.max(drawn.current, e.offset / 50 - 3 + went.length * 2); },
      scrollToIndex({ index }: { index: number }) {
        const { data: rows, onScrollToIndexFailed: failed } = now.current;
        if (index > drawn.current) return failed({ index, averageItemLength: 50, highestMeasuredFrameIndex: drawn.current });
        went.push({ to: "row", key: rows[index].key });
      },
    }), []);
    const el = (k: unknown) => (typeof k === "function" ? h(k) : k);
    return h(View, props, el(ListHeaderComponent), ...data.map((item: any, index: number) => h(React.Fragment, { key: keyExtractor?.(item, index) ?? index }, renderItem({ item, index }))), el(ListFooterComponent));
  };
  Object.assign(x.reactNative, { FlatList });
  t.after(() => x.end());
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.until(() => x.has(/^Sixty shelves/) && x.has(/^Laptop shelves/), "the lists");
  const open = async (title: string) => { await x.tap(new RegExp(`^${title}`)); await x.until(() => x.has(/Change how it runs/), "the chat"); };
  const type = async (label: string, words: string) => { const n = x.nodes().findLast((k) => k.props["accessibilityLabel"] === label && typeof k.props["onChangeText"] === "function"); assert.ok(n, label); (n.props["onChangeText"] as (s: string) => void)(words); await wait(400); await x.settle(); };
  /** In-chat search up to the message as it was read, with its button there or not. */
  const find = async (words: string, hit: RegExp) => {
    await x.tap(/Change how it runs/); await x.until(() => x.has(/^Find in this chat/) || x.has(/Find/), "its first page"); await x.tap(/Find/);
    await type("Words to find in this chat", words); await x.until(() => x.has(hit), `a hit for ${words}`); await x.tap(hit); await x.until(() => !!x.field("found-message"), "the message");
  };
  const rows = () => went.flatMap((w) => (w.to === "row" ? [w.key] : [])), pages = () => x.world.traffic.filter((r) => /\/sessions\/.*before=/.test(r.path) && /tail=20/.test(r.path)).length;
  const marked = () => x.nodes().filter((n) => n.props["accessibilityLabel"] === MARK).length, bar = () => { const n = x.field("found-jump"); return n ? x.words(n) : ""; };
  const landed = async () => { await x.until(() => marked() === 1, "the mark"); await wait(700); await x.settle(); };
  const touch = async () => { (x.nodes().findLast((n) => typeof n.props["onTouchStart"] === "function")!.props["onTouchStart"] as () => void)(); await x.settle(); };
  return { ...x, went, chats, mixed, long, far, open, type, find, rows, pages, marked, bar, landed, touch, draft: () => x.field("composer")!.props["value"] };
}
const HIT = (n: number) => new RegExp(`^(You asked|It said|It answered|Found): .*(Shelf ${n} |answer or in an error)`);

test("a hit that is loaded: nothing scrolls before the press, then its own row is marked, and nothing is written", async (t) => {
  const x = await setup(t);
  await x.open("Sixty shelves"); await x.type("Message to Studio", "my words");
  const pages = x.pages();
  await x.find("Shelf 58 is", HIT(58));
  assert.deepEqual([x.went.length, x.marked()], [0, 0], "a search and a preview go nowhere");
  const kept = x.grab(SHOW)!;
  await x.tap(SHOW); await x.landed();
  assert.deepEqual([...new Set(x.rows())], [`${turnOf(2, 58)}:0`]); assert.equal(x.pages(), pages, "read already");
  assert.ok(x.sees("Found message") && !x.sees("Pinned message")); assert.equal(x.bar(), "");
  assert.equal(x.draft(), "my words"); assert.equal(x.writes().length, 0);
  const n = x.went.length; await wait(500); kept(); await wait(300); await x.settle();
  assert.equal(x.went.length, n, "a press kept from the closed sheet");
});

test("an older hit is read page by page, its row found by name, and one that has no height yet is gone near first", async (t) => {
  const x = await setup(t);
  await x.open("Sixty shelves"); const pages = x.pages();
  await x.find("Shelf 9 please", HIT(9)); await x.tap(SHOW); await x.landed();
  assert.equal(x.pages() - pages, 2); assert.ok(x.went.some((w) => w.to === "near"));
  assert.deepEqual([...new Set(x.rows())], [`${turnOf(2, 9)}:p`]); assert.equal(x.writes().length, 0);
});

test("far back: five pages for a press, then a person says to go on; Stop, a touch, typing and leaving end it for good", async (t) => {
  const x = await setup(t);
  await x.open("Far shelves"); const pages = x.pages();
  await x.find("Shelf 3 please", HIT(3)); await x.tap(SHOW); await x.until(() => /before what this phone has read/.test(x.bar()), "the bound");
  assert.equal(x.pages() - pages, 5); await wait(300); assert.equal(x.pages() - pages, 5, "nothing goes on by itself"); assert.equal(x.went.length, 0);
  await x.tap("Read on"); await x.landed();
  assert.deepEqual([...new Set(x.rows())], [`${turnOf(5, 3)}:p`]);

  const ways: [string, (y: typeof x) => Promise<void>][] = [
    ["Stop", (y) => y.tap("Stop")], ["a touch", (y) => y.touch()], ["typing", (y) => y.type("Message to Studio", "n")],
    ["the sidebar", (y) => y.tap(/^Back to the sidebar/)], ["the background", (y) => y.appState("background")],
    ["less access", async (y) => { y.world.desktop(S).setLevel("work"); await y.refresh(); }],
  ];
  for (const [what, leave] of ways) {
    const y = await setup(t);
    await y.open("Sixty shelves"); await y.find("Shelf 9 please", HIT(9));
    // The desktop is slow, so the page is on its way while the person does something else.
    const link = y.world.link as { request: (r: { path: string }) => Promise<unknown> }, ask = link.request.bind(link);
    let go = () => {}, held = 0; const gate = new Promise<void>((ok) => { go = ok; });
    link.request = async (r) => { if (/tail=20/.test(r.path)) { held++; await gate; } return ask(r); };
    y.grab(SHOW)!(); await y.until(() => held === 1, `${what}: a page on its way`);
    await leave(y); go(); await wait(500); await y.settle();
    assert.deepEqual([y.went.length, y.marked(), held], [0, 0, 1], what); assert.equal(y.writes().length, 0, what);
    link.request = ask; await y.end();
  }
});

test("a touch while it still looks for the height ends the scroll, and a row that never gets one is said, with a way to try again", async (t) => {
  const x = await setup(t, { stuck: true });
  await x.open("Sixty shelves"); await x.find("Shelf 50 please", HIT(50)); await x.tap(SHOW);
  await x.until(() => x.went.length > 0, "a first try"); await x.touch();
  const n = x.went.length; await wait(400); assert.equal(x.went.length, n, "no late scroll");
  await x.find("Shelf 50 please", HIT(50)); await x.tap(SHOW); await wait(800); await x.settle();
  assert.match(x.bar(), /couldn't scroll to it/); const tries = x.went.length - n; assert.equal(tries, 5);
  await wait(400); assert.equal(x.went.length - n, tries, "five tries, and no more"); assert.deepEqual(x.rows(), []);
  await x.tap("Try again"); await wait(800); await x.settle(); assert.equal(x.went.length - n, 10);
  await x.tap("Dismiss"); assert.deepEqual([x.bar(), x.marked()], ["", 0]);
});

test("the same ids on two machines: only the open one's chat is read, and its own words are marked", async (t) => {
  const x = await setup(t);
  await x.open("Laptop shelves"); const at = x.world.traffic.length;
  await x.find("Jar 9 please", /Jar 9 /); await x.tap(SHOW); await x.landed();
  assert.deepEqual([...new Set(x.rows())], [`${turnOf(2, 9)}:p`]);
  assert.ok(x.world.traffic.slice(at).filter((r) => /tail=20/.test(r.path)).every((r) => r.nodeId === L)); assert.ok(x.sees("Jar 9 please"));
});

test("changed, unproven and unnumbered messages go nowhere and say why", async (t) => {
  const cases: [string, string, RegExp, (x: Awaited<ReturnType<typeof setup>>) => void, RegExp][] = [
    ["only a result", "Nobody said", /^(It said|It answered|Found): /, () => {}, /Nothing on record proves/],
    ["an editor's", "shelf", /^You asked: Sort the shelf/, (x) => { x.mixed.chat.origin = "vscode"; }, /editor or a terminal/],
    ["changed on the desktop since the phone read it", "shelf", /^You asked: Sort the shelf/, (x) => { x.mixed.turns[0] = { ...x.mixed.turns[0]!, prompt: "Sort the shelf anew" }; }, /isn't as it was/],
  ];
  for (const [what, words, hit, change, why] of cases) {
    const x = await setup(t);
    if (what === "an editor's") change(x);
    await x.open("Every kind"); if (what !== "an editor's") change(x);
    await x.find(words, hit); await x.tap(SHOW); await x.until(() => why.test(x.bar()), what);
    assert.deepEqual([x.went.length, x.marked(), x.writes().length], [0, 0, 0], what);
    await x.tap("Dismiss"); assert.equal(x.bar(), "", what); await x.end();
  }
  // An error's words are never offered.
  const x = await setup(t);
  await x.open("Every kind"); await x.find("API Error", /^(It said|It answered|Found): /); assert.equal(x.has(SHOW), false);
  assert.equal(x.sees(/^API Error/), false);
});

test("words said twice in a turn: the number tells which one, and the answer that repeats a message leads to that message", async (t) => {
  const x = await setup(t);
  await x.open("Every kind"); await x.find("Checked", /^(It said|It answered|Found): /); await x.tap(SHOW); await x.landed();
  assert.deepEqual([...new Set(x.rows())], [`${turnOf(1, 3)}:3`], "the last of the three hits is the result, whose words the second message has");
});

test("a hit of the search over all chats opens its message, and only the press after that goes to its place", async (t) => {
  const x = await setup(t);
  const field = x.nodes().findLast((n) => typeof n.props["onChangeText"] === "function")!; (field.props["onChangeText"] as (s: string) => void)("Shelf 9 please"); await wait(700);
  await x.until(() => x.has(/^Sixty shelves/) && !x.has(/^Every kind/), "only the chats with those words"); await x.tap(/^Sixty shelves/);
  await x.until(() => x.has(SHOW), "the message over its chat"); await x.settle(); assert.equal(x.went.length, 0);
  await x.tap(SHOW); await x.landed();
  assert.deepEqual([...new Set(x.rows())], [`${turnOf(2, 9)}:p`]); assert.equal(x.writes().length, 0);
});
