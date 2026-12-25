/**
 * node --test contract/views/views.check.ts
 *
 * samples.gen.ts and answers.json are the independent side: the desktop's own builder and handlers
 * wrote them. The sums are held to the dashboard's functions. The rest is behaviour, by an id each.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import type { NodeLink } from "../../shared/node/index.ts";
import * as desk from "../../shared/views/gen/dataview.ts";
import * as v from "../../shared/views/index.ts";
import { IDS, manualClock } from "../mock/index.ts";
import { bigSheet, createViewsDemo, ODD, VIEW_CHATS } from "./mock.ts";
import { SAMPLES, type SampleName } from "./samples.gen.ts";

interface Said { name: string; level: string; method: "GET" | "POST"; path: string; sent?: Record<string, any>; status: number; body: Record<string, any> }
const { answers } = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[] };
const said = (name: string): Said => { const a = answers.find((x) => x.name === name); assert.ok(a, `no answer recorded for "${name}"`); return a; };
const val = <T>(r: v.ViewsResult<T>): T => { assert.ok(r.ok, r.ok ? "" : JSON.stringify(r.problem)); return r.value; };
const why = (r: v.ViewsResult<unknown>) => (r.ok ? "ok" : "why" in r.problem ? `${r.problem.kind}/${r.problem.why}` : r.problem.kind);
const ev = <K extends SampleName>(name: K) => { const r = v.readView(SAMPLES[name]); assert.ok(r.ev, name); assert.deepEqual(r.short, [], name); return r.ev; };
const table = (name: SampleName) => ev(name) as v.TableEv, chart = (name: SampleName) => ev(name) as v.ChartEv;
const ask = (s: v.Sheet, q = "", sort: v.Sort | null = null) => v.show(s, { q, sort });
const S = IDS.studio, C = VIEW_CHATS.numbers, costs = SAMPLES.costs, A = "a".repeat(32), chatOf = (n: number) => n.toString(16).padStart(32, "0");

function played(name: string) {
  const link: NodeLink = { request: async (r) => (r.path === "/node/info" ? { status: 200, body: { id: A, level: "admin" } } : { status: said(name).status, body: said(name).body }) };
  return v.createViewsClient(link, A);
}
function demo() {
  const clock = manualClock(), { world, views } = createViewsDemo({ clock, latencyMs: 0 }), book = v.createViewsBook(world.link, clock.now);
  const writes = () => world.traffic.filter((r) => /view-save|delete/.test(r.path)).length;
  return { clock, world, book, writes, studio: world.desktop(S), files: views.get(S)!, at: () => book.get(S, C) };
}
const isWrite = (r: { path: string }) => /view-save|delete/.test(r.path);

// \u2500\u2500 The desktop's own view \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500

test("V01 every view the desktop builds is read whole", () => {
  for (const name of Object.keys(SAMPLES) as SampleName[]) {
    const got = JSON.parse(JSON.stringify(ev(name))) as Record<string, unknown>, want = JSON.parse(JSON.stringify(SAMPLES[name])) as Record<string, unknown>;
    if (got.view === "diff") for (const f of want.files as { new: string }[]) assert.equal(typeof f.new, "string");
    delete want.projection;                                     // says how it was asked for; nothing draws it
    if (got.view === "chart" && !want.outlook) delete got.outlook;
    if (got.view === "chart" && !want.annotations) { delete got.annotations; delete got.lines; }
    for (const s of (want.series ?? []) as { dashed?: boolean }[]) if (s.dashed === false) delete s.dashed;
    assert.deepEqual(got, want, name);
  }
});

test("V02 values, order, search and sums are the dashboard's", () => {
  for (const x of [0, -40, 1234.56, 0.005, 1e7, null, "x"]) for (const f of ["number", "money", "percent", "text"]) for (const c of ["", "EUR", "JPY", "ZZZ"]) for (const small of [false, true])
    assert.equal(v.say(x, f, c, small), desk.fmt(x, f, c, small), `${x} ${f} ${c} ${small}`);
  const t = table("costs"), big = v.sheetOf(v.readView(bigSheet(1500)).ev!);
  for (const s of [t, big]) for (const c of s.columns) for (const dir of [1, -1] as const) assert.deepEqual(v.order(s.rows, { key: c.key, dir }), desk.sorted(s.rows, c.key, dir), c.key);
  assert.deepEqual(t.rows.length && v.order(t.rows, { key: "due", dir: -1 }).at(-1)!.due, null, "blanks stay last");
  assert.equal(v.totalOf(ask(t), t.columns[1]!), desk.fmt(2107.06, "money", "EUR"));
  const some = ask(t, "shop", { key: "name", dir: 1 });
  assert.deepEqual(some.rows.map((r) => r.name), ["shop 9", "Shop 10"]); assert.equal(some.totals.cost, 1194.56); assert.equal(v.shownWords(some), "2 of 5 rows, by Project, low to high");
  assert.deepEqual(v.turn(v.turn(v.turn(null, "a"), "a"), "a"), null);
});

test("V03 a chart's drawing covers its marks, stands on zero and keeps time", () => {
  for (const name of ["builds", "change", "speed", "sprint", "memory", "savings"] as const) {
    const c = chart(name), p = v.plot(c, 360, 240), { left, top, width, height } = p.box, [lo, hi] = desk.domain(c);
    assert.deepEqual(p.yMarks.map((m) => m.text), desk.ticks(lo, hi, 5).map((m) => desk.fmt(m, c.format, c.currency, true)));
    assert.ok(p.y(lo) <= top + height + 0.01 && p.y(hi) >= top - 0.01, name);
    for (const m of p.xMarks) assert.ok(m.x >= 0 && m.x <= 360, name);
    for (let i = 0; i < c.points.length; i++) { assert.ok(p.x(i) >= left - 0.01 && p.x(i) <= left + width + 0.01); assert.equal(p.nearest(p.x(i)), i, name); }
    assert.ok(![...p.bars, ...p.lines, ...p.areas].some((s) => /NaN|Infinity/.test(s.d)), name);
  }
  const s = v.plot(chart("speed"), 360, 240);
  assert.ok(Math.abs((s.x(1) - s.x(0)) / (s.x(3) - s.x(0)) - 3 / 19) < 1e-9, "three days of nineteen");
  assert.equal(s.lines.filter((l) => l.dashed).length, 1); assert.equal(s.pins[0]!.series, 0);
  assert.deepEqual(v.pointRows(chart("change"), 0).at(-1), { label: "Total", value: desk.fmt(1460, "money", "EUR"), series: null });
  assert.equal(v.pointRows(chart("speed"), 1)[1]!.value, "no value");
  const many = { ...chart("builds"), points: Array.from({ length: 500 }, (_, i) => ({ x: `d${i}`, ok: i, bad: 1 })) }, size = v.perPage(many, 360), last = v.plot(many, 360, 240, 1, Math.ceil(500 / size) - 1);
  assert.ok(size > 5 && size < 30); assert.equal(last.nearest(1e6), 499); assert.ok(last.bars.length <= size * 2);
  const r = v.ring(chart("where"), 80); assert.equal(r.total, 20); assert.deepEqual(r.slices.map((x) => x.share), [62.5, 20, 17.5]);
});

test("V04 what a picture says is there in words too", () => {
  assert.match(v.chartWords(chart("speed"))[0]!, /^Median: from 420 at .* to 340 at .*, highest 420 .*, lowest 340/);
  const flow = ev("checkout") as v.FlowEv, all = v.steps(flow);
  assert.deepEqual(all[1]!.to.map((t) => [t.label, t.name]), [["yes", "Pay"], ["no", "Tell the customer"]]); assert.equal(all[4]!.box, "After paying");
  assert.equal(all.reduce((n, s) => n + s.to.length, 0), flow.edges.length, "no arrow is lost");
  const board = ev("board") as v.KanbanEv;
  assert.match(v.cardWords(board.columns[0]!.cards[0]!, "To do", board.as_of), /priority high.*overdue, due 2026-12-18/); assert.doesNotMatch(v.cardWords(board.columns[2]!.cards[0]!, "Done", board.as_of), /overdue/);
  assert.equal(v.rowWords(table("costs").rows[2]!, table("costs").columns).includes("Hours"), false);
  const said = (ev("rounding") as v.DiffEv).files[0]!.comments.map(v.spotOf); assert.deepEqual(said, ["line 3, characters 35 to 54", "old line 4"]);
});

test("V05 a finished answer's views stand where it names them, the rest above", () => {
  const all = [SAMPLES.figures, SAMPLES.costs, SAMPLES.change], [a, b] = [SAMPLES.figures.ref, SAMPLES.costs.ref];
  const got = v.placeViews(`Up.\n\n[[view:${a}]]\n\nMost: [[view:${b}]] and \`[[view:v1]]\` [[view:none]]`, all);
  assert.deepEqual(got.above, [SAMPLES.change]); assert.deepEqual(got.parts.map((p) => p.k), ["text", "view", "text", "view", "text"]);
  assert.match((got.parts[4] as { text: string }).text, /`\[\[view:v1\]\]`/);
  assert.deepEqual(v.placeViews("No marker", all).above, all);
});

test("V06 malformed, hostile and huge input is named or cut, and never thrown on", () => {
  const [bad, newer, radar, loose, empty] = ODD.map(v.readView);
  const t = bad!.ev as v.TableEv;
  assert.equal(t.columns.length, 2); assert.equal(t.rows.length, 3); assert.deepEqual({ ...t.totals }, {}); assert.equal(v.totalOf(t, t.columns[1]!), null, "a column called constructor has no total of its own");
  assert.ok(!/[\u202a-\u202e]/.test(t.title)); assert.match(t.title, /^<b>Not bold<\/b>/, "markup is only text"); assert.equal(t.rows[1]!.a, null);
  assert.equal(newer!.ev, null); assert.equal(empty!.ev, null); assert.equal(radar!.ev!.view, "table");
  const f = loose!.ev as v.FlowEv; assert.deepEqual([f.nodes.length, f.edges.length, f.clusters![0]!.nodes], [2, 1, ["a"]]); assert.ok(v.layoutFlow(f, "down").width > 0);
  for (const x of [null, 7, "x", [], { view: "chart" }, { view: "diff", files: [{}] }, { view: "kanban", columns: [{}] }, { view: "stats", items: [{ value: {} }] }]) assert.doesNotThrow(() => v.readView(x));
  const long = v.readView({ ...bigSheet(6000) }); assert.equal((long.ev as v.TableEv).rows.length, 5000); assert.match(long.ev ? long.short[0]! : "", /first 5,000 of 6,000 rows/); assert.deepEqual({ ...(long.ev as v.TableEv).totals }, {}, "no sum of rows that aren't here");
  const rtl = "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645"; assert.equal(v.clean(rtl), rtl, "the mark that joins Persian letters stays");
  for (const u of ["javascript:alert(1)", "https://a.example\\@b.example", "file:///etc/passwd", "https://", " https://a.example"]) assert.equal(v.link(u), null, u);
  assert.equal(v.hostOf("https://bank.example@evil.example/x"), "evil.example");
  assert.equal(v.cleanCode("a\u202eb\tc"), "a<U+202E>b\tc");
});

// \u2500\u2500 Sharing \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500

test("V07 the shared text is the rows on screen, safe to paste, without folders or keys", () => {
  const t = table("costs"), base: v.ShareAsk = { machine: { id: S, name: "Studio" }, readable: true, from: "x", title: t.title, shown: ask(t), format: "csv" };
  const plain = { ...t, columns: t.columns.slice(0, 6), rows: t.rows.filter((r) => !String(r.name).includes(";")) };
  assert.equal(v.reviewOf({ ...base, shown: ask(plain) }).payload.text, desk.delimited(plain.columns, plain.rows, ","), "the desktop's CSV where nothing had to go");
  const { payload, notes, scope } = v.reviewOf(base);
  assert.match(payload.text, /\n'=SUM\(A1:A9\),/); assert.match(payload.text, /"Archive, old; '=1\+1"/); assert.match(payload.text, /https:\/\/example\.com\/shop(\n|$)/m); assert.ok(!payload.text.includes("token"));
  assert.equal(scope, "5 rows, 7 columns"); assert.equal(notes.length, 3);
  const few = v.reviewOf({ ...base, shown: ask(t, "archive") }); assert.equal(few.payload.text.split("\n").length, 2); assert.match(few.notes[0]!, /archive/);
  const cell = (x: string, format: v.Format = "tabs") => v.reviewOf({ ...base, format, shown: ask({ columns: [{ key: "a", label: "A", type: "text" }], rows: [{ a: x }], totals: {} }) }).payload.text.slice(2);
  for (const x of ["=1", "+1", "-1", "@x", "\uff1d1", "\u200c=1", "  =1"]) assert.match(cell(x), /^'/, x);
  assert.equal(cell("a\tb\nc"), "a b c"); assert.equal(cell("say \"hi\"", "csv"), '"say ""hi"""');
  assert.equal(cell("see /home/kim/shop/a.ts:12 and C:\\Users\\Kim\\b.txt"), "see \u2026/a.ts:12 and \u2026/b.txt"); assert.equal(cell("/home/kim"), "\u2026"); assert.equal(cell("~/notes/x.md"), "\u2026/x.md");
  assert.equal(cell("/home/kim/My Project/a.ts, C:\\Users\\Kim Jones\\b.txt"), "\u2026/a.ts, \u2026/b.txt"); assert.equal(cell("/home/kim/a.ts and src/b.ts"), "\u2026/a.ts and src/b.ts");
  for (const [raw, kept] of [["/work/kim/a.ts", "…/a.ts"], ["built in /ci/kim-j/shop/, twice", "built in …/shop, twice"], ["cwd:/work/kim/a.ts", "cwd:…/a.ts"], ["file:///work/kim/a.ts", "…/a.ts"], ["~kim/shop/a.ts", "…/a.ts"],
    ["C:\\Users\\Kim Jones", "…"], ["C:\\Users\\Kim Jones, twice", "…, twice"], ["/Users/kim jones", "…"], ["/Users/Kim Jones has it", "… has it"], ["/Users/kim j. jones/shop/a.ts", "…/a.ts"], ["(/home/سارا رضایی)", "(…)"], ["C:\\Documents and Settings\\Kim Jones\\b.txt", "…/b.txt"],
    ["and/or 12/25, 3/4 of a/b/c", "and/or 12/25, 3/4 of a/b/c"], ["http://x.example/work/kim", "http://x.example/work/kim"], ["*/5 * * * *", "*/5 * * * *"]]) assert.equal(cell(raw!, "tabs"), kept, raw);
  assert.match(v.PLAIN, /may still hold private details/); assert.equal(cell("Kim's code is 4471"), "Kim's code is 4471", "plain words stay, which is why the review says so");
  const slow = performance.now(); for (const x of ["/home/" + "a ".repeat(9000), "/a".repeat(9000), "C:\\Users\\" + "Ab ".repeat(9000)]) cell(x); assert.ok(performance.now() - slow < 3000);
  assert.equal(cell("see https://u:pw@x.example/a?token=abc#k now"), "see https://x.example/a now"); for (const f of ["csv", "tabs"] as const) assert.equal(cell('"=1+1"', f), f === "csv" ? '"""=1+1"""' : "'\"=1+1\"");
  assert.equal(cell("x".repeat(2000) + "/home/" + "a ".repeat(900)).length > 0, true);
  assert.equal(cell("bridge/web/src/a.ts"), "bridge/web/src/a.ts"); assert.equal(cell("https://x.example/home/a/b"), "https://x.example/home/a/b");
});

test("V08 only what was reviewed is shared, once, and a change or a loss closes the review", () => {
  const sent: v.Payload[] = [], share = v.createViewShare((p) => sent.push(p)), t = table("costs"), one = ask(t);
  const base: v.ShareAsk = { machine: { id: S, name: "Studio", state: "online" }, readable: true, from: `${C}/v2`, title: t.title, shown: one, format: "csv" };
  share.open(base); const { review } = share.get(); assert.ok(review); assert.equal(sent.length, 0);
  assert.equal(share.confirm(base), true); assert.deepEqual(sent, [review.payload]); assert.equal(share.confirm(base), false); assert.equal(sent.length, 1);
  const closes = (next: Partial<v.ShareAsk>, closed: v.Closed) => { share.open(base); share.update({ ...base, ...next }); assert.equal(share.get().closed, closed); share.open(base); assert.equal(share.confirm({ ...base, ...next }), false); assert.equal(share.get().closed, closed); };
  closes({ shown: ask(t, "shop") }, "changed"); closes({ from: "other" }, "changed"); closes({ machine: { id: IDS.laptop, name: "Laptop" } }, "changed"); closes({ readable: false }, "access"); closes({ machine: { ...base.machine, state: "removed" } }, "access");
  share.open(base); share.update({ ...base, shown: ask(t) }); assert.ok(share.get().review, "the same rows again change nothing");
  share.left(); assert.equal(share.get().closed, "left"); share.open(base); share.cancel(); assert.deepEqual(share.get(), { review: null, closed: null });
  share.open({ ...base, shown: ask(t, "nobody") }); assert.equal(share.get().closed, "empty");
  const wide = v.sheetOf(v.readView(bigSheet()).ev!); share.open({ ...base, shown: ask({ ...wide, rows: wide.rows.map((r) => ({ ...r, customer: "x".repeat(40) })) }) }); assert.equal(share.get().closed, "big");
  assert.equal(sent.length, 1);
});

// \u2500\u2500 Against the desktop's own answers \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500

test("V09 the client reads the real answers, and finds a kept view the desktop's own mark misses", async () => {
  const kept = val(await played("kept").kept(chatOf(1))), drawn = val(await played("drawn, two kept").drawn(chatOf(1)));
  assert.deepEqual(kept.map((k) => [k.view.title, k.chat]), [["The move", "Close the month"], ["The move", "Close the month"], ["Costs by project", "Close the month"]]);
  assert.equal(drawn[0]!.saved, "", "kept, but the desktop wrote 5.0 and got 5 back"); assert.ok(v.sameView(drawn[0]!.view, kept[2]!.view)); assert.ok(!v.sameView(drawn[1]!.view, kept[2]!.view));
  assert.equal(val(await played("keep a sheet").keep(chatOf(1), {})), "2026-12-25_09-00-18-costs-by-project"); assert.equal(v.keptOn("2026-12-25_09-00-18-costs-by-project"), "2026-12-25");
  assert.equal(why(await played("keep at work").keep(chatOf(1), {})), "access"); assert.equal(why(await played("kept, Experimental off").kept(chatOf(1))), "unavailable/off");
  assert.equal(why(await played("keep one too many").keep(chatOf(1), {})), "invalid"); assert.equal(why(await played("remove again").remove(chatOf(1), "x")), "unavailable/missing");
  assert.deepEqual(said("kept, for a chat that isn't there").body, { views: [] }); assert.equal(said("drawn by a chat that isn't there").status, 404);
  assert.equal(val(await played("how diffs open").diffMode()), "unified");
});

test("V10 the mock gives the real statuses, words and fields", async () => {
  const { world, studio, files } = demo(), real = (n: string) => said(n);
  const go = async (n: string, over: Record<string, any> = {}) => {
    const r = real(n), path = r.path.replace(/session=0*1$/, `session=${C}`), body = r.sent && { ...r.sent, ...(r.sent.session_id === chatOf(1) ? { session_id: C } : {}), ...over };
    const got = await world.link.request({ nodeId: S, method: r.method, path, ...(body ? { body } : {}) });
    assert.equal(got.status, r.status, n);
    if (r.status !== 200) assert.deepEqual(got.body, r.body, n); else assert.deepEqual(Object.keys(got.body as object), Object.keys(r.body), n);
    return got.body as Record<string, any>;
  };
  for (const level of ["run", "work"] as const) { studio.setLevel(level); for (const x of ["kept", "drawn", "keep", "remove", "how diffs open"]) await go(`${x} at ${level}`); }
  studio.setLevel("admin"); studio.experimental = false; for (const x of ["kept", "drawn", "keep", "remove", "how diffs open"]) await go(`${x}, Experimental off`);
  studio.experimental = true; await go("nothing kept"); const { id } = await go("keep a sheet");
  for (const [n, of] of [["kept", "kept"], ["drawn, two kept", "drawn"]] as const) { const row = (await go(n)).views[0]; assert.deepEqual(Object.keys(row).sort(), Object.keys(real(n).body.views[0]).sort(), of); }
  await go("keep no view"); await go("keep in a chat that isn't there"); await go("drawn by a chat that isn't there");
  files.most = 1; const full = await world.link.request({ nodeId: S, method: "POST", path: "/node/api/chat/view-save", body: { session_id: C, view: SAMPLES.plan } }); assert.equal(full.status, 400);
  await go("remove", { id }); await go("remove again", { id }); await go("remove by a path");
});

// \u2500\u2500 Keeping and removing \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500

test("V11 a view is kept once, found again, and removed only as it was reviewed", async () => {
  const { book, writes, at, files } = demo(); await book.refresh(S, C);
  assert.deepEqual([at().level, at().kept?.length, at().drawn?.length, at().diffMode, at().fresh], ["admin", 0, 14, "unified", true]);
  const event = { ...costs, seq: 1, turn_id: "t", at: 5 };     // as a chat page brings it
  const { id, already } = val(await book.keep(S, C, event)); assert.equal(already, false);
  assert.deepEqual(files.files.get("/shop")![0]!.view, JSON.parse(JSON.stringify(costs)), "without what the store adds");
  assert.equal(at().drawn!.find((d) => d.raw.title === costs.title)!.kept, id);
  assert.deepEqual(val(await book.keep(S, C, event)), { id, already: true }); assert.equal(writes(), 1);
  const kept = at().kept![0]!; assert.equal(kept.view().ev!.title, costs.title);
  files.files.get("/shop")![0]!.view.title = "Swapped"; assert.equal(why(await book.remove(S, C, kept)), "not_done/changed"); assert.equal(writes(), 1);
  assert.deepEqual(val(await book.remove(S, C, at().kept![0]!)), { already: false }); assert.equal(why(await book.remove(S, C, kept)), "not_done/gone"); assert.equal(writes(), 2); assert.deepEqual(at().kept, []);
  assert.equal(why(await book.keep(S, C, { ...costs, title: "Never drawn" })), "not_done/not_listed"); assert.equal(writes(), 2);
});

test("V12 a lost reply is looked up and never sent again; a lost request waits for a second yes", async () => {
  const { book, world, writes, files } = demo();
  world.lose("reply", isWrite); val(await book.keep(S, C, costs)); assert.equal(writes(), 1); assert.equal(files.writes.length, 1);
  world.lose("request", isWrite); assert.equal(why(await book.keep(S, C, SAMPLES.plan)), "uncertain"); assert.equal(writes(), 2); assert.equal(files.writes.length, 1);
  assert.equal(why(await book.keep(S, C, SAMPLES.plan)), "not_done/look"); assert.equal(writes(), 2);
  val(await book.keep(S, C, SAMPLES.plan, { again: true })); assert.equal(writes(), 3);
  const [one, two] = book.get(S, C).kept!;
  world.lose("reply", isWrite); val(await book.remove(S, C, one!)); assert.equal(writes(), 4);
  world.lose("request", isWrite); assert.equal(why(await book.remove(S, C, two!)), "uncertain"); assert.equal(writes(), 5); assert.equal(book.get(S, C).kept!.length, 1);
});

test("V13 two taps are one write", async () => {
  const { book, writes } = demo(), both = await Promise.all([book.keep(S, C, costs), book.keep(S, C, costs)]);
  assert.deepEqual(both.map(why).sort(), ["not_done/busy", "ok"]); assert.equal(writes(), 1); assert.equal(book.get(S, C).busy, null);
});

test("V14 lists go with the right to read them, silence keeps them, and a late answer is dropped", async () => {
  for (const [act, level] of [[(d: ReturnType<typeof demo>) => d.studio.setLevel("work"), "work"], [(d: ReturnType<typeof demo>) => d.studio.removeDevice(), null], [(d: ReturnType<typeof demo>) => d.world.impostors.add(S), null]] as const) {
    const d = demo(); await d.book.refresh(S, C); assert.ok(d.at().drawn); act(d);
    assert.equal(why(await d.book.keep(S, C, costs)).split("/")[0] !== "ok", true); assert.equal(d.writes(), 0, "nothing goes out after the check");
    assert.deepEqual([d.at().kept, d.at().drawn], [null, null]); await d.book.refresh(S, C); assert.equal(d.at().level, level); assert.equal(d.at().drawn, null);
  }
  const d = demo(); await d.book.refresh(S, C); d.world.down.add("lan"); await d.book.refresh(S, C);
  assert.deepEqual([d.at().drawn?.length, d.at().fresh, d.at().problem?.kind], [14, false, "unreachable"]); d.world.down.clear();
  const late = d.book.refresh(S, C); d.book.forget(S); await late; assert.equal(d.at().drawn, null); assert.equal(d.at().level, null);
  await d.book.refresh(S, C); d.studio.experimental = false; await d.book.refresh(S, C); assert.deepEqual([d.at().kept, d.at().problem?.kind], [null, "unavailable"]);
  d.studio.experimental = true; await d.book.refresh(S, C); d.book.saw(S, "run"); assert.deepEqual([d.at().level, d.at().drawn], ["run", null]);
  const kept = d.book.keep(S, C, costs); d.book.forgetAll(); assert.equal(why(await kept), "not_done/left"); assert.equal(d.writes(), 0);
});

test("V15 the app's code takes nothing from contract/ or the dashboard", () => {
  for (const dir of ["../../shared/views/", "../../shared/views/gen/", "../../mobile/src/views/"]) for (const f of readdirSync(new URL(dir, import.meta.url)).filter((x) => /\.tsx?$/.test(x))) {
    const code = readFileSync(new URL(dir + f, import.meta.url), "utf8");
    assert.doesNotMatch(code, /(from|import)\s*\(?["'][^"'\n]*(contract|bridge)\//, f); assert.doesNotMatch(code, /dangerouslySetInnerHTML|WebView|fetch\(|XMLHttpRequest|<Image\b|eval\(/, f);
  }
});
