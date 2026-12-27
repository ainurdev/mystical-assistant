/**
 * What a person reads of the prompts Mystical sends by itself, and what a search finds of them. The prompts and every hit
 * are what the desktop at cc07d702 wrote and answered: ../butlerActivity/real.json, made by real_butler.py.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { knownTurn, noteOf, promptText, sift } from "../../shared/automaticPrompts/index.ts";
import { CHECK_IN, CHECK_IN_TAIL, NOTE, REMOTE } from "../../shared/automaticPrompts/standing.ts";
import { safeHit } from "../../shared/deviceRuns/index.ts";
import type { SearchHit, Turn } from "../../shared/node/index.ts";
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
