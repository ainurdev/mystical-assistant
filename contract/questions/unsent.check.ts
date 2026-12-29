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
import type { LinkRequest } from "../../shared/node/index.ts";
import type { Sessions } from "../../shared/sessions/index.ts";
import type { MockChat } from "../mock/desktop.ts";
import { DEMO_PAIRING, IDS } from "../mock/index.ts";
import { SCRIPTS } from "../mock/scripts.ts";
import { createAppHarness, twinWorld } from "../navigation/app.ts";
import type { Node } from "../screenRecovery/fabric.ts";

const JAR = { header: "Jar", question: "Which jar should the plum jam go in?", multiSelect: false, options: [{ label: "The tall one", description: "Holds a litre" }, { label: "The round one", description: "Holds half" }] };
SCRIPTS["askunsent"] = { about: "A short question", steps: () => [{ after: 200, ask: { request_id: "gw-0000000000d1", kind: "question", tool_name: "AskUserQuestion", questions: [JAR] } as never, allow: [], deny: [] }] };
const S = IDS.studio, wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });

async function setup(t: TestContext) {
  const world = twinWorld(), held: { of: RegExp | null; go: (() => void)[] } = { of: null, go: [] }, real = world.link.request.bind(world.link);
  Object.assign(world.link, { request: async (r: LinkRequest) => { const got = await real(r); if (r.nodeId === S && held.of?.test(`${r.method} ${r.path}`)) await new Promise<void>((ok) => { held.go.push(ok); }); return got; } });
  const x = createAppHarness(world), size = { width: 411, height: 914, scale: 2.625, fontScale: 1 };
  t.after(() => { for (const go of held.go) go(); return x.end(); });
  // The app's own store of open chats, taken where its screens take it: what the lists hear of a desktop's access goes there.
  const context = x.use<{ useSessions(): Sessions }>("../../mobile/src/sessions/context.tsx"), use = context.useSessions, app: { sessions: Sessions | null } = { sessions: null };
  Object.assign(context, { useSessions: () => (app.sessions = use()) });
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
  return { ...x, size, chat, own, answer, calm, asked, write, inCard, held, sessions: () => app.sessions!, chats: world.desktop(S)["chats"] as Map<string, MockChat>,
    /** All of this answer that can be seen, heard or sent from the card. */
    shows: (...what: string[]) => { const all = inCard().flatMap((n) => [n.props["value"], n.props["accessibilityLabel"], n.props["accessibilityValue"], n.props["text"]]).filter((v) => typeof v === "string") as string[]; return { said: what.filter((w) => all.some((v) => v.includes(w))), ticked: inCard().some((n) => (n.props["accessibilityState"] as { checked?: boolean } | undefined)?.checked), send: x.has("Send answer") && !!x.grab("Send answer") }; }, posts: () => world.traffic.filter((r) => r.method === "POST" && /\/respond$/.test(r.path)),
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

const BLANK = { words: "", tick: [false, false] }, GONE = { said: [], ticked: false, send: false }, NO = { kind: "wrong_machine", message: "another certificate answered" } as never;
/** What is written now, by somebody who may, is as good as ever: it is there in a new window, and one tap sends it, once and alone. */
async function fresh(x: X) {
  const before = x.posts().length;
  await x.tap(/^The tall one/); await x.write("a new word"); await x.rebuilt(); await x.asked(); await x.calm(700);
  assert.deepEqual(x.answer(), { words: "a new word", tick: [true, false] }); assert.equal(x.posts().length, before);
  await x.until(() => !!x.grab("Send answer"), "Send answer"); await x.tap("Send answer"); await x.calm(300);
  assert.equal(x.posts().length, before + 1); const sent = JSON.stringify(x.posts().at(-1)!.body); assert.ok(sent.includes("a new word") && sent.includes("The tall one") && !sent.includes(MINE.words) && !sent.includes("The round one"), sent);
}
/** What a finger or the keyboard still held of the card from before. */
const grip = (x: X) => { const edit = x.own()!.props["onChangeText"] as (s: string) => void, tick = x.grab(/^The round one/)!, send = x.grab("Send answer")!; return async () => { edit(MINE.words); tick(); send(); await x.calm(200); }; };

for (const by of ["the lists", "the open chat"] as const) test(`access goes with the question on screen, heard by ${by}, and comes back: nothing from before is there or can be sent`, async (t) => {
  const x = await setup(t); await x.calm(700); await x.until(() => !!x.grab("Send answer"), "Send answer"); const late = grip(x);
  assert.deepEqual(x.shows(MINE.words), { said: [MINE.words], ticked: true, send: true });
  x.world.impostors.add(S); if (by === "the lists") { await x.refresh(); t.diagnostic(`right after the lists heard: ${JSON.stringify(x.shows(MINE.words))}`); assert.deepEqual(x.shows(MINE.words), GONE); }
  await x.calm(1500);
  t.diagnostic(`while it is gone, by ${by}: ${JSON.stringify(x.shows(MINE.words))}`); assert.deepEqual(x.shows(MINE.words), GONE); await late(); assert.deepEqual(x.shows(MINE.words), GONE);
  x.world.impostors.delete(S); await x.refresh(); await x.calm(300); await x.refresh(); await x.asked(); await x.calm(700);
  assert.deepEqual(x.answer(), BLANK); await late(); assert.deepEqual(x.answer(), BLANK); assert.deepEqual(x.shows(MINE.words), GONE); assert.equal(x.posts().length, 0);
  await fresh(x);
});
/** What left the phone is counted at every step and told first, so that a card that still shows something can't hide it. */
function counted(x: X, t: TestContext) {
  const n: Record<string, number> = {};
  return { at: (step: string) => { n[step] = x.posts().length; }, none() { t.diagnostic(`left the phone: ${JSON.stringify(n)}; on the card: ${JSON.stringify(x.answer())}`); for (const [step, sent] of Object.entries(n)) assert.equal(sent, 0, `answers that left, ${step}`); } };
}
/** A tap on Send whose last look at the desktop is held back. */
const sendHeld = async (x: X) => { x.held.of = /^GET .*\/run\/\w+\?cursor=\d{1,3}(&|$)/; x.grab("Send answer")!(); await x.until(() => x.held.go.length > 0, "its last look"); };
const letGo = (x: X) => { x.held.of = null; for (const go of x.held.go.splice(0)) go(); };

test("access goes and comes back before anything is drawn: the card starts over all the same", async (t) => {
  const x = await setup(t); await x.calm(700); await x.until(() => !!x.grab("Send answer"), "Send answer"); const late = grip(x), all = x.sessions(), left = counted(x, t);
  all.heardAccess(S, NO, false); all.heardAccess(S, null, false, true);
  await late(); left.at("a tap on what was drawn before"); await x.calm(700); const seen = x.answer();
  await late(); await x.calm(300); left.at("the same tap once more"); left.none();
  await x.asked(); assert.deepEqual(seen, BLANK); assert.deepEqual(x.answer(), BLANK); assert.deepEqual(x.shows(MINE.words), GONE); await fresh(x);
});
test("a Send that waits on its last look when access goes and comes back never leaves", async (t) => {
  const x = await setup(t); await x.calm(700); await x.until(() => !!x.grab("Send answer"), "Send answer"); const late = grip(x), all = x.sessions(), left = counted(x, t);
  await sendHeld(x); left.at("while it waits"); all.heardAccess(S, NO, false); all.heardAccess(S, null, false, true); letGo(x);
  await x.calm(1200); left.at("after its look came back"); const seen = x.answer(); await late(); await x.calm(300); left.at("after the old edit, choice and Send"); left.none();
  await x.asked(); assert.deepEqual(seen, BLANK); assert.deepEqual(x.answer(), BLANK); await fresh(x);
});
test("another desktop's access leaves this answer alone, on screen and in a new window", async (t) => {
  const x = await setup(t), all = x.sessions(); all.heardAccess(IDS.laptop, NO, false); all.heardAccess(IDS.laptop, null, false, true); await x.calm();
  assert.deepEqual(x.answer(), MINE); await x.rebuilt(); await x.asked(); await x.calm(); assert.deepEqual(x.answer(), MINE);
});
for (const [from, to] of [[null, "node:5e11a0000000000000000000000000aa"], ["node:5e11a0000000000000000000000000aa", "node:5e11a0000000000000000000000000bb"]] as const) test(`the same question under the same ids, by a turn that now runs ${from ? "on a third machine" : "on another machine"}, is blank`, async (t) => {
  const x = await setup(t), turn = x.chats.get(IDS.shortChat)!.turns.at(-1)! as { runtime?: string | null };
  turn.runtime = from; await x.rebuilt(); await x.asked(); await x.calm(); await x.write(""); await x.write(MINE.words); if (!x.answer().tick[1]) await x.tap(/^The round one/); assert.deepEqual(x.answer(), MINE);
  await x.rebuilt(); await x.asked(); await x.calm(); assert.deepEqual(x.answer(), MINE, "the same place");
  turn.runtime = to; await x.rebuilt(); await x.asked(); await x.calm(700); assert.deepEqual(x.answer(), BLANK); assert.equal(x.posts().length, 0); await fresh(x);
});
test("an approval that comes while the question waits stands behind it: it has no button here, and the answer stays", async (t) => {
  const x = await setup(t), job = [...(x.world.desktop(S)["jobs"] as Map<string, { pending: object[] }>).values()].find((j) => j.pending.length)!;
  job.pending.push({ card: { request_id: "req-behind", kind: "permission", tool_name: "Bash", summary: "ls", input: { command: "ls" }, cmd: { complete: true, digest: "d" } }, allow: [], deny: [] });
  await x.rebuilt(); await x.asked(); await x.calm(700);
  assert.ok(x.inCard().some((n) => typeof n.props["text"] === "string" && /, 1 of 2/.test(n.props["text"])), "both wait"); assert.equal(x.has(/^Allow/), false); assert.equal(x.has(/^Deny/), false); assert.deepEqual(x.answer(), MINE);
});
for (const way of ["the app rests and wakes", "the window is built anew"] as const) test(`a Send waits on its last look while the turn comes to run on another machine under the same ids, and ${way}: it never leaves`, async (t) => {
  const x = await setup(t), turn = x.chats.get(IDS.shortChat)!.turns.at(-1)! as { runtime?: string | null }, left = counted(x, t);
  turn.runtime = "node:5e11a0000000000000000000000000aa"; await x.rebuilt(); await x.asked(); await x.calm(); await x.write(""); await x.write(MINE.words); if (!x.answer().tick[1]) await x.tap(/^The round one/); assert.deepEqual(x.answer(), MINE);
  await x.calm(700); await x.until(() => !!x.grab("Send answer"), "Send answer"); const late = grip(x);
  await sendHeld(x); left.at("while it waits"); turn.runtime = "node:5e11a0000000000000000000000000bb"; x.held.of = null; await WAYS[way](x); await x.calm(300); left.at("read again, its look still out");
  letGo(x); await x.calm(1200); left.at("after its look came back"); await late(); await x.calm(300); left.at("after the old edit, choice and Send"); left.none();
  await x.asked(); assert.deepEqual(x.answer(), BLANK); await fresh(x);
});
test("a question that asks for a password: no field for words, a choice can be made, and a new window has nothing of it", async (t) => {
  const x = await setup(t), job = [...(x.world.desktop(S)["jobs"] as Map<string, { pending: { card: { questions: unknown } }[] }>).values()].find((j) => j.pending.length)!, open = () => x.until(() => !!x.grab(/^The round one/), "its choices");
  job.pending[0]!.card.questions = [{ ...JAR, question: "Please type the password of the jam shop" }];
  const old = x.own()!.props["onChangeText"] as (s: string) => void;
  await x.rebuilt(); await open(); await x.calm(700); assert.deepEqual(x.answer(), { words: undefined, tick: [false, false] }, "what was typed on the one before");
  await x.tap(/^The round one/); old("invented-pass-0000"); await x.calm(); assert.deepEqual(x.answer(), { words: undefined, tick: [false, true] });
  await x.rebuilt(); await open(); await x.calm(700); assert.equal(x.posts().length, 0); assert.ok(![...x.kept.values()].some((v) => v.includes("invented-pass-0000") || v.includes("The round one")));
  assert.deepEqual(x.answer(), { words: undefined, tick: [false, false] }); assert.deepEqual(x.shows("invented-pass-0000", MINE.words).said, []);
});
