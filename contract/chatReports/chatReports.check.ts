/** The reader's rules against what the real desktop recorded and answered, with invented content. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { createReports, gateOf, hasDetail, lacks, noFileHere, piecesOf, plainBits, sayFile, sayKept, sayWhy, shownOf, type FileNow, type Gate, type RowLike, type Shown } from "../../shared/chatReports/index.ts";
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
const brief = (more: object = {}) => ({ status: 200, body: { session: { id: "c", project: "/shop", cwd: "/home/you/work/shop", node: "", ...more } } });
/** A link that answers by the start of the route, and can be held. */
function desk(a: { file?: LinkResponse | Error; brief?: LinkResponse | Error; hold?: Promise<void> } = {}) {
  const asked: LinkRequest[] = [];
  const reports = createReports({ link: { async request(r) {
    asked.push(r);
    if (a.hold) await a.hold;
    const got = r.path.includes("chat-report") ? a.file ?? { status: 200, body: { text: "# Kiln\n" } } : a.brief ?? brief();
    if (got instanceof Error) throw got;
    return got;
  } } });
  reports.allow(AT, GATE);
  return { reports, asked };
}
const why = (f: FileNow) => (f.ok ? "ok" : f.why);
const REPORT = { type: "report", path: "docs/kiln.md", title: "Kiln", summary: "", bytes: 7 };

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
    [{ ...REPORT, path: "a.json" }, "kind"], [{ ...REPORT, path: "a\n.md" }, "no_path"], [{ ...REPORT, path: "\ud800.md" }, "no_path"],
    [{ ...REPORT, turn_id: "another" }, "mismatch"],
  ];
  for (const [e, w] of odd) { const s = shown(e); assert.deepEqual([s.noFile, s.path, s.kept], [w, null, null]); assert.ok(sayKept(s).text && s.title); }
  assert.ok(!hasDetail({ key: "t:0", turn: "t", kind: "report" }));
  assert.ok(!hasDetail(row({ type: "permission" }, "proposal")));
  assert.ok(!hasDetail(row({ type: "checks" }, "checks")), "no other kind is taken from its owner");
});

test("one press is one read of the event's own path in its own chat, and then the chat is confirmed", async () => {
  const { reports, asked } = desk(), s = shown({ ...REPORT, path: "docs/a b&path=c#?.md" });
  assert.equal(asked.length, 0, "opening a chat asks for nothing");
  const [a, b] = await Promise.all([reports.read(AT, s), reports.read(AT, s)]);
  assert.equal(a, b);
  assert.deepEqual(asked.map((r) => [r.method, r.nodeId, r.path]), [["GET", "n", "/node/api/chat-report?session=c&path=docs%2Fa%20b%26path%3Dc%23%3F.md"], ["GET", "n", "/node/api/session/brief?session=c"]]);
  assert.deepEqual(a, { ok: true, text: "# Kiln\n", cut: false, size: "same", bytes: 7, project: "/shop" });
});

test("changed, replaced or longer than is read: the file is never called the report", async () => {
  const s = shown(REPORT), say = async (text: string, x = s) => { const got = await desk({ file: { status: 200, body: { text } } }).reports.read(AT, x); assert.ok(got.ok); return sayFile(got, x, "Studio", "14:02"); };
  assert.match((await say("# Kiln\n")).text, /doesn't prove that it's unchanged/);
  assert.match((await say("# Kiln, again\n")).text, /had 7 B and this has 14 B, so it was changed since, or it's another file/);
  assert.match((await say("x", shown({ ...REPORT, bytes: null }))).text, /Nothing on record/);
  assert.match((await say("y".repeat(400_000))).text, /first part/);
  for (const t of ["# Kiln\n", "x"]) assert.equal((await say(t)).label, "The file as it is now, not the recorded report");
});

test("a chat that is elsewhere by now: the real desktop hands out another project's file, and it isn't shown", async () => {
  assert.match(String(real("read after the chat moved").body.text), /Another project's/);
  const moved = real("where the chat is after it moved").body.session as object, third = real("where a third machine's chat is").body.session as object;
  const read = (b: LinkResponse | Error) => desk({ brief: b }).reports.read(AT, shown(REPORT)).then(why);
  assert.equal(await read(brief({ ...moved, id: "c" })), "moved");
  assert.equal(await read(brief({ ...third, id: "c" })), "moved");
  assert.equal(await read(brief({ node: "f".repeat(32) })), "moved");
  assert.equal(await read(brief({ cwd: "/home/you/work/trees/a" })), "moved");
  assert.equal(await read(brief({ id: "d" })), "unconfirmed");
  assert.equal(await read({ status: 404, body: null }), "unconfirmed");
  assert.equal(await read(Object.assign(new Error("x"), { code: "no_reply" })), "unconfirmed");
});

test("what a refusal is, by the real answers, and no address or path in any words", async () => {
  const s = shown(REPORT), read = (file: LinkResponse | Error) => desk({ file }).reports.read(AT, s).then(why);
  const as = (n: string) => { const a = real(n); return { status: a.status!, body: a.body }; };
  assert.equal(await read(as("read at work")), "level");
  assert.equal(await read(as("read, gone")), "gone");
  assert.equal(await read(as("read, Experimental off")), "experimental");
  assert.equal(await read({ status: 200, body: { text: 5 } }), "desktop");
  assert.equal(await read({ status: 200, body: null }), "desktop");
  assert.equal(await read({ status: 502, body: { error: "/home/you/secret" } }), "desktop");
  assert.equal(await read({ status: 401, body: { why: "clock" } }), "refused");
  for (const [code, w] of [["not_sent", "offline"], ["no_reply", "offline"], ["wrong_machine", "wrong_machine"], ["not_paired", "not_paired"], ["address", "address"]] as const) assert.equal(await read(Object.assign(new Error("https://10.0.0.1 token"), { code })), w);
  for (const w of ["unread", "level", "other_machine", "plan", "no_path", "outside", "kind", "mismatch", "experimental", "gone", "removed", "moved", "unconfirmed", "late", "offline", "wrong_machine", "not_paired", "address", "refused", "desktop"] as const) assert.ok(sayWhy(w, "Studio").text.length > 10);
});

test("nothing is asked for without the right to it", async () => {
  const chat = { project: "/shop", cwd: "/home/you/work/shop", node: null };
  assert.equal(gateOf({ access: "unknown", level: "admin", chat }), null);
  assert.equal(gateOf({ access: "none", level: "admin", chat }), null);
  assert.equal(gateOf({ access: "drive", level: null, chat }), null);
  assert.equal(gateOf({ access: "drive", level: "admin", chat: null }), null);
  assert.deepEqual(gateOf({ access: "drive", level: "admin", chat }), GATE);
  assert.equal(gateOf({ access: "drive", level: "work", chat })?.file, "level");
  assert.equal(gateOf({ access: "mirror", level: "admin", chat })?.file, "other_machine");
  for (const [node, file] of [["", true], ['{"id":""}', true], ['{"id":"ab"}', "other_machine"], ["ab", "other_machine"], ["{", "other_machine"]] as const) assert.equal(gateOf({ access: "drive", level: "admin", chat: { ...chat, node } })?.file, file);
  const { reports, asked } = desk();
  for (const gate of [null, { ...GATE, file: "level" as const }, { ...GATE, file: "other_machine" as const }]) { reports.allow(AT, gate); assert.equal(why(await reports.read(AT, shown(REPORT))), gate ? gate.file : "unread"); }
  assert.equal(why(await reports.read({ nodeId: "m", chatId: "c" }, shown(REPORT))), "unread", "the same chat id on another desktop");
  assert.equal(asked.length, 0);
});

test("a late answer is thrown away: background, another access, leaving, unpairing", async () => {
  for (const [what, act] of [["pause", (r) => r.pause()], ["access", (r) => r.allow(AT, { ...GATE, file: "level" })], ["left and opened again", (r) => { r.allow(AT, null); r.allow(AT, GATE); }], ["unpaired", (r) => r.forget("n")], ["all", (r) => r.forget(null)]] as [string, (r: ReturnType<typeof createReports>) => void][]) {
    let go!: () => void;
    const { reports, asked } = desk({ hold: new Promise((ok) => { go = ok; }) }), before = reports.fresh(AT), got = reports.read(AT, shown(REPORT));
    act(reports);
    go();
    assert.equal(why(await got), "late", what);
    assert.equal(asked.length, 1, "and the second question isn't asked");
    assert.notEqual(reports.fresh(AT), before);
  }
  const { reports } = desk(), mark = reports.mark(AT);
  reports.pause();
  assert.equal(reports.mark(AT), mark, "the copy in the chat stays open over a pause");
  const gone = desk({ file: { status: 401, body: { why: "unpaired" } } });
  assert.equal(why(await gone.reports.read(AT, shown(REPORT))), "removed");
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
  for (const s of all.filter(lacks)) { const got = await reports.read(at, s); end.push(got.ok ? got.size : got.why); }
  assert.deepEqual(end, ["more", "same", "same", "gone", "outside", "kind", "no_path"]);
  assert.deepEqual(all.filter((s) => !lacks(s)).map((s) => s.kept!.is), ["whole", "whole", "whole", "whole", "whole", "limit"]);
  assert.equal(page.session.project, project);
});

test("nothing that ships reaches the mock, the network, storage, a log, a link or a web view", () => {
  for (const [dir, allowed] of [["../../shared/chatReports/", /^\.\/[a-z]+\.ts$|^\.\.\/node\/index\.ts$/], ["../../mobile/src/chatReports/", /^\.\/\w+$|^\.\.\/sidebar$|^react(-native|-native-safe-area-context)?$|^\.\.\/\.\.\/\.\.\/shared\/chatReports\/index\.ts$/]] as const) {
    const at = new URL(dir, import.meta.url), files = readdirSync(at);
    assert.ok(files.length >= 5);
    for (const f of files) {
      const text = readFileSync(new URL(f, at), "utf8");
      for (const [, from] of text.matchAll(/^(?:import|export|\})[^;]*? from "([^"]+)"/gm)) assert.match(from!, allowed, f);
      assert.doesNotMatch(text, /\bfetch\(|console\.|AsyncStorage|Linking|WebView|XMLHttp|<Image|dangerously/, f);
    }
  }
});
