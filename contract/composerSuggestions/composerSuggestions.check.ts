/** node --test contract/composerSuggestions/composerSuggestions.check.ts. Invented desktops, chats and files. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  askFor, chatWords, createBox, createComposerSuggestions, createSuggester, gateOf, insertAt, optionsFrom, pathOf, readSpot, sayAsk, sayFound,
  type Ask, type Box, type ChatView, type Found, type Gate, type Got, type Spot,
} from "../../shared/composerSuggestions/index.ts";
import type { NodeLink } from "../../shared/node/index.ts";
import { createDemoWorld, IDS, manualClock } from "../mock/index.ts";
import { MockSuggestions, treeAt } from "./mock.ts";

const OVER = { id: "t", state: "ended" };
const MAIN = "/home/you/work/shop", main = treeAt("/shop", "main", { is_main: true }), A = treeAt("/shop", "wt/a");
/** "|" is the caret. */
const at = (s: string): Box => { const i = s.indexOf("|"); return { text: s.replace("|", ""), start: i, end: i }; };
const spot = (s: string): Spot => { const x = readSpot(at(s)); assert.ok(x, s); return x; };
const why = (r: Got<unknown>) => (r.ok ? "ok" : r.why);
const puts = (s: string, found: Found | null, words: string[] = []) => optionsFrom(spot(s), words, found).map((o) => o.put);

/** The same chat id on Studio and on Laptop, at Studio in the folder given. */
function demo(cwd = MAIN) {
  const world = createDemoWorld({ clock: manualClock(), latencyMs: 0 }), chatId = IDS.longChat;
  const on = (id: string) => { const m = new MockSuggestions(world.desktop(id)); m.trees.set("/shop", [{ ...main }, { ...A }]); return m; };
  const studio = on(IDS.studio), laptop = on(IDS.laptop), engine = createComposerSuggestions({ link: world.link });
  studio.rows.set(chatId, { cwd });
  const view: ChatView & { draft: { text: string; unsure?: unknown } } = {
    nodeId: IDS.studio, chatId, link: "online", access: "drive", received: null, chat: { project: "/shop", cwd, branch: "main", origin: "dashboard" }, desktop: { rights: { level: "admin" } },
    mode: { who: { agent: "claude" } }, cards: [], draft: { text: "" }, busy: null, held: null,
  };
  const gate = (over: Partial<ChatView> = {}): Gate => { const g = gateOf({ ...view, ...over }); assert.ok(g); return g; };
  const look = (s: string, g = gate()) => { const x = spot(s), ask = askFor(x, g); assert.ok(ask && typeof ask === "object", `${s}: ${String(ask)}`); return engine.look(g, ask, x.word); };
  const found = async (s: string, g?: Gate) => { const r = await look(s, g); assert.ok(r.ok, `${s}: ${why(r)}`); return r.value; };
  return { world, studio, laptop, engine, view, gate, look, found, chatId };
}

test("only the word that ends at the caret is read, and nothing where it would be a guess", () => {
  const word = (s: string) => { const x = readSpot(at(s)); return x && `${x.k}:${x.word}`; };
  assert.deepEqual(["see src/ba|", "/comp|", "/|", "/comp|\nmore", "/home/ma|", "`useRe|`", "a (addI|)", "end src/a.ts|."].map(word), ["word:src/ba", "command:comp", "command:", "command:comp", "word:/home/ma", "word:useRe", "word:addI", "word:src/a.ts"]);
  for (const s of ["src/ba|sket.ts", "/co|mpact", "addI|.ts", "ask @Work|", "me@exam|", "https://exam|", "éco|", "ecol|é", "done |", "|x", "", `${"a".repeat(400)}|`]) assert.equal(readSpot(s ? at(s) : { text: "", start: 0, end: 0 }), null, s);
  assert.equal(word("x /comp|"), "word:/comp", "a command only at the start of a message");
  assert.equal(readSpot({ text: "addItem", start: 2, end: 7 }), null, "selected text is never replaced");
  assert.deepEqual(insertAt(spot("fix src/ba| now"), "src/basket.ts"), { text: "fix src/basket.ts now", caret: 17 });
  assert.deepEqual([insertAt(spot("/comp|"), "/compact"), insertAt(spot("/comp| it"), "/compact")], [{ text: "/compact ", caret: 9 }, { text: "/compact it", caret: 9 }]);
  assert.deepEqual(["~/Dow", "/etc/x", "../x", "src/../../x", "src//x", ".git/ho", "a/./b"].map(pathOf), ["outside", "outside", "outside", "outside", "odd", "odd", "odd"]);
  assert.deepEqual(pathOf("./src/ba"), { head: "./src/", dir: "src", stem: "ba" });
});

test("the chat's own words are offered without a desktop, code-like ones only, and a row is read once", () => {
  let reads = 0;
  const rows = [{ k: "prompt", person: true, text: "fix the useRefSession thing" }, { k: "work", text: "secret_tool_output" }, { k: "text", answer: true, sound: true, get text() { reads++; return "I changed `src/basket.ts` and add_item, please\u202e_x"; } }];
  const words = chatWords(rows, OVER);
  assert.deepEqual([words, reads], [["add_item", "src/basket.ts", "useRefSession"], 1]);
  chatWords([...rows, { k: "text", answer: true, sound: true, text: "more" }], OVER);
  assert.equal(reads, 1);
  assert.deepEqual([puts("see add|", null, words), puts("see item|", null, words), puts("see d_i|", null, words), puts("ad|", null, words), puts("add_item|", null, words)], [["add_item"], [], ["add_item"], [], []], "inside a word counts for code only, and never the word itself");
});

test("only words whose row says whose they are: no error, report, approval, command or hidden part of a chat", () => {
  const say = (text: string, more = {}) => chatWords([{ k: "text", turn: "t", answer: true, sound: true, text, ...more }], OVER);
  assert.deepEqual(say("see `src/a.ts` and add_item"), ["add_item", "src/a.ts"]);
  // A failed result of an older desktop is a "text" row without the mark; a report comes from no person.
  for (const more of [{ sound: undefined }, { sound: false }, { answer: undefined }, { answer: false }, { answer: "yes" }, { k: "note" }, { k: "work" }, { k: "event" }, { k: "end" }, { k: "prompt" }, { k: "added" }, { k: "prompt", person: false, auto: false }]) assert.deepEqual(say("leaked_name", more), [], JSON.stringify(more));
  assert.deepEqual([say("own_word", { k: "prompt", person: true }), say("own_word", { k: "added", person: true })], [["own_word"], ["own_word"]]);
  const ok = { k: "text", turn: "t", answer: true, sound: true, text: "said_before" }, ask = { k: "prompt", turn: "t", person: true, text: "asked_for" };
  assert.deepEqual([chatWords([ask, ok, { k: "end", turn: "t" }], OVER), chatWords([ok, { k: "note", turn: "t", tone: "bad", text: "x_error" }], OVER), chatWords([ok, { k: "end", turn: "u" }], OVER)], [["asked_for"], [], ["said_before"]], "a turn that failed after all");
  const later = { ...ok, turn: "n", text: "unmarked_error" };
  assert.deepEqual(["ended", "none", "live", "unclear", "new_word"].map((state) => chatWords([ok, later], { id: "n", state })), [["unmarked_error", "said_before"], ["unmarked_error", "said_before"], ["said_before"], ["said_before"], ["said_before"]], "while it runs nothing is on record");
  assert.deepEqual(chatWords([ok, later], { id: null, state: "live" }), ["said_before"]);
  const hidden = ["```sh\nraw_command --with-token\n```", "~~~\nraw_command", "- ```\n  raw_command\n  ```", "> quoted_report", "| cell_a | cell_b |", "`deploy_it --all-now`", "[a label_x](https://h.example/x?my_token=1)", "![spoken_label](https://h.example/a_b.png)", "https://h.example/?my_token=1",
    "`https://h.example/my_token`", "<a title=\"spoken_label\">", "<!-- hidden_note -->", "<!-- a\nhidden_note\n-->", "<!-- hidden_note"];
  for (const h of hidden) assert.deepEqual(say(`first_word\n${h}`), ["first_word"], h);
  const long = `kept_word\n\`\`\`\n${"in_code\n".repeat(4000)}\`\`\`\nlast_word`;
  assert.deepEqual(say(long), ["kept_word"], "cut in a code block: what follows isn't taken for prose");
  const t = performance.now();
  for (const nasty of ["<a", "[", "[](", "`", "![", "a://", "a_", "<!--", "-"]) say(nasty.repeat(20_000 / nasty.length));
  assert.ok(performance.now() - t < 1500, "no text makes it slow");
});

test("the desktop's recorded answers read as they are, and its fall back to the main checkout is refused", async () => {
  const said = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")).answers as { name: string; level: string; path: string; status: number; body: Record<string, unknown> }[];
  const tidy = "/home/you/work/.worktrees/shop/wt-tidy", asked: string[] = [];
  const played = (cwd: string, gone = false): Pick<NodeLink, "request"> => ({ async request({ path }) {
    asked.push(path);
    if (path === "/node/info") return { status: 200, body: { id: "studio", level: "admin" } };
    if (path.startsWith("/node/api/sessions/")) return { status: 200, body: { session: { id: "c1", project: "/shop", origin: "dashboard", node: "", cwd, work_cwd: null } } };
    const a = said.find((x) => x.status === 200 && x.path === (gone ? path.replace("wt%2Ftidy&dir", "wt%2Fgone&dir") : path));
    assert.ok(a, `not a route the real desktop was asked: ${path}`);
    return a;
  } });
  const look = (cwd: string, s: string, ask: Ask, gone = false) => createComposerSuggestions({ link: played(cwd, gone) }).look({ nodeId: "studio", chatId: "c1", project: "/shop", folder: cwd, online: true, level: "admin", agent: "", key: "k" }, ask, spot(s).word);
  const src: Ask = { k: "folder", dir: "src", head: "src/" }, top: Ask = { k: "folder", dir: "", head: "./" }, names: Ask = { k: "names" };
  const offered = async (cwd: string, s: string, ask: Ask) => { const r = await look(cwd, s, ask); assert.ok(r.ok, why(r)); return puts(s, r.value); };
  assert.deepEqual(await offered(MAIN, "src/|", src), ["src/rules/", "src/basket.ts"]);
  assert.deepEqual(await offered(tidy, "src/t|", src), ["src/tidy.ts"]);
  assert.deepEqual([await offered(MAIN, "./|", top), await offered(MAIN, "./.|", top)], [["./src/", "./tests/"], ["./.claude/", "./.gitignore"]], "ignored ones never, hidden ones after their dot");
  assert.deepEqual(await offered(MAIN, "basket|", names), ["BasketTotal", "basketFixture", "src/basket.ts", "tests/basket.ts"], "a name in two folders comes with its folder");
  assert.deepEqual(await offered(tidy, "tidy|", names), ["tidy.ts"]);
  assert.ok(!asked.slice(-6).some((p) => p.includes("symbols")), "names in code aren't asked for a worktree");
  assert.equal(why(await look(tidy, "src/|", src, true)), "wrong_folder");
  assert.deepEqual((await offered(MAIN, "/|", { k: "commands" })).filter((c) => !c.includes(":")), ["/compact", "/ship", "/tidy-up"], "/goal is the dashboard's own");
  assert.deepEqual(await offered(tidy, "/|", { k: "commands" }), ["/compact", "/tidy-up"], "the project's and the plugins' are the main checkout's");
  assert.ok(!asked.some((p) => p.includes("complete/paths")));
  for (const a of said.filter((x) => x.status === 403)) assert.match(String(a.body.error), new RegExp(`access \\(${a.level}\\)`));
});

test("one press asks this chat's desktop only, by reading, and of the message only a folder leaves", async () => {
  const d = demo(A.path);
  assert.deepEqual(puts("my secret src/ru|", await d.found("my secret src/ru|")), ["src/rules/"]);
  assert.deepEqual(puts("look at onlyh|", await d.found("look at only-h|")), []);
  assert.deepEqual(puts("look at only-h|", await d.found("look at only-h|")), ["only-here.ts"]);
  assert.ok(d.world.traffic.every((t) => t.method === "GET" && t.nodeId === IDS.studio), "nothing on Laptop, where the same id is another chat");
  assert.ok(!/secret|only|=ru|src%2Fru/.test(d.world.traffic.map((t) => t.path).join()), "neither the message nor the start of the name");
  assert.equal(sayAsk({ k: "folder", dir: "src", head: "src/" }, "Shop", "Studio"), "Look in src/ on Studio, Shop");
});

test("access and agent decide what may be asked, and what isn't there is said", async () => {
  const d = demo(), ask = (s: string, o: Partial<ChatView>) => { const a = askFor(spot(s), d.gate(o)); return a && typeof a === "object" ? a.k : a; };
  const level = (l: "run" | "work") => ({ desktop: { rights: { level: l } } });
  assert.deepEqual([ask("/|", {}), ask("/|", level("work")), ask("src/|", level("work")), ask("src/|", level("run")), ask("addI|", level("run"))], ["commands", "level", "folder", "level", null]);
  assert.deepEqual([ask("/|", { mode: { who: { agent: "codex" } } }), ask("/|", { mode: { who: null } }), ask("src/|", { link: "offline" }), ask("~/x|", {})], ["agent", null, "offline", "outside"]);
  for (const o of [{ access: "read" }, { access: "received" }, { received: "team" }, { busy: "send" }, { held: { reason: "" } }, { draft: { text: "x", unsure: {} } }, { cards: [1] }, { link: "away" }, { chat: null }, { desktop: null }, ...["device-run:7", "team:x", "mirror:n1", "something_new", "", null, undefined].map((origin) => ({ chat: { project: "/shop", cwd: MAIN, origin } })), { chat: { project: "/shop", cwd: MAIN, origin: "dashboard", device: {} } }, { chat: { project: "/shop", cwd: MAIN, origin: "dashboard", device: null, team: {} } },
    ...[{}, { device: null }, { team: null }, { device: null, team: {} }].map((more) => ({ chat: { project: "/shop", cwd: MAIN, origin: "bridge", ...more } }))]) assert.equal(gateOf({ ...d.view, ...o }), null, JSON.stringify(o));
  assert.ok(gateOf({ ...d.view, chat: { project: "/shop", cwd: MAIN, origin: "bridge", device: null, team: null } }), "an editor's chat the bridge took over, by its own word");
  // Lowered at the desktop, and this phone hasn't heard yet.
  d.world.desktop(IDS.studio).setLevel("work");
  assert.equal(why(await d.look("/|")), "level");
  assert.ok(!d.world.traffic.some((t) => t.path.includes("commands")));
  d.studio.commands = [{ name: "ok", scope: "user" }, { name: "two words", scope: "user" }, { name: "b\u202ead", scope: "user" }, null, 7];
  d.world.desktop(IDS.studio).setLevel("admin");
  assert.deepEqual(puts("/|", await d.found("/|")), ["/ok"]);
  d.studio.commands = "none";
  assert.equal(why(await d.look("/|")), "unread");
});

test("a chat, folder or branch that moved is refused, before the answer and while it is read", async () => {
  const cases: [string, (d: ReturnType<typeof demo>) => void, string][] = [
    ["moved before", (d) => d.studio.rows.set(d.chatId, { cwd: MAIN }), "moved"],
    ["moved while it is read", (d) => d.studio.soon.push({ in: 3, act: () => d.studio.rows.set(d.chatId, { cwd: MAIN }) }), "moved"],
    ["the worktree took another branch meanwhile", (d) => d.studio.soon.push({ in: 3, act: () => d.studio.trees.set("/shop", [main, { ...A, branch: "wt/b" }]) }), "wrong_folder"],
    ["the worktree is gone", (d) => d.studio.trees.set("/shop", [main]), "gone"],
    ["on no branch", (d) => d.studio.trees.set("/shop", [main, { ...A, branch: "", detached: true }]), "detached"],
    ["the agent went on elsewhere", (d) => d.studio.rows.set(d.chatId, { cwd: A.path, work_cwd: MAIN }), "two"],
    ["a teammate's", (d) => d.studio.rows.set(d.chatId, { cwd: A.path, origin: "team:x" }), "origin"],
    ["forgotten meanwhile", (d) => d.studio.soon.push({ in: 3, act: () => d.engine.forget(IDS.studio) }), "late"],
    ["in the background meanwhile", (d) => d.studio.soon.push({ in: 3, act: () => d.engine.pause() }), "late"],
    ["another desktop forgotten", (d) => d.studio.soon.push({ in: 3, act: () => d.engine.forget(IDS.laptop) }), "ok"],
    ["unpaired there", (d) => d.world.desktop(IDS.studio).removeDevice(), "removed"],
    ["not answering", (d) => { d.world.down.add("lan"); }, "offline"],
  ];
  for (const [name, act, want] of cases) { const d = demo(A.path); act(d); assert.equal(why(await d.look("src/|")), want, name); }
  const old = demo();
  old.world.desktop(IDS.studio).lacks.add("complete");
  const f = await old.found("addI|");
  assert.deepEqual([f.left, puts("addI|", f)], [["names"], []]);
  assert.match(sayFound(f, 0, "Shop"), /Nothing in Shop fits\. File names only/);
});

test("a folder or a name that points elsewhere is never asked for nor offered", async () => {
  const d = demo(A.path), sent = () => d.world.traffic.length, n = sent();
  const asks: [string, string, string][] = [["../x", "../x/", "../x/"], ["/etc", "/etc/", "/etc/"], ["..", "src/", "src/"], ["src", "src/", "docs/"], [".git", ".git/", ".git/"], ["src/../..", "src/../../", "src/../../"]];
  for (const [dir, head, word] of asks) assert.equal(why(await d.engine.look(d.gate(), { k: "folder", dir, head }, word)), "odd", dir);
  assert.equal(sent(), n, "nothing left the phone");
  const answer = (over: Record<string, unknown>) => createComposerSuggestions({ link: { async request(r) { const got = await d.world.link.request(r); return r.path.includes("files/tree") ? { ...got, body: { ...(got.body as object), ...over } } : got; } } });
  const look = (over: Record<string, unknown>, s: string) => { const x = spot(s), ask = askFor(x, d.gate()); assert.ok(ask && typeof ask === "object"); return answer(over).look(d.gate(), ask, x.word); };
  assert.equal(why(await look({ dir: "docs" }, "src/|")), "wrong_folder");
  assert.equal(why(await look({ root: MAIN }, "src/|")), "wrong_folder");
  const odd = await look({ dirs: ["..", ".", "a/b"], leaves: [".ok", "../up"] }, "src/.|");
  assert.deepEqual(odd.ok && odd.value.entries.map((e) => e.name), [".ok"]);
  const files = await look({ files: ["/etc/name.ts", "../name.ts", "a/../name.ts", "~/name.ts", "a/name.ts"] }, "name|");
  assert.deepEqual(files.ok && files.value.files, ["a/name.ts"]);
  assert.ok(!d.world.traffic.some((t) => /symbols|prefix=/.test(t.path)), "names in code only for the main checkout");
});

test("a long list is read in pieces, says what it leaves out, and one that is too long isn't used", async () => {
  const d = demo(), many = (n: number, name = "part") => Array.from({ length: n }, (_, i) => `src/${name}${i}.ts`);
  let turns = 0, on = true;
  const count = () => { if (on) { turns++; setImmediate(count); } };
  d.studio.checkouts.set(MAIN, { files: [...many(60_000), "src/x-party.ts"], names: Array.from({ length: 20_000 }, (_, i) => ({ name: `other${i}`, file: "src/a.ts" })) });
  count();
  const got = await d.found("part|");
  on = false;
  assert.deepEqual([got.files.length, got.left], [300, ["cut", "most"]]);
  assert.ok(turns > 30, "room for a letter in between");
  assert.match(sayFound(got, 24, "Shop"), /every name.*There are more/);
  d.studio.checkouts.set(MAIN, { files: many(100_001) });
  assert.equal(why(await d.look("part|")), "big");
  assert.equal(why(await d.look("src/|")), "big");
  d.studio.commands = Array.from({ length: 100_001 }, () => ({ name: "x", scope: "user" }));
  assert.equal(why(await d.look("/|")), "big");
  d.studio.checkouts.set(MAIN, { files: ["src/a.ts", 7 as unknown as string] });
  assert.equal(why(await d.look("src|")), "unread");
});

/** A composer as #62 has it: the draft, the field's box, and the list over both. */
function composer(d: ReturnType<typeof demo>) {
  let view: ChatView = d.view, hold: (() => void) | null = null;
  const sets: string[] = [], box = createBox();
  const chat = { getSnapshot: () => view, setDraft(text: string) { if (view.busy) return; sets.push(text); view = { ...view, draft: { text } }; box.drawn(text); } };
  const engine = { look: async (...a: Parameters<typeof d.engine.look>) => { const r = await d.engine.look(...a); await new Promise<void>((ok) => { if (hold) hold = ok; else ok(); }); return r; } };
  const s = createSuggester({ engine, chat, box });
  const move = (start: number, end = start) => box.moved({ nativeEvent: { selection: { start, end } } } as Parameters<typeof box.moved>[0]);
  const type = (text: string) => { const b = at(text.includes("|") ? text : `${text}|`); box.typed(b.text); chat.setDraft(b.text); move(b.start); s.now(gateOf(view), box.get() && readSpot(box.get()!)); };
  const now = () => { const b = box.get(), g = gateOf(view); assert.ok(b && g); const x = readSpot(b); assert.ok(x); return { g, x }; };
  const press = () => { const { g, x } = now(), ask = askFor(x, g); assert.ok(ask && typeof ask === "object"); return s.look(g, x, ask); };
  const options = () => { const l = s.get(); return optionsFrom(now().x, [], l?.state === "found" ? l.found : null); };
  return { s, box, sets, type, move, press, now, options, set: (o: Partial<ChatView>) => { view = { ...view, ...o }; s.now(gateOf(view), box.get() && readSpot(box.get()!)); }, text: () => view.draft.text,
    slow() { hold = () => undefined; }, async answer() { for (let i = 0; i < 30; i++) await new Promise((ok) => setImmediate(ok)); const h = hold; hold = null; h?.(); } };
}

test("a suggestion goes in on a press, in its place, once, and the rest of the message stays", async () => {
  const d = demo(), c = composer(d), before = d.world.traffic.length;
  c.type("Fix src/ba| and tell me");
  assert.equal(d.world.traffic.length, before, "typing asks nothing");
  await c.press();
  const { g, x } = c.now(), [o] = c.options();
  assert.equal(o?.put, "src/basket.ts");
  assert.deepEqual(c.s.take(g, x, o!), { text: "Fix src/basket.ts and tell me", caret: 17 });
  assert.deepEqual([c.box.get()?.start, c.s.get(), c.s.take(g, x, o!), c.text()], [17, null, null, "Fix src/basket.ts and tell me"], "a second press on the same row does nothing");
  assert.ok(d.world.traffic.every((t) => t.method === "GET"), "nothing is sent, queued or uploaded");
});

test("an answer or a press for something that changed does nothing", async () => {
  const late: [string, (c: ReturnType<typeof composer>) => void][] = [
    ["another letter", (c) => c.type("src/bas|")], ["the caret moved", (c) => c.move(3)], ["text selected", (c) => c.move(0, 6)], ["the draft was sent", (c) => c.set({ draft: { text: "" } })],
    ["held", (c) => c.set({ held: { reason: "elsewhere" } })], ["maybe sent", (c) => c.set({ draft: { text: "src/ba", unsure: { at: 1 } } })], ["being sent", (c) => c.set({ busy: "send" })], ["a card waits", (c) => c.set({ cards: [1] })],
    ["another folder", (c) => c.set({ chat: { project: "/shop", cwd: A.path, origin: "dashboard" } })], ["another project", (c) => c.set({ chat: { project: "/blog", cwd: MAIN, origin: "dashboard" } })], ["another branch", (c) => c.set({ chat: { project: "/shop", cwd: MAIN, branch: "fix/x", origin: "dashboard" } })], ["less access", (c) => c.set({ desktop: { rights: { level: "work" } } })],
    ["offline", (c) => c.set({ link: "offline" })], ["in the background", (c) => c.set({ link: "away" })], ["the same chat on the other desktop", (c) => c.set({ nodeId: IDS.laptop })],
  ];
  for (const [name, act] of late) {
    const c = composer(demo());
    c.type("src/ba|");
    c.slow();
    const p = c.press();
    act(c);
    const text = c.text();
    await c.answer(); await p;
    assert.deepEqual([c.s.get(), c.text()], [null, text], `${name}, before the answer`);
    const k = composer(demo());
    k.type("src/ba|");
    await k.press();
    const { g, x } = k.now(), o = k.options()[0]!, n = k.sets.length;
    act(k);
    const sets = k.sets.length;
    assert.deepEqual([k.s.take(g, x, o), k.sets.length], [null, sets], `${name}, before the press`);
    assert.ok(sets - n <= 1);
  }
});

test("the same word may go on under its answer, and the caret is known or nothing is offered", async () => {
  const c = composer(demo());
  c.type("see src/b| x");
  await c.press();
  c.type("see src/ba| x");
  assert.deepEqual([c.s.get()?.state, c.options().map((o) => o.put)], ["found", ["src/basket.ts"]]);
  c.type("see src/a| x");
  assert.equal(c.s.get(), null);
  const b = createBox(), move = (start: number, end = start) => b.moved({ nativeEvent: { selection: { start, end } } } as Parameters<typeof b.moved>[0]);
  b.drawn("ab cd");
  move(2);
  b.typed("abx cd");
  assert.deepEqual(b.get(), { text: "abx cd", start: 3, end: 3 }, "from what stands behind it, before the field says so");
  b.typed("abx cD");
  assert.equal(b.get(), null, "changed further on: unknown until the field says where");
  move(6); b.drawn("abx cD"); b.drawn(""); move(0);
  assert.deepEqual(b.get(), { text: "", start: 0, end: 0 }, "emptied by a send");
});
