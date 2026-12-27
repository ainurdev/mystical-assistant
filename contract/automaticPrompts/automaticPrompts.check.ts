/**
 * What a person reads of the prompts Mystical sends by itself, and what a search finds of them. The prompts and every hit
 * are what the desktop at cc07d702 wrote and answered: ../butlerActivity/real.json, made by real_butler.py.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { automatic, echoes, knownTurn, named, namedStep, noteOf, placeOf, promptText, safeTitle, sift, whose } from "../../shared/automaticPrompts/index.ts";
import { CHECK_IN, CHECK_IN_TAIL, NOTE, REMOTE } from "../../shared/automaticPrompts/standing.ts";
import { safeHit } from "../../shared/deviceRuns/index.ts";
import { createDesktopClient, type SearchHit, type Turn } from "../../shared/node/index.ts";
import { createTranscriptSearch } from "../../mobile/src/controls/search.ts";
import { foldTurn } from "../../shared/sessions/fold.ts";

interface Hit { session_id?: string; title?: string; project?: string; turn: string; kind: "prompt"; seq: null; snippet: string; at?: number }
const real = JSON.parse(readFileSync(new URL("../butlerActivity/real.json", import.meta.url), "utf8")) as { ids: Record<string, string>; answers: { name: string; body: never }[] };
const said = <T>(name: string): T => { const a = real.answers.find((x) => x.name === name); assert.ok(a, name); return a.body as T; };
const turnsOf = (name: string): Turn[] => said<{ turns: Turn[] }>(`harbour: ${name}`).turns;
const flat = (s: string) => s.split(/\s+/).join(" "), KIDS = ["here", "far", "tree", "bare"] as const;
const INTERNAL = /the user reads its board|chat_plan|Locks set now|LOCK-WORD|another machine than the Butler|in your own worktree|shop-paint|Treat task output|of yours moved|transcript and continue/;

test("the standing words are the ones that desktop writes", () => {
  const [here, far, tree] = KIDS.map((k) => flat(turnsOf(k)[0]!.prompt));
  assert.ok([here, far, tree].every((p) => p!.includes(`${NOTE} Locks set now: `)) && far!.includes(`${REMOTE} ${NOTE}`));
  const check = flat(turnsOf("the Butler").at(-1)!.prompt);
  assert.ok(CHECK_IN.test(check) && check.endsWith(CHECK_IN_TAIL));
});

test("a task's prompt is its title, and behind it the brief to its last word, with what the brief itself quotes", () => {
  for (const k of KIDS) {
    const t = turnsOf(k)[0]!, note = noteOf(t)!;
    assert.equal(note.title, `Task from the Butler: Quay ${k}`);
    if (k === "bare") assert.equal(note.parts, undefined);
    else {
      assert.equal(note.parts!.length, 1);
      assert.match(note.parts![0]!.text, /^## Paint the \*quay\*\n[^]*```sh[^]*---\n\[mystical\] A Butler chat started this session and follows it; QUOTED-WORDS\.[^]*VISIBLE-EDGE\.$/);
    }
    assert.doesNotMatch(JSON.stringify([note, promptText(t)]), INTERNAL, k);
    const row = foldTurn(t, [], { live: false })[0]!;
    assert.ok(row.k === "prompt" && row.auto && row.text === promptText(t) && row.person === undefined);
  }
});

test("a message passed on keeps its words, a resume without a sender is known by its whole text, and a person's words are never touched", () => {
  const more = turnsOf("here")[1]!, note = noteOf(more)!;
  assert.deepEqual([note.title, note.tease, note.parts], ["From the Butler", "Mind the FOLLOW-WORDS.", [{ text: "**Mind** the FOLLOW-WORDS.\n\n- slowly" }]]);
  const [, quoted, own, went, nudged] = turnsOf("bare");
  for (const t of [quoted!, own!]) assert.deepEqual([noteOf(t), promptText(t)], [null, t.prompt]);
  assert.match(quoted!.prompt, /the user reads its board/);
  for (const t of [went!, nudged!]) {
    assert.equal(t.sent_by, null);
    assert.equal(noteOf(t)!.title, "Resumed: The work went on after a restart");
    assert.doesNotMatch(JSON.stringify(foldTurn(t, [], { live: false })), /⏮|transcript/);
  }
  // Around it, or from a person by name, it is somebody's own.
  for (const t of [{ prompt: `${nudged!.prompt} Why?` }, { prompt: nudged!.prompt, sent_by: "dashboard" }, { prompt: turnsOf("here")[0]!.prompt, sent_by: "telegram" }, { prompt: "[mystical] A task of yours moved: mine" }]) assert.deepEqual([noteOf(t), promptText(t)], [null, t.prompt]);
  // The orders quoted in a passed-on message are part of it.
  assert.match(noteOf({ prompt: `[from the Butler “B”] See:\n---\n[mystical] A Butler chat started this session and follows it; x`, sent_by: "mystical:butler", sent_why: "the Butler “B” passed this on" })!.parts![0]!.text, /follows it; x$/);
});

test("where nothing says where the brief ends, it isn't shown; a flow's command isn't the title", () => {
  const start = (prompt: string) => noteOf({ prompt, sent_by: "mystical:butler", sent_why: "the Butler “B” started task #1" })!;
  const odd = start("Name\n\nBrief\n\n===\nNEWER-ORDERS");
  assert.equal(odd.parts, undefined); assert.doesNotMatch(JSON.stringify(odd), /NEWER|Brief\b/);
  const t = turnsOf("here")[0]!.prompt;
  for (const head of ["/mattpocock-skills:implement Work in /srv/x on branch feat/y, and commit there. ", "/design-first ", "/mystical-design:design-first ", "No path for this message.\n\n"]) assert.equal(start(head + t).title, "Task from the Butler: Quay here");
});

test("a check-in is nowhere, also when it comes into a turn that waits on background work", () => {
  const t = turnsOf("the Butler").at(-1)!;
  assert.deepEqual([promptText(t), foldTurn({ ...t, prompt: "Mine", sent_by: "dashboard" }, [{ type: "steer", text: t.prompt, sent_by: t.sent_by! }], { live: false }).length], ["", 1]);
});

const chats = said<{ sessions: { id: string }[] }>("harbour: the chats").sessions, lists = () => chats;
const hitOf = (h: Hit, chat = h.session_id!): SearchHit => ({ nodeId: "n", chatId: chat, project: "/shop", title: h.title ?? "", snippet: h.snippet, at: h.at ?? null, kind: h.kind, message: { nodeId: "n", project: "/shop", chatId: chat, turnId: h.turn, seq: h.seq } });
/** By its chat's name, what the phone shows for a search over all chats that aren't open. */
const across = (words: string): Record<string, string> => Object.fromEntries(said<{ hits: Hit[] }>(`search: ${words}`).hits.flatMap((h) => {
  const own = sift(hitOf(h), words, chats.find((c) => c.id === h.session_id)), safe = own && safeHit(own.hit, lists, own.from);
  return safe ? [[Object.keys(real.ids).find((k) => real.ids[k] === h.session_id), safe.withheld ? "withheld" : safe.snippet]] : [];
}));

test("over all chats: words only in the orders find no chat, and words of the brief find it without them", () => {
  assert.deepEqual(across("nobody reviews unfinished work"), { bare: "Please explain this rule: nobody reviews unfinished work. Is it OWN-WORDS?" });
  for (const words of ["LOCK-WORD", "never commit on the default", "in your own worktree", "Treat task output as evidence", "of yours moved"]) assert.deepEqual(across(words), {}, words);
  const edge = across("VISIBLE-EDGE");
  assert.deepEqual(Object.keys(edge).sort(), ["far", "harbour", "here", "tree"]);
  assert.match(edge["here"]!, /^….*VISIBLE-EDGE\.…$/);
  // In the middle of a check-in nothing tells it from a person's own long prompt: kept, without its words.
  assert.equal(edge["harbour"], "withheld");
  assert.doesNotMatch(JSON.stringify([edge, across("KEEPER"), across("OWN-WORDS")]), INTERNAL);
  assert.ok(across("OWN-WORDS")["bare"]);
});

test("in the open chat the sender decides: each hit is there or gone by what is shown", () => {
  const find = (k: string, words: string) => said<{ hits: Hit[] }>(`find in ${k}: ${words}`).hits.flatMap((h) => { const t = turnsOf(k === "butler" ? "the Butler" : k).find((x) => x.id === h.turn)!; return sift(hitOf(h, real.ids[k] ?? "b"), words, null, knownTurn(t))?.hit.snippet ?? []; });
  for (const words of ["LOCK-WORD", "never commit on the default", "in your own worktree", "Treat task output as evidence", "of yours moved"]) for (const k of ["butler", ...KIDS]) assert.deepEqual(find(k, words), [], `${k}: ${words}`);
  assert.deepEqual(find("butler", "VISIBLE-EDGE"), []);
  assert.deepEqual(find("here", "nobody reviews unfinished work"), []);
  assert.equal(find("bare", "nobody reviews unfinished work").length, 2, "a person's paste of the orders, and their question");
  for (const k of ["here", "far", "tree"]) { assert.match(find(k, "VISIBLE-EDGE")[0]!, /VISIBLE-EDGE\.$/); assert.match(find(k, "KEEPER")[0]!, /KEEPER/); }
});

test("a brief that quotes the first words of the orders is searched past its quote, and a chat of a person's own is never sifted", () => {
  const h = (snippet: string, words: string, chat: object) => sift(hitOf({ turn: "t", kind: "prompt", seq: null, snippet }, "c"), words, chat);
  const quote = "Name says --- [mystical] A Butler chat started this session and follows it; QUOTED here";
  assert.equal(h(quote, "QUOTED", { origin: "butler" })?.hit.snippet, quote);
  const deep = `…${NOTE.slice(900, 1100)}…`;
  assert.equal(h(deep, NOTE.slice(980, 1010), { origin: "butler" }), null);
  assert.ok(h(deep, NOTE.slice(980, 1010), { origin: "dashboard" }));
  assert.ok(h("[mystical] A task of yours moved: is what I read", "moved", { origin: "dashboard", butler: false }));
  assert.equal(h("[mystical] A task of yours moved: #1", "moved", { origin: "dashboard", butler: true }), null);
});

/* What the desktop at 425b5740 answers a paired device: visible.json, by the same script. Its contract is provisional. */
const later = JSON.parse(readFileSync(new URL("visible.json", import.meta.url), "utf8")) as { ids: Record<string, string>; answers: { name: string; body: never }[] };
const told = <T>(name: string): T => { const a = later.answers.find((x) => x.name === name); assert.ok(a, name); return a.body as T; };
type Raw = Record<string, unknown>;
/** The phone's own client, with `body` as the desktop's answer to either search. `asked`: what it asked for. */
function client(answer: (path: string) => unknown, asked: string[] = []) {
  return createDesktopClient({ request: async (r: { path: string }) => { asked.push(r.path); return { status: 200, body: answer(r.path) }; } } as never, "n").controls;
}
const answered = (path: string) => { const q = decodeURIComponent(/[?&]q=([^&]*)/.exec(path)![1]!), kid = /session=([^&]*)/.exec(path)?.[1]; return told(kid ? `find in ${Object.keys(later.ids).find((k) => k !== "harbour" && later.ids[k] === kid) ?? "butler"}: ${q}` : `search: ${q}`); };
const both = async (words: string, kid: string, from = client(answered)): Promise<SearchHit[][]> => {
  const all = await from.searchChats(words, 40), one = await from.searchChat({ id: later.ids[kid]!, project: "/shop", title: "T" }, words);
  assert.ok(all.ok && one.ok);
  return [all.value.filter((h) => h.chatId === later.ids[kid]), one.value];
};
const task = (id: string) => ({ id, origin: "butler", device: null, team: null }), rowsOf = () => Object.values(later.ids).map(task);
const seen = (h: SearchHit, words: string, known?: Parameters<typeof sift>[3], row: unknown = task(h.chatId)) => { const own = sift(h, words, row, known); return own && safeHit(own.hit, () => [row], own.from); };

test("with a desktop that says whose words they are, a chat that isn't read shows what a person may read, by either search", async () => {
  for (const [kid, words, who] of [["here", "AFTER-QUOTE", "mystical"], ["here", "STEER-WORDS", "mystical"], ["here", "VISIBLE-EDGE", "mystical"], ["far", "KEEPER", "mystical"], ["tree", "PASTE-WORDS", "someone"], ["tree", "nobody reviews unfinished work", "someone"], ["bare", "PAIRED-WORDS", "someone"]] as const)
    for (const hits of await both(words, kid)) {
      assert.ok(hits.length, `${kid} ${words}`);
      for (const h of hits) { const s = seen(h, words)!; assert.deepEqual([s.withheld, s.snippet.includes(words), whose(h)], [false, true, who], `${kid} ${words}`); }
    }
  for (const words of ["LOCK-WORD", "never commit on the default", "in your own worktree", "Treat task output as evidence", "of yours moved"]) for (const kid of ["harbour", ...KIDS]) assert.deepEqual((await both(words, kid)).flat(), [], words);
  // A run's report is no find at all. One that nothing vouches for is judged as before.
  assert.deepEqual((await both("PRIVATE-REPORT", "far")).flat(), []);
  for (const words of ["NAMELESS-WORDS", "CHECK-WORDS"]) for (const h of (await both(words, "bare")).flat()) { const { source: _, ...old } = h; assert.deepEqual(seen(h, words), seen(old, words)); assert.equal(seen(h, words)!.withheld, true); }
  const [h] = (await both("AFTER-QUOTE", "here"))[0]!, copy = { id: h!.chatId, origin: "mirror:x", device: null, team: null, mirror: { node: "x", origin: "butler" } };
  assert.equal(seen(h!, "AFTER-QUOTE", undefined, copy)!.withheld, false, "a copy is read like any other");
  assert.equal(seen(h!, "AFTER-QUOTE", undefined, { ...copy, mirror: { node: "x", origin: "device-run:a" } }), null);
  assert.equal(safeHit(h!, () => [], { sent_by: "mystical:butler" })!.withheld, true, "a chat no list has");
});

test("one odd part, and the desktop's word counts for nothing; a device run's name always takes away", async () => {
  const good = told<{ hits: Raw[] }>("search: AFTER-QUOTE").hits[0]!, words = "AFTER-QUOTE", steer = told<{ hits: Raw[] }>("search: STEER-WORDS").hits[0]!;
  const parse = async (visible: unknown, h: Raw) => { const k = client(() => ({ ...(visible === undefined ? {} : { visible }), hits: [h] })), a = await k.searchChats(words), b = await k.searchChat({ id: String(good["session_id"]), project: "/shop", title: "T" }, words); assert.ok(a.ok && b.ok); return [a.value[0]!, b.value[0]!]; };
  for (const h of await parse(1, good)) assert.deepEqual(h.source, { origin: "butler", region: "message" });
  for (const [visible, more] of [[undefined, {}], [true, {}], ["1", {}], [2, {}], [1, { origin: undefined }], [1, { origin: "agent" }], [1, { origin: "owner" }], [1, { origin: ["butler"] }], [1, { region: undefined }], [1, { region: "answer" }], [1, { region: "whole" }],
    [1, { origin: "person", region: "brief" }], [1, { seq: 3 }], [1, { seq: undefined }], [1, { turn: "" }], [1, { kind: "text" }], [1, { kind: "steer" }], [1, { ...steer, region: "brief" }]] as [unknown, Raw][]) {
    for (const h of await parse(visible, { ...good, ...more })) { assert.equal(h.source, undefined, JSON.stringify([visible, more])); if (h.kind === "prompt" && h.message) assert.ok(seen(h, words)?.withheld ?? true); }
  }
  assert.equal((await parse(1, { ...good, session_id: "e".repeat(32) }))[1]!.source, undefined, "another chat's hit");
  for (const visible of [undefined, 1]) for (const kind of ["prompt", "steer", "text"]) for (const h of await parse(visible, { ...good, kind, origin: "device", region: "odd" })) for (const known of [undefined, { by: "dashboard", text: `x ${words}` }]) assert.equal(seen(h, words, known), null);
});

test("what this phone knows of the very prompt goes before the desktop's word", async () => {
  const [h] = (await both("PASTE-WORDS", "tree"))[0]!, [b] = (await both("AFTER-QUOTE", "here"))[0]!, on = (x: SearchHit, by: string | null, text?: string) => seen(x, x === h ? "PASTE-WORDS" : "AFTER-QUOTE", { by, ...(text === undefined ? {} : { text }) });
  for (const by of ["mystical:butler-follow", "mystical:spinoff-follow", "mystical:resume"]) assert.equal(on(h!, by), null, by);
  assert.equal(on(h!, "dashboard")!.withheld, false); assert.equal(on(h!, "dashboard", "other words"), null);
  assert.equal(on(h!, null)!.withheld, true, "a person the phone has no name for"); assert.equal(on(h!, "mystical:device")!.withheld, true);
  assert.equal(on(b!, "mystical:butler")!.withheld, false); assert.equal(on(b!, null)!.withheld, false);
  const { source: _, ...old } = b!; assert.equal(on(old, "mystical:butler")!.withheld, true, "nobody to say that it isn't the orders");
  // Wholly inside a quote of the orders: only the desktop can tell it from the orders themselves.
  const words = NOTE.slice(980, 1010), deep = { ...b!, snippet: `…${NOTE.slice(900, 1100)}…` }, { source: _s, ...bare } = deep;
  assert.equal(seen(deep, words, { by: "mystical:butler" })!.withheld, false); assert.equal(seen(deep, words)!.withheld, false);
  assert.equal(seen(bare, words, { by: "mystical:butler" }), null); assert.equal(seen(bare, words), null);
  assert.equal(whose(h!, { by: "dashboard" }), "you"); assert.equal(whose(b!, { by: "dashboard" }), "you");
});

test("a paired device's message is somebody's: not Mystical's, and not said to be yours", () => {
  const t = { ...turnsOf("bare")[1]!, prompt: "Carry on.", sent_by: "mystical:paired" }, row = foldTurn(t, [{ type: "steer", text: "And this.", sent_by: "mystical:paired" }], { live: false });
  assert.deepEqual([noteOf(t), automatic(t), promptText(t)], [null, false, "Carry on."]);
  for (const r of row) assert.ok((r.k === "prompt" || r.k === "added") && !r.auto && r.person === undefined && r.note === undefined);
});

test("a chat's name that is the start of a hidden message isn't shown with a hit; a person's own is", () => {
  const h = (title: string, snippet = "the quay"): SearchHit => ({ nodeId: "n", chatId: "c0ffee", project: "/shop", title, snippet, at: 1, kind: "prompt", message: { nodeId: "n", project: "/shop", chatId: "c0ffee", turnId: "t", seq: null } });
  const hidden = [turnsOf("the Butler").at(-1)!.prompt, turnsOf("bare").at(-1)!.prompt, turnsOf("bare").at(-2)!.prompt, "The device run you sent finished on `Mac`. PRIVATE"].map((p) => p.trim().slice(0, 60));
  for (const title of hidden) { assert.ok(echoes(title), title); const s = safeHit(h(title), () => [task("c0ffee")], { sent_by: "dashboard" })!; assert.deepEqual([s.title, s.snippet], ["Chat, name not shown (id …c0ffee)", "the quay"]); }
  for (const title of ["Quay here", "What does [mystical] mean?", "Treat task output as evidence", "The device run list"]) assert.equal(safeTitle(h(title)), title);
  const mine = "[mystical] A task of yours moved: what does that mean to me?";
  assert.equal(safeTitle(h(mine, `${mine} I ask…`), "dashboard"), mine); assert.match(safeTitle(h(mine, `${mine} I ask…`), "mystical:auto")!, /not shown/);
});

test("across chats: what was found goes when the open chat doesn't show it, and with the access; nothing is read for it", async () => {
  const asked: string[] = [], id = later.ids["tree"]!, at = told<{ hits: Raw[] }>("search: PASTE-WORDS").hits[0]!;
  let rows: { k: string; turn: string; text: string; person: true }[] | null = null;
  const s = createTranscriptSearch({ client: () => ({ controls: client(answered, asked) }) as never, level: async () => "admin", lists: rowsOf, seen: (_n, c) => (c === id ? rows : null), nameOf: async () => "[mystical] A task of yours moved: #1" });
  const data = { machines: [{ id: "n", name: "Studio", state: "online" }], chats: [], projects: [] } as never, look = () => s.search("PASTE-WORDS", { machine: null, workspace: null }, data);
  await look(); assert.equal(s.get()!.hits.length, 1); assert.match(s.get()!.hits[0]!.snippet, /PASTE-WORDS/); assert.doesNotMatch(s.get()!.hits[0]!.title, /of yours moved/);
  rows = [{ k: "prompt", turn: String(at["turn"]), text: "Is it PASTE-WORDS?", person: true }]; s.check(); assert.equal(s.get()!.hits.length, 1);
  rows = [{ ...rows[0]!, text: "Changed." }]; s.check(); assert.deepEqual(s.get()!.hits, []);
  rows = null; s.check(); assert.deepEqual(s.get()!.hits, []); await look(); assert.equal(s.get()!.hits.length, 1);
  s.leave("n"); assert.deepEqual([s.get()!.hits, s.get()!.missed], [[], ["Studio"]]);
  assert.ok(asked.length === 2 && asked.every((p) => /chats-search\?/.test(p)));
});

/* Copies, and messages from before senders were kept: the pages, the list and both searches of 425b5740. */
type Page = { session: Raw; turns: Turn[] };
const pageOf = (k: string): Page => told(`harbour: ${k}`), rowsNow = told<{ sessions: Raw[] }>("harbour: the chats").sessions, rowNow = (k: string) => rowsNow.find((r) => r["id"] === later.ids[k])!;
const COPIES = ["mirror", "twin", "relayed", "continued", "oldbutler", "mirrorbutler", "nameless"] as const, INSIDE = /the user reads its board|chat_plan|LOCK-WORD|another machine than the Butler|Treat task output|of yours moved|MOVED-BRIEF|OLD-REPORT|PRIVATE-REPORT/;
/** As the open chat and Find have it: by the page alone, which no list has to come first for. */
const readOf = (k: string) => { const p = pageOf(k); return p.turns.map((t) => named(t, p.session)); };
const drawnOf = (k: string) => readOf(k).flatMap((t) => (t.sent_by === "mystical:device" ? [] : foldTurn(t, [], { live: false })));

test("a copy's page says what it is a copy of only in its own field, and that is enough", () => {
  assert.equal(pageOf("mirror").session["mirror"], undefined); assert.equal(typeof pageOf("mirror").session["node"], "string");
  for (const k of ["mirror", "twin"]) {
    const first = pageOf(k).turns[0]!; assert.equal(first.sent_by, null); assert.match(first.prompt, INSIDE);
    const row = drawnOf(k)[0]!; assert.ok(row.k === "prompt" && row.note);
    assert.equal(row.note.title, "Task from the Butler: Quay far"); assert.match(row.note.parts![0]!.text, /^## Paint the \*quay\*[^]*KEEPER[^]*VISIBLE-EDGE\.$/);
  }
  // The list says it another way, and both say the same. No list has to come first.
  for (const k of ["mirror", "twin", "oldbutler", "mirrorbutler", "continued"]) assert.deepEqual(placeOf(rowNow(k)), placeOf(pageOf(k).session), k);
  assert.deepEqual([rowNow("mirror")["origin"], (rowNow("mirror")["mirror"] as Raw)["origin"], typeof rowNow("mirror")["butler_of"]], [pageOf("mirror").session["origin"], "butler", "object"]);
  // Without that field, or with one that can't be read, nobody is named, and the orders are still left out.
  for (const node of [undefined, "{odd", "[]", { mirror: "x" }]) { const t = named(pageOf("mirror").turns[0]!, { ...pageOf("mirror").session, node }) as Turn & { held?: "orders" }; assert.deepEqual([t.sent_by, t.held, noteOf(t)], [null, "orders", null]); assert.doesNotMatch(promptText(t), INSIDE); }
});

test("where nobody is on record, only what is Mystical's to its last word is left out, and nobody is said to have sent it", () => {
  for (const k of COPIES) assert.doesNotMatch(JSON.stringify([drawnOf(k), readOf(k).map((t) => (t.sent_by === "mystical:device" ? "" : [promptText(t), noteOf(t)]))]), INSIDE, k);
  for (const k of ["relayed", "continued"]) { const [row, next] = drawnOf(k); assert.ok(row?.k === "prompt" && row.held && !row.auto && !row.person && !row.note && !row.by); assert.match(row.text, /^Quay far\n[^]*VISIBLE-EDGE\.$/); assert.ok(next!.k === "prompt" && next!.text === "Then the RELAYED-WORDS." && !next!.held); }
  for (const k of ["oldbutler", "mirrorbutler"]) assert.deepEqual(readOf(k).map((t) => t.sent_by), [null, "mystical:butler-follow", "mystical:device"]);
  const [held, own] = drawnOf("nameless"); assert.ok(held?.k === "prompt" && held.held && !held.auto && !held.note); assert.match(held.text, /^Nobody is on record/); assert.ok(own!.k === "prompt" && own!.text === "Is it in NAMED-LATER?");
  // Words of one's own behind them, or a name, and all of it stands.
  const paste = pageOf("pasted").turns[0]!, orders = pageOf("continued").turns[0]!, moved = pageOf("nameless").turns[0]!;
  for (const t of [paste, { ...orders, prompt: `${orders.prompt}\nIs that right?` }, { ...orders, seq: 4 }, { ...moved, prompt: `${moved.prompt} Why?` }, { ...moved, prompt: `See: ${moved.prompt}` }, ...["dashboard", "telegram", "mystical:paired"].flatMap((sent_by) => [{ ...orders, sent_by }, { ...moved, sent_by }])]) assert.equal(promptText(named(t, pageOf("continued").session)), t.prompt);
  for (const prompt of told<string[]>("what goes on by itself")) assert.deepEqual([named({ prompt, seq: 3 } as { prompt: string; seq: number; sent_by?: string | null }).sent_by, /⏮|transcript/.test(promptText({ prompt }))], ["mystical:resume", false]);
});

test("behind what a chat that moved brought along, from an older machine that says only that nobody typed it, and in a running turn", () => {
  const brought = (s: string) => `This chat also ran on another machine. What happened there since you last saw it:\n\nThey said this.\n\n---\n\nMore.\n\n---\n\n${s}`, moved = pageOf("nameless").turns[0]!.prompt, orders = pageOf("continued").turns[0]!.prompt, report = pageOf("oldbutler").turns[2]!.prompt;
  const by = (prompt: string, sent_by: string | null, row: object = {}, seq = 1) => named<{ prompt: string; sent_by: string | null; seq: number; held?: "orders" | "all" }>({ prompt, sent_by, seq }, row);
  assert.equal(by(brought(moved), null, { butler: "{}" }).sent_by, "mystical:butler-follow"); assert.equal(by(brought(moved), null).held, "all");
  assert.equal(by(brought(report), null).sent_by, "mystical:device");
  assert.match(noteOf(by(brought(orders), null, { origin: "butler" }, 0))!.title, /: Quay far$/);
  const mine = brought("My own words."); assert.equal(promptText(by(mine, null)), mine);
  for (const [prompt, who] of [[moved, "mystical:butler-follow"], [report, "mystical:device"], [orders, "mystical:butler"], ["⏮ Some newer nudge.", "mystical:resume"], ["[from the Butler “B”] Go on.", "mystical:butler"], ["Load it.", "mystical:auto"]] as const) { const t = by(prompt, "mystical:auto"); assert.equal(t.sent_by, who); if (who !== "mystical:device") assert.doesNotMatch(JSON.stringify([promptText(t), noteOf(t)]), INSIDE); }
  assert.doesNotMatch(JSON.stringify([promptText(by("⏮ Some newer nudge.", "mystical:auto")), noteOf({ prompt: "⏮ Some newer nudge.", sent_by: "mystical:resume" })]), /newer/);
  const step = (text: string, row: object) => namedStep({ type: "steer", text }, row) as { text: string; sent_by?: string };
  assert.equal(step(moved, { butler: true }).sent_by, "mystical:butler-follow"); assert.doesNotMatch(step(moved, {}).text, INSIDE); assert.equal(step(report, {}).sent_by, "mystical:device"); assert.deepEqual(step("Mine.", {}), { type: "steer", text: "Mine." });
});

test("425b5740 can't say who sent it: the beginnings that only Mystical writes find nothing, a person's words about them do", () => {
  const h = (snippet: string, origin = "unknown") => sift({ nodeId: "n", chatId: "c", project: "/p", title: "T", snippet, at: 1, kind: "prompt", message: { nodeId: "n", project: "/p", chatId: "c", turnId: "t", seq: null }, source: { origin, region: "message" } } as SearchHit, "quay", { origin: "dashboard" });
  for (const s of ["[mystical] A task of yours moved: #1 “quay” [done]", "[mystical] 2 tasks of yours moved: #1 “quay” [done]", "[mystical] A spin-off from this chat stopped: “quay”", "⏮ quay", `…quay ${CHECK_IN_TAIL.slice(0, 90)}…`]) assert.equal(h(s), null, s);
  for (const s of ["[mystical] A task of yours moved: what is that quay?", "See: [mystical] A task of yours moved: #1 “quay”", "The quay"]) assert.equal(h(s)?.hit.snippet, s);
  assert.ok(h("[mystical] A task of yours moved: #1 “quay” [done] what is it?", "person"));
});

test("every hit of 425b5740 in such a chat, opened or not: no word of the orders, and what is shown is what the chat shows", async () => {
  for (const k of [...COPIES, "pasted"]) for (const { name } of later.answers.filter((a) => a.name.startsWith(`find in ${k}: `))) {
    const words = name.slice(name.indexOf(": ") + 2);
    for (const h of (await both(words, k)).flat()) {
      if (h.kind !== "prompt") continue;
      const t = readOf(k).find((x) => x.id === h.message!.turnId)!, unread = seen(h, words, undefined, rowNow(k)), read = seen(h, words, knownTurn(t), rowNow(k));
      if (k !== "pasted") assert.doesNotMatch(`${unread?.snippet} ${unread?.title} ${read?.snippet} ${read?.title}`, INSIDE, `${k}: ${words}`);
      if (read && !read.withheld) assert.ok(flat(promptText(t)).includes(read.snippet.replace(/^…|…$/g, "")), `${k}: ${words}`);
      if (unread?.withheld === false || read) assert.notEqual(whose(h, knownTurn(t)), "you");
    }
  }
  for (const k of ["mirror", "twin"]) for (const h of (await both("VISIBLE-EDGE", k)).flat()) assert.deepEqual([seen(h, "VISIBLE-EDGE", undefined, rowNow(k))!.withheld, whose(h)], [false, "mystical"]);
  for (const h of (await both("VISIBLE-EDGE", "continued")).flat()) assert.match(seen(h, "VISIBLE-EDGE", knownTurn(readOf("continued")[0]!), rowNow("continued"))!.snippet, /VISIBLE-EDGE\.$/);
  // Read only as far as who sent it: a held one is no find.
  const [m] = (await both("MOVED-BRIEF", "nameless")).flat(); assert.equal(seen(m!, "MOVED-BRIEF", { by: null, held: "all" }), null);
  const [n] = (await both("NAMED-LATER", "nameless"))[0]!; assert.equal(n!.title!.startsWith("[mystical]"), true, "the desktop knows no better"); assert.match(seen(n!, "NAMED-LATER", undefined, rowNow("nameless"))!.title!, /^Chat, name not shown/);
});

/* The same kind of chats, and a copy of a Butler's chat with a person's words beside a check-in's, as each desktop answers: cc07d702, which says
   nobody's name with a hit, and 56632e26, a historical sample that cf0b8565 has replaced. By the same script, with --copies. */
const COPIED = ["cc07d702", "56632e26"].map((of) => ({ of, ...JSON.parse(readFileSync(new URL(`copies-${of}.json`, import.meta.url), "utf8")) as { ids: Record<string, string>; answers: { name: string; body: never }[] } }));
const MINE = "[mystical] A task of yours moved: SHARED-WORD, what is that?";
const ORDERED = /the user reads its board|LOCK-WORD|Treat task output|of yours moved|MOVED-BRIEF|Hidden brief|\[stopped\]|interrupted mid-task|also ran on another|butler:quiet|message that arrive/;
for (const d of COPIED) {
  const body = <T>(name: string): T => { const a = d.answers.find((x) => x.name === name); assert.ok(a, name); return a.body as T; }, keyOf = (id: string) => Object.keys(d.ids).find((k) => d.ids[k] === id);
  const from = client((path) => { const q = decodeURIComponent(/[?&]q=([^&]*)/.exec(path)![1]!), one = /session=([^&]*)/.exec(path)?.[1]; return body(one ? `find in ${keyOf(one)}: ${q}` : `search: ${q}`); });
  const rows = body<{ sessions: Raw[] }>("harbour: the chats").sessions, kinds = Object.keys(d.ids).filter((k) => d.answers.some((a) => a.name === `harbour: ${k}`)), words = d.answers.flatMap((a) => (a.name.startsWith("search: ") ? [a.name.slice(8)] : []));
  /** What a hit is on the phone: its words, "withheld", or null. `row`: what the phone knows of the chat. */
  const drawn = (h: SearchHit, q: string, row: Raw | undefined) => { const own = sift(h, q, row), s = own && safeHit(own.hit, () => (row ? [row] : []), own.from); return s && { text: s.withheld ? "withheld" : s.snippet, all: JSON.stringify([s.title, s.snippet]), opens: s.opens }; };
  const known = (k: string) => { const row = rows.find((r) => r["id"] === d.ids[k])!; return { row, old: { ...row, butler: false, butler_of: null } }; };
  const hitsOf = async (k: string, q: string) => { const a = await from.searchChats(q, 40), b = await from.searchChat({ id: d.ids[k]!, project: "/shop", title: "T" }, q); assert.ok(a.ok && b.ok); return { across: a.value.filter((h) => h.chatId === d.ids[k]), inside: b.value }; };

  test(`${d.of}: no chat read before, by its row, by an old row and by none: neither search shows Mystical's words, cut or not`, async () => {
    let hid = 0;
    for (const k of kinds) for (const q of words) {
      const { row, old } = known(k), { across, inside } = await hitsOf(k, q);
      for (const h of [...across, ...inside]) for (const r of [row, old, undefined]) {
        const s = drawn(h, q, r); if (!s || s.text === "withheld") hid++;
        if (!r) assert.ok(!s || (s.text === "withheld" && !s.opens), "a chat no list has says nothing");
        if (s) assert.doesNotMatch(s.all.replace(MINE, ""), ORDERED, `${k}, ${q}`);
      }
    }
    assert.ok(hid > 50, String(hid));
  });

  test(`${d.of}: a person's own words beside them are found, in the copy and where they are the newer ones`, async () => {
    for (const [k, mine] of [["oldtwin", "Where is my SHARED-WORD?"], ["mirrorbutler", "Where is my SHARED-WORD?"], ["later", "Is this my SHARED-WORD?"], ["begins", MINE]] as const) {
      const { row, old } = known(k), { inside } = await hitsOf(k, "SHARED-WORD");
      for (const r of [row, old]) assert.deepEqual(inside.map((h) => drawn(h, "SHARED-WORD", r)?.text).filter((t) => t && t !== "withheld"), [mine], k);
    }
    const { across } = await hitsOf("later", "SHARED-WORD"); assert.equal(drawn(across[0]!, "SHARED-WORD", known("later").row)?.text, "Is this my SHARED-WORD?");
    // Across chats a desktop answers with one hit for each, its newest. Where cc07d702's is a check-in, the person's older words aren't in the answer.
    const twin = (await hitsOf("oldtwin", "SHARED-WORD")).across; assert.deepEqual(twin.map((h) => drawn(h, "SHARED-WORD", known("oldtwin").row)), [d.of === "cc07d702" ? { text: "withheld", all: drawn(twin[0]!, "SHARED-WORD", known("oldtwin").row)!.all, opens: true } : { text: "Where is my SHARED-WORD?", all: JSON.stringify(["Old Butler (copy)", "Where is my SHARED-WORD?"]), opens: true }]);
  });

  test(`${d.of}: the same chat id on two desktops, one with a check-in and one with a person's words: each by its own`, async () => {
    const id = d.ids["oldtwin"]!, own = "Mine is SHARED-WORD.", clients: Record<string, unknown> = { n: from, m: createDesktopClient({ request: async () => ({ status: 200, body: { hits: [{ session_id: id, title: "Other quay", project: "/shop", at: 2, snippet: own, turn: "t", kind: "prompt", seq: null }] } }) } as never, "m").controls };
    const s = createTranscriptSearch({ client: (n: string) => ({ controls: clients[n] }) as never, level: async () => "admin", lists: (n) => (n === "n" ? rows : [{ ...known("oldtwin").row, title: "Other quay" }]) });
    await s.search("SHARED-WORD", { machine: null, workspace: null }, { machines: ["n", "m"].map((x) => ({ id: x, name: x, state: "online" })), chats: [], projects: [] } as never);
    const got = s.get()!.hits.filter((h) => h.id === id); assert.equal(got.find((h) => h.machine === "m")!.snippet, own); assert.equal(got.filter((h) => h.machine === "m").length, 1);
    assert.doesNotMatch(JSON.stringify(s.get()).replace(JSON.stringify(MINE).slice(1, -1), ""), ORDERED);
  });
}

test("56632e26: what it says of a chat's name gives no leave to show one, whichever way it says it", async () => {
  const [h] = COPIED[1]!.answers.find((a) => a.name === "search: MOVED-BRIEF")!.body["hits"] as Raw[], title = String(h!["title"]); assert.ok(echoes(title));
  for (const more of [{ title_visible: true }, { title_visible: false }, {}]) {
    const got = await client(() => ({ visible: 1, hits: [{ ...h, ...more, snippet: "The quay", kind: "text", seq: 1, origin: "agent", region: "answer" }] })).searchChats("quay"); assert.ok(got.ok);
    const s = safeHit(got.value[0]!, () => [task(got.value[0]!.chatId)])!; assert.match(s.title!, /^Chat, name not shown/); assert.ok(!("title_visible" in s));
  }
});

test("an older desktop: beginnings only Mystical writes wait for the message to be opened, also a step's; a person's near miss is shown", () => {
  const h = (snippet: string, kind: "prompt" | "steer" = "prompt", known?: Parameters<typeof sift>[3]) => { const row = task("c"), own = sift({ nodeId: "n", chatId: "c", project: "/p", title: "T", snippet, at: 1, kind, message: { nodeId: "n", project: "/p", chatId: "c", turnId: "t", seq: kind === "steer" ? 2 : null } }, "quay", { ...row, origin: "dashboard" }, known), s = own && safeHit(own.hit, () => [{ ...row, origin: "dashboard" }], own.from); return s && (s.withheld ? s.opens : s.snippet); };
  for (const s of ["[mystical] A task of yours moved: #1 “quay” [done]", "[mystical] 12 tasks of yours moved: #1 “quay” [done]…", "[mystical] This chat is a Butler now, and butler_start quay", "[mystical] A spin-off from this chat stopped: “quay”", "⏮ quay", "This chat also ran on another machine. What happened there since you last saw it: quay", "…mystical] A task of yours moved: #1 “quay” [done]"]) for (const kind of ["prompt", "steer"] as const) assert.equal(h(s, kind), true, s);
  for (const s of ["[mystical] A task of yours moved: what quay?", "What is this? [mystical] A task of yours moved: #1 “quay”", "This chat also ran on my quay"]) assert.equal(h(s), s);
  const mine = "[mystical] A task of yours moved: #1 “quay” [done]. What is it?"; assert.equal(h(mine, "prompt", { by: null, text: mine }), mine, "once the chat has it, it decides");
});
