/**
 * node --test contract/controls.check.ts — the session controls, and what the bridge itself said.
 *
 * answers.json is the independent side: contract/real_answers.py got it from the real
 * handlers. First the client is played against it, request for request. Then the mock's
 * answers are held to its shapes, so neither can drift with the other. The rest is behaviour.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BODY_MAX_BYTES, checkQueued, controlRights, createDesktopClient, createMystical, FILE_MAX_BYTES, FILE_MAX_COUNT, messageKey, pageAt, refuseFiles, retryable, wireName,
  type Attachment, type Chat, type ControlResult, type DesktopClient, type LinkResponse, type NodeLink, type QueueItem } from "../shared/node/index.ts";
import { createDemoWorld, IDS, manualClock } from "./mock/index.ts";

interface Said { name: string; method: "GET" | "POST"; path: string; sent?: unknown; status: number; body?: unknown; bytes?: [string, number] }
const { answers } = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[] };
const said = (name: string): Said => { const a = answers.find((x) => x.name === name); assert.ok(a, `no answer recorded for "${name}"`); return a; };

const val = <T>(r: ControlResult<T>): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const kind = (r: ControlResult<unknown>) => (r.ok ? "ok" : r.problem.kind);
const why = (r: ControlResult<unknown>) => (r.ok ? "ok" : (r.problem as { why?: string }).why);

const PNG: Attachment = { name: "plan.png", mime: "image/png", base64: Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489", "hex").toString("base64") };
const CSV: Attachment = { name: "budget.csv", mime: "text/csv", base64: Buffer.from("a,b\n1,2\n").toString("base64") };

// ── The client against the bridge's own answers ──────────────────────────────

/** A desktop that knows one answer, and checks that it was asked exactly what the real one was. */
async function against<T>(name: string, act: (d: DesktopClient) => Promise<T>): Promise<T> {
  const a = said(name);
  let asked = 0, wrong: unknown = null;
  // Thrown inside the link it would come back as "unreachable", so it is kept for the end.
  const same = (got: unknown, want: unknown) => { try { assert.deepEqual(got, want, name); } catch (e) { wrong ??= e; } };
  const link: NodeLink = {
    async request(r): Promise<LinkResponse> {
      asked++;
      same([r.method, r.path, r.body], [a.method, a.path, a.sent]);
      return { status: a.status, body: a.body ?? null };
    },
    async bytes(r) {
      asked++;
      same(r.path, a.path);
      return a.bytes ? { status: 200, contentType: a.bytes[0], base64: PNG.base64 } : { status: a.status, body: a.body };
    },
  };
  const got = await act(createDesktopClient(link, "a".repeat(32)));
  if (wrong) throw wrong;
  assert.equal(asked, 1, `${name}: asked once`);
  return got;
}
type Body = Record<string, any>;
const body = (name: string) => said(name).body as Body;

test("the client asks what the bridge takes, and reads what it answers", async () => {
  const chat = body("a new chat").session as Chat;
  const job = body("a prompt with files").job_id as string;
  const [one, two] = body("the queue").items as [QueueItem, QueueItem];
  const key = "draft-0001", project = "/shop";
  const theirs = (said("a chat of the owner's, below admin").sent as Body).session_id as string;

  // #63's own path
  assert.equal(val(await against("a new chat", (d) => d.createChat({ project, title: "Basket rules" }))).permission_mode, "bypassPermissions");
  assert.equal(kind(await against("a chat of the owner's, below admin", (d) => d.send({ chatId: theirs, project, prompt: "hello", key }))), "access");
  assert.equal(val(await against("a prompt with files", (d) => d.send({ chatId: chat.id, project, prompt: "Check the basket", files: [PNG, CSV], key }))).state, "started");
  assert.equal(kind(await against("a prompt to a busy chat", (d) => d.send({ chatId: chat.id, project, prompt: "And another", key }))), "conflict");
  assert.equal(val(await against("held: it may belong elsewhere", (d) => d.send({ chatId: theirs, project, prompt: "held subject", key }))).state, "held");
  const card = val(await against("a turn with a permission card", (d) => d.run(job))).pending[0]!;
  const ref = { chatId: chat.id, jobId: job, card };
  assert.deepEqual([card.kind, card.cmd?.complete], ["permission", true]);
  assert.equal(val(await against("allowed", (d) => d.answerPermission(ref, "allow"))).pending.length, 0);
  assert.equal(kind(await against("answered twice", (d) => d.answerPermission(ref, "allow"))), "conflict");
  assert.equal(val(await against("denied with words", (d) => d.answerPermission({ ...ref, card: { ...card, request_id: "req-2" } }, "deny", { say: "Not today" }))).noted, true);
  const ask = val(await against("a turn with a question", (d) => d.run(job, 5))).pending[0]!;
  val(await against("a question answered", (d) => d.answerQuestion({ ...ref, card: ask }, [{ header: "Basket", labels: ["Nothing"] }])));
  val(await against("steered with a file", (d) => d.steer(job, "Mind the rounding", [PNG])));
  assert.equal(val(await against("busy chats, one waiting for an answer", (d) => d.running())).awaiting[0]!.kind, "permission");
  assert.equal(val(await against("a turn that ended", (d) => d.run(job, 1000))).exited, true);
  assert.equal(kind(await against("not running", (d) => d.stop(job))), "conflict");
  assert.equal(val(await against("the chats", (d) => d.chats())).sessions.length, 3);
  assert.equal(kind(await against("the chats at run", (d) => d.chats())), "access");
  const page = val(await against("a chat from its end", (d) => d.chat(chat.id, { tail: 5 })));
  assert.equal(page.oldest_seq, 0, "events count from 0");
  const [shot, sheet] = page.turns[0]!.attachments as [string, string];

  // the queue
  val(await against("queued behind a turn", (d) => d.controls.enqueue(chat, { text: "First in line", files: [CSV] })));
  assert.deepEqual(val(await against("the queue", (d) => d.controls.queue(chat))).items.map((i) => i.files), [1, 0]);
  assert.equal(kind(await against("the queue below admin", (d) => d.controls.queue(chat))), "access");
  const edited = val(await against("an edit", (d) => d.controls.editQueued(chat, two, "Second, reworded"))).items[1]!;
  assert.equal(edited.text, "Second, reworded");
  const stale = await against("an edit of words that changed", (d) => d.controls.editQueued(chat, two, "Third wording"));
  assert.ok(!stale.ok && stale.problem.kind === "queue" && stale.problem.why === "changed" && stale.problem.queue?.items[1]?.text === "Second, reworded");
  assert.equal(why(await against("an edit the disk refused", (d) => d.controls.editQueued(chat, edited, "Fourth wording"))), "unsaved");
  assert.equal(val(await against("moved first", (d) => d.controls.reorderQueued(chat, edited, one))).done, true);
  assert.equal(val(await against("a queued prompt sent now", (d) => d.controls.steerQueued(chat, edited))).sent, "steered");
  assert.equal(why(await against("sent now, but gone", (d) => d.controls.steerQueued(chat, edited))), "gone");
  assert.equal(why(await against("sent now, but paused", (d) => d.controls.steerQueued(chat, one))), "paused");
  assert.equal(why(await against("sent now, but the turn takes nothing", (d) => d.controls.steerQueued(chat, one))), "busy");
  assert.equal(kind(await against("sent now, but the turn takes nothing", (d) => d.controls.steerQueued({ ...chat, node: "b".repeat(32) }, one))), "uncertain", "a third machine may have taken it");
  const third = { ...one, id: (said("removed").sent as Body).item_id as string };
  assert.equal(val(await against("removed", (d) => d.controls.removeQueued(chat, third))).done, true);
  const auto = { ...one, id: (said("an automatic row can't go").sent as Body).item_id as string };
  assert.equal(why(await against("an automatic row can't go", (d) => d.controls.removeQueued(chat, auto))), "automatic");

  // search
  const [hit] = val(await against("said in any chat", (d) => d.controls.searchChats("basket")));
  assert.deepEqual(hit!.message, { nodeId: "a".repeat(32), project, chatId: chat.id, turnId: job, seq: 9 });
  assert.equal(page.events.find((e) => e.seq === hit!.message!.seq)?.type, hit!.kind, "the seq is the page's own");
  assert.equal(kind(await against("said in any chat, below admin", (d) => d.controls.searchChats("basket"))), "access");
  assert.equal(val(await against("an answer's letters past ASCII", (d) => d.controls.searchChats("Größe"))).length, 0, "the bridge doesn't find them");
  assert.equal(why(await against("said in one chat, switched off", (d) => d.controls.searchChat(chat, "basket"))), "experimental_off");
  assert.deepEqual(val(await against("said in one chat", (d) => d.controls.searchChat(chat, "basket"))).map((h) => [h.kind, h.message!.seq, h.at === null]), [["prompt", null, false], ["text", 0, true], ["result", 9, true]]);
  assert.equal(val(await against("the history", (d) => d.controls.history({ archived: true }))).filter((c) => c.archived).length, 1);

  // models, settings, files
  assert.equal(val(await against("the models", (d) => d.controls.choices(chat))).models[0]!.id, "claude-opus-5-5");
  assert.equal(val(await against("the other agents", (d) => d.controls.choices({ agent: "codex" }))).modes.length, 4);
  val(await against("the profiles", (d) => d.controls.profiles()));
  assert.equal(val(await against("a model picked", (d) => d.controls.choose(chat.id, { model: "claude-haiku-5-5" }))).applied, true);
  assert.equal(val(await against("a mode picked", (d) => d.controls.choose(chat.id, { permissionMode: "plan" }))).permissionMode, "plan");
  assert.equal(val(await against("an effort nobody has", (d) => d.controls.choose(chat.id, { effort: "huge" }))).applied, false);
  assert.equal(kind(await against("a model nobody has", (d) => d.controls.choose(chat.id, { model: "nope" }))), "invalid");
  assert.equal(kind(await against("settings of the owner's chat, below admin", (d) => d.controls.choose(theirs, { effort: "low" }))), "not_found");
  assert.equal(val(await against("a picture read back", (d) => d.controls.file(shot))).mime, "image/png");
  assert.equal(kind(await against("a sheet read back", (d) => d.controls.file(sheet))), "not_found");
});

// ── The mock against the bridge's own answers ────────────────────────────────

/** Every field the mock sends is one the bridge sends there, of the same type. It may send fewer. */
function sameShape(mock: unknown, real: unknown, at: string): void {
  if (mock === null || real === null || mock === undefined) return;
  if (Array.isArray(mock)) {
    assert.ok(Array.isArray(real), at);
    for (const m of mock as Body[]) {
      // Events and cards by their type, chats and rows by what the bridge's rows have between them.
      const tag = m?.type ? "type" : m?.kind ? "kind" : null;
      const like = tag ? (real as Body[]).filter((r) => r[tag] === m[tag]) : real as unknown[];
      if (!like.length) continue;
      sameShape(m, typeof like[0] === "object" ? Object.assign({}, ...like) : like[0], `${at}[]`);
    }
    return;
  }
  assert.equal(typeof mock, typeof real, at);
  if (typeof mock !== "object") return;
  const ids = (o: object) => Object.keys(o).every((k) => /^[0-9a-f]{32}$/.test(k)) && Object.keys(o).length > 0;
  if (ids(mock as object) && ids(real as object)) return sameShape(Object.values(mock as object), Object.values(real as object), at);
  for (const [k, v] of Object.entries(mock as object)) {
    assert.ok(k in (real as object), `${at}.${k}: the bridge doesn't send that`);
    sameShape(v, (real as Body)[k], `${at}.${k}`);
  }
}

test("the mock answers with the bridge's statuses, words and fields, and no field of its own", async () => {
  const clock = manualClock();
  const world = createDemoWorld({ clock, latencyMs: 0 });
  const desk = world.desktop(IDS.studio);
  const compared = new Set<string>();
  async function like(name: string, method: "GET" | "POST", sub: string, sent?: unknown): Promise<Body> {
    const real = said(name);
    const got = await world.link.request({ nodeId: IDS.studio, method, path: `/node/api/${sub}`, ...(sent === undefined ? {} : { body: sent }) });
    assert.equal(got.status, real.status, `${name}: ${JSON.stringify(got.body).slice(0, 200)}`);
    if (real.status !== 200) assert.equal((got.body as Body).error, (real.body as Body).error, name);
    if (real.status !== 200) assert.equal((got.body as Body).why, (real.body as Body).why, name);
    sameShape(got.body, real.body, name);
    compared.add(name);
    return got.body as Body;
  }
  const png = `data:image/png;name=plan.png;base64,${PNG.base64}`, csv = `data:text/csv;name=budget.csv;base64,${CSV.base64}`;

  desk.setLevel("run");
  const cid = (await like("a new chat", "POST", "sessions", { project: "/shop", title: "Basket rules" })).session.id as string;
  const mine = { session_id: cid, project: "/shop" };
  await like("a chat of the owner's, below admin", "POST", "run", { session_id: IDS.shortChat, project: "/notes", prompt: "hello" });
  await like("nothing to send", "POST", "run", { ...mine, prompt: " " });
  const job = (await like("a prompt with files", "POST", "run", { ...mine, prompt: "approve the basket", images: [png, csv] })).job_id as string;
  await like("a prompt to a busy chat", "POST", "run", { ...mine, prompt: "And another" });
  await like("too many files", "POST", `run/${job}/steer`, { text: "x", images: Array(9).fill(csv) });
  await like("steered with no words", "POST", `run/${job}/steer`, { text: "" });
  await like("steered with a file", "POST", `run/${job}/steer`, { text: "Mind the rounding", images: [png] });
  clock.step(5000);
  await like("a turn with a permission card", "GET", `run/${job}?cursor=0`);
  desk.setLevel("admin");
  await like("busy chats, one waiting for an answer", "GET", "running");
  desk.setLevel("run");
  await like("allowed", "POST", `run/${job}/respond`, { request_id: "req-1", behavior: "allow" });
  await like("answered twice", "POST", `run/${job}/respond`, { request_id: "req-1", behavior: "allow" });

  await like("the models", "GET", "state");
  await like("the profiles", "GET", "profiles");
  await like("the other agents", "GET", "acp/agents");
  await like("a model picked", "POST", "session/settings", { session_id: cid, model: "claude-haiku-5-5", pick: "model" });
  await like("an effort nobody has", "POST", "session/settings", { session_id: cid, effort: "huge", pick: "effort" });
  await like("a model nobody has", "POST", "session/settings", { session_id: cid, model: "nope", pick: "model" });
  await like("a mode nobody has", "POST", "session/settings", { session_id: cid, permission_mode: "nope", pick: "permission_mode" });
  await like("settings of the owner's chat, below admin", "POST", "session/settings", { session_id: IDS.shortChat, effort: "low", pick: "effort" });
  await like("the chats at run", "GET", "sessions");
  await like("queueing below admin", "POST", "queue/enqueue", { ...mine, text: "x" });
  desk.setLevel("work");
  await like("the queue below admin", "GET", `queue?session=${cid}`);
  await like("said in any chat, below admin", "GET", "chats-search?q=basket");
  desk.setLevel("admin");

  await like("busy chats", "GET", "running");
  const one = (await like("queued behind a turn", "POST", "queue/enqueue", { ...mine, text: "First in line", images: [csv] })).item_id as string;
  const two = (await like("queued second", "POST", "queue/enqueue", { ...mine, text: "Second in line" })).item_id as string;
  const q = (op: string, more: object) => [`queue/${op}`, { session_id: cid, ...more }] as const;
  await like("queued with no words", "POST", ...q("enqueue", { text: "" }));
  await like("the queue", "GET", `queue?session=${cid}`);
  await like("an edit", "POST", ...q("rewrite", { item_id: two, text: "Second, reworded", was: "Second in line" }));
  await like("the same edit again", "POST", ...q("rewrite", { item_id: two, text: "Second, reworded", was: "Second in line" }));
  await like("an edit of words that changed", "POST", ...q("rewrite", { item_id: two, text: "Third wording", was: "Second in line" }));
  await like("an edit to nothing", "POST", ...q("rewrite", { item_id: two, text: " ", was: "x" }));
  desk.queue.diskFull = true;
  await like("an edit the disk refused", "POST", ...q("rewrite", { item_id: two, text: "Fourth wording", was: "Second, reworded" }));
  await like("moved first", "POST", ...q("reorder", { from: two, to: one }));
  await like("a queued prompt sent now", "POST", ...q("steer", { item_id: two }));
  await like("sent now, but gone", "POST", ...q("steer", { item_id: two }));
  await like("removed again", "POST", ...q("remove", { item_id: two }));
  await like("an automatic row can't go", "POST", ...q("remove", { item_id: desk.queueThere(cid, "A task finished", true) }));
  desk.deaf = true;
  desk.pauseQueue(cid, true);
  await like("sent now, but paused", "POST", ...q("steer", { item_id: one }));
  desk.pauseQueue(cid, false);
  await like("sent now, but the turn takes nothing", "POST", ...q("steer", { item_id: one }));
  desk.deaf = false;
  await like("an operation nobody has", "POST", ...q("nope", {}));
  await like("a prompt to another machine's chat", "POST", "run", { session_id: IDS.mirrorChat, project: "/shop", prompt: "hello" });
  await like("queued into another machine's chat", "POST", "queue/enqueue", { session_id: IDS.mirrorChat, project: "/shop", text: "hello" });

  clock.step(3000); // to the second card
  await like("denied with words", "POST", `run/${job}/respond`, { request_id: "req-2", behavior: "deny", message: "Not today" });
  clock.step(1400); // the first turn is over, the queued one has begun
  await like("the queue moves on by itself", "GET", `queue?session=${cid}`);
  await like("a turn that ended", "GET", `run/${job}?cursor=1000`);
  await like("not running", "POST", `run/${job}/interrupt`, {});
  await like("held: it may belong elsewhere", "POST", "run", { session_id: IDS.editorChat, project: "/labs/weather", prompt: "held subject" });
  await like("the chats", "GET", "sessions");
  const page = await like("a chat from its end", "GET", `sessions/${cid}?tail=5`);
  assert.equal(page.events[0].seq, 0);
  await like("a file from elsewhere", "GET", "attachment?path=%2Fetc%2Fpasswd");
  await like("a sheet read back", "GET", `attachment?path=${encodeURIComponent(page.turns[0].attachments[1])}`);
  const steered = page.events.find((e: Body) => e.type === "steer" && e.images.length).images[0];
  await like("a steered picture read back", "GET", `attachment?path=${encodeURIComponent(steered)}`);
  await like("said in any chat", "GET", "chats-search?q=basket&limit=12");
  await like("said in any chat, two letters", "GET", "chats-search?q=ba");
  await like("said nowhere", "GET", "chats-search?q=zebrafish");
  await like("said in one chat", "GET", `chat-search?session=${cid}&q=basket`);
  await like("said in no such chat", "GET", `chat-search?session=${"e".repeat(32)}&q=basket`);
  desk.experimental = false;
  await like("said in one chat, switched off", "GET", `chat-search?session=${cid}&q=basket`);
  await like("the history", "GET", "history?archived=1");
  desk.lacks.add("queue");
  assert.deepEqual((await world.link.request({ nodeId: IDS.studio, method: "GET", path: `/node/api/queue?session=${cid}` })).body, said("a route nobody has").body);

  // What isn't played above is played elsewhere, or can't be in the mock: say which, so a new recording can't be forgotten.
  const left = answers.map((a) => a.name).filter((n) => !compared.has(n)).sort();
  assert.deepEqual(left, ["a file too large", "a mode picked", "a picture read back", "a question answered", "a route nobody has", "a turn with a question",
    "an answer's letters past ASCII", "an effort picked", "asked to stop", "removed", "said in an answer"].sort());
});

// ── Behaviour ────────────────────────────────────────────────────────────────

function setup(o: Parameters<typeof createDemoWorld>[0] = {}) {
  const clock = manualClock();
  const world = createDemoWorld({ clock, latencyMs: 0, ...o });
  const app = createMystical(world);
  const posts = () => world.traffic.filter((r) => r.method === "POST").length;
  return { clock, world, app, d: app.desktop(IDS.studio), desk: world.desktop(IDS.studio), posts };
}
const chatOf = async (d: DesktopClient, id: string) => val(await d.chats()).sessions.find((c) => c.id === id)!;

test("a queue: in order, once each, with its files, and over a restart", async () => {
  const { d, desk, clock } = setup();
  const chat = await chatOf(d, IDS.shortChat), c = d.controls;
  const first = val(await c.enqueue(chat, { text: "Start at once" }));
  assert.equal(first.queue.items[0]!.status, "running", "a free chat doesn't wait");
  for (const text of ["Two", "Three", "Four"]) val(await c.enqueue(chat, { text, files: text === "Four" ? [PNG] : [] }));
  let q = val(await c.queue(chat));
  const by = (text: string) => q.items.find((i) => i.text === text)!;
  assert.equal(why(await c.removeQueued(chat, by("Start at once"))), "gone", "a running one doesn't offer it");
  q = val(await c.reorderQueued(chat, by("Four"), by("Two"))).queue;
  q = val(await c.removeQueued(chat, by("Two"))).queue;
  assert.deepEqual(q.items.map((i) => i.text), ["Start at once", "Four", "Three"]);
  desk.pauseQueue(chat.id, true);
  clock.step(60_000);
  assert.deepEqual(val(await c.queue(chat)).items.map((i) => i.status), ["done", "queued", "queued"], "paused: nothing starts");
  desk.pauseQueue(chat.id, false);
  desk.restart();
  clock.step(60_000);
  const after = val(await c.queue(chat)).items;
  assert.deepEqual(after.map((i) => i.status), ["done", "done", "done"]);
  const page = val(await d.chat(chat.id, { tail: 1 }));
  assert.deepEqual(page.turns.slice(1).map((t) => [t.prompt, t.status]), [["Start at once", "done"], ["Four", "error"], ["Four", "done"], ["Three", "done"]], "a restart sends what it cut again");
  const four = page.turns.find((t) => t.prompt === "Four")!;
  assert.equal(val(await c.file(four.attachments![0]!)).base64, PNG.base64);
});

test("a queue write without a reply is looked up, and goes out once", async () => {
  const { d, world, posts } = setup();
  const chat = await chatOf(d, IDS.shortChat), c = d.controls;
  val(await c.enqueue(chat, { text: "long" }));
  const known = val(await c.queue(chat)).items.map((i) => i.id);
  for (const [what, fate] of [["request", "not_seen"], ["reply", "looks_queued"]] as const) {
    const before = posts();
    world.lose(what);
    const got = await c.enqueue(chat, { text: "After that" });
    assert.ok(!got.ok && got.problem.kind === "uncertain" && !retryable(got.problem));
    assert.equal((await checkQueued(c, chat, "After that", known)).state, fate);
    assert.equal(posts(), before + 1);
  }
  world.down.add("lan");
  assert.equal(kind(await c.enqueue(chat, { text: "Never left" })), "unreachable");
  assert.equal((await checkQueued(c, chat, "Never left", known)).state, "unknown");
});

test("no access, no route, another machine's chat, an unknown row: said as such, and nothing else is tried", async () => {
  const { d, desk, world, posts } = setup();
  const chat = await chatOf(d, IDS.shortChat), c = d.controls;
  const quiet = posts();
  assert.equal(kind(await c.enqueue(await chatOf(d, IDS.mirrorChat), { text: "hello" })), "access");
  const row: QueueItem = { id: "q1", status: "queued", text: "x", surface: "dashboard", model: null, effort: null, permission_mode: null, job_id: null, result: null, error: null, created: 0, started: null, label: null };
  assert.equal(kind(await c.editQueued(chat, row, "y")), "unavailable", "a desktop that doesn't say what a row takes");
  assert.equal(why(await c.removeQueued(chat, { ...row, automatic: true, can: [] })), "automatic");
  assert.equal(posts(), quiet);

  desk.lacks.add("queue").add("chats-search");
  const at = world.traffic.length;
  for (const r of [await c.queue(chat), await c.enqueue(chat, { text: "x" }), await c.searchChats("basket")]) assert.deepEqual([kind(r), why(r)], ["unavailable", "desktop"]);
  assert.equal(world.traffic.length, at + 3, "one request each");
  desk.lacks.clear();

  desk.setLevel("work");
  for (const r of [await c.queue(chat), await c.enqueue(chat, { text: "x" }), await c.searchChats("basket"), await c.history()]) assert.equal(kind(r), "access");
  assert.equal(kind(await c.choices(chat)), "ok");
  assert.deepEqual([controlRights("work").queue, controlRights("admin").queue, controlRights("run").files], [false, true, true]);
});

test("search says which message, on which desktop, and leads to it", async () => {
  const { d } = setup();
  const c = d.controls;
  assert.equal(kind(await c.searchChats("ab")), "invalid");
  const [hit] = val(await c.searchChats("Moved group 40."));
  assert.ok(hit?.message);
  assert.deepEqual([hit.nodeId, hit.chatId, hit.project, hit.title, hit.kind], [IDS.studio, IDS.longChat, "/shop", "Split the basket rules", "result"]);
  assert.equal(messageKey(hit.message), `${IDS.studio}/${IDS.longChat}/${hit.message.turnId}/${hit.message.seq}`);
  const page = val(await d.chat(hit.chatId, pageAt(hit.message)));
  assert.equal(page.events.at(-1)?.seq, hit.message.seq);
  assert.equal(page.events.at(-1)?.turn_id, hit.message.turnId);
  const inside = val(await c.searchChat(await chatOf(d, IDS.longChat), "group 40"));
  assert.ok(inside.length >= 1 && inside.every((h) => h.message?.nodeId === IDS.studio && h.title === "Split the basket rules"));
  assert.equal(kind(await c.searchChats("half an emoji \ud83d")), "ok");
});

test("files: checked before they leave, named so the desktop keeps the extension", async () => {
  const { d, posts, clock } = setup();
  const before = posts();
  const send = (files: Attachment[]) => d.send({ chatId: IDS.shortChat, project: "/notes", prompt: "Look", files, key: "draft-0001" });
  assert.equal(kind(await send(Array(FILE_MAX_COUNT + 1).fill(PNG))), "invalid");
  assert.equal(kind(await send([{ ...PNG, base64: "not base64" }])), "invalid", "the desktop would drop it without a word");
  assert.equal(kind(await send([{ ...PNG, base64: "A".repeat(Math.ceil((FILE_MAX_BYTES + 3) / 3) * 4) }])), "invalid");
  assert.equal(kind(await d.controls.enqueue(await chatOf(d, IDS.shortChat), { text: "", files: [PNG] })), "invalid");
  assert.equal(posts(), before);
  const ten = `data:image/png;base64,${"A".repeat(Math.floor(FILE_MAX_BYTES / 3) * 4)}`;
  assert.equal(refuseFiles(Array(4).fill(ten), {}), null);
  assert.match(refuseFiles(Array(5).fill(ten), {}) ?? "", /too much/);
  assert.ok(5 * ten.length > BODY_MAX_BYTES);
  assert.equal(wireName("گزارش.pdf"), "file.pdf");
  assert.equal(wireName(`${"a".repeat(200)}.csv`).length, 80);
  assert.equal(wireName("C:\\me\\plan 2.png"), "plan_2.png");

  const sent = val(await send([PNG, CSV]));
  clock.step(60_000);
  const turn = val(await d.chat(IDS.shortChat, { tail: 1 })).turns.at(-1)!;
  assert.equal(sent.state === "started" && sent.jobId, turn.id);
  assert.deepEqual(val(await d.controls.file(turn.attachments![0]!)), { mime: "image/png", base64: PNG.base64 });
  assert.equal(kind(await d.controls.file(turn.attachments![1]!)), "not_found");
  assert.equal(why(await setup({ noBytes: true }).d.controls.file(turn.attachments![0]!)), "app");
});

test("settings: one pick at a time, and a mode that asks nothing takes a confirmation", async () => {
  const { d, clock, posts } = setup();
  const c = d.controls, id = IDS.shortChat;
  val(await d.send({ chatId: id, project: "/notes", prompt: "approve", key: "draft-0001" }));
  clock.step(5000);
  const job = val(await d.running()).jobs[0]!.job_id;
  val(await c.choose(id, { model: "claude-haiku-5-5" }));
  assert.equal(val(await c.choose(id, { effort: "high" })).effort, "high");
  assert.equal(val(await c.choose(id, { effort: null })).effort, null);
  const before = posts();
  assert.equal(kind(await c.choose(id, { permissionMode: "bypassPermissions" })), "invalid");
  assert.equal(posts(), before);
  assert.equal(val(await d.run(job)).pending.length, 1);
  val(await c.choose(id, { permissionMode: "bypassPermissions", confirmed: true }));
  assert.equal(val(await d.run(job)).pending.length, 0, "it allowed the card that waited");
  assert.deepEqual([(await chatOf(d, id)).model, (await chatOf(d, id)).permission_mode], ["claude-haiku-5-5", "bypassPermissions"]);
});

test("nothing the app ships reaches the mock", () => {
  for (const f of ["index", "client", "controls", "attach", "link", "wire"]) {
    assert.doesNotMatch(readFileSync(new URL(`../shared/node/${f}.ts`, import.meta.url), "utf8"), /from "[^"]*(contract|mock)/, f);
  }
});
