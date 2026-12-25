/**
 * node --test contract/terminals/terminals.check.ts
 *
 * T01 holds the numbers and names against the bridge's own source in this repository, which is the
 * same for terminals.py and term_stream.py at 89bc66d1. The rest is behaviour over the mock.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { atCursor, badLine, CHANNEL, CLOSE, createAttached, createTerminalsClient, createTyping, ctrlText, HISTORY, inTarget, isAt, keyText, MAX_TERMINALS, namesOf, REPLAY_BYTES, Screen, sayPhase, sendProtected, TERMINAL_ROUTES, textOf, TRIES, typed, whoAsks, type Attached, type Target, type StreamEvents, type TerminalResult, type TerminalStreams, type Timer } from "../../shared/terminals/index.ts";
import { IDS, manualClock } from "../mock/index.ts";
import { checkoutAt, createTerminalsDemo } from "./mock.ts";

const YES = { confirmed: true } as const, SIZE = { cols: 40, rows: 12 };
const WT = checkoutAt("/shop", "wt/checkout").path, SHOP = checkoutAt("/shop", "main", true).path;
const val = <T>(r: TerminalResult<T>): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const kind = (r: { ok: boolean; problem?: { kind: string } }) => (r.ok ? "ok" : r.problem!.kind);
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

/** Time by hand: `step` runs what is due. */
function hand(): Timer & { step(ms: number): Promise<void> } {
  let now = 0;
  const due = new Set<{ at: number; fn: () => void }>();
  return {
    after(ms, fn) { const t = { at: now + ms, fn }; due.add(t); return () => { due.delete(t); }; },
    async step(ms) {
      const end = now + ms;
      for (;;) {
        const t = [...due].filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!t) break;
        due.delete(t); now = t.at; t.fn(); await settle();
      }
      now = end;
    },
  };
}
function demo() {
  const d = createTerminalsDemo({ clock: manualClock(), latencyMs: 0 }), timer = hand();
  const at = (id: string) => ({ c: createTerminalsClient(d.world.link, id, d.streams), there: d.terminals.get(id)!, desk: d.world.desktop(id) });
  const posts = () => d.world.traffic.filter((r) => r.method === "POST");
  return { ...d, timer, posts, studio: at(IDS.studio), laptop: at(IDS.laptop) };
}
const shown = (a: Attached) => a.get().shot.rows.map(textOf).join("\n").trimEnd();
async function opened(d: ReturnType<typeof demo>, side: "studio" | "laptop" = "laptop", at?: Target) {
  const { c, there } = d[side], made = val(await c.create(at ?? val(await c.target("/shop", WT)), SIZE, YES));
  const a = createAttached(d.streams, { nodeId: c.nodeId, id: made.id, ...SIZE }, { timer: d.timer });
  a.room(SIZE); a.attach();
  await settle();
  assert.equal(a.get().phase.k, "live");
  return { a, made, t: there.all.get(made.id)! };
}

test("T01 the numbers and routes are the bridge's own", () => {
  const src = (f: string) => readFileSync(new URL(`../../bridge/${f}`, import.meta.url), "utf8"), terms = src("terminals.py"), stream = src("term_stream.py"), peer = src("node_peer.py");
  const num = (n: string) => Number(new RegExp(`^${n} = (\\d+)`, "m").exec(terms)?.[1]);
  assert.deepEqual({ exited: num("EXITED"), unreachable: num("UNREACHABLE"), refused: num("REFUSED"), gone: num("GONE") }, CLOSE);
  assert.equal(num("MAX_TERMS"), MAX_TERMINALS);
  assert.match(terms, /^REPLAY = 256 \* 1024$/m); assert.equal(REPLAY_BYTES, 256 * 1024);
  assert.match(stream, /channel == 0x00:\s+t\.write/); assert.match(stream, /channel == 0x01:/); assert.deepEqual(CHANNEL, { keys: 0, control: 1 });
  assert.ok(stream.includes('{"type":"replay"}') && stream.includes('{"type":"live"}'));
  const work = /_WORK = \[([\s\S]*?)\n\]/.exec(peer)![1]!, run = /_RUN = \[([\s\S]*?)\n\]/.exec(peer)![1]!;
  assert.ok(/\|terminals\|/.test(work) && /\|terminals\(\/\.\*\)\?\|/.test(work) && !run.includes("terminals"));
  assert.ok(TERMINAL_ROUTES.every((r) => r.level === "work"));
  for (const f of ["id", "project", "branch", "home", "cwd", "cwd_rel", "where", "title", "shell", "cols", "rows", "created", "alive", "venv", "attached", "by"]) assert.ok(terms.includes(`"${f}":`), f);
});

test("T02 looking opens nothing, and only one yes opens one, in exactly that folder", async () => {
  const d = demo(), { c, there } = d.laptop;
  val(await c.list()); const at = val(await c.target("/shop", WT));
  assert.equal(d.posts().length, 0); assert.equal(d.opens.length, 0);
  assert.equal(kind(await c.create(at, SIZE, {} as typeof YES)), "invalid");
  const [one, two] = await Promise.all([c.create(at, SIZE, YES), c.create(at, SIZE, YES)]);
  assert.deepEqual([kind(one), kind(two)], ["ok", "invalid"], "a double tap is one");
  assert.deepEqual(d.posts().map((r) => r.body), [{ project: "/shop", branch: "wt/checkout", cwd_rel: "/.worktrees/shop/wt-checkout", ...SIZE }]);
  assert.deepEqual([val(one).cwd, val(one).doubt, there.live().length], [WT, null, 1]);
  assert.equal(val(await c.create({ k: "home", nodeId: IDS.laptop }, SIZE, YES)).cwd, "/home/you");
  assert.equal(kind(await d.studio.c.create(at, SIZE, YES)), "invalid", "another desktop's folder");
  assert.equal(kind(await createTerminalsClient(d.world.link, IDS.laptop).create(at, SIZE, YES)), "unavailable", "no stream in this app");
});

test("T03 a worktree that went, or changed branch, never becomes the main checkout", async () => {
  const d = demo(), { c, there } = d.laptop, at = val(await c.target("/shop", WT));
  there.switchBranch(WT, "wt/other");
  assert.equal(kind(await c.create(at, SIZE, YES)), "moved");
  const now = val(await c.target("/shop", WT));
  there.before("POST terminals", () => there.removePlace("/shop", "wt/other"));
  assert.equal(kind(await c.create(now, SIZE, YES)), "moved", "gone between the look and the start");
  assert.equal(there.live().length, 0);
  const tidy = val(await c.target("/shop", checkoutAt("/shop", "wt/tidy").path));
  there.before("POST terminals", () => there.switchBranch(tidy.path, "wt/new"));
  assert.match(val(await c.create(tidy, SIZE, YES)).doubt ?? "", /wt\/new/);
  assert.equal(kind(await c.target("/shop", `${WT}/src`)), "moved");
});

test("T04 a lost answer is settled by a person, and nothing is sent twice", async () => {
  const d = demo(), { c, there } = d.studio, at = val(await c.target("/shop", SHOP));
  d.world.lose("reply");
  assert.equal(kind(await c.create(at, SIZE, YES)), "uncertain");
  assert.equal(kind(await c.create(at, SIZE, YES)), "unsettled"); assert.equal(d.posts().length, 1);
  const found = val(await c.look());
  assert.equal(found.length, 1, "the new one, and not the desktop's own that was there"); assert.equal(there.live().length, 2);
  c.settle();
  d.world.lose("request");
  assert.equal(kind(await c.create(at, SIZE, YES)), "uncertain");
  assert.deepEqual(val(await c.look()), []); assert.ok(c.unsettled(), "looking alone doesn't settle it");
  c.settle();
  // Closing.
  const t = found[0]!;
  assert.equal(kind(await c.close(t, {} as typeof YES)), "invalid");
  d.world.lose("request");
  assert.equal(kind(await c.close(t, YES)), "uncertain"); assert.ok(val(await c.list()).some((x) => x.id === t.id), "it is still there");
  d.world.lose("reply");
  assert.equal(kind(await c.close(t, YES)), "uncertain"); assert.ok(!val(await c.list()).some((x) => x.id === t.id));
  assert.equal(val(await c.close(t, YES)), "gone");
});

test("T05 names, owners and refusals", async () => {
  const d = demo(), { c, there, desk } = d.laptop, at = val(await c.target("/shop", WT));
  there.openThere({ path: WT, project: "/shop", branch: "wt/checkout" });
  assert.deepEqual(val(await c.list()), [], "at work the desktop's own aren't listed");
  val(await c.create(at, SIZE, YES)); val(await c.create(at, SIZE, YES));
  const two = val(await c.list()), names = [...namesOf(two).values()];
  assert.equal(new Set(names).size, 2); assert.ok(names.every((n) => /^zsh #[0-9a-f]{4}$/.test(n))); assert.ok(two.every((t) => inTarget(t, at)));
  d.studio.there.openThere({ path: WT }, "Tablet");
  assert.deepEqual(val(await d.studio.c.list()).map((t) => t.by), ["", "Tablet"]);
  while (there.live().length < MAX_TERMINALS) there.openThere({ path: WT });
  assert.equal(kind(await c.create(at, SIZE, YES)), "declined");
  there.old = true; assert.equal(kind(await c.list()), "unavailable"); there.old = false;
  desk.setLevel("run");
  const n = d.posts().length;
  assert.equal(kind(await c.list()), "access"); assert.equal(kind(await c.create(at, SIZE, YES)), "access"); assert.equal(d.posts().length, n);
  d.world.impostors.add(IDS.laptop); assert.equal(kind(await c.create(at, SIZE, YES)), "wrong_machine");
});

test("T06 attach, type, resize, leave and come back to the same screen", async () => {
  const d = demo(), { a, t } = await opened(d);
  assert.deepEqual(t.sizes, [SIZE]);
  assert.ok(a.line("ls")); await d.timer.step(100);
  assert.match(shown(a), /\$ ls\nsrc  tests  README\.md/);
  assert.deepEqual(t.keys, ["ls\r"]);
  a.room({ cols: 30, rows: 8 }); await settle(); assert.deepEqual(t.sizes.at(-1), { cols: 30, rows: 8 });
  a.detach();
  assert.equal(a.type("x"), false); assert.equal(a.line("ls"), false); assert.equal(a.key("enter"), false);
  assert.ok(t.wire.alive, "leaving ends nothing"); assert.equal(t.watchers.size, 0);
  t.print("while away\r\n");
  a.attach(); await settle();
  assert.match(shown(a), /README\.md[\s\S]*while away/); assert.equal(shown(a).match(/README/g)!.length, 1, "a new screen, not the old one twice");
  assert.equal(t.keys.length, 1, "nothing was typed again");
  a.line("exit"); await settle();
  assert.deepEqual(a.get().phase, { k: "ended", why: "exited" });
  const n = d.opens.length; a.attach(); assert.equal(d.opens.length, n);
});

test("T07 a dropped link isn't an ended shell; keys near it are doubted, never repeated", async () => {
  const d = demo(), { a, t } = await opened(d);
  for (const [when, had] of [["before", 0], ["after", 1]] as const) {
    t.keys.length = 0;
    d.dropOnKeys(when); assert.ok(a.line("help"));
    assert.equal(a.get().phase.k, "waiting"); assert.ok(a.get().unsure && a.get().old); assert.equal(a.line("help"), false);
    assert.match(sayPhase(a.get().phase, "Laptop")!.text, /goes on there/);
    await d.timer.step(5000);
    assert.equal(a.get().phase.k, "live"); assert.equal(a.get().unsure, true, "said until a person looked"); assert.equal(t.keys.length, had);
    a.seen(); assert.equal(a.get().unsure, false);
  }
  a.line("ls"); await d.timer.step(6000); d.laptop.there.drop(); assert.equal(a.get().unsure, false, "those arrived long ago");
  await d.timer.step(20_000);
  // It gives up after a while, and a person may go on.
  d.world.down.add("tailscale"); const n = d.opens.length; d.laptop.there.drop(); await d.timer.step(60_000);
  assert.equal(a.get().phase.k, "lost"); assert.equal(d.opens.length - n, TRIES);
  d.world.down.clear(); a.attach(); await settle(); assert.equal(a.get().phase.k, "live");
});

test("T08 what the desktop decides ends the trying: access, removal, a restart, another machine", async () => {
  const ends = async (act: (d: ReturnType<typeof demo>) => void) => { const d = demo(), { a } = await opened(d); act(d); await d.timer.step(10_000); const n = d.opens.length; await d.timer.step(60_000); assert.equal(d.opens.length, n, "no more tries"); return a.get().phase; };
  assert.deepEqual(await ends((d) => { d.laptop.desk.restart(); }), { k: "ended", why: "gone" });
  for (const [act, want] of [[(d) => d.laptop.desk.setLevel("run"), "access"], [(d) => d.laptop.desk.removeDevice(), "refused"], [(d) => d.laptop.desk.setNetwork("lan"), "refused"],
    [(d) => { d.world.impostors.add(IDS.laptop); d.laptop.there.drop(); }, "wrong_machine"]] as [(d: ReturnType<typeof demo>) => void, string][]) {
    const p = await ends(act); assert.equal(p.k === "refused" && p.problem.kind, want);
  }
  // An admin phone that is lowered loses the desktop's own terminal, not its own.
  const d = demo(), own = d.studio.there.live()[0]!, a = createAttached(d.streams, { nodeId: IDS.studio, ...own.wire }, { fit: false, timer: d.timer });
  a.room({ cols: 30, rows: 8 }); a.attach(); await settle();
  assert.equal(a.get().phase.k, "live"); assert.deepEqual(own.sizes, [], "another window shows it: its size stays"); assert.deepEqual(a.get().size, { cols: 80, rows: 24 });
  a.setFit(true); await settle(); assert.deepEqual(own.sizes, [{ cols: 30, rows: 8 }]);
  d.studio.desk.setLevel("work"); await d.timer.step(5000); assert.deepEqual(a.get().phase, { k: "ended", why: "gone" });
});

test("T09 output is only drawn: no answer, title, link or clipboard comes of it, and it is bounded", async () => {
  const d = demo(), { a, t } = await opened(d);
  a.line("tricks"); await d.timer.step(100);
  assert.match(shown(a), /a word +back done/); assert.doesNotMatch(shown(a), /title|example|c3Vy|\u202e/); assert.deepEqual(t.keys, ["tricks\r"], "the questions got no answer");
  a.line("long"); await d.timer.step(100);
  assert.ok(a.get().shot.rows.length <= HISTORY + 200 + SIZE.rows); assert.match(shown(a), /line 3000 of 3000/);
  const s = new Screen(20, 4);
  s.write(new Uint8Array(300_000).fill(0x31).map((_, i) => (i === 0 ? 0x1b : i === 1 ? 0x5d : 0x31)));
  assert.equal(s.shot().rows.map(textOf).join(""), "", "a title without an end shows nothing");
});

test("T10 the screen", () => {
  const e = "\x1b[", put = (text: string, cols = 10, rows = 4) => { const s = new Screen(cols, rows); s.write(new TextEncoder().encode(text)); return s; };
  const rows = (s: Screen) => s.shot().rows.map(textOf);
  assert.deepEqual(rows(put("0123456789ab\r\nx")), ["0123456789", "ab", "x", ""]);
  assert.deepEqual(rows(put(`one\r\ntwo\r\nthree${e}2;2H${e}K!${e}1;1H${e}L`)), ["", "one", "t!", "three"]);
  assert.deepEqual(rows(put(`1\r\n2\r\n3\r\n4${e}2;3r${e}3;1H\nz`)), ["1", "3", "z", "4"], "a scrolled part");
  assert.deepEqual(rows(put(`abcdef${e}3G${e}2P${e}@`)), ["ab ef", "", "", ""]);
  assert.deepEqual(rows(put(`home${e}?1049hfull${e}?1049l!`)), ["home!", "", "", ""]);
  assert.deepEqual(rows(put("\x1b(0lqk\x1b(B 日本e\u0301", 12, 1)), ["┌─┐ 日本e\u0301"]);
  assert.deepEqual(rows(put("ab日", 3, 2)), ["ab", "日"]);
  const cut = new Screen(8, 1); for (const b of new TextEncoder().encode("é日😀")) cut.write(Uint8Array.of(b)); assert.deepEqual(rows(cut), ["é日😀"]);
  assert.deepEqual(rows(put("\xff", 4, 1)).length, 1); const broken = new Screen(8, 1); broken.write(Uint8Array.of(0xe6, 0x41, 0xc0, 0x42)); assert.deepEqual(rows(broken), ["\ufffdA\ufffdB"]);
  const s = put(`${e}1;31mred${e}0m ${e}38;2;1;2;3mx${e}48:5:200my${e}0m`).shot().rows[0]!.runs;
  assert.deepEqual(s.map((r) => [r.text, r.style.fg, r.style.bg, r.style.bold]), [["red", 1, null, true], [" ", null, null, false], ["x", "#010203", null, false], ["y", "#010203", 200, false]]);
  // Rows move into the history and back when the keyboard comes and goes.
  const k = put("1\r\n2\r\n3\r\n4$"); k.resize(10, 2); assert.deepEqual([k.shot().cursor, rows(k)], [{ row: 3, col: 2 }, ["1", "2", "3", "4$"]]); k.resize(10, 4); assert.deepEqual([k.shot().cursor, rows(k)], [{ row: 3, col: 2 }, ["1", "2", "3", "4$"]]);
  assert.equal(k.shot(), k.shot()); const was = k.shot().rows; k.write(Uint8Array.of(0x21)); assert.deepEqual(k.shot().rows.map((r, i) => r === was[i]), [true, true, true, false], "only the row that changed is new");
  const c = atCursor(put("a日b").shot().rows[0]!, 3); assert.deepEqual([c.before.map((r) => r.text), c.cell.text, c.after.length], [["a日"], "b", 0]);
  const past = atCursor(put("ab").shot().rows[0]!, 4); assert.deepEqual([past.before.map((r) => r.text), past.cell.text], [["ab", "  "], " "]);
});

test("T11 keys and lines", async () => {
  assert.deepEqual([keyText("up"), keyText("up", true), keyText("enter"), keyText("back-tab"), keyText("page-down")], ["\x1b[A", "\x1bOA", "\r", "\x1b[Z", "\x1b[6~"]);
  assert.deepEqual([ctrlText("c"), ctrlText("D"), ctrlText("["), ctrlText(" "), ctrlText("é"), ctrlText("ab")], ["\x03", "\x04", "\x1b", "\0", null, null]);
  assert.deepEqual([badLine("git status"), badLine("a\nb"), badLine("a\x1b[2J"), badLine("a\u202eb"), badLine("x".repeat(5000))], [null, "break", "control", "control", "long"]);
  assert.deepEqual([typed("gti", "git"), typed("ab", "abc"), typed("ab", ""), typed("", "é日")], [{ back: 2, text: "it" }, { back: 0, text: "c" }, { back: 2, text: "" }, { back: 0, text: "é日" }]);
  const d = demo(), { a, t } = await opened(d);
  assert.equal(a.line("ls\nexit"), false); assert.deepEqual(t.keys, []);
  a.line("full"); await d.timer.step(100); assert.ok(a.get().shot.full); a.key("up"); await d.timer.step(100); assert.match(shown(a), /key "\\u001bOA"/); a.type("q"); await d.timer.step(100); assert.ok(!a.get().shot.full);
  a.line("wait"); a.ctrl("c"); assert.deepEqual(t.keys.slice(-2), ["wait\r", "\x03"]); assert.ok(t.wire.alive);
});

test("T12 late events of another connection change nothing, and keys go only to their own", () => {
  // The worst native module: it goes on calling after close(), and still takes keys.
  const made: { nodeId: string; path: string; on: StreamEvents; got: Uint8Array[]; closed: number }[] = [];
  const streams: TerminalStreams = { open(req, on) { const c = { ...req, on, got: [] as Uint8Array[], closed: 0 }; made.push(c); return { send(m) { c.got.push(m); return true; }, close() { c.closed++; } }; } };
  const keys = (i: number) => made[i]!.got.filter((m) => m[0] === CHANNEL.keys).map((m) => String.fromCharCode(...m.slice(1)));
  const live = (i: number, text: string) => { const { on } = made[i]!; on.opened(); on.control('{"type":"replay"}'); on.output(new TextEncoder().encode(text)); on.control('{"type":"live"}'); };
  const one = createAttached(streams, { nodeId: "a".repeat(32), id: "aaaaaaaaaaaa", ...SIZE }, { timer: hand() });
  one.attach(); live(0, "first"); one.detach();
  assert.equal(made[0]!.closed, 1); assert.equal(one.type("x"), false);
  one.attach(); assert.equal(one.type("x"), false, "not live yet");
  // The first connection speaks up while the second is connecting, and once it is live.
  live(0, "LATE"); assert.equal(one.get().phase.k, "connecting"); assert.equal(one.type("x"), false);
  live(1, "second"); live(0, "LATE"); made[0]!.on.ended({ why: "closed", code: CLOSE.exited, reason: "" });
  assert.equal(one.get().phase.k, "live"); assert.equal(shown(one), "second");
  // Another desktop with a terminal of the same id.
  const two = createAttached(streams, { nodeId: "b".repeat(32), id: "aaaaaaaaaaaa", ...SIZE }, { timer: hand() });
  two.attach(); live(2, "other"); one.type("1"); two.type("2");
  assert.deepEqual([keys(0), keys(1), keys(2)], [[], ["1"], ["2"]]); assert.deepEqual([shown(one), shown(two)], ["second", "other"]);
  assert.deepEqual(made.map((c) => c.nodeId[0] + c.path), ["a/node/term/aaaaaaaaaaaa?replay=1", "a/node/term/aaaaaaaaaaaa?replay=1", "b/node/term/aaaaaaaaaaaa?replay=1"]);
});

test("T13 a shell that started somewhere else is told, whatever the answer said", async () => {
  const d = demo(), { c, there } = d.studio, at = val(await c.target("/shop", WT)), rel = at.rel;
  // The folder is a link now: the desktop follows it, inside its own folders, and names where it went.
  there.links.set(rel, SHOP);
  assert.match(val(await c.create(at, SIZE, YES)).doubt ?? "", /started in .*\/shop, which isn't/);
  there.links.clear();
  // It said the right folder, and couldn't enter it.
  there.strays = "/srv/bridge";
  assert.match(val(await c.create(at, SIZE, YES)).doubt ?? "", /shell is in \/srv\/bridge/);
  assert.equal(val(await c.create(at, SIZE, YES)).doubt, null);
  assert.equal(d.opens.length, 0, "opening one shows none by itself");
  // The answer is lost, and it is in another place: still found, and not taken for the right one.
  there.links.set(rel, SHOP); d.world.lose("reply");
  assert.equal(kind(await c.create(at, SIZE, YES)), "uncertain");
  const n = d.posts().length, found = val(await c.look());
  assert.deepEqual([found.length, isAt(found[0]!, at), found[0]!.where], [1, false, "~/work/shop"]); assert.equal(d.posts().length, n);
  c.settle();
  // Listed twice, or not at all: nothing is asked for.
  there.places.get("/shop")!.push({ ...checkoutAt("/shop", "wt/checkout") });
  assert.equal(kind(await c.target("/shop", WT)), "declined"); assert.equal(kind(await c.create(at, SIZE, YES)), "declined");
  assert.equal(kind(await c.target("/shop", "")), "moved"); assert.equal(d.posts().length, n);
});

test("T14 letters typed directly go once, and little of them stays", () => {
  let now = 1000; const t = createTyping(() => now);
  assert.deepEqual([t.change("l"), t.change("ls")], [{ back: 0, text: "l" }, { back: 0, text: "s" }]);
  t.clear();
  assert.deepEqual(t.change("lsx"), { back: 0, text: "x" }, "the emptying hadn't reached the field yet"); t.clear(); now += 1000;
  assert.deepEqual(t.change("lsxy"), { back: 0, text: "lsxy" }, "it had, so this is new"); t.clear();
  assert.deepEqual(t.change("l"), { back: 0, text: "l" }, "a first letter that is the same again"); t.clear();
  t.change("ab"); t.clear(); assert.equal(t.backspace(), true); assert.deepEqual(t.change("a"), { back: 0, text: "" }, "that key went by itself");
  now += 1000; assert.equal(t.backspace(), false); assert.deepEqual(t.change(""), { back: 1, text: "" }); assert.equal(t.backspace(), false, "said after the change"); now += 100; assert.equal(t.backspace(), true);
});

test("T15 a protected line goes once, to what was shown, or not at all", async () => {
  const d = demo(), { c } = d.laptop, { a, t } = await opened(d), WORD = "made-up-words", yes = () => true, said = () => t.keys.filter((k) => k.includes(WORD)).length;
  const who = async () => val(await whoAsks(c, a))!;
  assert.deepEqual([(await who()).title, (await who()).atPrompt], ["zsh", true]);
  const early = await who(); a.line("ask"); await d.timer.step(100);
  const end = await sendProtected(c, a, WORD, early, yes);
  assert.ok(end.k === "changed" && end.now.title === "sudo" && !end.now.atPrompt, "sudo came up since"); assert.equal(said(), 0);
  const seen = await who();
  // Leaves the field, puts the app away, or the link goes, while it is looked at once more.
  let here = true; const left = sendProtected(c, a, WORD, seen, () => here); here = false; assert.equal((await left).k, "left");
  const cut = sendProtected(c, a, WORD, seen, yes); a.detach(); assert.equal((await cut).k, "left"); assert.equal((await whoAsks(c, a) as { value: unknown }).value, null);
  a.attach(); await settle(); assert.equal(a.get().phase.k, "live");
  assert.equal((await sendProtected(c, a, WORD, seen, yes)).k, "left", "another connection than the one shown"); assert.equal(said(), 0);
  assert.equal(kind(await whoAsks(d.studio.c, a)), "invalid", "another desktop");
  assert.equal((await sendProtected(c, a, `${WORD}\nls`, await who(), yes)).k, "bad"); assert.equal(said(), 0);
  assert.equal((await sendProtected(c, a, WORD, await who(), yes)).k, "sent"); await d.timer.step(100);
  assert.deepEqual([said(), t.keys.at(-1)], [1, `${WORD}\r`]); assert.ok(!JSON.stringify(a.get()).includes(WORD) && !shown(a).includes(WORD));
  const last = await who(); d.laptop.desk.setLevel("run"); await settle();
  assert.equal((await sendProtected(c, a, WORD, last, yes)).k, "left"); assert.equal(said(), 1);
});

test("T16 ending goes by desktop and id, and the desktop decides", async () => {
  const d = demo(), { c, there, desk } = d.laptop, other = there.openThere({ path: WT, project: "/shop", branch: "wt/checkout" }).wire, { made, t } = await opened(d);
  assert.equal(val(await c.close({ nodeId: IDS.laptop, id: other.id }, YES)), "gone"); assert.ok(other.alive, "not this phone's: nothing ended");
  const n = d.posts().length;
  assert.equal(kind(await d.studio.c.close({ nodeId: IDS.laptop, id: made.id }, YES)), "invalid"); assert.equal(kind(await c.close({ nodeId: IDS.laptop, id: "../x" }, YES)), "invalid"); assert.equal(d.posts().length, n);
  desk.setLevel("run"); assert.equal(kind(await c.close({ nodeId: IDS.laptop, id: made.id }, YES)), "access"); assert.ok(t.wire.alive);
  desk.setLevel("work"); assert.equal(val(await c.close({ nodeId: IDS.laptop, id: made.id }, YES)), "closed"); assert.ok(!t.wire.alive && other.alive);
});
