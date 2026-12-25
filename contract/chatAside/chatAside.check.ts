/** node --test contract/chatAside/chatAside.check.ts. Invented desktops, chats and words; no model, network or clipboard. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { aroundOf, costOf, createChatAside, gateOf, isExact, keptOf, lengthOf, MOST, MOST_AROUND, move, partsOf, saidIn, sayWhy, unseenIn, wholeOf, wordsOf, type BlockLike, type Draft, type EventLike, type Gate, type Got, type Range, type Why } from "../../shared/chatAside/index.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, manualClock } from "../mock/index.ts";
import { ASIDE, asideChats, MockAside, PASSAGE } from "./mock.ts";

/** Enough of shared/sessions' blocksOf for the sample: that folder isn't on this branch. */
const blocksOf = (text: string): BlockLike[] => text.split(/\n\n|\n(?=- )/).map((b) => (b.startsWith("```") ? { t: "code", text: b.replace(/^```\w*\n|\n```$/g, "") }
  : { t: "p", spans: b.replace(/^- /, "").split(/(\[[^\]]+\]\([^)]+\))/).map((s) => ({ text: s.replace(/^\[([^\]]+)\]\(.*\)$/, "$1").replace(/\*/g, "") })) }));
const why = (r: Got<unknown>) => (r.ok ? "ok" : r.why);
const at = (text: string, words: string): Range => { const start = text.indexOf(words); assert.ok(start >= 0, words); return { start, end: start + words.length }; };
const cut = (text: string, r: Range) => text.slice(r.start, r.end);
const EN = { code: "en", name: "English" }, NL = { code: "nl", name: "Dutch" };

/** The same chat id on two paired desktops, both at admin. */
function demo() {
  const clock = manualClock(), specs = demoDesktops();
  for (const s of specs) if (s.id === IDS.studio || s.id === IDS.laptop) s.chats.push(...asideChats(clock.now() / 1000));
  const world = createMockWorld(specs, { clock, latencyMs: 0 });
  for (const n of ["studio", "laptop"] as const) { world.pairNow(IDS[n], DEMO_PAIRING[n].grant); world.desktop(IDS[n]).setLevel("admin"); }
  const studio = new MockAside(world.desktop(IDS.studio)), laptop = new MockAside(world.desktop(IDS.laptop));
  laptop.on.experimental = true;
  /** Holds each write until it is let go. */
  const gate: { hold: Promise<void> | null } = { hold: null };
  const aside = createChatAside({ blocksOf, link: { async request(r) { if (r.method === "POST" && gate.hold) await gate.hold; return world.link.request(r); } } });
  const here = { nodeId: IDS.studio as string, chatId: ASIDE.chat as string }, seen: Gate = { ask: "yes", project: "/shop" }, answer = { said: { turn: ASIDE.good as string, from: 0, to: 1 }, text: PASSAGE };
  const ready = async (to = here) => { const r = await aside.check(to, seen, answer); assert.ok(r.ok, why(r)); return r.value; };
  const propose = async ({ words = "off by one cent", ...more }: Partial<Draft> & { words?: string } = {}, to = here) => {
    const r = await ready(to), part = more.part ?? 0, p = aside.propose(r, { action: "explain", part, range: at(r.parts[part]!.text, words), around: true, language: EN, ...more });
    assert.ok(p.ok, why(p)); return p.value;
  };
  const posts = () => world.traffic.filter((r) => r.method !== "GET");
  return { world, studio, laptop, aside, here, seen, answer, ready, propose, posts, gate };
}

test("a passage is exact to the letter, whatever the script, and never half of one", () => {
  const parts = partsOf(blocksOf(PASSAGE)), [first, family, dense, code] = parts.map((p) => p.text) as [string, string, string, string];
  assert.equal(parts.length, 4); assert.equal(parts[3]!.kind, "code"); assert.ok(first.endsWith("See the rule."), "a link is its words");
  assert.ok(!parts.some((p) => p.text.includes("secret-address")));
  const emoji = at(family, "👩‍👩‍👧");
  assert.ok(isExact(family, emoji)); assert.ok(!isExact(family, { start: 0, end: 2 }), "half a family"); assert.ok(!isExact(family, { ...emoji, end: emoji.end + 1 }), "a space at the end");
  assert.deepEqual(wordsOf("日本 a").map((w) => cut("日本 a", w)), ["日", "本", "a"]); assert.ok(dense.startsWith("日本語"));
  const e = "café au lait", r = at(e, "café"), less = move(e, r, "end", "letter", -1);
  assert.equal(cut(e, less), "caf"); assert.deepEqual(move(e, less, "end", "letter", 1), r);
  assert.equal(move(e, r, "start", "word", -1), r, "no further"); assert.equal(cut(e, move(e, r, "end", "word", 1)), "café au");
  for (const x of [NaN, -1, 0.5, 99]) assert.ok(!isExact(e, { start: x, end: 5 }));
  assert.deepEqual(wholeOf(code), { start: 0, end: code.length });
  const long = partsOf([{ t: "p", text: "👍🏽 word ".repeat(700) }]);
  assert.ok(long.length > 1 && long.every((p) => lengthOf(p.text) <= MOST && !/\p{Cs}/u.test(p.text)));
  assert.equal(unseenIn("a‮b​c"), 2);
  const far = `${"x ".repeat(900)}HERE${" y".repeat(90)}`, near = aroundOf(far, at(far, "HERE"), "translate");
  assert.ok(near.includes("HERE") && lengthOf(near) <= MOST_AROUND);
  assert.equal(aroundOf("alone", { start: 0, end: 5 }, "explain"), "");
});

test("only words of a turn that is on record as finished well, and that contradicts itself nowhere", () => {
  const turn = { id: "t", status: "done" }, text = "Round once.", e = (type: string, more: object = {}, seq = 1): EventLike => ({ type, seq, turn_id: "t", ...more });
  const said = e("text", { text }, 4), good = e("result", { result: text, is_error: false }, 5);
  assert.deepEqual(saidIn(turn, [said, good], text), { turn: "t", from: 4, to: 5 });
  assert.ok(saidIn({ ...turn, outcome: null }, [said, good], text));
  // "done" beside a reason for failing, in any shape (#110).
  for (const outcome of [{ code: "crashed" }, { code: "delivered" }, { code: 7 }, {}, [], "crashed", "", 0, false, true]) assert.equal(saidIn({ ...turn, outcome }, [said, good], text), null, JSON.stringify(outcome));
  for (const status of ["running", "error", "queued", undefined, null]) assert.equal(saidIn({ ...turn, status }, [said, good], text), null, String(status));
  for (const is_error of [true, undefined, null, 0, "false"]) assert.equal(saidIn(turn, [said, e("result", { is_error }, 5)], text), null, String(is_error));
  const bad: EventLike[][] = [[], [said], [good], [said, good, e("error", {}, 6)], [said, good, e("stopped", {}, 6)], [said, good, e("result", { is_error: true }, 6)], [said, { ...good, turn_id: "u" }], [said, { ...good, seq: undefined }],
    [said, good, e("retry", { error: "Round  once." }, 6)], [said, good, e("log", { error: true, text }, 6)], [e("steer", { text }), good], [e("tool", { text }), good]];
  for (const events of bad) assert.equal(saidIn(turn, events, text), null, JSON.stringify(events));
  for (const words of ["API Error: 500", "You've hit your weekly limit", "❌ no", "Error: x", " "]) assert.equal(saidIn(turn, [e("text", { text: words }), good], words), null, words);
});

test("looking and choosing send nothing, one yes sends exactly what was shown, once", async () => {
  const d = demo(), p = await d.propose();
  assert.equal(d.posts().length, 0); assert.equal(d.world.traffic.length, 4);
  assert.ok(Object.isFrozen(p)); assert.ok(!p.around.includes("Família"), "nothing past the part");
  const taps = await Promise.all([d.aside.confirm(p), d.aside.confirm(p), d.aside.confirm(p)]);
  assert.deepEqual(taps.map(why), ["ok", "late", "late"]);
  assert.deepEqual(d.posts().map(({ nodeId, method, path, body }) => ({ nodeId, method, path, body })), [{ nodeId: IDS.studio, method: "POST", path: "/node/api/chat/explain", body: { session_id: ASIDE.chat, text: p.text, context: p.around } }]);
  assert.equal(why(await d.aside.confirm(p)), "late"); assert.equal(d.posts().length, 1);
  const t = await d.propose({ part: 1, words: "👩‍👩‍👧 Família", action: "translate", language: NL, around: false });
  // "Família:" is the word; the letters before the colon are picked by letter.
  const r = await d.aside.confirm(t);
  assert.ok(r.ok && r.value.from === "English"); assert.deepEqual(d.posts()[1]!.body, { session_id: ASIDE.chat, text: "👩‍👩‍👧 Família", context: "", target: "nl" });
});

test("a proposal goes to its own desktop, and to no other that answers there", async () => {
  const d = demo(), p = await d.propose({}, { nodeId: IDS.laptop, chatId: ASIDE.chat });
  assert.equal(why(await d.aside.confirm(p)), "ok"); assert.deepEqual([d.studio.asked.length, d.laptop.asked.length], [0, 1]);
  const q = await d.propose(); d.aside.forget(IDS.laptop); assert.equal(why(await d.aside.confirm(q)), "ok", "another desktop's end isn't this one's");
  const s = await d.propose(); d.world.impostors.add(IDS.studio); assert.equal(why(await d.aside.confirm(s)), "wrong_machine");
  assert.equal(d.posts().length, 2); assert.equal(why(await d.aside.confirm({ ...s })), "late", "a copy is no proposal");
});

test("what changed between the review and the yes stops it, before anything is sent", async () => {
  type D = ReturnType<typeof demo>;
  const row = (x: Record<string, unknown>) => (d: D) => { d.studio.rows.set(ASIDE.chat, x); }, turn = (x: Record<string, unknown>) => (d: D) => { d.studio.turns.set(ASIDE.good, x); };
  const cases: [Why, (d: D) => void][] = [
    ["experimental", (d) => { d.studio.on.experimental = false; }], ["off", (d) => { d.studio.on.explain = false; }],
    ["level", (d) => d.world.desktop(IDS.studio).setLevel("work")], ["removed", (d) => d.world.desktop(IDS.studio).removeDevice()], ["offline", (d) => { d.world.down.add("lan"); d.world.down.add("tailscale"); }],
    ["changed", turn({ outcome: { code: "crashed" } })], ["changed", turn({ outcome: "" })], ["changed", turn({ status: "running" })], ["changed", turn({ sum: { ended: Number.MAX_SAFE_INTEGER } })],
    ["changed", row({ project: "/other" })], ["changed", row({ cwd: "/elsewhere" })], ["origin", row({ team: "t1" })], ["other_machine", row({ node: '{"id":"n"}' })],
    ["late", (d) => d.aside.pause()], ["late", (d) => d.aside.forget(IDS.studio)], ["late", (d) => d.aside.forget(null)],
  ];
  for (const [i, [want, change]] of cases.entries()) { const d = demo(), p = await d.propose(); change(d); assert.equal(why(await d.aside.confirm(p)), want, `case ${i}`); assert.equal(d.posts().length, 0, `case ${i}`); }
  const d = demo();
  assert.equal(why(await d.aside.check(d.here, d.seen, { ...d.answer, text: `${PASSAGE} more` })), "changed");
  for (const [turnId, from] of [[ASIDE.mixed, 2], [ASIDE.failed, 4], [ASIDE.stopped, 6]] as const) {
    const text = String((asideChats(0)[0]!.events[from] as { text?: string }).text);
    assert.equal(why(await d.aside.check(d.here, d.seen, { said: { turn: turnId, from, to: from + 1 }, text })), "changed", text);
  }
  assert.equal(why(await d.aside.check(d.here, { ...d.seen, ask: "level" }, d.answer)), "level");
  // A Butler's card joins the turn after later ones: another end than was shown, and fine once it is.
  d.world.desktop(IDS.studio)["chats"].get(ASIDE.chat)!.events.push({ type: "butler_activity", seq: 10, turn_id: ASIDE.good, at: 9e9 } as never);
  assert.equal(why(await d.aside.check(d.here, d.seen, d.answer)), "changed");
  assert.equal(why(await d.aside.check(d.here, d.seen, { ...d.answer, said: { ...d.answer.said, to: 10 } })), "ok");
});

test("odd picks never become a proposal", async () => {
  const d = demo(), r = await d.ready(), base: Draft = { action: "translate", part: 0, range: at(r.parts[0]!.text, "basket"), around: true, language: NL }, of = (more: Partial<Draft>) => why(d.aside.propose(r, { ...base, ...more }));
  assert.deepEqual([of({}), of({ language: null }), of({ language: { code: "nl; x", name: "" } }), of({ part: 9 }), of({ range: { start: 3, end: 3 } }), of({ range: { start: 0, end: 4 } })], ["ok", "language", "language", "empty", "empty", "empty"]);
  d.studio.on.translate = false; assert.equal(why(d.aside.propose(await d.ready(), base)), "off");
});

test("a late, lost or odd reply shows nothing of itself and is never asked for again", async () => {
  const d = demo(), p = await d.propose(), other = await d.propose({ words: "basket" });
  let go = () => {}, ended = 0; d.gate.hold = new Promise((ok) => { go = ok; });
  const stop = d.aside.onEnd(() => { ended++; }), first = d.aside.confirm(p);
  assert.equal(why(await d.aside.confirm(other)), "busy"); d.aside.pause(); go(); d.gate.hold = null;
  assert.equal(why(await first), "late"); assert.equal(ended, 1); stop(); d.aside.pause(); assert.equal(ended, 1);
  for (const what of ["reply", "request"] as const) { const x = demo(), q = await x.propose(); x.world.lose(what); assert.equal(why(await x.aside.confirm(q)), "uncertain"); assert.equal(x.posts().length, 1); }
  const RAW = "INVENTED-RAW", answers: [Why, number, unknown][] = [["failed", 502, { error: "Couldn't explain that just now." }], ["uncertain", 502, { error: RAW }], ["uncertain", 504, null], ["shut", 403, { error: RAW }],
    ["not_taken", 400, { error: RAW }], ["unreadable", 200, { text: 7 }], ["unreadable", 200, { text: " ‮" }], ["unreadable", 200, [RAW]]];
  for (const [want, status, body] of answers) { const x = demo(), q = await x.propose(); x.studio.answer = { status, body }; const got = await x.aside.confirm(q); assert.equal(why(got), want); assert.ok(!JSON.stringify(got).includes(RAW)); assert.equal(x.posts().length, 1); }
  const x = demo(), q = await x.propose(); x.studio.answer = { status: 200, body: { text: `a‮\u0007${"b".repeat(20_000)}` } };
  const got = await x.aside.confirm(q); assert.ok(got.ok && got.value.cut && got.value.text.startsWith("ab") && got.value.text.length === 12_000);
});

test("only an own, open chat with full access is offered, and a missing field isn't a null", () => {
  const ask = (chat: object, more: object = {}) => gateOf({ online: true, access: "drive", level: "admin", chat: { project: "/shop", ...chat }, ...more })?.ask ?? null;
  for (const origin of ["dashboard", "miniapp", "telegram", "node:ab12"]) assert.equal(ask({ origin }), "yes", origin);
  assert.deepEqual([ask({ origin: null }), ask({ origin: null, device: null, team: null }), ask({ origin: "bridge", device: null }), ask({ origin: "bridge", device: null, team: null })], ["origin", "yes", "origin", "yes"]);
  for (const chat of [{}, { origin: "newer" }, { origin: "dashboard", device: "x" }, { origin: "dashboard", team: "x" }]) assert.equal(ask(chat), "origin", JSON.stringify(chat));
  for (const chat of [{ origin: "mirror:x" }, { origin: "dashboard", mirror: true }, { origin: "dashboard", node: "odd" }]) assert.equal(ask(chat), "other_machine", JSON.stringify(chat));
  const own = { origin: "dashboard" };
  assert.deepEqual([ask(own, { level: "work" }), ask(own, { online: false }), ask(own, { level: null }), ask(own, { access: "received" }), ask(own, { access: "none" }), ask(own, { access: "unknown" }), ask(own, { access: "mirror" })], ["level", "offline", null, null, null, null, "other_machine"]);
});

test("the page says who is asked, what it may cost and what stays, and the code keeps and logs nothing", () => {
  assert.match(costOf("Studio"), /Studio.*default Claude login.*cost money/); assert.match(keptOf("Studio"), /Studio keeps a copy/);
  assert.match(sayWhy("uncertain", "Studio").text, /isn't known/); assert.equal(sayWhy("uncertain", "Studio").again, false);
  for (const dir of ["../../shared/chatAside/", "../../mobile/src/chatAside/"]) for (const f of readdirSync(new URL(dir, import.meta.url))) {
    const code = readFileSync(new URL(dir + f, import.meta.url), "utf8");
    assert.doesNotMatch(code, /console\.|\bfetch\(|AsyncStorage|setItem|Clipboard|Linking|from "[^"]*contract\//, f);
  }
});
