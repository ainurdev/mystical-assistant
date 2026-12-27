/* Plugin chats, editor activity, the jump to a found message and Codex's hook warning, together in the app itself (app.ts
   says what is real in here). Each has checks of its own; this holds only what they do to one another. All of it is invented. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { HOOKS_TEXT, HOOKS_TITLE } from "../../shared/sessions/hooks.ts";
import type { RunEvent } from "../../shared/node/index.ts";
import { addPins, pinChat, turnOf } from "../messagePins/mock.ts";
import { IDS } from "../mock/index.ts";
import type { MockChat } from "../mock/desktop.ts";
import { addReceived } from "../mock/received.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const S = IDS.studio, L = IDS.laptop, SHOW = "Show it in the chat", MARK = "The found message starts here", LINK = "sample.example/path?item=fake";
const SAID = /^const SAID = "(.+)";$/m.exec(readFileSync(new URL("../../shared/sessions/hooks.ts", import.meta.url), "utf8"))![1]!;
/** Anything a chat with `turns` says or reads out. */
const TOLD = /(?:Shelf|Jar) \d+ (?:please|is done)|didn't trust|permission check|sample\.example/;
const wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });
/** Each turn begins with the warning, so every number after it is one more than without. The answer is the fourth event. */
const turns = (word: string) => Array.from({ length: 60 }, (_, i) => ({ prompt: `${word} ${i + 1} please`, runtime: "acp:codex", events: [{ type: "log", src: "codex", text: SAID }, { type: "tool", id: `t${i}`, name: "Bash", summary: "ls" }, { type: "tool_done", id: `t${i}` },
  { type: "text", text: `${word} ${i + 1} is done.` }, { type: "result", result: `${word} ${i + 1} is done.`, cost: 0, elapsed: 3, is_error: false }] as RunEvent[] }));

async function setup(t: TestContext) {
  const world = twinWorld(), chats = (id: string) => world.desktop(id)["chats"] as Map<string, MockChat>;
  const job = pinChat(8, `Look at ${LINK}`, turns("Shelf"), "rivendell:team"), twin = pinChat(8, "Laptop jars", turns("Jar")), editor = chats(S).get(IDS.editorChat)!;
  Object.assign(job.chat, { job: { kind: "review", title: `Look at ${LINK}`, request: "r1", instance: "11111111", outcome: "completed" } });
  chats(S).set(job.chat.id, job); chats(L).set(twin.chat.id, twin);                  // one id, a job on Studio and an ordinary chat on Laptop
  chats(L).set(IDS.editorChat, { ...editor, chat: { ...editor.chat, title: "Laptop arrow" } });
  const spec = { chats: [] as MockChat[] }; addReceived(spec as never); for (const c of spec.chats) chats(S).set(c.chat.id, c);
  addPins(world); world.desktop(L).experimental = true;
  const x = createAppHarness(world), React = x.React as any, h = React.createElement, View = x.reactNative["View"], went: string[] = [];
  Object.assign(x.reactNative, { FlatList: ({ data, renderItem, keyExtractor, ListHeaderComponent, ListFooterComponent, ListEmptyComponent, ref, ...props }: any) => {
    const now = React.useRef(data); now.current = data;
    React.useImperativeHandle(ref, () => ({ scrollToOffset() {}, scrollToIndex: ({ index }: { index: number }) => { went.push(now.current[index].key); } }), []);
    const el = (k: unknown) => (typeof k === "function" ? h(k) : k);
    return h(View, props, el(ListHeaderComponent), ...data.map((item: any, index: number) => h(React.Fragment, { key: keyExtractor?.(item, index) ?? index }, renderItem({ item, index }))), data.length ? null : el(ListEmptyComponent), el(ListFooterComponent));
  } });
  t.after(() => x.end());
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.until(() => x.has(/^Fix the wind arrow/) && x.has(/^Laptop jars/), "the lists");
  const label = (n: { props: Record<string, unknown> }) => String(n.props["accessibilityLabel"] ?? "");
  return { ...x, went, label, marked: () => x.nodes().filter((n) => label(n) === MARK).length, runs: () => world.traffic.filter((r) => r.method === "POST" && /\/api\/(run|send)$/.test(r.path)),
    warnings: () => x.nodes().filter((n) => n.props["testID"] === "turn-warning"), bar: () => { const n = x.field("found-jump"); return n ? x.words(n) : ""; },
    out: () => JSON.stringify([x.texts(), x.nodes().map((n) => [n.props["accessibilityLabel"], n.props["accessibilityHint"]]), x.said, x.logged, [...x.kept]]),
    async across(words: string) { (x.nodes().findLast((k) => typeof k.props["onChangeText"] === "function")!.props["onChangeText"] as (s: string) => void)(words); await wait(700); await x.settle(); } };
}

test("a job's chat is under Plugins by its kind, a hosted run and a teammate's stay under Recent, and a hit in the job leads past the warnings to its own answer and pin", async (t) => {
  const x = await setup(t), theirs = [/^Kiln door drawings/, /^A teammate's (device )?run/];
  assert.deepEqual([...theirs.map((r) => x.has(r)), x.has(/^Review,/)], [true, true, false], "Recent");
  await x.tap(/^Plugins/); await x.until(() => x.has(/^Review,/), "the job"); assert.deepEqual([...theirs.map((r) => x.has(r)), x.has(/^Laptop jars/)], [false, false, false], "Plugins");
  await x.across("Shelf 9 is"); await x.until(() => x.has(/^Review, .*says: Found in an answer/), "the job's hit"); assert.equal(x.has(/^Laptop jars/), false);
  await x.tap(/^Review,/); await x.until(() => x.has(SHOW), "its message"); assert.equal(x.went.length, 0);
  await x.tap(SHOW); await x.until(() => x.marked() === 1, "the mark"); await wait(500); await x.settle();
  assert.deepEqual([...new Set(x.went)], [`${turnOf(8, 9)}:3`]); assert.ok(x.sees("Review"), "the chat's own heading"); assert.equal(x.out().includes("sample.example"), false);
  // One warning for each turn that is read, older ones too, in the open. It has no pin, and moves nobody else's.
  const all = x.warnings(), read = x.texts().filter((s) => /^Shelf \d+ please$/.test(s)).length;
  assert.ok(read > 50, `${read} turns`); assert.equal(all.length, read); assert.ok(all.every((n) => x.label(n) === `${HOOKS_TITLE}. ${HOOKS_TEXT}`)); assert.equal(x.texts().filter((s) => s === HOOKS_TEXT).length, read); assert.equal(x.sees(SAID), false);
  assert.equal(x.nodes().filter((n) => x.label(n) === "Pin this message" && typeof n.props["onPress"] === "function").length, read * 2, "the prompt and the answer of each");
  const nodes = x.nodes(), from = nodes.findIndex((n) => x.label(n) === MARK); (nodes.slice(from).find((n) => x.label(n) === "Pin this message")!.props["onPress"] as () => void)(); await x.until(() => x.has("Pin"), "the look before it");
  await x.tap("Pin"); await x.until(() => x.writes().length === 1, "the pin");
  const { nodeId, body } = x.writes()[0]!; assert.deepEqual([nodeId, (body as any).turn, (body as any).seq], [S, turnOf(8, 9), 8 * 5 + 3]);
});

test("the job's chat loses its access while a page is on its way: no words, warning, mark or scroll come later, and its twin is a chat of its own", async (t) => {
  const x = await setup(t), link = x.world.link as { request: (r: { path: string }) => Promise<unknown> }, ask = link.request.bind(link);
  await x.tap(/^Plugins/); await x.until(() => x.has(/^Review,/), "the job"); await x.across("Shelf 9 is"); await x.until(() => x.has(/^Review, .*says: Found in an answer/), "its hit"); await x.tap(/^Review,/); await x.until(() => x.has(SHOW), "its message");
  let go = () => {}, held = 0; const gate = new Promise<void>((ok) => { go = ok; });
  link.request = async (r) => { const got = await ask(r); if (/tail=20/.test(r.path)) { held++; await gate; } return got; };
  await x.tap(SHOW); await x.until(() => held === 1, "a page on its way"); assert.ok(x.warnings().length > 0);
  x.world.desktop(S).setLevel("run"); await x.refresh(); go(); await wait(500); await x.settle(); link.request = ask;
  assert.deepEqual([x.went.length, x.marked(), x.warnings().length, held, x.has(/^Review,/)], [0, 0, 0, 1, false]); assert.equal(TOLD.exec(x.out())?.[0], undefined, "neither what was drawn before, nor the page");
  await x.tap(/^Back to the sidebar/); await x.across(""); await x.tap("Recent"); await x.across("Jar 58 is"); await x.until(() => x.has(/^Laptop jars, .*says: Found in an answer/), "the twin's hit"); await x.tap(/^Laptop jars/); await x.until(() => x.has(SHOW), "its message"); await x.tap(SHOW); await x.until(() => x.marked() === 1, "the twin's mark");
  assert.deepEqual([...new Set(x.went)], [`${turnOf(8, 58)}:3`]); assert.equal(x.writes().length, 0);
});

test("a hit in an editor's chat goes nowhere, and its first message keeps its words and its own question", async (t) => {
  const x = await setup(t), draft = () => x.field("composer")!.props["value"];
  await x.tap(/^Fix the wind arrow/); await x.until(() => !!x.field("composer"), "the chat"); await x.type("composer", "Turn it round"); await x.tap(/^Back to the sidebar/);
  x.world.desktop(S).native.set(IDS.editorChat, "live"); await x.refresh(); await x.until(() => x.has(/^Fix the wind arrow, .*Recently active in an editor/), "its row"); assert.equal(x.has(/^Laptop arrow, .*editor/), false);
  await x.across("arrow points"); await x.until(() => x.has(/^Fix the wind arrow, .*says/), "the hit"); await x.tap(/^Fix the wind arrow/); await x.until(() => x.has(SHOW), "its message"); await x.tap(SHOW);
  await x.until(() => /made in an editor or a terminal/.test(x.bar()), "why not"); assert.deepEqual([x.went.length, x.marked(), draft()], [0, 0, "Turn it round"]); assert.match(x.words(x.field("editor-activity")!), /active in an editor or a terminal on Studio/);
  await x.tap("Send to Studio"); const q = x.asked.at(-1)!; assert.match(q.text, /\n\nThis chat was active in an editor or a terminal on Studio/);
  q.buttons[0]!.onPress!(); await wait(200); await x.settle(); assert.deepEqual([x.runs().length, draft()], [0, "Turn it round"]);
  await x.tap("Send to Studio"); x.asked.at(-1)!.buttons[1]!.onPress!(); await x.until(() => x.runs().length === 1, "the message"); await wait(200); await x.settle();
  assert.deepEqual([x.runs().map((r) => r.nodeId), x.went.length, x.marked()], [[S], 0, 0]);
});

/** The open chat's own reads of its page on Studio. `tail=1` is the guard before the composer reads its queue, which it may once more as the desktop turns it away. */
const reads = (x: Awaited<ReturnType<typeof setup>>) => x.world.traffic.filter((r) => r.nodeId === S && r.path.includes(`sessions/${pinChat(8, "", []).chat.id}?`) && !r.path.endsWith("?tail=1")).length;
const openJob = async (x: Awaited<ReturnType<typeof setup>>) => {
  await x.tap(/^Plugins/); await x.until(() => x.has(/^Review,/), "the job"); await x.tap(/^Review,/); await x.until(() => x.warnings().length === 12 && x.sees("Shelf 60 is done."), "its newest turns");
  await x.type("composer", "my own words"); assert.ok(reads(x) > 0); return reads(x);
};

test("removed by the desktop while a chat stands idle: silence and a refused network keep what is drawn, its own word takes all of it, with no look by the chat", async (t) => {
  const x = await setup(t), n = await openJob(x), desk = x.world.desktop(S);
  desk.setNetwork("off"); await x.refresh(); assert.equal(x.warnings().length, 12, "no answer proves nothing");
  desk.setNetwork("both"); await x.refresh(); assert.equal(x.warnings().length, 12);
  desk.removeDevice(); await x.refresh();
  assert.deepEqual([x.warnings().length, TOLD.exec(x.out())?.[0], reads(x) - n, x.writes().length], [0, undefined, 0, 0]);
  await wait(300); await x.settle(); assert.equal(TOLD.exec(x.out())?.[0], undefined);
});

test("lowered to Run while a chat stands idle: the app's own next look at its lists takes the words away, before the chat's", async (t) => {
  const x = await setup(t), n = await openJob(x);
  x.world.desktop(S).setLevel("run");
  for (let i = 0; i < 44 && x.warnings().length; i++) await wait(250);     // App.tsx EVERY_MS is 10 s; nothing here pulls the list
  await x.settle(); assert.deepEqual([x.warnings().length, TOLD.exec(x.out())?.[0], reads(x) - n, x.writes().length], [0, undefined, 0, 0]);
});

const NAME = "Zebrafish ledger 4471", TWIN = "Quince ledger 8820", EMPTY = "Nothing of this chat is shown here.", FALSE = /Nothing said here yet/;
/** An ordinary chat, whose row's own name stands over it, and one of the same id on Laptop. */
async function named(t: TestContext, mine = false) {
  const x = await setup(t), desk = x.world.desktop(S), grant = { level: desk.device!.level, network: desk.device!.network };
  const chat = pinChat(9, NAME, turns("Shelf").slice(0, 3), mine ? `node:${desk.device!.id}` : "dashboard"), id = chat.chat.id, twin = pinChat(9, TWIN, turns("Jar").slice(0, 3));
  (desk["chats"] as Map<string, MockChat>).set(id, chat); (x.world.desktop(L)["chats"] as Map<string, MockChat>).set(id, twin); await x.refresh();
  const seen = () => JSON.stringify([x.texts(), x.nodes().map((n) => [n.props["accessibilityLabel"], n.props["accessibilityHint"], n.props["accessibilityValue"]]), x.said]);
  const heads = () => x.nodes().filter((n) => n.props["accessibilityRole"] === "header").map((n) => x.words(n));
  const about = () => x.world.traffic.filter((r) => r.nodeId === S && `${r.path} ${JSON.stringify((r as { body?: unknown }).body ?? "")}`.includes(id)).length;
  const open = async (name = NAME) => { await x.tap(new RegExp(`^${name}`)); await x.until(() => x.sees(/is done\.$/) && !!x.field("composer"), "the chat"); await wait(200); await x.settle(); };
  await open(); await x.type("composer", "my own words"); await wait(100); await x.settle(); assert.ok(heads().includes(NAME));
  return { ...x, id, desk, grant, seen, heads, about, open, kept: x.kept };
}

for (const how of ["run", "removed"] as const) test(`${how === "run" ? "lowered to Run" : "removed"}: the open chat's name goes from the heading and all that is read out, it isn't called empty, and nothing more is asked about it`, async (t) => {
  const x = await named(t), n = x.about();
  if (how === "run") x.desk.setLevel("run"); else x.desk.removeDevice();
  await x.refresh(); await wait(300); await x.settle();
  assert.deepEqual([x.seen().includes(NAME), TOLD.exec(x.seen())?.[0], x.heads().at(-1), x.sees(EMPTY), x.sees(FALSE), x.about() - n, x.writes().length], [false, undefined, "Chat", true, false, 0, 0]);
  // Silence after it gives nothing back.
  x.world.down.add("lan"); x.world.down.add("tailscale"); await x.refresh(); assert.deepEqual([x.seen().includes(NAME), x.sees(FALSE)], [false, false]); x.world.down.clear();
  assert.ok([...x.kept.values()].some((v) => v.includes("my own words")), "the draft");
  await x.tap(/^Back to the sidebar/); await wait(50); await x.settle(); assert.equal(x.seen().includes(NAME), false, "nor while it slides away");
  await x.open(TWIN); assert.ok(x.heads().includes(TWIN) && x.sees("Jar 3 is done.")); await x.tap(/^Back to the sidebar/);
  if (how === "removed") return;
  x.desk.setLevel(x.grant.level); await x.refresh(); await x.open();
  assert.deepEqual([x.heads().includes(NAME), x.sees("Shelf 3 is done."), x.field("composer")!.props["value"], x.writes().length], [true, true, "my own words", 0], "opened again");
});

test("no answer, a refused network and another machine at the address keep the open chat's name and words", async (t) => {
  const x = await named(t), kept = (why: string) => assert.deepEqual([x.heads().includes(NAME), x.sees("Shelf 3 is done."), x.sees(EMPTY)], [true, true, false], why);
  x.world.down.add("lan"); x.world.down.add("tailscale"); await x.refresh(); kept("no answer"); x.world.down.clear();
  x.desk.setNetwork("off"); await x.refresh(); kept("network"); x.desk.setNetwork(x.grant.network); await x.refresh();
  x.world.impostors.add(S); await x.refresh(); kept("another machine"); assert.equal(x.writes().length, 0);
});

test("a chat this phone made keeps its name and its message box at Run", async (t) => {
  const x = await named(t, true); x.desk.setLevel("run"); await x.refresh(); await wait(300); await x.settle();
  assert.deepEqual([x.heads().includes(NAME), x.field("composer")!.props["value"], x.sees("Shelf 3 please"), x.sees("Shelf 1 please"), x.sees(EMPTY), x.sees(FALSE)], [true, "my own words", true, false, false, false]);
});
