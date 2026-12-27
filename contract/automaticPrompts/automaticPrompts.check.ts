/**
 * What a person reads of the prompts Mystical sends by itself, and what a search finds of them. The prompts and every hit
 * are what the desktop at cc07d702 wrote and answered: ../butlerActivity/real.json, made by real_butler.py.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { automatic, echoes, knownTurn, noteOf, promptText, safeTitle, sift, whose } from "../../shared/automaticPrompts/index.ts";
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

/* What a desktop at 01f52317 answers a paired device: visible.json, by the same script. Its contract is provisional. */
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
  // A run's report is no find at all, though this desktop still answers it. One that nothing vouches for is judged as before.
  for (const h of (await both("PRIVATE-REPORT", "far")).flat()) { assert.equal(h.source!.origin, "device"); assert.equal(seen(h, "PRIVATE-REPORT"), null); }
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
