/**
 * node --test contract/helpers.check.ts — cards that start helpers, here and on another machine.
 *
 * What the bridge sends and does is in answers.json, from its own gateway with no helper behind
 * it. The rest is what may leave the phone: an Allow only for exactly what was shown.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkCard, createDesktopClient, createMystical, helperCard, resume, sameCard, startsHelpers, type Card, type CardRef, type DesktopClient, type HelperStart, type HelperYes, type NodeLink, type Run } from "../shared/node/index.ts";
import { createDemoWorld, IDS, manualClock } from "./mock/index.ts";

interface Said { name: string; path: string; sent?: Record<string, unknown>; body: Run; got?: Record<string, unknown> }
const { answers } = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[] };
const said = (name: string): Said => { const a = answers.find((x) => x.name === name); assert.ok(a, name); return a; };
const cardOf = (name: string): Card => structuredClone(said(name).body.pending[0]!);
const AWAY = "a card for helpers on another machine", HERE = "a card for helpers here", TURN = "0".repeat(31) + "1";

const read = (card: Card): HelperStart => { const got = helperCard(card); assert.ok(got?.can === "allow_once", JSON.stringify(got)); return got.start; };
const yes = (card: Card): HelperYes => { const start = read(card); return { start, accepts: [...start.unsaid] }; };
const bar = (card: Card) => { const got = helperCard(card); return got?.can === "deny" ? got.bar : got?.can ?? null; };
const why = (r: { ok: boolean; problem?: { kind: string; message: string } }) => (r.ok ? "ok" : `${r.problem!.kind}: ${r.problem!.message}`);

/** A desktop on which `waits` is what its turn lists, and every request is kept. */
function desk(waits: () => unknown[], turn: { exited?: boolean; respond?: "lost" | "never" | 409; run?: "never" | 404 } = {}) {
  const asked: { method: string; path: string; body?: unknown }[] = [];
  const run = () => ({ status: "running", now: 1, events: [], next_cursor: 0, pending: waits(), boot: null, waiting: false, exited: turn.exited ?? false });
  const link: NodeLink = { async request(r) {
    asked.push({ method: r.method, path: r.path, body: r.body });
    if (r.method === "GET") {
      if (turn.run === "never") throw Object.assign(new Error("gone"), { code: "not_sent" });
      return turn.run ? { status: 404, body: { error: "not found" } } : { status: 200, body: run() };
    }
    if (turn.respond === 409) return { status: 409, body: { error: "no such pending request" } };
    if (turn.respond) throw Object.assign(new Error("gone"), { code: turn.respond === "lost" ? "no_reply" : "not_sent" });
    return { status: 200, body: { ...run(), pending: [], noted: false } };
  } };
  return { d: createDesktopClient(link, "a".repeat(32)), asked, posts: () => asked.filter((r) => r.method === "POST") };
}
const ref = (card: Card): CardRef => ({ chatId: IDS.longChat, jobId: TURN, card });

test("the bridge's card for another machine is read whole, and says what it leaves out", () => {
  const start = read(cardOf(AWAY));
  assert.deepEqual([start.machine, start.folder, start.how, start.label], ["Attic", "/srv/work/other", "explicit", "Folder named by the agent"]);
  assert.match(start.why, /\/home\/you\/work\/shop/); // another project than the chat's own, and the whole path of both
  assert.match(start.use, /Attic's own logins/);
  assert.deepEqual(start.tasks.map((t) => [t.name, t.writes, t.cut, [...t.preview].length]), [["Rules", false, true, 140], ["Fix", true, false, 18]]);
  assert.deepEqual(start.unsaid, ["machine_id", "full_tasks"]);
  const short = cardOf(AWAY), cut = short.target!.tasks, one = "• Fix (writes in its own worktree): Correct the total.";
  short.summary = "Start 1 helper on Attic"; short.target!.tasks = one; short.detail = short.detail!.replace(cut, one);
  assert.deepEqual(read(short).unsaid, ["machine_id"]);
});

test("what the bridge does with an answer, as recorded", () => {
  const did = (name: string) => said(name).got as { starts: unknown[]; agent: string } & Record<string, unknown>;
  assert.equal(did("helpers on another machine denied").starts.length, 0);
  assert.equal(did("helpers on another machine allowed").starts.length, 1);
  // The reply to a yes that started nothing is the same reply: only the agent is told.
  assert.equal(said("allowed, but the folder moved").body.status, "running");
  assert.deepEqual(did("allowed, but the folder moved").starts, []);
  assert.match(did("allowed, but the folder moved").agent, /Nothing was started/);
  assert.deepEqual((did("helpers on another machine allowed for the chat")["a later call"] as { card: boolean }).card, false, "why the wider Allow isn't sent from here");
  assert.deepEqual([did("Bypass picked while helpers wait").waits, did("Bypass picked while helpers wait").starts.length], [false, 1], "why Bypass waits for the card");
  // Two machines of one name: nothing but the request's own id differs.
  const [a, b] = [cardOf(AWAY), cardOf("the same card, for another machine of that name")];
  assert.notEqual(a.request_id, b.request_id);
  assert.deepEqual({ ...a, request_id: "" }, { ...b, request_id: "" });
});

test("an Allow without what was shown never leaves, nor a wider one; a Deny does", async () => {
  for (const name of [AWAY, HERE]) {
    const card = cardOf(name), { d, asked, posts } = desk(() => [card]);
    for (const more of [undefined, {}, { scope: "chat" as const }, { scope: "turn" as const }]) assert.match(why(await d.answerPermission(ref(card), "allow", more)), /^invalid/);
    assert.equal(asked.length, 0);
    assert.equal(why(await d.answerPermission(ref(card), "deny", { say: "Not there" })), "ok");
    assert.deepEqual([asked.length, posts()[0]!.body], [1, { request_id: card.request_id, behavior: "deny", message: "Not there" }]);
  }
  const card = cardOf(AWAY), { d, asked } = desk(() => [card]), all = yes(card);
  const other = { ...all.start, folder: "/srv/work/shop" };
  for (const helpers of [{ ...all, accepts: [] }, { ...all, accepts: ["machine_id"] }, { start: all.start }, { ...all, start: other }, { ...all, start: { ...all.start, machine: "Cellar" } },
    { ...all, start: { ...all.start, tasks: all.start.tasks.slice(1) } }, {}] as HelperYes[]) assert.match(why(await d.answerPermission(ref(card), "allow", { helpers })), /^invalid/);
  assert.match(why(await d.answerPermission(ref(card), "allow", { helpers: all, scope: "chat" })), /one card at a time/);
  assert.equal(asked.length, 0);
});

test("the shown card is allowed once, after one look and with nothing added", async () => {
  const card = cardOf(AWAY), { d, asked } = desk(() => [structuredClone(card)]);
  assert.equal(why(await d.answerPermission(ref(card), "allow", { helpers: yes(card) })), "ok");
  assert.deepEqual(asked.map((r) => r.method), ["GET", "POST"]);
  assert.deepEqual(asked[1], { method: "POST", path: `/node/api/run/${TURN}/respond`, body: { request_id: card.request_id, behavior: "allow" } });
});

test("a card that was replaced, changed or went away takes no Allow", async () => {
  const card = cardOf(AWAY), helpers = yes(card);
  const moved = (f: (c: Card) => void): Card => { const c = structuredClone(card); f(c); return c; };
  const to = (machine: string, folder: string) => moved((c) => {
    c.detail = c.detail!.replace("Machine: Attic", `Machine: ${machine}`).replace(`Folder: ${c.target!.path}`, `Folder: ${folder}`);
    c.summary = `Start 2 helpers on ${machine}`; c.input = { machine, folder }; c.target = { ...c.target!, machine, path: folder };
  });
  const cases: Record<string, unknown[]> = {
    gone: [], "another machine": [to("Cellar", "/srv/work/other")], "another folder": [to("Attic", "/srv/work/moved")],
    "only the target moved": [moved((c) => { c.target!.path = "/srv/work/moved"; })], "no target now": [moved((c) => { delete c.target; })],
    "the same words under a new id": [cardOf("the same card, for another machine of that name")], "listed twice": [card, card],
  };
  for (const [name, waits] of Object.entries(cases)) {
    const { d, posts } = desk(() => waits);
    assert.match(why(await d.answerPermission(ref(card), "allow", { helpers })), /changed or went away/, name);
    assert.equal(posts().length, 0, name);
    for (const c of waits as Card[]) assert.equal(sameCard(ref(card), ref(c)), name === "listed twice", name);
  }
  for (const [turn, kind] of [[{ exited: true }, /^invalid/], [{ run: 404 }, /^not_found/], [{ run: "never" }, /^unreachable/]] as const) {
    const { d, posts } = desk(() => [card], turn);
    assert.match(why(await d.answerPermission(ref(card), "allow", { helpers })), kind);
    assert.equal(posts().length, 0);
  }
});

test("a card with a part missing, broken or at odds with itself can only be denied", async () => {
  const but = (f: (c: Record<string, any>) => void): Card => { const c = cardOf(AWAY) as unknown as Record<string, any>; f(c); return c as unknown as Card; };
  const target = (more: object) => but((c) => { Object.assign(c.target, more); });
  /** The same new value everywhere, so only its own shape is wrong. */
  const folder = (path: string) => but((c) => { c.target.path = c.input.folder = path; c.detail = c.detail.replace("Folder: /srv/work/other", () => `Folder: ${path}`); });
  const machine = (name: string) => but((c) => { c.target.machine = c.input.machine = name; c.detail = c.detail.replace("Machine: Attic", () => `Machine: ${name}`); c.summary = `Start 2 helpers on ${name}`; });
  const tasks = (lines: string) => but((c) => { c.detail = c.detail.replace(c.target.tasks, () => lines); c.target.tasks = lines; c.summary = `Start ${lines.split("\n").length} helpers on Attic`; });
  const cases: [string, Card, string][] = [
    ["no target", but((c) => { delete c.target; }), "missing"], ["a null one", but((c) => { c.target = null; }), "missing"], ["a word for one", but((c) => { c.target = "Attic"; }), "missing"], ["a list", but((c) => { c.target = []; }), "missing"],
    ["no machine", target({ machine: undefined }), "missing"], ["a blank one", target({ machine: " " }), "missing"], ["no folder", target({ path: undefined }), "missing"], ["a number", target({ path: 7 }), "missing"],
    ["not a full path", folder("work/other"), "malformed"], ["a home path", folder("~/other"), "malformed"], ["one with a way up", folder("/srv/work/../other"), "malformed"], ["a double slash", folder("//srv/other"), "malformed"],
    ["a folder that turns the text", folder("/srv/‮other"), "malformed"], ["a second line in it", folder("/srv/work\n/other"), "malformed"], ["a space nobody sees", folder("/srv/work/other​"), "malformed"],
    ["a machine that turns the text", machine("Attic‮"), "malformed"], ["who picked it, unknown", target({ how: "guessed" }), "malformed"], ["no reason", target({ why: "" }), "malformed"], ["no use", target({ use: null }), "malformed"], ["no tasks", target({ tasks: "" }), "malformed"],
    ["a line that reads two ways", tasks("• Rules (read only): hi (writes in its own worktree): Rewrite it all."), "malformed"], ["a line of no kind", tasks("• Rules: Rewrite it all."), "malformed"],
    ["a wider scope than it has", but((c) => { c.scopes = ["turn", "chat"]; }), "malformed"], ["scopes that aren't a list", but((c) => { c.scopes = "chat"; }), "malformed"],
    ["another folder in its words", target({ path: "/srv/work/shop" }), "disagrees"], ["another folder in its input", but((c) => { c.input.folder = "/srv/work/shop"; }), "disagrees"], ["another machine in its title", but((c) => { c.summary = "Start 2 helpers on Cellar"; }), "disagrees"],
    ["more helpers than it lists", but((c) => { c.summary = "Start 3 helpers on Attic"; }), "disagrees"], ["no words", but((c) => { delete c.detail; }), "disagrees"],
    ["an id that comes back", but((c) => { c.request_id = "cx-1"; }), "unknown"], ["a tool nobody knows with a target", but((c) => { c.tool_name = "spawn_somewhere"; }), "unknown"], ["no tool's name", but((c) => { delete c.tool_name; delete c.target; }), "unknown"],
  ];
  for (const [name, card, want] of cases) {
    assert.equal(bar(card), want, name);
    const { d, asked, posts } = desk(() => [card]);
    for (const helpers of [undefined, yes(cardOf(AWAY))]) assert.match(why(await d.answerPermission(ref(card), "allow", helpers && { helpers })), /^invalid/, name);
    assert.equal(asked.length, 0, name);
    assert.equal(why(await d.answerPermission(ref(card), "deny")), "ok", name);
    assert.equal(posts().length, 1, name);
  }
  assert.equal(read(machine("خانه‌ی من")).machine, "خانه‌ی من");
  assert.equal(read(folder("/")).folder, "/");
});

test("a card for helpers here names no folder, so nothing here allows it", async () => {
  const card = cardOf(HERE), got = helperCard(card);
  assert.ok(got?.can === "deny" && got.bar === "local");
  assert.match(got.message, /which folder/);
  assert.deepEqual(got.tasks.map((t) => [t.name, t.writes, t.cut]), [["Claude", false, true], ["Claude", true, false]]);
  assert.ok(!JSON.stringify(card).includes("/home/"), "and no other field of it does");
  assert.equal(bar({ ...card, detail: undefined }), "local");
});

test("every other card is answered as before", async () => {
  const bash: Card = { request_id: "req-1", kind: "permission", tool_name: "Bash", summary: "Start 2 helpers", input: { command: "npm test" }, scopes: ["turn"] };
  assert.deepEqual([startsHelpers(bash), helperCard(bash), helperCard(cardOf("a turn with a permission card"))], [false, null, null]);
  const { d, asked } = desk(() => [bash]);
  assert.equal(why(await d.answerPermission(ref(bash), "allow", { scope: "turn" })), "ok");
  assert.deepEqual(asked.map((r) => r.method), ["POST"]);
  assert.match(why(await d.answerPermission(ref(bash), "allow", { helpers: yes(cardOf(AWAY)) })), /doesn't start helpers/);
});

test("a lost reply is looked up and never sent again", async () => {
  const card = cardOf(AWAY);
  for (const [respond, kind] of [["lost", /^uncertain/], ["never", /^unreachable/], [409, /^conflict/]] as const) {
    const { d, posts } = desk(() => [card], { respond });
    assert.match(why(await d.answerPermission(ref(card), "allow", { helpers: yes(card) })), kind);
    assert.equal(posts().length, 1);
  }
  const clock = manualClock(), world = createDemoWorld({ clock });
  const app = createMystical({ link: world.link, pairing: world.pairing }), d = app.desktop(IDS.studio);
  const { at } = await asking(d, clock, "spawn helpers there");
  world.lose("reply");
  const before = world.traffic.filter((r) => r.method === "POST").length;
  assert.match(why(await d.answerPermission(at, "allow", { helpers: yes(at.card) })), /^uncertain/);
  assert.equal((await checkCard(d, at)).state, "recorded");
  assert.match(why(await d.answerPermission(at, "allow", { helpers: yes(at.card) })), /changed or went away/);
  assert.equal(world.traffic.filter((r) => r.method === "POST").length, before + 1);
});

type Clock = ReturnType<typeof manualClock>;
/** A chat on the mock whose turn waits at a card. */
async function asking(d: DesktopClient, clock: Clock, prompt: string): Promise<{ at: CardRef; id: string }> {
  const made = await d.createChat({ project: "/shop" });
  assert.ok(made.ok);
  const sent = await d.send({ chatId: made.value.id, project: "/shop", prompt, key: `draft-${prompt.length}` });
  assert.ok(sent.ok && sent.value.state === "started");
  clock.step(5000);
  const now = await resume(d, made.value.id);
  assert.ok(now.ok && now.value.run?.pending.length === 1);
  return { id: made.value.id, at: { chatId: made.value.id, jobId: sent.value.jobId, card: now.value.run.pending[0]! } };
}

test("Bypass isn't picked while such a card waits, and says so where it can't look", async () => {
  const clock = manualClock(), world = createDemoWorld({ clock }), desk_ = world.desktop(IDS.studio);
  const d = createMystical({ link: world.link, pairing: world.pairing }).desktop(IDS.studio), bypass = { permissionMode: "bypassPermissions", confirmed: true };
  const picks = () => world.traffic.filter((r) => r.path.endsWith("session/settings")).length;
  for (const [prompt, name] of [["spawn helpers there", AWAY], ["delegate it here", HERE]] as const) {
    const { at, id } = await asking(d, clock, prompt);
    const { gateway: _g, at: _at, request_id: _id, ...real } = cardOf(name) as Card & { gateway?: true }, { request_id: _mine, ...mock } = at.card;
    assert.deepEqual(mock, real, "the mock's card is the bridge's");
    assert.equal(startsHelpers(at.card), true);
    for (const pick of [bypass, { ...bypass, turn: at.jobId }, { ...bypass, turn: "no id/" }]) assert.match(why(await d.controls.choose(id, pick)), /^invalid/);
    desk_.setLevel("run");
    assert.match(why(await d.controls.choose(id, bypass)), /say which turn/);
    assert.match(why(await d.controls.choose(id, { ...bypass, turn: at.jobId })), /answer that first/);
    desk_.setLevel("admin");
    assert.equal(picks(), 0);
    assert.equal(why(await d.controls.choose(id, { permissionMode: "plan" })), "ok"); // it allows no card
    assert.equal(why(await d.answerPermission(at, "deny")), "ok");
    assert.equal(why(await d.controls.choose(id, bypass)), "ok");
    clock.step(60_000);
    await d.controls.choose(id, { permissionMode: "default" });
    world.traffic.length = 0;
  }
  for (const t of ["lan", "tailscale", "cloudflare"] as const) world.down.add(t);
  assert.match(why(await d.controls.choose(IDS.longChat, bypass)), /^unreachable/);
});
