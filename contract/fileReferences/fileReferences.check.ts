/** node --test contract/fileReferences/fileReferences.check.ts. Invented desktops, chats and paths. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { answersIn, createFileReferences, doubtOf, factsOf, gateOf, mentionsIn, pathIn, readMention, sayWhy, written, type Found, type Gate, type Got, type Mention } from "../../shared/fileReferences/index.ts";
import { createDemoWorld, IDS, manualClock } from "../mock/index.ts";
import { MockNamedFiles, treeAt } from "./mock.ts";

const MAIN = "/home/you/work/shop", main = treeAt("/shop", "main", { is_main: true }), A = treeAt("/shop", "wt/a"), B = treeAt("/shop", "wt/b");
const p = (...spans: [t: string, text: string][]) => [{ t: "p", spans: spans.map(([t, text]) => ({ t, text })) }];
const names = (blocks: Parameters<typeof mentionsIn>[0], prose = false) => mentionsIn(blocks, { prose }).map(written);
const name = (s: string): Mention => { const m = readMention(s); assert.ok(m, s); return m; };
const why = (r: Got<unknown>) => (r.ok ? "ok" : r.why);

/** A chat in /shop on Studio, and one with the same id on Laptop. */
function demo(cwd: string = A.path) {
  const world = createDemoWorld({ clock: manualClock(), latencyMs: 0 }), chatId = IDS.longChat;
  const on = (id: string) => { const d = world.desktop(id), m = new MockNamedFiles(d); m.trees.set("/shop", [{ ...main }, { ...A }, { ...B }]); return m; };
  const studio = on(IDS.studio), laptop = on(IDS.laptop), refs = createFileReferences({ link: world.link });
  studio.rows.set(chatId, { cwd });
  const at = { nodeId: IDS.studio, chatId }, seen: Gate = { files: "yes", project: "/shop", folder: cwd };
  const look = (s = "src/basket.ts:12", gate = seen) => refs.look(at, gate, name(s));
  const found = async (s?: string): Promise<Found> => { const r = await look(s); assert.ok(r.ok, why(r)); return r.value; };
  return { world, studio, laptop, refs, at, seen, look, found, chatId };
}

test("only whole paths in the agent's own paragraphs and lists are names", () => {
  assert.deepEqual(names([...p(["text", "See "], ["code", "src/a.ts:12"], ["text", ", "], ["code", "./b/c.py"], ["text", " and "], ["code", "src/a.ts:12"]), { t: "li", spans: [{ t: "code", text: "package.json" }] }]), ["src/a.ts:12", "b/c.py", "package.json"]);
  for (const t of ["quote", "h", "code"]) assert.deepEqual(names([{ t, spans: [{ t: "code", text: "src/a.ts" }] }]), [], t);
  assert.deepEqual(names(p(["link", "src/a.ts"])), []);
  assert.deepEqual(names(p(["text", "[see "], ["code", "src/a.ts"], ["text", " here](x.md)"])), [], "a link that is drawn as text");
  assert.deepEqual(names(p(["text", "app/[id]/"], ["code", "a.ts"])), [], "part of a longer name");
  assert.deepEqual(names(p(["code", "a.ts"], ["text", ":12"])), [], "its line would be lost");
  const prose = "Look at src/a.ts, (lib/b.py:3). Not app/[id]/page.tsx, https://x.io/a.ts, www.x.io/a.md, x.com/a.md, café/b.ts, a\\b.ts, Node.js, a.ts, <img src=\"i/a.png\"> or ![p](i/b.png)";
  assert.deepEqual(names(p(["text", prose])), [], "plain words need `prose`");
  assert.deepEqual(names(p(["text", prose]), true), ["src/a.ts", "lib/b.py:3"]);
  for (const s of ["and/or", "console.log", "process.env", "Node.js", "npm test", "--x.ts", "a.ts:0", "me@x.md", "origin/feat/x", "src/lib/", "*.ts", "a/‮b.ts", "a.ts\n", `${"a/".repeat(260)}a.ts`]) assert.equal(readMention(s), null, s);
  assert.deepEqual(["a/b.ts:12-20", "a/b.ts:12:5"].map((s) => name(s).line), [12, 12]);
  assert.equal(names(p(...Array.from({ length: 90 }, (_, i): [string, string] => (i % 2 ? ["text", " "] : ["code", `a/${i}.ts`])))).length, 20);
});

test("only a turn whose every result says it didn't fail holds an answer", () => {
  const text = { type: "text", text: "Can't read `src/a.ts`" }, result = (is_error?: unknown) => ({ type: "result", result: text.text, ...(is_error === undefined ? {} : { is_error }) });
  assert.ok(answersIn([text, result(false)])); assert.ok(answersIn([result(false), text, result(false)]));
  for (const events of [[], [text], [text, result()], [text, result(true)], [text, result(null)], [text, result(0)], [text, result("false")], [text, result(false), result()], [text, result(false), result(true)], [text, result(false), { type: "error" }], [text, { type: "stopped" }, result(false)]]) assert.ok(!answersIn(events), JSON.stringify(events));
});

test("odd paths are said and never repaired, and one checkout inside another isn't ours", async () => {
  const d = demo();
  for (const [s, w] of [["../a.ts", "climbs"], ["a/../../b.ts", "climbs"], ["/home/you/../b.ts", "climbs"], ["~/a.md", "home"], ["a//b.ts", "odd"], [".//a.ts", "odd"], ["a/./b.ts", "odd"], [".git/hooks/a.sh", "git"], ["x/.GIT/a.md", "git"]] as const) {
    assert.equal(name(s).stop, w, s); assert.equal(why(await d.look(s)), w, s);
  }
  assert.equal(d.world.traffic.length, 0, "nothing is asked for any of them");
  const inner = `${MAIN}/.claude/worktrees/x`, all = [MAIN, inner, A.path];
  const of = (folder: string, s: string) => { const r = pathIn(folder, all, name(s)); return r.ok ? r.path : r.why; };
  assert.deepEqual([of(MAIN, "src/a.ts"), of(MAIN, `${MAIN}/src/a.ts`), of(A.path, `${A.path}/a.ts`)], ["src/a.ts", "src/a.ts", "a.ts"]);
  assert.deepEqual([of(MAIN, ".claude/worktrees/x/a.ts"), of(MAIN, `${A.path}/a.ts`), of(A.path, `${MAIN}/a.ts`), of(MAIN, "/etc/a.conf.ini"), of(MAIN, `${MAIN}-old/a.ts`)], ["elsewhere", "elsewhere", "elsewhere", "outside", "outside"]);
});

test("one press names desktop, checkout, file and line, and the second gives Files exactly that", async () => {
  const d = demo(), f = await d.found();
  assert.deepEqual(factsOf(f.choices[0]!, f.mention, "Studio", "Shop"), [["Desktop", "Studio"], ["Project", "Shop"], ["Checkout", "Worktree, on wt/a"], ["Folder", A.path], ["File", "src/basket.ts"], ["Line", "12"]]);
  const r = await d.refs.target(f, f.choices[0]!);
  assert.deepEqual(r, { ok: true, value: { place: { nodeId: IDS.studio, project: "/shop", path: A.path, branch: "wt/a", main: false }, path: "src/basket.ts", line: 12 } });
  assert.ok(d.world.traffic.every((t) => t.method === "GET" && t.nodeId === IDS.studio && /^\/node\/(info$|api\/(sessions\/\w+\?cursor=1000000000&tail=1$|git\/worktrees\?))/.test(t.path)), "no file, folder, search or file-refs route");
  assert.equal(d.world.traffic.length, 6);
  assert.equal(why(await d.refs.target(f, f.choices[0]!)), "late", "a yes is good once");
  const g = await d.found("a.ts");
  assert.equal(why(await d.refs.target(g, { ...g.choices[0]!, path: "private.ts" })), "late", "only a choice made here");
  assert.match(doubtOf(g.mention, 1), /doesn't say in which checkout.*top of the checkout/);
  assert.ok(!("line" in ((await d.refs.target(g, g.choices[0]!)) as { value: object }).value));
});

test("two worktrees on the same commit stay two, and a chat that moves between them opens neither", async () => {
  assert.equal(A.head, B.head);
  const d = demo(), f = await d.found();
  d.studio.rows.set(d.chatId, { cwd: B.path });
  assert.equal(why(await d.refs.target(f, f.choices[0]!)), "changed");
  assert.equal(why(await d.look()), "moved", "the screen still says the old folder");
  const r = await d.look("src/basket.ts", { ...d.seen, folder: B.path });
  assert.ok(r.ok); assert.deepEqual(r.value.choices.map((c) => c.place.path), [B.path]);
  d.studio.rows.set(d.chatId, { cwd: B.path, project: "/notes" });
  assert.equal(why(await d.refs.target(r.value, r.value.choices[0]!)), "changed", "another project");
});

test("an agent that went on in another worktree makes two choices, and neither is taken for the person", async () => {
  const d = demo(MAIN);
  d.studio.rows.set(d.chatId, { cwd: MAIN, work_cwd: A.path });
  const f = await d.found();
  assert.deepEqual(f.choices.map((c) => [c.place.path, c.moved]), [[MAIN, false], [A.path, true]]);
  assert.match(doubtOf(f.mention, 2), /two checkouts/);
  const r = await d.refs.target(f, f.choices[1]!);
  assert.ok(r.ok); assert.equal(r.value.place.path, A.path);
  const one = await d.found(`${A.path}/a.ts`);
  assert.deepEqual(one.choices.map((c) => c.place.path), [A.path], "a whole path fits one of the two");
  d.studio.trees.set("/shop", [main, B]);
  assert.equal(why(await d.refs.target(one, one.choices[0]!)), "gone");
  assert.equal(why(await d.look()), "gone", "the main checkout doesn't take over");
});

test("a checkout that is gone, switched, shut or on no branch gives a reason and no target", async () => {
  const d = demo(), set = (...t: typeof main[]) => d.studio.trees.set("/shop", t);
  for (const [trees, w] of [[[main, B], "gone"], [[main, { ...A, branch: "wt/z" }], "changed"], [[main, { ...A, rel: null }], "shut"], [[main, { ...A, branch: "", detached: true }], "detached"], [[], "no_list"], [[main, { ...A, path: 7 as never }], "unread"], [[main, A, A], "unread"]] as const) {
    set(main, A, B);
    const f = await d.found();
    set(...trees);
    assert.equal(why(await d.refs.target(f, f.choices[0]!)), w);
  }
});

test("access, origin and other machines", async () => {
  const chat = { project: "/shop", origin: "dashboard", node: "", cwd: A.path };
  const files = (o: object, access: "drive" | "read" | "mirror" = "read", level: "run" | "work" | "admin" = "work") => gateOf({ access, level, chat: { ...chat, ...o } })?.files;
  assert.deepEqual([files({}), files({}, "drive", "admin"), files({}, "drive", "run"), files({}, "mirror"), files({ node: "n1" }), files({ node: '{"id":""}' })], ["yes", "yes", "level", "other_machine", "other_machine", "yes"]);
  assert.deepEqual([files({ origin: null }), files({ origin: "team:x" }), files({ origin: "device-run:x" }), files({ device: "{}" }), files({ cwd: null }), files({ cwd: "shop" })], ["origin", "origin", "origin", "origin", "no_folder", "no_folder"]);
  assert.equal(gateOf({ access: "unknown", level: "work", chat }), null);
  const d = demo(), f = await d.found(), n = d.world.traffic.length;
  assert.equal(why(await d.look("a/b.ts", { ...d.seen, files: "level" })), "level"); assert.equal(d.world.traffic.length, n);
  d.world.desktop(IDS.studio).setLevel("run");
  assert.equal(why(await d.refs.target(f, f.choices[0]!)), "level", "lowered since the look");
  d.world.desktop(IDS.studio).setLevel("work");
  for (const [o, w] of [[{ origin: "mirror:9" }, "other_machine"], [{ node: '{"id":"n2"}' }, "other_machine"], [{ origin: "somewhere" }, "origin"], [{ origin: 5 }, "origin"], [{ origin: "device-run:x" }, "origin"], [{ device: "{}" }, "origin"], [{ cwd: "" }, "no_folder"], [{ id: "x" }, "unread"], [{ work_cwd: 5 }, "unread"]] as const) {
    d.studio.rows.set(d.chatId, { cwd: A.path, ...o }); assert.equal(why(await d.look()), w, JSON.stringify(o));
  }
});

test("the same ids on two desktops never cross, and silence, unpairing and the background end a look", async () => {
  const d = demo();
  d.laptop.rows.set(IDS.laptopChat, { cwd: A.path });
  const other = await d.refs.look({ nodeId: IDS.laptop, chatId: IDS.laptopChat }, d.seen, name("a/b.ts"));
  assert.ok(other.ok); assert.equal(other.value.choices[0]!.place.nodeId, IDS.laptop);
  let f = await d.found();
  d.refs.forget(IDS.laptop);
  assert.equal(why(await d.refs.target(other.value, other.value.choices[0]!)), "late");
  assert.equal(why(await d.refs.target(f, f.choices[0]!)), "ok", "the other desktop's look stands");
  f = await d.found(); d.refs.pause();
  assert.equal(why(await d.refs.target(f, f.choices[0]!)), "late");
  for (const act of [() => d.refs.pause(), () => d.refs.forget(null)]) { const going = d.look(); act(); assert.equal(why(await going), "late"); }
  f = await d.found();
  d.world.down.add("lan");
  assert.equal(why(await d.refs.target(f, f.choices[0]!)), "offline");
  d.world.down.clear(); d.world.impostors.add(IDS.studio);
  assert.equal(why(await d.look()), "wrong_machine");
  d.world.impostors.clear(); d.world.desktop(IDS.studio).removeDevice();
  assert.equal(why(await d.look()), "removed");
  assert.equal(why(await createFileReferences({ link: { request: async () => ({ status: 200, body: null }) } }).look(d.at, d.seen, name("a/b.ts"))), "unread");
  assert.ok(sayWhy("offline", "Studio").again && !sayWhy("climbs", "Studio").again);
});
