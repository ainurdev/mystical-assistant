/**
 * node --test contract/helpers.check.ts — cards that start helpers, here and on another machine.
 *
 * What the bridge sends and does is in answers.json, from its own gateway with no helper behind
 * it. The rest is what may leave the phone: a Deny, and never an Allow, for such a card can't say all
 * of what it would start.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkCard, createDesktopClient, createMystical, helperCard, resume, sameCard, startsHelpers, type Card, type CardRef, type DesktopClient, type HelperStart, type NodeLink, type Run } from "../shared/node/index.ts";
import { createDemoWorld, IDS, manualClock } from "./mock/index.ts";

interface Said { name: string; path: string; sent?: Record<string, unknown>; body: Run; got?: Record<string, unknown> }
const { answers } = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[] };
const said = (name: string): Said => { const a = answers.find((x) => x.name === name); assert.ok(a, name); return a; };
const cardOf = (name: string): Card => structuredClone(said(name).body.pending[0]!);
const AWAY = "a card for helpers on another machine", TWIN = "the same card, for another machine of that name", LONG = "tasks about as long as a card shows", HERE = "a card for helpers here", TURN = "0".repeat(31) + "1";

const read = (card: Card): HelperStart => { const got = helperCard(card); assert.ok(got?.bar === "unverified" && got.start, JSON.stringify(got)); return got.start; };
const bar = (card: Card) => helperCard(card)?.bar ?? null;
/** What an older screen, or one that goes round the types, could send along. */
const words = (card: Card): object[] => { const start = helperCard(card)?.start; return [{}, { scope: "chat" }, { scope: "turn" }, { confirmed: true },
  { helpers: { start, accepts: start ? [...start.unsaid] : [] } }, { helpers: { start, accepts: ["machine_id", "full_tasks"] }, scope: "chat" }]; };
const why = (r: { ok: boolean; problem?: { kind: string; message: string } }) => (r.ok ? "ok" : `${r.problem!.kind}: ${r.problem!.message}`);

/** A desktop on which `waits` is what its turn lists, and every request is kept. */
function desk(waits: () => unknown[], respond?: "lost" | "never" | 409) {
  const asked: { method: string; path: string; body?: unknown }[] = [];
  const link: NodeLink = { async request(r) {
    asked.push({ method: r.method, path: r.path, body: r.body });
    if (respond === 409) return { status: 409, body: { error: "no such pending request" } };
    if (respond) throw Object.assign(new Error("gone"), { code: respond === "lost" ? "no_reply" : "not_sent" });
    return { status: 200, body: { status: "running", now: 1, events: [], next_cursor: 0, pending: r.method === "GET" ? waits() : [], boot: null, waiting: false, exited: false, noted: false } };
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
  const [a, b] = [cardOf(AWAY), cardOf(TWIN)];
  assert.notEqual(a.request_id, b.request_id);
  assert.deepEqual({ ...a, request_id: "" }, { ...b, request_id: "" });
});

/** No Allow of any shape reaches the link, and the Deny does, once. */
async function onlyDenied(card: Card, name: string): Promise<void> {
  const { d, asked } = desk(() => [card]);
  for (const more of [undefined, ...words(card)]) assert.match(why(await d.answerPermission(ref(card), "allow", more)), /^invalid/, name);
  assert.equal(asked.length, 0, name);
  assert.equal(why(await d.answerPermission(ref(card), "deny", { say: "Not there" })), "ok", name);
  assert.deepEqual(asked, [{ method: "POST", path: `/node/api/run/${TURN}/respond`, body: { request_id: card.request_id, behavior: "deny", message: "Not there" } }], name);
}

test("no Allow leaves for a card of the bridge's, whatever is said with it; a Deny does", async () => {
  for (const name of [AWAY, HERE, TWIN, "such a card again", LONG]) await onlyDenied(cardOf(name), name);
});

test("two machines of one name can't be told apart, so repeating what is missing proves nothing", () => {
  const [a, b] = [cardOf(AWAY), cardOf(TWIN)], shown = (c: Card) => ({ ...read(c), requestId: "" });
  assert.deepEqual(shown(a), shown(b));
  // The desktop knew which was which: the yes to the second card started helpers on the other one.
  const on = (name: string) => (said(name).got as { starts: [string][] }).starts[0]![0];
  assert.notEqual(on("helpers on another machine allowed"), on("helpers on another machine allowed for the chat"));
  assert.ok(![a, b].some((c) => JSON.stringify(c).includes(on("helpers on another machine allowed"))), "and the card has no id of it");
  assert.match(helperCard(a)!.message, /not which machine.*may not show all of a task.*Settings ▸ Nodes/);
});

test("a task of 140 characters looks like the start of a longer one; one of 139 is all there", async () => {
  const { tasks, unsaid } = read(cardOf(LONG));
  assert.deepEqual(tasks.map((t) => [t.name, [...t.preview].length, t.cut]), [["T139", 139, false], ["T140", 140, true], ["T141", 140, true]]);
  assert.equal(tasks[1]!.preview, tasks[2]!.preview);
  assert.deepEqual(unsaid, ["machine_id", "full_tasks"]);
  // Counted as the desktop counts, by letters: an emoji is one. And with every task whole the machine is still a name.
  const only = (task: string) => { const c = cardOf(AWAY), line = `• Rules (read only): ${task}`; c.summary = "Start 1 helper on Attic"; c.detail = c.detail!.replace(c.target!.tasks, () => line); c.target!.tasks = line; return c; };
  assert.deepEqual([read(only("🙂".repeat(139))).tasks[0]!.cut, read(only("🙂".repeat(140))).tasks[0]!.cut], [false, true]);
  const whole = only("Read the rules.");
  assert.deepEqual(read(whole).unsaid, ["machine_id"]);
  assert.doesNotMatch(helperCard(whole)!.message, /task/);
  await onlyDenied(whole, "every task whole");
});

test("a card that was replaced or changed is another card", () => {
  const card = cardOf(AWAY), but = (f: (c: Card) => void) => { const c = structuredClone(card); f(c); return c; };
  for (const other of [cardOf(TWIN), but((c) => { c.target!.path = "/srv/work/moved"; }), but((c) => { c.target!.machine = "Cellar"; }), but((c) => { delete c.target; })]) assert.equal(sameCard(ref(card), ref(other)), false);
  assert.equal(sameCard(ref(card), ref(structuredClone(card))), true);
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
    await onlyDenied(card, name);
  }
  assert.equal(read(machine("خانه‌ی من")).machine, "خانه‌ی من");
  assert.equal(read(folder("/")).folder, "/");
});

test("a card for helpers here names no folder, so nothing here allows it", async () => {
  const card = cardOf(HERE), got = helperCard(card);
  assert.ok(got?.bar === "local" && got.start === null);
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
});

test("a Deny whose reply is lost is looked up and never sent again, and a card that is gone says so", async () => {
  const card = cardOf(AWAY);
  for (const [respond, kind] of [["lost", /^uncertain/], ["never", /^unreachable/], [409, /^conflict/]] as const) {
    const { d, posts } = desk(() => [card], respond);
    assert.match(why(await d.answerPermission(ref(card), "deny")), kind);
    assert.equal(posts().length, 1);
  }
  const clock = manualClock(), world = createDemoWorld({ clock });
  const d = createMystical({ link: world.link, pairing: world.pairing }).desktop(IDS.studio);
  const { at } = await asking(d, clock, "spawn helpers there"), posts = () => world.traffic.filter((r) => r.method === "POST").length, before = posts();
  assert.match(why(await d.answerPermission(at, "allow")), /^invalid/);
  assert.equal(posts(), before);
  world.lose("reply");
  assert.match(why(await d.answerPermission(at, "deny")), /^uncertain/);
  assert.equal((await checkCard(d, at)).state, "recorded");
  assert.equal(posts(), before + 1);
});

/** Cards that lost or changed fields on their way through a screen, with the live request's own id. */
const mangled = (live: Card): [string, Card][] => {
  const but = (more: object, ...gone: string[]): Card => Object.fromEntries(Object.entries({ ...structuredClone(live), ...more }).filter(([k]) => !gone.includes(k))) as unknown as Card;
  return [
    ["only its id and kind", { request_id: live.request_id, kind: "permission" }], ["no tool, target or title", but({}, "tool_name", "target", "summary")],
    ["another tool", but({ tool_name: "Bash", summary: "npm test" }, "target")], ["a card from before", { ...cardOf("a turn with a permission card"), request_id: live.request_id }],
    ["a space at its id", but({ request_id: ` ${live.request_id}`, tool_name: "Bash", summary: "npm test" }, "target")],
  ];
};
const asQuestion = (live: Card, n = 1): Card => ({ request_id: live.request_id, kind: "question", questions: Array(n).fill({ question: "Which?", header: "Basket", options: [{ label: "Nothing" }] }) });

test("a card that lost what it is on the way allows no helpers, by either way to answer", async () => {
  const taken = said("helpers answered as if asked a question");
  assert.equal((taken.got as { starts: unknown[] }).starts.length, 1, "the bridge takes a question's answer as a yes");
  const through: string[] = [];
  for (const name of [AWAY, HERE]) {
    const live = cardOf(name);
    for (const [what, card] of mangled(live)) {
      const { d, posts } = desk(() => [live]);
      await d.answerPermission(ref(card), "allow");
      await d.answerPermission(ref({ ...card, scopes: ["turn", "chat"] }), "allow", { scope: "chat" });
      if (posts().length) through.push(`${live.tool_name}, ${what}: ${posts().length}`);
      const before = posts().length;
      assert.equal(why(await d.answerPermission(ref(card), "deny")), "ok", "a Deny needs the id only");
      assert.equal(posts().length, before + 1);
    }
    for (const n of [0, 1]) {
      const { d, posts } = desk(() => [live]);
      await d.answerQuestion(ref(asQuestion(live, n)), Array(n).fill({ header: "Basket", labels: ["Nothing"] }));
      if (posts().length) through.push(`${live.tool_name}, as a question with ${n}`);
    }
  }
  assert.deepEqual(through, []);
});

test("Mystical's other cards are answered after one look, only as they are now, and never twice", async () => {
  const run: Card = { request_id: "gw-0000000000aa", kind: "permission", tool_name: "Bash", summary: "npm test", detail: "npm test", input: { command: "npm test" }, cmd: { complete: true, digest: "d" }, scopes: ["turn"] };
  const asks = asQuestion({ ...run, request_id: "gw-0000000000bb" }), reply = [{ header: "Basket", labels: ["Nothing"] }];
  const go = (d: DesktopClient, card: Card) => (card.kind === "question" ? d.answerQuestion(ref(card), reply) : d.answerPermission(ref(card), "allow", { scope: "turn" }));
  for (const card of [run, asks]) {
    const { d, asked } = desk(() => [structuredClone(card), cardOf(AWAY)]);
    assert.equal(why(await go(d, card)), "ok");
    assert.deepEqual(asked.map((r) => r.method), ["GET", "POST"]);
    const now: [string, unknown[]][] = [["gone", []], ["twice", [card, card]], ["other words", [{ ...card, summary: "npm run publish-page", questions: [] }]], ["another kind", [{ ...card, kind: "secret" }]]];
    for (const [what, waits] of now) {
      const other = desk(() => waits);
      assert.match(why(await go(other.d, card)), /^invalid/, what);
      assert.equal(other.posts().length, 0, what);
    }
    const lost = desk(() => [card], "lost");
    assert.match(why(await go(lost.d, card)), /^unreachable/, "the look failed: nothing was sent");
    assert.equal(lost.posts().length, 0);
  }
  // An agent's own cards have no such id, and go as before: in one call.
  const bash = cardOf("a turn with a permission card"), one = desk(() => [bash]), ask = desk(() => []), own = asQuestion({ ...bash, request_id: "req-3" });
  assert.equal(why(await one.d.answerPermission(ref(bash), "allow")), "ok");
  assert.equal(why(await ask.d.answerQuestion(ref(own), reply)), "ok");
  assert.deepEqual([...one.asked, ...ask.asked].map((r) => r.method), ["POST", "POST"]);
});

test("a list with something in it that is no card decides nothing: no write, and no throw", async () => {
  const card: Card = { request_id: "gw-0000000000aa", kind: "permission", tool_name: "Bash", summary: "npm test", detail: "npm test", input: { command: "npm test" }, cmd: { complete: true, digest: "d" } };
  const asks = asQuestion({ ...card, request_id: "gw-0000000000bb" });
  for (const mine of [card, asks]) for (const odd of [null, 7, "card", [], {}, { request_id: null, kind: "permission" }, { request_id: mine.request_id }]) {
    const { d, posts } = desk(() => [structuredClone(mine), odd]);
    const got = mine.kind === "question" ? await d.answerQuestion(ref(mine), [{ header: "Basket", labels: ["Nothing"] }]) : await d.answerPermission(ref(mine), "allow");
    assert.match(why(got), /^desktop/, JSON.stringify(odd));
    assert.match(why(await d.controls.choose("a".repeat(32), { permissionMode: "bypassPermissions", confirmed: true, turn: "b".repeat(32) })), /^desktop/);
    assert.equal(posts().length, 0);
  }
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
