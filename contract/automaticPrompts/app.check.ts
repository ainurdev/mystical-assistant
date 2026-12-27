/**
 * The same prompts in the app itself: its own screens on React Native's renderer in plain Node (contract/navigation/app.ts says
 * what is pretend), over the chats that the desktop's code at cc07d702 wrote. Everything is invented.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import type { StoredEvent, Turn } from "../../shared/node/index.ts";
import { chatOf } from "../butlerActivity/mock.ts";
import { IDS } from "../mock/index.ts";
import { createMystical } from "../../shared/node/index.ts";
import { createSessions } from "../../shared/sessions/index.ts";
import { createAppHarness, twinWorld } from "../navigation/app.ts";
import type { Snapshot } from "../../shared/sessions/index.ts";

const real = JSON.parse(readFileSync(new URL("../butlerActivity/real.json", import.meta.url), "utf8")) as { ids: Record<string, string>; answers: { name: string; body: { turns: Turn[]; events: StoredEvent[] } }[] };
const HIDDEN = /the user reads its board|chat_plan|LOCK-WORD|another machine than the Butler|in your own worktree|shop-paint|Treat task output|transcript and continue|butler:quiet|MOVED-BRIEF|OLD-REPORT/;
const wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });

const later = JSON.parse(readFileSync(new URL("visible.json", import.meta.url), "utf8")) as typeof real;
/** `said`: whose chats, and whose answers to a search. The desktop at 425b5740 looks only through what a person may read. */
async function setup(t: TestContext, said = real) {
  const base = twinWorld(), link = { ...base.link, async request(r: Parameters<typeof base.link.request>[0]) {
    const [, one, q] = /\/chats?-search\?(?:session=(\w+)&)?q=([^&]*)/.exec(r.path) ?? [], got = said === later && r.nodeId === IDS.studio && q !== undefined
      && said.answers.find((a) => a.name === `${one ? `find in ${Object.keys(said.ids).findLast((k) => said.ids[k] === one)}` : "search"}: ${decodeURIComponent(q)}`.replace("find in harbour", "find in butler"));
    const back = await base.link.request(r);
    return got && back.status === 200 ? { status: 200, body: structuredClone(got.body) } : back;
  } }, world = said === later ? { ...base, link, desktop: base.desktop.bind(base), pairing: base.pairing, traffic: base.traffic } as typeof base : base, chats = world.desktop(IDS.studio)["chats"];
  const put = (key: string, name: string, title: string, ago: number, more: object) => {
    const { turns, events } = structuredClone(said.answers.find((a) => a.name === `harbour: ${name}`)!.body), c = chatOf(said.ids[key]!, title, [], ago);
    // The fixture's times are all the same.
    turns.forEach((x, i) => { x.started = c.chat.updated + i * 60; if (x.status === "running") x.status = "done"; });
    c.turns.push(...turns); c.events.push(...events); Object.assign(c.chat, more); chats.set(c.chat.id, c);
  };
  put("harbour", "the Butler", "Butler of the harbour", 900, { butler: true });
  ["here", "far", "tree", "bare"].forEach((k, i) => put(k, k, `Quay ${k}`, 800 - 60 * i, { origin: "butler", ...(said === later && k === "tree" ? { archived: true } : {}), butler_of: { butler: said.ids["harbour"], seq: i + 1, title: "Butler of the harbour" } }));
  const x = createAppHarness(world); t.after(() => x.end());
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.settle();
  const out = () => [...x.texts(), ...x.said, ...x.nodes().flatMap((n) => ["accessibilityLabel", "accessibilityHint", "accessibilityValue"].map((k) => n.props[k]))].filter(Boolean).map((s) => (typeof s === "string" ? s : JSON.stringify(s)));
  // Where nothing is found, the app says so with the words that were typed.
  const clean = (when: string) => assert.deepEqual(out().filter((s) => HIDDEN.test(s) && !/^(Nothing matches|Studio found no) "/.test(s)), [], when);
  const across = async (words: string) => { const n = x.nodes().findLast((k) => typeof k.props["onChangeText"] === "function")!; (n.props["onChangeText"] as (s: string) => void)(words); await wait(700); await x.settle(); };
  return { ...x, clean, across, all: () => x.texts().join("") };
}

test("a task's chat: a shut card, then the brief as Markdown and as written, and nothing of the orders in either", async (t) => {
  const x = await setup(t);
  await x.tap(/^Quay here/); await x.until(() => x.has(/^Task from the Butler: Quay here/), "the card");
  assert.doesNotMatch(x.all(), /KEEPER/); assert.ok(x.sees("Paint the quay")); x.clean("shut");
  const links = () => x.nodes().filter((n) => n.props["accessibilityRole"] === "link").length, from = x.world.traffic.length;
  await x.tap(/^Task from the Butler: Quay here/);
  assert.ok(x.nodes().some((n) => n.props["accessibilityRole"] === "header" && x.words(n) === "Paint the quay"));
  for (const s of ["Use two coats, says KEEPER.", "paint --coats 2", "VISIBLE-EDGE."]) assert.ok(x.all().includes(s), s);
  assert.equal(links(), 0); x.clean("open");
  await x.tap("Original"); assert.match(x.all(), /## Paint the \*quay\*[^]*Use \*\*two\*\* coats, says `KEEPER`/); x.clean("as written");
  await x.tap(/^Task from the Butler: Quay here/);
  assert.ok(x.sees("Mind the FOLLOW-WORDS.")); await x.tap(/^From the Butler/); assert.ok(x.sees("slowly"));
  assert.equal(x.world.traffic.slice(from).filter((r) => r.method === "POST" && !/session\/settings$/.test(r.path)).length, 0);
  // Away and back it is read anew.
  await x.appState("background"); await x.appState("active"); await x.until(() => x.has(/^Task from the Butler/), "it again"); x.clean("again");
  x.world.desktop(IDS.studio).removeDevice(); await x.appState("background"); await x.appState("active");
  await x.until(() => !/KEEPER|FOLLOW-WORDS|VISIBLE-EDGE|slowly/.test(x.all()), "all of it to go"); x.clean("without access");
});

test("a person's own words stay as they wrote them, those that quote the orders too, and a resume is one line", async (t) => {
  const x = await setup(t);
  await x.tap(/^Quay bare/); await x.until(() => x.sees(/OWN-WORDS/), "the chat");
  assert.ok(x.sees(/^My own words quote it: --- \[mystical\] A Butler chat/)); assert.doesNotMatch(x.all(), /⏮|transcript and continue/);
  assert.ok(x.sees("Resumed: The work went on after a restart"));
});

test("a search over all chats: hidden words find nothing, the brief's find the task, and its message has only the brief", async (t) => {
  const x = await setup(t), hits = () => ["here", "far", "tree", "bare"].filter((k) => x.has(new RegExp(`^Quay ${k}.*says: `)));
  await x.across("LOCK-WORD"); assert.deepEqual(hits(), []); x.clean("only in the orders");
  await x.across("nobody reviews unfinished work"); assert.deepEqual(hits(), ["bare"]); x.clean("in one's own words");
  const from = x.world.traffic.length;
  await x.across("VISIBLE-EDGE"); assert.deepEqual(hits(), ["here", "far", "tree"]); x.clean("at the edge");
  assert.ok(!x.world.traffic.slice(from).some((r) => /sessions\/./.test(r.path)), "no chat is read for its hit");
  await x.tap(/^Quay far.*says: /); await x.until(() => x.has("Show it in the chat"), "its message");
  assert.ok(x.sees("Mystical sent") && !x.sees("You asked")); assert.match(x.all(), /VISIBLE-EDGE/); x.clean("its message");
  await x.tap("Show it in the chat"); await x.until(() => x.has(/^Task from the Butler: Quay far/), "its card"); await x.settle();
  assert.ok(!x.sees(/no row for that message|isn't as it was/)); x.clean("in the chat");
});

test("found in the Butler's own chat: a check-in is never what somebody asked", async (t) => {
  const x = await setup(t);
  await x.tap(/^Butler of the harbour/); await x.until(() => x.has(/^Resumed: #1/), "its card"); x.clean("the chat");
  await x.tap(/Change how it runs/); await x.until(() => x.has(/Find/), "its first page"); await x.tap(/Find/); await x.settle();
  for (const words of ["Treat task output", "of yours moved"]) { await x.across(words); assert.ok(!x.has(/^(You asked|Found|Mystical sent): /), words); x.clean(words); }
});

/** A chat longer than what a phone reads at first: its oldest prompts are known by their sender alone. */
function long(world: ReturnType<typeof twinWorld>) {
  const of = (name: string) => structuredClone(real.answers.find((a) => a.name === `harbour: ${name}`)!.body.turns), chats = world.desktop(IDS.studio)["chats"];
  const old = [of("here")[0]!, of("the Butler")[0]!, of("bare")[1]!, of("bare").at(-1)!, { ...of("here")[0]!, sent_by: "mystical:device", prompt: "The device run you sent finished on `Mac`. PRIVATE-REPORT" }];
  const c = chatOf("f".repeat(32), "Long pier", [...old, ...Array.from({ length: 30 }, (_, i) => ({ prompt: `Plank ${i}` }))].map((t) => ({ prompt: t.prompt, events: [{ type: "text", text: "Yes." }] })), 9000);
  old.forEach((t, i) => Object.assign(c.turns[i]!, { sent_by: t.sent_by, sent_why: t.sent_why }));
  Object.assign(c.chat, { origin: "butler", butler_of: { butler: real.ids["harbour"], seq: 9, title: "Butler of the harbour" } });
  chats.set(c.chat.id, c);
  return c;
}

test("a snapshot has no word of a prompt that isn't shown, read or not, and none of its senders after the access is gone", async () => {
  const world = twinWorld(), c = long(world), had = new Map<string, string>(), still = { now: () => Date.now(), sleep: () => new Promise<void>(() => {}) };
  const storage = { getItem: async (k: string) => had.get(k) ?? null, setItem: async (k: string, v: string) => void had.set(k, v), removeItem: async (k: string) => void had.delete(k), getAllKeys: async () => [...had.keys()] };
  const sessions = createSessions({ app: createMystical({ link: world.link, pairing: world.pairing }), storage, clock: still }), s = await sessions.session(IDS.studio, c.chat.id);
  await s.open();
  const look = () => JSON.stringify({ ...s.getSnapshot(), runs: null }), PRIVATE = /the user reads its board|LOCK-WORD|Treat task output|transcript and continue|PRIVATE-REPORT/;
  assert.equal(s.getSnapshot().older, "more");
  assert.deepEqual(s.getSnapshot().senders.slice(0, 5).map((x) => x.by), ["mystical:butler", "mystical:butler-follow", "dashboard", "mystical:resume", "mystical:device"]);
  assert.ok(s.getSnapshot().senders.every((x) => Object.keys(x).join() === "turn,by"));
  assert.doesNotMatch(look(), PRIVATE); assert.doesNotMatch(look(), /KEEPER/);
  while (s.getSnapshot().older === "more") await s.loadOlder();
  // All read: only the person's own paste has those words, and the brief stands in its row.
  assert.deepEqual(s.getSnapshot().senders, []);
  const rest = JSON.stringify({ ...s.getSnapshot(), runs: null, rows: s.getSnapshot().rows.filter((r) => !(r.k === "prompt" && r.person)) });
  assert.doesNotMatch(rest, PRIVATE); assert.match(rest, /KEEPER/);
  world.desktop(IDS.studio).removeDevice(); await s.open();
  assert.deepEqual([s.getSnapshot().senders, s.getSnapshot().rows], [[], []]); assert.doesNotMatch(look(), /KEEPER|LOCK-WORD|PRIVATE-REPORT/);
  await sessions.suspend();
});

test("Find in a long chat: turns that aren't read are judged by their sender, and all that was found goes with the access", async (t) => {
  const world = twinWorld(); long(world);
  const x = createAppHarness(world); t.after(() => x.end());
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.settle();
  await x.tap(/^Long pier/); await x.until(() => x.sees("Plank 29"), "the chat");
  await x.tap(/Change how it runs/); await x.until(() => x.has(/Find/), "its first page"); await x.tap(/Find/); await x.settle();
  const type = async (words: string) => { const n = x.nodes().findLast((k) => k.props["accessibilityLabel"] === "Words to find in this chat")!; (n.props["onChangeText"] as (s: string) => void)(words); await wait(700); await x.settle(); };
  const hits = () => x.nodes().map((n) => n.props["accessibilityLabel"]).filter((l): l is string => typeof l === "string" && /^(You asked|Found|Mystical sent): /.test(l));
  for (const words of ["of yours moved", "Treat task output", "transcript and continue"]) { await type(words); assert.deepEqual(hits(), [], words); }
  await type("PRIVATE-REPORT"); assert.ok(hits().every((h) => !h.includes("PRIVATE-REPORT")));
  await type("nobody reviews unfinished work"); assert.equal(hits().length, 1); assert.match(hits()[0]!, /^You asked: /);
  await type("VISIBLE-EDGE"); assert.equal(hits().length, 1); assert.match(hits()[0]!, /^Mystical sent: .*VISIBLE-EDGE\.…$/);
  world.desktop(IDS.studio).removeDevice(); await x.appState("background"); await x.appState("active");
  await x.until(() => !hits().length, "what was found to go"); assert.doesNotMatch(x.texts().join(""), /VISIBLE-EDGE|KEEPER/);
});

test("a desktop that says whose words they are: chats that aren't open are searched by what a person may read, and no chat is read for it", async (t) => {
  const x = await setup(t, later), rows = () => x.nodes().map((n) => n.props["accessibilityLabel"]).filter((l): l is string => typeof l === "string" && /says: /.test(l)), from = x.world.traffic.length;
  for (const [words, chat] of [["AFTER-QUOTE", "here"], ["STEER-WORDS", "here"], ["PASTE-WORDS", "tree"], ["PAIRED-WORDS", "bare"]] as const) {
    await x.across(words); assert.equal(rows().length, 1, words); assert.match(rows()[0]!, new RegExp(`^Quay ${chat}.*says: .*${words}`));
  }
  for (const words of ["LOCK-WORD", "of yours moved", "Treat task output as evidence", "PRIVATE-REPORT"]) { await x.across(words); assert.deepEqual(rows(), [], words); x.clean(words); }
  assert.ok(!x.world.traffic.slice(from).some((r) => /sessions\/./.test(r.path)));
  // A task from before senders were kept.
  await x.across("KEEPER"); await x.tap(/^Quay far.*says: /); await x.until(() => x.has("Show it in the chat"), "its message");
  assert.ok(x.sees("Mystical sent") && !x.sees("You asked")); x.clean("an old task's message");
  await x.tap("Show it in the chat"); await x.until(() => x.has(/^Task from the Butler: Quay far/), "its card"); await x.settle(); x.clean("in the old task's chat");
  assert.ok(!x.sees(/no row for that message|isn't as it was/)); assert.doesNotMatch(x.all(), /PRIVATE-REPORT/);
});

test("Find with such a desktop: whose it is, only as far as that is known", async (t) => {
  const x = await setup(t, later), hits = () => x.nodes().map((n) => n.props["accessibilityLabel"]).filter((l): l is string => typeof l === "string" && /^(You asked|You added|Asked|Added|Found|Mystical sent): /.test(l));
  await x.tap(/^Quay bare/); await x.until(() => x.sees(/PAIRED-WORDS/), "the chat");
  await x.tap(/Change how it runs/); await x.until(() => x.has(/Find/), "its first page"); await x.tap(/Find/); await x.settle();
  await x.across("PAIRED-WORDS"); assert.equal(hits().length, 1); assert.match(hits()[0]!, /^Asked: .*PAIRED-WORDS/);
  await x.tap(/^Asked: /); await x.until(() => x.has("Back to the results"), "the message"); await x.until(() => x.sees("Asked"), "whose it is"); assert.ok(!x.sees("You asked")); await x.tap("Back to the results");
  await x.across("OWN-WORDS"); assert.match(hits()[0]!, /^You asked: /);
  await x.across("CHECK-WORDS"); assert.match(hits()[0]!, /^Mystical sent: /);
  // This chat has a person's own paste of the orders, so only what was found is looked at.
  for (const words of ["LOCK-WORD", "of yours moved", "transcript and continue"]) { await x.across(words); assert.deepEqual(hits(), [], words); }
  await x.across("CHECK-WORDS"); assert.equal(hits().length, 1);
  x.world.desktop(IDS.studio).removeDevice(); await x.appState("background"); await x.appState("active");
  await x.until(() => !hits().length, "what was found to go"); assert.doesNotMatch(x.texts().join(""), /CHECK-WORDS|PAIRED-WORDS/);
});

/** One chat as 425b5740 serializes it: its row, its page with the desktop's own fields, and both searches. `other`: the same id on Laptop, with other words. */
function copyWorld(key: string, other: boolean | string = false, from = later) {
  const base = twinWorld(), id = from.ids[key]!, page = from.answers.find((a) => a.name === `harbour: ${key}`)!.body as unknown as { session: object; turns: Turn[]; events: StoredEvent[]; next_cursor: number };
  const row = (from.answers.find((a) => a.name === "harbour: the chats")!.body as unknown as { sessions: { id: string }[] }).sessions.find((r) => r.id === id)!, title = `Copy ${key}`;
  const c = chatOf(id, title, [], 60); c.turns.push(...structuredClone(page.turns)); c.events.push(...structuredClone(page.events));
  Object.assign(c.chat, row, { title: key === "nameless" ? (row as unknown as { title: string }).title : title, project: c.chat.project, updated: c.chat.updated, asked: null });
  base.desktop(IDS.studio)["chats"].set(id, c);
  if (other) { const o = chatOf(id, "Another quay", [{ prompt: typeof other === "string" ? other : "Paint it KEEPER-green.", events: [{ type: "text", text: "Yes." }] }], 50); base.desktop(IDS.laptop)["chats"].set(id, o); }
  const link = { ...base.link, async request(r: Parameters<typeof base.link.request>[0]) {
    const back = await base.link.request(r), q = /\/chats?-search\?(session=\w+&)?q=([^&]*)/.exec(r.path);
    if (r.nodeId !== IDS.studio || back.status !== 200) return back;
    if (q) { const got = from.answers.find((a) => a.name === `${q[1] ? `find in ${key}` : "search"}: ${decodeURIComponent(q[2]!)}`)?.body as unknown as { hits: { session_id?: string }[] } | undefined; return got ? { status: 200, body: { ...structuredClone(got), hits: structuredClone(got.hits).filter((h) => !h.session_id || h.session_id === id) } } : back; }
    if (r.method !== "GET" || !new RegExp(`/sessions/${id}(\\?|$)`).test(r.path)) return back;
    const after = Number(/[?&]cursor=(\d+)/.exec(r.path)?.[1] ?? -1);
    return { status: 200, body: structuredClone({ ...page, session: { ...page.session, title: c.chat.title, project: c.chat.project, updated: c.chat.updated }, events: /[?&]before=/.test(r.path) ? page.events : page.events.filter((e) => e.seq > after) }) };
  } };
  return { id, world: { ...base, link, desktop: base.desktop.bind(base), pairing: base.pairing, traffic: base.traffic } as typeof base };
}

for (const [key, words, sees] of [["mirror", "VISIBLE-EDGE", /^Task from the Butler: Quay far/], ["twin", "VISIBLE-EDGE", /^Task from the Butler: Quay far/], ["relayed", "VISIBLE-EDGE", /VISIBLE-EDGE\.$/], ["continued", "VISIBLE-EDGE", /VISIBLE-EDGE\.$/], ["oldbutler", "OLDBUTLER-WORDS", /^Watch the OLDBUTLER-WORDS/], ["mirrorbutler", "OLDBUTLER-WORDS", /^Watch the OLDBUTLER-WORDS/], ["nameless", "NAMED-LATER", /^Is it in NAMED-LATER/]] as const)
  test(`425b5740, ${key}: opened by hand and from a hit, no word that Mystical wrote for the model is on the screen or read out`, async (t) => {
    const { world, id } = copyWorld(key), x = createAppHarness(world); t.after(() => x.end());
    const label = key === "nameless" ? new RegExp(`^Chat, name not shown \\(id …${id.slice(-6)}\\)`) : new RegExp(`^Copy ${key}`);
    const out = () => [...x.texts(), ...x.said, ...x.nodes().flatMap((n) => ["accessibilityLabel", "accessibilityHint"].map((k) => n.props[k]))].filter((s): s is string => typeof s === "string" && HIDDEN.test(s)), all = () => x.texts().join("\n");
    await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.settle();
    const type = async () => { const n = x.nodes().findLast((k) => typeof k.props["onChangeText"] === "function")!; (n.props["onChangeText"] as (s: string) => void)(words); await wait(700); await x.settle(); };
    await type(); const from = world.traffic.length; assert.deepEqual(out(), [], "found"); assert.ok(!world.traffic.some((r) => r.path.includes(`sessions/${id}`)), "not read for its hit");
    await x.tap(/says: /); await x.until(() => x.has("Show it in the chat"), "its message"); assert.deepEqual(out(), [], "its message");
    if (key === "relayed" || key === "continued") { assert.ok(x.sees("Asked") && !x.sees("You asked") && !x.sees("Mystical sent")); }
    await x.tap("Show it in the chat"); await x.until(() => x.has(sees) || x.sees(sees), "its row"); await x.settle(); assert.deepEqual(out(), [], "in the chat"); assert.ok(!x.sees(/no row for that message|isn't as it was/));
    if (key === "mirror" || key === "twin") { await x.tap(/^Task from the Butler/); assert.match(all(), /VISIBLE-EDGE/); assert.deepEqual(out(), [], "open"); await x.tap("Original"); assert.deepEqual(out(), [], "as written"); }
    if (key === "relayed" || key === "continued") assert.match(all(), /not all of it is shown/);
    assert.equal(world.traffic.slice(from).filter((r) => r.method === "POST" && !/session\/settings$/.test(r.path)).length, 0);
    world.desktop(IDS.studio).removeDevice(); await x.appState("background"); await x.appState("active"); await x.until(() => !x.texts().some((s) => s.includes(words) && !/^(Nothing matches|Studio found no) "/.test(s)), "all of it to go"); assert.deepEqual(out(), [], "after the access");
    // Opened by hand, with no search before it.
    const y = copyWorld(key), z = createAppHarness(y.world); t.after(() => z.end());
    await z.draw(); await z.until(() => z.has("Recent"), "the sidebar"); await z.tap("Recent"); await z.settle(); await z.tap(label); await z.until(() => z.has(sees) || z.sees(sees), "its row"); assert.ok(y.world.traffic.some((r) => r.nodeId === IDS.studio && r.path.includes(`sessions/${id}`)), "that very chat");
    if (key === "nameless") assert.ok(![...z.texts(), ...z.said, ...z.nodes().flatMap((n) => ["accessibilityLabel", "accessibilityHint"].map((k) => n.props[k]))].some((s) => typeof s === "string" && /\[mystical\]|A task of yours moved/.test(s)), "its own title is nowhere, read out neither");
    assert.deepEqual([...z.texts()].filter((s) => HIDDEN.test(s)), []);
  });

test("425b5740: a snapshot of a copy keeps no raw word, neither does what is stored of it, and it goes with the access", async () => {
  for (const key of ["mirror", "twin", "relayed", "continued", "oldbutler", "mirrorbutler", "nameless"]) {
    const { world, id } = copyWorld(key), had = new Map<string, string>(), still = { now: () => Date.now(), sleep: () => new Promise<void>(() => {}) };
    const storage = { getItem: async (k: string) => had.get(k) ?? null, setItem: async (k: string, v: string) => void had.set(k, v), removeItem: async (k: string) => void had.delete(k), getAllKeys: async () => [...had.keys()] };
    const sessions = createSessions({ app: createMystical({ link: world.link, pairing: world.pairing }), storage, clock: still }), s = await sessions.session(IDS.studio, id);
    await s.open(); assert.ok(s.getSnapshot().rows.length, key);
    const look = () => JSON.stringify([{ ...s.getSnapshot(), runs: null }, [...had]]); assert.doesNotMatch(look(), HIDDEN, key);
    if (key.startsWith("mirror")) { assert.deepEqual(Object.keys(JSON.parse(s.getSnapshot().chat!.node!) as object), ["id"]); assert.notEqual(s.getSnapshot().access, "drive"); }
    world.desktop(IDS.studio).removeDevice(); await s.open(); assert.deepEqual([s.getSnapshot().rows, s.getSnapshot().senders], [[], []]); assert.doesNotMatch(look(), HIDDEN, key);
    await sessions.suspend();
  }
});

test("Find stays with one chat on one desktop: another chat, the same id on another desktop, a late answer, and access that ends", async (t) => {
  const x = createAppHarness(twinWorld()); t.after(() => x.end());
  const h = (x.React as unknown as { createElement(t: unknown, p?: object | null, ...k: unknown[]): unknown }).createElement, { FindInChat } = x.use<{ FindInChat: unknown }>("../../mobile/src/controls/index.ts");
  const { LookProvider } = x.use<{ LookProvider: unknown }>("../../mobile/src/sidebar/look.tsx"), { themeOf } = x.use<{ themeOf(id: string): object }>("../../shared/themes/index.ts");
  const asked: { node: string; chat: string; answer: (words: string) => void }[] = [], lists = () => ["a", "b"].map((id) => ({ id, origin: "dashboard", device: null, team: null }));
  const controls = { lists, app: { desktop: (node: string) => ({ controls: { searchChat: (c: { id: string }) => new Promise((ok) => { asked.push({ node, chat: c.id, answer: (words) => ok({ ok: true, value: [{ nodeId: node, chatId: c.id, project: "/p", title: "T", snippet: words, at: 1, kind: "prompt", message: { nodeId: node, chatId: c.id, project: "/p", turnId: "t", seq: null }, source: { origin: "person", region: "message" } }] }) }); }) } }) } };
  const now = (nodeId: string, id: string | null) => ({ nodeId, chatId: id ?? "a", title: "T", chat: id && { id, project: "/p", origin: "dashboard", device: null, team: null }, desktop: { rights: { level: "admin", readChats: true } }, rows: [], senders: [], link: "online", problem: null, access: id ? "drive" : "none" }) as unknown as Snapshot;
  const at = async (node: string, id: string | null) => { await x.show(h(LookProvider, { theme: themeOf("aqua") }, h(FindInChat, { controls, now: now(node, id), desktop: node }))); }, on = () => x.texts().join(" ");
  await at("n", "a"); await x.settle(); (x.nodes().findLast((k) => typeof k.props["onChangeText"] === "function")!.props["onChangeText"] as (s: string) => void)("quay");
  await wait(500); assert.equal(asked.length, 1); asked[0]!.answer("quay FIRST"); await x.settle(); assert.match(on(), /FIRST/);
  await at("n", "b"); assert.doesNotMatch(on(), /FIRST/, "another chat"); await wait(500); assert.equal(asked.length, 2);
  await at("m", "b"); await wait(500); asked[1]!.answer("quay LATE"); await x.settle(); assert.doesNotMatch(on(), /LATE/, "an answer for the chat before, whose id this one has too");
  asked[2]!.answer("quay THIRD"); await x.settle(); assert.match(on(), /THIRD/); assert.deepEqual(asked.map((a) => a.node + a.chat), ["na", "nb", "mb"]);
  await at("m", null); assert.doesNotMatch(on(), /THIRD/); await at("m", "b"); assert.doesNotMatch(on(), /THIRD/, "it is looked for anew");
  await wait(500); await at("m", null); asked.at(-1)!.answer("quay GONE"); await x.settle(); assert.doesNotMatch(on(), /GONE/);
});

test("the same chat id on two desktops: each hit opens its own desktop's message and chat, also with the other one stored and its answer late", async (t) => {
  const { world, id } = copyWorld("mirror", true), pass = world.link.request.bind(world.link); let gate: Promise<void> | null = null, held = 0;
  world.link.request = async (r) => { const back = await pass(r); if (gate && r.nodeId === IDS.studio && r.path.includes(`sessions/${id}`)) { held++; await gate; } return back; };
  const x = createAppHarness(world); t.after(() => x.end());
  const all = () => x.texts().join(""), reads = (from: number) => world.traffic.slice(from).filter((r) => r.path.includes(`sessions/${id}`) && /[?&]tail=1(&|$)/.test(r.path)).map((r) => r.nodeId); // as a found prompt is read
  const back = async () => { await x.tap(/^Back to the sidebar/); await x.settle(); };
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.settle();
  // The message, and the chat it is over: the sidebar behind them rightly lists Studio's hit too.
  const chat = () => { const n = x.field("transcript"); return n ? x.words(n) : ""; };
  const laptop = (when: string) => { for (const [part, said] of [["message", x.field("found-message") && x.words(x.field("found-message")!)], ["chat", chat()]] as const) if (said !== undefined) assert.ok(/Paint it KEEPER-green\./.test(said) && !/Quay far|VISIBLE-EDGE|coats/.test(said), `${when}, ${part}: ${said.slice(0, 140)}`); };
  // Studio's chat was read, and is asked for once more. That answer waits.
  await x.tap(/^Copy mirror/); await x.until(() => /Quay far/.test(all()), "Studio's chat"); await back();
  let go = () => {}; gate = new Promise((ok) => { go = ok; }); await x.tap(/^Copy mirror/); await x.until(() => held > 0, "Studio is asked"); await back();
  const n = x.nodes().findLast((k) => typeof k.props["onChangeText"] === "function")!; (n.props["onChangeText"] as (s: string) => void)("KEEPER"); await wait(700); await x.settle();
  const from = world.traffic.length; await x.tap(/^Another quay.*says: /); await x.until(() => x.has("Show it in the chat") && /green/.test(chat()), "Laptop's message over its chat");
  assert.ok(x.field("found-message")); laptop("its message"); assert.deepEqual([...new Set(reads(from))], [IDS.laptop], "read on Laptop only");
  go(); gate = null; await wait(50); await x.settle(); laptop("after Studio's late answer");
  await x.tap("Show it in the chat"); await x.until(() => !x.field("found-message"), "its place"); await wait(300); await x.settle(); laptop("in its chat"); assert.ok(x.sees(/^Another quay/));
  // And the other way round.
  await back(); const then = world.traffic.length; await x.tap(/^Copy mirror.*says: /); await x.until(() => x.has("Show it in the chat"), "Studio's message");
  assert.match(x.words(x.field("found-message")!), /two\*{0,2} coats/); assert.doesNotMatch(x.words(x.field("found-message")!) + chat(), /KEEPER-green/); assert.deepEqual([...new Set(reads(then))], [IDS.studio], "read on Studio only");
  assert.equal(x.writes().length, 0);
});

for (const desk of ["cc07d702", "56632e26"]) test(`${desk}: a copy of a Butler's chat, found but never opened: in the sidebar, in Find and in its message a check-in is neither drawn nor read out`, async (t) => {
  const from = JSON.parse(readFileSync(new URL(`copies-${desk}.json`, import.meta.url), "utf8")) as typeof real, BAD = /of yours moved|\[stopped\]|Hidden brief|Treat task output|butler:quiet/, ON = "Mine is SHARED-WORD on Laptop.";
  const { world, id } = copyWorld("oldtwin", ON, from), x = createAppHarness(world); t.after(() => x.end());
  const out = () => [...x.texts(), ...x.said, ...x.nodes().flatMap((n) => ["accessibilityLabel", "accessibilityHint", "accessibilityValue"].map((k) => n.props[k]))].filter(Boolean).map((v) => (typeof v === "string" ? v : JSON.stringify(v))).filter((v) => BAD.test(v)), all = () => x.texts().join("");
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.settle();
  const n = x.nodes().findLast((k) => typeof k.props["onChangeText"] === "function")!; (n.props["onChangeText"] as (s: string) => void)("SHARED-WORD"); await wait(700); await x.settle();
  assert.deepEqual(out(), [], "in the sidebar"); assert.ok(all().includes(ON), "the other desktop's, with the same id"); assert.ok(x.has(/^Copy oldtwin.*says: /)); assert.ok(!world.traffic.some((r) => r.path.includes(`sessions/${id}`)), "nothing is read for it");
  if (desk === "56632e26") assert.ok(all().includes("Where is my SHARED-WORD?"));
  await x.tap(/^Copy oldtwin.*says: /); await x.until(() => !!x.field("found-message") || x.sees(/isn't in the chat any more/), "its message"); await x.settle(); assert.deepEqual(out(), [], "its message");
  // Find, with the chat's row and nothing of its turns.
  const h = (x.React as unknown as { createElement(t: unknown, p?: object | null, ...k: unknown[]): unknown }).createElement, { FindInChat } = x.use<{ FindInChat: unknown }>("../../mobile/src/controls/index.ts");
  const { LookProvider } = x.use<{ LookProvider: unknown }>("../../mobile/src/sidebar/look.tsx"), { themeOf } = x.use<{ themeOf(id: string): object }>("../../shared/themes/index.ts");
  const row = (from.answers.find((a) => a.name === "harbour: the chats")!.body as unknown as { sessions: { id: string }[] }).sessions.find((r) => r.id === id)!, app = createMystical({ link: world.link, pairing: world.pairing });
  const now = { nodeId: IDS.studio, chatId: id, title: "T", chat: row, desktop: { rights: { level: "admin", readChats: true } }, rows: [], senders: [], link: "online", problem: null, access: "drive" } as unknown as Snapshot;
  world.desktop(IDS.studio).experimental = true;
  await x.show(h(LookProvider, { theme: themeOf("aqua") }, h(FindInChat, { controls: { lists: () => [row], app }, now, desktop: "Studio" }))); await x.settle();
  (x.nodes().findLast((k) => typeof k.props["onChangeText"] === "function")!.props["onChangeText"] as (s: string) => void)("SHARED-WORD"); await wait(500); await x.until(() => all().includes("Where is my SHARED-WORD?"), "a person's own words");
  assert.deepEqual(out(), [], "in Find");
});
