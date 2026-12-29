/* From a found message to its place in the chat, in the app itself (app.ts says what is real in here). The list is a
   pretend one that knows heights only for what it has drawn, as the real one does, and writes down where it was sent. So this
   shows which row is asked for and when, and never that a phone's screen moved: that is for an emulator. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { addPins, MIXED, pinChat, turnOf } from "../messagePins/mock.ts";
import { IDS } from "../mock/index.ts";
import type { MockChat } from "../mock/desktop.ts";
import { addReceived, DEVICE_RUN, MARK as THEIRS, TEAM_CHAT } from "../mock/received.ts";
import { acrossChats } from "../mock/search.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const S = IDS.studio, L = IDS.laptop, SHOW = "Show it in the chat", MARK = "The found message starts here";
const wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });
const shelves = (n: number, word = "Shelf") => Array.from({ length: n }, (_, i) => ({ prompt: `${word} ${i + 1} please`, events: [{ type: "text", text: `${word} ${i + 1} is done.` }, { type: "result", result: `${word} ${i + 1} is done.`, cost: 0, elapsed: 3, is_error: false }] as MockChat["events"] }));
interface Went { to: "row"; key: string } interface Near { to: "near" }

async function setup(t: TestContext, o: { stuck?: boolean; slow?: boolean; still?: boolean; received?: boolean } = {}) {
  const world = twinWorld(), chats = (id: string) => world.desktop(id)["chats"] as Map<string, MockChat>;
  const put = (at: string, c: MockChat) => { chats(at).set(c.chat.id, c); return c; };
  const mixed = put(S, pinChat(1, "Every kind", MIXED)), long = put(S, pinChat(2, "Sixty shelves", shelves(60))), far = put(S, pinChat(5, "Far shelves", shelves(130)));
  put(L, pinChat(2, "Laptop shelves", shelves(60, "Jar")));      // the same chat id and turn ids, on another machine
  if (o.received) {
    const spec = { chats: [] as MockChat[] };
    addReceived(spec as never);
    for (const c of spec.chats) put(S, c);
    // Ordinary chats of this person's own, with the very ids of those two, on the other machine.
    for (const [n, id] of [[6, TEAM_CHAT], [7, DEVICE_RUN]] as const) { const c = pinChat(n, `Own twin ${n}`, shelves(3, `${THEIRS} twin ${n} jar`)); c.chat.id = id; put(L, c); }
  }
  addPins(world); world.desktop(L).experimental = true;          // without it a desktop doesn't look inside one chat
  const x = createAppHarness(world), went: (Went | Near)[] = [], React = x.React as any, h = React.createElement, View = x.reactNative["View"];
  const FlatList = ({ data, renderItem, keyExtractor, ListHeaderComponent, ListFooterComponent, onScrollToIndexFailed, ref, ...props }: any) => {
    const now = React.useRef(null), drawn = React.useRef(12), at = React.useRef(-1);
    now.current = { data, onScrollToIndexFailed };
    React.useImperativeHandle(ref, () => ({
      scrollToOffset(e: { offset: number }) { if (props.testID !== "transcript") return; went.push({ to: "near" }); if (o.still) { const to = Math.min(e.offset, drawn.current * 50); if (to !== at.current && to === drawn.current * 50) { at.current = to; if (went.length % 3 === 0) return; drawn.current += 5; } else at.current = to; } else if (o.slow) drawn.current += 5; else if (!o.stuck) drawn.current = Math.max(drawn.current, e.offset / 50 - 3 + went.length * 2); },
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
  /** The next pages of older turns: `answer` stands in for the way back, after the desktop has answered or instead of it. */
  const link = world.link as { request: (r: { path: string }) => Promise<unknown> }, ask = link.request.bind(link);
  const older = (answer: ((real: () => Promise<unknown>) => Promise<unknown>) | null) => { link.request = answer ? (r) => (/tail=20/.test(r.path) ? answer(() => ask(r)) : ask(r)) : ask; };
  /** All that is drawn, read out, logged or kept. */
  const out = () => JSON.stringify([x.texts(), x.nodes().map((n) => [n.props["accessibilityLabel"], n.props["accessibilityHint"], n.props["accessibilityValue"]]), x.said, x.logged, [...x.kept]]);
  const across = async (words: string) => { const n = x.nodes().findLast((k) => typeof k.props["onChangeText"] === "function")!; (n.props["onChangeText"] as (s: string) => void)(words); await wait(700); await x.settle(); };
  return { ...x, older, out, across, went, chats, mixed, long, far, open, type, find, rows, pages, marked, bar, landed, touch, draft: () => x.field("composer")!.props["value"] };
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
  await x.find("Shelf 50 please", HIT(50)); await x.tap(SHOW);
  const lost = async () => { for (let i = 0; i < 90 && !/couldn't scroll to it/.test(x.bar()); i++) await wait(100); await x.settle(); assert.match(x.bar(), /couldn't scroll to it/); };
  await lost();
  const tries = x.went.length - n; assert.equal(tries, 21);
  await wait(400); assert.equal(x.went.length - n, tries, "twenty tries that got no further than the first, and no more"); assert.deepEqual(x.rows(), []);
  await x.tap("Try again"); await x.until(() => x.went.length - n > 21, "another try"); await lost(); assert.equal(x.went.length - n, 42);
  await x.tap("Dismiss"); assert.deepEqual([x.bar(), x.marked()], ["", 0]);
});

// Seen on the emulator too: one scroll went unheard, and from there on each new one ended where the list already was.
test("a list that stands still at the end of what it drew is moved, and gets there", async (t) => {
  const x = await setup(t, { still: true });
  await x.open("Sixty shelves"); await x.find("Shelf 9 please", HIT(9)); await x.tap(SHOW);
  for (let i = 0; i < 150 && !x.rows().length; i++) await wait(100);
  await x.landed(); assert.deepEqual([...new Set(x.rows())], [`${turnOf(2, 9)}:p`]); assert.equal(x.bar(), "");
});

// A phone's list scrolls no further than its rows were drawn, a dozen or so at a time. Seen on the emulator.
test("a row far back in a list that draws a few rows at a time is reached, says so meanwhile, and Stop or a touch ends it", async (t) => {
  const x = await setup(t, { slow: true });
  await x.open("Sixty shelves"); await x.find("Shelf 9 please", HIT(9)); await x.tap(SHOW);
  await x.until(() => x.went.length > 6, "more steps than it once had"); assert.match(x.bar(), /Going to the found message/); assert.deepEqual(x.rows(), []);
  await x.until(() => x.bar() === "", "the end of it"); await x.landed(); assert.deepEqual([...new Set(x.rows())], [`${turnOf(2, 9)}:p`]); assert.equal(x.bar(), "");
  // A touch only ends the scrolling: the row keeps its mark for whoever gets there by hand.
  for (const [what, leave, marks] of [["Stop", (y: typeof x) => y.tap("Stop"), 0], ["a touch", (y: typeof x) => y.touch(), 1]] as const) {
    const y = await setup(t, { slow: true });
    await y.open("Sixty shelves"); await y.find("Shelf 9 please", HIT(9)); await y.tap(SHOW);
    await y.until(() => y.went.length > 3, "on its way"); await leave(y);
    const n = y.went.length; await wait(500); await y.settle(); assert.deepEqual([y.went.length, y.rows(), y.marked(), y.bar()], [n, [], marks, ""], what);
  }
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
  await x.across("Shelf 9 please");
  await x.until(() => x.has(/^Sixty shelves/) && !x.has(/^Every kind/), "only the chats with those words"); await x.tap(/^Sixty shelves/);
  await x.until(() => x.has(SHOW), "the message over its chat"); await x.settle(); assert.equal(x.went.length, 0);
  await x.tap(SHOW); await x.landed();
  assert.deepEqual([...new Set(x.rows())], [`${turnOf(2, 9)}:p`]); assert.equal(x.writes().length, 0);
  // Back in the sidebar the same words and hits are there, with no new search. The search inside a chat starts empty.
  const asked = () => x.world.traffic.filter((r) => /chats-search/.test(r.path)).length, n = asked();
  await x.tap(/^Back to the sidebar/); await x.settle();
  assert.ok(x.nodes().some((k) => k.props["value"] === "Shelf 9 please") && x.has(/^Sixty shelves/) && !x.has(/^Every kind/)); assert.equal(asked(), n);
  await x.tap(/^Sixty shelves/); await x.until(() => x.has(SHOW), "its message once more"); await x.tap("Close"); await wait(300); await x.settle();
  await x.tap(/Change how it runs/); await x.until(() => x.has(/Find/), "its first page"); await x.tap(/Find/); await x.settle();
  assert.equal(x.nodes().findLast((k) => k.props["accessibilityLabel"] === "Words to find in this chat")!.props["value"], "");
});

test("an older page that comes after access is gone moves, marks and says nothing, and a kept press neither", async (t) => {
  const gone: [string, (y: Awaited<ReturnType<typeof setup>>) => Promise<void>][] = [
    ["reads no chats now", async (y) => { y.world.desktop(S).setLevel("run"); await y.refresh(); }],
    ["removed there", async (y) => { y.world.desktop(S).removeDevice(); await y.refresh(); }],
    ["a teammate's run after all", async (y) => { y.long.chat.origin = "device-run:sample"; await y.refresh(); }],
    ["unpaired here", async (y) => { await y.tap(/^Back to the sidebar/); await y.tap("Settings"); await y.tap(/^Studio\. /); await y.tap("Forget Studio"); await y.tap("Forget it"); await y.until(() => !y.has(/^Sixty shelves/), "Studio gone"); }],
  ];
  for (const [what, lose] of gone) {
    const y = await setup(t);
    await y.open("Sixty shelves"); await y.find("Shelf 45 please", HIT(45));
    let go = () => {}, held = 0; const gate = new Promise<void>((ok) => { go = ok; });
    y.older(async (real) => { const got = await real(); held++; await gate; return got; });      // the desktop has answered already
    const kept = y.grab(SHOW)!; kept(); await y.until(() => held === 1, `${what}: the page on its way`);
    await lose(y); const from = y.world.traffic.length;
    go(); await wait(400); await y.settle(); kept(); kept(); await wait(300); await y.settle();
    assert.deepEqual([y.went.length, y.marked(), held], [0, 0, 1], what);
    assert.doesNotMatch(y.out(), /Shelf 45 |found message starts/i, what);
    const later = y.world.traffic.slice(from);
    assert.deepEqual(later.filter((r) => r.path.includes(y.long.chat.id)).map((r) => `${r.nodeId === L ? "Laptop" : "Studio"} ${r.path}`), [], `${what}: read again, or on the twin`);
    assert.equal(later.filter((r) => r.method === "POST" && r.path.includes("session")).length, 0, what);
    await y.end();
  }
});

test("a page that fails is asked for once a press, and a message that went meanwhile leads nowhere near", async (t) => {
  for (const [what, fail] of [["an error", async () => ({ status: 500, body: { error: "invented" } })], ["silence", async () => { throw Object.assign(new Error("invented"), { code: "no_reply" }); }]] as const) {
    const x = await setup(t); let n = 0;
    await x.open("Sixty shelves"); await x.find("Shelf 45 please", HIT(45));
    x.older(() => { n++; return fail(); });
    await x.tap(SHOW); await x.until(() => /weren't read/.test(x.bar()), what); await wait(500); assert.deepEqual([n, x.went.length, x.marked()], [1, 0, 0], what);
    await x.tap("Try again"); await wait(300); await x.settle(); assert.deepEqual([n, x.went.length], [2, 0], what);
    await x.tap("Dismiss"); x.older(null); await wait(500); assert.deepEqual([x.bar(), x.went.length, x.marked(), x.writes().length], ["", 0, 0, 0], what);
    await x.end();
  }
  for (const words of ["Shelf 45 is", "Shelf 45 please"]) {
    const x = await setup(t), id = turnOf(2, 45);
    await x.open("Sixty shelves"); await x.find(words, HIT(45));
    x.long.turns.splice(44, 1); x.long.events = x.long.events.filter((e) => e.turn_id !== id);
    const from = x.world.traffic.length;
    await x.tap(SHOW); await x.until(() => /isn't in the chat any more/.test(x.bar()), words); await wait(400); await x.settle();
    assert.deepEqual([x.went.length, x.marked(), x.writes().length], [0, 0, 0], words);
    const reads = x.world.traffic.slice(from).filter((r) => r.path.includes(`sessions/${x.long.chat.id}`)).length; assert.ok(reads <= 3, `${reads} reads`);
    await x.end();
  }
});

test("a teammate's chat and a hosted run: nothing of theirs comes out of a search, no hit opens them, and the own chats with their ids do", async (t) => {
  const x = await setup(t, { received: true }), LEAK = /reads its settings|asks for a build|INVENTED-TEAMMATE is done|kiln timer/i;
  const raw = acrossChats(x.chats(S).values(), THEIRS, 40) as { session_id: string }[];
  assert.deepEqual(raw.map((h) => h.session_id).sort(), [TEAM_CHAT, DEVICE_RUN].sort(), "the desktop does answer with both");
  await x.across(THEIRS);
  await x.until(() => x.has(/^Own twin 6/) && x.has(/^Own twin 7/), "the own two");
  assert.ok(x.world.traffic.some((r) => r.nodeId === S && /chats-search/.test(r.path)), "Studio was asked");
  assert.doesNotMatch(x.out(), LEAK); assert.equal(x.has(/^(Kiln door|A teammate's)/), false, "no row of theirs");
  for (const n of [6, 7]) {
    await x.tap(new RegExp(`^Own twin ${n}`)); await x.until(() => x.has(SHOW), `twin ${n}`); await x.tap(SHOW); await x.landed();
    assert.ok(x.rows().at(-1)!.startsWith(turnOf(n, 1).slice(0, -1))); assert.doesNotMatch(x.out(), LEAK);
    await x.tap(/^Back to the sidebar/); await x.settle();
  }
  // Straight from the list: no search in it, no preview, no jump. And the search inside a chat, asked for past the screens.
  await x.across("");
  const n = x.went.length;
  for (const [id, row] of [[TEAM_CHAT, /^Kiln door drawings/], [DEVICE_RUN, /^A teammate's (device )?run/]] as const) {
    const labels = x.nodes().map((k) => k.props["accessibilityLabel"]).filter((l) => /teammate|kiln/i.test(String(l)));
    assert.ok(x.has(row) && x.grab(row), `the row of ${id} among ${labels.join(" / ")}`);
    await x.tap(row); await wait(300); await x.settle(); assert.deepEqual([x.has(SHOW), x.has(/Change how it runs/), x.bar()], [false, false, ""], id); assert.doesNotMatch(x.out(), LEAK, id); await x.tap(/^Back to the sidebar/); await x.settle();
    const got = await x.controls.app.desktop(S).controls.searchChat({ id, project: "/", title: "t" }, THEIRS);
    assert.ok(!got.ok || !got.value.length, id); assert.doesNotMatch(JSON.stringify(got), LEAK, id);
  }
  assert.equal(x.went.length, n); assert.equal(x.writes().length, 0);
  assert.deepEqual(x.world.traffic.filter((r) => r.nodeId === S && new RegExp(`sessions/(${TEAM_CHAT}|${DEVICE_RUN})`).test(r.path)).map((r) => r.path), [], "neither was read");
});
