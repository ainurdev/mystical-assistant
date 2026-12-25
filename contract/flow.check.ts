/**
 * node --test contract/flow.check.ts — a prompt that starts a flow.
 *
 * First the client against what the bridge's own handlers said (answers.json), then on the mock.
 * What must never happen: a prompt that goes out as an ordinary one though a flow was asked for,
 * a mode nobody said yes to, a second request.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkSend, createDesktopClient, createMystical, FLOW_TRIMS, refuseFlow, type FlowStart, type LinkRequest, type NodeLink, type SendInput, type SendResult } from "../shared/node/index.ts";
import { createDemoWorld, FlowStarts, IDS, manualClock } from "./mock/index.ts";

type Body = Record<string, any>;
interface Said { name: string; method: string; path: string; sent?: Body; status: number; body: Body; got?: Body }
const { answers } = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[] };
const said = (name: string): Said => { const a = answers.find((x) => x.name === name); assert.ok(a, `no answer recorded for "${name}"`); return a; };
const kind = (r: SendResult) => (r.ok ? r.value.state : r.problem.kind);
const words = (r: SendResult) => (r.ok ? "" : r.problem.message);

const FIX: FlowStart = { id: "fix", by: "you" };
/** As contract/flows' FlowSend.run has it: every field, empty for the chat's own. */
const PRESET = { model: "opus", mode: "bypassPermissions", effort: "max", trim: "lite", style: "Concise" };

/** A desktop that answers with these recordings: the chat, its flow, and one for the prompt. */
function real(page: string, open: string | Body, run: string) {
  const sent: LinkRequest[] = [], chat = said(run).sent!.session_id as string;
  const link: NodeLink = { async request(r) {
    sent.push(r);
    if (r.method === "POST") return { status: said(run).status, body: said(run).body };
    if (r.path === `/node/api/sessions/${chat}?tail=1`) return { status: 200, body: said(page).body };
    assert.equal(r.path, `/node/api/flow?session=${chat}`);
    return typeof open === "string" ? { status: said(open).status, body: said(open).body } : { status: 200, body: open };
  } };
  const d = createDesktopClient(link, "a".repeat(32));
  return { sent, posts: () => sent.filter((r) => r.method === "POST"), send: (flow: FlowStart, more: Partial<SendInput> = {}) =>
    d.send({ chatId: chat, project: "/shop", prompt: said(run).sent!.prompt, key: "draft-0001", flow, ...more }) };
}

test("the request is the one the bridge started a flow with, once, after two reads", async () => {
  const HERE = "the turns that began flows";
  for (const [run, flow, how] of [["a flow with its preset", { ...FIX, run: PRESET }, "started"], ["a flow that is held", FIX, "held"], ["a flow while flows are off", FIX, "invalid"],
    ["a flow nobody has", { id: "paint", by: "you" }, "invalid"], ["a flow with a model nobody has", { ...FIX, run: { model: "nope" } }, "invalid"], ["a flow in a busy chat", { id: "ship", by: "you" }, "conflict"]] as const) {
    const t = real(HERE, "no flow yet", run), got = await t.send(flow, { confirmed: true });
    assert.equal(kind(got), how, run);
    assert.deepEqual(t.posts().map((r) => [r.path, r.body]), [["/node/api/run", said(run).sent]], run);
    assert.deepEqual([t.sent.length, "refetchChat" in got], [3, false], run);
  }
  const bold = real(HERE, { ...said("no flow yet").body, pack: true }, "Design, Bold, without the design pack");
  assert.equal(kind(await bold.send({ id: "design", by: "you", bold: true, run: null })), "started");
  assert.deepEqual(bold.posts()[0]!.body, said("Design, Bold, without the design pack").sent);
  const plain = { ...said("the same flow again").sent };
  const empty = real(HERE, "no flow yet", "the same flow again");
  await empty.send({ ...FIX, bold: false, run: { model: "", mode: "", effort: "", trim: "", style: "" } });
  assert.deepEqual(empty.posts()[0]!.body, plain, "an empty field is the chat's own, and isn't sent");
});

test("what the bridge answers 200 to without starting that flow never leaves the phone", async () => {
  const HERE = "the turns that began flows";
  // What it really does with them: the prompt goes in as typed, or as another thing than was asked.
  assert.equal(said("the same flow again").got!.prompt, said("the same flow again").sent!.prompt);
  assert.deepEqual([said("a flow with knobs nobody has").got!.effort, said("a flow with knobs nobody has").got!.ponytail], [null, null]);
  const none = async (t: ReturnType<typeof real>, flow: FlowStart, how: string, about: RegExp) => {
    const got = await t.send(flow, { confirmed: true });
    assert.deepEqual([kind(got), t.posts().length], [how, 0], String(about));
    assert.match(words(got), about);
  };
  await none(real("a chat whose turns run on another machine", "no flow yet", "the same flow again"), FIX, "conflict", /another machine/);
  await none(real(HERE, "the flow that is open", "the same flow again"), FIX, "conflict", /open in this chat already/);
  await none(real(HERE, { ...said("the flow that is open").body, flow: { ...said("the flow that is open").body.flow, path: "design-here" } }, "the same flow again"), { id: "design", by: "you" }, "conflict", /open/);
  await none(real(HERE, "no flow yet", "Design, Bold, without the design pack"), { id: "design", by: "you", bold: true }, "conflict", /no Bold/);
  await none(real(HERE, "the flow below admin", "the same flow again"), FIX, "access", /doesn't include/);
  await none(real(HERE, { flow: {} }, "the same flow again"), FIX, "desktop", /can't read/);
  assert.equal(kind(await real("a chat that came back", "no flow yet", "the same flow again").send(FIX)), "started");
  const over = said("the flow that is open").body;
  assert.equal(kind(await real(HERE, { ...over, flow: { ...over.flow, done: ["diagnose", "review", "retro"] } }, "the same flow again").send(FIX)), "started", "one that is over can start again");
  assert.equal(kind(await real(HERE, "the flow that is open", "a flow in a busy chat").send({ id: "ship", by: "you" })), "conflict");
});

test("wrong fields and combinations are refused before anything is asked", async () => {
  const clock = manualClock(), world = createDemoWorld({ clock, latencyMs: 0 }), d = createMystical(world).desktop(IDS.studio);
  world.desktop(IDS.studio).flows = new FlowStarts();
  const send = (flow: unknown, more: object = {}) => d.send({ chatId: IDS.shortChat, project: "/notes", prompt: "Names sort wrong", key: "draft-0001", flow: flow as FlowStart, ...more });
  const before = world.traffic.length;
  for (const [what, flow, more] of [
    ["no flow named", { by: "you" }], ["an id that is none", { id: "Fix it", by: "you" }], ["nobody picked it", { id: "fix" }], ["a guess", { id: "fix", by: "guess" }],
    ["Bold on another", { ...FIX, bold: true }], ["Bold by a word", { id: "design", by: "you", bold: "yes" }], ["a command", FIX, { prompt: " /compact" }], ["no words", FIX, { prompt: " " }], ["files alone", FIX, { prompt: "", files: [{ name: "a.csv", mime: "text/csv", base64: "YSxi" }] }],
    ["Bypass without a yes", { ...FIX, run: PRESET }], ["Bypass with half a yes", { ...FIX, run: PRESET }, { confirmed: "yes" }],
    ["a mode nobody has", { ...FIX, run: { mode: "yolo" } }, { confirmed: true }], ["an effort nobody has", { ...FIX, run: { effort: "huge" } }], ["a trim nobody has", { ...FIX, run: { trim: "tiny" } }],
    ["a style over two lines", { ...FIX, run: { style: "a\nb" } }], ["a model that is none", { ...FIX, run: { model: "opus 5" } }], ["a number", { ...FIX, run: { model: 5 } }],
    ["the wire's name for a mode", { ...FIX, run: { permission_mode: "plan" } }], ["a Git level", { ...FIX, run: { git_level: "push" } }], ["an account", { ...FIX, run: { agent: "2" } }],
    ["with a profile", FIX, { profile: { id: "p_careful", mode: "default" } }], ["with a mode beside it", FIX, { permissionMode: "plan" }],
    ["the wire's own fields beside a flow id", "fix"],
  ] as [string, unknown, object?][]) assert.equal(kind(await send(flow, more)), "invalid", what);
  assert.equal(world.traffic.length, before, "nothing left the phone");
  for (const trim of FLOW_TRIMS) assert.equal(refuseFlow({ ...FIX, run: { trim } }, "x"), null);
  assert.equal(kind(await d.send({ chatId: IDS.shortChat, project: "/notes", prompt: "x", key: "draft-0001", permissionMode: "plan" })), "invalid", "an ordinary prompt still takes no mode by itself");
});

test("on the mock: a flow holds its run for one prompt, and a lost answer is looked up, not sent again", async () => {
  const clock = manualClock(), world = createDemoWorld({ clock, latencyMs: 0 }), d = createMystical(world).desktop(IDS.studio), desk = world.desktop(IDS.studio);
  const input = (flow: FlowStart, more: Partial<SendInput> = {}): SendInput => ({ chatId: IDS.shortChat, project: "/notes", prompt: "Names sort wrong", key: "draft-0001", flow, confirmed: true, ...more });
  const posts = () => world.traffic.filter((r) => r.method === "POST" && r.path === "/node/api/run").length;
  assert.equal(kind(await d.send(input(FIX))), "desktop", "a mock without flows starts none");
  assert.equal(posts(), 0);
  const flows = desk.flows = new FlowStarts();
  const mode = async () => { const s = await d.controls.settings(IDS.shortChat); return s.ok && s.value.permissionMode; };
  assert.equal(await mode(), "auto");
  assert.equal(kind(await d.send(input({ ...FIX, run: PRESET }))), "started");
  assert.deepEqual([flows.runs.at(-1)!.permission_mode, await mode(), flows.open.get(IDS.shortChat)!.path], ["bypassPermissions", "auto", "fix"]);
  assert.equal(kind(await d.send(input({ id: "ship", by: "you" }))), "conflict", "busy");
  clock.step(60_000);
  assert.equal(kind(await d.send(input(FIX))), "conflict");
  flows.finish(IDS.shortChat);

  // Switched off, held, another agent: the desktop's own no, and no flow.
  flows.off.add("ship");
  assert.match(words(await d.send(input({ id: "ship", by: "you" }))), /^SHIP is switched off/);
  assert.equal(kind(await d.send(input(FIX, { prompt: "held subject" }))), "held");
  assert.equal(flows.runs.length, 1);
  assert.equal(kind(await d.send(input(FIX, { prompt: "held subject", force: true }))), "started");
  clock.step(60_000);
  const codex = await d.createChat({ project: "/shop" });
  assert.ok(codex.ok);
  assert.ok((await d.controls.chooseProfile({ ...codex.value }, { id: "p_codex", mode: "ask" })).ok);
  assert.match(words(await d.send(input(FIX, { chatId: codex.value.id, project: "/shop" }))), /flows are Claude's/);

  // No answer: one request went out, and a look tells what became of it.
  for (const [lost, fate] of [["request", "not_seen"], ["reply", "looks_started"]] as const) {
    const page = await d.chat(IDS.shortChat);
    assert.ok(page.ok);
    const known = page.value.turns.map((t) => t.id), before = posts(), one = input({ id: "ask", by: "you" }, { prompt: `Why ${lost}?` });
    flows.finish(IDS.shortChat);
    world.lose(lost, (r) => r.method === "POST");
    assert.equal(kind(await d.send(one)), "uncertain");
    assert.equal(posts(), before + 1);
    assert.equal((await checkSend(d, one, known)).state, fate, lost);
    assert.equal(posts(), before + 1);
    clock.step(60_000);
  }
  // Somebody's own prompt with the same words in it isn't this one. The same words alone may be: flows went off mid-start.
  const page = await d.chat(IDS.shortChat), one = input(FIX);
  assert.ok(page.ok);
  const known = page.value.turns.map((t) => t.id);
  desk.sendThere(IDS.shortChat, `Again: ${one.prompt}, please`);
  assert.equal((await checkSend(d, one, known)).state, "not_seen");
  clock.step(60_000);
  desk.sendThere(IDS.shortChat, one.prompt);
  assert.equal((await checkSend(d, one, known)).state, "looks_started");
  clock.step(60_000);
  // The first read didn't get through: nothing was sent, and it may simply be tried again.
  const before = posts();
  world.down.add("lan");
  assert.equal(kind(await d.send(input({ id: "ship", by: "you" }))), "unreachable");
  assert.equal(posts(), before);
});
