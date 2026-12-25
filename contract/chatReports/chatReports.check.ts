/** The reader's rules against what the real desktop recorded and answered, with invented content. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { createReports, gateOf, hasDetail, lacks, noFileHere, piecesOf, plainBits, sayChoice, sayFile, sayKept, sayWhy, shownOf, type Choice, type FileNow, type Gate, type Reports, type RowLike, type Shown } from "../../shared/chatReports/index.ts";
import { tidy } from "../../shared/chatReports/text.ts";
import type { LinkRequest, LinkResponse } from "../../shared/node/index.ts";
import { createDemoWorld, IDS } from "../mock/fixtures.ts";
import { addReports, REPORTS_CHAT, TEXTS } from "./mock.ts";

interface Said { name: string; path?: string; status?: number; body: Record<string, unknown> }
const answers = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as Said[];
const real = (name: string): Said => { const a = answers.find((x) => x.name === name); assert.ok(a, name); return a; };
const row = (event: object, kind = "report", turn = "t"): RowLike => ({ key: `${turn}:0`, turn, kind, event });
const shown = (event: object, kind?: string): Shown => { const s = shownOf(row(event, kind)); assert.ok(s); return s; };

const AT = { nodeId: "n", chatId: "c" }, GATE: Gate = { file: true, project: "/shop", folder: "/home/you/work/shop" };
const PLACE = { id: "c", project: "/shop", cwd: "/home/you/work/shop", work_cwd: null };
const brief = (more: object = {}): LinkResponse => ({ status: 200, body: { session: { ...PLACE, node: "", ...more } } });
const REPORT = { type: "report", path: "docs/kiln.md", title: "Kiln", summary: "", bytes: 7, seq: 4, turn_id: "t" };
const page = (events: object[] = [{ type: "text", text: "x", seq: 3, turn_id: "t" }, REPORT], more: object = {}): LinkResponse => ({ status: 200, body: { session: { ...PLACE, node: null, ...more }, events } });
type Step = "brief" | "page" | "file";
type Said1 = LinkResponse | Error;
/** A link that answers by the route. A list answers in turn, its last one from then on: before the file, and after. `on` runs as a question arrives. */
function desk(a: { file?: Said1; brief?: Said1 | Said1[]; page?: Said1 | Said1[]; on?: (n: number, step: Step, r: Reports) => void } = {}) {
  const asked: LinkRequest[] = [], n = { brief: 0, page: 0 };
  const nth = (x: Said1 | Said1[] | undefined, k: "brief" | "page", or: Said1) => { const i = n[k]++; return Array.isArray(x) ? x[Math.min(i, x.length - 1)]! : x ?? or; };
  const reports: Reports = createReports({ link: { async request(r) {
    asked.push(r);
    const step: Step = r.path.includes("chat-report") ? "file" : r.path.includes("brief") ? "brief" : "page";
    a.on?.(asked.length, step, reports);
    const got = step === "file" ? a.file ?? { status: 200, body: { text: "# Kiln\n" } } : step === "brief" ? nth(a.brief, "brief", brief()) : nth(a.page, "page", page());
    if (got instanceof Error) throw got;
    return got;
  } } });
  reports.allow(AT, GATE);
  const steps = () => asked.map((r) => (r.path.includes("chat-report") ? "file" : r.path.includes("brief") ? "brief" : "page"));
  return { reports, asked, steps, press: async (s: Shown = shown(REPORT)): Promise<FileNow> => { const c = reports.choice(AT, s); return c ? reports.read(c) : { ok: false, why: noFileHere(s, reports.gate(AT)) ?? "no_path" }; } };
}
const why = (f: FileNow) => (f.ok ? "ok" : f.why);
const ALL: Step[] = ["brief", "page", "file", "brief", "page"];

test("what the desktop records: a copy only in the phone's own chats, whole as it was", () => {
  const own = shown(real("shown in the phone's own chat").body), owners = shown(real("shown in the owner's chat").body);
  assert.deepEqual([own.kept?.is, own.kept?.text, lacks(own)], ["whole", "# Kiln\n\nIt was 1,240 degrees.\n", false]);
  assert.deepEqual([owners.kept, owners.path, owners.noFile, lacks(owners)], [null, "docs/kiln.md", null, true]);
  assert.equal(shown(real("shown, with CRLF").body).kept?.is, "whole", "Python reads CRLF as LF");
  assert.deepEqual(shown(real("shown, empty").body).kept, { text: "", is: "whole", bytes: 0 });
  for (const n of ["shown, no UTF-8", "shown, over 256 KB"]) assert.equal(shown(real(n).body).kept, null);
  assert.equal(real("a plan of 9000 characters").body.detail, 8000);
});

test("a copy that isn't whole, and a plan at the desktop's limit, say so", () => {
  const less = shown({ ...REPORT, bytes: 5000, snapshot: "# Kiln\n" });
  assert.equal(less.kept?.is, "less");
  assert.match(sayKept(less).text, /5 KB and this copy has 7 B, so a part of it may be missing/);
  const plan = (detail: string) => shown({ type: "permission", tool_name: "ExitPlanMode", detail }, "proposal");
  assert.equal(plan("p".repeat(8000)).kept?.is, "limit");
  assert.equal(plan("😀".repeat(7999)).kept?.is, "whole", "counted as Python counts");
  assert.equal(noFileHere(plan("x"), GATE), "plan");
  assert.equal(lacks(plan("p".repeat(8000))), false);
});

test("a malformed record is a report without a way to its file, and never throws", () => {
  const odd: [object, string][] = [
    [{ type: "report" }, "no_path"], [{ ...REPORT, path: 7, title: null, bytes: "x", snapshot: [1] }, "no_path"], [{ ...REPORT, path: "" }, "no_path"],
    [{ ...REPORT, path: "../trees/a.md" }, "outside"], [{ ...REPORT, path: "docs/../../a.md" }, "outside"], [{ ...REPORT, path: "/etc/x.md" }, "outside"],
    [{ ...REPORT, path: "a.json" }, "kind"], [{ ...REPORT, path: "a\n.md" }, "no_path"], [{ ...REPORT, path: "docs/\u202egnp.md" }, "no_path"], [{ ...REPORT, path: "a//b.md" }, "no_path"], [{ ...REPORT, path: "./b.md" }, "no_path"], [{ ...REPORT, path: "a  b.md" }, "no_path"], [{ ...REPORT, path: "\ud800.md" }, "no_path"],
    [{ ...REPORT, turn_id: "another" }, "mismatch"],
  ];
  for (const [e, w] of odd) { const s = shown(e); assert.deepEqual([s.noFile, s.path, s.kept], [w, null, null]); assert.ok(sayKept(s).text && s.title); }
  assert.ok(!hasDetail({ key: "t:0", turn: "t", kind: "report" }));
  assert.ok(!hasDetail(row({ type: "permission" }, "proposal")));
  assert.ok(!hasDetail(row({ type: "checks" }, "checks")), "no other kind is taken from its owner");
});

test("before anything is asked, the choice names desktop, project, checkout and file, and says it may be another file", async () => {
  const { reports, asked } = desk(), c = reports.choice(AT, shown(REPORT))!, say = sayChoice(c, "Studio");
  assert.deepEqual(say.facts, [["Desktop", "Studio"], ["Project", "/shop"], ["Checkout", "Main checkout"], ["File", "docs/kiln.md"]]);
  assert.match(say.title, /not the recorded report/);
  assert.match(say.warning, /may be a different file.*ever moved.*even if the name and size are the same/);
  assert.equal(asked.length, 0, "opening the chat, the row and the choice asks for nothing");
  assert.ok(Object.isFrozen(c));
  assert.equal(why(await reports.read({ ...c, path: "docs/private.md" } as Choice)), "late", "only a choice made here is read");
  assert.equal(asked.length, 0);
});

test("one yes: the chat and the event, then the named project's file, then the chat and the event again", async () => {
  const s = shown({ ...REPORT, path: "docs/a b&path=c#?.md" }), { reports, asked } = desk({ page: page([{ ...REPORT, path: "docs/a b&path=c#?.md" }]) }), c = reports.choice(AT, s)!;
  const [a, b] = await Promise.all([reports.read(c), reports.read(c)]);
  assert.equal(a, b);
  const place = ["/node/api/session/brief?session=c", "/node/api/sessions/c?tail=1&before=5"];
  assert.deepEqual(asked.map((r) => r.path), [...place, "/node/api/chat-report?project=%2Fshop&path=docs%2Fa%20b%26path%3Dc%23%3F.md", ...place]);
  assert.ok(asked.every((r) => r.method === "GET" && r.nodeId === "n" && r.body === undefined));
  assert.deepEqual(a, { ok: true, text: "# Kiln\n", cut: false, size: "same", bytes: 7, from: c });
  assert.equal(why(await reports.read(c)), "late", "a yes is good once");
  assert.equal(asked.length, 5);
});

test("the file is never called the report, whatever its size, and always may be another", async () => {
  const s = shown(REPORT), say = async (text: string, x = s, e: object = REPORT) => { const got = await desk({ file: { status: 200, body: { text } }, page: page([e]) }).press(x); assert.ok(got.ok); return sayFile(got, x, "Studio", "14:02"); };
  const none = { ...REPORT, bytes: null };
  const all = [await say("# Kiln\n"), await say("# Kiln, again\n"), await say("x", shown(none), none), await say("y".repeat(400_000))];
  for (const x of all) { assert.equal(x.label, "Today's file, not the recorded report"); assert.match(x.text, /^Studio read docs\/kiln\.md in the main checkout of \/shop at 14:02\. It may be a different file/); assert.equal(x.doubt, true); }
  assert.match(all[0]!.text, /as large as the report was, which proves nothing/);
  assert.match(all[1]!.text, /had 7 B and this has 14 B, so it isn't the same text/);
  assert.match(all[2]!.text, /can't be compared/);
  assert.match(all[3]!.text, /first part/);
});

test("a chat that isn't where the choice says: before, no file is asked for; after, it isn't shown", async () => {
  const moved = real("where the chat is after it moved").body.session as object, third = real("where a third machine's chat is").body.session as object;
  const bad: [Partial<Record<"brief" | "page", LinkResponse | Error>>, string][] = [
    [{ brief: brief({ ...moved, id: "c" }) }, "moved"], [{ brief: brief({ ...third, id: "c" }) }, "moved"], [{ brief: brief({ node: "f".repeat(32) }) }, "moved"],
    [{ brief: brief({ cwd: "/home/you/work/trees/a" }) }, "moved"], [{ brief: brief({ work_cwd: "/home/you/trees/a" }) }, "moved"], [{ brief: brief({ id: "d" }) }, "unconfirmed"],
    [{ brief: { status: 404, body: { error: "not found" } } }, "unconfirmed"], [{ brief: { status: 200, body: null } }, "unconfirmed"], [{ brief: { status: 403, body: {} } }, "level"],
    [{ page: page([REPORT], { project: "/other" }) }, "moved"], [{ page: page([REPORT], { origin: "mirror:ab" }) }, "moved"], [{ page: page([REPORT], { node: '{"id":"ab"}' }) }, "moved"],
    [{ page: page([]) }, "event"], [{ page: page([{ ...REPORT, bytes: 8 }]) }, "event"], [{ page: page([{ ...REPORT, path: "docs/other.md" }]) }, "event"], [{ page: page([{ ...REPORT, seq: 5 }]) }, "event"], [{ page: page([{ ...REPORT, turn_id: "u" }]) }, "event"],
    [{ page: { status: 200, body: { session: PLACE } } }, "unconfirmed"], [{ page: { status: 404, body: {} } }, "unconfirmed"],
    [{ page: Object.assign(new Error("x"), { code: "no_reply" }) }, "offline"], [{ brief: Object.assign(new Error("x"), { code: "wrong_machine" }) }, "wrong_machine"],
  ];
  for (const [i, [b, w]] of bad.entries()) {
    const at = Object.keys(b)[0] as "brief" | "page", was = desk(b);
    assert.equal(why(await was.press()), w, `before ${i}`);
    assert.ok(!was.steps().includes("file"), `before ${i}`);
    const then = desk({ [at]: [at === "brief" ? brief() : page(), b[at]!] });
    assert.equal(why(await then.press()), w, `after ${i}`);
    assert.deepEqual(then.steps(), ALL.slice(0, at === "brief" ? 4 : 5), `after ${i}`);
  }
});

test("by its project the real desktop gives the named project's file, also when the chat moved in between", () => {
  assert.match(String(real("read after the chat moved").body.text), /Another project's/, "by its chat it would be another one");
  assert.deepEqual(real("read in the named project after the chat moved").body, real("read in the named project").body);
  assert.deepEqual([real("read in the named project at work").status, real("read in a project outside the projects folder").status], [403, 404]);
  const was = real("the report in its turn").body as { session: object; events: Record<string, unknown>[] }, now = real("the report in its turn after the chat moved").body as typeof was;
  assert.equal((was.session as { project: string }).project, "/shop");
  assert.equal((now.session as { project: string }).project, "/other");
  assert.deepEqual(was.events, now.events, "nothing in the event tells a moved chat, so the choice has to say so");
});

test("a report that only came live has no place yet: it is looked for in the last turn, and one alone has to fit", async () => {
  const { seq: _s, turn_id: _t, ...live } = REPORT, s = shown(live), one = desk();
  assert.equal(why(await one.press(s)), "ok");
  assert.ok(one.asked[1]!.path.endsWith("/sessions/c?tail=1"));
  assert.equal(why(await desk({ page: page([REPORT, { ...REPORT, seq: 6 }]) }).press(s)), "event", "two alike");
  assert.equal(why(await desk({ page: page([{ ...REPORT, turn_id: "later" }]) }).press(s)), "event", "another turn since");
});

test("what a refusal is, by the real answers, and no address or path in any words", async () => {
  const read = (file: LinkResponse | Error) => desk({ file }).press().then(why);
  const as = (n: string) => { const a = real(n); return { status: a.status!, body: a.body }; };
  assert.equal(await read(as("read in the named project at work")), "level");
  assert.equal(await read(as("read, gone")), "gone");
  assert.equal(await read(as("read, Experimental off")), "experimental");
  assert.equal(await read({ status: 200, body: { text: 5 } }), "desktop");
  assert.equal(await read({ status: 200, body: null }), "desktop");
  assert.equal(await read({ status: 502, body: { error: "/home/you/secret" } }), "desktop");
  assert.equal(await read({ status: 401, body: { why: "clock" } }), "refused");
  for (const [code, w] of [["not_sent", "offline"], ["no_reply", "offline"], ["wrong_machine", "wrong_machine"], ["not_paired", "not_paired"], ["address", "address"]] as const) assert.equal(await read(Object.assign(new Error("https://10.0.0.1 token"), { code })), w);
  for (const w of ["unread", "level", "other_machine", "checkout", "plan", "no_path", "outside", "kind", "mismatch", "experimental", "gone", "removed", "moved", "event", "unconfirmed", "late", "offline", "wrong_machine", "not_paired", "address", "refused", "desktop"] as const) assert.ok(sayWhy(w, "Studio").text.length > 10);
});

test("nothing is asked for without the right to it", async () => {
  const chat = { project: "/shop", cwd: "/home/you/work/shop", work_cwd: null, node: null };
  assert.equal(gateOf({ access: "unknown", level: "admin", chat }), null);
  assert.equal(gateOf({ access: "none", level: "admin", chat }), null);
  assert.equal(gateOf({ access: "drive", level: null, chat }), null);
  assert.equal(gateOf({ access: "drive", level: "admin", chat: null }), null);
  assert.deepEqual(gateOf({ access: "drive", level: "admin", chat }), GATE);
  assert.equal(gateOf({ access: "drive", level: "work", chat })?.file, "level");
  assert.equal(gateOf({ access: "mirror", level: "admin", chat })?.file, "other_machine");
  for (const [node, file] of [["", true], ['{"id":""}', true], ['{"id":"ab"}', "other_machine"], ["ab", "other_machine"], ["{", "other_machine"]] as const) assert.equal(gateOf({ access: "drive", level: "admin", chat: { ...chat, node } })?.file, file);
  const odd = [{ cwd: "/home/you/trees/shop-a" }, { cwd: null }, { cwd: "shop" }, { work_cwd: "/home/you/trees/a" }, { project: "/" }, { project: "" }, { project: "@home", cwd: "/x/@home" }, { project: "/../dotfiles", cwd: "/home/you/dotfiles" }, { project: "/a//b", cwd: "/x/a//b" }];
  for (const x of odd) assert.equal(gateOf({ access: "drive", level: "admin", chat: { ...chat, ...x } })?.file, "checkout", JSON.stringify(x));
  const { reports, asked, press } = desk();
  for (const gate of [null, { ...GATE, file: "level" as const }, { ...GATE, file: "other_machine" as const }, { ...GATE, file: "checkout" as const }]) { reports.allow(AT, gate); assert.equal(reports.choice(AT, shown(REPORT)), null); assert.equal(why(await press()), gate ? gate.file : "unread"); }
  reports.allow(AT, { ...GATE, folder: null });
  assert.equal(reports.choice(AT, shown(REPORT)), null, "a folder nobody named");
  reports.allow(AT, GATE);
  assert.equal(reports.choice({ nodeId: "m", chatId: "c" }, shown(REPORT)), null, "the same chat id on another desktop");
  assert.equal(asked.length, 0);
});

test("background, another access, leaving, unpairing: an open choice is void, and at each step the rest isn't asked or shown", async () => {
  const acts: [string, (r: Reports) => void][] = [["pause", (r) => r.pause()], ["access", (r) => r.allow(AT, { ...GATE, file: "level" })], ["project", (r) => r.allow(AT, { ...GATE, project: "/other", folder: "/home/you/work/other" })], ["left and opened again", (r) => { r.allow(AT, null); r.allow(AT, GATE); }], ["unpaired", (r) => r.forget("n")], ["all", (r) => r.forget(null)]];
  for (const [what, act] of acts) {
    const open = desk(), c = open.reports.choice(AT, shown(REPORT))!;
    act(open.reports);
    assert.equal(why(await open.reports.read(c)), "late", what);
    assert.equal(open.asked.length, 0, what);
    for (let at = 1; at <= 5; at++) {
      const k = desk({ on: (n, _s, r) => { if (n === at) act(r); } });
      assert.equal(why(await k.press()), "late", `${what} at ${at}`);
      assert.equal(k.asked.length, at, `${what} at ${at}`);
    }
  }
  const { reports } = desk(), mark = reports.mark(AT);
  reports.pause();
  assert.equal(reports.mark(AT), mark, "the copy in the chat stays open over a pause");
  const gone = desk({ file: { status: 401, body: { why: "unpaired" } } });
  assert.equal(why(await gone.press()), "removed");
  assert.equal(gone.reports.gate(AT), null);
});

test("pieces: every word is there, no link or picture is left, and headings lead to their place", () => {
  const got = piecesOf(tidy(TEXTS.kiln).text);
  assert.deepEqual(got.map((p) => p.head?.title), ["Kiln test, week 51", "What broke", "Numbers"]);
  const all = got.map((p) => p.text).join("\n");
  assert.ok(all.includes("the log (https://kiln.example.com/log)") && all.includes("[Picture: the curve]") && !all.includes("tracker.example.com/curve"));
  assert.ok(all.includes("stays as written: [name](https://kiln.example.com)"), "code is left alone");
  assert.ok(all.includes("<script>"), "markup is words");
  for (const x of ["[a](https://x.example)", "[![b](https://p.example/i.png)](https://x.example)", "`` ` `` [a](https://x.example)", "[a `b](https://x.example) c`", "```x``` [a](https://x.example)\n```\n[b](https://y.example)\n```", "> [a](javascript:alert(1))", "[a](<https://x.example/a b>)", "| [a](https://x.example) |"]) {
    let code = false;
    for (const l of piecesOf(x).map((p) => p.text).join("\n").split("\n")) { if (l.startsWith("```")) code = !code; else if (!code) assert.doesNotMatch(l, /\]\(/, x); }
  }
  const long = piecesOf(TEXTS.long), first = long.findIndex((p) => p.head?.title === "Firing 41");
  assert.ok(first > 0 && long[first]!.text.startsWith("## Firing 41"));
  assert.ok(long.every((p) => p.text.length < 9000));
});

test("a long code block, table or list goes on in the next piece as what it was", () => {
  const code = piecesOf(`~~~js\n${"let a = 1;\n".repeat(3000)}~~~\nafter`), rows = piecesOf(`| Name | Size |\n| --- | --- |\n${"| kiln | large |\n".repeat(900)}`), list = piecesOf("- a\n".repeat(1000));
  for (const p of code.slice(0, -1)) assert.match(p.text, /^~~~js\n[^]*\n~~~$/);
  assert.equal(code.reduce((n, p) => n + (p.text.match(/let a/g)?.length ?? 0), 0), 3000);
  for (const p of rows) assert.match(p.text, /^\| Name \| Size \|\n\| --- \| --- \|\n/);
  assert.equal(rows.reduce((n, p) => n + (p.text.match(/kiln/g)?.length ?? 0), 0), 900);
  assert.equal(list.reduce((n, p) => n + p.text.split("\n").length, 0), 1000);
  assert.ok(list.every((p) => p.text.split("\n").length <= 150));
  const nested = piecesOf("````md\n```js\n[a](https://x.example)\n```\n````\nend");
  assert.deepEqual(plainBits(nested[0]!.text).map((b) => b.k), ["code", "text"]);
  assert.ok(!piecesOf("a\n\n# B\n\n---\n\nc\n\n---").some((p) => p.text.startsWith("---")));
});

test("keys, colours and turned text are gone, and hostile or huge texts take no time", () => {
  const odd = tidy(TEXTS.odd).text;
  assert.ok(!/PRIVATE-MARK|\u001b|\u202e/.test(odd) && odd.includes("[hidden]"));
  const t = performance.now();
  for (const x of ["![", "![](", "[](", "[a](", "`", "```\n", "| a ", "# #", "sk-", "token", "-----BEGIN PRIVATE KEY-----", "\u001b]", "://a:", "a-", " ", "\n", "é"]) { const p = piecesOf(tidy(x.repeat(400_000 / x.length)).text); p.forEach((y) => plainBits(y.text)); }
  assert.ok(performance.now() - t < 15_000, `${performance.now() - t} ms`);
});

test("the mock answers as the real desktop does, and its chat holds each kind", async () => {
  const world = createDemoWorld({ paired: ["studio"] }), desk = addReports(world).get(IDS.studio)!, studio = desk.desktop, project = studio.spec.projects[0]!;
  const get = (sub: string) => world.link.request({ nodeId: IDS.studio, method: "GET", path: `/node/api/${sub}` }), q = (p: string) => `chat-report?session=${REPORTS_CHAT}&path=${encodeURIComponent(p)}`;
  studio.experimental = true;
  const same = async (sub: string, name: string) => { const got = await get(sub), was = real(name); assert.equal(got.status, was.status, name); assert.deepEqual(Object.keys(got.body as object), Object.keys(was.body), name); if (got.status !== 200) assert.deepEqual(got.body, was.body); };
  await same(q("docs/kiln.md"), "read");
  await same(q("docs/none.md"), "read, gone");
  await same(`chat-report?project=${encodeURIComponent(project)}&path=docs%2Fkiln.md`, "read in the named project");
  await same(q("../other/docs/kiln.md"), "read, up and out");
  await same(q("notes.json"), "read, not a text report");
  await same(`session/brief?session=${REPORTS_CHAT}`, "where the chat is");
  await same(`session/brief?session=${"e".repeat(32)}`, "where no chat is");
  studio.experimental = false;
  await same(q("docs/kiln.md"), "read, Experimental off");
  studio.experimental = true;
  studio.setLevel("work");
  await same(q("docs/kiln.md"), "read at work");
  await same(`session/brief?session=${REPORTS_CHAT}`, "where the chat is, at work");
  studio.setLevel("admin");

  const page = (await get(`sessions/${REPORTS_CHAT}?tail=9`)).body as { session: { project: string; cwd?: string }; events: { type: string; turn_id: string }[] };
  const all = page.events.flatMap((e, i) => { const s = shownOf({ key: `${e.turn_id}:${i}`, turn: e.turn_id, kind: e.type === "permission" ? "proposal" : e.type, event: e }); return s ? [s] : []; });
  const reports = createReports({ link: world.link }), at = { nodeId: IDS.studio, chatId: REPORTS_CHAT };
  reports.allow(at, gateOf({ access: "drive", level: "admin", chat: page.session }));
  const end: string[] = [];
  for (const s of all.filter(lacks)) { const c = reports.choice(at, s), got = c && await reports.read(c); end.push(!got ? s.noFile! : got.ok ? got.size : got.why); }
  assert.deepEqual(end, ["more", "same", "same", "gone", "outside", "kind", "no_path"]);
  assert.deepEqual(all.filter((s) => !lacks(s)).map((s) => s.kept!.is), ["whole", "whole", "whole", "whole", "whole", "limit"]);
  assert.equal(page.session.project, project);
});

test("nothing that ships reaches the mock, the network, storage, a log, a link or a web view", () => {
  for (const [dir, allowed] of [["../../shared/chatReports/", /^\.\/[a-z]+\.ts$|^\.\.\/node\/index\.ts$/], ["../../mobile/src/chatReports/", /^\.\/\w+$|^\.\.\/sidebar$|^\.\.\/chatLinks\/holds$|^react(-native|-native-safe-area-context)?$|^\.\.\/\.\.\/\.\.\/shared\/chatReports\/index\.ts$/]] as const) {
    const at = new URL(dir, import.meta.url), files = readdirSync(at);
    assert.ok(files.length >= 5);
    for (const f of files) {
      const text = readFileSync(new URL(f, at), "utf8");
      for (const [, from] of text.matchAll(/^(?:import|export|\})[^;]*? from "([^"]+)"/gm)) assert.match(from!, allowed, f);
      assert.doesNotMatch(text, /\bfetch\(|console\.|AsyncStorage|Linking|WebView|XMLHttp|<Image|dangerously/, f);
    }
  }
});
