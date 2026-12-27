/**
 * node --test contract/controls.check.ts — the session controls, and what the bridge itself said.
 *
 * answers.json is the independent side: contract/real_answers.py got it from the real
 * handlers. First the client is played against it, request for request. Then the mock's
 * answers are held to its shapes, so neither can drift with the other. The rest is behaviour.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { BODY_MAX_BYTES, checkQueued, controlRights, createDesktopClient, createMystical, FILE_MAX_BYTES, FILE_MAX_COUNT, messageKey, pageAt, refuseFiles, retryable, wireName,
  type Attachment, type Chat, type ControlResult, type DesktopClient, type LinkResponse, type NodeLink, type QueueItem } from "../shared/node/index.ts";
import { createDemoWorld, FlowStarts, IDS, manualClock } from "./mock/index.ts";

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
  val(await against("the profiles", (d) => d.controls.profiles()));
  assert.equal(val(await against("a model picked", (d) => d.controls.choose(chat.id, { model: "claude-haiku-5-5" }))).applied, true);
  assert.equal(val(await against("a mode picked", (d) => d.controls.choose(chat.id, { permissionMode: "plan" }))).permissionMode, "plan");
  assert.equal(val(await against("an effort nobody has", (d) => d.controls.choose(chat.id, { effort: "huge" }))).applied, false);
  assert.equal(kind(await against("a model nobody has", (d) => d.controls.choose(chat.id, { model: "nope" }))), "invalid");
  assert.equal(kind(await against("settings of the owner's chat, below admin", (d) => d.controls.choose(theirs, { effort: "low" }))), "not_found");
  assert.equal(val(await against("a picture read back", (d) => d.controls.file(shot))).mime, "image/png");
  assert.equal(kind(await against("a sheet read back", (d) => d.controls.file(sheet))), "not_found");
});

test("the client's later calls: the rest of the queue, profiles, files with a card's answer", async () => {
  const project = "/shop";
  const sent = (name: string) => said(name).sent as Body;
  const chatIn = (name: string) => ({ id: sent(name).session_id as string, project, origin: "dashboard" });
  const all = ["steer", "move", "remove", "rewrite", "bump", "reorder", "cancel", "retry"] as const;
  const row = (name: string): QueueItem => ({ ...(body("the queue").items as QueueItem[])[1]!, id: sent(name).item_id as string, can: [...all] });
  const done = (r: ControlResult<{ done: boolean }>) => val(r).done;

  const line = chatIn("resumed");
  assert.equal(done(await against("resumed", (d) => d.controls.resumeQueue(line))), true);
  assert.equal(kind(await against("resumed below admin", (d) => d.controls.resumeQueue(line))), "access");
  for (const [name, is] of [["bumped", true], ["bumped, but it runs", false]] as const) assert.equal(done(await against(name, (d) => d.controls.bumpQueued(line, row(name)))), is, name);
  for (const [name, is] of [["cancelled", true], ["cancelled, but it waits", false]] as const) assert.equal(done(await against(name, (d) => d.controls.cancelQueued(line, row(name)))), is, name);
  assert.equal(done(await against("run again", (d) => d.controls.retryQueued(line, row("run again")))), true);
  const to = { ...line, id: sent("moved to another chat").to as string };
  assert.equal(done(await against("moved to another chat", (d) => d.controls.moveQueued(line, row("moved to another chat"), to))), true);
  assert.equal(why(await against("moved, but gone", (d) => d.controls.moveQueued(line, row("moved, but gone"), to))), "gone");

  const mode = async (name: string) => val(await against(name, (d) => d.createChat({ project }))).permission_mode;
  assert.deepEqual([await mode("a new chat, the owner starts them in Plan"), await mode("a new chat, its project has a profile"), await mode("a new chat, that profile has no mode")], ["plan", "default", "auto"]);
  const { profiles } = val(await against("the profiles, three of them", (d) => d.controls.profiles()));
  const careful = profiles[0]!, codex = profiles[2]!, bound = chatIn("a profile picked"), nobody = { id: "p_none", mode: "" };
  assert.equal(val(await against("a profile picked", (d) => d.controls.chooseProfile(bound, careful))).permission_mode, "default");
  assert.equal(kind(await against("a profile picked below admin", (d) => d.controls.chooseProfile(bound, careful))), "access");
  assert.equal(val(await against("no profile any more", (d) => d.controls.chooseProfile(bound, null, { confirmed: true }))).permission_mode, "acceptEdits", "what it ran in stays");
  assert.equal(kind(await against("a profile nobody has", (d) => d.controls.chooseProfile(bound, nobody, { confirmed: true }))), "not_found");
  assert.equal(kind(await against("another agent's profile after a turn", (d) => d.controls.chooseProfile(bound, codex))), "conflict");
  assert.deepEqual(val(await against("another mode than the profile's", (d) => d.controls.choose(bound.id, { permissionMode: "acceptEdits" }))).overrides, ["permission_mode"]);
  const ask = (prompt: string, profile: { id: string; mode: string }) => (d: DesktopClient) => d.send({ chatId: bound.id, project, prompt, profile, key: "draft-0001", ...(profile.mode ? {} : { confirmed: true }) });
  assert.equal(val(await against("a prompt with a profile", ask("Check the basket", careful))).state, "started");
  assert.equal(kind(await against("a prompt with a profile nobody has", ask("And this", nobody))), "not_found");
  assert.equal(kind(await against("a busy chat's prompt with a profile", ask("And this", profiles[1]!))), "conflict");
  assert.equal(body("the stored row of a chat with a profile").session.profile_id, profiles[1]!.id, "the refused send had moved the chat to that profile");

  const jobId = /run\/([0-9a-f]+)/.exec(said("denied with a file").path)![1]!;
  const at = (name: string, k: string) => ({ chatId: bound.id, jobId, card: { request_id: sent(name).request_id as string, kind: k, questions: [{ question: "Which page?", header: "Page", options: [] }] } });
  assert.equal(val(await against("denied with a file", (d) => d.answerPermission(at("denied with a file", "permission"), "deny", { files: [CSV] }))).noted, true);
  assert.equal(val(await against("a question answered with a file", (d) => d.answerQuestion(at("a question answered with a file", "question"), [{ header: "Page", labels: ["This one"] }], [PNG]))).noted, true);
  const allowed = body("allowed with a file");
  assert.deepEqual([allowed.noted, allowed.events.at(-1).images], [true, undefined], "the bridge says noted and names no file: so the client sends none with an allow");
});

test("a mode nobody named: asked about first, sent along, and read again when the prompt didn't go", async () => {
  const project = "/shop", bare = (said("off Codex").sent as Body).session_id as string, chat = { id: bare, project, origin: "dashboard" };
  const plain = { id: (said("a profile without a mode picked").sent as Body).profile_id as string, mode: "" };
  const never = createDesktopClient({ request: async () => assert.fail("asked nobody") }, "a".repeat(32));
  const base = { chatId: bare, project, prompt: "Hello", key: "draft-0001" };
  for (const r of [await never.controls.chooseProfile(chat, plain), await never.controls.chooseProfile(chat, null), await never.send({ ...base, profile: plain }),
    await never.controls.chooseProfile(chat, { id: plain.id } as typeof plain), await never.send({ ...base, profile: plain, permissionMode: "bypassPermissions" }),
    await never.send({ ...base, permissionMode: "plan" }), await never.send({ ...base, profile: { id: plain.id, mode: "bypassPermissions" } })]) {
    assert.equal(kind(r), "invalid");
    assert.equal("refetchChat" in r, false);
  }
  // The desktop's fallback was Bypass in these.
  for (const [name, p] of [["a profile without a mode picked", plain], ["off that profile", null], ["off Codex", null]] as const) {
    const got = await against(name, (d) => d.controls.chooseProfile(chat, p, { confirmed: true }));
    assert.deepEqual([val(got).permission_mode, "unconfirmedMode" in got], ["bypassPermissions", false], name);
  }
  const changed = await against("a Bypass profile picked", (d) => d.controls.chooseProfile(chat, { id: (said("a Bypass profile picked").sent as Body).profile_id, mode: "default" }));
  assert.equal(changed.ok && changed.unconfirmedMode, true, "it was read as asking first, and changed since");

  const send = (name: string, mode: string | null, profile = plain) => against(name, (d) => d.send({ ...base, prompt: (said(name).sent as Body).prompt, profile, ...(mode ? { permissionMode: mode } : {}) }));
  const now = async (name: string) => val(await against(name, (d) => d.controls.settings(bare))).permissionMode;
  const went = await send("a prompt with that profile and a mode", "default");
  assert.deepEqual([val(went).state, went.refetchChat, await now("the settings after it started")], ["started", true, "default"]);
  const busy = await send("the same, but busy", "default");
  assert.deepEqual([kind(busy), busy.refetchChat, await now("the settings after it was refused")], ["conflict", true, "bypassPermissions"], "the mode went with the prompt, the profile stayed");
  const held = await send("the same, but held", "default");
  assert.deepEqual([val(held).state, held.refetchChat, await now("the settings after it was held")], ["held", true, "bypassPermissions"]);
  const since = await send("a prompt with a profile that changed since", null, { id: (said("a prompt with a profile that changed since").sent as Body).profile_id, mode: "default" });
  assert.deepEqual([val(since).state, await now("the settings after a profile that changed since")], ["started", "default"], "it runs in what the person read");

  assert.equal(val(await against("a prompt that keeps the picks", (d) => d.send({ ...base, prompt: "Go on" }))).state, "started");
  assert.deepEqual([await now("the settings after a prompt that keeps the picks"), body("the settings after a prompt that says nothing of picks").permission_mode], ["default", "bypassPermissions"], "why every send says pick_once");

  const line = { ...chat, id: (said("paused").sent as Body).session_id as string };
  assert.equal(val(await against("paused", (d) => d.controls.pauseQueue(line))).done, true);
  assert.equal(kind(await against("paused below admin", (d) => d.controls.pauseQueue(line))), "access");
  // clearFinished reads first, so two answers in a row.
  const script = ["paused, and its turn has ended", "the ended ones cleared"].map(said);
  const both = createDesktopClient({ async request(r) { const a = script.shift()!; assert.deepEqual([r.method, r.path, r.body], [a.method, a.path, a.sent]); return { status: a.status, body: a.body }; } }, "a".repeat(32));
  assert.equal(val(await both.controls.clearFinished(line)).done, true);
  assert.deepEqual(body("an automatic update cleared along").items, [], "the bridge takes a Butler's row too, so the client doesn't ask it to");
});

test("what the bridge itself says of Bypass, reading and Persian", async () => {
  const cards = (name: string) => (body(name).pending as Body[]).map((p) => p.request_id);
  assert.deepEqual([cards("the cards before the agent answered"), cards("the cards after the agent refused it"), cards("the cards after the agent took it")],
    [["req-1", "req-2"], ["req-1", "req-2"], ["req-2"]], "only once it is taken, and not the one an ask rule caught");
  assert.deepEqual([said("the owner's archived chat at work").status, said("the history at work").status, said("a chat at run").status], [200, 403, 403]);

  const chat = { id: /session=([0-9a-f]+)/.exec(said("the answer by its English word").path)![1]!, project: "/shop", title: "Persian" };
  const found = async (name: string, words: string) => val(await against(name, (d) => d.controls.searchChat(chat, words))).map((h) => h.kind);
  assert.deepEqual(await found("Persian, said in a prompt and an answer", "سبد"), ["prompt"], "the answer has it too, and isn't found");
  assert.deepEqual(await found("the answer by its English word", "trolley"), ["result"]);
  assert.deepEqual([await found("the answer by words in both", "خرید: the"), await found("the answer by its quotation", 'says "empty"')], [[], []]);
  assert.equal(val(await against("Persian in any chat", (d) => d.controls.searchChats("سبد خرید")))[0]?.kind, "prompt");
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
      sameShape(m, typeof like[0] === "object" && !Array.isArray(like[0]) ? Object.assign({}, ...like) : like[0], `${at}[]`);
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
  await like("steered with a file", "POST", `run/${job}/steer`, { text: "Mind the rounding", unsure: true, images: [png] });
  clock.step(5000);
  await like("a turn with a permission card", "GET", `run/${job}?cursor=0`);
  desk.setLevel("admin");
  await like("busy chats, one waiting for an answer", "GET", "running");
  desk.setLevel("run");
  await like("allowed", "POST", `run/${job}/respond`, { request_id: "req-1", behavior: "allow" });
  await like("answered twice", "POST", `run/${job}/respond`, { request_id: "req-1", behavior: "allow" });

  await like("the profiles", "GET", "profiles");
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

  desk.lacks.clear();
  desk.experimental = true;

  // who reads what
  desk.setLevel("work");
  await like("the history at work", "GET", "history?archived=1");
  await like("the owner's archived chat at work", "GET", `sessions/${IDS.archivedChat}?tail=1`);
  desk.setLevel("run");
  await like("a chat at run", "GET", `sessions/${cid}?tail=1`);

  // new chats and profiles
  desk.newChatMode = "plan";
  assert.equal((await like("a new chat, the owner starts them in Plan", "POST", "sessions", { project: "/shop" })).session.permission_mode, "plan");
  desk.newChatMode = "bypassPermissions";
  for (const [name, pid, mode] of [["a new chat, its project has a profile", "p_careful", "default"], ["a new chat, that profile has no mode", "p_plain", "auto"]] as const) {
    desk.spec.projectDefaults = { "/shop": pid };
    assert.equal((await like(name, "POST", "sessions", { project: "/shop" })).session.permission_mode, mode, name);
  }
  delete desk.spec.projectDefaults;
  await like("the profiles, three of them", "GET", "profiles");
  const bound = (await like("a new chat", "POST", "sessions", { project: "/shop", title: "Which profile" })).session.id as string;
  const on = (profile_id: string) => ({ session_id: bound, profile_id });
  const mode = (permission_mode: string) => ({ session_id: bound, permission_mode, pick: "permission_mode" });
  await like("a profile picked below admin", "POST", "session/profile", on("p_careful"));
  desk.setLevel("admin");
  assert.equal((await like("a profile picked", "POST", "session/profile", on("p_careful"))).session.permission_mode, "default");
  assert.deepEqual((await like("the profile's own mode picked", "POST", "session/settings", mode("default"))).overrides, []);
  assert.deepEqual((await like("another mode than the profile's", "POST", "session/settings", mode("acceptEdits"))).overrides, ["permission_mode"]);
  assert.equal((await like("no profile any more", "POST", "session/profile", on(""))).session.permission_mode, "acceptEdits");
  await like("a profile nobody has", "POST", "session/profile", on("p_none"));
  const send = (prompt: string, profile_id: string) => ({ session_id: bound, project: "/shop", prompt, profile_id });
  const turn = (await like("a prompt with a profile", "POST", "run", send("approve it", "p_careful"))).job_id as string;
  await like("a prompt with a profile nobody has", "POST", "run", send("And this", "p_none"));
  await like("a busy chat's prompt with a profile", "POST", "run", send("And this", "p_plain"));
  const stored = (await like("the stored row of a chat with a profile", "GET", `sessions/${bound}?tail=1`)).session;
  assert.deepEqual([stored.profile_id, stored.permission_mode], ["p_plain", null]);
  await like("another agent's profile after a turn", "POST", "session/profile", on("p_codex"));
  clock.step(1400);
  const respond = (id: string, more: object) => [`run/${id}/respond`, more] as const;
  await like("allowed with a file", "POST", ...respond(turn, { request_id: "req-1", behavior: "allow", images: [csv] }));
  clock.step(3000);
  await like("denied with a file", "POST", ...respond(turn, { request_id: "req-2", behavior: "deny", images: [csv] }));
  clock.step(5000);
  const asked = (await like("a prompt with a profile", "POST", "run", send("question", "p_plain"))).job_id as string;
  clock.step(2000);
  await like("a question answered with a file", "POST", ...respond(asked, { request_id: "req-1", behavior: "allow", answers: [{ header: "Basket", labels: ["Nothing"] }], images: [png] }));

  // the rest of the queue
  const line = (await like("a new chat", "POST", "sessions", { project: "/shop" })).session.id as string;
  const other = (await like("a new chat", "POST", "sessions", { project: "/shop" })).session.id as string;
  const put = async (text: string, images?: string[]) => ((await world.link.request({ nodeId: IDS.studio, method: "POST", path: "/node/api/queue/enqueue",
    body: { session_id: line, text, project: "/shop", ...(images ? { images } : {}) } })).body as Body).item_id as string;
  const l = (op: string, more: object = {}) => [`queue/${op}`, { session_id: line, ...more }] as const;
  const states = (b: Body) => (b.items as QueueItem[]).map((i) => [i.text, i.status, i.files]);
  const [a, b, c] = [await put("long", [csv]), await put("Two"), await put("Three")];
  desk.setLevel("work");
  await like("resumed below admin", "POST", ...l("resume"));
  desk.setLevel("admin");
  desk.pauseQueue(line, true);
  await like("resumed", "POST", ...l("resume"));
  assert.deepEqual(states(await like("bumped", "POST", ...l("bump", { item_id: c }))).map((x) => x[0]), ["long", "Three", "Two"]);
  await like("bumped, but it runs", "POST", ...l("bump", { item_id: a }));
  await like("moved to another chat", "POST", ...l("move", { item_id: c, to: other }));
  await like("moved, but gone", "POST", ...l("move", { item_id: c, to: other }));
  assert.deepEqual(states(await like("the other chat's queue", "GET", `queue?session=${other}`)), [["Three", "running", 0]]);
  await like("cancelled, but it waits", "POST", ...l("cancel", { item_id: b }));
  assert.deepEqual(states(await like("cancelled", "POST", ...l("cancel", { item_id: a }))), [["long", "failed", 1], ["Two", "queued", 0]]);
  clock.step(400);
  assert.deepEqual(states(await like("the next one after a cancel", "GET", `queue?session=${line}`)), [["long", "failed", 1], ["Two", "running", 0]]);
  assert.deepEqual(states(await like("run again", "POST", ...l("retry", { item_id: a }))), [["long", "queued", 0], ["Two", "running", 0]], "without its file");
  await like("run again, but it waits", "POST", ...l("retry", { item_id: a }));

  desk.setLevel("work");
  await like("paused below admin", "POST", ...l("pause"));
  await like("cleared below admin", "POST", ...l("clear-done"));
  desk.setLevel("admin");
  assert.equal((await like("paused", "POST", ...l("pause"))).paused, true);
  clock.step(60_000);
  assert.deepEqual(states(await like("paused, and its turn has ended", "GET", `queue?session=${line}`)), [["long", "queued", 0], ["Two", "done", 0]]);
  assert.deepEqual(states(await like("the ended ones cleared", "POST", ...l("clear-done"))), [["long", "queued", 0]]);

  desk.queueThere(other, "A task finished", true);
  clock.step(60_000);
  assert.deepEqual((await like("an automatic update cleared along", "POST", "queue/clear-done", { session_id: other })).items, []);

  // a mode nobody named, and one picked by hand
  desk.fallbackMode = "bypassPermissions";
  const bare = (await like("a new chat", "POST", "sessions", { project: "/shop" })).session.id as string;
  const its = (more: object) => ({ session_id: bare, ...more });
  /** Both sides say the same mode, not just the same fields. */
  const same = async (name: string, sub: string, sent: object) => {
    const m = await like(name, "POST", sub, sent), real = body(name);
    assert.equal((m.session ?? m).permission_mode, (real.session ?? real).permission_mode, name);
    return m;
  };
  await same("a profile without a mode picked", "session/profile", its({ profile_id: "p_plain" }));
  await same("off that profile", "session/profile", its({ profile_id: "" }));
  await same("Codex picked", "session/profile", its({ profile_id: "p_codex" }));
  await same("off Codex", "session/profile", its({ profile_id: "" }));
  const go = (prompt: string, more: object) => its({ project: "/shop", prompt, ...more });
  const pinned = { profile_id: "p_plain", permission_mode: "default" };
  await like("a prompt with that profile and a mode", "POST", "run", go("Check the basket", pinned));
  await same("the settings after it started", "session/settings", its({}));
  const undo = async () => {
    await like("off that profile", "POST", "session/profile", its({ profile_id: "" }));
    await like("a mode picked", "POST", "session/settings", its({ permission_mode: "plan", pick: "permission_mode" }));
  };
  await undo();
  await like("the same, but busy", "POST", "run", go("And this", pinned));
  await same("the settings after it was refused", "session/settings", its({}));
  clock.step(60_000);
  await like("the same, but held", "POST", "run", go("held subject", pinned));
  await same("the settings after it was held", "session/settings", its({}));
  await same("a Bypass profile picked", "session/profile", its({ profile_id: "p_free" }));
  await like("a mode picked", "POST", "session/settings", its({ permission_mode: "default", pick: "permission_mode" }));
  await like("a prompt that keeps the picks", "POST", "run", go("Go on", { pick_once: true }));
  await same("the settings after a prompt that keeps the picks", "session/settings", its({}));
  clock.step(60_000);
  await like("a prompt that says nothing of picks", "POST", "run", go("Go on", {}));
  await same("the settings after a prompt that says nothing of picks", "session/settings", its({}));
  clock.step(60_000);
  await like("off that profile", "POST", "session/profile", its({ profile_id: "" }));
  desk.spec.profiles = desk.spec.profiles!.map((p) => (p.id === "p_careful" ? { ...p, mode: "bypassPermissions" } : p));
  await like("a prompt with a profile that changed since", "POST", "run", go("Go on", { profile_id: "p_careful", permission_mode: "default" }));
  await same("the settings after a profile that changed since", "session/settings", its({}));

  // a prompt that starts a flow
  const flows = desk.flows = new FlowStarts();
  const fid = (await like("a new chat", "POST", "sessions", { project: "/shop", title: "A flow" })).session.id as string;
  const begin = (name: string, more: object) => like(name, "POST", "run", { session_id: fid, project: "/shop", prompt: "Totals are off by a cent", pick_once: true, ...more });
  const FIX = { flow: "fix", by: "you" };
  flows.on = false;
  await begin("a flow while flows are off", FIX);
  flows.on = true;
  await like("no flow yet", "GET", `flow?session=${fid}`);
  desk.setLevel("work");
  await like("the flow below admin", "GET", `flow?session=${fid}`);
  desk.setLevel("admin");
  await begin("a flow nobody has", { flow: "paint", by: "you" });
  await begin("a flow without who picked it", { flow: "fix" });
  await begin("a flow with a command", { ...FIX, prompt: "/compact" });
  await begin("Bold without Design", { ...FIX, bold: true });
  await begin("a flow with a model nobody has", { ...FIX, model: "nope" });
  await begin("a flow with a mode nobody has", { ...FIX, permission_mode: "nope" });
  await begin("a flow with a style that is no name", { ...FIX, style: "x".repeat(65) });
  await like("a mode picked", "POST", "session/settings", { session_id: fid, permission_mode: "plan", pick: "permission_mode" });
  /** Both sides give the turn the same: its prompt, and everything it was started with. */
  const began = async (name: string, more: object) => {
    await begin(name, more);
    const { flow_by, prompt, ...got } = (said(name) as unknown as { got: Body }).got, { chat: _c, by, ...mine } = flows.runs.at(-1)!;
    assert.deepEqual([mine, by, desk.turnsOf(fid).at(-1)!.prompt], [got, flow_by, prompt], name);
  };
  await began("a flow with its preset", { ...FIX, model: "opus", permission_mode: "bypassPermissions", effort: "max", ponytail: "lite", style: "Concise" });
  await same("the settings after a flow with its preset", "session/settings", { session_id: fid });
  assert.deepEqual((await like("the flow that is open", "GET", `flow?session=${fid}`)).flow.stations, body("the flow that is open").flow.stations);
  await begin("a flow in a busy chat", { flow: "ship", by: "you" });
  assert.equal(flows.open.get(fid)!.path, "fix", "and it starts none");
  clock.step(60_000);
  await begin("a flow that is held", { ...FIX, prompt: "held subject" });
  for (const [name, more] of [["the same flow again", FIX], ["a flow with knobs nobody has", { flow: "ship", by: "you", effort: "huge", ponytail: "huge" }],
    ["a flow the box guessed", { flow: "ask", by: "guess" }], ["Design, Bold, without the design pack", { flow: "design", by: "you", bold: true }]] as const) {
    await began(name, more);
    clock.step(60_000);
  }
  const turns = (b: Body) => (b.turns as Body[]).map((t) => t.prompt);
  assert.deepEqual(turns(await like("the turns that began flows", "GET", `sessions/${fid}?tail=9`)), turns(body("the turns that began flows")));

  // What isn't played above is played elsewhere, or can't be in the mock: say which, so a new recording can't be forgotten.
  const left = answers.map((a) => a.name).filter((n) => !compared.has(n)).sort();
  assert.deepEqual(left, ["a file too large", "a picture read back", "a question answered", "a route nobody has", "a turn with a question",
    "an answer's letters past ASCII", "an effort picked", "asked to stop", "removed", "said in an answer",
    // flow.check.ts plays the client against these.
    "a chat whose turns run on another machine", "a chat that came back",
    // helpers.check.ts has the cards that start helpers.
    "a card for helpers on another machine", "helpers on another machine denied", "the same card, for another machine of that name", "helpers on another machine allowed", "allowed, but the folder moved",
    "a card for helpers here", "helpers here allowed", "helpers on another machine allowed for the chat", "such a card again", "tasks about as long as a card shows", "those denied", "helpers answered as if asked a question", "Bypass picked while helpers wait",
    // Bypass and Persian have tests of their own below.
    "Bypass picked", "the cards before the agent answered", "the cards after the agent refused it", "the cards after the agent took it",
    "Persian, said in a prompt and an answer", "Persian in any chat", "the answer by its English word", "the answer by words in both", "the answer by its quotation"].sort());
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

test("what a chat can be set to is never asked: no route that tells keys, sign-ins or command lines", async () => {
  // A desktop that would answer anything. Whatever reaches it is on the list.
  const asked: string[] = [];
  const link: NodeLink = {
    async request(r) { asked.push(`${r.method} ${r.path}`); return { status: 200, body: { presets: [], options: {}, accounts: [], models: [], permission_mode: "bypassPermissions" } }; },
    async bytes(r) { asked.push(`BYTES ${r.path}`); return { status: 200, contentType: "image/png", base64: "" }; },
  };
  const c = createDesktopClient(link, "a".repeat(32)).controls;
  for (const agent of ["codex", "kimi", "gemini", "opencode", "Claude", "claude ", "one a newer desktop has"]) for (const account of [undefined, "", "a_key", "gone"]) {
    const got = await c.choices({ agent, account });
    assert.deepEqual([kind(got), why(got), "value" in got], ["unavailable", "app", false], `${agent} on ${account}`);
  }
  for (const agent of ["", null, undefined]) assert.equal(kind(await c.choices({ agent } as unknown as Chat)), "invalid");
  for (const account of [undefined, "", "2", "gone"]) {
    const got = val(await c.choices({ agent: "claude", account }));
    assert.equal(got.defaultMode, null, "nobody said it, so it isn't made up");
    assert.deepEqual([got.models.map((m) => m.id), got.modes.length, got.efforts.length], [["opus", "sonnet", "haiku", "fable"], 6, 5]);
    got.models[0]!.label = "changed by a screen";
    got.modes.length = 0;
  }
  assert.equal(val(await c.choices({ agent: "claude" })).models[0]!.label, "Opus");
  assert.deepEqual(asked, []);

  // Nor by anything else here: no source of shared/node names one of them as a route.
  const dir = new URL("../shared/node/", import.meta.url);
  for (const f of readdirSync(dir)) {
    const code = readFileSync(new URL(f, dir), "utf8").replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(code, /["'`](acp\/|accounts\b|state["'`?]|usage\b|provider-usage|sysinfo|settings["'`?])/, f);
  }
  // The names it offers are ones a desktop takes.
  const { d } = setup(), chat = await chatOf(d, IDS.shortChat);
  for (const m of val(await d.controls.choices(chat)).models) assert.equal(val(await d.controls.choose(chat.id, { model: m.id })).applied, true, m.id);
});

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
  assert.equal(val(await d.run(job)).pending.length, 1, "the agent hasn't taken it yet");
  clock.step(300);
  assert.equal(val(await d.run(job)).pending.length, 0, "it allowed the card that waited");
  assert.deepEqual([(await chatOf(d, id)).model, (await chatOf(d, id)).permission_mode], ["claude-haiku-5-5", "bypassPermissions"]);
});

test("Bypass leaves a card a rule asked for, a question, and all of them where the agent won't switch", async () => {
  for (const [prompt, refuses] of [["rule", false], ["question", false], ["approve", true]] as const) {
    const { d, clock, desk } = setup();
    desk.refusesBypass = refuses;
    const got = val(await d.send({ chatId: IDS.shortChat, project: "/notes", prompt, key: "draft-0001" }));
    clock.step(2000);
    const pick = val(await d.controls.choose(IDS.shortChat, { permissionMode: "bypassPermissions", confirmed: true }));
    clock.step(5000);
    assert.equal(pick.applied, true, "saved for the next turn either way");
    assert.equal(got.state === "started" && val(await d.run(got.jobId)).pending.length, 1, prompt);
  }
});

test("Persian is found in what was asked, not in what was answered", async () => {
  const { d, clock } = setup();
  val(await d.send({ chatId: IDS.shortChat, project: "/notes", prompt: "سبد خرید", key: "draft-0001" }));
  clock.step(60_000); // the answer says the prompt back
  const kinds = async (q: string) => val(await d.controls.searchChat({ id: IDS.shortChat, project: "/notes", title: null }, q)).map((h) => h.kind);
  assert.deepEqual([await kinds("سبد"), await kinds("You said:"), await kinds("said: سبد")], [["prompt"], ["result"], []]);
});

test("profiles and the rest of the queue: asked first, and refused here before anything leaves", async () => {
  const { d, app, posts, clock } = setup();
  const c = d.controls, chat = await chatOf(d, IDS.shortChat), far = await chatOf(d, IDS.mirrorChat);
  const { profiles } = val(await c.profiles());
  const free = profiles.find((p) => p.mode === "bypassPermissions")!;
  const before = posts();
  const send = (more: object) => d.send({ chatId: chat.id, project: "/notes", prompt: "Hello", key: "draft-0001", profile: free, ...more });
  assert.deepEqual([kind(await c.chooseProfile(chat, free)), kind(await send({}))], ["invalid", "invalid"]);
  assert.equal(kind(await c.chooseProfile(far, free, { confirmed: true })), "access");
  assert.equal(kind(await c.chooseProfile({ ...chat, node: "b".repeat(32) }, free, { confirmed: true })), "unavailable");
  assert.equal(kind(await c.resumeQueue(far)), "access");
  const card = { chatId: chat.id, jobId: "a".repeat(32), card: { request_id: "req-1", kind: "permission" } };
  assert.equal(kind(await d.answerPermission(card, "allow", { files: [CSV] })), "invalid");
  assert.equal(posts(), before);
  assert.equal(val(await c.chooseProfile(chat, free, { confirmed: true })).permission_mode, "bypassPermissions");

  const first = val(await c.enqueue(chat, { text: "Look at this", files: [PNG] })).queue.items[0]!;
  clock.step(60_000);
  const over = val(await c.queue(chat)).items.find((i) => i.id === first.id)!, at = posts();
  assert.deepEqual([kind(await c.retryQueued(chat, over)), kind(await c.moveQueued(chat, first, far)), posts()], ["invalid", "access", at]);
  assert.equal(val(await c.retryQueued(chat, over, { withoutFiles: true })).done, true);

  const laptop = app.desktop(IDS.laptop);
  assert.equal(val(await laptop.createChat({ project: "/shop" })).permission_mode, "default", "its project's profile, not Bypass");
});

test("a mode picked by hand outlives the prompts, and a refused send says to look again", async () => {
  const { d, clock, posts, world } = setup();
  const c = d.controls, chat = await chatOf(d, IDS.shortChat);
  const free = val(await c.profiles()).profiles.find((p) => p.mode === "bypassPermissions")!;
  val(await c.chooseProfile(chat, free, { confirmed: true }));
  val(await c.choose(chat.id, { permissionMode: "default" }));
  val(await c.choose(chat.id, { effort: "high" }));
  const send = (more: object = {}) => d.send({ chatId: chat.id, project: "/notes", prompt: "Hello", key: "draft-0001", ...more });
  for (let i = 0; i < 2; i++) { assert.equal("refetchChat" in await send(), false); clock.step(60_000); }
  const kept = val(await c.settings(chat.id));
  assert.deepEqual([kept.permissionMode, kept.effort], ["default", "high"]);

  const plain = { profile: { id: "p_plain", mode: "" }, permissionMode: "default" };
  for (const [what, k, again] of [["request", "uncertain", true], ["reply", "uncertain", true]] as const) {
    const before = posts();
    world.lose(what);
    const got = await send(plain);
    assert.deepEqual([kind(got), got.refetchChat, posts()], [k, again, before + 1]);
    clock.step(60_000);
  }
  world.down.add("lan");
  const off = await send(plain);
  assert.deepEqual([kind(off), off.refetchChat], ["unreachable", undefined], "it never left");
});

test("a Butler's automatic row: to look at, and no control changes or clears it", async () => {
  const { d, desk, clock, posts } = setup();
  const c = d.controls, chat = await chatOf(d, IDS.shortChat);
  const own = val(await c.enqueue(chat, { text: "long" })).queue.items[0]!;
  const id = desk.queueThere(chat.id, "A task finished", true);
  const waits = val(await c.enqueue(chat, { text: "Mine" })).queue.items.find((i) => i.text === "Mine")!;
  const row = async () => val(await c.queue(chat)).items.find((i) => i.id === id)!;
  const tryAll = async () => {
    const it = await row(), before = posts();
    assert.deepEqual(it.can, []);
    for (const r of [await c.editQueued(chat, it, "x"), await c.steerQueued(chat, it), await c.moveQueued(chat, it, { ...chat, id: IDS.longChat }), await c.removeQueued(chat, it),
      await c.bumpQueued(chat, it), await c.reorderQueued(chat, it, waits), await c.cancelQueued(chat, it), await c.retryQueued(chat, it, { withoutFiles: true }), await c.clearFinished(chat)]) {
      assert.equal(why(r), "automatic");
    }
    assert.equal(posts(), before, "nothing left the phone");
  };
  await tryAll();
  assert.equal(val(await c.editQueued(chat, waits, "Mine, reworded")).items.find((i) => i.id === waits.id)?.text, "Mine, reworded");
  clock.step(200_000);
  assert.equal((await row()).status, "done");
  await tryAll();
  const mine = val(await c.queue(chat)).items.find((i) => i.id === own.id)!;
  assert.equal(val(await c.removeQueued(chat, mine)).done, true, "your own go one by one");
  assert.equal((await row()).status, "done");
});

test("nothing the app ships reaches the mock", () => {
  for (const f of ["index", "client", "controls", "flow", "attach", "link", "wire"]) {
    assert.doesNotMatch(readFileSync(new URL(`../shared/node/${f}.ts`, import.meta.url), "utf8"), /from "[^"]*(contract|mock)/, f);
  }
});
